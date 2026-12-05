/* Picture hanging planner: the fixture is produced by an exact Fraction reference
   from the hanging geometry (hook = centre + half the frame height - drop, a row
   treated as one picture), the identities that follow from it, the parsing
   contract, and the page and catalogue contracts. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'picture-hanging-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* picturehanging-core:start */';
const endMarker = '/* picturehanging-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = PictureHangingCore;', sandbox);
const C = sandbox.module.exports;

const fixture = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/picture_hanging_vectors.json'), 'utf8'));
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
assert.equal(JSON.stringify(C.UNITS), JSON.stringify(['in', 'cm']));
assert.equal(JSON.stringify(C.LIMITS), JSON.stringify({ height: [1, 240], width: [1, 240], center: [12, 120], gap: [0, 60], count: [1, 8] }));
near(C.CM_PER_IN, 2.54, 'an inch is exactly 2.54 centimetres');

// ---- Unit conversion: centimetres go through the exact 2.54 factor.
near(C.toInches(2.54, 'cm'), 1, 'one inch in centimetres');
near(C.toInches(24, 'in'), 24, 'inches stand');
assert.match(failure({ height: '24', width: '18', center: '57', drop: '3', count: '1', gap: '3', unit: 'ft' }), /Unit must be/);

// ---- The default: a 24 x 18 in frame centred at 57 in with a 3 in drop.
const r = C.analyze({ height: '24', width: '18', center: '57', drop: '3', count: '1', gap: '3', unit: 'in' });
near(r.half, 12, 'half the frame height');
near(r.top, 69, 'frame top');
near(r.bottom, 45, 'frame bottom');
near(r.hook, 66, 'hook height');
near(r.rowWidth, 18, 'row width');
near(r.twoHookSpacing, 6, 'a third of the frame width');
assert.equal(r.count, 1, 'one frame');
assert.equal(r.hookBelowCenter, false, 'the hook is above the centre');
assert.equal(r.centers.length, 1, 'one centre');
near(r.centers[0], 0, 'a single frame sits on the row centre');

// ---- A drop deeper than half the height puts the hook below the centre line.
const low = C.analyze({ height: '24', width: '18', center: '57', drop: '14', count: '1', gap: '3', unit: 'in' });
near(low.hook, 55, 'hook below the centre');
assert.equal(low.hookBelowCenter, true, 'the page flags a hook below the centre');

// ---- Identities: every case follows from the geometry, not from the page's own output.
for (const testCase of fixture.cases) {
  if (testCase.expectedError) continue;
  const value = C.analyze(testCase.input);
  near(value.top - value.bottom, value.height, 'top to bottom is the frame height in ' + testCase.name);
  near(value.top - value.drop, value.hook, 'the hook is the drop below the top in ' + testCase.name);
  near(value.center, (value.top + value.bottom) / 2, 'the centre is midway in ' + testCase.name);
  near(value.rowWidth, value.count * value.width + (value.count - 1) * value.gap, 'row width in ' + testCase.name);
  assert.equal(value.centers.length, value.count, 'one centre per frame in ' + testCase.name);
  assert.equal(value.edges.length, value.count, 'one edge pair per frame in ' + testCase.name);
  near(value.edges[0].left, -value.rowWidth / 2, 'the row starts at its left edge in ' + testCase.name);
  near(value.edges[value.count - 1].right, value.rowWidth / 2, 'the row ends at its right edge in ' + testCase.name);
  for (let i = 0; i < value.count; i += 1) {
    near(value.edges[i].right - value.edges[i].left, value.width, 'frame width in ' + testCase.name);
    if (i > 0) near(value.edges[i].left - value.edges[i - 1].right, value.gap, 'gap held in ' + testCase.name);
  }
}

