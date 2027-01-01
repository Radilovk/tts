// Reach on YouTube: every language's texts (locales.mjs), the Shorts' texts and subtitles (shorts.mjs),
// and Shorts recognised among the uploads by their length (youtube.mjs). No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { localize, describe, hashtags, LOCALES, label } from '../locales.mjs';
import { window, chunks, wrap } from '../shorts.mjs';
import { matchShorts, retentionAt, soundRetention, withLine } from '../../youtube.mjs';

test('the languages YouTube dubs English into are all there, with their Studio codes', () => {
    for (const c of ['de', 'es-US', 'fr', 'it', 'pt', 'nl', 'pl', 'ru', 'uk', 'id', 'ja', 'ko', 'hi', 'ar', 'iw', 'bn', 'pa', 'ta', 'te', 'ml']) assert.ok(LOCALES.includes(c), c);
    for (const c of LOCALES) for (const k of ['chapters', 'sources', 'ai', 'credits', 'film', 'tags']) assert.ok(label(c)[k], `${c}.${k}`);
});

test('localize: every code answered, chapters and shorts kept in number and order', async () => {
    const generate = async ({ system }) => {
        const codes = [...system.matchAll(/(\b[a-z]{2}(?:-[A-Z]{2})?) = /g)].map((m) => m[1]);
        return { text: JSON.stringify(Object.fromEntries(codes.map((c) => [c, { title: `T-${c}`, hook: `H-${c}`, chapters: ['a'], shorts: [{ title: `S-${c}`, line: 'L' }] }]))) };
    };
    const out = await localize({ title: 'Title', hook: 'Hook', chapters: ['one', 'two'], shorts: [{ title: 's1', line: 'l1' }, { title: 's2', line: 'l2' }] }, { generate, parseJson: JSON.parse, codes: ['de', 'es-US', 'iw'], per: 2 });
    assert.deepEqual(Object.keys(out).sort(), ['de', 'es-US', 'iw']);
    assert.deepEqual(out.de.chapters, ['a', 'two']);           // a missing chapter keeps the original
    assert.equal(out.iw.shorts.length, 2);
    assert.equal(out.iw.shorts[1].title, 's2');
});

test('describe: chapters with their times, sources, the AI note; under 4900 characters', () => {
    const d = describe('de', { title: 'Titel', hook: 'Haken', chapters: ['A', 'B', 'C'], times: ['0:00', '1:00', '2:00'], sources: Array.from({ length: 300 }, (_, i) => `• Studie ${i} https://doi.org/10.1/${i}`).join('\n') });
    assert.match(d, /^Titel\n\nHaken\n\nKapitel:\n0:00 A\n1:00 B\n2:00 C\n\nWissenschaftliche Quellen:\n• Studie 0/);
    assert.ok(d.length <= 4900);
    assert.ok(d.includes(label('de').ai));
});

test('Shorts: subtitles moved to start at 0, long ones in pieces, the hook wrapped', () => {
    const subs = [{ a: 9, z: 12, text: 'before' }, { a: 10, z: 16, text: 'one two three four five six seven eight nine ten' }, { a: 16, z: 18, text: 'end' }];
    const w = window(subs, 10, 18, true);
    assert.match(w, /^1\n00:00:00,000 --> /);
    assert.equal(w.split('\n\n').length, 4);                     // the tail of "before", 10 words → 7 + 3, "end"
    assert.equal(chunks(subs[1]).length, 2);
    assert.ok(wrap('a very long hook line that must wrap somewhere', 20).includes('\n'));
});

test('Shorts are found among the uploads by their length, the film never taken', () => {
    const uploads = [{ id: 'F', seconds: 805 }, { id: 'A', seconds: 55 }, { id: 'B', seconds: 57 }, { id: 'C', seconds: 58 }, { id: 'X', seconds: 30 }];
    const m = matchShorts([{ dir: 's1', duration: 56.28 }, { dir: 's2', duration: 54.92 }, { dir: 's3', duration: 57.4 }, { dir: 's4', duration: 120 }], uploads, 'F');
    assert.deepEqual(m, [{ folder: 's1', id: 'B' }, { folder: 's2', id: 'A' }, { folder: 's3', id: 'C' }]);
});

