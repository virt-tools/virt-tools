/* Twelve-tone matrix builder: row parsing, inversion and matrix arithmetic,
   P/I labels, retrograde forms, validation messages, catalog replay and the
   page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'twelve-tone-matrix';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* twelve-tone-core:start */';
const endMarker = '/* twelve-tone-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = TwelveToneCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const build = (text) => plain(C.build(text));
const failure = (text) => {
  try { C.build(text); } catch (error) { return error.message; }
  return null;
};
const mod = (n) => ((n % 12) + 12) % 12;

// ---- Exported contract.
assert.equal(C.ROW_SIZE, 12);
assert.equal(C.MAX_TEXT, 200);
assert.equal(C.DEFAULT_ROW, '0 11 1 10 2 9 3 8 4 7 5 6');
assert.equal(C.DEFAULT_DISPLAY, 'numbers');
assert.deepEqual(plain(C.DISPLAYS), ['numbers', 'names']);
assert.equal(C.SHARP_NAMES.length, 12);
assert.equal(C.SHARP_NAMES[0], 'C');
assert.equal(C.SHARP_NAMES[11], 'B');
assert.equal(C.mod12(-1), 11);
assert.equal(C.mod12(12), 0);
assert.equal(C.mod12(25), 1);
assert.equal(C.noteName(1), 'C#');
assert.equal(C.noteName(10), 'A#');
assert.equal(C.cellText(10, 'numbers'), '10');
assert.equal(C.cellText(10, 'names'), 'A#');

