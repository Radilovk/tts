// The writer's brief (V14): what the model cannot know by itself, not a course in storytelling; and the exact-
// sentence edits after the writing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
globalThis.window ??= globalThis;
const { SCENARIO } = await import('../../../js/scenario.js');
const { SPOKEN_RULES } = await import('../../../js/writer.js');

test('the brief says which dish: the feeling, the investigation, the reach, the wave, from the everyday to the deep; and stays a brief', () => {
    for (const w of ['не знае нищо по темата', 'Леле, това не го знаех', 'колко съм се заблуждавал', 'а ги изпитваме', 'Темата е цяло поле', 'най-големия мит и най-силния верен факт', 'се връща с нещо, което я придвижва', 'стъпката, която познавачът прави наум', 'приема за даденост', 'пример за движението, не за съдържанието', 'толкова сигурно, колкото са доказателствата', 'само документираното', 'по целия свят', 'Напишете А или Б'])
        assert.ok(SCENARIO.includes(w), w);
    // (a ceiling on purpose: V13 had grown to 9 700 characters; V14 at 900 had lost the owner's film. A new line needs an old one to go)
    assert.ok(SCENARIO.length < 4200, String(SCENARIO.length));
    assert.ok(SPOKEN_RULES.length < 3000, String(SPOKEN_RULES.length));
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

test('a pause paragraph is not sent to the voice', async () => {
    const { prepareParagraph, cloudRequestBody } = await import('../../../js/engines.js');
    assert.equal(prepareParagraph('…!'), '');
    assert.equal(cloudRequestBody({ text: 'Едно.\n\n…!\n\nДве.', voice: '', locale: '' }).input.text, 'Едно. Две.');
});
