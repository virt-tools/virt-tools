/* Soap lye calculator: the published saponification chart factors, an
   independent BigInt rational model over random recipes, rounding ties,
   refusals, catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'soap-lye-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* soap-core:start */';
const endMarker = '/* soap-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|fetch\s*\(/.test(core), 'the core stays free of DOM and network access');
const C = vm.runInThisContext('(function () {\n' + core + '\nreturn SoapCore;\n})')();

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'slug appears once');

const failure = (fn) => {
  try { fn(); } catch (error) { return error.message; }
  return null;
};
const compute = (input) => C.compute(input);

/* Independent transcription of the From Nature With Love saponification chart,
   converted NaOH column (g NaOH per g of oil) in thousandths. */
const CHART = {
  olive: ['Olive oil', 135], coconut: ['Coconut oil (RBD)', 183], palm: ['Palm oil', 141],
  'palm-kernel': ['Palm kernel oil', 145], babassu: ['Babassu oil', 179], castor: ['Castor oil', 129],
  'sweet-almond': ['Sweet almond oil', 139], avocado: ['Avocado oil (refined)', 132],
  'apricot-kernel': ['Apricot kernel oil', 135], argan: ['Argan oil', 135], shea: ['Shea butter', 128],
  'mango-butter': ['Mango butter', 138], 'beef-tallow': ['Beef tallow', 140], lard: ['Lard', 138],
  canola: ['Canola oil', 123], sunflower: ['Sunflower oil', 136], soybean: ['Soybean oil', 135],
  corn: ['Corn oil', 135], cottonseed: ['Cottonseed oil', 137], peanut: ['Peanut oil', 135],
  sesame: ['Sesame oil', 138], 'rice-bran': ['Rice bran oil', 135], grapeseed: ['Grapeseed oil', 135],
  hemp: ['Hemp seed oil', 138], flaxseed: ['Flaxseed oil', 136], macadamia: ['Macadamia nut oil', 139],
  meadowfoam: ['Meadowfoam seed oil', 120], walnut: ['Walnut oil', 138], jojoba: ['Jojoba oil', 66],
  'vegetable-shortening': ['Vegetable shortening', 135]
};

// ---- Chart factors and picker order.
assert.equal(Object.keys(C.OILS).length, 30, 'thirty oils and butters');
assert.equal(C.OIL_ORDER.length, 30, 'thirty picker entries');
assert.equal(new Set(Array.from(C.OIL_ORDER)).size, 30, 'one entry per oil');
assert.equal(C.MAX_OILS, 8);
assert.equal(C.MIN_GRAMS, 1);
assert.equal(C.MAX_GRAMS, 100000);
for (const id of C.OIL_ORDER) {
  assert.ok(Object.prototype.hasOwnProperty.call(CHART, id), 'chart lists ' + id);
  assert.equal(C.OILS[id].name, CHART[id][0], 'name matches chart: ' + id);
  assert.equal(C.OILS[id].naoh, CHART[id][1], 'factor matches chart: ' + id);
}
for (const id of Object.keys(CHART)) {
  assert.ok(C.OIL_ORDER.includes(id), 'picker carries ' + id);
}
assert.equal(C.OILS.jojoba.naoh, 66, 'jojoba is the lowest factor');
assert.equal(C.OILS.coconut.naoh, 183, 'coconut RBD is the highest factor');
assert.equal(C.OILS.olive.naoh, 135);
assert.equal(C.OILS.shea.naoh, 128);
assert.equal(C.OILS.palm.naoh, 141);
assert.equal(C.OILS['beef-tallow'].naoh, 140);

// ---- Defaults.
assert.deepEqual(C.DEFAULTS.oils, [
  { oil: 'olive', grams: '450' }, { oil: 'coconut', grams: '300' },
  { oil: 'palm', grams: '200' }, { oil: 'shea', grams: '50' }
]);
assert.equal(C.DEFAULTS.superfat, '5');
assert.equal(C.DEFAULTS.water, '33');
assert.equal(C.DEFAULTS.purity, '100');

