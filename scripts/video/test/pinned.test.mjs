import test from 'node:test';
import assert from 'node:assert/strict';
import { pinnedText } from '../package.mjs';

test('the pinned comment names every author whose licence asks for it, whole lines only', () => {
    const free = Array.from({ length: 150 }, (_, i) => `• Pixabay — a${i} (Pixabay Content License): https://pixabay.com/photos/${'x'.repeat(60)}-${i}/`);
    const cc = Array.from({ length: 20 }, (_, i) => `• Wikimedia Commons — b${i} (CC BY-SA 4.0): https://commons.wikimedia.org/wiki/File:${i}.jpg`);
    const music = '• Music: Kevin MacLeod (incompetech.com) — “X”. Licensed under Creative Commons: By Attribution 4.0 — creativecommons.org/licenses/by/4.0/';
    const all = [...free, ...cc, music], p = pinnedText('Which one?', 'Footage', all.join('\n'));
    assert.ok(p.startsWith('Which one?\n\nFootage:\n'));
    assert.ok(p.length <= 9500);
    for (const l of [...cc, music]) assert.ok(p.includes(l));
    for (const l of p.split('\n').slice(3)) assert.ok(all.includes(l), l);
    assert.equal(pinnedText('Which one?', 'Footage', ''), 'Which one?');
});
