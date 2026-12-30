// The kept answers of a paid run (replay.mjs, resume): the same question to a model, put again in the same run, asks for
// ANOTHER answer; a retry of the whole run gets both back in order, without paying.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

test('a second take is a new take, and a retry pays for neither', () => {
    const dir = mkdtempSync(join(tmpdir(), 'resume-')), replay = join(dirname(fileURLToPath(import.meta.url)), 'replay.mjs');
    writeFileSync(join(dir, 'net.mjs'), "let n = 0; globalThis.fetch = async () => Response.json({ take: ++n });\n");
    writeFileSync(join(dir, 'ask.mjs'), `const f = async (u) => (await (await fetch(u, { method: 'POST', body: '{"say":"it"}' })).json()).take;
const v = 'https://generativelanguage.googleapis.com/v1beta/models/x:generateContent?key=k', p = 'https://pixabay.com/api/?q=a';
console.log(JSON.stringify([await f(v), await f(v), await f(p), await f(p)]));`);
    const run = () => spawnSync('node', ['--import', pathToFileURL(join(dir, 'net.mjs')).href, '--import', pathToFileURL(replay).href, join(dir, 'ask.mjs')],
        { env: { ...process.env, REPLAY: 'resume', REPLAY_DIR: join(dir, 'kept') }, encoding: 'utf8' }).stdout.trim();
    assert.equal(run(), '[1,2,3,3]');
    assert.equal(run(), '[1,2,3,3]');
});
