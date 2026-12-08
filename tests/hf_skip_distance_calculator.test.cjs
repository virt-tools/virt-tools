/* HF skip distance and MUF calculator: the secant-law geometry, the skip-zone
   boundary, refusal wording, catalog replay, an independent 200-path sweep and
   the page's offline contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'hf-skip-distance-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* hf-core:start */';
const endMarker = '/* hf-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = HfCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.build(input));
const fail = (input) => {
  try { C.build(input); } catch (error) { return error.message; }
  return null;
};
const full = (overrides) => Object.assign({}, C.DEFAULTS, overrides);
const near = (actual, expected, tolerance, label) => {
  assert.ok(Math.abs(actual - expected) <= tolerance, label + ': ' + actual + ' vs ' + expected);
};

// ---- Independent arithmetic: same physics through different algebra.
// The shipped core uses atan(d/2h) and MUF = fo * sqrt(1 + (d/2h)^2); here the
// MUF is fo / cos(atan(...)) and the skip distance is 2h * tan(acos(fo/f)).
const oracle = (input) => {
  const fo = Number(input.foF2), h = Number(input.height);
  const d = Number(input.distance), f = Number(input.frequency);
  const thetaRad = Math.atan(d / (2 * h));
  const muf = fo / Math.cos(thetaRad);
  const skip = f > fo ? 2 * h * Math.tan(Math.acos(fo / f)) : null;
  return {
    thetaDeg: thetaRad * 180 / Math.PI,
    elevationDeg: 90 - thetaRad * 180 / Math.PI,
    muf,
    owf: 0.85 * muf,
    skipDistance: skip,
    margin: muf - f,
  };
};

// ---- The shipped default: 5 MHz foF2, 300 km layer, 1,500 km, 14 MHz.
const def = run(C.DEFAULTS);
near(def.thetaDeg, 68.19859051364818, 1e-9, 'default theta');
near(def.elevationDeg, 21.80140948635181, 1e-9, 'default elevation');
near(def.muf, 13.46291201783626, 1e-9, 'default MUF');
near(def.owf, 11.44347521516082, 1e-9, 'default OWF');
near(def.skipDistance, 1569.2036196746424, 1e-9, 'default skip');
near(def.margin, -0.5370879821637402, 1e-9, 'default margin');
assert.equal(def.thetaText, '68.2°');
assert.equal(def.elevationText, '21.8°');
assert.equal(def.mufText, '13.46 MHz');
assert.equal(def.owfText, '11.44 MHz');
assert.equal(def.skipText, '1570 km');
assert.equal(def.marginText, '-0.54 MHz');
assert.equal(def.status, 'skip');
assert.equal(def.statusKind, 'warning');
assert.equal(def.verdict, 'Inside the skip zone');
assert.ok(def.summary.includes('13.46 MHz'));
assert.ok(def.summary.includes('1570 km'));
assert.equal(def.explanation.length, 5);
assert.ok(def.explanation.some((line) => line.includes('secant law')));
assert.ok(def.explanation.some((line) => line.includes('0.85')));

// ---- The example clears the skip zone at 7.1 MHz.
const example = run(C.EXAMPLE);
near(example.thetaDeg, 58.10920819815429, 1e-9, 'example theta');
near(example.muf, 7.95, 1e-9, 'example MUF');
near(example.owf, 6.7575, 1e-9, 'example OWF');
near(example.skipDistance, 763.267828339291, 1e-9, 'example skip');
near(example.margin, 0.85, 1e-9, 'example margin');
assert.equal(example.skipText, '764 km');
assert.equal(example.marginText, '+0.85 MHz');
assert.equal(example.status, 'ok');
assert.equal(example.verdict, 'Supported');
assert.deepEqual(example.warnings, []);
assert.notEqual(example.skipDistance, def.skipDistance);

// ---- Below the critical frequency there is no skip zone in this model.
const nvis = run(full({ foF2: '7', height: '250', distance: '200', frequency: '5' }));
assert.equal(nvis.status, 'vertical');
assert.equal(nvis.skipDistance, null);
assert.equal(nvis.skipText, 'not defined');
assert.equal(nvis.verdict, 'No skip zone');
assert.equal(nvis.statusKind, 'ok');
assert.ok(nvis.warnings.some((line) => line.includes('at or below foF2')));

