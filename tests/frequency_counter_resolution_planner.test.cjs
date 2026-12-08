/* Frequency counter resolution planner: the published direct-counting
   relations, an independently written oracle over a random sweep, the catalog
   replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'frequency-counter-resolution-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* freq-counter-core:start */');
const end = html.indexOf('/* freq-counter-core:end */');
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + '/* freq-counter-core:end */'.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn FreqCounterCore;\n})', { filename: 'freq-counter-core.js' })();

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.calculate(input));
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};

// ---- An independent implementation of the published relations:
// count = f x T, one count = 1 / T hertz, timebase error = f x ppm / 1e6,
// combined = hypot(count resolution, timebase), worst = their sum,
// digits = floor(log10 count) + 1, crossover gate = 1e6 / (f x ppm).
const UNITS = { Hz: 1, kHz: 1e3, MHz: 1e6, GHz: 1e9 };
const reference = (input) => {
  const gate = Number(String(input.gate).replace(',', '.'));
  const frequency = Number(String(input.frequency).replace(',', '.')) * UNITS[input.frequencyUnit || 'MHz'];
  const ppm = Number(String(input.ppm).replace(',', '.'));
  const counts = frequency * gate;
  const resolution = 1 / gate;
  const timebase = frequency * ppm / 1e6;
  return {
    gate, frequency, ppm, counts, resolution,
    resolutionPpm: 1e6 / counts,
    timebase,
    combined: Math.hypot(resolution, timebase),
    worst: resolution + timebase,
    digits: counts >= 1 ? Math.floor(Math.log10(counts) + 1e-9) + 1 : 0,
    crossover: 1e6 / (frequency * ppm),
  };
};
const close = (actual, expected, label) => {
  const tolerance = Math.abs(expected) * 1e-9 + 1e-15;
  assert.ok(Math.abs(actual - expected) <= tolerance, label + ': ' + actual + ' vs ' + expected);
};

// ---- Published anchors. HP AN 200-4: a 1 s gate makes each count 1 Hz and a
// 10 s gate 0.1 Hz; Keysight 5989-8431EN: one count is 1 Hz at a 1 s gate, and
// a 1 ppm timebase moves a 10 MHz reading by 10 Hz.
const oneSecond = run({ gate: '1', frequency: '10', frequencyUnit: 'MHz', ppm: '1' });
assert.equal(oneSecond.texts.resolution, '1 Hz', 'a 1 s gate resolves 1 Hz');
assert.equal(oneSecond.counts, 10000000, '10 MHz for one second is ten million counts');
assert.equal(oneSecond.texts.timebase, '10 Hz', '1 ppm of 10 MHz is 10 Hz');
assert.equal(oneSecond.verdict, 'timebase', '1 ppm at 10 MHz is limited by the reference, not the gate');
const tenSeconds = run({ gate: '10', frequency: '10', frequencyUnit: 'MHz', ppm: '1' });
assert.equal(tenSeconds.texts.resolution, '100 mHz', 'a 10 s gate resolves 0.1 Hz');
assert.equal(tenSeconds.texts.crossover, '100 ms', 'the 1 Hz resolution overtakes 10 Hz of timebase error below 0.1 s');
const kilo = run({ gate: '1', frequency: '1', frequencyUnit: 'kHz', ppm: '1' });
assert.equal(kilo.texts.crossover, '1000 s', '1 kHz needs a 1000 s gate before its count resolution beats 1 mHz of timebase error');
assert.equal(kilo.verdict, 'counts', 'a low frequency is limited by counting');
const balanced = run({ gate: '1', frequency: '1', frequencyUnit: 'MHz', ppm: '1' });
assert.equal(balanced.verdict, 'balanced', '1 MHz at 1 ppm has 1 Hz on both sides');
assert.equal(balanced.texts.combined, '1.41 Hz', 'the root sum of squares of 1 Hz and 1 Hz');
assert.equal(balanced.texts.worst, '2.00 Hz', 'the plain sum of the two terms');

