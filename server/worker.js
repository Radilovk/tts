// Разказвач library worker (Cloudflare).
//
//   GET  /health                         → { ok, audio, trans }
//   GET  /gutenberg/:id.epub             → Project Gutenberg EPUB with CORS (edge-cached)
//   GET  /audio/:key   HEAD /audio/:key   → shared narration chunk from R2
//   PUT  /audio/:key                     → store a chunk; the key must be the SHA-1 of
//                                          "voice|lang|text" sent in the headers
//   GET  /trans/:key   PUT /trans/:key    → shared chapter translation (JSON)
//   GET  /proxy?url=…                    → open libraries without browser CORS (arXiv, OAPEN,
//                                          Internet Archive, Gutenberg); allow-listed hosts only
//   GET  /community?q=…                  → books shared by readers (title, author, source, rights)
//   GET  /community/:id                  → one shared book (parsed text, JSON)
//   POST /community                      → share a book: text + source + rights declaration
//   POST /community/:id/report           → notice of infringement: the book is hidden at once
//   POST /community/:id/restore          → (admin, ADMIN_TOKEN) show a reported book again
//
// Night studio (whole books narrated on the server while the app is closed). No secrets
// to set up anywhere:
//   • the app sends its Gemini key in "X-Rz-Key"; the jobs are filed under a hash of it,
//     so each key sees only its own books; the key itself travels inside the job (it is
//     what pays for the narration);
//   • the runner (.github/workflows/night-studio.yml in Radilovk/tts) proves itself with
//     the OIDC token GitHub signs for every workflow run — verified here against GitHub's
//     public keys — and may then read every job. Runner calls add ?o=<owner>.
//   POST   /jobs                         → queue a book: { title, engine, mode, items:[{key,vk,lang,text,req}] }
//   GET    /jobs                         → state of every job (the runner and the app)
//   GET    /jobs/:id                     → state of one job
//   GET    /jobs/:id/book                → the full job with texts and requests (the runner)
//   PUT    /jobs/:id                     → update the state (the runner: progress, batches, cost)
//   DELETE /jobs/:id                     → cancel / forget a job
//
// Videos (text or topic → narrated documentary with footage; made by .github/workflows/video.yml).
// The app files a request under the hash of its key, like the night studio; the runner (OIDC,
// as above) takes queued requests, makes the video, uploads it to /files and reports the link.
// The workflow looks every 10 minutes; with a GH_TOKEN secret (a GitHub token allowed to run
// workflows of Radilovk/tts) the worker starts it at once.
//   POST   /videos                       → { topic | text, title, maxChars, voice, style, format: film|short }
//                                           (+ media: [{ url, note }] — the owner's own clips and photos,
//                                            links or files put through PUT /files; also on /approve)
//   GET    /videos                       → the key's videos (the runner: everyone's)
//   GET    /videos/:id/request           → the request (the runner)
//   PUT    /videos/:id?o=                → state: status, progress, url, error, title (the runner)
//   DELETE /videos/:id                   → forget a video
// A video from a topic goes in two phases: first the text alone ('script'), which the owner reads,
// edits and approves in the app; only then the video ('video'):
//   PUT    /videos/:id/script?o=        → the written text { title, text } (the runner) → status 'script'
//   GET    /videos/:id/script           → { title, text } (the owner, to read and edit)
//   POST   /videos/:id/approve          → { title, text } → status 'queued', phase 'video', the workflow starts
//   POST   /videos/:id/retry            → a failed video again from where it stopped: an approved text is made
//                                          into the video at once, a written script goes back for approval —
//                                          a script already paid for is never written again
//
// Google HD free characters (the app stops Google HD before they run out):
//   GET  /usage                          → { month, cloud: { tier: chars } } for the key in X-Rz-Key
//   POST /usage  { tier, chars }         → add the characters of one request; returns the totals
// The count is filed under a hash of the key, so the phone app, the browser and other
// devices that use the same key add up. Months are Google's billing months (Pacific time).
// The runner (.github/workflows/night-studio.yml) stores finished passages through
// PUT /audio/:key, so the player finds them by the same keys as any cached passage.
//
// Long text → audio file (js/narrate.js, scripts/narrate.mjs): the finished file can be
// kept here and shared by a link. Files are filed under a hash of the key in X-Rz-Key.
//   PUT    /files?name=…                 → store a file (audio/*, video/mp4|webm|quicktime, any image/* but SVG, a list .txt/.md/.csv, a .zip); → { id, url }
//   GET    /files                        → the key's files: [{ id, name, size, at, url }]
//   DELETE /files/:id                    → remove one of the key's files
//   A file over 95 MB (a 1080p video, a large picture or archive) goes in parts (R2 multipart; a Workers request is ≤100 MB):
//   POST /files?name=…&multipart=1        → { id, upload }
//   PUT  /files/:id?upload=…&part=N       → { part, etag }   (each part ≤95 MB, all but the last ≥5 MB)
//   POST /files/:id?upload=…  {parts,size} → { id, url }
//   GET    /f/:id/:name   HEAD …         → the file itself, public, with Range (seeking)
//
// Only public-domain books use the shared store (the app decides; see js/library.js).
// Every chunk is synthesized once and then served to every listener.

