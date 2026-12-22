/* Coplanar waveguide impedance: catalog replay of 56 cases, an independent
   recomputation over a grid, an independent Simpson-integral check of the
   complete elliptic integrals, the KiCad/Ghione-Naldi algebra rearrangement,
   published anchors (Steer's GaAs example, 30 pi in air, thick-substrate
   limit), scaling laws, monotonicity and the page's offline contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'coplanar-waveguide-impedance-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* cpw-core:start */';
const endMarker = '/* cpw-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = CoplanarCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const calculate = (input) => plain(C.calculate(input));
const failure = (input) => {
  try { calculate(input); } catch (error) { return error.message; }
  return null;
};
const near = (actual, expected, tolerance, label) => {
  assert.ok(Math.abs(actual - expected) <= tolerance, label + ': ' + actual + ' vs ' + expected);
};

// ---- Exported contract.
assert.deepEqual(plain(Object.keys(C)).sort(), ['DEFAULTS', 'calculate']);
assert.deepEqual(plain(C.DEFAULTS), { strip: 0.5, gap: 0.2, height: 0.5, er: 12.85, freq: 1, unit: 'mm', back: 'open' });

const PS_PER_MM = 3.3356409519815204;
const NH_PER_MM = 0.0033356409519815204;
const DEFAULT_INPUT = { strip: 0.5, gap: 0.2, height: 0.5, er: 12.85, freq: 1, unit: 'mm', back: 'open' };
const RANGE_ERROR = 'The strip-to-gap ratio is outside this estimate\'s range: S / (S + 2G) must be between 0.05 and 0.95.';
const THIN_ERROR = 'The substrate is too thin for this estimate: the thickness must be at least 0.5% of the strip-plus-gap span (S + 2G).';

function roundHalfUp(value, places) {
  const factor = 10 ** places;
  return Math.floor(value * factor + 0.5) / factor;
}
function agm(a, b) {
  for (let i = 0; i < 120; i += 1) {
    if (b === 0) return 0;
    const next = 0.5 * (a + b);
    const rootValue = Math.sqrt(a * b);
    if (Math.abs(next - rootValue) <= 1e-15 * next) return next;
    a = next; b = rootValue;
  }
  return 0.5 * (a + b);
}
function ellipK(m) {
  return Math.PI / (2 * agm(1, Math.sqrt(1 - m * m)));
}
// Independent complete elliptic integral by composite Simpson integration.
function simpsonK(m) {
  const n = 2000;
  const step = (Math.PI / 2) / n;
  let sum = 1 + 1 / Math.sqrt(1 - m * m);
  for (let i = 1; i < n; i += 1) {
    const theta = i * step;
    const value = 1 / Math.sqrt(1 - m * m * Math.sin(theta) * Math.sin(theta));
    sum += (i % 2 === 0 ? 2 : 4) * value;
  }
  return (step / 3) * sum;
}