// ---- Parsers and helpers.
assert.equal(C.parseOil('olive', 0), 'olive');
assert.equal(failure(() => C.parseOil('coconut-oil', 0)), 'Oil 1: choose an oil from the list.');
assert.equal(failure(() => C.parseOil('', 2)), 'Oil 3: choose an oil from the list.');
assert.equal(failure(() => C.parseOil('toString', 0)), 'Oil 1: choose an oil from the list.');
assert.equal(C.parseGrams('450', 'Oil 1 weight'), 45000);
assert.equal(C.parseGrams('1', 'Oil 1 weight'), 100);
assert.equal(C.parseGrams('1.05', 'Oil 1 weight'), 105);
assert.equal(C.parseGrams('100000', 'Oil 1 weight'), 10000000);
assert.equal(C.parseGrams(12.5, 'Oil 1 weight'), 1250);
assert.equal(failure(() => C.parseGrams('0.5', 'Oil 1 weight')),
  'Oil 1 weight must be a weight in grams from 1 to 100000 with at most two decimals.');
assert.equal(failure(() => C.parseGrams('12.345', 'Oil 1 weight')),
  'Oil 1 weight must be a weight in grams from 1 to 100000 with at most two decimals.');
assert.equal(failure(() => C.parseGrams('100000.01', 'Oil 1 weight')),
  'Oil 1 weight must be a weight in grams from 1 to 100000 with at most two decimals.');
assert.equal(failure(() => C.parseGrams('', 'Oil 1 weight')),
  'Oil 1 weight must be a weight in grams from 1 to 100000 with at most two decimals.');
assert.equal(failure(() => C.parseGrams('1,000', 'Oil 1 weight')),
  'Oil 1 weight must be a weight in grams from 1 to 100000 with at most two decimals.');
assert.equal(C.parsePercent('5', 'Superfat', 0, 20), 50);
assert.equal(C.parsePercent('0', 'Superfat', 0, 20), 0);
assert.equal(C.parsePercent('20', 'Superfat', 0, 20), 200);
assert.equal(C.parsePercent('0.1', 'Superfat', 0, 20), 1);
assert.equal(C.parsePercent(33.5, 'Water', 15, 60), 335);
assert.equal(failure(() => C.parsePercent('20.1', 'Superfat', 0, 20)),
  'Superfat must be a percentage from 0 to 20 with at most one decimal.');
assert.equal(failure(() => C.parsePercent('5.25', 'Superfat', 0, 20)),
  'Superfat must be a percentage from 0 to 20 with at most one decimal.');
assert.equal(failure(() => C.parsePercent('14.9', 'Water', 15, 60)),
  'Water must be a percentage from 15 to 60 with at most one decimal.');
assert.equal(failure(() => C.parsePercent('49', 'Lye purity', 50, 100)),
  'Lye purity must be a percentage from 50 to 100 with at most one decimal.');
assert.equal(failure(() => C.parsePercent('pure', 'Lye purity', 50, 100)),
  'Lye purity must be a percentage from 50 to 100 with at most one decimal.');
assert.equal(C.roundRatio(1n, 4n, 1), 0.3, 'a half rounds away from zero');
assert.equal(C.roundRatio(5n, 2n, 0), 3);
assert.equal(C.roundRatio(0n, 7n, 2), 0);
assert.equal(C.numberText(1000), '1000');
assert.equal(C.numberText(330), '330');
assert.equal(C.numberText(142.74), '142.74');
assert.equal(C.numberText(0.1), '0.1');
assert.equal(C.numberText(0), '0');
assert.equal(C.numberText(5), '5');
assert.equal(C.numberText(100.05), '100.05');

function summary(result) {
  return {
    oilCount: result.oilCount,
    totalOil: result.totalOil,
    superfat: result.superfat,
    waterPercent: result.waterPercent,
    purity: result.purity,
    theoreticalNaoh: result.theoreticalNaoh,
    discountedNaoh: result.discountedNaoh,
    naoh: result.naoh,
    water: result.water,
    totalBatch: result.totalBatch,
    lyeConcentration: result.lyeConcentration,
    waterLyeRatio: result.waterLyeRatio
  };
}

