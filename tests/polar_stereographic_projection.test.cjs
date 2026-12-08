/* Regression checks for the polar stereographic core and its catalog test cases. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'frontend/tools/polar-stereographic-projection/index.html'), 'utf8');
const start = html.indexOf('/* polar-stereographic-core:start */');
const end = html.indexOf('/* polar-stereographic-core:end */');
assert.ok(start > -1 && end > start, 'polar stereographic core markers missing');
const core = html.slice(start, end + '/* polar-stereographic-core:end */'.length);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = PolarStereographicCore;', sandbox);
const C = sandbox.module.exports;

const near = (actual, expected, label, eps = 1e-9) => {
  assert.ok(
    Math.abs(actual - expected) <= eps * Math.max(1, Math.abs(expected)),
    `${label}: expected ${expected}, got ${actual}`
  );
};
const nearMetres = (actual, expected, label) => {
  assert.ok(Math.abs(actual - expected) <= 1e-3, `${label}: expected ${expected} m, got ${actual} m`);
};
const calculate = (options) => C.calculate(options);

// Published grid constants: true-scale parallels, central meridians and false origins.
const k0 = (key) => C.calculate({ preset: key, lat: key === 'epsg-3031' || key === 'epsg-3976' || key === 'epsg-32761' ? -90 : 90, lon: 0 }).k0;
near(k0('epsg-3031'), 0.972769, 'EPSG:3031 pole scale', 1e-6);
near(k0('epsg-3976'), 0.969858, 'EPSG:3976 pole scale', 1e-6);
near(k0('epsg-3413'), 0.969858, 'EPSG:3413 pole scale', 1e-6);
near(k0('epsg-32661'), 0.994, 'UPS North pole scale');
near(k0('epsg-32761'), 0.994, 'UPS South pole scale');

// The default position on the Antarctic grid.
const dflt = calculate({});
assert.equal(dflt.preset, 'epsg-3031');
assert.equal(dflt.code, 'EPSG:3031');
assert.equal(dflt.pole, 'S');
nearMetres(dflt.easting, 305467.163, 'default easting');
nearMetres(dflt.northing, -1289201.538, 'default northing');
nearMetres(dflt.rho, 1324896.521, 'default radius');
near(dflt.k, 0.983786, 'default scale', 1e-6);
near(dflt.convergence, 166.67, 'default convergence', 1e-9);
near(dflt.lat, -77.85, 'default latitude', 1e-12);
near(dflt.lon, 166.67, 'default longitude', 1e-12);

// The true-scale parallel is exactly scale 1 on the central meridian.
const trueScale = calculate({ preset: 'epsg-3031', lat: -71, lon: 0 });
nearMetres(trueScale.easting, 0, 'true-scale parallel easting');
nearMetres(trueScale.northing, 2082760.109, 'true-scale parallel northing');
near(trueScale.k, 1, 'true-scale parallel scale', 1e-9);

// A north grid with its central meridian at 45 degrees west.
const seaIce = calculate({ preset: 'epsg-3413', lat: 72, lon: -40 });
nearMetres(seaIce.easting, 171299.441, 'sea ice north easting');
nearMetres(seaIce.northing, -1957961.570, 'sea ice north northing');
near(seaIce.convergence, 5, 'sea ice north convergence', 1e-9);
near(seaIce.k, 0.994180, 'sea ice north scale', 1e-6);
const seaIceBack = calculate({ direction: 'inverse', preset: 'epsg-3413', easting: 171299.441, northing: -1957961.570 });
near(seaIceBack.lat, 72, 'sea ice inverse latitude', 1e-9);
near(seaIceBack.lon, -40, 'sea ice inverse longitude', 1e-9);

// The UPS grids put their pole on the 2,000,000 m false origin.
const upsNorth = calculate({ preset: 'epsg-32661', lat: 90, lon: 0 });
nearMetres(upsNorth.easting, 2000000, 'UPS North pole easting');
nearMetres(upsNorth.northing, 2000000, 'UPS North pole northing');
near(upsNorth.k, 0.994, 'UPS North pole scale');
const upsSouth = calculate({ preset: 'epsg-32761', lat: -80, lon: 30 });
nearMetres(upsSouth.easting, 2556475.568, 'UPS South easting');
nearMetres(upsSouth.northing, 2963843.958, 'UPS South northing');
near(upsSouth.k, 1.001608, 'UPS South scale', 1e-6);

