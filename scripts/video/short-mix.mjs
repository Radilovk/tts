#!/usr/bin/env node
// A Short from the film's strongest sentences, wherever they stand in it (free: the film's own voice and
// pictures). The belief most viewers share is rarely told in one unbroken minute: the shock may be in the
// teaser, the proof in the middle, the best line at the end.
//
//   node scripts/video/short-mix.mjs <film dir> <out dir> "2,3,71-78,80,79,87" '<{"title":…,"line":…,"mood":…,"i18n":{…},"pictures":{"79":{…}}}>'
//   then: node scripts/video/shorts.mjs <out dir>     → <out dir>/shorts/short-1.mp4 and its texts
// <out dir> is a small film of its own: plan.json, voice.wav, mix.m4a, captions.srt (and captions-bg.srt).

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { readSrt } from './shorts.mjs';

const FPS = 25, fr = (t) => Math.round(t * FPS);
// "2,3,71-78,80" → runs of neighbouring sentences [[2,3],[71,78],[80,80]]
export function runs(spec) {
    const out = [];
    for (const p of String(spec).split(',')) {
        const [a, b = a] = p.split('-').map(Number);
        if (out.length && out.at(-1)[1] + 1 === a) out.at(-1)[1] = b; else out.push([a, b]);
    }
    return out;
}
// the film's plan with only these runs, one after another, each on whole frames; gap: a breath between two runs
export function mixPlan(plan, list, gap = 0.2) {
    const S = plan.sentences, shots = [], sentences = [], cuts = [];
    let t = 0;
    for (const [i, j] of list) {
        const a = fr(S[i].start) / FPS, z = fr(S[j].end) / FPS, d = z - a;
        const inside = plan.shots.filter((s) => s.end > a + 0.12 && s.start < z - 0.12);
        inside.forEach((s, k) => {
            const start = t + Math.max(0, s.start - a), end = k + 1 < inside.length ? t + inside[k + 1].start - a : t + d + gap;
            const { endFade, lead, beat, proof, ...rest } = s;
            rest.assets = s.assets.map((x) => (x.kind === 'diagram' ? { ...x, diagram: { ...x.diagram, t0: x.diagram.t0 - a + t } } : x));
            shots.push({ ...rest, start, end, frames: Math.max(2, fr(end) - fr(start)), dipIn: false, dipOut: false });
        });
        for (let n = i; n <= j; n++) sentences.push({ ...S[n], from: n, start: Math.max(0, S[n].start - a + t), end: S[n].end - a + t });
        cuts.push({ a, z });
        t = fr(t + d + gap) / FPS;
    }
    return { total: t, shots, sentences, cuts };
}
// another picture for a sentence: { "<its number in the film>": { url, page, kind, … } or a list of them } — a neighbour that fitted
// in the wide film can be about something else once the sentences stand in a new order
export function repaint(m, pictures = {}) {
    for (const [n, asset] of Object.entries(pictures)) {
        const k = m.sentences.findIndex((s) => s.from === +n);
        if (k < 0) throw new Error(`no sentence ${n} in this Short`);
        const a = fr(m.sentences[k].start) / FPS, z = k + 1 < m.sentences.length ? fr(m.sentences[k + 1].start) / FPS : m.total;
        const cut = (s, start, end) => ({ ...s, start, end, frames: Math.max(2, fr(end) - fr(start)) });
        m.shots = m.shots.flatMap((s) => (s.end <= a + 0.02 || s.start >= z - 0.02 ? [s]
            : [...(s.start < a - 0.12 ? [cut(s, s.start, a)] : []), ...(s.end > z + 0.12 ? [cut(s, z, s.end)] : [])]));
        const list = [asset].flat();   // (several pictures share a long sentence evenly)
        const at = (q) => fr(a + ((z - a) * q) / list.length) / FPS;
        list.forEach((x, q) => m.shots.push(cut({ text: m.sentences[k].text, visual: '', label: null, dipIn: false, dipOut: false, assets: [{ ok: true, score: 9, ...x }] }, at(q), at(q + 1))));
        m.shots.sort((x, y) => x.start - y.start);
        // no hole and no overlap where a sliver was dropped
        m.shots.forEach((s, i) => { const end = i + 1 < m.shots.length ? m.shots[i + 1].start : m.total; if (Math.abs(end - s.end) > 0.001) m.shots[i] = cut(s, s.start, end); });
    }
    return m;
}
const ts = (t) => new Date(Math.round(t * 1000)).toISOString().slice(11, 23).replace('.', ',');
const srt = (l) => l.map((s, i) => `${i + 1}\n${ts(s.a)} --> ${ts(s.z)}\n${s.text}\n`).join('\n');

