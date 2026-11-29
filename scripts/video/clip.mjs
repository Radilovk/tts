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
