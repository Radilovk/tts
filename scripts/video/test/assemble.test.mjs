// The assembly (assemble.mjs): one place for every rule of the picture, tried on small made-up films.
import test from 'node:test';
import assert from 'node:assert/strict';
import { assemble, borrowable, OK } from '../assemble.mjs';

const c = (id, score, extra = {}) => ({ id, kind: 'video', score, thumb: id, duration: 30, ...extra });
const scene = (start, end, cands, extra = {}) => ({ start, end, starts: [], cands, subject: null, ...extra });

test('each scene gets its best fitting picture, none twice', () => {
    const shared = c('x', 9);
    const { shots } = assemble([scene(0, 6, [shared, c('a', 7)]), scene(6, 12, [shared, c('b', 6)])]);
    const ids = shots.map((s) => s.asset.id);
    assert.equal(new Set(ids).size, ids.length);
    assert.ok(ids.includes('x'));
});

test('a key moment gets the strong picture before an easy scene spends it', () => {
    const strong = c('s', 9);
    const { shots } = assemble([scene(0, 6, [strong, c('a', 8)]), scene(6, 12, [strong, c('b', 5)], { key: true })]);
    assert.equal(shots.find((s) => s.scene === 1).asset.id, 's');
    assert.equal(shots.find((s) => s.scene === 0).asset.id, 'a');
});

test('nothing below the bar reaches the screen; its time goes to a neighbour', () => {
    const { shots } = assemble([scene(0, 6, [c('a', 8)]), scene(6, 10, [c('bad', 3)]), scene(10, 16, [c('b', 8)])]);
    assert.ok(shots.every((s) => s.asset.score >= OK - 1));
    assert.equal(shots[0].start, 0);
    assert.equal(shots[shots.length - 1].end, 16);
    for (let i = 1; i < shots.length; i++) assert.equal(shots[i].start, shots[i - 1].end);
});

test('a weak (5) picture only when nothing better fits, marked weak; 4 never', () => {
    const r1 = assemble([scene(0, 6, [c('a', 8)]), scene(6, 12, [c('w', 5)], { key: true })]);
    assert.ok(r1.shots.some((s) => s.asset.id === 'w' && s.weak));
    const r2 = assemble([scene(0, 6, [c('a', 8)]), scene(6, 12, [c('w', 4)])]);
    assert.ok(!r2.shots.some((s) => s.asset.id === 'w'));
});

test('the named thing is shown as itself; a person is not shown twice within 30 s', () => {
    const p1 = c('p1', 7, { kind: 'photo', exact: true, person: 'carnegie' });
    const p2 = c('p2', 7, { kind: 'photo', exact: true, person: 'carnegie' });
    const sub = { name: 'Andrew Carnegie', type: 'person' };
    const { shots } = assemble([
        scene(30, 36, [p1, p2, c('steel', 7)], { subject: sub }),
        scene(36, 42, [p1, p2, c('letters', 7)], { subject: sub }),
    ]);
    const ids = shots.map((s) => s.asset.id);
    assert.equal(ids.filter((x) => x.startsWith('p')).length, 1);
    assert.ok(ids.includes('steel') || ids.includes('letters'));
});

test('a long photo shares its scene with a second picture; no shot past the limits', () => {
    const { shots } = assemble([scene(0, 14, [c('ph', 9, { kind: 'photo' }), c('ph2', 7, { kind: 'photo' }), c('cl', 6)])]);
    assert.ok(shots.length >= 2);
    for (const s of shots) assert.ok(s.end - s.start <= (s.asset.kind === 'photo' ? 7 * 1.15 : 10 * 1.15) + 0.01, `${s.asset.id} ${s.end - s.start}`);
});

