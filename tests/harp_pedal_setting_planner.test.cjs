/* Harp pedal setting planner: the pedal layout, the key-signature model over
   all 30 keys, the reverse sweep over every one of the 2187 settings, the
   double-sharp advisory, refusals, the catalog cases and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'harp-pedal-setting-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* hps-core:start */';
const endMarker = '/* hps-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = HarpPedalCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const solve = (input) => plain(C.describe(input));
const failure = (input) => {
  try { C.describe(input); } catch (error) { return error.message; }
  return null;
};
const FLAT = '\u266d';
const NATURAL = '\u266e';
const SHARP = '\u266f';

// ---- The physical layout: D C B under the left foot, E F G A under the right.
assert.deepEqual(plain(C.PEDAL_ORDER), ['D', 'C', 'B', 'E', 'F', 'G', 'A']);
assert.deepEqual(plain(C.PEDAL_ORDER).map((letter) => C.FOOT[letter]),
  ['Left', 'Left', 'Left', 'Right', 'Right', 'Right', 'Right']);
assert.deepEqual(plain(C.LETTERS), ['C', 'D', 'E', 'F', 'G', 'A', 'B']);
assert.deepEqual(plain(C.SHARP_ORDER), ['F', 'C', 'G', 'D', 'A', 'E', 'B']);
assert.deepEqual(plain(C.FLAT_ORDER), ['B', 'E', 'A', 'D', 'G', 'C', 'F']);
assert.deepEqual(plain(C.SYMBOL), { '-1': FLAT, '0': NATURAL, '1': SHARP });
assert.deepEqual(plain(C.POSITION), { '-1': 'Flat', '0': 'Natural', '1': 'Sharp' });
assert.equal(C.KEYS.length, 30, 'fifteen major and fifteen minor keys');

// ---- The signature table follows the circle of fifths in both directions.
assert.deepEqual(plain(C.signatureFor(0)),
  { C: 0, D: 0, E: 0, F: 0, G: 0, A: 0, B: 0 });
assert.deepEqual(plain(C.signatureFor(3)), { C: 1, D: 0, E: 0, F: 1, G: 1, A: 0, B: 0 });
assert.deepEqual(plain(C.signatureFor(-3)), { C: 0, D: 0, E: -1, F: 0, G: 0, A: -1, B: -1 });
assert.deepEqual(plain(C.signatureFor(7)),
  { C: 1, D: 1, E: 1, F: 1, G: 1, A: 1, B: 1 });
assert.deepEqual(plain(C.signatureFor(-7)),
  { C: -1, D: -1, E: -1, F: -1, G: -1, A: -1, B: -1 });
assert.equal(C.signatureText(0), 'no sharps or flats');
assert.equal(C.signatureText(1), '1 sharp');
assert.equal(C.signatureText(-1), '1 flat');
assert.equal(C.signatureText(5), '5 sharps');
assert.equal(C.signatureText(-7), '7 flats');

// ---- Every key needs at most one accidental per note name: that is the model.
for (const key of C.KEYS) {
  const signature = C.signatureFor(key.fifths);
  for (const letter of C.LETTERS) {
    assert.ok([-1, 0, 1].includes(signature[letter]),
      key.id + ': ' + letter + ' is outside the three pedal notches');
  }
}

// ---- Spelled scales at both ends of the circle and in the minor keys.
const scaleOf = (keyId) => solve({ mode: 'key', key: keyId }).scale;
assert.equal(scaleOf('major:C'), 'C D E F G A B');
assert.equal(scaleOf('major:Eb'), 'E' + FLAT + ' F G A' + FLAT + ' B' + FLAT + ' C D');
assert.equal(scaleOf('major:Cb'),
  'C' + FLAT + ' D' + FLAT + ' E' + FLAT + ' F' + FLAT + ' G' + FLAT + ' A' + FLAT + ' B' + FLAT);
assert.equal(scaleOf('major:C#'),
  'C' + SHARP + ' D' + SHARP + ' E' + SHARP + ' F' + SHARP + ' G' + SHARP + ' A' + SHARP + ' B' + SHARP);
assert.equal(scaleOf('minor:A'), 'A B C D E F G');
assert.equal(scaleOf('minor:G#'), 'G' + SHARP + ' A' + SHARP + ' B C' + SHARP + ' D' + SHARP + ' E F' + SHARP);
assert.equal(scaleOf('minor:Ab'),
  'A' + FLAT + ' B' + FLAT + ' C' + FLAT + ' D' + FLAT + ' E' + FLAT + ' F' + FLAT + ' G' + FLAT);
