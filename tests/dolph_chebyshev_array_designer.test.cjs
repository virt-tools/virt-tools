/* Dolph-Chebyshev array taper: the published 10-element -26 dB anchor, an
   independent weights oracle by sampled inverse DFT, the Chebyshev pattern
   identity, equal sidelobes, closed-form half-power and null angles against
   numerical scans, the half-wave directivity identity, a seeded sweep,
   refusals, catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'dolph-chebyshev-array-designer';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* dolph-chebyshev-core:start */';
const endMarker = '/* dolph-chebyshev-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|fetch\(|localStorage|navigator\./.test(core),
  'the core stays free of DOM and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = DolphChebyshevCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const DEG = Math.PI / 180;
const plain = (value) => JSON.parse(JSON.stringify(value));
const close = (actual, expected, label, tolerance = 1e-9) => {
  assert.ok(Number.isFinite(actual), label + ': not finite');
  assert.ok(Math.abs(actual - expected) <= tolerance,
    label + ': expected ' + expected + ', got ' + actual);
};
const solve = (input) => plain(C.calculate(input));
const failure = (input) => {
  try { C.calculate(input); } catch (error) { return error.message; }
  return null;
};

// ---------- Independent model: weights by sampling the Chebyshev pattern at
// psi_k = 2 pi k / N with the linear phase and inverting the DFT. The page
// builds the same polynomial with an integer-power coefficient recurrence, so
// the two derivations share no loop.
function chebyshevT(m, x) {
  if (Math.abs(x) <= 1) return Math.cos(m * Math.acos(x));
  const sign = (x < 0 && m % 2 === 1) ? -1 : 1;
  return sign * Math.cosh(m * Math.acosh(Math.abs(x)));
}
function oracleWeights(count, sllDb) {
  const R = Math.pow(10, sllDb / 20);
  const x0 = Math.cosh(Math.acosh(R) / (count - 1));
  const samples = [];
  for (let k = 0; k < count; k += 1) {
    const psi = 2 * Math.PI * k / count;
    const value = chebyshevT(count - 1, x0 * Math.cos(psi / 2)) / R;
    const phase = (count - 1) * psi / 2;
    samples.push([value * Math.cos(phase), value * Math.sin(phase)]);
  }
  const weights = [];
  for (let m = 0; m < count; m += 1) {
    let re = 0;
    for (let k = 0; k < count; k += 1) {
      const angle = 2 * Math.PI * k * m / count;
      re += samples[k][0] * Math.cos(angle) + samples[k][1] * Math.sin(angle);
    }
    weights.push(re / count);
  }
  const total = weights.reduce((sum, value) => sum + value, 0);
  return weights.map((value) => value / total);
}
function oraclePatternDb(count, sllDb, spacing, thetaDeg) {
  const R = Math.pow(10, sllDb / 20);
  const x0 = Math.cosh(Math.acosh(R) / (count - 1));
  const psi = 2 * Math.PI * spacing * Math.sin(thetaDeg * DEG);
  const value = Math.abs(chebyshevT(count - 1, x0 * Math.cos(psi / 2))) / R;
  return 20 * Math.log10(Math.max(value, 1e-12));
}
function uniformPatternDb(count, spacing, thetaDeg) {
  const psi = 2 * Math.PI * spacing * Math.sin(thetaDeg * DEG);
  const den = Math.sin(psi / 2);
  const value = Math.abs(den) < 1e-12 ? 1 : Math.abs(Math.sin(count * psi / 2) / (count * den));
  return 20 * Math.log10(Math.max(value, 1e-12));
}

