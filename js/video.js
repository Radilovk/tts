// "Видео": a topic or a text → a narrated documentary video with real footage that fits each
// sentence. The video is made on the server side (scripts/video/make-video.mjs in GitHub
// Actions, ~15–25 min); the app files the request at the worker (/videos), shows its state,
// and plays, shares or opens the finished video.

import { libraryApi } from './shared.js';

const DRAFT = 'rz_video_draft';
const SEEN = 'rz_video_seen';           // ids of finished videos the owner was already told about
// Length: the first N characters of the narration (0 = the whole text, or ~25 min from a topic)
const LENGTHS = [
    { n: 4000, label: 'Кратко', note: '~5 мин' },
    { n: 10000, label: 'Средно', note: '~13 мин' },
    { n: 0, label: 'Пълно', note: '~15 мин' },
];
const DEFAULT_DRAFT = { source: 'topic', topic: '', myth: '', text: '', title: '', maxChars: 4000, category: 'science', media: '', format: 'film' };
// a Short: a vertical video of under a minute from its own script (one striking, sourced fact)
const SHORT_CHARS = 1100;
// The topic decides the rules for writing and the languages of the dubbed tracks (see README)
const CATEGORIES = [
    { id: 'health', label: 'Здраве, красота, хранене, anti-aging', langs: ['en', 'de', 'es'] },
    { id: 'science', label: 'Наука, биология, история, философия', langs: ['en', 'de', 'es', 'fr'] },
    { id: 'politics', label: 'Политика: идеи и история', langs: ['en'] },
    { id: 'politics-bg', label: 'Политика: България', langs: [] },
];
const LANG_NAMES = { en: 'английски', de: 'немски', es: 'испански', fr: 'френски' };
let reviewing = null;     // { id, title, text } — a script open for approval

let ui = null;
let draft = loadDraft();
let list = null;        // last list from the server (null = not loaded)
let poll = 0;

function loadDraft() {
    try { return { ...DEFAULT_DRAFT, ...JSON.parse(localStorage.getItem(DRAFT) || '{}') }; } catch { return { ...DEFAULT_DRAFT }; }
}
const saveDraft = () => localStorage.setItem(DRAFT, JSON.stringify(draft));
const $ = (s, root = document) => root.querySelector(s);

async function api(path, opts = {}) {
    const base = libraryApi();
    if (!base) throw new Error('Няма адрес на сървъра (LIBRARY_API).');
    const key = ui.settings().apiKey;
    if (!key) throw new Error('Нужен е Google API ключ (Настройки).');
    const r = await fetch(base + path, { ...opts, headers: { 'X-Rz-Key': key, ...(opts.body ? { 'Content-Type': 'application/json' } : {}) } });
    let d = null;
    try { d = await r.json(); } catch {}
    if (r.status === 404 && !d?.videos && path === '/videos') throw new Error('Сървърът още не поддържа видео — нужна е новата му версия.');
    if (!r.ok) throw new Error(d?.error || `Сървърът отговори с грешка ${r.status}.`);
    return d;
}

