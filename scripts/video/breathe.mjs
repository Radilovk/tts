#!/usr/bin/env node
// ROOM TO THINK (the owner, 31.12.2026: "the picture stays, the voice falls silent, the thought is finished before the new one
// begins; or a picture opens without a voice, and then it speaks"). Measured on nine films: the voice went from 127 to 170 words a
// minute, a shot from 7.7 to 5.6 s, and the longest stretch without a rest from 3 to 7 minutes; the silence at a change of
// paragraph was often shorter than between two sentences, with the picture blinking to black in it 36 times a film.
//
// Silence by the weight of the break, and the picture never stops in it:
//   a new paragraph          PARA s   the last picture finishes the thought, the next one comes just before the voice
//   "…~"  an idea is closed  IDEA s   the picture plays on under the music, then a new one opens without a voice (L-cut, J-cut)
//   "…~~" a big turn         SCENE s  the same, with a small scene between the two: footage and music only (a pillow shot)
// "…" (rest, fade to black) and "…!" (freeze) stay what they were: they stress a line; these let it be taken in.
//
// It works on the finished plan and its voice, like the intro: everything after a hole moves by the same whole number of frames
// (sentences, shots, diagrams, sources, chapters, Shorts, subtitles). No model, no cost. It runs before the intro is put in.
//   breathe(dir)                      after the plan is written (make-video.mjs)
//   node scripts/video/breathe.mjs <dir> [{"12":"idea","40":"scene"}]     by hand: after which sentences
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { pausesOf } from './fit.mjs';
import { moveSrt } from './intro.mjs';
import { settled } from './diagrams.mjs';

export const FPS = 25, PARA = 0.9, IDEA = 2.8, SCENE = 6.4;
export const AIR = { idea: IDEA, scene: SCENE };
export const RESTLESS = 120;          // seconds without any rest after which a listener is tired (a warning)
const AFTER = 1.5;                    // the picture plays on after the last word
const BEFORE = 1.2;                   // the next one is seen before the voice
const LEAD = 0.35;                    // … at a plain paragraph
const BARE = 4.2;                     // a big turn that found no clip of its own
const PIECE = 3;                       // a picture of a scene lasts at least so long: calm, one or two of them
const r2 = (t) => Math.round(t * 1000) / 1000;
const key = (a) => a?.page || a?.url || '';

// a drawing that goes on over the hole: what it does after it comes later by as much (T = seconds from its start)
function holdDiagram(d, T, add) {
    const move = (o) => { for (const [k, v] of Object.entries(o)) { if (v && typeof v === 'object') move(v); else if (/^(t|showAt|off|back|grab|breaks|burst|hit|makes)$/.test(k) && Number.isFinite(v) && v > T) o[k] = r2(v + add); } };
    const { t0, d: len, ...rest } = d;
    move(rest); Object.assign(d, rest, { t0, d: r2(len + add) });
}

