import test from 'node:test';
import assert from 'node:assert/strict';
import { teaserLast, teaserScenes, strikes, cutTeaser } from '../teaser.mjs';
import { placeBeats } from '../edit.mjs';
import { soundEvents } from '../sound.mjs';
import { openingFaults } from '../opening.mjs';

const S = () => [
    { text: 'A woman is carrying a record dose of poison.', start: 0 },
    { text: 'Her doctors give her… potato chips.', start: 3 },
    { text: 'Fruit is making the animals… fat.', start: 5.8 },
    { text: 'Your detox gets it all… wrong.', start: 8.2, pause: 2, pauseStyle: 'accent' },
    { text: 'You drink the green juice.', start: 13 },
    { text: 'It is a detox.', start: 16 },
];
const clip = (id, score = 8) => ({ kind: 'video', url: `https://x/${id}.mp4`, page: id, score });
const film = () => [{ start: 0, end: 13, tease: true, assets: [clip('old')] }, { tease: true, start: 13, end: 20, assets: [clip('a1'), clip('story')] }];
const pauses = [[2.7, 3], [4.3, 4.62], [7.4, 7.72], [9.5, 9.9], [10.5, 13]];

test('a teaser is what stands before an accent in the first 30 seconds', () => {
    assert.equal(teaserLast(S()), 3);
    assert.equal(teaserLast(S().map((x) => ({ ...x, start: x.start + 25 }))), -1);
    assert.equal(teaserLast(S().map((x) => ({ ...x, pauseStyle: 'reflect' }))), -1);
});

test('the word after the inner "…" strikes where the voice comes back', () => {
    assert.deepEqual(strikes(S(), 3, pauses).map((x) => [x.t, x.word]), [[4.62, 'potato chips.'], [7.72, 'fat.'], [9.9, 'wrong.']]);
    assert.ok(Math.abs(strikes(S(), 3)[0].t - 4.7) < 0.6);     // (no voice yet: by the letters)
});

test('the teaser is cut anew: a picture about every second, no picture twice, the pinned one on its word', () => {
    const s = S(), shots = film();
    const n = cutTeaser(shots, s, 3, { pauses, own: [{ cue: 'potato chips', url: 'https://x/chips.jpg' }, { cue: 'wrong', url: 'https://x/w.mp4', at: 2 }],
        cands: (i) => ['a', 'b', 'c', 'd'].map((k) => clip(`${k}${i}`)) });
    assert.ok(n >= 8, String(n));
    shots.slice(1).forEach((x, i) => assert.ok(Math.abs(x.start - shots[i].end) < 1e-9));
    assert.equal(shots[n].start, 13);
    assert.ok(shots.slice(n).every((x) => !x.tease));          // the story has its own light
    const tease = shots.slice(0, n), pages = shots.map((x) => x.assets[0].page);
    assert.equal(new Set(pages).size, pages.length);
    assert.equal(shots[n].assets[0].page, 'a1');                 // the story keeps its own picture
    assert.ok(tease.every((x) => x.tease && x.end - x.start >= 0.3 && (x.beat || x.end - x.start < 1.7 || x.end === 13)));
    const chips = tease.find((x) => x.start === 4.62), wrong = tease.at(-1);
    assert.deepEqual([chips.strike, chips.assets[0].kind, chips.assets[0].url], [0, 'photo', 'https://x/chips.jpg']);
    assert.deepEqual([wrong.start, wrong.assets[0].from], [9.9, 2]);
    placeBeats(shots, s);
    assert.ok(shots[n - 1].beat && !shots[n].lead);
    // few pictures: the shots stand longer, a strike still jumps, nothing is empty
    const poor = film();
    assert.ok(cutTeaser(poor, S(), 3, { pauses, cands: (i) => [clip(`only${i}`)] }) >= 4);
    assert.ok(poor.every((x) => x.assets[0]?.url) && poor.some((x) => x.strike != null));
    // no pictures at all: the film stays as it was
    const none = film(); assert.equal(cutTeaser(none, S(), 3, { pauses }), 0); assert.equal(none.length, 2);
});

test('every teaser sentence is a scene of its own; the script may say what to look for', () => {
    const out = teaserScenes([{ from: 0, to: 2, queries: ['q'], visual: 'v', hold: 'chips' }, { from: 3, to: 5, queries: ['z'], visual: 'u' }], 3, [{ cue: 'the animals', queries: ['monkey'], visual: 'a monkey' }], S());
    assert.deepEqual(out.map((x) => [x.from, x.to]), [[0, 0], [1, 1], [2, 2], [3, 3], [4, 5]]);
    assert.deepEqual([out[2].queries, out[2].visual, out[1].hold, out[4].tease], [['monkey', 'q'], 'a monkey', null, undefined]);
});

