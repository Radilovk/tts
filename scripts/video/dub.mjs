#!/usr/bin/env node
// A dubbed audio track for a planned video: the narration translated and voiced in another
// language, every sentence placed where the Bulgarian one starts — so the shots (cut at the
// Bulgarian sentence starts) still match the words. For YouTube's multi-language audio.
//
//   node scripts/video/dub.mjs <planDir> <lang>     lang: en de es fr …
//        --text    only the words → text-<lang>.json (a few cents): read them, then copy the file next to plan.json;
//                  a text-<lang>.json there is voiced as it is, nothing is translated
//        --lay     free, no key: the takes already paid for (dub-<lang>/takes.*) laid over the picture again
//   → <planDir>/dub-<lang>/audio-<lang>.m4a   the track (AAC, as long as the video)
//                          captions-<lang>.srt  subtitles in that language, timed to the track
//                          meta-<lang>.json     { title, description } for YouTube
//                          cost-<lang>.txt      what it cost on the paid key
//
// Translation: English — the main market — with Gemini Hydrogen, the others with Flash. Each
// sentence gets a length budget from its Bulgarian time slot, so the translation fits. The voice is
// then laid over the picture sentence by sentence (retime.mjs anchored): each sentence where its
// picture begins (up to 1 s before it rather than leave a hole), a paragraph at most 12 % faster or slower.

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

globalThis.window ??= globalThis;
if (!globalThis.localStorage) {
    const m = new Map();
    globalThis.localStorage = { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}
const { narrateBlocks, geminiMaxBytes, RATE } = await import('../../js/narrate.js');
const { GEMINI_DEFAULT_MODEL, GEMINI_DEFAULT_VOICE, geminiCost, NARRATION_STYLES } = await import('../../js/engines.js');
import { closingStyle } from './edit.mjs';
import { anchored, trimSentence, cutPoints, srt } from './retime.mjs';
import { RETELL } from './polish.mjs';
import { softEdges, unclick, TAIL } from './soften.mjs';
const { findPauses, alignSentences } = await import('../../js/align.js');
const { generate, parseJson, setWriterLog, setUsageHook, SPOKEN_RULES } = await import('../../js/writer.js');

const LANGS = {
    // Bulgarian: the track of an English-first video — from the author's own original
    // (Flash: the Bulgarian track mostly takes the author's own wording — Hydrogen cost 3× more)
    bg: { name: 'Bulgarian', cps: 15, model: 'gemini-3.8-flash' },
    en: { name: 'English', cps: 15.5, model: 'gemini-4-hydrogen' },
    de: { name: 'German', cps: 14.5, model: 'gemini-3.8-flash' },
    es: { name: 'Spanish', cps: 16, model: 'gemini-3.8-flash' },
    fr: { name: 'French', cps: 15.5, model: 'gemini-3.8-flash' },
    it: { name: 'Italian', cps: 15.5, model: 'gemini-3.8-flash' },
    pl: { name: 'Polish', cps: 14.5, model: 'gemini-3.8-flash' },
    ja: { name: 'Japanese', cps: 7.5, model: 'gemini-3.8-flash' },
};

const log = (m) => console.log(m);
setWriterLog((m) => console.log(`  · ${m}`));
const KEY = process.env.GEMINI_API_KEY || '';
const FREE_KEY = process.env.GEMINI_FREE_KEY || '';
// every request, on either key, and the ones cut off (cost.mjs)
const { costMeter } = await import('./cost.mjs');
const meter = costMeter({ freeKey: FREE_KEY });
setUsageHook(meter.hook);
async function pool(items, n, fn) {
    let i = 0;
    await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; await fn(items[k], k); } }));
}

