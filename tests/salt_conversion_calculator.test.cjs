/* Regression checks for the salt conversion core, its catalog cases and the
   page's offline, no-storage contract. The spoon weights below are the
   published level-teaspoon values from the UC ANR salt chart and the two
   kosher-salt labels, so the checks do not simply replay the page's own
   constants. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'salt-conversion-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* salt-conversion-core:start */');
const end = html.indexOf('/* salt-conversion-core:end */');
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + '/* salt-conversion-core:end */'.length);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = SaltConversionCore;', sandbox);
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

// ---- The published spoon weights, in grams per level US teaspoon.
assert.equal(C.SALTS.table.gramsPerTsp, 6.0, 'table salt 6.0 g/tsp');
assert.equal(C.SALTS.canning.gramsPerTsp, 6.0, 'canning salt 6.0 g/tsp');
assert.equal(C.SALTS.morton.gramsPerTsp, 4.8, 'Morton kosher 4.8 g/tsp');
assert.equal(C.SALTS.diamond.gramsPerTsp, 2.8, 'Diamond Crystal kosher 2.8 g/tsp');
assert.deepEqual(plain(C.ORDER), ['table', 'canning', 'morton', 'diamond']);
assert.equal(C.UNITS.tsp.teaspoons, 1);
assert.equal(C.UNITS.tbsp.teaspoons, 3);
assert.equal(C.UNITS.cup.teaspoons, 48);
assert.equal(C.UNITS.oz.grams, 28.349523125);

// ---- Worked conversions from the published chart and labels.
// 1 tsp table salt = 6 g; Morton's chart swaps it for 1 1/4 tsp of its
// coarse kosher salt, and 6 / 2.8 = 2.14 tsp of Diamond Crystal.
const tspTable = run({ amount: '1', unit: 'tsp', salt: 'table' });
assert.equal(tspTable.grams, 6);
assert.deepEqual(tspTable.teaspoons, { table: 1, canning: 1, morton: 1.25, diamond: 2.14 });
assert.equal(tspTable.tablespoons.morton, 0.42);

// 1 tbsp table salt = 18 g; that is 3.75 tsp Morton and 6.43 tsp Diamond.
const tbspTable = run({ amount: '1', unit: 'tbsp', salt: 'table' });
assert.equal(tbspTable.grams, 18);
assert.equal(tbspTable.teaspoons.morton, 3.75);
assert.equal(tbspTable.teaspoons.diamond, 6.43);

// 1 cup = 48 tsp: table salt 288 g, 60 tsp Morton (1.25 cups).
const cupTable = run({ amount: '1', unit: 'cup', salt: 'table' });
assert.equal(cupTable.grams, 288);
assert.equal(cupTable.teaspoons.morton, 60);
assert.equal(cupTable.teaspoons.diamond, 102.86);

// The reverse direction: 1 tsp Diamond Crystal = 2.8 g, only 0.47 tsp table.
const tspDiamond = run({ amount: '1', unit: 'tsp', salt: 'diamond' });
assert.equal(tspDiamond.grams, 2.8);
assert.equal(tspDiamond.teaspoons.table, 0.47);
assert.equal(tspDiamond.teaspoons.morton, 0.58);

// Weight input skips the source spoon weight: 1 oz table salt is 28.35 g.
const ozTable = run({ amount: '1', unit: 'oz', salt: 'table' });
assert.equal(ozTable.grams, 28.35);
assert.equal(ozTable.teaspoons.table, 4.72);

// ---- The same weight of salt seasons the same, whatever the crystal size.
const gramsFrom = (amount, unit, salt) => C.gramsOf(Number(amount), unit, salt);
assert.equal(gramsFrom('1', 'tsp', 'table'), gramsFrom('1.25', 'tsp', 'morton'));
assert.ok(Math.abs(gramsFrom('1', 'tsp', 'table') - gramsFrom(String(6 / 2.8), 'tsp', 'diamond')) < 1e-12);

// ---- Every unit and salt round-trips through grams without drift.
for (const salt of C.ORDER) {
  for (const unit of ['tsp', 'tbsp', 'cup', 'g', 'oz']) {
    for (const amount of [0.5, 1, 3.25, 12]) {
      const grams = C.gramsOf(amount, unit, salt);
      const back = C.teaspoonsFor(grams, salt);
      const expected = unit === 'g' || unit === 'oz'
        ? grams / C.SALTS[salt].gramsPerTsp
        : amount * C.UNITS[unit].teaspoons;
      assert.ok(Math.abs(back - expected) < 1e-9, 'round trip ' + salt + ' ' + unit + ' ' + amount);
    }
  }
}

