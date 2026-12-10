import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.window ??= globalThis;
const { tidy } = await import('../../../js/narrate.js');

const R = 24000;
const tone = (sec, amp) => Int16Array.from({ length: Math.round(R * sec) }, (_, i) => Math.round(amp * Math.sin(i * 0.2)));
const hiss = (sec, amp) => { let s = 7; return Int16Array.from({ length: Math.round(R * sec) }, () => { s = (s * 1103515245 + 12345) % 2147483648; return Math.round(amp * (s / 1073741824 - 1)); }); };
const join = (...xs) => { const o = new Int16Array(xs.reduce((a, x) => a + x.length, 0)); let p = 0; for (const x of xs) { o.set(x, p); p += x.length; } return o; };
const rms = (x, a, b) => { let q = 0; for (let i = a; i < b; i++) q += x[i] * x[i]; return Math.sqrt(q / Math.max(1, b - a)); };

test('a quiet final "s" (25 dB under the vowels) stays: the take is cut after it', () => {
    const pcm = join(new Int16Array(R / 2), tone(1.5, 9000), hiss(0.12, 500), new Int16Array(R));
    const out = tidy(pcm, R);
    const s = Math.round(R * (0.03 + 1.5));          // where the hiss begins in the cut take (30 ms kept before)
    assert.ok(out.length >= s + Math.round(R * 0.12), `the take runs past the hiss (${(out.length / R).toFixed(2)} s)`);
    assert.ok(rms(out, s + 100, s + Math.round(R * 0.1)) > 120, 'the hiss is there (levelled with the voice: × 0.6 here)');
});

test('a final "t": a short closure, then the burst — the burst stays', () => {
    const pcm = join(new Int16Array(R / 2), tone(1.5, 9000), new Int16Array(Math.round(R * 0.05)), hiss(0.02, 1200), new Int16Array(R));
    const out = tidy(pcm, R);
    const burst = Math.round(R * (0.03 + 1.55));
    assert.ok(out.length > burst + Math.round(R * 0.02), 'the take runs past the burst');
    assert.ok(rms(out, burst, burst + Math.round(R * 0.02)) > 250, 'the burst is there');
});

test('silence after the last sound is cut to a short quiet tail', () => {
    const out = tidy(join(new Int16Array(R / 2), tone(1.5, 9000), new Int16Array(R * 2)), R);
    assert.ok(out.length / R < 1.5 + 0.03 + 0.2, `${(out.length / R).toFixed(2)} s`);
});
