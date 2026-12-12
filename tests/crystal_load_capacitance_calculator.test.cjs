/* Crystal load capacitance and pull calculator: the published load-capacitance
   and pullability relations, an independently written oracle over a random
   sweep, the catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'crystal-load-capacitance-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* crystal-load-core:start */');
const end = html.indexOf('/* crystal-load-core:end */');
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + '/* crystal-load-core:end */'.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn CrystalLoadCore;\n})', { filename: 'crystal-load-core.js' })();

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.calculate(input));
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};

// ---- Independent implementation. The page writes (Cm / 2) x (1 / (C0 + CL)
// - 1 / (C0 + CLnom)) with Cm in picofarads; this oracle keeps Cm in
// femtofarads and uses the equivalent 500 x Cm(fF) factor.
const reference = (input) => {
  const num = (value, fallback) => Number(String(value === undefined ? fallback : value).replace(',', '.'));
  const f = num(input.frequency, '16');
  const clNom = num(input.cl, '12');
  const c1 = num(input.c1, '20');
  const c2 = num(input.c2, '20');
  const cs = num(input.cs, '3');
  const c0 = num(input.c0, '5');
  const cm = num(input.cm, '10');
  const tol = num(input.tolerance, '30');
  const series = c1 + c2 === 0 ? 0 : (c1 * c2) / (c1 + c2);
  const cl = series + cs;
  const ppm = 500 * cm * (1 / (c0 + cl) - 1 / (c0 + clNom));
  const hz = f * ppm;
  const op = f * (1 + ppm / 1e6);
  const pull = (500 * cm) / ((c0 + clNom) * (c0 + clNom));
  const seriesPpm = (500 * cm) / (c0 + clNom);
  const req = clNom > cs ? 2 * (clNom - cs) : null;
  let verdict;
  if (req === null) verdict = 'untunable';
  else if (Math.abs(ppm) <= tol) verdict = 'ok';
  else if (Math.abs(ppm) <= tol * 2) verdict = 'watch';
  else verdict = 'slow';
  return { f, clNom, c1, c2, cs, c0, cm, tol, series, cl, ppm, hz, op, pull, seriesPpm, req, verdict };
};
const close = (actual, expected, label) => {
  const tolerance = Math.abs(expected) * 1e-9 + 1e-12;
  assert.ok(Math.abs(actual - expected) <= tolerance, label + ': ' + actual + ' vs ' + expected);
};

// ---- Published anchors. ST AN2867 section 3.3: CL = 15 pF with Cs = 5 pF
// needs CL1 = CL2 = 20 pF, so a matched pair must read back as the nominal
// load with no frequency shift. Section 3.7: pullability = Cm x 1e6 /
// (2 (C0 + CL)^2), so 7 fF at C0 = 1.5 pF and CL = 7 pF is 48.4 ppm/pF.
// Abracon's glossary gives the series-to-parallel shift C1 / (2 (C0 + CL)),
// so 10 fF at C0 = 5 pF and CL = 12 pF sits 294 ppm above series resonance.
const stExample = run({ frequency: '16', cl: '15', c1: '20', c2: '20', cs: '5', c0: '5', cm: '10', tolerance: '30' });
assert.equal(stExample.effectiveLoadPf, 15, 'ST worked example reaches 15 pF');
assert.equal(stExample.requiredCapPf, 20, 'ST worked example needs 20 pF capacitors');
assert.equal(stExample.offsetPpm, 0, 'a matched load leaves the frequency alone');
assert.equal(stExample.verdict, 'ok');
const pullExample = run({ frequency: '16', cl: '7', c1: '10', c2: '10', cs: '2', c0: '1.5', cm: '7', tolerance: '30' });
close(pullExample.pullabilityPpmPerPf, 48.442906574394466, 'ST pullability example');
const abracon = run({ frequency: '16', cl: '12', c1: '18', c2: '18', cs: '3', c0: '5', cm: '10', tolerance: '30' });
close(abracon.seriesOffsetPpm, 294.11764705882354, 'Abracon series-to-parallel shift');

