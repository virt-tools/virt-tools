/* Solar hot water sizing: replay the catalog cases, recompute the headline
   quantities independently, check the storage rule and the share table,
   exercise the refusals, and pin the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'solar-hot-water-sizing-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* solar-hw-core:start */');
const end = html.indexOf('/* solar-hw-core:end */');
assert.ok(start > -1 && end > start, 'core markers missing');
const coreText = html.slice(start, html.indexOf('*/', end) + 2);
vm.runInThisContext(coreText + '\n;globalThis.__solarCore = SolarHotWaterCore;');
const C = globalThis.__solarCore;

const input = (over) => Object.assign({
  unit: 'us', use: '60', cold: '55', set: '120', sun: '4.5', eff: '50', share: '60'
}, over || {});
const run = (over) => C.compute(input(over));
const failure = (over) => {
  try { run(over); return null; } catch (error) { return error.message; }
};
const near = (actual, expected, label, tolerance) => {
  const slack = (tolerance || 1e-9) * Math.abs(expected) + 1e-9;
  assert.ok(Math.abs(actual - expected) <= slack, `${label}: ${actual} != ${expected}`);
};

// ---- Physical constants and the design tables the page ships.
assert.equal(C.L_PER_GAL, 3.785411784, 'litres per gallon');
assert.equal(C.FT2_PER_M2, 10.763910416709722, 'square feet per square metre');
assert.equal(C.KJ_PER_KG_K, 4.1868, 'specific heat of water');
assert.equal(C.BTU_PER_KWH, 3412.1416416, 'BTU per kWh');
assert.equal(C.STORAGE_GAL_PER_FT2, 1.5, 'storage per square foot of collector');
assert.deepEqual(C.SHARES, [40, 50, 60, 70, 80, 90], 'share table');
assert.deepEqual(C.PRESETS.us, [40, 60, 80, 100], 'US demand presets');
assert.deepEqual(C.PRESETS.metric, [150, 230, 300, 380], 'metric demand presets');
assert.deepEqual(C.PEOPLE, [2, 3, 4, 5], 'preset household sizes');
assert.deepEqual(C.DEFAULTS, { unit: 'us', use: '60', cold: '55', set: '120', sun: '4.5', eff: '50', share: '60' });
assert.deepEqual(C.LIMITS.us.use, [10, 500]);
assert.deepEqual(C.LIMITS.metric.set, [32, 82]);
assert.deepEqual(C.SHARED_LIMITS.sun, [1, 9]);
assert.deepEqual(C.SHARED_LIMITS.share, [20, 100]);
assert.ok(Math.abs(C.L_PER_GAL * 3.785411784 / 3.785411784 - 3.785411784) < 1e-12, 'gallon constant');

// ---- The shipped default by hand: 60 gal a day raised 65 °F.
const litres = 60 * 3.785411784;
const rise = 65 * 5 / 9;
const load = litres * rise * 4.1868 / 3600;
assert.ok(Math.abs(load - 9.5386068) < 1e-6, `daily load ${load}`);
const shipped = run({});
near(shipped.loadKwh, load, 'daily load by hand', 1e-4);
near(shipped.solarKwh, load * 0.6, 'solar heat needed by hand', 1e-4);
near(shipped.areaM2, load * 0.6 / (4.5 * 0.5), 'collector area by hand', 1e-3);
near(shipped.areaFt2, shipped.areaM2 * 10.7639104167, 'square feet by hand', 1e-4);
near(shipped.tankGal, shipped.areaFt2 * 1.5, 'storage follows 1.5 gal per square foot', 1e-4);
near(shipped.tankL, shipped.tankGal * 3.785411784, 'litres of storage', 1e-4);
near(shipped.yearKwh, shipped.solarKwh * 365, 'annual solar heat', 1e-4);
near(shipped.backupKwh, (shipped.loadKwh - shipped.solarKwh) * 365, 'annual backup heat', 1e-4);
assert.equal(shipped.areaM2, 2.5436, 'collector area');
assert.equal(shipped.areaFt2, 27.379, 'collector area in square feet');
assert.equal(shipped.tankGal, 41.069, 'tank gallons');
assert.equal(shipped.tankL, 155.46, 'tank litres');
assert.equal(shipped.loadKwh, 9.5386, 'daily load');
assert.equal(shipped.yearKwh, 2089, 'annual solar energy');
assert.equal(shipped.backupKwh, 1392.6, 'annual backup energy');
assert.equal(shipped.areaText, '27.4 ft²');
assert.equal(shipped.tankText, '41 gal');
assert.equal(shipped.loadText, '32,547 BTU');
assert.equal(shipped.yearText, '2,089 kWh');
assert.equal(shipped.backupText, '1,393 kWh');
assert.equal(shipped.headline,
  'For 60 gal a day, 27.4 ft² of collector and a 41 gal tank cover 60% of the load.');

