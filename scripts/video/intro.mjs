// THE CHANNEL'S INTRO (the owner, 30.12.2026: "now it is super, use it for the other films too"). A film that opens with a
// teaser (teaser.mjs) gets it after the teaser's last word; any other film and every Short stay as they are.
// The picture stops on the very frame on which the word ends and for a second and a half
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
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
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

// that word itself, { a, b } in seconds, and `from`: where the silence before it begins; null when it cannot be told apart
// (nothing is silent before it, or it is no single word)
export function lastWord(pcm, rate, back) {
    const b = wordEnd(pcm, rate, back);
    if (b == null) return null;
    const F = Math.round(rate * 0.01), loud = (k) => { let e = 0; for (let i = k * F; i < (k + 1) * F; i++) e += pcm[i] * pcm[i]; return Math.sqrt(e / F) > QUIET; };
    let k = Math.round(b * 100) - 1, still = 0;
    for (; k >= 0 && still < 12; k--) still = loud(k) ? 0 : still + 1;
    if (still < 12) return null;
    const a = (k + 1 + still) * 0.01;
    while (k > 0 && !loud(k)) k--;
    return b - a >= 0.12 && b - a <= 1.3 ? { a, b, from: (k + 1) * 0.01 } : null;
}

// The last word of a teaser is stressed by what stands before it: a real pause. Read in one go it came 0.3 s after the word before.
// The silence there grows to WAIT, the picture before it lasts longer, all after it moves by the same whole frames.
// → { pcm, add, back } (the plan is changed), or null: it waits enough, or cannot be told apart
const WAIT = 0.7;
export function waitWord(plan, pcm, rate) {
    const S = plan.sentences || [], shots = plan.shots || [], i = S.findIndex((x) => x.pause), j = shots.findIndex((s, k) => s.tease && !shots[k + 1]?.tease);
    if (plan.format === 'short' || i < 0 || j < 1 || !S[i + 1]) return null;
    const w = lastWord(pcm, rate, S[i + 1].start), cut = shots[j].start;
    if (!w || cut < w.from - 0.05 || cut > w.a + 0.1) return null;
    const n = Math.round((WAIT - (w.a - w.from)) * FPS), add = n / FPS;
    if (n < 2) return null;
    shots[j - 1].frames += n; shots[j - 1].end = r2(shots[j - 1].end + add);
    for (const s of shots.slice(j)) {
        s.start = r2(s.start + add); s.end = r2(s.end + add);
        if (s.proof?.at != null) s.proof.at = r2(s.proof.at + add);
        for (const a of s.assets || []) if (a.diagram?.t0 != null) a.diagram.t0 = r2(a.diagram.t0 + add);
    }
    S.forEach((x, k) => { if (k > i) x.start = r2(x.start + add); if (k >= i) x.end = r2(x.end + add); });
    const P = plan.package || {};
    for (const c of P.chapters || []) if (c.t > cut) c.t = r2(c.t + add);
    for (const s of P.shorts || []) if (s.start > cut) { s.start = r2(s.start + add); s.end = r2(s.end + add); }
    if (plan.ident) { plan.ident.at = r2(plan.ident.at + add); plan.ident.end = r2(plan.ident.end + add); }
    plan.total += add;
    const at = Math.round(((w.from + w.a) / 2) * rate), len = Math.round(add * rate), out = new Int16Array(pcm.length + len);
    out.set(pcm.subarray(0, at)); out.set(pcm.subarray(at), at + len);
    return { pcm: out, add, back: S[i + 1].start - add };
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
    const pcm = new Int16Array(body.buffer.slice(body.byteOffset, body.byteOffset + (body.byteLength & ~1))), w = waitWord(plan, pcm, rate), r = openHole(plan, w?.pcm || pcm, rate);
    if (!r) return null;
    if (w) { r.add += w.add; r.back = w.back; }
    const head = Buffer.from(wav.subarray(0, 44)); head.writeUInt32LE(36 + r.pcm.byteLength, 4); head.writeUInt32LE(r.pcm.byteLength, 40);
    writeFileSync(f('voice.wav'), Buffer.concat([head, Buffer.from(r.pcm.buffer)]));
    if (existsSync(f('captions.srt'))) writeFileSync(f('captions.srt'), moveSrt(readFileSync(f('captions.srt'), 'utf8'), { ...r, at: plan.ident.at }));
    writeFileSync(f('plan.json'), JSON.stringify(plan));
    log(`Интро: ${plan.ident.at.toFixed(2)}–${plan.ident.end.toFixed(2)} с, филмът става ${(plan.total / 60).toFixed(1)} мин`);
    return plan.ident;
}

