/* Regression checks for the figured bass core, its catalog cases and the page's
   offline, no-storage contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'figured-bass-realizer';
const file = path.join(root, 'frontend/tools', slug, 'index.html');
const html = fs.readFileSync(file, 'utf8');
const start = html.indexOf('/* figured-bass-core:start */');
const end = html.indexOf('/* figured-bass-core:end */');
assert.ok(start > -1 && end > start, 'figured bass core markers missing');
const core = html.slice(start, end + '/* figured-bass-core:end */'.length);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = FiguredBassCore;', sandbox);
const T = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(T.calculate(input));
const failure = (input) => {
  try {
    run(input);
  } catch (error) {
    return error.message;
  }
  return null;
};
const SHARP = '\u266F';
const FLAT = '\u266D';
const NATURAL_MARK = '\u266E';

// ---- Documented surface ----------------------------------------------------
assert.equal(T.MIN_INTERVAL, 1);
assert.equal(T.MAX_INTERVAL, 9);
assert.equal(Object.keys(T.KEYS).length, 15, 'fifteen key signatures');
assert.deepEqual(Object.keys(T.KEYS).sort((a, b) => Number(a) - Number(b)),
  ['-7', '-6', '-5', '-4', '-3', '-2', '-1', '0', '1', '2', '3', '4', '5', '6', '7']);
for (const [signature, label] of Object.entries(T.KEYS)) {
  assert.ok(/major/.test(label), `${signature} label names a major key`);
  const expected = Math.abs(Number(signature));
  if (expected === 0) assert.ok(/none/.test(label), 'C major has no accidentals');
  else assert.ok(label.includes(`${expected}${Number(signature) > 0 ? SHARP : FLAT}`), `${signature} label counts its accidentals`);
}
assert.equal(Object.keys(T.SHAPES).length, 7, 'seven standard figures');
const shapeKeys = Object.keys(T.SHAPES).sort();
assert.deepEqual(shapeKeys, ['2,4,6', '3,4,6', '3,5', '3,5,6', '3,5,7', '3,6', '4,6']);
const inversions = {};
for (const [key, shape] of Object.entries(T.SHAPES)) {
  assert.ok(shape.inversion && shape.kind, `${key} shape is described`);
  assert.ok([1, 2, 4, 6].includes(shape.root), `${key} root is a chord tone`);
  inversions[shape.inversion] = (inversions[shape.inversion] || 0) + 1;
}
assert.deepEqual(inversions, { 'root position': 2, 'first inversion': 2, 'second inversion': 2, 'third inversion': 1 });

