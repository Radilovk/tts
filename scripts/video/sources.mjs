// Free picture and footage sources for the video pipeline (scripts/video/make-video.mjs).
//
// Each search returns candidates in one shape:
//   { id, source, kind: 'photo'|'video', url, thumb, width, height, duration?, author, page, license, resolve? }
// (`resolve()` — when the file URL needs one more request, made only for the chosen shot.)
// Footage first: Pixabay and Pexels (key), and without a key Wikimedia Commons video (archival
// films, newsreels, microscopy, lectures — history and science), Internet Archive (public-domain
// collections only: Prelinger, FedFlix, Universal Newsreels — history), NASA video, and
// ESA/Hubble, ESA/Webb and ESO (CC BY 4.0 — space and physics). Photos (only when no footage fits): Wikimedia Commons, NASA, Openverse. With a free key (GitHub
// secret): Pixabay (PIXABAY_API_KEY — photos and videos, no attribution required, results
// kept 24 h), Pexels (PEXELS_API_KEY — attribution link to Pexels). Search parameters
// follow MoneyPrinterTurbo (harry0703/MoneyPrinterTurbo, MIT): landscape, at least the
// output size, smallest rendition that still fills it.

const UA = 'Razkazvach-video/1.0 (https://github.com/Radilovk/tts)';
const W = 1920, H = 1080;

const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
// Wikimedia answers 429 quickly to parallel clients: its requests go one at a time, ~1 per second
let commonsQueue = Promise.resolve();
function commonsJson(url) {
    const run = commonsQueue.then(() => getJson(url));
    commonsQueue = run.catch(() => {}).then(() => sleep(1100));
    return run;
}

async function getJson(url, headers = {}) {
    for (let i = 0; i < 4; i++) {
        const r = await fetch(url, { headers: { 'User-Agent': UA, ...headers } });
        if (r.status === 429) { await sleep(5000 * (i + 1)); continue; }
        if (!r.ok) throw new Error(`${new URL(url).host}: HTTP ${r.status}`);
        return r.json();
    }
    throw new Error(`${new URL(url).host}: лимит на заявките`);
}