// Independent transcription of the documented arithmetic.
function recompute(input) {
  const merged = { ...DEFAULT_INPUT, ...(input || {}) };
  for (const key of Object.keys(merged)) if (merged[key] == null) merged[key] = DEFAULT_INPUT[key];
  const unit = String(merged.unit).trim().toLowerCase();
  if (unit !== 'mm' && unit !== 'mil') return { error: 'Choose a valid dimension unit: millimetres or mils.' };
  const back = String(merged.back).trim().toLowerCase();
  if (back !== 'open' && back !== 'grounded') return { error: 'Choose whether the back of the substrate is open or grounded.' };
  const factor = unit === 'mil' ? 0.0254 : 1;
  const strip = Number(merged.strip);
  const gap = Number(merged.gap);
  const height = Number(merged.height);
  const er = Number(merged.er);
  const freq = Number(merged.freq);
  const stripMm = strip * factor;
  const gapMm = gap * factor;
  const heightMm = height * factor;
  const span = stripMm + 2 * gapMm;
  const k = stripMm / span;
  if (k < 0.05 || k > 0.95) return { error: RANGE_ERROR };
  if (heightMm < 0.005 * span) return { error: THIN_ERROR };
  const kPrime = Math.sqrt(1 - k * k);
  const ratioMain = agm(1, kPrime) / agm(1, k);
  const a = Math.PI * stripMm / (4 * heightMm);
  const b = Math.PI * span / (4 * heightMm);
  let kSub;
  let ratioSub;
  let filling;
  let eeff;
  let z0;
  if (back === 'open') {
    kSub = b < 20
      ? Math.sinh(a) / Math.sinh(b)
      : Math.exp(a - b) * (1 - Math.exp(-2 * a)) / (1 - Math.exp(-2 * b));
    const kSubPrime = Math.sqrt(Math.max(0, 1 - kSub * kSub));
    ratioSub = agm(1, kSub) / agm(1, kSubPrime);
    filling = 0.5 * ratioMain * ratioSub;
    eeff = 1 + filling * (er - 1);
    z0 = (30 * Math.PI / Math.sqrt(eeff)) * ratioMain;
  } else {
    [kSub] = tanhPair(a, b);
    const [, kSubPrime] = tanhPair(a, b);
    ratioSub = agm(1, kSub) / agm(1, kSubPrime);
    const q = ratioSub * ratioMain;
    filling = q / (1 + q);
    eeff = 1 + filling * (er - 1);
    z0 = (60 * Math.PI) / (Math.sqrt(eeff) * (1 / ratioMain + ratioSub));
  }
  const wave = Math.sqrt(eeff);
  return {
    back, unit, strip, gap, height, er, freq,
    stripMm: roundHalfUp(stripMm, 5), gapMm: roundHalfUp(gapMm, 5), heightMm: roundHalfUp(heightMm, 5),
    modulus: roundHalfUp(k, 4), substrateModulus: roundHalfUp(kSub, 4),
    mainRatio: roundHalfUp(ratioMain, 4), substrateRatio: roundHalfUp(ratioSub, 4),
    fillingFactor: roundHalfUp(filling, 4), eeff: roundHalfUp(eeff, 4), z0: roundHalfUp(z0, 2),
    velocityFactor: roundHalfUp(1 / wave, 4),
    delayPsPerMm: roundHalfUp(PS_PER_MM * wave, 3),
    delayPsPerInch: roundHalfUp(PS_PER_MM * wave * 25.4, 3),
    lambdaMm: roundHalfUp(299.792458 / freq / wave, 2),
    capPfPerMm: roundHalfUp(PS_PER_MM * wave / z0, 4),
    indNnPerMm: roundHalfUp(z0 * wave * NH_PER_MM, 4)
  };
}

const base = { strip: '0.5', gap: '0.2', height: '0.5', unit: 'mm', er: '12.85', freq: '1', back: 'open' };

// ---- Defaults: Steer's GaAs CPW example.
const example = calculate(base);
assert.equal(example.modulus, 0.5556);
assert.equal(example.substrateModulus, 0.4492);
assert.equal(example.mainRatio, 1.2);
assert.equal(example.substrateRatio, 0.7369);
assert.equal(example.fillingFactor, 0.4422);
assert.equal(example.eeff, 6.2397);
assert.equal(example.z0, 45.28);
assert.equal(example.velocityFactor, 0.4003);
assert.equal(example.delayPsPerMm, 8.332);
assert.equal(example.delayPsPerInch, 211.639);
assert.equal(example.lambdaMm, 120.02);
assert.equal(example.capPfPerMm, 0.184);
assert.equal(example.indNnPerMm, 0.3773);
near(example.capPfPerMm * example.z0, example.delayPsPerMm, 8e-3, 'capacitance relation');
near(example.indNnPerMm * 1000, example.z0 * example.delayPsPerMm, 0.06, 'inductance relation');

// Backside ground: eeff rises toward er and impedance falls.
const grounded = calculate({ ...base, back: 'grounded' });
assert.equal(grounded.eeff, 7.5847);
assert.equal(grounded.z0, 36.49);
assert.ok(grounded.eeff > example.eeff, 'a back ground raises the effective permittivity');
assert.ok(grounded.z0 < example.z0, 'a back ground lowers the impedance');

