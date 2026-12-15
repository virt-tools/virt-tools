/* Kalimba tine length calculator: the beam model, the stiffness term, a
   bisection round trip through the inverse, the material and geometry laws,
   limits, refusals, the catalog cases and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'kalimba-tine-length-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* ktc-core:start */';
const endMarker = '/* ktc-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = KalimbaTineCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const near = (actual, expected, label, tolerance) => {
  const limit = tolerance === undefined ? 1e-9 : tolerance;
  const scale = Math.max(1, Math.abs(expected));
  assert.ok(Math.abs(actual - expected) <= limit * scale,
    label + ': ' + actual + ' is not within ' + limit + ' of ' + expected);
};
const solve = (input) => plain(C.describe(input));
const failure = (input) => {
  try { C.describe(input); } catch (error) { return error.message; }
  return null;
};
const base = {
  mode: 'length', note: '9', octave: '4', length: '43',
  thickness: '1', material: 'spring-steel', a4: '440'
};

// ---- Constants and the exported surface.
assert.deepEqual(plain(C.NOTE_NAMES), ['C', 'C\u266f', 'D', 'D\u266f', 'E', 'F', 'F\u266f',
  'G', 'G\u266f', 'A', 'A\u266f', 'B']);
assert.deepEqual(plain(C.MATERIALS).map((m) => m.id),
  ['spring-steel', 'stainless-steel', 'brass']);
assert.equal(C.BETA1, 1.875104068711961);
assert.equal(C.MIN_THICKNESS_MM, 0.2);
assert.equal(C.MAX_THICKNESS_MM, 3);
assert.equal(C.MIN_LENGTH_MM, 8);
assert.equal(C.MAX_LENGTH_MM, 250);
assert.equal(C.MIN_A4_HZ, 415);
assert.equal(C.MAX_A4_HZ, 466);
assert.equal(C.MIN_MIDI, 24);
assert.equal(C.MAX_MIDI, 96);
assert.equal(C.TABLE_ROWS, 13);
assert.deepEqual(plain(Object.keys(C)).sort(), [
  'BETA1', 'MATERIALS', 'MAX_A4_HZ', 'MAX_LENGTH_MM', 'MAX_MIDI', 'MAX_THICKNESS_MM',
  'MESSAGES', 'MIN_A4_HZ', 'MIN_LENGTH_MM', 'MIN_MIDI', 'MIN_THICKNESS_MM', 'NOTE_NAMES',
  'TABLE_ROWS', 'centsPerMm', 'describe', 'frequencyHz', 'frequencyToMidi', 'isNumber',
  'midiToFrequency', 'noteName', 'requiredLengthMm', 'round', 'stiffnessMps'
]);

// ---- The first clamped-free root is 1.8751, and the mode factor follows it.
near(C.BETA1, 1.8751040687, 'first clamped-free root', 1e-10);
assert.ok(Math.abs(Math.cosh(C.BETA1) * Math.cos(C.BETA1) + 1) < 1e-9,
  'beta1 is a root of cosh(x)cos(x) + 1 = 0');
near(C.BETA1 * C.BETA1, 3.5160153, 'the 3.5160 mode factor', 1e-7);

// ---- sqrt(E / 12 rho) for the three presets, in metres per second.
near(C.stiffnessMps(200, 7850), 1457.1010, 'spring steel', 2e-6);
near(C.stiffnessMps(193, 8000), 1417.8916, 'stainless steel', 2e-6);
near(C.stiffnessMps(106, 8500), 1019.4186, 'brass', 2e-6);
for (const material of C.MATERIALS) {
  near(C.stiffnessMps(material.eGpa, material.densityKgM3),
    Math.sqrt(material.eGpa * 1e9 / (12 * material.densityKgM3)),
    material.id + ' stiffness matches its constants', 1e-12);
}

// ---- The forward model: pitch goes with thickness and with 1 / length^2.
const steel = C.stiffnessMps(200, 7850);
const a4Steel = C.frequencyHz(43.0481, 1, steel);
near(a4Steel, 440, 'a 43.05 mm steel tine sounds A4', 3e-4);
near(C.frequencyHz(43.0481, 2, steel), 2 * C.frequencyHz(43.0481, 1, steel),
  'twice the thickness is twice the pitch', 1e-12);
near(C.frequencyHz(86.0962, 1, steel), C.frequencyHz(43.0481, 1, steel) / 4,
  'twice the length is a quarter of the pitch', 1e-12);