const strip = (s) => String(s || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();

// ---- Pixabay (key) ----
// Pixabay also hosts AI-generated pictures and clips (marked isAiGenerated): never used — every
// shot must be real. Low-quality ones are skipped too.
const real = (h) => !h.isAiGenerated && !h.isLowQuality && !/\b(ai[- ]generated|midjourney|stable diffusion|dall-?e)\b/i.test(h.tags || '');
export async function pixabay(query, kind, key) {
    if (!key) return [];
    if (kind === 'video') {
        const d = await getJson(`https://pixabay.com/api/videos/?${new URLSearchParams({ key, q: query, video_type: 'film', per_page: '20', safesearch: 'true' })}`);
        return (d.hits || []).filter(real).flatMap((v) => {
            // smallest rendition that fills 1920×1080 (large is usually 4K)
            const r = Object.values(v.videos || {}).filter((x) => x?.url && x.width >= W && x.height >= H && x.width >= x.height)
                .sort((a, b) => a.width * a.height - b.width * b.height)[0];
            if (!r) return [];
            return [{
                id: `pixabay-v-${v.id}`, source: 'Pixabay', kind: 'video', url: r.url, thumb: r.thumbnail || v.videos?.tiny?.thumbnail || '',
                width: r.width, height: r.height, duration: v.duration, author: v.user || '', page: v.pageURL || '', license: 'Pixabay Content License',
            }];
        }).filter((c) => c.thumb);
    }
    const d = await getJson(`https://pixabay.com/api/?${new URLSearchParams({ key, q: query, image_type: 'photo', orientation: 'horizontal', min_width: String(W), per_page: '20', safesearch: 'true' })}`);
    return (d.hits || []).filter(real).map((h) => ({
        id: `pixabay-p-${h.id}`, source: 'Pixabay', kind: 'photo', url: h.largeImageURL, thumb: h.webformatURL || h.previewURL,
        width: h.imageWidth, height: h.imageHeight, author: h.user || '', page: h.pageURL || '', license: 'Pixabay Content License',
    }));
}

// ---- Pexels (key) ----
export async function pexels(query, kind, key) {
    if (!key) return [];
    const auth = { Authorization: key };
    if (kind === 'video') {
        const d = await getJson(`https://api.pexels.com/videos/search?${new URLSearchParams({ query, orientation: 'landscape', per_page: '15', size: 'medium' })}`, auth);
        return (d.videos || []).flatMap((v) => {
            const f = (v.video_files || []).filter((x) => x.width >= W && x.height >= H && x.width >= x.height && /mp4/.test(x.file_type || ''))
                .sort((a, b) => a.width * a.height - b.width * b.height)[0];
            if (!f) return [];
            return [{
                id: `pexels-v-${v.id}`, source: 'Pexels', kind: 'video', url: f.link, thumb: v.image,
                width: f.width, height: f.height, duration: v.duration, author: v.user?.name || '', page: v.url || '', license: 'Pexels License',
            }];
        });
    }
    const d = await getJson(`https://api.pexels.com/v1/search?${new URLSearchParams({ query, orientation: 'landscape', per_page: '15' })}`, auth);
    return (d.photos || []).filter((p) => p.width >= W).map((p) => ({
        id: `pexels-p-${p.id}`, source: 'Pexels', kind: 'photo', url: p.src?.original, thumb: p.src?.medium,
        width: p.width, height: p.height, author: p.photographer || '', page: p.url || '', license: 'Pexels License',
    }));
}

// ---- Wikimedia Commons (no key): only free licences, landscape, large enough ----
const FREE = /^(CC0|Public domain|PD|CC BY(-SA)? [\d.]+|CC BY(-SA)?$)/i;
export async function wikimedia(query) {
    const params = new URLSearchParams({
        action: 'query', format: 'json', origin: '*', generator: 'search', gsrsearch: `${query} filetype:bitmap`,
        gsrnamespace: '6', gsrlimit: '15', prop: 'imageinfo', iiprop: 'url|size|extmetadata', iiurlwidth: '640',
    });
    const d = await commonsJson(`https://commons.wikimedia.org/w/api.php?${params}`);
    return Object.values(d.query?.pages || {}).flatMap((p) => {
        const ii = p.imageinfo?.[0];
        const m = ii?.extmetadata || {};
        const lic = strip(m.LicenseShortName?.value);
        if (!ii || ii.width < W * 0.8 || ii.width < ii.height || !FREE.test(lic)) return [];
        return [{
            id: `commons-${p.pageid}`, source: 'Wikimedia Commons', kind: 'photo', url: ii.url, thumb: ii.thumburl,
            width: ii.width, height: ii.height, author: strip(m.Artist?.value).slice(0, 80), page: ii.descriptionurl, license: lic,
        }];
    });
}

// ---- Wikimedia Commons video (no key): public-domain films, newsreels, science footage ----
// The original can be a huge WebM; a transcoded rendition (≤1080p) is used when there is one.
export async function wikimediaVideo(query) {
    const params = new URLSearchParams({
        action: 'query', format: 'json', origin: '*', generator: 'search', gsrsearch: `${query} filetype:video`,
        gsrnamespace: '6', gsrlimit: '15', prop: 'videoinfo', viprop: 'url|size|derivatives|extmetadata', viurlwidth: '640',
    });
    const d = await commonsJson(`https://commons.wikimedia.org/w/api.php?${params}`);
    return Object.values(d.query?.pages || {}).flatMap((p) => {
        const v = p.videoinfo?.[0];
        const m = v?.extmetadata || {};
        const lic = strip(m.LicenseShortName?.value);
        // archival film is often 480p — still better than a still; tiny lab clips are not
        if (!v || v.height < 360 || v.width < v.height * 1.2 || !(v.duration >= 3) || !FREE.test(lic) || !v.thumburl) return [];
        const der = (v.derivatives || []).filter((x) => x.src && /webm|mp4/.test(x.type || '') && (x.height || 0) <= 1080)
            .sort((a, b) => (b.height || 0) - (a.height || 0))[0];
        const url = der?.src || (v.size < 300e6 ? v.url : '');
        if (!url) return [];
        return [{
            id: `commons-v-${p.pageid}`, source: 'Wikimedia Commons', kind: 'video', url, thumb: v.thumburl,
            width: der?.width || v.width, height: der?.height || v.height, duration: Math.round(v.duration),
            author: strip(m.Artist?.value).slice(0, 80), page: v.descriptionurl, license: lic,
        }];
    });
}

// ---- NASA video (no key): space, Earth, physics, biology on the ISS ----
// The file list is one more request (collection.json), made only for the shot that is chosen.
export async function nasaVideo(query) {
    const d = await getJson(`https://images-api.nasa.gov/search?${new URLSearchParams({ q: query, media_type: 'video', page_size: '15' })}`);
    return (d.collection?.items || []).flatMap((it) => {
        const meta = it.data?.[0] || {};
        const thumb = (it.links || []).find((l) => l.rel === 'preview')?.href;
        if (!thumb || !meta.nasa_id || !it.href) return [];
        return [{
            id: `nasa-v-${meta.nasa_id}`, source: 'NASA', kind: 'video', url: '', thumb: thumb.replace(/^http:/, 'https:'),
            width: 0, height: 0, author: meta.center || 'NASA',
            page: `https://images.nasa.gov/details/${encodeURIComponent(meta.nasa_id)}`, license: 'NASA (public domain unless noted)',
            resolve: async () => {
                const files = (await getJson(it.href.replace(/^http:/, 'https:'))).map((f) => String(f).replace(/^http:/, 'https:'));
                // medium is ~720–1080p and a sensible size; orig can be several GB
                return ['~medium.mp4', '~large.mp4', '~orig.mp4', '~mobile.mp4'].map((k) => files.find((f) => f.endsWith(k))).find(Boolean) || '';
            },
        }];
    });
}

// ---- Internet Archive (no key): public-domain film collections only ----
// Prelinger (ephemeral and industrial films), FedFlix (US government films), Universal Newsreels
// (1929–1967). Anything else on archive.org is uploaded by anyone under any label, so it is not
// searched. The thumbnail is the frame at 45% of the film — the place the shot is cut from (see
// make-video.mjs), not the title card at the start.
const ARCHIVE_COLLECTIONS = 'prelinger OR FedFlix OR universal_newsreels';
const AT = 0.45;
const seconds = (v) => {
    const p = String(v || '').split(':').map(Number);
    return p.some((x) => !Number.isFinite(x)) ? 0 : p.reduce((a, x) => a * 60 + x, 0);
};
export async function internetArchive(query) {
    const q = `(${query}) AND mediatype:movies AND collection:(${ARCHIVE_COLLECTIONS})`;
    const d = await getJson(`https://archive.org/advancedsearch.php?${new URLSearchParams({ q, 'fl[]': 'identifier', rows: '8', output: 'json' })}`);
    const ids = (d.response?.docs || []).map((x) => x.identifier).filter(Boolean);
    const items = await Promise.all(ids.map(async (id) => {
        try {
            const m = await getJson(`https://archive.org/metadata/${encodeURIComponent(id)}`);
            const files = m.files || [];
            const vid = files.filter((f) => /\.mp4$/i.test(f.name) && /h\.264|MPEG4/i.test(f.format || '') && Number(f.height || 0) <= 1080)
                .sort((a, b) => Number(b.height || 0) - Number(a.height || 0) || (/h\.264/i.test(b.format) - /h\.264/i.test(a.format)))[0];
            const duration = seconds(vid?.length);
            if (!vid || duration < 5) return null;
            const thumbs = files.filter((f) => f.format === 'Thumbnail' && /_(\d+)\.jpg$/.test(f.name))
                .map((f) => ({ name: f.name, t: Number(f.name.match(/_(\d+)\.jpg$/)[1]) }));
            const at = duration * AT;
            const th = thumbs.sort((a, b) => Math.abs(a.t - at) - Math.abs(b.t - at))[0];
            const enc = (n) => n.split('/').map(encodeURIComponent).join('/');
            return {
                id: `archive-${id}`, source: 'Internet Archive', kind: 'video', url: `https://archive.org/download/${encodeURIComponent(id)}/${enc(vid.name)}`,
                thumb: th ? `https://archive.org/download/${encodeURIComponent(id)}/${enc(th.name)}` : `https://archive.org/services/img/${encodeURIComponent(id)}`,
                width: Number(vid.width || 0), height: Number(vid.height || 0), duration: Math.round(duration),
                author: strip(m.metadata?.title).slice(0, 80), page: `https://archive.org/details/${encodeURIComponent(id)}`,
                license: /prelinger/i.test(JSON.stringify(m.metadata?.collection || '')) ? 'Public domain (Prelinger Archives)' : 'Public domain',
            };
        } catch { return null; }
    }));
    return items.filter(Boolean);
}

// ---- ESA/Hubble, ESA/Webb, ESO (no key, CC BY 4.0): space and physics footage ----
// The three sites run the same archive software: a search page lists the videos (id + title),
// and every video sits on the CDN under a fixed path. No JSON API, so the list page is read.
// Long shows with a presenter (Hubblecast, ESOcast, …) are skipped: talking heads and titles.
const SPACE_SITES = [
    { name: 'ESA/Hubble', list: 'https://esahubble.org/videos/', page: 'https://esahubble.org/videos/', cdn: 'https://cdn.esahubble.org/archives/videos' },
    { name: 'ESA/Webb', list: 'https://esawebb.org/videos/', page: 'https://esawebb.org/videos/', cdn: 'https://cdn.esawebb.org/archives/videos' },
    { name: 'ESO', list: 'https://www.eso.org/public/videos/', page: 'https://www.eso.org/public/videos/', cdn: 'https://cdn.eso.org/videos' },
];
const SHOW = /cast|episode|chasing starlight|chatting|live|interview|trailer|webinar|\bpart \d/i;
const unescape = (t) => t.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');
// one request at a time per site, ~1 s apart (they answer 429 to bursts)
const siteQueue = new Map();
function paced(host, fn) {
    const run = (siteQueue.get(host) || Promise.resolve()).then(fn);
    siteQueue.set(host, run.catch(() => {}).then(() => sleep(1200)));
    return run;
}
async function spaceSite(site, query) {
    const r = await paced(site.list, () => fetch(`${site.list}?${new URLSearchParams({ search: query })}`, { headers: { 'User-Agent': UA } }));
    if (!r.ok) throw new Error(`${new URL(site.list).host}: HTTP ${r.status}`);
    const html = await r.text();
    const out = [];
    for (const b of html.split('<div class="video-thumbnail">').slice(1)) {
        const id = b.match(/videoframe\/([a-z0-9_]+)\.jpg/)?.[1];
        const title = unescape(b.match(/data-title="([^"]*)"/)?.[1] || b.match(/alt="([^"]*)"/)?.[1] || '');
        if (!id || SHOW.test(title) || /^(hubblecast|cs\d|esocast|webbcast)/.test(id)) continue;
        out.push({
            id: `${site.name}-${id}`, source: site.name, kind: 'video', url: '', thumb: `${site.cdn}/videoframe/${id}.jpg`,
            width: 1920, height: 1080, author: `${site.name}${title ? ` — ${title.slice(0, 70)}` : ''}`, page: `${site.page}${id}/`,
            license: `CC BY 4.0 (${site.name})`,
            // the first rendition that exists: 1080p, then the smaller ones
            resolve: async () => {
                for (const path of [`hd_1080p25_screen/${id}.mp4`, `hd_and_apple/${id}.m4v`, `medium_podcast/${id}.m4v`, `medium_podcast/${id}.mp4`]) {
                    const h = await fetch(`${site.cdn}/${path}`, { method: 'HEAD', headers: { 'User-Agent': UA } }).catch(() => null);
                    if (h?.ok) return `${site.cdn}/${path}`;
                }
                return '';
            },
        });
        if (out.length >= 10) break;
    }
    return out;
}
export const esaHubble = (q) => spaceSite(SPACE_SITES[0], q);
export const esaWebb = (q) => spaceSite(SPACE_SITES[1], q);
export const eso = (q) => spaceSite(SPACE_SITES[2], q);

// ---- NASA Image and Video Library (no key): space, Earth, science ----
export async function nasa(query) {
    const d = await getJson(`https://images-api.nasa.gov/search?${new URLSearchParams({ q: query, media_type: 'image', page_size: '15' })}`);
    return (d.collection?.items || []).flatMap((it) => {
        const meta = it.data?.[0] || {};
        const thumb = (it.links || []).find((l) => l.rel === 'preview')?.href;
        if (!thumb || !meta.nasa_id) return [];
        return [{
            id: `nasa-${meta.nasa_id}`, source: 'NASA', kind: 'photo',
            url: `https://images-assets.nasa.gov/image/${encodeURIComponent(meta.nasa_id)}/${encodeURIComponent(meta.nasa_id)}~orig.jpg`,
            thumb, width: 0, height: 0, author: meta.photographer || meta.center || 'NASA',
            page: `https://images.nasa.gov/details/${encodeURIComponent(meta.nasa_id)}`, license: 'NASA (public domain unless noted)',
        }];
    });
}

// ---- Openverse (no key): free-licensed images from many collections ----
export async function openverse(query) {
    const d = await getJson(`https://api.openverse.org/v1/images/?${new URLSearchParams({ q: query, license_type: 'commercial', aspect_ratio: 'wide', size: 'large', page_size: '15' })}`);
    return (d.results || []).filter((r) => !r.width || r.width >= W * 0.8).map((r) => ({
        id: `openverse-${r.id}`, source: `Openverse/${r.source || r.provider || ''}`, kind: 'photo', url: r.url, thumb: r.thumbnail || r.url,
        width: r.width || 0, height: r.height || 0, author: r.creator || '', page: r.foreign_landing_url || '', license: `${(r.license || '').toUpperCase()} ${r.license_version || ''}`.trim(),
    }));
}

// Archives describe their films in words, not in stock-site tags: "ww1 soldiers trench" finds
// nothing on Wikimedia Commons or Internet Archive, "world war soldiers trench" finds a dozen.
// Stock words that mean "old" ("vintage") are dropped — an archive film is old by itself.
function archiveQuery(q) {
    const s = String(q).replace(/\bww\s?(?:1|i)\b|\bwwi\b|\bfirst world war\b/gi, 'world war')
        .replace(/\bww\s?(?:2|ii)\b|\bwwii\b/gi, 'world war II')
        .replace(/\b(vintage|old|retro|historical|archival)\b/gi, ' ').replace(/\s+/g, ' ').trim();
    return s || q;
}

// Every source that fits the scene's field, for one query; a failing source is skipped (logged).
// Space archives only for space and physics; old public-domain films not for space or maths.
const SPACE_FIELDS = /space|physics|astronomy/i;
export async function searchAll(query, kind, keys, log = () => {}, field = '') {
    const space = SPACE_FIELDS.test(field);
    const archive = !/space|math/i.test(field);
    const jobs = kind === 'video'
        ? [['Pixabay', () => pixabay(query, 'video', keys.pixabay)], ['Pexels', () => pexels(query, 'video', keys.pexels)],
            ['Wikimedia video', () => wikimediaVideo(archiveQuery(query))],
            ...(archive ? [['Internet Archive', () => internetArchive(archiveQuery(query))]] : []),
            ['NASA video', () => nasaVideo(query)],
            ...(space ? [['ESA/Hubble', () => esaHubble(query)], ['ESA/Webb', () => esaWebb(query)], ['ESO', () => eso(query)]] : [])]
        : [['Pixabay', () => pixabay(query, 'photo', keys.pixabay)], ['Pexels', () => pexels(query, 'photo', keys.pexels)],
            ['Wikimedia', () => wikimedia(archiveQuery(query))], ['NASA', () => nasa(query)], ['Openverse', () => openverse(query)]];
    const out = await Promise.all(jobs.map(async ([name, fn]) => {
        try { return await fn(); } catch (e) { log(`  ${name}: ${e.message}`); return []; }
    }));
    // Interleaved, one from each source in turn: the caller keeps the first dozen, and a flat
    // list gave all of them to the first source (a test video came out 100% Pixabay — no
    // archive film at all for a WW1 story)
    const mixed = [];
    for (let i = 0; out.some((l) => i < l.length); i++) for (const l of out) if (l[i]) mixed.push(l[i]);
    return mixed;
}
