/* Crop rotation planner: the fixture is produced by a separate reference that
   rotates the first-year row right by one bed per year, and the suite replays
   every catalog case plus the cycle, cover-bed and return-interval invariants
   and the page and catalog contracts. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'crop-rotation-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* croprotation-core:start */';
const endMarker = '/* croprotation-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = CropRotationCore;', sandbox);
const C = sandbox.module.exports;

const fixture = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/crop_rotation_vectors.json'), 'utf8'));
const failure = (input) => {
  try { C.plan(input); } catch (error) { return error.message; }
  return null;
};
const input = (beds, years, families) => ({ beds, years, families });

// ---- Constants the page turns on.
assert.equal(C.FAMILIES.length, 8, 'eight crop families');
assert.equal(new Set(C.FAMILIES.map((family) => family.key)).size, 8, 'unique family keys');
assert.equal(JSON.stringify(C.LIMITS), JSON.stringify({ beds: [2, 12], years: [2, 8] }));
assert.equal(C.MIN_FAMILIES, 2);
assert.equal(C.MIN_RETURN, 3);
assert.equal(C.COVER, 'cover');

// ---- The default plan: four families move one bed a year and return after four.
const four = C.plan(input('4', '4', ['nightshade', 'brassica', 'legume', 'allium']));
const same = (actual, expected) => JSON.stringify(actual) === JSON.stringify(expected);
assert.ok(same(four.grid, [
  ['nightshade', 'brassica', 'legume', 'allium'],
  ['allium', 'nightshade', 'brassica', 'legume'],
  ['legume', 'allium', 'nightshade', 'brassica'],
  ['brassica', 'legume', 'allium', 'nightshade']
]), 'default grid');
assert.equal(four.coverBeds, 0);
assert.equal(four.cycle, 4);
assert.equal(four.lowCycle, false);
assert.equal(four.repeats, false);
assert.ok(same(four.sequences[0], { key: 'nightshade', beds: [1, 2, 3, 4] }), 'nightshade sequence');
assert.ok(same(four.sequences[3], { key: 'allium', beds: [4, 1, 2, 3] }), 'allium sequence');

// ---- A two-bed garden returns after two years and is flagged as short.
const two = C.plan(input('2', '2', ['nightshade', 'brassica']));
assert.ok(same(two.grid, [['nightshade', 'brassica'], ['brassica', 'nightshade']]), 'two-bed grid');
assert.equal(two.cycle, 2);
assert.equal(two.lowCycle, true);

// ---- Spare beds rest in a cover crop.
const spare = C.plan(input('5', '3', ['brassica', 'allium', 'leafy']));
assert.equal(spare.coverBeds, 2);
for (const row of spare.grid) {
  assert.equal(row.filter((key) => key === C.COVER).length, 2, 'cover beds per row');
}

