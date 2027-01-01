// The publishing package of a video — what makes it interactive on YouTube, made from the final
// narration with its real times (one Hydrogen request: the titles are the most read text of a video,
// and Flash wrote generic ones twice — about 0.04 $ a film):
//   chapters      — timed by the episode's dramaturgy (YouTube reads them from the description:
//                   the first at 0:00, at least three, each at least 10 s)
//   titles        — three, for YouTube's A/B test of titles; thumbs — three ideas for a thumbnail without words
//   pinnedComment — the sharp question of the finale + three candidate next topics
//   poll          — a Community poll: which belief to take apart next
//   shorts        — three moments for Shorts (a peak of realisation or the shareable formula),
//                   20–58 s, cut at sentence boundaries
// Everything in the video's language and in Bulgarian (for the author and the Bulgarian track).

const fmt = (t) => {
    const s = Math.max(0, Math.floor(t)), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = s % 60;
    return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`;
};
const NAMES = { en: 'English', bg: 'Bulgarian', de: 'German', es: 'Spanish', fr: 'French' };

const SYSTEM = (lang) => `You are the YouTube producer of a documentary science channel whose films are a chain of turns in what the viewer believes (a belief everyone is sure of, a question it cannot answer, the proof, a deeper understanding; the episode ends with a sharp question, a share prompt and a vote on the next topic). When the film's turns are given, build on them. From the narration with its sentence numbers and start times, prepare the publishing package. Write every text in ${NAMES[lang] || lang} ("main") and in Bulgarian ("bg"). The goal is to GRAB attention, not to inform evenly: shocking, provocative, a strong curiosity gap ("what they don't want you to know", "what they hide", the most alarming real number of the film). Every claim must stand on a fact the video itself says — loud, never invented. The package OPENS the film's questions and never answers them: a title, thumbnail, chapter or hook may name the belief that will fall, the strange result or the alarming number, but not the explanation behind it nor the answer to the film's biggest question — whoever already has the answer has no reason to watch. No medical advice, no emojis.
- chapters: 5–8, following the episode's biggest turns: a chapter starts where a turn's belief or question starts, never in the middle of one. Each starts at a sentence: give its number. The first chapter starts at sentence 0. Titles 2–6 words, honest, asking or naming the thing, never telling its answer ("What Is on the Scale?", not "It Was Water"). Each has the mood of its music: "tension" (a belief breaking, a danger), "mystery" (the question, the investigation, the mechanism), "somber" (the cost, the human consequence), "resolve" (the finale, the answer).
- titles: 3 genuinely different titles for YouTube's A/B test (≤ 50 characters, the meaning complete by the 45th; the first is the one published). Each stands on the film's BACKBONE, never on one scene of it, and is ONE thought: two sentences are two titles. The strongest form is a loud ACCUSATION of something almost everybody believes, with the viewer among the deceived ("DETOX - The Lie We All Believed", "The Fruit Juice Lie We All Swallowed"): it names the belief and calls it a lie, a scam, a trap, and never explains. A title that describes the mechanism or the result correctly and evenly ("Your Detox Is Keeping the Poison In", "How Antioxidants Silence Your Cells' Alarm") is a caption, not a title: refuse it. Use "lie" only for what the film really refutes. Next best is a betrayal inside the viewer's own life: the good thing they do, drink or trust is quietly doing the bad one. It leaves exactly one clear question in the head ("how?", "which one?"): with nothing to ask it is a verdict, with nothing to hold on to it is confusion. Words from the kitchen, not from the subject ("Do Salt Lamps Work?", never "Are Negative Ions Good For You?"); a strong plain verb; no "truth about", "surprising", "you will learn". Make the three pull by different forces: 1. accusation (the lie everybody believed); 2. a hidden thing in you that you never heard of ("Your Body Has a … Switch"); 3. a paradox in the fewest words. Use a number only when it is itself the shock, with exactly the meaning it has in the script.
  The first title promises what the film's first 15 seconds already speak about, and the subject's everyday name stands in it. Loud, never false: no title claims what the film does not show.
- subject: the film's subject as people name it — its searchable name first, then up to 3 other English names of the same thing (["IQOS", "heated tobacco", "tobacco heating system"]; ["calorie counting", "calories", "nutrition label"]), never a general field ("health", "science"). The thumbnail is chosen from the shots that show it.
- thumbs: 3 ideas for the thumbnail, one short sentence each: a PICTURE WITH NO WORDS on it. One subject only, best a face with a real feeling doing the very thing the title accuses, one colour that is out of place. It shows what the title accuses, never the title again.
- pinned: the pinned comment — the sharp question of the finale in one sentence, then a vote with exactly two choices for the next episode: "Next: A — [a concrete product or belief] or B — [another]? Reply A or B." Concrete everyday things the same audience uses, never abstract fields.
- poll: a Community poll — a question and 4 options (≤ 60 characters each), next beliefs to take apart.
- hashtags: exactly 2, the words viewers search (the subject's everyday name, then its field): "#Detox #Health". YouTube shows the first three above the title.
- tags: 10–14 phrases people really type into the search for this subject, in the main language: its everyday name, the names of the things the film takes apart, the question itself ("does detox work"); at most three words each, no general fields, none the film does not speak about. Then 2 in Bulgarian.
- hook: the opening of the description, what a viewer reads before "more": 2–3 very short punchy paragraphs (≤ 420 characters in all) — the betrayed promise, the most alarming real numbers of the film (each still says WHAT was measured, as the episode does: fat made twice as fast is not twice the fat), a blunt last line.
- shorts: 3 moments for Shorts, each 20–58 seconds of consecutive sentences that stand alone: one whole turn, from the belief it breaks to its answer. A stranger who never saw the film must follow it: the first sentence is the strongest line itself — the order, the quote, the number, the verdict — heard in the first second, because almost half the feed swipes away before second three; never a setup ("In the year 601, Pope Gregory writes to…": start at what he wrote), never a link to what came before ("Let's return to…", "Except…", "That is why…", a person or study named earlier and not introduced again); the last sentence closes the thought (a number, a verdict), not a lead-in to the next part. Choose first by how many people it touches: a belief almost everybody holds without question (fruit is pure health, a detox cleans you), never a practice or a fear of the few, however shocking or well measured; the first of the three is the film's MAIN shock itself, not a side case; an odd news item the viewer shrugs at ("of course") is no hook; next by what they fear for (the face, the weight, an illness, the money); disgust stops the thumb but wins no subscriber. Among those prefer the film's most alarming real numbers: first and last sentence numbers, a hook line for the first second on screen, a scroll-stopping title (≤ 40 characters, by the same rule as the film's first title: the everyday thing named first, then the accusation — "JUICE - The Lie We All Swallowed"; never the mechanism, "Why Fruit Juice Turns Into Liver Fat") and one line for its description.
Return only JSON:
{"subject":["…"],"chapters":[{"s":0,"mood":"mystery","main":"…","bg":"…"}],"titles":[{"main":"…","bg":"…"}],"thumbs":[{"main":"…","bg":"…"}],"pinned":{"main":"…","bg":"…"},"poll":{"main":{"q":"…","options":["…"]},"bg":{"q":"…","options":["…"]}},"hashtags":{"main":"#… #…","bg":"#… #…"},"tags":["…"],"hook":{"main":"…","bg":"…"},"shorts":[{"from":0,"to":0,"hook":{"main":"…","bg":"…"},"title":{"main":"…","bg":"…"},"line":{"main":"…","bg":"…"}}]}`;

// A moment's first sentence when it only sets the scene — a date or a year first ("In the year 601,
// Pope Gregory writes…", "In 1647, …", "През 601 г. …") — is dropped while the moment keeps ≥ 15 s:
// a Short is judged in its first second, and a setup loses the feed (the Christmas Short: 45 % swiped).
const SETUP = /^(in|by|around|on|during|през|в|около|im|en|à|nel|em|w|в)\s+(the\s+year\s+|the\s+)?(\d{2,4}\b|(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)[\s-]|(сто|двеста|триста|четиристотин|петстотин|шестстотин|седемстотин|осемстотин|деветстотин|хиляда)|година|\S+\s+(век|century))/i;
export function strongStart(sentences, from, to) {
    let a = from;
    const end = to + 1 < sentences.length ? sentences[to + 1].start : sentences[to].start + 5;
    while (a < to && SETUP.test(String(sentences[a].text).trim()) && end - sentences[a + 1].start >= 15) a++;
    return a;
}

// the search phrases for tags.txt (youtube.mjs): plain words, none twice, within YouTube's 500 characters with room for the playlist's own
export function cleanTags(list, max = 330) {
    const out = [];
    for (const t of (Array.isArray(list) ? list : []).map((x) => String(x || '').replace(/[#,<>"]/g, ' ').replace(/\s+/g, ' ').trim())) {
        if (t.length < 2 || t.length > 40 || out.some((x) => x.toLowerCase() === t.toLowerCase()) || [...out, t].join(',').length > max) continue;
        out.push(t);
    }
    return out;
}
// YouTube's end screen lies over the last 5–20 seconds: from the words that name the next film, or else from the first
// sentence that starts in them, so the next film is offered while the narrator speaks of it
export function endScreen(sentences, total) {
    const in20 = (sentences || []).filter((x) => x.start >= total - 20 && x.start <= total - 5), s = in20.find((x) => /^(next|следващ)/i.test(String(x.text || '').trim())) || in20[0];
    return { from: Math.round((s ? s.start : Math.max(0, total - 12)) * 10) / 10, to: Math.round(total * 10) / 10 };
}
// what YouTube lets nobody do but the owner, in Studio: one list, in the order of its use
export const byHand = ({ from, to }, shorts = 3) => ['Краен екран на филма: ' + `${fmt(from)}–${fmt(to)}, елемент „Видео“ → най-добро за зрителя, и „Абониране“`,
    `Свързано видео: на всеки Short${shorts ? ` (${shorts})` : ''} → филмът`, 'Закрепен коментар под филма (закача се ръчно, щом се появи)',
    'Дублаж: audio-bg.m4a на филма и на всеки Short (Езици → български)', 'Тест А/Б: трите заглавия горе или три корици; пуска се, след като заглавията и езиците вече са качени (всяка промяна го спира)',
    'Публикация: анкетата горе, ден-два след филма'].map((x, i) => `${i + 1}. ${x}`).join('\n');

export async function makePackage({ sentences, total, title, turns = [], lang = 'en', generate, parseJson, apiKey, log = () => {}, model = 'gemini-4-hydrogen' }) {
    const lines = sentences.map((s, i) => `${i} [${fmt(s.start)}] ${s.text}`).join('\n');
    const map = turns.length ? `\n\nThe film's turns (sentence numbers: belief–question–answer; size 1–10):\n${turns.map((t) => `${t.belief}–${t.question}–${t.answer} [${t.size}${t.main ? ', the biggest question' : ''}] believes: ${t.was} → learns: ${t.now}`).join('\n')}` : '';
    let j;
    try {
        const r = await generate({ apiKey, task: 'translate', model, system: SYSTEM(lang), prompt: `Title: ${title}\nLength: ${fmt(total)}\n\n${lines}${map}`, json: true, maxTokens: 16384, what: 'пакет за YouTube' });
        j = parseJson(r.text);
    } catch (e) {
        log(`Пакет за YouTube: не се получи (${e.message})`);
        return null;
    }
    const at = (i) => sentences[Math.max(0, Math.min(sentences.length - 1, Number(i) || 0))]?.start || 0;
    // chapters by YouTube's rules: from 0:00, in order, at least 10 s apart, at least three
    let chapters = (Array.isArray(j.chapters) ? j.chapters : []).map((c) => ({ t: at(c.s), main: String(c.main || '').trim(), bg: String(c.bg || '').trim(), ...(['tension', 'mystery', 'somber', 'resolve'].includes(c.mood) ? { mood: c.mood } : {}) }))
        .filter((c) => c.main).sort((a, b) => a.t - b.t);
    if (chapters.length) chapters[0].t = 0;
    chapters = chapters.filter((c, k, a) => k === 0 || c.t - a[k - 1].t >= 10);
    if (chapters.length < 3) chapters = [];
    const shorts = (Array.isArray(j.shorts) ? j.shorts : []).map((x) => {
        let a = Math.max(0, Math.min(sentences.length - 1, Number(x.from) || 0));
        // a setup first (a date, a place, who wrote to whom) is cut: the Short starts at the strong line
        a = strongStart(sentences, a, Math.min(sentences.length - 1, Number(x.to) || a));
        let b = Math.max(a, Math.min(sentences.length - 1, Number(x.to) || a));
        const end = (k) => (k + 1 < sentences.length ? sentences[k + 1].start : total);
        while (b > a && end(b) - sentences[a].start > 58) b--;
        return { start: sentences[a].start, end: end(b), from: a, to: b, hook: x.hook || {}, title: x.title || {}, line: x.line || {}, text: sentences.slice(a, b + 1).map((s) => s.text).join(' ') };
    }).filter((x) => x.end - x.start >= 15).slice(0, 3);
    const pack = {
        chapters, shorts,
        subject: (Array.isArray(j.subject) ? j.subject : [j.subject]).map((x) => String(x || '').trim()).filter(Boolean).slice(0, 4),
        titles: (j.titles || []).slice(0, 3), thumbs: (j.thumbs || []).slice(0, 3),
        pinned: j.pinned || {}, poll: j.poll || {}, hook: j.hook || {}, hashtags: j.hashtags || {}, tags: cleanTags(j.tags),
    };
    log(`Пакет за YouTube: ${chapters.length} глави, ${pack.titles.length} заглавия, ${shorts.length} момента за Shorts`);
    return pack;
}

// Plain text for youtube.txt (the author reads it; the parts go into YouTube Studio)
export function packageText(p, k, labels) {
    if (!p) return '';
    const L = labels;
    const out = [];
    if (p.titles?.length) out.push(`${L.titles}:\n${p.titles.map((t, i) => `${i + 1}. ${t[k] || t.main}`).join('\n')}`);
    if (p.thumbs?.length) out.push(`${L.thumbs}:\n${p.thumbs.map((t, i) => `${i + 1}. ${t[k] || t.main}`).join('\n')}`);
    if (p.chapters?.length) out.push(`${L.chapters}:\n${p.chapters.map((c) => `${fmt(c.t)} ${c[k] || c.main}`).join('\n')}`);
    if (p.pinned?.[k] || p.pinned?.main) out.push(`${L.pinned}:\n${p.pinned[k] || p.pinned.main}`);
    const poll = p.poll?.[k] || p.poll?.main;
    if (poll?.q) out.push(`${L.poll}:\n${poll.q}\n${(poll.options || []).map((o) => `○ ${o}`).join('\n')}`);
    if (p.shorts?.length) out.push(`${L.shorts}:\n${p.shorts.map((x, i) => `${i + 1}. ${fmt(x.start)}–${fmt(x.end)} — ${x.hook?.[k] || x.hook?.main || ''}`).join('\n')}`);
    return out.join('\n\n');
}
// When to publish (channel plan): the film on the next Monday at 22:00 Sofia time (15:00 in New York, when
// the English audience is up), its Shorts from the next day on (the owner, 1.1.2027: "today only the film, the Shorts from tomorrow"):
// Tuesday, Wednesday and Friday at 19:00, one upload a day, never on the film's own day. `at` is UTC for YouTube's "Schedule"
// (and youtube.mjs --publish-at).
const TZ = 'Europe/Sofia';
function sofia(y, m, d, h) {
    // the UTC instant of a wall-clock time in Sofia (EET/EEST)
    const guess = Date.UTC(y, m, d, h);
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit' })
        .formatToParts(new Date(guess)).map((x) => [x.type, x.value]));
    const off = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour) - guess;
    return new Date(guess - off);
}
export function uploadSchedule(from = new Date(), shorts = 3) {
    const local = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short' })
        .formatToParts(from).map((x) => [x.type, x.value]));
    const dow = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(local.weekday);
    let y = +local.year, m = +local.month - 1, d = +local.day;
    let ahead = (8 - dow) % 7;
    // a Monday already past 22:00 (or today) moves to the next one
    if (ahead === 0 && sofia(y, m, d, 22) <= from) ahead = 7;
    const day = (plus, h) => { const t = new Date(Date.UTC(y, m, d + ahead + plus)); return sofia(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate(), h); };
    const out = [{ what: 'film', at: day(0, 22) }];
    [1, 2, 4, 6, 8, 10].slice(0, shorts).forEach((plus, i) => out.push({ what: `short-${i + 1}`, at: day(plus, 19) }));
    return out.map((x) => ({ ...x, at: x.at.toISOString().replace('.000', ''),
        local: new Intl.DateTimeFormat('bg-BG', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(x.at) }));
}
export const scheduleText = (s) => s.map((x) => `${x.what === 'film' ? 'Филмът' : `Short ${x.what.slice(6)}`}: ${x.local} (София) — ${x.at}`).join('\n');

// the chapter list for a description (k: 'main' or 'bg')
export const chaptersText = (p, k) => (p?.chapters?.length ? p.chapters.map((c) => `${fmt(c.t)} ${c[k] || c.main}`).join('\n') : '');
export { fmt as fmtTime };

// The pinned comment: the finale's question, then the footage credits. YouTube takes 10,000 characters,
// so the authors whose licence asks to be named (CC BY, CC BY-SA) come first; what does not fit are
// whole lines from the end — the free stock libraries, which ask for no credit
export function pinnedText(question, head, credits, max = 9500) {
    const lines = String(credits || '').split('\n').filter(Boolean);
    const rank = (l) => (/CC BY/i.test(l) || /^• Music:|creativecommons\.org/i.test(l) ? 0 : /Pixabay Content|Unsplash|Pexels|Mixkit|Coverr/i.test(l) ? 2 : 1);
    const sorted = lines.map((l, i) => [rank(l), i, l]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((x) => x[2]);
    let out = [question, sorted.length ? `${head}:` : ''].filter(Boolean).join('\n\n');
    for (const l of sorted) { if (out.length + l.length + 1 > max) break; out += `\n${l}`; }
    return out;
}
