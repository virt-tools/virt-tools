/* Regression checks for the natural gas composition calculator: every figure is
   compared with an independent mass-basis model built from the published MJ/kg
   heating values and the mixture density, not from the page's molar sums, plus
   catalog replay and the page's accessible, offline contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const slug = 'natural-gas-composition-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* gas-composition-core:start */';
const endMarker = '/* gas-composition-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'gas composition core markers missing');
const core = html.slice(start, end + endMarker.length);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = GasCompositionCore;', sandbox);
const C = sandbox.module.exports;

const defaults = {
  methane: '89.5', ethane: '5', propane: '2', butane: '0.8', pentane: '0.2',
  hydrogen: '0', carbonDioxide: '0.8', nitrogen: '1.7'
};
const calculate = (input) => C.parse({ ...defaults, ...(input || {}) });
const failure = (input) => {
  try { calculate(input); } catch (error) { return error.message; }
  return null;
};
const closeTo = (actual, expected, label, epsilon = 1e-9) => assert.ok(
  Math.abs(actual - expected) <= epsilon * Math.max(1, Math.abs(expected)),
  `${label}: ${actual} vs ${expected}`);

// Independent model: the mixture density comes from the molar mass and the
// ideal-gas molar volume, and the heating values arrive as MJ/kg, so nothing is
// summed in the page's per-mole arrangement. Molar masses, HHV in MJ/kg and LHV
// in MJ/kg are the published table values.
const MOLAR_VOLUME_15 = 8.314462618 * 288.15 / 101325;
const AIR = 28.96;
const O2_IN_AIR = 0.2095;
const DATA = {
  methane: [16.043, 55.52, 50.00, 2],
  ethane: [30.070, 51.90, 47.62, 3.5],
  propane: [44.097, 50.33, 46.35, 5],
  butane: [58.124, 49.51, 45.75, 6.5],
  pentane: [72.151, 48.64, 45.35, 8],
  hydrogen: [2.016, 141.79, 119.96, 0.5],
  carbonDioxide: [44.010, 0, 0, 0],
  nitrogen: [28.014, 0, 0, 0]
};
function referenceModel(input) {
  const raw = {};
  let total = 0;
  for (const key of Object.keys(DATA)) {
    const value = Number(String(input[key] === undefined ? 0 : input[key]).replace(/,/g, ''));
    raw[key] = isFinite(value) ? value : 0;
    total += raw[key];
  }
  const mole = Object.fromEntries(Object.keys(DATA).map((key) => [key, raw[key] / total]));
  const molarMass = Object.keys(DATA).reduce((sum, key) => sum + mole[key] * DATA[key][0], 0);
  const massFraction = Object.fromEntries(Object.keys(DATA).map((key) => [key, mole[key] * DATA[key][0] / molarMass]));
  const hhvMass = Object.keys(DATA).reduce((sum, key) => sum + massFraction[key] * DATA[key][1], 0);
  const lhvMass = Object.keys(DATA).reduce((sum, key) => sum + massFraction[key] * DATA[key][2], 0);
  const density = molarMass / (MOLAR_VOLUME_15 * 1000);
  const relativeDensity = molarMass / AIR;
  const hhvVol = hhvMass * density;
  return {
    molarMass,
    relativeDensity,
    hhvVol,
    lhvVol: lhvMass * density,
    wobbe: hhvVol / Math.sqrt(relativeDensity),
    hhvMass,
    lhvMass,
    airPerGas: Object.keys(DATA).reduce((sum, key) => sum + mole[key] * DATA[key][3], 0) / O2_IN_AIR
  };
}

const base = calculate({});
assert.equal(base.sumPercent, 100);
assert.equal(base.headlineLabel, 'gross heating value at 15 \u00b0C');
assert.equal(base.headlineUnit, 'MJ/m\u00b3');
assert.equal(base.headline, base.hhvVolText);
assert.ok(base.shares.length === 5, 'five combustible components in the default gas');
assert.equal(base.shares[0].id, 'methane');
assert.ok(Math.abs(base.shares.reduce((sum, share) => sum + share.value, 0) - 100) < 0.5,
  'shares of the heating value must add to 100 %');

// Pure methane is the clean published anchor: 37.7 MJ/m3 gross at 15 C,
// 33.9 net, relative density 0.554, Wobbe 50.6 and 9.55 m3 of air per m3.
const methane = calculate({
  methane: '100', ethane: '0', propane: '0', butane: '0', pentane: '0',
  hydrogen: '0', carbonDioxide: '0', nitrogen: '0'
});
closeTo(methane.hhvVol, 37.67, 'methane gross heating value', 2e-4);
closeTo(methane.lhvVol, 33.92, 'methane net heating value', 2e-4);
closeTo(methane.relativeDensity, 0.5540, 'methane relative density', 2e-3);
closeTo(methane.wobbe, 50.6, 'methane Wobbe index', 2e-3);
closeTo(methane.airPerGas, 9.55, 'methane stoichiometric air', 2e-3);
closeTo(methane.hhvMass, 55.52, 'methane gross heating value per kg', 1e-3);

