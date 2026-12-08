// THE OWNER'S OWN PICTURES: clips and photos given with the request (links, or files uploaded from the
// app, which are links to the app's server too) — they join the scenes as candidates like any other,
// the Eye scores them, and the assembly shows each at least once where it fits (assemble.mjs, `mine`).
//
// A request lists them as "media": ["https://…", { "url": "https://…", "note": "for the mitochondria" }]
// or paths in the repository ("video/media/lab.mp4"). The link can be a file (jpg, png, webp, tif, mp4,
// webm, mov) or a page: Commons, Flickr, CDC (sources.mjs webPicture), Pixabay, Unsplash, or any page
// that names its picture or clip (og:video / og:image). YouTube, Vimeo, TikTok, Instagram and Facebook
// are refused: their videos cannot be taken from them. The owner answers for the rights to what they give;
// the film's credits name each one's page.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { webPicture } from './sources.mjs';

const UA = 'Razkazvach-video/1.0 (https://github.com/Radilovk/tts)';
export const MEDIA_MAX = 40;
const IMAGE = /\.(jpe?g|png|webp|tiff?|bmp|gif)(\?|$)/i;
const VIDEO = /\.(mp4|webm|mov|m4v|mkv)(\?|$)/i;
const REFUSED = /(^|\.)(youtube\.com|youtu\.be|vimeo\.com|tiktok\.com|instagram\.com|facebook\.com|fb\.watch|x\.com|twitter\.com)$/i;

// the request's list → [{ url, note }] (strings or objects; a repository path becomes a file:// link)
export function mediaList(raw, root = process.cwd()) {
    const out = [];
    for (const x of Array.isArray(raw) ? raw : []) {
        const url = String(typeof x === 'string' ? x : x?.url || '').trim();
        const note = String(typeof x === 'string' ? '' : x?.note || '').trim().slice(0, 200);
        if (!url) continue;
        if (/^https?:\/\//i.test(url)) out.push({ url, note });
        else if (/^[\w./ -]+$/.test(url) && !url.includes('..')) {
            const p = resolve(root, url);
            out.push(existsSync(p) ? { url: pathToFileURL(p).href, note } : { url, note, error: 'няма такъв файл в хранилището' });
        } else out.push({ url, note, error: 'не е връзка' });
        if (out.length >= MEDIA_MAX) break;
    }
    return out;
}

// (a user agent only for a link: ffmpeg refuses the option for a file)
const ua = (src) => (/^https?:/.test(src) ? ['-user_agent', UA] : []);
const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: opts.encoding ?? 'utf8', maxBuffer: 20e6, timeout: 120000, ...opts });
// width, height, duration of a clip or picture (a link or a local file)
function probe(src) {
    const r = run('ffprobe', ['-v', 'error', ...ua(src), '-select_streams', 'v:0', '-show_entries', 'stream=width,height:format=duration', '-of', 'json', src]);
    try {
        const j = JSON.parse(r.stdout);
        const s = j.streams?.[0] || {};
        return { width: s.width || 0, height: s.height || 0, duration: Number.parseFloat(j.format?.duration) || 0 };
    } catch { return null; }
}
// one frame, 640 wide, as a JPEG (a clip: a third into it, past any title)
function frame(src, at = 0) {
    const r = run('ffmpeg', ['-v', 'error', ...ua(src), ...(at ? ['-ss', at.toFixed(1)] : []), '-i', src, '-frames:v', '1', '-vf', 'scale=640:-2', '-f', 'image2', '-c:v', 'mjpeg', 'pipe:1'], { encoding: 'buffer' });
    return r.status === 0 && r.stdout?.length > 2000 ? { mime: 'image/jpeg', data: r.stdout.toString('base64') } : null;
}
const local = (u) => (u.startsWith('file://') ? decodeURIComponent(new URL(u).pathname) : u);

// a file (link or local) → its candidate fields
function fromFile(url, kind) {
    const src = local(url);
    const p = probe(src);
    if (!p || !p.width) return { error: 'файлът не се отваря като картина или клип' };
    if (kind === 'video' && p.duration < 2) kind = 'photo';            // a GIF or a still saved as video
    const t = frame(src, kind === 'video' ? Math.min(p.duration / 3, 20) : 0);
    if (!t) return { error: 'не успях да взема кадър от файла' };
    return { kind, url, width: p.width, height: p.height, duration: kind === 'video' ? p.duration : 0, thumbData: t };
}

