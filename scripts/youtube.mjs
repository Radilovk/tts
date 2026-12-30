// The YouTube channel from the command line (YouTube Data API v3 + Analytics), no dependencies.
//
// Credentials (GitHub secrets, never in the repo): YT_CLIENT_ID, YT_CLIENT_SECRET, YT_REFRESH_TOKEN —
// an OAuth client of your own Google Cloud project and a refresh token for the channel's account
// (scopes youtube.force-ssl + yt-analytics.readonly; how to get them: README, "YouTube канал").
//
//   node scripts/youtube.mjs whoami                         the channel: name, subscribers, views
//   node scripts/youtube.mjs list [N]                       the last N uploads with views/likes/comments
//   node scripts/youtube.mjs upload <dir> [--privacy private|unlisted|public] [--publish-at ISO] [--lang en]
//        <dir> is a "Make video" output: video.mp4, description.txt (first line = title),
//        description-<l>.txt (a translated title + description per language), captions*.srt,
//        thumbnail.jpg|png (optional). Writes <dir>/youtube-id.txt.
//   node scripts/youtube.mjs channel                         every channel setting (read-only)
//   node scripts/youtube.mjs channel-apply [config.json]     the channel as in video/youtube-channel.json
//   node scripts/youtube.mjs meta <dir> <videoId|latest>     a hand-uploaded video gets its title, description,
//        languages, captions, playlist and AI disclosure from a "Make video" output; visibility untouched
//   node scripts/youtube.mjs update <videoId> [--title …] [--description-file f] [--privacy …] [--publish-at ISO | --unschedule]
//   node scripts/youtube.mjs captions <videoId> <file.srt> <lang>
//   node scripts/youtube.mjs thumbnail <videoId> <image>
//   node scripts/youtube.mjs comments [videoId] [N]         the latest comments (on the channel or one video)
//   node scripts/youtube.mjs reply <commentId> <text…>
//   node scripts/youtube.mjs stats [days]                   channel analytics for the last N days (28)
//   node scripts/youtube.mjs delete <videoId> --yes
//
// Note: videos uploaded through an API project that Google has not audited stay private
// (Google's rule since 2020) — publish them in YouTube Studio, or apply for the audit.

import { readFileSync, readdirSync, existsSync, writeFileSync, statSync, openSync, readSync, closeSync, appendFileSync, copyFileSync } from 'node:fs';
import { join, resolve, extname } from 'node:path';
import { pathToFileURL } from 'node:url';

const API = 'https://www.googleapis.com/youtube/v3';
const UP = 'https://www.googleapis.com/upload/youtube/v3';
const log = (...a) => console.log(...a);
const CONFIG = new URL('../video/youtube-channel.json', import.meta.url);
const loadConfig = (file) => JSON.parse(readFileSync(file || CONFIG, 'utf8'));
// The YouTube category of a video by its topic (video/youtube-channel.json): science → 28 Science &
// Technology; health and politics → 27 Education
const CATEGORY_NAME = { 27: 'Образование', 28: 'Наука и технологии', 25: 'Новини и политика' };
const categoryOf = (topic, cfg = loadConfig()) => String((cfg.playlists || []).find((p) => p.category === topic)?.categoryId || '27');

let token = null;
async function auth() {
    if (token && token.exp > Date.now() + 60e3) return token.value;
    const { YT_CLIENT_ID: id, YT_CLIENT_SECRET: secret, YT_REFRESH_TOKEN: refresh } = process.env;
    if (!id || !secret || !refresh) throw new Error('Липсват YT_CLIENT_ID, YT_CLIENT_SECRET или YT_REFRESH_TOKEN.');
    const r = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ client_id: id, client_secret: secret, refresh_token: refresh, grant_type: 'refresh_token' }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`OAuth: ${d.error || r.status} ${d.error_description || ''}`.trim()
        + (d.error === 'invalid_grant' ? ' — refresh токенът е изтекъл или отменен (в режим „Testing“ изтича след 7 дни: публикувайте приложението „In production“ и вземете нов).' : ''));
    token = { value: d.access_token, exp: Date.now() + (d.expires_in || 3600) * 1000 };
    return token.value;
}

async function call(method, url, { json, body, headers = {}, raw = false } = {}) {
    const h = { Authorization: `Bearer ${await auth()}`, ...headers };
    if (json !== undefined) { h['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
    const r = await fetch(url, { method, headers: h, body });
    if (raw) return r;
    const text = await r.text();
    const d = text ? (() => { try { return JSON.parse(text); } catch { return { text }; } })() : {};
    if (!r.ok) {
        const e = d.error || {};
        throw new Error(`${method} ${url.split('?')[0]} → ${r.status} ${e.errors?.[0]?.reason || ''} ${e.message || d.text || ''}`.trim());
    }
    return d;
}
const q = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined && v !== '')).toString();

function flags(args) {
    const f = {}, rest = [];
    for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if (a.startsWith('--')) { const k = a.slice(2); const v = args[i + 1]; if (v === undefined || v.startsWith('--')) f[k] = true; else { f[k] = v; i++; } }
        else rest.push(a);
    }
    return { f, rest };
}

// ---------- channel ----------
async function myChannel() {
    const d = await call('GET', `${API}/channels?${q({ part: 'snippet,statistics,contentDetails,status', mine: 'true' })}`);
    if (!d.items?.length) throw new Error('Към този Google акаунт няма канал (или токенът е за друг акаунт/бранд акаунт).');
    return d.items[0];
}

export async function whoami() {
    const c = await myChannel();
    log(`${c.snippet.title} (${c.id})  https://www.youtube.com/channel/${c.id}`);
    log(`Абонати: ${c.statistics.hiddenSubscriberCount ? 'скрити' : c.statistics.subscriberCount} · Видеа: ${c.statistics.videoCount} · Гледания: ${c.statistics.viewCount}`);
    log(`Дълги видеа (>15 мин): ${c.status?.longUploadsStatus || '?'}`);
    return c;
}

export async function list(n = 20) {
    const c = await myChannel();
    const uploads = c.contentDetails.relatedPlaylists.uploads;
    const ids = [];
    let page;
    while (ids.length < n) {
        const d = await call('GET', `${API}/playlistItems?${q({ part: 'contentDetails', playlistId: uploads, maxResults: Math.min(50, n - ids.length), pageToken: page })}`);
        ids.push(...d.items.map((i) => i.contentDetails.videoId));
        if (!(page = d.nextPageToken)) break;
    }
    if (!ids.length) { log('Няма качени видеа.'); return []; }
    const d = await call('GET', `${API}/videos?${q({ part: 'snippet,statistics,status,contentDetails', id: ids.join(',') })}`);
    for (const v of d.items) {
        const s = v.statistics;
        log(`${v.id}  ${v.status.privacyStatus.padEnd(8)} ${v.snippet.publishedAt.slice(0, 10)}  ${(v.contentDetails?.duration || '').replace(/^PT/, '').toLowerCase().padEnd(7)} 👁 ${s.viewCount || 0}  👍 ${s.likeCount || 0}  💬 ${s.commentCount || 0}  ${v.snippet.title}${v.status.publishAt ? `  ⏰ ${v.status.publishAt}` : ''}`);
    }
    return d.items;
}

