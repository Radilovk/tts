#!/usr/bin/env node
// The sound designer: the narration laid on a music bed and marked by sound at the moments the edit
// already marks with the picture (no model, ffmpeg only, free):
//  · music comes and goes for a reason, it is not a carpet: it enters with a chapter (the package's
//    mood: tension, mystery, somber, resolve; else by the episode's order), leaves when the proof
//    begins, is gone before the line that matters and comes back in the pause after it (musicCues).
//    About 60 % of a film has music; the voice is never alone for much longer than BARE seconds, and
//    then over the air of a quiet room, not a digital silence;
//  · under the voice the music lies UNDER LU below it (Torcoli et al. 2019: at least 10, ordinary viewers
//    want ~4 more than the experts), every cue levelled by the part of the track it uses, steady as a
//    hand on a fader (no pumping on every word); in the voice's real pauses it rises by LIFT;
//  · the music is stereo, the voice sits in the middle; 2–4 kHz (the consonants) and the sharp top are
//    taken down in the music. Kevin MacLeod, CC BY 4.0 (video/music.json);
//  · a film that opens with a teaser (its first pause comes within TEASE seconds: a few riddles, then silence): tense music,
//    nearer than anywhere else, cut dead on the teaser's last word with a hit; the story then begins on the voice alone;
//  · a pause for thought, accent (the picture freezes and darkens on the last word): a deep impact on
//    that word;
//  · a pause for thought, reflection (the picture comes to rest and fades): a low swell under it;
//  · a teaser (teaser.mjs): a boom under each striking word, a breath at each cut; before its last word all of it
//    is cut dead, and that word falls into the silence, as loud as the others, with one hit under it;
//  · an idea that is closed, a big turn (breathe.mjs): the music comes in as the voice falls silent, is the one that
//    speaks for those seconds, and goes on softly under the first lines of the new thought;
//  · a chapter change: a whoosh into the new chapter;
//  · the end: the music carries the last lines, rises after the last word and fades with the picture.
// The sounds are made here (synthesised: no licence, nothing for Content ID to claim). The whole mix
// is levelled to YouTube's loudness (-14 LUFS).
//
//   node scripts/video/sound.mjs <dir> [voice in] [mix out]     (plan.json in <dir>; default voice.wav → mix.wav)
import { readFileSync, existsSync, mkdirSync, createWriteStream, renameSync, writeFileSync, rmSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fitToVoice, pausesOf } from './fit.mjs';
import { lastWord } from './intro.mjs';

const MUSIC = JSON.parse(readFileSync(new URL('../../video/music.json', import.meta.url), 'utf8'));
const RATE = 48000;
const VOICE = -16;               // LUFS of the voice before the last levelling
export const UNDER = 15.5;       // how far below the voice the music lies, LU
const NEAR_BY = 4.5;             // a teaser's music is nearer: still 11 LU under the voice
const LIFT = 6;                  // dB it rises in a real pause of the voice
const AIR = 11;                  // … and where it is alone with the picture (breathe.mjs)
export const BARE = 45;          // seconds of the voice alone before the music is due back (about a minute at most, to end on a turn)
export const TEASE = 30;         // a pause this early ends a teaser
const BLOW = -9;                 // the hit under a teaser's last word: under it, never over it
const TEASER_TRACK = 'Stay the Course';    // the owner's choice by ear (30.12.2026): the channel's own opening
const CALM = 12;                 // seconds the story begins without music after it
const ORDER = ['mystery', 'tension', 'tension', 'mystery', 'somber', 'resolve'];

// every film goes through the library in an order of its own, the same each time for the same film (its
// dubs and Shorts too)
const rank = (s) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.codePointAt(0), 16777619); h = Math.imul(h ^ (h >>> 15), 2246822507); return (h ^ (h >>> 13)) >>> 0; };
const shelf = (mood, film) => [...(MUSIC.moods[mood] || [])].sort((a, b) => rank(`${film}|${a.title}`) - rank(`${film}|${b.title}`));

