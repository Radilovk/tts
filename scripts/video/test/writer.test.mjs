// The writer (V14): the facts and the idea in free words, the story in one call, one review.
import { test } from 'node:test';
import assert from 'node:assert/strict';
globalThis.window ??= globalThis;
const { writeNarration } = await import('../../../js/writer.js');

const LINE = 'Това е изречение от разказа за чая. ', WRONG = 'Чаят лекува всичко още от първата чаша.';
const plan = { title: 'Т', story: 'защо чаят уж чисти', facts: [{ fact: 'четиринадесет души за три дни', source: 'проучване' }], parts: [{ name: 'Едно', about: 'а', chars: 9000 }, { name: 'Две', about: 'б', chars: 9000 }] };
async function run(opt, { failSearch = false, review = { edits: [{ old: WRONG, new: 'Чаят е вода и листа.', why: 'невярно' }] } } = {}) {
    const seen = [], real = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
        if (!init?.body) return new Response(JSON.stringify({ models: ['gemini-4-neon', 'gemini-4-hydrogen', 'gemini-3.8-flash'].map((n) => ({ name: `models/${n}`, supportedGenerationMethods: ['generateContent'] })) }));
        const b = JSON.parse(init.body), system = b.systemInstruction.parts[0].text, prompt = b.contents[0].parts[0].text;
        const kind = prompt.includes('без да го пишеш') ? 'prepare' : system.includes('първият слушател') ? 'review' : system.includes('се съкрати') ? 'trim' : prompt.includes('Разкажи го в тази дължина') ? 'shorter' : 'write';
        seen.push({ kind, system, prompt, body: b });
        if (failSearch && b.tools) return new Response(JSON.stringify({ error: { code: 400, message: 'search is not supported' } }), { status: 400 });
        const text = kind === 'prepare' ? JSON.stringify(plan) : kind === 'review' ? JSON.stringify(review) : kind === 'trim' ? '{"edits":[]}' : kind === 'shorter' ? LINE.repeat(60) : LINE.repeat(80) + WRONG;
        return new Response(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }], usageMetadata: {} })}\n\n`, { headers: { 'content-type': 'text/event-stream' } });
    };
    try { return { r: await writeNarration({ apiKey: 'k', mode: 'topic', input: 'чай', ...opt }), seen }; } finally { globalThis.fetch = real; }
}

test('a film: three calls — prepare, write, review — and the facts reach both the writing and the review', async () => {
    const { r, seen } = await run({ minChars: 3000 });
    assert.deepEqual(seen.map((s) => s.kind), ['prepare', 'write', 'review']);
    for (const s of seen.slice(1)) assert.ok(s.prompt.includes('четиринадесет души за три дни (проучване)'), s.kind);
    assert.ok(seen[1].prompt.includes('защо чаят уж чисти') && seen[1].prompt.includes('около 3000 знака'));
    assert.ok(!seen[0].prompt.includes('"parts"'));
    assert.ok(seen[0].body.tools && seen[2].body.tools);                       // facts are searched for, and checked
    assert.ok(seen[2].prompt.includes('защо чаят уж чисти') && seen[2].system.includes('КОЕ ПЕЧЕЛИ'));   // the review knows the idea and the brief
    assert.ok(r.text.endsWith('Чаят е вода и листа.') && !r.text.includes(WRONG));
    assert.equal(r.plan.review[0].why, 'невярно');                             // what was changed stays with the plan
    // what the model is told, without the material: it had grown to 16 000 characters
    // (V27: a dozen principles of the detox film came in, the lines said twice went out)
    assert.ok(seen[1].system.length < 8600, String(seen[1].system.length));
});

test('no request carries a temperature; the writer thinks at the model\'s own level', async () => {
    const { seen } = await run({ minChars: 3000 });
    for (const s of seen) assert.ok(!('temperature' in s.body.generationConfig) && !('topP' in s.body.generationConfig));
    assert.equal(seen[1].body.generationConfig.thinkingConfig.thinkingLevel, 'high');
});

test('a key without search, a review that finds nothing: the film is still written', async () => {
    const { r } = await run({ minChars: 3000 }, { failSearch: true, review: {} });
    assert.ok(r.text.includes(WRONG));
    assert.deepEqual(r.plan.review, []);
});

test('the app listening while it is written: parts in order, nothing replaced afterwards', async () => {
    const got = [];
    const { seen } = await run({ minChars: 3000, expand: false, onPart: (i, t, n) => got.push([i, n]) });
    assert.deepEqual(got, [[0, 2], [1, 2]]);
    assert.deepEqual(seen.map((s) => s.kind), ['prepare', 'write', 'write']);
    assert.match(seen[2].prompt, /само част 2, „Две“/);
});

test('far too long: told again in the length of the film, before the review', async () => {
    const { r, seen } = await run({ minChars: 2100 });                         // the fake story is about 2 900 characters
    assert.deepEqual(seen.map((s) => s.kind), ['prepare', 'write', 'shorter', 'review']);
    assert.ok(seen[2].prompt.includes('ЗАМИСЪЛЪТ') && seen[2].system === seen[1].system);
    assert.ok(r.text.length < 2200, String(r.text.length));
});