// ---------- upload ----------
const titleOf = (s) => String(s).split('\n')[0].replace(/[<>]/g, '').trim().slice(0, 100);
// Links are kept: the channel has Advanced features (since 23.12.2026), which allow links in descriptions.
// YT_LINKS=0 takes them out again (a channel without them: Studio marks the description red and it does
// not save) — a source then named by its author, title and licence, a DOI kept as text ("doi 10.3390/…").
const unlink = (s) => (process.env.YT_LINKS !== '0' ? s : s
    .replace(/https?:\/\/(?:dx\.)?doi\.org\/(\S+)/g, 'doi $1')
    .replace(/\s*[:—–-]?\s*https?:\/\/\S+/g, '')
    .replace(/\bwww\.\S+/g, '')
    .replace(/[ \t]+$/gm, ''));
const descOf = (s) => unlink(String(s).replace(/[<>]/g, '')).slice(0, 5000);
// a description file: the first line is the title, the rest (after a blank line) the description
const bodyOf = (s) => { const t = String(s); const m = t.match(/^[^\n]*\n\s*\n([\s\S]*)$/); return descOf((m ? m[1] : t).trim()); };

export function readDir(dir, lang, { needVideo = true } = {}) {
    const read = (f) => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), 'utf8') : null);
    let plan = {};
    try { plan = JSON.parse(read('plan.json') || '{}'); } catch {}
    const main = lang || plan.lang || (read('youtube.txt') || '').match(/^== ([a-z]{2})\b/)?.[1] || 'en';
    const desc = read('description.txt');
    if (needVideo && !existsSync(join(dir, 'video.mp4'))) throw new Error(`Няма ${join(dir, 'video.mp4')}`);
    // (title.txt, when there: the chosen title — e.g. the package's strongest, over the script's own)
    const title = titleOf(read('title.txt') || plan.title || desc || 'Видео');
    const localizations = {};
    const captions = existsSync(join(dir, 'captions.srt')) ? [{ file: join(dir, 'captions.srt'), lang: main }] : [];
    // every description-<lang>.txt in the folder (YouTube's codes: de, es-US, iw, pt …)
    const langs = readdirSync(dir).map((f) => f.match(/^description-([a-zA-Z]{2,3}(?:-[a-zA-Z0-9]+)?)\.txt$/)?.[1]).filter(Boolean);
    for (const l of langs) {
        if (l === main) continue;
        const d = read(`description-${l}.txt`);
        if (d) localizations[l] = { title: titleOf(d), description: bodyOf(d) };
        if (existsSync(join(dir, `captions-${l}.srt`))) captions.push({ file: join(dir, `captions-${l}.srt`), lang: l });
    }
    const thumb = ['thumbnail.jpg', 'thumbnail.png'].map((f) => join(dir, f)).find(existsSync);
    let req = {};
    try { req = JSON.parse(read('request.json') || '{}'); } catch {}
    const category = req.category || plan.category || (main === 'bg' ? '' : 'science');
    // tags.txt (optional): comma separated, added to the playlist's tags
    const tags = (read('tags.txt') || '').split(',').map((t) => t.trim()).filter(Boolean);
    return { main, title, description: desc ? bodyOf(desc) : title, localizations, captions, thumb, category, tags };
}

async function resumable(url, meta, file, type) {
    const size = statSync(file).size;
    const r = await call('POST', url, { json: meta, headers: { 'X-Upload-Content-Length': String(size), 'X-Upload-Content-Type': type }, raw: true });
    if (!r.ok) throw new Error(`Качване: ${r.status} ${await r.text()}`);
    const session = r.headers.get('location');
    const CHUNK = 64 * 1024 * 1024; // a multiple of 256 KiB
    const fd = openSync(file, 'r');
    try {
        let pos = 0, tries = 0;
        while (true) {
            const n = Math.min(CHUNK, size - pos);
            const buf = Buffer.alloc(n);
            readSync(fd, buf, 0, n, pos);
            const pr = await fetch(session, {
                method: 'PUT',
                headers: { Authorization: `Bearer ${await auth()}`, 'Content-Length': String(n), 'Content-Range': `bytes ${pos}-${pos + n - 1}/${size}` },
                body: buf,
            }).catch((e) => ({ status: 0, err: e }));
            if (pr.status === 200 || pr.status === 201) return pr.json();
            if (pr.status === 308) {
                const range = pr.headers.get('range');
                pos = range ? Number(range.split('-')[1]) + 1 : 0;
                tries = 0;
                log(`Качване в YouTube: ${Math.round((pos / size) * 100)} %`);
                continue;
            }
            if ((pr.status === 0 || pr.status >= 500) && tries++ < 5) {
                await new Promise((s) => setTimeout(s, 2 ** tries * 1000));
                // ask where the upload stands
                const st = await fetch(session, { method: 'PUT', headers: { Authorization: `Bearer ${await auth()}`, 'Content-Range': `bytes */${size}` } }).catch(() => null);
                if (st?.status === 200 || st?.status === 201) return st.json();
                const range = st?.headers.get('range');
                pos = range ? Number(range.split('-')[1]) + 1 : 0;
                continue;
            }
            throw new Error(`Качване: ${pr.status} ${pr.text ? await pr.text() : pr.err?.message || ''}`);
        }
    } finally { closeSync(fd); }
}

