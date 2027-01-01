// The film's own diagrams (diagrams.mjs): only what the narrator really says, when it is said; free, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { cueAt, numbersIn, isSaid, timed, sourceTag, proofsAt, placeDiagrams, placeProofs, settled, REST, locate, planVisuals, ICONS } from '../diagrams.mjs';
import { estimate } from './diagrams-preview.mjs';
import { placeBeats, noRepeat } from '../edit.mjs';

const S = ['One quiet sentence to begin with.', 'In a group of ten patients, seven carried the gene.', 'Only one person in eight has it, they say.', 'The last thing is said here, slowly.', 'And then it ends.']
    .map((text, i) => ({ text, start: 20 + i * 5, end: 25 + i * 5, pause: 0, paraStart: i === 0 }));

test('a cue is found at the second its words are said', () => {
    const c = cueAt(S, 'Seven carried');
    assert.equal(c.i, 1);
    assert.ok(c.t > 27 && c.t < 28.6, String(c.t));
    assert.equal(cueAt(S, 'never said'), null);
    assert.equal(cueAt([{ text: 'in the volunteers blood', start: 0, end: 2 }], "the volunteers' blood").i, 0);
    assert.equal(cueAt([{ text: 'It’s late, now.', start: 0, end: 2 }], "it's late").i, 0);
});

test('numbers are read from words as from digits', () => {
    const has = (t, ...n) => { const g = numbersIn(t); for (const x of n) assert.ok([...g].some((v) => Math.abs(v - x) < 1e-6), `${x} in "${t}": ${[...g]}`); };
    has('went up by two thousand percent', 2000);
    has('Ninety-nine point nine nine percent of it', 99.99);
    has('from seven percent to twenty in only ten years', 7, 20, 10);
    has('around thirty-eight million dollars', 38e6);
    has('one person in eight', 1, 8);
    has('eight hundred and fifty milligrams', 850);
    has('In 1990, 2,000 people', 1990, 2000);
    assert.ok(isSaid('$38 M', 'around thirty-eight million dollars') && isSaid('+2000 %', 'by two thousand percent'));
    assert.ok(!isSaid('60 %', 'went up a little'));
});

test('a diagram that shows what is not said, or cannot be drawn, is refused with its reason', () => {
    const share = { kind: 'share', from: 'In a group', to: 'Only one person', groups: [{ of: 10, lit: 7, cue: 'seven carried' }, { of: 8, lit: 1, cue: 'one person in eight' }] };
    const r = timed(share, S);
    assert.equal(r.error, undefined);
    assert.equal(r.spec.t0, 25);
    assert.ok(r.spec.groups[0].t < r.spec.groups[1].t);
    assert.match(timed({ ...share, groups: [{ of: 10, lit: 6, cue: 'seven carried' }] }, S).error, /не се казва/);
    assert.match(timed({ ...share, from: 'other words' }, S).error, /не се казват/);
    assert.match(timed({ kind: 'flow', from: 'In a group', to: 'Only one person', stations: [{ icon: 'liver' }, { icon: 'no_such' }], events: [{ cue: 'seven', at: 0, does: 'tag' }] }, S).error, /няма картинка/);
    assert.match(timed(share, S.map((x, i) => (i === 1 ? { ...x, pause: 2 } : x))).error, /пауза/);
    assert.match(timed({ kind: 'map', from: 'In a group', to: 'Only one person', places: [{ name: 'Nowhere', cue: 'seven' }] }, S).error, /координати/);
});

test('round and round until something carries it out; the few things lit and put out as they are said', () => {
    const S = [{ text: 'The gut sends it back again.', start: 0, end: 4 }, { text: 'Then the fiber catches it and takes it out.', start: 4, end: 9 }, { text: 'No fiber, no exit.', start: 9, end: 12 }];
    const L = { kind: 'loop', from: 'The gut', to: 'takes it out', a: 'liver', b: 'intestine', back: 'back again', with: 'grains', grab: 'catches it' };
    const l = timed(L, S);
    assert.ok(l.spec.back > 0 && l.spec.grab > l.spec.back + 1);
    assert.match(timed({ ...L, grab: 'eats it' }, S).error, /не се казва/);
    const Q = { kind: 'set', from: 'The gut', to: 'no exit', items: [{ icon: 'liver', cue: 'The gut' }, { icon: 'grains', cue: 'the fiber', off: 'No fiber' }] };
    const q = timed(Q, S);
    assert.equal(q.spec.items[0].off, null);
    assert.ok(q.spec.items[1].off > q.spec.items[1].t);
    assert.ok(timed({ ...Q, items: Q.items.slice(1) }, S).error);
});

