/* Regression checks for the Helmert core, its catalog cases and the page's
   offline, no-storage contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'helmert-datum-transformation';
const file = path.join(root, 'frontend/tools', slug, 'index.html');
const html = fs.readFileSync(file, 'utf8');
const start = html.indexOf('/* helmert-core:start */');
const end = html.indexOf('/* helmert-core:end */');
assert.ok(start > -1 && end > start, 'helmert core markers missing');
const core = html.slice(start, end + '/* helmert-core:end */'.length);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = HelmertCore;', sandbox);
const T = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(T.calculate(input));
const failure = (input) => {
  try {
    run(input);
  } catch (error) {
    return error.message;
  }
  return null;
};
const failureField = (input) => {
  try {
    run(input);
  } catch (error) {
    return error.field;
  }
  return null;
};
const roundHalfUp = (value, places) => {
  const factor = 10 ** places;
  return Math.floor(value * factor + 0.5) / factor + 0;
};

const OS = {
  dx: '-446.448', dy: '125.157', dz: '-542.060',
  rx: '-0.1502', ry: '-0.2470', rz: '-0.8421', scale: '20.4894',
};
const osgb36 = { fromEllipsoid: 'wgs84', toEllipsoid: 'airy1830', mode: 'ecef', convention: 'position-vector', ...OS };
const example = { ...osgb36, x: '3790644.900', y: '-110149.210', z: '5111482.970' };
const zeros = { dx: '0', dy: '0', dz: '0', rx: '0', ry: '0', rz: '0', scale: '0' };

// ---- Documented surface ---------------------------------------------------
assert.deepEqual(Object.keys(T.ELLIPSOIDS).sort(),
  ['airy1830', 'bessel1841', 'clarke1866', 'clarke1880', 'grs80', 'intl1924', 'krassovsky1940', 'wgs84']);
for (const [key, ellipsoid] of Object.entries(T.ELLIPSOIDS)) {
  assert.ok(ellipsoid.name && ellipsoid.name.length > 3, `${key} is named`);
  assert.ok(ellipsoid.a > 6.3e6 && ellipsoid.a < 6.4e6, `${key} has a plausible semi-major axis`);
  assert.ok(ellipsoid.invF > 290 && ellipsoid.invF < 300, `${key} has a plausible inverse flattening`);
}
assert.deepEqual(Object.keys(T.CONVENTIONS).sort(), ['coordinate-frame', 'position-vector']);
assert.ok(/EPSG 9606/.test(T.CONVENTIONS['position-vector'].label), 'position vector is EPSG 9606');
assert.ok(/EPSG 9607/.test(T.CONVENTIONS['coordinate-frame'].label), 'coordinate frame is EPSG 9607');
assert.ok(Object.prototype.hasOwnProperty.call(T.PRESETS, ''), 'a custom preset exists');
const preset = T.PRESETS.osgb36;
assert.equal(preset.fromEllipsoid, 'wgs84');
assert.equal(preset.toEllipsoid, 'airy1830');
assert.equal(preset.convention, 'position-vector');
for (const [key, value] of Object.entries({ dx: -446.448, dy: 125.157, dz: -542.06, rx: -0.1502, ry: -0.247, rz: -0.8421, scale: 20.4894 })) {
  assert.equal(preset[key], value, `preset ${key}`);
}

