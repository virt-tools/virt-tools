/* Revised NIOSH Lifting Equation: published worked examples, an
   independently written reference over a random sweep, the catalog replay
   and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'niosh-lifting-equation-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* niosh-lifting-core:start */');
const end = html.indexOf('/* niosh-lifting-core:end */');
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + '/* niosh-lifting-core:end */'.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn NioshLiftingCore;\n})', { filename: 'niosh-lifting-core.js' })();

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.calculate(input));
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};
const close = (actual, expected, label) => {
  const tolerance = Math.abs(expected) * 1e-9 + 1e-9;
  assert.ok(Math.abs(actual - expected) <= tolerance, label + ': ' + actual + ' vs ' + expected);
};

// ---- Independent implementation. The frequency and coupling cells are
// written as a per-duration map instead of a flat row array, and the limit is
// accumulated with reduce, so the code path differs from the page's.
const REF_FM = {
  short: {
    low: { 0.2: 1.00, 0.5: 0.97, 1: 0.94, 2: 0.91, 3: 0.88, 4: 0.84, 5: 0.80, 6: 0.75, 7: 0.70, 8: 0.60, 9: 0.52, 10: 0.45, 11: 0.41, 12: 0.37, 13: 0.00, 14: 0.00, 15: 0.00 },
    high: { 0.2: 1.00, 0.5: 0.97, 1: 0.94, 2: 0.91, 3: 0.88, 4: 0.84, 5: 0.80, 6: 0.75, 7: 0.70, 8: 0.60, 9: 0.52, 10: 0.45, 11: 0.41, 12: 0.37, 13: 0.34, 14: 0.31, 15: 0.28 },
  },
  moderate: {
    low: { 0.2: 0.95, 0.5: 0.92, 1: 0.88, 2: 0.84, 3: 0.79, 4: 0.72, 5: 0.60, 6: 0.50, 7: 0.42, 8: 0.35, 9: 0.30, 10: 0.26, 11: 0.00, 12: 0.00, 13: 0.00, 14: 0.00, 15: 0.00 },
    high: { 0.2: 0.95, 0.5: 0.92, 1: 0.88, 2: 0.84, 3: 0.79, 4: 0.72, 5: 0.60, 6: 0.50, 7: 0.42, 8: 0.35, 9: 0.30, 10: 0.26, 11: 0.23, 12: 0.21, 13: 0.00, 14: 0.00, 15: 0.00 },
  },
  long: {
    low: { 0.2: 0.85, 0.5: 0.81, 1: 0.75, 2: 0.65, 3: 0.55, 4: 0.45, 5: 0.35, 6: 0.27, 7: 0.22, 8: 0.18, 9: 0.00, 10: 0.00, 11: 0.00, 12: 0.00, 13: 0.00, 14: 0.00, 15: 0.00 },
    high: { 0.2: 0.85, 0.5: 0.81, 1: 0.75, 2: 0.65, 3: 0.55, 4: 0.45, 5: 0.35, 6: 0.27, 7: 0.22, 8: 0.18, 9: 0.15, 10: 0.13, 11: 0.00, 12: 0.00, 13: 0.00, 14: 0.00, 15: 0.00 },
  },
};
const ROWS = [0.2, 0.5, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];
const reference = (input) => {
  const imperial = (input.units || 'metric') === 'imperial';
  const num = (key, fallback) => Number(String(input[key] === undefined ? fallback : input[key]).replace(',', '.'));
  const defaults = imperial
    ? { load: '35', h: '14', v: '12', d: '26', a: '0', f: '0.2' }
    : { load: '16', h: '35', v: '30', d: '65', a: '0', f: '0.2' };
  const load = num('load', defaults.load);
  const h = num('h', defaults.h);
  const v = num('v', defaults.v);
  const d = num('d', defaults.d);
  const a = num('a', defaults.a);
  const f = num('f', defaults.f);
  const duration = input.duration === undefined ? 'short' : input.duration;
  const coupling = input.coupling === undefined ? 'good' : input.coupling;
  const lc = imperial ? 51 : 23;
  const centre = imperial ? 30 : 75;
  const vCoef = imperial ? 0.0075 : 0.003;
  const multipliers = [
    (imperial ? 10 : 25) / h,
    1 - vCoef * Math.abs(v - centre),
    0.82 + (imperial ? 1.8 : 4.5) / d,
    1 - 0.0032 * a,
  ];
  const high = v >= centre;
  const row = ROWS.find((value) => f <= value);
  const fm = REF_FM[duration][high ? 'high' : 'low'][row];
  const couplingCells = { good: [1.00, 1.00], fair: [0.95, 1.00], poor: [0.90, 0.90] };
  const cm = couplingCells[coupling][high ? 1 : 0];
  const firwl = multipliers.reduce((product, value) => product * value, lc * cm);
  const rwl = firwl * fm;
  return { hm: multipliers[0], vm: multipliers[1], dm: multipliers[2], am: multipliers[3], fm, cm, firwl, rwl, row };
};
const round = (value, places) => Math.round(value * Math.pow(10, places)) / Math.pow(10, places);

