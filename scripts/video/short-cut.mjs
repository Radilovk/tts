#!/usr/bin/env node
// An upright Short from a finished film, free (no model, no paid search): the film's own shots and voice
// for [start, end], made again at 1080×1920 (each picture fills the upright frame) — not the wide film in
// a vertical frame. The window starts at its first word, inside the shot on screen then.
//
//   node scripts/video/short-cut.mjs <film dir> <start s> <end s> <out dir> [--hook "the title on top"]
//   then: node scripts/video/render.mjs shard <out dir> 0 1 && node scripts/video/render.mjs finish <out dir>
//   (<film dir>: plan.json, voice.wav, captions.srt — the "plan" artifact of a "Make video" run)

import { readFileSync, writeFileSync, mkdirSync, existsSync, copyFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { SHORT_END } from './short-script.mjs';

const FPS = 25;
const fr = (t) => Math.round(t * FPS);
const ts = (t) => { const ms = Math.max(0, Math.round(t * 1000)); const p = (n, w = 2) => String(n).padStart(w, '0'); return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`; };

export function cutPlan(plan, from, to) {
    const shots = plan.shots;
    // the window starts exactly at `from` (a moment's first word), inside the shot that is on screen then
    let i0 = 0;
    while (i0 + 1 < shots.length && shots[i0 + 1].start <= from + 0.05) i0++;
    const a = Math.max(shots[i0].start, from);
    // the last shot that starts before the end; the voice ends at `to`
    let i1 = i0;
    while (i1 + 1 < shots.length && shots[i1 + 1].start < to - 0.5) i1++;
    const z = to;
    const out = shots.slice(i0, i1 + 1).map((s, k, l) => {
        const start = Math.max(0, s.start - a);
        const next = k + 1 < l.length ? l[k + 1].start - a : z - a + SHORT_END;
        // (the film's pause for thought stays with its picture effect: its silence is in the voice)
        const { endFade, ...rest } = s;
        // the largest rendition of a Pixabay clip: its middle is what fills the upright frame
        rest.assets = (s.assets || []).map((x) => (x.kind === 'diagram' ? { ...x, diagram: { ...x.diagram, t0: x.diagram.t0 - a } } : x.kind === 'video' && /cdn\.pixabay\.com\/video\/.*_(tiny|small|medium)\.mp4$/.test(x.url) ? { ...x, url: x.url.replace(/_(tiny|small|medium)\.mp4$/, '_large.mp4') } : x));
        if (s.proof) rest.proof = { ...s.proof, at: s.proof.at - a };
        return { ...rest, start, end: next, frames: Math.max(2, fr(next) - fr(start)) };
    });
    // the first frame is what stops the thumb (and often the cover): never up out of black
    out[0].dipIn = false; delete out[0].lead;
    out.at(-1).endFade = SHORT_END - 0.2;
    const sentences = (plan.sentences || []).filter((x) => x.start >= a - 0.05 && x.start < z).map((x) => ({ ...x, start: x.start - a, ...(x.end != null ? { end: x.end - a } : {}) }));
    return { a, z, plan: { ...plan, format: 'short', total: z - a, shots: out, sentences } };
}

if (process.argv[1] && import.meta.url === (await import('node:url')).pathToFileURL(process.argv[1]).href) {
    const args = process.argv.slice(2);
    const hi = args.indexOf('--hook');
    const hook = hi >= 0 ? args.splice(hi, 2)[1] : '';
    const [src, from, to, dst] = args;
    if (!dst) { console.error('short-cut.mjs <film dir> <start s> <end s> <out dir> [--hook "…"]'); process.exit(1); }
    // (shorts.mjs imports this module: its subtitle reader is loaded here, not at the top — no import cycle)
    const { readSrt } = await import('./shorts.mjs');
    const film = JSON.parse(readFileSync(join(src, 'plan.json'), 'utf8'));
    const { a, z, plan } = cutPlan(film, Number(from), Number(to));
    const P = film.package || {};
    const title = hook || plan.title;
    plan.title = title;
    plan.package = { titles: [{ main: title }], thumbs: [{ main: title }], hook: P.hook, shorts: [] };
    mkdirSync(resolve(dst), { recursive: true });
    writeFileSync(join(dst, 'plan.json'), JSON.stringify(plan));
    // the voice of [a, z] and SHORT_END of quiet (a short fade on the last word's tail)
    const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-ss', String(a), '-to', String(z), '-i', join(src, 'voice.wav'),
        '-af', `afade=t=out:st=${(z - a - 0.05).toFixed(3)}:d=0.05,apad=pad_dur=${SHORT_END}`, join(dst, 'voice.wav')]);
    if (r.status) { console.error(String(r.stderr)); process.exit(1); }
    if (existsSync(join(src, 'captions.srt'))) {
        const subs = readSrt(join(src, 'captions.srt')).filter((s) => s.z > a + 0.2 && s.a < z - 0.2);
        writeFileSync(join(dst, 'captions.srt'), subs.map((s, i) => `${i + 1}\n${ts(Math.max(0, s.a - a))} --> ${ts(Math.min(z, s.z) - a)}\n${s.text}\n`).join('\n'));
    }
    for (const f of ['sources.json']) if (existsSync(join(src, f))) copyFileSync(join(src, f), join(dst, f));
    console.log(`Short: ${a.toFixed(2)}–${z.toFixed(2)} с (${(z - a).toFixed(1)} с), ${plan.shots.length} кадъра → ${resolve(dst)}`);
}