// ---------- The published 10-element, half-wave, -26 dB worked example.
const anchor = solve({ elements: '10', spacing: '0.5', sidelobe: '26' });
close(anchor.x0, 1.085, 'published x0', 6e-4);
const anchorWeights = anchor.weights.slice(0, 5);
[0.361, 0.489, 0.711, 0.895, 1].forEach((expected, index) => {
  close(anchorWeights[index], expected, 'published weights from the end inward', 6e-4);
});
assert.deepEqual(anchor.weights.slice(5), anchor.weights.slice(0, 5).reverse(), 'weights are symmetric');
close(anchor.firstNullDeg, 16.01, 'published first null from broadside', 0.02);
close(90 - anchor.firstNullDeg, 73.99, 'published first null from the axis', 0.03);
close(anchor.hpbwDeg, 12.35, 'published half-power beamwidth', 0.02);
close(anchor.beamwidthRatio, 1.21, 'published broadening against uniform', 0.005);
assert.equal(anchor.sidelobeDb, -26, 'design level is reported as -26 dB');
assert.equal(anchor.edgeHeavy, false, 'not edge-heavy');
assert.equal(anchor.edgeSpike, false, 'no edge spike at -26 dB');

// ---------- Defaults agree with the HTML inputs and the core DEFAULTS.
assert.deepEqual(JSON.parse(JSON.stringify(C.DEFAULTS)), { elements: 8, spacing: 0.5, sidelobe: 30 });
for (const [id, value] of [['in-n', '8'], ['in-d', '0.5'], ['in-sll', '30']]) {
  assert.ok(new RegExp('id="' + id + '"[^>]*value="' + value + '"').test(html), 'input default matches the core: ' + id);
}
const defaultResult = solve({});
assert.equal(defaultResult.elements, 8, 'default elements');
assert.equal(defaultResult.spacing, 0.5, 'default spacing');
assert.equal(defaultResult.sidelobeDb, -30, 'default design level');
assert.equal(defaultResult.hpbwDeg, 16.44, 'default beamwidth');
assert.equal(defaultResult.x0, 1.1807, 'default x0');
assert.equal(defaultResult.firstNullDeg, 22.43, 'default first null');
assert.equal(defaultResult.apertureLambda, 3.5, 'default aperture');
assert.deepEqual(JSON.parse(JSON.stringify(solve({ elements: 8, spacing: 0.5, sidelobe: 30 }))), defaultResult,
  'plain numbers give the same answer as the defaults');

// ---------- Weights: symmetry, positivity, unit sum, and the IDFT oracle.
for (const count of [3, 4, 5, 7, 8, 9, 12, 16, 20, 32, 48, 64]) {
  for (const sllDb of [10, 15, 20, 26, 30, 40, 50]) {
    const result = solve({ elements: String(count), spacing: '0.5', sidelobe: String(sllDb) });
    assert.equal(result.weights.length, count, 'one weight per element: ' + count);
    assert.equal(result.weightsDb.length, count, 'one dB value per element: ' + count);
    const oracle = oracleWeights(count, sllDb);
    const maxOracle = Math.max(...oracle);
    const normalizedOracle = oracle.map((value) => value / maxOracle);
    const sum = oracle.reduce((total, value) => total + value, 0);
    close(sum, 1, 'oracle weights sum to one at ' + count + '/' + sllDb, 1e-9);
    for (let i = 0; i < count; i += 1) {
      assert.ok(oracle[i] > 0, 'all weights are positive at ' + count + '/' + sllDb);
      close(result.weights[i], normalizedOracle[i], 'relative weight ' + i + ' at ' + count + '/' + sllDb, 6e-4);
      close(result.weightsDb[i], 20 * Math.log10(Math.max(normalizedOracle[i], 1e-12)),
        'weight dB ' + i + ' at ' + count + '/' + sllDb, 0.006);
      close(result.weights[i], result.weights[count - 1 - i], 'weight symmetry at ' + count + '/' + sllDb, 1e-9);
    }
    close(Math.max(...result.weights), 1, 'largest weight is 1 at ' + count + '/' + sllDb, 1e-9);
    const minRelative = Math.min(...normalizedOracle);
    close(result.excitationRatioDb, -20 * Math.log10(minRelative), 'excitation ratio at ' + count + '/' + sllDb, 0.011);
    // The page's recurrence agrees with the sampled IDFT to machine precision.
    const pageFull = Array.from(C.weightsFor(count, Math.cosh(Math.acosh(Math.pow(10, sllDb / 20)) / (count - 1))));
    const maxPage = Math.max(...pageFull);
    for (let i = 0; i < count; i += 1) {
      close(pageFull[i] / maxPage, normalizedOracle[i], 'recurrence vs IDFT weight ' + i + ' at ' + count + '/' + sllDb, 1e-9);
    }
  }
}

