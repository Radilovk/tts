// The editing rules of a film, apart from the network and the models, so they can be tested on
// their own (scripts/video/test/rules.test.mjs) and checked on every plan (check-plan.mjs):
//   · the pauses for thought in the script ("…" reflection, "…!" accent);
//   · where a pause lands in the picture (a cut at the voice's return, the freeze, the lead-in);
//   · no picture twice in one film, and at most a share of pictures from earlier films.

// ---------- the pauses in the script ----------
// A paragraph of only "…" or "…!" is never read: the paragraph before it gets the pause. "…~" closes an idea and "…~~" a big
// turn: the picture plays on without a voice (breathe.mjs); they are not pauses that stress a line, so the cap does not count them.
export const PAUSE_MARK = /^\s*(?:…|\.{3})\s*(!?|~{1,2})\s*$/;

// text → { blocks: the paragraphs' raw text in order, pauseAfter: Set of paragraph indices,
// accentAfter: the accents among them }. prepare(block) → the block's paragraphs (make-video's
// prepareLongText); at most one pause per ~2 500 characters (the rest are dropped, last first).
export function parsePauses(text, prepare = (b) => [b]) {
    const paras = [];
    const pauseAfter = new Set(), accentAfter = new Set(), breathAfter = new Map();
    // (a "…" line glued to its paragraph by a single line break counts too)
    const norm = String(text).replace(/\r/g, '').replace(/^[ \t]*((?:…|\.{3})[ \t]*(?:!|~{1,2})?)[ \t]*$/gm, '\n$1\n');
    for (const block of norm.split(/\n[ \t]*\n+/)) {
        const m = block.match(PAUSE_MARK);
        if (m?.[1].startsWith('~')) { if (paras.length) breathAfter.set(paras.length - 1, m[1] === '~~' ? 'scene' : 'idea'); continue; }
        if (m) { if (paras.length) { pauseAfter.add(paras.length - 1); if (m[1]) accentAfter.add(paras.length - 1); } continue; }
        if (block.trim()) paras.push(...prepare(block));
    }
    const cap = Math.max(2, Math.round(paras.reduce((a, p) => a + p.length, 0) / 2500));
    [...pauseAfter].slice(cap).forEach((i) => { pauseAfter.delete(i); accentAfter.delete(i); });
    pauseAfter.forEach((i) => breathAfter.delete(i));
    return { paras, pauseAfter, accentAfter, breathAfter };
}

// The pause after a paragraph's last sentence. An accent shows the line itself on the screen: only
// a short one (≤ 90 characters); a longer line becomes a reflection. A question gets more time.
export function pauseOf(last, accent) {
    const ok = !!accent && String(last).length <= 90;
    return { len: /\?\s*$/.test(last) ? 2.2 : ok ? 2 : 1.6, style: ok ? 'accent' : 'reflect' };
}

// ---------- the pauses in the picture ----------
// sentences: [{ start, pause, pauseStyle, text }] with the voice's real times (the silence lies
// just before the next sentence's start); shots: [{ start, end, assets, … }] in order, contiguous.
// The shot under the key line ends where the voice comes back (accent) or ~0.7 s before (reflection:
// the next picture rises from black and leads the voice). A shot that runs on past the pause is split
// there; its second half starts with another of its pictures (not the one just held).
// → the number of pauses placed; shots get .beat = { style, stop, text } and .lead (seconds)
export function placeBeats(shots, sentences) {
    let n = 0;
    sentences.forEach((x, i) => {
        if (!x.pause || i + 1 >= sentences.length) return;
        const back = sentences[i + 1].start, stop = back - x.pause - 0.1;
        const j = shots.findIndex((sh) => sh.start <= stop + 0.05 && sh.end > stop);
        if (j < 0) return;
        const sh = shots[j];
        // (a shot with no other picture is not split: the next shot starts earlier instead — the
        // same picture again right after the pause would look like a mistake)
        const others = [...sh.assets.slice(1), ...(sh.stranger ? [] : [...(sh.shortlist || []), ...(sh.clips || [])])].filter((a) => assetKey(a) !== assetKey(sh.assets[0]));
        // (the film's last shot with no other picture: no pause there — the same picture would come back)
        if (sh.end > back + 1.5 && others.length) {
            shots.splice(j + 1, 0, { ...sh, start: back, assets: [...sh.assets.slice(1), sh.assets[0]], label: null, paraStart: false, beat: undefined, lead: undefined });
            sh.end = back;
        } else if (j + 1 < shots.length) { sh.end = back; shots[j + 1].start = back; }
        else { x.skipped = x.pause; x.pause = 0; return; }   // the voice's silence stays, over a moving picture
        const nx = shots[j + 1];
        // (a picture that gives the answer comes with the voice, not before it)
        const lead = x.pauseStyle === 'accent' ? 0 : Math.min(nx.reveal ? 0.2 : 0.8, x.pause * 0.4);
        if (lead) { sh.end = back - lead; nx.start = back - lead; nx.lead = lead; }
        sh.beat = { style: x.pauseStyle || 'reflect', stop, text: x.pauseStyle === 'accent' ? x.text : '' };
        nx.paraStart = false;
        n++;
    });
    return n;
}

