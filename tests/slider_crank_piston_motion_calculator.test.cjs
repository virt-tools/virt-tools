/* slider-crank piston motion calculator: an independent trigonometric oracle,
   finite-difference checks of the velocity and acceleration, the catalog cases,
   the kinematic invariants and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'slider-crank-piston-motion-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* slider-crank-core:start */';
const endMarker = '/* slider-crank-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn SliderCrankCore;\n})()',
  { filename: 'slider-crank-core.js' });
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const near = (actual, expected, label, eps = 1e-9) => {
  assert.ok(Math.abs(actual - expected) <= eps * Math.max(1, Math.abs(expected)),
    `${label}: expected ${expected}, got ${actual}`);
};
const r6 = (value) => Math.round(value * 1e6) / 1e6;
const TO_M = { mm: 0.001, in: 0.0254 };

// ---- Independent oracle. It solves the crank triangle for the piston pin
// distance from the crank centre (d = r cos A + sqrt(L^2 - r^2 sin^2 A)) and
// takes the travel from (L + r) - d, rather than the page's L - sqrt(...) form.
function oracle(spec) {
  const toM = TO_M[spec.unit];
  const factor = spec.unit === 'mm' ? 1 : 1 / 0.3048;
  const r = Number(spec.stroke) * toM / 2;
  const L = Number(spec.rod) * toM;
  const rpm = Number(spec.speed);
  const A = Number(spec.angle) * Math.PI / 180;
  const w = rpm * 2 * Math.PI / 60;
  const ratio = r / L;
  const d = r * Math.cos(A) + L * Math.sqrt(1 - ratio * ratio * Math.sin(A) * Math.sin(A));
  const x = (L + r) - d;
  const travel = (angle) => {
    const a = angle * Math.PI / 180;
    return (L + r) - (r * Math.cos(a) + L * Math.sqrt(1 - ratio * ratio * Math.sin(a) ** 2));
  };
  const velocity = (angle) => {
    const h = 1e-3;
    return (travel(angle + h) - travel(angle - h)) / (2 * h) * w * 180 / Math.PI;
  };
  const acceleration = (angle) => {
    const h = 0.01;
    return (travel(angle + h) - 2 * travel(angle) + travel(angle - h)) / (h * h) * w * w
      * 180 * 180 / Math.PI / Math.PI;
  };
  // peak speed by a ternary search over the velocity curve in the first quadrant
  let lo = 0;
  let hi = 90;
  for (let i = 0; i < 200; i += 1) {
    const m1 = lo + (hi - lo) / 3;
    const m2 = hi - (hi - lo) / 3;
    if (velocity(m1) < velocity(m2)) lo = m1;
    else hi = m2;
  }
  const peakAngle = (lo + hi) / 2;
  return {
    position: r6(x / toM),
    positionMm: r6(x * 1000),
    positionPercent: r6(x / (2 * r) * 100),
    velocity: r6(velocity(Number(spec.angle)) * factor),
    velocityMps: r6(velocity(Number(spec.angle))),
    acceleration: r6(acceleration(Number(spec.angle)) * factor),
    accelerationMps2: r6(acceleration(Number(spec.angle))),
    accelerationG: r6(acceleration(Number(spec.angle)) / 9.80665),
    rodAngleDeg: r6(Math.asin(ratio * Math.sin(A)) * 180 / Math.PI),
    meanSpeedMps: r6(2 * Number(spec.stroke) * toM * rpm / 60),
    peakSpeedMps: r6(velocity(peakAngle)),
    peakAngleDeg: r6(peakAngle),
    rodRatio: r6(L / r)
  };
}

function makeRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
const random = makeRandom(20261202);
const units = ['mm', 'in'];
const round = (value, places) => Math.round(value * 10 ** places) / 10 ** places;

let checked = 0;
for (let index = 0; index < 200; index += 1) {
  const unit = units[Math.floor(random() * units.length)];
  const toM = TO_M[unit];
  const stroke = round(1 + random() * (unit === 'mm' ? 1999 : 77), 3);
  const ratioCrank = round(1.05 + random() * 7, 3);
  const rodCap = unit === 'mm' ? 9999 : 390;
  const rod = round(Math.min(rodCap, stroke * ratioCrank), 3);
  const speed = round(1 + random() * 19999, 1);
  const angle = round(random() * 360, 2);
  const spec = { unit, stroke: String(stroke), rod: String(rod), speed: String(speed), angle: String(angle) };
  const model = C.plan(spec);
  const expected = oracle(spec);
  for (const field of Object.keys(expected)) {
    if (field === 'peakAngleDeg') continue;
    const tolerance = /acceleration/.test(field) ? 1e-5 : 1e-6;
    near(model[field], expected[field], field + ' ' + unit + ' stroke ' + stroke + ' rod ' + rod
      + ' rpm ' + speed + ' angle ' + angle, tolerance);
  }
  // the velocity curve is flat at its peak, so the ternary search locates the
  // angle only to a few ten-thousandths of a degree; the speed itself is tight.
  assert.ok(Math.abs(model.peakAngleDeg - expected.peakAngleDeg) < 0.05,
    'peak angle ' + model.peakAngleDeg + ' vs ' + expected.peakAngleDeg);
  // cross-unit: the same physical engine reads the same in millimetres and inches
  if (unit === 'mm') {
    const inches = {
      unit: 'in',
      stroke: String(stroke / 25.4),
      rod: String(rod / 25.4),
      speed: String(speed),
      angle: String(angle)
    };
    const imperial = C.plan(inches);
    near(imperial.positionMm, model.positionMm, 'position matches across units', 1e-5);
    near(imperial.velocityMps, model.velocityMps, 'velocity matches across units', 1e-5);
    near(imperial.accelerationMps2, model.accelerationMps2, 'acceleration matches across units', 1e-5);
  }
  // invariants
  assert.ok(model.position >= -1e-9 && model.position <= stroke * (1 + 1e-9), 'travel stays inside the stroke');
  assert.ok(model.positionPercent >= 0 && model.positionPercent <= 100, 'travel percent stays in range');
  if (model.crankAngleDeg > 0.5 && model.crankAngleDeg < 179.5) {
    assert.ok(model.velocityMps >= -1e-6, 'a piston on the way down moves away from TDC');
  }
  if (model.crankAngleDeg > 180.5 && model.crankAngleDeg < 359.5) {
    assert.ok(model.velocityMps <= 1e-6, 'a piston on the way back moves towards TDC');
  }
  assert.ok(model.peakSpeedMps >= Math.abs(model.velocityMps) - 1e-6, 'the peak is at least the sampled speed');
  checked += 1;
}