// ---- An independent model -------------------------------------------------
// Its own ellipsoid constants, its own 3x3 matrix multiplication instead of
// the page's expanded terms, and a closed-form (Bowring) inverse instead of
// the page's iteration, so the page is never checked against a copy of itself.
const ELLIPSOIDS = {
  wgs84: [6378137, 298.257223563],
  grs80: [6378137, 298.257222101],
  airy1830: [6377563.396, 299.3249646],
  bessel1841: [6377397.155, 299.1528128],
  clarke1866: [6378206.4, 294.9786982],
  clarke1880: [6378249.145, 293.465],
  intl1924: [6378388, 297],
  krassovsky1940: [6378245, 298.3],
};
const flattening = (ell) => 1 / ell[1];
const toXyz = (lat, lon, height, ell) => {
  const f = flattening(ell);
  const e2 = f * (2 - f);
  const phi = (lat * Math.PI) / 180;
  const lambda = (lon * Math.PI) / 180;
  const N = ell[0] / Math.sqrt(1 - e2 * Math.sin(phi) ** 2);
  return [
    (N + height) * Math.cos(phi) * Math.cos(lambda),
    (N + height) * Math.cos(phi) * Math.sin(lambda),
    (N * (1 - e2) + height) * Math.sin(phi),
  ];
};
const toGeo = ([x, y, z], ell) => {
  const f = flattening(ell);
  const e2 = f * (2 - f);
  const b = ell[0] * (1 - f);
  const ep2 = (ell[0] * ell[0] - b * b) / (b * b);
  const p = Math.hypot(x, y);
  if (p === 0) return [z >= 0 ? 90 : -90, 0, Math.abs(z) - b];
  const theta = Math.atan2(ell[0] * z, b * p);
  const lat = Math.atan2(z + ep2 * b * Math.sin(theta) ** 3, p - e2 * ell[0] * Math.cos(theta) ** 3);
  const lon = Math.atan2(y, x);
  const N = ell[0] / Math.sqrt(1 - e2 * Math.sin(lat) ** 2);
  return [(lat * 180) / Math.PI, (lon * 180) / Math.PI, p / Math.cos(lat) - N];
};
const shift = ([x, y, z], params) => {
  const k = 1 + params.scale * 1e-6;
  const sign = params.convention === 'coordinate-frame' ? -1 : 1;
  const arcsec = Math.PI / 648000;
  const rx = params.rx * arcsec * sign;
  const ry = params.ry * arcsec * sign;
  const rz = params.rz * arcsec * sign;
  const matrix = [
    [1, -rz, ry],
    [rz, 1, -rx],
    [-ry, rx, 1],
  ].map((row) => row.map((value) => value * k));
  return [
    matrix[0][0] * x + matrix[0][1] * y + matrix[0][2] * z + params.dx,
    matrix[1][0] * x + matrix[1][1] * y + matrix[1][2] * z + params.dy,
    matrix[2][0] * x + matrix[2][1] * y + matrix[2][2] * z + params.dz,
  ];
};
const model = (input) => {
  const from = ELLIPSOIDS[input.fromEllipsoid];
  const to = ELLIPSOIDS[input.toEllipsoid];
  const source = input.mode === 'geodetic'
    ? toXyz(Number(input.lat), Number(input.lon), Number(input.height), from)
    : [Number(input.x), Number(input.y), Number(input.z)];
  const params = {
    dx: Number(input.dx), dy: Number(input.dy), dz: Number(input.dz),
    rx: Number(input.rx), ry: Number(input.ry), rz: Number(input.rz),
    scale: Number(input.scale),
    convention: input.convention,
  };
  const target = shift(source, params);
  const geo = toGeo(target, to);
  return {
    targetX: roundHalfUp(target[0], 3),
    targetY: roundHalfUp(target[1], 3),
    targetZ: roundHalfUp(target[2], 3),
    lat: roundHalfUp(geo[0], 8),
    lon: roundHalfUp(geo[1], 8),
    height: roundHalfUp(geo[2], 3),
    shiftMetres: roundHalfUp(Math.hypot(target[0] - source[0], target[1] - source[1], target[2] - source[2]), 3),
  };
};