// ---- The owner's own clips and photos: links (one a line, a note after " — "), or files uploaded to the
// server (each becomes a link). The video's assembly shows each once where it fits (scripts/video/media.mjs).
// any picture (the video pipeline turns it into a JPEG of the right size), clips MP4, WEBM, MOV
const MEDIA_TYPES = 'image/*,video/mp4,video/webm,video/quicktime';
const IMAGE_EXT = { jpg: 'jpeg', jpeg: 'jpeg', jfif: 'jpeg', png: 'png', webp: 'webp', gif: 'gif', bmp: 'bmp', tif: 'tiff', tiff: 'tiff', heic: 'heic', heif: 'heif', avif: 'avif' };
// what the file picker offers: MIME types only — a phone's picker (Android) gets them as a list and an
// extension like ".zip" in it is not a type; octet-stream for a .md or .heic the phone cannot name
const PICK_TYPES = 'image/*,video/*,text/plain,text/markdown,text/csv,text/comma-separated-values,application/zip,application/x-zip-compressed,application/octet-stream';
const VIDEO_EXT = { mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime' };
// a list or text with links (.txt, .md, .csv) or a .zip of pictures: the video pipeline opens them
const DOC_TYPES = { txt: 'text/plain', md: 'text/markdown', csv: 'text/csv', zip: 'application/zip' };
const PART_BYTES = 90 * 1024 * 1024;    // a larger file goes in parts (the server takes ≤95 MB a request)
export function parseMedia(text) {
    return String(text || '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
        const m = l.match(/^(https:\/\/\S+)(?:\s+[—–-]\s*(.*))?$/);
        return m ? { url: m[1], note: (m[2] || '').trim().slice(0, 200) } : null;
    }).filter(Boolean).slice(0, 40);
}
function mediaHtml() {
    const n = parseMedia(draft.media).length;
    return `<div class="group">
        <div class="group-title">Свои кадри (по желание)</div>
        <textarea id="vdMedia" class="input" rows="3" spellcheck="false" placeholder="Връзки към снимки или клипове, по една на ред. Бележка след „ — “, напр.: https://… — за лабораторията">${ui.esc(draft.media || '')}</textarea>
        <div class="catalog-actions"><button class="btn btn-ghost btn-sm" id="vdPick">Качи снимки, клипове, списък или zip</button></div>
        <input type="file" id="vdFiles" multiple accept="${PICK_TYPES}" hidden>
        <p class="hint" id="vdMediaInfo">${n ? `${n} свои кадъра. ` : ''}Може и текстов файл (списък или бележки с връзки и описания) или zip със снимки и клипове — отварят се и всичко в тях става свой кадър. Моделът ги слага там, където пасват по смисъл; всеки, който пасне, се показва поне веднъж. Снимка може да е от всякакъв вид и размер — подготвя се сама. Връзка от YouTube или социалните мрежи не става — качете самия файл. Правата върху тях са ваши.</p>
    </div>`;
}
function wireMedia(body) {
    const ta = $('#vdMedia', body), info = $('#vdMediaInfo', body), files = $('#vdFiles', body);
    if (!ta) return;
    ta.oninput = () => { draft.media = ta.value; saveDraft(); };
    $('#vdPick', body).onclick = (e) => { e.preventDefault(); e.stopPropagation(); files.click(); };
    files.onchange = async () => {
        const list = [...files.files];
        files.value = '';
        for (const [i, f] of list.entries()) {
            info.textContent = `Качвам ${i + 1} от ${list.length}: ${f.name}…`;
            try {
                const d = await uploadMedia(f, (k, n) => { info.textContent = `Качвам ${i + 1} от ${list.length}: ${f.name} — част ${k} от ${n}…`; });
                draft.media = `${(draft.media || '').trim()}\n${d.url}`.trim();
                ta.value = draft.media;
                saveDraft();
            } catch (err) { ui.toast(`${f.name}: ${err.message}`, { error: true, duration: 7000 }); }
        }
        info.textContent = `${parseMedia(draft.media).length} свои кадъра. Можете да добавите бележка след връзката: „ — за коя част е“.`;
    };
}
// the type the server is told: the phone's, or from the name when the phone gives none
function mediaType(file) {
    const ext = (file.name.match(/\.(\w+)$/)?.[1] || '').toLowerCase();
    if (DOC_TYPES[ext]) return DOC_TYPES[ext];
    if (VIDEO_EXT[ext]) return VIDEO_EXT[ext];
    if (/^image\//.test(file.type) && !/svg/.test(file.type)) return file.type;
    if (IMAGE_EXT[ext]) return `image/${IMAGE_EXT[ext]}`;
    if (/^video\/(mp4|webm|quicktime)$/.test(file.type)) return file.type;
    if (file.type === 'video/x-m4v') return 'video/mp4';
    return '';
}
async function uploadMedia(file, onPart) {
    const base = libraryApi();
    if (!base) throw new Error('Няма адрес на сървъра (LIBRARY_API).');
    const type = mediaType(file);
    if (!type) throw new Error('този вид файл не става (снимка, клип MP4, WEBM, MOV, списък TXT, MD, CSV или ZIP)');
    const key = ui.settings().apiKey;
    const ask = async (url, opt) => {
        const r = await fetch(url, opt);
        let d = null;
        try { d = await r.json(); } catch {}
        if (!r.ok) throw new Error(d?.error || `сървърът отговори с ${r.status}`);
        return d || {};
    };
    const name = encodeURIComponent(file.name);
    if (file.size <= PART_BYTES) {
        const d = await ask(`${base}/files?name=${name}`, { method: 'PUT', headers: { 'X-Rz-Key': key, 'Content-Type': type }, body: file });
        if (!d.url) throw new Error('сървърът не върна връзка');
        return d;
    }
    // a large file: in parts of 90 MB
    const { id, upload } = await ask(`${base}/files?name=${name}&multipart=1`, { method: 'POST', headers: { 'X-Rz-Key': key, 'Content-Type': type } });
    const parts = [];
    const n = Math.ceil(file.size / PART_BYTES);
    for (let k = 0; k < n; k++) {
        onPart?.(k + 1, n);
        const p = await ask(`${base}/files/${id}?upload=${encodeURIComponent(upload)}&part=${k + 1}`, { method: 'PUT', headers: { 'X-Rz-Key': key }, body: file.slice(k * PART_BYTES, (k + 1) * PART_BYTES) });
        parts.push({ part: p.part, etag: p.etag });
    }
    const d = await ask(`${base}/files/${id}?upload=${encodeURIComponent(upload)}`, { method: 'POST', headers: { 'X-Rz-Key': key, 'Content-Type': 'application/json' }, body: JSON.stringify({ parts, size: file.size }) });
    if (!d.url) throw new Error('сървърът не върна връзка');
    return d;
}

export function initVideo(helpers) {
    ui = helpers;
    // Once at start: tell about a video that became ready while the app was closed
    setTimeout(() => refresh().then(announce).catch(() => {}), 6000);
}

async function refresh() {
    list = ((await api('/videos')).videos || []).sort((a, b) => b.created - a.created);
    return list;
}

function announce(videos) {
    const seen = new Set(JSON.parse(localStorage.getItem(SEEN) || '[]'));
    const scripts = videos.filter((v) => v.status === 'script' && !seen.has(`s-${v.id}`));
    if (scripts.length) {
        scripts.forEach((v) => seen.add(`s-${v.id}`));
        localStorage.setItem(SEEN, JSON.stringify([...seen].slice(-200)));
        ui.toast(`Сценарият „${scripts[0].title}“ чака одобрение.`, { duration: 10000, action: { label: 'Виж', run: openVideo } });
    }
    const fresh = videos.filter((v) => v.status === 'done' && !seen.has(v.id));
    if (!fresh.length) return;
    videos.filter((v) => v.status === 'done').forEach((v) => seen.add(v.id));
    localStorage.setItem(SEEN, JSON.stringify([...seen].slice(-200)));
    ui.toast(fresh.length === 1 ? `Видеото „${fresh[0].title}“ е готово.` : `${fresh.length} видеа са готови.`, { duration: 10000, action: { label: 'Виж', run: openVideo } });
}

const STATUS = {
    queued: 'Чака ред',
    script: 'Сценарий за одобрение',
    running: 'Прави се (~10 мин)',
    done: 'Готово',
    failed: 'Не се получи',
};
const when = (t) => new Date(t).toLocaleString('bg-BG', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

function itemHtml(v) {
    const meta = [when(v.created), v.minutes ? `${v.minutes} мин` : '', v.shots ? `${v.shots} кадъра` : ''].filter(Boolean).join(' · ');
    return `<div class="usage-item vd-item" data-id="${v.id}">
        <div class="top"><span>${v.format === 'short' ? '▮ Short · ' : ''}${ui.esc(v.title || 'Видео')}</span><span class="vd-st vd-${v.status}">${STATUS[v.status] || v.status}</span></div>
        <div class="sub">${ui.esc(meta)}${v.progress && v.status === 'running' ? ` · ${ui.esc(v.progress)}` : ''}${v.error ? ` · ${ui.esc(v.error)}` : ''}</div>
        ${v.status === 'done' && v.url ? `
            <div class="vd-player" hidden></div>
            <div class="catalog-actions vd-actions">
                <button class="btn btn-primary btn-sm" data-vd="play">Гледай</button>
                <button class="btn btn-ghost btn-sm" data-vd="share">Сподели линка</button>
                <a class="btn btn-ghost btn-sm" href="${ui.esc(v.url)}" target="_blank" rel="noopener" download>Изтегли</a>
                <button class="btn btn-ghost btn-sm" data-vd="del" title="Премахни от списъка">✕</button>
            </div>` : v.status === 'failed' ? `
            <div class="catalog-actions vd-actions">
                <button class="btn btn-ghost btn-sm" data-vd="retry">Опитай отново</button>
                <button class="btn btn-ghost btn-sm" data-vd="del">Премахни</button>
            </div>` : v.status === 'queued' ? `
            <div class="catalog-actions vd-actions"><button class="btn btn-ghost btn-sm" data-vd="del">Откажи</button></div>` : v.status === 'script' ? `
            <div class="catalog-actions vd-actions">
                <button class="btn btn-primary btn-sm" data-vd="review">Прочети и одобри</button>
                <button class="btn btn-ghost btn-sm" data-vd="del">Откажи</button>
            </div>` : ''}
    </div>`;
}

export function openVideo() {
    const render = (body) => {
        const st = ui.settings();
        if (reviewing) return renderReview(body, render);
        const active = (list || []).filter((v) => v.status === 'queued' || v.status === 'running').length;
        const cat = CATEGORIES.find((c) => c.id === draft.category) || CATEGORIES[1];
        body.innerHTML = `
            <p class="hint">Разказ с гласа на Gemini и истински видеокадри — архивни филми, научни и стокови клипове, подбрани по смисъла на всяко изречение. Прави се на сървъра на няколко машини наведнъж: около 10–15 минути за 30-минутно видео (1080p). Приложението може да е затворено.</p>
            <div class="seg" id="vdFormat">
                <button data-f="film" class="${draft.format !== 'short' ? 'on' : ''}">Филм</button>
                <button data-f="short" class="${draft.format === 'short' ? 'on' : ''}">Short · до 1 мин</button>
            </div>
            ${draft.format === 'short' ? '<p class="hint">Вертикално видео 1080×1920, около 50 секунди: един шокиращ, проверен факт — кука в първото изречение, доказателство, обрат, въпрос накрая. По тема се пише сценарий за одобрение; „Мой текст“ се озвучава такъв, какъвто е (до ~1100 знака).</p>' : ''}
            <div class="seg" id="vdSource">
                <button data-s="topic" class="${draft.source === 'topic' ? 'on' : ''}">По тема</button>
                <button data-s="text" class="${draft.source === 'text' ? 'on' : ''}">Мой текст</button>
            </div>
            <div class="group">
                <textarea id="vdText" class="input lt-text ${draft.source === 'topic' ? 'lt-topic' : ''}" spellcheck="false"
                    placeholder="${draft.source === 'topic' ? 'Тема, напр. „Как Първата световна война промени медицината“' : 'Поставете текста за разказа (поне няколко изречения)'}">${ui.esc(draft.source === 'topic' ? draft.topic : draft.text)}</textarea>
                ${draft.source === 'topic' ? `<input class="input" id="vdMyth" maxlength="250" placeholder="Опростената представа, която разбиваме (по желание), напр. „Инсулиновата резистентност идва от захарта“" value="${ui.esc(draft.myth || '')}" style="margin-top:8px">` : ''}
                <input class="input" id="vdTitle" placeholder="Заглавие (по желание)" value="${ui.esc(draft.title)}" style="margin-top:8px">
            </div>
            <div class="group">
                <div class="group-title">Тема</div>
                <div class="seg vd-cats" id="vdCat">${CATEGORIES.map((c) => `<button data-c="${c.id}" class="${cat.id === c.id ? 'on' : ''}">${c.label}</button>`).join('')}</div>
                <p class="hint">${cat.id === 'politics-bg' ? 'Език: само български.' : 'Видеото е на английски (пишете и одобрявате на български), с българска писта; на немски, испански, френски и др. го дублира YouTube безплатно.'}${draft.source === 'topic' ? ' Първо идва сценарият — четете го, поправяте и одобрявате; видеото се прави след това.' : ''}</p>
            </div>
            <div class="group">
                ${draft.format === 'short' ? '' : `<div class="group-title">Дължина</div>
                <div class="seg" id="vdLen">${LENGTHS.map((l) => `<button data-n="${l.n}" class="${draft.maxChars === l.n ? 'on' : ''}">${l.label} · ${l.n === 0 && draft.source !== 'topic' ? 'целият текст' : l.note}</button>`).join('')}</div>`}
                <p class="hint">Глас: ${ui.esc(ui.geminiLabel(st))} — <a href="#" id="vdSetup">смени</a></p>
            </div>
            ${mediaHtml()}
            <div class="catalog-actions"><button class="btn btn-primary" id="vdGo">${draft.format === 'short' ? 'Направи Short' : 'Направи видео'}</button></div>
            ${st.apiKey ? '' : '<p class="hint">Нужен е Google API ключ — <a href="#" id="vdSetup">Настройки</a>.</p>'}
            <div class="group">
                <div class="group-title">Моите видеа ${list === null ? '' : `<button class="btn btn-ghost btn-sm" id="vdRefresh" style="float:right">Обнови</button>`}</div>
                <div class="usage" id="vdList">${list === null ? '<p class="hint">Зареждам…</p>' : list.length ? list.map(itemHtml).join('') : '<p class="hint">Още няма видеа.</p>'}</div>
            </div>`;
        const go = $('#vdGo', body);
        const can = () => { go.disabled = !st.apiKey || active >= 2 || !(draft.source === 'topic' ? draft.topic.trim() : draft.text.trim().length >= 200); };
        can();
        $('#vdText', body).oninput = (e) => { draft[draft.source] = e.target.value; saveDraft(); can(); };
        $('#vdTitle', body).oninput = (e) => { draft.title = e.target.value; saveDraft(); };
        const myth = $('#vdMyth', body);
        if (myth) myth.oninput = (e) => { draft.myth = e.target.value; saveDraft(); };
        wireMedia(body);
        body.onclick = async (e) => {
            const fmt = e.target.closest('#vdFormat [data-f]');
            if (fmt && fmt.dataset.f !== draft.format) { draft.format = fmt.dataset.f; saveDraft(); return ui.rerenderSheet(render); }
            const src = e.target.closest('#vdSource [data-s]');
            if (src && src.dataset.s !== draft.source) { draft.source = src.dataset.s; saveDraft(); return ui.rerenderSheet(render); }
            const c = e.target.closest('#vdCat [data-c]');
            if (c) { draft.category = c.dataset.c; saveDraft(); return ui.rerenderSheet(render); }
            const len = e.target.closest('#vdLen [data-n]');
            if (len) { draft.maxChars = Number(len.dataset.n); saveDraft(); return ui.rerenderSheet(render); }
            if (e.target.closest('#vdSetup')) { e.preventDefault(); ui.closeSheet(); ui.openSettings(); return; }
            if (e.target.closest('#vdRefresh')) { await load(render); return; }
            if (e.target.closest('#vdGo')) return submit(render, go);
            const act = e.target.closest('[data-vd]')?.dataset.vd;
            const item = e.target.closest('.vd-item');
            const v = item && (list || []).find((x) => x.id === item.dataset.id);
            if (!act || !v) return;
            if (act === 'play') {
                const box = $('.vd-player', item);
                box.hidden = false;
                box.innerHTML = `<video controls autoplay playsinline preload="metadata" src="${ui.esc(v.url)}" class="vd-video"></video>`;
            } else if (act === 'share') share(v);
            else if (act === 'del') {
                try { await api(`/videos/${v.id}`, { method: 'DELETE' }); await load(render); } catch (err) { ui.toast(err.message, { error: true }); }
            } else if (act === 'review') {
                try {
                    const s = await api(`/videos/${v.id}/script`);
                    reviewing = { id: v.id, title: s.title || v.title, text: s.text || '' };
                    ui.rerenderSheet(render);
                } catch (err) { ui.toast(err.message, { error: true }); }
            } else if (act === 'retry') {
                // from where it stopped: an approved script goes straight to the video, a written one back
                // to review — a script already paid for is not written again
                try {
                    await api(`/videos/${v.id}/retry`, { method: 'POST' });
                    ui.toast('Продължава оттам, където спря — без нов сценарий.');
                } catch (err) {
                    // an old server without /retry: the topic back in the form, as before
                    Object.assign(draft, v.topic ? { source: 'topic', topic: v.topic } : {}, { title: v.title || draft.title });
                    saveDraft();
                    try { await api(`/videos/${v.id}`, { method: 'DELETE' }); } catch {}
                }
                await load(render);
            }
        };
    };
    ui.openSheet('Видео', render);
    load(render);
}

// The script, to read, correct and approve; the video is made only from the approved text
function renderReview(body, render) {
    const r = reviewing;
    body.innerHTML = `
        <p class="hint">Прочетете сценария. Можете да поправите всичко — видеото се прави точно от този текст. Нищо не се харчи за видео преди одобрението.</p>
        <div class="group">
            <input class="input" id="vdRvTitle" value="${ui.esc(r.title)}" placeholder="Заглавие">
            <textarea id="vdRvText" class="input lt-text vd-review" spellcheck="true">${ui.esc(r.text)}</textarea>
            <p class="hint" id="vdRvInfo">${r.text.length} знака · ~${Math.max(1, Math.round(r.text.length / 15 / 60))} мин</p>
        </div>
        ${mediaHtml()}
        <div class="catalog-actions">
            <button class="btn btn-primary" id="vdApprove">Одобри и направи видео</button>
            <button class="btn btn-ghost" id="vdBack">Назад</button>
        </div>`;
    const ta = $('#vdRvText', body);
    ta.oninput = () => { r.text = ta.value; $('#vdRvInfo', body).textContent = `${r.text.length} знака · ~${Math.max(1, Math.round(r.text.length / 15 / 60))} мин`; };
    $('#vdRvTitle', body).oninput = (e) => { r.title = e.target.value; };
    wireMedia(body);
    body.onclick = async (e) => {
        if (e.target.closest('#vdBack')) { reviewing = null; return ui.rerenderSheet(render); }
        const btn = e.target.closest('#vdApprove');
        if (!btn) return;
        btn.disabled = true;
        btn.textContent = 'Изпращам…';
        try {
            await api(`/videos/${r.id}/approve`, { method: 'POST', body: JSON.stringify({ title: r.title.trim(), text: r.text.trim(), media: parseMedia(draft.media) }) });
            draft.media = '';
            saveDraft();
            ui.toast('Одобрено — видеото се прави (~10 минути). Приложението може да е затворено.', { duration: 7000 });
            reviewing = null;
            ui.rerenderSheet(render);      // back to the list first, then fresh state from the server
            await load(render);
        } catch (err) {
            ui.toast(err.message || 'Одобрението не се изпрати.', { error: true });
            btn.disabled = false;
            btn.textContent = 'Одобри и направи видео';
        }
    };
}

async function load(render) {
    try { await refresh(); announce(list); } catch (err) { list = list || []; ui.toast(err.message || 'Списъкът не се зареди.', { error: true }); }
    if (!document.querySelector('#vdList')) return;     // the sheet was closed
    ui.rerenderSheet(render);
    // While something is being made and the sheet is open: look again every 30 s
    clearTimeout(poll);
    if (list.some((v) => v.status === 'queued' || v.status === 'running')) poll = setTimeout(() => document.querySelector('#vdList') && load(render), 30000);
}

async function submit(render, btn) {
    const st = ui.settings();
    btn.disabled = true;
    btn.textContent = 'Изпращам…';
    try {
        await api('/videos', {
            method: 'POST',
            body: JSON.stringify({
                ...(draft.source === 'topic' ? { topic: `${draft.topic.trim().slice(0, 7600)}${(draft.myth || '').trim() ? `\n\nОпростената представа, която разбиваме: ${draft.myth.trim().slice(0, 250)}` : ''}` } : { text: draft.text.trim() }),
                title: draft.title.trim(), maxChars: draft.format === 'short' ? SHORT_CHARS : draft.maxChars, voice: st.geminiVoice, style: st.style, category: draft.category,
                media: parseMedia(draft.media), format: draft.format === 'short' ? 'short' : 'film',
            }),
        });
        ui.toast('Заявката е приета — видеото ще е готово след около 10–15 минути. Приложението може да е затворено.', { duration: 8000 });
        draft[draft.source] = '';
        draft.title = '';
        // (a topic's pictures stay for its review: they can be changed when the script is read)
        if (draft.source === 'text') draft.media = '';
        saveDraft();
    } catch (err) {
        ui.toast(err.message || 'Заявката не се изпрати.', { error: true, duration: 7000 });
    }
    await load(render);
}

async function share(v) {
    try {
        if (navigator.share) return await navigator.share({ title: v.title, url: v.url });
    } catch (e) { if (e.name === 'AbortError') return; }
    try { await navigator.clipboard.writeText(v.url); ui.toast('Линкът е копиран.'); } catch { ui.toast(v.url, { duration: 10000 }); }
}
