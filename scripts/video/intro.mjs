// THE CHANNEL'S INTRO (the owner, 30.12.2026: "now it is super, use it for the other films too"). A film that opens with a
// teaser (teaser.mjs) gets it after the teaser's last word; any other film and every Short stay as they are.
// The picture stops on the very frame on which the word ends, the word rings out in a hall and for a second and a half
// nothing happens (the viewer takes the word in); then the camera draws back and that picture turns out to be one chamber of the
// channel's spiral; the dive, the hit, the name; the story's first picture opens out of the emblem's heart.
//
// It is a shot of the plan like any other, so nothing can slip: introduce() opens the hole in the voice and moves everything
// after it by the same whole number of frames — sentences, shots, diagrams, sources on the screen, chapters, Shorts, subtitles.
// The dubs are laid on the plan's times and follow by themselves. No model, no cost.
//   introduce(dir)     after the plan is written (make-video.mjs); a second call changes nothing
//   renderIdent(...)   its picture, from the last frame before it and the first after it (render.mjs)
//   identSound(...)    its music and the ringing word, put into the finished mix (sound.mjs)
//   node scripts/video/intro.mjs <dir>     the first one by hand
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { basename, dirname, join } from 'node:path';
import { cpus } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HOME = join(dirname(fileURLToPath(import.meta.url)), '../../video/brand/intro');
export const FPS = 25;
export const FRAMES = 230;           // 9.2 s
const QUIET = 10 ** (-50 / 20) * 32768;
const r2 = (t) => Math.round(t * 1000) / 1000;

// where the word before the silence that ends at `back` is over, seconds; null: there is no such silence
export function wordEnd(pcm, rate, back) {
    const F = Math.round(rate * 0.01), from = Math.floor(Math.min(pcm.length, (back - 0.25) * rate) / F);
    for (let k = from - 1; k > 0; k--) {
        let e = 0;
        for (let i = k * F; i < (k + 1) * F; i++) e += pcm[i] * pcm[i];
        if (Math.sqrt(e / F) > QUIET) { const t = (k + 1) * 0.01; return back - t >= 0.8 ? t : null; }
    }
    return null;
}

// the plan and its voice with the intro in them → { plan, pcm, add } (the plan is changed), or null: no teaser here
export function openHole(plan, pcm, rate) {
    if (plan.format === 'short' || plan.ident) return null;
    const S = plan.sentences || [], shots = plan.shots || [];
    const j = shots.findIndex((s, k) => s.tease && !shots[k + 1]?.tease), i = S.findIndex((x) => x.pause);
    if (j < 1 || i < 0 || !shots[j + 1] || !S[i + 1]) return null;
    const next = shots[j + 1], back = next.start, last = shots[j];
    if (Math.abs(S[i + 1].start - back) > 0.1) return null;
    const stop = wordEnd(pcm, rate, back);
    if (stop == null || stop <= last.start + 0.2) return null;
    const cut = Math.ceil(stop * FPS - 1e-6), begin = shots.slice(0, j).reduce((a, s) => a + s.frames, 0), end = begin + last.frames;
    const move = cut + FRAMES - end;                     // the frames the film grows by
    if (cut <= begin || move <= 0) return null;
    const add = move / FPS, t = (x) => r2(x + add), late = (x) => x >= back - 0.05;
    for (const s of shots.slice(j + 1)) {
        s.start = t(s.start); s.end = t(s.end);
        if (s.proof?.at != null) s.proof.at = t(s.proof.at);
        for (const a of s.assets || []) if (a.diagram?.t0 != null) a.diagram.t0 = t(a.diagram.t0);
    }
    last.frames = cut - begin; last.end = cut / FPS; delete last.beat;
    shots.splice(j + 1, 0, { start: cut / FPS, end: (cut + FRAMES) / FPS, frames: FRAMES, dipIn: false, dipOut: false, visual: '', label: null, ident: true,
        assets: [{ kind: 'ident', url: 'ident:', source: 'GoDeeper', ok: true, exact: true }] });
    S.forEach((x, k) => { if (k > i) x.start = t(x.start); if (k >= i) x.end = t(x.end); });
    S[i].pause = r2(S[i].pause + add);
    const P = plan.package || {};
    for (const c of P.chapters || []) if (late(c.t)) c.t = t(c.t);
    for (const s of P.shorts || []) if (late(s.start)) { s.start = t(s.start); s.end = t(s.end); }
    plan.total = plan.total + add;
    plan.ident = { at: cut / FPS, end: (cut + FRAMES) / FPS, add };
    // the voice: silence put into its own silence, 0.15 s before it comes back
    const at = Math.round((back - 0.15) * rate), n = Math.round(add * rate), out = new Int16Array(pcm.length + n);
    out.set(pcm.subarray(0, at)); out.set(pcm.subarray(at), at + n);
    return { plan, pcm: out, add, back };
}

