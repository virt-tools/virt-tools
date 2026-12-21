/* Gaussian plume dispersion: the EPA ISC3 rural sigma tables and boundary
   values, the folded ground-reflection Gaussian equation against the
   two-term image form, the peak scan against an independent dense scan,
   scaling identities, a seeded sweep, refusals, catalog replay and the
   page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'gaussian-plume-dispersion-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* gaussian-plume-core:start */';
const endMarker = '/* gaussian-plume-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|fetch\(|localStorage|navigator\./.test(core),
  'the core stays free of DOM and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = GaussianPlumeCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const plain = (value) => JSON.parse(JSON.stringify(value));
const solve = (input) => plain(C.calculate(input));
const failure = (input) => {
  try { C.calculate(input); } catch (error) { return error.message; }
  return null;
};
const close = (actual, expected, label, tolerance = 1e-9) => {
  assert.ok(Number.isFinite(actual), label + ': not finite');
  assert.ok(Math.abs(actual - expected) <= tolerance,
    label + ': expected ' + expected + ', got ' + actual);
};

// ---------- Independent oracle: the same EPA ISC3 rural tables transcribed
// as a flat table and the two-term Gaussian formula with an image source.
const SY_PAIRS = { A: [24.1670, 2.5334], B: [18.3330, 1.8096], C: [12.5000, 1.0857], D: [8.3330, 0.72382], E: [6.2500, 0.54287], F: [4.1667, 0.36191] };
const SZ_ROWS = [
  ['A', 0.10, 122.800, 0.94470], ['A', 0.15, 158.080, 1.05420], ['A', 0.20, 170.220, 1.09320],
  ['A', 0.25, 179.520, 1.12620], ['A', 0.30, 217.410, 1.26440], ['A', 0.40, 258.890, 1.40940],
  ['A', 0.50, 346.750, 1.72830], ['A', 3.11, 453.850, 2.11660], ['A', Infinity, 5000, 0],
  ['B', 0.20, 90.673, 0.93198], ['B', 0.40, 98.483, 0.98332], ['B', Infinity, 109.300, 1.09710],
  ['C', Infinity, 61.141, 0.91465],
  ['D', 0.30, 34.459, 0.86974], ['D', 1.00, 32.093, 0.81066], ['D', 3.00, 32.093, 0.64403],
  ['D', 10.00, 33.504, 0.60486], ['D', 30.00, 36.650, 0.56589], ['D', Infinity, 44.053, 0.51179],
  ['E', 0.10, 24.260, 0.83660], ['E', 0.30, 23.331, 0.81956], ['E', 1.00, 21.628, 0.75660],
  ['E', 2.00, 21.628, 0.63077], ['E', 4.00, 22.534, 0.57154], ['E', 10.00, 24.703, 0.50527],
  ['E', 20.00, 26.970, 0.46713], ['E', 40.00, 35.420, 0.37615], ['E', Infinity, 47.618, 0.29592],
  ['F', 0.20, 15.209, 0.81558], ['F', 0.70, 14.457, 0.78407], ['F', 1.00, 13.953, 0.68465],
  ['F', 2.00, 13.953, 0.63227], ['F', 3.00, 14.823, 0.54503], ['F', 7.00, 16.187, 0.46490],
  ['F', 15.00, 17.836, 0.41507], ['F', 30.00, 22.651, 0.32681], ['F', 60.00, 27.074, 0.27436],
  ['F', Infinity, 34.219, 0.21716]
];
function oracleSigmaY(stability, distance) {
  const pair = SY_PAIRS[stability];
  const x = distance / 1000;
  return 465.11628 * x * Math.tan(0.017453293 * (pair[0] - pair[1] * Math.log(x)));
}
function oracleSigmaZ(stability, distance) {
  const x = distance / 1000;
  for (const [cls, upper, a, b] of SZ_ROWS) {
    if (cls !== stability) continue;
    if (x <= upper) {
      if (a === 5000) return 5000;
      return Math.min(5000, a * Math.pow(x, b));
    }
  }
  return 5000;
}
function oracleConcentration(q, h, u, stability, x, y) {
  const sy = oracleSigmaY(stability, x);
  const sz = oracleSigmaZ(stability, x);
  const direct = Math.exp(-Math.pow((0 - h) / sz, 2) / 2);
  const image = Math.exp(-Math.pow((0 + h) / sz, 2) / 2);
  const lateral = Math.exp(-(y * y) / (2 * sy * sy));
  return 1e6 * q / (2 * Math.PI * u * sy * sz) * lateral * (direct + image);
}
function oracleDensePeak(q, h, u, stability) {
  const n = 6000;
  let best = 0, bestX = 0;
  for (let i = 0; i <= n; i += 1) {
    const x = 10 * Math.pow(10000, i / n);
    const v = oracleConcentration(q, h, u, stability, x, 0);
    if (v > best) { best = v; bestX = x; }
  }
  return { concentration: best, distance: bestX };
}

