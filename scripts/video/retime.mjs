#!/usr/bin/env node
// Lays a dubbed voice over the picture without long holes, and with no model.
// The picture follows the original paragraphs. Each dubbed sentence is cut out with its silent ends trimmed
// (a short natural tail, faded), and a paragraph's sentences are laid out again in that paragraph's time:
// slowed by at most 12 % (sped up by at most 12 % when long),
// the remaining time spread as pauses between sentences (up to 1 s each), and only what is still left
// goes before and after the paragraph. A pause for thought in the plan keeps its length.
// (A translation shorter than the original used to leave holes of 4–6 s before the next paragraph.)
//
// dub.mjs uses layout() for every new dub. As a command it re-times a finished dub, for free:
//   node scripts/video/retime.mjs <audio.m4a> <captions.srt> <plan.json> <out.m4a> <out.srt> [lang] [--anchor]
//   (--anchor: every sentence at its own picture — anchored())

import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

export const SLOW = 0.88, FAST = 1.12;
const GAP = 0.4, GAP_MAX = 1.0, END = 0.6, LEAD_MAX = 1.0, THR = 500, THR_IN = 110;

// Where to cut a take into sentences. A mark (js/align.js) is where the voice is already LOUD, so a
// soft first consonant (с, х, ф, в, п) lies before it: cut at the mark, it stayed at the end of the
// sentence before and was faded out there ("the first letters are eaten" — the owner, 28.12.2026).
// The cut goes back into the pause: the quietest 20 ms within 0.35 s before the mark (the earliest of
// those about as quiet: the middle of the pause, never the closure inside the consonant).
export function cutPoints(pcm, marks, rate, back = 0.35) {
    const w = Math.max(1, Math.round(rate * 0.02)), h = Math.max(1, Math.round(rate * 0.005));
    return marks.map((m, i) => {
        if (!i || !(m > 0)) return m;
        const z = Math.min(pcm.length, Math.round(m * rate)), a = Math.max(0, Math.round((marks[i - 1] || 0) * rate), z - Math.round(back * rate));
        const e = [];
        for (let p = a; p + w <= z; p += h) { let s = 0; for (let q = p; q < p + w; q++) s += pcm[q] * pcm[q]; e.push([Math.sqrt(s / w), p + w / 2]); }
        if (!e.length) return m;
        const min = Math.min(...e.map((x) => x[0]));
        return e.find((x) => x[0] <= min * 1.4 + 4)[1] / rate;
    });
}

// one sentence: its sound without the silence at its ends (40 ms kept before, 0.22 s of decay after, faded)
export function trimSentence(pcm, rate) {
    let lo = 0, hi = pcm.length - 1;
    while (lo < hi && Math.abs(pcm[lo]) < THR_IN) lo++;      // (a soft consonant is far below THR)
    while (hi > lo && Math.abs(pcm[hi]) < THR) hi--;
    if (hi <= lo) return new Int16Array(0);
    const c = pcm.slice(Math.max(0, lo - Math.round(rate * 0.04)), Math.min(pcm.length, hi + Math.round(rate * 0.22)));
    const fo = Math.min(c.length, Math.round(rate * 0.12)), fi = Math.min(c.length, Math.round(rate * 0.02));
    for (let q = 1; q <= fo; q++) c[c.length - q] = Math.round(c[c.length - q] * ((q - 1) / fo));
    for (let q = 0; q < fi; q++) c[q] = Math.round(c[q] * (q / fi));
    return c;
}

