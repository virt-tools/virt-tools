/* Regression checks for the dried legume yield core, its catalog cases and the
   page's offline, no-storage contract. The yield ratios below are the water
   gained in cooking, derived from USDA FoodData Central water contents of the
   raw and boiled entries, so the checks do not simply replay one constant: the
   worked cases are recomputed from dry grams, cup density and ratio here. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'legume-cooking-yield';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* legume-yield-core:start */');
const end = html.indexOf('/* legume-yield-core:end */');
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + '/* legume-yield-core:end */'.length);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = LegumeYieldCore;', sandbox);
const C = sandbox.module.exports;

const run = (input) => JSON.parse(JSON.stringify(C.calculate(input)));
const failure = (input) => {
  try {
    C.calculate(input);
  } catch (error) {
    return error.message;
  }
  return null;
};

// ---- The published table: eight legumes, cooked-to-dry ratios from water content.
assert.deepEqual(JSON.parse(JSON.stringify(C.ORDER)), ['black', 'kidney', 'pinto', 'navy', 'chickpea', 'black-eyed', 'lentil', 'soy']);
assert.equal(C.ORDER.length, Object.keys(C.TYPES).length, 'every legume is listed once');
assert.equal(C.TYPES.black.factor, 2.60);
assert.equal(C.TYPES.kidney.factor, 2.67);
assert.equal(C.TYPES.pinto.factor, 2.39);
assert.equal(C.TYPES.navy.factor, 2.43);
assert.equal(C.TYPES.chickpea.factor, 2.32);
assert.equal(C.TYPES['black-eyed'].factor, 2.94);
assert.equal(C.TYPES.lentil.factor, 3.02);
assert.equal(C.TYPES.soy.factor, 2.44);
for (const key of C.ORDER) {
  const t = C.TYPES[key];
  assert.ok(t.factor > 2.2 && t.factor < 3.2, 'ratio is a water-gain figure: ' + key);
  assert.ok(t.gramsPerCup >= 170 && t.gramsPerCup <= 210, 'dry cup weight is plausible: ' + key);
  assert.ok(t.cookedCup >= 160 && t.cookedCup <= 200, 'cooked cup weight is plausible: ' + key);
  assert.ok(t.waterPerCup >= 2.5 && t.waterPerCup <= 4, 'cooking water per cup: ' + key);
  assert.equal(typeof t.soak, 'string');
  assert.equal(typeof t.simmer, 'string');
}
assert.equal(C.CAN_GRAMS, 255);
assert.equal(C.MAX_GRAMS, 20000);
assert.equal(C.MAX_CUPS, 100);
assert.ok(Math.abs(C.ML_PER_CUP - 236.5882365) < 1e-9);

// ---- Worked cases, recomputed from density and ratio rather than read back.
// 1 cup black beans is 190 g dry; 190 x 2.60 = 494 g cooked.
const cupBlack = run({ mode: 'dry', type: 'black', amount: '1', unit: 'cups' });
assert.equal(cupBlack.dryGrams, 190);
assert.equal(cupBlack.cookedGrams, 494);
assert.equal(cupBlack.waterCups, 3);
assert.equal(cupBlack.waterMl, 710);
assert.equal(cupBlack.servings, 5.7); // 494 / (172 / 2)
assert.equal(cupBlack.cans, 1.94); // 494 / 255

// 500 g dry black beans: 500 x 2.60 = 1,300 g; water 500/190 x 3 cups.
const gramsBlack = run({ mode: 'dry', type: 'black', amount: '500', unit: 'g' });
assert.equal(gramsBlack.cookedGrams, 1300);
assert.equal(gramsBlack.dryCups, 2.63);
assert.equal(gramsBlack.waterCups, 7.89);
assert.equal(gramsBlack.waterMl, 1868);

