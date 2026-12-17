/* ISO 286 limits and fits: the embedded grade and deviation tables, the
   published ANSI B4.2 preferred-fit limits as external anchors, the limits and
   clearance arithmetic, the refusals, the catalog cases and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'iso-286-fit-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* isofit-core:start */';
const endMarker = '/* isofit-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = IsoFitCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const solve = (input) => plain(C.describe(input));
const failure = (input) => {
  try { C.describe(input); } catch (error) { return error.message; }
  return null;
};

// ---- The exported surface.
assert.deepEqual(plain(Object.keys(C)).sort(), [
  'DEV', 'IT', 'IT_STEPS', 'MESSAGES', 'SHAFT_LETTERS', 'describe', 'holeLimits', 'isNumber',
  'itFor', 'round', 'shaftLimits'
]);
assert.equal(C.IT_STEPS.length, 13);
assert.deepEqual(plain(C.IT_STEPS[0]), [0, 3]);
assert.deepEqual(plain(C.IT_STEPS[12]), [400, 500]);

// ---- The IT chart: every step carries grades 1 to 18 and they grow with the grade.
const spots = [
  [0, 6, 6], [0, 7, 10], [2, 7, 15], [4, 7, 21], [5, 7, 25], [7, 7, 35],
  [8, 7, 40], [9, 7, 46], [10, 7, 52], [11, 7, 57], [12, 7, 63],
  [5, 6, 16], [12, 6, 40], [5, 11, 160], [12, 11, 400], [3, 8, 27]
];
for (const [step, grade, value] of spots) {
  const bands = C.IT[step];
  assert.ok(bands, 'step ' + step + ' exists');
  assert.equal(bands[grade], value, 'IT' + grade + ' at step ' + step);
}
for (let index = 0; index < C.IT.length; index += 1) {
  for (let grade = 1; grade <= 18; grade += 1) {
    assert.ok(typeof C.IT[index][grade] === 'number' && C.IT[index][grade] > 0,
      'IT' + grade + ' at step ' + index);
    if (grade > 1) assert.ok(C.IT[index][grade] > C.IT[index][grade - 1], 'grades grow');
  }
}

// ---- The deviation tables: bands are contiguous, cover 0 to 500 mm, and every
// band's deviation reproduces the grade width of its own size step.
const GRADE_RANGE = {
  c: [8, 12], d: [5, 13], e: [5, 10], f: [3, 10], g: [3, 10], k: [3, 13],
  m: [3, 9], n: [3, 9], p: [3, 10], r: [3, 10], s: [3, 10], t: [5, 8], u: [5, 9], x: [5, 10]
};
const stepOf = (size) => {
  for (let index = 0; index < C.IT_STEPS.length; index += 1) {
    if (size > C.IT_STEPS[index][0] && size <= C.IT_STEPS[index][1]) return index;
  }
  return -1;
};
assert.deepEqual(plain(Object.keys(C.DEV)).sort(), Object.keys(GRADE_RANGE).sort());
for (const [letter, bands] of Object.entries(C.DEV)) {
  assert.ok(bands[0][0] <= 24, letter + ' starts at or below 24 mm');
  assert.equal(bands[bands.length - 1][1], 500, letter + ' ends at 500 mm');
  for (let index = 0; index < bands.length; index += 1) {
    const [low, high, value] = bands[index];
    assert.ok(high > low, letter + ' band ' + low + ' to ' + high);
    if (index > 0) assert.equal(low, bands[index - 1][1], letter + ' bands are contiguous');
    assert.ok(stepOf(high) >= 0, letter + ' band inside the IT range');
    const grades = typeof value === 'object' ? Object.keys(value).map(Number) : [GRADE_RANGE[letter][0]];
    for (const grade of grades) {
      assert.ok(grade >= GRADE_RANGE[letter][0] && grade <= GRADE_RANGE[letter][1],
        letter + ' grade ' + grade + ' in range');
      const limits = C.shaftLimits(letter, grade, high);
      assert.ok(limits, letter + grade + ' at ' + high);
      assert.equal(Math.round((limits.es - limits.ei) * 1000) / 1000, C.IT[stepOf(high)][grade],
        letter + grade + ' span at band ending ' + high);
    }
  }
}
assert.deepEqual(plain(C.SHAFT_LETTERS).sort(), [
  'c', 'd', 'e', 'f', 'g', 'h', 'js', 'k', 'm', 'n', 'p', 'r', 's', 't', 'u', 'x'
]);

