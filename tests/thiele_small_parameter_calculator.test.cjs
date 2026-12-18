/* Thiele-Small parameters: the solver against an independent SI model, the
   identities that tie Qts, Bl and the two efficiency forms together, boundary
   parsing, a seeded sweep, catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'thiele-small-parameter-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* tsp-core:start */';
const endMarker = '/* tsp-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|fetch\s*\(/.test(core), 'the core stays free of DOM and network access');
const C = vm.runInThisContext('(function () {\n' + core + '\nreturn TSPCore;\n})')();

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const failure = (fn) => {
  try { fn(); } catch (error) { return error.message; }
  return null;
};
const close = (actual, expected, label, tolerance = 1e-9) => {
  const span = Math.max(1, Math.abs(expected));
  assert.ok(Math.abs(actual - expected) <= tolerance * span, label + ': ' + actual + ' vs ' + expected);
};

// ---- The independent model: SI units, Bl-form efficiency, Qts from the total resistance.
const RHO = 1.184;
const C_SOUND = 346.1;
const ZERO_SPL = 112.02;
function model(input) {
  const sd = input.sd / 10000;
  const rc2 = RHO * C_SOUND * C_SOUND;
  const vasM3 = input.known === 'vas' ? input.value / 1000 : rc2 * sd * sd * (input.value / 1000);
  const cms = input.known === 'vas' ? vasM3 / (rc2 * sd * sd) : input.value / 1000;
  const omega = 2 * Math.PI * input.fs;
  const mms = 1 / (omega * omega * cms);
  const rootRatio = Math.sqrt(mms / cms);
  const rmsMs = rootRatio / input.qms;
  const rmsEs = rootRatio / input.qes;
  const bl = Math.sqrt(rmsEs * input.re);
  const eta = RHO * bl * bl * sd * sd / (2 * Math.PI * C_SOUND * mms * mms * input.re);
  const spl1w = ZERO_SPL + 10 * Math.log10(eta);
  return {
    qts: rootRatio / (rmsMs + rmsEs),
    vasL: vasM3 * 1000,
    cmsMmN: cms * 1000,
    kmsNmm: 1 / cms / 1000,
    mmsG: mms * 1000,
    rmsNsM: rmsMs,
    blTm: bl,
    zmaxOhm: input.re * (1 + input.qms / input.qes),
    ebp: input.fs / input.qes,
    efficiencyPct: eta * 100,
    spl1w: spl1w,
    spl283: spl1w + 10 * Math.log10(8 / input.re)
  };
}
const FIELDS = ['qts', 'vasL', 'cmsMmN', 'kmsNmm', 'mmsG', 'rmsNsM', 'blTm', 'zmaxOhm', 'ebp',
  'efficiencyPct', 'spl1w', 'spl283'];
const solve = (input) => C.solve({
  fs: String(input.fs), re: String(input.re), qms: String(input.qms), qes: String(input.qes),
  sd: String(input.sd), known: input.known, value: String(input.value)
});

// ---- Exported contract and the shipped defaults.
assert.deepEqual(Array.from(C.MODES), ['vas', 'cms']);
assert.deepEqual(Array.from(C.LIMITS.fs), [5, 2000]);
assert.deepEqual(Array.from(C.LIMITS.vas), [0.05, 2000]);
assert.deepEqual(Array.from(C.LIMITS.cms), [0.005, 20]);
assert.equal(C.DEFAULTS.known, 'vas');
for (const key of ['fs', 're', 'qms', 'qes', 'sd', 'value']) {
  assert.ok(new RegExp('id="' + key + '"[^>]*value="' + C.DEFAULTS[key] + '"').test(html),
    'the markup default matches DEFAULTS: ' + key);
}
assert.equal(C.mode(' VAS '), 'vas');
assert.equal(C.mode(undefined), 'vas', 'the default compliance input is Vas');
assert.equal(failure(() => C.mode('mms')), 'Choose Vas or Cms as the known compliance value.');
assert.equal(C.enclosure(120), 'above 100: a vented box is the usual choice');
assert.equal(C.enclosure(100.0001), 'above 100: a vented box is the usual choice');
assert.equal(C.enclosure(100), 'between 50 and 100: either a sealed or a vented box works');
assert.equal(C.enclosure(50), 'between 50 and 100: either a sealed or a vented box works');
assert.equal(C.enclosure(49.999), 'below 50: a sealed box is the usual choice');

