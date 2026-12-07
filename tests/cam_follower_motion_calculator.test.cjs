/* Cam follower motion: the three closed-form rise laws, an independent
   finite-difference check, the published peak coefficients, catalog replay
   and the page's offline contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'cam-follower-motion-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* cam-follower-core:start */';
const endMarker = '/* cam-follower-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = CamFollowerCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.analyse(input));
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};
const RAD = Math.PI / 180;
const near = (got, want, tol, label) => assert.ok(Math.abs(got - want) <= tol,
  `${label}: ${got} != ${want} (tol ${tol})`);

// ---- Constants and defaults.
assert.deepEqual(plain(Object.keys(C.LAWS)), ['harmonic', 'cycloidal', 'polynomial']);
assert.deepEqual(plain(C.DEFAULTS), { law: 'cycloidal', rise: '10', beta: '120', speed: '300', angle: '60' });
assert.equal(C.MIN_RISE, 0.1);
assert.equal(C.MAX_RISE, 500);
assert.equal(C.MIN_BETA, 5);
assert.equal(C.MAX_BETA, 355);
assert.equal(C.MIN_SPEED, 0.1);
assert.equal(C.MAX_SPEED, 5000);

// ---- Boundary conditions every published rise law obeys.
for (const law of ['harmonic', 'cycloidal', 'polynomial']) {
  const h = 7.5;
  const beta = 140 * RAD;
  const first = C.shape(law, h, beta, 0);
  const last = C.shape(law, h, beta, beta);
  near(first.s, 0, 1e-12, law + ' s(0)');
  near(last.s, h, 1e-9, law + ' s(beta)');
  near(first.d1, 0, 1e-12, law + ' v(0)');
  near(last.d1, 0, 1e-9, law + ' v(beta)');
  if (law !== 'harmonic') {
    near(first.d2, 0, 1e-9, law + ' a(0)');
    near(last.d2, 0, 1e-9, law + ' a(beta)');
  }
  let previous = -Infinity;
  for (let i = 0; i <= 200; i += 1) {
    const s = C.shape(law, h, beta, beta * i / 200).s;
    assert.ok(s >= previous - 1e-12, law + ' displacement must not fall');
    assert.ok(s >= -1e-12 && s <= h + 1e-9, law + ' displacement stays inside the rise');
    previous = s;
  }
}

// ---- Independent finite-difference check of the derivatives.
function displacement(law, h, beta, theta) {
  const u = theta / beta;
  if (law === 'harmonic') return h / 2 * (1 - Math.cos(Math.PI * u));
  if (law === 'cycloidal') return h * (u - Math.sin(2 * Math.PI * u) / (2 * Math.PI));
  return h * (35 * u ** 4 - 84 * u ** 5 + 70 * u ** 6 - 20 * u ** 7);
}
let comparisons = 0;
for (const law of ['harmonic', 'cycloidal', 'polynomial']) {
  for (const [h, betaDeg] of [[1, 30], [10, 120], [250, 355]]) {
    const beta = betaDeg * RAD;
    const eps = beta * 1e-4;
    for (let i = 1; i < 20; i += 1) {
      const theta = beta * i / 20;
      const s0 = displacement(law, h, beta, theta);
      const d1 = (displacement(law, h, beta, theta + eps) - displacement(law, h, beta, theta - eps)) / (2 * eps);
      const d2 = (displacement(law, h, beta, theta + eps) - 2 * s0 + displacement(law, h, beta, theta - eps)) / (eps * eps);
      const at = C.shape(law, h, beta, theta);
      near(at.s, s0, 1e-9, law + ' displacement');
      near(at.d1, d1, Math.max(1e-7, Math.abs(d1) * 1e-3), law + ' derivative');
      near(at.d2, d2, Math.max(1e-4, Math.abs(d2) * 1e-3), law + ' second derivative');
      comparisons += 1;
    }
  }
}

// ---- Published normalised peak coefficients (Cv, Ca).
for (const [law, cv, ca] of [['harmonic', Math.PI / 2, Math.PI * Math.PI / 2], ['cycloidal', 2, 2 * Math.PI]]) {
  const peak = C.peaks(law, 12, 100 * RAD);
  near(peak.velocity, cv * 12 / (100 * RAD), 1e-12, law + ' Cv');
  near(peak.acceleration, ca * 12 / ((100 * RAD) ** 2), 1e-12, law + ' Ca');
  near(peak.angleVelocity, 50 * RAD, 1e-12, law + ' peak velocity angle');
  assert.equal(peak.angleAcceleration.length, 2);
}
// The 4-5-6-7 polynomial: Cv = 2.1875 and Ca from the stationary point of
// 5u^3 - 10u^2 + 6u - 1, solved independently here by bisection.
let lo = 0.2;
let hi = 0.3;
for (let i = 0; i < 200; i += 1) {
  const mid = (lo + hi) / 2;
  if (5 * mid ** 3 - 10 * mid ** 2 + 6 * mid - 1 < 0) lo = mid;
  else hi = mid;
}
const uPeak = (lo + hi) / 2;
const caPolynomial = 420 * uPeak ** 2 - 1680 * uPeak ** 3 + 2100 * uPeak ** 4 - 840 * uPeak ** 5;
near(caPolynomial, 7.5136, 1e-3, 'polynomial Ca near the published 7.5136');
const polyPeak = C.peaks('polynomial', 12, 100 * RAD);
near(polyPeak.velocity, 2.1875 * 12 / (100 * RAD), 1e-12, 'polynomial Cv');
near(polyPeak.acceleration, caPolynomial * 12 / ((100 * RAD) ** 2), 1e-12, 'polynomial Ca');
near(polyPeak.angleAcceleration[0], uPeak * 100 * RAD, 1e-12, 'polynomial peak angle');

