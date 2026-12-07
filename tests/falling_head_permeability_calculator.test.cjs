/* Regression checks for the falling-head permeability calculator: every catalog
   case is replayed against the page core, k is recomputed from the raw geometry
   and heads without reading the page's own areas, the published IIT Kanpur
   worked example is pinned, an independent ODE integration bisects back to the
   same k, the Caltrans temperature table is checked against its anchors, and the
   page's offline and accessible contract is verified. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'falling-head-permeability-calculator';
const file = path.join(root, 'frontend/tools', slug, 'index.html');
const html = fs.readFileSync(file, 'utf8');
const start = html.indexOf('/* fhp-core:start */');
const end = html.indexOf('/* fhp-core:end */');
assert.ok(start > -1 && end > start, 'permeability core markers missing');
const core = html.slice(start, html.indexOf('*/', end) + 2);
const sandbox = { module: {}, String, Math, RegExp, Number, Error, isFinite, Object };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = FhpCore;', sandbox);
const C = sandbox.module.exports;

const solve = (input) => C.solve(input);
const failure = (input) => {
  try {
    solve(input);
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
assert.equal(entry.category, 'Civil & Geotechnical Engineering');
assert.equal(entry.subcategory, 'Analysis & validation');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.ok(entry.tags.includes('falling-head'));
assert.ok(entry.tags.includes('hydraulic-conductivity'));
assert.ok(entry.sources.length >= 3, 'three falling-head references are expected');
for (const source of entry.sources) {
  assert.ok(/^https?:\/\//.test(source.url), 'source needs an http(s) url');
  assert.ok(source.title.length > 20, 'source needs a descriptive title');
}
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1,
  'the slug may appear exactly once');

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
    const result = solve(testCase.input);
    for (const key of Object.keys(testCase.expected)) {
      assert.deepEqual(result[key], testCase.expected[key], testCase.name + ': ' + key);
    }
  }
}
assert.ok(entry.testCases.length >= 32, 'catalog case count dropped');
assert.ok(kinds.golden >= 10 && kinds.boundary >= 8 && kinds.validation >= 14,
  'case mix drifted');

// --- second route: parse the raw readings and recompute k ------------------
const close = (actual, expected, message, tolerance) => {
  const limit = tolerance === undefined ? 1e-12 : tolerance;
  assert.ok(Math.abs(actual - expected) <= Math.abs(expected) * limit + 1e-18,
    message + ' (got ' + actual + ', want ' + expected + ')');
};

const read = (raw) => Number(String(raw).trim().replace(/,/g, '.'));

function recompute(input) {
  const d = read(input.standpipe);
  const D = read(input.specimen);
  const L = read(input.length);
  const t = read(input.time);
  const h1 = read(input.head1);
  const h2 = read(input.head2);
  const a = Math.PI * d * d / 4;
  const A = Math.PI * D * D / 4;
  const kt = (a * L) / (A * t) * Math.log(h1 / h2);
  return { a, A, kt, h1, h2, d, D, L, t };
}

for (const testCase of entry.testCases) {
  if (testCase.expectedError) continue;
  const model = recompute(testCase.input);
  const result = solve(testCase.input);
  close(result.kt, model.kt, testCase.name + ': k at test temperature');
  close(result.standpipeArea, model.a, testCase.name + ': standpipe area');
  close(result.specimenArea, model.A, testCase.name + ': specimen area');
  close(result.k20, result.kt * result.factor, testCase.name + ': k20 = kT x factor', 1e-14);
  close(result.head1 / result.length, model.h1 / model.L, testCase.name + ': start gradient');
  close(result.head2 / result.length, model.h2 / model.L, testCase.name + ': end gradient');
  assert.ok(result.factor > 0.79 && result.factor <= 1.31, testCase.name + ': factor in table range');
}

