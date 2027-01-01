// THE FILM'S OWN PICTURES for what no camera ever saw: how the liver marks a molecule, one in eight, a place on the map.
// Stock libraries have no footage of a mechanism; until now the film showed "a scientist at a microscope" there. And
// YouTube does not pay for "templated" videos of other people's clips: a drawing made for this very sentence is ours.
// (the owner's research of 29.12.2026; README "Схеми и доказателства на екрана")
//
//   · plan   — one model request reads the script and fills a few of the kinds (diagram/page.js), each step tied to the
//              narrator's exact words; an approved script may bring its own list instead (--visuals), free;
//   · check  — code, no model: the words are really said, the icons exist, every number shown is said, map places come from
//              Wikipedia's coordinates; what does not hold is left out and the film shows footage there as before;
//   · place  — over the assembled shots; the footage chosen for that time stays as the stand-in.
//
// And the PROOF: the name of a source, small in the corner, while its fact is said ("EFSA, 2018") — the story goes on
// without "scientists found", and who doubts it sees where it is from.
//
// No words are drawn, only numbers and names: the voice explains, and the film is heard in many languages.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ICONS = new Set(Object.keys(JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'diagram', 'icons.json'), 'utf8'))));
export const LIMITS = { min: 5, max: 36, open: 15, apart: 12, every: 130, lead: 0.15 };
const DOES = new Set(['tag', 'break', 'arm', 'off', 'pass', 'stop', 'hit', 'fill']);
const isIcon = (x) => ICONS.has(x);