// ---- Published worked examples, fixed from the source worksheets.
// Origin: 44 lb, H 23 in, V 15 in, D 48 in, no twist, 0.2 lifts/min, fair.
const origin = run({ units: 'imperial', load: '44', h: '23', v: '15', d: '48', a: '0', f: '0.2', duration: 'short', coupling: 'fair' });
assert.equal(origin.rwl, 16.03, 'published origin RWL 16.03 lb');
assert.equal(origin.li, 2.74, 'published origin LI 2.74');
assert.equal(origin.hm, 0.435, 'origin HM');
assert.equal(origin.vm, 0.888, 'origin VM');
assert.equal(origin.dm, 0.857, 'origin DM');
assert.equal(origin.cm, 0.95, 'fair coupling below 30 in is 0.95');
// Destination: V 63 in moves the coupling cell to 1.00.
const destination = run({ units: 'imperial', load: '44', h: '23', v: '63', d: '48', a: '0', f: '0.2', duration: 'short', coupling: 'fair' });
assert.equal(destination.rwl, 14.31, 'published destination RWL 14.31 lb');
assert.equal(destination.li, 3.08, 'published destination LI 3.08');
assert.equal(destination.cm, 1.0, 'fair coupling at or above 30 in is 1.00');
assert.equal(destination.band, 'high', 'a lifting index above 3 is banded high');
// Line packer: 25 lb, H 14 in, V 24 in, D 16 in, A 90, 1 lift/min, 8 h, fair.
const packer = run({ units: 'imperial', load: '25', h: '14', v: '24', d: '16', a: '90', f: '1', duration: 'long', coupling: 'fair' });
assert.equal(packer.rwl, 16.46, 'published line packer RWL 16.46 lb');
assert.equal(packer.li, 1.52, 'published line packer LI 1.52');
assert.equal(packer.fm, 0.75, 'one lift a minute for eight hours is 0.75');
// Warehouse pick: 28 lb, H 15 in, V 12 in, D 30 in, A 30, 0.5 lifts/min, 8 h, good.
const pick = run({ units: 'imperial', load: '28', h: '15', v: '12', d: '30', a: '30', f: '0.5', duration: 'long', coupling: 'good' });
assert.equal(pick.rwl, 18.95, 'published warehouse pick RWL 18.95 lb');
assert.equal(pick.li, 1.48, 'published warehouse pick LI 1.48');
// Metric worked example: 16 kg, H 35 cm, V 30 cm, D 65 cm, 0.2 lifts/min, good.
const metric = run({});
assert.equal(metric.rwl, 12.64, 'metric RWL for the worked example');
assert.equal(metric.li, 1.27, 'metric LI for the worked example');
assert.equal(metric.hm, 0.714, '35 cm reach gives HM 0.714');
assert.equal(metric.vm, 0.865, '30 cm hands give VM 0.865');
assert.equal(metric.dm, 0.889, '65 cm travel gives DM 0.889');
assert.equal(metric.texts.rwl, '12.64 kg');
assert.equal(metric.texts.li, '1.27');
assert.equal(metric.texts.margin, '-3.36 kg');
// Ideal geometry returns the load constant.
const ideal = run({ load: '23', h: '25', v: '75', d: '25', a: '0', f: '0.2', duration: 'short', coupling: 'good' });
assert.equal(ideal.rwl, 23, 'an ideal lift returns the 23 kg constant');
assert.equal(ideal.li, 1, 'a 23 kg load at the ideal lift has index 1');
assert.equal(ideal.band, 'ok', 'index 1.0 is within the recommendation');
assert.equal(ideal.firwl, 23, 'the frequency-independent limit also returns 23 kg');