// ---- Parsing: numbers, sharp and flat names, doubled accidentals.
assert.deepEqual(plain(C.parseRow('0 1 2 3 4 5 6 7 8 9 10 11')), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
assert.deepEqual(plain(C.parseRow('C C# D D# E F F# G G# A A# B')), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
assert.deepEqual(plain(C.parseRow('C Db D Eb E F Gb G Ab A Bb B')), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
assert.equal(C.readToken('Cb'), 11, 'Cb wraps to pitch class 11');
assert.equal(C.readToken('B#'), 0, 'B# wraps to pitch class 0');
assert.equal(C.readToken('E#'), 5);
assert.equal(C.readToken('Fb'), 4);
assert.equal(C.readToken('Dbb'), 0, 'a double flat subtracts two semitones');
assert.equal(C.readToken('C##'), 2, 'a double sharp adds two semitones');
assert.equal(C.readToken('bb'), 10);
assert.deepEqual(plain(C.parseRow('c f# bb eb a d g c# g# e b f')), [0, 6, 10, 3, 9, 2, 7, 1, 8, 4, 11, 5],
  'note names are case-insensitive');
assert.deepEqual(plain(C.parseRow(' 0,11;1/10\n2\t9 3 8 4 7 5 6 ')),
  [0, 11, 1, 10, 2, 9, 3, 8, 4, 7, 5, 6], 'separators and surrounding space are tolerated');
assert.deepEqual(plain(C.parseRow('00 01 02 03 04 05 06 07 08 09 10 11')), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  'leading zeros are accepted');

// ---- Inversion, transposition and the matrix.
const row = [0, 11, 1, 10, 2, 9, 3, 8, 4, 7, 5, 6];
assert.deepEqual(plain(C.invert(row)), [0, 1, 11, 2, 10, 3, 9, 4, 8, 5, 7, 6]);
assert.deepEqual(plain(C.invert(C.invert(row))), row, 'inverting twice returns the row');
assert.deepEqual(plain(C.transpose(row, 1)), [1, 0, 2, 11, 3, 10, 4, 9, 5, 8, 6, 7]);
assert.deepEqual(plain(C.transpose(row, 12)), row);
assert.deepEqual(plain(C.retrograde(row)), [6, 5, 7, 4, 8, 3, 9, 2, 10, 1, 11, 0]);
assert.deepEqual(plain(C.retrogradeInversion(row)), [6, 7, 5, 8, 4, 9, 3, 10, 2, 11, 1, 0]);

const grid = plain(C.matrix(row));
assert.equal(grid.length, 12);
for (const line of grid) assert.equal(line.length, 12);
assert.deepEqual(grid[0], row, 'the top row is the prime form as entered');
assert.deepEqual(grid.map((line) => line[0]), plain(C.invert(row)), 'the left column is the inversion');
assert.deepEqual(grid[1], [1, 0, 2, 11, 3, 10, 4, 9, 5, 8, 6, 7]);
assert.deepEqual(grid[11], [6, 5, 7, 4, 8, 3, 9, 2, 10, 1, 11, 0], 'the bottom row is the retrograde');

const names = C.labels(grid);
assert.deepEqual(plain(names.rows), ['P0', 'P1', 'P11', 'P2', 'P10', 'P3', 'P9', 'P4', 'P8', 'P5', 'P7', 'P6']);
assert.deepEqual(plain(names.cols), ['I0', 'I11', 'I1', 'I10', 'I2', 'I9', 'I3', 'I8', 'I4', 'I7', 'I5', 'I6']);

// ---- Golden result object.
const classic = build(C.DEFAULT_ROW);
assert.equal(classic.rowText, '0 11 1 10 2 9 3 8 4 7 5 6');
assert.equal(classic.inversionText, '0 1 11 2 10 3 9 4 8 5 7 6');
assert.equal(classic.retrogradeText, '6 5 7 4 8 3 9 2 10 1 11 0');
assert.equal(classic.retrogradeInversionText, '6 7 5 8 4 9 3 10 2 11 1 0');
assert.equal(classic.rowNamesText, 'C B C# A# D A D# G# E G F F#');
assert.equal(classic.inversionNamesText, 'C C# B D A# D# A E G# F G F#');
assert.equal(classic.rowLabelsText, 'P0 P1 P11 P2 P10 P3 P9 P4 P8 P5 P7 P6');
assert.equal(classic.colLabelsText, 'I0 I11 I1 I10 I2 I9 I3 I8 I4 I7 I5 I6');
assert.equal(classic.secondRowText, '1 0 2 11 3 10 4 9 5 8 6 7');
assert.equal(classic.summaryText, 'P0 0 11 1 10 2 9 3 8 4 7 5 6; rows P0 to P11, columns I0 to I11.');
const tsv = classic.matrixText.split('\n');
assert.equal(tsv.length, 13, 'a header line and twelve rows');
assert.equal(tsv[0], 'P \\ I\tI0\tI11\tI1\tI10\tI2\tI9\tI3\tI8\tI4\tI7\tI5\tI6');
assert.equal(tsv[1], 'P0\t0\t11\t1\t10\t2\t9\t3\t8\t4\t7\t5\t6');
assert.equal(tsv[12], 'P6\t6\t5\t7\t4\t8\t3\t9\t2\t10\t1\t11\t0');

const chromatic = build('0 1 2 3 4 5 6 7 8 9 10 11');
assert.equal(chromatic.inversionText, '0 11 10 9 8 7 6 5 4 3 2 1');
assert.equal(chromatic.retrogradeText, '11 10 9 8 7 6 5 4 3 2 1 0');
assert.equal(chromatic.retrogradeInversionText, '1 2 3 4 5 6 7 8 9 10 11 0');
assert.equal(chromatic.secondRowText, '11 0 1 2 3 4 5 6 7 8 9 10');

// ---- Seeded rows: every row and column is a permutation and the cell identity holds.
const seeded = (() => {
  let state = 20261130;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
})();
let checkedRows = 0;
for (let trial = 0; trial < 200; trial += 1) {
  const candidate = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  for (let i = candidate.length - 1; i > 0; i -= 1) {
    const j = Math.floor(seeded() * (i + 1));
    const held = candidate[i];
    candidate[i] = candidate[j];
    candidate[j] = held;
  }
  const result = build(candidate.join(' '));
  const square = result.matrix;
  const seenRows = new Set();
  for (let i = 0; i < 12; i += 1) {
    assert.deepEqual([...square[i]].sort((a, b) => a - b), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
      'row ' + i + ' is a permutation');
    for (let j = 0; j < 12; j += 1) {
      assert.equal(square[i][j], mod(square[i][0] + square[0][j] - square[0][0]),
        'cell identity at ' + i + ',' + j);
    }
    seenRows.add(square[i].join(','));
  }
  assert.equal(seenRows.size, 12, 'the twelve prime rows are distinct');
  for (let j = 0; j < 12; j += 1) {
    const column = square.map((line) => line[j]);
    assert.deepEqual([...column].sort((a, b) => a - b), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
      'column ' + j + ' is a permutation');
    assert.equal(result.colLabels[j], 'I' + square[0][j]);
  }
  for (let i = 0; i < 12; i += 1) assert.equal(result.rowLabels[i], 'P' + square[i][0]);
  assert.equal(result.retrogradeText, [...result.row].reverse().join(' '));
  assert.equal(result.retrogradeInversionText, plain(C.invert(result.row)).reverse().map(String).join(' '));
  checkedRows += 1;
}
assert.equal(checkedRows, 200);

// ---- Validation messages.
assert.equal(failure(''), 'Enter a twelve-note row.');
assert.equal(failure('   '), 'Enter a twelve-note row.');
assert.equal(failure('0 1 2'), 'Enter exactly twelve notes; you entered 3.');
assert.equal(failure('0 1 2 3 4 5 6 7 8 9 10 11 1'), 'Enter exactly twelve notes; you entered 13.');
assert.equal(failure('0 1 1 2 3 4 5 6 7 8 9 10'), 'Each pitch class must appear once; pitch class 1 appears twice.');
assert.equal(failure('12 1 2 3 4 5 6 7 8 9 10 11'), 'Pitch classes run from 0 to 11; "12" is out of range.');
assert.equal(failure('0 1 2 3 4 5 6 7 8 9 10 row'),
  'Could not read "row". Use pitch classes from 0 to 11 or note names such as C, F# or Bb.');
assert.equal(failure('-1 1 2 3 4 5 6 7 8 9 10 11'),
  'Could not read "-1". Use pitch classes from 0 to 11 or note names such as C, F# or Bb.');
assert.equal(failure('C# Db D D# E F F# G G# A A# B'),
  'Each pitch class must appear once; pitch class 1 appears twice.', 'enharmonic spellings collide');
assert.equal(failure('0' + ','.repeat(200) + '1 2 3 4 5 6 7 8 9 10 11'),
  'That row is too long; twelve notes need fewer than 200 characters.');
assert.equal(C.parseRow(' 1 0 2 11 3 10 4 9 5 8 6 7 ').length, 12, 'surrounding space is trimmed');
assert.equal(failure('0 1 2 3 4 5 6 7 8 9 10 1e1'),
  'Could not read "1e1". Use pitch classes from 0 to 11 or note names such as C, F# or Bb.',
  'exponent notation is refused');
assert.equal(failure('1.5 0 2 3 4 5 6 7 8 9 10 11'),
  'Could not read "1.5". Use pitch classes from 0 to 11 or note names such as C, F# or Bb.',
  'a decimal is refused rather than truncated');
assert.equal(failure('1,5 0 2 3 4 5 6 7 8 9 10 11'),
  'Enter exactly twelve notes; you entered 13.',
  'a comma decimal splits into two tokens rather than reading 1.5');

// ---- The catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(record.name, 'Twelve-Tone Matrix Builder');
assert.equal(record.category, 'Music');
assert.equal(record.subcategory, 'Analysis & validation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.method.length > 700, 'method paragraph describes the model');
assert.equal(record.sources.length, 1);
assert.ok(/^https:\/\/en\.wikipedia\.org\//.test(record.sources[0].url));
assert.ok(record.sources[0].title.length > 40, 'source title is specific');
assert.equal(record.testCases.length, 20);
assert.equal(record.testCases.filter((test) => test.kind === 'golden').length, 8);
assert.equal(record.testCases.filter((test) => test.kind === 'boundary').length, 6);
assert.equal(record.testCases.filter((test) => test.kind === 'validation').length, 6);
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are unique');
for (const tag of record.tags) assert.equal(tag, tag.toLowerCase(), 'tags are lowercase');
for (const tag of ['music', 'twelve-tone', 'serialism', 'tone-row', 'matrix', 'row-forms']) {
  assert.ok(record.tags.includes(tag), 'tag present: ' + tag);
}

// ---- Catalog-wide uniqueness and the growth pins.
const keyOwners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!keyOwners.has(folded)) keyOwners.set(folded, new Set());
    keyOwners.get(folded).add(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases)) {
  assert.deepEqual(Array.from(keyOwners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2508, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Music').length, 67, 'Music count');

// ---- Replay every catalog case.
const pick = (result, key) => {
  switch (key) {
    case 'rowText': return result.rowText;
    case 'rowNamesText': return result.rowNamesText;
    case 'inversionText': return result.inversionText;
    case 'retrogradeText': return result.retrogradeText;
    case 'retrogradeInversionText': return result.retrogradeInversionText;
    case 'secondRowText': return result.secondRowText;
    case 'rowLabelsText': return result.rowLabelsText;
    case 'colLabelsText': return result.colLabelsText;
    default: throw new Error('unknown expected key: ' + key);
  }
};
let replayed = 0;
for (const testCase of record.testCases) {
  if ('expectedError' in testCase.expected) {
    assert.equal(failure(testCase.input.row), testCase.expected.expectedError, testCase.name);
    replayed += 1;
    continue;
  }
  const result = C.build(testCase.input.row);
  for (const [key, want] of Object.entries(testCase.expected)) {
    assert.equal(pick(result, key), want, testCase.name + ': ' + key);
  }
  replayed += 1;
}
assert.equal(replayed, record.testCases.length);

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 6, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
for (const id of ['row', 'display']) {
  assert.ok(new RegExp('<label for="' + id + '"').test(html), 'control has a visible label: ' + id);
}
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/role="status"/.test(html), 'copy feedback is announced');
assert.ok(/aria-describedby="row-help"/.test(html), 'the input explains its format');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px|min-height:46px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/overflow-x:auto/.test(html), 'the matrix can scroll inside its own box');
assert.ok(/createElement\("table"\)/.test(html), 'the matrix is a real table');
assert.ok(/block\("mtxcap"/.test(html) && /setAttribute\("aria-label"/.test(html), 'the table is described by text and a label');
assert.ok(/scope = "col"/.test(html) && /scope = "row"/.test(html), 'header cells are scoped');
assert.ok(/<option value="numbers" selected>/.test(html) && /<option value="names">/.test(html),
  'the default cell display is marked selected');
assert.ok(/els\.row\.setAttribute\("aria-invalid", "true"\)/.test(html), 'invalid input is marked');
assert.ok(/els\.display\.addEventListener\("change"/.test(html), 'changing the display re-renders');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('twelve-tone matrix: 200 seeded matrices, 20 catalog cases and the page contract pass');