export async function captions(videoId, file, lang, name = '') {
    const boundary = `rz${Date.now()}`;
    // a track in this language (and name) already there is replaced, not doubled
    const have = await call('GET', `${API}/captions?${q({ part: 'snippet', videoId })}`).then((d) => d.items || []).catch(() => []);
    const old = have.find((c) => c.snippet.language === lang && (c.snippet.name || '') === name && c.snippet.trackKind !== 'asr');
    const meta = old ? { id: old.id, snippet: { isDraft: false } } : { snippet: { videoId, language: lang, name, isDraft: false } };
    const body = Buffer.concat([
        Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n`),
        readFileSync(file),
        Buffer.from(`\r\n--${boundary}--`),
    ]);
    await call(old ? 'PUT' : 'POST', `${UP}/captions?${q({ part: 'snippet', uploadType: 'multipart' })}`, { body, headers: { 'Content-Type': `multipart/related; boundary=${boundary}` } });
    log(`Субтитри (${lang})${old ? ' подменени' : ''}: ${file}`);
}

export async function thumbnail(videoId, file) {
    const type = extname(file).toLowerCase() === '.png' ? 'image/png' : 'image/jpeg';
    await call('POST', `${UP}/thumbnails/set?${q({ videoId })}`, { body: readFileSync(file), headers: { 'Content-Type': type } });
    log(`Миниатюра: ${file}`);
}

export async function upload(dir, { privacy = 'private', publishAt, lang } = {}) {
    dir = resolve(dir);
    const m = readDir(dir, lang);
    const status = { privacyStatus: publishAt ? 'private' : privacy, selfDeclaredMadeForKids: false, containsSyntheticMedia: true, embeddable: true };
    if (publishAt) status.publishAt = new Date(publishAt).toISOString();
    const meta = {
        snippet: { title: m.title, description: m.description, categoryId: categoryOf(m.category), defaultLanguage: m.main, defaultAudioLanguage: m.main },
        status,
        ...(Object.keys(m.localizations).length ? { localizations: m.localizations } : {}),
    };
    const parts = ['snippet', 'status', ...(meta.localizations ? ['localizations'] : [])].join(',');
    log(`YouTube: „${m.title}“ (${m.main}${Object.keys(m.localizations).length ? ' + ' + Object.keys(m.localizations).join(', ') : ''}), ${status.privacyStatus}${publishAt ? `, публикуване ${status.publishAt}` : ''}`);
    const v = await resumable(`${UP}/videos?${q({ part: parts, uploadType: 'resumable' })}`, meta, join(dir, 'video.mp4'), 'video/mp4');
    const url = `https://youtu.be/${v.id}`;
    log(`Качено: ${url} (статус: ${v.status?.privacyStatus}, ${v.status?.uploadStatus})`);
    writeFileSync(join(dir, 'youtube-id.txt'), `${v.id}\n`);
    // the rest never fails the upload itself
    for (const c of m.captions) await captions(v.id, c.file, c.lang).catch((e) => log(`Субтитри (${c.lang}) не се качиха: ${e.message}`));
    if (m.thumb) await thumbnail(v.id, m.thumb).catch((e) => log(`Миниатюрата не се качи: ${e.message} (нужен е потвърден канал)`));
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `**YouTube:** ${url} (${v.status?.privacyStatus}) · [Studio](https://studio.youtube.com/video/${v.id}/edit)\n`);
    if (v.status?.privacyStatus === 'private' && status.privacyStatus !== 'private') log('Внимание: YouTube остави видеото частно — API проектът не е одобрен (audit); публикувайте го от Studio.');
    return v;
}

export async function update(id, { title, descriptionFile, privacy, publishAt, unschedule } = {}) {
    const d = await call('GET', `${API}/videos?${q({ part: 'snippet,status', id })}`);
    const v = d.items?.[0];
    if (!v) throw new Error(`Няма видео ${id} в канала.`);
    const snippet = { ...v.snippet };
    delete snippet.thumbnails; delete snippet.localized; delete snippet.publishedAt; delete snippet.channelId; delete snippet.channelTitle; delete snippet.liveBroadcastContent;
    if (title) snippet.title = titleOf(title);
    if (descriptionFile) snippet.description = descOf(readFileSync(descriptionFile, 'utf8'));
    const status = { privacyStatus: v.status.privacyStatus, selfDeclaredMadeForKids: v.status.selfDeclaredMadeForKids ?? false, embeddable: v.status.embeddable, license: v.status.license, publicStatsViewable: v.status.publicStatsViewable, containsSyntheticMedia: v.status.containsSyntheticMedia };
    if (privacy) status.privacyStatus = privacy;
    if (publishAt) { status.privacyStatus = 'private'; status.publishAt = new Date(publishAt).toISOString(); }
    // a change without publishAt takes the video off the schedule, though the answer may still show the old
    // hour (seen 30.12.2026): the hour is sent again, unless the video is to leave the schedule
    else if (unschedule) { status.privacyStatus = 'private'; status.publishAt = null; }
    else if (!privacy && v.status.publishAt) status.publishAt = v.status.publishAt;
    const r = await call('PUT', `${API}/videos?${q({ part: 'snippet,status' })}`, { json: { id, snippet, status } });
    log(`Обновено: ${id} — „${r.snippet.title}“, ${r.status.privacyStatus}${r.status.publishAt ? `, публикуване ${r.status.publishAt}` : ''}`);
    return r;
}

// A line missing from the description of a video already up (the music's author), in every language, before the
// last line (the hashtags): everything else stays as it is on YouTube now, the owner's own changes too.
// Without --yes only shows what would change.
export function withLine(text, line) {
    const t = String(text || '').trimEnd();
    if (t.includes(line)) return t;
    const parts = t.split(/\n{2,}/), tags = /^#\S+(\s+#\S+)*$/.test(parts.at(-1)) ? parts.pop() : null;
    return [...parts, line, tags].filter(Boolean).join('\n\n');
}
export async function addLine(id, line, { yes = false } = {}) {
    if (!id || !line) throw new Error('add-line <videoId> <ред> [--yes]');
    const get = async () => (await call('GET', `${API}/videos?${q({ part: 'snippet,localizations', id })}`)).items?.[0];
    const v = await get();
    if (!v) throw new Error(`Няма видео ${id} в канала.`);
    const s = v.snippet, loc = v.localizations || {};
    const snippet = { title: s.title, description: withLine(s.description, line), categoryId: s.categoryId, ...(s.tags ? { tags: s.tags } : {}), ...(s.defaultLanguage ? { defaultLanguage: s.defaultLanguage } : {}), ...(s.defaultAudioLanguage ? { defaultAudioLanguage: s.defaultAudioLanguage } : {}) };
    const localizations = Object.fromEntries(Object.entries(loc).map(([l, x]) => [l, { title: x.title, description: withLine(x.description, line) }]));
    const long = [snippet, ...Object.values(localizations)].find((x) => Buffer.byteLength(x.description) > 5000);
    if (long) throw new Error(`Описанието става над 5000 байта: „${long.title}“`);
    const need = [s, ...Object.values(loc)].filter((x) => !String(x.description || '').includes(line)).length;
    log(`${id} — „${s.title}“: редът липсва в ${need} от ${1 + Object.keys(loc).length} описания (${Object.keys(loc).join(', ') || 'без преводи'})`);
    if (!need) return;
    log(`--- сега\n${s.description}\n--- ще стане\n${snippet.description}\n---`);
    if (!yes) { log('Нищо не е променено (за запис: --yes).'); return; }
    await call('PUT', `${API}/videos?${q({ part: Object.keys(loc).length ? 'snippet,localizations' : 'snippet' })}`, { json: { id, snippet, ...(Object.keys(loc).length ? { localizations } : {}) } });
    // (YouTube shows the old text for some seconds after a write)
    let n = await get();
    for (let i = 0; i < 6 && [n.snippet, ...Object.values(n.localizations || {})].some((x) => !x.description.includes(line)); i++) { await new Promise((r) => setTimeout(r, 10000)); n = await get(); }
    const nl = n.localizations || {};
    const kept = n.snippet.title === s.title && JSON.stringify([...(n.snippet.tags || [])].sort()) === JSON.stringify([...(s.tags || [])].sort()) && Object.keys(loc).every((l) => nl[l]?.title === loc[l].title);
    const done = [n.snippet, ...Object.values(nl)].filter((x) => x.description.includes(line)).length;
    log(`Записано: редът е в ${done} от ${1 + Object.keys(nl).length} описания; заглавия, етикети и преводи ${kept ? 'непроменени' : 'СЕ РАЗЛИЧАВАТ — провери'}`);
}

export async function comments(videoId, n = 20) {
    const where = videoId ? { videoId } : { allThreadsRelatedToChannelId: (await myChannel()).id };
    const d = await call('GET', `${API}/commentThreads?${q({ part: 'snippet,replies', ...where, maxResults: Math.min(100, n), order: 'time', textFormat: 'plainText' })}`);
    for (const t of d.items) {
        const c = t.snippet.topLevelComment.snippet;
        log(`[${t.snippet.topLevelComment.id}] ${c.publishedAt.slice(0, 16).replace('T', ' ')} ${c.authorDisplayName} (${t.snippet.videoId}, отговори: ${t.snippet.totalReplyCount}):\n  ${c.textDisplay.replace(/\n/g, '\n  ')}`);
        // the replies under it (the API gives up to five here), oldest first
        for (const r of [...(t.replies?.comments || [])].reverse()) log(`    ↳ [${r.id}] ${r.snippet.publishedAt.slice(0, 16).replace('T', ' ')} ${r.snippet.authorDisplayName}:\n      ${r.snippet.textDisplay.replace(/\n/g, '\n      ')}`);
    }
    return d.items;
}

// A top-level comment from the channel (to pin it by hand: YouTube has no API for pinning)
export async function comment(videoId, text) {
    if (!videoId || videoId === 'latest') videoId = await latestId();
    const r = await call('POST', `${API}/commentThreads?${q({ part: 'snippet' })}`, { json: { snippet: { videoId, topLevelComment: { snippet: { textOriginal: unlink(String(text)) } } } } });
    log(`Коментар ${r.id} под ${videoId} — закрепете го от приложението (⋮ → Закрепване).`);
}

export async function reply(parentId, text) {
    const r = await call('POST', `${API}/comments?${q({ part: 'snippet' })}`, { json: { snippet: { parentId, textOriginal: unlink(String(text)) } } });
    log(`Отговор: ${r.id}`);
}

// A comment off the channel's own videos: the channel's own is deleted; anyone else's is hidden
// (moderation "rejected": only the author still sees it), the way Studio removes it.
export async function removeComment(id) {
    try { await call('DELETE', `${API}/comments?${q({ id })}`); log(`Коментар ${id} изтрит.`); }
    catch (e) {
        if (!/ 40[03] /.test(e.message)) throw e;
        await call('POST', `${API}/comments/setModerationStatus?${q({ id, moderationStatus: 'rejected' })}`);
        log(`Коментар ${id} скрит (чужд коментар: вижда го само авторът).`);
    }
}

export async function stats(days = 28) {
    const end = new Date(), start = new Date(Date.now() - days * 864e5);
    const ymd = (d) => d.toISOString().slice(0, 10);
    const base = { ids: 'channel==MINE', startDate: ymd(start), endDate: ymd(end) };
    const A = 'https://youtubeanalytics.googleapis.com/v2/reports';
    const t = await call('GET', `${A}?${q({ ...base, metrics: 'views,estimatedMinutesWatched,averageViewDuration,averageViewPercentage,subscribersGained,subscribersLost,likes,comments,shares' })}`);
    const h = t.columnHeaders.map((c) => c.name), row = t.rows?.[0] || [];
    log(`Последните ${days} дни (${base.startDate} – ${base.endDate}):`);
    h.forEach((k, i) => log(`  ${k}: ${row[i] ?? 0}`));
    const top = await call('GET', `${A}?${q({ ...base, dimensions: 'video', metrics: 'views,estimatedMinutesWatched,averageViewPercentage', sort: '-views', maxResults: 10 })}`);
    if (top.rows?.length) {
        log('Най-гледани:');
        for (const [id, views, mins, pct] of top.rows) log(`  ${id}  👁 ${views}  ⏱ ${mins} мин  ${Number(pct).toFixed(0)} % изгледано`);
    }
    const src = await call('GET', `${A}?${q({ ...base, dimensions: 'insightTrafficSourceType', metrics: 'views', sort: '-views' })}`);
    if (src.rows?.length) log(`Откъде идват: ${src.rows.map(([s, v]) => `${s} ${v}`).join(', ')}`);
}


// How each video holds its viewers (YouTube Analytics; free, read only): views and watch time, how much of
// it is watched on average, how many are still there after the first 30 s and at each tenth, where the views
// come from and from which countries. Studio alone shows impressions and click-through (not in the API).
// The figures come 2–3 days late.
export function retentionAt(rows, ratio) {
    // rows: [[elapsedVideoTimeRatio, audienceWatchRatio], …] sorted; the share still watching at `ratio`
    if (!rows?.length) return null;
    let best = rows[0];
    for (const r of rows) if (Math.abs(r[0] - ratio) < Math.abs(best[0] - ratio)) best = r;
    return best[1];
}
// Does the music hold them? (sound.json of the film's "Make video" run: where the music plays.) The loss of
// viewers in points a minute with music and with the voice alone, and in the 25 s after each place where the
// music stops or comes back. The first 30 s (everyone leaves there) and the last 20 s (the end) do not count.
export function soundRetention(rows, len, { music }) {
    if (!rows?.length || !music?.length) return null;
    const at = (t) => {             // the curve between its points (YouTube gives a hundredth of the film each)
        const x = t / len, i = rows.findIndex((r) => r[0] >= x);
        if (i <= 0) return rows[i < 0 ? rows.length - 1 : 0][1];
        const [a, b] = [rows[i - 1], rows[i]];
        return a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0]);
    };
    const A = 30, Z = len - 20, loss = (a, b) => at(a) - at(b);
    const rate = (spans) => { let d = 0, s = 0; for (const [a, b] of spans) { const x = Math.max(a, A), y = Math.min(b, Z); if (y - x < 5) continue; d += loss(x, y); s += y - x; } return s ? { perMin: (d / s) * 60, sec: s } : null; };
    const bare = music.map(([, b], i) => [b, music[i + 1]?.[0] ?? len]);
    if (music[0][0] > 0) bare.unshift([0, music[0][0]]);
    const after = (list) => list.filter((t) => t >= A && t + 25 <= Z).map((t) => ({ t, perMin: (loss(t, t + 25) / 25) * 60 }));
    return { withMusic: rate(music), voiceAlone: rate(bare), stops: after(music.map((m) => m[1])), returns: after(music.filter((m) => m[0] > 0).map((m) => m[0])) };
}
export async function report(which = 'all', { sound = null } = {}) {
    const end = new Date();
    const ymd = (d) => d.toISOString().slice(0, 10);
    const A = 'https://youtubeanalytics.googleapis.com/v2/reports';
    let ids = [which];
    if (!which || which === 'all') {
        const c = await myChannel();
        const d = await call('GET', `${API}/playlistItems?${q({ part: 'contentDetails', playlistId: c.contentDetails.relatedPlaylists.uploads, maxResults: 10 })}`);
        ids = d.items.map((i) => i.contentDetails.videoId);
    }
    if (!ids.length) { log('Няма качени видеа.'); return; }
    const vids = (await call('GET', `${API}/videos?${q({ part: 'snippet,contentDetails,statistics', id: ids.join(',') })}`)).items;
    log(`Отчет до ${ymd(end)} (YouTube показва данните с 2–3 дни закъснение)`);
    for (const v of vids) {
        const len = seconds(v.contentDetails.duration);
        const f = { ids: 'channel==MINE', startDate: ymd(new Date(v.snippet.publishedAt)), endDate: ymd(end), filters: `video==${v.id}` };
        log(`\n${v.snippet.title}\n  https://youtu.be/${v.id} · ${Math.floor(len / 60)}:${String(len % 60).padStart(2, '0')} · качено ${v.snippet.publishedAt.slice(0, 10)} · общо 👁 ${v.statistics.viewCount || 0}`);
        const t = await call('GET', `${A}?${q({ ...f, metrics: 'views,estimatedMinutesWatched,averageViewDuration,averageViewPercentage,subscribersGained,likes,comments,shares' })}`).catch((e) => ({ error: e.message }));
        if (t.error) { log(`  (няма данни: ${t.error})`); continue; }
        const row = t.rows?.[0];
        if (!row || !row[0]) { log('  Още няма данни в отчетите.'); continue; }
        const [views, mins, avgDur, avgPct, subs, likes, comm, shares] = row;
        log(`  В отчета: 👁 ${views} · ⏱ ${mins} мин · средно ${avgDur} с (${Number(avgPct).toFixed(0)} % от видеото) · +${subs} абонати · 👍 ${likes} · 💬 ${comm} · ↗ ${shares}`);
        const r = await call('GET', `${A}?${q({ ...f, dimensions: 'elapsedVideoTimeRatio', metrics: 'audienceWatchRatio,relativeRetentionPerformance', sort: 'elapsedVideoTimeRatio' })}`).catch(() => ({}));
        if (r.rows?.length) {
            const pct = (x) => (x == null ? '?' : `${Math.round(x * 100)} %`);
            if (len > 30) log(`  След 30 с: ${pct(retentionAt(r.rows, 30 / len))} още гледат`);
            log(`  По десети: ${[0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1].map((x) => pct(retentionAt(r.rows, x))).join(' · ')}`);
            let drop = null;
            for (let i = 1; i < r.rows.length; i++) { const d = r.rows[i - 1][1] - r.rows[i][1]; if (!drop || d > drop.d) drop = { d, at: r.rows[i][0] }; }
            if (drop && drop.d > 0.03) { const s = Math.round(drop.at * len); log(`  Най-голям отлив: около ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} (−${Math.round(drop.d * 100)} %)`); }
            const sr = sound && Math.abs(sound.total - len) < 5 ? soundRetention(r.rows, len, sound) : null;
            if (sound && !sr) log('  Музика: картата е на друг филм (дължината не съвпада)');
            if (sr) {
                const p = (x) => (x ? `${(x.perMin * 100).toFixed(1)} пункта в минута (${Math.round(x.sec)} с)` : 'няма такова време');
                const places = (l) => l.map((x) => `${Math.floor(x.t / 60)}:${String(Math.round(x.t) % 60).padStart(2, '0')} ${(x.perMin * 100).toFixed(1)}`).join(' · ') || 'няма';
                log(`  Губим зрители с музика: ${p(sr.withMusic)}; само с глас: ${p(sr.voiceAlone)}`);
                log(`  След като музиката спре: ${places(sr.stops)}`);
                log(`  След като се върне: ${places(sr.returns)}`);
                if (views < 500) log(`  (само ${views} гледания: разликите още може да са случайни)`);
            }
            const rel = r.rows.map((x) => x[2]).filter((x) => x != null);
            if (rel.length) log(`  Спрямо видеа със същата дължина в YouTube: ${(rel.reduce((a, b) => a + b, 0) / rel.length).toFixed(2)} (0,5 = средно)`);
        }
        const src = await call('GET', `${A}?${q({ ...f, dimensions: 'insightTrafficSourceType', metrics: 'views', sort: '-views' })}`).catch(() => ({}));
        if (src.rows?.length) log(`  Откъде: ${src.rows.map(([x, n]) => `${x} ${n}`).join(', ')}`);
        const geo = await call('GET', `${A}?${q({ ...f, dimensions: 'country', metrics: 'views', sort: '-views', maxResults: 5 })}`).catch(() => ({}));
        if (geo.rows?.length) log(`  Държави: ${geo.rows.map(([x, n]) => `${x} ${n}`).join(', ')}`);
    }
    log('\nПоказвания и процент кликвания (CTR) има само в Studio → Анализ → Обхват.');
}

