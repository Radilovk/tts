// The owner's own pictures (media.mjs), offline: made-up files from ffmpeg, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mediaList, resolveMedia, linksFromText, expandMedia } from '../media.mjs';

const dir = mkdtempSync(join(tmpdir(), 'media-'));
const ff = (args) => spawnSync('ffmpeg', ['-v', 'error', '-y', ...args]);
ff(['-f', 'lavfi', '-i', 'testsrc=size=1920x1080:rate=25', '-t', '6', '-pix_fmt', 'yuv420p', join(dir, 'clip.mp4')]);
ff(['-f', 'lavfi', '-i', 'testsrc=size=2000x1300', '-frames:v', '1', join(dir, 'photo.jpg')]);

test('the list: links, notes, repository paths; nothing else', () => {
    const l = mediaList(['https://x.org/a.jpg', { url: 'https://x.org/b.mp4', note: 'за лабораторията' }, 'clip.mp4', 'no/such.jpg', 'javascript:alert(1)', ''], dir);
    assert.equal(l.length, 5);
    assert.equal(l[1].note, 'за лабораторията');
    assert.ok(l[2].url.startsWith('file://'));
    assert.ok(l[3].error && l[4].error);
});

test('a clip and a photo become candidates, with a frame to judge them by', async () => {
    const [v, p] = await Promise.all(mediaList(['clip.mp4', 'photo.jpg'], dir).map((e, n) => resolveMedia(e, n)));
    assert.equal(v.kind, 'video');
    assert.ok(v.duration > 5 && v.width === 1920);
    assert.ok(v.thumbData?.data.length > 1000 && v.thumb === 'mine-thumb:1' && v.mine);
    assert.equal(p.kind, 'photo');
    assert.equal(p.width, 2000);
});

test('video sites are refused with a reason; a broken file too', async () => {
    const y = await resolveMedia({ url: 'https://www.youtube.com/watch?v=abc' }, 0);
    assert.match(y.error, /YouTube/);
    const b = await resolveMedia({ url: `file://${dir}/missing.jpg` }, 1);
    assert.ok(b.error);
});

const research = `# Кадри за филма

## Митохондрии
Електронна микрография на митохондрия, обществено достояние:
- [Mitochondria, mammalian lung](https://commons.wikimedia.org/wiki/File:Mitochondria,_mammalian_lung_-_TEM.jpg?utm_source=chatgpt.com)
![preview](https://images.openai.com/thumbnails/abc.jpg)

## Лаборатория
https://www.flickr.com/photos/nihgov/12345/ — учен с микроскоп
Още веднъж: https://www.flickr.com/photos/nihgov/12345/
`;

test('a written-up text: its links, each with what the text says about it; previews and repeats left out', () => {
    const l = linksFromText(research);
    assert.equal(l.length, 2);
    assert.equal(l[0].url, 'https://commons.wikimedia.org/wiki/File:Mitochondria,_mammalian_lung_-_TEM.jpg');
    assert.match(l[0].note, /Mitochondria, mammalian lung/);
    assert.match(l[0].note, /микрография/);
    assert.match(l[1].note, /учен с микроскоп/);
    assert.match(l[1].note, /Лаборатория/);
});

test('a .zip and a .txt open into their pictures and links', async () => {
    const z = join(dir, 'pack');
    mkdirSync(z, { recursive: true });
    ff(['-f', 'lavfi', '-i', 'testsrc=size=1280x720:rate=25', '-t', '4', '-pix_fmt', 'yuv420p', join(z, 'cell_division.mp4')]);
    ff(['-f', 'lavfi', '-i', 'testsrc=size=1600x900', '-frames:v', '1', join(z, 'heart.jpg')]);
    writeFileSync(join(z, 'list.txt'), 'heart.jpg — сърцето, за сцената за кръвообращението\nhttps://pixabay.com/videos/blood-cells-123/\n');
    spawnSync('zip', ['-q', '-j', join(dir, 'pack.zip'), join(z, 'cell_division.mp4'), join(z, 'heart.jpg'), join(z, 'list.txt')]);
    writeFileSync(join(dir, 'links.md'), research);
    const logged = [];
    const l = await expandMedia(mediaList(['pack.zip', 'links.md', 'photo.jpg'], dir), {}, (m) => logged.push(m));
    assert.equal(l.length, 6);
    const heart = l.find((x) => x.url.endsWith('heart.jpg'));
    assert.match(heart.note, /кръвообращението/);
    assert.equal(l.find((x) => x.url.endsWith('cell_division.mp4')).note, 'cell division');
    assert.ok(l.some((x) => x.url === 'https://pixabay.com/videos/blood-cells-123/'));
    assert.ok(l.at(-1).url.endsWith('photo.jpg'));
    assert.equal(logged.length, 2);
    const v = await resolveMedia(l.find((x) => x.url.endsWith('.mp4')), 0);
    assert.equal(v.kind, 'video');
});

test('a search page is not a picture: said so, nothing fetched', async () => {
    const [e] = await expandMedia([{ url: 'https://www.pexels.com/search/videos/heart/', note: '' }]);
    assert.match(e.error, /търсене/);
});
