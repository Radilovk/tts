// A Short's own script (make-video.mjs --format short): one striking, sourced fact told in under a
// minute — the hook in the first sentence, the evidence, the turn, a closing question. Written in
// Bulgarian like the films (the author approves it in the app; the video is made from its translation).

export const SHORT_CHARS = 900;          // ~50–55 s of narration (15 characters a second)
export const SHORT_MAX = 1100;           // a given text is cut at a paragraph past this
export const SHORT_END = 0.8;            // seconds after the last word (a film has 2.5: soften.mjs TAIL); a Short loops

export const SHORT_RULES = `Пишеш сценарий за YouTube Short — вертикално видео под една минута, разказано от глас.
Дължина: 700–950 знака (около 50 секунди), 4–6 кратки абзаца, всеки абзац 1–2 изречения.
Структура:
1. Първото изречение е куката: най-изненадващият проверен факт или число, казан веднага, без увод („Знаете ли…“, „Днес ще…“ — забранено).
2. Доказателството: откъде е фактът (какво изследване, на колко хора, какво е измерено) — с думи, без препратки.
3. Обратът: защо популярната представа е подвеждаща, какво всъщност се случва (механизъм, не лозунг).
4. Финал: едно остро изречение-въпрос, който кара зрителя да коментира. Без „абонирайте се“, без „в следващото видео“.
Правила:
- Нищо измислено: само факти от дадения материал или общоприети научни факти. Ако данните са слаби или само при животни — кажи го с едно изречение.
- Шокиращо, но вярно: заглавието и куката не обещават повече, отколкото разказът дава.
- Без съвети за лечение и дозировки.
- Изреченията са за слух: кратки, конкретни, с глаголи; без скоби, без списъци.`;

// → { title, text }
export async function writeShort({ topic, material = '', generate, parseJson, apiKey, spokenRules = '', channel = '' }) {
    const r = await generate({
        apiKey, task: 'write', json: true, maxTokens: 8192, what: 'сценарий за Short',
        system: `${SHORT_RULES}\n${channel}\n${spokenRules}\nВърни JSON: {"title": "заглавие до 70 знака, на български, с конкретното число или факт", "text": "абзаците, разделени с празен ред"}`,
        prompt: material ? `Тема: ${topic}\n\nМатериал (проверени източници):\n${material}` : `Тема: ${topic}`,
    });
    const d = parseJson(r.text) || {};
    const text = String(d.text || '').replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim();
    if (text.length < 200) throw new Error('Сценарият за Short излезе празен или твърде кратък.');
    return { title: String(d.title || '').trim().slice(0, 100), text };
}

// A given text for a Short: whole paragraphs up to SHORT_MAX characters (at least the first one)
export function cutShort(paras, max = SHORT_MAX) {
    const keep = [];
    let n = 0;
    for (const p of paras) { if (keep.length && n + p.length > max) break; keep.push(p); n += p.length; }
    return keep;
}