// ---- Cross-check against the extension sizing rule: three people need about
// 20 + 14 square feet for 100% of their summer hot water, and the model with
// summer sun and a 60 °F rise lands in the same place.
const summer = run({ cold: '65', set: '125', sun: '5.5', eff: '55', share: '100' });
near(summer.areaFt2, 31.331, 'summer sizing', 1e-9);
assert.equal(summer.areaText, '31.3 ft²');
assert.ok(summer.areaFt2 > 28 && summer.areaFt2 < 36, 'near the 34 ft2 rule of thumb');
assert.equal(summer.backupKwh, 0, 'a 100% share leaves nothing for the backup');

// ---- Both unit systems agree when the metric entries are exact conversions.
const metricTwin = run({
  unit: 'metric',
  use: String(60 * C.L_PER_GAL),
  cold: String((55 - 32) * 5 / 9),
  set: String((120 - 32) * 5 / 9),
});
near(metricTwin.areaM2, shipped.areaM2, 'US and metric areas agree', 1e-9);
near(metricTwin.tankL, shipped.tankL, 'US and metric tanks agree', 1e-9);
near(metricTwin.loadKwh, shipped.loadKwh, 'US and metric loads agree', 1e-9);
assert.equal(metricTwin.areaText, '2.54 m²');
assert.equal(metricTwin.tankText, '155 L');
assert.equal(metricTwin.loadText, '9.54 kWh');
assert.equal(metricTwin.headline,
  'For 227.125 L a day, 2.54 m² of collector and a 155 L tank cover 60% of the load.');

// A metric household in round numbers.
const metric = run({ unit: 'metric', use: '300', cold: '10', set: '55', sun: '5.0', eff: '55', share: '70' });
assert.equal(metric.areaText, '4.00 m²');
assert.equal(metric.tankText, '244 L');
assert.equal(metric.yearText, '4,011 kWh');
assert.equal(metric.backupText, '1,719 kWh');
assert.equal(metric.backupKwh, 1719.2);
near(metric.areaM2, 300 * 45 * 4.1868 / 3600 * 0.7 / (5 * 0.55), 'metric area by hand', 1e-3);

// ---- The table: six shares, ordered, one marked, every row follows the rule.
const table = shipped.table;
assert.deepEqual(table.map((row) => row.share), [40, 50, 60, 70, 80, 90], 'share rows');
assert.deepEqual(table.map((row) => row.shareText), ['40%', '50%', '60%', '70%', '80%', '90%']);
assert.equal(table.filter((row) => row.current).length, 1, 'one row is the entered share');
assert.equal(table.find((row) => row.current).share, 60);
assert.deepEqual(table.map((row) => row.areaText),
  ['18.3 ft²', '22.8 ft²', '27.4 ft²', '31.9 ft²', '36.5 ft²', '41.1 ft²']);
assert.deepEqual(table.map((row) => row.tankText), ['27 gal', '34 gal', '41 gal', '48 gal', '55 gal', '62 gal']);
assert.deepEqual(table.map((row) => row.yearText),
  ['1,393 kWh', '1,741 kWh', '2,089 kWh', '2,437 kWh', '2,785 kWh', '3,133 kWh']);
const areas = table.map((row) => parseFloat(row.areaText));
assert.deepEqual(areas, areas.slice().sort((a, b) => a - b), 'table is ordered');
assert.equal(run({ share: '55' }).table.filter((row) => row.current).length, 0,
  'a share between rows marks nothing');
assert.equal(table[3].areaFt2, undefined, 'the table carries formatted text only');
const metricTable = metric.table;
assert.deepEqual(metricTable.map((row) => row.areaText),
  ['2.28 m²', '2.85 m²', '3.43 m²', '4.00 m²', '4.57 m²', '5.14 m²']);
assert.equal(metricTable.find((row) => row.current).share, 70);

