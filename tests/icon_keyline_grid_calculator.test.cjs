/* Icon keyline grid: the fixture is produced by a separate Decimal reference
   from Material Design's published grid (24 dp grid, 20 dp live area, 2 dp
   padding, 20 x 16 and 16 x 20 dp keylines), the scale identity, the boundary
   rules for the live area and the page and catalog contracts. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'icon-keyline-grid-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* iconkeyline-core:start */';
const endMarker = '/* iconkeyline-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = IconKeylineCore;', sandbox);
const C = sandbox.module.exports;

const fixture = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/icon_keyline_grid_vectors.json'), 'utf8'));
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
const input = (grid, padding, stroke, radius) => ({ grid, padding, stroke, radius });

// ---- Constants the page turns on.
assert.equal(JSON.stringify(C.LIMITS), JSON.stringify({ grid: [16, 128], padding: [0, 24], stroke: [0.5, 8], radius: [0, 8] }));
assert.equal(C.RECT_RATIO, 0.8);
assert.equal(C.REFERENCE_GRID, 24);
assert.equal(C.MIN_LIVE, 8);

// ---- Material's published standard layout: 24 dp grid, 20 dp live area.
const standard = C.analyze(input('24', '2', '2', '2'));
near(standard.live, 20, 'live area');
near(standard.liveArea, 400, 'live area squared');
near(standard.squareWidth, 20, 'square width');
near(standard.circleDiameter, 20, 'circle diameter');
near(standard.verticalWidth, 16, 'vertical rectangle width');
near(standard.verticalHeight, 20, 'vertical rectangle height');
near(standard.horizontalWidth, 20, 'horizontal rectangle width');
near(standard.horizontalHeight, 16, 'horizontal rectangle height');
near(standard.strokeShare, 100 / 12, 'stroke share of the grid');
near(standard.strokeOfLive, 10, 'stroke share of the live area');
near(standard.radiusMax, 4, 'radius guidance at the reference size');
assert.equal(standard.radiusAboveGuidance, false);
assert.equal(standard.layout, 'standard');

// ---- The keyline identities hold at any size.
for (const [grid, padding] of [['16', '0'], ['20', '2'], ['30', '3'], ['48', '4'], ['128', '8']]) {
  const r = C.analyze(input(grid, padding, '2', '2'));
  near(r.live, Number(grid) - 2 * Number(padding), 'live ' + grid);
  near(r.squareWidth, r.live, 'square identity ' + grid);
  near(r.squareHeight, r.live, 'square height identity ' + grid);
  near(r.circleDiameter, r.live, 'circle identity ' + grid);
  near(r.verticalWidth, r.live * 0.8, 'vertical width identity ' + grid);
  near(r.verticalHeight, r.live, 'vertical height identity ' + grid);
  near(r.horizontalWidth, r.live, 'horizontal width identity ' + grid);
  near(r.horizontalHeight, r.live * 0.8, 'horizontal height identity ' + grid);
}

// ---- Scaling: the 48 dp optical size is the 24 dp layout at twice the scale.
const optical = C.analyze(input('48', '4', '4', '4'));
near(optical.scale, 2, 'scale at 48 dp');
near(optical.live, standard.live * 2, 'scaled live area');
near(optical.verticalWidth, standard.verticalWidth * 2, 'scaled keyline');
near(optical.strokeShare, standard.strokeShare, 'stroke share is scale invariant');
near(optical.radiusMax, standard.radiusMax * 2, 'radius guidance scales');

// ---- Dense grid: Material's 20 dp grid with a 16 dp live area.
const dense = C.analyze(input('20', '2', '2', '2'));
near(dense.live, 16, 'dense live area');
near(dense.verticalWidth, 12.8, 'dense vertical rectangle');
assert.equal(dense.layout, 'dense');

