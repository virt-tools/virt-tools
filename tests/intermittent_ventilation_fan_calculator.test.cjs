/* Intermittent ventilation fan calculator: parsing and validation, the
   ASHRAE 62.2 Section 4.5.1 and 4.5.2 paths, Table 4.2 (transcribed from the
   published standard), turnover, the conservative cell and the bilinear
   interpolation, catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'intermittent-ventilation-fan-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* ivent-core:start */';
const endMarker = '/* ivent-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = IntermittentVentCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (spec) => plain(C.calculate(spec));
const failure = (spec) => {
  try { C.calculate(spec); } catch (error) { return error.message; }
  return null;
};
const fieldOf = (spec) => {
  try { C.calculate(spec); } catch (error) { return error.field; }
  return null;
};
const base = { floorArea: '2000', bedrooms: '3', cycleHours: '6', onFraction: '0.40', continuous: '' };
const spec = (over) => Object.assign({}, base, over);

// ---- Exported contract and the published constants.
assert.equal(C.AREA_COEFFICIENT, 0.03, 'Section 4.1.1 area coefficient, cfm per sq ft');
assert.equal(C.PERSON_CFM, 7.5, 'cfm per assumed occupant');
assert.equal(C.TURNOVER_FACTOR, 12.8, 'Equation 4.8a I-P turnover factor');
assert.equal(C.SHORT_CYCLE_HOURS, 3, 'Section 4.5.1 boundary');
assert.equal(C.MAX_CYCLE_HOURS, 24, 'Section 4.5.2 cycle limit');
assert.deepEqual(plain(C.LIMITS).floorArea, { min: 100, max: 20000, message: 'The conditioned floor area must be between 100 and 20,000 square feet.' });
assert.deepEqual(plain(C.LIMITS).cycleHours, { min: 0.25, max: 24, message: 'The cycle time must be between 0.25 and 24 hours.' });
assert.deepEqual(plain(C.LIMITS).onFraction, { min: 0.05, max: 1, message: 'The fractional on-time must be between 0.05 and 1.00.' });
assert.equal(C.parseNumber(' 12.5 ', 'value'), 12.5);
assert.equal(C.parseNumber('12,5', 'value'), 12.5);
assert.equal(C.parseCount('3', 'bedrooms', 'bedrooms'), 3);
assert.equal(C.round(0.05, 1), 0.1, 'rounding is half up');
assert.equal(C.show(47, 1), '47');
assert.equal(C.show(19.6, 1), '19.6');
assert.equal(C.show(281.25, 1), '281.3', 'an exact half rounds up');
assert.equal(C.commas('2000'), '2,000');