// ---- The page's default recipe.
const defaults = compute(C.DEFAULTS);
assert.deepEqual(summary(defaults), {
  oilCount: 4, totalOil: 1000, superfat: 5, waterPercent: 33, purity: 100,
  theoreticalNaoh: 150.25, discountedNaoh: 142.74, naoh: 142.74, water: 330,
  totalBatch: 1472.74, lyeConcentration: 30.2, waterLyeRatio: 2.31
});
assert.equal(defaults.oils.length, 4);
assert.equal(defaults.oils.map((r) => r.oil).join(','), 'olive,coconut,palm,shea');
assert.equal(defaults.oils.map((r) => r.naoh).join(','), '60.75,54.9,28.2,6.4');
assert.equal(defaults.oils.map((r) => r.factor).join(','), '0.135,0.183,0.141,0.128');
const rowSum = defaults.oils.reduce((sum, r) => sum + r.naoh, 0);
assert.ok(Math.abs(rowSum - defaults.theoreticalNaoh) < 1e-9, 'per-oil rows add to the theoretical total');

// ---- Pinned worked values.
assert.deepEqual(summary(compute({
  oils: [{ oil: 'coconut', grams: '1000' }], superfat: '0', water: '30', purity: '100'
})), {
  oilCount: 1, totalOil: 1000, superfat: 0, waterPercent: 30, purity: 100,
  theoreticalNaoh: 183, discountedNaoh: 183, naoh: 183, water: 300,
  totalBatch: 1483, lyeConcentration: 37.9, waterLyeRatio: 1.64
});
assert.deepEqual(summary(compute({
  oils: [{ oil: 'olive', grams: '500' }], superfat: '5', water: '33', purity: '90'
})), {
  oilCount: 1, totalOil: 500, superfat: 5, waterPercent: 33, purity: 90,
  theoreticalNaoh: 67.5, discountedNaoh: 64.13, naoh: 71.25, water: 165,
  totalBatch: 736.25, lyeConcentration: 30.2, waterLyeRatio: 2.32
});
const tie = compute({ oils: [{ oil: 'olive', grams: '50' }], superfat: '10', water: '30', purity: '100' });
assert.equal(tie.theoreticalNaoh, 6.75);
assert.equal(tie.discountedNaoh, 6.08, '6.075 rounds half away from zero to 6.08');
assert.equal(tie.naoh, 6.08);
assert.equal(tie.water, 15);
assert.equal(tie.totalBatch, 71.08);
assert.equal(tie.lyeConcentration, 28.8);
assert.equal(tie.waterLyeRatio, 2.47);

// ---- Invariants on fixed recipes.
const fixedInputs = [
  C.DEFAULTS,
  { oils: [{ oil: 'olive', grams: '1' }], superfat: '5', water: '33', purity: '100' },
  { oils: [{ oil: 'olive', grams: '100000' }], superfat: '5', water: '33', purity: '100' },
  { oils: [{ oil: 'jojoba', grams: '200' }], superfat: '5', water: '25', purity: '100' },
  { oils: [{ oil: 'lard', grams: '600' }, { oil: 'beef-tallow', grams: '400' }], superfat: '4', water: '35', purity: '99' },
  { oils: [{ oil: 'olive', grams: '100' }, { oil: 'olive', grams: '100' }], superfat: '5', water: '33', purity: '100' }
];
for (const input of fixedInputs) {
  const result = compute(input);
  assert.equal(result.oilCount, input.oils.length);
  assert.ok(result.theoreticalNaoh >= result.discountedNaoh, 'superfat only lowers the theoretical lye');
  assert.ok(result.discountedNaoh >= result.naoh * result.purity / 100 - 0.01, 'purity only raises the lye to weigh');
  assert.ok(result.naoh > 0 && result.water > 0);
  assert.ok(result.totalBatch > result.totalOil, 'batch includes water and lye');
  assert.ok(result.lyeConcentration > 0 && result.lyeConcentration < 100);
  assert.ok(result.waterLyeRatio > 0);
}
const split = compute(fixedInputs[5]);
const joined = compute({ oils: [{ oil: 'olive', grams: '200' }], superfat: '5', water: '33', purity: '100' });
const splitSummary = summary(split);
const joinedSummary = summary(joined);
delete splitSummary.oilCount;
delete joinedSummary.oilCount;
assert.deepEqual(splitSummary, joinedSummary, 'two rows of the same oil equal one combined weight');

