// Record and replay of the network, so a whole run of make-video can be repeated offline, for free
// and identically (the same model answers, the same search results), while the logic after them is
// changed and checked:
//   record: REPLAY=record REPLAY_DIR=cassette node --import ./scripts/video/test/replay.mjs scripts/video/make-video.mjs …
//   replay: REPLAY=replay REPLAY_DIR=cassette node --import ./scripts/video/test/replay.mjs scripts/video/make-video.mjs …   (the same arguments)
// A request is known by its method, its address without keys, and a hash of its body. Keys are
// never stored (neither the URL's key parameters nor any header). In a replay the keys that were
// set when recording get a dummy value, so the same providers are asked in the same way.
// The model files of CLIP (Hugging Face) are not recorded: they come from the network or its cache.
// A request the cassette does not hold fails in a replay (the summary at the end counts them): a
// change that asks something new needs a new recording — a real, paid run.
//   resume: REPLAY=resume REPLAY_DIR=… — a paid run that can be retried without paying twice: an answer
//   of a model or a paid search already held is served from the folder, anything else is asked live and
//   a successful paid answer (2xx) is kept; free sources pass live and are not stored (the Actions cache
//   keeps the folder between the failed run and its retry: .github/workflows/video.yml).
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

const MODE = process.env.REPLAY;
const DIR = resolve(process.env.REPLAY_DIR || 'cassette');
const PASS = /(^|\.)huggingface\.co$|(^|\.)hf\.co$|cdn-lfs|api\.github\.com$|workers\.dev$/;
const PAID = /googleapis\.com$|openrouter\.ai$|cloudflare\.com$|pixabay\.com$|pexels\.com$|unsplash\.com$|coverr\.co$/;
const SECRET = /^(key|api_key|apikey|wskey|token|access_token|client_secret)$/i;
const KEY_ENV = /_(API_KEY|KEY|TOKEN|ACCOUNT_ID)$|^GEMINI_/;

if (MODE === 'record' || MODE === 'replay' || MODE === 'resume') {
    mkdirSync(DIR, { recursive: true });
    const real = globalThis.fetch;
    const stats = { hit: 0, miss: 0, saved: 0, pass: 0, live: 0, misses: [] };
    const metaFile = join(DIR, 'meta.json');
    if (MODE === 'record') writeFileSync(metaFile, JSON.stringify({ date: new Date().toISOString(), argv: [process.argv[1], ...process.argv.slice(2)].map((x) => x.replace(process.cwd() + '/', '')), keys: Object.keys(process.env).filter((k) => KEY_ENV.test(k) && process.env[k]) }, null, 1));
    else if (existsSync(metaFile)) for (const k of JSON.parse(readFileSync(metaFile, 'utf8')).keys || []) process.env[k] ||= 'replay';
    const idOf = async (input, init = {}) => {
        const url = new URL(typeof input === 'string' ? input : input.href || input.url);
        for (const k of [...url.searchParams.keys()]) if (SECRET.test(k)) url.searchParams.delete(k);
        const body = init.body == null ? '' : typeof init.body === 'string' ? init.body : Buffer.from(init.body instanceof ArrayBuffer ? init.body : await new Response(init.body).arrayBuffer()).toString('base64');
        const method = (init.method || 'GET').toUpperCase();
        return { url, id: createHash('sha256').update(`${method} ${url.href}\n${body}`).digest('hex').slice(0, 32) };
    };
    // The same question put to a MODEL again in one run asks for another answer (a voice take that repeated a passage,
    // an answer that could not be read): the second time is a recording of its own. (The kept answer came back instead:
    // three "new" takes of a film's voice were one file, and 17 s were spoken twice in the finished film.)
    const MODEL = /generativelanguage\.googleapis\.com$|openrouter\.ai$|cloudflare\.com$/, asked = new Map();
    globalThis.fetch = async (input, init = {}) => {
        const host = new URL(typeof input === 'string' ? input : input.href || input.url).host;
        if (PASS.test(host)) { stats.pass++; return real(input, init); }
        if (MODE === 'resume' && !PAID.test(host)) { stats.pass++; return real(input, init); }
        const { url, id } = await idOf(input, init);
        const time = MODEL.test(host) ? (asked.get(id) || 0) + 1 : 1;
        asked.set(id, time);
        let file = join(DIR, `${id}${time > 1 ? `-${time}` : ''}.json`);
        if (MODE === 'replay' && time > 1 && !existsSync(file)) file = join(DIR, `${id}.json`);      // (a recording from before this)
        // (recordings made before the temperature was dropped from the requests: the same request with it)
        if (MODE !== 'record' && time === 1 && !existsSync(file) && typeof init.body === 'string') for (const t of [0.6, 0.85]) {
            const f = join(DIR, `${(await idOf(input, { ...init, body: init.body.replace('"generationConfig":{', `"generationConfig":{"temperature":${t},`) })).id}.json`);
            if (existsSync(f)) { file = f; break; }
        }
        if (MODE === 'resume' && existsSync(file)) {
            stats.hit++;
            const r = JSON.parse(readFileSync(file, 'utf8'));
            return new Response(r.status === 204 || r.status === 304 ? null : Buffer.from(r.body, 'base64'), { status: r.status, headers: r.headers });
        }
        if (MODE === 'replay') {
            // (REPLAY_LIVE_FREE: an answer the recording lacks may come live from a free source —
            // Wikidata, Commons, the archives — never from a model or a paid search: nothing is paid for)
            if (!existsSync(file) && process.env.REPLAY_LIVE_FREE && !PAID.test(url.host)) { stats.live++; return real(input, init); }
            if (process.env.REPLAY_TRACE && /googleapis/.test(url.host)) console.error(`  [replay] ${existsSync(file) ? 'hit' : 'MISS'} ${url.pathname.split('/').pop()} ${String(init.body || '').length}`);
            if (!existsSync(file)) { stats.miss++; if (stats.misses.length < 20) stats.misses.push(`${init.method || 'GET'} ${url.href.slice(0, 120)}`); throw new Error(`replay: няма запис за ${url.host}`); }
            stats.hit++;
            const r = JSON.parse(readFileSync(file, 'utf8'));
            return new Response(r.status === 204 || r.status === 304 ? null : Buffer.from(r.body, 'base64'), { status: r.status, headers: r.headers });
        }
        const res = await real(input, init);
        const buf = Buffer.from(await res.arrayBuffer());
        const headers = { 'content-type': res.headers.get('content-type') || '' };
        if (buf.length < 8e6 && (MODE === 'record' || res.ok)) { writeFileSync(file, JSON.stringify({ url: url.href, status: res.status, headers, body: buf.toString('base64') })); stats.saved++; }
        return new Response(res.status === 204 || res.status === 304 ? null : buf, { status: res.status, statusText: res.statusText, headers });
    };
    process.on('exit', () => {
        const line = MODE === 'resume' ? `Платени отговори: ${stats.hit} от предишен опит (без плащане), ${stats.saved} нови пазени → ${DIR}` : MODE === 'record' ? `Запис на мрежата: ${stats.saved} отговора → ${DIR}` : `Повторение: ${stats.hit} от записа${stats.live ? `, ${stats.live} живо от безплатни източници` : ''}, ${stats.miss} липсващи${stats.misses.length ? `:\n  ${stats.misses.join('\n  ')}` : ''}`;
        console.error(`${line}${stats.pass ? ` (${stats.pass} без запис: модели)` : ''}`);
    });
}
