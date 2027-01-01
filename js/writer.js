// The writer: a Gemini text model writes the narration before it is voiced.
//   mode 'topic'   — only a topic or a line of thought is given; the text is written from it
//   mode 'rewrite' — a source text is given; it is retold following the scenario
// Both follow the scenario (js/scenario.js, editable) and aim at its length (≥ 25 000
// characters). Models write far shorter than asked when asked for everything at once,
// so a long text is written in parts; a film's script (up to ~20 000 characters) is one call. Three steps:
//   prepare — the facts (with search) and, in free words, what the story is;
//   write   — the story;
//   review  — one reading as a first listener and a fact checker: exact sentences replaced, nothing rewritten.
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
Текстът се чете от синтезиран глас: той изговаря всичко написано, без да разбира смисъла. Слушателят чува всяко изречение веднъж и не може да се върне.

1. Всяко изречение се разбира от първото чуване: пълно, повечето между десет и двадесет и две думи, без вложени подчинени изречения; „това“ и „той“ сочат нещо току-що казано.

2. Гласът не вижда ударението. Думи, които се пишат еднакво, а с друго ударение значат друго (${HOMOGRAPHS.map(([, d]) => d).join('; ')}), се заменят с еднозначна („пара“ → „водна пара“ или „монета“, „води до“ → „довежда до“, „мисли“ → „смята“) или съседната дума не оставя съмнение.

3. Жив български, не превод: без калки от английски; дума или образ, които у нас значат друго, се сменят с това, което хората наистина казват; научните и медицинските понятия с утвърдените им български имена. Чуждите имена на кирилица, както се произнасят (Хелмхолц, НАСА, ЦЕРН); абревиатури, които се казват по букви, остават (ДНК, САЩ).

4. Само изречения в абзаци, разделени с празен ред. Абзацът е една ситуация: друг опит, друго място, от механизма към примера е нов абзац, гласът спира там. Без заглавия, списъци, номера, Markdown, скоби, тирета вместо запетая, латиница, символи, съкращения и препратки към литература. Всички числа, години, векове и мерни единици са с думи („през хиляда деветстотин осемдесет и шеста година“, „три цяло и пет процента“); много големите и много малките се закръгляват.

