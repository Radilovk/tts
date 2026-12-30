// A diagram → a clip of exactly `frames` frames: diagram/page.js drawn frame by frame in a headless Chrome (GitHub's
// machines have one), straight into ffmpeg. No model, no network, no cost. No browser on the machine: it throws, and the
// shot shows its stand-in, real footage (render.mjs).
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

const HERE = join(dirname(fileURLToPath(import.meta.url)), 'diagram');
const CHROME = () => [process.env.CHROME, '/opt/pw-browsers/chromium', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((f) => f && existsSync(f));

const page = (map) => {
    const font = (f) => `data:font/woff2;base64,${readFileSync(join(HERE, f)).toString('base64')}`;
    return `<!doctype html><meta charset="utf-8"><style>body{margin:0}
@font-face{font-family:Manrope;font-weight:800;src:url(${font('manrope-latin-800-normal.woff2')});unicode-range:U+0000-02FF,U+2000-20CF}
@font-face{font-family:Manrope;font-weight:800;src:url(${font('manrope-cyrillic-800-normal.woff2')});unicode-range:U+0400-04FF}</style><body><script>
const ICONS=${readFileSync(join(HERE, 'icons.json'), 'utf8')};const WORLD=${map ? readFileSync(join(HERE, 'countries-50m.json'), 'utf8') : 'null'};
${readFileSync(join(HERE, 'page.js'), 'utf8')}</script>`;
};

// one browser for the process, closed when nobody draws any more
let live = null, users = 0;
export async function openChrome(flags = ['--disable-gpu']) {
    const bin = CHROME();
    if (!bin) throw new Error('няма браузър за схемите (CHROME)');
    const dir = mkdtempSync(join(tmpdir(), 'diagram-'));
    const p = spawn(bin, ['--headless=new', '--no-sandbox', ...flags, '--hide-scrollbars', '--no-first-run', '--disable-dev-shm-usage', '--remote-debugging-port=0', `--user-data-dir=${dir}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
    const url = await new Promise((res, rej) => {
        let s = '';
        const t = setTimeout(() => { p.kill('SIGKILL'); rej(new Error('браузърът не тръгна')); }, 90000);
        p.stderr.on('data', (d) => { s += d; const m = s.match(/listening on (ws:\S+)/); if (m) { clearTimeout(t); res(m[1]); } });
        p.on('error', (e) => { clearTimeout(t); rej(e); });
        p.on('exit', () => { clearTimeout(t); rej(new Error('браузърът спря')); });
    });
    const ws = new WebSocket(url);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('браузърът не отговаря')); });
    let id = 0;
    const wait = new Map();
    const fail = () => { for (const w of wait.values()) w.rej(new Error('браузърът спря')); wait.clear(); };
    ws.onmessage = (m) => { const j = JSON.parse(m.data), w = wait.get(j.id); if (!w) return; wait.delete(j.id); if (j.error) w.rej(new Error(j.error.message)); else w.res(j.result); };
    ws.onclose = fail;
    const send = (method, params = {}, sessionId) => new Promise((res, rej) => { wait.set(++id, { res, rej }); ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })); });
    const close = async () => { try { ws.close(); } catch {} await new Promise((r) => { p.removeAllListeners('exit'); p.once('exit', r); p.kill('SIGKILL'); setTimeout(r, 3000); }); rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); };
    return { send, close };
}

// spec: a diagram with its times in seconds from the shot's start (diagrams.mjs timed); vf: filters after the drawing
export async function renderDiagram(spec, out, { frames, fps = 25, w = 1920, h = 1080, vf = '', enc = [], at = null }) {
    users++;
    live ||= openChrome();
    let target = null, b = null;
    try {
        b = await live.catch((e) => { live = null; throw e; });
        target = (await b.send('Target.createTarget', { url: 'about:blank' })).targetId;
        const { sessionId } = await b.send('Target.attachToTarget', { targetId: target, flatten: true });
        const run = async (expression) => {
            const r = await b.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
            if (r.exceptionDetails) throw new Error(`схема: ${r.exceptionDetails.exception?.description?.split('\n')[0] || r.exceptionDetails.text}`);
            return r.result.value;
        };
        const { frameTree } = await b.send('Page.getFrameTree', {}, sessionId);
        await b.send('Page.setDocumentContent', { frameId: frameTree.frame.id, html: page(spec.kind === 'map') }, sessionId);
        await run(`window.start(${JSON.stringify(spec)},${w},${h})`);
        // (at: single frames for a look, given their times)
        if (at) return await at.reduce(async (l, t) => [...await l, Buffer.from(await run(`window.shot(${t})`), 'base64')], Promise.resolve([]));
        const ff = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'mjpeg', '-i', '-', '-frames:v', String(frames), ...(vf ? ['-vf', vf] : []), ...enc, out], { stdio: ['pipe', 'inherit', 'pipe'] });
        let err = '';
        ff.stderr.on('data', (d) => { err += d; });
        ff.stdin.on('error', () => {});
        const done = new Promise((res, rej) => { ff.on('error', rej); ff.on('exit', (c) => (c ? rej(new Error(`ffmpeg: ${err.slice(0, 200)}`)) : res())); });
        done.catch(() => {});
        for (let i = 0; i < frames; i++) {
            const buf = Buffer.from(await run(`window.shot(${(i / fps).toFixed(4)})`), 'base64');
            if (!ff.stdin.write(buf)) await Promise.race([new Promise((r) => ff.stdin.once('drain', r)), done]);
        }
        ff.stdin.end();
        await done;
        return out;
    } finally {
        if (b && target) await b.send('Target.closeTarget', { targetId: target }).catch(() => {});
        if (!--users && live) { const l = live; live = null; await l.then((x) => x.close()).catch(() => {}); }
    }
}