near(C.frequencyHz(60.8764, 1, C.stiffnessMps(106, 8500)),
  C.frequencyHz(60.8764, 1, steel) * Math.sqrt(106 / 8500 / (200 / 7850)),
  'brass is softer and denser than steel', 1e-12);

// ---- Equal temperament around the reference A4.
near(C.midiToFrequency(69, 440), 440, 'A4', 1e-12);
near(C.midiToFrequency(60, 440), 261.6256, 'C4', 2e-6);
near(C.midiToFrequency(69, 415), 415, 'baroque A4', 1e-12);
near(C.frequencyToMidi(440, 440), 69, 'A4 back to its number', 1e-12);
assert.equal(C.noteName(69), 'A4');
assert.equal(C.noteName(24), 'C1');
assert.equal(C.noteName(96), 'C7');

// ---- Cents per millimetre shortened: 2400 log2(L / (L - 1)).
near(C.centsPerMm(43.0481), 81.3815, 'a millimetre at A4', 2e-6);
near(C.centsPerMm(100), 2400 * Math.log(100 / 99) / Math.log(2), 'at 100 mm', 1e-12);
assert.ok(C.centsPerMm(20) > C.centsPerMm(80), 'a short tine is more sensitive');

// ---- The default: A4 on a 1 mm spring-steel tine.
const result = solve(base);
assert.equal(result.mode, 'length');
assert.equal(result.material, 'spring-steel');
assert.equal(result.materialLabel, 'Spring steel');
assert.equal(result.note, 'A4');
assert.equal(result.midi, 69);
assert.equal(result.frequency, 440);
near(result.stiffnessMps, 1457.1010, 'stiffness reported', 2e-6);
near(result.lengthMm, 43.0481, 'free length', 2e-6);
near(result.centsPerMm, 81.3815, 'cents per millimetre', 2e-6);
assert.equal(result.rows.length, 13);
assert.equal(result.rows[0].note, 'A4');
assert.equal(result.rows[0].current, true);
assert.equal(result.rows[12].note, 'A5', 'the table ends an octave up');
near(result.rows[12].frequency, 880, 'an octave up', 1e-12);
for (let index = 1; index < result.rows.length; index += 1) {
  assert.ok(result.rows[index].lengthMm < result.rows[index - 1].lengthMm,
    'a higher note needs a shorter tine');
  near(result.rows[index].frequency, result.rows[index - 1].frequency * Math.pow(2, 1 / 12),
    'a semitone apart', 1e-12);
}

// ---- Octave, thickness and material move the length the documented way.
const a3 = solve({ ...base, octave: '3' });
near(a3.lengthMm, result.lengthMm * Math.sqrt(2), 'an octave down is sqrt(2) longer', 1e-9);
const thick = solve({ ...base, thickness: '2' });
near(thick.lengthMm, result.lengthMm * Math.sqrt(2), 'twice the thickness is sqrt(2) longer', 1e-9);
const brass = solve({ ...base, material: 'brass' });
near(brass.lengthMm, result.lengthMm *
  Math.sqrt(C.stiffnessMps(106, 8500) / C.stiffnessMps(200, 7850)),
  'brass is softer, so it needs a shorter tine for the same note', 1e-9);

// ---- A 43 mm tine reads back as A4, slightly sharp.
const back = solve({ ...base, mode: 'pitch', length: '43' });
assert.equal(back.mode, 'pitch');
assert.equal(back.nearestNote, 'A4');
assert.equal(back.nearestMidi, 69);
near(back.frequency, 440.9847, 'read-back frequency', 2e-6);
near(back.cents, 3.8701, 'a few cents sharp', 1e-3);
assert.equal(back.rows.length, 13);
assert.equal(back.rows[0].current, true);

