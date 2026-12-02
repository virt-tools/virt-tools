/* Regression checks for the WBGT Heat Stress Calculator.
 *
 * The expected values below come from a separate Decimal implementation of the
 * two published equations (0.7 wet bulb + 0.2 globe + 0.1 dry bulb outdoors,
 * 0.7 wet bulb + 0.3 globe indoors) and of the time-weighted average, not from
 * the page's own helpers.
 */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'wbgt-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* wbgt-core:start */';
const endMarker = '/* wbgt-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = WBGTCore;', sandbox);
const C = sandbox.module.exports;

const close = (actual, expected, label, tolerance) => {
  assert.ok(typeof actual === 'number' && Number.isFinite(actual), `${label}: not a finite number (${actual})`);
  assert.ok(Math.abs(actual - expected) <= (tolerance || 1e-3), `${label}: ${actual} is not ${expected}`);
};
const run = (input) => C.build(input);

// ---- Catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'WBGT Heat Stress Calculator');
assert.equal(record.category, 'Health');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.tags.includes('wbgt') && record.tags.includes('heat-stress'), 'tags name the index');
assert.ok(record.aliases.length >= 6, 'aliases cover the search spellings');
assert.ok(record.method.length > 1000, 'method records the arithmetic and the limits');
assert.ok(typeof record.guidance === 'string' && record.guidance.length > 60, 'guidance states the limits');
assert.equal(record.sources.length, 3, 'three sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 80, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url.includes('osha.gov/otm')), 'the OTM equations are cited');
assert.ok(record.sources.some((source) => source.url.includes('cdc.gov/niosh/docs/2016-106')), 'the NIOSH criteria document is cited');

assert.equal(catalog.tools.length, 2638, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2377, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Health').length, 48, 'Health count');

// The slug, name and aliases must not collide with another record's identity.
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const others = [tool.slug, tool.name, ...(tool.aliases || [])].map((value) => value.toLowerCase());
  for (const own of [slug, record.name, ...record.aliases]) {
    assert.ok(!others.includes(own.toLowerCase()), `identity collision on ${own} with ${tool.slug}`);
  }
}

// ---- Replay the catalog cases exactly.
assert.equal(record.testCases.length, 20, 'catalog case count');
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.throws(() => run(testCase.input),
      (error) => !!error && error.message === testCase.expectedError,
      testCase.name);
    continue;
  }
  const result = run(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (expected === null) {
      assert.equal(result[key], null, `${testCase.name}: ${key}`);
    } else if (typeof expected === 'string') {
      assert.equal(result[key], expected, `${testCase.name}: ${key}`);
    } else {
      close(result[key], expected, `${testCase.name}: ${key}`);
    }
  }
}

// ---- First principles.
// The published weights sum to one outdoors and to one indoors.
const single = run({ mode: 'outdoor', unit: 'c', db1: '30', nwb1: '20', tg1: '30', min1: '60' });
close(single.wbgtC, 0.7 * 20 + 0.2 * 30 + 0.1 * 30, 'outdoor weights', 1e-12);

// Shifting all three readings by one degree shifts the index by one degree.
const shifted = run({ mode: 'outdoor', unit: 'c', db1: '31', nwb1: '21', tg1: '31', min1: '60' });
close(shifted.wbgtC - single.wbgtC, 1, 'the index is linear in the readings', 1e-12);

// The dry bulb is unused indoors, so changing it changes nothing.
const indoors = run({ mode: 'indoor', unit: 'c', db1: '30', nwb1: '20', tg1: '30', min1: '60' });
const indoorsDry = run({ mode: 'indoor', unit: 'c', db1: '45', nwb1: '20', tg1: '30', min1: '60' });
close(indoors.wbgtC, indoorsDry.wbgtC, 'indoor mode ignores the dry bulb', 1e-12);
close(indoors.wbgtC, 0.7 * 20 + 0.3 * 30, 'indoor weights', 1e-12);

// An average of two equal-duration readings is the arithmetic mean.
const a = run({ mode: 'outdoor', unit: 'c', db1: '28', nwb1: '20', tg1: '32', min1: '60' });
const b = run({ mode: 'outdoor', unit: 'c', db1: '35', nwb1: '25', tg1: '45', min1: '60' });
const both = run({ mode: 'outdoor', unit: 'c', db1: '28', nwb1: '20', tg1: '32', min1: '60', db2: '35', nwb2: '25', tg2: '45', min2: '60' });
close(both.wbgtC, (a.wbgtC + b.wbgtC) / 2, 'equal durations average arithmetically', 1e-12);
assert.ok(both.wbgtC > Math.min(a.wbgtC, b.wbgtC) && both.wbgtC < Math.max(a.wbgtC, b.wbgtC), 'the average lies between the readings');

// A longer, hotter reading pulls the average closer to itself.
const skewed = run({ mode: 'outdoor', unit: 'c', db1: '28', nwb1: '20', tg1: '32', min1: '30', db2: '35', nwb2: '25', tg2: '45', min2: '90' });
close(skewed.wbgtC, (a.wbgtC * 30 + b.wbgtC * 90) / 120, 'time weighting', 1e-12);
assert.ok(skewed.wbgtC > both.wbgtC, 'more time on the hotter reading raises the average');