// ---------- The pattern identity: the weights give |T(N-1)(x0 cos(psi/2))| / R.
for (const [count, sllDb] of [[3, 20], [5, 30], [8, 20], [8, 30], [16, 40], [32, 50], [64, 30]]) {
  const full = Array.from(C.weightsFor(count, Math.cosh(Math.acosh(Math.pow(10, sllDb / 20)) / (count - 1))));
  const result = solve({ elements: String(count), spacing: '0.5', sidelobe: String(sllDb) });
  close(C.patternDbAt(full, 0.5, 0), 0, 'pattern peak is 0 dB at ' + count + '/' + sllDb, 1e-9);
  for (let angle = -90; angle <= 90; angle += 0.5) {
    const pageDb = C.patternDbAt(full, 0.5, angle);
    const oracleDb = oraclePatternDb(count, sllDb, 0.5, angle);
    close(pageDb, oracleDb, 'pattern identity at ' + count + '/' + sllDb + ' ' + angle + ' deg', 1e-6);
    const roundedDb = C.patternDbAt(result.weights, 0.5, angle);
    if (oracleDb > -20) {
      assert.ok(Math.abs(roundedDb - oracleDb) < 0.02, 'rounded weights draw the same curve at ' + count + '/' + sllDb);
    } else if (oracleDb > -45) {
      assert.ok(Math.abs(roundedDb - oracleDb) < 0.6, 'rounded weights draw the same skirt at ' + count + '/' + sllDb);
    } else {
      assert.ok(roundedDb <= -43, 'rounded weights keep the null deep at ' + count + '/' + sllDb);
    }
  }
}

// ---------- Every sidelobe sits at the design level, not just the first.
for (const [count, sllDb] of [[5, 20], [8, 20], [8, 30], [8, 40], [16, 30], [32, 40], [64, 50]]) {
  const full = Array.from(C.weightsFor(count, Math.cosh(Math.acosh(Math.pow(10, sllDb / 20)) / (count - 1))));
  const result = solve({ elements: String(count), spacing: '0.5', sidelobe: String(sllDb) });
  let peak = -Infinity;
  let peakAngle = null;
  for (let angle = result.firstNullDeg + 0.01; angle <= 90; angle += 0.002) {
    const db = C.patternDbAt(full, 0.5, angle);
    if (db > peak) { peak = db; peakAngle = angle; }
  }
  close(peak, -sllDb, 'highest sidelobe equals the design level at ' + count + '/' + sllDb, 0.01);
  assert.ok(peakAngle > result.firstNullDeg, 'the sidelobe peak lies beyond the first null at ' + count + '/' + sllDb);
  // The first null is deep.
  assert.ok(C.patternDbAt(full, 0.5, result.firstNullDeg) < -60, 'first null is deep at ' + count + '/' + sllDb);
}

