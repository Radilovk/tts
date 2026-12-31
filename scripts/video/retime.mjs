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
// The cut goes back into the pause: the first quiet within 0.35 s before the mark that is a pause (STOP s or more), so that a
// breath stays with the sentence it leads into. A shorter quiet is not one: a last "т", "к" or "п" is a moment of silence (the
// mouth is closed) and then a soft burst, and a cut in that silence left the burst at the start of the next sentence
// ("промива… т" — the owner, 31.12.2026). No real pause: the longest quiet there is.
const STOP = 0.115;
export function cutPoints(pcm, marks, rate, back = 0.35) {
    const w = Math.max(1, Math.round(rate * 0.02)), h = Math.max(1, Math.round(rate * 0.005));
    return marks.map((m, i) => {
        if (!i || !(m > 0)) return m;
        const z = Math.min(pcm.length, Math.round(m * rate)), a = Math.max(0, Math.round((marks[i - 1] || 0) * rate), z - Math.round(back * rate));
        const e = [];
        for (let p = a; p + w <= z; p += h) { let s = 0; for (let q = p; q < p + w; q++) s += pcm[q] * pcm[q]; e.push([Math.sqrt(s / w), p + w / 2]); }
        if (!e.length) return m;
        const min = Math.min(...e.map((x) => x[0]));
        const quiet = Math.max(min * 1.4 + 4, Math.min(33, min * 4)), runs = [];       // (33: about -60 dB)
        for (let k = 0; k < e.length; k++) {
            if (e[k][0] > quiet) continue;
            let j = k; while (j + 1 < e.length && e[j + 1][0] <= quiet) j++;
            // (a quiet that began before the window is as long as it really is)
            let p = e[k][1] - w / 2, s = 0;
            if (!k) do { p -= h; s = 0; for (let q = Math.max(0, p); q < p + w; q++) s += pcm[q] * pcm[q]; } while (p > 0 && Math.sqrt(s / w) <= quiet);
            runs.push({ p, len: (e[j][1] + w / 2 - p) / rate }); k = j;
        }
        const r = runs.find((x) => x.len >= STOP) || runs.sort((x, y) => y.len - x.len)[0];
        return Math.max(0, r.p) / rate + Math.min(0.06, r.len / 2);
    });
}

// a breath taken before the next sentence lies at the end of this one: a short soft sound after a silence. The voice ends before it.
function noBreath(pcm, rate, hi) {
    const F = Math.round(rate * 0.01), rms = (k) => { let s = 0; for (let q = k * F; q < (k + 1) * F; q++) s += pcm[q] * pcm[q]; return Math.sqrt(s / F); };
    let k = Math.floor(hi / F) - 1, soft = 0; const z = k;
    while (k > 0 && rms(k) >= 150 && z - k < 45) { soft = Math.max(soft, rms(k)); k--; }
    let j = k; while (j > 0 && rms(j) < 150) j--;
    return k > 0 && z - k < 45 && k - j >= 12 && soft < 900 && j > 20 ? noBreath(pcm, rate, (j + 1) * F) : hi;
}

// a last "т", "к", "п", "с" is far softer than the vowel before it and comes after a moment of silence: it belongs to the word
// (a breath comes later than that, noBreath). → the end of the sound with it
function lastConsonant(pcm, rate, hi) {
    const F = Math.round(rate * 0.005), rms = (k) => { let s = 0; for (let q = k * F; q < Math.min(pcm.length, (k + 1) * F); q++) s += pcm[q] * pcm[q]; return Math.sqrt(s / F); };
    const from = Math.ceil(hi / F), n = Math.floor(pcm.length / F);
    let end = from, k = from;
    while (k < n && k - end <= 23 && k - from < 60) { if (rms(k) >= 60) end = k + 1; k++; }
    return end > from ? Math.min(pcm.length - 1, end * F) : hi;
}

