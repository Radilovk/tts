// Where each sentence starts, found in the voice (js/align.js): the pictures and the captions stand on these times
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alignSentences } from '../../../js/align.js';

// a voice as findPauses() hears it: [seconds of sound, seconds of silence after it] …
const heard = (list) => { let t = 0.3; const pauses = []; list.forEach(([s, q], i) => { t += s; if (i < list.length - 1) pauses.push({ start: t, end: t + q }); t += q; }); return { pauses, speechStart: 0.3, speechEnd: t - list.at(-1)[1] }; };
const said = ['And to get rid of that one, you have to pay extra.', 'You sit in a soft chair, with a needle in your arm, and something called glutathione, the master antioxidant, drips into your vein.',
    'An antioxidant cleans up the smoke that your cells make while they work.', 'So the more, the better?', 'The drip itself has hardly been tested.',
    'But the idea behind it was tested long ago, on people, with another famous antioxidant, the one that makes carrots orange.'].map((text, i) => ({ text, para: [1, 4].includes(i) }));
// (the pauses of the real voice, 31.12.2026: 1.3 s after "hardly been tested", 0.6 s where the paragraph begins, long ones at commas)
const voice = heard([[1, 0.35], [1.1, 1.4], [1.3, 0.42], [1.2, 0.37], [1.8, 0.38], [1.6, 0.28], [1, 0.62], [3.7, 0.5], [1.1, 0.62], [1.9, 1.29], [2.4, 0.68], [0.6, 0.59], [1.7, 0.52], [1.6, 0]]);

test('a rest at a comma longer than at a full stop does not move the sentences', () => {
    const p = voice.pauses, want = [0, p[1].end, p[6].end, p[7].end, p[8].end, p[9].end], m = alignSentences(said, voice);
    want.forEach((t, i) => i && assert.ok(Math.abs(m[i] - t) < 0.1, `${i}: ${m[i].toFixed(2)}, said at ${t.toFixed(2)}`));
});

test('a passage said twice still shows as one sentence too long when only the characters are given', () => {
    const w = [60, 70, 50, 80, 60, 70, 90, 80, 60, 70], secs = w.map((x) => [x / 15, 0.7]);
    const twice = heard([...secs.slice(0, 4), ...secs.slice(3)]), cps = 690 / twice.speechEnd;
    const over = (list) => { const m = [...alignSentences(list, twice), twice.speechEnd]; return Math.max(...w.map((x, i) => m[i + 1] - m[i] - x / cps)); };
    assert.ok(over(w) > 3, String(over(w)));
});
