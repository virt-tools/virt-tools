/* Instrument range checker: an independent note parser and frequency model,
   a sweep over every instrument, catalog replay and the page's offline contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'instrument-range-checker';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* instrument-range-core:start */';
const endMarker = '/* instrument-range-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|fetch\(|localStorage|navigator\./.test(core), 'the core stays free of DOM and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = InstrumentRangeCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.solve(input));
const failure = (input) => {
  try { C.solve(input); } catch (error) { return error.message; }
  return null;
};

// ---- An independent note parser: letters, accidentals and octave numbers,
// with the accidental applied after the octave is fixed so Cb1 is MIDI 23.
const LETTER = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
function oracleMidi(text) {
  const match = /^([A-G])([#b]?)(-?\d+)$/.exec(String(text).trim().replace(/\s+/g, '').replace(/\u266f/g, '#').replace(/\u266d/g, 'b'));
  assert.ok(match, 'oracle cannot read ' + text);
  const shift = match[2] === '#' ? 1 : match[2] === 'b' ? -1 : 0;
  return (Number(match[3]) + 1) * 12 + LETTER[match[1]] + shift;
}
function oracleFrequency(midi) {
  return Math.round(440 * Math.pow(2, (midi - 69) / 12) * 100) / 100;
}

// ---- The published ranges this tool relies on, restated independently.
const PUBLISHED = {
  'piccolo': ['D4', 'C7', 12],
  'flute': ['C4', 'D7', 0],
  'oboe': ['Bb3', 'A6', 0],
  'english-horn': ['B3', 'G6', -7],
  'clarinet-bb': ['E3', 'C7', -2],
  'bassoon': ['Bb1', 'Eb5', 0],
  'contrabassoon': ['Bb1', 'Bb4', -12],
  'alto-sax': ['Bb3', 'G6', -9],
  'tenor-sax': ['Bb3', 'G6', -14],
  'baritone-sax': ['Bb3', 'G6', -21],
  'horn-f': ['F#2', 'C6', -7],
  'trumpet-bb': ['F#3', 'D6', -2],
  'trombone': ['E2', 'F5', 0],
  'bass-trombone': ['Bb1', 'Bb4', 0],
  'tuba': ['D1', 'F4', 0],
  'violin': ['G3', 'A7', 0],
  'viola': ['C3', 'E6', 0],
  'cello': ['C2', 'C6', 0],
  'double-bass': ['C2', 'C5', -12],
  'guitar': ['E3', 'E6', -12],
  'harp': ['Cb1', 'G#7', 0],
  'piano': ['A0', 'C8', 0],
  'celesta': ['C3', 'C7', 12],
  'timpani': ['D2', 'A3', 0],
  'xylophone': ['F3', 'C7', 12],
  'glockenspiel': ['G3', 'C6', 24],
  'marimba': ['C2', 'C7', 0]
};
for (const [id, [low, high, transpose]] of Object.entries(PUBLISHED)) {
  const item = C.INSTRUMENTS.find((candidate) => candidate.id === id);
  assert.ok(item, 'instrument missing: ' + id);
  assert.equal(item.low.midi, oracleMidi(low), id + ' low');
  assert.equal(item.high.midi, oracleMidi(high), id + ' high');
  assert.equal(item.transpose, transpose, id + ' transposition');
}

// ---- Published examples, pinned to their sounding pitch.
assert.equal(run({ instrument: 'clarinet-bb', note: 'C4' }).sounding.midi, 58, 'written C4 on a Bb clarinet sounds Bb3');
assert.equal(run({ instrument: 'horn-f', note: 'C4' }).sounding.midi, 53, 'written C4 on an F horn sounds F3');
assert.equal(run({ instrument: 'piccolo', note: 'C7' }).sounding.midi, 108, 'piccolo sounds an octave higher');
assert.equal(run({ instrument: 'double-bass', note: 'C2' }).sounding.midi, 24, 'double bass sounds an octave lower');
assert.equal(run({ instrument: 'glockenspiel', note: 'G3' }).sounding.midi, 79, 'glockenspiel sounds two octaves higher');
assert.equal(run({ instrument: 'harp', note: 'Cb1' }).note.midi, 23, 'C-flat 1 is MIDI 23, the same key as B0');
assert.equal(run({ instrument: 'flute', note: 'B#3' }).note.midi, 60, 'B-sharp 3 is MIDI 60, middle C');
assert.equal(run({ instrument: 'piano', note: 'C4' }).sounding.frequency, 261.63, 'middle C is 261.63 Hz');

// ---- Range status and distance at the limits.
const below = run({ instrument: 'clarinet-bb', note: 'D3' });
assert.equal(below.status, 'below');
assert.equal(below.semitonesFromLimit, 2);
assert.equal(below.nearestLimit, 'low');
const above = run({ instrument: 'flute', note: 'E7' });
assert.equal(above.status, 'above');
assert.equal(above.semitonesFromLimit, 2);
assert.equal(above.nearestLimit, 'high');
for (const id of ['violin', 'viola', 'oboe', 'trombone', 'marimba']) {
  const [low, high] = PUBLISHED[id];
  for (const note of [low, high]) {
    const result = run({ instrument: id, note });
    assert.equal(result.status, 'in', id + ' ' + note + ' is in range');
    assert.equal(result.semitonesFromLimit, 0, id + ' ' + note + ' sits on a limit');
    assert.equal(result.nearestLimit, null);
  }
}

// ---- Seeded sweep: every instrument, notes from an octave below to an octave
// above its range, checked against the independent parser and frequency model.
let compared = 0;
for (const instrument of C.INSTRUMENTS) {
  const [low, high] = [instrument.low.midi, instrument.high.midi];
  for (let midi = low - 12; midi <= high + 12; midi += 4) {
    const note = C.spell(midi);
    const result = run({ instrument: instrument.id, note });
    assert.equal(result.note.midi, midi, instrument.id + ' parses ' + note);
    const status = midi < low ? 'below' : midi > high ? 'above' : 'in';
    assert.equal(result.status, status, instrument.id + ' status at ' + note);
    const distance = status === 'below' ? low - midi : status === 'above' ? midi - high : 0;
    assert.equal(result.semitonesFromLimit, distance, instrument.id + ' distance at ' + note);
    assert.equal(result.sounding.midi, midi + instrument.transpose, instrument.id + ' sounding midi at ' + note);
    if (result.sounding.midi >= 0 && result.sounding.midi <= 127) {
      assert.equal(result.sounding.frequency, oracleFrequency(result.sounding.midi), instrument.id + ' frequency at ' + note);
    }
    compared += 1;
  }
}
assert.ok(compared > 500, 'the sweep compared every instrument');

// ---- Refusals, pinned by exact message.
const refusals = [
  [{ instrument: 'flute' }, C.MESSAGES.noteBlank],
  [{ instrument: 'kazoo', note: 'C4' }, C.MESSAGES.instrument],
  [{ instrument: 'flute', note: 'C' }, C.MESSAGES.noteFormat],
  [{ instrument: 'flute', note: 'H4' }, C.MESSAGES.noteFormat],
  [{ instrument: 'flute', note: 'C10' }, C.MESSAGES.octave],
  [{ instrument: 'flute', note: 'B9' }, C.MESSAGES.noteRange],
  [{ instrument: 'flute', note: '1e2' }, C.MESSAGES.noteFormat]
];
for (const [input, message] of refusals) {
  assert.equal(failure(input), message, JSON.stringify(input));
}
assert.equal(failure({}), C.MESSAGES.noteBlank, 'the default instrument keeps the blank-note refusal');

// ---- Catalog replay: every case in the shipped record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(entry.name, 'Instrument Range Checker', 'name');
assert.equal(entry.category, 'Music', 'category');
assert.equal(entry.subcategory, 'Reference', 'subcategory');
assert.equal(entry.risk, 'low', 'risk');
assert.equal(entry.maturity, 'draft', 'maturity');
assert.equal(entry.listed, true, 'listed');
assert.ok(entry.method.length > 900, 'the method explains the note mapping, transposition and limits');
assert.equal(entry.sources.length, 3, 'three sources');
assert.deepEqual(entry.sources.map((source) => source.url), [
  'https://www.orchestralibrary.com/reftables/rang.html',
  'https://www.dolmetsch.com/musictheory26.htm',
  'https://en.wikipedia.org/wiki/Range_(music)'
], 'the sources are the two range tables and the written/sounding definition');
assert.equal(entry.testCases.length, 23, 'all catalog cases shipped');
const kinds = (kind) => entry.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(kinds('golden'), 10, 'golden cases');
assert.equal(kinds('boundary'), 5, 'boundary cases');
assert.equal(kinds('validation'), 8, 'validation cases');
for (const testCase of entry.testCases) {
  if (testCase.expected.expectedError) {
    assert.equal(failure(testCase.input), testCase.expected.expectedError, testCase.name);
    continue;
  }
  const result = run(testCase.input);
  for (const [key, value] of Object.entries(testCase.expected)) {
    assert.deepEqual(result[key], value, testCase.name + ' ' + key);
  }
}

// ---- Uniqueness: no other record claims this slug, name, alias or capability.
const keyOwners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!keyOwners.has(folded)) keyOwners.set(folded, new Set());
    keyOwners.get(folded).add(tool.slug);
  }
}
for (const key of [entry.slug, entry.name].concat(entry.aliases)) {
  assert.deepEqual(Array.from(keyOwners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'aliases are internally unique');
assert.equal(new Set(entry.tags).size, entry.tags.length, 'tags are internally unique');
for (const tag of ['music', 'orchestral', 'instrument-range', 'transposition', 'concert-pitch', 'reference', 'orchestration']) {
  assert.ok(entry.tags.includes(tag), 'new tag present: ' + tag);
}
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const haystack = [tool.slug, tool.name, tool.description, (tool.aliases || []).join(' ')]
    .join(' ').toLowerCase();
  assert.ok(!/instrument range chart|orchestral range|sounding range chart|playable range checker/.test(haystack),
    'no duplicate capability: ' + tool.slug);
}
const transposing = catalog.tools.find((tool) => tool.slug === 'transposing-instrument-calculator');
assert.ok(transposing.method.includes('instrument ranges or playability are not modelled'),
  'the transposing calculator still excludes range checking');

// ---- The page stays self-contained, offline and keyboard accessible.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'page must not use the network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'page must not load remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'page must not load remote styles');
assert.ok(!/https?:\/\//.test(html), 'page must not link off-site');
assert.ok(html.includes('<form id="ir-form"'), 'form missing');
assert.ok(html.includes('<div id="site-header"></div>'), 'shared header hook missing');
assert.ok(html.includes('aria-live="polite"'), 'result region must be announced');
assert.ok(html.includes('role="alert"'), 'error region must be announced');
assert.ok(html.includes('<select id="ir-instrument"'), 'instrument select missing');
assert.ok(html.includes('<input id="ir-note"'), 'note input missing');
assert.ok(html.includes('id="ir-table"'), 'range table missing');
for (const id of ['ir-instrument', 'ir-note', 'ir-form', 'ir-run', 'ir-copy', 'ir-out']) {
  assert.ok(html.includes('id="' + id + '"'), 'control ' + id + ' missing');
  if (id === 'ir-instrument' || id === 'ir-note') {
    assert.ok(new RegExp('<label[^>]+for="' + id + '"').test(html), 'label for ' + id + ' missing');
  }
}
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'page must not use inline event handlers');
assert.ok(!/type="hidden"/i.test(html), 'no hidden inputs');
assert.equal((html.match(/<button /g) || []).length, 2, 'one action and one copy button');
assert.ok(/<input id="ir-note"[^>]*value="C4"/.test(html), 'the default written note is C4');
assert.ok(html.includes('Ranges are general performing ranges for professional players'), 'the page states its limits');
assert.ok(html.includes('no uploads or network access'), 'the page states that it runs locally');
const ids = Array.from(html.matchAll(/\sid="([^"]+)"/g), (match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'no duplicate ids');

console.log('instrument range: ' + entry.testCases.length + ' catalog cases, '
  + compared + ' notes compared with an independent parser, '
  + refusals.length + ' refusals and the offline contract pass');
