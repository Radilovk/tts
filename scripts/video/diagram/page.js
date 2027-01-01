// The film's own diagrams, drawn on a canvas in a headless browser (diagram-render.mjs): start(spec) once, then
// draw(t) for every frame. A frame depends on t alone (seeded chance), so any machine draws the same film.
// THE LOOK, the same in every film: a dark ground, warm paper-white shapes, one gold for the thing followed,
// coral for danger, teal for safe. No sentences on the screen: the voice explains, the film is heard in many
// languages; only numbers and names are written.
/* global ICONS, WORLD */
const C = { ink: '#ece5d6', dim: '#5d6f7f', slate: '#33424f', gold: '#f3b63f', coral: '#f0604d', teal: '#46c2ae', bg0: '#1d2832', bg1: '#0b0f14' };
const cv = document.createElement('canvas'), g = cv.getContext('2d');
document.body.appendChild(cv);
let W, H, U, tall, S, scene, bgc;

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const ease = (x) => { x = clamp(x); return x * x * (3 - 2 * x); };
const on = (t, at, d = 0.7) => ease((t - at) / d);
const pop = (t, at, d = 0.7) => { const x = clamp((t - at) / d); return x <= 0 ? 0 : x >= 1 ? 1 : 1 + 2.2 * (x - 1) ** 3 + 1.2 * (x - 1) ** 2; };
const mix = (a, b, x) => a + (b - a) * x;
const rnd = (n) => { let x = Math.imul((n | 0) ^ 0x9e3779b9, 0x85ebca6b); x ^= x >>> 13; x = Math.imul(x, 0xc2b2ae35); x ^= x >>> 16; return (x >>> 0) / 4294967296; };
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const col = (a, b, x) => { const p = rgb(a), q = rgb(b); return `#${p.map((v, i) => Math.round(mix(v, q[i], clamp(x))).toString(16).padStart(2, '0')).join('')}`; };
const alpha = (h, a) => { const p = rgb(h); return `rgba(${p[0]},${p[1]},${p[2]},${a})`; };

const paths = {};
const shape = (name) => (paths[name] ||= (ICONS[name] || ICONS.circle).d.map((d) => new Path2D(d)));
// an icon, its middle at x, y, `size` across
function icon(name, x, y, size, color, o = {}) {
    if (size <= 0.5 || o.a === 0) return;
    const I = ICONS[name] || ICONS.circle;
    g.save();
    g.globalAlpha *= o.a ?? 1;
    g.translate(x, y); g.rotate(o.rot || 0);
    if (o.glow) { g.shadowColor = o.glowColor || color; g.shadowBlur = o.glow * U; }
    const k = size / I.v; g.scale(k, k); g.translate(-I.v / 2, -I.v / 2);
    if (o.flat) g.fillStyle = color;
    else { const gr = g.createLinearGradient(0, 0, 0, I.v); gr.addColorStop(0, col(color, '#ffffff', 0.16)); gr.addColorStop(1, col(color, '#000000', 0.22)); g.fillStyle = gr; }
    for (const p of shape(name)) g.fill(p, I.e ? 'evenodd' : 'nonzero');
    g.restore();
}
function text(s, x, y, size, color = C.ink, o = {}) {
    g.save(); g.globalAlpha *= o.a ?? 1;
    g.font = `800 ${size}px Manrope`; g.textAlign = o.align || 'center'; g.textBaseline = 'middle';
    g.shadowColor = 'rgba(0,0,0,.6)'; g.shadowBlur = 14 * U; g.fillStyle = color; g.fillText(s, x, y); g.restore();
}
function ball(x, y, r, color) {
    const q = g.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r);
    q.addColorStop(0, col(color, '#ffffff', 0.55)); q.addColorStop(0.45, color); q.addColorStop(1, col(color, '#000000', 0.45));
    g.fillStyle = q; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
}
// a molecule: a few joined balls, turning slowly; danger = spikes, broken = its balls apart, tag = a teal flag
function molecule(seed, x, y, r, t, o = {}) {
    const n = 4 + Math.floor(rnd(seed) * 3), rot = rnd(seed + 1) * 7 + t * (rnd(seed + 2) - 0.5) * 1.6;
    const danger = o.danger || 0, apart = o.broken || 0, tag = o.tag || 0;
    const color = col(col(o.color || C.gold, C.coral, danger), C.teal, tag * 0.85);
    g.save(); g.globalAlpha *= o.a ?? 1;
    if (danger > 0) {
        const p = 1 + 0.12 * Math.sin(t * 9 + seed);
        g.strokeStyle = alpha(C.coral, 0.85 * danger); g.lineWidth = 3.2 * U; g.lineCap = 'round'; g.beginPath();
        for (let i = 0; i < 9; i++) { const a = rot * 0.6 + (i * Math.PI * 2) / 9; g.moveTo(x + Math.cos(a) * r * 1.25, y + Math.sin(a) * r * 1.25); g.lineTo(x + Math.cos(a) * r * 1.62 * p, y + Math.sin(a) * r * 1.62 * p); }
        g.stroke();
    }
    const at = [];
    for (let i = 0; i < n; i++) { const a = rot + (i * Math.PI * 2) / (n - 1), d = i ? r * 0.68 : 0; at.push([x + Math.cos(a) * d * (1 + apart * 2.2), y + Math.sin(a) * d * (1 + apart * 2.2)]); }
    g.strokeStyle = alpha(col(color, '#000000', 0.3), 1 - apart); g.lineWidth = r * 0.24; g.beginPath();
    for (let i = 1; i < n; i++) { g.moveTo(...at[0]); g.lineTo(...at[i]); }
    g.stroke();
    at.forEach(([a, b], i) => ball(a, b, r * (i ? 0.34 + 0.12 * rnd(seed + i * 7) : 0.44) * (1 - apart * 0.25), color));
    if (tag > 0) {     // the tag: a small label on a string
        const s = r * 1.05 * tag, tx = x + r * 0.75, ty = y - r * 1.15;
        g.strokeStyle = alpha(C.ink, 0.9); g.lineWidth = 2.4 * U; g.beginPath(); g.moveTo(x + r * 0.2, y - r * 0.25); g.lineTo(tx, ty); g.stroke();
        g.fillStyle = C.ink; g.beginPath(); g.moveTo(tx - s * 0.1, ty); g.lineTo(tx + s * 0.25, ty - s * 0.42); g.lineTo(tx + s * 1.25, ty - s * 0.42); g.lineTo(tx + s * 1.25, ty + s * 0.42); g.lineTo(tx + s * 0.25, ty + s * 0.42); g.closePath(); g.fill();
        g.fillStyle = C.teal; g.beginPath(); g.arc(tx + s * 0.3, ty, s * 0.12, 0, 7); g.fill();
    }
    g.restore();
}
// the thing followed: a molecule, or one of the icons
function thing(look, seed, x, y, r, t, o = {}) {
    if (!look || look === 'molecule') return molecule(seed, x, y, r, t, o);
    const c = col(col(o.color || C.gold, C.coral, o.danger || 0), C.teal, (o.tag || 0) * 0.85);
    icon(look, x, y, r * 2.4 * (1 - (o.broken || 0) * 0.6), c, { a: (o.a ?? 1) * (1 - (o.broken || 0)), rot: Math.sin(t * 1.3 + seed) * 0.15 });
}
function shake(t, at, len = 0.8) { const x = t - at; return x < 0 || x > len ? 0 : Math.sin(x * 46) * (1 - x / len); }

// ---- the kinds ----
const KIND = {};

