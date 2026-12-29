#!/usr/bin/env node
// An approved script's own diagrams, seen before any film is paid for: free, no model, no voice (the times are estimated
// from the letters; the narrator's line is written under the picture).
//   node scripts/video/test/diagrams-preview.mjs video/scripts/<name>.json [out dir]   → preview.mp4, sheet.jpg
import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { basename, dirname, join, resolve } from 'node:path';
import { cpus } from 'node:os';
import { parsePauses } from '../edit.mjs';
import { timed, locate, placeDiagrams, proofsAt, placeProofs } from '../diagrams.mjs';
import { renderDiagram } from '../diagram-render.mjs';

// the script's text → sentences with estimated times (15 characters a second)
export function estimate(text) {
    const { paras, pauseAfter } = parsePauses(text, (b) => [b.replace(/\s+/g, ' ').trim()]);
    const out = [];
    let t = 0;
    paras.forEach((p, i) => {
        const ss = p.split(/(?<=[.!?…])\s+(?=\p{Lu}|["“])/u);
        ss.forEach((x, k) => {
            const last = k === ss.length - 1, pause = last && pauseAfter.has(i) ? 1.8 : 0, d = x.length / 15 + 0.35 + (last ? 0.35 : 0) + pause;
            out.push({ text: x, start: t, end: t + d, pause, paraStart: k === 0 }); t += d;
        });
    });
    return out;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)) {
    const file = process.argv[2], out = resolve(process.argv[3] || 'out/diagrams'), dir = dirname(file);
    const j = JSON.parse(readFileSync(file, 'utf8')), read = (f) => readFileSync(join(dir, basename(f)), 'utf8');
    const V = JSON.parse(read(j.visuals)), sources = j.sources ? JSON.parse(read(j.sources)) : [], S = estimate(read(j.text_en));
    await locate(V.diagrams, { log: console.log });
    const all = V.diagrams.map((d) => ({ d, r: timed(d, S) }));
    for (const { d, r } of all) console.log(r.error ? `✗ ${d.kind}: ${r.error}` : `✓ ${d.kind} ${Math.floor(r.start / 60)}:${String(Math.floor(r.start % 60)).padStart(2, '0')}, ${r.spec.d.toFixed(0)} с`);
    const shots = S.map((x) => ({ start: x.start, end: x.end, assets: [{ kind: 'video', page: x.text }] })), list = all.filter((x) => x.r.spec).map((x) => x.r);
    console.log(`Поставени: ${placeDiagrams(shots, list, S)} от ${all.length}`);
    const proofs = proofsAt(V.proofs, sources, S);
    console.log(`Източници на екрана: ${placeProofs(shots, proofs)} от ${(V.proofs || []).length}\n${proofs.map((p) => `  ${Math.floor(p.t / 60)}:${String(Math.floor(p.t % 60)).padStart(2, '0')} ${p.text}`).join('\n')}`);
    if (process.argv.includes('--check')) process.exit(all.some((x) => x.r.error || !x.r.placed) ? 1 : 0);
    rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true });
    const files = [], todo = list.map((r, n) => ({ r, n }));
    const ts = (t) => `0${Math.floor(t / 3600)}:${String(Math.floor(t / 60) % 60).padStart(2, '0')}:${(t % 60).toFixed(3).padStart(6, '0').replace('.', ',')}`;
    await Promise.all(Array.from({ length: Math.max(2, cpus().length) }, async () => {
        for (let x = todo.shift(); x; x = todo.shift()) {
            const srt = join(out, `${x.n}.srt`), f = join(out, `${x.n}.mp4`);
            writeFileSync(srt, S.slice(x.r.from, x.r.to + 1).map((s, i) => `${i + 1}\n${ts(s.start - x.r.start)} --> ${ts(s.end - x.r.start - 0.05)}\n${s.text}\n`).join('\n'));
            files[x.n] = f;
            await renderDiagram(x.r.spec, f, { frames: Math.round(x.r.spec.d * 25), vf: `subtitles=${srt}:force_style='FontSize=15,Outline=1,MarginV=16',format=yuv420p`, enc: ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20'] });
        }
    }));
    writeFileSync(join(out, 'list.txt'), files.map((f) => `file '${f}'`).join('\n'));
    const ff = (...a) => { const r = spawnSync('ffmpeg', ['-v', 'error', '-y', ...a], { encoding: 'utf8' }); if (r.status) throw new Error(r.stderr); };
    ff('-f', 'concat', '-safe', '0', '-i', join(out, 'list.txt'), '-c', 'copy', '-movflags', '+faststart', join(out, 'preview.mp4'));
    ff('-i', join(out, 'preview.mp4'), '-vf', 'fps=1/4,scale=480:-1,tile=5x6:padding=4', '-frames:v', '1', '-q:v', '3', join(out, 'sheet.jpg'));
    console.log(join(out, 'preview.mp4'));
}
