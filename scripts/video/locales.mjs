// Every language a viewer may see the film in: titles and descriptions of the film and its Shorts in
// the languages YouTube dubs English into (and a few more big ones), so each viewer finds and reads
// it in their own language. YouTube's codes (es-US, iw, pt = Brazil) match the rows of Studio →
// Languages, where the auto-dubbed audio drafts are.
//
// localize(): the hook, the title, the chapter titles and the Shorts' texts translated in a few cheap
// Flash requests (~0,02 $ a film). The fixed lines (labels, the AI note) come from video/locales.json.

import { readFileSync } from 'node:fs';

const T = JSON.parse(readFileSync(new URL('../../video/locales.json', import.meta.url), 'utf8'));
export const LABELS = T.labels;
export const NAMES = T.names;
// the locales besides the main language and Bulgarian (Bulgarian comes from the package itself)
export const LOCALES = Object.keys(LABELS).filter((l) => l !== 'en' && l !== 'bg');
export const label = (l) => LABELS[l] || LABELS[l.split('-')[0]] || LABELS.en;
// a description's last line: the subject's own hashtags, then "documentary" (YouTube shows the first three over the title)
export const hashtags = (l, own = '', last = label(l).tags) => [...new Set([...String(own || '').split(/[\s,]+/).filter((t) => /^#[^\s#]+$/.test(t)).slice(0, 3), ...String(last || '').split(' ')])].filter(Boolean).join(' ');

const SYSTEM = (codes) => `You localize a YouTube documentary's texts for viewers in other countries. The goal is reach and attention: each text must grip a native speaker as strongly as the original — idiomatic, punchy, the same shock and curiosity gap — never a word-for-word rendering, never weaker. Keep every number and fact exactly; add none. Keep proper names (product and brand names unchanged). A title that accuses stays an accusation in the same form (the everyday name first, then the lie everybody believed), never an explanation and never softened. Titles at most 60 characters, Shorts titles at most 45.
Languages (YouTube codes): ${codes.map((c) => `${c} = ${NAMES[c] || c}`).join(', ')}.
Return only JSON: {"<code>": {"title": "…", "hook": "…", "hashtags": "#… #…", "chapters": ["…"], "shorts": [{"title": "…", "line": "…"}]}, …} with every code, the chapters and shorts in the same number and order as given.`;

// { title, hook, chapters: [string], shorts: [{title, line}] } (in the main language) → { code: same shape }
export async function localize(src, { generate, parseJson, apiKey, model = 'gemini-3.8-flash', log = () => {}, codes = LOCALES, per = 6 } = {}) {
    if (!src?.title) return {};
    const groups = [];
    for (let i = 0; i < codes.length; i += per) groups.push(codes.slice(i, i + per));
    const prompt = `Title: ${src.title}\n\nHook (the description's opening):\n${src.hook || ''}\n\nHashtags (as people of each country write them): ${src.hashtags || ''}\n\nChapters:\n${(src.chapters || []).map((c, i) => `${i + 1}. ${c}`).join('\n')}\n\nShorts:\n${(src.shorts || []).map((s, i) => `${i + 1}. title: ${s.title} | line: ${s.line}`).join('\n')}`;
    const out = {};
    await Promise.all(groups.map(async (g) => {
        for (let attempt = 0; attempt < 2; attempt++) {
            try {
                const r = await generate({ apiKey, task: 'translate', model, system: SYSTEM(g), prompt, json: true, maxTokens: 32768, what: `езици ${g.join(',')}` });
                const j = parseJson(r.text);
                for (const c of g) {
                    const x = j?.[c];
                    if (!x?.title) continue;
                    out[c] = {
                        title: String(x.title).slice(0, 100), hook: String(x.hook || ''), hashtags: String(x.hashtags || ''),
                        chapters: (src.chapters || []).map((c0, i) => String(x.chapters?.[i] || c0)),
                        shorts: (src.shorts || []).map((s0, i) => ({ title: String(x.shorts?.[i]?.title || s0.title).slice(0, 90), line: String(x.shorts?.[i]?.line || s0.line) })),
                    };
                }
                if (g.every((c) => out[c])) return;
            } catch (e) { log(`  езици ${g.join(',')}: ${e.message}`); }
        }
    }));
    log(`Езици за YouTube: ${Object.keys(out).length} от ${codes.length}`);
    return out;
}

// A description: the title line, the hook, the chapters, the sources (the same list everywhere),
// the AI note and where the footage credits are; at most 4900 characters
export function describe(l, { title, hook, chapters = [], times = [], sources = '', credits = '', music = '', hashtags: own = '' }) {
    const L = label(l);
    const ch = chapters.length >= 3 ? `\n\n${L.chapters}:\n${chapters.map((c, i) => `${times[i]} ${c}`).join('\n')}` : '';
    const head = `${title}\n\n${hook}${ch}`;
    const tail = `\n\n${L.ai}${music ? `\n${music}` : ''}\n\n${credits || L.credits}\n\n${hashtags(l, own)}\n`;
    let src = sources ? `\n\n${L.sources}:\n${sources}` : '';
    while (head.length + src.length + tail.length > 4900 && src.includes('\n')) src = src.slice(0, src.lastIndexOf('\n'));
    return `${head}${src}${tail}`.slice(0, 4900);
}