// FLOW: things travel through stations; at each something happens to them, from the moment the voice says it.
// stations: [{ icon }], events: [{ t, at, does, with?, show? }]
KIND.flow = (s) => {
    const n = s.stations.length, P = (k) => (tall ? [W * 0.5, H * (0.16 + (0.68 * (k + 0.5)) / n)] : [W * (0.1 + (0.84 * (k + 0.5)) / n), H * 0.47]);
    const size = Math.min(390 * U, (tall ? H * 0.62 : W * 0.74) / n);
    const st = s.stations.map((x, k) => ({ ...x, p: P(k), ev: s.events.filter((e) => e.at === k).sort((a, b) => a.t - b.t) }));
    const modeAt = (k, t) => { let m = null; for (const e of st[k].ev) if (e.t <= t + 1e-6) m = e.does; return m; };
    const speed = (tall ? 330 : 420) * U, gap = 0.5, exit = tall ? W * 0.62 : H * 0.62;
    // every thing's journey, worked out once: [{ t0, t1, a: [x, y], b: [x, y], state }]
    const items = [];
    const last = st.map(() => -9);
    const N = Math.min(420, Math.ceil(s.d / gap) + 6);
    const from = tall ? [W * 0.5, -60 * U] : [-80 * U, H * 0.47];
    const first = st[0].ev[0]?.t ?? 1.5;
    const begin = Math.max(0.1, first - Math.hypot(P(0)[0] - from[0], P(0)[1] - from[1]) / speed - 0.6);
    for (let i = 0; i < N; i++) {
        const off = [(rnd(i * 5) - 0.5) * 74 * U, (rnd(i * 5 + 1) - 0.5) * 74 * U];
        const legs = [];
        let t = begin + i * gap + rnd(i) * 0.12, pos = [from[0] + off[0], from[1] + off[1]], state = 'raw', gone = false;
        for (let k = 0; k < n && !gone; k++) {
            const to = [st[k].p[0] + off[0] * 2.3, st[k].p[1] + off[1] * 2], d = Math.hypot(to[0] - pos[0], to[1] - pos[1]) / speed;
            legs.push({ t0: t, t1: t + d, a: pos, b: to, state }); t += d; pos = to;
            const e0 = st[k].ev[0];
            // (a station nothing is said of lets them through; one waiting for its word holds them; the last keeps them)
            if (!e0) { if (k === n - 1) { legs.push({ t0: t, t1: 1e9, a: pos, b: pos, state }); break; } t += 0.15; continue; }
            const leave = Math.max(t + 0.45, e0.t + 0.1, last[k] + gap * 0.55), does = modeAt(k, leave);
            if (does === 'stop' || does === 'hit' || does === 'fill') { legs.push({ t0: t, t1: 1e9, a: pos, b: pos, state, held: k, at: t, end: does }); break; }
            last[k] = leave;
            legs.push({ t0: t, t1: leave, a: pos, b: pos, state }); t = leave;
            if (does === 'tag' || does === 'break') {
                state = does === 'tag' ? 'tag' : 'broken';
                const out = tall ? [pos[0] + exit, pos[1]] : [pos[0] + off[0] * 0.4, pos[1] + exit];
                legs.push({ t0: t, t1: t + exit / (speed * 0.75), a: pos, b: out, state, since: t }); gone = true;
            } else if (does === 'arm') { state = 'danger'; legs.push({ t0: t, t1: t + 0.01, a: pos, b: pos, state, since: t }); }
        }
        items.push({ i, legs });
    }
    const armed = items.map((it) => it.legs.find((l) => l.state === 'danger')?.t0 ?? 1e9);
    const heldAt = st.map((_, k) => items.map((it) => it.legs.at(-1)).filter((l) => l.held === k).map((l) => l.at).sort((a, b) => a - b));
    return (t) => {
        // the way they travel: a soft channel, and one leading out where they are thrown out
        const line = (a, b, w, c) => { g.strokeStyle = c; g.lineWidth = w; g.lineCap = 'round'; g.beginPath(); g.moveTo(...a); g.lineTo(...b); g.stroke(); };
        const grow = ease(t / 1.4), end = st[n - 1].p;
        const tip = [mix(from[0], end[0], grow), mix(from[1], end[1], grow)];
        line(from, tip, 178 * U, alpha(C.slate, 0.35)); line(from, tip, 150 * U, alpha(C.bg0, 0.9));
        st.forEach((x) => { const o = x.ev.find((e) => /^(tag|break)$/.test(e.does)); if (!o) return; const k = on(t, o.t, 0.8), q = tall ? [x.p[0] + exit * k, x.p[1]] : [x.p[0], x.p[1] + exit * k]; if (k > 0) { line(x.p, q, 178 * U, alpha(C.slate, 0.35 * k)); line(x.p, q, 150 * U, alpha(C.bg0, 0.9 * k)); } });
        line(from, tip, 150 * U, alpha(C.bg0, 0.55));
        st.forEach((x, k) => {
            const e = x.ev.filter((v) => v.t <= t).at(-1), born = pop(t, 0.25 + k * 0.22, 0.8);
            const act = e ? on(t, e.t, 0.5) * (0.7 + 0.3 * Math.sin((t - e.t) * 3)) : 0;
            const off = e?.does === 'off' ? on(t, e.t, 0.6) : 0;
            const harm = e?.does === 'hit' ? clamp(heldAt[k].filter((h) => h <= t).length / 10) : 0;
            const late = e?.does === 'hit' ? heldAt[k].filter((h) => h <= t).at(-1) : null;
            const j = late != null ? shake(t, late, 0.45) * 9 * U : 0;
            const c = col(col(C.dim, '#7f93a5', act * (1 - off)), C.coral, harm * 0.85);
            icon(x.icon, x.p[0] + j, x.p[1], size * born * (1 + 0.03 * act), col(c, C.slate, off * 0.8), { a: born, glow: 50 * act * (1 - off), glowColor: harm > 0.1 ? C.coral : /^(arm)$/.test(e?.does) ? C.coral : C.teal });
        });
        for (const { i, legs } of items) {
            const l = legs.find((v) => t >= v.t0 && t < v.t1) || (t >= legs.at(-1).t1 ? null : undefined);
            if (!l) continue;
            const x = l.t1 > 1e8 ? 0 : clamp((t - l.t0) / Math.max(0.01, l.t1 - l.t0));
            const wob = [Math.sin(t * 2.1 + i) * 9 * U, Math.cos(t * 1.7 + i * 2) * 9 * U];
            const out = l.state === 'tag' || l.state === 'broken' ? x : 0;
            thing(s.thing, i * 31, mix(l.a[0], l.b[0], x) + wob[0], mix(l.a[1], l.b[1], x) + wob[1], 33 * U, t, {
                danger: l.state === 'danger' ? on(t, armed[i], 0.35) : 0, tag: l.state === 'tag' ? on(t, l.since, 0.3) : 0,
                broken: l.state === 'broken' ? on(t, l.since, 0.6) : 0, a: (1 - ease((out - 0.55) / 0.4)) * (l.end === 'hit' ? 1 - on(t, l.at + 0.9, 0.8) : 1) });
        }
        // what joins in at an event (the pepper beside the liver), and the number said there
        for (const e of s.events) {
            const p = st[e.at].p, k = pop(t, e.t - 0.25, 0.7);
            const side = size * 0.52;
            if (e.with && k > 0) { g.save(); g.shadowColor = 'rgba(0,0,0,.5)'; g.shadowBlur = 24 * U; g.fillStyle = '#26333e'; g.beginPath(); g.arc(p[0] + side, p[1] - side - (1 - k) * 160 * U, 86 * U * Math.min(1, k), 0, 7); g.fill(); g.restore(); icon(e.with, p[0] + side, p[1] - side - (1 - k) * 160 * U, 112 * U * k, C.gold); }
            if (e.show) figure(e.show, tall ? p[0] : p[0], p[1] - size * 0.5 - (tall ? 30 : 96) * U, 104 * U, t, e.showAt ?? e.t);
        }
    };
};

// MEET: two things kept apart; the wall breaks, they mix, the blow travels to a target, the target answers
// { a, b, by, target, makes, t: { breaks, burst, hit, makes } }
KIND.meet = (s) => {
    const c = tall ? [W * 0.5, H * 0.32] : [W * (s.target ? 0.31 : 0.5), H * 0.5], R = Math.min(330 * U, W * 0.36);
    const T = tall ? [W * 0.5, H * 0.72] : [W * 0.76, H * 0.5], q = s.t, M = 26;
    const pan = (t) => (s.target ? ease((t - q.hit - 0.6) / 2.2) : 0);
    const inRoom = (i, side, t) => { const a = rnd(i * 3) * 7 + t * (0.25 + rnd(i) * 0.3) * (i % 2 ? 1 : -1), d = 0.28 + 0.5 * rnd(i * 3 + 1); return [c[0] + side * R * 0.45 + Math.cos(a) * d * R * 0.46, c[1] + Math.sin(a) * d * R * 0.95]; };
    return (t) => {
        const br = on(t, q.breaks, 0.5), mixd = on(t, q.breaks + 0.3, 1.8), burst = q.burst, born = pop(t, 0.1, 0.9), k = shake(t, q.breaks, 0.5) * 8 * U;
        const go = pan(t), alone = s.target ? 1 - ease((t - (q.hit - 3.2)) / 1.6) : 0;
        g.save(); g.translate(W / 2, H / 2); g.scale(1 + 0.28 * go, 1 + 0.28 * go); g.translate(-W / 2 - (T[0] - W / 2) * go - (c[0] - W / 2) * alone, -H / 2 - (T[1] - H / 2) * go - (c[1] - H / 2) * alone);
        g.save(); g.translate(k, 0); g.globalAlpha = 1 - 0.75 * go;
        g.save(); g.globalAlpha *= born; g.fillStyle = alpha(C.slate, 0.35); g.strokeStyle = col('#4b6072', C.coral, on(t, burst, 0.4) * 0.8); g.lineWidth = 9 * U;
        g.beginPath(); g.arc(...c, R * born, 0, 7); g.fill(); g.stroke(); g.restore();
        // the wall between the rooms, falling to pieces when it is bitten
        for (let i = 0; i < 9; i++) { const y = c[1] - R + (R * 2 * (i + 0.5)) / 9; g.save(); g.globalAlpha *= born * (1 - br); g.translate(c[0] + (rnd(i + 40) - 0.5) * 260 * U * br, y + br * br * 120 * U); g.rotate((rnd(i) - 0.5) * 4 * br); g.fillStyle = C.ink; g.fillRect(-5 * U, (-R / 9) * 0.92, 10 * U, ((R * 2) / 9) * 0.92); g.restore(); }
        const fire = (i) => burst + rnd(i * 11) * 1.6;
        for (let i = 0; i < M; i++) for (const side of [-1, 1]) {
            const p = inRoom(i * 2 + (side > 0 ? 1 : 0), side, t), z = inRoom(i * 2 + (side > 0 ? 1 : 0), side * (rnd(i * 17) - 0.45) * 1.6, t);
            const d = on(t, fire(i), 0.25);
            thing(side < 0 ? s.a : s.b, i * 13 + side, mix(p[0], z[0], mixd), mix(p[1], z[1], mixd), 22 * U * born, t, { color: side < 0 ? C.gold : '#8fb7d9', danger: d, a: born * (1 - on(t, Math.max(fire(i) + 2.4, s.target ? q.hit + 0.4 + rnd(i) : 0), 1)) });
        }
        g.restore();
        if (s.by) { const x = on(t, q.breaks - 1.1, 1), away = on(t, q.breaks + 1.0, 0.9); icon(s.by, mix(c[0] - (tall ? 0 : 1) * W * 0.4, c[0] - R * 0.98, x) - away * 90 * U, c[1] - R * (tall ? 1.05 : 0.72) - (1 - x) * 120 * U, 170 * U, C.ink, { a: x * (1 - away), rot: Math.sin(t * 14) * 0.06 * (1 - away) }); }
        // the blow: rings that travel on
        for (let w = 0; w < Math.max(7, s.target ? Math.ceil((q.hit - burst) / 0.95) + 2 : 0); w++) { const x = (t - burst - (w < 4 ? w * 0.55 : 1.65 + (w - 3) * 0.95)) / 1.9; if (x > 0 && x < 1) { g.strokeStyle = alpha(C.coral, 0.75 * (1 - x) ** 1.3); g.lineWidth = (10 - 6 * x) * U; g.beginPath(); g.arc(...c, R * (0.6 + 2.3 * x), 0, 7); g.stroke(); } }
        if (!s.target) { g.restore(); return; }
        const hit = on(t, q.hit, 0.4), j = t > q.hit ? Math.sin((t - q.hit) * 22) * 0.13 * Math.exp(-(t - q.hit) * 0.35) : 0;
        const calm = s.makes ? on(t, q.makes, 1.2) : 0, tb = pop(t, Math.max(0.5, q.hit - 2.6), 0.9);
        icon(s.target, T[0], T[1], 300 * U * tb * (1 + 0.05 * hit), col(col(C.dim, C.coral, hit * 0.9), C.teal, calm), { a: tb, rot: j, glow: 60 * hit, glowColor: calm > 0.5 ? C.teal : C.coral });
        if (s.makes) for (let i = 0; i < 12; i++) { const at = q.makes + i * 0.22, x = pop(t, at, 0.7); if (x <= 0) continue; const a = -Math.PI / 2 + (i * Math.PI * 2) / 12 + (t - q.makes) * 0.12, d = mix(90, 262, ease((t - at) / 1.1)) * U; icon(s.makes, T[0] + Math.cos(a) * d, T[1] + Math.sin(a) * d, 84 * U * x, C.teal, { glow: 12 }); }
        g.restore();
    };
};

