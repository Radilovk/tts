// The dub's layout over the picture (retime.mjs): no long holes, nothing over the next paragraph,
// the picture's length kept, a pause for thought kept.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layout, anchored, trimSentence, cutPoints, srt } from '../retime.mjs';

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

test('anchored: every sentence begins at its own picture (within 1 s), none over the one before', () => {
    // one paragraph, sentences at 0, 5, 7, 15 s of picture; the voice: 3 s, 3.5 s (runs over the
    // next picture), 1 s, 2 s
    const S = [{ start: 0, para: true }, { start: 5 }, { start: 7 }, { start: 15 }];
    const clips = [tone(3), tone(3.5), tone(1), tone(2)];
    const r = anchored(clips, S, 20, { rate: RATE, tempo });
    r.offsets.forEach((o, i) => assert.ok(Math.abs(o) <= 1.0, `sentence ${i}: ${o.toFixed(2)} s off its picture`));
    for (let i = 1; i < S.length; i++) assert.ok(r.times[i][0] >= r.times[i - 1][1] + 0.2, `sentence ${i} starts over the one before`);
    assert.ok(Math.abs(r.times[3][0] - 15) <= 1.0, 'the last one waits for its own picture');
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
