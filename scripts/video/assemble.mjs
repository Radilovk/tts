// THE ASSEMBLY: the whole film's pictures chosen at once, from the Eye's scores — no model, no network.
// Every rule of the picture lives here, in one place, so a bad shot is either a score (the Eye) or a
// rule (this file), and a change here can be tried for free on a recorded run (eye.json):
//   · nothing on screen the Eye did not score as fitting its line (≥ OK; a key moment wants ≥ KEY_OK);
//   · no picture twice, and no near copy of one already shown;
//   · a picture does not look like one of the few just before or after it;
//   · the named thing is shown as itself (its own picture, preferred), a person's portraits spaced out;
//   · clips before photos; a photo holds ≤ maxPhoto s, a clip ≤ maxClip s;
//   · the first 15 s (open) are cut faster, ≤ openShot s, and want clips more: a fifth of the viewers leaves there;
//   · pictures from earlier films step back;
//   · one shoot (a stock author) not twice within seriesGap, and rarely within seriesNear;
//   · at most two portraits of one person within personGap;
//   · the owner's own pictures (mine) are placed first, each once, where they fit best.
// The hardest slots are filled first (key moments, then the scenes with fewest fitting pictures), so a
// strong picture is not spent on an easy scene.

export const OK = 6, KEY_OK = 7;
export const RULES = { maxPhoto: 7, maxClip: 8, minShot: 3, personGap: 30, seriesGap: 30, seriesNear: 90, alike: 0.78, near: 3, copy: 0.9, open: 15, openShot: 4.5 };

// one shoot: a stock library's clips by one author are mostly one actor in one setting (a check put one
// author's man in a library on screen four times, and the critic saw each as a repeat)
// (a museum's or an archive's photographs of one series too: two of one skin micrograph stood side by side)
const STOCK = /^(Pixabay|Unsplash|Pexels|Wellcome Collection|Wikimedia Commons)$/;
const series = (c) => (c.author && !c.exact && STOCK.test(c.source || '') ? `${c.source}/${c.author}` : null);

const spoilsAhead = (scenes, from, d) => d > 0 && !!(scenes[from].hold || Array.from({ length: d }, (_, k) => scenes[from + k + 1]).some((s) => s?.reveal));
// a neighbour's picture (±2) that may be tried in scene i: fitting there, not yet judged here — the Eye scores it for this
// line before it is ever shown (make-video.mjs). Best first.
export function borrowable(scenes, i) {
    if (scenes[i].subject?.type === 'person') return [];
    const have = new Set(scenes[i].cands.map((c) => c.id)), out = [];
    for (const d of [-1, 1, -2, 2]) {
        const s = scenes[i + d];
        if (!s || spoilsAhead(scenes, i, d)) continue;
        for (const c of [...s.cands].sort((a, b) => b.score - a.score)) if (c.score >= OK && !(c.exact && c.person) && !have.has(c.id)) { have.add(c.id); out.push({ c, v: c.score - Math.abs(d) }); }
    }
    return out.sort((a, b) => b.v - a.v).map((x) => x.c);
}

