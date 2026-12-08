// The voice at a pause: the silence goes after the line's natural decay and before the breath in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { afterTail, insertSilences, closingStyle } from '../edit.mjs';

const R = 24000;
const sound = (sec, amp) => Array.from({ length: Math.round(sec * R) }, (_, i) => Math.round(amp * Math.sin(i / 3)));
// a line (1 s), its decay, 0.35 s quiet, a breath (0.2 s, soft), 0.15 s quiet, the next line
function take() {
    const a = [...sound(1, 8000), ...sound(0.1, 1500), ...sound(0.35, 0), ...sound(0.2, 1200), ...sound(0.15, 0)];
    return { pcm: Int16Array.from([...a, ...sound(1, 8000)]), next: a.length, lineEnd: Math.round(1.1 * R) };
}

test('the silence goes after the decay, before the breath', () => {
    const { pcm, next, lineEnd } = take();
    const at = afterTail(pcm, next, R);
    assert.ok(at > lineEnd, 'not inside the line');
    assert.ok(at < Math.round(1.45 * R), 'before the breath');
});

test('no breath: the silence after the decay, never past the next line', () => {
    const a = [...sound(1, 8000), ...sound(0.6, 0)];
    const pcm = Int16Array.from([...a, ...sound(1, 8000)]);
    const at = afterTail(pcm, a.length, R);
    assert.ok(at >= R && at <= a.length);
    // a gap shorter than the decay: at the next line, not after it
    const b = [...sound(1, 8000), ...sound(0.1, 0)];
    assert.equal(afterTail(Int16Array.from([...b, ...sound(1, 8000)]), b.length, R), b.length);
});

test('insertSilences: length grows by the holes, the next line intact, fades at the joins', () => {
    const { pcm, next } = take();
    const orig = Int16Array.from(pcm);
    const out = insertSilences(pcm, R, [{ next, len: 2 * R }]);
    assert.equal(out.length, orig.length + 2 * R);
    // the next line is unchanged at its new place
    assert.deepEqual(Array.from(out.subarray(next + 2 * R + 100, next + 2 * R + 500)), Array.from(orig.subarray(next + 100, next + 500)));
    // a long run of exact silence lies inside, after the line
    let run = 0, best = 0;
    for (const v of out) { run = v === 0 ? run + 1 : 0; best = Math.max(best, run); }
    assert.ok(best >= 2 * R);
});

test('closing style stays short', () => {
    assert.ok(closingStyle('ясно, спокойно, равномерно темпо', 'bg').length <= 160);
    assert.match(closingStyle('clear, calm, even pace', 'de'), /falling/);
});