// ---- Published anchors.
// Steer section 3.8's worked GaAs example (0.5 mm strip, 0.2 mm gaps, 0.5 mm
// substrate, er 12.85): the fitted equations print eeff 6.28 and Z0 45.1 ohm;
// the conformal map gives 6.2397 and 45.28 ohm, within 0.7%.
near(example.eeff, 6.28, 0.05, 'Steer worked example effective permittivity');
near(example.z0, 45.1, 0.3, 'Steer worked example impedance');
// Air-filled line at k = 1/sqrt(2): K(k') = K(k) so Z0 = 30 pi exactly.
const air = calculate({ strip: '0.4828', gap: '0.1', height: '10', unit: 'mm', er: '1', freq: '1', back: 'open' });
near(air.modulus, Math.SQRT1_2, 1e-4, 'air example modulus');
assert.equal(air.eeff, 1);
near(air.z0, 30 * Math.PI, 0.01, 'air impedance 30 pi');
near(air.velocityFactor, 1, 1e-4, 'air velocity factor');
near(air.delayPsPerMm, PS_PER_MM, 1e-3, 'air delay');
// Thick-substrate limit: eeff -> (er + 1)/2 and both backs agree.
const thickOpen = calculate({ ...base, height: '50' });
const thickGrounded = calculate({ ...base, height: '50', back: 'grounded' });
near(thickOpen.eeff, (12.85 + 1) / 2, 0.001, 'thick open limit');
near(thickGrounded.eeff, (12.85 + 1) / 2, 0.001, 'thick grounded limit');
near(thickOpen.z0, thickGrounded.z0, 0.03, 'thick backs agree');
near(thickOpen.z0, 30 * Math.PI / Math.sqrt((12.85 + 1) / 2) * ellipK(Math.sqrt(1 - (5 / 9) ** 2)) / ellipK(5 / 9), 0.05,
  'thick limit closed form');
near(grounded.eeff, 7.5847, 0.01, 'grounded GaAs default');
near(calculate({ ...base, height: '0.1', back: 'grounded' }).eeff, 10.2343, 0.01, 'thin grounded GaAs default');

// ---- Independent Simpson-integral check of the elliptic ratios.
let simpsonChecked = 0;
for (const [strip, gap, height, er] of [
  [0.5, 0.2, 0.5, 12.85], [0.9, 0.1, 0.8, 4.3], [0.3, 0.05, 0.5, 4.3],
  [0.05, 0.475, 0.5, 4.3], [0.95, 0.025, 0.5, 4.3], [0.5, 0.475, 2, 10]
]) {
  const result = calculate({ strip: String(strip), gap: String(gap), height: String(height), unit: 'mm', er: String(er), freq: '1', back: 'open' });
  const k = strip / (strip + 2 * gap);
  const ratioMain = simpsonK(k) === 0 ? Infinity : simpsonK(Math.sqrt(1 - k * k)) / simpsonK(k);
  const a = Math.PI * strip / (4 * height);
  const b = Math.PI * (strip + 2 * gap) / (4 * height);
  const k1 = Math.sinh(a) / Math.sinh(b);
  const ratioSub = simpsonK(k1) / simpsonK(Math.sqrt(1 - k1 * k1));
  near(result.mainRatio, ratioMain, 0.02, 'Simpson K ratio main ' + strip + '/' + gap);
  near(result.substrateRatio, ratioSub, 0.03, 'Simpson K ratio substrate ' + strip + '/' + gap);
  const filling = 0.5 * ratioMain * ratioSub;
  const eeff = 1 + filling * (er - 1);
  near(result.eeff, eeff, 0.01, 'Simpson eeff ' + strip + '/' + gap);
  near(result.z0, (30 * Math.PI / Math.sqrt(eeff)) * ratioMain, 0.05, 'Simpson Z0 ' + strip + '/' + gap);
  simpsonChecked += 1;
}

