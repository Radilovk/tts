// A Short of its own (make-video.mjs --format short): the script writer's answer and the cut of a given
// text. No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeShort, cutShort, SHORT_MAX } from '../short-script.mjs';

const para = (n) => 'а'.repeat(n);

test('a given text keeps whole paragraphs up to about a minute, at least the first one', () => {
    assert.deepEqual(cutShort([para(400), para(400), para(400)]).length, 2);
    assert.equal(cutShort([para(2000), para(100)]).length, 1);
    assert.equal(cutShort([para(300), para(300)], SHORT_MAX).length, 2);
});

test('the writer returns the title and the paragraphs; an empty answer is an error, not a silent Short', async () => {
    const generate = async () => ({ text: JSON.stringify({ title: 'Две къса, пет минути', text: `${para(300)}\n\n\n\n${para(300)}` }) });
    const r = await writeShort({ topic: 'IQOS', generate, parseJson: JSON.parse, apiKey: 'x' });
    assert.equal(r.title, 'Две къса, пет минути');
    assert.equal(r.text.split('\n\n').length, 2);
    await assert.rejects(writeShort({ topic: 'IQOS', generate: async () => ({ text: '{"title":"x","text":""}' }), parseJson: JSON.parse, apiKey: 'x' }));
});
