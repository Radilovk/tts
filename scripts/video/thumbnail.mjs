// A film's thumbnail (thumbnail.jpg, 1280×720), made by itself from the finished video: the frame of its
// strongest shot of the film's subject (bestShot) behind the package's first thumbnail
// text — huge, yellow, two or three lines, on the darkened frame. youtube.mjs uploads it with the video
// (YouTube takes it only from a channel with phone verification: Studio → Settings → Channel → Feature
// eligibility). A Short has none: the feed shows its first frame (shorts.mjs, the poster).
import { existsSync, writeFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const FONT = ['/usr/share/fonts/opentype/inter/Inter-Black.otf', '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf'].find(existsSync);
const wrap = (t, n) => { const out = []; let cur = ''; for (const w of String(t).split(/\s+/)) { if ((cur + ' ' + w).trim().length > n && cur) { out.push(cur); cur = w; } else cur = (cur + ' ' + w).trim(); } if (cur) out.push(cur); return out; };

// what the film is about, as words a picture's page or description would carry: the package's subject
// (the searchable name and its other names), else the words the title and the A/B titles share or
// spell in capitals ("IQOS", "calories")
const STOP = new Set('the a an and or of to in on for is are was what why how your you does do did not no its it this that with from by at as be they them their really still same truth lie lies hidden hide hides about inside makes make before after every one two body data says say everyone found hiding'.split(' '));
const stem = (w) => w.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 5);
export function subjectWords(plan) {
    const named = (plan.package?.subject || []).flatMap((x) => String(x).split(/\s+/));
    const titles = [plan.title, ...(plan.package?.titles || []).map((t) => t.main)].filter(Boolean).map(String);
    const count = new Map();
    for (const t of titles) for (const w of new Set(t.split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2 && !STOP.has(w.toLowerCase())).map(stem))) count.set(w, (count.get(w) || 0) + 1);
    const caps = titles.flatMap((t) => t.match(/\b[A-Z][A-Z0-9]{2,}\b/g) || []).map(stem);
    const words = named.length ? named.filter((w) => w.length > 2 && !STOP.has(w.toLowerCase())).map(stem)
        : [...caps, ...[...count].filter(([, n]) => n >= 2).map(([w]) => w)];
    return [...new Set(words.filter((w) => w.length > 2))];
}
// what the picture itself is, by its own page, file and title — never the scene's wish (s.visual says
// what was searched for: "a tobacco heating pen" brought a row of vape pens)
const own = (s) => { const a = s.assets[0]; return [s.label, a.page, a.url, a.title, a.label].filter(Boolean).join(' ').toLowerCase().replace(/%[0-9a-f]{2}/g, ' ').replace(/[^a-z0-9]+/g, ' '); };
const shows = (s, words) => own(s).split(' ').some((t) => words.some((w) => t.startsWith(w)));
const PERSON = /\b(woman|man|girl|boy|person|people|smoking|eating|drinking|face|hand|hands|lips|mouth|smoker|patient|child|eyes)\b/i;

// the shot the thumbnail shows: one that shows the film's subject (a thumbnail of a burning cigarette
// on a film about IQOS sells another film), the critic's best among them, the exact thing and a person
// winning a tie; never a dark card, never the first or last 5 % (titles, fades). Only when no shot
// of the subject reaches 6 does the best shot of all stand in. Never the shot that shows the answer to the
// film's biggest question (turns.mjs): the thumbnail opens it.
export function bestShot(plan) {
    const total = plan.total || plan.shots?.at(-1)?.end || 0;
    const ok = (plan.shots || []).filter((s) => s.assets?.[0] && !/^(card|diagram)$/.test(s.assets[0].kind) && !s.main && s.start > total * 0.05 && s.end < total * 0.95);
    const words = subjectWords(plan);
    const rank = (list) => list.map((s) => ({ s, q: s.critic ?? s.assets[0].score ?? 5 }))
        .map((x) => ({ ...x, v: x.q + (x.s.assets[0].exact ? 0.5 : 0) + (PERSON.test(own(x.s)) ? 0.4 : 0) + (x.s.assets[0].kind === 'video' ? 0.2 : 0) }))
        .sort((a, b) => b.v - a.v);
    const mine = rank(ok.filter((s) => words.length && shows(s, words))).filter((x) => x.q >= 6);
    return (mine[0] || rank(ok)[0])?.s || null;
}

export function makeThumbnail(dir, plan, log = () => {}) {
    if (plan.format === 'short' || !FONT) return null;
    const video = join(dir, 'video.mp4');
    const s = bestShot(plan);
    if (!s || !existsSync(video)) return null;
    const text = String(plan.package?.thumbs?.[0]?.main || plan.title || '').toUpperCase().trim();
    const lines = wrap(text, 11).slice(0, 3);
    const files = lines.map((l, k) => { const f = join(dir, `thumb-${k}.txt`); writeFileSync(f, l); return f; });
    const size = lines.length > 2 ? 118 : 138;
    const y0 = Math.round(360 - (lines.length * size * 1.08) / 2);
    const draw = files.map((f, k) => `drawtext=fontfile=${FONT}:textfile=${f}:expansion=none:fontsize=${size}:fontcolor=0xFFE600:borderw=10:bordercolor=black:x=60:y=${y0 + Math.round(k * size * 1.08)}`).join(',');
    const out = join(dir, 'thumbnail.jpg');
    const at = ((s.start + s.end) / 2).toFixed(2);
    const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-ss', at, '-i', video, '-frames:v', '1',
        '-vf', `scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720,eq=contrast=1.12:saturation=1.25,drawbox=x=0:y=0:w=iw:h=ih:color=black@0.3:t=fill${draw ? `,${draw}` : ''}`,
        '-q:v', '2', out]);
    for (const f of files) rmSync(f, { force: true });
    if (r.status) { log(`Миниатюра: ${String(r.stderr).slice(0, 200)}`); return null; }
    log(`Миниатюра: thumbnail.jpg — „${text}“ върху кадъра от ${Math.floor(s.start / 60)}:${String(Math.floor(s.start % 60)).padStart(2, '0')}`);
    return out;
}
