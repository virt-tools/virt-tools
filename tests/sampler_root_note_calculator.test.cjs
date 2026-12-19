/* Regression checks for the sampler root note calculator: the shipped catalog cases,
   an independent exponential formulation of the 12-TET rate over every semitone pair in
   the MIDI range, the identities the rate must satisfy, the octave table, the refusals,
   the formatters and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'sampler-root-note-calculator';
const pagePath = path.join(root, 'frontend/tools', slug, 'index.html');
const html = fs.readFileSync(pagePath, 'utf8');
const startMark = '/* sampler-root-core:start */';
const endMark = '/* sampler-root-core:end */';
const start = html.indexOf(startMark);
const end = html.indexOf(endMark);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMark.length);
assert.ok(!/document\.|window\.|localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = SamplerRootCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.category, 'Music');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.sources.length, 2, 'the rate and the resampling model are both cited');
for (const source of record.sources) {
  assert.ok(/^https:\/\//.test(source.url), 'source url is absolute https: ' + source.url);
  assert.ok(source.title.length > 40, 'source title says what the page supports');
}
assert.ok(record.method.length > 400 && record.method.length < 2200, 'method is a full explanation');
assert.ok(record.guidance.length > 80 && record.guidance.length < 500, 'guidance fits the banner');
assert.ok(record.testCases.filter((one) => one.kind === 'golden').length >= 5);
assert.ok(record.testCases.filter((one) => one.kind === 'boundary').length >= 3);
assert.ok(record.testCases.filter((one) => one.kind === 'validation').length >= 8);
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'one record for the slug');
assert.equal(catalog.tools.filter((tool) => tool.name === record.name).length, 1, 'one record for the name');

// No other record claims the name, an alias or this tool's new tags.
for (const other of catalog.tools) {
  if (other.slug === slug) continue;
  assert.notEqual(other.name.toLowerCase(), record.name.toLowerCase(), 'name is unique: ' + other.slug);
  const aliases = (other.aliases || []).map((value) => value.toLowerCase());
  for (const alias of record.aliases) {
    assert.ok(!aliases.includes(alias.toLowerCase()), 'alias is unique: ' + alias + ' in ' + other.slug);
  }
  for (const tag of ['sampler', 'playback-rate', 'root-note', 'one-shot', 'resampling']) {
    assert.ok(!(other.tags || []).includes(tag), tag + ' tag is unique: ' + other.slug);
  }
}

// ---- The shipped catalog cases, replayed against the core.
let replayed = 0;
for (const testCase of record.testCases) {
  const input = testCase.input;
  if (testCase.kind === 'validation') {
    assert.throws(() => C.compute(input), (error) => {
      assert.equal(error.message, testCase.expectedError, testCase.name);
      return true;
    }, 'case should be refused: ' + testCase.name);
  } else {
    const result = C.compute(input);
    for (const [key, value] of Object.entries(testCase.expected)) {
      const actual = key === 'rootFrequency' ? result.root.frequency
        : key === 'targetFrequency' ? result.target.frequency
          : result[key];
      assert.equal(actual, value, testCase.name + ': ' + key);
    }
    assert.equal(result.cents, result.semitones * 100, testCase.name + ': cents follow semitones');
    replayed += 1;
  }
}
assert.equal(replayed, record.testCases.filter((one) => one.kind !== 'validation').length);

// ---- An independent formulation: rate from exp/log rather than a power, over every
// semitone pair that the note range allows.
const TOLERANCE = 5e-5;
const expRate = (semitones) => Math.exp((Math.LN2 * semitones) / 12);
let swept = 0;
for (let lowMidi = 0; lowMidi <= 127; lowMidi += 7) {
  for (let semitones = -12; semitones <= 12; semitones += 1) {
    const highMidi = lowMidi + semitones;
    if (highMidi < 0 || highMidi > 127) continue;
    const noteName = (midi) => ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'][midi % 12] +
      (Math.floor(midi / 12) - 1);
    const result = C.compute({ root: noteName(lowMidi), target: noteName(highMidi), length: '1', rate: '48000' });
    const expected = expRate(semitones);
    assert.ok(Math.abs(result.rate - expected) < TOLERANCE,
      'rate for ' + semitones + ' semitones: ' + result.rate + ' vs ' + expected);
    assert.ok(Math.abs(result.exactRate - expected) < 1e-12, 'unrounded rate matches exp form');
    assert.ok(Math.abs(result.newLength - 1 / expected) < 2e-4, 'the length divides by the rate');
    assert.ok(Math.abs(result.reverseRate * result.rate - 1) < 5e-4, 'the reverse rate inverts the rate');
    swept += 1;
  }
}

// ---- Published equal-tempered ratios, from the twelfth root of two.
const SEMITONE_RATIOS = [1, 1.059463, 1.122462, 1.189207, 1.259921, 1.334840, 1.414214,
  1.498307, 1.587401, 1.681793, 1.781797, 1.887749, 2];