// ---- An independent spelling model ----------------------------------------
// Written-out signatures and its own note arithmetic, so the page is not
// checked against a second copy of itself.
const LETTERS = 'CDEFGAB';
const SEMITONES = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const SIGNATURES = {
  '0': {},
  '1': { F: 1 },
  '2': { F: 1, C: 1 },
  '-1': { B: -1 },
  '-3': { B: -1, E: -1, A: -1 },
  '-5': { B: -1, E: -1, A: -1, D: -1, G: -1 },
  '7': { F: 1, C: 1, G: 1, D: 1, A: 1, E: 1, B: 1 },
};
const MARKS = { '': 0, '#': 1, b: -1 };
const SYMBOL = { 2: SHARP + SHARP, 1: SHARP, 0: '', '-1': FLAT, '-2': FLAT + FLAT };
const FIGURES = {
  '': [3, 5],
  '5/3': [3, 5],
  '6': [3, 6],
  '6/4': [4, 6],
  '7': [3, 5, 7],
  '6/5': [3, 5, 6],
  '4/3': [3, 4, 6],
  '4/2': [2, 4, 6],
};
const ROOTS = { '3,5': 1, '3,6': 6, '4,6': 4, '3,5,7': 1, '3,5,6': 6, '3,4,6': 4, '2,4,6': 2 };
const TRIAD = {
  '0,3,6': 'diminished', '0,3,7': 'minor', '0,4,7': 'major', '0,4,8': 'augmented',
  '0,2,7': 'suspended second', '0,5,7': 'suspended fourth',
};
const SEVENTH = {
  '0,3,6,9': 'diminished seventh', '0,3,6,10': 'half-diminished seventh', '0,3,7,10': 'minor seventh',
  '0,3,7,11': 'minor-major seventh', '0,4,6,10': 'flat-fifth seventh', '0,4,7,10': 'dominant seventh',
  '0,4,7,11': 'major seventh', '0,4,8,10': 'augmented seventh', '0,4,8,11': 'augmented major seventh',
};
const writtenOffset = (letter, signature, mark) => {
  if (mark === '#') return 1;
  if (mark === 'b') return -1;
  return (signature[letter] || 0);
};
const noteText = (letter, offset, octave) => letter + SYMBOL[String(offset)] + octave;
const spellNote = (letter, octave, signature, mark) => {
  const offset = writtenOffset(letter, signature, mark);
  return { offset, pc: SEMITONES[letter] + offset, text: noteText(letter, offset, octave) };
};
const model = (key, bass, figure) => {
  const signature = SIGNATURES[key];
  const [, bassLetter, bassMark, bassOctave] = bass.match(/^([A-G])([#b]?)(\d)$/);
  const bassPitch = spellNote(bassLetter, Number(bassOctave), signature, bassMark);
  const numbers = FIGURES[figure];
  const rows = numbers.map((number) => {
    const step = number - 1;
    const index = LETTERS.indexOf(bassLetter) + step;
    const letter = LETTERS[index % 7];
    const octave = Number(bassOctave) + Math.floor(index / 7);
    const pitch = spellNote(letter, octave, signature, '');
    return {
      number,
      note: pitch.text,
      semitones: 12 * (octave - Number(bassOctave)) + pitch.pc - bassPitch.pc,
    };
  });
  const rootNumber = ROOTS[numbers.join(',')];
  const rootRow = rootNumber === 1 ? { note: bassPitch.text, semitones: 0 } : rows.find((row) => row.number === rootNumber);
  const rootLetter = rootRow.note[0];
  const rootOffset = rootRow.note.length === 3 ? (rootRow.note[1] === SHARP ? 1 : rootRow.note[1] === FLAT ? -1 : 0) : 0;
  const rootPc = SEMITONES[rootLetter] + rootOffset;
  const pcs = [((bassPitch.pc - rootPc) % 12 + 12) % 12].concat(rows.map((row) => {
    const letter = row.note[0];
    const offset = row.note.length === 3 ? (row.note[1] === SHARP ? 1 : row.note[1] === FLAT ? -1 : 0) : 0;
    return (SEMITONES[letter] + offset - rootPc + 12) % 12;
  }));
  const deltas = [...new Set(pcs)].sort((a, b) => a - b);
  const table = ['3,5', '3,6', '4,6'].includes(numbers.join(',')) ? TRIAD : SEVENTH;
  return {
    bassNote: bassPitch.text,
    rows,
    topNote: rows[rows.length - 1].note,
    spanSemitones: rows[rows.length - 1].semitones,
    rootNote: rootRow.note,
    chord: rootLetter + rootRow.note.slice(1, -1) + ' ' + (table[deltas.join(',')] || 'altered'),
  };
};

let sweeps = 0;
for (const key of Object.keys(SIGNATURES)) {
  for (const bass of ['C3', 'G3', 'B3', 'F#2', 'Bb2', 'D4']) {
    for (const figure of Object.keys(FIGURES)) {
      const want = model(key, bass, figure);
      const got = run({ key, bass, figure });
      assert.equal(got.bassNote, want.bassNote, `${key}/${bass}/${figure} bass`);
      assert.equal(got.rows.length, want.rows.length, `${key}/${bass}/${figure} intervals`);
      got.rows.forEach((row, index) => {
        assert.equal(row.number, want.rows[index].number, `${key}/${bass}/${figure} interval ${index}`);
        assert.equal(row.name, want.rows[index].note, `${key}/${bass}/${figure} note ${index}`);
        assert.equal(row.semitones, want.rows[index].semitones, `${key}/${bass}/${figure} semitones ${index}`);
      });
      assert.equal(got.topNote, want.topNote, `${key}/${bass}/${figure} top`);
      assert.equal(got.spanSemitones, want.spanSemitones, `${key}/${bass}/${figure} span`);
      assert.equal(got.rootNote, want.rootNote, `${key}/${bass}/${figure} root`);
      assert.equal(got.chord, want.chord, `${key}/${bass}/${figure} chord`);
      sweeps += 1;
    }
  }
}

// ---- The shorthand, read against the published convention -----------------
assert.deepEqual(run({ key: '0', bass: 'B3', figure: '6/5' }).figure, '6/5/3');
assert.deepEqual(run({ key: '0', bass: 'E3', figure: '6' }).figure, '6/3');
assert.deepEqual(run({ key: '0', bass: 'G3', figure: '7' }).figure, '7/5/3');
assert.deepEqual(run({ key: '0', bass: 'D3', figure: '4/3' }).figure, '6/4/3');
assert.deepEqual(run({ key: '0', bass: 'F3', figure: '4/2' }).figure, '6/4/2');
assert.deepEqual(run({ key: '0', bass: 'G3', figure: '6/4' }).figure, '6/4', '6/4 keeps both figures');
assert.equal(run({ key: '0', bass: 'B3', figure: '6/5' }).inversion, 'first inversion');
assert.equal(run({ key: '0', bass: 'D3', figure: '4/3' }).inversion, 'second inversion');
assert.equal(run({ key: '0', bass: 'F3', figure: '4/2' }).inversion, 'third inversion');
assert.equal(run({ key: '0', bass: 'G3', figure: '6/4' }).inversion, 'second inversion');
assert.equal(run({ key: '0', bass: 'G3', figure: '' }).impliedCount, 2, 'an empty figure implies 5/3');

// The classic reading: B-D-F-G over B is G7 in first inversion.
const gSeventh = run({ key: '0', bass: 'B3', figure: '6/5' });
assert.deepEqual(gSeventh.rows.map((row) => row.name), ['D4', 'F4', 'G4']);
assert.equal(gSeventh.chord, 'G dominant seventh');
// The same notes with G in the bass are Em7, not a G chord.
const eSeventh = run({ key: '0', bass: 'G3', figure: '6/5' });
assert.equal(eSeventh.chord, 'E minor seventh');
assert.equal(eSeventh.rootNote, 'E4');
// A seventh chord in every inversion, all G7.
for (const [figure, bass] of [['7', 'G3'], ['6/5', 'B3'], ['4/3', 'D3'], ['4/2', 'F3']]) {
  const chord = run({ key: '0', bass, figure });
  assert.equal(chord.chord, 'G dominant seventh', `${figure} over ${bass}`);
  assert.equal(chord.quality, 'dominant seventh', `${figure} quality`);
}

// Accidentals, the signature's own marks and the plus sign.
assert.equal(run({ key: '-3', bass: 'C3', figure: '7' }).topNote, 'B' + FLAT + '3');
assert.equal(run({ key: '-7', bass: 'D4', figure: '5/6' }).bassNote, 'D' + FLAT + '4', 'the signature flats a written D');
assert.equal(run({ key: '0', bass: 'F#3', figure: '6' }).bassNote, 'F' + SHARP + '3');
assert.equal(run({ key: '0', bass: 'C3', figure: '#6' }).figure, SHARP + '6/3');
assert.equal(run({ key: '0', bass: 'C3', figure: 'b6' }).topNote, 'A' + FLAT + '3');
assert.equal(run({ key: '3', bass: 'A2', figure: '+4' }).topNote, 'D' + SHARP + '3', 'a plus raises the signed note');
assert.equal(run({ key: '-1', bass: 'F2', figure: 'n4' }).topNote, 'B2', 'a natural cancels the flat');
assert.equal(run({ key: '0', bass: 'C3', figure: '#' }).rows[0].name, 'E' + SHARP + '3', 'a bare accidental applies to the third');
assert.equal(run({ key: '0', bass: 'C3', figure: '#' }).rows[0].number, 3);
// A chromatic sixth is named as altered, never as a wrong major chord.
const altered = run({ key: '0', bass: 'C3', figure: '#6' });
assert.equal(altered.quality, 'altered');
assert.equal(altered.chord, 'A' + SHARP + ' altered');
// A figure outside the seven standard shapes lists its notes and names no chord.
const custom = run({ key: '0', bass: 'G3', figure: '5/3/8' });
assert.equal(custom.standard, false);
assert.equal(custom.chord, '');
assert.equal(custom.inversion, '');
assert.equal(custom.rows.length, 3);

// ---- Refusals name the field and the rule ---------------------------------
const bassMessage = 'Bass note must be a letter A to G, an optional ' + SHARP + ' or ' + FLAT + ', and an octave 0 to 8, such as C3 or F' + SHARP + '2.';
const figureMessage = 'Figures are interval numbers, written with an optional accidental before the number: ' + SHARP + '6, 6/5, 4/3.';
assert.equal(failure({ key: '8', bass: 'C3', figure: '5/3' }), 'Choose a key signature from the list.');
assert.equal(failure({ key: '', bass: 'C3', figure: '5/3' }), 'Choose a key signature from the list.');
assert.equal(failure({ key: '0', bass: '', figure: '5/3' }), 'Bass note is required.');
assert.equal(failure({ key: '0', bass: 'H3', figure: '5/3' }), bassMessage);
assert.equal(failure({ key: '0', bass: 'C', figure: '5/3' }), bassMessage);
assert.equal(failure({ key: '0', bass: 'C9', figure: '5/3' }), bassMessage);
assert.equal(failure({ key: '0', bass: 'C3.5', figure: '5/3' }), bassMessage);
assert.equal(failure({ key: '0', bass: 'C3', figure: '10' }), 'Interval 10 is beyond the ninth; this tool reads figures from 1 to 9.');
assert.equal(failure({ key: '0', bass: 'C3', figure: '0' }), 'Figures are interval numbers from 1 to 9: 6/5, 4/3, 7.');
assert.equal(failure({ key: '0', bass: 'C3', figure: '5/5' }), 'The same interval cannot appear twice in one figure.');
assert.equal(failure({ key: '0', bass: 'C3', figure: '6#' }), figureMessage);
assert.equal(failure({ key: '0', bass: 'C3', figure: 'six' }), figureMessage);
assert.equal(failure({ key: '0', bass: 'C3', figure: '##6' }), 'Write one accidental before a figure: ' + SHARP + '6, not 6' + SHARP + '.');
assert.equal(failure({ key: '0', bass: 'C3', figure: '#/b' }), 'Only one accidental may stand on its own in a figure.');
// The key signature is checked before the bass note.
assert.equal(failure({ key: 'x', bass: '', figure: '5/3' }), 'Choose a key signature from the list.');

// ---- Page contract --------------------------------------------------------
assert.ok(!/https?:\/\//.test(html), 'page references an external URL');
assert.ok(!/localStorage|sessionStorage|indexedDB|fetch\(|XMLHttpRequest|WebSocket/.test(html),
  'page uses storage or network APIs');
assert.ok(!/\son[a-z]+\s*=/i.test(html.replace(/<script[\s\S]*?<\/script>/g, '')), 'page uses inline event handlers');
assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(html), 'page injects markup strings');
assert.ok(!/\beval\(|new Function/.test(html), 'page evaluates strings');
assert.equal((html.match(/<script(?![^>]*\bsrc=)[^>]*>/g) || []).length, 1, 'exactly one inline script');
assert.ok(/<form id="fb-form"/.test(html), 'page has a form');
assert.ok(/type="submit"/.test(html), 'page has a submit button');
assert.ok(/type="button" id="reset"/.test(html), 'page has an explicit reset button');
assert.ok(/role="alert"/.test(html), 'errors are announced as alerts');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/<html lang=/.test(html) && /name="viewport"/.test(html), 'page has language and viewport');
assert.ok(/<h1>Figured Bass Realizer<\/h1>/.test(html), 'page has its heading');
assert.ok(/name="description"/.test(html), 'page has a description');
assert.ok(/min-height:44px/.test(html), 'controls keep a 44 px target');
assert.ok(/\[hidden\]\{display:none!important\}/.test(html), 'hidden panels really hide');
assert.ok(/<\/html>\s*$/.test(html), 'page is complete');
for (const control of ['key', 'bass', 'figure']) {
  assert.ok(new RegExp(`<label for="${control}">`).test(html), `${control} is labelled`);
  assert.ok(new RegExp(`id="${control}"[^>]*aria-describedby=`).test(html), `${control} has a help text`);
}
const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'no duplicate element ids');
for (const target of [...html.matchAll(/<label for="([^"]+)"/g)].map((match) => match[1])) {
  assert.ok(ids.includes(target), `label target ${target} exists`);
}
// The key picker is built from the core, so the two cannot drift apart.
assert.equal((html.match(/<option value="(-?[0-9])"/g) || []).length, 0, 'the picker holds no duplicated table');
assert.ok(/Object\.keys\(FiguredBassCore\.KEYS\)/.test(html), 'the picker iterates the core keys');
assert.ok(/replaceChildren\(fragment\)/.test(html), 'the picker is rebuilt from the core');
assert.ok(!/value="G3"|value="C3"/.test(html.match(/<input id="bass"[^>]*>/)[0]), 'the default bass is the documented example');

// ---- Catalog record and its cases ----------------------------------------
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Figured Bass Realizer');
assert.equal(record.category, 'Music');
assert.equal(record.subcategory, 'Notation & Engraving');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.ok(record.tags.includes('figured-bass') && record.tags.includes('basso-continuo'), 'record tags');
assert.ok(record.aliases.some((alias) => /Thoroughbass Decoder/.test(alias)), 'record alias');
assert.ok(record.guidance.length < 500, 'guidance stays a banner');
assert.ok(/intervals above the bass/.test(record.method), 'method states what the figures name');
assert.ok(/no storage, uploads or network access/.test(record.method), 'method documents local limits');
assert.equal(record.sources.length, 2, 'two sources');
for (const source of record.sources) {
  assert.ok(source.title && /^https:\/\//.test(source.url), 'source has a title and URL');
}
assert.ok(record.sources.some((source) => /Wikipedia/.test(source.title)), 'the encyclopedic source is cited');
assert.ok(record.sources.some((source) => /Open Music Theory/.test(source.title)), 'the textbook source is cited');
assert.equal(record.testCases.length, 26, 'catalog case count');
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(kinds('golden'), 8, 'eight golden cases');
assert.equal(kinds('boundary'), 8, 'eight boundary cases');
assert.equal(kinds('validation'), 10, 'ten validation cases');

let checked = 0;
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    checked += 1;
    continue;
  }
  const actual = run(testCase.input);
  assert.ok(Object.keys(testCase.expected).length >= 5, `${testCase.name} pins enough fields`);
  for (const [key, value] of Object.entries(testCase.expected)) {
    assert.equal(actual[key], value, `${testCase.name}.${key}`);
    checked += 1;
  }
}

// Every record case must also agree with the independent model.
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') continue;
  const figures = Object.keys(FIGURES);
  if (!figures.includes(testCase.input.figure)) continue;
  const want = model(testCase.input.key, testCase.input.bass, testCase.input.figure);
  assert.equal(want.chord, run(testCase.input).chord, `${testCase.name} matches the model`);
}

console.log('figured-bass-realizer: all checks passed ('
  + record.testCases.length + ' catalog cases, ' + checked + ' expected fields, '
  + sweeps + ' model comparisons)');
