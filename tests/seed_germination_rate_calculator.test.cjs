/* Seed germination rate: replays every catalog case, recomputes the percentage and the
   sowing figure independently, and pins the refusals, exact division and the offline
   page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'seed-germination-rate-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* seed-germination-core:start */';
const endMarker = '/* seed-germination-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|navigator\.|fetch\(|localStorage|XMLHttpRequest/.test(core),
  'the core stays free of DOM, storage and network access');

const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = SeedGerminationCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(catalog.tools.length, 2649, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2388, 'public tools');
assert.equal(entry.category, 'Home & Garden', 'category');
assert.equal(entry.risk, 'low', 'risk');
assert.equal(entry.maturity, 'draft', 'maturity');
assert.ok(entry.sources.length >= 2, 'the germination test and the adjusted count are cited');
assert.ok(entry.sources.every((source) => /^https:\/\//.test(source.url)), 'sources are https');
assert.ok(entry.testCases.length >= 20, `expected at least 20 cases, found ${entry.testCases.length}`);
assert.ok(entry.testCases.some((testCase) => testCase.kind === 'validation'), 'refusals are pinned');
assert.ok(entry.testCases.some((testCase) => testCase.kind === 'golden'), 'goldens are pinned');
assert.ok(entry.testCases.some((testCase) => testCase.kind === 'boundary'), 'boundaries are pinned');

const close = (actual, expected, message) => {
  assert.ok(Number.isFinite(actual), `${message}: not a finite number`);
  const tolerance = Math.max(1e-12, Math.abs(expected) * 1e-12);
  assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: ${actual} vs ${expected}`);
};

// ---- Catalog cases: every golden, boundary and refusal.
for (const testCase of entry.testCases) {
  const label = testCase.name;
  if (testCase.expected.error) {
    assert.throws(() => C.compute(testCase.input), (error) => error.message === testCase.expected.error,
      label);
    continue;
  }
  const result = C.compute(testCase.input);
  for (const [key, value] of Object.entries(testCase.expected)) {
    if (value === null) {
      assert.equal(result[key], null, `${label}: ${key}`);
    } else if (typeof value === 'boolean') {
      assert.equal(result[key], value, `${label}: ${key}`);
    } else {
      close(result[key], value, `${label}: ${key}`);
    }
  }
}

// ---- The percentage and the sowing figure, recomputed from the whole counts.
const counts = (input) => ({
  sown: Number(String(input.sown).replace(/[,\s]/g, '')),
  germinated: Number(String(input.germinated).replace(/[,\s]/g, '')),
  target: String(input.target == null ? '' : input.target).replace(/[,\s]/g, '') === ''
    ? null : Number(String(input.target).replace(/[,\s]/g, ''))
});

for (const testCase of entry.testCases) {
  if (testCase.expected.error) continue;
  const result = C.compute(testCase.input);
  const { sown, germinated, target } = counts(testCase.input);
  assert.equal(result.sown, sown, `${testCase.name}: sown count`);
  assert.equal(result.germinated, germinated, `${testCase.name}: germinated count`);
  assert.equal(result.failed, sown - germinated, `${testCase.name}: failures are sown minus germinated`);
  close(result.percent, (germinated * 100) / sown, `${testCase.name}: percent`);
  close(result.rate, germinated / sown, `${testCase.name}: rate`);
  if (target == null) {
    assert.equal(result.target, null, `${testCase.name}: no target`);
    assert.equal(result.seedsToSow, null, `${testCase.name}: no sowing figure without a target`);
    continue;
  }
  assert.equal(result.target, target, `${testCase.name}: target`);
  if (germinated === 0) {
    assert.equal(result.seedsToSow, null, `${testCase.name}: no sowing figure at 0%`);
    assert.equal(result.canPlan, false, `${testCase.name}: cannot plan at 0%`);
    continue;
  }
  assert.equal(result.canPlan, true, `${testCase.name}: a positive rate can plan`);
  // ceil(target * sown / germinated), in integers.
  const product = target * sown;
  const expectedSeeds = Math.floor(product / germinated) + (product % germinated === 0 ? 0 : 1);
  assert.equal(result.seedsToSow, expectedSeeds, `${testCase.name}: seeds rounded up`);
  assert.equal(result.spare, expectedSeeds - target, `${testCase.name}: spare seeds`);
  close(result.seedsPerPlant, expectedSeeds / target, `${testCase.name}: seeds per plant`);
  // The ceiling is tight: one seed fewer would fall short of the target.
  if (result.seedsToSow > target) {
    assert.ok((result.seedsToSow - 1) * result.rate < target + 1e-9,
      `${testCase.name}: one seed fewer would not reach the target`);
  }
  assert.ok(result.seedsToSow * result.rate >= target - 1e-9,
    `${testCase.name}: the sowing figure covers the target`);
}

// ---- Exact division is never rounded up by a floating-point crumb.
assert.equal(C.compute({ sown: '12', germinated: '6', target: '10' }).seedsToSow, 20,
  'half the seeds germinating needs exactly twice the target');
assert.equal(C.compute({ sown: '100', germinated: '25', target: '8' }).seedsToSow, 32,
  'a quarter rate needs four seeds a plant');
assert.equal(C.compute({ sown: '3', germinated: '2', target: '3' }).seedsToSow, 5,
  'two thirds of three plants needs five seeds');

// ---- Scaling both counts by the same factor leaves the rate and the plan unchanged.
for (const factor of [2, 3, 10]) {
  const base = C.compute({ sown: '10', germinated: '7', target: '40' });
  const scaled = C.compute({
    sown: String(10 * factor), germinated: String(7 * factor), target: '40'
  });
  close(scaled.percent, base.percent, `scaling by ${factor}: rate is unchanged`);
  assert.equal(scaled.seedsToSow, base.seedsToSow, `scaling by ${factor}: plan is unchanged`);
  assert.equal(scaled.spare, base.spare, `scaling by ${factor}: spare is unchanged`);
}

// ---- 0% and 100% both behave.
const none = C.compute({ sown: '30', germinated: '0', target: '12' });
close(none.percent, 0, 'no germination is 0%');
assert.equal(none.seedsToSow, null, '0% gives no sowing figure');
close(C.compute({ sown: '9', germinated: '9', target: '9' }).percent, 100, 'all germination is 100%');
assert.equal(C.compute({ sown: '9', germinated: '9', target: '9' }).seedsToSow, 9,
  '100% germination sows exactly the target');

// ---- Formatting helper keeps tiny rates visible and whole ones clean.
assert.equal(C.percentText(90), '90%', 'a whole rate drops the decimal');
assert.equal(C.percentText(87.5), '87.5%', 'a half rate keeps one decimal');
assert.equal(C.percentText(33.333333333333336), '33.3%', 'a repeating rate is shown to one decimal');
assert.equal(C.percentText(0.001), '0.001%', 'a tiny rate is not shown as zero');
assert.equal(C.percentText(0), '0%', 'zero is shown as zero');

// ---- Refusals beyond the catalog cases.
assert.throws(() => C.compute({ sown: 'x', germinated: '1', target: '1' }),
  /"x" is not a whole number for the number of seeds sown/, 'text is refused');
assert.throws(() => C.compute({ sown: '-4', germinated: '1', target: '1' }),
  /is not a whole number for the number of seeds sown/, 'a sign is refused');
assert.throws(() => C.compute({ sown: '10', germinated: '1.0', target: '1' }),
  /is not a whole number for the number of seeds that germinated/, 'a decimal germination is refused');
assert.throws(() => C.compute({ sown: '10', germinated: '9', target: '100001' }),
  /Enter a whole number of plants wanted from 1 to 100,000/, 'an oversized target is refused');
assert.equal(C.compute({ sown: '10', germinated: '9', target: '  ' }).target, null,
  'spaces are treated as a blank target');

// ---- Accepted parsing.
close(C.compute({ sown: ' 1 000 ', germinated: '900', target: '1' }).rate, 0.9,
  'spaces and thousands separators are read');
assert.equal(C.compute({ sown: '1,000', germinated: '1,000', target: '3' }).seedsToSow, 3,
  'formatted counts behave like plain ones');
assert.equal(C.compute({ sown: '10', germinated: '9', target: '' }).target, null,
  'an empty target leaves the rate alone');

// ---- Determinism: the same input gives identical output.
const once = JSON.stringify(C.compute({ sown: '17', germinated: '13', target: '60' }));
const twice = JSON.stringify(C.compute({ sown: '17', germinated: '13', target: '60' }));
assert.equal(once, twice, 'deterministic result');

// ---- Page contract: one self-contained page, shared shell, no remote resources.
assert.ok(/<html lang="en">/.test(html), 'language declared');
assert.ok(html.includes('name="viewport"'), 'viewport declared');
assert.ok(html.includes('/assets/style.css'), 'shared stylesheet');
assert.ok(html.includes('<div id="site-header"></div>'), 'shared header mount');
assert.ok(html.includes('/assets/app.js'), 'shared app script');
assert.ok(/<main[\s>]/.test(html), 'main landmark');
assert.ok(/<h1[^>]*>Seed Germination Rate Calculator<\/h1>/.test(html), 'page heading');
assert.ok(!/<script[^>]+src="(?:https?:)?\/\//.test(html), 'no remote scripts');
assert.ok(!/fetch\(|XMLHttpRequest|localStorage/.test(html.slice(html.indexOf('<body>'))),
  'no network or storage in the page');
assert.ok(!/<form[^>]+action=/.test(html), 'the form does not post anywhere');
for (const id of ['sown', 'germinated', 'target']) {
  assert.ok(html.includes(`<label for="${id}"`), `label for ${id}`);
  assert.ok(html.includes(`id="${id}"`), `control ${id}`);
}
assert.ok(html.includes('role="alert"'), 'error region is announced');
assert.ok(html.includes('aria-live="polite"'), 'result region is announced');
assert.ok(html.includes('@media (max-width:360px)'), 'small-screen rule present');

console.log(`seed germination rate: ${entry.testCases.length} catalog cases and the definition checks passed`);