// ---------- translation ----------
const SPOKEN = {
    en: 'Numbers, years and units written as spoken words ("nineteen fourteen", "twenty-five percent"); no symbols, no abbreviations.',
    de: 'Zahlen, Jahre und Einheiten als gesprochene Wörter („neunzehnhundertvierzehn“, „fünfundzwanzig Prozent“); keine Symbole, keine Abkürzungen.',
    es: 'Números, años y unidades escritos como se pronuncian («mil novecientos catorce», «veinticinco por ciento»); sin símbolos ni abreviaturas.',
    fr: 'Nombres, années et unités écrits comme on les prononce (« mille neuf cent quatorze », « vingt-cinq pour cent ») ; ni symboles ni abréviations.',
};
function systemFor(lang, category, from = 'bg', original = false) {
    const L = LANGS[lang];
    const F = LANGS[from]?.name || from;
    return `You translate a ${F} documentary narration into ${L.name} for a voice-over. The translation is read aloud by a narrator over the same pictures, sentence for sentence.${original ? `
- The ${L.name} ORIGINAL of these passages is given: it is the author's own text, and the narration was translated from it, sentence for sentence. Each numbered item is one of the author's sentences: copy that sentence word for word. Only if it is over its length budget, drop the words it can lose — it stays a whole sentence with its subject and verb, in the author's words. Never bring in a word or a term the original does not use (the English says "autointoxication", the author says „самоотравяне“: the author's word), never a new name for something the author has named, never a shorter sentence that loses its sense.` : ''}
Rules:
- Translate each numbered sentence into exactly one ${L.name} sentence or phrase — the same number of items, the same order. Never merge or split items.
- Natural, vivid spoken ${L.name}, as a native documentary narrator would say it — not a word-for-word rendering. Keep every fact, name, number and nuance; add nothing.
- Each item has a length budget in characters: stay within it (shorter is fine). It is the time the narrator has before the next picture.
- ${lang === 'bg' ? SPOKEN_RULES : SPOKEN[lang] || 'Numbers and units as spoken words; no symbols.'}
- Names of people and places in their usual ${L.name} form.${category === 'health' ? `
- Health content: keep every hedge and limit exactly ("studies suggest", "in mice", "not proven"); never make a claim stronger than the original.` : ''}
Return only JSON: {"items": ["…", "…"]}`;
}
async function translate(lang, sentences, category, from = 'bg', source = null) {
    const L = LANGS[lang];
    // the paragraph of each sentence (the source has one paragraph per translated paragraph)
    const original = source?.lang === lang && Array.isArray(source.paragraphs) ? source.paragraphs : null;
    const paraOf = [];
    { let p = -1; for (const s of sentences) { if (s.para || p < 0) p++; paraOf.push(p); } }
    const out = new Array(sentences.length);
    const chunks = [];
    for (let i = 0; i < sentences.length; i += 40) chunks.push([i, Math.min(sentences.length, i + 40)]);
    await pool(chunks, 4, async ([a, b]) => {
        // the author's own words take a little more time (the paragraph is sped up evenly, ≤ 15 %)
        // rather than losing words: a budget 15 % longer when the original is given
        const roomy = original ? 1.15 : 1;
        const items = sentences.slice(a, b).map((s, k) => `${k + 1}. [≤ ${Math.max(20, Math.round((s.end - s.start - (s.pause || 0)) * L.cps * roomy))} chars] ${s.text}`);
        const before = sentences.slice(Math.max(0, a - 3), a).map((s) => s.text).join(' ');
        const orig = original ? [...new Set(paraOf.slice(a, b))].map((p) => original[p]).filter(Boolean).join('\n\n') : '';
        const prompt = `${orig ? `The author's ${L.name} original of these passages:\n${orig}\n\n` : ''}${before ? `(Context — the narration just before: ${before})\n\n` : ''}Translate these ${b - a} sentences into ${L.name}:\n${items.join('\n')}`;
        for (let attempt = 0; attempt < 3; attempt++) {
            // the last try with the stronger model; an answer cut off is tried again, not fatal
            let arr = null;
            try {
                const r = await generate({ apiKey: KEY, task: 'translate', model: attempt < 2 && !original ? L.model : 'gemini-4-hydrogen', system: systemFor(lang, category, from, !!original), prompt, json: true, maxTokens: 32768, what: `превод ${lang} ${a + 1}–${b}` });
                arr = parseJson(r.text).items;
            } catch (e) { log(`  превод ${lang} ${a + 1}–${b}: ${e.message} — опитвам отново`); continue; }
            if (Array.isArray(arr) && arr.length === b - a && arr.every((x) => typeof x === 'string' && x.trim())) {
                arr.forEach((x, k) => { out[a + k] = x.replace(/\s+/g, ' ').trim(); });
                return;
            }
            log(`  превод ${lang} ${a + 1}–${b}: ${Array.isArray(arr) ? arr.length : 0} вместо ${b - a} изречения — опитвам отново`);
        }
        throw new Error(`Преводът на ${lang} не върна същия брой изречения.`);
    });
    return out;
}

