// The first 15 seconds, checked for free on a script or a plan. YouTube's own curves (28.12.2026): the biggest
// loss of both films is there, 18–20 % of the viewers at about 0:15. The Christmas film promised "What You
// Actually Celebrate on December 25" and spoke of a jar in Egypt for 40 s, over still photos; the IQOS film
// described a device and then asked a 14-second question.
export const OPEN = 15;
const WPS = 2.5;            // spoken words a second, when there are no times yet
const DATED = /^\W*(in\s+(the\s+)?(year|summer|autumn|fall|winter|spring|\d{3,4}|(ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)\b)|(january|february|march|april|may|june|july|august|september|october|november|december),?\s+(\d{3,4}|(ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)\s+\w+)|[^,.]{3,30},\s+(the\s+)?(spring|summer|autumn|fall|winter|\d{4}|(eighteen|nineteen|twenty)\s+\w+)|през\s+(\S+\s+){1,4}(година|век)|(януари|февруари|март|април|май|юни|юли|август|септември|октомври|ноември|декември),?\s+(\d{4}|хиляда|две\s+хиляди))/i;
const YOU = /(?<!\p{L})(you|your|yours|you've|you're|ти|теб|тебе|твоя|твоят|твоето|твоите|твой|вие|вас|вашия|вашето|\p{L}{2,}(?:[аия]ш|еш))(?!\p{L})/iu;
const STOP = new Set('what when where which that this with from your you the and how why does really actually about into they them their have were will только какво защо къде кога това този тази които който която наистина всъщност твоето твоя след преди'.split(' '));
const stem = (w) => w.toLowerCase().slice(0, 5);
const words = (t) => String(t || '').toLowerCase().match(/\p{L}{4,}/gu) || [];

// The whole text, for free (the owner on the detox script, 29.12.2026): study after study told as a reference, and
// chopped sentences (that draft: 9 words on average, eight studies cited in passing). Counted, not understood: a warning.
const STUDY = /(?<!\p{L})(researchers|scientists|doctors|a team|(?:in|after) (?:one|a|another) (?:study|trial|experiment)|\p{L}+ studies|one trial|a study|учени(?:те)?|изследовател(?:и|ите)|лекари(?:те)?|екип|(?:в|според) (?:едно |друго )?(?:изследване|проучване|изпитване|опит)|\p{L}+ (?:изследвания|проучвания))(?!\p{L})/iu;
const COUNTED = /(?<!\p{L})(people|men|women|participants|volunteers|patients|души|мъже|жени|участници|доброволци|пациенти|хиляди|put|asked|gave|took|weighed|found|showed|взеха|дадоха|помолиха|попитаха|претеглиха|откриха|показа|установиха)(?!\p{L})/iu;
export function narrationFaults(sentences) {
    const text = sentences.map((x) => x.text ?? x).filter((x) => /\p{L}/u.test(x)), out = [];
    if (text.length < 40) return out;
    const cited = text.map((x, i) => (STUDY.test(x) && COUNTED.test(x) ? i : -1)).filter((i) => i >= 0);
    if (cited.length > 4) out.push(`${cited.length} изследвания, споменати като справка: „${cited.slice(0, 3).map((i) => text[i].slice(0, 45)).join('…“, „')}…“`);
    const words = text.reduce((n, x) => n + x.split(/\s+/).length, 0) / text.length;
    if (words < 10) out.push(`накъсано: средно ${words.toFixed(1)} думи в изречение`);
    return out;
}

// sentences: [{ text, start? }]; shots: the plan's, or none → what loses the viewer, in words
export function openingFaults({ sentences = [], shots = [], title = '' }) {
    const out = [];
    // (a teaser, teaser.mjs: the viewer may come in on its last line)
    const p = sentences.findIndex((x) => x.pause), end = p > 0 ? sentences[p + 1]?.start ?? 0 : 0, teased = end > OPEN && end <= 24 ? end : 0;
    let t = 0;
    const s = sentences.slice(0, 14).map((x) => { const len = x.text.split(/\s+/).length / WPS, start = x.start ?? t; t = start + len; return { text: x.text, start, len }; });
    s.forEach((x, i) => { if (sentences[i + 1]?.start != null) x.len = sentences[i + 1].start - x.start; });
    const early = s.filter((x) => x.start < OPEN - 1);
    if (!early.length) return out;
    if (DATED.test(early[0].text)) out.push('първото изречение е дата или място, а не нещо от живота на зрителя');
    // (the month of an opening date is not the title's promise: "December, nineteen forty-five")
    const said = (teased ? s.filter((x) => x.start < teased - 1) : early).filter((x) => !DATED.test(x.text)).map((x) => x.text).join(' '), heard = new Set(words(said).map(stem));
    const promised = words(title).filter((w) => !STOP.has(w));
    if (!YOU.test(said) && !promised.some((w) => heard.has(stem(w)))) out.push('до 15-ата секунда не се чува нито зрителят, нито това, което обещава заглавието');
    const long = early.find((x) => x.len > 10);
    if (long) out.push(`изречение от ${Math.round(long.len)} с: „${long.text.slice(0, 60)}…“`);
    const seen = shots.filter((x) => x.start < OPEN - 1);
    for (const x of seen) if (x.assets?.[0]?.kind === 'photo' && x.end - x.start > 5.5) out.push(`снимка стои ${(x.end - x.start).toFixed(1)} с (от ${x.start.toFixed(0)}-ата секунда)`);
    if (seen.length && !seen.some((x) => x.assets?.[0]?.kind === 'video')) out.push('нито един движещ се кадър');
    return out;
}
