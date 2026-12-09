/* Negative harmony mapper: the tonic-dominant axis, the mirrored spelling, the
   chord naming, every catalog case, the refusals and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'negative-harmony-mapper';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* negative-harmony-core:start */';
const endMarker = '/* negative-harmony-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = {Math, JSON, Number, String, Array, Object, isFinite, isNaN};
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nthis.C = NegativeHarmonyCore;', sandbox);
const C = sandbox.C;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const SHARP = '\u266f';
const FLAT = '\u266d';
const SHARPS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

const run = (overrides) => C.calculate(Object.assign({key: 'C major', notes: 'C E G'}, overrides || {}));
const failure = (overrides) => {
  try {
    run(overrides);
  } catch (error) {
    return error.message;
  }
  return 'no error';
};
const near = (actual, expected, tolerance, label) => {
  assert.ok(Math.abs(actual - expected) <= tolerance, (label || 'value') + ': ' + actual + ' is not ' + expected);
};
const plain = (value) => JSON.parse(JSON.stringify(value));

// ---- The default C major triad mirrors onto the tonic-dominant axis.
const def = run();
assert.equal(def.keyId, 'C major');
assert.equal(def.tonicPc, 0);
near(def.axisPc, 3.5, 1e-12, 'axis');
assert.equal(def.axisText, 'midway between C and G, 3.5 semitones above C');
assert.equal(def.pairText, 'C E G \u2192 G E' + FLAT + ' C');
assert.equal(def.toneText, 'G E' + FLAT + ' C');
assert.equal(def.headline, 'Cm');
assert.equal(def.chordSymbol, 'Cm');
assert.equal(def.chordName, 'C minor triad');
assert.equal(def.chord.quality, 'm');
assert.deepEqual(plain(def.tones), ['G', 'E' + FLAT, 'C']);
assert.equal(def.table.length, 12, 'the whole chromatic circle is mapped');
assert.deepEqual(plain(def.table[0]), {fromPc: 0, fromName: 'C', toPc: 7, toName: 'G'});
assert.deepEqual(plain(def.table[1]), {fromPc: 1, fromName: 'D' + FLAT, toPc: 6,
  toName: 'G' + FLAT});

// ---- The axis is a mirror: fixed-point pairs swap back and every pitch returns.
const axisPair = run({notes: 'Eb'});
assert.equal(axisPair.toneText, 'E');
assert.equal(axisPair.headline, 'E');
assert.equal(axisPair.chordSymbol, null, 'a single note is not a chord');
assert.equal(axisPair.chordName, 'no named chord');
assert.equal(run({notes: 'E'}).toneText, 'E' + FLAT);

let involutions = 0;
let tonicToDominant = 0;
for (const key of C.KEYS) {
  const mapped = new Set();
  for (let pc = 0; pc < 12; pc++) {
    const once = C.mapPc(key, pc);
    mapped.add(once);
    assert.equal(C.mapPc(key, once), pc, key.id + ' pc ' + pc + ' mirrors back');
    involutions++;
  }
  assert.equal(mapped.size, 12, key.id + ' maps every pitch class');
  assert.equal(C.mapPc(key, key.tonic), (key.tonic + 7) % 12, key.id + ' sends the tonic to the dominant');
  tonicToDominant++;
}
assert.equal(involutions, 26 * 12, 'every key and pitch class was checked');
assert.equal(tonicToDominant, 26, 'every key was checked');

