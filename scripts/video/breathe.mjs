#!/usr/bin/env node
// ROOM TO THINK (the owner, 31.12.2026: "the picture stays, the voice falls silent, the thought is finished before the new one
// begins; or a picture opens without a voice, and then it speaks"). Measured on nine films: the voice went from 127 to 170 words a
// minute, a shot from 7.7 to 5.6 s, and the longest stretch without a rest from 3 to 7 minutes; the silence at a change of
// paragraph was often shorter than between two sentences, with the picture blinking to black in it 36 times a film.
//
// Every picture belongs to a voice (the owner, the same day, on the first try: "a shot without a voice must go on AFTER the voice, not
// begin and end without one; or it opens, prepares you, and in a moment the voice comes"). So nothing is put between two shots:
// the last one plays on, or the next one opens a little before its line. A silent shot of its own keeps the viewer waiting for words.
//
// Silence by the weight of the break, so that the ear hears what belongs together:
//   inside a paragraph       at most INSIDE s: one situation, one thought, the sentences stand close
//   a new paragraph          PARA s   another place, example or direction: the mechanism is over, now an experiment
//   "…~"  an idea is closed  IDEA s   the picture finishes the thought under the music, the next one opens before the voice
//   "…~~" a big turn         SCENE s  the same, longer, and the picture goes down slowly at its end
// "…" (rest, fade to black) and "…!" (freeze) stay what they were: they stress a line; these let it be taken in.
//
// It works on the finished plan and its voice, like the intro: everything after a hole moves by the same whole number of frames
// (sentences, shots, diagrams, sources, chapters, Shorts, subtitles). No model, no cost. It runs before the intro is put in.
//   breathe(dir)                      after the plan is written (make-video.mjs)
//   node scripts/video/breathe.mjs <dir> [{"12":"idea","40":"scene"}]     by hand: after which sentences
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { hushes } from './teaser.mjs';
import { moveSrt } from './intro.mjs';
import { settled } from './diagrams.mjs';

export const FPS = 25, INSIDE = 0.65, PARA = 1.4, IDEA = 2.6, SCENE = 4;
export const AIR = { idea: IDEA, scene: SCENE };
export const RESTLESS = 120;          // seconds without any rest after which a listener is tired (a warning)
const BEFORE = { para: 0.45, idea: 1.1, scene: 1.3 };     // the next picture is seen so long before its voice (never a hole: the rest is the last picture's)
const r2 = (t) => Math.round(t * 1000) / 1000;
const key = (a) => a?.page || a?.url || '';

// a drawing that goes on over the hole: what it does after it comes later by as much (T = seconds from its start)
function holdDiagram(d, T, add) {
    const move = (o) => { for (const [k, v] of Object.entries(o)) { if (v && typeof v === 'object') move(v); else if (/^(t|showAt|off|back|grab|breaks|burst|hit|makes)$/.test(k) && Number.isFinite(v) && v > T) o[k] = r2(v + add); } };
    const { t0, d: len, ...rest } = d;
    move(rest); Object.assign(d, rest, { t0, d: r2(len + add) });
}

// The real quiet in the voice's own silence [a, b]: from where the last word has died away to where the narrator breathes in. A pause
// is opened, or shortened, only there, so the breath stays whole and leads into the next word. (Counted as silence, a breath was
// cut in two by the pause: half a gasp, two seconds of nothing, the other half.) → [from, to] seconds; from = to: only a dip
const HUSH = -64;
export function hush(pcm, rate, [a, b]) {
    const F = Math.round(rate * 0.01), at = Math.round(a * rate), n = Math.max(1, Math.floor(((b - a) * rate) / F)), db = [];
    for (let k = 0; k < n; k++) { let e = 0; for (let i = at + k * F; i < at + (k + 1) * F; i++) e += (pcm[i] || 0) ** 2; db.push(10 * Math.log10(e / F / 32768 ** 2 + 1e-12)); }
    // (over 50 ms: a tick is not a breath)
    const lv = db.map((_, k) => { const w = db.slice(Math.max(0, k - 2), k + 3).sort((x, y) => x - y); return w[w.length >> 1]; });
    // the longest quiet: before a breath it is long, after it a moment, and inside a word ("cost": before its t) shorter still
    let best = null;
    for (let k = 0; k < n; k++) {
        if (lv[k] >= HUSH) continue;
        let z = k;
        while (z < n && lv[z] < HUSH) z++;
        if (!best || z - k > best[1] - best[0]) best = [k, z];
        k = z;
    }
    if (best && best[1] - best[0] >= 5) return best.map((k) => a + k * 0.01);
    // no real quiet: the dip before the sound rises again
    let low = 0;
    for (let k = 1; k < n; k++) { if (lv[k] < lv[low]) low = k; else if (lv[k] > lv[low] + 8) break; }
    return [a + (low + 0.5) * 0.01, a + (low + 0.5) * 0.01];
}