// ---- The frequency and coupling cells match the printed tables.
assert.deepEqual(C.CM_TABLE, { good: [1, 1], fair: [0.95, 1], poor: [0.9, 0.9] }, 'coupling cells');
assert.deepEqual(C.FM_TABLE[0], [1, 1, 0.95, 0.95, 0.85, 0.85], 'the 0.2 row');
assert.deepEqual(C.FM_TABLE[11], [0.45, 0.45, 0.26, 0.26, 0, 0.13], 'the ten-per-minute row');
assert.deepEqual(C.FM_TABLE[14], [0, 0.34, 0, 0, 0, 0], 'thirteen a minute is zero below 30 in for an hour');
assert.equal(C.FM_TABLE.length, 17, 'seventeen tabulated frequencies');
for (const row of C.FM_TABLE) {
  for (const cell of row) assert.ok(cell >= 0 && cell <= 1, 'every factor is a fraction');
}

// ---- Rates between rows take the next higher row, which lowers the limit.
const rate = (f) => run({ load: '10', h: '40', v: '40', d: '40', a: '0', f, duration: 'short', coupling: 'good' });
assert.equal(rate('0.3').frequencyRow, 0.5, '0.3 rounds up to the 0.5 row');
assert.equal(rate('0.3').fm, 0.97, '0.3 takes the 0.5 factor');
assert.equal(rate('1.5').frequencyRow, 2, '1.5 rounds up to the two-a-minute row');
assert.equal(rate('1.5').fm, 0.91, '1.5 takes the two-a-minute factor');
assert.equal(rate('12.5').frequencyRow, 13, '12.5 rounds up to thirteen');
assert.equal(rate('12.5').fm, 0, 'twelve and a half a minute below 30 in exceeds the maximum');
assert.ok(rate('1.2').rwl <= rate('1').rwl, 'a higher rate never raises the limit');
// Zero frequency multiplier: no limit and no division.
const blocked = rate('13');
assert.equal(blocked.rwl, 0, 'no limit above the maximum frequency');
assert.equal(blocked.li, null, 'no lifting index without a limit');
assert.equal(blocked.band, 'blocked', 'the blocked band');
assert.equal(blocked.texts.li, 'not defined');
assert.ok(blocked.firwl > 0, 'the frequency-independent limit stays positive');

// ---- Invariants.
for (const result of [origin, destination, packer, pick, metric, ideal]) {
  assert.ok(Math.abs(result.firwl * result.fm - result.rwl) < 0.011, 'RWL is FIRWL times FM');
  assert.ok(Math.abs(result.li - result.load / result.rwl) < 0.02, 'the index is load over limit');
  assert.ok(result.hm > 0 && result.hm <= 1, 'HM stays inside (0, 1]');
  assert.ok(result.vm > 0.4 && result.vm <= 1, 'VM stays inside its published range');
  assert.ok(result.dm >= 0.82 && result.dm <= 1, 'DM stays inside its published range');
  assert.ok(result.am > 0 && result.am <= 1, 'AM stays inside its published range');
}
// The limit ignores the load, and the index is linear in it.
const light = run({ load: '8' });
const heavy = run({ load: '32' });
assert.equal(light.rwl, heavy.rwl, 'the limit does not depend on the load');
assert.ok(Math.abs(heavy.li - light.li * 4) < 0.011, 'four times the load is four times the index');
// A longer reach, more twist and a poorer grip each lower the limit.
assert.ok(run({ h: '63' }).rwl < run({ h: '25' }).rwl, 'a longer reach lowers the limit');
assert.ok(run({ a: '135' }).rwl < run({ a: '0' }).rwl, 'more twist lowers the limit');
assert.ok(run({ coupling: 'poor' }).rwl < run({ coupling: 'good' }).rwl, 'a poorer grip lowers the limit');
assert.ok(run({ d: '175' }).rwl < run({ d: '25' }).rwl, 'a longer travel lowers the limit');
// A hand height at or above 75 cm lifts the fair-grip factor to 1.00.
assert.equal(run({ coupling: 'fair', v: '70' }).cm, 0.95, 'fair grip below 75 cm');
assert.equal(run({ coupling: 'fair', v: '80' }).cm, 1.0, 'fair grip at 80 cm');
assert.equal(run({ coupling: 'fair', v: '75' }).cm, 1.0, 'fair grip exactly at 75 cm');

