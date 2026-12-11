/* Class-D output filter: the fixture is solved in Python from the second-order
   relations in TI application note SLOA119B (fc = 1/(2 pi sqrt(L C)),
   Q = R sqrt(C/L), zeta = 1/(2Q), 20 log10(Q) at the cutoff, and the BTL
   single-ended equivalents). The suite replays it, reproduces the note's three
   worked examples, proves the scaling identities, pins the page contract and the
   catalog record, and keeps the catalog totals and the Audio count honest. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'class-d-output-filter-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* cdof:start */';
const endMarker = '/* cdof:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = ClassDCore;', sandbox);
const C = sandbox.module.exports;

const fixture = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/class_d_output_filter_calculator_vectors.json'), 'utf8'));
const near = (actual, expected, label, tolerance) => {
  const tol = tolerance === undefined ? 1e-9 : tolerance;
  assert.ok(Number.isFinite(actual), label + ': ' + actual + ' is not a finite number');
  assert.ok(Math.abs(actual - expected) <= tol * Math.max(1, Math.abs(expected)),
    label + ': ' + actual + ' is not within ' + tol + ' of ' + expected);
};
const run = (input) => C.estimate(input);
const failure = (input) => {
  try { C.estimate(input); } catch (error) { return error.message; }
  return null;
};
const compare = (actual, expected, label) => {
  for (const key of Object.keys(expected)) {
    const value = expected[key];
    if (typeof value === 'number') {
      near(actual[key], value, label + ' ' + key);
    } else {
      assert.deepEqual(actual[key], value, label + ' ' + key);
    }
  }
};

// ---- The constants the page models and the ranges it accepts.
assert.equal(JSON.stringify(C.LIMITS), JSON.stringify({
  inductance: [0.1, 1000], capacitance: [0.01, 100], load: [0.5, 64], checkFrequency: [100, 1000000],
}));
assert.equal(JSON.stringify(C.SWEEP), JSON.stringify([1000, 5000, 10000, 20000, 50000, 100000]));
assert.equal(JSON.stringify(C.TYPES), JSON.stringify({
  type1: { cScale: 2, rScale: 0.5 }, type2: { cScale: 1, rScale: 0.5 }, se: { cScale: 1, rScale: 1 },
}));

// ---- The fixture: golden, boundary and validation cases from the reference.
for (const item of fixture.cases) {
  if (item.expectedError) {
    assert.equal(failure(item.input), item.expectedError, '[' + item.name + '] expected "' + item.expectedError + '"');
  } else {
    compare(run(item.input), item.expected, '[' + item.name + ']');
  }
}
assert.equal(fixture.cases.filter((item) => item.kind === 'golden').length, 15, 'fifteen golden cases');
assert.equal(fixture.cases.filter((item) => item.kind === 'boundary').length, 6, 'six boundary cases');
assert.equal(fixture.cases.filter((item) => item.kind === 'validation').length, 12, 'twelve validation cases');

// ---- The published worked examples from TI SLOA119B.
const ti1 = run({ type: 'type1', inductance: '10', capacitance: '0.68', load: '4', checkFrequency: '20000' });
near(ti1.cutoff, 43156, 'the Type-1 example lands on 43.156 kHz', 2e-4);
near(ti1.q, 0.737, 'the Type-1 example has Q 0.737', 1e-3);
near(ti1.peakingDb, -2.65, 'the Type-1 example reads -2.65 dB at the cutoff', 0.01);
const ti2 = run({ type: 'type2', inductance: '10', capacitance: '1.5', load: '4', checkFrequency: '20000' });
near(ti2.cutoff, 41093, 'the Type-2 example lands on 41.093 kHz', 2e-4);
near(ti2.q, 0.775, 'the Type-2 example has Q 0.775', 1e-3);
const ti3 = run({ type: 'type1', inductance: '10', capacitance: '0.69', load: '4', checkFrequency: '20000' });
near(ti3.cutoff, 42843, 'the hybrid equivalent (1.38 uF) lands on 42.843 kHz', 2e-4);
near(ti3.q, 0.743, 'the hybrid equivalent has Q 0.743', 1e-3);

