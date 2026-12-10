// "Опитай отново" after a failure (server/worker.js POST /videos/:id/retry): it goes on from the last
// thing already paid for — an approved script straight to the video, a written one back to review;
// it never sends a topic to be written again. A fake R2, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { default: worker } = await import('../../../server/worker.js');
const KEY = 'AIzaTestKeyForRetry0123456789';
const owner = async () => {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('razkazvach-studio|' + KEY));
    return [...new Uint8Array(buf)].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('');
};
function r2(init) {
    const m = new Map(Object.entries(init).map(([k, v]) => [k, JSON.stringify(v)]));
    return { m, async get(k) { return m.has(k) ? { json: async () => JSON.parse(m.get(k)), body: m.get(k) } : null; }, async put(k, v) { m.set(k, String(v)); }, async delete(ks) { for (const k of [].concat(ks)) m.delete(k); }, async list() { return { objects: [] }; } };
}
async function retry(status, request) {
    const o = await owner(), id = 'a'.repeat(20);
    const AUDIO = r2({ [`v/s/${o}/${id}`]: { id, status, phase: 'video', error: 'Кредитът…' }, [`v/b/${o}/${id}`]: request });
    const started = [];
    const env = { AUDIO, GH_TOKEN: 't' };
    const ctx = { waitUntil: (p) => started.push(p) };
    const realFetch = globalThis.fetch;
    globalThis.fetch = async () => new Response('{}');
    try {
        const res = await worker.fetch(new Request(`https://x/videos/${id}/retry`, { method: 'POST', headers: { 'X-Rz-Key': KEY } }), env, ctx);
        return { code: res.status, st: JSON.parse(AUDIO.m.get(`v/s/${o}/${id}`)), started: started.length };
    } finally { globalThis.fetch = realFetch; }
}
const long = 'Изречение от одобрения сценарий. '.repeat(10);

test('an approved script goes straight back to the video: no new script', async () => {
    const r = await retry('failed', { topic: 'Тема', approved: true, text: long, script: long });
    assert.equal(r.code, 200);
    assert.equal(r.st.status, 'queued');
    assert.equal(r.st.phase, 'video');
    assert.equal(r.st.error, '');
    assert.equal(r.started, 1);
});

test('a written, not yet approved script goes back to review, not to the writer', async () => {
    const r = await retry('failed', { topic: 'Тема', script: long });
    assert.equal(r.st.status, 'script');
    assert.equal(r.st.phase, 'review');
    assert.equal(r.started, 0);
});

test('only a failed video can be retried', async () => {
    const r = await retry('done', { approved: true, text: long });
    assert.equal(r.code, 409);
});
