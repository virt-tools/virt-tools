/* Regression checks for the two-port S-parameter core, its catalog cases and the
   page's offline, no-storage contract. The reference model below is written
   independently of the page: it builds Y from the S-matrix first, inverts that
   to Z, and derives ABCD from Z, so it does not share a single denominator with
   the page's direct S-to-Z and S-to-ABCD formulas. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 's-parameter-converter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* s-parameter-core:start */');
const end = html.indexOf('/* s-parameter-core:end */');
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + '/* s-parameter-core:end */'.length);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = SParameterCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.solve(input));
const failure = (input) => {
  try {
    C.solve(input);
  } catch (error) {
    return error.message;
  }
  return null;
};

// ---- Constants and the accepted ranges.
assert.equal(C.MIN_Z0, 0.01);
assert.equal(C.MAX_Z0, 100000);
assert.equal(C.MIN_DB, -400);
assert.equal(C.MAX_DB, 60);
assert.equal(C.MAX_LINEAR, 1000);
assert.deepEqual(plain(C.KEYS), ['s11', 's21', 's12', 's22']);

// ---- Independent complex arithmetic, kept in plain [re, im] pairs.
const cx = (re, im) => [re, im];
const cadd = (a, b) => [a[0] + b[0], a[1] + b[1]];
const csub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const cmul = (a, b) => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
const cdiv = (a, b) => {
  const d = b[0] * b[0] + b[1] * b[1];
  return [(a[0] * b[0] + a[1] * b[1]) / d, (a[1] * b[0] - a[0] * b[1]) / d];
};
const cabs = (a) => Math.sqrt(a[0] * a[0] + a[1] * a[1]);
const cscale = (a, k) => [a[0] * k, a[1] * k];
const one = cx(1, 0);

// S to S-parameters in the page's input model.
function sparams(input) {
  const z0 = Number(input.z0);
  const out = [];
  for (const key of ['s11', 's21', 's12', 's22']) {
    let mag = Number(input[key + 'Mag']);
    if (input.unit === 'db') mag = Math.pow(10, mag / 20);
    const angle = Number(input[key + 'Angle']) * Math.PI / 180;
    out.push(cx(mag * Math.cos(angle), mag * Math.sin(angle)));
  }
  return { z0, s: out };
}

// S -> Y directly from the admittance definitions, then Z = Y^-1.
function modelFromS(s, z0) {
  const [s11, s21, s12, s22] = s;
  const den = csub(cmul(cadd(one, s11), cadd(one, s22)), cmul(s12, s21));
  const denScale = Math.max(1, cabs(cmul(csub(one, s11), cadd(one, s22))) + cabs(cmul(s12, s21)));
  if (cabs(den) <= 1e-12 * denScale) return null;
  const y0 = 1 / z0;
  const y = [
    cscale(cdiv(cadd(cmul(csub(one, s11), cadd(one, s22)), cmul(s12, s21)), den), y0),
    cscale(cdiv(cscale(s12, -2), den), y0),
    cscale(cdiv(cscale(s21, -2), den), y0),
    cscale(cdiv(cadd(cmul(cadd(one, s11), csub(one, s22)), cmul(s12, s21)), den), y0)
  ];
  const det = csub(cmul(y[0], y[3]), cmul(y[1], y[2]));
  if (cabs(det) <= 1e-12 * Math.max(1, cabs(cmul(y[0], y[3])) + cabs(cmul(y[1], y[2])))) return null;
  const z = [
    cdiv(y[3], det), cdiv(cscale(y[1], -1), det),
    cdiv(cscale(y[2], -1), det), cdiv(y[0], det)
  ];
  return { y, z, detZ: det };
}

// Z -> S, the second published conversion, used as a round-trip check.
function sFromZ(z, z0) {
  const [z11, z12, z21, z22] = z;
  const dz = csub(cmul(cadd(z11, cx(z0, 0)), cadd(z22, cx(z0, 0))), cmul(z12, z21));
  return [
    cdiv(csub(cmul(csub(z11, cx(z0, 0)), cadd(z22, cx(z0, 0))), cmul(z12, z21)), dz),
    cdiv(cscale(z21, 2 * z0), dz),
    cdiv(cscale(z12, 2 * z0), dz),
    cdiv(csub(cmul(cadd(z11, cx(z0, 0)), csub(z22, cx(z0, 0))), cmul(z12, z21)), dz)
  ];
}