// Independent reference: mirror the latitude, build t and m from scratch, then place the point.
const A = 6378137;
const F = 1 / 298.257223563;
const E = Math.sqrt(F * (2 - F));
const TAU = Math.PI * 2;
function reference(preset, lat, lon) {
  const p = C.PRESETS[preset];
  const phi = Math.abs(lat) * Math.PI / 180;
  const sin = Math.sin(phi);
  const t = Math.tan(Math.PI / 4 - phi / 2) / Math.exp((E / 2) * Math.log((1 - E * sin) / (1 + E * sin)));
  const m = Math.cos(phi) / Math.sqrt(1 - (F * (2 - F)) * sin * sin);
  let scale;
  if (p.k0 != null) {
    scale = p.k0;
  } else {
    const phiF = Math.abs(p.latTs) * Math.PI / 180;
    const sinF = Math.sin(phiF);
    const tF = Math.tan(Math.PI / 4 - phiF / 2) / Math.exp((E / 2) * Math.log((1 - E * sinF) / (1 + E * sinF)));
    const mF = Math.cos(phiF) / Math.sqrt(1 - (F * (2 - F)) * sinF * sinF);
    scale = mF * Math.sqrt(Math.pow(1 + E, 1 + E) * Math.pow(1 - E, 1 - E)) / (2 * tF);
  }
  const constant = Math.sqrt(Math.pow(1 + E, 1 + E) * Math.pow(1 - E, 1 - E));
  const rho = 2 * A * scale * t / constant;
  const delta = (lon - p.lon0) * Math.PI / 180;
  const x = rho * Math.sin(delta);
  const y = (p.pole === 'S' ? 1 : -1) * rho * Math.cos(delta);
  return { easting: p.fe + x, northing: p.fn + y, rho, k: rho / (A * m), convergence: ((lon - p.lon0 + 540) % 360 + 360) % 360 - 180 };
}

let sweep = 0;
for (const key of Object.keys(C.PRESETS)) {
  const pole = C.PRESETS[key].pole;
  const sign = pole === 'S' ? -1 : 1;
  for (let i = 0; i < 60; i++) {
    const latAbs = 0.25 + ((i * 23) % 890) / 10;
    const lon = -179 + ((i * 47) % 3580) / 10;
    const lat = sign * latAbs;
    const got = calculate({ preset: key, lat, lon });
    const ref = reference(key, lat, lon);
    nearMetres(got.easting, ref.easting, `sweep ${key} ${i} easting`);
    nearMetres(got.northing, ref.northing, `sweep ${key} ${i} northing`);
    near(got.k, ref.k, `sweep ${key} ${i} scale`, 1e-12);
    near(got.convergence, ref.convergence, `sweep ${key} ${i} convergence`, 1e-12);
    // Round trip through the inverse.
    const back = calculate({ direction: 'inverse', preset: key, easting: got.easting, northing: got.northing });
    near(back.lat, lat, `sweep ${key} ${i} inverse latitude`, 1e-9);
    const lonDiff = Math.abs((((back.lon - lon) % 360) + 540) % 360 - 180);
    near(lonDiff, 0, `sweep ${key} ${i} inverse longitude`, 1e-9);
    // The radius is the distance from the false origin and grows away from the pole.
    nearMetres(got.rho, Math.hypot(got.easting - got.falseEasting, got.northing - got.falseNorthing), `sweep ${key} ${i} radius`);
    sweep++;
  }
}

// Scale behaviour: below 1 between the true-scale parallel and the pole, above 1 toward the equator.
for (const key of ['epsg-3031', 'epsg-3413', 'epsg-3976']) {
  const pole = C.PRESETS[key].pole;
  const sign = pole === 'S' ? -1 : 1;
  const ts = Math.abs(C.PRESETS[key].latTs);
  const poleward = sign * (ts + 5);
  const equatorward = sign * (ts - 5);
  assert.ok(calculate({ preset: key, lat: poleward, lon: 0 }).k < 1, `${key} poleward scale below 1`);
  assert.ok(calculate({ preset: key, lat: equatorward, lon: 0 }).k > 1, `${key} equatorward scale above 1`);
  assert.ok(calculate({ preset: key, lat: equatorward, lon: 0 }).rho > calculate({ preset: key, lat: poleward, lon: 0 }).rho, `${key} radius grows`);
}

// Every canonical catalog case is replayed against the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === 'polar-stereographic-projection');
assert.ok(record, 'catalog entry present');
assert.equal(record.category, 'Geography');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.ok(record.testCases.length >= 20, 'catalog has the full test case set');
assert.ok(record.sources.length >= 3, 'catalog cites its grid definitions');
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.throws(() => calculate(testCase.input), new RegExp(escape(testCase.expected.error)), testCase.name);
    continue;
  }
  const result = calculate(testCase.input);
  for (const [key, value] of Object.entries(testCase.expected)) {
    if (typeof value !== 'number') continue;
    if (key === 'k') near(result[key], value, `${testCase.name} ${key}`, 2e-6);
    else if (key === 'lat' || key === 'lon' || key === 'convergence') near(result[key], value, `${testCase.name} ${key}`, 1e-5);
    else nearMetres(result[key], value, `${testCase.name} ${key}`);
  }
}

// Catalog-wide pins.
assert.equal(catalog.tools.length, 2816, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2555, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Geography').length, 69, 'Geography count');

console.log('polar-stereographic-projection: all checks passed (' + record.testCases.length + ' catalog cases, ' + sweep + ' reference cases)');
