// Room to think (breathe.mjs): the silence by the weight of the break, over a picture that plays on
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { open, hush, restless, IDEA, SCENE, PARA, INSIDE, FPS } from '../breathe.mjs';
import { parsePauses } from '../edit.mjs';
import { pausesOf } from '../fit.mjs';
import { musicCues, soundEvents } from '../sound.mjs';
import { checkPlan } from '../check-plan.mjs';

const RATE = 16000;
const voice = (words, total) => { const p = new Int16Array(total * RATE); for (const [a, b] of words) for (let i = Math.round(a * RATE); i < b * RATE; i++) p[i] = 6000 * Math.sin(i / 20); return p; };
const A = (url, x = {}) => ({ kind: 'video', url, page: url, ok: true, score: 8, ...x });
const film = () => {
    const S = [[0, 'One.'], [10, 'Two.'], [20, 'Three.'], [30, 'Four.'], [40, 'Five.']];
    const plan = { title: 'T', lang: 'en', total: 50, package: { chapters: [{ t: 0, main: 'a' }, { t: 30, main: 'b' }], shorts: [{ start: 20, end: 40 }] },
        sentences: S.map(([start, text], i) => ({ text, start, end: S[i + 1]?.[0] ?? 50, para: i !== 3, pause: 0 })),
        shots: S.map(([start], i) => ({ start, end: S[i + 1]?.[0] ?? 50, dipIn: i > 0, dipOut: i < 4, assets: [A(`v${i}`), A(`w${i}`)] })) };
    plan.shots.forEach((s) => { s.frames = Math.round((s.end - s.start) * FPS); });
    return plan;
};
const words = [[0.1, 9.6], [10.05, 19.6], [20.05, 29.7], [30.05, 39.7], [40.05, 49]];
const chain = (plan) => { let t = 0; for (const s of plan.shots) { assert.ok(Math.abs(s.start - t) < 0.03, `${s.start} ${t}`); assert.ok(s.frames >= FPS); t += s.frames / FPS; } return t; };

test('the marks: an idea closed, a big turn; not read, not counted among the pauses that stress a line', () => {
    const r = parsePauses('A.\n\n…~\n\nB.\n\n…!\n\nC.\n\n…~~\n\nD.\n…\nE.');
    assert.deepEqual(r.paras, ['A.', 'B.', 'C.', 'D.', 'E.']);
    assert.deepEqual([...r.breathAfter], [[0, 'idea'], [2, 'scene']]);
    assert.deepEqual([...r.pauseAfter], [1, 3]);
});

test('the voice is silent by the weight of the break, no word is split, the pictures and the voice stay together', () => {
    const plan = film(), pcm = voice([[0.1, 9.6], [10.05, 19.6], [20.05, 28.9], [30.05, 39.7], [40.05, 49]], 50), r = open(plan, pcm, RATE, { marks: { 1: 'idea', 3: 'scene' } }), gaps = pausesOf(r.pcm, RATE, 0.1);
    assert.deepEqual(r.holes.map((h) => [h.i, h.kind]), [[0, 'para'], [1, 'idea'], [2, 'inside'], [3, 'scene']]);
    // (inside one thought the sentences stand closer than they were read: it was 1.15 s)
    [PARA, IDEA, INSIDE, SCENE].forEach((w, i) => { const g = gaps.find(([, b]) => Math.abs(b - plan.sentences[i + 1].start) < 0.15); assert.ok(Math.abs(g[1] - g[0] - w) < 0.06, `${i}: ${g[1] - g[0]}`); });
    const said = (p) => p.reduce((a, x) => a + (x !== 0), 0);
    assert.equal(said(r.pcm), said(pcm));
    assert.ok(Math.abs(chain(plan) - plan.total) < 0.05);
    assert.ok(Math.abs(r.pcm.length / RATE - plan.total) < 0.01);
    assert.ok(Math.abs(plan.package.chapters[1].t - plan.sentences[3].start) < 0.01);
    // (a Short ends with the voice, before the silence)
    assert.ok(plan.sentences[4].start - plan.package.shorts[0].end > 3);
});

test('every picture belongs to a voice: the last one plays on, the next one opens a little before its line; none stands in the silence alone', () => {
    const plan = film(); open(plan, voice(words, 50), RATE, { marks: { 1: 'idea', 3: 'scene' } });
    const S = plan.sentences, ends = S.map((s, i) => (S[i + 1] ? S[i + 1].start - (s.air || PARA) : plan.total));
    assert.equal(plan.shots.length, 5);
    for (const s of plan.shots) assert.ok(S.some((x, i) => x.start < s.end - 0.5 && ends[i] > s.start + 0.5), `${s.start}–${s.end}`);
    // most of the silence is the last picture's; the next one never opens a hole
    [1, 3].forEach((i) => { const cut = plan.shots[i + 1].start, back = S[i + 1].start; assert.ok(back - cut <= 1.35 && cut - (back - S[i].air) > back - cut); });
    assert.deepEqual(plan.shots.map((s) => !!s.dipOut), [false, false, true, true, false]);     // (2: untouched here, inside a thought)
    assert.equal(checkPlan({ plan }).errors?.length || 0, 0);
});