// ---------- Published ISC3 sigma-y and sigma-z table checks.
close(C.sigmaY('A', 1000), 208.710, 'sigma y A at 1 km', 0.01);
close(C.sigmaY('B', 1000), 154.120, 'sigma y B at 1 km', 0.01);
close(C.sigmaY('C', 1000), 103.114, 'sigma y C at 1 km', 0.01);
close(C.sigmaY('D', 1000), 68.127, 'sigma y D at 1 km', 0.01);
close(C.sigmaY('E', 1000), 50.939, 'sigma y E at 1 km', 0.01);
close(C.sigmaY('F', 1000), 33.884, 'sigma y F at 1 km', 0.01);
close(C.sigmaY('D', 10000), 543.616, 'sigma y D at 10 km', 0.01);
close(C.sigmaY('A', 10000), 1541.254, 'sigma y A at 10 km', 0.01);
// Table 1-2 values at the printed upper edges (metres).
close(C.sigmaZ('A', 100), 13.953, 'sigma z A at 0.10 km edge', 0.01);
close(C.sigmaZ('A', 150), 21.400, 'sigma z A at 0.15 km edge', 0.1);
close(C.sigmaZ('A', 200), 29.300, 'sigma z A at 0.20 km edge', 0.1);
close(C.sigmaZ('A', 250), 37.700, 'sigma z A at 0.25 km edge', 0.1);
close(C.sigmaZ('A', 300), 47.400, 'sigma z A at 0.30 km edge', 0.1);
close(C.sigmaZ('A', 400), 71.200, 'sigma z A at 0.40 km edge', 0.1);
close(C.sigmaZ('A', 500), 104.700, 'sigma z A at 0.50 km edge', 0.1);
close(C.sigmaZ('A', 1000), 453.850, 'sigma z A at 1 km', 0.05);
close(C.sigmaZ('B', 200), 20.230, 'sigma z B at 0.20 km edge', 0.1);
close(C.sigmaZ('B', 400), 39.980, 'sigma z B at 0.40 km edge', 0.1);
close(C.sigmaZ('C', 1000), 61.141, 'sigma z C at 1 km', 0.001);
close(C.sigmaZ('D', 300), 12.090, 'sigma z D at 0.30 km', 0.02);
close(C.sigmaZ('D', 1000), 32.093, 'sigma z D at 1 km', 0.001);
close(C.sigmaZ('D', 3000), 65.100, 'sigma z D at 3 km', 0.1);
close(C.sigmaZ('D', 10000), 134.900, 'sigma z D at 10 km', 0.1);
close(C.sigmaZ('D', 30000), 251.200, 'sigma z D at 30 km', 0.1);
close(C.sigmaZ('E', 1000), 21.628, 'sigma z E at 1 km', 0.001);
close(C.sigmaZ('E', 2000), 33.500, 'sigma z E at 2 km', 0.1);
close(C.sigmaZ('E', 4000), 49.800, 'sigma z E at 4 km', 0.1);
close(C.sigmaZ('E', 10000), 79.100, 'sigma z E at 10 km', 0.1);
close(C.sigmaZ('E', 20000), 109.300, 'sigma z E at 20 km', 0.1);
close(C.sigmaZ('E', 40000), 141.900, 'sigma z E at 40 km', 0.1);
close(C.sigmaZ('F', 1000), 13.953, 'sigma z F at 1 km', 0.001);
close(C.sigmaZ('F', 2000), 21.600, 'sigma z F at 2 km', 0.06);
close(C.sigmaZ('F', 3000), 27.000, 'sigma z F at 3 km', 0.06);
close(C.sigmaZ('F', 7000), 40.000, 'sigma z F at 7 km', 0.06);
close(C.sigmaZ('F', 15000), 54.900, 'sigma z F at 15 km', 0.06);
close(C.sigmaZ('F', 30000), 68.800, 'sigma z F at 30 km', 0.06);
close(C.sigmaZ('F', 60000), 83.300, 'sigma z F at 60 km', 0.1);
// Caps and the gap rule.
assert.equal(C.sigmaZ('A', 3110), 5000, 'class A at 3.11 km reaches the cap');
assert.equal(C.sigmaZ('A', 3111), 5000, 'class A beyond 3.11 km is 5000 m');
assert.equal(C.sigmaZ('B', 50000), 5000, 'class B reaches the cap by 50 km');
assert.equal(C.sigmaZ('C', 100000) < 5000, true, 'class C stays under the cap at 100 km');
close(C.sigmaZ('A', 155), 170.220 * Math.pow(0.155, 1.09320), 'a distance in a printed gap uses the next bin', 1e-9);
close(C.sigmaZ('D', 1005), 32.093 * Math.pow(1.005, 0.64403), 'D just beyond 1 km uses the 1.01-3.00 bin', 1e-9);