test('two alike pictures are not put side by side, nor a copy of one shown', () => {
    const sim = (a, b) => (a.id[0] === b.id[0] ? 0.95 : 0.3);
    const { shots } = assemble([scene(0, 6, [c('g1', 8)]), scene(6, 12, [c('g2', 8), c('h', 7)])], { sim });
    assert.deepEqual(shots.map((s) => s.asset.id), ['g1', 'h']);
});

test('stand-ins are fitting, unused, and never shown elsewhere', () => {
    const { shots } = assemble([scene(0, 6, [c('a', 9), c('a2', 7), c('a3', 4)]), scene(6, 12, [c('b', 9), c('a2', 7)])]);
    const shown = new Set(shots.map((s) => s.asset.id));
    const alts = shots.flatMap((s) => s.alts.map((x) => x.id));
    assert.ok(alts.every((id) => !shown.has(id)));
    assert.equal(new Set(alts).size, alts.length);
    assert.ok(!alts.includes('a3'));
});

test('an empty scene borrows a neighbour scene\'s unused fitting picture, not for a person', () => {
    const r = assemble([scene(30, 36, [c('a', 8), c('a2', 7)]), scene(36, 42, [c('bad', 2)]), scene(42, 48, [c('b', 8)])]);
    assert.ok(r.shots.some((s) => s.scene === 1 && s.asset.id === 'a2' && s.borrowed));
    const p = assemble([scene(30, 36, [c('a', 8), c('a2', 7)]), scene(36, 42, [c('bad', 2)], { subject: { name: 'X', type: 'person' } }), scene(42, 48, [c('b', 8)])]);
    assert.ok(!p.shots.some((s) => s.scene === 1));
});

test('no third still in a row when a clip fits', () => {
    const ph = (id) => c(id, 8, { kind: 'photo' });
    const { shots } = assemble([scene(0, 5, [ph('p1')]), scene(5, 10, [ph('p2')]), scene(10, 15, [ph('p3'), c('v', 7)])]);
    assert.equal(shots[2].asset.id, 'v');
});

test('a shot the merging stretched is cut and its second part takes another picture', () => {
    const ph = (id, sc) => c(id, sc, { kind: 'photo' });
    // a 20 s scene with weak spare photos, then a scene nothing fits (its time comes back to it)
    const { shots } = assemble([scene(0, 6, [ph('a', 8)], { key: true }), scene(6, 26, [ph('b', 8), ph('b2', 5), ph('b3', 5), ph('b4', 5)]), scene(26, 30, [c('bad', 1)])]);
    for (const s of shots) assert.ok(s.end - s.start <= 7 * 1.15 + 0.01, `${s.asset.id} ${(s.end - s.start).toFixed(1)}`);
    assert.equal(shots[shots.length - 1].end, 30);
});

test('one shoot (a stock author) is not shown twice close together', () => {
    const v = (id, sc, author) => c(id, sc, { source: 'Pixabay', author });
    const { shots } = assemble([scene(0, 6, [v('s1', 9, 'Sang')]), scene(6, 12, [v('s2', 9, 'Sang'), v('o', 7, 'Other')]), scene(12, 18, [v('s3', 8, 'Sang'), v('o2', 6, 'Kim')])]);
    const ids = shots.map((s) => s.asset.id);
    assert.ok(ids.includes('s1') && !ids.includes('s2') && !ids.includes('s3'), ids.join());
});

test('no third portrait of one person within 30 s', () => {
    const p = (id) => c(id, 9, { kind: 'photo', exact: true, person: 'carnegie' });
    const sub = { name: 'Andrew Carnegie', type: 'person' };
    const { shots } = assemble([scene(0, 7, [p('p1'), p('p2'), p('p3')], { subject: sub }), scene(7, 14, [p('p1'), p('p2'), p('p3')], { subject: sub }), scene(14, 21, [p('p1'), p('p2'), p('p3'), c('x', 6)], { subject: sub })]);
    assert.ok(shots.filter((s) => s.asset.person).length <= 2);
});