// The newest upload (for "latest")
async function latestId() {
    const c = await myChannel();
    const d = await call('GET', `${API}/playlistItems?${q({ part: 'contentDetails', playlistId: c.contentDetails.relatedPlaylists.uploads, maxResults: 1 })}`);
    const id = d.items?.[0]?.contentDetails.videoId;
    if (!id) throw new Error('В канала няма качени видеа.');
    return id;
}

// A write costs 50 quota points of the 10 000 a day, a read 1: nothing is written that is already so.
// same(want, have): every field of `want` equals the one in `have` (extra fields in `have` are ignored;
// strings compared trimmed, arrays in order)
export function same(want, have) {
    if (Array.isArray(want)) return Array.isArray(have) && want.length === have.length && want.every((x, i) => same(x, have[i]));
    if (want && typeof want === 'object') return !!have && typeof have === 'object' && Object.keys(want).every((k) => same(want[k], have[k]));
    if (typeof want === 'string' || typeof have === 'string') return String(want ?? '').trim() === String(have ?? '').trim();
    return want === have || (want == null && have == null);
}

// The playlist of a category (by its title in its default language), created if missing; with
// write: false only found (a Short's link needs the id, not an update)
async function playlistsByCategory(cfg, { write = true } = {}) {
    const have = [];
    let page;
    do {
        const d = await call('GET', `${API}/playlists?${q({ part: 'snippet,status,localizations', mine: 'true', maxResults: 50, pageToken: page })}`);
        have.push(...d.items);
        page = d.nextPageToken;
    } while (page);
    const out = {};
    for (const p of cfg.playlists || []) {
        const dl = p.defaultLanguage || cfg.defaultLanguage;
        const title = p.title[dl];
        const body = {
            snippet: { title, description: p.description?.[dl] || '', defaultLanguage: dl, tags: p.tags || [] },
            status: { privacyStatus: 'public' },
            localizations: Object.fromEntries(Object.keys(p.title).filter((l) => l !== dl).map((l) => [l, { title: p.title[l], description: p.description?.[l] || '' }])),
        };
        const found = have.find((x) => x.snippet.title === title);
        if (found && (!write || same(body, { snippet: found.snippet, status: found.status, localizations: found.localizations || {} }))) {
            if (write) log(`Плейлист (без промяна): ${title} — ${found.id}`);
            out[p.category] = found.id;
        } else if (found) {
            await call('PUT', `${API}/playlists?${q({ part: 'snippet,status,localizations' })}`, { json: { id: found.id, ...body } });
            log(`Плейлист (обновен): ${title} — ${found.id}`);
            out[p.category] = found.id;
        } else if (write) {
            const r = await call('POST', `${API}/playlists?${q({ part: 'snippet,status,localizations' })}`, { json: body });
            log(`Плейлист (нов): ${title} — ${r.id}`);
            out[p.category] = r.id;
        }
    }
    return out;
}