// the mood of each chapter: the package's, else by its place in the episode (the last one resolves)
export function moods(chapters) {
    return chapters.map((c, i) => (MUSIC.moods[c.mood] ? c.mood : i === chapters.length - 1 && i > 0 ? 'resolve' : ORDER[Math.min(i, ORDER.length - 2)]));
}

// what the sound marks, in seconds of the film: { beds: [{ from, to, mood, track }], impacts, swells, whooshes }
// word: the teaser's last word in this voice (intro.mjs lastWord), when it stands alone after a silence
export function soundEvents(plan, pauses = [], total = plan.total, word = null) {
    const fps = 25;
    const shots = (plan.shots || []).map((s) => ({ ...s, beat: s.beat ? { ...s.beat } : undefined }));
    if (pauses.length) fitToVoice(shots, pauses, fps);
    let chapters = (plan.package?.chapters || []).filter((c) => c.t >= 0 && c.t < total - 5);
    // (a Short: one bed, tense — it must grip from the first second)
    if (!chapters.length || chapters[0].t > 0.5) chapters = [{ t: 0, mood: plan.format === 'short' ? 'tension' : chapters[0]?.mood }, ...chapters];
    const early = plan.format === 'short' || total < 240 ? null : shots.find((s) => s.beat?.at > 0 && s.start + s.beat.at <= TEASE);
    // (the channel's intro, intro.mjs: the story's calm begins after it. The teaser's sound leads TO its last word and is gone in the
    // silence before it: the word falls into nothing, with one hit under it. When it ran on past the word, the rise pointed at nothing.)
    const ident = plan.format !== 'short' && plan.ident;
    const alone = ident && word ? word : null;
    const tease = alone ? Math.round((alone.from + 0.06) * 100) / 100 : ident ? Math.round((ident.at + 0.42) * 100) / 100 : early ? Math.round((early.start + early.beat.at) * 100) / 100 : 0, calm = (ident ? ident.end : tease) + CALM;
    if (tease) chapters = chapters.filter((c) => !c.t || c.t > calm + 20);
    const m = moods(chapters);
    // a film opens on an everyday scene and a question: mystery, not tension (a Short keeps its grip)
    if (plan.format !== 'short' && m[0] === 'tension') m[0] = 'mystery';
    // no track twice in one film: the next unused one of the mood, else of the nearest mood
    const usedT = new Set(), film = plan.title || '';
    const NEAR = { mystery: ['somber', 'tension', 'resolve'], tension: ['mystery', 'somber', 'resolve'], somber: ['mystery', 'tension', 'resolve'], resolve: ['mystery', 'somber', 'tension'] };
    const lead = tease >= 8 ? { from: 0, to: tease, mood: 'tension', track: MUSIC.moods.tension.find((t) => t.title === TEASER_TRACK) || shelf('tension', film)[0], tease: true } : null;
    if (lead) usedT.add(lead.track.title);
    const beds = chapters.map((c, i) => {
        const list = shelf(m[i], film);
        const fresh = [m[i], ...(NEAR[m[i]] || [])].flatMap((md) => shelf(md, film).map((t) => ({ md, t }))).find(({ t }) => !usedT.has(t.title));
        const pick = fresh || { md: m[i], t: list[i % list.length] };
        usedT.add(pick.t.title);
        return { from: lead && !i ? calm : c.t, to: i + 1 < chapters.length ? chapters[i + 1].t : total, mood: pick.md, track: pick.t };
    });
    if (lead) beds.unshift(lead);
    // (a Short cut from a film keeps the film's own theme of that moment)
    if (plan.bed) beds.splice(0, beds.length, { from: 0, to: total, ...plan.bed });
    const impacts = [], swells = [];
    for (const s of shots) if (s.beat?.at > 0) (s.beat.style === 'accent' ? impacts : swells).push(Math.round((s.start + s.beat.at) * 100) / 100);
    let whooshes = chapters.slice(1).map((c) => c.t);
    // never tiring: at most one sound in 15 s (an accent's impact first, then a reflection's swell, then
    // a chapter's whoosh) — the sounds mark the few turns the edit marks, they never decorate
    const GAP = 15, kept = [];
    const keep = (list) => list.filter((t) => { if (kept.some((k) => Math.abs(k - t) < GAP)) return false; kept.push(t); return true; });
    const imp = keep(impacts), sw = keep(swells);
    whooshes = keep(whooshes);
    // the teaser (teaser.mjs): a boom under every striking word, a breath at every cut, a rise into the silence
    const cut = tease ? shots.filter((s) => s.tease) : [], r2 = (t) => Math.round(t * 100) / 100;
    const booms = cut.filter((s) => s.strike != null).map((s) => r2(s.start + s.strike)).filter((t) => !alone || Math.abs(t - alone.a) > 1);
    const swishes = cut.filter((s) => s.start > 0.3 && s.strike !== 0).map((s) => r2(s.start));
    // where the voice leaves the picture alone (breathe.mjs)
    const S = plan.sentences || [], airs = plan.format === 'short' ? [] : S.flatMap((x, i) => (x.air >= 1.5 && S[i + 1] ? [[r2(S[i + 1].start - x.air), r2(S[i + 1].start)]] : []));
    return { beds, impacts: imp, swells: sw, whooshes, booms, swishes, airs, rise: cut.length && tease > 4 ? tease : 0, blow: alone && cut.length ? r2(alone.a) : 0 };
}

