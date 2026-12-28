// The writer: a Gemini text model writes the narration before it is voiced.
//   mode 'topic'   — only a topic or a line of thought is given; the text is written from it
//   mode 'rewrite' — a source text is given; it is retold following the scenario
// Both follow the scenario (js/scenario.js, editable) and aim at its length (≥ 25 000
// characters). Models write far shorter than asked when asked for everything at once,
// so the text is written in parts: first a plan (the scenario's acts, each with its
// share of the length and, for a topic, checked facts from Google Search), then each
// act in turn, with the end of the text so far, so it reads as one story. Short acts
// are expanded until the whole reaches the length.
// Works in the browser and in Node (scripts/narrate.mjs --topic / --rewrite).

import { fetchJson, withRetry } from './engines.js';
import { SCENARIO } from './scenario.js';

const BASE = 'https://generativelanguage.googleapis.com/v1beta';

// Words written alike and said with another stress for another meaning, as they show up in a
// documentary: the voice can take the wrong one. The editor is told which of them a piece holds
// (no extra call) and rewords where the sense could slip (SPOKEN_RULES, editForVoice).
export const HOMOGRAPHS = [
    ['пара', 'па̀ра (водна) и пара̀ (монета)'], ['вълна', 'въ̀лна (на овца) и вълна̀ (на водата, звукова)'],
    ['коса', 'ко̀са (на главата) и коса̀ (сечиво)'], ['среда', 'срѐда (околна) и среда̀ (сряда)'],
    ['гласи', 'гла̀си (гласове) и гласѝ (казва)'], ['броят', 'бро̀ят (числото) и броя̀т (те броят)'],
    ['замък', 'за̀мък (крепост) и замъ̀к (ключалка)'], ['атлас', 'а̀тлас (книга) и атла̀с (плат)'],
    ['права', 'пра̀ва (правата на човека) и права̀ (права линия)'], ['полета', 'по̀лета (ниви) и полѐта (полетът)'],
    ['вреди', 'врѐди (вредите) и вредѝ (то вреди)'], ['води', 'во̀ди (водите) и водѝ (води до)'],
    ['мисли', 'мѝсли (мислите) и мислѝ (той мисли)'], ['пила', 'пѝла (тя е пила) и пила̀ (сечиво)'],
    ['реди', 'рѐди (редове) и редѝ (подрежда)'],
];
const HOMO_RE = new RegExp(`(?<![а-яѝ])(${HOMOGRAPHS.map(([w]) => `${w}(?:та)?`).join('|')})(?![а-яѝ])`, 'giu');
// the homographs a text holds (distinct, as written)
export function homographs(t) {
    const found = String(t).match(HOMO_RE) || [];
    return [...new Set(found.map((x) => x.toLowerCase()))];
}
const homoNote = (words) => HOMOGRAPHS.filter(([w]) => words.some((x) => x === w || x === `${w}та`)).map(([, d]) => d).join('; ');

// How a text must be written so a voice reads it smoothly (Chirp 3 HD / Azure read
// exactly what they get: an abbreviation, a bracket or a symbol breaks the melody).
export const SPOKEN_RULES = `ПРАВИЛА ЗА ЗАПИС ЗА ГЛАС
Главното: слушателят чува всяко изречение веднъж, не вижда текста и не може да се върне. Синтезираният глас изговаря всичко написано, дума по дума, без да разбира смисъла. Правилата са по важност; при съмнение по-горното печели.

1. Разбира се от първото чуване. Изречението има ясен подлог и сказуемо; повечето са между десет и двадесет и две думи. Дългото изречение с няколко подчинени части става две или три; подчинено изречение не се влага в друго. Пояснението е отделно изречение или се вплита със запетаи, никога в скоби или между тирета. Нищо не се недоизказва: глаголът има допълнението си („изпразват червата си“, не „изпразват се“), сравнението казва с какво се сравнява, „това“ и „той“ сочат нещо от предишното изречение. Всяко изречение следва от предишното: ново нещо не се появява, без да е казано откъде идва. Образ, който слушателят никога не е срещал („тиня в кръвта“, предмет, който „сменя дрехите си“), се заменя с прякото твърдение. Кратко изречение след по-дълго носи акцента. Пунктуацията е интонацията: точка за завършена мисъл, запетая за кратка пауза, многоточие рядко; удивителни рядко.

2. Гласът го чете еднозначно. Гласът не вижда ударението, а избира. Думи, които се пишат еднакво, а с друго ударение значат друго (${HOMOGRAPHS.map(([, d]) => d).join('; ')}), се избягват: заменят се с еднозначна дума („пара“ → „водна пара“ или „монета“, „среда“ → „околна среда“ или „сряда“, „води до“ → „довежда до“, „мисли“ → „мислите му“ или „смята“) или изречението се пише така, че грешното четене да е невъзможно — съседна дума, която иска едното значение („той мисли, че“). Същото за всяка такава дума извън списъка. Чуждите имена — на кирилица, както се произнасят на български (Хелмхолц, Кахнеман, НАСА, ЦЕРН); утвърдени абревиатури, които се казват по букви, остават (ДНК, САЩ).

3. Звучи по български. Естествен, жив български, разказан на слушател, не на читател — не превод: без калки от английски, научните и медицинските понятия с утвърдените им български имена. Числата в правилния род и число („два неврона“, „две клетки“, „три цяло и пет“, „една трета“). Пряката реч се вплита в изречението („казва той“), без тире в началото на реда. Изречения подред не започват с едно и също „и“ или „но“. Емоцията идва от думите и ритъма, не от указания.

4. Нищо не се чете погрешно (механичното — програмата също го проверява, но текстът трябва да излезе чист):
- Само изречения в абзаци; всеки абзац завършва с точка, въпрос или удивителна. Без заглавия, списъци, номерации, таблици, Markdown, емоджита, бележки и указания в скоби — те биха се прочели на глас. Единственото позволено указание е отделен абзац само с „…“ (пауза за размисъл: тишина, картината застива и бавно гасне) или „…!“ (пауза-акцент: картината спира рязко и предходното изречение се изписва на екрана — само след кратко изречение до четиринадесет думи); не се чете.
- Всички числа с думи; години и дати изцяло („през хиляда деветстотин осемдесет и шеста година“, „на четвърти юли“); векове с думи, без римски цифри. Много големи и много малки числа се закръгляват; формулите се описват с думи.
- Без съкращения („тоест“, „например“, „и така нататък“, „век“, „година“, „милиона“, „професор“, „доктор“), без символи и мерни знаци („процента“, „градуса по Целзий“, „километра“, „милиграма“; „=“, „+“, „~“, „/“, „&“ с думи), без латиница, без наклонени черти и тирета вместо запетая.
- Без препратки към литература, години в скоби и адреси.`;
// Each task gets the model that fits it (Google's guidance, docs/choosing-a-model):
//   plan  — the story's structure and its facts (with Google Search): the deepest
//           reasoning for science and knowledge work — Gemini 4 Neon, thinking high;
//   write — the acts: long, precise, vivid prose by the plan — Neon as well;
//   edit  — the same text in a form for the voice (rules only, no new content) —
//           Gemini 4 Hydrogen (frontier class, fewer invented claims), thinking medium.
// The list is tried in order: a model the key cannot use (Neon needs the paid tier, a
// model missing for the key) gives way to the next one and is not asked again this session.
// Each task goes to the model that does it best for the least money (Gemini 4, per 1M
// tokens, output incl. thinking: Neon $3/$15 — deep reasoning, science, knowledge work;
// Hydrogen $1.50/$7.50 — fast, cheap, 5× fewer invented claims than 3.8 Flash). Where the
// quality matters and the output is small (so the price gap is pennies), the better model
// (Neon) is used; where the work is mechanical or high-volume, the cheaper one (Hydrogen).
//   plan   — small JSON, but sets the depth of the whole story: Neon, high
//   write  — the narration itself, the thing that must be deep and true: Neon, medium
//            (Neon for the quality — ≈ $0.15–0.30 over Hydrogen per video, negligible; medium,
//            not high, so it is not needlessly slow — high stays for the plan and the scenes)
//   edit   — reshape the same text for the voice, no new content, runs on the WHOLE text:
//            Hydrogen (mechanical, high-volume → the cheaper model), medium
//   scenes — what each shot shows + visual metaphors, needs the whole narrative: Neon, high
//   look   — judge which thumbnail fits a sentence; perception, many calls, tiny output:
//            Hydrogen, low thinking (speed and cost; the extra depth buys nothing here)
export const TASKS = {
    plan: { models: ['gemini-4-neon', 'gemini-4-hydrogen', 'gemini-3.8-flash'], thinking: 'medium', label: 'план' },
    write: { models: ['gemini-4-neon', 'gemini-4-hydrogen', 'gemini-3.8-flash'], thinking: 'medium', label: 'писане' },
    edit: { models: ['gemini-4-hydrogen', 'gemini-3.8-flash'], thinking: 'medium', label: 'редакция' },
    // scenes: structured English JSON — Flash (0.75/3.75 $ per 1M until 2027, 4x below Neon); Neon was
    // the largest cost of a 40-min test video (~1.40 $)
    scenes: { models: ['gemini-3.8-flash', 'gemini-4-hydrogen', 'gemini-4-neon'], thinking: 'medium', label: 'сцени' },
    look: { models: ['gemini-4-hydrogen', 'gemini-3.8-flash'], thinking: 'low', label: 'подбор на кадър' },
    // translation: little thinking — a dub's Flash spent its whole output budget thinking and the
    // JSON came back cut off
    translate: { models: ['gemini-3.8-flash', 'gemini-4-hydrogen'], thinking: 'low', label: 'превод' },
    // find: free-licensed pictures on the web, through Google Search (video: sources.mjs verifies each licence)
    find: { models: ['gemini-3.8-flash', 'gemini-4-hydrogen'], thinking: 'low', label: 'търсене на кадри' },
};
export const WRITER_FALLBACK = 'gemini-4-hydrogen';
const unusable = new Set();     // models this key cannot use (this session)
let listed = null;              // the models the key lists (null = unknown)

