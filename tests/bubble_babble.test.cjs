/* Bubble babble encoder/decoder: the published draft-huima-01 vectors, the
   checksum rejection rule, UTF-8 and hex handling, random round trips, catalog
   replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'bubble-babble';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* bubble-core:start */';
const endMarker = '/* bubble-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = BubbleCore;', sandbox);
const C = sandbox.module.exports;

const convert = (input) => JSON.parse(JSON.stringify(C.convert(input)));
const babble = (text) => C.encodeBytes(C.toBytes(text));
const failure = (input) => {
  try { convert(input); } catch (error) { return error.message; }
  return null;
};

// ---- The alphabet is the one in the draft.
assert.equal(C.VOWELS, 'aeiouy');
assert.equal(C.CONSONANTS, 'bcdfghklmnprstvz');
assert.equal(C.VOWELS.length, 6, 'six vowels');
assert.equal(C.CONSONANTS.length, 16, 'sixteen data consonants');
assert.equal(C.DEFAULT_INPUT, 'Pineapple');
assert.equal(C.DEFAULT_DECODE_INPUT, 'xigak-nyryk-humil-bosek-sonax');

// ---- The three published test vectors, both directions.
const VECTORS = [
  { babble: 'xexax', hex: '', text: '' },
  { babble: 'xesef-disof-gytuf-katof-movif-baxux', hex: '31323334353637383930', text: '1234567890' },
  { babble: 'xigak-nyryk-humil-bosek-sonax', hex: '50696e656170706c65', text: 'Pineapple' }
];
for (const vector of VECTORS) {
  assert.equal(babble(vector.text), vector.babble, 'encoding of ' + JSON.stringify(vector.text));
  assert.equal(C.hexOf(C.decodeText(vector.babble)), vector.hex, 'decoding of ' + vector.babble);
  assert.equal(C.fromBytes(C.decodeText(vector.babble)), vector.text, 'text of ' + vector.babble);
}

// ---- Group structure: every full group is five letters with a hyphen before
// the fifth, and the string ends in a three-letter group between two x marks.
const STRUCTURE = /^x(?:[a-z]{4}-[a-z])*[a-z]{3}x$/;
let seed = 20261208;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
let trips = 0;
for (let i = 0; i < 400; i += 1) {
  const length = Math.floor(random() * 65);
  const bytes = Array.from({ length }, () => Math.floor(random() * 256));
  const encoded = C.encodeBytes(bytes);
  assert.ok(STRUCTURE.test(encoded), 'structure of ' + encoded);
  assert.equal(C.hexOf(C.decodeText(encoded)), C.hexOf(bytes), 'round trip of ' + C.hexOf(bytes));
  trips += 1;
}
assert.equal(trips, 400);

// ---- A single character change either fails the checksum or changes the bytes;
// it never decodes to the same data.
function mutations(babbleText) {
  let caught = 0;
  let changed = 0;
  const original = C.hexOf(C.decodeText(babbleText));
  for (let i = 1; i < babbleText.length - 1; i += 1) {
    const ch = babbleText[i];
    if (ch === '-') continue;
    const alphabet = C.VOWELS.includes(ch) ? C.VOWELS : C.CONSONANTS;
    for (const replacement of alphabet) {
      if (replacement === ch) continue;
      const mutated = babbleText.slice(0, i) + replacement + babbleText.slice(i + 1);
      let decoded;
      try { decoded = C.decodeText(mutated); } catch (error) { caught += 1; continue; }
      assert.notEqual(C.hexOf(decoded), original, 'a silent mutation kept the bytes: ' + mutated);
      changed += 1;
    }
  }
  return { caught, changed };
}
const pineappleMutations = mutations('xigak-nyryk-humil-bosek-sonax');
assert.ok(pineappleMutations.caught > 20, 'checksum caught mutations: ' + pineappleMutations.caught);
assert.ok(pineappleMutations.changed > 0, 'uncaught mutations still change the bytes');
const emptyMutations = mutations('xexax');
assert.ok(emptyMutations.caught + emptyMutations.changed > 0, 'the checksum group is checked too');

// ---- A known mistyped vowel and a known mistyped consonant.
assert.equal(failure({ direction: 'decode', text: 'xigak-nyrak-humil-bosek-sonax' }),
  'Group 4 does not pass the checksum; a character is probably mistyped.');
assert.equal(failure({ direction: 'decode', text: 'xigak-nyryc-humil-bosek-sonax' }),
  'The final group does not pass the checksum; a character is probably mistyped.');

// ---- UTF-8: one, two, three and four byte sequences and their refusals.
assert.equal(C.hexOf(C.toBytes('A')), '41');
assert.equal(C.hexOf(C.toBytes('\u00e9')), 'c3a9');
assert.equal(C.hexOf(C.toBytes('\u20ac')), 'e282ac');
assert.equal(C.hexOf(C.toBytes('\ud83d\ude00')), 'f09f9880');
assert.equal(C.fromBytes([0x41, 0xc3, 0xa9, 0xe2, 0x82, 0xac, 0xf0, 0x9f, 0x98, 0x80]), 'A\u00e9\u20ac\ud83d\ude00');
assert.equal(C.fromBytes([0x80]), null, 'a lone continuation byte is not text');
assert.equal(C.fromBytes([0xc3]), null, 'a truncated two byte sequence is not text');
assert.equal(C.fromBytes([0xc0, 0x80]), null, 'an overlong two byte sequence is not text');
assert.equal(C.fromBytes([0xed, 0xa0, 0x80]), null, 'an encoded surrogate is not text');
assert.equal(C.fromBytes([0xf5, 0x80, 0x80, 0x80]), null, 'a code point above U+10FFFF is not text');
assert.equal(failure({ direction: 'encode', format: 'text', text: '\ud800' }),
  'The text contains an unpaired surrogate and cannot be encoded as UTF-8.');