// ---- KiCad-style algebra rearrangement for the grounded branch.
function tanhPair(a, b) {
  if (b < 20) {
    const t = Math.tanh(a) / Math.tanh(b);
    return [t, Math.sqrt(Math.max(0, 1 - t * t))];
  }
  const ea = Math.exp(-2 * a);
  const eb = Math.exp(-2 * b);
  const t = ((1 - ea) / (1 + ea)) / ((1 - eb) / (1 + eb));
  const sa = 2 * Math.exp(-a) / (1 + Math.exp(-2 * a));
  const sb = 2 * Math.exp(-b) / (1 + Math.exp(-2 * b));
  const diff = sa * sa - sb * sb;
  return [t, diff > 0 ? Math.sqrt(diff) / Math.tanh(b) : 0];
}
for (const [strip, gap, height, er] of [
  [0.5, 0.2, 0.5, 12.85], [0.5, 0.2, 0.1, 12.85], [0.9, 0.1, 0.8, 4.3],
  [0.35, 0.12, 0.8, 4.3], [0.05, 0.475, 0.5, 4.3], [2, 1, 0.05, 9.8]
]) {
  const result = calculate({ strip: String(strip), gap: String(gap), height: String(height), unit: 'mm', er: String(er), freq: '1', back: 'grounded' });
  const k = strip / (strip + 2 * gap);
  const kp = Math.sqrt(1 - k * k);
  const [k3, k3p] = tanhPair(Math.PI * strip / (4 * height), Math.PI * (strip + 2 * gap) / (4 * height));
  const q1 = agm(1, k) / agm(1, kp);
  const q3 = agm(1, k3) / agm(1, k3p);
  const eeff = (q1 + er * q3) / (q1 + q3);
  const z0 = 60 * Math.PI / (Math.sqrt(eeff) * (q1 + q3));
  near(result.eeff, eeff, 0.01, 'KiCad-equivalent eeff ' + strip + '/' + gap + ' h' + height);
  near(result.z0, z0, 0.05, 'KiCad-equivalent Z0 ' + strip + '/' + gap + ' h' + height);
}

// ---- Grid over both units, both backs, boundaries and the ranges.
const widths = [0.02, 0.05, 0.1, 0.3, 0.5, 0.9, 2, 10, 50];
const gaps = [0.01, 0.05, 0.1, 0.2, 0.5, 1, 5, 50];
const heights = [0.01, 0.02, 0.1, 0.254, 0.5, 0.8, 5, 50];
const permittivities = [1, 2.2, 4.3, 9.8, 12.85, 100];
const frequencies = [0.01, 0.1, 1, 10, 100];

let rows = 0;
function checkRow(input) {
  const expected = recompute(input);
  if (expected.error) {
    assert.equal(failure(input), expected.error, 'refusal ' + JSON.stringify(input));
    return;
  }
  const result = calculate(input);
  const tolerances = {
    modulus: 1.1e-4, substrateModulus: 1.1e-4, mainRatio: 1.1e-4, substrateRatio: 1.1e-4,
    fillingFactor: 1.1e-4, eeff: 1.1e-4, z0: 0.011, velocityFactor: 1.1e-4,
    delayPsPerMm: 1.1e-3, delayPsPerInch: 1.1e-3, lambdaMm: 0.011,
    capPfPerMm: 1.1e-4, indNnPerMm: 1.1e-4,
    stripMm: 1.1e-5, gapMm: 1.1e-5, heightMm: 1.1e-5
  };
  for (const field of Object.keys(tolerances)) {
    assert.ok(Math.abs(result[field] - expected[field]) <= tolerances[field],
      field + ' ' + JSON.stringify(input) + ': ' + result[field] + ' vs ' + expected[field]);
  }
  assert.equal(result.back, input.back, 'back echo');
  assert.equal(result.unit, input.unit, 'unit echo');
  assert.equal(result.strip, Number(input.strip), 'strip echo');
  assert.equal(result.gap, Number(input.gap), 'gap echo');
  assert.equal(result.height, Number(input.height), 'height echo');
  assert.equal(result.er, Number(input.er), 'er echo');
  assert.equal(result.freq, Number(input.freq), 'freq echo');
  rows += 1;
}

