/* Regression checks for the percussion bar length core and its catalog cases. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'percussion-bar-length-calculator';
const html = fs.readFileSync(path.join(root, `frontend/tools/${slug}/index.html`), 'utf8');
const startMarker = '/* pbl-core:start */';
const endMarker = '/* pbl-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'bar core markers missing');
const core = html.slice(start, end + endMarker.length);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = PercussionBarCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
assert.equal(catalog.tools.length, 3081, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2819, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Music').length, 79, 'Music count');
const matches = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(matches.length, 1, 'catalog slug must exist exactly once');
const entry = matches[0];

const close = (actual, expected, tolerance, message) => assert.ok(Math.abs(actual - expected) <= tolerance,
  `${message}: ${actual} != ${expected}`);

// --- The constants come from the free-free characteristic equation, not from taste. ---
// cosh(bL) cos(bL) = 1 has its first two roots at 4.7300407 and 7.8532046 (1.50562 pi and 2.49975 pi).
const freeFree = (x) => Math.cosh(x) * Math.cos(x) - 1;
function bisect(fn, low, high) {
  let a = low;
  let b = high;
  for (let step = 0; step < 200; step += 1) {
    const mid = (a + b) / 2;
    if ((fn(a) < 0) === (fn(mid) < 0)) a = mid; else b = mid;
  }
  return (a + b) / 2;
}
const beta1 = bisect(freeFree, 4, 5);
const beta2 = bisect(freeFree, 7, 8.5);
close(C.BETA1, beta1, 1e-9, 'beta1 L is the first root of cosh cos - 1');
close(C.BETA1 / Math.PI, 1.50562, 1e-5, 'beta1 L is 1.50562 pi');
close(beta2 / Math.PI, 2.49975, 1e-5, 'beta2 L is 2.49975 pi');
const FACTOR = beta1 * beta1 / (2 * Math.PI);
close(FACTOR, 3.5608189, 1e-6, 'the leading factor is 3.5608');
close(C.SECOND_RATIO, Math.pow(beta2 / beta1, 2), 1e-9, 'the second mode sits at (beta2/beta1)^2');
close(C.SECOND_RATIO, 2.7565385, 1e-6, 'a plain bar second partial is 2.7565 times the fundamental');
close(12 * Math.log2(C.SECOND_RATIO), 17.5543, 1e-3, 'that partial is 17.55 semitones up');

// The node of the first mode shape: (cosh + cos) - sigma (sinh + sin) = 0 with sigma from the free end.
const sigma = (Math.cosh(beta1) - Math.cos(beta1)) / (Math.sinh(beta1) - Math.sin(beta1));
const shape = (fraction) => {
  const x = beta1 * fraction;
  return (Math.cosh(x) + Math.cos(x)) - sigma * (Math.sinh(x) + Math.sin(x));
};
const node = bisect(shape, 0.1, 0.4);
close(C.NODE_FRACTION, node, 1e-9, 'the support node sits where the mode shape crosses zero');
close(C.NODE_FRACTION, 0.22416, 1e-4, 'the node line is 0.2242 L from the end');
assert.ok(Math.abs(shape(C.NODE_FRACTION)) < 1e-6, 'the reported fraction must be a zero of the shape');

// --- Independent arithmetic: f = factor * t * sqrt(E/12 rho) / L^2. ---
const stiffness = (eGpa, rho) => Math.sqrt(eGpa * 1e9 / (12 * rho));
const lengthFor = (f, t, s) => Math.sqrt(FACTOR * (t / 1000) * s / f) * 1000;
const freqOf = (L, t, s) => FACTOR * (t / 1000) * s / Math.pow(L / 1000, 2);
const midiToHz = (midi, a4) => (a4 || 440) * Math.pow(2, (midi - 69) / 12);

const alu = stiffness(69, 2700);
close(alu, 1459.3254, 1e-3, 'aluminium stiffness term');
const a4 = C.describe({ mode: 'length', note: '9', octave: '4', length: '486', thickness: '20',
  material: 'aluminium', a4: '440' });
close(a4.frequency, 440, 1e-9, 'A4 is 440 Hz at concert pitch');
close(a4.lengthMm, 486.0038, 5e-4, 'A4 needs 486.00 mm of 20 mm aluminium');
close(a4.lengthMm, lengthFor(440, 20, alu), 1e-6, 'the closed form agrees');
close(a4.nodeOffsetMm, a4.lengthMm * node, 1e-6, 'the node line scales with the bar');
close(a4.secondPartialHz, 440 * C.SECOND_RATIO, 1e-9, 'the second partial is the fixed ratio');
close(a4.centsPerMm, 2400 * Math.log(486.0038 / 485.0038) / Math.LN2, 1e-3, 'a millimetre at A4');
assert.equal(a4.rows.length, 13, 'the table carries the current note and twelve above it');
assert.equal(a4.rows[0].current, true, 'the first row is the current note');
assert.equal(a4.rows[0].note, 'A4');

// C4 on 20 mm aluminium: 261.626 Hz needs 630.27 mm, and the twelve rows must fall in pitch order.
const c4 = C.describe({ mode: 'length', note: '0', octave: '4', length: '630', thickness: '20',
  material: 'aluminium', a4: '440' });
close(c4.lengthMm, 630.2689, 5e-4, 'C4 on 20 mm aluminium');
close(c4.lengthMm, lengthFor(midiToHz(60), 20, alu), 1e-6, 'the closed form agrees at C4');
for (let index = 1; index < c4.rows.length; index += 1) {
  assert.ok(c4.rows[index].frequency > c4.rows[index - 1].frequency, `row ${index} rises in pitch`);
  assert.ok(c4.rows[index].lengthMm < c4.rows[index - 1].lengthMm, `row ${index} shortens`);
}

// Wood is less stiff per unit density, so the same note needs a shorter bar: 564.72 mm of rosewood.
const rose = C.describe({ mode: 'length', note: '0', octave: '4', length: '565', thickness: '20',
  material: 'rosewood', a4: '440' });
close(rose.stiffnessMps, stiffness(14, 850), 1e-9, 'rosewood stiffness');
assert.ok(rose.lengthMm < c4.lengthMm, 'a less stiff bar must be shorter for the same note');
close(rose.lengthMm, 564.7182, 5e-4, 'C4 on 20 mm rosewood');

// Thickness scales the length as its square root: half the thickness needs 1/sqrt(2) the length.
const halfThick = C.describe({ mode: 'length', note: '0', octave: '4', length: '630', thickness: '10',
  material: 'aluminium', a4: '440' });
close(halfThick.lengthMm / c4.lengthMm, Math.SQRT1_2, 1e-9, 'length goes with the root of the thickness');

// A reference A4 of 442 Hz lifts C4 by the same ratio.
const high = C.describe({ mode: 'length', note: '0', octave: '4', length: '629', thickness: '20',
  material: 'aluminium', a4: '442' });
close(high.frequency, 442 * Math.pow(2, (60 - 69) / 12), 1e-9, 'the reference pitch moves the note');
close(high.lengthMm / c4.lengthMm, Math.sqrt(440 / 442), 1e-9, 'a higher reference shortens the bar');

// --- The pitch mode inverts the length mode. ---
const steel = stiffness(200, 7850);
const read = C.describe({ mode: 'pitch', note: '9', octave: '4', length: '600', thickness: '8',
  material: 'steel', a4: '440' });
close(read.frequency, freqOf(600, 8, steel), 1e-9, 'a 600 mm steel bar sounds at the closed-form pitch');
close(read.frequency, 115.2994, 5e-4, '600 mm of 8 mm steel');
assert.equal(read.nearestNote, 'A\u266f2', 'the nearest note to 115.3 Hz');
close(read.cents, 1200 * Math.log2(115.2994 / midiToHz(46)), 0.01, 'the offset from A#2');
close(read.nodeOffsetMm, 600 * node, 1e-6, 'the nodes of the measured bar');
close(read.secondPartialHz, read.frequency * C.SECOND_RATIO, 1e-9, 'its second partial');

const exact = C.describe({ mode: 'pitch', note: '9', octave: '4', length: String(c4.lengthMm.toFixed(4)),
  thickness: '20', material: 'aluminium', a4: '440' });
close(exact.frequency, c4.frequency, 1e-4, 'feeding the answer back returns the note');
assert.equal(exact.nearestNote, 'C4');
close(exact.cents, 0, 0.01, 'and no offset');

// --- Refusals carry the page's own words, and both bounds are reachable. ---
const refuses = (input, message) => assert.throws(() => C.describe(input),
  (error) => error.message === message, message);
const bar = (mode, thickness, material) => ({ mode, note: '0', octave: '1', length: '600',
  thickness, material, a4: '440' });
refuses(bar('length', '4', 'rosewood'), 'That note needs a bar longer than 700 mm at this thickness. Use a thicker bar or a higher note.');
refuses({ mode: 'length', note: '0', octave: '8', length: '58', thickness: '4', material: 'brass',
  a4: '440' }, 'That note needs a bar shorter than 60 mm at this thickness. Use a thinner bar or a lower note.');
refuses({ mode: 'pitch', note: '9', octave: '4', length: '60', thickness: '4', material: 'steel',
  a4: '440' }, 'That bar sounds outside C1 to C8. Check the length and the thickness.');
refuses({ mode: 'pitch', note: '9', octave: '4', length: '700', thickness: '4', material: 'brass',
  a4: '440' }, 'That bar sounds outside C1 to C8. Check the length and the thickness.');
refuses({ mode: 'length', note: '9', octave: '4', length: '486', thickness: '41', material: 'aluminium',
  a4: '440' }, 'The bar thickness must be between 4 and 40 mm.');
refuses({ mode: 'length', note: '9', octave: '4', length: '486', thickness: '', material: 'aluminium',
  a4: '440' }, 'Enter the bar thickness.');
refuses({ mode: 'pitch', note: '9', octave: '4', length: '50', thickness: '20', material: 'aluminium',
  a4: '440' }, 'The bar length must be between 60 and 700 mm.');
refuses({ mode: 'pitch', note: '9', octave: '4', length: '1,200', thickness: '20', material: 'aluminium',
  a4: '440' }, 'Write the bar length in millimetres, for example 630.');
refuses({ mode: 'length', note: '0', octave: '0', length: '486', thickness: '20', material: 'aluminium',
  a4: '440' }, 'The note must be between C1 and C8.');
refuses({ mode: 'length', note: '9', octave: '4', length: '486', thickness: '20', material: 'aluminium',
  a4: '400' }, 'The reference A4 pitch must be between 415 and 466 Hz.');
refuses({ mode: 'length', note: '9', octave: '4', length: '486', thickness: '20', material: 'titanium',
  a4: '440' }, 'Choose a bar material.');
refuses({ mode: 'weight', note: '9', octave: '4', length: '486', thickness: '20', material: 'aluminium',
  a4: '440' }, 'Choose whether to find a length or a note.');

// Every covered material, at a playable point, must round-trip through the two modes.
for (const material of C.MATERIALS) {
  const forward = C.describe({ mode: 'length', note: '7', octave: '3', length: '300', thickness: '18',
    material: material.id, a4: '440' });
  const back = C.describe({ mode: 'pitch', note: '7', octave: '3',
    length: String(forward.lengthMm.toFixed(4)), thickness: '18', material: material.id, a4: '440' });
  close(back.frequency, forward.frequency, 1e-4, `${material.id} round trip`);
  assert.equal(back.nearestNote, 'G3', `${material.id} reads back as G3`);
}

// --- 200 generated bars: the modes invert, and length falls as pitch or thickness rises. ---
let seed = 20261219;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
for (let index = 0; index < 200; index += 1) {
  const material = C.MATERIALS[Math.floor(random() * C.MATERIALS.length)];
  const thickness = Number((4 + random() * 36).toFixed(3));
  const midi = 24 + Math.floor(random() * 85);
  const s = Math.sqrt(material.eGpa * 1e9 / (12 * material.densityKgM3));
  const frequency = midiToHz(midi, 440);
  const lengthMm = lengthFor(frequency, thickness, s);
  const note = String(midi % 12);
  const octave = String(Math.floor(midi / 12) - 1);

  let result;
  try {
    result = C.describe({ mode: 'length', note, octave, length: '300', thickness: String(thickness),
      material: material.id, a4: '440' });
  } catch (error) {
    const allowed = ['That note needs a bar longer than 700 mm at this thickness. Use a thicker bar or a higher note.',
      'That note needs a bar shorter than 60 mm at this thickness. Use a thinner bar or a lower note.'];
    assert.ok(allowed.includes(error.message), `case ${index}: ${error.message}`);
    assert.ok(lengthMm < 60 || lengthMm > 700, `case ${index} refusal means the length is out of range`);
    continue;
  }
  assert.ok(lengthMm >= 60 && lengthMm <= 700, `case ${index} a playable case stays in range`);
  close(result.lengthMm, lengthMm, Math.max(1e-9, lengthMm * 1e-9), `case ${index} length`);
  close(result.nodeOffsetMm, lengthMm * node, Math.max(1e-9, lengthMm * 1e-9), `case ${index} nodes`);
  close(result.secondPartialHz, frequency * C.SECOND_RATIO, Math.max(1e-9, frequency * 1e-9),
    `case ${index} second partial`);

  const inverse = C.describe({ mode: 'pitch', note, octave,
    length: String(result.lengthMm.toFixed(4)), thickness: String(thickness),
    material: material.id, a4: '440' });
  close(inverse.frequency, frequency, Math.max(1e-6, frequency * 1e-6), `case ${index} pitch inverse`);
  assert.equal(inverse.nearestMidi, midi, `case ${index} nearest note`);

  const thickerThickness = Number(Math.min(40, thickness * 1.1).toFixed(3));
  assert.ok(thickerThickness > thickness, `case ${index} the thicker bar is thicker`);
  let thicker;
  try {
    thicker = C.describe({ mode: 'length', note, octave, length: '300',
      thickness: String(thickerThickness), material: material.id, a4: '440' });
  } catch (error) {
    assert.equal(error.message,
      'That note needs a bar longer than 700 mm at this thickness. Use a thicker bar or a higher note.',
      `case ${index} a thicker bar can only be refused for being too long`);
    continue;
  }
  assert.ok(thicker.lengthMm > result.lengthMm, `case ${index} a thicker bar is longer`);
}

// --- Catalog cases replay through the same core. ---
for (const testCase of entry.testCases) {
  if (testCase.expectedError) {
    assert.throws(() => C.describe(testCase.input), (error) => error.message === testCase.expectedError,
      `${testCase.name}: expected "${testCase.expectedError}"`);
    continue;
  }
  const output = C.describe(testCase.input);
  for (const [key, want] of Object.entries(testCase.expected)) {
    assert.ok(key in output, `${testCase.name}: ${key} missing from the result`);
    if (typeof want === 'number') close(output[key], want, Math.max(1e-3, Math.abs(want) * 1e-4), `${testCase.name} ${key}`);
    else assert.deepEqual(output[key], want, `${testCase.name} ${key}`);
  }
}

// --- Catalog and page contract. ---
assert.equal(entry.category, 'Music');
assert.equal(entry.subcategory, 'Estimation & calculation');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.listed, true);
assert.ok(entry.testCases.length >= 20, 'the catalog carries the worked cases and the refusals');
assert.ok(entry.sources.length >= 1 && entry.sources.every((source) => /^https:\/\//.test(source.url)));
for (const source of entry.sources) assert.ok(source.title && source.title.length > 20, 'a source needs a specific title');
assert.match(entry.method, /free-free/i);
assert.match(entry.method, /1\.50562 pi/);
assert.match(entry.method, /0\.2242 L/);
assert.match(entry.method, /2\.7565/);
assert.match(entry.method, /nothing is stored/i);
assert.match(entry.description, /bar/i);
for (const alias of entry.aliases) assert.ok(alias.length > 3, 'aliases must be words');
for (const tag of entry.tags) assert.match(tag, /^[a-z0-9 -]+$/, 'tags are slugs');

assert.match(html, /<html lang="en">/);
assert.match(html, /<meta name="description" content="[^"]{80,}">/);
assert.match(html, /<h1>Percussion Bar Length Calculator<\/h1>/);
assert.match(html, /<select id="in-mode">/);
assert.match(html, /<select id="in-material">/);
assert.match(html, /<input type="text" id="in-thickness"/);
assert.match(html, /<input type="text" id="in-length"/);
assert.match(html, /<label for="in-thickness">/);
assert.match(html, /<button type="submit" id="run">/);
assert.match(html, /role="alert" aria-live="polite"/);
assert.match(html, /id="out" hidden aria-live="polite" aria-atomic="true"/);
assert.match(html, /<script src="\/assets\/app.js"><\/script>/);
assert.equal(/https?:\/\//.test(html), false, 'the page must not reference the network');
assert.equal(/<img|<iframe|fetch\(|XMLHttpRequest|localStorage/.test(html), false, 'the page stays self-contained');
assert.equal(/class="back"/.test(html), false, 'the shell owns the back link');