// ---------- no repeats ----------
export const assetKey = (a) => a?.page || a?.url || a?.id || '';

// No picture twice in one film — the exact thing neither (when the story returns to a person: another
// picture of them, or none; only a name card may come back). Pictures earlier films showed (pastKeys): at most
// `share` of this film's stock shots; beyond it, or when a fresh picture is about as good, a fresh one.
// A shot that speaks of a person with no picture (.stranger) takes only its own pictures (its
// shortlist may show people). → { moved, left, fromPast, stock, pastMoved }
export function noRepeat(shots, { pastKeys = new Set(), share = 0.15 } = {}) {
    const seen = new Set();
    let moved = 0, left = 0, pastMoved = 0;
    const stock = shots.filter((sh) => !sh.assets[0]?.exact).length;
    let pastLeft = Math.floor(stock * share);
    for (const sh of shots) {
        const card = (a) => a.kind === 'card';
        // (the film's own diagram is never a repetition, and its footage is only a stand-in)
        if (sh.assets[0]?.kind === 'diagram') continue;
        // (a shot of the exact thing keeps to its exact pictures: its stock may show a stranger)
        const mine = sh.assets[0]?.exact && !card(sh.assets[0]) ? sh.assets.filter((a) => a.exact) : sh.assets;
        let fresh = mine.filter((a) => card(a) || !seen.has(assetKey(a)));
        if (pastKeys.size && fresh[0] && !fresh[0].exact && pastKeys.has(assetKey(fresh[0]))) {
            const pool = sh.stranger ? fresh : [...fresh, ...(sh.shortlist || []), ...(sh.clips || [])];
            const newer = pool.filter((a) => (a.url || a.resolve) && !a.exact && !seen.has(assetKey(a)) && !pastKeys.has(assetKey(a)));
            if (pastLeft > 0 && !newer.length) pastLeft--;
            else if (pastLeft > 0 && (newer[0]?.score ?? 0) < (fresh[0].score ?? 0) - 0.6) pastLeft--;     // clearly the better picture
            else if (newer.length) { fresh = [newer[0], ...fresh.filter((a) => a !== newer[0])]; pastMoved++; }
        }
        if (fresh[0] && fresh[0] !== sh.assets[0]) moved++;
        if (fresh.length) sh.assets = fresh;
        else {
            const alt = sh.stranger || sh.assets[0]?.exact ? null : [...(sh.shortlist || []), ...(sh.clips || [])].find((a) => (a.url || a.resolve) && !seen.has(assetKey(a)));
            if (alt) { sh.assets = [alt]; moved++; } else left++;
        }
        if (sh.assets[0]) seen.add(assetKey(sh.assets[0]));
    }
    // a shot with nothing fresh left is not shown twice: its time goes to the shot before it (or,
    // after a pause, to the one after it — the pause's shot keeps its end where the voice returns)
    for (let i = shots.length - 1; i >= 0 && shots.length > 1; i--) {
        const sh = shots[i], a = sh.assets[0];
        if (!a || a.kind === 'card' || a.kind === 'diagram' || shots.findIndex((x) => x !== sh && x.assets[0] && assetKey(x.assets[0]) === assetKey(a)) < 0) continue;
        const prev = shots[i - 1], next = shots[i + 1];
        // (a diagram keeps its own time: it would stand there, finished)
        const drawn = (x) => x?.assets[0]?.kind === 'diagram';
        if (prev && !prev.beat && !sh.lead && !drawn(prev)) { prev.end = sh.end; if (sh.beat) prev.beat = { ...sh.beat }; }
        else if (next && !sh.beat && !next.lead && !drawn(next)) { next.start = sh.start; if (sh.lead) next.lead = sh.lead; next.paraStart ||= sh.paraStart; }
        else continue;
        shots.splice(i, 1);
    }
    const fromPast = shots.filter((sh) => sh.assets[0] && !sh.assets[0].exact && pastKeys.has(assetKey(sh.assets[0]))).length;
    return { moved, left, fromPast, stock, pastMoved };
}

