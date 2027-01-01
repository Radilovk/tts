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
//   --stage ideas      само подборът: догадките с намерените им източници → <out>/ideas.md + ideas.json, за рязане от собственика
//   --ideas файл.json  сценарият по вече орязан подбор ("keep": false маха догадка)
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
import { parsePauses, pauseOf, placeBeats, noRepeat, assetKey, insertSilences, closingStyle } from './edit.mjs';
import { softEdges, unclick, TAIL } from './soften.mjs';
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
const { searchAll, webPicture, coverr, entityMedia, entityErrors, entityFallbacks, loadEntityStore, saveEntityStore, setUpright } = await import('./sources.mjs');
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
// The reason a run stopped, in words for the app (queue.mjs report): the credit is spent, or any
// other error — never only "see the log"
process.env.VIDEO_ERROR_FILE ||= resolve(opt.out || 'out', 'error.txt');
const failWith = (e) => {
    const { CREDIT_GONE, CREDIT_MESSAGE } = llmModule;
    const msg = CREDIT_GONE.test(`${e?.message || e} ${e?.raw || ''}`) ? CREDIT_MESSAGE : `Спря: ${String(e?.message || e).slice(0, 200)}`;
    try { mkdirSync(resolve(opt.out || 'out'), { recursive: true }); writeFileSync(process.env.VIDEO_ERROR_FILE, msg); } catch {}
    console.error(e?.stack || e);
    console.error(`\n${msg}`);
    process.exit(CREDIT_GONE.test(msg) ? 3 : 1);
};
const llmModule = await import('./llm.mjs');
process.on('uncaughtException', failWith);
process.on('unhandledRejection', failWith);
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
const keys = { pixabay: process.env.PIXABAY_API_KEY || '', pexels: process.env.PEXELS_API_KEY || '', unsplash: process.env.UNSPLASH_ACCESS_KEY || '', coverr: process.env.COVERR_API_KEY || '', europeana: process.env.EUROPEANA_API_KEY || '', smithsonian: process.env.SMITHSONIAN_API_KEY || '' };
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
// (one way of choosing pictures: gather → the Eye scores → the assembly chooses; --fast is the same)
const MAX_SHOT = 10;      // the longest one shot stays on screen (a longer scene gets several), seconds
const FPS = 25;
const { PACE, estimate, tooLong, MAX_MINUTES } = await import('./pace.mjs');
const maxMinutes = opt['max-minutes'] != null ? Number(opt['max-minutes']) : MAX_MINUTES;     // (0: no limit)

// ---------- 1. the text ----------
let text = opt._[0] ? readFileSync(resolve(opt._[0]), 'utf8') : '';
// (the workflow's file is req/text.txt: that name is no title — the first words are, below)
let title = opt.title || (opt._[0] && basename(opt._[0], extname(opt._[0])) !== 'text' ? basename(opt._[0], extname(opt._[0])) : '');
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
        if (r.status === 402) llmModule.creditGone();
    } catch {}
}
const freeFirst = [KEY];      // (the paid key only — see the 402 check above)
// Health topics (anti-aging, nutrition): the channel takes outdated health models apart, whoever
// endorsed them (the owner's stance) — by stronger, newer evidence, named with its kind; it never gives
// medical advice. (YouTube's medical misinformation policy, support.google.com/youtube/answer/13813322,
// removes some contradictions of health authorities — the owner knows and decides.) Since July 2026 YouTube also does not
// pay a channel whose AI voice "presents itself as a human expert" on health (answer/1311392): hence the third line.
const CATEGORY = String(opt.category || '').toLowerCase();
const HEALTH_RULES = `

ЗДРАВНА ТЕМА:
- Каквото е видяно само при животни, в клетки или при шепа хора, не звучи като доказано за всички.
- Нищо не „лекува“ и не „гарантира“; без препоръки за лечение, дозировки и спиране на лекарства. Където е уместно — „обсъдете с лекар“.
- Разказвачът не се представя за лекар, учен или пациент и не говори от свое име за практика и пациенти.`;
// The channel's signature (video/channel.md, with the author's manifesto when written): every
// script takes an oversimplified idea apart and shows the fuller truth — for every topic except
// Bulgarian politics, which keeps the plain scenario
const CHANNEL = CATEGORY !== 'politics-bg' && existsSync(new URL('../../video/channel.md', import.meta.url))
    ? `\n\n${readFileSync(new URL('../../video/channel.md', import.meta.url), 'utf8').trim()}` : '';
const MANIFESTO = CATEGORY !== 'politics-bg' && existsSync(new URL('../../video/manifesto.md', import.meta.url))
    ? `\n\nМАНИФЕСТ НА АВТОРА (неговите възгледи — разказът ги следва):\n${readFileSync(new URL('../../video/manifesto.md', import.meta.url), 'utf8').trim()}` : '';