// ---------- Defaults agree with the core and the HTML controls.
assert.deepEqual(plain(C.DEFAULTS), { emission: 100, height: 50, wind: 5, stability: 'D', distance: 1000, crosswind: 0 });
for (const [id, value] of [['in-emission', '100'], ['in-height', '50'], ['in-wind', '5'], ['in-distance', '1000'], ['in-crosswind', '0']]) {
  assert.ok(new RegExp('id="' + id + '"[^>]*value="' + value + '"').test(html), 'input default matches the core: ' + id);
}
assert.ok(/<select id="in-stability"/.test(html) && /<option value="D" selected>/.test(html), 'stability select defaults to D');

const defaultResult = solve({});
assert.equal(defaultResult.emission, 100, 'default emission');
assert.equal(defaultResult.height, 50, 'default height');
assert.equal(defaultResult.wind, 5, 'default wind');
assert.equal(defaultResult.stability, 'D', 'default stability');
assert.equal(defaultResult.distance, 1000, 'default distance');
assert.equal(defaultResult.crosswind, 0, 'default crosswind');
assert.equal(defaultResult.sigmaY, 68.13, 'default sigma y');
assert.equal(defaultResult.sigmaZ, 32.09, 'default sigma z');
assert.equal(defaultResult.concentration, 865.118592, 'default concentration');
assert.equal(defaultResult.maxConcentration, 865.130127, 'default peak');
assert.equal(defaultResult.maxDistance, 1003.7, 'default peak distance');
assert.equal(defaultResult.maxAtEdge, false, 'default peak is inside the range');
assert.equal(defaultResult.sigmaZCapped, false, 'default sigma z is not capped');
assert.equal(defaultResult.shareOfPeak, 1, 'default receptor is at the peak');
assert.deepEqual(plain(solve({ emission: 100, height: 50, wind: 5, stability: 'D', distance: 1000, crosswind: 0 })), defaultResult,
  'plain numbers give the same answer as the defaults');

