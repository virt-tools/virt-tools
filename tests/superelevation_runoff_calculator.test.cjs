/* Superelevation runoff calculator: the AASHTO runoff and runout model, the
   published Iowa table rows, the gradient table, the catalog record's cases and
   the page's offline contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'superelevation-runoff-calculator';
const file = path.join(root, 'frontend/tools', slug, 'index.html');
const html = fs.readFileSync(file, 'utf8');
const startMarker = '/* se-runoff-core:start */';
const endMarker = '/* se-runoff-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'runoff core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { Math, Number, String, Object, JSON, RegExp, Error, isFinite, module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = SuperelevationRunoffCore;', sandbox);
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
const C = T.CONSTANTS;
assert.equal(C.SUPER_MIN, 1.5, 'minimum design superelevation rate');
assert.equal(C.SUPER_MAX, 12, 'maximum design superelevation rate');
assert.equal(C.CROWN_MIN, 1, 'minimum normal cross slope');
assert.equal(C.CROWN_MAX, 3, 'maximum normal cross slope');
assert.equal(C.AVAIL_MIN, 1, 'minimum available length');
assert.equal(C.AVAIL_MAX, 100000, 'maximum available length');
assert.equal(JSON.stringify(T.UNITS), JSON.stringify(['ft', 'm']));
assert.equal(JSON.stringify(T.LANES), JSON.stringify([1, 1.5, 2, 2.5, 3, 3.5]));
assert.equal(JSON.stringify(T.DEFAULTS), JSON.stringify({ unit: 'ft', speed: '50', ed: '4.0', enc: '2.0', lanes: '1', width: '12', available: '' }));
assert.equal(C.UNITS.ft.length, 'ft');
assert.equal(C.UNITS.ft.speed, 'mph');
assert.equal(C.UNITS.ft.speedMin, 20);
assert.equal(C.UNITS.ft.speedMax, 80);
assert.equal(C.UNITS.ft.widthMin, 8);
assert.equal(C.UNITS.ft.widthMax, 24);
assert.equal(C.UNITS.ft.widthDefault, '12');
assert.equal(C.UNITS.m.length, 'm');
assert.equal(C.UNITS.m.speed, 'km/h');
assert.equal(C.UNITS.m.speedMin, 30);
assert.equal(C.UNITS.m.speedMax, 130);
assert.equal(C.UNITS.m.widthMin, 2.4);
assert.equal(C.UNITS.m.widthMax, 7.2);
assert.equal(C.UNITS.m.widthDefault, '3.6');

// ---- The 2018 maximum relative gradient table ------------------------------
// AASHTO Green Book 7th edition (2018) values as reproduced in the Iowa DOT
// Design Manual Table 2B.2: the printed percent is the published equivalent
// relative slope (1:125, 1:137.5, 1:150, 1:162.5, 1:175, 1:187.5, 1:200)
// rounded to two decimals, and 0.50 percent holds from 50 mph / 80 km/h up.
const SLOPES = { 0.8: 125, 0.73: 137.5, 0.67: 150, 0.62: 162.5, 0.57: 175, 0.53: 187.5, 0.5: 200 };
const TABLE = {
  ft: [[20, 0.80], [25, 0.73], [30, 0.67], [35, 0.62], [40, 0.57], [45, 0.53], [50, 0.50],
    [55, 0.50], [60, 0.50], [65, 0.50], [70, 0.50], [75, 0.50], [80, 0.50]],
  m: [[30, 0.80], [40, 0.73], [50, 0.67], [60, 0.62], [70, 0.57], [80, 0.50],
    [90, 0.50], [100, 0.50], [110, 0.50], [120, 0.50], [130, 0.50]]
};
for (const unit of ['ft', 'm']) {
  assert.equal(T.GRADIENTS[unit].length, TABLE[unit].length, unit + ' gradient rows');
  TABLE[unit].forEach(([speed, delta], index) => {
    const entry = T.GRADIENTS[unit][index];
    assert.equal(entry.speed, speed, unit + ' speed row ' + index);
    assert.equal(entry.delta, delta, unit + ' gradient at ' + speed);
    const printed = Math.round((100 / SLOPES[delta]) * 100) / 100;
    assert.equal(printed, delta, 'printed percent is the published slope rounded: ' + delta);
  });
}

// ---- The default and the published anchors --------------------------------
const base = run({});
assert.equal(base.unit, 'ft');
assert.equal(base.speed, 50);
assert.equal(base.delta, 0.5);
assert.equal(base.ratio, 200);
assert.equal(base.ed, 4);
assert.equal(base.enc, 2);
assert.equal(base.lanes, 1);
assert.equal(base.lanesFactor, 1);
assert.equal(base.width, 12);
assert.equal(base.runoff, 96, '4.0 % on 12 ft lanes at 1:200 is 96 ft');
assert.equal(base.runout, 48, '2.0 % crown is half the runoff');
assert.equal(base.total, 144);
assert.equal(base.hasAvailable, false);
assert.equal(base.available, null);
assert.equal(base.meets, true);
assert.equal(base.margin, null);
assert.equal(base.actualGradient, null);
assert.equal(base.actualRatio, null);

// Iowa DOT Design Manual Table 2B.5: 50 mph, 12 ft lanes, 2.0 % normal crown,
// 1 lane rotated about the centreline; L rounds to the printed whole feet and
// the runout is 48 ft on every row.
const IOWA = {
  2.2: 53, 2.4: 58, 2.6: 62, 2.8: 67, 3.0: 72, 3.2: 77, 3.4: 82, 3.6: 86, 3.8: 91,
  4.0: 96, 4.2: 101, 4.4: 106, 4.6: 110, 4.8: 115, 5.0: 120, 5.2: 125, 5.4: 130,
  5.6: 134, 5.8: 139, 6.0: 144
};
for (const [rate, printed] of Object.entries(IOWA)) {
  const row = run({ speed: '50', ed: rate, enc: '2.0', lanes: '1', width: '12' });
  assert.equal(Math.round(row.runoff + 1e-9), printed, 'Iowa runoff at e = ' + rate + ' %');
  assert.equal(Math.round(row.runout + 1e-9), 48, 'Iowa runout at e = ' + rate + ' %');
}
// The same table at 55 and 60 mph repeats the 50 mph runoff: the gradient is
// flat at 0.50 % from 50 mph up.
for (const speed of ['55', '60', '65', '70', '75', '80']) {
  const row = run({ speed, ed: '6.0', enc: '2.0', lanes: '1', width: '12' });
  assert.equal(row.runoff, 144, 'flat gradient runoff at ' + speed + ' mph');
}
// NHDOT Chapter 4 worked example: 50 mph, e = 3.4 %, 11 ft lanes gives 75 ft
// through the same maximum turnover rate (0.034 x 11 x 200 = 74.8 ft).
const nhdot = run({ speed: '50', ed: '3.4', enc: '2.0', lanes: '1', width: '11' });
assert.equal(nhdot.runoff, 74.8);
assert.equal(Math.round(nhdot.runoff), 75, 'NHDOT example rounds to 75 ft');
assert.equal(nhdot.runout, 44);
assert.equal(nhdot.total, 118.8);
// Two lanes rotated at 4.0 % over 12 ft lanes is 144 ft: the 2-lane column of
// the AASHTO Table 3-16 values (1:200 basis).
const twoLane = run({ speed: '50', ed: '4.0', enc: '2.0', lanes: '2', width: '12' });
assert.equal(twoLane.lanesFactor, 0.75);
assert.equal(twoLane.runoff, 144);
assert.equal(twoLane.runout, 72);
assert.equal(twoLane.total, 216);

// ---- Boundary behaviour ----------------------------------------------------
const lowest = run({ speed: '20', ed: '1.5', enc: '1.0', lanes: '1', width: '8' });
assert.equal(lowest.delta, 0.8);
assert.equal(lowest.runoff, 15);
assert.equal(lowest.runout, 10);
assert.equal(lowest.total, 25);
const highest = run({ speed: '80', ed: '12.0', enc: '3.0', lanes: '3.5', width: '24' });
assert.equal(highest.lanesFactor, 0.64);
assert.equal(highest.runoff, 1296);
assert.equal(highest.runout, 324);
assert.equal(highest.total, 1620);
const metricDefault = run({ unit: 'm' });
assert.equal(metricDefault.speed, 50, 'the 50 default speed exists in the metric table');
assert.equal(metricDefault.width, 3.6, 'the metric default lane width is 3.6 m');
assert.equal(metricDefault.runoff, 21.5);
const metricLow = run({ unit: 'm', speed: '30', ed: '1.5', enc: '1.0', lanes: '1', width: '2.4' });
assert.equal(metricLow.delta, 0.8);
assert.equal(metricLow.runoff, 4.5);
assert.equal(metricLow.runout, 3);
assert.equal(metricLow.total, 7.5);
const metricHigh = run({ unit: 'm', speed: '130', ed: '12.0', enc: '3.0', lanes: '3.5', width: '7.2' });
assert.equal(metricHigh.delta, 0.5);
assert.equal(metricHigh.runoff, 388.8);
assert.equal(metricHigh.runout, 97.2);
assert.equal(metricHigh.total, 486);
// A crown steeper than the superelevation gives a runout longer than the runoff.
const crownHeavy = run({ speed: '50', ed: '1.5', enc: '3.0', lanes: '1', width: '12' });
assert.equal(crownHeavy.runoff, 36);
assert.equal(crownHeavy.runout, 72);
assert.equal(crownHeavy.total, 108);

// Available-length boundaries: exactly equal meets with a zero margin.
const exact = run({ available: '96' });
assert.equal(exact.hasAvailable, true);
assert.equal(exact.meets, true);
assert.equal(exact.margin, 0);
assert.equal(exact.actualGradient, 0.5);
assert.equal(exact.actualRatio, 200);
const above = run({ available: '96.1' });
assert.equal(above.meets, true);
assert.equal(above.margin, 0.1);
const below = run({ available: '95.9' });
assert.equal(below.meets, false);
assert.equal(below.margin, -0.1);
const shortest = run({ available: '1' });
assert.equal(shortest.meets, false);
assert.equal(shortest.margin, -95);
assert.equal(shortest.actualGradient, 48);
assert.equal(shortest.actualRatio, 2.1);
const longest = run({ available: '100000' });
assert.equal(longest.meets, true);
assert.equal(longest.margin, 99904);
assert.equal(longest.actualRatio, 208333.3);

// ---- Refusals name the field and the limit --------------------------------
const expectFailure = (input, message, field) => {
  const got = failure(input);
  assert.ok(got, 'expected a refusal for ' + JSON.stringify(input));
  assert.equal(got.message, message);
  assert.equal(got.field, field);
};
expectFailure({ ed: '' }, 'Design superelevation rate is required.', 'ed');
expectFailure({ ed: '   ' }, 'Design superelevation rate is required.', 'ed');
expectFailure({ enc: '' }, 'Normal cross slope is required.', 'enc');
expectFailure({ lanes: '' }, 'Lanes rotated must be 1, 1.5, 2, 2.5, 3 or 3.5.', 'lanes');
expectFailure({ width: '' }, 'Lane width is required.', 'width');
expectFailure({ ed: '4%' }, 'Design superelevation rate must be a number without units.', 'ed');
expectFailure({ enc: 'crown' }, 'Normal cross slope must be a number without units.', 'enc');
expectFailure({ width: 'twelve' }, 'Lane width must be a number without units.', 'width');
expectFailure({ ed: '4.25' }, 'Design superelevation rate must have at most one decimal.', 'ed');
expectFailure({ enc: '2.05' }, 'Normal cross slope must have at most one decimal.', 'enc');
expectFailure({ width: '12.005' }, 'Lane width must have at most two decimals.', 'width');
expectFailure({ available: '50.005' }, 'Available length must have at most two decimals.', 'available');
expectFailure({ ed: '1.4' }, 'Design superelevation rate must be between 1.5 and 12 percent.', 'ed');
expectFailure({ ed: '12.1' }, 'Design superelevation rate must be between 1.5 and 12 percent.', 'ed');
expectFailure({ enc: '0.9' }, 'Normal cross slope must be between 1 and 3 percent.', 'enc');
expectFailure({ enc: '3.1' }, 'Normal cross slope must be between 1 and 3 percent.', 'enc');
expectFailure({ width: '7.9' }, 'Lane width must be between 8 and 24 ft.', 'width');
expectFailure({ width: '24.01' }, 'Lane width must be between 8 and 24 ft.', 'width');
expectFailure({ unit: 'm', width: '2.3' }, 'Lane width must be between 2.4 and 7.2 m.', 'width');
expectFailure({ unit: 'm', width: '7.25' }, 'Lane width must be between 2.4 and 7.2 m.', 'width');
expectFailure({ speed: '52' }, 'Design speed must be 20 to 80 mph in 5 mph steps.', 'speed');
expectFailure({ speed: '15' }, 'Design speed must be 20 to 80 mph in 5 mph steps.', 'speed');
expectFailure({ speed: '' }, 'Design speed must be 20 to 80 mph in 5 mph steps.', 'speed');
expectFailure({ unit: 'm', speed: '55' }, 'Design speed must be 30 to 130 km/h in 10 km/h steps.', 'speed');
expectFailure({ lanes: '2.2' }, 'Lanes rotated must be 1, 1.5, 2, 2.5, 3 or 3.5.', 'lanes');
expectFailure({ lanes: '4' }, 'Lanes rotated must be 1, 1.5, 2, 2.5, 3 or 3.5.', 'lanes');
expectFailure({ available: '0' }, 'Available length must be between 1 and 100,000 ft.', 'available');
expectFailure({ available: '100001' }, 'Available length must be between 1 and 100,000 ft.', 'available');
expectFailure({ unit: 'm', available: '0.5' }, 'Available length must be between 1 and 100,000 m.', 'available');
expectFailure({ unit: 'yards' }, 'Unit must be ft or m.', 'unit');
expectFailure({ unit: '' }, 'Unit must be ft or m.', 'unit');

// ---- An independent invariant sweep ---------------------------------------
// The page evaluates Lr = w e_d (n1 + 1) / (2 delta). The sweep recomputes the
// closed form in floating point from the published table and checks the rounded
// output, the defining identities (ratio x delta = 100, factor x n1 = (n1+1)/2,
// runout / runoff = e_nc / e_d) and the available-length check over a grid.
const rnd = (value, places) => {
  const scale = 10 ** places;
  return Math.round((value + (value >= 0 ? 1 : -1) * 1e-12 * Math.abs(value)) * scale) / scale;
};
const tableDelta = (unit, speed) => {
  const entry = TABLE[unit].find((row) => row[0] === speed);
  assert.ok(entry, 'published speed ' + speed + ' ' + unit);
  return entry[1];
};
let sweeps = 0;
let lastRunoff = Infinity;
for (const unit of ['ft', 'm']) {
  const width = unit === 'm' ? 3.6 : 12;
  const available = unit === 'm' ? '18' : '60';
  for (const [speed] of TABLE[unit]) {
    const delta = tableDelta(unit, speed);
    for (const ed of ['1.5', '2.2', '4.0', '12.0']) {
      for (const enc of ['1.0', '2.0']) {
        for (const lanes of ['1', '1.5', '2', '3.5']) {
          for (const avail of ['', available]) {
            const input = { unit, speed: String(speed), ed, enc, lanes, width: String(width), available: avail };
            const actual = run(input);
            const w = Number(width);
            const n1 = Number(lanes);
            const e = Number(ed);
            const nc = Number(enc);
            const exactRunoff = w * e * (n1 + 1) / (2 * delta);
            const exactRunout = w * nc * (n1 + 1) / (2 * delta);
            const label = `sweep ${unit} ${speed} e ${ed} nc ${enc} n ${lanes} avail ${avail || 'none'}`;
            assert.equal(actual.delta, delta, label + ' delta');
            assert.equal(actual.speed, speed, label + ' speed');
            near(actual.ratio * delta, 100, 0.05 * delta, label + ' ratio times delta');
            near(actual.lanesFactor * n1, (n1 + 1) / 2, 0.0051 * n1, label + ' factor times lanes');
            near(actual.runoff, exactRunoff, 0.0500001, label + ' runoff');
            near(actual.runout, exactRunout, 0.0500001, label + ' runout');
            near(actual.total, exactRunoff + exactRunout, 0.0500001, label + ' total');
            near(actual.total, actual.runoff + actual.runout, 0.100001, label + ' total is the sum');
            near(actual.runout * e, actual.runoff * nc, 0.05 * (e + nc) + 1e-9, label + ' runout share');
            if (avail === '') {
              assert.equal(actual.hasAvailable, false, label + ' no available length');
              assert.equal(actual.meets, true, label + ' size-only meets');
              assert.equal(actual.margin, null, label + ' size-only margin');
            } else {
              const L = Number(avail);
              const exactGradient = w * e * (n1 + 1) / (2 * L);
              assert.equal(actual.hasAvailable, true, label + ' available length');
              near(actual.available, L, 1e-9, label + ' available echo');
              near(actual.margin, L - exactRunoff, 0.0500001, label + ' margin');
              near(actual.actualGradient, exactGradient, 0.005001, label + ' implied gradient');
              near(actual.actualRatio * actual.actualGradient, 100, 0.02 * 100, label + ' implied ratio');
              if (Math.abs(L - exactRunoff) > 1e-6) {
                assert.equal(actual.meets, L > exactRunoff, label + ' meets verdict');
              }
            }
            sweeps += 1;
          }
        }
      }
    }
  }
}
assert.equal(sweeps, (13 + 11) * 4 * 2 * 4 * 2, 'sweep count');

// Monotone response: the runoff grows as the tabulated gradient falls with
// speed up to 50 mph (80 km/h) and is then identical for every faster speed.
const flatFrom = { ft: 50, m: 80 };
for (const unit of ['ft', 'm']) {
  const width = unit === 'm' ? '3.6' : '12';
  let previous = -Infinity;
  let atFlat = null;
  for (const [speed] of TABLE[unit]) {
    const value = run({ unit, speed: String(speed), ed: '4.0', width }).runoff;
    assert.ok(value >= previous, 'runoff does not fall with speed: ' + unit + ' ' + speed);
    if (speed === flatFrom[unit]) atFlat = value;
    if (speed > flatFrom[unit]) assert.equal(value, atFlat, 'flat gradient runoff at ' + speed + ' ' + unit);
    previous = value;
  }
  assert.ok(atFlat > 0, 'flat gradient reached: ' + unit);
}
const r22 = run({ ed: '2.2' }).runoff;
const r40 = run({ ed: '4.0' }).runoff;
const r60 = run({ ed: '6.0' }).runoff;
assert.ok(r22 < r40 && r40 < r60, 'runoff grows with superelevation');
assert.ok(run({ lanes: '1' }).runoff < run({ lanes: '2' }).runoff, 'runoff grows with lanes rotated');
assert.ok(run({ width: '11' }).runoff < run({ width: '12' }).runoff, 'runoff grows with lane width');
assert.ok(run({ speed: '45' }).runoff < run({ speed: '50' }).runoff, 'the 0.53 % gradient at 45 mph needs less runoff than 0.50 % at 50 mph');

// ---- The catalog record and its cases -------------------------------------
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Superelevation Runoff Calculator');
assert.equal(record.category, 'Civil & Geotechnical Engineering');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'moderate');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
for (const tag of ['superelevation', 'superelevation-runoff', 'tangent-runout', 'horizontal-curve', 'road-geometry', 'relative-gradient', 'transition-length', 'cross-slope']) {
  assert.ok(record.tags.includes(tag), 'record tag: ' + tag);
}
assert.ok(record.aliases.includes('Superelevation Calculator'), 'record alias');
assert.ok(record.aliases.includes('Superelevation Transition Calculator'), 'record alias');
assert.ok(record.guidance.length < 500, 'guidance stays a banner');
assert.ok(/Equation 3-23/.test(record.method) && /Equation 3-24/.test(record.method), 'method names both equations');
assert.ok(/1:125/.test(record.method) && /1:200/.test(record.method), 'method states the gradient anchors');
assert.ok(/0\.80%/.test(record.method) && /0\.50%/.test(record.method), 'method states the table values');
assert.ok(/No storage, uploads or network access/.test(record.method), 'method documents local limits');
assert.equal(record.sources.length, 3, 'three sources');
for (const source of record.sources) {
  assert.ok(source.title && /^https:\/\//.test(source.url), 'source has a title and URL');
}
assert.ok(record.sources.some((source) => /Iowa DOT/.test(source.title) && /2B/.test(source.title)), 'Iowa DOT 2B cited');
assert.ok(record.sources.some((source) => /Errata/.test(source.title)), 'AASHTO errata cited');
assert.ok(record.sources.some((source) => /Ohio DOT/.test(source.title) && /202-4/.test(source.title)), 'Ohio DOT figure cited');
assert.ok(fs.existsSync(path.join(root, 'frontend/assets/tool-meta', slug + '.json')), 'generated tool metadata exists');

assert.equal(record.testCases.length, 57, 'catalog case count');
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(kinds('golden'), 25, 'twenty-five golden cases');
assert.equal(kinds('boundary'), 10, 'ten boundary cases');
assert.equal(kinds('validation'), 22, 'twenty-two validation cases');

let checked = 0;
const fieldsChecked = ['delta', 'ratio', 'runoff', 'runout', 'total'];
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
  assert.ok(fieldsChecked.every((key) => key in testCase.expected), `${testCase.name} pins the core fields`);
  assert.ok(Object.keys(testCase.expected).length >= 10, `${testCase.name} pins enough fields`);
  for (const [key, value] of Object.entries(testCase.expected)) {
    assert.equal(actual[key], value, `${testCase.name}.${key}`);
    checked += 1;
  }
}
assert.equal(checked > 300, true, 'cases pin many fields');

