#!/usr/bin/env node
// The renderer, tested on a 30-second film made of local, generated pictures — no network, no
// model, no cost, ~1 minute: node scripts/video/test/render-smoke.mjs [outDir]
// The plan goes through the same rules make-video uses (edit.mjs) and the rule check; then the real
// render (render.mjs shard + finish), and the result is measured:
//   · the film is as long as the voice;
//   · the accent pause FREEZES the picture (two frames a second apart are the same);
//   · the reflection fades to black and the next picture rises before the voice;
//   · the review sheets are made.
// Frames at the key moments are left in <outDir>/look-*.jpg for a human look.
import { TAIL } from '../soften.mjs';
import { mkdirSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { placeBeats, noRepeat } from '../edit.mjs';
import { checkPlan } from '../check-plan.mjs';

process.env.NO_CLIP = '1';
const { renderShard, finish, redo } = await import('../render.mjs');
const OUT = resolve(process.argv[2] || join(tmpdir(), 'render-smoke'));
rmSync(OUT, { recursive: true, force: true });
mkdirSync(join(OUT, 'media'), { recursive: true });
const FPS = 25;
const ff = (...a) => { const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...a], { encoding: 'utf8' }); if (r.status) throw new Error(r.stderr); return r; };
const m = (f) => join(OUT, 'media', f);
const url = (f) => pathToFileURL(m(f)).href;

// the pictures: two moving clips, a wide photo, an upright portrait (the exact thing: shown whole)
ff('-f', 'lavfi', '-i', 'mandelbrot=s=1280x720:r=25', '-t', '14', '-pix_fmt', 'yuv420p', m('clip1.mp4'));
ff('-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=25', '-vf', 'hue=h=90', '-t', '14', '-pix_fmt', 'yuv420p', m('clip2.mp4'));
ff('-f', 'lavfi', '-i', 'gradients=seed=1:s=1920x1080:c0=0x2a6f97:c1=0xf2c14e:x0=0:y0=0:x1=1920:y1=1080', '-frames:v', '1', m('wide.jpg'));
ff('-f', 'lavfi', '-i', 'gradients=seed=1:s=600x900:c0=0x553322:c1=0xddbb99:type=radial', '-vf', 'drawbox=x=200:y=180:w=200:h=260:color=0x332211:t=fill', '-frames:v', '1', m('portrait.jpg'));

