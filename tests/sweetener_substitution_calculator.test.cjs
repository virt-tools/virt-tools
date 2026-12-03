/* Regression checks for the sweetener substitution core, its catalog cases and
   the page's offline, no-storage contract. The sugar and water contents below
   are the USDA FoodData Central SR Legacy values for honey, maple syrup and
   agave syrup, and the densities come from USDA's serving weights, so the
   checks do not simply replay the page's own constants. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'sweetener-substitution-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* sweetener-substitution-core:start */');
const end = html.indexOf('/* sweetener-substitution-core:end */');
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + '/* sweetener-substitution-core:end */'.length);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = SweetenerSubstitutionCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.solve(input));
const failure = (input) => {
  try {
    C.solve(input);
  } catch (error) {
    return error.message;
  }
  return null;
};

// ---- The published composition values, in grams per 100 g of sweetener.
const USDA = {
  honey: { sugars: 82.12, water: 17.10, gramsPerTbsp: 21 },
  maple: { sugars: 60.44, water: 32.39, gramsPerCup: 315 },
  agave: { sugars: 68.0, water: 23.0, gramsPerTsp: 6.9 }
};
assert.equal(C.SWEETENERS.honey.sugarsPer100, USDA.honey.sugars);
assert.equal(C.SWEETENERS.honey.waterPer100, USDA.honey.water);
assert.equal(C.SWEETENERS.maple.sugarsPer100, USDA.maple.sugars);
assert.equal(C.SWEETENERS.maple.waterPer100, USDA.maple.water);
assert.equal(C.SWEETENERS.agave.sugarsPer100, USDA.agave.sugars);
assert.equal(C.SWEETENERS.agave.waterPer100, USDA.agave.water);
assert.deepEqual(plain(C.ORDER), ['honey', 'maple', 'agave']);

// Densities follow from the serving weights: 21 g per tablespoon of honey,
// 315 g per cup of maple syrup, 6.9 g per teaspoon of agave.
const CUP = 236.5882365;
const TBSP = CUP / 16;
const TSP = TBSP / 3;
assert.ok(Math.abs(C.SWEETENERS.honey.gramsPerMl - 21 / TBSP) < 1e-12);
assert.ok(Math.abs(C.SWEETENERS.maple.gramsPerMl - 315 / CUP) < 1e-12);
assert.ok(Math.abs(C.SWEETENERS.agave.gramsPerMl - 6.9 / TSP) < 1e-12);

// ---- An independent oracle: sugar mass over sugar fraction, volume over density.
const oracle = (amount, unit, key) => {
  const perUnit = { cup: 200, tbsp: 12.5, tsp: 200 / 48, g: 1, oz: 28.349523125 };
  const sugars = amount * perUnit[unit];
  const data = { honey: {}, maple: {}, agave: {} };
  data.honey = { fraction: USDA.honey.sugars / 100, water: USDA.honey.water / 100, gPerMl: 21 / TBSP };
  data.maple = { fraction: USDA.maple.sugars / 100, water: USDA.maple.water / 100, gPerMl: 315 / CUP };
  data.agave = { fraction: USDA.agave.sugars / 100, water: USDA.agave.water / 100, gPerMl: 6.9 / TSP };
  const mass = sugars / data[key].fraction;
  const ml = mass / data[key].gPerMl;
  const water = mass * data[key].water;
  return { sugars, mass, ml, water, tablespoons: ml / TBSP, cups: ml / CUP };
};

for (const key of C.ORDER) {
  for (const [amount, unit] of [[1, 'cup'], [0.5, 'cup'], [3, 'tbsp'], [2, 'tsp'], [250, 'g'], [4, 'oz']]) {
    const result = run({ amount: String(amount), unit, sweetener: key });
    const expected = oracle(amount, unit, key);
    assert.equal(result.grams, C.round(expected.mass, 2), 'weight ' + key + ' ' + amount + ' ' + unit);
    assert.equal(result.tablespoons, C.round(expected.tablespoons, 2), 'tablespoons ' + key);
    assert.equal(result.cups, C.round(expected.cups, 3), 'cups ' + key);
    assert.equal(result.waterTablespoons, C.round(expected.water / TBSP, 2), 'water ' + key);
    assert.ok(Math.abs(result.grams * C.SWEETENERS[key].sugarsPer100 / 100 - expected.sugars) < 0.05,
      'the replacement holds the recipe sugar: ' + key);
  }
}