// The channel itself: description in every language, keywords, country, default language, not for kids, playlists
export async function channelApply(file) {
    const cfg = loadConfig(file);
    const c = (await call('GET', `${API}/channels?${q({ part: 'brandingSettings,localizations,status', mine: 'true' })}`)).items[0];
    const dl = cfg.defaultLanguage;
    const keywords = cfg.keywords.map((k) => (/\s/.test(k) ? `"${k}"` : k)).join(' ');
    if (keywords.length > 500) throw new Error(`Ключовите думи са ${keywords.length} знака (най-много 500).`);
    for (const [l, d] of Object.entries(cfg.description)) if (d.length > 1000) throw new Error(`Описанието (${l}) е ${d.length} знака (най-много 1000).`);
    const branding = {
        channel: { ...c.brandingSettings.channel, title: cfg.title, description: cfg.description[dl], keywords, defaultLanguage: dl, country: cfg.country,
            // the film shown at the top of the channel to visitors who are not subscribed yet
            ...(cfg.layout?.trailer ? { unsubscribedTrailer: cfg.layout.trailer } : {}) },
        ...(c.brandingSettings.image ? { image: c.brandingSettings.image } : {}),
    };
    const localizations = Object.fromEntries(Object.entries(cfg.description).filter(([l]) => l !== dl).map(([l, d]) => [l, { title: cfg.title, description: d }]));
    // (the API takes brandingSettings only on its own)
    const sameBrand = same(branding.channel, c.brandingSettings.channel), sameLoc = same(localizations, c.localizations || {});
    if (!sameBrand) await call('PUT', `${API}/channels?${q({ part: 'brandingSettings' })}`, { json: { id: c.id, brandingSettings: branding } });
    if (!sameLoc) await call('PUT', `${API}/channels?${q({ part: 'localizations' })}`, { json: { id: c.id, localizations } });
    if (sameBrand && sameLoc) log('Канал: описанието и настройките вече са такива');
    else log(`Канал: описание (${dl}) + ${Object.keys(localizations).length} превода (${Object.keys(localizations).join(', ')}), ${keywords.length} знака ключови думи, държава ${cfg.country}`);
    if (typeof cfg.madeForKids === 'boolean' && c.status?.selfDeclaredMadeForKids !== cfg.madeForKids) {
        await call('PUT', `${API}/channels?${q({ part: 'status' })}`, { json: { id: c.id, status: { selfDeclaredMadeForKids: cfg.madeForKids } } })
            .then(() => log(`Канал: за деца — ${cfg.madeForKids ? 'да' : 'не'}`))
            .catch((e) => log(`Канал: „за деца“ не се зададе през API (${e.message}) — задайте го в Studio → Настройки → Канал → Разширени настройки.`));
    }
    if (cfg.layout?.trailer) log(`Канал: представено видео за неабонирани — https://youtu.be/${cfg.layout.trailer}`);
    await playlistsByCategory(cfg);
    // sections of the channel page that only stand empty (e.g. past live streams on a channel without them)
    for (const type of cfg.layout?.removeSections || []) {
        const sec = await call('GET', `${API}/channelSections?${q({ part: 'snippet', mine: 'true' })}`).catch(() => ({ items: [] }));
        for (const x of sec.items.filter((i) => i.snippet.type === type)) {
            await call('DELETE', `${API}/channelSections?${q({ id: x.id })}`)
                .then(() => log(`Канал: махнат раздел ${type}`))
                .catch((e) => log(`Канал: раздел ${type} не се махна през API (${e.message}) — Studio → Персонализиране → Оформление.`));
        }
    }
}