// the voice: 30 s (silence is enough: the test measures the picture)
const sentences = [
    { text: 'Първо изречение.', start: 0, paraStart: true },
    { text: 'Защо милиони хора вярват в това?', start: 4, pause: 2.2, pauseStyle: 'accent' },
    { text: 'Нова мисъл.', start: 10, paraStart: true },
    { text: 'Мисъл за размисъл.', start: 15, pause: 1.6, pauseStyle: 'reflect' },
    { text: 'Продължаваме нататък.', start: 19.9, paraStart: true },
    { text: 'Край.', start: 25 },
];
const total = 30;
const A = (f, kind, extra = {}) => ({ kind, url: url(f), page: `test:${f}`, source: 'test', ...extra });
const shots = [
    { start: 0, end: 10, paraStart: true, visual: 'a', assets: [A('clip1.mp4', 'video', { duration: 14 }), A('wide.jpg', 'photo')] },
    { start: 10, end: 13, paraStart: true, visual: 'b', label: { name: 'Тест Тестов', role: 'учен · 1900–1980' }, assets: [A('portrait.jpg', 'photo', { exact: true })] },
    // a picture that cannot be had (a dead link): the portrait before it holds on — no black gap, no repeat
    { start: 13, end: 15, visual: 'x', assets: [A('missing.jpg', 'photo')] },
    { start: 15, end: 24, visual: 'c', assets: [A('wide.jpg', 'photo'), A('clip2.mp4', 'video', { duration: 14 })] },
    { start: 24, end: 30, visual: 'd', assets: [{ kind: 'card', url: 'card:', exact: true, source: 'card' }] },
];
placeBeats(shots, sentences);
noRepeat(shots);
const fr = (t) => Math.round(t * FPS);
shots.forEach((s, i) => { s.frames = Math.max(2, (i === shots.length - 1 ? fr(total + TAIL) : fr(shots[i + 1].start)) - fr(i === 0 ? 0 : s.start)); });
shots[shots.length - 1].endFade = TAIL - 0.2;
shots.forEach((s, i) => { s.dipIn = i > 0 && s.paraStart && !s.lead && !shots[i - 1].beat; if (i > 0 && s.dipIn) shots[i - 1].dipOut = true; });
const plan = {
    title: 'Тест', lang: 'bg', res: 720, crf: 26, total, package: null, sources: [],
    sentences: sentences.map((s, i) => ({ text: s.text, start: s.start, end: sentences[i + 1]?.start ?? total, para: !!s.paraStart, pause: s.pause || 0 })),
    shots: shots.map((s) => ({ ...(s.endFade ? { endFade: s.endFade } : {}), start: s.start, end: s.end, frames: s.frames, dipIn: !!s.dipIn, dipOut: !!s.dipOut, visual: s.visual, label: s.label || null,
        ...(s.beat ? { beat: { style: s.beat.style, at: Math.round((s.beat.stop - s.start) * 100) / 100, text: s.beat.text } } : {}), ...(s.lead ? { lead: Math.round(s.lead * 100) / 100 } : {}), assets: s.assets })),
};
writeFileSync(join(OUT, 'plan.json'), JSON.stringify(plan, null, 1));
writeFileSync(join(OUT, 'captions.srt'), '');
ff('-f', 'lavfi', '-i', 'anullsrc=r=24000:cl=mono', '-t', String(total + TAIL), join(OUT, 'voice.wav'));

const fails = [];
const expect = (ok, what) => { console.log(`${ok ? '✓' : '✗'} ${what}`); if (!ok) fails.push(what); };
const rules = checkPlan({ plan });
expect(!rules.errors.length, `правилата на плана${rules.errors.length ? `: ${rules.errors.join('; ')}` : ''}`);

