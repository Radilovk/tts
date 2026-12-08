// What a run costs, counted on every request — not only the paid key's:
//   · paid    — the paid key's tokens (text, pictures, thinking) and its Google searches; the voice
//   · freeKey — the same on the "free" key: $0 while its project has no billing; if it has
//               (FREE_KEY_BILLED=1) it is added to the total
//   · unsure  — requests cut off or timed out after the model began: Google may bill them, the
//               answer's size is not known — estimated from what was sent (an upper bound)
// cost.txt holds the total (paid + unsure, + freeKey when billed): the most this run can have cost.
// cost.json holds the parts. Prices: USD per 1M tokens (ai.google.dev/gemini-api/docs/pricing).
export const TEXT_PRICE = (m) => /neon/.test(m) ? [3, 15] : /hydrogen/.test(m) ? [1.5, 7.5]
    : /3\.8-flash/.test(m) ? (new Date() >= new Date('2027-01-01') ? [1.5, 7.5] : [0.75, 3.75]) : [1.5, 7.5];
// grounding with Google Search: per search query the model makes (Gemini 3 pricing)
export const SEARCH_PRICE = 14 / 1000;

export function costMeter({ freeKey = '' } = {}) {
    const part = () => ({ usd: 0, calls: 0, inTokens: 0, outTokens: 0, searches: 0 });
    const m = { paid: part(), freeKey: part(), unsure: part(), voice: 0, byModel: {} };
    const billed = () => process.env.FREE_KEY_BILLED === '1';
    const meter = {
        // the usage hook of js/writer.js: { model, apiKey, inTokens, outTokens, searches, estimated }
        hook({ model, apiKey, inTokens = 0, outTokens = 0, searches = 0, estimated = false }) {
            if (!apiKey) return;
            const [i, o] = TEXT_PRICE(model);
            const usd = (inTokens * i + outTokens * o) / 1e6 + searches * SEARCH_PRICE;
            const p = estimated ? m.unsure : apiKey === freeKey ? m.freeKey : m.paid;
            p.usd += usd; p.calls++; p.inTokens += inTokens; p.outTokens += outTokens; p.searches += searches;
            if (p !== m.freeKey || billed()) m.byModel[model] = (m.byModel[model] || 0) + usd;
        },
        addVoice(usd) { m.voice += usd; },
        total: () => m.paid.usd + m.unsure.usd + m.voice + (billed() ? m.freeKey.usd : 0),
        get parts() { return m; },
        line() {
            const f = (x) => x.toFixed(2);
            const bits = [`платен ключ ${f(m.paid.usd)} $ (${m.paid.calls} заявки${m.paid.searches ? `, ${m.paid.searches} търсения` : ''})`];
            if (m.voice) bits.push(`глас ${f(m.voice)} $`);
            if (m.unsure.calls) bits.push(`прекъснати ${m.unsure.calls} заявки до ${f(m.unsure.usd)} $`);
            if (m.freeKey.calls) bits.push(`безплатен ключ ${m.freeKey.calls} заявки = ${f(m.freeKey.usd)} $${billed() ? '' : ' ако проектът му се таксува'}`);
            return `Цена: до ${f(meter.total())} $ — ${bits.join(', ')}`;
        },
        json: () => ({ total: Math.round(meter.total() * 1000) / 1000, freeKeyBilled: billed(), ...m }),
    };
    return meter;
}
