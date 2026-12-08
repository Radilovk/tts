// The running account of what the paid runs cost, kept between runs (the Actions cache), so each run's
// summary also says what today and this month have cost so far:
//   node scripts/video/cost-ledger.mjs <ledger.json> add <usd> "<what>"     → adds, prints the totals
//   node scripts/video/cost-ledger.mjs <ledger.json>                       → prints the totals
// Only this pipeline's runs are in it (videos, dubs, scripts, footage checks) — not the app's own
// requests or the night studio. The amounts are cost.mjs's: the most each run can have cost.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const [file, cmd, usd, what = ''] = process.argv.slice(2);
if (!file) { console.error('cost-ledger.mjs <ledger.json> [add <usd> "<what>"]'); process.exit(1); }
let runs = [];
try { runs = JSON.parse(readFileSync(file, 'utf8')); } catch {}
if (!Array.isArray(runs)) runs = [];
if (cmd === 'add') {
    const n = Number(usd);
    if (Number.isFinite(n) && n > 0) runs.push({ at: new Date().toISOString(), usd: Math.round(n * 1000) / 1000, what: String(what).slice(0, 120) });
    const year = Date.now() - 366 * 864e5;
    runs = runs.filter((r) => Date.parse(r.at) > year);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(runs, null, 1));
}
const day = new Date().toISOString().slice(0, 10), month = day.slice(0, 7);
const sum = (rs) => rs.reduce((a, r) => a + r.usd, 0).toFixed(2);
const today = runs.filter((r) => r.at.startsWith(day)), thisMonth = runs.filter((r) => r.at.startsWith(month));
console.log(`Днес (${day}, UTC): ${sum(today)} $ в ${today.length} пускания · месецът: ${sum(thisMonth)} $ в ${thisMonth.length}`);
for (const r of today) console.log(`- ${r.at.slice(11, 16)} ${r.usd.toFixed(2)} $ — ${r.what}`);
