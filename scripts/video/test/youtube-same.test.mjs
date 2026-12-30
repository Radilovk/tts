import { test } from 'node:test';
import assert from 'node:assert/strict';
import { same } from '../../youtube.mjs';

test('same: only the fields we would write are compared', () => {
    assert.ok(same({ snippet: { title: 'A', tags: ['x', 'y'] } }, { snippet: { title: 'A ', tags: ['x', 'y'], thumbnails: {} }, etag: 'e' }));
    assert.ok(same({ categoryId: '27' }, { categoryId: 27 }));
    assert.ok(!same({ snippet: { title: 'A' } }, { snippet: { title: 'B' } }));
    assert.ok(!same({ tags: ['x', 'y'] }, { tags: ['y', 'x'] }));
    assert.ok(!same({ localizations: { bg: { title: 'Б' } } }, {}));
    assert.ok(same({ localizations: {} }, { localizations: { de: { title: 'x' } } }), 'extra languages already there are not a change');
});
