/* CCME water quality index: the scope, frequency and amplitude factors, the
   excursion arithmetic in both directions, an independent oracle over a swept
   set of records and the hand-worked cases, the refusals, the catalog cases and
   the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'ccme-water-quality-index-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* ccme-wqi-core:start */';
const endMarker = '/* ccme-wqi-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = WaterQualityIndexCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const near = (actual, expected, label, tolerance) => {
  const limit = tolerance === undefined ? 1e-9 : tolerance;
  const scale = Math.max(1, Math.abs(expected));
  assert.ok(Math.abs(actual - expected) <= limit * scale,
    label + ': ' + actual + ' is not within ' + limit + ' of ' + expected);
};
const solve = (parameters) => plain(C.describe({ parameters }));
const failure = (parameters) => {
  try { C.describe({ parameters }); } catch (error) { return error.message; }
  return null;
};
const row = (guideline, values, direction, name) => ({
  name: name || '', guideline: String(guideline), direction: direction || 'max', values
});

// ---- An independent model of the three factors, written from the definitions.
const numberList = (values) => String(values).split(/[\s,;]+/).filter(Boolean).map(Number);
const oracle = (rows) => {
  const perParameter = rows.map((item) => {
    const guideline = Number(item.guideline);
    const values = numberList(item.values);
    const direction = item.direction || 'max';
    let failed = 0;
    const excursions = [];
    for (const value of values) {
      if (direction === 'max' && value > guideline) excursions.push(value / guideline - 1);
      if (direction === 'min' && value < guideline) excursions.push(guideline / value - 1);
    }
    failed = excursions.length;
    return { tests: values.length, failed, sum: excursions.reduce((a, b) => a + b, 0) };
  });
  const tests = perParameter.reduce((total, item) => total + item.tests, 0);
  const failedTests = perParameter.reduce((total, item) => total + item.failed, 0);
  const failedParameters = perParameter.filter((item) => item.failed > 0).length;
  const excursionSum = perParameter.reduce((total, item) => total + item.sum, 0);
  const f1 = 100 * failedParameters / perParameter.length;
  const f2 = 100 * failedTests / tests;
  const nse = excursionSum / tests;
  const f3 = 100 * nse / (1 + nse);
  const score = 100 - Math.sqrt(f1 * f1 + f2 * f2 + f3 * f3) / 1.732;
  return { tests, failedTests, failedParameters, excursionSum, f1, f2, f3, score };
};

// ---- The exported surface and the bands.
assert.deepEqual(plain(C.DIRECTIONS), ['max', 'min']);
assert.equal(C.MAX_PARAMETERS, 12);
assert.equal(C.MAX_VALUES, 500);
assert.deepEqual(plain(Object.keys(C)).sort(), [
  'DIRECTIONS', 'MAX_PARAMETERS', 'MAX_VALUES', 'MESSAGES', 'RATING_BANDS', 'describe',
  'isNumber', 'ratingFor', 'round'
]);
assert.deepEqual(plain(C.RATING_BANDS).map((band) => band.min), [95, 80, 65, 45, 0]);
for (const [score, label] of [[100, 'Excellent'], [95, 'Excellent'], [94, 'Good'], [80, 'Good'],
  [79, 'Fair'], [65, 'Fair'], [64, 'Marginal'], [45, 'Marginal'], [44, 'Poor'], [0, 'Poor']]) {
  assert.equal(C.ratingFor(score), label, 'band for ' + score);
}
assert.equal(C.round(2.005, 2), 2.01, 'half-up rounding');
assert.equal(C.round(0.125, 2), 0.13, 'half-up rounding');

// ---- The hand-worked case: two parameters, five tests each, excursions 0.5 and 1.
const hand = solve([
  row(10, '5, 5, 5, 15, 20', 'max', 'A'),
  row(5, '6, 7, 8, 9, 10', 'min', 'B')
]);
assert.equal(hand.parameters, 2);
assert.equal(hand.tests, 10);
assert.equal(hand.failedParameters, 1);
assert.equal(hand.failedTests, 2);
near(hand.f1, 50, 'F1 is the share of parameters that fail', 1e-12);
near(hand.f2, 20, 'F2 is the share of tests that fail', 1e-12);
near(hand.nse, 0.15, 'the normalised sum of excursions', 1e-12);
near(hand.f3, 13.04, 'F3 = 100 nse / (1 + nse)', 1e-12);
assert.equal(hand.wqi, 68);
assert.equal(hand.rating, 'Fair');
assert.deepEqual(hand.rows.map((item) => item.failed), [2, 0]);
near(hand.rows[0].worst, 1, 'the worst excursion is the doubling', 1e-12);

