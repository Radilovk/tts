#!/usr/bin/env node
// Text → narrated documentary video with real footage that fits each sentence.
//
//   node scripts/video/make-video.mjs текст.txt                 → out/<заглавие>/video.mp4 (+ captions.srt, description.txt)
//   node scripts/video/make-video.mjs --topic "Защо мозъкът предсказва"   (Gemini пише по сценария)
//   --max-chars 4000   само началото (~4 мин)          --voice Enceladus --style clear
//   --burn-subtitles   субтитри в картината            --upload   качва MP4 и дава линк (worker /files)
//   --stage plan       само планът (глас + кадри) → <out>/plan.json; рендирането — scripts/video/render.mjs
//                      (така GitHub Actions рендира на няколко машини наведнъж)
//   --shards N         при пълен локален ход: на колко части да се рендира (по подразбиране 1)
//   --stage script     само текстът по темата → <out>/script.txt (+ script-title.txt) — за одобрение преди видеото
//   --stage footage    само подборът на кадри за даден текст (без писане, без глас, без рендиране) →
//                      <out>/footage-*.jpg + scenes.json — евтина проверка на кадрите (~10–20× по-евтино от видео)
//   --category health|science|politics|politics-bg   темата (правила за писане, езици за дублаж)
//
// Keys (environment / GitHub secrets): GEMINI_API_KEY (voice, writing, scenes); GEMINI_FREE_KEY,
// OPENROUTER_API_KEY, CLOUDFLARE_* (free models for choosing shots — scripts/video/llm.mjs);
// PIXABAY_API_KEY / PEXELS_API_KEY (stock; without them Wikimedia Commons, Internet Archive, NASA,
// ESA/ESO and Openverse are searched). ffmpeg/ffprobe must be installed.
// No generated (AI) pictures, ever: every shot is real footage or a real photograph.
//
// Order of work, built for speed (a 30-min film in ~10 min):
//   1. the text (written from a topic, or given; a given text is edited for the voice — a written
//      one already follows the rules, only leftovers like digits are fixed);
//   2. AT THE SAME TIME: the voice (8 parts at once) ∥ scenes + footage — choosing pictures needs
//      only the text: each sentence's length is estimated from its characters, and the real
//      times from the voice are put in at the end;
//   3. footage: every scene searched at once (cached, rate-limited per source); a local CLIP model
//      ranks all candidates; the vision model judges FOUR scenes per request; photos and the
//      film's general footage only for scenes where no clip fits;
//   4. long scenes split into several shots, empty ones get verified reserves;
//   5. rendering (render.mjs): each shot encoded once, parts on several machines, joined without
//      re-encoding.

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { parsePauses, pauseOf, placeBeats, noRepeat, breakStillRuns, assetKey, insertSilences, closingStyle } from './edit.mjs';
import { join, resolve, basename, extname } from 'node:path';