// ---------- The published anchors pinned in the record method.
const example2 = solve({ emission: '10', height: '80', wind: '5', stability: 'D', distance: '1500', crosswind: '0' });
assert.equal(example2.sigmaY, 98.54, 'example 2 sigma y');
assert.equal(example2.sigmaZ, 41.67, 'example 2 sigma z');
assert.equal(example2.concentration, 24.550245, 'example 2 concentration');
assert.equal(example2.maxConcentration, 27.851813, 'example 2 peak');
assert.equal(example2.maxDistance, 2088.3, 'example 2 peak distance');
assert.equal(example2.shareOfPeak, 0.8815, 'example 2 share of peak');
const example3 = solve({ emission: '50', height: '30', wind: '2', stability: 'F', distance: '5000', crosswind: '0' });
assert.equal(example3.sigmaY, 145.67, 'example 3 sigma y');
assert.equal(example3.sigmaZ, 34.21, 'example 3 sigma z');
assert.equal(example3.concentration, 1087.135225, 'example 3 concentration');
assert.equal(example3.maxConcentration, 2278.372164, 'example 3 peak');
assert.equal(example3.maxDistance, 1658.9, 'example 3 peak distance');
const example4 = solve({ emission: '25', height: '60', wind: '4', stability: 'D', distance: '2000', crosswind: '300' });
assert.equal(example4.sigmaY, 127.94, 'example 4 sigma y');
assert.equal(example4.sigmaZ, 50.15, 'example 4 sigma z');
assert.equal(example4.lateralFactor, 0.064, 'example 4 lateral factor');
assert.equal(example4.concentration, 9.699361, 'example 4 concentration');
assert.equal(example4.centreline, 151.572927, 'example 4 centreline');
assert.equal(example4.maxConcentration, 174.088738, 'example 4 peak');
assert.equal(example4.maxDistance, 1333.5, 'example 4 peak distance');
assert.ok(Math.abs(example4.concentration / example4.centreline - example4.lateralFactor) < 1e-3, 'lateral factor is concentration over centreline');

// ---------- The folded equation agrees with the two-term image form.
for (const [q, h, u, st, x, y] of [
  [100, 50, 5, 'D', 1000, 0], [10, 80, 5, 'D', 1500, 0], [50, 30, 2, 'F', 5000, 0],
  [200, 100, 3, 'B', 2000, 0], [25, 60, 4, 'D', 2000, 300], [100, 300, 2, 'F', 20000, 0],
  [1, 10, 10, 'A', 10, 0], [0.01, 10, 20, 'F', 100000, 0], [10000, 300, 1, 'A', 50000, 0],
  [5.5, 25, 1.5, 'E', 500, 100], [100, 50, 5, 'C', 100000, 0], [100, 20, 3, 'D', 50, 0],
  [100, 50, 5, 'D', 1000, 2000], [100, 50, 5, 'D', 5000, 5000]
]) {
  const r = solve({ emission: String(q), height: String(h), wind: String(u), stability: st, distance: String(x), crosswind: String(y) });
  const oracle = oracleConcentration(q, h, u, st, x, y);
  close(r.concentration, oracle, 'folded vs image form at ' + [q, h, u, st, x, y].join('/'), 1e-4 * Math.max(1, Math.abs(oracle)));
  close(r.centreline, oracleConcentration(q, h, u, st, x, 0), 'centreline at ' + [q, h, u, st, x].join('/'), 1e-4 * Math.max(1, Math.abs(oracle)));
  close(r.sigmaY, Math.round(oracleSigmaY(st, x) * 100) / 100, 'sigma y matches oracle at ' + [st, x].join('/'), 1e-9);
  close(r.sigmaZ, Math.round(oracleSigmaZ(st, x) * 100) / 100, 'sigma z matches oracle at ' + [st, x].join('/'), 1e-9);
}

