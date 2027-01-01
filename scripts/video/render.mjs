#!/usr/bin/env node
// Rendering of a planned video (plan.json from make-video.mjs --stage plan), split across
// machines — the idea of Remotion Lambda, with GitHub Actions runners: each renders a
// contiguous part of the shots, the parts are joined without re-encoding.
//
//   node scripts/video/render.mjs shard  <planDir> <k> <n>   → <planDir>/part-<k>.mp4   (k = 0…n-1)
//   node scripts/video/render.mjs finish <planDir> [--upload]  → <planDir>/video.mp4 (+ link.txt)
//   node scripts/video/render.mjs redo   <planDir> <film.mp4>  → <planDir>/part-0.mp4: a finished film with only the shots marked
//        "redo": true rendered again (other pictures, the same frames); everything else is taken from it as it is. Then finish.
//
// Speed: every shot is encoded once, with identical settings, so shots and parts join with
// stream copy (seconds, not minutes). There is no cross-fade filter graph any more: cuts are
// clean, and at a paragraph change the picture dips briefly through black — baked into the
// two shots around it.

import { readFileSync, writeFileSync, existsSync, mkdirSync, statSync, createWriteStream, readdirSync, rmSync, renameSync, copyFileSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { cpus, tmpdir } from 'node:os';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fitToVoice, pausesOf } from './fit.mjs';

const FPS = 25;
const UA = 'Razkazvach-video/1.0 (https://github.com/Radilovk/tts)';
const DIP = 0.3;           // seconds of fade at a paragraph change (fit.mjs: from the voice's real pause)
// a shot's fades at a paragraph change, as fit.mjs measured them on the voice (else DIP)
// (rise: out of a scene without a voice, breathe.mjs)
const FI = (s) => s.rise || (s.dipIn && (s.fadeIn || true));
const FO = (s) => s.dipOut && (s.fadeOut ? { d: s.fadeOut, st: s.fadeOutAt } : true);
const finOf = (x) => (x === true ? DIP : +x || 0);
const foOf = (x, d) => (!x ? null : x === true ? { d: DIP, st: d - DIP } : { d: x.d, st: x.st != null && x.st >= 0 ? x.st : d - x.d });
// Output size and quality come from the plan (1080p; 720p only for an old plan); set by
// setOutput() before rendering
let W = 1920, H = 1080;
let ENC = [];
function setOutput(plan) {
    W = plan.res === 720 ? 1280 : 1920;
    H = plan.res === 720 ? 720 : 1080;
    // a Short (make-video.mjs --format short) is made upright from the start: every clip and photo
    // fills a 1080×1920 frame (the middle of a wide picture), not a wide film in a vertical frame
    if (plan.format === 'short') [W, H] = [H, W];
    ENC = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(plan.crf || 21), '-pix_fmt', 'yuv420p', '-r', String(FPS),
        '-g', String(FPS * 2), '-profile:v', 'high', '-video_track_timescale', '12800', '-an',
        '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
        // a ceiling on the bitrate: stock footage is full of motion. 1080p ≤6 Mbit/s (YouTube's own
        // recommendation is ~8; it re-encodes anyway) — ≤45 MB a minute; 720p ≤0.7 Mbit/s
        ...(plan.res === 720 ? ['-maxrate', '700k', '-bufsize', '1400k'] : ['-maxrate', '6M', '-bufsize', '12M'])];
}
const GRADE = 'eq=contrast=1.03:saturation=0.96';
// Every piece in the SAME colour space: archive film (BT.601), stock (BT.709) and photos (full-range
// JPEG) came out with different colour parameters, and the joined film changed them mid-stream —
// phone and browser players froze the picture there (the sound went on). Converted to BT.709 TV range.
const NORM = 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p';
// Photo moves: steady from the first frame to the last (the owner: a photo must never look frozen —
// an eased move stood almost still at its start and end), and larger the longer the photo stays —
// push in and pull out toward points off the centre, pans, diagonals, a rise. ZA = the zoom range.
const P = '(on/FR)';
const MOVES = [
    [`1+ZA*${P}`, 'iw/2-(iw/zoom/2)', 'ih/2-(ih/zoom/2)'],                                  // push in, centre
    [`1+ZA-ZA*${P}`, 'iw/2-(iw/zoom/2)', 'ih/2-(ih/zoom/2)'],                               // pull out
    ['1+ZA', `(iw-iw/zoom)*${P}`, 'ih/2-(ih/zoom/2)'],                                      // pan left → right
    [`1+ZA*${P}`, '(iw-iw/zoom)*0.3', '(ih-ih/zoom)*0.3'],                                  // push in, upper left third
    ['1+ZA', `(iw-iw/zoom)*(1-${P})`, `(ih-ih/zoom)*${P}`],                                 // diagonal
    [`1+ZA*${P}`, '(iw-iw/zoom)*0.7', '(ih-ih/zoom)*0.6'],                                  // push in, lower right
    ['1+ZA', 'iw/2-(iw/zoom/2)', `(ih-ih/zoom)*(1-${P})`],                                  // rise bottom → top
    [`1+ZA-ZA*${P}`, `(iw-iw/zoom)*(0.2+0.6*${P})`, 'ih/2-(ih/zoom/2)'],                    // pull out while panning
];
const log = (m) => console.log(m);

