#!/usr/bin/env node
// Soft edges for the narrator's voice: no hard stop before a silence, no hard start after one, and a
// quiet ending after the last word. The times do not move (only the loudness at the edges changes),
// so picture and captions stay where they are.
//
// The cause of a hard stop is fixed where takes are cut (js/narrate.js tidy: after the last sound,
// a quiet final consonant included). This is the safety net for anything still cut while loud (an
// old cached take): a 50 ms fall, so no click; a loud start out of silence rises over 25 ms. A longer
// fall would swallow what is left of the word.
//
//   node scripts/video/soften.mjs <in audio> <out audio> [--tail 2.5]
//     any audio ffmpeg reads → the same, softened, with --tail seconds of silence added at the end

import { spawnSync } from 'node:child_process';

export const TAIL = 2.5;            // seconds the film runs on after the last word (picture fades to black)
const SIL = 40;                     // |sample| below this is silence (≈ -58 dB)
const MIN_GAP = 0.08;               // a silence this long is a pause, not a gap inside a word
const LOUD = 0.012;                 // RMS (of full scale) over the 80 ms before (40 ms after) an edge that makes it a hard edge (≈ -38 dB)
const FADE_OUT = 0.05, FADE_IN = 0.025;   // (only against a click: a longer fall swallowed what was left of a last consonant)

const rms = (pcm, a, b) => {
    a = Math.max(0, a); b = Math.min(pcm.length, b);
    if (b <= a) return 0;
    let s = 0;
    for (let i = a; i < b; i++) s += pcm[i] * pcm[i];
    return Math.sqrt(s / (b - a)) / 32768;
};

// the silences (runs of near-zero samples ≥ MIN_GAP) as [start, end) in samples; the end of the
// sound counts as one
export function silences(pcm, rate) {
    const min = Math.round(rate * MIN_GAP), out = [];
    let i = 0;
    while (i < pcm.length) {
        if (Math.abs(pcm[i]) >= SIL) { i++; continue; }
        let j = i;
        while (j < pcm.length && Math.abs(pcm[j]) < SIL) j++;
        if (j - i >= min || j === pcm.length) out.push([i, j]);
        i = j + 1;
    }
    if (!out.length || out[out.length - 1][1] !== pcm.length) out.push([pcm.length, pcm.length]);
    return out;
}

// pcm: Int16Array (not changed) → a new Int16Array of the same length (+ tail seconds of silence);
// returns { pcm, outs, ins }: how many hard edges were softened
export function softEdges(pcm, rate, { tail = 0 } = {}) {
    const y = new Int16Array(pcm.length + Math.round(rate * tail));
    y.set(pcm);
    const w = Math.round(rate * 0.04), wo = Math.round(rate * 0.08), fo = Math.round(rate * FADE_OUT), fi = Math.round(rate * FADE_IN);
    let outs = 0, ins = 0, prevEnd = 0;
    for (const [a, b] of silences(pcm, rate)) {
        // into the silence: still loud just before it → a fall over FADE_OUT (never past the last silence)
        if (a > prevEnd && rms(pcm, a - wo, a) > LOUD) {
            const from = Math.max(prevEnd, a - fo), n = a - from;
            for (let i = from; i < a; i++) y[i] = Math.round(pcm[i] * Math.cos(((i - from + 1) / n) * Math.PI / 2) ** 2);
            outs++;
        }
        // out of it: a loud start → a short rise
        if (b < pcm.length && rms(pcm, b, b + w) > LOUD) {
            for (let i = 0; i < fi && b + i < pcm.length; i++) y[b + i] = Math.round(pcm[b + i] * Math.sin((i / fi) * Math.PI / 2) ** 2);
            ins++;
        }
        prevEnd = b;
    }
    return { pcm: y, outs, ins };
}

function readPcm(file, rate) {
    const r = spawnSync('ffmpeg', ['-v', 'error', '-i', file, '-ac', '1', '-ar', String(rate), '-f', 's16le', 'pipe:1'], { maxBuffer: 1 << 30 });
    if (r.status !== 0) throw new Error(`ffmpeg: ${String(r.stderr).slice(-300)}`);
    return new Int16Array(r.stdout.buffer, r.stdout.byteOffset, r.stdout.byteLength >> 1);
}

if (import.meta.url === `file://${process.argv[1]}`) {
    const [inp, outp, ...rest] = process.argv.slice(2);
    if (!inp || !outp) { console.error('node scripts/video/soften.mjs <in audio> <out audio> [--tail 2.5]'); process.exit(1); }
    const t = rest.indexOf('--tail');
    const tail = t >= 0 ? Number(rest[t + 1]) || 0 : 0;
    const RATE = 24000;
    const r = softEdges(readPcm(inp, RATE), RATE, { tail });
    const enc = /\.wav$/i.test(outp) ? ['-c:a', 'pcm_s16le'] : ['-c:a', 'aac', '-b:a', '128k', '-ar', '48000'];
    const w = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 's16le', '-ar', String(RATE), '-ac', '1', '-i', 'pipe:0', ...enc, '-ac', '1', outp],
        { input: Buffer.from(r.pcm.buffer, r.pcm.byteOffset, r.pcm.byteLength), maxBuffer: 1 << 30 });
    if (w.status !== 0) { console.error(String(w.stderr)); process.exit(1); }
    console.log(`меко заглъхване: ${r.outs}, меко начало: ${r.ins}; ${(r.pcm.length / RATE).toFixed(2)} с${tail ? ` (+${tail} с тишина в края)` : ''}`);
}