// ---------- the narrator's words → seconds ----------
// (apostrophes go: the text for the voice loses some of them, "the volunteers' blood")
const norm = (s) => String(s || '').toLowerCase().replace(/['’‘`]/g, '').replace(/[^\p{L}\p{N} ]+/gu, ' ').replace(/\s+/g, ' ').trim();
// the first place, from sentence `from` on, where the words are said → { i, t } or null
export function cueAt(sentences, words, from = 0) {
    const w = norm(words);
    if (w.length < 3) return null;
    for (let i = Math.max(0, from); i < sentences.length; i++) {
        const s = norm(sentences[i].text), k = ` ${s} `.indexOf(` ${w} `);
        if (k < 0) continue;
        const end = sentences[i].end ?? sentences[i + 1]?.start ?? sentences[i].start + s.length / 15;
        // (a pause after the sentence is no speech)
        return { i, t: sentences[i].start + ((end - (sentences[i].pause || 0) - sentences[i].start) * k) / Math.max(1, s.length) };
    }
    return null;
}

// ---------- the numbers really said ----------
const UNITS = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const BIG = { hundred: 100, thousand: 1e3, million: 1e6, billion: 1e9 };
// every number in a text, in digits or in English words (the voice's text has them in words)
export function numbersIn(text) {
    const out = new Set([...String(text).matchAll(/(?:\d{1,3}(?:[, \u202f]\d{3})+(?!\d)|\d+)(?:\.\d+)?/g)].map((m) => Number(m[0].replace(/[, \u202f]/g, ''))));
    let sum = 0, cur = 0, seen = false, last = 0, dec = '';
    const flush = () => { if (seen) { out.add(sum + cur + (dec ? Number(`0.${dec}`) : 0)); } sum = cur = last = 0; seen = false; dec = ''; };
    let point = false;
    for (const w of norm(text).split(' ')) {
        const u = UNITS.indexOf(w), v = u >= 0 ? u : TENS[w];
        if (point && u >= 0 && u < 10) { dec += u; continue; }
        if (point) { point = false; flush(); }
        if (v != null) {
            // ("twenty twenty-five", "seven, twenty": a new number, unless a ten takes its unit)
            if (seen && last && !(last >= 20 && last < 100 && v < 10 && v > 0)) flush();
            cur += v; seen = true; last = v;
        } else if (BIG[w] && seen) { out.add(sum + cur); if (w === 'hundred') { cur *= 100; } else { sum += cur * BIG[w]; cur = 0; } last = 0; }
        else if (w === 'point' && seen) point = true;
        else if (w !== 'and' || !seen) flush();
    }
    flush();
    return out;
}
const shown = (s) => Number((String(s).match(/\d[\d \u202f,]*(?:\.\d+)?/) || [''])[0].replace(/[ \u202f,]/g, '') || NaN);
export const isSaid = (show, text) => { const v = shown(show), all = numbersIn(text); return Number.isFinite(v) && [...all].some((x) => Math.abs(x - v) < 1e-6 || [1e3, 1e6, 1e9].some((k) => Math.abs(x - v * k) < 1e-3)); };

// ---------- a diagram as written → one with times, or the reason it cannot be ----------
// d: { kind, from, to, … cue: "the exact words" } — see PLAN_SYSTEM; places already have lat and lon
export function timed(d, sentences) {
    const no = (why) => ({ error: why });
    const a = cueAt(sentences, d.from), b = a && cueAt(sentences, d.to, a.i);
    if (!a || !b) return no('думите за началото или края не се казват');
    const t0 = sentences[a.i].start, next = sentences[b.i + 1];
    const t1 = next ? next.start : sentences[b.i].end ?? t0 + 10;
    const len = t1 - t0;
    // (by hand, several pictures in one: it may be cut by a live shot in the middle and go on, render.mjs "skip")
    if (len < LIMITS.min || len > (d.kind === 'bodies' ? 40 : LIMITS.max)) return no(`трае ${len.toFixed(0)} с`);
    if (sentences.slice(a.i, b.i).some((x) => x.pause)) return no('пауза по средата');
    const said = sentences.slice(a.i, b.i + 1).map((x) => x.text).join(' ');
    const when = (cue) => { const c = cueAt(sentences, cue, a.i); return c && c.i <= b.i ? Math.round((c.t - t0) * 100) / 100 : null; };
    const base = { kind: d.kind, t0, d: Math.round(len * 100) / 100 };
    const bad = (...l) => l.find((x) => x != null && !isIcon(x) && x !== 'molecule');
    const ok = (spec) => ({ spec, from: a.i, to: b.i, start: t0, end: t1 });
    if (d.kind === 'flow') {
        const stations = (d.stations || []).map((x) => ({ icon: x.icon || x })), events = [];
        if (stations.length < 2 || stations.length > 4) return no('станциите са 2–4');
        const x = bad(d.thing || 'molecule', ...stations.map((s) => s.icon), ...(d.events || []).map((e) => e.with));
        if (x) return no(`няма картинка „${x}“`);
        for (const e of d.events || []) {
            const t = when(e.cue);
            if (t == null) return no(`не се казва: „${e.cue}“`);
            if (!(e.at >= 0 && e.at < stations.length) || !DOES.has(e.does)) return no(`непознато събитие ${e.does}`);
            if (e.show && !isSaid(e.show, said)) return no(`числото ${e.show} не се казва`);
            const u = e.showCue ? when(e.showCue) : null;
            events.push({ t, at: e.at, does: e.does, ...(e.with ? { with: e.with } : {}), ...(e.show ? { show: String(e.show), ...(u != null ? { showAt: u } : {}) } : {}) });
        }
        if (!events.length) return no('нищо не се случва');
        return ok({ ...base, thing: d.thing || 'molecule', stations, events: events.sort((p, q) => p.t - q.t) });
    }
    // (at = { full, empty, … } → the words of each step, in this order; page.js GAUGE)
    if (d.kind === 'gauge') {
        const x = bad(d.a, d.b, d.with, d.by, d.unit, d.unitB), t = {};
        if (!d.a || !d.b || x) return no(`няма картинка „${x || 'a/b'}“`);
        for (const [k, cue] of Object.entries(d.at || {})) { t[k] = when(cue); if (t[k] == null) return no(`не се казва: „${cue}“`); }
        if (t.full == null || t.empty == null) return no('пълно и празно трябва да се кажат');
        const steps = ['full', 'empty', 'still', 'add', 'swap', 'drain', 'store', 'key', 'turn', 'jam'], l = steps.map((k) => t[k]).filter((v) => v != null);
        if (Object.keys(t).some((k) => !steps.includes(k)) || l.some((v, i) => i && v < l[i - 1] + 0.3)) return no('стъпките не са по ред');
        return ok({ ...base, a: d.a, b: d.b, ...(d.with ? { with: d.with } : {}), ...(d.by ? { by: d.by } : {}), ...(d.unit ? { unit: d.unit } : {}), ...(d.unitB ? { unitB: d.unitB } : {}), t });
    }
    // (one half alone, then the other, then the whole they make; page.js SPLIT)
    if (d.kind === 'split') {
        const also = d.also || [], x = bad(d.into, d.whole || 'cube', ...also.map((q) => q.icon));
        if (!d.into || x) return no(`няма картинка „${x || 'into'}“`);
        const t = { calm: when(d.calm), harm: when(d.harm), whole: when(d.at), also: also.map((q) => when(q.cue)) }, l = [t.calm, t.harm, t.whole, ...t.also];
        if (l.some((v) => v == null)) return no('дума за някоя стъпка не се казва');
        if (l.some((v, i) => i && v < l[i - 1] + (i === 2 ? 3 : 0.4))) return no('стъпките не са по ред');
        if (d.show && /\d/.test(d.show) && !isSaid(d.show, said)) return no(`числото ${d.show} не се казва`);
        return ok({ ...base, into: d.into, whole: d.whole || 'cube', also: also.map((q) => q.icon), ...(d.show ? { show: d.show } : {}), t });
    }
    // (the same amount put away in two places of two bodies; page.js BODIES)
    if (d.kind === 'bodies') {
        const also = d.also || [], x = bad(d.whole || 'cube', ...also.map((q) => q.icon)), at = d.at || {}, t = {};
        if (x) return no(`няма картинка „${x}“`);
        for (const k of at.whole ? ['whole', 'feed', 'skin', 'liver', 'organs'] : ['skin', 'organs']) { t[k] = when(at[k]); if (t[k] == null) return no(`не се казва: „${at[k]}“`); }
        if (at.whole) t.also = also.map((q) => when(q.cue));
        const l = at.whole ? [t.whole, ...t.also, t.feed, t.skin, t.liver, t.organs] : [t.skin, t.organs];
        if (l.some((v, i) => v == null || (i && v < l[i - 1] + 0.4))) return no('стъпките не са по ред');
        return ok({ ...base, ...(at.whole ? { whole: d.whole || 'cube', also: also.map((q) => q.icon) } : {}), t });
    }
    // (one among many who look the same carries it inside; what began inside goes on outside; page.js CROWD, SPREAD)
    if (d.kind === 'crowd' || d.kind === 'spread') {
        const many = d.kind === 'crowd', x = bad(many ? d.organ || 'liver' : d.by || 'pancreas'), at = d.at || {}, t = {};
        if (x) return no(`няма картинка „${x}“`);
        if (many && (!(d.n >= 3 && d.n <= 20) || !isSaid(d.n, said))) return no(`${d.n} не се казва`);
        for (const k of many ? ['one', 'inside'] : ['store', 'hold', 'broke', 'hard']) { if (!at[k] && (k === 'broke' || k === 'hard')) continue; t[k] = when(at[k]); if (t[k] == null) return no(`не се казва: „${at[k]}“`); }
        const l = Object.values(t);
        if (l.some((v, i) => i && v < l[i - 1] + 0.3)) return no('стъпките не са по ред');
        return ok({ ...base, ...(many ? { n: d.n, organ: d.organ || 'liver' } : { by: d.by || 'pancreas' }), t });
    }
    // (one calls, the other hears, then hears no more; page.js DEAF)
    if (d.kind === 'deaf') {
        const x = bad(d.caller, d.called, d.with || 'cube', d.fills), at = d.at || {}, t = {};
        if (!d.caller || !d.called || x) return no(`няма картинка „${x || 'caller/called'}“`);
        for (const k of ['call', 'stop', 'full', 'pour', 'louder', 'spent']) { if (k === 'spent' && !at[k]) continue; t[k] = when(at[k]); if (t[k] == null) return no(`не се казва: „${at[k]}“`); }
        const l = Object.values(t);
        if (l.some((v, i) => i && v < l[i - 1] + 0.3)) return no('стъпките не са по ред');
        return ok({ ...base, from: d.caller, to: d.called, with: d.with || 'cube', ...(d.fills ? { fills: d.fills } : {}), t });
    }
    if (d.kind === 'meet') {
        const x = bad(d.a || 'molecule', d.b || 'molecule', d.by, d.target, d.makes);
        if (x) return no(`няма картинка „${x}“`);
        const t = { breaks: when(d.breaks), burst: when(d.burst), ...(d.target ? { hit: when(d.hit) } : {}), ...(d.makes ? { makes: when(d.madeAt) } : {}) };
        const l = Object.values(t);
        if (l.some((v) => v == null)) return no('дума за някоя стъпка не се казва');
        if (l.some((v, i) => i && v < l[i - 1] + 0.3)) return no('стъпките не са по ред');
        t.breaks = Math.max(1.2, t.breaks);
        return ok({ ...base, a: d.a || 'molecule', b: d.b || 'molecule', by: d.by || null, target: d.target || null, makes: d.makes || null, t });
    }
    if (d.kind === 'share') {
        const groups = (d.groups || []).map((g) => ({ of: Number(g.of), lit: Number(g.lit), t: when(g.cue) }));
        if (!groups.length || groups.length > 2) return no('групите са една или две');
        for (const g of groups) {
            if (g.t == null) return no('думите за групата не се казват');
            if (!(g.of >= 2 && g.of <= 100 && g.lit >= 1 && g.lit <= g.of) || !Number.isInteger(g.of) || !Number.isInteger(g.lit)) return no('броят не става за рисуване');
            if (!isSaid(g.lit, said) || !isSaid(g.of, said)) return no(`${g.lit} от ${g.of} не се казва`);
        }
        if (d.icon && !isIcon(d.icon)) return no(`няма картинка „${d.icon}“`);
        return ok({ ...base, icon: d.icon || 'user', groups });
    }
    if (d.kind === 'scale') {
        const items = (d.items || []).map((q) => ({ value: Number(q.value), show: String(q.show || ''), icon: q.icon || null, t: when(q.cue), ...(q.bad ? { bad: true } : {}),
            // (by hand: a height taken from the source, its number neither said nor drawn; and what one expects of it before)
            ...(q.measured ? { measured: true } : {}), ...(q.guess ? { guess: { value: Number(q.guess.value), t: when(q.guess.cue) } } : {}) }));
        if (items.length < 2 || items.length > 4) return no('величините са 2–4');
        for (const q of items) {
            if (q.t == null) return no('думите за величината не се казват');
            if (!(q.value > 0)) return no('величина без число');
            if (q.guess && !items.some((o) => o !== q && o.value === q.guess.value) && !isSaid(q.guess.value, said)) return no('очакването не е казано');
            if (q.guess && !(q.guess.value > 0 && q.guess.t != null && q.guess.t < q.t - 0.5)) return no('очакването не е преди истината');
            if ((q.show || !q.measured) && !isSaid(q.show, said) || (!q.measured && !isSaid(q.value, said))) return no(`числото ${q.show} не се казва`);
            if (q.icon && !isIcon(q.icon)) return no(`няма картинка „${q.icon}“`);
        }
        return ok({ ...base, items: items.map(({ measured, ...q }) => q) });
    }
    if (d.kind === 'zoom') {
        const levels = (d.levels || []).map((q, i) => ({ icon: q.icon, t: i ? when(q.cue) : 0 }));
        if (levels.length < 2 || levels.length > 4) return no('нивата са 2–4');
        const x = bad(...levels.map((q) => q.icon));
        if (x) return no(`няма картинка „${x}“`);
        if (levels.some((q, i) => q.t == null || (i && q.t < levels[i - 1].t + 1.2))) return no('нивата не са по ред');
        return ok({ ...base, levels });
    }
    if (d.kind === 'loop') {
        const x = bad(d.a, d.b, d.with, d.thing || 'molecule');
        if (x || !d.a || !d.b) return no(`няма картинка „${x}“`);
        const back = d.back ? when(d.back) : 0, grab = d.grab ? when(d.grab) : null;
        if (back == null || (d.grab && grab == null)) return no('дума за някоя стъпка не се казва');
        if (grab != null && grab < back + 1) return no('стъпките не са по ред');
        return ok({ ...base, thing: d.thing || 'molecule', a: d.a, b: d.b, with: d.with || null, danger: !!d.danger, back, grab });
    }
    if (d.kind === 'set') {
        const items = (d.items || []).map((q) => ({ icon: q.icon, t: when(q.cue), off: q.off ? when(q.off) : null, lost: !!q.off }));
        if (items.length < 2 || items.length > 4) return no('нещата са 2–4');
        const x = bad(...items.map((q) => q.icon));
        if (x) return no(`няма картинка „${x}“`);
        if (items.some((q) => q.t == null || (q.lost && (q.off == null || q.off < q.t + 1)))) return no('дума за някое от нещата не се казва');
        return ok({ ...base, items: items.map(({ lost, ...q }) => q) });
    }
    if (d.kind === 'map') {
        const places = (d.places || []).map((p) => ({ name: String(p.name || '').slice(0, 28), lat: Number(p.lat), lon: Number(p.lon), t: when(p.cue || p.name) }));
        if (!places.length || places.length > 6) return no('местата са 1–6');
        if (places.some((p) => p.t == null)) return no('място, което не се казва');
        if (places.some((p) => p.lat == null || !Number.isFinite(p.lat) || !Number.isFinite(p.lon) || Math.abs(p.lat) > 80)) return no('място без координати');
        return ok({ ...base, route: !!d.route && places.length > 1, places });
    }
    return no(`непознат вид ${d.kind}`);
}

// a map's places by their Wikipedia article (free): the model names them, never their coordinates
export async function locate(list, { fetcher = fetch, log = () => {} } = {}) {
    const want = [...new Set(list.filter((d) => d.kind === 'map').flatMap((d) => d.places || []).filter((p) => p.wiki && !Number.isFinite(p.lat)).map((p) => p.wiki))];
    if (!want.length) return;
    try {
        const u = `https://en.wikipedia.org/w/api.php?action=query&format=json&redirects=1&prop=coordinates&colimit=max&titles=${encodeURIComponent(want.slice(0, 40).join('|'))}`;
        const j = await (await fetcher(u, { headers: { 'User-Agent': 'Razkazvach-video/1.0' }, signal: AbortSignal.timeout(20000) })).json();
        const to = new Map([...(j.query?.normalized || []), ...(j.query?.redirects || [])].map((x) => [x.from, x.to]));
        const title = (x) => { for (let k = 0; k < 3 && to.has(x); k++) x = to.get(x); return x; };
        const at = new Map(Object.values(j.query?.pages || {}).map((p) => [p.title, p.coordinates?.[0]]));
        for (const d of list) for (const p of d.places || []) { const c = p.wiki && at.get(title(p.wiki)); if (c) { p.lat = c.lat; p.lon = c.lon; } }
    } catch (e) { log(`  карта: ${e.message}`); }
}

// ---------- the proof in the corner ----------
// a source of the description → its short name on the screen: "Ames et al., PNAS, 1990", "NBC News, 2025"; null: no clear name
export function sourceTag(title) {
    const s = String(title || '').trim(), m = s.match(/^(.*?)\s*\((\d{4})\)(?:,\s*(.+))?$/);
    if (!m) return null;
    const cut = m[1].lastIndexOf(' — '), who = cut >= 0 ? m[1].slice(cut + 3).trim() : '', where = (m[3] || '').trim();
    const parts = [who, where].filter(Boolean);
    if (!parts.length) return null;
    const long = [...parts, m[2]].join(', ');
    return long.length <= 58 ? long : [parts[0], m[2]].join(', ').slice(0, 58);
}
// proofs: [{ cue, source: number from 1, or a part of its title }] → [{ t, text }], at most one in 20 s
export function proofsAt(proofs, sources, sentences) {
    const out = [];
    for (const p of proofs || []) {
        const src = Number.isInteger(p.source) ? sources[p.source - 1] : sources.find((s) => p.source && s.title.includes(p.source));
        const text = src && sourceTag(src.title), c = text && cueAt(sentences, p.cue);
        if (c && c.t > 8) out.push({ t: Math.round(c.t * 100) / 100, text });
    }
    out.sort((a, b) => a.t - b.t);
    return out.filter((x, i) => !i || !out.slice(0, i).some((y) => x.t - y.t < 20 || (y.text === x.text && x.t - y.t < 60)));
}

// When the drawing's last movement is over (seconds from its start; the lengths are page.js's own): a bar grows for 1.5 s,
// things pile up at a station for about 2. A film cut its third bar off while it was still growing (30.12.2026).
export const REST = 1.1;        // … and what it came to stays in sight for so long
export function settled(d) {
    const end = (l) => Math.max(0, ...l.filter(Number.isFinite));
    switch (d.kind) {
        case 'scale': return end(d.items.map((q) => q.t + 1.5));
        case 'share': return end(d.groups.map((q) => q.t + Math.min(1.6, 0.35 * q.lit) + 0.2));
        case 'set': return end(d.items.flatMap((q) => [q.t + 0.6, q.off == null ? NaN : q.off + 0.5]));
        case 'flow': return end(d.events.flatMap((e) => [e.t + (/^(hit|fill)$/.test(e.does) ? 2 : 1.2), e.show ? (e.showAt ?? e.t) + 0.8 : NaN]));
        case 'meet': return end([d.t.burst + 1.5, d.t.hit + 2.8, d.t.makes + 3.3]);
        case 'loop': return end([d.back + 1.5, d.grab == null ? NaN : d.grab + 2.6]);
        case 'zoom': return end(d.levels.map((q) => q.t + 0.8));
        case 'map': return end(d.places.map((q) => q.t + 0.5));
        case 'gauge': return end(Object.entries(d.t).map(([k, t]) => t + (k === 'drain' ? 3 : k === 'empty' ? 1.4 : 1.2)));
        case 'bodies': return end([d.t.organs + (d.t.whole == null ? 1.6 : 2.5)]);
        case 'crowd': return end([d.t.inside + 1.3]);
        case 'spread': return end([d.t.store + 5.5, (d.t.hard ?? d.t.hold) + 0.9]);
        case 'deaf': return end([d.t.spent == null ? d.t.louder + 1.8 : d.t.spent + 1.6]);
        case 'split': return end([d.t.whole + 2.3, ...d.t.also.map((t) => t + 1.3)]);
        default: return 0;
    }
}

// ---------- over the assembled shots ----------
// list: what timed() gave, in the film's order; the shots under each become its stand-in. → how many were placed
export function placeDiagrams(shots, list, sentences) {
    let n = 0, last = -Infinity;
    for (const x of [...list].sort((a, b) => a.start - b.start)) {
        const total = shots.at(-1)?.end ?? 0;
        if (x.start < LIMITS.open || x.start - last < LIMITS.apart || x.end > total - 6) { x.error = 'твърде близо до началото, края или друга схема'; continue; }
        let start = Math.max(0, x.start - LIMITS.lead), end = x.end;
        // (its last movement needs longer than the sentence: it goes on under the next one, up to a pause or the next drawing)
        const need = x.start + settled(x.spec) + REST;
        if (need > end && !sentences[x.to]?.pause) {
            const stop = Math.min(sentences.find((s, i) => i > x.to && s.pause)?.start ?? Infinity, ...list.filter((y) => y.start > x.start).map((y) => y.start - LIMITS.lead), total - 6);
            if (stop > end) { end = Math.min(need, stop); x.end = end; x.spec = { ...x.spec, d: Math.round((end - x.start) * 100) / 100 }; }
        }
        // (a scrap of a shot left beside it joins it: no flashes)
        const first = shots.find((s) => s.end > start + 0.01), lastS = [...shots].reverse().find((s) => s.start < end - 0.01);
        if (!first || !lastS) continue;
        if (start - first.start < 1.4) start = first.start;
        if (lastS.end - end < 1.4 && !sentences.some((s) => s.pause && s.start < lastS.end && s.start >= end)) end = lastS.end;
        const under = shots.filter((s) => s.end > start + 0.01 && s.start < end - 0.01);
        const best = [...under].sort((a, b) => (Math.min(b.end, end) - Math.max(b.start, start)) - (Math.min(a.end, end) - Math.max(a.start, start)))[0];
        const shot = { ...best, start, end, label: null, hold: null, reveal: false, visual: `diagram: ${x.spec.kind}`, subject: null, stranger: false,
            shortlist: [], clips: [], paraStart: !!sentences.find((s) => Math.abs(s.start - x.start) < 0.05)?.paraStart,
            assets: [{ kind: 'diagram', id: `diagram:${n}`, url: `diagram:${n}`, page: `diagram:${n}`, source: 'diagram', score: 10, ok: true, diagram: x.spec }, ...best.assets.filter((a) => a.kind !== 'diagram')] };
        const out = [];
        for (const s of shots) {
            if (s.end <= start + 0.01 || s.start >= end - 0.01) { out.push(s); continue; }
            if (s.start < start - 0.01) out.push({ ...s, end: start });
            if (!out.includes(shot)) out.push(shot);
            // (what is left after it is the same shot, seen for the first time only if nothing of it was before)
            if (s.end > end + 0.01) out.push({ ...s, start: end, paraStart: !!sentences.find((v) => Math.abs(v.start - end) < 0.05)?.paraStart, ...(s.start < start - 0.01 ? { assets: s.assets.length > 1 ? [...s.assets.slice(1), s.assets[0]] : s.assets } : {}) });
        }
        shots.splice(0, shots.length, ...out);
        x.placed = true; last = x.end; n++;
    }
    return n;
}
// each proof on the shot that is on the screen when its fact is said
export function placeProofs(shots, proofs) {
    let n = 0;
    for (const p of proofs) {
        const s = shots.find((x) => p.t >= x.start && p.t < x.end - 1.5) || shots.find((x) => x.start >= p.t && x.start < p.t + 2);
        if (!s || s.proof || s.label?.name) continue;
        s.proof = { text: p.text, at: Math.max(p.t, s.start) }; n++;
    }
    return n;
}

// ---------- the plan ----------
export const PLAN_SYSTEM = `You are the motion designer of a documentary made of real footage. A few times in the film you draw your own animated diagram, exactly where no camera could ever show what the narrator explains: a hidden mechanism, a proportion, sizes to compare, a dive into something, a place on the map. You also decide where the name of a source stands small in the corner.
WHEN: only where the picture makes the thought understood at once and footage would only decorate it. A mechanism the story stands on comes first, then a surprising proportion, then a place that matters. Never for a mood, a person, a scene or an everyday action: that is footage. Never in the first 20 seconds. Fewer and right beats many. Never two alike one after another.
NO WORDS are drawn: only icons, moving things, numbers and place names. The narrator explains; you make it visible at the moment it is said. Every "cue", "from", "to" and "…At" field is a run of 2–8 words copied EXACTLY from the narration, the words at which that step happens. "from" is in the first sentence the diagram covers, "to" in the last; it covers whole sentences, 6–25 seconds, without a ⟨PAUSE⟩ inside.
NEVER GIVE THE STORY AWAY: a station or an icon stands there from the first moment, so nothing in it may tell what the narrator reveals later than that.
TRUE: only what the narration says happens, in its order; every number shown is a number said in those sentences.
KINDS
- flow: things travel through 2–4 stations. {"kind":"flow","from":"…","to":"…","thing":"molecule","stations":[{"icon":"stomach"},{"icon":"liver"},{"icon":"heart"}],"events":[{"cue":"…","at":1,"does":"tag"}]}. "at" counts stations from 0. "does": tag (marked and thrown out), break (taken apart), arm (made dangerous), stop (held, piles up), off (this station stops working, things go on untouched), pass, fill (collects there), hit (what arrives damages it; last station only). An event may bring something in ("with": an icon) and a number ("show":"+2000 %","showCue":"…").
- meet: two things kept apart, the wall breaks, they mix and go off; the blow may reach a target and the target may answer. {"kind":"meet","from":"…","to":"…","a":"molecule","b":"molecule","by":"bug_beetle","breaks":"…","burst":"…","target":"bell","hit":"…","makes":"shield_check","madeAt":"…"} (by, target+hit, makes+madeAt may be left out; the steps in this order).
- share: so many out of so many. {"kind":"share","from":"…","to":"…","icon":"user","groups":[{"of":8,"lit":1,"cue":"…"}]} (one or two groups).
- scale: 2–4 quantities of one unit, drawn to scale. {"kind":"scale","from":"…","to":"…","items":[{"value":7,"show":"7 %","icon":"pill","cue":"…"},{"value":20,"show":"20 %","icon":"pill","cue":"…"}]}.
- loop: what goes round and comes back between two places, until something carries it out. {"kind":"loop","from":"…","to":"…","thing":"molecule","a":"liver","b":"intestine","back":"the words at which it returns","with":"grains","grab":"the words at which it is carried out"} (with+grab, back may be left out; "danger":true for a poison).
- set: the 2–4 things the whole story stands on, each lit as it is named, and put out if the narrator then takes it away. {"kind":"set","from":"…","to":"…","items":[{"icon":"drop","cue":"…","off":"…"}]} (off may be left out). Once in a film, where it all comes together.
- zoom: deeper and deeper, 2–4 levels. {"kind":"zoom","from":"…","to":"…","levels":[{"icon":"body"},{"icon":"liver","cue":"…"},{"icon":"dna","cue":"…"}]}.
- scale, the expectation first: an item may carry "guess":{"value":7,"cue":"the words of what one expects"}: a value of another item, said before the true one; the bar stands where the viewer expects it and then moves to the truth.
- deaf: one calls, the other obeys; then it fills up, hears no more and goes on pouring, and the caller calls louder (a resistance, a tolerance, an alarm nobody heeds). {"kind":"deaf","from":"…","to":"…","caller":"bell","called":"factory","with":"cube","at":{"call":"…","stop":"…","full":"…","pour":"…","louder":"…","spent":"…"}} ("with": what it pours; "fills": an icon, what it fills up with, may be left out; spent, when the caller gives out, may be left out).
- gauge: the needle says empty while the store is full: first on a thing everybody knows (a), then on what it explains (b). {"kind":"gauge","from":"…","to":"…","a":"car","b":"liver","unit":"gas_pump","unitB":"lightning","with":"cube","by":"drop","at":{"full":"…","empty":"…","still":"…","add":"…","swap":"…","drain":"…","store":"…","key":"…","turn":"…","jam":"…"}} (still: it stands unused; add: more is poured in; swap: a gives way to b; drain: what comes makes the needle fall again; store: the store is still full; key: what should open it; turn: what comes changes into "by"; jam: which holds the key. All but full and empty may be left out).
- split: one thing that is two halves: one half alone does no harm, the other fills the organ, then the whole opens and the harmful half is seen inside it, and inside others too. {"kind":"split","from":"…","to":"…","into":"liver","calm":"…","harm":"…","at":"the words that name the whole","whole":"cube","also":[{"icon":"fruits","cue":"…"}]}.
- crowd: 3–20 people who look the same, and one carries something inside that nobody sees. {"kind":"crowd","from":"…","to":"…","n":10,"organ":"liver","at":{"one":"…","inside":"…"}} (n is said).
- bodies: only when the story itself is about where a body puts its fat: the same amount goes under the skin in one person and around the organs in another. {"kind":"bodies","from":"…","to":"…","at":{"skin":"…","organs":"…"}}.
- spread: only for a body told to store and not to let go. {"kind":"spread","from":"…","to":"…","by":"pancreas","at":{"store":"…","hold":"…","broke":"…","hard":"…"}} (broke, hard may be left out).
The steps of one drawing come in the order given here. A comparison must not soothe: when the harmful side looks better in the picture (the slimmer one, the shorter bar), draw it only if the narration says in those very sentences what does not show.
- map: 1–6 places named in the narration; "route" (one plain line from place to place) only when the straight way is true to the story, never for a voyage around land. {"kind":"map","from":"…","to":"…","route":false,"places":[{"name":"Qidong","wiki":"Qidong, Jiangsu","cue":"…"}]} — "name" as the narration says it, "wiki" its English Wikipedia title.
ICONS (only these; "thing", "a" and "b" may also be "molecule"): ${[...ICONS].join(' ')}
PROOFS: for the facts a viewer would doubt, the source from the numbered list that this very fact comes from, only when its title makes that plain: {"cue":"the exact words of the fact","source":7}. At most one a minute. No list, no proofs.
Return only JSON: {"diagrams":[…],"proofs":[…]}`;

export async function planVisuals({ sentences, title, sources = [], ask, log = console.log }) {
    const total = sentences.at(-1)?.end ?? 0, most = Math.max(1, Math.round(total / LIMITS.every));
    const text = sentences.map((s) => `${s.paraStart ? '\n' : ''}${s.text}${s.pause ? ' ⟨PAUSE⟩' : ''}`).join(' ');
    try {
        const j = (await ask({ task: 'scenes', system: PLAN_SYSTEM, json: true, maxTokens: 8192, what: 'схеми',
            prompt: `Title: ${title}\nLength: ${(total / 60).toFixed(1)} minutes. At most ${most} diagrams.\n${sources.length ? `Sources:\n${sources.map((s, i) => `${i + 1}. ${s.title}`).join('\n')}\n` : ''}\nThe narration:\n${text}` })).json;
        // ("measured" lets a hand-made drawing keep a number that is not said; the model may not)
        for (const d of Array.isArray(j?.diagrams) ? j.diagrams : []) for (const q of Array.isArray(d?.items) ? d.items : []) if (q) delete q.measured;
        return { diagrams: (Array.isArray(j?.diagrams) ? j.diagrams : []).slice(0, most + 1), proofs: Array.isArray(j?.proofs) ? j.proofs : [] };
    } catch (e) { log(`  схеми: ${e.message}`); return { diagrams: [], proofs: [] }; }
}