// one sentence: its sound without the silence at its ends (40 ms kept before, 0.22 s of decay after, faded)
export function trimSentence(pcm, rate) {
    let lo = 0, hi = pcm.length - 1;
    while (lo < hi && Math.abs(pcm[lo]) < THR_IN) lo++;      // (a soft consonant is far below THR)
    while (hi > lo && Math.abs(pcm[hi]) < THR) hi--;
    if (hi <= lo) return new Int16Array(0);
    hi = lastConsonant(pcm, rate, noBreath(pcm, rate, hi));
    // (the decay is as long even when the next sentence follows close: else the fade fell on the last consonant)
    const from = Math.max(0, lo - Math.round(rate * 0.04)), c = new Int16Array(hi + Math.round(rate * 0.22) - from);
    c.set(pcm.subarray(from, Math.min(pcm.length, from + c.length)));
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

// The same, but every sentence starts at ITS OWN picture (S[i].start), not just the paragraph: the words and the shot
// cut for them stay together. For the whole film at once: where each sentence starts and at what tempo, so that together
// they are nearest to their pictures with the least change of the voice (exact, by dynamic programming over a grid of
// starts and tempos). Walking paragraph by paragraph, one long sentence pushed all after it: 34 late, up to 1.3 s, where
// this leaves none past 0.5 s. A sentence is never closer than MIN_GAP to the one before; it may start a little early.
// S[i].exact: on its picture to the frame (a teaser's strike). → the same result as layout(), plus offsets: [start − picture]
const STEP = 0.04, EARLY = 8, LATE = 30, TEMPOS = Array.from({ length: 14 }, (_, k) => 0.9 + 0.02 * k), LATE_OK = 0.3, MIN_GAP = 0.02, LEAD_IN = 0.04, DECAY = 0.22;
export function anchored(clips, S, total, { rate, tempo }) {
    if (clips.length !== S.length) throw new Error(`изреченията не съвпадат: ${clips.length} / ${S.length}`);
    const ids = S.map((_, i) => i).filter((i) => clips[i].length), len = clips.map((c) => c.length / rate);
    // (its sound begins after the 40 ms trimSentence leaves before it)
    const at0 = (i) => Math.max(0, S[i].start - LEAD_IN), nO = EARLY + LATE + 1, nT = TEMPOS.length;
    const own = (i, o, f) => {
        const off = (o - EARLY) * STEP, l = Math.log(TEMPOS[f]);
        if (S[i].exact ? off : at0(i) + off < 0) return Infinity;
        let c = (off < 0 ? 1.2 : 1) * off * off * 6 + (off > 0.32 ? (off - 0.32) * 4 : 0) + (l / 0.07) ** 2 * (l > 0 ? 0.16 : 0.22);
        // a pause for thought: the picture stops on the last word, so the words end there
        if (S[i].pause) c += Math.max(0, at0(i) + off + len[i] / TEMPOS[f] - DECAY - (S[i].end - S[i].pause)) ** 2 * 6;
        // a thought closed, and the film silent over its picture (breathe.mjs): the words end where that silence begins
        else if (S[i].air) c += Math.max(0, at0(i) + off + len[i] / TEMPOS[f] - DECAY - (S[i].end - S[i].air) - 0.3) ** 2 * 6;
        return c;
    };
    let prev = null; const back = [];
    ids.forEach((i, k) => {
        const cost = new Float64Array(nO * nT).fill(Infinity), from = new Int32Array(nO * nT).fill(-1), h = k ? ids[k - 1] : -1, para = !!S[i].para;
        for (let o = 0; o < nO; o++) {
            const a = at0(i) + (o - EARLY) * STEP;
            // the best way here for each tempo before it; the change of tempo is weighed after
            const best = new Float64Array(nT).fill(Infinity), arg = new Int32Array(nT).fill(-1);
            if (k) for (let f = 0; f < nT; f++) for (let q = 0; q < nO; q++) {
                const c = prev[q * nT + f]; if (c === Infinity) continue;
                const gap = a - (at0(h) + (q - EARLY) * STEP + len[h] / TEMPOS[f]), want = S[h].pause ? S[h].pause * 0.5 : para ? 0.25 : S[i].exact || S[h].exact ? 0 : 0.12;
                if (gap < (S[i].exact ? -0.12 : MIN_GAP)) continue;
                // (a gap too short to breathe; a hole in the voice)
                const g = c + (gap < want ? ((want - gap) / 0.15) ** 2 * 0.12 : 0) + (para && !S[h].pause && gap < 0.9 ? ((0.9 - gap) / 0.4) ** 2 * 0.12 : 0) + (!para && !S[h].pause && gap > 0.7 ? (gap - 0.7) ** 2 * 0.8 : 0);
                if (g < best[f]) { best[f] = g; arg[f] = q * nT + f; }
            }
            for (let f = 0; f < nT; f++) {
                const w = own(i, o, f); if (w === Infinity) continue;
                if (!k) { cost[o * nT + f] = w; continue; }
                for (let p = 0; p < nT; p++) {
                    const c = best[p] + w + ((TEMPOS[f] - TEMPOS[p]) / 0.06) ** 2 * (para ? 0.05 : 0.2);
                    if (c < cost[o * nT + f]) { cost[o * nT + f] = c; from[o * nT + f] = arg[p]; }
                }
            }
        }
        // (no room at all, a voice far longer than its pictures: it simply follows the one before)
        if (!cost.some((c) => c < Infinity)) return void back.push(null);
        prev = cost; back.push(from);
    });
    if (back.includes(null)) return follow(clips, S, total, { rate, tempo });
    const start = new Array(S.length), speed = new Array(S.length).fill(1);
    let at = prev ? prev.indexOf(Math.min(...prev)) : -1;
    for (let k = ids.length - 1; k >= 0; k--) { start[ids[k]] = at0(ids[k]) + (Math.floor(at / nT) - EARLY) * STEP; speed[ids[k]] = TEMPOS[at % nT]; at = back[k][at]; }
    return lay(clips, S, total, { rate, tempo, start, speed });
}
// one after the other as fast as it may, each no earlier than its picture
function follow(clips, S, total, { rate, tempo }) {
    let c = 0; const start = S.map((s, i) => { const a = Math.max(s.start - (s.start ? LEAD_IN : 0), c); if (clips[i].length) c = a + clips[i].length / rate / FAST + (s.pause ? s.pause * 0.5 : 0.1); return a; });
    return lay(clips, S, total, { rate, tempo, start, speed: S.map(() => FAST) });
}
function lay(clips, S, total, { rate, tempo, start, speed }) {
    const out = new Int16Array(Math.ceil((total + 30) * rate)), times = new Array(S.length), offsets = new Array(S.length).fill(0);
    let slowed = 0, sped = 0, late = 0, end = 0;
    clips.forEach((clip, i) => {
        if (!clip.length) { times[i] = [S[i].start, S[i].start]; return; }
        const f = speed[i], c = Math.abs(f - 1) < 0.005 ? clip : tempo(clip, f), o = Math.round(start[i] * rate);
        if (f < 0.995) slowed++; else if (f > 1.005) sped++;
        for (let q = 0; q < c.length && o + q < out.length; q++) out[o + q] = Math.max(-32768, Math.min(32767, out[o + q] + c[q]));
        times[i] = [start[i], start[i] + c.length / rate];
        offsets[i] = start[i] + (S[i].start ? LEAD_IN : 0) - S[i].start;
        if (offsets[i] > LATE_OK) late++;
        end = Math.max(end, times[i][1]);
    });
    const length = Math.max(total, end);
    return { pcm: out.subarray(0, Math.ceil(length * rate)), times, offsets, speed, slowed, sped, late, length };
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
