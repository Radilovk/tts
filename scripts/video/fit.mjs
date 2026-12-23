// The edit fitted to the real voice (before the render): the plan's times come from the narration's
// alignment, and the voice really stops a few tenths earlier (the measured IQOS film: the freeze came
// 0.35 s after the last word, the paragraph dip started 0.5–1.1 s after the voice had stopped and the
// picture moved on in dead silence). From the voice itself:
//  · a pause for thought (beat): the picture freezes and darkens ON the last word (beat.at = where the
//    voice really stops in the shot);
//  · a paragraph change (dipOut → dipIn): the picture starts to fade the moment the voice stops and
//    goes down through the whole silence; the next picture rises out of the dark 0.35 s BEFORE the
//    voice comes back (an L-cut: the new image leads into the new thought). The cut between the two
//    shots moves inside the silence; the frames of the two shots still add up to the same, so nothing
//    after it moves.
// shots: [{ start, end, frames, beat?, dipIn?, dipOut? }] (plan.shots, changed in place);
// pauses: [[start, end]] seconds of silence in the voice (≥ 0.25 s), sorted
export const LEAD = 0.35;        // the new picture before the voice
export const MIN_FADE = 0.3;     // never a shorter fade than the old one
export const MAX_FADE = 1.2;     // a longer silence: the picture rests on black before the new one

export function fitToVoice(shots, pauses, fps = 25) {
    let beats = 0, dips = 0;
    // the pause that holds t (or ends nearest to it), within `tol` seconds
    const near = (t, tol) => {
        let best = null;
        for (const p of pauses) {
            const dist = t < p[0] ? p[0] - t : t > p[1] ? t - p[1] : 0;
            if (dist <= tol && (!best || dist < best.dist)) best = { p, dist };
        }
        return best?.p || null;
    };
    for (let i = 0; i < shots.length; i++) {
        const s = shots[i], d = s.frames / fps;
        if (s.beat && s.beat.at > 0) {
            const p = near(s.start + s.beat.at, 0.8);
            if (p && p[1] - p[0] <= 6) {
                const at = Math.round((p[0] - s.start) * 100) / 100;
                if (at > 0.3 && at < d - 0.3 && Math.abs(at - s.beat.at) > 0.04) { s.beat.at = at; beats++; }
            }
        }
        const n = shots[i + 1];
        if (s.dipOut && n && n.dipIn) {
            const T = s.start + d;
            const p = near(T, 0.6);
            // (not a paragraph pause: too short, or a long silence that is no pause — a voiceless stretch)
            if (!p || p[1] - p[0] < 0.4 || p[1] - p[0] > 6) continue;
            // the cut: LEAD before the voice comes back, but not before the picture had MIN_FADE to go down
            let B = Math.max(p[0] + 0.05 + MIN_FADE, p[1] - LEAD);
            B = Math.min(B, p[1]);
            // the frames: the cut moved by whole frames, each shot keeps at least a second
            // (the cut moves inside the silence, never more than 0.6 s)
            const move = Math.round(Math.max(-0.6, Math.min(0.6, B - T)) * fps);
            if (s.frames + move < fps || n.frames - move < fps) continue;
            s.frames += move; n.frames -= move;
            const cut = s.start + s.frames / fps;
            s.end = cut; n.start = cut;
            if (n.beat) n.beat.at = Math.round((n.beat.at - move / fps) * 100) / 100;
            // the fade down from the voice's last word to the cut (a long silence: black for the rest)
            s.fadeOut = Math.round(Math.min(MAX_FADE, Math.max(MIN_FADE, cut - (p[0] + 0.05))) * 100) / 100;
            s.fadeOutAt = Math.round(Math.min(s.frames / fps - s.fadeOut, p[0] + 0.05 - s.start) * 100) / 100;
            n.fadeIn = Math.round(Math.min(MIN_FADE, Math.max(0.2, p[1] - cut)) * 100) / 100;
            dips++;
        }
    }
    return { beats, dips };
}

// the pauses of a voice (Int16 PCM): runs below -45 dB of at least `min` seconds, in seconds
export function pausesOf(pcm, rate, min = 0.25) {
    const w = Math.round(rate * 0.01), n = Math.floor(pcm.length / w), out = [];
    const quiet = new Uint8Array(n);
    for (let k = 0; k < n; k++) {
        let e = 0;
        for (let i = k * w; i < (k + 1) * w; i++) e += pcm[i] * pcm[i];
        quiet[k] = Math.sqrt(e / w) / 32768 < 0.0056 ? 1 : 0;     // -45 dB
    }
    for (let k = 0; k < n;) {
        if (!quiet[k]) { k++; continue; }
        let j = k;
        while (j < n && quiet[j]) j++;
        if ((j - k) * 0.01 >= min) out.push([k * 0.01, j * 0.01]);
        k = j;
    }
    return out;
}