// ---- Formatting boundaries.
assert.equal(C.areaText(0, 'us'), '0.0 ft²');
assert.equal(C.areaText(1, 'metric'), '1.00 m²');
assert.equal(C.tankText(0.4, 'us'), '0 gal');
assert.equal(C.tankText(12.5, 'us'), '13 gal');
assert.equal(C.tankText(1000, 'metric'), '3,785 L');

// ---- Refusals, one per failure path.
assert.equal(failure({ unit: 'si' }), 'Choose gallons and °F, or litres and °C.');
assert.equal(failure({ use: '' }), 'Enter how much hot water the household uses in a day.');
assert.equal(failure({ use: '  ' }), 'Enter how much hot water the household uses in a day.');
assert.equal(failure({ use: 'sixty' }), 'Enter the daily use as a number, such as 60 or 227.');
assert.equal(failure({ use: '5' }), 'Enter a daily use between 10 and 500 gal.');
assert.equal(failure({ use: '900' }), 'Enter a daily use between 10 and 500 gal.');
assert.equal(failure({ cold: '' }), 'Enter the cold water inlet temperature.');
assert.equal(failure({ cold: 'cold' }), 'Enter the inlet temperature as a number, such as 55 or 12.8.');
assert.equal(failure({ cold: '20' }), 'Enter an inlet temperature between 35 and 90 °F.');
assert.equal(failure({ cold: '95' }), 'Enter an inlet temperature between 35 and 90 °F.');
assert.equal(failure({ set: '' }), 'Enter the tank setpoint temperature.');
assert.equal(failure({ set: 'hot' }), 'Enter the setpoint as a number, such as 120 or 49.');
assert.equal(failure({ set: '200' }), 'Enter a setpoint between 90 and 180 °F.');
assert.equal(failure({ cold: '90', set: '90' }), 'The tank setpoint must be above the cold water temperature.');
assert.equal(failure({ sun: '' }), 'Enter the daily solar irradiation on the collector.');
assert.equal(failure({ sun: 'lots' }), 'Enter the irradiation as a number, such as 4.5.');
assert.equal(failure({ sun: '0.5' }), 'Enter an irradiation between 1 and 9 kWh/m²/day.');
assert.equal(failure({ sun: '10' }), 'Enter an irradiation between 1 and 9 kWh/m²/day.');
assert.equal(failure({ eff: '' }), "Enter the collector's annual efficiency.");
assert.equal(failure({ eff: 'high' }), 'Enter the efficiency as a number, such as 50.');
assert.equal(failure({ eff: '10' }), 'Enter an efficiency between 20 and 80%.');
assert.equal(failure({ eff: '90' }), 'Enter an efficiency between 20 and 80%.');
assert.equal(failure({ share: '' }), 'Enter the share of the load the solar system should cover.');
assert.equal(failure({ share: 'most' }), 'Enter the solar share as a number, such as 60.');
assert.equal(failure({ share: '10' }), 'Enter a solar share between 20 and 100%.');
assert.equal(failure({ share: '120' }), 'Enter a solar share between 20 and 100%.');
assert.equal(failure({ unit: 'metric', use: '30' }), 'Enter a daily use between 40 and 1,900 L.');
assert.equal(failure({ unit: 'metric', cold: '35' }), 'Enter an inlet temperature between 2 and 32 °C.');
assert.equal(failure({ unit: 'metric', cold: '32', set: '32' }),
  'The tank setpoint must be above the cold water temperature.');
assert.equal(failure({ use: '1.2.3' }), 'Enter the daily use as a number, such as 60 or 227.');

// ---- Boundary values are accepted, and a comma decimal separator works.
assert.equal(run({ use: '10', cold: '35', set: '90', sun: '1', eff: '20', share: '20' }).areaM2, 1.3452);
assert.equal(run({ use: '500', cold: '90', set: '180', sun: '9', eff: '80', share: '100' }).areaFt2, 164.54);
assert.equal(run({ use: '60,5', cold: '55', set: '120', sun: '4,5' }).areaM2, 2.5648);
assert.equal(run({ unit: 'metric', use: '40', cold: '2', set: '32', sun: '1', eff: '20', share: '20' }).areaM2, 1.3956);
assert.equal(run({ unit: 'metric', use: '1900', cold: '32', set: '82', sun: '9', eff: '80', share: '100' }).areaM2, 15.3451);