// ---------- The peak scan agrees with an independent dense scan.
for (const [q, h, u, st] of [
  [100, 50, 5, 'D'], [10, 80, 5, 'D'], [50, 30, 2, 'F'], [200, 100, 3, 'B'],
  [100, 10, 5, 'A'], [100, 10, 5, 'F'], [100, 300, 5, 'D'], [100, 300, 5, 'E'],
  [1, 20, 2, 'C'], [1000, 120, 8, 'D'], [7, 45, 3, 'E'], [100, 60, 4, 'C']
]) {
  const r = solve({ emission: String(q), height: String(h), wind: String(u), stability: st, distance: '1000', crosswind: '0' });
  const oracle = oracleDensePeak(q, h, u, st);
  close(r.maxConcentration, oracle.concentration, 'peak value at ' + [q, h, u, st].join('/'), 1e-4 * Math.max(1, oracle.concentration));
  close(r.maxDistance, oracle.distance, 'peak distance at ' + [q, h, u, st].join('/'), 0.005 * oracle.distance + 1);
}
const edgePeak = solve({ emission: '100', height: '300', wind: '2', stability: 'F', distance: '20000', crosswind: '0' });
assert.equal(edgePeak.maxAtEdge, true, 'the tall stable stack peaks at the 100 km edge');
assert.equal(edgePeak.maxDistance, 100000, 'edge peak distance');
assert.equal(solve({ emission: '100', height: '300', wind: '5', stability: 'E', distance: '20000', crosswind: '0' }).maxAtEdge, false,
  'the tall slightly stable stack peaks inside the range');

// ---------- Scaling identities.
const base = { emission: '100', height: '50', wind: '5', stability: 'D', distance: '1000', crosswind: '0' };
const baseR = solve(base);
const doubleQ = solve({ ...base, emission: '200' });
close(doubleQ.concentration, baseR.concentration * 2, 'doubling Q doubles the receptor concentration', 1e-4);
close(doubleQ.maxConcentration, baseR.maxConcentration * 2, 'doubling Q doubles the peak', 1e-4);
assert.equal(doubleQ.maxDistance, baseR.maxDistance, 'Q does not move the peak distance');
const doubleWind = solve({ ...base, wind: '10' });
close(doubleWind.concentration, baseR.concentration / 2, 'doubling wind halves the receptor concentration', 1e-4);
assert.equal(doubleWind.maxDistance, baseR.maxDistance, 'wind does not move the peak distance');
for (const [low, high] of [[30, 60], [10, 300], [50, 150]]) {
  const a = solve({ ...base, height: String(low) });
  const b = solve({ ...base, height: String(high) });
  assert.ok(b.concentration < a.concentration, 'a higher stack lowers the ground-level concentration at fixed distance: ' + low + ' -> ' + high);
}
const y0 = solve({ ...base, crosswind: '0' });
const yOff = solve({ ...base, crosswind: '100' });
assert.equal(y0.lateralFactor, 1, 'a receptor on the centreline has lateral factor 1');
close(yOff.lateralFactor, Math.exp(-(100 * 100) / (2 * 68.126741 * 68.126741)), 'lateral factor is exp(-y^2/2 sigma y^2)', 1e-4);
assert.ok(yOff.concentration < y0.concentration, 'a crosswind offset lowers the concentration');
assert.equal(yOff.maxConcentration, y0.maxConcentration, 'a crosswind offset does not change the centreline peak');
assert.equal(yOff.maxDistance, y0.maxDistance, 'a crosswind offset does not move the centreline peak');

