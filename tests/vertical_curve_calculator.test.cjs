/* Vertical curve calculator: parabolic BVC/EVC geometry, K, middle ordinate,
   turning point and station elevations in both unit systems, every catalog
   case, the refusals and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'vertical-curve-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* verticalcurve-core:start */';
const endMarker = '/* verticalcurve-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = {};
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nthis.C = VerticalCurveCore;', sandbox);
const C = sandbox.C;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const FT = 3.280839895013123;
const base = { unit: 'metric', pviStation: '12+300', pviElevation: '100.000',
  gradeIn: '3.0', gradeOut: '-2.5', length: '400', checkStation: '' };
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

// ---- Default: PVI 12+300 at 100.000 m, +3.0% to -2.5%, 400 m.
const def = run();
near(def.bvcStation, 12100, 1e-12, 'BVC station');
near(def.evcStation, 12500, 1e-12, 'EVC station');
near(def.bvcElevation, 94, 1e-12, 'BVC elevation');
near(def.evcElevation, 95, 1e-12, 'EVC elevation');
near(def.algebraicDifference, -5.5, 1e-12, 'A');
near(def.kValue, 400 / 5.5, 1e-12, 'K');
near(def.middleOrdinate, 2.75, 1e-12, 'middle ordinate');
near(def.vertexStation, 12318.181818181818, 1e-12, 'turning point station');
near(def.vertexElevation, 97.27272727272728, 1e-12, 'turning point elevation');
assert.equal(def.headline, '97.273 m');
assert.equal(def.subline, 'Crest at 12+318.182 \u00b7 K 72.7 m/%');
assert.equal(def.bvcStationText, '12+100.000');
assert.equal(def.evcStationText, '12+500.000');
assert.equal(def.kText, '72.7 m/%');
assert.equal(def.aText, '-5.50%');
assert.equal(def.middleOrdinateText, '2.750 m below the PVI');
assert.equal(def.checkElevation, null);

// ---- A station check returns the parabola elevation at that distance.
const checked = run({ checkStation: '12+400' });
near(checked.checkElevation, 96.8125, 1e-12, 'elevation at 12+400');
assert.equal(checked.checkElevationText, '96.813 m');
const atBvc = run({ checkStation: '12+100' });
near(atBvc.checkElevation, 94, 1e-12, 'check at the BVC');
const atEvc = run({ checkStation: '12+500' });
near(atEvc.checkElevation, 95, 1e-12, 'check at the EVC');

// ---- The relations hold across grades, lengths, stations and both units.
for (const unit of ['metric', 'imperial']) {
  for (const g1 of [-25, -8, -2.5, 0, 1.5, 8, 25]) {
    for (const g2 of [-25, -8, -2.5, 0, 1.5, 8, 25]) {
      for (const lengthM of [0.1, 50, 400, 5000]) {
        const length = unit === 'imperial' ? lengthM * FT : lengthM;
        const station = unit === 'imperial' ? (2000 + lengthM * 2) * FT : 2000 + lengthM * 2;
        const elev = unit === 'imperial' ? (100 + lengthM * 0.01) * FT : 100 + lengthM * 0.01;
        const res = C.calculate({
          unit, pviStation: String(station), pviElevation: String(elev),
          gradeIn: String(g1), gradeOut: String(g2), length: String(length), checkStation: ''
        });
        const half = length / 2;
        near(res.bvcStation + half, station, 1e-9, 'PVI is the midpoint');
        near(res.evcStation - res.bvcStation, length, 1e-9, 'length spans BVC to EVC');
        near(res.bvcElevation + (g1 / 100) * half, elev, 1e-9, 'BVC tangent');
        near(res.evcElevation - (g2 / 100) * half, elev, 1e-9, 'EVC tangent');
        near(res.algebraicDifference, g2 - g1, 1e-12, 'A');
        near(res.middleOrdinate, Math.abs(g2 - g1) * length / 800, 1e-9, 'middle ordinate');
        if (g2 === g1) {
          assert.equal(res.kValue, null, 'equal grades have no K');
          assert.equal(res.vertexStation, null, 'equal grades have no turning point');
        } else {
          near(res.kValue * Math.abs(g2 - g1), length, 1e-9, 'K times A');
          const xv = -g1 * length / (g2 - g1);
          if (xv >= 0 && xv <= length) {
            near(res.vertexStation, res.bvcStation + xv, 1e-9, 'turning point station');
            near(res.vertexElevation, res.bvcElevation + (g1 / 100) * xv + ((g2 - g1) * xv * xv) / (200 * length),
              1e-9, 'turning point elevation');
            const crest = g2 - g1 < 0;
            const endpoints = [res.bvcElevation, res.evcElevation];
            for (const e of endpoints) {
              if (crest) assert.ok(res.vertexElevation >= e - 1e-9, 'crest is the high point');
              else assert.ok(res.vertexElevation <= e + 1e-9, 'sag is the low point');
            }
          } else {
            assert.equal(res.vertexStation, null, 'turning point outside the curve');
          }
        }
        const mid = C.calculate({
          unit, pviStation: String(station), pviElevation: String(elev),
          gradeIn: String(g1), gradeOut: String(g2), length: String(length),
          checkStation: String(res.bvcStation + length / 2)
        });
        near(mid.checkElevation, res.bvcElevation + (g1 / 100) * half + ((g2 - g1) * half * half) / (200 * length),
          1e-9, 'mid-curve elevation');
        assert.equal(res.headline, res.vertexElevation === null ? 'No high or low point' : C.elevText(res.vertexElevation, unit),
          'headline is the turning point');
      }
    }
  }
}