test('a shot that opens earlier is longer: its fade is still its last moment, not a black hole before the end', () => {
    const plan = film(); open(plan, voice(words, 50), RATE, { marks: { 2: 'idea', 3: 'scene' } });
    const s = plan.shots[3];
    assert.ok(Math.abs(s.fadeOutAt + s.fadeOut - s.frames / FPS) < 0.06, `${s.fadeOutAt} + ${s.fadeOut}, ${s.frames / FPS}`);
});

test('a clip chosen for the end of an idea is seen under its last line and plays on; one that opens comes before its voice; a still gives way to a clip', () => {
    const plan = film(); plan.sentences[1].clips = [A('ends')]; plan.sentences[3].clips = [A('opens', { opens: true })];
    plan.shots[3].assets = [{ kind: 'photo', url: 'p', page: 'p', ok: true, score: 8 }, A('w3')];
    open(plan, voice(words, 50), RATE, { marks: { 1: 'idea', 3: 'scene' } });
    assert.deepEqual(plan.shots.map((s) => s.assets[0].url), ['v0', 'ends', 'v2', 'w3', 'opens']);
});

test('a drawing over the break waits with the voice; one before it first comes to rest; a stressed line keeps its own pause', () => {
    const plan = film();
    plan.shots.splice(1, 2, { start: 10, end: 30, frames: 500, assets: [{ kind: 'diagram', url: 'd', diagram: { kind: 'scale', t0: 10, d: 20, items: [{ t: 2 }, { t: 12 }] } }] });
    open(plan, voice(words, 50), RATE, { marks: { 1: 'idea' }, para: 0 });
    const d = plan.shots[1].assets[0].diagram;
    assert.equal(d.items[0].t, 2); assert.ok(Math.abs(d.items[1].t - (plan.sentences[2].start - 10 + 2)) < 0.01);
    chain(plan);
    const p = film(); p.sentences[1].pause = 2; assert.equal(open(p, voice(words, 50), RATE, { marks: { 1: 'idea' }, para: 0 }).holes.length, 0);
});

test('out of the dark a drawing is up before the first word', () => {
    const plan = film(); plan.shots[4].assets = [{ kind: 'diagram', url: 'd', diagram: { kind: 'scale', t0: 40, d: 10, items: [{ t: 2 }] } }];
    open(plan, voice(words, 50), RATE, { marks: { 3: 'scene' } });
    const d = plan.shots[4], back = plan.sentences[4].start;
    assert.ok(back - d.start >= 0.5 && back - d.start < 0.8 && d.rise <= 0.5, `${d.start} ${back}`);
    assert.ok(Math.abs(d.assets[0].diagram.t0 - back) < 0.05);      // (its own clock stays on the words)
});

test('the music speaks where the voice leaves the picture alone; a long stretch without a rest is told', () => {
    const plan = film(); open(plan, voice(words, 50), RATE, { marks: { 1: 'idea', 3: 'scene' } });
    const ev = soundEvents(plan, [], plan.total); assert.equal(ev.airs.length, 2);
    const cues = musicCues({ ...ev, beds: [{ from: 0, to: 300, mood: 'mystery', track: { title: 'x' } }], airs: [[100, 103], [200, 206]] }, [], 300, { play: 0.1, longest: 30, bare: 200 });
    for (const [a, b] of [[100, 103], [200, 206]]) assert.ok(cues.some((c) => c.from <= a && c.to >= b + 3), JSON.stringify(cues));
    cues.forEach((c, i) => assert.ok(!i || c.from >= cues[i - 1].to - 1e-6));
    assert.deepEqual(restless({ total: 300, sentences: [{ start: 0, air: 3 }, { start: 100 }, { start: 200 }] }), [[100, 300]]);
});

test('a pause goes before the breath, never into it: a whole breath leads into the next word', () => {
    // a word, quiet, half a second of breath (hiss, as loud as a narrator's), a moment, the next word
    const pcm = voice([[0.1, 9.3], [10.45, 19.6], [20.05, 29.7], [30.05, 39.7], [40.05, 49]], 50);
    let r = 7; const hiss = () => { r = (r * 16807) % 2147483647; return r / 2147483647 - 0.5; };
    let was = 0; for (let i = Math.round(9.9 * RATE); i < 10.38 * RATE; i++) { const x = hiss(); pcm[i] = Math.round(500 * (x - was)); was = x; }
    const breath = pcm.slice(Math.round(9.9 * RATE), Math.round(10.38 * RATE)), [a, b] = hush(pcm, RATE, [9.3, 10.45]);
    assert.ok(Math.abs(a - 9.3) < 0.04 && Math.abs(b - 9.9) < 0.04, `${a} ${b}`);
    const plan = film(); plan.sentences[1].start = 10.45; plan.sentences[0].end = 10.45; plan.sentences[1].para = false;
    const o = open(plan, pcm, RATE, { marks: { 0: 'idea' } }), end = Math.round((plan.sentences[1].start - 0.07) * RATE);
    assert.deepEqual(o.pcm.slice(end - breath.length, end), breath);
    const quiet = o.pcm.slice(Math.round(9.35 * RATE), end - breath.length);
    assert.ok(quiet.every((x) => x === 0) && quiet.length / RATE > 1.8, `${quiet.length / RATE}`);
    // shortening takes only quiet, too
    const close = film(); close.sentences[1].start = 10.45; close.sentences[1].para = false;
    const c = open(close, pcm, RATE), e = Math.round((close.sentences[1].start - 0.07) * RATE);
    assert.deepEqual(c.pcm.slice(e - breath.length, e), breath);
});