// ---------- Closed-form angles against a direct scan of the pattern.
for (const [count, spacing, sllDb] of [[8, 0.5, 20], [8, 0.5, 30], [10, 0.5, 26], [16, 0.5, 30], [5, 0.3, 20], [8, 0.25, 30], [12, 0.4, 26], [32, 0.5, 40], [4, 0.5, 50]]) {
  const result = solve({ elements: String(count), spacing: String(spacing), sidelobe: String(sllDb) });
  const full = Array.from(C.weightsFor(count, Math.cosh(Math.acosh(Math.pow(10, sllDb / 20)) / (count - 1))));
  // Half-power edge by scanning outward from broadside in 0.002 degree steps.
  let edge = null;
  for (let angle = 0; angle <= 90; angle += 0.002) {
    if (C.patternDbAt(full, spacing, angle) <= -3.0103) { edge = angle; break; }
  }
  if (result.hpbwDeg === null) {
    assert.equal(edge, null, 'half-power point is outside the view at ' + count + '/' + spacing + '/' + sllDb);
  } else {
    assert.ok(edge !== null, 'half-power point is inside the view at ' + count + '/' + spacing + '/' + sllDb);
    close(result.hpbwDeg, 2 * edge, 'half-power beamwidth matches the scan at ' + count + '/' + spacing + '/' + sllDb, 0.02);
  }
  // Uniform half-power point by bisection on the uniform array factor.
  const uni = solve({ elements: String(count), spacing: String(spacing), sidelobe: '20' });
  if (uni.uniformHpbwDeg !== null) {
    let edgeU = null;
    for (let angle = 0; angle <= 90; angle += 0.002) {
      if (uniformPatternDb(count, spacing, angle) <= -3.0103) { edgeU = angle; break; }
    }
    assert.ok(edgeU !== null, 'uniform half-power point is inside the view');
    close(uni.uniformHpbwDeg, 2 * edgeU, 'uniform beamwidth matches the scan at ' + count + '/' + spacing, 0.02);
    if (result.beamwidthRatio !== null) {
      close(result.beamwidthRatio, result.hpbwDeg / result.uniformHpbwDeg, 'beamwidth ratio is the quotient', 0.012);
    }
  }
  // First sidelobe peak: it sits on the first ripple between the first and second nulls.
  if (result.firstSidelobePeakDeg !== null) {
    const atPeak = C.patternDbAt(full, spacing, result.firstSidelobePeakDeg);
    close(atPeak, -sllDb, 'sidelobe peak level matches at ' + count + '/' + spacing, 0.01);
    const R = Math.pow(10, sllDb / 20);
    const x0 = Math.cosh(Math.acosh(R) / (count - 1));
    const xSecond = Math.cos(3 * Math.PI / (2 * (count - 1)));
    const sine2 = 2 * Math.acos(xSecond / x0) / (2 * Math.PI * spacing);
    assert.ok(result.firstSidelobePeakDeg > result.firstNullDeg, 'first sidelobe follows the first null at ' + count + '/' + spacing);
    if (sine2 <= 1) {
      assert.ok(result.firstSidelobePeakDeg < Math.asin(sine2) / DEG, 'first sidelobe peak precedes the second null at ' + count + '/' + spacing);
    }
    if (result.firstSidelobePeakDeg < 89.5) {
      const left = C.patternDbAt(full, spacing, result.firstSidelobePeakDeg - 0.5);
      const right = C.patternDbAt(full, spacing, result.firstSidelobePeakDeg + 0.5);
      assert.ok(left <= atPeak + 1e-6, 'peak is the top of the first ripple from the left at ' + count + '/' + spacing);
      assert.ok(right <= atPeak + 1e-6, 'peak is the top of the first ripple from the right at ' + count + '/' + spacing);
    }
  }
}