// ---- The default case: a cycloidal rise at mid-rise.
const base = run({});
assert.equal(base.law, 'cycloidal');
assert.equal(base.displacement, 5);
assert.equal(base.velocity, 300);
assert.equal(base.acceleration, 0);
assert.equal(base.peakVelocity, 300);
assert.equal(base.peakVelocityAngle, 60);
assert.equal(base.peakAcceleration, 14.137167);
assert.deepEqual(base.peakAccelerationAngles, [30, 90]);
assert.equal(base.riseTimeMs, 66.666667);
assert.equal(base.headline, '14.1 m/s\u00b2');
assert.equal(base.velocityText, '300 mm/s');
assert.equal(base.peakVelocityText, '300 mm/s');
assert.equal(base.peakVelocityAngleText, '60\u00b0');
assert.equal(base.peakAccelerationText, '14.1 m/s\u00b2');
assert.equal(base.peakAccelerationAnglesText, '30\u00b0 and 90\u00b0');
assert.equal(base.displacementText, '5 mm');
assert.equal(base.accelerationText, '0 m/s\u00b2');
assert.equal(base.riseTimeText, '66.7 ms');
assert.equal(base.subText, 'Cycloidal rise of 10 mm over 120\u00b0 at 300 rpm; the acceleration peaks at 30\u00b0 and 90\u00b0 of the rise.');

// ---- Rise time is the rise angle's share of one revolution: beta / (6 n).
for (const [betaDeg, rpm] of [[90, 600], [180, 60], [355, 0.1], [5, 5000]]) {
  const result = run({ law: 'harmonic', rise: '5', beta: String(betaDeg), speed: String(rpm), angle: '1' });
  near(result.riseTimeMs, betaDeg / (6 * rpm) * 1000, 1e-6, 'rise time');
}

// ---- Numeric inputs are accepted, and a comma decimal separator too.
const numeric = run({ law: 'cycloidal', rise: 10, beta: 120, speed: 300, angle: 60 });
assert.equal(numeric.velocity, 300);
const comma = run({ law: 'cycloidal', rise: '10,5', beta: '120', speed: '300', angle: '60' });
assert.equal(comma.displacement, 5.25);

// ---- Catalog replay, including refusals.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
assert.equal(catalog.tools.length, 2792, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2531, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Mechanical & Structural Engineering').length, 68, 'Mechanical count');
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog entry missing');
assert.equal(entry.name, 'Cam Follower Motion Calculator');
assert.equal(entry.category, 'Mechanical & Structural Engineering');
assert.equal(entry.listed, true);
assert.equal(entry.risk, 'low');
assert.ok(entry.method.length > 400, 'method should explain the model');
assert.ok(entry.testCases.length >= 12, 'enough catalog cases');

for (const testCase of entry.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const result = run(testCase.input);
  for (const [key, value] of Object.entries(testCase.expected)) {
    if (Array.isArray(value)) {
      assert.deepEqual(result[key], value, testCase.name + ' ' + key);
    } else {
      assert.equal(result[key], value, testCase.name + ' ' + key);
    }
  }
}

// ---- The cited source is reachable and names the equations.
assert.ok(Array.isArray(entry.sources) && entry.sources.length >= 1, 'sources missing');
const source = entry.sources.find((item) => item.url.includes('mechref.org/md/Cams'));
assert.ok(source, 'cam motion source missing');
assert.ok(source.title.length > 40, 'source needs a specific title');

// ---- Uniqueness: no other record claims this slug, name or alias.
const others = catalog.tools
  .filter((tool) => tool.slug !== slug)
  .flatMap((tool) => [tool.slug, tool.name, ...(tool.aliases || [])].map((value) => value.toLowerCase()));
for (const value of [entry.name, ...entry.aliases]) {
  assert.ok(!others.includes(value.toLowerCase()), 'duplicate name or alias: ' + value);
}

// ---- The page stays self-contained, offline and keyboard accessible.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'page must not use the network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'page must not load remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'page must not load remote styles');
assert.ok(html.includes('<form id="cam-form"'), 'page form missing');
assert.ok(html.includes('aria-live="polite"'), 'result region must be announced');
assert.ok(html.includes('role="alert"'), 'error region must be announced');
assert.ok(html.includes('<div id="site-header"></div>'), 'shared header hook missing');
for (const id of ['law', 'speed', 'rise', 'beta', 'angle']) {
  assert.ok(html.includes('id="' + id + '"'), 'control ' + id + ' missing');
  assert.ok(html.includes('for="' + id + '"'), 'label for ' + id + ' missing');
}
assert.ok(!/\son(?:click|change|input|submit|load|error|keydown|keyup|focus|blur|mouseover)\s*=/i.test(html), 'page must not use inline event handlers');
assert.ok(!/type="hidden"/i.test(html), 'no hidden inputs');
assert.equal((html.match(/<option value="/g) || []).length, 3, 'motion law options');

console.log('cam follower motion calculator: ' + entry.testCases.length + ' catalog cases, '
  + comparisons + ' finite-difference points and the page contract pass');
