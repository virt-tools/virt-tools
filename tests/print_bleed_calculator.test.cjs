/* Print bleed: the fixture comes from an independent Fraction oracle built
   from the printed definition, plus the box identities, unit equivalence,
   seeded properties and the page and catalog contracts. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'print-bleed-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* printbleed-core:start */';
const endMarker = '/* printbleed-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = PrintBleedCore;', sandbox);
const C = sandbox.module.exports;

const fixture = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/print_bleed_vectors.json'), 'utf8'));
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
assert.equal(C.LIMITS.mm.trim[0], 10);
assert.equal(C.LIMITS.mm.trim[1], 3000);
assert.equal(C.LIMITS.mm.bleed[0], 0);
assert.equal(C.LIMITS.mm.bleed[1], 25);
assert.equal(C.LIMITS.mm.safety[1], 50);
assert.equal(C.LIMITS.in.trim[0], 0.5);
assert.equal(C.LIMITS.in.trim[1], 118);
assert.equal(C.LIMITS.in.bleed[1], 1);
assert.equal(C.LIMITS.in.safety[1], 2);
assert.deepEqual(Array.from(C.DPI_RANGE), [72, 1200]);
assert.deepEqual(Array.from(C.BLEED_BAND), [2, 6.35]);
assert.equal(C.SAFETY_SOFT, 3);

// ---- The default: A4, 3 mm bleed, 5 mm safety, 300 DPI.
const a4 = C.analyze({ unit: 'mm', dpi: '300', trimW: '210', trimH: '297', bleed: '3', safety: '5' });
near(a4.mediaW, 216, 'canvas width');
near(a4.mediaH, 303, 'canvas height');
near(a4.safeW, 200, 'safe width');
near(a4.safeH, 287, 'safe height');
assert.equal(a4.mediaPxW, 2552, 'canvas pixels round up');
assert.equal(a4.mediaPxH, 3579);
assert.equal(a4.trimPxW, 2480, '2480.31 trim pixels round to 2480');
assert.equal(a4.trimPxH, 3508);
assert.equal(a4.safePxW, 2362, '2362.20 safe pixels round down');
assert.equal(a4.safePxH, 3389);
assert.equal(a4.bleedPx, 36, '35.43 bleed pixels round up');
near(a4.areaGrowth, (216 * 303 / (210 * 297) - 1) * 100, 'area growth');
assert.equal(a4.unit, 'mm');
assert.equal(a4.dpi, 300);
assert.deepEqual(Array.from(a4.warnings), []);

// ---- Box identities hold for every case with an expectation.
for (const testCase of fixture.cases) {
  if (!testCase.expected) continue;
  const value = C.analyze(testCase.input);
  const e = testCase.expected;
  near(value.mediaW, value.trimW + 2 * value.bleed, 'canvas identity in ' + testCase.name);
  near(value.mediaH, value.trimH + 2 * value.bleed, 'canvas height identity in ' + testCase.name);
  near(value.safeW, value.trimW - 2 * value.safety, 'safe identity in ' + testCase.name);
  near(value.safeH, value.trimH - 2 * value.safety, 'safe height identity in ' + testCase.name);
  near(value.areaGrowth, (value.mediaW * value.mediaH / (value.trimW * value.trimH) - 1) * 100, 'growth identity in ' + testCase.name);
  assert.ok(value.mediaPxW >= value.trimPxW && value.trimPxW >= value.safePxW, 'pixel nesting in ' + testCase.name);
  assert.ok(e.safePxW >= 0 && e.safePxH >= 0, 'safe pixels never negative in ' + testCase.name);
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
  for (const key of ['mediaW', 'mediaH', 'safeW', 'safeH', 'areaGrowth']) near(value[key], e[key], key + ' in ' + testCase.name);
  for (const key of ['mediaPxW', 'mediaPxH', 'trimPxW', 'trimPxH', 'safePxW', 'safePxH', 'bleedPx']) {
    assert.equal(value[key], e[key], key + ' in ' + testCase.name);
  }
  assert.equal(value.unit, e.unit, 'unit in ' + testCase.name);
  assert.equal(value.dpi, e.dpi, 'dpi in ' + testCase.name);
  assert.deepEqual(Array.from(value.warnings), e.warnings, 'warnings in ' + testCase.name);
}

// ---- Same physical page in both units gives the same pixels.
const mmPage = C.analyze({ unit: 'mm', dpi: '300', trimW: '215.9', trimH: '279.4', bleed: '3.175', safety: '6.35' });
const inPage = C.analyze({ unit: 'in', dpi: '300', trimW: '8.5', trimH: '11', bleed: '0.125', safety: '0.25' });
assert.equal(mmPage.mediaPxW, inPage.mediaPxW, 'width pixels agree across units');
assert.equal(mmPage.mediaPxH, inPage.mediaPxH, 'height pixels agree across units');
assert.equal(mmPage.safePxW, inPage.safePxW, 'safe width pixels agree across units');
assert.equal(mmPage.safePxH, inPage.safePxH, 'safe height pixels agree across units');
assert.equal(mmPage.bleedPx, inPage.bleedPx, 'bleed pixels agree across units');