// ---- Catalog: one public low-risk record with sources and documented cases.
const rawCatalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = rawCatalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record');
assert.equal(record.name, 'Solar Hot Water Sizing Calculator');
assert.equal(record.category, 'Environment');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.ok(record.description.length > 150, 'a descriptive summary');
assert.ok(typeof record.method === 'string' && record.method.length > 500, 'a method note');
assert.ok(record.sources.length >= 2, 'at least two sources');
for (const source of record.sources) {
  assert.ok(source.title.length > 20, 'source title');
  assert.match(source.url, /^https:\/\//);
}
assert.ok(record.sources.some((source) => /UFGS/.test(source.title)), 'the storage-ratio source');
assert.ok(record.sources.some((source) => /PVGIS/.test(source.title)), 'the irradiation source');
assert.ok(record.testCases.length >= 30, 'documented cases');
assert.equal(record.testCases.filter((testCase) => testCase.expectedError).length, 15, 'fifteen refusals');
assert.equal(rawCatalog.tools.filter((tool) => tool.slug === slug).length, 1, 'slug unique');

const aliases = record.aliases.map((alias) => alias.toLowerCase());
assert.equal(new Set(aliases).size, 3, 'three searchable alias phrases');
for (const tool of rawCatalog.tools) {
  if (tool.slug === slug) continue;
  assert.notEqual(tool.name.toLowerCase(), record.name.toLowerCase(), `name clash with ${tool.slug}`);
  const otherAliases = (tool.aliases || []).map((alias) => alias.toLowerCase());
  for (const alias of aliases) {
    assert.ok(!otherAliases.includes(alias), `alias ${alias} clashes with ${tool.slug}`);
  }
}

let replayed = 0;
for (const testCase of record.testCases) {
  if (testCase.expectedError) {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    replayed += 1;
    continue;
  }
  const result = C.compute(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    near(result[key], expected, `${testCase.name}: ${key}`);
  }
  replayed += 1;
}
assert.equal(replayed, record.testCases.length, 'every catalog case replayed');

// ---- Page contract: shared assets, labelled controls, explicit button types,
// no network references and no markup sinks.
assert.equal((html.match(/<h1\b/g) || []).length, 1, 'one page heading');
assert.ok(html.includes('/assets/style.css'), 'shared stylesheet');
assert.ok(html.includes('/assets/app.js'), 'shared shell');
assert.ok(html.includes('<div id="site-header"></div>'), 'shared header mount');
assert.ok(!/https?:\/\//.test(html), 'no network references on the page');
assert.ok(!/innerHTML|outerHTML|document\.write/.test(html), 'no markup sinks');
for (const id of ['in-unit', 'in-use', 'in-cold', 'in-set', 'in-sun', 'in-eff', 'in-share',
  'out', 'err', 'rows', 'presets', 'reset']) {
  assert.ok(html.includes(`id="${id}"`), `control ${id}`);
}
for (const element of html.match(/<(?:input|select)\b[^>]*>/g) || []) {
  const id = (element.match(/id="([^"]+)"/) || [])[1];
  assert.ok(id && html.includes(`for="${id}"`), `label for ${id}`);
}
for (const element of html.match(/<button\b[^>]*>/g) || []) {
  assert.ok(/type="(?:button|submit|reset)"/.test(element), `button type: ${element}`);
}
for (const id of ['in-use', 'in-cold', 'in-set', 'in-sun', 'in-eff', 'in-share']) {
  assert.ok(new RegExp(`id="${id}"[^>]*inputmode="decimal"`).test(html), `numeric keyboard on ${id}`);
}
assert.ok(html.includes('els.form.addEventListener("submit"'), 'the form submits to a recalculation');
assert.ok(html.includes('addEventListener("change", render)'), 'every control recalculates as it changes');
assert.ok(html.includes('aria-live="polite"'), 'results announce themselves');
assert.ok(html.includes('textContent'), 'results are written as text, not markup');
assert.ok(html.includes('function switchUnit'), 'switching units converts the entered values');
assert.ok(html.includes('stash'), 'the unit switch restores the original text when it is undone');
assert.ok(html.includes('function convertF'), 'temperatures convert in both directions');
assert.equal((html.match(/id="/g) || []).length, new Set(html.match(/id="[^"]+"/g)).size, 'no duplicate ids');

console.log(slug + ': constants, default, summer cross-check, both unit systems, ' +
  table.length + ' share rows, ' + replayed + ' catalog cases, refusals and page contract OK');
