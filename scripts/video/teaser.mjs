// THE TEASER: a film may open with its three strongest claims, thrown one after another, and then stop dead
// (the owner, 30.12.2026, on a hand-made sample: "I like it, go"). In the script it is what stands before a "…!"
// in the first 30 seconds; a "…" INSIDE a sentence stands before the word that strikes:
//   Her doctors give her… potato chips.
// From that alone, with no model:
//   · a new moving picture about every second, a cut exactly where the voice comes back after its "…";
//   · on that word the picture jumps closer in a flash (render.mjs), with a boom under it (sound.mjs);
//   · on the last word everything stops: the picture freezes and dims (never to black), the sound is cut;
//   · no words on the screen.
// The pictures are the ones the Eye approved for each sentence; a script's own `visuals` may pin some:
// (a clip or photo by its address, or a file of the repository: video/media/…)
//   "teaser": [{ "cue": "potato chips", "url": "https://…mp4", "at": 3, "page": "…", "source": "…", "license": "…" },
//              { "cue": "A zoo bans bananas", "visual": "a monkey eating", "queries": ["monkey eating"] }]
import { assetKey, voiced, VOICED, cutWords } from './edit.mjs';
import { pausesOf } from './fit.mjs';

export const TEASE = 30;         // a pause this early ends a teaser
export const PIECE = 1.05;       // about how long one picture stands
const LEAST = 0.6;               // never shorter…
const BLOW = 0.3;                // …but the striking word may be one short syllable ("fat")
const INNER = /^(.*?\S)\s*(?:…|\.{3})\s+(\S.*)$/s;
const plain = (t) => String(t).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// the last sentence of the teaser, or -1. (estimated times are longer than the voice's: `limit`)
export function teaserLast(sentences, limit = TEASE) {
    const i = sentences.findIndex((x) => x.pause && x.pauseStyle === 'accent');
    return i > 0 && i + 1 < sentences.length && sentences[i + 1].start - sentences[i].pause <= limit ? i : -1;
}

// every teaser sentence a scene of its own (a director may join two), nothing held back: a teaser says it outright
export function teaserScenes(scenes, last, own = [], sentences = []) {
    if (last < 0) return scenes;
    const out = [];
    for (const s of scenes) {
        if (s.from > last) { out.push(s); continue; }
        for (let i = s.from; i <= Math.min(s.to, last); i++) {
            const mine = own.filter((o) => o.cue && !o.url && plain(sentences[i]?.text).includes(plain(o.cue)));
            const queries = [...new Set([...mine.flatMap((o) => o.queries || []), ...(s.queries || [])])].slice(0, 4);
            out.push({ ...s, from: i, to: i, queries, visual: mine.map((o) => o.visual).filter(Boolean).join('; ') || s.visual, tease: true, hold: null, reveal: false, subject: mine.length ? null : s.subject });
        }
        if (s.to > last) out.push({ ...s, from: last + 1 });
    }
    return out;
}

// the voice's silences with the breaths taken for silence too: [[from, to]] seconds. (The narrator breathed in after
// "potato chips"; the quiet before the breath was taken for the "…", and the film's first strike was lost.)
export function hushes(pcm, rate) {
    const out = [];
    for (const [a, b] of pausesOf(pcm, rate, 0.1)) {
        const p = out.at(-1);
        if (p && a - p[1] < 0.4 && voiced(pcm, Math.round(p[1] * rate), Math.round(a * rate), rate) < VOICED) p[1] = b;
        else out.push([a, b]);
    }
    return out;
}

