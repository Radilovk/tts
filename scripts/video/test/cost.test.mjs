// The cost count, tested without the network: node --test scripts/video/test/cost.test.mjs
// Every request that may be billed is counted — on either key, with its Google searches, and a
// request cut off after it was sent (Google may bill it; a test run had many cut at 35 s).
import test from 'node:test';
import assert from 'node:assert/strict';
import { costMeter, SEARCH_PRICE } from '../cost.mjs';

// (js/writer.js is the app's: it expects a browser's window and localStorage)
globalThis.window ??= globalThis;
if (!globalThis.localStorage) { const m = new Map(); globalThis.localStorage = { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; }
const { generate, setUsageHook } = await import('../../../js/writer.js');
const sse = (o) => `data: ${JSON.stringify(o)}\n\n`;
// a fake Gemini: streams the given chunks; `hang` keeps the stream open after them
function fakeFetch(chunks, { hang = false } = {}) {
    return async (url, init) => new Response(new ReadableStream({
        start(c) {
            for (const ch of chunks) c.enqueue(new TextEncoder().encode(sse(ch)));
            if (!hang) c.close();
            init.signal?.addEventListener('abort', () => { try { c.error(new DOMException('aborted', 'AbortError')); } catch {} });
        },
    }), { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

test('prices: tokens, searches, voice; the free key apart unless billed', () => {
    const m = costMeter({ freeKey: 'F' });
    m.hook({ model: 'gemini-4-hydrogen', apiKey: 'P', inTokens: 1e6, outTokens: 0 });           // 1.50
    m.hook({ model: 'gemini-4-neon', apiKey: 'P', inTokens: 0, outTokens: 1e5, searches: 10 }); // 1.50 + 0.14
    m.hook({ model: 'gemini-4-hydrogen', apiKey: 'F', inTokens: 1e6, outTokens: 0 });           // 1.50, free key
    m.addVoice(0.1);
    delete process.env.FREE_KEY_BILLED;
    assert.equal(m.total().toFixed(2), (1.5 + 1.5 + 10 * SEARCH_PRICE + 0.1).toFixed(2));
    process.env.FREE_KEY_BILLED = '1';
    assert.equal(m.total().toFixed(2), (4.5 + 10 * SEARCH_PRICE + 0.1).toFixed(2));
    delete process.env.FREE_KEY_BILLED;
});

test('an answered request: its tokens and its searches reach the count', async () => {
    const m = costMeter();
    setUsageHook(m.hook);
    globalThis.fetch = fakeFetch([
        { candidates: [{ content: { parts: [{ text: 'Отговор.' }] }, groundingMetadata: { webSearchQueries: ['a', 'b'] } }] },
        { candidates: [{ content: { parts: [{ text: '' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 200, thoughtsTokenCount: 300 } },
    ]);
    await generate({ apiKey: 'P', model: 'gemini-4-hydrogen', system: 's', prompt: 'p', what: 'тест' });
    const p = m.parts.paid;
    assert.equal(p.calls, 1);
    assert.equal(p.inTokens, 1000);
    assert.equal(p.outTokens, 500);
    assert.equal(p.searches, 2);
});

test('a request cut off after it was sent is counted as unsure, never as free', async () => {
    const m = costMeter();
    setUsageHook(m.hook);
    globalThis.fetch = fakeFetch([{ candidates: [{ content: { parts: [{ text: 'Започнат отговор' }] } }] }], { hang: true });
    const picture = { inline_data: { mime_type: 'image/jpeg', data: 'AAAA' } };
    await assert.rejects(generate({ apiKey: 'P', model: 'gemini-4-hydrogen', system: 's', parts: [{ text: 'кадри' }, picture, picture], what: 'тест', signal: AbortSignal.timeout(300) }));
    const u = m.parts.unsure;
    assert.ok(u.calls >= 1, 'counted');
    assert.ok(u.inTokens >= 2 * 280, 'the pictures sent are in it');
    assert.equal(m.parts.paid.calls, 0);
    assert.ok(m.total() > 0);
});
