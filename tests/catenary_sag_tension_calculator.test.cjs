/* Regression checks for the catenary sag and tension calculator: the sag,
   cable length, support tension and support angle of a freely hanging cable,
   solving both from the horizontal tension and from a target sag, in metric
   and US units, plus the page's offline contract. The model is re-derived here
   from the catenary equations rather than calling the page's helpers. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'catenary-sag-tension-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* cat-core:start */');
const end = html.indexOf('/* cat-core:end */');
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + '/* cat-core:end */'.length);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = CatenaryCore;', sandbox);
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

// ---- Independent constants and arithmetic.
const FT_PER_M = 1 / 0.3048;
const N_PER_LBF = 4.4482216152605;
const N_M_PER_LBF_FT = N_PER_LBF / 0.3048;

const round = (value, digits) => {
  const factor = 10 ** digits;
  const rounded = Math.round(value * factor + 1e-9) / factor;
  return rounded === 0 ? 0 : rounded;
};

// Solve a (cosh(S/2a) - 1) = d for a by plain bisection on its own bracket.
function parameter(span, sag) {
  let low = span * span / (8 * sag);
  const f = (a) => a * (Math.cosh(span / (2 * a)) - 1) - sag;
  let high = low * 2;
  while (f(high) > 0) high *= 2;
  for (let i = 0; i < 300; i += 1) {
    const mid = (low + high) / 2;
    if (f(mid) > 0) low = mid; else high = mid;
  }
  return (low + high) / 2;
}

function oracle(input) {
  const us = input.system === 'us';
  const spanM = Number(input.span) / (us ? FT_PER_M : 1);
  const weightNm = Number(input.weight) * (us ? N_M_PER_LBF_FT : 1);
  let a;
  let sagM;
  let horizontalN;
  if (input.mode === 'sag') {
    sagM = Number(input.sag) / (us ? FT_PER_M : 1);
    a = parameter(spanM, sagM);
    horizontalN = weightNm * a;
  } else {
    horizontalN = Number(input.tension) * (us ? N_PER_LBF : 1);
    a = horizontalN / weightNm;
    sagM = a * (Math.cosh(spanM / (2 * a)) - 1);
  }
  const slope = Math.sinh(spanM / (2 * a));
  const lengthM = 2 * a * slope;
  const supportN = weightNm * (a + sagM);
  return {
    spanM: round(spanM, 3),
    spanFt: round(spanM * FT_PER_M, 3),
    weightNm: round(weightNm, 3),
    sagM: round(sagM, 3),
    sagFt: round(sagM * FT_PER_M, 3),
    horizontalN: round(horizontalN, 1),
    supportN: round(supportN, 1),
    supportLbf: round(supportN / N_PER_LBF, 1),
    lengthM: round(lengthM, 3),
    lengthFt: round(lengthM * FT_PER_M, 3),
    extraM: round(lengthM - spanM, 3),
    extraPct: round((lengthM - spanM) / spanM * 100, 2),
    angleDeg: round(Math.atan(slope) * 180 / Math.PI, 2),
    parameterM: round(a, 3),
    ratio: round(sagM / spanM, 5)
  };
}

const base = {
  system: 'metric', span: '30', weight: '9.81', mode: 'tension', tension: '500', sag: '2.223'
};

// ---- Grid replay: the page and the oracle agree on every field.
const grid = [
  base,
  { ...base, tension: '1000' },
  { ...base, tension: '250', span: '45', weight: '12.5' },
  { ...base, span: '500', weight: '30', tension: '20000' },
  { ...base, span: '200', weight: '100', mode: 'sag', sag: '25' },
  { ...base, span: '20', weight: '10', mode: 'sag', sag: '100' },
  { ...base, span: '3000', weight: '1000', tension: '100000000' },
  { ...base, span: '1', weight: '0.001', tension: '0.1' },
  { ...base, system: 'us', span: '100', weight: '0.67', tension: '112' },
  { ...base, system: 'us', span: '50', weight: '0.5', mode: 'sag', sag: '2' }
];
for (const input of grid) {
  const got = run(input);
  const want = oracle(input);
  for (const [key, value] of Object.entries(want)) {
    const tolerance = Math.max(1e-6, Math.abs(value) * 1e-6);
    assert.ok(Math.abs(got[key] - value) <= tolerance,
      JSON.stringify(input) + ' ' + key + ': ' + got[key] + ' vs ' + value);
  }
}

// ---- Hand arithmetic for the default case.
const metric = run(base);
const a = 500 / 9.81;
const sag = a * (Math.cosh(30 / (2 * a)) - 1);
assert.ok(Math.abs(metric.sagM - sag) < 0.001, 'sag is a (cosh(S/2a) - 1)');
assert.ok(Math.abs(metric.lengthM - 2 * a * Math.sinh(30 / (2 * a))) < 0.001, 'cable length is 2a sinh(S/2a)');
assert.ok(Math.abs(metric.supportN - 9.81 * (a + sag)) < 0.05, 'support tension is w (a + d)');
assert.ok(Math.abs(metric.angleDeg - Math.atan(Math.sinh(30 / (2 * a))) * 180 / Math.PI) < 0.005,
  'support angle is atan(sinh(S/2a))');

