/* Regression checks for the true position and bonus tolerance calculator: every
   catalog case is replayed against the page core, the diametric error and bonus
   are recomputed independently with Math.hypot and exact departures, the
   hand-worked lines are pinned, isotropy and monotonicity are asserted, and the
   page's offline and accessible contract is checked. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'true-position-tolerance-calculator';
const file = path.join(root, 'frontend/tools', slug, 'index.html');
const html = fs.readFileSync(file, 'utf8');
const start = html.indexOf('/* truepos-core:start */');
const end = html.indexOf('/* truepos-core:end */');
assert.ok(start > -1 && end > start, 'true position core markers missing');
const core = html.slice(start, html.indexOf('*/', end) + 2);
const sandbox = { module: {}, String, Math, RegExp, Number, Error, isFinite };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = TruePosition;', sandbox);
const T = sandbox.module.exports;

const design = (input) => T.design(input);
const failure = (input) => {
  try {
    design(input);
  } catch (error) {
    return error.message;
  }
  return null;
};

const catalog = JSON.parse(
  fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8')
);
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog entry missing');
assert.equal(entry.listed, true);
assert.equal(entry.category, 'Mechanical & Structural Engineering');
assert.equal(entry.subcategory, 'Estimation & calculation');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.ok(entry.tags.includes('true-position'));
assert.ok(entry.tags.includes('bonus-tolerance'));
assert.ok(entry.sources.length >= 2, 'the position and bonus references are expected');
for (const source of entry.sources) {
  assert.ok(/^https:\/\//.test(source.url), 'source needs an https url');
}

// --- every catalog case, replayed against the page core --------------------
const seen = new Set();
const kinds = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of entry.testCases) {
  assert.ok(!seen.has(testCase.name), 'duplicate case name ' + testCase.name);
  seen.add(testCase.name);
  kinds[testCase.kind] += 1;
  if (testCase.expectedError) {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
  } else {
    const result = design(testCase.input);
    for (const key of Object.keys(testCase.expected)) {
      assert.deepEqual(result[key], testCase.expected[key],
        testCase.name + ': ' + key);
    }
  }
}
assert.ok(entry.testCases.length >= 40, 'catalog case count dropped');
assert.ok(kinds.golden >= 15 && kinds.boundary >= 10 && kinds.validation >= 14,
  'case mix drifted');

// --- second route: Math.hypot and exact departures, never reading a value the
// page returned. ------------------------------------------------------------
const close = (actual, expected, message) => assert.ok(
  Math.abs(actual - expected) <= 1e-6,
  message + ' (got ' + actual + ', want ' + expected + ')'
);

for (const testCase of entry.testCases) {
  if (testCase.expectedError) continue;
  const input = testCase.input;
  const result = design(input);
  const dx = Number(input.dx);
  const dy = Number(input.dy);
  const tolerance = Number(input.tolerance);
  const hole = (input.feature || 'hole') === 'hole';
  let bonus = 0;
  if ((input.condition || 'mmc') === 'mmc') {
    const mmc = Number(input.mmc);
    const actual = Number(input.actual);
    bonus = hole ? actual - mmc : mmc - actual;
  }
  close(result.radial, Math.hypot(dx, dy), testCase.name + ': radial');
  close(result.deviation, 2 * Math.hypot(dx, dy), testCase.name + ': deviation');
  close(result.bonus, bonus, testCase.name + ': bonus');
  close(result.total, tolerance + bonus, testCase.name + ': total');
  close(result.margin, tolerance + bonus - 2 * Math.hypot(dx, dy),
    testCase.name + ': margin');
  assert.equal(result.pass, result.deviation <= result.total + 1e-9,
    testCase.name + ': verdict');
  if (bonus === 0) assert.equal(result.bonus, 0, testCase.name + ': bonus should be zero');
}

// --- hand-worked examples, written down before the code was trusted --------
const base = design({ feature: 'hole', condition: 'mmc', unit: 'mm',
  mmc: '10', actual: '10.05', tolerance: '0.10', dx: '0.03', dy: '0.04' });
assert.equal(base.bonus, 0.05);      // 10.05 - 10.00
assert.equal(base.total, 0.15);
assert.equal(base.radial, 0.05);     // 3-4-5 triangle
assert.equal(base.deviation, 0.1);   // twice the radial offset
assert.equal(base.margin, 0.05);
assert.equal(base.pass, true);

