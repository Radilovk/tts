#!/usr/bin/env node
// Vertical Shorts from the finished film (no model, ffmpeg only): the package's three moments, each
// 1080×1920 — the film in the middle over its own blurred picture, the hook on top, subtitles under
// the picture — plus a folder with its title and description in every language, Bulgarian subtitles,
// tags and a comment that leads to the whole film. youtube.mjs meta-shorts puts them on the uploads.
//
//   node scripts/video/shorts.mjs <dir>     <dir>: the finished film (plan.json, video.mp4, captions.srt)
//   → <dir>/shorts/short-N.mp4, <dir>/shorts/short-N/…

import { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { label } from './locales.mjs';
import { mixSound, soundEvents, creditOf } from './sound.mjs';

const sec = (t) => { const [h, m, s] = t.replace(',', '.').split(':'); return +h * 3600 + +m * 60 + +s; };
const ts = (t) => { const ms = Math.max(0, Math.round(t * 1000)); const p = (n, w = 2) => String(n).padStart(w, '0'); return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`; };
export const readSrt = (f) => readFileSync(f, 'utf8').trim().split(/\n\s*\n/).map((b) => { const l = b.split('\n'); const [a, z] = l[1].split(' --> ').map(sec); return { a, z, text: l.slice(2).join(' ') }; });
export const wrap = (t, n) => { const out = []; let cur = ''; for (const w of String(t).split(/\s+/)) { if ((cur + ' ' + w).trim().length > n && cur) { out.push(cur); cur = w; } else cur = (cur + ' ' + w).trim(); } if (cur) out.push(cur); return out.join('\n'); };
// a long subtitle in pieces of ≤ n words (7; an upright Short 3, big, in the middle of the screen), timed by
// their share of the letters
export const chunks = (s, n = 7) => {
    const w = s.text.split(/\s+/), parts = [];
    for (let i = 0; i < w.length; i += n) parts.push(w.slice(i, i + n).join(' '));
    if (parts.length > 1 && parts.at(-1).split(' ').length < Math.min(3, n)) { const l = parts.pop(); parts[parts.length - 1] += ' ' + l; }
    const tot = parts.reduce((a, p) => a + p.length, 0);
    let t = s.a;
    return parts.map((p) => { const d = ((s.z - s.a) * p.length) / tot; const r = { a: t, z: t + d, text: p }; t += d; return r; });
};
// the subtitles of [a, z], moved to start at 0
export const window = (subs, a, z, split = false, n = 7) => subs.filter((s) => s.z > a + 0.2 && s.a < z - 0.2).flatMap((s) => (split ? chunks(s, n) : [s]))
    .map((s, i) => `${i + 1}\n${ts(Math.max(0, s.a - a))} --> ${ts(Math.min(z, s.z) - a)}\n${s.text}\n`).join('\n');
const FONT = ['/usr/share/fonts/opentype/inter/Inter-Black.otf', '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf'].find(existsSync);

// A film's moment made again upright: the shots that start in [from, to] and the voice, at 1080×1920
// (short-cut.mjs cutPlan; render.mjs renderShard). → { file, a, z, work, own: the plan of its own music } or null
async function upright(dir, plan, from, to, n, log) {
    const work = join(dir, 'shorts', `work-${n}`);
    try {
        const { cutPlan } = await import('./short-cut.mjs');
        const { renderShard } = await import('./render.mjs');
        const { SHORT_END } = await import('./short-script.mjs');
        const { a, z, plan: p } = cutPlan(plan, from, to + 0.3);
        mkdirSync(work, { recursive: true });
        writeFileSync(join(work, 'plan.json'), JSON.stringify(p));
        await renderShard(work, 0, 1);
        const part = readdirSync(work).find((f) => /^part-\d+\.mp4$/.test(f));
        if (!part) throw new Error('няма рендирана част');
        const file = join(work, 'piece.mp4');
        // the film's music comes and goes with the film's chapters: a Short gets its own, the same theme all
        // the way (from the film, so its credit holds); if that fails, the film's mix as it is
        let sound = null, own = null;
        if (existsSync(join(dir, 'mix.m4a'))) {
            const bed = soundEvents(plan).beds.find((b) => b.from <= a + 1 && b.to > a + 1), cut = join(work, 'cut.wav');
            spawnSync('ffmpeg', ['-v', 'error', '-y', '-ss', String(a), '-to', String(z), '-i', join(dir, 'voice.wav'), cut]);
            const mine = bed && { ...p, format: 'short', package: {}, bed: { mood: bed.mood, track: bed.track } };
            if (mine && await mixSound(work, mine, cut, join(work, 'mix.wav'), { log: () => {} }).catch(() => null)) { sound = ['-i', join(work, 'mix.wav')]; own = mine; }
        }
        const mixed = !!sound || existsSync(join(dir, 'mix.m4a'));
        const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', join(work, part), ...(sound || ['-ss', String(a), '-to', String(z), '-i', join(dir, mixed ? 'mix.m4a' : 'voice.wav')]),
            // (the film's sound designer's mix when there is one: the music fades out with the Short)
            '-filter_complex', `[1:a]aformat=channel_layouts=${mixed ? 'stereo' : 'mono'},afade=t=out:st=${(z - a - (mixed ? 0.8 : 0.05)).toFixed(3)}:d=${mixed ? 0.8 : 0.05},apad=pad_dur=${SHORT_END}[v]`, '-map', '0:v', '-map', '[v]', '-c:v', 'copy', '-c:a', 'pcm_s16le', '-shortest', file]);
        if (r.status) throw new Error(String(r.stderr).slice(0, 200));
        log(`Short ${n}: изправен, ${(z - a).toFixed(1)} с, ${p.shots.length} кадъра`);
        return { file, a, z, work, own };
    } catch (e) {
        log(`Short ${n}: изправеното рендиране не стана (${e.message}) — широкият кадър в изправена рамка`);
        rmSync(work, { recursive: true, force: true });
        return null;
    }
}

export async function shorts(dir, { log = console.log } = {}) {
    const plan = JSON.parse(readFileSync(join(dir, 'plan.json'), 'utf8'));
    const P = plan.package || {};
    // a Short of its own (make-video.mjs --format short): the whole video, the package's first title on top
    const standalone = plan.format === 'short';
    // (already made when the video was finished: render.mjs finish)
    if (standalone && existsSync(join(dir, 'shorts', 'short-1.mp4')) && existsSync(join(dir, 'shorts', 'short-1', 'plan.json'))) { log('Short: вече е готов'); return [join(dir, 'shorts', 'short-1.mp4')]; }
    const length = () => Number(spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', join(dir, 'video.mp4')]).stdout?.toString()) || 0;
    const list = standalone && existsSync(join(dir, 'video.mp4'))
        ? [{ start: 0.15, end: length() - 0.3, hook: P.thumbs?.[0] || P.titles?.[0] || { main: plan.title }, title: P.titles?.[0] || { main: plan.title }, line: P.hook }]
        : P.shorts || [];
    if (!list.length || !existsSync(join(dir, 'video.mp4'))) { log('Shorts: няма моменти или видео'); return []; }
    const main = plan.lang || 'en';
    const subs = existsSync(join(dir, 'captions.srt')) ? readSrt(join(dir, 'captions.srt')) : [];
    // the Bulgarian dub's sentences (one subtitle a sentence, as in the main captions) — on the main times
    const bgSrt = [join(dir, 'dubs', 'captions-bg.srt'), join(dir, 'captions-bg.srt')].find(existsSync);
    const bg = bgSrt && main !== 'bg' ? readSrt(bgSrt) : null;
    const out = join(dir, 'shorts');
    mkdirSync(out, { recursive: true });
    const made = [];
    for (const [k, sh] of list.entries()) {
        const n = k + 1;
        let a = Math.max(0, sh.start - 0.15), z = sh.end + 0.3;
        // a film's moment is made again upright (its shots fill 1080×1920), not the wide film in a
        // vertical frame; if that fails, the wide one over its blurred copy as before
        const piece = !standalone && plan.shots?.length && existsSync(join(dir, 'voice.wav')) ? await upright(dir, plan, sh.start, sh.end, n, log) : null;
        if (piece) ({ a, z } = piece);
        const f = join(out, `short-${n}`);
        mkdirSync(f, { recursive: true });
        // the picture
        // an upright video (a Short of its own) keeps its full frame: only the title on top and the subtitles
        const isUpright = !!piece || standalone && /^1080,1920/.test(String(spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', join(dir, 'video.mp4')]).stdout));
        const hookText = sh.hook?.main || sh.title?.main || '';
        const hook = join(f, 'hook.txt'); writeFileSync(hook, isUpright ? wrap(hookText.toUpperCase(), 13) : wrap(hookText, 24));
        // (upright: the words in threes, big, thick outline, above YouTube's buttons — the Shorts way of reading)
        const srt = join(f, 'burn.srt'); writeFileSync(srt, window(subs, a, z, true, isUpright ? 3 : 7));
        // (upright: the hook is the poster of the first 2.8 s — huge, in capitals, in the middle of a darkened
        // first picture: the frame a viewer sees in the feed before deciding to stay; then the picture and
        // the spoken words carry it)
        // (each line its own drawtext, so every line is centred)
        const poster = isUpright ? wrap(hookText.toUpperCase(), 12).split('\n').map((l, k, all) => {
            const lf = join(f, `hook-${k}.txt`); writeFileSync(lf, l);
            return `drawtext=fontfile=${FONT}:textfile=${lf}:expansion=none:fontsize=118:fontcolor=0xFFE600:borderw=10:bordercolor=black:x=(w-text_w)/2:y=${Math.round(1920 / 2 - 330 - (all.length * 135) / 2 + k * 135)}:enable='lt(t,2.8)'`;
        }).join(',') : '';
        const vf = isUpright ? `[0:v]drawbox=x=0:y=0:w=iw:h=ih:color=black@0.55:t=fill:enable='lt(t,2.8)',${poster},`
            + `subtitles=${srt}:force_style='FontName=${/Inter/.test(FONT) ? 'Inter' : 'DejaVu Sans'},Bold=1,FontSize=17,PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,BorderStyle=1,Outline=2.6,Shadow=1,Alignment=2,MarginV=105,MarginL=18,MarginR=18'`
            : `[0:v]split[a][b];[a]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,gblur=sigma=30,eq=brightness=-0.18[bg];[b]scale=1080:-2[fg];[bg][fg]overlay=0:(H-h)/2-60,`
            + `drawtext=fontfile=${FONT}:textfile=${hook}:expansion=none:fontsize=74:fontcolor=white:line_spacing=14:x=(w-text_w)/2:y=300:shadowcolor=black@0.6:shadowx=3:shadowy=3,`
            + `subtitles=${srt}:force_style='FontName=${/Inter/.test(FONT) ? 'Inter' : 'DejaVu Sans'},Bold=1,FontSize=13,PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,BorderStyle=1,Outline=1.2,Shadow=0,Alignment=2,MarginV=62,MarginL=20,MarginR=20'`;
        const video = join(out, `short-${n}.mp4`);
        const r = spawnSync('ffmpeg', ['-v', 'error', '-y', ...(piece ? ['-i', piece.file] : ['-ss', String(a), '-to', String(z), '-i', join(dir, 'video.mp4')]), '-filter_complex', vf, '-map', '0:a:0', '-c:v', 'libx264', '-preset', 'medium', '-crf', '19', '-pix_fmt', 'yuv420p', '-r', '30', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', video]);
        rmSync(srt, { force: true }); rmSync(hook, { force: true });
        for (const x of readdirSync(f).filter((x) => /^hook-\d+\.txt$/.test(x))) rmSync(join(f, x), { force: true });
        if (piece) rmSync(piece.work, { recursive: true, force: true });
        if (r.status) { log(`Short ${n}: ${String(r.stderr).slice(0, 300)}`); continue; }
        if (standalone) {
            // its own texts: the video's descriptions (sources, the AI note) in every language, "#Shorts" in the title
            for (const d of readdirSync(dir).filter((x) => /^description(-[a-zA-Z-]+)?\.txt$/.test(x))) {
                const t = readFileSync(join(dir, d), 'utf8').split('\n');
                if (!/#Shorts/i.test(t[0])) t[0] = `${t[0]} #Shorts`;
                writeFileSync(join(f, d), t.join('\n'));
            }
            for (const c of readdirSync(dir).filter((x) => /^captions-[a-z]{2}\.srt$/.test(x))) writeFileSync(join(f, c), window(readSrt(join(dir, c)), a, z));
            for (const x of ['tags.txt', 'credits.txt']) if (existsSync(join(dir, x))) writeFileSync(join(f, x === 'credits.txt' ? 'comment.txt' : x), readFileSync(join(dir, x)));
            writeFileSync(join(f, 'plan.json'), JSON.stringify({ lang: main, category: plan.category, duration: +(z - a).toFixed(2) }));
            made.push(video);
            continue;
        }
        // the texts: {{VIDEO}} becomes the film's link when they are put on YouTube
        // (the music's author is named here too, as its licence asks)
        const themes = piece?.own ? [piece.own.bed.track.title] : existsSync(join(dir, 'mix.m4a')) ? soundEvents(plan).beds.filter((b) => b.from < z && b.to > a).map((b) => b.track.title) : [];
        const text = (l, title, line) => [`${title} #Shorts`, line, `${label(l).film}: https://youtu.be/{{VIDEO}}`, creditOf(themes), `${label(l).tags} #Shorts`].filter(Boolean).join('\n\n') + '\n';
        writeFileSync(join(f, 'description.txt'), text(main, sh.title?.main || sh.hook?.main || plan.title, sh.line?.main || ''));
        if (main !== 'bg' && (sh.title?.bg || sh.hook?.bg)) writeFileSync(join(f, 'description-bg.txt'), text('bg', sh.title?.bg || sh.hook?.bg, sh.line?.bg || ''));
        for (const [l, x] of Object.entries(P.i18n || {})) if (x.shorts?.[k]) writeFileSync(join(f, `description-${l}.txt`), text(l, x.shorts[k].title, x.shorts[k].line));
        if (bg && bg.length === subs.length) writeFileSync(join(f, 'captions-bg.srt'), window(subs.map((s, i) => ({ ...s, text: bg[i].text })), a, z));
        writeFileSync(join(f, 'comment.txt'), `${label(main).film} 👉 https://youtu.be/{{VIDEO}}\n`);
        // the Short's Bulgarian audio track, cut from the film's Bulgarian dub at the same sentences and
        // fitted to the Short's length (YouTube takes a dub only "roughly the same length" as the video):
        // uploaded by hand in Studio → Languages → the Short → Bulgarian → Dub (no API for audio tracks)
        const dub = join(dir, 'dubs', 'audio-bg.m4a');
        const S = plan.sentences || [];
        // its sentences (older packages have only the times)
        const from = Number.isInteger(sh.from) ? sh.from : S.findIndex((x) => Math.abs(x.start - sh.start) < 0.05);
        const to = Number.isInteger(sh.to) ? sh.to : S.findLastIndex((x) => x.start < sh.end - 0.05);
        if (bg && existsSync(dub) && bg.length === S.length && from >= 0 && to >= from && bg[to]) {
            const D = Number(spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', video]).stdout?.toString()) || z - a;
            const bA = Math.max(0, bg[from].a - (sh.start - a)), bZ = bg[to].z + Math.max(0, z - sh.end);
            const r = Math.min(1.18, Math.max(0.85, (bZ - bA) / D));
            // the Bulgarian voice alone, over the Short's own music; without it, a cut of the film's dub as it is
            const voice = join(dir, 'dubs', 'voice-bg.m4a'), alone = piece?.own && existsSync(voice), bgOut = join(f, 'audio-bg.m4a'), said = join(f, 'said.wav');
            const t = spawnSync('ffmpeg', ['-v', 'error', '-y', '-ss', bA.toFixed(3), '-to', bZ.toFixed(3), '-i', alone ? voice : dub,
                '-af', `atempo=${r.toFixed(4)},apad,atrim=0:${D.toFixed(3)},afade=t=out:st=${Math.max(0, D - 0.3).toFixed(3)}:d=0.3`,
                ...(alone ? [said] : ['-c:a', 'aac', '-b:a', '160k', bgOut])]);
            if (alone && !t.status && !await mixSound(f, piece.own, said, bgOut, { log: () => {} })) spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', said, '-c:a', 'aac', '-b:a', '160k', bgOut]);
            rmSync(said, { force: true });
            if (t.status) log(`Short ${n}: българският звук не се изряза (${String(t.stderr).slice(0, 160)})`);
            else log(`Short ${n}: български звук ${D.toFixed(1)} s (темпо ×${r.toFixed(2)})`);
        }
        writeFileSync(join(f, 'plan.json'), JSON.stringify({ lang: main, category: plan.category, playlist: false, duration: +(z - a).toFixed(2) }));
        made.push(video);
    }
    log(`Shorts: ${made.length} (${made.map((m) => m.split('/').pop()).join(', ')})`);
    return made;
}

if (process.argv[1] && import.meta.url === (await import('node:url')).pathToFileURL(process.argv[1]).href) {
    const dir = process.argv[2];
    if (!dir) { console.error('shorts.mjs <dir>'); process.exit(1); }
    await shorts(dir);
}