// ---- The inverse relation between the gate time and each target resolution.
for (const result of [oneSecond, kilo, tenSeconds]) {
  assert.equal(result.targets.length, 3, 'three target resolutions');
  assert.deepEqual(Array.from(result.targets, (row) => row.resolutionHz), [1, 0.1, 0.01]);
  assert.deepEqual(Array.from(result.targets, (row) => row.gateSeconds), [1, 10, 100]);
  for (const row of result.targets) {
    close(row.gateSeconds * row.resolutionHz, 1, 'gate x target resolution');
    close(row.counts, result.frequencyHz * row.gateSeconds, 'counts at the target gate');
  }
  assert.equal(result.texts.t1, '1 s');
  assert.equal(result.texts.t2, '10 s');
  assert.equal(result.texts.t3, '100 s');
}

// ---- Unit equivalence and formatting.
const hz = run({ gate: '1', frequency: '1000', frequencyUnit: 'Hz', ppm: '1' });
const khz = run({ gate: '1', frequency: '1', frequencyUnit: 'kHz', ppm: '1' });
assert.deepEqual(khz.texts, hz.texts, 'hertz and kilohertz describe the same reading');
const ghz = run({ gate: '0.001', frequency: '2.4', frequencyUnit: 'GHz', ppm: '0.5' });
const mhz = run({ gate: '0.001', frequency: '2400', frequencyUnit: 'MHz', ppm: '0.5' });
assert.deepEqual(ghz.texts, mhz.texts, 'gigahertz and megahertz describe the same reading');
assert.equal(run({ gate: '1', frequency: '5', frequencyUnit: 'Hz', ppm: '1' }).texts.relText, undefined, 'no stray keys');
assert.equal(run({ gate: '1', frequency: '5', frequencyUnit: 'Hz', ppm: '1' }).texts.resolutionPpm, '20%', '5 counts is 20 percent per count');
assert.equal(run({ gate: '1', frequency: '0.01', frequencyUnit: 'Hz', ppm: '1' }).texts.counts, '0.01', 'a fractional count is not rounded up to one');
assert.equal(run({ gate: '1', frequency: '0.01', frequencyUnit: 'Hz', ppm: '1' }).texts.digits, 'none', 'no significant digit below one count');
assert.equal(run({ gate: '100', frequency: '0.01', frequencyUnit: 'Hz', ppm: '1' }).texts.resolutionPpm, '100%', 'one count in a hundred seconds at 0.01 Hz');
assert.equal(C.formatCounts(10000000), '10,000,000');
assert.equal(C.formatCounts(1000), '1,000');
assert.equal(C.formatCounts(5), '5');
assert.equal(C.formatCounts(0.5), '0.5');
assert.equal(C.formatGate(1), '1 s');
assert.equal(C.formatGate(0.001), '1 ms');
assert.equal(C.formatGate(0.1), '100 ms');
assert.equal(C.formatGate(100), '100 s');
assert.equal(C.formatPpm(1), '1 ppm');
assert.equal(C.formatPpm(0.001), '0.001 ppm');
assert.equal(C.formatPpm(0.0001), '< 0.001 ppm');
assert.equal(C.formatPpm(1000), '1000 ppm');
assert.equal(C.formatPpm(200000), '20%');
assert.equal(C.formatPpm(1000000), '100%');
assert.equal(C.formatFrequency(1), '1 Hz');
assert.equal(C.formatFrequency(1e3), '1 kHz');
assert.equal(C.formatFrequency(0.01), '10 mHz');
assert.equal(C.formatFrequency(4e10), '40 GHz');