// ---- Random sweep against the independent reference.
let seed = 20261209;
const next = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const decimal = (value) => value.toFixed(6).replace(/0+$/, '').replace(/\.$/, '');
const durations = ['short', 'moderate', 'long'];
const couplings = ['good', 'fair', 'poor'];
let swept = 0;
for (let i = 0; i < 600; i += 1) {
  const imperial = i % 3 === 0;
  const input = imperial
    ? {
      units: 'imperial',
      load: decimal(0.1 + next() * 329.9),
      h: decimal(10 + next() * 15),
      v: decimal(next() * 70),
      d: decimal(10 + next() * 60),
      a: decimal(next() * 135),
      f: decimal(0.2 + next() * 14.8),
      duration: durations[Math.floor(next() * 3)],
      coupling: couplings[Math.floor(next() * 3)],
    }
    : {
      units: 'metric',
      load: decimal(0.1 + next() * 149.9),
      h: decimal(25 + next() * 38),
      v: decimal(next() * 175),
      d: decimal(25 + next() * 150),
      a: decimal(next() * 135),
      f: decimal(0.2 + next() * 14.8),
      duration: durations[Math.floor(next() * 3)],
      coupling: couplings[Math.floor(next() * 3)],
    };
  const expected = reference(input);
  const actual = run(input);
  const tag = ' ' + JSON.stringify(input);
  assert.equal(actual.hm, round(expected.hm, 3), 'HM' + tag);
  assert.equal(actual.vm, round(expected.vm, 3), 'VM' + tag);
  assert.equal(actual.dm, round(expected.dm, 3), 'DM' + tag);
  assert.equal(actual.am, round(expected.am, 3), 'AM' + tag);
  assert.equal(actual.fm, expected.fm, 'FM' + tag);
  assert.equal(actual.cm, expected.cm, 'CM' + tag);
  assert.equal(actual.firwl, round(expected.firwl, 2), 'FIRWL' + tag);
  assert.equal(actual.rwl, round(expected.rwl, 2), 'RWL' + tag);
  if (expected.rwl > 0) {
    assert.ok(Math.abs(actual.li - Number(input.load.replace(',', '.')) / expected.rwl) < 0.0051, 'LI' + tag);
    assert.ok(actual.li > 0, 'a positive index' + tag);
    assert.equal(actual.band, actual.li <= 1 ? 'ok' : actual.li <= 3 ? 'watch' : 'high', 'band' + tag);
  } else {
    assert.equal(actual.li, null, 'no index without a limit' + tag);
    assert.equal(actual.band, 'blocked', 'blocked band' + tag);
  }
  swept += 1;
}
assert.equal(swept, 600);

// ---- Refusals, exactly as the page words them.
assert.equal(failure({ load: '' }), 'Enter the load weight in kg.');
assert.equal(failure({ load: '0' }), 'Load weight must be a number from 0.1 to 150 kg.');
assert.equal(failure({ load: '150.1' }), 'Load weight must be a number from 0.1 to 150 kg.');
assert.equal(failure({ load: 'heavy' }), 'Load weight must be a number from 0.1 to 150 kg.');
assert.equal(failure({ load: '1e2' }), 'Load weight must be a number from 0.1 to 150 kg.');
assert.equal(failure({ h: '' }), 'Enter the horizontal distance in cm.');
assert.equal(failure({ h: '24.9' }), 'Horizontal distance must be a number from 25 to 63 cm.');
assert.equal(failure({ h: '63.1' }), 'Horizontal distance must be a number from 25 to 63 cm.');
assert.equal(failure({ v: '' }), 'Enter the vertical height of the hands at the origin in cm.');
assert.equal(failure({ v: '175.1' }), 'Vertical height must be a number from 0 to 175 cm.');
assert.equal(failure({ v: '-5' }), 'Vertical height must be a number from 0 to 175 cm.');
assert.equal(failure({ d: '24.9' }), 'Travel distance must be a number from 25 to 175 cm.');
assert.equal(failure({ d: '175.1' }), 'Travel distance must be a number from 25 to 175 cm.');
assert.equal(failure({ a: '135.1' }), 'Asymmetry angle must be a number from 0 to 135 degrees.');
assert.equal(failure({ a: '-1' }), 'Asymmetry angle must be a number from 0 to 135 degrees.');
assert.equal(failure({ f: '0.1' }), 'Lifting frequency must be a number from 0.2 to 15 lifts per minute.');
assert.equal(failure({ f: '15.1' }), 'Lifting frequency must be a number from 0.2 to 15 lifts per minute.');
assert.equal(failure({ f: '' }), 'Enter the lifting frequency in lifts per minute.');
assert.equal(failure({ duration: 'shift' }), 'Choose a lifting duration of up to 1 hour, more than 1 up to 2 hours, or more than 2 up to 8 hours.');
assert.equal(failure({ coupling: 'excellent' }), 'Choose a coupling of good, fair or poor.');
assert.equal(failure({ units: 'yards' }), 'Choose metric or imperial units.');
assert.equal(failure({ units: 'imperial', load: '331' }), 'Load weight must be a number from 0.1 to 330 lb.');
assert.equal(failure({ units: 'imperial', h: '9.9' }), 'Horizontal distance must be a number from 10 to 25 in.');
assert.equal(failure({ units: 'imperial', v: '70.1' }), 'Vertical height must be a number from 0 to 70 in.');
assert.equal(failure({ units: 'imperial', d: '70.1' }), 'Travel distance must be a number from 10 to 70 in.');
assert.ok(failure({ load: '150', h: '63', v: '175', d: '175', a: '135', f: '15', duration: 'long', coupling: 'poor' }) === null,
  'every metric ceiling is accepted together');
