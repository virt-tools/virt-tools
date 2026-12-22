/* ABC notation transposer: core contract, published key and tune anchors,
   an independent model over seeded tunes, refusals, catalog replay and the
   page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'abc-notation-transposer';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* abc-core:start */';
const endMarker = '/* abc-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = AbcTransposeCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.build(input));
const failure = (input) => {
  try { C.build(input); } catch (error) { return { message: error.message, field: error.field }; }
  return null;
};
const failMessage = (input) => {
  const f = failure(input);
  return f ? f.message : null;
};
const failField = (input) => {
  const f = failure(input);
  return f ? f.field : null;
};
const tune = (title, meter, unit, key, body) =>
  'X:1\nT:' + title + '\nM:' + meter + '\nL:' + unit + '\nK:' + key + '\n' + body + '\n';

// ---- Exported contract.
assert.equal(C.MIN_SEMITONES, -24);
assert.equal(C.MAX_SEMITONES, 24);
assert.equal(C.MAX_TEXT, 40000);
assert.deepEqual(plain(C.DEFAULTS), {
  text: 'X:1\nT:The Legacy Jig\nM:6/8\nL:1/8\nR:jig\nK:G\n' +
    'GFG BAB | gfg gab | GFG BAB | d2A AFD |\n' +
    'GFG BAB | gfg gab | age edB |1 dBA AFD :|2 dBA ABd |:\n' +
    'efe edB | dBA ABd | efe edB | gdB ABd |\n' +
    'efe edB | d2d def | gfe edB |1 dBA ABd :|2 dBA AFD |]\n',
  semitones: 2
});
assert.deepEqual(Object.keys(C.MODES).sort(), ['dorian', 'locrian', 'lydian', 'major', 'minor', 'mixolydian', 'phrygian']);
assert.equal(C.bigLabel(0), 'No transposition');
assert.equal(C.bigLabel(1), 'Up a minor 2nd');
assert.equal(C.bigLabel(2), 'Up a major 2nd');
assert.equal(C.bigLabel(-3), 'Down a minor 3rd');
assert.equal(C.bigLabel(6), 'Up a tritone');
assert.equal(C.bigLabel(12), 'Up an octave');
assert.equal(C.bigLabel(13), 'Up an octave + minor 2nd');
assert.equal(C.bigLabel(24), 'Up 2 octaves');
assert.equal(C.bigLabel(-24), 'Down 2 octaves');
assert.equal(C.intervalLabel(2), 'Transposed up a major 2nd');
assert.equal(C.intervalLabel(-12), 'Transposed down an octave');
assert.equal(C.intervalLabel(0), 'No transposition');
assert.equal(C.parseSemitones(' 3 '), 3);
assert.equal(C.parseSemitones('+4'), 4);
assert.equal(C.parseSemitones('-0'), 0);
assert.equal(Object.is(C.parseSemitones('-0'), 0), true, '-0 is normalised to 0');
for (const [bad, message] of [
  [1.5, 'Semitones must be a whole number between -24 and 24.'],
  [25, 'Semitones must be a whole number between -24 and 24.'],
  [-25, 'Semitones must be a whole number between -24 and 24.'],
  [Infinity, 'Semitones must be a whole number between -24 and 24.'],
  [Number.NaN, 'Semitones must be a whole number between -24 and 24.'],
  ['1.5', 'Semitones must be a whole number between -24 and 24; "1.5" is not.'],
  ['two', 'Semitones must be a whole number between -24 and 24; "two" is not.'],
  ['', 'Semitones is empty; enter a whole number between -24 and 24.'],
  ['  ', 'Semitones is empty; enter a whole number between -24 and 24.']
]) {
  assert.equal(failMessage({ text: tune('X', '4/4', '1/4', 'C', 'CD|'), semitones: bad }), message,
    'semitones refusal: ' + String(bad));
}

