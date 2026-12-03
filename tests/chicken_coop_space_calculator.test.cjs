/* Regression checks for the chicken coop space core, its catalog cases and the
   page's offline, no-storage contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'chicken-coop-space-calculator';
const file = path.join(root, 'frontend/tools', slug, 'index.html');
const html = fs.readFileSync(file, 'utf8');
const start = html.indexOf('/* chicken-coop-core:start */');
const end = html.indexOf('/* chicken-coop-core:end */');
assert.ok(start > -1 && end > start, 'coop core markers missing');
const core = html.slice(start, end + '/* chicken-coop-core:end */'.length);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = CoopCore;', sandbox);
const T = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(T.compute(input));
const failure = (input) => {
  try {
    run(input);
  } catch (error) {
    return error.message;
  }
  return null;
};
const roundHalfUp = (value, places) => {
  const factor = 10 ** places;
  return Math.floor(value * factor + 0.5) / factor + 0;
};

// ---- Documented surface ---------------------------------------------------
assert.deepEqual(Object.keys(T.ALLOWANCES).sort(),
  ['coopMinimum', 'coopTarget', 'nestHensPerBox', 'perch', 'run']);
assert.deepEqual(plain(T.ALLOWANCES.coopTarget), { min: 3, max: 4, unit: 'sq ft' });
assert.deepEqual(plain(T.ALLOWANCES.coopMinimum), { min: 1.5, max: 2, unit: 'sq ft' });
assert.equal(T.ALLOWANCES.run.min, 10, 'run allowance');
assert.deepEqual(plain(T.ALLOWANCES.perch), { min: 6, max: 10, unit: 'in' });
assert.deepEqual(plain(T.ALLOWANCES.nestHensPerBox), { min: 4, max: 5 });
assert.deepEqual(plain(T.LIMITS), { hens: { min: 1, max: 500 } });

// ---- An independent model -------------------------------------------------
// Half-square-foot units, looped nest-box counts and a separate rounding helper,
// so the page is never checked against a copy of its own arithmetic.
const model = (hens) => {
  const boxesFor = (perBox) => {
    let boxes = 0;
    while (boxes * perBox < hens) boxes += 1;
    return Math.max(1, boxes);
  };
  return {
    coopRecommendedMin: roundHalfUp((hens * 6) / 2, 1),
    coopRecommendedMax: roundHalfUp((hens * 8) / 2, 1),
    coopMinimumMin: roundHalfUp((hens * 3) / 2, 1),
    coopMinimumMax: roundHalfUp((hens * 4) / 2, 1),
    runArea: roundHalfUp(hens * 10, 1),
    perchMinIn: roundHalfUp(hens * 6, 1),
    perchMaxIn: roundHalfUp(hens * 10, 1),
    perchMinFt: roundHalfUp(hens / 2, 2),
    perchMaxFt: roundHalfUp((hens * 10) / 12, 2),
    nestBoxesMin: boxesFor(5),
    nestBoxesMax: boxesFor(4),
  };
};

let sweeps = 0;
for (let hens = 1; hens <= 200; hens += 1) {
  const actual = run({ hens: String(hens) });
  const want = model(hens);
  assert.equal(actual.hens, hens, `echoes ${hens} hens`);
  for (const [key, value] of Object.entries(want)) {
    assert.equal(actual[key], value, `${hens} hens at ${key}`);
    sweeps += 1;
  }
}

// Floors are ordered, positive and grow with the flock.
let previous = null;
for (let hens = 1; hens <= 120; hens += 1) {
  const result = run({ hens: String(hens) });
  assert.ok(result.coopMinimumMin < result.coopRecommendedMin, `${hens}: minimum floor below target`);
  assert.ok(result.coopRecommendedMax <= result.runArea, `${hens}: coop never needs more than the run`);
  assert.ok(result.nestBoxesMin <= result.nestBoxesMax, `${hens}: nest box range ordered`);
  assert.ok(result.perchMinIn <= result.perchMaxIn, `${hens}: perch range ordered`);
  if (previous) {
    assert.ok(result.coopRecommendedMin > previous.coopRecommendedMin, `${hens}: floor grows`);
    assert.ok(result.nestBoxesMin >= previous.nestBoxesMin, `${hens}: nests never shrink`);
  }
  previous = result;
}
// Twelve hens is the first flock where both nest rules agree on three boxes.
assert.equal(run({ hens: '11' }).nestBoxesMax, 3);
assert.equal(run({ hens: '11' }).nestBoxesMin, 3);
assert.deepEqual([run({ hens: '5' }).nestBoxesMin, run({ hens: '5' }).nestBoxesMax], [1, 2]);

// ---- The catalog record and its cases ------------------------------------
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Chicken Coop Space Calculator');
assert.equal(record.category, 'Home & Garden');
assert.equal(record.subcategory, 'Planning');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.ok(record.tags.includes('chickens') && record.tags.includes('coop') && record.tags.includes('poultry'), 'record tags');
assert.ok(record.aliases.includes('Coop Space Calculator'), 'record alias');
assert.ok(record.guidance.length < 500, 'guidance stays a banner');
assert.ok(/ceil\(hens \/ 5\)/.test(record.method), 'method states the nest box ceiling');
assert.ok(/1\.5 to 2 sq ft/.test(record.method), 'method states the confined minimum');
assert.ok(/no storage, uploads or network access/.test(record.method), 'method documents local limits');
assert.equal(record.sources.length, 2, 'two sources');
for (const source of record.sources) {
  assert.ok(source.title && /^https:\/\//.test(source.url), 'source has a title and URL');
}
assert.ok(record.sources.some((source) => /Utah State University Extension/.test(source.title)), 'the USU fact sheet is cited');
assert.ok(record.sources.some((source) => /eXtension/.test(source.title)), 'the eXtension guidance is cited');

assert.equal(record.testCases.length, 15, 'catalog case count');
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(kinds('golden'), 6, 'six golden cases');
assert.equal(kinds('boundary'), 4, 'four boundary cases');
assert.equal(kinds('validation'), 5, 'five validation cases');

let checked = 0;
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    checked += 1;
    continue;
  }
  const actual = run(testCase.input);
  assert.ok(Object.keys(testCase.expected).length >= 3, `${testCase.name} pins enough fields`);
  for (const [key, value] of Object.entries(testCase.expected)) {
    assert.equal(actual[key], value, `${testCase.name}.${key}`);
    checked += 1;
  }
  const want = model(Number(testCase.input.hens));
  for (const [key, value] of Object.entries(want)) {
    assert.equal(actual[key], value, `${testCase.name} matches the model at ${key}`);
  }
}

// ---- Page contract -------------------------------------------------------
assert.ok(/<label for="hens">/.test(html), 'the flock field is labelled');
assert.ok(/aria-live="polite"/.test(html), 'the result is announced');
assert.ok(/type="submit"/.test(html) && /type="button"/.test(html), 'buttons are explicitly typed');
assert.ok(/id="hens"[^>]*inputmode="numeric"/.test(html), 'the flock field asks for a numeric keypad');
for (const forbidden of ['fetch(', 'XMLHttpRequest', 'localStorage', 'sessionStorage', 'indexedDB', 'https://', 'http://']) {
  assert.ok(!html.includes(forbidden), `page must not use ${forbidden}`);
}

// ---- The catalog keeps growing -------------------------------------------
assert.equal(catalog.tools.length, 2673, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2412, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Home & Garden').length, 64, 'Home & Garden count');

console.log('chicken-coop-space-calculator: all checks passed ('
  + record.testCases.length + ' catalog cases, ' + checked + ' expected fields, '
  + sweeps + ' model comparisons)');
