import { createHash } from 'node:crypto';
import { mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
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

// A recorded or replayed run (scripts/video/test/replay.mjs) keeps CLIP's embeddings with the network
// answers: computed on another machine the numbers differ in the last digits, the ranking of near
// ties changes, and the replay then asks the models about other pictures than the recording did.
const REC = process.env.REPLAY && process.env.REPLAY_DIR ? join(process.env.REPLAY_DIR, 'clip') : null;
if (REC) mkdirSync(REC, { recursive: true });
const recFile = (kind, data) => join(REC, `${kind}-${createHash('sha256').update(data).digest('hex').slice(0, 32)}.json`);
async function cached(kind, keys, compute) {
    if (!REC) return compute(keys.map((_, i) => i));
    const out = keys.map((k) => { const f = recFile(kind, k); return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null; });
    const miss = out.map((v, i) => (v ? -1 : i)).filter((i) => i >= 0);
    if (miss.length) {
        const got = await compute(miss);
        miss.forEach((i, k) => { out[i] = got[k]; if (got[k]) writeFileSync(recFile(kind, keys[i]), JSON.stringify(got[k].map((x) => Math.round(x * 1e6) / 1e6))); });
    }
    return out;
}
// unit text embeddings of texts; unit image embeddings of pictures (Buffers) — null for one that cannot be read
async function textEmbeds(m, texts) {
    return cached('t', texts, async (idx) => (await m.text(m.tok(idx.map((i) => texts[i]), { padding: true, truncation: true }))).text_embeds.tolist().map(unit));
}
async function imageEmbeds(m, bufs) {
    return cached('i', bufs, async (idx) => {
        const imgs = [], ok = [];
        for (const i of idx) { try { imgs.push(await m.t.RawImage.fromBlob(new Blob([bufs[i]]))); ok.push(i); } catch {} }
        const res = idx.map(() => null);
        if (imgs.length) (await m.vis(await m.proc(imgs))).image_embeds.tolist().forEach((v, k) => { res[idx.indexOf(ok[k])] = unit(v); });
        return res;
    });
}
const embCache = new Map();     // thumb URL → embedding (a candidate can come back for another scene)

// → the same items with `.clip` (cosine similarity), best first; or null when CLIP is unavailable
// items: [{ thumbUrl, data: base64 }]
export async function rankByClip(description, items, log = () => {}) {
    const m = await load(log);
    if (!m || !items.length) return null;
    const q = (await textEmbeds(m, [description]))[0];
    const todo = items.filter((it) => !embCache.has(it.thumbUrl));
    for (let i = 0; i < todo.length; i += 16) {
        const batch = todo.slice(i, i + 16);
        (await imageEmbeds(m, batch.map((it) => Buffer.from(it.data, 'base64')))).forEach((v, k) => { if (v) embCache.set(batch[k].thumbUrl, v); });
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
    if (!junkEmb) junkEmb = await textEmbeds(m, JUNK);
    const want = (await textEmbeds(m, [visual]))[0];
    const embs = (await imageEmbeds(m, frames.map((f) => Buffer.from(f)))).filter(Boolean);
    if (!embs.length) return null;
    const dot = (a, b) => a.reduce((s, x, k) => s + x * b[k], 0);
    return embs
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
    if (!blankEmb) blankEmb = await textEmbeds(m, [...BLANK, 'a photo of a real scene']);
    const embs = (await imageEmbeds(m, frames.map((f) => Buffer.from(f)))).filter(Boolean);
    if (!embs.length) return null;
    const dot = (a, b) => a.reduce((s, x, k) => s + x * b[k], 0);
    return embs
        .every((v) => Math.max(dot(v, blankEmb[0]), dot(v, blankEmb[1])) - dot(v, blankEmb[2]) > 0.006);
}

// Similarity of already-embedded frames (rankByClip embedded them) to some texts:
// → [[sim(item, text) for each text] for each item]; null when CLIP is unavailable
export async function textSims(texts, items, log = () => {}) {
    const m = await load(log);
    if (!m) return null;
    const T = await textEmbeds(m, texts);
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

// How alike each frame is to one reference picture (the thumbnail the Eye approved): the render
// takes the part of a clip that looks like what was approved. → [sim per frame] or null
export async function frameSims(ref, frames, log = () => {}) {
    const m = await load(log);
    if (!m || !frames.length) return null;
    const [r, ...f] = await imageEmbeds(m, [ref, ...frames]);
    if (!r) return null;
    return f.map((v) => (v ? v.reduce((s, x, k) => s + x * r[k], 0) : null));
}