// ---- Published key table from the abc standard 2.1 (C major root, all spellings).
const C_SPELLINGS = {
  '-12': 'C', '-11': 'Db', '-10': 'D', '-9': 'Eb', '-8': 'E', '-7': 'F', '-6': 'Gb', '-5': 'G',
  '-4': 'Ab', '-3': 'A', '-2': 'Bb', '-1': 'B', '0': 'C', '1': 'Db', '2': 'D', '3': 'Eb', '4': 'E',
  '5': 'F', '6': 'F#', '7': 'G', '8': 'Ab', '9': 'A', '10': 'Bb', '11': 'B', '12': 'C'
};
for (const [semis, rootName] of Object.entries(C_SPELLINGS)) {
  const r = run({ text: tune('T', '4/4', '1/4', 'C', 'CDEF|'), semitones: Number(semis) });
  assert.equal(r.tunes[0].keyTo, rootName + ' major', 'C major transposed ' + semis + ' semitones');
  assert.equal(r.output.split('\n')[4], 'K:' + rootName, 'output K: line for ' + semis);
}
// Modes and other roots, key signature spelling and the tie direction rule.
for (const [key, semis, wantKey, wantLine] of [
  ['G', 2, 'A major', 'K:A'], ['B', 1, 'C major', 'K:C'], ['Eb', 1, 'E major', 'K:E'],
  ['F#', 1, 'G major', 'K:G'], ['Bb', 2, 'C major', 'K:C'], ['Am', 3, 'C minor', 'K:Cm'],
  ['Ddor', 2, 'E dorian', 'K:Edor'], ['Gmix', -2, 'F mixolydian', 'K:Fmix'],
  ['Ephr', -1, 'D# phrygian', 'K:D#phr'], ['Flyd', 2, 'G lydian', 'K:Glyd'],
  ['Cloc', -2, 'A# locrian', 'K:A#loc'], ['C', 6, 'F# major', 'K:F#'], ['C', -6, 'Gb major', 'K:Gb']
]) {
  const r = run({ text: tune('T', '4/4', '1/4', key, 'CDEF|'), semitones: semis });
  assert.equal(r.tunes[0].keyFrom, key === 'Am' ? 'A minor' : key === 'Ddor' ? 'D dorian'
    : key === 'Gmix' ? 'G mixolydian' : key === 'Ephr' ? 'E phrygian'
      : key === 'Flyd' ? 'F lydian' : key === 'Cloc' ? 'C locrian' : key + ' major');
  assert.equal(r.output.split('\n')[4], wantLine);
  if (wantKey) assert.equal(r.tunes[0].keyTo, wantKey);
}

// ---- Published tune anchor: Wikipedia's The Legacy Jig, G major up 2 to A major.
const def = run({});
assert.equal(def.big, 'Up a major 2nd');
assert.equal(def.sub, '"The Legacy Jig" in G major becomes A major: 2 semitones up, 106 notes, range E4 to C#6.');
assert.equal(def.note, "Each note keeps its scale-degree letter: the key root moves to the new key's root letter, and accidentals are recomputed for the new key signature and bar. The new key uses the spelling with the fewest sharps or flats; on a tie the direction of transposition decides (up prefers sharps, down prefers flats).");
assert.equal(def.output,
  'X:1\nT:The Legacy Jig\nM:6/8\nL:1/8\nR:jig\nK:A\n' +
  "AGA cBc | aga abc' | AGA cBc | e2B BGE |\n" +
  "AGA cBc | aga abc' | baf fec |1 ecB BGE :|2 ecB Bce |:\n" +
  'fgf fec | ecB Bce | fgf fec | aec Bce |\n' +
  "fgf fec | e2e efg | agf fec |1 ecB Bce :|2 ecB BGE |]\n");
assert.deepEqual(def.tunes, [{
  reference: '1', title: 'The Legacy Jig', keyFrom: 'G major', keyTo: 'A major',
  modeFrom: 'major', modeTo: 'major', meter: '6/8', unit: '1/8', notes: 106, bars: 18,
  low: 'E4', high: 'C#6', range: 'E4 to C#6', steps: 1, keyFromRoot: 'G', keyToRoot: 'A'
}]);
assert.deepEqual(def.result, { semitones: 2, interval: 'major 2nd', octaves: 0, tuneCount: 1, notes: 106, keys: ['G major -> A major'] });
const down = run({ semitones: -3 });
assert.equal(down.output,
  'X:1\nT:The Legacy Jig\nM:6/8\nL:1/8\nR:jig\nK:E\n' +
  'EDE GFG | ede efg | EDE GFG | B2F FDB, |\n' +
  'EDE GFG | ede efg | fec cBG |1 BGF FDB, :|2 BGF FGB |:\n' +
  'cdc cBG | BGF FGB | cdc cBG | eBG FGB |\n' +
  'cdc cBG | B2B Bcd | edc cBG |1 BGF FGB :|2 BGF FDB, |]\n');
assert.equal(down.tunes[0].keyTo, 'E major');
assert.equal(down.tunes[0].range, 'B3 to G#5');

