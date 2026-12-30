#!/usr/bin/env node
// The document of the scriptwriter's architecture, video/scripts/scenario-architecture.md: every instruction the
// models get, in the order they get it, taken from the requests themselves (a fake network: free, nothing is sent).
//   node --no-warnings scripts/video/script-doc.mjs
import { readFileSync, writeFileSync } from 'node:fs';
globalThis.window ??= globalThis;
globalThis.localStorage ??= { getItem: () => null, setItem() {} };
const { SCENARIO, SCENARIO_NAME } = await import('../../js/scenario.js');
const { SPOKEN_RULES, writeNarration } = await import('../../js/writer.js');
const { findEvidence } = await import('./evidence.mjs');
const { IDEAS_SYSTEM } = await import('./ideas.mjs');
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const health = read('./make-video.mjs').match(/const HEALTH_RULES = `([\s\S]*?)`;/)[1].trim();
const channel = read('../../video/channel.md').trim();

const seen = [];
const story = '<замисълът от стъпка 1>', long = 'Изречение от разказа, което стои тук само за проба. '.repeat(190).trim();
globalThis.fetch = async (u, o) => {
    if (!/generateContent/i.test(String(u))) {
        return new Response(JSON.stringify(/openalex/.test(String(u))
            ? { results: [{ id: 'W1', title: 'Заглавие', publication_year: 2020, cited_by_count: 10, type: 'article', authorships: [], abstract_inverted_index: { ['резюме '.repeat(40)]: [0] } }] }
            : { models: [] }), { status: 200 });
    }
    const b = JSON.parse(o.body);
    const r = { system: b.systemInstruction.parts[0].text, prompt: b.contents[0].parts[0].text };
    seen.push(r);
    const text = /Подготви разказа, без/.test(r.prompt) ? JSON.stringify({ title: 'Т', story, facts: [{ fact: '<факт>', source: '<източник> [1]' }] })
        : /Напиши разказа/.test(r.prompt) ? long : '{"edits": []}';
    return new Response(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }], usageMetadata: {} })}\n\n`, { status: 200 });
};
let search = '';
const ev = await findEvidence('<темата>', { generate: async (r) => { search = r.system; return { text: JSON.stringify({ searches: [{ field: 'other', words: 'a b' }] }) }; }, log() {} });
const intro = ev.material.split('\n\n')[0];
const scenario = '<НАСОКАТА>';
await writeNarration({ apiKey: 'none', mode: 'topic', input: '<темата и намерените източници>', scenario, minChars: 9000 });
if (seen.length !== 4) throw new Error(`Очаквах 4 заявки, а са ${seen.length}`);
const [plan, write, review, trim] = seen;
seen.length = 0;
await writeNarration({ apiKey: 'none', mode: 'topic', input: '<темата и намерените източници>', scenario, minChars: 6000 });
const shorter = seen.find((r) => r.prompt.includes('Разкажи го в тази дължина'));
const only = (t, ...cut) => cut.reduce((x, c) => x.replace(c, ''), t).replace(/ТЕМА \/ РАЗСЪЖДЕНИЕ:\n<темата и намерените източници>\n*/, '').trim();
const idea = write.prompt.slice(0, write.prompt.indexOf('Напиши разказа'));
const reviewRules = review.system.split('\n\nНАСОКАТА, ПО КОЯТО Е ПИСАН:')[0];

writeFileSync(new URL('../../video/scripts/scenario-architecture.md', import.meta.url), `# Архитектура на сценариста: ${SCENARIO_NAME}

Всички указания към моделите, в реда, в който ги получават. Документът се извлича от самите заявки (\`scripts/video/script-doc.mjs\`).

| Стъпка | Какво прави | Какво получава |
|---|---|---|
| 0. Подбор | най-силният модел мисли от механизма, преди всяко търсене, и сам изхвърля известното; собственикът може да ореже списъка | темата |
| 1. Източници | всяка догадка се проверява с отделно търсене; само ако подборът не се получи, евтин модел съставя търсенията, програмата ги изпълнява в безплатните научни бази | темата |
| 2. Подготовка | събира фактите и замисъла, може да търси и в Google | насоката + темата + източниците |
| 3. Писане | пише целия разказ наведнъж | насоката + източниците + замисъла + фактите |
| 3а. По-кратък разказ | само ако е над 25 % по-дълъг: разказва го отново в дължината на филма | насоката + източниците + замисъла + фактите + разказа |
| 4. Преглед | първи слушател и проверка на фактите; поправя отделни изречения | насоката + източниците + замисъла + фактите + разказа |
| 5. Съкращаване | само ако разказът е над 8 % по-дълъг | замисъла + разказа |

„Насоката“ е едно цяло от четири части: А, Б (само при здравна тема), В и Г.

---

# НАСОКАТА

## А. Сценарият

${SCENARIO}

## Б. При здравна тема

${health}

## В. Каналът

${channel}

## Г. Гласът

${SPOKEN_RULES}

---

# СТЪПКИТЕ

## 0. Подбор

${IDEAS_SYSTEM}

## 1. Източници

Когато има подбор, търсенията идват от догадките и това указание не се ползва. То остава за резерва:

Указанието към модела, който съставя търсенията (на английски, защото базите са на английски). Накратко: обходи цялото поле на темата — какво вярват хората, откъде е дошло, кои странни факти са верни, какви са неочакваните последици — и дай 5–8 търсения, всяко за различно нещо.

${search}

Така намереното се представя на сценариста, а след това идват самите публикации с резюметата им:

${intro}

## 2. Подготовка

${only(plan.prompt)}

## 3. Писане

${only(write.prompt, idea)}

## 3а. По-кратък разказ (само при голямо превишаване)

${shorter.prompt.slice(shorter.prompt.indexOf('Той е '))}

## 4. Преглед

${reviewRules}

## 5. Съкращаване

${trim.system}
`);
console.log('video/scripts/scenario-architecture.md');