assert.ok(failure({ units: 'imperial', load: '330', h: '25', v: '70', d: '70', a: '135', f: '15', duration: 'long', coupling: 'poor' }) === null,
  'every imperial ceiling is accepted together');
// Decimal commas are read as decimal points.
assert.equal(run({ h: '35,5' }).hm, run({ h: '35.5' }).hm, 'a decimal comma is accepted');

// ---- Catalog record and its cases agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'NIOSH Lifting Equation Calculator');
assert.equal(record.category, 'Health');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.equal(record.sources.length, 2, 'two sources are cited');
for (const source of record.sources) assert.ok(/^https:\/\//.test(source.url), 'sources are https');
assert.ok(/RWL = LC x HM x VM x DM x AM x FM x CM/.test(record.method), 'method states the equation');
assert.ok(/23 kg/.test(record.method) && /51 lb/.test(record.method), 'method states both load constants');
assert.ok(/next higher row/.test(record.method), 'method states the frequency row rule');
assert.ok(/not a determination/.test(record.method), 'method states the limits');
assert.ok(/browser/.test(record.method), 'method documents local execution');

const kinds = (kind) => record.testCases.filter((one) => one.kind === kind).length;
assert.equal(record.testCases.length, 42, 'catalog case count');
assert.equal(kinds('golden'), 10, 'ten golden cases');
assert.equal(kinds('boundary'), 10, 'ten boundary cases');
assert.equal(kinds('validation'), 22, 'twenty-two validation cases');

const fields = ['rwl', 'li', 'hm', 'vm', 'dm', 'am', 'fm', 'cm', 'band', 'firwl'];
let checked = 0;
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    checked += 1;
    continue;
  }
  const actual = run(testCase.input);
  for (const field of fields) {
    assert.deepEqual(actual[field], testCase.expected[field], testCase.name + ' ' + field);
    checked += 1;
  }
}

// ---- Slug, name and aliases are unique across every record.
const owners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!owners.has(folded)) owners.set(folded, new Set());
    owners.get(folded).add(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases)) {
  assert.deepEqual(Array.from(owners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
for (const tag of ['health', 'ergonomics', 'lifting', 'niosh']) {
  assert.ok(record.tags.includes(tag), 'tag present: ' + tag);
}
assert.equal(catalog.tools.length, 2884, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2623, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Health').length, 59, 'Health count');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 15, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
for (const id of ['in-units', 'in-load', 'in-h', 'in-v', 'in-d', 'in-a', 'in-f', 'in-duration', 'in-coupling']) {
  assert.ok(new RegExp('<label for="' + id + '">').test(html), 'labelled control: ' + id);
}
assert.ok(/<form id="niosh-form"/.test(html), 'one form');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.equal((html.match(/<form/g) || []).length, 1, 'one form');
assert.equal((html.match(/<h1>/g) || []).length, 1, 'one heading');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('niosh lifting equation: ' + swept + ' swept cases, ' + checked + ' catalog assertions');
