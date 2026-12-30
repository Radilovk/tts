// Free picture and footage sources for the video pipeline (scripts/video/make-video.mjs).
//
// Each search returns candidates in one shape:
//   { id, source, kind: 'photo'|'video', url, thumb, width, height, duration?, author, page, license, resolve? }
// (`resolve()` — when the file URL needs one more request, made only for the chosen shot.)
// Footage first: Pixabay and Pexels (key), and without a key Wikimedia Commons video (archival
// films, newsreels, microscopy, lectures — history and science), Internet Archive (public-domain
// collections only: Prelinger, FedFlix, Universal Newsreels — history), NASA video, and
// ESA/Hubble, ESA/Webb and ESO (CC BY 4.0 — space and physics), Europeana (period film, key).
// Photos (only when no footage fits): Wikimedia Commons, NASA, Library of Congress, Europeana,
// Smithsonian (key), Openverse. Europeana (EUROPEANA_API_KEY) and Smithsonian (SMITHSONIAN_API_KEY,
// api.data.gov) keys are free. With a free key (GitHub
// secret): Pixabay (PIXABAY_API_KEY — photos and videos, no attribution required, results
// kept 24 h), Pexels (PEXELS_API_KEY — attribution link to Pexels). Search parameters
// follow MoneyPrinterTurbo (harry0703/MoneyPrinterTurbo, MIT): landscape, at least the
// output size, smallest rendition that still fills it.

import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const UA = 'Razkazvach-video/1.0 (https://github.com/Radilovk/tts)';
const W = 1920, H = 1080;
// A Short (make-video.mjs --format short) is upright, 1080×1920: the stock search asks for upright
// photos and clips, and a clip fills the frame when it is at least that tall (an upright one, or a 4K
// wide one whose middle is cut out) — a 1080p wide clip would be blown up almost twice
let UPRIGHT = false;
export function setUpright(on) { UPRIGHT = !!on; }
// (upright: a clip at least 1440 tall — a 1440p or 4K wide clip cropped to the middle is still sharp enough
// in motion; asking for full 1920 left a Short with 4 clips of 24 shots)
const fills = (x) => (UPRIGHT ? x.height >= 1440 && x.width >= x.height * 9 / 16 : x.width >= W && x.height >= H && x.width >= x.height);

const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
// Wikimedia answers 429 to bursts: its requests go one at a time, ~0.4 s apart; a 429 slows
// the pace (up to 2 s apart) for the rest of the run
let commonsQueue = Promise.resolve();
let commonsGap = 400;
function commonsJson(url) {
    const run = commonsQueue.then(() => getJson(url).catch((e) => { if (/429|лимит/.test(e.message)) commonsGap = Math.min(2000, commonsGap * 2); throw e; }));
    commonsQueue = run.catch(() => {}).then(() => sleep(commonsGap));
    return run;
}

// Pixabay allows 100 requests a minute per key: at most 90 are sent in any 60 s
const pixabayTimes = [];
async function pixabayTurn() {
    for (;;) {
        const now = Date.now();
        while (pixabayTimes.length && now - pixabayTimes[0] > 60_000) pixabayTimes.shift();
        if (pixabayTimes.length < 90) { pixabayTimes.push(now); return; }
        await sleep(60_000 - (now - pixabayTimes[0]) + 50);
    }
}

async function getJson(url, headers = {}, tries = 4) {
    for (let i = 0; i < tries; i++) {
        const r = await fetch(url, { headers: { 'User-Agent': UA, ...headers }, signal: AbortSignal.timeout(20000) });
        if (r.status === 429) { if (i + 1 < tries) await sleep(5000 * (i + 1)); continue; }
        if (!r.ok) throw new Error(`${new URL(url).host}: HTTP ${r.status}`);
        const j = await r.json();
        // Wikimedia says "too busy" with a 200 and an error in the body (a check lost Andrew Carnegie's
        // portraits to one: an empty answer read as "no such person") — wait and ask again
        const code = String(j?.error?.code || '');
        if (/busy|ratelimit|maxlag|toomany|overload|readonly/i.test(code)) { await sleep((process.env.REPLAY === 'replay' ? 50 : 4000) * (i + 1)); continue; }
        if (code) throw new Error(`${new URL(url).host}: ${code}`);
        return j;
    }
    throw new Error(`${new URL(url).host}: лимит на заявките`);
}