// SHARE: so many out of so many — groups: [{ of, lit, t }]
KIND.share = (s) => {
    const n = s.groups.length;
    const boxes = s.groups.map((q, k) => (tall ? { x: W * 0.12, y: H * (0.14 + (0.74 * k) / n), w: W * 0.76, h: (H * 0.66) / n } : { x: W * (0.07 + (0.88 * k) / n), y: H * 0.16, w: (W * 0.8) / n, h: H * 0.68 }));
    const plan = s.groups.map((q, k) => {
        const b = boxes[k], num = 190 * U, h = b.h - num;
        let best = null;
        for (let c = 1; c <= q.of; c++) { const r = Math.ceil(q.of / c), z = Math.min(b.w / c, h / r, 230 * U); if (!best || z > best.z + 0.5) best = { c, r, z }; }
        return { ...q, ...best, b, num };
    });
    return (t) => plan.forEach((q) => {
        const x0 = q.b.x + (q.b.w - q.c * q.z) / 2, y0 = q.b.y + q.num + (q.b.h - q.num - q.r * q.z) / 2;
        const born0 = Math.max(0.1, q.t - 1.6), lit = clamp((t - q.t) / Math.min(1.6, 0.35 * q.lit), 0, 1) * q.lit;
        for (let i = 0; i < q.of; i++) {
            const row = Math.floor(i / q.c), inRow = row === q.r - 1 ? q.of - row * q.c : q.c, x = x0 + ((q.c - inRow) * q.z) / 2 + ((i % q.c) + 0.5) * q.z, y = y0 + (row + 0.5) * q.z;
            const b = pop(t, born0 + (i * 0.7) / q.of, 0.5), l = i < q.lit ? clamp(lit - i) : 0;
            icon(s.icon || 'user', x, y, q.z * 0.94 * b * (1 + 0.06 * Math.sin(l * Math.PI)), col(C.slate, C.gold, l), { a: b, glow: 34 * l });
        }
        const a = on(t, q.t, 0.5);
        if (a > 0) { g.save(); g.globalAlpha = a; text(`${Math.max(1, Math.round(lit))} / ${q.of}`, q.b.x + q.b.w / 2, q.b.y + q.num * 0.45, 132 * U, C.gold); g.restore(); }
    });
};

// SCALE: quantities drawn to scale — items: [{ value, show, icon, t, base? }]
KIND.scale = (s) => {
    const n = s.items.length, max = Math.max(...s.items.map((x) => x.value)), base = H * (tall ? 0.72 : 0.76), top = H * (tall ? 0.24 : 0.2), w = Math.min(230 * U, (W * 0.6) / n);
    return (t) => {
        g.fillStyle = alpha(C.dim, 0.7 * ease(t / 0.8)); g.fillRect(W * 0.5 - W * 0.4 * ease(t / 1.2), base, W * 0.8 * ease(t / 1.2), 5 * U);
        s.items.forEach((q, i) => {
            const x = W * (0.5 + (0.72 * (i + 0.5 - n / 2)) / n), k = clamp((t - q.t) / 1.5), up = 1 - (1 - k) ** 3, h = Math.max(6 * U, ((base - top) * q.value) / max) * up, c = q.base ? '#7f93a5' : q.bad ? C.coral : C.gold;
            // what one expects of it, before the voice says what it really is: a dashed outline that rises and is let go
            if (q.guess) {
                const u = on(t, q.guess.t, 1.3), gone = on(t, q.t, 0.9), gh = ((base - top) * q.guess.value) / max * u;
                if (u > 0 && gone < 1) { g.save(); g.globalAlpha *= (1 - gone) * (0.75 + 0.25 * Math.sin(t * 3.5)); g.strokeStyle = C.dim; g.lineWidth = 7 * U; g.setLineDash([26 * U, 18 * U]); g.lineDashOffset = -t * 40 * U; g.beginPath(); g.roundRect(x - w / 2, base - gh, w, gh, [Math.min(16 * U, gh / 2), Math.min(16 * U, gh / 2), 0, 0]); g.stroke(); text('?', x, base - gh * 0.5, 120 * U * u, C.dim, { a: u }); g.restore(); }
            }
            if (k > 0) {
                const gr = g.createLinearGradient(0, base - h, 0, base); gr.addColorStop(0, c); gr.addColorStop(1, alpha(c, 0.25));
                g.save(); g.shadowColor = alpha(c, 0.7); g.shadowBlur = 40 * U; g.fillStyle = gr; g.beginPath(); g.roundRect(x - w / 2, base - h, w, h, [Math.min(16 * U, h / 2), Math.min(16 * U, h / 2), 0, 0]); g.fill(); g.restore();
                if (q.show) figure(q.show, x, base - h - 72 * U, 92 * U, t, q.t, c);
            }
            if (q.icon) icon(q.icon, x, base + 96 * U, 130 * U * pop(t, Math.max(0.2, (q.guess ? q.guess.t - 2 : q.t - 0.9) - i * 0.1)), C.ink);
        });
    };
};
// a number that counts up to what the voice says ("+2000 %", "$38 M")
function figure(show, x, y, size, t, at, color = C.gold) {
    const a = on(t, at, 0.35); if (a <= 0) return;
    const k = 1 - (1 - clamp((t - at) / 1.3)) ** 3;
    const s = String(show).replace(/\d[\d\u202f]*([.,]\d+)?/, (m) => { const v = Number(m.replace(/\u202f/g, '').replace(',', '.')), dec = (m.split(/[.,]/)[1] || '').length; const z = (v * k).toFixed(dec); return v >= 10000 ? z.replace(/\B(?=(\d{3})+(?!\d))/g, '\u202f') : z; });
    text(s, x, y, size * (0.9 + 0.1 * a), color, { a });
}

// LOOP: round and round between two places, until something catches it on the way and carries it out
// { a, b, thing, with?, danger, back, grab? }
KIND.loop = (s) => {
    const A = tall ? [W * 0.5, H * 0.24] : [W * 0.25, H * 0.43], B = tall ? [W * 0.5, H * 0.6] : [W * 0.72, H * 0.43], size = 330 * U, N = 16, turn = 5.2;
    const bow = tall ? [250 * U, 0] : [0, 235 * U], down = tall ? H * 0.55 : H * 0.75;
    // u 0→1: there over the top, 1→2: back underneath
    const way = (u) => { const go = u < 1, x = ease(go ? u : u - 1), p = go ? A : B, q = go ? B : A, k = Math.sin(Math.PI * x) * (go ? -1 : 1); return [mix(p[0], q[0], x) + bow[0] * k, mix(p[1], q[1], x) + bow[1] * k]; };
    const path = (from, to, a) => { if (a <= 0) return; g.strokeStyle = alpha(C.slate, 0.6 * a); g.lineWidth = 96 * U; g.lineCap = 'round'; g.lineJoin = 'round'; g.beginPath(); for (let i = 0; i <= 30; i++) { const p = way(from + ((to - from) * i * a) / 30); if (i) g.lineTo(...p); else g.moveTo(...p); } g.stroke(); };
    const early = s.back <= 0.01;
    const items = Array.from({ length: N }, (_, i) => {
        const t0 = 0.6 + (i * turn) / N + (rnd(i) - 0.5) * 0.15;          // when it leaves A
        const wait = early ? 0 : Math.max(0, s.back + (i * turn) / N - (t0 + turn / 2));   // it stays at B until the voice sends them back, one after another
        let out = null;
        if (s.grab != null) { let k = 0; const at = () => t0 + turn / 2 + wait + k * turn; while (at() < s.grab + 0.4) k++; out = at() + rnd(i * 3) * 0.3; }
        return { i, t0, wait, out };
    });
    return (t) => {
        path(0, 1, ease(t / 1.2)); path(1, 1.9999, early ? ease((t - 0.4) / 1.2) : on(t, s.back - 0.3, 1.1));
        const leave = s.grab != null ? on(t, s.grab, 0.9) : 0;
        if (leave > 0) { g.strokeStyle = alpha(C.teal, 0.2 * leave); g.lineWidth = 120 * U; g.lineCap = 'round'; g.beginPath(); g.moveTo(...B); g.lineTo(B[0], B[1] + down * leave); g.stroke(); }
        icon(s.a, ...A, size * pop(t, 0.1, 0.8), col(C.dim, '#7f93a5', 0.5 + 0.5 * Math.sin(t * 2)));
        icon(s.b, ...B, size * pop(t, 0.3, 0.8), col(C.dim, C.teal, leave * 0.45), { glow: 45 * leave, glowColor: C.teal });
        for (const { i, t0, wait, out } of items) {
            if (t < t0) continue;
            let x = t - t0, p, a = Math.min(1, x / 0.3), carried = 0;
            if (out != null && t >= out) { const k = (t - out) / 2.6; carried = Math.min(1, k * 4); p = [B[0] + (rnd(i * 5) - 0.5) * 60 * U, B[1] + down * k * k]; a = 1 - clamp((k - 0.8) / 0.2); }
            else {
                if (x > turn / 2) x = Math.max(turn / 2, x - wait);
                p = way(((x / turn) * 2) % 2);
                if (x <= turn / 2 + 1e-6 && t > t0 + turn / 2) p = [B[0] + Math.sin(t * 1.4 + i * 2) * 70 * U, B[1] + Math.cos(t * 1.1 + i * 3) * 70 * U];
            }
            if (a <= 0) continue;
            p = [p[0] + (rnd(i * 7) - 0.5) * 34 * U, p[1] + (rnd(i * 9) - 0.5) * 34 * U];
            if (carried && s.with) icon(s.with, p[0], p[1], 120 * U * pop(carried, 0, 1), C.ink, { a });
            thing(s.thing, i * 31, p[0], p[1] - (carried ? 34 * U : 0), 32 * U, t, { danger: s.danger ? 1 : 0, a });
        }
    };
};

// SET: the few things the story stands on, lit one by one as they are named, put out as they are taken away
// items: [{ icon, t, off? }]
KIND.set = (s) => {
    const n = s.items.length, size = Math.min(330 * U, (tall ? H * 0.6 : W * 0.7) / n), P = (k) => (tall ? [W * 0.5, H * (0.14 + (0.72 * (k + 0.5)) / n)] : [W * (0.08 + (0.84 * (k + 0.5)) / n), H * 0.47]);
    return (t) => s.items.forEach((q, k) => {
        const [x, y] = P(k), born = pop(t, 0.2 + k * 0.2, 0.8), lit = pop(t, q.t, 0.6), off = q.off != null ? on(t, q.off, 0.45) : 0, live = Math.min(1, lit) * (1 - off);
        const r = size * 0.72 * born;
        g.save(); g.globalAlpha = born; g.fillStyle = alpha(C.slate, 0.4); g.strokeStyle = col(C.slate, off > 0.02 ? C.coral : C.gold, Math.max(live, off * 0.8)); g.lineWidth = 7 * U;
        if (live > 0) { g.shadowColor = C.gold; g.shadowBlur = 55 * U * live; }
        g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); g.stroke(); g.restore();
        icon(q.icon, x + shake(t, q.off ?? 1e9, 0.5) * 9 * U, y, size * 0.82 * born * (1 + 0.1 * Math.sin(clamp((t - q.t) / 0.6) * Math.PI)), col(C.dim, C.gold, live), { a: 1 - 0.35 * off });
        if (off > 0) { const d = r * 0.71; g.save(); g.strokeStyle = C.coral; g.lineWidth = 16 * U; g.lineCap = 'round'; g.beginPath(); g.moveTo(x - d, y - d); g.lineTo(x - d + 2 * d * off, y - d + 2 * d * off); g.stroke(); g.restore(); }
    });
};

