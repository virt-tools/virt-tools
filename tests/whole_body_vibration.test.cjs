/* Regression checks for the Whole-Body Vibration Exposure Calculator.
 *
 * The expected values below come from a separate Decimal implementation of the
 * definitions, not from the page's own helpers: each activity's partial exposure
 * is a_w * sqrt(minutes / 480), partial exposures combine in quadrature, and the
 * exposure basis is the highest axis after the k = 1.4 factor on x and y.
 */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'whole-body-vibration-exposure-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* whole-body-vibration-core:start */';
const endMarker = '/* whole-body-vibration-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = WholeBodyVibrationCore;', sandbox);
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
assert.equal(record.name, 'Whole-Body Vibration Exposure Calculator');
assert.equal(record.category, 'Health');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.tags.includes('whole-body') && record.tags.includes('wbv'), 'tags name the exposure');
assert.ok(record.aliases.length >= 6, 'aliases cover the search spellings');
assert.ok(record.method.length > 1200, 'method records the arithmetic and the limits');
assert.ok(typeof record.guidance === 'string' && record.guidance.length > 60, 'guidance states the limits');
assert.equal(record.sources.length, 3, 'three sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 80, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url.includes('hse.gov.uk/vibration/wbv')), 'the regulations are cited');
assert.ok(record.sources.some((source) => source.url.includes('safeworkaustralia')), 'the dominant-axis guide is cited');

assert.equal(catalog.tools.length, 2812, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2551, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Health').length, 53, 'Health count');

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
// Partial exposures add as energy: the square of the total is the sum of the squares.
const one = run({ mode: 'total', mag1: '0.6', min1: '240' });
const two = run({ mode: 'total', mag1: '0.3', min1: '120' });
const both = run({ mode: 'total', mag1: '0.6', min1: '240', mag2: '0.3', min2: '120' });
close(both.rawA8 * both.rawA8, one.rawA8 * one.rawA8 + two.rawA8 * two.rawA8, 'quadrature sum', 1e-12);
close(both.a8, 0.45, '0.18 + 0.0225 is 0.2025, whose root is 0.45', 1e-9);

// A(8) grows with the square root of time, so four times the minutes is twice the exposure.
const short = run({ mode: 'total', mag1: '0.8', min1: '120' });
const long = run({ mode: 'total', mag1: '0.8', min1: '480' });
close(long.rawA8, 2 * short.rawA8, 'four times the time doubles A(8)', 1e-12);

// The horizontal axes carry k = 1.4 and the vertical axis does not.
close(run({ mode: 'axes', ax1: '0.5', ay1: '0', az1: '0', min1: '480' }).basis, 0.7, 'x is weighted by 1.4', 1e-12);
close(run({ mode: 'axes', ax1: '0', ay1: '0.5', az1: '0', min1: '480' }).basis, 0.7, 'y is weighted by 1.4', 1e-12);
close(run({ mode: 'axes', ax1: '0', ay1: '0', az1: '0.5', min1: '480' }).basis, 0.5, 'z is not weighted', 1e-12);

// The highest weighted axis is the basis, even when a raw axis is larger.
const horizontal = run({ mode: 'axes', ax1: '0.4', ay1: '0.3', az1: '0.5', min1: '240' });
assert.equal(horizontal.dominantAxis, 'x', '0.56 beats 0.42 and 0.5');
close(horizontal.basis, 0.56, 'basis is the weighted x value', 1e-12);

// A tie between x and y resolves to x, the first axis in the order.
assert.equal(run({ mode: 'axes', ax1: '0.4', ay1: '0.4', az1: '0', min1: '240' }).dominantAxis, 'x');

// The vector sum is the quadrature combination of the weighted axes, not the basis.
const three = run({ mode: 'axes', ax1: '0.35', ay1: '0.28', az1: '0.62', min1: '240' });
close(three.vectorSum, Math.sqrt(1.96 * (0.35 ** 2 + 0.28 ** 2) + 0.62 ** 2), 'vector sum', 0.005);
assert.ok(three.vectorSum > three.basis, 'the vector sum exceeds the dominant axis');

// The time to a threshold is the inverse of the daily exposure formula.
const atAction = run({ mode: 'total', mag1: '1', min1: '60' });
close(atAction.timeToEavMinutes, 120, '1 m/s² reaches the action value in two hours', 1e-9);
close(atAction.timeToElvMinutes, 480 * 1.15 * 1.15, 'the limit value takes 1.15² times as long', 1e-9);

// ---- Threshold edges.
assert.equal(run({ mode: 'total', mag1: '0.5', min1: '480' }).status, 'at-eav');
assert.equal(run({ mode: 'total', mag1: '0.5', min1: '479' }).status, 'below-eav');
assert.equal(run({ mode: 'total', mag1: '0.51', min1: '480' }).status, 'above-eav');
assert.equal(run({ mode: 'total', mag1: '1.15', min1: '480' }).status, 'at-elv');
assert.equal(run({ mode: 'total', mag1: '1.14', min1: '480' }).status, 'above-eav');

// ---- Refusals beyond the catalog cases.
assert.throws(() => run({ mode: 'total', mag1: 'abc', min1: '30' }), /must be a number greater than 0/);
assert.throws(() => run({ mode: 'total', mag1: '-1', min1: '30' }), /must be a number greater than 0/);
assert.throws(() => run({ mode: 'total', mag1: '0.6', min1: '90.5' }), /whole number of minutes/);
assert.throws(() => run({ mode: 'axes', ax1: '0.3', ay1: '0.2', az1: '0.4', min1: '' }), /axis values but no time/);
assert.throws(() => run({ mode: 'axes', ax1: '', ay1: '', az1: '', min1: '60' }), /time but no axis values/);
assert.throws(() => run({ mode: 'axes', ax1: '0.3', ay1: 'abc', az1: '0.4', min1: '60' }), /y-axis/);
assert.throws(() => run({ mode: 'axes', ax1: '0.3', ay1: '0.2', az1: '25', min1: '60' }), /z-axis/);

// Numbers passed straight to the core are accepted without the string pattern.
assert.equal(run({ mode: 'total', mag1: 0.6, min1: 240 }).a8, 0.42);
assert.equal(run({ mode: 'axes', ax1: 0.35, ay1: 0.28, az1: 0.62, min1: 240 }).dominantAxis, 'z');

// ---- Page contract.
for (const id of ['wbv-shell', 'wbv-form', 'in-mode', 'in-mag-1', 'in-ax-1', 'in-ay-1', 'in-az-1',
  'in-min-1', 'calculate', 'example', 'reset', 'status', 'error', 'summary', 'out-a8', 'out-eav',
  'out-elv', 'out-basis', 'out-time-eav', 'out-time-elv', 'breakdown', 'warnings', 'explanation']) {
  assert.ok(html.includes(`id="${id}"`), `page has #${id}`);
}
assert.ok(!/<link[^>]+href="(?!\/assets\/)/.test(html), 'stylesheets load only from /assets');
assert.ok(!/<script[^>]+src="(?!\/assets\/)/.test(html), 'scripts load only from /assets');
assert.ok(html.includes('aria-live="polite"'), 'the result region announces changes');
assert.ok(html.includes('novalidate'), 'the page validates in its own code');

console.log(`${slug}: ${record.testCases.length} catalog cases, the exposure definitions and the page contract verified`);