// Z -> ABCD, independent of the page's direct S formula.
function abcdFromZ(z) {
  const det = csub(cmul(z[0], z[3]), cmul(z[1], z[2]));
  return [cdiv(z[0], z[2]), cdiv(det, z[2]), cdiv(one, z[2]), cdiv(z[3], z[2])];
}

const pair = (value) => (value === null ? null : [value.re, value.im]);
const closeEnough = (a, b, tolerance) => Math.abs(a - b) <= tolerance * Math.max(1, Math.abs(b));

// ---- A worked case, checked line by line against the independent model.
const worked = {
  z0: '50', unit: 'linear',
  s11Mag: '0.2', s11Angle: '-30', s21Mag: '0.707', s21Angle: '-45',
  s12Mag: '0.01', s12Angle: '5', s22Mag: '0.25', s22Angle: '-60'
};
const workedResult = run(worked);
const workedModel = modelFromS(sparams(worked).s, 50);
assert.ok(workedModel, 'the worked case is not singular');
assert.equal(workedResult.headline, 'IL 3.012 dB \u00b7 RL 13.98 dB');
assert.equal(workedResult.zAvailable, true);
assert.equal(workedResult.yAvailable, true);
assert.equal(workedResult.abcdAvailable, true);
for (const [index, key] of ['z11', 'z12', 'z21', 'z22'].entries()) {
  const page = pair(workedResult[key]);
  assert.ok(closeEnough(page[0], workedModel.z[index][0], 1e-4), key + ' real part');
  assert.ok(closeEnough(page[1], workedModel.z[index][1], 1e-4), key + ' imaginary part');
  const back = sFromZ(workedModel.z, 50)[index];
  const original = sparams(worked).s[index];
  assert.ok(closeEnough(back[0], original[0], 1e-9), key + ' round trip real');
  assert.ok(closeEnough(back[1], original[1], 1e-9), key + ' round trip imaginary');
}
const workedAbcd = abcdFromZ(workedModel.z);
for (const [index, key] of ['abcdA', 'abcdB', 'abcdC', 'abcdD'].entries()) {
  const page = pair(workedResult[key]);
  assert.ok(closeEnough(page[0], workedAbcd[index][0], 1e-4), key + ' real part');
  assert.ok(closeEnough(page[1], workedAbcd[index][1], 1e-4), key + ' imaginary part');
}
// AD - BC equals S12 / S21 for equal reference impedances. The page rounds each
// ABCD term to five significant digits, and this subtraction cancels, so the
// identity is checked with a slack that covers that rounding.
const determinant = cmul(pair(workedResult.abcdA), pair(workedResult.abcdD));
const bc = cmul(pair(workedResult.abcdB), pair(workedResult.abcdC));
const expectedRatio = cdiv(sparams(worked).s[2], sparams(worked).s[1]);
assert.ok(closeEnough(determinant[0] - bc[0], expectedRatio[0], 5e-3), 'ABCD determinant real');
assert.ok(closeEnough(determinant[1] - bc[1], expectedRatio[1], 5e-3), 'ABCD determinant imaginary');
assert.equal(workedResult.reciprocal, false);

// Return loss, insertion loss, isolation and VSWR come straight from the magnitudes.
assert.equal(workedResult.rlIn, 13.98);
assert.equal(workedResult.insertionLoss, 3.012);
assert.equal(workedResult.isolation, 40);
assert.equal(workedResult.vswrIn, 1.5);

// ---- dB magnitudes and the same device in linear form agree.
const inDb = run({
  z0: '50', unit: 'db',
  s11Mag: '-10', s11Angle: '0', s21Mag: '-3', s21Angle: '-45',
  s12Mag: '-40', s12Angle: '0', s22Mag: '-12', s22Angle: '90'
});
const inLinear = run({
  z0: '50', unit: 'linear',
  s11Mag: '0.3162278', s11Angle: '0', s21Mag: '0.7079458', s21Angle: '-45',
  s12Mag: '0.01', s12Angle: '0', s22Mag: '0.2511886', s22Angle: '90'
});
for (const key of ['z11', 'z21', 'abcdA', 'abcdB']) {
  assert.ok(closeEnough(pair(inDb[key])[0], pair(inLinear[key])[0], 2e-6), key + ' dB equals linear');
  assert.ok(closeEnough(pair(inDb[key])[1], pair(inLinear[key])[1], 2e-6), key + ' dB equals linear imaginary');
}
assert.equal(inDb.rlIn, 10);
assert.equal(inDb.insertionLoss, 3);
assert.equal(inDb.isolation, 40);

