/* Regression checks for the fuel energy content converter core. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'fuel-energy-content-converter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* fuel-energy-core:start */');
const end = html.indexOf('/* fuel-energy-core:end */');
assert.ok(start > -1 && end > start, 'fuel energy core markers missing');
const core = html.slice(start, end + '/* fuel-energy-core:end */'.length);

const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = FuelEnergyCore;', sandbox);
const C = sandbox.module.exports;

const near = (actual, expected, label, eps = 1e-9) => {
  const scale = Math.max(1, Math.abs(expected));
  assert.ok(Math.abs(actual - expected) <= eps * scale,
    `${label}: expected ${expected}, got ${actual}`);
};
// A published or displayed value keeps a fixed number of decimals; accept half
// of the last one plus float slack and nothing looser.
const closeTo = (actual, expected, label) => {
  const text = String(expected);
  const decimals = text.includes('.') ? text.split('.')[1].length : 0;
  const tolerance = 0.5 * Math.pow(10, -decimals) + Math.abs(expected) * 1e-9;
  assert.ok(Math.abs(actual - expected) <= tolerance,
    `${label}: expected ${expected}, got ${actual}`);
};
const run = (fuel, quantity) => C.calculate({ fuel, quantity: String(quantity) });
const refuses = (input, message) => {
  assert.throws(() => C.calculate(input), (error) => {
    assert.equal(error.message, message);
    return true;
  }, `expected the refusal "${message}"`);
};
const factor = (key) => {
  const found = C.FUELS.find((fuel) => fuel.key === key);
  assert.ok(found, `fuel ${key} missing`);
  return found;
};

// ---- The EIA factors, exactly as published.
const PUBLISHED = {
  'crude-oil': 5689000,
  gasoline: 120214,
  diesel: 137381,
  'heating-oil': 138500,
  propane: 91452,
  'natural-gas-cf': 1036,
  'natural-gas-therm': 100000,
  electricity: 3412,
  wood: 20000000
};
for (const [key, btu] of Object.entries(PUBLISHED)) {
  assert.equal(factor(key).btu, btu, `${key} heat content`);
}
assert.equal(C.FUELS.length, Object.keys(PUBLISHED).length, 'every fuel is listed once');
assert.equal(new Set(C.FUELS.map((fuel) => fuel.key)).size, C.FUELS.length, 'fuel keys unique');
assert.equal(C.BTU_PER_KWH, 3412, 'EIA Btu per kWh');
assert.equal(C.GJ_PER_KWH, 0.0036, '1 kWh is 3.6 MJ');

// ---- The EIA's own worked example: 67,000 cubic feet of natural gas = 69,412,000 Btu.
const worked = run('natural-gas-cf', 67000);
assert.equal(worked.btu, 69412000, 'EIA worked example');
closeTo(worked.mmbtu, 69.412, 'worked example MMBtu');
closeTo(worked.kwh, 20343.493552168816, 'worked example kWh');

// ---- A barrel of crude oil, a therm and a cord of wood are the definitional anchors.
const barrel = run('crude-oil', 1);
assert.equal(barrel.btu, 5689000);
closeTo(barrel.mmbtu, 5.689, 'a barrel in MMBtu');
closeTo(run('natural-gas-therm', 10).mmbtu, 1, 'ten therms');
closeTo(run('natural-gas-therm', 1).mmbtu, 0.1, 'one therm');
closeTo(run('wood', 1).mmbtu, 20, 'a cord of wood');

// A metered kilowatt hour is the unit's own energy: 3,412 Btu, one kWh, 3.6 MJ.
const electron = run('electricity', 1);
assert.equal(electron.btu, 3412);
assert.equal(electron.kwh, 1);
assert.equal(electron.gj, 0.0036);

// ---- Every output is derived from the same Btu figure.
const QUANTITIES = [0.001, 0.5, 1, 2.5, 17, 1000, 1000000000];
for (const key of Object.keys(PUBLISHED)) {
  for (const quantity of QUANTITIES) {
    const result = run(key, quantity);
    const label = `${key} x ${quantity}`;
    near(result.btu, quantity * PUBLISHED[key], `${label} Btu`);
    near(result.mmbtu * 1e6, result.btu, `${label} MMBtu`);
    near(result.kwh * C.BTU_PER_KWH, result.btu, `${label} kWh`);
    near(result.gj, result.kwh * C.GJ_PER_KWH, `${label} GJ`);
    assert.equal(result.fuel, key);
    assert.equal(result.unit, factor(key).unit);
  }
}

// Linear in the quantity: doubling doubles every energy figure.
for (const key of Object.keys(PUBLISHED)) {
  const one = run(key, 3);
  const two = run(key, 6);
  near(two.btu, 2 * one.btu, `${key} doubles Btu`);
  near(two.mmbtu, 2 * one.mmbtu, `${key} doubles MMBtu`);
  near(two.kwh, 2 * one.kwh, `${key} doubles kWh`);
  near(two.gj, 2 * one.gj, `${key} doubles GJ`);
}

// Two fuels can be compared through Btu: one therm is about 100 kWh / 3412.
closeTo(run('natural-gas-therm', 1).kwh, 100000 / 3412, 'a therm in kWh', 1e-9);