// A video uploaded by hand: its title, description, languages, captions, playlist and AI disclosure
// from a "Make video" output (<dir>); the visibility stays as the author set it
export async function meta(dir, id, { lang, vars = {} } = {}) {
    dir = resolve(dir);
    if (!id || id === 'latest') id = await latestId();
    const m = readDir(dir, lang, { needVideo: false });
    const cfg = loadConfig();
    const pl = (cfg.playlists || []).find((p) => p.category === m.category);
    // a Short's link to its film plays on in the film's playlist (?list=…): after the film YouTube
    // plays our next film, not someone else's
    if (vars.VIDEO && pl && !vars.VIDEO.includes('?')) {
        const pid = (await playlistsByCategory({ ...cfg, playlists: [pl] }, { write: false }).catch(() => ({})))[pl.category];
        if (pid) vars = { ...vars, VIDEO: `${vars.VIDEO}?list=${pid}` };
    }
    // {{VIDEO}} (a Short's link to its film) and other placeholders
    const fill = (t) => String(t).replace(/\{\{(\w+)\}\}/g, (x, k) => vars[k] ?? x);
    m.description = fill(m.description);
    for (const l of Object.keys(m.localizations)) m.localizations[l] = { title: fill(m.localizations[l].title), description: fill(m.localizations[l].description) };
    const v = (await call('GET', `${API}/videos?${q({ part: 'snippet,status,localizations', id })}`)).items?.[0];
    if (!v) throw new Error(`Няма видео ${id} в канала.`);
    const tags = [...new Set([...m.tags, ...(pl?.tags || []), 'GoDeeper'])].filter((t, i, a) => a.slice(0, i + 1).join(',').length <= 480).slice(0, 30);
    const snippet = { title: m.title, description: m.description, categoryId: categoryOf(m.category, cfg), defaultLanguage: m.main, defaultAudioLanguage: m.main, tags };
    const status = { privacyStatus: v.status.privacyStatus, selfDeclaredMadeForKids: false, containsSyntheticMedia: true, embeddable: true, license: v.status.license || 'youtube', publicStatsViewable: true };
    if (v.status.publishAt) status.publishAt = v.status.publishAt;
    const parts = ['snippet', 'status', ...(Object.keys(m.localizations).length ? ['localizations'] : [])];
    const want = { snippet, status, ...(parts.includes('localizations') ? { localizations: m.localizations } : {}) };
    if (same(want, { snippet: v.snippet, status: v.status, localizations: v.localizations || {} })) log(`Видео ${id}: заглавията и описанията вече са такива`);
    else await call('PUT', `${API}/videos?${q({ part: parts.join(',') })}`, { json: { id, ...want } });
    log(`Видео ${id}: „${m.title}“ (${m.main}${Object.keys(m.localizations).length ? ' + ' + Object.keys(m.localizations).join(', ') : ''}), категория ${CATEGORY_NAME[snippet.categoryId] || snippet.categoryId}, AI отметка, видимост: ${status.privacyStatus}`);
    // captions: the ones already there (by language) are left alone
    const have = await call('GET', `${API}/captions?${q({ part: 'snippet', videoId: id })}`).then((d) => d.items.filter((c) => c.snippet.trackKind !== 'asr').map((c) => c.snippet.language)).catch(() => []);
    for (const c of m.captions) {
        if (have.includes(c.lang)) { log(`Субтитри (${c.lang}): вече ги има`); continue; }
        await captions(id, c.file, c.lang).catch((e) => log(`Субтитри (${c.lang}) не се качиха: ${e.message}`));
    }
    if (m.thumb) await thumbnail(id, m.thumb).catch((e) => log(`Миниатюрата не се качи: ${e.message}`));
    // the playlist of its category
    let plan = {};
    try { plan = JSON.parse(readFileSync(join(dir, 'plan.json'), 'utf8')); } catch {}
    if (pl && plan.playlist !== false) {
        const ids = await playlistsByCategory({ ...cfg, playlists: [pl] }, { write: false });
        const pid = ids[pl.category];
        if (!pid) log(`Плейлистът „${pl.title[pl.defaultLanguage || cfg.defaultLanguage]}“ липсва — пуснете channel-apply`);
        const inList = !pid || await call('GET', `${API}/playlistItems?${q({ part: 'contentDetails', playlistId: pid, videoId: id })}`).then((d) => d.items.length > 0).catch(() => false);
        if (!inList) { await call('POST', `${API}/playlistItems?${q({ part: 'snippet' })}`, { json: { snippet: { playlistId: pid, resourceId: { kind: 'youtube#video', videoId: id } } } }); log(`Добавено в плейлиста: ${pl.title[pl.defaultLanguage || cfg.defaultLanguage]}`); }
    }
    // the comment (the film's pinned question and credits, a Short's link to the film) — only once
    const cf = ['pinned.txt', 'comment.txt'].map((f) => join(dir, f)).find(existsSync);
    if (cf) {
        const me = (await myChannel()).id;
        const mine = await call('GET', `${API}/commentThreads?${q({ part: 'snippet', videoId: id, maxResults: 100 })}`).then((d) => d.items.some((t) => t.snippet.topLevelComment.snippet.authorChannelId?.value === me)).catch(() => false);
        if (mine) log('Коментар: каналът вече е писал под видеото');
        else await comment(id, fill(readFileSync(cf, 'utf8').trim())).catch((e) => log(`Коментарът не се публикува: ${e.message}`));
    }
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `**Метаданни приложени:** https://youtu.be/${id} · [Studio](https://studio.youtube.com/video/${id}/edit)\n`);
}