// ---- A record that meets every guideline scores 100, and a value exactly at
// its guideline counts as met in both directions.
const clean = solve([
  row(10, '1, 5, 10', 'max', 'Nitrate'),
  row(5, '5, 6, 9', 'min', 'Dissolved oxygen')
]);
assert.equal(clean.wqi, 100);
assert.equal(clean.rating, 'Excellent');
assert.equal(clean.failedTests, 0);
assert.equal(clean.failedParameters, 0);
assert.equal(clean.excursionSum, 0);
assert.equal(clean.rows[0].worst, 0);

// ---- F3 is an asymptotic 0-100 map of nse: nse = 1 gives exactly 50, and a
// single test at twice the guideline (nse 1) is that case.
const fifty = solve([row(10, '20', 'max', 'Zinc')]);
near(fifty.nse, 1, 'nse of one doubled test', 1e-12);
near(fifty.f3, 50, 'F3 of nse 1', 1e-12);
assert.equal(fifty.wqi, 13);
assert.equal(fifty.rating, 'Poor');

// ---- A minimum-direction guideline divides the other way round.
const low = solve([row(6, '3', 'min', 'Dissolved oxygen')]);
near(low.excursionSum, 1, 'guideline / value - 1 is 1 at half the guideline', 1e-12);
assert.equal(low.wqi, 13);

// ---- The index cannot fall below zero however far out the sample is.
const extreme = solve([row(0.5, '1000', 'max', 'Ammonia')]);
assert.equal(extreme.wqi, 0);
assert.ok(extreme.rows[0].worst >= 1999, 'the excursion is reported, not clamped');
const hair = solve([row(10, '10.0001', 'max')]);
assert.equal(hair.failedTests, 1, 'a hair over the guideline is still a failure');
assert.ok(hair.wqi < 100, 'one failed test is not a clean record');

// ---- Monotonicity: adding a parameter that meets its guideline can only raise
// the index, and a larger excursion can only lower it.
const baseRows = [row(10, '12, 5, 5, 5', 'max', 'A'), row(0.02, '0.01, 0.01, 0.03, 0.01', 'max', 'B')];
const withoutClean = solve(baseRows).wqi;
const withClean = solve(baseRows.concat([row(100, '1, 2, 3, 4', 'max', 'C')])).wqi;
assert.ok(withClean >= withoutClean, 'a parameter that meets its guideline never lowers the index');
const gentle = solve([row(10, '11, 5, 5, 5', 'max')]).wqi;
const severe = solve([row(10, '30, 5, 5, 5', 'max')]).wqi;
assert.ok(severe < gentle, 'a larger excursion lowers the index');

// ---- A swept set of records against the independent model.
let seed = 20261216;
const rand = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
for (let trial = 0; trial < 240; trial += 1) {
  const count = 1 + Math.floor(rand() * 8);
  const rows = [];
  for (let index = 0; index < count; index += 1) {
    const direction = rand() < 0.5 ? 'max' : 'min';
    const guideline = Number((0.05 + rand() * 40).toFixed(3));
    const samples = 1 + Math.floor(rand() * 9);
    const values = [];
    for (let sample = 0; sample < samples; sample += 1) {
      const factor = 0.2 + rand() * 2.4;
      values.push(Number((guideline * factor).toFixed(3)));
    }
    rows.push(row(guideline, values.join(', '), direction, 'P' + (index + 1)));
  }
  const answer = solve(rows);
  const expected = oracle(rows);
  const abs = (actual, wanted, label, tolerance) => {
    assert.ok(Math.abs(actual - wanted) <= tolerance,
      label + ': ' + actual + ' is not within ' + tolerance + ' of ' + wanted);
  };
  assert.equal(answer.tests, expected.tests, 'tests ' + trial);
  assert.equal(answer.failedTests, expected.failedTests, 'failed tests ' + trial);
  assert.equal(answer.failedParameters, expected.failedParameters, 'failed parameters ' + trial);
  abs(answer.f1, expected.f1, 'F1 ' + trial, 0.0050001);
  abs(answer.f2, expected.f2, 'F2 ' + trial, 0.0050001);
  abs(answer.f3, expected.f3, 'F3 ' + trial, 0.0050001);
  abs(answer.nse, expected.excursionSum / expected.tests, 'nse ' + trial, 5.1e-7);
  abs(answer.excursionSum, expected.excursionSum, 'excursion sum ' + trial, 5.1e-5);
  near(answer.rows.reduce((total, item) => total + item.tests, 0), expected.tests, 'row tests ' + trial, 1e-12);
  assert.ok(answer.wqi >= 0 && answer.wqi <= 100, 'the index stays in range');
  assert.ok(Math.abs(answer.wqi - Math.round(expected.score)) <= 1, 'the index follows the model ' + trial);
  assert.equal(answer.rating, C.ratingFor(answer.wqi), 'the band follows the index');
}

