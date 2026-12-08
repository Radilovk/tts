#!/usr/bin/env node
// A dubbed audio track for a planned video: the narration translated and voiced in another
// language, every sentence placed where the Bulgarian one starts — so the shots (cut at the
// Bulgarian sentence starts) still match the words. For YouTube's multi-language audio.
//
//   node scripts/video/dub.mjs <planDir> <lang>     lang: en de es fr …
//   → <planDir>/dub-<lang>/audio-<lang>.m4a   the track (AAC, as long as the video)
//                          captions-<lang>.srt  subtitles in that language, timed to the track
//                          meta-<lang>.json     { title, description } for YouTube
//                          cost-<lang>.txt      what it cost on the paid key
//
// Translation: English — the main market — with Gemini Hydrogen, the others with Flash. Each
// sentence gets a length budget from its Bulgarian time slot, so the translation fits; what still
// runs long is sped up by at most 15 % (tempo, not pitch), and a short one is followed by silence.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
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
const MAX_TEMPO = 1.15;
const MIN_TEMPO = 0.92;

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
- The ${L.name} ORIGINAL of these passages is given: it is the author's own text, and the narration was translated from it. Use the author's wording wherever it fits the length budget — shorten it, do not rewrite it in other words.` : ''}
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
        const items = sentences.slice(a, b).map((s, k) => `${k + 1}. [≤ ${Math.max(20, Math.round((s.end - s.start) * L.cps))} chars] ${s.text}`);
        const before = sentences.slice(Math.max(0, a - 3), a).map((s) => s.text).join(' ');
        const orig = original ? [...new Set(paraOf.slice(a, b))].map((p) => original[p]).filter(Boolean).join('\n\n') : '';
        const prompt = `${orig ? `The author's ${L.name} original of these passages:\n${orig}\n\n` : ''}${before ? `(Context — the narration just before: ${before})\n\n` : ''}Translate these ${b - a} sentences into ${L.name}:\n${items.join('\n')}`;
        for (let attempt = 0; attempt < 3; attempt++) {
            // the last try with the stronger model; an answer cut off is tried again, not fatal
            let arr = null;
            try {
                const r = await generate({ apiKey: KEY, task: 'translate', model: attempt < 2 ? L.model : 'gemini-4-hydrogen', system: systemFor(lang, category, from, !!original), prompt, json: true, maxTokens: 32768, what: `превод ${lang} ${a + 1}–${b}` });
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
// the sounding part of a piece (silence trimmed at both ends, a little kept)
function speech(pcm) {
    const thr = 500, edge = Math.round(RATE * 0.04);
    let a = 0, b = pcm.length - 1;
    while (a < b && Math.abs(pcm[a]) < thr) a++;
    while (b > a && Math.abs(pcm[b]) < thr) b--;
    return pcm.slice(Math.max(0, a - edge), Math.min(pcm.length, b + edge));
}
const ts = (t) => {
    const ms = Math.round(t * 1000), h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`;
};