// ---- The single-ended conversions and the scaling identities.
const typeCase = run({ type: 'type1', inductance: '10', capacitance: '0.68', load: '4', checkFrequency: '20000' });
near(typeCase.cSe, 1.36, 'Type-1 doubles the differential capacitor');
near(typeCase.rSe, 2, 'Type-1 halves the bridge load');
const commonMode = run({ type: 'type2', inductance: '10', capacitance: '0.68', load: '4', checkFrequency: '20000' });
near(commonMode.cSe, 0.68, 'Type-2 uses the common-mode capacitor as is');
near(commonMode.rSe, 2, 'Type-2 halves the bridge load');
const single = run({ type: 'se', inductance: '10', capacitance: '0.68', load: '4', checkFrequency: '20000' });
near(single.cSe, 0.68, 'a single-ended stage uses its capacitor');
near(single.rSe, 4, 'a single-ended stage uses its full load');
near(single.q, 4 * Math.sqrt(0.068), 'Q is R times the square root of C over L');

const doubledL = run({ type: 'se', inductance: '20', capacitance: '0.68', load: '4', checkFrequency: '20000' });
near(doubledL.cutoff, single.cutoff / Math.SQRT2, 'twice the inductance moves the cutoff by root two', 1e-12);
near(doubledL.q, single.q / Math.SQRT2, 'twice the inductance lowers Q by root two', 1e-12);
const doubledC = run({ type: 'se', inductance: '10', capacitance: '1.36', load: '4', checkFrequency: '20000' });
near(doubledC.cutoff, single.cutoff / Math.SQRT2, 'twice the capacitance moves the cutoff by root two', 1e-12);
near(doubledC.q, single.q * Math.SQRT2, 'twice the capacitance raises Q by root two', 1e-12);
const doubledR = run({ type: 'se', inductance: '10', capacitance: '0.68', load: '8', checkFrequency: '20000' });
near(doubledR.q, single.q * 2, 'twice the load doubles Q', 1e-12);
near(doubledR.damping, single.damping / 2, 'twice the load halves the damping ratio', 1e-12);
near(doubledR.cutoff, single.cutoff, 'the cutoff does not depend on the load', 1e-12);

// ---- The response at the cutoff is 20 log10(Q), it falls by 6 dB per octave
// well above the cutoff, and the sweep carries the six tabulated frequencies.
near(single.peakingDb, 20 * Math.log10(single.q), 'the response at the cutoff is 20 log10 Q', 1e-12);
assert.ok(single.checkDb > -1 && single.checkDb < 1, 'the 20 kHz check sits just below the passband');
const high = run({ type: 'se', inductance: '10', capacitance: '0.68', load: '4', checkFrequency: '200000' });
assert.ok(high.checkDb < single.checkDb - 20, '20 kHz below 200 kHz costs more than 20 dB');
assert.ok(high.checkDb < -20, 'a decade past the cutoff is well attenuated');
assert.equal(single.sweep.length, 6, 'six sweep rows');
assert.equal(single.sweep[0].frequency, 1000);
assert.equal(single.sweep[5].frequency, 100000);
assert.ok(single.sweep[0].db > -1 && single.sweep[0].db < 1, '1 kHz is inside the passband');
assert.ok(single.sweep[5].db < single.sweep[3].db - 5, '100 kHz is well below 20 kHz');