test('the owner\'s own picture is shown once, where it fits best, even over a stronger stock one', () => {
    const m = (sc) => c('mine-1', sc, { mine: true });
    const { shots } = assemble([scene(0, 6, [c('a', 9), m(6)]), scene(6, 12, [c('b', 9), m(8)]), scene(12, 18, [c('d', 9)])]);
    const mine = shots.filter((s) => s.asset.id === 'mine-1');
    assert.equal(mine.length, 1);
    assert.equal(mine[0].scene, 1);
});

test('an own picture that fits nowhere (below 5) is left out and reported', () => {
    const r = assemble([scene(0, 6, [c('a', 9), c('mine-1', 3, { mine: true })])]);
    assert.ok(!r.shots.some((s) => s.asset.id === 'mine-1'));
    assert.deepEqual(r.log.mineLeft, ['mine-1']);
});

test('the picture never tells the answer before the voice: nothing borrowed from a reveal ahead', () => {
    const c = (id, score) => ({ id, kind: 'video', score, thumb: id, duration: 20 });
    const film = (reveal) => assemble([
        { start: 0, end: 6, cands: [c('scale', 8)], starts: [] },
        { start: 6, end: 12, cands: [], starts: [] },                                  // the question: nothing fits
        { start: 12, end: 18, reveal, cands: [c('water', 9), c('water2', 9)], starts: [] },   // the answer
    ]).shots;
    assert.ok(film(false).some((x) => x.asset.id.startsWith('water') && x.start < 12));
    assert.ok(film(true).every((x) => !x.asset.id.startsWith('water') || x.start >= 12));
});

test('the first 15 s: short shots, clips first; the rest of the film as before', () => {
    const cands = (n, k) => Array.from({ length: n }, (_, i) => c(`${k}${i}`, 7));
    const { shots } = assemble([scene(0, 13, [c('photo', 8.5, { kind: 'photo' }), ...cands(5, 'a')]), scene(13, 40, cands(9, 'b'))]);
    const open = shots.filter((s) => s.start < 12);
    assert.ok(open.length >= 3 && open.every((s) => s.end - s.start <= 5.3), JSON.stringify(open.map((s) => [s.start, s.end])));
    assert.equal(open[0].asset.kind, 'video');
    assert.ok(shots.filter((s) => s.start > 15).some((s) => s.end - s.start > 6));
    for (let i = 1; i < shots.length; i++) assert.equal(shots[i].start, shots[i - 1].end);
});

test('a neighbour\'s picture judged for this line and found wrong is not borrowed after all', () => {
    const r = assemble([scene(30, 36, [c('a', 8), c('caterpillar', 8)]), scene(36, 42, [c('caterpillar', 2)]), scene(42, 48, [c('b', 8)])]);
    assert.ok(!r.shots.some((s) => s.asset.id === 'caterpillar' && s.start >= 35.9 && s.start < 42), JSON.stringify(r.shots.map((s) => [s.asset.id, s.start])));
});

test('what a scene may try from its neighbours: fitting there, new here, nothing from a reveal ahead', () => {
    const film = [scene(0, 6, [c('a', 8), c('weak', 4)]), scene(6, 12, [c('own', 3)]), scene(12, 18, [c('b', 9)], { reveal: true })];
    assert.deepEqual(borrowable(film, 1).map((x) => x.id), ['a']);
    film[2].reveal = false;
    assert.deepEqual(borrowable(film, 1).map((x) => x.id), ['b', 'a']);
});

test('two photographs of one museum series do not stand side by side', () => {
    const skin = (id) => c(id, 9, { kind: 'photo', source: 'Wellcome Collection', author: 'One Lab — skin' });
    const r = assemble([scene(30, 36, [skin('s1'), c('x', 6)]), scene(36, 42, [skin('s2'), c('y', 6)])]);
    assert.equal(r.shots.filter((s) => s.asset.id.startsWith('s')).length, 1);
});