// ---------- an English film told in Bulgarian ----------
// The whole film in one request (the chunks of 40 sentences never saw where a word comes back), each sentence for its own
// picture, within the time the picture stands. What came out too long is asked for once more.
const CPS = 15.7;                // characters a second inside a sentence, measured on the narrator's Bulgarian tracks
const INNER = /\S\s*…\s+\S/;
// (where the film falls silent after a thought, s.air of breathe.mjs, the other voice falls silent too; rest: before a new paragraph)
export const roomOf = (s, strike = null, rest = 0) => {
    const end = s.end - (s.pause || (s.air ? s.air - 0.25 : rest)), fit = (t) => Math.max(6, Math.round(t * CPS * 1.06));
    return strike == null ? { all: fit(end - s.start - 0.25) } : { all: fit(end - s.start - 0.5), after: fit(Math.max(0.5, end - strike)) };
};
async function retell(plan, note = '') {
    const S = plan.sentences, room = S.map((s, i) => roomOf(s, strikeOf(plan, i), S[i + 1]?.para ? 0.6 : 0));
    const line = (i) => `${i + 1}. [≤ ${room[i].all}${room[i].after ? `, след „…“ ≤ ${room[i].after}` : ''}] ${S[i].text}`;
    const system = `${RETELL}

Разказът се чете върху готовия филм, в който всяко изречение си има свой кадър:
- За всяко номерирано изречение — точно едно българско, в същия ред и на своето място; мисъл не минава в съседното. Връзките между тях са наши и разказът тече.
- [≤ N] е колко знака се побират, докато стои кадърът. По-късо може, по-дълго не: кажи мисълта по-просто, без да изпускаш факт, число или уговорка.
- „…“ вътре в изречение стои точно пред думата, която удря. И в българското е там, веднъж, а след него са само тази дума или две.
Върни само JSON: {"title": "заглавието на български, до 90 знака", "items": ["…"]}`;
    const ask = async (prompt, n, what) => {
        for (let k = 0; k < 2; k++) {
            try {
                const d = parseJson((await generate({ apiKey: KEY, task: 'edit', model: 'gemini-4-hydrogen', system, prompt, json: true, maxTokens: 49152, what })).text);
                const got = (d.items || []).map((x) => String(x).replace(/^\s*\d+\.\s*/, '').replace(/\s+/g, ' ').trim());
                if (got.length === n && got.every(Boolean)) return { title: String(d.title || '').trim(), items: got };
                log(`  ${what}: ${got.length} вместо ${n} изречения`);
            } catch (e) { log(`  ${what}: ${e.message}`); }
        }
        throw new Error('Българският текст не се получи с толкова изречения, колкото са кадрите.');
    };
    const r = await ask(`${note ? `ЗА ТОЗИ ФИЛМ: ${note}\n\n` : ''}ЗАГЛАВИЕ: ${plan.title}\n\n${S.map((s, i) => `${s.para && i ? '\n' : ''}${line(i)}`).join('\n')}`, S.length, 'на български');
    const over = (t, i) => t.length > room[i].all * 1.06 || (room[i].after && (!INNER.test(t) || t.split('…')[1].trim().length > room[i].after + 1));
    const long = S.map((_, i) => i).filter((i) => over(r.items[i], i));
    log(`  ${long.length} изречения не се побират в кадъра си`);
    if (long.length) try {
        const again = await ask(`Това е готовият български разказ:\n${r.items.map((t, i) => `${i + 1}. ${t}`).join('\n')}\n\nСледните ${long.length} изречения не се побират в кадъра си. Кажи всяко отново, до посочения брой знаци, така че да стои естествено между съседните си. Само тях, в този ред:\n${long.map((i) => `${line(i)}\n   сега (${r.items[i].length}): ${r.items[i]}`).join('\n')}`, long.length, 'по-късо');
        long.forEach((i, k) => { if (INNER.test(S[i].text) ? INNER.test(again.items[k]) : again.items[k].length < r.items[i].length) r.items[i] = again.items[k]; });
    } catch (e) { log(`  остават дългите: ${e.message}`); }
    return r;
}

