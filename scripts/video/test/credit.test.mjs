// The paid credit runs out in the middle of a run (Google: 402 "prepayment credits are depleted"):
// the run stops at once and the app is told why, in words. No network: fetch answers 402.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('spent credit: the run stops at the first answer, with the reason written for the app', () => {
    const dir = mkdtempSync(join(tmpdir(), 'credit-'));
    const script = join(dir, 'run.mjs');
    writeFileSync(script, `
        globalThis.window ??= globalThis;
        if (!globalThis.localStorage) { const m = new Map(); globalThis.localStorage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; }
        let calls = 0;
        globalThis.fetch = async () => { calls++; return new Response(JSON.stringify({ error: { code: 402, status: 'FAILED_PRECONDITION', message: 'Your prepayment credits are depleted. Please go to AI Studio.' } }), { status: 402, headers: { 'content-type': 'application/json' } }); };
        process.on('exit', () => console.log('calls=' + calls));
        const { ask } = await import(${JSON.stringify(new URL('../llm.mjs', import.meta.url).href)});
        for (let i = 0; i < 5; i++) await ask({ task: 'look', prompt: 'x', what: 'око ' + i }).catch(() => {});
        console.log('NOT STOPPED');
    `);
    const r = spawnSync('node', [script], { encoding: 'utf8', env: { ...process.env, GEMINI_API_KEY: 'test', GEMINI_FREE_KEY: '', VIDEO_ERROR_FILE: join(dir, 'error.txt'), LLM_FAKE: '' } });
    assert.equal(r.status, 3, r.stdout + r.stderr);
    assert.doesNotMatch(r.stdout, /NOT STOPPED/);
    assert.ok(Number(r.stdout.match(/calls=(\d+)/)?.[1]) <= 3, r.stdout);
    assert.ok(existsSync(join(dir, 'error.txt')));
    assert.match(readFileSync(join(dir, 'error.txt'), 'utf8'), /Кредитът в Google AI Studio е изчерпан/);
});