test('a diagram takes its time from the shots, keeps their footage as a stand-in, and the timeline stays whole', () => {
    const shots = [[0, 6], [6, 12], [12, 19], [19, 24], [24, 31], [31, 36], [36, 45], [45, 60]].map(([start, end], i) => ({ start, end, scene: i, assets: [{ kind: 'video', page: `clip${i}`, score: 8 }, { kind: 'photo', page: `alt${i}`, score: 7 }], label: null }));
    const r = timed({ kind: 'share', from: 'In a group', to: 'Only one person', groups: [{ of: 10, lit: 7, cue: 'seven carried' }] }, S);
    assert.equal(placeDiagrams(shots, [r], S), 1);
    const k = shots.findIndex((x) => x.assets[0].kind === 'diagram');
    // (a second of the shot before was left: it joined the diagram)
    assert.equal(shots[k].start, 24); assert.equal(shots[k].end, 36);
    assert.equal(shots[k].assets[1].page, 'clip4');
    shots.forEach((x, i) => { if (i) assert.ok(Math.abs(x.start - shots[i - 1].end) < 1e-9); });
    noRepeat(shots);
    assert.equal(shots[k].assets[0].kind, 'diagram');
    assert.equal(placeDiagrams([{ start: 0, end: 60, assets: [{ kind: 'video', page: 'a' }] }], [{ ...r, start: 5, end: 12 }], S), 0, 'never in the opening');
    // a pause at its end freezes the drawing itself
    const S2 = S.map((x, i) => ({ ...x, ...(i === 2 ? { pause: 1.8, pauseStyle: 'accent' } : {}) }));
    placeBeats(shots, S2);
    assert.ok(shots.find((x) => x.assets[0].kind === 'diagram').beat);
});

test('a diagram is not cut off in its last movement: it goes on under the next sentence, never into a pause', () => {
    const say = ['A first long sentence stands here.', 'Half of the apple is gone in sixty-five minutes.', 'But the smoothie took forty-one.', 'So it is juice with a better reputation.', 'And then something else is said.', 'And the end.'];
    const mk = (pause) => say.map((text, i) => ({ text, start: 20 + i * 5, end: 25 + i * 5, pause: pause === i ? 1.5 : 0 }));
    const own = { kind: 'scale', from: 'Half of the apple', to: 'forty-one', items: [{ value: 65, show: '65', cue: 'sixty-five' }, { value: 41, show: '41', cue: 'forty-one' }] };
    const shots = () => [[0, 25], [25, 30], [30, 35], [35, 40], [40, 60]].map(([start, end], i) => ({ start, end, assets: [{ kind: 'photo', page: `p${i}` }] }));
    const put = (p) => { const l = mk(p), r = timed(own, l), sh = shots(); assert.equal(r.error, undefined); assert.equal(placeDiagrams(sh, [r], l), 1); return [sh, sh.find((x) => x.assets[0].kind === 'diagram')]; };
    const [sh, k] = put(-1), g = k.assets[0].diagram;
    assert.ok(k.end > 35.5 && k.end < 40, String(k.end));
    assert.ok(k.end + 1e-6 >= g.t0 + settled(g) + REST && Math.abs(g.d - (k.end - g.t0)) < 0.02);
    sh.forEach((x, i) => { if (i) assert.ok(Math.abs(x.start - sh[i - 1].end) < 1e-9); });
    assert.equal(put(2)[1].end, 35);        // its own sentence ends in a pause: the drawing finishes in the pause
    assert.equal(put(3)[1].end, 35);        // the next one does: its picture is left whole
});