// The limits are exposed so the page and the tests agree on them.
assert.equal(C.LIMITS.min, 0.001);
assert.equal(C.LIMITS.max, 1000000000);
assert.equal(C.LIMITS.message, 'Enter a quantity from 0.001 to 1000000000.');

// ---- Refusals.
refuses({ quantity: '1' }, 'Choose a fuel.');
refuses({ fuel: '', quantity: '1' }, 'Choose a fuel.');
refuses({ fuel: 'coal', quantity: '1' }, 'Choose a fuel.');
refuses({ fuel: 'crude-oil' }, 'Enter the quantity.');
refuses({ fuel: 'crude-oil', quantity: '' }, 'Enter the quantity.');
refuses({ fuel: 'crude-oil', quantity: '   ' }, 'Enter the quantity.');
refuses({ fuel: 'crude-oil', quantity: 'one barrel' }, 'Enter the quantity as a number.');
refuses({ fuel: 'crude-oil', quantity: '1,000' }, 'Enter the quantity as a number.');
refuses({ fuel: 'crude-oil', quantity: '1e5' }, 'Enter the quantity as a number.');
refuses({ fuel: 'crude-oil', quantity: '-1' }, 'Enter the quantity as a number.');
refuses({ fuel: 'crude-oil', quantity: '0' }, 'Enter a quantity from 0.001 to 1000000000.');
refuses({ fuel: 'crude-oil', quantity: '0.0009' }, 'Enter a quantity from 0.001 to 1000000000.');
refuses({ fuel: 'crude-oil', quantity: '1000000001' }, 'Enter a quantity from 0.001 to 1000000000.');
refuses({}, 'Choose a fuel.');

// A leading plus is a legal sign; the value is read as written.
near(run('crude-oil', '+2').btu, 11378000, 'leading plus');

// ---- Catalog record, totals, and every case stored in the record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.length, 2848, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2587, 'public tools');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Fuel Energy Content Converter');
assert.equal(record.category, 'Oil, Gas & Marine Engineering');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.ok(Array.isArray(record.sources) && record.sources.length >= 2, 'sources present');
assert.ok(record.sources.some((entry) => (entry.url || '').includes('eia.gov/energyexplained/units-and-calculators/')),
  'the sample Btu factors are cited');
assert.ok(record.sources.some((entry) => (entry.title || '').includes('5,689,000')), 'the crude-oil factor is cited');
assert.ok(record.sources.every((entry) => /^https?:\/\//.test(entry.url || '')), 'sources have http URLs');
assert.ok(typeof record.method === 'string' && record.method.length > 500, 'method documented');
assert.ok(Array.isArray(record.aliases) && record.aliases.length >= 6, 'aliases present');
assert.ok(Array.isArray(record.tags) && record.tags.length >= 6, 'tags present');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases unique');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags unique');
assert.ok(record.description.length > 80, 'description present');
assert.equal(record.testCases.length, 19, 'catalog cases');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'validation').length, 7,
  'validation cases');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'slug unique');
const oilCount = catalog.tools.filter((tool) => tool.category === 'Oil, Gas & Marine Engineering').length;
assert.equal(oilCount, 70, 'Oil, Gas & Marine Engineering count');
for (const other of catalog.tools) {
  if (other.slug === slug) continue;
  const labels = [other.name].concat(other.aliases || []).map((label) => label.toLowerCase());
  assert.ok(!labels.includes(record.name.toLowerCase()), `name collides with ${other.slug}`);
  for (const alias of record.aliases) {
    assert.ok(!labels.includes(alias.toLowerCase()), `alias ${alias} collides with ${other.slug}`);
  }
}

for (const testCase of record.testCases) {
  const label = testCase.name;
  if (testCase.expectedError) {
    assert.throws(() => C.calculate(testCase.input), (error) => {
      assert.equal(error.message, testCase.expectedError, `${label}: wrong refusal`);
      return true;
    }, `${label}: expected a refusal`);
    continue;
  }
  const result = C.calculate(testCase.input);
  for (const [field, value] of Object.entries(testCase.expected)) {
    assert.ok(typeof result[field] === 'number', `${label}: ${field} should be a number`);
    closeTo(result[field], value, `${label}: ${field}`);
  }
}

// ---- Page contract: local-only, keyboard-submittable, one form.
assert.ok(html.includes('id="fuel-form"'), 'form present');
assert.ok(html.includes('id="in-fuel"') && html.includes('id="in-qty"'), 'inputs present');
assert.ok(html.includes('id="ref-body"'), 'reference table present');
assert.ok(!html.includes('fetch(') && !html.includes('XMLHttpRequest'), 'no network calls');
assert.ok(!/https?:\/\//.test(html.replace(/<script src="[^"]*"><\/script>/g, '')),
  'no external URLs in the page');
assert.equal((html.match(/<script src="\/assets\/theme-init\.js"><\/script>/g) || []).length, 1,
  'theme init once');
assert.equal((html.match(/<script src="\/assets\/app\.js"><\/script>/g) || []).length, 1, 'app shell once');
assert.ok(html.includes('<button type="submit">'), 'submit button present');
assert.ok(html.includes('min-height:44px'), 'tap targets sized');

console.log('fuel energy content converter: all assertions passed');
