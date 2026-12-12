/* Universal joint speed variation: an independent angle-based model of the
   Hooke joint (output angle and its numerical derivative), the formula's
   invariants, the refusals, the catalog cases, the uniqueness guards and the
   page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'universal-joint-speed-variation';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const startMarker = '/* cardan-core:start */';
const endMarker = '/* cardan-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { Math, Number, String, Object, JSON, RegExp, Array, Error, module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = CardanCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.calculate(input));
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};
const pick = (object, dotted) => dotted.split('.').reduce((value, key) => (value == null ? value : value[key]), object);
const near = (actual, expected, tolerance, label) =>
  assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)),
    `${label}: ${actual} vs ${expected}`);
const input = (speed, angle) => ({ speed: String(speed), angle: String(angle) });

// ---- Exported contract.
assert.deepEqual(Object.keys(C).sort(),
  ['DEFAULTS', 'ERRORS', 'LIMITS', 'STEP_DEG', 'calculate', 'formatNumber', 'formatPercent',
    'formatSpeed', 'ratioAt', 'round']);
assert.deepEqual(plain(C.DEFAULTS), { speed: '1000', angle: '10' });
assert.deepEqual(plain(C.LIMITS), { speed: 1000000, angle: 89.9 });
assert.equal(C.STEP_DEG, 15);

// ---- An independent model written from the geometry, not the page's ratio:
// the output angle is phi = atan2(sin theta, cos beta cos theta); unwrap it and
// differentiate numerically to recover the instantaneous speed ratio.
function modelSpeeds(speed, angle, steps = 7200) {
  const beta = (angle * Math.PI) / 180;
  const cosine = Math.cos(beta);
  const step = (2 * Math.PI) / steps;
  const phi = [];
  for (let index = 0; index <= steps; index += 1) {
    const theta = step * index;
    phi.push(Math.atan2(Math.sin(theta), cosine * Math.cos(theta)));
  }
  for (let index = 1; index < phi.length; index += 1) {
    while (phi[index] - phi[index - 1] > Math.PI) phi[index] -= 2 * Math.PI;
    while (phi[index] - phi[index - 1] < -Math.PI) phi[index] += 2 * Math.PI;
  }
  let lowest = Infinity;
  let highest = -Infinity;
  for (let index = 1; index < steps; index += 1) {
    const ratio = (phi[index + 1] - phi[index - 1]) / (2 * step);
    if (ratio < lowest) lowest = ratio;
    if (ratio > highest) highest = ratio;
  }
  return { slowest: lowest * speed, fastest: highest * speed };
}

let sweep = 0;
for (const angle of [0, 0.5, 1, 3, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60]) {
  for (const speed of [0.5, 1, 60, 750, 1000, 2400, 3000, 5000, 1000000]) {
    const actual = run(input(speed, angle));
    const expected = modelSpeeds(speed, angle);
    const where = `speed=${speed} angle=${angle}`;
    near(actual.speedMin, expected.slowest, 1e-6, 'slowest output ' + where);
    near(actual.speedMax, expected.fastest, 1e-6, 'fastest output ' + where);
    // The analytic extrema the page reports.
    near(actual.speedMin, speed * Math.cos((angle * Math.PI) / 180), 1e-11, 'cos beta minimum ' + where);
    near(actual.speedMax, speed / Math.cos((angle * Math.PI) / 180), 1e-11, 'sec beta maximum ' + where);
    const slack = 1e-10 * Math.max(1, actual.speedRpm);
    assert.ok(Math.abs(actual.swingRpm - (actual.speedMax - actual.speedMin)) <= slack,
      'the swing is the difference ' + where);
    assert.ok(Math.abs(actual.swingPercent - (actual.speedMax - actual.speedMin) / speed * 100)
      <= 1e-7 * Math.max(1, Math.abs(actual.swingPercent)),
      'the variation is the swing over the input ' + where);
    assert.ok(actual.speedMin <= actual.speedMax, 'the slowest never beats the fastest ' + where);
    assert.equal(actual.table.length, 7, 'seven table rows');
    assert.deepEqual(actual.table.map((row) => row.angleDeg), [0, 15, 30, 45, 60, 75, 90]);
    sweep += 1;
  }
}
assert.ok(sweep === 144, 'the sweep is broad: ' + sweep);

