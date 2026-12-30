// The voice at a pause: the silence goes after the line's natural decay and before the breath in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { unclick } from '../soften.mjs';
import { afterTail, insertSilences, closingStyle, cutWords } from '../edit.mjs';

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

test('a pause never splits a word: short words with small gaps before the pause ("gets all three… wrong")', () => {
    const sound = (sec, amp) => Array.from({ length: Math.round(sec * R) }, (_, i) => Math.round(amp * Math.sin(i / 20)));   // (a voice's pitch, 190 Hz)
    // a line, 0.2 s quiet, a word, 0.35 s quiet, the last short word, its decay, 0.4 s quiet, the next line
    const parts = [sound(1, 9000), sound(0.2, 0), sound(0.3, 9000), sound(0.35, 0), sound(0.25, 5000), sound(0.08, 900), sound(0.4, 0)];
    for (const breath of [false, true]) {
        const a = [...parts, ...(breath ? [...Array.from({ length: 0.15 * R }, (_, i) => (i % 2 ? 900 : -900)), ...sound(0.15, 0)] : [])].flat();
        const pcm = Int16Array.from([...a, ...sound(1, 9000)]);
        assert.deepEqual(cutWords(Int16Array.from(pcm).subarray(0, a.length - 1).map((v, i) => (i > 1.4 * R && i < 1.9 * R ? 0 : v)), R).length > 0, true, 'a cut word is seen');
        const out = insertSilences(pcm, R, [{ next: a.length, len: 2 * R }]);
        let run = 0, from = 0;
        for (let i = 0; i < out.length; i++) { if (Math.abs(out[i]) <= 1) run++; else { if (run > 2 * R) from = i - run; run = 0; } }
        assert.ok(from / R > 2.1 && from / R < 2.6, `the silence after the last word: ${from / R}`);
    }
});

test('the pause is not put into the sound that follows a short gap', () => {
    // 0.15 s after the line's last loud sound another begins, too quiet and hissing to be a word: the silence goes before it
    const a = [...sound(1, 9000), ...sound(0.15, 0), ...Array.from({ length: 0.3 * R }, (_, i) => (i % 2 ? 2500 : -2500)), ...sound(0.2, 0)];
    const at = afterTail(Int16Array.from([...a, ...sound(1, 9000)]), a.length, R);
    assert.ok(at >= R && at <= 1.15 * R, String(at / R));
});

test('a mouth click alone in a pause is quieted; a word, and the "t" that ends it, are not', () => {
    const word = sound(0.4, 9000), tick = [6000, -8000, 5000, -2000, ...sound(0.001, 1500)], t = Array.from({ length: 0.02 * R }, (_, i) => (i % 2 ? 3000 : -3000));
    const pcm = Int16Array.from([...word, ...sound(0.06, 0), ...t, ...sound(0.4, 0), ...tick, ...sound(0.2, 0), ...word]), was = Int16Array.from(pcm);
    const at = unclick(pcm, R);
    assert.equal(at.length, 1); assert.ok(Math.abs(at[0] - 0.88) < 0.01, String(at));
    assert.ok(Math.max(...pcm.subarray(0.85 * R, 1.05 * R).map(Math.abs)) < 60);
    assert.deepEqual(pcm.subarray(0, 0.85 * R), was.subarray(0, 0.85 * R)); assert.deepEqual(pcm.subarray(-0.41 * R), was.subarray(-0.41 * R));
});
