/* Bulb planting depth: the fixture is produced by an independent reference
   model that works in millimetres and Decimal, the identities that follow
   from the horticultural rule, and the page and catalog contracts. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'bulb-planting-depth-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* bulbplant-core:start */';
const endMarker = '/* bulbplant-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = BulbCore;', sandbox);
const C = sandbox.module.exports;

const fixture = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/bulb_planting_depth_vectors.json'), 'utf8'));
const near = (actual, expected, label, relative) => {
  const rel = relative === undefined ? 1e-9 : relative;
  assert.ok(Number.isFinite(actual), label + ': ' + actual + ' is not a finite number');
  assert.ok(Math.abs(actual - expected) <= rel * Math.max(1, Math.abs(expected)),
    label + ': ' + actual + ' is not within ' + rel + ' of ' + expected);
};
const failure = (input) => {
  try { C.analyze(input); } catch (error) { return error.message; }
  return null;
};

// ---- Constants the page turns on.
assert.equal(JSON.stringify(C.LIMITS), JSON.stringify({ height: [1, 10], width: [1, 8], bed: [0.2, 50] }));
assert.equal(JSON.stringify(C.FACTORS), JSON.stringify([2, 2.5, 3]));

// ---- The default: a 4 cm bulb at three times its height in a 3 x 1.2 m bed.
const base = C.analyze({ height: '4', width: '3', depthFactor: '3', spacingFactor: '2', bedLength: '3', bedWidth: '1.2' });
near(base.depthCm, 12, 'default depth');
near(base.spacingCm, 6, 'default spacing');
near(base.depthIn, 12 / 2.54, 'default depth in inches');
assert.equal(base.rows, 50, '50 rows along the length');
assert.equal(base.perRow, 20, '20 bulbs across the width');
assert.equal(base.totalBulbs, 1000, '1000 bulbs in the bed');
near(base.bulbsPerM2, Math.pow(100 / 6, 2), 'bulbs per square metre');
near(base.bedAreaFt2, 3.6 * 10.763910416709722, 'bed area in square feet');

// ---- The independent fixture: every golden, boundary and validation case.
const byKind = (kind) => fixture.cases.filter((testCase) => testCase.kind === kind).length;
assert.equal(fixture.cases.length, 25, 'catalog cases');
assert.equal(byKind('golden'), 6);
assert.equal(byKind('boundary'), 6);
assert.equal(byKind('validation'), 13);
for (const testCase of fixture.cases) {
  if (testCase.expectedError) {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const value = C.analyze(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (typeof expected === 'number') near(value[key], expected, testCase.name + '.' + key);
    else assert.equal(value[key], expected, testCase.name + '.' + key);
  }
  near(value.depthCm, value.bulbHeightCm * value.depthFactor, 'depth identity in ' + testCase.name);
  near(value.depthIn, value.depthCm / 2.54, 'inch identity in ' + testCase.name);
  near(value.spacingCm, value.bulbWidthCm * value.spacingFactor, 'spacing identity in ' + testCase.name);
  near(value.bulbsPerM2, Math.pow(100 / value.spacingCm, 2), 'density identity in ' + testCase.name);
  near(value.bandMaxCm, value.bandMinCm * 1.5, 'two-to-three band in ' + testCase.name);
  assert.equal(value.totalBulbs, value.rows * value.perRow, 'bulb count identity in ' + testCase.name);
  assert.ok(value.depthCm >= value.bandMinCm && value.depthCm <= value.bandMaxCm, 'depth inside the band in ' + testCase.name);
  assert.ok(value.bulbWidthCm <= value.spacingCm, 'bulbs do not overlap in ' + testCase.name);
}

// ---- Parsing: surrounding spaces are accepted, anything else is refused.
near(C.analyze({ height: ' 4 ', width: ' 3 ', depthFactor: ' 3 ', spacingFactor: ' 2 ', bedLength: ' 3 ', bedWidth: ' 1.2 ' }).depthCm, 12, 'trimmed values');
assert.match(failure({ height: '-4', width: '3', depthFactor: '3', spacingFactor: '2', bedLength: '3', bedWidth: '1.2' }), /positive number/);
assert.equal(failure({ height: '4.', width: '3', depthFactor: '3', spacingFactor: '2', bedLength: '3', bedWidth: '1.2' }), 'Bulb height must be a positive number.');

// ---- A bed narrower than one spacing yields no bulbs rather than a negative count.
const none = C.analyze({ height: '10', width: '8', depthFactor: '3', spacingFactor: '3', bedLength: '0.2', bedWidth: '0.2' });
assert.equal(none.rows, 0);
assert.equal(none.perRow, 0);
assert.equal(none.totalBulbs, 0);
assert.ok(none.bulbsPerM2 > 0, 'density stays defined');

// ---- Catalog contract.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const matches = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(matches.length, 1, 'slug must exist exactly once');
const entry = matches[0];
assert.equal(entry.name, 'Bulb Planting Depth & Spacing Calculator');
assert.equal(entry.category, 'Home & Garden');
assert.equal(entry.subcategory, 'Estimation & calculation');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.reviewedAt, null);
assert.equal(entry.listed, true);
assert.equal(entry.legacyCategory, null);
assert.equal(new Set(entry.tags).size, entry.tags.length, 'duplicate tags');
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'duplicate aliases');
assert.ok(entry.tags.includes('bulbs') && entry.tags.includes('planting-depth'), 'tags name the subject');
assert.ok(entry.method.length > 800, 'method documents the model, the limits and the caveats');
assert.equal(entry.sources.length, 2);
assert.deepEqual(entry.sources.map((source) => source.url).sort(), [
  'https://extension.umn.edu/garden-and-home/yard-and-garden/gardening-in-minnesota/planting-bulbs-tubers-and-rhizomes',
  'https://rhs.org.uk/plants/types/bulbs/planting'
]);
assert.deepEqual(entry.testCases, fixture.cases, 'the catalog cases are the fixture cases');