const strip = (s) => String(s || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();

// ---- Pixabay (key) ----
// Pixabay also hosts AI-generated pictures and clips (marked isAiGenerated): never used — every
// shot must be real. Low-quality ones are skipped too.
const real = (h) => !h.isAiGenerated && !h.isLowQuality && !/\b(ai[- ]generated|midjourney|stable diffusion|dall-?e)\b/i.test(h.tags || '');
export async function pixabay(query, kind, key, perPage = 20) {
    if (!key) return [];
    await pixabayTurn();
    if (kind === 'video') {
        const d = await getJson(`https://pixabay.com/api/videos/?${new URLSearchParams({ key, q: query, video_type: 'film', per_page: String(perPage), safesearch: 'true' })}`);
        return (d.hits || []).filter(real).flatMap((v) => {
            // smallest rendition that fills 1920×1080 (large is usually 4K)
            const r = Object.values(v.videos || {}).filter((x) => x?.url && fills(x))
                .sort((a, b) => a.width * a.height - b.width * b.height)[0];
            if (!r) return [];
            return [{
                id: `pixabay-v-${v.id}`, source: 'Pixabay', kind: 'video', url: r.url, thumb: r.thumbnail || v.videos?.tiny?.thumbnail || '',
                width: r.width, height: r.height, duration: v.duration, author: v.user || '', page: v.pageURL || '', license: 'Pixabay Content License',
                tags: v.tags || '',
            }];
        }).filter((c) => c.thumb);
    }
    const d = await getJson(`https://pixabay.com/api/?${new URLSearchParams({ key, q: query, image_type: 'photo', orientation: UPRIGHT ? 'vertical' : 'horizontal', ...(UPRIGHT ? { min_height: String(W) } : { min_width: String(W) }), per_page: '20', safesearch: 'true' })}`);
    return (d.hits || []).filter(real).map((h) => ({
        id: `pixabay-p-${h.id}`, source: 'Pixabay', kind: 'photo', url: h.largeImageURL, thumb: h.webformatURL || h.previewURL,
        width: h.imageWidth, height: h.imageHeight, author: h.user || '', page: h.pageURL || '', license: 'Pixabay Content License',
    }));
}

// ---- Unsplash (key: UNSPLASH_ACCESS_KEY, the Access Key only; "Client-ID" in the header) ----
// Strong photographs. A new app may make 50 requests an hour (5000 once Unsplash approves it), so a
// run asks it at most UNSPLASH_MAX times: the photo searches (a still subject, the Eye's second search),
// not every scene. Each photo a film uses is reported to Unsplash (their rule: trackUnsplash below).
// AI-generated pictures are not in Unsplash's search (their policy); license: the Unsplash License.
const UNSPLASH_MAX = 40;
let unsplashCalls = 0;
export async function unsplash(query, key) {
    if (!key || unsplashCalls >= UNSPLASH_MAX) return [];
    unsplashCalls++;
    const d = await getJson(`https://api.unsplash.com/search/photos?${new URLSearchParams({ query, per_page: '20', orientation: UPRIGHT ? 'portrait' : 'landscape', content_filter: 'high' })}`, { Authorization: `Client-ID ${key}`, 'Accept-Version': 'v1' });
    return (d.results || []).filter((p) => (UPRIGHT ? p.height >= W : p.width >= W) && p.urls?.raw).map((p) => ({
        id: `unsplash-${p.id}`, source: 'Unsplash', kind: 'photo', url: `${p.urls.raw}&w=2560&q=85&fm=jpg`, thumb: p.urls.small || p.urls.thumb,
        width: p.width, height: p.height, author: p.user?.name || '', page: p.links?.html || '', license: 'Unsplash License',
        track: p.links?.download_location || '', tags: String(p.alt_description || p.description || ''),
    }));
}
// a photo the film uses: Unsplash counts it as a download (required by their API guidelines)
export async function trackUnsplash(asset, key) {
    if (!key || !asset?.track || unsplashCalls >= UNSPLASH_MAX + 20) return;
    unsplashCalls++;
    try { await getJson(asset.track, { Authorization: `Client-ID ${key}`, 'Accept-Version': 'v1' }); } catch {}
}

// ---- Coverr (key: COVERR_API_KEY, in the x-api-key header) ----
// Good stock clips. A demo key may make 50 requests an hour, so a run asks it at most COVERR_MAX times —
// the film's key moments and the Eye's second search, not every scene. No AI-generated clips, no
// vertical ones. A clip a film uses is reported (PATCH …/stats/downloads, Coverr's condition of API
// access). Demo keys must credit Coverr: the credits say "Video on Coverr". The file links are signed
// until midnight UTC: a plan is rendered the same day.
const COVERR_MAX = 40;
let coverrCalls = 0;
export async function coverr(query, key) {
    if (!key || coverrCalls >= COVERR_MAX) return [];
    // Coverr's search needs every word to match: "person daydreaming" found nothing, "daydreaming" does —
    // so a term with no hits is asked again shorter: its last two words, then its longest word
    const words = String(query).split(/\s+/).filter(Boolean);
    const tries = [...new Set([query, words.slice(-2).join(' '), [...words].sort((a, b) => b.length - a.length)[0]].filter(Boolean))];
    let d = { hits: [] };
    for (const t of tries) {
        if (coverrCalls >= COVERR_MAX) break;
        coverrCalls++;
        const q = new URLSearchParams({ query: t, page_size: '20', urls: 'true' });
        q.append('filter', '-is_ai_generated:true');
        q.append('filter', 'is_vertical:false');
        // (a demo key's hour is shared by every run in it: "403 Exceeded query limit" — then no more asking)
        try { d = await getJson(`https://api.coverr.co/videos?${q}`, { 'x-api-key': key }); }
        catch (e) { if (/403|429/.test(e.message)) coverrCalls = Infinity; throw e; }
        if (d.hits?.length) break;
    }
    return (d.hits || []).filter((v) => v.urls?.mp4 && !v.is_vertical && !v.is_ai_generated && (v.max_width || W) >= W).map((v) => ({
        id: `coverr-${v.id}`, source: 'Coverr', kind: 'video', url: v.urls.mp4, thumb: v.poster || v.thumbnail,
        width: v.max_width || 0, height: v.max_height || 0, duration: v.duration || 0, author: 'Coverr', page: 'https://coverr.co',
        license: 'Coverr License (video on Coverr)', tags: (v.tags || []).join(', '), track: `https://api.coverr.co/videos/${v.id}/stats/downloads`,
    }));
}
export async function trackCoverr(asset, key) {
    if (!key || !asset?.track || coverrCalls >= COVERR_MAX + 8) return;
    coverrCalls++;
    try { await fetch(asset.track, { method: 'PATCH', headers: { 'x-api-key': key, 'User-Agent': UA }, signal: AbortSignal.timeout(20000) }); } catch {}
}

// ---- Pexels (key) ----
export async function pexels(query, kind, key) {
    if (!key) return [];
    const auth = { Authorization: key };
    if (kind === 'video') {
        const d = await getJson(`https://api.pexels.com/videos/search?${new URLSearchParams({ query, orientation: UPRIGHT ? 'portrait' : 'landscape', per_page: '15', size: 'medium' })}`, auth);
        return (d.videos || []).flatMap((v) => {
            const f = (v.video_files || []).filter((x) => fills(x) && /mp4/.test(x.file_type || ''))
                .sort((a, b) => a.width * a.height - b.width * b.height)[0];
            if (!f) return [];
            return [{
                id: `pexels-v-${v.id}`, source: 'Pexels', kind: 'video', url: f.link, thumb: v.image,
                width: f.width, height: f.height, duration: v.duration, author: v.user?.name || '', page: v.url || '', license: 'Pexels License',
            }];
        });
    }
    const d = await getJson(`https://api.pexels.com/v1/search?${new URLSearchParams({ query, orientation: UPRIGHT ? 'portrait' : 'landscape', per_page: '15' })}`, auth);
    return (d.photos || []).filter((p) => (UPRIGHT ? p.height >= W : p.width >= W)).map((p) => ({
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
    const d = await getJson(`https://archive.org/advancedsearch.php?${new URLSearchParams({ q, 'fl[]': 'identifier', rows: '5', output: 'json' })}`);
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

// ---- Europeana (EUROPEANA_API_KEY, free): Europe's archives, libraries and museums ----
// Period film (e.g. the German Federal Archives' WWI reels as plain MP4) and photographs. Only
// public domain, CC0 and CC BY: a share-alike or non-commercial item would bind the whole video.
// Only direct files (a link to Vimeo or a viewer page cannot be cut).
const OPEN_RIGHTS = /publicdomain\/(mark|zero)|licenses\/by\/\d/;
const RIGHTS_NAME = (r) => /publicdomain\/mark/.test(r) ? 'Public domain' : /publicdomain\/zero/.test(r) ? 'CC0' : `CC BY ${r.match(/by\/([\d.]+)/)?.[1] || ''}`.trim();
export async function europeana(query, kind, key) {
    if (!key) return [];
    const p = new URLSearchParams({ wskey: key, query, media: 'true', reusability: 'open', qf: `TYPE:${kind === 'video' ? 'VIDEO' : 'IMAGE'}`, rows: '15', profile: 'rich' });
    const d = await getJson(`https://api.europeana.eu/record/v2/search.json?${p}`);
    return (d.items || []).flatMap((it) => {
        // (an IIIF image comes as a 512-px preview: ask for the full size)
        const url = String(it.edmIsShownBy?.[0] || '').replace(/^http:/, 'https:').replace(/(iiif.*\/full\/)\d+,\d*\//, '$1max/');
        const rights = String(it.rights?.[0] || '');
        if (!url || !OPEN_RIGHTS.test(rights)) return [];
        if (kind === 'video' ? !/\.(mp4|m4v|mov|webm)(\?|$)/i.test(url) : !/\.(jpe?g|png|tiff?)(\?|$)|\/iiif\//i.test(url)) return [];
        const title = strip(it.dcTitleLangAware?.en?.[0] || it.title?.[0] || '').slice(0, 80);
        return [{
            id: `europeana-${it.id}`, source: 'Europeana', kind, url,
            thumb: it.edmPreview?.[0] || url, width: 0, height: 0,
            author: [it.dataProvider?.[0], title].filter(Boolean).join(' — ').slice(0, 120),
            page: String(it.guid || '').replace(/\?.*$/, ''), license: RIGHTS_NAME(rights),
        }];
    });
}

// ---- Wellcome Collection (no key): medicine and life science — micrographs (neurons, cells,
// tissues), anatomy, the history of medicine. CC BY, CC0 and public domain only. ----
// (every word must match: "neurons firing" finds nothing, "neurons" finds plenty — fewer words then)
export async function wellcome(query) {
    const w = String(query).split(/\s+/).filter(Boolean);
    let d = {};
    for (const q of [...new Set([w.join(' '), w.slice(0, 2).join(' '), w[0]])].filter(Boolean)) {
        const p = new URLSearchParams({ query: q, 'locations.license': 'cc-by,cc-0,pdm', pageSize: '20', include: 'source.contributors' });
        d = await getJson(`https://api.wellcomecollection.org/catalogue/v2/images?${p}`);
        if ((d.results || []).length >= 4) break;
    }
    return (d.results || []).flatMap((r) => {
        const loc = (r.locations || []).find((l) => /iiif\.wellcomecollection\.org\/image\//.test(l.url || ''));
        if (!loc || (r.aspectRatio && r.aspectRatio < 0.75)) return [];
        const base = loc.url.replace(/\/info\.json$/, '');
        const lic = loc.license?.id || '';
        const who = r.source?.contributors?.[0]?.agent?.label || 'Wellcome Collection';
        return [{
            id: `wellcome-${r.id}`, source: 'Wellcome Collection', kind: 'photo', url: `${base}/full/1920,/0/default.jpg`, thumb: `${base}/full/400,/0/default.jpg`,
            width: 0, height: 0, author: [who, strip(r.source?.title)].filter(Boolean).join(' — ').slice(0, 120),
            page: `https://wellcomecollection.org/works/${r.source?.id || ''}`, license: lic === 'cc-by' ? 'CC BY 4.0' : lic === 'cc-0' ? 'CC0' : 'Public domain',
        }];
    });
}

// ---- Library of Congress (no key): historical photographs with no known restrictions ----
// Stereo cards (two pictures side by side) are skipped.
export async function libraryOfCongress(query) {
    const p = new URLSearchParams({ q: query, fo: 'json', c: '15', fa: 'online-format:image|access-restricted:false' });
    const d = await getJson(`https://www.loc.gov/photos/?${p}`);
    return (d.results || []).flatMap((r) => {
        const adv = [].concat(r.rights_advisory || r.item?.rights_advisory || []).join(' ');
        const imgs = (r.image_url || []).filter((u) => !/\/stereo\//.test(u));
        if (!imgs.length || !/no known restrictions/i.test(adv)) return [];
        const best = imgs[imgs.length - 1];
        const [w, h] = [Number(best.match(/[#&]w=(\d+)/)?.[1] || 0), Number(best.match(/[#&]h=(\d+)/)?.[1] || 0)];
        return [{
            id: `loc-${r.id}`, source: 'Library of Congress', kind: 'photo', url: best.replace(/#.*$/, ''),
            thumb: imgs[0].replace(/#.*$/, ''), width: w, height: h, author: strip(r.title).slice(0, 80),
            page: String(r.id || '').replace(/^http:/, 'https:'), license: 'No known restrictions (Library of Congress)',
        }];
    });
}

// ---- Smithsonian Open Access (SMITHSONIAN_API_KEY, free from api.data.gov): CC0 images ----
// Science, natural history, medicine, the history of technology.
export async function smithsonian(query, key) {
    if (!key) return [];
    const p = new URLSearchParams({ q: `${query} AND online_media_type:Images`, api_key: key, rows: '15' });
    const d = await getJson(`https://api.si.edu/openaccess/api/v1.0/search?${p}`);
    return (d.response?.rows || []).flatMap((r) => {
        const dn = r.content?.descriptiveNonRepeating || {};
        const m = (dn.online_media?.media || []).find((x) => x.type === 'Images' && x.usage?.access === 'CC0');
        if (!m) return [];
        const big = (m.resources || []).find((x) => /high-resolution jpeg/i.test(x.label || ''))?.url || m.content;
        if (!big) return [];
        return [{
            id: `si-${r.id}`, source: 'Smithsonian', kind: 'photo', url: big, thumb: m.thumbnail || big, width: 0, height: 0,
            author: [dn.data_source, strip(r.title)].filter(Boolean).join(' — ').slice(0, 120),
            page: dn.record_link || `https://collections.si.edu/search/detail/${encodeURIComponent(r.id)}`, license: 'CC0 (Smithsonian Open Access)',
        }];
    });
}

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
// Without a key it allows few searches a day from one address, and a build machine's address is shared: once it says
// "too many", waiting does not help (77 refusals of 50 s each in one film). So it is asked once, without waiting.
export async function openverse(query) {
    const d = await getJson(`https://api.openverse.org/v1/images/?${new URLSearchParams({ q: query, license_type: 'commercial', aspect_ratio: UPRIGHT ? 'tall' : 'wide', size: 'large', page_size: '15' })}`, {}, 1);
    return (d.results || []).filter((r) => !r.width || (UPRIGHT ? r.height >= W * 0.8 : r.width >= W * 0.8)).map((r) => ({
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

// Every source that fits the scene, for one query; a failing source is skipped (logged).
// Space archives only for space and physics; old public-domain film (Internet Archive, Commons
// video) for scenes set in a past era — a timeless shot (cells, a heart, a lab) is found in stock.
// Results are cached for the run: scenes of one film repeat their search terms a lot.
const SPACE_FIELDS = /space|physics|astronomy/i;
const cache = new Map();
const FAST_LIMIT = 8000;
const BIO_FIELDS = /biolog|medic|neuro|health|nutrition|anatom|cell|physiolog|dermat|genetic|immun|psycholog/i;
export function searchAll(query, kind, keys, log = () => {}, field = '', era = '') {
    const k = `${kind}|${field}|${era ? 'era' : ''}|${keys.skipStock ? 'arch' : ''}|${keys.stockOnly ? 'stock' : ''}|${query.toLowerCase()}`;
    if (!cache.has(k)) cache.set(k, searchAllNow(query, kind, keys, log, field, era));
    return cache.get(k);
}
// A library that has refused once is not asked again in this film (the next film asks it anew); one that does not answer,
// after two times. Never Pixabay and Pexels: most of a film's clips are theirs, and their limit passes in a minute.
const closed = new Map();
const MAIN = /^(Pixabay|Pexels)$/;
async function searchAllNow(query, kind, keys, log, field, era) {
    // the fast mode: Pixabay, 50 results per search (one search feeds a shared pool)
    // (+ for a scene set in a past era: Europeana and Internet Archive film, Europeana photographs —
    // Pixabay has almost no period footage; an archive slower than 8 s is skipped for that term)
    if (keys.stockOnly) {
        if (kind !== 'video') return [];
        const past = !!era && !/^any$/i.test(era);
        const aq = archiveQuery(query);
        const within = (p) => Promise.race([p.catch(() => []), sleep(FAST_LIMIT).then(() => [])]);
        const lists = await Promise.all([
            BIO_FIELDS.test(field) ? within(wellcome(query)) : [],
            past ? within(europeana(aq, 'video', keys.europeana)) : [],
            past ? within(internetArchive(aq)) : [],
            past ? within(europeana(aq, 'photo', keys.europeana)) : [],
            pixabay(query, 'video', keys.pixabay, 50).catch((e) => { log(`  Pixabay: ${e.message}`); return []; }),
            // photos for every scene too: a fitting photo that moves beats a clip that only
            // shares a keyword (the owner's choice: more moving photos when they fit)
            pixabay(query, 'photo', keys.pixabay).catch(() => []),
        ]);
        const mixed = [];
        for (let i = 0; lists.some((l) => i < l.length); i++) for (const l of lists) if (l[i]) mixed.push(l[i]);
        return mixed;
    }
    const space = SPACE_FIELDS.test(field);
    const past = !!era && !/^any$/i.test(era);
    const archive = past || /history|society/i.test(field);
    const jobs = kind === 'video'
        // skipStock: only the archives for this term (Pixabay's 100 searches a minute are kept for the first term)
        ? [...(keys.skipStock ? [] : [['Pixabay', () => pixabay(query, 'video', keys.pixabay)], ['Pexels', () => pexels(query, 'video', keys.pexels)]]),
            ...(keys.coverr && !keys.skipStock ? [['Coverr', () => coverr(query, keys.coverr)]] : []),
            ...(archive || !keys.pixabay ? [['Wikimedia video', () => wikimediaVideo(archiveQuery(query))]] : []),
            ...(archive ? [['Internet Archive', () => internetArchive(archiveQuery(query))], ['Europeana', () => europeana(archiveQuery(query), 'video', keys.europeana)]] : []),
            ...(space || !keys.pixabay ? [['NASA video', () => nasaVideo(query)]] : []),
            ...(space ? [['ESA/Hubble', () => esaHubble(query)], ['ESA/Webb', () => esaWebb(query)], ['ESO', () => eso(query)]] : [])]
        : [...(keys.skipStock ? [] : [['Pixabay', () => pixabay(query, 'photo', keys.pixabay)], ['Pexels', () => pexels(query, 'photo', keys.pexels)]]),
            ...(keys.unsplash ? [['Unsplash', () => unsplash(query, keys.unsplash)]] : []),
            ['Wikimedia', () => wikimedia(archiveQuery(query))], ...(space ? [['NASA', () => nasa(query)]] : []),
            ...(archive ? [['Europeana', () => europeana(archiveQuery(query), 'photo', keys.europeana)], ['Library of Congress', () => libraryOfCongress(archiveQuery(query))]] : []),
            ...(keys.smithsonian && !space ? [['Smithsonian', () => smithsonian(query, keys.smithsonian)]] : []),
            ...(BIO_FIELDS.test(field) ? [['Wellcome', () => wellcome(query)]] : []),
            ['Openverse', () => openverse(query)]];
    const out = await Promise.all(jobs.map(async ([name, fn]) => {
        if ((closed.get(name) || 0) >= 2) return [];
        try { return await fn(); } catch (e) {
            const was = closed.get(name) || 0, n = MAIN.test(name) ? 0 : was + (/лимит/.test(e.message) ? 2 : 1);
            closed.set(name, n);
            if (was < 2) log(`  ${name}: ${e.message}${n >= 2 ? ' — не се търси повече там до края на филма' : ''}`);
            return [];
        }
    }));
    // Interleaved, one from each source in turn: the caller keeps the first dozen, and a flat
    // list gave all of them to the first source (a test video came out 100% Pixabay — no
    // archive film at all for a WW1 story)
    const mixed = [];
    for (let i = 0; out.some((l) => i < l.length); i++) for (const l of out) if (l[i]) mixed.push(l[i]);
    return mixed;
}

// ---- The exact thing (Wikidata + Wikimedia Commons, no key) ----
// When the narration names one real, specific thing — a person, a building, a coin, a book, an
// event, a species — the film shows THAT thing, not something like it. Wikidata gives the thing
// one id; Commons files are tied to it by the editors themselves: its main image (P18), its video
// (P10), files marked "depicts" it (P180) and its own category (P373). A file "depicts" the
// person only if someone looked and said so — no guessing from a keyword. Free licences only.
// → { id, label, description, years, items: [candidate…] } or null (nothing certain)
const WD = 'https://www.wikidata.org';
// nationalities and small words: weak evidence for which namesake is meant
const WEAK_WORD = /^(?!\p{L}*(ician|orian|edian|arian|ologian|ardian)$)(and|the|for|from|who|was|born|former|\p{L}+(an|ish|ese|ch|ic|i))$/u;
const words = (t) => new Set(String(t || '').toLowerCase().match(/\p{L}{3,}/gu) || []);
async function commonsFiles(params, kind, main = false) {
    const video = kind === 'video';
    const p = new URLSearchParams({
        action: 'query', format: 'json', origin: '*', ...params,
        prop: video ? 'videoinfo' : 'imageinfo',
        [video ? 'viprop' : 'iiprop']: video ? 'url|size|derivatives|extmetadata' : 'url|size|extmetadata|mime',
        [video ? 'viurlwidth' : 'iiurlwidth']: '640',
    });
    const d = await commonsJson(`https://commons.wikimedia.org/w/api.php?${p}`);
    return Object.values(d.query?.pages || {}).flatMap((pg) => {
        const ii = (video ? pg.videoinfo : pg.imageinfo)?.[0];
        const m = ii?.extmetadata || {};
        const lic = strip(m.LicenseShortName?.value);
        if (!ii || !FREE.test(lic) || !ii.thumburl) return [];
        const base = { source: 'Wikimedia Commons', thumb: ii.thumburl, author: strip(m.Artist?.value).slice(0, 80), page: ii.descriptionurl, license: lic, title: pg.title, exact: true };
        if (video) {
            if (!(ii.duration >= 3) || ii.height < 240) return [];
            const der = (ii.derivatives || []).filter((x) => x.src && /webm|mp4/.test(x.type || '') && (x.height || 0) <= 1080).sort((a, b) => (b.height || 0) - (a.height || 0))[0];
            const url = der?.src || (ii.size < 300e6 ? ii.url : '');
            return url ? [{ ...base, id: `commons-v-${pg.pageid}`, kind: 'video', url, width: der?.width || ii.width, height: der?.height || ii.height, duration: Math.round(ii.duration) }] : [];
        }
        // a portrait or a coin is often small or upright: shown whole (render.mjs, "fit"), so only
        // too small to look sharp is skipped; drawings of the thing (svg) and scans of pages are not photos
        // (the thing's own main image may be smaller: often the only portrait there is)
        const [big, small] = main ? [500, 300] : [700, 380];
        if (!/jpeg|png|tiff|webp/.test(ii.mime || '') || Math.max(ii.width, ii.height) < big || Math.min(ii.width, ii.height) < small) return [];
        if (NOT_A_PICTURE.test(pg.title)) return [];
        // the original (Commons serves only its own thumbnail sizes: a 3000-px one answered 400)
        if (ii.size > 50e6) return [];
        return [{ ...base, id: `commons-${pg.pageid}`, kind: 'photo', url: ii.url, width: ii.width, height: ii.height }];
    });
}
// maps, newspaper pages, signatures, coats of arms, diagrams: words and lines, not the thing
const NOT_A_PICTURE = /\b(map|maps|karte|carte|mapa|newspaper|daily|gazette|journal|signature|autograph|coat of arms|logo|flag of|diagram|chart|graph|plan of|infographic|stamp of|title page|page \d)\b/i;
// a Wikidata item that is not the thing itself: an edition, a namesake, a disambiguation page
const NOT_THE_THING = /\b(edition|disambiguation|family name|given name|surname|scholarly article|wikimedia (list|category|template))\b/i;
const titlesParam = (names) => ({ titles: names.map((n) => `File:${n}`).join('|') });
const entityCache = new Map();
// names whose lookup FAILED (a network or service error — not "no such thing"): the run reports them
export const entityErrors = new Set();
// names found only through a backup (Commons by name: Wikidata did not answer)
export const entityFallbacks = new Set();
// What earlier runs found (a file kept between runs — the workflow's cache): when every service
// fails this time, the thing is shown as it was found before, never left without its picture.
// { "<name|type>": { at: ISO date, e: { …entityMedia result } } } — 120 days
let stored = {}, storedFile = '';
export function loadEntityStore(file) {
    storedFile = file || '';
    stored = {};
    try { if (storedFile && existsSync(storedFile)) stored = JSON.parse(readFileSync(storedFile, 'utf8')); } catch { stored = {}; }
    const old = Date.now() - 120 * 864e5;
    for (const [k, v] of Object.entries(stored)) if (!(Date.parse(v.at) > old)) delete stored[k];
    return Object.keys(stored).length;
}
export function saveEntityStore() {
    if (!storedFile) return;
    try { mkdirSync(dirname(storedFile), { recursive: true }); writeFileSync(storedFile, JSON.stringify(stored)); } catch {}
}
export function entityMedia(name, hint = '', log = () => {}, type = '') {
    const k = `${name}|${hint}|${type}`.toLowerCase(), sk = `${name}|${type}`.toLowerCase();
    if (!entityCache.has(k)) entityCache.set(k, entityMediaNow(name, hint, type).then((e) => {
        if (e && (e.items?.length || e.related?.length || e.makers?.length) && e.via !== 'commons') stored[sk] = { at: new Date().toISOString(), e };
        return e;
    }).catch((err) => {
        if (stored[sk]) { log(`  Wikidata (${name}): ${err.message} — взето от предишна проверка`); entityFallbacks.add(name); return stored[sk].e; }
        log(`  Wikidata (${name}): ${err.message}`); entityErrors.add(name); return null;
    }));
    return entityCache.get(k);
}
// Names from Wikidata labels. Wikidata moved most people's names to the "mul" (multilingual) label: an
// English label is often missing now (Napoleon Hill has only "mul", "bg", "es") — "mul" stands in for
// every language that has no label of its own
const nameOf = (labels, lang = 'en') => labels?.[lang]?.value || labels?.mul?.value || labels?.en?.value || '';
const names = (labels) => Object.fromEntries(['en', 'bg', 'de', 'es', 'fr'].map((l) => [l, nameOf(labels, l)]).filter(([, v]) => v));
// The main image of other Wikidata items (a person's university or employer)
async function mainImages(ids) {
    if (!ids.length) return [];
    const d = await getJson(`${WD}/w/api.php?${new URLSearchParams({ action: 'wbgetentities', format: 'json', ids: ids.slice(0, 6).join('|'), props: 'claims|labels', languages: 'en|mul|bg|de|es|fr' })}`);
    // each picture keeps the name of the place it shows (for the words on screen: the place's name, not the person's)
    const byFile = new Map();
    for (const e of Object.values(d.entities || {})) {
        const f = e.claims?.P18?.[0]?.mainsnak?.datavalue?.value;
        if (f) byFile.set(`File:${f}`.replace(/_/g, ' '), names(e.labels));
    }
    if (!byFile.size) return [];
    const files = await commonsFiles(titlesParam([...byFile.keys()].map((t) => t.slice(5))), 'photo', true).catch(() => []);
    return files.map((c) => ({ ...c, placeLabels: byFile.get(String(c.title).replace(/_/g, ' ')) || {} }));
}
// Which Wikidata item a name means. Two independent ways, so one busy service never decides:
//   1. Wikidata's own search (the description must share words with the hint: "American self-help author");
//   2. Wikipedia's page summary for the exact English title the scene planner gives (it names the
//      item it is about) — another service, another cluster.
// → { id, description } or null (neither knows it); throws only when BOTH failed with an error
async function resolveEntity(name, hint) {
    let err = null;
    try {
        const s = await getJson(`${WD}/w/api.php?${new URLSearchParams({ action: 'wbsearchentities', format: 'json', language: 'en', type: 'item', limit: '7', search: name })}`);
        const hits = s.search || [];
        // the right one of several with the name: the one whose description shares the most words
        // with the hint; a hit that shares none is accepted only when it is the first and the name
        // matches its label exactly
        const hw = words(hint);
        // (what someone IS — journalist, physicist — tells namesakes apart; where they are from much
        // less: "American journalist" is not the American children's author of the same name)
        const weight = (w) => (WEAK_WORD.test(w) ? 0.3 : 1);
        const scored = hits.filter((h) => !NOT_THE_THING.test(h.description || '')).map((h, i) => ({ h, i, n: [...words(h.description)].filter((w) => hw.has(w)).reduce((a, w) => a + weight(w), 0) }));
        const pick = scored.sort((a, b) => b.n - a.n || a.i - b.i)[0];
        if (pick && !(hw.size && !pick.n && !(pick.i === 0 && String(pick.h.label || '').toLowerCase() === name.toLowerCase()))) return { id: pick.h.id, description: pick.h.description || '' };
    } catch (e) { err = e; }
    try {
        const r = await getJson(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(name.replace(/ /g, '_'))}`);
        if (r?.wikibase_item && r.type === 'standard' && !NOT_THE_THING.test(r.description || '')) return { id: r.wikibase_item, description: r.description || '', via: 'wikipedia' };
        return null;
    } catch (e) {
        if (err && !/HTTP 404/.test(e.message)) throw new Error(`${err.message}; Wikipedia: ${e.message}`);
        if (err) throw err;
        return null;
    }
}
// The last way when Wikidata cannot be reached at all: Commons searched by the name itself — files
// named after the thing (a person: only files with the surname, never a group; checked again by the
// vision model, make-video.mjs onlyThem). No years, no places of work.
// a file named with a person that is not a picture of them alone: a group, a relative, a place
// named after them, their grave or house
const NOT_HIM = / and | with |\b(group|meeting|celebration|conference|family|members|team|visit|ceremony|party|wife|husband|widow|son|daughter|mother|father|brother|sister|grave|tomb|house|home|birthplace|statue|memorial|plaque|signature|autograph|near|street|school|park)\b/i;
async function byNameOnCommons(name, type) {
    const items = (await commonsFiles({ generator: 'search', gsrsearch: `"${name}" filetype:bitmap`, gsrnamespace: '6', gsrlimit: '20' }, 'photo').catch(() => []))
        .filter((c) => String(c.title).toLowerCase().includes(name.toLowerCase().split(/\s+/).pop()))
        .filter((c) => type !== 'person' || !NOT_HIM.test(c.title));
    return { id: '', label: name, description: '', names: {}, years: '', items: items.map((c) => ({ ...c, byName: true })), related: [], makers: [], via: 'commons' };
}
async function entityMediaNow(name, hint, type) {
    let id, description, e;
    try {
        const r = await resolveEntity(name, hint);
        if (!r) return null;
        ({ id, description } = r);
        e = (await getJson(`${WD}/wiki/Special:EntityData/${id}.json`)).entities?.[id];
        if (!e) throw new Error('Wikidata: празен отговор');
    } catch (err) {
        // Wikidata unreachable: Commons by name (an error is still reported — the run says it)
        const c = await byNameOnCommons(name, type);
        if (c.items.length) { entityFallbacks.add(name); return c; }
        throw err;
    }
    const pick = { h: { description } };
    const val = (p) => (e.claims?.[p] || []).map((c) => c.mainsnak?.datavalue?.value).filter(Boolean);
    const year = (p) => { const t = val(p)[0]?.time; return t ? Number(t.slice(0, 5)) : null; };
    const born = year('P569'), died = year('P570');
    const [videosMain, imagesMain, videosDep, imagesDep] = await Promise.all([
        val('P10').length ? commonsFiles(titlesParam(val('P10').slice(0, 5)), 'video', true).catch(() => []) : [],
        val('P18').length ? commonsFiles(titlesParam(val('P18').slice(0, 5)), 'photo', true).catch(() => []) : [],
        commonsFiles({ generator: 'search', gsrsearch: `haswbstatement:P180=${id} filetype:video`, gsrnamespace: '6', gsrlimit: '10' }, 'video').catch(() => []),
        commonsFiles({ generator: 'search', gsrsearch: `haswbstatement:P180=${id} filetype:bitmap`, gsrnamespace: '6', gsrlimit: '30' }, 'photo').catch(() => []),
    ]);
    let items = [...videosMain, ...imagesMain, ...videosDep, ...imagesDep];
    // too few: the thing's own Commons category
    const cat = val('P373')[0];
    if (items.length < 3 && cat) {
        for (const kind of ['video', 'photo']) {
            items.push(...await commonsFiles({ generator: 'categorymembers', gcmtitle: `Category:${cat}`, gcmtype: 'file', gcmlimit: '30' }, kind).catch(() => []));
        }
    }
    // (the main image and video first: chosen by the editors as THE picture of the thing)
    items = [...new Map(items.map((c) => [c.id, { ...c, entity: id, main: videosMain.includes(c) || imagesMain.includes(c) }])).values()];
    // A person: only pictures that are plainly of them — the main image, or a file named after them
    // that is not a group (a celebration photo "depicts" the historian among twenty people: which
    // one is he?)
    // An organisation, a book, an event: only the item's own main picture — the files merely tied to it
    // are its work, not it (the FDA "depicted" two fish from its seafood catalogue, shown as the FDA)
    if (/^(organi[sz]ation|book|event|other)$/.test(type)) items = items.filter((c) => c.main);
    let related = [];
    if (type === 'person') {
        const surname = String(nameOf(e.labels) || name).split(/\s+/).pop().toLowerCase();
        items = items.filter((c) => c.main || (String(c.title).toLowerCase().includes(surname) && !/ and | with |\b(group|meeting|celebration|conference|family|members|team|visit|ceremony)\b/i.test(c.title)));
        // few pictures for a film that returns to them again and again (each return wants another
        // one, never the same): the files on Commons named with their full name, not yet tied to
        // the item (the vision check in make-video still keeps only those where they are alone)
        if (items.length < 6) {
            const full = String(nameOf(e.labels) || name).toLowerCase().split(/\s+/).filter((w) => w.length > 1);
            const more = (await byNameOnCommons(nameOf(e.labels) || name, type).catch(() => ({ items: [] }))).items
                .filter((c) => full.every((w) => String(c.title).toLowerCase().replace(/[_-]/g, ' ').includes(w)) && !items.some((x) => x.id === c.id));
            items.push(...more.slice(0, 8).map((c) => ({ ...c, entity: id, main: false })));
        }
        // no picture of them: the places of their work, which are real and theirs (employer P108,
        // university P69) — shown instead of a stranger
        if (!items.length) {
            const ids = [...val('P108'), ...val('P69')].map((v) => v.id).filter(Boolean);
            related = (await mainImages(ids).catch(() => [])).map((c) => ({ ...c, entity: id, related: true }));
        }
    }
    // A thing with no free picture of its own (a book still under copyright, a lost painting): the
    // person who made it — author P50, creator P170, architect P84, discoverer or inventor P61 — so
    // the film shows HIM, the real maker, not a similar-looking other book (a test showed "an old
    // book" for "Think and Grow Rich"; Napoleon Hill's portrait is free)
    let makers = [];
    if (type !== 'person' && !items.length) {
        const ids = [...val('P50'), ...val('P170'), ...val('P84'), ...val('P61')].map((v) => v.id).filter(Boolean).slice(0, 3);
        if (ids.length) {
            const got = await Promise.all(ids.map((m) => getJson(`${WD}/wiki/Special:EntityData/${m}.json`).then((d) => d.entities?.[m]).catch(() => null)));
            makers = got.filter((m) => nameOf(m?.labels)).map((m) => ({ id: m.id, en: nameOf(m.labels), labels: names(m.labels) }));
        }
    }
    return {
        id, label: nameOf(e.labels) || name, description: e.descriptions?.en?.value || pick.h.description || '',
        names: names(e.labels),
        years: born ? `${born}${died ? `–${died}` : ''}` : '', items, related, makers,
    };
}

// ---- Pictures found on the open web (the Eye's second search, through Gemini with Google Search) ----
// Search can be wide; the licence check cannot: a page is kept only when its licence is read from the
// page's own record, never from the model's word — Commons (its API), Flickr (its oEmbed) and US
// government pages that state the picture itself is in the public domain. Everything else is dropped:
// a credit line is not a licence, and a channel gets struck for one picture it may not use.
const GOV = /(^|\.)(cdc\.gov|nih\.gov|cancer\.gov|nasa\.gov|noaa\.gov|usgs\.gov|loc\.gov|nps\.gov|fda\.gov|army\.mil|navy\.mil|af\.mil|defense\.gov)$/;
const FLICKR_FREE = /creativecommons\.org\/(licenses\/(by|by-sa)\/|publicdomain\/(zero|mark))|flickr\.com\/commons\/usage|usa\.gov\/(copyright|government-works)/i;
// the picture itself, not the site's footer ("most of this site is public domain unless noted")
const GOV_PD = /Copyright Restrictions:\s*None|Reuse Restrictions:\s*(None|Public Domain)|(this|the) (image|photo|photograph|picture|micrograph)[^.<]{0,80}(is|are) (in the )?public domain/i;
const GOV_NOT = /Copyright Restrictions:\s*Yes|all rights reserved|©\s*\d{4}|courtesy of (?!the )/i;

export async function webPicture(pageUrl) {
    let u;
    try { u = new URL(pageUrl); } catch { return null; }
    const host = u.hostname.replace(/^www\./, '');
    try {
        if (host === 'commons.wikimedia.org' || host === 'upload.wikimedia.org' || /wikipedia\.org$/.test(host)) {
            const name = decodeURIComponent(host === 'upload.wikimedia.org'
                ? u.pathname.split('/').filter(Boolean).find((x, i, a) => a[i - 1] === 'thumb' ? false : /\.(jpe?g|png|tiff?)$/i.test(x)) || ''
                : (u.pathname.match(/\/wiki\/(?:File|Файл):(.+)$/i)?.[1] || u.hash.match(/File:(.+)$/i)?.[1] || ''));
            if (!name) return null;
            const p = new URLSearchParams({ action: 'query', format: 'json', origin: '*', titles: `File:${name.replace(/_/g, ' ')}`, prop: 'imageinfo', iiprop: 'url|size|extmetadata', iiurlwidth: '640' });
            const d = await commonsJson(`https://commons.wikimedia.org/w/api.php?${p}`);
            const pg = Object.values(d.query?.pages || {})[0];
            const ii = pg?.imageinfo?.[0];
            const m = ii?.extmetadata || {};
            const lic = strip(m.LicenseShortName?.value);
            if (!ii || ii.width < W * 0.6 || ii.width < ii.height || !FREE.test(lic)) return null;
            return { id: `commons-${pg.pageid}`, source: 'Wikimedia Commons', kind: 'photo', url: ii.url, thumb: ii.thumburl, width: ii.width, height: ii.height,
                author: strip(m.Artist?.value).slice(0, 80), page: ii.descriptionurl, license: lic, web: true };
        }
        if (host === 'flickr.com' && /^\/photos\/[^/]+\/\d+/.test(u.pathname)) {
            const d = await getJson(`https://www.flickr.com/services/oembed/?${new URLSearchParams({ url: `https://www.flickr.com${u.pathname}`, format: 'json', maxwidth: '2048' })}`);
            if (!FLICKR_FREE.test(d.license_url || '') || !d.url || (d.width || 0) < 1000 || d.width < d.height) return null;
            return { id: `flickr-${u.pathname.split('/')[3]}`, source: 'Flickr', kind: 'photo', url: d.url, thumb: d.thumbnail_url || d.url, width: d.width, height: d.height,
                author: d.author_name || '', page: `https://www.flickr.com${u.pathname}`, license: d.license || 'CC', web: true };
        }
        if (GOV.test(host)) {
            const r = await fetch(u, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) });
            if (!r.ok || !/html/.test(r.headers.get('content-type') || '')) return null;
            const html = (await r.text()).slice(0, 600000);
            // CDC's Public Health Image Library: the licence is the page's "Copyright Restrictions" field;
            // the full picture is a TIFF beside the small preview
            const pid = host === 'phil.cdc.gov' && u.searchParams.get('pid');
            if (pid) {
                const lic = strip(html.match(/id="lblCopyRight"[^>]*>([\s\S]{0,600}?)<\/span>/i)?.[1]);
                if (!/^(None|Permission is not required for public domain images)/i.test(lic) || /copyrighted|copyright protected/i.test(lic)) return null;
                const base = `https://wwwn.cdc.gov/phil/PHIL_Images/${pid}/${pid}`;
                const tif = await fetch(`${base}.tif`, { method: 'HEAD', headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(10000) }).then((x) => x.ok).catch(() => false);
                if (!tif) return null;                  // the 700-px preview alone is too small for a film
                return { id: `cdc-${pid}`, source: 'CDC PHIL', kind: 'photo', url: `${base}.tif`, thumb: `${base}_lores.jpg`, width: 0, height: 0,
                    author: 'CDC', page: `https://phil.cdc.gov/Details.aspx?pid=${pid}`, license: 'Public domain (CDC)', web: true };
            }
            const text = strip(html);
            if (!GOV_PD.test(text) || GOV_NOT.test(text)) return null;
            const meta = (k) => html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${k}["'][^>]+content=["']([^"']+)`, 'i'))?.[1];
            const img = meta('og:image') || meta('twitter:image');
            if (!img) return null;
            const src = new URL(img.replace(/&amp;/g, '&'), u).href;
            return { id: `web-${host}-${(u.pathname + u.search).replace(/\W+/g, '').slice(-40)}`, source: host, kind: 'photo', url: src, thumb: src,
                width: Number(meta('og:image:width')) || 0, height: Number(meta('og:image:height')) || 0, author: host, page: u.href, license: 'Public domain (US government)', web: true };
        }
    } catch { return null; }
    return null;
}
