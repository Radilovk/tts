// The science behind a health / biology script: real reviews, trials and food data, found BEFORE
// the text is written, so the writer retells evidence instead of recalling it (a model invents
// studies and numbers), and the description lists the sources.
//
//   Europe PMC (no key; holds all of PubMed + open full texts): systematic reviews, meta-analyses,
//     randomized trials, reviews — the main concept searched in titles, ranked here by study
//     type, citations and recency
//   ClinicalTrials.gov (no key): trials that are running or finished (anti-aging drugs, supplements)
//   USDA FoodData Central (api.data.gov key — the Smithsonian one works; DEMO_KEY otherwise):
//     what a named food actually contains
//
// One cheap Flash request turns the Bulgarian topic into English literature searches.
// → { biomedical, studies: [...], trials: [...], foods: [...], material: text for the writer,
//     sources: [{ title, url, note }] for the description } — or null for a non-biomedical topic.

const UA = 'Razkazvach-video/1.0 (https://github.com/Radilovk/tts)';
const getJson = async (url) => {
    const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error(`${new URL(url).host}: HTTP ${r.status}`);
    return r.json();
};
const clean = (s) => String(s || '').replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const q = (t) => `"${String(t).replace(/["()]/g, ' ').replace(/\s+/g, ' ').trim()}"`;

const PLAN_SYSTEM = `You prepare the literature search for a science video. From the topic (in Bulgarian) decide whether it is biomedical — health, medicine, nutrition, biology, cell biology, neuroscience, psychology of health, sport science, aging, dermatology, cosmetics — and give searches for Europe PMC in English.
Each search: "main" — 1–4 exact phrases for the CENTRAL concept as it appears in paper titles ("intermittent fasting", "time-restricted eating"); "context" — 0–5 phrases, any of which should appear in the title or abstract ("aging", "longevity", "insulin sensitivity"). Use the vocabulary of researchers, not of marketing. The film moves what people believe, so search where the beliefs are: first list for yourself what people most widely believe, buy, do and pay for in this topic, from the cheapest habit to the most expensive procedure, and the harms or benefits almost nobody has heard of. Then give 4–6 searches, each for a DIFFERENT one of them (a product, a habit, a procedure, a hidden harm, a strange effect that is real), never several for the same claim.
"trials": 0–2 short ClinicalTrials.gov terms, only for interventions people take (a drug, a supplement, a diet).
"foods": 0–4 specific foods the topic is about (English, as in a food database: "salmon", "blueberries"), only for nutrition topics.
Return only JSON: {"biomedical": true, "searches": [{"main": ["…"], "context": ["…"]}], "trials": ["…"], "foods": ["…"]}`;

const TYPE_WEIGHT = { 'Meta-Analysis': 3, 'Systematic Review': 3, 'Randomized Controlled Trial': 2, Review: 1 };
const typeOf = (r) => {
    const t = r.pubTypeList?.pubType || [];
    return ['Meta-Analysis', 'Systematic Review', 'Randomized Controlled Trial', 'Review'].find((x) => t.includes(x)) || 'Study';
};
const NOW = new Date().getFullYear();
const rank = (r) => (TYPE_WEIGHT[typeOf(r)] || 0) + 0.6 * Math.log10((r.citedByCount || 0) + 1) - 0.08 * Math.max(0, NOW - Number(r.pubYear || NOW));

async function europePmc(s) {
    const main = (s.main || []).filter(Boolean).slice(0, 4);
    if (!main.length) return [];
    const ctx = (s.context || []).filter(Boolean).slice(0, 5);
    const query = [`(${main.map((m) => `TITLE:${q(m)}`).join(' OR ')})`,
        ctx.length ? `(${ctx.map((c) => `TITLE_ABS:${q(c)}`).join(' OR ')})` : '',
        '(PUB_TYPE:"systematic review" OR PUB_TYPE:"meta-analysis" OR PUB_TYPE:"randomized controlled trial" OR PUB_TYPE:"review")',
        `PUB_YEAR:[${NOW - 12} TO ${NOW + 1}]`, 'HAS_ABSTRACT:y', 'SRC:MED'].filter(Boolean).join(' AND ');
    const p = new URLSearchParams({ query, format: 'json', resultType: 'core', pageSize: '15' });
    const d = await getJson(`https://www.ebi.ac.uk/europepmc/webservices/rest/search?${p}`);
    return d.resultList?.result || [];
}