export function mix(dir, out, spec, texts, gap = 0.2) {
    const plan = JSON.parse(readFileSync(join(dir, 'plan.json'), 'utf8'));
    // a sentence without its first word ("So…", "But…"), which leans on the film: { "79": { by: 0.32, text, bg } }
    for (const [n, x] of Object.entries(texts.trim || {})) Object.assign(plan.sentences[n], { start: plan.sentences[n].start + x.by, text: x.text });
    const m = repaint(mixPlan(plan, runs(spec), gap), texts.pictures);
    mkdirSync(join(out, 'dubs'), { recursive: true });
    const cut = (from, to, codec) => {
        const f = m.cuts.map((c, k) => `[0:a]atrim=${c.a}:${c.z},asetpts=PTS-STARTPTS,afade=t=in:d=0.015,afade=t=out:st=${(c.z - c.a - 0.05).toFixed(3)}:d=0.05,apad=pad_dur=${gap}[p${k}]`);
        const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', from, '-filter_complex', `${f.join(';')};${m.cuts.map((_, k) => `[p${k}]`).join('')}concat=n=${m.cuts.length}:v=0:a=1[o]`, '-map', '[o]', ...codec, to]);
        if (r.status) throw new Error(String(r.stderr).slice(0, 300));
    };
    cut(join(dir, 'voice.wav'), join(out, 'voice.wav'), ['-c:a', 'pcm_s16le']);
    if (existsSync(join(dir, 'mix.m4a'))) cut(join(dir, 'mix.m4a'), join(out, 'mix.m4a'), ['-c:a', 'aac', '-b:a', '160k']);
    writeFileSync(join(out, 'captions.srt'), srt(m.sentences.map((s) => ({ a: s.start, z: s.end - 0.05, text: s.text }))));
    const bg = join(dir, 'captions-bg.srt');
    if (existsSync(bg)) {
        const B = readSrt(bg);
        const same = B.length === plan.sentences.length, dubs = join(dir, 'dubs');
        // the Bulgarian dub, cut at the same sentences: each run starts where its picture starts and is
        // hurried only when it is longer than its place (the film's own dub is already laid over the picture)
        for (const f of ['voice-bg.m4a', 'audio-bg.m4a']) if (same && existsSync(join(dubs, f))) {
            const list = runs(spec), D = m.cuts.map((c) => c.z - c.a + gap);
            const parts = list.map(([i, j], k) => {
                const a = B[i].a, z = B[j].z + 0.05, r = Math.max(1, (z - a) / (D[k] - 0.04));
                return `[0:a]atrim=${a.toFixed(3)}:${z.toFixed(3)},asetpts=PTS-STARTPTS,atempo=${r.toFixed(4)},afade=t=in:d=0.015,apad,atrim=0:${D[k].toFixed(3)}[p${k}]`;
            });
            const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', join(dubs, f), '-filter_complex', `${parts.join(';')};${list.map((_, k) => `[p${k}]`).join('')}concat=n=${list.length}:v=0:a=1[o]`, '-map', '[o]', '-c:a', 'aac', '-b:a', '192k', join(out, 'dubs', f)]);
            if (r.status) throw new Error(String(r.stderr).slice(0, 300));
        }
        if (same) writeFileSync(join(out, 'captions-bg.srt'), srt(m.sentences.map((s) => ({ a: s.start, z: s.end - 0.05, text: texts.trim?.[s.from]?.bg || B[s.from].text }))));
    }
    writeFileSync(join(out, 'video.mp4'), '');   // (the Short is made from the shots, not from the film's picture)
    const { mood = 'mystery', title, line, tags, i18n = {} } = texts;
    const p = { ...plan, total: m.total, shots: m.shots, sentences: m.sentences.map(({ from, ...s }) => s), turns: [], ident: undefined,
        package: { subject: plan.package?.subject, titles: [title], chapters: [{ t: 0, mood, main: title.main }], i18n: Object.fromEntries(Object.entries(i18n).map(([l, x]) => [l, { shorts: [x] }])),
            shorts: [{ start: 0, end: m.sentences.at(-1).end, title, hook: title, line, tags }] } };
    writeFileSync(join(out, 'plan.json'), JSON.stringify(p));
    return p;
}

if (process.argv[1] && import.meta.url === (await import('node:url')).pathToFileURL(process.argv[1]).href) {
    const [dir, out, spec, texts] = process.argv.slice(2);
    if (!texts) { console.error('short-mix.mjs <film dir> <out dir> "2,3,71-78" \'{"title":{"main":"…"},"line":{"main":"…"}}\''); process.exit(1); }
    const p = mix(dir, out, spec, JSON.parse(texts));
    console.log(`${p.total.toFixed(1)} с, ${p.shots.length} кадъра: ${p.sentences.map((s) => s.text).join(' ')}`);
}