// 2 cups chickpeas: 400 g dry, 400 x 2.32 = 928 g; 4 cups water per dry cup.
const cupsChickpea = run({ mode: 'dry', type: 'chickpea', amount: '2', unit: 'cups' });
assert.equal(cupsChickpea.dryGrams, 400);
assert.equal(cupsChickpea.cookedGrams, 928);
assert.equal(cupsChickpea.waterCups, 8);
assert.equal(cupsChickpea.servings, 11.3); // 928 / (164 / 2)
assert.equal(cupsChickpea.cans, 3.64);

// 1 lb kidney beans: 453.59237 x 2.67 = 1,211.09 g.
const poundKidney = run({ mode: 'dry', type: 'kidney', amount: '1', unit: 'lb' });
assert.equal(poundKidney.dryGrams, 453.6);
assert.equal(poundKidney.cookedGrams, 1211.1);
assert.ok(Math.abs(poundKidney.cookedGrams - 453.59237 * 2.67) < 0.06);

// The inverse direction: 1,000 g cooked chickpeas is 1,000 / 2.32 = 431 g dry.
const inverse = run({ mode: 'cooked', type: 'chickpea', amount: '1000', unit: 'g' });
assert.equal(inverse.dryGrams, 431);
assert.equal(inverse.cookedGrams, 1000);
assert.ok(Math.abs(inverse.dryGrams - 1000 / 2.32) < 0.06);

// ---- Every legume round-trips dry -> cooked -> dry without drift beyond rounding.
for (const key of C.ORDER) {
  const forward = C.calculate({ mode: 'dry', type: key, amount: '1', unit: 'cups' });
  const back = C.calculate({ mode: 'cooked', type: key, amount: String(forward.cookedGrams), unit: 'g' });
  assert.ok(Math.abs(back.dryGrams - forward.dryGrams) < 0.2, 'round trip: ' + key);
  assert.ok(forward.waterCups > 0 && forward.servings > 0 && forward.cans > 0, 'all outputs positive: ' + key);
}

// Doubling the dry amount doubles every linear output.
for (const key of C.ORDER) {
  const one = C.calculate({ mode: 'dry', type: key, amount: '1', unit: 'cups' });
  const two = C.calculate({ mode: 'dry', type: key, amount: '2', unit: 'cups' });
  for (const field of ['dryGrams', 'cookedGrams', 'waterCups', 'servings', 'cans']) {
    assert.ok(Math.abs(two[field] - 2 * one[field]) < 0.15, 'linear ' + field + ' for ' + key);
  }
}

// A cooked weight is always lighter than the dry weight it needs, and water follows dry volume.
for (const key of C.ORDER) {
  const r = C.calculate({ mode: 'dry', type: key, amount: '500', unit: 'g' });
  assert.ok(r.cookedGrams > r.dryGrams, 'cooking adds water weight: ' + key);
  assert.ok(Math.abs(r.waterCups - (r.dryCups * C.TYPES[key].waterPerCup)) < 0.02, 'water follows volume: ' + key);
}

// ---- Refusals, pinned by the page's own wording.
const refusals = [
  [{ mode: 'dry', type: 'black', amount: '', unit: 'cups' }, 'Enter an amount of legumes.'],
  [{ mode: 'dry', type: 'black', amount: 'abc', unit: 'g' }, 'The amount must be a number, such as 500 or 1.5.'],
  [{ mode: 'dry', type: 'black', amount: '1,5', unit: 'cups' }, 'The amount must be a number, such as 500 or 1.5.'],
  [{ mode: 'dry', type: 'black', amount: '0', unit: 'g' }, 'The amount must be greater than 0.'],
  [{ mode: 'dry', type: 'black', amount: '-5', unit: 'g' }, 'The amount must be a number, such as 500 or 1.5.'],
  [{ mode: 'dry', type: 'black', amount: '20001', unit: 'g' }, 'The amount must be at most 20,000 grams (about 44 lb) or 100 cups.'],
  [{ mode: 'dry', type: 'black', amount: '101', unit: 'cups' }, 'The amount must be at most 20,000 grams (about 44 lb) or 100 cups.'],
  [{ mode: 'cooked', type: 'lentil', amount: '2', unit: 'cups' }, 'Cups measure dry volume. Choose grams, ounces or pounds for a cooked weight.'],
  [{ mode: 'dry', type: 'fava', amount: '1', unit: 'cups' }, 'Choose a legume from the list.'],
  [{ mode: 'dry', type: 'black', amount: '1', unit: 'pint' }, 'Choose a unit from the list.'],
  [{ mode: 'soaked', type: 'black', amount: '1', unit: 'cups' }, 'Choose whether the amount is dry legumes or a cooked weight.']
];
for (const [input, message] of refusals) {
  assert.equal(failure(input), message, JSON.stringify(input));
}

