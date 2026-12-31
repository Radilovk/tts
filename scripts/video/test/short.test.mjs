// A Short of its own (make-video.mjs --format short): the script writer's answer and the cut of a given
// text. No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeShort, cutShort, SHORT_MAX } from '../short-script.mjs';
import { window, opensOnDrawing } from '../shorts.mjs';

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

test('a Short cut from a film: its shots from the window, moved to 0, the last one running on SHORT_END', async () => {
    const { cutPlan } = await import('../short-cut.mjs');
    const { SHORT_END } = await import('../short-script.mjs');
    const shots = [0, 4, 9, 15, 20].map((start) => ({ start, frames: 100, assets: [{ kind: 'video', url: 'https://cdn.pixabay.com/video/x/1_small.mp4' }] }));
    const { a, z, plan } = cutPlan({ shots, total: 30, sentences: [{ start: 4 }, { start: 9 }, { start: 21 }] }, 4, 14);
    assert.equal(a, 4); assert.equal(z, 14);
    assert.deepEqual(plan.shots.map((s) => s.start), [0, 5]);
    assert.equal(plan.shots.at(-1).frames, Math.round((14 - 4 + SHORT_END) * 25) - Math.round(5 * 25));
    assert.ok(plan.shots.at(-1).endFade > 0);
    assert.equal(plan.format, 'short');
    assert.equal(plan.sentences.length, 2);
    assert.match(plan.shots[0].assets[0].url, /_large\.mp4$/);
});

test('an upright Short reads its words in threes; its voice line fits the style limit', async () => {
    const { chunks } = await import('../shorts.mjs');
    const c = chunks({ a: 0, z: 4, text: 'едно две три четири пет шест седем' }, 3);
    assert.deepEqual(c.map((x) => x.text), ['едно две три', 'четири пет шест седем']);
    assert.ok(Math.abs(c.at(-1).z - 4) < 1e-9);
    const { SHORT_VOICE, SHORT_RULES_CUT } = await import('../short-script.mjs');
    for (const l of Object.values(SHORT_VOICE)) assert.ok(l.length <= 110);
    assert.ok(SHORT_RULES_CUT.maxClip < 5 && SHORT_RULES_CUT.maxPhoto <= 3);
});

test('a Short shows no subtitle of a sentence it does not say', () => {
    const subs = [{ a: 0, z: 4, text: 'Before.' }, { a: 4, z: 8, text: 'Said.' }, { a: 8, z: 10.5, text: 'The next one.' }];
    const srt = window(subs, 3.8, 8.5);
    assert.match(srt, /Said\./);
    assert.doesNotMatch(srt, /Before|next/);
});

test('a Short that opens on a drawing is named', () => {
    const shots = [{ start: 0, assets: [{ kind: 'photo' }] }, { start: 5, assets: [{ kind: 'diagram' }] }];
    assert.equal(opensOnDrawing(shots, 5), true);
    assert.equal(opensOnDrawing(shots, 2), false);
});
