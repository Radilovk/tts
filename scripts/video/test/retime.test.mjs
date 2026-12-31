// The dub's layout over the picture (retime.mjs): no long holes, nothing over the next paragraph,
// the picture's length kept, a pause for thought kept.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layout, anchored, trimSentence, cutPoints, srt } from '../retime.mjs';
import { unitsOf, roomOf } from '../dub.mjs';

const RATE = 1000;
const tone = (sec) => Int16Array.from({ length: Math.round(sec * RATE) }, (_, i) => (i % 2 ? 4000 : -4000));
const tempo = (p, f) => Int16Array.from({ length: Math.round(p.length / f) }, (_, i) => p[Math.min(p.length - 1, Math.floor(i * f))]); // only the length matters here
const silences = (pcm) => {
    const out = []; let run = 0;
    for (const v of pcm) { if (v === 0) run++; else { if (run) out.push(run / RATE); run = 0; } }
    return out;
};

test('trimSentence cuts the silence at the ends and keeps a short tail', () => {
    const p = new Int16Array(3000); p.set(tone(1), 1000);
    const c = trimSentence(p, RATE);
    assert.ok(c.length > 1000 && c.length < 1300, `${c.length}`);
    assert.equal(c[0], 0); // faded in
});

test('a short translation: pauses spread, no hole over ~2 s, same length as the picture', () => {
    // three paragraphs of 3 sentences, each paragraph 12 s of picture, but only 3 × 2.6 s of voice
    const S = [], clips = [];
    for (let p = 0; p < 3; p++) for (let q = 0; q < 3; q++) { S.push({ start: p * 12 + q * 4, para: q === 0 }); clips.push(tone(2.6)); }
    const r = layout(clips, S, 36, { rate: RATE, tempo });
    assert.equal(r.length, 36);
    assert.equal(r.late, 0);
    assert.equal(r.slowed, 3);
    const long = silences(r.pcm.subarray(0, Math.round(34 * RATE))).filter((s) => s > 2.2);
    assert.deepEqual(long, []);
    // each paragraph stays in its own picture
    for (let p = 0; p < 3; p++) {
        assert.ok(r.times[p * 3][0] >= p * 12 - 1e-9);
        assert.ok(r.times[p * 3 + 2][1] <= (p + 1) * 12 + 1e-9);
    }
});

test('a long translation: sped up, and the next paragraph never starts over it', () => {
    const S = [{ start: 0, para: true }, { start: 3, para: false }, { start: 6, para: true }];
    const clips = [tone(4), tone(4), tone(2)];
    const r = layout(clips, S, 10, { rate: RATE, tempo });
    assert.ok(r.sped >= 1);
    for (let i = 1; i < 3; i++) assert.ok(r.times[i][0] >= r.times[i - 1][1], `изречение ${i} върху предишното`);
    assert.equal(r.late, 1);
    assert.ok(r.length >= 10);
});

test('a pause for thought keeps its length', () => {
    const S = [{ start: 0, para: true, pause: 2 }, { start: 4, para: false }];
    const r = layout([tone(1.5), tone(1.5)], S, 8, { rate: RATE, tempo });
    assert.ok(r.times[1][0] - r.times[0][1] >= 2.3 - 1e-9);
});

test('srt: numbered, ordered, at least half a second each', () => {
    const s = srt([[0, 1.2], [1.6, 1.7]], ['Едно.', 'Две.']);
    assert.match(s, /^1\n00:00:00,000 --> 00:00:01,200\nЕдно\.\n\n2\n00:00:01,600 --> 00:00:02,100\nДве\.\n$/);
});

test('anchored: every sentence begins at its own picture (as near as the voice allows), none over the one before', () => {
    // one paragraph, sentences at 0, 5, 7, 15 s of picture; the voice: 3 s, 3.5 s (runs over the
    // next picture), 1 s, 2 s
    const S = [{ start: 0, para: true }, { start: 5 }, { start: 7 }, { start: 15 }];
    const clips = [tone(3), tone(3.5), tone(1), tone(2)];
    const r = anchored(clips, S, 20, { rate: RATE, tempo });
    r.offsets.forEach((o, i) => assert.ok(Math.abs(o) <= 1.0, `sentence ${i}: ${o.toFixed(2)} s off its picture`));
    for (let i = 1; i < S.length; i++) assert.ok(r.times[i][0] >= r.times[i - 1][1], `sentence ${i} starts over the one before`);
    assert.ok(Math.abs(r.times[3][0] - 15) <= 1.0, 'the last one waits for its own picture');
});

test('anchored: a striking word is on its picture to the frame, and a long sentence is paid for by its neighbours, not by all after it', () => {
    const S = [{ start: 0, para: true, exact: true }, { start: 2, exact: true }, { start: 4, para: true }, { start: 7 }, { start: 10 }, { start: 13 }, { start: 16 }];
    const r = anchored([1.5, 0.5, 2.5, 3.6, 2.4, 2.4, 2].map(tone), S, 20, { rate: RATE, tempo });
    assert.ok(Math.abs(r.offsets[0]) < 1e-9 && Math.abs(r.offsets[1]) < 1e-9, JSON.stringify(r.offsets));
    assert.ok(Math.max(...r.offsets.map(Math.abs)) <= 0.5 && Math.abs(r.offsets[5]) <= 0.1 && Math.abs(r.offsets[6]) <= 0.1, JSON.stringify(r.offsets));
    assert.ok(r.speed.every((f) => f >= 0.9 && f <= 1.16), JSON.stringify(r.speed));
});