// ---- The ratio itself: peak at 0 degrees, trough at 90, period half a turn,
// mirror symmetry about the 90 degree line, and monotone on the quarter turn.
for (const angle of [1, 10, 30, 45, 60, 89.9]) {
  const peak = C.ratioAt(0, angle);
  const trough = C.ratioAt(90, angle);
  near(peak, 1 / Math.cos((angle * Math.PI) / 180), 1e-12, 'ratio at 0 degrees ' + angle);
  near(trough, Math.cos((angle * Math.PI) / 180), 1e-12, 'ratio at 90 degrees ' + angle);
  let previous = Infinity;
  for (let theta = 0; theta <= 90; theta += 0.5) {
    const ratio = C.ratioAt(theta, angle);
    assert.ok(ratio <= previous + 1e-12, `the ratio falls through the quarter turn at ${angle} / ${theta}`);
    previous = ratio;
    near(C.ratioAt(theta + 180, angle), ratio, 1e-12, 'the period is half a turn');
    near(C.ratioAt(180 - theta, angle), ratio, 1e-12, 'the curve mirrors about 90 degrees');
  }
}
assert.equal(C.ratioAt(37, 0), 1, 'shafts in line pass the speed through unchanged');
assert.equal(C.ratioAt(0, 0), 1);

// ---- Shafts in line: no variation at all.
const inLine = run(input(1200, 0));
assert.equal(inLine.speedMin, 1200);
assert.equal(inLine.speedMax, 1200);
assert.equal(inLine.swingRpm, 0);
assert.equal(inLine.swingPercent, 0);
assert.equal(inLine.ratioMin, 1);
assert.equal(inLine.ratioMax, 1);
assert.ok(inLine.table.every((row) => row.ratio === 1 && row.speedRpm === 1200), 'a straight shaft is constant');

// ---- Scaling: the swing is linear in the input speed and grows with the angle.
for (const angle of [5, 15, 35, 55]) {
  const single = run(input(1000, angle));
  const double = run(input(2000, angle));
  near(double.swingRpm, single.swingRpm * 2, 1e-9, 'the swing scales with speed ' + angle);
  near(double.swingPercent, single.swingPercent, 1e-9, 'the percentage does not depend on speed ' + angle);
}
let previousSwing = -1;
for (const angle of [0, 1, 2, 5, 10, 20, 30, 40, 50, 60, 70, 80, 89.9]) {
  const swing = run(input(1000, angle)).swingPercent;
  assert.ok(swing >= previousSwing, 'the variation grows with the joint angle at ' + angle);
  previousSwing = swing;
}

// ---- Refusals are the page's user-facing messages.
assert.equal(failure(input('', 10)), C.ERRORS.speedMissing);
assert.equal(failure(input(1000, '')), C.ERRORS.angleMissing);
for (const bad of ['abc', '0', '-5', '1000001', '1e3', '1000rpm']) {
  assert.equal(failure(input(bad, 10)), C.ERRORS.speed, 'refused input speed ' + bad);
}
for (const bad of ['90', '95', '-1', 'abc', '1e1', '45deg']) {
  assert.equal(failure(input(1000, bad)), C.ERRORS.angle, 'refused joint angle ' + bad);
}
// Decimal commas are accepted, as on the rest of the site.
const comma = run({ speed: '1,5', angle: '10,5' });
near(comma.speedRpm, 1.5, 0, 'comma speed');
near(comma.jointAngleDeg, 10.5, 0, 'comma angle');

// ---- Number formatting: thousands separators, no trailing zeros.
assert.equal(C.formatSpeed(1015.42661188575), '1,015.43');
assert.equal(C.formatSpeed(1000), '1,000');
assert.equal(C.formatSpeed(0.5), '0.5');
assert.equal(C.formatSpeed(343774.8516114905), '343,775');
assert.equal(C.formatPercent(3.0618858873537103), '3.062%');
assert.equal(C.formatPercent(150), '150%');
assert.equal(C.formatPercent(0), '0%');
assert.equal(C.formatPercent(57295.634069078485), '57,296%');

