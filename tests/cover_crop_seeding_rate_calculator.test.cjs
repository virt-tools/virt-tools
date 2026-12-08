/* Cover crop seeding rate: the fixture comes from an independent Fraction
   oracle built from the published PLS definition, plus the unit identities,
   a seeded property sweep and the page and catalog contracts. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'cover-crop-seeding-rate-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* covercrop-core:start */';
const endMarker = '/* covercrop-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = CoverCropCore;', sandbox);
const C = sandbox.module.exports;

const fixture = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/cover_crop_vectors.json'), 'utf8'));
const near = (actual, expected, label, relative) => {
  const rel = relative === undefined ? 1e-9 : relative;
  assert.ok(Number.isFinite(actual), label + ': ' + actual + ' is not a finite number');
  assert.ok(Math.abs(actual - expected) <= rel * Math.max(1e-12, Math.abs(expected)),
    label + ': ' + actual + ' is not within ' + rel + ' of ' + expected);
};
const failure = (input) => {
  try { C.analyze(input); } catch (error) { return error.message; }
  return null;
};

// ---- Constants the page turns on.
assert.equal(C.SQFT_PER_ACRE, 43560);
near(C.LB_PER_KG, 2.2046226218487757, 'pounds per kilogram');
assert.deepEqual(Array.from(C.LIMITS.ft2), [1, 1000000]);
assert.deepEqual(Array.from(C.LIMITS.m2), [0.1, 100000]);
assert.deepEqual(Array.from(C.LIMITS.lbac), [0.1, 1000]);
assert.deepEqual(Array.from(C.LIMITS.kgha), [0.1, 1120]);
assert.equal(C.GERM_WARN, 80);
assert.equal(C.PLS_WARN, 70);
assert.equal(C.PURITY_WARN, 95);

// ---- The default: 500 sq ft at 50 lb/ac PLS, a 98% pure, 90% viable lot.
const def = C.analyze({ areaUnit: 'ft2', area: '500', rateUnit: 'lb/ac', rate: '50', purity: '98', germination: '90' });
near(def.plsPercent, 88.2, 'default PLS');
near(def.plsFraction, 0.882, 'default fraction');
near(def.bulkRate, 50 / 0.882, 'default bulk rate');
near(def.totalBulk, 50 / 0.882 * 500 / 43560, 'default total');
near(def.acres, 500 / 43560, 'default acres');
assert.deepEqual(Array.from(def.warnings), []);
assert.equal(def.areaUnit, 'ft2');
assert.equal(def.rateUnit, 'lb/ac');

// ---- Definitions hold for every case with an expectation.
for (const testCase of fixture.cases) {
  if (!testCase.expected) continue;
  const value = C.analyze(testCase.input);
  near(value.plsPercent, value.purity * value.germination / 100, 'PLS identity in ' + testCase.name);
  near(value.bulkRate, value.rate / (value.plsPercent / 100), 'bulk rate identity in ' + testCase.name);
  near(value.pureLive, value.totalBulk * value.plsFraction, 'pure live share in ' + testCase.name);
  assert.ok(value.bulkRate >= value.rate - 1e-12, 'bulk never under the PLS rate in ' + testCase.name);
  assert.ok(value.totalBulk > 0, 'positive seed weight in ' + testCase.name);
  assert.ok(value.plsPercent >= 0.01 && value.plsPercent <= 100, 'PLS stays a percentage in ' + testCase.name);
  near(value.acres * 43560, value.areaUnit === 'ft2' ? value.area : value.area * 10.763910416709722, 'area bridge in ' + testCase.name);
  near(value.hectares * 10000, value.acres * 4046.8564224, 'hectare bridge in ' + testCase.name);
}