// ---- Spelling anchors.
const scale = tune('Scale', '4/4', '1/4', 'C', 'CDEF|GABc|');
assert.equal(run({ text: scale, semitones: 1 }).output, 'X:1\nT:Scale\nM:4/4\nL:1/4\nK:Db\nDEFG|ABcd|\n');
assert.equal(run({ text: scale, semitones: 6 }).output, 'X:1\nT:Scale\nM:4/4\nL:1/4\nK:F#\nFGAB|cdef|\n');
assert.equal(run({ text: scale, semitones: -6 }).output, 'X:1\nT:Scale\nM:4/4\nL:1/4\nK:Gb\nG,A,B,C|DEFG|\n');
assert.equal(run({ text: tune('Eb', '4/4', '1/4', 'Eb', 'E F G A B c d e|'), semitones: 1 }).output,
  'X:1\nT:Eb\nM:4/4\nL:1/4\nK:E\nE F G A B c d e|\n', 'augmented unison keeps the letters');
assert.equal(run({ text: tune('B', '4/4', '1/4', 'B', 'B C D E F G A B|'), semitones: 1 }).output,
  'X:1\nT:B\nM:4/4\nL:1/4\nK:C\nc D E F G A B c|\n');
assert.equal(run({ text: tune('Minor', '4/4', '1/4', 'Am', 'ABcd|'), semitones: 3 }).output,
  'X:1\nT:Minor\nM:4/4\nL:1/4\nK:Cm\ncdef|\n');
assert.equal(run({ text: tune('Dor', '4/4', '1/4', 'Ddor', 'DEFG|'), semitones: 2 }).output,
  'X:1\nT:Dor\nM:4/4\nL:1/4\nK:Edor\nEFGA|\n');
assert.equal(run({ text: tune('Mix', '4/4', '1/4', 'Gmix', 'GABc|'), semitones: -2 }).output,
  'X:1\nT:Mix\nM:4/4\nL:1/4\nK:Fmix\nFGAB|\n');
const chromatic = run({ text: tune('Chroma', '4/4', '1/4', 'C', '^F =F _G |'), semitones: 1 });
assert.equal(chromatic.output, 'X:1\nT:Chroma\nM:4/4\nL:1/4\nK:Db\n=G _G __A |\n');
assert.equal(chromatic.tunes[0].range, 'Gb4 to G4');
assert.equal(run({ text: tune('Acc', '4/4', '1/4', 'C', '^F F =F | F2 |'), semitones: 2 }).output,
  'X:1\nT:Acc\nM:4/4\nL:1/4\nK:D\n^G G =G | G2 |\n', 'accidentals carry through the bar and cancel');
assert.equal(run({ text: tune('Sharp', '4/4', '1/4', 'C', '^^F =B |'), semitones: 2 }).output,
  'X:1\nT:Sharp\nM:4/4\nL:1/4\nK:D\n^^G c |\n');
assert.equal(run({ text: scale, semitones: 0 }).output, 'X:1\nT:Scale\nM:4/4\nL:1/4\nK:C\nCDEF|GABc|\n');
assert.equal(run({ text: scale, semitones: 0 }).big, 'No transposition');
assert.equal(run({ text: tune('Oct', '4/4', '1/4', 'C', 'c d e f |'), semitones: -12 }).output,
  'X:1\nT:Oct\nM:4/4\nL:1/4\nK:C\nC D E F |\n');
assert.equal(run({ text: tune('Two', '4/4', '1/4', 'C', 'C D E F |'), semitones: 24 }).output,
  "X:1\nT:Two\nM:4/4\nL:1/4\nK:C\nc' d' e' f' |\n");
assert.equal(run({ text: tune('Two', '4/4', '1/4', 'C', 'c d e f |'), semitones: -24 }).output,
  'X:1\nT:Two\nM:4/4\nL:1/4\nK:C\nC, D, E, F, |\n');

