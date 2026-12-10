import test from 'node:test';
import assert from 'node:assert/strict';
import { softEdges, silences, TAIL } from '../soften.mjs';

const R = 24000;
const tone = (sec, amp = 8000) => Int16Array.from({ length: Math.round(R * sec) }, (_, i) => Math.round(amp * Math.sin(i * 0.2)));
const join = (...xs) => { const o = new Int16Array(xs.reduce((a, x) => a + x.length, 0)); let p = 0; for (const x of xs) { o.set(x, p); p += x.length; } return o; };
const peak = (x, a, b) => { let m = 0; for (let i = Math.round(a * R); i < Math.round(b * R); i++) m = Math.max(m, Math.abs(x[i])); return m; };

test('a voice cut dead before a silence falls away instead; times do not move', () => {
    const pcm = join(tone(1), new Int16Array(R), tone(1));
    const { pcm: y, outs, ins } = softEdges(pcm, R);
    assert.equal(y.length, pcm.length);
    assert.ok(outs >= 2 && ins >= 1);
    assert.ok(peak(y, 0.997, 1.0) < 400, 'the last 3 ms before the pause are almost silent (a 50 ms fall: no click)');
    assert.ok(peak(y, 0.5, 0.7) > 7000, 'the line itself is untouched');
    assert.ok(peak(y, 2.0, 2.003) < 4000, 'the next line rises, not jumps');
    assert.ok(peak(y, 2.1, 2.3) > 7000);
});

test('a line that already dies away is left as it is', () => {
    const fall = Int16Array.from({ length: R / 2 }, (_, i) => Math.round(8000 * Math.exp(-i / 800) * Math.sin(i * 0.2)));
    const pcm = join(tone(1), fall, new Int16Array(R));
    const { pcm: y } = softEdges(pcm, R);
    assert.deepEqual(Array.from(y.subarray(0, R)), Array.from(pcm.subarray(0, R)));
});

test('the tail: silence after the last word, the end faded', () => {
    const pcm = tone(1);
    const { pcm: y } = softEdges(pcm, R, { tail: TAIL });
    assert.equal(y.length, pcm.length + Math.round(R * TAIL));
    assert.ok(peak(y, 0.997, 1.0) < 400);
    assert.ok(peak(y, 0.9, 0.94) > 7000, 'the word is not faded: only its last 50 ms');
    assert.equal(peak(y, 1.0, 1 + TAIL - 0.01), 0);
    assert.ok(silences(pcm, R).length >= 1);
});