const mmc = design({ feature: 'hole', condition: 'mmc', unit: 'mm',
  mmc: '10', actual: '10', tolerance: '0.10', dx: '0.02', dy: '0.015' });
assert.equal(mmc.bonus, 0);
assert.equal(mmc.total, 0.1);
assert.equal(mmc.pass, true);

const inches = design({ feature: 'hole', condition: 'mmc', unit: 'in',
  mmc: '0.625', actual: '0.625', tolerance: '0.008', dx: '0.003', dy: '0.002' });
assert.equal(inches.deviation, 0.007211);   // the .007 in the GD&T Basics example
assert.equal(inches.pass, true);

const shaft = design({ feature: 'shaft', condition: 'mmc', unit: 'mm',
  mmc: '10', actual: '9.95', tolerance: '0.10', dx: '0', dy: '0' });
assert.equal(shaft.bonus, 0.05);            // MMC minus actual for an external feature
assert.equal(shaft.total, 0.15);

const rfs = design({ condition: 'rfs', tolerance: '0.1', dx: '0.05', dy: '0', unit: 'mm' });
assert.equal(rfs.bonus, 0);
assert.equal(rfs.total, 0.1);
assert.equal(rfs.pass, true);               // exactly on the boundary still passes

const zero = design({ feature: 'hole', condition: 'mmc', unit: 'mm',
  mmc: '10', actual: '10.05', tolerance: '0', dx: '0', dy: '0' });
assert.equal(zero.total, 0.05);             // zero tolerance at MMC, all of it bonus
assert.equal(zero.pass, true);

const outside = design({ feature: 'hole', condition: 'mmc', unit: 'mm',
  mmc: '10', actual: '10.02', tolerance: '0.05', dx: '0.04', dy: '0.03' });
assert.equal(outside.total, 0.07);
assert.equal(outside.deviation, 0.1);
assert.equal(outside.margin, -0.03);
assert.equal(outside.pass, false);

// --- isotropy, monotonicity and boundaries --------------------------------
const tolerance = '0.1';
for (const [dx, dy] of [[0.03, 0.04], [-0.02, 0.05], [0.06, 0], [0, -0.06]]) {
  const straight = design({ condition: 'rfs', tolerance, dx: String(Math.hypot(dx, dy)), dy: '0', unit: 'mm' });
  const turned = design({ condition: 'rfs', tolerance, dx: String(dx), dy: String(dy), unit: 'mm' });
  close(turned.deviation, straight.deviation, 'rotation changed the diametric error');
  const swapped = design({ condition: 'rfs', tolerance, dx: String(-dy), dy: String(dx), unit: 'mm' });
  close(swapped.deviation, turned.deviation, 'quarter turn changed the diametric error');
}

for (let step = 0; step <= 20; step += 1) {
  const actual = 10 + step * 0.01;
  const hole = design({ feature: 'hole', condition: 'mmc', unit: 'mm',
    mmc: '10', actual: String(actual), tolerance: '0.1', dx: '0', dy: '0' });
  assert.ok(hole.bonus >= 0, 'hole bonus went negative at ' + actual);
  close(hole.bonus, actual - 10, 'hole bonus at ' + actual);
  const pin = design({ feature: 'shaft', condition: 'mmc', unit: 'mm',
    mmc: String(actual), actual: '10', tolerance: '0.1', dx: '0', dy: '0' });
  close(pin.bonus, actual - 10, 'shaft bonus at ' + actual);
}

const justInside = design({ condition: 'rfs', tolerance: '0.100001', dx: '0.05', dy: '0', unit: 'mm' });
const justOutside = design({ condition: 'rfs', tolerance: '0.099999', dx: '0.05', dy: '0', unit: 'mm' });
assert.equal(justInside.pass, true);
assert.equal(justInside.margin, 0.000001);
assert.equal(justOutside.pass, false);
assert.equal(justOutside.margin, -0.000001);

// --- validation and input handling ----------------------------------------
for (const bad of ['', '1e1', '10 mm', 'ten', null, undefined]) {
  assert.equal(failure({ mmc: bad, actual: '10', tolerance: '0.1', dx: '0', dy: '0', unit: 'mm' }),
    'MMC size must be a number without units or an exponent.', 'mmc ' + String(bad));
}
assert.equal(failure({ mmc: '0', actual: '10', tolerance: '0.1', dx: '0', dy: '0', unit: 'mm' }),
  'MMC size must be greater than 0 and below 100000.');