// ZOOM: deeper and deeper — levels: [{ icon, t }]
KIND.zoom = (s) => {
    const n = s.levels.length;
    return (t) => {
        for (let k = 0; k < n; k++) {
            const q = s.levels[k], nx = s.levels[k + 1], into = nx ? ease((t - (nx.t - 1.0)) / 1.7) : 0, here = k ? ease((t - (q.t - 0.5)) / 1.3) : pop(t, 0.1, 0.9);
            if (here <= 0 || into >= 1) continue;
            const z = (k ? 0.12 + 0.88 * here : here) * (1 + into ** 2 * 7), a = Math.min(here, 1) * (1 - into ** 1.4);
            // (the circle of light the eye goes through)
            g.save(); g.globalAlpha = a; const r = 430 * U * z, gr = g.createRadialGradient(W / 2, H / 2, r * 0.1, W / 2, H / 2, r); gr.addColorStop(0, alpha(k === n - 1 ? C.gold : C.dim, 0.35)); gr.addColorStop(0.92, alpha(C.slate, 0.35)); gr.addColorStop(1, alpha(C.slate, 0)); g.fillStyle = gr; g.beginPath(); g.arc(W / 2, H / 2, r, 0, 7); g.fill();
            g.strokeStyle = alpha(C.ink, 0.35); g.lineWidth = 3 * U; g.beginPath(); g.arc(W / 2, H / 2, r * 0.93, 0, 7); g.stroke(); g.restore();
            icon(q.icon, W / 2, H / 2, 470 * U * z, k === n - 1 ? C.gold : C.ink, { a, rot: Math.sin(t * 0.7) * 0.02, glow: k === n - 1 ? 40 : 0 });
        }
    };
};

// GAUGE: the needle says one thing, the store holds another. A thing everybody knows first (a: a car), then what it explains (b: the liver).
// t: full (the store is seen to be full), empty (the needle falls), still (the thing stands, unused), add (more is poured in), swap (a → b),
// drain (what comes makes the needle fall again), store (the store is still full), key (what should open it), turn (what comes changes
// into `by`), jam (which holds the key). Any but full and empty may be missing.
KIND.gauge = (s) => {
    const T = s.t, has = (k, t) => T[k] != null && t >= T[k], k01 = (k, t, d = 0.8) => (T[k] == null ? 0 : on(t, T[k], d));
    const cx = tall ? W * 0.5 : W * 0.24, cy = tall ? H * 0.24 : H * 0.53, R = 250 * U;                 // the dial
    const bx = tall ? W * 0.5 : W * 0.595, by = tall ? H * 0.7 : H * 0.66, bw = 620 * U, bh = 330 * U;   // the store
    const top = by - bh / 2, ix = bx, iy = top - 165 * U, lx = bx + bw / 2, ly = by + bh * 0.12;       // the thing over it, its tap
    const lineTo = (a, b, w, c) => { g.strokeStyle = c; g.lineWidth = w; g.lineCap = 'round'; g.beginPath(); g.moveTo(...a); g.lineTo(...b); g.stroke(); };
    const box = (x, y, w, h, r) => { g.beginPath(); g.roundRect(x - w / 2, y - h / 2, w, h, r); };
    return (t) => {
        const show = ease(t / 0.9), sw = k01('swap', t, 1.1);
        // the needle: full, falls to empty; the new thing starts full and falls once more; a tremble at the bottom
        let v = 0.93;
        const drop = (at, d) => { const x = clamp((t - at) / d); return ease(x); };
        if (has('empty', t)) v = mix(0.93, 0.05, drop(T.empty, 1.3));
        if (has('swap', t)) v = mix(0.05, 0.93, ease((t - T.swap) / 1.1));
        if (has('drain', t)) v = mix(0.93, 0.05, drop(T.drain + 0.6, 2.2));
        const low = clamp((0.3 - v) / 0.2), blink = low * (0.55 + 0.45 * Math.sin(t * 5));
        v += low * 0.012 * Math.sin(t * 11);
        g.save(); g.globalAlpha *= show;
        // --- the dial
        const ang = (x) => Math.PI + x * Math.PI;   // empty at the left, full at the right
        g.fillStyle = alpha(C.bg0, 0.95); g.beginPath(); g.arc(cx, cy, R * 1.22, 0, 7); g.fill();
        g.strokeStyle = alpha(C.slate, 0.9); g.lineWidth = 10 * U; g.beginPath(); g.arc(cx, cy, R * 1.22, 0, 7); g.stroke();
        g.lineCap = 'butt';
        for (let i = 0; i < 40; i++) { const x = i / 40; g.strokeStyle = x < 0.18 ? col(C.slate, C.coral, 0.6 + 0.4 * blink) : alpha(C.dim, 0.9); g.lineWidth = 26 * U; g.beginPath(); g.arc(cx, cy, R * 0.98, ang(x) + 0.008, ang(x + 1 / 40) - 0.008); g.stroke(); }
        for (let i = 0; i <= 4; i++) { const a = ang(i / 4), q = [Math.cos(a), Math.sin(a)]; lineTo([cx + q[0] * R * 0.74, cy + q[1] * R * 0.74], [cx + q[0] * R * 0.86, cy + q[1] * R * 0.86], (i % 4 ? 5 : 10) * U, C.ink); }
        const a = ang(v), q = [Math.cos(a), Math.sin(a)];
        g.save(); g.shadowColor = 'rgba(0,0,0,.6)'; g.shadowBlur = 18 * U; lineTo([cx - q[0] * R * 0.16, cy - q[1] * R * 0.16], [cx + q[0] * R * 0.84, cy + q[1] * R * 0.84], 13 * U, col(C.ink, C.coral, low)); g.restore();
        ball(cx, cy, 30 * U, C.slate);
        const lamp = col(C.dim, C.coral, blink);
        icon(s.unit || 'gas_pump', cx, cy + R * 0.62, 120 * U, lamp, { a: 1 - sw, glow: 40 * blink }); icon(s.unitB || 'lightning', cx, cy + R * 0.62, 120 * U, lamp, { a: sw, glow: 40 * blink });
        // --- the store: full all the time, and more
        const more = T.add == null ? 0 : ease((t - T.add) / 2.6) * 0.1, keep = T.store == null ? 0 : on(t, T.store, 0.5) * (1 - on(t, T.store + 2.2, 1)), seen = on(t, T.full, 0.5) * (1 - on(t, T.full + 1.6, 1)), lit = Math.max(keep, seen);
        const level = 0.86 + more;
        box(bx, by, bw, bh, 46 * U); g.fillStyle = alpha(C.bg1, 0.9); g.fill();
        g.save(); box(bx, by, bw - 26 * U, bh - 26 * U, 36 * U); g.clip();
        const ty = by + bh / 2 - (bh - 26 * U) * level, gr = g.createLinearGradient(0, ty, 0, by + bh / 2);
        gr.addColorStop(0, col(C.gold, '#ffffff', 0.12 + 0.25 * lit)); gr.addColorStop(1, col(C.gold, '#000000', 0.38 - 0.2 * lit)); g.fillStyle = gr;
        g.beginPath(); g.moveTo(bx - bw, by + bh); for (let x = -bw / 2; x <= bw / 2 + 1; x += bw / 40) g.lineTo(bx + x, ty + Math.sin(x / (70 * U) + t * 2) * 6 * U); g.lineTo(bx + bw, by + bh); g.fill(); g.restore();
        g.save(); if (lit > 0) { g.shadowColor = C.gold; g.shadowBlur = 60 * U * lit; } box(bx, by, bw, bh, 46 * U); g.strokeStyle = col(C.slate, C.gold, lit * 0.8); g.lineWidth = 12 * U; g.stroke(); g.restore();
        // --- what stands over it
        const still = k01('still', t, 0.9) * (1 - sw), size = 300 * U;
        icon(s.a, ix + shake(t, T.still ?? -9, 0.9) * 8 * U, iy, size, col(C.teal, C.dim, still), { a: (1 - sw) * (1 - 0.25 * still) }); icon(s.b, ix, iy, size * (0.9 + 0.1 * sw), col(C.teal, C.dim, 0.35 * k01('drain', t, 3)), { a: sw });
        // more fuel is poured in, though there is no room
        if (T.add != null) for (let i = 0; i < 12; i++) { const u = (t - T.add - i * 0.24) / 0.8; if (u > 0 && u < 1 && !has('swap', t)) icon(s.pour || (s.unit ? s.unit : 'drop'), bx - bw * 0.38 + (rnd(i) - 0.5) * 40 * U, mix(top - 270 * U, ty, u * u), 84 * U, C.gold, { a: Math.min(1, u * 6) }); }
        if (T.add != null) { const k = pop(t, T.add - 0.3, 0.5) * (1 - sw); icon(s.unit || 'gas_pump', bx - bw * 0.38, top - 340 * U, 150 * U * k, C.gold, { a: k }); }
        // what comes: into the thing, and its needle falls
        if (T.drain != null) for (let i = 0; i < 26; i++) { const u = (t - T.drain - i * 0.42) / 1.5, stop = T.turn ?? 1e9; if (u > 0 && u < 1 && T.drain + i * 0.42 < stop) icon(s.with || 'cube', mix(tall ? W * 0.1 : W + 60 * U, ix, u), mix(iy - 210 * U, iy, u * u) + (rnd(i) - 0.5) * 60 * U, 62 * U * (1 - 0.6 * clamp((u - 0.75) / 0.25)), C.ink, { rot: u * 3 + i, a: 1 - clamp((u - 0.85) / 0.15) }); }
        // --- the tap of the store, the key that should open it, and what holds the key
        if (T.key != null) {
            const k = pop(t, T.key, 0.6), jam = k01('jam', t, 0.7), wait = T.jam == null ? 1e9 : T.jam;
            if (k > 0) {
                g.fillStyle = C.bg0; g.beginPath(); g.arc(lx, ly, 84 * U * k, 0, 7); g.fill(); g.strokeStyle = col(C.slate, C.coral, jam); g.lineWidth = 9 * U; g.stroke();
                icon('lock', lx, ly, 100 * U * k, col(C.ink, C.coral, jam));
                // (the key comes to the lock, tries, and is pushed away)
                const go = ease((t - T.key - 0.5) / 1.4), kx = lx + mix(330, 165, go) * U + (t < wait ? Math.sin(t * 6) * 9 * U * go : 0) + 70 * U * ease((t - wait) / 0.8), ky = ly;
                icon('key', kx, ky, 150 * U * k, col(C.teal, C.dim, jam), { glow: 34 * (1 - jam) });
                if (T.turn != null) { const u = ease((t - T.turn) / Math.max(1, Math.min(2.4, wait - T.turn))), z = pop(t, T.turn, 0.5); if (z > 0) for (let i = 0; i < 5; i++) { const w = clamp(u * 1.35 - i * 0.08), sx = mix(ix + 60 * U, kx + (i - 2) * 34 * U, w), sy = mix(iy + 20 * U, ky + ((i % 2) * 46 - 24) * U, w * w); icon(s.by || 'drop', sx, sy, 78 * U * z, C.coral, { glow: 16 }); } }
            }
        }
        g.restore();
    };
};