// ---- The catalog cases (goldens, boundaries and every refusal).
const byKind = (kind) => fixture.cases.filter((testCase) => testCase.kind === kind).length;
assert.equal(fixture.cases.length, 26, 'catalog cases');
assert.equal(byKind('golden'), 6);
assert.equal(byKind('boundary'), 4);
assert.equal(byKind('validation'), 16);
for (const testCase of fixture.cases) {
  if (testCase.expectedError) {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const value = C.analyze(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (key === 'layout') assert.equal(value.layout, expected, testCase.name + '.' + key);
    else if (key === 'radiusAboveGuidance') assert.equal(value.radiusAboveGuidance, expected, testCase.name + '.' + key);
    else near(value[key], expected, testCase.name + '.' + key);
  }
}

// ---- Parsing: surrounding spaces are accepted, anything else is refused.
near(C.analyze(input(' 24 ', ' 2 ', ' 2 ', ' 2 ')).live, 20, 'trimmed values');
for (const bad of ['+16', '1e1', '16px', 'sixteen']) {
  assert.match(failure(input(bad, '2', '2', '2')), /must be a number/, bad);
}
assert.match(failure(input('16', '2', '2', '')), /Corner radius is required/);

// ---- Guidance flag turns over at the scaled 4 dp limit.
assert.equal(C.analyze(input('24', '2', '2', '4')).radiusAboveGuidance, false);
assert.equal(C.analyze(input('24', '2', '2', '4.1')).radiusAboveGuidance, true);

// ---- Catalog contract.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const matches = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(matches.length, 1, 'slug must exist exactly once');
const entry = matches[0];
assert.equal(entry.name, 'Icon Keyline Grid Calculator');
assert.equal(entry.category, 'Design');
assert.equal(entry.subcategory, 'Estimation & calculation');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.reviewedAt, null);
assert.equal(entry.listed, true);
assert.equal(entry.legacyCategory, null);
assert.equal(new Set(entry.tags).size, entry.tags.length, 'duplicate tags');
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'duplicate aliases');
assert.ok(entry.tags.includes('keyline') && entry.tags.includes('icon-grid'), 'tags name the subject');
assert.ok(entry.method.length > 800, 'method documents the model, the limits and the caveats');
assert.equal(entry.sources.length, 2);
assert.equal(entry.sources[0].url, 'https://m3.material.io/styles/icons/designing-icons');
assert.equal(entry.sources[1].url, 'https://m2.material.io/design/iconography/system-icons.html');
assert.deepEqual(entry.testCases, fixture.cases, 'the catalog cases are the fixture cases');

// ---- Page contract: shared shell, accessible controls, no runtime foreign APIs.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|WebSocket/.test(html), 'network or storage API found');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'remote script');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'remote stylesheet');
assert.ok(!/on(?:click|input|change|submit)=/i.test(html), 'inline handler');
assert.ok(!/\beval\s*\(|new\s+Function\b/.test(html), 'unsafe script evaluation');
assert.ok(html.includes('<form id="keyline-form" novalidate>'), 'form missing');
assert.ok(html.includes('type="submit"'), 'submit missing');
assert.ok(html.includes('role="alert"'), 'error announcement missing');
assert.ok(html.includes('aria-live="polite" aria-atomic="true"'), 'result region missing');
assert.ok(html.includes('/assets/app.js') && html.includes('/assets/style.css'), 'shared shell assets missing');
assert.ok(html.includes('min-height:44px'), 'controls must stay at a 44 px touch target');
assert.ok(/@media \(max-width:360px\)/.test(html), 'small-screen rule missing');
assert.ok(!/style="[^"]*width:\s*\d{3,}px/.test(html), 'fixed wide inline styles');
for (const id of ['grid', 'padding', 'stroke', 'radius']) {
  assert.ok(html.includes('for="' + id + '"'), 'missing label for ' + id);
  assert.ok(html.includes('id="' + id + '"'), 'missing control ' + id);
}
for (const id of ['keyline-form', 'keyline-err', 'keyline-out', 'reset', 'submit', 'download', 'preview', 'preset-24', 'preset-20', 'preset-48']) {
  assert.ok(html.includes('id="' + id + '"'), 'missing id ' + id);
}
assert.ok(html.includes('viewBox'), 'preview SVG missing');
assert.ok(html.includes('Download SVG template'), 'download control missing');

const publicCount = catalog.tools.filter((tool) => tool.listed).length;
assert.equal(publicCount, 2630, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Design').length, 73, 'Design count');

console.log('icon-keyline: ' + fixture.cases.length + ' catalog cases, the Decimal fixture, the 24 dp published layout, scale and keyline identities and page contracts passed');