// ---- Catalog cases.
assert.equal(record.testCases.length, 20, 'the record ships twenty cases');
let counts = { golden: 0, boundary: 0, validation: 0 };
let checked = 0;
for (const testCase of record.testCases) {
  counts[testCase.kind] += 1;
  const message = failure(testCase.input);
  if (testCase.expectedError) {
    assert.equal(message, testCase.expectedError, testCase.name);
    continue;
  }
  assert.equal(message, null, testCase.name + ' should compute: ' + message);
  const result = run(testCase.input);
  for (const [target, expected] of Object.entries(testCase.expected)) {
    const actual = pick(result, target);
    if (typeof expected === 'number' && typeof actual === 'number') {
      assert.ok(Math.abs(actual - expected) <= 1e-9 * Math.max(1, Math.abs(expected)),
        `${testCase.name}: ${target} ${actual} vs ${expected}`);
    } else {
      assert.equal(actual, expected, `${testCase.name}: ${target}`);
    }
    checked += 1;
  }
}
assert.deepEqual(counts, { golden: 6, boundary: 7, validation: 7 }, 'case mix');
assert.ok(checked >= 60, 'the cases replay many fields: ' + checked);

// ---- Counts the release ships.
assert.equal(catalog.tools.length, 2913, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2651, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Mechanical & Structural Engineering').length, 74,
  'Mechanical & Structural Engineering count');

// ---- Uniqueness: no other record shares the slug, name, alias or tag set.
const others = catalog.tools.filter((tool) => tool.slug !== slug);
assert.ok(!others.some((tool) => tool.slug === slug));
assert.ok(!others.some((tool) => tool.name.toLowerCase() === record.name.toLowerCase()));
const aliases = new Set(others.flatMap((tool) => (tool.aliases || []).map((alias) => alias.toLowerCase())));
for (const alias of record.aliases) assert.ok(!aliases.has(alias.toLowerCase()), 'alias reused: ' + alias);
const tagSets = new Set(others.map((tool) => (tool.tags || []).slice().sort().join('|')));
assert.ok(!tagSets.has(record.tags.slice().sort().join('|')), 'the tag set is reused');
const conversions = JSON.parse(fs.readFileSync(path.join(root, 'data/generated-conversion-tools.json'), 'utf8'));
assert.ok(JSON.stringify(conversions).indexOf(slug) === -1, 'not a conversion redirect');
const workbenches = JSON.parse(fs.readFileSync(path.join(root, 'data/formula-workbenches.json'), 'utf8'));
assert.ok(JSON.stringify(workbenches).indexOf(slug) === -1, 'not a formula workbench');
for (const concept of ['universal joint', 'cardan joint', 'hooke joint', 'driveshaft', 'propshaft', 'u-joint']) {
  const clash = others.filter((tool) => (tool.slug + ' ' + tool.name + ' ' + (tool.aliases || []).join(' '))
    .toLowerCase().indexOf(concept) > -1);
  assert.ok(clash.length === 0, 'concept already present: ' + concept + ' -> ' + clash.map((t) => t.slug));
}

// ---- The record is complete and conservative.
assert.equal(record.category, 'Mechanical & Structural Engineering');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.ok(record.method && record.method.length > 900, 'the method is documented');
assert.ok(record.method.indexOf('not a driveline design check') > -1, 'the method states the limit');
assert.ok(record.sources.length >= 2 && record.sources.every((source) => /^https:\/\//.test(source.url)),
  'the sources are cited with absolute https URLs');
assert.ok(!('testCaseCount' in record), 'testCaseCount belongs to tool-meta');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\(['"]([^'"]+)['"]\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 5, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
for (const field of ['in-speed', 'in-angle']) {
  assert.ok(new RegExp(`<label[^>]*for="${field}"`).test(html), 'labelled control: ' + field);
  assert.ok(new RegExp(`id="${field}"`).test(html), 'present control: ' + field);
}
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main\b/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/overflow-wrap:anywhere/.test(html), 'long values wrap instead of clipping');
assert.ok(/max-width:none/.test(html), 'the shared 720 px input cap is lifted');
assert.ok(!/class="back"/.test(html), 'the shell injects the breadcrumb, so no page back link');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('universal joint speed variation: ' + record.testCases.length + ' catalog cases ('
  + checked + ' fields), ' + sweep + ' sweep points, ' + catalog.tools.length + ' records');