// the two halves of one thing: a six-cornered and a five-cornered piece
const poly = (n, x, y, r, c, o = {}) => {
    if (r <= 0.5) return;
    g.save(); g.globalAlpha *= o.a ?? 1; g.translate(x, y); g.rotate(o.rot || 0);
    if (o.glow) { g.shadowColor = c; g.shadowBlur = o.glow * U; }
    g.beginPath(); for (let i = 0; i < n; i++) { const a = -Math.PI / 2 + (i * Math.PI * 2) / n; g.lineTo(Math.cos(a) * r, Math.sin(a) * r); } g.closePath();
    const gr = g.createLinearGradient(0, -r, 0, r); gr.addColorStop(0, col(c, '#ffffff', 0.2)); gr.addColorStop(1, col(c, '#000000', 0.25));
    g.fillStyle = gr; g.lineJoin = 'round'; g.lineWidth = r * 0.22; g.strokeStyle = col(c, '#ffffff', 0.12); g.stroke(); g.fill(); g.restore();
};
const piece = (k, ...a) => poly(k ? 5 : 6, ...a);
const pair = (x, y, r, open, lit) => {     // the two halves, joined
    const d = r * mix(0.55, 1.28, open);
    g.save(); g.globalAlpha *= open; g.strokeStyle = C.dim; g.lineWidth = 12 * U * (r / (130 * U)); g.beginPath(); g.moveTo(x - d, y); g.lineTo(x + d, y); g.stroke(); g.restore();
    piece(0, x - d, y, r, C.ink, { a: open }); piece(1, x + d, y, r * 1.04, C.gold, { a: open, glow: 46 * lit });
};

// SPLIT: one thing that is two halves. First one half alone goes into the organ and nothing happens, then the other
// and the organ fills; then the whole thing opens, and the harmful half is seen inside it, and inside others too.
// t: { calm, harm, whole, also: [t…] }, into (organ), whole (icon), also: [icon…], show: the share, as said
KIND.split = (s) => {
    const T = s.t, also = s.also || [];
    const ox = tall ? W * 0.5 : W * 0.66, oy = tall ? H * 0.56 : H * 0.52;
    return (t) => {
        const show = ease(t / 0.8), whole = on(t, T.whole - 0.5, 0.9);
        const fill = t < T.harm ? 0 : ease((t - T.harm - 1) / 2.8);
        // --- the organ, and what comes into it
        if (whole < 1) {
            g.save(); g.globalAlpha *= show * (1 - whole);
            const size = 520 * U * (1 + 0.13 * fill) * (1 + 0.012 * Math.sin(t * 2.4));
            icon(s.into, ox, oy, size, col(C.slate, C.coral, 0.75 * fill), { glow: 40 * fill });
            for (let i = 0; i < 22; i++) { const u = clamp(fill * 1.25 * 22 - i); if (u > 0) { const a = rnd(i) * 7, d = Math.sqrt(rnd(i + 50)); icon('drop', ox - size * 0.08 + Math.cos(a) * d * size * 0.25, oy - size * 0.03 + Math.sin(a) * d * size * 0.17, 74 * U * u, C.gold, { glow: 14 }); } }
            for (const k of [0, 1]) {
                const from = k ? T.harm : T.calm, to = k ? T.whole - 1 : T.harm - 0.7;
                for (let i = 0; i < 40; i++) { const b = from + i * 0.36, u = (t - b) / 1.7; if (b > to || u <= 0 || u >= 1) continue; const q = clamp((u - 0.8) / 0.2);
                    const x = tall ? ox + (rnd(i) - 0.5) * 120 * U : mix(-60 * U, ox - size * 0.2, u), y = tall ? mix(-60 * U, oy - size * 0.2, u) : oy + (rnd(i + 9) - 0.5) * 130 * U * (1 - u * 0.5);
                    piece(k, x, y, 52 * U * (1 - 0.6 * q), k ? C.gold : C.ink, { rot: u * 2 + i, a: 1 - q, glow: k ? 20 : 0 }); }
            }
            g.restore();
        }
        // --- the whole thing opens into its halves
        if (whole > 0) {
            const many = also.length ? on(t, T.also[0] - 0.4, 0.9) : 0;
            const x = W * 0.5, y = tall ? H * mix(0.42, 0.26, many) : H * mix(0.5, 0.33, many), r = 150 * U * mix(1, 0.72, many);
            const open = ease((t - T.whole - 0.9) / 1.1), lit = on(t, T.whole + 1.7, 0.6) * (0.8 + 0.2 * Math.sin(t * 3));
            icon(s.whole || 'cube', x, y, 380 * U * pop(t, T.whole - 0.3, 0.7) * (1 - 0.3 * open), C.ink, { a: 1 - open });
            pair(x, y, r, open, lit);
            if (s.show) text(s.show, x + r * 1.28, y + r * 1.75, 104 * U * mix(1, 0.8, many), C.gold, { a: on(t, T.whole + 1.7, 0.5) });
            also.forEach((q, i) => {
                const a = pop(t, T.also[i], 0.6), n = also.length, qx = tall ? W * 0.5 : W * (0.5 + (i - (n - 1) / 2) * 0.36), qy = tall ? H * (0.52 + 0.2 * i) : H * 0.76;
                if (a <= 0) return;
                icon(q, qx - 190 * U, qy, 210 * U * a, C.ink, { a: clamp(a) }); pair(qx + 90 * U, qy, 62 * U * clamp(a), on(t, T.also[i] + 0.3, 0.6), on(t, T.also[i] + 0.8, 0.5));
            });
        }
    };
};