const scenarioFor = (CATEGORY === 'health' ? SCENARIO + HEALTH_RULES : SCENARIO) + CHANNEL + MANIFESTO;
// --format short: a Short of under a minute from its own script (short-script.mjs); made vertical at the
// end (shorts.mjs). No pauses for thought, no 2.5-second ending: a Short loops, it does not fade out.
const SHORT = opt.format === 'short';
const { writeShort, cutShort, SHORT_MAX, SHORT_END, SHORT_DIRECTION, SHORT_RULES_CUT, SHORT_VOICE } = await import('./short-script.mjs');
const END = SHORT ? SHORT_END : TAIL;
// (a Short is upright from the start: upright stock first, render.mjs makes it 1080×1920)
setUpright(SHORT);
// The sources first: for any topic real studies and books are found (evidence.mjs) and the text is written FROM them; the
// description lists them. An approved script brings its sources along (--sources).
let sources = [];
if (opt.sources) { try { sources = JSON.parse(readFileSync(opt.sources, 'utf8')); } catch {} }
let evidence = null, ideas = null;
const EVIDENCE = await import('./evidence.mjs');
if (opt.topic && CATEGORY !== 'politics-bg') {
    const { findEvidence } = EVIDENCE;
    // first the thinking, then the search (ideas.mjs); --ideas <file>: the list the owner has already cut
    const { findIdeas, cleanIdeas, ideasMaterial, ideasList } = await import('./ideas.mjs');
    if (opt.format !== 'short') ideas = opt.ideas ? cleanIdeas(JSON.parse(readFileSync(opt.ideas, 'utf8'))) : await findIdeas(opt.topic, { generate, apiKey: KEY, log });
    evidence = await findEvidence(opt.topic, { generate, apiKey: KEY, log, ideas });
    if (ideas && evidence) evidence.material = `${ideasMaterial(ideas, evidence.support)}\n\n${evidence.material}`;
    // --stage ideas: only the list, for the owner to cut before a script is paid for
    if (opt.stage === 'ideas') {
        if (!ideas) { log('Няма подбор.'); process.exit(1); }
        const out = resolve(opt.out || join('out', 'ideas'));
        mkdirSync(out, { recursive: true });
        writeFileSync(join(out, 'ideas.json'), JSON.stringify(ideas, null, 1));
        writeFileSync(join(out, 'ideas.md'), ideasList(opt.topic, ideas, evidence?.support, evidence?.sources));
        log(`Подбор за одобрение: ${ideas.ideas.length} догадки → ${join(out, 'ideas.md')}`);
        writeCost(out);
        process.exit(0);
    }
    if (evidence) sources = EVIDENCE.usedSources(evidence.sources);
}
const saveSources = (dir) => { if (sources.length) writeFileSync(join(dir, 'sources.json'), JSON.stringify(sources, null, 1)); };
if (opt.topic) {
    log(`Пиша по сценария: ${opt.topic}`);
    const w = SHORT
        ? await writeShort({ topic: opt.topic, material: evidence?.material || '', generate, parseJson, apiKey: KEY, spokenRules: SPOKEN_RULES, channel: (CATEGORY === 'health' ? HEALTH_RULES : '') + CHANNEL })
        : await writeNarration({ apiKey: KEY, mode: 'topic', input: evidence ? `${opt.topic}\n\n${evidence.material}` : opt.topic, scenario: scenarioFor, minChars: Math.min(12000, Number(opt['max-chars']) || 12000), onProgress: (f, l) => l && process.stdout.write(`\r  ${l.slice(0, 90).padEnd(90)}`) });
    process.stdout.write('\n');
    text = w.text;
    title ||= w.title;
    if (evidence) sources = EVIDENCE.usedSources(evidence.sources, w.plan?.facts);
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
        // the writer's facts with their sources, its idea, and what the review changed and why
        if (w?.plan) writeFileSync(join(out, 'script-plan.json'), JSON.stringify(w.plan, null, 1));
        if (ideas) writeFileSync(join(out, 'ideas.json'), JSON.stringify(ideas, null, 1));
        saveSources(out);
        if (!SHORT) for (const m of (await import('./opening.mjs')).narrationFaults(splitSentences(text, 'bg', 450))) log(`Разказът: ${m}`);
        if (!SHORT) for (const m of (await import('./opening.mjs')).openingFaults({ sentences: splitSentences(text.slice(0, 2500), 'bg', 450).map((x) => ({ text: x })), title })) log(`Началото: ${m}`);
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
let { paras, pauseAfter, accentAfter, breathAfter } = parsePauses(text, prepareLongText);
if (SHORT) {
    pauseAfter.clear(); accentAfter.clear(); breathAfter.clear();
    // a given text: whole paragraphs up to about a minute (an approved script is made as approved)
    if (!opt.topic && !opt['no-review']) { const n = paras.length; paras = cutShort(paras, Number(opt['max-chars']) || SHORT_MAX); if (paras.length < n) log(`Short: първите ${paras.length} от ${n} абзаца (~${Math.round(paras.join('').length / PACE)} с)`); }
}
// The length asked for. A text written from a topic was written FOR it (introduction, body,
// finale — about 10% over): it is never cut, or the finale would be what is lost (it was: the
// last paragraphs fell off and the film stopped mid-thought). A given text longer than asked is
// cut at a paragraph, and Gemini writes one or two sentences that close it.
const maxChars = SHORT ? 0 : Number(opt['max-chars']) || 0;
if (maxChars && !opt.topic) {
    const keep = [];
    let n = 0;
    for (const p of paras) { if (n && n + p.length > maxChars) break; keep.push(p); n += p.length; }
    if (keep.length < paras.length) {
        paras = keep;
        for (const i of [...pauseAfter]) if (i >= keep.length - 1) pauseAfter.delete(i);
        for (const i of [...breathAfter.keys()]) if (i >= keep.length - 1) breathAfter.delete(i);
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
if (LANG !== 'bg' && opt['main-text']) {
    // the script already written in the main language (--main-text, --main-title), its Bulgarian text beside it: the
    // same paragraphs in the same order, so nothing is translated and the Bulgarian track lines up
    const own = parsePauses(readFileSync(resolve(opt['main-text']), 'utf8'), prepareLongText);
    const same = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));
    if (own.paras.length !== paras.length || !same(own.pauseAfter, pauseAfter) || !same(own.accentAfter, accentAfter)) {
        console.error(`Двата текста не съвпадат: ${paras.length} абзаца и ${pauseAfter.size} паузи на български, ${own.paras.length} и ${own.pauseAfter.size} на основния език.`);
        process.exit(1);
    }
    // (no Bulgarian text yet: the English stands for both, and is no Bulgarian original for a later dub)
    source = paras.join('\n') === own.paras.join('\n') ? null : { lang: 'bg', title, paragraphs: paras };
    paras = own.paras; breathAfter = own.breathAfter;
    title = opt['main-title'] || title;
    log(`Готов текст на ${LANG_NAME}: ${paras.length} абзаца — без превод`);
} else if (LANG !== 'bg') {
    const { translateScript } = await import('./translate.mjs');
    source = { lang: 'bg', title, paragraphs: paras };
    const r = await translateScript({ paras, title, lang: LANG, category: CATEGORY, generate, parseJson, apiKey: KEY, log });
    if (r.paras.length !== paras.length) { pauseAfter.clear(); breathAfter.clear(); }     // (paragraphs no longer line up)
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
    const cut = [...new Set([...pauseAfter, ...breathAfter.keys()])].sort((a, b) => a - b).filter((i) => i < paras.length - 1);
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
// (breathe.mjs opens these on the finished plan: an idea closed, a big turn)
const breathAt = new Map([...breathAfter].map(([i, kind]) => [splitSentences(paras[i], LANG, 450).filter((x) => /\p{L}/u.test(x)).at(-1), kind]));
const blockSents = blocks.map((block) => {
    const out = [];
    for (const p of block.split('\n')) {
        const ss = splitSentences(p, LANG, 450).filter((s) => /\p{L}/u.test(s));
        ss.forEach((s, j) => { const pz = j === ss.length - 1 ? pauseAt.get(s) : null; out.push(sentences.length); sentences.push({ text: s, paraStart: j === 0, pause: pz?.len || 0, pauseStyle: pz?.style || null, ...(j === ss.length - 1 && breathAt.has(s) && !pz ? { breath: breathAt.get(s) } : {}) }); });
    }
    return out;
});
// estimated times, replaced by the real ones once the voice is ready
let total = estimate(sentences);
// Too long a film stops HERE, before anything is paid (a film came out at 15:16: nobody had counted).
if (!SHORT && opt.stage !== 'footage') { const m = tooLong(total, maxMinutes); if (m) { console.error(`СПИРАМ преди плащане: ${m}`); process.exit(1); } }
const sentEnd = (i) => (i + 1 < sentences.length ? sentences[i + 1].start : total);

// ---------- 2a. the voice (runs while the footage is chosen) ----------
const gemini = { model: opt.model || GEMINI_DEFAULT_MODEL, voice: opt.voice || GEMINI_DEFAULT_VOICE, style: 'custom', customStyle: closingStyle(SHORT && (opt.style || 'clear') === 'clear' ? SHORT_VOICE[LANG === 'bg' ? 'bg' : 'en'] : (NARRATION_STYLES[opt.style || 'clear'] || NARRATION_STYLES.clear).short[LANG === 'bg' ? 'bg' : 'en'], LANG), lang: LANG };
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
const voiceBad = [];         // takes still wrong after every try: the film stops before its pictures are paid
const voiceDone = FOOTAGE_ONLY ? Promise.resolve() : (async () => {
    const parts = new Array(blocks.length);
    let n = 0;
    await pool(blocks, 8, async (block, b) => {
        const idx = blockSents[b];
        // a take where a sentence lasts far longer than its words (≥ 1.7× and ≥ 3 s over) has a
        // repeated or stalled passage: voiced again (twice at most), the shortest take kept
        // (the third time paragraph by paragraph: a shorter request does not drift into a repetition)
        let best = null;
        for (let take = 0; take < 3; take++) {
            const res = await (process.env.LLM_FAKE ? (await import('./test/fake-models.mjs')).fakeNarrate : narrateBlocks)(take < 2 ? [block] : block.split('\n'), {
                engine: 'gemini', voice: gemini.voice, voiceKey: Object.values(gemini).join('|'), gemini, apiKey: KEY,
                freeKey: '', cache: take ? null : cache, concurrency: 1, onIssue: (m) => log(`  ⚠ глас: ${m}`),
                afterGemini: (r) => meter.addVoice(geminiCost(gemini.model, r.inTokens || 0, r.outTokens || 0)),
            });
            const step = Math.round(RATE / 8000);
            const f = new Float32Array(Math.floor(res.pcm.length / step));
            for (let i = 0; i < f.length; i++) f[i] = res.pcm[i * step] / 32768;
            const heard = findPauses(f), marks = alignSentences(idx.map((i) => sentences[i].text.length), heard);
            const dur = res.pcm.length / RATE;
            const chars = idx.reduce((a, i) => a + sentences[i].text.length, 0);
            const cps = chars / Math.max(1, dur);
            const bad = idx.findIndex((i, j) => {
                const len = (j + 1 < idx.length ? marks[j + 1] : dur) - marks[j];
                const want = sentences[i].text.length / cps;
                return len > want * 1.7 && len > want + 3;
            });
            // (a sound take is then measured with its text: finer, js/align.js)
            if (bad < 0) { best = { pcm: res.pcm, marks: alignSentences(idx.map((i) => ({ text: sentences[i].text, para: sentences[i].paraStart })), heard) }; break; }
            if (!best || dur < best.pcm.length / RATE) best = { pcm: res.pcm, marks, bad: sentences[idx[bad]].text };
            log(`  ⚠ глас, част ${b + 1}: изречението „${sentences[idx[bad]].text.slice(0, 60)}…“ звучи твърде дълго (повторение?) — озвучавам частта отново`);
        }
        parts[b] = best;
        if (best.bad) voiceBad.push(`гласът казва нещо два пъти или спира около „${best.bad.slice(0, 60)}…“ и след три прочита`);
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
    // no hard stop before a silence, no hard start after one, and TAIL seconds of quiet after the last
    // word while the picture fades to black (soften.mjs; the times do not move)
    { const c = unclick(voice, RATE); if (c.length) log(`Щракания с уста в паузите, заглушени: ${c.length} (${c.slice(0, 8).map((t) => t.toFixed(1)).join(', ')} с)`); }
    voice = softEdges(voice, RATE, { tail: END }).pcm;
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
- NEVER GIVE THE STORY AWAY. The picture may not tell the viewer what the narrator has not said yet. Before a question is answered, a myth broken or a twist told, the picture shows only what the viewer already knows or believes: the question itself, the familiar thing, the old belief, the person who does not know yet — never the answer, its substance, its object or its symbol ("what is really on that scale?" → the feet on the scale, never water; "medicine itself fell for it" → an old street, never the doctor or the operation still to come). The answer gets its OWN scene, starting exactly at the sentence that says it: never put the question and its answer in one scene. Read the whole script for this. For every scene give "hold": in a few words what its picture must not show yet, because the narrator reveals it only later ("water, salt"), or null; and "reveal": true when this scene is the one that says such an answer.
- THE FIRST 15 SECONDS decide who stays. Cut them fast: one sentence or one image a scene. Each shows a person or a thing in MOTION, close, doing exactly what the narrator says (hands, feet, a face, an object being used); never an establishing view, a building, a map, a document or a landscape. If a ⟨PAUSE⟩ comes within the first 30 seconds, what stands before it is a TEASER, the film's strongest claims thrown out one after another: one scene a sentence, cut from two or three quick clips, so its three queries name three DIFFERENT moving things the sentence itself says ("A zoo bans bananas" → "monkey eating", "bananas market", "monkeys zoo"), concrete, close, in motion.
- Keep a visual thread: a recurring subject looks consistent; avoid faces in close-up unless the text is about a person.
- Also give "broad": 4 general footage terms for the WHOLE film (era, place, field: "ww1 soldiers", "vintage hospital", "old surgery", "microscope bacteria") — used when a scene finds nothing of its own.
- "genre", once for the whole film: history | politics | society | philosophy | health | biology | psychology | physics | space | technology | nature. Every scene's "field" and its pictures stay within that genre: a war, an election or a revolution is told with pictures of its time and place, not with laboratories, microscopes or hospitals, unless the sentence itself is plainly about medicine; a health or biology film is not illustrated with battles or politicians.
Return only JSON: {"genre":"biology","broad":["…"],"scenes":[{"from":0,"to":2,"visual":"…","queries":["neurons firing","brain cells signals","microscope cells"],"kind":"video","field":"biology","era":"any","subject":null,"hold":null,"reveal":false}]}`;

// Strip camera / style words a model sometimes still slips into a query, and keep the noun
const CAMERA = /\b(ultra|extreme|slow[- ]?motion|slow|motion|time[- ]?lapse|timelapse|high[- ]?speed|tracking|handheld|steadicam|dolly|pan(ning)?|zoom|aerial|drone|overhead|top[- ]?down|close[- ]?up|macro|wide|medium|establishing|cinematic|editorial|archival|footage|b[- ]?roll|4k|8k|hd|shot|clip|view|animation|visualization|visualisation|render|3d|still|photograph|photo|portrait|side|front|rear|dark|bright|minimalist|sudden|intense)\b/gi;
function cleanQuery(q) {
    const s = String(q || '').toLowerCase().replace(/\bshot of\b/gi, ' ').replace(CAMERA, ' ').replace(/\bof\b|\bthe\b|\ba\b|\ban\b|\bwith\b|\binto\b/gi, ' ').replace(/[^\p{L}\p{N} ]+/gu, ' ').replace(/\s+/g, ' ').trim();
    return s.split(' ').slice(0, 4).join(' ');
}

const broad = [];          // general footage terms for the whole film (the planner's "broad")
// the film's turns, once for every element after this (turns.mjs)
const { mapTurns, turnsFor, holdsFor, rhythm } = await import('./turns.mjs');
const turns = SHORT ? [] : await mapTurns({ sentences, title, ask, log });
async function planScenes(first, last, depth = 0) {
    const lines = [];
    for (let i = first; i <= last; i++) lines.push(`${i}. [${(sentEnd(i) - sentences[i].start).toFixed(1)} s] ${sentences[i].text}${sentences[i].pause ? '   ⟨PAUSE AFTER — key line⟩' : ''}`);
    // (the whole script: the director knows the arc — where the story turns, what comes back — before
    // deciding any one picture)
    const prompt = `Title: ${title}\nThe WHOLE script (read it first: the story's arc, its turns, what returns):\n${paras.join('\n').slice(0, 24000)}\n\nSentences ${first}–${last} (index, duration, text):\n${lines.join('\n')}${turnsFor(turns, first, last)}\n\nCut sentences ${first}–${last} into scenes.`;
    const r = await ask({ task: 'scenes', system: SHORT ? SCENE_SYSTEM + SHORT_DIRECTION : SCENE_SYSTEM, prompt, json: true, maxTokens: 32768, what: `сцени ${first}–${last}` });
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
        // (a Short shows what the line is about, not where it happened: a university, a city or a
        // journal behind a study is no picture for "they tested seven trackers" — SHORT_DIRECTION)
        const shortOff = SHORT && subject && /^(place|building|organisation|organization|event)$/.test(subject.type);
        out.push({ ...s, from, to, queries, hold: typeof s.hold === 'string' && s.hold.trim() && !/^(null|none)$/i.test(s.hold.trim()) ? s.hold.trim().slice(0, 160) : null, reveal: s.reveal === true, subject: shortOff ? null : subject, kind: s.kind === 'photo' ? 'photo' : 'video' });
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
// NO SCENE LONGER THAN ~12 s: the director is told so and still gave one picture to 34 s of story (no picture carried it,
// and one photo of a man in sand stood there for 26 s). Such a stretch is asked for once more on its own; if it comes back
// whole, it is cut in the middle, at a sentence.
{
    const LONG = 13, len = (s) => sentEnd(s.to) - sentences[s.from].start;
    const long = scenes.filter((s) => s.to > s.from && len(s) > LONG);
    const halves = (s) => {
        if (s.to === s.from || len(s) <= LONG) return [s];
        const mid = sentences[s.from].start + len(s) / 2;
        let k = s.from + 1;
        for (let i = s.from + 1; i <= s.to; i++) if (Math.abs(sentences[i].start - mid) < Math.abs(sentences[k].start - mid)) k = i;
        return [...halves({ ...s, to: k - 1 }), ...halves({ ...s, from: k, queries: [...(s.queries || []).slice(1), ...(s.queries || []).slice(0, 1)] })];
    };
    if (long.length) {
        await pool(long, 6, async (s) => {
            const again = await planScenes(s.from, s.to, 2).catch(() => [s]);
            scenes.splice(scenes.indexOf(s), 1, ...again.flatMap(halves));
        });
        log(`Дълги сцени: ${long.length} разделени (над ${LONG} с с една картина) → ${scenes.length} сцени`);
    }
}
holdsFor(scenes, turns);
const timeScene = (s) => { s.start = sentences[s.from].start; s.end = sentEnd(s.to); s.text = sentences.slice(s.from, s.to + 1).map((x) => x.text).join(' '); };
// the teaser, if the script has one: its sentences are scenes of their own (teaser.mjs)
const { teaserLast, teaserScenes, cutTeaser, TEASE } = await import('./teaser.mjs');
const ownVisuals = !SHORT && opt.visuals && opt.visuals !== 'off' ? JSON.parse(readFileSync(opt.visuals, 'utf8')) : null;
for (const o of (ownVisuals?.teaser || []).filter((x) => x.url)) {
    const m = (await import('./media.mjs')).mediaList([o.url])[0];
    if (m && !m.error) o.url = m.url; else { log(`  тийзър: „${o.cue}“ — ${m?.error || 'не е връзка'}`); o.url = ''; }
}
{
    const last = SHORT ? -1 : teaserLast(sentences, TEASE + 6);      // (estimated times)
    if (last >= 0) scenes.splice(0, scenes.length, ...teaserScenes(scenes, last, ownVisuals?.teaser, sentences));
}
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

// ---------- 3. GATHER: every scene's candidates — its own search, the named thing's own pictures,
// its neighbours' best (so no scene is left with nothing) ----------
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
const CLIP_OK = 0.2;          // cosine similarity below which a picture is no fit at all (ViT-B/32)
// the film's key moments: its opening, a line before a pause for thought, its last scene
// may the next scene's picture come early? With the map every answer is marked as a reveal and that alone
// stops it (nearly every scene has some secret still closed); without it the director's own note does.
const closed = (s) => (turns.length ? null : s.hold || null);
const opens = (s) => !SHORT && s.start < 14;     // the first 15 s: short shots, so more pictures (assemble.mjs open)
const keyMoment = (s) => s.idx < 2 || opens(s) || s.big || s.idx === scenes.length - 1 || sentences.slice(s.from, s.to + 1).some((x) => x.pause);

// CLIP's ordering of a scene's search results, with what a real 40-min test taught it: colourful
// abstractions, CGI and (in a past era) modern machines step back; archive material steps forward
const NEG = ['abstract colourful ink or smoke in water', '3D computer graphics animation', 'modern contemporary people, uniforms and equipment',
    'modern machines, computer screens, plastic and cars', 'a modern hospital or laboratory with new equipment'];
const ARCHIVE = /^(Internet Archive|Europeana|Library of Congress|Wikimedia|Smithsonian|Wellcome)/;
const CGI_TAGS = /\b(3d|3-d|render(ed|ing)?|cgi|animation|animated|computer graphics|motion graphics|illustration|digital art)\b/i;
const BIO = /biolog|medic|neuro|health|nutrition|anatom|cell|physiolog|dermat|genetic|immun/i;
const past = (s) => !!s.era && !/^any$/i.test(s.era);
async function rank(s, list) {
    const withT = (await Promise.all(list.map(async (c) => { const th = c.thumb && await thumbOf(c.thumb); return th && { ...c, thumbUrl: c.thumb, data: th.data }; }))).filter(Boolean);
    const ranked = (await rankByClip(s.visual, withT, log).catch(() => null)) || withT;
    const sims = ranked.length ? await textSims(NEG, ranked, log).catch(() => null) : null;
    const abstract = /\b(abstract|ink|smoke|animation|3d|graphic|illustration|particles|glow)\b/i.test(s.visual);
    const bio = BIO.test(s.field || '') && !past(s);
    return ranked.flatMap((c, k) => {
        if (!abstract && !bio && CGI_TAGS.test(c.tags || '')) return [];
        if (!sims || c.clip == null) return [c];
        const bad = Math.max(abstract ? -1 : Math.max(sims[k][0], sims[k][1]), past(s) ? Math.max(sims[k][2], sims[k][3], sims[k][4]) : -1);
        return [{ ...c, clip: c.clip - Math.max(0, bad - c.clip) + (past(s) && ARCHIVE.test(c.source) ? 0.03 : 0) }];
    }).filter((c) => c.clip == null || c.clip >= CLIP_OK).sort((a, b) => (b.clip ?? 0) - (a.clip ?? 0)).map(({ data, thumbUrl, ...c }) => c);
}
// a scene's own search (stock clips; for a still subject also the archives' photos): 4, clips first
// (a Short cuts every ~3 s: more pictures a scene, so each cut has its own and the critic has stand-ins)
const OWN = SHORT ? 9 : 6;
async function ownCandidates(s) {
    const fk = { ...keys, stockOnly: true };
    const q = s.queries[0] || s.visual;
    let l = await searchAll(q, 'video', fk, log, s.field || '', s.era || '');
    if (l.length < 8 && s.queries[1]) l = [...l, ...(await searchAll(s.queries[1], 'video', fk, log, s.field || '', s.era || ''))];
    if (s.kind === 'photo') l = [...l, ...(await searchAll(q, 'photo', keys, log, s.field || '', s.era || ''))];
    // a key moment (the opening, a pause, the end) also asks Coverr (its clips are better; 50 requests an hour)
    if (keys.coverr && keyMoment(s)) l = [...(await coverr(q, keys.coverr).catch(() => [])), ...l];
    // (a teaser's sentence is cut from two or three clips of DIFFERENT things: each of its searches gives some)
    if (s.tease) {
        const each = await Promise.all(s.queries.slice(0, 4).map((x) => searchAll(x, 'video', fk, log, s.field || '', s.era || '').catch(() => []).then((r) => r.map((c) => ({ ...c, q: x })))));
        const seen = new Set(), lists = await Promise.all(each.map((r, k) => rank({ ...s, visual: s.queries[k] }, r.filter((c) => c.thumb && (!c.duration || c.duration >= 3) && !seen.has(c.id) && seen.add(c.id)))));
        return lists.flatMap((r) => r.slice(0, 3)).slice(0, 10);
    }
    const dur = Math.min(s.end - s.start, MAX_SHOT);
    l = [...new Map(l.filter((c) => c.thumb && (c.kind !== 'video' || !c.duration || c.duration >= dur / 1.6 + 1)).map((c) => [c.id, c])).values()];
    // (mostly clips: CLIP ranks sharp photos above clips' frames, and the Eye then had few clips to score —
    // a still-scene keeps two photos)
    const r = await rank(s, l);
    const nPhotos = s.kind === 'photo' ? 2 : 1;
    // six: on three recorded checks a scene had 1.5 fitting pictures of its 8, and every repeat the critic
    // saw was a scene with no second fitting one (more pictures cost little: the Eye's cost is its answer)
    const clips = r.filter((c) => c.kind === 'video').slice(0, OWN - Math.min(nPhotos + 1, r.filter((c) => c.kind !== 'video').length));
    return [...clips, ...r.filter((c) => c.kind !== 'video').slice(0, OWN - clips.length)];
}
// the retry: the Eye's own search terms (it saw what was missing) in every library, clips then photos
async function moreCandidates(s, terms, seen) {
    const qs = [...new Set([...terms, ...s.queries.slice(1)])].slice(0, 3);
    if (!qs.length) return [];
    const fresh = (l) => [...new Map(l.flat().filter((c) => c.thumb && !seen.has(c.id)).map((c) => [c.id, c])).values()].slice(0, 30);
    // clips from every library, and photos (Unsplash's among them) for the first two terms — both kinds
    // reach the Eye: a check asked for photos only when clips were few, and Unsplash's never got there
    const [clips, photos] = await Promise.all([
        Promise.all(qs.map((q, i) => searchAll(q, 'video', i === 0 ? keys : { ...keys, skipStock: true }, log, s.field || '', s.era || ''))).then(fresh),
        Promise.all(qs.slice(0, 2).map((q) => searchAll(q, 'photo', keys, log, s.field || '', s.era || ''))).then(fresh),
    ]);
    const [rc, rp] = await Promise.all([rank(s, clips), rank(s, photos)]);
    return [...rc.slice(0, 3), ...rp.slice(0, 3)];
}

// The open web, for the scenes the libraries left without a fitting picture: Gemini searches Google
// (four scenes a request) and names picture pages; sources.mjs webPicture keeps a page only when its
// licence is read from the page's own record (Commons, Flickr, a US government page that puts the
// picture in the public domain). The model's word on a licence is never taken.
const FIND_SYSTEM = `You find pictures for a documentary on the open web with Google Search. For each scene (A, B, C, D) you get the narration and the intended visual. Find up to 4 real pictures that carry its meaning — photographs, or scientific imagery (micrographs, scans, X-rays, lab equipment) when the line is about it; no drawings, infographics, logos, text or stock watermarks. ONLY from pages whose licence lets anyone reuse the picture: Wikimedia Commons file pages (commons.wikimedia.org/wiki/File:…), Flickr photo pages under CC BY, CC BY-SA, CC0, public domain or "no known copyright", and US government pages that put the picture in the public domain (phil.cdc.gov, nih.gov, visualsonline.cancer.gov, nasa.gov, noaa.gov, loc.gov). Give the page of each picture exactly as the search found it — never a made-up or guessed address. For a scene about a person with no picture of them, never another person: their place, papers, instruments or era. Return only JSON: {"A": ["page url", …], "B": […]}`;
let finds = 0;
const FIND_MAX = 6;         // requests a run (each: 4 scenes, a few Google searches)
async function webCandidates(list) {
    const groups = [];
    for (let i = 0; i < list.length && groups.length < FIND_MAX; i += 4) groups.push(list.slice(i, i + 4));
    const L = 'ABCD';
    await pool(groups, 3, async (g) => {
        if (finds >= FIND_MAX) return;
        finds++;
        const prompt = g.map((s, n) => `Scene ${L[n]} — narration (${LANG_NAME}): "${s.text.slice(0, 400)}"\nIntended visual: ${s.visual}.${s.subject ? ` It names: ${s.subject.name} (${s.subject.type}).` : ''}${past(s) ? ` Era: ${s.era}.` : ''}`).join('\n\n');
        let j = null;
        try { j = (await ask({ task: 'find', system: FIND_SYSTEM, prompt: `Film: "${title}" — genre: ${GENRE}.\n\n${prompt}`, json: true, search: true, maxTokens: 4096, what: `търсене в мрежата ${g.map((s) => s.idx + 1).join(', ')}` })).json; }
        catch (e) { log(`  мрежа: ${e.message.slice(0, 100)}`); return; }
        await Promise.all(g.map(async (s, n) => {
            const urls = (Array.isArray(j?.[L[n]]) ? j[L[n]] : []).filter((x) => typeof x === 'string').slice(0, 4);
            const seen = new Set(s.cands.map((c) => c.id));
            const got = (await Promise.all(urls.map((u) => webPicture(u)))).filter((c) => c && c.thumb && !seen.has(c.id));
            s.web = { asked: urls.length, kept: got.length };
            s.cands.push(...[...new Map(got.map((c) => [c.id, c])).values()]);
        }));
    });
}

// The named thing's own pictures (sources.mjs entityMedia: Wikidata + the Commons files tied to it).
// A person's: only those where they are the ONE person — a test put "Andrew Carnegie" over a photo of
// three men; the file names said nothing of it. One request per person; no answer: the main image only.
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
const entities = new Map();     // subject name (lower case) → { label, years, names, items }
async function entityPictures() {
    const named = scenes.filter((s) => s.subject);
    if (!named.length) return;
    const t = Date.now();
    const subjects = [...new Map(named.map((s) => [s.subject.name.toLowerCase(), s.subject])).values()];
    const prep = async (sub) => {
        const e = await entityMedia(sub.name, sub.hint, log, sub.type);
        if (!e?.items.length) { entities.set(sub.name.toLowerCase(), e); return; }
        // the main picture (chosen by the editors) first; the files that only "depict" it ordered by CLIP
        const main = e.items.filter((c) => c.main);
        const rest = (await Promise.all(e.items.filter((c) => !c.main).map(async (c) => { const th = await thumbOf(c.thumb); return th && { ...c, thumbUrl: c.thumb, data: th.data }; }))).filter(Boolean);
        const ranked = rest.length ? (await rankByClip(`a photograph of ${e.label}, ${e.description}`, rest, log).catch(() => null)) || rest : [];
        let items = [...main, ...ranked.filter((c) => c.clip == null || c.clip >= CLIP_OK).map(({ data, thumbUrl, clip, ...c }) => c)];
        if (sub.type === 'person' && items.length) items = await onlyThem(items, e.label);
        // one picture once: another scan or crop of the same photograph (for a person, one sitting) is not another
        const mainSeen = await Promise.all(main.map(async (c) => { const th = c.thumb && await thumbOf(c.thumb); return th && { thumbUrl: c.thumb, data: th.data }; }));
        await rankByClip(e.label, mainSeen.filter(Boolean), log).catch(() => null);
        const same = sub.type === 'person' ? 0.92 : SAME_PHOTO;
        items = items.filter((c, k) => items.slice(0, k).every((o) => (imageSim(c.thumb, o.thumb) ?? 0) < same));
        entities.set(sub.name.toLowerCase(), { ...e, items });
    };
    await pool(subjects, 4, prep);
    // a thing with no free picture of its own: its maker's portrait (the author of the book)
    const viaMaker = new Map();
    await pool(subjects.filter((sub) => sub.type !== 'person' && !entities.get(sub.name.toLowerCase())?.items?.length && entities.get(sub.name.toLowerCase())?.makers?.length), 2, async (sub) => {
        const m = entities.get(sub.name.toLowerCase()).makers[0];
        const msub = { name: m.en, hint: '', type: 'person', label: m.labels[LANG] || m.en, role: '' };
        if (!entities.has(msub.name.toLowerCase())) await prep(msub);
        if (entities.get(msub.name.toLowerCase())?.items?.length) viaMaker.set(sub.name.toLowerCase(), msub);
    });
    for (const s of named) {
        const msub = viaMaker.get(s.subject.name.toLowerCase());
        if (msub) s.subject = named.find((x) => x.subject.name.toLowerCase() === msub.name.toLowerCase())?.subject || msub;
    }
    saveEntityStore();
    const none = [...new Set(named.filter((s) => !entities.get(s.subject.name.toLowerCase())?.items?.length).map((s) => s.subject.label || s.subject.name))];
    if (viaMaker.size) log(`Без своя снимка — авторът им: ${[...viaMaker.entries()].map(([k, m]) => `${k} → ${m.label}`).join(', ')}`);
    if (entityFallbacks.size) log(`Резервен източник (Wikidata не отговори): ${[...entityFallbacks].join(', ')}`);
    if (entityErrors.size) log(`ВНИМАНИЕ: Wikidata не отговори за ${[...entityErrors].join(', ')} — показани без своя снимка поради грешка`);
    log(`Точни снимки: ${subjects.length - none.length} от ${subjects.length} обекта (${Math.round((Date.now() - t) / 1000)} с)${none.length ? ` — без свободна снимка: ${none.join(', ')}` : ''}`);
}
// a person's name as the viewer should read it: the fullest form the narration uses, else Wikidata's
const fullName = (sub) => {
    const forms = scenes.filter((x) => x.subject?.name.toLowerCase() === sub.name.toLowerCase()).map((x) => x.subject.label || '').sort((a, b) => b.split(/\s+/).length - a.split(/\s+/).length || b.length - a.length);
    const wd = entities.get(sub.name.toLowerCase())?.names?.[LANG];
    return forms[0] && (forms[0].split(/\s+/).length > 1 || !wd) ? forms[0] : wd || forms[0] || '';
};

for (const v of historyData.videos || []) if (v.title !== title) for (const k of v.keys || []) pastKeys.add(k);
if (pastKeys.size) log(`История на кадрите: ${pastKeys.size} кадъра от ${(historyData.videos || []).length} предишни видеа`);
{
    const t = Date.now();
    await Promise.all([pool(scenes, 12, async (s) => { s.own = await ownCandidates(s); }), entityPictures()]);
    // each scene of the thing sees other pictures of it (the rotation): its own story returns, its pictures change
    const turn = new Map();
    scenes.forEach((s, i) => {
        const e = s.subject && entities.get(s.subject.name.toLowerCase());
        let exact = [];
        if (e?.items?.length) {
            const k = turn.get(e) || 0;
            turn.set(e, k + 1);
            const n = Math.min(3, e.items.length);
            exact = Array.from({ length: n }, (_, j) => e.items[(k * 2 + j) % e.items.length])
                .map((c) => ({ ...c, exact: true, person: s.subject.type === 'person' ? s.subject.name.toLowerCase() : null }));
        }
        // (the next scene's picture is no candidate where it would give the answer away)
        const near = [scenes[i - 1], closed(s) || scenes[i + 1]?.reveal ? null : scenes[i + 1]].map((x) => x?.own?.[0]).filter(Boolean);
        s.cands = [...new Map([...exact, ...s.own, ...near].map((c) => [c.id, c])).values()].slice(0, 10);
    });
    log(`Събиране: ${scenes.reduce((a, s) => a + s.cands.length, 0)} кандидата за ${scenes.length} сцени (${Math.round((Date.now() - t) / 1000)} с, ${el()})`);
}

// ---------- 3b. THE OWNER'S OWN PICTURES (--media: links and uploaded files, media.mjs) ----------
// Each is read (a frame of a clip), one request names the scenes it fits (up to three), and it joins
// them as a candidate: the Eye scores it there like any other, the assembly shows it once where it fits best.
const PLACE_SYSTEM = `You help a documentary editor place the film maker's OWN pictures, which they want in the film. You get the film's scenes (numbered: what the narrator says) and the pictures (numbered, a clip as one frame, with the maker's note when there is one — the note says where it belongs). A long clip comes as its pieces, each numbered on its own: each piece may fit a different scene. For each picture name the scenes where it carries the meaning best, best first, at most 3. Only when it fits no scene at all, give []. Return only JSON: {"1": [scene numbers], "2": […], …}`;
let mine = [];
if (opt.media) {
    const t = Date.now();
    const { readMediaFile, resolveMedia, expandMedia } = await import('./media.mjs');
    // (a list, a text with links or a .zip among them is opened first: its pictures become entries)
    const list = await expandMedia(readMediaFile(opt.media), keys, log);
    const got = new Array(list.length);
    await pool(list, 4, async (e, n) => { got[n] = await resolveMedia(e, n, keys, join(OUT, 'own')); });
    // (a long clip comes back as its pieces, each its own candidate — at most 60 in all, for one placement request)
    const all = got.flat();
    for (const c of all) if (c.error) log(`  свой кадър ${c.id.replace('mine-', '№')}: ${c.error} — ${String(c.page || '').slice(0, 90)}`);
    mine = all.filter((c) => !c.error).slice(0, 60);
    const cut = got.filter((x) => Array.isArray(x)).map((x) => x.length);
    if (cut.length) log(`  клипове на парчета: ${cut.length} (${cut.join(', ')} парчета)`);
    for (const c of mine) { thumbs.set(c.thumb, Promise.resolve(c.thumbData)); delete c.thumbData; }
    if (mine.length) {
        const parts = [{ text: `Film: "${title}".\nScenes:\n${scenes.map((s, i) => `${i + 1}. ${s.text.slice(0, 220).replace(/\s+/g, ' ')}`).join('\n')}\n\nPictures:` }];
        for (const [k, c] of mine.entries()) {
            const th = await thumbOf(c.thumb);
            parts.push({ text: `\n${k + 1} (${c.kind})${c.note ? ` — note: "${c.note}"` : ''}:` }, { inline_data: { mime_type: th.mime, data: th.data } });
        }
        let j = {};
        try { j = (await ask({ task: 'look', system: PLACE_SYSTEM, parts, json: true, maxTokens: 4096, what: `свои кадри (${mine.length})` })).json || {}; }
        catch (e) { log(`  свои кадри: ${e.message.slice(0, 100)}`); }
        let placed = 0;
        mine.forEach((c, k) => {
            const at = (Array.isArray(j[String(k + 1)]) ? j[String(k + 1)] : []).map((x) => Number(x) - 1).filter((i) => scenes[i]).slice(0, 3);
            c.scenes = at;
            if (at.length) placed++;
            // (first in the scene's list, beyond its ten: a copy each, the Eye scores it per scene)
            for (const i of at) scenes[i].cands.unshift({ ...c });
        });
        log(`Свои кадри: ${mine.length} (от ${list.length} в списъка), за ${placed} моделът намери сцени (${Math.round((Date.now() - t) / 1000)} с)`);
    }
}

// ---------- 4. THE EYE: the vision model scores every candidate for its line ----------
// It only scores; the assembly (assemble.mjs) chooses. A scene where nothing reaches the bar searches
// once more with the Eye's own terms, and those are scored too.
const OK = 6, KEY_OK = 7;
const LOOK_SYSTEM = `You score shots for a documentary. For each scene (A, B, C…) you see what the narrator says, what the editor wants to show, and numbered candidates (for a video clip: one frame from it). Score EVERY candidate 0–10 for how well it carries the MEANING of what is said at that moment — the idea the passage develops, its mood and what the picture symbolises to a viewer — not merely an object named in the sentence (when the narrator speaks of the body's hidden regulation, a kitchen scale is a keyword match, not the idea). A picture whose feeling contradicts the passage (cheerful stock smiles over a grave point) is a poor fit. Score 0 for: visible text, subtitles, logos, watermarks or overlays, collages, cartoons or cheap illustrations, labelled diagrams, title cards, anything that looks AI-generated, a picture from another domain than the film's genre (unless the narration is plainly about it), footage plainly from another time than the given era. A candidate marked EXACT is a verified picture of the real thing the scene names: it fits any line about that thing (7+) unless the line is plainly about something else. When the scene names a real PERSON, another person seen clearly enough to be taken for them (a face, a figure in the foreground) scores 0. A picture with nobody in it — the place, the documents, data, tools, the work or the time the line speaks of — or with people only as hands at work, small distant figures, seen from behind or out of focus, is scored by the meaning like any other: when no picture of the person themselves is there, such a picture is the right one. For such a scene's search terms ask for that ("hospital corridor", "data printouts"), never for a kind of person. When the line speaks of something the eye cannot see (cells, DNA, molecules, vessels, a process in the body), a clean scientific 3D render, micrograph or scan of it is not an illustration to reject: score it by meaning like a photograph. Scale: 8+ a viewer feels it says what the narrator says; 6–7 it carries the idea; 5 weak but fitting; 4 or less not used. When no candidate reaches 6, give "search": two new English search terms (1–3 words each, what a stock or archive library really holds) for an image that carries the meaning. Return only JSON with one entry per scene letter: {"A": {"scores": [<score of 1>, <score of 2>, …], "search": ["…", "…"]}, "B": {…}}`;
async function scoreGroup(items) {
    const L = 'ABCD';
    const parts = [{ text: `Film: "${title}" — genre: ${GENRE}.` }];
    items.forEach(({ scene, cands }, n) => {
        const era = past(scene) ? ` Era: ${scene.era}.` : '';
        const sub = scene.subject ? ` It names: ${scene.subject.name} (${scene.subject.type}).` : '';
        parts.push({ text: `\nScene ${L[n]} — narration (${LANG_NAME}): "${scene.text.slice(0, 500)}"\nIntended visual: ${scene.visual}.${era}${sub}${scene.hold ? ` MUST NOT SHOW YET (the narrator reveals it later; a candidate that shows or hints at it scores 0, unless the line itself speaks of that very thing): ${scene.hold}.` : ''}` });
        cands.forEach((c, k) => parts.push({ text: `${L[n]}${k + 1} (${c.kind}${c.exact ? ', EXACT' : ''}):` }, { inline_data: { mime_type: c.t.mime, data: c.t.data } }));
    });
    try {
        const j = (await ask({ task: 'look', system: LOOK_SYSTEM, parts, json: true, maxTokens: 2048, what: `око ${items.map((x) => x.scene.idx + 1).join(', ')}` })).json;
        return items.map((_, n) => j?.[L[n]] || null);
    } catch (e) { log(`  око: ${e.message}`); return items.map(() => null); }
}
// scenes' candidates without a score yet → scored (c.score); returns each scene's search terms
async function look(list) {
    const items = (await Promise.all(list.map(async (scene) => {
        const cands = (await Promise.all(scene.cands.filter((c) => c.score == null).map(async (c) => { const t = await thumbOf(c.thumb); return t ? { c, t } : null; }))).filter(Boolean);
        return cands.length ? { scene, cands: cands.map(({ c, t }) => ({ ...c, t })), orig: cands.map((x) => x.c) } : null;
    }))).filter(Boolean);
    const groups = [];
    for (let i = 0; i < items.length; i += 4) groups.push(items.slice(i, i + 4));
    const terms = new Map();
    await pool(groups, 6, async (g) => {
        const res = await scoreGroup(g);
        g.forEach((it, n) => {
            const sc = Array.isArray(res[n]?.scores) ? res[n].scores : [];
            it.orig.forEach((c, k) => { c.score = Number.isFinite(Number(sc[k])) ? Number(sc[k]) : 0; });
            terms.set(it.scene, (Array.isArray(res[n]?.search) ? res[n].search : []).map(cleanQuery).filter((q) => q.length > 1).slice(0, 2));
        });
    });
    for (const s of list) s.cands = s.cands.filter((c) => c.score != null);
    return terms;
}
// The voice is ready by now: what it shows is checked BEFORE the dear part (the Eye is two thirds of a film's price).
await voiceDone;
scenes.forEach(timeScene);
if (!SHORT) {
    const faults = [...voiceBad];
    const m = tooLong(total, maxMinutes && maxMinutes + 0.1);       // (the estimate already held it: this is the voice's own word)
    if (m) faults.push(m);
    if (opt.stage !== 'footage') faults.push(...(await import('./teaser.mjs')).voiceFaults(readFileSync(join(OUT, 'voice.wav')).subarray(44), RATE, sentences));
    if (faults.length) { faults.forEach((x) => console.error(`СПИРАМ преди картините: ${x}`)); writeCost(OUT); process.exit(1); }
}
// what the film's own diagrams cover needs no second or third search: the footage there is only a stand-in
const covered = new Set();
if (!SHORT && ownVisuals?.diagrams?.length) {
    const { timed } = await import('./diagrams.mjs');
    const list = sentences.map((x, i) => ({ text: x.text, start: x.start, end: sentEnd(i), pause: x.pause || 0, paraStart: !!x.paraStart }));
    for (const d of ownVisuals.diagrams) { const r = timed(d, list); if (!r.error) for (const s of scenes) if (s.start > r.start - 0.5 && s.end < r.end + 0.5) covered.add(s); }
}
const IDEA_SYSTEM = `You are a documentary's picture researcher. For each scene below no library had a fitting picture for the first idea. Give ANOTHER idea that carries the same meaning and that free stock libraries surely hold in many copies: an everyday, physical thing or action a viewer reads at once ("a hallway full of moving boxes", "an overflowing letterbox", "a tired woman at a kitchen table"). When the narrator tells a comparison (a house, a door, a guard), show THE COMPARISON, not the cell. Never a microscope view of a process, never an abstract, never a picture that gives away what the narrator says only later. Return only JSON: {"<scene number>": {"visual": "…", "queries": ["1–3 words", "…", "…"]}, …}`;
{
    const t = Date.now();
    const terms = await look(scenes);
    const best = (s) => Math.max(0, ...s.cands.map((c) => c.score));
    // (fewer than two fitting: one fitting picture is shown once, and a second slot or a pause then repeats
    // something like it — the critic's most common complaint)
    const fits = (s) => s.cands.filter((c) => c.score >= OK).length;
    const again = scenes.filter((s) => !covered.has(s) && (best(s) < (keyMoment(s) ? KEY_OK : OK) || fits(s) < (opens(s) ? 4 : 2)));
    await Promise.all([
        pool(again, 8, async (s) => {
            const more = await moreCandidates(s, terms.get(s) || [], new Set(s.cands.map((c) => c.id)));
            s.cands.push(...more);
        }),
        // the web too, key moments first (the requests a run allows may not reach every scene)
        webCandidates([...again].sort((a, b) => keyMoment(b) - keyMoment(a))),
    ]);
    if (again.length) await look(again);
    const web = again.filter((s) => s.web);
    if (web.length) log(`Мрежа: ${web.length} сцени, страници ${web.reduce((a, s) => a + s.web.asked, 0)}, със свободен лиценз ${web.reduce((a, s) => a + s.web.kept, 0)}, подходящи (≥ ${OK}) ${again.reduce((a, s) => a + s.cands.filter((c) => c.web && c.score >= OK).length, 0)}`);
    // Scenes still without a picture for each of their shots. (Until now the assembly gave them a neighbour's picture with
    // the score it had THERE: a caterpillar for a house full of boxes, a smoky city for a green drink — 18 shots of a film.)
    // First another idea for the scene, then the neighbours' pictures, both judged by the Eye for THIS line.
    const poor = () => scenes.filter((s) => !covered.has(s) && !s.tease && fits(s) < Math.max(1, Math.ceil((s.end - s.start) / 8)));
    const lost = poor();
    if (lost.length && !SHORT) {
        try {
            const j = (await ask({ task: 'scenes', system: IDEA_SYSTEM, prompt: `Film: "${title}" — genre: ${GENRE}.\n\n${lost.map((s) => `Scene ${s.idx + 1}: "${s.text.slice(0, 400)}"\nFirst idea, not found: ${s.visual}.${s.hold ? ` Must not show yet: ${s.hold}.` : ''}`).join('\n\n')}`, json: true, maxTokens: 8192, what: `друга идея за ${lost.length} сцени` })).json || {};
            await pool(lost, 8, async (s) => {
                const x = j[String(s.idx + 1)], qs = (Array.isArray(x?.queries) ? x.queries : []).map(cleanQuery).filter((q) => q.length > 1).slice(0, 3);
                if (!qs.length) return;
                s.visual = String(x.visual || s.visual).slice(0, 300);
                s.cands.push(...await moreCandidates({ ...s, queries: [] }, qs, new Set(s.cands.map((c) => c.id))));
            });
        } catch (e) { log(`  друга идея: ${e.message.slice(0, 120)}`); }
        const { borrowable } = await import('./assemble.mjs');
        for (const s of lost) s.cands.push(...borrowable(scenes.map((x) => ({ ...x, hold: closed(x), reveal: !!x.reveal })), s.idx).slice(0, 4).map((c) => ({ ...c, score: null })));
        await look(lost);
        log(`Втори шанс: ${lost.length} сцени без достатъчно кадри, след друга идея и кадрите на съседите остават ${poor().length}`);
    }
    const fit = scenes.filter((s) => best(s) >= OK).length;
    log(`Око: ${scenes.length} сцени — с подходящ кадър (≥ ${OK}) ${fit}, второ търсене ${again.length} (помогна на ${again.filter((s) => best(s) >= OK).length}), под собствени схеми ${covered.size}; ${Math.round((Date.now() - t) / 1000)} с`);
}

// ---------- 5. THE ASSEMBLY: the whole film at once, by the scores (assemble.mjs, no model) ----------
const { assemble } = await import('./assemble.mjs');
const forAssembly = scenes.map((s) => ({
    start: s.start, end: s.end, key: keyMoment(s), subject: s.subject || null, hold: closed(s), reveal: !!s.reveal,
    starts: sentences.slice(s.from + 1, s.to + 1).map((x) => x.start),
    cands: s.cands.map((c) => ({ ...c, past: pastKeys.has(assetKey(c)) })),
}));
// what the Eye scored, for a look at any choice (and the assembly, tried again on it)
writeFileSync(join(OUT, 'eye.json'), JSON.stringify(forAssembly.map((s, i) => ({ ...s, text: scenes[i].text, visual: scenes[i].visual,
    cands: s.cands.map((c) => ({ id: c.id, kind: c.kind, score: c.score, exact: !!c.exact, person: c.person || null, thumb: c.thumb, page: c.page, source: c.source, author: c.author || '', duration: c.duration || 0, past: c.past })) }))));
// (a Short cuts every ~3 s: short-script.mjs SHORT_RULES_CUT)
const built = assemble(forAssembly, { sim: (a, b) => imageSim(a.thumb, b.thumb), ...(SHORT ? { rules: SHORT_RULES_CUT } : {}) });
if (!built.shots.length) throw new Error('Не намерих нито един кадър — проверете ключовете и мрежата.');
const shots = built.shots.map((p) => {
    const s = scenes[p.scene];
    const at = sentences.find((x) => Math.abs(x.start - p.start) < 0.05);
    return { ...s, start: p.start, end: p.end, assets: [p.asset, ...p.alts].map((a) => ({ ...a, ok: true })), weak: p.weak, paraStart: !!at?.paraStart, label: null };
});
// a person's name on screen the first time their own picture is shown (never over anything else)
{
    const named = new Set();
    for (const sh of shots) {
        const a = sh.assets[0];
        if (!a.exact || !a.person || named.has(a.person) || !sh.subject) continue;
        named.add(a.person);
        const e = entities.get(a.person);
        const years = /–/.test(e?.years || '') ? e.years : '';
        const name = fullName(sh.subject);
        if (name) sh.label = { name, role: [sh.subject.role, years].filter(Boolean).join(' · ') };
    }
}
{
    const photos = shots.filter((sh) => sh.assets[0].kind === 'photo').length;
    log(`Подреждане: ${shots.length} кадъра (${shots.length - photos} клипа, ${photos} снимки, ${Math.round((photos / shots.length) * 100)} %), точни ${shots.filter((sh) => sh.assets[0].exact).length}, със скромна оценка 5: ${built.log.weak}, от съседна сцена: ${built.log.borrowed || 0}, слети празни места: ${built.log.merged}${mine.length ? `, свои кадри: ${built.log.mine} от ${mine.length}${built.log.mineLeft.length ? ` (без място: ${built.log.mineLeft.map((id) => `№${id.replace('mine-', '')} — най-добра оценка ${Math.max(0, ...scenes.flatMap((x) => x.cands.filter((c) => c.id === id).map((c) => c.score ?? 0)))}`).join(', ')})` : ''}` : ''}`);
}

// ---------- 5a. THE TEASER, cut to the voice's own silences (teaser.mjs) ----------
{
    const last = SHORT ? -1 : teaserLast(sentences, FOOTAGE_ONLY ? TEASE + 6 : TEASE);
    let pauses = [];
    if (last >= 0 && !FOOTAGE_ONLY) {
        const { hushes } = await import('./teaser.mjs');
        const b = readFileSync(join(OUT, 'voice.wav')).subarray(44, 44 + 2 * Math.round(RATE * (sentences[last + 1].start + 1)));
        pauses = hushes(new Int16Array(b.buffer.slice(b.byteOffset, b.byteOffset + (b.byteLength & ~1))), RATE);
    }
    const n = cutTeaser(shots, sentences, last, { pauses, own: ownVisuals?.teaser || [],
        cands: (i) => (scenes.find((s) => i >= s.from && i <= s.to)?.cands || []).filter((c) => c.score >= OK && c.kind !== 'card').sort((a, b) => b.score - a.score) });
    if (n) log(`Тийзър: ${n} кадъра за ${sentences[last + 1].start.toFixed(1)} с, удари: ${shots.filter((s) => s.strike != null).map((s) => (s.start + s.strike).toFixed(1)).join(', ') || '—'}`);
}

// ---------- 5b. THE FILM'S OWN DIAGRAMS and the names of its sources (diagrams.mjs) ----------
// Where no camera could show it: the film draws it. The footage found for that time stays as the stand-in.
if (!SHORT && opt.visuals !== 'off') {
    const D = await import('./diagrams.mjs');
    const list = sentences.map((x, i) => ({ text: x.text, start: x.start, end: sentEnd(i), pause: x.pause || 0, paraStart: !!x.paraStart }));
    const own = ownVisuals || await D.planVisuals({ sentences: list, title, sources, ask, log });
    await D.locate(own.diagrams || [], { log });
    const ready = [];
    for (const d of own.diagrams || []) {
        const r = D.timed(d, list);
        if (r.error) log(`  схема (${d.kind}, „${String(d.from).slice(0, 40)}“): отпада — ${r.error}`); else ready.push(r);
    }
    const n = D.placeDiagrams(shots, ready, list);
    for (const x of ready) if (!x.placed) log(`  схема (${x.spec.kind}): отпада — ${x.error || 'няма място'}`);
    const p = D.placeProofs(shots, D.proofsAt(own.proofs, sources, list));
    log(`Собствени схеми: ${n} от ${(own.diagrams || []).length} (${ready.filter((x) => x.placed).map((x) => x.spec.kind).join(', ') || '—'}); източници на екрана: ${p}`);
}

// The pauses for thought: a cut exactly where the voice comes back (render.mjs beatFilter). A pause
// freezes only a picture worthy of it — the exact thing, or one scored ≥ KEY_OK for its line;
// otherwise the voice's silence passes over the moving picture.
{
    let weak = 0;
    sentences.forEach((x, i) => {
        if (!x.pause || i + 1 >= sentences.length) return;
        const stop = sentences[i + 1].start - x.pause - 0.1;
        const a = shots.find((sh) => sh.start <= stop + 0.05 && sh.end > stop)?.assets[0];
        // (the pause that ends a teaser stays: the whole opening is built on it — sound.mjs TEASE)
        if (a && !a.exact && (a.score ?? 0) < KEY_OK && !(x.pauseStyle === 'accent' && stop <= 30)) { x.skipped = x.pause; x.pause = 0; weak++; }
    });
    if (weak) log(`Паузи без застиване: ${weak} (кадърът под ключовата мисъл не е достатъчно силен)`);
    const n = placeBeats(shots, sentences);
    if (n) log(`Паузи в картината: ${n} (${sentences.filter((x) => x.pause).map((x) => (x.pauseStyle === 'accent' ? 'акцент' : 'размисъл')).join(', ')})`);
}
// the safety net after the pauses' splits: no picture twice, the history's share (edit.mjs)
{
    const r = noRepeat(shots, { pastKeys, share: PAST_SHARE });
    if (r.moved || r.left) log(`Без повторения: сменени ${r.moved} кадъра${r.left ? `, ${r.left} без друг избор` : ''}`);
    if (pastKeys.size) log(`От предишни видеа: ${r.fromPast} от ${r.stock} стокови кадъра (${Math.round((r.fromPast / Math.max(1, r.stock)) * 100)} %, таван ${Math.round(PAST_SHARE * 100)} %)`);
}
// ---------- THE CRITIC: the whole film, shot by shot in its order, judged as a viewer sees it ----------
// The Eye judged each picture for its own line; the critic sees them one after another with the story:
// a picture that repeats the one before, breaks the mood, or says nothing at a strong moment. Its
// scores are the film's quality (plan.quality); its weak shots are then mended (mend, below) and what
// is left is reported by check-plan.mjs — never a stop.
const CRITIC = `You are the critic of a documentary before it is released. You see its shots in order, each with the line the narrator says over it. Score every shot 0–10 for how well the picture serves the film AT THAT MOMENT: it shows the meaning of the line (not a keyword in it), it fits the story's mood, it is not a near repeat of the shot before, and a strong moment (marked KEY: the opening, a line before a pause, a big answer, the end) has a strong, telling image. 8+ a viewer feels it is exactly right; 6–7 good; 5 weak but acceptable; 4 or less a viewer would find it random, wrong or repetitive. A picture that gives away what the narrator says only in a LATER shot (the answer to a question still open, the twist, the thing that breaks the myth) scores at most 3, however good it is; a picture that makes the thing the line warns of look harmless, or the better choice look worse, at most 4; where a shot is marked HOLD, that is what it must not show. Be strict and honest — the film is not released below the bar. Return only JSON: {"scores": [{"n": <shot number>, "score": <0-10>, "why": "<short, only when ≤ 5>", "search": ["<only when ≤ 4: two search terms of 1–3 words, everyday things a free stock library surely holds, for a picture that would be right here>"]}]}`;
async function critic() {
    const t = Date.now();
    const list = shots.map((sh, n) => ({ sh, n: n + 1 })).filter(({ sh }) => sh.assets[0]?.thumb);
    const groups = [];
    for (let i = 0; i < list.length; i += 24) groups.push(list.slice(i, i + 24));
    const lineOf = (sh) => sentences.filter((x) => x.start < sh.end - 0.05 && sentEnd(sentences.indexOf(x)) > sh.start + 0.05).map((x) => x.text).join(' ').slice(0, 260);
    const keyShot = (sh) => sh.start < 12 || sh.end > total - 10 || !!sh.beat || !!sh.big;
    await pool(groups, 3, async (g) => {
        const parts = [{ text: `Film: "${title}" (${LANG_NAME}, ${GENRE}). Shots ${g[0].n}–${g[g.length - 1].n} of ${shots.length}.` }];
        for (const { sh, n } of g) {
            const th = await thumbOf(sh.assets[0].thumb);
            if (!th) continue;
            parts.push({ text: `\n${n}${keyShot(sh) ? ' (KEY)' : ''} — ${(sh.end - sh.start).toFixed(0)} s, ${sh.assets[0].kind}${sh.hold ? `, HOLD: ${sh.hold}` : ''}: "${lineOf(sh)}"` }, { inline_data: { mime_type: th.mime, data: th.data } });
        }
        try {
            const j = (await ask({ task: 'look', system: CRITIC, parts, json: true, maxTokens: 4096, what: `критик ${g[0].n}–${g[g.length - 1].n}` })).json;
            for (const x of Array.isArray(j?.scores) ? j.scores : []) {
                const sh = shots[Number(x.n) - 1];
                if (sh && Number.isFinite(Number(x.score))) { sh.critic = Number(x.score); sh.criticWhy = String(x.why || '').slice(0, 160); sh.wanted = (Array.isArray(x.search) ? x.search : []).map(cleanQuery).filter((q) => q.length > 1).slice(0, 2); }
            }
        } catch (e) { log(`  критик: ${e.message}`); }
    });
    const sc = shots.map((sh) => sh.critic).filter((x) => Number.isFinite(x));
    const avg = sc.length ? sc.reduce((a, b) => a + b, 0) / sc.length : null;
    const low = sc.filter((x) => x <= 4).length;
    quality = { avg: avg == null ? null : Math.round(avg * 10) / 10, low, judged: sc.length, shots: shots.length };
    log(`Критик: средно ${quality.avg ?? '—'} от 10, слаби (≤ 4) ${low} от ${sc.length} (${Math.round((Date.now() - t) / 1000)} с)`);
    for (const sh of shots) if (sh.critic <= 4) log(`  слаб ${Math.floor(sh.start / 60)}:${String(Math.floor(sh.start % 60)).padStart(2, '0')} (${sh.critic}): ${sh.criticWhy}`);
}
// The critic's weak shots (≤ 4) are mended, not just counted: each has up to two stand-ins the Eye
// approved for the same scene (assemble.mjs); the critic scores them in one more request, and a
// stand-in that scores higher takes the shot's place.
async function mend() {
    const usedNow = new Set(shots.map((sh) => sh.assets[0]).map(assetKey).filter(Boolean));
    const lineOf = (sh) => sentences.filter((x) => x.start < sh.end - 0.05 && sentEnd(sentences.indexOf(x)) > sh.start + 0.05).map((x) => x.text).join(' ').slice(0, 260);
    const tries = [];
    for (const sh of shots) {
        if (!(sh.critic <= 4) || sh.assets[0].exact || sh.label) continue;
        sh.assets.slice(1).filter((a) => a.thumb && a.kind !== 'card' && !usedNow.has(assetKey(a))).slice(0, 2)
            .forEach((a) => tries.push({ sh, a }));
    }
    // a weak shot with no stand-in (14 of 19 in one film, and so they stayed): looked for by the critic's own words, and
    // whatever is found is scored by the critic in the same request as the stand-ins
    const bare = shots.filter((sh) => sh.critic <= 4 && !sh.assets[0].exact && sh.assets[0].kind !== 'diagram' && !sh.tease && !sh.label && sh.wanted?.length && !tries.some((x) => x.sh === sh)).slice(0, 20);
    await pool(bare, 6, async (sh) => {
        const near = shots.slice(Math.max(0, shots.indexOf(sh) - 3), shots.indexOf(sh) + 4).filter((x) => x !== sh).map((x) => x.assets[0].thumb);
        const got = await moreCandidates({ ...sh, visual: sh.wanted[0], queries: [] }, sh.wanted, new Set(shots.flatMap((x) => x.assets.map((a) => a.id)))).catch(() => []);
        got.filter((c) => !usedNow.has(assetKey(c)) && !pastKeys.has(assetKey(c)) && !near.some((n) => (imageSim(c.thumb, n) ?? 0) > 0.78)
            && !(c.kind === 'video' && c.duration && c.duration < (sh.end - sh.start) / 1.6 + 1)).slice(0, 3)
            .forEach((c) => tries.push({ sh, a: { ...c, ok: true, found: true } }));
    });
    if (!tries.length) return 0;
    const t = Date.now();
    const parts = [{ text: `Film: "${title}" (${LANG_NAME}, ${GENRE}). These are candidate pictures for single shots of the film; each is numbered and shown with the line the narrator says over it. Score each candidate exactly as you would that shot.` }];
    const shown = [];
    for (const x of tries) {
        const th = await thumbOf(x.a.thumb);
        if (!th) continue;
        shown.push(x);
        parts.push({ text: `\n${shown.length} — ${(x.sh.end - x.sh.start).toFixed(0)} s, ${x.a.kind}: "${lineOf(x.sh)}"` }, { inline_data: { mime_type: th.mime, data: th.data } });
    }
    if (!shown.length) return 0;
    let j = null;
    try { j = (await ask({ task: 'look', system: CRITIC, parts, json: true, maxTokens: 2048, what: `критик: заместници (${shown.length})` })).json; }
    catch (e) { log(`  критик (заместници): ${e.message}`); return 0; }
    for (const s of Array.isArray(j?.scores) ? j.scores : []) { const x = shown[Number(s.n) - 1]; if (x && Number.isFinite(Number(s.score))) x.score = Number(s.score); }
    let n = 0;
    for (const sh of new Set(shown.map((x) => x.sh))) {
        const best = shown.filter((x) => x.sh === sh && x.score > sh.critic && (!x.a.found || x.score >= 5) && !usedNow.has(assetKey(x.a))).sort((a, b) => b.score - a.score)[0];
        if (!best) continue;
        const was = sh.critic;
        usedNow.delete(assetKey(sh.assets[0])); usedNow.add(assetKey(best.a));
        if (best.a.found) best.a.score = best.score;
        sh.assets = [best.a, ...sh.assets.filter((a) => a !== best.a)];
        sh.critic = best.score; sh.criticWhy = '';
        log(`  сменен ${Math.floor(sh.start / 60)}:${String(Math.floor(sh.start % 60)).padStart(2, '0')}: ${was} → ${best.score}`);
        n++;
    }
    const sc = shots.map((sh) => sh.critic).filter((x) => Number.isFinite(x));
    const avg = sc.length ? sc.reduce((a, b) => a + b, 0) / sc.length : null;
    quality = { ...quality, avg: avg == null ? null : Math.round(avg * 10) / 10, low: sc.filter((x) => x <= 4).length, mended: n };
    log(`Критик: сменени ${n} от ${new Set(shown.map((x) => x.sh)).size} слаби кадъра → средно ${quality.avg ?? '—'}, слаби ${quality.low} (${Math.round((Date.now() - t) / 1000)} с)`);
    return n;
}
let quality = null;
await critic();
await mend();

// this film's stock pictures join the history (not for a footage check: nothing is published)
if (HISTORY_FILE && opt.stage !== 'footage') {
    const keys = [...new Set(shots.flatMap((sh) => sh.assets.slice(0, 1)).filter((a) => !a.exact && a.kind !== 'diagram').map(assetKey).filter(Boolean))];
    const videos = [...(historyData.videos || []).filter((v) => v.title !== title), {     // a re-planned film replaces its own entry
         date: new Date().toISOString().slice(0, 10), title, keys }].slice(-40);
    try { mkdirSync(resolve(HISTORY_FILE, '..'), { recursive: true }); writeFileSync(HISTORY_FILE, JSON.stringify({ videos })); log(`История на кадрите: ${keys.length} кадъра записани (${videos.length} видеа)`); } catch (e) { log(`История на кадрите: ${e.message}`); }
}

// the timeline in frames (no drift between shots and voice); the last shot runs on TAIL seconds past
// the last word and fades to black (the film used to stop 0.3 s after it: an abrupt end)
const fr = (t) => Math.round(t * FPS);
shots.forEach((s, i) => { s.frames = Math.max(2, (i === shots.length - 1 ? fr(total + END) : fr(shots[i + 1].start)) - fr(i === 0 ? 0 : s.start)); });
if (shots.length && !shots[shots.length - 1].beat) shots[shots.length - 1].endFade = Math.min(END - 0.2, shots[shots.length - 1].frames / FPS);
// a short dip through black where a new paragraph begins
shots.forEach((s, i) => { s.dipIn = i > 0 && s.paraStart && !s.lead && !shots[i - 1].beat; if (i > 0 && s.dipIn) shots[i - 1].dipOut = true; });
// a shot as the plan (and the rule check, check-plan.mjs) has it
const planShot = (s, keep) => ({ start: s.start, end: s.end, frames: s.frames, dipIn: !!s.dipIn, dipOut: !!s.dipOut, visual: s.visual, label: s.label || null, ...(s.main ? { main: true } : {}), ...(s.proof ? { proof: s.proof } : {}),
    ...(Number.isFinite(s.critic) ? { critic: s.critic } : {}),
    ...(s.endFade ? { endFade: Math.round(s.endFade * 100) / 100 } : {}),
    ...(s.reveal ? { reveal: true } : {}), ...(s.tease ? { tease: true } : {}), ...(s.strike != null ? { strike: Math.round(s.strike * 100) / 100 } : {}),
    ...(s.beat ? { beat: { style: s.beat.style, at: Math.round((s.beat.stop - s.start) * 100) / 100, text: s.tease ? '' : s.beat.text } } : {}), ...(s.lead ? { lead: Math.round(s.lead * 100) / 100 } : {}),
    assets: s.assets.filter((a) => a.url || a.resolve || a.kind === 'card').map(keep) });
// the film's own clips where an idea closes (visuals "air": the last words before it, and the clip that plays on after them; with
// opens: true it is the next picture, which comes a little before its voice; mine: chosen by a person, so the render does not
// throw it out for looking like a logo — a face in close-up was, and the film's second pillar ended on a glass of milk)
for (const { after, ...c } of ownVisuals?.air || []) {
    const s = sentences.find((x) => x.breath && x.text.toLowerCase().includes(String(after).toLowerCase()));
    if (s) (s.clips ||= []).push({ kind: 'video', duration: 0, score: 9, ok: true, mine: true, ...c }); else log(`Въздух: думите „${after}“ не стоят в края на идея`);
}
const planSentences = () => sentences.map((s, i) => ({ text: s.text, start: s.start, end: sentEnd(i), para: !!s.paraStart, pause: s.pause || 0, ...(s.breath ? { breath: s.breath, ...(s.clips ? { clips: s.clips } : {}) } : {}) }));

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
        const tag = `${Math.floor(sh.start / 60)}:${String(Math.floor(sh.start % 60)).padStart(2, '0')}${sh.label ? ` ${sh.label.name}` : ''}${a?.exact ? ' ✓' : ''}${a?.kind === 'card' ? ' [карта]' : a?.kind === 'diagram' ? ` [схема ${a.diagram.kind}]` : ''}`;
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

// the Unsplash photos the film shows are reported to Unsplash (their API guidelines)
// (and Coverr's clips, likewise)
{
    const { trackUnsplash, trackCoverr } = await import('./sources.mjs');
    const shown = shots.map((sh) => sh.assets[0]).filter((a) => a?.track);
    await pool(shown, 4, (a) => (a.source === 'Coverr' ? trackCoverr(a, keys.coverr) : trackUnsplash(a, keys.unsplash)));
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
const pack = await makePackage({ sentences: sentences.map((s, i) => ({ text: s.text, start: s.start, end: sentEnd(i) })), total, title, turns, lang: LANG, generate, parseJson, apiKey: KEY, log });
// the film and its Shorts in every language YouTube dubs into (titles, hook, chapters): reach
if (pack) {
    const { localize, LOCALES } = await import('./locales.mjs');
    const codes = [...LOCALES, ...(LANG === 'en' ? [] : ['en'])].filter((c) => c !== LANG && c.split('-')[0] !== LANG);
    pack.i18n = await localize({
        title: pack.titles?.[0]?.main || title, hook: pack.hook?.main || '', hashtags: pack.hashtags?.main || '',
        chapters: (pack.chapters || []).map((c) => c.main),
        shorts: (pack.shorts || []).map((x) => ({ title: x.title?.main || x.hook?.main || '', line: x.line?.main || '' })),
    }, { generate, parseJson, apiKey: KEY, log, codes });
}
// (thumb: the picture the Eye approved — the render takes the part of a clip that looks like it)
const keep = (a) => ({ kind: a.kind, url: a.url, ...(a.diagram ? { diagram: a.diagram } : {}), ...(a.kind === 'video' && /^https?:/.test(a.thumb || '') ? { thumb: a.thumb } : {}), duration: a.duration || 0, source: a.source, page: a.page, author: a.author, license: a.license, score: a.score, why: a.why, ok: !!a.ok, exact: !!a.exact, ...(a.mine ? { mine: true } : {}), ...(a.from != null ? { from: a.from } : {}), ...(a.label ? { label: a.label } : {}) });
const plan = {
    category: CATEGORY, lang: LANG, source, ...(SHORT ? { format: 'short' } : {}), voice: gemini.voice, style: gemini.style, sources, package: pack,
    sentences: planSentences(), turns,
    res: 1080, crf: 22, quality,
    title, total, intro: `${intro.slice(0, 400)}${intro.length > 400 ? '…' : ''}`, burnSubtitles: !!opt['burn-subtitles'],
    shots: shots.map((s) => planShot(s, keep)).map((s) => ({ ...s, assets: s.assets.filter((a) => a.url) })),
};
writeFileSync(join(OUT, 'plan.json'), JSON.stringify(plan));
// room to think: the silence by the weight of each break, over a picture that plays on (breathe.mjs; --air off: without)
if (!SHORT && opt.air !== 'off') (await import('./breathe.mjs')).breathe(OUT, { log });
// the channel's intro after the teaser (intro.mjs): everything after it moves with it (--intro off: without)
if (!SHORT && opt.intro !== 'off') (await import('./intro.mjs')).introduce(OUT, { log });
writeFileSync(join(OUT, 'scenes.json'), JSON.stringify(shots.map((s) => ({ start: s.start, end: s.end, text: s.text, visual: s.visual, queries: s.queries, field: s.field, era: s.era, subject: s.subject || null, label: s.label || null, assets: s.assets.map(keep) })), null, 2));
const clipsN = shots.filter((s) => s.assets[0]?.kind === 'video').length;
log(`План: ${shots.length} кадъра (${clipsN} клипа, ${shots.length - clipsN} снимки), ${(total / 60).toFixed(1)} мин (${el()})`);
if (turns.length) {
    const r = rhythm(turns, sentences, total), mm = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
    log(`Промени в представата на зрителя: ${r.count} (${r.perMin} на минута), големи ${r.big}${r.gaps.length ? `; празно над 90 с: ${r.gaps.map((g) => `${mm(g.from)}–${mm(g.to)}`).join(', ')}` : ''}`);
}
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
