// HOW LONG A SCRIPT WILL SPEAK, known before anything is paid — and the stop at the channel's limit.
//   node scripts/video/pace.mjs <script.txt> [lang] [--joints]     (free: the length of a text; --joints: how its parts close and open)
// The pace is measured on eight finished films of the same narrator: 15.9–17.0 characters a second (the middle: 16.4), with
// 0.35 s between sentences and the pauses for thought on top: right to about 3 %, so aim at 14:30, not at 15:00.
// (A film came out at 15:16: its length had been guessed, a passage was spoken twice, and nothing counted.)
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { AIR, PARA, restless } from './breathe.mjs';

export const PACE = 16.4, BETWEEN = 0.35;
export const MAX_MINUTES = 15;        // the channel's films: about 10, at most 15 minutes

// fills each sentence's estimated start; → the whole length in seconds
export function estimate(sentences) {
    let t = 0;
    // (and the room to think, breathe.mjs: an idea closed, a scene without a voice, a new paragraph)
    sentences.forEach((s, i) => { s.start = t; t += s.text.length / PACE + BETWEEN + (s.pause || (s.breath ? AIR[s.breath] - BETWEEN : sentences[i + 1]?.para || sentences[i + 1]?.paraStart ? PARA - BETWEEN : 0)); });
    return Math.max(0, t - BETWEEN);
}
export const clock = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
// → what to say when the film would be too long, or null
export function tooLong(seconds, minutes = MAX_MINUTES) {
    if (!minutes || seconds <= minutes * 60) return null;
    const over = seconds - minutes * 60;
    return `Филмът е ${clock(seconds)}, а таванът е ${minutes}:00. Съкратете текста с около ${Math.ceil((over * PACE) / 50) * 50} знака (${Math.ceil(over)} с).`;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
    globalThis.window ??= globalThis;
    const { splitSentences } = await import('../../js/text.js'), { prepareLongText } = await import('../../js/narrate.js');
    const { parsePauses, pauseOf } = await import('./edit.mjs');
    const lang = process.argv[3] || 'en', { paras, pauseAfter, accentAfter, breathAfter } = parsePauses(readFileSync(process.argv[2], 'utf8'), prepareLongText);
    const list = paras.flatMap((p, i) => {
        const ss = splitSentences(p, lang, 450).filter((s) => /\p{L}/u.test(s));
        return ss.map((text, j) => ({ text, para: !j, ...(j === ss.length - 1 && breathAfter.has(i) ? { breath: breathAfter.get(i) } : {}), pause: j === ss.length - 1 && pauseAfter.has(i) ? pauseOf(text, accentAfter.has(i)).len : 0 }));
    });
    const t = estimate(list);
    console.log(`${clock(t)} — ${list.length} изречения, ${list.reduce((a, s) => a + s.text.length, 0)} знака. ${tooLong(t) || (t > 870 ? 'Под 15 минути, но на косъм: целта е до 14:30.' : 'В рамките на 15 минути.')}`);
    const tired = restless({ sentences: list.map((s) => ({ ...s, air: AIR[s.breath] || 0 })), total: t });
    // the joints: how each part closes and how the next one opens. Read alone they must tell the whole film: what this part means, and
    // where the thought goes now. A part that closes on a fact, or opens on a thing from nowhere, shows here at once
    if (process.argv.includes('--joints')) {
        console.log('\nСтълбовете на разказа (как се затваря всяка част и с какво тръгва следващата):');
        let from = 0;
        list.forEach((s, i) => { if (!list[i + 1] || !(s.breath || s.pause)) return; console.log(`${clock(list[i + 1].start)} след ${Math.round(list[i + 1].start - from)} с\n   ■ ${list[i - 1] && !s.para ? `${list[i - 1].text} ` : ''}${s.text}\n   → ${list[i + 1].text}`); from = list[i + 1].start; });
        console.log('');
    }
    console.log(tired.length ? `Без почивка за слушателя над 2 минути: ${tired.map(([a, b]) => `${clock(a)}–${clock(b)}`).join(', ')}` : 'Слушателят има почивка поне на всеки две минути.');
}