// ---- Page contract: shared shell, accessible controls, no runtime foreign APIs.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|WebSocket/.test(html), 'network or storage API found');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'remote script');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'remote stylesheet');
assert.ok(!/on(?:click|input|change|submit)=/i.test(html), 'inline handler');
assert.ok(!/\beval\s*\(|new\s+Function\b/.test(html), 'unsafe script evaluation');
assert.ok(html.includes('<form id="bulb-form" novalidate>'), 'form missing');
assert.ok(html.includes('type="submit"'), 'submit missing');
assert.ok(html.includes('role="alert"'), 'error announcement missing');
assert.ok(html.includes('aria-live="polite" aria-atomic="true"'), 'result region missing');
assert.ok(html.includes('/assets/app.js') && html.includes('/assets/style.css'), 'shared shell assets missing');
assert.ok(html.includes('min-height:44px'), 'controls must stay at a 44 px touch target');
assert.ok(/@media \(max-width:360px\)/.test(html), 'small-screen rule missing');
for (const [id, help] of [['height', 'height-help'], ['width', 'width-help'], ['depth-factor', 'depth-help'], ['spacing-factor', 'spacing-help'], ['bed-length', 'bed-help'], ['bed-width', 'bed-help']]) {
  assert.ok(html.includes('for="' + id + '"'), 'missing label for ' + id);
  assert.ok(html.includes('id="' + id + '"'), 'missing control ' + id);
  assert.ok(html.includes('aria-describedby="' + help + '"'), 'missing help link for ' + id);
}
for (const id of ['height-help', 'width-help', 'depth-help', 'spacing-help', 'bed-help', 'bulb-form', 'bulb-err', 'bulb-out', 'reset', 'submit']) {
  assert.ok(html.includes('id="' + id + '"'), 'missing id ' + id);
}
assert.ok(html.includes('Bulb Planting Depth &amp; Spacing Calculator'), 'page heading');

const publicCount = catalog.tools.filter((tool) => tool.listed).length;
assert.equal(catalog.tools.length, 2866, 'catalog total');
assert.equal(publicCount, 2605, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Home & Garden').length, 72, 'Home & Garden count');

console.log('bulb planting: ' + fixture.cases.length + ' catalog cases, the reference fixture, the rule identities and page contracts passed');
