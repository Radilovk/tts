// The film's rules, tested without the network, a model or a video: node --test scripts/video/test/rules.test.mjs
// Besides fixed cases, a simulation: hundreds of random films (scenes, shot lengths, pauses,
// pictures, earlier films) go through the same functions make-video uses, and the rule check
// (check-plan.mjs) must find nothing wrong in any of them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePauses, pauseOf, placeBeats, noRepeat, breakStillRuns, assetKey } from '../edit.mjs';
import { checkPlan } from '../check-plan.mjs';
import { beatFilter } from '../render.mjs';

const FPS = 25;
// a seeded random (the same films on every run: a failure can be reproduced)
function rng(seed) { let x = seed >>> 0 || 1; return () => ((x = (x * 1664525 + 1013904223) >>> 0) / 2 ** 32); }

// make-video's last steps on shots, as in the real run
function finish(shots, sentences, total) {
    const fr = (t) => Math.round(t * FPS);
    shots.forEach((s, i) => { s.frames = Math.max(2, (i === shots.length - 1 ? fr(total + 0.3) : fr(shots[i + 1].start)) - fr(i === 0 ? 0 : s.start)); });
    shots.forEach((s, i) => { s.dipIn = i > 0 && s.paraStart && !s.lead && !shots[i - 1].beat; if (i > 0 && s.dipIn) shots[i - 1].dipOut = true; });
    return {
        total: total + 0.3, sentences: sentences.map((s, i) => ({ text: s.text, start: s.start, pause: s.pause || 0 })),
        shots: shots.map((s) => ({ start: s.start, end: s.end, frames: s.frames, dipIn: !!s.dipIn, label: s.label || null,
            ...(s.beat ? { beat: { style: s.beat.style, at: Math.round((s.beat.stop - s.start) * 100) / 100, text: s.beat.text } } : {}), ...(s.lead ? { lead: Math.round(s.lead * 100) / 100 } : {}), assets: s.assets })),
    };
}

test('pause markers: "…" reflection, "…!" accent, glued lines, the cap', () => {
    const r = parsePauses('Защо?\n…!\n\nВтори абзац.\n\n…\n\nТрети... не е пауза.');
    assert.deepEqual(r.paras, ['Защо?', 'Втори абзац.', 'Трети... не е пауза.']);
    assert.deepEqual([...r.pauseAfter], [0, 1]);
    assert.deepEqual([...r.accentAfter], [0]);
    // ~1000 characters → at most 2 pauses
    const many = Array.from({ length: 6 }, (_, i) => `Абзац ${i} ${'дума '.repeat(30)}.\n\n…`).join('\n\n');
    assert.equal(parsePauses(many).pauseAfter.size, 2);
    // a pause at the very start belongs to nothing
    assert.equal(parsePauses('…\n\nТекст.').pauseAfter.size, 0);
});

test('pause kind: a long accent becomes a reflection; a question waits longer', () => {
    assert.deepEqual(pauseOf('Защо вярваме в това?', true), { len: 2.2, style: 'accent' });
    assert.deepEqual(pauseOf('Кратка теза.', true), { len: 2, style: 'accent' });
    assert.equal(pauseOf('д'.repeat(120) + '.', true).style, 'reflect');
    assert.deepEqual(pauseOf('Мисъл.', false), { len: 1.6, style: 'reflect' });
});

test('pause in the picture: split shot, freeze on the last word, lead-in, no same picture after', () => {
    const sentences = [
        { text: 'Първо.', start: 0 }, { text: 'Защо?', start: 4, pause: 2.2, pauseStyle: 'accent' },
        { text: 'Нататък.', start: 9.2 }, { text: 'Още.', start: 14 }, { text: 'Мисъл.', start: 18, pause: 1.6, pauseStyle: 'reflect' }, { text: 'Край.', start: 23 },
    ];
    const A = (id, exact = false) => ({ id, page: id, url: id, kind: 'photo', exact });
    const shots = [
        { start: 0, end: 12, assets: [A('a'), A('a2')] },        // covers the accent and runs on → split
        { start: 12, end: 23, assets: [A('p', true), A('b')] },   // the reflection, ends at the voice
        { start: 23, end: 27, assets: [A('c')] },
    ];
    assert.equal(placeBeats(shots, sentences), 2);
    assert.equal(shots.length, 4);
    assert.equal(shots[0].end, 9.2);
    assert.equal(shots[0].beat.style, 'accent');
    assert.equal(shots[0].beat.text, 'Защо?');
    assert.equal(shots[1].assets[0].id, 'a2', 'the second half shows another picture');
    assert.ok(shots[3].lead > 0 && shots[2].end === shots[3].start && shots[3].start < 23);
    const plan = finish(shots, sentences, 27);
    assert.deepEqual(checkPlan({ plan }).errors, []);
});

