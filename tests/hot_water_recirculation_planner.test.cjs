/* Hot water recirculation planning: the fixture comes from a separate Python
   reference written in US units (inches, feet, BTU) and converted to SI, plus
   the identities that follow from the geometry, the energy balance and the
   cylindrical-resistance model, and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'hot-water-recirculation-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* hwrcore:start */';
const endMarker = '/* hwrcore:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = HotWaterCore;', sandbox);
const C = sandbox.module.exports;

const fixture = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/hot_water_recirculation_vectors.json'), 'utf8'));
const near = (actual, expected, label, tolerance) => {
  const tol = tolerance === undefined ? 1e-9 : tolerance;
  assert.ok(Number.isFinite(actual), label + ': ' + actual + ' is not a finite number');
  assert.ok(Math.abs(actual - expected) <= tol * Math.max(1, Math.abs(expected)),
    label + ': ' + actual + ' is not within ' + tol + ' of ' + expected);
};
const run = (input) => C.plan(input);
const failure = (input) => {
  try { C.plan(input); } catch (error) { return error.message; }
  return null;
};
const compare = (actual, expected, label) => {
  for (const key of Object.keys(expected)) {
    if (typeof expected[key] === 'number') {
      near(actual[key], expected[key], label + ' ' + key, 1e-5);
    } else if (expected[key] === null) {
      assert.equal(actual[key], null, label + ' ' + key);
    } else {
      assert.equal(actual[key], expected[key], label + ' ' + key);
    }
  }
  assert.deepEqual(Object.keys(actual).sort(), Object.keys(expected).sort(), label + ' fields');
};

// ---- The limits and units the page turns on.
assert.deepEqual(JSON.stringify(C.LIMITS), JSON.stringify({
  us: { run: [5, 300], ret: [0, 300], hot: [90, 180], ambient: [34, 110], inlet: [34, 90], flow: [0.25, 10], draws: [1, 200], hours: [0, 24], eff: [50, 100] },
  metric: { run: [1.5, 100], ret: [0, 100], hot: [32, 82], ambient: [1, 43], inlet: [1, 32], flow: [1, 40], draws: [1, 200], hours: [0, 24], eff: [50, 100] }
}));
assert.equal(C.UNITS.us.volume, 'gal');
assert.equal(C.UNITS.metric.volume, 'L');
assert.equal(C.PIPES['copper-l-34'].idIn, 0.785);
assert.equal(C.PIPES['pex-12'].idIn, 0.485);
assert.equal(C.INSULATION.none.mm, 0);

// ---- The fixture: golden, boundary and validation cases from the reference.
for (const item of fixture.cases) {
  if (item.expectedError) {
    assert.equal(failure(item.input), item.expectedError, '[' + item.name + '] expected "' + item.expectedError + '"');
  } else {
    compare(run(item.input), item.expected, '[' + item.name + ']');
  }
}
assert.equal(fixture.cases.filter((item) => item.kind === 'golden').length, 12, 'twelve golden cases');
assert.equal(fixture.cases.filter((item) => item.kind === 'boundary').length, 16, 'sixteen boundary cases');
assert.equal(fixture.cases.filter((item) => item.kind === 'validation').length, 16, 'sixteen validation cases');

// ---- Identities: the volume is the bore area times the run, the wait is the
// volume over the flow, the waste scales with the draws, the reheat is the
// volume raised through the rise, and the loop loss is the per-metre loss
// times the loop length.
const GAL = 3.785411784;
for (const pipe of Object.keys(C.PIPES)) {
  for (const unit of ['us', 'metric']) {
    const idM = C.PIPES[pipe].idIn * 0.0254;
    const inputs = unit === 'us'
      ? { pipe, unit, run: '37', ret: '23', hot: '125', ambient: '64', inlet: '48', flow: '2.2', draws: '17', hours: '9', eff: '85', insulation: 'fiberglass-12' }
      : { pipe, unit, run: '11.3', ret: '7.1', hot: '51.7', ambient: '17.8', inlet: '8.9', flow: '8.3', draws: '17', hours: '9', eff: '85', insulation: 'fiberglass-12' };
    const out = run(inputs);
    const runM = unit === 'us' ? 37 * 0.3048 : 11.3;
    const flowLpm = unit === 'us' ? 2.2 * GAL : 8.3;
    near(out.volumeL, Math.PI / 4 * idM * idM * runM * 1000, pipe + ' ' + unit + ' volume');
    near(out.waitSeconds, out.volumeL / flowLpm * 60, pipe + ' ' + unit + ' wait');
    near(out.waterPerDayL, out.volumeL * 17, pipe + ' ' + unit + ' daily waste');
    near(out.waterPerYearL, out.waterPerDayL * 365, pipe + ' ' + unit + ' yearly waste');
    near(out.reheatKwhPerYear, out.reheatKwhPerDraw * 17 * 365, pipe + ' ' + unit + ' reheat');
    near(out.loopLengthM, runM + (unit === 'us' ? 23 * 0.3048 : 7.1), pipe + ' ' + unit + ' loop length');
    near(out.standbyW, out.standbyWPerM * out.loopLengthM, pipe + ' ' + unit + ' standby');
    near(out.netKwhPerYear, out.loopKwhPerYear - out.reheatKwhPerYear, pipe + ' ' + unit + ' net');
    assert.ok(out.loopKwhPerYear >= 0 && out.standbyW > 0, pipe + ' ' + unit + ' positive loss');
    if (out.breakEvenHoursPerDay !== null) {
      near(out.breakEvenHoursPerDay * out.standbyW * 365 / 1000 / 0.85, out.reheatKwhPerYear, pipe + ' ' + unit + ' break-even');
    }
  }
}