// the subtitles moved with it; the teaser's last line leaves the screen soon after its word
export function moveSrt(text, { back, add, at }) {
    const s = (x) => { const [h, m, y] = x.replace(',', '.').split(':').map(Number); return h * 3600 + m * 60 + y; };
    const w = (x) => { const ms = Math.round(x * 1000), p = (v, n = 2) => String(v).padStart(n, '0'); return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`; };
    return text.replace(/(\d+:\d\d:\d\d,\d{3}) --> (\d+:\d\d:\d\d,\d{3})/g, (_, a, b) => {
        const A = s(a), B = s(b);
        return A >= back - 0.05 ? `${w(A + add)} --> ${w(B + add)}` : `${a} --> ${w(Math.min(B, Math.max(A + 0.5, at + 0.6)))}`;
    });
}

// a planned film without its intro, for the rules that measure the opening (check-plan.mjs)
export function withoutIntro(plan) {
    if (!plan?.ident) return plan;
    const { end, add } = plan.ident, m = (x) => ({ ...x, start: x.start >= end - 0.05 ? r2(x.start - add) : x.start, end: x.end >= end - 0.05 ? r2(x.end - add) : x.end, ...(x.pause > add ? { pause: r2(x.pause - add) } : {}) });
    return { ...plan, total: plan.total - add, sentences: plan.sentences.map(m), shots: plan.shots.filter((s) => !s.ident).map(m) };
}

export function introduce(dir, { log = console.log } = {}) {
    const f = (x) => join(dir, x);
    if (!existsSync(f('voice.wav'))) return null;
    const plan = JSON.parse(readFileSync(f('plan.json'), 'utf8')), wav = readFileSync(f('voice.wav'));
    // (the voice as this pipeline writes it: 16-bit mono, a 44-byte header; anything else is left alone)
    if (plan.ident || wav.toString('latin1', 36, 40) !== 'data' || wav.readUInt16LE(22) !== 1 || wav.readUInt16LE(34) !== 16) return null;
    const rate = wav.readUInt32LE(24), body = wav.subarray(44);
    const r = openHole(plan, new Int16Array(body.buffer.slice(body.byteOffset, body.byteOffset + (body.byteLength & ~1))), rate);
    if (!r) return null;
    const head = Buffer.from(wav.subarray(0, 44)); head.writeUInt32LE(36 + r.pcm.byteLength, 4); head.writeUInt32LE(r.pcm.byteLength, 40);
    writeFileSync(f('voice.wav'), Buffer.concat([head, Buffer.from(r.pcm.buffer)]));
    if (existsSync(f('captions.srt'))) writeFileSync(f('captions.srt'), moveSrt(readFileSync(f('captions.srt'), 'utf8'), { ...r, at: plan.ident.at }));
    writeFileSync(f('plan.json'), JSON.stringify(plan));
    log(`Интро: ${plan.ident.at.toFixed(2)}–${plan.ident.end.toFixed(2)} с, филмът става ${(plan.total / 60).toFixed(1)} мин`);
    return plan.ident;
}

const run = (args, input) => new Promise((res, rej) => {
    const p = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: ['pipe', 'inherit', 'inherit'] });
    p.on('error', rej); p.on('exit', (c) => (c ? rej(new Error(`ffmpeg ${c}`)) : res()));
    p.stdin.on('error', () => {}); p.stdin.end(input);
});

// before, after: JPEGs of the film's frames around it → its clip. Drawn in a headless Chrome (GitHub's machines have one), about
// a minute; where that fails, the ready-made one (its chamber holds another picture) with the film's own frames over its two ends
export async function renderIdent(before, after, out, { w = 1920, h = 1080, enc = [], vf = '', work, log = console.log }) {
    const size = `scale=${w}:${h},setsar=1${vf ? `,${vf}` : ''}`, frames = join(work, 'ident');
    const close = [];
    try {
        const { openChrome } = await import('./diagram-render.mjs');
        const files = { 'last.jpg': before, 'next.jpg': after };
        const srv = createServer((q, r) => { const n = basename(q.url); try { r.end(readFileSync(files[n] || join(HOME, 'src', n))); } catch { r.statusCode = 404; r.end(); } });
        await new Promise((r) => srv.listen(0, '127.0.0.1', r)); close.push(() => srv.close());
        mkdirSync(frames, { recursive: true });
        // (each browser draws on about one core)
        const n = Math.max(1, Math.min(4, cpus().length - 1)), t0 = Date.now();
        await Promise.all(Array.from({ length: n }, async (_, k) => {
            const b = await openChrome(['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']); close.push(b.close);
            const { targetId } = await b.send('Target.createTarget', { url: `http://127.0.0.1:${srv.address().port}/ident.html` });
            const { sessionId } = await b.send('Target.attachToTarget', { targetId, flatten: true });
            const js = async (expression) => {
                const r = await b.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
                if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description?.split('\n')[0] || r.exceptionDetails.text);
                return r.result.value;
            };
            for (let q = 0; !(await js("document.readyState==='complete'&&typeof init==='function'").catch(() => false)); q++) { if (q > 200) throw new Error('страницата не се отвори'); await new Promise((r) => setTimeout(r, 100)); }
            await js('Promise.resolve(init()).then(()=>1)');
            for (let i = k; i < FRAMES; i += n) writeFileSync(join(frames, `${String(i).padStart(4, '0')}.jpg`), Buffer.from(await js(`shot(${i / FPS})`), 'base64'));
        }));
        await run(['-framerate', String(FPS), '-i', join(frames, '%04d.jpg'), '-frames:v', String(FRAMES), '-vf', size, ...enc, out]);
        log(`  интро: нарисувано за ${Math.round((Date.now() - t0) / 1000)} с`);
    } catch (e) {
        log(`  интро: рисуването не стана (${e.message}) — готовото`);
        const still = (f) => ['-loop', '1', '-framerate', String(FPS), '-t', String(FRAMES / FPS), '-i', f];
        await run(['-i', join(HOME, 'godeeper-intro.mp4'), ...still(before), ...still(after), '-filter_complex',
            `[1:v]scale=1920:1080,format=yuva420p,fade=t=out:st=1.5:d=0.7:alpha=1[a];[2:v]scale=1920:1080,format=yuva420p,fade=t=in:st=8.75:d=0.4:alpha=1[b];[0:v]scale=1920:1080[m];[m][a]overlay=eof_action=pass[x];[x][b]overlay=eof_action=pass,${size}[v]`,
            '-map', '[v]', '-frames:v', String(FRAMES), ...enc, out]);
    } finally { for (const c of close.reverse()) await c(); rmSync(frames, { recursive: true, force: true }); }
    return out;
}

