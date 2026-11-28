/* Propane tank runtime: replay the catalog cases against the published energy
   content, check the arithmetic independently in both unit systems, exercise
   the refusals, and pin the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'propane-tank-runtime-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* propane-core:start */');
const end = html.indexOf('/* propane-core:end */');
assert.ok(start > -1 && end > start, 'core markers missing');
const coreText = html.slice(start, html.indexOf('*/', end) + 2);
vm.runInThisContext(coreText + '\n;globalThis.__propaneCore = PropaneCore;');
const P = globalThis.__propaneCore;

const input = (over) => Object.assign({ unit: 'us', propane: '20', rate: '40000' }, over || {});
const run = (over) => P.compute(input(over));
const failure = (over) => {
  try { run(over); return null; } catch (error) { return error.message; }
};
const near = (actual, expected, label, tolerance) => {
  const slack = (tolerance || 1e-9) * Math.abs(expected) + 1e-9;
  assert.ok(Math.abs(actual - expected) <= slack, `${label}: ${actual} != ${expected}`);
};

// ---- Constants printed in the PERC Propane Technical Pocket Guide.
assert.equal(P.BTU_PER_LB, 21548, 'Btu per pound of propane');
assert.equal(P.BTU_PER_GAL, 91500, 'Btu per gallon of propane');
assert.equal(P.KG_PER_LB, 0.45359237, 'pounds to kilograms');
assert.equal(P.BTU_PER_H_PER_KW, 3412.1416416, 'kW to Btu/h');
assert.equal(P.L_PER_GAL, 3.785411784, 'gallons to litres');
near(P.LB_PER_GAL, 91500 / 21548, 'pounds per gallon follows the two energy figures');
assert.ok(Math.abs(P.LB_PER_GAL - 4.25) < 0.01, 'about 4.25 lb per gallon');
assert.deepEqual(P.TANKS.us, [1, 20, 30, 40, 100], 'US cylinder sizes');
assert.deepEqual(P.TANKS.metric, [1, 5, 11, 13, 33], 'metric cylinder sizes');
assert.deepEqual(P.DEFAULTS, { unit: 'us', propane: '20', rate: '40000' });
assert.deepEqual(P.LIMITS.us.propane, [0.1, 100]);
assert.deepEqual(P.LIMITS.metric.rate, [0.3, 60]);

// ---- The shipped default by hand: 20 lb x 21,548 Btu/lb over 40,000 Btu/h.
const shipped = run({});
assert.equal(shipped.energyBtu, 430960, 'energy in a 20 lb tank');
assert.equal(shipped.hours, 10.774, 'runtime');
assert.equal(shipped.gallons, 4.71, 'liquid gallons');
assert.equal(shipped.rateLb, 1.856, 'pounds burned per hour');
near(shipped.hours, 20 * 21548 / 40000, 'runtime by hand', 1e-3);
near(shipped.gallons, 20 / (91500 / 21548), 'liquid gallons by hand', 1e-3);
near(shipped.rateLb, 40000 / 21548, 'pounds burned per hour by hand', 1e-3);
assert.equal(shipped.energyText, '430,960 BTU');
assert.equal(shipped.volumeText, '4.71 gal');
assert.equal(shipped.rateText, '1.86 lb/h');
assert.equal(shipped.rateVolumeText, '0.44 gal/h');
assert.equal(shipped.hoursText, '10.8 h');
assert.equal(shipped.durationText, '10 h 46 min');
assert.equal(shipped.headline,
  '20 lb of propane lasts 10 h 46 min at 40,000 BTU/h.');

// ---- The cross-check printed by the Clemson extension factsheet: a 20 lb
// tank running a 12,000 Btu/h burner lasts "up to 35 hours".
const clemson = run({ rate: '12000' });
assert.equal(clemson.durationText, '35 h 55 min', 'Clemson cross-check');
assert.equal(clemson.hoursText, '35.9 h');

// ---- Both unit systems agree when the entries are exact conversions.
const metricTwin = run({ unit: 'metric', propane: String(20 * P.KG_PER_LB), rate: String(40000 / P.BTU_PER_H_PER_KW) });
near(metricTwin.hours, shipped.hours, 'US and metric runtimes agree', 1e-9);
near(metricTwin.energyBtu, shipped.energyBtu, 'US and metric energy agree', 1e-9);
assert.equal(metricTwin.volumeText, (shipped.gallons * P.L_PER_GAL).toFixed(2) + ' L');
assert.equal(metricTwin.rateText, (shipped.rateLb * P.KG_PER_LB).toFixed(2) + ' kg/h');

// The metric card reports energy in kWh and volume in litres.
const metric = run({ unit: 'metric', propane: '11', rate: '3' });
near(metric.hours, (11 / P.KG_PER_LB) * 21548 / (3 * P.BTU_PER_H_PER_KW), 'metric runtime', 1e-4);
assert.equal(metric.energyText, '153.1 kWh');
assert.equal(metric.volumeText, '21.62 L', 'eleven kilograms is 21.62 litres');
assert.equal(metric.rateText, '0.22 kg/h');
assert.equal(metric.headline, '11 kg of propane lasts 51 h 3 min at 3 kW.');
assert.equal(metric.hoursText, '51.0 h');

// ---- Duration formatting at its boundaries.
assert.equal(P.durationText(0.0005), 'under a minute');
assert.equal(P.durationText(0.5), '30 min');
assert.equal(P.durationText(1), '1 h');
assert.equal(P.durationText(1.5), '1 h 30 min');
assert.equal(P.hoursText(0.25), '0.25 h');
assert.equal(P.hoursText(0.5), '0.50 h');
assert.equal(P.hoursText(2), '2.0 h');