// At exactly the critical frequency the skip distance stays undefined.
const critical = run(full({ frequency: '5' }));
assert.equal(critical.status, 'vertical');
assert.equal(critical.skipDistance, null);
assert.equal(critical.marginText, '+8.46 MHz');

// ---- Boundary: the skip distance is the shortest supported one-hop distance.
const edgeIn = run(full({ distance: '1569', frequency: '14' }));
const edgeOut = run(full({ distance: '1570', frequency: '14' }));
assert.equal(edgeIn.status, 'skip');
assert.equal(edgeOut.status, 'ok');
assert.ok(edgeIn.margin < 0 && edgeOut.margin > 0);
assert.equal(edgeIn.marginText, '0.00 MHz');
assert.equal(edgeOut.marginText, '+0.01 MHz');
assert.equal(edgeIn.skipText, '1570 km');
assert.equal(edgeOut.skipText, '1570 km');

// Minimum and maximum inputs stay finite and inside their ranges.
const min = run(full({ foF2: '1', height: '90', distance: '100', frequency: '1.8' }));
assert.equal(min.status, 'skip');
near(min.muf, 1.1439589045541112, 1e-9, 'min MUF');
assert.equal(min.skipText, '270 km');
assert.ok(min.warnings.some((line) => line.includes('usual 150 to 450 km')));

const max = run(full({ foF2: '15', height: '500', distance: '3000', frequency: '30' }));
assert.equal(max.status, 'ok');
near(max.muf, 47.434164902525694, 1e-9, 'max MUF');
assert.equal(max.skipText, '1733 km');
assert.ok(max.warnings.some((line) => line.includes('2,500 km')));

// Three-decimal inputs are accepted and the texts round correctly.
const precise = run(full({ foF2: '5.125', height: '301.5', distance: '1234.5', frequency: '9.875' }));
near(precise.muf, 11.677004716993792, 1e-9, 'precise MUF');
assert.equal(precise.mufText, '11.68 MHz');
assert.equal(precise.owfText, '9.93 MHz');
assert.equal(precise.skipText, '994 km');

// Round trip: the MUF at the skip distance is the operating frequency.
for (const [fo, h, f] of [[5, 300, 14], [4.2, 280, 7.1], [10, 250, 12], [3.5, 200, 9]]) {
  const skip = 2 * h * Math.sqrt((f / fo) * (f / fo) - 1);
  if (skip < 100 || skip > 3000) continue;
  const atSkip = run(full({ foF2: String(fo), height: String(h), distance: skip.toFixed(3), frequency: String(f) }));
  near(atSkip.muf, f, 0.02, 'MUF at skip ' + fo + '/' + h + '/' + f);
}

// ---- Refusals: exact wording, including exponent and negative forms.
assert.equal(fail(full({ foF2: '' })), 'Enter the critical frequency (foF2) in MHz.');
assert.equal(fail(full({ height: 'abc' })), 'Enter the virtual layer height as a number in km with at most three decimals; "abc" is not one.');
assert.equal(fail(full({ foF2: '5.1234' })), 'Enter the critical frequency (foF2) as a number in MHz with at most three decimals; "5.1234" is not one.');
assert.equal(fail(full({ foF2: '0' })), 'The critical frequency (foF2) must be from 1 to 15 MHz; 0 is outside that range.');
assert.equal(fail(full({ height: '501' })), 'The virtual layer height must be from 90 to 500 km; 501 is outside that range.');
assert.equal(fail(full({ distance: '50' })), 'The ground distance must be from 100 to 3000 km; 50 is outside that range.');
assert.equal(fail(full({ frequency: '1.7' })), 'The operating frequency must be from 1.8 to 30 MHz; 1.7 is outside that range.');
assert.equal(fail(full({ frequency: '31' })), 'The operating frequency must be from 1.8 to 30 MHz; 31 is outside that range.');
assert.equal(fail(full({ distance: '-5' })), 'Enter the ground distance as a number in km with at most three decimals; "-5" is not one.');
assert.equal(fail(full({ foF2: '1e1' })), 'Enter the critical frequency (foF2) as a number in MHz with at most three decimals; "1e1" is not one.');