globalThis.window ??= globalThis;
if (!globalThis.localStorage) {
    const m = new Map();
    globalThis.localStorage = { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}
const { prepareLongText, planBlocks, narrateBlocks, geminiMaxBytes, RATE } = await import('../../js/narrate.js');
const { pcmToWav, GEMINI_DEFAULT_MODEL, GEMINI_DEFAULT_VOICE, NARRATION_STYLES } = await import('../../js/engines.js');
const { splitSentences } = await import('../../js/text.js');
const { findPauses, alignSentences } = await import('../../js/align.js');
const { setWriterLog, writeNarration, editForVoice, leftovers, generate, parseJson, SPOKEN_RULES, setUsageHook } = await import('../../js/writer.js');
const { geminiCost } = await import('../../js/engines.js');
const { SCENARIO } = await import('../../js/scenario.js');
const { searchAll, entityMedia, entityErrors, entityFallbacks, loadEntityStore, saveEntityStore } = await import('./sources.mjs');
// what earlier runs found about named things (a backup when Wikidata does not answer)
loadEntityStore(process.env.ENTITY_STORE || '');
const { ask, setLlmLog, llmStats } = await import('./llm.mjs');
const { rankByClip, textSims, imageSim } = await import('./clip.mjs');
const SUBJECT_TYPES = /^(person|place|building|object|artwork|book|event|organisation|organization|species)$/;
const { renderShard, finish } = await import('./render.mjs');

// ---------- options ----------
const argv = process.argv.slice(2);
const opt = { _: [] };
for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { opt._.push(a); continue; }
    const k = a.slice(2);
    if (['no-ai-images', 'burn-subtitles', 'upload', 'no-review', 'keep', 'fast'].includes(k)) opt[k] = true;
    else opt[k] = argv[++i];
}
// ---- footage used by earlier videos (the owner's rule: films on one topic must not look like one
// template — at most ~15 % of a film's stock pictures may come from earlier films; the exact thing,
// a named person or object, is exempt). A JSON file kept between runs (the workflow's cache):
// { videos: [{ date, title, keys: [...] }] }, the last 40 videos.
const HISTORY_FILE = opt.history || process.env.FOOTAGE_HISTORY || '';
let historyData = { videos: [] };
try { if (HISTORY_FILE && existsSync(HISTORY_FILE)) historyData = JSON.parse(readFileSync(HISTORY_FILE, 'utf8')); } catch {}
// (a re-planned film's own earlier picks don't count: `title` is set below, so they are dropped there)
const pastKeys = new Set();
const PAST_SHARE = 0.15;
let KEY = process.env.GEMINI_API_KEY || '';
const FREE_KEY = process.env.GEMINI_FREE_KEY || '';
// ---- what this run costs: every request, on either key, and the ones cut off (cost.mjs) ----
const { costMeter } = await import('./cost.mjs');
const meter = costMeter({ freeKey: FREE_KEY });
setUsageHook(meter.hook);
const writeCost = (dir) => {
    log(meter.line());
    writeFileSync(join(dir, 'cost.txt'), `${meter.total().toFixed(3)}\n`);
    writeFileSync(join(dir, 'cost.json'), JSON.stringify(meter.json(), null, 1));
};
// a run that fails still cost what it asked: written on any exit (a failed voice check went unbilled)
let costDir = null;
process.on('exit', () => { if (costDir && !existsSync(join(costDir, 'cost.txt'))) try { writeCost(costDir); } catch {} });
const keys = { pixabay: process.env.PIXABAY_API_KEY || '', pexels: process.env.PEXELS_API_KEY || '', europeana: process.env.EUROPEANA_API_KEY || '', smithsonian: process.env.SMITHSONIAN_API_KEY || '' };
if (!KEY) { console.error('Липсва GEMINI_API_KEY.'); process.exit(2); }
if (!opt._[0] && !opt.topic) { console.error('Дайте файл с текст или --topic "…".'); process.exit(1); }
async function pool(items, n, fn) {
    let i = 0;
    await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; await fn(items[k], k); } }));
}
const T0 = Date.now();
const el = () => `${Math.round((Date.now() - T0) / 1000)} с`;
const log = (m) => console.log(m);
setWriterLog((m) => console.log(`  · ${m}`));
setLlmLog((m) => console.log(m));
const slug = (t) => String(t).replace(/[\\/:*?"<>|\n\r]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'видео';
// (one way of choosing pictures — the Eye in fastSelect(); --fast and "quality" are the same now)
const MAX_SHOT = 10;      // the longest one shot stays on screen (a longer scene gets several), seconds
// a photo holds attention only while it is short and moves: at most ~7 s, then the scene's next picture
const PHOTO_MAX = 7;
const shotsFor = (dur, kind) => { const lim = kind === 'photo' ? PHOTO_MAX : MAX_SHOT; return dur > lim * 1.15 ? Math.ceil(dur / lim) : 1; };
const FPS = 25;
const CHARS_PER_SEC = 15; // the narrator's pace (measured: 3528 characters in 3.9 min) — for estimates only

// ---------- 1. the text ----------
let text = opt._[0] ? readFileSync(resolve(opt._[0]), 'utf8') : '';
let title = opt.title || (opt._[0] ? basename(opt._[0], extname(opt._[0])) : '');
// The paid key's credit may be spent (Google answers 402 "prepayment credits are depleted"):
// a one-token request finds out before anything starts, and the free key does the work instead
// (its daily quota is small: enough for a short video)
if (KEY) {
    try {
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent?key=${encodeURIComponent(KEY)}`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ contents: [{ parts: [{ text: 'ok' }] }], generationConfig: { maxOutputTokens: 1 } }), signal: AbortSignal.timeout(20000),
        });
        // no silent fallback to the free key (5 requests a minute: the film waited or failed)
        if (r.status === 402) { console.error('Кредитът на платения Gemini ключ е изчерпан — заредете го в Google AI Studio (Billing) и пуснете отново.'); process.exit(3); }
    } catch {}
}
const freeFirst = [KEY];      // (the paid key only — see the 402 check above)
// Health topics (anti-aging, nutrition): YouTube removes content that contradicts health authorities
// and pays nothing for unproven remedies — so the writer reports what research shows, names the
// kind of evidence, and gives no medical advice (support.google.com/youtube/answer/13813322)
const CATEGORY = String(opt.category || '').toLowerCase();
const HEALTH_RULES = `

ЗДРАВНА ТЕМА — ЗАДЪЛЖИТЕЛНИ ПРАВИЛА:
- Разказвай какво показват научните изследвания и колко са сигурни: голямо клинично изпитване, наблюдение на хора, опит с животни или клетки — казвай кое е кое.
- Нищо не „лекува“, „спира стареенето“ или „гарантира“; без препоръки за лечение, дозировки и спиране на лекарства. Без противоречие с позициите на здравните власти.
- Когато доказателствата са слаби или спорни, кажи го ясно. Където е уместно — „обсъдете с лекар“.
- Имената на изследователи и институции — само когато са сигурни.`;
// The channel's signature (video/channel.md, with the author's manifesto when written): every
// script takes an oversimplified idea apart and shows the fuller truth — for every topic except
// Bulgarian politics, which keeps the plain scenario
const CHANNEL = CATEGORY !== 'politics-bg' && existsSync(new URL('../../video/channel.md', import.meta.url))
    ? `\n\n${readFileSync(new URL('../../video/channel.md', import.meta.url), 'utf8').trim()}` : '';
const MANIFESTO = CATEGORY !== 'politics-bg' && existsSync(new URL('../../video/manifesto.md', import.meta.url))
    ? `\n\nМАНИФЕСТ НА АВТОРА (неговите възгледи — разказът ги следва):\n${readFileSync(new URL('../../video/manifesto.md', import.meta.url), 'utf8').trim()}` : '';
const scenarioFor = (CATEGORY === 'health' ? SCENARIO + HEALTH_RULES : SCENARIO) + CHANNEL + MANIFESTO;
// The science first: for a biomedical topic (health, nutrition, biology, neuroscience, aging,
// skin and beauty) real reviews and trials are found and the text is written FROM them; the
// description lists them. An approved script brings its sources along (--sources).
let sources = [];
if (opt.sources) { try { sources = JSON.parse(readFileSync(opt.sources, 'utf8')); } catch {} }
let evidence = null;
if (opt.topic && CATEGORY !== 'politics' && CATEGORY !== 'politics-bg') {
    const { findEvidence } = await import('./evidence.mjs');
    evidence = await findEvidence(opt.topic, { generate, apiKey: KEY, log });
    if (evidence) sources = evidence.sources;
}
const saveSources = (dir) => { if (sources.length) writeFileSync(join(dir, 'sources.json'), JSON.stringify(sources, null, 1)); };
if (opt.topic) {
    log(`Пиша по сценария: ${opt.topic}`);
    const w = await writeNarration({ apiKey: KEY, mode: 'topic', input: evidence ? `${opt.topic}\n\n${evidence.material}` : opt.topic, scenario: scenarioFor, minChars: Number(opt['max-chars']) || 25000, onProgress: (f, l) => l && process.stdout.write(`\r  ${l.slice(0, 90).padEnd(90)}`) });
    process.stdout.write('\n');
    text = w.text;
    title ||= w.title;
    // Written by our writer under the voice rules already: only paragraphs with leftovers
    // (digits, symbols, Latin) go through the editor — not the whole text again
    const ps = text.split(/\n\s*\n/);
    const bad = ps.map((p, i) => [i, p]).filter(([, p]) => leftovers(p).length);
    if (bad.length) {
        log(`Доизчистване: ${bad.length} от ${ps.length} абзаца (цифри, символи, латиница)`);
        await pool(bad, 4, async ([i, p]) => {
            for (const apiKey of freeFirst) { try { ps[i] = (await editForVoice({ apiKey, text: p })).text; break; } catch {} }
        });
        text = ps.join('\n\n');
    }
    // --stage script: the text goes to the owner for approval before anything is spent on the video
    if (opt.stage === 'script') {
        const out = resolve(opt.out || join('out', slug(title)));
        mkdirSync(out, { recursive: true });
        writeFileSync(join(out, 'script.txt'), text.trim() + '\n');
        writeFileSync(join(out, 'script-title.txt'), String(title || '').trim() + '\n');
        saveSources(out);
        log(`Сценарий за одобрение: „${title}“, ${text.length} знака → ${join(out, 'script.txt')}`);
        writeCost(out);
        process.exit(0);
    }
} else if (!opt['no-review']) {
    log('Редакция за глас…');
    for (const [k, apiKey] of freeFirst.entries()) {
        try { text = (await editForVoice({ apiKey, text })).text; break; } catch (e) { log(`  редакцията не успя (${e.message})${k < freeFirst.length - 1 ? ' — опитвам с платения ключ' : ''}`); }
    }
}
// A paragraph of only "…" (the scenario's pause for thought, after the viewer is asked to commit to
// a guess and after the key reveal): the voice is silent there for a moment and the picture goes
// on. It is never read: the paragraph before it gets the pause. At most one per ~2 500 characters.
// "…!" is the accent: a short question or thesis that stops the picture and stands on the screen
// (render.mjs beatFilter); "…" the reflection: the picture comes to rest and fades out.
let { paras, pauseAfter, accentAfter } = parsePauses(text, prepareLongText);
// The length asked for. A text written from a topic was written FOR it (introduction, body,
// finale — about 10% over): it is never cut, or the finale would be what is lost (it was: the
// last paragraphs fell off and the film stopped mid-thought). A given text longer than asked is
// cut at a paragraph, and Gemini writes one or two sentences that close it.
const maxChars = Number(opt['max-chars']) || 0;
if (maxChars && !opt.topic) {
    const keep = [];
    let n = 0;
    for (const p of paras) { if (n && n + p.length > maxChars) break; keep.push(p); n += p.length; }
    if (keep.length < paras.length) {
        paras = keep;
        for (const i of [...pauseAfter]) if (i >= keep.length - 1) pauseAfter.delete(i);
        try {
            const r = await generate({
                apiKey: KEY, task: 'edit', maxTokens: 2048, what: 'финал',
                system: `Ти си редактор на документален разказ за глас на български. Получаваш началото на текст, който трябва да свърши тук. Напиши ЕДНО или ДВЕ изречения, които естествено затварят мисълта на последния абзац и дават усещане за завършек. Същият стил и тон, без нови факти, без обобщаващи клишета като „В заключение“. ${SPOKEN_RULES}\nВърни само изреченията.`,
                prompt: paras.slice(-3).join('\n\n'),
            });
            const end = String(r.text || '').replace(/\s+/g, ' ').trim();
            if (end && end.length < 600) { paras[paras.length - 1] += ` ${end}`; log(`Финал: ${end}`); }
        } catch (e) { log(`  финалът не се дописа (${e.message})`); }
    }
}
title ||= paras[0].slice(0, 60);
// The video's main language (--lang en): the author writes and approves in Bulgarian; the voice,
// the shots, the captions and the title are made from a free translation; the Bulgarian original
// becomes the Bulgarian track (dub.mjs keeps its wording). Other languages: YouTube's own
// auto-dubbing (free, from English into ~20 languages) or our dubs.
const LANG = String(opt.lang || 'bg').toLowerCase();
const LANG_NAME = { bg: 'Bulgarian', en: 'English', de: 'German', es: 'Spanish', fr: 'French' }[LANG] || LANG;
let source = null;
if (LANG !== 'bg') {
    const { translateScript } = await import('./translate.mjs');
    source = { lang: 'bg', title, paragraphs: paras };
    const r = await translateScript({ paras, title, lang: LANG, category: CATEGORY, generate, parseJson, apiKey: KEY, log });
    if (r.paras.length !== paras.length) pauseAfter.clear();     // (paragraphs no longer line up)
    paras = r.paras;
    title = r.title;
}
const OUT = resolve(opt.out || join('out', slug(title)));
mkdirSync(OUT, { recursive: true });
costDir = OUT;
log(`„${title}“: ${paras.length} абзаца, ${paras.reduce((a, p) => a + p.length, 0)} знака → ${OUT} (${el()})`);

// The sentences, exactly as the voice stage will split them (per block, per paragraph)
// ~1800 characters (~2 minutes) per voice request, cut at paragraphs: in one 5-minute request
// Gemini's voice repeated a passage (the words of 110–121 s again at 126–137 s). Shorter takes do
// not drift, and they are voiced in parallel. (bytes: Cyrillic takes ~1.9 per character)
const VOICE_BYTES = LANG === 'bg' ? geminiMaxBytes(1800) : 1800;
// A take ends at every pause: the narrator then closes the line as the end of a passage (a falling,
// finished cadence and its natural decay) — inside a take the voice ran straight on and the silence
// came over a line that sounded unfinished, as if stopped with a button
const blocks = (() => {
    const out = [];
    let from = 0;
    const cut = [...pauseAfter].sort((a, b) => a - b).filter((i) => i < paras.length - 1);
    for (const i of [...cut, paras.length - 1]) {
        if (i < from) continue;
        out.push(...planBlocks(paras.slice(from, i + 1), { maxBytes: VOICE_BYTES, keepParagraphs: true }));
        from = i + 1;
    }
    return out;
})();
const sentences = [];
// the pause goes after the last sentence of its paragraph: found by that sentence's text (blocks
// keep paragraphs on their own lines; a paragraph split over two blocks ends the same way)
// question → longer (time to answer to oneself), a reveal → a beat
// An accent shows the line itself: only a short one (≤ 90 characters, three lines on the screen);
// a longer line is a reflection.
const pauseAt = new Map([...pauseAfter].map((i) => {
    const ss = splitSentences(paras[i], LANG, 450).filter((x) => /\p{L}/u.test(x));
    const last = ss[ss.length - 1] || '';
    return [last, pauseOf(last, accentAfter.has(i))];
}));
const blockSents = blocks.map((block) => {
    const out = [];
    for (const p of block.split('\n')) {
        const ss = splitSentences(p, LANG, 450).filter((s) => /\p{L}/u.test(s));
        ss.forEach((s, j) => { const pz = j === ss.length - 1 ? pauseAt.get(s) : null; out.push(sentences.length); sentences.push({ text: s, paraStart: j === 0, pause: pz?.len || 0, pauseStyle: pz?.style || null }); });
    }
    return out;
});
// estimated times, replaced by the real ones once the voice is ready
{ let t = 0; for (const s of sentences) { s.start = t; t += s.text.length / CHARS_PER_SEC + 0.35 + (s.pause || 0); } }
let total = sentences.length ? sentences[sentences.length - 1].start + sentences[sentences.length - 1].text.length / CHARS_PER_SEC : 0;
const sentEnd = (i) => (i + 1 < sentences.length ? sentences[i + 1].start : total);

// ---------- 2a. the voice (runs while the footage is chosen) ----------
const gemini = { model: opt.model || GEMINI_DEFAULT_MODEL, voice: opt.voice || GEMINI_DEFAULT_VOICE, style: 'custom', customStyle: closingStyle((NARRATION_STYLES[opt.style || 'clear'] || NARRATION_STYLES.clear).short[LANG === 'bg' ? 'bg' : 'en'], LANG), lang: LANG };
const cacheDir = join(OUT, '.cache');
mkdirSync(cacheDir, { recursive: true });
const cache = {
    get: async (k) => {
        const f = join(cacheDir, `${k}.pcm`);
        if (!existsSync(f)) return null;
        const b = readFileSync(f);
        return new Int16Array(b.buffer.slice(b.byteOffset, b.byteOffset + (b.byteLength & ~1)));
    },
    put: async (k, pcm) => writeFileSync(join(cacheDir, `${k}.pcm`), Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength)),
};
const FOOTAGE_ONLY = opt.stage === 'footage';
const voiceDone = FOOTAGE_ONLY ? Promise.resolve() : (async () => {
    const parts = new Array(blocks.length);
    let n = 0;
    await pool(blocks, 8, async (block, b) => {
        const idx = blockSents[b];
        // a take where a sentence lasts far longer than its words (≥ 1.7× and ≥ 3 s over) has a
        // repeated or stalled passage: voiced again (twice at most), the shortest take kept
        let best = null;
        for (let take = 0; take < 3; take++) {
            const res = await (process.env.LLM_FAKE ? (await import('./test/fake-models.mjs')).fakeNarrate : narrateBlocks)([block], {
                engine: 'gemini', voice: gemini.voice, voiceKey: Object.values(gemini).join('|'), gemini, apiKey: KEY,
                freeKey: '', cache: take ? null : cache, concurrency: 1, onIssue: (m) => log(`  ⚠ глас: ${m}`),
                afterGemini: (r) => meter.addVoice(geminiCost(gemini.model, r.inTokens || 0, r.outTokens || 0)),
            });
            const step = Math.round(RATE / 8000);
            const f = new Float32Array(Math.floor(res.pcm.length / step));
            for (let i = 0; i < f.length; i++) f[i] = res.pcm[i * step] / 32768;
            const marks = alignSentences(idx.map((i) => sentences[i].text.length), findPauses(f));
            const dur = res.pcm.length / RATE;
            const chars = idx.reduce((a, i) => a + sentences[i].text.length, 0);
            const cps = chars / Math.max(1, dur);
            const bad = idx.findIndex((i, j) => {
                const len = (j + 1 < idx.length ? marks[j + 1] : dur) - marks[j];
                const want = sentences[i].text.length / cps;
                return len > want * 1.7 && len > want + 3;
            });
            if (!best || dur < best.pcm.length / RATE) best = { pcm: res.pcm, marks };
            if (bad < 0) break;
            log(`  ⚠ глас, част ${b + 1}: изречението „${sentences[idx[bad]].text.slice(0, 60)}…“ звучи твърде дълго (повторение?) — озвучавам частта отново`);
        }
        parts[b] = best;
        log(`Глас: ${++n} от ${blocks.length} части (${el()})`);
    });
    // parts meet at a paragraph break: each take keeps 0.3 s of quiet at both ends, + 0.15 s
    // here ≈ the pause a paragraph has inside a take
    const GAP = new Int16Array(Math.round(RATE * 0.15));
    let offset = 0;
    parts.forEach((part, b) => {
        blockSents[b].forEach((i, j) => { sentences[i].start = offset + (part.marks[j] ?? 0); });
        offset += part.pcm.length / RATE + (b < parts.length - 1 ? GAP.length / RATE : 0);
    });
    sentences[0].start = 0;
    total = offset;
    const pcm = new Int16Array(parts.reduce((a, p) => a + p.pcm.length, 0) + GAP.length * (parts.length - 1));
    { let o = 0; parts.forEach((p, b) => { pcm.set(p.pcm, o); o += p.pcm.length + (b < parts.length - 1 ? GAP.length : 0); }); }
    // the pauses for thought: silence put in where the next sentence begins (the voice's own gap
    // stays as well), every later sentence moves on by as much
    // The silence goes in right after the line has died away (its last word, then ~0.25 s of
    // natural decay), not just before the next sentence: there it came after the narrator's breath
    // in, and the voice sounded cut off mid-gesture.
    let voice = pcm;
    const holes = sentences.map((s, i) => (s.pause && i + 1 < sentences.length ? i : -1)).filter((i) => i >= 0);
    if (holes.length) {
        const add = holes.map((i) => Math.round(sentences[i].pause * RATE));
        voice = insertSilences(pcm, RATE, holes.map((i, k) => ({ next: Math.round(sentences[i + 1].start * RATE), len: add[k] })));
        let h = 0, shift = 0;
        for (let i = 0; i < sentences.length; i++) {
            sentences[i].start += shift;
            if (holes[h] === i) { shift += add[h] / RATE; h++; }
        }
        total += shift;
        log(`Паузи за размисъл: ${holes.length} (${holes.map((i) => sentences[i].pause).join(', ')} с)`);
    }
    writeFileSync(join(OUT, 'voice.wav'), Buffer.from(await pcmToWav(voice, RATE).arrayBuffer()));
    log(`Глас готов: ${(total / 60).toFixed(1)} мин, ${sentences.length} изречения (${el()})`);
})();
voiceDone.catch(() => {});
// --stage voice: only the voice (voice.wav), to hear it — a cheap check of how lines end at the pauses
if (opt.stage === 'voice') {
    await voiceDone;
    writeCost(OUT);
    process.exit(0);
}

// ---------- 2b. scenes: what each one shows ----------
const SCENE_SYSTEM = `You are a documentary film editor and footage researcher. You cut a narrated ${LANG_NAME} documentary (social sciences, history, biology, medicine, philosophy, psychology, mathematics, physics) into shots and decide what each shot shows, so that the picture always matches the MEANING of what the narrator is saying at that moment. The film is made of real VIDEO CLIPS from stock and archive libraries; still photos are the exception.
Rules:
- Every sentence belongs to exactly one scene; scenes are consecutive and cover all sentences given.
- A scene lasts about 5–10 seconds (use the durations); one long sentence may be one scene; never more than ~12 s.
- "visual": ONE shot — what is SEEN MOVING, concrete and filmable (subject, action, setting), and something a stock or archive library surely HOLDS: no imagined microscopy of a process no camera filmed, no "intravital imaging of capillaries under the skin" — the human, everyday or archival image that carries the same meaning ("a woman touching the skin of her face in a mirror", "an old man's tired face"). Never two shots ("X, then Y"), never text on screen (title cards, charts, journal pages, diagrams with labels). Turn abstract ideas into concrete actions a footage library has ("the brain predicts" → "neurons firing"; "memory fades" → "footprints washed away by a wave"; "society changes" → "crowd crossing a city street"). Real named things (a scientist, an event, a place, an instrument, an organ) are shown as themselves — see "subject".
- "queries": 3 English search terms for FOOTAGE that surely EXISTS in free libraries — think what a stock or archive library actually holds, not what the text names. A statistic, a theory or a general technique has no footage: show the everyday reality around it (for "surgeons learned to rebuild faces" → "vintage hospital ward", "surgeon operating", "ww1 wounded soldiers"). A SPECIFIC named thing is never replaced by something like it: it goes in "subject" and the film shows that thing itself; the queries are only the fallback around it. Each term: subject + action, 1–3 words, as a video library tags them ("neurons firing", "cells dividing", "heart beating", "pendulum swinging", "soldiers marching", "chalk writing equations", "crowd walking"). NO camera or style words ("slow-motion", "shot", "tracking", "close-up", "macro", "cinematic", "aerial", "footage", "4k"), NO sentences, NO single abstract nouns ("brain", "science"). Order: most specific; an alternative; a broad but still moving fallback in the same field ("microscope cells", "laboratory scientist", "city crowd"). Reuse the same terms for scenes about the same thing.
- What the fields look like in footage libraries:
  history — archival film and newsreels (Wikimedia Commons and Internet Archive public-domain reels: "ww1 soldiers trench", "1930s newsreel crowd", "steam locomotive", "factory assembly line 1950s"), ruins and castles, old towns, museum artifacts, maps; name the era and place.
  biology — microscopy ("cells dividing", "bacteria moving", "blood cells flowing"), animals behaving, plants growing, DNA, ecosystems.
  medicine — "surgery operating room", "doctor examining patient", "heart ultrasound", "mri scan", "pills production", "hospital corridor", "vaccine injection".
  psychology — people's behaviour and emotion: "friends talking", "child playing", "person alone window", "crowd walking", "brain scan".
  social sciences — "city street crowd", "market trading", "factory workers", "protest march", "farmers field", "parliament session".
  philosophy — "ancient greek statue", "temple columns", "library books", "candle flame", "starry sky night", "person walking alone road", "chess game".
  mathematics — "chalk writing equations", "geometric pattern", "spiral shell", "fractal", "honeycomb bees", "abacus counting", "clock gears".
  physics — "pendulum swinging", "laser beam", "lightning storm", "iron filings magnet", "water waves", "galaxy rotating", "particle accelerator", "rocket launch"; for space and astronomy name the object plainly ("black hole", "spiral galaxy", "supernova", "exoplanet", "telescope dome") — NASA, ESA/Hubble, ESA/Webb and ESO footage is tagged that way.
- "kind": "video" by default. "photo" ONLY for a subject that has no motion and exists only as a still: a historical portrait of a named person, a painting, a manuscript, an old map or engraving.
- A sentence marked ⟨PAUSE AFTER — key line⟩ is a question or thesis the viewer is left to think about: the picture freezes on it. Give it its own scene (or end a scene with it) and the strongest picture of the film for its MEANING — one clear, telling image that supports the very question or claim (the thing itself, its consequence, the human situation it is about), never generic filler; a still or slow footage, not busy action.
- "subject": when the narration in this scene names or plainly refers to ONE specific, real, identifiable thing — a person, a building or monument, an artwork, a coin or artifact, a book or document, a ship, machine or instrument, a historical event, an organisation, a place, a species, a named experiment or discovery — {"name": "its exact English Wikipedia title (e.g. Napoleon Hill, Parthenon, Rosetta Stone, Think and Grow Rich, Battle of Verdun)", "hint": "3–6 English words that tell it apart from namesakes (e.g. American self-help author; ancient Egyptian stele)", "type": "person|place|building|object|artwork|book|event|organisation|species|other", "label": "its name exactly as the narration says it (${LANG_NAME})", "role": "a person only: who they are in 2–5 words (${LANG_NAME}), only what the narration says or what is certain: profession and field"}; otherwise null. One subject per scene — the one the passage is about. Start a new scene where a specific thing is first named, so its picture comes with its name; every later scene that speaks about the same thing — by name OR by "she", "he", "his study", "her team" — repeats the same subject, so it too shows that thing (or, for a person with no picture, no stranger in their place). Never a subject for a generic thing ("a scientist", "a book about success", "the brain"), and never for an idea, movement, method, therapy, theory or field ("bibliotherapy", "New Thought", "cognitive therapy", "positive psychology") — those have no picture of their own. For a scene about a person, the queries never ask for people (a stranger would be taken for them): ask for their place, institution, instruments, papers or era ("university campus", "1930s printing press").
- "field": the scene's subject area — one of history, biology, medicine, psychology, society, philosophy, math, physics, space.
- "era": when what is shown happens, if it matters for the picture ("1914-1918", "ancient Greece", "1950s"); "any" when the shot is timeless (a microscope view, a heart beating, a galaxy, a forest). For an era, add the era to the queries ("ww1 …", "1920s …", "vintage …").
- Keep a visual thread: a recurring subject looks consistent; avoid faces in close-up unless the text is about a person.
- Also give "broad": 4 general footage terms for the WHOLE film (era, place, field: "ww1 soldiers", "vintage hospital", "old surgery", "microscope bacteria") — used when a scene finds nothing of its own.
- "genre", once for the whole film: history | politics | society | philosophy | health | biology | psychology | physics | space | technology | nature. Every scene's "field" and its pictures stay within that genre: a war, an election or a revolution is told with pictures of its time and place, not with laboratories, microscopes or hospitals, unless the sentence itself is plainly about medicine; a health or biology film is not illustrated with battles or politicians.
Return only JSON: {"genre":"biology","broad":["…"],"scenes":[{"from":0,"to":2,"visual":"…","queries":["neurons firing","brain cells signals","microscope cells"],"kind":"video","field":"biology","era":"any","subject":null}]}`;

// Strip camera / style words a model sometimes still slips into a query, and keep the noun
const CAMERA = /\b(ultra|extreme|slow[- ]?motion|slow|motion|time[- ]?lapse|timelapse|high[- ]?speed|tracking|handheld|steadicam|dolly|pan(ning)?|zoom|aerial|drone|overhead|top[- ]?down|close[- ]?up|macro|wide|medium|establishing|cinematic|editorial|archival|footage|b[- ]?roll|4k|8k|hd|shot|clip|view|animation|visualization|visualisation|render|3d|still|photograph|photo|portrait|side|front|rear|dark|bright|minimalist|sudden|intense)\b/gi;
function cleanQuery(q) {
    const s = String(q || '').toLowerCase().replace(/\bshot of\b/gi, ' ').replace(CAMERA, ' ').replace(/\bof\b|\bthe\b|\ba\b|\ban\b|\bwith\b|\binto\b/gi, ' ').replace(/[^\p{L}\p{N} ]+/gu, ' ').replace(/\s+/g, ' ').trim();
    return s.split(' ').slice(0, 4).join(' ');
}

const broad = [];          // general footage terms for the whole film (the planner's "broad")
async function planScenes(first, last, depth = 0) {
    const lines = [];
    for (let i = first; i <= last; i++) lines.push(`${i}. [${(sentEnd(i) - sentences[i].start).toFixed(1)} s] ${sentences[i].text}${sentences[i].pause ? '   ⟨PAUSE AFTER — key line⟩' : ''}`);
    // (the whole script: the director knows the arc — where the story turns, what comes back — before
    // deciding any one picture)
    const prompt = `Title: ${title}\nThe WHOLE script (read it first: the story's arc, its turns, what returns):\n${paras.join('\n').slice(0, 24000)}\n\nSentences ${first}–${last} (index, duration, text):\n${lines.join('\n')}\n\nCut sentences ${first}–${last} into scenes.`;
    const r = await ask({ task: 'scenes', system: SCENE_SYSTEM, prompt, json: true, maxTokens: 32768, what: `сцени ${first}–${last}` });
    for (const q of (r.json.broad || []).map(cleanQuery)) if (q.length > 1 && !broad.includes(q)) broad.push(q);
    if (r.json.genre) genres.push(String(r.json.genre).toLowerCase());
    let sc = (r.json.scenes || []).filter((s) => Number.isInteger(s.from) && Number.isInteger(s.to) && s.to >= s.from).sort((a, b) => a.from - b.from);
    // numbered from 0 instead of from the given index (it happened: the whole second half of a film
    // became one scene of 163 s — one clip cut five times)
    if (first > 0 && sc.length && sc[0].from < first && sc.every((s) => s.to <= last - first)) sc = sc.map((s) => ({ ...s, from: s.from + first, to: s.to + first }));
    const out = [];
    let next = first;
    for (const s of sc) {
        if (s.to < next) continue;
        const from = next, to = Math.min(last, s.to);
        const queries = [...new Set((s.queries || []).map(cleanQuery).filter((q) => q.length > 1))].slice(0, 3);
        const subject = s.subject && typeof s.subject === 'object' && String(s.subject.name || '').trim() && SUBJECT_TYPES.test(String(s.subject.type || '').toLowerCase())
            ? { name: String(s.subject.name).trim().slice(0, 100), hint: String(s.subject.hint || '').slice(0, 100), type: String(s.subject.type || 'other').toLowerCase(), label: String(s.subject.label || '').trim().slice(0, 60), role: String(s.subject.role || '').trim().slice(0, 60) } : null;
        out.push({ ...s, from, to, queries, subject, kind: s.kind === 'photo' ? 'photo' : 'video' });
        next = to + 1;
        if (next > last) break;
    }
    if (next <= last) {
        const prev = out[out.length - 1];
        if (last - next < 2 && prev) prev.to = last;
        else if (depth < 2) out.push(...await planScenes(next, last, depth + 1));          // ask again for the gap only
        else {
            // never one long scene: two sentences each, the words themselves as the visual
            for (let i = next; i <= last; i += 2) {
                const to = Math.min(last, i + 1);
                const words = sentences.slice(i, to + 1).map((x) => x.text).join(' ');
                out.push({ from: i, to, visual: words.slice(0, 300), queries: broad.slice(0, 3).length ? broad.slice(0, 3) : [title], kind: 'video' });
            }
        }
    }
    return out;
}
const genres = [];
// Chunks of 30 sentences, all at once (a 60-sentence chunk took Neon 86 s; smaller ones in parallel)
const chunks = [];
for (let i = 0; i < sentences.length; i += 30) chunks.push([i, Math.min(sentences.length - 1, i + 29)]);
log(`Сцени: ${chunks.length} ${chunks.length === 1 ? 'заявка' : 'заявки наведнъж'}…`);
const scenes = (await Promise.all(chunks.map(([a, b]) => planScenes(a, b)))).flat();
const timeScene = (s) => { s.start = sentences[s.from].start; s.end = sentEnd(s.to); s.text = sentences.slice(s.from, s.to + 1).map((x) => x.text).join(' '); };
scenes.forEach((s, i) => { s.idx = i; timeScene(s); });
// The film's genre decides where pictures may come from: a scene's own field stays inside it. A
// history or politics film got laboratory and microscope pictures (one scene marked "medicine"
// sent its search to the medical collection), a health film got battle footage.
const FAMILY = { health: 'bio', biology: 'bio', psychology: 'bio', nature: 'bio', history: 'hist', politics: 'hist', society: 'hist', philosophy: 'hist', physics: 'phys', space: 'phys', technology: 'phys' };
const GENRE = CATEGORY === 'health' ? 'health' : /^politics/.test(CATEGORY) ? 'politics'
    : Object.entries(genres.reduce((a, g) => (FAMILY[g] ? { ...a, [g]: (a[g] || 0) + 1 } : a), {})).sort((a, b) => b[1] - a[1])[0]?.[0] || 'society';
const FAM = FAMILY[GENRE];
let reset = 0;
for (const s of scenes) {
    const f = String(s.field || '');
    const bio = /biolog|medic|neuro|health|nutrition|anatom|cell|physiolog|dermat|genetic|immun|psycholog/i.test(f);
    const phys = /space|physics|astronom/i.test(f);
    const hist = /history|politic|society|war/i.test(f);
    if ((bio && FAM !== 'bio') || (phys && FAM !== 'phys') || (hist && FAM === 'bio' && /^any$/i.test(s.era || 'any'))) { s.field = GENRE; reset++; }
}
log(`${scenes.length} сцени (${el()}) — жанр на филма: ${GENRE}${reset ? `, ${reset} сцени върнати в жанра` : ''}`);

// ---------- 3. footage: search everything, CLIP ranks, the vision model judges 4 scenes at once ----------
const used = new Set();
async function thumb64(url) {
    try {
        const r = await fetch(url, { headers: { 'User-Agent': 'Razkazvach-video/1.0' }, signal: AbortSignal.timeout(20000) });
        if (!r.ok) return null;
        const b = Buffer.from(await r.arrayBuffer());
        if (b.length > 1.5e6) return null;
        return { mime: r.headers.get('content-type')?.split(';')[0] || 'image/jpeg', data: b.toString('base64') };
    } catch { return null; }
}
const thumbs = new Map();    // thumb URL → promise of { mime, data } (a candidate can come back for another scene)
const SAME_PHOTO = 0.95;        // CLIP likeness of two files of one photograph (another scan, a crop)
const thumbOf = (url) => { if (!thumbs.has(url)) thumbs.set(url, thumb64(url)); return thumbs.get(url); };

const SHOW = 5;
// How many scenes a candidate was already shown to: scenes about the same thing search the same
// terms, see the same candidates and would all choose the same one (only one may have it) —
// a candidate shown before steps back a little, so neighbours see different footage
const shownTimes = new Map();
// Candidates for one scene from some queries, ranked by CLIP against the intended visual
async function candidates(scene, kind, queries, seen) {
    const dur = Math.min(scene.end - scene.start, MAX_SHOT);
    // Pixabay (100 searches a minute) gets the first term only; the others go to the archives
    const lists = await Promise.all(queries.map((q, qi) => searchAll(q, kind, qi === 0 ? keys : { ...keys, skipStock: true }, log, scene.field || '', scene.era || '')));
    const ok = (c) => !used.has(c.id) && !seen.has(c.id) && c.thumb && (kind !== 'video' || !c.duration || c.duration >= dur / 1.6 + 2);
    const cands = [];
    for (let i = 0; i < 10 && cands.length < 24; i++) for (const l of lists) { const c = l[i]; if (c && ok(c) && !cands.includes(c)) cands.push(c); }
    const withT = (await Promise.all(cands.map(async (c, k) => { const t = await thumbOf(c.thumb); return t && { ...c, t, thumbUrl: c.thumb, data: t.data, order: k }; }))).filter(Boolean);
    const ranked = await rankByClip(scene.visual, withT, log).catch(() => null);
    if (ranked) ranked.sort((a, b) => (b.clip - 0.015 * (shownTimes.get(b.id) || 0)) - (a.clip - 0.015 * (shownTimes.get(a.id) || 0)));
    const shown = (ranked || withT).slice(0, ranked ? SHOW : 8).map(({ data, thumbUrl, clip, order, ...c }) => c);
    for (const c of shown) shownTimes.set(c.id, (shownTimes.get(c.id) || 0) + 1);
    return shown;
}

const LOOK_SYSTEM = `You choose shots for a documentary. For each scene (A, B, C…) you see what the narrator says, what the editor wants to show, and numbered candidates (for a video clip: one frame from it). For each scene pick the candidate that best carries the MEANING of what is being said at that moment — the idea the passage develops, its mood and what the picture symbolises to a viewer — not merely an object named in the sentence (when the narrator speaks of the body's hidden regulation, a kitchen scale is a keyword match, not the idea). A picture whose feeling contradicts the passage (cheerful stock smiles over a grave point, a generic office over a biological mechanism) is a poor fit even if it shows a named object; archival black-and-white film is welcome for history — and the second best. Reject candidates with visible text, subtitles, logos, watermarks, timestamps or camera overlays, collages, cartoons or cheap-looking illustrations, title cards, anything that looks AI-generated (too perfect, painterly, fantasy-like faces or scenes), or anything unrelated. The film's genre is given: a picture from another domain is wrong unless the narration is plainly about that domain (a laboratory, microscope, hospital or body picture in a history, politics or society film; a battle, politician or protest in a health or biology film). A scientific 3D animation of cells, molecules or organs is acceptable only for a biology scene, only if it shows the right thing (a virus is not a bacterium, a generic glowing blob is not a neuron) and looks like a professional science illustration, not AI art. When an era is given, reject footage that is plainly from another time (modern uniforms, camouflage, modern vehicles or equipment, digital colour video in a 1910s scene); timeless subjects (a microscope view, hands at work, nature) are fine. Score honestly: 8+ a viewer feels the picture says what the narrator says; 6–7 it carries the idea; 5 and below it will NOT be used (a keyword match, a mood that does not fit, a picture a viewer would find random). When no candidate reaches 6, give "search": two new English search terms (1–3 words each, what a stock or archive footage library really holds) that would find a fitting shot — think of the image that carries the meaning, not of the words in the sentence. Return only JSON with one entry per scene letter: {"A": {"best": <number or 0 if none fits>, "score": <0-10>, "second": <number or 0>, "second_score": <0-10>, "third": <number or 0>, "third_score": <0-10>, "why": "<short>", "search": ["…", "…"]}, "B": {…}}` + ' Give second and third only if they too reach 6 — they stand in when the scene runs long or its first picture is used elsewhere.';

// items: [{ scene, cands }] (up to 4) → for each: { pick, second } (candidates with score), or null
async function judge(items) {
    const L = 'ABCDEFGH';
    const parts = [];
    parts.push({ text: `Film: "${title}" — genre: ${GENRE}.` });
    items.forEach(({ scene, cands }, n) => {
        const era = scene.era && !/^any$/i.test(scene.era) ? ` Era: ${scene.era}.` : '';
        parts.push({ text: `\nScene ${L[n]} — narration (${LANG_NAME}): "${scene.text.slice(0, 500)}"\nIntended visual: ${scene.visual}. Preferred: ${scene.kind}.${era}` });
        cands.forEach((c, k) => parts.push({ text: `${L[n]}${k + 1} (${c.kind}${c.duration ? `, ${c.duration} s` : ''}):` }, { inline_data: { mime_type: c.t.mime, data: c.t.data } }));
    });
    let j;
    try {
        j = (await ask({ task: 'look', system: LOOK_SYSTEM, parts, json: true, maxTokens: 4096, what: `кадри ${items.map((x) => x.scene.idx + 1).join(', ')}` })).json;
    } catch (e) {
        log(`  подбор: ${e.message}`);
        return items.map(() => null);
    }
    const strip = (c, score, why) => { if (!c) return null; const { t, ...rest } = c; return { ...rest, score: Number(score) || 0, why: why || '' }; };
    return items.map(({ cands }, n) => {
        const r = j?.[L[n]] || (items.length === 1 ? j : null);
        if (!r) return null;
        const search = (Array.isArray(r.search) ? r.search : []).map(cleanQuery).filter((q) => q.length > 1).slice(0, 2);
        return { pick: strip(cands[(Number(r.best) || 0) - 1], r.score, r.why), second: strip(cands[(Number(r.second) || 0) - 1], r.second_score, ''), third: strip(cands[(Number(r.third) || 0) - 1], r.third_score, ''), search };
    });
}
// Judge many scenes: groups of 4, several groups at once
async function judgeAll(items) {
    const groups = [];
    for (let i = 0; i < items.length; i += 4) groups.push(items.slice(i, i + 4));
    const out = [];
    await pool(groups, 6, async (g, gi) => { (await judge(g)).forEach((r, k) => { out[gi * 4 + k] = r; }); });
    return out;
}

const seenOf = new Map(scenes.map((s) => [s, new Set()]));
// ---------- the fast mode: one search per term, a shared pool, CLIP chooses ----------
// The idea of the keyword pipelines (MoneyPrinterTurbo & co.: search the stock site, take a clip)
// with two changes that cost no time: the clip is chosen by MEANING (local CLIP compares the
// scene's visual description with every candidate's frame, in milliseconds) instead of taking
// the first hit, and every search result goes into one pool for the whole film — a scene whose
// own search found nothing new takes the closest unused clip from the pool, with no new request.
const CLIP_OK = 0.2;          // cosine similarity below which a clip is no fit at all (ViT-B/32)
// the Eye's bar: below OK a picture is never shown; the key moments ask for more
const OK = 6, KEY_OK = 7;
// the film's key moments: its opening, a line before a pause for thought, its last scene
const keyMoment = (s) => s.idx < 2 || s.idx === scenes.length - 1 || sentences.slice(s.from, s.to + 1).some((x) => x.pause);
async function fastSelect() {
    const t = Date.now();
    const fk = { ...keys, stockOnly: true };
    // 1. searches: each scene's first term, and the film's general terms — all at once (cached,
    // paced to Pixabay's limit); a second term only where the first gave few results
    const own = new Map();
    await pool(scenes, 12, async (s) => {
        const q = s.queries[0] || s.visual;
        let l = await searchAll(q, 'video', fk, log, s.field || '', s.era || '');
        if (l.length < 8 && s.queries[1]) l = [...l, ...(await searchAll(s.queries[1], 'video', fk, log, s.field || '', s.era || ''))];
        own.set(s, l);
    });
    const general = (await Promise.all(broad.slice(0, 4).map((q) => searchAll(q, 'video', fk, log)))).flat();
    const poolAll = [...new Map([...[...own.values()].flat(), ...general].map((c) => [c.id, c])).values()].filter((c) => c.thumb);
    log(`Бързо: ${poolAll.length} клипа в общия пул (${Math.round((Date.now() - t) / 1000)} с)`);
    // 2. every candidate's frame embedded once (thumbnails in parallel), CLIP ranks per scene
    const withT = (await Promise.all(poolAll.map(async (c) => { const th = await thumbOf(c.thumb); return th && { ...c, thumbUrl: c.thumb, data: th.data }; }))).filter(Boolean);
    log(`Бързо: ${withT.length} кадъра за преглед (${Math.round((Date.now() - t) / 1000)} с)`);
    const byId = new Map(withT.map((c) => [c.id, c]));
    // 3. each scene takes its best unused clip — from its own search first, then from the pool.
    // A frame that looks more like a typical wrong pick than like the scene steps back: CLIP
    // likes colourful abstractions (ink in water, smoke, glitter) and modern footage for any
    // soldier or doctor — measured in a real 40-min test
    // A scene set in a past era: modern machines, screens, plastic or a new hospital step back too
    // (a WWI test took a dialysis machine, a train and a factory), and archive material steps
    // forward — its score was within a few hundredths of the modern clip it lost to
    const NEG = ['abstract colourful ink or smoke in water', '3D computer graphics animation', 'modern contemporary people, uniforms and equipment',
        'modern machines, computer screens, plastic and cars', 'a modern hospital or laboratory with new equipment'];
    const ARCHIVE = /^(Internet Archive|Europeana|Library of Congress|Wikimedia|Smithsonian|Wellcome)/;
    const ARCHIVE_BONUS = 0.03;
    const CGI_TAGS = /\b(3d|3-d|render(ed|ing)?|cgi|animation|animated|computer graphics|motion graphics|illustration|digital art)\b/i;
    const abstractScene = (s) => /\b(abstract|ink|smoke|animation|3d|graphic|illustration|particles|glow)\b/i.test(s.visual);
    const past = (s) => !!s.era && !/^any$/i.test(s.era);
    // inside a cell there is no camera: for biology and medicine a scientific 3D animation (made by
    // people) may show what happens there — always checked by the second look (AI look, wrong subject)
    const BIO = /biolog|medic|neuro|health|nutrition|anatom|cell|physiolog|dermat|genetic|immun/i;
    const bioScene = (s) => BIO.test(s.field || '') && !past(s);
    const cgi = (c) => CGI_TAGS.test(c?.tags || '');
    const adjust = async (s, list) => {
        if (!list.length) return list;
        const sims = await textSims(NEG, list, log).catch(() => null);
        if (!sims) return list;
        return list.flatMap((c, k) => {
            if (!abstractScene(s) && !bioScene(s) && cgi(c)) return [];
            const bad = Math.max(abstractScene(s) ? -1 : Math.max(sims[k][0], sims[k][1]), past(s) ? Math.max(sims[k][2], sims[k][3], sims[k][4]) : -1);
            const bonus = past(s) && ARCHIVE.test(c.source) ? ARCHIVE_BONUS : 0;
            // (a picture an earlier film showed steps back: taken again only when clearly better)
            const reused = pastKeys.has(assetKey(c)) ? 0.04 : 0;
            return [{ ...c, clip: c.clip - Math.max(0, bad - c.clip) + bonus - reused }];
        }).sort((a, b) => b.clip - a.clip);
    };
    // measured on a real film: frames of one shoot 0.85–0.98 alike (CLIP), different shots ≤ 0.82
    const SAME_SHOOT = 0.86;
    const copyOfChosen = (s, c) => scenes.some((o) => o !== s && o.assets?.[0] && o.assets[0].id !== c.id && (imageSim(c.thumbUrl || c.thumb, o.assets[0].thumb) ?? 0) > SAME_SHOOT);
    for (const s of scenes) {
        const dur = Math.min(s.end - s.start, MAX_SHOT);
        const fits = (c) => !used.has(c.id) && (!c.duration || c.duration >= dur / 1.6 + 2);
        const mine = (own.get(s) || []).map((c) => byId.get(c.id)).filter((c) => c && fits(c));
        let ranked = await adjust(s, (await rankByClip(s.visual, mine, log).catch(() => null)) || []);
        // the pool only when the scene's own search has nothing good, and only clearly better clips
        // from it (a test took "cars on a motorway" for "an old ambulance" from the pool)
        if (!ranked.length || ranked[0].clip < CLIP_OK + 0.03) {
            const top = ranked[0]?.clip || 0;
            const all = (await adjust(s, (await rankByClip(s.visual, withT.filter(fits), log).catch(() => null)) || [])).filter((c) => c.clip >= Math.max(CLIP_OK + 0.04, top + 0.02));
            ranked = [...ranked, ...all].sort((a, b) => b.clip - a.clip);
        }
        // (not a near copy of a shot already chosen: Pixabay and Wellcome hold series from one shoot
        // under different numbers — a test film showed the same micrograph or the same lab for 20–30 s)
        const uniq = [...new Map(ranked.map((c) => [c.id, c])).values()].filter((c) => !copyOfChosen(s, c));
        const archive = past(s) ? uniq.filter((c) => ARCHIVE.test(c.source) && c.clip >= CLIP_OK).slice(0, 2) : [];
        const short = [...new Map([...uniq.slice(0, SHOW - archive.length), ...archive].map((c) => [c.id, c])).values()];
        s.shortlist = short.map(({ data, thumbUrl, ...c }) => c);     // for the second look
        s.clips = uniq.filter((c) => c.kind === 'video').slice(0, 3).map(({ data, thumbUrl, ...c }) => c);   // for the photo rhythm
        // five per shot: if a download fails at the render, the next one of THIS scene stands in
        const pick = uniq.filter((c) => c.clip >= CLIP_OK).slice(0, 5).map(({ data, thumbUrl, ...c }) => ({ ...c, score: Math.round(c.clip * 100) / 10 }));
        s.assets = pick;
        if (pick[0]) used.add(pick[0].id);
    }
    // 4. THE EYE: the vision model sees every scene's shortlist with its line and approves a picture
    // (score ≥ OK; the film's key moments — its opening, its pauses, its end — ≥ KEY_OK). Only what it
    // approved for that line is ever shown: CLIP's own pick, a swap for rhythm, a reserve or a
    // stand-in never reach the screen unseen (a test film kept CLIP's pick wherever the model refused
    // all — 34 of 89 shots, a key question frozen on a tree). Nothing approved: the scene searches
    // again with the terms the model asked for (it saw what was missing), in every library, clips and
    // photos; still nothing: the scene gives its time to its neighbour (render: no gap).
    const approve = (s, r) => {
        const ok = [r?.pick, r?.second, r?.third].filter((c, k, l) => c && c.score >= OK && !used.has(c.id) && !copyOfChosen(s, c) && l.findIndex((x) => x?.id === c.id) === k)
            .map((c) => ({ ...c, ok: true }));
        // a clip that carries the line about as well as a photo goes first (photos are the exception)
        if (ok[1] && ok[0].kind === 'photo' && ok[1].kind === 'video' && ok[1].score >= ok[0].score - 1) ok.reverse();
        return ok;
    };
    const lookAll = async (list) => {
        const items = (await Promise.all(list.map(async (scene) => {
            const cands = (await Promise.all((scene.shortlist || []).filter((c) => !used.has(c.id) && !copyOfChosen(scene, c)).map(async (c) => { const th = await thumbOf(c.thumb); return th && { ...c, t: th }; }))).filter(Boolean);
            return cands.length ? { scene, cands } : null;
        }))).filter(Boolean);
        const res = await judgeAll(items);
        const out = new Map();
        items.forEach(({ scene }, k) => out.set(scene, res[k]));
        return out;
    };
    const t2 = Date.now();
    for (const s of scenes) if (s.assets[0]) used.delete(s.assets[0].id);
    for (const s of scenes) s.assets = [];
    const first = await lookAll(scenes);
    // how many pictures a scene needs: one per shot (a photo ≤ PHOTO_MAX s, a clip ≤ MAX_SHOT s)
    const need = (s) => shotsFor(s.end - s.start, s.assets[0]?.kind || s.kind);
    const uniq = (l) => [...new Map(l.map((c) => [c.id, c])).values()];
    const again = [];
    for (const s of scenes) {
        const r = first.get(s);
        const ok = approve(s, r);
        if (ok.length && (!keyMoment(s) || ok[0].score >= KEY_OK)) {
            // (each approved picture belongs to one scene only: a stand-in shared by two scenes came
            // back as a repeat, was cut out, and its time made another shot run 30 s)
            s.assets = ok;
            ok.forEach((c) => used.add(c.id));
            // a long scene with too few approved pictures searches for more (never one photo for 20 s)
            if (ok.length < need(s)) again.push({ s, search: r?.search || [], ok, more: true });
        } else again.push({ s, search: r?.search || [], ok });
    }
    // the second search: the model's own terms first, then the director's others; all libraries
    let found = 0, more = 0, plain = 0;
    if (again.length) {
        await pool(again, 8, async (x) => {
            const qs = [...new Set([...x.search, ...x.s.queries.slice(1)])].slice(0, 3);
            const seen = seenOf.get(x.s) || new Set();
            (x.s.shortlist || []).forEach((c) => seen.add(c.id));
            let c = await candidates(x.s, 'video', qs.length ? qs : [x.s.visual], seen);
            if (c.length < 3) c = [...c, ...await candidates(x.s, 'photo', qs.length ? qs : [x.s.visual], seen)];
            x.s.shortlist = c;
        });
        const second = await lookAll(again.map((x) => x.s));
        for (const x of again) {
            const got = approve(x.s, second.get(x.s));
            if (x.more) {
                const before = x.s.assets.length;
                x.s.assets = uniq([...x.s.assets, ...got.filter((c) => !used.has(c.id))]).slice(0, need(x.s) + 1);
                x.s.assets.forEach((c) => used.add(c.id));
                if (x.s.assets.length > before) more++;
                continue;
            }
            // (a key moment with no picture worthy of it keeps its best approved one; its pause then has
            // no freeze — the rule at the pauses)
            const best = uniq([...got, ...x.ok]).filter((c) => !used.has(c.id)).sort((p, q) => q.score - p.score);
            if (best[0]) { x.s.assets = best.slice(0, 3); x.s.assets.forEach((c) => used.add(c.id)); found++; continue; }
            // still nothing: an ordinary scene (not a key moment) takes the model's best pick if it scored
            // 5 ("weak but fitting") — a check gave 12 of 46 scenes away and stretched one clip to 37 s,
            // worse than a plain picture; the critic still judges it
            if (keyMoment(x.s)) continue;
            const weak = [second.get(x.s)?.pick, first.get(x.s)?.pick].filter((c) => c && c.score >= OK - 1 && !used.has(c.id) && !copyOfChosen(x.s, c)).sort((p, q) => q.score - p.score)[0];
            if (weak) { x.s.assets = [{ ...weak, ok: true }]; used.add(weak.id); plain++; }
        }
    }
    // the approved ones only stand in for each other (pauses, repeats, long scenes): nothing unseen
    for (const s of scenes) { s.shortlist = s.assets.slice(1); s.clips = []; }
    const none = scenes.filter((s) => !s.assets.length).length;
    const nPhotos = scenes.filter((s) => s.assets[0]?.kind === 'photo').length;
    log(`Око (модел): ${scenes.length} сцени — одобрени ${scenes.length - none}${again.length ? ` (${found} след второ търсене; ${more} дълги сцени с още кадри; ${plain} с оценка 5)` : ''}, без одобрен кадър ${none} (времето им отива при съседа); ${nPhotos} снимки (${Math.round((nPhotos / Math.max(1, scenes.length - none)) * 100)} %), ${Math.round((Date.now() - t2) / 1000)} с`);
    log(`Кадри (бързо): ${scenes.filter((s) => s.assets.length).length} от ${scenes.length} сцени (${Math.round((Date.now() - t) / 1000)} с, ${el()})`);
}
for (const v of historyData.videos || []) if (v.title !== title) for (const k of v.keys || []) pastKeys.add(k);
if (pastKeys.size) log(`История на кадрите: ${pastKeys.size} кадъра от ${(historyData.videos || []).length} предишни видеа`);
await fastSelect();

// ---------- 3b. the exact thing: a named person, building, coin, book, event is shown as ITSELF ----------
// (scripts/video/sources.mjs, entityMedia: Wikidata + the Commons files tied to it). It replaces
// whatever the search chose for the scene; the search's picks stay as fallbacks. A later scene
// about the same thing shows its next pictures. A person is named on screen the first time
// (a lower third: name, who they are, years) — also when no free picture of them exists, so the
// viewer is never shown a stranger as if it were them.
const exactOf = new Map();      // scene → its other exact pictures, for its later shots
// A person with no free picture: the scene must not show ANY person — a stranger on screen while
// the narrator (and the name super) speaks of her is taken for her (a test put "Gabriele Oettingen"
// over a stock clip of a young woman). CLIP could not tell (a silhouette at a window and a group of
// students scored as "no people"), so the vision model looks: only pictures with no person in them
// (hands at work are fine) stay. None such, or no answer: a dark pause shot (no words on it) — never
// a wrong face.
const NO_PEOPLE = `You check pictures for a documentary. The narrator is speaking about a real person of whom no photograph is available, so the picture must not show ANY person who could be taken for them. For each numbered picture answer whether a person is visible: a face, a body, a figure, a silhouette, a crowd, a person in the background or out of focus. Only hands or arms at work (writing, typing) do not count as a person. Leave out also pictures that are pages of text, title pages, tables, letters or forms, and pictures that have nothing to do with the narration. Return only JSON: {"free": [numbers of the good pictures with NO person]}`;
async function noStranger(s) {
    // its own candidates, then its neighbours' (the more to choose from, the less often a dark gap)
    if (s.assets[0]) used.delete(s.assets[0].id);
    const i = scenes.indexOf(s);
    const near = [0, -1, 1, -2, 2, -3, 3].map((d) => scenes[i + d]).filter(Boolean);
    const own = [...new Map(near.flatMap((x) => [...(x === s ? x.assets : x.assets.slice(1)), ...(x.shortlist || []), ...(x.clips || [])])
        .filter((a) => !a.exact && a.thumb && !used.has(a.id)).map((a) => [a.id, a])).values()].slice(0, 12);
    const shown = (await Promise.all(own.map(async (a) => { const t = await thumbOf(a.thumb); return t && { a, t }; }))).filter(Boolean);
    let free = [];
    if (shown.length) {
        try {
            const parts = [{ text: `Narration: "${s.text.slice(0, 300)}"` }];
            shown.forEach(({ t }, k) => parts.push({ text: `${k + 1}:` }, { inline_data: { mime_type: t.mime, data: t.data } }));
            const j = (await ask({ task: 'look', system: NO_PEOPLE, parts, json: true, maxTokens: 1024, what: `без хора ${s.idx + 1}` })).json;
            free = (Array.isArray(j?.free) ? j.free : []).map((n) => shown[Number(n) - 1]?.a).filter((a) => a && !used.has(a.id));
        } catch (e) { log(`  без хора: ${e.message}`); }
    }
    // (none: the scene gives its time to its neighbour — a dark name card in the middle of a film read
    // as a black screen)
    s.assets = free.slice(0, 5).map((a) => ({ ...a, ok: true }));
    if (s.assets[0]) used.add(s.assets[0].id);
    s.stranger = true;
}
// A person's pictures: only those where they are the ONE person (a portrait, or plainly the only
// one): a test put "Andrew Carnegie" over a photo of three men, and showed him lost in a crowd —
// the file names said nothing of it. One request per person; no answer: the main image only.
const ONE_PERSON = `You check pictures for a documentary. For each numbered picture say whether it shows exactly ONE person clearly as its subject (a portrait, or one person plainly alone in the frame). Pictures with two or more people, a crowd, a group, or where the person is small or hard to make out do not pass; nor one whose file name says it shows someone else (his wife, his son, a namesake) or plainly cannot be them (a woman for a man, a child for a grown man, an era that does not fit). Return only JSON: {"one": [numbers that pass]}`;
async function onlyThem(items, who) {
    const shown = (await Promise.all(items.slice(0, 10).map(async (c) => { const t = c.thumb ? await thumbOf(c.thumb) : null; return t && { c, t }; }))).filter(Boolean);
    if (!shown.length) return items.filter((c) => c.main);
    try {
        const parts = [{ text: `The person: ${who}.` }];
        shown.forEach(({ c, t }, k) => parts.push({ text: `${k + 1}: (file "${String(c.title || '').replace(/^File:/, '').slice(0, 120)}")` }, { inline_data: { mime_type: t.mime, data: t.data } }));
        const j = (await ask({ task: 'look', system: ONE_PERSON, parts, json: true, maxTokens: 1024, what: `портрети: ${who}` })).json;
        const ok = new Set((Array.isArray(j?.one) ? j.one : []).map((n) => shown[Number(n) - 1]?.c).filter(Boolean));
        return items.filter((c) => ok.has(c));
    } catch (e) { log(`  портрети (${who}): ${e.message}`); return items.filter((c) => c.main); }
}
async function exactPictures() {
    const named = scenes.filter((s) => s.subject);
    if (!named.length) return;
    const t = Date.now();
    const subjects = [...new Map(named.map((s) => [s.subject.name.toLowerCase(), s.subject])).values()];
    const found = new Map();
    const prep = async (sub) => {
        const e = await entityMedia(sub.name, sub.hint, log, sub.type);
        if (!e?.items.length) { found.set(sub.name.toLowerCase(), e); return; }
        // the main picture (chosen by the editors) first; the files that only "depict" it (a crowd
        // where he is one of many, a cartoon) ordered by CLIP against the thing, the weakest left out
        const main = e.items.filter((c) => c.main);
        const rest = (await Promise.all(e.items.filter((c) => !c.main).map(async (c) => { const th = await thumbOf(c.thumb); return th && { ...c, thumbUrl: c.thumb, data: th.data }; }))).filter(Boolean);
        const ranked = rest.length ? (await rankByClip(`a photograph of ${e.label}, ${e.description}`, rest, log).catch(() => null)) || rest : [];
        const good = ranked.filter((c) => c.clip == null || c.clip >= CLIP_OK).map(({ data, thumbUrl, clip, ...c }) => c);
        let items = [...main, ...good];
        if (sub.type === 'person' && items.length) items = await onlyThem(items, e.label);
        // one picture once: another scan or crop of the same photograph is not another picture
        const mainSeen = await Promise.all(main.map(async (c) => { const th = c.thumb && await thumbOf(c.thumb); return th && { thumbUrl: c.thumb, data: th.data }; }));
        await rankByClip(e.label, mainSeen.filter(Boolean), log).catch(() => null);
        // (a person: two photos from one sitting are one picture to a viewer — the critic saw "the same
        // man in the same chair" twice)
        const same = sub.type === 'person' ? 0.92 : SAME_PHOTO;
        items = items.filter((c, k) => items.slice(0, k).every((o) => (imageSim(c.thumb, o.thumb) ?? 0) < same));
        found.set(sub.name.toLowerCase(), { ...e, items });
    };
    await pool(subjects, 4, prep);
    // a thing with no free picture of its own: its maker's portrait (the author of the book), and
    // its scenes become his — with his name on the screen, over his picture
    const viaMaker = new Map();
    await pool(subjects.filter((sub) => sub.type !== 'person' && !found.get(sub.name.toLowerCase())?.items?.length && found.get(sub.name.toLowerCase())?.makers?.length), 2, async (sub) => {
        const m = found.get(sub.name.toLowerCase()).makers[0];
        const msub = { name: m.en, hint: '', type: 'person', label: m.labels[LANG] || m.en, role: '' };
        if (!found.has(msub.name.toLowerCase())) await prep(msub);
        if (found.get(msub.name.toLowerCase())?.items?.length) viaMaker.set(sub.name.toLowerCase(), msub);
    });
    for (const s of named) {
        const msub = viaMaker.get(s.subject.name.toLowerCase());
        if (msub) { const same = named.find((x) => x.subject.name.toLowerCase() === msub.name.toLowerCase())?.subject; s.subject = same || msub; }
    }
    if (viaMaker.size) log(`Без своя снимка — авторът им: ${[...viaMaker.entries()].map(([k, m]) => `${k} → ${m.label}`).join(', ')}`);
    // a person's name as the viewer should read it: the fullest form the narration uses ("Наполеон
    // Хил", not the later "Хил"), else the name in the film's language from Wikidata
    const fullName = (sub) => {
        const forms = named.filter((x) => x.subject.name.toLowerCase() === sub.name.toLowerCase()).map((x) => x.subject.label || '').sort((a, b) => b.split(/\s+/).length - a.split(/\s+/).length || b.length - a.length);
        const wd = found.get(sub.name.toLowerCase())?.names?.[LANG];
        return forms[0] && (forms[0].split(/\s+/).length > 1 || !wd) ? forms[0] : wd || forms[0] || '';
    };
    const shownAt = new Map();      // picture → when it was last shown (s)
    const named1 = new Set();
    let n = 0;
    const none = [];
    let lastExact = null;           // { name, scene } of the picture of a person just shown
    for (const s of named) {
        const e = found.get(s.subject.name.toLowerCase());
        const list = e?.items || [];
        // the story stays on the same person (within 30 s): a portrait again, then again, is a slide
        // show (a check: four of Carnegie in 40 s, the molten steel and his letters lost). The scene
        // shows its own approved picture instead, if it has no one in it (no stranger as him)
        const nm = s.subject.name.toLowerCase();
        if (s.subject.type === 'person' && lastExact?.name === nm && s.start - lastExact.scene.end < 30 && s.assets[0] && !s.assets[0].exact) {
            await noStranger(s);
            if (s.assets.length) { lastExact = null; continue; }
        }
        // The words on screen always name what the picture shows (the owner's rule): a person's name
        // only over a picture of that person; over their university, the university's name; with no
        // picture of them, no name at all.
        if (list.length && s.subject.type === 'person' && !named1.has(s.subject.name.toLowerCase())) {
            named1.add(s.subject.name.toLowerCase());
            const years = /–/.test(e?.years || '') ? e.years : '';
            const name = fullName(s.subject);
            if (name) s.label = { name, role: [s.subject.role, years].filter(Boolean).join(' · ') };
        }
        // each return of the story to the thing shows another picture of it (the owner's rule), never
        // the same one again: when all have been shown, it is as if it had none — a person gets their
        // places or a people-free picture (no stranger, no name), a thing the search's picks
        const fresh = list.filter((c) => !shownAt.has(c.id));
        if (!fresh.length) {
            if (list.length) delete s.label;
            else none.push(fullName(s.subject) || s.subject.name);
            // a person with no picture: first the scene's own approved picture with no one in it (what the
            // line is about); their places (university, employer) only when there is none — a check showed
            // NYU and Munich over a line about Pennsylvania, at the opening
            if (s.subject.type === 'person') { await noStranger(s); if (s.assets.length) continue; }
            // (each place once: a third view of the same university is a repeat, not an idea)
            const rel = (e?.related || []).filter((x) => !shownAt.has(x.id));
            if (rel.length) {
                const c = rel[0];
                shownAt.set(c.id, s.start);
                if (s.assets[0]) used.delete(s.assets[0].id);
                // (no stock behind it: a fallback could show a stranger — the other places, then a name card)
                const others = rel.filter((x) => x.id !== c.id).slice(0, 1);
                others.forEach((x) => shownAt.set(x.id, s.start));
                const place = c.placeLabels?.[LANG] || c.placeLabels?.en || '';
                if (place && !named1.has(`place:${c.id}`)) { named1.add(`place:${c.id}`); s.label = { name: place, role: '' }; }
                s.assets = [{ ...c, score: 8, why: `мястото на ${s.subject.label || e.label}` }, ...others.slice(0, 2)];
                s.stranger = true;
                exactOf.set(s, others.slice(0, 2));
                continue;
            }
            continue;
        }
        // (as many as the scene has shots — the same count the long-scene split below makes: a picture
        // kept for a shot that is never made is lost to the later scenes of the same person)
        const shotsN = shotsFor(s.end - s.start, 'photo');
        const mine = fresh.slice(0, shotsN).map((c) => ({ ...c, score: 9, why: `точно: ${e.label}` }));
        mine.forEach((c) => shownAt.set(c.id, s.start));
        if (s.assets[0]) used.delete(s.assets[0].id);
        s.assets = [mine[0], ...s.assets.filter((a) => !a.exact)].slice(0, 5);
        exactOf.set(s, mine.slice(1));
        if (s.subject.type === 'person') lastExact = { name: nm, scene: s };
        n++;
    }
    saveEntityStore();
    if (entityFallbacks.size) log(`Резервен източник (Wikidata не отговори): ${[...entityFallbacks].join(', ')} — от Commons по име или от предишна проверка`);
    if (entityErrors.size) log(`ВНИМАНИЕ: Wikidata не отговори за ${[...entityErrors].join(', ')} — показани без своя снимка поради грешка, не защото няма`);
    log(`Точни кадри: ${n} от ${named.length} сцени с конкретен обект (${subjects.length} обекта, ${Math.round((Date.now() - t) / 1000)} с)${none.length ? ` — без свободна снимка: ${[...new Set(none)].join(', ')}` : ''}`);
}
await exactPictures();

// ---------- 4. the real times, empty scenes, long scenes ----------
await voiceDone;
scenes.forEach(timeScene);
// a scene with no approved picture gives its time to its neighbours (never a picture nobody approved):
// to a clip next to it (a clip can run on), else half to each side — a photo given a whole extra scene
// stood 20–26 s in a dry run
if (!scenes.some((s) => s.assets.length)) throw new Error('Не намерих нито един кадър — проверете ключовете и мрежата.');
{
    // (a clip takes the whole gap only while it stays ≤ 2 shots long: one clip of 28–37 s was a still life)
    const clip = (s, gap) => s?.assets[0]?.kind === 'video' && (s.end - s.start) + gap <= MAX_SHOT * 2;
    const grow = (into, from, to) => { into.from = Math.min(into.from, from); into.to = Math.max(into.to, to); timeScene(into); };
    for (let i = 0; i < scenes.length; i++) {
        const s = scenes[i];
        if (s.assets.length) continue;
        const prev = scenes[i - 1], next = scenes[i + 1];
        const gap = s.end - s.start;
        if (clip(prev, gap) || !next) grow(prev, s.from, s.to);
        else if (clip(next, gap) || !prev) grow(next, s.from, s.to);
        else if (s.to > s.from) { const mid = Math.floor((s.from + s.to) / 2); grow(prev, s.from, mid); grow(next, mid + 1, s.to); }
        else grow(prev, s.from, s.to);
        scenes.splice(i, 1);
        i--;
    }
}
// long scenes: several shots, the extra ones verified reserves (all asked at once)
const extra = [];
for (const s of scenes) {
    const n = shotsFor(s.end - s.start, s.assets[0]?.kind);
    for (let k = 1; k < n; k++) extra.push({ scene: s, k });
}
// (fast mode: the scene's own other shots — it keeps five — not moments of one clip cut again,
// which showed the same footage over and over)
for (const x of extra) { const rest = exactOf.get(x.scene); if (rest?.length) x.got = rest.shift(); }
// a person's scene with no picture of her: no reserves from the neighbours (they may show people) —
// its own people-free pictures only
for (let i = extra.length - 1; i >= 0; i--) if (extra[i].scene.stranger && !extra[i].got) {
    const own = extra[i].scene.assets.filter((a) => a.kind !== 'card');
    const k = extra.filter((x, j) => j < i && x.scene === extra[i].scene).length + 1;
    if (own[k]) extra[i].got = own[k]; else extra.splice(i, 1);
}
{
    // each extra shot: the next of the scene's own shots that is not a near copy of one it already shows
    const shown = new Map();
    const takenFirst = new Set(scenes.map((o) => o.assets[0]?.id).filter(Boolean));
    for (const x of extra) {
        const have = shown.get(x.scene) || [x.scene.assets[0]].filter(Boolean);
        if (x.got) { have.push(x.got); shown.set(x.scene, have); continue; }
        // after a photo, a clip if the scene has one (never a run of stills)
        const order = have[have.length - 1]?.kind === 'photo' ? [...x.scene.assets].sort((p, q) => (p.kind === 'video' ? 0 : 1) - (q.kind === 'video' ? 0 : 1)) : x.scene.assets;
        // (not a picture another scene shows first, nor one an earlier extra shot took: a repeat would be
        // cut out later and its time handed on — a dry run ended with a 41 s shot)
        const fresh = (a) => !have.includes(a) && !takenFirst.has(a.id) && !extra.some((y) => y.got === a) && have.every((h) => (imageSim(a.thumb, h.thumb) ?? 0) <= 0.86);
        let alt = order.find(fresh);
        // (none of its own after a photo: a stand-in its neighbours' lines approved and nobody shows —
        // never a photo held for 20 s; a person's scene keeps to its own, a neighbour may show people)
        if (!alt && have[have.length - 1]?.kind === 'photo' && !x.scene.stranger) {
            const i = scenes.indexOf(x.scene);
            for (const j of [i - 1, i + 1, i - 2, i + 2]) {
                alt = (scenes[j]?.assets || []).slice(1).find((a) => a.ok && fresh(a));
                if (alt) break;
            }
        }
        if (alt) { x.got = alt; have.push(alt); }
        shown.set(x.scene, have);
    }
}
const shots = [];
for (const s of scenes) {
    const got = extra.filter((x) => x.scene === s && x.got).map((x) => [x.got]);
    // the first shot does not fall back to a picture that a later shot of the scene shows
    const later = new Set(got.map((g) => g[0].id));
    const sets = [got.length ? s.assets.filter((a, k) => k === 0 || !later.has(a.id)) : s.assets, ...got];
    const dur = s.end - s.start;
    const cuts = [s.start];
    const starts = sentences.slice(s.from + 1, s.to + 1).map((x) => x.start);
    for (let k = 1; k < sets.length; k++) {
        const ideal = s.start + (dur * k) / sets.length;
        const near = starts.filter((t) => t > cuts[k - 1] + 3 && t < s.end - 3).sort((a, b) => Math.abs(a - ideal) - Math.abs(b - ideal))[0];
        cuts.push(near != null && Math.abs(near - ideal) < 3 ? near : ideal);
    }
    cuts.push(s.end);
    sets.forEach((assets, k) => shots.push({ ...s, start: cuts[k], end: cuts[k + 1], assets, paraStart: k === 0 && sentences[s.from].paraStart, label: k === 0 ? s.label || null : null }));
}

// The pauses for thought: a cut exactly where the voice comes back (the voice stops on the key line,
// the picture of that line holds through the silence — render.mjs beatFilter). Accent: a clean cut at
// the voice's return. Reflection: the held picture fades out and the next one rises from black ~0.7 s
// before the voice (it leads into the new thought). A shot that runs on past the pause is split there;
// its second half takes another picture of its scene (the no-repeat pass below finds one).
{
    // (owner's rule: a pause freezes only a picture worthy of it — the exact thing, or one the Eye rated
    // ≥ KEY_OK for its line; otherwise the voice's silence passes over the moving picture)
    let weak = 0;
    sentences.forEach((x, i) => {
        if (!x.pause || i + 1 >= sentences.length) return;
        const stop = sentences[i + 1].start - x.pause - 0.1;
        const a = shots.find((sh) => sh.start <= stop + 0.05 && sh.end > stop)?.assets[0];
        if (a && !a.exact && (a.score ?? 0) < KEY_OK) { x.skipped = x.pause; x.pause = 0; weak++; }
    });
    if (weak) log(`Паузи без застиване: ${weak} (кадърът под ключовата мисъл не е достатъчно силен)`);
    const n = placeBeats(shots, sentences);
    const skipped = sentences.filter((x) => x.skipped).length - weak;
    if (skipped > 0) log(`Паузи без ефект в картината: ${skipped} (в последния кадър, без друга картина за след нея)`);
    if (n) log(`Паузи в картината: ${n} (${sentences.filter((x) => x.pause).map((x) => (x.pauseStyle === 'accent' ? 'акцент' : 'размисъл')).join(', ')})`);
}

// No picture twice in one film: a repeat looks like a mistake (a test showed the same blood-pressure
// monitor in two shots in a row, the same clip again a minute later). Each shot takes the first of
// its own pictures not shown yet, else an unused one of its scene's other candidates. Only the exact
// thing may come back (the same portrait when the story returns to that person) and a name card.
{
    const r = noRepeat(shots, { pastKeys, share: PAST_SHARE });
    if (r.moved || r.left) log(`Без повторения: сменени ${r.moved} кадъра${r.left ? `, ${r.left} без друг избор` : ''}`);
    const runs = breakStillRuns(shots, { pastKeys });
    if (runs) log(`Ритъм: ${runs} снимки сменени с клип (три снимки подред)`);
    if (pastKeys.size) log(`От предишни видеа: ${r.fromPast} от ${r.stock} стокови кадъра (${Math.round((r.fromPast / Math.max(1, r.stock)) * 100)} %, таван ${Math.round(PAST_SHARE * 100)} %), сменени ${r.pastMoved}`);
}
// ---------- THE CRITIC: the whole film, shot by shot in its order, judged as a viewer sees it ----------
// The Eye judged each picture for its own line; the critic sees them one after another with the story:
// a picture that repeats the one before, breaks the mood, or says nothing at a strong moment. A weak
// shot takes its scene's other approved picture, if one is left. The scores are the film's measure
// of quality (plan.quality; check-plan.mjs stops a film below the bar, video/CONCEPT.md).
const CRITIC = `You are the critic of a documentary before it is released. You see its shots in order, each with the line the narrator says over it. Score every shot 0–10 for how well the picture serves the film AT THAT MOMENT: it shows the meaning of the line (not a keyword in it), it fits the story's mood, it is not a near repeat of the shot before, and a strong moment (marked KEY: the opening, a line before a pause, the end) has a strong, telling image. 8+ a viewer feels it is exactly right; 6–7 good; 5 weak but acceptable; 4 or less a viewer would find it random, wrong or repetitive. Be strict and honest — the film is not released below the bar. Return only JSON: {"scores": [{"n": <shot number>, "score": <0-10>, "why": "<short, only when ≤ 5>"}]}`;
async function critic() {
    const t = Date.now();
    const list = shots.map((sh, n) => ({ sh, n: n + 1 })).filter(({ sh }) => sh.assets[0]?.thumb);
    const groups = [];
    for (let i = 0; i < list.length; i += 24) groups.push(list.slice(i, i + 24));
    const lineOf = (sh) => sentences.filter((x) => x.start < sh.end - 0.05 && sentEnd(sentences.indexOf(x)) > sh.start + 0.05).map((x) => x.text).join(' ').slice(0, 260);
    const keyShot = (sh) => sh.start < 12 || sh.end > total - 10 || !!sh.beat;
    await pool(groups, 3, async (g) => {
        const parts = [{ text: `Film: "${title}" (${LANG_NAME}, ${GENRE}). Shots ${g[0].n}–${g[g.length - 1].n} of ${shots.length}.` }];
        for (const { sh, n } of g) {
            const th = await thumbOf(sh.assets[0].thumb);
            if (!th) continue;
            parts.push({ text: `\n${n}${keyShot(sh) ? ' (KEY)' : ''} — ${(sh.end - sh.start).toFixed(0)} s, ${sh.assets[0].kind}: "${lineOf(sh)}"` }, { inline_data: { mime_type: th.mime, data: th.data } });
        }
        try {
            const j = (await ask({ task: 'look', system: CRITIC, parts, json: true, maxTokens: 4096, what: `критик ${g[0].n}–${g[g.length - 1].n}` })).json;
            for (const x of Array.isArray(j?.scores) ? j.scores : []) {
                const sh = shots[Number(x.n) - 1];
                if (sh && Number.isFinite(Number(x.score))) { sh.critic = Number(x.score); sh.criticWhy = String(x.why || '').slice(0, 160); }
            }
        } catch (e) { log(`  критик: ${e.message}`); }
    });
    // a weak shot: its scene's other approved picture, not shown anywhere yet
    const shown = new Set(shots.map((sh) => assetKey(sh.assets[0])));
    let swapped = 0;
    for (const sh of shots) {
        if (!(sh.critic <= 4) || sh.assets[0]?.exact) continue;
        const alt = [...sh.assets.slice(1), ...(sh.shortlist || [])].find((a) => a.ok && !a.exact && !shown.has(assetKey(a)));
        if (!alt) continue;
        shown.add(assetKey(alt));
        sh.assets = [alt, ...sh.assets.filter((a) => a !== alt)];
        sh.critic = Math.min(alt.score ?? 6, 7);
        sh.criticWhy = `сменен: ${sh.criticWhy}`;
        swapped++;
    }
    const sc = shots.map((sh) => sh.critic).filter((x) => Number.isFinite(x));
    const avg = sc.length ? sc.reduce((a, b) => a + b, 0) / sc.length : null;
    const low = sc.filter((x) => x <= 4).length;
    quality = { avg: avg == null ? null : Math.round(avg * 10) / 10, low, judged: sc.length, shots: shots.length, swapped };
    log(`Критик: средно ${quality.avg ?? '—'} от 10, слаби (≤ 4) ${low} от ${sc.length}, сменени ${swapped} (${Math.round((Date.now() - t) / 1000)} с)`);
    for (const sh of shots) if (sh.critic <= 4) log(`  слаб ${Math.floor(sh.start / 60)}:${String(Math.floor(sh.start % 60)).padStart(2, '0')} (${sh.critic}): ${sh.criticWhy}`);
}
let quality = null;
await critic();

// this film's stock pictures join the history (not for a footage check: nothing is published)
if (HISTORY_FILE && opt.stage !== 'footage') {
    const keys = [...new Set(shots.flatMap((sh) => sh.assets.slice(0, 1)).filter((a) => !a.exact).map(assetKey).filter(Boolean))];
    const videos = [...(historyData.videos || []).filter((v) => v.title !== title), {     // a re-planned film replaces its own entry
         date: new Date().toISOString().slice(0, 10), title, keys }].slice(-40);
    try { mkdirSync(resolve(HISTORY_FILE, '..'), { recursive: true }); writeFileSync(HISTORY_FILE, JSON.stringify({ videos })); log(`История на кадрите: ${keys.length} кадъра записани (${videos.length} видеа)`); } catch (e) { log(`История на кадрите: ${e.message}`); }
}

// the timeline in frames (no drift between shots and voice); the last shot a bit past the voice
const fr = (t) => Math.round(t * FPS);
shots.forEach((s, i) => { s.frames = Math.max(2, (i === shots.length - 1 ? fr(total + 0.3) : fr(shots[i + 1].start)) - fr(i === 0 ? 0 : s.start)); });
// a short dip through black where a new paragraph begins
shots.forEach((s, i) => { s.dipIn = i > 0 && s.paraStart && !s.lead && !shots[i - 1].beat; if (i > 0 && s.dipIn) shots[i - 1].dipOut = true; });
// a shot as the plan (and the rule check, check-plan.mjs) has it
const planShot = (s, keep) => ({ start: s.start, end: s.end, frames: s.frames, dipIn: !!s.dipIn, dipOut: !!s.dipOut, visual: s.visual, label: s.label || null,
    ...(Number.isFinite(s.critic) ? { critic: s.critic } : {}),
    ...(s.beat ? { beat: { style: s.beat.style, at: Math.round((s.beat.stop - s.start) * 100) / 100, text: s.beat.text } } : {}), ...(s.lead ? { lead: Math.round(s.lead * 100) / 100 } : {}),
    assets: s.assets.filter((a) => a.url || a.resolve || a.kind === 'card').map(keep) });
const planSentences = () => sentences.map((s, i) => ({ text: s.text, start: s.start, end: sentEnd(i), para: !!s.paraStart, pause: s.pause || 0 }));

// --stage footage: only the choice of pictures, for a cheap look — a sheet of every shot's picture
// (its thumbnail) with its time and, for the exact thing, its name; nothing is voiced or rendered
if (FOOTAGE_ONLY) {
    const { spawnSync } = await import('node:child_process');
    const dir = join(OUT, 'footage-frames');
    mkdirSync(dir, { recursive: true });
    const FONT = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf';
    const esc = (t) => String(t).replace(/[\\:',;\[\]%]/g, '\\$&');
    let k = 0;
    for (const sh of shots) {
        const a = sh.assets[0];
        const f = join(dir, `f-${String(k++).padStart(4, '0')}.jpg`);
        const t = a?.thumb ? await thumbOf(a.thumb) : null;
        const tag = `${Math.floor(sh.start / 60)}:${String(Math.floor(sh.start % 60)).padStart(2, '0')}${sh.label ? ` ${sh.label.name}` : ''}${a?.exact ? ' ✓' : ''}${a?.kind === 'card' ? ' [карта]' : ''}`;
        const src = join(dir, 'src');
        if (t) writeFileSync(src, Buffer.from(t.data, 'base64'));
        const input = t ? ['-i', src] : ['-f', 'lavfi', '-i', 'color=c=0x14171c:s=384x216'];
        spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...input, '-frames:v', '1', '-vf',
            `scale=384:216:force_original_aspect_ratio=decrease,pad=384:216:(ow-iw)/2:(oh-ih)/2,drawtext=fontfile=${FONT}:text='${esc(tag)}':fontsize=18:fontcolor=yellow:box=1:boxcolor=black@0.6:x=4:y=4,format=yuvj420p`, f]);
    }
    const files = (await import('node:fs')).readdirSync(dir).filter((x) => /^f-.*\.jpg$/.test(x)).sort();
    // (numbered frames as an image sequence from this sheet's first; the first full tile is the sheet. Every
    // frame in one pixel format: a grey or RGBA thumbnail in between reset the tile and lost the sheet)
    for (let i = 0; i * 48 < files.length; i++) {
        const n = Math.min(48, files.length - i * 48);
        spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-framerate', '1', '-start_number', String(i * 48), '-i', join(dir, 'f-%04d.jpg'),
            '-vf', `tile=6x${Math.ceil(n / 6)}:padding=4`, '-frames:v', '1', '-q:v', '4', join(OUT, `footage-${i + 1}.jpg`)]);
    }
    (await import('node:fs')).rmSync(dir, { recursive: true, force: true });
    writeFileSync(join(OUT, 'scenes.json'), JSON.stringify(shots.map((s) => ({ start: s.start, end: s.end, text: s.text, visual: s.visual, subject: s.subject || null, label: s.label || null, assets: s.assets.slice(0, 3).map((a) => ({ kind: a.kind, page: a.page, thumb: a.thumb, source: a.source, exact: !!a.exact })) })), null, 2));
    // the draft plan (estimated times: no voice) — for the rule check (check-plan.mjs draft.json)
    writeFileSync(join(OUT, 'draft.json'), JSON.stringify({ title, total, draft: true, quality, sentences: planSentences(), shots: shots.map((s) => planShot(s, (a) => ({ kind: a.kind, url: a.url || (a.resolve ? 'resolve:' : ''), page: a.page, exact: !!a.exact, ok: !!a.ok, score: a.score }))) }));
    log(`Проверка на кадрите: ${shots.length} кадъра, ${shots.filter((s) => s.assets[0]?.exact).length} точни → ${OUT}/footage-*.jpg`);
    writeCost(OUT);
    process.exit(0);
}

// ---------- 5. the plan, captions; then rendering ----------
// URLs that need one more request (NASA, ESA/ESO) are resolved now: the plan is plain JSON
await pool(shots.flatMap((s) => s.assets), 12, async (a) => {
    if (!a.url && a.resolve) a.url = await a.resolve().catch(() => '');
});
const ts = (t) => {
    const ms = Math.round(t * 1000), h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`;
};
writeFileSync(join(OUT, 'captions.srt'), sentences.map((s, i) => `${i + 1}\n${ts(s.start)} --> ${ts(Math.max(s.start + 0.5, sentEnd(i) - 0.05))}\n${s.text}\n`).join('\n'));
const intro = paras.find((p) => p.length > 120) || paras[0];
// The publishing package: chapters, A/B titles, thumbnail texts, pinned comment, poll, Shorts
const { makePackage } = await import('./package.mjs');
const pack = await makePackage({ sentences: sentences.map((s, i) => ({ text: s.text, start: s.start, end: sentEnd(i) })), total, title, lang: LANG, generate, parseJson, apiKey: KEY, log });
const keep = (a) => ({ kind: a.kind, url: a.url, duration: a.duration || 0, source: a.source, page: a.page, author: a.author, license: a.license, score: a.score, why: a.why, ok: !!a.ok, exact: !!a.exact, ...(a.label ? { label: a.label } : {}) });
const plan = {
    category: CATEGORY, lang: LANG, source, voice: gemini.voice, style: gemini.style, sources, package: pack,
    sentences: planSentences(),
    res: 1080, crf: 22, quality,
    title, total, intro: `${intro.slice(0, 400)}${intro.length > 400 ? '…' : ''}`, burnSubtitles: !!opt['burn-subtitles'],
    shots: shots.map((s) => planShot(s, keep)).map((s) => ({ ...s, assets: s.assets.filter((a) => a.url) })),
};
writeFileSync(join(OUT, 'plan.json'), JSON.stringify(plan));
writeFileSync(join(OUT, 'scenes.json'), JSON.stringify(shots.map((s) => ({ start: s.start, end: s.end, text: s.text, visual: s.visual, queries: s.queries, field: s.field, era: s.era, subject: s.subject || null, label: s.label || null, assets: s.assets.map(keep) })), null, 2));
const clipsN = shots.filter((s) => s.assets[0]?.kind === 'video').length;
log(`План: ${shots.length} кадъра (${clipsN} клипа, ${shots.length - clipsN} снимки), ${(total / 60).toFixed(1)} мин (${el()})`);
log(`Модели: ${llmStats()}`);
// The cost of the plan (the voice and every model request), from the tokens Google reported
writeCost(OUT);
// how many machines the render should use: ~1 per 6 minutes of film, 1–8
writeFileSync(join(OUT, 'shards.txt'), String(Math.max(1, Math.min(8, Math.ceil(total / 360)))));

if (opt.stage !== 'plan') {
    const n = Math.max(1, Number(opt.shards) || 1);
    for (let k = 0; k < n; k++) await renderShard(OUT, k, n);
    await finish(OUT, { upload: !!opt.upload });
    log(`Общо: ${el()}`);
}