test('the share still watching is read at the nearest point of the curve', () => {
    const rows = [[0.01, 1.0], [0.05, 0.62], [0.1, 0.5], [0.5, 0.3], [1, 0.1]];
    assert.equal(retentionAt(rows, 0.04), 0.62);
    assert.equal(retentionAt(rows, 0.12), 0.5);
    assert.equal(retentionAt(rows, 0.95), 0.1);
    assert.equal(retentionAt([], 0.5), null);
});

test('the schedule: the film next Monday 22:00 Sofia, its Shorts on Wednesday, Friday and Sunday 19:00', async () => {
    const { uploadSchedule } = await import('../package.mjs');
    const s = uploadSchedule(new Date('2026-12-10T12:00:00Z'));
    assert.deepEqual(s.map((x) => x.at), ['2026-12-14T20:00:00Z', '2026-12-15T17:00:00Z', '2026-12-16T17:00:00Z', '2026-12-18T17:00:00Z']);
    // a Monday already past 22:00 goes to the next week; summer time moves the UTC hour
    assert.equal(uploadSchedule(new Date('2026-12-14T21:00:00Z'))[0].at, '2026-12-21T20:00:00Z');
    assert.equal(uploadSchedule(new Date('2027-03-27T10:00:00Z'))[0].at, '2027-03-29T19:00:00Z');
});

test('search phrases, the end screen under the last words, and what is left for the owner\'s hand', async () => {
    const { cleanTags, endScreen, byHand } = await import('../package.mjs');
    assert.deepEqual(cleanTags(['detox', '#Detox', 'does detox work', 'x', 'a, b']), ['detox', 'does detox work', 'a b']);
    assert.ok(cleanTags(Array.from({ length: 60 }, (_, i) => `a long phrase ${i}`)).join(',').length <= 330);
    assert.deepEqual(cleanTags(undefined), []);
    // (the finished detox film: the vote for the next one starts at 12:37)
    const S = [{ start: 745 }, { start: 751.4 }, { start: 757.2, text: 'Next time: A, or B?' }, { start: 764.9 }];
    assert.deepEqual(endScreen(S, 768.3), { from: 757.2, to: 768.3 });
    assert.deepEqual(endScreen(S.map(({ start }) => ({ start })), 768.3), { from: 751.4, to: 768.3 });
    assert.deepEqual(endScreen([{ start: 3 }], 60), { from: 48, to: 60 });
    assert.match(byHand({ from: 757, to: 771 }), /12:37–12:51[\s\S]*Свързано видео[\s\S]*Тест А\/Б/);
});

