/* Heating fuel cost comparator: the EIA heat contents, the delivered cost per
   million Btu, break-even prices, input validation, the catalog cases and the
   page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'heating-fuel-cost-comparator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* heating-cost-core:start */';
const endMarker = '/* heating-cost-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = HeatingCostCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (fuelA, priceA, efficiencyA, fuelB, priceB, efficiencyB) => plain(C.compare({
  fuelA, priceA, efficiencyA, fuelB, priceB, efficiencyB,
}));
const failure = (fuelA, priceA, efficiencyA, fuelB, priceB, efficiencyB) => {
  try { run(fuelA, priceA, efficiencyA, fuelB, priceB, efficiencyB); } catch (error) { return error.message; }
  return null;
};
const near = (actual, expected, tolerance, where) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, where + ': ' + actual + ' vs ' + expected);

// ---- The five fuels and the EIA heat content behind each one.
assert.deepEqual(plain(C.FUELS.map((fuel) => fuel.id)),
  ['natural-gas', 'propane', 'heating-oil', 'electricity', 'firewood']);
assert.deepEqual(plain(C.FUELS.map((fuel) => fuel.unit)), ['therm', 'gallon', 'gallon', 'kWh', 'cord']);
assert.deepEqual(plain(C.FUELS.map((fuel) => fuel.btuPerUnit)),
  [100000, 91452, 138500, 3412, 20000000]);
assert.deepEqual(plain(C.FUELS.map((fuel) => fuel.defaultEfficiency)), [95, 90, 85, 100, 65]);
assert.deepEqual(plain(C.FUELS.map((fuel) => fuel.defaultPrice)), ['1.20', '2.80', '4.20', '0.16', '350.00']);
assert.equal(C.MAX_EFFICIENCY, 500);
assert.equal(C.MAX_PRICE, 1000000);
assert.equal(C.TIE_BAND, 0.005);

// ---- Delivered cost: price / Btu per unit x 1,000,000 / efficiency.
near(C.costPerMmbtu('natural-gas', 1.20, 95), 12.6315789473684, 1e-9, 'gas at $1.20 a therm, 95%');
near(C.costPerMmbtu('propane', 2.80, 90), 34.01912, 1e-4, 'propane at $2.80 a gallon, 90%');
near(C.costPerMmbtu('heating-oil', 4.20, 85), 35.67636, 1e-4, 'oil at $4.20 a gallon, 85%');
near(C.costPerMmbtu('electricity', 0.16, 100), 46.8933, 1e-3, 'resistance electricity at $0.16 a kWh');
near(C.costPerMmbtu('electricity', 0.16, 300), 15.6311, 1e-3, 'the same electricity at COP 3.0');
near(C.costPerMmbtu('firewood', 350, 65), 26.9231, 1e-3, 'firewood at $350 a cord, 65%');
near(C.costPerMmbtu('natural-gas', 1.00, 100), 10, 1e-9, 'a dollar a therm is $10 a million Btu');

// ---- Published anchors: the EIA prints its own dollars-per-million-Btu example
//      (gas at $13.66 per thousand cubic feet is $1.3186 a therm, and heating
//      oil at $4.11 a gallon), so the page has to reproduce that conversion.
near(C.costPerMmbtu('natural-gas', 1.3186, 100), 13.186, 1e-9, 'EIA gas example');
near(C.costPerMmbtu('heating-oil', 4.11, 100), 29.6751, 1e-4, 'EIA oil example');
assert.equal(C.priceText(C.costPerMmbtu('natural-gas', 1.3186, 100)), '$13.19');
assert.equal(C.priceText(C.costPerMmbtu('heating-oil', 4.11, 100)), '$29.68');
assert.equal(C.priceText(12.6316), '$12.63');
assert.equal(C.priceText(1234.5), '$1,234.50');
assert.equal(C.priceText(0.05), '$0.05');
assert.equal(C.efficiencyText(95), '95%');
assert.equal(C.efficiencyText(92.5), '92.5%');