// ---------- the rhythm ----------
// Never three stock stills in a row (a film of stills is a slideshow): the middle one gives way to a
// clip of its own scene not shown anywhere yet (and not from an earlier film). Run last, after
// noRepeat — the passes before it (the exact pictures, the extra shots) can make such runs.
// → the number of stills swapped
export function breakStillRuns(shots, { pastKeys = new Set() } = {}) {
    const used = new Set(shots.map((s) => assetKey(s.assets[0])));
    const still = (s) => s.assets[0]?.kind === 'photo' && !s.assets[0].exact;
    let n = 0;
    for (let i = 1; i + 1 < shots.length; i++) {
        if (!(still(shots[i - 1]) && still(shots[i]) && still(shots[i + 1]))) continue;
        for (const k of [i, i + 1, i - 1]) {
            const sh = shots[k];
            const pool = sh.stranger ? sh.assets : [...sh.assets, ...(sh.shortlist || []), ...(sh.clips || [])];
            const clip = pool.find((a) => a.kind === 'video' && (a.url || a.resolve) && !used.has(assetKey(a)) && !pastKeys.has(assetKey(a)));
            if (!clip) continue;
            used.delete(assetKey(sh.assets[0]));
            sh.assets = [clip, ...sh.assets.filter((a) => a !== clip)];
            used.add(assetKey(clip));
            n++;
            break;
        }
    }
    return n;
}

// ---------- the voice at a pause ----------
// A take ends at every pause (make-video), and the narrator is asked to close each passage as a
// finished thought: slower on the last words, the pitch falling and settling, the sound left to fade
// — the silence then belongs to the line, not to a button. (Short: the TTS takes ≤ 160 characters
// of style, and long directions make it drift.)
const CLOSING = {
    bg: 'последното изречение на абзаца — по-бавно, с падаща, завършена интонация, оставяй го да заглъхне',
    en: 'the last sentence of a passage slower, with a falling, settled cadence, letting it fade',
};
export function closingStyle(base, lang) {
    return `${base}; ${CLOSING[lang] || CLOSING.en}`.slice(0, 160);
}

// A breath or a short word? A word has a voice: most of its sound lies under ~1 kHz; a breath is hiss (measured on a film's
// own voice: its breaths up to 0.29, "fat" 0.38, "wrong" 0.58). → the share of [a, b) under ~1 kHz
export const VOICED = 0.33;
export function voiced(pcm, a, b, rate) {
    const k = 1 - Math.exp(-2 * Math.PI * 1000 / rate);
    let l1 = 0, l2 = 0, low = 0, all = 0;
    for (let i = Math.max(0, a); i < Math.min(pcm.length, b); i++) { l1 += k * (pcm[i] - l1); l2 += k * (l1 - l2); low += l2 * l2; all += pcm[i] * pcm[i]; }
    return all ? low / all : 0;
}