test('a repeated picture beside a diagram never stretches the diagram', () => {
    const D = { kind: 'diagram', page: 'diagram:0' }, v = (page) => ({ kind: 'video', page });
    const shots = [{ start: 0, end: 5, assets: [v('a')] }, { start: 5, end: 15, assets: [D, v('a')] }, { start: 15, end: 20, assets: [v('a')] }, { start: 20, end: 26, assets: [v('b')] }];
    noRepeat(shots);
    const d = shots.find((x) => x.assets[0].kind === 'diagram');
    assert.deepEqual([d.start, d.end, d.assets.length], [5, 15, 2]);
    shots.forEach((x, i) => { if (i) assert.equal(x.start, shots[i - 1].end); });
});

test('the source in the corner: its short name, while its fact is said, never two at once', () => {
    assert.equal(sourceTag('Dietary pesticides (99.99% all natural) — Ames et al. (1990), PNAS'), 'Ames et al., PNAS, 1990');
    assert.equal(sourceTag('A woman hospitalized with liver damage (2025), NBC News'), 'NBC News, 2025');
    assert.equal(sourceTag('Scientific opinion on green tea — EFSA (2018)'), 'EFSA, 2018');
    assert.equal(sourceTag('Liver — Wikipedia'), null);
    const src = [{ title: 'X — Ames et al. (1990), PNAS' }, { title: 'Y (2025), NBC News' }];
    const p = proofsAt([{ cue: 'seven carried', source: 1 }, { cue: 'one person in eight', source: 2 }, { cue: 'not said', source: 1 }], src, S);
    assert.equal(p.length, 1);
    const shots = [{ start: 0, end: 60, assets: [] }];
    assert.equal(placeProofs(shots, p), 1);
    assert.equal(shots[0].proof.text, 'Ames et al., PNAS, 1990');
});

test('map places get their coordinates from Wikipedia, never from the model; no answer leaves the map out', async () => {
    const d = [{ kind: 'map', places: [{ name: 'Qidong', wiki: 'Qidong, Jiangsu' }] }];
    await locate(d, { fetcher: async () => ({ json: async () => ({ query: { redirects: [{ from: 'Qidong, Jiangsu', to: 'Qidong' }], pages: { 1: { title: 'Qidong', coordinates: [{ lat: 31.8, lon: 121.7 }] } } } }) }) });
    assert.equal(d[0].places[0].lat, 31.8);
    const e = [{ kind: 'map', places: [{ name: 'A', wiki: 'A' }] }];
    await locate(e, { fetcher: async () => { throw new Error('down'); } });
    assert.equal(e[0].places[0].lat, undefined);
});

test('every drawing the page can make is offered to the planner: none is left that only a hand-written script may use', async () => {
    const { PLAN_SYSTEM } = await import('../diagrams.mjs');
    const page = readFileSync(new URL('../diagram/page.js', import.meta.url), 'utf8');
    const drawn = [...page.matchAll(/^KIND\.(\w+) = /gm)].map((m) => m[1]), offered = new Set([...PLAN_SYSTEM.matchAll(/"kind":"(\w+)"/g)].map((m) => m[1]));
    assert.deepEqual(drawn.filter((k) => !offered.has(k)), []);
    assert.deepEqual([...offered].filter((k) => !drawn.includes(k)), []);
    // the examples are real JSON with icons that exist
    for (const m of PLAN_SYSTEM.matchAll(/\{"kind":.*?\}(?= |\.|,)(?=[^\]}]*(?:\n| \())/g)) { let j; try { j = JSON.parse(m[0]); } catch { continue; } for (const k of ['a', 'b', 'caller', 'called', 'into', 'by', 'unit', 'unitB', 'organ']) if (j[k] && j[k] !== 'molecule') assert.ok(ICONS.has(j[k]), `${j.kind}: ${j[k]}`); }
});