// ---- Seeded property sweep: 300 draws inside the accepted ranges.
let state = 20261208;
const next = () => {
  state = (state * 1103515245 + 12345) % 2147483648;
  return state / 2147483648;
};
for (let i = 0; i < 300; i += 1) {
  const trimW = 10 + Math.round(next() * 2990 * 100) / 100;
  const trimH = 10 + Math.round(next() * 2990 * 100) / 100;
  const maxSafety = Math.min(50, Math.min(trimW, trimH) / 2 - 0.01);
  const safety = maxSafety <= 0 ? 0 : Math.round(next() * maxSafety * 100) / 100;
  const bleed = Math.round(next() * 25 * 100) / 100;
  const dpi = 72 + Math.floor(next() * 1129);
  const value = C.analyze({ unit: 'mm', dpi: String(dpi), trimW: String(trimW), trimH: String(trimH), bleed: String(bleed), safety: String(safety) });
  near(value.mediaW, trimW + 2 * bleed, 'sweep canvas ' + i);
  near(value.safeW, trimW - 2 * safety, 'sweep safe ' + i);
  assert.ok(value.safeW > 0 && value.safeH > 0, 'sweep leaves a safe area ' + i);
  assert.ok(value.mediaPxW >= value.trimPxW && value.trimPxW >= value.safePxW, 'sweep nesting ' + i);
  assert.ok(Math.abs((value.mediaPxW - value.trimPxW) - 2 * value.bleedPx) <= 2, 'sweep bleed band ' + i);
  assert.ok(value.areaGrowth >= 0, 'sweep growth is never negative ' + i);
  assert.equal(value.warnings.some((line) => /^No bleed/.test(line)), bleed === 0, 'sweep no-bleed warning ' + i);
  assert.equal(value.warnings.some((line) => /safety margin under 3 mm/.test(line)), safety < 3, 'sweep safety warning ' + i);
  assert.ok(value.mediaPxW > 0 && value.mediaPxH > 0, 'sweep positive pixels ' + i);
}

// ---- Exact refusals for the corners of the ranges.
assert.equal(failure({ unit: 'mm', dpi: '300', trimW: '210', trimH: '297', bleed: '3', safety: '5' }), null);
assert.equal(failure({ unit: 'mm', dpi: '300', trimW: '210', trimH: '297', bleed: '0', safety: '0' }), null);
assert.equal(failure({ unit: 'in', dpi: '1200', trimW: '0.5', trimH: '0.5', bleed: '1', safety: '0.24' }), null);
assert.equal(failure({ unit: 'mm', dpi: '300', trimW: '100', trimH: '297', bleed: '3', safety: '50' }), 'The safety margin must leave a positive safe area.');
assert.equal(failure({ unit: 'mm', dpi: '300', trimW: '210', trimH: '297', bleed: '3.5.1', safety: '5' }), 'Bleed must be a non-negative number.');

// ---- Catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(entry.name, 'Print Bleed & Safe Area Calculator');
assert.equal(entry.category, 'Design');
assert.equal(entry.subcategory, 'Planning');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.reviewedAt, null);
assert.equal(entry.listed, true);
assert.equal(entry.legacyCategory, null);
assert.equal(entry.icon, '\uD83D\uDDA8\uFE0F');
assert.ok(new Set(entry.tags).size === entry.tags.length, 'duplicate tags');
assert.ok(new Set(entry.aliases).size === entry.aliases.length, 'duplicate aliases');
assert.ok(entry.tags.includes('bleed') && entry.tags.includes('print-production'), 'tags name the subject');
assert.ok(entry.aliases.includes('Bleed Calculator'), 'the common alias is present');
assert.ok(entry.method.length > 800, 'method documents the model, the limits and the caveats');
assert.equal(entry.sources.length, 2);
assert.equal(entry.sources[0].url, 'https://en.wikipedia.org/wiki/Bleed_(printing)');
assert.equal(entry.sources[1].url, 'https://en.wikipedia.org/wiki/ISO_216');
assert.deepEqual(entry.testCases, fixture.cases, 'the catalog cases are the fixture cases');
assert.ok(entry.description.length > 80 && entry.description.length < 220, 'description stays short');

// ---- Page contract: shared shell, accessible controls, no runtime foreign APIs.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|WebSocket/.test(html), 'network or storage API found');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'remote script');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'remote stylesheet');
assert.ok(!/on(?:click|input|change|submit)=/i.test(html), 'inline handler');
assert.ok(!/\beval\s*\(|new\s+Function\b/.test(html), 'unsafe script evaluation');
assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML/.test(html), 'HTML string sinks');
assert.ok(html.includes('<form id="bleed-form" novalidate>'), 'form missing');
assert.ok(html.includes('type="submit"'), 'submit missing');
assert.ok(html.includes('role="alert"'), 'error announcement missing');
assert.ok(html.includes('aria-live="polite" aria-atomic="true"'), 'result region missing');
assert.ok(html.includes('/assets/app.js') && html.includes('/assets/style.css'), 'shared shell assets missing');
assert.ok(html.includes('min-height:44px'), 'controls must stay at a 44 px touch target');
assert.ok(/@media \(max-width:360px\)/.test(html), 'small-screen rule missing');
assert.ok(html.includes('createElementNS'), 'the diagram is built with DOM nodes');
for (const id of ['preset', 'unit', 'dpi', 'trim-w', 'trim-h', 'bleed', 'safety']) {
  assert.ok(html.includes('for="' + id + '"'), 'missing label for ' + id);
  assert.ok(html.includes('id="' + id + '"'), 'missing control ' + id);
}
for (const id of ['bleed-form', 'bleed-err', 'bleed-out', 'reset', 'submit']) {
  assert.ok(html.includes('id="' + id + '"'), 'missing id ' + id);
}
assert.equal((html.match(/<option value="\d/g) || []).length, 7, 'seven paper presets');
assert.ok(html.includes('1 in = 25.4 mm') || html.includes('25.4'), 'the unit bridge is stated');

const publicCount = catalog.tools.filter((tool) => tool.listed).length;
assert.equal(catalog.tools.length, 2812, 'catalog total');
assert.equal(publicCount, 2551, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Design').length, 70, 'Design count');

console.log('print-bleed: ' + fixture.cases.length + ' catalog cases, the Fraction fixture, the box identities, 300 seeded draws and the page contracts passed');
