/* Regression checks for the Two-Stroke Premix Calculator.
 *
 * The expected volumes come from a separate Decimal implementation of the
 * premix ratio (oil = fuel / N, mix = fuel + oil, 1 US gal = 3.785411784 L,
 * 1 US fl oz = 29.5735295625 mL), not from the page's own helpers.
 */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'two-stroke-premix-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* tpm-core:start */';
const endMarker = '/* tpm-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = TPMCore;', sandbox);
const C = sandbox.module.exports;

const close = (actual, expected, label, tolerance) => {
  assert.ok(typeof actual === 'number' && Number.isFinite(actual), `${label}: not a finite number (${actual})`);
  assert.ok(Math.abs(actual - expected) <= (tolerance === undefined ? 1e-4 : tolerance),
    `${label}: ${actual} is not ${expected}`);
};
const run = (input) => C.build(input);

// ---- Catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Two-Stroke Premix Calculator');
assert.equal(record.category, 'Home & Garden');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.tags.includes('two-stroke') && record.tags.includes('premix'), 'tags name the capability');
assert.ok(record.aliases.length >= 6, 'aliases cover the search spellings');
assert.ok(record.aliases.some((alias) => alias.includes('50:1')), 'the common 50:1 spelling is an alias');
assert.ok(record.method.length > 1000, 'method records the arithmetic and the limits');
assert.ok(record.method.includes('29.5735295625'), 'method states the ounce conversion');
assert.ok(typeof record.guidance === 'string' && record.guidance.length > 60, 'guidance states the limits');
assert.equal(record.sources.length, 2, 'two sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 80, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url.includes('stihl.com')), 'a manufacturer manual is cited');
assert.ok(record.sources.some((source) => source.url.includes('husqvarna.com')), 'a second manufacturer is cited');

assert.equal(catalog.tools.length, 2793, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2532, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Home & Garden').length, 69, 'Home & Garden count');

// ---- Every catalog case replays through the same core the page uses.
const compare = (actual, expected, label) => {
  if (expected && typeof expected === 'object' && !Array.isArray(expected)) {
    assert.ok(actual && typeof actual === 'object', `${label}: expected an object`);
    for (const key of Object.keys(expected)) compare(actual[key], expected[key], `${label}.${key}`);
    return;
  }
  if (typeof expected === 'number') {
    assert.ok(Math.abs(actual - expected) <= Math.max(1e-4, Math.abs(expected) * 1e-9),
      `${label}: ${actual} is not ${expected}`);
    return;
  }
  assert.equal(actual, expected, label);
};
for (const item of record.testCases) {
  if (item.expectedError) {
    assert.throws(() => run(item.input), (error) => error.message === item.expectedError,
      `[${item.name}] expected the error "${item.expectedError}"`);
  } else {
    compare(run(item.input), item.expected, `[${item.name}]`);
  }
}

// ---- Decimal oracle values, computed independently.
const five = run({ amount: '5', unit: 'L', ratio: '50' });
close(five.fuelMl, 5000, '5 L of fuel');
close(five.oilMl, 100, '5 L at 50:1 needs 100 mL');
close(five.totalMl, 5100, 'the finished mix is 5.1 L');
close(five.oilPercent, 1.9608, 'oil is 1/51 of the mix');
assert.equal(five.oilText, '100 mL');
assert.equal(five.fuelText, '5 L');
assert.equal(five.totalText, '5.1 L');
assert.equal(five.primaryValue, '100', 'the headline is the oil');
assert.equal(five.primaryUnit, 'mL');
assert.equal(five.primaryAlt, '3.38 US fl oz');

const sixteen = run({ amount: '1', unit: 'L', ratio: '16' });
close(sixteen.oilMl, 62.5, '1 L at 16:1');
close(sixteen.totalMl, 1062.5, '16:1 mix total');
close(sixteen.oilPercent, 5.8824, 'oil is 1/17 of a 16:1 mix');

const comma = run({ amount: '2,5', unit: 'L', ratio: '32' });
close(comma.fuelMl, 2500, 'a decimal comma reads as 2.5 L');
close(comma.oilMl, 78.125, '2.5 L at 32:1');
assert.equal(comma.oilText, '78.1 mL', 'millilitres round to one decimal');

const gallon = run({ amount: '2', unit: 'gal', ratio: '50' });
close(gallon.fuelMl, 7570.8236, '2 US gal in millilitres');
close(gallon.oilMl, 151.4165, '2 US gal at 50:1');
assert.equal(gallon.fuelText, '2 US gal', 'fuel stays in the unit family entered');
assert.equal(gallon.oilText, '5.12 US fl oz', 'oil is reported in fluid ounces for US units');
assert.equal(gallon.primaryValue, '5.12');
assert.equal(gallon.primaryUnit, 'US fl oz');

const reverse = run({ direction: 'oil-to-fuel', amount: '100', unit: 'mL', ratio: '50' });
close(reverse.fuelMl, 5000, '100 mL of oil at 50:1 makes 5 L of mix fuel');
close(reverse.oilMl, 100, 'the oil volume is unchanged');
assert.equal(reverse.primaryValue, '5');
assert.equal(reverse.primaryUnit, 'L');

const ounce = run({ direction: 'oil-to-fuel', amount: '5', unit: 'floz', ratio: '100' });
close(ounce.oilMl, 147.8676, '5 US fl oz of oil');
close(ounce.fuelMl, 14786.7648, '5 fl oz of oil at 100:1');
assert.equal(ounce.oilText, '5 US fl oz');

const custom = run({ amount: '4', unit: 'L', ratio: 'custom', ratioCustom: '37.5' });
close(custom.ratio, 37.5, 'the custom ratio is used');
assert.equal(custom.ratioText, '37.5:1');
close(custom.oilMl, 106.6667, '4 L at 37.5:1');
assert.equal(custom.oilText, '106.7 mL');

close(run({ amount: '20', unit: 'L', ratio: '100' }).oilMl, 200, '20 L at 100:1 is 200 mL');
close(run({ amount: '50', unit: 'mL', ratio: '8' }).oilMl, 6.25, 'the fuel floor is accepted');
const ceiling = run({ amount: '200', unit: 'L', ratio: '200' });
close(ceiling.oilMl, 1000, '200 L at 200:1 is 1 L');
assert.equal(ceiling.oilText, '1 L', 'a litre of oil is shown in litres');
close(run({ direction: 'oil-to-fuel', amount: '500', unit: 'mL', ratio: '200' }).fuelMl, 100000, 'the oil ceiling is accepted');

// ---- Table and warnings.
const metricTable = run({ amount: '5', unit: 'L', ratio: '50' });
assert.equal(metricTable.table.length, 6, 'six metric batch sizes');
assert.equal(metricTable.table[0].fuelText, '1 L');
close(metricTable.table[0].oilMl, 20, '1 L at 50:1 is 20 mL');
assert.equal(metricTable.table[5].fuelText, '20 L');
close(metricTable.table[5].oilMl, 400, '20 L at 50:1 is 400 mL');
const imperialTable = run({ amount: '1', unit: 'gal', ratio: '50' });
assert.equal(imperialTable.table.length, 4, 'four US batch sizes');
assert.equal(imperialTable.table[1].fuelText, '1 US gal');
assert.equal(imperialTable.table[1].oilText, '2.56 US fl oz', '1 gal at 50:1 is 2.56 fl oz');
const smallOil = run({ amount: '0.25', unit: 'L', ratio: '40' });
assert.ok(smallOil.warnings.some((line) => line.includes('under 10 mL')), 'a tiny oil dose is flagged');
const oddRatio = run({ amount: '5', unit: 'L', ratio: '12' });
assert.ok(oddRatio.warnings.some((line) => line.includes('16:1 and 100:1')), 'an uncommon ratio is flagged');
const bigBatch = run({ amount: '25', unit: 'L', ratio: '50' });
assert.ok(bigBatch.warnings.some((line) => line.includes('over 20 L')), 'a large batch is flagged');
assert.equal(run({ amount: '5', unit: 'L', ratio: '50' }).warnings.length, 0, 'a plain 5 L at 50:1 warns about nothing');

// ---- Refusals beyond the catalog cases.
assert.throws(() => run({ amount: '5', unit: 'L', ratio: 'custom', ratioCustom: '250' }), /from 8:1 to 200:1/);
assert.throws(() => run({ amount: '5', unit: 'L', ratio: 'custom', ratioCustom: 'abc' }), /Custom ratio must be a number/);
assert.throws(() => run({ direction: 'oil-to-fuel', amount: '0.5', unit: 'mL', ratio: '50' }), /Oil must be a volume/);
assert.throws(() => run({ amount: '', unit: '', ratio: '50' }), /Choose litres/);
assert.throws(() => run({ amount: '-5', unit: 'L', ratio: '50' }), /Fuel must be a volume/);
assert.throws(() => run({ amount: '5', unit: 'L', ratio: '7' }), /Choose a mix ratio/);

// Numbers passed straight to the core are accepted without the string patterns.
assert.equal(run({ amount: 5, unit: 'L', ratio: '50' }).oilMl, 100);
assert.equal(run({ amount: 2, unit: 'gal', ratio: 50 }).oilText, '5.12 US fl oz');

// ---- Page contract.
for (const id of ['tpm-form', 'in-direction', 'in-ratio', 'in-ratio-custom', 'field-ratio-custom',
  'in-amount', 'in-unit', 'amount-label', 'calculate', 'example', 'reset', 'status', 'error',
  'out-oil', 'out-oil-unit', 'out-oil-alt', 'out-fuel', 'out-fuel-note', 'out-oil-row', 'out-oil-note',
  'out-total', 'out-total-note', 'out-share', 'out-share-note', 'out-table', 'out-table-caption',
  'out-table-body', 'warnings', 'explanation', 'limits']) {
  assert.ok(html.includes(`id="${id}"`), `page has #${id}`);
}
assert.ok(!/<link[^>]+href="(?!\/assets\/)/.test(html), 'stylesheets load only from /assets');
assert.ok(!/<script[^>]+src="(?!\/assets\/)/.test(html), 'scripts load only from /assets');
assert.ok(html.includes('aria-live="polite"'), 'the result region announces changes');
assert.ok(html.includes('novalidate'), 'the page validates in its own code');
assert.ok(!/https?:\/\//.test(html.replace(/<!--[\s\S]*?-->/g, '')), 'the page makes no outbound reference');

console.log(`${slug}: ${record.testCases.length} catalog cases, the premix ratio and the page contract verified`);
