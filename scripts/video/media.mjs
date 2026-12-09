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
import { existsSync, readFileSync, writeFileSync, copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { resolve, join, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { webPicture } from './sources.mjs';

const UA = 'Razkazvach-video/1.0 (https://github.com/Radilovk/tts)';
export const MEDIA_MAX = 40;
const IMAGE = /\.(jpe?g|jfif|png|webp|tiff?|bmp|gif|heic|heif|avif)(\?|$)/i;
const VIDEO = /\.(mp4|webm|mov|m4v|mkv)(\?|$)/i;
// (a page about a picture whose address ends like a file: Commons "File:…jpg")
const PAGE = /\/wiki\/(File|Файл):/i;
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

// Every own picture becomes a JPEG in the film's folder (`dir`, which goes with the plan to the
// render): any format a phone or a camera gives (PNG, HEIC, AVIF, TIFF, BMP…), any size — turned
// upright by its EXIF, at most 3840 px on the long side, a transparent background black. ImageMagick
// first (it reads HEIC and turns by EXIF), ffmpeg when it cannot. A clip from an archive is copied
// there too (a temporary folder does not reach the render); a clip at a link stays a link.
const IM = ['magick', 'convert'].find((c) => run(c, ['-version']).status === 0);
async function toJpeg(src, dst) {
    try { return await convertTo(src, dst); } finally { for (const f of [`${dst}.in`, `${dst}.heic.jpg`]) rmSync(f, { force: true }); }
}
async function convertTo(src, dst) {
    let from = src;
    if (/^https?:/.test(src)) {
        const r = await fetch(src, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(300000) });
        if (!r.ok) return false;
        from = `${dst}.in`;
        writeFileSync(from, Buffer.from(await r.arrayBuffer()));
    }
    if (IM && run(IM, [`${from}[0]`, '-auto-orient', '-resize', '3840x3840>', '-background', 'black', '-flatten', '-strip', '-quality', '92', dst], { timeout: 300000 }).status === 0 && existsSync(dst)) return true;
    // (HEIC that this ImageMagick cannot read: libheif's own converter, then ImageMagick again for size and turn)
    if (run('heif-convert', ['-q', '92', from, `${dst}.heic.jpg`], { timeout: 300000 }).status === 0 && existsSync(`${dst}.heic.jpg`)) {
        from = `${dst}.heic.jpg`;
        if (IM && run(IM, [from, '-auto-orient', '-resize', '3840x3840>', '-strip', '-quality', '92', dst], { timeout: 300000 }).status === 0) return true;
    }
    return run('ffmpeg', ['-v', 'error', '-y', '-i', from, '-frames:v', '1', '-vf', "scale='min(3840,iw)':'min(3840,ih)':force_original_aspect_ratio=decrease", '-q:v', '2', dst], { timeout: 300000 }).status === 0 && existsSync(dst);
}
async function keep(url, kind, dir, n) {
    if (!dir) return url;
    mkdirSync(dir, { recursive: true });
    if (kind === 'photo') {
        const dst = join(dir, `mine-${n + 1}.jpg`);
        return (await toJpeg(local(url), dst)) ? pathToFileURL(dst).href : null;
    }
    if (url.startsWith('file://') && !local(url).startsWith(process.cwd() + '/')) {
        const dst = join(dir, `mine-${n + 1}${(local(url).match(/\.\w+$/) || ['.mp4'])[0]}`);
        copyFileSync(local(url), dst);
        return pathToFileURL(dst).href;
    }
    return url;
}

// ---- A long clip is cut into its pieces: where the picture changes (a cut in the footage), each piece
// 3–10 s (a longer take in ~8 s parts), at most PIECES spread over the clip. Each piece is its own
// file in the film's folder and its own candidate: the placement and the Eye see its own frame,
// the assembly puts it where it fits — so one clip can serve several scenes.
export const PIECES = 8;
const WHOLE = 14;                    // (a clip up to this long is used whole)
export function piecesOf(D, cuts) {
    const bounds = [0, ...cuts.filter((t) => t > 0.5 && t < D - 0.5).sort((a, b) => a - b), D];
    let segs = [];
    for (let i = 0; i + 1 < bounds.length; i++) {
        const a = bounds[i] + 0.2, b = bounds[i + 1] - 0.2, L = b - a;
        if (L < 2.5) continue;
        const k = L <= 10 ? 1 : Math.ceil(L / 8);
        for (let j = 0; j < k; j++) segs.push({ start: a + (j * L) / k, len: L / k });
    }
    if (!segs.length) segs = [{ start: 0, len: Math.min(D, 8) }];
    if (segs.length > PIECES) segs = Array.from({ length: PIECES }, (_, i) => segs[Math.round((i * (segs.length - 1)) / (PIECES - 1))]);
    return segs.map((x) => ({ start: Math.round(x.start * 100) / 100, len: Math.round(x.len * 100) / 100 }));
}
function cutsOf(src) {
    const r = run('ffmpeg', ['-hide_banner', ...ua(src), '-i', src, '-an', '-vf', "scale=320:-2,select='gt(scene,0.3)',showinfo", '-f', 'null', '-'], { timeout: 600000 });
    return [...String(r.stderr || '').matchAll(/pts_time:([\d.]+)/g)].map((m) => Number(m[1]));
}
const mmss = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
function cutPieces(src, D, dir, n) {
    mkdirSync(dir, { recursive: true });
    const out = [];
    for (const [k, p] of piecesOf(D, cutsOf(src)).entries()) {
        const dst = join(dir, `mine-${n + 1}-${k + 1}.mp4`);
        const r = run('ffmpeg', ['-v', 'error', '-y', ...ua(src), '-ss', p.start.toFixed(2), '-i', src, '-t', p.len.toFixed(2), '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', dst], { timeout: 300000 });
        if (r.status !== 0 || !existsSync(dst)) continue;
        const pr = probe(dst), t = frame(dst, Math.min(p.len / 3, 3));
        if (!pr?.width || !t) continue;
        out.push({ kind: 'video', url: pathToFileURL(dst).href, width: pr.width, height: pr.height, duration: pr.duration || p.len, thumbData: t, piece: k + 1, at: mmss(p.start) });
    }
    return out;
}

// a file (link or local) → its candidate fields (a long clip: { pieces: [ …the same, per piece ] })
async function fromFile(url, kind, dir, n) {
    if (kind === 'photo') {
        const kept = await keep(url, kind, dir, n);
        if (!kept) return { error: 'снимката не се отваря (форматът не се чете)' };
        url = kept;
    }
    const src = local(url);
    const p = probe(src);
    if (!p || !p.width) return { error: 'файлът не се отваря като картина или клип' };
    if (kind === 'video' && p.duration < 2) kind = 'photo';            // a GIF or a still saved as video
    if (kind === 'video' && dir && p.duration > WHOLE) {
        const pieces = cutPieces(src, p.duration, dir, n);
        if (pieces.length) return { pieces };
    }
    const t = frame(src, kind === 'video' ? Math.min(p.duration / 3, 20) : 0);
    if (!t) return { error: 'не успях да взема кадър от файла' };
    if (kind === 'video') url = await keep(url, kind, dir, n);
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
// (dir: the film's folder for the own pictures — see keep(); without it the files stay where they are)
export async function resolveMedia(entry, n, keys = {}, dir = '') {
    const { url, note } = entry;
    const base = { id: `mine-${n + 1}`, mine: true, note, page: url.startsWith('file://') ? '' : url, source: 'Собствен кадър', author: '', license: 'предоставен от автора' };
    if (entry.error) return { ...base, error: entry.error };
    try {
        let found = null;
        if (url.startsWith('file://') || ((IMAGE.test(url) || VIDEO.test(url)) && !PAGE.test(url))) found = { kind: VIDEO.test(url) ? 'video' : 'photo', url };
        else {
            const host = new URL(url).hostname.replace(/^www\./, '');
            if (REFUSED.test(host)) return { ...base, error: 'от YouTube, Vimeo, TikTok и социалните мрежи клип не може да се вземе — качете самия файл' };
            found = await fromPage(url, keys);
        }
        if (!found) return { ...base, error: 'на страницата няма картина или клип, които да взема' };
        const f = await fromFile(found.url, found.kind, dir, n);
        if (f.error) return { ...base, error: f.error };
        if (f.pieces) return f.pieces.map(({ thumbData, piece, at, ...rest }) => ({ ...base, ...found, ...rest, id: `${base.id}-${piece}`,
            note: `${note ? `${note} — ` : ''}част ${piece} от клипа (от ${at})`, thumb: `mine-thumb:${n + 1}-${piece}`, thumbData }));
        const { thumbData, ...rest } = f;
        return { ...base, ...found, ...rest, thumb: `mine-thumb:${n + 1}`, thumbData };
    } catch (e) { return { ...base, error: String(e.message || e).slice(0, 120) }; }
}

// the request's list from a JSON file (a list, or { media: [...] })
export function readMediaFile(file) {
    try { const j = JSON.parse(readFileSync(file, 'utf8')); return mediaList(Array.isArray(j) ? j : j.media); } catch { return []; }
}

// ---- A file that holds pictures or points to them: a list or any text (a .txt / .md / .csv — even a
// written-up research with links and descriptions), or a .zip of photos and clips (with such a list
// inside, or not). It is opened before the rest and becomes ordinary entries.
const TEXT = /\.(txt|md|markdown|csv|tsv)(\?|$)/i;
const ZIP = /\.zip(\?|$)/i;
// pictures a search page or a chat shows as previews of others' pictures: never the resource itself
const PREVIEW = /(^|\.)(images\.openai\.com|gstatic\.com|googleusercontent\.com|bing\.net|bing\.com)$/i;
const cleanUrl = (u) => {
    try {
        const x = new URL(u.replace(/[).,;:!?»”"']+$/, ''));
        for (const k of [...x.searchParams.keys()]) if (/^(utm_|fbclid|gclid)/i.test(k)) x.searchParams.delete(k);
        return x.href;
    } catch { return ''; }
};
const plain = (t) => String(t || '').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_#>`|]+/g, ' ').replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim();

// every link in a text, each with what the text says about it: its own label, its line, and the line
// before (a heading or a description) — the placement reads that as the owner's note
export function linksFromText(text) {
    const lines = String(text || '').replace(/\r/g, '').split('\n');
    const out = new Map();
    let context = '', heading = '';
    for (const line of lines) {
        const l = line.trim();
        if (!l) continue;
        if (/^#{1,6}\s/.test(l)) heading = plain(l);
        const found = [...l.matchAll(/!?\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)|(https?:\/\/[^\s<>()]+)/g)];
        const usable = found.map((m) => ({ image: m[0].startsWith('!'), label: plain(m[1] || ''), url: cleanUrl(m[2] || m[3]) }))
            .filter((x) => x.url && !x.image && !PREVIEW.test(new URL(x.url).hostname));
        if (!usable.length) { if (!found.length) context = plain(l); continue; }
        const rest = plain(l);
        for (const x of usable) {
            if (out.has(x.url)) continue;
            const note = [...new Set([x.label, rest !== x.label ? rest : '', context, heading].filter(Boolean))].join(' — ').slice(0, 200);
            out.set(x.url, { url: x.url, note });
        }
    }
    return [...out.values()];
}

const MEDIA_FILE = /\.(jpe?g|png|webp|tiff?|mp4|webm|mov|m4v)$/i;
const words = (name) => basename(name).replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();

async function download(url, file) {
    if (url.startsWith('file://')) { copyFileSync(local(url), file); return; }
    const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(300000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    writeFileSync(file, Buffer.from(await r.arrayBuffer()));
}

// a .zip → its pictures and clips (file:// entries; a text inside: its links, and a note for any file
// it names), plus its texts' links
async function fromZip(url, dir) {
    mkdirSync(dir, { recursive: true });
    const zip = join(dir, 'in.zip');
    await download(url, zip);
    const to = join(dir, 'files');
    mkdirSync(to, { recursive: true });
    const r = spawnSync('unzip', ['-o', '-q', '-j', zip, '-x', '__MACOSX/*', '-d', to], { encoding: 'utf8', timeout: 300000 });
    if (r.status !== 0 && r.status !== 1) throw new Error('архивът не се отваря');
    const names = readdirSync(to).filter((f) => !f.startsWith('.'));
    const texts = names.filter((f) => TEXT.test(f)).map((f) => readFileSync(join(to, f), 'utf8'));
    const media = names.filter((f) => MEDIA_FILE.test(f)).sort();
    const noteOf = (f) => {
        for (const t of texts) {
            const line = t.split('\n').find((l) => l.includes(f) || l.includes(f.replace(/\.[^.]+$/, '')));
            if (line) return plain(line.replace(f, '')).replace(/^[\s—–:-]+/, '').slice(0, 200);
        }
        return words(f);
    };
    return [...media.map((f) => ({ url: pathToFileURL(join(to, f)).href, note: noteOf(f) })), ...texts.flatMap(linksFromText)];
}

// a Commons category → its first files; a Pixabay search page → the search (the owner pointed at a
// collection: a few of its pictures, the Eye decides which fit)
async function fromCollection(url, keys) {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./, '');
    const cat = host === 'commons.wikimedia.org' && decodeURIComponent(u.pathname).match(/\/wiki\/Category:(.+)$/i);
    if (cat) {
        const p = new URLSearchParams({ action: 'query', format: 'json', list: 'categorymembers', cmtitle: `Category:${cat[1]}`, cmtype: 'file', cmlimit: '8' });
        const r = await fetch(`https://commons.wikimedia.org/w/api.php?${p}`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) });
        const d = r.ok ? await r.json() : {};
        return (d.query?.categorymembers || []).filter((m) => /\.(jpe?g|png|tiff?)$/i.test(m.title))
            .map((m) => ({ url: `https://commons.wikimedia.org/wiki/${encodeURIComponent(m.title.replace(/ /g, '_'))}` })).slice(0, 6);
    }
    const pix = host === 'pixabay.com' && u.pathname.match(/^\/(videos|images|photos)\/search\/([^/]+)/);
    if (pix && keys.pixabay) {
        const video = pix[1] === 'videos';
        const q = decodeURIComponent(pix[2]).replace(/[-+]/g, ' ');
        const r = await fetch(`https://pixabay.com/api/${video ? 'videos/' : ''}?${new URLSearchParams({ key: keys.pixabay, q, per_page: '4', safesearch: 'true', ...(video ? {} : { image_type: 'photo', orientation: 'horizontal' }) })}`, { signal: AbortSignal.timeout(20000) });
        const d = r.ok ? await r.json() : {};
        return (d.hits || []).filter((h) => !h.isAiGenerated).map((h) => ({ url: h.pageURL })).slice(0, 4);
    }
    return null;
}
const LISTING = /\/(search|category|categories|collections?|tags?)\b|free-stock-video\//i;

// the request's list, with every file of links, archive and collection opened → plain entries
export async function expandMedia(list, keys = {}, log = () => {}) {
    const out = [];
    const dir = mkdtempSync(join(tmpdir(), 'own-'));
    let k = 0;
    for (const e of list) {
        if (out.length >= MEDIA_MAX) break;
        if (e.error) { out.push(e); continue; }
        const path = e.url.split('?')[0];
        try {
            if (ZIP.test(path)) {
                const got = await fromZip(e.url, join(dir, String(k++)));
                log(`  архив ${basename(local(path))}: ${got.length} кадъра и връзки`);
                out.push(...got.map((x) => ({ ...x, note: x.note || e.note })));
            } else if (TEXT.test(path)) {
                const f = join(dir, `${k++}.txt`);
                await download(e.url, f);
                const got = linksFromText(readFileSync(f, 'utf8'));
                log(`  списък ${basename(local(path))}: ${got.length} връзки`);
                out.push(...got);
            } else if (e.url.startsWith('http') && LISTING.test(new URL(e.url).pathname)) {
                const got = await fromCollection(e.url, keys);
                if (got) { log(`  сбирка ${e.url.slice(0, 80)}: ${got.length} кадъра`); out.push(...got.map((x) => ({ ...x, note: e.note }))); }
                else out.push({ ...e, error: 'това е страница с търсене или сбирка — дайте връзка към самия кадър' });
            } else out.push(e);
        } catch (err) { out.push({ ...e, error: `не се отваря (${String(err.message || err).slice(0, 80)})` }); }
    }
    // (an entry in two places — the list and the archive's list — once)
    return [...new Map(out.map((x) => [x.url, x])).values()].slice(0, MEDIA_MAX);
}
