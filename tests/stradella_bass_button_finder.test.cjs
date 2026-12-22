/* Regression checks for the Stradella bass button finder: the shipped catalog cases,
   an independent circle-of-fifths model over all seventy-two root and row pairs, letter
   spelling and chord-tone pitch classes, the column table, the refusals and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'stradella-bass-button-finder';
const pagePath = path.join(root, 'frontend/tools', slug, 'index.html');
const html = fs.readFileSync(pagePath, 'utf8');
const startMark = '/* stradella-core:start */';
const endMark = '/* stradella-core:end */';
const start = html.indexOf(startMark);
const end = html.indexOf(endMark);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMark.length);
assert.ok(!/document\.|window\.|localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = StradellaCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.category, 'Music');
assert.equal(record.subcategory, 'Reference');
assert.equal(record.sources.length, 1, 'the layout follows one published reference');
assert.match(record.sources[0].url, /^https:\/\/en\.wikipedia\.org\/wiki\/Stradella_bass_system$/);
assert.ok(record.sources[0].title.length > 80, 'the citation names what it supports');
assert.ok(record.method.length > 1200 && record.method.length < 2400, 'method is a full explanation');
assert.ok(record.guidance.length > 80 && record.guidance.length < 500, 'guidance fits the banner');
assert.ok(record.testCases.filter((one) => one.kind === 'golden').length >= 5);
assert.ok(record.testCases.filter((one) => one.kind === 'boundary').length >= 3);
assert.ok(record.testCases.filter((one) => one.kind === 'validation').length >= 8);
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'one record for the slug');
assert.equal(catalog.tools.filter((tool) => tool.name === record.name).length, 1, 'one record for the name');

// No other record claims the name, an alias or a distinctive tag.
for (const other of catalog.tools) {
  if (other.slug === slug) continue;
  assert.notEqual(other.name.toLowerCase(), record.name.toLowerCase(), 'name is unique: ' + other.slug);
  const aliases = (other.aliases || []).map((value) => value.toLowerCase());
  for (const alias of record.aliases) {
    assert.ok(!aliases.includes(alias.toLowerCase()), 'alias is unique: ' + alias + ' in ' + other.slug);
  }
  for (const tag of ['stradella', 'bass-buttons', 'accordion']) {
    assert.ok(!(other.tags || []).includes(tag), tag + ' tag is unique: ' + other.slug);
  }
}

const failure = (input) => {
  try {
    C.calculate(input);
  } catch (error) {
    return error.message;
  }
  return null;
};

// ---- Library surface.
assert.deepEqual(Array.from(C.FIELDS), ['root', 'row']);
assert.equal(C.roots.length, 12, 'twelve columns');
assert.equal(C.rows.length, 6, 'six rows');
assert.deepEqual(Array.from(C.rows.map((row) => row.id)),
  ['counterbass', 'fundamental', 'major', 'minor', 'seventh', 'diminished']);
assert.deepEqual(Array.from(C.roots.map((row) => row.pc)).slice(0, 6), [0, 7, 2, 9, 4, 11]);
assert.equal(C.DEFAULTS.root, 'C');
assert.equal(C.DEFAULTS.row, 'major');

// The columns run in fifths: each root is seven semitones above the one before it.
for (let i = 0; i < C.roots.length; i += 1) {
  const next = C.roots[(i + 1) % C.roots.length];
  assert.equal((C.roots[i].pc + 7) % 12, next.pc, 'column ' + i + ' is a fifth below the next');
}
assert.equal(new Set(C.roots.map((row) => row.pc)).size, 12, 'every pitch class has a column');