// ---- Catalog replay: every published case reproduces exactly.
assert.equal(entry.testCases.length, 20, 'twenty catalog cases');
assert.equal(entry.testCases.filter((c) => c.kind === 'golden').length, 6);
assert.equal(entry.testCases.filter((c) => c.kind === 'boundary').length, 6);
assert.equal(entry.testCases.filter((c) => c.kind === 'validation').length, 8);
for (const testCase of entry.testCases) {
  if (testCase.expectedError) {
    assert.equal(fail(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const actual = run(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    assert.deepEqual(actual[key], expected, testCase.name + ': ' + key);
  }
}

// ---- Seeded sweep: 200 paths remade by the independent algebra.
let seed = 20261203;
const random = () => {
  seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = (lo, hi) => lo + random() * (hi - lo);
const decimals = (value, places) => value.toFixed(places);
for (let index = 0; index < 200; index += 1) {
  const input = {
    foF2: decimals(pick(1, 15), 3),
    height: decimals(pick(90, 500), 3),
    distance: decimals(pick(100, 3000), 3),
    frequency: decimals(pick(1.8, 30), 3),
  };
  const actual = run(input);
  const expected = oracle(input);
  near(actual.thetaDeg, expected.thetaDeg, 1e-9, 'sweep theta ' + index);
  near(actual.elevationDeg, expected.elevationDeg, 1e-9, 'sweep elevation ' + index);
  near(actual.muf, expected.muf, 1e-9, 'sweep MUF ' + index);
  near(actual.owf, expected.owf, 1e-9, 'sweep OWF ' + index);
  near(actual.margin, expected.margin, 1e-9, 'sweep margin ' + index);
  near(actual.thetaDeg + actual.elevationDeg, 90, 1e-9, 'sweep angles ' + index);
  if (Number(input.frequency) <= Number(input.foF2)) {
    assert.equal(actual.skipDistance, null, 'sweep no skip ' + index);
    assert.equal(actual.status, 'vertical', 'sweep vertical ' + index);
  } else {
    near(actual.skipDistance, expected.skipDistance, 1e-9, 'sweep skip ' + index);
    assert.equal(actual.status, Number(input.distance) < expected.skipDistance ? 'skip' : 'ok', 'sweep status ' + index);
    assert.equal(actual.margin < 0, Number(input.distance) < expected.skipDistance, 'sweep margin sign ' + index);
    assert.ok(actual.skipDistance >= 0, 'sweep skip non-negative ' + index);
  }
  assert.ok(actual.muf >= Number(input.foF2), 'sweep MUF at least foF2 ' + index);
}

// The MUF rises with distance at a fixed layer and frequency.
let previous = -Infinity;
for (let distance = 100; distance <= 3000; distance += 100) {
  const value = run(full({ distance: String(distance), frequency: '10' })).muf;
  assert.ok(value > previous, 'MUF monotonic at ' + distance);
  previous = value;
}

// ---- Catalog and page contract.
assert.equal(catalog.tools.length, 2816, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2555, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Communications Engineering').length, 70, 'Communications Engineering count');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug is unique');
assert.equal(entry.category, 'Communications Engineering');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.sources.length, 2);
assert.equal(entry.sources.filter((source) => source.url === 'https://en.wikipedia.org/wiki/Maximum_usable_frequency').length, 1);
assert.equal(entry.sources.filter((source) => source.url === 'https://en.wikipedia.org/wiki/Skywave').length, 1);
assert.ok(entry.description.length > 60 && entry.description.length < 400);
assert.ok(entry.method.includes('foF2 / cos(theta)'));
assert.ok(entry.aliases.length >= 10);
for (const alias of entry.aliases) {
  assert.equal(catalog.tools.filter((tool) => tool.slug !== slug && (tool.aliases || []).includes(alias)).length, 0, 'alias reused: ' + alias);
}
assert.ok(!/<(?:script|link)[^>]+(?:src|href)="https?:/i.test(html), 'no external assets');
assert.ok(!/\bfetch\(|XMLHttpRequest|localStorage|sessionStorage/.test(html), 'no network or storage calls');
assert.ok(html.includes('id="hf-form"'));
assert.ok(html.includes('id="in-fo"'));
assert.ok(html.includes('aria-live="polite"'));
assert.ok(html.includes('role="alert"'));
assert.equal((html.match(/<h1[\s>]/g) || []).length, 1, 'one page heading');
assert.ok(html.includes('name="viewport"'));
assert.ok(html.includes('/assets/style.css'));
assert.ok(!/http-equiv="Content-Security-Policy"/.test(html), 'CSP is injected at build, not hand-written');

console.log('HF skip distance & MUF: 200-path sweep and ' + entry.testCases.length + ' catalog cases pass');