// ---- The three sweeteners are all reported for the same sugar, in one order.
const cup = run({ amount: '1', unit: 'cup', sweetener: 'honey' });
assert.equal(cup.sugarGrams, 200);
assert.equal(cup.grams, 243.55);
assert.equal(cup.tablespoons, 11.6);
assert.equal(cup.cups, 0.725);
assert.equal(cup.waterGrams, 41.6);
assert.deepEqual(Object.keys(cup.rows), ['honey', 'maple', 'agave']);
assert.equal(cup.rows.maple.grams, 330.91);
assert.equal(cup.rows.agave.grams, 294.12);
assert.ok(cup.headline.includes('243.6'), 'the headline states the honey weight');
assert.ok(/honey/.test(cup.subline), 'the subline names the sweetener');

// Maple syrup needs more weight than honey for the same sugar, agave sits between.
assert.ok(cup.rows.honey.grams < cup.rows.agave.grams);
assert.ok(cup.rows.agave.grams < cup.rows.maple.grams);
assert.ok(cup.rows.maple.waterTablespoons > cup.rows.honey.waterTablespoons,
  'more dilute syrup brings more water');

// ---- Units agree with each other: 1 cup is 16 tbsp and 48 tsp of sugar.
for (const key of C.ORDER) {
  const byCup = run({ amount: '1', unit: 'cup', sweetener: key });
  const byTbsp = run({ amount: '16', unit: 'tbsp', sweetener: key });
  const byTsp = run({ amount: '48', unit: 'tsp', sweetener: key });
  assert.equal(byCup.sugarGrams, byTbsp.sugarGrams, '16 tbsp of sugar is a cup: ' + key);
  assert.equal(byCup.sugarGrams, byTsp.sugarGrams, '48 tsp of sugar is a cup: ' + key);
  assert.equal(byCup.grams, byTbsp.grams, 'the sweetener weight agrees: ' + key);
  // 1 oz is 28.35 g of sugar, whatever the sweetener.
  const byOz = run({ amount: '1', unit: 'oz', sweetener: key });
  assert.equal(byOz.sugarGrams, 28.35, 'an ounce of sugar: ' + key);
}

// ---- Refusals, pinned by the page's own wording.
const refusals = [
  [{ amount: '', unit: 'cup', sweetener: 'honey' }, 'Enter an amount of sugar.'],
  [{ amount: 'abc', unit: 'cup', sweetener: 'honey' }, 'The amount must be a number, such as 1 or 0.5.'],
  [{ amount: '1,5', unit: 'cup', sweetener: 'honey' }, 'The amount must be a number, such as 1 or 0.5.'],
  [{ amount: '0', unit: 'cup', sweetener: 'honey' }, 'The amount must be greater than 0.'],
  [{ amount: '-1', unit: 'cup', sweetener: 'honey' }, 'The amount must be greater than 0.'],
  [{ amount: '5000.5', unit: 'g', sweetener: 'honey' }, 'The amount must be at most 5,000 g of sugar.'],
  [{ amount: '26', unit: 'cup', sweetener: 'honey' }, 'The amount must be at most 5,000 g of sugar.'],
  [{ amount: '1', unit: 'pint', sweetener: 'honey' }, 'Choose a unit from the list.'],
  [{ amount: '1', unit: 'cup', sweetener: 'stevia' }, 'Choose a sweetener from the list.']
];
for (const [input, message] of refusals) {
  assert.equal(failure(input), message, JSON.stringify(input));
}