async function listModels(apiKey) {
    if (listed) return listed;
    try {
        const data = await fetchJson(`${BASE}/models?pageSize=500&key=${encodeURIComponent(apiKey)}`, {}, 20000);
        listed = new Set((data.models || []).filter((m) => (m.supportedGenerationMethods || []).includes('generateContent')).map((m) => m.name.replace('models/', '')));
    } catch {
        listed = new Set();
    }
    return listed;
}

// The models to try for a task, best first (an explicit model — e.g. --model — goes first)
async function modelsFor(apiKey, task, override = '') {
    const all = await listModels(apiKey);
    let list = TASKS[task]?.models || TASKS.write.models;
    if (all.size) {
        const known = list.filter((m) => all.has(m));
        if (known.length) list = known;
    }
    list = list.filter((m) => !unusable.has(m));
    if (override) list = [override, ...list.filter((m) => m !== override)];
    return list.length ? list : [WRITER_FALLBACK];
}

// The model a task would use now (shown to the user; kind 'flash'/'pro' kept for old calls)
export async function pickWriterModel(apiKey, task = 'write') {
    return (await modelsFor(apiKey, TASKS[task] ? task : 'write'))[0];
}

// A refusal that means "this key cannot use this model (today)", not "try again in a moment".
// Every free-tier 429 names "FreeTier" in its quota id, the per-MINUTE one too: that alone
// is no refusal — it was read as one, and a free key was dropped for the whole run at the
// first burst of requests (and the paid key paid instead). Refused: a model with no free
// quota at all ("limit: 0", paid tier only) or this model's DAILY quota spent (PerDay).
function modelRefused(e) {
    const t = `${e.message} ${e.raw || ''}`;
    if (e.status === 403 || e.status === 404) return true;
    // (every 429 says "check your plan and billing details": only limit 0 or a daily quota is a refusal;
    // a per-minute limit is waited out — retryAfter)
    if (e.status === 429 && /limit:\s*0\b|PerDay|only available (?:on|for|with) (?:the )?paid/i.test(t)) return true;
    return e.status === 400 && /model|not (found|supported)|unsupported/i.test(t) && !/think/i.test(t);
}

// The text of one streamed chunk, exactly as sent: NOT trimmed — a chunk often begins or ends
// with the space between two words, and trimming it glued the words together ("излиза на
// самата" became "излизана самата"). The whole answer is trimmed
// once, at the end.
function textOf(data) {
    const parts = data?.candidates?.[0]?.content?.parts || [];
    return parts.filter((p) => !p.thought && typeof p.text === 'string').map((p) => p.text).join('');
}

// Thinking is left on, at the level the task needs (see TASKS); thought summaries are
// streamed too (includeThoughts), so a long think is visible and never mistaken for a
// stalled request. A model that does not take a thinking level is asked without it.
const noThinkingLevel = new Set();
// Pictures in a request (choosing shots from thumbnails) are sent at LOW media resolution: Gemini 3+
// counts a picture at up to ~1 100 tokens by default and ~280 at low — a thumbnail needs no more
// (a footage check of 50 shots cost 0.60 $, nearly all of it pictures). A model that does not take
// the setting is asked without it.
const noMediaRes = new Set();

// Every request is timed in the app's diagnostics (Настройки → Диагностика), so a slow
// answer shows its real cause: the model, a retry, a 429, a stall.
let logFn = null;
export function setWriterLog(fn) { logFn = fn; }
// Every request that may be billed, for a cost count: ({ model, apiKey, inTokens, outTokens,
// searches, estimated }) => void — `estimated`: cut off or timed out once sent (Google may bill it;
// its size guessed from what was sent and what had arrived)
let usageFn = null;
export function setUsageHook(fn) { usageFn = fn; }
const log = (m) => { try { logFn?.(m); } catch {} };

const FIRST_MS = 150000;    // until the first chunk (a deep think may take a while)
const IDLE_MS = 60000;      // between chunks: nothing for this long means the request is stuck
const TOTAL_MS = 600000;

function httpError(status, data) {
    const msg = data?.error?.message || `HTTP ${status}`;
    const raw = msg + ' ' + JSON.stringify(data?.error?.details || []);
    // The seconds Google asks to wait (a per-minute limit): withRetry waits exactly that long
    const after = raw.match(/"retryDelay":\s*"([\d.]+)s"/) || raw.match(/retry in ([\d.]+)\s*s/i);
    const e = Object.assign(new Error(status === 429 ? 'Достигнат лимит на заявките към Gemini. Опитвам отново…' : msg), {
        status, retryable: status === 429 || status >= 500, raw, retryAfter: after ? Math.ceil(Number(after[1])) : 0,
    });
    if (modelRefused(e)) e.retryable = false;     // "limit: 0" is no limit to wait out: next model at once
    return e;
}