// ---- Singular blocks are withheld, never extrapolated.
const thru = run({
  z0: '50', unit: 'linear',
  s11Mag: '0', s11Angle: '0', s21Mag: '1', s21Angle: '0',
  s12Mag: '1', s12Angle: '0', s22Mag: '0', s22Angle: '0'
});
assert.equal(thru.zAvailable, false);
assert.equal(thru.yAvailable, false);
assert.equal(thru.abcdAvailable, true);
assert.deepEqual(pair(thru.abcdA), [1, 0]);
assert.deepEqual(pair(thru.abcdB), [0, 0]);
assert.deepEqual(pair(thru.abcdC), [0, 0]);
assert.deepEqual(pair(thru.abcdD), [1, 0]);
assert.equal(thru.insertionLoss, 0);
assert.equal(thru.rlIn, null);

const series = run({
  z0: '50', unit: 'linear',
  s11Mag: '0.25', s11Angle: '0', s21Mag: '0.75', s21Angle: '0',
  s12Mag: '0.75', s12Angle: '0', s22Mag: '0.25', s22Angle: '0'
});
assert.equal(series.zAvailable, false, 'an ideal series element has no finite Z');
assert.ok(Math.abs(pair(series.abcdB)[0] - 100 / 3) < 1e-3, 'the series element is a 33.3 ohm B term');

const open = run({
  z0: '50', unit: 'linear',
  s11Mag: '1', s11Angle: '0', s21Mag: '0', s21Angle: '0',
  s12Mag: '0', s12Angle: '0', s22Mag: '1', s22Angle: '0'
});
assert.equal(open.abcdAvailable, false, 'no transmission means no ABCD');
assert.equal(open.insertionLoss, null);
assert.equal(open.vswrIn, null, 'a reflected port has no passive VSWR');
assert.equal(open.rlIn, 0);

// ---- Seeded sweep against the independent model.
let seed = 20261201;
function random() {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
}
let compared = 0;
for (let trial = 0; trial < 400; trial += 1) {
  const zo = [50, 75, 300, 0.5, 10, 1000][Math.floor(random() * 6)];
  const input = { z0: String(zo), unit: 'linear' };
  for (const key of ['s11', 's21', 's12', 's22']) {
    input[key + 'Mag'] = (random() * 0.98).toFixed(6);
    input[key + 'Angle'] = (random() * 360 - 180).toFixed(4);
  }
  if (Number(input.s21Mag) < 0.02) input.s21Mag = '0.1';
  const result = run(input);
  const model = modelFromS(sparams(input).s, zo);
  if (!model) {
    assert.equal(result.zAvailable, false, 'page withholds Z where the model is singular');
    continue;
  }
  assert.equal(result.zAvailable, true, 'page keeps Z where the model is finite');
  for (const [index, key] of ['z11', 'z12', 'z21', 'z22'].entries()) {
    const page = pair(result[key]);
    assert.ok(closeEnough(page[0], model.z[index][0], 2e-3), key + ' real, trial ' + trial);
    assert.ok(closeEnough(page[1], model.z[index][1], 2e-3), key + ' imaginary, trial ' + trial);
    const back = sFromZ(model.z, zo)[index];
    const original = sparams(input).s[index];
    assert.ok(closeEnough(back[0], original[0], 1e-8), 'S round trip real ' + key + ' trial ' + trial);
    assert.ok(closeEnough(back[1], original[1], 1e-8), 'S round trip imaginary ' + key + ' trial ' + trial);
  }
  const modelAbcd = abcdFromZ(model.z);
  for (const [index, key] of ['abcdA', 'abcdB', 'abcdC', 'abcdD'].entries()) {
    const page = pair(result[key]);
    assert.ok(closeEnough(page[0], modelAbcd[index][0], 2e-3), key + ' real, trial ' + trial);
    assert.ok(closeEnough(page[1], modelAbcd[index][1], 2e-3), key + ' imaginary, trial ' + trial);
  }
  const s11 = cabs(sparams(input).s[0]);
  const s21 = cabs(sparams(input).s[1]);
  assert.equal(result.rlIn, Number((-20 * Math.log10(s11)).toPrecision(4)), 'return loss, trial ' + trial);
  assert.equal(result.insertionLoss, Number((-20 * Math.log10(s21)).toPrecision(4)), 'insertion loss, trial ' + trial);
  assert.equal(result.vswrIn, Number(((1 + s11) / (1 - s11)).toPrecision(4)), 'VSWR, trial ' + trial);
  compared += 1;
}
assert.ok(compared > 380, 'the sweep compared enough networks');

