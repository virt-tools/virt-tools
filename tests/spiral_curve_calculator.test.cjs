/* Spiral (transition) curve calculator: clothoid elements, the shift and
   abscissa, TS/SC/CS/ST stationing, the published TDOT worked example, every
   catalog case, the refusals and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'spiral-curve-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* spiralcurve-core:start */';
const endMarker = '/* spiralcurve-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = {};
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nthis.C = SpiralCurveCore;', sandbox);
const C = sandbox.C;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const FT = 3.280839895013123;
const base = { unit: 'metric', radius: '300', spiral: '60', angle: '45', piStation: '1+000.000' };
const run = (overrides) => C.calculate(Object.assign({}, base, overrides || {}));
const failure = (overrides) => {
  try {
    run(overrides);
  } catch (error) {
    return error.message;
  }
  return 'no error';
};
const near = (actual, expected, tolerance, label) => {
  assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)),
    (label || 'value') + ': ' + actual + ' is not within ' + tolerance + ' of ' + expected);
};

// ---- Default: 300 m radius, 60 m spirals at each end, 45 degrees, PI 1+000.000.
const def = run();
near(def.thetaS, 0.1, 1e-12, 'spiral angle in radians');
near(def.deltaC, 45 - 2 * (0.1 * 180 / Math.PI), 1e-12, 'circular arc angle');
near(def.xs, 59.94002777136836, 1e-12, 'Xc');
near(def.ys, 1.9985718830375259, 1e-12, 'Yc');
near(def.shift, 0.4998214664452387, 1e-12, 'shift');
near(def.k, 29.99000277731991, 1e-12, 'abscissa');
near(def.tangent, 154.46110431941523, 1e-12, 'tangent distance');
near(def.external, 25.258662944537207, 1e-12, 'external distance');
near(def.arcLength, 175.6194490192345, 1e-12, 'arc length');
near(def.totalLength, 295.6194490192345, 1e-12, 'total length');
near(def.deflection, 1.909697596686462, 1e-12, 'spiral deflection angle');
assert.equal(def.headline, '154.461 m');
assert.equal(def.subline, 'R 300.000 m \u00b7 Ls 60.000 m \u00b7 \u0394 45.000\u00b0');
assert.equal(def.tangentText, '154.461 m');
assert.equal(def.thetaText, '5.7296\u00b0');
assert.equal(def.deltaCText, '33.5408\u00b0');
assert.equal(def.ysText, '1.999 m');
assert.equal(def.shiftText, '0.500 m');
assert.equal(def.kText, '29.990 m');
assert.equal(def.arcLengthText, '175.619 m');
assert.equal(def.totalLengthText, '295.619 m');
assert.equal(def.externalText, '25.259 m');
assert.equal(def.deflectionText, '1.9097\u00b0');
assert.equal(def.tsStationText, '0+845.539');
assert.equal(def.scStationText, '0+905.539');
assert.equal(def.csStationText, '1+081.158');
assert.equal(def.stStationText, '1+141.158');

// ---- Published TDOT Spiral Calculation Guide example: R = 4,000 ft,
// Ls = 275 ft, delta = 55.4 degrees, PI = 100+00.00. The guide prints
// theta_s 1.970, Yc 3.151, Xc 274.982, p 0.788, k 137.509, Ts 2,237.970,
// TS 77+62.03, SC 80+37.03, CS 116+29.68, ST 119+04.68, and Lc 3,593.645
// (that Lc follows its degree of curve rounded to 1.432).
const tdot = run({ unit: 'imperial', radius: '4000', spiral: '275', angle: '55.4', piStation: '100+00.00' });
near(tdot.ys, 3.151, 3e-4, 'TDOT Yc');
near(tdot.xs, 274.982, 5e-3, 'TDOT Xc');
near(tdot.shift, 0.788, 3e-4, 'TDOT p');
near(tdot.k, 137.509, 2e-4, 'TDOT k');
near(tdot.tangent, 2237.970, 1e-5, 'TDOT Ts');
near(tdot.tsStation, 7762.03, 1e-5, 'TDOT TS station');
near(tdot.scStation, 8037.03, 1e-4, 'TDOT SC station');
near(tdot.stStation, 11904.68, 1e-5, 'TDOT ST station');
near(tdot.arcLength, 3593.645, 3e-4, 'TDOT Lc within their rounded degree of curve');
assert.equal(tdot.headline, '2,237.96 ft');

// ---- Independent Fresnel check: at theta = pi/2 the integrals equal the
// tabulated C(1) = 0.7798934004 and S(1) = 0.4382591474.
const table = C.fresnel(Math.PI / 2);
near(table.c, 0.7798934003768228, 1e-10, 'Fresnel C(1)');
near(table.s, 0.4382591473903548, 1e-10, 'Fresnel S(1)');

