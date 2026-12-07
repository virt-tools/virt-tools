/* Horizontal curve calculator: simple circular curve elements, PC/PT
   stationing, both degree-of-curve conventions, every catalog case, the
   refusals and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'horizontal-curve-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* horizontalcurve-core:start */';
const endMarker = '/* horizontalcurve-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = {};
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nthis.C = HorizontalCurveCore;', sandbox);
const C = sandbox.C;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const FT = 3.280839895013123;
const base = { unit: 'metric', radius: '300', angle: '45', piStation: '1+250.000' };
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

// ---- Default: 300 m radius, 45 degrees, PI 1+250.000.
const def = run();
near(def.tangent, 124.26406871192852, 1e-12, 'tangent');
near(def.length, 235.61944901923448, 1e-12, 'curve length');
near(def.chord, 229.61005941905387, 1e-12, 'long chord');
near(def.external, 24.717660087718208, 1e-12, 'external');
near(def.middleOrdinate, 22.83614024661398, 1e-12, 'middle ordinate');
near(def.degreeArc, 19.09859317102744, 1e-12, 'arc degree of curve');
near(def.degreeChord, 19.188136453720922, 1e-12, 'chord degree of curve');
near(def.pcStation, 1125.7359312880715, 1e-12, 'PC station');
near(def.ptStation, 1361.355380307306, 1e-12, 'PT station');
assert.equal(def.headline, '124.264 m');
assert.equal(def.subline, 'R 300.000 m \u00b7 \u0394 45.000\u00b0');
assert.equal(def.lengthText, '235.619 m');
assert.equal(def.chordText, '229.610 m');
assert.equal(def.externalText, '24.718 m');
assert.equal(def.middleOrdinateText, '22.836 m');
assert.equal(def.degreeArcText, '19.099\u00b0');
assert.equal(def.degreeChordText, '19.188\u00b0');
assert.equal(def.pcStationText, '1+125.736');
assert.equal(def.ptStationText, '1+361.355');

// ---- Without a PI the stations are omitted, the geometry is unchanged.
const noPi = run({ piStation: '' });
assert.equal(noPi.pcStation, null);
assert.equal(noPi.ptStation, null);
assert.equal(noPi.pcStationText, undefined);
near(noPi.tangent, def.tangent, 1e-12, 'tangent without a PI');

// ---- The identities hold across radii, angles, stations and both units.
for (const unit of ['metric', 'imperial']) {
  for (const radiusM of [5, 50, 100, 300, 1500, 100000]) {
    for (const angle of [0.1, 1, 12, 45, 90, 150, 179.9]) {
      const radius = unit === 'imperial' ? radiusM * FT : radiusM;
      const pi = unit === 'imperial' ? (radiusM * 1200 + 5000) * FT : radiusM * 1200 + 5000;
      const res = C.calculate({
        unit, radius: String(radius), angle: String(angle), piStation: String(pi)
      });
      const rad = angle * Math.PI / 180;
      near(res.tangent, radius * Math.tan(rad / 2), 1e-12, 'tangent relation');
      near(res.length, radius * rad, 1e-12, 'length relation');
      near(res.chord, 2 * radius * Math.sin(rad / 2), 1e-12, 'chord relation');
      near(res.middleOrdinate, radius * (1 - Math.cos(rad / 2)), 1e-12, 'middle ordinate relation');
      // Independent geometry: E = T tan(x/4) and M = E cos(x/2).
      near(res.external, res.tangent * Math.tan(rad / 4), 1e-9, 'external from the tangent');
      near(res.middleOrdinate, res.external * Math.cos(rad / 2), 1e-9, 'middle ordinate from the external');
      near(res.degreeArc, 5729.577951308232 / radius, 1e-12, 'arc degree');
      if (radius >= 50) {
        near(res.degreeChord, 2 * Math.asin(50 / radius) * 180 / Math.PI, 1e-12, 'chord degree');
      } else {
        assert.equal(res.degreeChord, null, 'chord degree below 50 units');
        assert.equal(res.degreeChordText, '\u2014', 'chord degree dash');
      }
      near(res.pcStation, pi - res.tangent, 1e-9, 'PC = PI - T');
      near(res.ptStation - res.pcStation, res.length, 1e-9, 'PT = PC + L');
      assert.ok(res.external >= 0 && res.middleOrdinate >= 0, 'distances are not negative');
      assert.equal(res.headline, res.tangentText);
    }
  }
}

// ---- Feet and metres describe the same physical curve.
const metric = run({ radius: '300', angle: '45', piStation: '1+250.000' });
const imperial = run({ unit: 'imperial', radius: String(300 * FT), angle: '45', piStation: String(1250 * FT) });
near(imperial.tangent / FT, metric.tangent, 1e-9, 'tangent in metres');
near(imperial.chord / FT, metric.chord, 1e-9, 'chord in metres');
near(imperial.middleOrdinate / FT, metric.middleOrdinate, 1e-9, 'middle ordinate in metres');
near(imperial.pcStation / FT, metric.pcStation, 1e-9, 'PC station in metres');
near(imperial.ptStation / FT, metric.ptStation, 1e-9, 'PT station in metres');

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
assert.equal(failure({ radius: 'abc' }), 'Enter the radius and the intersection angle as numbers.');
assert.equal(failure({ angle: '' }), 'Enter the radius and the intersection angle as numbers.');
assert.equal(failure({ radius: '4.9' }), 'Keep the radius between 5 and 100,000 m (16.4 and 328,084 ft).');
assert.equal(failure({ unit: 'imperial', radius: '16', piStation: '' }), 'Keep the radius between 5 and 100,000 m (16.4 and 328,084 ft).');
assert.equal(failure({ angle: '0.05' }), 'The intersection angle must be between 0.1 and 179.9 degrees.');
assert.equal(failure({ angle: '180' }), 'The intersection angle must be between 0.1 and 179.9 degrees.');
assert.equal(failure({ piStation: 'abc' }), 'PI station must be a number or a chainage such as 1+250.');
assert.equal(failure({ piStation: '12+1000' }), 'The chainage part after the plus sign must be below 1000.');
assert.equal(failure({ unit: 'imperial', piStation: '1+100' }), 'The chainage part after the plus sign must be below 100.');
assert.equal(failure({ piStation: '0+200.000', angle: '90' }),
  'The curve starts before station 0: move the PI forward by at least the tangent length.');

// ---- Catalog record: counts, cases and metadata.
assert.equal(catalog.tools.length, 2791, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2530, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Civil & Geotechnical Engineering').length, 68,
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
assert.ok(/caltrans|dot\.ca\.gov/.test(record.sources[0].url), 'primary standard is the Caltrans attachment');
assert.ok(/in\.gov/.test(record.sources[1].url), 'second standard is the INDOT chapter');
assert.ok(/en\.wikipedia\.org/.test(record.sources[2].url), 'degree-of-curve convention is cited');
assert.ok(record.tags.length === new Set(record.tags).size, 'tags are internally unique');
assert.ok(record.aliases.length === new Set(record.aliases).size, 'aliases are internally unique');

const kinds = record.testCases.reduce((acc, item) => {
  acc[item.kind] = (acc[item.kind] || 0) + 1;
  return acc;
}, {});
assert.deepEqual(kinds, { golden: 9, boundary: 9, validation: 13 });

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

console.log('horizontal curve calculator: ok');
