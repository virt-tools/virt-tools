/* Tin whistle fingering chart: the published six-hole fingering tables, the
   key transposition, the catalog record and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'tin-whistle-fingering-chart';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* tin-whistle-fingering-core:start */';
const endMarker = '/* tin-whistle-fingering-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|fetch\s*\(/.test(core), 'the core stays free of DOM and storage');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = TinWhistleFingeringCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const find = (key, note) => plain(C.find({ key, note }));
const states = (key, note) => find(key, note).holes.map((hole) => hole.state[0]).join('');

function failure(input) {
  try { C.find(input); } catch (error) { return error.message; }
  return null;
}

// ---- The published table: Grey Larsen's chart for the tin whistle in D (low
// and high registers), Piper's Songbook's written-to-concert table and the
// Woodwind Fingering Guide's D whistle codes agree on these shapes. Hole 1 is
// nearest the mouthpiece, top hand 1-3 then bottom hand 4-6, with c = closed,
// o = open and h = half covered. Transcribed here independently of the page.
const published = {
  D4: 'cccccc',
  'D#4': 'ccccch',
  E4: 'ccccco',
  F4: 'ccccho',
  'F#4': 'ccccoo',
  G4: 'cccooo',
  'G#4': 'cchooo',
  A4: 'ccoooo',
  'A#4': 'choooo',
  B4: 'cooooo',
  C5: 'occooo',
  'C#5': 'oooooo',
  D5: 'occccc',
  'D#5': 'ccccch',
  E5: 'ccccco',
  F5: 'ccccho',
  'F#5': 'ccccoo',
  G5: 'cccooo',
  'G#5': 'cchooo',
  A5: 'ccoooo',
  'A#5': 'choooo',
  B5: 'cooooo',
  C6: 'hooooo',
  'C#6': 'oooooo',
  D6: 'occccc',
};
const rows = plain(C.chart('D'));
assert.equal(rows.length, 25, 'twenty-five written notes from D4 to D6');
assert.deepEqual(Array.from(rows, (row) => row.note.written), Object.keys(published), 'every chromatic note in order');
for (const row of rows) {
  assert.equal(row.pattern, published[row.note.written], row.note.written + ' published shape');
  assert.equal(states('D', row.note.written), published[row.note.written], row.note.written + ' hole states');
  assert.equal(row.holes.length, 6, row.note.written + ' has six finger holes');
  assert.deepEqual(row.holes.map((hole) => hole.index), [1, 2, 3, 4, 5, 6], 'holes numbered from the mouthpiece');
  assert.deepEqual(row.holes.map((hole) => hole.hand), ['top', 'top', 'top', 'bottom', 'bottom', 'bottom'], 'hand split');
  assert.equal(row.closed.length + row.half.length + row.open.length, 6, 'every hole has exactly one state');
}

// ---- Landmarks and the Woodwind Fingering Guide's own code spelling:
// closed hole numbers, a bar between the hands, a dash for an open hole and a
// tilde for a half-covered one.
assert.equal(find('D', 'D4').code, '123|456');
assert.equal(find('D', 'E4').code, '123|45-');
assert.equal(find('D', 'F#4').code, '123|4--');
assert.equal(find('D', 'G4').code, '123|---');
assert.equal(find('D', 'C#5').code, '---|---');
assert.equal(find('D', 'C5').code, '-23|---', 'cross-fingered C natural');
assert.equal(find('D', 'D5').code, '-23|456', 'vented second-octave D');
assert.equal(find('D', 'C6').code, '1~--|---', 'second-octave C natural half-covers hole 1');
assert.equal(find('D', 'D6').code, '-23|456', 'top D is vented too');
assert.equal(find('D', 'D#4').code, '123|456~');
assert.equal(find('D', 'F4').code, '123|45~-');
assert.equal(find('D', 'G#4').code, '123~|---');
assert.equal(find('D', 'A#4').code, '12~-|---');