// ---- The independent fixture: every golden, boundary and validation case.
const byKind = (kind) => fixture.cases.filter((testCase) => testCase.kind === kind).length;
assert.equal(fixture.cases.length, 40, 'catalog cases');
assert.equal(byKind('golden'), 10, 'golden cases');
assert.equal(byKind('boundary'), 10, 'boundary cases');
assert.equal(byKind('validation'), 20, 'validation cases');
for (const testCase of fixture.cases) {
  if (!testCase.expected) {
    const message = failure(testCase.input);
    assert.ok(message, 'expected a refusal for ' + testCase.name);
    assert.equal(message, testCase.error, 'refusal wording for ' + testCase.name);
    continue;
  }
  const value = C.analyze(testCase.input);
  const e = testCase.expected;
  for (const key of ['plsPercent', 'plsFraction', 'bulkRate', 'bulkRateLbAc', 'totalBulk', 'totalBulkLb', 'totalBulkOther', 'pureLive', 'acres', 'hectares', 'rateLbAc']) {
    near(value[key], e[key], key + ' in ' + testCase.name);
  }
  assert.equal(value.areaUnit, e.areaUnit, 'area unit in ' + testCase.name);
  assert.equal(value.rateUnit, e.rateUnit, 'rate unit in ' + testCase.name);
  assert.deepEqual(Array.from(value.warnings), e.warnings, 'warnings in ' + testCase.name);
}

// ---- Same physical plot and rate in both unit systems.
const imperial = C.analyze({ areaUnit: 'ft2', area: '43560', rateUnit: 'lb/ac', rate: '112', purity: '92', germination: '80' });
const metric = C.analyze({ areaUnit: 'm2', area: '4046.8564224', rateUnit: 'lb/ac', rate: '112', purity: '92', germination: '80' });
near(metric.totalBulkLb, imperial.totalBulkLb, 'one acre in metres and feet');
const metricRate = C.analyze({ areaUnit: 'ft2', area: '43560', rateUnit: 'kg/ha', rate: String(112 / (C.LB_PER_KG * 4046.8564224 / 10000)), purity: '92', germination: '80' });
near(metricRate.totalBulkLb, imperial.totalBulkLb, 'the same rate in kg/ha and lb/ac');
near(imperial.totalBulkOther, imperial.totalBulkLb / C.LB_PER_KG, 'kilogram companion');

// ---- Seeded property sweep: 300 draws inside the accepted ranges.
let state = 20261208;
const next = () => {
  state = (state * 1103515245 + 12345) % 2147483648;
  return state / 2147483648;
};
for (let i = 0; i < 300; i += 1) {
  const metricArea = next() < 0.5;
  const metricRate = next() < 0.5;
  const area = metricArea
    ? 0.1 + Math.round(next() * 99999.9 * 1000) / 1000
    : 1 + Math.round(next() * 999999 * 100) / 100;
  const rate = metricRate
    ? 0.1 + Math.round(next() * 1119.9 * 100) / 100
    : 0.1 + Math.round(next() * 999.9 * 100) / 100;
  const purity = 1 + Math.round(next() * 99 * 10) / 10;
  const germ = 1 + Math.round(next() * 99 * 10) / 10;
  const value = C.analyze({
    areaUnit: metricArea ? 'm2' : 'ft2',
    area: String(area),
    rateUnit: metricRate ? 'kg/ha' : 'lb/ac',
    rate: String(rate),
    purity: String(purity),
    germination: String(germ)
  });
  near(value.plsPercent, purity * germ / 100, 'sweep PLS ' + i);
  near(value.bulkRate * value.plsFraction, value.rate, 'sweep bulk ' + i, 1e-8);
  near(value.pureLive, value.totalBulk * value.plsFraction, 'sweep share ' + i, 1e-8);
  assert.ok(value.totalBulk > 0 && Number.isFinite(value.totalBulk), 'sweep total ' + i);
  assert.ok(value.totalBulkOther > 0, 'sweep companion ' + i);
  assert.equal(value.warnings.some((line) => /^Germination is below 80%/.test(line)), germ < 80, 'sweep germination warning ' + i);
  assert.equal(value.warnings.some((line) => /^Pure live seed is under 70%/.test(line)), value.plsPercent < 70, 'sweep PLS warning ' + i);
  assert.equal(value.warnings.some((line) => /^Purity is below 95%/.test(line)), purity < 95, 'sweep purity warning ' + i);
}