5. Паузата е отделен абзац само с „…“ (тишина, картината бавно гасне) или с „…!“ (картината спира и предишното изречение, до четиринадесет думи, се изписва на екрана). Не се чете. Няколко за целия филм, само където мълчанието казва нещо. „…~“ и „…~~“ са въздух: идеята е затворена, картината на последното изречение продължава без глас още малко.`;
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
//   write  — the narration itself, the thing that must be deep and true: Neon, high
//   edit   — reshape the same text for the voice, no new content, runs on the WHOLE text:
//            Hydrogen (mechanical, high-volume → the cheaper model), medium
//   scenes — what each shot shows + visual metaphors, needs the whole narrative: Neon, high
//   look   — judge which thumbnail fits a sentence; perception, many calls, tiny output:
//            Hydrogen, low thinking (speed and cost; the extra depth buys nothing here)
export const TASKS = {
    plan: { models: ['gemini-4-neon', 'gemini-4-hydrogen', 'gemini-3.8-flash'], thinking: 'medium', label: 'план' },
    // (high is Neon's own default: thinking is the freedom left to give, see generate())
    write: { models: ['gemini-4-neon', 'gemini-4-hydrogen', 'gemini-3.8-flash'], thinking: 'high', label: 'писане' },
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
            // no temperature / topP: deprecated from Gemini 3.5 on — ignored without a warning, and a later model
            // may refuse them (aistudio.google.com/docs/whats-new-gemini-3.6). Thinking is the lever.
            maxOutputTokens: maxTokens,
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
        .replace(/\s*\[\d[\d,;\s]*\]/g, '')                 // [3] — the number of a source is never read aloud
        .replace(/\*\*([^*]+)\*\*/g, '$1').replace(/(^|\s)\*([^*\n]+)\*/g, '$1$2').replace(/__([^_]+)__/g, '$1')
        .replace(/^\s*(?:[-*•]|\d+[.)])\s+/gm, '')
        .replace(/[ \t]+/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

const len = (parts) => parts.reduce((a, p) => a + p.length, 0) + Math.max(0, parts.length - 1) * 2;

// The review (V14): one reading instead of three passes by rule lists (concreteness, seams, bridges), each of which
// pushed the text towards its own list. It checks what the writer cannot see from inside: whether a listener
// follows, and whether the facts hold — the V13 test called a judgment suspended for a million dollars a 15-million fine.
const REVIEW = `Ти си първият слушател на този документален разказ и проверяваш фактите му. Слушаш като обикновен човек без подготовка, чието внимание лесно бяга. Прочети го отначало докрай и поправи само това, което наистина пречи:
- твърдение, което е невярно, по-силно от източника си или без източник: свери числата, имената, присъдите и изводите с материала, а каквото го няма там — с търсене;
- оборена представа, която днес малцина имат, или показана по-глупава, отколкото е; действие, приписано на зрителя, което повечето хора не правят;
- място, където човек извън темата губи нишката: скок без обяснение, отклонение, което не казва какво доказа, сложна идея без просто изречение какво значи, отговор преди въпроса си, същото втори път (обобщението с прости думи не е повторение: то остава);
- начало, което бави: до петнайсетата секунда (около 35 думи) зрителят трябва да е чул нещо от собствения си живот, странното в него и въпроса. Дата, място или представяне на човек преди това се заменят или местят след него;
- място, където вниманието би избягало: сложна дума или изречение, което иска второ чуване, низ от числа и имена, обяснение без случка;
- измислена мисъл, чувство или подробност при истински човек; решаващ миг, разказан като резюме, макар че материалът има подробности за сцена;
- термин, изречен преди да се е видяло какво става, или непознато име, без да е казано какво е; две неща, които хората бъркат, а не се чува къде отива всяко;
- сравнение, което не може да се случи в живота или прави вредното да изглежда безобидно; виновник с име, при което зрителят ще си каже „аз това не го ползвам“;
- уговорка, число или място на опита, които само смекчават удара (границата се пази с точно изречение, не с добавка); извод, казан като условна загадка;
- изследване, споменато само като справка („учени взеха двайсет души“): кажи факта направо, с уговорката му; низ от накъсани изречения; шега, която затваря абзац след абзац;
- израз, който българин не би казал.
Доброто остава недокоснато, също и дребните факти, които по замисъл са улики към решението, и силните твърдения, които доказателствата носят. Замяната е в тона на разказа и по правилата за глас; празна замяна маха изречението.
Върни само JSON: {"edits": [{"old": "точното изречение, копирано буква по буква", "new": "замяната или празно", "why": "накратко защо"}]}`;
// (it sees the brief and the idea: without them it took a planted clue for a stray fact)
export async function review(text, idea, brief, ask) {
    const d = await ask({ system: `${REVIEW}\n\nНАСОКАТА, ПО КОЯТО Е ПИСАН:\n${brief}`, prompt: `${idea}\n\nРАЗКАЗЪТ:\n${text}`, maxTokens: 32768, what: 'преглед', task: 'plan' });
    const edits = Array.isArray(d.edits) ? d.edits : [];
    return { text: applyEdits(text, edits, 30, 0.85), edits };
}

// Exact-sentence edits: replacements first, then cuts while the text keeps `keep` of its length
// (the length of a video is planned; a pass must not shorten it much). A pause paragraph ("…")
// is never touched.
function applyEdits(text, list, max, keep) {
    const edits = (Array.isArray(list) ? list : []).filter((e) => e && typeof e.old === 'string' && e.old.trim().length > 15 && !/^…(?:!|~{1,2})?$/.test(e.old.trim())).slice(0, max);
    let out = text;
    const order = [...edits.filter((e) => String(e.new || '').trim()), ...edits.filter((e) => !String(e.new || '').trim())];
    for (const e of order) {
        const old = e.old.trim();
        // only an exact match — of a sentence said twice, its last telling
        const at = out.lastIndexOf(old);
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

// The length (V9.1): a script over its length is cut back — whole sentences that carry least, never a
// bridge, the blow, a pause or the ending. Exact-sentence cuts only, so nothing is rewritten.
const TRIM = `Документален разказ за глас е по-дълъг от филма и трябва да се съкрати с казания брой знаци. Махни цели изречения, които носят най-малко, или ги замени с по-къса версия, така че нищо останало да не губи смисъла си. Не пипай началото, края, абзаците само с „…“, последното изречение преди тях и първото след тях (изводът и преходът) и дребните факти, на които стои решението.
Върни само JSON: {"edits": [{"old": "точното изречение, копирано буква по буква", "new": ""}]}`;
export async function trimToLength(text, target, call, story = '') {
    if (text.length <= target * 1.08) return text;
    const r = await call({ system: TRIM, prompt: `Съкрати с около ${text.length - target} знака (сега ${text.length}, цел ${target}).${story ? `\n\nЗАМИСЪЛЪТ:\n${story}` : ''}\n\nРАЗКАЗЪТ:\n${text}`, json: true, maxTokens: 49152, what: 'дължина', task: 'edit' });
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
    const system = `${scenario}\n\n${SPOKEN_RULES}`;
    const source = mode === 'topic' ? `ТЕМА / РАЗСЪЖДЕНИЕ:\n${material}` : `НАУЧЕН МАТЕРИАЛ (разказът стъпва само на него и на установената наука):\n${material}`;
    // with search where it is allowed; not every key and model takes it: then the same as plain JSON
    const ask = async (o) => {
        const plain = async () => parseJson((await call({ ...o, json: true })).text);
        if (!search || mode !== 'topic') return plain();
        try {
            const r = await call({ ...o, json: true, search: true });
            if (!r.searches) log(`${o.what}: моделът не потърси в мрежата — стъпва на дадените източници и на знанията си`);
            return parseJson(r.text);
        } catch (e) {
            if (e.name === 'AbortError') throw e;
            log(`${o.what}: с търсене не се получи (${e.message}) — повтарям без него`);
            return plain();
        }
    };
    // A film's script is written whole, in ONE call: acts written apart could not see each other (the same
    // person introduced twice, nothing planted early to pay off late). Only a longer text, or the app's
    // listen-while-writing, is divided into parts.
    const whole = !onPart && goal <= 20000;

    // 1. The facts and the idea. No form to fill in: the V13 one came back four times longer than the film,
    // and the writer retold the form
    onProgress?.(0.02, 'Събирам фактите…');
    const plan = await ask({
        system, task: 'plan', what: 'подготовка', maxTokens: 32768,
        prompt: `${source}