// ---- Spelling follows the mirrored letters and stays readable.
const spelled = {
  'C': 'G', 'C#': 'G' + FLAT, 'D': 'F', 'D#': 'E', 'E': 'E' + FLAT,
  'F': 'D', 'F#': 'D' + FLAT, 'G': 'C', 'G#': 'B', 'A': 'B' + FLAT,
  'A#': 'A', 'B': 'A' + FLAT
};
for (const [note, want] of Object.entries(spelled)) {
  assert.equal(run({notes: note}).toneText, want, 'C major mirror of ' + note);
}
for (const key of C.KEYS) {
  for (const note of SHARPS) {
    const tone = run({key: key.id, notes: note}).toneText;
    const letterPart = tone.split('/')[0];
    assert.ok(/^[A-G]/.test(letterPart), key.id + ' ' + note + ' spells a letter');
    assert.ok(!/[A-G][^A-G]*[A-G]/.test(letterPart), key.id + ' ' + note + ' keeps one letter per note');
    const marks = (tone.match(/[\u266f\u266d]/g) || []).length;
    assert.ok(marks <= 2 || tone.includes('/'), key.id + ' ' + note + ' stays within a double accidental');
  }
}

// ---- Triads, sus and symmetric sevenths flip the way the reflection implies.
const flips = [
  ['major triad', [0, 4, 7], 'm'],
  ['minor triad', [0, 3, 7], ''],
  ['diminished triad', [0, 3, 6], 'dim'],
  ['augmented triad', [0, 4, 8], 'aug'],
  ['suspended fourth', [0, 5, 7], 'sus4'],
  ['major seventh', [0, 4, 7, 11], 'maj7'],
  ['diminished seventh', [0, 3, 6, 9], 'dim7']
];
const templateIntervals = new Map(plain(C.TEMPLATES).map((item) => [item.symbol, item.intervals]));
let flipChecks = 0;
let labelChecks = 0;
for (const key of C.KEYS) {
  for (let pc = 0; pc < 12; pc++) {
    for (const template of C.TEMPLATES) {
      const notes = template.intervals.map((interval) => SHARPS[(pc + interval) % 12]).join(' ');
      const result = run({key: key.id, notes: notes});
      const mapped = plain(result.notes.map((note) => note.toPc)).sort((a, b) => a - b);
      assert.deepEqual(mapped, Array.from(new Set(mapped)), key.id + ' ' + notes + ' dedupes');
      if (result.chord.matched) {
        const root = result.chord.rootPc;
        const intervals = plain(mapped.map((value) => ((value - root) % 12 + 12) % 12)).sort((a, b) => a - b);
        assert.deepEqual(intervals, templateIntervals.get(result.chord.quality),
          key.id + ' ' + notes + ': the name matches the intervals it spells');
        assert.equal(result.chordSymbol, result.chord.rootName + result.chord.quality, 'symbol is root plus quality');
        labelChecks++;
      }
    }
    for (const [, intervals, want] of flips) {
      const notes = intervals.map((interval) => SHARPS[(pc + interval) % 12]).join(' ');
      const result = run({key: key.id, notes: notes});
      assert.equal(result.chord.quality, want, key.id + ' root ' + pc + ' -> ' + want);
      flipChecks++;
    }
  }
}
assert.equal(flipChecks, 26 * 12 * flips.length, 'every key, root and symmetric quality was checked');
assert.ok(labelChecks > 3000, 'every named chord was checked against its template');

// ---- A chord with no template is reported without a name.
const cluster = run({notes: 'C D E F G A B'});
assert.equal(cluster.chordSymbol, null);
assert.equal(cluster.chordName, 'no named chord');
assert.equal(cluster.headline, cluster.toneText);

// ---- Parsing: letters, accidentals, octaves, MIDI numbers and duplicates.
assert.equal(C.parseNote('C4').pc, 0);
assert.equal(C.parseNote('60').pc, 0);
assert.equal(C.parseNote('b3').pc, 11);
assert.equal(C.parseNote(' eb ').pc, 3);
assert.equal(C.parseNote('128'), null);
assert.equal(C.parseNote('C##'), null);
assert.equal(C.parseNote('H'), null);
assert.equal(C.parseNote(''), null);
assert.equal(run({notes: 'C B#'}).notes.length, 1, 'enharmonic duplicates collapse to one pitch');
assert.equal(run({notes: '60 64 67'}).headline, 'Cm', 'MIDI numbers name the same chord');
assert.equal(run({notes: 'c e g'}).headline, 'Cm', 'lowercase letters are accepted');
assert.equal(run({notes: 'C4 E4 G4'}).headline, 'Cm', 'octave numbers do not change the mapping');