// ---------- Directivity: 1 / sum(w^2) at half-wave spacing, and the taper
// efficiency against the uniform array.
for (const [count, sllDb] of [[3, 20], [4, 20], [8, 20], [8, 30], [8, 40], [10, 26], [16, 30], [32, 40], [64, 50]]) {
  const result = solve({ elements: String(count), spacing: '0.5', sidelobe: String(sllDb) });
  const full = Array.from(C.weightsFor(count, Math.cosh(Math.acosh(Math.pow(10, sllDb / 20)) / (count - 1))));
  const squares = full.reduce((total, value) => total + value * value, 0);
  const directivity = 1 / squares;
  close(result.directivityDbi, 10 * Math.log10(directivity), 'half-wave directivity is 1/sum(w^2) at ' + count + '/' + sllDb, 0.006);
  close(result.directivityLossDb, 10 * Math.log10(directivity / count), 'taper loss against uniform at ' + count + '/' + sllDb, 0.006);
}
// Off half-wave the directivity is the hemisphere integral: integrate the
// page's own pattern and compare with the reported dBi.
for (const [count, spacing, sllDb] of [[8, 0.25, 30], [10, 0.4, 26], [16, 0.3, 20], [5, 0.3, 40]]) {
  const result = solve({ elements: String(count), spacing: String(spacing), sidelobe: String(sllDb) });
  const full = Array.from(C.weightsFor(count, Math.cosh(Math.acosh(Math.pow(10, sllDb / 20)) / (count - 1))));
  const steps = 1800;
  const step = Math.PI / steps;
  let total = 0;
  let uniformTotal = 0;
  for (let i = 0; i <= steps; i += 1) {
    const theta = -Math.PI / 2 + i * step;
    const angle = theta / DEG;
    const db = C.patternDbAt(full, spacing, angle);
    const power = Math.pow(10, db / 10);
    const dbU = uniformPatternDb(count, spacing, angle);
    const powerU = Math.pow(10, dbU / 10);
    const weight = (i === 0 || i === steps) ? 0.5 : 1;
    total += weight * power * Math.cos(theta);
    uniformTotal += weight * powerU * Math.cos(theta);
  }
  const D = 2 / (total * step);
  const Du = 2 / (uniformTotal * step);
  close(result.directivityDbi, 10 * Math.log10(D), 'integrated directivity at ' + count + '/' + spacing + '/' + sllDb, 0.05);
  close(result.directivityLossDb, 10 * Math.log10(D / Du), 'integrated taper loss at ' + count + '/' + spacing + '/' + sllDb, 0.05);
}

// ---------- Shape of the taper: edge-heavy at high design levels, edge spike
// at low ones, and the uniform beamwidth at the crossover.
const edgeHeavy = solve({ elements: '8', spacing: '0.5', sidelobe: '10' });
assert.equal(edgeHeavy.edgeHeavy, true, '-10 dB on 8 elements is edge-heavy');
assert.ok(edgeHeavy.beamwidthRatio < 1, 'edge-heavy taper is narrower than uniform');
assert.ok(edgeHeavy.weights[0] === 1, 'the end element is the largest');
const normalTaper = solve({ elements: '8', spacing: '0.5', sidelobe: '30' });
assert.equal(normalTaper.edgeHeavy, false, '-30 dB is centre-heavy');
assert.ok(normalTaper.beamwidthRatio > 1, 'the practical taper is wider than uniform');
const spike = solve({ elements: '32', spacing: '0.5', sidelobe: '40' });
assert.equal(spike.edgeHeavy, false, '-40 dB with 32 elements is centre-heavy');
assert.equal(spike.edgeSpike, true, 'the end element rises above its neighbour');
assert.ok(spike.weights[0] > spike.weights[1], 'edge element above the second element');
assert.ok(spike.weights[1] < spike.weights[2], 'the second element is the dip');

// ---------- Out-of-view edges are null rather than invented.
const noNull = solve({ elements: '5', spacing: '0.3', sidelobe: '40' });
assert.equal(noNull.firstNullDeg, null, 'first null outside the view');
assert.equal(noNull.nullToNullDeg, null, 'no null-to-null width outside the view');
assert.equal(noNull.firstSidelobePeakDeg, null, 'no sidelobe peak outside the view');
assert.ok(noNull.hpbwDeg > 0, 'the beamwidth is still inside the view');
assert.equal(noNull.edgeHeavy, false, 'not edge-heavy');
const clipped = solve({ elements: '3', spacing: '0.1', sidelobe: '20' });
assert.equal(clipped.hpbwDeg, null, 'half-power points beyond 90 degrees');
assert.equal(clipped.uniformHpbwDeg, null, 'the uniform beam is also wider than the view');
assert.equal(clipped.beamwidthRatio, null, 'no ratio when either beam is clipped');
assert.equal(clipped.firstNullDeg, null, 'no null in view');
assert.ok(clipped.directivityDbi > 0, 'directivity is still finite');
const three = solve({ elements: '3', spacing: '0.5', sidelobe: '20' });
assert.deepEqual(three.weights, [0.6111, 1, 0.6111], 'three-element weights');
assert.equal(three.firstSidelobePeakDeg, 90, 'the only sidelobe of a 3-element array peaks at endfire');
close(three.hpbwDeg, 40.38, 'three-element beamwidth', 0.01);
close(three.firstNullDeg, 53.61, 'three-element first null', 0.01);
const wide = solve({ elements: '64', spacing: '0.5', sidelobe: '50' });
assert.equal(wide.weights.length, 64, '64 weights');
assert.equal(wide.firstNullDeg, 3.84, '64-element first null');
assert.equal(wide.hpbwDeg, 2.41, '64-element beamwidth');
assert.equal(wide.apertureLambda, 31.5, '64-element aperture');
close(wide.weights[63], wide.weights[0], '64-element symmetry', 1e-9);