// ---- Structure that must be copied or handled.
const chords = run({ text: tune('Anno', '4/4', '1/4', 'C', '"G(Em)"G2 "C/E"E2 "^Verse"F2 |[CEG]'), semitones: 2 });
assert.equal(chords.output, 'X:1\nT:Anno\nM:4/4\nL:1/4\nK:D\n"A(F#m)"A2 "D/F#"F2 "^Verse"G2 |[DFA]\n');
const orn = run({ text: tune('Orn', '4/4', '1/8', 'D', '{g}A2 (3Bcd -d2 ~e |]'), semitones: 2 });
assert.equal(orn.output, 'X:1\nT:Orn\nM:4/4\nL:1/8\nK:E\n{a}B2 (3cde -e2 ~f |]\n');
assert.equal(orn.tunes[0].notes, 6, 'grace notes are excluded from the note count');
const rep = run({ text: tune('Rep', '6/8', '1/8', 'G', 'GFG |1 BAB :|2 z2 (3Bcd |]'), semitones: 2 });
assert.equal(rep.output, 'X:1\nT:Rep\nM:6/8\nL:1/8\nK:A\nAGA |1 cBc :|2 z2 (3cde |]\n');
assert.equal(rep.tunes[0].bars, 3);
const modulated = run({ text: 'X:1\nT:Mod\nM:4/4\nL:1/4\nK:G\nGABc|\nK:D\ndefg|\n', semitones: 2 });
assert.equal(modulated.output, 'X:1\nT:Mod\nM:4/4\nL:1/4\nK:A\nABcd|\nK:E\nefga|\n');
assert.equal(modulated.tunes[0].keyFrom, 'G major');
assert.equal(modulated.tunes[0].keyTo, 'A major');
assert.equal(modulated.tunes[0].notes, 8);
const multi = run({
  text: 'X:1\nT:One\nM:4/4\nL:1/8\nK:G\nGABc|\n\nX:2\nT:Two\nM:3/4\nL:1/4\nK:Am\nABc|\n', semitones: 2
});
assert.equal(multi.sub, '2 tunes: "One" G major to A major; "Two" A minor to B minor.');
assert.equal(multi.tunes.length, 2);
assert.equal(multi.tunes[1].meter, '3/4');
assert.equal(multi.tunes[1].unit, '1/4');
assert.equal(multi.output, 'X:1\nT:One\nM:4/4\nL:1/8\nK:A\nABcd|\n\nX:2\nT:Two\nM:3/4\nL:1/4\nK:Bm\nBcd|\n');
assert.equal(run({ text: 'X:1\nT:Bass\nM:4/4\nL:1/4\nK:G clef=bass\nGABc|\n', semitones: -2 }).output,
  'X:1\nT:Bass\nM:4/4\nL:1/4\nK:F clef=bass\nFGAB|\n');
assert.equal(run({ text: 'X:1\nT:Defaults\nK:C\nCDEF|\n', semitones: 2 }).tunes[0].meter, 'free');
assert.equal(run({ text: 'X:1\nT:Defaults\nK:C\nCDEF|\n', semitones: 2 }).tunes[0].unit, '1/8');
assert.equal(run({ text: 'X:1\nT:TwoFour\nM:2/4\nK:C\nCDEF|\n', semitones: 2 }).tunes[0].unit, '1/16');
assert.equal(run({ text: 'X:1\nT:SixEight\nM:6/8\nK:C\nCDEF|\n', semitones: 2 }).tunes[0].unit, '1/8');
assert.equal(run({ text: 'X:1\nT:CRLF\r\nM:4/4\r\nL:1/4\r\nK:G\r\nGF|\r\n', semitones: 2 }).output,
  'X:1\nT:CRLF\nM:4/4\nL:1/4\nK:A\nAG|\n');
const comment = run({ text: 'X:1\nT:C\nM:4/4\nL:1/4\nK:C\nC D | % transpose=3 comment\n%%MIDI program 1\nE F |\n', semitones: 2 });
assert.equal(comment.output, 'X:1\nT:C\nM:4/4\nL:1/4\nK:D\nD E | % transpose=3 comment\n%%MIDI program 1\nF G |\n');