test('its sounds: a boom on every strike, a rise into the silence; the opening check waits for its last line', () => {
    const s = S(), shots = film();
    cutTeaser(shots, s, 3, { pauses, cands: (i) => ['a', 'b', 'c', 'd'].map((k) => clip(`${k}${i}`)) });
    placeBeats(shots, s);
    for (const x of shots) { x.frames = Math.round((x.end - x.start) * 25); if (x.beat) x.beat.at = x.beat.stop - x.start; }
    const ev = soundEvents({ title: 'x', total: 300, shots, package: { chapters: [] } }, [], 300);
    assert.deepEqual(ev.booms, [4.62, 7.72, 9.9]);
    assert.ok(ev.rise > 10 && ev.swishes.length >= 4 && ev.beds[0].tease);
    assert.deepEqual(soundEvents({ title: 'x', total: 300, shots: film(), package: { chapters: [] } }, [], 300).booms, []);
    const late = S().map((x, i) => ({ ...x, start: x.start * 1.8 }));
    assert.deepEqual(openingFaults({ sentences: late, title: 'Your Detox' }), []);
});

// made sounds at 24 kHz: a voice (180 Hz with overtones), a breath (hiss), silence
const R = 24000;
const make = (...l) => Int16Array.from(l.flatMap(([kind, d]) => Array.from({ length: Math.round(d * R) }, (_, i) =>
    kind === 'voice' ? 6000 * (Math.sin(i * 0.0471) + 0.4 * Math.sin(i * 0.1413)) : kind === 'breath' ? 900 * ((i % 2 ? 1 : -1) * (0.6 + 0.4 * Math.sin(i * 1.7))) : 0)));

test('a breath after the striking word is not taken for the "…" before it', async () => {
    const { hushes } = await import('../teaser.mjs');
    // "Her doctors give her" … "potato chips." (breath) "A zoo…", as the narrator really read it
    const p = hushes(make(['voice', 1.05], ['', 0.6], ['voice', 0.7], ['', 0.9], ['breath', 0.1], ['', 0.12], ['voice', 0.5]), R);
    assert.equal(p.length, 2);
    const s = strikes([{ text: 'Her doctors give her… potato chips.', start: 0 }, { text: 'A zoo bans bananas.', start: 3.4 }], 0, p);
    assert.ok(Math.abs(s[0].t - 1.65) < 0.03, `${s[0].t}`);
});

test('the silence goes after a short last word, not before it; a breath is still passed over', async () => {
    const { afterTail } = await import('../edit.mjs');
    const word = make(['voice', 1.5], ['', 0.5], ['voice', 0.3], ['', 0.6]);
    assert.ok(afterTail(word, word.length, R) / R > 2.3);
    const breath = make(['voice', 1.5], ['', 0.5], ['breath', 0.3], ['', 0.6]);
    const at = afterTail(breath, breath.length, R) / R;
    assert.ok(at > 1.5 && at < 1.9, `${at}`);
});

test('before the striking word no picture shows it', () => {
    const ss = [{ text: 'Her doctors give her… potato chips.', start: 0 }, { text: 'Wrong.', start: 5, pause: 2, pauseStyle: 'accent' }, { text: 'So.', start: 9 }];
    const v = (id, page) => ({ id, page, url: page, kind: 'video', score: 8 });
    const shots = [{ start: 0, end: 9, assets: [v('a', 'x/a')] }, { start: 9, end: 20, assets: [v('z', 'x/z')] }];
    const cands = (i) => (i ? [v('w', 'x/w')] : [v('c', 'x/potato-snack-1'), v('d', 'x/doctor-1'), v('e', 'x/potato-chips-2')]);
    cutTeaser(shots, ss, 1, { pauses: [[2.2, 3]], cands });
    assert.ok(shots.filter((s) => s.start < 2.9).every((s) => !/potato/.test(s.assets[0].page)), JSON.stringify(shots.map((s) => [s.start, s.assets[0].page])));
    // (nor under a sentence before it: falling crisps stood under "a record dose of poison")
    const two = [{ text: 'A woman carries a poison.', start: 0 }, { ...ss[0], start: 4 }, { ...ss[1], start: 9 }, { ...ss[2], start: 13 }];
    const early = [{ start: 0, end: 13, assets: [v('a', 'x/a')] }, { start: 13, end: 20, assets: [v('z', 'x/z')] }];
    cutTeaser(early, two, 2, { pauses: [[6.2, 7]], cands: (i) => [v(`p${i}`, `x/potato-chips-${i}`), v(`q${i}`, `x/lab-${i}`)] });
    assert.ok(early.filter((s) => s.start < 6.9).every((s) => !/potato/.test(s.assets[0].page)), JSON.stringify(early.map((s) => [s.start, s.assets[0].page])));
});