// Its picture. All that is the same in every film was drawn once (video/brand/intro/src/bake.js): base.mp4, black where the film's
// two pictures come, and matte.mp4, how much of them each point shows. Here each film's own go in: before (a JPEG of the
// last frame before it) in the chamber the camera leaves, after in the emblem's heart. No browser, half a minute.
const W0 = 1920, H0 = 1080, HOLD = 160, OPEN = 217;     // before HOLD the first picture is seen, from OPEN the second
const cl = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), es = (v) => { const x = cl(v); return x * x * (3 - 2 * x); }, mix = (a, b, x) => a + (b - a) * x;
// where the first picture is at t: { cx, cy, s } — its middle and size on the screen (1: it fills it), as ident.html's camera sees it
const LG = 1.02, AWAY = 1.0, OUT = 3.3, IN = 4.55, HIT = 6.7, PC = (1.5 - (0.62 * 0.25 + 0.13 * 0.5)) * Math.PI / 4, RC = Math.exp(LG * (0.5 + PC / 2 / Math.PI));
const PX = -RC * Math.cos(PC), PY = RC * Math.sin(PC), S0 = 0.185 * RC, S1 = 1.42 * RC;
export function chamber(t) {
    const u = cl((t - AWAY) / OUT), e = u ** 3 * (u * (u * 6 - 15) + 10), s = S0 * (S1 / S0) ** (1 - (1 - e) ** 1.25), g = (s - S0) / (S1 - S0);
    const a = Math.min(t, HIT - 0.3) - IN, z = a <= 0 ? 0 : 0.05 * a + 0.24 * a ** 3.1;
    const l = Math.log(s) + 0.018 * es(t / (AWAY + OUT * 0.6)) - LG * z, S = Math.exp(l), q = -0.10 * es((t - AWAY) / OUT) - 0.02 * Math.max(0, t - AWAY - 1.2) ** 1.3 - 0.24 * z;
    const x = (PX * (1 - g) - PX) / S, y = (PY * (1 - g) - PY) / S, c = Math.cos(q), n = Math.sin(q);
    return { cx: -(x * c + y * n), cy: -(-x * n + y * c), s: (RC / S) * 0.185 * (1 + 0.95 * es((t - AWAY - 0.25) / 1.5)) };
}
// raw frames out of a file, one at a time
async function* framesOf(file, fmt, size) {
    const p = spawn('ffmpeg', ['-v', 'error', '-i', file, '-pix_fmt', fmt, '-f', 'rawvideo', 'pipe:1'], { stdio: ['ignore', 'pipe', 'inherit'] });
    let buf = Buffer.allocUnsafe(size), n = 0;
    for await (const d of p.stdout) for (let o = 0; o < d.length;) { const k = Math.min(size - n, d.length - o); d.copy(buf, n, o, o + k); n += k; o += k; if (n === size) { yield buf; buf = Buffer.allocUnsafe(size); n = 0; } }
}
const picture = (f) => { const r = spawnSync('ffmpeg', ['-v', 'error', '-i', f, '-frames:v', '1', '-vf', `scale=${W0}:${H0}:force_original_aspect_ratio=increase,crop=${W0}:${H0}`, '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1'], { maxBuffer: 1e8 }); if (r.status || r.stdout.length !== W0 * H0 * 3) throw new Error(`интро: кадърът ${f} не се прочете`); return r.stdout; };