// ---- Refusals.
const refusals = [
  [{ text: '', semitones: 2 }, 'text', 'Paste an ABC tune first.'],
  [{ text: '   \n\t ', semitones: 2 }, 'text', 'Paste an ABC tune first.'],
  [{ text: 'hello world', semitones: 2 }, 'text', 'This does not look like ABC notation: no X: or K: field found.'],
  [{ text: 'K:C\nCD EF|', semitones: 2 }, 'text', 'No X: field found; paste a complete ABC tune starting with X:.'],
  [{ text: 'X:1\nT:No key\nCD EF|', semitones: 2 }, 'key', "Tune 1 has no K: field; add the tune's key before its notes."],
  [{ text: 'X:1\nT:None\nK:none\nCD|', semitones: 2 }, 'key', "K:none has no key signature to transpose; give the tune's key instead."],
  [{ text: 'X:1\nT:Empty\nK:\nCD|', semitones: 2 }, 'key', "K:none has no key signature to transpose; give the tune's key instead."],
  [{ text: 'X:1\nT:Tr\nK:C transpose=-2\nCD|', semitones: 2 }, 'key', 'The K: transpose= and octave= parameters are not supported; transpose the tune here instead.'],
  [{ text: 'X:1\nT:Oct\nK:C octave=-1\nCD|', semitones: 2 }, 'key', 'The K: transpose= and octave= parameters are not supported; transpose the tune here instead.'],
  [{ text: 'X:1\nT:Mod\nK:D Phr ^f\nDE|', semitones: 2 }, 'key', 'Modified or explicit key signatures ("^f") are not supported in the K: field.'],
  [{ text: 'X:1\nT:Exp\nK:D exp _b\nDE|', semitones: 2 }, 'key', 'Explicit or modified key signatures (exp, ^f) are not supported in the K: field.'],
  [{ text: 'X:1\nT:Bad\nK:H\nDE|', semitones: 2 }, 'key', 'Could not read the K: field "H"; use a key such as K:G, K:Am or K:D dorian.'],
  [{ text: 'X:1\nT:Bad\nK:G dorian x=1\nDE|', semitones: 2 }, 'key', 'The K: field parameter "x=1" is not supported.'],
  [{ text: 'X:1\nT:Bad\nK:G#\nDE|', semitones: 2 }, 'key', 'The key "G# major" needs more than seven sharps or flats and is not supported.'],
  [{ text: 'X:1\nT:Mode\nK:G bogus\nDE|', semitones: 2 }, 'key', 'Unsupported key mode "bogus" in the K: field "G bogus"; use major, minor, dorian, phrygian, lydian, mixolydian or locrian.'],
  [{ text: 'X:1\nT:In\nK:C\nC[M:3/4]D|', semitones: 2 }, 'text', 'Inline fields such as [K:] are not supported in the tune body.'],
  [{ text: 'X:1\nT:In\nK:C\nC[K:D]D|', semitones: 2 }, 'text', 'Inline fields such as [K:] are not supported in the tune body.'],
  [{ text: 'X:1\nT:V\nK:C\nV:1\nC D|', semitones: 2 }, 'text', 'Multiple voices (V: fields) are not supported; transpose one voice at a time.'],
  [{ text: 'X:1\nT:O\nK:C\nC & D|', semitones: 2 }, 'text', 'Voice overlays (&) are not supported.'],
  [{ text: 'X:1\nT:Q\nK:C\n"C D|', semitones: 2 }, 'text', 'A double-quoted string in the tune body is not closed.'],
  [{ text: 'X:1\nT:G\nK:C\n{g C|', semitones: 2 }, 'text', 'A grace-note group {...} in the tune body is not closed.'],
  [{ text: 'X:1\nT:Ch\nK:C\n[CEG C|', semitones: 2 }, 'text', 'A chord [...] in the tune body is not closed.'],
  [{ text: 'X:1\nT:M\nK:C\n%%MIDI transpose 2\nCD|', semitones: 2 }, 'text', 'Transposition directives (%%MIDI transpose, transpose=) are not supported; transpose the tune here instead.'],
  [{ text: 'X:1\nT:P\nK:C\n%%propagate-accidentals not\nCD|', semitones: 2 }, 'text', 'The %%propagate-accidentals directive is not supported; this page assumes the default pitch propagation.'],
  [{ text: 'X:1\nT:Inline\nK:C\nCD | K:D\n', semitones: 2 }, 'text', 'Fields such as K: must start on their own line; inline fields are not supported.'],
  [{ text: 'X:1\nT:Macro\nm:foo=$1\nK:C\nCD|', semitones: 2 }, 'text', 'ABC macros (m: fields) are not supported.'],
  [{ text: 'X:1\nT:Big\nK:C\n' + 'C'.repeat(40001), semitones: 2 }, 'text', 'The ABC text is too long; paste one tune or a short set under 40000 characters.'],
  [{ text: 'X:1\nT:Ctl\nK:C\nC\u0007D', semitones: 2 }, 'text', 'The ABC text contains control characters that are not part of ABC notation.']
];
for (const [input, field, message] of refusals) {
  assert.equal(failMessage(input), message, 'message for ' + JSON.stringify(input).slice(0, 80));
  assert.equal(failField(input), field, 'field for ' + JSON.stringify(input).slice(0, 80));
}
assert.equal(failure({ text: scale, semitones: Infinity }).message, 'Semitones must be a whole number between -24 and 24.');
assert.equal(failure({ text: scale, semitones: Number.NaN }).message, 'Semitones must be a whole number between -24 and 24.');
assert.equal(failure({ text: scale, semitones: 2.5 }).message, 'Semitones must be a whole number between -24 and 24.');
assert.equal(failure({ text: 12345, semitones: 2 }).message, 'This does not look like ABC notation: no X: or K: field found.');

