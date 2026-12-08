// The web pictures' licence check (sources.mjs webPicture), offline: the pages are made up here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { webPicture } from '../sources.mjs';

const page = (copy) => `<html><body><td><span id="lblCopyRight">${copy}</span></td></body></html>`;
function serve(map) {
    globalThis.fetch = async (u, o = {}) => {
        const url = String(u);
        for (const [k, v] of Object.entries(map)) if (url.includes(k)) return new Response(o.method === 'HEAD' ? null : v, { status: 200, headers: { 'content-type': 'text/html' } });
        return new Response('no', { status: 404 });
    };
}

test('a CDC picture in the public domain is kept, with its full TIFF', async () => {
    serve({ 'Details.aspx?pid=1': page('Permission is not required for public domain images, however …'), '1.tif': '' });
    const c = await webPicture('https://phil.cdc.gov/Details.aspx?pid=1');
    assert.equal(c?.url, 'https://wwwn.cdc.gov/phil/PHIL_Images/1/1.tif');
});

test('a copyrighted CDC picture, a stock site and a made-up page are dropped', async () => {
    serve({ 'Details.aspx?pid=2': page('This image is copyrighted. Contact the owner.'), '2.tif': '' });
    assert.equal(await webPicture('https://phil.cdc.gov/Details.aspx?pid=2'), null);
    assert.equal(await webPicture('https://www.gettyimages.com/detail/photo/lung-x-ray-123'), null);
    assert.equal(await webPicture('not a url'), null);
});

test('a government page only when the picture itself is in the public domain', async () => {
    serve({ 'nih.gov/a': '<meta property="og:image" content="/img/a.jpg"><p>This photograph is in the public domain.</p>',
        'nih.gov/b': '<meta property="og:image" content="/img/b.jpg"><footer>Most of this site is public domain unless noted.</footer>' });
    assert.equal((await webPicture('https://www.nih.gov/a'))?.url, 'https://www.nih.gov/img/a.jpg');
    assert.equal(await webPicture('https://www.nih.gov/b'), null);
});
