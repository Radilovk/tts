// The length of a film known before anything is paid (pace.mjs), and the voice checked before the pictures (teaser.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { estimate, tooLong } from '../pace.mjs';
import { voiceFaults } from '../teaser.mjs';

test('the estimate of a real film: 13,355 characters, 217 sentences, 7.2 s of pauses spoke 899.5 s', () => {
    const list = Array.from({ length: 217 }, (_, i) => ({ text: 'a'.repeat(i < 118 ? 61 : 62.2), pause: i === 5 ? 7.2 : 0 }));
    const n = list.reduce((a, s) => a + s.text.length, 0);
    const t = estimate(list) + (13355 - n) / 16.4;
    assert.ok(Math.abs(t - 899.5) < 5, String(t));
    assert.match(tooLong(912), /таванът е 15:00/);
    assert.equal(tooLong(890), null);
    assert.equal(tooLong(5000, 0), null);
});

const R = 24000;
const sound = (list) => {          // [[from, to, Hz]] on silence
    const pcm = new Int16Array(R * 12);
    for (let i = 0; i < pcm.length; i++) pcm[i] = (i * 7919) % 41 - 20;        // (a room's own noise)
    for (const [a, b, hz] of list) for (let i = a * R; i < b * R; i++) pcm[i] = hz ? 9000 * Math.sin(2 * Math.PI * hz * i / R) : 0;
    return Buffer.from(pcm.buffer);
};
const said = [{ text: 'Hm.', start: 0 }, { text: 'Your detox gets all three… wrong.', start: 0.2, pause: 2, pauseStyle: 'accent' }, { text: 'You drink the juice.', start: 7 }];

test('a word left behind the inserted silence, and a "…" without its pause, are found before the pictures are paid', () => {
    assert.match(voiceFaults(sound([[0.3, 3, 200], [3, 5, 0], [5.7, 6, 200], [7, 9, 200]]), R, said).join(), /останала дума/);
    assert.deepEqual(voiceFaults(sound([[0.3, 3, 200], [3.6, 4, 200], [4.4, 6.4, 0], [7, 9, 200]]), R, said), []);
    assert.match(voiceFaults(sound([[0.3, 4, 200], [4.4, 6.4, 0], [7, 9, 200]]), R, said).join(), /ударът ще се изгуби/);
});
