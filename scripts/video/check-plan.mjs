#!/usr/bin/env node
// The rules of a film, checked on its plan — free, in a second, before any rendering:
//   node scripts/video/check-plan.mjs <dir> [--history footage-history/history.json] [--strict]
// <dir> holds plan.json (a planned film), draft.json (a footage check) or scenes.json (an older run).
// Errors break a rule the owner set (a name over a picture that is not that person, a picture twice,
// a broken timeline, a pause with no picture effect); warnings are worth a look on the review sheet.
// Exit 1 on an error (the workflow stops before rendering).
import { TAIL } from './soften.mjs';
import { SHORT_END } from './short-script.mjs';
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { assetKey } from './edit.mjs';
import { openingFaults, narrationFaults } from './opening.mjs';
import { withoutIntro } from './intro.mjs';
import { restless, RESTLESS } from './breathe.mjs';

const FPS = 25;
// the bar a film must pass (the critic's scores 0–10): its average, and the share of weak shots (≤ 4)
// (a warning only: the critic mends its weak shots itself, make-video.mjs mend)
export const QUALITY = { avg: 6, low: 0.1 };
const mmss = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

export function checkPlan({ plan = null, scenes = null, history = null }) {
    const errors = [], warnings = [];
    const err = (t, m) => errors.push(`${t != null ? `${mmss(t)} ` : ''}${m}`);
    const warn = (t, m) => warnings.push(`${t != null ? `${mmss(t)} ` : ''}${m}`);
    const shots = plan?.shots || scenes || [];
    if (!shots.length) { err(null, 'няма кадри'); return { errors, warnings }; }
    const first = (s) => s.assets?.[0] || null;

    // 1. the words on the screen name what the picture shows: a label only over an exact picture of
    //    the thing (a person's own photo, the place's own photo), never over a card or stock
    shots.forEach((s) => {
        const a = first(s);
        if (!s.label?.name) return;
        if (!a) err(s.start, `надпис „${s.label.name}“ без картина`);
        else if (a.kind === 'card') err(s.start, `надпис „${s.label.name}“ върху тъмна карта (няма снимка — не трябва да има име)`);
        else if (!a.exact) err(s.start, `надпис „${s.label.name}“ върху стоков кадър (не е самият обект)`);
    });
    // a person named in the story, with no picture of them: their scenes show no name
    if (scenes) scenes.forEach((s) => {
        if (s.subject?.type === 'person' && s.label?.name && s.label.name === s.subject.label && !first(s)?.exact) err(s.start, `името на ${s.subject.label} без негова снимка`);
    });

    // 2. no picture twice: stock never; the exact thing neither — when the story returns to a person,
    // another picture of them, or none (the owner's rule); only a name card may come back
    const at = new Map();
    shots.forEach((s, i) => {
        const a = first(s);
        if (!a || a.kind === 'card') return;
        const k = assetKey(a);
        if (!k) return;
        // (the same shot going on after the film's own diagram is no repetition: diagrams.mjs)
        if (at.has(k) && !(i - at.get(k) > 1 && shots.slice(at.get(k) + 1, i).every((x) => first(x)?.kind === 'diagram'))) {
            const j = at.get(k);
            err(s.start, `${a.exact ? 'същата точна снимка' : 'повторен кадър'} (и в ${mmss(shots[j].start)}): ${k}`);
        }
        at.set(k, i);
    });

    // 3. the timeline (a planned film): contiguous, no flashes, the frames add up
    if (plan) {
        let acc = 0;
        shots.forEach((s, i) => {
            if (!(s.frames >= 2)) err(s.start, `кадър ${i + 1}: ${s.frames} кадъра`);
            if (s.frames / FPS < (s.tease ? 0.3 : 1.2) && !shots[i + 1]?.ident && !(i > 0 && shots[i - 1].beat)) warn(s.start, `кадър ${i + 1} е само ${(s.frames / FPS).toFixed(1)} с`);
            if (s.frames / FPS > 16 && first(s)?.kind !== 'diagram') warn(s.start, `кадър ${i + 1} е ${(s.frames / FPS).toFixed(0)} с`);
            if (i && s.start + 0.05 < shots[i - 1].start) err(s.start, `кадър ${i + 1} започва преди предишния`);
            acc += s.frames || 0;
            if (!(s.assets || []).some((a) => a.url)) err(s.start, `кадър ${i + 1} без нито една картина`);
        });
        // (the last shot runs on after the last word and fades out: endFade, soften.mjs TAIL)
        // (a Short ends sooner: short-script.mjs SHORT_END)
        const after = shots.at(-1)?.endFade ? (plan.format === 'short' ? SHORT_END : TAIL) : 0;
        if (plan.total && Math.abs(acc / FPS - plan.total - after) > 1) err(null, `кадрите траят ${(acc / FPS).toFixed(1)} с, гласът ${plan.total.toFixed(1)} с${after ? ` (+${after} с затихване)` : ''}`);
    }

    // 4. the pauses for thought: each one has its picture effect, where the voice stops
    if (plan?.sentences) {
        const sents = plan.sentences;
        sents.forEach((x, i) => {
            if (!x.pause || i + 1 >= sents.length) return;
            const back = sents[i + 1].start, stop = back - x.pause - 0.1;
            // (the channel's intro is this pause's picture: it must end where the voice comes back)
            if (plan.ident && Math.abs(plan.ident.end - back) < 0.15) return;
            const j = shots.findIndex((s) => s.beat && Math.abs(s.start + s.beat.at - stop) < 0.15);
            if (j < 0) { err(back - x.pause, `паузата след „${x.text.slice(0, 50)}…“ няма ефект в картината`); return; }
            const s = shots[j], d = s.frames / FPS, nx = shots[j + 1];
            if (!(s.beat.at > 0 && s.beat.at < d - 0.3)) err(s.start, `паузата е извън кадъра си (${s.beat.at} от ${d.toFixed(1)} с)`);
            if (s.beat.style === 'accent' && !s.beat.text && !s.tease) warn(s.start, 'акцент без текст (дублиран филм: само застиване)');
            if (s.beat.style === 'accent' && s.beat.text.length > 90) err(s.start, 'акцентът е твърде дълъг за екрана');
            if (s.beat.style === 'reflect' && !nx?.lead) err(s.start, 'размисъл без изплуване на следващия кадър');
            if (nx?.lead && nx.dipIn) err(nx.start, 'двойно потъмняване след паузата');
            if (nx && first(nx) && first(s) && assetKey(first(nx)) === assetKey(first(s))) err(nx.start, 'след паузата — същата картина');
        });
        shots.forEach((s) => { if (s.lead && !shots[shots.indexOf(s) - 1]?.beat) err(s.start, 'изплуване без пауза преди него'); });
    }

    // 4b. the first 15 seconds (opening.mjs)
    if (plan?.sentences && plan.format !== 'short') for (const m of openingFaults({ ...(({ sentences, shots }) => ({ sentences, shots }))(withoutIntro({ ...plan, shots })), title: plan.package?.titles?.[0]?.main || plan.title })) warn(0, `началото: ${m}`);

    if (plan?.sentences && plan.format !== 'short') for (const m of narrationFaults(plan.sentences)) warn(0, `разказът: ${m}`);

    // 4c. the listener gets a rest (breathe.mjs)
    if (plan?.air && plan.format !== 'short') for (const [a, b] of restless(plan)) warn(a, `${Math.round(b - a)} с без почивка за слушателя (до ${RESTLESS} с)`);

    // 5. pictures from earlier films: at most ~15 % of the stock shots (the exact thing is exempt)
    if (history?.videos?.length) {
        const title = plan?.title;
        const past = new Set(history.videos.filter((v) => v.title !== title).flatMap((v) => v.keys || []));
        const stock = shots.filter((s) => first(s) && !first(s).exact && first(s).kind !== 'card');
        const n = stock.filter((s) => past.has(assetKey(first(s)))).length;
        const share = n / Math.max(1, stock.length);
        // (a warning, never a stop: the assembly already keeps to ~15 % where a new picture exists
        // (edit.mjs noRepeat), and a stop here came after the film was paid for — a remake of a topic
        // met its own first version's pictures and lost a paid plan)
        if (share > 0.15) warn(null, `${n} от ${stock.length} стокови кадъра (${Math.round(share * 100)} %) са от предишни видеа`);
    }

    // 6. the rhythm: never three stills in a row; dark cards are rare
    let run = 0;
    shots.forEach((s) => {
        const a = first(s);
        run = a?.kind === 'photo' && !a.exact ? run + 1 : 0;
        if (run === 3) warn(s.start, 'три стокови снимки подред');
    });
    const cards = shots.filter((s) => first(s)?.kind === 'card').length;
    if (cards > Math.max(2, shots.length * 0.05)) warn(null, `${cards} тъмни карти от ${shots.length} кадъра`);
    shots.forEach((s) => { const a = first(s); if (a?.kind === 'photo' && s.end - s.start > 8.5) warn(s.start, `снимка ${Math.round(s.end - s.start)} с (до ~7 с)`); });

    // 7. the quality bar (video/CONCEPT.md): only pictures the Eye approved for their line, and the
    //    critic's verdict on the whole film — below the bar the film is not made (a plan with a measure)
    if (plan?.quality) {
        shots.forEach((s) => { const a = first(s); if (a && !a.exact && a.kind !== 'card' && !a.ok) err(s.start, 'кадър, който моделът не е одобрил за изречението си'); });
        const q = plan.quality;
        // (a measure, not a stop: the critic agrees little with the Eye, and a stop came after the film
        // was paid for — every recent film had 15–18 % weak shots. It stops only a clearly bad film.)
        // Never a stop any more: it came after the film was paid for, and "Try again" could not change
        // the verdict (the same plan, or a new paid one as weak). The critic now mends its weak shots
        // itself (make-video.mjs mend); what is left is reported.
        const say = warn;
        if (q.avg != null && q.avg < QUALITY.avg) say(null, `критикът: средно ${q.avg} от 10 (прагът е ${QUALITY.avg})`);
        if (q.judged && q.low / q.judged > QUALITY.low) say(null, `критикът: ${q.low} слаби кадъра от ${q.judged} (над ${Math.round(QUALITY.low * 100)} %)`);
        if (q.avg == null) warn(null, 'критикът не даде оценка');
    }
    return { errors, warnings };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
    const args = process.argv.slice(2);
    const dir = args.find((a) => !a.startsWith('--'));
    const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
    const read = (f) => (f && existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null);
    const plan = read(join(dir, 'plan.json')) || read(join(dir, 'draft.json'));     // (draft: a footage check's plan, estimated times)
    const scenes = read(join(dir, 'scenes.json'));
    const { errors, warnings } = checkPlan({ plan, scenes: plan ? null : scenes, history: read(opt('--history')) });
    if (plan && scenes) {     // (scenes.json holds the subjects: the person rule, per scene)
        const extra = checkPlan({ scenes }).errors.filter((e) => /без негова снимка/.test(e));
        errors.push(...extra);
    }
    console.log(`Проверка на правилата: ${errors.length} грешки, ${warnings.length} забележки`);
    for (const e of errors) console.log(`  ✗ ${e}`);
    for (const w of warnings) console.log(`  · ${w}`);
    if (process.env.GITHUB_STEP_SUMMARY) {
        const { appendFileSync } = await import('node:fs');
        appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Правила на филма: ${errors.length} грешки, ${warnings.length} забележки\n${[...errors.map((e) => `- ✗ ${e}`), ...warnings.slice(0, 30).map((w) => `- ${w}`)].join('\n')}\n`);
    }
    if (errors.length && (args.includes('--strict') || (plan && !plan.draft))) {
        // (the reason, in words, for the app: queue.mjs report)
        writeFileSync(join(dir, 'error.txt'), `Проверката на филма го спря: ${errors.slice(0, 3).join('; ')}`.slice(0, 300));
        process.exit(1);
    }
}
