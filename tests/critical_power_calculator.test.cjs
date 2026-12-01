/* Regression checks for the Critical Power & W′ Calculator.
 *
 * The expected values below come from a separate Decimal implementation of the
 * two-parameter critical power model (W = CP*t + W′, two-point solution and
 * least squares of power on 1/t), not from the page's own helpers.
 */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'critical-power-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* cpw-core:start */';
const endMarker = '/* cpw-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = CPWCore;', sandbox);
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
assert.equal(record.name, 'Critical Power & W′ Calculator');
assert.equal(record.category, 'Health');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.tags.includes('critical-power') && record.tags.includes('w-prime'), 'tags name the model');
assert.ok(record.aliases.length >= 6, 'aliases cover the search spellings');
assert.ok(record.method.length > 1000, 'method records the arithmetic and the limits');
assert.ok(record.method.includes('least squares'), 'method names the three-effort fit');
assert.ok(typeof record.guidance === 'string' && record.guidance.length > 60, 'guidance states the limits');
assert.equal(record.sources.length, 2, 'two sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 80, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url.includes('PMC7552657')), 'the review with both equations is cited');
assert.ok(record.sources.some((source) => source.url.includes('PMC5070974')), 'the fatigue-threshold review is cited');

assert.equal(catalog.tools.length, 2626, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2365, 'public tools');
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
    const actual = key === 't105' ? result.predictions[0].seconds : result[key];
    if (expected === null) {
      assert.equal(actual, null, `${testCase.name}: ${key}`);
    } else if (typeof expected === 'string') {
      assert.equal(actual, expected, `${testCase.name}: ${key}`);
    } else {
      close(actual, expected, `${testCase.name}: ${key}`);
    }
  }
}

// ---- First principles.
// The model is linear in work: W = CP*t + W' reproduces both entered efforts exactly.
const pair = run({ p1: '320', t1: '3:00', p2: '250', t2: '10:00' });
close(pair.cp + pair.wPrimeJ / 180, 320, 'the model reproduces the short effort', 1e-6);
close(pair.cp + pair.wPrimeJ / 600, 250, 'the model reproduces the long effort', 1e-6);
close(pair.cp, 220, 'CP of the default pair', 1e-9);
close(pair.wPrimeJ, 18000, 'W-prime of the default pair', 1e-6);

// Any pair of efforts that lies on one curve returns that curve, in either order.
const swapped = run({ p1: '250', t1: '600', p2: '320', t2: '180' });
close(swapped.cp, pair.cp, 'the two-point solution is order independent', 1e-9);
close(swapped.wPrimeJ, pair.wPrimeJ, 'W-prime is order independent', 1e-6);

// Three efforts that sit exactly on the model give the same fit as the pair, with R2 = 1.
const triple = run({ p1: '320', t1: '3:00', p2: '280', t2: '5:00', p3: '250', t3: '10:00' });
close(triple.cp, 220, 'least squares recovers CP from consistent efforts', 1e-9);
close(triple.wPrimeJ, 18000, 'least squares recovers W-prime from consistent efforts', 1e-6);
close(triple.r2, 1, 'consistent efforts fit perfectly', 1e-12);

// A third effort off the curve pulls CP down and R2 below one without breaking the model.
const scattered = run({ p1: '300', t1: '4:00', p2: '265', t2: '8:00', p3: '235', t3: '20:00' });
assert.ok(scattered.cp < 300 && scattered.cp > 200, 'the scattered fit stays between the efforts');
assert.ok(scattered.r2 < 1 && scattered.r2 > 0.9, 'the scattered fit reports a plausible R2');

// Time to exhaustion falls as power rises, and at 105 % it is the longest prediction.
for (let i = 1; i < pair.predictions.length; i += 1) {
  assert.ok(pair.predictions[i].seconds < pair.predictions[i - 1].seconds,
    'time to exhaustion falls as the percentage of CP rises');
}
close(pair.predictions[0].seconds, 1636, 'the 105 % prediction is the 27:16 row', 0.5);
assert.equal(C.formatSeconds(pair.predictions[0].seconds), '27:16', 'the prediction renders as mm:ss');
assert.equal(C.formatSeconds(6000), '1:40:00', 'long predictions render with hours');
assert.equal(C.formatSeconds(75), '1:15', 'seconds pad to two digits');

// Plain seconds and mm:ss name the same duration.
const secondsForm = run({ p1: '320', t1: 180, p2: '250', t2: 600 });
close(secondsForm.cp, pair.cp, 'a duration in seconds matches mm:ss', 1e-9);
close(secondsForm.wPrimeJ, pair.wPrimeJ, 'W-prime matches across duration formats', 1e-6);

// ---- Boundaries.
close(run({ p1: '500', t1: '1:00', p2: '300', t2: '10:00' }).cp, 277.777778, 'the one-minute floor is accepted', 0.001);
close(run({ p1: '250', t1: '10:00', p2: '180', t2: '60:00' }).wPrimeJ, 50400, 'the one-hour ceiling is accepted', 1e-6);
close(run({ p1: '3000', t1: '1:00', p2: '1000', t2: '600' }).cp, 777.777778, 'the 3000 W ceiling is accepted', 0.001);
close(run({ p1: '20', t1: '3000', p2: '25', t2: '600' }).cp, 18.75, 'CP may fall below the 20 W entry floor', 1e-9);

// ---- Refusals beyond the catalog cases.
assert.throws(() => run({ p1: '320', t1: '3:00', p2: '250', t2: '10:00', p3: '', t3: '5:00' }), /Effort 3 needs both an average power and a duration/);
assert.throws(() => run({ p1: '320', t1: '3:00', p2: '250', t2: '3:00' }), /last the same time/);
assert.throws(() => run({ p1: '320', t1: '3:00', p2: '250', t2: '600.5' }), /must be a duration/);
assert.throws(() => run({ p1: '320', t1: '3:00', p2: '250', t2: '10:00', p3: '300', t3: '10:00' }), /last the same time/);
assert.throws(() => run({ p1: '5', t1: '3:00', p2: '250', t2: '10:00' }), /from 20 to 3000 W/);
assert.throws(() => run({ p1: '320', t1: '3:00', p2: '250', t2: '' }), /Effort 2 needs both/);

// A pair whose longer effort is faster is refused rather than returning a negative W-prime.
assert.throws(() => run({ p1: '300', t1: '10:00', p2: '200', t2: '3:00' }), /do not fit the model/);

// Numbers passed straight to the core are accepted without the string patterns.
assert.equal(run({ p1: 320, t1: '3:00', p2: 250, t2: '600' }).cpRounded, 220);

// ---- Page contract.
for (const id of ['cpw-form', 'in-p1', 'in-t1', 'in-p2', 'in-t2', 'in-p3', 'in-t3',
  'calculate', 'example', 'reset', 'status', 'error', 'out-cp', 'out-cp-unit', 'out-wprime',
  'out-wprime-short', 'out-fit', 'out-r2', 'row-r2', 'out-span', 'predict', 'predict-body',
  'warnings', 'explanation', 'limits']) {
  assert.ok(html.includes(`id="${id}"`), `page has #${id}`);
}
assert.ok(!/<link[^>]+href="(?!\/assets\/)/.test(html), 'stylesheets load only from /assets');
assert.ok(!/<script[^>]+src="(?!\/assets\/)/.test(html), 'scripts load only from /assets');
assert.ok(html.includes('aria-live="polite"'), 'the result region announces changes');
assert.ok(html.includes('novalidate'), 'the page validates in its own code');

console.log(`${slug}: ${record.testCases.length} catalog cases, the critical power model and the page contract verified`);