// BODIES: the same amount comes into two slim people and is put away in two places. One grows all over, under the skin:
// arms, hips, seat, legs. The other keeps thin arms and legs, and only the belly grows, from the inside, around the organs.
// whole? opens into its halves first, and each half goes to its own body (also?: what else it is in)
// t: { whole?, also: [], feed?, skin, liver?, organs }
// half an outline, from the top of the neck round the arm and the leg to the crotch, one head high a unit:
// [x slim, x with fat under the skin, x with fat among the organs, y, y with fat]
const FIGURE = [
    [0.2, 0.3, 0.2, 0.86], [0.21, 0.34, 0.21, 1.12], [0.36, 0.52, 0.37, 1.31], [0.68, 0.86, 0.7, 1.43], [0.88, 1.12, 0.92, 1.6], [0.97, 1.3, 1.03, 1.95], [1.03, 1.46, 1.13, 2.4], [1.1, 1.6, 1.24, 2.85], [1.2, 1.7, 1.35, 3.3], [1.27, 1.74, 1.42, 3.62],
    [1.35, 1.82, 1.5, 3.84], [1.36, 1.84, 1.51, 4.08], [1.29, 1.77, 1.44, 4.24], [1.2, 1.66, 1.35, 4.08], [1.13, 1.55, 1.28, 3.74], [1.03, 1.38, 1.18, 3.34], [0.91, 1.17, 1.06, 2.9], [0.82, 1.03, 0.93, 2.45], [0.73, 0.94, 0.79, 2.05],
    [0.67, 0.95, 0.8, 2.3], [0.59, 1.02, 0.94, 2.68], [0.54, 1.1, 1.0, 3.02], [0.58, 1.18, 0.96, 3.36], [0.68, 1.27, 0.82, 3.72], [0.73, 1.3, 0.76, 4.1], [0.7, 1.2, 0.71, 4.55], [0.61, 1.01, 0.61, 5.02], [0.51, 0.8, 0.51, 5.45], [0.53, 0.84, 0.53, 5.9], [0.47, 0.74, 0.47, 6.35], [0.35, 0.52, 0.35, 6.9],
    [0.38, 0.53, 0.38, 7.18], [0.5, 0.65, 0.5, 7.36], [0.42, 0.57, 0.42, 7.45], [0.2, 0.27, 0.2, 7.42], [0.17, 0.2, 0.17, 7.12], [0.19, 0.17, 0.19, 6.85], [0.15, 0.1, 0.15, 6.3], [0.13, 0.07, 0.13, 5.85], [0.18, 0.1, 0.18, 5.42], [0.1, 0.04, 0.1, 4.85], [0.03, 0.02, 0.03, 4.25], [0, 0, 0, 4.06],
];
const person = (M) => {
    // the outline at u (0 slim, 1 heavy), which: 1 under the skin, 2 among the organs; also: how much of that second one remains
    const body = (which, u, open, also = 0) => {
        const h = FIGURE.map((q) => [(mix(q[0], q[which], u) + also * (1 - u) * (q[2] - q[0])) * M, q[3] * M]), l = [...h, ...h.slice(0, -1).map(([x, y]) => [-x, y]).reverse()], p = new Path2D(), n = l.length;
        p.moveTo(...l[0]);
        for (let i = 0; i < n - 1; i++) { const a = l[Math.max(0, i - 1)], b = l[i], c = l[i + 1], d = l[Math.min(n - 1, i + 2)]; p.bezierCurveTo(b[0] + (c[0] - a[0]) / 6, b[1] + (c[1] - a[1]) / 6, c[0] - (d[0] - b[0]) / 6, c[1] - (d[1] - b[1]) / 6, ...c); }
        if (!open) p.closePath();      // (the edge is drawn open at the neck, the head sits on it)
        return p;
    };
    const face = (u) => { const p = new Path2D(), w = mix(0.335, 0.41, u) * M; p.moveTo(0, 0.02 * M); p.bezierCurveTo(w * 0.85, 0.02 * M, w * 1.08, 0.24 * M, w, 0.52 * M); p.bezierCurveTo(w * 0.94, 0.78 * M, w * (0.5 + 0.2 * u), 1.0 * M, 0, 1.01 * M); p.bezierCurveTo(-w * (0.5 + 0.2 * u), 1.0 * M, -w * 0.94, 0.78 * M, -w, 0.52 * M); p.bezierCurveTo(-w * 1.08, 0.24 * M, -w * 0.85, 0.02 * M, 0, 0.02 * M); p.closePath(); return p; };
    // how wide the grown belly is at a height (its side of the outline, armpit to thigh)
    const side = FIGURE.slice(18, 24), waist = (y) => { const i = Math.max(1, side.findIndex((q) => q[3] >= y)), a = side[i - 1], b = side[i]; return mix(a[2], b[2], clamp((y - a[3]) / (b[3] - a[3]))) - 0.1; };
    const slim = body(1, 0), heavy = body(1, 1), organs = [['liver', -0.13, 2.62, 0.62], ['stomach', 0.2, 2.74, 0.42], ['intestine', 0.01, 3.34, 0.66]];
    const pick = (test, n, seed, gap) => { const o = []; for (let i = 0; o.length < n && i < 9000; i++) { const x = (rnd(i + seed) - 0.5) * 3.8 * M, y = (0.1 + rnd(i + seed + 9100) * 7.3) * M; if (test(x, y) && !o.some(([u, v]) => Math.hypot(u - x, v - y) < gap * M)) o.push([x, y]); } return o; };
    g.save(); g.setTransform(1, 0, 0, 1, 0, 0);      // the tests below are in the outline's own measure
    const cells = pick((x, y) => g.isPointInPath(slim, x * 1.06, y) || g.isPointInPath(face(0), x * 1.1, y), 150, 500, 0.13);
    const under = pick((x, y) => g.isPointInPath(heavy, x, y) && !g.isPointInPath(slim, x, y), 420, 11, 0.085);
    const among = pick((x, y) => y > 2.1 * M && y < 3.95 * M && Math.hypot(x / (1.05 * M), (y - 3.02 * M) / M) < 1 && Math.abs(x) < waist(y / M) * M, 150, 900, 0.115).sort((p, q) => Math.hypot(p[0], p[1] - 3 * M) - Math.hypot(q[0], q[1] - 3 * M));
    g.restore();
    return { body, face, slim, organs, cells, under, among };
};
const blob = (x, y, r, a = 1) => { if (r < 0.5) return; const gr = g.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r); gr.addColorStop(0, '#ffe6a3'); gr.addColorStop(0.45, C.gold); gr.addColorStop(1, '#b97a1c'); g.save(); g.globalAlpha *= a; g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); g.restore(); };
KIND.bodies = (s) => {
    const T = s.t, also = s.also || [], first = T.whole != null, M = tall ? W / 7.9 : H * 0.113, top = tall ? H * 0.5 - 3.3 * M : H * 0.985 - 7.5 * M, pace = first ? 2.4 : 1.6;
    const cx = (k) => W * (tall ? (k ? 0.745 : 0.255) : (k ? 0.69 : 0.31)), start = first ? T.feed - 1.3 : 0;
    const { body, face, slim, organs, cells, under, among } = person(M);
    return (t) => {
        const show = first ? on(t, start, 0.9) : ease(t / 0.8);
        // nearer to the organs while the second half does its work, and back to see the two whole people
        const near = first && !tall ? ease((t - T.liver - 0.2) / 2.2) * (1 - ease((t - T.organs - 0.5) / 1.9)) : 0, z = 1 + 0.75 * near;
        g.save(); g.translate(W / 2, H / 2); g.scale(z, z); g.translate(-mix(W / 2, cx(1) - W * 0.05, near), -mix(H / 2, top + 2.5 * M, near));
        for (const k of [0, 1]) {
            if (show <= 0) break;
            const begin = k ? (T.liver ?? T.organs) : (T.feed ?? T.skin), from = k ? T.organs : T.skin, fat = t < from ? 0 : ease((t - from) / pace);
            const lit = first ? on(t, begin - 0.5, 0.8) : 1, x0 = cx(k), wake = k && T.liver != null && t > T.liver ? ease((t - T.liver - 0.9) / 2) : k ? fat : 0;
            const now = body(k ? 2 : 1, fat), head = face(k ? 0.1 * fat : fat);
            g.save(); g.globalAlpha *= show; g.translate(x0, top + (1 - show) * 30 * U);
            // the person: lit from the upper left, a bright edge
            const skinTone = g.createLinearGradient(-1.2 * M, 0, 1.4 * M, 7.5 * M); skinTone.addColorStop(0, col('#22303d', '#4b6a80', lit)); skinTone.addColorStop(1, col('#18222c', '#1f3140', lit));
            g.save(); g.shadowColor = alpha(C.teal, 0.35 * lit); g.shadowBlur = 40 * U; g.fillStyle = skinTone; g.fill(now); g.fill(head); g.restore();
            // under the skin: everything between the slim person and the heavy one
            if (!k && fat > 0) {
                g.save(); const ring = new Path2D(); ring.addPath(now); ring.addPath(slim); g.clip(ring, 'evenodd');
                const gr = g.createLinearGradient(-1.6 * M, 0, 1.6 * M, 0); gr.addColorStop(0, '#d8962c'); gr.addColorStop(0.5, '#f2b544'); gr.addColorStop(1, '#b9781d'); g.fillStyle = gr; g.globalAlpha *= clamp(fat * 4); g.fill(now);
                under.forEach(([x, y], i) => blob(x, y, M * (0.055 + 0.03 * rnd(i + 3)) * (1 + 0.05 * Math.sin(t * 2 + i)), 0.85)); g.restore();
                g.save(); g.globalAlpha *= 0.8 * clamp(fat * 3); g.strokeStyle = '#6d4512'; g.lineWidth = 2.5 * U; g.lineJoin = 'round'; g.stroke(slim); g.restore();
            }
            // every cell burns the first half: small lights all over the body
            if (!k && T.feed != null) for (const [i, [x, y]] of cells.entries()) { const u = on(t, T.feed + 0.5 + rnd(i) * 2.2, 0.5); if (u > 0) { const b = 0.5 + 0.45 * Math.sin(t * (2 + rnd(i + 40) * 3) + i); g.fillStyle = alpha(C.teal, u * b); g.beginPath(); g.arc(x, y, 6.5 * U * u, 0, 7); g.fill(); } }
            // the organs, and what gathers around them
            if (k) among.forEach(([x, y], i) => { const u = clamp(fat * (among.length + 10) - i); if (u > 0) { const q = mix(0.62, 1, fat); blob(x * q, 3 * M + (y - 3 * M) * mix(0.8, 1, fat), M * (0.085 + 0.035 * rnd(i + 3)) * u * (1 + 0.05 * Math.sin(t * 2 + i)), 0.95); } });
            for (const [name, x, y, size] of organs) { const l = k && name === 'liver' ? wake : 0; icon(name, x * M, y * M, size * M * (1 + 0.14 * l), col(col('#2c3d4b', '#8fa6b5', lit * (k ? 1 : 0.55)), C.coral, 0.95 * l), { a: k ? 1 : 0.55, glow: 26 * l }); }
            if (k && wake > 0) for (let i = 0; i < 9; i++) { const u = clamp(wake * 12 - i); if (u > 0) { const a = rnd(i) * 7, d = Math.sqrt(rnd(i + 50)); blob((-0.17 + Math.cos(a) * d * 0.16) * M, (2.6 + Math.sin(a) * d * 0.09) * M, 0.05 * M * u); } }
            g.strokeStyle = alpha(col('#3b4f5f', '#a9c6d6', lit), 0.95); g.lineWidth = 4 * U; g.lineJoin = g.lineCap = 'round'; g.stroke(body(k ? 2 : 1, fat, true)); g.fillStyle = skinTone; g.fill(head); if (!k && T.feed != null) cells.forEach(([x, y], i) => { const u = on(t, T.feed + 0.5 + rnd(i) * 2.2, 0.5); if (u > 0 && y < 0.95 * M) { g.fillStyle = alpha(C.teal, u * (0.5 + 0.45 * Math.sin(t * (2 + rnd(i + 40) * 3) + i))); g.beginPath(); g.arc(x, y, 6.5 * U * u, 0, 7); g.fill(); } }); g.stroke(head);
            g.restore();
            // what comes in: the first half to everybody, the second straight to the liver
            const go = k ? T.liver : T.feed; if (go == null) continue;
            const to = k ? T.organs + 1 : T.skin + 1.2, y0 = top - 0.42 * M;
            for (let i = 0; i < 60; i++) { const b = go - 0.2 + i * 0.3, u = (t - b) / 1.4; if (b > to || u <= 0 || u >= 1) continue;
                const c = cells[(i * 7) % cells.length], tx = k ? x0 - 0.15 * M : x0 + c[0], ty = top + (k ? 2.6 * M : Math.max(c[1], 1.5 * M)), q = clamp((u - 0.78) / 0.22);
                piece(k, mix(x0, tx, u ** 3), mix(y0, ty, u), 0.085 * M * (1 - 0.5 * q), k ? C.gold : C.ink, { a: (1 - q) * Math.min(1, u * 8), rot: u * 2 + i }); }
        }
        g.restore();
        // --- first the whole thing, which opens into its halves, and each goes over its own body
        if (first) {
            const go = ease((t - start) / 1.3), many = also.length ? on(t, T.also[0] - 0.4, 0.9) * (1 - go) : 0, y = mix(H * mix(0.5, 0.34, many), top - 0.44 * M, go), r = mix(150 * U * mix(1, 0.72, many), 0.3 * M, go), open = ease((t - T.whole - 0.9) / 1.1);
            g.save(); g.translate(W / 2, H / 2); g.scale(z, z); g.translate(-mix(W / 2, cx(1) - W * 0.05, near), -mix(H / 2, top + 2.5 * M, near));
            icon(s.whole || 'cube', W / 2, y, 380 * U * pop(t, 0.3, 0.7) * (1 - 0.3 * open), C.ink, { a: 1 - open });
            if (go <= 0) pair(W / 2, y, r, open, on(t, T.whole + 1.7, 0.6) * (0.8 + 0.2 * Math.sin(t * 3)));
            else for (const k of [0, 1]) piece(k, mix(W / 2 + (k ? 1 : -1) * r * 1.28, cx(k), go), y, r, k ? C.gold : C.ink, { glow: 26 });
            g.restore();
            also.forEach((q, i) => {
                const a = clamp(pop(t, T.also[i], 0.6)) * (1 - clamp(go * 2)), n = also.length, qx = tall ? W * 0.5 : W * (0.5 + (i - (n - 1) / 2) * 0.36), qy = tall ? H * (0.52 + 0.2 * i) : H * 0.76;
                if (a <= 0) return;
                icon(q, qx - 190 * U, qy, 210 * U * a, C.ink, { a }); g.save(); g.globalAlpha *= a; pair(qx + 90 * U, qy, 62 * U, on(t, T.also[i] + 0.3, 0.6), on(t, T.also[i] + 0.8, 0.5)); g.restore();
            });
        }
    };
};