// clips[i]: the trimmed sound of sentence i; S: the plan's sentences ({start, para, pause});
// total: the picture's length in seconds; tempo(pcm, factor): a speed change without a pitch change
// → { pcm, times: [[from, to]] per sentence, slowed, sped, late, length }
export function layout(clips, S, total, { rate, tempo }) {
    if (clips.length !== S.length) throw new Error(`изреченията не съвпадат: ${clips.length} / ${S.length}`);
    const paras = [];
    S.forEach((s, i) => { if (s.para || !paras.length) paras.push([]); paras.at(-1).push(i); });
    const after = (i, last) => (S[i].pause ? S[i].pause + 0.3 : last ? END : GAP);
    const out = new Int16Array(Math.ceil((total + 30) * rate));
    const times = new Array(S.length);
    let cursor = 0, slowed = 0, sped = 0, late = 0, end = 0;
    paras.forEach((idx, k) => {
        const T0 = S[idx[0]].start, T1 = k + 1 < paras.length ? S[paras[k + 1][0]].start : total;
        const start0 = Math.max(T0, cursor);
        if (start0 > T0 + 0.05) late++;
        const gaps = idx.map((i, q) => after(i, q === idx.length - 1));
        const fixed = gaps.reduce((s, g) => s + g, 0);
        const speech = idx.reduce((s, i) => s + clips[i].length / rate, 0);
        if (!speech) return;
        const room = T1 - start0 - fixed;
        let f = room > 0 ? Math.min(FAST, Math.max(SLOW, speech / room)) : FAST;
        if (Math.abs(f - 1) < 0.01) f = 1;
        if (f < 1) slowed++; else if (f > 1) sped++;
        const cl = idx.map((i) => (f === 1 || !clips[i].length ? clips[i] : tempo(clips[i], f)));
        const len = cl.reduce((s, c) => s + c.length / rate, 0);
        // the free time: first the pauses between sentences grow (not a pause for thought), then the
        // paragraph starts a little later (at most 1 s), and the rest stays after it
        let free = room - len;
        const inner = idx.map((i, q) => (q < idx.length - 1 && !S[i].pause ? q : -1)).filter((q) => q >= 0);
        if (free > 0 && inner.length) {
            const add = Math.min(free / inner.length, GAP_MAX - GAP);
            inner.forEach((q) => { gaps[q] += add; });
            free -= add * inner.length;
        }
        let at = start0 + (free > 0 ? Math.min(free / 2, LEAD_MAX) : 0);
        cl.forEach((c, q) => {
            const o = Math.round(at * rate);
            if (o < out.length) out.set(c.subarray(0, Math.min(c.length, out.length - o)), o);
            times[idx[q]] = [at, at + c.length / rate];
            at += c.length / rate;
            end = Math.max(end, at);
            at += gaps[q];
        });
        // the next paragraph may follow its own picture closely, but never over this one's last word
        cursor = end + 0.35;
    });
    // a sentence with no sound (should not happen): a zero-length subtitle at its paragraph's place
    S.forEach((s, i) => { if (!times[i]) times[i] = [s.start, s.start]; });
    const length = Math.max(total, end);
    return { pcm: out.subarray(0, Math.ceil(length * rate)), times, slowed, sped, late, length };
}

// The same, but every sentence starts at ITS OWN picture (S[i].start), not just the paragraph: the
// words and the shot cut for them stay together. A sentence may begin up to EARLY s before its picture,
// up to EARLY_MAX s when it would otherwise leave a hole longer than HOLE s in the voice; it starts late only when the one before is still speaking.
// The paragraph's tempo (≤ 12 % either way) is the smallest change that keeps every sentence within
// LATE_OK of its picture, if one does. → the same result as layout(), plus offsets: [start − picture]
const EARLY = 0.3, EARLY_MAX = 1.0, HOLE = 0.9, LATE_OK = 0.3, MIN_GAP = 0.25;
export function anchored(clips, S, total, { rate, tempo }) {
    if (clips.length !== S.length) throw new Error(`изреченията не съвпадат: ${clips.length} / ${S.length}`);
    const paras = [];
    S.forEach((s, i) => { if (s.para || !paras.length) paras.push([]); paras.at(-1).push(i); });
    const out = new Int16Array(Math.ceil((total + 30) * rate));
    const times = new Array(S.length), offsets = new Array(S.length).fill(0);
    let cursor = 0, slowed = 0, sped = 0, late = 0, end = 0;
    const place = (idx, lens, from) => {
        let c = from; const at = [];
        idx.forEach((i, q) => {
            // up to EARLY before its picture; up to EARLY_MAX when it would leave a hole longer than HOLE
            // (a teaser's line is on its picture to the frame: its sound begins after the 40 ms trimSentence leaves before it)
            const early = S[i].exact ? (S[i].start ? 0.04 : 0) : q ? Math.min(EARLY_MAX, Math.max(EARLY, S[i].start - c - HOLE)) : 0;
            const a = Math.max(S[i].start - early, c); at.push(a); c = a + lens[q] + (S[i].pause ? S[i].pause + 0.3 : S[i].exact ? -0.12 : MIN_GAP);
        });
        return at;
    };
    paras.forEach((idx, k) => {
        const T1 = k + 1 < paras.length ? S[paras[k + 1][0]].start : total;
        const speech = idx.reduce((a, i) => a + clips[i].length / rate, 0);
        if (!speech) return;
        const fixed = idx.reduce((a, i, q) => a + (S[i].pause ? S[i].pause + 0.3 : q < idx.length - 1 ? MIN_GAP : 0), 0);
        const room = T1 - Math.max(S[idx[0]].start, cursor) - fixed;
        // the paragraph's own fit, then faster in small steps while a sentence would still start late
        let f = room > 0 ? Math.min(FAST, Math.max(SLOW, speech / room)) : FAST;
        if (Math.abs(f - 1) < 0.01) f = 1;
        let at;
        for (;;) {
            const lens = idx.map((i) => clips[i].length / rate / f);
            at = place(idx, lens, cursor);
            const worst = Math.max(...idx.map((i, q) => at[q] - S[i].start));
            if (worst <= LATE_OK || f >= FAST) break;
            f = Math.min(FAST, f + 0.02);
        }
        if (f < 1) slowed++; else if (f > 1) sped++;
        const cl = idx.map((i) => (f === 1 || !clips[i].length ? clips[i] : tempo(clips[i], f)));
        at = place(idx, cl.map((c) => c.length / rate), cursor);
        cl.forEach((c, q) => {
            const i = idx[q], o = Math.round(at[q] * rate);
            if (o < out.length) out.set(c.subarray(0, Math.min(c.length, out.length - o)), o);
            times[i] = [at[q], at[q] + c.length / rate];
            offsets[i] = at[q] - S[i].start;
            if (offsets[i] > LATE_OK) late++;
            end = Math.max(end, times[i][1]);
        });
        cursor = end + 0.35;
    });
    S.forEach((s, i) => { if (!times[i]) times[i] = [s.start, s.start]; });
    const length = Math.max(total, end);
    return { pcm: out.subarray(0, Math.ceil(length * rate)), times, offsets, slowed, sped, late, length };
}