// ---------- A seeded sweep against the independent oracle.
function makeRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
const random = makeRandom(20261219);
const CLASSES = ['A', 'B', 'C', 'D', 'E', 'F'];
let checked = 0;
for (let index = 0; index < 180; index += 1) {
  const q = Math.round((0.01 + random() * 9999) * 100) / 100;
  const h = Math.round((10 + random() * 290) * 10) / 10;
  const u = Math.round((1 + random() * 19) * 10) / 10;
  const st = CLASSES[Math.floor(random() * 6)];
  const x = Math.round(10 * Math.pow(10000, random()));
  const y = Math.round(random() * 5000 * 10) / 10;
  const input = { emission: String(q), height: String(h), wind: String(u), stability: st, distance: String(x), crosswind: String(y) };
  const r = solve(input);
  const oracle = oracleConcentration(q, h, u, st, x, y);
  assert.ok(Number.isFinite(r.concentration), 'concentration finite at case ' + index);
  assert.ok(r.concentration >= 0, 'concentration non-negative at case ' + index);
  close(r.concentration, oracle, 'oracle concentration at case ' + index, 1e-4 * Math.max(1, oracle));
  close(r.sigmaY, Math.round(oracleSigmaY(st, x) * 100) / 100, 'oracle sigma y at case ' + index, 1e-9);
  close(r.sigmaZ, Math.round(oracleSigmaZ(st, x) * 100) / 100, 'oracle sigma z at case ' + index, 1e-9);
  assert.equal(r.sigmaZCapped, r.sigmaZ >= 4999.999, 'cap flag matches the rounded sigma z at case ' + index);
  assert.ok(r.maxConcentration >= r.concentration * (1 - 1e-6) || r.maxAtEdge, 'peak is at least the receptor value at case ' + index);
  assert.ok(r.maxDistance >= 10 && r.maxDistance <= 100000, 'peak distance in range at case ' + index);
  if (r.shareOfPeak !== null) {
    close(r.shareOfPeak, r.concentration / r.maxConcentration, 'share of peak quotient at case ' + index, 2e-3);
    assert.ok(r.shareOfPeak >= 0 && r.shareOfPeak <= 1.0001, 'share of peak within 0-100% at case ' + index);
  }
  assert.equal(r.maxAtEdge, r.maxDistance >= 99900, 'edge flag only at the right edge at case ' + index);
  checked += 1;
}
assert.equal(checked, 180, 'the seeded sweep ran');

// ---------- Parameter parsing, boundaries and refusal messages.
for (const emission of ['0.01', '1', '100', '10000', ' 100 ', '+100', 0.01, 10000]) {
  assert.equal(typeof solve({ ...base, emission }).concentration, 'number', 'emission accepted: ' + JSON.stringify(emission));
}
for (const emission of ['0', '0.009', '10001', '-1', 'pollutant', '', '1e3', '  ', 0, 10001, NaN]) {
  assert.equal(failure({ ...base, emission }), C.MESSAGES.emission, 'emission refused: ' + JSON.stringify(emission));
}
for (const height of ['10', '50', '300', ' 50 ', 10, 300]) {
  assert.equal(typeof solve({ ...base, height }).maxConcentration, 'number', 'height accepted: ' + JSON.stringify(height));
}
for (const height of ['9', '301', '0', '-10', 'stack', '', '2e2', 9, 301, NaN]) {
  assert.equal(failure({ ...base, height }), C.MESSAGES.height, 'height refused: ' + JSON.stringify(height));
}
for (const wind of ['1', '5', '20', ' 5 ', 1, 20]) {
  assert.equal(typeof solve({ ...base, wind }).concentration, 'number', 'wind accepted: ' + JSON.stringify(wind));
}
for (const wind of ['0.5', '0', '21', '-3', 'calm', '', '5e0', 0.5, 21, NaN]) {
  assert.equal(failure({ ...base, wind }), C.MESSAGES.wind, 'wind refused: ' + JSON.stringify(wind));
}
for (const stability of ['A', 'B', 'C', 'D', 'E', 'F', ' a ', 'f', 'D']) {
  const r = solve({ ...base, stability });
  assert.ok(/^[A-F]$/.test(r.stability), 'stability accepted and normalised: ' + JSON.stringify(stability));
}
for (const stability of ['G', 'Z', '', 'neutral', 'D extra', '1']) {
  assert.equal(failure({ ...base, stability }), C.MESSAGES.stability, 'stability refused: ' + JSON.stringify(stability));
}
for (const distance of ['10', '1000', '100000', ' 1000 ', 10, 100000]) {
  assert.equal(typeof solve({ ...base, distance }).maxDistance, 'number', 'distance accepted: ' + JSON.stringify(distance));
}
for (const distance of ['9', '100001', '0', '-100', 'downwind', '', '1e3', 9, 100001, NaN]) {
  assert.equal(failure({ ...base, distance }), C.MESSAGES.distance, 'distance refused: ' + JSON.stringify(distance));
}
for (const crosswind of ['0', '100', '5000', ' 0 ', 0, 5000]) {
  assert.equal(typeof solve({ ...base, crosswind }).concentration, 'number', 'crosswind accepted: ' + JSON.stringify(crosswind));
}
for (const crosswind of ['-1', '5001', 'wide', '', '-0.1', 5001, NaN]) {
  assert.equal(failure({ ...base, crosswind }), C.MESSAGES.crosswind, 'crosswind refused: ' + JSON.stringify(crosswind));
}
assert.equal(failure({ ...base, emission: '', height: '9', wind: '0', stability: 'G', distance: '1', crosswind: '-1' }), C.MESSAGES.emission, 'emission is checked first');
assert.equal(failure({ ...base, height: '9', wind: '0', stability: 'G', distance: '1', crosswind: '-1' }), C.MESSAGES.height, 'height is checked second');
assert.equal(failure({ ...base, wind: '0', stability: 'G', distance: '1', crosswind: '-1' }), C.MESSAGES.wind, 'wind is checked third');
assert.equal(failure({ ...base, stability: 'G', distance: '1', crosswind: '-1' }), C.MESSAGES.stability, 'stability is checked fourth');
assert.equal(failure({ ...base, distance: '1', crosswind: '-1' }), C.MESSAGES.distance, 'distance is checked fifth');
for (const message of Object.values(C.MESSAGES)) {
  assert.ok(message.length > 20, 'each refusal message explains the range');
}
assert.ok(C.MESSAGES.emission.includes('0.01') && C.MESSAGES.emission.includes('10,000'), 'emission message states its range');
assert.ok(C.MESSAGES.height.includes('10') && C.MESSAGES.height.includes('300'), 'height message states its range');
assert.ok(C.MESSAGES.wind.includes('1') && C.MESSAGES.wind.includes('20'), 'wind message states its range');
assert.ok(C.MESSAGES.distance.includes('10') && C.MESSAGES.distance.includes('100,000'), 'distance message states its range');
assert.ok(C.MESSAGES.crosswind.includes('0') && C.MESSAGES.crosswind.includes('5,000'), 'crosswind message states its range');
assert.throws(() => C.sigmaY('Z', 1000), (error) => error.message === C.MESSAGES.stability, 'sigmaY refuses an unknown class');
assert.throws(() => C.sigmaZ('Z', 1000), (error) => error.message === C.MESSAGES.stability, 'sigmaZ refuses an unknown class');