// a teaser's sentence with a word that strikes ("Her doctors give her… potato chips"): the moment of its picture, or null
function strikeOf(plan, i) {
    const s = plan.sentences[i], h = INNER.test(s.text) && (plan.shots || []).find((x) => x.tease && x.strike != null && x.start > s.start + 0.2 && x.start < s.end);
    return h ? h.start + h.strike : null;
}
// what is laid over the picture one by one: the sentences, and a striking word on its own, on its picture to the frame
// late: { "<sentence, from 1>": seconds } — it begins this much after its picture (a number said when the diagram shows it)
export function unitsOf(plan, text, late = {}) {
    const U = [];
    plan.sentences.forEach((x, i) => {
        const s = late[i + 1] ? { ...x, start: x.start + late[i + 1] } : x;
        const t = strikeOf(plan, i), m = t != null && text[i].match(/^(.*?\S\s*…)\s*(\S.*)$/s);
        if (!m) { U.push({ ...s, text: text[i], i }); return; }
        U.push({ ...s, end: t, pause: 0, text: m[1], i, exact: true }, { ...s, start: t, para: false, text: m[2], i, exact: true });
    });
    return U;
}

// ---------- audio helpers ----------
const ff = (args, input) => {
    const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { input, maxBuffer: 1e9 });
    if (r.status !== 0) throw new Error(`ffmpeg: ${String(r.stderr).slice(0, 300)}`);
    return r.stdout;
};
// faster speech without a higher voice (atempo), on raw 16-bit mono PCM
function tempo(pcm, factor) {
    const out = ff(['-f', 's16le', '-ar', String(RATE), '-ac', '1', '-i', 'pipe:0', '-filter:a', `atempo=${factor.toFixed(4)}`, '-f', 's16le', '-ar', String(RATE), '-ac', '1', 'pipe:1'],
        Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength));
    return new Int16Array(out.buffer.slice(out.byteOffset, out.byteOffset + (out.byteLength & ~1)));
}