// ---- The catalog cases (goldens, boundaries and every refusal).
const byKind = (kind) => fixture.cases.filter((testCase) => testCase.kind === kind).length;
assert.equal(fixture.cases.length, 20, 'catalog cases');
assert.equal(byKind('golden'), 6);
assert.equal(byKind('boundary'), 3);
assert.equal(byKind('validation'), 11);
for (const testCase of fixture.cases) {
  if (testCase.expectedError) {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const value = C.plan(testCase.input);
  assert.equal(JSON.stringify(value.grid), JSON.stringify(testCase.expected.grid), testCase.name + '.grid');
  for (const key of ['coverBeds', 'cycle', 'lowCycle', 'repeats']) {
    assert.equal(value[key], testCase.expected[key], testCase.name + '.' + key);
  }
}

// ---- Invariants over every legal plan: one of each family per row, one bed
// per family, the documented return interval and the wrap-around point.
for (let beds = 2; beds <= 12; beds++) {
  for (let years = 2; years <= 8; years++) {
    for (let count = 2; count <= Math.min(8, beds); count++) {
      const families = C.FAMILIES.slice(0, count).map((family) => family.key);
      const value = C.plan(input(String(beds), String(years), families));
      assert.equal(value.grid.length, years, 'rows');
      assert.equal(value.coverBeds, beds - count, 'cover beds');
      for (let y = 0; y < years; y++) {
        assert.equal(value.grid[y].length, beds, 'columns');
        for (const key of families) {
          assert.equal(value.grid[y].filter((cell) => cell === key).length, 1, 'one ' + key + ' in year ' + (y + 1));
        }
      }
      value.sequences.forEach((sequence, index) => {
        assert.equal(sequence.beds.length, years, 'sequence length');
        sequence.beds.forEach((bed, y) => {
          assert.equal(bed, (index + y) % beds + 1, 'return interval');
          assert.equal(value.grid[y][bed - 1], sequence.key, 'sequence matches the grid');
        });
      });
      assert.equal(value.repeats, years > beds, 'repeat flag');
    }
  }
}

// ---- Parsing: surrounding spaces are accepted, anything else is refused.
assert.equal(C.plan(input(' 4 ', ' 4 ', ['nightshade', 'brassica'])).beds, 4);
for (const bad of ['+4', '1e1', '4px', 'four']) {
  assert.match(failure(input(bad, '4', ['nightshade', 'brassica'])), /must be a whole number/, bad);
}
assert.match(failure(input('4', '4', ['nightshade', 'nightshade'])), /only once/);
assert.match(failure(input('4', '4', undefined)), /Select at least two crop families/);

// ---- Catalog contract.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const matches = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(matches.length, 1, 'slug must exist exactly once');
const entry = matches[0];
assert.equal(entry.name, 'Crop Rotation Planner');
assert.equal(entry.category, 'Home & Garden');
assert.equal(entry.subcategory, 'Planning');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.reviewedAt, null);
assert.equal(entry.listed, true);
assert.equal(entry.legacyCategory, null);
assert.equal(new Set(entry.tags).size, entry.tags.length, 'duplicate tags');
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'duplicate aliases');
assert.ok(entry.tags.includes('crop-rotation') && entry.tags.includes('garden-planning'), 'tags name the subject');
assert.ok(entry.method.length > 700, 'method documents the model, the limits and the caveats');
assert.deepEqual(entry.testCases, fixture.cases, 'the catalog cases are the fixture cases');

for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const names = [tool.slug, tool.name, ...(tool.aliases || [])].map((value) => value.toLowerCase());
  assert.ok(!names.includes(slug), 'slug collides with ' + tool.slug);
  assert.ok(!names.includes('crop rotation planner'), 'name collides with ' + tool.slug);
}

// ---- Page contract: shared shell, accessible controls, no runtime foreign APIs.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|WebSocket/.test(html), 'network or storage API found');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'remote script');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'remote stylesheet');
assert.ok(!/on(?:click|input|change|submit)=/i.test(html), 'inline handler');
assert.ok(!/\beval\s*\(|new\s+Function\b/.test(html), 'unsafe script evaluation');
assert.ok(html.includes('<form id="rotation-form" novalidate>'), 'form missing');
assert.ok(html.includes('type="submit"'), 'submit missing');
assert.ok(html.includes('role="alert"'), 'error announcement missing');
assert.ok(html.includes('aria-live="polite" aria-atomic="true"'), 'result region missing');
assert.ok(html.includes('<fieldset>') && html.includes('<legend>'), 'family choice must be a fieldset');
assert.ok(html.includes('/assets/app.js') && html.includes('/assets/style.css'), 'shared shell assets missing');
assert.ok(html.includes('min-height:44px'), 'controls must stay at a 44 px touch target');
assert.ok(/@media \(max-width:360px\)/.test(html), 'small-screen rule missing');
assert.ok(html.includes('overflow-x:auto'), 'the wide plan must scroll inside its own box');
assert.ok(!/style="[^"]*width:\s*\d{3,}px/.test(html), 'fixed wide inline styles');
for (const id of ['beds', 'years']) {
  assert.ok(html.includes('for="' + id + '"'), 'missing label for ' + id);
  assert.ok(html.includes('id="' + id + '"'), 'missing control ' + id);
}
for (const id of ['rotation-form', 'rotation-err', 'rotation-out', 'reset', 'submit', 'plan-table', 'plan-head', 'plan-body', 'plan-seqs', 'preset-4', 'preset-6', 'preset-8']) {
  assert.ok(html.includes('id="' + id + '"'), 'missing id ' + id);
}
for (const key of ['nightshade', 'brassica', 'legume', 'allium', 'cucurbit', 'root', 'leafy', 'corn']) {
  assert.ok(html.includes('value="' + key + '"'), 'missing family checkbox ' + key);
}

const publicCount = catalog.tools.filter((tool) => tool.listed).length;
assert.equal(catalog.tools.length, 2862, 'catalog records');
assert.equal(publicCount, 2601, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Home & Garden').length, 72, 'Home & Garden count');

console.log('crop-rotation: ' + fixture.cases.length + ' catalog cases, the independent fixture, every legal plan invariant and page contracts passed');