assert.equal(scaleOf('minor:D#'),
  'D' + SHARP + ' E' + SHARP + ' F' + SHARP + ' G' + SHARP + ' A' + SHARP + ' B C' + SHARP);

// ---- A key's pedal string is one accidental per letter in the physical order.
for (const key of C.KEYS) {
  const result = solve({ mode: 'key', key: key.id });
  assert.equal(result.pedals.length, 7);
  assert.deepEqual(result.pedals.map((pedal) => pedal.letter), plain(C.PEDAL_ORDER));
  assert.equal(result.pedals.map((pedal) => pedal.note).join(' '), result.pedalText);
  for (const pedal of result.pedals) {
    assert.ok([-1, 0, 1].includes(pedal.accidental), key.id + ': ' + pedal.letter + ' notch');
    assert.equal(pedal.symbol, C.SYMBOL[String(pedal.accidental)]);
  }
}

// ---- Off the flat notch: C-flat is the tuninfg, so flats cost no movement.
const eb = solve({ mode: 'key', key: 'major:Eb' });
assert.equal(eb.pedalText, 'D C B' + FLAT + ' E' + FLAT + ' F G A' + FLAT);
assert.equal(eb.movesCount, 4);
assert.equal(eb.moves, 'D C F G');
assert.equal(solve({ mode: 'key', key: 'major:Cb' }).movesCount, 0);
assert.equal(solve({ mode: 'key', key: 'major:Gb' }).movesCount, 1);
assert.equal(solve({ mode: 'key', key: 'major:C' }).movesCount, 7);
assert.equal(solve({ mode: 'key', key: 'major:F' }).movesCount, 6);
for (const key of C.KEYS) {
  const result = solve({ mode: 'key', key: key.id });
  assert.equal(result.movesCount, result.pedals.filter((pedal) => pedal.accidental !== -1).length,
    key.id + ': movement count matches the rows');
  if (key.fifths < 0) assert.equal(result.movesCount, 7 + key.fifths,
    key.id + ': each flat keeps one more pedal home');
  else assert.equal(result.movesCount, 7, key.id + ': no flat key signature keeps a pedal home');
}

// ---- Only a minor key with five or more sharps meets the double sharp.
const advisory = (keyId) => solve({ mode: 'key', key: keyId }).advisoryKey;
assert.equal(advisory('minor:G#'), 'A' + FLAT + ' minor');
assert.equal(advisory('minor:D#'), 'E' + FLAT + ' minor');
assert.equal(advisory('minor:A#'), 'B' + FLAT + ' minor');
assert.equal(advisory('minor:F#'), '');
assert.equal(advisory('minor:C#'), '');
assert.equal(advisory('minor:Ab'), '');
assert.equal(advisory('major:C#'), '');
for (const key of C.KEYS) {
  const result = solve({ mode: 'key', key: key.id });
  if (result.advisoryKey) {
    assert.equal(key.mode, 'minor', key.id + ': only a minor key warns');
    assert.ok(result.advisory.includes('double sharp'), key.id + ': the warning names the cause');
    assert.ok(result.advisory.includes(result.advisoryKey), key.id + ': the warning names the key');
  } else {
    assert.equal(result.advisory, '', key.id + ': no stray warning');
  }
}

// ---- Forward and reverse agree for every key.
for (const key of C.KEYS) {
  const forward = solve({ mode: 'key', key: key.id });
  const input = { mode: 'setting' };
  for (const pedal of forward.pedals) input[pedal.letter] = String(pedal.accidental);
  const back = solve(input);
  assert.equal(back.diatonic, true, key.id + ': its setting reads back as a key');
  assert.equal(back.fifths, key.fifths, key.id + ': the same signature');
  assert.ok(back.major.endsWith(' major'), key.id + ': the setting names a major key');
  assert.ok(back.minor.endsWith(' minor'), key.id + ': the setting names a minor key');
  assert.equal(back.notes.split(' ').length, 7);
}