// ---- Separators, arrays and numbers as values.
const spaced = solve([row(250, '180; 320 210,275', 'max', 'Sulphate')]);
const listed = solve([{ name: '', guideline: '250', direction: 'max', values: [180, 320, 210, 275] }]);
assert.equal(spaced.wqi, listed.wqi);
assert.equal(spaced.tests, 4);
assert.equal(solve([{ guideline: 10, direction: 'max', values: 25 }]).failedTests, 1, 'a bare number works');
assert.equal(solve([row(10, '  5 ,\t6\n7 ', 'max')]).tests, 3, 'whitespace and newlines separate values');
assert.equal(solve([row(10, '5, 5', 'max')]).rows[0].name, 'Parameter 1', 'an unnamed row is numbered');
assert.equal(solve([row(10, '5', 'MAX')]).rows[0].direction, 'max', 'the direction is case-insensitive');

// ---- Refusals.
assert.equal(failure([]), 'Add at least one parameter with its measured values.');
assert.equal(failure(undefined), 'Add at least one parameter with its measured values.');
assert.equal(failure(new Array(13).fill(row(10, '5'))), 'Enter at most 12 parameters.');
assert.equal(failure([row(10, '5'), { name: 'Copper', guideline: '', direction: 'max', values: '0.01' }]),
  'Parameter 2: enter the guideline value.');
assert.equal(failure([row('ten', '5')]),
  'Parameter 1: write the guideline as a number, for example 10.');
assert.equal(failure([row(0, '5')]), 'Parameter 1: the guideline must be above zero.');
assert.equal(failure([row(-5, '5')]),
  'Parameter 1: write the guideline as a number, for example 10.');
assert.equal(failure([row(10, '5'), row(0.02, '')]),
  'Parameter 2: enter at least one measured value.');
assert.equal(failure([row(10, '5'), row(0.02, '0.01, two')]),
  'Parameter 2: write the measured values as numbers separated by commas.');
assert.equal(failure([row(10, '5, 0')]),
  'Parameter 1: values must be above zero; report a non-detect as its detection limit.');
assert.equal(failure([row(10, '5, -1')]),
  'Parameter 1: write the measured values as numbers separated by commas.');
assert.equal(failure([row(10, '5', 'both')]),
  'Parameter 1: choose whether the guideline is a maximum or a minimum.');
assert.equal(failure([row(10, new Array(501).fill('5').join(', '))]),
  'Parameter 1: enter at most 500 values at a time.');
const full = solve([row(10, new Array(500).fill('5').join(', '))]);
assert.equal(full.tests, 500, 'five hundred values are accepted');
assert.equal(full.failedTests, 0);

// ---- The catalog record and its cases.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const matches = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(matches.length, 1, 'slug must exist exactly once');
const entry = matches[0];
assert.equal(entry.name, 'CCME Water Quality Index Calculator');
assert.equal(entry.category, 'Environment');
assert.equal(entry.subcategory, 'Analysis & validation');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.reviewedAt, null);
assert.equal(entry.listed, true);
assert.equal(entry.legacyCategory, null);
assert.equal(new Set(entry.tags).size, entry.tags.length, 'duplicate tags');
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'duplicate aliases');
assert.ok(entry.guidance.length > 200 && entry.guidance.length < 520, 'guidance stays a banner');
assert.ok(entry.method.length > 900, 'method must document the model and its limits');
assert.ok(/F1/.test(entry.method) && /F2/.test(entry.method) && /F3/.test(entry.method),
  'all three factors are named');