// ---- Feet and metres describe the same physical curve.
const metric = run({ pviStation: '12+300', pviElevation: '100', length: '400' });
const imperial = run({ unit: 'imperial', pviStation: String(12300 * FT),
  pviElevation: String(100 * FT), length: String(400 * FT) });
near(imperial.bvcStation / FT, metric.bvcStation, 1e-9, 'BVC station in metres');
near(imperial.evcElevation / FT, metric.evcElevation, 1e-9, 'EVC elevation in metres');
near(imperial.vertexElevation / FT, metric.vertexElevation, 1e-9, 'turning point in metres');
near(imperial.kValue / FT, metric.kValue, 1e-9, 'K in metres per percent');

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
assert.equal(run({ pviElevation: ' 99 ' }).pviElevation, 99);

// ---- Refusals name the field and the limit.
assert.equal(failure({ pviStation: 'abc' }), 'PVI station must be a number or a chainage such as 12+300.');
assert.equal(failure({ pviStation: '12+1200' }), 'The chainage part after the plus sign must be below 1000.');
assert.equal(failure({ unit: 'imperial', pviStation: '1+100' }), 'The chainage part after the plus sign must be below 100.');
assert.equal(failure({ pviElevation: 'high' }), 'Enter the PVI elevation, both grades and the curve length as numbers.');
assert.equal(failure({ gradeIn: '26' }), 'Grades must be between -25 and 25 percent.');
assert.equal(failure({ gradeOut: '-26' }), 'Grades must be between -25 and 25 percent.');
assert.equal(failure({ length: '0' }), 'The curve length must be greater than zero.');
assert.equal(failure({ length: '-5' }), 'The curve length must be greater than zero.');
assert.equal(failure({ pviStation: '600+000', length: '100001' }), 'Keep the curve length at or below 100,000 m (328,084 ft).');
assert.equal(failure({ pviElevation: '9001' }), 'Keep the PVI elevation between -500 and 9,000 m (-1,640 and 29,528 ft).');
assert.equal(failure({ pviElevation: '-501' }), 'Keep the PVI elevation between -500 and 9,000 m (-1,640 and 29,528 ft).');
assert.equal(failure({ pviStation: '100', length: '400' }),
  'The curve must start at or after station 0: move the PVI forward by at least half the curve length.');
assert.equal(failure({ checkStation: '0+800' }), 'The check station must lie between the BVC and the EVC.');
assert.equal(failure({ checkStation: 'later' }), 'Check station must be a number or a chainage such as 12+300.');

// ---- Catalog record: counts, cases and metadata.
assert.equal(catalog.tools.length, 2849, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2588, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Civil & Geotechnical Engineering').length, 70,
  'Civil & Geotechnical Engineering count');
assert.equal(record.category, 'Civil & Geotechnical Engineering');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'moderate');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.method.length > 600, 'method documents the model and limits');
assert.equal(record.sources.length, 2, 'two published sources');
for (const source of record.sources) {
  assert.ok(source.title.length > 20, 'source has a descriptive title');
  assert.ok(/^https:\/\//.test(source.url), 'source URL is absolute');
}
assert.ok(/iowadot\.gov/.test(record.sources[0].url), 'primary standard is the DOT manual');
assert.ok(record.tags.length === new Set(record.tags).size, 'tags are internally unique');
assert.ok(record.aliases.length === new Set(record.aliases).size, 'aliases are internally unique');

const kinds = record.testCases.reduce((acc, item) => {
  acc[item.kind] = (acc[item.kind] || 0) + 1;
  return acc;
}, {});
assert.deepEqual(kinds, { golden: 9, boundary: 9, validation: 14 });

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

console.log('vertical curve calculator: ok');
