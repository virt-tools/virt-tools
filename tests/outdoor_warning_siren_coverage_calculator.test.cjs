/* Outdoor warning siren coverage calculator: the attenuation-per-doubling
   arithmetic, published FEMA CPG 1-17 anchors, the catalog record's cases and
   the page's offline, no-storage contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'outdoor-warning-siren-coverage-calculator';
const file = path.join(root, 'frontend/tools', slug, 'index.html');
const html = fs.readFileSync(file, 'utf8');
const startMarker = '/* siren-coverage-core:start */';
const endMarker = '/* siren-coverage-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'siren core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { Math, Number, String, Object, JSON, RegExp, Error, module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = SirenCoverageCore;', sandbox);
const T = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(T.compute(input));
const failure = (input) => {
  try {
    run(input);
  } catch (error) {
    return { message: error.message, field: error.field };
  }
  return null;
};
const near = (a, b, tolerance, label) =>
  assert.ok(Math.abs(a - b) <= tolerance, label + ': ' + a + ' vs ' + b);

// ---- Documented surface ---------------------------------------------------
assert.equal(T.CONSTANTS.REF_FT, 100, 'reference distance');
assert.equal(T.CONSTANTS.REF_M, 30.48, 'reference distance in metres');
assert.equal(T.CONSTANTS.MIN_LISTENER_DBC, 70, 'minimum listener level');
assert.equal(T.CONSTANTS.M_PER_FT, 0.3048, 'exact metres per foot');
assert.equal(T.CONSTANTS.SQFT_PER_SQMI, 27878400, 'square feet per square mile');
assert.equal(T.CONSTANTS.SQFT_PER_ACRE, 43560, 'square feet per acre');
assert.equal(T.CONSTANTS.SQFT_TO_M2, 0.09290304, 'exact square metres per square foot');
assert.equal(T.CONSTANTS.M2_PER_KM2, 1000000, 'square metres per square kilometre');
assert.equal(T.CONSTANTS.M2_PER_HA, 10000, 'square metres per hectare');
assert.equal(JSON.stringify(T.UNITS), JSON.stringify(['ft', 'm']));
assert.equal(JSON.stringify(T.TABLE_RATINGS), JSON.stringify([100, 110, 120, 130]));
assert.equal(JSON.stringify(T.DEFAULTS), JSON.stringify({ rating: '120', ambient: '50', margin: '10', loss: '10', unit: 'ft' }));
assert.equal(T.SPECS.rating.min, 70);
assert.equal(T.SPECS.rating.max, 140);
assert.equal(T.SPECS.ambient.min, 30);
assert.equal(T.SPECS.ambient.max, 90);
assert.equal(T.SPECS.margin.min, 0);
assert.equal(T.SPECS.margin.max, 30);
assert.equal(T.SPECS.loss.min, 4);
assert.equal(T.SPECS.loss.max, 20);

// ---- Default case, detail and the rating table -----------------------------
const base = run({});
assert.equal(base.unit, 'ft');
assert.equal(base.required, 70);
assert.equal(base.headroom, 50);
assert.equal(base.covered, true);
assert.equal(base.radiusFt, 3200);
assert.equal(base.radiusM, 975);
assert.equal(base.diameterFt, 6400);
assert.equal(base.diameterM, 1951);
assert.equal(base.areaSqFt, 32169909);
assert.equal(base.areaSqMi, 1.15);
assert.equal(base.areaKm2, 2.99);
assert.equal(base.areaAcres, 738.5);
assert.equal(base.areaHa, 298.9);
assert.equal(base.rows.length, 4);
assert.deepEqual(base.rows.map((row) => row.rating), [100, 110, 120, 130]);
assert.deepEqual(base.rows.map((row) => row.headroom), [30, 40, 50, 60]);
assert.deepEqual(base.rows.map((row) => row.radiusFt), [800, 1600, 3200, 6400]);
assert.deepEqual(base.rows.map((row) => row.areaSqMi), [0.07, 0.29, 1.15, 4.62]);
assert.deepEqual(base.rows.map((row) => row.entered), [false, false, true, false]);
assert.equal(base.rows.filter((row) => row.entered).length, 1);

// A rating that is not in the common list joins the table in its sorted place.
const offList = run({ rating: '118.5', ambient: '55.1', margin: '14.9', loss: '7.5' });
assert.equal(offList.required, 70, '55.1 + 14.9 lands exactly on the 70 dB(C) floor');
assert.equal(offList.headroom, 48.5);
assert.deepEqual(offList.rows.map((row) => row.rating), [100, 110, 118.5, 120, 130]);
assert.deepEqual(offList.rows.map((row) => row.entered), [false, false, true, false, false]);
assert.equal(offList.radiusFt, 8844);
assert.equal(offList.radiusM, 2696);

// ---- Boundaries ------------------------------------------------------------
const zero = run({ rating: '70' });
assert.equal(zero.headroom, 0);
assert.equal(zero.covered, true, 'zero headroom still covers the reference circle');
assert.equal(zero.radiusFt, 100);
assert.equal(zero.areaSqMi, 0);
assert.equal(zero.areaAcres, 0.7);
const none = run({ rating: '70', ambient: '80' });
assert.equal(none.required, 90);
assert.equal(none.headroom, -20);
assert.equal(none.covered, false);
assert.equal(none.radiusFt, 0);
assert.equal(none.radiusM, 0);
assert.equal(none.diameterFt, 0);
assert.equal(none.areaSqMi, 0);
assert.equal(none.areaAcres, 0);
assert.equal(none.rows.find((row) => row.entered).headroom, -20);
assert.equal(none.rows.find((row) => row.entered).radiusFt, 0);
const floor = run({ rating: '80', ambient: '30', margin: '0' });
assert.equal(floor.required, 70, 'the 70 dB(C) floor raises a low ambient plus margin');
assert.equal(floor.headroom, 10);
assert.equal(floor.radiusFt, 200);
const maxed = run({ rating: '140', ambient: '90', margin: '30', loss: '20' });
assert.equal(maxed.required, 120);
assert.equal(maxed.headroom, 20);
assert.equal(maxed.radiusFt, 200);
const huge = run({ rating: '140', ambient: '30', margin: '0', loss: '4' });
assert.equal(huge.headroom, 70);
assert.equal(huge.radiusFt, 18536380);
assert.equal(huge.radiusM, 5649889);
assert.equal(huge.areaSqMi, 38719690.38);
const metric = run({ unit: 'm' });
assert.equal(metric.unit, 'm');
assert.equal(metric.radiusFt, base.radiusFt, 'the unit only changes display');
assert.equal(metric.radiusM, base.radiusM);

// ---- Refusals --------------------------------------------------------------
const expectFailure = (input, message, field) => {
  const got = failure(input);
  assert.ok(got, 'expected a refusal for ' + JSON.stringify(input));
  assert.equal(got.message, message);
  assert.equal(got.field, field);
};
expectFailure({ rating: '' }, 'Siren rated output is required.', 'rating');
expectFailure({ rating: '   ' }, 'Siren rated output is required.', 'rating');
expectFailure({ rating: '120 dB(C)' }, 'Siren rated output must be a number without units.', 'rating');
expectFailure({ rating: '1e2' }, 'Siren rated output must be a number without units.', 'rating');
expectFailure({ rating: '120.25' }, 'Siren rated output must have at most one decimal.', 'rating');
expectFailure({ rating: '69' }, 'Siren rated output must be between 70 and 140 dB(C).', 'rating');
expectFailure({ rating: '141' }, 'Siren rated output must be between 70 and 140 dB(C).', 'rating');
expectFailure({ ambient: '' }, 'Background ambient level is required.', 'ambient');
expectFailure({ ambient: 'fifty' }, 'Background ambient level must be a number without units.', 'ambient');
expectFailure({ ambient: '29' }, 'Background ambient level must be between 30 and 90 dB(C).', 'ambient');
expectFailure({ ambient: '91' }, 'Background ambient level must be between 30 and 90 dB(C).', 'ambient');
expectFailure({ ambient: '50.55' }, 'Background ambient level must have at most one decimal.', 'ambient');
expectFailure({ margin: '-1' }, 'Required margin above ambient must be between 0 and 30 dB.', 'margin');
expectFailure({ margin: '31' }, 'Required margin above ambient must be between 0 and 30 dB.', 'margin');
expectFailure({ margin: '10.25' }, 'Required margin above ambient must have at most one decimal.', 'margin');
expectFailure({ loss: '3' }, 'Loss per distance doubling must be between 4 and 20 dB.', 'loss');
expectFailure({ loss: '21' }, 'Loss per distance doubling must be between 4 and 20 dB.', 'loss');
expectFailure({ loss: '10.55' }, 'Loss per distance doubling must have at most one decimal.', 'loss');
expectFailure({ unit: 'yards' }, 'Output unit must be ft or m.', 'unit');
expectFailure({ unit: '' }, 'Output unit must be ft or m.', 'unit');

// ---- An independent exact-rational model ---------------------------------
// Fixed-point BigInt series for exp(x * ln 2); it never uses Math.pow, so the
// page is not checked against a copy of its own floating-point arithmetic.
const SCALE = 10n ** 70n;
const LN2 = { n: 6931471805599453094172321214581765680755001343602552541206800094933936n, d: 10n ** 70n };
const PI = { n: 31415926535897932384626433832795028841971693993751058209749445923078164062862089986280348253421170679n, d: 10n ** 100n };
const R = (n, d = 1n) => ({ n, d });
const rMul = (a, b) => R(a.n * b.n, a.d * b.d);
const rDiv = (a, b) => R(a.n * b.d, a.d * b.n);
const expFixed = (x) => {
  const yNum = (x.n * SCALE) / x.d;
  let sum = SCALE;
  let term = SCALE;
  for (let i = 1n; i <= 220n; i += 1n) {
    term = (term * yNum) / (SCALE * i);
    sum += term;
    if (term === 0n) break;
  }
  return sum;
};
const roundRat = (value, places) => {
  const factor = 10n ** BigInt(places);
  const negative = value.n < 0n;
  const n = negative ? -value.n : value.n;
  const q = (2n * n * factor + value.d) / (2n * value.d);
  const result = Number(q) / 10 ** places;
  return negative ? -result : result;
};
const tenths = (text) => {
  const raw = String(text).trim();
  const negative = raw.startsWith('-');
  const body = negative ? raw.slice(1) : raw;
  const [whole, frac = ''] = body.split('.');
  const value = BigInt(whole + (frac + '0').slice(0, 1));
  return negative ? -value : value;
};
const model = (input) => {
  const d = Object.assign({ rating: '120', ambient: '50', margin: '10', loss: '10' }, input || {});
  const rT = tenths(d.rating);
  const aT = tenths(d.ambient);
  const mT = tenths(d.margin);
  const lT = tenths(d.loss);
  const sumT = aT + mT;
  const requiredT = sumT > 700n ? sumT : 700n;
  const headT = rT - requiredT;
  const covered = headT >= 0n;
  let radius = R(0n);
  if (covered) {
    radius = R(100n * expFixed(rMul(R(headT, lT), LN2)), SCALE);
  }
  const radiusM = rMul(radius, R(3048n, 10000n));
  const sqft = rMul(PI, rMul(radius, radius));
  return {
    required: Number(requiredT) / 10,
    headroom: Number(headT) / 10,
    covered,
    radiusFt: roundRat(radius, 0),
    radiusM: roundRat(radiusM, 0),
    diameterFt: roundRat(rMul(radius, R(2n)), 0),
    diameterM: roundRat(rMul(radiusM, R(2n)), 0),
    areaSqFt: roundRat(sqft, 0),
    areaSqMi: roundRat(rDiv(sqft, R(27878400n)), 2),
    areaKm2: roundRat(rDiv(rMul(sqft, R(9290304n, 100000000n)), R(1000000n)), 2),
    areaAcres: roundRat(rDiv(sqft, R(43560n)), 1),
    areaHa: roundRat(rDiv(rMul(sqft, R(9290304n, 100000000n)), R(10000n)), 1),
  };
};
// areaSqFt is pinned by the catalog cases; it is left out of the wide grid
// because a true half-square-foot tie on a 10^12 sq ft area can differ by one
// between Math.PI in doubles and the exact pi rational above.
const FIELDS = ['required', 'headroom', 'covered', 'radiusFt', 'radiusM', 'diameterFt', 'diameterM',
  'areaSqMi', 'areaKm2', 'areaAcres', 'areaHa'];
let sweeps = 0;
const compare = (input, label) => {
  const actual = run(input);
  const want = model(input);
  for (const key of FIELDS) {
    assert.equal(actual[key], want[key], `${label} at ${key}: ${actual[key]} vs ${want[key]}`);
  }
  sweeps += 1;
  return actual;
};
const ratingGrid = ['70', '85.5', '100', '110.5', '120', '130', '140'];
const ambientGrid = ['30', '45.5', '50', '60', '70', '90'];
const marginGrid = ['0', '10', '30'];
const lossGrid = ['4', '6', '7.5', '10', '14', '20'];
for (const rating of ratingGrid) {
  for (const ambient of ambientGrid) {
    for (const margin of marginGrid) {
      for (const loss of lossGrid) {
        compare({ rating, ambient, margin, loss }, `rating ${rating} ambient ${ambient} margin ${margin} loss ${loss}`);
      }
    }
  }
}
// Decimal inputs that land exactly on 0.1 dB boundaries.
for (const setup of [
  { rating: '70', ambient: '55.1', margin: '14.9', loss: '10' },
  { rating: '70.1', ambient: '55.1', margin: '15.0', loss: '10' },
  { rating: '120.5', ambient: '60.5', margin: '9.5', loss: '6.5' },
  { rating: '139.9', ambient: '89.9', margin: '29.9', loss: '19.9' },
  { rating: '90.2', ambient: '40.1', margin: '29.9', loss: '4.1' },
  { rating: '118.5', ambient: '55.1', margin: '14.9', loss: '7.5' },
]) {
  compare(setup, 'decimal ' + JSON.stringify(setup));
}
compare({ unit: 'm' }, 'metric output');
assert.equal(sweeps, 7 * 6 * 3 * 6 + 7, 'sweep count');

// ---- Published anchors ----------------------------------------------------
// FEMA CPG 1-17 reads about 3,700 ft for a 120 dB(C) siren over rooftops in
// suburban and rural areas and about 1,200 ft below rooftops in urban high-rise
// areas; the guide treats range differences under +/-15% as not significant.
const cpg = compare({}, 'CPG over-rooftops anchor');
assert.equal(cpg.radiusFt, 3200);
assert.ok(Math.abs(cpg.radiusFt - 3700) / 3700 < 0.15, 'within CPG 1-17 range tolerance');
const urban = compare({ ambient: '60', loss: '14' }, 'CPG urban anchor');
assert.equal(urban.radiusFt, 1189);
assert.ok(Math.abs(urban.radiusFt - 1200) / 1200 < 0.05, 'within one percent of the chart value');
// A 10 dB margin over a 60 dB(C) background is the 70 dB(C) floor.
const marginCase = compare({ rating: '112', ambient: '60', margin: '10' }, 'margin over ambient');
assert.equal(marginCase.required, 70);

// ---- The catalog record and its cases ------------------------------------
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Outdoor Warning Siren Coverage Calculator');
assert.equal(record.category, 'Safety & Emergency');
assert.equal(record.subcategory, 'Planning');
assert.equal(record.risk, 'moderate');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
for (const tag of ['siren', 'outdoor-warning', 'emergency-alert', 'coverage', 'dbc']) {
  assert.ok(record.tags.includes(tag), 'record tag: ' + tag);
}
assert.ok(record.aliases.includes('Siren Coverage Calculator'), 'record alias');
assert.ok(record.guidance.length < 500, 'guidance stays a banner');
assert.ok(/CPG 1-17/.test(record.method) && /70 dB\(C\)/.test(record.method), 'method states the guide and floor');
assert.ok(/27,878,400/.test(record.method) && /0\.09290304/.test(record.method), 'method states the conversions');
assert.ok(/no storage, uploads or network access/.test(record.method), 'method documents local limits');
assert.equal(record.sources.length, 3, 'three sources');
for (const source of record.sources) {
  assert.ok(source.title && /^https:\/\//.test(source.url), 'source has a title and URL');
}
assert.ok(record.sources.some((source) => /FEMA CPG 1-17/.test(source.title)), 'CPG 1-17 is cited');
assert.ok(record.sources.some((source) => /Technical Bulletin/.test(source.title)), 'the technical bulletin is cited');
assert.ok(record.sources.some((source) => /Texas Water Development Board/.test(source.title)), 'the TWDB guide is cited');
assert.ok(fs.existsSync(path.join(root, 'frontend/assets/tool-meta', slug + '.json')), 'generated tool metadata exists');

assert.equal(record.testCases.length, 26, 'catalog case count');
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(kinds('golden'), 8, 'eight golden cases');
assert.equal(kinds('boundary'), 6, 'six boundary cases');
assert.equal(kinds('validation'), 12, 'twelve validation cases');

let checked = 0;
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    const got = failure(testCase.input);
    assert.ok(got, `${testCase.name}: refused`);
    assert.equal(got.message, testCase.expectedError, testCase.name);
    if (testCase.expectedField) assert.equal(got.field, testCase.expectedField, `${testCase.name}.field`);
    checked += 1;
    continue;
  }
  const actual = run(testCase.input);
  const want = model(testCase.input);
  assert.ok(Object.keys(testCase.expected).length >= 6, `${testCase.name} pins enough fields`);
  for (const [key, value] of Object.entries(testCase.expected)) {
    assert.equal(actual[key], value, `${testCase.name}.${key}`);
    assert.equal(actual[key], want[key], `${testCase.name} matches the model at ${key}`);
    checked += 1;
  }
  sweeps += 1;
}