// ---------- the dub ----------
// The takes over the picture: free, as often as needed.
const writeTakes = (out, takes) => {
    const n = takes.reduce((a, t) => a + t.pcm.length, 0), all = new Int16Array(n); let o = 0;
    const list = takes.map((t) => { all.set(t.pcm, o); o += t.pcm.length; return { idx: t.idx, from: o - t.pcm.length, to: o, marks: [...t.marks] }; });
    ff(['-f', 's16le', '-ar', String(RATE), '-ac', '1', '-i', 'pipe:0', join(out, 'takes.flac')], Buffer.from(all.buffer));
    writeFileSync(join(out, 'takes.json'), JSON.stringify(list));
};
const readTakes = (out) => {
    const b = ff(['-i', join(out, 'takes.flac'), '-f', 's16le', '-ar', String(RATE), '-ac', '1', 'pipe:1']), all = new Int16Array(b.buffer.slice(b.byteOffset, b.byteOffset + (b.byteLength & ~1)));
    return JSON.parse(readFileSync(join(out, 'takes.json'), 'utf8')).map((t) => ({ idx: t.idx, marks: t.marks, pcm: all.slice(t.from, t.to) }));
};
const sentenceTimes = (S, times) => { const o = []; S.forEach((s, k) => { o[s.i] = o[s.i] ? [o[s.i][0], times[k][1]] : [...times[k]]; }); return o; };
async function layDub({ plan, lang, S, told, out, takes }) {
    const groups = [];        // { sents: [i…], pcm, offs: [s from the group start] }
    for (const { idx, pcm, marks: raw } of takes) {
        const res = { pcm }, marks = cutPoints(pcm, raw, RATE);
        // the paragraphs of this block (a paragraph split over two blocks is two groups)
        let k = 0;
        while (k < idx.length) {
            let e = k + 1;
            while (e < idx.length && !S[idx[e]].para) e++;
            const a = Math.round((marks[k] ?? 0) * RATE);
            const z = e < idx.length ? Math.round((marks[e] ?? res.pcm.length / RATE) * RATE) : res.pcm.length;
            const whole = res.pcm.slice(a, z);
            // trim the silence at the ends only (the pauses inside stay)
            const thr = 500, edge = Math.round(RATE * 0.04);
            let lo = 0, hi = whole.length - 1;
            while (lo < hi && Math.abs(whole[lo]) < 110) lo++;       // (a soft first consonant is far below thr)
            while (hi > lo && Math.abs(whole[hi]) < thr) hi--;
            const from = Math.max(0, lo - edge);
            // the end keeps the voice's natural decay (0.3 s past the last loud sample, faded out):
            // cut 40 ms after it, a paragraph before a pause stopped as if with a button
            const tail = whole.slice(from, Math.min(whole.length, hi + Math.round(RATE * 0.3)));
            const fade = Math.min(tail.length, Math.round(RATE * 0.08));
            for (let q = 1; q <= fade; q++) tail[tail.length - q] = Math.round(tail[tail.length - q] * (q / fade));
            groups.push({ sents: idx.slice(k, e), pcm: tail,
                offs: idx.slice(k, e).map((_, q) => Math.max(0, (marks[k + q] ?? 0) - (marks[k] ?? 0) - from / RATE)) });
            k = e;
        }
    }
    groups.sort((x, y) => x.sents[0] - y.sents[0]);

    // each sentence cut out of its paragraph's take, then laid out again over the picture (retime.mjs):
    // slowed or sped up by at most 12 %, the spare time spread as short pauses between sentences
    const total = plan.total + 0.3;
    const clips = new Array(S.length);
    for (const g of groups) g.sents.forEach((si, q) => {
        const a = Math.round(g.offs[q] * RATE), z = q + 1 < g.sents.length ? Math.round(g.offs[q + 1] * RATE) : g.pcm.length;
        clips[si] = trimSentence(g.pcm.slice(a, Math.max(a, z)), RATE);
    });
    for (let i = 0; i < S.length; i++) clips[i] ??= new Int16Array(0);
    // every sentence at its own picture (retime.mjs anchored): on the film of 10.12.2026 the paragraph
    // layout left 25 Bulgarian sentences 0.7–2.4 s off the shot made for them; anchored: 5, at most 1 s
    const laid = anchored(clips, S, total, { rate: RATE, tempo });
    writeFileSync(join(out, 'laid.json'), JSON.stringify(S.map((s, k) => ({ i: s.i, picture: s.start, start: laid.times[k][0], end: laid.times[k][1], tempo: laid.speed[k], text: s.text }))));
    { const o = laid.offsets.map(Math.abs); log(`  изречение спрямо кадъра си: над 0,7 с ${o.filter((x) => x > 0.7).length}, най-много ${Math.max(...o).toFixed(1)} с`); }
    // soft edges, and as long as the picture (which runs TAIL seconds past the last word, fading out)
    unclick(laid.pcm, RATE);
    const pcm = softEdges(laid.pcm, RATE, { tail: Math.max(0, (plan.total + TAIL) - laid.pcm.length / RATE) }).pcm;
    const audio = join(out, `audio-${lang}.m4a`);
    ff(['-f', 's16le', '-ar', String(RATE), '-ac', '1', '-i', 'pipe:0', '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '1', '-metadata:s:a:0', `language=${lang}`, audio],
        Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength));
    writeFileSync(join(out, `captions-${lang}.srt`), srt(sentenceTimes(S, laid.times), told.items));
    return { ...laid, pcm };
}

