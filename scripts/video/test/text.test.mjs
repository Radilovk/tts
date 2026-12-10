import test from 'node:test';
import assert from 'node:assert/strict';
const { readsAsText } = await import('../render.mjs');

// tesseract --psm 11 tsv: level page_num block_num par_num line_num word_num left top width height conf text
const head = 'level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext';
const page = (w, h) => `1\t1\t0\t0\t0\t0\t0\t0\t${w}\t${h}\t-1\t`;
const word = (text, h, conf = 90) => `5\t1\t1\t1\t1\t1\t10\t10\t${text.length * h}\t${h}\t${conf}\t${text}`;
const tsv = (H, ...words) => [head, page(1920, H), ...words].join('\n');

test('small labels on a device panel are not text on the screen (the oscilloscope)', () => {
    assert.equal(readsAsText(tsv(1440, word('so', 8), word('NPUT', 9), word('INT', 9), word('TRIG', 10), word('OSCILLOSCOPE', 19))), false);
});
test('numbers on a dial are not text', () => {
    assert.equal(readsAsText(tsv(1080, ...['10', '20', '30', '40', '50', '60'].map((n) => word(n, 22)))), false);
});
test('a title in big letters is', () => {
    assert.equal(readsAsText(tsv(1080, word('BREAKING', 70), word('NEWS', 70))), true);
});
test('a page of small words (a document) is', () => {
    assert.equal(readsAsText(tsv(1080, ...Array.from({ length: 14 }, (_, i) => word(`word${'abc'[i % 3]}`, 12)))), true);
});
