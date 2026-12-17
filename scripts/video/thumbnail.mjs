// A film's thumbnail (thumbnail.jpg, 1280×720), made by itself from the finished video: the frame of its
// strongest shot (the critic's best score, the exact thing first) behind the package's first thumbnail
// text — huge, yellow, two or three lines, on the darkened frame. youtube.mjs uploads it with the video
// (YouTube takes it only from a channel with phone verification: Studio → Settings → Channel → Feature
// eligibility). A Short has none: the feed shows its first frame (shorts.mjs, the poster).
import { existsSync, writeFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const FONT = ['/usr/share/fonts/opentype/inter/Inter-Black.otf', '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf'].find(existsSync);
const wrap = (t, n) => { const out = []; let cur = ''; for (const w of String(t).split(/\s+/)) { if ((cur + ' ' + w).trim().length > n && cur) { out.push(cur); cur = w; } else cur = (cur + ' ' + w).trim(); } if (cur) out.push(cur); return out; };

// the shot the thumbnail shows: the critic's best (the exact thing wins a tie), never a dark card,
// never the first or last 5 % (titles, fades)
export function bestShot(plan) {
    const total = plan.total || plan.shots?.at(-1)?.end || 0;
    const ok = (plan.shots || []).filter((s) => s.assets?.[0] && s.assets[0].kind !== 'card' && s.start > total * 0.05 && s.end < total * 0.95);
    return ok.map((s) => ({ s, v: (s.critic ?? s.assets[0].score ?? 5) + (s.assets[0].exact ? 0.5 : 0) + (s.assets[0].kind === 'video' ? 0.2 : 0) }))
        .sort((a, b) => b.v - a.v)[0]?.s || null;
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