// ---- The flags: excessive peaking, an overdamped response and a low cutoff.
const peaked = run({ type: 'se', inductance: '10', capacitance: '4.7', load: '8', checkFrequency: '20000' });
assert.ok(peaked.q > 1, 'this case is underdamped');
assert.equal(peaked.flags.peaking, true, 'more than 1 dB of peaking is flagged');
assert.equal(peaked.flags.underdamped, true, 'a Q above 1 is flagged');
const soft = run({ type: 'se', inductance: '100', capacitance: '0.1', load: '2', checkFrequency: '20000' });
assert.ok(soft.q < 0.6, 'this case is overdamped');
assert.equal(soft.flags.overdamped, true, 'a Q below 0.6 is flagged');
const low = run({ type: 'se', inductance: '220', capacitance: '10', load: '8', checkFrequency: '20000' });
assert.ok(low.cutoff < 20000, 'this cutoff is below the audio band');
assert.equal(low.flags.belowAudio, true, 'a cutoff under 20 kHz is flagged');

// ---- The page contract: labelled fields, live result, no request, no storage.
assert.match(html, /<label class="f" for="type">/, 'the filter type has a label');
assert.match(html, /<label class="f" for="inductance">/, 'the inductance has a label');
assert.match(html, /<label class="f" for="capacitance">/, 'the capacitance has a label');
assert.match(html, /<label class="f" for="load">/, 'the load has a label');
assert.match(html, /<label class="f" for="checkfrequency">/, 'the check frequency has a label');
assert.match(html, /<select id="type"/, 'the filter type is a select');
assert.match(html, /id="cd-out"[^>]*aria-live="polite"/, 'the result is announced');
assert.match(html, /role="alert"/, 'the error is announced');
assert.match(html, /id="reset"/, 'there is a reset');
assert.match(html, /inputmode="decimal"/, 'the fields ask for a decimal keyboard');
assert.match(html, /var\(--on-accent,#07111f\)/, 'the primary button uses the theme on-accent colour');
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|https?:\/\//.test(html.replace(/href="\/assets\//g, '')),
  'the page makes no request and stores nothing');

// ---- The catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'the catalog lists the tool');
assert.equal(record.name, 'Class-D Output Filter Calculator');
assert.equal(record.category, 'Audio');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.icon, '\u{1F39A}');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.tags.includes('class-d') && record.tags.includes('output-filter'), 'tags name the job');
assert.ok(record.aliases.includes('Class D Filter Calculator'), 'aliases cover the search spelling');
assert.ok(record.aliases.length >= 6, 'aliases cover the search spellings');
assert.ok(record.method.length > 1500, 'method records the relations and the limits');
assert.ok(record.method.includes('sqrt(C / L)') && record.method.includes('SLOA119B') && record.method.includes('0.707'),
  'method states the Q relation, the source and the recommended damping');
assert.equal(record.sources.length, 1, 'the application note is cited');
assert.match(record.sources[0].url, /^https:\/\/www\.ti\.com\/lit\/an\/sloa119b\/sloa119b\.pdf$/);
assert.ok(/\bLC Filter Design\b/.test(record.sources[0].title), 'the source names the note');
assert.ok(!/\bbearer\b/i.test(JSON.stringify(record)), 'no feedback identifiers');

assert.equal(catalog.tools.length, 2896, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2635, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Audio').length, 73, 'Audio count');

// ---- Every catalog case replays through the same core the page uses.
for (const item of record.testCases) {
  if (item.expectedError) {
    assert.equal(failure(item.input), item.expectedError, '[' + item.name + '] expected "' + item.expectedError + '"');
  } else {
    compare(run(item.input), item.expected, '[' + item.name + ']');
  }
}
assert.equal(record.testCases.length, 33, 'the catalog carries the golden, boundary and validation cases');

// ---- The page refuses the ends of the range by name rather than guessing.
assert.equal(failure({ type: 'type1', inductance: '1001', capacitance: '0.68', load: '4', checkFrequency: '20000' }),
  'The inductance must be between 0.1 and 1000 µH.');
assert.equal(failure({ type: 'type1', inductance: '10', capacitance: '0.68', load: '4', checkFrequency: '2000000' }),
  'The check frequency must be between 100 and 1000000 Hz.');
console.log('class-d output filter: ok');