// ---- Table 4.2 as printed: fraction rows, turnover columns and the
// effectiveness in hundredths (blank cells are zero; 100+ is the last column).
const N_COLUMNS = [0, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0, 5.0, 6.0, 8.0, 12, 20, 40, 100];
const F_ROWS = [0.00, 0.05, 0.10, 0.15, 0.20, 0.25, 0.30, 0.35, 0.40, 0.45, 0.50, 0.60, 0.70, 0.80, 0.90, 1.00];
const TABLE = [
  [100, 95, 88, 78, 60, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [100, 96, 90, 81, 67, 41, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [100, 96, 91, 83, 72, 55, 21, 0, 0, 0, 0, 0, 0, 0, 0],
  [100, 96, 92, 85, 76, 63, 44, 18, 0, 0, 0, 0, 0, 0, 0],
  [100, 97, 93, 87, 79, 69, 56, 40, 3, 0, 0, 0, 0, 0, 0],
  [100, 97, 94, 89, 82, 74, 64, 53, 26, 2, 0, 0, 0, 0, 0],
  [100, 98, 95, 90, 85, 78, 71, 62, 42, 24, 0, 0, 0, 0, 0],
  [100, 98, 95, 92, 87, 82, 76, 69, 54, 39, 14, 0, 0, 0, 0],
  [100, 98, 96, 93, 89, 85, 80, 75, 63, 52, 32, 2, 0, 0, 0],
  [100, 99, 97, 94, 91, 88, 84, 79, 70, 61, 45, 21, 0, 0, 0],
  [100, 99, 97, 95, 93, 90, 87, 83, 76, 69, 57, 37, 13, 0, 0],
  [100, 99, 98, 97, 96, 94, 92, 90, 86, 81, 74, 61, 45, 27, 14],
  [100, 100, 99, 98, 98, 97, 96, 94, 92, 90, 85, 78, 68, 55, 46],
  [100, 100, 100, 99, 99, 99, 98, 98, 97, 96, 94, 90, 85, 77, 70],
  [100, 100, 100, 100, 100, 100, 100, 99, 99, 99, 98, 97, 96, 93, 88],
  [100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100]
];
assert.deepEqual(plain(C.N_COLUMNS), N_COLUMNS, 'turnover columns match Table 4.2');
assert.deepEqual(plain(C.F_ROWS), F_ROWS, 'fraction rows match Table 4.2');
assert.deepEqual(plain(C.EFFECTIVENESS), TABLE, 'effectiveness cells match Table 4.2');
assert.equal(C.EFFECTIVENESS.length, 16, 'sixteen fraction rows');
for (const row of C.EFFECTIVENESS) assert.equal(row.length, 15, 'fifteen turnover columns');

// ---- An independent model of Section 4.5 in this file.
function cellIndex(list, value) {
  let hit = list.length - 1;
  for (let i = 0; i < list.length; i += 1) {
    if (list[i] >= value - 1e-12) { hit = i; break; }
  }
  return hit;
}
function lowerIndex(list, value) {
  let hit = 0;
  for (let i = 0; i < list.length; i += 1) if (list[i] <= value + 1e-12) hit = i;
  return hit;
}
function bracket(list, x) {
  if (x <= list[0]) return { lo: 0, hi: 0, t: 0 };
  if (x >= list[list.length - 1]) return { lo: list.length - 1, hi: list.length - 1, t: 0 };
  for (let i = 0; i < list.length - 1; i += 1) {
    if (x >= list[i] && x <= list[i + 1]) return { lo: i, hi: i + 1, t: (x - list[i]) / (list[i + 1] - list[i]) };
  }
  throw new Error('bracket failed');
}
function model(spec) {
  const area = Number(spec.floorArea);
  const beds = Number(spec.bedrooms);
  const cyc = Number(spec.cycleHours);
  const f = Number(spec.onFraction);
  const cont = String(spec.continuous == null ? '' : spec.continuous).trim();
  const qfan = cont === '' ? 0.03 * area + 7.5 * (beds + 1) : Number(cont);
  if (cyc <= 3) return { mode: 'short', qfan, qon: qfan / f, eps: 1 };
  const n = 12.8 * qfan * cyc / area;
  const eps = TABLE[lowerIndex(F_ROWS, f)][cellIndex(N_COLUMNS, Math.min(n, 100))] / 100;
  const cn = Math.min(n, 100);
  const nb = bracket(N_COLUMNS, cn);
  const fb = bracket(F_ROWS, f);
  const top = TABLE[fb.lo][nb.lo] + (TABLE[fb.lo][nb.hi] - TABLE[fb.lo][nb.lo]) * nb.t;
  const bottom = TABLE[fb.hi][nb.lo] + (TABLE[fb.hi][nb.hi] - TABLE[fb.hi][nb.lo]) * nb.t;
  const epsInterpolated = (top + (bottom - top) * fb.t) / 100;
  return { mode: 'extended', qfan, n, eps, epsInterpolated, qon: qfan / (eps * f), qonInterpolated: qfan / (epsInterpolated * f) };
}

// ---- The default page state: 2,000 sq ft, three bedrooms, 6 h cycle, f 0.40.
const house = run(base);
assert.equal(house.big, '282 cfm');
assert.equal(house.sub, 'on-cycle airflow, rounded up, for a 6 h cycle at f = 0.40 (Table 4.2 effectiveness 0.80)');
assert.equal(house.mode, 'extended');
assert.equal(house.warning, null);
assert.equal(house.qfanText, '90 cfm');
assert.equal(house.turnoverText, '3.46');
assert.equal(house.epsText, '0.80');
assert.equal(house.epsInterpolatedText, '0.804');
assert.equal(house.qonText, '281.3 cfm');
assert.equal(house.qonInterpolatedText, '279.7 cfm');
assert.equal(house.onText, '2.4 h');
assert.equal(house.offText, '3.6 h');
assert.equal(house.rows.length, 8);
assert.deepEqual(house.rows.map((row) => row[0]), [
  'Continuous requirement, 0.03 x 2,000 + 7.5 x 4',
  'Turnover N, 12.8 x Qfan x Tcyc / Afloor',
  'Table 4.2 cell, N 3.5 and f 0.40',
  'Linearly interpolated effectiveness',
  'On-cycle airflow at the Table 4.2 cell',
  'On-cycle airflow, linearly interpolated',
  'On-time per cycle, f x Tcyc',
  'Off-time per cycle'
]);
assert.ok(Math.abs(house.turnover - 12.8 * 90 * 6 / 2000) < 1e-9, 'N = 12.8 Qfan Tcyc / Afloor');
assert.ok(Math.abs(house.eps - 0.80) < 1e-12, 'the next higher column 3.5 at row 0.40 is 0.80');
assert.ok(Math.abs(house.qon - 90 / (0.80 * 0.40)) < 1e-9, 'Qon = Qfan / (eps f)');
assert.equal(house.big, Math.ceil(house.qon - 1e-9) + ' cfm', 'the rate rounds up to the next cfm');
assert.ok(house.qonInterpolated < house.qon, 'the interpolated rate is below the conservative cell');

// ---- Section 4.5.1: ventilation at least once every three hours, no Table 4.2.
const shortCycle = run(spec({ cycleHours: '3', onFraction: '0.40' }));
assert.equal(shortCycle.mode, 'short');
assert.equal(shortCycle.big, '225 cfm');
assert.equal(shortCycle.sub, 'on-cycle airflow for a 3 h cycle at f = 0.40, vented at least once every 3 hours');
assert.equal(shortCycle.eps, 1);
assert.equal(shortCycle.epsText, '1.00');
assert.equal(shortCycle.turnover, null);
assert.equal(shortCycle.turnoverText, null);
assert.equal(shortCycle.epsInterpolated, null);
assert.equal(shortCycle.qonInterpolated, null);
assert.equal(shortCycle.warning, null);
assert.equal(shortCycle.rows.length, 5);
assert.deepEqual(shortCycle.rows.map((row) => row[0]), [
  'Continuous requirement, 0.03 x 2,000 + 7.5 x 4',
  'Effectiveness, Section 4.5.1 (no Table 4.2 factor)',
  'On-cycle airflow, Qfan / f',
  'On-time per cycle, f x Tcyc',
  'Off-time per cycle'
]);
assert.ok(Math.abs(shortCycle.qon - 90 / 0.40) < 1e-9, 'Section 4.5.1 uses Qfan / f');
assert.equal(shortCycle.onText, '1.2 h');
assert.equal(shortCycle.offText, '1.8 h');

const tiny = run(spec({ cycleHours: '0.25', onFraction: '0.50' }));
assert.equal(tiny.mode, 'short');
assert.equal(tiny.big, '180 cfm');
assert.equal(tiny.onText, '0.13 h', 'half-up rounding of the 0.125 h on-time');
assert.equal(tiny.offText, '0.13 h');

// ---- The 3 h boundary: 3 h uses 4.5.1, 3.01 h uses 4.5.2 with turnover 1.73.
const justOver = run(spec({ cycleHours: '3.01', onFraction: '0.5' }));
assert.equal(justOver.mode, 'extended');
assert.equal(justOver.turnoverText, '1.73');
assert.equal(justOver.epsText, '0.95', 'next higher column 2.0 at row 0.50');
assert.equal(justOver.big, '190 cfm');

// ---- Entered continuous rate, including the infiltration credit case.
const entered = run(spec({ cycleHours: '4', onFraction: '0.40', continuous: '50' }));
assert.equal(entered.qfanText, '50 cfm');
assert.equal(entered.rows[0][0], 'Continuous requirement, Qfan entered');
assert.equal(entered.turnoverText, '1.28');
assert.equal(entered.epsText, '0.96', 'next higher column 1.5 at row 0.40');
assert.equal(entered.big, '131 cfm');

// ---- The 100+ column, a zero cell and the interpolation warning.
const longCycle = run(spec({ floorArea: '100', bedrooms: '1', cycleHours: '24', onFraction: '0.90' }));
assert.equal(longCycle.turnoverText, '55.3');
assert.equal(longCycle.epsText, '0.88', 'printed 100+ column held at N = 100');
assert.equal(longCycle.rows[2][0], 'Table 4.2 cell, N 100+ and f 0.90');
assert.equal(longCycle.big, '23 cfm');

const zeroCell = failure(spec({ cycleHours: '24', onFraction: '0.40' }));
assert.equal(zeroCell, 'Table 4.2 gives zero effectiveness at N = 13.82 with f = 0.40, so no finite on-cycle airflow satisfies it. Shorten the cycle or raise the fractional on-time.');
assert.equal(fieldOf(spec({ cycleHours: '24', onFraction: '0.40' })), null, 'the refusal marks no single field');

const wide = run(spec({ cycleHours: '12', onFraction: '0.40' }));
assert.equal(wide.epsText, '0.32');
assert.equal(wide.epsInterpolatedText, '0.429');
assert.equal(wide.big, '704 cfm');
assert.equal(wide.warning, 'The Table 4.2 cell and linear interpolation differ by 25%: confirm which reading your authority accepts.');
const narrow = run(spec({ cycleHours: '8', onFraction: '0.75' }));
assert.equal(narrow.epsText, '0.92', 'the next lower row is 0.70');
assert.equal(narrow.warning, null, 'a 3 percent spread draws no warning');

// ---- Seeded trials against the independent model in this file.
const seeded = (() => {
  let state = 202612211250;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
})();
let accepted = 0;
let refused = 0;
for (let trial = 0; trial < 3000 && accepted < 300; trial += 1) {
  const area = Math.round((100 + seeded() * 19900) * 10) / 10;
  const bedrooms = 1 + Math.floor(seeded() * 12);
  const cycleHours = Math.round((0.25 + seeded() * 23.75) * 100) / 100;
  const onFraction = Math.round((0.05 + seeded() * 0.95) * 100) / 100;
  const continuous = seeded() < 0.3 ? String(Math.round((1 + seeded() * 3000) * 10) / 10) : '';
  const input = { floorArea: String(area), bedrooms: String(bedrooms), cycleHours: String(cycleHours),
    onFraction: String(onFraction), continuous };
  let result;
  try {
    result = run(input);
  } catch (error) {
    assert.match(error.message, /Table 4\.2 gives zero effectiveness/, 'only the zero-cell refusal is expected here');
    assert.ok(cycleHours > 3, 'a short cycle never refuses');
    refused += 1;
    continue;
  }
  accepted += 1;
  const want = model(input);
  assert.equal(result.mode, want.mode, 'mode');
  assert.ok(Math.abs(result.qfan - want.qfan) < 1e-9, 'Qfan');
  assert.ok(Math.abs(result.qon - want.qon) < 1e-7, 'Qon');
  assert.equal(result.big, Math.ceil(want.qon - 1e-9) + ' cfm', 'rounded-up headline');
  assert.ok(Math.abs(result.onHours - onFraction * cycleHours) < 1e-9, 'on-time');
  assert.ok(Math.abs(result.offHours - (cycleHours - onFraction * cycleHours)) < 1e-9, 'off-time');
  if (want.mode === 'short') {
    assert.equal(result.eps, 1, 'Section 4.5.1 has no table factor');
    assert.equal(result.turnover, null);
    assert.equal(result.qonInterpolated, null);
    assert.equal(result.warning, null);
    assert.equal(result.rows.length, 5);
    continue;
  }
  assert.ok(want.eps > 0, 'an accepted extended case has a positive cell');
  assert.ok(Math.abs(result.turnover - want.n) < 1e-8, 'turnover');
  assert.ok(Math.abs(result.eps - want.eps) < 1e-12, 'conservative cell');
  assert.ok(Math.abs(result.epsInterpolated - want.epsInterpolated) < 1e-12, 'bilinear interpolation');
  assert.ok(Math.abs(result.qon - want.qon) < 1e-7, 'conservative Qon');
  assert.ok(Math.abs(result.qonInterpolated - want.qonInterpolated) < 1e-7, 'interpolated Qon');
  assert.ok(result.epsInterpolated >= result.eps - 1e-12, 'interpolation never undercuts the cell');
  assert.ok(result.qonInterpolated <= result.qon + 1e-9, 'the interpolated rate is never higher');
  assert.equal(result.rows.length, 8);
  const spread = (want.qon - want.qonInterpolated) / want.qon;
  assert.equal(Boolean(result.warning), spread > 0.10, 'warning threshold');
  assert.equal(result.qonText, C.show(want.qon, 1) + ' cfm');
  assert.equal(result.qonInterpolatedText, C.show(want.qonInterpolated, 1) + ' cfm');
  assert.equal(result.epsText, want.eps.toFixed(2));
}
assert.equal(accepted, 300, '300 accepted seeded trials');
assert.ok(refused > 0, 'the sweep also met zero-cell refusals');

// ---- Validation and the field names an operator sees marked.
assert.equal(failure(base), null);
assert.equal(failure(spec({ floorArea: '' })), 'Enter a number for the conditioned floor area.');
assert.equal(failure(spec({ floorArea: 'abc' })), 'Enter a number for the conditioned floor area.');
assert.equal(fieldOf(spec({ floorArea: 'abc' })), 'floorArea');
assert.equal(failure(spec({ floorArea: '99' })), 'The conditioned floor area must be between 100 and 20,000 square feet.');
assert.equal(failure(spec({ floorArea: '20001' })), 'The conditioned floor area must be between 100 and 20,000 square feet.');
assert.equal(failure(spec({ bedrooms: '2.5' })), 'Enter a whole number of bedrooms.');
assert.equal(fieldOf(spec({ bedrooms: '2.5' })), 'bedrooms');
assert.equal(failure(spec({ bedrooms: '0' })), 'The bedroom count must be between 1 and 12.');
assert.equal(failure(spec({ bedrooms: '13' })), 'The bedroom count must be between 1 and 12.');
assert.equal(failure(spec({ cycleHours: '0.1' })), 'The cycle time must be between 0.25 and 24 hours.');
assert.equal(failure(spec({ cycleHours: '24.5' })), 'The cycle time must be between 0.25 and 24 hours.');
assert.equal(failure(spec({ cycleHours: 'abc' })), 'Enter a number for the cycle time.');
assert.equal(fieldOf(spec({ cycleHours: 'abc' })), 'cycleHours');
assert.equal(failure(spec({ onFraction: '0.04' })), 'The fractional on-time must be between 0.05 and 1.00.');
assert.equal(failure(spec({ onFraction: '1.1' })), 'The fractional on-time must be between 0.05 and 1.00.');
assert.equal(fieldOf(spec({ onFraction: '1.1' })), 'onFraction');
assert.equal(failure(spec({ continuous: '0' })), 'The continuous rate must be between 1 and 10,000 cfm.');
assert.equal(fieldOf(spec({ continuous: '0' })), 'continuous');
assert.equal(failure(spec({ continuous: 'abc' })), 'Enter a number for the continuous rate.');
assert.equal(failure(spec({ continuous: '10001' })), 'The continuous rate must be between 1 and 10,000 cfm.');
assert.equal(failure(spec({ continuous: '90' })), null, 'an entered rate replaces the computed one');

// ---- The catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(record.name, 'Intermittent Ventilation Fan Calculator');
assert.equal(record.category, 'Home Systems');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.method.length > 700, 'method paragraph describes the model');
assert.match(record.method, /12\.8 x Qfan x Tcyc \/ Afloor/);
assert.match(record.method, /Section 4\.5\.1/);
assert.match(record.method, /Table 4\.2/);
assert.equal(record.sources.length, 4);
for (const source of record.sources) {
  assert.ok(/^https:\/\//.test(source.url), 'source URL is https');
  assert.ok(source.title.length > 60, 'source title is specific');
}
assert.ok(record.sources.some((source) => /Standard 62\.2-2013/.test(source.title)), 'the standard is cited');
assert.ok(record.sources.some((source) => /Addendum v/.test(source.title)), 'the addendum is cited');
assert.ok(record.sources.some((source) => /California Energy Commission/.test(source.title)), 'the compliance form is cited');
assert.ok(record.sources.some((source) => /Uniform Mechanical Code/.test(source.title)), 'the code adoption is cited');
assert.equal(record.testCases.length, 31);
assert.equal(record.testCases.filter((test) => test.kind === 'golden').length, 12);
assert.equal(record.testCases.filter((test) => test.kind === 'boundary').length, 9);
assert.equal(record.testCases.filter((test) => test.kind === 'validation').length, 10);
assert.equal(record.testCases.filter((test) => 'expectedError' in test.expected).length, 11);
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are unique');
for (const tag of record.tags) assert.equal(tag, tag.toLowerCase(), 'tags are lowercase');
for (const tag of ['home-systems', 'hvac', 'ventilation', 'ashrae-62-2', 'intermittent']) {
  assert.ok(record.tags.includes(tag), 'tag present: ' + tag);
}

// ---- Catalog-wide uniqueness and the growth pins.
const keyOwners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!keyOwners.has(folded)) keyOwners.set(folded, new Set());
    keyOwners.get(folded).add(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases)) {
  assert.deepEqual(Array.from(keyOwners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(catalog.tools.length, 3138, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2876, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Home Systems').length, 83, 'Home Systems count');

// ---- Replay every catalog case.
const KEYS = ['big', 'sub', 'warning', 'mode', 'qfanText', 'turnoverText', 'epsText', 'epsInterpolatedText',
  'qonText', 'qonInterpolatedText', 'onText', 'offText', 'rows'];
let replayed = 0;
for (const testCase of record.testCases) {
  if ('expectedError' in testCase.expected) {
    assert.equal(failure(testCase.input), testCase.expected.expectedError, testCase.name);
    assert.equal(fieldOf(testCase.input), testCase.expected.expectedField, testCase.name + ': field');
    replayed += 1;
    continue;
  }
  const result = run(testCase.input);
  for (const [key, want] of Object.entries(testCase.expected)) {
    assert.ok(KEYS.includes(key), 'known expected key: ' + key);
    if (key === 'rows') {
      assert.equal(JSON.stringify(result.rows), JSON.stringify(want), testCase.name + ': rows');
      continue;
    }
    assert.equal(result[key], want, testCase.name + ': ' + key);
  }
  replayed += 1;
}
assert.equal(replayed, record.testCases.length);

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 4, 'the page looks up its result panels');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
assert.ok(/var ids = \["area", "bedrooms", "cycle", "fraction", "continuous"\]/.test(html), 'the control ids are listed once');
for (const key of ['area', 'bedrooms', 'cycle', 'fraction', 'continuous']) {
  assert.ok(markupIds.has('in-' + key), 'the control exists: in-' + key);
  assert.ok(new RegExp('<label for="in-' + key + '"').test(html), 'control has a visible label: in-' + key);
}
assert.ok(/<form id="ivent-form" novalidate>/.test(html), 'the controls sit in a form');
assert.ok(/<button type="submit" id="run">Calculate<\/button>/.test(html), 'a submit button runs the calculation');
assert.ok(/aria-describedby="help"/.test(html), 'the inputs explain their ranges');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/setAttribute\("aria-invalid"/.test(html), 'invalid input is marked');
assert.ok(/<p class="warn" id="warn" hidden>/.test(html), 'the warning starts hidden');
assert.ok(/\.warn\[hidden\]\{display:none\}/.test(html), 'a hidden warning is really removed');
assert.ok(/addEventListener\("submit"/.test(html), 'the form submit is handled');
assert.ok(/addEventListener\("input"/.test(html) && /addEventListener\("change"/.test(html), 'edits re-render');
assert.ok(/key\.textContent = row\[0\]/.test(html), 'labels are written as text, not markup');
assert.ok(!/innerHTML/.test(html), 'no markup is assembled from values');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/class="back"|&larr;/.test(html), 'the shell owns the back link');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('intermittent ventilation: Table 4.2 16 x 15, 300 accepted seeded trials, 31 catalog cases and the page contract pass');