// ---- The exact fixture: every golden, boundary and validation case.
const byKind = (kind) => fixture.cases.filter((testCase) => testCase.kind === kind).length;
assert.equal(fixture.cases.length, 34, 'catalog cases');
assert.equal(byKind('golden'), 18, 'golden cases');
assert.equal(byKind('boundary'), 5, 'boundary cases');
assert.equal(byKind('validation'), 11, 'validation cases');
for (const testCase of fixture.cases) {
  if (testCase.expectedError) {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const value = C.analyze(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (key === 'count' || key === 'hookBelowCenter') assert.equal(value[key], expected, testCase.name + '.' + key);
    else if (key === 'centers') {
      assert.equal(value[key].length, expected.length, testCase.name + '.centers length');
      expected.forEach((center, i) => near(value[key][i], center, testCase.name + '.centers[' + i + ']'));
    } else if (key === 'edges') {
      assert.equal(value[key].length, expected.length, testCase.name + '.edges length');
      expected.forEach((edge, i) => {
        near(value[key][i].left, edge.left, testCase.name + '.edges[' + i + '].left');
        near(value[key][i].right, edge.right, testCase.name + '.edges[' + i + '].right');
      });
    } else near(value[key], expected, testCase.name + '.' + key);
  }
}

// ---- Parsing: surrounding spaces and a leading dot are accepted, exponents, a plus
// sign and a comma decimal are not, and the count must be a whole number.
near(C.analyze({ height: ' 24 ', width: ' 18 ', center: ' 57 ', drop: ' 3 ', count: ' 1 ', gap: ' 3 ', unit: 'in' }).hook, 66, 'trimmed values');
near(C.analyze({ height: '24', width: '18', center: '57', drop: '.5', count: '1', gap: '3', unit: 'in' }).drop, 0.5, 'leading dot');
assert.match(failure({ height: '24', width: '18', center: '57', drop: '+3', count: '1', gap: '3', unit: 'in' }), /Hanger drop must be a number/);
assert.match(failure({ height: '24', width: '18', center: '57', drop: '3e0', count: '1', gap: '3', unit: 'in' }), /Hanger drop must be a number/);
assert.match(failure({ height: '24', width: '18', center: '57', drop: '3,5', count: '1', gap: '3', unit: 'in' }), /Hanger drop must be a number/);
assert.match(failure({ height: '-24', width: '18', center: '57', drop: '3', count: '1', gap: '3', unit: 'in' }), /Frame height must be a positive number/);
assert.equal(C.analyze({ height: '24', width: '18', center: '57', drop: '0', count: '1', gap: '0', unit: 'in' }).drop, 0, 'a zero drop is accepted');

// ---- Catalog contract.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const matches = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(matches.length, 1, 'slug must exist exactly once');
const entry = matches[0];
assert.equal(entry.name, 'Picture Hanging Height & Gallery Wall Planner');
assert.equal(entry.category, 'Home & Garden');
assert.equal(entry.subcategory, 'Planning');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.reviewedAt, null);
assert.equal(entry.listed, true);
assert.equal(entry.legacyCategory, null);
assert.equal(new Set(entry.tags).size, entry.tags.length, 'duplicate tags');
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'duplicate aliases');
assert.ok(entry.tags.includes('picture-hanging') && entry.tags.includes('gallery-wall'), 'tags name the subject');
assert.ok(entry.method.length > 800, 'method documents the model, the units and the caveats');
assert.equal(entry.sources.length, 2);
assert.equal(entry.sources[0].url, 'https://theartscommission.org/assets/the-arts-commission-x-tma_hanging-artwork-slides.pdf');
assert.equal(entry.sources[1].url, 'https://www.uwindsor.ca/soca/sites/uwindsor.ca.soca/files/gallery_handbook_201920.pdf');
assert.ok(/57/.test(entry.sources[0].title), 'the centre line is cited');
assert.deepEqual(entry.testCases, fixture.cases, 'the catalog cases are the fixture cases');

// ---- Page contract: shared shell, accessible controls, no runtime foreign APIs.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|WebSocket/.test(html), 'network or storage API found');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'remote script');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'remote stylesheet');
assert.ok(!/on(?:click|input|change|submit)=/i.test(html), 'inline handler');
assert.ok(!/\beval\s*\(|new\s+Function\b/.test(html), 'unsafe script evaluation');
assert.ok(html.includes('<form id="hp-form" novalidate>'), 'form missing');
assert.ok(html.includes('type="submit"'), 'submit missing');
assert.ok(html.includes('role="alert"'), 'error announcement missing');
assert.ok(html.includes('aria-live="polite" aria-atomic="true"'), 'result region missing');
assert.ok(html.includes('/assets/app.js') && html.includes('/assets/style.css'), 'shared shell assets missing');
assert.ok(html.includes('<option value="in" selected>'), 'inches are the default unit');
assert.ok(html.includes('min-height:44px'), 'controls must stay at a 44 px touch target');
assert.ok(/@media \(max-width:360px\)/.test(html), 'small-screen rule missing');
assert.ok(html.includes('var(--on-accent,#fff)'), 'the primary button uses the on-accent token');
assert.ok(!/style="[^"]*width:\s*\d{3,}px/.test(html), 'fixed wide inline styles');
for (const id of ['height', 'width', 'center', 'drop', 'count', 'gap', 'unit']) {
  assert.ok(html.includes('for="' + id + '"'), 'missing label for ' + id);
  assert.ok(html.includes('id="' + id + '"'), 'missing control ' + id);
}
for (const id of ['hp-form', 'hp-err', 'hp-out', 'hp-frames', 'reset', 'submit']) {
  assert.ok(html.includes('id="' + id + '"'), 'missing id ' + id);
}

const publicCount = catalog.tools.filter((tool) => tool.listed).length;
assert.equal(publicCount, 2475, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Home & Garden').length, 67, 'Home & Garden count');

console.log('picture-hanging: ' + fixture.cases.length + ' catalog cases, the Fraction fixture, the hanging identities and page contracts passed');