// (the search is loose — "collagen peptides" also finds a lung-cancer drug: a trial stays only
// when its title names the intervention)
const words = (t) => String(t).toLowerCase().split(/[^a-z0-9-]+/).filter((w) => w.length > 3).map((w) => w.replace(/s$/, ''));
async function trialsFor(term) {
    const p = new URLSearchParams({ 'query.intr': term, pageSize: '15', 'filter.overallStatus': 'RECRUITING,ACTIVE_NOT_RECRUITING,COMPLETED',
        fields: 'NCTId,BriefTitle,OverallStatus,Phase,EnrollmentCount' });
    const d = await getJson(`https://clinicaltrials.gov/api/v2/studies?${p}`);
    const key = words(term);
    return (d.studies || []).filter((s) => {
        const t = String(s.protocolSection?.identificationModule?.briefTitle || '').toLowerCase();
        return key.some((w) => t.includes(w));
    }).slice(0, 3).map((s) => {
        const ps = s.protocolSection || {};
        return { id: ps.identificationModule?.nctId, title: ps.identificationModule?.briefTitle, status: ps.statusModule?.overallStatus,
            phase: (ps.designModule?.phases || []).join('/'), n: ps.designModule?.enrollmentInfo?.count };
    }).filter((t) => t.id && t.title);
}

// the nutrients worth saying aloud, per 100 g
const NUTRIENTS = /^(Energy|Protein|Total lipid \(fat\)|Fiber, total dietary|Sugars, total.*|Fatty acids, total (saturated|polyunsaturated)|PUFA 22:6.*|PUFA 20:5.*|Vitamin (A|C|D|E|K|B-12)\b.*|Folate, total|Calcium|Iron|Magnesium|Potassium|Zinc|Selenium)/i;
// The food itself, not a product made of it ("salmon" → raw salmon, not salmon oil or a muffin)
async function foodFor(name, key) {
    const p = new URLSearchParams({ query: name, pageSize: '12', dataType: 'Foundation,SR Legacy', api_key: key });
    const d = await getJson(`https://api.nal.usda.gov/fdc/v1/foods/search?${p}`);
    const want = words(name);
    const score = (f) => {
        const t = String(f.description || '').toLowerCase();
        if (!want.every((w) => t.includes(w))) return -1;
        return (/\braw\b/.test(t) ? 2 : 0) - (/\boil\b/.test(t) && !/\boil\b/i.test(name) ? 3 : 0)
            - (/muffin|pie|cake|cookie|candy|sweetened|fried|canned|dry mix|baby food/.test(t) ? 2 : 0) - t.length / 200;
    };
    const f = (d.foods || []).map((x) => ({ x, s: score(x) })).filter((y) => y.s >= 0).sort((a, b) => b.s - a.s)[0]?.x;
    if (!f) return null;
    const n = (f.foodNutrients || []).filter((x) => NUTRIENTS.test(x.nutrientName || '') && x.value > 0)
        .slice(0, 14).map((x) => `${x.nutrientName.replace(/,.*$/, '')} ${x.value} ${String(x.unitName || '').toLowerCase()}`);
    return { name, description: f.description, id: f.fdcId, nutrients: n };
}

