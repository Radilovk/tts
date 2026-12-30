// The sources behind a script, for ANY subject: real studies, books, trials and data, found BEFORE the text is
// written, so the writer retells evidence instead of recalling it (a model invents studies and numbers), and the
// description lists them. The program searches, not the writer: a model can be allowed to search the web, never made to
// (the script tests recorded no search at all).
//
//   Europe PMC (no key; all of PubMed + open full texts): health, biology, the brain — reviews, meta-analyses,
//     randomized trials; the main concept searched in titles, ranked by study type, citations and recency
//   PubMed (no key): each idea's own search by relevance, no limit of years or kinds
//   OpenAlex (no key: 100 searches a day for a network; a free key in OPENALEX_API_KEY gives ten times more): history,
//     philosophy, physics, psychology, society — scholarly articles and books with their abstracts
//   Crossref (no key): in its place when OpenAlex refuses
//   Wikipedia (no key): the introduction of articles named exactly — for orientation, never the proof of a claim
//   ClinicalTrials.gov (no key): trials that are running or finished
//   USDA FoodData Central (api.data.gov key — the Smithsonian one works; DEMO_KEY otherwise): what a food contains
//
// The searches come from the ideas thought out before (ideas.mjs), one or two for each: old studies, mice and mechanisms count
// too. Without ideas one cheap Flash request turns the Bulgarian topic into English searches over the whole field of the topic.
// → { biomedical, plan, studies: [...], trials: [...], foods: [...], articles: [...], material: text for the writer,
//     sources: [{ title, url, note }] for the description } — or null when nothing is found.

const UA = 'Razkazvach-video/1.0 (https://github.com/Radilovk/tts)';
const getJson = async (url) => {
    const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error(`${new URL(url).host}: HTTP ${r.status}`);
    return r.json();
};
const clean = (s) => String(s || '').replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const q = (t) => `"${String(t).replace(/["()]/g, ' ').replace(/\s+/g, ' ').trim()}"`;

const PLAN_SYSTEM = `You prepare the literature search for a documentary on any subject: science, the mind, history, philosophy, religion, technology, society. The topic is in Bulgarian. The film moves what people believe, so walk the whole field first, for yourself: what people most widely believe, do and pay for about it TODAY, and what advertising and business promise them (not a belief of the past, not a straw man); where those beliefs came from; the strangest facts that are true; consequences nobody expects; far fields in which the same thing shows. Then give 5–8 searches, each for a DIFFERENT one of them, never several for the same claim. Use the vocabulary of researchers, in English.
Each search has a "field":
- "bio" — health, medicine, nutrition, biology, the brain, sport, aging, cosmetics (searched in PubMed): "main" — 1–4 exact phrases for the CENTRAL concept as it appears in paper titles ("intermittent fasting", "time-restricted eating"); "context" — 0–5 phrases, any of which should appear in the title or abstract ("aging", "insulin sensitivity").
- "other" — everything else (searched in articles and books of all fields): "words" — 2–4 plain words that would ALL stand in the title or abstract of the work ("medieval bathing", "flat earth myth"); fewer words find more.
A topic may need both: the history of a medical procedure is "other".
"encyclopedia": 0–6 exact titles of English Wikipedia articles on the specific things, events and people the film may tell of ("Myth of the flat Earth", "Quicksand").
"trials": 0–2 short ClinicalTrials.gov terms, only for interventions people take (a drug, a supplement, a diet).
"foods": 0–4 specific foods the topic is about (English, as in a food database: "salmon", "blueberries"), only for nutrition topics.
Return only JSON: {"searches": [{"field": "bio", "main": ["…"], "context": ["…"]}, {"field": "other", "words": "…"}], "encyclopedia": ["…"], "trials": ["…"], "foods": ["…"]}`;