let gridIndex = 0;
for (const back of ['open', 'grounded']) {
  for (const strip of widths) {
    for (const gap of gaps) {
      for (const height of heights) {
        const span = strip + 2 * gap;
        const k = strip / span;
        // Keep the grid inside the documented domain so most rows compute.
        if (k < 0.05 || k > 0.95 || height < 0.005 * span) continue;
        checkRow({
          strip: String(strip), gap: String(gap), height: String(height), unit: 'mm', back,
          er: String(permittivities[gridIndex % permittivities.length]),
          freq: String(frequencies[(gridIndex * 2) % frequencies.length])
        });
        gridIndex += 1;
      }
    }
  }
}
for (const back of ['open', 'grounded']) {
  for (const strip of [0.4, 1, 4, 20, 200, 2000]) {
    for (const gap of [0.4, 2, 10, 80, 1000]) {
      for (const height of [0.4, 1, 8, 40, 500]) {
        const stripMm = strip * 0.0254;
        const gapMm = gap * 0.0254;
        const heightMm = height * 0.0254;
        const span = stripMm + 2 * gapMm;
        const k = stripMm / span;
        if (k < 0.05 || k > 0.95 || heightMm < 0.005 * span) continue;
        checkRow({
          strip: String(strip), gap: String(gap), height: String(height), unit: 'mil', back,
          er: String(permittivities[gridIndex % permittivities.length]),
          freq: String(frequencies[(gridIndex * 3) % frequencies.length])
        });
        gridIndex += 1;
      }
    }
  }
}

// ---- Scaling, monotonicity, unit equivalence and limits.
for (const scale of [0.25, 0.5, 2, 4]) {
  const scaled = calculate({
    strip: String(0.5 * scale), gap: String(0.2 * scale), height: String(0.5 * scale),
    unit: 'mm', er: '12.85', freq: '1', back: 'open'
  });
  assert.equal(scaled.z0, example.z0, 'scaled impedance at ' + scale);
  assert.equal(scaled.eeff, example.eeff, 'scaled permittivity at ' + scale);
  assert.equal(scaled.delayPsPerMm, example.delayPsPerMm, 'scaled delay at ' + scale);
}
const twice = calculate({ ...base, freq: '2' });
assert.equal(twice.z0, example.z0, 'frequency must not move impedance');
assert.equal(twice.eeff, example.eeff, 'frequency must not move permittivity');
near(twice.lambdaMm * 2, example.lambdaMm, 0.02, 'wavelength inverse law');
assert.ok(calculate({ ...base, strip: '0.6' }).z0 < example.z0, 'wider strip lowers impedance');
assert.ok(calculate({ ...base, gap: '0.25' }).z0 > example.z0, 'wider gap raises impedance');
assert.ok(calculate({ ...base, height: '1' }).z0 < example.z0, 'thicker substrate lowers open impedance');
assert.ok(calculate({ ...base, height: '1', back: 'grounded' }).z0 > grounded.z0, 'thicker substrate raises grounded impedance');
assert.ok(calculate({ ...base, height: '1', back: 'grounded' }).eeff < grounded.eeff, 'thicker substrate lowers grounded permittivity');
assert.ok(calculate({ ...base, er: '5' }).eeff < example.eeff, 'higher er raises open permittivity');
const milEquiv = calculate({
  strip: String(0.5 / 0.0254), gap: String(0.2 / 0.0254), height: String(0.5 / 0.0254),
  unit: 'mil', er: '12.85', freq: '1', back: 'open'
});
near(milEquiv.z0, example.z0, 0.02, 'mil equivalence');
// Boundary refusals.
assert.equal(failure({ ...base, strip: '0.0499', gap: '0.475' }), RANGE_ERROR);
assert.equal(failure({ ...base, strip: '0.9501', gap: '0.025' }), RANGE_ERROR);
assert.equal(failure({ ...base, strip: '2', gap: '1', height: '0.01' }), THIN_ERROR);
near(calculate({ ...base, strip: '0.05', gap: '0.475' }).modulus, 0.05, 1e-9, 'lower modulus bound');
near(calculate({ ...base, strip: '0.95', gap: '0.025' }).modulus, 0.95, 1e-9, 'upper modulus bound');
near(calculate({ ...base, strip: '2', gap: '1', height: '0.02' }).z0, 100.0, 30, 'thin boundary computes');

