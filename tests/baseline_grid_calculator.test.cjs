/* Baseline grid: the fixture is produced by a separate Decimal reference from
   the published definition (line height = font size x ratio, snapped to whole
   baseline units, never shorter than the type), the published leading example,
   the identities that follow from a whole-baseline line height, and the page
   and catalog contracts. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'baseline-grid-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* baselinegrid-core:start */';
const endMarker = '/* baselinegrid-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = BaselineGridCore;', sandbox);
const C = sandbox.module.exports;

const fixture = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/baseline_grid_vectors.json'), 'utf8'));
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
assert.equal(JSON.stringify(C.LIMITS), JSON.stringify({ fontSize: [6, 200], ratio: [1, 3], baseline: [1, 64], lines: [1, 60] }));
assert.equal(JSON.stringify(C.SNAPS), JSON.stringify(['nearest', 'up', 'down']));

// ---- Rounding: halves go up, direction is honoured, and the box never shrinks
// below the type.
assert.equal(C.stepsFor(24, 8, 'nearest', 16), 3);
assert.equal(C.stepsFor(20, 8, 'nearest', 16), 3, '2.5 baselines round up');
assert.equal(C.stepsFor(20, 8, 'up', 16), 3);
assert.equal(C.stepsFor(20, 8, 'down', 16), 2);
assert.equal(C.stepsFor(20, 8, 'down', 17), 3, 'a line box shorter than its type is refused');
assert.equal(C.stepsFor(10, 8, 'down', 10), 2, 'one baseline cannot hold 10 px type at 8 px');
assert.equal(C.stepsFor(6, 64, 'down', 6), 1, 'a 64 px unit still takes one baseline');
assert.equal(C.stepsFor(600, 1, 'nearest', 200), 600);

// ---- The default: 16 px type at 1.5 on an 8 px grid.
const r = C.analyze({ fontSize: '16', ratio: '1.5', baseline: '8', snap: 'nearest', lines: '4' });
near(r.requested, 24, 'requested line height');
near(r.lineHeight, 24, 'grid-aligned line height');
assert.equal(r.baselines, 3, '3 baselines');
near(r.ratioAchieved, 1.5, 'ratio achieved');
near(r.change, 0, 'no change');
near(r.leading, 8, 'leading');
near(r.halfLeading, 4, 'half-leading');
near(r.baselineStep, 24, 'baseline step');
near(r.blockHeight, 96, 'four lines');
assert.equal(r.snap, 'nearest');
assert.equal(r.lines, 4);

// ---- The published leading example: 10 on 12 has 2 points of leading.
const tenOnTwelve = C.analyze({ fontSize: '10', ratio: '1.2', baseline: '1', snap: 'nearest', lines: '5' });
near(tenOnTwelve.lineHeight, 12, '10 on 12');
near(tenOnTwelve.leading, 2, '2 points of leading');
near(tenOnTwelve.blockHeight, 60, 'five 12 pt lines');

// ---- Direction changes the result, not the grid.
const asked = { fontSize: '18', ratio: '1.5', baseline: '8', lines: '4' };
const down = C.analyze({ ...asked, snap: 'down' });
const up = C.analyze({ ...asked, snap: 'up' });
const nearest = C.analyze({ ...asked, snap: 'nearest' });
near(down.lineHeight, 24, 'rounded down');
near(up.lineHeight, 32, 'rounded up');
near(nearest.lineHeight, 24, 'nearest picks 24 over 32');
near(down.ratioAchieved, 4 / 3, 'down ratio');
near(up.ratioAchieved, 16 / 9, 'up ratio');
near(down.change, -3, 'down change');
near(up.change, 5, 'up change');
near(up.leading, 14, 'up leading');

// ---- A line height is always a whole number of baseline units and never
// shorter than the type.
for (const testCase of fixture.cases) {
  if (!testCase.expected) continue;
  const value = C.analyze(testCase.input);
  assert.ok(Number.isInteger(value.baselines) && value.baselines >= 1, 'whole baselines in ' + testCase.name);
  near(value.lineHeight / value.baseline, value.baselines, 'line height is whole baselines in ' + testCase.name);
  assert.ok(value.lineHeight >= value.fontSize, 'the line box holds the type in ' + testCase.name);
  near(value.leading, value.lineHeight - value.fontSize, 'leading identity in ' + testCase.name);
  near(value.halfLeading * 2, value.leading, 'half-leading identity in ' + testCase.name);
  near(value.blockHeight, value.lines * value.lineHeight, 'block height identity in ' + testCase.name);
  near(value.baselineStep, value.lineHeight, 'baseline step identity in ' + testCase.name);
}