// ---- Fixed kinematic behaviour: TDC, BDC and the symmetry of the curve.
{
  const tdc = C.plan({ unit: 'mm', stroke: '86', rod: '143', speed: '3000', angle: '0' });
  const bdc = C.plan({ unit: 'mm', stroke: '86', rod: '143', speed: '3000', angle: '180' });
  const at90 = C.plan({ unit: 'mm', stroke: '86', rod: '143', speed: '3000', angle: '90' });
  assert.equal(tdc.positionMm, 0, 'TDC has no travel');
  assert.equal(tdc.velocityMps, 0, 'the piston stops at TDC');
  assert.ok(tdc.accelerationMps2 > 0, 'TDC acceleration points down the bore');
  assert.equal(bdc.positionMm, 86, 'BDC is one stroke down');
  assert.equal(bdc.velocityMps, 0, 'the piston stops at BDC');
  assert.ok(bdc.accelerationMps2 < 0, 'BDC acceleration points up the bore');
  near(tdc.accelerationMps2 / bdc.accelerationMps2, -1.86, 'TDC and BDC accelerations differ by the rod ratio', 1e-9);
  near(at90.positionPercent, 57.695562, 'mid-crank travel is more than half the stroke', 1e-9);
  const early = C.plan({ unit: 'mm', stroke: '86', rod: '143', speed: '3000', angle: '30' });
  const late = C.plan({ unit: 'mm', stroke: '86', rod: '143', speed: '3000', angle: '330' });
  near(early.positionMm, late.positionMm, 'the travel curve mirrors about TDC', 1e-9);
  near(early.velocityMps, -late.velocityMps, 'the velocity curve reverses across TDC', 1e-9);
  near(early.accelerationMps2, late.accelerationMps2, 'the acceleration curve mirrors about TDC', 1e-9);
  const full = C.plan({ unit: 'mm', stroke: '86', rod: '143', speed: '3000', angle: '360' });
  near(full.positionMm, 0, '360 degrees is TDC again', 1e-9);
  assert.ok(at90.peakAngleDeg > 65 && at90.peakAngleDeg < 85, 'peak speed sits in the first quadrant');
  assert.ok(at90.peakSpeedMps > at90.meanSpeedMps, 'peak speed exceeds the mean');
}

// ---- Catalog record, counts and uniqueness.
assert.equal(record.name, 'Slider-Crank Piston Motion Calculator');
assert.equal(record.category, 'Mechanical & Structural Engineering');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.sources.length, 1, 'one cited model');
assert.ok(record.sources[0].url === 'https://en.wikipedia.org/wiki/Piston_motion_equations', 'piston motion source');
assert.ok(record.guidance.length > 80 && record.guidance.length < 500, 'guidance stays a banner');
assert.ok(record.method.length > 900, 'the method explains the arithmetic and its limits');
assert.ok(/does not model/.test(record.method) && /crankpin offset/.test(record.method),
  'the record states what the page does not do');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
for (const alias of ['Piston Motion Calculator', 'piston speed calculator', 'Slider Crank Calculator']) {
  assert.ok(record.aliases.includes(alias), 'alias present: ' + alias);
}
assert.equal(catalog.tools.length, 2725, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2464, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Mechanical & Structural Engineering').length, 66,
  'Mechanical & Structural Engineering count');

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

// ---- Replay every catalog case through the same core.
let replayed = 0;
let caseCount = 0;
for (const testCase of record.testCases) {
  caseCount += 1;
  if (testCase.kind === 'validation') {
    assert.throws(() => C.plan(testCase.input),
      (error) => error.message === testCase.expectedError, testCase.name);
    replayed += 1;
    continue;
  }
  const model = C.plan(testCase.input);
  for (const [field, expected] of Object.entries(testCase.expected)) {
    near(model[field], expected, testCase.name + ' / ' + field, 1e-9);
    replayed += 1;
  }
}
assert.ok(caseCount >= 20, 'the catalog carries twenty cases');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\(["']([^"']+)["']\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 6, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
for (const id of ['unit', 'stroke', 'rod', 'speed', 'angle']) {
  assert.ok(html.includes('<label for="' + id + '"'), 'control is labelled: ' + id);
}
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main\b/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/@media\s*\(max-width:640px\)/.test(html), 'the layout collapses on narrow screens');
assert.ok(/overflow-wrap:anywhere/.test(html), 'long results wrap instead of overflowing');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import|<link[^>]+href="(?!\/assets\/style\.css)/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(!/\son[a-z]+="/i.test(html), 'no inline event handlers');

console.log('slider-crank piston motion calculator: ' + checked + ' random crank geometries checked '
  + '(finite-difference velocity and acceleration, ternary-search peak), ' + replayed
  + ' catalog fields across ' + caseCount + ' cases replayed; page contract passes');