const pcmOf = (args, rate, ch) => {
    const r = spawnSync('ffmpeg', ['-v', 'error', ...args, '-ac', String(ch), '-ar', String(rate), '-f', 's16le', 'pipe:1'], { maxBuffer: 1 << 30 });
    if (r.status) throw new Error(`ffmpeg: ${String(r.stderr).slice(0, 200)}`);
    return new Int16Array(r.stdout.buffer.slice(r.stdout.byteOffset, r.stdout.byteOffset + (r.stdout.byteLength & ~1)));
};
const MUSIC = 10 ** (-5 / 20);       // the ident's own cue against a film at -14 LUFS
const HALL = JSON.parse(readFileSync(join(HOME, 'hall.json'), 'utf8'));
// the film's mix (a WAV, changed in place): it goes out on the teaser's last word, which rings out with its blow; then the
// ident's cue; the film's sound is back with the story. voice: the bare voice of this mix (a dub's word ends in its own time)
export function identSound(mix, voice, ident) {
    const R = 48000, L = 24000, r = Math.round;
    const m = pcmOf(['-i', mix], R, 2), v = pcmOf(['-ss', '0', '-t', ident.end.toFixed(3), '-i', voice], L, 1);
    const stop = Math.min(ident.at + 1.2, Math.max(ident.at - 1, wordEnd(v, L, ident.end) ?? ident.at));
    const a = stop - 0.34, n = r(0.43 * L), dry = Float32Array.from({ length: n }, (_, i) => (v[r(a * L) + i] || 0) / 32768);
    const g = Math.min(4, HALL.word / (Math.sqrt(dry.reduce((s, x) => s + x * x, 0) / n) + 1e-6));
    const blow = Float32Array.from({ length: n }, (_, i) => { const k = 2 * (r(a * L) + i) * 2; return ((m[k] || 0) + (m[k + 1] || 0)) / 65536; });
    const tail = [];
    for (const [src, file, gain] of [[dry, 'hall-word.flac', g * HALL.wordGain], [blow, 'hall-blow.flac', HALL.blowGain]]) {
        const h = pcmOf(['-i', join(HOME, file)], L, 2), len = h.length / 2;
        for (const c of [0, 1]) {
            const y = (tail[c] ||= new Float32Array(len + n));
            for (let i = 0; i < n; i++) { const x = (src[i] * gain) / 32768; if (Math.abs(x) > 1e-9) for (let k = 0; k < len; k++) y[i + k] += x * h[2 * k + c]; }
        }
    }
    const cue = pcmOf(['-i', join(HOME, 'ident.flac')], R, 2), i0 = r(a * R), iA = r(ident.at * R), iZ = r(ident.end * R), out = r((stop + 0.02) * R), fade = 0.36 * R, inn = 0.05 * R;
    for (let i = i0; i < iZ + inn && 2 * i + 1 < m.length; i++) {
        const keep = i >= iZ ? (i - iZ) / inn : i < out ? 1 : Math.cos((Math.PI / 2) * Math.min(1, (i - out) / fade));
        const q = (i - i0) / 2, k = Math.floor(q), f = q - k;
        for (const c of [0, 1]) {
            const y = tail[c], t = k + 1 < y.length ? y[k] * (1 - f) + y[k + 1] * f : 0, z = i >= iA ? (cue[2 * (i - iA) + c] || 0) * MUSIC : 0;
            m[2 * i + c] = Math.max(-32440, Math.min(32440, r(m[2 * i + c] * keep + t * 32768 + z)));
        }
    }
    const b = Buffer.from(m.buffer), h = Buffer.alloc(44);
    h.write('RIFF', 0); h.writeUInt32LE(36 + b.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(2, 22);
    h.writeUInt32LE(R, 24); h.writeUInt32LE(R * 4, 28); h.writeUInt16LE(4, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(b.length, 40);
    writeFileSync(mix, Buffer.concat([h, b]));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    if (!process.argv[2]) { console.error('intro.mjs <dir>'); process.exit(1); }
    if (!introduce(process.argv[2])) console.log('Интро: няма тийзър (или вече е сложено) — филмът остава, както е');
}
