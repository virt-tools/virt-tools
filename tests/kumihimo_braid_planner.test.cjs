/* Regression checks for the Kumihimo Round Braid Planner: catalog cases, the cord
   identities, the slot layout, both published move sequences, the refusals and the
   page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'kumihimo-braid-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* kumihimo-core:start */');
const end = html.indexOf('/* kumihimo-core:end */');
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + '/* kumihimo-core:end */'.length);
assert.ok(!/document\.|window\.|fetch\(|localStorage|XMLHttpRequest/.test(core),
  'the core stays free of DOM, storage and network access');

const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = KumihimoCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Kumihimo Round Braid Planner');
assert.equal(record.category, 'Crafts & Hobbies', 'category');
assert.equal(record.subcategory, 'Estimation & calculation', 'subcategory');
assert.equal(record.risk, 'low', 'risk');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.legacyCategory, null);
assert.equal(new Set(record.tags).size, record.tags.length, 'duplicate tags');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'duplicate aliases');
assert.ok(record.method.length > 1500, 'method documents the model and its limits');
for (const phrase of ['3 to 1', 'eight strands', '32 slots', 'slot 17 to 31'.replace('slot 17', '17'),
  'clockwise', 'counter-clockwise', '2.5 times', 'rounding up', '25.4 millimetres']) {
  assert.ok(record.method.includes(phrase), 'method names ' + phrase);
}
assert.ok(!/bearer|feedback/i.test(JSON.stringify(record)), 'no feedback identifiers');
assert.equal(record.sources.length, 3);
assert.ok(record.sources.some((source) => source.url ===
  'https://www.firemountaingems.com/learn/categories/essential-resources/charts/B90M-charts.html'),
  'the 3 to 1 chart is cited');
assert.ok(record.sources.some((source) => source.url === 'https://artbeads.com/design-studio/kumihimo-getting-started'),
  'the clockwise slot walk-through is cited');
assert.ok(record.sources.some((source) => source.url ===
  'https://firemountaingems.com/learn/categories/essential-resources/how-tos/RC3D-gallery-of-designs-inspiration-with-instructions.html'),
  'the two-colour counter-clockwise project is cited');
assert.ok(record.sources.every((source) => source.title.length > 40 && /^https:\/\//.test(source.url)),
  'every source carries a title and a URL');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'golden').length, 8);
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'boundary').length, 5);
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'validation').length, 12);

// ---- Uniqueness: one record, one page, and nothing else claims kumihimo.
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1);
assert.equal(catalog.tools.filter((tool) => tool.name === record.name).length, 1);
const rivals = catalog.tools.filter((tool) => /kumihimo|marudai|takadai/i.test(
  [tool.slug, tool.name, tool.description, (tool.tags || []).join(' '), (tool.aliases || []).join(' ')].join(' ')));
assert.deepEqual(rivals.map((tool) => tool.slug), [slug], 'only the new record plans kumihimo');
const braidNames = catalog.tools.filter((tool) => /braid/i.test(tool.name));
assert.deepEqual(braidNames.map((tool) => tool.slug), [slug], 'no other tool is named for braiding');