// A tablespoon is always exactly three teaspoons and a cup exactly 48.
for (const salt of C.ORDER) {
  const tbsp = run({ amount: '1', unit: 'tbsp', salt });
  const tsp = run({ amount: '3', unit: 'tsp', salt });
  assert.equal(tbsp.grams, tsp.grams, 'tbsp and 3 tsp agree for ' + salt);
  const cup = run({ amount: '1', unit: 'cup', salt });
  assert.equal(cup.teaspoons[salt], 48, 'one cup is 48 teaspoons of ' + salt);
}

// ---- Refusals, pinned by the page's own wording.
const refusals = [
  [{ amount: '', unit: 'tsp', salt: 'table' }, 'Enter an amount of salt.'],
  [{ amount: 'abc', unit: 'tsp', salt: 'table' }, 'The amount must be a number, such as 1 or 0.5.'],
  [{ amount: '1,5', unit: 'tsp', salt: 'table' }, 'The amount must be a number, such as 1 or 0.5.'],
  [{ amount: '0', unit: 'tsp', salt: 'table' }, 'The amount must be greater than 0.'],
  [{ amount: '-1', unit: 'tsp', salt: 'table' }, 'The amount must be greater than 0.'],
  [{ amount: '10001', unit: 'tsp', salt: 'table' }, 'The amount must be at most 10,000.'],
  [{ amount: '1', unit: 'pint', salt: 'table' }, 'Choose a unit from the list.'],
  [{ amount: '1', unit: 'tsp', salt: 'sea' }, 'Choose a salt from the list.']
];
for (const [input, message] of refusals) {
  assert.equal(failure(input), message, JSON.stringify(input));
}

// ---- Catalog replay: every case in the shipped record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(entry.category, 'Food');
assert.equal(entry.subcategory, 'Conversion');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.listed, true);
assert.ok(entry.method.length > 900, 'the method explains the weights and limits');
assert.equal(entry.sources.length, 2, 'two sources');
assert.deepEqual(entry.sources.map((source) => source.url), [
  'https://ucanr.edu/sites/default/files/2023-11/390575.pdf',
  'https://www.mortonsalt.com/salt-conversion-chart/'
], 'the weight chart and the salt-conversion chart');
assert.equal(entry.testCases.length, 17, 'all catalog cases shipped');
const kinds = (kind) => entry.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(kinds('golden'), 6);
assert.equal(kinds('boundary'), 3);
assert.equal(kinds('validation'), 8);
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
  assert.ok(!/salt (conversion|converter|substitution|type converter)/.test(haystack),
    'no duplicate salt-conversion capability: ' + tool.slug);
}

// ---- The page stays self-contained, offline, labelled and keyboard accessible.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'page must not use the network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'page must not load remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'page must not load remote styles');
assert.ok(!/https?:\/\/(?!www\.w3\.org\/)/.test(html), 'page must not link off-site');
assert.ok(html.includes('<form id="sc-form"'), 'form missing');
assert.ok(html.includes('id="sc-amount"') && html.includes('id="sc-unit"') && html.includes('id="sc-salt"'), 'inputs missing');
assert.ok(html.includes('id="sc-rows"') && html.includes('id="sc-notes"'), 'result blocks missing');
assert.ok(html.includes('aria-live="polite"'), 'results are announced');
assert.ok(html.includes('role="alert"'), 'errors are announced');
assert.ok(html.includes('inputmode="decimal"'), 'the amount field asks for a decimal keyboard');
assert.ok(!/<input[^>]+type="number"/.test(html), 'a text field keeps full control of validation');
assert.ok(html.indexOf('id="sc-out"') < html.indexOf('id="sc-rows"'), 'the output block wraps the table');
assert.ok(!/Math\.random|Date\.now|performance\.now/.test(core), 'the core is deterministic');
for (const salt of ['table', 'canning', 'morton', 'diamond']) {
  assert.ok(html.includes('value="' + salt + '"'), 'salt option missing: ' + salt);
}
for (const unit of ['tsp', 'tbsp', 'cup', 'g', 'oz']) {
  assert.ok(html.includes('value="' + unit + '"'), 'unit option missing: ' + unit);
}

console.log('salt conversion calculator: all checks passed');