// A 300-point sweep keeps the identities and the direction of every trend.
let seed = 20261221;
const random = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};
let swept = 0;
for (let trial = 0; trial < 300; trial += 1) {
  const gap = Number((0.1 + random() * 0.9).toFixed(4));
  const k = Number((0.07 + random() * 0.85).toFixed(4));
  const strip = Number((k * 2 * gap / (1 - k)).toFixed(5));
  const height = Number((0.02 + random() * 4).toFixed(4));
  const er = Number((1 + random() * 12).toFixed(3));
  const freq = Number((0.05 + random() * 19.95).toFixed(3));
  const back = random() < 0.5 ? 'open' : 'grounded';
  const input = { strip: String(strip), gap: String(gap), height: String(height), unit: 'mm', er: String(er), freq: String(freq), back };
  let result;
  try {
    result = calculate(input);
  } catch (error) {
    assert.equal(error.message, THIN_ERROR, 'only the thin-substrate rule may refuse a draw: ' + JSON.stringify(input));
    continue;
  }
  const wave = Math.sqrt(result.eeff);
  near(result.velocityFactor, 1 / wave, 1.2e-4, 'velocity ' + JSON.stringify(input));
  near(result.delayPsPerMm, PS_PER_MM * wave, 1.2e-3, 'delay ' + JSON.stringify(input));
  const expectedLambda = 299.792458 / freq / wave;
  near(result.lambdaMm, expectedLambda, 0.011 + 3e-5 * expectedLambda, 'wavelength ' + JSON.stringify(input));
  near(result.eeff, 1 + result.fillingFactor * (er - 1), 0.002, 'filling relation ' + JSON.stringify(input));
  const capExpected = PS_PER_MM * wave / result.z0;
  near(result.capPfPerMm, capExpected, 0.0003 + 0.012 * capExpected / result.z0, 'capacitance ' + JSON.stringify(input));
  const indExpected = result.z0 * result.delayPsPerMm * 0.001;
  near(result.indNnPerMm, indExpected, 0.0003 + 0.012 * indExpected / result.z0, 'inductance ' + JSON.stringify(input));

  const scaled = calculate({
    strip: String(Number((strip * 2).toFixed(5))), gap: String(Number((gap * 2).toFixed(5))),
    height: String(Number((height * 2).toFixed(5))), unit: 'mm', er: String(er), freq: String(freq), back
  });
  near(scaled.z0, result.z0, 0.001 * result.z0 + 0.03, 'scaling ' + JSON.stringify(input));

  if (result.z0 > 3) {
    const widerStrip = calculate({ ...input, strip: String(Number((strip * 1.1).toFixed(5))) });
    assert.ok(widerStrip.z0 <= result.z0 + 0.011, 'wider strip must not raise impedance');
    const widerGap = calculate({ ...input, gap: String(Number((gap * 1.1).toFixed(5))) });
    assert.ok(widerGap.z0 >= result.z0 - 0.011, 'wider gap must not lower impedance');
    const denser = calculate({ ...input, er: String(er * 1.1) });
    assert.ok(denser.eeff >= result.eeff - 0.002, 'higher er must not lower permittivity');
    const opposite = calculate({ ...input, back: back === 'open' ? 'grounded' : 'open' });
    if (back === 'open') {
      assert.ok(opposite.eeff >= result.eeff - 0.002, 'a back ground must not lower permittivity');
      assert.ok(opposite.z0 <= result.z0 + 0.03, 'a back ground must not raise impedance');
    } else {
      assert.ok(opposite.eeff <= result.eeff + 0.002, 'removing the back ground must not raise permittivity');
    }
  }
  swept += 1;
}

// ---- Catalog replay.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(catalog.tools.length, 3150, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, 2888, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Communications Engineering').length, 84,
  'Communications Engineering count');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');