test('the planner may not keep a number nobody says; an expectation is a value the viewer already has; a gauge keeps its order', async () => {
    const list = estimate('The juice leaves in forty minutes. The smoothie should take as long as the apple, one would think. The apple takes sixty.');
    const own = { kind: 'scale', from: 'The juice leaves', to: 'takes sixty', items: [{ value: 41, show: '41', cue: 'in forty minutes', measured: true }, { value: 60, show: '60', cue: 'takes sixty' }] };
    const r = await planVisuals({ sentences: list, title: 't', ask: async () => ({ json: { diagrams: [own] } }), log: () => {} });
    assert.match(timed(r.diagrams[0], list).error, /не се казва/);
    const g = (value) => timed({ kind: 'scale', from: 'The juice leaves', to: 'takes sixty', items: [{ value: 40, show: '40', cue: 'in forty minutes' }, { value: 60, show: '60', cue: 'takes sixty', guess: { value, cue: 'as long as' } }] }, list);
    assert.equal(g(40).error, undefined);
    assert.match(g(25).error, /очакването/);
    const t = estimate('The tank is full, but the needle says empty. So the car stands still, and you add more at every station.');
    const k = { kind: 'gauge', from: 'The tank', to: 'every station', a: 'car', b: 'liver', unit: 'clock', at: { full: 'is full', empty: 'says empty', still: 'stands still', add: 'add more' } };
    assert.equal(timed(k, t).error, undefined);
    assert.equal(timed(k, t).spec.unit, 'clock');
    assert.match(timed({ ...k, at: { ...k.at, still: 'add more', add: 'stands still' } }, t).error, /по ред/);
});

test('the planner that fails leaves a film without diagrams, not without a film', async () => {
    const r = await planVisuals({ sentences: S, title: 't', ask: async () => { throw new Error('no'); }, log: () => {} });
    assert.deepEqual(r, { diagrams: [], proofs: [] });
});

test('every approved script\'s own diagrams hold: each word said, each number said, each source clear', () => {
    const dir = new URL('../../../video/scripts/', import.meta.url), read = (f) => readFileSync(new URL(f, dir), 'utf8');
    for (const f of readdirSync(dir).filter((x) => /\.json$/.test(x) && !/\.(sources|visuals)\.json$/.test(x))) {
        const j = JSON.parse(read(f));
        if (!j.visuals) continue;
        const V = JSON.parse(read(j.visuals)), list = estimate(read(j.text_en)), sources = JSON.parse(read(j.sources));
        for (const d of V.diagrams) {
            for (const p of d.places || []) if (p.wiki) { p.lat = 1; p.lon = 1; }
            assert.equal(timed(d, list).error, undefined, `${f}: ${d.kind} "${d.from}"`);
        }
        for (const p of V.proofs) { assert.ok(cueAt(list, p.cue), `${f}: "${p.cue}"`); assert.ok(sourceTag(sources[p.source - 1].title), String(p.source)); }
    }
    assert.ok(ICONS.has('liver'));
});

test('the gauge (the needle says one thing, the store holds another) is over only after its last movement', () => {
    const film = JSON.parse(readFileSync(new URL('../../../video/films/detox-tri-koloni/plan.json', import.meta.url), 'utf8'));
    const g = film.shots.map((s) => s.assets?.[0]?.diagram).find((d) => d?.kind === 'gauge');
    assert.ok(g && settled(g) > g.t.jam + 1 && settled(g) + 0.5 <= g.d, `${settled(g)} ${g.d}`);
});

test('a thing that is two halves: one alone does nothing, the other fills the organ, then the whole opens; the steps in order', () => {
    const list = estimate('White powder alone did nothing to them at all, day after day.\n\nThe yellow powder filled the liver with fat.\n\nTogether they make the sugar on your table, and half of it is the yellow one.');
    const d = { kind: 'split', from: 'White powder', to: 'yellow one', into: 'liver', calm: 'White powder', harm: 'The yellow powder', at: 'Together' };
    const r = timed(d, list);
    assert.equal(r.error, undefined);
    assert.ok(settled(r.spec) <= r.spec.d, `${settled(r.spec)} ${r.spec.d}`);
    assert.ok(timed({ ...d, harm: 'White powder', calm: 'The yellow powder' }, list).error);
    assert.ok(timed({ ...d, into: 'no such icon' }, list).error);
});