// One streamed answer (server-sent events): the text arrives as it is written, so the
// progress shows real characters, and a stalled request is cut after IDLE_MS instead of
// waiting minutes for nothing. → { text, inTokens, outTokens, finish }
async function streamOnce(url, body, signal, onDelta, sent = {}) {
    const ctrl = new AbortController();
    const abort = () => ctrl.abort();
    signal?.addEventListener('abort', abort, { once: true });
    let idle = 0, why = '', reader = null;
    // Cut: abort the request and also release a read that is waiting (some streams do not
    // end on abort)
    const cut = (w) => { why = w; ctrl.abort(); reader?.cancel().catch(() => {}); };
    let got = false;
    const arm = () => { clearTimeout(idle); idle = setTimeout(() => cut('idle'), got ? IDLE_MS : FIRST_MS); };
    const total = setTimeout(() => cut('total'), TOTAL_MS);
    try {
        arm();
        sent.posted = true;
        const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ctrl.signal });
        if (!res.ok) {
            let data = null;
            try { data = await res.json(); } catch {}
            throw httpError(res.status, Array.isArray(data) ? data[0] : data);
        }
        reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = '', text = '', usage = {}, finish = '';
        const queries = new Set();
        for (;;) {
            const { value, done } = await reader.read();
            if (why) throw new DOMException('Cut', 'AbortError');
            if (done) break;
            got = true;
            arm();
            buf += dec.decode(value, { stream: true });
            let nl;
            while ((nl = buf.indexOf('\n')) >= 0) {
                const line = buf.slice(0, nl).trim();
                buf = buf.slice(nl + 1);
                if (!line.startsWith('data:')) continue;
                let d;
                try { d = JSON.parse(line.slice(5)); } catch { continue; }
                if (d.error) throw httpError(d.error.code || 500, d);
                const piece = textOf(d);
                if (piece) { text += piece; onDelta?.(text.length, false); }
                else if (d?.candidates?.[0]?.content?.parts?.some((p) => p.thought)) onDelta?.(text.length, true);
                if (d.usageMetadata) usage = d.usageMetadata;
                for (const q of d?.candidates?.[0]?.groundingMetadata?.webSearchQueries || []) queries.add(q);
                sent.text = text; sent.usage = usage;
                finish = d?.candidates?.[0]?.finishReason || finish;
            }
        }
        return { text: text.trim(), inTokens: (usage.promptTokenCount || 0) + (usage.toolUsePromptTokenCount || 0), outTokens: (usage.candidatesTokenCount || 0) + (usage.thoughtsTokenCount || 0), searches: queries.size, finish };
    } catch (e) {
        // (each error carries what was sent: a request cut off after it was sent may still be billed)
        if (signal?.aborted) throw Object.assign(new DOMException('Cancelled', 'AbortError'), { sent });
        if (e.name === 'AbortError') {
            throw Object.assign(new Error(why === 'idle' ? `Gemini не изпрати нищо ${(got ? IDLE_MS : FIRST_MS) / 1000} сек. — питам наново` : 'Gemini не отговори навреме — питам наново'), { status: 0, retryable: true, sent });
        }
        if (e.status) throw Object.assign(e, { sent });
        throw Object.assign(new Error((typeof navigator === 'undefined' || navigator.onLine) ? 'Мрежова грешка.' : 'Няма интернет връзка.'), { status: 0, retryable: true, sent });
    } finally {
        clearTimeout(idle);
        clearTimeout(total);
        signal?.removeEventListener('abort', abort);
    }
}

// the input tokens of a request, roughly: text ~4 characters a token; a picture 280 tokens at low
// media resolution, ~1 100 at full
function guessTokens(b) {
    const parts = [...(b.systemInstruction?.parts || []), ...(b.contents || []).flatMap((c) => c.parts || [])];
    const low = b.generationConfig?.mediaResolution === 'MEDIA_RESOLUTION_LOW';
    return parts.reduce((n, p) => n + (p.inline_data || p.inlineData ? (low ? 280 : 1100) : Math.ceil(String(p.text || '').length / 4)), 0);
}

// parts: the user's message as parts (text and inline images) instead of a prompt string
export async function generate({ apiKey, task = 'write', model: override = '', system, prompt, parts = null, search = false, json = false, maxTokens = 16384, signal, onDelta, what = '' }) {
    const level = TASKS[task]?.thinking || 'high';
    const pictures = !!parts?.some((p) => p.inline_data || p.inlineData);
    const body = (thinking, model) => ({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: parts || [{ text: prompt }] }],
        generationConfig: {
            temperature: json ? 0.6 : 0.85, maxOutputTokens: maxTokens,
            ...(json && !search ? { responseMimeType: 'application/json' } : {}),
            thinkingConfig: { includeThoughts: true, ...(thinking ? { thinkingLevel: level } : {}) },
            ...(pictures && !noMediaRes.has(model) ? { mediaResolution: 'MEDIA_RESOLUTION_LOW' } : {}),
        },
        ...(search ? { tools: [{ google_search: {} }] } : {}),
    });
    let lastErr = null;
    for (const model of await modelsFor(apiKey, task, override)) {
        const url = `${BASE}/models/${model}:streamGenerateContent?alt=sse&key=${encodeURIComponent(apiKey)}`;
        const name = `Gemini ${model} (${what || TASKS[task]?.label || task}${TASKS[task] ? `, мислене ${level}` : ''})`;
        let tries = 0;
        const send = (thinking) => withRetry(async () => {
            tries++;
            const t0 = Date.now();
            try {
                const b = body(thinking, model);
                const r = await streamOnce(url, b, signal, (n, thinkingNow) => onDelta?.(n, thinkingNow, model));
                log(`${name}: ${((Date.now() - t0) / 1000).toFixed(0)} сек., ${r.text.length} знака, ${r.outTokens} токена${r.searches ? `, ${r.searches} търсения` : ''}${tries > 1 ? `, опит ${tries}` : ''}`);
                try { usageFn?.({ model, apiKey, inTokens: r.inTokens || 0, outTokens: r.outTokens || 0, searches: r.searches || 0 }); } catch {}
                return { ...r, model };
            } catch (e) {
                // cut off or timed out after it was sent (not refused with an HTTP error): it may be billed
                const s = e.sent;
                if (s?.posted && !(e.status > 0)) {
                    const u = s.usage || {};
                    try { usageFn?.({ model, apiKey, estimated: true, inTokens: u.promptTokenCount || guessTokens(body(thinking, model)), outTokens: (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0) || Math.ceil((s.text || '').length / 3) }); } catch {}
                }
                log(`${name}: ${((Date.now() - t0) / 1000).toFixed(0)} сек. — ${e.message}`);
                throw e;
            }
        }, signal, 4);
        try {
            try {
                return await send(!noThinkingLevel.has(model));
            } catch (e) {
                if (pictures && !noMediaRes.has(model) && e.status === 400 && /media.?resolution/i.test(e.message + (e.raw || ''))) {
                    noMediaRes.add(model);
                    return await send(!noThinkingLevel.has(model));
                }
                // This model does not take a thinking level: ask once more without it
                if (noThinkingLevel.has(model) || e.status !== 400 || !/think/i.test(e.message + (e.raw || ''))) throw e;
                noThinkingLevel.add(model);
                return await send(false);
            }
        } catch (e) {
            if (e.name === 'AbortError' || !modelRefused(e)) throw e;
            unusable.add(model);
            log(`${model} не е достъпен с този ключ — минавам на следващия модел`);
            lastErr = e;
        }
    }
    throw lastErr || new Error('Няма достъпен модел за писане.');
}

export function parseJson(t) {
    const s = t.indexOf('{'), e = t.lastIndexOf('}');
    if (s < 0 || e <= s) throw new Error('Планът на текста не се получи.');
    return JSON.parse(t.slice(s, e + 1));
}

