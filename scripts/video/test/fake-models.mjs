// Stand-in answers for the models, so the whole footage stage can run free (with a recorded cassette
// for the searches): it proves the code path works — no crash, every link reached, the rule check on
// its draft — before a paid check. It says nothing of the pictures' quality.
//   LLM_FAKE=1 REPLAY=replay REPLAY_DIR=<cassette> REPLAY_LIVE_FREE=1 node --import ./scripts/video/test/replay.mjs \
//     scripts/video/make-video.mjs <text> --stage footage --no-review --out <dir> …
const textOf = (prompt, parts) => [prompt, ...(parts || []).map((p) => p.text || '')].join('\n');

export function fakeAnswer({ task, system = '', prompt = '', parts = null }) {
    const all = textOf(prompt, parts);
    if (task === 'scenes') {
        const m = all.match(/Sentences (\d+)–(\d+)/);
        const [a, b] = m ? [Number(m[1]), Number(m[2])] : [0, 0];
        const terms = ['laboratory scientist', 'doctor patient', 'city street crowd', 'microscope cells', 'cigarette smoke', 'hospital corridor'];
        const scenes = [];
        for (let i = a; i <= b; i += 2) scenes.push({ from: i, to: Math.min(b, i + 1), visual: 'a scientist working in a laboratory', queries: [terms[i % 6], terms[(i + 1) % 6], terms[(i + 2) % 6]], kind: 'video', field: 'medicine', era: 'any', subject: null });
        return { genre: 'health', broad: ['laboratory scientist', 'hospital'], scenes };
    }
    if (/exactly ONE person/.test(system)) return { one: [1, 2] };
    if (/must not show ANY person/.test(system)) return { free: [1, 2] };
    if (/critic of a documentary/.test(system)) {
        const ns = [...all.matchAll(/\n(\d+)(?: \(KEY\))? —/g)].map((x) => Number(x[1]));
        return { scores: ns.map((n) => ({ n, score: n % 9 === 0 ? 4 : 7, why: n % 9 === 0 ? 'fake: weak' : '' })) };
    }
    // the Eye: every scene letter shown; every third finds nothing at first and asks for new terms
    const letters = [...new Set([...all.matchAll(/\nScene ([A-H]) —/g)].map((x) => x[1]))];
    const out = {};
    letters.forEach((L, k) => {
        out[L] = k % 3 === 2 ? { best: 1, score: 4, second: 0, second_score: 0, why: 'fake: none fits', search: ['hospital corridor', 'doctor patient'] }
            : { best: 1, score: 7, second: 2, second_score: 6, why: 'fake' };
    });
    return out;
}