// CROWD: people who look the same, and one of them carries something inside that nobody sees.   n, organ, t: { one, inside }
KIND.crowd = (s) => {
    const T = s.t, n = s.n || 10, rows = tall ? 2 : 1, per = Math.ceil(n / rows), step = (W * 0.94) / per, M = Math.min(step / 2.85, (H * 0.8) / rows / 7.9), P = person(M), who = s.who ?? Math.floor(per * 0.6);
    const at = (i) => [W / 2 + ((i % per) - (per - 1) / 2) * step, H * (rows === 1 ? 0.5 : 0.28 + 0.44 * Math.floor(i / per)) - 3.75 * M], [fx, fy] = at(who), [name, ox, oy, size] = P.organs.find((o) => o[0] === (s.organ || 'liver')) || P.organs[0];
    return (t) => {
        const one = on(t, T.one, 1), fat = ease((t - T.inside) / 1.0), near = ease((t - T.one - 0.3) / 2.4), z = 1 + (tall ? 0.9 : 1.25) * near;
        g.save(); g.translate(W / 2, H / 2); g.scale(z, z); g.translate(-mix(W / 2, tall ? mix(W / 2, fx, 0.75) : fx, near), -mix(H / 2, fy + 3.1 * M, near));
        for (let i = 0; i < n; i++) {
            const [x, y] = at(i), a = ease((t - 0.07 * i) / 0.6), mine = i === who, lit = mine ? 1 : 1 - 0.75 * one; if (a <= 0) continue;
            g.save(); g.globalAlpha *= a; g.translate(x, y + (1 - a) * 24 * U); g.scale(1, 1 + 0.004 * Math.sin(t * 1.7 + i));
            const c = g.createLinearGradient(-M, 0, 1.4 * M, 7.5 * M); c.addColorStop(0, col('#22303d', '#4b6a80', lit)); c.addColorStop(1, col('#18222c', '#1f3140', lit));
            g.save(); g.shadowColor = alpha(C.teal, 0.3 * lit); g.shadowBlur = 24 * U; g.fillStyle = c; g.fill(P.slim); g.restore();
            g.strokeStyle = alpha(col('#3b4f5f', '#a9c6d6', lit), 0.95); g.lineWidth = 3 * U; g.lineJoin = g.lineCap = 'round'; g.stroke(P.body(1, 0, true)); g.fillStyle = c; g.fill(P.face(0)); g.stroke(P.face(0));
            if (mine && one > 0) {
                for (const [q, px, py, ps] of P.organs) if (q !== name) icon(q, px * M, py * M, ps * M, '#8fa6b5', { a: 0.55 * one });
                icon(name, ox * M, oy * M, size * M * (1 + 0.3 * fat), col('#8fa6b5', C.coral, fat), { a: one, glow: 24 * fat });
                for (let k = 0; k < 14; k++) { const u = clamp(fat * 18 - k); if (u > 0) { const v = rnd(k) * 7, d = Math.sqrt(rnd(k + 50)); blob((ox - 0.03 + Math.cos(v) * d * 0.23) * M, (oy - 0.02 + Math.sin(v) * d * 0.13) * M, 0.055 * M * u); } }
            }
            g.restore();
        }
        g.restore();
    };
};

// SPREAD: what began inside goes on outside. One slim person with fat around the organs; the caller keeps calling, and the
// whole body begins to store: it grows all over, and what is stored is locked in.   by: the caller, t: { store, hold, broke?, hard? }
KIND.spread = (s) => {
    const T = s.t, M = tall ? H * 0.085 : H * 0.118, px = W * (tall ? 0.5 : 0.63), py = tall ? H * 0.3 : H * 0.5 - 3.75 * M, P = person(M), ax = tall ? W * 0.5 : W * 0.23, ay = tall ? H * 0.14 : H * 0.4, as = 270 * U;
    return (t) => {
        const show = ease(t / 0.8), fat = ease((t - T.store) / 5.5), held = T.hold == null ? 0 : on(t, T.hold, 0.7), broke = T.broke == null ? 0 : on(t, T.broke, 0.7), hard = T.hard == null ? 0 : on(t, T.hard, 0.6), inside = 0.5;
        const now = P.body(1, fat, false, inside), head = P.face(fat);
        g.save(); g.globalAlpha *= show;
        // the calls that do not stop
        const d0 = as * 0.5, d1 = Math.hypot(px - ax, py + 2.6 * M - ay) - 1.15 * M, dir = Math.atan2(py + 2.6 * M - ay, px - ax); g.lineCap = 'round';
        for (let b = -1.2; b < t; b += 0.42) { const u = (t - b) / 1.15; if (u <= 0 || u >= 1) continue; g.strokeStyle = alpha(C.teal, 0.85 * Math.min(1, u * 6) * (1 - ease((u - 0.75) / 0.25))); g.lineWidth = 19 * U; g.beginPath(); g.arc(ax, ay, mix(d0, d1, u), dir - 0.42, dir + 0.42); g.stroke(); }
        icon(s.by || 'pancreas', ax, ay, as * (1.1 + 0.03 * Math.sin(t * 15)), C.teal, { glow: 34 });
        // the person
        g.translate(px, py);
        const c = g.createLinearGradient(-1.2 * M, 0, 1.4 * M, 7.5 * M); c.addColorStop(0, '#4b6a80'); c.addColorStop(1, '#1f3140');
        g.save(); g.shadowColor = alpha(C.teal, 0.35); g.shadowBlur = 40 * U; g.fillStyle = c; g.fill(now); g.restore();
        if (fat > 0) {
            g.save(); const ring = new Path2D(); ring.addPath(now); ring.addPath(P.slim); g.clip(ring, 'evenodd');
            const gr = g.createLinearGradient(-1.6 * M, 0, 1.6 * M, 0); gr.addColorStop(0, '#d8962c'); gr.addColorStop(0.5, '#f2b544'); gr.addColorStop(1, '#b9781d'); g.fillStyle = gr; g.globalAlpha *= clamp(fat * 5); g.fill(now);
            P.under.forEach(([x, y], i) => blob(x, y, M * (0.055 + 0.03 * rnd(i + 3)) * (1 + 0.05 * Math.sin(t * 2 + i)), 0.85)); g.restore();
            g.save(); g.globalAlpha *= 0.8 * clamp(fat * 3); g.strokeStyle = '#6d4512'; g.lineWidth = 2.5 * U; g.lineJoin = 'round'; g.stroke(P.slim); g.restore();
        }
        const beat = broke * (1 - hard) * (0.5 + 0.5 * Math.sin((t - T.broke) * 7));
        P.among.forEach(([x, y], i) => blob(x * 0.72, 3 * M + (y - 3 * M) * 0.82, M * (0.075 + 0.03 * rnd(i + 3)) * (1 + 0.05 * Math.sin(t * 2 + i)), 0.95 - 0.35 * broke));
        for (const [name, x, y, size] of P.organs) { const l = name === 'liver' ? 1 : 0; icon(name, x * M, y * M, size * M * (1 + l * (0.14 + 0.35 * broke + 0.12 * beat)), l ? C.coral : '#8fa6b5', { glow: l * (22 + 40 * broke) }); }
        g.strokeStyle = alpha('#a9c6d6', 0.95); g.lineWidth = 4 * U; g.lineJoin = g.lineCap = 'round'; g.stroke(P.body(1, fat, true, inside)); g.fillStyle = c; g.fill(head); g.stroke(head);
        // what tries to leave, and comes back
        if (hard > 0) for (let i = 0; i < 16; i++) {
            const k = i % 2 ? 1 : -1, y = (1.7 + 3.9 * rnd(i + 70)) * M, v = ((t - T.hard) * 0.75 + rnd(i + 20)) % 1, edge = Math.max(...FIGURE.filter((q) => Math.abs(q[3] - y / M) < 0.35).map((q) => q[1])), out = Math.sin(Math.PI * v) * 0.42;
            blob(k * (edge - 0.05 + out) * M, y, 0.085 * M, hard * clamp(out * 9));
        }
        if (held > 0) icon('lock', (tall ? 2.35 : 2.75) * M, 2.9 * M, 1.35 * M * pop(t, T.hold, 0.6) * (1 + 0.1 * hard * Math.sin((t - T.hard) * 6)), C.gold, { glow: 26 + 30 * hard });
        g.restore();
    };
};