// ---- A bisection on the forward model finds the same length the inverse
// gives, and feeding that length back returns the target pitch exactly.
const bisectLength = (target, thickness, stiffness) => {
  let low = 1;
  let high = 1000;
  for (let step = 0; step < 200; step += 1) {
    const middle = (low + high) / 2;
    if (C.frequencyHz(middle, thickness, stiffness) > target) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
};

let seed = 20261213;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const between = (low, high) => low + (high - low) * random();

let checked = 0;
let refused = 0;
for (let index = 0; index < 300; index += 1) {
  const midi = 24 + Math.floor(random() * 73);
  const octave = Math.floor(midi / 12) - 1;
  const pitchClass = midi % 12;
  const material = C.MATERIALS[Math.floor(random() * C.MATERIALS.length)].id;
  const thickness = Math.round(between(0.2, 3) * 100) / 100;
  const a4 = Math.round(between(415, 466));
  const request = {
    mode: 'length', note: String(pitchClass), octave: String(octave), length: '43',
    thickness: String(thickness), material, a4: String(a4)
  };
  let forward;
  try {
    forward = solve(request);
  } catch (error) {
    assert.match(error.message, /longer than 250 mm|shorter than 8 mm/,
      'only the documented refusals');
    refused += 1;
    continue;
  }
  const stiffness = C.stiffnessMps(
    C.MATERIALS.find((item) => item.id === material).eGpa,
    C.MATERIALS.find((item) => item.id === material).densityKgM3);
  const found = bisectLength(forward.frequency, thickness, stiffness);
  near(found, forward.lengthMm, 'bisection agrees with the closed form: ' + JSON.stringify(request), 1e-7);
  const readBack = solve({ ...request, mode: 'pitch', length: String(forward.lengthMm) });
  near(readBack.frequency, forward.frequency, 'the inverse returns the same pitch', 1e-9);
  near(readBack.cents, 0, 'and reports no offset', 1e-6);
  checked += 1;
}
assert.equal(checked + refused, 300, '300 seeded tines accounted for');
assert.ok(checked > 250, 'most seeded tines are buildable: ' + checked);

// ---- Shorter tines sound higher.
const samples = [];
for (let index = 0; index < 120; index += 1) {
  const length = Math.round(between(8, 150) * 10) / 10;
  try {
    samples.push([length, solve({ ...base, mode: 'pitch', length: String(length) }).frequency]);
  } catch (error) {
    assert.match(error.message, /outside C1 to C7/, 'only the documented refusal');
  }
}
assert.ok(samples.length > 100, 'most sampled lengths are in range: ' + samples.length);
samples.sort((left, right) => left[0] - right[0]);
for (let index = 1; index < samples.length; index += 1) {
  assert.ok(samples[index][1] <= samples[index - 1][1] + 1e-9,
    'length ' + samples[index][0] + ' is not lower');
}

// ---- The limits themselves are accepted.
assert.equal(solve({ ...base, thickness: '0.2' }).thicknessMm, 0.2);
assert.equal(solve({ ...base, thickness: '3' }).thicknessMm, 3);
assert.equal(solve({ ...base, a4: '415' }).a4, 415);
assert.equal(solve({ ...base, a4: '466' }).a4, 466);
assert.equal(solve({ ...base, note: '0', octave: '1' }).note, 'C1');
assert.equal(solve({ ...base, note: '0', octave: '7' }).note, 'C7');
assert.equal(solve({ ...base, mode: 'pitch', length: '8', thickness: '0.2', material: 'brass' }).lengthMm, 8);
assert.equal(solve({ ...base, mode: 'pitch', length: '250', thickness: '3' }).lengthMm, 250);

// ---- A number is accepted as a number, so a Node sweep can pass it directly.
near(solve({ ...base, thickness: 1.0000000000000002 }).thicknessMm, 1, 'numeric thickness', 1e-12);

// ---- Refusals.
assert.equal(failure({ ...base, mode: '' }), 'Choose whether to find a length or a note.');
assert.equal(failure({ ...base, material: 'titanium' }), 'Choose a tine material.');
assert.equal(failure({ ...base, thickness: '' }), 'Enter the tine thickness.');
assert.equal(failure({ ...base, thickness: '1,0' }),
  'Write the tine thickness in millimetres, for example 1.');
assert.equal(failure({ ...base, thickness: '0.1' }),
  'The tine thickness must be between 0.2 and 3 mm.');
assert.equal(failure({ ...base, thickness: '3.01' }),
  'The tine thickness must be between 0.2 and 3 mm.');
assert.equal(failure({ ...base, a4: '' }), 'Enter the reference pitch for A4.');
assert.equal(failure({ ...base, a4: '440hz' }),
  'Write the reference A4 pitch in hertz, for example 440.');
assert.equal(failure({ ...base, a4: '414' }),
  'The reference A4 pitch must be between 415 and 466 Hz.');
assert.equal(failure({ ...base, a4: '467' }),
  'The reference A4 pitch must be between 415 and 466 Hz.');
assert.equal(failure({ ...base, note: '12' }), 'Choose a note from the list.');
assert.equal(failure({ ...base, octave: '9' }), 'Choose an octave from the list.');
assert.equal(failure({ ...base, note: '0', octave: '0' }),
  'The note must be between C1 and C7.');
assert.equal(failure({ ...base, note: '11', octave: '7' }),
  'The note must be between C1 and C7.');
assert.equal(failure({ ...base, mode: 'pitch', length: '' }), 'Enter the tine length.');
assert.equal(failure({ ...base, mode: 'pitch', length: 'long' }),
  'Write the tine length in millimetres, for example 43.');
assert.equal(failure({ ...base, mode: 'pitch', length: '7' }),
  'The tine length must be between 8 and 250 mm.');
assert.equal(failure({ ...base, mode: 'pitch', length: '251' }),
  'The tine length must be between 8 and 250 mm.');
assert.equal(failure({ ...base, mode: 'pitch', length: '250', thickness: '0.2', material: 'brass' }),
  'That tine sounds outside C1 to C7. Check the free length and the thickness.');
assert.equal(failure({ ...base, note: '0', octave: '1', thickness: '3' }),
  'That note needs a tine longer than 250 mm at this thickness. Use a thicker tine or a higher note.');
assert.equal(failure({ ...base, note: '0', octave: '7', thickness: '0.2', material: 'brass' }),
  'That note needs a tine shorter than 8 mm at this thickness. Use a thinner tine or a lower note.');

// ---- The catalog record and its cases.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const matches = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(matches.length, 1, 'slug must exist exactly once');
const entry = matches[0];
assert.equal(entry.name, 'Kalimba Tine Length Calculator');
assert.equal(entry.category, 'Music');
assert.equal(entry.subcategory, 'Estimation & calculation');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.reviewedAt, null);
assert.equal(entry.listed, true);
assert.equal(entry.legacyCategory, null);
assert.equal(new Set(entry.tags).size, entry.tags.length, 'duplicate tags');
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'duplicate aliases');
assert.ok(entry.method.length > 700, 'method must document the model and its limits');
assert.equal(entry.sources.length, 3);
assert.ok(entry.sources.every((source) => /^https:\/\//.test(source.url)), 'https sources');
assert.ok(entry.sources.some((source) => /1\.8751/.test(source.title)),
  'the beam theory source names the root');
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'golden').length, 17);
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'validation').length, 19);