let sweeps = 0;
const POINTS = [
  [51.4779, -0.0015, 45],
  [53.611990357, -1.664442226, 299.8],
  [0, 0, 0],
  [-33.9, 18.4, 1200],
  [70, -140, -50],
];
const PARAMETERS = [
  { ...OS, convention: 'position-vector' },
  { ...OS, convention: 'coordinate-frame' },
  { dx: '10', dy: '-20', dz: '30', rx: '0.5', ry: '-0.5', rz: '1', scale: '-5', convention: 'position-vector' },
];
for (const [fromKey, toKey] of [['wgs84', 'airy1830'], ['wgs84', 'bessel1841'], ['intl1924', 'wgs84'], ['clarke1866', 'grs80'], ['krassovsky1940', 'wgs84']]) {
  for (const point of POINTS) {
    for (const params of PARAMETERS) {
      const input = {
        fromEllipsoid: fromKey, toEllipsoid: toKey, mode: 'geodetic',
        lat: String(point[0]), lon: String(point[1]), height: String(point[2]),
        dx: params.dx, dy: params.dy, dz: params.dz,
        rx: params.rx, ry: params.ry, rz: params.rz, scale: params.scale,
        convention: params.convention,
      };
      const want = model(input);
      const got = run(input);
      for (const key of Object.keys(want)) {
        assert.equal(got[key], want[key], `${fromKey}->${toKey} ${point} ${params.convention} ${key}`);
      }
      sweeps += 1;
    }
  }
}

// ---- The published worked example ----------------------------------------
// Ordnance Survey, annex D: ETRS89 to OSGB36, position vector convention.
const os = run(example);
assert.equal(os.targetX, 3790269.549, 'OS X');
assert.equal(os.targetY, -110038.064, 'OS Y');
assert.equal(os.targetZ, 5111050.261, 'OS Z');
assert.equal(os.lat, 53.61174923, 'OS latitude');
assert.equal(os.lon, -1.66292823, 'OS longitude');
assert.equal(os.height, 249.95, 'OS height');
assert.equal(os.shiftMetres, 583.506, 'OS shift');
assert.equal(os.scalePpm, 20.4894, 'OS scale');
assert.equal(os.rotationsArcSeconds, 0.8903, 'OS rotation total');
assert.equal(os.fromEllipsoid, 'WGS 84');
assert.equal(os.toEllipsoid, 'Airy 1830');
assert.equal(os.conventionLabel, 'Position vector (EPSG 9606)');

// ---- Behaviour that must hold whatever the numbers -----------------------
// The two conventions differ by the sign of every rotation, nothing else.
const flipped = run({ ...example, convention: 'coordinate-frame' });
const negated = run({
  ...example,
  convention: 'position-vector',
  rx: '0.1502', ry: '0.2470', rz: '0.8421',
});
assert.equal(flipped.targetX, negated.targetX, 'coordinate frame flips X rotation');
assert.equal(flipped.targetY, negated.targetY, 'coordinate frame flips Y rotation');
assert.equal(flipped.targetZ, negated.targetZ, 'coordinate frame flips Z rotation');
assert.notEqual(flipped.targetX, os.targetX, 'the conventions really differ');

// Zero parameters are the identity, exactly.
const identity = run({ ...example, ...zeros, toEllipsoid: 'wgs84' });
assert.equal(identity.targetX, 3790644.9);
assert.equal(identity.targetY, -110149.21);
assert.equal(identity.targetZ, 5111482.97);
assert.equal(identity.shiftMetres, 0);
assert.equal(identity.lat, 53.61199036);
assert.equal(identity.lon, -1.66444223);
assert.equal(identity.height, 299.8);

// A translation alone moves the point by exactly that translation.
const translated = run({ ...example, ...zeros, dx: '100', toEllipsoid: 'wgs84' });
assert.equal(translated.targetX, 3790744.9);
assert.equal(translated.targetY, -110149.21);
assert.equal(translated.shiftMetres, 100);

// Scale alone multiplies the geocentric radius.
const scaled = run({ ...example, ...zeros, scale: '20.4894', toEllipsoid: 'wgs84' });
const k = 1 + 20.4894e-6;
assert.equal(scaled.targetX, roundHalfUp(3790644.9 * k, 3));
assert.equal(scaled.scaleFactor, 1.0000204894);