// DEAF: one calls, the other obeys; then it fills up, hears no more and goes on pouring; the caller calls louder,
// until it cannot. from (the caller), to (the one called), with: what it pours into the stream below
// t: { call, stop, full, pour, louder, spent }
// (an organ pours into the blood and fills with fat; anything else into a plain stream, and fills with `fills`)
const ORGANS = new Set(['liver', 'pancreas', 'kidneys', 'stomach', 'intestine', 'heart', 'brain', 'gallbladder', 'bladder', 'lungs', 'thyroid', 'nerve', 'skin', 'bone', 'blood_vessel']);
KIND.deaf = (s) => {
    const flesh = ORGANS.has(s.to), fills = s.fills || (flesh ? 'drop' : s.with || 'cube');
    const T = { spent: 1e6, ...s.t }, N = 150;      // (spent may be left for a later picture)
    const ax = tall ? W * 0.5 : W * 0.23, ay = tall ? H * 0.2 : H * 0.36, bx = tall ? W * 0.5 : W * 0.68, by = tall ? H * 0.47 : H * 0.36;
    const sy = tall ? H * 0.74 : H * 0.83, sh = 150 * U, as = 300 * U, bs = 430 * U, dir = tall ? Math.PI / 2 : 0;
    const out = by + bs * 0.34;
    // when each piece is let go: now and then, none while it obeys, one after another once it is deaf
    const born = [];
    for (let t = -6; born.length < N && t < (s.d || 40);) { const open = t < T.stop + 0.5 || t >= T.pour, flood = t >= T.pour ? ease((t - T.pour) / 3) : 0; if (open) born.push(t); t += mix(0.85, 0.2, flood); }
    const calls = [];       // each call: when, how loud
    for (let t = T.call; t < Math.min(T.spent + 0.2, (s.d || 40) + 1);) { const loud = t < T.louder ? 0 : ease((t - T.louder) / 2.2); calls.push([t, loud]); t += mix(0.8, 0.36, loud); }
    return (t) => {
        const show = ease(t / 0.8), fat = ease((t - T.full) / 1.8), loud = on(t, T.louder, 1.6), spent = on(t, T.spent, 1.5), high = T.pour > t ? 0 : ease((t - T.pour) / 6);
        g.save(); g.globalAlpha *= show;
        // --- the stream
        const band = g.createLinearGradient(0, sy - sh / 2, 0, sy + sh / 2), c = flesh ? col('#7a2f33', C.coral, 0.15 + 0.4 * high) : col(C.slate, C.teal, 0.1 + 0.3 * high);
        band.addColorStop(0, col(c, '#000000', 0.35)); band.addColorStop(0.5, c); band.addColorStop(1, col(c, '#000000', 0.45));
        g.fillStyle = band; g.fillRect(0, sy - sh / 2, W, sh);
        g.fillStyle = alpha(col(c, '#ffffff', 0.25), 0.9); g.fillRect(0, sy - sh / 2 - 5 * U, W, 10 * U); g.fillRect(0, sy + sh / 2 - 5 * U, W, 10 * U);
        born.forEach((b, i) => {
            const u = t - b; if (u < 0) return;
            const fall = 0.75, x0 = bx + (rnd(i) - 0.5) * bs * 0.3, y1 = sy + (rnd(i + 300) - 0.5) * sh * 0.6, z = 54 * U;
            if (u < fall) { const q = u / fall; icon(s.with || 'cube', x0, mix(out, y1, q * q), z, C.ink, { a: Math.min(1, q * 5), rot: q * 2 + i }); }
            else { const x = x0 + (u - fall) * 150 * U * (tall ? 0.6 : 1); if (x < W + z) icon(s.with || 'cube', x, y1 + Math.sin(u * 2 + i) * 5 * U, z, C.ink, { rot: 2 + i + (u - fall) * 0.5 }); }
        });
        // --- the calls: arcs that reach the other, or break at its edge
        const d0 = as * 0.5, d1 = Math.hypot(bx - ax, by - ay) - bs * (tall ? 0.38 : 0.44), deaf = T.full + 0.8;
        g.lineCap = 'round';
        for (const [b, l] of calls) {
            const u = (t - b) / 1.15; if (u <= 0 || u >= 1.25) continue;
            const q = Math.min(1, u), r = mix(d0, d1, q), hit = clamp((u - 1) / 0.25), no = b + 1.15 > deaf, open = mix(0.34, 0.5, l);
            g.strokeStyle = alpha(no ? col(C.teal, C.coral, clamp((q - 0.75) / 0.25)) : C.teal, (0.95 - 0.25 * q) * Math.min(1, u * 6) * (1 - hit)); g.lineWidth = mix(11, 24, l) * U;
            g.beginPath(); g.arc(ax, ay, r, dir - open, dir + open); g.stroke();
        }
        // --- the caller
        const named = on(t, T.louder - 0.6, 0.5), beat = loud * (1 - spent) * Math.sin(t * 17) * 0.035;
        icon(s.from, ax, ay, as * (1 + 0.16 * loud * (1 - spent) + beat), col(col(C.dim, C.teal, 0.35 + 0.65 * named), C.slate, spent), { glow: 36 * named * (1 - spent), a: 1 - 0.3 * spent, rot: 0.1 * spent });
        // --- the one called: it lights up when it hears, and fills
        const heard = calls.some(([b]) => b + 1.15 < deaf && t > b + 1.1 && t < b + 1.6) ? 1 : 0;
        const size = bs * (1 + 0.1 * fat) * (1 + 0.012 * Math.sin(t * 2.4));
        icon(s.to, bx, by, size, col(col(C.slate, C.teal, 0.28 * heard), C.coral, 0.75 * fat), { glow: 36 * fat });
        for (let i = 0; i < 22; i++) { const u = clamp(fat * 1.25 * 22 - i); if (u > 0) { const a = rnd(i) * 7, d = Math.sqrt(rnd(i + 50)); icon(fills, bx - size * 0.08 + Math.cos(a) * d * size * 0.25, by - size * 0.03 + Math.sin(a) * d * size * 0.17, 66 * U * u, C.gold, { glow: 14 }); } }
        g.restore();
    };
};

// MAP: from the wide world to the place — places: [{ name, lat, lon, t }], route: true draws the way between them
KIND.map = (s) => {
    const arcs = WORLD.arcs.map((a) => { let x = 0, y = 0; return a.map(([p, q]) => { x += p; y += q; return [x * WORLD.transform.scale[0] + WORLD.transform.translate[0], y * WORLD.transform.scale[1] + WORLD.transform.translate[1]]; }); });
    const ring = (r) => r.flatMap((i, k) => { const a = i < 0 ? [...arcs[~i]].reverse() : arcs[i]; return k ? a.slice(1) : a; });
    const rings = WORLD.objects.countries.geometries.flatMap((q) => (q.type === 'Polygon' ? [q.arcs] : q.type === 'MultiPolygon' ? q.arcs : [])).flatMap((p) => p.map(ring));
    const my = (lat) => (Math.log(Math.tan(Math.PI / 4 + (clamp(lat, -80, 84) * Math.PI) / 360)) * 180) / Math.PI;
    // (the map is turned so that the places lie in its middle, never across its edge)
    const P = s.places, sx = P.reduce((a, p) => a + Math.cos((p.lon * Math.PI) / 180), 0), sy = P.reduce((a, p) => a + Math.sin((p.lon * Math.PI) / 180), 0), mid = (Math.atan2(sy, sx) * 180) / Math.PI;
    const X = (lon) => ((((lon - mid + 180) % 360) + 360) % 360) - 180;
    const pt = P.map((p) => [X(p.lon), -my(p.lat)]);
    const flat = rings.map((r) => { const o = []; let prev = null; for (const [a, b] of r) { let x = X(a); if (prev != null) { while (x - prev > 180) x -= 360; while (x - prev < -180) x += 360; } prev = x; o.push([x, -my(b)]); } return o; });
    const land = new Path2D(); for (const o of flat) for (const sh of [0, -360, 360]) { if (o.every((q) => Math.abs(q[0] + sh) > 200)) continue; o.forEach((q, i) => (i ? land.lineTo(q[0] + sh, q[1]) : land.moveTo(q[0] + sh, q[1]))); land.closePath(); }
    const xs = pt.map((p) => p[0]), ys = pt.map((p) => p[1]), span = Math.max((Math.max(...xs) - Math.min(...xs)) / W, (Math.max(...ys) - Math.min(...ys)) / H);
    const near = Math.min(W / (tall ? 14 : 26), 0.52 / Math.max(span, 1e-6)), far = W / (tall ? 90 : 170), c1 = [(Math.max(...xs) + Math.min(...xs)) / 2, (Math.max(...ys) + Math.min(...ys)) / 2];
    return (t) => {
        const go = ease((t - 0.3) / Math.max(2.2, P[0].t + 0.4)), z = far * (Math.max(near, far) / far) ** go * (1 + 0.004 * t);
        const at = (p) => [W / 2 + (p[0] - c1[0]) * z, H / 2 + (p[1] - c1[1]) * z];
        g.save(); g.translate(W / 2 - c1[0] * z, H / 2 - c1[1] * z); g.scale(z, z);
        g.shadowColor = 'rgba(0,0,0,.55)'; g.shadowBlur = 30 * U; g.fillStyle = '#3a4a57'; g.fill(land, 'evenodd'); g.shadowBlur = 0;
        g.strokeStyle = 'rgba(236,229,214,.22)'; g.lineWidth = (2 * U) / z; g.lineJoin = 'round'; g.stroke(land); g.restore();
        if (s.route) for (let i = 1; i < P.length; i++) {
            const k = ease((t - (P[i].t - 1.4)) / 1.4); if (k <= 0) continue;
            const a = at(pt[i - 1]), b = at(pt[i]), m = [(a[0] + b[0]) / 2 - (b[1] - a[1]) * 0.16, (a[1] + b[1]) / 2 + (b[0] - a[0]) * 0.16 * (b[0] > a[0] ? -1 : 1)];
            g.save(); g.strokeStyle = C.gold; g.lineWidth = 7 * U; g.lineCap = 'round'; g.setLineDash([2 * U, 17 * U]); g.beginPath();
            for (let v = 0; v <= 40; v++) { const u = (v / 40) * k, x = (1 - u) ** 2 * a[0] + 2 * u * (1 - u) * m[0] + u * u * b[0], y = (1 - u) ** 2 * a[1] + 2 * u * (1 - u) * m[1] + u * u * b[1]; if (v) g.lineTo(x, y); else g.moveTo(x, y); }
            g.stroke(); g.restore();
        }
        P.forEach((p, i) => {
            const k = pop(t, p.t, 0.6); if (k <= 0) return;
            const [x, y] = at(pt[i]);
            for (let w = 0; w < 3; w++) { const v = ((t - p.t) * 0.45 + w / 3) % 1; g.strokeStyle = alpha(C.gold, 0.6 * (1 - v)); g.lineWidth = 4 * U; g.beginPath(); g.arc(x, y, (16 + 95 * v) * U, 0, 7); g.stroke(); }
            ball(x, y, 17 * U * k, C.gold);
            text(p.name, x, y - 74 * U, 66 * U, C.ink, { a: on(t, p.t + 0.15, 0.5) });
        });
    };
};

window.start = async (spec, w, h) => {
    S = spec; W = w; H = h; U = Math.min(w, h) / 1080; tall = h > w; cv.width = w; cv.height = h;
    await Promise.all([...document.fonts].map((f) => f.load()));
    bgc = document.createElement('canvas'); bgc.width = w; bgc.height = h;
    const b = bgc.getContext('2d'), q = b.createRadialGradient(w / 2, h * 0.46, 0, w / 2, h * 0.5, Math.hypot(w, h) * 0.56);
    q.addColorStop(0, C.bg0); q.addColorStop(1, C.bg1); b.fillStyle = q; b.fillRect(0, 0, w, h);
    // (a fine grain: a smooth dark gradient shows bands once it is compressed)
    const im = b.getImageData(0, 0, w, h); for (let i = 0; i < im.data.length; i += 4) { const z = (rnd(i) - 0.5) * 7; im.data[i] += z; im.data[i + 1] += z; im.data[i + 2] += z; } b.putImageData(im, 0, 0);
    scene = KIND[spec.kind](spec);
    return true;
};
window.draw = (t) => {
    if (S.stopAt) t = Math.min(t, S.stopAt);
    t += S.skip || 0;
    g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.drawImage(bgc, 0, 0);
    for (let i = 0; i < 46; i++) { const x = ((rnd(i) + t * 0.004 * (rnd(i + 90) + 0.3)) % 1) * W, y = ((rnd(i + 50) - t * 0.006 * (rnd(i + 70) + 0.2) + 5) % 1) * H; g.fillStyle = `rgba(236,229,214,${0.05 + 0.09 * rnd(i + 9)})`; g.beginPath(); g.arc(x, y, (1.5 + 3 * rnd(i + 3)) * U, 0, 7); g.fill(); }
    // (the camera never stands still)
    const z = 1 + 0.035 * clamp(t / Math.max(6, S.d)); g.translate(W / 2, H / 2); g.scale(z, z); g.translate(-W / 2, -H / 2);
    scene(t);
    g.setTransform(1, 0, 0, 1, 0, 0);
};
window.shot = (t) => { window.draw(t); return cv.toDataURL('image/jpeg', 0.95).slice(23); };
