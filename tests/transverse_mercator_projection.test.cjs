/* Regression checks for the transverse Mercator page: the catalogued cases,
   two published Ordnance Survey worked examples, the PROJ Gauss-Kruger and
   Gauss-Boaga examples, an independent Snyder-series projection, scale and
   convergence checks, round trips over seeded parameter sets, the refusals,
   and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'transverse-mercator-projection';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* tm-core:start */');
const end = html.indexOf('/* tm-core:end */');
assert.ok(start > -1 && end > start, 'transverse Mercator core markers missing');
const core = html.slice(start, html.indexOf('*/', end) + 2);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = TransverseCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.listed, true);
assert.equal(record.category, 'Geography');
assert.equal(record.subcategory, 'Coordinates');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.sources.length, 4, 'PROJ, Snyder, Ordnance Survey and Wikipedia are cited');
for (const source of record.sources) assert.ok(/^https:\/\//.test(source.url), 'sources carry https urls');

const run = (mode, input) => (mode === 'forward' ? C.forward(input) : C.inverse(input));
const failure = (mode, input) => {
  try {
    run(mode, input);
  } catch (error) {
    return error.message;
  }
  return null;
};

// ---- the catalogued cases, replayed against the page core -------------------
assert.ok(record.testCases.length >= 30, 'the record carries at least thirty cases');
const kinds = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of record.testCases) {
  kinds[testCase.kind] += 1;
  const mode = testCase.input.mode;
  if (testCase.expectedError) {
    assert.equal(failure(mode, testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const result = run(mode, testCase.input);
  const expected = testCase.expected;
  if (mode === 'forward') {
    assert.ok(Math.abs(result.easting - expected.easting) < 1e-3, testCase.name + ' easting');
    assert.ok(Math.abs(result.northing - expected.northing) < 1e-3, testCase.name + ' northing');
    assert.ok(Math.abs(result.latitude - Number(testCase.input.latitude)) < 1e-12, testCase.name + ' latitude echo');
    assert.ok(Math.abs(result.longitude - Number(testCase.input.longitude)) < 1e-12, testCase.name + ' longitude echo');
  } else {
    assert.ok(Math.abs(result.latitude - expected.latitude) < 1e-7, testCase.name + ' latitude');
    assert.ok(Math.abs(result.longitude - expected.longitude) < 1e-7, testCase.name + ' longitude');
    assert.ok(Math.abs(result.easting - expected.easting) < 1e-3, testCase.name + ' easting echo');
    assert.ok(Math.abs(result.northing - expected.northing) < 1e-3, testCase.name + ' northing echo');
  }
  assert.ok(Math.abs(result.scaleFactor - expected.scaleFactor) < 1e-8, testCase.name + ' scale factor');
  assert.ok(Math.abs(result.convergence - expected.convergence) < 1e-6, testCase.name + ' convergence');
  assert.ok(Math.abs(result.deltaLongitude - expected.deltaLongitude) < 1e-6, testCase.name + ' delta longitude');
  assert.equal(result.band, expected.band, testCase.name + ' band');
}
assert.ok(kinds.golden >= 10 && kinds.boundary >= 5 && kinds.validation >= 12, 'the case mix is kept');

// ---- published vectors, checked against their printed values ---------------
const OSGB = { ellipsoid: 'airy1830', lat0: '49', lon0: '-2', k0: '0.9996012717', fe: '400000', fn: '-100000' };
const osgbOne = C.forward(Object.assign({}, OSGB, { latitude: '52.6575703', longitude: '1.7179216' }));
assert.ok(Math.abs(osgbOne.easting - 651409.903) < 0.005, 'Ordnance Survey worked example easting');
assert.ok(Math.abs(osgbOne.northing - 313177.270) < 0.005, 'Ordnance Survey worked example northing');
const osgbTwo = C.forward(Object.assign({}, OSGB, { latitude: '53.6117492', longitude: '-1.6629282' }));
assert.ok(Math.abs(osgbTwo.easting - 422297.792) < 0.005, 'second National Grid easting');
assert.ok(Math.abs(osgbTwo.northing - 412878.741) < 0.005, 'second National Grid northing');
const osgbBack = C.inverse(Object.assign({}, OSGB, { easting: '651409.903', northing: '313177.270' }));
assert.ok(Math.abs(osgbBack.latitude - 52.6575703) < 5e-7, 'National Grid inverse latitude');
assert.ok(Math.abs(osgbBack.longitude - 1.7179216) < 5e-7, 'National Grid inverse longitude');

const GERMANY = { ellipsoid: 'bessel1841', lat0: '0', lon0: '9', k0: '1', fe: '3500000', fn: '0' };
const germany = C.forward(Object.assign({}, GERMANY, { latitude: '51', longitude: '9' }));
assert.ok(Math.abs(germany.easting - 3500000) < 0.01, 'PROJ Gauss-Kruger easting');
assert.ok(Math.abs(germany.northing - 5651505.56) < 0.01, 'PROJ Gauss-Kruger northing');
const ITALY = { ellipsoid: 'intl1924', lat0: '0', lon0: '15', k0: '0.9996', fe: '2520000', fn: '0' };
const italy = C.forward(Object.assign({}, ITALY, { latitude: '42', longitude: '15' }));
assert.ok(Math.abs(italy.easting - 2520000) < 0.01, 'PROJ Gauss-Boaga easting');
assert.ok(Math.abs(italy.northing - 4649858.60) < 0.01, 'PROJ Gauss-Boaga northing');

// ---- an independent forward projection: Snyder's series --------------------
const DEG = Math.PI / 180;
function snyderForward(set, latitude, longitude) {
  const ellipsoid = C.ELLIPSOIDS[set.ellipsoid];
  const f = ellipsoid.invF ? 1 / ellipsoid.invF : 0;
  const e2 = f * (2 - f);
  const ep2 = e2 / (1 - e2);
  const a = ellipsoid.a;
  const meridian = (phi) => a * ((1 - e2 / 4 - 3 * e2 * e2 / 64 - 5 * Math.pow(e2, 3) / 256) * phi
    - (3 * e2 / 8 + 3 * e2 * e2 / 32 + 45 * Math.pow(e2, 3) / 1024) * Math.sin(2 * phi)
    + (15 * e2 * e2 / 256 + 45 * Math.pow(e2, 3) / 1024) * Math.sin(4 * phi)
    - (35 * Math.pow(e2, 3) / 3072) * Math.sin(6 * phi));
  const phi = latitude * DEG;
  const delta = (longitude - Number(set.lon0)) * DEG;
  const nu = a / Math.sqrt(1 - e2 * Math.sin(phi) * Math.sin(phi));
  const T = Math.tan(phi) * Math.tan(phi);
  const Cc = ep2 * Math.cos(phi) * Math.cos(phi);
  const A = Math.cos(phi) * delta;
  const x = Number(set.k0) * nu * (A + (1 - T + Cc) * Math.pow(A, 3) / 6
    + (5 - 18 * T + T * T + 72 * Cc - 58 * ep2) * Math.pow(A, 5) / 120);
  const y = Number(set.k0) * (meridian(phi) - meridian(Number(set.lat0) * DEG)
    + nu * Math.tan(phi) * (A * A / 2 + (5 - T + 9 * Cc + 4 * Cc * Cc) * Math.pow(A, 4) / 24
      + (61 - 58 * T + T * T + 600 * Cc - 330 * ep2) * Math.pow(A, 6) / 720));
  return { easting: Number(set.fe) + x, northing: Number(set.fn) + y };
}
const independentSets = [
  { ellipsoid: 'wgs84', lat0: '0', lon0: '3', k0: '0.9996', fe: '500000', fn: '0' },
  OSGB,
  GERMANY,
  { ellipsoid: 'grs80', lat0: '0', lon0: '-75', k0: '0.9996', fe: '500000', fn: '0' },
  { ellipsoid: 'clarke1866', lat0: '23', lon0: '-96', k0: '1', fe: '0', fn: '0' }
];
let independentChecks = 0;
for (const set of independentSets) {
  for (const latitude of ['-40', '-12', '0', '17.5', '35', '52.6575703', '70']) {
    for (const offset of [-3.4, -1.2, 0, 0.8, 3.4]) {
      if (set.ellipsoid === 'airy1830' && Math.abs(offset) > 3.4) continue;
      const longitude = Number(set.lon0) + offset;
      const result = C.forward(Object.assign({}, set, { latitude, longitude: String(longitude) }));
      const expected = snyderForward(set, Number(latitude), longitude);
      assert.ok(Math.abs(result.easting - expected.easting) < 0.002,
        'Snyder easting at ' + latitude + '/' + longitude + ' on ' + set.ellipsoid);
      assert.ok(Math.abs(result.northing - expected.northing) < 0.002,
        'Snyder northing at ' + latitude + '/' + longitude + ' on ' + set.ellipsoid);
      independentChecks += 1;
    }
  }
}

// ---- the defining properties of the grid -----------------------------------
const UTM31 = { ellipsoid: 'wgs84', lat0: '0', lon0: '3', k0: '0.9996', fe: '500000', fn: '0' };
for (const latitude of ['-60', '-1', '0', '23.4', '48.8584', '75']) {
  const onMeridian = C.forward(Object.assign({}, UTM31, { latitude, longitude: '3' }));
  assert.equal(onMeridian.easting, 500000, 'central meridian easting at ' + latitude);
  if (Number(latitude) !== 0) {
    assert.equal(Math.sign(onMeridian.northing), Math.sign(Number(latitude)), 'northing sign is the hemisphere at ' + latitude);
  } else {
    assert.ok(Math.abs(onMeridian.northing) < 1e-9, 'the equator projects to the false northing');
  }
  assert.ok(Math.abs(onMeridian.convergence) < 1e-9, 'central meridian convergence at ' + latitude);
  assert.ok(Math.abs(onMeridian.scaleFactor - 0.9996) < 1e-9, 'central meridian scale at ' + latitude);
}
const atOrigin = C.forward(Object.assign({}, OSGB, { latitude: '49', longitude: '-2' }));
assert.ok(Math.abs(atOrigin.easting - 400000) < 1e-6, 'the origin carries the false easting');
assert.ok(Math.abs(atOrigin.northing + 100000) < 1e-6, 'the origin carries the false northing');
for (const offset of ['0.5', '1', '2', '3.4']) {
  const east = C.forward(Object.assign({}, UTM31, { latitude: '45', longitude: String(3 + Number(offset)) }));
  const west = C.forward(Object.assign({}, UTM31, { latitude: '45', longitude: String(3 - Number(offset)) }));
  assert.ok(Math.abs(east.easting - 500000 + (west.easting - 500000)) < 1e-6, 'eastings mirror about the meridian');
  assert.ok(Math.abs(east.northing - west.northing) < 1e-6, 'northings agree either side of the meridian');
  assert.ok(Math.abs(east.convergence + west.convergence) < 1e-8, 'convergence mirrors about the meridian');
  assert.ok(east.scaleFactor > 0.9996 && east.scaleFactor > 0, 'scale grows away from the meridian');
}
const near = C.forward(Object.assign({}, UTM31, { latitude: '45', longitude: '3.5' }));
const far = C.forward(Object.assign({}, UTM31, { latitude: '45', longitude: '4' }));
assert.ok(far.scaleFactor > near.scaleFactor, 'the scale keeps growing with distance');
const north = C.forward(Object.assign({}, UTM31, { latitude: '45', longitude: '3' }));
const south = C.forward(Object.assign({}, UTM31, { latitude: '-45', longitude: '3' }));
assert.ok(south.northing < 0 && Math.abs(south.northing + north.northing) < 1e-6, 'the grid is symmetric about the equator');

// the reported scale must be the scale the projection actually applies
const analyticScale = (latitude, offset) => {
  const f = 1 / 298.257223563;
  const e2 = f * (2 - f);
  const ep2 = e2 / (1 - e2);
  const phi = Number(latitude) * DEG;
  const A = offset * DEG * Math.cos(phi);
  const T = Math.tan(phi) * Math.tan(phi);
  const Cc = ep2 * Math.cos(phi) * Math.cos(phi);
  return 0.9996 * (1 + (1 + Cc) * A * A / 2 + (5 - 4 * T + 42 * Cc + 13 * Cc * Cc - 28 * ep2) * Math.pow(A, 4) / 24
    + (61 - 148 * T + 16 * T * T) * Math.pow(A, 6) / 720);
};
for (const latitude of ['-35', '0', '22', '48.8584', '66']) {
  for (const offset of ['0.25', '1', '2.5', '3.5']) {
    const point = C.forward(Object.assign({}, UTM31, { latitude, longitude: String(3 + Number(offset)) }));
    assert.ok(Math.abs(point.scaleFactor - analyticScale(latitude, Number(offset))) < 2e-8,
      'scale matches the analytic series at ' + latitude + '/' + offset);
  }
}

// ---- round trips over seeded parameter sets --------------------------------
function mulberry(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry(6709);
const sets = [
  UTM31,
  OSGB,
  GERMANY,
  ITALY,
  { ellipsoid: 'grs80', lat0: '0', lon0: '-75', k0: '0.9992', fe: '1000000', fn: '1000000' },
  { ellipsoid: 'clarke1866', lat0: '0', lon0: '15', k0: '0.9996', fe: '500000', fn: '10000000' },
  { ellipsoid: 'sphere', lat0: '0', lon0: '0', k0: '1', fe: '0', fn: '0' }
];
let roundTrips = 0;
for (const set of sets) {
  for (let index = 0; index < 40; index += 1) {
    const latitude = (Number(set.lat0) + (rand() - 0.5) * 70).toFixed(8);
    const longitude = (Number(set.lon0) + (rand() - 0.5) * 7).toFixed(8);
    const forward = C.forward(Object.assign({}, set, { latitude, longitude }));
    assert.ok(Number.isFinite(forward.easting) && Number.isFinite(forward.northing), 'finite grid ' + latitude);
    const back = C.inverse(Object.assign({}, set, {
      easting: String(forward.easting), northing: String(forward.northing)
    }));
    assert.ok(Math.abs(back.latitude - Number(latitude)) < 1e-7, 'latitude round trip ' + latitude);
    assert.ok(Math.abs(back.longitude - Number(longitude)) < 1e-7, 'longitude round trip ' + longitude);
    assert.ok(Math.abs(back.scaleFactor - forward.scaleFactor) < 1e-7, 'scale factor round trip');
    roundTrips += 1;
  }
}

// ---- refusals --------------------------------------------------------------
const refusals = [
  [{ lat0: '', latitude: '45', longitude: '5' }, 'Enter the latitude of origin.'],
  [{ lon0: '', latitude: '45', longitude: '5' }, 'Enter the central meridian.'],
  [{ k0: '', latitude: '45', longitude: '5' }, 'Enter the scale factor.'],
  [{ fe: '', latitude: '45', longitude: '5' }, 'Enter the false easting.'],
  [{ fn: '', latitude: '45', longitude: '5' }, 'Enter the false northing.'],
  [{ latitude: '', longitude: '5' }, 'Enter the point latitude.'],
  [{ latitude: '45', longitude: '' }, 'Enter the point longitude.'],
  [{ lat0: '90', latitude: '45', longitude: '5' }, 'Latitude of origin must be between -89.999 and 89.999 degrees.'],
  [{ latitude: '-90', longitude: '5' }, 'Point latitude must be between -89.999 and 89.999 degrees.'],
  [{ latitude: '45', longitude: '181' }, 'Point longitude must be between -180 and 180 degrees.'],
  [{ latitude: '1e2', longitude: '5' }, 'Point latitude must be a number.'],
  [{ latitude: '45.6.7', longitude: '5' }, 'Point latitude must be a number.'],
  [{ latitude: '--45', longitude: '5' }, 'Point latitude must be a number.'],
  [{ k0: '0', latitude: '45', longitude: '5' }, 'Scale factor must be greater than 0.'],
  [{ k0: '-1', latitude: '45', longitude: '5' }, 'Scale factor must be greater than 0.'],
  [{ k0: '101', latitude: '45', longitude: '5' }, 'Scale factor must be 100 or less.'],
  [{ k0: 'abc', latitude: '45', longitude: '5' }, 'Scale factor must be a number.'],
  [{ fe: '10000000000', latitude: '45', longitude: '5' }, 'False easting must be within 1,000,000,000 metres of zero.'],
  [{ ellipsoid: 'mars', latitude: '45', longitude: '5' }, 'Choose one of the listed ellipsoids.'],
  [{ latitude: '45', longitude: '93' }, 'This point is 90 degrees or more from the central meridian, where the grid runs to infinity.']
];
for (const [extra, message] of refusals) {
  assert.equal(failure('forward', Object.assign({}, UTM31, extra)), message, 'refusal: ' + message);
}
assert.ok(failure('inverse', Object.assign({}, UTM31, { easting: '', northing: '0' })) === 'Enter the easting.');
assert.ok(failure('inverse', Object.assign({}, UTM31, { easting: '0', northing: 'x' })) === 'Northing must be a number.');
assert.ok(failure('inverse', Object.assign({}, UTM31, { easting: '100000000', northing: '0' }))
  === 'This grid position lies outside the projection\'s range.');
assert.ok(failure('inverse', Object.assign({}, UTM31, { easting: '0', northing: '20000000' }))
  === 'This grid position lies outside the projection\'s range.');

// ---- accepted input conventions -------------------------------------------
const straight = C.forward(Object.assign({}, UTM31, { latitude: '48.8584', longitude: '2.2945' }));
const comma = C.forward(Object.assign({}, UTM31, { latitude: '48,8584', longitude: '2,2945' }));
assert.ok(Math.abs(comma.easting - straight.easting) < 1e-9, 'decimal commas are accepted');
const plusSign = C.forward(Object.assign({}, UTM31, { latitude: '+48.8584', longitude: '+2.2945' }));
assert.ok(Math.abs(plusSign.northing - straight.northing) < 1e-9, 'a leading plus sign is accepted');
const spaced = C.forward(Object.assign({}, UTM31, { latitude: ' 48.8584 ', longitude: ' 2.2945 ' }));
assert.ok(Math.abs(spaced.easting - straight.easting) < 1e-9, 'surrounding spaces are ignored');
assert.ok(failure('forward', Object.assign({}, UTM31, { latitude: '45', longitude: '-177' }))
  === 'This point is 90 degrees or more from the central meridian, where the grid runs to infinity.',
  'a longitude on the far side of the cylinder is refused');

// ---- page contract ---------------------------------------------------------
assert.ok(html.includes('<html lang="en">'));
assert.equal((html.match(/<h1[ >]/g) || []).length, 1, 'exactly one h1');
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'no inline event handlers');
assert.ok(!/(?:src|href)=\"https?:/.test(html), 'no off-site asset references');
assert.ok(!/\bfetch\s*\(|XMLHttpRequest|localStorage|sessionStorage/.test(html.slice(html.indexOf('/* tm-core:end */'))),
  'no network or storage calls in the page script');
const ids = Array.from(html.matchAll(/\bid="([^"]+)"/g), (match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'ids are unique');
for (const id of ['ellipsoid', 'lat0', 'lon0', 'k0', 'fe', 'fn', 'point-a', 'point-b',
  'projection-form', 'projection-err', 'projection-out', 'run', 'reset', 'mode-forward', 'mode-inverse', 'method']) {
  assert.ok(ids.includes(id), 'missing control #' + id);
}
for (const forId of ['ellipsoid', 'lat0', 'lon0', 'k0', 'fe', 'fn', 'point-a', 'point-b']) {
  assert.ok(new RegExp('for="' + forId + '"').test(html), 'control #' + forId + ' is labelled');
}
assert.ok(html.includes('aria-pressed'), 'the direction buttons expose their state');
assert.ok(html.includes('aria-live'), 'the result region is announced');
assert.ok(/<select[^>]*id="ellipsoid"/.test(html), 'the ellipsoid is a select');
assert.ok(html.includes('/assets/theme-init.js') && html.includes('/assets/app.js'), 'the shared shell is loaded');
assert.ok(!/https?:\/\//.test(html.replace(/<meta name="description"[^>]*>/g, '')), 'no external links in the page body');

console.log('transverse-mercator-projection: ' + record.testCases.length + ' catalog cases, ' +
  independentChecks + ' independent Snyder points, ' + roundTrips + ' round trips, ' +
  (refusals.length + 4) + ' refusals, page contract — all green');