// ---- Refusals name the field and the rule.
assert.equal(failure({notes: ''}), 'Enter at least one note, such as C, E or G.');
assert.equal(failure({notes: '  '}), 'Enter at least one note, such as C, E or G.');
assert.equal(failure({key: ''}), 'Choose a key from the list.');
assert.equal(failure({key: 'H major'}), 'Choose a key from the list.');
assert.equal(failure({key: 'c major'}), 'Choose a key from the list.');
assert.equal(failure({notes: 'H'}), 'Enter notes as letters A to G with an optional # or b, or as MIDI numbers from 0 to 127.');
assert.equal(failure({notes: '128'}), 'Enter notes as letters A to G with an optional # or b, or as MIDI numbers from 0 to 127.');
assert.equal(failure({notes: 'C/E'}), 'Enter notes as letters A to G with an optional # or b, or as MIDI numbers from 0 to 127.');
assert.equal(failure({notes: 'C C C C C C C C C C C C C'}), 'Enter at most 12 notes.');

// ---- Catalog record: counts, cases and metadata.
assert.equal(catalog.tools.length, 2831, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2570, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Music').length, 70, 'Music count');
assert.equal(record.category, 'Music');
assert.equal(record.subcategory, 'Analysis & validation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.method.length > 900, 'method documents the axis, the naming and the limits');
assert.ok(/tonic-dominant|tonic and the dominant/i.test(record.method), 'method names the axis');
assert.equal(record.sources.length, 2, 'two published sources');
for (const source of record.sources) {
  assert.ok(source.title.length > 40, 'source has a descriptive title');
  assert.ok(/^https:\/\//.test(source.url), 'source URL is absolute');
}
assert.equal(record.sources[0].url, 'https://en.wikipedia.org/wiki/Negative_harmony');
assert.equal(record.sources[1].url, 'https://en.wikipedia.org/wiki/Inversion_(music)');
assert.ok(record.tags.length === new Set(record.tags).size, 'tags are internally unique');
assert.ok(record.aliases.length === new Set(record.aliases).size, 'aliases are internally unique');

// ---- This record's slug, name and aliases must not be shared with another record.
const mine = new Set([record.slug, record.name, ...record.aliases].map((value) => value.toLowerCase()));
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  for (const value of [tool.slug, tool.name, ...(tool.aliases || [])]) {
    assert.ok(!mine.has(value.toLowerCase()), 'name or alias collides with another record: ' + value);
  }
}

const kinds = record.testCases.reduce((acc, item) => {
  acc[item.kind] = (acc[item.kind] || 0) + 1;
  return acc;
}, {});
assert.deepEqual(kinds, {golden: 9, boundary: 10, validation: 17});

for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const actual = C.calculate(testCase.input);
  for (const [key, want] of Object.entries(testCase.expected)) {
    if (typeof want === 'number') {
      near(actual[key], want, 1e-9, testCase.name + ' ' + key);
    } else if (Array.isArray(want)) {
      assert.deepEqual(plain(actual[key]), want, testCase.name + ' ' + key);
    } else {
      assert.equal(actual[key], want, testCase.name + ' ' + key);
    }
  }
}

// ---- The page keeps its single inline script, ARIA output and labelled fields.
assert.ok(html.includes('id="out" aria-live="polite"'), 'result region is announced');
assert.ok(html.includes('role="alert" aria-live="polite"'), 'error region is announced');
assert.equal((html.match(/<script(?![^>]*src=)/g) || []).length, 1, 'one inline script');
assert.ok(html.includes('color:var(--on-accent,#fff)'), 'primary button uses the on-accent token');
assert.ok(html.includes('for="in-key"') && html.includes('for="in-notes"'), 'both controls are labelled');
assert.ok(!/https?:\/\//.test(html), 'no external request from the page');
assert.ok(!/<a [^>]*href="\/tools\//.test(html), 'no hand-written tool links');

console.log('negative harmony mapper: ok');