// ---- The same physical installation entered in US or metric units lands on
// the same SI result, because the core converts each field to SI before doing
// any arithmetic.
const usCase = run({ pipe: 'copper-l-1', insulation: 'elastomeric-34', unit: 'us', run: '80', ret: '80', hot: '140', ambient: '70', inlet: '50', flow: '2.5', draws: '25', hours: '10', eff: '90' });
const metricCase = run({
  pipe: 'copper-l-1', insulation: 'elastomeric-34', unit: 'metric',
  run: String(80 * 0.3048), ret: String(80 * 0.3048),
  hot: String((140 - 32) * 5 / 9), ambient: String((70 - 32) * 5 / 9), inlet: String((50 - 32) * 5 / 9),
  flow: String(2.5 * GAL), draws: '25', hours: '10', eff: '90'
});
for (const key of ['volumeL', 'waitSeconds', 'waterPerYearL', 'reheatKwhPerYear', 'standbyW', 'loopKwhPerYear', 'netKwhPerYear', 'breakEvenHoursPerDay', 'loopLengthM']) {
  near(metricCase[key], usCase[key], 'unit equivalence ' + key, 1e-6);
}

// ---- The heat loss rises with the temperature difference and falls with
// insulation; bare pipe loses more than an insulated one of the same size; a
// thicker wall loses less than a thinner one; the loss is proportional to the
// loop length.
const bare = run({ pipe: 'copper-l-12', insulation: 'none', unit: 'us', run: '30', ret: '30', hot: '140', ambient: '70', inlet: '50', flow: '1.5', draws: '10', hours: '8', eff: '100' });
const thin = run({ pipe: 'copper-l-12', insulation: 'fiberglass-12', unit: 'us', run: '30', ret: '30', hot: '140', ambient: '70', inlet: '50', flow: '1.5', draws: '10', hours: '8', eff: '100' });
const thick = run({ pipe: 'copper-l-12', insulation: 'fiberglass-1', unit: 'us', run: '30', ret: '30', hot: '140', ambient: '70', inlet: '50', flow: '1.5', draws: '10', hours: '8', eff: '100' });
assert.ok(bare.standbyW > thin.standbyW && thin.standbyW > thick.standbyW, 'insulation order');
const warmer = run({ pipe: 'copper-l-12', insulation: 'fiberglass-12', unit: 'us', run: '30', ret: '30', hot: '160', ambient: '70', inlet: '50', flow: '1.5', draws: '10', hours: '8', eff: '100' });
assert.ok(warmer.standbyW > thin.standbyW, 'bigger rise loses more');
const longer = run({ pipe: 'copper-l-12', insulation: 'fiberglass-12', unit: 'us', run: '60', ret: '60', hot: '140', ambient: '70', inlet: '50', flow: '1.5', draws: '10', hours: '8', eff: '100' });
near(longer.standbyW, thin.standbyW * 2, 'loss scales with length', 1e-12);

// ---- A loop whose return leg is zero still loses heat along the run, and a
// room warmer than the water gives no standby loss instead of a negative one.
const noReturn = run({ pipe: 'copper-l-34', insulation: 'none', unit: 'us', run: '40', ret: '0', hot: '120', ambient: '68', inlet: '50', flow: '1.5', draws: '10', hours: '8', eff: '100' });
near(noReturn.loopLengthM, noReturn.runLengthM, 'no return leg');
assert.equal(noReturn.standbyWPerM > 0, true);
const hotRoom = run({ pipe: 'copper-l-34', insulation: 'none', unit: 'us', run: '40', ret: '40', hot: '90', ambient: '110', inlet: '50', flow: '1.5', draws: '10', hours: '8', eff: '100' });
assert.equal(hotRoom.standbyW, 0);
assert.equal(hotRoom.loopKwhPerYear, 0);
assert.equal(hotRoom.breakEvenHoursPerDay, null);

// ---- The page contract: it ships the shared header and styles, the form, the
// output region and a reset, and it reads no stored data or network.
assert.ok(/<div id="site-header"><\/div>/.test(html), 'shared header mount');
assert.ok(html.includes('/assets/style.css'), 'shared stylesheet');
assert.ok(/<form id="hwrc-form"/.test(html), 'form');
assert.ok(/id="hwrc-out"/.test(html), 'output region');
assert.ok(/id="reset"/.test(html), 'reset button');
assert.ok(!/localStorage|sessionStorage|fetch\s*\(|XMLHttpRequest|navigator\.sendBeacon/.test(html), 'no storage or network');
assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML/.test(html), 'no raw HTML sinks');