// ---- Catalog totals and the Crafts & Hobbies count.
assert.equal(catalog.tools.length, 3094, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, 2832, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Crafts & Hobbies').length, 80, 'Crafts & Hobbies count');

const close = (actual, expected, message) => {
  assert.ok(Number.isFinite(actual), `${message}: not a finite number`);
  assert.ok(Math.abs(actual - expected) < 1e-9, `${message}: ${actual} vs ${expected}`);
};

for (const testCase of record.testCases) {
  const label = testCase.name;
  const want = testCase.expected;
  if (want.error) {
    assert.throws(() => C.compute(testCase.input), (error) => {
      assert.equal(error.message, want.error, `${label}: wrong refusal`);
      return true;
    }, `${label}: expected a refusal`);
    continue;
  }
  const result = C.compute(testCase.input);
  for (const key of ['strand', 'perBraid', 'total', 'perColour']) {
    close(result[key], want[key], `${label}: ${key}`);
  }
  for (const key of ['braids', 'colours', 'quarterTurns', 'rounds', 'ratio']) {
    if (want[key] === undefined) continue;
    assert.equal(result[key], want[key], `${label}: ${key}`);
  }
  if (want.warning) assert.ok((result.warning || '').includes(want.warning), `${label}: warning text`);
  else assert.equal(result.warning, null, `${label}: nothing to warn about`);
}

// ---- Defaults are the page's own starting point.
const baseline = C.compute({});
assert.equal(baseline.strand, 540);
assert.equal(baseline.perBraid, 4320);
assert.equal(baseline.perColour, 2160);
assert.equal(baseline.total, 4320);
assert.equal(baseline.quarterTurns, null, 'no turn count without a measured growth');
assert.equal(baseline.slots.length, 8, 'eight strands');
assert.equal(baseline.warning, null);

// ---- The slot layout: pairs either side of the four dots.
const slots = Array.from(baseline.slots, (entry) => entry.slot);
assert.deepEqual(slots, [1, 8, 9, 16, 17, 24, 25, 32], 'the eight slots in order');
const sideOf = (slot) => baseline.slots.find((entry) => entry.slot === slot).side;
assert.deepEqual([sideOf(32), sideOf(1)], ['top', 'top']);
assert.deepEqual([sideOf(8), sideOf(9)], ['right', 'right']);
assert.deepEqual([sideOf(16), sideOf(17)], ['bottom', 'bottom']);
assert.deepEqual([sideOf(24), sideOf(25)], ['left', 'left']);
const colourOf = (slot) => baseline.slots.find((entry) => entry.slot === slot).colour;
for (const slot of [32, 1, 16, 17]) assert.equal(colourOf(slot), 1, `slot ${slot} is colour 1`);
for (const slot of [8, 9, 24, 25]) assert.equal(colourOf(slot), 2, `slot ${slot} is colour 2`);
assert.ok(C.compute({ colours: '1' }).slots.every((entry) => entry.colour === 1), 'one colour fills every slot');

// ---- Both published move sequences, derived from the same rule.
const moves = (turn) => Array.from(C.compute({ turn }).moves,
  (row) => [row.fromUp, row.toUp, row.fromDown, row.toDown]);
assert.deepEqual(moves('cw'), [
  [17, 31, 1, 15],
  [9, 23, 25, 7],
  [1, 15, 17, 31],
  [25, 7, 9, 23]
], 'the clockwise sequence matches the slot walk-through');
assert.deepEqual(moves('ccw'), [
  [17, 31, 1, 15],
  [25, 7, 9, 23],
  [1, 15, 17, 31],
  [9, 23, 25, 7]
], 'the counter-clockwise sequence matches the two-colour project');

// ---- The identities hold for every plan the catalog describes.
const plans = record.testCases
  .filter((testCase) => !testCase.expected.error)
  .map((testCase) => ({ label: testCase.name, result: C.compute(testCase.input) }));
for (const { label, result } of plans) {
  close(result.perBraid, result.strand * 8, `${label}: eight strands`);
  close(result.total, result.perBraid * result.braids, `${label}: braid count`);
  close(result.perColour, result.strand * (result.colours === 2 ? 4 : 8) * result.braids, `${label}: per colour`);
  if (result.quarterTurns !== null) {
    assert.equal(result.rounds, Math.ceil(result.quarterTurns / 4), `${label}: rounds`);
    assert.ok(result.quarterTurns >= 1, `${label}: at least one quarter turn`);
  }
}

// ---- Inches and millimetres describe the same physical plan.
const inchPlan = C.compute({ unit: 'in', finished: '7', ratio: '3', extra: '0' });
const mmPlan = C.compute({ finished: '177.8', ratio: '3', extra: '0' });
close(inchPlan.strand * C.MM_PER_IN, mmPlan.strand, 'inches convert at 25.4');
close(inchPlan.perBraid * C.MM_PER_IN, mmPlan.perBraid, 'the whole braid converts too');

// ---- Warnings name the number behind them.
assert.ok(/2 times the finished length is below/.test(C.compute({ ratio: '2' }).warning || ''),
  'the low allowance warning names the allowance');
assert.ok(/5 times the finished length is well above/.test(C.compute({ ratio: '5' }).warning || ''),
  'the high allowance warning names the allowance');
assert.ok(/extra per strand is longer than the finished braid/.test(
  C.compute({ finished: '100', extra: '120' }).warning || ''), 'the extra warning is spelled out');
assert.ok(/12 braids/.test(C.compute({ braids: '12' }).warning || ''), 'a large run is named');
assert.equal(C.compute({ ratio: '2.5' }).warning, null, 'the low edge itself does not warn');
assert.equal(C.compute({ ratio: '4' }).warning, null, 'the high edge itself does not warn');

// ---- Numeric inputs are accepted exactly like strings.
const numeric = C.compute({ finished: 200, ratio: 2.5, extra: 25, braids: 2, colours: 1 });
assert.equal(numeric.strand, 525);
assert.equal(numeric.perBraid, 4200);
assert.equal(numeric.total, 8400);
assert.equal(numeric.perColour, 8400);
assert.equal(numeric.colours, 1);

// ---- Page contract: one h1, labelled controls, a live result and no remote assets.
assert.equal((html.match(/<h1>/g) || []).length, 1, 'one h1');
for (const id of ['finished', 'ratio', 'extra', 'braids', 'colours', 'turn', 'growth']) {
  assert.ok(html.includes(`id="${id}"`), `input ${id} exists`);
  assert.ok(new RegExp(`<label for="${id}">`).test(html), `label for ${id}`);
}
assert.ok(/id="out"[^>]*aria-live="polite"/.test(html), 'the result is announced');
assert.ok(/id="err" role="alert"/.test(html), 'the error is an alert');
assert.ok(html.includes('min-height:44px'), 'controls keep a 44 px touch target');
assert.ok(!/https?:\/\//.test(html), 'no remote assets or links in the page');
assert.ok(html.includes('<script src="/assets/app.js"></script>'), 'the shared shell loads');
assert.ok(!/onclick=/.test(html), 'no inline event handlers');
assert.equal((html.match(/<div class="tool-header">/g) || []).length, 1, 'one tool header');
assert.ok(!/class="back"/.test(html), 'the shell injects the breadcrumb, so the page adds no back link');
assert.ok(fs.existsSync(path.join(root, 'frontend/assets/tool-meta', slug + '.json')), 'tool metadata generated');