// ---- An independent model over seeded tunes.
const LETTERS = 'CDEFGAB';
const NATURAL = [0, 2, 4, 5, 7, 9, 11];
const MAJOR_FIFTHS = [0, 2, 4, -1, 1, 3, 5];
const MODE_DEGREE = { major: 0, minor: 5, dorian: 1, phrygian: 2, lydian: 3, mixolydian: 4, locrian: 6 };
const MODE_OFFSET = [0, 2, 4, 5, 7, 9, 11];
const MODE_SUFFIX = { '': 'major', m: 'minor', dor: 'dorian', phr: 'phrygian', lyd: 'lydian', mix: 'mixolydian', loc: 'locrian' };
function mod(n, m) { return ((n % m) + m) % m; }
function fifthsOf(letter, acc, mode) {
  const d = MODE_DEGREE[mode];
  const majorLetter = mod(LETTERS.indexOf(letter) - d, 7);
  const tonicPC = mod(NATURAL[LETTERS.indexOf(letter)] + acc, 12);
  const majorPC = mod(tonicPC - MODE_OFFSET[d], 12);
  let majorAcc = mod(majorPC - NATURAL[majorLetter], 12);
  if (majorAcc > 6) majorAcc -= 12;
  if (majorAcc < -1 || majorAcc > 1) return null;
  const fifths = MAJOR_FIFTHS[majorLetter] + 7 * majorAcc;
  return fifths >= -7 && fifths <= 7 ? fifths : null;
}
function sigOf(letter, acc, mode) {
  const fifths = fifthsOf(letter, acc, mode);
  const sig = [0, 0, 0, 0, 0, 0, 0];
  if (fifths > 0) for (let i = 0; i < fifths; i += 1) sig[LETTERS.indexOf('FCGDAEB'[i])] = 1;
  if (fifths < 0) for (let i = 0; i < -fifths; i += 1) sig[LETTERS.indexOf('BEADGCF'[i])] = -1;
  return sig;
}
function modelTarget(letter, acc, mode, semis) {
  if (semis === 0) return { letter: letter, acc: acc };
  const pc = mod(NATURAL[LETTERS.indexOf(letter)] + acc + semis, 12);
  let best = null;
  for (const l of LETTERS) {
    for (const a of [-1, 0, 1]) {
      if (mod(NATURAL[LETTERS.indexOf(l)] + a, 12) !== pc) continue;
      const f = fifthsOf(l, a, mode);
      if (f === null) continue;
      const score = Math.abs(f);
      const tie = semis > 0 ? -f : semis < 0 ? f : 0;
      if (best === null || score < best.score || (score === best.score && tie < best.tie)) {
        best = { score: score, tie: tie, letter: l, acc: a };
      }
    }
  }
  return best;
}
function modelMidi(letter, acc, marks) {
  let octave = 4 + (letter === letter.toLowerCase() ? 1 : 0);
  for (const mark of marks) octave += mark === ',' ? -1 : 1;
  return 12 * (octave + 1) + NATURAL[LETTERS.indexOf(letter.toUpperCase())] + acc;
}
function modelPitchSequence(body, sigIn, shift) {
  const out = [];
  for (const bar of body.split('|')) {
    const state = {};
    const re = /([\^_=]*)([A-Ga-g])([,' ]*)([0-9\/]*)/g;
    let m;
    while ((m = re.exec(bar)) !== null) {
      const accText = m[1], letter = m[2], marks = m[3].replace(/ /g, ''), idx = LETTERS.indexOf(letter.toUpperCase());
      let acc;
      if (accText) {
        acc = accText === '=' ? 0 : accText[0] === '^' ? accText.length : -accText.length;
        state[idx] = acc;
      } else {
        acc = Object.prototype.hasOwnProperty.call(state, idx) ? state[idx] : sigIn[idx];
      }
      out.push(modelMidi(letter, acc, marks) + shift);
    }
  }
  return out;
}
function tokenizeOutput(body) {
  const re = /([\^_=]*)([A-Ga-g])([,' ]*)([0-9\/]*)/g;
  return body;
}
let seed = 20261222;
function rnd() { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; }
function pick(list) { return list[Math.floor(rnd() * list.length)]; }
const MODES = ['major', 'minor', 'dorian', 'phrygian', 'lydian', 'mixolydian', 'locrian'];
const KEY_ROOTS = [];
for (const l of LETTERS) for (const a of [-1, 0, 1]) for (const m of MODES) {
  if (fifthsOf(l, a, m) !== null) KEY_ROOTS.push({ l: l, a: a, m: m });
}
const ACC_TEXT = { null: '', 1: '^', '-1': '_', 0: '=', 2: '^^', '-2': '__' };
for (let n = 0; n < 240; n += 1) {
  const kr = pick(KEY_ROOTS);
  const semis = Math.floor(rnd() * 49) - 24;
  const accs = [null, null, null, null, 1, -1, 0, 2, -2];
  const bars = [];
  for (let b = 0, nb = 2 + Math.floor(rnd() * 3); b < nb; b += 1) {
    const notes = [];
    for (let k = 0, nk = 3 + Math.floor(rnd() * 4); k < nk; k += 1) {
      const letter = pick(['C', 'D', 'E', 'F', 'G', 'A', 'B', 'c', 'd', 'e', 'f', 'g', 'a', 'b']);
      const marks = pick(['', '', '', ',', "'", ',,']);
      const acc = pick(accs);
      const dur = pick(['', '', '2', '/2', '3/2', '']);
      notes.push(ACC_TEXT[acc] + letter + marks + dur);
    }
    bars.push(notes.join(' '));
  }
  const body = bars.join(' | ') + ' |]';
  const keyText = kr.l + (kr.a === 1 ? '#' : kr.a === -1 ? 'b' : '') +
    ({ major: '', minor: 'm', dorian: 'dor', phrygian: 'phr', lydian: 'lyd', mixolydian: 'mix', locrian: 'loc' })[kr.m];
  const text = 'X:1\nT:Case ' + n + '\nM:4/4\nL:1/8\nK:' + keyText + '\n' + body + '\n';
  const res = C.build({ text: text, semitones: semis });
  const outLines = res.output.split('\n');
  const kline = outLines[4];
  const km = /^K:([A-G])([#b]?)([a-z]*)$/.exec(kline);
  assert.ok(km, 'case ' + n + ' K: line: ' + kline);
  const wantRoot = modelTarget(kr.l, kr.a, kr.m, semis);
  assert.equal(km[1] + km[2], wantRoot.letter + (wantRoot.acc === 1 ? '#' : wantRoot.acc === -1 ? 'b' : ''),
    'case ' + n + ' target root from ' + keyText + ' shift ' + semis);
  assert.equal(MODE_SUFFIX[km[3]], kr.m, 'case ' + n + ' mode kept');
  const outSig = sigOf(km[1], km[2] === '#' ? 1 : km[2] === 'b' ? -1 : 0, MODE_SUFFIX[km[3]]);
  const inSig = sigOf(kr.l, kr.a, kr.m);
  const wantPitches = modelPitchSequence(body, inSig, semis);
  const outBody = outLines.slice(5).join('\n').replace(/\n$/, '');
  const gotPitches = modelPitchSequence(outBody, outSig, 0);
  assert.deepEqual(Array.from(gotPitches), wantPitches, 'case ' + n + ' pitches, ' + keyText + ' ' + semis);
  const skeleton = (s) => s.replace(/[\^_=]*[A-Ga-g][,']*[0-9\/]*/g, 'N');
  assert.equal(skeleton(outBody), skeleton(body), 'case ' + n + ' structure copied');
  assert.equal(res.tunes[0].notes, wantPitches.length, 'case ' + n + ' note count');
  assert.equal(res.tunes[0].range.includes(' to '), true, 'case ' + n + ' range present');
  assert.equal(/[\^_]{3}|#{2,}|b{2,}(?![a-z])/.test(outBody.replace(/__[A-Ga-g]/g, '').replace(/\^\^[A-Ga-g]/g, '')), false,
    'case ' + n + ' no triple accidental');
}

// ---- The catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(record.name, 'ABC Notation Transposer');
assert.equal(record.category, 'Music');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.method.length > 1500, 'method paragraph describes the model');
assert.match(record.method, /abc music standard 2\.1/);
assert.match(record.method, /fewest sharps or flats/);
assert.match(record.method, /pitch propagation/);
assert.match(record.method, /triple accidental/);
assert.match(record.method, /chord symbols/i);
assert.match(record.method, /no storage, uploads or network/);
assert.match(record.guidance, /semitones/i);
assert.equal(record.sources.length, 2);
for (const source of record.sources) {
  assert.ok(/^https:\/\//.test(source.url), 'source URL is https');
  assert.ok(source.title.length > 80, 'source title is specific');
}
assert.ok(record.sources.some((s) => /abc music standard 2\.1/.test(s.title) && /abcnotation\.com\/wiki\/abc:standard:v2\.1/.test(s.url)));
assert.ok(record.sources.some((s) => /Wikipedia, ABC notation/.test(s.title) && /en\.wikipedia\.org\/wiki\/ABC_notation/.test(s.url)));
assert.equal(record.testCases.length, 47);
assert.equal(record.testCases.filter((t) => t.kind === 'golden').length, 10);
assert.equal(record.testCases.filter((t) => t.kind === 'boundary').length, 16);
assert.equal(record.testCases.filter((t) => t.kind === 'validation').length, 21);
assert.equal(record.testCases.filter((t) => 'expectedError' in t.expected).length, 21);
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are unique');
for (const tag of record.tags) assert.equal(tag, tag.toLowerCase(), 'tags are lowercase');
for (const tag of ['music', 'notation', 'conversion', 'transposition', 'abc-notation', 'traditional-music']) {
  assert.ok(record.tags.includes(tag), 'tag present: ' + tag);
}
assert.deepEqual(plain(record.aliases), ['ABC Transposer', 'ABC Key Transposer', 'ABC Tune Transposer', 'Transpose ABC Tune', 'ABC Notation Key Changer']);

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
assert.equal(catalog.tools.length, 3152, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2890, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Music').length, 80, 'Music count');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears exactly once');

// ---- Replay every catalog case.
let replayed = 0;
for (const testCase of record.testCases) {
  if ('expectedError' in testCase.expected) {
    assert.equal(failMessage(testCase.input), testCase.expected.expectedError, testCase.name);
    assert.equal(failField(testCase.input), testCase.expected.expectedField, testCase.name + ': field');
    replayed += 1;
    continue;
  }
  const result = run(testCase.input);
  for (const [key, want] of Object.entries(testCase.expected)) {
    if (key === 'tunes' || key === 'result' || Array.isArray(want)) {
      assert.equal(JSON.stringify(result[key]), JSON.stringify(want), testCase.name + ': ' + key);
      continue;
    }
    assert.equal(result[key], want, testCase.name + ': ' + key);
  }
  replayed += 1;
}
assert.equal(replayed, record.testCases.length);

// ---- Page contract.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
assert.equal(markupIds.size, [...html.matchAll(/\sid="([^"]+)"/g)].length, 'no duplicate ids');
const requestedIds = [...html.matchAll(/getElementById\(["']([^"']+)["']\)/g)].map((m) => m[1]);
assert.ok(requestedIds.length >= 12, 'the page looks up its controls and result panels');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
for (const id of ['site-header', 'abc-form', 'in-text', 'in-semitones', 'run', 'reset', 'status', 'error',
  'verdict', 'summary', 'note', 'rows', 'out-text', 'copy', 'copy-status']) {
  assert.ok(markupIds.has(id), 'element exists: ' + id);
}
assert.equal([...html.matchAll(/<h1\b/g)].length, 1, 'one page heading');
assert.ok(/<title>ABC Notation Transposer &mdash; Virtual Tools<\/title>/.test(html));
assert.ok(/<label for="in-text">ABC tune<\/label>/.test(html), 'the ABC textarea has a visible label');
assert.ok(/<label for="in-semitones">Semitones<\/label>/.test(html), 'the semitone field has a visible label');
assert.ok(/<textarea id="in-text" rows="10"/.test(html));
assert.ok(/id="in-semitones" value="2" min="-24" max="24" step="1"/.test(html), 'default semitones match the core');
assert.ok(/<form id="abc-form" novalidate>/.test(html), 'the controls sit in a form');
assert.ok(/<button id="run" class="primary" type="submit">Transpose<\/button>/.test(html));
assert.ok(/<button id="reset" class="ghost" type="button">Load example<\/button>/.test(html));
assert.ok(/<button id="copy" class="ghost" type="button">Copy output<\/button>/.test(html));
assert.ok(/<textarea id="out-text" readonly rows="12" spellcheck="false"/.test(html), 'output is a read-only textarea');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main/.test(html), 'main landmark');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html) && /button:focus\{/.test(html), 'keyboard focus is visible');
assert.ok(/setAttribute\(["']aria-invalid["']/.test(html), 'invalid input is marked');
assert.ok(/addEventListener\(["']submit["']/.test(html), 'the form submit is handled');
assert.ok(/addEventListener\(["']input["']/.test(html), 'edits clear the error state');
assert.ok(/textEl\.value=core\.EXAMPLE/.test(html), 'the example is loaded into the textarea');
assert.ok(/outEl\.value=result\.output/.test(html), 'the output textarea receives the text');
assert.ok(!/innerHTML/.test(html), 'no markup is assembled from values');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/class="back"|&larr;/.test(html), 'the shell owns the back link');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(/data-label/.test(html), 'the stacked mobile table uses data labels');
assert.ok(/abc music standard 2\.1/.test(html) && /first three letters/.test(html), 'the page explains the standard it follows');
assert.ok(/K:none/.test(html) && /%%propagate-accidentals/.test(html), 'the page states what it refuses');
assert.ok(/triple accidental/.test(html) && /enharmonically/.test(html), 'the page states the respelling rule');
assert.ok(/Nothing is uploaded, stored or fetched/.test(html), 'the page states that it runs locally');
