#!/usr/bin/env node
// The film's own diagrams through the real renderer (needs a browser, like GitHub's machines have): free, no network.
//   node scripts/video/test/diagrams-smoke.mjs [outDir]
import { mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { ICONS, timed } from '../diagrams.mjs';
import { cutPlan } from '../short-cut.mjs';

process.env.NO_CLIP = '1';
const { renderShard } = await import('../render.mjs');
const OUT = resolve(process.argv[2] || join(tmpdir(), 'diagrams-smoke'));
rmSync(OUT, { recursive: true, force: true });
mkdirSync(join(OUT, 'media'), { recursive: true });
const ff = (...a) => { const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...a], { encoding: 'utf8' }); if (r.status) throw new Error(r.stderr); return r; };
const m = (f) => join(OUT, 'media', f);
ff('-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=25', '-t', '14', '-pix_fmt', 'yuv420p', m('clip2.mp4'));
ff('-f', 'lavfi', '-i', 'gradients=seed=1:s=1920x1080:c0=0x2a6f97:c1=0xf2c14e', '-frames:v', '1', m('wide.jpg'));
const A = (f, kind, extra = {}) => ({ kind, url: pathToFileURL(m(f)).href, page: `test:${f}`, source: 'test', ...extra });
const fails = [];
const expect = (ok, what) => { console.log(`${ok ? '✓' : '✗'} ${what}`); if (!ok) fails.push(what); };

// The film's own diagram, with a pause for thought at its end and a source in the corner; then the same moment cut as an
// upright Short, from its middle (the diagram goes on from there, it does not start again).
const O4 = join(OUT, 'diagram');
mkdirSync(O4, { recursive: true });
const S = [{ text: 'Here comes the thing.', start: 0, end: 4 }, { text: 'The liver puts a tag on it.', start: 4, end: 8 }, { text: 'And out it goes.', start: 8, end: 12, pause: 1.6 }, { text: 'The end.', start: 12, end: 16 }];
const x = timed({ kind: 'flow', from: 'Here comes', to: 'out it goes', stations: [{ icon: 'stomach' }, { icon: 'liver' }], events: [{ cue: 'puts a tag', at: 1, does: 'tag' }] }, S);
expect(ICONS.size > 150 && !x.error, `схема: разчетена${x.error ? ` (${x.error})` : ''}`);
const p4 = { title: 'Схема', lang: 'bg', res: 720, crf: 26, total: 16, fit: false, package: null, sources: [], sentences: S.map((s) => ({ ...s, para: true, pause: s.pause || 0 })),
    shots: [{ start: 0, end: 12, frames: 300, beat: { style: 'accent', at: 10.3, text: '' }, proof: { text: 'EFSA, 2018', at: 2 }, visual: 'd', dipIn: false, dipOut: false, label: null, assets: [{ kind: 'diagram', url: 'diagram:0', page: 'diagram:0', source: 'diagram', ok: true, diagram: x.spec }, A('wide.jpg', 'photo')] },
        { start: 12, end: 16, frames: 100, visual: 'c', dipIn: false, dipOut: false, label: null, assets: [A('clip2.mp4', 'video', { duration: 14 })] }] };
writeFileSync(join(O4, 'plan.json'), JSON.stringify(p4));
const part = await renderShard(O4, 0, 1);
const g = (f, t) => spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-ss', String(t), '-i', f, '-frames:v', '1', '-vf', 'scale=128:128,format=gray', '-f', 'rawvideo', '-'], { maxBuffer: 1e6 }).stdout;
const df = (f, a, b) => { const p = g(f, a), q = g(f, b); let d = 0; for (let i = 0; i < p.length; i++) d += Math.abs(p[i] - q[i]); return d / p.length; };
const used = JSON.parse(readFileSync(join(O4, 'part-0.json'), 'utf8'))[0].used.kind;
expect(used === 'diagram', `схема: нарисувана (${used})`);
expect(df(part, 6, 7) > 0.15 && df(part, 11.1, 11.7) < 0.1, `схема: движи се (${df(part, 6, 7).toFixed(2)}) и спира в паузата (${df(part, 11.1, 11.7).toFixed(2)})`);
const cut = cutPlan(p4, 5, 9), O5 = join(OUT, 'diagram-short');
mkdirSync(O5, { recursive: true });
writeFileSync(join(O5, 'plan.json'), JSON.stringify(cut.plan));
const up = await renderShard(O5, 0, 1);
ff('-ss', '0.2', '-i', up, '-frames:v', '1', join(OUT, 'look-6-shema-short.jpg'));
ff('-ss', '6.5', '-i', part, '-frames:v', '1', join(OUT, 'look-7-shema.jpg'));
expect(JSON.parse(readFileSync(join(O5, 'part-0.json'), 'utf8'))[0].used.kind === 'diagram' && Math.abs(cut.plan.shots[0].assets[0].diagram.t0 + 5) < 0.01, 'схема: в изправен Short продължава от средата');
// no browser on the machine: the footage chosen for that time stands there, the film is made all the same
{
    const O6 = join(OUT, 'none');
    mkdirSync(O6, { recursive: true });
    const p6 = { ...p4, total: 3, sentences: [], shots: [{ ...p4.shots[0], end: 3, frames: 75, beat: null, assets: [{ ...p4.shots[0].assets[0], diagram: { ...x.spec, kind: 'none' } }, p4.shots[0].assets[1]] }] };
    writeFileSync(join(O6, 'plan.json'), JSON.stringify(p6));
    await renderShard(O6, 0, 1);
    expect(JSON.parse(readFileSync(join(O6, 'part-0.json'), 'utf8'))[0].used.kind === 'photo', 'схема, която не става: кадърът под нея');
}
console.log(fails.length ? `\n${fails.length} проверки не минаха (${OUT})` : `\nВсичко минава (${OUT})`);
process.exit(fails.length ? 1 : 0);
