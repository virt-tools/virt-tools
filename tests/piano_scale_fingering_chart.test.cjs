/* Piano scale fingering chart: the published one-octave tables, enharmonic
   key handling, the catalog record and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'piano-scale-fingering-chart';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* piano-scale-fingering-core:start */';
const endMarker = '/* piano-scale-fingering-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|fetch\s*\(/.test(core), 'the core stays free of DOM and storage');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = PianoScaleFingeringCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const plain = (value) => JSON.parse(JSON.stringify(value));
const find = (input) => plain(C.find(input));

function failure(input) {
  try { C.find(input); } catch (error) { return error.message; }
  return null;
}

// ---- The published tables, transcribed from pianoscales.org (major.html and
// minor.html) as one-octave right-hand then left-hand finger numbers. Each row
// is keyed by the pitch class the page uses, so enharmonic keys share a row.
const published = {
  'major:C': ['1 2 3 1 2 3 4 5', '5 4 3 2 1 3 2 1'],
  'major:Db': ['2 3 1 2 3 4 1 2', '3 2 1 4 3 2 1 3'],
  'major:D': ['1 2 3 1 2 3 4 5', '5 4 3 2 1 3 2 1'],
  'major:Eb': ['3 1 2 3 4 1 2 3', '3 2 1 4 3 2 1 3'],
  'major:E': ['1 2 3 1 2 3 4 5', '5 4 3 2 1 3 2 1'],
  'major:F': ['1 2 3 4 1 2 3 4', '5 4 3 2 1 3 2 1'],
  'major:F#': ['2 3 4 1 2 3 1 2', '4 3 2 1 3 2 1 4'],
  'major:G': ['1 2 3 1 2 3 4 5', '5 4 3 2 1 3 2 1'],
  'major:Ab': ['3 4 1 2 3 1 2 3', '3 2 1 4 3 2 1 3'],
  'major:A': ['1 2 3 1 2 3 4 5', '5 4 3 2 1 3 2 1'],
  'major:Bb': ['2 1 2 3 1 2 3 4', '3 2 1 4 3 2 1 3'],
  'major:B': ['1 2 3 1 2 3 4 5', '4 3 2 1 4 3 2 1'],
  'minor:A': ['1 2 3 1 2 3 4 5', '5 4 3 2 1 3 2 1'],
  'minor:Bb': ['2 1 2 3 1 2 3 4', '2 1 3 2 1 4 3 2'],
  'minor:B': ['1 2 3 1 2 3 4 5', '4 3 2 1 4 3 2 1'],
  'minor:C': ['1 2 3 1 2 3 4 5', '5 4 3 2 1 3 2 1'],
  'minor:C#': ['3 4 1 2 3 1 2 3', '3 2 1 4 3 2 1 3'],
  'minor:D': ['1 2 3 1 2 3 4 5', '5 4 3 2 1 3 2 1'],
  'minor:Eb': ['3 1 2 3 4 1 2 3', '2 1 4 3 2 1 3 2'],
  'minor:E': ['1 2 3 1 2 3 4 5', '5 4 3 2 1 3 2 1'],
  'minor:F': ['1 2 3 4 1 2 3 4', '5 4 3 2 1 3 2 1'],
  'minor:F#': ['2 3 1 2 3 1 2 3', '4 3 2 1 3 2 1 4'],
  'minor:G': ['1 2 3 1 2 3 4 5', '5 4 3 2 1 3 2 1'],
  'minor:G#': ['3 4 1 2 3 1 2 3', '3 2 1 3 2 1 4 3'],
};

const rows = plain(C.chart());
assert.equal(rows.length, 24, '24 scales in the chart');
assert.deepEqual(Object.keys(published).sort(), rows.map((row) => row.mode + ':' + row.key).sort(),
  'the chart covers exactly the published keys');
for (const row of rows) {
  const expected = published[row.mode + ':' + row.key];
  assert.equal(row.right.text, expected[0], 'right hand: ' + row.mode + ' ' + row.key);
  assert.equal(row.left.text, expected[1], 'left hand: ' + row.mode + ' ' + row.key);
  assert.equal(row.fingering, 'RH ' + expected[0] + ' / LH ' + expected[1], 'combined line: ' + row.key);
  assert.equal(row.right.descending, expected[0].split(' ').reverse().join(' '), 'descending reverses the right hand');
  assert.equal(row.left.descending, expected[1].split(' ').reverse().join(' '), 'descending reverses the left hand');
  assert.equal(row.notes.length, 8, 'eight notes in one octave');
  assert.equal(row.notes[0], row.key, 'starts on the tonic');
  assert.equal(row.notes[7], row.key, 'ends on the octave');
  for (const sequence of [row.right.values, row.left.values]) {
    assert.equal(sequence.length, 8, 'eight fingers');
    for (const finger of sequence) assert.ok(finger >= 1 && finger <= 5, 'finger in range: ' + finger);
  }
}