// ---- Catalog cases replay through the core.
for (const testCase of record.testCases) {
  if (testCase.expectedError !== undefined) {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const result = JSON.parse(JSON.stringify(C.calculate(testCase.input)));
  for (const [key, value] of Object.entries(testCase.expected)) {
    assert.equal(result[key], value, testCase.name + ': ' + key);
  }
}

// ---- Independent model: pitch classes, letter spelling and column arithmetic.
const LETTER_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const ROW_INTERVALS = {
  counterbass: [4],
  fundamental: [0],
  major: [0, 4, 7],
  minor: [0, 3, 7],
  seventh: [0, 4, 7, 10],
  diminished: [0, 3, 6, 9]
};
const ROW_NAMES = {
  counterbass: 'Counterbass note',
  fundamental: 'Fundamental bass note',
  major: 'Major chord',
  minor: 'Minor chord',
  seventh: 'Dominant seventh chord',
  diminished: 'Diminished seventh chord'
};
const pitchOf = (name) => {
  const letter = LETTERS.indexOf(name.charAt(0));
  assert.ok(letter > -1, 'a spelled tone starts with a letter: ' + name);
  let accidental = 0;
  for (const mark of name.slice(1)) {
    if (mark === '♯') accidental += 1;
    else if (mark === '♭') accidental -= 1;
    else assert.fail('unexpected accidental in ' + name);
  }
  assert.ok(Math.abs(accidental) <= 2, 'no triple accidentals: ' + name);
  return { letter, pitchClass: ((LETTER_PC[name.charAt(0)] + accidental) % 12 + 12) % 12 };
};

const columnTextFor = (index) => {
  if (index === 0) return 'the C column itself';
  const up = index;
  const down = 12 - index;
  return up + (up === 1 ? ' fifth' : ' fifths') + ' above C (' + down + ' the other way)';
};

let checked = 0;
for (const rootEntry of C.roots) {
  const columnIndex = C.roots.indexOf(rootEntry);
  const fifthsUp = (rootEntry.pc * 7) % 12;
  assert.equal(columnIndex, fifthsUp, 'column index is the fifths distance from C: ' + rootEntry.name);
  for (const row of C.rows) {
    const result = C.calculate({ root: rootEntry.name, row: row.id });
    const intervals = ROW_INTERVALS[row.id];
    assert.equal(result.rowNumber, C.rows.indexOf(row) + 1, 'row number: ' + rootEntry.name + ' ' + row.id);
    assert.equal(result.rowName, ROW_NAMES[row.id], 'row name: ' + row.id);
    assert.equal(result.rowCount, 6, 'six rows');
    assert.equal(result.columnIndex, columnIndex, 'column index: ' + rootEntry.name);
    assert.equal(result.columnRoot, rootEntry.name, 'column root: ' + rootEntry.name);
    assert.equal(result.columnText, columnTextFor(columnIndex), 'column wording: ' + rootEntry.name);
    assert.equal(result.sub, 'column ' + (columnIndex + 1) + ' of 12 · row ' + (C.rows.indexOf(row) + 1) + ' of 6',
      'the sub line counts the column and the row');
    assert.equal(result.tones.length, intervals.length, 'one tone per interval');
    assert.equal(result.tonesText, result.tones.join(' · '), 'tones are joined for display');
    assert.equal(result.omitsFifth, row.id === 'seventh' || row.id === 'diminished', 'only the seventh rows omit the fifth');
    for (let index = 0; index < intervals.length; index += 1) {
      const tone = pitchOf(result.tones[index]);
      assert.equal(tone.pitchClass, (rootEntry.pc + intervals[index]) % 12,
        'pitch class of ' + result.tones[index] + ' over ' + rootEntry.name + ' in ' + row.id);
      if (intervals.length > 1) {
        assert.equal(tone.letter, (rootEntry.letter + 2 * index) % 7,
          'the tones climb by letter: ' + result.tonesText);
      }
    }
    if (result.omitsFifth) {
      assert.equal(result.buttonText, [result.tones[0], result.tones[1], result.tones[3]].join(' · '),
        'the button sounds root, third and seventh');
      assert.equal(result.tones.length, 4, 'the full chord is still shown');
    } else {
      assert.equal(result.buttonText, result.tonesText, 'the button sounds the whole chord');
    }
    assert.equal(result.columnButtons.length, 6, 'the column lists six buttons');
    const selected = result.columnButtons.filter((button) => button.selected);
    assert.equal(selected.length, 1, 'exactly one button is marked');
    assert.equal(selected[0].id, row.id, 'the marked button is the requested row');
    result.columnButtons.forEach((button, index) => {
      assert.equal(button.id, C.rows[index].id, 'the column lists the rows in order');
      assert.equal(button.name, C.rows[index].short, 'the column names each row');
      const same = C.calculate({ root: rootEntry.name, row: button.id });
      assert.equal(button.tonesText, same.tonesText, 'the column row agrees with its own calculation');
    });
    checked += 1;
  }
}
assert.equal(checked, 72, 'every root and row pair is modelled');

// ---- The button labels follow the row.
assert.equal(C.calculate({ root: 'G', row: 'counterbass' }).buttonLabel, 'B');
assert.equal(C.calculate({ root: 'G', row: 'fundamental' }).buttonLabel, 'G');
assert.equal(C.calculate({ root: 'G', row: 'major' }).buttonLabel, 'G major');
assert.equal(C.calculate({ root: 'G', row: 'minor' }).buttonLabel, 'G minor');
assert.equal(C.calculate({ root: 'G', row: 'seventh' }).buttonLabel, 'G7');
assert.equal(C.calculate({ root: 'G', row: 'diminished' }).buttonLabel, 'Gdim7');

// ---- The counterbass is always the major third of the column, spelled as the major chord's third.
for (const rootEntry of C.roots) {
  const bass = C.calculate({ root: rootEntry.name, row: 'counterbass' }).tonesText;
  const major = C.calculate({ root: rootEntry.name, row: 'major' }).tones;
  assert.equal(bass, major[1], 'counterbass is the third of the major chord: ' + rootEntry.name);
}

// ---- Spelling: flat keys keep their letters and a diminished seventh can need a double flat.
assert.equal(C.calculate({ root: 'C', row: 'diminished' }).tonesText, 'C · E♭ · G♭ · B♭♭');
assert.equal(C.calculate({ root: 'D♭', row: 'diminished' }).tonesText, 'D♭ · F♭ · A♭♭ · C♭♭');
assert.equal(C.calculate({ root: 'A♭', row: 'diminished' }).tonesText, 'A♭ · C♭ · E♭♭ · G♭♭');
assert.equal(C.calculate({ root: 'A', row: 'diminished' }).tonesText, 'A · C · E♭ · G♭');
assert.equal(C.calculate({ root: 'E♭', row: 'seventh' }).tonesText, 'E♭ · G · B♭ · D♭');
assert.equal(C.calculate({ root: 'B♭', row: 'minor' }).tonesText, 'B♭ · D♭ · F');
assert.equal(C.calculate({ root: 'F♯', row: 'major' }).tonesText, 'F♯ · A♯ · C♯');

// ---- Enharmonic and case forms resolve to the listed columns.
assert.equal(C.calculate({ root: 'G♭', row: 'major' }).buttonLabel, 'F♯ major', 'G flat is the F sharp column');
assert.equal(C.calculate({ root: 'C♯', row: 'major' }).buttonLabel, 'D♭ major', 'C sharp is the D flat column');
assert.equal(C.calculate({ root: ' f# ', row: 'major' }).buttonLabel, 'F♯ major', 'surrounding spaces are trimmed');
assert.equal(C.calculate({ root: 'db', row: 'major' }).buttonLabel, 'D♭ major', 'a lower-case spelling is read as its note');
assert.equal(C.calculate({ root: 'c', row: 'seventh' }).buttonLabel, 'C7');
assert.ok(failure({ root: 'C', row: 'major' }) === null, 'the default pair is accepted');
assert.equal(C.calculate({}).buttonLabel, 'C major', 'no input falls back to the defaults');

// ---- Refusals.
assert.equal(failure({ root: '', row: 'major' }), 'Choose the root of the note or chord.');
assert.equal(failure({ root: '   ', row: 'major' }), 'Choose the root of the note or chord.');
assert.equal(failure({ root: 'H', row: 'major' }), 'Choose one of the twelve bass notes.');
assert.equal(failure({ root: 'C♯♯', row: 'major' }), 'Choose one of the twelve bass notes.');
assert.equal(failure({ root: 'Cmaj7', row: 'major' }), 'Choose one of the twelve bass notes.');
assert.equal(failure({ root: 'C', row: '' }), 'Choose a button row.');
assert.equal(failure({ root: 'C', row: '  ' }), 'Choose a button row.');
assert.equal(failure({ root: 'C', row: 'Major' }), 'Choose one of the six button rows.');
assert.equal(failure({ root: 'C', row: 'bass' }), 'Choose one of the six button rows.');
assert.equal(failure({ root: 'C', row: '3' }), 'Choose one of the six button rows.');

// ---- Page contract.
assert.ok(/<main>/.test(html), 'the page keeps the shared main element');
const inline = html.match(/<script(?![^>]*\bsrc=)[^>]*>/g) || [];
assert.equal(inline.length, 1, 'exactly one inline script');
const markup = html.replace(/<script[\s\S]*?<\/script>/g, '');
assert.ok(!/<\w+[^>]*\son[a-z]+\s*=/i.test(markup), 'no inline event handlers');
assert.ok(!/\b(?:fetch|XMLHttpRequest|localStorage|sessionStorage)\b/.test(markup), 'no network or storage calls');
assert.ok(!/https?:\/\//.test(markup), 'the page loads nothing off-site');
for (const id of ['root', 'row', 'stradella-form', 'out', 'column', 'err', 'reset']) {
  assert.ok(html.includes('id="' + id + '"'), 'control ' + id + ' is present');
}
for (const id of ['root', 'row']) {
  assert.ok(new RegExp('<label[^>]*\\bfor="' + id + '"').test(html), 'label for ' + id);
}
const ids = (html.match(/\bid="[^"]+"/g) || []).map((value) => value.slice(4, -1));
assert.equal(new Set(ids).size, ids.length, 'every id is unique');
assert.ok(html.includes('aria-live="polite"'), 'the result region announces changes');
assert.ok(/circle of fifths/i.test(html), 'the page states the model it uses');
assert.ok(/counterbass/i.test(html), 'the page explains the counterbass row');
assert.ok(/diminished/i.test(html), 'the page explains the diminished row');
// The selects are built from the core's own tables, so the markup carries no options.
assert.ok(!/<option\b/.test(markup), 'the option lists are generated from the core');
assert.ok(/StradellaCore\.roots\.forEach/.test(html), 'the root select is filled from the core');
assert.ok(/StradellaCore\.rows\.forEach/.test(html), 'the row select is filled from the core');
for (const key of ['root', 'row']) {
  assert.ok(new RegExp('els\\.' + key + '\\.value = StradellaCore\\.DEFAULTS\\.' + key).test(html),
    'the page starts on the core default ' + key);
}
const defaultPair = C.calculate({ root: C.DEFAULTS.root, row: C.DEFAULTS.row });
assert.ok(defaultPair.columnButtons.some((button) => button.selected), 'the default pair marks a button');
assert.ok(failure({ root: C.DEFAULTS.root, row: C.DEFAULTS.row }) === null, 'the defaults are valid');

function markdownSafe(text) { return text; }

// The generated set carries the page and the record.
assert.ok(fs.existsSync(path.join(root, 'frontend/assets/tool-meta', slug + '.json')), 'generated meta exists');
assert.equal(catalog.tools.length, 3149, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2887, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Music').length, 79, 'Music count');

console.log('stradella-bass-button: ' + record.testCases.length + ' catalog cases, ' + checked +
  ' modelled root and row pairs, spelling, column and refusal checks passed');
