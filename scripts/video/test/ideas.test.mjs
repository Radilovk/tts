// The thinking before the search (ideas.mjs) and the search made from it (evidence.mjs) — with a fake network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { IDEAS_SYSTEM, cleanIdeas, findIdeas, ideasMaterial, ideasList } from '../ideas.mjs';
import { findEvidence } from '../evidence.mjs';

const LONG = 'Whole apples left the stomach far more slowly than the same apples as puree. '.repeat(5);
const answer = { law: 'Законът', today: ['Вярва се'], ideas: [
    { belief: 'а', idea: 'Слабата', strength: 3, searches: [{ field: 'other', words: 'nothing here' }] },
    { belief: 'б', idea: 'Силната', how: 'как', strength: 9, searches: [{ field: 'bio', words: 'apple puree gastric emptying' }] },
    { idea: '' }, { idea: 'Махната от собственика', strength: 10, keep: false }], dropped: [{ idea: 'Плоската', why: 'знае се' }] };

test('the way of thinking belongs to no subject, and the model judges its own ideas', () => {
    assert.ok(!/detox|juice|liver|vitamin|glutathione|traffic|sleep/i.test(IDEAS_SYSTEM));
    for (const w of ['BEFORE anything is searched', 'Why did it come to be', 'The reverse', 'The wrong axis', 'stern editor', 'I knew that', 'take it literally', '"law"']) assert.ok(IDEAS_SYSTEM.includes(w), w);
});

test('the strongest first; the empty and the ones the owner dropped are gone', () => {
    const c = cleanIdeas(answer);
    assert.deepEqual(c.ideas.map((x) => x.idea), ['Силната', 'Слабата']);
    assert.equal(cleanIdeas({ ideas: [] }), null);
});

test('three beliefs fall in one film, a fourth is its final turn; the rest are spares, whatever the model marked', () => {
    const many = (n, pillars) => cleanIdeas({ law: 'з', ideas: Array.from({ length: n }, (_, i) => ({ idea: `и${i}`, strength: 9 - i, pillar: i >= n - pillars })) });
    assert.deepEqual(many(8, 0).ideas.filter((x) => x.pillar).map((x) => x.idea), ['и0', 'и1', 'и2']);
    assert.equal(many(8, 7).ideas.filter((x) => x.pillar).length, 4);
    // (a pillar comes before a stronger spare, and the writer reads which is which)
    const c = many(5, 3);
    assert.deepEqual(c.ideas.map((x) => x.idea), ['и2', 'и3', 'и4', 'и0', 'и1']);
    const m = ideasMaterial(c, []);
    assert.equal((m.match(/КОЛОНА \(/g) || []).length, 3);
    assert.ok(m.includes('резерва (сила 9)'));
});

test('no answer from the model: null, and the searches are made from the topic as before', async () => {
    const logs = [];
    assert.equal(await findIdeas('т', { generate: async () => ({ text: 'не е JSON' }), log: (m) => logs.push(m) }), null);
    assert.ok(logs[0].includes('направо по темата'));
});

test('every idea is looked up by itself, without limits of years and kinds; one without support is marked', async () => {
    const ideas = await findIdeas('т', { generate: async () => ({ text: `\`\`\`json\n${JSON.stringify(answer)}\n\`\`\`` }) });
    const real = globalThis.fetch, asked = [];
    globalThis.fetch = async (u) => {
        const url = new URL(String(u)); asked.push(url);
        // the four words together find nothing, three of them do
        if (url.host === 'eutils.ncbi.nlm.nih.gov') return new Response(JSON.stringify({ esearchresult: { idlist: url.searchParams.get('term').includes('emptying') ? [] : ['2', '1'] } }), { status: 200 });
        const work = (pmid, title, year) => ({ pmid, doi: `10.1/${pmid}`, title, pubYear: year, citedByCount: 300, abstractText: LONG, authorString: 'Haber GB' });
        return new Response(JSON.stringify({ resultList: { result: url.host === 'www.ebi.ac.uk' ? [work('1', 'Newer', 2020), work('2', 'Apples', 1977)] : [] }, results: [] }), { status: 200 });
    };
    let ev;
    try { ev = await findEvidence('т', { generate: async () => { throw new Error('не трябва да се вика'); }, ideas }); } finally { globalThis.fetch = real; }
    assert.ok(asked.every((u) => !/PUB_YEAR|PUB_TYPE/.test(u.searchParams.get('query') || '')));
    assert.deepEqual(ev.support, [[1, 2], []]);
    assert.equal(ev.studies[0].title, 'Apples');          // PubMed's own order
    const m = ideasMaterial(ideas, ev.support);
    assert.ok(m.includes('Законът') && m.includes('Източници: [1] [2]') && m.includes('или отпада'));
    const list = ideasList('т', ideas, ev.support, ev.sources);
    assert.ok(list.includes('Apples') && list.includes('https://doi.org/10.1/2') && list.includes('Плоската'));
});