// The limits are inclusive: exactly 5,000 g still converts.
const edge = run({ amount: '5000', unit: 'g', sweetener: 'honey' });
assert.equal(edge.sugarGrams, 5000);
assert.equal(edge.grams, 6088.65);

// ---- Catalog replay: every case in the shipped record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(entry.category, 'Food');
assert.equal(entry.subcategory, 'Conversion');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.listed, true);
assert.ok(entry.method.length > 900, 'the method explains the composition values and limits');
assert.equal(entry.sources.length, 3, 'three USDA sources');
assert.deepEqual(entry.sources.map((source) => source.url), [
  'https://api.nal.usda.gov/fdc/v1/food/169640?api_key=DEMO_KEY',
  'https://api.nal.usda.gov/fdc/v1/food/169661?api_key=DEMO_KEY',
  'https://api.nal.usda.gov/fdc/v1/food/170277?api_key=DEMO_KEY'
], 'the three FoodData Central records');
assert.equal(entry.testCases.length, 10, 'all catalog cases shipped');
const kinds = (kind) => entry.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(kinds('golden'), 5);
assert.equal(kinds('boundary'), 2);
assert.equal(kinds('validation'), 3);
for (const testCase of entry.testCases) {
  if (testCase.expected.expectedError) {
    assert.equal(failure(testCase.input), testCase.expected.expectedError, testCase.name);
    continue;
  }
  const result = run(testCase.input);
  for (const [key, value] of Object.entries(testCase.expected)) {
    assert.deepEqual(result[key], value, testCase.name + ' ' + key);
  }
}

// ---- Uniqueness: no other record claims this slug, name, alias or capability.
const keyOwners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!keyOwners.has(folded)) keyOwners.set(folded, new Set());
    keyOwners.get(folded).add(tool.slug);
  }
}
for (const key of [entry.slug, entry.name].concat(entry.aliases)) {
  assert.deepEqual(Array.from(keyOwners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'aliases are internally unique');
assert.equal(new Set(entry.tags).size, entry.tags.length, 'tags are internally unique');
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const haystack = [tool.slug, tool.name, tool.description, (tool.aliases || []).join(' ')].join(' ').toLowerCase();
  assert.ok(!/sweetener (converter|conversion|substitution)|honey (converter|substitution)/.test(haystack),
    'no duplicate sweetener-substitution capability: ' + tool.slug);
}

// ---- The page stays self-contained, offline, labelled and keyboard accessible.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'page must not use the network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'page must not load remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'page must not load remote styles');
assert.ok(!/https?:\/\/(?!www\.w3\.org\/)/.test(html), 'page must not link off-site');
assert.ok(html.includes('<form id="ss-form"'), 'form missing');
assert.ok(html.includes('id="ss-amount"') && html.includes('id="ss-unit"') && html.includes('id="ss-sweetener"'), 'inputs missing');
assert.ok(html.includes('id="ss-rows"') && html.includes('id="ss-notes"'), 'result blocks missing');
assert.ok(html.includes('aria-live="polite"'), 'results are announced');
assert.ok(html.includes('role="alert"'), 'errors are announced');
assert.ok(html.includes('inputmode="decimal"'), 'the amount field asks for a decimal keyboard');
assert.ok(!/<input[^>]+type="number"/.test(html), 'a text field keeps full control of validation');
assert.ok(html.indexOf('id="ss-out"') < html.indexOf('id="ss-rows"'), 'the output block wraps the table');
assert.ok(!/Math\.random|Date\.now|performance\.now/.test(core), 'the core is deterministic');
for (const key of ['honey', 'maple', 'agave']) {
  assert.ok(html.includes('value="' + key + '"'), 'sweetener option missing: ' + key);
}
for (const unit of ['cup', 'tbsp', 'tsp', 'g', 'oz']) {
  assert.ok(html.includes('value="' + unit + '"'), 'unit option missing: ' + unit);
}

console.log('sweetener substitution calculator: all checks passed');
