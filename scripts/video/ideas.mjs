// What the film will say, thought out BEFORE anything is searched (the owner, 30.12.2026: "everything else is flat: you open
// the silliest article, copy-paste"). Until now the cheapest model turned the topic into a few keywords and the thinking
// began over whatever those brought back: the subject's own articles, which copy one another. Now the strongest model
// thinks from the mechanism first, throws out most of it itself, and only then is every guess looked up (evidence.mjs).
// The ways to think are the owner's own, taken from how he took the first detox list apart; none belongs to one subject.
//   → { law, today: [...], ideas: [{ belief, idea, how, home, doubt, strength, searches: [{ field, words }] }], dropped: [...] }
// One request (about 0.10–0.20 $). Without it (an error) the searches are made from the topic, as before.

export const IDEAS_SYSTEM = `You decide what a documentary on any subject will tell, BEFORE anything is searched. The listener is an ordinary person anywhere in the world. Articles on a subject copy one another; what they all say is already known and is worth nothing here. Do not recall articles: take the thing itself and think how it works.

Ways to think. Go through all of them; each may give several ideas or none:
1. Take the name and the packaging off. What is it really? The word itself often hides the mistake.
2. Follow it step by step to the very end: where does it go, what lets it in, what takes it back, what does it set off? Is it material, or is it a signal?
3. Why did it come to be? In what conditions did it serve, and what has changed since?
4. The whole and the part: what is lost when it is taken out, concentrated, sped up, or cut off from what it came with?
5. The reverse: when is the feared thing needed, and when does the praised one help the enemy?
6. Dose and rhythm: rarely and much against often and little; where does more become something else?
7. The wrong axis: do people argue how much, when what matters is which, when or in what order?
8. What really does the job that is being promised, and why does nobody sell it?

Start from what people widely believe, do and pay for TODAY, in its strongest form. Think of at least 25 ideas, from far fields too. Then judge them as a stern editor who wants to throw them out. An idea falls when:
- people would say "well, I knew that", or "so what, it changes nothing";
- one must already know the subject to be surprised;
- it is true only as words: put it in an ordinary kitchen, street or body, take it literally, and see whether it still holds;
- it repeats a stronger one, or proves nothing for the law below.
Keep 10–14, the strongest first. Do not keep a weak one to fill the number, and do not drop a strong one because it sounds hard to prove: say what is doubtful and it will be checked.
"law": one sentence under which all the kept ideas fall, and which turns over how the whole subject is seen; wide enough for several popular beliefs to fall by it. An idea outside it is dropped.

For every kept idea: "belief" — what the listener believes now; "idea" — one plain sentence a person would retell at dinner without explaining anything; "how" — the mechanism, step by step, short; "home" — where it touches an ordinary day; "doubt" — what may be wrong or shown only in animals, cells or a few people; "strength" 1–10 for an ordinary listener; "searches" — 1–2 searches that would confirm or refute THIS idea, in English, in the words of researchers: "field" is "bio" (health, biology, the brain, food) or "other" (everything else), "words" — 2–4 words that would all stand in the title or abstract of the very study.
"today", "belief", "idea", "how", "home", "doubt" and "law" are in Bulgarian.
Return only JSON: {"today": ["…"], "law": "…", "ideas": [{"belief": "…", "idea": "…", "how": "…", "home": "…", "doubt": "…", "strength": 9, "searches": [{"field": "bio", "words": "…"}]}], "dropped": [{"idea": "…", "why": "…"}]}`;

const s = (x, n = 600) => String(x || '').replace(/\s+/g, ' ').trim().slice(0, n);
// the model's answer, or a list the owner has cut (the same shape): usable ideas, the strongest first
export function cleanIdeas(j, max = 14) {
    const ideas = (Array.isArray(j?.ideas) ? j.ideas : []).filter((x) => x && s(x.idea) && x.keep !== false).map((x) => ({
        belief: s(x.belief), idea: s(x.idea), how: s(x.how, 900), home: s(x.home), doubt: s(x.doubt), strength: Math.max(1, Math.min(10, Number(x.strength) || 5)),
        searches: (Array.isArray(x.searches) ? x.searches : []).filter((q) => s(q?.words)).slice(0, 2).map((q) => ({ field: q.field === 'bio' ? 'bio' : 'other', words: s(q.words, 120) })),
    })).sort((a, b) => b.strength - a.strength).slice(0, max);
    if (!ideas.length) return null;
    return { law: s(j.law), today: (Array.isArray(j.today) ? j.today : [j.today]).map((x) => s(x)).filter(Boolean).slice(0, 8), ideas,
        dropped: (Array.isArray(j.dropped) ? j.dropped : []).filter((x) => s(x?.idea)).map((x) => ({ idea: s(x.idea), why: s(x.why) })) };
}

export async function findIdeas(topic, { generate, apiKey, log = () => {} } = {}) {
    try {
        const r = await generate({ apiKey, task: 'plan', system: IDEAS_SYSTEM, prompt: `The subject: ${topic}`, json: true, maxTokens: 32768, what: 'догадки' });
        const out = cleanIdeas(JSON.parse(String(r.text).trim().replace(/^```(?:json)?|```$/g, '').trim()));
        if (!out) throw new Error('няма нито една');
        log(`Догадки: ${out.ideas.length} оставени, ${out.dropped.length} отхвърлени. Законът: ${out.law}`);
        return out;
    } catch (e) { log(`Догадките не се получиха (${e.message}): търся направо по темата`); return null; }
}

// The ideas as the writer reads them, each with the numbers of the sources found for it
export function ideasMaterial(found, numbers) {
    return [`ДОГАДКИТЕ (измислени от механизма, преди търсенето, и подбрани). Те са съдържанието на филма; източниците долу са само проверката им. Провери всяка по резюметата: потвърдената влиза, частичната се казва с истинската си сигурност, опровергана или останала без опора отпада. Законът, под който стоят: ${found.law}`,
        ...(found.today.length ? [`Какво се вярва днес: ${found.today.join('; ')}`] : []),
        ...found.ideas.map((x, i) => `${i + 1}. (сила ${x.strength}) ${x.idea}\n   Вярва се: ${x.belief}\n   Механизъм: ${x.how}\n   В обикновения ден: ${x.home}\n   Съмнение: ${x.doubt}\n   Източници: ${numbers[i]?.length ? numbers[i].map((n) => `[${n}]`).join(' ') : 'не са намерени — потърси, или отпада'}`)].join('\n\n');
}

// The list for the owner: what he marks stays, the rest falls, before a script is paid for
export function ideasList(topic, found, numbers = [], sources = []) {
    const title = (n) => { const x = sources.find((y) => y.n === n); return x ? `[${x.title}](${x.url})` : `[${n}]`; };
    return `# Подбор: ${topic}\n\n**Законът:** ${found.law}\n\n${found.ideas.map((x, i) => `## ${i + 1}. ${x.idea}\n- Вярва се: ${x.belief}\n- Механизъм: ${x.how}\n- Съмнение: ${x.doubt}\n- Сила: ${x.strength}/10\n- Източници: ${numbers[i]?.length ? numbers[i].map(title).join('; ') : 'не са намерени'}`).join('\n\n')}\n${found.dropped.length ? `\n## Отхвърлени\n${found.dropped.map((x) => `- ${x.idea} (${x.why})`).join('\n')}\n` : ''}`;
}