// ---- The two expressions for the support tension agree.
for (const input of grid) {
  const r = run(input);
  const w = r.weightNm;
  const horizontal = input.mode === 'tension'
    ? (input.system === 'us' ? Number(input.tension) * N_PER_LBF : Number(input.tension))
    : r.horizontalN;
  const fromLength = Math.sqrt(horizontal ** 2 + (w * r.lengthM / 2) ** 2);
  assert.ok(Math.abs(fromLength - r.supportN) <= Math.max(0.1, r.supportN * 1e-3),
    'sqrt(H^2 + (wL/2)^2) equals w(a + d) for ' + JSON.stringify(input));
}

// ---- Small sag is close to the parabolic estimate, and never below it.
const small = run({ ...base, tension: '20000' });
const parabolic = 9.81 * 30 ** 2 / (8 * 20000);
assert.ok(small.sagM >= parabolic - 1e-3, 'the catenary sags at least as much as its parabola');
assert.ok(Math.abs(small.sagM - parabolic) / parabolic < 0.01, 'within 1% of the parabolic estimate at tiny sag');
assert.ok(metric.sagM > parabolic, 'the default is slack enough for the parabola to drift');

// ---- Solving from a sag returns the tension that produces it.
for (const target of ['0.5', '2.223', '10', '30']) {
  const fromSag = run({ ...base, mode: 'sag', sag: target });
  const back = run({ ...base, tension: String(fromSag.horizontalN) });
  assert.ok(Math.abs(back.sagM - Number(target)) <= Math.max(0.002, Number(target) * 2e-3),
    'round trip on sag ' + target + ': ' + back.sagM);
}

// ---- Monotonicity.
const heavier = run({ ...base, weight: '19.62' });
const tauter = run({ ...base, tension: '1000' });
const wider = run({ ...base, span: '60' });
assert.ok(heavier.sagM > metric.sagM, 'a heavier cable sags more');
assert.ok(tauter.sagM < metric.sagM, 'more tension sags less');
assert.ok(wider.sagM > metric.sagM, 'a longer span sags more');
assert.ok(heavier.supportN > metric.supportN, 'a heavier cable pulls harder at the supports');
assert.ok(tauter.angleDeg < metric.angleDeg, 'a tauter cable meets the support at a shallower angle');

// ---- Doubling the span at the same parameter quadruples a small sag.
const aFixed = 1000;
const shortSpan = aFixed * (Math.cosh(30 / (2 * aFixed)) - 1);
const longSpan = aFixed * (Math.cosh(60 / (2 * aFixed)) - 1);
assert.ok(Math.abs(longSpan / shortSpan - 4) < 0.02, 'small-sag sag follows the span squared');

// ---- US customary entries describe the same cable as metric.
const usCase = run({ ...base, system: 'us', span: '100', weight: '0.67', tension: '112' });
const metricCase = run({
  ...base,
  span: String(100 / FT_PER_M),
  weight: String(0.67 * N_M_PER_LBF_FT),
  tension: String(112 * N_PER_LBF)
});
for (const key of ['spanM', 'sagM', 'horizontalN', 'supportN', 'lengthM', 'angleDeg']) {
  assert.ok(Math.abs(usCase[key] - metricCase[key]) <= Math.max(1e-3, Math.abs(metricCase[key]) * 1e-5),
    'unit systems agree on ' + key);
}
assert.equal(usCase.spanFt, 100, '100 ft stays 100 ft');
assert.equal(usCase.sagFt, 7.534, 'the sag is reported in feet');

