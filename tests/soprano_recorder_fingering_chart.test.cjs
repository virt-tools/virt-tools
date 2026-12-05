/* Soprano recorder fingering chart: the published Baroque fingering tables,
   the enharmonic and range handling, the catalog record and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'soprano-recorder-fingering-chart';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* soprano-recorder-fingering-core:start */';
const endMarker = '/* soprano-recorder-fingering-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|fetch\s*\(/.test(core), 'the core stays free of DOM and storage');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = SopranoRecorderFingeringCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const find = (note) => plain(C.find({ note }));
const states = (note) => find(note).holes.map((hole) => hole.state[0]);

function failure(input) {
  try { C.find(input); } catch (error) { return error.message; }
  return null;
}

// ---- The published table: the American Recorder Society, Yamaha and
// Musik-Ebert charts all give these Baroque fingerings for a C recorder. The
// table is written as thumb 0, then fingers 1-3 and 4-7, with c = closed,
// o = open and h = half covered, and is transcribed here independently of the
// page's own data string.
const published = {
  C5: 'cccc cccc',
  'C#5': 'cccc ccch',
  D5: 'cccc ccco',
  'D#5': 'cccc ccho',
  E5: 'cccc ccoo',
  F5: 'cccc cocc',
  'F#5': 'cccc occo',
  G5: 'cccc oooo',
  'G#5': 'ccco ccho',
  A5: 'ccco oooo',
  'A#5': 'ccoc cooo',
  B5: 'ccoo oooo',
  C6: 'coco oooo',
  'C#6': 'occo oooo',
  D6: 'ooco oooo',
  'D#6': 'oocc ccco',
  E6: 'hccc ccoo',
  F6: 'hccc coco',
  'F#6': 'hccc ocoo',
  G6: 'hccc oooo',
  'G#6': 'hcco cooo',
  A6: 'hcco oooo',
  'A#6': 'hcco occo',
  B6: 'hcco ccoo',
  C7: 'hcoo ccoo',
};
const rows = C.chart();
assert.equal(rows.length, 25, 'twenty-five notes from C5 to C7');
assert.deepEqual(Array.from(rows, (row) => row.note.name), Object.keys(published), 'every chromatic note in order');
for (const row of rows) {
  assert.equal(row.holes.length, 8, row.note.name + ' has a thumb and seven finger holes');
  assert.equal(states(row.note.name).join(''),
    published[row.note.name].replace(' ', ''), row.note.name + ' published fingering');
}

// ---- Landmarks called out by the charts: the low C covers everything, F is
// the fork with hole 5 open, the second octave starts with the thumb open and
// pinches from E6 up, and the top C leaves holes 2, 3, 6 and 7 open.
assert.equal(find('C5').code, '0 123 4567');
assert.equal(find('C5').summary, 'Thumb hole closed. Holes 1, 2, 3, 4, 5, 6 and 7 closed.');
assert.deepEqual(find('C5').holes.map((hole) => [hole.index, hole.state]),
  [[0, 'closed'], [1, 'closed'], [2, 'closed'], [3, 'closed'], [4, 'closed'], [5, 'closed'], [6, 'closed'], [7, 'closed']]);
assert.equal(find('F5').code, '0 123 467', 'F is a fork fingering');
assert.equal(find('F5').holes[5].state, 'open', 'hole 5 is open for F');
assert.equal(find('F5').holes[6].state, 'closed', 'hole 6 is closed for F');
assert.equal(find('C6').code, '0 2 -', 'high C keeps the thumb closed and opens hole 1');
assert.equal(find('C#6').code, '- 12 -', 'the thumb opens above high C');
assert.equal(find('C6').holes[0].state, 'closed');
assert.equal(find('C#6').holes[0].state, 'open');
assert.equal(find('E6').holes[0].state, 'half', 'the thumb is pinched from E6');
assert.equal(find('C7').holes[0].state, 'half');
assert.equal(find('C7').holes[2].state, 'open');
assert.equal(find('C7').holes[6].state, 'open');