// where the music plays: [{ from, to, off, track, mood }] in seconds, never over each other (off = where in the
// track it starts). gaps = the voice's silences: the music comes in and goes out in them, not across a word.
// play = the share of a chapter its first cue takes, longest = its limit; a Short is one cue, open only
// before its accents.
export function musicCues(ev, gaps = [], total = ev.beds.at(-1).to, { play = 0.6, longest = 70, bare = BARE, short = false } = {}) {
    const rest = (t, w) => gaps.filter(([a, b]) => Math.abs((a + b) / 2 - t) <= w).sort((x, y) => (y[1] - y[0]) - (x[1] - x[0]))[0] || [t, t];
    // the accents: silent from a second before the line until the hit has rung
    const lead = ev.beds[0].tease ? ev.beds[0] : null;
    const shut = ev.impacts.filter((t) => !lead || t > lead.to + 1).map((t) => { const g = gaps.filter(([, b]) => b < t - 1.2).at(-1); return [Math.max(0, (g && t - g[1] < 14 ? g[0] : t - 5) - 0.5), t + 0.8]; });
    if (short) { play = 1; longest = Infinity; bare = 0; }
    const cues = [];
    let out = 0;                     // where the last cue ended
    ev.beds.forEach((b, i) => {
        if (b.tease) { cues.push({ from: 0, to: b.to, off: 0, track: b.track, mood: b.mood, tease: true }); out = b.to; return; }
        const last = i === ev.beds.length - 1, len = b.to - b.from, mine = shut.filter(([, e]) => e > b.from && e < b.to);
        const put = (from, to) => {
            const w = mine.find(([a, e]) => e > from && a < to);
            const end = w ? w[0] : to;
            if (end - from >= 8) { cues.push({ from, to: Math.min(end, total), off: from > b.from + 20 && !last ? 60 : 0, track: b.track, mood: b.mood }); out = end; }
            return w ? w[1] : end;
        };
        let at = lead && i === 1 ? Math.max(lead.to + 2, rest(b.from, 4)[0]) : b.from;
        if (last && i && len > 40) at = Math.max(b.from, rest(Math.min(b.from + Math.min(30, len * 0.4), out + bare), 5)[0]);   // the last chapter opens on the voice alone
        let first = true;
        while (at < b.to - 12) {
            if (last) { at = Math.max(put(at, b.to), at + 1); continue; }   // the music carries the end
            const room = b.to - 5 - at, want = first ? Math.max(25, Math.min(len * play, longest)) : Math.min(longest * 0.65, room);
            const end = Math.min(want, room) === room ? b.to - 5 : rest(at + want, 5)[0];
            const stop = put(at, end);
            first = false;
            if (b.to - stop <= Math.max(12, bare + 15)) break;   // (not worth a cue of a few lines)
            // back after the line that matters, else at a turn of the voice before BARE is up
            const w = mine.find(([a, e]) => a >= stop && e <= stop + bare + 10);
            at = stop < end || !bare ? stop : w ? w[1] : rest(Math.min(stop + bare * 0.8, b.to - 30), bare * 0.15)[0];
        }
    });
    return short || !ev.airs?.length ? cues : withAirs(cues, ev, shut, rest, total);
}
// the music is there wherever the voice leaves the picture alone: a cue close by is stretched to it, else one of its own comes in
// with the silence and goes on under the first lines of the new thought
export function withAirs(cues, ev, shut, rest, total) {
    const free = (from, to) => { const w = shut.find(([a, e]) => e > from && a < to); return w && w[0] > from ? w[0] : w ? from : to; };
    for (const [a, b] of ev.airs) {
        if (cues.some((c) => c.from <= a + 0.3 && c.to >= b + 3)) continue;
        const from = a - 0.3, bed = ev.beds.findLast((x) => !x.tease && x.from <= b + 0.5) || ev.beds.find((x) => !x.tease);
        let to = free(from, Math.min(total, rest(b + 11, 4)[0]));
        if (!bed || to - from < b - a) continue;
        const before = cues.findLast((c) => !c.tease && c.to < b + 3 && c.to > a - 15 && c.from < a && free(c.to, to) === to), after = cues.find((c) => !c.tease && c.from > a - 0.3 && c.from < to + 10);
        if (after) { if (free(from, after.from) === after.from) { for (const c of cues) if (c !== after && c.from < from && c.to > from) c.to = from; after.from = from; continue; } to = Math.min(to, after.from); }
        if (before) before.to = to;
        else if (!cues.some((c) => c.from < to && c.to > from)) cues.push({ from, to, off: 60, track: bed.track, mood: bed.mood, air: true });
    }
    return cues.sort((x, y) => x.from - y.from);
}