// ---- Direction and invariants.
const highLoad = run({ cl: '12', c1: '27', c2: '27', cs: '3' });
const lowLoad = run({ cl: '12', c1: '10', c2: '10', cs: '3' });
assert.ok(highLoad.effectiveLoadPf > 12 && highLoad.offsetPpm < 0, 'more load pulls the frequency down');
assert.ok(lowLoad.effectiveLoadPf < 12 && lowLoad.offsetPpm > 0, 'less load pulls the frequency up');
const swapped = run({ c1: '22', c2: '15', cs: '2.5' });
const straight = run({ c1: '15', c2: '22', cs: '2.5' });
assert.equal(swapped.effectiveLoadPf, straight.effectiveLoadPf, 'the load ignores which pin carries which capacitor');
assert.equal(swapped.offsetPpm, straight.offsetPpm, 'the pull ignores the capacitor order');
for (const result of [stExample, highLoad, lowLoad, swapped]) {
  close(result.operatingMhz, result.frequencyMhz * (1 + result.offsetPpm * 1e-6), 'operating frequency');
  close(result.offsetHz, result.frequencyMhz * result.offsetPpm, 'offset in hertz');
  if (result.requiredCapPf !== null) {
    const roundTrip = run({ cl: String(result.nominalLoadPf), c1: String(result.requiredCapPf), c2: String(result.requiredCapPf), cs: String(result.strayPf) });
    close(roundTrip.effectiveLoadPf, result.nominalLoadPf, 'equal capacitors return the nominal load');
    assert.equal(roundTrip.offsetPpm, 0, 'the solved pair leaves no load offset');
  }
}
// A small load step follows pullability x delta to first order.
const base = { cl: '12', c1: '18', c2: '18', cs: '3', c0: '5', cm: '10' };
const nudged = run({ ...base, c1: '18.01', c2: '18.01' });
const stepPpm = nudged.offsetPpm - run(base).offsetPpm;
const stepPf = nudged.effectiveLoadPf - run(base).effectiveLoadPf;
assert.ok(Math.abs(stepPpm + run(base).pullabilityPpmPerPf * stepPf) <= Math.abs(stepPpm) * 0.01,
  'a small load step follows pullability x delta');

// ---- Refusals.
assert.equal(failure({ frequency: '' }), 'Enter the nominal frequency in MHz.');
assert.equal(failure({ frequency: '   ' }), 'Enter the nominal frequency in MHz.');
assert.equal(failure({ frequency: '1e3' }), 'Nominal frequency must be a number from 0.001 to 1000 MHz.');
assert.equal(failure({ frequency: '-1' }), 'Nominal frequency must be a number from 0.001 to 1000 MHz.');
assert.equal(failure({ frequency: '0' }), 'Nominal frequency must be a number from 0.001 to 1000 MHz.');
assert.equal(failure({ frequency: '1000.1' }), 'Nominal frequency must be a number from 0.001 to 1000 MHz.');
assert.equal(failure({ cl: '' }), "Enter the crystal's nominal load capacitance in pF.");
assert.equal(failure({ cl: '0.9' }), 'Nominal load capacitance must be a number from 1 to 100 pF.');
assert.equal(failure({ cl: '101' }), 'Nominal load capacitance must be a number from 1 to 100 pF.');
assert.equal(failure({ c1: '' }), 'Enter load capacitor C1 in pF.');
assert.equal(failure({ c2: '' }), 'Enter load capacitor C2 in pF.');
assert.equal(failure({ c1: '1001' }), 'Load capacitors must be numbers from 0 to 1000 pF.');
assert.equal(failure({ c2: '-0.5' }), 'Load capacitors must be numbers from 0 to 1000 pF.');
assert.equal(failure({ cs: '' }), 'Enter the stray capacitance in pF.');
assert.equal(failure({ cs: '51' }), 'Stray capacitance must be a number from 0 to 50 pF.');
assert.equal(failure({ c0: '' }), "Enter the crystal's shunt capacitance C0 in pF.");
assert.equal(failure({ c0: '0.05' }), 'Shunt capacitance must be a number from 0.1 to 50 pF.');
assert.equal(failure({ cm: '' }), "Enter the crystal's motional capacitance Cm in fF.");
assert.equal(failure({ cm: '0.05' }), 'Motional capacitance must be a number from 0.1 to 1000 fF.');
assert.equal(failure({ tolerance: '' }), "Enter the crystal's frequency tolerance in ppm.");
assert.equal(failure({ tolerance: '-1' }), 'Frequency tolerance must be a number from 0 to 1000 ppm.');
assert.equal(failure({ tolerance: '1001' }), 'Frequency tolerance must be a number from 0 to 1000 ppm.');
assert.ok(failure({ frequency: '1000', cl: '100', c1: '1000', c2: '1000', cs: '50', c0: '50', cm: '1000', tolerance: '1000' }) === null,
  'every ceiling is accepted together');
assert.ok(failure({ frequency: '0.001', cl: '1', c1: '0', c2: '0', cs: '0', c0: '0.1', cm: '0.1', tolerance: '0' }) === null,
  'every floor is accepted together');