// ---- The default comparison: gas at $1.20 a therm against propane at $2.80.
const base = run('natural-gas', '1.20', '95', 'propane', '2.80', '90');
assert.equal(base.cheaper, 'a');
assert.equal(base.a.costText, '$12.63');
assert.equal(base.b.costText, '$34.02');
assert.equal(base.differencePercent, 63);
assert.equal(base.headline, 'Natural gas is the cheaper heat');
assert.equal(base.subText, '$12.63 per million Btu delivered, 63% less than propane at these prices.');
assert.equal(base.breakEven.price, 1.04);
assert.equal(base.breakEven.priceText, '$1.04');
assert.equal(base.breakEven.text,
  'Propane would need to cost below $1.04 per gallon at 90% efficiency to match natural gas.');
assert.equal(base.a.detailText, '$1.20 per therm at 95%');

// ---- A heat pump beats propane even at a high electricity price.
const pump = run('electricity', '0.16', '300', 'propane', '2.80', '90');
assert.equal(pump.cheaper, 'a');
assert.equal(pump.a.costText, '$15.63');
near(pump.breakEven.price, 1.2865, 0.005, 'propane break-even against a COP 3 heat pump');

// ---- Equal entries tie and carry no break-even line.
const tie = run('propane', '2.80', '90', 'propane', '2.80', '90');
assert.equal(tie.cheaper, 'tie');
assert.equal(tie.differencePercent, 0);
assert.equal(tie.breakEven, null);
assert.ok(tie.headline.startsWith('Both fuels cost $'));

// ---- The catalogue cases replay against the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
assert.equal(catalog.tools.length, 2913, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2651, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Home Systems').length, 74, 'Home Systems count');

const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Heating Fuel Cost Comparator');
assert.equal(record.category, 'Home Systems');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'moderate');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.ok(record.description.includes('million Btu'), 'description names the output unit');
assert.ok(record.method.includes('100,000'), 'method states the gas heat content');
assert.ok(record.method.includes('91,452'), 'method states the propane heat content');
assert.ok(record.method.includes('138,500'), 'method states the heating oil heat content');
assert.ok(record.method.includes('3,412'), 'method states the electricity heat content');
assert.ok(record.method.includes('20,000,000'), 'method states the firewood heat content');
assert.ok(record.method.includes('browser'), 'method documents local execution');
assert.equal(record.sources.length, 2, 'two sources');
assert.ok(record.sources[0].url.startsWith('https://www.eia.gov/'), 'EIA source');
assert.ok(record.sources[1].url.startsWith('https://www.energy.gov/'), 'DOE source');
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(record.testCases.length, 19, 'catalog case count');
assert.equal(kinds('golden'), 8, 'eight golden cases');
assert.equal(kinds('error'), 11, 'eleven error cases');

const walk = (actual, expected, where) => {
  if (Array.isArray(expected)) {
    assert.ok(Array.isArray(actual) && actual.length === expected.length, where + ': array shape');
    expected.forEach((item, index) => walk(actual[index], item, where + '[' + index + ']'));
    return;
  }
  if (expected && typeof expected === 'object') {
    assert.ok(actual && typeof actual === 'object', where + ': not an object');
    for (const key of Object.keys(expected)) walk(actual[key], expected[key], where + '.' + key);
    return;
  }
  if (typeof expected === 'number' && typeof actual === 'number') {
    const decimals = (String(expected).split('.')[1] || '').length;
    const tolerance = 0.5 * Math.pow(10, -decimals) + 1e-9 * Math.max(1, Math.abs(expected));
    assert.ok(Math.abs(actual - expected) <= tolerance, where + ': ' + actual + ' vs ' + expected);
    return;
  }
  assert.equal(actual, expected, where);
};
for (const testCase of record.testCases) {
  const input = testCase.input;
  if (testCase.expectedError) {
    assert.equal(failure(input.fuelA, input.priceA, input.efficiencyA, input.fuelB, input.priceB, input.efficiencyB),
      testCase.expectedError, testCase.name);
    continue;
  }
  walk(run(input.fuelA, input.priceA, input.efficiencyA, input.fuelB, input.priceB, input.efficiencyB),
    testCase.expected, testCase.name);
}