// Celsius and Fahrenheit describe the same exposure: the display changes, the index does not.
const fahrenheit = run({ mode: 'outdoor', unit: 'f', db1: '82.4', nwb1: '68', tg1: '89.6', min1: '60' });
close(fahrenheit.wbgtC, a.wbgtC, 'the same readings in °F give the same °C index', 1e-9);
close(fahrenheit.wbgt, a.wbgt * 9 / 5 + 32, 'the °F display is the converted index', 0.05);

// A temperature difference converts by 9/5 only: the 5.8 °C gap is 10.4 °F, not 42.4 °F.
const spreadF = run({ mode: 'outdoor', unit: 'f', db1: '75.2', nwb1: '64.4', tg1: '78.8', min1: '120', db2: '86', nwb2: '71.6', tg2: '100.4', min2: '180' });
close(spreadF.spread, 5.8 * 9 / 5, 'a temperature difference has no 32 offset', 0.06);

// The unit helpers are inverses.
for (const value of [-20, 0, 23.2, 37.5, 80]) {
  close(C.toCelsius(C.fromCelsius(value, 'f'), 'f'), value, `round trip at ${value}`, 1e-9);
}

// ---- Boundaries.
close(run({ mode: 'outdoor', unit: 'c', db1: '-20', nwb1: '20', tg1: '20', min1: '60' }).wbgtC, 16, 'the lowest dry bulb is accepted', 1e-12);
close(run({ mode: 'outdoor', unit: 'c', db1: '80', nwb1: '80', tg1: '80', min1: '1440' }).wbgtC, 80, 'the highest reading is accepted', 1e-12);
close(run({ mode: 'outdoor', unit: 'f', db1: '-4', nwb1: '68', tg1: '68', min1: '1' }).wbgtC, 0.7 * 20 + 0.2 * 20 + 0.1 * (-20), '-4 °F is the low bound', 1e-9);

// ---- Refusals beyond the catalog cases.
assert.throws(() => run({ mode: 'outdoor', unit: 'c', db1: '', nwb1: '', tg1: '', min1: '' }), /at least one reading/);
assert.throws(() => run({ mode: 'outdoor', db1: '28', nwb1: '20', tg1: '32', min1: '60', db2: '30', nwb2: '', tg2: '30', min2: '30' }), /Reading 2 is missing a reading/);
assert.throws(() => run({ mode: 'outdoor', unit: 'c', db1: '', nwb1: '', tg1: '', min1: '60' }), /Reading 1 is missing a reading/);
assert.throws(() => run({ mode: 'indoor', nwb1: '', tg1: '30', min1: '30' }), /Reading 1 is missing a reading/);
assert.throws(() => run({ mode: 'outdoor', db1: '28', nwb1: '20', tg1: '32', min1: '60.5' }), /whole number of minutes/);
assert.throws(() => run({ mode: 'outdoor', db1: '28', nwb1: '20', tg1: '32', min1: '0' }), /1 to 1440/);
assert.throws(() => run({ mode: 'outdoor', db1: '28', nwb1: '20', tg1: '32', min1: '1441' }), /1 to 1440/);
assert.throws(() => run({ mode: 'outdoor', db1: '28', nwb1: '20', tg1: '80.01', min1: '60' }), /globe must be a temperature/);
assert.throws(() => run({ mode: 'outdoor', db1: '-20.5', nwb1: '20', tg1: '32', min1: '60' }), /dry-bulb must be a temperature/);

// Numbers passed straight to the core are accepted without the string pattern.
assert.equal(run({ mode: 'outdoor', unit: 'c', db1: 28, nwb1: 20, tg1: 32, min1: 60 }).wbgt, 23.2);

// ---- Page contract.
for (const id of ['wbgt-shell', 'wbgt-form', 'in-mode', 'in-unit', 'in-db-1', 'in-nwb-1', 'in-tg-1',
  'in-min-1', 'in-db-2', 'in-nwb-2', 'in-tg-2', 'in-min-2', 'in-db-3', 'in-nwb-3', 'in-tg-3', 'in-min-3',
  'calculate', 'example', 'reset', 'status', 'error', 'out-wbgt', 'out-unit', 'out-alt',
  'out-period', 'out-hottest', 'out-spread', 'row-hottest', 'row-spread', 'acts', 'warnings', 'explanation', 'limits']) {
  assert.ok(html.includes(`id="${id}"`), `page has #${id}`);
}
assert.ok(!/<link[^>]+href="(?!\/assets\/)/.test(html), 'stylesheets load only from /assets');
assert.ok(!/<script[^>]+src="(?!\/assets\/)/.test(html), 'scripts load only from /assets');
assert.ok(html.includes('aria-live="polite"'), 'the result region announces changes');
assert.ok(html.includes('novalidate'), 'the page validates in its own code');

console.log(`${slug}: ${record.testCases.length} catalog cases, the WBGT definitions and the page contract verified`);