// Geodetic in and Cartesian in reach the same point.
const cartesian = run(example);
const geodetic = run({ ...example, mode: 'geodetic', lat: '53.611990357', lon: '-1.664442226', height: '299.800' });
assert.deepEqual(geodetic, { ...cartesian, mode: 'geodetic', notes: geodetic.notes });
assert.ok(geodetic.notes.some((note) => /converted to Cartesian coordinates on WGS 84/.test(note)),
  'geodetic input says it was converted');

// A round trip through Cartesian and back returns the same geodetic point.
for (const [lat, lon, height, key] of [[51.4779, -0.0015, 45, 'wgs84'], [-33.9, 18.4, 1200, 'bessel1841'], [70, 179.9, 100000, 'airy1830']]) {
  const xyz = T.toEcef(lat, lon, height, key);
  const back = T.fromEcef(xyz.x, xyz.y, xyz.z, key);
  assert.ok(Math.abs(back.lat - lat) < 1e-9, `round trip latitude ${key}`);
  assert.ok(Math.abs(back.lon - lon) < 1e-9, `round trip longitude ${key}`);
  assert.ok(Math.abs(back.height - height) < 1e-6, `round trip height ${key}`);
}

// The poles have no longitude and the height is measured from the pole radius.
for (const sign of [1, -1]) {
  const pole = run({ ...example, ...zeros, mode: 'geodetic', lat: String(90 * sign), lon: '0', height: '0', toEllipsoid: 'wgs84' });
  assert.equal(pole.lat, 90 * sign, 'pole latitude');
  assert.equal(pole.lon, 0, 'pole longitude');
  assert.equal(pole.height, 0, 'pole height');
  assert.equal(pole.targetZ, roundHalfUp(6356752.314245 * sign, 3), 'pole Z');
}

// The target ellipsoid decides the height: the same point keeps its height only
// on the ellipsoid it was measured on.
const onWgs84 = run({ ...example, ...zeros, toEllipsoid: 'wgs84', mode: 'geodetic', lat: '53.611990357', lon: '-1.664442226', height: '1000' });
const onBessel = run({ ...example, ...zeros, toEllipsoid: 'bessel1841', mode: 'geodetic', lat: '53.611990357', lon: '-1.664442226', height: '1000' });
assert.equal(onWgs84.height, 1000, 'the same ellipsoid returns the same height');
assert.ok(Math.abs(onBessel.height - 1000) > 100, 'another ellipsoid changes the height');

// The linearisation warning appears only past 60 arc-seconds.
assert.ok(!os.notes.some((note) => /far beyond/.test(note)), 'the published case is inside the linearised range');
const steep = run({ ...example, rx: '3600', ry: '-3600', rz: '3600', dx: '0', dy: '0', dz: '0', scale: '0' });
assert.ok(steep.notes.some((note) => /far beyond/.test(note)), 'large rotations are flagged');
assert.ok(steep.notes.some((note) => /above the Airy 1830 ellipsoid/.test(note)), 'the height is ellipsoidal');