// ---- Refusals.
assert.equal(failure({ gate: '', frequency: '10', ppm: '1' }), 'Enter the gate time in seconds.');
assert.equal(failure({ gate: '   ', frequency: '10', ppm: '1' }), 'Enter the gate time in seconds.');
assert.equal(failure({ gate: '1e3', frequency: '10', ppm: '1' }), 'Gate time must be a number from 0.001 to 100 s.');
assert.equal(failure({ gate: '-1', frequency: '10', ppm: '1' }), 'Gate time must be a number from 0.001 to 100 s.');
assert.equal(failure({ gate: '0.0009', frequency: '10', ppm: '1' }), 'Gate time must be a number from 0.001 to 100 s.');
assert.equal(failure({ gate: '101', frequency: '10', ppm: '1' }), 'Gate time must be a number from 0.001 to 100 s.');
assert.equal(failure({ gate: '1', frequency: '', ppm: '1' }), 'Enter the input frequency.');
assert.equal(failure({ gate: '1', frequency: 'abc', ppm: '1' }), 'Input frequency must be a number from 0.01 Hz to 40 GHz.');
assert.equal(failure({ gate: '1', frequency: '0', ppm: '1' }), 'Input frequency must be a number from 0.01 Hz to 40 GHz.');
assert.equal(failure({ gate: '1', frequency: '0.009', frequencyUnit: 'Hz', ppm: '1' }), 'Input frequency must be a number from 0.01 Hz to 40 GHz.');
assert.equal(failure({ gate: '1', frequency: '41', frequencyUnit: 'GHz', ppm: '1' }), 'Input frequency must be a number from 0.01 Hz to 40 GHz.');
assert.equal(failure({ gate: '1', frequency: '1', frequencyUnit: 'THz', ppm: '1' }), 'Choose a frequency unit from Hz, kHz, MHz or GHz.');
assert.equal(failure({ gate: '1', frequency: '10', ppm: '' }), 'Enter the timebase accuracy in ppm.');
assert.equal(failure({ gate: '1', frequency: '10', ppm: '0' }), 'Timebase accuracy must be a number from 0.001 to 1000 ppm.');
assert.equal(failure({ gate: '1', frequency: '10', ppm: '1001' }), 'Timebase accuracy must be a number from 0.001 to 1000 ppm.');
assert.ok(failure({ gate: '0.001', frequency: '40', frequencyUnit: 'GHz', ppm: '1000' }) === null, 'every ceiling is accepted together');
assert.ok(failure({ gate: '100', frequency: '0.01', frequencyUnit: 'Hz', ppm: '0.001' }) === null, 'every floor is accepted together');

// ---- Random sweep against the independent oracle.
let seed = 20261206;
const next = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const logUniform = (low, high) => Math.exp(Math.log(low) + next() * (Math.log(high) - Math.log(low)));
// The page refuses exponent notation on purpose, so the sweep must hand it
// plain decimal text even for values such as 1e-11 Hz/GHz ratios.
const decimalText = (value) => value.toFixed(12).replace(/0+$/, '').replace(/\.$/, '');
const units = ['Hz', 'kHz', 'MHz', 'GHz'];
let swept = 0;
for (let i = 0; i < 600; i += 1) {
  const gateSeconds = logUniform(0.001, 100);
  const frequencyHz = logUniform(0.01, 4e10);
  const ppm = logUniform(0.001, 1000);
  const frequencyUnit = units[Math.floor(next() * units.length)];
  const input = {
    gate: decimalText(gateSeconds),
    frequency: decimalText(frequencyHz / UNITS[frequencyUnit]),
    frequencyUnit,
    ppm: decimalText(ppm),
  };
  const expected = reference(input);
  const actual = run(input);
  close(actual.counts, expected.counts, 'counts ' + JSON.stringify(input));
  close(actual.resolutionHz, expected.resolution, 'resolution ' + JSON.stringify(input));
  close(actual.resolutionPpm, expected.resolutionPpm, 'relative resolution ' + JSON.stringify(input));
  close(actual.timebaseHz, expected.timebase, 'timebase ' + JSON.stringify(input));
  close(actual.combinedHz, expected.combined, 'combined ' + JSON.stringify(input));
  close(actual.worstHz, expected.worst, 'worst ' + JSON.stringify(input));
  close(actual.crossoverSeconds, expected.crossover, 'crossover ' + JSON.stringify(input));
  assert.equal(actual.digits, expected.digits, 'digits ' + JSON.stringify(input));
  if (expected.digits > 0) {
    assert.ok(actual.counts >= Math.pow(10, expected.digits - 1) * (1 - 1e-9), 'digits lower bound ' + JSON.stringify(input));
    assert.ok(actual.counts < Math.pow(10, expected.digits) * (1 + 1e-9), 'digits upper bound ' + JSON.stringify(input));
  }
  // Invariants that do not depend on the same expression as the page.
  close(actual.combinedHz * actual.combinedHz, (actual.resolutionHz * actual.resolutionHz) + (actual.timebaseHz * actual.timebaseHz),
    'combined squares ' + JSON.stringify(input));
  close(actual.worstHz, actual.resolutionHz + actual.timebaseHz, 'worst sum ' + JSON.stringify(input));
  close(actual.crossoverSeconds * actual.timebaseHz, 1, 'crossover gate ' + JSON.stringify(input));
  if (actual.counts < 10) assert.equal(actual.verdict, 'few', 'few counts verdict ' + JSON.stringify(input));
  else if (actual.timebaseHz > actual.resolutionHz * 1.01) assert.equal(actual.verdict, 'timebase');
  else if (actual.resolutionHz > actual.timebaseHz * 1.01) assert.equal(actual.verdict, 'counts');
  else assert.equal(actual.verdict, 'balanced');
  swept += 1;
}
assert.equal(swept, 600);