// ---- Parsing: both range ends accepted, everything else refused with its own message.
for (const [key, limits] of Object.entries(C.LIMITS)) {
  const spec = C.FIELDS[key];
  assert.equal(C.readNumber(String(limits[0]), spec), limits[0], key + ' low end');
  assert.equal(C.readNumber(String(limits[1]), spec), limits[1], key + ' high end');
  for (const bad of ['', ' ', 'abc', '0x10', '1e3', '-1', '1.2.3', '5,6']) {
    assert.equal(failure(() => C.readNumber(bad, spec)), spec.message, key + ' refuses ' + JSON.stringify(bad));
  }
}
assert.equal(C.readNumber(' 12.5 ', C.FIELDS.fs), 12.5, 'whitespace is trimmed');
assert.equal(C.readNumber('.5', C.FIELDS.re), 0.5, 'a leading dot is accepted');
assert.equal(failure(() => C.readNumber('6000', C.FIELDS.sd)), 'Sd must be a number from 10 to 5000 cm2.');
assert.equal(failure(() => C.readNumber(4, C.FIELDS.fs)), 'Fs must be a number from 5 to 2000 Hz.');

// ---- The worked example, checked line by line against the independent model.
const sample = { fs: 42, re: 6.2, qms: 3.4, qes: 0.46, sd: 132, known: 'vas', value: 28 };
const result = solve(sample);
const reference = model(sample);
for (const key of FIELDS) close(result[key], reference[key], key);
close(result.qts, (sample.qms * sample.qes) / (sample.qms + sample.qes), 'Qts harmonic');
close(result.ebp, sample.fs / sample.qes, 'EBP');
close(result.vasL, 28, 'Vas unchanged in Vas mode');
close(result.cmsMmN * 0.001 * RHO * C_SOUND * C_SOUND * (132 / 10000) ** 2, 0.028, 'Vas from Cms identity');
close(result.zmaxOhm, 6.2 * (1 + 3.4 / 0.46), 'Zmax');
// Bl inverted from its own definition: Qes = Re/Bl^2 sqrt(Mms/Cms).
close(result.qes, sample.re / (result.blTm * result.blTm) * Math.sqrt(result.mmsG / 1000 / (result.cmsMmN / 1000)),
  'Qes from Bl');
// The two published efficiency forms must agree.
const etaBl = RHO * result.blTm ** 2 * (0.0132) ** 2 / (2 * Math.PI * C_SOUND * (result.mmsG / 1000) ** 2 * sample.re);
const etaVas = 4 * Math.PI ** 2 * sample.fs ** 3 * 0.028 / (C_SOUND ** 3 * result.qes);
close(etaBl, etaVas, 'efficiency forms');
close(result.efficiencyPct, etaBl * 100, 'efficiency');
close(result.spl1w, ZERO_SPL + 10 * Math.log10(etaBl), 'sensitivity');
close(result.spl283, result.spl1w + 10 * Math.log10(8 / sample.re), '2.83 V sensitivity');

// ---- Vas and Cms are the same driver described two ways.
const viaCms = solve({ ...sample, known: 'cms', value: result.cmsMmN });
close(viaCms.qts, result.qts, 'Qts via Cms');
close(viaCms.vasL, result.vasL, 'Vas via Cms');
close(viaCms.blTm, result.blTm, 'Bl via Cms');
close(viaCms.spl1w, result.spl1w, 'sensitivity via Cms');
close(viaCms.mmsG, result.mmsG, 'Mms via Cms');
// The unit switch converts the number in the field, so the driver does not change.
close(C.convertValue('vas', 'cms', 28, 132), result.cmsMmN, 'Vas to Cms conversion');
close(C.convertValue('cms', 'vas', result.cmsMmN, 132), 28, 'Cms to Vas conversion');
assert.equal(C.convertValue('vas', 'vas', 5, 132), 5, 'same unit is a no-op');
assert.ok(/convertValue/.test(html.slice(html.indexOf('/* tsp-core:end */'))), 'the page converts the value on a unit switch');