const TYPE_WEIGHT = { 'Meta-Analysis': 3, 'Systematic Review': 3, 'Randomized Controlled Trial': 2, Review: 1 };
const typeOf = (r) => {
    const t = r.pubTypeList?.pubType || [];
    return ['Meta-Analysis', 'Systematic Review', 'Randomized Controlled Trial', 'Review', 'Book'].find((x) => t.includes(x)) || 'Study';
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

// Any field: OpenAlex, its records in Europe PMC's shape. All the words must stand in the title or abstract; the order
// is its relevance, lifted a little by citations — no year limit and no bonus for new work: in history an old book
// may be the best one.
const AGENT = { 'User-Agent': 'documentary-research/1.0' };
const abstractOf = (ix) => { const a = []; for (const [w, at] of Object.entries(ix || {})) for (const p of at) a[p] = w; return a.join(' ').replace(/\s+/g, ' ').trim(); };
const byUse = (list) => list.map((r, i) => ({ r, s: 0.5 * Math.log10((r.citedByCount || 0) + 1) - 0.12 * i })).sort((a, b) => b.s - a.s).map((x) => x.r);
async function openAlex(text) {
    const p = new URLSearchParams({
        filter: `title_and_abstract.search:${text},has_abstract:true,is_retracted:false,language:en,type:article|review|book|book-chapter`, 'per-page': '15',
        select: 'id,doi,title,publication_year,cited_by_count,type,primary_location,authorships,abstract_inverted_index',
    });
    if (process.env.OPENALEX_API_KEY) p.set('api_key', process.env.OPENALEX_API_KEY);
    const r = await fetch(`https://api.openalex.org/works?${p}`, { headers: AGENT, signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error(`OpenAlex: HTTP ${r.status}${r.status === 429 ? ' (дневният лимит без ключ; безплатен ключ в OPENALEX_API_KEY го вдига десет пъти)' : ''}`);
    return ((await r.json()).results || []).map((w) => ({
        id: w.id, doi: String(w.doi || '').replace(/^https:\/\/doi\.org\//, ''), url: w.doi || w.id, title: w.title, pubYear: w.publication_year, citedByCount: w.cited_by_count,
        authorString: (w.authorships || []).map((a) => a.author?.display_name).filter(Boolean).join(', '), journalInfo: { journal: { title: w.primary_location?.source?.display_name || '' } },
        pubTypeList: { pubType: [w.type === 'review' ? 'Review' : /book/.test(w.type) ? 'Book' : ''] }, abstractText: abstractOf(w.abstract_inverted_index),
    }));
}
async function crossref(text) {
    const p = new URLSearchParams({ 'query.bibliographic': text, filter: 'has-abstract:true', rows: '15', select: 'DOI,title,author,issued,container-title,type,abstract,is-referenced-by-count' });
    const r = await fetch(`https://api.crossref.org/works?${p}`, { headers: AGENT, signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error(`Crossref: HTTP ${r.status}`);
    const want = words(text);
    return ((await r.json()).message?.items || []).map((w) => ({
        id: w.DOI, doi: w.DOI, title: w.title?.[0], pubYear: w.issued?.['date-parts']?.[0]?.[0], citedByCount: w['is-referenced-by-count'],
        authorString: (w.author || []).map((a) => [a.given, a.family].filter(Boolean).join(' ')).join(', '), journalInfo: { journal: { title: w['container-title']?.[0] || '' } },
        pubTypeList: { pubType: [/book/.test(w.type) ? 'Book' : ''] }, abstractText: w.abstract,
    })).filter((w) => want.every((x) => clean(`${w.title} ${w.abstractText}`).toLowerCase().includes(x)));      // (its search is loose)
}
async function scholarly(text, log) {
    const t = String(text || '').replace(/[,|:"()]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!t) return [];
    let find = openAlex, list;
    try { list = await openAlex(t); } catch (e) { log(`  ${e.message}`); find = crossref; list = await crossref(t); }
    // every word must be there: too many words find nothing, so once more with the first two
    if (list.length < 2 && t.split(' ').length > 2) list = [...list, ...await find(t.split(' ').slice(0, 2).join(' ')).catch(() => [])];
    const good = list.filter((r) => r.title && clean(r.abstractText).length >= 200);
    // work nobody has cited gives way where there is enough of the rest ("quantum mysticism" brought esoteric papers)
    const cited = good.filter((r) => (r.citedByCount || 0) >= 3);
    return byUse(cited.length >= 3 ? cited : good);
}
// PubMed first; when it refuses or finds nothing, the same concept in all fields
async function medical(x, log) {
    let list = [];
    try { list = await europePmc(x); } catch (e) { log(`  ${e.message} — търся в общата база`); }
    return list.length ? [...list].sort((a, b) => rank(b) - rank(a)) : scholarly((x.main || [])[0], log);
}
// One idea's own search. No limit of years or kinds: the reviews of the last twelve years never held the apples of 1977, the
// resurrected enzyme or the mouse in which the mechanism was seen. All the words must stand there; one fewer when none does.
// PubMed's own search by relevance (it knows "fibre" and "fiber", "uricase" and "uricases"; Europe PMC with the same words
// found nothing or furfural), then the abstracts from Europe PMC. Three requests a second without a key: one after another.
let turn = Promise.resolve();
const patient = async (url) => {
    for (let i = 0; ; i++) {
        try { return await getJson(url); } catch (e) { if (i > 2 || !/HTTP (429|5\d\d)/.test(e.message)) throw e; await new Promise((r) => setTimeout(r, 1000 * (i + 1))); }
    }
};
const pubmedIds = (text) => (turn = turn.catch(() => {}).then(async () => {
    const d = await patient(`https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?${new URLSearchParams({ db: 'pubmed', retmode: 'json', retmax: '6', sort: 'relevance', term: text })}`);
    await new Promise((r) => setTimeout(r, 350));
    return d.esearchresult?.idlist || [];
}));
async function forIdea(x, log) {
    const w = String(x.words).replace(/["():,]/g, ' ').split(/\s+/).filter(Boolean).slice(0, 6);
    if (x.field === 'bio') try {
        let ids = await pubmedIds(w.join(' '));
        if (!ids.length && w.length > 2) ids = await pubmedIds(w.slice(0, -1).join(' '));
        if (ids.length) {
            const query = `(${ids.map((i) => `EXT_ID:${i}`).join(' OR ')}) AND SRC:MED`;
            const d = await patient(`https://www.ebi.ac.uk/europepmc/webservices/rest/search?${new URLSearchParams({ query, format: 'json', resultType: 'core', pageSize: '10' })}`);
            const list = (d.resultList?.result || []).filter((r) => r.title && clean(r.abstractText).length >= 200).sort((p, r) => ids.indexOf(String(p.pmid)) - ids.indexOf(String(r.pmid)));
            if (list.length) return list;
        }
    } catch (e) { log(`  ${e.message} — търся в общата база`); }
    return scholarly(w.join(' '), log);
}
// (by exact title: a free search for "medieval people never bathed" gave the Order of the Bath)
async function encyclopedia(titles) {
    if (!titles.length) return [];
    const p = new URLSearchParams({ action: 'query', titles: titles.join('|'), redirects: '1', prop: 'extracts|info', exintro: '1', explaintext: '1', exlimit: 'max', inprop: 'url', format: 'json', formatversion: '2' });
    const r = await fetch(`https://en.wikipedia.org/w/api.php?${p}`, { headers: AGENT, signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error(`Wikipedia: HTTP ${r.status}`);
    return ((await r.json()).query?.pages || []).filter((x) => !x.missing && String(x.extract || '').length >= 200 && !/may refer to/.test(x.extract.slice(0, 200)))
        .map((x) => ({ title: x.title, url: x.fullurl, text: x.extract.replace(/\s+/g, ' ').trim() }));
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

export async function findEvidence(topic, { generate, apiKey, model = 'gemini-3.8-flash', log = () => {}, max = 16, ideas = null } = {}) {
    const t0 = Date.now();
    let plan;
    if (ideas) plan = { searches: ideas.ideas.flatMap((x, i) => x.searches.map((y) => ({ ...y, idea: i }))) };
    else try {
        const r = await generate({ apiKey, task: 'translate', model, system: PLAN_SYSTEM, prompt: `Topic: ${topic}`, json: true, maxTokens: 8192, what: 'научни търсения' });
        plan = JSON.parse(String(r.text).replace(/^```(?:json)?|```$/g, '').trim());
    } catch (e) {
        log(`Научни източници: търсенията не се съставиха (${e.message})`);
        return null;
    }
    // (an answer without "field" is an older, biomedical one)
    const searches = (plan?.searches || []).filter(Boolean).slice(0, ideas ? 28 : 8);
    if (ideas) max = 24;
    const bio = (x) => (x.field ? x.field === 'bio' : !!x.main);
    const failed = (what) => (e) => { log(`  ${what}: ${e.message}`); return []; };
    const [lists, trials, foods, articles] = await Promise.all([
        Promise.all(searches.map((x) => (ideas ? forIdea(x, log) : bio(x) ? medical(x, log) : scholarly(x.words, log)).catch(failed('търсене')))),
        Promise.all((plan?.trials || []).slice(0, 2).map((t) => trialsFor(t).catch(() => []))).then((l) => [...new Map(l.flat().map((x) => [x.id, x])).values()].slice(0, 4)),
        Promise.all((plan?.foods || []).slice(0, 4).map((f) => foodFor(f, process.env.DATA_GOV_API_KEY || process.env.SMITHSONIAN_API_KEY || 'DEMO_KEY').catch(() => null))).then((l) => l.filter(Boolean)),
        encyclopedia((plan?.encyclopedia || []).filter(Boolean).map(String).slice(0, 6)).catch(failed('енциклопедия')),
    ]);
    // the best of each search first (every claim gets its evidence), then each search's next
    const seen = new Set(), studies = [];
    const take = (r) => { const id = String(r.doi || r.pmid || r.id).toLowerCase(); if (!seen.has(id) && studies.length < max) { seen.add(id); studies.push(r); } };
    for (let i = 0; i < (ideas ? 2 : 15); i++) for (const l of lists) if (l[i]) take(l[i]);
    // (each idea with the numbers of its own sources: what has none must be found or falls)
    const support = ideas ? ideas.ideas.map((_, k) => studies.flatMap((r, n) => (searches.some((x, j) => x.idea === k && lists[j].slice(0, 2).includes(r)) ? [n + 1] : []))) : null;
    if (!studies.length && !trials.length && !foods.length && !articles.length) { log('Научни източници: нищо не беше намерено'); return null; }

    const cite = (r) => `${clean(r.authorString).split(',')[0] || ''}${(r.authorString || '').includes(',') ? ' et al.' : ''} (${r.pubYear}), ${clean(r.journalInfo?.journal?.isoabbreviation || r.journalInfo?.journal?.title || '')}`;
    const urlOf = (r) => r.url ? r.url : r.doi ? `https://doi.org/${r.doi}` : `https://europepmc.org/article/MED/${r.pmid}`;
    // (the whole abstract: its results and limits stand at the end; cut at 900 characters, a film said that juice
    // changed the gut where the study found no overall change there)
    // (the first script written from these became a parade of them: ten paragraphs opened with "In the year …", every
    // study with its number of people. They are what the story stands on, not what it is about)
    const material = [
        'НАУЧНИ ИЗТОЧНИЦИ (реални публикации, намерени за тази тема). Те са опората на разказа, а не неговото съдържание: зрителят чува факта, а изследването остава зад кадър, освен ако самото то е история с хора, залог и обрат. Подборът е по думи и не е карта на темата: най-силното може да го няма тук, тогава идва от установеното знание или от търсене, с точен източник. Не измисляй изследвания, автори и проценти. Когато факт в подготовката стъпва на източник оттук, номерът му стои при него: [3]; в самия разказ номера няма. Подбирай: което не е по темата, се пропуска. Колко уверено се казва нещо, зависи от силата на доказателството; когато то е слабо, личи от едно кратко уточнение. При хора, природа и опити: мета-анализ или систематичен преглед — най-силно; рандомизирано изпитване — силно, но едно; при животни или клетки — само предварително, „при мишки“. За минало и идеи: документ или находка от времето — силно; тълкуване на историк или философ — негово мнение, казано като такова. Ако изследванията се разминават или източникът казва и нещо срещу нашата теза — кажи го.',
        ...studies.map((r, i) => `[${i + 1}] ${typeOf(r)} — ${clean(r.title)} — ${cite(r)}, цитирано ${r.citedByCount || 0} пъти.\n${clean(r.abstractText).slice(0, 3000)}`),
        ...(articles.length ? ['ЕНЦИКЛОПЕДИЯ (Уикипедия — само за ориентир; важното твърдение иска източник отгоре или проверка):', ...articles.map((a, i) => `[${studies.length + i + 1}] ${a.title}: ${a.text.slice(0, 1500)}`)] : []),
        ...(trials.length ? ['КЛИНИЧНИ ИЗПИТВАНИЯ (ClinicalTrials.gov):', ...trials.map((t, i) => `[${studies.length + articles.length + i + 1}] ${t.id}: ${t.title} — ${t.phase || 'фаза ?'}, ${t.n || '?'} участници, статус ${t.status}`)] : []),
        ...(foods.length ? ['ХРАНИТЕЛЕН СЪСТАВ на 100 г (USDA FoodData Central):', ...foods.map((f, i) => `[${studies.length + articles.length + trials.length + i + 1}] ${f.name} (${f.description}): ${f.nutrients.join(', ')}`)] : []),
    ].join('\n\n');
    const sources = [
        ...studies.map((r, i) => ({ n: i + 1, title: `${clean(r.title)} — ${cite(r)}`, url: urlOf(r), note: typeOf(r) })),
        ...trials.map((t, i) => ({ n: studies.length + articles.length + i + 1, title: `${t.title} (${t.id})`, url: `https://clinicaltrials.gov/study/${t.id}`, note: 'Clinical trial' })),
        ...articles.map((a, i) => ({ n: studies.length + i + 1, title: `${a.title} — Wikipedia`, url: a.url, note: 'Encyclopedia' })),
        ...foods.map((f, i) => ({ n: studies.length + articles.length + trials.length + i + 1, title: `${f.description} — USDA FoodData Central`, url: `https://fdc.nal.usda.gov/food-details/${f.id}/nutrients`, note: 'Food data' })),
    ];
    const types = studies.reduce((a, r) => ({ ...a, [typeOf(r)]: (a[typeOf(r)] || 0) + 1 }), {});
    log(`Научни източници: ${studies.length} публикации (${Object.entries(types).map(([k, v]) => `${v} ${k}`).join(', ')}), ${trials.length} изпитвания, ${foods.length} храни, ${articles.length} енциклопедични статии (${Math.round((Date.now() - t0) / 1000)} с)`);
    return { biomedical: searches.some(bio), plan, support, studies, trials, foods, articles, material, sources };
}

// The description lists only what the film's facts stand on (the numbers the writer put beside them); the wide
// search also brings works it never used. Without at least three such numbers the whole list stays.
export function usedSources(sources, facts) {
    const used = new Set((Array.isArray(facts) ? facts : []).flatMap((f) => [...`${f?.fact || ''} ${f?.source || ''}`.matchAll(/\[([\d,;\s]+)\]/g)].flatMap((m) => m[1].split(/\D+/).filter(Boolean).map(Number))));
    const kept = sources.filter((s) => used.has(s.n));
    return (kept.length >= 3 ? kept : sources).map(({ n, ...s }) => s);
}