const ALLOWED_ORIGINS = [
    'https://radilovk.github.io',
    'https://biocode.website',
    'https://localhost',      // Android app (Capacitor)
    'capacitor://localhost',
];
const MAX_AUDIO_BYTES = 12 * 1024 * 1024;
const MAX_TRANS_BYTES = 2 * 1024 * 1024;
const MAX_PROXY_BYTES = 80 * 1024 * 1024;
const MAX_BOOK_BYTES = 6 * 1024 * 1024;
const MAX_JOB_BYTES = 40 * 1024 * 1024;
const MAX_FILE_BYTES = 95 * 1024 * 1024; // a Workers request body may be up to 100 MB
// the owner's own clips and photos for a video (uploaded from the app, then listed in its request)
const MEDIA_VIDEO = /^video\/(mp4|webm|quicktime)$/;
// any picture a phone or a camera gives (the video pipeline turns it into a JPEG); not SVG, which
// could carry a script when served from here
const MEDIA_IMAGE = /^image\/(?!svg)[\w.+-]+$/;
// a list or text that points to pictures, or an archive of them (the video pipeline opens them, media.mjs)
const MEDIA_DOC = /^(text\/(plain|markdown|csv)|application\/(zip|x-zip-compressed))$/;
const MEDIA_MAX = 40;
// a request's "media": [{ url, note }] — https links only (an uploaded file is a link to /f/…)
function cleanMedia(list) {
    return (Array.isArray(list) ? list : []).map((x) => (typeof x === 'string' ? { url: x } : x || {}))
        .map((x) => ({ url: String(x.url || '').trim(), note: cleanStr(x.note, 200) }))
        .filter((x) => /^https:\/\/[^\s"<>]{4,600}$/.test(x.url)).slice(0, MEDIA_MAX);
}
const RIGHTS = ['pd', 'own', 'cc0', 'cc-by', 'cc-by-sa'];
const PROXY_HOSTS = [/^(export\.)?arxiv\.org$/, /^library\.oapen\.org$/, /^([\w-]+\.)*archive\.org$/, /^(www\.)?gutenberg\.org$/];

function cors(req) {
    const origin = req.headers.get('Origin') || '';
    const ok = ALLOWED_ORIGINS.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
    return {
        'Access-Control-Allow-Origin': ok ? origin : ALLOWED_ORIGINS[0],
        'Access-Control-Allow-Methods': 'GET, HEAD, PUT, POST, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, X-Rz-Voice, X-Rz-Lang, X-Rz-Text, X-Rz-Key, Authorization',
        'Access-Control-Max-Age': '86400',
        'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges',
        Vary: 'Origin',
    };
}

function json(req, data, status = 200) {
    return new Response(JSON.stringify(data), { status, headers: { ...cors(req), 'Content-Type': 'application/json' } });
}

async function sha1Hex(str) {
    const buf = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(str));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function b64ToUtf8(b64) {
    const bin = atob(b64);
    return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

async function gutenberg(req, id, ctx) {
    const cache = caches.default;
    const cacheKey = new Request(`https://cache.razkazvach/gutenberg/v2/${id}.epub`);
    let res = await cache.match(cacheKey);
    if (!res) {
        const urls = [
            // Text-only EPUB with cover: ~0.5 MB instead of ~25 MB with all illustrations
            `https://www.gutenberg.org/cache/epub/${id}/pg${id}.epub`,
            `https://www.gutenberg.org/ebooks/${id}.epub.noimages`,
            `https://www.gutenberg.org/cache/epub/${id}/pg${id}-images-3.epub`,
        ];
        for (const u of urls) {
            const r = await fetch(u, { headers: { 'User-Agent': 'RazkazvachLibrary/1.0 (+https://github.com/Radilovk/tts)' } });
            if (r.ok && (r.headers.get('content-type') || '').includes('epub')) {
                res = new Response(r.body, {
                    headers: { 'Content-Type': 'application/epub+zip', 'Cache-Control': 'public, max-age=2592000' },
                });
                ctx.waitUntil(cache.put(cacheKey, res.clone()));
                break;
            }
        }
        if (!res) return json(req, { error: 'Книгата не е намерена в Project Gutenberg.' }, 404);
    }
    const out = new Response(res.body, res);
    for (const [k, v] of Object.entries(cors(req))) out.headers.set(k, v);
    return out;
}

async function proxy(req, ctx) {
    let target;
    try { target = new URL(new URL(req.url).searchParams.get('url') || ''); } catch { return json(req, { error: 'bad url' }, 400); }
    if (target.protocol !== 'https:' || !PROXY_HOSTS.some((re) => re.test(target.hostname))) return json(req, { error: 'host not allowed' }, 403);
    const cache = caches.default;
    const cacheKey = new Request(`https://cache.razkazvach/proxy/${encodeURIComponent(target.href)}`);
    let res = await cache.match(cacheKey);
    if (!res) {
        const r = await fetch(target.href, { headers: { 'User-Agent': 'RazkazvachLibrary/1.0 (+https://github.com/Radilovk/tts)' }, redirect: 'follow' });
        const len = Number(r.headers.get('content-length') || 0);
        if (len > MAX_PROXY_BYTES) return json(req, { error: 'too large' }, 413);
        res = new Response(r.body, {
            status: r.status,
            headers: { 'Content-Type': r.headers.get('content-type') || 'application/octet-stream', 'Cache-Control': 'public, max-age=86400' },
        });
        if (r.ok) ctx.waitUntil(cache.put(cacheKey, res.clone()));
    }
    const out = new Response(res.body, res);
    for (const [k, v] of Object.entries(cors(req))) out.headers.set(k, v);
    return out;
}

async function audio(req, env, key) {
    if (!env.AUDIO) return json(req, { error: 'Общият аудио кеш не е включен.' }, 503);
    if (!/^[0-9a-f]{40}$/.test(key)) return json(req, { error: 'bad key' }, 400);
    const objKey = `a/${key.slice(0, 2)}/${key}`;

    if (req.method === 'GET' || req.method === 'HEAD') {
        const obj = req.method === 'HEAD' ? await env.AUDIO.head(objKey) : await env.AUDIO.get(objKey);
        if (!obj) return new Response(null, { status: 404, headers: cors(req) });
        const headers = {
            ...cors(req),
            'Content-Type': obj.httpMetadata?.contentType || 'audio/wav',
            'Cache-Control': 'public, max-age=31536000, immutable',
            'X-Rz-Dur': obj.customMetadata?.dur || '',
            'X-Rz-Chars': obj.customMetadata?.chars || '',
            'Access-Control-Expose-Headers': 'X-Rz-Dur, X-Rz-Chars',
        };
        return new Response(req.method === 'HEAD' ? null : obj.body, { headers });
    }

    if (req.method === 'PUT') {
        // The key must match the text it claims to be, so nobody can fill another text's slot
        let voice = '';
        try { voice = decodeURIComponent(req.headers.get('X-Rz-Voice') || ''); } catch {}
        const lang = req.headers.get('X-Rz-Lang') || '';
        let text = '';
        try { text = b64ToUtf8(req.headers.get('X-Rz-Text') || ''); } catch { return json(req, { error: 'bad text' }, 400); }
        if (!voice || !text || (await sha1Hex(`${voice}|${lang}|${text}`)) !== key) return json(req, { error: 'key mismatch' }, 400);
        const type = req.headers.get('Content-Type') || '';
        if (!/^audio\/(wav|mpeg|ogg)/.test(type)) return json(req, { error: 'bad type' }, 415);
        const len = Number(req.headers.get('Content-Length') || 0);
        if (!len || len > MAX_AUDIO_BYTES) return json(req, { error: 'bad size' }, 413);
        if (await env.AUDIO.head(objKey)) return json(req, { ok: true, existed: true });
        const url = new URL(req.url);
        await env.AUDIO.put(objKey, req.body, {
            httpMetadata: { contentType: type },
            customMetadata: { dur: url.searchParams.get('dur') || '', chars: String(text.length), voice },
        });
        return json(req, { ok: true });
    }
    return json(req, { error: 'method' }, 405);
}

async function trans(req, env, key) {
    if (!env.AUDIO) return json(req, { error: 'Общият кеш не е включен.' }, 503);
    // source | target language | chapter | number of paragraphs
    if (!/^[a-z]+-[\w.-]{1,80}\|[a-z]{2}\|\d{1,4}\|\d{1,6}$/.test(key)) return json(req, { error: 'bad key' }, 400);
    const objKey = `t/${key}`;
    if (req.method === 'GET') {
        const obj = await env.AUDIO.get(objKey);
        if (!obj) return new Response(null, { status: 404, headers: cors(req) });
        return new Response(obj.body, { headers: { ...cors(req), 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=86400' } });
    }
    if (req.method === 'PUT') {
        const body = await req.text();
        if (body.length > MAX_TRANS_BYTES) return json(req, { error: 'bad size' }, 413);
        let data;
        try { data = JSON.parse(body); } catch { return json(req, { error: 'bad json' }, 400); }
        if (!data || !Array.isArray(data.paras) || typeof data.title !== 'string') return json(req, { error: 'bad shape' }, 400);
        if (data.paras.length !== Number(key.split('|')[3])) return json(req, { error: 'paragraph count mismatch' }, 400);
        // First good translation wins; it is then shared with everyone
        if (await env.AUDIO.head(objKey)) return json(req, { ok: true, existed: true });
        await env.AUDIO.put(objKey, body, { httpMetadata: { contentType: 'application/json' } });
        return json(req, { ok: true });
    }
    return json(req, { error: 'method' }, 405);
}

// ---------- books shared by readers ----------
// The reader who uploads a book names where it comes from and declares the legal
// basis (public domain, own work or a free licence). Anyone can report a book; a
// reported book disappears from the library until it is reviewed.

const cleanStr = (v, n) => String(v ?? '').replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, n);

async function communityList(req, env) {
    const q = cleanStr(new URL(req.url).searchParams.get('q'), 100).toLowerCase();
    const out = [];
    let cursor;
    do {
        const page = await env.AUDIO.list({ prefix: 'c/m/', cursor, include: ['customMetadata'], limit: 1000 });
        for (const o of page.objects) {
            const m = o.customMetadata || {};
            if (m.hidden === '1') continue;
            if (q && !`${m.title} ${m.author}`.toLowerCase().includes(q)) continue;
            out.push({ id: o.key.slice(4), title: m.title, author: m.author, lang: m.lang, rights: m.rights,
                source: m.source, by: m.by, year: Number(m.year) || null, uploaded: Number(m.uploaded) || 0 });
        }
        cursor = page.truncated ? page.cursor : null;
    } while (cursor && out.length < 2000);
    out.sort((a, b) => b.uploaded - a.uploaded);
    return json(req, { items: out.slice(0, q ? 40 : 30) });
}

async function communityGet(req, env, id) {
    const meta = await env.AUDIO.head(`c/m/${id}`);
    if (!meta || meta.customMetadata?.hidden === '1') return json(req, { error: 'Книгата не е налична.' }, 404);
    const obj = await env.AUDIO.get(`c/b/${id}`);
    if (!obj) return json(req, { error: 'Книгата не е налична.' }, 404);
    return new Response(obj.body, { headers: { ...cors(req), 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300' } });
}

async function communityPost(req, env) {
    const body = await req.text();
    if (body.length > MAX_BOOK_BYTES) return json(req, { error: 'Книгата е твърде голяма (до 6 MB текст).' }, 413);
    let d;
    try { d = JSON.parse(body); } catch { return json(req, { error: 'bad json' }, 400); }
    const title = cleanStr(d.title, 200);
    const author = cleanStr(d.author, 200);
    const lang = cleanStr(d.lang, 5).toLowerCase();
    const source = cleanStr(d.source, 300);
    const rights = String(d.rights || '');
    const by = cleanStr(d.by, 60);
    const year = new Date().getFullYear();
    const death = Number(d.authorDeath) || 0;
    const trDeath = d.translatorDeath === null || d.translatorDeath === undefined || d.translatorDeath === '' ? null : Number(d.translatorDeath);
    if (!title || !source || source.length < 4) return json(req, { error: 'Нужни са заглавие и източник.' }, 400);
    if (!RIGHTS.includes(rights) || d.declare !== true) return json(req, { error: 'Нужна е декларация за правата.' }, 400);
    if (rights === 'pd') {
        // EU: free 70 years after the death of the author (and of the translator)
        if (!death || death > year - 71) return json(req, { error: `Обществено достояние е само ако авторът е починал до ${year - 71} г.` }, 400);
        if (trDeath !== null && (!trDeath || trDeath > year - 71)) return json(req, { error: `Преводът също трябва да е свободен: преводачът да е починал до ${year - 71} г.` }, 400);
    }
    if (!Array.isArray(d.chapters) || !d.chapters.length || d.chapters.length > 2000) return json(req, { error: 'Няма текст.' }, 400);
    const chapters = d.chapters.map((c) => ({
        title: cleanStr(c?.title, 300),
        paras: (Array.isArray(c?.paras) ? c.paras : []).map((p) => String(p ?? '').slice(0, 20000)).filter(Boolean),
    })).filter((c) => c.paras.length);
    if (!chapters.length) return json(req, { error: 'Няма текст.' }, 400);
    // The same text always gets the same id, so a book is stored once
    const id = (await sha1Hex(chapters.map((c) => c.paras.join('\n')).join('\n\n'))).slice(0, 20);
    const existing = await env.AUDIO.head(`c/m/${id}`);
    if (existing) {
        if (existing.customMetadata?.hidden === '1') return json(req, { error: 'Тази книга е премахната след сигнал.' }, 409);
        return json(req, { ok: true, id, existed: true });
    }
    const book = { title, author, lang, chapters, source, rights, by };
    await env.AUDIO.put(`c/b/${id}`, JSON.stringify(book), { httpMetadata: { contentType: 'application/json' } });
    await env.AUDIO.put(`c/m/${id}`, '', {
        customMetadata: {
            title, author, lang, source, rights, by, year: String(Number(d.year) || ''), uploaded: String(Date.now()),
            authorDeath: String(death || ''), translatorDeath: trDeath === null ? '' : String(trDeath),
            ip: req.headers.get('CF-Connecting-IP') || '', hidden: '0',
        },
    });
    return json(req, { ok: true, id });
}

async function setHidden(env, id, hidden) {
    const meta = await env.AUDIO.head(`c/m/${id}`);
    if (!meta) return false;
    await env.AUDIO.put(`c/m/${id}`, '', { customMetadata: { ...meta.customMetadata, hidden: hidden ? '1' : '0' } });
    return true;
}

async function communityReport(req, env, id) {
    let d = {};
    try { d = await req.json(); } catch {}
    const reason = cleanStr(d.reason, 2000);
    if (reason.length < 5) return json(req, { error: 'Опишете накратко нарушението.' }, 400);
    if (!(await setHidden(env, id, true))) return json(req, { error: 'not found' }, 404);
    await env.AUDIO.put(`c/r/${id}/${Date.now()}`, JSON.stringify({
        reason, contact: cleanStr(d.contact, 200), at: new Date().toISOString(), ip: req.headers.get('CF-Connecting-IP') || '',
    }), { httpMetadata: { contentType: 'application/json' } });
    return json(req, { ok: true });
}

async function communityRestore(req, env, id) {
    if (!env.ADMIN_TOKEN || req.headers.get('Authorization') !== `Bearer ${env.ADMIN_TOKEN}`) return json(req, { error: 'forbidden' }, 403);
    return (await setHidden(env, id, false)) ? json(req, { ok: true }) : json(req, { error: 'not found' }, 404);
}

// ---------- Google HD usage (free characters per key and month) ----------

const USAGE_TIERS = ['Chirp3-HD', 'Neural2', 'Wavenet', 'Standard', 'Studio', 'Other'];

function billingMonth(d = new Date()) {
    const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit' }).formatToParts(d);
    return `${p.find((x) => x.type === 'year').value}-${p.find((x) => x.type === 'month').value}`;
}

async function usage(req, env) {
    if (!env.AUDIO) return json(req, { error: 'Сървърът няма хранилище (R2).' }, 503);
    const owner = await studioOwner(req);
    if (!owner) return json(req, { error: 'Нужен е Google API ключ.' }, 403);
    const month = billingMonth();
    const path = `u/${owner}/${month}`;
    const obj = await env.AUDIO.get(path);
    const cloud = obj ? (await obj.json()).cloud || {} : {};
    if (req.method === 'POST') {
        const body = await req.json().catch(() => ({}));
        const tier = USAGE_TIERS.includes(body.tier) ? body.tier : 'Other';
        const chars = Math.floor(Number(body.chars));
        if (!(chars > 0 && chars <= 20000)) return json(req, { error: 'chars' }, 400);
        cloud[tier] = (cloud[tier] || 0) + chars;
        await env.AUDIO.put(path, JSON.stringify({ cloud }), { httpMetadata: { contentType: 'application/json' } });
    } else if (req.method !== 'GET') {
        return json(req, { error: 'method' }, 405);
    }
    return json(req, { month, cloud });
}

// ---------- long text → audio file: shared by a link ----------

function fileName(s) {
    return String(s || '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'audio';
}

function fileUrl(req, id, name) {
    return `${new URL(req.url).origin}/f/${id}/${encodeURIComponent(name)}`;
}

async function files(req, env, id) {
    if (!env.AUDIO) return json(req, { error: 'Сървърът няма хранилище (R2).' }, 503);
    const owner = await studioOwner(req);
    if (!owner) return json(req, { error: 'Нужен е API ключ.' }, 403);
    const sp = new URL(req.url).searchParams;
    // ---- a large file, in parts ----
    if (!id && req.method === 'POST' && sp.get('multipart')) {
        const type = (req.headers.get('Content-Type') || '').split(';')[0].trim();
        if (!MEDIA_VIDEO.test(type) && !MEDIA_IMAGE.test(type) && !MEDIA_DOC.test(type)) return json(req, { error: 'bad type' }, 415);
        const name = fileName(sp.get('name'));
        const fid = [...crypto.getRandomValues(new Uint8Array(10))].map((b) => b.toString(16).padStart(2, '0')).join('');
        const at = new Date().toISOString();
        const mp = await env.AUDIO.createMultipartUpload(`f/${fid}`, {
            httpMetadata: { contentType: type.startsWith('text/') ? `${type}; charset=utf-8` : type, contentDisposition: `inline; filename*=UTF-8''${encodeURIComponent(name)}` },
            customMetadata: { owner, name, at },
        });
        await env.AUDIO.put(`fu/${owner}/${fid}`, mp.uploadId, { customMetadata: { name, at } });
        return json(req, { id: fid, upload: mp.uploadId });
    }
    if (id && sp.get('upload') && (req.method === 'PUT' || req.method === 'POST')) {
        const mark = await env.AUDIO.get(`fu/${owner}/${id}`);
        if (!mark || (await mark.text()) !== sp.get('upload')) return json(req, { error: 'not found' }, 404);
        const mp = env.AUDIO.resumeMultipartUpload(`f/${id}`, sp.get('upload'));
        if (req.method === 'PUT') {
            const n = Number(sp.get('part'));
            const len = Number(req.headers.get('Content-Length') || 0);
            if (!(n >= 1 && n <= 100) || !len || len > MAX_FILE_BYTES) return json(req, { error: 'bad part' }, 400);
            const p = await mp.uploadPart(n, req.body);
            return json(req, { part: p.partNumber, etag: p.etag });
        }
        let d = {};
        try { d = await req.json(); } catch { return json(req, { error: 'bad json' }, 400); }
        const parts = (Array.isArray(d.parts) ? d.parts : []).map((p) => ({ partNumber: Number(p.part), etag: String(p.etag || '') }));
        if (!parts.length) return json(req, { error: 'no parts' }, 400);
        await mp.complete(parts);
        const m = mark.customMetadata || {};
        await env.AUDIO.put(`fo/${owner}/${id}`, '', { customMetadata: { name: m.name || 'video', at: m.at || new Date().toISOString(), size: String(Number(d.size) || 0) } });
        await env.AUDIO.delete(`fu/${owner}/${id}`);
        return json(req, { id, url: fileUrl(req, id, m.name || 'video') });
    }
    if (!id && req.method === 'PUT') {
        const type = (req.headers.get('Content-Type') || '').split(';')[0].trim();
        if (!/^audio\/(mpeg|ogg|wav|mp4|aac|x-m4a)$/.test(type) && !MEDIA_VIDEO.test(type) && !MEDIA_IMAGE.test(type) && !MEDIA_DOC.test(type)) return json(req, { error: 'bad type' }, 415);
        const len = Number(req.headers.get('Content-Length') || 0);
        if (!len || len > MAX_FILE_BYTES) return json(req, { error: 'Файлът е над 95 MB.' }, 413);
        const name = fileName(new URL(req.url).searchParams.get('name'));
        const fid = [...crypto.getRandomValues(new Uint8Array(10))].map((b) => b.toString(16).padStart(2, '0')).join('');
        const at = new Date().toISOString();
        await env.AUDIO.put(`f/${fid}`, req.body, {
            httpMetadata: { contentType: type.startsWith('text/') ? `${type}; charset=utf-8` : type, contentDisposition: `inline; filename*=UTF-8''${encodeURIComponent(name)}` },
            customMetadata: { owner, name, at },
        });
        await env.AUDIO.put(`fo/${owner}/${fid}`, '', { customMetadata: { name, at, size: String(len) } });
        return json(req, { id: fid, url: fileUrl(req, fid, name) });
    }
    if (!id && req.method === 'GET') {
        const list = [];
        let cursor;
        do {
            const page = await env.AUDIO.list({ prefix: `fo/${owner}/`, cursor, include: ['customMetadata'], limit: 1000 });
            for (const o of page.objects) {
                const fid = o.key.split('/').pop();
                const m = o.customMetadata || {};
                list.push({ id: fid, name: m.name || '', size: Number(m.size) || 0, at: m.at || '', url: fileUrl(req, fid, m.name || 'audio') });
            }
            cursor = page.truncated ? page.cursor : undefined;
        } while (cursor);
        list.sort((a, b) => (a.at < b.at ? 1 : -1));
        return json(req, list);
    }
    if (id && req.method === 'DELETE') {
        if (!(await env.AUDIO.head(`fo/${owner}/${id}`))) return json(req, { error: 'not found' }, 404);
        await env.AUDIO.delete([`f/${id}`, `fo/${owner}/${id}`]);
        return json(req, { ok: true });
    }
    return json(req, { error: 'method' }, 405);
}

// Public: anyone with the link can listen (or download). Range requests let players seek.
async function fileGet(req, env, id) {
    if (!env.AUDIO) return new Response(null, { status: 503, headers: cors(req) });
    const key = `f/${id}`;
    const obj = req.method === 'HEAD' ? await env.AUDIO.head(key) : await env.AUDIO.get(key, { range: req.headers });
    if (!obj) return new Response('Файлът не е намерен.', { status: 404, headers: cors(req) });
    const headers = new Headers(cors(req));
    obj.writeHttpMetadata(headers);
    headers.set('ETag', obj.httpEtag);
    headers.set('Accept-Ranges', 'bytes');
    headers.set('Cache-Control', 'public, max-age=86400');
    if (req.method === 'HEAD') {
        headers.set('Content-Length', String(obj.size));
        return new Response(null, { headers });
    }
    const r = obj.range;
    if (r && req.headers.has('Range')) {
        const offset = r.offset ?? (r.suffix != null ? obj.size - r.suffix : 0);
        const length = r.length ?? (obj.size - offset);
        headers.set('Content-Range', `bytes ${offset}-${offset + length - 1}/${obj.size}`);
        headers.set('Content-Length', String(length));
        return new Response(obj.body, { status: 206, headers });
    }
    headers.set('Content-Length', String(obj.size));
    return new Response(obj.body, { headers });
}

// ---------- night studio ----------

async function studioOwner(req) {
    const key = req.headers.get('X-Rz-Key') || '';
    if (!/^[\w-]{20,200}$/.test(key)) return '';
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('razkazvach-studio|' + key));
    return [...new Uint8Array(buf)].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ---- GitHub Actions OIDC (the runner) ----
const OIDC_ISSUER = 'https://token.actions.githubusercontent.com';
const OIDC_AUDIENCE = 'razkazvach-studio';
const RUNNER_REPO = 'radilovk/tts';
let jwksCache = null;

function b64urlBytes(s) {
    const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function isRunner(req) {
    const m = (req.headers.get('Authorization') || '').match(/^Bearer\s+([\w-]+)\.([\w-]+)\.([\w-]+)$/);
    if (!m) return false;
    try {
        const header = JSON.parse(new TextDecoder().decode(b64urlBytes(m[1])));
        const claims = JSON.parse(new TextDecoder().decode(b64urlBytes(m[2])));
        const now = Date.now() / 1000;
        if (header.alg !== 'RS256' || claims.iss !== OIDC_ISSUER || claims.aud !== OIDC_AUDIENCE) return false;
        if (!(claims.exp > now) || String(claims.repository || '').toLowerCase() !== RUNNER_REPO) return false;
        if (!jwksCache || jwksCache.at < Date.now() - 3600_000 || !jwksCache.keys.some((k) => k.kid === header.kid)) {
            const r = await fetch(`${OIDC_ISSUER}/.well-known/jwks`);
            jwksCache = { at: Date.now(), keys: (await r.json()).keys || [] };
        }
        const jwk = jwksCache.keys.find((k) => k.kid === header.kid);
        if (!jwk) return false;
        const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
        return await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlBytes(m[3]), new TextEncoder().encode(`${m[1]}.${m[2]}`));
    } catch {
        return false;
    }
}

const STATE_FIELDS = ['status', 'done', 'failed', 'failedKeys', 'batches', 'freeDay', 'costUsd', 'usage', 'error', 'log', 'spent', 'readyKeys', 'freeOnlyKeys', 'note'];

async function jobState(env, id, owner) {
    const obj = await env.AUDIO.get(`j/s/${owner}/${id}`);
    return obj ? obj.json() : null;
}

// owner '' (the runner): every owner's jobs
async function jobsList(req, env, owner) {
    const out = [];
    let cursor;
    const prefix = owner ? `j/s/${owner}/` : 'j/s/';
    do {
        const page = await env.AUDIO.list({ prefix, cursor, limit: 1000 });
        for (const o of page.objects) {
            const [, , own, id] = o.key.split('/');
            const st = id && await jobState(env, id, own);
            if (st) out.push({ ...st, owner: own });
        }
        cursor = page.truncated ? page.cursor : null;
    } while (cursor);
    out.sort((a, b) => a.created - b.created);
    return json(req, { jobs: out });
}

async function jobCreate(req, env, owner) {
    const body = await req.text();
    if (body.length > MAX_JOB_BYTES) return json(req, { error: 'Книгата е твърде голяма.' }, 413);
    let d;
    try { d = JSON.parse(body); } catch { return json(req, { error: 'bad json' }, 400); }
    if (!['gemini', 'cloud'].includes(d.engine)) return json(req, { error: 'bad engine' }, 400);
    if (!Array.isArray(d.items) || !d.items.length || d.items.length > 20000) return json(req, { error: 'Няма текст.' }, 400);
    for (const it of d.items) {
        if (!/^[0-9a-f]{40}$/.test(it?.key || '') || !it.text || !it.vk || !it.req) return json(req, { error: 'bad item' }, 400);
    }
    // The key that pays for the narration is the one the job was filed with
    d.apiKey = req.headers.get('X-Rz-Key');
    const id = crypto.randomUUID().replace(/-/g, '').slice(0, 20);
    const now = Date.now();
    const state = {
        id, created: now, updated: now, bookId: cleanStr(d.bookId, 60), title: cleanStr(d.title, 200), author: cleanStr(d.author, 200),
        engine: d.engine, model: cleanStr(d.model, 80), voice: cleanStr(d.voice, 80), mode: cleanStr(d.mode, 20) || 'batch',
        total: d.items.length, chars: d.items.reduce((n, it) => n + String(it.text).length, 0),
        status: 'queued', done: 0, failed: 0, batches: [], costUsd: 0, error: '', log: '',
        // auto mode: the free daily quota first, then Batch (½ price) up to this much a month
        budgetUsd: Math.max(0, Math.min(20, Number(d.budgetUsd) || 0)),
    };
    await env.AUDIO.put(`j/b/${owner}/${id}`, JSON.stringify(d), { httpMetadata: { contentType: 'application/json' } });
    await env.AUDIO.put(`j/s/${owner}/${id}`, JSON.stringify(state), { httpMetadata: { contentType: 'application/json' } });
    return json(req, state);
}

async function jobUpdate(req, env, id, owner) {
    const st = await jobState(env, id, owner);
    if (!st) return json(req, { error: 'not found' }, 404);
    let d = {};
    try { d = await req.json(); } catch { return json(req, { error: 'bad json' }, 400); }
    for (const k of STATE_FIELDS) if (k in d) st[k] = d[k];
    st.updated = Date.now();
    await env.AUDIO.put(`j/s/${owner}/${id}`, JSON.stringify(st), { httpMetadata: { contentType: 'application/json' } });
    return json(req, st);
}

async function jobs(req, env, id, sub) {
    if (!env.AUDIO) return json(req, { error: 'Сървърът няма хранилище (R2).' }, 503);
    const runner = await isRunner(req);
    const owner = runner ? (new URL(req.url).searchParams.get('o') || '').replace(/[^0-9a-f]/g, '') : await studioOwner(req);
    if (!runner && !owner) return json(req, { error: 'Нужен е Google API ключ.' }, 403);
    if (!id && req.method === 'GET') return jobsList(req, env, owner);
    if (!id && req.method === 'POST') return runner ? json(req, { error: 'method' }, 405) : jobCreate(req, env, owner);
    if (!owner) return json(req, { error: 'owner' }, 400);
    if (id && sub === '/book' && req.method === 'GET') {
        const obj = await env.AUDIO.get(`j/b/${owner}/${id}`);
        if (!obj) return json(req, { error: 'not found' }, 404);
        return new Response(obj.body, { headers: { ...cors(req), 'Content-Type': 'application/json' } });
    }
    if (id && !sub && req.method === 'GET') {
        const st = await jobState(env, id, owner);
        return st ? json(req, st) : json(req, { error: 'not found' }, 404);
    }
    if (id && !sub && req.method === 'PUT') return jobUpdate(req, env, id, owner);
    if (id && !sub && req.method === 'DELETE') {
        await env.AUDIO.delete([`j/s/${owner}/${id}`, `j/b/${owner}/${id}`]);
        return json(req, { ok: true });
    }
    return json(req, { error: 'method' }, 405);
}

// ---------- videos ----------
// Each video is paid for by the owner's Gemini key (voice, writing, scenes): a few per day.
const VIDEO_ACTIVE_MAX = 2;          // queued or being made at once, per key
const VIDEO_DAY_MAX = 6;             // requested in 24 h, per key
const VIDEO_FIELDS = ['status', 'progress', 'url', 'error', 'title', 'minutes', 'shots', 'phase', 'cost', 'languages'];
// languages the video is dubbed into (besides Bulgarian), by topic — see README (Видео → езици)
const VIDEO_LANGS = { health: ['en', 'de', 'es'], science: ['en', 'de', 'es', 'fr'], politics: ['en'], 'politics-bg': [] };

function startVideoWorkflow(env, ctx) {
    if (!env.GH_TOKEN) return;
    ctx.waitUntil(fetch(`https://api.github.com/repos/${RUNNER_REPO}/actions/workflows/video.yml/dispatches`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${env.GH_TOKEN}`, Accept: 'application/vnd.github+json', 'User-Agent': 'razkazvach-library', 'Content-Type': 'application/json' },
        body: JSON.stringify({ ref: env.GH_REF || 'main', inputs: { queue: 'true' } }),
    }).catch(() => {}));
}

async function videoList(env, owner) {
    const out = [];
    let cursor;
    do {
        const page = await env.AUDIO.list({ prefix: owner ? `v/s/${owner}/` : 'v/s/', cursor, limit: 1000 });
        for (const o of page.objects) {
            const [, , own] = o.key.split('/');
            const obj = await env.AUDIO.get(o.key);
            if (obj) out.push({ ...(await obj.json()), owner: own });
        }
        cursor = page.truncated ? page.cursor : null;
    } while (cursor);
    return out.sort((a, b) => a.created - b.created);
}

async function videos(req, env, ctx, id, sub) {
    if (!env.AUDIO) return json(req, { error: 'Сървърът няма хранилище (R2).' }, 503);
    const runner = await isRunner(req);
    const owner = runner ? (new URL(req.url).searchParams.get('o') || '').replace(/[^0-9a-f]/g, '') : await studioOwner(req);
    if (!runner && !owner) return json(req, { error: 'Нужен е Google API ключ.' }, 403);
    if (!id && req.method === 'GET') return json(req, { videos: await videoList(env, runner ? '' : owner) });
    if (!id && req.method === 'POST') {
        if (runner) return json(req, { error: 'method' }, 405);
        let d;
        try { d = await req.json(); } catch { return json(req, { error: 'bad json' }, 400); }
        // a topic may be a whole outline (lines kept): up to 8000 characters
        const topic = String(d.topic ?? '').replace(/\r/g, '').replace(/[\u0000-\u0009\u000b-\u001f]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, 8000);
        const text = String(d.text || '').slice(0, 80000).trim();
        if (!topic && text.length < 200) return json(req, { error: 'Дайте тема или текст (поне няколко изречения).' }, 400);
        const mine = await videoList(env, owner);
        if (mine.filter((v) => v.status === 'queued' || v.status === 'running').length >= VIDEO_ACTIVE_MAX) {
            return json(req, { error: `Вече се правят ${VIDEO_ACTIVE_MAX} видеа — изчакайте да станат готови.` }, 429);
        }
        if (mine.filter((v) => v.created > Date.now() - 86400_000).length >= VIDEO_DAY_MAX) {
            return json(req, { error: `Най-много ${VIDEO_DAY_MAX} видеа за 24 часа.` }, 429);
        }
        const vid = crypto.randomUUID().replace(/-/g, '').slice(0, 20);
        const now = Date.now();
        const category = VIDEO_LANGS[d.category] ? d.category : 'science';
        const languages = Array.isArray(d.languages) ? d.languages.map((x) => cleanStr(x, 5)).filter((x) => /^[a-z]{2}$/.test(x)).slice(0, 8) : VIDEO_LANGS[category];
        const request = {
            topic, text, title: cleanStr(d.title, 200), maxChars: Math.max(0, Math.min(60000, Number(d.maxChars) || 0)),
            voice: cleanStr(d.voice, 40), style: cleanStr(d.style, 40), category, languages, media: cleanMedia(d.media),
            // 'short': a vertical Short of under a minute from its own script (make-video.mjs --format short)
            format: d.format === 'short' ? 'short' : 'film',
        };
        // a topic is written first and waits for the owner's approval; a given text goes straight to video
        const phase = topic && !text ? 'script' : 'video';
        const state = {
            id: vid, created: now, updated: now, status: 'queued', phase, category, languages, title: request.title || topic.split('\n').map((l) => l.replace(/[*#_>`]+/g, '').trim()).find(Boolean)?.slice(0, 120) || text.slice(0, 80),
            topic: topic.slice(0, 200), chars: text.length, maxChars: request.maxChars, format: request.format, progress: '', url: '', error: '',
        };
        await env.AUDIO.put(`v/b/${owner}/${vid}`, JSON.stringify(request), { httpMetadata: { contentType: 'application/json' } });
        await env.AUDIO.put(`v/s/${owner}/${vid}`, JSON.stringify(state), { httpMetadata: { contentType: 'application/json' } });
        // Start the workflow now (GH_TOKEN); nothing runs on a timer
        startVideoWorkflow(env, ctx);
        return json(req, state);
    }
    if (!owner) return json(req, { error: 'owner' }, 400);
    if (sub === '/request' && req.method === 'GET') {
        if (!runner) return json(req, { error: 'forbidden' }, 403);
        const obj = await env.AUDIO.get(`v/b/${owner}/${id}`);
        return obj ? new Response(obj.body, { headers: { ...cors(req), 'Content-Type': 'application/json' } }) : json(req, { error: 'not found' }, 404);
    }
    const obj = await env.AUDIO.get(`v/s/${owner}/${id}`);
    if (!obj) return json(req, { error: 'not found' }, 404);
    // ---- the script phase ----
    // ---- again after a failure (spent credit, a broken run): from the last thing already paid for ----
    if (sub === '/retry' && req.method === 'POST') {
        if (runner) return json(req, { error: 'forbidden' }, 403);
        const st = await obj.json();
        if (st.status !== 'failed') return json(req, { error: 'Видеото не е спряло с грешка.' }, 409);
        const bodyObj = await env.AUDIO.get(`v/b/${owner}/${id}`);
        const request = bodyObj ? await bodyObj.json() : {};
        if (request.approved && String(request.text || '').length >= 200) Object.assign(st, { status: 'queued', phase: 'video', error: '', progress: '' });
        else if (String(request.script || '').length >= 200) Object.assign(st, { status: 'script', phase: 'review', error: '', progress: '' });
        else Object.assign(st, { status: 'queued', error: '', progress: '' });
        st.updated = Date.now();
        await env.AUDIO.put(`v/s/${owner}/${id}`, JSON.stringify(st), { httpMetadata: { contentType: 'application/json' } });
        if (st.status === 'queued') startVideoWorkflow(env, ctx);
        return json(req, st);
    }
    if (sub === '/script' || sub === '/approve') {
        const bodyObj = await env.AUDIO.get(`v/b/${owner}/${id}`);
        const request = bodyObj ? await bodyObj.json() : {};
        const st = await obj.json();
        const save = async () => {
            st.updated = Date.now();
            await env.AUDIO.put(`v/b/${owner}/${id}`, JSON.stringify(request), { httpMetadata: { contentType: 'application/json' } });
            await env.AUDIO.put(`v/s/${owner}/${id}`, JSON.stringify(st), { httpMetadata: { contentType: 'application/json' } });
        };
        if (sub === '/script' && req.method === 'GET') return json(req, { title: request.scriptTitle || st.title, text: request.script || '' });
        let d = {};
        try { d = await req.json(); } catch { return json(req, { error: 'bad json' }, 400); }
        const text = String(d.text || '').slice(0, 80000).trim();
        if (sub === '/script' && req.method === 'PUT') {
            if (!runner) return json(req, { error: 'forbidden' }, 403);
            request.script = text;
            request.scriptTitle = cleanStr(d.title, 200);
            // the research the script stands on (listed in the video's description)
            request.sources = (Array.isArray(d.sources) ? d.sources : []).slice(0, 40).map((s) => ({
                title: cleanStr(s?.title, 400), url: /^https:\/\/[^\s"<>]{4,300}$/.test(String(s?.url || '')) ? String(s.url) : '', note: cleanStr(s?.note, 40),
            })).filter((s) => s.title);
            Object.assign(st, { status: 'script', phase: 'review', progress: '', title: request.scriptTitle || st.title, chars: text.length, cost: Number(d.cost) || 0 });
            await save();
            return json(req, st);
        }
        if (sub === '/approve' && req.method === 'POST') {
            if (runner) return json(req, { error: 'forbidden' }, 403);
            if (st.status !== 'script') return json(req, { error: 'Няма сценарий за одобрение.' }, 409);
            if (text.length < 200) return json(req, { error: 'Текстът е твърде кратък.' }, 400);
            // the approved (perhaps edited) text is what the video is made from
            Object.assign(request, { text, title: cleanStr(d.title, 200) || request.scriptTitle || st.title, approved: true });
            if (Array.isArray(d.media)) request.media = cleanMedia(d.media);
            Object.assign(st, { status: 'queued', phase: 'video', title: request.title, chars: text.length, progress: '' });
            await save();
            startVideoWorkflow(env, ctx);
            return json(req, st);
        }
        return json(req, { error: 'method' }, 405);
    }
    if (!sub && req.method === 'GET') return new Response(obj.body, { headers: { ...cors(req), 'Content-Type': 'application/json' } });
    if (!sub && req.method === 'PUT') {
        if (!runner) return json(req, { error: 'forbidden' }, 403);
        const st = await obj.json();
        let d = {};
        try { d = await req.json(); } catch { return json(req, { error: 'bad json' }, 400); }
        for (const k of VIDEO_FIELDS) if (k in d) st[k] = typeof d[k] === 'string' ? d[k].slice(0, 2000) : d[k];
        st.updated = Date.now();
        await env.AUDIO.put(`v/s/${owner}/${id}`, JSON.stringify(st), { httpMetadata: { contentType: 'application/json' } });
        return json(req, st);
    }
    if (!sub && req.method === 'DELETE') {
        await env.AUDIO.delete([`v/s/${owner}/${id}`, `v/b/${owner}/${id}`]);
        return json(req, { ok: true });
    }
    return json(req, { error: 'method' }, 405);
}

export default {
    async fetch(req, env, ctx) {
        if (req.method === 'OPTIONS') return new Response(null, { headers: cors(req) });
        const url = new URL(req.url);
        const path = decodeURIComponent(url.pathname);
        try {
            if (path === '/health') return json(req, { ok: true, audio: !!env.AUDIO, trans: !!env.AUDIO, studio: !!env.AUDIO, videos: !!env.AUDIO });
            let m = path.match(/^\/gutenberg\/(\d{1,7})\.epub$/);
            if (m && req.method === 'GET') return gutenberg(req, m[1], ctx);
            if (path === '/proxy' && req.method === 'GET') return proxy(req, ctx);
            m = path.match(/^\/audio\/([0-9a-f]{40})$/);
            if (m) return audio(req, env, m[1]);
            if (path.startsWith('/community') && !env.AUDIO) return json(req, { error: 'Общата библиотека не е включена.' }, 503);
            if (path === '/community' && req.method === 'GET') return communityList(req, env);
            if (path === '/community' && req.method === 'POST') return communityPost(req, env);
            m = path.match(/^\/community\/([0-9a-f]{20})(\/report|\/restore)?$/);
            if (m && !m[2] && req.method === 'GET') return communityGet(req, env, m[1]);
            if (m && m[2] === '/report' && req.method === 'POST') return communityReport(req, env, m[1]);
            if (m && m[2] === '/restore' && req.method === 'POST') return communityRestore(req, env, m[1]);
            if (path === '/usage') return usage(req, env);
            m = path.match(/^\/jobs(?:\/([0-9a-f]{20})(\/book)?)?$/);
            if (m) return jobs(req, env, m[1], m[2]);
            m = path.match(/^\/videos(?:\/([0-9a-f]{20})(\/request|\/script|\/approve|\/retry)?)?$/);
            if (m) return videos(req, env, ctx, m[1], m[2]);
            m = path.match(/^\/files(?:\/([0-9a-f]{20}))?$/);
            if (m) return files(req, env, m[1]);
            m = path.match(/^\/f\/([0-9a-f]{20})(?:\/.*)?$/);
            if (m && (req.method === 'GET' || req.method === 'HEAD')) return fileGet(req, env, m[1]);
            m = path.match(/^\/trans\/(.+)$/);
            if (m) return trans(req, env, m[1]);
            return json(req, { error: 'not found' }, 404);
        } catch (e) {
            return json(req, { error: String(e?.message || e) }, 500);
        }
    },
};