// The lower third (a documentary's name super): a person named the first time they appear —
// the name, below it who they are and their years. Fades in after the shot begins, out before
// it ends. The words go through files (drawtext's textfile), so no quote or colon breaks the filter.
const FONT = ['/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', '/usr/share/fonts/TTF/DejaVuSans.ttf'].find((f) => existsSync(f));
const FONT_B = ['/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', '/usr/share/fonts/TTF/DejaVuSans-Bold.ttf'].find((f) => existsSync(f)) || FONT;
let labelN = 0;
// the name of the source, small in the corner, while its fact is said (diagrams.mjs): 5 s at most. Not in an upright
// Short: its subtitles stand there.
export function proofFilter(proof, start, d) {
    if (!proof?.text || !FONT || W < H) return '';
    const t0 = Math.max(0.3, proof.at - start), t1 = Math.min(d - 0.2, t0 + 5);
    if (t1 - t0 < 1.4) return '';
    const dir = join(tmpdir(), `labels-${process.pid}`);
    mkdirSync(dir, { recursive: true });
    const f = join(dir, `${labelN++}-proof.txt`);
    writeFileSync(f, String(proof.text));
    const esc = (p) => p.replace(/[\\:',;\[\]]/g, '\\$&'), fs = Math.round(H * 0.026);
    const a = `0.88*if(lt(t,${t0.toFixed(2)}),0,if(lt(t,${(t0 + 0.5).toFixed(2)}),(t-${t0.toFixed(2)})/0.5,if(lt(t,${(t1 - 0.5).toFixed(2)}),1,if(lt(t,${t1.toFixed(2)}),(${t1.toFixed(2)}-t)/0.5,0))))`;
    return `,drawtext=fontfile=${esc(FONT)}:textfile=${esc(f)}:expansion=none:fontsize=${fs}:x=w-text_w-${Math.round(W * 0.035)}:y=${Math.round(H * 0.925)}:fontcolor=white:alpha='${a}':box=1:boxcolor=black@0.38:boxborderw=${Math.round(fs * 0.5)}:enable='between(t,${t0.toFixed(2)},${t1.toFixed(2)})'`;
}
export function labelFilter(label, d, card = false) {
    if (!label?.name || !FONT) return '';
    const t0 = card ? 0.3 : 0.5, t1 = card ? d - 0.2 : Math.min(d - 0.3, 6);
    if (t1 - t0 < (card ? 0.8 : 1.8)) return '';
    const dir = join(tmpdir(), `labels-${process.pid}`);
    mkdirSync(dir, { recursive: true });
    const k = labelN++;
    const f1 = join(dir, `${k}-name.txt`), f2 = join(dir, `${k}-role.txt`);
    writeFileSync(f1, String(label.name).trim());
    if (label.role) writeFileSync(f2, String(label.role).trim());
    const esc = (p) => p.replace(/[\\:',;\[\]]/g, '\\$&');
    const a = `if(lt(t,${t0}),0,if(lt(t,${t0 + 0.4}),(t-${t0})/0.4,if(lt(t,${(t1 - 0.4).toFixed(2)}),1,if(lt(t,${t1.toFixed(2)}),(${t1.toFixed(2)}-t)/0.4,0))))`;
    // (sizes by the frame's short side: the same letters in a wide film and in an upright Short)
    const U = Math.min(W, H);
    const fs1 = Math.round(U * (card ? 0.07 : 0.05)), fs2 = Math.round(U * (card ? 0.04 : 0.031));
    const x = card ? '(w-text_w)/2' : Math.round(W * 0.06), y = card ? Math.round(H * 0.42) : Math.round(H * (W < H ? (label.role ? 0.6 : 0.62) : label.role ? 0.76 : 0.8));     // (a Short: above its subtitles)
    const common = `fontcolor=white:alpha='${a}':shadowcolor=black@0.6:shadowx=2:shadowy=2:enable='between(t,${t0},${t1.toFixed(2)})'`;
    // a soft dark band under the words, so they read over any picture
    const band = `drawbox=x=0:y=${y - Math.round(fs1 * 0.6)}:w=${Math.round(W * (W < H ? 0.88 : 0.55))}:h=${Math.round(fs1 * (label.role ? 2.9 : 2.1))}:color=black@0.35:t=fill:enable='between(t,${(t0 + 0.2).toFixed(2)},${(t1 - 0.2).toFixed(2)})'`;
    return `${card ? '' : `,${band}`},drawtext=fontfile=${esc(FONT_B)}:textfile=${esc(f1)}:fontsize=${fs1}:x=${x}:y=${y}:${common}`
        + (label.role ? `,drawtext=fontfile=${esc(FONT)}:textfile=${esc(f2)}:fontsize=${fs2}:x=${x}:y=${y + Math.round(fs1 * 1.35)}:${common}` : '');
}

// The pause for thought (the scenario's "…" / "…!" paragraphs: the voice is silent 1.6–2.2 s), edited
// the way documentary and video-essay editors make a beat land:
//  · accent ("…!", a short question or thesis): the picture STOPS on the last word (a freeze frame),
//    darkens, and the line itself stands on the screen through the silence; then a clean cut, and the
//    voice goes on with the next picture;
//  · reflection ("…"): the picture comes to rest (the movement stops, the clip holds its frame) and
//    slowly fades to black, so the thought stays with the viewer; the next picture rises out of the
//    dark BEFORE the voice comes back (an L-cut: the new image leads into the new thought).
// beat = { style: 'accent'|'reflect', at: seconds into the shot where the voice stops, text }
// the darkening of a freeze: not a jump but a fall over 0.45 s (eased), the colour draining with it —
// the eye reads it as the film stopping to think, not as a fault
export const darken = (at) => `,eq=brightness='-0.30*pow(clip((t-${at.toFixed(3)})/0.45,0,1),0.6)':saturation='1-0.55*clip((t-${at.toFixed(3)})/0.45,0,1)':eval=frame`;
export function beatFilter(beat, d) {
    if (!beat || !(beat.at > 0) || beat.at >= d - 0.3) return '';
    const at = beat.at;
    // a dubbed video (another language on its own audio track; YouTube's auto-dub too) gets no words
    // burned in: the accent is the freeze and the darkening alone (the owner's choice)
    if (beat.style === 'accent' && (process.env.BEAT_TEXT === 'off' || !beat.text || !FONT))
        return darken(at);
    if (beat.style !== 'accent') {
        const st = at + 0.1;
        return `,fade=t=out:st=${st.toFixed(3)}:d=${Math.max(0.4, d - st).toFixed(3)}`;
    }
    const dir = join(tmpdir(), `labels-${process.pid}`);
    mkdirSync(dir, { recursive: true });
    const esc = (p) => p.replace(/[\\:',;\[\]]/g, '\\$&');
    // ≤ 3 lines of ≤ 30 characters, each centred
    const words = String(beat.text).replace(/\s+/g, ' ').trim().split(' ');
    const lines = [];
    // (balanced: as many lines as needed, each about as long — no word left alone on the last line)
    // (an upright Short: narrower lines, up to five)
    const per = W < H ? 18 : 30, most = W < H ? 22 : 34, maxLines = W < H ? 5 : 3;
    const want = Math.ceil(String(beat.text).length / per), target = String(beat.text).length / want;
    for (const w of words) { const cur = lines[lines.length - 1]; if (cur && (cur.length + 1 + w.length <= target + 4 || lines.length >= want) && cur.length + 1 + w.length <= most) lines[lines.length - 1] += ' ' + w; else lines.push(w); }
    if (lines.length > maxLines) return beatFilter({ ...beat, style: 'reflect' }, d);
    const fs = Math.round(Math.min(W, H) * (lines.length > 2 ? 0.058 : 0.066)), gap = Math.round(fs * 1.3);
    const y0 = Math.round(H / 2 - (lines.length * gap) / 2);
    const a = `if(lt(t,${(at + 0.05).toFixed(2)}),0,min(1,(t-${(at + 0.05).toFixed(2)})/0.18))`;
    const on = `enable='gte(t,${at.toFixed(3)})'`;
    return darken(at) + lines.map((l, k) => {
        const f = join(dir, `beat-${labelN++}.txt`);
        writeFileSync(f, l);
        return `,drawtext=fontfile=${esc(FONT_B)}:textfile=${esc(f)}:fontsize=${fs}:x=(w-text_w)/2:y=${y0 + k * gap}:fontcolor=white:alpha='${a}':shadowcolor=black@0.7:shadowx=2:shadowy=2:${on}`;
    }).join('');
}

const ff = (args) => new Promise((res, rej) => {
    const p = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: ['ignore', 'inherit', 'inherit'] });
    p.on('error', rej);
    p.on('close', (code) => (code === 0 ? res() : rej(new Error(`ffmpeg ${code}: ${args.slice(-1)[0]}`))));
});
async function pool(items, n, fn) {
    let i = 0;
    await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; await fn(items[k], k); } }));
}
function imageSize(file) {
    const r = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0:s=x', file], { encoding: 'utf8' });
    const [w, h] = String(r.stdout).trim().split('x').map(Number);
    return [w || 0, h || 0];
}
export function probeDuration(file) {
    const r = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' });
    return Number.parseFloat(r.stdout) || 0;
}
// The part of a clip of length D that fills d seconds: past the opening (fade-in, title, shaky
// start) and short of the end (outros, logos), from the middle; a clip too short is slowed
// down (≤1.6×) and its last good frame held. → { start, len (source seconds), slow }
export function segment(D, d) {
    const head = Math.min(1.5, D * 0.1), tail = Math.min(4, D * 0.15);
    const avail = Math.max(0.5, D - head - tail);
    const slow = avail >= d ? 1 : Math.min(1.6, d / avail);
    const len = Math.min(avail, d / slow);
    return { start: head + (avail - len) / 2, len, slow };
}
// Black bars baked into the picture (4:3 archival film in a 16:9 file): cropped before filling
function detectCrop(file, start) {
    const r = spawnSync('ffmpeg', ['-hide_banner', '-ss', start.toFixed(2), '-i', file, '-t', '2', '-vf', 'cropdetect=limit=24:round=2:reset=0', '-an', '-f', 'null', '-'], { encoding: 'utf8' });
    const m = [...String(r.stderr).matchAll(/crop=(\d+):(\d+):(\d+):(\d+)/g)].pop();
    const v = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file], { encoding: 'utf8' }).stdout.trim().split(',').map(Number);
    if (!m || !v[0]) return '';
    const [w, h] = [Number(m[1]), Number(m[2])];
    if (w * h > v[0] * v[1] * 0.96 || w < v[0] * 0.5 || h < v[1] * 0.5) return '';
    return `crop=${m[1]}:${m[2]}:${m[3]}:${m[4]},`;
}
function framesAt(file, times) {
    return times.map((t) => spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-ss', t.toFixed(2), '-i', file, '-frames:v', '1', '-vf', 'scale=480:-1', '-f', 'image2', '-c:v', 'mjpeg', 'pipe:1'], { maxBuffer: 2e7 }).stdout)
        .filter((b) => b?.length > 1000);
}

// Download an asset; a long film (archive reels run up to an hour) only as the piece at 45%
// (ffmpeg seeks over HTTP — Internet Archive's preview frame is that same place)
// At most 3 downloads at once from one host, each tried up to 4 times (2, 5, 12 s apart): a render
// machine fetching 8 clips at once from Pixabay's CDN got refused — every clip of 21 shots failed
// in silence and neighbours' footage stood in (the same pictures again and again)
const hostBusy = new Map();
async function hostTurn(url) {
    const h = new URL(url).host;
    while ((hostBusy.get(h) || 0) >= 3) await new Promise((r) => setTimeout(r, 200));
    hostBusy.set(h, (hostBusy.get(h) || 0) + 1);
    return () => hostBusy.set(h, hostBusy.get(h) - 1);
}
async function download(a, file, need) {
    if (!a.url) return false;
    const done = await hostTurn(a.url);
    try {
        for (const [k, wait] of [0, 2000, 5000, 12000].entries()) {
            if (wait) await new Promise((r) => setTimeout(r, wait));
            try {
                if (await downloadOnce(a, file, need)) return true;
                if (k === 3) log(`  свалянето не стана: ${a.page || a.url}`);
            } catch (e) {
                if (k === 3 || /над 400 MB/.test(e.message)) { log(`  свалянето не стана (${e.message}): ${a.page || a.url}`); return false; }
            }
        }
        return false;
    } finally { done(); }
}
// The window of a long film its shot is cut from: { at, len }. An Internet Archive thumbnail names its second
// (…_000328.jpg) but not exactly (that frame stood at 302: the film showed soldiers where the model had seen farmers),
// so the window is wide around it and thumbStart (below) finds the very moment the model looked at.
export function windowOf(a, need) {
    const m = String(a.thumb || '').match(/archive\.org\/.*_(\d{6})\.jpg$/);
    const len = Math.min(a.duration, m && need <= 13 ? 70 : Math.min(120, need > 13 ? need * 2.5 : need) + 4);
    const at = m ? Number(m[1]) - (need > 13 ? len * 0.3 : 40) : a.duration * (need > 13 ? 0.35 : 0.45);
    return { at: Math.max(0, Math.min(at, a.duration - len)), len };
}
async function downloadOnce(a, file, need) {
    // a local file (the render test, scripts/video/test/render-smoke.mjs)
    if (a.url.startsWith('file://')) { copyFileSync(fileURLToPath(a.url), file); if (a.kind === 'video' && !a.duration) a.duration = probeDuration(file); return true; }
    if (a.kind === 'video' && !a.duration) a.duration = Math.round(probeDuration(a.url)) || 0;
    if (a.kind === 'video' && a.duration > 120) {
        // a long shot takes a wider window, so it can be cut from several moments of the film
        const w = windowOf(a, need);
        await ff(['-user_agent', UA, '-ss', w.at.toFixed(1), '-i', a.url, '-t', w.len.toFixed(1), '-an',
            '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '18', '-f', 'mp4', file]);
        return statSync(file).size > 10000;
    }
    const r = await fetch(a.url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(120000) });
    if (!r.ok) { r.body?.cancel?.(); throw new Error(`HTTP ${r.status}`); }
    if (Number(r.headers.get('content-length') || 0) > 400e6) { r.body?.cancel?.(); throw new Error('над 400 MB'); }
    await pipeline(Readable.fromWeb(r.body), createWriteStream(file));
    return statSync(file).size > 10000;
}

let clip = null;     // the CLIP junk check, if the package is installed (optional)
// How flat a frame is: the spread between its dark (10%) and bright (90%) luma; a blank leader
// or empty sheet measured 48, real footage 98–182
function spread(file, t) {
    const r = spawnSync('ffmpeg', ['-hide_banner', '-ss', t.toFixed(2), '-i', file, '-frames:v', '1', '-vf', 'signalstats,metadata=print', '-f', 'null', '-'], { encoding: 'utf8' });
    const lo = Number(r.stderr.match(/signalstats\.YLOW=([\d.]+)/)?.[1]), hi = Number(r.stderr.match(/signalstats\.YHIGH=([\d.]+)/)?.[1]);
    return Number.isFinite(lo) && Number.isFinite(hi) ? hi - lo : 255;
}
async function junk(file, seg, visual) {
    if (clip === null) clip = process.env.NO_CLIP ? false : await import('./clip.mjs').catch(() => false);     // (NO_CLIP: the render test)
    const times = [seg.start + seg.len * 0.2, seg.start + seg.len * 0.8];
    // a blank, flat picture (film leader, empty sheet): flat by measure AND blank to CLIP
    const flat = times.every((t) => spread(file, t) < 70);
    if (!clip) return flat && times.every((t) => spread(file, t) < 30);
    const frames = framesAt(file, times);
    if (flat && await clip.looksBlank(frames).catch(() => null)) return true;
    return !!(await clip.looksLikeJunk(frames, visual).catch(() => null));
}

// The part of a clip that looks like what the Eye approved. The Eye judged the site's thumbnail, which
// is often from the start or the end; the middle of the clip can be another scene (measured on a test
// film: 6 of 21 clips showed something else than the thumbnail, and the critic scored those a point
// lower). Frames every second are compared with the thumbnail (CLIP, local, free); the window of the
// shot's length that matches best is taken, when it beats the middle clearly. → start (s) or null
export async function matchStart(file, a, d, D) {
    if (!a.thumb || !/^https?:/.test(a.thumb) || d > 13) return null;
    if (clip === null) clip = process.env.NO_CLIP ? false : await import('./clip.mjs').catch(() => false);
    if (!clip) return null;
    const head = Math.min(1.5, D * 0.1), tail = Math.min(4, D * 0.15);
    const lo = head, hi = D - tail - d;
    if (hi - lo < 1.5) return null;
    let ref;
    try { const r = await fetch(a.thumb, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) }); if (!r.ok) return null; ref = Buffer.from(await r.arrayBuffer()); } catch { return null; }
    const step = Math.max(1, (hi + d - lo) / 60);
    const times = [];
    for (let t = lo + 0.25; t < hi + d; t += step) times.push(t);
    const frames = times.map((t) => spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-ss', t.toFixed(2), '-i', file, '-frames:v', '1', '-vf', 'scale=320:-1', '-f', 'image2', '-c:v', 'mjpeg', 'pipe:1'], { maxBuffer: 2e7 }).stdout);
    const ok = frames.map((b) => b?.length > 1000);
    const sims = await clip.frameSims(ref, frames.filter((_, i) => ok[i])).catch(() => null);
    if (!sims) return null;
    const at = []; let k = 0;
    ok.forEach((g, i) => { if (g) { const v = sims[k++]; if (v != null) at.push({ t: times[i], v }); } });
    const win = (s0) => { const x = at.filter((p) => p.t >= s0 && p.t <= s0 + d); return x.length ? x.reduce((q, p) => q + p.v, 0) / x.length : -1; };
    const mid = segment(D, d);
    let best = { s: mid.start, v: win(mid.start) };
    for (let s0 = lo; s0 <= hi; s0 += step) { const v = win(s0); if (v > best.v) best = { s: s0, v }; }
    return best.v - win(mid.start) > 0.02 ? Math.round(best.s * 100) / 100 : null;
}

// A photo with words on it (a labelled scan, a diagram, a chart, a screenshot): Tesseract OCR reads
// it — at least 3 words read with confidence. The vision model is told to reject text, but a photo
// that comes in as a fallback is never shown to it (a test film had an ultrasound with labels).
// → true / false (false when Tesseract is not installed)
// Text that READS on the screen: words at least 2.5 % of the picture's height (≈ 27 px of 1080; a
// title, a caption, a sign, a big number), two or more — or a page of it (12+ words of 3+ letters, a
// document). The small labels on a device's panel or the numbers on a dial do not count: they cost
// the film two good pictures (an oscilloscope, "INPUT", "TRIG", 0.6–1.3 % high) and 7.8 s of black.
export function readsAsText(tsv) {
    const rows = String(tsv || '').split('\n').slice(1).map((l) => l.split('\t')).filter((c) => c.length >= 12);
    const H = Number(rows.find((c) => c[0] === '1')?.[9]) || 0;
    const words = rows.filter((c) => Number(c[10]) >= 75 && c[11]);
    const big = words.filter((c) => H && Number(c[9]) >= H * 0.025 && /[A-Za-zА-Яа-я]{2,}|\d{2,}/.test(c[11])).length;
    const many = words.filter((c) => /[A-Za-zА-Яа-я]{3,}/.test(c[11])).length;
    return big >= 2 || many >= 12;
}
function hasText(file) {
    const r = spawnSync('tesseract', [file, 'stdout', '--psm', '11', 'tsv'], { encoding: 'utf8', timeout: 30000 });
    if (r.status !== 0 || !r.stdout) return false;
    return readsAsText(r.stdout);
}

async function renderCard(shot, out, a = {}) {
    const d = shot.frames / FPS;
    const fo = shot.endFade ? { d: Math.min(shot.endFade, d), st: d - Math.min(shot.endFade, d) } : foOf(FO(shot), d);
    const fades = `${shot.dipIn || shot.lead ? `,fade=t=in:st=0:d=${shot.lead || finOf(FI(shot))}` : ''}${fo ? `,fade=t=out:st=${fo.st.toFixed(3)}:d=${fo.d}` : ''}`;
    await ff(['-f', 'lavfi', '-i', `color=c=0x14171c:s=${W}x${H}:r=${FPS}`, '-frames:v', String(shot.frames),
        '-vf', `vignette=PI/4,setsar=1${labelFilter(shot.label || a.label, shot.beat ? shot.beat.at : d, true)}${fades}${beatFilter(shot.beat, d)},${NORM}`, ...ENC, out]);
}

// The film's own diagram (diagrams.mjs): the times in it are the film's, so it starts where the shot starts
async function renderDrawn(shot, out, a) {
    const { renderDiagram } = await import('./diagram-render.mjs'), { settled } = await import('./diagrams.mjs');
    const skip = (shot.start || 0) - a.diagram.t0;
    const d = shot.frames / FPS, beat = shot.beat && shot.beat.at > 0 && shot.beat.at < d - 0.3 ? shot.beat : null;
    const end = shot.endFade && !beat ? Math.min(shot.endFade, d) : 0, fo = FO(shot) && !beat ? foOf(FO(shot), d) : null, fi = FI(shot);
    const fades = `${shot.lead ? `,fade=t=in:st=0:d=${shot.lead.toFixed(3)}` : fi ? `,fade=t=in:st=0:d=${finOf(fi)}` : ''}${end ? `,fade=t=out:st=${(d - end).toFixed(3)}:d=${end.toFixed(3)}` : fo ? `,fade=t=out:st=${fo.st.toFixed(3)}:d=${fo.d}` : ''}`;
    // (a pause for thought: the drawing stops on the last word, like any picture, but never in the middle of a movement)
    await renderDiagram({ ...a.diagram, skip, ...(beat ? { stopAt: Math.min(d, Math.max(beat.at, settled(a.diagram) - skip)) } : {}) }, out,
        { frames: shot.frames, fps: FPS, w: W, h: H, enc: ENC, vf: `setsar=1${proofFilter(shot.proof, shot.start || 0, d)}${fades}${beatFilter(beat, d)},${NORM}` });
}

// A clip in which nothing moves (a sleeper, a static set, archive stills filmed): the share of the part
// used that ffmpeg finds frozen. The viewer sees a frozen film (28.12.2026: 14 such stretches in one),
// so such a clip gets a photo's slow push instead of standing still.
export function stillShare(file, start, len) {
    const r = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-ss', start.toFixed(3), '-t', len.toFixed(3), '-i', file, '-an', '-vf', 'fps=12,scale=320:-2,freezedetect=n=0.002:d=0.8', '-f', 'null', '-'], { encoding: 'utf8', timeout: 60000 });
    const t = String(r.stderr || ''), nums = (k) => [...t.matchAll(new RegExp(`freeze_${k}: ([\\d.]+)`, 'g'))].map((m) => Number(m[1]));
    const s = nums('start'), e = nums('end');
    return s.reduce((a, x, i) => a + ((e[i] ?? len) - x), 0) / Math.max(0.1, len);
}

// One shot → an MP4 of exactly `frames` frames (the timeline is in frames, so nothing drifts)
// at: a start time forced by the caller (a stand-in shot takes a part of the clip not yet shown)
// fx: { beat, lead, end } — the pause for thought at the end of this shot (beatFilter), the seconds
// this shot rises out of black before the voice comes back after one, and (the film's last shot) the
// seconds it slowly fades to black after the last word
async function renderShot(shot, file, out, frames, i, fadeIn, fadeOut, at = null, label = null, fx = {}) {
    if (fx.tease) return renderTease(shot, file, out, frames, at, fx);
    const d = frames / FPS, proof = fx.proof ? proofFilter(fx.proof, fx.start || 0, d) : '';
    const beat = fx.beat && fx.beat.at > 0 && fx.beat.at < d - 0.3 ? fx.beat : null;
    const lab = labelFilter(label, beat ? beat.at : d) + proof;
    const end = fx.end && !beat ? Math.min(fx.end, d) : 0;
    const fo = fadeOut && !beat ? foOf(fadeOut, d) : null;
    const fades = `${fx.lead ? `,fade=t=in:st=0:d=${fx.lead.toFixed(3)}` : fadeIn ? `,fade=t=in:st=0:d=${finOf(fadeIn)}` : ''}${end ? `,fade=t=out:st=${(d - end).toFixed(3)}:d=${end.toFixed(3)}` : fo ? `,fade=t=out:st=${fo.st.toFixed(3)}:d=${fo.d}` : ''}${beatFilter(beat, d)}`;
    if (shot.kind === 'video') {
        const D = probeDuration(file) || shot.duration || d;
        // A long shot (a scene with no second clip) is cut from several moments of the same
        // footage, ~8 s each — a sequence, not one take held for half a minute
        const head = Math.min(1.5, D * 0.1), avail = D - head - Math.min(4, D * 0.15);
        const k = at == null && !beat && d > 10.5 && avail >= d ? Math.min(5, Math.ceil(d / 8)) : 1;
        if (k > 1) {
            const parts = [];
            let done = 0;
            for (let j = 0; j < k; j++) {
                const f = Math.round((frames * (j + 1)) / k) - done;
                done += f;
                const len = f / FPS, slot = avail / k;
                const st = head + j * slot + Math.max(0, (slot - len) / 2);
                const sub = `${out}.p${j}.mp4`;
                const fi = (j === 0 && (fadeIn || fx.lead) ? `,fade=t=in:st=0:d=${(fx.lead || finOf(fadeIn)).toFixed(3)}` : '') + (j === 0 ? labelFilter(label, len) + (fx.proof ? proofFilter(fx.proof, fx.start || 0, len) : '') : '');
                const fod = fadeOut ? Math.min(len - 0.1, foOf(fadeOut, d).d) : 0;
                const fo = j === k - 1 && fadeOut ? `,fade=t=out:st=${(len - fod).toFixed(3)}:d=${fod.toFixed(3)}` : '';
                await ff(['-ss', st.toFixed(3), '-t', (len + 0.5).toFixed(3), '-i', file, '-an',
                    '-vf', `${detectCrop(file, st)}scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},fps=${FPS},setsar=1,${GRADE},tpad=stop_mode=clone:stop_duration=1${fi}${fo},${NORM}`,
                    '-frames:v', String(f), ...ENC, sub]);
                parts.push(sub);
            }
            const list = `${out}.txt`;
            writeFileSync(list, parts.map((x) => `file '${x.replace(/'/g, "'\\''")}'`).join('\n'));
            await ff(['-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', out]);
            for (const x of [...parts, list]) rmSync(x, { force: true });
            return;
        }
        const { start, len, slow } = at != null ? { start: at, len: Math.min(d, D - at), slow: 1 } : segment(D, d);
        const bars = detectCrop(file, start);
        // input-side -t: the clip's tail (outro, logo) is never read; the last good frame is held —
        // which is also the freeze of a pause for thought (the clip is read only up to the last word)
        const read = beat ? Math.min(len, beat.at / slow) : len;
        // (still, or shorter than its shot — the last frame would be held: a slow push, which comes to rest at a pause)
        const until = beat ? beat.at : d;
        const push = stillShare(file, start, read) > 0.35 || read * slow < until - 0.6;
        const N = Math.max(1, Math.round(until * FPS));
        const hold = `tpad=stop_mode=clone:stop_duration=${(d + 1).toFixed(3)}`;
        const size = push
            ? `scale=${W * 2}:${H * 2}:force_original_aspect_ratio=increase,crop=${W * 2}:${H * 2},fps=${FPS},${hold},zoompan=z='1+${Math.min(0.16, 0.06 + 0.012 * d).toFixed(3)}*min(on,${N})/${N}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=${W}x${H}:fps=${FPS}`
            : `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},fps=${FPS}`;
        await ff(['-ss', start.toFixed(3), '-t', read.toFixed(3), '-i', file, '-an',
            '-vf', `${bars}${slow > 1 ? `setpts=${slow.toFixed(3)}*PTS,` : ''}${size},setsar=1,${GRADE},tpad=stop_mode=clone:stop_duration=${(d + 1).toFixed(3)}${lab}${fades},${NORM}`,
            '-frames:v', String(frames), ...ENC, out]);
    } else {
        // photos move (Ken Burns): 10–20 % over the shot, eased; drawn from a 2× canvas so the
        // move is smooth (zoompan places the crop on whole pixels — at 1× a slow move shook)
        // The exact thing (a portrait, a coin, a stele — often upright or square) is shown WHOLE:
        // over a blurred, darkened copy of itself, with a slow push in — cropping it to 16:9 cut off
        // heads and inscriptions. Other photos fill the frame.
        // (a portrait moves too — slower, it is shown whole — ~10–14 %; other photos ~16–26 %)
        const za = (shot.exact ? Math.min(0.14, 0.09 + 0.008 * (frames / FPS)) : Math.min(0.26, 0.14 + 0.02 * (frames / FPS))).toFixed(3);
        // (a pause for thought: the move comes to rest on the last word and the photo holds still)
        const stopAt = beat ? Math.round(beat.at * FPS) : 0;
        const [z, x, y] = (shot.exact ? MOVES[0] : MOVES[i % MOVES.length]).map((e) => e.replace(/on\/FR/g, stopAt ? `min(on,${stopAt})/${stopAt}` : 'on/FR').replace(/FR/g, String(frames)).replace(/ZA/g, za));
        const [w0, h0] = imageSize(file);
        // (shown whole when its shape is far from the frame's: upright in a wide film, wide in a Short)
        const fit = shot.exact && w0 && h0 && (W > H ? w0 / h0 < 1.6 : w0 / h0 > 0.75);
        const W2 = W * 2, H2 = H * 2;
        // (a cut-out picture stands on white, as its thumbnail did: its hidden pixels are black and torn)
        const white = hasAlpha(file) ? 'format=rgba,split[o][w];[w]lutrgb=r=255:g=255:b=255:a=255[w1];[w1][o]overlay,format=rgb24,' : '';
        const base = white + (fit
            ? `split[a][b];[a]scale=${W2}:${H2}:force_original_aspect_ratio=increase,crop=${W2}:${H2},boxblur=40:3,eq=brightness=-0.18:saturation=0.7[bg];[b]scale=${W2}:${Math.round(H2 * 0.92)}:force_original_aspect_ratio=decrease[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2`
            : `scale=${W2}:${H2}:force_original_aspect_ratio=increase,crop=${W2}:${H2}`);
        await ff(['-loop', '1', '-i', file, '-frames:v', String(frames),
            '-filter_complex', `${base},zoompan=z='${z}':x='${x}':y='${y}':d=${frames}:s=${W}x${H}:fps=${FPS},setsar=1,${GRADE}${lab}${fades},${NORM}`,
            ...ENC, out]);
    }
}

// A teaser's shot (teaser.mjs): darker and harder than the film, always pushing in; on the striking word the picture
// jumps closer in a short flash; at the teaser's end it freezes and dims, but stays on the screen
export function teaseFilter(d, { beat = null, strike = null } = {}) {
    const stop = beat ? beat.at : d, k = strike == null ? null : Math.round(strike * FPS), N = Math.max(1, Math.round(stop * FPS));
    const z = `1.03+0.0019*min(on,${N})${k == null ? '' : `+gte(on,${k})*(0.02+0.16*exp(-max(0,on-${k})/3.3))`}`;
    const flash = k == null ? '' : `,eq=brightness='0.34*gte(t,${(k / FPS - 0.01).toFixed(3)})*exp(-max(0,t-${(k / FPS).toFixed(3)})/0.055)':eval=frame`;
    const e = beat ? `clip((t-${stop.toFixed(3)})/${Math.max(0.5, d - stop).toFixed(3)},0,1)` : '';
    return `zoompan=z='${z}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=${W}x${H}:fps=${FPS},setsar=1,eq=contrast=1.18:saturation=0.86:brightness=-0.03,vignette=PI/4.6${flash}`
        + (beat ? `,eq=brightness='-0.12*${e}':saturation='1-0.7*${e}':eval=frame` : '');
}
async function renderTease(a, file, out, frames, at, fx) {
    const d = frames / FPS, beat = fx.beat && fx.beat.at > 0 && fx.beat.at < d - 0.3 ? fx.beat : null, need = beat ? beat.at : d;
    const size = `scale=${W * 2}:${H * 2}:force_original_aspect_ratio=increase,crop=${W * 2}:${H * 2},fps=${FPS},tpad=stop_mode=clone:stop_duration=${(d + 1).toFixed(3)},${teaseFilter(d, { beat, strike: fx.strike ?? null })},${NORM}`;
    if (a.kind !== 'video') return ff(['-loop', '1', '-framerate', String(FPS), '-t', (d + 0.5).toFixed(3), '-i', file, '-vf', size, '-frames:v', String(frames), ...ENC, out]);
    const D = probeDuration(file) || a.duration || need, start = Math.max(0, Math.min(at ?? (D - need) / 2, D - need - 0.1));
    await ff(['-ss', start.toFixed(3), '-t', need.toFixed(3), '-i', file, '-an', '-vf', `${detectCrop(file, start)}${size}`, '-frames:v', String(frames), ...ENC, out]);
}

function hasAlpha(file) {
    const r = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=pix_fmt', '-of', 'csv=p=0', file], { encoding: 'utf8' });
    return /rgba|bgra|argb|abgr|ya8|ya16|yuva|gbrap|pal8/.test(r.stdout || '');
}

// The shots of part k of n: contiguous, about the same number of frames each
export function shardRange(plan, k, n) {
    const total = plan.shots.reduce((a, s) => a + s.frames, 0);
    let acc = 0, from = -1, to = -1;
    plan.shots.forEach((s, i) => {
        const mid = acc + s.frames / 2;
        if (Math.floor((mid / total) * n) === k) { if (from < 0) from = i; to = i; }
        acc += s.frames;
    });
    return from < 0 ? [] : plan.shots.slice(from, to + 1).map((s, j) => ({ ...s, index: from + j }));
}

export async function renderShard(dir, k, n, { only = null } = {}) {
    dir = resolve(dir);     // the concat lists name files by absolute path (ffmpeg reads relative ones from the list's folder)
    const plan = JSON.parse(readFileSync(join(dir, 'plan.json'), 'utf8'));
    setOutput(plan);
    // the edit fitted to the real voice: the freeze on the last word, the dip through the whole silence,
    // the next picture before the voice (fit.mjs) — the same on every machine (the same voice)
    const voice = join(dir, 'voice.wav');
    if (existsSync(voice) && plan.fit !== false) {
        const r = spawnSync('ffmpeg', ['-v', 'error', '-i', voice, '-ac', '1', '-ar', '16000', '-f', 's16le', 'pipe:1'], { maxBuffer: 1 << 30 });
        if (!r.status) {
            const pcm = new Int16Array(r.stdout.buffer, r.stdout.byteOffset, r.stdout.byteLength >> 1);
            const f = fitToVoice(plan.shots, pausesOf(pcm, 16000), FPS);
            if (k === 0) log(`Монтаж по гласа: ${f.beats} паузи за мисъл на последната дума, ${f.dips} смени на абзац през цялата тишина`);
        }
    }
    const shots = shardRange(plan, k, n).filter((s) => !only || only(s));
    const work = join(dir, `work-${k}`);
    mkdirSync(work, { recursive: true });
    const t0 = Date.now();
    const files = new Array(shots.length);
    // downloads and renders: several at once (network and CPU overlap)
    let done = 0, moved = 0;
    // one picture tried for one shot: downloaded, checked, rendered → done
    const tryAsset = async (shot, j, a, m) => {
        const out = join(work, `s-${String(shot.index).padStart(4, '0')}.mp4`);
        // (the channel's intro is drawn last, from the finished shots around it)
        if (a.kind === 'ident') { files[j] = out; shot.used = a; shot.usedFile = null; return true; }
        const f = join(work, `a-${shot.index}-${m}${a.kind === 'video' ? '.vid' : '.img'}`);
        // a name card: the person's name on a dark ground (no free picture of them exists, and
        // a stranger must never stand in for them)
        if (a.kind === 'card') {
            try { await renderCard(shot, out, a); files[j] = out; shot.used = a; shot.usedFile = null; return true; } catch (e) { log(`  кадър ${shot.index + 1}: ${e.message}`); return false; }
        }
        if (a.kind === 'diagram') {
            try { await renderDrawn(shot, out, a); files[j] = out; shot.used = a; shot.usedFile = null; return true; } catch (e) { log(`  кадър ${shot.index + 1}: схемата не стана (${e.message}) — кадър вместо нея`); return false; }
        }
        try {
            if (!(await download(a, f, shot.frames / FPS))) return false;
            let at = null;
            if (a.kind === 'video') {
                const D = probeDuration(f);
                if (!D) return false;
                // (the part that looks like the approved thumbnail, else the middle)
                const d = shot.frames / FPS;
                at = a.from != null ? Math.max(0, Math.min(a.from, D - d - 0.1)) : await matchStart(f, a, d, D).catch(() => null);
                const seg = at != null ? { start: at, len: Math.min(d, D - at) } : segment(D, d);
                if (!a.mine && await junk(f, seg, shot.visual || '')) { log(`  отхвърлен (лого/надпис): ${a.page}`); return false; }
                shot.shown = seg;
                if (at != null) moved++;
            // (text in a photo is refused — unless the Eye, which gives 0 to any text, approved it for its own line: cells under a
            // microscope and an old petrol pump were refused as "captions", and the picture before each stood twice; a food label
            // for "the calories on the label" IS the picture; refusing it held the shot before for 5 s)
            } else if (!a.exact && (a.score ?? 0) < 6 && hasText(f)) { log(`  отхвърлена снимка (надписи): ${a.page}`); return false; }
            // (the words name what the planned picture shows: a stand-in picture gets none)
            await renderShot(a, f, out, shot.frames, shot.index, FI(shot), FO(shot), at, a.exact ? shot.label : null, { beat: shot.beat, lead: shot.lead, end: shot.endFade, tease: shot.tease, strike: shot.strike, proof: shot.proof, start: shot.start });
            files[j] = out;
            shot.used = a;
            shot.usedFile = f;
            return true;
        } catch (e) { log(`  кадър ${shot.index + 1}: ${e.message}`); }
        return false;
    };
    await pool(shots, Math.max(3, Math.min(8, cpus().length * 2)), async (shot, j) => {
        for (const [m, a] of (shot.assets || []).entries()) if (await tryAsset(shot, j, a, m)) break;
        process.stdout.write(`\rЧаст ${k + 1}/${n}: ${++done} от ${shots.length} кадъра   `);
    });
    process.stdout.write('\n');
    if (moved) log(`  клипове, взети от мястото, което прилича на одобрената снимка: ${moved}`);
    // A shot whose every asset failed takes a stand-in nobody used from the shots around it (±3: the Eye approved it for a
    // line close by). (Most shots have no stand-in of their own; four such shots of one film showed the picture before twice.)
    for (let j = 0; j < shots.length; j++) {
        if (files[j]) continue;
        const near = [-1, 1, -2, 2, -3, 3].map((d) => shots[j + d]).filter((s) => s?.used && s.used.kind !== 'card' && !s.tease);
        for (const s of near) for (const a of s.assets.slice(1)) {
            if (files[j] || a.kind === 'card' || a.kind === 'diagram' || a.exact || plan.shots.some((q) => (q.assets || [])[0]?.url === a.url) || shots.some((q) => q.used?.url === a.url)) continue;
            if (await tryAsset(shots[j], j, a, `n${shots.indexOf(s)}`)) log(`  кадър ${shots[j].index + 1}: взема резервна картина от съседен кадър`);
        }
    }
    // A shot whose every asset failed. First: an unshown part of a neighbouring CLIP (another moment
    // of the same footage). Otherwise its time goes to a neighbour, rendered again that much longer —
    // the same photo twice in a row looked like a mistake (the render test caught it), and a black
    // gap is worse. The shot before takes it, unless it holds a pause (its end must stay where the
    // voice comes back): then the shot after, which also takes over the rise from black.
    const again = async (x, frames, extra = {}) => {
        const sx = { ...shots[x], ...extra, frames };
        if (sx.used.kind === 'card') await renderCard(sx, files[x], sx.used);
        else if (sx.used.kind === 'diagram') await renderDrawn(sx, files[x], sx.used);
        else await renderShot(sx.used, sx.usedFile, files[x], frames, sx.index, FI(sx), FO(sx), null, sx.used.exact ? sx.label : null, { beat: sx.beat, lead: sx.lead, end: sx.endFade, tease: sx.tease, strike: sx.strike, proof: sx.proof, start: sx.start });
    };
    for (let j = 0; j < shots.length; j++) {
        if (files[j]) continue;
        const sh = shots[j];
        const out = join(work, `s-${String(sh.index).padStart(4, '0')}.mp4`);
        const d = sh.frames / FPS;
        // (only the shot right before or after: its clip simply runs on — one longer take; a clip from
        // further away would come back as the same footage twice)
        for (const x of [j - 1, j + 1]) {
            if (x < 0 || x >= shots.length || !files[x] || files[x] === 'merged' || shots[x].used?.kind !== 'video' || !shots[x].usedFile || files[j]) continue;
            const D = probeDuration(shots[x].usedFile);
            const shown = shots[x].shown || segment(D, shots[x].frames / FPS);
            const at = D - (shown.start + shown.len) - 0.5 >= d ? shown.start + shown.len + 0.5 : shown.start - 0.5 >= d ? shown.start - 0.5 - d : null;
            if (at == null) continue;
            try {
                await renderShot(shots[x].used, shots[x].usedFile, out, sh.frames, sh.index + 3, FI(sh), FO(sh), at, null, { beat: sh.beat, lead: sh.lead, end: sh.endFade, tease: sh.tease, strike: sh.strike });
                // (its file too: a shot after it may have to run on from it — without the file that
                // failed and left 7.8 s of black)
                files[j] = out; sh.used = shots[x].used; sh.usedFile = shots[x].usedFile; sh.shown = { start: at, len: d };
            } catch {}
        }
        if (files[j]) continue;
        const prev = j - 1, next = j + 1;
        try {
            if (prev >= 0 && files[prev] && files[prev] !== 'merged' && shots[prev].used && (shots[prev].usedFile || /^(card|diagram)$/.test(shots[prev].used.kind)) && !shots[prev].beat && !sh.lead) {
                await again(prev, shots[prev].frames + sh.frames, { beat: sh.beat ? { ...sh.beat, at: sh.beat.at + shots[prev].frames / FPS } : undefined, dipOut: sh.dipOut, fadeOut: sh.fadeOut, fadeOutAt: sh.fadeOutAt != null ? sh.fadeOutAt + shots[prev].frames / FPS : undefined, endFade: sh.endFade });
                shots[prev].frames += sh.frames; files[j] = 'merged'; log(`  кадър ${sh.index + 1}: предишният продължава`); continue;
            }
            if (next < shots.length && files[next] && files[next] !== 'merged' && shots[next].used && (shots[next].usedFile || /^(card|diagram)$/.test(shots[next].used.kind)) && !sh.beat) {
                await again(next, shots[next].frames + sh.frames, { start: sh.start, lead: sh.lead, dipIn: sh.dipIn, fadeIn: sh.fadeIn, beat: shots[next].beat ? { ...shots[next].beat, at: shots[next].beat.at + d } : undefined, label: null });
                shots[next].frames += sh.frames; files[j] = 'merged'; log(`  кадър ${sh.index + 1}: следващият започва по-рано`); continue;
            }
        } catch (e) { log(`  кадър ${sh.index + 1}: ${e.message}`); }
        // The last resort: a still from the nearest shot already made (60 % into it: past its rise from
        // black, before its fade), held with a slow move — the picture rests on what was just seen. A
        // dark screen under the voice (7.8 s of it, 10.12.2026) only when there is no shot at all.
        let still = false;
        for (const x of [j - 1, j + 1, j - 2, j + 2]) {
            if (still || x < 0 || x >= shots.length || !files[x] || files[x] === 'merged' || !existsSync(files[x])) continue;
            const img = join(work, `still-${sh.index}.jpg`);
            try {
                await ff(['-ss', ((shots[x].frames / FPS) * 0.6).toFixed(2), '-i', files[x], '-frames:v', '1', '-q:v', '2', img]);
                await renderShot({ kind: 'photo', exact: false }, img, out, sh.frames, sh.index + 5, FI(sh), FO(sh), null, null, { beat: sh.beat, lead: sh.lead, end: sh.endFade, tease: sh.tease, strike: sh.strike });
                still = true; log(`  кадър ${sh.index + 1}: без картина — спокоен кадър от съседния (${shots[x].index + 1})`);
            } catch (e) { log(`  кадър ${sh.index + 1}: ${e.message}`); }
        }
        if (!still) await ff(['-f', 'lavfi', '-i', `color=c=0x14171c:s=${W}x${H}:r=${FPS}`, '-frames:v', String(sh.frames), '-vf', `vignette=PI/4${sh.lead ? `,fade=t=in:st=0:d=${sh.lead}` : ''}${sh.endFade ? `,fade=t=out:st=${Math.max(0, d - sh.endFade).toFixed(3)}:d=${sh.endFade}` : ''},${NORM}`, ...ENC, out]);
        files[j] = out;
    }
    // the channel's intro (intro.mjs), out of the last frame before it and into the first after it
    for (const [j, sh] of shots.entries()) {
        if (!sh.ident) continue;
        const { renderIdent } = await import('./intro.mjs');
        const p = files.slice(0, j).findLast((f) => f !== 'merged'), q = files.slice(j + 1).find((f) => f !== 'merged'), a = join(work, 'ident-a.jpg'), b = join(work, 'ident-b.jpg');
        const black = (f) => ff(['-f', 'lavfi', '-i', `color=black:s=${W}x${H}`, '-frames:v', '1', f]);
        await (p ? ff(['-sseof', '-0.3', '-i', p, '-update', '1', '-q:v', '1', a]) : black(a));
        await (q ? ff(['-i', q, '-frames:v', '1', '-q:v', '1', b]) : black(b));
        await renderIdent(a, b, files[j], { w: W, h: H, enc: ENC, vf: NORM, log });
    }
    if (only) return { shots, files, plan, work };
    files.splice(0, files.length, ...files.filter((f) => f !== 'merged'));
    const list = join(work, 'list.txt');
    writeFileSync(list, files.map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join('\n'));
    const part = join(dir, `part-${k}.mp4`);
    await ff(['-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', part]);
    writeFileSync(join(dir, `part-${k}.json`), JSON.stringify(shots.map((s) => ({ index: s.index, used: s.used ? { source: s.used.source, page: s.used.page, author: s.used.author, license: s.used.license, kind: s.used.kind } : null }))));
    rmSync(work, { recursive: true, force: true });
    log(`Част ${k + 1}/${n}: ${shots.length} кадъра за ${Math.round((Date.now() - t0) / 1000)} с → ${part}`);
    return part;
}

// A finished film with some of its shots made again: the timeline stays frame for frame, so the voice, the music and every
// other picture stand where they stood. (A weak picture found by eye must not cost a whole new render.)
export async function redo(dir, film) {
    dir = resolve(dir); film = resolve(film);
    const isNew = (s) => !!s.redo;
    const { shots, files, plan, work } = await renderShard(dir, 0, 1, { only: isNew });
    if (!shots.length) throw new Error('Няма кадри за смяна („redo“ в plan.json).');
    const bad = shots.filter((s, j) => !files[j] || files[j] === 'merged' || !s.used || s.used.kind === 'ident');
    if (bad.length) throw new Error(`Не станаха: кадри ${bad.map((s) => s.index).join(', ')} — филмът остава, както е`);
    const made = new Map(shots.map((s, j) => [s.index, { file: files[j], used: s.used }]));
    // the film is cut only where a run of kept shots begins or ends: every shot starts with a key frame there
    const runs = []; let f = 0;
    plan.shots.forEach((s, i) => {
        if (!runs.length || made.has(i) || made.has(i - 1)) runs.push({ from: f, file: made.get(i)?.file });
        f += s.frames;
    });
    const cuts = runs.slice(1).map((r) => r.from);
    await ff(['-i', film, '-map', '0:v', '-c', 'copy', '-f', 'segment', ...(cuts.length ? ['-segment_frames', cuts.join(',')] : ['-segment_time', '99999']), '-reset_timestamps', '1', join(work, 'old-%04d.mp4')]);
    const old = readdirSync(work).filter((x) => /^old-\d+\.mp4$/.test(x)).sort();
    if (old.length !== runs.length) throw new Error(`Филмът не се реже по тези кадри (${old.length} части вместо ${runs.length}): друг план?`);
    const list = join(work, 'list.txt'), part = join(dir, 'part-0.mp4');
    writeFileSync(list, runs.map((r, i) => `file '${(r.file || join(work, old[i])).replace(/'/g, "'\\''")}'`).join('\n'));
    await ff(['-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', part]);
    writeFileSync(join(dir, 'part-0.json'), JSON.stringify(plan.shots.map((s, i) => { const u = made.get(i)?.used || s.assets?.[0]; return { index: i, used: u ? { source: u.source, page: u.page, author: u.author, license: u.license, kind: u.kind } : null }; })));
    rmSync(work, { recursive: true, force: true });
    log(`Сменени ${shots.length} от ${plan.shots.length} кадъра → ${part}`);
    return part;
}

export async function finish(dir, { upload = false, key = process.env.GEMINI_API_KEY || '' } = {}) {
    dir = resolve(dir);
    const plan = JSON.parse(readFileSync(join(dir, 'plan.json'), 'utf8'));
    const parts = readdirSync(dir).filter((f) => /^part-\d+\.mp4$/.test(f)).sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));
    if (!parts.length) throw new Error('Няма рендирани части.');
    const list = join(dir, 'parts.txt');
    writeFileSync(list, parts.map((f) => `file '${join(dir, f).replace(/'/g, "'\\''")}'`).join('\n'));
    const video = join(dir, 'video.mp4');
    // the sound designer (sound.mjs): the voice over music beds by chapter, with the sounds of the edit;
    // without music (none downloaded) the voice alone, as before
    let audio = join(dir, 'voice.wav'), music = null;
    if (plan.sound !== false) {
        const { mixSound, creditOf } = await import('./sound.mjs');
        const mixed = join(dir, 'mix.m4a');
        music = await mixSound(dir, plan, audio, mixed, { log, map: join(dir, 'sound.json') });
        if (music) {
            audio = mixed;
            plan.musicCredit = creditOf(music);
            // (its voice alone stays beside it, voice-<lang>.m4a: a Short's dub gets music of its own, shorts.mjs)
            // a dubbed track gets the same beds and sounds (on YouTube it replaces the whole audio)
            const dd = join(dir, 'dubs');
            for (const f of existsSync(dd) ? readdirSync(dd).filter((x) => /^audio-[a-z]{2}\.m4a$/.test(x)) : []) {
                const tmp = join(dd, `mixed-${f}`);
                if (await mixSound(dir, plan, join(dd, f), tmp, { log: () => {} })) { renameSync(join(dd, f), join(dd, f.replace('audio-', 'voice-'))); renameSync(tmp, join(dd, f)); log(`Звук: ${f} — същата музика и звуци`); }
            }
        }
    }
    const sub = plan.burnSubtitles ? ['-vf', `subtitles=${join(dir, 'captions.srt').replace(/[:\\']/g, '\\$&')}:force_style='FontSize=20,Outline=1,MarginV=40'`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(plan.crf || 21), '-pix_fmt', 'yuv420p'] : ['-c:v', 'copy'];
    await ff(['-f', 'concat', '-safe', '0', '-i', list, '-i', audio, '-map', '0:v', '-map', '1:a', ...sub,
        // (the mix is stereo already: kept as it is; the voice alone stays mono)
        ...(music ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-b:a', plan.res === 720 ? '80k' : '128k', '-ac', '1', '-ar', '48000']), '-shortest', '-movflags', '+faststart',
        '-metadata', `title=${plan.title}`, '-metadata', 'comment=Озвучено с изкуствен интелект, илюстрирано с истински кадри — Разказвач', video]);
    // Dubbed tracks (scripts/video/dub.mjs) stay separate files (dubs/audio-<lang>.m4a) for YouTube Studio
    // ("Languages"): the film itself carries only its main language, because a player picks an audio
    // stream by the device's language, and YouTube keeps one stream of an upload. plan.multiAudio puts them
    // all in one file (the main language first and default) for players that offer a choice
    const dubs = join(dir, 'dubs');
    const NAME_OF = { bg: 'Български', en: 'English', de: 'Deutsch', es: 'Español', fr: 'Français', it: 'Italiano', pl: 'Polski', ja: '日本語' };
    const main = plan.lang || 'bg';
    const tracks = existsSync(dubs) ? readdirSync(dubs).filter((f) => /^audio-[a-z]{2}\.m4a$/.test(f) && f.slice(6, 8) !== main).sort() : [];
    if (tracks.length && !plan.multiAudio) log(`Дублаж: ${tracks.join(', ')} остават отделни файлове (YouTube Studio → Езици); видеото е само на ${main}`);
    if (tracks.length && plan.multiAudio) {
        const ISO = { bg: 'bul', en: 'eng', de: 'ger', es: 'spa', fr: 'fre', it: 'ita', pl: 'pol', ja: 'jpn' };
        const NAME = { bg: 'Български', en: 'English', de: 'Deutsch', es: 'Español', fr: 'Français', it: 'Italiano', pl: 'Polski', ja: '日本語' };
        const multi = join(dir, 'video-multi.mp4');
        const langs = tracks.map((f) => f.slice(6, 8));
        await ff(['-i', video, ...tracks.flatMap((f) => ['-i', join(dubs, f)]), '-map', '0:v', '-map', '0:a', ...tracks.flatMap((_, k) => ['-map', `${k + 1}:a`]),
            '-c', 'copy', '-metadata:s:a:0', `language=${ISO[main] || main}`, '-metadata:s:a:0', `handler_name=${NAME[main] || main}`, '-disposition:a:0', 'default',
            // (an MP4 keeps a track's name in handler_name)
            ...langs.flatMap((l, k) => [`-metadata:s:a:${k + 1}`, `language=${ISO[l] || l}`, `-metadata:s:a:${k + 1}`, `handler_name=${NAME[l] || l}`, `-disposition:a:${k + 1}`, '0']),
            '-movflags', '+faststart', multi]);
        renameSync(multi, video);
        log(`Езици: ${main} (основен) + ${langs.join(', ')} (${langs.length + 1} аудио писти в едно видео)`);
    }
    // Credits: the assets the parts actually used
    const used = parts.flatMap((p) => { try { return JSON.parse(readFileSync(join(dir, p.replace('.mp4', '.json')), 'utf8')); } catch { return []; } });
    const credits = new Map();
    for (const u of used) {
        const a = u.used;
        if (a && !/^(card|diagram|ident)$/.test(a.kind) && !credits.has(a.page || a.source)) credits.set(a.page || a.source, `${a.source}${a.author ? ` — ${a.author}` : ''}${a.license ? ` (${a.license})` : ''}${a.page ? `: ${a.page}` : ''}`);
    }
    if (plan.musicCredit) credits.set('music', plan.musicCredit);
    const creditLines = [...credits.values()].map((c) => `• ${c}`).join('\n');
    // the research the text stands on (evidence.mjs): the same list in every language
    const SRC_HEAD = { bg: 'Научни източници', en: 'Scientific sources', de: 'Wissenschaftliche Quellen', es: 'Fuentes científicas', fr: 'Sources scientifiques', it: 'Fonti scientifiche', pl: 'Źródła naukowe', ja: '科学的出典' };
    const MORE = { bg: 'Пълният списък с кадри — в закрепения коментар.', en: 'Full list of footage in the pinned comment.', de: 'Vollständige Liste des Bildmaterials im angepinnten Kommentar.', es: 'Lista completa de imágenes en el comentario fijado.', fr: 'Liste complète des images dans le commentaire épinglé.', it: 'Elenco completo dei filmati nel commento fissato.', pl: 'Pełna lista materiałów w przypiętym komentarzu.', ja: '映像の全リストは固定コメントにあります。' };
    // YouTube takes at most 5000 characters: the study titles are shortened first, then the footage
    // list moves to credits.txt (for a pinned comment) — the sources and the AI note always stay
    const srcLinesOf = (cut) => (plan.sources || []).map((s) => `• ${s.title.length > cut ? `${s.title.slice(0, cut - 1)}…` : s.title}${s.url ? ` ${s.url}` : ''}`).join('\n');
    const { hashtags } = await import('./locales.mjs');
    const describe = (l, top, note, head) => `${described(l, top, note, head)}\n${hashtags(l, l === main ? plan.package?.hashtags?.main : l === 'bg' ? plan.package?.hashtags?.bg : plan.package?.i18n?.[l]?.hashtags)}\n`;
    const described = (l, top, note, head) => {
        for (const cut of [400, 110, 70, 55, 40, 28]) {
            const src = srcLinesOf(cut);
            const block = src ? `${SRC_HEAD[l] || SRC_HEAD.en}:\n${src}\n\n` : '';
            const full = `${top}\n\n${block}${note}\n\n${head}:\n${creditLines}\n`;
            if (full.length <= 4900) return full;
            // (never cut through the end: the music's author and licence stand there)
            const short = `${top}\n\n${block}${note}\n\n${MORE[l] || MORE.en}\n`;
            if (cut <= 70 && (short.length <= 4900 || cut === 28)) return short.length <= 4900 ? short : `${top.slice(0, 4900 - note.length - 80)}\n\n${note}\n\n${MORE[l] || MORE.en}\n`;
        }
    };
    const AI = {
        bg: ['Озвучено с изкуствен интелект (Gemini), илюстрирано със свободни видеокадри и архивни материали.', 'Кадри'],
        en: ['Narrated with AI (Gemini), illustrated with free stock footage and archive material.', 'Footage'],
        de: ['Mit KI (Gemini) vertont, illustriert mit freiem Filmmaterial und Archivaufnahmen.', 'Bildmaterial'],
        es: ['Narrado con inteligencia artificial (Gemini), ilustrado con imágenes libres y material de archivo.', 'Imágenes'],
        fr: ['Narration par intelligence artificielle (Gemini), illustrée d’images libres et d’archives.', 'Images'],
        it: ['Narrato con intelligenza artificiale (Gemini), illustrato con filmati liberi e materiale d’archivio.', 'Filmati'],
        pl: ['Narracja AI (Gemini), ilustrowana wolnymi nagraniami i materiałami archiwalnymi.', 'Materiały'],
        ja: ['AI（Gemini）によるナレーション。フリー素材とアーカイブ映像を使用。', '映像'],
    };
    // the music's credit (CC BY) right under the AI note in every description: it always stays
    if (plan.musicCredit) for (const l of Object.keys(AI)) AI[l][0] += `\n${plan.musicCredit}`;
    const [mainNote, mainHead] = AI[main] || AI.en;
    // chapters right under the opening (YouTube reads the timestamps from the description)
    const { chaptersText, packageText, fmtTime, uploadSchedule, scheduleText, endScreen, byHand } = await import('./package.mjs');
    const CH = { bg: 'Глави', en: 'Chapters', de: 'Kapitel', es: 'Capítulos', fr: 'Chapitres', it: 'Capitoli', pl: 'Rozdziały', ja: 'チャプター' };
    const withChapters = (top, l) => { if (plan.format === 'short') return top; const c = chaptersText(plan.package, l === 'bg' && main !== 'bg' ? 'bg' : 'main'); return c ? `${top}\n\n${CH[l] || CH.en}:\n${c}` : top; };
    // the published title and the opening: the package's (attention first), else the script's
    const P = plan.package || {};
    const mainTitle = P.titles?.[0]?.main || plan.title;
    const bgText = describe(main, withChapters(`${mainTitle}\n\n${P.hook?.main || plan.intro}`, main), mainNote, mainHead);
    writeFileSync(join(dir, 'description.txt'), bgText);
    if (!bgText.includes(creditLines.slice(0, 200))) writeFileSync(join(dir, 'credits.txt'), `${creditLines}\n`);
    // Each dubbed language: its own description (title, text, the AI disclosure, the same credits)
    // and its subtitles, plus youtube.txt — everything to paste into YouTube Studio in one place
    const LBL = { titles: 'Заглавия за A/B тест', thumbs: 'Идеи за корица (без текст)', chapters: 'Глави', pinned: 'Закрепен коментар', poll: 'Анкета (Community)', shorts: 'Моменти за Shorts' };
    // when to publish: film on Monday evening, its Shorts spread over the week (package.mjs uploadSchedule)
    const when = plan.format === 'short' ? '\n== ГРАФИК ==\nShort: в ден без друго качване, в 19:00 (София); в Studio „Свързано видео“ → филм по същата тема.\n' : `\n== ГРАФИК (YouTube Studio → Насрочване) ==\n${scheduleText(uploadSchedule(new Date(), P.shorts?.length || 3))}\n\n== НА РЪКА В STUDIO (YouTube не дава друг начин) ==\n${byHand(endScreen(plan.sentences, plan.total), P.shorts?.length)}\n`;
    const pkgBlock = (plan.package ? `\n== ПАКЕТ ЗА ПУБЛИКУВАНЕ — ${NAME_OF[main] || main} ==\n${packageText(plan.package, 'main', LBL)}\n${main !== 'bg' ? `\n== ПАКЕТ ЗА ПУБЛИКУВАНЕ — Български ==\n${packageText(plan.package, 'bg', LBL)}\n` : ''}` : '') + when;
    if (plan.package && !(existsSync(dubs) && readdirSync(dubs).some((f) => /^meta-[a-z]{2}\.json$/.test(f) && f.slice(5, 7) !== main))) writeFileSync(join(dir, 'youtube.txt'), `== ${main} ==\nTitle: ${plan.title}\n\n${bgText}${pkgBlock}`);
    const metas = existsSync(dubs) ? readdirSync(dubs).filter((f) => /^meta-[a-z]{2}\.json$/.test(f) && f.slice(5, 7) !== main).sort() : [];
    if (metas.length) {

        const all = [`== ${main} — ${NAME_OF[main] || main} (основен език) ==\nTitle: ${plan.title}\nSubtitles: captions.srt\n\n${readFileSync(join(dir, 'description.txt'), 'utf8')}`];
        for (const f of metas) {
            const l = f.slice(5, 7);
            let m = {};
            try { m = JSON.parse(readFileSync(join(dubs, f), 'utf8')); } catch {}
            const [note, head] = AI[l] || AI.en;
            const bgPack = l === 'bg' && main !== 'bg';
            const text = describe(l, withChapters(`${(bgPack && P.titles?.[0]?.bg) || m.title || plan.title}\n\n${(bgPack && P.hook?.bg) || m.description || ''}`, l), note, head);
            writeFileSync(join(dir, `description-${l}.txt`), text);
            const srt = join(dubs, `captions-${l}.srt`);
            if (existsSync(srt)) writeFileSync(join(dir, `captions-${l}.srt`), readFileSync(srt));
            all.push(`== ${l} — ${NAME_OF[l] || l} ==\nTitle: ${m.title || plan.title}\nSubtitles: captions-${l}.srt\n\n${text}`);
        }
        writeFileSync(join(dir, 'youtube.txt'), all.join('\n\n') + '\n' + pkgBlock);
        log(`Заглавия, описания и субтитри: ${main} + ${metas.map((f) => f.slice(5, 7)).join(', ')} (youtube.txt)`);
    }
    // every other language (locales.mjs): title, hook, chapters — so each viewer reads it in theirs
    {
        const L10N = await import('./locales.mjs');
        const have = new Set([main, ...metas.map((f) => f.slice(5, 7))]);
        const times = (P.chapters || []).map((c) => fmtTime(c.t));
        const sourcesText = srcLinesOf(110);
        const write = (l, x) => writeFileSync(join(dir, `description-${l}.txt`), L10N.describe(l, { ...x, times, sources: sourcesText, music: plan.musicCredit }));
        if (main !== 'bg' && !have.has('bg') && P.titles?.[0]?.bg) write('bg', { title: P.titles[0].bg, hook: P.hook?.bg || '', hashtags: P.hashtags?.bg, chapters: (P.chapters || []).map((c) => c.bg || c.main) });
        const done = Object.entries(P.i18n || {}).filter(([l]) => !have.has(l));
        for (const [l, x] of done) write(l, x);
        if (done.length) log(`Описания на ${done.length} езика: ${done.map(([l]) => l).join(', ')}`);
        // the pinned comment: the finale's question, then the footage credits (CC licences need them)
        const { pinnedText } = await import('./package.mjs');
        const pin = pinnedText(P.pinned?.main, mainHead, creditLines);
        if (pin) writeFileSync(join(dir, 'pinned.txt'), pin + '\n');
    }
    if (P.tags?.length) writeFileSync(join(dir, 'tags.txt'), P.tags.join(','));
    const clips = used.filter((u) => u.used?.kind === 'video').length;
    log(`Готово: ${video} (${(statSync(video).size / 1048576).toFixed(1)} MB, ${(plan.total / 60).toFixed(1)} мин, ${used.length} кадъра: ${clips} клипа, ${used.length - clips} снимки)`);
    // a film's thumbnail: its strongest frame and the package's first thumbnail text (thumbnail.mjs)
    if (plan.format !== 'short') { const { makeThumbnail } = await import('./thumbnail.mjs'); try { makeThumbnail(dir, plan, log); } catch (e) { log(`Миниатюра: ${e.message}`); } }
    // a Short of its own: the app gets the vertical video (shorts.mjs makes it from video.mp4)
    let toApp = video;
    if (plan.format === 'short') {
        const { shorts } = await import('./shorts.mjs');
        const [v] = await shorts(dir, { log });
        if (v) toApp = v;
    }
    if (upload) {
        const API = (process.env.LIBRARY_API || readFileSync(new URL('../../js/config.js', import.meta.url), 'utf8').match(/LIBRARY_API\s*=\s*'([^']+)'/)?.[1] || '').replace(/\/$/, '');
        const body = readFileSync(toApp);
        const name = `${String(plan.title).replace(/[\\/:*?"<>|\n\r]+/g, ' ').trim().slice(0, 60) || 'видео'}.mp4`;
        const H = { 'X-Rz-Key': key };
        let r, d;
        if (body.length <= 90e6) {
            r = await fetch(`${API}/files?name=${encodeURIComponent(name)}`, { method: 'PUT', headers: { ...H, 'Content-Type': 'video/mp4', 'Content-Length': String(body.length) }, body });
            d = await r.json().catch(() => ({}));
        } else {
            // a 1080p film is hundreds of MB: in 90-MB parts (one request may carry at most 100 MB)
            r = await fetch(`${API}/files?name=${encodeURIComponent(name)}&multipart=1`, { method: 'POST', headers: { ...H, 'Content-Type': 'video/mp4' } });
            d = await r.json().catch(() => ({}));
            if (r.ok) {
                const parts = [];
                const PART = 90e6;
                for (let i = 0, n = 1; i < body.length; i += PART, n++) {
                    const chunk = body.subarray(i, Math.min(body.length, i + PART));
                    let p = null;
                    for (let t = 0; t < 3 && !p; t++) {
                        const pr = await fetch(`${API}/files/${d.id}?upload=${encodeURIComponent(d.upload)}&part=${n}`, { method: 'PUT', headers: { ...H, 'Content-Type': 'application/octet-stream', 'Content-Length': String(chunk.length) }, body: chunk }).catch(() => null);
                        if (pr?.ok) p = await pr.json();
                    }
                    if (!p) { r = { ok: false, status: 'част ' + n }; d = {}; break; }
                    parts.push(p);
                    log(`Качване: ${Math.min(100, Math.round(((i + chunk.length) / body.length) * 100))} %`);
                }
                if (r.ok) {
                    r = await fetch(`${API}/files/${d.id}?upload=${encodeURIComponent(d.upload)}`, { method: 'POST', headers: { ...H, 'Content-Type': 'application/json' }, body: JSON.stringify({ parts, size: body.length }) });
                    d = await r.json().catch(() => ({}));
                }
            }
        }
        if (r.ok) { log(`Линк: ${d.url}`); writeFileSync(join(dir, 'link.txt'), d.url + '\n'); } else log(`Качването не успя: ${d.error || r.status}`);
    }
    await reviewSheets(dir, video).catch((e) => log(`Лист за преглед: ${e.message}`));
    return video;
}