// ---------- Parameter parsing, boundaries and refusal messages.
for (const elements of ['3', '4', '64', ' 8 ', '+9', 3, 64]) {
  assert.equal(typeof solve({ elements, spacing: '0.5', sidelobe: '30' }).hpbwDeg, 'number', 'elements accepted: ' + JSON.stringify(elements));
}
for (const elements of ['2', '65', '0', '-4', '8.5', 'eight', '', '8.0', 2, 65, 8.5, NaN]) {
  assert.equal(failure({ elements, spacing: '0.5', sidelobe: '30' }), C.MESSAGES.elements, 'elements refused: ' + JSON.stringify(elements));
}
for (const spacing of ['0.1', '0.2', '0.25', '0.5', ' 0.4 ', 0.1, 0.5]) {
  assert.equal(typeof solve({ elements: '8', spacing, sidelobe: '30' }).directivityDbi, 'number', 'spacing accepted: ' + JSON.stringify(spacing));
}
for (const spacing of ['0.05', '0.51', '1', '0', '-0.25', 'half', '', '0.5.1', 0.9, NaN]) {
  assert.equal(failure({ elements: '8', spacing, sidelobe: '30' }), C.MESSAGES.spacing, 'spacing refused: ' + JSON.stringify(spacing));
}
for (const sidelobe of ['10', '20', '26', '50', ' 30 ', 10, 50]) {
  assert.equal(typeof solve({ elements: '8', spacing: '0.5', sidelobe }).directivityDbi, 'number', 'sidelobe accepted: ' + JSON.stringify(sidelobe));
}
for (const sidelobe of ['9.9', '50.1', '0', '-30', 'loud', '', '1e2', 9, 51, NaN]) {
  assert.equal(failure({ elements: '8', spacing: '0.5', sidelobe }), C.MESSAGES.sidelobe, 'sidelobe refused: ' + JSON.stringify(sidelobe));
}
assert.equal(failure({ elements: '', spacing: '0.05', sidelobe: '9' }), C.MESSAGES.elements, 'elements are checked first');
assert.equal(failure({ elements: '8', spacing: '0.05', sidelobe: '9' }), C.MESSAGES.spacing, 'spacing is checked second');
assert.ok(C.MESSAGES.elements.includes('3') && C.MESSAGES.elements.includes('64'), 'elements message states the range');
assert.ok(C.MESSAGES.spacing.includes('0.1') && C.MESSAGES.spacing.includes('0.5'), 'spacing message states the range');
assert.ok(C.MESSAGES.sidelobe.includes('10') && C.MESSAGES.sidelobe.includes('50'), 'sidelobe message states the range');

