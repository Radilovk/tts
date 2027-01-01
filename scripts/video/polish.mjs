#!/usr/bin/env node
// A script written in English (by hand, its facts checked) said in Bulgarian by the model: one request, the same
// paragraphs in the same order. What the text says is not its to change — a paragraph count that differs is an error,
// so nothing can be dropped or merged unseen. PAID (a few cents).
//   GEMINI_API_KEY=… node --no-warnings scripts/video/polish.mjs <script.en.txt> --out <dir>
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
globalThis.window ??= globalThis;
globalThis.localStorage ??= { getItem: () => null, setItem() {} };
const { generate, parseJson, SPOKEN_RULES } = await import('../../js/writer.js');

export const paragraphs = (t) => String(t || '').trim().split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
const isPause = (p) => /^…(?:!|~{1,2})?$/.test(p);
export const RETELL = `Ти си български разказвач на документални филми и писател с ухо за живата реч. Получаваш готов разказ на английски. Разкажи го на български така, сякаш е измислен на български: не превеждай изреченията, а казвай същото, както би го казал добър разказвач на приятел — с нашите думи, нашия словоред и нашите изрази, със същата ирония и същия ритъм. Образ, който на български би нарисувал друга картина, се сменя с наш или с просто изречение. Дума, която у нас значи друго, се сменя с това, което хората у нас казват и разбират веднага: „soda“ е подсладена напитка, не газирана вода; храната не „се преполовява“ в стомаха, а го напуска за толкова време. Ако някой чуе само едното изречение, пак знае кой какво прави и за какво се говори.
Съдържанието е готово и проверено: всеки факт, число, име, уговорка и редът им остават; нищо не се добавя, нищо не се издава по-рано. Дума, която се връща по-късно (следа), и по-късно е същата дума.

${SPOKEN_RULES}`;
const SYSTEM = `${RETELL}

За всеки номериран абзац — точно един български, в същия ред. Върни само JSON: {"title": "заглавието на български", "paragraphs": ["…"]}`;

export async function polish(text, { title = '', ask }) {
    const all = paragraphs(text), said = all.filter((p) => !isPause(p));
    const r = await ask({ system: SYSTEM, prompt: `${title ? `ЗАГЛАВИЕ: ${title}\n\n` : ''}${said.map((p, i) => `${i + 1}. ${p}`).join('\n\n')}`, json: true, task: 'edit', maxTokens: 49152, what: 'на български' });
    const d = parseJson(r.text), got = Array.isArray(d.paragraphs) ? d.paragraphs.map((p) => String(p).replace(/\s+/g, ' ').trim()) : [];
    if (got.length !== said.length || got.some((p) => !p)) throw new Error(`Върнати са ${got.length} абзаца вместо ${said.length} — текстът не се ползва.`);
    let i = 0;
    return { title: String(d.title || '').trim(), text: all.map((p) => (isPause(p) ? p : got[i++])).join('\n\n') };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
    const file = process.argv[2], o = process.argv.indexOf('--out'), out = o > 0 ? process.argv[o + 1] : 'out';
    const t = process.argv.indexOf('--title');
    const { costMeter } = await import('./cost.mjs');
    const { setUsageHook, setWriterLog } = await import('../../js/writer.js');
    const m = costMeter();
    setWriterLog((x) => console.log(`  · ${x}`));
    setUsageHook(m.hook);
    mkdirSync(out, { recursive: true });
    try {
        const r = await polish(readFileSync(file, 'utf8'), { title: t > 0 ? process.argv[t + 1] : '', ask: (q) => generate({ apiKey: process.env.GEMINI_API_KEY, model: 'gemini-4-hydrogen', ...q }) });
        writeFileSync(join(out, 'script.txt'), `${r.text}\n`);
        writeFileSync(join(out, 'script-title.txt'), `${r.title}\n`);
        console.log(`${r.title}: ${r.text.length} знака`);
    } finally { writeFileSync(join(out, 'cost.txt'), m.total().toFixed(3)); }
}