export async function findEvidence(topic, { generate, apiKey, model = 'gemini-3.8-flash', log = () => {}, max = 16 } = {}) {
    const t0 = Date.now();
    let plan;
    try {
        const r = await generate({ apiKey, task: 'translate', model, system: PLAN_SYSTEM, prompt: `Topic: ${topic}`, json: true, maxTokens: 8192, what: 'научни търсения' });
        plan = JSON.parse(String(r.text).replace(/^```(?:json)?|```$/g, '').trim());
    } catch (e) {
        log(`Научни източници: търсенията не се съставиха (${e.message})`);
        return null;
    }
    if (!plan?.biomedical) { log('Научни източници: темата не е биомедицинска — без търсене'); return null; }
    const searches = (plan.searches || []).slice(0, 6);
    const [lists, trials, foods] = await Promise.all([
        Promise.all(searches.map((s) => europePmc(s).catch((e) => { log(`  Europe PMC: ${e.message}`); return []; }))),
        Promise.all((plan.trials || []).slice(0, 2).map((t) => trialsFor(t).catch(() => []))).then((l) => [...new Map(l.flat().map((x) => [x.id, x])).values()].slice(0, 4)),
        Promise.all((plan.foods || []).slice(0, 4).map((f) => foodFor(f, process.env.DATA_GOV_API_KEY || process.env.SMITHSONIAN_API_KEY || 'DEMO_KEY').catch(() => null))).then((l) => l.filter(Boolean)),
    ]);
    // the best of each search first (every claim gets its evidence), then the rest by rank
    const seen = new Set(), studies = [];
    const take = (r) => { const id = r.pmid || r.doi || r.id; if (!seen.has(id) && studies.length < max) { seen.add(id); studies.push(r); } };
    const sorted = lists.map((l) => [...l].sort((a, b) => rank(b) - rank(a)));
    for (let i = 0; i < 3; i++) for (const l of sorted) if (l[i]) take(l[i]);
    sorted.flat().sort((a, b) => rank(b) - rank(a)).forEach(take);
    if (!studies.length && !trials.length && !foods.length) { log('Научни източници: нищо не беше намерено'); return null; }

    const cite = (r) => `${clean(r.authorString).split(',')[0] || ''}${(r.authorString || '').includes(',') ? ' et al.' : ''} (${r.pubYear}), ${clean(r.journalInfo?.journal?.isoabbreviation || r.journalInfo?.journal?.title || '')}`;
    const urlOf = (r) => r.doi ? `https://doi.org/${r.doi}` : `https://europepmc.org/article/MED/${r.pmid}`;
    // (the whole abstract: its results and limits stand at the end; cut at 900 characters, a film said that juice
    // changed the gut where the study found no overall change there)
    const material = [
        'НАУЧНИ ИЗТОЧНИЦИ (реални публикации, намерени за тази тема). Разказът стъпва на тях: твърденията за ефекти, числата и имената идват оттук или от установени учебникарски факти. Не измисляй изследвания, автори и проценти. Казвай на глас колко силно е доказателството: мета-анализ или систематичен преглед — най-силно; рандомизирано изпитване — силно, но едно; при животни или клетки — само предварително, „при мишки“; ако изследванията се разминават — кажи го.',
        ...studies.map((r, i) => `[${i + 1}] ${typeOf(r)} — ${clean(r.title)} — ${cite(r)}, цитирано ${r.citedByCount || 0} пъти.\n${clean(r.abstractText).slice(0, 3000)}`),
        ...(trials.length ? ['КЛИНИЧНИ ИЗПИТВАНИЯ (ClinicalTrials.gov):', ...trials.map((t) => `${t.id}: ${t.title} — ${t.phase || 'фаза ?'}, ${t.n || '?'} участници, статус ${t.status}`)] : []),
        ...(foods.length ? ['ХРАНИТЕЛЕН СЪСТАВ на 100 г (USDA FoodData Central):', ...foods.map((f) => `${f.name} (${f.description}): ${f.nutrients.join(', ')}`)] : []),
    ].join('\n\n');
    const sources = [
        ...studies.map((r) => ({ title: `${clean(r.title)} — ${cite(r)}`, url: urlOf(r), note: typeOf(r) })),
        ...trials.map((t) => ({ title: `${t.title} (${t.id})`, url: `https://clinicaltrials.gov/study/${t.id}`, note: 'Clinical trial' })),
        ...foods.map((f) => ({ title: `${f.description} — USDA FoodData Central`, url: `https://fdc.nal.usda.gov/food-details/${f.id}/nutrients`, note: 'Food data' })),
    ];
    const types = studies.reduce((a, r) => ({ ...a, [typeOf(r)]: (a[typeOf(r)] || 0) + 1 }), {});
    log(`Научни източници: ${studies.length} публикации (${Object.entries(types).map(([k, v]) => `${v} ${k}`).join(', ')}), ${trials.length} изпитвания, ${foods.length} храни (${Math.round((Date.now() - t0) / 1000)} с)`);
    return { biomedical: true, plan, studies, trials, foods, material, sources };
}