// Hydrogen is the other end of the range: very light, very high per kg.
const hydrogen = calculate({
  methane: '0', ethane: '0', propane: '0', butane: '0', pentane: '0',
  hydrogen: '100', carbonDioxide: '0', nitrogen: '0'
});
closeTo(hydrogen.hhvMass, 141.79, 'hydrogen gross heating value per kg', 1e-3);
closeTo(hydrogen.relativeDensity, 0.0696, 'hydrogen relative density', 2e-3);
assert.ok(hydrogen.hhvVol < 13 && hydrogen.hhvVol > 12, 'hydrogen has a low volumetric value');

// A composition with no fuel at all is legal arithmetic: zero heat, zero air.
const inert = calculate({
  methane: '0', ethane: '0', propane: '0', butane: '0', pentane: '0',
  hydrogen: '0', carbonDioxide: '50', nitrogen: '50'
});
assert.equal(inert.hhvVol, 0);
assert.equal(inert.wobbe, 0);
assert.equal(inert.airPerGas, 0);
assert.equal(inert.shares.length, 0);
closeTo(inert.relativeDensity, 36.012 / AIR, 'inert gas relative density', 1e-5);

// The default and a few named compositions against the independent model.
for (const [label, input] of [
  ['default', {}],
  ['lean gas', { methane: '70', ethane: '2', propane: '0', butane: '0', pentane: '0', hydrogen: '0', carbonDioxide: '3', nitrogen: '25' }],
  ['rich gas', { methane: '80', ethane: '9', propane: '5', butane: '2', pentane: '1', hydrogen: '0', carbonDioxide: '1', nitrogen: '2' }]
]) {
  const result = calculate(input);
  const oracle = referenceModel({ ...defaults, ...input });
  for (const key of ['molarMass', 'relativeDensity', 'hhvVol', 'lhvVol', 'wobbe', 'hhvMass', 'lhvMass', 'airPerGas']) {
    closeTo(result[key], oracle[key], `${label} ${key}`, 2e-4);
  }
}

// Deterministic sweep: random dry-gas analyses that always total 100 mol %.
let seed = 20261210;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
let sweeps = 0;
for (let index = 0; index < 400; index += 1) {
  const weights = C.COMPONENTS.map(() => random() ** 2);
  const sum = weights.reduce((total, weight) => total + weight, 0);
  let input = {};
  let assigned = 0;
  C.COMPONENTS.forEach((component, position) => {
    const share = position === C.COMPONENTS.length - 1
      ? Math.round((100 - assigned) * 100) / 100
      : Math.round(weights[position] / sum * 10000) / 100;
    input[component.id] = String(share);
    assigned = Math.round((assigned + share) * 100) / 100;
  });
  const result = calculate(input);
  const oracle = referenceModel({ ...defaults, ...input });
  for (const key of ['molarMass', 'relativeDensity', 'hhvVol', 'lhvVol', 'wobbe', 'hhvMass', 'lhvMass', 'airPerGas']) {
    closeTo(result[key], oracle[key], `sweep ${index} ${key}`, 2e-4);
  }
  assert.ok(result.hhvVol >= 0 && result.relativeDensity > 0.05, `sweep ${index} relative density out of range`);
  sweeps += 1;
}

// The ideal-gas molar volume the whole page rests on.
closeTo(C.MOLAR_VOLUME_15 * 1000, 23.645, 'molar volume at 15 C', 1e-4);

// Parsing: numbers, comma grouping and the 100 mol % tolerance.
assert.equal(failure({ methane: 100, ethane: 0, propane: 0, butane: 0, pentane: 0, hydrogen: 0, carbonDioxide: 0, nitrogen: 0 }), null,
  'numeric input must be accepted');
assert.equal(failure({ ...defaults, methane: ' 89.5 ' }), null);
assert.equal(failure({ ...defaults, methane: '89.54' }), null,
  'a 0.04 mol % rounding surplus is inside the tolerance');
assert.equal(failure({ ...defaults, methane: '89.54' }), null);
assert.equal(failure({ ...defaults, methane: '89.56' }),
  'The components add up to 100.06 mol %, but a dry gas analysis has to total 100 mol %.');
assert.equal(failure({ methane: '50' }),
  'The components add up to 60.50 mol %, but a dry gas analysis has to total 100 mol %.');