// ---- Refusals carry their own wording.
const refusals = [
  [{ ...base, span: '' }, 'Enter the span between the supports.'],
  [{ ...base, span: 'wide' }, 'The span must be a number, such as 30 or 100.'],
  [{ ...base, span: '0' }, 'The span must be greater than 0.'],
  [{ ...base, span: '3100' }, 'The span must be at most 3,000 m (9,842.52 ft).'],
  [{ ...base, weight: '' }, 'Enter the cable weight per unit length.'],
  [{ ...base, weight: 'heavy' }, 'The cable weight must be a number, such as 9.81 or 0.67.'],
  [{ ...base, weight: '0' }, 'The cable weight must be greater than 0.'],
  [{ ...base, weight: '1200' }, 'The cable weight must be at most 1,000 N/m (68.52 lbf/ft).'],
  [{ ...base, tension: '' }, 'Enter the horizontal tension.'],
  [{ ...base, tension: 'taut' }, 'The horizontal tension must be a number, such as 500 or 112.'],
  [{ ...base, tension: '0' }, 'The horizontal tension must be greater than 0.'],
  [{ ...base, tension: '200000000' }, 'The horizontal tension must be at most 100,000,000 N (22,480,894 lbf).'],
  [{ ...base, tension: '1' }, 'That tension is too low for this span: the cable would sag more than ten times the span.'],
  [{ ...base, mode: 'sag', sag: '' }, 'Enter the sag.'],
  [{ ...base, mode: 'sag', sag: 'deep' }, 'The sag must be a number, such as 2.2 or 7.3.'],
  [{ ...base, mode: 'sag', sag: '0' }, 'The sag must be greater than 0.'],
  [{ ...base, mode: 'sag', sag: '301' }, 'The sag must be at most ten times the span.'],
  [{ ...base, system: 'si' }, 'Choose a unit system from the list.'],
  [{ ...base, mode: 'both' }, 'Choose whether you are solving from tension or sag.']
];
for (const [input, message] of refusals) {
  assert.equal(failure(input), message, JSON.stringify(input));
}
// The limits themselves are accepted.
for (const input of [{ ...base, span: '3000', weight: '1000', tension: '100000000' },
  { ...base, weight: '1000', tension: '100000' },
  { ...base, tension: '100000000' }, { ...base, mode: 'sag', sag: '300' }]) {
  assert.equal(failure(input), null, 'limit accepted: ' + JSON.stringify(input));
}

// ---- Display helpers.
assert.equal(C.group(1234.5, 1), '1,234.5');
assert.equal(C.group(-2.25, 2), '-2.25');
assert.equal(C.dist(2.223), '2.223');
assert.equal(C.dist(47.427), '47.43');
assert.equal(C.dist(605.55), '605.55');
assert.equal(C.group(1000, 0), '1,000');

// ---- Catalog replay: every case in the shipped record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(entry.category, 'Mechanical & Structural Engineering');
assert.equal(entry.subcategory, 'Estimation & calculation');
assert.equal(entry.risk, 'moderate');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.listed, true);
assert.ok(entry.guidance.length > 200, 'guidance explains what the estimate leaves out');
assert.ok(entry.method.length > 1000, 'the method explains the catenary, both directions and the limits');
assert.equal(entry.sources.length, 2, 'two sources');
assert.deepEqual(entry.sources.map((source) => source.url), [
  'https://en.wikipedia.org/wiki/Catenary',
  'https://en.wikipedia.org/wiki/Overhead_power_line'
], 'the catenary curve and the overhead-line sag reference');
for (const source of entry.sources) {
  assert.ok(source.title.length > 40, 'each source names what it supports');
}
assert.equal(entry.testCases.length, 30, 'all catalog cases shipped');
const kinds = (kind) => entry.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(kinds('golden'), 7);
assert.equal(kinds('boundary'), 4);
assert.equal(kinds('validation'), 19);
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
  const haystack = [tool.slug, tool.name, tool.description, (tool.aliases || []).join(' '), (tool.tags || []).join(' ')]
    .join(' ').toLowerCase();
  assert.ok(!/catenary sag|cable sag|wire sag|rope sag|sag and tension|horizontal tension/.test(haystack),
    'no duplicate sag and tension capability: ' + tool.slug);
}

// ---- Catalog totals and the category this tool joins.
assert.equal(catalog.tools.length, 2854, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2593, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Mechanical & Structural Engineering').length, 72,
  'Mechanical & structural count');

// ---- The page stays self-contained, offline, labelled and keyboard accessible.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'page must not use the network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'page must not load remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'page must not load remote styles');
assert.ok(!/https?:\/\/(?!www\.w3\.org\/)/.test(html), 'page must not link off-site');
assert.ok(html.includes('<form id="cat-form"'), 'form missing');
for (const id of ['system', 'span', 'weight', 'mode', 'tension', 'sag', 'tension-field', 'sag-field',
  'err', 'run', 'copy', 'status', 'out', 'headline', 'subline', 'facts', 'notes']) {
  assert.ok(html.includes('id="cat-' + id + '"'), 'element id: cat-' + id);
}
assert.ok(html.includes('aria-live="polite"'), 'results are announced');
assert.ok(html.includes('role="alert"'), 'errors are announced');
assert.ok((html.match(/inputmode="decimal"/g) || []).length >= 4, 'the inputs ask for a decimal keyboard');
assert.ok(!/<input[^>]+type="number"/.test(html), 'text fields keep full control of validation');
assert.ok(html.indexOf('id="cat-span"') < html.indexOf('id="cat-out"'), 'inputs come before the result');
assert.ok(html.includes('id="cat-span-unit"') && html.includes('id="cat-tension-unit"'), 'units are labelled in the form');
assert.ok(html.includes('id="cat-sag-field" hidden'), 'the sag field starts hidden in tension mode');

console.log('catenary sag and tension calculator: all checks passed');