// --- published worked example, written down before the code was trusted ----
// IIT Kanpur NPTEL lecture 18: 15 cm sample, 9.8 cm specimen, 0.75 cm standpipe,
// head falling 60 -> 45 cm in 12 min, published k = 3.51e-5 cm/s.
const iit = solve({
  standpipe: '0.75', specimen: '9.8', length: '15',
  time: '720', head1: '60', head2: '45', temperature: '20'
});
assert.ok(Math.abs(iit.kt - 3.51e-5) / 3.51e-5 < 2e-3, 'published example k drifted');
assert.equal(iit.k20Text, '3.51e-5 cm/s');
assert.equal(iit.headline, 'k20 = 3.51e-5 cm/s');
assert.equal(iit.factor, 1);
assert.equal(iit.gradientText, '4.00 \u2192 3.00');

// The same published problem with the head after another 20 minutes (27.86 cm)
// fixes the decay constant: h = h1 exp(-k A t / (a L)).
const decay = 45 * Math.exp(-iit.kt * iit.specimenArea * (20 * 60) / (iit.standpipeArea * 15));
assert.ok(Math.abs(decay - 27.86) < 0.02, 'published continuation drifted: ' + decay);

// --- independent ODE integration, bisected back to k ----------------------
function headAfter(k, a, A, L, h0, seconds, steps) {
  const dt = seconds / steps;
  const c = k * A / (a * L);
  let h = h0;
  for (let i = 0; i < steps; i += 1) {
    const k1 = -c * h;
    const k2 = -c * (h + dt * k1 / 2);
    const k3 = -c * (h + dt * k2 / 2);
    const k4 = -c * (h + dt * k3);
    h += dt * (k1 + 2 * k2 + 2 * k3 + k4) / 6;
  }
  return h;
}

function kFromIntegration(model) {
  let lo = 1e-12;
  let hi = 1e-1;
  for (let i = 0; i < 120; i += 1) {
    const mid = Math.sqrt(lo * hi);
    if (headAfter(mid, model.a, model.A, model.L, model.h1, model.t, 3000) > model.h2) lo = mid;
    else hi = mid;
  }
  return Math.sqrt(lo * hi);
}

for (const readings of [
  { standpipe: '0.75', specimen: '9.8', length: '15', time: '720', head1: '60', head2: '45', temperature: '20' },
  { standpipe: '1', specimen: '10', length: '8', time: '3600', head1: '100', head2: '92', temperature: '12' },
  { standpipe: '0.8', specimen: '8', length: '10', time: '2400', head1: '100', head2: '50', temperature: '18' }
]) {
  const model = recompute(readings);
  const integrated = kFromIntegration(model);
  close(solve(readings).kt, integrated, 'ODE bisection: ' + readings.time + ' s', 1e-8);
}

// --- Caltrans CTM 220 Table 1 ---------------------------------------------
const anchors = [[10, 1.3012], [15, 1.1347], [20, 1.0000], [25, 0.8893], [30, 0.7961]];
for (const [temperature, factor] of anchors) {
  assert.equal(C.factorAt(temperature), factor, 'table anchor at ' + temperature + ' C');
}
assert.equal(C.FACTORS.length, 41, 'table should hold 0.5 C steps from 10 to 30');
assert.equal(C.factorAt(21.5), 0.9646, 'half-step entry');
for (let index = 1; index < C.FACTORS.length; index += 1) {
  assert.ok(C.FACTORS[index] < C.FACTORS[index - 1], 'table is not decreasing at index ' + index);
}
const cold = C.factorAt(12.25);
assert.ok(cold < C.factorAt(12) && cold > C.factorAt(12.5), 'interpolation leaves its bracket');
const hot = solve({ standpipe: '0.75', specimen: '9.8', length: '15', time: '720', head1: '60', head2: '45', temperature: '25' });
assert.equal(hot.factorText, '0.8893');
assert.equal(hot.k20Text, '3.12e-5 cm/s');
assert.ok(hot.k20 < hot.kt, 'correcting a 25 C test to 20 C must lower k');