// ---- Refusals, pinned by the page's own wording.
const base = {
  z0: '50', unit: 'linear',
  s11Mag: '0.2', s11Angle: '-30', s21Mag: '0.707', s21Angle: '-45',
  s12Mag: '0.01', s12Angle: '5', s22Mag: '0.25', s22Angle: '-60'
};
const refusals = [
  [{ ...base, z0: '' }, 'Enter the reference impedance Z0 in ohms, for example 50.'],
  [{ ...base, z0: 'abc' }, 'The reference impedance must be a number of ohms such as 50 or 75.'],
  [{ ...base, z0: '0' }, 'The reference impedance must be between 0.01 and 100,000 ohms.'],
  [{ ...base, z0: '100001' }, 'The reference impedance must be between 0.01 and 100,000 ohms.'],
  [{ ...base, s11Mag: '' }, 'Enter the magnitude of S11.'],
  [{ ...base, s21Mag: 'abc' }, 'The magnitude of S21 must be a number, such as 0.2 or -12.5.'],
  [{ ...base, s11Mag: '-0.1' }, 'In linear mode the magnitude of S11 must be between 0 and 1000.'],
  [{ ...base, unit: 'db', s22Mag: '61' }, 'In dB mode the magnitude of S22 must be between -400 and 60 dB.'],
  [{ ...base, s12Angle: '' }, 'Enter the phase of S12 in degrees.'],
  [{ ...base, s22Angle: '45,5' }, 'The phase of S22 must be a number of degrees, such as -30 or 45.']
];
for (const [input, message] of refusals) {
  assert.equal(failure(input), message, JSON.stringify(input));
}

// ---- Catalog replay: every case in the shipped record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(entry.category, 'Communications Engineering');
assert.equal(entry.subcategory, 'Conversion');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.listed, true);
assert.ok(entry.method.length > 900, 'the method explains the conversions');
assert.equal(entry.sources.length, 3, 'three sources');
assert.deepEqual(entry.sources.map((source) => source.url), [
  'https://en.wikipedia.org/wiki/Scattering_parameters',
  'https://www.microwaves101.com/encyclopedias/s-parameters',
  'https://www.wiley.com/en-us/Microwave+Engineering%2C+4th+Edition-p-9780470631553'
], 'the sources are the definitions, the matrix description and the conversion table');
assert.equal(entry.testCases.length, 27, 'all catalog cases shipped');
const kinds = (kind) => entry.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(kinds('golden'), 10);
assert.equal(kinds('boundary'), 6);
assert.equal(kinds('validation'), 11);
for (const testCase of entry.testCases) {
  if (testCase.expected.expectedError) {
    assert.equal(failure(testCase.input), testCase.expected.expectedError, testCase.name);
    continue;
  }
  const result = run(testCase.input);
  for (const [key, value] of Object.entries(testCase.expected)) {
    assert.deepEqual(result[key], value, testCase.name + ' ' + key);
  }
}

// ---- Uniqueness: no other record claims this slug, name, alias or capability.
const keyOwners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!keyOwners.has(folded)) keyOwners.set(folded, new Set());
    keyOwners.get(folded).add(tool.slug);
  }
}
for (const key of [entry.slug, entry.name].concat(entry.aliases)) {
  assert.deepEqual(Array.from(keyOwners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'aliases are internally unique');
assert.equal(new Set(entry.tags).size, entry.tags.length, 'tags are internally unique');
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const haystack = [tool.slug, tool.name, tool.description, (tool.aliases || []).join(' ')]
    .join(' ').toLowerCase();
  assert.ok(!/s-parameter|scattering parameter|s to abcd|two-port converter/.test(haystack),
    'no duplicate capability: ' + tool.slug);
}

// ---- The page stays self-contained, offline, labelled and keyboard accessible.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'page must not use the network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'page must not load remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'page must not load remote styles');
assert.ok(!/https?:\/\/(?!www\.w3\.org\/)/.test(html), 'page must not link off-site');
assert.ok(html.includes('<form id="sp-form"'), 'form missing');
for (const key of ['s11', 's21', 's12', 's22']) {
  assert.ok(html.includes('id="' + key + 'Mag"'), key + ' magnitude input missing');
  assert.ok(html.includes('id="' + key + 'Angle"'), key + ' phase input missing');
}
assert.ok(html.includes('id="sp-z-rows"') && html.includes('id="sp-y-rows"') && html.includes('id="sp-a-rows"'),
  'the three parameter tables are present');
assert.ok(html.includes('aria-live="polite"'), 'results are announced');
