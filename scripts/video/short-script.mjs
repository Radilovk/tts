// A Short's own script (make-video.mjs --format short): one striking, sourced fact told in under a
// minute — the hook in the first sentence, the evidence, the turn, a closing question. Written in
// Bulgarian like the films (the author approves it in the app; the video is made from its translation).

export const SHORT_CHARS = 900;          // ~50–55 s of narration (15 characters a second)
export const SHORT_MAX = 1100;           // a given text is cut at a paragraph past this
export const SHORT_END = 0.8;            // seconds after the last word (a film has 2.5: soften.mjs TAIL); a Short loops

export const SHORT_RULES = `Пишеш сценарий за YouTube Short — вертикално видео под една минута, разказано от глас. Целта е зрителят да НЕ превърти: брутално, силно, разбиващо представите — и всичко вярно.
Дължина: 700–950 знака (около 50 секунди), 5–7 кратки абзаца, всеки абзац 1–2 изречения.
Един Short е една промяна в това, което зрителят вярва: вярата, въпросът, доказателството, смисълът.
Структура:
1. КУКА (първото изречение, до 12 думи) — вярата: удар по нещо, което зрителят прави или вярва, с най-шокиращия проверен факт или число — веднага, без увод („Знаете ли…“, „Днес ще…“, „Представете си…“ — забранено). Пример за сила: „Две пръчици IQOS и венозният ти кислород пада с една трета.“ Друга силна форма: „Всички казват X. Изследванията показват обратното.“ — само ако изследването е в материала.
2. ВЪПРОСЪТ (второто изречение): обещание, без да издава отговора, което се изплаща чак в края („Но най-лошото не е това.“, „И причината не е тази, която мислиш.“).
3. ДОКАЗАТЕЛСТВОТО: кой го е измерил, на колко хора, какво точно — с думи, без препратки. Числата с контраст: „от 71 на 46 процента“, „три пъти повече“.
4. СМИСЪЛЪТ: защо популярната представа е грешна (или защо странното е вярно) — механизмът, казан като образ, който се вижда („мазнините не изгарят — тялото гаси печката“).
5. ФИНАЛ: изплащане на обещанието и едно остро изречение, което връща към куката (видеото се върти в кръг) или пита зрителя нещо лично. Без „абонирайте се“, без „в следващото видео“.
Стил:
- Всяко изречение носи нов удар; нито едно не е пълнеж. Ритъм: кратко, кратко, по-дълго. Силни глаголи, конкретни неща, второ лице („ти“).
- Без омекотяване („може би“, „някои смятат“, „интересно е“) — освен истинската уговорка, казана веднъж и кратко („Засега — само при мишки.“).
Правила:
- Нищо измислено: само факти от дадения материал или общоприети научни факти. Шокът идва от истината, не от преувеличението.
- Числото пази точния си смисъл: каквото е измерено, това се казва („венозен кислород“, не „кислород в кръвта“; „при мишки“, не „при хората“). Заглавието и куката не обещават повече, отколкото разказът дава.
- Без съвети за лечение и дозировки.
- Изреченията са за слух: кратки, конкретни; без скоби, без списъци.`;

// How a Short is shot (the scene editor, make-video.mjs): fast, close, physical — a new picture every few
// seconds, the strongest image first. And how it is cut (assemble.mjs rules) and read (the voice).
export const SHORT_DIRECTION = `
THIS IS A VERTICAL SHORT (under a minute, phone screen), not a calm documentary. It must grab in the first second and never let go:
- The FIRST scene is the most striking, physical image of the whole Short (a face, a body, a hand doing the thing, the substance itself) — never a landscape or an establishing shot.
- Prefer close, intense, moving pictures: faces with emotion, hands, bodies, the object itself filling the frame, motion and contrast. Avoid wide calm views, generic offices, people smiling at laptops, abstract graphics.
- Each scene's visual must hit the CONCRETE thing the line says (the cigarette, the artery, the scale, the plate), so the eye understands without the sound.
- Show WHAT the line is about, never WHERE it happened: for "Stanford tested seven fitness trackers" the picture is fitness trackers on wrists, not the campus; for "scientists measured almonds" it is almonds. No "subject" for a university, city, journal, company or event behind a study; a subject only for the thing itself (a product, a substance, an organ, a person).
- Never the same object in two scenes in a row (not three bathroom scales): every scene a different concrete image and different queries — this overrides "reuse the same terms".
- Scenes may be short (one sentence each, even 2–4 s); the film will cut inside a scene every ~3 s, so ask for subjects that have several different clips in a library.`;
export const SHORT_RULES_CUT = { maxPhoto: 3, maxClip: 3.5, minShot: 1.6, alike: 0.72 };   // (alike: two pictures closer than this are a repeat)
// (a style line goes into the voice prompt cut at 160 characters with the closing rule: edit.mjs closingStyle)
export const SHORT_VOICE = {
    bg: 'напрегнат документален глас на кратко видео: бързо темпо, твърд удар върху числата и контрастите',
    en: 'intense documentary voice of a short video: fast pace, hard stress on numbers and contrasts',
};

// → { title, text }
export async function writeShort({ topic, material = '', generate, parseJson, apiKey, spokenRules = '', channel = '' }) {
    const r = await generate({
        apiKey, task: 'write', json: true, maxTokens: 8192, what: 'сценарий за Short',
        system: `${SHORT_RULES}\n${channel}\n${spokenRules}\nВърни JSON: {"title": "заглавие до 55 знака, на български: шокиращият факт с конкретното число, точен по смисъл", "text": "абзаците, разделени с празен ред"}`,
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