// scenes: [{ start, end, key, starts: [sentence start times inside], subject: { name, type } | null,
//            cands: [{ id, kind, score, exact, person, thumb, duration, past }] }]
// sim(a, b) → likeness 0..1 of two candidates' pictures (CLIP), or null when unknown
// → { shots: [{ scene, start, end, asset, alts, weak }], log: { filled, weak, merged, splits } }
export function assemble(scenes, { sim = () => null, rules = RULES } = {}) {
    const R = { ...RULES, ...rules };
    const like = (a, b) => (a && b ? sim(a, b) ?? 0 : 0);
    // 1. the slots: a scene longer than one clip gets several, cut at a sentence start near the ideal
    const slots = [];
    scenes.forEach((s, i) => {
        const parts = (x, max) => { const dur = x.end - x.start, n = dur > max * 1.15 ? Math.ceil(dur / max) : 1; return splitAt(x, n, R); };
        // (the opening's share of a scene in short shots, the rest of it as usual)
        const fast = Math.min(R.openShot, R.maxClip), turn = s.start < R.open - R.minShot && s.end > R.open + R.minShot ? R.open : s.start < R.open - R.minShot ? s.end : s.start;
        const cuts = [s.start, ...(turn > s.start ? parts({ ...s, end: turn }, fast) : []), ...(turn > s.start && turn < s.end ? [turn] : []), ...(turn < s.end ? parts({ ...s, start: turn }, R.maxClip) : []), s.end];
        for (let k = 0; k + 1 < cuts.length; k++) slots.push({ scene: i, start: cuts[k], end: cuts[k + 1], key: !!s.key });
    });
    const used = [];                // chosen assets, with the slot each sits in
    const usedIds = new Set();
    const viable = (s) => s.cands.filter((c) => c.score >= OK).length;
    const order = (a, b) => (b.key - a.key) || (viable(scenes[a.scene]) - viable(scenes[b.scene])) || (a.start - b.start);
    const queue = [...slots].sort(order);
    const log = { filled: 0, weak: 0, merged: 0, splits: 0 };

    // the shots around it, R.near each way: a viewer remembers more than the last one — on three recorded
    // checks the shots the critic called repeats were like one of the three before (CLIP ≥ 0.77, most);
    // the rest mostly below 0.75
    const neighbours = (slot) => {
        const i = slots.indexOf(slot);
        const out = [];
        if (i < 0) {        // a part not yet placed (step 5): the shots by time
            const before = slots.filter((x) => x.asset && x.end <= slot.start + 0.01).slice(-R.near);
            const after = slots.filter((x) => x.asset && x.start >= slot.end - 0.01).slice(0, R.near);
            return [...before, ...after].map((x) => x.asset);
        }
        for (let k = 1; k <= R.near; k++) for (const x of [slots[i - k], slots[i + k]]) if (x?.asset) out.push(x.asset);
        return out;
    };
    // how many stills touch this slot in a row (before and after it, as filled so far)
    const stillRun = (slot) => {
        const i = slots.indexOf(slot);
        let n = 0;
        for (let j = i - 1; j >= 0 && slots[j].asset?.kind === 'photo'; j--) n++;
        for (let j = i + 1; j < slots.length && slots[j].asset?.kind === 'photo'; j++) n++;
        return n;
    };
    const value = (slot, c) => {
        const s = scenes[slot.scene];
        let v = c.score;
        if (c.exact && s.subject) v += 1;                       // the thing itself
        if (c.kind === 'video') v += 1;                         // clips before photos
        if (c.kind === 'video' && slot.start < R.open - 1) v += 1;   // the opening moves
        if (c.kind === 'photo' && stillRun(slot) >= 2) v -= 1.5;   // a third still in a row
        if (c.past) v -= 1;                                     // shown in an earlier film
        if (slot.key && c.score < KEY_OK) v -= 1;
        if (c.kind === 'photo' && slot.end - slot.start > R.maxPhoto * 1.15) v -= 0.3;   // it will need a second picture
        if (neighbours(slot).some((n) => like(c, n) > R.alike)) v -= 2;        // alike one just seen
        if (c.exact && c.person) {
            for (const u of used) if (u.c.person === c.person && Math.abs(u.slot.start - slot.start) < R.personGap) v -= 4;
        }
        const sr = series(c);
        if (sr) for (const u of used) if (series(u.c) === sr && Math.abs(u.slot.start - slot.start) < R.seriesNear) v -= 3;
        return v;
    };
    const allowed = (slot, c, bar) => {
        if (usedIds.has(c.id) || c.score < bar) return false;
        const len = Math.min(slot.end - slot.start, R.maxClip);
        if (c.kind === 'video' && c.duration && c.duration < len / 1.6 + 1) return false;      // too short to fill it
        // the same shoot twice within seriesGap; a person's third portrait within personGap
        const sr = series(c);
        if (sr && used.some((u) => series(u.c) === sr && Math.abs(u.slot.start - slot.start) < R.seriesGap)) return false;
        if (c.exact && c.person && used.filter((u) => u.c.person === c.person && Math.abs(u.slot.start - slot.start) < R.personGap).length >= 2) return false;
        return used.every((u) => like(c, u.c) < R.copy);                                         // not a copy of one shown
    };
    const pick = (slot, bar, also = () => true) => {
        let best = null, bv = -Infinity;
        for (const c of scenes[slot.scene].cands) {
            if (!allowed(slot, c, bar) || !also(c)) continue;
            const v = value(slot, c);
            if (v > bv) { bv = v; best = c; }
        }
        return best;
    };

    const place = (slot, c) => {
        slot.asset = c;
        used.push({ c, slot });
        usedIds.add(c.id);
        log.filled++;
        if (c.kind === 'photo' && slot.end - slot.start > R.maxPhoto * 1.15) {
            const s = scenes[slot.scene];
            const at = splitAt({ ...s, start: slot.start, end: slot.end }, 2, R)[0];
            const rest = { scene: slot.scene, start: at, end: slot.end, key: slot.key };
            slot.end = at;
            slots.splice(slots.indexOf(slot) + 1, 0, rest);
            queue.unshift(rest);
            log.splits++;
        }
    };

    // 1b. the owner's own pictures first: each once, in the scene where the Eye scored it best (≥ OK − 1);
    // one that fits nowhere is left out (log.mineLeft)
    const mineIds = [...new Set(scenes.flatMap((s) => s.cands.filter((c) => c.mine).map((c) => c.id)))];
    log.mine = 0; log.mineLeft = [];
    for (const id of mineIds) {
        let best = null;
        for (const slot of slots) {
            const c = !slot.asset && scenes[slot.scene].cands.find((x) => x.id === id);
            if (c && allowed(slot, c, OK - 1) && (!best || c.score > best.c.score)) best = { slot, c };
        }
        if (!best) { log.mineLeft.push(id); continue; }
        queue.splice(queue.indexOf(best.slot), 1);
        if (best.c.score < OK) { best.slot.weak = true; log.weak++; }
        place(best.slot, best.c);
        log.mine++;
    }

    // 2. fill: the hardest first; a photo in a long slot leaves the rest of it to a second picture
    while (queue.length) {
        const slot = queue.shift();
        let c = pick(slot, OK);
        // (a key moment too: a fitting 5 beats its time handed to a neighbour — a check froze the opening
        // on one photo for 46 s)
        if (!c) { c = pick(slot, OK - 1); if (c) { slot.weak = true; log.weak++; } }
        if (!c) continue;
        place(slot, c);
    }

    // (a picture of a LATER scene is never shown before it where that gives the story away: the later
    // scene is a reveal, or this one holds something back — the owner: the picture must not tell the
    // twist before the voice does)
    const early = (from, d) => spoilsAhead(scenes, from, d);
    // (judged for this very line already, and found not to fit)
    const refused = (x, c) => scenes[x.scene].cands.some((o) => o.id === c.id && o.score < OK);
    // 3. a slot nothing fits: a picture its neighbour scenes (±2) found fitting for their own lines and
    // nobody shows — close in the story, so close in meaning; only when there is none, it gives its
    // time away (a dry run with few pictures stretched one photo to 269 s)
    for (const x of slots) {
        // (not for a scene about a person: a neighbour's picture may show a stranger, taken for them)
        if (x.asset || scenes[x.scene].subject?.type === 'person') continue;
        let best = null;
        for (const d of [-1, 1, -2, 2]) {
            const s = scenes[x.scene + d];
            if (!s || early(x.scene, d)) continue;
            for (const c of s.cands) if (allowed(x, c, OK) && !refused(x, c) && !(c.exact && c.person) && (!best || c.score - Math.abs(d) > best.score - best.d)) best = { ...c, d };
        }
        if (best) {
            const { d, ...c } = best;
            x.asset = c; x.borrowed = true; used.push({ c, slot: x }); usedIds.add(c.id); log.borrowed = (log.borrowed || 0) + 1;
        }
    }
    // 4. still nothing: it gives its time away: to its own scene's neighbour slot, else to a clip
    // beside it (while that stays ≤ 2 clips long), else half to each side — never a picture nobody chose
    for (let i = 0; i < slots.length; i++) {
        const x = slots[i];
        if (x.asset) continue;
        const prev = slots[i - 1], next = slots[i + 1];
        const len = x.end - x.start;
        const same = (y) => y?.asset && y.scene === x.scene;
        const clipFits = (y) => y?.asset?.kind === 'video' && y.end - y.start + len <= R.maxClip * 2;
        // (the shot beside it about the same thing first: the Comet's first sentences ran over a man at a TV)
        const sub = (y) => y?.asset && scenes[x.scene].subject?.name && scenes[y.scene].subject?.name === scenes[x.scene].subject.name;
        // (and never the next shot started early where it would give the reveal away)
        const spoils = next && next.scene > x.scene && early(x.scene, next.scene - x.scene);
        if (same(prev) || (prev?.asset && spoils)) prev.end = x.end;
        else if (!same(next) && sub(next) && !sub(prev)) next.start = x.start;
        else if (!same(next) && clipFits(prev)) prev.end = x.end;
        else if (same(next) || clipFits(next)) next.start = x.start;
        else if (prev?.asset && next?.asset) { const mid = (x.start + x.end) / 2; prev.end = mid; next.start = mid; }
        else if (prev?.asset) prev.end = x.end;
        else if (next?.asset) next.start = x.start;
        else continue;
        slots.splice(i, 1);
        i--;
        log.merged++;
    }

    // 5. a shot the merging made too long (a photo past maxPhoto, a clip past maxClip × 1.5) is cut in two and
    // the second part takes another fitting picture: its own scene's (≥ 5), else a neighbour scene's
    // (≥ OK, not in a scene about a person); none: it stays (check-plan warns)
    for (let i = 0; i < slots.length; i++) {
        const x = slots[i];
        if (!x.asset) continue;
        const lim = x.asset.kind === 'photo' ? R.maxPhoto * 1.15 : R.maxClip * 1.3;
        if (x.end - x.start <= lim) continue;
        // (an even share: the first part as long as each of the parts the whole needs)
        const len = x.end - x.start;
        const half = { scene: x.scene, start: x.start + len / Math.ceil(len / (lim / 1.15)), end: x.end, key: x.key };
        // (the second part may stand over a line of another scene, whose empty time this shot took: what the Eye refused
        // THERE is not shown there)
        const mid = (half.start + half.end) / 2, over = scenes.findIndex((s) => mid >= s.start && mid < s.end);
        const fitsHere = (c) => over < 0 || !refused({ scene: over }, c);
        const own = pick(half, OK - 1, fitsHere);
        let c = own;
        // (as far as the borrowing in step 3 reaches, ±2: a check's 13.8 s opening had one fitting photo,
        // its ±1 neighbours none, and held that photo for 19 s)
        if (!c && scenes[x.scene].subject?.type !== 'person') {
            let cv = -Infinity;
            for (const d of [-1, 1, -2, 2]) {
                const s = scenes[x.scene + d];
                if (!s || early(x.scene, d)) continue;
                const p = pick({ ...half, scene: x.scene + d }, OK, (c) => !refused(x, c) && fitsHere(c));
                if (p && !(p.exact && p.person) && p.score - Math.abs(d) > cv) { c = p; cv = p.score - Math.abs(d); }
            }
        }
        if (!c) continue;
        x.end = half.start;
        half.asset = c; half.borrowed = !own;
        used.push({ c, slot: half }); usedIds.add(c.id);
        slots.splice(i + 1, 0, half);
        log.splits++;
        i--;            // (the first part is checked again: it may still be too long)
    }

    // a long shot with no picture left gives some of its time to the shots beside it that have room
    const limOf = (x) => (x.asset.kind === 'photo' ? R.maxPhoto * 1.15 : R.maxClip * 1.3);
    for (let pass = 0; pass < 3; pass++) {
        for (let i = 0; i < slots.length; i++) {
            const x = slots[i];
            for (const j of [i - 1, i + 1]) {
                const y = slots[j];
                if (!x.asset || !y?.asset) continue;
                if (j > i && y.scene > x.scene && early(x.scene, y.scene - x.scene)) continue;
                const over = (x.end - x.start) - limOf(x);
                if (over <= 0) continue;
                const room = limOf(y) - (y.end - y.start);
                const t = Math.min(over, room);
                if (t <= 0) continue;
                if (j < i) { y.end += t; x.start += t; } else { y.start -= t; x.end -= t; }
            }
        }
    }

    // 6. each shot keeps two stand-ins (its own scene's fitting pictures nobody shows), used only if its
    // file fails to download or a pause needs a second picture
    const shots = slots.filter((x) => x.asset).map((x) => {
        const alts = scenes[x.scene].cands.filter((c) => !usedIds.has(c.id) && c.score >= OK - 1 && c.kind !== 'card'
            && used.every((u) => like(c, u.c) < R.copy)).sort((a, b) => b.score - a.score).slice(0, 2);
        alts.forEach((c) => usedIds.add(c.id));
        return { scene: x.scene, start: x.start, end: x.end, asset: x.asset, alts, weak: !!x.weak, borrowed: !!x.borrowed };
    });
    return { shots, log };
}

// n − 1 cut times inside a scene: near the ideal (equal parts), at a sentence start if one is within
// 3 s, never closer than minShot to another cut
function splitAt(s, n, R) {
    const out = [];
    const dur = s.end - s.start;
    let prev = s.start;
    for (let k = 1; k < n; k++) {
        const ideal = s.start + (dur * k) / n;
        const near = (s.starts || []).filter((t) => t > prev + R.minShot && t < s.end - R.minShot)
            .sort((a, b) => Math.abs(a - ideal) - Math.abs(b - ideal))[0];
        const t = near != null && Math.abs(near - ideal) < 3 ? near : ideal;
        out.push(t);
        prev = t;
    }
    return out;
}