// ---- Independent exact model in BigInt rationals, run over a seeded sweep.
function centsOf(value) {
  const parts = String(value).split('.');
  return BigInt(parts[0]) * 100n + BigInt((parts.length > 1 ? parts[1] + '00' : '00').slice(0, 2));
}
function tenthsOf(value) {
  const parts = String(value).split('.');
  return BigInt(parts[0]) * 10n + BigInt(parts.length > 1 ? parts[1] : '0');
}
function oracle(input) {
  let totalCents = 0n;
  let needed = 0n;
  const rows = [];
  for (const row of input.oils) {
    const [name, factor] = CHART[row.oil];
    const cents = centsOf(row.grams);
    totalCents += cents;
    needed += cents * BigInt(factor);
    rows.push({ name, cents, factor });
  }
  const keep = 1000n - tenthsOf(input.superfat);
  const purity = tenthsOf(input.purity);
  const waterRatio = tenthsOf(input.water);
  const discounted = needed * keep;
  const waterDen = 100000n;
  const divRound = (num, den, places) => {
    const factor = 10n ** BigInt(places);
    const scaled = num * factor;
    let q = scaled / den;
    if (2n * (scaled % den) >= den) q += 1n;
    return Number(q) / Math.pow(10, places);
  };
  return {
    oilCount: rows.length,
    totalOil: Number(totalCents) / 100,
    superfat: Number(tenthsOf(input.superfat)) / 10,
    waterPercent: Number(waterRatio) / 10,
    purity: Number(purity) / 10,
    theoreticalNaoh: divRound(needed, waterDen, 2),
    discountedNaoh: divRound(discounted, waterDen * 1000n, 2),
    naoh: divRound(discounted, waterDen * purity, 2),
    water: divRound(totalCents * waterRatio, waterDen, 2),
    totalBatch: divRound(purity * totalCents * (1000n + waterRatio) + discounted, waterDen * purity, 2),
    lyeConcentration: divRound(discounted * 100n, discounted + totalCents * waterRatio * purity, 1),
    waterLyeRatio: divRound(totalCents * waterRatio * purity, discounted, 2)
  };
}
let seed = 20261219;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const randInt = (lo, hi) => lo + Math.floor(random() * (hi - lo + 1));
const ids = Object.keys(CHART);
let checked = 0;
for (let trial = 0; trial < 500; trial += 1) {
  const count = trial >= 470 ? 8 : randInt(1, 6);
  const oils = [];
  for (let i = 0; i < count; i += 1) {
    const huge = trial >= 440 && trial < 470;
    const whole = huge ? randInt(1000, 100000) : randInt(1, 900);
    const frac = randInt(0, 99);
    const grams = String(whole) + (frac === 0 ? '' : '.' + String(frac).padStart(2, '0'));
    oils.push({ oil: ids[Math.floor(random() * ids.length)], grams });
  }
  const input = {
    oils,
    superfat: (randInt(0, 200) / 10).toFixed(1),
    water: (randInt(150, 600) / 10).toFixed(1),
    purity: (randInt(500, 1000) / 10).toFixed(1)
  };
  const actual = summary(compute(input));
  const expected = oracle(input);
  assert.deepEqual(actual, expected, 'trial ' + trial + ' ' + JSON.stringify(input));
  checked += 1;
}

// ---- Catalog replay.
let replayed = 0;
for (const testCase of record.testCases) {
  const input = testCase.input;
  const expected = testCase.expected;
  if (expected.ok === false) {
    assert.equal(failure(() => compute(input)), expected.error, testCase.name);
  } else {
    assert.deepEqual(summary(compute(input)), expected, testCase.name);
  }
  replayed += 1;
}
assert.equal(replayed, record.testCases.length);
assert.equal(record.testCases.length, 30);
assert.equal(record.testCases.filter((item) => item.kind === 'golden').length, 8, 'golden cases');
assert.equal(record.testCases.filter((item) => item.kind === 'boundary').length, 8, 'boundary cases');
assert.equal(record.testCases.filter((item) => item.kind === 'validation').length, 14, 'validation cases');
assert.deepEqual(summary(compute(record.testCases[0].input)), record.testCases[0].expected,
  'the first catalog case is the default recipe');

