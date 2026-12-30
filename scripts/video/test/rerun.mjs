#!/usr/bin/env node
// A recorded footage check, run again offline and free, with the code as it is now:
//   node scripts/video/test/rerun.mjs <cassette dir> [out dir] [--offline]
// (what the recording lacks comes live from the free sources — Wikidata, Commons — unless --offline;
// never from a model or a paid search)
// (the cassette: out/cassette in the artifact of a footage check, Actions → Script). The same
// arguments as the recording; then the rule check on the result. Answers the cassette does not hold
// (the change asks something new) are listed at the end: those need a real run.
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve, join } from 'node:path';

const cassette = resolve(process.argv[2] || 'cassette');
const out = resolve(process.argv.slice(3).find((a, i, l) => !a.startsWith('--') && l[i - 1] !== '--media') || 'out/rerun');
const meta = JSON.parse(readFileSync(join(cassette, 'meta.json'), 'utf8'));
const argv = [...meta.argv];
if (!/\.mjs$/.test(argv[0] || '')) argv.unshift('scripts/video/make-video.mjs');     // (an early recording kept only the arguments)
const o = argv.indexOf('--out');
if (o >= 0) argv[o + 1] = out; else argv.push('--out', out);
// (--media <file>: the owner's own pictures added to the recorded film — tried for free)
const mi = process.argv.indexOf('--media');
if (mi > 0) argv.push('--media', resolve(process.argv[mi + 1]));
const env = { ...process.env, REPLAY: 'replay', REPLAY_DIR: cassette, REPLAY_LIVE_FREE: process.argv.includes('--offline') ? '' : '1' };
for (const k of Object.keys(env)) if (/^(GEMINI_|PIXABAY|PEXELS|EUROPEANA|SMITHSONIAN|OPENALEX|CLOUDFLARE|OPENROUTER)/.test(k)) delete env[k];     // (never a real key: nothing may be paid for)
const r = spawnSync('node', ['--import', resolve('scripts/video/test/replay.mjs'), ...argv], { stdio: 'inherit', env });
spawnSync('node', [resolve('scripts/video/check-plan.mjs'), out], { stdio: 'inherit' });
process.exit(r.status ?? 1);
