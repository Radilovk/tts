import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitToVoice, pausesOf, LEAD } from '../fit.mjs';
import { soundEvents, moods, musicCues, BARE } from '../sound.mjs';

test('the edit follows the real voice: freeze on the last word, dip through the silence, picture before the voice', () => {
    const fps = 25;
    const shots = [
        { start: 0, end: 8, frames: 200, beat: { style: 'accent', at: 5.35 } },   // planned 0.35 s late
        { start: 8, end: 14, frames: 150, dipOut: true },
        { start: 14, end: 20, frames: 150, dipIn: true },
    ];
    // the voice: stops at 5.0 (3 s pause), stops at 12.8 and comes back at 14.05
    fitToVoice(shots, [[5.0, 8.0], [12.8, 14.05]], fps);
    assert.equal(shots[0].beat.at, 5);
    const cut = shots[1].start + shots[1].frames / fps;
    assert.ok(Math.abs(cut - (14.05 - LEAD)) <= 1 / fps + 1e-9, `cut ${cut}`);
    assert.equal(shots[1].frames + shots[2].frames, 300, 'nothing after the cut moves');
    assert.ok(Math.abs(shots[1].fadeOutAt - (12.85 - 8)) < 0.02, 'the fade starts with the silence');
    assert.ok(shots[1].fadeOut >= 0.3 && shots[1].fadeOut <= 1.2);
    // a pause in a PCM voice
    const rate = 16000, pcm = new Int16Array(rate * 3);
    for (let i = 0; i < rate; i++) pcm[i] = 8000 * Math.sin(i / 5);
    for (let i = rate * 2; i < rate * 3; i++) pcm[i] = 8000 * Math.sin(i / 5);
    const p = pausesOf(pcm, rate);
    assert.equal(p.length, 1);
    assert.ok(Math.abs(p[0][0] - 1) < 0.02 && Math.abs(p[0][1] - 2) < 0.02);
});

test('the sound designer: a bed per chapter by mood, an impact on an accent, a whoosh into each chapter', () => {
    assert.deepEqual(moods([{}, {}, {}]), ['mystery', 'tension', 'resolve']);
    assert.deepEqual(moods([{ mood: 'somber' }, { mood: 'nonsense' }]), ['somber', 'resolve']);
    const plan = { total: 60, package: { chapters: [{ t: 0, mood: 'tension' }, { t: 30, mood: 'somber' }] },
        shots: [{ start: 0, end: 20, frames: 500, beat: { style: 'accent', at: 12 } }, { start: 20, end: 40, frames: 1000, beat: { style: 'reflect', at: 30 } }, { start: 40, end: 60, frames: 500 }] };
    const ev = soundEvents(plan, [], 60);
    // a film opens on mystery, not tension (an everyday scene and a question)
    assert.deepEqual(ev.beds.map((b) => [b.from, b.to, b.mood]), [[0, 30, 'mystery'], [30, 60, 'somber']]);
    // no track twice in one film, even when the moods repeat
    const many = soundEvents({ total: 200, package: { chapters: [0, 30, 60, 90, 120, 150].map((t) => ({ t, mood: 'mystery' })) }, shots: [] }, [], 200);
    const titles = many.beds.map((b) => b.track.title);
    assert.equal(new Set(titles).size, titles.length);
    assert.deepEqual(ev.impacts, [12]);
    assert.deepEqual(ev.swells, [50]);
    assert.deepEqual(ev.whooshes, [30]);
    // never two sounds within 15 s: the impact stays, the whoosh 5 s later goes
    const close = soundEvents({ ...plan, package: { chapters: [{ t: 0 }, { t: 17 }] } }, [], 60);
    assert.deepEqual(close.impacts, [12]);
    assert.deepEqual(close.whooshes, []);
    // a Short: one tense bed
    assert.equal(soundEvents({ total: 50, format: 'short', shots: [] }, [], 50).beds[0].mood, 'tension');
});