async function track(t, cache, log) {
    const f = join(cache, `${t.title}.mp3`);
    if (existsSync(f)) return f;
    mkdirSync(cache, { recursive: true });
    try {
        const r = await fetch(MUSIC.base + encodeURIComponent(`${t.title}.mp3`));
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        await pipeline(Readable.fromWeb(r.body), createWriteStream(`${f}.part`));
        renameSync(`${f}.part`, f);
        return f;
    } catch (e) { log(`Музика: „${t.title}“ не се свали (${e.message})`); return null; }
}

// the synthesised sounds (mono, 48 kHz), as lavfi sources
const SFX = {
    // a deep hit: a falling sub tone with a short noisy attack, a long tail
    impact: `aevalsrc='0.85*sin(2*PI*(58-26*t)*t)*exp(-2.6*t)+0.30*(random(0)*2-1)*exp(-22*t)':s=${RATE}:d=2.2,lowpass=f=2400,aecho=0.6:0.5:60|140:0.25|0.15`,
    // a low swell: three soft partials rising and dying away
    swell: `aevalsrc='(0.35*sin(2*PI*43.6*t)+0.22*sin(2*PI*65.4*t)+0.12*sin(2*PI*87.3*t))*sin(PI*t/3.2)^2':s=${RATE}:d=3.2,lowpass=f=900`,
    // air passing: shaped pink noise
    boom: `aevalsrc='0.9*sin(2*PI*(62-26*t)*t)*exp(-3.2*t)+0.35*(random(0)*2-1)*exp(-26*t)':s=${RATE}:d=1.4,lowpass=f=2600`,
    // the hit under a teaser's last word: a drum heard on a phone too (its knock and overtones, not only the sub), short, so the word
    // stands over it; the hall is given to it by the intro
    blow: `aevalsrc='0.62*tanh(2.4*sin(2*PI*(40*t+4.9*(1-exp(-t/0.07))))*exp(-t/0.26))+0.30*sin(2*PI*(148*t+2.2*(1-exp(-t/0.03))))*exp(-t/0.055)+0.22*(random(0)*2-1)*exp(-t/0.018)':s=${RATE}:d=1.6,lowpass=f=1100`,
    swish: `anoisesrc=c=pink:r=${RATE}:d=0.35:a=0.5,highpass=f=700,volume='sin(PI*t/0.35)^2':eval=frame`,
    rise: `anoisesrc=c=pink:r=${RATE}:d=2.2:a=0.6,highpass=f=500,volume='pow(t/2.2,3)':eval=frame`,
    whoosh: `anoisesrc=c=pink:r=${RATE}:d=1.1:a=0.5,highpass=f=300,lowpass=f=5000,volume='sin(PI*pow(t/1.1,1.6))^2':eval=frame`,
};