// ---- The slug, name and aliases collide with no other record.
const owners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!owners.has(folded)) owners.set(folded, new Set());
    owners.get(folded).add(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases)) {
  assert.deepEqual(Array.from(owners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
for (const tag of ['heating-fuel-cost', 'cost-per-mmbtu', 'delivered-heat-cost']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}

// ---- Random comparisons: the cheaper side is the smaller cost, and the break-even
//      price really does level the two fuels.
let seed = 20261212;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
for (let index = 0; index < 200; index += 1) {
  const a = C.FUELS[Math.floor(random() * C.FUELS.length)];
  const b = C.FUELS[Math.floor(random() * C.FUELS.length)];
  const priceA = (0.05 + random() * 500).toFixed(2);
  const priceB = (0.05 + random() * 500).toFixed(2);
  const effA = (50 + Math.floor(random() * 250)).toString();
  const effB = (50 + Math.floor(random() * 250)).toString();
  const out = run(a.id, priceA, effA, b.id, priceB, effB);
  const ca = C.costPerMmbtu(a.id, Number(priceA), Number(effA));
  const cb = C.costPerMmbtu(b.id, Number(priceB), Number(effB));
  if (out.cheaper === 'tie') {
    assert.ok(Math.abs(ca - cb) < C.TIE_BAND, 'a tie is a tie');
    continue;
  }
  assert.equal(out.cheaper, ca < cb ? 'a' : 'b', 'cheaper side at ' + index);
  assert.ok(out.differencePercent >= 0 && out.differencePercent <= 100, 'gap in range at ' + index);
  const dearer = out.cheaper === 'a' ? b : a;
  const dearerEff = Number(out.cheaper === 'a' ? effB : effA);
  const level = Math.min(ca, cb) * (dearerEff / 100) * dearer.btuPerUnit / 1000000;
  near(out.breakEven.price, level, 0.005, 'break-even at ' + index);
}

// ---- Validation: refused rather than guessed.
assert.equal(failure('propane', '', '90', 'natural-gas', '1.20', '95'), 'Enter a price for propane.');
assert.equal(failure('propane', '2,80', '90', 'natural-gas', '1.20', '95'),
  'Enter the propane price as a plain number, with no units or separators.');
assert.equal(failure('propane', '2.80', '90', 'natural-gas', '1.20', '95'), null);
assert.equal(failure('propane', '-2', '90', 'natural-gas', '1.20', '95'),
  'Enter the propane price as a plain number, with no units or separators.');
assert.equal(failure('propane', '0', '90', 'natural-gas', '1.20', '95'), 'The propane price must be above zero.');
assert.equal(failure('propane', '2.80', '', 'natural-gas', '1.20', '95'), 'Enter an efficiency for propane.');
assert.equal(failure('propane', '2.80', '0', 'natural-gas', '1.20', '95'),
  'The propane efficiency must be between 1 and 500 percent.');
assert.equal(failure('propane', '2.80', '501', 'natural-gas', '1.20', '95'),
  'The propane efficiency must be between 1 and 500 percent.');
assert.equal(failure('propane', '2.80', 'ninety', 'natural-gas', '1.20', '95'),
  'Enter the propane efficiency as a plain number from 1 to 500.');
assert.equal(failure('natural-gas', '1.20', '95', 'firewood', '2000000', '65'),
  'Keep the firewood price under $1,000,000 per cord.');

// ---- Page contract: shared assets, labelled controls, nothing remote or stored.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 8, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
for (const id of ['fuel-a', 'price-a', 'eff-a', 'fuel-b', 'price-b', 'eff-b']) {
  assert.ok(new RegExp('<label for="' + id + '">').test(html), 'visible label for ' + id);
}
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/<fieldset class="fuel">/.test(html), 'each fuel is a labelled group');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:46px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/inputmode="decimal"/.test(html), 'a numeric keyboard is offered on touch');
assert.equal((html.match(/<option value="/g) || []).length, 10, 'five fuels on each side');
for (const fuel of C.FUELS) {
  assert.ok(html.includes('<option value="' + fuel.id + '"'), 'fuel option present: ' + fuel.id);
}
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('heating fuel comparator: EIA heat contents, 7 anchors, 200 random break-evens, 19 catalog cases and the page contract pass');