assert.equal(record.name, 'Coplanar Waveguide Impedance Calculator');
assert.equal(record.category, 'Communications Engineering');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.legacyCategory, null);
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
assert.ok(record.method.length > 900, 'method must describe the arithmetic');
assert.ok(record.sources.length === 4, 'four sources');
assert.ok(record.sources.filter((source) => source.url).every((source) => /^https:\/\//.test(source.url)),
  'cited URLs are https');
assert.equal(record.testCases.length, 56, '56 catalog cases');
assert.equal(record.testCases.filter((entry) => entry.kind === 'golden').length, 10);
assert.equal(record.testCases.filter((entry) => entry.kind === 'boundary').length, 10);
assert.equal(record.testCases.filter((entry) => entry.kind === 'validation').length, 36);

for (const testCase of record.testCases) {
  const input = testCase.input;
  if (testCase.expectedError) {
    assert.equal(failure(input), testCase.expectedError, 'refusal: ' + testCase.name);
    continue;
  }
  const result = calculate(input);
  const expected = testCase.expected;
  for (const key of Object.keys(expected)) {
    assert.equal(result[key], expected[key], testCase.name + ' ' + key);
  }
  assert.equal(result.unit, input.unit, testCase.name + ' unit');
  assert.equal(result.strip, Number(input.strip), testCase.name + ' strip echo');
}

// ---- The catalog is the single place a name or alias may live.
const names = new Map();
for (const tool of catalog.tools) {
  for (const value of [tool.name, ...(tool.aliases || [])]) {
    const key = value.toLowerCase();
    if (!names.has(key)) names.set(key, new Set());
    names.get(key).add(tool.slug);
  }
}
for (const value of [record.name, ...record.aliases]) {
  const owners = names.get(value.toLowerCase());
  assert.equal(owners.size, 1, 'name or alias belongs to one tool: ' + value);
  assert.ok(owners.has(slug), 'name or alias belongs to this tool: ' + value);
}
assert.equal(catalog.tools.filter((tool) => tool.name === record.name).length, 1, 'the name appears once');

// ---- Page contract.
assert.ok(/<h1>Coplanar Waveguide Impedance Calculator<\/h1>/.test(html), 'heading');
assert.ok(/<form id="cpw-form" novalidate>/.test(html), 'form');
for (const id of ['in-strip', 'strip-help', 'in-gap', 'gap-help', 'in-height', 'height-help',
  'in-unit', 'unit-help', 'in-er', 'er-help', 'in-freq', 'freq-help', 'in-back', 'back-help',
  'err', 'run', 'reset', 'out', 'warn']) {
  assert.ok(html.includes('id="' + id + '"'), 'element id: ' + id);
}
for (const label of ['Centre strip width', 'Slot gap', 'Substrate thickness', 'Dimensions in',
  'Relative permittivity', 'Frequency', 'Back of substrate']) {
  assert.ok(html.includes('>' + label + '</label>'), 'label: ' + label);
}
assert.ok(/<option value="open" selected>open \(no back metal\)<\/option>/.test(html), 'open option');
assert.ok(/<option value="grounded">ground plane \(CBCPW\)<\/option>/.test(html), 'grounded option');
assert.ok(/<button type="submit" id="run">Calculate impedance<\/button>/.test(html), 'submit button');
assert.ok(/<button type="button" class="secondary" id="reset">Reset<\/button>/.test(html), 'reset button');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/aria-describedby="/.test(html), 'fields reference help text');
assert.ok(/no storage, uploads or network access/.test(html), 'the note states local only');
assert.ok(/\[hidden\]\{display:none!important\}/.test(html), 'hidden rows stay hidden');
assert.ok(!/https?:\/\//.test(html), 'no off-site links or requests');
assert.ok(!/<script[^>]+src="(?!\/assets\/)/.test(html), 'only local scripts');
assert.ok(!/\son(click|input|change|submit|keydown)=/.test(html), 'no inline event handlers');
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html),
  'page must not use the network or storage');
assert.equal(html.match(/<script/g).length, 3, 'theme init, shared app and the tool script');
assert.ok(html.includes('/assets/app.js'), 'shared script missing');
assert.ok(html.includes('/assets/style.css'), 'shared stylesheet missing');
assert.ok(/CoplanarCore/.test(html), 'core export present');
const ids = html.match(/\bid="[^"]+"/g).map((value) => value.slice(4, -1));
assert.equal(new Set(ids).size, ids.length, 'no duplicate ids');

console.log('coplanar waveguide impedance: ' + record.testCases.length + ' catalog cases, ' + rows
  + ' grid rows, ' + simpsonChecked + ' Simpson-integral checks, ' + swept
  + ' swept trials and the KiCad-equivalent rearrangement passed');