// ---- Uniqueness and absence ----------------------------------------------
const others = catalog.tools.filter((tool) => tool.slug !== slug);
const names = new Set([slug, record.name, ...record.aliases].map((value) => value.toLowerCase()));
for (const tool of others) {
  for (const value of [tool.slug, tool.name, ...(tool.aliases || [])]) {
    assert.ok(!names.has(String(value).toLowerCase()), 'duplicate name, slug or alias: ' + value);
  }
  assert.ok(!/siren/i.test([tool.slug, tool.name, ...(tool.aliases || [])].join(' ')),
    'siren is unique to this record: ' + tool.slug);
  assert.ok(!(tool.tags || []).some((tag) => /siren|outdoor-warning/i.test(tag)),
    'siren tags are unique: ' + tool.slug);
}
const pageDirs = fs.readdirSync(path.join(root, 'frontend/tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).map((entry) => entry.name);
assert.equal(pageDirs.filter((name) => name === slug).length, 1, 'exactly one page directory');

// ---- Page contract --------------------------------------------------------
assert.ok(/<label for="rating">/.test(html), 'the siren rating field is labelled');
assert.ok(/<label for="ambient">/.test(html), 'the ambient field is labelled');
assert.ok(/<label for="margin">/.test(html), 'the margin field is labelled');
assert.ok(/<label for="loss">/.test(html), 'the loss field is labelled');
assert.ok(/<label for="unit">/.test(html), 'the units field is labelled');
assert.ok(/aria-live="polite"/.test(html), 'the result is announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/type="submit"/.test(html) && /type="button"/.test(html), 'buttons are explicitly typed');
assert.ok(/id="rating"[^>]*inputmode="decimal"/.test(html), 'the rating field asks for a numeric keypad');
assert.ok(/id="loss"[^>]*inputmode="decimal"/.test(html), 'the loss field asks for a numeric keypad');
assert.ok(/id="rating"[^>]*value="120"/.test(html), 'the 120 dB(C) default is prefilled');
assert.ok((html.match(/id="method-note"/g) || []).length === 1, 'method note id is unique');
for (const forbidden of ['fetch(', 'XMLHttpRequest', 'localStorage', 'sessionStorage', 'indexedDB', 'https://', 'http://']) {
  assert.ok(!html.includes(forbidden), `page must not use ${forbidden}`);
}

// ---- The catalog keeps growing -------------------------------------------
assert.equal(catalog.tools.length, 3154, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2892, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Safety & Emergency').length, 63, 'Safety & Emergency count');

console.log('outdoor-warning-siren-coverage-calculator: all checks passed ('
  + record.testCases.length + ' catalog cases, ' + checked + ' expected fields, '
  + sweeps + ' model comparisons)');