// ---- Catalog replay: every case in the shipped record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(entry.category, 'Food');
assert.equal(entry.subcategory, 'Estimation & calculation');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.listed, true);
assert.ok(entry.method.length > 900, 'the method explains the ratios, water and limits');
assert.equal(entry.sources.length, 2, 'two sources');
assert.deepEqual(entry.sources.map((source) => source.url), [
  'https://fdc.nal.usda.gov/',
  'https://dpi.wi.gov/sites/default/files/imce/school-nutrition/pdf/f2s-cooking-dried-beans-nutshell.pdf'
], 'the water-content data and the USDA WIC yield handout');
assert.equal(entry.testCases.length, 20, 'all catalog cases shipped');
const kinds = (kind) => entry.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(kinds('golden'), 8);
assert.equal(kinds('boundary'), 3);
assert.equal(kinds('validation'), 9);
for (const testCase of entry.testCases) {
  if (testCase.expectedError) {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const result = run(testCase.input);
  for (const [key, value] of Object.entries(testCase.expected)) {
    assert.deepEqual(result[key], value, testCase.name + ' ' + key);
  }
}

// ---- Catalog totals and uniqueness: no other record claims this slug, name or alias.
const pageDirs = fs.readdirSync(path.join(root, 'frontend/tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
assert.equal(catalog.tools.length, 2822, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2561, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Food').length, 70, 'Food count');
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
  assert.ok(!/\b(dry|dried) (bean|legume) (yield|converter|calculator)\b/.test(haystack),
    'no duplicate dry-to-cooked yield capability: ' + tool.slug);
}

// ---- The page stays self-contained, offline, labelled and keyboard accessible.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'page must not use the network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'page must not load remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'page must not load remote styles');
assert.ok(!/https?:\/\//.test(html.slice(html.indexOf('<body>'))), 'page must not link off-site');
assert.ok(html.includes('<form id="legume-form"'), 'form missing');
assert.ok(html.includes('id="mode"') && html.includes('id="type"') && html.includes('id="amount"') && html.includes('id="unit"'), 'inputs missing');
assert.ok(html.includes('id="out"') && html.includes('id="row-water"') && html.includes('id="row-cans"'), 'result blocks missing');
assert.ok(html.includes('aria-live="polite"'), 'results are announced');
assert.ok(html.includes('role="alert"'), 'errors are announced');
assert.ok(html.includes('inputmode="decimal"'), 'the amount field asks for a decimal keyboard');
assert.ok(!/<input[^>]+type="number"/.test(html), 'a text field keeps full control of validation');
assert.ok(html.indexOf('id="out"') < html.indexOf('id="row-dry"'), 'the output block wraps the rows');
assert.ok(!/Math\.random|Date\.now|performance\.now/.test(core), 'the core is deterministic');
for (const key of C.ORDER) {
  assert.ok(html.includes('value="' + key + '"'), 'legume option missing: ' + key);
}
for (const unit of ['cups', 'g', 'oz', 'lb']) {
  assert.ok(html.includes('value="' + unit + '"'), 'unit option missing: ' + unit);
}

console.log('legume cooking yield calculator: all checks passed');
