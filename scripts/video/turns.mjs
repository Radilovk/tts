// The film's map of turns (scenario V12): where the viewer's belief moves, read ONCE from the final text
// and used by every element after it, so none of them guesses alone. A film is a chain of such changes:
// the viewer believes something → a question opens → the answer comes. Between the question's belief and
// its answer the answer is a secret, and no picture, chapter or title may tell it first. The director used
// to work that out by itself, thirty sentences at a time: a secret told in the next thirty was unknown to it.
//   the director (make-video.mjs)  — the whole film's secrets with their sentences, then checked here (holdsFor)
//   the Eye, the critic, assembly  — through each scene's hold / reveal; a big answer is a key moment
//   the package (package.mjs)      — chapters open at a turn, their titles ask and never answer; a Short is one whole turn
//   the thumbnail                  — never the picture of the film's last big answer
//   the log                        — how often the film moves the viewer (rhythm): over 90 s without a turn is an empty stretch
// One small request a film; without it (an error, an old recording) everything works as before.

const SYSTEM = `You map a documentary narration as a chain of changes in what the viewer believes. You get its numbered sentences. A change (a turn) is a place where the viewer learns that something they take for granted is false, true for another reason, bigger or worse than they think, or that something nobody would believe is true. List every turn, in order. For each give:
- "belief": the sentence number where the old belief, or the everyday thing it hangs on, is first set up (the start of this turn);
- "question": the sentence number that opens the question (the same as "belief" when the text asks none);
- "answer": the number of the FIRST sentence that says the answer — not a hint of it, not its explanation after;
- "was": what the viewer believes until then, in a few words;
- "secret": what the answer is, as things a camera could show — the substance, object, person or event a picture must not show before "answer" (3–10 words); empty when there is nothing to give away;
- "now": what the viewer knows after it, in a few words;
- "size": 1–10, how sure the viewer was and how far this moves them. Only the few turns the film is built on get 8 or more.
Also "main": the index in your list of the turn that answers the film's biggest question.
Use only what the text says. Return only JSON: {"turns": [{"belief": 0, "question": 2, "answer": 4, "was": "…", "secret": "…", "now": "…", "size": 7}], "main": 0}`;

// what the model returned → turns in order with valid sentence numbers (belief ≤ question ≤ answer)
export function cleanTurns(j, count) {
    const main = Array.isArray(j?.turns) ? j.turns[Number(j.main)] : null;
    const int = (x) => (x == null || x === '' || !Number.isInteger(Number(x)) ? null : Number(x));
    const s = (x, n) => String(x || '').replace(/\s+/g, ' ').trim().slice(0, n);
    const out = [];
    for (const t of Array.isArray(j?.turns) ? j.turns : []) {
        const answer = int(t?.answer);
        if (answer == null || answer < 0 || answer >= count) continue;
        const question = Math.min(answer, Math.max(0, int(t.question) ?? answer));
        const belief = Math.min(question, Math.max(0, int(t.belief) ?? question));
        out.push({ belief, question, answer, was: s(t.was, 160), secret: s(t.secret, 120), now: s(t.now, 200), size: Math.max(1, Math.min(10, Number(t.size) || 5)), ...(t === main ? { main: true } : {}) });
    }
    return out.sort((a, b) => a.answer - b.answer);
}

export async function mapTurns({ sentences, title = '', ask, log = () => {} }) {
    if (sentences.length < 6) return [];
    try {
        const r = await ask({ task: 'scenes', system: SYSTEM, prompt: `Title: ${title}\n\n${sentences.map((x, i) => `${i}. ${x.text}`).join('\n')}`, json: true, maxTokens: 16384, what: 'карта на промените' });
        return cleanTurns(r.json, sentences.length);
    } catch (e) { log(`Карта на промените: не се получи (${e.message}) — режисьорът търси обратите сам`); return []; }
}

// the map as the director reads it, for sentences first–last: every secret still closed there, or told there
export function turnsFor(turns, first, last) {
    const here = turns.filter((t) => t.secret && t.belief <= last && t.answer >= first);
    return here.length ? `\n\nThe film's turns that touch these sentences (what the viewer does not know yet, and the sentence that tells it; before that sentence no picture shows it unless the narrator is speaking of that very thing, and at that sentence a new scene starts):\n${here.map((t) => `- until ${t.answer}: ${t.secret} (the viewer still believes: ${t.was})`).join('\n')}` : '';
}

// each scene's hold and reveal, completed from the map: a scene that ends before an answer and starts after
// its belief holds that secret (the three told soonest: a longer list would forbid the topic itself); the scene
// that says the answer is the reveal. The director's own notes stay.
export function holdsFor(scenes, turns) {
    for (const s of scenes) {
        const open = turns.filter((t) => t.secret && t.belief <= s.to && t.answer > s.to).slice(0, 3).map((t) => t.secret);
        const own = s.hold && !open.some((x) => x.toLowerCase().includes(s.hold.toLowerCase())) ? [s.hold] : [];
        const hold = [...new Set([...own, ...open])].join('; ').slice(0, 300);
        s.hold = hold || null;
        const told = turns.filter((t) => t.answer >= s.from && t.answer <= s.to);
        if (told.some((t) => t.secret)) s.reveal = true;
        if (told.some((t) => t.size >= 8)) s.big = true;
        if (told.some((t) => t.main)) s.main = true;
    }
    return scenes;
}

// how often the film moves the viewer: { count, perMin, gaps: [{ from, to }] } — stretches over `max` seconds
// with no answer in them, in the film's seconds
export function rhythm(turns, sentences, total, max = 90) {
    const at = [0, ...turns.map((t) => sentences[t.answer].start), total];
    const gaps = [];
    for (let i = 1; i < at.length; i++) if (at[i] - at[i - 1] > max) gaps.push({ from: at[i - 1], to: at[i] });
    return { count: turns.length, big: turns.filter((t) => t.size >= 8).length, perMin: total ? Math.round((turns.length / (total / 60)) * 10) / 10 : 0, gaps };
}