// ---- Sentences and breath.
assert.deepEqual(find('D', 'D4').holes.map((hole) => hole.state), ['closed', 'closed', 'closed', 'closed', 'closed', 'closed']);
assert.equal(find('D', 'D4').summary, 'All six holes closed.');
assert.equal(find('D', 'E4').summary, 'Holes 1, 2, 3, 4 and 5 closed. Hole 6 open.');
assert.equal(find('D', 'A#4').summary, 'Hole 1 closed. Hole 2 half covered. Holes 3, 4, 5 and 6 open.');
assert.equal(find('D', 'C#5').summary, 'No holes closed. Holes 1, 2, 3, 4, 5 and 6 open.');
assert.equal(find('D', 'C6').summary, 'No holes closed. Hole 1 half covered. Holes 2, 3, 4, 5 and 6 open.');
assert.equal(find('D', 'D4').breath.level, 'gentle');
assert.equal(find('D', 'C#5').breath.level, 'gentle');
assert.equal(find('D', 'D5').breath.level, 'firmer');
assert.equal(find('D', 'C#6').breath.level, 'firmer');
assert.equal(find('D', 'D6').breath.level, 'stronger');
assert.equal(find('D', 'D4').note.register, 'Low octave');
assert.equal(find('D', 'D5').note.register, 'Second octave');
assert.equal(find('D', 'D6').note.register, 'Top note');

// ---- Alternate fingerings: the half-hole C natural in the low octave and the
// unvented second-octave tonic, and nothing anywhere else.
assert.deepEqual(find('D', 'C5').alternates, [{ pattern: 'hooooo', code: '1~--|---', label: 'half-cover hole 1 instead' }]);
assert.deepEqual(find('D', 'D5').alternates, [{ pattern: 'cccccc', code: '123|456', label: 'unvented, keep all six holes closed' }]);
for (const row of rows) {
  const name = row.note.written;
  if (name === 'C5' || name === 'D5') continue;
  assert.deepEqual(row.alternates, [], name + ' has no alternate');
}

// ---- A high whistle sounds an octave above written pitch: written D4 to D6
// is sounding D5 to D7 on a high D, as Wikipedia puts the two-octave range.
assert.equal(find('D', 'D4').note.sounding, 'D5');
assert.equal(find('D', 'D4').note.midi, 62);
assert.equal(find('D', 'D4').note.soundingMidi, 74);
assert.equal(find('D', 'D6').note.sounding, 'D7');
assert.equal(find('D', 'D6').note.soundingMidi, 98);
assert.equal(find('D', 'D4').key.range, 'D4 to D6');
assert.equal(find('D', 'D4').key.sounds, 'sounds an octave above written');