// ---------- A seeded sweep against the independent oracle.
function makeRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
const random = makeRandom(20261219);
let checked = 0;
for (let index = 0; index < 180; index += 1) {
  const count = 3 + Math.floor(random() * 62);
  const spacing = Math.round((0.1 + random() * 0.4) * 100) / 100;
  const sllDb = Math.round((10 + random() * 40) * 10) / 10;
  const input = { elements: String(count), spacing: String(spacing), sidelobe: String(sllDb) };
  const result = solve(input);
  const oracle = oracleWeights(count, sllDb);
  const R = Math.pow(10, sllDb / 20);
  const x0 = Math.cosh(Math.acosh(R) / (count - 1));
  const maxOracle = Math.max(...oracle);
  const relOracle = oracle.map((value) => value / maxOracle);
  close(result.x0, x0, 'oracle x0 at case ' + index, 6e-4);
  for (let i = 0; i < count; i += 1) {
    close(result.weights[i], relOracle[i], 'oracle weight ' + i + ' at case ' + index, 6e-4);
  }
  // closed-form half power
  const xh = Math.cosh(Math.acosh(R / Math.SQRT2) / (count - 1));
  const halfSine = 2 * Math.acos(xh / x0) / (2 * Math.PI * spacing);
  if (halfSine > 1) {
    assert.equal(result.hpbwDeg, null, 'oracle clips the beam at case ' + index);
  } else {
    assert.ok(Math.abs(result.hpbwDeg - 2 * Math.asin(halfSine) / DEG) < 0.006, 'oracle hpbw at case ' + index);
  }
  // first null and first sidelobe peak
  const xNull = Math.cos(Math.PI / (2 * (count - 1)));
  const nullSine = 2 * Math.acos(xNull / x0) / (2 * Math.PI * spacing);
  if (nullSine > 1) {
    assert.equal(result.firstNullDeg, null, 'oracle null outside view at case ' + index);
    assert.equal(result.nullToNullDeg, null, 'oracle null-to-null outside view at case ' + index);
  } else {
    assert.ok(Math.abs(result.firstNullDeg - Math.asin(nullSine) / DEG) < 0.006, 'oracle first null at case ' + index);
    close(result.nullToNullDeg, 2 * result.firstNullDeg, 'null-to-null is twice the first null at case ' + index, 0.011);
  }
  const xPeak = Math.cos(Math.PI / (count - 1));
  const peakSine = 2 * Math.acos(xPeak / x0) / (2 * Math.PI * spacing);
  if (peakSine > 1) assert.equal(result.firstSidelobePeakDeg, null, 'oracle sidelobe peak outside view at case ' + index);
  else assert.ok(Math.abs(result.firstSidelobePeakDeg - Math.asin(peakSine) / DEG) < 0.006, 'oracle sidelobe peak at case ' + index);
  // directivity at half-wave has the closed form; other spacings are bounded
  if (spacing === 0.5) {
    close(result.directivityDbi, 10 * Math.log10(1 / oracle.reduce((t, v) => t + v * v, 0)), 'oracle directivity at case ' + index, 0.006);
  }
  assert.ok(result.directivityLossDb > -6.5 && result.directivityLossDb < 0.8, 'taper loss stays small at case ' + index);
  assert.ok(result.directivityDbi > 0 && result.directivityDbi <= 10 * Math.log10(count) + 0.1, 'directivity is plausible at case ' + index);
  assert.ok(result.hpbwDeg === null || (result.hpbwDeg > 0 && result.hpbwDeg <= 180), 'beamwidth is in range at case ' + index);
  assert.equal(typeof result.edgeHeavy, 'boolean', 'edge-heavy flag at case ' + index);
  assert.equal(typeof result.edgeSpike, 'boolean', 'edge-spike flag at case ' + index);
  if (result.beamwidthRatio !== null && result.hpbwDeg !== null && result.uniformHpbwDeg !== null) {
    close(result.beamwidthRatio, result.hpbwDeg / result.uniformHpbwDeg, 'ratio quotient at case ' + index, 0.012);
  }
  checked += 1;
}
assert.equal(checked, 180, 'the seeded sweep ran');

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
assert.ok(cases >= 45, 'the catalog carries at least forty-five cases');
assert.ok(replayed >= 500, 'the golden cases publish their fields');

