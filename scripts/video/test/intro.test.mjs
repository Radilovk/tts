// The channel's intro in a planned film (intro.mjs): everything after it moves by the same whole number of frames
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chamber, openHole, wordEnd, lastWord, waitWord, moveSrt, withoutIntro, introduce, identSound, FRAMES } from '../intro.mjs';
import { checkPlan } from '../check-plan.mjs';
import { soundEvents, wordLift } from '../sound.mjs';

const RATE = 24000, FPS = 25;
// a voice: a tone wherever a word is said
const voice = (words, total) => { const p = new Int16Array(total * RATE); for (const [a, b] of words) for (let i = Math.round(a * RATE); i < b * RATE; i++) p[i] = 6000 * Math.sin(i / 20); return p; };
const A = (url, x = {}) => [{ kind: 'video', url, page: url, ok: true, ...x }];
const film = () => {
    const plan = { title: 'T', lang: 'en', total: 60, package: { chapters: [{ t: 0, main: 'a' }, { t: 30, main: 'b' }], shorts: [{ start: 30, end: 45, from: 4, to: 5 }] },
        sentences: [[0, 'One.'], [4, 'Two.'], [8, 'Your detox gets it… wrong.', 2], [12.4, 'The story.'], [30, 'Its middle.'], [45, 'Its end.']].map(([start, text, pause = 0], i, l) => ({ text, start, end: l[i + 1]?.[0] ?? 60, para: i === 3, pause })),
        shots: [{ start: 0, end: 4, tease: true, assets: A('a') }, { start: 4, end: 9, tease: true, assets: A('b') }, { start: 9, end: 12.4, tease: true, strike: 0, beat: { style: 'accent', at: 1.3, text: '' }, assets: A('c') },
            { start: 12.4, end: 30, assets: A('d') }, { start: 30, end: 45, proof: { text: 'X, 2012', at: 33 }, assets: A('e', { kind: 'diagram', diagram: { t0: 30.2 } }) }, { start: 45, end: 60, assets: A('f') }] };
    plan.shots.forEach((s) => { s.frames = Math.round(s.end * FPS) - Math.round(s.start * FPS); });
    return plan;
};
const words = [[0.1, 3], [4.1, 7], [8.1, 10.03], [12.5, 29], [30.1, 44], [45.1, 59]];

test('the picture stops on the frame on which the word ends; everything after moves by whole frames, voice and picture alike', () => {
    const was = film(), plan = film(), r = openHole(plan, voice(words, 60), RATE), cut = Math.ceil(10.03 * FPS);
    assert.equal(plan.ident.at, cut / FPS);
    const add = plan.ident.add, k = plan.shots.findIndex((s) => s.ident);
    assert.equal(k, 3); assert.equal(plan.shots[k].frames, FRAMES); assert.ok(!plan.shots[2].beat);
    assert.equal(plan.shots.reduce((a, s) => a + s.frames, 0) - was.shots.reduce((a, s) => a + s.frames, 0), Math.round(add * FPS));
    const near = (a, b) => assert.ok(Math.abs(a - b) < 0.002, `${a} / ${b}`);
    // the voice: the same samples, later by exactly as much as the picture
    const old = voice(words, 60), n = Math.round(add * RATE), at = Math.round(12.5 * RATE);
    assert.deepEqual(r.pcm.subarray(at + n, at + n + 5000), old.subarray(at, at + 5000));
    assert.deepEqual(r.pcm.subarray(0, 10 * RATE), old.subarray(0, 10 * RATE));
    near(plan.shots[k + 1].start, plan.ident.end); near(plan.sentences[3].start, 12.4 + add); near(plan.sentences[5].end, 60 + add); near(plan.total, 60 + add);
    near(plan.shots[k + 2].proof.at, 33 + add); near(plan.shots[k + 2].assets[0].diagram.t0, 30.2 + add);
    near(plan.package.chapters[1].t, 30 + add); assert.equal(plan.package.chapters[0].t, 0); near(plan.package.shorts[0].end, 45 + add);
    assert.deepEqual(checkPlan({ plan }).errors.filter((e) => !/одобрил|без нито/.test(e)), []);
    // twice is once; the opening is judged as if it were not there
    assert.equal(openHole(plan, r.pcm, RATE), null);
    const w = withoutIntro(plan); near(w.sentences[3].start, 12.4); near(w.sentences[2].pause, 2); assert.equal(w.shots.length, was.shots.length);
});

test('the film\'s picture fills the screen when the intro begins, hardly moves for 1.4 s, then goes away without a jump', () => {
    const a = chamber(0); assert.ok(Math.hypot(a.cx, a.cy) < 1e-9 && Math.abs(a.s - 1) < 1e-9, JSON.stringify(a));
    const l = Array.from({ length: 105 }, (_, i) => chamber(i / 25)), far = (x) => Math.hypot(x.cx, x.cy) + Math.abs(x.s - 1);
    for (const c of l.slice(0, 36)) assert.ok(far(c) < 0.05, JSON.stringify(c));
    // (inside the chamber the picture grows a little as the camera leaves it: the approved movement)
    l.forEach((c, i) => { if (i) { const p = l[i - 1]; assert.ok(Math.hypot(c.cx - p.cx, c.cy - p.cy) < 0.08 && Math.abs(c.s - p.s) < 0.06 && c.s < 1.1, `${i}: ${JSON.stringify([p, c])}`); } });
    assert.ok(l.at(-1).s < 0.4 && l.at(-1).s > 0.15, String(l.at(-1).s));
});