// out[p] += matte × the picture, scaled by z about its middle at (mx, my); several places in one frame blur its movement
function lay(out, matte, pic, places) {
    const n = places.length, last = W0 - 1.001, low = H0 - 1.001, fold = (v, m) => { let a = Math.abs(v) % (2 * m); return a > m ? 2 * m - a : a; };
    for (let y = 0, p = 0; y < H0; y++) for (let x = 0; x < W0; x++, p++) {
        const m = matte[p];
        if (m < 2) continue;
        let r = 0, g = 0, b = 0;
        for (const { mx, my, z } of places) {
            const u = fold((x + 0.5 - mx) / z + W0 / 2 - 0.5, last), v = fold((y + 0.5 - my) / z + H0 / 2 - 0.5, low), i = u | 0, j = v | 0, fx = u - i, fy = v - j;
            const a = (j * W0 + i) * 3, c = a + W0 * 3, w0 = (1 - fx) * (1 - fy), w1 = fx * (1 - fy), w2 = (1 - fx) * fy, w3 = fx * fy;
            r += pic[a] * w0 + pic[a + 3] * w1 + pic[c] * w2 + pic[c + 3] * w3;
            g += pic[a + 1] * w0 + pic[a + 4] * w1 + pic[c + 1] * w2 + pic[c + 4] * w3;
            b += pic[a + 2] * w0 + pic[a + 5] * w1 + pic[c + 2] * w2 + pic[c + 5] * w3;
        }
        const k = m / 255 / n, q = p * 3;
        out[q] = Math.min(255, out[q] + r * k + 0.5); out[q + 1] = Math.min(255, out[q + 1] + g * k + 0.5); out[q + 2] = Math.min(255, out[q + 2] + b * k + 0.5);
    }
}
// the bloom and the vignette of the page, over the picture too
const w4 = W0 / 4, h4 = H0 / 4, dark = (() => { const v = new Float32Array(W0 * H0); for (let y = 0, p = 0; y < H0; y++) for (let x = 0; x < W0; x++, p++) v[p] = 0.6 * cl((Math.hypot(x + 0.5 - W0 / 2, y + 0.5 - H0 / 2) - H0 * 0.45) / (W0 * 0.62 - H0 * 0.45)); return v; });
function finishFrame(o, seen, vig) {
    const small = new Float32Array(w4 * h4 * 3), tmp = new Float32Array(w4 * h4 * 3);
    for (let y = 0; y < H0; y++) for (let x = 0; x < W0; x++) { const a = (y * W0 + x) * 3, b = ((y >> 2) * w4 + (x >> 2)) * 3; small[b] += o[a]; small[b + 1] += o[a + 1]; small[b + 2] += o[a + 2]; }
    // (three box blurs: a Gaussian of 9)
    const box = (src, dst, len, lines, step, line) => { const R = 8; for (let l = 0; l < lines; l++) for (let c = 0; c < 3; c++) { const s0 = l * line + c; let sum = 0; for (let i = -R; i <= R; i++) sum += i < 0 || i >= len ? 0 : src[s0 + i * step]; for (let i = 0; i < len; i++) { dst[s0 + i * step] = sum / (2 * R + 1); const p = i + R + 1, q = i - R; sum += (p < len ? src[s0 + p * step] : 0) - (q >= 0 ? src[s0 + q * step] : 0); } } };
    let a = small, b = tmp;
    for (let k = 0; k < 3; k++) { box(a, b, w4, h4, 3, w4 * 3); box(b, a, h4, w4, w4 * 3, 3); }
    const gain = (0.42 * seen * 0.9) / 16;
    for (let y = 0, p = 0; y < H0; y++) {
        const v = Math.max(0, Math.min(h4 - 1.001, (y + 0.5) / 4 - 0.5)), j = v | 0, fy = v - j;
        for (let x = 0; x < W0; x++, p++) {
            const u = Math.max(0, Math.min(w4 - 1.001, (x + 0.5) / 4 - 0.5)), i = u | 0, fx = u - i, n = (j * w4 + i) * 3, d = n + w4 * 3, k = 1 - vig[p] * seen, q = p * 3;
            for (let c = 0; c < 3; c++) {
                const gl = (a[n + c] * (1 - fx) * (1 - fy) + a[n + c + 3] * fx * (1 - fy) + a[d + c] * (1 - fx) * fy + a[d + c + 3] * fx * fy) * gain, w = o[q + c];
                o[q + c] = (w + gl * (1 - w / 255)) * k + 0.5;
            }
        }
    }
}
export async function renderIdent(before, after, out, { w = W0, h = H0, enc = [], vf = '', log = console.log }) {
    const t0 = Date.now(), one = picture(before), two = picture(after), vig = dark(), size = W0 * H0;
    const ff = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${W0}x${H0}`, '-framerate', String(FPS), '-i', 'pipe:0', '-vf', `scale=${w}:${h},setsar=1${vf ? `,${vf}` : ''}`, ...enc, out], { stdio: ['pipe', 'inherit', 'inherit'] });
    const done = new Promise((res, rej) => { ff.on('error', rej); ff.on('exit', (c) => (c ? rej(new Error(`ffmpeg ${c}`)) : res())); });
    done.catch(() => {}); ff.stdin.on('error', () => {});
    const mattes = framesOf(join(HOME, 'matte.mp4'), 'gray', size);
    let i = 0;
    for await (const o of framesOf(join(HOME, 'base.mp4'), 'rgb24', size * 3)) {
        const m = (await mattes.next()).value, t = i / FPS;
        if (i < HOLD) {
            // (five moments of the shutter, as the page has them; a picture that stands still needs one)
            const at = (x) => { const c = chamber(x); return { mx: W0 / 2 + c.cx * H0 / 2, my: H0 / 2 - c.cy * H0 / 2, z: c.s }; }, a = at(t), b = at(t + 0.024), still = Math.hypot(a.mx - b.mx, a.my - b.my) + Math.abs(a.z - b.z) * 1000 < 1;
            lay(o, m, one, still ? [a] : [0.1, 0.3, 0.5, 0.7, 0.9].map((k) => ({ mx: mix(a.mx, b.mx, k), my: mix(a.my, b.my, k), z: mix(a.z, b.z, k) })));
            const seen = es((t - AWAY - 0.25) / 1.5);
            if (seen > 0) finishFrame(o, seen, vig);
        } else if (i >= OPEN) {
            const e = cl((t - 8.7) / 0.48) ** 2.6, r = 6 + e * 1250, k = es(r / 600);
            lay(o, m, two, [{ mx: mix(W0 / 2 + 55.8, W0 / 2, k), my: mix(H0 * 0.375 + 82.8, H0 / 2, k), z: cl((r / 540) * 1.03 + 0.02) }]);
        }
        if (!ff.stdin.write(o)) await Promise.race([new Promise((r) => ff.stdin.once('drain', r)), done]);
        i++;
    }
    ff.stdin.end(); await done;
    if (i !== FRAMES) throw new Error(`интро: ${i} кадъра вместо ${FRAMES}`);
    log(`  интро: сглобено за ${Math.round((Date.now() - t0) / 1000)} с`);
    return out;
}

const pcmOf = (args, rate, ch) => {
    const r = spawnSync('ffmpeg', ['-v', 'error', ...args, '-ac', String(ch), '-ar', String(rate), '-f', 's16le', 'pipe:1'], { maxBuffer: 1 << 30 });
    if (r.status) throw new Error(`ffmpeg: ${String(r.stderr).slice(0, 200)}`);
    return new Int16Array(r.stdout.buffer.slice(r.stdout.byteOffset, r.stdout.byteOffset + (r.stdout.byteLength & ~1)));
};
const MUSIC = 10 ** (-5 / 20);       // the ident's own cue against a film at -14 LUFS
// The teaser's last word and the ident's cue, put into the film's mix (a WAV, changed in place). A narrator's word is dry and ends
// within a tenth of a second: with nothing after it, it sounds cut (the owner heard just that). So it rings out in a hall, the word
// alone, until the cue takes over; no hit, no rise. RING: how far under the word its tail begins, dB; set by the word as it is in
// this mix, so a dub's word rings the same. voice: the bare voice of this mix (a dub's word ends in its own time)
const RING = 9;
export function identSound(mix, voice, ident) {
    const R = 48000, L = 24000, r = Math.round, m = pcmOf(['-i', mix], R, 2), v = pcmOf(['-ss', '0', '-t', ident.end.toFixed(3), '-i', voice], L, 1);
    const stop = Math.min(ident.at + 1.2, Math.max(ident.at - 1, wordEnd(v, L, ident.end) ?? ident.at)), w = lastWord(v, L, ident.end);
    const a = w && w.b === stop ? Math.max(stop - 0.7, w.a - 0.02) : stop - 0.34, n = r((stop + 0.09 - a) * L), i0 = r(a * R);
    const hall = pcmOf(['-i', join(HOME, 'hall.flac')], L, 2), len = hall.length / 2, tail = [0, 1].map(() => new Float32Array(len + n));
    for (let i = 0; i < n; i++) { const x = (v[r(a * L) + i] || 0) / 32768; if (Math.abs(x) > 1e-6) for (const c of [0, 1]) for (let k = 0; k < len; k++) tail[c][i + k] += x * hall[2 * k + c]; }
    const level = (x, from, to, step) => { let e = 0, q = 0; for (let k = r(from); k < to; k += step) { e += (x[k] || 0) ** 2; q++; } return Math.sqrt(e / Math.max(1, q)); };
    const said = level(m, 2 * i0, 2 * stop * R, 1), wet = Math.max(...tail.map((y) => level(y, (stop + 0.03 - a) * L, (stop + 0.13 - a) * L, 1))), g = wet ? (said / wet) * 10 ** (-RING / 20) : 0;
    for (let i = 0; i < 2 * (len + n) && 2 * (i0 + i) + 1 < m.length; i++) {
        const k = i >> 1, f = (i & 1) / 2;
        for (const c of [0, 1]) { const y = tail[c], z = 2 * (i0 + i) + c; m[z] = Math.max(-32440, Math.min(32440, r(m[z] + g * (y[k] * (1 - f) + (y[k + 1] || 0) * f)))); }
    }
    const cue = pcmOf(['-i', join(HOME, 'ident.flac')], R, 2), iA = r(ident.at * R), iZ = r(ident.end * R);
    for (let k = 2 * iA; k < 2 * iZ && k < m.length; k++) m[k] = Math.max(-32440, Math.min(32440, r(m[k] + (cue[k - 2 * iA] || 0) * MUSIC)));
    const b = Buffer.from(m.buffer), h = Buffer.alloc(44);
    h.write('RIFF', 0); h.writeUInt32LE(36 + b.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(2, 22);
    h.writeUInt32LE(R, 24); h.writeUInt32LE(R * 4, 28); h.writeUInt16LE(4, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(b.length, 40);
    writeFileSync(mix, Buffer.concat([h, b]));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    if (!process.argv[2]) { console.error('intro.mjs <dir>'); process.exit(1); }
    if (!introduce(process.argv[2])) console.log('Интро: няма тийзър (или вече е сложено) — филмът остава, както е');
}