// --- input handling -------------------------------------------------------
assert.equal(solve({ standpipe: 0.75, specimen: 9.8, length: 15, time: 720, head1: 60, head2: 45, temperature: 20 }).k20Text,
  iit.k20Text, 'numeric input should match the typed strings');
assert.equal(solve({ standpipe: ' 0.75 ', specimen: ' 9.8', length: '15 ', time: ' 720', head1: '60 ', head2: ' 45', temperature: ' 20 ' }).k20Text,
  iit.k20Text, 'padded values should be accepted');
assert.equal(solve({ standpipe: '0,75', specimen: '9,8', length: '15', time: '720', head1: '60', head2: '45', temperature: '20' }).k20Text,
  iit.k20Text, 'decimal commas should be accepted');

// a large standpipe into a small specimen is a fast test, not an error
const fast = solve({ standpipe: '5', specimen: '6', length: '10', time: '60', head1: '100', head2: '20', temperature: '20' });
assert.equal(fast.notes.length, 1);
assert.ok(/constant-head/.test(fast.notes[0]), 'the coarse-soil note should name the constant-head test');
const slow = solve({ standpipe: '0.75', specimen: '9.8', length: '15', time: '60', head1: '60', head2: '59.99', temperature: '20' });
assert.ok(slow.notes.length >= 1 && /head fell only/.test(slow.notes[0]), 'a tiny head drop needs a caution');
assert.equal(failure({ standpipe: '0.75', specimen: '9.8', length: '15', time: '720', head1: '60', head2: '60', temperature: '20' }),
  'Final head must be lower than the initial head.');

// --- page contract --------------------------------------------------------
assert.ok(html.includes('<form id="fhp-form"'), 'form missing');
assert.ok(html.includes('novalidate'), 'form should validate in script');
assert.ok(/aria-live="polite"/.test(html), 'results need a live region');
assert.ok(/role="alert"/.test(html), 'error needs an alert role');
assert.ok(/inputmode="decimal"/.test(html), 'numeric input needs a decimal keyboard');
assert.ok(html.includes('/assets/app.js'), 'shared app script missing');
assert.ok(html.includes('/assets/theme-init.js'), 'theme init missing');
assert.ok(html.includes('id="results" class="results" aria-label="Permeability results" hidden'),
  'results must start hidden');
assert.deepEqual(html.match(/https?:\/\/[^"'\s)<]+/g) || [], [], 'the page may not name an external URL');
assert.ok(!/(?:src|href)\s*=\s*["']https?:/i.test(html), 'page must not fetch from an external origin');
assert.ok(!/url\(\s*["']?https?:/i.test(html), 'no external stylesheet urls');
assert.ok(!/\son\w+=/i.test(html), 'inline event handlers are blocked by the CSP');
assert.ok(!/\beval\s*\(/.test(html), 'eval is blocked by the CSP');
assert.equal((html.match(/<label for="/g) || []).length, 7, 'every field needs a label');
assert.equal((html.match(/aria-describedby="/g) || []).length, 7, 'every field needs a hint');
assert.equal((html.match(/type="number"/g) || []).length, 7, 'seven numeric fields expected');
assert.ok(html.includes('id="reset"'), 'reset button missing');
assert.ok(html.includes('min-height:44px'), 'controls should keep a 44 px target');
for (const match of html.matchAll(/getElementById\("([\w-]+)"\)/g)) {
  assert.ok(html.includes('id="' + match[1] + '"'), 'missing element id: ' + match[1]);
}
for (const [id, value] of [['standpipe', 0.75], ['specimen', 9.8], ['length', 15],
  ['time', 720], ['head1', 60], ['head2', 45], ['temperature', 20]]) {
  assert.ok(html.includes('id="' + id + '"') && html.includes('value="' + value + '"'),
    'the page should open at its core default for ' + id);
}

console.log('falling-head permeability calculator: ' + entry.testCases.length
  + ' catalog cases, independent recomputation, published example, ODE bisection, temperature anchors and page contract pass');
