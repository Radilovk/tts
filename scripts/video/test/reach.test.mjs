// Reach on YouTube: every language's texts (locales.mjs), the Shorts' texts and subtitles (shorts.mjs),
// and Shorts recognised among the uploads by their length (youtube.mjs). No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { localize, describe, LOCALES, label } from '../locales.mjs';
import { window, chunks, wrap } from '../shorts.mjs';
import { matchShorts } from '../../youtube.mjs';

test('the languages YouTube dubs English into are all there, with their Studio codes', () => {
    for (const c of ['de', 'es-US', 'fr', 'it', 'pt', 'nl', 'pl', 'ru', 'uk', 'id', 'ja', 'ko', 'hi', 'ar', 'iw', 'bn', 'pa', 'ta', 'te', 'ml']) assert.ok(LOCALES.includes(c), c);
    for (const c of LOCALES) for (const k of ['chapters', 'sources', 'ai', 'credits', 'film', 'tags']) assert.ok(label(c)[k], `${c}.${k}`);
});

test('localize: every code answered, chapters and shorts kept in number and order', async () => {
    const generate = async ({ system }) => {
        const codes = [...system.matchAll(/(\b[a-z]{2}(?:-[A-Z]{2})?) = /g)].map((m) => m[1]);
        return { text: JSON.stringify(Object.fromEntries(codes.map((c) => [c, { title: `T-${c}`, hook: `H-${c}`, chapters: ['a'], shorts: [{ title: `S-${c}`, line: 'L' }] }]))) };
    };
    const out = await localize({ title: 'Title', hook: 'Hook', chapters: ['one', 'two'], shorts: [{ title: 's1', line: 'l1' }, { title: 's2', line: 'l2' }] }, { generate, parseJson: JSON.parse, codes: ['de', 'es-US', 'iw'], per: 2 });
    assert.deepEqual(Object.keys(out).sort(), ['de', 'es-US', 'iw']);
    assert.deepEqual(out.de.chapters, ['a', 'two']);           // a missing chapter keeps the original
    assert.equal(out.iw.shorts.length, 2);
    assert.equal(out.iw.shorts[1].title, 's2');
});

test('describe: chapters with their times, sources, the AI note; under 4900 characters', () => {
    const d = describe('de', { title: 'Titel', hook: 'Haken', chapters: ['A', 'B', 'C'], times: ['0:00', '1:00', '2:00'], sources: Array.from({ length: 300 }, (_, i) => `• Studie ${i} https://doi.org/10.1/${i}`).join('\n') });
    assert.match(d, /^Titel\n\nHaken\n\nKapitel:\n0:00 A\n1:00 B\n2:00 C\n\nWissenschaftliche Quellen:\n• Studie 0/);
    assert.ok(d.length <= 4900);
    assert.ok(d.includes(label('de').ai));
});

test('Shorts: subtitles moved to start at 0, long ones in pieces, the hook wrapped', () => {
    const subs = [{ a: 9, z: 12, text: 'before' }, { a: 10, z: 16, text: 'one two three four five six seven eight nine ten' }, { a: 16, z: 18, text: 'end' }];
    const w = window(subs, 10, 18, true);
    assert.match(w, /^1\n00:00:00,000 --> /);
    assert.equal(w.split('\n\n').length, 4);                     // the tail of "before", 10 words → 7 + 3, "end"
    assert.equal(chunks(subs[1]).length, 2);
    assert.ok(wrap('a very long hook line that must wrap somewhere', 20).includes('\n'));
});

test('Shorts are found among the uploads by their length, the film never taken', () => {
    const uploads = [{ id: 'F', seconds: 805 }, { id: 'A', seconds: 55 }, { id: 'B', seconds: 57 }, { id: 'C', seconds: 58 }, { id: 'X', seconds: 30 }];
    const m = matchShorts([{ dir: 's1', duration: 56.28 }, { dir: 's2', duration: 54.92 }, { dir: 's3', duration: 57.4 }, { dir: 's4', duration: 120 }], uploads, 'F');
    assert.deepEqual(m, [{ folder: 's1', id: 'B' }, { folder: 's2', id: 'A' }, { folder: 's3', id: 'C' }]);
});