// ---- The published ANSI B4.2 preferred fits, size by size (mm).
const published = {
  '7': { 'H11/c11': [7.090, 7.000, 6.920, 6.830], 'H9/d9': [7.036, 7.000, 6.960, 6.924],
    'H8/f7': [7.022, 7.000, 6.987, 6.972], 'H7/g6': [7.015, 7.000, 6.995, 6.986],
    'H7/h6': [7.015, 7.000, 7.000, 6.991], 'H7/k6': [7.015, 7.000, 7.010, 7.001],
    'H7/n6': [7.015, 7.000, 7.019, 7.010], 'H7/p6': [7.015, 7.000, 7.024, 7.015],
    'H7/s6': [7.015, 7.000, 7.032, 7.023], 'H7/u6': [7.015, 7.000, 7.037, 7.028] },
  '10': { 'H11/c11': [10.090, 10.000, 9.920, 9.830], 'H9/d9': [10.036, 10.000, 9.960, 9.924],
    'H8/f7': [10.022, 10.000, 9.987, 9.972], 'H7/g6': [10.015, 10.000, 9.995, 9.986],
    'H7/h6': [10.015, 10.000, 10.000, 9.991], 'H7/k6': [10.015, 10.000, 10.010, 10.001],
    'H7/n6': [10.015, 10.000, 10.019, 10.010], 'H7/p6': [10.015, 10.000, 10.024, 10.015],
    'H7/s6': [10.015, 10.000, 10.032, 10.023], 'H7/u6': [10.015, 10.000, 10.037, 10.028] },
  '19': { 'H11/c11': [19.130, 19.000, 18.890, 18.760], 'H9/d9': [19.052, 19.000, 18.935, 18.883],
    'H8/f7': [19.033, 19.000, 18.980, 18.959], 'H7/g6': [19.021, 19.000, 18.993, 18.980],
    'H7/h6': [19.021, 19.000, 19.000, 18.987], 'H7/k6': [19.021, 19.000, 19.015, 19.002],
    'H7/n6': [19.021, 19.000, 19.028, 19.015], 'H7/p6': [19.021, 19.000, 19.035, 19.022],
    'H7/s6': [19.021, 19.000, 19.048, 19.035], 'H7/u6': [19.021, 19.000, 19.054, 19.041] },
  '24': { 'H11/c11': [24.130, 24.000, 23.890, 23.760], 'H9/d9': [24.052, 24.000, 23.935, 23.883],
    'H8/f7': [24.033, 24.000, 23.980, 23.959], 'H7/g6': [24.021, 24.000, 23.993, 23.980],
    'H7/h6': [24.021, 24.000, 24.000, 23.987], 'H7/k6': [24.021, 24.000, 24.015, 24.002],
    'H7/n6': [24.021, 24.000, 24.028, 24.015], 'H7/p6': [24.021, 24.000, 24.035, 24.022],
    'H7/s6': [24.021, 24.000, 24.048, 24.035], 'H7/u6': [24.021, 24.000, 24.054, 24.041] }
};
let anchors = 0;
for (const [size, fits] of Object.entries(published)) {
  for (const [fit, limits] of Object.entries(fits)) {
    const [hole, shaft] = fit.split('/');
    const answer = solve({ size: size, hole: hole, shaft: shaft });
    assert.deepEqual([answer.holeMax, answer.holeMin, answer.shaftMax, answer.shaftMin], limits,
      size + ' mm ' + fit);
    anchors += 1;
  }
}
assert.equal(anchors, 40);

// ---- The shipped default, worked by hand.
const shipped = solve({ size: '25', hole: 'H7', shaft: 'g6' });
assert.equal(shipped.size, 25);
assert.deepEqual(shipped.band, [18, 30]);
assert.equal(shipped.holeEi, 0);
assert.equal(shipped.holeEs, 21);
assert.equal(shipped.holeMin, 25);
assert.equal(shipped.holeMax, 25.021);
assert.equal(shipped.shaftEs, -7);
assert.equal(shipped.shaftEi, -20);
assert.equal(shipped.shaftMin, 24.98);
assert.equal(shipped.shaftMax, 24.993);
assert.equal(shipped.minClearance, 7);
assert.equal(shipped.maxClearance, 41);
assert.equal(shipped.fit, 'clearance');
assert.equal(shipped.rows.length, C.DEV.g.length);
assert.equal(shipped.rows.filter((row) => row.selected).length, 1);
assert.deepEqual(shipped.rows.find((row) => row.selected).low, 18);