// ---------- Catalog metadata and the page contract.
assert.equal(record.name, 'Dolph-Chebyshev Array Taper Designer', 'name');
assert.equal(record.category, 'Communications Engineering', 'category');
assert.equal(record.subcategory, 'Estimation & calculation', 'subcategory');
assert.equal(record.risk, 'low', 'risk: a design arithmetic aid');
assert.equal(record.maturity, 'draft', 'maturity is draft');
assert.equal(record.reviewedAt, null, 'not yet reviewed');
assert.equal(record.listed, true, 'listed');
assert.equal(record.added, '2026-12-19T17:42:00Z', 'added date');
assert.ok(record.description.length > 120, 'description states the inputs and outputs');
assert.equal(record.sources.length, 3, 'three sources');
for (const source of record.sources) {
  assert.match(source.url, /^https?:\/\//, 'source has a URL');
  assert.ok(source.title.length > 80, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url.includes('ohmwork.dev/learn/em3/dolph-chebyshev')), 'the worked-example source');
assert.ok(record.sources.some((source) => source.url.endsWith('1593795879.pdf')), 'the textbook chapter source');
assert.ok(record.sources.some((source) => source.url.includes('wikipedia.org/wiki/Chebyshev_polynomials')), 'the Chebyshev polynomial source');
assert.ok(/T_\{N-1\}\(x0 cos\(psi\/2\)\)/.test(record.method), 'method states the Chebyshev array factor');
assert.ok(/x0 = cosh\(acosh\(R\)\/\(N-1\)\)/.test(record.method), 'method states x0');
assert.ok(/10 to 50 dB/.test(record.method) && /3 to 64/.test(record.method), 'method states the limits');
assert.ok(/0\.1 to 0\.5 wavelengths/.test(record.method), 'method states the spacing limit');
assert.ok(/0\.895, 0\.711, 0\.489, 0\.361/.test(record.method), 'method cites the published anchor');
assert.ok(/broadside only: steering/i.test(record.method), 'method states the broadside scope');
assert.ok(/browser/.test(record.method), 'method documents local execution');
assert.ok(record.method.length > 2000, 'the method explains the model and its limits');
assert.ok(record.guidance && record.guidance.length > 80, 'guidance explains the scope');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
for (const alias of ['Dolph-Chebyshev Array Designer', 'Chebyshev Taper Calculator', 'Array Taper Designer']) {
  assert.ok(record.aliases.includes(alias), 'alias present: ' + alias);
}
for (const tag of ['communications-engineering', 'dolph-chebyshev', 'sidelobe', 'amplitude-taper']) {
  assert.ok(record.tags.includes(tag), 'tag present: ' + tag);
}
assert.equal(catalog.tools.length, 3105, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2843, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Communications Engineering').length, 82, 'Communications Engineering count');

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
assert.ok(requestedIds.length >= 15, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
for (const id of ['in-n', 'in-d', 'in-sll']) {
  assert.ok(html.includes('<label class="f" for="' + id + '"'), 'control is labelled: ' + id);
}
assert.equal((html.match(/<button type="button" data-n=/g) || []).length, 4, 'four example chips');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/@media \(max-width:600px\)/.test(html), 'the layout collapses on narrow screens');
assert.ok(/@media \(max-width:480px\)/.test(html) && /data-label/.test(html), 'the weights table stacks on phones');
assert.ok(/overflow-wrap:anywhere/.test(html), 'long values wrap');
assert.ok(/textContent/.test(html), 'the page writes values as text');
assert.ok(/createElementNS/.test(html), 'the pattern is drawn as inline SVG');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
const withoutNamespaces = html.replace(/http:\/\/www\.w3\.org\/2000\/svg/g, '');
assert.ok(!/https?:\/\//.test(withoutNamespaces), 'no external URLs beyond the SVG namespace');
assert.ok(!/<img\b|<iframe\b|@import|<link[^>]+href="(?!\/assets\/style\.css)/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(!/\son[a-z]+=\"/i.test(html.replace(/<script[\s\S]*?<\/script>/g, '')), 'no inline event handlers');

console.log('dolph-chebyshev array: ' + checked + ' seeded sketches against an independent IDFT oracle, '
  + 'published 10-element -26 dB anchor, pattern identity and equal sidelobes, directivity identity, '
  + replayed + ' catalog fields across ' + cases + ' cases replayed; page contract passes');
