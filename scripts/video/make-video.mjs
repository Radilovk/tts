#!/usr/bin/env node
// Text → narrated documentary video with pictures and footage that fit each sentence.
//
//   node scripts/video/make-video.mjs текст.txt                 → out/<заглавие>/video.mp4 (+ captions.srt, description.txt)
//   node scripts/video/make-video.mjs --topic "Защо мозъкът предсказва"   (Gemini пише по сценария)
//   --max-chars 4000   прототип: само началото (~3–5 мин)        --voice Enceladus --style clear
//   --burn-subtitles   субтитри в картината
//   --upload           качва MP4 и дава линк (worker /files)
//
// Keys (environment / GitHub secrets): GEMINI_API_KEY (voice, scenes, choosing the shots);
// PIXABAY_API_KEY and PEXELS_API_KEY are optional — without them Wikimedia Commons and NASA
// (footage and photos) and Openverse (photos) are searched, no key. ffmpeg/ffprobe must be installed.
// No generated (AI) pictures, ever: every shot is real footage or a real photograph.
//
// How a scene gets its picture (the difference from keyword compilations):
//   1. the narration is made first; every sentence's start is found in the audio (js/align.js);
//   2. Gemini (scenes) reads the whole text and cuts it into scenes of ~5–10 s; for each it
//      says what should be SEEN — in MOTION, abstract ideas turned into concrete filmable
//      actions — and gives English search terms (stock libraries are tagged in English);
//   3. footage is searched first in every source; Gemini (look) LOOKS at the frames next to the
//      sentence and picks the one that fits, or none; nothing is used twice. A photo is searched
//      only when no clip fits (or the subject has no motion: a historical portrait, a painting);
//   4. when nothing fits at all, the previous shot stays a little longer;
//   5. footage: the best part — from the middle, never the first frames, never looped (a clip a
//      bit short is slowed down instead); photos move slowly (Ken Burns); shots cross-fade and the
//      cut falls exactly where the narrator starts the sentence.

import { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, resolve, dirname, basename, extname } from 'node:path';