// ---- Written versus sounding pitch: a C recorder sounds an octave above the
// written note, so sounding C5 is written C4 and the top C7 is written C6.
for (const row of rows) {
  const writtenOctave = Number(row.note.name.slice(-1)) - 1;
  assert.equal(row.note.written, row.note.name.slice(0, -1) + writtenOctave, row.note.name + ' written pitch');
  assert.equal(row.note.midi, (Number(row.note.name.slice(-1)) + 1) * 12 + row.note.midi % 12,
    row.note.name + ' midi matches its octave');
}
assert.equal(find('C5').note.midi, 72, 'sounding C5 is MIDI 72');
assert.equal(find('C7').note.midi, 96, 'sounding C7 is MIDI 96');

// ---- Enharmonic spellings resolve to the same fingering.
const pairs = [['Db5', 'C#5'], ['Eb5', 'D#5'], ['Gb5', 'F#5'], ['Ab5', 'G#5'], ['Bb5', 'A#5'],
  ['Db6', 'C#6'], ['Eb6', 'D#6'], ['Gb6', 'F#6'], ['Ab6', 'G#6'], ['Bb6', 'A#6']];
for (const [flat, sharp] of pairs) {
  assert.equal(find(flat).note.name, sharp, flat + ' resolves to ' + sharp);
  assert.equal(find(flat).code, find(sharp).code, flat + ' keeps the fingering of ' + sharp);
}
assert.equal(find('B#6').note.name, 'C7', 'a sharp carries past B');
assert.equal(failure({ note: 'Cb5' }), 'That note is not in the chart. The soprano chart covers C5 to C7.',
  'a flat below the lowest C is outside the chart');

// ---- Refusals: the page's own messages.
const refusals = [
  ['', 'Choose a note from C5 to C7.'],
  ['   ', 'Choose a note from C5 to C7.'],
  [null, 'Choose a note from C5 to C7.'],
  ['H5', 'Enter a note as a letter, an optional sharp or flat sign, and the octave 5, 6 or 7, for example F5 or Bb5.'],
  ['C', 'Enter a note as a letter, an optional sharp or flat sign, and the octave 5, 6 or 7, for example F5 or Bb5.'],
  ['F10', 'Enter a note as a letter, an optional sharp or flat sign, and the octave 5, 6 or 7, for example F5 or Bb5.'],
  ['C4', 'Enter a note as a letter, an optional sharp or flat sign, and the octave 5, 6 or 7, for example F5 or Bb5.'],
  ['C8', 'Enter a note as a letter, an optional sharp or flat sign, and the octave 5, 6 or 7, for example F5 or Bb5.'],
  ['F##5', 'Enter a note as a letter, an optional sharp or flat sign, and the octave 5, 6 or 7, for example F5 or Bb5.'],
  ['F 5', 'Enter a note as a letter, an optional sharp or flat sign, and the octave 5, 6 or 7, for example F5 or Bb5.'],
  ['C#7', 'That note is not in the chart. The soprano chart covers C5 to C7.'],
  ['D7', 'That note is not in the chart. The soprano chart covers C5 to C7.'],
];
for (const [input, message] of refusals) {
  assert.equal(failure({ note: input }), message, JSON.stringify(input));
}
assert.equal(failure({}), 'Choose a note from C5 to C7.', 'a missing note is refused');
assert.equal(failure({ note: 'B\u266d5' }), null, 'a typographic flat is accepted');
assert.equal(find('B\u266d5').note.name, 'A#5', 'the typographic flat reads as A sharp');

// ---- Catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record present');
assert.equal(record.category, 'Music');
assert.equal(record.subcategory, 'Reference');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'one record for the slug');
assert.equal(catalog.tools.length, 2737, 'catalog size');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2476, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Music').length, 66, 'Music count');
assert.ok(record.method.includes('Baroque'), 'method names the fingering system');
assert.ok(record.method.includes('C5'), 'method names the range');
assert.ok(record.method.includes('double holes'), 'method explains the half-covered double holes');
assert.ok(record.method.includes('does not') || record.method.includes('Only the Baroque system is modelled'),
  'method states the system it leaves out');