// a page → the file it shows
async function fromPage(url, keys) {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./, '');
    const pix = host === 'pixabay.com' && u.pathname.match(/^\/(photos|videos|illustrations|vectors)\/[^/]*?-?(\d+)\/?$/);
    if (pix && keys.pixabay) {
        const video = pix[1] === 'videos';
        const r = await fetch(`https://pixabay.com/api/${video ? 'videos/' : ''}?${new URLSearchParams({ key: keys.pixabay, id: pix[2] })}`, { signal: AbortSignal.timeout(20000) });
        const h = r.ok ? (await r.json()).hits?.[0] : null;
        if (!h) return null;
        if (video) {
            const v = Object.values(h.videos || {}).filter((x) => x?.url).sort((a, b) => Math.abs(a.width - 1920) - Math.abs(b.width - 1920))[0];
            return v && { kind: 'video', url: v.url, author: h.user || '', license: 'Pixabay Content License', source: 'Pixabay' };
        }
        return { kind: 'photo', url: h.largeImageURL, author: h.user || '', license: 'Pixabay Content License', source: 'Pixabay' };
    }
    const uns = host === 'unsplash.com' && u.pathname.match(/^\/photos\/(?:[^/]*-)?([\w-]{11})\/?$/);
    if (uns && keys.unsplash) {
        const r = await fetch(`https://api.unsplash.com/photos/${uns[1]}`, { headers: { Authorization: `Client-ID ${keys.unsplash}`, 'Accept-Version': 'v1' }, signal: AbortSignal.timeout(20000) });
        const p = r.ok ? await r.json() : null;
        return p?.urls?.raw && { kind: 'photo', url: `${p.urls.raw}&w=2560&q=85&fm=jpg`, author: p.user?.name || '', license: 'Unsplash License', source: 'Unsplash', track: p.links?.download_location };
    }
    // the free sources whose licence is read from the page (Commons, Flickr, CDC, US government)
    const w = await webPicture(url);
    if (w) return { kind: 'photo', url: w.url, author: w.author, license: w.license, source: w.source };
    // any other page: what it says it shows
    const r = await fetch(u, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) });
    const type = r.headers.get('content-type') || '';
    if (r.ok && /^image\//.test(type)) { r.body?.cancel?.(); return { kind: 'photo', url }; }
    if (r.ok && /^video\//.test(type)) { r.body?.cancel?.(); return { kind: 'video', url }; }
    if (!r.ok || !/html/.test(type)) { r.body?.cancel?.(); return null; }
    const html = (await r.text()).slice(0, 800000);
    const meta = (k) => html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${k}["'][^>]+content=["']([^"']+)`, 'i'))?.[1]
        || html.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${k}["']`, 'i'))?.[1];
    const vid = meta('og:video:secure_url') || meta('og:video:url') || meta('og:video');
    if (vid && VIDEO.test(vid)) return { kind: 'video', url: new URL(vid.replace(/&amp;/g, '&'), u).href };
    const img = meta('og:image') || meta('twitter:image');
    return img ? { kind: 'photo', url: new URL(img.replace(/&amp;/g, '&'), u).href } : null;
}

// one entry → a candidate ({ id, kind, url, thumb, …, mine: true }) or { error }
export async function resolveMedia(entry, n, keys = {}) {
    const { url, note } = entry;
    const base = { id: `mine-${n + 1}`, mine: true, note, page: url.startsWith('file://') ? '' : url, source: 'Собствен кадър', author: '', license: 'предоставен от автора' };
    if (entry.error) return { ...base, error: entry.error };
    try {
        let found = null;
        if (url.startsWith('file://') || IMAGE.test(url) || VIDEO.test(url)) found = { kind: VIDEO.test(url) ? 'video' : 'photo', url };
        else {
            const host = new URL(url).hostname.replace(/^www\./, '');
            if (REFUSED.test(host)) return { ...base, error: 'от YouTube, Vimeo, TikTok и социалните мрежи клип не може да се вземе — качете самия файл' };
            found = await fromPage(url, keys);
        }
        if (!found) return { ...base, error: 'на страницата няма картина или клип, които да взема' };
        const f = fromFile(found.url, found.kind);
        if (f.error) return { ...base, error: f.error };
        const { thumbData, ...rest } = f;
        return { ...base, ...found, ...rest, thumb: `mine-thumb:${n + 1}`, thumbData };
    } catch (e) { return { ...base, error: String(e.message || e).slice(0, 120) }; }
}

// the request's list from a JSON file (a list, or { media: [...] })
export function readMediaFile(file) {
    try { const j = JSON.parse(readFileSync(file, 'utf8')); return mediaList(Array.isArray(j) ? j : j.media); } catch { return []; }
}