// ---- Exact refusals for the corners of the ranges.
assert.equal(failure({ area: '1', rate: '0.1', purity: '1', germination: '1' }), null);
assert.equal(failure({ areaUnit: 'm2', area: '100000', rateUnit: 'kg/ha', rate: '1120', purity: '100', germination: '100' }), null);
assert.equal(failure({ area: '0.999', rate: '50', purity: '98', germination: '90' }), 'Plot area must be between 1 and 1000000 sq ft.');
assert.equal(failure({ area: '500', rate: '50', purity: '0', germination: '90' }), 'Purity must be between 1 and 100 %.');
assert.equal(failure({ area: '500', rate: '50', purity: '98', germination: '90.0.0' }), 'Germination must be a non-negative number.');

// ---- Catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(entry.name, 'Cover Crop Seeding Rate & PLS Calculator');
assert.equal(entry.category, 'Home & Garden');
assert.equal(entry.subcategory, 'Estimation & calculation');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.reviewedAt, null);
assert.equal(entry.listed, true);
assert.equal(entry.legacyCategory, null);
assert.equal(entry.icon, '\uD83C\uDF31');
assert.ok(new Set(entry.tags).size === entry.tags.length, 'duplicate tags');
assert.ok(new Set(entry.aliases).size === entry.aliases.length, 'duplicate aliases');
assert.ok(entry.tags.includes('pure-live-seed') && entry.tags.includes('cover-crop'), 'tags name the subject');
assert.ok(entry.aliases.includes('PLS Calculator'), 'the common alias is present');
assert.ok(entry.method.length > 800, 'method documents the model, the limits and the caveats');
assert.equal(entry.sources.length, 2);
assert.equal(entry.sources[0].url, 'https://extension.psu.edu/calculating-the-price-of-pure-live-seed');
assert.equal(entry.sources[1].url, 'https://extension.psu.edu/cover-crop-seeding-rates');
assert.deepEqual(entry.testCases, fixture.cases, 'the catalog cases are the fixture cases');
assert.ok(entry.description.length > 80 && entry.description.length < 220, 'description stays short');

// ---- Page contract: shared shell, accessible controls, no runtime foreign APIs.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|WebSocket/.test(html), 'network or storage API found');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'remote script');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'remote stylesheet');
assert.ok(!/on(?:click|input|change|submit)=/i.test(html), 'inline handler');
assert.ok(!/\beval\s*\(|new\s+Function\b/.test(html), 'unsafe script evaluation');
assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML/.test(html), 'HTML string sinks');
assert.ok(html.includes('<form id="cc-form" novalidate>'), 'form missing');
assert.ok(html.includes('type="submit"'), 'submit missing');
assert.ok(html.includes('role="alert"'), 'error announcement missing');
assert.ok(html.includes('aria-live="polite" aria-atomic="true"'), 'result region missing');
assert.ok(html.includes('/assets/app.js') && html.includes('/assets/style.css'), 'shared shell assets missing');
assert.ok(html.includes('min-height:44px'), 'controls must stay at a 44 px touch target');
assert.ok(/@media \(max-width:360px\)/.test(html), 'small-screen rule missing');
assert.ok(html.includes('createElementNS'), 'the bar is built with DOM nodes');
for (const id of ['area-unit', 'area', 'rate-unit', 'rate', 'purity', 'germination']) {
  assert.ok(html.includes('for="' + id + '"'), 'missing label for ' + id);
  assert.ok(html.includes('id="' + id + '"'), 'missing control ' + id);
}
for (const id of ['cc-form', 'cc-err', 'cc-out', 'reset', 'submit']) {
  assert.ok(html.includes('id="' + id + '"'), 'missing id ' + id);
}
assert.ok(html.includes('0.892 lb/ac'), 'the unit bridge is stated');

const publicCount = catalog.tools.filter((tool) => tool.listed).length;
assert.equal(catalog.tools.length, 2814, 'catalog total');
assert.equal(publicCount, 2553, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Home & Garden').length, 70, 'Home & Garden count');

console.log('cover-crop-seeding: ' + fixture.cases.length + ' catalog cases, the Fraction fixture, the unit identities, 300 seeded draws and the page contracts passed');
