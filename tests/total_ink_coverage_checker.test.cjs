/* Regression checks for the Total Ink Coverage (TAC) Checker: the catalog
   cases, the exact-tenths sum, the colour budget identities, monotonicity, the
   refusal edges and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'total-ink-coverage-checker';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* ink-coverage-core:start */';
const endMarker = '/* ink-coverage-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = InkCoverageCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Total Ink Coverage (TAC) Checker');
assert.equal(record.category, 'Design');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
for (const tag of ['design', 'print', 'cmyk', 'ink-coverage', 'tac', 'prepress', 'ink-limit']) {
  assert.ok(record.tags.includes(tag), `tag ${tag}`);
}
assert.ok(record.aliases.length >= 8, 'aliases cover the search spellings');
assert.ok(record.method.length > 900, 'method records the arithmetic');
assert.equal(record.sources.length, 3, 'three sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'every source has an https URL');
  assert.ok(source.title.length > 40, 'the source titles describe what they support');
}
assert.match(record.sources[0].url, /prepressure\.com\/design\/basics\/tic$/, 'the first source states the limits');
assert.match(record.sources[1].url, /Rich_black$/, 'the second source states the 240% rule');
assert.match(record.sources[2].url, /Total-Area-Coverage-TAC/, 'the third source defines TAC per profile');

assert.equal(catalog.tools.length, 2855, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2594, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Design').length, 71, 'Design count');

// The slug, name and aliases must not be shared with another record.
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const others = [tool.slug, tool.name, ...(tool.aliases || [])].map((value) => value.toLowerCase());
  for (const value of [record.slug, record.name, ...record.aliases]) {
    assert.ok(!others.includes(value.toLowerCase()), `"${value}" collides with ${tool.slug}`);
  }
}

const build = (overrides = {}) => C.calculate({
  cyan: '60', magenta: '60', yellow: '60', black: '100', limit: '320', ...overrides,
});
const failure = (overrides) => {
  try {
    build(overrides);
  } catch (error) {
    return error.message;
  }
  return null;
};

// The default rich black at a 320% limit.
const rich = build();
assert.equal(rich.cyan, 60);
assert.equal(rich.magenta, 60);
assert.equal(rich.yellow, 60);
assert.equal(rich.black, 100);
assert.equal(rich.total, 280);
assert.equal(rich.limit, 320);
assert.equal(rich.headroom, 40);
assert.equal(rich.status, 'within');
assert.equal(rich.cmy, 180);
assert.equal(rich.cmyBudget, 220);
assert.equal(rich.cmyExcess, 0);
assert.equal(rich.cmyScale, 100);
assert.equal(rich.registration, false);

const cases = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of record.testCases) {
  cases[testCase.kind] += 1;
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, `${testCase.name}: refusal text`);
    continue;
  }
  const result = C.calculate(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    const actual = result[key];
    if (expected === null) {
      assert.equal(actual, null, `${testCase.name}: ${key}`);
    } else if (typeof expected === 'number') {
      assert.ok(Math.abs(actual - expected) <= 1e-9 * Math.max(1, Math.abs(expected)),
        `${testCase.name}: ${key} expected ${expected}, got ${actual}`);
    } else {
      assert.equal(actual, expected, `${testCase.name}: ${key}`);
    }
  }
}
assert.equal(cases.golden, 9, 'nine golden cases');
assert.equal(cases.boundary, 7, 'seven boundary cases');
assert.equal(cases.validation, 13, 'thirteen validation cases');
assert.equal(record.testCases.length, 29, 'twenty-nine catalog cases');

// ---- Tenths are held as integers, so decimal sums are exact.
assert.equal(build({ cyan: '33.3', magenta: '33.3', yellow: '33.3', black: '0', limit: '100' }).total, 99.9);
assert.equal(build({ cyan: '33.3', magenta: '33.3', yellow: '33.3', black: '0', limit: '100' }).headroom, 0.1);
assert.equal(build({ cyan: '12.5', magenta: '10.5', yellow: '0', black: '0', limit: '300' }).total, 23);
assert.equal(build({ cyan: '0.1', magenta: '0.2', yellow: '0.3', black: '0.4', limit: '300' }).total, 1);
assert.equal(build({ cyan: '0.1', magenta: '0.2', yellow: '0.3', black: '0.4', limit: '300' }).headroom, 299);

// ---- Identities over every limit and a spread of builds.
let sweeps = 0;
const builds = [
  ['0', '0', '0', '0'], ['100', '100', '100', '100'], ['60', '60', '60', '100'],
  ['33', '47', '58', '91'], ['12.5', '0', '99.9', '100'], ['0', '0', '0', '100'],
  ['70', '60', '60', '100'],
];
for (let limit = 100; limit <= 400; limit += 10) {
  for (const [c, m, y, k] of builds) {
    const result = build({ cyan: c, magenta: m, yellow: y, black: k, limit: String(limit) });
    const total = Math.round((Number(c) + Number(m) + Number(y) + Number(k)) * 10) / 10;
    const cmy = Math.round((Number(c) + Number(m) + Number(y)) * 10) / 10;
    const budget = Math.max(0, limit - Number(k));
    assert.equal(result.total, total, `total at ${limit}`);
    assert.equal(result.headroom, Math.round((limit - total) * 10) / 10, `headroom at ${limit}`);
    assert.equal(result.status, total > limit ? 'over' : total === limit ? 'at' : 'within', `status at ${limit}`);
    assert.equal(result.cmy, cmy, `cmy at ${limit}`);
    assert.equal(result.cmyBudget, budget, `budget at ${limit}`);
    assert.equal(result.cmyExcess, Math.round(Math.max(0, cmy - budget) * 10) / 10, `excess at ${limit}`);
    assert.ok(result.total >= 0 && result.total <= 400, 'total stays inside 0-400%');
    assert.ok(result.cmyScale === null || (result.cmyScale >= 0 && result.cmyScale <= 100), 'scale stays 0-100%');
    if (cmy > budget && budget > 0) {
      assert.ok(Math.abs((cmy * result.cmyScale) / 100 - budget) <= 1e-9 * Math.max(1, budget),
        `the scale fills the colour budget at ${limit}`);
    }
    if (cmy === 0) assert.equal(result.cmyScale, null, 'no colour channels to scale');
    sweeps += 1;
  }
}
assert.equal(sweeps, 217, 'sweep coverage');