export const srtTime = (t) => {
    const ms = Math.round(t * 1000), h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`;
};
export const srt = (times, texts) => times.map(([a, z], i) => `${i + 1}\n${srtTime(a)} --> ${srtTime(Math.max(a + 0.5, z))}\n${texts[i]}\n`).join('\n');

// ---------- re-timing a finished dub (its subtitles mark where each sentence is) ----------
if (process.argv[1] && import.meta.url === (await import('node:url')).pathToFileURL(process.argv[1]).href) {
    const argv = process.argv.slice(2).filter((x) => x !== '--anchor'), ANCHOR = process.argv.includes('--anchor');
    const [audioIn, srtIn, planIn, audioOut, srtOut, lang = 'bg'] = argv;
    if (!srtOut) { console.error('retime.mjs <audio.m4a> <captions.srt> <plan.json> <out.m4a> <out.srt> [lang]'); process.exit(1); }
    const RATE = 24000;
    const ff = (args, input) => { const r = spawnSync('ffmpeg', ['-v', 'error', '-y', ...args], { input, maxBuffer: 1e9 }); if (r.status) throw new Error(String(r.stderr)); return r.stdout; };
    const tempo = (p, f) => { const o = ff(['-f', 's16le', '-ar', String(RATE), '-ac', '1', '-i', 'pipe:0', '-filter:a', `atempo=${f.toFixed(4)}`, '-f', 's16le', '-ar', String(RATE), '-ac', '1', 'pipe:1'], Buffer.from(p.buffer, p.byteOffset, p.byteLength)); return new Int16Array(o.buffer.slice(o.byteOffset, o.byteOffset + (o.length & ~1))); };
    const raw = ff(['-i', audioIn, '-f', 's16le', '-ac', '1', '-ar', String(RATE), 'pipe:1']);
    const pcm = new Int16Array(raw.buffer, raw.byteOffset, raw.length >> 1);
    const sec = (t) => { const [h, m, s] = t.replace(',', '.').split(':'); return +h * 3600 + +m * 60 + +s; };
    const subs = readFileSync(srtIn, 'utf8').trim().split(/\n\s*\n/).map((b) => { const l = b.split('\n'); const [a, z] = l[1].split(' --> ').map(sec); return { a, z, text: l.slice(2).join('\n') }; });
    const S = JSON.parse(readFileSync(planIn, 'utf8')).sentences;
    const total = pcm.length / RATE;
    const clips = subs.map((s, i) => trimSentence(pcm.slice(Math.round(s.a * RATE), Math.min(pcm.length, Math.round((i + 1 < subs.length ? Math.max(s.z, subs[i + 1].a) : s.z + 1) * RATE))), RATE));
    const r = (ANCHOR ? anchored : layout)(clips, S, total, { rate: RATE, tempo });
    ff(['-f', 's16le', '-ar', String(RATE), '-ac', '1', '-i', 'pipe:0', '-c:a', 'aac', '-b:a', '96k', '-ar', '48000', '-ac', '1', '-metadata:s:a:0', `language=${lang}`, audioOut], Buffer.from(r.pcm.buffer, r.pcm.byteOffset, r.pcm.byteLength));
    writeFileSync(srtOut, srt(r.times, subs.map((s) => s.text)));
    console.log(`абзаци забавени ${r.slowed}, ускорени ${r.sped}, закъснели ${r.late}; дължина ${r.length.toFixed(1)} с (картината ${total.toFixed(1)} с)`);
    if (r.offsets) { const o = r.offsets.map(Math.abs).sort((x, y) => x - y); console.log(`изречение спрямо кадъра си: медиана ${o[o.length >> 1].toFixed(2)} с, над 0,7 с: ${o.filter((x) => x > 0.7).length}, най-много ${o.at(-1).toFixed(1)} с`); }
}
