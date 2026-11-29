// Copy the web app into capacitor-shell/ (the folder Capacitor packs into the APK).
import { cpSync, rmSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const OUT = 'capacitor-shell';
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT);
for (const p of ['index.html', 'manifest.json', 'css', 'js', 'icons']) cpSync(p, `${OUT}/${p}`, { recursive: true });

// Build-time keys (GitHub secrets), same as the GitHub Pages deploy: the app needs no key typed in
const f = `${OUT}/js/config.js`;
let cfg = readFileSync(f, 'utf8');
for (const [name, mark] of [['GEMINI_API_KEY', '__GEMINI_API_KEY__'], ['GEMINI_FREE_KEY', '__GEMINI_FREE_KEY__']]) {
    const v = (process.env[name] || '').trim();
    if (v) cfg = cfg.replace(mark, v);
    console.log(`${name}: ${v ? 'вграден' : 'липсва — приложението ще го поиска'}`);
}
writeFileSync(f, cfg);
console.log('capacitor-shell ready');