// the music's own sound: even, out of the way of the consonants, without a sharp top
const TONE = `aresample=${RATE},aformat=channel_layouts=stereo,acompressor=threshold=-30dB:ratio=2:attack=200:release=1500,highpass=f=80,equalizer=f=2800:t=q:w=1:g=-5,highshelf=f=6500:g=-4`;
const ffmpeg = (args) => new Promise((done) => { const p = spawn('ffmpeg', args); let err = ''; p.stderr.on('data', (d) => { err += d; }); p.on('close', (code) => done({ code, err })); });

// how much louder a teaser's last word must be, dB: a reader drops the voice at the end of a sentence, and there the word was
// lost under its own hit. As loud as the teaser's other words, and a little more
export function wordLift(pcm, rate, { a, b, from }) {
    const F = Math.round(rate * 0.05), level = (x, y) => { const o = []; for (let i = Math.round(x * rate); i + F <= y * rate; i += F) { let e = 0; for (let k = i; k < i + F; k++) e += pcm[k] * pcm[k]; o.push(20 * Math.log10(Math.sqrt(e / F) / 32768 + 1e-9)); } o.sort((p, q) => q - p); return o.length ? o[Math.floor(o.length * 0.2)] : null; };
    const mine = level(a, b), rest = level(0, from);
    return mine == null || rest == null ? 0 : Math.round(Math.min(9, Math.max(0, rest + 1 - mine)) * 10) / 10;
}