// What the finished voice shows, checked before the pictures are paid for: every "…" of the teaser has its silence, and no
// word is left behind an inserted silence (both happened in one film: "potato chips" without its strike, and "wrong" said
// after the two seconds instead of before them). wav: the samples' bytes. → [what is wrong]
export function voiceFaults(wav, rate, sentences) {
    const out = [], pcm = new Int16Array(wav.buffer.slice(wav.byteOffset, wav.byteOffset + (wav.byteLength & ~1)));
    for (const t of cutWords(pcm, rate)) out.push(`отрязана дума на ${t.toFixed(1)} с, в „${(sentences.filter((x) => x.start <= t).at(-1)?.text || '').slice(-50)}“`);
    const last = teaserLast(sentences);
    if (last >= 0) {
        const back = sentences[last + 1].start, pauses = hushes(pcm.subarray(0, Math.round(rate * (back + 1))), rate);
        const hit = strikes(sentences, last, pauses);
        for (const h of hit) if (!h.heard) out.push(`тийзърът: няма пауза преди „${h.word.slice(0, 40)}“ — ударът ще се изгуби`);
    }
    sentences.forEach((x, i) => {
        if (!x.pause || i + 1 >= sentences.length) return;
        // (the inserted silence is the only stretch of pure zeros that long: from its end to the next sentence)
        const next = Math.round(sentences[i + 1].start * rate), from = Math.max(0, next - Math.round((x.pause + 3) * rate));
        let run = 0, end = -1;
        for (let k = from; k < next; k++) { if (Math.abs(pcm[k]) <= 2) { run++; if (run > x.pause * rate * 0.8) end = k; } else run = 0; }
        if (end < 0) return;
        const a = end + Math.round(0.02 * rate), b = next - Math.round(0.12 * rate);
        for (const [s, e] of loud(pcm, a, b, rate)) if (e - s > 0.12 * rate && voiced(pcm, s, e, rate) >= VOICED) { out.push(`след тишината (${(end / rate).toFixed(1)} с) е останала дума от „${x.text.slice(-40)}“`); break; }
    });
    return out;
}
// the stretches of sound in [a, b)
function loud(pcm, a, b, rate) {
    const F = Math.round(rate * 0.01), out = [];
    for (let i = a; i + F <= b; i += F) {
        let s = 0; for (let k = i; k < i + F; k++) s += pcm[k] * pcm[k];
        if (s / F < 250 * 250) continue;
        const p = out.at(-1); if (p && i - p[1] <= 4 * F) p[1] = i + F; else out.push([i, i + F]);
    }
    return out;
}

// where the striking words begin: [{ i, t, word }] — by the voice's own silence near the place of the "…"
export function strikes(sentences, last, pauses = []) {
    const out = [];
    for (let i = 0; i <= last; i++) {
        const x = sentences[i], m = x.text.match(INNER);
        if (!m) continue;
        const end = sentences[i + 1].start - (x.pause || 0), est = x.start + (end - x.start) * ((m[1].length + 2) / (x.text.length + 2));
        const p = pauses.filter(([a, b]) => a > x.start + 0.2 && b < end - 0.12 && Math.abs((a + b) / 2 - est) < 1.2)
            .sort((a, b) => (b[1] - b[0] - 0.3 * Math.abs(b[1] - est)) - (a[1] - a[0] - 0.3 * Math.abs(a[1] - est)))[0];
        out.push({ i, t: Math.round((p ? p[1] : est) * 100) / 100, word: m[2], heard: !!p });
    }
    return out;
}