// ---- A JS hole is centred, an h shaft sits on zero, an interference reads negative.
const jsHole = solve({ size: '80', hole: 'JS7', shaft: 'g6' });
assert.equal(jsHole.holeEi, -15);
assert.equal(jsHole.holeEs, 15);
assert.equal(jsHole.minClearance, -5);
assert.equal(jsHole.fit, 'transition');
const exact = solve({ size: '30', hole: 'H7', shaft: 'h6' });
assert.equal(exact.shaftEs, 0);
assert.equal(exact.minClearance, 0);
assert.equal(exact.fit, 'clearance', 'a line-to-line minimum is still a clearance fit');
const press = solve({ size: '120', hole: 'H7', shaft: 's6' });
assert.equal(press.maxClearance, -44);
assert.equal(press.minClearance, -101);
assert.equal(press.fit, 'interference');

// ---- Invariants over a sweep of sizes and classes.
const HOLE_CLASSES = ['H6', 'H7', 'H8', 'H9', 'H10', 'H11', 'H12', 'JS6', 'JS7', 'JS8', 'JS9'];
const SHAFT_CLASSES = ['c11', 'd9', 'd10', 'e8', 'e9', 'f6', 'f7', 'f8', 'g6', 'g7', 'h6', 'h7',
  'h8', 'h9', 'h11', 'js6', 'js7', 'k6', 'k7', 'm6', 'm7', 'n6', 'n7', 'p6', 'p7', 'r6', 's6', 't6', 'u6', 'x6'];
let seed = 20261217;
const next = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
let swept = 0;
let refused = 0;
for (let index = 0; index < 400; index += 1) {
  const size = Math.round((0.1 + next() * 499.9) * 100) / 100;
  const hole = HOLE_CLASSES[Math.floor(next() * HOLE_CLASSES.length)];
  const shaft = SHAFT_CLASSES[Math.floor(next() * SHAFT_CLASSES.length)];
  let answer;
  try {
    answer = solve({ size: String(size), hole: hole, shaft: shaft });
  } catch (error) {
    assert.match(error.message, /does not tabulate/, 'only a table gap may refuse ' + size + ' ' + hole + '/' + shaft);
    refused += 1;
    continue;
  }
  const micron = (value) => Math.round(value * 1000);
  assert.equal(micron(answer.holeMax) - micron(answer.holeMin), answer.itHole,
    'hole span ' + size + ' ' + hole);
  assert.equal(micron(answer.shaftMax) - micron(answer.shaftMin), answer.itShaft,
    'shaft span ' + size + ' ' + shaft);
  assert.equal(answer.maxClearance - answer.minClearance,
    answer.itHole + answer.itShaft, 'the fit band is the two grades');
  assert.ok(answer.maxClearance >= answer.minClearance, 'the band runs the right way');
  assert.equal(answer.fit === 'clearance', answer.minClearance >= 0);
  assert.equal(answer.fit === 'interference', answer.minClearance < 0 && answer.maxClearance <= 0);
  assert.ok(size > answer.band[0] && size <= answer.band[1], 'the size sits inside the reported band');
  assert.equal(answer.rows.length, (C.DEV[shaft.replace(/\d/g, '')] || C.IT_STEPS).length,
    'one row per band ' + shaft);
  assert.equal(answer.rows.filter((row) => row.selected).length, 1, 'exactly one band is selected');
  swept += 1;
}
assert.equal(swept + refused, 400);
assert.ok(swept > 350, 'most classes are tabulated');

// ---- The refusals.
assert.equal(failure({ size: '', hole: 'H7', shaft: 'g6' }), 'Enter the nominal size in millimetres.');
assert.equal(failure({ size: 'wide', hole: 'H7', shaft: 'g6' }), 'Write the nominal size as a number, for example 25.');
assert.equal(failure({ size: '0', hole: 'H7', shaft: 'g6' }),
  'The nominal size must be above 0 and no more than 500 mm; the ISO 286 tables stop at 500 mm.');
assert.equal(failure({ size: '501', hole: 'H7', shaft: 'g6' }),
  'The nominal size must be above 0 and no more than 500 mm; the ISO 286 tables stop at 500 mm.');
assert.equal(failure({ size: '25', hole: 'K7', shaft: 'g6' }),
  'This page covers H and JS holes only, written in capitals, for example H7.');
assert.equal(failure({ size: '25', hole: 'H', shaft: 'g6' }),
  'Write the hole class as a letter and a grade, for example H7.');
assert.equal(failure({ size: '25', hole: 'H7', shaft: 'G6' }),
  'This page covers the shafts c to h, js and k to x, written in lowercase, for example g6.');