// The Shorts of a film (shorts.mjs folders short-N with plan.json {duration}) put on the uploads they
// belong to: matched by length (±1,5 s) among the recent uploads under 3 minutes; each gets its texts
// in every language, the link to the film ({{VIDEO}}) and its comment
const seconds = (d) => { const m = String(d || '').match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/); return m ? (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0) : 0; };
export function matchShorts(folders, uploads, film) {
    const used = new Set([film]), out = [];
    for (const f of folders) {
        const u = uploads.filter((v) => !used.has(v.id) && v.seconds > 0 && v.seconds <= 180 && Math.abs(v.seconds - f.duration) <= 1.5)
            .sort((x, y) => Math.abs(x.seconds - f.duration) - Math.abs(y.seconds - f.duration))[0];
        if (u) { used.add(u.id); out.push({ folder: f.dir, id: u.id }); }
    }
    return out;
}
export async function metaShorts(dir, film) {
    dir = resolve(dir);
    const c = await myChannel();
    const d = await call('GET', `${API}/playlistItems?${q({ part: 'contentDetails', playlistId: c.contentDetails.relatedPlaylists.uploads, maxResults: 25 })}`);
    const ids = d.items.map((i) => i.contentDetails.videoId);
    const v = ids.length ? (await call('GET', `${API}/videos?${q({ part: 'contentDetails,snippet', id: ids.join(',') })}`)).items : [];
    const uploads = v.map((x) => ({ id: x.id, seconds: seconds(x.contentDetails.duration), title: x.snippet.title }));
    if (!film || film === 'latest') film = uploads.find((u) => u.seconds > 180)?.id;
    if (!film) throw new Error('Не намирам филма (качено видео над 3 минути).');
    const folders = readdirSync(dir).filter((f) => /^short-\d+$/.test(f)).sort().map((f) => {
        let p = {}; try { p = JSON.parse(readFileSync(join(dir, f, 'plan.json'), 'utf8')); } catch {}
        return { dir: join(dir, f), duration: Number(p.duration) || 0 };
    }).filter((f) => f.duration);
    const pairs = matchShorts(folders, uploads, film);
    log(`Филм ${film}; Shorts: ${pairs.length} от ${folders.length} разпознати`);
    for (const f of folders) if (!pairs.some((p) => p.folder === f.dir)) log(`  ${f.dir.split('/').pop()} (${f.duration.toFixed(1)} с): няма качено видео с тази дължина`);
    for (const p of pairs) { log(`  ${p.folder.split('/').pop()} → ${p.id}`); await meta(p.folder, p.id, { vars: { VIDEO: film } }); }
}

// The Shorts of a film uploaded (shorts.mjs: short-N.mp4 beside its folder short-N): each goes up with its
// own texts, then gets the link to the film ({{VIDEO}}), every language and its comment at once — by the
// id the upload returned (matching by length would miss an upload YouTube has not processed yet)
export async function uploadShorts(dir, film, { privacy = 'private', publishAt } = {}) {
    dir = resolve(dir);
    if (!film) throw new Error('Нужен е филмът: upload-shorts <папка> <videoId на филма>');
    const folders = readdirSync(dir).filter((f) => /^short-\d+$/.test(f)).sort();
    for (const f of folders) {
        const d = join(dir, f), mp4 = join(dir, `${f}.mp4`);
        if (!existsSync(join(d, 'video.mp4')) && existsSync(mp4)) copyFileSync(mp4, join(d, 'video.mp4'));
        const v = await upload(d, { privacy, publishAt });
        await meta(d, v.id, { vars: { VIDEO: film } });
    }
}

