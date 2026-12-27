#!/usr/bin/env node
// The sound designer: the narration laid on a music bed and marked by sound at the moments the edit
// already marks with the picture (no model, ffmpeg only, free):
//  · a bed per chapter, by the chapter's mood (the package: tension, mystery, somber, resolve; else by
//    the episode's order) — Kevin MacLeod, CC BY 4.0 (video/music.json); beds cross over 2 s at a
//    chapter change; the bed ducks ~10 dB under the voice and rises in its pauses, so no silence is
//    ever dead (a digital silence after the last word sounded like a hard stop, even where the word
//    had faded);
//  · a pause for thought, accent (the picture freezes and darkens on the last word): a deep impact on
//    that word;
//  · a pause for thought, reflection (the picture comes to rest and fades): a low swell under it;
//  · a chapter change: a whoosh into the new chapter;
//  · the end: the bed swells in the last pause and fades with the picture.
// The sounds are made here (synthesised: no licence, nothing for Content ID to claim). The whole mix
// is levelled to YouTube's loudness (-14 LUFS).
//
//   node scripts/video/sound.mjs <dir> [voice in] [mix out]     (plan.json in <dir>; default voice.wav → mix.wav)
import { readFileSync, existsSync, mkdirSync, createWriteStream, renameSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fitToVoice, pausesOf } from './fit.mjs';

const MUSIC = JSON.parse(readFileSync(new URL('../../video/music.json', import.meta.url), 'utf8'));
const RATE = 48000;
export const BED = -20;          // LUFS of a bed before ducking (the voice is levelled to -16): in the pauses ~12 dB under the voice, under it ~22 dB
const XF = 2;                    // seconds two beds cross at a chapter change
const ORDER = ['mystery', 'tension', 'tension', 'mystery', 'somber', 'resolve'];

// the mood of each chapter: the package's, else by its place in the episode (the last one resolves)
export function moods(chapters) {
    return chapters.map((c, i) => (MUSIC.moods[c.mood] ? c.mood : i === chapters.length - 1 && i > 0 ? 'resolve' : ORDER[Math.min(i, ORDER.length - 2)]));
}

// what the sound marks, in seconds of the film: { beds: [{ from, to, mood, track }], impacts, swells, whooshes }
export function soundEvents(plan, pauses = [], total = plan.total) {
    const fps = 25;
    const shots = (plan.shots || []).map((s) => ({ ...s, beat: s.beat ? { ...s.beat } : undefined }));
    if (pauses.length) fitToVoice(shots, pauses, fps);
    let chapters = (plan.package?.chapters || []).filter((c) => c.t >= 0 && c.t < total - 5);
    // (a Short: one bed, tense — it must grip from the first second)
    if (!chapters.length || chapters[0].t > 0.5) chapters = [{ t: 0, mood: plan.format === 'short' ? 'tension' : chapters[0]?.mood }, ...chapters];
    const m = moods(chapters);
    // a film opens on an everyday scene and a question: mystery, not tension (a Short keeps its grip)
    if (plan.format !== 'short' && m[0] === 'tension') m[0] = 'mystery';
    // no track twice in one film: the next unused one of the mood, else of the nearest mood
    const usedT = new Set();
    const NEAR = { mystery: ['somber', 'tension', 'resolve'], tension: ['mystery', 'somber', 'resolve'], somber: ['mystery', 'tension', 'resolve'], resolve: ['mystery', 'somber', 'tension'] };
    const beds = chapters.map((c, i) => {
        const list = MUSIC.moods[m[i]];
        const fresh = [m[i], ...(NEAR[m[i]] || [])].flatMap((md) => (MUSIC.moods[md] || []).map((t) => ({ md, t }))).find(({ t }) => !usedT.has(t.title));
        const pick = fresh || { md: m[i], t: list[i % list.length] };
        usedT.add(pick.t.title);
        return { from: c.t, to: i + 1 < chapters.length ? chapters[i + 1].t : total, mood: pick.md, track: pick.t };
    });
    const impacts = [], swells = [];
    for (const s of shots) if (s.beat?.at > 0) (s.beat.style === 'accent' ? impacts : swells).push(Math.round((s.start + s.beat.at) * 100) / 100);
    let whooshes = chapters.slice(1).map((c) => c.t);
    // never tiring: at most one sound in 15 s (an accent's impact first, then a reflection's swell, then
    // a chapter's whoosh) — the sounds mark the few turns the edit marks, they never decorate
    const GAP = 15, kept = [];
    const keep = (list) => list.filter((t) => { if (kept.some((k) => Math.abs(k - t) < GAP)) return false; kept.push(t); return true; });
    const imp = keep(impacts), sw = keep(swells);
    whooshes = keep(whooshes);
    return { beds, impacts: imp, swells: sw, whooshes };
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
    whoosh: `anoisesrc=c=pink:r=${RATE}:d=1.1:a=0.5,highpass=f=300,lowpass=f=5000,volume='sin(PI*pow(t/1.1,1.6))^2':eval=frame`,
};