// ---------- the dub ----------
export async function dub(dir, lang) {
    if (!LANGS[lang]) throw new Error(`Неподдържан език: ${lang}`);
    const plan = JSON.parse(readFileSync(join(dir, 'plan.json'), 'utf8'));
    const S = plan.sentences;
    if (!S?.length) throw new Error('В плана няма изречения (стар план).');
    const out = join(dir, `dub-${lang}`);
    mkdirSync(out, { recursive: true });
    const t0 = Date.now();
    log(`Дублаж ${lang}: ${S.length} изречения`);
    const from = plan.lang || 'bg';
    if (lang === from) throw new Error(`${lang} е основният език на видеото.`);
    const text = await translate(lang, S, plan.category, from, plan.source);
    log(`  преведено (${Math.round((Date.now() - t0) / 1000)} с)`);

    // the voice: blocks of whole items (never a translated sentence split), paragraphs kept
    // together where they fit (the melody of a paragraph), ~6000 bytes a block
    // ~1800 characters a request (a long take may repeat a passage), cut at whole items
    const maxBytes = (lang === 'bg' || lang === 'ja' ? geminiMaxBytes(1800) : 1800) * 0.95;
    const blockIdx = [];
    { let cur = [], bytes = 0;
      S.forEach((s, i) => {
          const b = Buffer.byteLength(text[i]) + 1;
          if (cur.length && bytes + b > maxBytes) { blockIdx.push(cur); cur = []; bytes = 0; }
          cur.push(i); bytes += b;
      });
      if (cur.length) blockIdx.push(cur); }
    const blocks = blockIdx.map((idx) => idx.map((i, k) => text[i] + (k < idx.length - 1 ? (S[idx[k + 1]].para ? '\n' : ' ') : '')).join(''));
    const gemini = { model: GEMINI_DEFAULT_MODEL, voice: plan.voice || GEMINI_DEFAULT_VOICE, style: 'custom', customStyle: closingStyle((NARRATION_STYLES[plan.style || 'clear'] || NARRATION_STYLES.clear).short[lang === 'bg' ? 'bg' : 'en'], lang), lang };
    // The voice is kept whole per PARAGRAPH (with its own pauses and melody); cutting it into
    // sentences and placing each on its own made the track stop and restart between sentences
    // (pauses of 2.4 s, then a sped-up line). Dubbing syncs per phrase or paragraph: a paragraph
    // starts where the original one starts and is sped up evenly (≤ 15 %) if it runs long.
    const groups = [];        // { sents: [i…], pcm, offs: [s from the group start] }
    let voiceCost = 0;
    const before = meter.total();
    await pool(blocks, 8, async (block, b) => {
        const idx = blockIdx[b];
        // a sentence far longer than its words (≥ 1.7× and ≥ 3 s over): a repeated passage —
        // voiced again (twice at most), the shortest take kept
        let res = null, marks = null;
        for (let take = 0; take < 3; take++) {
            const r = await narrateBlocks([block], {
                engine: 'gemini', voice: gemini.voice, voiceKey: `${lang}|${Object.values(gemini).join('|')}`, gemini, apiKey: KEY, freeKey: '',
                cache: null, concurrency: 1, onIssue: (m) => log(`  ⚠ глас ${lang}: ${m}`),
                afterGemini: (x) => { const usd = geminiCost(gemini.model, x.inTokens || 0, x.outTokens || 0); voiceCost += usd; meter.addVoice(usd); },
            });
            const step = Math.round(RATE / 8000);
            const f = new Float32Array(Math.floor(r.pcm.length / step));
            for (let i = 0; i < f.length; i++) f[i] = r.pcm[i * step] / 32768;
            const m = alignSentences(idx.map((i) => text[i].length), findPauses(f));
            const dur = r.pcm.length / RATE;
            const cps = idx.reduce((a, i) => a + text[i].length, 0) / Math.max(1, dur);
            const bad = idx.findIndex((i, j) => {
                const len = (j + 1 < idx.length ? m[j + 1] : dur) - m[j];
                const want = text[i].length / cps;
                return len > want * 1.7 && len > want + 3;
            });
            if (!res || dur < res.pcm.length / RATE) { res = r; marks = m; }
            if (bad < 0) break;
            log(`  ⚠ глас ${lang}, част ${b + 1}: изречение звучи твърде дълго (повторение?) — озвучавам отново`);
        }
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
            while (lo < hi && Math.abs(whole[lo]) < thr) lo++;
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
    });
    groups.sort((x, y) => x.sents[0] - y.sents[0]);
    log(`  озвучено (${Math.round((Date.now() - t0) / 1000)} с)`);

    const total = plan.total + 0.3;
    const track = new Int16Array(Math.ceil((total + 5) * RATE));
    const subs = [];
    let cursor = 0, sped = 0, late = 0;
    groups.forEach((g, n) => {
        const s0 = S[g.sents[0]];
        const next = groups[n + 1] ? S[groups[n + 1].sents[0]].start : total;
        const slot = next - s0.start;
        let p = g.pcm, len = p.length / RATE, factor = 1;
        // too long: up to 15 % faster; much shorter: up to 8 % slower (fills the slot without a
        // long silence — a shorter paragraph left pauses of 4–5 s before the next one)
        const target = Math.max(0.5, slot - 0.3);
        if (len > target && len > 0.5) factor = Math.min(MAX_TEMPO, len / target);
        else if (len < target * 0.97) factor = Math.max(MIN_TEMPO, len / target);
        if (Math.abs(factor - 1) > 0.01) { p = tempo(p, factor); len = p.length / RATE; if (factor > 1) sped++; } else factor = 1;
        // never more than 1.2 s of silence between paragraphs: start up to 3 s before the original
        let at = Math.max(s0.start, cursor);
        if (n > 0 && at - cursor > 1.2 - 0.3) at = Math.max(cursor + 0.9, s0.start - 3);
        if (at > s0.start + 0.05) late++;
        const o = Math.round(at * RATE);
        if (o + p.length > track.length) return;
        track.set(p, o);
        g.sents.forEach((si, q) => {
            const a = at + g.offs[q] / factor;
            const b = q + 1 < g.sents.length ? at + g.offs[q + 1] / factor : at + len;
            subs.push(`${subs.length + 1}\n${ts(a)} --> ${ts(Math.max(a + 0.5, b - 0.05))}\n${text[si]}\n`);
        });
        cursor = at + len + 0.3;
    });
    const end = Math.max(total, cursor);
    const pcm = track.subarray(0, Math.ceil(end * RATE));
    const audio = join(out, `audio-${lang}.m4a`);
    ff(['-f', 's16le', '-ar', String(RATE), '-ac', '1', '-i', 'pipe:0', '-c:a', 'aac', '-b:a', '80k', '-ar', '48000', '-ac', '1', '-metadata:s:a:0', `language=${lang}`, audio],
        Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength));
    writeFileSync(join(out, `captions-${lang}.srt`), subs.join('\n'));

    // title and description for YouTube in that language
    let meta = { title: plan.title, description: plan.intro || '' };
    // the author's own title and opening, when this is the language the script was written in
    if (plan.source?.lang === lang) {
        const op = plan.source.paragraphs.find((p) => p.length > 120) || plan.source.paragraphs[0] || '';
        meta = { title: plan.source.title, description: `${op.slice(0, 400)}${op.length > 400 ? '…' : ''}` };
    } else try {
        const r = await generate({
            apiKey: KEY, task: 'translate', model: LANGS[lang].model, json: true, maxTokens: 8192, what: `заглавие ${lang}`,
            system: `Translate a YouTube title and description from ${LANGS[from]?.name || from} into ${LANGS[lang].name}. The title: natural and inviting, at most 90 characters, no clickbait beyond the content. Return only JSON {"title": "…", "description": "…"}.`,
            prompt: `Title: ${plan.title}\n\nDescription: ${plan.intro || ''}`,
        });
        const j = parseJson(r.text);
        if (j.title) meta = { title: String(j.title).slice(0, 100), description: String(j.description || '') };
    } catch (e) { log(`  заглавието не се преведе (${e.message})`); }
    writeFileSync(join(out, `meta-${lang}.json`), JSON.stringify(meta, null, 2));
    const all = meter.total() - before, cost = all - voiceCost;
    writeFileSync(join(out, `cost-${lang}.txt`), `${all.toFixed(3)}\n`);
    log(`Дублаж ${lang}: ${(pcm.length / RATE / 60).toFixed(1)} мин, ${sped} абзаца ускорени (≤${Math.round((MAX_TEMPO - 1) * 100)} %), ${late} закъснели; ${Math.round((Date.now() - t0) / 1000)} с; цена ${all.toFixed(2)} $ (превод ${cost.toFixed(2)}, глас ${voiceCost.toFixed(2)})`);
    return out;
}

if (process.argv[1] && import.meta.url === (await import('node:url')).pathToFileURL(process.argv[1]).href) {
    const [dir, lang] = process.argv.slice(2);
    if (!dir || !lang) { console.error('dub.mjs <planDir> <lang>'); process.exit(1); }
    if (!KEY) { console.error('Липсва GEMINI_API_KEY.'); process.exit(2); }
    await dub(dir, lang);
}