test('where the film falls silent after a thought, the dub falls silent too', () => {
    // the first thought closes at 4 s and the picture plays on alone until 6.6; its translation is a little longer than the original
    const S = [{ start: 0, end: 6.6, para: true, air: 2.6 }, { start: 6.6, end: 9, para: true }];
    const quiet = (s) => { const r = anchored([5.1, 2].map(tone), s, 10, { rate: RATE, tempo }); return r.times[1][0] - r.times[0][1]; };
    assert.ok(quiet(S) > 1.7 && quiet(S) > quiet(S.map((x) => ({ ...x, air: 0 }))) + 0.2, `${quiet(S)}`);
    assert.ok(roomOf(S[0]).all < roomOf({ ...S[0], air: 0 }).all * 0.7 && roomOf(S[1], null, 0.6).all < roomOf(S[1]).all);
});

test('the breath before the next sentence does not stay at the end of this one', () => {
    const R = 8000, p = new Int16Array(R * 2), put = (a, b, v) => { for (let i = Math.round(a * R); i < Math.round(b * R); i++) p[i] = i % 2 ? v : -v; };
    put(0.2, 1.2, 4000); put(1.5, 1.7, 600);
    assert.ok(trimSentence(p, R).length < 1.3 * R);
    put(1.5, 1.7, 4000);      // a word is not a breath
    assert.ok(trimSentence(p, R).length > 1.5 * R);
});

test('a dub: each sentence has the time its picture stands, a teaser\'s striking word is laid on its own', () => {
    const plan = { sentences: [{ text: 'She gets… chips.', start: 0, end: 4, para: true, pause: 0 }, { text: 'So… it goes.', start: 4, end: 7, pause: 0 }], shots: [{ start: 0, end: 2.5, tease: true }, { start: 2.5, end: 4, tease: true, strike: 0 }, { start: 4, end: 7 }] };
    const U = unitsOf(plan, ['Дават ѝ… чипс.', 'Така… върви.']);
    assert.deepEqual(U.map((u) => [u.text, u.start, u.end, u.i, !!u.para, !!u.exact]), [['Дават ѝ…', 0, 2.5, 0, true, true], ['чипс.', 2.5, 4, 0, false, true], ['Така… върви.', 4, 7, 1, false, false]]);
    assert.ok(roomOf(plan.sentences[1]).all < 3 * 16 && roomOf(plan.sentences[0], 2.5).after <= 25);
});

test('a soft first consonant stays with its own sentence (cutPoints, trimSentence)', () => {
    // 1 s of voice, 0.3 s of silence, a soft consonant (0.1 s at 1/20 of the voice), 1 s of voice: the mark is at the loud vowel
    const R = 8000, p = new Int16Array(R * 2.4), put = (a, b, v) => { for (let i = Math.round(a * R); i < Math.round(b * R); i++) p[i] = i % 2 ? v : -v; };
    put(0, 1, 4000); put(1.3, 1.4, 200); put(1.4, 2.4, 4000);
    const [, m] = cutPoints(p, [0, 1.4], R);
    assert.ok(m > 1 && m < 1.3, `cut in the pause: ${m}`);
    const c = trimSentence(p.slice(Math.round(m * R)), R);
    assert.ok(c.length > 1.1 * R, `the consonant is kept: ${c.length / R} s`);
});

test('a last "т" (a moment of silence, then a soft burst) stays with its word, not with the next sentence', () => {
    const rate = 24000, x = new Int16Array(rate * 3), put = (a, z, v) => { for (let i = Math.round(a * rate); i < z * rate; i++) x[i] = Math.round(v * Math.sin(i * 0.9)); };
    put(0.1, 1, 6000); put(1.09, 1.17, 500); put(1.45, 2.8, 6000);           // "промива" · "т" · the next sentence
    const [, cut] = cutPoints(x, [0, 1.43], rate);
    assert.ok(cut > 1.17 && cut < 1.45, String(cut));
    const c = trimSentence(x.slice(0, Math.round(cut * rate)), rate);
    let top = 0; for (let i = c.length - Math.round(0.3 * rate); i < c.length; i++) if (i > (1.09 - 0.06) * rate) top = Math.max(top, Math.abs(c[i]));
    assert.ok(top > 450, `the burst is heard whole: ${top}`);
    // a breath after a real pause still goes with the sentence it leads into
    const y = new Int16Array(rate * 3); y.set(x.subarray(0, rate)); for (let i = Math.round(1.2 * rate); i < 1.4 * rate; i++) y[i] = Math.round(180 * Math.sin(i * 1.3)); y.set(x.subarray(Math.round(1.45 * rate)), Math.round(1.45 * rate));
    assert.ok(cutPoints(y, [0, 1.43], rate)[1] < 1.2);
});