const t0 = Date.now();
await renderShard(OUT, 0, 1);
await finish(OUT, { upload: false, key: '' }).catch((e) => console.log(`  (finish: ${e.message})`));
console.log(`рендиране: ${Math.round((Date.now() - t0) / 1000)} с`);
const video = join(OUT, 'video.mp4');
expect(existsSync(video), 'видеото е готово');
if (existsSync(video)) {
    const dur = Number(spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', video], { encoding: 'utf8' }).stdout);
    expect(Math.abs(dur - (total + TAIL)) < 0.3, `дължина ${dur.toFixed(2)} с (гласът ${(total + TAIL).toFixed(2)} с)`);
    const md5 = (t) => ff('-ss', t.toFixed(2), '-i', video, '-frames:v', '1', '-f', 'md5', '-').stdout.trim();
    const luma = (t) => Math.round(Number((spawnSync('ffmpeg', ['-hide_banner', '-ss', t.toFixed(2), '-i', video, '-frames:v', '1', '-vf', 'signalstats,metadata=print', '-f', 'null', '-'], { encoding: 'utf8' }).stderr.match(/YAVG=([\d.]+)/) || [])[1]));
    const acc = plan.shots.find((s) => s.beat?.style === 'accent');
    const ref = plan.shots.find((s) => s.beat?.style === 'reflect');
    const lead = plan.shots.find((s) => s.lead);
    // two frames compared small and grey: the mean difference per pixel (0 = the same picture)
    const gray = (t) => spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-ss', t.toFixed(2), '-i', video, '-frames:v', '1', '-vf', 'scale=64:36,format=gray', '-f', 'rawvideo', '-'], { maxBuffer: 1e6 }).stdout;
    const diff = (t1, t2) => { const a = gray(t1), b = gray(t2); let d = 0; for (let i = 0; i < a.length; i++) d += Math.abs(a[i] - b[i]); return d / a.length; };
    const still = diff(acc.start + acc.beat.at + 0.5, acc.start + acc.beat.at + 1.6), moving = diff(acc.start + acc.beat.at - 1.2, acc.start + acc.beat.at - 0.3);
    expect(still < 1.5, `акцент: картината застива (разлика ${still.toFixed(2)})`);
    expect(moving > 2, `акцент: преди паузата картината се движи (разлика ${moving.toFixed(2)})`);
    expect(luma(14) > 60, `мъртвата връзка: портретът продължава, без черно (${luma(14)})`);
    expect(diff(12.6, 13.4) < 3, `мъртвата връзка: същият портрет продължава, без срязване (разлика ${diff(12.6, 13.4).toFixed(2)})`);
    const refEnd = lead.start - 0.15, refMid = ref.start + ref.beat.at - 0.5;
    expect(luma(refEnd) < luma(refMid) * 0.35, `размисъл: гасне до черно (${luma(refMid)} → ${luma(refEnd)})`);
    expect(luma(lead.start + 0.05) < 40 && luma(lead.start + lead.lead + 0.5) > 50, `следващият кадър изплува преди гласа (${luma(lead.start + 0.05)} → ${luma(lead.start + lead.lead + 0.5)})`);
    expect(luma(dur - 0.08) <= 17 && luma(total - 1) > 17, `краят: гасне до черно след последната дума (${luma(total - 1)} → ${luma(dur - 0.08)})`);
    expect(existsSync(join(OUT, 'review-1.jpg')), 'лист за преглед');
    const look = [['1-akcent', acc.start + acc.beat.at + 1], ['2-portret-nadpis', 11.5], ['3-razmisal', refEnd - 0.4], ['4-izplavane', lead.start + 0.3], ['5-karta', 26]];
    for (const [n, t] of look) ff('-ss', t.toFixed(2), '-i', video, '-frames:v', '1', '-vf', 'scale=640:-1', join(OUT, `look-${n}.jpg`));
}

// Two lost pictures in a row after a clip (the film of 10.12.2026: 7.8 s of black). The first takes an
// unshown part of the clip; the second must run on from it, which needs that clip's file.
{
    const O2 = join(OUT, 'chain');
    mkdirSync(O2, { recursive: true });
    const sh = [
        { start: 0, end: 4, visual: 'a', assets: [A('clip1.mp4', 'video', { duration: 14 })] },
        { start: 4, end: 6, visual: 'b', assets: [A('missing-1.jpg', 'photo')] },
        { start: 6, end: 8, visual: 'c', assets: [A('missing-2.jpg', 'photo')] },
    ];
    sh.forEach((x, i) => { x.frames = (i === sh.length - 1 ? 8 * FPS : sh[i + 1].start * FPS) - x.start * FPS; });
    writeFileSync(join(O2, 'plan.json'), JSON.stringify({ title: 'Верига', lang: 'bg', res: 720, crf: 26, total: 8, package: null, sources: [], sentences: [{ text: 'А.', start: 0, end: 8, para: true, pause: 0 }],
        shots: sh.map((x) => ({ start: x.start, end: x.end, frames: x.frames, dipIn: false, dipOut: false, visual: x.visual, label: null, assets: x.assets })) }));
    writeFileSync(join(O2, 'captions.srt'), '');
    ff('-f', 'lavfi', '-i', 'anullsrc=r=24000:cl=mono', '-t', '8', join(O2, 'voice.wav'));
    await renderShard(O2, 0, 1);
    await finish(O2, { upload: false, key: '' }).catch((e) => console.log(`  (finish: ${e.message})`));
    const v2 = join(O2, 'video.mp4');
    const l2 = (t) => Math.round(Number((spawnSync('ffmpeg', ['-hide_banner', '-ss', t.toFixed(2), '-i', v2, '-frames:v', '1', '-vf', 'signalstats,metadata=print', '-f', 'null', '-'], { encoding: 'utf8' }).stderr.match(/YAVG=([\d.]+)/) || [])[1]));
    expect(existsSync(v2) && l2(5) > 40 && l2(7) > 40, `две изгубени картини подред: без черно (${existsSync(v2) ? `${l2(5)}, ${l2(7)}` : 'няма видео'})`);
}
// A cut-out picture (a PNG with a transparent ground, black and torn pixels hidden under it) stands on white
{
    const O4 = join(OUT, 'alpha');
    mkdirSync(O4, { recursive: true });
    ff('-f', 'lavfi', '-i', 'color=black@0:s=1600x900,format=rgba,drawbox=x=600:y=300:w=400:h=300:color=red@1:t=fill:replace=1', '-frames:v', '1', join(O4, 'cut.png'));
    writeFileSync(join(O4, 'plan.json'), JSON.stringify({ title: 'Изрязана', lang: 'bg', res: 720, crf: 26, total: 2, fit: false, package: null, sources: [], sentences: [], shots: [{ start: 0, end: 2, frames: 50, visual: 'a', dipIn: false, dipOut: false, label: null, assets: [{ kind: 'photo', url: pathToFileURL(join(O4, 'cut.png')).href, page: 'test:cut', source: 'test' }] }] }));
    const px = spawnSync('ffmpeg', ['-v', 'error', '-ss', '1', '-i', await renderShard(O4, 0, 1), '-frames:v', '1', '-vf', 'crop=80:80:20:20,scale=1:1,format=gray', '-f', 'rawvideo', '-']).stdout[0];
    expect(px > 200, `изрязана снимка: на бяло, не на черно (${px})`);
}
// A finished film with one shot made again: the same length, that picture is another, the rest is untouched
{
    const O6 = join(OUT, 'redo'), O7 = join(OUT, 'redo-new');
    for (const o of [O6, O7]) mkdirSync(o, { recursive: true });
    const P = (x) => JSON.stringify({ title: 'Смяна', lang: 'bg', res: 720, crf: 26, total: 6, fit: false, package: null, sources: [], sentences: [], shots: [0, 1, 2].map((i) => ({ start: i * 2, end: i * 2 + 2, frames: 50, dipIn: false, dipOut: false, visual: 'a', label: null, assets: [A('wide.jpg', 'photo')], ...(i === 1 ? x : {}) })) });
    writeFileSync(join(O6, 'plan.json'), P({})); writeFileSync(join(O7, 'plan.json'), P({ redo: true, assets: [A('clip2.mp4', 'video', { duration: 14, mine: true })] }));
    const a = await renderShard(O6, 0, 1), b = await redo(O7, a);
    const g = (v, t) => spawnSync('ffmpeg', ['-v', 'error', '-ss', t.toFixed(2), '-i', v, '-frames:v', '1', '-vf', 'scale=64:36,format=gray', '-f', 'rawvideo', '-']).stdout, d = (t) => { const x = g(a, t), y = g(b, t); return x.reduce((s, p, i) => s + Math.abs(p - y[i]), 0) / x.length; };
    const n = Number(spawnSync('ffprobe', ['-v', 'error', '-count_packets', '-select_streams', 'v', '-show_entries', 'stream=nb_read_packets', '-of', 'csv=p=0', b], { encoding: 'utf8' }).stdout);
    expect(n === 150 && d(1.9) === 0 && d(4.04) === 0 && d(3) > 5, `сменен кадър: само той е друг, дължината е същата (${n}; ${d(1.9)}, ${d(4.04)}, ${d(3).toFixed(1)})`);
}
// The channel's intro (intro.mjs): between two shots, out of the last frame of the one and into the first of the other
{
    const O5 = join(OUT, 'ident');
    mkdirSync(O5, { recursive: true });
    const sh = [{ start: 0, end: 2, frames: 50, tease: true, assets: [A('clip2.mp4', 'video', { duration: 14 })] }, { start: 2, end: 11.2, frames: 230, ident: true, assets: [{ kind: 'ident', url: 'ident:', source: 'GoDeeper', ok: true, exact: true }] },
        { start: 11.2, end: 13.2, frames: 50, assets: [A('wide.jpg', 'photo')] }];
    writeFileSync(join(O5, 'plan.json'), JSON.stringify({ title: 'Интро', lang: 'bg', res: 720, crf: 26, total: 13.2, fit: false, package: null, sources: [], sentences: [], shots: sh.map((x) => ({ visual: 'a', dipIn: false, dipOut: false, label: null, ...x })) }));
    const v = await renderShard(O5, 0, 1);
    const g = (t) => spawnSync('ffmpeg', ['-v', 'error', '-ss', t.toFixed(2), '-i', v, '-frames:v', '1', '-vf', 'scale=64:36,format=gray', '-f', 'rawvideo', '-']).stdout, d = (a, b) => { const x = g(a), y = g(b); return x.reduce((q, _, i) => q + Math.abs(x[i] - y[i]), 0) / x.length; };
    const n = Number(spawnSync('ffprobe', ['-v', 'error', '-count_packets', '-select_streams', 'v', '-show_entries', 'stream=nb_read_packets', '-of', 'csv=p=0', v], { encoding: 'utf8' }).stdout);
    expect(n === 330, `интро: до кадър толкова дълго, колкото е в плана (${n})`);
    expect(d(1.96, 2.04) < 6 && d(11.16, 11.24) < 6 && d(2.04, 6) > 15, `интро: излиза от кадъра преди него и влиза в следващия (${d(1.96, 2.04).toFixed(1)}, ${d(11.16, 11.24).toFixed(1)})`);
}
// No neighbour can take over (the one before ends in a pause for thought, the one after has no picture
// either): the last resort is a still from the nearest shot, never a dark screen.
{
    const O3 = join(OUT, 'still');
    mkdirSync(O3, { recursive: true });
    const sh = [
        { start: 0, end: 4, frames: 100, beat: { style: 'reflect', at: 3, text: '' }, assets: [A('wide.jpg', 'photo')] },
        { start: 4, end: 6, frames: 50, lead: 0.6, assets: [A('missing-3.jpg', 'photo')] },
        { start: 6, end: 8, frames: 50, assets: [A('missing-4.jpg', 'photo')] },
    ];
    writeFileSync(join(O3, 'plan.json'), JSON.stringify({ title: 'Резерв', lang: 'bg', res: 720, crf: 26, total: 8, package: null, sources: [], sentences: [{ text: 'А.', start: 0, end: 8, para: true, pause: 0 }],
        shots: sh.map((x) => ({ dipIn: false, dipOut: false, visual: 'v', label: null, ...x })) }));
    writeFileSync(join(O3, 'captions.srt'), '');
    ff('-f', 'lavfi', '-i', 'anullsrc=r=24000:cl=mono', '-t', '8', join(O3, 'voice.wav'));
    await renderShard(O3, 0, 1);
    await finish(O3, { upload: false, key: '' }).catch((e) => console.log(`  (finish: ${e.message})`));
    const v3 = join(O3, 'video.mp4');
    const l3 = (t) => Math.round(Number((spawnSync('ffmpeg', ['-hide_banner', '-ss', t.toFixed(2), '-i', v3, '-frames:v', '1', '-vf', 'signalstats,metadata=print', '-f', 'null', '-'], { encoding: 'utf8' }).stderr.match(/YAVG=([\d.]+)/) || [])[1]));
    expect(existsSync(v3) && l3(5.2) > 40 && l3(7) > 40, `последният резерв: кадър от съседния, не тъмен екран (${existsSync(v3) ? `${l3(5.2)}, ${l3(7)}` : 'няма видео'})`);
}
console.log(fails.length ? `\n${fails.length} проверки не минаха (${OUT})` : `\nВсичко минава (${OUT})`);
process.exit(fails.length ? 1 : 0);