// ---- Refusals name the field and the rule --------------------------------
assert.equal(failure({ ...example, fromEllipsoid: 'nad27' }), 'Choose a source ellipsoid from the list.');
assert.equal(failureField({ ...example, fromEllipsoid: 'nad27' }), 'from-ellipsoid');
assert.equal(failure({ ...example, toEllipsoid: '' }), 'Choose a target ellipsoid from the list.');
assert.equal(failureField({ ...example, toEllipsoid: '' }), 'to-ellipsoid');
assert.equal(failure({ ...example, mode: 'polar' }), 'Choose whether the coordinate is latitude and longitude or Cartesian X, Y, Z.');
assert.equal(failureField({ ...example, mode: 'polar' }), 'mode');
assert.equal(failure({ ...example, convention: '' }), 'Choose a rotation convention from the list.');
assert.equal(failureField({ ...example, convention: '' }), 'convention');
assert.equal(failure({ ...example, mode: 'geodetic', lat: '', lon: '0', height: '0' }), 'Latitude is required.');
assert.equal(failureField({ ...example, mode: 'geodetic', lat: '', lon: '0', height: '0' }), 'lat');
assert.equal(failure({ ...example, mode: 'geodetic', lat: '91', lon: '0', height: '0' }), 'Latitude must be between -90 and 90 degrees.');
assert.equal(failure({ ...example, mode: 'geodetic', lat: '0', lon: '-180.5', height: '0' }), 'Longitude must be between -180 and 180 degrees.');
assert.equal(failure({ ...example, mode: 'geodetic', lat: '0', lon: '0', height: '-15001' }), 'Ellipsoid height must be between -15000 and 100000 metres.');
assert.equal(failure({ ...example, x: '10000001' }), 'X must be between -10000000 and 10000000 metres.');
assert.equal(failure({ ...example, dx: '100001' }), 'The X translation must be between -100000 and 100000 metres.');
assert.equal(failure({ ...example, rz: '3600.1' }), 'The Z rotation must be between -3600 and 3600 arc-seconds.');
assert.equal(failure({ ...example, scale: '1000.5' }), 'The scale correction must be between -1000 and 1000 parts per million.');
assert.equal(failure({ ...example, x: '1e3' }), 'X must be a plain number, without an exponent or unit.');
assert.equal(failure({ ...example, x: '6378137.1234' }), 'X accepts at most 3 decimal places.');
assert.equal(failure({ ...example, x: '  ' }), 'X is required.');
assert.equal(failure({ ...example, mode: 'geodetic', lat: '53.5', lon: '0', height: '1e5' }), 'Ellipsoid height must be a plain number, without an exponent or unit.');
// Ellipsoids are checked before the coordinate, and the mode before the fields.
assert.equal(failure({ ...example, fromEllipsoid: '', mode: 'polar' }), 'Choose a source ellipsoid from the list.');
assert.equal(failure({ ...example, mode: 'polar', x: '' }), 'Choose whether the coordinate is latitude and longitude or Cartesian X, Y, Z.');

// ---- Page contract --------------------------------------------------------
assert.ok(!/https?:\/\//.test(html), 'page references an external URL');
assert.ok(!/localStorage|sessionStorage|indexedDB|fetch\(|XMLHttpRequest|WebSocket/.test(html),
  'page uses storage or network APIs');
assert.ok(!/\son[a-z]+\s*=/i.test(html.replace(/<script[\s\S]*?<\/script>/g, '')), 'page uses inline event handlers');
assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(html), 'page injects markup strings');
assert.ok(!/\beval\(|new Function/.test(html), 'page evaluates strings');
assert.equal((html.match(/<script(?![^>]*\bsrc=)[^>]*>/g) || []).length, 1, 'exactly one inline script');
assert.ok(/<form id="ht-form"/.test(html), 'page has a form');
assert.ok(/type="submit"/.test(html), 'page has a submit button');
assert.ok(/type="button" id="reset"/.test(html), 'page has an explicit reset button');
assert.ok(/role="alert"/.test(html), 'errors are announced as alerts');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/<html lang=/.test(html) && /name="viewport"/.test(html), 'page has language and viewport');
assert.ok(/<h1>Helmert Datum Transformation Calculator<\/h1>/.test(html), 'page has its heading');
assert.ok(/name="description"/.test(html), 'page has a description');
assert.ok(/min-height:44px/.test(html), 'controls keep a 44 px target');
assert.ok(/\[hidden\]\{display:none!important\}/.test(html), 'hidden panels really hide');
assert.ok(/<\/html>\s*$/.test(html), 'page is complete');
for (const control of ['mode', 'preset', 'from-ellipsoid', 'to-ellipsoid', 'convention', 'lat', 'lon', 'height',
  'x', 'y', 'z', 'dx', 'dy', 'dz', 'rx', 'ry', 'rz', 'scale']) {
  assert.ok(new RegExp(`<label for="${control}">`).test(html), `${control} is labelled`);
  assert.ok(new RegExp(`id="${control}"[^>]*aria-describedby=`).test(html), `${control} has a help text`);
}
const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'no duplicate element ids');
for (const target of [...html.matchAll(/<label for="([^"]+)"/g)].map((match) => match[1])) {
  assert.ok(ids.includes(target), `label target ${target} exists`);
}
for (const described of [...html.matchAll(/aria-describedby="([^"]+)"/g)].map((match) => match[1])) {
  assert.ok(ids.includes(described), `help text ${described} exists`);
}
// The pickers are built from the core, so the two cannot drift apart.
assert.equal((html.match(/<option value="[a-z0-9-]+"/g) || []).length, 2, 'only the input format is hard-coded');
for (const table of ['ELLIPSOIDS', 'PRESETS', 'CONVENTIONS']) {
  assert.ok(new RegExp(`HelmertCore\\.${table}\\)`).test(html), `the ${table} picker iterates the core`);
}
assert.ok(/replaceChildren\(fragment\)/.test(html), 'pickers are rebuilt from the core');
assert.ok(/aria-invalid/.test(html), 'refusals mark the offending field');

