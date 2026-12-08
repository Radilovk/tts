// The assembly again, on a recorded run's scores (out/eye.json) — free, no model, no search: the way to
// try a change in assemble.mjs on a real film. The thumbnails come from the run's cassette (for CLIP's
// likeness of two pictures); nothing else is asked.
//   REPLAY=replay REPLAY_DIR=<run>/cassette node --import ./scripts/video/test/replay.mjs \
//     scripts/video/test/reassemble.mjs <run>/eye.json
import { readFileSync } from 'node:fs';
import { assemble, OK } from '../assemble.mjs';
import { rankByClip, imageSim } from '../clip.mjs';

const scenes = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const thumbs = [...new Set(scenes.flatMap((s) => s.cands.map((c) => c.thumb)).filter(Boolean))];
const items = [];
for (let i = 0; i < thumbs.length; i += 24) {
    await Promise.all(thumbs.slice(i, i + 24).map(async (u) => {
        try { const r = await fetch(u); if (r.ok) items.push({ thumbUrl: u, data: Buffer.from(await r.arrayBuffer()).toString('base64') }); } catch {}
    }));
}
await rankByClip('a picture', items);
const { shots, log } = assemble(scenes, { sim: (a, b) => imageSim(a.thumb, b.thumb) });
const t = (x) => `${Math.floor(x / 60)}:${String(Math.floor(x % 60)).padStart(2, '0')}`;
const photos = shots.filter((s) => s.asset.kind === 'photo');
const long = shots.filter((s) => s.end - s.start > (s.asset.kind === 'photo' ? 8.05 : 15));
let runs = 0;
for (let i = 2; i < shots.length; i++) if ([0, 1, 2].every((k) => shots[i - k].asset.kind === 'photo')) runs++;
const covered = shots.length ? shots[shots.length - 1].end - shots[0].start : 0;
const total = scenes[scenes.length - 1].end - scenes[0].start;
const avg = shots.reduce((a, s) => a + s.asset.score, 0) / Math.max(1, shots.length);
console.log(`Сцени ${scenes.length}, кадри ${shots.length}: клипове ${shots.length - photos.length}, снимки ${photos.length} (${Math.round((photos.length / Math.max(1, shots.length)) * 100)} %), точни ${shots.filter((s) => s.asset.exact).length}`);
console.log(`Оценка на Окото за избраните: средно ${avg.toFixed(1)}; под ${OK}: ${shots.filter((s) => s.asset.score < OK).length}; от съседна сцена: ${shots.filter((s) => s.borrowed).length}`);
console.log(`Дълги кадри: ${long.length}${long.length ? ` (${long.map((s) => `${t(s.start)} ${s.asset.kind} ${(s.end - s.start).toFixed(0)} с`).join(', ')})` : ''}; три снимки подред: ${runs}; покрито ${covered.toFixed(0)} от ${total.toFixed(0)} с`);
let alike = 0;
shots.forEach((x, i) => { for (let k = 1; k <= 3 && i - k >= 0; k++) if ((imageSim(x.asset.thumb, shots[i - k].asset.thumb) ?? 0) > 0.78) { alike++; break; } });
console.log(`Прилича на някой от предишните 3 (CLIP > 0.78): ${alike}`);
console.log(`Сливания ${log.merged}, деления ${log.splits}, скромни (5) ${log.weak}`);
for (const s of shots) if (s.asset.score < OK || s.borrowed) console.log(`  ${t(s.start)}–${t(s.end)} ${s.asset.kind} ${s.asset.score}${s.borrowed ? ' (от съседна)' : ''}: ${String(scenes[s.scene].text || '').slice(0, 80)}`);