assert.equal(failure({ size: '25', hole: 'H7', shaft: 'g12' }),
  'ISO 286 does not tabulate g12 in this table; g covers grades 3 to 10.');
assert.equal(failure({ size: '10', hole: 'H7', shaft: 't6' }),
  'ISO 286 does not tabulate t6 at 10 mm; the t table starts at 24 mm.');
assert.equal(failure({ size: '25', hole: 'H0', shaft: 'g6' }),
  'ISO 286 does not tabulate H0; the grades in this table run from 1 to 18.');
assert.equal(failure({ size: '25', hole: '', shaft: 'g6' }), 'Choose a hole class, for example H7.');
assert.equal(failure({ size: '25', hole: 'H7', shaft: '' }), 'Choose a shaft class, for example g6.');
assert.equal(failure({ size: 25, hole: 'H7', shaft: 'g6' }), null, 'a numeric size is accepted');

// ---- The catalog record and its cases.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const matches = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(matches.length, 1, 'slug must exist exactly once');
const entry = matches[0];
assert.equal(entry.name, 'ISO 286 Limits and Fits Calculator');
assert.equal(entry.category, 'Mechanical & Structural Engineering');
assert.equal(entry.subcategory, 'Estimation & calculation');
assert.equal(entry.risk, 'moderate');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.reviewedAt, null);
assert.equal(entry.listed, true);
assert.equal(entry.legacyCategory, null);
assert.equal(new Set(entry.tags).size, entry.tags.length, 'duplicate tags');
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'duplicate aliases');
assert.ok(entry.guidance.length > 150 && entry.guidance.length < 520, 'guidance stays a banner');
assert.ok(entry.method.length > 900, 'method must document the model and its limits');
assert.match(entry.method, /ISO 286/);
assert.match(entry.method, /does not model the K to Z hole classes/);
assert.ok(entry.description.length > 120 && entry.description.length < 320, 'description length');
assert.equal(entry.sources.length, 2);
assert.ok(entry.sources.every((source) => /^https:\/\//.test(source.url)), 'https sources');
assert.ok(entry.sources.some((source) => /machiningdoctor\.com/.test(source.url)), 'the grade chart is cited');
assert.ok(entry.sources.some((source) => /hole-shaft-tolerance-chart\.pdf$/.test(source.url)), 'the fit limits are cited');
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'golden').length, 14);
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'validation').length, 13);

for (const testCase of entry.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const answer = solve(testCase.input);
  for (const [field, value] of Object.entries(testCase.expected)) {
    assert.deepEqual(answer[field], value, testCase.name + ' ' + field);
  }
}

// ---- Catalog totals and the Mechanical & Structural Engineering count.
assert.equal(catalog.tools.length, 3047, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2785, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Mechanical & Structural Engineering').length, 79,
  'Mechanical & Structural Engineering count');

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
assert.match(html, /<h1>ISO 286 Limits and Fits Calculator<\/h1>/, 'page heading');
assert.match(html, /id="err" role="alert" aria-live="polite"/, 'live error region');
assert.match(html, /id="out" hidden aria-live="polite"/, 'live result region');
assert.ok(!/https?:\/\//.test(html), 'no third-party reference on the page');
assert.ok(!/eval\(|new Function/.test(html), 'no eval');
assert.ok(!/\son(?:click|change|input|submit|load|error|focus|blur|reset)\s*=/i.test(html),
  'no inline event handlers');
assert.match(html, /@media \(max-width:560px\)/, 'the layout stacks on a phone');
assert.match(html, /min-height:44px/, 'touch targets');
for (const id of ['fit-form', 'size', 'hole', 'shaft', 'run', 'reset', 'err', 'out', 'headline',
  'sub', 'fact-band', 'fact-ith', 'fact-its', 'fact-hole', 'fact-hole-limits', 'fact-shaft',
  'fact-shaft-limits', 'fact-max', 'fact-min', 'fact-fit', 'warn', 'tab', 'tab-body', 'tab-title', 'method']) {
  assert.match(html, new RegExp('id="' + id + '"'), 'missing control ' + id);
}
assert.match(html, /<button type="submit" id="run">Calculate limits<\/button>/, 'submit button');
assert.match(html, /<button type="reset" id="reset"/, 'reset button');
assert.match(html, /<table class="ctab" id="tab" aria-labelledby="tab-title">/, 'band table');
assert.match(html, /var DEFAULTS = \{/, 'the sample ships with the page');
assert.match(html, /ISO 286/, 'the standard is named on the page');
assert.match(html, /class="legend"/, 'the form explains itself');

console.log('iso 286 fit calculator: ok');