test('titles keep the same rule on every road: the writer, the Short, the translation, the other languages', async () => {
    const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
    assert.match(read('translate.mjs'), /stays an accusation/);
    assert.match(read('locales.mjs'), /stays an accusation/);
    assert.match(read('short-script.mjs'), /до 40 знака[^"]*обвинението/);
    assert.match(read('../../js/writer.js'), /"title": "до 50 знака[^"]*обвинението/);
});

test('the thumbnail shows the critic\'s best shot, never a card or the very start or end', async () => {
    const { bestShot } = await import('../thumbnail.mjs');
    const a = (kind, score, exact) => [{ kind, score, exact }];
    const plan = { total: 100, shots: [
        { start: 0, end: 4, critic: 10, assets: a('video', 9) },          // the opening: not on the thumbnail
        { start: 10, end: 15, critic: 7, assets: a('photo', 7) },
        { start: 20, end: 25, critic: 9, assets: a('card', 9) },          // a dark card: never
        { start: 40, end: 45, critic: 8, assets: a('video', 8) },
        { start: 50, end: 55, critic: 8, assets: a('photo', 8, true) },   // the exact thing wins the tie
        { start: 97, end: 100, critic: 10, assets: a('video', 9) },       // the end: not on the thumbnail
    ] };
    assert.equal(bestShot(plan).start, 50);
    assert.equal(bestShot({ total: 10, shots: [] }), null);
});

test('the thumbnail shows the film\'s subject by the picture\'s own page, not the scene\'s wish', async () => {
    const { bestShot, subjectWords } = await import('../thumbnail.mjs');
    const shot = (start, critic, page, visual = '') => ({ start, end: start + 5, critic, visual, assets: [{ kind: 'photo', score: critic, page }] });
    const plan = { total: 100, title: 'The Truth About IQOS', package: { titles: [{ main: 'How Heated Tobacco Shuts Down Arteries' }, { main: 'Why Heated Tobacco Is Still Toxic' }] }, shots: [
        shot(10, 9, 'https://pixabay.com/photos/cigarette-smoke-embers-ash-666935/'),                   // the best score, but another product
        shot(20, 9, 'https://www.pexels.com/photo/vape-pens-123/', 'A tobacco heating pen on a table'), // only the wish names it
        shot(30, 7, 'https://commons.wikimedia.org/wiki/File:IQOS_heated_tobacco_devices.jpg'),
        shot(40, 8, 'https://commons.wikimedia.org/wiki/File:Girl_smoking_tobacco_device_IQOS.jpg'),   // the subject, in use
    ] };
    assert.deepEqual(subjectWords(plan), ['iqos', 'heate', 'tobac']);
    assert.equal(bestShot(plan).start, 40);
    // the package's subject wins over the words of the titles
    assert.deepEqual(subjectWords({ ...plan, package: { ...plan.package, subject: ['calorie counting'] } }), ['calor', 'count']);
    // no shot of the subject at 6 or more: the best shot of all stands in
    plan.shots[2].critic = plan.shots[3].critic = 5;
    assert.equal(bestShot(plan).start, 10);
});

test('the audience with music and with the voice alone', () => {
    // a 600 s film that loses 2 points a minute, and 6 while the voice is alone (300–400 s)
    const left = (t) => 0.7 - (0.02 * t + 0.04 * Math.min(100, Math.max(0, t - 300))) / 60;
    const rows = Array.from({ length: 100 }, (_, i) => [(i + 1) / 100, left((i + 1) * 6)]);
    const r = soundRetention(rows, 600, { music: [[0, 300], [400, 600]] });
    assert.ok(Math.abs(r.withMusic.perMin - 0.02) < 0.002, String(r.withMusic.perMin));
    assert.ok(Math.abs(r.voiceAlone.perMin - 0.06) < 0.002, String(r.voiceAlone.perMin));
    assert.deepEqual([r.stops.map((x) => x.t), r.returns.map((x) => x.t)], [[300], [400]]);
    assert.ok(r.stops[0].perMin > 2 * r.returns[0].perMin);
    assert.equal(soundRetention([], 600, { music: [[0, 9]] }), null);
});

test('a line added to a live description: before the hashtags, once, the rest as it was', () => {
    const t = 'Title #Shorts\n\nThe film: https://youtu.be/x\n\n#History #Shorts', line = 'Music: K';
    const n = withLine(t, line);
    assert.equal(n, 'Title #Shorts\n\nThe film: https://youtu.be/x\n\nMusic: K\n\n#History #Shorts');
    assert.equal(withLine(n, line), n);
    assert.equal(withLine('Only text', line), 'Only text\n\nMusic: K');
});

test('hashtags: the subject first, then documentary; nothing but real hashtags, none twice', () => {
    assert.equal(hashtags('en', '#Detox #Health'), '#Detox #Health #Documentary');
    assert.equal(hashtags('de', 'Detox, #Gesundheit #Doku'), '#Gesundheit #Doku');
    assert.equal(hashtags('en', '', '#Shorts'), '#Shorts');
    assert.match(describe('fr', { title: 'T', hook: 'H', hashtags: '#Détox #Santé' }), /\n\n#Détox #Santé #documentaire\n$/);
});
