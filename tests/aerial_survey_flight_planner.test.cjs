/* Aerial survey flight planner: the GSD, footprint, spacing, interval and photo
   density relations in both unit systems, the refusals, every catalog case and
   the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'aerial-survey-flight-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* aerialplanner-core:start */';
const endMarker = '/* aerialplanner-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = {};
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nthis.C = AerialPlannerCore;', sandbox);
const C = sandbox.C;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const base = { unit: 'metric', sensorWidth: '13.2', focal: '8.8', imageWidth: '5472',
  imageHeight: '3648', altitude: '90', speed: '8', frontOverlap: '75', sideOverlap: '70' };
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

// ---- Default: 13.2 mm sensor, 8.8 mm lens, 5472 px, 90 m, 8 m/s, 75/70.
const def = run();
near(def.footprintWidthM, 135, 1e-12, 'footprint width');
near(def.footprintHeightM, 90, 1e-12, 'footprint height');
near(def.gsdM, 135 / 5472, 1e-12, 'GSD');
near(def.alongSpacingM, 22.5, 1e-12, 'along spacing');
near(def.sideSpacingM, 40.5, 1e-12, 'line spacing');
near(def.intervalS, 22.5 / 8, 1e-12, 'interval');
near(def.effectiveAreaM2, 22.5 * 40.5, 1e-12, 'effective area');
near(def.photosPerHa, 10000 / (22.5 * 40.5), 1e-12, 'photos per hectare');
near(def.photosPerKm2, 1000000 / (22.5 * 40.5), 1e-12, 'photos per km2');
assert.equal(def.headline, '2.47 cm/px');
assert.equal(def.intervalText, '2.8 s');
assert.equal(def.subline, '135 m \u00d7 90 m per photo \u00b7 2.8 s between shots');

// ---- The relations invert cleanly across a parameter sweep.
for (const unit of ['metric', 'imperial']) {
  for (const sensor of [6.3, 13.2, 17.3, 23.5, 36]) {
    for (const focal of [4.5, 8.8, 15, 24, 50]) {
      for (const alt of [1, 30, 90, 400, 2000]) {
        for (const speed of [1, 4, 12, 30]) {
          for (const front of [0, 50, 75, 90]) {
            for (const side of [0, 60, 80]) {
              const altIn = unit === 'imperial' ? String(alt * 3.280839895013123) : String(alt);
              const spdIn = unit === 'imperial' ? String(speed * 2.2369362920544025) : String(speed);
              const res = C.calculate({
                unit, sensorWidth: String(sensor), focal: String(focal), imageWidth: '5472',
                imageHeight: '3648', altitude: altIn, speed: spdIn,
                frontOverlap: String(front), sideOverlap: String(side)
              });
              near(res.altitudeM, alt, 1e-9, 'altitude recovered');
              near(res.speedMs, speed, 1e-9, 'speed recovered');
              near(res.footprintWidthM, alt * sensor / focal, 1e-9, 'footprint width');
              near(res.gsdM * 5472, res.footprintWidthM, 1e-9, 'GSD x image width');
              near(res.footprintHeightM, res.gsdM * 3648, 1e-9, 'footprint height');
              near(res.alongSpacingM, res.footprintHeightM * (1 - front / 100), 1e-9, 'along spacing');
              near(res.sideSpacingM, res.footprintWidthM * (1 - side / 100), 1e-9, 'line spacing');
              near(res.intervalS * res.speedMs, res.alongSpacingM, 1e-9, 'interval x speed');
              near(res.effectiveAreaM2, res.alongSpacingM * res.sideSpacingM, 1e-9, 'effective area');
              near(res.photosPerHa * res.effectiveAreaM2, 10000, 1e-9, 'photos per ha');
              near(res.grossAreaM2, res.footprintWidthM * res.footprintHeightM, 1e-9, 'gross area');
              assert.ok(res.effectiveAreaM2 > 0 && res.intervalS > 0, 'positive outputs');
              assert.ok(res.effectiveAreaM2 <= res.grossAreaM2, 'effective area fits the footprint');
            }
          }
        }
      }
    }
  }
}