// ---- Every one of the 2187 settings, classified.
let diatonic = 0;
const seenFifths = new Set();
let mixed = 0;
let sharpsOutOfOrder = 0;
let flatsOutOfOrder = 0;
for (const value of [-1, 0, 1]) {
  for (const value2 of [-1, 0, 1]) {
    for (const value3 of [-1, 0, 1]) {
      for (const value4 of [-1, 0, 1]) {
        for (const value5 of [-1, 0, 1]) {
          for (const value6 of [-1, 0, 1]) {
            for (const value7 of [-1, 0, 1]) {
              const result = solve({ mode: 'setting', D: String(value), C: String(value2),
                B: String(value3), E: String(value4), F: String(value5), G: String(value6),
                A: String(value7) });
              if (result.diatonic) {
                diatonic += 1;
                seenFifths.add(result.fifths);
                assert.ok(result.major.endsWith(' major'), 'a diatonic setting names a major key');
                assert.ok(result.minor.endsWith(' minor'), 'a diatonic setting names a minor key');
                assert.equal(result.sharps + result.flats, Math.abs(result.fifths));
              } else {
                assert.equal(result.major, '');
                assert.equal(result.minor, '');
                assert.ok(result.headline === 'Synthetic setting');
                if (result.sharps > 0 && result.flats > 0) mixed += 1;
                else if (result.sharps > 0) sharpsOutOfOrder += 1;
                else flatsOutOfOrder += 1;
              }
            }
          }
        }
      }
    }
  }
}
assert.equal(diatonic, 15, 'fifteen of the 2187 settings spell a key');
assert.deepEqual([...seenFifths].sort((a, b) => a - b),
  [-7, -6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6, 7]);
assert.equal(mixed + sharpsOutOfOrder + flatsOutOfOrder, 3 ** 7 - 15);
assert.ok(mixed > 0 && sharpsOutOfOrder > 0 && flatsOutOfOrder > 0, 'all three shapes occur');

// ---- Named settings.
const natural = solve({ mode: 'setting', D: '0', C: '0', B: '0', E: '0', F: '0', G: '0', A: '0' });
assert.equal(natural.headline, 'C major \u2014 A minor');
assert.equal(natural.major, 'C major');
assert.equal(natural.minor, 'A minor');
assert.equal(natural.notes, 'C D E F G A B');
const allFlats = solve({ mode: 'setting', D: '-1', C: '-1', B: '-1', E: '-1', F: '-1', G: '-1', A: '-1' });
assert.equal(allFlats.major, 'C' + FLAT + ' major');
assert.equal(allFlats.minor, 'A' + FLAT + ' minor');
const allSharps = solve({ mode: 'setting', D: '1', C: '1', B: '1', E: '1', F: '1', G: '1', A: '1' });
assert.equal(allSharps.major, 'C' + SHARP + ' major');
assert.equal(allSharps.minor, 'A' + SHARP + ' minor');
const sharpF = solve({ mode: 'setting', D: '0', C: '0', B: '0', E: '0', F: '1', G: '0', A: '0' });
assert.equal(sharpF.major, 'G major');
assert.equal(sharpF.minor, 'E minor');
assert.equal(sharpF.signature, '1 sharp');
const mixedSetting = solve({ mode: 'setting', D: '-1', C: '1', B: '0', E: '0', F: '0', G: '0', A: '0' });
assert.equal(mixedSetting.diatonic, false);
assert.equal(mixedSetting.shape, 'mixed sharps and flats');
assert.equal(mixedSetting.notes, 'C' + SHARP + ' D' + FLAT + ' E F G A B');
assert.equal(mixedSetting.sharps, 1);
assert.equal(mixedSetting.flats, 1);

// ---- Numeric inputs are accepted, like the form can hand over.
const numeric = solve({ mode: 'setting', D: -1, C: 0, B: 0, E: 0, F: 0, G: 0, A: 0 });
assert.equal(numeric.flats, 1);
assert.equal(numeric.diatonic, false);

// ---- Refusals.
assert.equal(failure({ mode: '', key: 'major:C' }),
  'Choose whether to find a pedal setting or a key.');
assert.equal(failure({ mode: 'keys', key: 'major:C' }),
  'Choose whether to find a pedal setting or a key.');
assert.equal(failure({ mode: 'key', key: 'major:H' }), 'Choose a key from the list.');
assert.equal(failure({ mode: 'key', key: 'major:c' }), 'Choose a key from the list.');
assert.equal(failure({ mode: 'key', key: '' }), 'Choose a key from the list.');
assert.equal(failure({ mode: 'key', key: '  ' }), 'Choose a key from the list.');
assert.equal(failure({ mode: 'setting', D: '', C: '0', B: '0', E: '0', F: '0', G: '0', A: '0' }),
  'Choose a position for every pedal.');