test('one calls and the other hears no more: the steps in their order, and the film holds the drawing to its end', () => {
    const list = estimate("The boss tells the worker to stop now, there is enough on the table.\n\nBut the worker is full and tired, he hears nothing, and keeps pouring.\n\nSo the boss shouts louder and louder, until one day he cannot.");
    const d = { kind: 'deaf', from: 'The boss tells', to: 'he cannot', caller: 'pancreas', called: 'liver', at: { call: 'tells the worker', stop: 'stop now', full: 'the worker is full', pour: 'keeps pouring', louder: 'shouts louder', spent: 'he cannot' } };
    assert.equal(timed(d, list).error, undefined);
    assert.ok(timed({ ...d, at: { ...d.at, pour: 'The boss tells' } }, list).error);
    assert.ok(timed({ ...d, caller: 'no such icon' }, list).error);
    const film = JSON.parse(readFileSync(new URL('../../../video/films/detox-tri-koloni/plan.json', import.meta.url), 'utf8'));
    const g = film.shots.map((s) => s.assets?.[0]?.diagram).find((x) => x?.kind === 'deaf');
    assert.ok(g && settled(g) + 0.5 <= g.d, `${settled(g)} ${g?.d}`);
});

test('the same amount put away in two bodies; a bar measured in the source, and what one expects of it first', () => {
    const list = estimate("Sugar is two things in one. Half of it is glucose, and it is in the juice.\n\nGlucose feeds everybody and what is left over goes under the skin. Fructose goes straight to the liver, and then it piles up around the organs.");
    const d = { kind: 'bodies', from: 'Sugar is two', to: 'around the organs', whole: 'cube', also: [{ icon: 'fruits', cue: 'in the juice' }], at: { whole: 'two things', feed: 'feeds everybody', skin: 'goes under the skin', liver: 'straight to the liver', organs: 'around the organs' } };
    assert.equal(timed(d, list).error, undefined);
    assert.ok(timed({ ...d, at: { ...d.at, skin: 'around the organs' } }, list).error);
    assert.equal(timed({ kind: 'bodies', from: 'Glucose feeds', to: 'around the organs', at: { skin: 'goes under the skin', organs: 'around the organs' } }, list).error, undefined);
    const two = estimate('The juice leaves in forty percent less time. The smoothie should behave like the apple, one would think so. It is out almost as fast as the juice.');
    const bar = { kind: 'scale', from: 'The juice leaves', to: 'as the juice', items: [{ value: 65, icon: 'fruits', cue: 'The juice leaves', measured: true }, { value: 41, icon: 'drop', cue: 'almost as fast', measured: true, guess: { value: 65, cue: 'behave like the apple' } }] };
    const r = timed(bar, two);
    assert.equal(r.error, undefined);
    assert.ok(r.spec.items[1].guess.t < r.spec.items[1].t && !('measured' in r.spec.items[1]));
    assert.ok(timed({ ...bar, items: bar.items.map(({ measured, ...q }) => q) }, two).error, 'an unsaid number without the mark is refused');
});

test('one among ten who look the same; then what began inside goes on outside', () => {
    const list = estimate('From the outside you may see nothing at all. About one slim person in ten has a fatty liver.\n\nInsulin makes the body store fat and hold on to it. Something inside broke first, and that weight can be harder to lose.');
    const crowd = { kind: 'crowd', from: 'From the outside', to: 'a fatty liver', n: 10, organ: 'liver', at: { one: 'one slim person', inside: 'a fatty liver' } };
    const a = timed(crowd, list);
    assert.equal(a.error, undefined);
    assert.ok(a.spec.n === 10 && settled(a.spec) > a.spec.t.inside);
    assert.ok(timed({ ...crowd, n: 12 }, list).error, 'the number of people is the one said');
    const spread = { kind: 'spread', from: 'Insulin makes', to: 'harder to lose', by: 'pancreas', at: { store: 'store fat', hold: 'hold on', broke: 'inside broke', hard: 'harder to lose' } };
    assert.equal(timed(spread, list).error, undefined);
    assert.ok(timed({ ...spread, at: { ...spread.at, store: 'harder to lose' } }, list).error);
});