// ---- Catalog record and its cases ----------------------------------------
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Helmert Datum Transformation Calculator');
assert.equal(record.category, 'Geography');
assert.equal(record.subcategory, 'Coordinates');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.ok(record.tags.includes('helmert') && record.tags.includes('geodesy'), 'record tags');
assert.ok(record.aliases.includes('Seven Parameter Transformation'), 'record alias');
assert.ok(record.guidance.length < 500, 'guidance stays a banner');
assert.ok(/position vector convention/.test(record.method), 'method states the convention');
assert.ok(/3790269\.549/.test(record.method), 'method carries the published example');
assert.ok(/no storage, uploads or network access/.test(record.method), 'method documents local limits');
assert.equal(record.sources.length, 3, 'three sources');
for (const source of record.sources) {
  assert.ok(source.title && /^https:\/\//.test(source.url), 'source has a title and URL');
}
assert.ok(record.sources.some((source) => /Ordnance Survey/.test(source.title)), 'the OS guide is cited');
assert.ok(record.sources.some((source) => /EPSG method 9607/.test(source.title)), 'the EPSG convention is cited');
assert.equal(record.testCases.length, 28, 'catalog case count');
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(kinds('golden'), 8, 'eight golden cases');
assert.equal(kinds('boundary'), 9, 'nine boundary cases');
assert.equal(kinds('validation'), 11, 'eleven validation cases');

let checked = 0;
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    checked += 1;
    continue;
  }
  const actual = run(testCase.input);
  assert.ok(Object.keys(testCase.expected).length >= 3, `${testCase.name} pins enough fields`);
  for (const [key, value] of Object.entries(testCase.expected)) {
    assert.equal(actual[key], value, `${testCase.name}.${key}`);
    checked += 1;
  }
}

// Every arithmetic case must also agree with the independent model.
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') continue;
  const want = model({ ...testCase.input, convention: testCase.input.convention || 'position-vector' });
  const actual = run(testCase.input);
  for (const key of Object.keys(want)) {
    assert.equal(actual[key], want[key], `${testCase.name} matches the model at ${key}`);
  }
}

// ---- The catalog keeps growing -------------------------------------------
assert.equal(catalog.tools.length, 2891, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2630, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Geography').length, 72, 'Geography count');

console.log('helmert-datum-transformation: all checks passed ('
  + record.testCases.length + ' catalog cases, ' + checked + ' expected fields, '
  + sweeps + ' model comparisons)');
