// Draws once what is the same in every film: ../base.mp4 (the ident with black where the film's two pictures come) and
// ../matte.mp4 (how much of them is seen at each point); scripts/video/intro.mjs puts each film's own pictures in, without a browser.
//   node bake.js <workdir> <k> <of>      several side by side (about 1.5 s a frame each); then: node bake.js <workdir> join
const { chromium } = require('playwright'), fs = require('fs'), http = require('http'), path = require('path'), { execFileSync } = require('child_process');
const [out, k, of] = process.argv.slice(2), N = 230, need = (i) => i < 160 || i >= 217;     // (160 = T1; from 217 the story opens)
(async () => {
    const n = (i) => String(i).padStart(4, '0');
    if (k === 'join') {
        const up = path.join(__dirname, '..'), raw = (d) => ['-framerate', '25', '-i', `${out}/${d}/%04d.png`], ff = (...a) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...a], { stdio: 'inherit' });
        ff(...raw('black'), '-c:v', 'libx264', '-preset', 'slow', '-crf', '17', '-pix_fmt', 'yuv444p', `${up}/base.mp4`);
        for (let i = 0; i < N; i++) if (!need(i)) fs.copyFileSync(`${out}/black/${n(i)}.png`, `${out}/white/${n(i)}.png`);
        ff(...raw('white'), ...raw('black'), '-filter_complex', '[0:v]format=gbrp[a];[1:v]format=gbrp[b];[a][b]blend=all_mode=subtract,extractplanes=g,format=gray,scale=out_range=pc[v]', '-map', '[v]', '-c:v', 'libx264', '-preset', 'slow', '-crf', '12', '-pix_fmt', 'gray', '-color_range', 'pc', `${up}/matte.mp4`);
        return;
    }
    let paper = 'black';
    const flat = {}; for (const c of ['black', 'white']) { fs.mkdirSync(`${out}/${c}`, { recursive: true }); execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=${c}:s=1920x1080`, '-frames:v', '1', '-q:v', '1', `${out}/${c}-${k}.jpg`]); flat[c] = fs.readFileSync(`${out}/${c}-${k}.jpg`); }
    const srv = http.createServer((q, r) => { const f = path.basename(q.url); try { r.end(/^(last|next)\.jpg$/.test(f) ? flat[paper] : fs.readFileSync(path.join(__dirname, f))); } catch { r.statusCode = 404; r.end(); } }).listen(0);
    await new Promise((r) => srv.on('listening', r));
    const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
    for (paper of ['black', 'white']) {
        const p = await b.newPage(); await p.goto(`http://127.0.0.1:${srv.address().port}/ident.html`);
        await p.evaluate(() => { window.BAKE = true; return init(); });
        for (let i = +k; i < N; i += +of) if (paper === 'black' || need(i)) fs.writeFileSync(`${out}/${paper}/${n(i)}.png`, Buffer.from(await p.evaluate((t) => png(t), i / 25), 'base64'));
        await p.close();
    }
    await b.close(); srv.close();
})();