// ---- The series expansion of the same integral agrees at small angles.
const series = (theta) => ({
  c: 1 - theta ** 2 / 10 + theta ** 4 / 216 - theta ** 6 / 9360,
  s: theta / 3 - theta ** 3 / 42 + theta ** 5 / 1320
});
for (const theta of [0.0001, 0.001, 0.01, 0.05, 0.1]) {
  const got = C.fresnel(theta);
  const want = series(theta);
  near(got.c, want.c, 1e-9, 'series Xc at ' + theta);
  near(got.s, want.s, 1e-9, 'series Yc at ' + theta);
}

// ---- Identities hold across radii, angles, stations and both units.
for (const unit of ['metric', 'imperial']) {
  for (const radiusM of [5, 50, 100, 300, 1500, 100000]) {
    for (const spiralM of [0.1, 10, 60, 250]) {
      for (const angle of [0.5, 1, 12, 45, 90, 150, 179.9]) {
        const radius = unit === 'imperial' ? radiusM * FT : radiusM;
        const spiral = unit === 'imperial' ? spiralM * FT : spiralM;
        const theta = spiral / (2 * radius);
        if (2 * theta * 180 / Math.PI >= angle) continue;
        const pi = 3 * (radius * Math.tan(angle * Math.PI / 360) + spiral) + 1000;
        const res = C.calculate({
          unit, radius: String(radius), spiral: String(spiral), angle: String(angle), piStation: String(pi)
        });
        const rad = angle * Math.PI / 180;
        near(res.thetaS, theta, 1e-12, 'theta_s = Ls/(2R)');
        near(res.deltaC, angle - 2 * res.thetaS * 180 / Math.PI, 1e-9, 'delta_c');
        near(res.shift, res.ys - radius * (1 - Math.cos(theta)), 1e-12, 'p from Yc');
        near(res.k, res.xs - radius * Math.sin(theta), 1e-12, 'k from Xc');
        near(res.tangent, (radius + res.shift) * Math.tan(rad / 2) + res.k, 1e-12, 'Ts formula');
        near(res.external, (radius + res.shift) / Math.cos(rad / 2) - radius, 1e-12, 'Es formula');
        near(res.arcLength, radius * (rad - 2 * theta), 1e-12, 'Lc formula');
        near(res.totalLength, 2 * spiral + res.arcLength, 1e-12, 'total length');
        near(res.deflection, Math.atan2(res.ys, res.xs) * 180 / Math.PI, 1e-12, 'deflection angle');
        near(res.tsStation, pi - res.tangent, 1e-9, 'TS = PI - Ts');
        near(res.scStation - res.tsStation, spiral, 1e-6, 'SC = TS + Ls');
        near(res.csStation - res.scStation, res.arcLength, 1e-6, 'CS = SC + Lc');
        near(res.stStation - res.csStation, spiral, 1e-6, 'ST = CS + Ls');
        assert.ok(res.shift >= 0, 'the shift of the circular curve is not negative');
        assert.ok(res.xs > 0 && res.xs < spiral, 'Xc sits inside the spiral length');
        assert.ok(res.ys >= 0, 'Yc is not negative');
        assert.equal(res.headline, res.tangentText);
      }
    }
  }
}

// ---- Feet and metres describe the same physical curve.
const metric = run();
const imperial = run({ unit: 'imperial', radius: String(300 * FT), spiral: String(60 * FT), piStation: String(1000 * FT) });
near(imperial.tangent / FT, metric.tangent, 1e-9, 'tangent in metres');
near(imperial.arcLength / FT, metric.arcLength, 1e-9, 'arc length in metres');
near(imperial.shift / FT, metric.shift, 1e-9, 'shift in metres');
near(imperial.tsStation / FT, metric.tsStation, 1e-9, 'TS station in metres');
near(imperial.stStation / FT, metric.stStation, 1e-9, 'ST station in metres');

// ---- Station text round-trips and carries across a hundred.
for (const unit of ['metric', 'imperial']) {
  for (const v of [0, 5, 999.9996, 12300.5, 40354.3307]) {
    const text = C.stationText(v, unit);
    const back = C.parseStation(text, unit, false, 'Station');
    near(back, v, unit === 'imperial' ? 1e-2 : 1e-3, 'station round trip ' + text);
    assert.match(text, unit === 'imperial' ? /^\d+\+\d{2}\.\d{2}$/ : /^\d+\+\d{3}\.\d{3}$/, 'station shape');
  }
}
assert.equal(C.stationText(999.9996, 'metric'), '1+000.000');

// ---- Numeric strings, signs and spaces are accepted as typed.
assert.equal(C.parseNum('  +3.5 ', false), 3.5);
assert.equal(C.parseNum('13.', false), 13);
assert.equal(run({ radius: ' 300 ' }).radius, 300);

