import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openingFaults } from '../opening.mjs';

const S = (...t) => t.map((text) => ({ text }));
const title = 'What You Actually Celebrate on December 25';

test('the opening of the Christmas film is caught: a date, nothing of the title, a still photo', () => {
    const f = openingFaults({ title, sentences: S('December, nineteen forty-five.', 'Upper Egypt.', 'A peasant is digging under the cliffs for fertilizer and strikes a clay jar, about a meter tall.', 'Sealed.', 'His first thought is that a genie is trapped inside.'),
        shots: [{ start: 0, end: 8, assets: [{ kind: 'photo' }] }] });
    assert.equal(f.length, 4, f.join('; '));
});
test('a question too long to follow is caught', () => {
    assert.match(openingFaults({ title: 'x', sentences: S(`You ${'word '.repeat(33)}?`) }).join(), /изречение от 14 с/);
});
test("the viewer's own moment passes, in both languages", () => {
    assert.deepEqual(openingFaults({ title, sentences: S('You light the tree tonight.', 'Nobody in the Bible ever did.', 'So whose holiday is it?'), shots: [{ start: 0, end: 4, assets: [{ kind: 'video' }] }] }), []);
    assert.deepEqual(openingFaults({ title: 'Детоксът', sentences: S('Качваш се на кантара.', 'Два килограма по-малко.', 'Но два килограма от какво?') }), []);
});
