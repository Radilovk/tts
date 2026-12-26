// V8: the line and the wave. The scenario asks for one axis with steps and far excursions that come
// back; the bridges pass only adds a sentence after an exact, single match — never rewrites or cuts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
globalThis.window ??= globalThis;
const { applyInserts } = await import('../../../js/writer.js');
const { SCENARIO } = await import('../../../js/scenario.js');

test('a bridge goes in after its exact sentence', () => {
    const t = 'Първото изречение е достатъчно дълго. Второто също е дълго изречение тук.';
    assert.equal(applyInserts(t, [{ after: 'Първото изречение е достатъчно дълго.', insert: 'Затова отиваме другаде.' }]),
        'Първото изречение е достатъчно дълго. Затова отиваме другаде. Второто също е дълго изречение тук.');
});

test('no bridge where the sentence is missing, repeated, a pause, or the insert is a passage', () => {
    const t = 'Това изречение се повтаря тук. Това изречение се повтаря тук.\n\n…\n\nКрай на текста идва сега.';
    const out = applyInserts(t, [
        { after: 'Това изречение се повтаря тук.', insert: 'А.' },
        { after: 'Няма го в текста изобщо, никъде.', insert: 'Б.' },
        { after: '…', insert: 'В.' },
        { after: 'Край на текста идва сега.', insert: 'х'.repeat(401) },
        null, { after: 'Край на текста идва сега.' },
    ]);
    assert.equal(out, t);
});

test('the scenario is built on the axis and the wave', () => {
    for (const w of ['Оста', 'стъпала', 'мост навън', 'мост обратно', '„и после“', 'неспециалистът', 'НО се случва', 'тихо по средата', 'Обикновеното, видяно като странно', 'Стъпало второ — пукнатината', 'Затвърждаване чрез вариация', 'Не предполагай, че зрителят знае мита'])
        assert.ok(SCENARIO.includes(w), w);
    // what the films' data taught stays: the blow in the first sentence, the pauses, the A/B exit, a world audience
    for (const w of ['първото изречение (до десет думи', '„…!“', 'Напишете А или Б', 'За целия свят'])
        assert.ok(SCENARIO.includes(w), w);
    // the old fixed cadence of a new anchor every minute is gone
    assert.ok(!/на всеки шестдесет до деветдесет секунди нов слой/.test(SCENARIO));
});

test('a script over its length is cut back by whole sentences; one within it is left alone', async () => {
    const { trimToLength } = await import('../../../js/writer.js');
    const t = 'Първото изречение остава непременно. ' + 'Това е излишна подробност номер едно тук. '.repeat(1) + 'Второстепенно пояснение, което може да падне. Краят на текста остава тук.';
    let asked = 0;
    const call = async () => { asked++; return { text: JSON.stringify({ edits: [{ old: 'Второстепенно пояснение, което може да падне.', new: '' }] }) }; };
    const out = await trimToLength(t, Math.round(t.length * 0.7), call);
    assert.ok(!out.includes('Второстепенно') && out.includes('Първото') && out.includes('Краят'));
    assert.equal(await trimToLength(t, t.length, call), t);
    assert.equal(asked, 1);
});

test('V9.3: a pause paragraph is not sent to the voice; studies told by what they are; the twist from real data; short films have three steps', async () => {
    const { prepareParagraph, cloudRequestBody } = await import('../../../js/engines.js');
    assert.equal(prepareParagraph('…!'), '');
    assert.equal(cloudRequestBody({ text: 'Едно.\n\n…!\n\nДве.', voice: '', locale: '' }).input.text, 'Едно. Две.');
    const { SCENARIO } = await import('../../../js/scenario.js');
    for (const k of ['колко души, колко време', 'не я измисляй', 'три стъпала', 'А, [конкретен мит']) assert.ok(SCENARIO.includes(k), k);
    assert.ok(!SCENARIO.includes('А — [конкретен'));
});