// ---- The cylinder table: one row per standard size, ordered, one marked, and
// every row follows the same rule.
const table = shipped.tanks;
assert.deepEqual(table.map((row) => row.size), [1, 20, 30, 40, 100], 'US table sizes');
assert.deepEqual(table.map((row) => row.label), ['1 lb', '20 lb', '30 lb', '40 lb', '100 lb']);
assert.equal(table.filter((row) => row.current).length, 1, 'one row is the entered cylinder');
assert.equal(table.find((row) => row.current).size, 20, 'the marked row is the entered weight');
assert.equal(table[1].hoursText, '10.8 h');
assert.equal(table[1].fuelText, '4.7 gal');
for (const row of table) {
  near(row.hours, row.size * 21548 / 40000, `row ${row.label} follows the rule`, 1e-3);
}
const ascending = table.map((row) => row.hours);
assert.deepEqual(ascending, ascending.slice().sort((a, b) => a - b), 'table is ordered');
assert.equal(run({ propane: '12.5' }).tanks.filter((row) => row.current).length, 0,
  'a custom weight marks no standard cylinder');
const metricTable = metric.tanks;
assert.deepEqual(metricTable.map((row) => row.label), ['1 kg', '5 kg', '11 kg', '13 kg', '33 kg']);
assert.equal(metricTable.find((row) => row.current).size, 11, 'the metric table marks 11 kg');
assert.equal(metricTable[2].fuelText, '153.1 kWh');
assert.equal(metricTable[2].hoursText, '51.0 h');

// ---- Refusals, one per failure path.
assert.equal(failure({ propane: '' }), 'Enter how much propane the tank holds.');
assert.equal(failure({ rate: ' ' }), "Enter the appliance's rated input.");
assert.equal(failure({ propane: 'ten' }), 'Enter the propane as a number, such as 20 or 12.5.');
assert.equal(failure({ rate: '4k' }), 'Enter the appliance input as a number, such as 40000 or 3.5.');
assert.equal(failure({ propane: '0.05' }), 'Enter a propane weight between 0.1 and 100 lb.');
assert.equal(failure({ propane: '150' }), 'Enter a propane weight between 0.1 and 100 lb.');
assert.equal(failure({ rate: '500' }), 'Enter an appliance input between 1,000 and 200,000 BTU/h.');
assert.equal(failure({ rate: '250000' }), 'Enter an appliance input between 1,000 and 200,000 BTU/h.');
assert.equal(failure({ unit: 'metric', propane: '0.01' }), 'Enter a propane weight between 0.05 and 45 kg.');
assert.equal(failure({ unit: 'metric', propane: '50' }), 'Enter a propane weight between 0.05 and 45 kg.');
assert.equal(failure({ unit: 'metric', rate: '0.1' }), 'Enter an appliance input between 0.3 and 60 kW.');
assert.equal(failure({ unit: 'metric', rate: '75' }), 'Enter an appliance input between 0.3 and 60 kW.');
assert.equal(failure({ unit: 'si' }), 'Choose pounds and BTU/h, or kilograms and kW.');
assert.equal(failure({ propane: '1.2.3' }), 'Enter the propane as a number, such as 20 or 12.5.');
assert.equal(failure({ rate: '-40000' }), 'Enter the appliance input as a number, such as 40000 or 3.5.');

// ---- Catalog: one public low-risk record with sources and documented cases.
const rawCatalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = rawCatalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record');
assert.equal(record.name, 'Propane Tank Runtime Calculator');
assert.equal(record.category, 'Home & Garden');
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
assert.ok(record.sources.some((source) => /Pocket Guide/.test(source.title)), 'the energy-content source');
assert.ok(record.testCases.length >= 25, 'documented cases');
assert.equal(record.testCases.filter((testCase) => testCase.expectedError).length, 13, 'thirteen refusals');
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
  assert.ok(!(tool.tags || []).includes('propane'), `tag clash with ${tool.slug}`);
}

let replayed = 0;
for (const testCase of record.testCases) {
  if (testCase.expectedError) {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    replayed += 1;
    continue;
  }
  const result = P.compute(testCase.input);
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
for (const id of ['in-unit', 'in-propane', 'in-rate', 'out', 'err', 'rows', 'presets', 'reset']) {
  assert.ok(html.includes(`id="${id}"`), `control ${id}`);
}
for (const element of html.match(/<(?:input|select)\b[^>]*>/g) || []) {
  const id = (element.match(/id="([^"]+)"/) || [])[1];
  assert.ok(id && html.includes(`for="${id}"`), `label for ${id}`);
}
for (const element of html.match(/<button\b[^>]*>/g) || []) {
  assert.ok(/type="(?:button|submit|reset)"/.test(element), `button type: ${element}`);
}
assert.ok(/id="in-propane"[^>]*inputmode="decimal"/.test(html), 'numeric keyboard on mobile');
assert.ok(/id="in-rate"[^>]*inputmode="decimal"/.test(html), 'numeric keyboard on mobile');
assert.ok(html.includes('els.form.addEventListener("submit"'), 'the form submits to a recalculation');
assert.ok(html.includes('addEventListener("change", render)'), 'every control recalculates as it changes');
assert.ok(html.includes('aria-live="polite"'), 'results announce themselves');
assert.ok(html.includes('textContent'), 'results are written as text, not markup');
assert.ok(html.includes('function switchUnit'), 'switching units converts the entered values');
assert.ok(html.includes('stash'), 'the unit switch restores the original text when it is undone');
assert.equal((html.match(/id="/g) || []).length, new Set(html.match(/id="[^"]+"/g)).size, 'no duplicate ids');

console.log(slug + ': energy content, both unit systems, ' + table.length + ' + ' +
  metricTable.length + ' table rows, ' + replayed + ' catalog cases, 15 refusals and page contract OK');
