// The writer's brief (V14): what the model cannot know by itself, not a course in storytelling; and the exact-
// sentence edits after the writing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
globalThis.window ??= globalThis;
const { SCENARIO } = await import('../../../js/scenario.js');
const { SPOKEN_RULES } = await import('../../../js/writer.js');

test('the brief names the established methods, for any topic, and stays a brief', () => {
    for (const w of ['средностатистически човек', 'Вниманието му бяга', 'Просто е изказването, не мисълта', 'леле, това не го знаех', 'колко съм се заблуждавал', 'загадка на Чалдини', '„затова“', 'Джеймс Бърк', 'Чехов', 'Льовенстайн', 'Илюзията за дълбоко разбиране', 'Макгуайър', 'един на осем', 'Левандовски', 'Проклятието на знанието',
        'Грийн и Брок', 'мисли пред зрителя', 'справка, не разказ', 'сцена, не резюме', 'не се измислят', 'зрителят участва', 'обходи цялото поле', 'най-силните верни факти, не средните', 'се връща с доказателство', 'без да му отговаря', 'изглежда днес', 'рекламата, услугите и бизнесът', 'не сламен човек', 'могат да се видят', 'трите колони', 'неща от собствения си ден', 'Не са списък за отмятане', 'толкова сигурно, колкото са доказателствата', 'само документираното', 'по целия свят', 'Напишете А или Б',
        // (V27: principles of the finished detox film that stood only in CONCEPT.md, and the writer had never been told)
        'Първо сцената, после името', 'различават по съдбата си', 'думата за цялата група', 'може да се случи в живота', 'само смекчават удара', 'не като условна загадка', 'По-ясно не значи по-дълго'])
        assert.ok(SCENARIO.includes(w), w);
    // (a ceiling on purpose: V13 had grown to 9 700 characters; V14 at 900 had lost the film. A new line needs an old one to go)
    assert.ok(SCENARIO.length < 6300, String(SCENARIO.length));     // (V26: room for the thought; V27: how a hard thing is made clear)
    // what wins when two things pull apart: the truth, then the attention, the surprise, the line, the reach
    const at = ['1. Истината', '2. Вниманието', '3. Изненадата', '4. Едната мисъл', '5. Обхватът'].map((w) => SCENARIO.indexOf(w));
    assert.ok(at.every((x, i) => x > (at[i - 1] ?? -1)), String(at));
    assert.ok(SPOKEN_RULES.length < 3000, String(SPOKEN_RULES.length));
    // universal: nothing that belongs to one topic (the tests so far were on health)
    assert.ok(!/(?<![а-я])(детокс|сок|дроб|процедур|лекар|продукт|купува|здрав)/i.test(SCENARIO));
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