// where a teaser's music starts in its track: the `len` seconds that are strongest and still growing (a track's own
// beginning is mostly a slow one)
async function strongest(file, len) {
    const { err } = await ffmpeg(['-hide_banner', '-nostats', '-t', '150', '-i', file, '-af', 'ebur128', '-f', 'null', '-']);
    const s = [...err.matchAll(/t:\s*([\d.]+)\s+TARGET.*?S:\s*(-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]).filter(([t]) => t >= 3);
    const mean = (a, b) => { const x = s.filter(([t]) => t >= a && t < b); return x.reduce((p, q) => p + q[1], 0) / Math.max(1, x.length); };
    let best = [0, -Infinity];
    for (let a = 3; a + len < (s.at(-1)?.[0] ?? 0) - 1; a += 1) { const v = mean(a, a + len) + 0.5 * (mean(a + len * 0.7, a + len) - mean(a, a + len * 0.3)); if (v > best[1]) best = [a, v]; }
    return best[0];
}

// voice (any audio) → out (m4a or wav): the voice over the music, with the sounds; returns the titles used, or null
export async function mixSound(dir, plan, voiceIn, out, { log = console.log, cache = process.env.MUSIC_CACHE || join(homedir(), '.cache', 'godeeper-music'), cueing = {}, map = null } = {}) {
    const r = spawnSync('ffmpeg', ['-v', 'error', '-i', voiceIn, '-ac', '1', '-ar', '16000', '-f', 's16le', 'pipe:1'], { maxBuffer: 1 << 30 });
    if (r.status) { log('Звук: гласът не се прочете'); return null; }
    const pcm = new Int16Array(r.stdout.buffer, r.stdout.byteOffset, r.stdout.byteLength >> 1);
    const total = pcm.length / 16000, gaps = pausesOf(pcm, 16000);
    const word = plan.format !== 'short' && plan.ident ? lastWord(pcm, 16000, plan.ident.end) : null;
    const ev = soundEvents(plan, gaps, total, word), up = ev.blow ? wordLift(pcm, 16000, word) : 0;
    const files = new Map();
    for (const b of ev.beds) if (!files.has(b.track.title)) files.set(b.track.title, await track(b.track, cache, log));
    // a track that did not download: one that did, rather than a chapter without music
    const spare = ev.beds.map((b) => b.track).find((t) => files.get(t.title));
    if (spare && !plan.bed) for (const b of ev.beds) if (!files.get(b.track.title)) b.track = spare;
    const cues = musicCues(ev, gaps, total, { short: plan.format === 'short', ...cueing }).filter((c) => files.get(c.track.title));
    if (!cues.length) { log('Звук: без музика (нито една не се свали) — гласът остава сам'); return null; }
    for (const c of cues) if (c.tease) c.off = await strongest(files.get(c.track.title), c.to);
    const src = (c) => ['-stream_loop', '-1', '-ss', String(c.off), '-t', (c.to - c.from).toFixed(3), '-i', files.get(c.track.title)];
    await Promise.all(cues.map(async (c) => {
        const { err } = await ffmpeg(['-hide_banner', '-nostats', ...src(c), '-af', `${TONE},ebur128`, '-f', 'null', '-']);
        const i = Number(err.slice(err.lastIndexOf('Summary')).match(/I:\s+(-?[\d.]+)/)?.[1]);
        c.i = i > -50 ? i : c.track.i;
    }));
    const inputs = ['-i', voiceIn], parts = [];
    cues.forEach((c, k) => {
        const len = c.to - c.from, fin = c.tease ? 0.15 : c.from < 1 ? 1.2 : ev.airs?.some(([a]) => Math.abs(c.from - a) < 0.6) ? 1 : 2.5, fout = c.tease ? 0.12 : c.to >= total - 0.1 ? 2.5 : 4;
        inputs.push(...src(c));
        parts.push(`[${k + 1}:a]${TONE},asetpts=N/SR/TB,volume=${(VOICE - UNDER + (c.tease ? NEAR_BY : 0) - c.i).toFixed(1)}dB,afade=t=in:d=${fin}:curve=qsin,afade=t=out:st=${(len - fout).toFixed(3)}:d=${fout}:curve=qsin,adelay=${Math.round(c.from * 1000)}:all=1[c${k}]`);
    });
    // in a pause of the voice (≥ 1.2 s: the pauses for thought, the end) the music rises, eased over half a second
    const lifts = gaps.filter(([a, b]) => b - a >= 1.2).slice(0, 40);
    const alone = ([a, b]) => (ev.airs || []).some(([x, y]) => x < b && y > a), rise = (x) => (10 ** ((alone(x) ? AIR : LIFT) / 20) - 1).toFixed(2);
    const lift = lifts.length ? `volume='1+(${lifts.map(([a, b]) => `${rise([a, b])}*min(1,max(0,(t-${a.toFixed(2)})/0.5))*min(1,max(0,(${b.toFixed(2)}-t)/0.5))`).join('+')})':eval=frame` : 'anull';
    parts.push(`${cues.map((_, k) => `[c${k}]`).join('')}amix=inputs=${cues.length}:normalize=0:duration=longest,${lift},apad,atrim=0:${total.toFixed(3)}[music]`);
    parts.push(`anoisesrc=c=brown:r=${RATE}:a=0.5:d=${total.toFixed(3)},highpass=f=60,lowpass=f=900,volume=-36dB,aformat=channel_layouts=stereo[room]`);
    parts.push(`[0:a]aresample=${RATE},aformat=channel_layouts=mono,loudnorm=I=${VOICE}:TP=-2:LRA=11,aresample=${RATE},apad,atrim=0:${total.toFixed(3)}${up ? `,volume='1+${(10 ** (up / 20) - 1).toFixed(3)}*min(1,max(0,(t-${(word.a - 0.05).toFixed(3)})/0.04))*min(1,max(0,(${(word.b + 0.12).toFixed(3)}-t)/0.08))':eval=frame:precision=float,alimiter=limit=0.8:level=0` : ''},pan=stereo|c0=c0|c1=c0[v]`);
    // the sounds at their moments
    const fx = [];
    const add = (sfx, t, gain) => { parts.push(`${sfx},volume=${gain}dB,aformat=channel_layouts=stereo,adelay=${Math.max(0, Math.round(t * 1000))}:all=1[x${fx.length}]`); fx.push(`[x${fx.length}]`); };
    for (const t of ev.impacts) add(SFX.impact, t - 0.03, -6);
    for (const t of ev.swells) add(SFX.swell, t, -9);
    for (const t of ev.whooshes) add(SFX.whoosh, t - 0.9, -20);
    (ev.booms || []).forEach((t, i, l) => add(SFX.boom, t - 0.02, i === l.length - 1 && !ev.blow ? -4 : -7));
    if (ev.blow) add(SFX.blow, ev.blow + 0.02, BLOW);
    for (const t of ev.swishes || []) add(SFX.swish, t - 0.17, -19);
    if (ev.rise) add(SFX.rise, ev.rise - 2.2, ev.blow ? -13 : -9);
    const layers = ['[v]', '[music]', '[room]', ...fx];
    parts.push(`${layers.join('')}amix=inputs=${layers.length}:normalize=0:duration=first,loudnorm=I=-14:TP=-1.5:LRA=11,aresample=${RATE},apad,atrim=0:${total.toFixed(3)}[out]`);
    const enc = /\.wav$/i.test(out) ? ['-c:a', 'pcm_s16le'] : ['-c:a', 'aac', '-b:a', '192k'];
    // (the channel's intro is put into the finished mix, then it is encoded once)
    const ident = plan.format !== 'short' && plan.ident ? plan.ident : null, raw = ident ? `${out}.ident.wav` : out;
    const m = await ffmpeg(['-v', 'error', '-y', ...inputs, '-filter_complex', parts.join(';'), '-map', '[out]', '-ar', String(RATE), ...(ident ? ['-c:a', 'pcm_s16le'] : enc), raw]);
    if (m.code) { log(`Звук: смесването не стана (${m.err.slice(-300)})`); return null; }
    if (ident) {
        (await import('./intro.mjs')).identSound(raw, voiceIn, ident);
        const e = await ffmpeg(['-v', 'error', '-y', '-i', raw, ...enc, out]);
        rmSync(raw, { force: true });
        if (e.code) { log(`Звук: ${e.err.slice(-300)}`); return null; }
    }
    // where the music is, for the audience report (scripts/youtube.mjs report <video> <run>)
    if (map) writeFileSync(map, JSON.stringify({ total, music: cues.map((c) => [c.from, c.to].map((t) => Math.round(t * 10) / 10)), accents: ev.impacts }));
    const titles = [...new Set(cues.map((b) => b.track.title))];
    log(`Звук: музика в ${Math.round(100 * cues.reduce((a, c) => a + c.to - c.from, 0) / total)} % от филма (${cues.map((c) => `${Math.round(c.from)}–${Math.round(c.to)} ${c.mood}: ${c.track.title}`).join('; ')}), ${ev.impacts.length} удара, ${ev.swells.length} тътена, ${ev.whooshes.length} прехода`);
    return titles;
}

export const creditOf = (titles) => (titles?.length ? MUSIC.credit.replace('{titles}', titles.map((t) => `“${t}”`).join(', ')) : '');

if (process.argv[1] && import.meta.url === `file://${resolve(process.argv[1])}`) {
    const dir = resolve(process.argv[2] || '.');
    const plan = JSON.parse(readFileSync(join(dir, 'plan.json'), 'utf8'));
    const t = await mixSound(dir, plan, process.argv[3] || join(dir, 'voice.wav'), process.argv[4] || join(dir, 'mix.wav'));
    if (t) console.log(creditOf(t));
}