// ---- Refusals name the field and the limit.
assert.equal(failure({ radius: 'abc' }), 'Enter the radius, the spiral length and the intersection angle as numbers.');
assert.equal(failure({ spiral: '' }), 'Enter the radius, the spiral length and the intersection angle as numbers.');
assert.equal(failure({ angle: '3e2' }), 'Enter the radius, the spiral length and the intersection angle as numbers.');
assert.equal(failure({ radius: '4.9' }), 'Keep the radius between 5 and 100,000 m (16.4 and 328,084 ft).');
assert.equal(failure({ unit: 'imperial', radius: '16', piStation: '' }), 'Keep the radius between 5 and 100,000 m (16.4 and 328,084 ft).');
assert.equal(failure({ spiral: '0' }), 'Keep each spiral between 0.1 and 100,000 m (0.3 and 328,084 ft).');
assert.equal(failure({ spiral: '100001', angle: '179.9' }), 'Keep each spiral between 0.1 and 100,000 m (0.3 and 328,084 ft).');
assert.equal(failure({ angle: '0.4' }), 'The intersection angle must be between 0.5 and 179.9 degrees.');
assert.equal(failure({ angle: '180' }), 'The intersection angle must be between 0.5 and 179.9 degrees.');
assert.equal(failure({ radius: '100', spiral: '100', angle: '30' }),
  'The spirals overlap: the intersection angle must be more than twice the spiral angle. Shorten the spirals or choose a larger intersection angle.');
assert.equal(failure({ piStation: 'abc' }), 'PI station must be a number or a chainage such as 1+250.');
assert.equal(failure({ piStation: '12+1000' }), 'The chainage part after the plus sign must be below 1000.');
assert.equal(failure({ unit: 'imperial', piStation: '1+100' }), 'The chainage part after the plus sign must be below 100.');
assert.equal(failure({ piStation: '0+100' }),
  'The curve starts before station 0: move the PI forward by at least the tangent length.');

// ---- Catalog record: counts, cases and metadata.
assert.equal(catalog.tools.length, 2894, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2633, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Civil & Geotechnical Engineering').length, 72,
  'Civil & Geotechnical Engineering count');
assert.equal(record.category, 'Civil & Geotechnical Engineering');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'moderate');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.method.length > 600, 'method documents the model and limits');
assert.equal(record.sources.length, 3, 'three published sources');
for (const source of record.sources) {
  assert.ok(source.title.length > 20, 'source has a descriptive title');
  assert.ok(/^https:\/\//.test(source.url), 'source URL is absolute');
}
assert.ok(/tn\.gov/.test(record.sources[0].url), 'primary standard is the TDOT guide');
assert.ok(/mdt\.mt\.gov/.test(record.sources[1].url), 'second standard is the MDT appendix');
assert.ok(/dot\.ca\.gov/.test(record.sources[2].url), 'third standard is the Caltrans manual');
assert.ok(record.tags.length === new Set(record.tags).size, 'tags are internally unique');
assert.ok(record.aliases.length === new Set(record.aliases).size, 'aliases are internally unique');
assert.ok(!catalog.tools.some((tool) => tool.slug !== slug &&
  tool.aliases && tool.aliases.some((alias) => alias.toLowerCase() === 'spiral curve calculator')),
  'the alias is not taken by another tool');

const kinds = record.testCases.reduce((acc, item) => {
  acc[item.kind] = (acc[item.kind] || 0) + 1;
  return acc;
}, {});
assert.deepEqual(kinds, { golden: 6, boundary: 4, validation: 14 });

for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const actual = C.calculate(testCase.input);
  for (const [key, want] of Object.entries(testCase.expected)) {
    if (typeof want === 'number') {
      near(actual[key], want, 1e-9, testCase.name + ' ' + key);
    } else {
      assert.equal(actual[key], want, testCase.name + ' ' + key);
    }
  }
}

// ---- The page keeps its single inline script, ARIA output and unit hooks.
assert.ok(html.includes('id="out" aria-live="polite"'), 'result region is announced');
assert.ok(html.includes('role="alert" aria-live="polite"'), 'error region is announced');
assert.equal((html.match(/<script(?![^>]*src=)/g) || []).length, 1, 'one inline script');
assert.ok(html.includes('data-unit'), 'length labels follow the unit select');
assert.ok(html.includes('data-station-unit'), 'station labels follow the unit select');
assert.ok(html.includes('color:var(--on-accent,#fff)'), 'primary button uses the on-accent token');
assert.ok(!/https?:\/\//.test(html), 'no external request from the page');
assert.ok(!/<a [^>]*href="\/tools\//.test(html), 'no hand-written tool links');

console.log('spiral curve calculator: ok');
