// The words a voice can stress wrongly (js/writer.js HOMOGRAPHS), found without a model:
// node --test scripts/video/test/voice-words.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window ??= globalThis;
if (!globalThis.localStorage) { const m = new Map(); globalThis.localStorage = { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; }
const { homographs, SPOKEN_RULES } = await import('../../../js/writer.js');

test('found as whole words, with the article, in any case; their kin left alone', () => {
    const t = 'Парата се вдига. Това води до болест, а той мисли, че средата е лоша. Пари, водите, сред, мислите.';
    assert.deepEqual(homographs(t), ['парата', 'води', 'мисли', 'средата']);
    assert.deepEqual(homographs('Водата и мислите му.'), []);
});

test('the voice rules name every such word', () => {
    for (const w of ['па̀ра', 'мѝсли', 'во̀ди', 'срѐда']) assert.ok(SPOKEN_RULES.includes(w), w);
});