// the plan and its voice with the holes opened → { plan, pcm, holes, skipped } (the plan is changed)
// marks: { sentence index: 'idea' | 'scene' }; without them the plan's own (sentences[i].breath)
export function open(plan, pcm, rate, { marks = null, para = PARA } = {}) {
    const S = plan.sentences || [], shots = plan.shots || [], gaps = pausesOf(pcm, rate, 0.1), P = plan.package || {};
    const holes = [], skipped = [], used = new Set(shots.map((s) => key(s.assets?.[0])));
    for (let i = S.length - 2; i >= 0; i--) {
        const kind = (marks ? marks[i] : S[i].breath) || (S[i + 1].para && para ? 'para' : null);
        if (!kind || S[i].pause || S[i].air) continue;
        // the voice's own silence at this break; a word is never split
        const back = S[i + 1].start, near = (g) => Math.max(0, g[0] - back, back - g[1]);
        const g = gaps.filter((x) => near(x) <= 0.7).sort((a, b) => near(a) - near(b) || (b[1] - b[0]) - (a[1] - a[0]))[0];
        if (!g) { skipped.push(i); continue; }
        // (one picture over both sentences, and a clip chosen for the scene between them: the shot is parted there)
        const over = kind === 'scene' && S[i].clips?.length && !shots.some((s, k) => k > 0 && Math.abs(s.start - back) <= 0.9) ? shots.findIndex((s) => s.start < back - 1.2 && s.end > back + 1.2) : -1;
        if (over >= 0 && !shots[over].beat && !/^(diagram|ident)$/.test(shots[over].assets?.[0]?.kind)) {
            const s = shots[over], n = Math.round((back - s.start) * FPS), rest = { ...s, start: r2(s.start + n / FPS), frames: s.frames - n, dipIn: false, label: null, proof: undefined, assets: [...s.assets.slice(1), s.assets[0]] };
            s.frames = n; s.end = rest.start; s.dipOut = false; delete s.endFade;
            shots.splice(over + 1, 0, rest);
        }
        const j = shots.findIndex((s, k) => k > 0 && Math.abs(s.start - back) <= 0.9), next = shots[j], prev = shots[j - 1];
        if (j > 0 && (prev.ident || next.ident || prev.beat)) continue;
        const have = g[1] - g[0], drawn = (s) => s?.assets?.[0]?.kind === 'diagram';
        // (a drawing first comes to rest, then the thought does)
        const late = j > 0 && drawn(prev) ? Math.max(0, prev.assets[0].diagram.t0 + settled(prev.assets[0].diagram) - g[0]) : 0;
        // the clips of a scene without a voice: the film's own choice for it (visuals: air), else clips nobody has seen yet from the
        // shots around; without any, the two pictures at the break share a shorter silence
        const own = kind !== 'scene' || j < 1 ? [] : [...(S[i].clips || []), ...[...(prev.assets || []).slice(1), ...(next.assets || []).slice(1), ...shots.slice(Math.max(0, j - 6), j + 5).flatMap((s) => (s.assets || []).slice(1))]
            .filter((x) => x.kind === 'video' && x.url && x.ok !== false && (x.score ?? 0) >= 6)].filter((x, k, l) => !used.has(key(x)) && l.findIndex((y) => key(y) === key(x)) === k);
        const want = (kind === 'para' ? para : kind === 'scene' && !own.length ? BARE : AIR[kind]) + (kind === 'para' ? 0 : Math.min(1.5, late));
        const n = Math.round((want - have) * FPS);
        if (n < 3) { if (kind !== 'para') S[i].air = r2(have); continue; }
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
        const at = Math.round((g[0] + Math.min(0.25, have / 2)) * rate), len = Math.round(add * rate), out = new Int16Array(pcm.length + len);
        out.set(pcm.subarray(0, at)); out.set(pcm.subarray(at), at + len); pcm = out;
        // --- the picture
        let scene = [];
        if (j > 0) {
            const lead = next.reveal || drawn(next) ? 0.1 : kind === 'para' ? LEAD : want === BARE ? 1.8 : BEFORE;
            let cut = kind === 'para' ? Math.max(a + 0.15, b - lead) : b - lead;
            if (kind === 'scene') {
                const room = cut - (a + AFTER + Math.min(1.5, late));
                const m = Math.min(own.length, Math.max(0, Math.floor(room / PIECE)), 3);
                scene = own.slice(0, m).map((x) => { used.add(key(x)); return x; });
            }
            const frame = (t) => Math.round(t * FPS), begin = frame(prev.start), end = begin + prev.frames + n + next.frames;   // (the last shot runs on past its end)
            const c = scene.length ? frame(a + AFTER + Math.min(1.5, late)) : frame(cut), z = frame(cut);
            // (never a flash: a shot keeps at least a second)
            if (c - begin >= FPS && end - z >= FPS) {
                const was = { p: next.start };
                prev.frames = c - begin; prev.end = c / FPS;
                next.frames = end - z; next.start = z / FPS;
                const d = r2(was.p - next.start);
                if (next.beat) next.beat.at = r2(next.beat.at + d);
                if (next.strike != null) next.strike = r2(next.strike + d);
                const step = (z - c) / Math.max(1, scene.length);
                shots.splice(j, 0, ...scene.map((x, k) => { const p = Math.round(c + k * step), q = Math.round(c + (k + 1) * step); return { start: p / FPS, end: q / FPS, frames: q - p, dipIn: false, dipOut: false, visual: '', label: null, air: true, assets: [x] }; }));
            } else { prev.frames += n; prev.end = r2(prev.end + add); }
            // the picture does not blink: black only before a big turn, slowly
            const before = shots[j + scene.length - 1], dark = kind === 'scene';
            prev.dipOut = false; before.dipOut = dark; next.dipIn = false; delete before.fadeOut; delete before.fadeOutAt;
            if (dark) { const l = before.frames / FPS; before.fadeOut = 0.7; before.fadeOutAt = r2(l - 0.7); next.rise = 0.6; }
        } else {
            // the same picture over both sentences: it simply lasts longer
            const s = shots.findLast((x) => x.start < back);
            s.frames += n; s.end = r2(s.end + add);
            for (const x of s.assets || []) if (x.diagram) holdDiagram(x.diagram, back - x.diagram.t0 - 0.05, add);
            if (s.beat && s.start + s.beat.at > back) s.beat.at = r2(s.beat.at + add);
            if (s.proof?.at >= back) s.proof.at = r2(s.proof.at + add);
        }
        if (kind !== 'para') S[i].air = r2(want);
        holes.unshift({ i, kind, back, add, at: a, scene: scene.length });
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
    log(`Въздух: ${n('idea')} затворени идеи, ${n('scene')} сцени без глас, ${n('para')} смени на абзац; +${(plan.total - was).toFixed(0)} с, филмът става ${(plan.total / 60).toFixed(1)} мин${r.skipped.length ? `; без тишина в гласа: ${r.skipped.length}` : ''}`);
    for (const [a, b] of restless(plan)) log(`  без почивка за слушателя: ${Math.floor(a / 60)}:${String(Math.floor(a % 60)).padStart(2, '0')}–${Math.floor(b / 60)}:${String(Math.floor(b % 60)).padStart(2, '0')}`);
    return r;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    if (!process.argv[2]) { console.error('node scripts/video/breathe.mjs <dir> [marks JSON]'); process.exit(1); }
    if (!breathe(process.argv[2], { marks: process.argv[3] ? JSON.parse(process.argv[3]) : null })) console.log('Въздух: вече е отворен (или няма глас) — филмът остава, както е');
}