test('the music comes and goes: in with a chapter, out before the line that matters, never missing for long', () => {
    const total = 760, chapters = [0, 58, 145, 232, 402, 461, 604, 700].map((t) => ({ t, mood: 'mystery' }));
    // the voice breathes every 6 s; two accents, each on a line that starts 6 s earlier
    const gaps = Array.from({ length: 125 }, (_, i) => [i * 6 + 5.5, i * 6 + 6]);
    const shots = [46.5, 495.2].map((t) => ({ start: t - 5, end: t + 3, frames: 200, beat: { style: 'accent', at: 5 } }));
    const ev = soundEvents({ total, package: { chapters }, shots }, [], total), cues = musicCues(ev, gaps, total);
    cues.forEach((c, i) => {
        assert.ok(c.to - c.from >= 8, `${c.from}–${c.to}`);
        assert.ok(c.from >= (cues[i - 1]?.to ?? 0), 'never over each other');
        assert.ok(c.from - (cues[i - 1]?.to ?? 0) <= BARE + 20, `the voice alone ${cues[i - 1]?.to}–${c.from}`);
    });
    assert.equal(cues[0].from, 0);
    assert.equal(cues.at(-1).to, total);
    for (const t of ev.impacts) assert.ok(!cues.some((c) => c.from < t + 0.5 && c.to > t - 4), `silence before ${t}`);
    const share = cues.reduce((a, c) => a + c.to - c.from, 0) / total;
    assert.ok(share > 0.5 && share < 0.75, String(share));
    // a Short keeps its music, open only for its accent
    const s = musicCues(soundEvents({ total: 50, format: 'short', shots: [{ start: 20, end: 30, frames: 250, beat: { style: 'accent', at: 6 } }] }, [], 50), [], 50, { short: true });
    assert.equal(s.length, 2);
    assert.ok(s[0].from === 0 && s[1].to === 50 && s[1].from - s[0].to < 8);
});

test('a teaser: tense music cut dead on its last word, the story begins on the voice alone', () => {
    const total = 700, chapters = [0, 21, 120, 300, 600].map((t) => ({ t, mood: 'mystery' }));
    const gaps = [[17, 19.1], ...Array.from({ length: 112 }, (_, i) => [i * 6 + 25.5, i * 6 + 26])];
    const film = { title: 'x', total, package: { chapters }, shots: [{ start: 14, end: 19, frames: 125, beat: { style: 'accent', at: 3 } }, { start: 19, end: total, frames: 1000 }] };
    const ev = soundEvents(film, [], total), cues = musicCues(ev, gaps, total);
    assert.deepEqual([cues[0].from, cues[0].to, cues[0].mood, cues[0].tease], [0, 17, 'tension', true]);
    assert.ok(cues[1].from >= 25 && cues[1].from <= 34, String(cues[1].from));
    assert.notEqual(cues[1].track.title, cues[0].track.title);
    assert.deepEqual(ev.impacts, [17]);
    // a first pause that comes later ends no teaser; a Short has none
    assert.ok(!soundEvents({ ...film, shots: [{ start: 40, end: 60, frames: 500, beat: { style: 'accent', at: 3 } }] }, [], total).beds[0].tease);
    assert.ok(!soundEvents({ ...film, format: 'short' }, [], total).beds[0].tease);
});

test('films do not open alike: each goes through the library in its own order, always the same one', () => {
    const plan = (title) => ({ title, total: 300, package: { chapters: [0, 60, 120, 180, 240].map((t, i) => ({ t, mood: ['mystery', 'tension', 'mystery', 'somber', 'resolve'][i] })) }, shots: [] });
    const of = (title) => soundEvents(plan(title), [], 300).beds.map((b) => b.track.title);
    assert.deepEqual(of('The jar'), of('The jar'));
    const films = Array.from({ length: 30 }, (_, i) => of(`Film ${i}`));
    assert.ok(new Set(films.map((f) => f[0])).size >= 5, 'the opening theme changes');
    for (const f of films) assert.equal(new Set(f).size, f.length);
    assert.ok(new Set(films.flat()).size >= 20, 'the whole library is used');
});
