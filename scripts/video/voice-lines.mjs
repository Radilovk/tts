#!/usr/bin/env node
// A few sentences voiced again, in the film's own voice and style, to mend a finished film (a word
// cut off, a slip) without making the film again. Paid (the voice model): run by hand only —
// Actions → "Voice lines".
//
//   node scripts/video/voice-lines.mjs <lines.json> <out dir> [--voice Enceladus] [--style clear]
//     lines.json: [{ id, lang, text }] → <out>/<id>.wav (24 kHz mono, cut after its last sound) + cost.txt
//
// Each line is voiced twice (two takes to choose from by ear or by measure): <id>.wav and <id>-b.wav.

globalThis.window ??= globalThis;
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { closingStyle } from './edit.mjs';

const { narrateBlocks, RATE } = await import('../../js/narrate.js');
const { pcmToWav, GEMINI_DEFAULT_MODEL, GEMINI_DEFAULT_VOICE, NARRATION_STYLES, geminiCost } = await import('../../js/engines.js');

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const [file, out] = args.filter((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'));
if (!file || !out) { console.error('node scripts/video/voice-lines.mjs <lines.json> <out dir> [--voice V] [--style S]'); process.exit(1); }
const KEY = process.env.GEMINI_API_KEY;
if (!KEY) { console.error('Липсва GEMINI_API_KEY.'); process.exit(2); }
const lines = JSON.parse(readFileSync(file, 'utf8'));
if (!Array.isArray(lines) || !lines.length || lines.length > 40) { console.error('1–40 изречения'); process.exit(1); }
mkdirSync(out, { recursive: true });

const voice = opt('--voice', GEMINI_DEFAULT_VOICE), style = opt('--style', 'clear');
let cost = 0;
for (const l of lines) {
    if (!/^[\w-]{1,40}$/.test(l.id || '') || !l.text) { console.error(`лош ред: ${JSON.stringify(l).slice(0, 120)}`); process.exit(1); }
    const lang = l.lang === 'bg' ? 'bg' : l.lang || 'en';
    // exactly as make-video.mjs / dub.mjs voice the film
    const gemini = { model: GEMINI_DEFAULT_MODEL, voice, style: 'custom', customStyle: closingStyle((NARRATION_STYLES[style] || NARRATION_STYLES.clear).short[lang === 'bg' ? 'bg' : 'en'], lang), lang };
    for (const take of ['', '-b']) {
        const r = await narrateBlocks([l.text], {
            engine: 'gemini', voice, gemini, apiKey: KEY, freeKey: '', cache: null, concurrency: 1,
            onIssue: (m) => console.log(`  ⚠ ${l.id}: ${m}`),
            afterGemini: (x) => { cost += geminiCost(gemini.model, x.inTokens || 0, x.outTokens || 0); },
        });
        writeFileSync(join(out, `${l.id}${take}.wav`), Buffer.from(await pcmToWav(r.pcm, RATE).arrayBuffer()));
        console.log(`${l.id}${take}: ${(r.pcm.length / RATE).toFixed(2)} с`);
    }
}
writeFileSync(join(out, 'cost.txt'), `${cost.toFixed(4)}\n`);
console.log(`Цена: ${cost.toFixed(4)} $ (${lines.length} изречения × 2 записа)`);