for (const testCase of entry.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const answer = solve(testCase.input);
  for (const [field, expected] of Object.entries(testCase.expected)) {
    if (field === 'rowCount') {
      assert.equal(answer.rows.length, expected, testCase.name + ' rows');
      continue;
    }
    if (typeof expected === 'number') {
      near(answer[field], expected, testCase.name + ' ' + field,
        (field === 'cents' || field === 'centsPerMm') ? 1e-3 : 1e-5);
    } else {
      assert.equal(answer[field], expected, testCase.name + ' ' + field);
    }
  }
}

// ---- Catalog totals and the Music count.
assert.equal(catalog.tools.length, 2984, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2722, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Music').length, 76, 'Music count');

// ---- The new name and aliases belong to no other tool.
const others = new Map();
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  for (const value of [tool.name, ...(tool.aliases || [])]) {
    others.set(value.toLowerCase(), tool.slug);
  }
}
for (const value of [entry.name, ...entry.aliases]) {
  assert.ok(!others.has(value.toLowerCase()), 'name or alias already used: ' + value);
}

// ---- The page contract.
assert.match(html, /<html lang="en">/, 'language');
assert.match(html, /name="viewport"/, 'viewport');
assert.match(html, /\/assets\/style\.css/, 'shared stylesheet');
assert.match(html, /<main>/, 'main landmark');
assert.match(html, /<h1>Kalimba Tine Length Calculator<\/h1>/, 'page heading');
assert.match(html, /id="err" role="alert" aria-live="polite"/, 'live error region');
assert.match(html, /id="out" hidden aria-live="polite"/, 'live result region');
assert.ok(!/https?:\/\//.test(html), 'no third-party reference on the page');
assert.ok(!/eval\(|new Function/.test(html), 'no eval');
assert.match(html, /@media \(max-width:560px\)/, 'the layout stacks on a phone');
assert.match(html, /min-height:44px/, 'touch targets');
for (const id of ['in-mode', 'in-note', 'in-octave', 'in-length', 'in-thickness',
  'in-material', 'in-a4', 'run']) {
  assert.match(html, new RegExp('id="' + id + '"'), 'missing control ' + id);
}
assert.match(html, /<label for="in-thickness">Tine thickness<\/label>/, 'labelled thickness');
assert.match(html, /<button type="submit" id="run">Calculate<\/button>/, 'submit button');

console.log('kalimba tine length calculator: ok');