// ---- Catalog record and its cases agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Frequency Counter Resolution Planner');
assert.equal(record.category, 'Communications Engineering');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.ok(/1 \/ gate time|1 \/ gate/.test(record.method), 'method names the count resolution');
assert.ok(/parts per million|ppm/.test(record.method), 'method names the timebase rating');
assert.ok(/root sum of squares/.test(record.method), 'method names the combination rule');
assert.ok(/reciprocal/.test(record.method), 'method excludes reciprocal counting');
assert.ok(/browser/.test(record.method), 'method documents local execution');
assert.equal(record.sources.length, 2, 'two sources are cited');
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url)), 'sources carry absolute URLs');
assert.ok(record.sources.some((source) => /200-4/.test(source.title)), 'HP note named');
assert.ok(record.sources.some((source) => /5989-8431/.test(source.title)), 'Keysight note named');

const kinds = (kind) => record.testCases.filter((one) => one.kind === kind).length;
assert.equal(record.testCases.length, 24, 'catalog case count');
assert.equal(kinds('golden'), 8, 'eight golden cases');
assert.equal(kinds('boundary'), 6, 'six boundary cases');
assert.equal(kinds('validation'), 10, 'ten validation cases');

const aliases = {
  resText: (result) => result.texts.resolution,
  countsText: (result) => result.texts.counts,
  relText: (result) => result.texts.resolutionPpm,
  tbText: (result) => result.texts.timebase,
  combText: (result) => result.texts.combined,
  worstText: (result) => result.texts.worst,
  digitsText: (result) => result.texts.digits,
  crossText: (result) => result.texts.crossover,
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
for (const tag of ['communications-engineering', 'test-equipment', 'frequency-counter', 'timebase']) {
  assert.ok(record.tags.includes(tag), 'tag present: ' + tag);
}
assert.equal(catalog.tools.length, 2818, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2557, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Communications Engineering').length, 70, 'Communications Engineering count');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 8, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label for="in-gate">/.test(html), 'the gate field has a label');
assert.ok(/<label for="in-freq">/.test(html), 'the frequency field has a label');
assert.ok(/<label for="in-ppm">/.test(html), 'the timebase field has a label');
assert.ok(/<select id="in-freq-unit"/.test(html), 'the frequency unit select exists');
assert.ok(/<option value="MHz" selected>/.test(html), 'the default unit is megahertz');
assert.ok(/value="1"[^>]*aria-describedby="gate-help"/.test(html), 'the gate defaults to one second');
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

console.log('frequency counter resolution planner: ' + swept + ' swept cases, ' + checked + ' catalog assertions');