assert.equal(failure({ mode: 'setting', D: '0', C: '0', B: '0', E: '0', F: '0', G: '0' }),
  'Choose a position for every pedal.');
assert.equal(failure({ mode: 'setting', D: '0', C: '0', B: '0', E: '0', F: '0', G: '0', A: null }),
  'Choose a position for every pedal.');
for (const bad of ['2', '-2', '+1', '1.5', 'flat', 'natural', 'sharp', 'true']) {
  assert.equal(failure({ mode: 'setting', D: bad, C: '0', B: '0', E: '0', F: '0', G: '0', A: '0' }),
    'Choose flat, natural or sharp for every pedal.', 'refuses ' + bad);
}
assert.equal(failure({ mode: 'setting', D: 2, C: 0, B: 0, E: 0, F: 0, G: 0, A: 0 }),
  'Choose flat, natural or sharp for every pedal.');
assert.equal(failure({ mode: 'key', key: 'dorian:D' }), 'Choose a key from the list.');

// ---- The catalog record and its cases.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const matches = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(matches.length, 1, 'slug must exist exactly once');
const entry = matches[0];
assert.equal(entry.name, 'Harp Pedal Setting Planner');
assert.equal(entry.category, 'Music');
assert.equal(entry.subcategory, 'Reference');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.reviewedAt, null);
assert.equal(entry.listed, true);
assert.equal(entry.legacyCategory, null);
assert.equal(new Set(entry.tags).size, entry.tags.length, 'duplicate tags');
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'duplicate aliases');
assert.ok(entry.method.length > 700, 'method must document the model and its limits');
assert.equal(entry.sources.length, 3);
assert.ok(entry.sources.every((source) => /^https:\/\//.test(source.url)), 'https sources');
assert.ok(entry.sources.some((source) => /D, C, B/.test(source.title)),
  'the pedal source names the order');
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'golden').length, 6);
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'boundary').length, 6);
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'validation').length, 12);

for (const testCase of entry.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const answer = solve(testCase.input);
  for (const [field, expected] of Object.entries(testCase.expected)) {
    if (typeof expected === 'number' || typeof expected === 'boolean') {
      assert.equal(answer[field], expected, testCase.name + ' ' + field);
    } else {
      assert.equal(answer[field], expected, testCase.name + ' ' + field);
    }
  }
}

// ---- Catalog totals and the Music count.
assert.equal(catalog.tools.length, 3052, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2790, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Music').length, 77, 'Music count');

// ---- The new name and aliases belong to no other tool.
const others = new Map();
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  for (const value of [tool.name, ...(tool.aliases || [])]) {
    others.set(value.toLowerCase(), tool.slug);
  }
}
for (const value of [entry.name, ...entry.aliases]) {
  assert.ok(!others.has(value.toLowerCase()), 'name or alias already used: ' + value);
}

// ---- The page contract.
assert.match(html, /<html lang="en">/, 'language');
assert.match(html, /name="viewport"/, 'viewport');
assert.match(html, /\/assets\/style\.css/, 'shared stylesheet');
assert.match(html, /<main>/, 'main landmark');
assert.match(html, /<h1>Harp Pedal Setting Planner<\/h1>/, 'page heading');
assert.match(html, /id="err" role="alert" aria-live="polite"/, 'live error region');
assert.match(html, /id="out" hidden aria-live="polite"/, 'live result region');
assert.ok(!/https?:\/\//.test(html), 'no third-party reference on the page');
assert.ok(!/eval\(|new Function/.test(html), 'no eval');
assert.match(html, /@media \(max-width:560px\)/, 'the layout stacks on a phone');
assert.match(html, /min-height:44px/, 'touch targets');
for (const id of ['in-mode', 'in-key', 'in-pedal-D', 'in-pedal-C', 'in-pedal-B', 'in-pedal-E',
  'in-pedal-F', 'in-pedal-G', 'in-pedal-A', 'run']) {
  assert.match(html, new RegExp('id="' + id + '"'), 'missing control ' + id);
}
assert.match(html, /<label for="in-key">Key<\/label>/, 'labelled key');
assert.match(html, /<button type="submit" id="run">Show the setting<\/button>/, 'submit button');

console.log('harp pedal setting planner: ok');