// ---- A seeded sweep over the whole input space.
let seed = 20261218;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const between = (low, high) => low + random() * (high - low);
let checked = 0;
for (let trial = 0; trial < 400; trial += 1) {
  const known = random() < 0.5 ? 'vas' : 'cms';
  const input = {
    fs: between(5, 2000), re: between(0.1, 64), qms: between(0.2, 20), qes: between(0.05, 10),
    sd: between(10, 5000), known,
    value: known === 'vas' ? between(0.05, 2000) : between(0.005, 20)
  };
  const actual = solve(input);
  const expected = model(input);
  for (const key of FIELDS) close(actual[key], expected[key], 'trial ' + trial + ' ' + key, 1e-12);
  assert.ok(actual.qts < Math.min(input.qms, input.qes), 'Qts is below both partial Q values');
  assert.ok(actual.zmaxOhm > input.re, 'Zmax sits above Re');
  for (const key of FIELDS) assert.ok(Number.isFinite(actual[key]) && actual[key] > 0, key + ' is positive');
  checked += 1;
}

// ---- Catalog replay.
let replayed = 0;
for (const testCase of record.testCases) {
  const input = testCase.input;
  const expected = testCase.expected;
  if (expected.ok === false) {
    assert.equal(failure(() => solve(input)), expected.error, testCase.name);
  } else {
    const actual = solve(input);
    for (const key of FIELDS) {
      const tolerance = 1e-3 + 1e-6 * Math.abs(expected[key]);
      assert.ok(Math.abs(actual[key] - expected[key]) <= tolerance,
        testCase.name + ': ' + key + ' ' + actual[key] + ' vs ' + expected[key]);
    }
    assert.equal(actual.enclosure, C.enclosure(expected.ebp), testCase.name + ': enclosure');
  }
  replayed += 1;
}
assert.equal(replayed, record.testCases.length);
assert.ok(record.testCases.some((item) => item.kind === 'boundary'), 'the record carries boundary cases');
assert.ok(record.testCases.some((item) => item.kind === 'validation'), 'the record carries refusal cases');

// ---- Page contract: controls, labels, live region, layout and offline behaviour.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 8, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing id: ' + id);
for (const id of ['fs', 're', 'qms', 'qes', 'sd', 'value']) {
  assert.ok(new RegExp('<label[^>]*\\bfor="' + id + '"').test(html), 'control has a label: ' + id);
}
assert.ok(/id="known"[^>]*aria-label="[^"]+"/.test(html), 'the unit select has an accessible name');
assert.ok(/id="value"[^>]*aria-label="Compliance value, Vas in litres"/.test(html), 'the compliance input is labelled with its unit');
assert.ok(/setAttribute\("aria-label"/.test(html), 'the unit switch relabels the input');
assert.ok(/id="status"[^>]*role="status"[^>]*aria-live="polite"/.test(html), 'the status line is a live region');
assert.ok(/<form id="tsp-form" novalidate/.test(html), 'the form validates itself');
assert.ok(/type="submit"/.test(html) && /addEventListener\("submit"/.test(html), 'the form submits by button or Enter');
assert.ok(/addEventListener\("change"/.test(html), 'the unit switch re-renders');
assert.ok(/addEventListener\("input"/.test(html), 'the fields re-render as they are typed');
assert.ok(/getElementById\("reset"\)/.test(html), 'a reset restores the example');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/max-width:520px/.test(html) && /max-width:760px/.test(html), 'the grid collapses on narrow screens');
assert.ok(/\.tool-sources li,\.tool-sources a\{overflow-wrap:anywhere\}/.test(html), 'citation titles can wrap');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

assert.equal(record.category, 'Audio');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.ok(record.sources.length >= 1 && /^https:\/\/en\.wikipedia\.org\/wiki\/Thiele\/Small_parameters$/.test(record.sources[0].url),
  'the record cites the parameter reference');
assert.ok(/Qts/.test(record.method) && /EBP/.test(record.method), 'the method names the derived parameters');

console.log('thiele-small parameters: ' + checked + ' seeded trials, ' + replayed +
  ' catalog cases, both efficiency forms and the page contract pass');