// Where the demand is not met (a "content gap"), by the supply YouTube shows for each search: the top
// 20 videos of a query (search 100 quota points, videos and channels 1 each). A gap: the top results are
// old, or small channels get views far beyond their size there (viewers take what there is), or few
// results are long and recent. <file>: one search a line. → a table and gap.json
export async function gap(file, { out = 'gap.json' } = {}) {
    const qs = readFileSync(file, 'utf8').split('\n').map((x) => x.trim()).filter((x) => x && !x.startsWith('#'));
    const now = Date.now(), year = 365.25 * 864e5, med = (a) => { const b = [...a].sort((x, y) => x - y); return b.length ? b[Math.floor(b.length / 2)] : 0; };
    const rows = [];
    for (const query of qs) {
        try {
            const s = await call('GET', `${API}/search?${q({ part: 'snippet', type: 'video', q: query, maxResults: 20, relevanceLanguage: 'en', order: 'relevance' })}`);
            const ids = s.items.map((i) => i.id.videoId).filter(Boolean);
            if (!ids.length) { rows.push({ query, n: 0 }); continue; }
            const vs = (await call('GET', `${API}/videos?${q({ part: 'snippet,statistics,contentDetails', id: ids.join(',') })}`)).items;
            const chIds = [...new Set(vs.map((v) => v.snippet.channelId))];
            const chs = Object.fromEntries((await call('GET', `${API}/channels?${q({ part: 'statistics', id: chIds.join(',') })}`)).items.map((c) => [c.id, +c.statistics.subscriberCount || 0]));
            const V = vs.map((v) => ({ views: +v.statistics.viewCount || 0, age: (now - Date.parse(v.snippet.publishedAt)) / year, len: seconds(v.contentDetails.duration), subs: chs[v.snippet.channelId] || 0, title: v.snippet.title, id: v.id }));
            const long = V.filter((v) => v.len >= 240);
            const r = {
                query, n: V.length,
                views: med(V.map((v) => v.views)), top: Math.max(...V.map((v) => v.views)),
                age: +med(V.map((v) => v.age)).toFixed(1),
                old: +(V.filter((v) => v.age > 3).length / V.length).toFixed(2),
                // a video that got more views than its channel has subscribers ×3: demand pulling a small channel up
                outliers: +(V.filter((v) => v.subs > 0 && v.views > 3 * v.subs).length / V.length).toFixed(2),
                longRecent: long.filter((v) => v.age < 2).length,
                best: V.sort((a, b) => b.views - a.views).slice(0, 3).map((v) => ({ title: v.title, views: v.views, age: +v.age.toFixed(1), subs: v.subs, id: v.id })),
            };
            rows.push(r);
            log(`${query.padEnd(42)} 👁 медиана ${String(r.views).padStart(9)}  възраст ${String(r.age).padStart(4)} г.  стари ${Math.round(r.old * 100)}%  малки канали над ръста си ${Math.round(r.outliers * 100)}%  дълги и нови ${r.longRecent}`);
        } catch (e) { log(`${query}: ${e.message}`); if (/quota/i.test(e.message)) break; }
    }
    writeFileSync(out, JSON.stringify(rows, null, 1));
    return rows;
}

// Every channel setting the API shows (read-only)
export async function channel() {
    const d = await call('GET', `${API}/channels?${q({ part: 'id,snippet,brandingSettings,localizations,status,topicDetails,contentDetails,statistics', mine: 'true' })}`);
    const c = d.items?.[0];
    log(JSON.stringify(c, null, 2));
    const sec = await call('GET', `${API}/channelSections?${q({ part: 'snippet,contentDetails', mine: 'true' })}`).catch((e) => ({ error: e.message }));
    log('channelSections:', JSON.stringify(sec.items || sec, null, 2));
    const pl = await call('GET', `${API}/playlists?${q({ part: 'snippet,status', mine: 'true', maxResults: 50 })}`).catch((e) => ({ error: e.message }));
    log('playlists:', JSON.stringify((pl.items || []).map((p) => ({ id: p.id, title: p.snippet.title, privacy: p.status.privacyStatus })), null, 2));
    return c;
}

// The language codes YouTube knows (for localizations) and a video's current localizations
export async function languages(id) {
    const l = await call('GET', `${API}/i18nLanguages?${q({ part: 'snippet', hl: 'en' })}`);
    log(l.items.map((x) => `${x.snippet.hl}=${x.snippet.name}`).join(' | '));
    if (id) {
        const v = (await call('GET', `${API}/videos?${q({ part: 'localizations,snippet', id })}`)).items?.[0];
        log(`${id}: default ${v?.snippet.defaultLanguage}/${v?.snippet.defaultAudioLanguage}, localizations: ${Object.keys(v?.localizations || {}).join(', ')}`);
    }
}

export async function remove(id) {
    await call('DELETE', `${API}/videos?${q({ id })}`);
    log(`Изтрито: ${id}`);
}

// ---------- CLI ----------
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    let argv = process.argv.slice(2);
    // from the workflow: the command and its arguments come through the environment (no shell quoting)
    if (argv[0] === '--from-env') {
        const a = (process.env.YT_ARGS || '').trim();
        argv = [process.env.YT_CMD, ...(a.startsWith('[') ? JSON.parse(a) : a ? a.split(/\s+/) : [])];
    }
    const [cmd, ...args] = argv;
    const { f, rest } = flags(args);
    try {
        if (cmd === 'whoami') await whoami();
        else if (cmd === 'channel') await channel();
        else if (cmd === 'channel-apply') await channelApply(rest[0]);
        else if (cmd === 'meta') await meta(rest[0], rest[1], { lang: f.lang, vars: f.video ? { VIDEO: f.video } : {} });
        else if (cmd === 'meta-shorts') await metaShorts(rest[0], rest[1]);
        else if (cmd === 'upload-shorts') await uploadShorts(rest[0], rest[1], { privacy: f.privacy || 'private', publishAt: f['publish-at'] });
        else if (cmd === 'languages') await languages(rest[0]);
        else if (cmd === 'list') await list(Number(rest[0]) || 20);
        else if (cmd === 'upload') await upload(rest[0], { privacy: f.privacy || 'private', publishAt: f['publish-at'], lang: f.lang });
        else if (cmd === 'update') await update(rest[0], { title: f.title, descriptionFile: f['description-file'], privacy: f.privacy, publishAt: f['publish-at'], unschedule: !!f.unschedule });
        else if (cmd === 'add-line') await addLine(rest[0], rest.slice(1).join(' '), { yes: !!f.yes });
        else if (cmd === 'captions') await captions(rest[0], rest[1], rest[2]);
        else if (cmd === 'thumbnail') await thumbnail(rest[0], rest[1]);
        else if (cmd === 'comments') await comments(rest[0] && !/^\d+$/.test(rest[0]) ? rest[0] : undefined, Number(rest.find((x) => /^\d+$/.test(x))) || 20);
        else if (cmd === 'reply') await reply(rest[0], rest.slice(1).join(' '));
        else if (cmd === 'remove-comment') await removeComment(rest[0]);
        else if (cmd === 'comment') await comment(rest[0], f.file ? readFileSync(f.file, 'utf8').trim() : rest.slice(1).join(' '));
        else if (cmd === 'stats') await stats(Number(rest[0]) || 28);
        else if (cmd === 'report') await report(rest[0] || 'all', { sound: f.sound && existsSync(f.sound) ? JSON.parse(readFileSync(f.sound, 'utf8')) : null });
        else if (cmd === 'gap') await gap(rest[0], { out: f.out || 'gap.json' });
        else if (cmd === 'delete') { if (!f.yes) throw new Error('Изтриването иска --yes.'); await remove(rest[0]); }
        else { console.error('whoami | list [N] | upload <dir> | update <id> | captions <id> <srt> <lang> | thumbnail <id> <img> | comments [id] [N] | reply <commentId> <text> | stats [days] | report [id|all] | delete <id> --yes'); process.exit(1); }
    } catch (e) { console.error(e.message); process.exit(1); }
}