test('no repeats: stock once, the exact thing once too, a stranger scene keeps its own', () => {
    const S = (...as) => ({ start: 0, assets: as, shortlist: [{ page: 'alt1', url: 'x', kind: 'video' }, { page: 'alt2', url: 'x', kind: 'video' }] });
    const st = (p) => ({ page: p, url: p, kind: 'video', score: 5 });
    const ex = (p) => ({ page: p, url: p, kind: 'photo', exact: true });
    const shots = [S(st('a')), S(st('a')), S(ex('P')), S(ex('P')), { ...S(st('a')), stranger: true }];
    shots.forEach((s, i) => { s.start = i * 50; });
    const r = noRepeat(shots);
    // the stranger scene has nothing of its own left (never a shortlist picture that may show people),
    // and the portrait's second shot has no other portrait (never its stock: it may show a stranger):
    // neither is shown twice — the shot before each holds on
    assert.equal(r.left, 2);
    assert.deepEqual(shots.map((s) => assetKey(s.assets[0])), ['a', 'alt1', 'P']);
    // another portrait of the same person: that one is shown
    const two = [S(ex('P')), S(ex('P'), ex('P2'))];
    noRepeat(two);
    assert.deepEqual(two.map((s) => assetKey(s.assets[0])), ['P', 'P2']);
});

test('rhythm: three stills in a row → the middle one becomes an unused clip', () => {
    const ph = (p) => ({ page: p, url: p, kind: 'photo' }), vi = (p) => ({ page: p, url: p, kind: 'video' });
    const shots = [{ assets: [ph('a')] }, { assets: [ph('b'), vi('a')], shortlist: [vi('v1')] }, { assets: [ph('c')] }];
    assert.equal(breakStillRuns(shots), 1);
    assert.equal(shots[1].assets[0].page, 'v1');
    const none = [{ assets: [ph('a')] }, { assets: [ph('b')] }, { assets: [ph('c')] }];
    assert.equal(breakStillRuns(none), 0);
});

test('earlier films: at most 15 % of the stock shots', () => {
    const past = new Set(Array.from({ length: 40 }, (_, i) => `old${i}`));
    const shots = Array.from({ length: 40 }, (_, i) => ({ start: i * 5, assets: [{ page: `old${i}`, url: 'u', kind: 'video', score: 5 }],
        shortlist: [{ page: `new${i}`, url: 'u', kind: 'video', score: 5 }] }));
    const r = noRepeat(shots, { pastKeys: past, share: 0.15 });
    assert.ok(r.fromPast <= 6, `${r.fromPast} from earlier films`);
    // no fresh choice at all: the cap is what is left (reported, never a blank)
    const bare = Array.from({ length: 10 }, (_, i) => ({ start: i * 5, assets: [{ page: `old${i}`, url: 'u', kind: 'video' }] }));
    assert.equal(noRepeat(bare, { pastKeys: past }).fromPast, 10);
});

test('the rule check catches each mistake a test film made', () => {
    const shot = (start, a, label) => ({ start, end: start + 5, frames: 125, label, assets: [a] });
    const plan = { total: 30.3, shots: [
        shot(0, { page: 'stock1', url: 'u', kind: 'video' }, { name: 'Габриеле Йотинген' }),
        shot(5, { page: 'card', url: 'card:', kind: 'card', exact: true }, { name: 'Томас Уадън' }),
        shot(10, { page: 'stock2', url: 'u', kind: 'video' }),
        shot(15, { page: 'stock2', url: 'u', kind: 'video' }),
        shot(20, { page: 'hill', url: 'u', kind: 'photo', exact: true }, { name: 'Наполеон Хил' }),
        shot(25, { page: 'stock3', url: 'u', kind: 'video' }),
        shot(30, { page: 'hill', url: 'u', kind: 'photo', exact: true }),
    ], sentences: [{ text: 'Защо?', start: 0, pause: 2 }, { text: 'Да.', start: 8 }] };
    plan.shots[6].frames = 132; plan.total = 35.3;
    const { errors } = checkPlan({ plan });
    assert.ok(errors.some((e) => /Йотинген.*стоков/.test(e)));
    assert.ok(errors.some((e) => /Уадън.*карта/.test(e)));
    assert.ok(errors.some((e) => /повторен кадър/.test(e)));
    assert.ok(errors.some((e) => /няма ефект/.test(e)));
    assert.ok(!errors.some((e) => /Хил/.test(e)));
    assert.ok(errors.some((e) => /същата точна снимка.*hill/.test(e)), 'the same portrait twice');
});