// ---------- Catalog replay.
let replayed = 0;
let cases = 0;
for (const testCase of record.testCases) {
  cases += 1;
  const run = () => C.calculate(testCase.input);
  if (testCase.kind === 'validation') {
    assert.throws(run, (error) => error.message === testCase.expectedError, testCase.name);
    continue;
  }
  const result = plain(run());
  for (const [field, expected] of Object.entries(testCase.expected)) {
    if (expected === null) {
      assert.equal(result[field], null, testCase.name + ' ' + field);
    } else if (Array.isArray(expected)) {
      assert.deepEqual(result[field], expected, testCase.name + ' ' + field);
    } else if (typeof expected === 'number') {
      close(result[field], expected, testCase.name + ' ' + field, 1e-8 * Math.max(1, Math.abs(expected)));
    } else {
      assert.equal(result[field], expected, testCase.name + ' ' + field);
    }
    replayed += 1;
  }
}
assert.ok(cases >= 70, 'the catalog carries at least seventy cases');
assert.ok(replayed >= 500, 'the golden cases publish their fields');

// ---------- Catalog metadata and the page contract.
assert.equal(record.name, 'Gaussian Plume Dispersion Calculator', 'name');
assert.equal(record.category, 'Environment', 'category');
assert.equal(record.subcategory, 'Estimation & calculation', 'subcategory');
assert.equal(record.risk, 'low', 'risk: a screening arithmetic aid');
assert.equal(record.maturity, 'draft', 'maturity is draft');
assert.equal(record.reviewedAt, null, 'not yet reviewed');
assert.equal(record.listed, true, 'listed');
assert.equal(record.added, '2026-12-19T18:40:00Z', 'added date');
assert.ok(record.description.length > 120, 'description states the inputs and outputs');
assert.equal(record.sources.length, 3, 'three sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an HTTPS URL');
  assert.ok(source.title.length > 80, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url.includes('epa-454r-92-019_ocr.pdf')), 'the screening procedures source');