for (let i = 0; i <= 12; i += 1) {
  const result = C.compute({ root: 'C4', target: C.nameOf(60 + i), length: '1', rate: '48000' });
  assert.equal(result.rate, Number(SEMITONE_RATIOS[i].toFixed(4)), 'semitone ' + i + ' ratio');
  assert.equal(result.semitones, i, 'semitone count ' + i);
}
assert.equal(C.round(Math.pow(2, 7 / 12), 4), 1.4983, 'the fifth is 2^(7/12)');
assert.equal(C.round(Math.pow(2, 1 / 12), 4), 1.0595, 'the twelfth root of two');

// ---- A4 is the 440 Hz reference and C4 is MIDI 60.
assert.equal(C.parseNote('A4', 'root').midi, 69);
assert.equal(C.parseNote('A4', 'root').frequency.toFixed(2), '440.00');
assert.equal(C.parseNote('C4', 'root').midi, 60);
assert.equal(C.parseNote('C4', 'root').frequency.toFixed(2), '261.63');
assert.equal(C.parseNote('C-1', 'root').midi, 0);
assert.equal(C.parseNote('G9', 'root').midi, 127);
assert.equal(C.parseNote('C', 'root').midi, 60, 'an octave left off reads as 4');
assert.equal(C.parseNote('b\u266d3', 'root').label, 'Bb3', 'the musical flat sign is normalised');
assert.equal(C.parseNote('c#3', 'root').label, 'C#3', 'lower case letters are accepted');
assert.equal(C.nameOf(60), 'C4');
assert.equal(C.nameOf(127), 'G9');
assert.equal(C.nameOf(0), 'C-1');

// ---- The octave table carries the target and the exact ratios between its rows.
const table = C.compute({ root: 'C3', target: 'G3', length: '2', rate: '48000' });
assert.equal(table.rows.length, 13, 'the table spans one octave');
assert.equal(table.rows.filter((row) => row.current).length, 1, 'exactly one current row');
assert.equal(table.rows.find((row) => row.current).label, 'G3');
assert.equal(table.rows[0].semitones, 0);
assert.equal(table.rows[12].semitones, 12);
for (let i = 1; i < table.rows.length; i += 1) {
  assert.ok(table.rows[i].rate > table.rows[i - 1].rate, 'rates rise with the semitone');
  assert.ok(table.rows[i].length < table.rows[i - 1].length, 'lengths fall as the pitch rises');
}
const downward = C.compute({ root: 'A4', target: 'C4', length: '2', rate: '48000' });
assert.equal(downward.rows.find((row) => row.current).label, 'C4', 'a downward shift keeps its target row');
assert.equal(downward.rows[0].semitones, -12, 'the table starts at the octave the target lands in');
const high = C.compute({ root: 'C3', target: 'C6', length: '1', rate: '48000' });
assert.ok(high.rows.some((row) => row.current), 'a three-octave shift still marks its row');

// ---- The same note, and the octave that doubles or halves the rate.
const same = C.compute({ root: 'C4', target: 'C4', length: '2', rate: '48000' });
assert.equal(same.rate, 1);
assert.equal(same.semitones, 0);
assert.equal(same.newLength, same.length);
assert.equal(same.warning, null);
const octaveUp = C.compute({ root: 'C4', target: 'C5', length: '2', rate: '48000' });
assert.equal(octaveUp.rate, 2);
assert.equal(octaveUp.newLength, 1);

// ---- Frequencies follow the rate exactly: the target is the root times the playback rate.
for (const pair of [['C3', 'G3'], ['A4', 'A3'], ['Bb2', 'Eb3'], ['F#3', 'C4']]) {
  const result = C.compute({ root: pair[0], target: pair[1], length: '1', rate: '48000' });
  const ratio = result.target.frequency / result.root.frequency;
  assert.ok(Math.abs(ratio - result.exactRate) < 2e-3, pair.join(' to ') + ': the frequency ratio is the rate');
}

// ---- The sample rate changes the sample count, not the rate.
const at44 = C.compute({ root: 'C3', target: 'G3', length: '1', rate: '44100' });
const at96 = C.compute({ root: 'C3', target: 'G3', length: '1', rate: '96000' });
assert.equal(at44.rate, at96.rate);
assert.equal(at44.samples, 44100);
assert.equal(at96.samples, 96000);
assert.equal(at44.newSamples, 29433);

// ---- Warnings.
assert.ok(/octave or more/.test(C.compute({ root: 'C3', target: 'C4', length: '1', rate: '48000' }).warning));
assert.ok(/octave or more/.test(C.compute({ root: 'C3', target: 'E5', length: '1', rate: '48000' }).warning));
assert.equal(C.compute({ root: 'C3', target: 'A3', length: '1', rate: '48000' }).warning, null);
assert.ok(/sample/.test(C.compute({ root: 'C3', target: 'D#3', length: '0.001', rate: '1000' }).warning));