test('no teaser, a Short, a voice without a silence there: the film stays as it is', () => {
    const v = voice(words, 60);
    const plain = film(); plain.shots.forEach((s) => delete s.tease); assert.equal(openHole(plain, v, RATE), null);
    assert.equal(openHole({ ...film(), format: 'short' }, v, RATE), null);
    assert.equal(openHole(film(), voice([[0, 59]], 60), RATE), null);
    assert.equal(wordEnd(v, RATE, 12.4).toFixed(2), '10.03');
});

test('the subtitles move with the voice; the teaser\'s last line does not hang over the intro', () => {
    const s = moveSrt('1\n00:00:08,000 --> 00:00:12,350\nx\n\n2\n00:00:12,400 --> 00:00:29,950\ny\n', { back: 12.4, add: 6.68, at: 10.04 });
    assert.match(s, /00:00:08,000 --> 00:00:10,640/); assert.match(s, /00:00:19,080 --> 00:00:36,630/);
});

test('the sound: the teaser\'s music ends on its word, the story begins calm after the intro; the cue stands in the mix, the story untouched', () => {
    const dir = mkdtempSync(join(tmpdir(), 'intro-')), f = (x) => join(dir, x);
    const wav = (name, pcm) => { const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 's16le', '-ar', String(RATE), '-ac', '1', '-i', 'pipe:0', '-bitexact', f(name)], { input: Buffer.from(pcm.buffer) }); assert.equal(r.status, 0, String(r.stderr)); };
    wav('voice.wav', voice(words, 60));
    writeFileSync(f('plan.json'), JSON.stringify(film())); writeFileSync(f('captions.srt'), '1\n00:00:12,400 --> 00:00:29,950\ny\n');
    const id = introduce(dir, { log: () => {} });
    assert.ok(id); assert.equal(introduce(dir, { log: () => {} }), null);
    const plan = JSON.parse(readFileSync(f('plan.json'), 'utf8')); plan.total = 300;
    const ev = soundEvents(plan, [], 300);
    assert.ok(Math.abs(ev.beds[0].to - id.at) < 0.5 && ev.beds[1].from >= id.end + 10, JSON.stringify(ev.beds.map((b) => [b.from, b.to])));
    spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', f('voice.wav'), '-ac', '2', '-ar', '48000', f('mix.wav')]);
    const read = () => { const b = readFileSync(f('mix.wav')), at = b.indexOf('data') + 8; return new Int16Array(b.buffer.slice(b.byteOffset + at, b.byteOffset + b.length - ((b.length - at) % 2))); };
    const a = read(); identSound(f('mix.wav'), f('voice.wav'), id); const b = read();
    const rms = (x, s, e) => { let q = 0; const i = Math.round(s * 96000), j = Math.round(e * 96000); for (let k = i; k < j; k++) q += x[k] * x[k]; return Math.sqrt(q / (j - i)); };
    assert.equal(b.length, a.length);
    assert.deepEqual(b.subarray(0, 9 * 96000), a.subarray(0, 9 * 96000));
    assert.deepEqual(b.subarray(Math.ceil((id.end + 0.1) * 96000), 40 * 96000), a.subarray(Math.ceil((id.end + 0.1) * 96000), 40 * 96000));
    assert.ok(rms(b, id.at + 6.7, id.at + 7.2) > 4000, 'the hit'); // (the word rings out, evenly down, until the cue is heard: a dry word with nothing after it sounds cut)
    const ring = [0.05, 0.25, 0.45, 0.65].map((t) => 20 * Math.log10(rms(b, id.at + t, id.at + t + 0.15)));
    assert.ok(ring.every((x, k) => !k || (x < ring[k - 1] && x > ring[k - 1] - 9)), `the word rings out: ${ring}`);
});

test('the last word is the voice alone: a real pause before it, the music goes out in that pause, no hit; said low, it is lifted', () => {
    const plan = film(), said = [[0.1, 3], [4.1, 7], [8.1, 8.9], [9.2, 9.63], [12.5, 29]], pcm = voice(said, 60);
    for (let i = Math.round(9.2 * RATE); i < 9.63 * RATE; i++) pcm[i] = Math.round(pcm[i] / 1.6);        // the reader drops the voice
    plan.shots[0].strike = 0;
    const q = waitWord(plan, pcm, RATE), n = Math.round(0.4 * FPS), add = n / FPS;
    assert.ok(Math.abs(q.add - add) < 0.001 && plan.shots[1].frames === 5 * FPS + n && Math.abs(plan.shots[2].start - 9 - add) < 0.001 && Math.abs(plan.sentences[3].start - 12.4 - add) < 0.001);
    assert.equal(waitWord(plan, q.pcm, RATE), null);
    const r = openHole(plan, q.pcm, RATE), w = lastWord(r.pcm, RATE, plan.ident.end);
    assert.ok(Math.abs(w.a - 9.2 - add) < 0.03 && Math.abs(w.a - w.from - 0.7) < 0.05, JSON.stringify(w));
    const ev = soundEvents({ ...plan, total: 300 }, [], 300, w), lead = ev.beds[0];
    assert.ok(lead.to > w.a && lead.to < w.a + 0.2 && lead.out > 0.8 && lead.to - lead.out < w.from && ev.beds[1].from >= plan.ident.end);
    assert.deepEqual(ev.booms, [0]);
    assert.ok(Math.abs(wordLift(r.pcm, RATE, w) - 4.1) < 0.3);
    // a word that does not stand alone is left as it is
    const flow = film(), v = voice(words, 60);
    assert.equal(waitWord(flow, v, RATE), null);
    const o = openHole(flow, v, RATE);
    assert.equal(lastWord(o.pcm, RATE, flow.ident.end), null);
    assert.ok(soundEvents({ ...flow, total: 300 }, [], 300).beds[0].to > flow.ident.at);
});