export async function dub(dir, lang, { textOnly = false, lay = false } = {}) {
    if (!LANGS[lang]) throw new Error(`Неподдържан език: ${lang}`);
    const plan = JSON.parse(readFileSync(join(dir, 'plan.json'), 'utf8'));
    if (!plan.sentences?.length) throw new Error('В плана няма изречения (стар план).');
    const out = join(dir, `dub-${lang}`);
    mkdirSync(out, { recursive: true });
    const t0 = Date.now();
    log(`Дублаж ${lang}: ${plan.sentences.length} изречения`);
    const from = plan.lang || 'bg';
    if (lang === from) throw new Error(`${lang} е основният език на видеото.`);
    const words = [join(dir, `text-${lang}.json`), join(out, `text-${lang}.json`)], ready = words.slice(0, lay ? 2 : 1).find((f) => existsSync(f)), before = meter.total();
    if (lay && !ready) throw new Error(`Няма text-${lang}.json.`);
    const note = join(dir, `note-${lang}.txt`);
    const told = ready ? JSON.parse(readFileSync(ready, 'utf8'))
        : lang === 'bg' && from === 'en' && !plan.source ? await retell(plan, existsSync(note) ? readFileSync(note, 'utf8').trim() : '')
            : { title: '', items: await translate(lang, plan.sentences, plan.category, from, plan.source) };
    if (told.items.length !== plan.sentences.length) throw new Error(`Текстът има ${told.items.length} изречения, филмът ${plan.sentences.length}.`);
    writeFileSync(words[1], `${JSON.stringify(told, null, 1)}\n`);
    log(`  ${ready ? 'готовият текст' : 'преведено'} (${Math.round((Date.now() - t0) / 1000)} с)`);
    if (textOnly) { writeFileSync(join(out, `cost-${lang}.txt`), `${(meter.total() - before).toFixed(3)}\n`); return out; }
    const S = unitsOf(plan, told.items, told.late), text = S.map((s) => s.text);
    if (lay) { await layDub({ plan, lang, S, told, out, takes: readTakes(out) }); return out; }

    // the voice: blocks of whole items (never a translated sentence split), paragraphs kept
    // together where they fit (the melody of a paragraph), ~6000 bytes a block
    // ~1800 characters a request (a long take may repeat a passage), cut at whole items
    const maxBytes = (lang === 'bg' || lang === 'ja' ? geminiMaxBytes(1800) : 1800) * 0.95;
    const blockIdx = [];
    { let cur = [], bytes = 0;
      S.forEach((s, i) => {
          const b = Buffer.byteLength(text[i]) + 1;
          // (a teaser is a take of its own: its short lines are found in it for sure)
          if (cur.length && (bytes + b > maxBytes || (S[cur.at(-1)].exact && S[cur.at(-1)].pause))) { blockIdx.push(cur); cur = []; bytes = 0; }
          cur.push(i); bytes += b;
      });
      if (cur.length) blockIdx.push(cur); }
    const blocks = blockIdx.map((idx) => idx.map((i, k) => text[i] + (k < idx.length - 1 ? (S[idx[k + 1]].para ? '\n' : ' ') : '')).join(''));
    const gemini = { model: GEMINI_DEFAULT_MODEL, voice: plan.voice || GEMINI_DEFAULT_VOICE, style: 'custom', customStyle: closingStyle((NARRATION_STYLES[plan.style || 'clear'] || NARRATION_STYLES.clear).short[lang === 'bg' ? 'bg' : 'en'], lang), lang };
    // The voice is kept whole per PARAGRAPH (with its own pauses and melody); cutting it into
    // sentences and placing each on its own made the track stop and restart between sentences
    // (pauses of 2.4 s, then a sped-up line). Dubbing syncs per phrase or paragraph: a paragraph
    // starts where the original one starts and is sped up evenly (≤ 15 %) if it runs long.
    const takes = [];         // { idx: [unit…], pcm }, kept: laid again they cost nothing (--lay)
    let voiceCost = 0;
    await pool(blocks, 8, async (block, b) => {
        const idx = blockIdx[b];
        // a sentence far longer than its words (≥ 1.7× and ≥ 3 s over): a repeated passage —
        // voiced again (twice at most), the shortest take kept
        let res = null, marks = null;
        for (let take = 0; take < 3; take++) {
            const r = await narrateBlocks(take < 2 ? [block] : block.split('\n'), {
                engine: 'gemini', voice: gemini.voice, voiceKey: `${lang}|${Object.values(gemini).join('|')}`, gemini, apiKey: KEY, freeKey: '',
                cache: null, concurrency: 1, onIssue: (m) => log(`  ⚠ глас ${lang}: ${m}`),
                afterGemini: (x) => { const usd = geminiCost(gemini.model, x.inTokens || 0, x.outTokens || 0); voiceCost += usd; meter.addVoice(usd); },
            });
            const step = Math.round(RATE / 8000);
            const f = new Float32Array(Math.floor(r.pcm.length / step));
            for (let i = 0; i < f.length; i++) f[i] = r.pcm[i * step] / 32768;
            const heard = findPauses(f), m = alignSentences(idx.map((i) => text[i].length), heard);
            const dur = r.pcm.length / RATE;
            const cps = idx.reduce((a, i) => a + text[i].length, 0) / Math.max(1, dur);
            const bad = idx.findIndex((i, j) => {
                const len = (j + 1 < idx.length ? m[j + 1] : dur) - m[j];
                const want = text[i].length / cps;
                return len > want * 1.7 && len > want + 3;
            });
            if (bad < 0 || !res || dur < res.pcm.length / RATE) { res = r; marks = bad < 0 ? alignSentences(idx.map((i) => ({ text: text[i], para: S[i].para })), heard) : m; }
            if (bad < 0) break;
            log(`  ⚠ глас ${lang}, част ${b + 1}: изречение звучи твърде дълго (повторение?) — озвучавам отново`);
        }
        takes[b] = { idx, pcm: res.pcm, marks };
    });
    log(`  озвучено (${Math.round((Date.now() - t0) / 1000)} с)`);
    writeTakes(out, takes);
    const { pcm, slowed, sped, late } = await layDub({ plan, lang, S, told, out, takes });

    // title and description for YouTube in that language
    let meta = { title: plan.title, description: plan.intro || '' };
    // the author's own title and opening, when this is the language the script was written in
    // (a text pasted with no title of its own has its first sentence as the "title": that is translated instead)
    const own = plan.source?.lang === lang ? plan.source : null;
    const ownTitle = own?.title && own.title.length <= 100 && !String(own.paragraphs?.[0] || '').startsWith(own.title) ? own.title : '';
    if (own) {
        const op = own.paragraphs.find((p) => p.length > 120) || own.paragraphs[0] || '';
        meta = { title: ownTitle || plan.title, description: `${op.slice(0, 400)}${op.length > 400 ? '…' : ''}` };
    }
    if (told.title) meta = { title: told.title.slice(0, 100), description: told.items.slice(0, Math.max(3, plan.sentences.findIndex((s) => s.pause) + 1)).join(' ') };
    else if (!own || !ownTitle) try {
        const r = await generate({
            apiKey: KEY, task: 'translate', model: LANGS[lang].model, json: true, maxTokens: 8192, what: `заглавие ${lang}`,
            system: `Translate a YouTube title and description from ${LANGS[from]?.name || from} into ${LANGS[lang].name}. The title: as gripping and provocative in ${LANGS[lang].name} as the original (keep its hook — a hidden truth, a shocking number), at most 90 characters, nothing the video does not say. Return only JSON {"title": "…", "description": "…"}.`,
            prompt: `Title: ${plan.title}\n\nDescription: ${plan.intro || ''}`,
        });
        const j = parseJson(r.text);
        if (j.title) meta = { title: String(j.title).slice(0, 100), description: own ? meta.description : String(j.description || '') };
    } catch (e) { log(`  заглавието не се преведе (${e.message})`); }
    writeFileSync(join(out, `meta-${lang}.json`), JSON.stringify(meta, null, 2));
    const all = meter.total() - before, cost = all - voiceCost;
    writeFileSync(join(out, `cost-${lang}.txt`), `${all.toFixed(3)}\n`);
    log(`Дублаж ${lang}: ${(pcm.length / RATE / 60).toFixed(1)} мин, ${sped} абзаца ускорени, ${slowed} забавени (≤12 %), ${late} закъснели; ${Math.round((Date.now() - t0) / 1000)} с; цена ${all.toFixed(2)} $ (превод ${cost.toFixed(2)}, глас ${voiceCost.toFixed(2)})`);
    return out;
}

if (process.argv[1] && import.meta.url === (await import('node:url')).pathToFileURL(process.argv[1]).href) {
    const [dir, lang] = process.argv.slice(2), textOnly = process.argv.includes('--text'), lay = process.argv.includes('--lay');
    if (!dir || !lang) { console.error('dub.mjs <planDir> <lang> [--text | --lay]'); process.exit(1); }
    if (!KEY && !lay) { console.error('Липсва GEMINI_API_KEY.'); process.exit(2); }
    await dub(dir, lang, { textOnly, lay });
}