Подготви разказа, без да го пишеш. Обходи цялото поле${mode === 'topic' ? ' (с търсене за това, което го няма в материала)' : ' на материала'}, събери повече силни факти, отколкото ще влязат, и реши какво ще разкажеш. Върни само JSON:
{"today": "как темата изглежда днес: какво масово правят, купуват и вярват хората, кой го рекламира или продава и с какво обещание; коя част е вярна и коя е опростена",
 "title": "до 50 знака: всекидневното име на темата и обвинението, в което зрителят е сред излъганите („ДЕТОКС - Лъжата, в която всички повярвахме“); „лъжа“ само за това, което филмът наистина оборва; не обяснява механизма",
 "story": "замисълът с твои думи, накратко: загадката, пътят до решението и кои похвати го носят",
 "facts": [{"fact": "какво точно е станало или измерено, с границите му", "source": "кой, къде, кога"}]${whole ? '' : `,
 "parts": [{"name": "име", "about": "какво става в нея", "chars": 4000}]`}}${whole ? '' : `\nЧастите са ${Math.max(3, Math.min(8, Math.round(goal / 4500)))}, общо около ${goal} знака.`}`,
    });
    const facts = (Array.isArray(plan.facts) ? plan.facts : []).filter((f) => f && f.fact).map((f) => `- ${f.fact}${f.source ? ` (${f.source})` : ''}`).join('\n');
    if (!plan.story && !facts) throw new Error('Планът на текста не се получи.');
    const idea = `${source}${plan.today ? `\n\nТЕМАТА ДНЕС:\n${typeof plan.today === 'string' ? plan.today : JSON.stringify(plan.today)}` : ''}\n\nЗАМИСЪЛЪТ:\n${plan.story || ''}\n\nФАКТИТЕ:\n${facts}`;

    if (plan.today) log(`Темата днес: ${typeof plan.today === 'string' ? plan.today : JSON.stringify(plan.today)}`);

    // 2. The story
    const parts = [];
    const sections = whole ? [{ name: 'целият разказ', chars: goal }] : (plan.parts || []).filter((s) => s && s.name).slice(0, 10);
    if (!sections.length) throw new Error('Планът на текста не се получи.');
    const sum = sections.reduce((n, s) => n + (Number(s.chars) || 0), 0) || 1;
    for (const s of sections) s.chars = whole ? goal : Math.max(1500, Math.round((Number(s.chars) || sum / sections.length) / sum * goal));
    let wrote = 0;
    const write = async (i, extra = '') => {
        const s = sections[i];
        const task = whole
            ? `Напиши разказа: около ${goal} знака (${Math.round(goal / 600) * 100} думи) — това е дължината на филма. Фактите са повече, отколкото се побират: влизат само онези, без които разказът губи, а другите отпадат. Ако докато пишеш намериш по-силен път от замисъла, тръгни по него.`
            : `Частите на разказа:\n${sections.map((x, k) => `${k + 1}. ${x.name}: ${x.about || ''}`).join('\n')}\n\nНапиши само част ${i + 1}, „${s.name}“: около ${s.chars} знака. Другите части се пишат отделно: не ги преразказвай${i ? ', не започвай разказа отначало' : ''}${i < sections.length - 1 ? ' и не го завършвай' : ''}. ${extra}`;
        const r = await call({
            // (thinking counts in the limit: the V13 test used 30 000 tokens for 9 000 characters)
            system, prompt: `${idea}\n\n${task}\nВърни само текста за четене на глас.`, what: s.name, task: 'write', maxTokens: Math.round(s.chars * 0.8) + 49152,
            onDelta: (n, thinking, m) => onProgress?.(0.1 + 0.75 * (wrote + Math.min(1, n / s.chars)) / sections.length, `Пиша: ${s.name} · ${m} · ${thinking && !n ? 'обмисля…' : `${n} знака`}`),
        });
        return cleanNarration(r.text);
    };
    if (onPart) {
        // Ordered: each part handed over as written (the app voices it while the next is written)
        for (let i = 0; i < sections.length; i++) {
            onProgress?.(0.1 + 0.75 * i / sections.length, `Пиша: ${sections[i].name} (${i + 1}/${sections.length})`);
            parts[i] = await write(i);
            wrote++;
            onPart(i, parts[i], sections.length);
        }
    } else {
        await Promise.all(sections.map((_, i) => write(i).then((t) => { parts[i] = t; wrote++; })));
    }
    // A long text clearly too short (below 85 %): the part furthest below its share is written again
    for (let round = 0; expand && !whole && round < 2 && len(parts) < minChars * 0.85; round++) {
        const i = sections.map((s, k) => ({ k, gap: s.chars - parts[k].length })).sort((x, y) => y.gap - x.gap)[0].k;
        onProgress?.(0.88, `Разширявам: ${sections[i].name}`);
        sections[i].chars = Math.max(sections[i].chars, parts[i].length + (minChars - len(parts)) + 800);
        const longer = await write(i, `Предишният вариант беше ${parts[i].length} знака: разкажи я по-подробно, без пълнеж.`);
        if (longer.length > parts[i].length) parts[i] = longer;
    }

    // 3. The review, then the length. Not for the app's listen-while-writing: a voiced part is never replaced
    let text = parts.filter(Boolean).join('\n\n');
    let edits = [];
    // Far too long (a 9,000-character film came back as 15,000): cutting sentences would leave a list of stumps, so
    // it is told again in the right length, with whole detours left out
    if (expand && whole && text.length > goal * 1.25) {
        onProgress?.(0.88, 'Твърде дълго — разказвам го в дължината на филма…');
        try {
            const r = await call({ system, task: 'write', what: 'по-кратък разказ', maxTokens: Math.round(goal * 0.8) + 49152,
                prompt: `${idea}\n\nРАЗКАЗЪТ:\n${text}\n\nТой е ${text.length} знака, а филмът побира около ${goal} (${Math.round(goal / 600) * 100} думи). Разкажи го в тази дължина: остави най-силното и го разкажи докрай, а останалите случаи и отклонения махни изцяло.\nВърни само текста за четене на глас.` });
            const t = cleanNarration(r.text);
            if (t.length >= goal * 0.7 && t.length < text.length) text = t;
        } catch (e) { if (e.name === 'AbortError') throw e; log(`По-краткият разказ не се получи (${e.message})`); }
    }
    if (expand) {
        onProgress?.(0.92, 'Преглеждам и сверявам фактите…');
        try { ({ text, edits } = await review(text, idea, system, ask)); } catch (e) { if (e.name === 'AbortError') throw e; log(`Прегледът не се получи (${e.message}) — текстът остава непрегледан`); }
        if (text.length > minChars * 1.08) {
            onProgress?.(0.98, 'Съкращавам до дължината…');
            try { text = await trimToLength(text, minChars, call, plan.story); } catch (e) { if (e.name === 'AbortError') throw e; log(`Съкращаването не се получи (${e.message})`); }
            if (text.length > minChars * 1.15) log(`Разказът остана ${text.length} знака при поръчани ${minChars} — около ${Math.round(text.length / 790)} минути`);
        }
    }
    onProgress?.(1, '');
    return { title: String(plan.title || '').trim(), text, model: [...used].join(', '), ...usage, plan: { ...plan, review: edits } };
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
