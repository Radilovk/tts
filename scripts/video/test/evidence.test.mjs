// The sources before the script, for any subject (evidence.mjs) — with a fake network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { findEvidence, usedSources } from '../evidence.mjs';
globalThis.window ??= globalThis;
globalThis.localStorage ??= { getItem: () => null, setItem: () => {} };
const { cleanNarration } = await import('../../../js/writer.js');

const inverted = (t) => { const o = {}; t.split(' ').forEach((w, i) => (o[w] ||= []).push(i)); return o; };
const LONG = 'Learned people of the period knew that the earth is a sphere and '.repeat(5).trim();
const work = (n, cited, type = 'article') => ({ id: `https://openalex.org/W${n}`, doi: `https://doi.org/10.1/${n}`, title: `Work ${n}`, publication_year: 1991, cited_by_count: cited, type,
    primary_location: { source: { display_name: 'Isis' } }, authorships: [{ author: { display_name: 'A. Author' } }], abstract_inverted_index: inverted(LONG) });
const ok = (j) => new Response(JSON.stringify(j), { status: 200 });

async function run(plan, answer) {
    const real = globalThis.fetch, asked = [], logs = [];
    globalThis.fetch = async (u) => { const url = new URL(String(u)); asked.push(url); return answer(url); };
    try { return { r: await findEvidence('тема', { generate: async () => ({ text: JSON.stringify(plan) }), log: (m) => logs.push(m) }), asked, logs: logs.join('\n') }; } finally { globalThis.fetch = real; }
}
const wiki = { query: { pages: [{ title: 'Myth of the flat Earth', fullurl: 'https://en.wikipedia.org/wiki/Myth_of_the_flat_Earth', extract: LONG }, { title: 'Nothing', missing: true }] } };

test('history: works of all fields and the encyclopedia reach the material and the sources', async () => {
    const { r } = await run({ searches: [{ field: 'other', words: 'flat earth, medieval' }], encyclopedia: ['Myth of the flat Earth', 'Nothing'] },
        (u) => (u.host === 'api.openalex.org' ? ok({ results: [work(1, 0), work(2, 40, 'book'), work(3, 9), work(4, 5)] }) : ok(wiki)));
    assert.equal(r.biomedical, false);
    assert.deepEqual(r.studies.map((x) => x.title).sort(), ['Work 2', 'Work 3', 'Work 4']);            // the uncited one gave way
    assert.ok(r.material.includes('Learned people of the period') && r.material.includes('само за ориентир'));
    assert.ok(r.sources.some((s) => s.url === 'https://doi.org/10.1/2' && s.note === 'Book'));
    assert.ok(r.sources.some((s) => s.note === 'Encyclopedia'));
});

test('few works: the uncited stay, and too many words are searched again with two', async () => {
    const { r, asked } = await run({ searches: [{ field: 'other', words: 'quicksand density human body' }] },
        (u) => ok({ results: u.searchParams.get('filter').includes('human') ? [] : [work(1, 0)] }));
    assert.equal(asked.length, 2);
    assert.equal(r.studies.length, 1);
});

test('OpenAlex refuses: Crossref in its place, only works that hold every word', async () => {
    const item = (t) => ({ DOI: `10.2/${t}`, title: [t], abstract: `<jats:p>${LONG}</jats:p>`, type: 'book', issued: { 'date-parts': [[1999]] }, 'is-referenced-by-count': 4 });
    const { r, logs } = await run({ searches: [{ field: 'other', words: 'medieval bathing' }] },
        (u) => (u.host === 'api.openalex.org' ? new Response('', { status: 429 }) : ok({ message: { items: [item('Medieval bathing'), item('Bathing beauties')] } })));
    assert.deepEqual(r.studies.map((x) => x.title), ['Medieval bathing']);
    assert.ok(logs.includes('429'));
});

test('PubMed refuses: the medical search goes on in all fields', async () => {
    const { r } = await run({ searches: [{ field: 'bio', main: ['readiness potential'] }] },
        (u) => (u.host === 'api.openalex.org' ? ok({ results: [work(1, 5)] }) : new Response('', { status: 503 })));
    assert.equal(r.biomedical, true);
    assert.equal(r.studies.length, 1);
});

test('nothing found: null, and the script is written without it', async () => {
    const { r } = await run({ searches: [{ field: 'other', words: 'nothing here' }] }, () => ok({ results: [] }));
    assert.equal(r, null);
});

test('the description lists only the sources the facts stand on, and no number is read aloud', () => {
    const all = [1, 2, 3, 4, 5].map((n) => ({ n, title: `T${n}`, url: '' })).concat({ title: 'trial', url: '' });
    assert.deepEqual(usedSources(all, [{ fact: 'a', source: 'Hannam [1, 3]' }, { fact: 'b [5]' }]).map((s) => s.title), ['T1', 'T3', 'T5', 'trial']);
    assert.equal(usedSources(all, [{ fact: 'a', source: '[1]' }]).length, 6);       // the writer gave no numbers: all of them
    assert.ok(usedSources(all).every((s) => !('n' in s)));
    assert.equal(cleanNarration('Земята е кълбо [3]. Знаели са го.'), 'Земята е кълбо. Знаели са го.');
});