// ---- Key transposition: same shapes, the note names and the pitch move.
const KEYS = [
  ['D', 'High D (soprano)', 0, 12, ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']],
  ['C', 'High C', -2, 12, ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B']],
  ['Bb', 'High B flat', -4, 12, ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B']],
  ['Eb', 'High E flat', 1, 12, ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B']],
  ['F', 'High F', 3, 12, ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B']],
  ['G', 'High G', 5, 12, ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']],
  ['lowD', 'Low D', 0, 0, ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']],
];
const spell = (midi, names) => names[((midi % 12) + 12) % 12] + String(Math.floor(midi / 12) - 1);
for (const [id, label, semis, shift, names] of KEYS) {
  const chart = plain(C.chart(id));
  assert.equal(chart.length, 25, id + ' chart length');
  for (let i = 0; i < 25; i += 1) {
    const row = chart[i];
    const midi = 62 + semis + i;
    assert.equal(row.key.id, id);
    assert.equal(row.key.label, label);
    assert.equal(row.note.written, spell(midi, names), id + ' row ' + i + ' written name');
    assert.equal(row.note.sounding, spell(midi + shift, names), id + ' row ' + i + ' sounding name');
    assert.equal(row.note.midi, midi, id + ' row ' + i + ' midi');
    assert.equal(row.note.soundingMidi, midi + shift, id + ' row ' + i + ' sounding midi');
    assert.equal(row.holes.map((hole) => hole.state[0]).join(''), published[Object.keys(published)[i]],
      id + ' row ' + i + ' keeps the high D shape');
    assert.equal(row.note.register, i < 12 ? 'Low octave' : (i < 24 ? 'Second octave' : 'Top note'));
  }
  assert.equal(chart[0].key.range, spell(62 + semis, names) + ' to ' + spell(86 + semis, names));
  assert.equal(chart[24].note.written, spell(86 + semis, names), id + ' top note');
}
assert.equal(find('C', 'C4').note.sounding, 'C5', 'a high C sounds an octave above written');
assert.equal(find('Bb', 'Bb3').note.sounding, 'Bb4');
assert.equal(find('Bb', 'Bb3').note.midi, 58);
assert.equal(find('Eb', 'Eb4').note.sounding, 'Eb5');
assert.equal(find('F', 'F4').note.sounding, 'F5');
assert.equal(find('G', 'G4').note.sounding, 'G5');
assert.equal(find('G', 'G6').note.sounding, 'G7');
assert.equal(find('lowD', 'D4').note.sounding, 'D4', 'a low D sounds at written pitch');
assert.equal(find('lowD', 'D4').note.midi, 62);
assert.equal(find('lowD', 'D4').note.soundingMidi, 62);
assert.equal(find('lowD', 'D4').key.sounds, 'sounds at the written pitch');
assert.equal(find('C', 'Bb4').pattern, 'occooo', 'the flattened seventh of C is cross-fingered');
assert.equal(find('C', 'Bb4').code, '-23|---');
assert.equal(find('C', 'Bb5').pattern, 'hooooo', 'its second octave half-covers hole 1');
assert.equal(find('G', 'F5').pattern, 'occooo', 'the flattened seventh of G is F natural');
assert.equal(find('G', 'F5').note.sounding, 'F6');
assert.equal(find('Eb', 'Db5').pattern, 'occooo', 'the flattened seventh of E flat is D flat');
assert.equal(find('F', 'Eb5').pattern, 'occooo', 'the flattened seventh of F is E flat');
assert.equal(find('Bb', 'Ab4').pattern, 'occooo', 'the flattened seventh of B flat is A flat');

// ---- Enharmonic spellings resolve by pitch to the same row.
assert.equal(find('D', 'Bb4').note.written, 'A#4');
assert.equal(find('D', 'Bb4').note.alt, 'Bb4');
assert.equal(find('D', 'A#4').code, find('D', 'Bb4').code);
assert.equal(find('D', 'Eb5').note.written, 'D#5');
assert.equal(find('D', 'Gb4').note.written, 'F#4');
assert.equal(find('D', 'B#4').note.written, 'C5', 'a sharp carries past B');
assert.equal(find('D', 'Cb5').note.written, 'B4', 'a flat carries below C');
assert.equal(find('C', 'B#3').note.written, 'C4', 'a sharp resolves onto the low tonic');
assert.equal(find('d', 'd4').note.written, 'D4', 'key and note names are case-insensitive');
assert.equal(find('D', 'B\u266d4').note.written, 'A#4', 'a typographic flat is accepted');
assert.equal(find('D', 'F\u266f4').note.written, 'F#4', 'a typographic sharp is accepted');

// ---- Refusals: the page's own messages.
const refusals = [
  [{ key: 'D', note: '' }, 'Choose a note from the chart.'],
  [{ key: 'D', note: '   ' }, 'Choose a note from the chart.'],
  [{ key: 'D', note: null }, 'Choose a note from the chart.'],
  [{ key: 'D' }, 'Choose a note from the chart.'],
  [{ note: 'D4' }, 'Choose a whistle key from the list.'],
  [{ key: '', note: 'D4' }, 'Choose a whistle key from the list.'],
  [{ key: 'A', note: 'D4' }, 'Choose a whistle key from the list.'],
  [{ key: 'low d', note: 'D4' }, 'Choose a whistle key from the list.'],
  [{ key: 'highD', note: 'D4' }, 'Choose a whistle key from the list.'],
  [{ key: 'D', note: 'H4' }, 'Enter a note as a letter, an optional sharp or flat sign, and the octave, for example F#4 or Bb4.'],
  [{ key: 'D', note: 'D' }, 'Enter a note as a letter, an optional sharp or flat sign, and the octave, for example F#4 or Bb4.'],
  [{ key: 'D', note: 'D44' }, 'Enter a note as a letter, an optional sharp or flat sign, and the octave, for example F#4 or Bb4.'],
  [{ key: 'D', note: 'F##4' }, 'Enter a note as a letter, an optional sharp or flat sign, and the octave, for example F#4 or Bb4.'],
  [{ key: 'D', note: 'D 4' }, 'Enter a note as a letter, an optional sharp or flat sign, and the octave, for example F#4 or Bb4.'],
  [{ key: 'D', note: '4D' }, 'Enter a note as a letter, an optional sharp or flat sign, and the octave, for example F#4 or Bb4.'],
  [{ key: 'D', note: 'C#4' }, 'That note is not on this whistle. A High D (soprano) whistle covers D4 to D6 as written.'],
  [{ key: 'D', note: 'D#6' }, 'That note is not on this whistle. A High D (soprano) whistle covers D4 to D6 as written.'],
  [{ key: 'C', note: 'B3' }, 'That note is not on this whistle. A High C whistle covers C4 to C6 as written.'],
  [{ key: 'C', note: 'C7' }, 'That note is not on this whistle. A High C whistle covers C4 to C6 as written.'],
  [{ key: 'Bb', note: 'C6' }, 'That note is not on this whistle. A High B flat whistle covers Bb3 to Bb5 as written.'],
  [{ key: 'lowD', note: 'D#6' }, 'That note is not on this whistle. A Low D whistle covers D4 to D6 as written.'],
];
for (const [input, message] of refusals) {
  assert.equal(failure(input), message, JSON.stringify(input));
}
assert.equal(failure(null), 'Choose a note from the chart.');
assert.equal(failure('D4'), 'Choose a note from the chart.');
assert.equal(failure({}), 'Choose a whistle key from the list.');
assert.equal(failure({ key: 'D', note: ' B\u266d4 ' }), null, 'a padded typographic note is accepted');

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
assert.equal(catalog.tools.length, 3167, 'catalog size');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2905, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Music').length, 81, 'Music count');
assert.ok(record.method.includes('six front holes'), 'method describes the hole layout');
assert.ok(record.method.includes('no thumb hole'), 'method states there is no thumb hole');
assert.ok(record.method.includes('D4 to D6'), 'method names the written range');
assert.ok(record.method.includes('recorder'), 'method says the recorder is a different chart');
assert.ok(record.method.includes('vented'), 'method explains the vented tonic');
assert.equal(record.sources.length, 3, 'three documented sources');
assert.deepEqual(record.sources.map((source) => source.url), [
  'https://greylarsen.com/FreeDownloads/Fingering_Chart_with_Half-Hole_Fingerings.pdf',
  'https://pipersongbook.com/tin-whistle-fingering-chart',
  'https://en.wikipedia.org/wiki/Tin_whistle',
]);
for (const tag of ['tin-whistle', 'penny-whistle', 'fingering', 'woodwind']) {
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
assert.equal(record.testCases.length, 54, 'catalog case count');
assert.equal(kinds('golden'), 26, 'twenty-six golden cases');
assert.equal(kinds('boundary'), 8, 'eight boundary cases');
assert.equal(kinds('validation'), 20, 'twenty validation cases');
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
const requestedIds = [...new Set([...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]))];
assert.ok(requestedIds.length >= 10, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label\b[^>]*\bfor="key"/.test(html), 'visible label for the key');
assert.ok(/<label\b[^>]*\bfor="note"/.test(html), 'visible label for the note');
assert.ok(/<select id="key">/.test(html), 'the key is a select');
assert.ok(/<select id="note">/.test(html), 'the note is a select');
assert.ok(/<option value="D" selected>/.test(html), 'the key select starts on high D');
assert.ok(/<option value="D4" selected>/.test(html), 'the note select starts on D4');
assert.ok(/<option value="lowD">Low D<\/option>/.test(html), 'the low D whistle is offered');
assert.ok(/<option value="C6">C6<\/option>/.test(html), 'the second-octave C natural is offered');
assert.equal((html.match(/<option value="/g) || []).length, 32, 'seven keys and twenty-five high D notes');
assert.equal((html.match(/<optgroup label="/g) || []).length, 3, 'notes grouped by register');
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
assert.ok(/recorder is a different instrument/.test(html), 'the page says what it does not cover');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('tin whistle fingering chart: ' + record.testCases.length + ' catalog cases, '
  + rows.length + ' published notes, 7 keys, ' + refusals.length + ' refusals and the page contract pass');
