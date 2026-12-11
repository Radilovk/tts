#!/usr/bin/env node
// The app's video requests (worker /videos) for .github/workflows/video.yml.
//
//   node scripts/video/queue.mjs take              → the oldest queued request becomes req/q-<id>.json
//                                                     (added to req/list.txt), marked "running";
//                                                     prints count=<n> for $GITHUB_OUTPUT
//   node scripts/video/queue.mjs report <req.json> <outdir> <exit code>
//                                                   → "done" with the link (outdir/link.txt) or "failed"
//
// The runner proves itself to the worker with the OIDC token GitHub signs for this run
// (permissions: id-token: write), exactly like the night studio.

import { readFileSync, writeFileSync, appendFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const API = (process.env.LIBRARY_API || readFileSync(new URL('../../js/config.js', import.meta.url), 'utf8').match(/LIBRARY_API\s*=\s*'([^']+)'/)?.[1] || '').replace(/\/$/, '');
const STALE_MS = 150 * 60_000;     // "running" this long: the run that took it died

async function oidcToken() {
    const url = process.env.ACTIONS_ID_TOKEN_REQUEST_URL, tok = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
    if (!url || !tok) throw new Error('Няма OIDC токен (permissions: id-token: write).');
    const r = await fetch(`${url}&audience=razkazvach-studio`, { headers: { Authorization: `bearer ${tok}` } });
    if (!r.ok) throw new Error(`OIDC: HTTP ${r.status}`);
    return (await r.json()).value;
}
async function api(path, opts = {}) {
    const r = await fetch(API + path, {
        ...opts,
        headers: { Authorization: `Bearer ${await oidcToken()}`, ...(opts.body ? { 'Content-Type': 'application/json' } : {}) },
    });
    if (!r.ok) throw new Error(`${opts.method || 'GET'} ${path}: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
    return r.json();
}
const put = (v, patch) => api(`/videos/${v.id}?o=${v.owner}`, { method: 'PUT', body: JSON.stringify(patch) });

const [cmd, ...args] = process.argv.slice(2);

if (cmd === 'take') {
    mkdirSync('req', { recursive: true });
    // Every 10 minutes: a worker that cannot be reached is a quiet "nothing to do", not a failed
    // run (a failed scheduled run e-mails the owner every time)
    let videos = [];
    try { ({ videos = [] } = await api('/videos')); } catch (e) {
        console.log(`::warning::Опашката с видеа не се прочете: ${e.message}`);
        if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, 'count=0\n');
        process.exit(0);
    }
    // A request left "running" by a run that died is given up, so the app does not wait forever
    for (const v of videos.filter((x) => x.status === 'running' && Date.now() - x.updated > STALE_MS)) {
        await put(v, { status: 'failed', error: 'Изработката прекъсна — опитайте отново.' }).catch(() => {});
    }
    const v = videos.find((x) => x.status === 'queued');     // oldest first; one per run
    let n = 0;
    if (v) {
        const r = await api(`/videos/${v.id}/request?o=${v.owner}`);
        const file = join('req', `q-${v.id}.json`);
        writeFileSync(file, JSON.stringify({
            topic: r.topic, text: r.text, title: r.title, voice: r.voice || 'Enceladus', style: r.style || 'clear',
            max_chars: r.maxChars || 0, upload: true, _job: { id: v.id, owner: v.owner },
            // a topic: first only the text, for the owner's approval; an approved text: the video
            // from exactly that text (no second edit), dubbed into the topic's languages
            script_only: v.phase === 'script', approved: !!r.approved, category: r.category || '', languages: r.languages || [],
            sources: Array.isArray(r.sources) ? r.sources : [],
            media: Array.isArray(r.media) ? r.media : [],
            // (a worker deployed before "format" keeps only maxChars: the app asks a Short for exactly 1100)
            format: r.format === 'short' || (r.format == null && Number(r.maxChars) === 1100) ? 'short' : 'film',
        }));
        appendFileSync(join('req', 'list.txt'), `${file}\n`);
        await put(v, { status: 'running', progress: v.phase === 'script' ? 'Пише се сценарият…' : 'Прави се видеото…' });
        console.log(`Видео от приложението: „${v.title}“ (${v.id})`);
        n = 1;
    } else console.log('Няма чакащи видеа от приложението.');
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `count=${n}\n`);
} else if (cmd === 'report') {
    const [reqFile, outDir, code] = args;
    const r = JSON.parse(readFileSync(reqFile, 'utf8'));
    if (!r._job) process.exit(0);
    const v = { id: r._job.id, owner: r._job.owner };
    // (the reason the run gave, in words: make-video.mjs writes it — the credit, or the error itself)
    const why = existsSync(join(outDir, 'error.txt')) ? readFileSync(join(outDir, 'error.txt'), 'utf8').trim().slice(0, 300) : '';
    // the script phase: the text goes to the app for approval
    if (r.script_only) {
        const f = join(outDir, 'script.txt');
        if (Number(code) === 0 && existsSync(f)) {
            const title = existsSync(join(outDir, 'script-title.txt')) ? readFileSync(join(outDir, 'script-title.txt'), 'utf8').trim() : '';
            const cost = existsSync(join(outDir, 'cost.txt')) ? Number(readFileSync(join(outDir, 'cost.txt'), 'utf8')) || 0 : 0;
            let sources = [];
            try { sources = JSON.parse(readFileSync(join(outDir, 'sources.json'), 'utf8')); } catch {}
            await api(`/videos/${v.id}/script?o=${v.owner}`, { method: 'PUT', body: JSON.stringify({ title, text: readFileSync(f, 'utf8'), cost, sources }) });
            console.log('Отчетено: сценарият чака одобрение');
        } else {
            await put(v, { status: 'failed', progress: '', error: why || 'Сценарият не се написа — вижте лога на GitHub Actions.' });
        }
        process.exit(0);
    }
    const link = join(outDir, 'link.txt');
    if (Number(code) === 0 && existsSync(link)) {
        let extra = {};
        try {
            const sc = JSON.parse(readFileSync(join(outDir, 'scenes.json'), 'utf8'));
            extra = { shots: sc.length, minutes: Math.round(sc[sc.length - 1].end / 6) / 10 };
        } catch {}
        await put(v, { status: 'done', url: readFileSync(link, 'utf8').trim(), progress: '', error: '', ...extra });
        console.log('Отчетено: готово');
    } else {
        await put(v, { status: 'failed', progress: '', error: Number(code) === 0 ? 'Видеото стана, но не се качи.' : why || 'Видеото не се получи — вижте лога на GitHub Actions.' });
        console.log('Отчетено: неуспех');
    }
} else {
    console.error('take | report <req.json> <outdir> <code>');
    process.exit(1);
}