// ---- The independent fixture: every golden, boundary and validation case.
const byKind = (kind) => fixture.cases.filter((testCase) => testCase.kind === kind).length;
assert.equal(fixture.cases.length, 35, 'catalog cases');
assert.equal(byKind('golden'), 15);
assert.equal(byKind('boundary'), 5);
assert.equal(byKind('validation'), 15);
for (const testCase of fixture.cases) {
  if (testCase.expectedError) {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const value = C.analyze(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (key === 'baselines' || key === 'lines') assert.equal(value[key], expected, testCase.name + '.' + key);
    else if (key === 'snap') assert.equal(value[key], expected, testCase.name + '.' + key);
    else near(value[key], expected, testCase.name + '.' + key);
  }
}

// ---- Parsing: surrounding spaces are accepted, anything else is refused.
near(C.analyze({ fontSize: ' 16 ', ratio: ' 1.5 ', baseline: ' 8 ', lines: ' 4 ' }).lineHeight, 24, 'trimmed values');
assert.match(failure({ fontSize: '+16', ratio: '1.5', baseline: '8', lines: '4' }), /positive number/);
assert.match(failure({ fontSize: '1e1', ratio: '1.5', baseline: '8', lines: '4' }), /positive number/);
assert.match(failure({ fontSize: '-8', ratio: '1.5', baseline: '8', lines: '4' }), /positive number/);
assert.match(failure({ fontSize: '16', ratio: '1.5', baseline: '8', snap: 'Nearest', lines: '4' }), /Rounding must be/);

// ---- Catalog contract.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const matches = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(matches.length, 1, 'slug must exist exactly once');
const entry = matches[0];
assert.equal(entry.name, 'Baseline Grid & Line-Height Calculator');
assert.equal(entry.category, 'Design');
assert.equal(entry.subcategory, 'Estimation & calculation');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.reviewedAt, null);
assert.equal(entry.listed, true);
assert.equal(entry.legacyCategory, null);
assert.equal(new Set(entry.tags).size, entry.tags.length, 'duplicate tags');
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'duplicate aliases');
assert.ok(entry.tags.includes('baseline-grid') && entry.tags.includes('line-height'), 'tags name the subject');
assert.ok(entry.method.length > 800, 'method documents the model, the limits and the caveats');
assert.equal(entry.sources.length, 2);
assert.equal(entry.sources[0].url, 'https://en.wikipedia.org/wiki/Baseline_(typography)');
assert.equal(entry.sources[1].url, 'https://en.wikipedia.org/wiki/Leading');
assert.deepEqual(entry.testCases, fixture.cases, 'the catalog cases are the fixture cases');

// ---- Page contract: shared shell, accessible controls, no runtime foreign APIs.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|WebSocket/.test(html), 'network or storage API found');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'remote script');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'remote stylesheet');
assert.ok(!/on(?:click|input|change|submit)=/i.test(html), 'inline handler');
assert.ok(!/\beval\s*\(|new\s+Function\b/.test(html), 'unsafe script evaluation');
assert.ok(html.includes('<form id="grid-form" novalidate>'), 'form missing');
assert.ok(html.includes('type="submit"'), 'submit missing');
assert.ok(html.includes('role="alert"'), 'error announcement missing');
assert.ok(html.includes('aria-live="polite" aria-atomic="true"'), 'result region missing');
assert.ok(html.includes('/assets/app.js') && html.includes('/assets/style.css'), 'shared shell assets missing');
assert.ok(html.includes('<option value="nearest" selected>'), 'nearest is the default rounding');
assert.ok(html.includes('min-height:44px'), 'controls must stay at a 44 px touch target');
assert.ok(/@media \(max-width:360px\)/.test(html), 'small-screen rule missing');
assert.ok(!/style="[^"]*width:\s*\d{3,}px/.test(html), 'fixed wide inline styles');
for (const id of ['font-size', 'ratio', 'baseline', 'snap', 'lines']) {
  assert.ok(html.includes('for="' + id + '"'), 'missing label for ' + id);
  assert.ok(html.includes('id="' + id + '"'), 'missing control ' + id);
}
for (const id of ['grid-form', 'grid-err', 'grid-out', 'reset', 'submit']) {
  assert.ok(html.includes('id="' + id + '"'), 'missing id ' + id);
}

const publicCount = catalog.tools.filter((tool) => tool.listed).length;
assert.equal(publicCount, 2456, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Design').length, 66, 'Design count');

console.log('baseline-grid: ' + fixture.cases.length + ' catalog cases, the Decimal fixture, the 10-on-12 leading example, whole-baseline identities and page contracts passed');
