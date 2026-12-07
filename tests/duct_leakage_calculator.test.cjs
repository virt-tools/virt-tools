/* Regression checks for the Duct Leakage Calculator: the catalog cases, the
   leakage rates and programme limits recomputed independently from the
   ENERGY STAR table, equality at the limit, invariance under doubling, the
   refusal messages and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'duct-leakage-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* dl-core:start */';
const endMarker = '/* dl-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
assert.ok(!/https?:\/\//.test(html), 'the page loads no external resource');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = DuctLeakageCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Duct Leakage Calculator');
assert.equal(record.category, 'Home Systems');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.tags.includes('duct-leakage') && record.tags.includes('cfm25'), 'tags name the method');
assert.ok(record.aliases.length >= 12, 'aliases cover the search spellings');
assert.ok(record.method.length > 1200, 'method records the arithmetic');
assert.ok(typeof record.guidance === 'string' && record.guidance.length > 80, 'guidance states the limits');
assert.equal(record.sources.length, 2, 'two references are cited');
assert.equal(record.sources[0].url, 'https://basc.pnnl.gov/resource-guides/duct-leakage-tests');
assert.equal(record.sources[1].url,
  'https://www.energystar.gov/sites/default/files/2025-04/National%20Rater%20Field%20Checklist_Rev%2014.pdf');

assert.equal(catalog.tools.length, 2792, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2531, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Home Systems').length, 69, 'Home Systems count');

// The slug, name and aliases must not be shared with another record.
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const others = [tool.slug, tool.name, ...(tool.aliases || [])].map((value) => value.toLowerCase());
  for (const value of [record.name, ...record.aliases]) {
    assert.ok(!others.includes(value.toLowerCase()), `"${value}" collides with ${tool.slug}`);
  }
}

const failure = (input) => {
  try {
    C.calculate(input);
  } catch (error) {
    return error.message;
  }
  return null;
};

const kinds = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of record.testCases) {
  kinds[testCase.kind] = (kinds[testCase.kind] || 0) + 1;
  if (testCase.kind === 'validation') {
    const message = failure(testCase.input);
    assert.ok(message, `${testCase.name}: expected a refusal`);
    assert.ok(message.includes(testCase.expectedError),
      `${testCase.name}: "${message}" does not mention "${testCase.expectedError}"`);
    continue;
  }
  const result = C.calculate(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    assert.equal(result[key], expected, `${testCase.name}: ${key}`);
  }
  const hasOutside = testCase.input.outside !== undefined && String(testCase.input.outside).trim() !== '';
  assert.equal(result.rows.length, hasOutside ? 10 : 5, `${testCase.name}: result rows`);
}
assert.equal(kinds.golden, 6, 'six golden cases');
assert.equal(kinds.boundary, 4, 'four boundary cases');
assert.equal(kinds.validation, 10, 'ten validation cases');
assert.equal(record.testCases.length, 20, 'twenty catalog cases');

// The programme table, written out independently of the page.
const TABLE = {
  rough: { none: [3, 30], mid: [4, 40], many: [6, 60] },
  final: { none: [6, 60], mid: [8, 80], many: [12, 120] }
};
const OUTSIDE = [4, 40];
const limitFor = (stage, returns, area) => Math.max(TABLE[stage][returns][0] * area / 100, TABLE[stage][returns][1]);
const outsideLimitFor = (area) => Math.max(OUTSIDE[0] * area / 100, OUTSIDE[1]);
const round = (value, places) => Math.round(value * 10 ** places) / 10 ** places;

// Every stage and return combination at a 1,500 sq ft house.
const expectedLimits = { rough: { none: 45, mid: 60, many: 90 }, final: { none: 90, mid: 120, many: 180 } };
for (const stage of ['rough', 'final']) {
  for (const returns of ['none', 'mid', 'many']) {
    const result = C.calculate({ airflow: '1200', total: '40', area: '1500', stage, returns });
    assert.equal(result.limitTotal, expectedLimits[stage][returns], `${stage}/${returns} limit`);
    assert.equal(result.limitTotal, limitFor(stage, returns, 1500), `${stage}/${returns} cross-check`);
  }
}

// The per-area rate governs large houses, the fixed value governs small ones.
assert.equal(C.calculate({ airflow: '1200', total: '10', area: '4000', stage: 'final', returns: 'mid' }).limitTotal, 320);
assert.equal(C.calculate({ airflow: '1200', total: '10', area: '500', stage: 'final', returns: 'mid' }).limitTotal, 80);
assert.equal(C.calculate({ airflow: '1200', total: '10', area: '500', outside: '10' }).limitOutside, 40);
assert.equal(C.calculate({ airflow: '1200', total: '10', area: '4000', outside: '10' }).limitOutside, 160);

