// What the film of 29.12.2026 showed wrong: another moment of an archive film than the one the model looked at.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { windowOf } from '../render.mjs';

test('a long archive film is cut around the frame the model looked at, wide enough to find it', () => {
    const a = { duration: 702, thumb: 'https://archive.org/download/x/x.thumbs/x_000328.jpg' };
    const w = windowOf(a, 8.5);
    assert.ok(w.at <= 300 && w.at + w.len >= 340, JSON.stringify(w));
    // near the end of the film the window stays inside it
    const e = windowOf({ ...a, thumb: a.thumb.replace('328', '697') }, 8.5);
    assert.ok(e.at + e.len <= 702.01);
    // any other long film: from its middle, as before
    assert.deepEqual(windowOf({ duration: 1000, thumb: 'https://example.org/a.jpg' }, 6), { at: 450, len: 10 });
});