assert.ok(/does not pick guidelines|does not choose guidelines/.test(entry.method),
  'the method states what is out of scope');
assert.equal(entry.sources.length, 2);
assert.ok(entry.sources.every((source) => /^https:\/\//.test(source.url)), 'https sources');
assert.ok(entry.sources.some((source) => /ccme\.ca/.test(source.url)), 'the manual is cited');
assert.ok(entry.sources.some((source) => /unstats\.un\.org/.test(source.url)), 'the technical report is cited');
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'golden').length, 8);
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'validation').length, 11);

for (const testCase of entry.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input.parameters), testCase.expectedError, testCase.name);
    continue;
  }
  const answer = solve(testCase.input.parameters);
  for (const [field, expected] of Object.entries(testCase.expected)) {
    if (typeof expected === 'number') {
      assert.equal(answer[field], expected, testCase.name + ' ' + field);
    } else {
      assert.equal(answer[field], expected, testCase.name + ' ' + field);
    }
  }
}

// ---- Catalog totals and the Environment count.
assert.equal(catalog.tools.length, 3069, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2807, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Environment').length, 80,
  'Environment count');

// ---- The new name and aliases belong to no other tool.
const others = new Map();
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  for (const value of [tool.name, ...(tool.aliases || [])]) {
    others.set(value.toLowerCase(), tool.slug);
  }
}
for (const value of [entry.name, ...entry.aliases]) {
  assert.ok(!others.has(value.toLowerCase()), 'name or alias already used: ' + value);
}

// ---- The page contract.
assert.match(html, /<html lang="en">/, 'language');
assert.match(html, /name="viewport"/, 'viewport');
assert.match(html, /\/assets\/style\.css/, 'shared stylesheet');
assert.match(html, /<main>/, 'main landmark');
assert.match(html, /<h1>CCME Water Quality Index Calculator<\/h1>/, 'page heading');
assert.match(html, /id="err" role="alert" aria-live="polite"/, 'live error region');
assert.match(html, /id="out" hidden aria-live="polite"/, 'live result region');
assert.ok(!/https?:\/\//.test(html), 'no third-party reference on the page');
assert.ok(!/eval\(|new Function/.test(html), 'no eval');
assert.ok(!/\son(?:click|change|input|submit|load|error|focus|blur|reset)\s*=/i.test(html),
  'no inline event handlers');
assert.match(html, /@media \(max-width:560px\)/, 'the layout stacks on a phone');
assert.match(html, /min-height:44px/, 'touch targets');
for (const id of ['wqi-form', 'rows', 'add', 'run', 'reset', 'headline', 'sub',
  'fact-f1', 'fact-f2', 'fact-f3', 'fact-parameters', 'fact-tests', 'fact-failed',
  'per', 'per-body', 'rows-title', 'method']) {
  assert.match(html, new RegExp('id="' + id + '"'), 'missing control ' + id);
}
assert.match(html, /<button type="submit" id="run">Calculate index<\/button>/, 'submit button');
assert.match(html, /<button type="reset" id="reset"/, 'reset button');
assert.match(html, /<button type="button" id="add"/, 'add button');
assert.match(html, /<table class="per" id="per" aria-labelledby="rows-title">/, 'result table');
assert.match(html, /data-field="guideline"/, 'guideline field');
assert.match(html, /data-field="direction"/, 'direction field');
assert.match(html, /data-field="values"/, 'values field');
assert.match(html, /<option value="max">A maximum<\/option>/, 'maximum direction');
assert.match(html, /<option value="min">A minimum<\/option>/, 'minimum direction');
assert.match(html, /var DEFAULTS = \[/, 'the sample record ships with the page');
assert.match(html, /Total phosphorus \(mg\/L\)/, 'the sample names a parameter');
assert.match(html, /1\.732/, 'the normalisation is on the page');
assert.match(html, /class="legend"/, 'the form explains itself');

console.log('ccme water quality index calculator: ok');