// Plain paragraphs for the ear: no Markdown, headings, lists or stage directions
export function cleanNarration(t) {
    return String(t || '')
        .replace(/\r/g, '')
        .replace(/^\s*#{1,6}\s+.*$/gm, '')
        .replace(/^\s*(?:\*\*)?(?:Пролог|Разгръщане|Откритие|Разширяване|Неочакван извод|Финал|Раздел \d+|Част \d+)(?:\*\*)?\s*[:.]?\s*$/gim, '')
        .replace(/^\s*\[[^\]]{0,60}\]\s*$/gm, '')          // [музика], [пауза]
        .replace(/\*\*([^*]+)\*\*/g, '$1').replace(/(^|\s)\*([^*\n]+)\*/g, '$1$2').replace(/__([^_]+)__/g, '$1')
        .replace(/^\s*(?:[-*•]|\d+[.)])\s+/gm, '')
        .replace(/[ \t]+/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

const len = (parts) => parts.reduce((a, p) => a + p.length, 0) + Math.max(0, parts.length - 1) * 2;

// The concreteness pass (scenario V6, section 1): finds the sentences that could stand unchanged
// in a video on another topic, the generic metaphors used as evidence and the banned clichés, and
// returns exact replacements — a concrete sentence from the anchors, or nothing (cut)
const SHARPEN = `Ти си безмилостен редактор на документален разказ за глас. Намираш изреченията, които отслабват текста:
- общи изречения, които биха стояли непроменени във видео на друга тема (пълнеж, обобщения, празни преходи);
- обща метафора вместо доказателство (река, океан, буря, танц, симфония, гоблен, пъзел), когато до нея няма конкретен факт;
- клишета: „представете си“ (без конкретна сцена след него), „истината е много по-сложна“, „ключът се крие в“, „нека се потопим“, „нека разгледаме“, „в заключение“, „както вече споменахме“, „удивителен танц“, „сложна симфония“, „в един свят, в който“, „но това не е всичко“, „отговорът може да ви изненада“, „невероятно“, „най-странното“;
- изречения, натъпкани с числа, години и имена — оставят се само тези, които носят причинната връзка;
- излишна терминология и подробности за обикновения зрител: научни названия на вещества, гени, ензими, рецептори, хормони и съединения, имена на изследвания, институти, списания и второстепенни учени, дози и низове от числа — когато не са ключовата дума на историята, замени ги с това, което правят или как изглеждат, с ежедневни думи (това не е нов факт);
- уговорки, натрупани без нужда, там където доказателството е силно;
- изгладени, заоблени изречения, типични за машинен текст: омекотен силен факт („известен ефект“, „може да“, „в някои случаи“, „умерено“, „от една страна… от друга“, „въпросът е сложен“), баланс заради баланса, низ от числа, в който пикът се губи — замени с острата версия от котвите: най-крайният верен факт, казан точно и без прилагателни;
- измислени подробности за реални хора: мисли, чувства, жестове, реплики и действия, които не са в котвите („не вярва на очите си“, „проверява отново“) — замени с документираното или махни;
- калка от английски: израз, преведен буквално, който българин не би казал, или научно понятие не с утвърденото му българско име („сърдечни пациенти“ вместо „сърдечно болни“, „медицинско изпитване“ вместо „клинично изпитване“); дай го по български;
- недоизказано или без опора: глагол без допълнението си, което променя смисъла („щом се изпразнят“ вместо „щом изпразнят червата си“), дума или образ, които се появяват от нищото, отрицание на нещо, което никой не вярва („не е тиня в кръвта“); кажи го пряко и пълно;
- увиснал факт: изречение или абзац, верен, но извън линията — не е котва на стъпало, нито част от отклонение, мост или досег с бита, и прекъсва мисълта между две части; махни го;
- абзац със съвети („какво да правите“): остави най-много едно изречение със следствието, останалото махни;
Мостовете на архитектурата и досезите с бита не са пълнеж и не се пипат: изреченията, които казват защо отиваме в друга област (конкретният въпрос), какво доказа отклонението за главната теза, и тези, които показват механизма в обикновен предмет от дома на зрителя.
- числа и твърдения без котва (популярна статистика без ясен източник) — махни ги или ги замени с котва.
За всяко такова изречение дай замяна: конкретно изречение от дадените котви (кой, къде, кога, какво измериха) в същия тон и на същото място в мисълта, или празен низ, ако изречението просто трябва да изчезне. Не измисляй факти извън котвите. Не пипай добрите изречения и абзаците само с „…“ (паузите). Най-много шестнадесет замени.
Правилата за запис за глас важат и за замените: числата с думи, без латиница, символи и скоби.
Върни само JSON: {"edits": [{"old": "точното изречение, копирано буква по буква", "new": "замяната или празно"}]}`;

export async function sharpen(text, anchors, anchorText, call) {
    const prompt = `КОТВИ (единствените факти, които можеш да добавиш):\n${anchors.length ? anchors.map(anchorText).join('\n') : '— няма; само махай или стягай'}\n\nТЕКСТ:\n${text}`;
    const r = await call({ system: `${SHARPEN}\n\n${SPOKEN_RULES}`, prompt, json: true, maxTokens: 16384, what: 'конкретност', task: 'plan' });
    return applyEdits(text, parseJson(r.text).edits, 16, 0.85);
}

// Exact-sentence edits: replacements first, then cuts while the text keeps `keep` of its length
// (the length of a video is planned; a pass must not shorten it much). A pause paragraph ("…")
// is never touched.
function applyEdits(text, list, max, keep, later = false) {
    const edits = (Array.isArray(list) ? list : []).filter((e) => e && typeof e.old === 'string' && e.old.trim().length > 15 && !/^…!?$/.test(e.old.trim())).slice(0, max);
    let out = text;
    const order = [...edits.filter((e) => String(e.new || '').trim()), ...edits.filter((e) => !String(e.new || '').trim())];
    for (const e of order) {
        const old = e.old.trim();
        // only an exact, single match — or, for a repetition, its LAST telling (the same sentence twice)
        let at = out.indexOf(old);
        if (at >= 0 && out.indexOf(old, at + 1) >= 0) { if (!later) continue; at = out.lastIndexOf(old); }
        if (at < 0) continue;
        const repl = String(e.new || '').trim();
        if (repl.length > old.length * 3 + 200) continue;           // a replacement, not a new passage
        if (!repl && out.length - old.length < text.length * keep) continue;
        out = out.slice(0, at) + repl + out.slice(at + old.length);
    }
    // tidy what a cut left behind: double spaces, a space before a stop, empty paragraphs
    out = out.replace(/[ \t]{2,}/g, ' ').replace(/ +([.,!?…])/g, '$1').replace(/[ \t]+\n/g, '\n').replace(/\n[ \t]+/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    return out.length > text.length * Math.min(0.8, keep) ? out : text;
}

// The seams (V7.1): the acts are written in parallel, so where two meet an argument or an example
// is often said twice (a test script gave the defenders' case nearly word for word in two acts).
// One pass over the whole text cuts the SECOND telling.
const SEAMS = `Получаваш целия текст на документален разказ за глас. Частите му са писани поотделно, затова на шевовете между тях се повтарят идеи. Намери изреченията, които повтарят аргумент, пример, факт или формулировка, казани ПО-РАНО в текста — почти дословно или със същия смисъл; винаги второто появяване, никога първото. Също преходи, които обявяват отново вече казаното. За всяко дай точното изречение, копирано буква по буква, и празна замяна (махане) или кратко свързващо изречение без повторената информация, ако махането би прекъснало мисълта. Нарочните връщания към драматичния въпрос, към главната теза и към персонажа не са повторение — особено изречението, което след отклонение казва какво то доказа. Не пипай абзаците само с „…“. Най-много десет.
Върни само JSON: {"edits": [{"old": "точното изречение", "new": ""}]}`;
export async function seams(text, call) {
    const r = await call({ system: `${SEAMS}\n\n${SPOKEN_RULES}`, prompt: `ТЕКСТ:\n${text}`, json: true, maxTokens: 16384, what: 'повторения', task: 'edit' });
    return applyEdits(text, parseJson(r.text).edits, 10, 0.92, true);
}

// The bridges (V8): the expert listener jumps a gap in his head and the text sounds smooth to him;
// the curious one falls into it. One pass reads the whole text against the plan's axis and finds the
// places where the line breaks: an excursion that never says what it proved, a transition that is
// only "and then", a step a layperson cannot make alone. It only ADDS a sentence or two after an
// exact sentence — it never rewrites or cuts, so nothing that was there is lost.
const BRIDGES = `Ти си редактор на архитектурата на документален разказ за глас. Разказът има ос — една теза, която се изкачва на стъпала — и отклонения в далечни области, които трябва да се връщат към нея. Прочети целия текст като любопитен слушател без образование в тази област и намери местата, където нишката се къса:
- отклонение, което свършва, без да каже на глас какво доказа за оста (липсва мост обратно);
- влизане в нова област или нов пример без въпрос, който да обяснява защо отиваме там (липсва мост навън);
- преход, свързан само с „и после“, „освен това“ или нов абзац без връзка, където трябва „но“ или „затова“;
- скок, който запознатият прави наум, а неспециалистът не може: липсващата стъпка в причинната верига.
За всяко място дай точното изречение, след което липсва връзката (копирано буква по буква), и едно или две нови изречения, които я дават — с конкретния въпрос или конкретното доказателство от текста, без нови факти и без общи фрази. Не пипай абзаците само с „…“. Ако нишката е цяла, върни празен списък. Най-много осем.
Върни само JSON: {"gaps": [{"after": "точното изречение", "insert": "новото изречение"}]}`;
export function applyInserts(text, list, max = 8) {
    let out = text;
    for (const g of (Array.isArray(list) ? list : []).slice(0, max)) {
        const after = String(g?.after || '').trim(), add = String(g?.insert || '').trim();
        if (after.length < 15 || !add || add.length > 400 || /^…!?$/.test(after)) continue;
        const at = out.indexOf(after);
        if (at < 0 || out.indexOf(after, at + 1) >= 0) continue;     // only an exact, single match
        const end = at + after.length;
        out = `${out.slice(0, end)} ${add}${out.slice(end)}`;
    }
    return out.replace(/[ \t]{2,}/g, ' ');
}
export async function bridges(text, planText, call) {
    const r = await call({ system: `${BRIDGES}\n\n${SPOKEN_RULES}`, prompt: `ПЛАН (оста, стъпалата и отклоненията):\n${planText}\n\nТЕКСТ:\n${text}`, json: true, maxTokens: 16384, what: 'мостове', task: 'edit' });
    return applyInserts(text, parseJson(r.text).gaps);
}

// The length (V9.1): a script over its length is cut back — whole sentences that carry least, never a
// bridge, the blow, a pause or the ending. Exact-sentence cuts only, so nothing is rewritten.
const TRIM = `Ти си редактор на документален разказ за глас. Текстът е по-дълъг от дължината на филма и трябва да се съкрати с поне толкова знака, колкото е казано. Избери цели изречения, които носят най-малко: второстепенни подробности, второ число, където едно стига, пояснение, което повтаря казаното, украса. Никога: първите две изречения, изреченията, които казват защо отиваме в друга област или какво доказа отклонението (мостовете), досезите с обикновените предмети от дома на зрителя, ключовия факт на всяка част, абзаците само с „…“ и последния абзац. Ако махнато изречение би скъсало мисълта, вместо него дай по-кратка версия на същото изречение. За всяко дай точното изречение, копирано буква по буква.
Върни само JSON: {"edits": [{"old": "точното изречение", "new": ""}]}`;
export async function trimToLength(text, target, call) {
    if (text.length <= target * 1.08) return text;
    const over = text.length - target;
    const r = await call({ system: TRIM, prompt: `Дължина сега: ${text.length} знака. Цел: ${target} знака. Съкрати с около ${over} знака.\n\nТЕКСТ:\n${text}`, json: true, maxTokens: 16384, what: 'дължина', task: 'edit' });
    return applyEdits(text, parseJson(r.text).edits, 60, Math.max(0.6, (target * 0.97) / text.length));
}

// → { title, text, model, inTokens, outTokens, plan }
// onProgress(fraction, label)
// onPart(i, text, total): each act as soon as it is written — the caller edits and voices it
// while the next one is being written. expand=false (with onPart): no rewriting at the end
// (a voiced act is never replaced), so each act is asked a little longer from the start.
export async function writeNarration({ apiKey, model = '', mode, input, scenario = SCENARIO, minChars = 25000, search = true, signal, onProgress, onPart, expand = true }) {
    if (!apiKey) throw new Error('Нужен е Google (Gemini) API ключ.');
    const material = String(input || '').trim();
    if (!material) throw new Error(mode === 'topic' ? 'Въведете тема.' : 'Няма текст за преработка.');
    const usage = { inTokens: 0, outTokens: 0 };
    const used = new Set();
    const call = async (o) => {
        const r = await generate({ apiKey, model, signal, ...o });
        usage.inTokens += r.inTokens; usage.outTokens += r.outTokens;
        used.add(r.model);
        return r;
    };
    // The length asked is the film's length (measured: about 790 characters a minute of Bulgarian voice with
// the pauses — the Christmas film, 10,012 characters in 12:41): aimed at exactly, and cut back after
// writing when it runs over (trimToLength). Only the app's listen-while-writing (expand=false, nothing
// can be cut once voiced) asks a little more from the start.
    const goal = Math.round(minChars * (expand ? 1 : 1.2));
    // One act per ~4500 characters (3–8): fewer, larger acts = fewer slow round-trips for a
    // short text, the full dramaturgy only for a long one.
    // a short film (V9.3): three steps (the second twist becomes a sentence in the finale), one or two excursions
    const short = goal < 6500;
    const wantActs = short ? 5 : Math.max(6, Math.min(8, Math.round(goal / 4500)));     // prologue, the steps, finale (V9)
    scenario = `${scenario}\n\n${SPOKEN_RULES}`;
    const source = mode === 'topic' ? `ТЕМА / РАЗСЪЖДЕНИЕ:\n${material}` : `НАУЧЕН МАТЕРИАЛ (преразкажи го по сценария; не добавяй твърдения, които не следват от него или от установената наука):\n${material}`;

    // 1. The plan: the scenario's acts with their share of the length (+ facts for a topic)
    onProgress?.(0.02, 'Планирам разказа…');
    const planPrompt = `${source}

Направи план за разказа по сценария. Първо събери фактическата основа${mode === 'topic' ? ' (с търсене: само реални, проверими случаи)' : ' (от материала)'}, после разпредели драматургията. Върни САМО JSON:
{"title": "заглавие",
 "form": "формата на дъгата, която пасва на темата: мит и механизъм / задълбочаващ се въпрос / разследване / смес",
 "myth": "удобната представа или очевидният опит, от който тръгваме — в най-убедителната му форма",
 "thesis": "линията в едно изречение: въпросът или тезата, която расте (при мит: Вярваме или правим Х, НО се случва У, ЗАТОВА…)",
 "contacts": ["за всеки етап един или повече: най-обикновеният предмет или навик, приеман за даденост (чаша, легло, вода, хляб, тялото сутрин), и какво в него показва механизма"],
 "steps": ["етап 1: познатото и представата за него", "етап 2: пукнатината", "етап 3: …", "последният етап: по-дълбокото разбиране, а обрат само ако го има в данните"],
 "character": "човекът със залог, ако темата има такъв: кой е, какво искаше, какво рискуваше, какво видя (или празно)",
 "anchors": [{"id": "A1", "case": "какво се случи — кой, къде, кога", "measured": "какво точно е измерено или видяно, с числата", "point": "какво доказва в разказа", "source": "кой го е измерил или установил и при какви условия (изследване, книга, архив)"}],
 "excursions": [{"id": "E1", "field": "областта извън темата — история, природа и животни, технология, разследване, спорт, изкуство, пари, един живот (друго изследване по същата тема е котва, не отклонение)", "interest": "какъв зрител хваща това отклонение, което другите не хващат", "link": "кое звено от причинната верига на оста е — защо без него следващото стъпало не стои", "out": "мостът навън: въпросът от оста, на който тук няма отговор и затова отиваме там", "hook": "защо историята е интересна сама по себе си — сцената, хората, действието", "anchors": ["A2"], "back": "мостът обратно: какво точно доказва за оста — изречението, което връща зрителя", "step": 2, "layperson": "какво трябва да знае човек без образование в тази област, за да види връзката — казва се в текста"}],
 "question": "драматичният въпрос за първите петнадесет секунди — оста, поставена като конкретна загадка",
 "reveals": [{"belief": "какво хората наистина вярват, купуват, правят или плащат по тази тема", "truth": "какво е вярно — най-силната, най-неочакваната вярна версия, с точната ѝ граница", "anchor": "id на котвата, която го доказва", "wow": "изречението, което зрителят би преразказал още днес", "step": 1}],
 "guesses": ["моментът, в който зрителят се обвързва с отговор — въпросът и коя котва го решава"],
 "false_leads": [{"idea": "правдоподобно обяснение, което хора или учени наистина са поддържали", "refuted_by": "id на котвата, която го сваля"}],
 "twist": "обратът — само ако го има в данните, иначе празно",
 "replacement": "по-дълбокото разбиране: причинната верига стъпка по стъпка (при сложна система — кои връзки са доказани и докъде важи), или по-добрият въпрос, който зрителят отнася",
 "sections": [{"name": "Пролог", "beats": "какво точно се случва в тази част", "anchors": ["A1"], "chars": 3500}, ...]}
Разкритията (принцип три): първо събери най-малко два пъти повече заблуди и малко известни верни факти по темата, отколкото ще влязат — продукти, процедури, програми, навици, скъпи услуги, историята им, неочакваните им вреди, — после остави най-силните, приблизително по едно на минута (${Math.max(4, Math.round(goal / 790))} за този филм), подредени по нарастваща сила. Всяко има котва; без котва не влиза. Средният факт отстъпва на най-силния верен.
Архитектурата (принципите на сценария, в техния ред) е най-важната част на плана: една линия, която расте през етапите, и отклоненията в други области, всяко със свой мост навън и мост обратно, и всяко води до свой етап. Отклоненията: ${short ? 'едно или две' : 'три или четири'}, всяко в различна област и към различен човешки интерес (история, природа и животни, технология, разследване, спорт, изкуство, пари, един живот), всяко истинска история, толкова дълга, колкото е нужно механизмът да се види. Всеки етап има поне един досег с най-обикновените неща, които зрителят приема за даденост (чашата, леглото, водата от чешмата, хлябът, собственото тяло сутрин) — едно-две изречения, в които механизмът се вижда там; колкото по-вграден в бита е предметът, толкова по-силен е ударът; досезите са в различни кътчета от живота; ударът в пролога стъпва на такъв опит, а не на мит или новина, която зрителят може да не знае. Отклонението е звено от причинната верига на оста (същото, видяно там по-ясно, или доказателството, без което следващият етап не стои), не любопитна подробност и не далечна област заради самото разстояние. Котвите: пет до осем реални случаи, експерименти, исторически моменти или измерени явления — котвите на оста и котвите на отклоненията. Котва се приема само когато в източниците ясно се вижда кой е измерил или установил факта и при какви условия; първичното изследване е за предпочитане пред статия за него. При разминаване или липса на точно число запиши потвърдената рамка („около половината“), никога измислена подробност. Имена, години и числа само от източниците; изследване се описва по това, което е (кой, колко души, колко време, какво измери). Фалшиви следи: една или две, честни, ако темата ги има. Предположенията: най-много две.
Частите следват дъгата в избраната форма (раздел „Дъгата“ на сценария): начало (ударът от познатото в действие и въпросът — без отговора и без нищо, което предрешава залога на зрителя); ${short ? 'три етапа' : 'три до пет етапа'}; край. Направи точно ${wantActs} части (най-богатият етап може да е в две части); всяко отклонение е в една част, никога разделено между две. В "beats" на всяка част посочи: кой етап стига; досега с бита (кой обикновен предмет или навик и какво в него показва механизма); кое отклонение носи (id); как започва (с „но“ или „затова“ от предходната част, никога „и после“) и как завършва (мостът обратно и какво тегли към следващата); и кои от залога, фалшивата следа, удара, развръзката, формулата за запомняне и обрата са в нея. Началото и краят са около осем процента всеки, етапите делят останалото. Всяка част е около ${Math.round(goal / wantActs)} знака; сборът на "chars" е около ${goal} знака.`;
    let plan;
    try {
        plan = parseJson((await call({ system: scenario, prompt: planPrompt, search: search && mode === 'topic', json: true, maxTokens: 32768, what: 'план', task: 'plan' })).text);
    } catch (e) {
        if (e.name === 'AbortError') throw e;
        // Without search (not every key/model allows it), then once more as plain JSON
        plan = parseJson((await call({ system: scenario, prompt: planPrompt, json: true, maxTokens: 32768, what: 'план без търсене', task: 'plan' })).text);
    }
    const sections = (plan.sections || []).filter((s) => s && s.name).slice(0, 10);
    if (!sections.length) throw new Error('Планът на текста не се получи.');
    const sum = sections.reduce((a, s) => a + (Number(s.chars) || 0), 0) || 1;
    for (const s of sections) s.chars = Math.max(1500, Math.round((Number(s.chars) || sum / sections.length) / sum * goal));
    // the hard anchors: every act gets its own in full (the plan only names them)
    const anchors = (Array.isArray(plan.anchors) ? plan.anchors : []).filter((a) => a && a.case);
    const anchorText = (a) => `${a.id || ''}: ${a.case}${a.measured ? ` — измерено: ${a.measured}` : ''}${a.point ? ` — доказва: ${a.point}` : ''}${a.source ? ` (${a.source})` : ''}`;
    const anchorsOf = (s) => {
        const ids = new Set((Array.isArray(s.anchors) ? s.anchors : []).map(String));
        return anchors.filter((a) => ids.has(String(a.id)));
    };
    const excursionText = (e) => typeof e === 'string' ? e : `${e.id || ''} [${e.field || ''}${e.interest ? `; за: ${e.interest}` : ''}] → стъпало ${e.step ?? '?'}${e.link ? `; звено: ${e.link}` : ''}; мост навън: ${e.out || ''}; кука: ${e.hook || ''}; котви: ${(e.anchors || []).join(', ') || '—'}; мост обратно: ${e.back || ''}${e.layperson ? `; да се каже за неспециалиста: ${e.layperson}` : ''}`;
    const planText = [
        `Заглавие: ${plan.title || ''}`,
        plan.myth ? `Опростената представа: ${plan.myth}` : '',
        plan.character ? `Персонаж: ${plan.character}` : '',
        plan.form ? `ФОРМА НА ДЪГАТА: ${plan.form}` : '',
        plan.thesis ? `ОСТА (тезата): ${plan.thesis}` : '',
        Array.isArray(plan.steps) && plan.steps.length ? `Стъпалата на оста:\n${plan.steps.map((x, k) => `${k + 1}. ${x}`).join('\n')}` : '',
        Array.isArray(plan.contacts) && plan.contacts.length ? `Досег с ежедневието: ${plan.contacts.join(' | ')}` : '',
        Array.isArray(plan.excursions) && plan.excursions.length ? `Отклоненията (вълната):\n${plan.excursions.map(excursionText).join('\n')}` : '',
        plan.replacement ? `Новото обяснение (причинна верига): ${plan.replacement}` : '',
        plan.question ? `Драматичен въпрос: ${plan.question}` : '',
        Array.isArray(plan.reveals) && plan.reveals.length ? `РАЗКРИТИЯТА (всяко влиза в текста, на своя етап):\n${plan.reveals.map((r, k) => `${k + 1}. вярва се: ${r.belief || ''} → вярно: ${r.truth || ''}${r.wow ? ` („${r.wow}“)` : ''} [котва ${r.anchor || '—'}; етап ${r.step ?? '?'}]`).join('\n')}` : '',
        Array.isArray(plan.guesses) && plan.guesses.length ? `Залози на зрителя: ${plan.guesses.join(' | ')}` : '',
        Array.isArray(plan.false_leads) && plan.false_leads.length ? `Фалшиви следи: ${plan.false_leads.map((f) => (typeof f === 'string' ? f : `${f.idea}${f.refuted_by ? ` (сваля я ${f.refuted_by})` : ''}`)).join(' | ')}` : '',
        Array.isArray(plan.clues) && plan.clues.length ? `Улики преди развръзката: ${plan.clues.join(', ')}` : '',
        plan.vastness || plan.awe ? `Необятност и пренастройка: ${plan.vastness || plan.awe}` : '',
        plan.beauty ? `Красотата на механизма: ${plan.beauty}` : '',
        Array.isArray(plan.everyday) && plan.everyday.length ? `Битовият свят: ${plan.everyday.join(' | ')}` : '',
        plan.twist ? `Вторият обрат: ${plan.twist}` : '',
        anchors.length ? `Котви:\n${anchors.map(anchorText).join('\n')}` : `Факти: ${(plan.facts || []).join('; ')}`,
        `Части:\n${sections.map((s, i) => `${i + 1}. ${s.name} (~${s.chars} знака; котви: ${(s.anchors || []).join(', ') || '—'}): ${s.beats || ''}`).join('\n')}`,
    ].filter(Boolean).join('\n');

    // 2. The acts. Each act is written from the PLAN (its own beats + the whole outline),
    // not from the previous act's full text, so the acts are independent and can be written
    // in parallel — the slow part used to be N sequential, dependent calls. The edit pass
    // smooths the few transitions. onPart (the app's "listen while writing") keeps order, so
    // it forces sequential; parallel (default here, and in the video tool) writes all at once.
    const parts = [];
    let wrote = 0;
    const writePart = async (i, extra = '') => {
        const s = sections[i];
        const neighbours = sections.map((x, k) => `${k === i ? '→ ' : ''}${k + 1}. ${x.name}: ${x.beats || ''}`).join('\n');
        const prompt = `${source}

ПЛАН НА ЦЕЛИЯ РАЗКАЗ:
${planText}

Пишеш част ${i + 1} от ${sections.length}: „${s.name}“.
Съседни части (за да знаеш какво е преди и след теб, но НЕ ги преразказвай):
${neighbours}

Напиши САМО част ${i + 1} — „${s.name}“: ${s.beats || ''}
${anchorsOf(s).length ? `Котвите на тази част (разкажи ги конкретно — какво направиха и какво измериха; имена, години и числа само там, където носят причинната връзка, най-много едно-две в изречение; метафората само след котвата):\n${anchorsOf(s).map(anchorText).join('\n')}` : 'Стъпи на котвите от плана, които пасват на тази част.'}
Обем: около ${s.chars} знака (не по-малко от ${Math.round(s.chars * 0.85)}). ${extra}
${i === 0 ? 'Това е началото на разказа.' : i === sections.length - 1 ? 'Това е финалът на целия разказ.' : 'Това е средна част — започни така, че да продължава естествено предходната, и не завършвай разказа.'} Не повтаряй идеи от другите части.
Върни само самия текст за четене на глас: абзаци, разделени с празен ред, без заглавия, без номера, без Markdown, без бележки за музика. Паузата за размисъл (ако тази част има залог на зрителя или ключовото разкритие) — отделен абзац само с „…“, или с „…!“ след кратък остър въпрос или теза, които трябва да останат изписани на екрана.`;
        const r = await call({
            system: scenario, prompt, what: s.name, task: 'write', maxTokens: Math.round(s.chars * 0.8) + 24576,
            onDelta: (n, thinking, m) => onProgress?.(0.08 + 0.8 * wrote / sections.length, `Пиша: ${s.name} · ${m} · ${thinking && !n ? 'обмисля…' : `${n} знака`}`),
        });
        return cleanNarration(r.text);
    };
    // A script of up to ~20000 characters (a film of up to ~15 minutes) is written in ONE call, the
    // whole story at once: acts written apart from each other could not see each other — they
    // introduced the same person twice, lost the set-up of a line ("Но не е." with nothing before
    // it), could plant nothing early to pay off late, and each act re-read the whole source and
    // scenario (9 calls and 1.27 $ for a 10-minute Christmas script). The parts stay the plan's outline.
    const whole = !onPart && goal <= 20000 && sections.length > 1;
    if (whole) {
        const outline = sections.map((x, k) => `${k + 1}. ${x.name} (~${x.chars} знака; котви: ${(x.anchors || []).join(', ') || '—'}): ${x.beats || ''}`).join('\n');
        const prompt = `${source}

ПЛАН НА РАЗКАЗА:
${planText}

Напиши ЦЕЛИЯ разказ наведнъж, по частите от плана, в този ред:
${outline}

Котвите (разкажи ги конкретно — какво направиха и какво измериха; имена, години и числа само там, където носят причинната връзка; метафората само след котвата):
${anchors.map(anchorText).join('\n') || 'Стъпи на фактите от плана.'}

Архитектурата: оста и вълната. Всяко отклонение се отваря с моста навън (конкретният въпрос от оста) и се затваря с моста обратно — изречение или две, които казват на глас какво доказа и как оста се качи на следващото стъпало; този мост не се пропуска и не се брои за повторение. Преходите са „но“ или „затова“, никога „и после“ или нов абзац без връзка. Всяка стъпка, която човек без образование в областта не би направил сам, се казва с едно изречение.
Обем: ${goal} знака (между ${Math.round(minChars * 0.92)} и ${Math.round(minChars * 1.05)} — това е дължината на филма; по-дълъг текст се реже след това). Това е един непрекъснат разказ, не отделни глави: това, което залагаш в началото (загадка, обещание, недовършена сцена), го изплащаш по-късно; всяка част завършва с нещо, което тегли към следващата; никой човек и никоя сцена не се представят два пъти.
Върни само самия текст за четене на глас: абзаци, разделени с празен ред, без заглавия, без номера, без Markdown, без бележки за музика. Паузите за размисъл — отделен абзац само с „…“ или с „…!“, само на местата, които сценарият иска.`;
        onProgress?.(0.1, 'Пиша целия разказ…');
        const r = await call({
            system: scenario, prompt, what: 'целият разказ', task: 'write', maxTokens: Math.round(goal * 0.8) + 24576,
            onDelta: (n, thinking, m) => onProgress?.(0.1 + 0.75 * Math.min(1, n / goal), `Пиша · ${m} · ${thinking && !n ? 'обмисля…' : `${n} знака`}`),
        });
        parts[0] = cleanNarration(r.text);
        sections.splice(1);         // one part from here on (no lengthening by act, no seams)
        sections[0].chars = goal;
    } else if (onPart) {
        // Ordered: each act handed over as written (the app voices it while the next is written)
        for (let i = 0; i < sections.length; i++) {
            onProgress?.(0.08 + 0.8 * i / sections.length, `Пиша: ${sections[i].name} (${i + 1}/${sections.length})`);
            parts[i] = await writePart(i);
            wrote++;
            onPart(i, parts[i], sections.length);
        }
    } else {
        await Promise.all(sections.map((_, i) => writePart(i).then((t) => { parts[i] = t; wrote++; })));
    }

    // 3. Too short: the acts furthest below their share are written again, longer
    // (only when clearly short — below 85 % of the length asked; padding a story to reach a number of
    // characters makes it weaker, and each round re-writes a whole act)
    for (let round = 0; expand && !whole && round < 2 && len(parts) < minChars * 0.85; round++) {
        const order = sections.map((s, i) => ({ i, gap: s.chars - parts[i].length })).sort((a, b) => b.gap - a.gap);
        const i = order[0].i;
        onProgress?.(0.9, `Разширявам: ${sections[i].name}`);
        const need = Math.max(sections[i].chars, parts[i].length + (minChars - len(parts)) + 800);
        sections[i].chars = need;
        const longer = await writePart(i, `Предишният вариант беше твърде кратък (${parts[i].length} знака) — напиши частта по-подробно и по-дълбоко, с повече конкретни механизми и примери, без пълнеж.`);
        if (longer.length > parts[i].length) parts[i] = longer;
    }
    // 4. Concreteness: the generic sentences and the clichés replaced with the anchors (or cut).
    // Only exact sentences are replaced, so nothing else in a voiced act can change; not for the
    // app's listen-while-writing (an act already voiced is never replaced)
    if (expand) {
        onProgress?.(0.95, 'Проверявам конкретността…');
        await Promise.all(parts.map(async (t, i) => {
            if (!t) return;
            try {
                parts[i] = await sharpen(t, anchorsOf(sections[i]).length ? anchorsOf(sections[i]) : anchors, anchorText, call);
            } catch (e) { if (e.name === 'AbortError') throw e; }
        }));
    }
    let text = parts.filter(Boolean).join('\n\n');
    if (expand && parts.length > 1) {
        onProgress?.(0.98, 'Проверявам шевовете…');
        try { text = await seams(text, call); } catch (e) { if (e.name === 'AbortError') throw e; }
    }
    if (expand) {
        onProgress?.(0.99, 'Проверявам мостовете…');
        try { text = await bridges(text, planText, call); } catch (e) { if (e.name === 'AbortError') throw e; }
        if (text.length > minChars * 1.08) {
            onProgress?.(0.995, 'Съкращавам до дължината…');
            try { text = await trimToLength(text, minChars, call); } catch (e) { if (e.name === 'AbortError') throw e; }
        }
    }
    onProgress?.(1, '');
    return { title: String(plan.title || '').trim(), text, model: [...used].join(', '), ...usage, plan: { ...plan, sections } };
}

// ---------- review and edit for the voice ----------
//
// Any text (written by the model or pasted) goes through an editor pass before it is
// voiced: the content stays, only the form changes so it reads smoothly aloud (rules
// above; grammar and punctuation fixed). Done in pieces of ~6000 characters at
// paragraph ends; a piece that comes back much shorter or longer than it went in
// (something left out, or added) keeps its original form.

const EDITOR = `Ти си редактор на текстове за аудиокниги и документални разкази на български език. Получаваш откъс от текст, който ще бъде прочетен от синтезиран глас. Редактирай го така, че да звучи гладко и естествено на глас, без да променяш съдържанието.
Запази всички факти, имена, идеи, примери, реда им и стила на автора. Не съкращавай, не обобщавай, не добавяй нови твърдения, не коментирай.
Поправи граматиката, пунктуацията и правописа. Свържи абзаците естествено там, където преходът е рязък.

${SPOKEN_RULES}

Върни само редактирания текст — абзаци, разделени с празен ред.`;

// Digits, symbols and Latin words left in a text meant for the voice (distinct, up to 12)
export function leftovers(t) {
    const found = String(t).match(/\d[\d.,:\s]*\d|\d|[%°&=+~\/§№]|\b[A-Za-z][A-Za-z.'-]*/g) || [];
    return [...new Set(found.map((x) => x.trim()))].filter(Boolean).slice(0, 12);
}

function pieces(text, max = 6000) {
    const paras = String(text).split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
    const out = [];
    let cur = '';
    for (const p of paras) {
        if (cur && cur.length + p.length + 2 > max) { out.push(cur); cur = ''; }
        cur = cur ? `${cur}\n\n${p}` : p;
    }
    if (cur) out.push(cur);
    return out;
}

// → { text, model, inTokens, outTokens, kept } (kept: pieces left as they were)
export async function editForVoice({ apiKey, model = '', text, signal, onProgress }) {
    if (!apiKey) throw new Error('Нужен е Google (Gemini) API ключ.');
    const list = pieces(text);
    const out = new Array(list.length);
    let inTokens = 0, outTokens = 0, kept = 0, done = 0, next = 0;
    // Pieces are independent (each gets the end of the one before as context): 3 at a time
    const one = async (i) => {
        const before = i ? `(Предходният откъс завършва така: „…${list[i - 1].slice(-300)}“)\n\n` : '';
        // (the words with two stresses this piece holds: named, so the editor checks each one)
        const homo = homographs(list[i]);
        const warn = homo.length ? `В този откъс има думи с двояко ударение: ${homoNote(homo)}. Където гласът може да ги прочете с другото ударение, замени ги с еднозначна дума или промени изречението; където съседната дума вече не оставя съмнение, остави ги.\n\n` : '';
        const r = await generate({ apiKey, model, system: EDITOR, prompt: `${before}${warn}ОТКЪС ЗА РЕДАКЦИЯ:\n\n${list[i]}`, maxTokens: Math.round(list[i].length * 0.8) + 16384, signal, task: 'edit', what: `редакция ${i + 1}/${list.length}` });
        inTokens += r.inTokens; outTokens += r.outTokens;
        let t = cleanNarration(r.text);
        // What the voice must never get: digits, symbols, Latin letters (and Roman numerals).
        // One more targeted pass on this piece when any slipped through.
        const left = leftovers(t);
        if (t && left.length) {
            try {
                const f = await generate({ apiKey, model, system: EDITOR, prompt: `В текста все още има неща, които гласът не може да прочете правилно: ${left.join(', ')}. Разпиши ги с думи по правилата, без да променяш нищо друго.\n\nТЕКСТ:\n\n${t}`, maxTokens: Math.round(t.length * 0.8) + 16384, signal, task: 'edit', what: `доизчистване ${i + 1}/${list.length}` });
                inTokens += f.inTokens; outTokens += f.outTokens;
                const t2 = cleanNarration(f.text);
                if (t2 && t2.length / t.length > 0.9 && t2.length / t.length < 1.3 && leftovers(t2).length < left.length) t = t2;
            } catch (e) { if (e.name === 'AbortError') throw e; }
        }
        const ratio = t.length / list[i].length;
        if (t && ratio > 0.85 && ratio < 1.35 && r.finish !== 'MAX_TOKENS') out[i] = t;
        else { out[i] = list[i]; kept++; }
        onProgress?.(++done / list.length, `Редактирам за слушане: ${done} от ${list.length}`);
    };
    onProgress?.(0, `Редактирам за слушане: 0 от ${list.length}`);
    await Promise.all(Array.from({ length: Math.min(3, list.length) }, async () => { while (next < list.length) await one(next++); }));
    onProgress?.(1, '');
    return { text: out.join('\n\n'), model: model || (await pickWriterModel(apiKey, 'edit')), inTokens, outTokens, kept };
}
