// The backups for a named person or thing, tested offline: node --test scripts/video/test/sources.test.mjs
// Public Wikimedia answers for Andrew Carnegie are recorded in fixtures/entity (no keys); the failures
// a real check met are simulated on top of them. In every case the film must still get his pictures,
// and the run must say which backup it used — never a silent "no picture".
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

process.env.REPLAY = 'replay';
process.env.REPLAY_DIR = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'entity');
await import('./replay.mjs');
const recorded = globalThis.fetch;
// what each case breaks: a host → 'down' (no answer) or 'busy' (Wikimedia's "too busy" in a 200)
let broken = {};
globalThis.fetch = async (u, init) => {
    const url = typeof u === 'string' ? u : u.url, host = new URL(url).host;
    for (const [re, how] of Object.entries(broken)) {
        if (!new RegExp(re).test(url)) continue;
        if (how === 'down') throw new Error(`${host} не отговаря`);
        if (how === 'busy') return new Response(JSON.stringify({ error: { code: 'cirrussearch-too-busy-error', info: 'Search is currently too busy.' } }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return recorded(u, init);
};
const S = await import('../sources.mjs');
let n = 0;
// (each case its own hint: the lookup is remembered per name and hint within a run)
const lookup = () => S.entityMedia('Andrew Carnegie', `Scottish-American industrialist ${n++}`, () => {}, 'person');
const reset = () => { S.entityErrors.clear(); S.entityFallbacks.clear(); };

test('normal: Wikidata finds him and his portraits', async () => {
    broken = {}; reset();
    const e = await lookup();
    assert.equal(e.id, 'Q484265');
    assert.ok(e.items.length >= 10);
    assert.equal(S.entityFallbacks.size + S.entityErrors.size, 0);
});

test('Wikidata search "too busy" (what a check met): Wikipedia names the item, same pictures', async () => {
    broken = { 'wbsearchentities': 'busy' }; reset();
    const e = await lookup();
    assert.equal(e.id, 'Q484265');
    assert.ok(e.items.length >= 10);
});

test('Wikidata down entirely: Commons by his name, and the run says so', async () => {
    broken = { 'wikidata\\.org': 'down' }; reset();
    const e = await lookup();
    assert.equal(e.via, 'commons');
    assert.ok(e.items.length >= 5 && e.items.every((c) => /carnegie/i.test(c.title)));
    assert.ok(S.entityFallbacks.has('Andrew Carnegie'));
});

test('everything down: what an earlier run found; and if nothing ever: a reported error, not silence', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'store-')), 'entities.json');
    S.loadEntityStore(file);
    broken = {}; reset();
    await lookup();                          // a good run fills the store
    S.saveEntityStore();
    assert.equal(S.loadEntityStore(file), 1);
    broken = { 'wikidata\\.org|wikipedia\\.org|wikimedia\\.org': 'down' }; reset();
    const e = await lookup();
    assert.ok(e.items.length >= 10, 'the earlier finding');
    assert.ok(S.entityFallbacks.has('Andrew Carnegie'));
    S.loadEntityStore(join(dirname(file), 'none.json')); reset();
    assert.equal(await lookup(), null);
    assert.ok(S.entityErrors.has('Andrew Carnegie'), 'reported as an error');
});

test('Openverse: a refusal is not waited for, and after two it is not asked again', async () => {
    const { openverse } = await import('../sources.mjs?openverse');
    const real = globalThis.fetch;
    let asked = 0;
    globalThis.fetch = async () => { asked++; return new Response('', { status: 429 }); };
    try {
        const t = Date.now();
        await assert.rejects(openverse('one'), /лимит/);
        await assert.rejects(openverse('two'), /лимит/);
        assert.deepEqual(await openverse('three'), []);
        assert.equal(asked, 2);
        assert.ok(Date.now() - t < 1000);
    } finally { globalThis.fetch = real; }
});