assert.equal(failure({ mmc: '10', actual: '0', tolerance: '0.1', dx: '0', dy: '0', unit: 'mm' }),
  'Actual size must be greater than 0 and below 100000.');
assert.equal(failure({ mmc: '10', actual: '10', tolerance: '-0.1', dx: '0', dy: '0', unit: 'mm' }),
  'Position tolerance must be from 0 to below 100000.');
assert.equal(failure({ mmc: '10', actual: '10', tolerance: '100000', dx: '0', dy: '0', unit: 'mm' }),
  'Position tolerance must be from 0 to below 100000.');
assert.equal(failure({ mmc: '10', actual: '10', tolerance: '0.1', dx: '1e2', dy: '0', unit: 'mm' }),
  'X deviation must be a number without units or an exponent.');
assert.equal(failure({ mmc: '10', actual: '10', tolerance: '0.1', dx: '100000', dy: '0', unit: 'mm' }),
  'X deviation must be between -100000 and 100000.');
assert.equal(failure({ mmc: '10', actual: '9.98', tolerance: '0.1', dx: '0', dy: '0', unit: 'mm' }),
  'Actual hole size is below the MMC hole size; the feature fails its size limit.');
assert.equal(failure({ feature: 'shaft', mmc: '10', actual: '10.02', tolerance: '0.1', dx: '0', dy: '0', unit: 'mm' }),
  'Actual shaft size is above the MMC shaft size; the feature fails its size limit.');
assert.equal(failure({ mmc: '10', actual: '10', tolerance: '0.1', dx: '0', dy: '0', unit: 'cm' }),
  'Unit must be one of: mm, in.');
assert.equal(failure({ feature: 'slot', mmc: '10', actual: '10', tolerance: '0.1', dx: '0', dy: '0' }),
  'Feature must be one of: hole, shaft.');
assert.equal(failure({ condition: 'lmc', mmc: '10', actual: '10', tolerance: '0.1', dx: '0', dy: '0' }),
  'Callout modifier must be one of: mmc, rfs.');
assert.equal(failure({ mmc: ' 10.00 ', actual: '+10.05', tolerance: '.10', dx: '-.02', dy: '+0.015', unit: 'mm' }), null,
  'padded and signed numbers should be accepted');
assert.equal(design({ condition: 'rfs', tolerance: '0.1', dx: '0', dy: '0' }).mmc, null,
  'RFS should not report a size');

// --- page contract --------------------------------------------------------
assert.ok(html.includes('<form id="position-form"'), 'form missing');
assert.ok(html.includes('novalidate'), 'form should validate in script');
assert.ok(/aria-live="polite"/.test(html), 'results need a live region');
assert.ok(/role="alert"/.test(html), 'error needs an alert role');
assert.ok(/role="img"/.test(html), 'the zone diagram needs an image role');
assert.ok(/inputmode="decimal"/.test(html), 'numeric fields need a decimal keyboard');
assert.ok(html.includes('/assets/app.js'), 'shared app script missing');
assert.ok(html.includes('/assets/theme-init.js'), 'theme init missing');
assert.deepEqual(html.match(/https?:\/\/[^"'\s)<]+/g) || ['http://www.w3.org/2000/svg'],
  ['http://www.w3.org/2000/svg'], 'the SVG namespace is the only URL the page may name');
assert.ok(!/(?:src|href)\s*=\s*["']https?:/i.test(html), 'page must not fetch from an external origin');
assert.ok(!/url\(\s*["']?https?:/i.test(html), 'no external stylesheet urls');
assert.ok(!/\son\w+=/i.test(html), 'inline event handlers are blocked by the CSP');
assert.ok(!/\beval\s*\(/.test(html), 'eval is blocked by the CSP');
assert.equal((html.match(/<label for="/g) || []).length, 8, 'every field needs a label');
assert.equal((html.match(/aria-describedby="/g) || []).length, 8, 'every field needs a hint');
assert.ok(/<svg[^>]*id="zone"/.test(html), 'the tolerance zone svg is missing');
assert.ok(html.includes('id="reset"'), 'reset button missing');

console.log('true position tolerance calculator: ' + entry.testCases.length
  + ' catalog cases, independent recomputation, hand checks, isotropy, monotonicity and page contract pass');
