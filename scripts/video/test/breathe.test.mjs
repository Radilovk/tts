// Room to think (breathe.mjs): the silence by the weight of the break, over a picture that plays on
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { open, restless, IDEA, SCENE, PARA, FPS } from '../breathe.mjs';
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
    const plan = film(), pcm = voice(words, 50), r = open(plan, pcm, RATE, { marks: { 1: 'idea', 3: 'scene' } }), gaps = pausesOf(r.pcm, RATE, 0.1);
    assert.deepEqual(r.holes.map((h) => [h.i, h.kind]), [[0, 'para'], [1, 'idea'], [3, 'scene']]);
    [PARA, IDEA, null, SCENE].forEach((w, i) => { const g = gaps.find(([, b]) => Math.abs(b - plan.sentences[i + 1].start) < 0.15); if (w) assert.ok(Math.abs(g[1] - g[0] - w) < 0.06, `${i}: ${g[1] - g[0]}`); });
    const said = (p) => p.reduce((a, x) => a + (x !== 0), 0);
    assert.equal(said(r.pcm), said(pcm));
    assert.ok(Math.abs(chain(plan) - plan.total) < 0.05);
    assert.ok(Math.abs(r.pcm.length / RATE - plan.total) < 0.01);
    assert.ok(Math.abs(plan.package.chapters[1].t - plan.sentences[3].start) < 0.01);
    // (a Short ends with the voice, before the silence)
    assert.ok(plan.sentences[4].start - plan.package.shorts[0].end > 5);
});

test('the last picture finishes the thought and the next one opens before the voice; between big turns a scene of its own, no picture twice', () => {
    const plan = film(); open(plan, voice(words, 50), RATE, { marks: { 1: 'idea', 3: 'scene' } });
    const at = (u) => plan.shots.find((s) => s.assets[0].url === u), S = plan.sentences;
    assert.ok(S[2].start - at('v2').start > 1 && S[2].start - at('v2').start < 1.4);
    assert.ok(S[1].start - at('v1').start > 0.25 && S[1].start - at('v1').start < 0.45);
    const scene = plan.shots.filter((s) => s.air && s.assets[0].url.startsWith('w'));
    assert.equal(scene.length, 1);
    assert.equal(new Set(plan.shots.map((s) => s.assets[0].url)).size, plan.shots.length);
    // black only before the big turn
    assert.deepEqual(plan.shots.filter((s) => s.dipOut).map((s) => s.assets[0].url).filter((u) => u !== 'v2'), [scene[0].assets[0].url]);
    assert.equal(checkPlan({ plan }).errors?.length || 0, 0);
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

test('a clip chosen for a scene is shown even when one picture lay over both sentences', () => {
    const plan = film(); plan.shots.splice(3, 2, { start: 30, end: 50, frames: 500, assets: [A('v3'), A('w3')] });
    plan.sentences[3].clips = [A('own')];
    open(plan, voice(words, 50), RATE, { marks: { 3: 'scene' }, para: 0 });
    assert.deepEqual(plan.shots.slice(3).map((s) => s.assets[0].url), ['v3', 'own', 'w3']);
    assert.ok(Math.abs(chain(plan) - plan.total) < 0.05);
});

test('the music speaks where the voice leaves the picture alone; a long stretch without a rest is told', () => {
    const plan = film(); open(plan, voice(words, 50), RATE, { marks: { 1: 'idea', 3: 'scene' } });
    const ev = soundEvents(plan, [], plan.total); assert.equal(ev.airs.length, 2);
    const cues = musicCues({ ...ev, beds: [{ from: 0, to: 300, mood: 'mystery', track: { title: 'x' } }], airs: [[100, 103], [200, 206]] }, [], 300, { play: 0.1, longest: 30, bare: 200 });
    for (const [a, b] of [[100, 103], [200, 206]]) assert.ok(cues.some((c) => c.from <= a && c.to >= b + 3), JSON.stringify(cues));
    cues.forEach((c, i) => assert.ok(!i || c.from >= cues[i - 1].to - 1e-6));
    assert.deepEqual(restless({ total: 300, sentences: [{ start: 0, air: 3 }, { start: 100 }, { start: 200 }] }), [[100, 300]]);
});
