// Which AI does which job in the video pipeline — the expensive model only where it pays off.
//
//   plan, write  (js/writer.js, paid Gemini Neon): few calls, Bulgarian prose — the text IS the
//                product, so the strongest model writes it. Not routed here.
//   voice        (paid Gemini TTS): the best Bulgarian voice. Not routed here.
//   edit         Bulgarian rewrite for the ear, the whole text, mechanical: Gemini on the FREE
//                key first (good Bulgarian), the paid key only when the free quota is spent.
//   scenes       English JSON (what each shot shows): a strong free model — Cloudflare Workers AI,
//                OpenRouter free, Gemini free key — the paid key last.
//   look         which candidate frame fits: a local CLIP model (scripts/video/clip.mjs) ranks
//                every candidate for free; a free vision model sees only the best few, once
//                per scene — Cloudflare, OpenRouter free, Gemini free key, the paid key last.
//
// A provider without credentials is skipped; one that fails twice in a row (quota, outage,
// a model it does not have) is dropped for the rest of the run. The paid Gemini key is always
// the last resort, so a video is never lost to a free tier.
//
// Credentials (environment / GitHub secrets): CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID
// (token with "Workers AI: Read" permission), OPENROUTER_API_KEY, GEMINI_FREE_KEY, GEMINI_API_KEY.
// Models can be pinned: CF_TEXT_MODEL, CF_VISION_MODEL, OR_TEXT_MODEL, OR_VISION_MODEL.

import { generate, parseJson } from '../../js/writer.js';

const env = process.env;
const CF_BASE = env.CLOUDFLARE_ACCOUNT_ID ? `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/ai` : '';

const ROUTES = {
    scenes: ['cloudflare', 'openrouter', 'gemini-free', 'gemini-paid'],
    look: ['cloudflare', 'openrouter', 'gemini-free', 'gemini-paid'],
    edit: ['gemini-free', 'gemini-paid'],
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

function available(p) {
    if (dropped.has(p)) return false;
    if (p === 'cloudflare') return !!(env.CLOUDFLARE_API_TOKEN && CF_BASE);
    if (p === 'openrouter') return !!env.OPENROUTER_API_KEY;
    if (p === 'gemini-free') return !!env.GEMINI_FREE_KEY;
    if (p === 'gemini-paid') return !!env.GEMINI_API_KEY;
    return false;
}

// ---- model lists (once per run) ----
const modelCache = new Map();
async function pickModel(provider, kind) {
    const pinned = provider === 'cloudflare' ? (kind === 'vision' ? env.CF_VISION_MODEL : env.CF_TEXT_MODEL)
        : (kind === 'vision' ? env.OR_VISION_MODEL : env.OR_TEXT_MODEL);
    if (pinned) return pinned;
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
    const model = PREFER[provider][kind].map((re) => names.find((n) => re.test(n))).find(Boolean)
        // the list could not be read: the usual first choice, tried as is
        || (names.length ? '' : (provider === 'cloudflare' ? (kind === 'vision' ? '@cf/meta/llama-4-scout-17b-16e-instruct' : '@cf/openai/gpt-oss-120b') : ''));
    modelCache.set(key, model);
    if (model) log(`  ${provider} (${kind === 'vision' ? 'картини' : 'текст'}): ${model}`);
    return model;
}

// Gemini-style parts ([{text}, {inline_data}]) → OpenAI-style content
function toOpenAi(prompt, parts) {
    if (!parts) return prompt;
    return parts.map((p) => p.inline_data
        ? { type: 'image_url', image_url: { url: `data:${p.inline_data.mime_type};base64,${p.inline_data.data}` } }
        : { type: 'text', text: p.text });
}

async function openAiChat(provider, { system, prompt, parts, maxTokens }) {
    const model = await pickModel(provider, parts?.some((p) => p.inline_data) ? 'vision' : 'text');
    if (!model) throw Object.assign(new Error('няма подходящ безплатен модел'), { drop: true });
    const url = provider === 'cloudflare' ? `${CF_BASE}/v1/chat/completions` : 'https://openrouter.ai/api/v1/chat/completions';
    const auth = provider === 'cloudflare' ? env.CLOUDFLARE_API_TOKEN : env.OPENROUTER_API_KEY;
    const r = await fetch(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${auth}`, 'Content-Type': 'application/json', 'X-Title': 'Razkazvach video' },
        body: JSON.stringify({ model, max_tokens: maxTokens, temperature: 0.3, messages: [{ role: 'system', content: system }, { role: 'user', content: toOpenAi(prompt, parts) }] }),
        signal: AbortSignal.timeout(180000),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || d.error || d.errors?.length) {
        const msg = d.error?.message || d.errors?.[0]?.message || `HTTP ${r.status}`;
        throw Object.assign(new Error(`${model}: ${msg}`), { status: r.status, drop: r.status === 401 || r.status === 403 });
    }
    const text = String(d.choices?.[0]?.message?.content || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
    if (!text) throw new Error(`${model}: празен отговор`);
    return { text, model };
}

// One request for a routed task → { text, provider, model }. JSON tasks are parsed here too, so
// a model that answers with broken JSON counts as a failure and the next provider is asked.
export async function ask({ task, system, prompt = '', parts = null, json = false, maxTokens = 8192, what = '' }) {
    let last;
    for (const p of ROUTES[task] || ['gemini-paid']) {
        if (!available(p)) continue;
        try {
            let r;
            if (p.startsWith('gemini')) {
                const g = await generate({ apiKey: p === 'gemini-free' ? env.GEMINI_FREE_KEY : env.GEMINI_API_KEY, task, system, prompt, parts, json, maxTokens, what });
                r = { text: g.text, model: g.model };
            } else {
                r = await openAiChat(p, { system, prompt, parts, maxTokens });
            }
            if (json) r.json = parseJson(r.text);
            fails.set(p, 0);
            const k = `${task} · ${p}`;
            stats.set(k, (stats.get(k) || 0) + 1);
            return { ...r, provider: p };
        } catch (e) {
            last = e;
            const n = (fails.get(p) || 0) + 1;
            fails.set(p, n);
            if (e.drop || n >= 2) { dropped.add(p); log(`  ${p} отпада до края (${e.message.slice(0, 120)})`); }
            else log(`  ${p}: ${e.message.slice(0, 120)} — следващият`);
        }
    }
    throw last || new Error(`Няма достъпен модел за „${task}“.`);
}
