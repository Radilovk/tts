// Stand-in answers for the models, so the whole footage stage can run free (with a recorded cassette
// for the searches): it proves the code path works — no crash, every link reached, the rule check on
// its draft — before a paid check. It says nothing of the pictures' quality.
//   LLM_FAKE=1 REPLAY=replay REPLAY_DIR=<cassette> REPLAY_LIVE_FREE=1 node --import ./scripts/video/test/replay.mjs \
//     scripts/video/make-video.mjs <text> --stage footage --no-review --out <dir> …
const textOf = (prompt, parts) => [prompt, ...(parts || []).map((p) => p.text || '')].join('\n');

export function fakeAnswer({ task, system = '', prompt = '', parts = null }) {
    const all = textOf(prompt, parts);
    // the film's turns (turns.mjs): one every eight sentences
    if (/chain of changes/.test(system)) {
        const n = (all.match(/^\d+\. /gm) || []).length;
        const list = Array.from({ length: Math.floor(n / 8) }, (_, k) => ({ belief: k * 8, question: k * 8 + 3, answer: k * 8 + 6, was: 'fake belief', secret: 'fake secret', now: 'fake truth', size: k % 3 ? 5 : 9 }));
        return { turns: list, main: list.length - 1 };
    }
    // the film's own diagrams (diagrams.mjs): one of the simplest, over the sentences at 40 % of the text; one that must be refused
    if (/motion designer/.test(system)) {
        const ss = all.split('The narration:\n')[1].split(/(?<=[.!?])\s+/).filter((x) => x.split(' ').length > 6 && !/PAUSE/.test(x));
        const k = Math.floor(ss.length * 0.4), w = (s, a = 0, n = 5) => s.split(' ').slice(a, a + n).join(' ');
        return { diagrams: [{ kind: 'zoom', from: w(ss[k]), to: w(ss[k + 1]), levels: [{ icon: 'body' }, { icon: 'liver', cue: w(ss[k + 1]) }] }, { kind: 'share', from: w(ss[2]), to: w(ss[3]), groups: [{ of: 77, lit: 13, cue: w(ss[2]) }] }], proofs: [{ cue: w(ss[k + 6]), source: 1 }] };
    }
    // another idea for a scene no library had a picture for (make-video.mjs IDEA_SYSTEM)
    if (/documentary's picture researcher/.test(system)) return Object.fromEntries([...all.matchAll(/^Scene (\d+): /gm)].map((x) => [x[1], { visual: 'a doctor talking to a patient', queries: ['doctor patient', 'hospital corridor'] }]));
    if (task === 'scenes') {
        const m = all.match(/Sentences (\d+)–(\d+)/);
        const [a, b] = m ? [Number(m[1]), Number(m[2])] : [0, 0];
        const terms = ['laboratory scientist', 'doctor patient', 'city street crowd', 'microscope cells', 'cigarette smoke', 'hospital corridor'];
        const scenes = [];
        const per = Number(process.env.FAKE_SCENE) || 2;     // (a larger one: scenes too long, to try their cutting)
        for (let i = a; i <= b; i += per) scenes.push({ from: i, to: Math.min(b, i + per - 1), visual: 'a scientist working in a laboratory', queries: [terms[i % 6], terms[(i + 1) % 6], terms[(i + 2) % 6]], kind: 'video', field: 'medicine', era: 'any', subject: null });
        return { genre: 'health', broad: ['laboratory scientist', 'hospital'], scenes };
    }
    // (the web search: one Commons page per scene — the licence is checked for real, from the cassette)
    if (task === 'find') return { A: ['https://commons.wikimedia.org/wiki/File:Microscope_slide.jpg'] };
    // the owner's own pictures: picture k to scenes k and k + 1
    if (/OWN pictures/.test(system)) {
        const n = (all.match(/^\d+ \((video|photo)\)/gm) || []).length;
        return Object.fromEntries(Array.from({ length: n }, (_, k) => [String(k + 1), [k + 1, k + 2]]));
    }
    if (/exactly ONE person/.test(system)) return { one: [1, 2] };
    if (/must not show ANY person/.test(system)) return { free: [1, 2] };
    if (/critic of a documentary/.test(system)) {
        const ns = [...all.matchAll(/\n(\d+)(?: \(KEY\))? —/g)].map((x) => Number(x[1]));
        const k = Number(process.env.FAKE_WEAK_EVERY) || 9;   // (a smaller k: more weak shots, to try the mending)
        return { scores: ns.map((n) => ({ n, score: n % k === 0 ? 4 : 7, why: n % k === 0 ? 'fake: weak' : '', ...(n % k === 0 ? { search: ['hospital corridor', 'patient'] } : {}) })) };
    }
    // the Eye: every candidate of every scene scored; every third scene finds nothing at first
    const letters = [...new Set([...all.matchAll(/\nScene ([A-H]) —/g)].map((x) => x[1]))];
    const out = {};
    letters.forEach((L, k) => {
        const n = [...all.matchAll(new RegExp(`\\n${L}(\\d+) \\(`, 'g'))].length;
        const weak = k % 3 === 2 && !/EXACT/.test(all);
        out[L] = { scores: Array.from({ length: n }, (_, j) => (weak ? 4 : Math.max(3, 8 - j))), search: weak ? ['hospital corridor', 'doctor patient'] : [] };
    });
    return out;
}

// A stand-in voice (LLM_FAKE): each sentence a tone as long as its words (~14 characters a second),
// 0.45 s between sentences with a short "breath" before the next, 0.3 s of quiet at both ends — so
// the voice stage (alignment, pauses, the file) runs free.
export async function fakeNarrate(blocks, { gemini } = {}) {
    const R = 24000;
    const out = [];
    // (a word dies away, it does not stop dead: the check for cut-off words, teaser.mjs, would rightly stop the film)
    const tone = (sec, amp) => { for (let i = 0, n = Math.round(sec * R); i < n; i++) out.push(Math.round(amp * Math.min(1, (n - i) / (0.18 * R)) ** 2 * Math.sin(i / 3))); };
    for (const b of blocks) {
        tone(0.3, 0);
        const ss = String(b).split(/(?<=[.!?…])\s+/).filter((x) => x.trim());
        ss.forEach((x, k) => { tone(Math.max(0.6, x.length / 14), 8000); if (k < ss.length - 1) { tone(0.3, 0); tone(0.1, 900); tone(0.05, 0); } });
        tone(0.3, 0);
    }
    return { pcm: Int16Array.from(out), fake: !!gemini };
}