// ---- Raising one ink never lowers the total or moves a build back under the limit.
let seed = 0x5ac1;
const random = () => {
  seed = (1664525 * seed + 1013904223) >>> 0;
  return seed / 0x100000000;
};
const tenth = (value) => String(Math.round(value * 10) / 10);
for (let i = 0; i < 400; i += 1) {
  const c = Math.floor(random() * 1001) / 10;
  const m = Math.floor(random() * 1001) / 10;
  const y = Math.floor(random() * 1001) / 10;
  const k = Math.floor(random() * 1001) / 10;
  const limit = 100 + Math.floor(random() * 301);
  const base = build({ cyan: tenth(c), magenta: tenth(m), yellow: tenth(y), black: tenth(k), limit: String(limit) });
  const bump = build({
    cyan: tenth(Math.min(100, c + 1)), magenta: tenth(m), yellow: tenth(y), black: tenth(k), limit: String(limit),
  });
  assert.ok(bump.total >= base.total, 'total is monotone in cyan');
  if (base.status === 'over') assert.notEqual(bump.status, 'within', 'raising ink never moves a build under the limit');
  assert.equal(Math.round((base.headroom + base.total) * 10) / 10, limit, 'headroom and total add up to the limit');
}

// ---- Refusal edges and accepted spellings beyond the catalog cases.
const extra = [
  [{ cyan: '1e2' }, 'Cyan must be a number from 0 to 100, with at most one decimal.'],
  [{ cyan: '+10' }, 'Cyan must be a number from 0 to 100, with at most one decimal.'],
  [{ cyan: '-0.5' }, 'Cyan must be a number from 0 to 100, with at most one decimal.'],
  [{ cyan: '1000' }, 'Cyan must be a number from 0 to 100, with at most one decimal.'],
  [{ cyan: '' }, 'Cyan is required.'],
  [{ cyan: ' 50 ' }, null],
  [{ cyan: '050' }, null],
  [{ limit: ' 320 ' }, null],
  [{ limit: '100' }, null],
  [{ limit: '400' }, null],
  [{ limit: '99' }, 'The ink limit must be a whole number from 100 to 400.'],
  [{ limit: '0320' }, 'The ink limit must be a whole number from 100 to 400.'],
];
for (const [input, message] of extra) {
  assert.equal(failure(input), message, `extra refusal: ${JSON.stringify(input)}`);
}
assert.equal(build({ cyan: '050' }).cyan, 50, 'leading zeros are read as a number');
assert.equal(build({ cyan: ' 50 ' }).cyan, 50, 'surrounding spaces are trimmed');
assert.equal(build({ limit: '100', black: '100', cyan: '10' }).cmyBudget, 0, 'black can consume the whole limit');
assert.equal(build({ limit: '100', black: '100', cyan: '10' }).cmyScale, 0, 'no budget leaves a zero scale');

// ---- Registration black is flagged, a near miss is not.
assert.equal(build({ cyan: '100', magenta: '100', yellow: '100', black: '100', limit: '400' }).registration, true);
assert.equal(build({ cyan: '100', magenta: '100', yellow: '100', black: '99.9', limit: '400' }).registration, false);
assert.equal(build({ cyan: '100', magenta: '100', yellow: '100', black: '100', limit: '400' }).status, 'at');

// ---- Page contract.
for (const id of ['in-cyan', 'in-magenta', 'in-yellow', 'in-black', 'in-preset', 'in-limit', 'tac-form', 'out', 'err']) {
  assert.ok(html.includes(`id="${id}"`), `field ${id}`);
}
for (const id of ['in-cyan', 'in-magenta', 'in-yellow', 'in-black', 'in-preset', 'in-limit']) {
  assert.ok(html.includes(`<label class="f" for="${id}">`), `label for ${id}`);
}
for (const value of ['320', '300', '240', 'custom']) {
  assert.ok(html.includes(`value="${value}"`), `preset option ${value}`);
}
assert.match(html, /aria-live="polite"/, 'the result region announces changes');
assert.match(html, /aria-atomic="true"/, 'the result region is announced as a whole');
assert.match(html, /role="alert"/, 'the error region is announced');
assert.match(html, /<div id="site-header"><\/div>/, 'the shared header mount is present');
assert.ok(!/https?:\/\//.test(html.slice(html.indexOf('<body>'))), 'the page body has no external URLs');
assert.ok(!/\.back\b/.test(html), 'the page adds no back link');
assert.ok(!/src="\/assets\/(?!app|theme-init)/.test(html), 'the page loads only the shared scripts');
assert.ok(html.includes('color:var(--on-accent,#fff)'), 'the primary button uses the theme on-accent token');
assert.ok(html.includes('registration black'), 'the page explains registration black');
assert.ok(html.includes('does not read a PDF'), 'the page states what it does not model');

console.log(`${slug}: ${record.testCases.length} catalog cases, ${sweeps} identity builds, `
  + 'monotonicity sweep, refusals and page contract ok');