// shots (in order, contiguous) → the same with [0, the voice's return) cut anew. cands(i) = the approved pictures of
// sentence i, best first; own = the pinned clips. → the number of the teaser's shots (0: left as it was)
export function cutTeaser(shots, sentences, last, { pauses = [], cands = () => [], own = [] } = {}) {
    if (last < 0) return 0;
    const back = sentences[last + 1].start, hit = new Map(strikes(sentences, last, pauses).map((s) => [s.i, s]));
    const parts = [];               // { i, start, end, strike, text }
    for (let i = 0; i <= last; i++) {
        const a = sentences[i].start, b = sentences[i + 1].start, h = hit.get(i);
        const cuts = (from, to) => { const n = Math.max(1, Math.round((to - from) / PIECE)); return Array.from({ length: n }, (_, k) => [from + ((to - from) * k) / n, from + ((to - from) * (k + 1)) / n]); };
        const ok = h && h.t - a >= LEAST && b - h.t >= BLOW;
        for (const [s, e] of cuts(a, ok ? h.t : i === last ? b - (sentences[i].pause || 0) : b)) parts.push({ i, start: s, end: e });
        if (ok) parts.push({ i, start: h.t, end: b, strike: true, word: h.word });
        else parts.at(-1).end = b;
    }
    // (what the story itself shows stays its own: a picture in both would be taken for a mistake, edit.mjs noRepeat)
    const story = new Set(shots.filter((s) => s.end > back + 0.05 && (s.start >= back - 0.05 || s.assets.length < 2)).map((s) => assetKey(s.assets[0])));
    const list = (i) => cands(i).filter((c) => !story.has(assetKey(c)));
    const used = new Set(), take = (a) => { used.add(assetKey(a)); return { ...a, ok: true }; };
    // the pinned clips first, each on its words: on the strike if the cue is said there, else by its place in the sentence
    for (const o of own.filter((x) => x.url)) {
        const cue = plain(o.cue), i = sentences.findIndex((x, k) => k <= last && plain(x.text).includes(cue));
        if (i < 0) continue;
        const mine = parts.filter((p) => p.i === i && !p.asset), st = mine.find((p) => p.strike && plain(p.word).includes(cue));
        const before = mine.filter((p) => !p.strike), at = plain(sentences[i].text).indexOf(cue) / Math.max(1, plain(sentences[i].text).length);
        const t = sentences[i].start + at * (sentences[i + 1].start - (sentences[i].pause || 0) - sentences[i].start);
        const p = st || before.find((x) => t < x.end - 0.05) || before.at(-1);
        if (p) p.asset = take({ kind: /\.(jpe?g|png|webp)(\?|$)/i.test(o.url) ? 'photo' : 'video', url: o.url, page: o.page || o.url, source: o.source || '', author: o.author || o.source || '', license: o.license || '', duration: 0, score: 9, ...(o.at != null ? { from: o.at } : {}), mine: true });
    }
    for (const p of [...parts].sort((a, b) => (b.strike ? 1 : 0) - (a.strike ? 1 : 0) || a.start - b.start)) {
        if (p.asset) continue;
        // (each piece of a sentence from another of its searches, while there is one)
        // (and before a striking word none that shows it: a bowl of crisps stood under "her doctors give her…", and in the
        // next film falling crisps under the sentence before it)
        const told = [...hit.values()].filter((h) => h.i > p.i || (h.i === p.i && !p.strike)).flatMap((h) => plain(h.word).split(' ')).filter((w) => w.length > 2);
        const free = list(p.i).filter((c) => !used.has(assetKey(c)) && !told.some((w) => plain(`${c.q || ''} ${c.tags || ''} ${c.title || ''} ${c.page || ''}`).includes(w))), had = new Set(parts.filter((x) => x.i === p.i && x.asset?.q).map((x) => x.asset.q));
        const c = free.find((x) => x.kind === 'video' && x.q && !had.has(x.q)) || free.find((x) => x.kind === 'video') || free[0];
        if (c) p.asset = take(c);
    }
    // a piece with no picture of its own gives its time to the one before it (a strike never moves: its picture
    // is found first), at the very start to the one after
    for (let k = 0; k < parts.length; k++) {
        if (parts[k].asset) continue;
        if (k && !(parts[k].strike)) parts[k - 1].end = parts[k].end;
        else if (parts[k].strike && k) { parts[k].asset = { ...parts[k - 1].asset }; parts[k].same = true; continue; }
        else if (parts[1]?.asset) parts[1].start = parts[0].start;
        else return 0;
        parts.splice(k--, 1);
    }
    const rest = shots.filter((s) => s.end > back + 0.05).map((s) => ({ ...s, start: Math.max(s.start, back), tease: undefined }));   // (its scene may have been a teaser's)
    if (!rest.length) return 0;
    // (what the teaser shows, the film does not show again: a shot that had it takes its stand-in)
    for (const s of rest) if (used.has(assetKey(s.assets[0]))) { const alt = s.assets.filter((a) => !used.has(assetKey(a))); if (alt.length) s.assets = alt; }
    rest[0] = { ...rest[0], start: back, paraStart: false };
    // (a strike with no other picture is the same shot going on, closer)
    const all = parts.filter((p) => !p.same), made = all.map((p, k) => {
        const spare = list(p.i).filter((c) => !used.has(assetKey(c))).slice(0, 2).map(take);
        const end = k + 1 < all.length ? all[k + 1].start : back, late = parts.find((q) => q.same && q.start > p.start && q.start < end);
        return { start: p.start, end, text: sentences[p.i].text, visual: '', assets: [p.asset, ...spare], label: null, paraStart: false, tease: true, ...(p.strike ? { strike: 0 } : late ? { strike: late.start - p.start } : {}) };
    });
    shots.splice(0, shots.length, ...made, ...rest);
    return made.length;
}
