import test from 'node:test';
import assert from 'node:assert/strict';
import { runs, mixPlan, repaint } from '../short-mix.mjs';

const pic = (n) => [{ kind: 'photo', url: `p${n}` }];
const plan = {
    sentences: [0, 1, 2, 3, 4].map((i) => ({ start: i * 4, end: i * 4 + 3.8, text: `s${i}` })),
    shots: [{ start: 0, end: 6, assets: pic(0) }, { start: 6, end: 13, assets: [{ kind: 'diagram', diagram: { t0: 6 } }] }, { start: 13, end: 20, assets: pic(2) }],
};
const whole = (m) => {
    assert.equal(m.shots[0].start, 0);
    m.shots.forEach((s, i) => assert.ok(Math.abs((m.shots[i + 1]?.start ?? m.total) - s.end) < 0.001, `hole after ${i}`));
    assert.equal(m.shots.reduce((n, s) => n + s.frames, 0), Math.round(m.total * 25));
};

test('runs of sentences: neighbours join, the order is kept', () => {
    assert.deepEqual(runs('4,0,1,2-3'), [[4, 4], [0, 3]]);
});
test('sentences from anywhere follow each other with no hole in the picture', () => {
    const m = mixPlan(plan, runs('4,1-2'));
    assert.deepEqual(m.sentences.map((s) => s.from), [4, 1, 2]);
    whole(m);
    const d = m.shots.find((s) => s.assets[0].kind === 'diagram');   // (it began 2 s into sentence 1)
    assert.ok(Math.abs(d.assets[0].diagram.t0 - (m.sentences[1].start + 2)) < 0.05);
});
test('several pictures share one sentence', () => {
    const m = repaint(mixPlan(plan, runs('0-2')), { 1: [{ url: 'a' }, { url: 'b' }] });
    whole(m);
    const [a, b] = ['a', 'b'].map((u) => m.shots.find((x) => x.assets[0].url === u));
    assert.ok(a.end === b.start && Math.abs(a.end - 6) < 0.05);
});
test('a first sentence that starts between two frames never gets a time before zero', () => {
    const p = { ...plan, sentences: plan.sentences.map((x) => ({ ...x, start: x.start + 0.025 })) };
    assert.ok(mixPlan(p, runs('2,3')).sentences.every((x) => x.start >= 0));
});
test('another picture stands exactly on its sentence', () => {
    const m = repaint(mixPlan(plan, runs('0-2,4')), { 1: { kind: 'video', url: 'new' }, 4: { kind: 'video', url: 'last' } });
    whole(m);
    const s = m.shots.find((x) => x.assets[0].url === 'new');
    assert.ok(Math.abs(s.start - 4) < 0.05 && Math.abs(s.end - 8) < 0.05);
    assert.equal(m.shots.at(-1).assets[0].url, 'last');
    assert.throws(() => repaint(m, { 3: { url: 'x' } }), /no sentence 3/);
});