assert.equal(failure({ direction: 'encode', format: 'text', text: 'ok \udc00' }),
  'The text contains an unpaired surrogate and cannot be encoded as UTF-8.');

// ---- Hex parsing accepts the shapes fingerprints arrive in.
assert.equal(C.hexOf(C.parseHex('de:ad be:ef')), 'deadbeef');
assert.equal(C.hexOf(C.parseHex('0xDE-AD-BE-EF')), 'deadbeef');
assert.equal(C.hexOf(C.parseHex('  ')), '');
assert.equal(failure({ direction: 'encode', format: 'hex', text: 'abc' }),
  'Hex input needs an even number of digits: one byte is two digits.');
assert.equal(failure({ direction: 'encode', format: 'hex', text: 'zz' }),
  'Hex input can only contain the digits 0-9 and the letters a-f.');

// ---- Decoding is tolerant of case, spaces and line wraps from ssh-keygen.
assert.equal(convert({ direction: 'decode', text: '  XIGAK-NYRYK-HUMIL-BOSEK-SONAX\n' }).text, 'Pineapple');
assert.equal(convert({ direction: 'decode', text: 'xigak nyryk humil bosek sonax' }).text, 'Pineapple');
assert.equal(convert({ direction: 'decode', text: 'xexax' }).byteLength, 0);
assert.equal(failure({ direction: 'decode', text: 'xx' }), 'The shortest encoding is xexax, which stands for zero bytes.');

// ---- Structural refusals name what is wrong.
assert.equal(failure({ direction: 'decode', text: '' }), 'Enter a bubble babble string to decode.');
assert.equal(failure({ direction: 'decode', text: '   ' }), 'Enter a bubble babble string to decode.');
assert.equal(failure({ direction: 'decode', text: 'igak-nyryk-humil-bosek-sonax' }),
  'A bubble babble string starts and ends with x, like xigak-nyryk-humil-bosek-sonax.');
assert.equal(failure({ direction: 'decode', text: 'xigak-nyryk-humil-bosek' }),
  'A bubble babble string starts and ends with x, like xigak-nyryk-humil-bosek-sonax.');
assert.equal(failure({ direction: 'decode', text: 'xigak-nyryk-humil-bosek-sonaxq' }),
  'A bubble babble string starts and ends with x, like xigak-nyryk-humil-bosek-sonax.');
assert.equal(failure({ direction: 'decode', text: 'xigaknyrykhumilboseksonax' }),
  'A full group is five letters with a hyphen before the fifth, like xigak-nyryk-humil-bosek-sonax; the last group has three letters.');
assert.equal(failure({ direction: 'decode', text: 'xigak-nyryk-humal-bosek-sonax' }),
  'Group 3 does not pass the checksum; a character is probably mistyped.');

// ---- Non-UTF-8 bytes stay bytes: hex out, no text.
const binary = convert({ direction: 'decode', text: C.encodeBytes([0, 1, 2, 3, 4]) });
assert.equal(binary.hex, '0001020304');
assert.equal(binary.text, null);
assert.equal(binary.readable, false);

// ---- Catalog record: replay every case, then check identity and policy.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record present');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'slug appears once');
assert.equal(record.category, 'Encoding');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.ok(record.testCases.length >= 25, 'the record pins at least 25 cases');
assert.ok(record.sources.length >= 2 && record.sources.every((source) => /^https:\/\//.test(source.url)), 'sources carry https URLs');
for (const testCase of record.testCases) {
  const input = testCase.input;
  if (testCase.expectedError) {
    assert.equal(failure(input), testCase.expectedError, testCase.name);
    continue;
  }
  const result = convert(input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    assert.deepEqual(result[key], expected, testCase.name + ' ' + key);
  }
}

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
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
for (const tag of ['encoding', 'bubble-babble', 'fingerprint', 'ssh', 'checksum']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 7, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
for (const id of ['in-direction', 'in-format', 'in-input']) {
  assert.ok(new RegExp('<label class="f" for="' + id + '">').test(html), 'control has a visible label: ' + id);
}
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'the button keeps a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/<form id="babble-form" novalidate>/.test(html), 'the form is a real form and does not native-validate');
assert.ok(/autocapitalize="off"/.test(html), 'mobile keyboards do not capitalise the input');
assert.ok(/VT_BUBBLE_TEST/.test(html), 'the page exposes its core for this suite');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('bubble babble: 3 published vectors, ' + pineappleMutations.caught + ' caught and ' +
  pineappleMutations.changed + ' changing mutations, ' + trips + ' random round trips, ' +
  record.testCases.length + ' catalog cases and the page contract pass');
