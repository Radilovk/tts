// The chain of turns (V12): one map of where the viewer's belief moves, read by the pictures, the package
// and the thumbnail; the writer's plan carries the same unit through every pass.
import { test } from 'node:test';
import assert from 'node:assert/strict';
globalThis.window ??= globalThis;
const { cleanTurns, mapTurns, turnsFor, holdsFor, rhythm } = await import('../turns.mjs');

const raw = { main: 1, turns: [
    { belief: 40, question: 45, answer: 50, was: 'the tea cleans', secret: 'liver', now: 'the liver does', size: 5 },
    { belief: 0, question: 2, answer: 70, was: 'juice is safe', secret: 'sugar turned to fat', now: 'fat', size: 9 },
    { belief: 9, question: 3, answer: 6, was: 'w', secret: '', now: 'n', size: 99 },
    { belief: 1, answer: 400 }, { answer: 'x' }, null] };

test('the map: in order, inside the film, belief ≤ question ≤ answer', () => {
    const t = cleanTurns(raw, 100);
    assert.deepEqual(t.map((x) => x.answer), [6, 50, 70]);
    assert.deepEqual([t[0].belief, t[0].question, t[0].size], [3, 3, 10]);
    assert.equal(t[2].main, true);
    assert.deepEqual(cleanTurns(null, 10), []);
});

test('a secret of a later chunk is known to the director now, and held until its own sentence', () => {
    const t = cleanTurns(raw, 100);
    assert.match(turnsFor(t, 0, 29), /until 70: sugar turned to fat/);      // told two chunks later
    assert.ok(!turnsFor(t, 0, 29).includes('liver'));                        // not set up yet
    assert.equal(turnsFor(t, 71, 99), '');
    const sc = holdsFor([{ from: 41, to: 43, hold: null }, { from: 50, to: 51, hold: 'a scale' }, { from: 70, to: 72, hold: null }], t);
    assert.equal(sc[0].hold, 'liver; sugar turned to fat');
    assert.ok(!sc[0].reveal);
    assert.equal(sc[1].hold, 'a scale; sugar turned to fat');
    assert.equal(sc[1].reveal, true);
    assert.ok(!sc[1].big);
    assert.deepEqual([sc[2].hold, sc[2].reveal, sc[2].big, sc[2].main], [null, true, true, true]);
});

test('no map (an error, an old recording): the film goes on', async () => {
    const sentences = Array.from({ length: 10 }, (_, i) => ({ text: `s${i}`, start: i * 20 }));
    assert.deepEqual(await mapTurns({ sentences, ask: async () => { throw new Error('x'); } }), []);
    assert.equal(turnsFor([], 0, 9), '');
    assert.deepEqual(holdsFor([{ from: 0, to: 1, hold: 'water' }], []), [{ from: 0, to: 1, hold: 'water' }]);
});

test('an empty stretch is where 90 seconds pass with no turn', () => {
    const sentences = Array.from({ length: 30 }, (_, i) => ({ start: i * 10 }));
    const r = rhythm([{ answer: 5 }, { answer: 20 }], sentences, 280);
    assert.deepEqual(r.gaps, [{ from: 50, to: 200 }]);
    assert.equal(r.count, 2);
});

test('the package and the thumbnail open the question and never show its answer', async () => {
    const { makePackage } = await import('../package.mjs');
    const { bestShot } = await import('../thumbnail.mjs');
    let asked = null;
    const generate = async (o) => { asked = o; return { text: '{}' }; };
    const sentences = Array.from({ length: 80 }, (_, i) => ({ text: `s${i}`, start: i * 5 }));
    await makePackage({ sentences, total: 400, title: 't', turns: cleanTurns(raw, 80), generate, parseJson: JSON.parse });
    assert.match(asked.prompt, /0–2–70 \[9, the biggest question\] believes: juice is safe/);
    assert.match(asked.system, /OPENS the film's questions and never answers them/);
    const shot = (start, score, main) => ({ start, end: start + 5, main, assets: [{ kind: 'video', score, page: 'x' }] });
    assert.equal(bestShot({ total: 100, title: 't', shots: [shot(20, 7), shot(50, 10, true)] }).start, 20);
});

test('the writer: the plan is a chain of turns, it reaches the text, the bridges and the cut', async () => {
    const plan = { title: 'Т', mystery: 'защо чаят уж чисти', turns: [{ id: 'T1', role: 'заподозрян', clue: 'следа за захарта', belief: 'чаят чисти', question: 'какво чисти', proof: 'A2', truth: 'черният дроб работи сам', why: 'той е цех', opens: 'а какво го уморява', kind: 'грешна', strength: 8 }],
        anchors: [{ id: 'A1', case: 'първа котва', test: 'премериха преди и след' }, { id: 'A2', case: 'втора котва' }],
        sections: [{ name: 'Начало', beats: 'б', turns: [], anchors: ['A1'], chars: 1500 }, { name: 'Етап', beats: 'б', turns: ['T1'], anchors: ['A2'], chars: 1500 }] };
    const seen = [];
    const text = 'Това е изречение от разказа за чая. '.repeat(120);
    const reply = (b) => {
        const all = JSON.stringify(b); seen.push(all);
        if (all.includes('Направи план за разказа')) return JSON.stringify(plan);
        return /"edits"|\\"edits\\"/.test(all) ? '{"edits":[]}' : /gaps/.test(all) ? '{"gaps":[]}' : text;
    };
    const real = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
        const u = String(url);
        if (!init?.body) return new Response(JSON.stringify({ models: ['gemini-4-neon', 'gemini-4-hydrogen', 'gemini-3.8-flash'].map((n) => ({ name: `models/${n}`, supportedGenerationMethods: ['generateContent'] })) }));
        const j = { candidates: [{ content: { parts: [{ text: reply(JSON.parse(init.body)) }] }, finishReason: 'STOP' }], usageMetadata: {} };
        return /stream/.test(u) ? new Response(`data: ${JSON.stringify(j)}\n\n`, { headers: { 'content-type': 'text/event-stream' } }) : new Response(JSON.stringify(j));
    };
    try {
        const { writeNarration } = await import('../../../js/writer.js');
        const r = await writeNarration({ apiKey: 'k', mode: 'topic', input: 'чай', minChars: 3000, search: false });
        assert.equal(r.plan.sections.length, 2);                                  // the plan is kept whole
        const chain = seen.filter((x) => x.includes('вярва: чаят чисти'));
        const write = seen.find((x) => x.includes('Напиши ЦЕЛИЯ разказ'));
        for (const k of ['ЗАГАДКАТА: защо чаят', 'улика: следа за захарта', 'проверка: премериха']) assert.ok(write.includes(k), k);
        assert.ok(chain.length >= 3, `write, bridges, cut: ${chain.length}`);
        const sharpenAsk = seen.find((x) => x.includes('КОТВИ (единствените факти'));
        assert.ok(sharpenAsk.includes('първа котва') && sharpenAsk.includes('втора котва'));     // every anchor, not only the opening's
    } finally { globalThis.fetch = real; }
});
