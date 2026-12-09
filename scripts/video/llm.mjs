import { writeFileSync } from 'node:fs';
// Which AI does which job in the video pipeline — the expensive model only where it pays off.
//
//   plan, write  (js/writer.js, paid Gemini Neon): few calls, Bulgarian prose — the text IS the
//                product, so the strongest model writes it. Not routed here.
//   voice        (paid Gemini TTS): the best Bulgarian voice. Not routed here.
//   edit         Bulgarian rewrite for the ear, the whole text, mechanical: Gemini on the FREE
//                key first (good Bulgarian), the paid key only when the free quota is spent.
//   scenes       what each shot shows and the search terms: one or two calls per video, and they
//                decide every picture — so the paid Gemini first (a test run on a free 550B model
//                gave technical, unsearchable terms and half the scenes found nothing).
//   look         which candidate frame fits: a local CLIP model (scripts/video/clip.mjs) ranks
//                every candidate for free; a free vision model sees only the best few, once
//                per scene — Cloudflare, OpenRouter free, Gemini free key, the paid key last.
//
// A provider without credentials is skipped. On a free provider a failing model gives way to
// the provider's next model; when every model has failed twice in a row the provider is dropped
// for the rest of the run. The free Gemini key gets 45 s per answer (when Google is overloaded
// its free tier stalls for minutes) and then the next provider is asked. The paid Gemini key is always
// the last resort, so a video is never lost to a free tier.
//
// Credentials (environment / GitHub secrets): CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID
// (token with "Workers AI: Read" permission), OPENROUTER_API_KEY, GEMINI_FREE_KEY, GEMINI_API_KEY.
// Models can be pinned: CF_TEXT_MODEL, CF_VISION_MODEL, OR_TEXT_MODEL, OR_VISION_MODEL.

import { generate, parseJson } from '../../js/writer.js';

const env = process.env;
const CF_BASE = env.CLOUDFLARE_ACCOUNT_ID ? `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/ai` : '';

const ROUTES = {
    // paid Gemini only: the free key (5 requests a minute) made a film wait or fail, the free
    // OpenRouter models judged pictures by keywords, Cloudflare had no key at all — they cost time,
    // not money, and gave worse shots
    scenes: ['gemini-paid'],
    look: ['gemini-paid', 'gemini-paid-flash'],
    edit: ['gemini-paid'],
    find: ['gemini-paid'],
};

// Preferred models, best first; the first one the provider actually lists is used
const PREFER = {
    cloudflare: {
        text: [/gpt-oss-120b/, /llama-4-scout/, /qwen3-30b/, /llama-3\.3-70b/, /mistral-small-3\.1/],
        vision: [/llama-4-scout/, /mistral-small-3\.1/, /gemma-3-12b/, /llama-3\.2-11b-vision/],
    },
    openrouter: {
        text: [/nemotron-3-ultra/, /gemma-4-31b/, /deepseek/, /qwen/, /nemotron/, /llama/],
        vision: [/gemma-4-31b/, /nemotron-3\.5-super-vl/, /gemma-4-26b/, /qwen.*vl/, /llama-4/],
    },
};

const stats = new Map();      // "task · provider" → calls
const fails = new Map();      // provider → failures in a row
const dropped = new Set();
let log = () => {};
export function setLlmLog(fn) { log = fn; }
export function llmStats() { return [...stats.entries()].map(([k, n]) => `${k}: ${n}`).join(', '); }

// The free Gemini key: a per-minute refusal only rests it for a minute; dropped only when its
// daily quota is spent. Never a queue: while a request is on the free key, the next one goes to the next provider at
// once (a queue made later requests wait behind slow ones — a test run stalled for 15 minutes)
let freeBusy = false;
let freeRestUntil = 0;
// a recorded or replayed run (scripts/video/test/replay.mjs): the choice of provider must not depend on
// timing, or the replay asks a different provider than the recording did — the free key is not
// skipped while busy, and once it refuses it rests until the end of the run
const STEADY = !!process.env.REPLAY;

function available(p) {
    if (dropped.has(p)) return false;
    if (p === 'gemini-free' && ((freeBusy && !STEADY) || Date.now() < freeRestUntil)) return false;
    if (p === 'cloudflare') return !!(env.CLOUDFLARE_API_TOKEN && CF_BASE);
    if (p === 'openrouter') return !!env.OPENROUTER_API_KEY;
    if (p === 'gemini-free') return !!env.GEMINI_FREE_KEY;
    if (p === 'gemini-paid' || p === 'gemini-paid-flash') return !!env.GEMINI_API_KEY;
    return false;
}