// voice (any audio) → out (m4a or wav): the voice over the beds, with the sounds; returns the titles used, or null
export async function mixSound(dir, plan, voiceIn, out, { log = console.log, cache = process.env.MUSIC_CACHE || join(homedir(), '.cache', 'godeeper-music') } = {}) {
    const r = spawnSync('ffmpeg', ['-v', 'error', '-i', voiceIn, '-ac', '1', '-ar', '16000', '-f', 's16le', 'pipe:1'], { maxBuffer: 1 << 30 });
    if (r.status) { log('Звук: гласът не се прочете'); return null; }
    const pcm = new Int16Array(r.stdout.buffer, r.stdout.byteOffset, r.stdout.byteLength >> 1);
    const total = pcm.length / 16000;
    const ev = soundEvents(plan, pausesOf(pcm, 16000), total);
    const files = new Map();
    for (const b of ev.beds) if (!files.has(b.track.title)) files.set(b.track.title, await track(b.track, cache, log));
    const beds = ev.beds.filter((b) => files.get(b.track.title));
    if (!beds.length) { log('Звук: без музика (нито една не се свали) — гласът остава сам'); return null; }
    const inputs = ['-i', voiceIn], parts = [];
    let k = 1;
    // the beds: each its chapter (+ the crossing), looped if shorter, levelled, faded in and out
    beds.forEach((b, i) => {
        const from = Math.max(0, b.from - (i ? XF / 2 : 0)), to = Math.min(total, b.to + (i < beds.length - 1 ? XF / 2 : 0)), len = to - from;
        inputs.push('-stream_loop', '-1', '-i', files.get(b.track.title));
        const fin = i ? XF : 2.5, fout = i < beds.length - 1 ? XF : 2.5;
        parts.push(`[${k}:a]aresample=${RATE},aformat=channel_layouts=mono,atrim=0:${len.toFixed(3)},asetpts=N/SR/TB,volume=${(-30 - b.track.i).toFixed(1)}dB,acompressor=threshold=-36dB:ratio=3:attack=200:release=1500,volume=${BED + 30}dB,highpass=f=90,equalizer=f=2500:t=q:w=1.2:g=-5,afade=t=in:d=${fin}:curve=qsin,afade=t=out:st=${(len - fout).toFixed(3)}:d=${fout}:curve=qsin,adelay=${Math.round(from * 1000)}:all=1[b${i}]`);
        k++;
    });
    parts.push(`${beds.map((_, i) => `[b${i}]`).join('')}amix=inputs=${beds.length}:normalize=0:duration=longest,apad,atrim=0:${total.toFixed(3)}[bed]`);
    // the voice: levelled, split to key the ducking
    parts.push(`[0:a]aresample=${RATE},aformat=channel_layouts=mono,loudnorm=I=-16:TP=-2:LRA=11,aresample=${RATE},apad,atrim=0:${total.toFixed(3)},asplit=2[v][key]`);
    // in a pause of the voice (≥ 1.5 s: the pauses for thought, the end) the bed rises ~5 dB, eased in and
    // out over 0.4 s — the pause is a moment of music, not a drop into near-silence (measured on the
    // detox film: −21 to −27 LUFS in the pauses under a voice at −16)
    const lifts = pausesOf(pcm, 16000).filter(([a, b]) => b - a >= 1.5).slice(0, 40);
    const lift = lifts.length ? `,volume='1+0.78*(${lifts.map(([a, b]) => `min(1,max(0,(t-${a.toFixed(2)})/0.4))*min(1,max(0,(${b.toFixed(2)}-t)/0.4))`).join('+')})':eval=frame` : '';
    parts.push(`[bed]anull${lift}[bedl]`);
    parts.push(`[bedl][key]sidechaincompress=threshold=0.012:ratio=2:attack=20:release=260:knee=4[duck]`);
    // the sounds at their moments
    const fx = [];
    const add = (src, t, gain) => { parts.push(`${src},volume=${gain}dB,adelay=${Math.max(0, Math.round(t * 1000))}:all=1[x${fx.length}]`); fx.push(`[x${fx.length}]`); };
    for (const t of ev.impacts) add(SFX.impact, t - 0.03, -6);
    for (const t of ev.swells) add(SFX.swell, t, -9);
    for (const t of ev.whooshes) add(SFX.whoosh, t - 0.9, -17);
    const layers = ['[v]', '[duck]', ...fx];
    parts.push(`${layers.join('')}amix=inputs=${layers.length}:normalize=0:duration=first,loudnorm=I=-14:TP=-1.5:LRA=11,aresample=${RATE},apad,atrim=0:${total.toFixed(3)}[out]`);
    const enc = /\.wav$/i.test(out) ? ['-c:a', 'pcm_s16le'] : ['-c:a', 'aac', '-b:a', '160k'];
    const m = spawnSync('ffmpeg', ['-v', 'error', '-y', ...inputs, '-filter_complex', parts.join(';'), '-map', '[out]', '-ac', '1', '-ar', String(RATE), ...enc, out], { maxBuffer: 1 << 26 });
    if (m.status) { log(`Звук: смесването не стана (${String(m.stderr).slice(-300)})`); return null; }
    const titles = [...new Set(beds.map((b) => b.track.title))];
    log(`Звук: ${beds.length} глави с музика (${beds.map((b) => `${b.mood}: ${b.track.title}`).join('; ')}), ${ev.impacts.length} удара, ${ev.swells.length} тътена, ${ev.whooshes.length} прехода`);
    return titles;
}

export const creditOf = (titles) => (titles?.length ? MUSIC.credit.replace('{titles}', titles.map((t) => `“${t}”`).join(', ')) : '');

if (process.argv[1] && import.meta.url === `file://${resolve(process.argv[1])}`) {
    const dir = resolve(process.argv[2] || '.');
    const plan = JSON.parse(readFileSync(join(dir, 'plan.json'), 'utf8'));
    const t = await mixSound(dir, plan, process.argv[3] || join(dir, 'voice.wav'), process.argv[4] || join(dir, 'mix.wav'));
    if (t) console.log(creditOf(t));
}