globalThis.window ??= globalThis;
if (!globalThis.localStorage) {
    const m = new Map();
    globalThis.localStorage = { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}
const { prepareLongText, planBlocks, narrateBlocks, geminiMaxBytes, RATE } = await import('../../js/narrate.js');
const { pcmToWav, GEMINI_DEFAULT_MODEL, GEMINI_DEFAULT_VOICE } = await import('../../js/engines.js');
const { splitSentences } = await import('../../js/text.js');
const { findPauses, alignSentences } = await import('../../js/align.js');
const { setWriterLog, writeNarration, editForVoice } = await import('../../js/writer.js');
const { SCENARIO } = await import('../../js/scenario.js');
const { searchAll } = await import('./sources.mjs');
const { ask, setLlmLog, llmStats } = await import('./llm.mjs');
const { rankByClip, looksLikeJunk } = await import('./clip.mjs');

// ---------- options ----------
const argv = process.argv.slice(2);
const opt = { _: [] };
for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { opt._.push(a); continue; }
    const k = a.slice(2);
    if (['no-ai-images', 'burn-subtitles', 'upload', 'no-review', 'keep'].includes(k)) opt[k] = true;
    else opt[k] = argv[++i];
}
const KEY = process.env.GEMINI_API_KEY || '';
const keys = { pixabay: process.env.PIXABAY_API_KEY || '', pexels: process.env.PEXELS_API_KEY || '' };
if (!KEY) { console.error('Липсва GEMINI_API_KEY.'); process.exit(2); }
if (!opt._[0] && !opt.topic) { console.error('Дайте файл с текст или --topic "…".'); process.exit(1); }
const ff = (args) => {
    const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: ['ignore', 'inherit', 'inherit'] });
    if (r.status !== 0) throw new Error(`ffmpeg: ${args.slice(-1)[0]}`);
};
// Async ffmpeg (several run at once across CPU cores)
import { spawn as _spawn } from 'node:child_process';
const ffA = (args) => new Promise((res, rej) => {
    const p = _spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: ['ignore', 'inherit', 'inherit'] });
    p.on('error', rej);
    p.on('close', (code) => code === 0 ? res() : rej(new Error(`ffmpeg: ${args.slice(-1)[0]}`)));
});
const cpu = Math.max(2, Math.min(6, (await import('node:os')).cpus().length));
// Run jobs (functions returning promises) with limited concurrency
async function pool(items, n, fn) {
    let i = 0;
    await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; await fn(items[k], k); } }));
}
const log = (m) => console.log(m);
setWriterLog((m) => console.log(`  · ${m}`));
setLlmLog((m) => console.log(m));
const slug = (t) => String(t).replace(/[\\/:*?"<>|\n\r]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'видео';
const T = 0.5;            // cross-fade, seconds
const MAX_SHOT = 10;      // the longest one shot stays on screen (a longer scene gets several), seconds
const FPS = 25;

// ---------- 1. the text ----------
let text = opt._[0] ? readFileSync(resolve(opt._[0]), 'utf8') : '';
let title = opt.title || (opt._[0] ? basename(opt._[0], extname(opt._[0])) : '');
if (opt.topic) {
    log(`Пиша по сценария: ${opt.topic}`);
    // A prototype (--max-chars) needs only that much text written
    const w = await writeNarration({ apiKey: KEY, mode: 'topic', input: opt.topic, scenario: SCENARIO, minChars: Number(opt['max-chars']) || 25000, onProgress: (f, l) => l && process.stdout.write(`\r  ${l.slice(0, 90).padEnd(90)}`) });
    process.stdout.write('\n');
    text = w.text;
    title ||= w.title;
}
if (!opt['no-review']) {
    log('Редакция за глас…');
    // Mechanical work on the whole text: the free Gemini key first, the paid one if its quota is spent
    const keysForEdit = [process.env.GEMINI_FREE_KEY, KEY].filter(Boolean);
    for (const [k, apiKey] of keysForEdit.entries()) {
        try { text = (await editForVoice({ apiKey, text })).text; log(`  редакция: ${k === 0 && keysForEdit.length > 1 ? 'безплатен ключ' : 'платен ключ'}`); break; }
        catch (e) { log(`  редакцията не успя (${e.message})${k < keysForEdit.length - 1 ? ' — опитвам с платения ключ' : ' — продължавам с текста както е'}`); }
    }
}
let paras = prepareLongText(text);
const maxChars = Number(opt['max-chars']) || 0;
if (maxChars) {
    const keep = [];
    let n = 0;
    for (const p of paras) { if (n && n + p.length > maxChars) break; keep.push(p); n += p.length; }
    paras = keep;
}
title ||= paras[0].slice(0, 60);
const OUT = resolve(opt.out || join('out', slug(title)));
const WORK = join(OUT, 'work');
mkdirSync(WORK, { recursive: true });
log(`„${title}“: ${paras.length} абзаца, ${paras.reduce((a, p) => a + p.length, 0)} знака → ${OUT}`);

// ---------- 2. the narration, and when every sentence starts ----------
const gemini = { model: opt.model || GEMINI_DEFAULT_MODEL, voice: opt.voice || GEMINI_DEFAULT_VOICE, style: opt.style || 'clear', customStyle: '', lang: 'bg' };
const blocks = planBlocks(paras, { maxBytes: geminiMaxBytes(6000), keepParagraphs: true });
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
// Each block is narrated independently (several at once); the sentence times inside a block
// come from its own audio, then the blocks are stitched in order.
const parts = new Array(blocks.length);
let voiceDone = 0;
await pool(blocks, 3, async (block, b) => {
    const res = await narrateBlocks([block], {
        engine: 'gemini', voice: gemini.voice, voiceKey: Object.values(gemini).join('|'), gemini, apiKey: KEY,
        freeKey: process.env.GEMINI_FREE_KEY || '', cache, concurrency: 1, onIssue: (m) => log(`\n  ⚠ ${m}`),
    });
    const ss = block.split('\n').flatMap((p) => splitSentences(p, 'bg', 450)).filter((s) => /\p{L}/u.test(s));
    const step = Math.round(RATE / 8000);
    const f = new Float32Array(Math.floor(res.pcm.length / step));
    for (let i = 0; i < f.length; i++) f[i] = res.pcm[i * step] / 32768;
    const marks = alignSentences(ss.map((s) => s.length), findPauses(f));
    parts[b] = { pcm: res.pcm, marks: ss.map((s, i) => ({ text: s, local: marks[i] ?? 0 })) };
    process.stdout.write(`\rГлас: ${++voiceDone} от ${blocks.length} части   `);
});
const sentences = [];
const audio = [];
let offset = 0;
for (const part of parts) {
    for (const m of part.marks) sentences.push({ text: m.text, start: offset + m.local });
    audio.push(part.pcm);
    offset += part.pcm.length / RATE;
}
const total = offset;
const pcm = new Int16Array(audio.reduce((a, p) => a + p.length, 0));
{ let o = 0; for (const p of audio) { pcm.set(p, o); o += p.length; } }
writeFileSync(join(WORK, 'voice.wav'), Buffer.from(await pcmToWav(pcm, RATE).arrayBuffer()));
sentences[0].start = 0;
process.stdout.write('\n');
log(`Глас: ${(total / 60).toFixed(1)} мин, ${sentences.length} изречения`);

// ---------- 3. scenes: what each one shows ----------
const sentEnd = (i) => (i + 1 < sentences.length ? sentences[i + 1].start : total);
const SCENE_SYSTEM = `You are a documentary film editor and footage researcher. You cut a narrated Bulgarian documentary (social sciences, history, biology, medicine, philosophy, psychology, mathematics, physics) into shots and decide what each shot shows, so that the picture always matches the MEANING of what the narrator is saying at that moment. The film is made of real VIDEO CLIPS from stock and archive libraries; still photos are the exception.
Rules:
- Every sentence belongs to exactly one scene; scenes are consecutive and cover all sentences given.
- A scene lasts about 5–10 seconds (use the durations); one long sentence may be one scene; never more than ~12 s.
- "visual": ONE shot — what is SEEN MOVING, concrete and filmable (subject, action, setting). Never two shots ("X, then Y"), never text on screen (title cards, charts, journal pages, diagrams with labels). Turn abstract ideas into concrete actions a footage library has ("the brain predicts" → "neurons firing"; "memory fades" → "footprints washed away by a wave"; "society changes" → "crowd crossing a city street"). Real named things (a scientist, an event, a place, an instrument, an organ) are shown as themselves.
- "queries": 3 English search terms for FOOTAGE that surely EXISTS in free libraries — think what a stock or archive library actually holds, not what the text names. A named person, a specific surgical technique, a statistic or a theory has no footage: show the everyday reality around it (for "Gillies rebuilt soldiers' faces" → "vintage hospital ward", "surgeon operating", "ww1 wounded soldiers"). Each term: subject + action, 1–3 words, as a video library tags them ("neurons firing", "cells dividing", "heart beating", "pendulum swinging", "soldiers marching", "chalk writing equations", "crowd walking"). NO camera or style words ("slow-motion", "shot", "tracking", "close-up", "macro", "cinematic", "aerial", "footage", "4k"), NO sentences, NO single abstract nouns ("brain", "science"). Order: most specific; an alternative; a broad but still moving fallback in the same field ("microscope cells", "laboratory scientist", "city crowd").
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
- "field": the scene's subject area — one of history, biology, medicine, psychology, society, philosophy, math, physics, space.
- "era": when what is shown happens, if it matters for the picture ("1914-1918", "ancient Greece", "1950s"); "any" when the shot is timeless (a microscope view, a heart beating, a galaxy, a forest). For an era, add the era to the queries ("ww1 …", "1920s …", "vintage …").
- Keep a visual thread: a recurring subject looks consistent; avoid faces in close-up unless the text is about a person.
- Also give "broad": 4 general footage terms for the WHOLE film (era, place, field: "ww1 soldiers", "vintage hospital", "old surgery", "microscope bacteria") — used when a scene finds nothing of its own.
Return only JSON: {"broad":["…"],"scenes":[{"from":0,"to":2,"visual":"…","queries":["neurons firing","brain cells signals","microscope cells"],"kind":"video","field":"biology","era":"any"}]}`;

// Strip camera / style words a model sometimes still slips into a query, and keep the noun
const CAMERA = /\b(ultra|extreme|slow[- ]?motion|slow|motion|time[- ]?lapse|timelapse|high[- ]?speed|tracking|handheld|steadicam|dolly|pan(ning)?|zoom|aerial|drone|overhead|top[- ]?down|close[- ]?up|macro|wide|medium|establishing|cinematic|editorial|archival|footage|b[- ]?roll|4k|8k|hd|shot|clip|view|animation|visualization|visualisation|render|3d|still|photograph|photo|portrait|side|front|rear|dark|bright|minimalist|sudden|intense)\b/gi;
function cleanQuery(q) {
    let s = String(q || '').toLowerCase().replace(/\bshot of\b/gi, ' ').replace(CAMERA, ' ').replace(/\bof\b|\bthe\b|\ba\b|\ban\b|\bwith\b|\binto\b/gi, ' ').replace(/[^\p{L}\p{N} ]+/gu, ' ').replace(/\s+/g, ' ').trim();
    return s.split(' ').slice(0, 4).join(' ');
}

async function planScenes(first, last) {
    const lines = [];
    for (let i = first; i <= last; i++) lines.push(`${i}. [${(sentEnd(i) - sentences[i].start).toFixed(1)} s] ${sentences[i].text}`);
    const prompt = `Title: ${title}\nThe story so far (for context): ${paras.slice(0, 3).join(' ').slice(0, 1500)}\n\nSentences ${first}–${last} (index, duration, text):\n${lines.join('\n')}\n\nCut sentences ${first}–${last} into scenes.`;
    const r = await ask({ task: 'scenes', system: SCENE_SYSTEM, prompt, json: true, maxTokens: 32768, what: `сцени ${first}–${last}` });
    for (const q of (r.json.broad || []).map(cleanQuery)) if (q.length > 1 && !broad.includes(q)) broad.push(q);
    const sc = (r.json.scenes || []).filter((s) => Number.isInteger(s.from) && Number.isInteger(s.to) && s.to >= s.from)
        .sort((a, b) => a.from - b.from);
    // Make them cover first..last without gaps or overlaps
    const out = [];
    let next = first;
    for (const s of sc) {
        if (s.to < next) continue;
        const from = next, to = Math.min(last, s.to);
        const queries = [...new Set((s.queries || []).map(cleanQuery).filter((q) => q.length > 1))].slice(0, 3);
        out.push({ ...s, from, to, queries, kind: s.kind === 'photo' ? 'photo' : 'video' });
        next = to + 1;
        if (next > last) break;
    }
    if (next <= last) {
        const prev = out[out.length - 1];
        if (prev) prev.to = last; else out.push({ from: first, to: last, visual: title, queries: [title], kind: 'video' });
    }
    return out;
}

const scenes = [];
const broad = [];          // general footage terms for the whole film (the planner's "broad")
for (let i = 0; i < sentences.length; i += 80) {
    log(`Сцени за изречения ${i + 1}–${Math.min(sentences.length, i + 80)}…`);
    scenes.push(...await planScenes(i, Math.min(sentences.length - 1, i + 79)));
}
for (const s of scenes) {
    s.start = sentences[s.from].start;
    s.end = sentEnd(s.to);
    s.text = sentences.slice(s.from, s.to + 1).map((x) => x.text).join(' ');
}
log(`${scenes.length} сцени (средно ${(total / scenes.length).toFixed(1)} с)`);

// ---------- 4. candidates, and the one that fits ----------
const used = new Set();
async function thumb64(url) {
    try {
        const r = await fetch(url, { headers: { 'User-Agent': 'Razkazvach-video/1.0' } });
        if (!r.ok) return null;
        const b = Buffer.from(await r.arrayBuffer());
        if (b.length > 1.5e6) return null;
        return { mime: r.headers.get('content-type')?.split(';')[0] || 'image/jpeg', data: b.toString('base64') };
    } catch { return null; }
}

const LOOK_SYSTEM = `You choose the shot for one moment of a documentary. You see what the narrator says, what the editor wants to show, and numbered candidates (for a video clip: one frame from it). Pick the candidate that best matches the MEANING of the sentence and the intended visual — as a viewer would feel it fits; archival black-and-white film is welcome for history. Reject candidates with visible text, subtitles, logos, watermarks, timestamps or camera overlays, collages, cartoons or cheap-looking illustrations, title cards, anything that looks AI-generated (too perfect, painterly, fantasy-like faces or scenes), or anything unrelated. When an era is given, reject footage that is plainly from another time (modern uniforms, camouflage, modern vehicles or equipment, digital colour video in a 1910s scene); timeless subjects (a microscope view, hands at work, nature) are fine. Score honestly: 7+ clearly fits, 5–6 fits the idea, below 5 is a stretch. Return only JSON: {"best": <candidate number or 0 if none fits>, "score": <0-10 how well it fits>, "why": "<short>"}`;

// cands: [{ ...candidate, t: { mime, data } }] — already ranked; the vision model sees them all
async function choose(scene, cands) {
    const era = scene.era && !/^any$/i.test(scene.era) ? `\nEra of the scene: ${scene.era}.` : '';
    const parts = [{ text: `Narration (Bulgarian): "${scene.text}"\nIntended visual: ${scene.visual}\nPreferred: ${scene.kind}.${era}` }];
    cands.forEach((c, k) => parts.push({ text: `Candidate ${k + 1} (${c.kind}${c.duration ? `, ${c.duration} s` : ''}):` }, { inline_data: { mime_type: c.t.mime, data: c.t.data } }));
    const r = await ask({ task: 'look', system: LOOK_SYSTEM, parts, json: true, maxTokens: 4096, what: `кадър ${scene.idx + 1}` });
    const c = cands[(Number(r.json.best) || 0) - 1];
    if (!c) return { score: 0 };
    const { t, ...rest } = c;
    return { ...rest, score: Number(r.json.score) || 0, why: r.json.why || '' };
}

// Download a chosen asset to disk (streamed; footage can be tens of MB)
const MAX_BYTES = 400e6;
async function download(c, file, need) {
    const url = c.url || (c.resolve ? await c.resolve().catch(() => '') : '');
    if (!url) return false;
    // Length unknown from the search (NASA, ESA, ESO): ffprobe reads it from the file's header
    if (c.kind === 'video' && !c.duration) c.duration = Math.round(probeDuration(url)) || 0;
    // A long film (archival reels run up to an hour): only the piece at 45% is fetched (ffmpeg
    // seeks over HTTP; Internet Archive's thumbnail is that same frame), with a margin for the
    // trim and the slow-down later
    if (c.kind === 'video' && c.duration > 120) {
        const len = need + 4;
        await ffA(['-user_agent', 'Razkazvach-video/1.0 (https://github.com/Radilovk/tts)', '-ss', (c.duration * 0.45).toFixed(1), '-i', url,
            '-t', len.toFixed(1), '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-f', 'mp4', file]);
        return statSync(file).size > 10000;
    }
    const r = await fetch(url, { headers: { 'User-Agent': 'Razkazvach-video/1.0 (https://github.com/Radilovk/tts)' } }).catch(() => null);
    if (!r?.ok || Number(r.headers.get('content-length') || 0) > MAX_BYTES) { r?.body?.cancel?.(); return false; }
    const { createWriteStream } = await import('node:fs');
    const { Readable } = await import('node:stream');
    const { pipeline } = await import('node:stream/promises');
    await pipeline(Readable.fromWeb(r.body), createWriteStream(file));
    return statSync(file).size > 10000;
}

// All the queries for one kind at once → local CLIP ranks every candidate → the vision model
// looks at the best few in ONE call. → { pick, alts }: the chosen one, and the other footage
// it was shown (CLIP's best for this scene) as reserves for a long scene or an empty neighbour.
const SHOW = 5;
async function best(scene, kind, seen, queries = scene.queries) {
    const dur = scene.end - scene.start;
    if (!queries.length) queries = [scene.visual];
    const lists = await Promise.all(queries.map((q) => searchAll(q, kind, keys, log, scene.field || '')));
    // a clip shorter than the shot is slowed down (≤1.6×) and frozen at the end, so any length
    // of at least ~4 s of usable footage will do; long shots are split into several (MAX_SHOT)
    const ok = (c) => !used.has(c.id) && !seen.has(c.id) && c.thumb && (kind !== 'video' || !c.duration || c.duration >= Math.min(dur, MAX_SHOT) / 1.6 + 2);
    // round-robin over the queries, so the specific one and the fallback are both represented
    const cands = [];
    for (let i = 0; i < 12; i++) for (const l of lists) { const c = l[i]; if (c && ok(c)) { seen.add(c.id); cands.push(c); } }
    if (!cands.length) return null;
    const withThumbs = [];
    await pool(cands, 8, async (c, k) => { const t = await thumb64(c.thumb); if (t) withThumbs.push({ ...c, t, thumbUrl: c.thumb, data: t.data, order: k }); });
    withThumbs.sort((a, b) => a.order - b.order);
    const ranked = await rankByClip(scene.visual, withThumbs, log).catch((e) => { log(`  CLIP: ${e.message}`); return null; });
    const shown = (ranked || withThumbs).slice(0, ranked ? SHOW : 8).map(({ data, thumbUrl, clip, order, ...c }) => c);
    if (!shown.length) return null;
    const pick = await choose(scene, shown).catch((e) => { log(`  подбор: ${e.message}`); return null; });
    const alts = shown.filter((c) => c.id !== pick?.id);
    return { pick: pick?.id ? pick : null, alts };
}

// Frames (JPEG) at given seconds of a local video file
function framesAt(file, times) {
    return times.map((t) => spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-ss', t.toFixed(2), '-i', file, '-frames:v', '1', '-vf', 'scale=480:-1', '-f', 'image2', '-c:v', 'mjpeg', 'pipe:1'], { maxBuffer: 2e7 }).stdout)
        .filter((b) => b?.length > 1000);
}
// Download a candidate and check the part that will be used; → the asset, or null
async function tryAsset(c, file, need, visual) {
    if (used.has(c.id)) return null;
    used.add(c.id);   // claimed now, before the slow download
    const f = file + (c.kind === 'video' ? '.vid' : '.img');
    if (!(await download(c, f, need).catch(() => false))) return null;
    if (c.kind === 'video') {
        const D = probeDuration(f);
        if (!D) return null;
        const seg = segment(D, need);
        if (await looksLikeJunk(framesAt(f, [seg.start + seg.len * 0.2, seg.start + seg.len * 0.8]), visual, log).catch(() => null)) {
            log(`  отхвърлен (лого/надпис в използваната част): ${c.source} ${c.page}`);
            return null;
        }
    }
    return { ...c, file: f };
}

// Footage is accepted at this score; a photo is looked for only below it
const VIDEO_OK = 5;
let sceneDone = 0, assetN = 0;
// Scenes are independent (search → look → download), so several run at once; the shared
// `used` set is marked at pick time so two scenes rarely grab the same asset.
async function fillScene(idx, scene) {
    scene.idx = idx;
    const dur = scene.end - scene.start;
    const seen = new Set();
    const order = scene.kind === 'photo' ? ['photo', 'video'] : ['video', 'photo'];
    const picks = [], alts = [];
    for (const kind of order) {
        const r = await best(scene, kind, seen);
        if (r?.pick) picks.push(r.pick);
        if (r) alts.push(...r.alts);
        if (r?.pick && r.pick.score >= VIDEO_OK) break;
    }
    // Nothing that fits: the film's general footage (era, place, field), judged for this scene
    if (!picks.some((p) => p.score >= 4) && broad.length) {
        const r = await best(scene, 'video', seen, broad.slice(0, 4));
        if (r?.pick && r.pick.score >= 4) picks.push({ ...r.pick, broad: true });
        if (r) alts.push(...r.alts);
    }
    // the first kind that fits; otherwise the best of the rest, if it is not a stretch
    const ranked = picks.filter((p) => p.score >= VIDEO_OK).concat(picks.filter((p) => p.score < VIDEO_OK && p.score >= 4).sort((a, b) => b.score - a.score));
    for (const pick of ranked) {
        scene.asset = await tryAsset(pick, join(WORK, `asset-${String(assetN++).padStart(4, '0')}`), Math.min(dur, MAX_SHOT * 1.3), scene.visual);
        if (scene.asset) break;
    }
    scene.alts = alts;
    const a = scene.asset;
    log(`Сцена ${++sceneDone}/${scenes.length} (${dur.toFixed(1)} с): ${a ? `${a.source} ${a.kind === 'video' ? 'клип' : 'снимка'} · ${a.score}/10${a.broad ? ' (общ кадър)' : ''}` : '— без кадър'} — ${scene.visual.slice(0, 70)}`);
}
{
    let next = 0;
    await Promise.all(Array.from({ length: 4 }, async () => { while (next < scenes.length) { const i = next++; await fillScene(i, scenes[i]); } }));
}

// A reserve clip for scene i: the runners-up the model saw for it and for its neighbours (same
// subject), shown to the model again for THIS scene — a reserve is used only if it is judged to
// fit (an unchecked runner-up brought a police body-camera clip into a WW1 film)
async function reserve(i, need) {
    const cands = [];
    for (const j of [i, i - 1, i + 1, i - 2, i + 2]) for (const c of scenes[j]?.alts || []) if (!used.has(c.id) && !cands.some((x) => x.id === c.id)) cands.push(c);
    if (!cands.length) return null;
    const sc = { ...scenes[i], end: scenes[i].start + need };
    const pick = await choose(sc, cands.slice(0, SHOW)).catch(() => null);
    if (!pick?.id || pick.score < 4) return null;
    const a = await tryAsset(pick, join(WORK, `asset-${String(assetN++).padStart(4, '0')}`), need, scenes[i].visual);
    return a && { ...a, reserve: true };
}
// 1. A scene with nothing gets a reserve clip; only if there is none, it merges into its neighbour
for (let i = 0; i < scenes.length; i++) {
    if (!scenes[i].asset) scenes[i].asset = await reserve(i, Math.min(scenes[i].end - scenes[i].start, MAX_SHOT * 1.3));
}
if (!scenes.some((s) => s.asset)) throw new Error('Не намерих нито един кадър — проверете ключовете и мрежата.');
for (let i = 0; i < scenes.length; i++) {
    if (scenes[i].asset) continue;
    const j = i > 0 ? i - 1 : i + 1;
    const [lo, hi] = j < i ? [scenes[j], scenes[i]] : [scenes[i], scenes[j]];
    scenes[j] = { ...scenes[j], from: lo.from, to: hi.to, start: lo.start, end: hi.end, text: `${lo.text} ${hi.text}` };
    scenes.splice(i, 1);
    i = Math.max(-1, Math.min(i, j) - 1);
}
// 2. No shot stays longer than ~MAX_SHOT: a long scene is cut (at sentence starts where possible)
// into several shots, the extra ones from the reserves; without reserves the shot stays long
{
    const shots = [];
    for (let i = 0; i < scenes.length; i++) {
        const sc = scenes[i];
        const dur = sc.end - sc.start;
        const n = dur > MAX_SHOT * 1.3 ? Math.ceil(dur / MAX_SHOT) : 1;
        const assets = [sc.asset];
        for (let k = 1; k < n; k++) { const a = await reserve(i, dur / n + 1); if (!a) break; assets.push(a); }
        const cuts = [sc.start];
        const starts = sentences.slice(sc.from + 1, sc.to + 1).map((x) => x.start);
        for (let k = 1; k < assets.length; k++) {
            const ideal = sc.start + (dur * k) / assets.length;
            const near = starts.filter((t) => t > cuts[k - 1] + 3 && t < sc.end - 3).sort((a, b) => Math.abs(a - ideal) - Math.abs(b - ideal))[0];
            cuts.push(near != null && Math.abs(near - ideal) < 3 ? near : ideal);
        }
        cuts.push(sc.end);
        assets.forEach((a, k) => shots.push({ ...sc, start: cuts[k], end: cuts[k + 1], asset: a, part: assets.length > 1 ? k + 1 : 0 }));
    }
    scenes.splice(0, scenes.length, ...shots.map((s, k) => ({ ...s, idx: k })));
}
const photoScenes = scenes.filter((s) => s.asset.kind === 'photo').length;
writeFileSync(join(OUT, 'scenes.json'), JSON.stringify(scenes.map(({ asset, alts, ...s }) => ({ ...s, asset: asset && { source: asset.source, kind: asset.kind, page: asset.page, author: asset.author, license: asset.license, score: asset.score, why: asset.why, reserve: !!asset.reserve, broad: !!asset.broad } })), null, 2));

// ---------- 5. shots, cross-fades, sound ----------
const MOVES = [
    ["1+0.10*on/FR", "iw/2-(iw/zoom/2)", "ih/2-(ih/zoom/2)"],          // slow push in
    ["1.10-0.10*on/FR", "iw/2-(iw/zoom/2)", "ih/2-(ih/zoom/2)"],       // slow pull out
    ["1.10", "(iw-iw/zoom)*on/FR", "ih/2-(ih/zoom/2)"],                // pan left → right
    ["1.10", "(iw-iw/zoom)*(1-on/FR)", "ih/2-(ih/zoom/2)"],            // pan right → left
];
const GRADE = 'eq=contrast=1.03:saturation=0.96';
// Black bars baked into the picture (4:3 archival film in a 16:9 file, letterboxed scans):
// found on a couple of seconds of the part that is used, then cropped away before filling the frame
function detectCrop(file, start) {
    const r = spawnSync('ffmpeg', ['-hide_banner', '-ss', start.toFixed(2), '-i', file, '-t', '2', '-vf', 'cropdetect=limit=24:round=2:reset=0', '-an', '-f', 'null', '-'], { encoding: 'utf8' });
    const m = [...String(r.stderr).matchAll(/crop=(\d+):(\d+):(\d+):(\d+)/g)].pop();
    const v = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file], { encoding: 'utf8' }).stdout.trim().split(',').map(Number);
    if (!m || !v[0]) return '';
    const [w, h] = [Number(m[1]), Number(m[2])];
    // only real bars: something removed, but most of the picture kept
    if (w * h > v[0] * v[1] * 0.96 || w < v[0] * 0.5 || h < v[1] * 0.5) return '';
    return `crop=${m[1]}:${m[2]}:${m[3]}:${m[4]},`;
}
// The part of a clip of length D that fills d seconds: past the opening (a fade-in, a title, a
// shaky start) and short of the end (outros, logos), from the middle; a clip too short is slowed
// down (≤1.6×) and its last good frame held. → { start, len (source seconds), slow }
function segment(D, d) {
    const head = Math.min(1.5, D * 0.1), tail = Math.min(4, D * 0.15);
    const avail = Math.max(0.5, D - head - tail);
    const slow = avail >= d ? 1 : Math.min(1.6, d / avail);
    const len = Math.min(avail, d / slow);
    return { start: head + (avail - len) / 2, len, slow };
}
function probeDuration(file) {
    const r = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' });
    return Number.parseFloat(r.stdout) || 0;
}
const clips = new Array(scenes.length);
let clipDone = 0;
await pool([...scenes.entries()], cpu, async ([i, s]) => {
    const d = (s.end - s.start) + (i < scenes.length - 1 ? T : 0.3);   // overlap for the cross-fade; the last one a bit longer than the voice
    const frames = Math.max(2, Math.round(d * FPS));
    const out = join(WORK, `clip-${String(i).padStart(4, '0')}.mp4`);
    const enc = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-r', String(FPS)];
    if (s.asset.kind === 'video') {
        // The best part: the middle of the clip, past the first second (openings are often a
        // fade-in, a title or a shaky start). Never looped: a clip that is too short is slowed down.
        const D = probeDuration(s.asset.file) || s.asset.duration || d;
        const { start, len, slow } = segment(D, d);
        const bars = detectCrop(s.asset.file, start);
        // input-side -t: the clip's tail (outro, logo) is never read, the last good frame is held
        await ffA(['-ss', start.toFixed(3), '-t', len.toFixed(3), '-i', s.asset.file, '-t', d.toFixed(3), '-an',
            '-vf', `${bars}${slow > 1 ? `setpts=${slow.toFixed(3)}*PTS,` : ''}scale=1920:1080:force_original_aspect_ratio=increase,crop=1920:1080,fps=${FPS},setsar=1,${GRADE},tpad=stop_mode=clone:stop_duration=${d.toFixed(3)}`,
            '-frames:v', String(frames), ...enc, out]);
    } else {
        const [z, x, y] = MOVES[i % MOVES.length].map((e) => e.replace(/FR/g, String(frames)));
        await ffA(['-i', s.asset.file, '-frames:v', String(frames),
            '-vf', `scale=3840:2160:force_original_aspect_ratio=increase,crop=3840:2160,zoompan=z='${z}':x='${x}':y='${y}':d=${frames}:s=1920x1080:fps=${FPS},setsar=1,${GRADE}`,
            ...enc, out]);
    }
    clips[i] = { file: out, d: s.end - s.start, last: i === scenes.length - 1 };
    process.stdout.write(`\rКадри: ${++clipDone} от ${scenes.length}   `);
});
process.stdout.write('\n');

// Cross-fade a list of clips (each one T longer than its part, except the very last) into
// one; groups of 12, then the groups the same way — any number of shots.
let joinN = 0;
function crossfade(list) {
    if (list.length === 1) return list[0];
    const groups = [];
    for (let i = 0; i < list.length; i += 12) groups.push(list.slice(i, i + 12));
    const merged = groups.map((g) => {
        if (g.length === 1) return g[0];
        const inputs = g.flatMap((c) => ['-i', c.file]);
        // xfade needs the same time base and frame rate on both sides
        let filter = g.map((_, k) => `[${k}:v]settb=AVTB,fps=${FPS},format=yuv420p[i${k}];`).join('');
        let prev = '[i0]', off = 0;
        for (let k = 1; k < g.length; k++) {
            off += g[k - 1].d;
            const outLabel = k === g.length - 1 ? '[v]' : `[x${k}]`;
            filter += `${prev}[i${k}]xfade=transition=fade:duration=${T}:offset=${off.toFixed(3)}${outLabel};`;
            prev = `[x${k}]`;
        }
        const out = join(WORK, `join-${joinN++}.mp4`);
        ff([...inputs, '-filter_complex', filter.replace(/;$/, ''), '-map', '[v]', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', out]);
        return { file: out, d: g.reduce((a, c) => a + c.d, 0), last: g[g.length - 1].last };
    });
    return crossfade(merged);
}
log('Сглобявам…');
const picture = crossfade(clips);

// Captions (SRT) from the sentence times
const ts = (t) => {
    const ms = Math.round(t * 1000), h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`;
};
const srt = sentences.map((s, i) => `${i + 1}\n${ts(s.start)} --> ${ts(Math.max(s.start + 0.5, sentEnd(i) - 0.05))}\n${s.text}\n`).join('\n');
writeFileSync(join(OUT, 'captions.srt'), srt);

const video = join(OUT, 'video.mp4');
const sub = opt['burn-subtitles'] ? ['-vf', `subtitles=${join(OUT, 'captions.srt').replace(/[:\\']/g, '\\$&')}:force_style='FontSize=20,Outline=1,MarginV=40'`] : [];
ff(['-i', picture.file, '-i', join(WORK, 'voice.wav'), '-map', '0:v', '-map', '1:a', ...(sub.length ? sub : ['-c:v', 'copy']),
    ...(sub.length ? ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p'] : []),
    '-c:a', 'aac', '-b:a', '128k', '-ac', '1', '-ar', '48000', '-shortest', '-movflags', '+faststart',
    '-metadata', `title=${title}`, '-metadata', 'comment=Озвучено и илюстрирано с изкуствен интелект — Разказвач', video]);

// Description with the credits (Pexels asks for a link; Wikimedia/Openverse licences name the author)
const credits = new Map();
for (const s of scenes) {
    const a = s.asset;
    if (!a || a.repeat) continue;
    const k = a.page || `${a.source}-${s.idx}`;
    if (!credits.has(k)) credits.set(k, `${a.source}${a.author ? ` — ${a.author}` : ''}${a.license ? ` (${a.license})` : ''}${a.page ? `: ${a.page}` : ''}`);
}
const intro = paras.find((p) => p.length > 120) || paras[0];
const desc = `${title}\n\n${intro.slice(0, 400)}${intro.length > 400 ? '…' : ''}\n\nОзвучено с изкуствен интелект (Gemini), илюстрирано със свободни видеокадри и архивни материали.\n\nКадри:\n${[...credits.values()].map((c) => `• ${c}`).join('\n')}\n`;
writeFileSync(join(OUT, 'description.txt'), desc);
if (!opt.keep) rmSync(WORK, { recursive: true, force: true });
log(`Модели: ${llmStats()}`);
log(`Готово: ${video} (${(statSync(video).size / 1048576).toFixed(1)} MB, ${(total / 60).toFixed(1)} мин, ${scenes.length} сцени, ${scenes.filter((x) => x.asset.kind === 'video').length} клипа, ${photoScenes} снимки)`);

if (opt.upload) {
    const API = (process.env.LIBRARY_API || readFileSync(new URL('../../js/config.js', import.meta.url), 'utf8').match(/LIBRARY_API\s*=\s*'([^']+)'/)?.[1] || '').replace(/\/$/, '');
    const body = readFileSync(video);
    const r = await fetch(`${API}/files?name=${encodeURIComponent(`${slug(title)}.mp4`)}`, {
        method: 'PUT', headers: { 'X-Rz-Key': KEY, 'Content-Type': 'video/mp4', 'Content-Length': String(body.length) }, body,
    });
    const d = await r.json().catch(() => ({}));
    if (r.ok) { log(`Линк: ${d.url}`); writeFileSync(join(OUT, 'link.txt'), d.url + '\n'); } else log(`Качването не успя: ${d.error || r.status}`);
}
