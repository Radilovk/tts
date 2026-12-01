// Local CLIP (OpenAI CLIP ViT-B/32, quantized ONNX via @huggingface/transformers): ranks every
// candidate frame against the English description of the scene, on the CPU of the runner, for
// free (~3 s to load, a few ms per picture). The vision model then looks only at the best few.
// Optional: without the package (npm i --no-save @huggingface/transformers) nothing is ranked
// and the candidates go to the vision model in search order, as before.

const ID = 'Xenova/clip-vit-base-patch32';
let models = null;          // null = not tried yet, false = unavailable

async function load(log) {
    if (models !== null) return models;
    try {
        const t = await import('@huggingface/transformers');
        const [tok, text, proc, vis] = await Promise.all([
            t.AutoTokenizer.from_pretrained(ID), t.CLIPTextModelWithProjection.from_pretrained(ID, { dtype: 'q8' }),
            t.AutoProcessor.from_pretrained(ID), t.CLIPVisionModelWithProjection.from_pretrained(ID, { dtype: 'q8' }),
        ]);
        models = { t, tok, text, proc, vis };
        log('CLIP: зареден (локално класиране на кадрите)');
    } catch (e) {
        models = false;
        log(`CLIP не е наличен (${e.message.slice(0, 100)}) — кандидатите отиват направо за преглед`);
    }
    return models;
}

const unit = (v) => { const n = Math.hypot(...v) || 1; return v.map((x) => x / n); };
const embCache = new Map();     // thumb URL → embedding (a candidate can come back for another scene)

// → the same items with `.clip` (cosine similarity), best first; or null when CLIP is unavailable
// items: [{ thumbUrl, data: base64 }]
export async function rankByClip(description, items, log = () => {}) {
    const m = await load(log);
    if (!m || !items.length) return null;
    const { text_embeds } = await m.text(m.tok([description], { padding: true, truncation: true }));
    const q = unit(text_embeds.tolist()[0]);
    const todo = items.filter((it) => !embCache.has(it.thumbUrl));
    for (let i = 0; i < todo.length; i += 16) {
        const batch = todo.slice(i, i + 16);
        const imgs = [], ok = [];
        for (const it of batch) {
            try { imgs.push(await m.t.RawImage.fromBlob(new Blob([Buffer.from(it.data, 'base64')]))); ok.push(it); } catch {}
        }
        if (!imgs.length) continue;
        const { image_embeds } = await m.vis(await m.proc(imgs));
        image_embeds.tolist().forEach((v, k) => embCache.set(ok[k].thumbUrl, unit(v)));
    }
    return items.filter((it) => embCache.has(it.thumbUrl))
        .map((it) => ({ ...it, clip: embCache.get(it.thumbUrl).reduce((a, x, k) => a + x * q[k], 0) }))
        .sort((a, b) => b.clip - a.clip);
}

// Is any of these frames junk — a logo, a title card, text on a plain background, a black
// screen — rather than the scene? Checked on frames from the very part of a clip that will be
// used (a clip's thumbnail can look fine while its middle is an outro or a software logo).
// → true / false; null when CLIP is unavailable.
const JUNK = ['a software logo on a plain background', 'a title card with text', 'white text on a black screen', 'a black screen', 'a slide with text and a logo'];
let junkEmb = null;
// measured: logo/outro frames 0.058–0.074, real archival and lab frames at most 0.036
const JUNK_MARGIN = 0.05;
export async function looksLikeJunk(frames, visual, log = () => {}) {
    const m = await load(log);
    if (!m || !frames.length) return null;
    if (!junkEmb) junkEmb = (await m.text(m.tok(JUNK, { padding: true, truncation: true }))).text_embeds.tolist().map(unit);
    const want = unit((await m.text(m.tok([visual], { padding: true, truncation: true }))).text_embeds.tolist()[0]);
    const imgs = [];
    for (const f of frames) { try { imgs.push(await m.t.RawImage.fromBlob(new Blob([f]))); } catch {} }
    if (!imgs.length) return null;
    const dot = (a, b) => a.reduce((s, x, k) => s + x * b[k], 0);
    return (await m.vis(await m.proc(imgs))).image_embeds.tolist().map(unit)
        .some((v) => { const m2 = Math.max(...junkEmb.map((j) => dot(v, j))) - dot(v, want); return m2 > JUNK_MARGIN; });
}

// A blank frame — film leader, an empty sheet, a plain wall — that the logo check does not catch
// (the start of a real archive reel). Measured: a blank leader frame "blank sheet" +0.012 over
// "a real scene"; real frames −0.012…−0.028. Used only together with a flat-picture check
// (render.mjs), so a bright-field microscope view is not taken for blank.
const BLANK = ['a blank sheet of paper', 'an empty plain surface with no picture'];
let blankEmb = null;
export async function looksBlank(frames, log = () => {}) {
    const m = await load(log);
    if (!m || !frames.length) return null;
    if (!blankEmb) blankEmb = (await m.text(m.tok([...BLANK, 'a photo of a real scene'], { padding: true, truncation: true }))).text_embeds.tolist().map(unit);
    const imgs = [];
    for (const f of frames) { try { imgs.push(await m.t.RawImage.fromBlob(new Blob([f]))); } catch {} }
    if (!imgs.length) return null;
    const dot = (a, b) => a.reduce((s, x, k) => s + x * b[k], 0);
    return (await m.vis(await m.proc(imgs))).image_embeds.tolist().map(unit)
        .every((v) => Math.max(dot(v, blankEmb[0]), dot(v, blankEmb[1])) - dot(v, blankEmb[2]) > 0.006);
}

// Similarity of already-embedded frames (rankByClip embedded them) to some texts:
// → [[sim(item, text) for each text] for each item]; null when CLIP is unavailable
export async function textSims(texts, items, log = () => {}) {
    const m = await load(log);
    if (!m) return null;
    const T = (await m.text(m.tok(texts, { padding: true, truncation: true }))).text_embeds.tolist().map(unit);
    return items.map((it) => {
        const v = embCache.get(it.thumbUrl || it.thumb);
        return v ? T.map((t) => t.reduce((s, x, k) => s + x * v[k], 0)) : T.map(() => 0);
    });
}

// How alike two already-embedded pictures are (cosine of their CLIP image embeddings): 1 for the
// same picture; frames of one shoot (the same scene filmed again, a series of micrographs) are
// very close. → number, or null when either was not embedded (or CLIP is unavailable)
export function imageSim(a, b) {
    const x = embCache.get(a), y = embCache.get(b);
    return x && y ? x.reduce((s, v, k) => s + v * y[k], 0) : null;
}
