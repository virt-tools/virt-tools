/* Vertical curve sight distance calculator: the crest and sag sight geometry,
   the grade-adjusted stopping sight distance, published design-manual anchors,
   the catalog record's cases and the page's offline contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'vertical-curve-sight-distance-calculator';
const file = path.join(root, 'frontend/tools', slug, 'index.html');
const html = fs.readFileSync(file, 'utf8');
const startMarker = '/* vc-sight-core:start */';
const endMarker = '/* vc-sight-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'sight distance core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { Math, Number, String, Object, JSON, RegExp, Error, isFinite, module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = VerticalCurveSightCore;', sandbox);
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

// ---- Documented surface ---------------------------------------------------
const C = T.CONSTANTS;
assert.equal(C.REACTION_TIME, 2.5, 'brake reaction time');
assert.equal(C.BEAM_CONSTANT, 3.5, 'manuals\' 200 tan 1 degree constant');
assert.equal(C.SAG_FLAT_LIMIT, 1.75, 'sag grade change that stops restricting sight');
assert.equal(C.MAX_GRADE, 20, 'grade limit');
assert.equal(C.LENGTH_MIN, 1, 'minimum length');
assert.equal(C.LENGTH_MAX, 100000, 'maximum length');
assert.equal(JSON.stringify(T.UNITS), JSON.stringify(['ft', 'm']));
assert.equal(JSON.stringify(T.DEFAULTS), JSON.stringify({ g1: '4', g2: '-2', length: '800', speed: '60', unit: 'ft' }));
assert.equal(C.UNITS.ft.eye, 3.5);
assert.equal(C.UNITS.ft.object, 2.0);
assert.equal(C.UNITS.ft.headlight, 2.0);
assert.equal(C.UNITS.ft.decel, 11.2);
assert.equal(C.UNITS.ft.gravity, 32.2);
assert.equal(C.UNITS.ft.brakeFactor, 30);
assert.equal(C.UNITS.ft.reactionFactor, 1.47);
assert.equal(C.UNITS.ft.speedMin, 10);
assert.equal(C.UNITS.ft.speedMax, 100);
assert.equal(C.UNITS.m.eye, 1.08);
assert.equal(C.UNITS.m.object, 0.60);
assert.equal(C.UNITS.m.headlight, 0.60);
assert.equal(C.UNITS.m.decel, 3.4);
assert.equal(C.UNITS.m.gravity, 9.81);
assert.equal(C.UNITS.m.brakeFactor, 254);
assert.equal(C.UNITS.m.reactionFactor, 0.278);
assert.equal(C.UNITS.m.speedMin, 20);
assert.equal(C.UNITS.m.speedMax, 160);

// ---- Default case and the two curve shapes --------------------------------
const base = run({});
assert.equal(base.unit, 'ft');
assert.equal(base.shape, 'crest');
assert.equal(base.A, 6, '4% down to -2% is a 6% grade change');
assert.equal(base.reaction, 220.5);
assert.equal(base.braking, 309.4);
assert.equal(base.required, 529.9);
assert.equal(base.available, 536.4);
assert.equal(base.restricted, true);
assert.equal(base.kCurve, 133.3);
assert.equal(base.kMin, 130.1);
assert.equal(base.minLength, 780.6);
assert.equal(base.margin, 6.5);
assert.equal(base.meets, true);
assert.equal(base.g1, 4);
assert.equal(base.g2, -2);
assert.equal(base.length, 800);
assert.equal(base.speed, 60);
assert.equal(base.heights.eye, 3.5);
assert.equal(base.heights.object, 2.0);
assert.equal(base.heights.headlight, 2.0);

const metricCrest = run({ unit: 'm', g1: '5', g2: '-3', length: '450', speed: '100' });
assert.equal(metricCrest.shape, 'crest');
assert.equal(metricCrest.A, 8);
assert.equal(metricCrest.reaction, 69.5);
assert.equal(metricCrest.braking, 99.3);
assert.equal(metricCrest.required, 168.8);
assert.equal(metricCrest.available, 192.4);
assert.equal(metricCrest.kCurve, 56.3);
assert.equal(metricCrest.kMin, 43.3);
assert.equal(metricCrest.minLength, 346.3);
assert.equal(metricCrest.margin, 23.6);
assert.equal(metricCrest.meets, true);

const sagInside = run({ g1: '-2', g2: '4.5', length: '600', speed: '60' });
assert.equal(sagInside.shape, 'sag');
assert.equal(sagInside.A, 6.5);
assert.equal(sagInside.braking, 366.0);
assert.equal(sagInside.required, 586.5);
assert.equal(sagInside.available, 412.6, 'sag S <= L branch');
assert.equal(sagInside.kCurve, 92.3);
assert.equal(sagInside.kMin, 140.3);
assert.equal(sagInside.minLength, 911.7);
assert.equal(sagInside.margin, -174.0);
assert.equal(sagInside.meets, false);

const sagBeyond = run({ g1: '-1', g2: '2', length: '100', speed: '60' });
assert.equal(sagBeyond.shape, 'sag');
assert.equal(sagBeyond.available, 280.0, 'sag S > L branch: (AL + 400) / (2A - 3.5)');
assert.equal(sagBeyond.kCurve, 33.3);
assert.equal(sagBeyond.margin, -295.7);
assert.equal(sagBeyond.meets, false);

const sagFlat = run({ g1: '-0.5', g2: '1', length: '500', speed: '60' });
assert.equal(sagFlat.shape, 'sag');
assert.equal(sagFlat.A, 1.5);
assert.equal(sagFlat.restricted, false);
assert.equal(sagFlat.available, null);
assert.equal(sagFlat.margin, null);
assert.equal(sagFlat.meets, true);
assert.equal(sagFlat.required, 570.5);

const crestUphill = run({ g1: '6', g2: '0', length: '900', speed: '70' });
assert.equal(crestUphill.A, 6);
assert.equal(crestUphill.reaction, 257.3);
assert.equal(crestUphill.braking, 400.5);
assert.equal(crestUphill.required, 657.7);
assert.equal(crestUphill.available, 569.0);
assert.equal(crestUphill.meets, false);
assert.equal(crestUphill.margin, -88.8);

// ---- Boundaries ------------------------------------------------------------
const limit = run({ g1: '1.30', g2: '3.05', length: '400', speed: '60' });
assert.equal(limit.A, 1.75, 'decimal grades land exactly on the 1.75% limit');
assert.equal(limit.restricted, false);
assert.equal(limit.available, null);
assert.equal(limit.meets, true);
const justOver = run({ g1: '1.30', g2: '3.06', length: '100', speed: '60' });
assert.equal(justOver.A, 1.76);
assert.equal(justOver.restricted, true);
assert.equal(justOver.available, 28800.0);
assert.equal(justOver.margin, 28246.9);
const metricLimit = run({ unit: 'm', g1: '0.5', g2: '2.25', length: '300', speed: '100' });
assert.equal(metricLimit.A, 1.75);
assert.equal(metricLimit.restricted, false);
assert.equal(metricLimit.required, 181.5);
assert.equal(metricLimit.braking, 112.0);

// Crest branch switch: L < C/A uses (L + C/A) / 2, L >= C/A uses sqrt(L C / A).
const crestBeyond = run({ g1: '8', g2: '-2', length: '200', speed: '60' });
assert.equal(crestBeyond.available, 207.9, 'crest S > L branch');
assert.equal(crestBeyond.required, 501.0);
assert.equal(crestBeyond.minLength, 1162.9);
const crestWithin = run({ g1: '8', g2: '-2', length: '230', speed: '60' });
assert.equal(crestWithin.available, 222.8, 'crest S <= L branch');
assert.equal(crestWithin.margin, -278.2);

const maxed = run({ g1: '20', g2: '-20', length: '100000', speed: '100' });
assert.equal(maxed.A, 40);
assert.equal(maxed.reaction, 367.5);
assert.equal(maxed.braking, 608.5);
assert.equal(maxed.required, 976.0);
assert.equal(maxed.available, 2322.9);
assert.equal(maxed.kCurve, 2500.0);
assert.equal(maxed.kMin, 441.3);
assert.equal(maxed.minLength, 17652.9);
assert.equal(maxed.margin, 1346.9);
const minimum = run({ g1: '0.01', g2: '0', length: '1', speed: '10' });
assert.equal(minimum.A, 0.01);
assert.equal(minimum.reaction, 36.8);
assert.equal(minimum.braking, 9.6);
assert.equal(minimum.required, 46.3);
assert.equal(minimum.available, 107915.5);
assert.equal(minimum.kCurve, 100.0);
assert.equal(minimum.meets, true);

// ---- Refusals name the field and the limit --------------------------------
const expectFailure = (input, message, field) => {
  const got = failure(input);
  assert.ok(got, 'expected a refusal for ' + JSON.stringify(input));
  assert.equal(got.message, message);
  assert.equal(got.field, field);
};
expectFailure({ g1: '' }, 'Entering grade is required.', 'g1');
expectFailure({ g1: '   ' }, 'Entering grade is required.', 'g1');
expectFailure({ g2: '' }, 'Exiting grade is required.', 'g2');
expectFailure({ g1: '4%' }, 'Entering grade must be a number without units.', 'g1');
expectFailure({ g2: 'down' }, 'Exiting grade must be a number without units.', 'g2');
expectFailure({ g1: '4.125' }, 'Entering grade must have at most two decimals.', 'g1');
expectFailure({ g2: '-2.005' }, 'Exiting grade must have at most two decimals.', 'g2');
expectFailure({ g1: '21' }, 'Entering grade must be between -20 and 20 percent.', 'g1');
expectFailure({ g1: '-21' }, 'Entering grade must be between -20 and 20 percent.', 'g1');
expectFailure({ g2: '21' }, 'Exiting grade must be between -20 and 20 percent.', 'g2');
expectFailure({ g1: '4', g2: '4' }, 'Entering and exiting grades must differ.', 'g2');
expectFailure({ g1: '0', g2: '0' }, 'Entering and exiting grades must differ.', 'g2');
expectFailure({ length: '' }, 'Curve length is required.', 'length');
expectFailure({ length: '0' }, 'Curve length must be between 1 and 100,000 ft.', 'length');
expectFailure({ length: '100001' }, 'Curve length must be between 1 and 100,000 ft.', 'length');
expectFailure({ unit: 'm', length: '0.5' }, 'Curve length must be between 1 and 100,000 m.', 'length');
expectFailure({ length: '500.125' }, 'Curve length must have at most two decimals.', 'length');
expectFailure({ speed: '' }, 'Design speed is required.', 'speed');
expectFailure({ speed: '9' }, 'Design speed must be between 10 and 100 mph.', 'speed');
expectFailure({ speed: '101' }, 'Design speed must be between 10 and 100 mph.', 'speed');
expectFailure({ unit: 'm', speed: '19' }, 'Design speed must be between 20 and 160 km/h.', 'speed');
expectFailure({ unit: 'm', speed: '161' }, 'Design speed must be between 20 and 160 km/h.', 'speed');
expectFailure({ speed: '60.25' }, 'Design speed must have at most one decimal.', 'speed');
expectFailure({ unit: 'yards' }, 'Unit must be ft or m.', 'unit');
expectFailure({ unit: '' }, 'Unit must be ft or m.', 'unit');

// ---- Published design-manual anchors --------------------------------------
// MDT Traffic Manual Equation 24.5-1 and the AASHTO table: 100 km/h needs about
// 185 m and 60 mph about 570 ft on level grade; the table rounds the formula up.
const mdtMetric = run({ unit: 'm', g1: '0', g2: '-1', length: '500', speed: '100' });
assert.equal(mdtMetric.reaction, 69.5);
assert.ok(Math.abs(mdtMetric.required - 185) / 185 < 0.02, '100 km/h metric SSD near the 185 m table value');
const mdtUs = run({ g1: '0', g2: '-1', length: '800', speed: '60' });
assert.equal(mdtUs.required, 565.5);
assert.ok(Math.abs(mdtUs.required - 570) / 570 < 0.02, '60 mph US SSD near the 570 ft table value');

// Iowa DOT Equation 6D-1_2 example: 60 mph on a 6% downgrade gives 416.92 ft of
// braking distance and about 640 ft of stopping sight distance.
const iowa = run({ g1: '-6', g2: '6', length: '1000', speed: '60' });
assert.equal(iowa.reaction, 220.5);
assert.equal(iowa.braking, 416.9);
assert.ok(Math.abs(iowa.braking - 416.92) < 0.05, 'Iowa braking example');
assert.ok(Math.abs(iowa.required - 640) < 3, 'Iowa total example rounds to 640 ft');

// Design K tables (AASHTO / Ohio DOT / MDT): the printed K values come from the
// tabulated SSD through K = S^2 / C (crest) and K = S^2 / (400 + 3.5 S) (sag).
const crestC = (unit) => (unit === 'm' ? 200 * Math.pow(Math.sqrt(1.08) + Math.sqrt(0.60), 2) : 200 * Math.pow(Math.sqrt(3.5) + Math.sqrt(2.0), 2));
assert.ok(Math.abs(crestC('ft') - 2158.30) < 0.01, 'crest constant in feet');
assert.ok(Math.abs(crestC('m') - 657.99) < 0.01, 'crest constant in metres');
assert.ok(Math.abs(570 * 570 / crestC('ft') - 150.6) < 0.2, 'crest design K at 60 mph');
assert.ok(Math.abs(570 * 570 / (400 + 3.5 * 570) - 135.7) < 0.2, 'sag design K at 60 mph');
assert.ok(Math.abs(185 * 185 / crestC('m') - 52.0) < 0.2, 'metric crest design K at 100 km/h');
assert.ok(Math.abs(185 * 185 / (120 + 3.5 * 185) - 44.6) < 0.2, 'metric sag design K at 100 km/h');

// The page's own design K reproduces those constants for its computed SSD.
assert.ok(Math.abs(base.kMin - base.required * base.required / crestC('ft')) <= 0.2, 'crest design K from the computed SSD');
assert.ok(Math.abs(sagInside.kMin - sagInside.required * sagInside.required / (400 + 3.5 * sagInside.required)) <= 0.2, 'sag design K from the computed SSD');
assert.ok(Math.abs(metricCrest.kMin - metricCrest.required * metricCrest.required / crestC('m')) <= 0.2, 'metric crest design K');

// Ohio DOT Figure 203-6 sag available sight distance, and Figure 203-3 crest forms.
const ohioSag = run({ g1: '-2', g2: '4', length: '300', speed: '60' });
const aOhio = 6;
const sWithin = (3.5 * 300 + Math.sqrt(12.25 * 300 * 300 + 1600 * aOhio * 300)) / (2 * aOhio);
assert.ok(ohioSag.available > 0);
assert.equal(ohioSag.available, Math.round(sWithin * 10) / 10);
const ohioSagBeyond = run({ g1: '-1', g2: '1.5', length: '120', speed: '50' });
assert.equal(ohioSagBeyond.available, Math.round(((2.5 * 120 + 400) / (2 * 2.5 - 3.5)) * 10) / 10);
assert.equal(ohioSagBeyond.available, 466.7);
for (const [len, grades, expected] of [[200, ['8', '-2'], 207.9], [230, ['8', '-2'], 222.8]]) {
  const r = run({ g1: grades[0], g2: grades[1], length: String(len), speed: '60' });
  const A = Number(grades[0]) - Number(grades[1]);
  const want = len >= crestC('ft') / A
    ? Math.sqrt(len * crestC('ft') / A)
    : (len + crestC('ft') / A) / 2;
  assert.equal(r.available, Math.round(want * 10) / 10);
  assert.equal(r.available, expected);
}

// ---- An independent geometric model ---------------------------------------
// Crest: scan every driver station on the profile (tangents and curve) and take
// the smallest longest line of sight to an object h2 above the road; the manuals'
// formula is the minimum of that envelope. Sag: the headlight beam starts at the
// start of the curve. The model uses its own heights and beam slope, not the
// page's constants, and is checked against the page over a wide grid.
const GEO = {
  ft: { h1: 3.5, h2: 2.0, hl: 2.0 },
  m: { h1: 1.08, h2: 0.60, hl: 0.60 },
};
const BEAM = 3.5 / 200;
function geometrySight(unit, g1, g2, L) {
  const h = GEO[unit];
  const s1 = g1 / 100;
  const s2 = g2 / 100;
  const A = Math.abs(g1 - g2);
  if (g1 > g2) {
    const k = (s1 - s2) / (2 * L);
    const road = (x) => (x <= 0 ? s1 * x : (x <= L ? s1 * x - k * x * x : s1 * L - k * L * L + s2 * (x - L)));
    const clearance = (xe, S) => {
      const eye = road(xe) + h.h1;
      const end = road(xe + S) + h.h2;
      const m = (end - eye) / S;
      const line = (x) => eye + m * (x - xe);
      let min = Math.min(h.h1, h.h2);
      const xs = (s1 - m) / (2 * k);
      if (xs > Math.max(xe, 0) && xs < Math.min(xe + S, L)) min = Math.min(min, line(xs) - road(xs));
      if (xe < L && xe + S > L) min = Math.min(min, line(L) - road(L));
      if (xe < 0 && xe + S > 0) min = Math.min(min, line(0) - road(0));
      return min;
    };
    const maxS = (xe) => {
      let lo = 1e-6;
      let hi = 1;
      while (clearance(xe, hi) > 0 && hi < 1e9) hi *= 2;
      for (let i = 0; i < 90; i += 1) {
        const mid = (lo + hi) / 2;
        if (clearance(xe, mid) >= 0) lo = mid; else hi = mid;
      }
      return (lo + hi) / 2;
    };
    const Cc = 200 * Math.pow(Math.sqrt(h.h1) + Math.sqrt(h.h2), 2);
    let lo = -(2 * Cc / A + 1000);
    let hi = L;
    for (let i = 0; i < 150; i += 1) {
      const m1 = lo + (hi - lo) / 3;
      const m2 = hi - (hi - lo) / 3;
      if (maxS(m1) < maxS(m2)) hi = m2; else lo = m1;
    }
    let best = Infinity;
    for (let i = -20; i <= 20; i += 1) {
      const xe = lo + ((hi - lo) * i) / 20;
      if (xe <= L) best = Math.min(best, maxS(xe));
    }
    return best;
  }
  if (A <= 1.75) return null;
  const road = (x) => (x <= L ? (A / 100) * x * x / (2 * L) : (A / 100) * L / 2 + (A / 100) * (x - L));
  const gap = (x) => h.hl + x * BEAM - road(x);
  let hi = 1;
  while (gap(hi) > 0 && hi < 1e9) hi *= 2;
  let lo = 0;
  for (let i = 0; i < 110; i += 1) {
    const mid = (lo + hi) / 2;
    if (gap(mid) > 0) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}
const rnd1 = (value) => {
  const scaled = Math.abs(value) * 10;
  const eps = Math.max(1e-9, scaled * 1e-14);
  const rounded = Math.floor(scaled + 0.5 + eps) / 10;
  return value < 0 ? -rounded : rounded;
};
const ssdModel = (unit, g1, V) => {
  const p = unit === 'm'
    ? { rf: 0.278, bf: 254, a: 3.4, g: 9.81 }
    : { rf: 1.47, bf: 30, a: 11.2, g: 32.2 };
  const reaction = p.rf * V * 2.5;
  const braking = V * V / (p.bf * (p.a / p.g + g1 / 100));
  return { reaction, braking, required: reaction + braking };
};
const near = (a, b, tolerance, label) =>
  assert.ok(Math.abs(a - b) <= tolerance, label + ': ' + a + ' vs ' + b);

const FIELDS = ['shape', 'A', 'reaction', 'braking', 'required', 'available', 'restricted', 'kCurve', 'kMin',
  'minLength', 'margin', 'meets'];
let sweeps = 0;
let geoChecks = 0;
const compareCase = (input, label) => {
  const actual = run(input);
  const unit = (input.unit || 'ft');
  const g1 = Number(input.g1 === undefined ? T.DEFAULTS.g1 : input.g1);
  const g2 = Number(input.g2 === undefined ? T.DEFAULTS.g2 : input.g2);
  const L = Number(input.length === undefined ? T.DEFAULTS.length : input.length);
  const V = Number(input.speed === undefined ? T.DEFAULTS.speed : input.speed);
  const ssd = ssdModel(unit, g1, V);
  near(actual.reaction, ssd.reaction, 0.06, label + ' reaction');
  near(actual.braking, ssd.braking, 0.06, label + ' braking');
  near(actual.required, ssd.required, 0.07, label + ' required');
  assert.equal(actual.A, Math.round(Math.abs(g1 - g2) * 100) / 100, label + ' grade change');
  assert.equal(actual.shape, g1 > g2 ? 'crest' : 'sag', label + ' shape');
  const geo = geometrySight(unit, g1, g2, L);
  if (geo === null) {
    assert.equal(actual.restricted, false, label + ' not restricted');
    assert.equal(actual.available, null, label + ' available null');
    assert.equal(actual.margin, null, label + ' margin null');
    assert.equal(actual.meets, true, label + ' unrestricted meets');
    geoChecks += 1;
  } else {
    assert.equal(actual.restricted, true, label + ' restricted');
    const frac = Math.abs(geo * 10 - Math.floor(geo * 10) - 0.5);
    if (frac < 1e-4) near(actual.available, geo, 0.06, label + ' available near tie');
    else assert.equal(actual.available, rnd1(geo), label + ' available');
    geoChecks += 1;
  }
  sweeps += 1;
  return actual;
};

const gradeGrid = ['-8', '-3', '-0.5', '0.5', '3', '8'];
const lengthGrid = ['100', '400', '1200'];
const speedGrid = ['40', '70'];
for (const unit of ['ft', 'm']) {
  for (const g1 of gradeGrid) {
    for (const g2 of gradeGrid) {
      if (g1 === g2) continue;
      for (const length of lengthGrid) {
        for (const speed of speedGrid) {
          compareCase({ unit, g1, g2, length, speed }, `grid ${unit} ${g1}/${g2} L ${length} V ${speed}`);
        }
      }
    }
  }
}
assert.equal(sweeps, 2 * 30 * 3 * 2, 'sweep count');

// ---- The catalog record and its cases -------------------------------------
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Vertical Curve Sight Distance Calculator');
assert.equal(record.category, 'Civil & Geotechnical Engineering');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'moderate');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
for (const tag of ['sight-distance', 'stopping-sight-distance', 'vertical-curve', 'crest-curve', 'sag-curve', 'headlight-sight-distance']) {
  assert.ok(record.tags.includes(tag), 'record tag: ' + tag);
}
assert.ok(record.aliases.includes('Headlight Sight Distance Calculator'), 'record alias');
assert.ok(record.guidance.length < 500, 'guidance stays a banner');
assert.ok(/1\.75%/.test(record.method) && /3\.5/.test(record.method), 'method states the sag limit and beam constant');
assert.ok(/11\.2 ft\/s\^2/.test(record.method) && /3\.4 m\/s\^2/.test(record.method), 'method states the deceleration rates');
assert.ok(/2\.5 s/.test(record.method), 'method states the reaction time');
assert.ok(/No storage, uploads or network access/.test(record.method), 'method documents local limits');
assert.equal(record.sources.length, 5, 'five sources');
for (const source of record.sources) {
  assert.ok(source.title && /^https:\/\//.test(source.url), 'source has a title and URL');
}
assert.ok(record.sources.some((source) => /Montana DOT Road Design Manual/.test(source.title)), 'MDT vertical alignment cited');
assert.ok(record.sources.some((source) => /Ohio DOT/.test(source.title)), 'Ohio DOT cited');
assert.ok(record.sources.some((source) => /Montana DOT Traffic Manual/.test(source.title)), 'MDT stopping sight distance cited');
assert.ok(record.sources.some((source) => /Iowa DOT/.test(source.title)), 'Iowa DOT cited');
assert.ok(record.sources.some((source) => /1811-1/.test(source.title)), 'TTI report cited');
assert.ok(fs.existsSync(path.join(root, 'frontend/assets/tool-meta', slug + '.json')), 'generated tool metadata exists');

assert.equal(record.testCases.length, 29, 'catalog case count');
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(kinds('golden'), 8, 'eight golden cases');
assert.equal(kinds('boundary'), 7, 'seven boundary cases');
assert.equal(kinds('validation'), 14, 'fourteen validation cases');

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
  assert.ok(Object.keys(testCase.expected).length >= 6, `${testCase.name} pins enough fields`);
  for (const [key, value] of Object.entries(testCase.expected)) {
    assert.equal(actual[key], value, `${testCase.name}.${key}`);
    checked += 1;
  }
  compareCase(testCase.input, testCase.name);
}
assert.equal(sweeps, 2 * 30 * 3 * 2 + 15, 'sweep count with catalog cases');

// ---- Uniqueness and absence ----------------------------------------------
const others = catalog.tools.filter((tool) => tool.slug !== slug);
const names = new Set([slug, record.name, ...record.aliases].map((value) => value.toLowerCase()));
for (const tool of others) {
  for (const value of [tool.slug, tool.name, ...(tool.aliases || [])]) {
    assert.ok(!names.has(String(value).toLowerCase()), 'duplicate name, slug or alias: ' + value);
  }
  assert.ok(!/sight.?distance|headlight.?sight/i.test([tool.slug, tool.name, ...(tool.aliases || [])].join(' ')),
    'sight distance names are unique to this record: ' + tool.slug);
  assert.ok(!(tool.tags || []).some((tag) => /sight-distance|headlight-sight/i.test(tag)),
    'sight distance tags are unique: ' + tool.slug);
}
const pageDirs = fs.readdirSync(path.join(root, 'frontend/tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).map((entry) => entry.name);
assert.equal(pageDirs.filter((name) => name === slug).length, 1, 'exactly one page directory');
const workbenches = fs.readFileSync(path.join(root, 'data/formula-workbenches.json'), 'utf8');
assert.ok(!/sight distance|sight-distance|headlight/i.test(workbenches), 'no formula workbench takes this capability');

// ---- Page contract --------------------------------------------------------
assert.ok(/<label for="g1">/.test(html), 'the entering grade field is labelled');
assert.ok(/<label for="g2">/.test(html), 'the exiting grade field is labelled');
assert.ok(/<label for="length">/.test(html), 'the curve length field is labelled');
assert.ok(/<label for="speed">/.test(html), 'the design speed field is labelled');
assert.ok(/<label for="unit">/.test(html), 'the units field is labelled');
assert.ok(/aria-live="polite"/.test(html), 'the result is announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/type="submit"/.test(html) && /type="button"/.test(html), 'buttons are explicitly typed');
assert.ok(/id="g1"[^>]*inputmode="decimal"/.test(html), 'the grade field asks for a numeric keypad');
assert.ok(/id="length"[^>]*inputmode="decimal"/.test(html), 'the length field asks for a numeric keypad');
assert.ok(/id="speed"[^>]*inputmode="decimal"/.test(html), 'the speed field asks for a numeric keypad');
assert.ok(/id="g1"[^>]*value="4"/.test(html), 'the +4% default is prefilled');
assert.ok(/id="g2"[^>]*value="-2"/.test(html), 'the -2% default is prefilled');
assert.ok((html.match(/id="method-note"/g) || []).length === 1, 'method note id is unique');
assert.ok(/id="unit-length">ft</.test(html) && /id="unit-speed">mph</.test(html), 'unit labels start in imperial');
for (const forbidden of ['fetch(', 'XMLHttpRequest', 'localStorage', 'sessionStorage', 'indexedDB', 'https://', 'http://']) {
  assert.ok(!html.includes(forbidden), `page must not use ${forbidden}`);
}

// ---- The catalog keeps growing -------------------------------------------
assert.equal(catalog.tools.length, 3154, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2892, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Civil & Geotechnical Engineering').length, 82, 'Civil & Geotechnical Engineering count');

console.log('vertical-curve-sight-distance-calculator: all checks passed ('
  + record.testCases.length + ' catalog cases, ' + checked + ' expected fields, '
  + geoChecks + ' geometry comparisons, ' + sweeps + ' sweeps)');