// the plan and its voice with the holes opened → { plan, pcm, holes, skipped } (the plan is changed)
// marks: { sentence index: 'idea' | 'scene' }; without them the plan's own (sentences[i].breath)
export function open(plan, pcm, rate, { marks = null, para = PARA } = {}) {
    const S = plan.sentences || [], shots = plan.shots || [], gaps = hushes(pcm, rate), P = plan.package || {};
    const holes = [], skipped = [];
    const tease = shots.some((s) => s.tease) ? S.findIndex((x) => x.pause) : -1;        // (a teaser has its own beat)
    for (let i = S.length - 2; i >= 0; i--) {
        const kind = (marks ? marks[i] : S[i].breath) || (S[i + 1].para ? para && 'para' : i > tease && 'inside');
        if (!kind || S[i].pause || S[i].air) continue;
        // the voice's own silence at this break; a word is never split
        const back = S[i + 1].start, near = (g) => Math.max(0, g[0] - back, back - g[1]);
        const g = gaps.filter((x) => near(x) <= 0.7).sort((a, b) => near(a) - near(b) || (b[1] - b[0]) - (a[1] - a[0]))[0];
        if (!g) { skipped.push(i); continue; }
        const j = shots.findIndex((s, k) => k > 0 && Math.abs(s.start - back) <= 0.9), next = shots[j], prev = shots[j - 1];
        if (j > 0 && (prev.ident || next.ident || prev.beat)) continue;
        const have = g[1] - g[0], drawn = (s) => s?.assets?.[0]?.kind === 'diagram';
        // (a drawing first comes to rest, then the thought does)
        const late = j > 0 && drawn(prev) ? Math.max(0, prev.assets[0].diagram.t0 + settled(prev.assets[0].diagram) - g[0]) : 0;
        const want = kind === 'inside' ? Math.min(have, INSIDE) : kind === 'para' ? para : AIR[kind] + Math.min(1.5, late);
        const rest = hush(pcm, rate, g), n = want < have ? -Math.min(Math.round((have - want) * FPS), Math.floor(Math.max(0, rest[1] - rest[0] - 0.08) * FPS)) : Math.round((want - have) * FPS);
        if (kind === 'inside' ? n > -3 : n < 3) { if (AIR[kind]) S[i].air = r2(have); continue; }
        const add = n / FPS, late0 = (t) => t >= back - 0.05, a = g[0], b = g[1] + add;      // the voice is silent from a to b
        // --- everything after moves
        const from = j > 0 ? j : shots.findIndex((s) => s.start >= back);
        for (const s of from < 0 ? [] : shots.slice(from)) {
            s.start = r2(s.start + add); s.end = r2(s.end + add);
            if (s.proof?.at != null) s.proof.at = r2(s.proof.at + add);
            for (const x of s.assets || []) if (x.diagram?.t0 != null) x.diagram.t0 = r2(x.diagram.t0 + add);
        }
        S.forEach((x, k) => { if (k > i) x.start = r2(x.start + add); if (k >= i) x.end = r2(x.end + add); });
        for (const c of P.chapters || []) if (late0(c.t)) c.t = r2(c.t + add);
        for (const s of P.shorts || []) { if (late0(s.start)) s.start = r2(s.start + add); if (s.end > back + 0.05) s.end = r2(s.end + add); }
        plan.total += add;
        const at = Math.round((n < 0 ? rest[0] + 0.04 : Math.min(rest[0] + 0.1, (rest[0] + rest[1]) / 2)) * rate), len = Math.round(add * rate), out = new Int16Array(pcm.length + len);
        // (less silence inside a thought: taken out of the silence itself)
        out.set(pcm.subarray(0, at)); out.set(pcm.subarray(at + Math.max(0, -len)), at + Math.max(0, len)); pcm = out;
        // --- the picture
        if (j > 0) {
            // the film's own clip for this break (visuals: air): the last picture, which plays on, or the one that opens
            const has = (x) => shots.some((s) => key(s.assets?.[0]) === key(x));
            for (const c of S[i].clips || []) { const s = c.opens ? next : prev; if (!drawn(s) && !has(c)) s.assets = [c, ...s.assets]; }
            // (a still cannot play on: a clip of the same line, if it has one as good, takes its place)
            if (AIR[kind] && prev.assets?.[0]?.kind === 'photo' && !prev.assets[0].exact) {
                const m = prev.assets.find((x) => x.kind === 'video' && x.url && x.ok !== false && (x.score ?? 0) >= Math.max(6, (prev.assets[0].score ?? 0) - 1) && !has(x));
                if (m) prev.assets = [m, ...prev.assets.filter((x) => x !== m)];
            }
            const frame = (t) => Math.round(t * FPS), begin = frame(prev.start), end = begin + prev.frames + n + next.frames;   // (the last shot runs on past its end)
            // (a picture that tells, or a drawing, waits for the voice; out of the dark it still has to be up before the first word)
            const cut = kind === 'inside' ? prev.end + add : Math.max(a + 0.15, b - (next.reveal || drawn(next) ? (kind === 'scene' ? 0.6 : 0.1) : BEFORE[kind])), c = frame(cut);
            // (never a flash: a shot keeps at least a second)
            if (c - begin >= FPS && end - c >= FPS) {
                const was = next.start;
                prev.frames = c - begin; prev.end = c / FPS;
                next.frames = end - c; next.start = c / FPS;
                const d = r2(was - next.start);
                if (next.beat) next.beat.at = r2(next.beat.at + d);
                if (next.strike != null) next.strike = r2(next.strike + d);
                if (next.fadeOutAt != null) next.fadeOutAt = r2(next.fadeOutAt + d);     // (its own going down stays at its end)
            } else { prev.frames += n; prev.end = r2(prev.end + add); }
            // the picture does not blink: it goes down only at a big turn, slowly, at the end of its own movement
            if (kind !== 'inside') {
                prev.dipOut = kind === 'scene'; next.dipIn = false; delete prev.fadeOut; delete prev.fadeOutAt;
                if (prev.dipOut) { prev.fadeOut = 0.8; prev.fadeOutAt = r2(prev.frames / FPS - 0.8); next.rise = 0.5; }
            }
        } else {
            // the same picture over both sentences: it simply lasts longer
            const s = shots.findLast((x) => x.start < back);
            s.frames += n; s.end = r2(s.end + add);
            if (s.fadeOutAt != null) s.fadeOutAt = r2(s.fadeOutAt + add);
            for (const x of s.assets || []) if (x.diagram) holdDiagram(x.diagram, back - x.diagram.t0 - 0.05, add);
            if (s.beat && s.start + s.beat.at > back) s.beat.at = r2(s.beat.at + add);
            if (s.proof?.at >= back) s.proof.at = r2(s.proof.at + add);
        }
        if (AIR[kind]) S[i].air = r2(want);
        holes.unshift({ i, kind, back, add, at: a });
    }
    plan.air = true;
    return { plan, pcm, holes, skipped };
}