// Rates and ratios recomputed from first principles for each golden case.
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') continue;
  const { airflow, total, area, outside, stage, returns } = testCase.input;
  const result = C.calculate(testCase.input);
  const flow = Number(airflow);
  const leak = Number(total);
  const floor = Number(area);
  assert.equal(result.per100, round(leak * 100 / floor, 2), `${testCase.name}: per 100 sq ft`);
  assert.equal(result.percent, round(leak / flow * 100, 2), `${testCase.name}: airflow share`);
  assert.equal(result.limitTotal, round(limitFor(stage || 'final', returns || 'mid', floor), 1),
    `${testCase.name}: total limit`);
  assert.equal(result.withinTotal, leak <= limitFor(stage || 'final', returns || 'mid', floor),
    `${testCase.name}: total verdict`);
  if (outside !== undefined && String(outside).trim() !== '') {
    const out = Number(outside);
    assert.equal(result.outsidePer100, round(out * 100 / floor, 2), `${testCase.name}: outside per 100 sq ft`);
    assert.equal(result.outsideShare, round(leak > 0 ? out / leak * 100 : 0, 1), `${testCase.name}: outside share`);
    assert.equal(result.insideCfm25, round(leak - out, 1), `${testCase.name}: inside leakage`);
    assert.equal(result.limitOutside, round(outsideLimitFor(floor), 1), `${testCase.name}: outside limit`);
    assert.equal(result.withinOutside, out <= outsideLimitFor(floor), `${testCase.name}: outside verdict`);
  }
}

// Equality at the limit counts as within; a real excess does not.
const atLimit = C.calculate({ airflow: '1000', total: '80', area: '1000', stage: 'final', returns: 'mid' });
assert.equal(atLimit.withinTotal, true, 'a tie is within');
const hairOver = C.calculate({ airflow: '1000', total: String(80 + 1e-10), area: '1000', stage: 'final', returns: 'mid' });
assert.equal(hairOver.withinTotal, true, 'floating-point noise stays within');
const clearlyOver = C.calculate({ airflow: '1000', total: String(80 + 1e-6), area: '1000', stage: 'final', returns: 'mid' });
assert.equal(clearlyOver.withinTotal, false, 'a real excess is above');

// Doubling the leakage doubles both rates and leaves the limit alone.
const single = C.calculate({ airflow: '1440', total: '36', area: '1800', outside: '12', stage: 'final', returns: 'mid' });
const doubled = C.calculate({ airflow: '1440', total: '72', area: '1800', outside: '24', stage: 'final', returns: 'mid' });
assert.equal(doubled.per100, round(single.per100 * 2, 2), 'per-area rate doubles');
assert.equal(doubled.percent, round(single.percent * 2, 2), 'airflow share doubles');
assert.equal(doubled.limitTotal, single.limitTotal, 'the limit is independent of the reading');

// Zero leakage is within every limit and never warns.
const clean = C.calculate({ airflow: '900', total: '0', area: '1200', outside: '0' });
assert.equal(clean.withinTotal, true);
assert.equal(clean.withinOutside, true);
assert.equal(clean.ratioToLimit, 0);
assert.equal(clean.warningCount, 0);

// Readability of the headline and rows.
const sample = C.calculate({ airflow: '1200', total: '60', area: '2000', outside: '25', stage: 'final', returns: 'mid' });
assert.match(sample.headline, /^3\.00 CFM25 per 100/);
assert.match(sample.summary, /5\.00% of/);
assert.match(sample.summary, /final test, one or two returns/);
const limitRow = sample.rows.find((row) => row.label === 'Total against limit');
assert.equal(limitRow.tone, 'good');
assert.match(limitRow.value, /^Within/);
const badRow = C.calculate({ airflow: '800', total: '150', area: '1000', stage: 'rough', returns: 'many' })
  .rows.find((row) => row.label === 'Total against limit');
assert.equal(badRow.tone, 'bad');
assert.match(badRow.value, /^Above/);

// Thousands separators and scientific notation are accepted in the inputs.
const formatted = C.calculate({ airflow: '1,200', total: '6.0e1', area: '2 000' });
assert.equal(formatted.per100, 3);
assert.equal(formatted.percent, 5);

// Page contract: labels, live regions, one action, no inline handlers.
for (const id of ['dl-airflow', 'dl-total', 'dl-area', 'dl-outside', 'dl-stage', 'dl-returns',
  'dl-run', 'dl-clear', 'dl-err', 'dl-status', 'dl-big', 'dl-sub', 'dl-rows', 'dl-warn']) {
  assert.ok(html.includes(`id="${id}"`), `missing #${id}`);
}
for (const id of ['dl-airflow', 'dl-total', 'dl-area', 'dl-outside', 'dl-stage', 'dl-returns']) {
  assert.ok(new RegExp(`<label[^>]*for="${id}"`).test(html), `missing label for ${id}`);
}
assert.match(html, /role="alert"/);
assert.match(html, /aria-live="polite"/);
assert.match(html, /min-height:46px/);
assert.ok(!/on(click|input|change)=/.test(html), 'no inline event handlers');
assert.ok(html.includes('<script src="/assets/app.js"></script>'), 'shared header script is loaded');

console.log('duct leakage calculator: all checks passed');