// ---- Page contract.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 10, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing id: ' + id);
for (const id of ['superfat', 'water', 'purity']) {
  assert.ok(new RegExp('<label[^>]*\\bfor="' + id + '"').test(html), 'control has a label: ' + id);
}
for (const [id, value] of [['superfat', '5'], ['water', '33'], ['purity', '100']]) {
  assert.ok(new RegExp('id="' + id + '"[^>]*value="' + value + '"').test(html), 'markup default matches DEFAULTS: ' + id);
}
assert.ok(/C\.OIL_ORDER\.forEach/.test(html), 'the oil picker is built from the core order');
assert.ok(/C\.DEFAULTS\.oils\.forEach/.test(html), 'the opening rows come from the core defaults');
assert.ok(!/<option/.test(html), 'no stale static oil options in the markup');
assert.ok(/id="status"[^>]*role="status"[^>]*aria-live="polite"/.test(html), 'the status line is a live region');
assert.ok(/<form id="soap-form" novalidate/.test(html), 'the form validates itself');
assert.ok(/type="submit"/.test(html) && /addEventListener\("submit"/.test(html), 'the form submits by button or Enter');
assert.ok(/getElementById\("reset"\)/.test(html) && /addEventListener\("click"/.test(html), 'a reset restores the example');
assert.ok(/getElementById\("add-oil"\)/.test(html) && /addRow\(pick, "100"\)/.test(html), 'an added oil row arrives with a weight');
assert.ok(/oilsEl\.addEventListener\("change", render\)/.test(html), 'the oil select re-renders on change');
assert.ok(/oilsEl\.addEventListener\("input", schedule\)/.test(html), 'weights re-render as they are typed');
assert.ok(/el\.addEventListener\("input", schedule\)/.test(html), 'percentage fields re-render as they are typed');
assert.ok(/\[hidden\]\{display:none!important\}/.test(html), 'hidden panels really hide');
assert.ok(/\.out\[hidden\]\{display:none!important\}/.test(html), 'the result panel really hides');
assert.ok(/\.oiltbl\[hidden\]\{display:none!important\}/.test(html), 'the oil table really hides');
assert.ok(/\.oiltbl\{display:table;/.test(html), 'the oil table spans its panel');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/max-width:560px/.test(html) && /max-width:420px/.test(html), 'the layout collapses on narrow screens');
assert.ok(/color:var\(--on-accent,#fff\)/.test(html), 'the primary button uses the on-accent token');
assert.ok(/C\.numberText\(data\.naoh\)/.test(html), 'the headline uses the shared number formatter');
assert.ok(/data-label/.test(html) && /td\[data-label\]::before/.test(html), 'the stacked table keeps its labels');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

assert.equal(record.category, 'Crafts & Hobbies');
assert.equal(record.listed, true);
assert.equal(record.risk, 'moderate');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.sources.length, 2, 'two published sources');
assert.ok(record.sources.some((s) => /Saponification Chart/i.test(s.title) && s.url === 'https://www.fromnaturewithlove.com/resources/sapon.asp'), 'supplier chart citation');
assert.ok(record.sources.some((s) => /Saponification value/i.test(s.title) && s.url === 'https://en.wikipedia.org/wiki/Saponification_value'), 'definition citation');
assert.ok(/1402\.50/.test(record.method) && /superfat/i.test(record.method), 'the method documents the conversion and the superfat step');
assert.ok(/purity/i.test(record.method) && /fragrance/i.test(record.method), 'the method names the purity step and the exclusions');
assert.ok((record.guidance || '').length < 600, 'guidance stays short enough for a banner');

console.log('soap-lye: ' + checked + ' seeded recipes, ' + replayed +
  ' catalog cases, the chart factors, rounding ties and the page contract pass');