// Where the line has died away before `next` (the sample where the next sentence begins): the end of
// the last sustained speech + ~0.25 s of its natural decay. A breath just before the next sentence
// (a short sound after a quiet gap) is passed over: the silence goes before it, so the voice breathes
// in after the pause, as a narrator does, not before it.
export function afterTail(pcm, next, rate) {
    const F = Math.round(rate * 0.01);
    const from = Math.max(0, next - Math.round(rate * 4));
    const n = Math.floor((next - from) / F);
    if (n < 5) return next;
    const e = new Float64Array(n);
    for (let f = 0; f < n; f++) { let s = 0; for (let i = from + f * F, z = i + F; i < z; i++) s += pcm[i] * pcm[i]; e[f] = s / F; }
    const loud = Float64Array.from(e).sort()[Math.floor(n * 0.9)] || 0;
    const quiet = (f) => e[f] < Math.max(loud * 0.03, 1);
    let f = n - 1;
    for (;;) {
        while (f >= 0 && quiet(f)) f--;
        if (f < 0) return next;
        // a sound run: a breath if short (< 0.4 s), quiet before it (≥ 0.12 s) and without a voice (a last word after
        // a "…" is as short: a film's two seconds of silence once went before its last word, "wrong")
        let g = f;
        while (g >= 0 && !quiet(g)) g--;
        let q = g;
        while (q >= 0 && quiet(q)) q--;
        if (f - g < 40 && g - q >= 12 && q >= 0 && f < n - 1 && voiced(pcm, from + (g + 1) * F, from + (f + 1) * F, rate) < VOICED) { f = g; continue; }
        break;
    }
    // (never into the sound that follows: 0.25 s after "all" lay in the middle of "three", and the film's two seconds of
    // silence split that word)
    let k = f + 1;
    while (k < n && quiet(k)) k++;
    const end = from + (f + 1) * F + Math.round(rate * 0.25), sound = k < n ? from + Math.max(f + 1, k - 2) * F : next;
    return Math.min(next, end, sound);
}

// Words cut while the voice was still loud: a stretch of pure silence (≥ 0.1 s of zeros) that begins, or ends, within 60 ms of
// full voice. A word that ends by itself falls for longer than that. (Even after softEdges' 50 ms fall it is found.)
// → [seconds]
export function cutWords(pcm, rate) {
    const out = [], w = Math.round(rate * 0.02), min = Math.round(rate * 0.1);
    const db = (a, b) => { let q = 0; a = Math.max(0, a); b = Math.min(pcm.length, b); for (let i = a; i < b; i++) q += pcm[i] * pcm[i]; return 10 * Math.log10(q / Math.max(1, b - a) / 32768 ** 2 + 1e-12); };
    for (let i = 0; i < pcm.length;) {
        if (Math.abs(pcm[i]) > 1) { i++; continue; }
        let j = i;
        while (j < pcm.length && Math.abs(pcm[j]) <= 1) j++;
        if (j - i >= min && i > 0 && db(i - 3 * w, i - 2 * w) > CUT_DB) out.push(i / rate);
        i = j;
    }
    return out;
}
const CUT_DB = -24;             // 40–60 ms before pure silence a word that ends by itself is at -34 or lower; the cut "three" was at -17

// The pauses put into the voice: holes = [{ next, len }] (samples), in order. Each silence goes after
// the line's natural tail (afterTail), the sound fading out over 40 ms before it and back in after,
// so no click and no cut. The sentence times move by the same lengths (the silence lies before the
// next sentence either way).
export function insertSilences(pcm, rate, holes) {
    const out = new Int16Array(pcm.length + holes.reduce((a, h) => a + h.len, 0));
    const fade = Math.round(rate * 0.04);
    let from = 0, to = 0;
    for (const h of holes) {
        const next = Math.min(pcm.length, h.next);
        const at = Math.max(from, afterTail(pcm, next, rate));
        out.set(pcm.subarray(from, at), to);
        to += at - from;
        for (let i = 1; i <= fade && to - i >= 0; i++) out[to - i] = Math.round(out[to - i] * (i / fade));
        to += h.len;
        from = at;
        for (let i = 0; i < fade && from + i < pcm.length; i++) pcm[from + i] = Math.round(pcm[from + i] * (i / fade));
    }
    out.set(pcm.subarray(from), to);
    return out;
}
