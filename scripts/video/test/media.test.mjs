// The owner's own pictures (media.mjs), offline: made-up files from ffmpeg, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mediaList, resolveMedia } from '../media.mjs';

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
