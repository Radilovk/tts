// A script written by hand in two languages: the pair lines up, and the model's Bulgarian keeps the paragraphs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { polish, paragraphs } from '../polish.mjs';
import { parsePauses } from '../edit.mjs';

const EN = 'One.\n\nTwo.\n\n…!\n\nThree.';
const answer = (paras) => async () => ({ text: JSON.stringify({ title: 'Т', paragraphs: paras }) });

test('the same paragraphs come back, the pauses stay in their places', async () => {
    const r = await polish(EN, { ask: answer(['Едно.', 'Две.', 'Три.']) });
    assert.equal(r.text, 'Едно.\n\nДве.\n\n…!\n\nТри.');
});

test('a paragraph lost or merged: the text is refused', async () => {
    await assert.rejects(polish(EN, { ask: answer(['Едно.', 'Две и три.']) }), /2 абзаца вместо 3/);
});

const dir = new URL('../../../video/scripts/', import.meta.url);
for (const f of readdirSync(dir).filter((x) => x.endsWith('.json'))) {
    const j = JSON.parse(readFileSync(new URL(f, dir), 'utf8'));
    if (!j.text_en || !j.text) continue; // (no Bulgarian yet: nothing to compare, and video.yml refuses the request)
    test(`${f}: the two languages line up, no pause is cut`, () => {
        const [bg, en] = [j.text, j.text_en].map((x) => readFileSync(new URL(x, dir), 'utf8'));
        const [a, b] = [parsePauses(bg), parsePauses(en)];
        assert.equal(a.paras.length, b.paras.length);
        assert.deepEqual([...a.pauseAfter], [...b.pauseAfter]);
        assert.deepEqual([...a.accentAfter], [...b.accentAfter]);
        assert.equal(a.pauseAfter.size, paragraphs(bg).filter((p) => /^…!?$/.test(p)).length);
        assert.ok(j.title && j.title_en && j.title_en.length <= 100);
    });
}