// ---- Unit conversions are exact, not an approximation.
const asFeet = run({ unit: 'imperial', altitude: '100', speed: '10' });
const asMetres = run({ altitude: '30.48', speed: '4.4704' });
near(asFeet.altitudeM, 30.48, 1e-12, 'feet to metres');
near(asFeet.speedMs, 4.4704, 1e-12, 'mph to m/s');
near(asFeet.gsdM, asMetres.gsdM, 1e-12, 'same GSD from both unit systems');
near(asFeet.effectiveAreaM2, asMetres.effectiveAreaM2, 1e-12, 'same area from both unit systems');

// ---- Numeric strings, signs and a trailing dot are accepted as typed.
assert.equal(run({ sensorWidth: '13.' }).sensorWidthMm, 13);
assert.equal(run({ focal: '+8.8' }).focalLengthMm, 8.8);
assert.equal(run({ altitude: ' 90 ' }).altitudeM, 90);
assert.equal(run({ imageWidth: '5472.0' }).imageWidthPx, 5472);

// ---- A sub-0.1 s interval is labelled rather than shown as zero.
const fast = run({ altitude: '0.5', speed: '8' });
assert.equal(fast.intervalText, '<0.1 s');
near(fast.intervalS, 0.125 / 8, 1e-12, 'tiny interval');

// ---- Refusals name the field and the limit.
assert.equal(failure({ sensorWidth: 'wide' }), 'Enter the sensor width, focal length and image size as numbers.');
assert.equal(failure({ focal: '' }), 'Enter the sensor width, focal length and image size as numbers.');
assert.equal(failure({ sensorWidth: '0' }), 'Sensor width must be greater than zero.');
assert.equal(failure({ focal: '-5' }), 'Focal length must be greater than zero.');
assert.equal(failure({ imageWidth: '0' }), 'Image width and height must be greater than zero.');
assert.equal(failure({ imageHeight: '3648.5' }), 'Image width and height must be whole numbers of pixels.');
assert.equal(failure({ sensorWidth: '101' }), 'Sensor width must be at or below 100 mm.');
assert.equal(failure({ focal: '2001' }), 'Focal length must be at or below 2000 mm.');
assert.equal(failure({ imageWidth: '100001' }), 'Keep the image dimensions at or below 100,000 px.');
assert.equal(failure({ altitude: '0' }), 'Flight altitude must be greater than zero.');
assert.equal(failure({ speed: 'fast' }), 'Enter the flight altitude and ground speed as numbers.');
assert.equal(failure({ frontOverlap: '96' }), 'Front overlap must be between 0 and 95 percent.');
assert.equal(failure({ sideOverlap: '-1' }), 'Side overlap must be between 0 and 95 percent.');
assert.equal(failure({ altitude: '10001' }), 'Keep the flight altitude at or below 10,000 m (32,808 ft).');
assert.equal(failure({ speed: '101' }), 'Keep the ground speed at or below 100 m/s (224 mph).');

// ---- Catalog record: counts, cases and metadata.
assert.equal(catalog.tools.length, 2865, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2604, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Geography').length, 71,
  'Geography count');
assert.equal(record.category, 'Geography');
assert.equal(record.subcategory, 'Planning');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.method.length > 600);
assert.equal(record.sources.length, 2, 'two published sources');
for (const source of record.sources) {
  assert.ok(source.title.length > 10, 'source has a title');
  assert.ok(/^https:\/\/support\.pix4d\.com\/hc\/en-us\/articles\/\d+$/.test(source.url), 'source URL');
}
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
assert.ok(html.includes('data-speed-unit'), 'speed label follows the unit select');
assert.ok(html.includes('<option value="one" selected>'), 'the 1-inch preset matches the default sensor width');
assert.ok(html.includes('function syncPreset()'), 'the preset follows the sensor width');
assert.ok(!/https?:\/\//.test(html), 'no external request from the page');

console.log('aerial survey flight planner: ok');
