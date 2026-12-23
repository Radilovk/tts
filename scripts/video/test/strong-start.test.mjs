import { test } from 'node:test';
import assert from 'node:assert/strict';
import { strongStart } from '../package.mjs';

const S = [
    { start: 0, text: 'In the year six hundred and one, Pope Gregory the First writes to a missionary.' },
    { start: 6.4, text: 'Do not destroy the pagan temples, the pope orders.' },
    { start: 10, text: 'Sprinkle them with holy water.' },
    { start: 30, text: 'Give them a new name.' },
    { start: 40, text: 'And it works.' },
];

test('a Short that opens on a date setup starts at the strong line', () => {
    assert.equal(strongStart(S, 0, 3), 1);
    assert.equal(strongStart([{ start: 0, text: 'In 1647, England bans Christmas by law.' }, ...S.slice(1)], 0, 3), 1);
    assert.equal(strongStart([{ start: 0, text: 'През шестстотин и първа папа Григорий пише.' }, { start: 5, text: 'Не рушете храмовете.' }, { start: 30, text: '…' }], 0, 2), 1);
});

test('a strong first line is kept', () => {
    assert.equal(strongStart([{ start: 0, text: 'Do not destroy the temples.' }, ...S.slice(1)], 0, 3), 0);
    assert.equal(strongStart([{ start: 0, text: 'Nine months later is December 25.' }, ...S.slice(1)], 0, 3), 0);
});

test('the setup stays when the rest would be shorter than 15 s', () => {
    assert.equal(strongStart([S[0], { start: 30, text: 'a' }, { start: 40, text: 'b' }], 0, 1), 0);
});