// how long the listener gets no rest (a silence of 1.5 s or more): [[from, to]] above `most` seconds
export function restless(plan, most = RESTLESS) {
    const S = plan.sentences || [], rests = [0];
    S.forEach((s, i) => { if (S[i + 1] && Math.max(s.air || 0, s.pause || 0) >= 1.5) rests.push(S[i + 1].start); });
    rests.push(plan.total);
    return rests.slice(1).map((t, i) => [rests[i], t]).filter(([a, b]) => b - a > most);
}

export function breathe(dir, { log = console.log, marks = null, para = PARA } = {}) {
    const f = (x) => join(dir, x);
    if (!existsSync(f('voice.wav'))) return null;
    const plan = JSON.parse(readFileSync(f('plan.json'), 'utf8')), wav = readFileSync(f('voice.wav'));
    if (plan.air || plan.format === 'short' || wav.toString('latin1', 36, 40) !== 'data' || wav.readUInt16LE(22) !== 1 || wav.readUInt16LE(34) !== 16) return null;
    const rate = wav.readUInt32LE(24), body = wav.subarray(44), was = plan.total;
    const r = open(plan, new Int16Array(body.buffer.slice(body.byteOffset, body.byteOffset + (body.byteLength & ~1))), rate, { marks, para });
    const head = Buffer.from(wav.subarray(0, 44)); head.writeUInt32LE(36 + r.pcm.byteLength, 4); head.writeUInt32LE(r.pcm.byteLength, 40);
    writeFileSync(f('voice.wav'), Buffer.concat([head, Buffer.from(r.pcm.buffer)]));
    // (from the last hole to the first: each knows its place in the film as it was)
    if (existsSync(f('captions.srt'))) writeFileSync(f('captions.srt'), [...r.holes].reverse().reduce((t, h) => moveSrt(t, h), readFileSync(f('captions.srt'), 'utf8')));
    writeFileSync(f('plan.json'), JSON.stringify(plan));
    const n = (k) => r.holes.filter((h) => h.kind === k).length;
    log(`Въздух: ${n('idea')} затворени идеи, ${n('scene')} големи обрата, ${n('para')} смени на посоката, ${n('inside')} скъсени тишини вътре в мисълта; +${(plan.total - was).toFixed(0)} с, филмът става ${(plan.total / 60).toFixed(1)} мин${r.skipped.length ? `; без тишина в гласа: ${r.skipped.length}` : ''}`);
    for (const [a, b] of restless(plan)) log(`  без почивка за слушателя: ${Math.floor(a / 60)}:${String(Math.floor(a % 60)).padStart(2, '0')}–${Math.floor(b / 60)}:${String(Math.floor(b % 60)).padStart(2, '0')}`);
    return r;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    if (!process.argv[2]) { console.error('node scripts/video/breathe.mjs <dir> [marks JSON]'); process.exit(1); }
    if (!breathe(process.argv[2], { marks: process.argv[3] ? JSON.parse(process.argv[3]) : null })) console.log('Въздух: вече е отворен (или няма глас) — филмът остава, както е');
}