assert.ok(record.sources.some((source) => source.url.endsWith('/isc3v2.pdf')), 'the ISC3 algorithms source');
assert.ok(record.sources.some((source) => source.url.endsWith('/screen3d.pdf')), 'the SCREEN3 guide source');
assert.ok(/C = Q \/ \(/.test(record.method), 'method states the Gaussian equation');
assert.ok(/Tables 1-1 and 1-2/.test(record.method), 'method names the ISC3 tables');
assert.ok(/68\.13 m and \u03c3z 32\.09 m/.test(record.method), 'method cites the 1 km class D sigmas');
assert.ok(/865\.1/.test(record.method) && /24\.55/.test(record.method) && /27\.85/.test(record.method), 'method cites the anchors');
assert.ok(/0\.01 to 10,000 g\/s/.test(record.method) && /10 to 300 m/.test(record.method), 'method states the input limits');
assert.ok(/1 to 20 m\/s/.test(record.method) && /10 to 100,000 m/.test(record.method) && /0 to 5,000 m/.test(record.method), 'method states the other limits');
assert.ok(/5,000 m/.test(record.method) && /3\.11 km/.test(record.method), 'method states the sigma z cap');
assert.ok(/not a regulatory model such as AERMOD or SCREEN3/i.test(record.method), 'method states the screening scope');
assert.ok(/flat terrain/.test(record.method) && /building downwash/.test(record.method), 'method states the terrain and downwash limits');
assert.ok(/browser/.test(record.method), 'method documents local execution');
assert.ok(record.method.length > 2000, 'the method explains the model and its limits');
assert.ok(record.guidance && record.guidance.length > 80, 'guidance explains the scope');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
for (const alias of ['Gaussian Plume Model Calculator', 'Air Dispersion Screening Calculator', 'ISC3 Rural Dispersion Calculator']) {
  assert.ok(record.aliases.includes(alias), 'alias present: ' + alias);
}
for (const tag of ['environment', 'estimation-calculation', 'air-dispersion', 'gaussian-plume', 'isc3']) {
  assert.ok(record.tags.includes(tag), 'tag present: ' + tag);
}
assert.equal(catalog.tools.length, 3125, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2863, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Environment').length, 82, 'Environment count');

// ---------- The slug, name and aliases are unique across every record.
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

const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 18, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
for (const id of ['in-emission', 'in-height', 'in-wind', 'in-stability', 'in-distance', 'in-crosswind']) {
  assert.ok(html.includes('for="' + id + '"'), 'control is labelled: ' + id);
}
assert.equal((html.match(/<button type="button" data-emission=/g) || []).length, 4, 'four example chips');
assert.equal((html.match(/<option value="/g) || []).length, 6, 'six stability classes');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/@media \(max-width:600px\)/.test(html), 'the layout collapses on narrow screens');
assert.ok(/overflow-wrap:anywhere/.test(html), 'long values wrap');
assert.ok(/textContent/.test(html), 'the page writes values as text');
assert.ok(/createElementNS/.test(html), 'the chart is drawn as inline SVG');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
const withoutNamespaces = html.replace(/http:\/\/www\.w3\.org\/2000\/svg/g, '');
assert.ok(!/https?:\/\//.test(withoutNamespaces), 'no external URLs beyond the SVG namespace');
assert.ok(!/<img\b|<iframe\b|@import|<link[^>]+href="(?!\/assets\/style\.css)/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(!/\son[a-z]+="/i.test(html.replace(/<script[\s\S]*?<\/script>/g, '')), 'no inline event handlers');

console.log('gaussian plume: ' + checked + ' seeded sources against an independent ISC3 oracle, '
  + 'sigma table boundary values, folded vs image equation, peak scan against a dense scan, '
  + replayed + ' catalog fields across ' + cases + ' cases replayed; page contract passes');