// Sheets for a human look before publishing (review-1.jpg, …): one frame from the middle of every
// shot, its time on it, 6×8 a sheet — a wrong face or a picture that does not fit is seen in a minute
export async function reviewSheets(dir, video) {
    const plan = JSON.parse(readFileSync(join(dir, 'plan.json'), 'utf8'));
    const tmp = join(dir, 'review-frames');
    mkdirSync(tmp, { recursive: true });
    let t = 0;
    const mids = plan.shots.map((s) => { const m = t + s.frames / FPS / 2; t += s.frames / FPS; return m; });
    const mmss = (x) => `${Math.floor(x / 60)}\\:${String(Math.floor(x % 60)).padStart(2, '0')}`;
    const font = FONT ? `:fontfile=${FONT.replace(/[\\:',;\[\]]/g, '\\$&')}` : '';
    for (const [k, m] of mids.entries()) {
        await ff(['-ss', m.toFixed(2), '-i', video, '-frames:v', '1', '-vf', `scale=384:216,drawtext=text='${mmss(m)}'${font}:fontsize=22:fontcolor=yellow:box=1:boxcolor=black@0.6:x=6:y=6`,
            join(tmp, `f-${String(k).padStart(4, '0')}.jpg`)]).catch(() => {});
    }
    const per = 48;
    const files = readdirSync(tmp).filter((f) => f.endsWith('.jpg')).sort();
    for (let i = 0; i * per < files.length; i++) {
        const list = join(tmp, `l${i}.txt`);
        writeFileSync(list, files.slice(i * per, (i + 1) * per).map((f) => `file '${join(tmp, f)}'`).join('\n'));
        const n = Math.min(per, files.length - i * per);
        await ff(['-f', 'concat', '-safe', '0', '-i', list, '-vf', `tile=6x${Math.ceil(n / 6)}:padding=4`, '-frames:v', '1', '-q:v', '4', join(dir, `review-${i + 1}.jpg`)]);
    }
    rmSync(tmp, { recursive: true, force: true });
    log(`Лист за преглед: ${Math.ceil(files.length / per)} (${files.length} кадъра)`);
}

// ---------- CLI ----------
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const [cmd, dir, ...rest] = process.argv.slice(2);
    if (cmd === 'shard') await renderShard(dir, Number(rest[0]), Number(rest[1]));
    else if (cmd === 'redo') await redo(dir, rest[0]);
    else if (cmd === 'finish') await finish(dir, { upload: rest.includes('--upload') });
    else { console.error('shard <dir> <k> <n> | redo <dir> <film.mp4> | finish <dir> [--upload]'); process.exit(1); }
}