test('accent on screen: words only in a film with no other language; too long → reflection', () => {
    const accent = { style: 'accent', at: 2, text: 'Защо милиони хора вярват в това?' };
    assert.match(beatFilter(accent, 4), /drawtext/);
    process.env.BEAT_TEXT = 'off';
    assert.doesNotMatch(beatFilter(accent, 4), /drawtext/);
    // the darkening falls over 0.45 s from the last word (never a jump)
    assert.match(beatFilter(accent, 4), /eq=brightness='-0\.30\*pow\(clip\(\(t-2\.000\)\/0\.45/);
    delete process.env.BEAT_TEXT;
    assert.match(beatFilter({ ...accent, text: 'дума '.repeat(30) }, 4), /fade=t=out/);
    assert.match(beatFilter({ style: 'reflect', at: 2 }, 4), /fade=t=out:st=2.100/);
    assert.equal(beatFilter({ style: 'reflect', at: 3.9 }, 4), '', 'no room: nothing');
});

test('simulation: 400 random films keep every rule', () => {
    const rand = rng(7);
    for (let f = 0; f < 400; f++) {
        // sentences of 2–9 s; pauses after some paragraph ends
        const sentences = [];
        let t = 0;
        const n = 20 + Math.floor(rand() * 60);
        for (let i = 0; i < n; i++) {
            const len = 2 + rand() * 7;
            const pause = i > 0 && i < n - 1 && rand() < 0.08 ? (rand() < 0.5 ? 2.2 : 1.6) : 0;
            sentences.push({ text: `Изречение ${i}.`, start: t, pause, pauseStyle: pause ? (rand() < 0.5 ? 'accent' : 'reflect') : null, paraStart: rand() < 0.3 });
            t += len + 0.3 + pause;
        }
        const total = t;
        // scenes of 1–4 sentences, split into shots ≥ 3 s, cut at sentence starts or between
        const shots = [];
        let k = 0, pic = 0;
        while (k < n) {
            const to = Math.min(n - 1, k + Math.floor(rand() * 4));
            const s0 = sentences[k].start, s1 = to + 1 < n ? sentences[to + 1].start : total;
            const parts = Math.max(1, Math.min(3, Math.floor((s1 - s0) / 6)));
            for (let p = 0; p < parts; p++) {
                const own = Array.from({ length: 1 + Math.floor(rand() * 4) }, () => ({ page: `p${pic++}`, url: 'u', kind: rand() < 0.7 ? 'video' : 'photo', score: rand() * 10 }));
                shots.push({ start: s0 + ((s1 - s0) * p) / parts, end: s0 + ((s1 - s0) * (p + 1)) / parts, paraStart: p === 0 && sentences[k].paraStart, assets: own });
            }
            k = to + 1;
        }
        // random repeats and pictures from earlier films
        shots.forEach((s) => { if (rand() < 0.15 && pic) s.assets.unshift({ page: `p${Math.floor(rand() * pic)}`, url: 'u', kind: 'video', score: 9 }); });
        // a person the story returns to: a few portraits, the same one asked for again and again
        shots.forEach((s) => { if (rand() < 0.12) s.assets.unshift(...Array.from({ length: 1 + Math.floor(rand() * 2) }, () => ({ page: `portrait${Math.floor(rand() * 3)}`, url: 'u', kind: 'photo', exact: true }))); });
        const past = new Set(Array.from({ length: pic }, (_, i) => `p${i}`).filter(() => rand() < 0.3));
        placeBeats(shots, sentences);
        noRepeat(shots, { pastKeys: past, share: 0.15 });
        breakStillRuns(shots, { pastKeys: past });
        const plan = finish(shots, sentences, total);
        const { errors } = checkPlan({ plan });
        assert.deepEqual(errors, [], `film ${f}: ${errors.join('; ')}`);
    }
});

test('the quality bar: only approved pictures, and the critic\'s verdict', () => {
    const shot = (start, a, critic) => ({ start, end: start + 5, frames: 125, critic, assets: [a] });
    const ok = (p) => ({ page: p, url: 'u', kind: 'video', ok: true, score: 7 });
    const base = { total: 15.3, sentences: [{ text: 'Едно.', start: 0 }], shots: [shot(0, ok('a'), 7), shot(5, ok('b'), 8), shot(10, ok('c'), 7)] };
    base.shots[2].frames = 132;
    assert.deepEqual(checkPlan({ plan: { ...base, quality: { avg: 7.3, low: 0, judged: 3 } } }).errors, []);
    // a picture nobody approved for its line
    const unseen = structuredClone(base);
    unseen.shots[1].assets[0].ok = false;
    assert.ok(checkPlan({ plan: { ...unseen, quality: { avg: 7, low: 0, judged: 3 } } }).errors.some((e) => /не е одобрил/.test(e)));
    // below the bar: reported, never a stop (the critic mends its weak shots before this)
    const low = checkPlan({ plan: { ...base, quality: { avg: 5.2, low: 2, judged: 3 } } });
    assert.deepEqual(low.errors, []);
    assert.ok(low.warnings.some((e) => /средно 5.2/.test(e)) && low.warnings.some((e) => /слаби/.test(e)));
});