// ---- Uniqueness and absence ----------------------------------------------
const others = catalog.tools.filter((tool) => tool.slug !== slug);
const names = new Set([slug, record.name, ...record.aliases].map((value) => value.toLowerCase()));
for (const tool of others) {
  for (const value of [tool.slug, tool.name, ...(tool.aliases || [])]) {
    assert.ok(!names.has(String(value).toLowerCase()), 'duplicate name, slug or alias: ' + value);
  }
  const words = [tool.slug, tool.name, ...(tool.aliases || [])].join(' ');
  assert.ok(!/superelev|runout|cross.?slope|relative gradient|transition length|banking/i.test(words),
    'superelevation names are unique to this record: ' + tool.slug);
  for (const tag of tool.tags || []) {
    assert.ok(!/superelev|tangent-runout|relative-gradient|transition-length|cross-slope/i.test(tag),
      'superelevation tag is unique: ' + tool.slug + ' ' + tag);
  }
}
const pageDirs = fs.readdirSync(path.join(root, 'frontend/tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).map((entry) => entry.name);
assert.equal(pageDirs.filter((name) => name === slug).length, 1, 'exactly one page directory');
const workbenches = fs.readFileSync(path.join(root, 'data/formula-workbenches.json'), 'utf8');
assert.ok(!/superelev|tangent runout|relative gradient/i.test(workbenches), 'no formula workbench takes this capability');
const redirects = fs.readFileSync(path.join(root, 'data/generated-conversion-tools.json'), 'utf8');
assert.ok(!/superelev/i.test(redirects), 'no conversion redirect takes this capability');

// ---- Page contract --------------------------------------------------------
assert.ok(/<label for="unit">/.test(html), 'the units field is labelled');
assert.ok(/<label for="speed">/.test(html), 'the design speed field is labelled');
assert.ok(/<label for="ed">/.test(html), 'the superelevation field is labelled');
assert.ok(/<label for="enc">/.test(html), 'the normal cross slope field is labelled');
assert.ok(/<label for="lanes">/.test(html), 'the lanes rotated field is labelled');
assert.ok(/<label for="width">/.test(html), 'the lane width field is labelled');
assert.ok(/<label for="available">/.test(html), 'the available length field is labelled');
assert.ok(/aria-live="polite"/.test(html), 'the result is announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/type="submit"/.test(html) && /type="button"/.test(html), 'buttons are explicitly typed');
assert.ok(/id="ed"[^>]*inputmode="decimal"/.test(html), 'the superelevation field asks for a numeric keypad');
assert.ok(/id="enc"[^>]*inputmode="decimal"/.test(html), 'the crown field asks for a numeric keypad');
assert.ok(/id="width"[^>]*inputmode="decimal"/.test(html), 'the width field asks for a numeric keypad');
assert.ok(/id="available"[^>]*inputmode="decimal"/.test(html), 'the available field asks for a numeric keypad');
assert.ok(/id="ed"[^>]*value="4\.0"/.test(html), 'the 4.0 % default is prefilled');
assert.ok(/id="enc"[^>]*value="2\.0"/.test(html), 'the 2.0 % default is prefilled');
assert.ok(/id="width"[^>]*value="12"/.test(html), 'the 12 ft default is prefilled');
assert.ok(/<option value="50" selected>50 mph<\/option>/.test(html), 'the 50 mph default is marked in the static options');
assert.ok(/<option value="1" selected>1 lane<\/option>/.test(html), 'the one-lane default is marked');
assert.ok((html.match(/id="method-note"/g) || []).length === 1, 'method note id is unique');
assert.ok(/id="unit-width">ft</.test(html) && /id="unit-available">ft</.test(html), 'unit labels start in imperial');
for (const forbidden of ['fetch(', 'XMLHttpRequest', 'localStorage', 'sessionStorage', 'indexedDB', 'https://', 'http://']) {
  assert.ok(!html.includes(forbidden), `page must not use ${forbidden}`);
}

// ---- The catalog keeps growing -------------------------------------------
assert.equal(catalog.tools.length, 3167, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2905, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Civil & Geotechnical Engineering').length, 83, 'Civil & Geotechnical Engineering count');

console.log('superelevation-runoff-calculator: all checks passed ('
  + record.testCases.length + ' catalog cases, ' + checked + ' expected fields, '
  + sweeps + ' sweep cases)');