assert.equal(record.sources.length, 3, 'three documented sources');
assert.deepEqual(record.sources.map((source) => source.url), [
  'https://www.yamaha.com/en/musical_instrument_guide/recorder/play/play002.html',
  'https://www.musik-ebert.de/en/blogs/klang-kontext/blockfloete-grifftabelle-sopran-alt',
  'https://americanrecorder.org/docs/Fingering_Chart_for_Soprano_Recorder.pdf',
]);
for (const tag of ['recorder', 'fingering', 'woodwind', 'baroque']) {
  assert.ok(record.tags.includes(tag), 'tag present: ' + tag);
}

function subset(actualValue, expectedValue, label) {
  if (Array.isArray(expectedValue)) {
    assert.ok(Array.isArray(actualValue), label + ' should be an array');
    assert.equal(actualValue.length, expectedValue.length, label + ' length');
    expectedValue.forEach((item, index) => subset(actualValue[index], item, label + '[' + index + ']'));
    return;
  }
  if (expectedValue !== null && typeof expectedValue === 'object') {
    assert.ok(actualValue !== null && typeof actualValue === 'object', label + ' should be an object');
    for (const [key, value] of Object.entries(expectedValue)) {
      assert.ok(Object.prototype.hasOwnProperty.call(actualValue, key), label + ' missing ' + key);
      subset(actualValue[key], value, label + '.' + key);
    }
    return;
  }
  if (typeof expectedValue === 'number' && typeof actualValue === 'number') {
    assert.ok(Math.abs(actualValue - expectedValue) < 1e-9, label + ': ' + actualValue + ' vs ' + expectedValue);
    return;
  }
  assert.equal(actualValue, expectedValue, label);
}
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(record.testCases.length, 20, 'catalog case count');
assert.equal(kinds('golden'), 12, 'twelve golden cases');
assert.equal(kinds('boundary'), 2, 'two boundary cases');
assert.equal(kinds('validation'), 6, 'six validation cases');
for (const testCase of record.testCases) {
  if (testCase.expectedError) {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  subset(plain(C.find(testCase.input)), testCase.expected, testCase.name);
}

// The slug, name and aliases must not collide with another record.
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

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [
  ...[...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]),
];
assert.ok(requestedIds.length >= 10, 'the page looks up its controls');
for (const id of new Set(requestedIds)) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label\b[^>]*\bfor="note"/.test(html), 'visible label for the note');
assert.ok(/<select id="note">/.test(html), 'the note is a select');
assert.ok(/<option value="C5" selected>/.test(html), 'the select starts on C5');
assert.ok(/<option value="C7">/.test(html), 'the top note is offered');
assert.equal((html.match(/<option value="/g) || []).length, 25, 'every note in the range is offered');
assert.ok(/novalidate/.test(html), 'the page owns its validation');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/role="status"/.test(html), 'the confirmation is announced');
assert.ok(/<div class="diagram" id="diagram" role="img">/.test(html), 'the diagram is an image with a label');
assert.ok(/<table class="chart">/.test(html), 'the full chart is a table');
assert.ok(/<details id="chart-details"/.test(html), 'the reference chart is collapsible');
assert.ok(/<div class="chart-wrap"[^>]*tabindex="0"/.test(html), 'the chart scroll box is focusable');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/button:focus\{/.test(html), 'keyboard focus is visible');
assert.ok(/max-width:560px/.test(html), 'the select is capped');
assert.ok(/no storage, uploads or network access/.test(html), 'the page states the local-only scope');
assert.ok(/German recorder/.test(html), 'the page says which system it does not cover');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('soprano recorder fingering chart: ' + record.testCases.length + ' catalog cases, '
  + rows.length + ' published notes, ' + refusals.length + ' refusals and the page contract pass');