// Note spellings follow the key signature: one accidental per letter, and the
// expected whole/half step pattern.
const STEPS = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const pcOf = (name) => {
  const match = /^([A-G])([#b]?)$/.exec(name);
  assert.ok(match, 'note spelling: ' + name);
  return (STEPS[match[1]] + (match[2] === '#' ? 1 : match[2] === 'b' ? -1 : 0) + 12) % 12;
};
const MAJOR_STEPS = [0, 2, 4, 5, 7, 9, 11, 12];
const MINOR_STEPS = [0, 2, 3, 5, 7, 8, 10, 12];
for (const row of rows) {
  const steps = row.mode === 'major' ? MAJOR_STEPS : MINOR_STEPS;
  const rootPc = pcOf(row.key);
  row.notes.forEach((note, index) => {
    assert.equal(pcOf(note), (rootPc + steps[index]) % 12, 'scale step: ' + row.key + ' ' + row.mode + ' ' + index);
  });
  const letters = row.notes.slice(0, 7).map((note) => note[0]);
  assert.equal(new Set(letters).size, 7, 'one note per letter: ' + row.key + ' ' + row.mode);
}

// ---- Enharmonic entry and hand selection.
const sharpMajor = find({ key: 'C#', mode: 'major' });
assert.equal(sharpMajor.key, 'Db', 'C-sharp major is looked up as D-flat major');
assert.equal(sharpMajor.label, 'D-flat major');
assert.equal(sharpMajor.alias, 'C-sharp');
assert.deepEqual(sharpMajor.notes, ['Db', 'Eb', 'F', 'Gb', 'Ab', 'Bb', 'C', 'Db']);
assert.equal(find({ key: 'Gb', mode: 'minor' }).key, 'F#', 'G-flat minor is looked up as F-sharp minor');
assert.equal(find({ key: 'A#', mode: 'minor' }).key, 'Bb', 'A-sharp minor is looked up as B-flat minor');
assert.equal(find({ key: 'd', mode: 'minor' }).key, 'D', 'a lower-case key is accepted');
assert.equal(find({ key: 'Bb', mode: 'natural minor' }).mode, 'minor', 'the long mode name is accepted');
assert.deepEqual(find({ key: 'C', mode: 'major' }).hands.map((hand) => hand.id), ['right', 'left']);
assert.deepEqual(find({ key: 'C', mode: 'major', hand: 'right' }).hands.map((hand) => hand.id), ['right']);
assert.deepEqual(find({ key: 'C', mode: 'major', hand: 'left' }).hands.map((hand) => hand.id), ['left']);
assert.ok(!find({ key: 'C', mode: 'major', hand: 'right' }).summary.includes('Left hand'), 'the right-hand summary omits the left hand');

// ---- Refusals.
assert.equal(failure({}), 'Choose a key from C to B.');
assert.equal(failure({ key: '   ' }), 'Choose a key from C to B.');
assert.equal(failure({ key: 'H' }), 'Enter a key as one letter from A to G with an optional sharp or flat, for example C, F# or Bb.');
assert.equal(failure({ key: 'C##' }), 'Enter a key as one letter from A to G with an optional sharp or flat, for example C, F# or Bb.');
assert.equal(failure({ key: 'C', mode: 'dorian' }), 'Choose the major or the natural minor scale.');
assert.equal(failure({ key: 'C', hand: 'both hands' }), 'Choose the right hand, the left hand or both.');

// ---- Catalog record.
assert.equal(record.name, 'Piano Scale Fingering Chart');
assert.equal(record.category, 'Music');
assert.equal(record.subcategory, 'Reference');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.ok(record.description.includes('one-octave'), 'description names the one-octave scope');
assert.ok(record.method.includes('natural minor'), 'method names both scale types');
assert.ok(record.method.includes('one-octave'), 'method states the one-octave scope');
assert.ok(record.method.includes('reverse'), 'method explains the descending fingering');
assert.ok(record.method.includes('enharmonic'), 'method explains enharmonic keys');
assert.equal(record.sources.length, 2, 'two documented sources');
assert.deepEqual(record.sources.map((source) => source.url), [
  'https://www.pianoscales.org/major.html',
  'https://www.pianoscales.org/minor.html',
]);
for (const tag of ['piano', 'scale', 'fingering', 'keyboard']) {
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
assert.equal(record.testCases.length, 35, 'catalog case count');
assert.equal(kinds('golden'), 24, 'a case for every scale');
assert.equal(kinds('boundary'), 5, 'five boundary cases');
assert.equal(kinds('validation'), 6, 'six validation cases');
for (const testCase of record.testCases) {
  if (testCase.expectedError) {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  subset(find(testCase.input), testCase.expected, testCase.name);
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
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 10, 'the page looks up its controls');
for (const id of new Set(requestedIds)) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label\b[^>]*\bfor="key"/.test(html), 'visible label for the key');
assert.ok(/<label\b[^>]*\bfor="mode"/.test(html), 'visible label for the scale type');
assert.ok(/<label\b[^>]*\bfor="hand"/.test(html), 'visible label for the hands');
assert.equal((html.match(/<option value="/g) || []).length, 17, 'twelve keys, two scale types and three hand choices');
assert.ok(/<select id="key">/.test(html) && /<select id="mode">/.test(html) && /<select id="hand">/.test(html), 'three selects');
assert.ok(/novalidate/.test(html), 'the page owns its validation');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/role="status"/.test(html), 'the confirmation is announced');
assert.ok(/<table class="chart">/.test(html), 'the full chart is a table');
assert.ok(/<details id="chart-details"/.test(html), 'the reference chart is collapsible');
assert.ok(/<div class="chart-wrap"[^>]*tabindex="0"/.test(html), 'the chart scroll box is focusable');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/button:focus\{/.test(html), 'keyboard focus is visible');
assert.ok(/@media \(max-width:640px\)/.test(html), 'a narrow-screen layout is defined');
assert.ok(/no storage, uploads or network access/.test(html), 'the page states the local-only scope');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('piano scale fingering chart: ' + record.testCases.length + ' catalog cases, '
  + rows.length + ' published scales, 6 refusals and the page contract pass');