// ---- model lists (once per run) ----
const modelCache = new Map();      // "provider:kind" → [model, …] still worth trying
async function modelsOf(provider, kind) {
    const pinned = provider === 'cloudflare' ? (kind === 'vision' ? env.CF_VISION_MODEL : env.CF_TEXT_MODEL)
        : (kind === 'vision' ? env.OR_VISION_MODEL : env.OR_TEXT_MODEL);
    if (pinned) return [pinned];
    const key = `${provider}:${kind}`;
    if (modelCache.has(key)) return modelCache.get(key);
    let names = [];
    try {
        if (provider === 'cloudflare') {
            const r = await fetch(`${CF_BASE}/models/search?per_page=1000`, { headers: { Authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}` }, signal: AbortSignal.timeout(30000) });
            const d = await r.json();
            names = (d.result || []).filter((m) => /Text Generation|Image-to-Text/i.test(m.task?.name || '')).map((m) => m.name);
        } else {
            const r = await fetch('https://openrouter.ai/api/v1/models', { signal: AbortSignal.timeout(30000) });
            const d = await r.json();
            names = (d.data || []).filter((m) => /:free$/.test(m.id) && Number(m.pricing?.prompt || 0) === 0 && Number(m.pricing?.completion || 0) === 0)
                .filter((m) => kind !== 'vision' || (m.architecture?.input_modalities || []).includes('image')).map((m) => m.id);
        }
    } catch (e) { log(`  ${provider}: списъкът с модели не се зареди (${e.message})`); }
    let list = [...new Set(PREFER[provider][kind].map((re) => names.find((n) => re.test(n))).filter(Boolean))];
    // the list could not be read: the usual first choices, tried as they are
    if (!names.length && provider === 'cloudflare') list = kind === 'vision' ? ['@cf/meta/llama-4-scout-17b-16e-instruct'] : ['@cf/openai/gpt-oss-120b'];
    modelCache.set(key, list);
    if (list.length) log(`  ${provider} (${kind === 'vision' ? 'картини' : 'текст'}): ${list.join(', ')}`);
    return list;
}
const modelFails = new Map();     // model → failures in a row

// Gemini-style parts ([{text}, {inline_data}]) → OpenAI-style content
function toOpenAi(prompt, parts) {
    if (!parts) return prompt;
    return parts.map((p) => p.inline_data
        ? { type: 'image_url', image_url: { url: `data:${p.inline_data.mime_type};base64,${p.inline_data.data}` } }
        : { type: 'text', text: p.text });
}

async function openAiChat(provider, { system, prompt, parts, maxTokens }) {
    const list = await modelsOf(provider, parts?.some((p) => p.inline_data) ? 'vision' : 'text');
    if (!list.length) throw Object.assign(new Error('няма подходящ безплатен модел'), { drop: true });
    const model = list[0];
    const url = provider === 'cloudflare' ? `${CF_BASE}/v1/chat/completions` : 'https://openrouter.ai/api/v1/chat/completions';
    const auth = provider === 'cloudflare' ? env.CLOUDFLARE_API_TOKEN : env.OPENROUTER_API_KEY;
    try {
        const r = await fetch(url, {
            method: 'POST',
            headers: { Authorization: `Bearer ${auth}`, 'Content-Type': 'application/json', 'X-Title': 'Razkazvach video' },
            body: JSON.stringify({ model, max_tokens: maxTokens, temperature: 0.3, messages: [{ role: 'system', content: system }, { role: 'user', content: toOpenAi(prompt, parts) }] }),
            signal: AbortSignal.timeout(45000),   // a free model that thinks longer is no help here
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || d.error || d.errors?.length) {
            const msg = d.error?.message || d.errors?.[0]?.message || `HTTP ${r.status}`;
            throw Object.assign(new Error(`${model}: ${msg}`), { status: r.status, drop: r.status === 401 || r.status === 403 });
        }
        const text = String(d.choices?.[0]?.message?.content || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
        if (!text) throw new Error(`${model}: празен отговор`);
        modelFails.set(model, 0);
        return { text, model };
    } catch (e) {
        // this model gives way to the provider's next one; the provider is not blamed until none is left
        const n = (modelFails.get(model) || 0) + 1;
        modelFails.set(model, n);
        if (n >= 2 && list[0] === model) { list.shift(); log(`  ${model} отпада — ${list.length ? `следващ: ${list[0]}` : 'няма други модели'}`); }
        if (list.length && !e.drop) e.soft = true;
        throw e;
    }
}

// JSON from a model that almost follows the format: free models sometimes leave a string value
// unquoted ({"best": 2, "score": 8, "why": Shows rod-…}). The numbers are what matter; rather
// than throw a usable answer away, they are read directly.
function parseLoose(text) {
    try { return parseJson(text); } catch (e) {
        const num = (k) => text.match(new RegExp(`"${k}"\\s*:\\s*(-?\\d+(?:\\.\\d+)?)`))?.[1];
        if (num('best') == null) throw e;
        return { best: Number(num('best')), score: Number(num('score') || 0), why: (text.match(/"why"\s*:\s*"?([^"}]*)/)?.[1] || '').trim() };
    }
}

// One request for a routed task → { text, provider, model }. JSON tasks are parsed here too, so
// a model that answers with broken JSON counts as a failure and the next provider is asked.
// Google's answer when the prepaid credit of the paid key is used up (HTTP 402)
export const CREDIT_GONE = /prepayment credits are depleted|credits are depleted|\b402\b/i;
export const CREDIT_MESSAGE = 'Кредитът в Google AI Studio е изчерпан — заредете го (ai.studio → Billing) и натиснете „Опитай отново“.';
// the reason goes to the app (queue.mjs report reads VIDEO_ERROR_FILE) and the run stops
export function creditGone() {
    console.error(`\n${CREDIT_MESSAGE}`);
    if (env.VIDEO_ERROR_FILE) { try { writeFileSync(env.VIDEO_ERROR_FILE, CREDIT_MESSAGE); } catch {} }
    process.exit(3);
}
export async function ask({ task, system, prompt = '', parts = null, json = false, maxTokens = 8192, what = '', search = false }) {
    // (a free dry run of the whole path: stand-in answers, no model is asked — test/fake-models.mjs)
    // LLM_FAKE=1: every answer made up; LLM_FAKE=look: only the picture checks (the rest replays from a
    // cassette — the real scenes of a recorded run, with a new Eye tried for free)
    if (env.LLM_FAKE && (env.LLM_FAKE !== 'look' || task === 'look' || task === 'find')) {
        const { fakeAnswer } = await import('./test/fake-models.mjs');
        const j = fakeAnswer({ task, system, prompt, parts });
        return { text: JSON.stringify(j), json: j, provider: 'fake', model: 'fake' };
    }
    let last;
    for (const p of ROUTES[task] || ['gemini-paid']) {
        if (!available(p)) continue;
        try {
            let r;
            if (p.startsWith('gemini')) {
                const free = p === 'gemini-free';
                if (free) freeBusy = true;
                let g;
                try {
                    // a time limit for choosing frames (the free key: 40 s with its per-minute waits;
                    // paid: 35 s — an overloaded model is left for another one, not waited for)
                    const ms = free ? 40000 : task === 'look' ? 35000 : 0;
                    g = await generate({
                        apiKey: free ? env.GEMINI_FREE_KEY : env.GEMINI_API_KEY, task, system, prompt, parts, json, maxTokens, what, search,
                        model: p === 'gemini-paid-flash' ? 'gemini-3.8-flash' : '', signal: ms ? AbortSignal.timeout(ms) : undefined,
                    });
                } finally { if (free) freeBusy = false; }
                r = { text: g.text, model: g.model };
            } else {
                r = await openAiChat(p, { system, prompt, parts, maxTokens });
            }
            if (json) r.json = parseLoose(r.text);
            fails.set(p, 0);
            const k = `${task} · ${p}`;
            stats.set(k, (stats.get(k) || 0) + 1);
            return { ...r, provider: p };
        } catch (e) {
            last = e;
            // the paid credit is spent: nothing more can be done, stop now with a plain reason
            // (a run went on asking 40 times and ended with "no picture found — check the keys")
            if (p.startsWith('gemini-paid') && CREDIT_GONE.test(`${e.message} ${e.raw || ''}`)) creditGone();
            // a model of this provider failed but others remain: not the provider's fault
            const n = e.soft ? (fails.get(p) || 0) : (fails.get(p) || 0) + 1;
            fails.set(p, n);
            const daily = /PerDay|limit:\s*0\b/i.test(e.raw || '');
            if (p === 'gemini-free' && !daily && !e.drop) {
                // a minute's limit or a slow answer: rest a minute, then the free key again
                freeRestUntil = STEADY ? Infinity : Date.now() + 60_000;
                fails.set(p, 0);
                log(`  gemini-free почива минута (${e.message.slice(0, 80)})`);
            } else if (p.startsWith('gemini-paid')) {
                // the paid key is never dropped: an overload passes, the next request tries again
                log(`  ${p}: ${e.message.slice(0, 100)} — следващият`);
            } else if (e.drop || daily || n >= 2) { dropped.add(p); log(`  ${p} отпада до края (${daily ? 'дневният безплатен лимит свърши' : e.message.slice(0, 120)})`); }
            else log(`  ${p}: ${e.message.slice(0, 120)} — следващият`);
        }
    }
    throw last || new Error(`Няма достъпен модел за „${task}“.`);
}