// ---- Random sweep against the independent oracle.
let seed = 20261209;
const next = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const logUniform = (low, high) => Math.exp(Math.log(low) + next() * (Math.log(high) - Math.log(low)));
const decimalText = (value) => value.toFixed(12).replace(/0+$/, '').replace(/\.$/, '');
let swept = 0;
for (let i = 0; i < 600; i += 1) {
  const input = {
    frequency: decimalText(logUniform(0.001, 1000)),
    cl: decimalText(logUniform(1, 100)),
    c1: decimalText(logUniform(0.1, 1000)),
    c2: decimalText(logUniform(0.1, 1000)),
    cs: decimalText(next() * 50),
    c0: decimalText(logUniform(0.1, 50)),
    cm: decimalText(logUniform(0.1, 1000)),
    tolerance: i % 17 === 0 ? '0' : decimalText(logUniform(0.01, 1000)),
  };
  const expected = reference(input);
  const actual = run(input);
  const tag = ' ' + JSON.stringify(input);
  close(actual.effectiveLoadPf, expected.cl, 'effective load' + tag);
  close(actual.offsetPpm, expected.ppm, 'offset ppm' + tag);
  close(actual.offsetHz, expected.hz, 'offset hertz' + tag);
  close(actual.operatingMhz, expected.op, 'operating frequency' + tag);
  close(actual.pullabilityPpmPerPf, expected.pull, 'pullability' + tag);
  close(actual.seriesOffsetPpm, expected.seriesPpm, 'series offset' + tag);
  if (expected.req === null) assert.equal(actual.requiredCapPf, null, 'untunable' + tag);
  else close(actual.requiredCapPf, expected.req, 'required capacitor' + tag);
  assert.equal(actual.verdict, expected.verdict, 'verdict' + tag);
  // Invariants that do not reuse the oracle expression.
  assert.ok(actual.effectiveLoadPf >= actual.strayPf - 1e-12, 'the load is at least the stray capacitance' + tag);
  assert.ok(actual.seriesOffsetPpm > 0, 'series resonance always sits below the nominal load frequency' + tag);
  assert.ok(actual.offsetPpm > -actual.seriesOffsetPpm * 1.000001, 'the load cannot pull below series resonance' + tag);
  swept += 1;
}
assert.equal(swept, 600);

// ---- Catalog record and its cases agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Crystal Load Capacitance & Pull Calculator');
assert.equal(record.category, 'Communications Engineering');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.ok(/C1 x C2/.test(record.method), 'method names the load formula');
assert.ok(/Cm/.test(record.method) && /C0/.test(record.method), 'method names the crystal parameters');
assert.ok(/ppm per pF/.test(record.method), 'method names the pullability unit');
assert.ok(/first-order/.test(record.method), 'method states the model limits');
assert.ok(/browser/.test(record.method), 'method documents local execution');
assert.equal(record.sources.length, 2, 'two sources are cited');
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url)), 'sources carry absolute URLs');
assert.ok(record.sources.some((source) => /AN2867/.test(source.title)), 'ST AN2867 named');
assert.ok(record.sources.some((source) => /Abracon/.test(source.title)), 'Abracon glossary named');

const kinds = (kind) => record.testCases.filter((one) => one.kind === kind).length;
assert.equal(record.testCases.length, 37, 'catalog case count');
assert.equal(kinds('golden'), 10, 'ten golden cases');
assert.equal(kinds('boundary'), 8, 'eight boundary cases');
assert.equal(kinds('validation'), 19, 'nineteen validation cases');

const aliases = {
  effText: (result) => result.texts.effectiveLoad,
  deltaText: (result) => result.texts.loadDelta,
  ppmText: (result) => result.texts.offsetPpm,
  hzText: (result) => result.texts.offsetHz,
  opText: (result) => result.texts.operating,
  pullText: (result) => result.texts.pullability,
  seriesText: (result) => result.texts.series,
  reqText: (result) => result.texts.requiredCap,
};
let checked = 0;
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    checked += 1;
    continue;
  }
  const actual = run(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    const got = aliases[key] ? aliases[key](actual) : actual[key];
    assert.equal(got, expected, testCase.name + ' ' + key);
    checked += 1;
  }
}

// Slug, name and aliases are unique across every record.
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
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
for (const tag of ['communications-engineering', 'crystal', 'oscillator', 'load-capacitance']) {
  assert.ok(record.tags.includes(tag), 'tag present: ' + tag);
}
assert.equal(catalog.tools.length, 2900, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2638, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Communications Engineering').length, 73, 'Communications Engineering count');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 10, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
for (const id of ['in-freq', 'in-cl', 'in-c1', 'in-c2', 'in-cs', 'in-c0', 'in-cm', 'in-tol']) {
  assert.ok(new RegExp('<label for="' + id + '">').test(html), 'labelled control: ' + id);
}
assert.ok(/<form id="crystal-form"/.test(html), 'one form');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.equal((html.match(/<form/g) || []).length, 1, 'one form');
assert.equal((html.match(/<h1>/g) || []).length, 1, 'one heading');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('crystal load capacitance calculator: ' + swept + ' swept cases, ' + checked + ' catalog assertions');