assert.equal(failure({ methane: '120' }), 'Methane cannot be above 100 mol %.');
assert.equal(failure({ ...defaults, nitrogen: 'abc' }),
  'Enter Nitrogen as a number of mol %, such as 1.5.');
assert.equal(failure({ ...defaults, hydrogen: '-1' }),
  'Enter Hydrogen as a number of mol %, such as 1.5.');
assert.equal(failure({ methane: '0', ethane: '0', propane: '0', butane: '0', pentane: '0', hydrogen: '0', carbonDioxide: '0', nitrogen: '0' }),
  'The components add up to 0.00 mol %, but a dry gas analysis has to total 100 mol %.');
assert.equal(failure({ ...defaults, methane: '92.5', propane: '', butane: '', pentane: '' }), null, 'a blank component is zero');

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const matches = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(matches.length, 1, 'catalog slug must exist exactly once');
const entry = matches[0];
assert.equal(entry.name, 'Natural Gas Composition Calculator');
assert.equal(entry.category, 'Oil, Gas & Marine Engineering');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.reviewedAt, null);
assert.equal(entry.listed, true);
assert.equal(entry.legacyCategory, null);
assert.equal(new Set(entry.tags).size, entry.tags.length, 'duplicate tags');
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'duplicate aliases');
assert.ok(entry.method.length > 1000, 'method must document arithmetic, ranges and limits');
assert.equal(entry.sources.length, 2, 'both reference sources must be cited');
for (const source of entry.sources) assert.match(source.url, /^https:\/\/en\.wikipedia\.org\/wiki\//);
assert.ok(entry.sources[0].title.includes('Heat of combustion') && entry.sources[0].title.includes('890.7'),
  'the heating-value source must name the values it supports');
assert.equal(catalog.tools.length, 2893, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2632, 'public tools');
const kinds = Object.fromEntries(['golden', 'boundary', 'validation'].map((kind) =>
  [kind, entry.testCases.filter((testCase) => testCase.kind === kind).length]));
assert.deepEqual(kinds, { golden: 6, boundary: 5, validation: 8 });
for (const testCase of entry.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure({ ...defaults, ...testCase.input }), testCase.expectedError, testCase.name);
    continue;
  }
  const input = { ...defaults, ...testCase.input };
  const result = calculate(input);
  const expected = testCase.expected;
  for (const [key, value] of Object.entries(expected)) {
    if (typeof value === 'number') closeTo(result[key], value, `${testCase.name} ${key}`);
    else assert.equal(result[key], value, `${testCase.name} ${key}`);
  }
  const oracle = referenceModel(input);
  for (const key of ['molarMass', 'relativeDensity', 'hhvVol', 'lhvVol', 'wobbe', 'hhvMass', 'lhvMass', 'airPerGas']) {
    closeTo(result[key], oracle[key], `${testCase.name} oracle ${key}`, 2e-4);
  }
}

// The page stays self-contained, labelled, keyboard-operable and offline.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'no network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'no remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'no remote styles');
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'no inline event handlers');
assert.ok(html.includes('<form id="gas-composition-form"'), 'form missing');
assert.ok(html.includes('aria-live="polite"'), 'result region must be announced');
assert.ok(html.includes('role="alert"'), 'error region must be announced');
assert.ok(html.includes('/assets/app.js'), 'shared script missing');
assert.ok(html.includes('/assets/style.css'), 'shared stylesheet missing');
assert.ok(html.includes('type="submit"'), 'submit button missing');
assert.ok(/<button type="button"[^>]*id="reset"/.test(html), 'reset button missing');
assert.ok(html.includes('color:var(--on-accent,#0b1017)'), 'primary button needs the on-accent token');
for (const component of C.COMPONENTS) {
  assert.ok(html.includes(`id="${component.id}"`), `control ${component.id} missing`);
  assert.ok(html.includes(`for="${component.id}"`), `label ${component.id} missing`);
}
const ids = Array.from(html.matchAll(/\sid="([^"]+)"/g), (match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'duplicate HTML id');
for (const match of html.matchAll(/getElementById\("([^"]+)"\)/g)) {
  assert.ok(ids.includes(match[1]), `script references missing id ${match[1]}`);
}
assert.ok(html.includes('min-height:44px'), 'controls need 44 px tap targets');
assert.ok(html.includes('@media (max-width:560px)'), 'mobile layout must adapt');
assert.ok(!html.includes('<div class="tool-header">'.concat('<a')), 'tool pages must not carry their own back link');
console.log(`Gas composition: ${entry.testCases.length} catalog cases, ${sweeps} sweeps passed`);
