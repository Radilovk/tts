// The approved script in the video's main language (English for the international channel):
// translated FREELY, paragraph by paragraph, as a native narrator would write it — not sentence
// for sentence under a time budget like a dub. The voice, the shots, the captions and the title
// are then made from this text; the author's Bulgarian original stays for the Bulgarian track
// (dub.mjs uses its wording wherever it fits).
//
// → { paras, title }  — the same number of paragraphs, in the same order

const NAMES = { en: 'English', de: 'German', es: 'Spanish', fr: 'French' };
const SPOKEN = {
    en: 'Written to be read aloud: numbers, years and units as a narrator says them ("nineteen fourteen", "twenty-five percent", "five hundred milligrams"); no symbols, no abbreviations, no brackets, no headings or lists.',
};

function systemFor(lang, category) {
    const L = NAMES[lang] || lang;
    return `You are the translator and voice editor of a documentary YouTube channel. You receive the author's approved script in Bulgarian and write it in ${L} for the narrator.
- Write as a native ${L} science documentary would: natural, vivid, rhythmic; idioms and sentence structure of ${L}, not of Bulgarian. Similar length.
- Keep the author's voice, opinions, emphasis, examples and the order of ideas. Every fact, name, number and nuance stays; add nothing, drop nothing.
- Keep the plain wording for a broad audience: never make the text more technical than the original; where the original describes what something does in everyday words, do not replace it with the scientific name.
- The script is a chain of turns in what the viewer believes: the belief they recognise, the question, the proof, why it is so. Keep that order exactly — an answer is never hinted at before its question — and keep the rhetoric: the held silence of an open question, the line worth repeating, and the ending (the sharp question to the viewer, the invitation to share it with a specific person, to subscribe for the next unravelling, to suggest the next topic). Render them as a native English narrator would say them — not word for word.
- ${SPOKEN[lang] || 'Numbers and units as spoken words; no symbols.'}
- Names of people, places and studies in their usual ${L} form.${category === 'health' ? `
- Health content: keep every hedge and every statement of evidence strength exactly ("studies suggest", "in mice", "one small trial", "not proven"); never make a claim stronger than the original; no advice the original does not give.` : ''}
- Exactly one ${L} paragraph for each numbered Bulgarian paragraph, in the same order.
Return only JSON: {"paragraphs": ["…", "…"]}`;
}

export async function translateScript({ paras, title, lang = 'en', category = '', generate, parseJson, apiKey, log = () => {}, model = 'gemini-4-hydrogen' }) {
    const out = new Array(paras.length);
    // ~6000 characters a request, whole paragraphs; the previous paragraph as context
    const chunks = [];
    for (let i = 0, n = 0, a = 0; i <= paras.length; i++) {
        if (i === paras.length || (n && n + paras[i].length > 6000)) { if (a < i) chunks.push([a, i]); a = i; n = 0; }
        if (i < paras.length) n += paras[i].length;
    }
    const sys = systemFor(lang, category);
    const t0 = Date.now();
    let i = 0;
    await Promise.all(Array.from({ length: Math.min(4, chunks.length) }, async () => {
        while (i < chunks.length) {
            const [a, b] = chunks[i++];
            const prompt = `${a > 0 ? `(Context — the paragraph before, already translated elsewhere: ${paras[a - 1].slice(0, 600)})\n\n` : ''}Translate these ${b - a} paragraphs:\n\n${paras.slice(a, b).map((p, k) => `${k + 1}. ${p}`).join('\n\n')}`;
            let ok = false;
            for (let attempt = 0; attempt < 3 && !ok; attempt++) {
                let arr = null;
                try {
                    const r = await generate({ apiKey, task: 'translate', model, system: sys, prompt, json: true, maxTokens: 32768, what: `сценарий ${lang} ${a + 1}–${b}` });
                    arr = parseJson(r.text).paragraphs;
                } catch (e) { log(`  превод ${lang} ${a + 1}–${b}: ${e.message} — опитвам отново`); continue; }
                if (Array.isArray(arr) && arr.length === b - a && arr.every((x) => typeof x === 'string' && x.trim())) {
                    arr.forEach((x, k) => { out[a + k] = x.replace(/\s+/g, ' ').trim(); });
                    ok = true;
                } else log(`  превод ${lang} ${a + 1}–${b}: ${Array.isArray(arr) ? arr.length : 0} вместо ${b - a} абзаца — опитвам отново`);
            }
            if (!ok) throw new Error(`Преводът на сценария (${lang}) не върна същия брой абзаци.`);
        }
    }));
    let t = title;
    try {
        const r = await generate({
            apiKey, task: 'translate', model, json: true, maxTokens: 4096, what: `заглавие ${lang}`,
            system: `Write the ${NAMES[lang] || lang} YouTube title for a documentary whose Bulgarian title is given, using the opening of the ${NAMES[lang] || lang} script for context. The same force and the same form: a title that accuses stays an accusation, with the subject's everyday name first and the viewer among the deceived ("DETOX - The Lie We All Believed"), never turned into an explanation or a polite question. Said as people of that language say it, at most 60 characters, nothing the video does not deliver. Return only JSON {"title": "…"}.`,
            prompt: `Bulgarian title: ${title}\n\nOpening: ${out.slice(0, 2).join(' ').slice(0, 1200)}`,
        });
        const j = parseJson(r.text);
        if (j.title) t = String(j.title).replace(/\s+/g, ' ').trim().slice(0, 100);
    } catch (e) { log(`  заглавието не се преведе (${e.message})`); }
    log(`Сценарий на ${NAMES[lang] || lang}: ${out.length} абзаца, ${out.reduce((s, p) => s + p.length, 0)} знака (${Math.round((Date.now() - t0) / 1000)} с) — „${t}“`);
    return { paras: out, title: t };
}