// ---- Refusals name the field they came from.
const refusals = [
  [{ root: 'C3', target: 'G3', length: '601', rate: '48000' }, 'length'],
  [{ root: 'C3', target: 'G3', length: '2', rate: '1000x' }, 'rate'],
  [{ root: 'C3', target: 'G3', length: '', rate: '48000' }, 'length'],
  [{ root: 'C3', target: 'G', length: '2', rate: '48000' }, null],
  [{ root: 'C3', target: 'G3', length: '2', rate: '768001' }, 'rate']
];
for (const [input, field] of refusals) {
  try {
    C.compute(input);
    assert.fail('the refusal did not throw: ' + JSON.stringify(input));
  } catch (error) {
    if (field) assert.equal(error.field, field, 'the refusal names ' + field);
    assert.ok(error.message.length > 12, 'the refusal explains itself');
  }
}
try {
  C.compute({ root: 'C3', target: 'G3', length: '2', rate: '48000' });
} catch (error) {
  assert.fail('the valid case should not throw');
}

// ---- Formatting helpers.
assert.equal(C.rateText(1.498307), '1.4983');
assert.equal(C.rateText(2), '2.0000');
assert.equal(C.semitoneText(7), '+7');
assert.equal(C.semitoneText(0), '0');
assert.equal(C.semitoneText(-12), '-12');
assert.equal(C.centsText(700), '+700 cents');
assert.equal(C.centsText(-1200), '-1200 cents');
assert.equal(C.centsText(0), '0 cents');
assert.equal(C.speedText(49.8307), '+49.83%');
assert.equal(C.speedText(-50), '-50.00%');
assert.equal(C.speedText(0), 'no change');
assert.equal(C.frequencyText(196), '196.00 Hz');
assert.equal(C.lengthText(1.3348), '1.335 s');
assert.equal(C.lengthText(0.0313), '31.3 ms');
assert.equal(C.lengthText(3), '3.000 s');
assert.equal(C.countText(64072), '64,072');
assert.equal(C.countText(1500), '1,500');
assert.equal(C.countText(999), '999');

// ---- Page contract.
assert.ok(/<main>/.test(html), 'the page keeps the shared main element');
assert.ok(html.includes('[hidden]{display:none!important}'), 'hidden sections stay hidden under the shared table rules');
const inline = html.match(/<script(?![^>]*\bsrc=)[^>]*>/g) || [];
assert.equal(inline.length, 1, 'exactly one inline script');
const markup = html.replace(/<script[\s\S]*?<\/script>/g, '');
assert.ok(!/<\w+[^>]*\son[a-z]+\s*=/i.test(markup), 'no inline event handlers');
assert.ok(!/\b(?:fetch|XMLHttpRequest|localStorage|sessionStorage)\b/.test(markup), 'no network or storage calls');
assert.ok(!/https?:\/\//.test(markup), 'the page loads nothing off-site');
for (const id of ['root', 'target', 'length', 'rate', 'sampler-form', 'out', 'facts', 'err', 'warn', 'sweep-body', 'sweep-title', 'sweep-table']) {
  assert.ok(html.includes('id="' + id + '"'), 'control ' + id + ' is present');
}
for (const id of ['root', 'target', 'length', 'rate']) {
  assert.ok(new RegExp('<label[^>]*\\bfor="' + id + '"').test(html), 'label for ' + id);
}
const ids = (html.match(/\bid="[^"]+"/g) || []).map((value) => value.slice(4, -1));
assert.equal(new Set(ids).size, ids.length, 'every id is unique');
assert.ok(html.includes('aria-live="polite"'), 'the result region announces changes');
assert.ok(/twefth root of two|twelfth root of two/i.test(markup), 'the page states the semitone ratio it uses');
assert.ok(/time-stretcher|time stretching|stretch/i.test(markup), 'the page separates repitching from stretching');

// The shipped defaults match the core's own table and the markup's prefill.
const defaults = C.DEFAULTS;
for (const key of ['root', 'target', 'length', 'rate']) {
  assert.ok(new RegExp('id="' + key + '"[^>]*value="' + defaults[key] + '"').test(html),
    'the markup prefills ' + key + ' with the core default');
}

// The generated set carries the page and the record.
assert.ok(fs.existsSync(path.join(root, 'frontend/assets/tool-meta', slug + '.json')), 'generated meta exists');
assert.equal(catalog.tools.length, 3077, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2815, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Music').length, 79, 'Music count');

console.log('sampler-root-note-calculator: ' + record.testCases.length + ' catalog cases, ' + swept +
  ' independent-formulation cases, ratio table, octave table, warnings, refusals and page checks passed');
