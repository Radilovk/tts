// Unsplash, offline: the answer's shape → candidates; the key in the header only; the cap on calls.
import test from 'node:test';
import assert from 'node:assert/strict';

const seen = [];
globalThis.fetch = async (url, init = {}) => {
    seen.push({ url: String(url), auth: init.headers?.Authorization || '' });
    if (String(url).includes('/search/photos')) {
        return new Response(JSON.stringify({ results: [
            { id: 'abc', width: 4000, height: 2600, urls: { raw: 'https://images.unsplash.com/photo-1?ixid=x', small: 'https://images.unsplash.com/photo-1?w=400' },
                links: { html: 'https://unsplash.com/photos/abc', download_location: 'https://api.unsplash.com/photos/abc/download?ixid=x' }, user: { name: 'Ana' }, alt_description: 'a reader' },
            { id: 'tiny', width: 800, height: 600, urls: { raw: 'r', small: 's' }, links: {}, user: {} },
        ] }), { status: 200 });
    }
    return new Response('{}', { status: 200 });
};
const { unsplash, trackUnsplash } = await import('../sources.mjs');

test('unsplash: large landscape photos with credit, the key only in the header', async () => {
    const r = await unsplash('reader library', 'KEY123');
    assert.equal(r.length, 1);
    assert.equal(r[0].source, 'Unsplash');
    assert.equal(r[0].author, 'Ana');
    assert.match(r[0].url, /w=2560/);
    assert.ok(!seen[0].url.includes('KEY123'));
    assert.equal(seen[0].auth, 'Client-ID KEY123');
    await trackUnsplash(r[0], 'KEY123');
    assert.match(seen[1].url, /download/);
});

test('unsplash: no key, no request; at most 40 searches a run', async () => {
    const n = seen.length;
    assert.deepEqual(await unsplash('x', ''), []);
    assert.equal(seen.length, n);
    for (let i = 0; i < 60; i++) await unsplash(`q${i}`, 'K');
    assert.ok(seen.filter((x) => x.url.includes('/search/photos')).length <= 40);
});
