/* Regression checks for the multibase encoder/decoder: the shipped catalog cases, the
   official multibase test vectors replayed in both directions, a differential run
   against Node's Buffer and TextDecoder, round-trip sweeps over all 22 supported
   bases, the refusal edges, the canonical-form check and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'multibase-encoder-decoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMark = '/* multibase-core:start */';
const endMark = '/* multibase-core:end */';
const start = html.indexOf(startMark);
const end = html.indexOf(endMark);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMark.length);
assert.ok(!/document\.|window\.|localStorage|sessionStorage|fetch\(|XMLHttpRequest|TextDecoder/.test(coreSource),
  'the core stays free of DOM, storage, network and host text APIs');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = MultibaseCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');

const hex = (bytes) => bytes.map((byte) => byte.toString(16).padStart(2, '0')).join('');
const spaces = (bytes) => bytes.map((byte) => byte.toString(16).padStart(2, '0')).join(' ');
const fromHex = (value) => value.match(/../g).map((pair) => parseInt(pair, 16));
const run = (input) => (input.code !== undefined ? C.encodeText(input.text, input.code) : C.decode(input.text));
const failure = (input) => {
  try {
    run(input);
  } catch (error) {
    return error.message;
  }
  return null;
};

// ---- Library surface and registry.
assert.equal(C.MAX_INPUT, 8192);
const registry = C.list();
assert.equal(registry.length, 29, 'every row of the multibase table is listed');
assert.equal(registry.filter((entry) => entry.supported).length, 22, '22 bases are converted');
const byBase = {};
for (const entry of registry) byBase[entry.base] = entry;
for (const [base, code, status, supported] of [
  ['base2', '0', 'experimental', true],
  ['base8', '7', 'draft', true],
  ['base10', '9', 'draft', true],
  ['base16', 'f', 'final', true],
  ['base16upper', 'F', 'final', true],
  ['base32', 'b', 'final', true],
  ['base32z', 'h', 'draft', true],
  ['base36', 'k', 'draft', true],
  ['base36upper', 'K', 'draft', true],
  ['base58btc', 'z', 'final', true],
  ['base58flickr', 'Z', 'experimental', true],
  ['base64', 'm', 'final', true],
  ['base64pad', 'M', 'experimental', true],
  ['base64url', 'u', 'final', true],
  ['base64urlpad', 'U', 'final', true],
  ['base45', 'R', 'draft', false],
  ['proquint', 'p', 'experimental', false],
  ['base256emoji', '\u{1F680}', 'experimental', false],
]) {
  assert.ok(byBase[base], `registry lists ${base}`);
  assert.equal(byBase[base].code, code, `${base} prefix`);
  assert.equal(byBase[base].status, status, `${base} status`);
  assert.equal(byBase[base].supported, supported, `${base} support`);
}
// The reserved rows share the name "none", so they are checked by their prefix.
for (const code of ['\u0000', '1', 'Q', '/']) {
  const entry = registry.find((item) => item.code === code);
  assert.ok(entry, `reserved prefix ${JSON.stringify(code)} is listed`);
  assert.equal(entry.status, 'reserved', `${JSON.stringify(code)} is reserved`);
  assert.equal(entry.supported, false, `${JSON.stringify(code)} is not converted`);
}

// ---- The catalog cases replay exactly.
let golden = 0;
let boundary = 0;
let validation = 0;
for (const testCase of record.testCases) {
  const input = JSON.parse(JSON.stringify(testCase.input || {}));
  if (testCase.expectedError !== undefined) {
    validation += 1;
    assert.equal(failure(input), testCase.expectedError, testCase.name);
    continue;
  }
  const result = run(input);
  if (testCase.kind === 'golden') golden += 1;
  else boundary += 1;
  for (const [key, value] of Object.entries(testCase.expected)) {
    if (key === 'bytes') assert.deepEqual(Array.from(result.bytes), value, testCase.name);
    else assert.deepEqual(result[key], value, `${testCase.name}: ${key}`);
  }
}
assert.equal(golden, 12, 'twelve golden cases');
assert.equal(boundary, 7, 'seven boundary cases');
assert.equal(validation, 5, 'five validation cases');

// ---- The official multibase vectors, both directions.
const vectors = require('./multibase_vectors.cjs');
let decodedVectors = 0;
let skippedVectors = 0;
for (const row of vectors) {
  const entry = byBase[row.encoding];
  assert.ok(entry, `vector names a registered encoding: ${row.encoding}`);
  if (!entry.supported) {
    skippedVectors += 1;
    assert.equal(failure({ text: row.encoded }), `${row.encoding} (prefix ${entry.code}) is registered as a multibase encoding, but this page does not convert it.`, row.encoding);
    continue;
  }
  const result = C.decode(row.encoded);
  assert.equal(hex(result.bytes), row.hex, `${row.file} ${row.encoding} decodes`);
  assert.equal(result.canonical, row.canonical, `${row.file} ${row.encoding} canonical flag`);
  if (row.canonical) {
    assert.equal(C.encodeBytes(fromHex(row.hex), entry.code), row.encoded, `${row.file} ${row.encoding} re-encodes`);
  }
  decodedVectors += 1;
}
assert.equal(decodedVectors, 78, '78 published vectors decode');
assert.equal(skippedVectors, 3, 'the three base256emoji vectors are reported as unsupported');

// ---- Differential run against Buffer for the bases Node can spell itself.
const samples = [
  [0x00], [0xff], [0x00, 0x00], [0x79], [0x79, 0x65], [0x79, 0x65, 0x73],
  Array.from(Buffer.from('yes mani !')), Array.from(Buffer.from('Grüße, 世界 🙂', 'utf8')),
  [0x00, 0x00, 0x00, 0x2a], Array.from({ length: 32 }, (_, i) => (i * 37) % 256),
];
for (const bytes of samples) {
  const buffer = Buffer.from(bytes);
  assert.equal(C.encodeBytes(bytes, 'f'), 'f' + buffer.toString('hex'), 'base16');
  assert.equal(C.encodeBytes(bytes, 'F'), 'F' + buffer.toString('hex').toUpperCase(), 'base16upper');
  assert.equal(C.encodeBytes(bytes, 'm'), 'm' + buffer.toString('base64').replace(/=+$/, ''), 'base64');
  assert.equal(C.encodeBytes(bytes, 'M'), 'M' + buffer.toString('base64'), 'base64pad');
  assert.equal(C.encodeBytes(bytes, 'u'), 'u' + buffer.toString('base64url').replace(/=+$/, ''), 'base64url');
  assert.equal(C.encodeBytes(bytes, 'U'), 'U' + buffer.toString('base64url').padEnd(Math.ceil(buffer.toString('base64url').length / 4) * 4, '='), 'base64urlpad');
  assert.deepEqual(Array.from(C.decode('f' + buffer.toString('hex')).bytes), bytes, 'base16 decodes');
  assert.deepEqual(Array.from(C.decode('m' + buffer.toString('base64').replace(/=+$/, '')).bytes), bytes, 'base64 decodes');
  // base2 is the bit string of the bytes, one character per bit.
  assert.equal(C.encodeBytes(bytes, '0'), '0' + Array.from(buffer).map((byte) => byte.toString(2).padStart(8, '0')).join(''), 'base2');
  // base10 is the decimal value of the whole byte string, with one zero per leading zero byte.
  const zeros = bytes.findIndex((byte) => byte !== 0);
  const leading = zeros === -1 ? bytes.length : zeros;
  const value = BigInt('0x' + (buffer.toString('hex') || '0'));
  assert.equal(C.encodeBytes(bytes, '9'),
    '9' + '0'.repeat(leading) + (value === 0n ? '' : value.toString(10)), 'base10');
  // base36 parses back to the same integer.
  const body36 = C.encodeBytes(bytes, 'k').slice(1);
  let value36 = 0n;
  for (const symbol of body36.slice(leading)) value36 = value36 * 36n + BigInt(parseInt(symbol, 36));
  assert.equal(value36, BigInt('0x' + (buffer.toString('hex') || '0')), 'base36 value');
  // base58 uses its own alphabet and the same leading-zero rule.
  const body58 = C.encodeBytes(bytes, 'z').slice(1);
  const ALPHA58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  let value58 = 0n;
  for (const symbol of body58.slice(leading)) value58 = value58 * 58n + BigInt(ALPHA58.indexOf(symbol));
  assert.equal(value58, BigInt('0x' + (buffer.toString('hex') || '0')), 'base58 value');
}

// ---- Round trip through every supported base, including awkward lengths.
let seed = 12345;
const next = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed % 256;
};
let roundTrips = 0;
for (const entry of registry.filter((item) => item.supported)) {
  for (const length of [1, 2, 3, 4, 5, 6, 7, 8, 9, 15, 16, 17, 31, 32, 33, 64]) {
    const bytes = Array.from({ length }, next);
    const encoded = C.encodeBytes(bytes, entry.code);
    const back = C.decode(encoded);
    assert.deepEqual(Array.from(back.bytes), bytes, `${entry.base} round trip of ${length} bytes`);
    assert.equal(back.canonical, true, `${entry.base} re-encoding is canonical`);
    assert.equal(back.code, entry.code, `${entry.base} prefix survives the round trip`);
    roundTrips += 1;
  }
}
assert.equal(roundTrips, 22 * 16, 'round trips cover every base and every length');

// ---- The canonical check catches a spelling that decodes but is not canonical.
const caseVariants = [
  ['f796573206D616E692021', 'f796573206d616e692021', 'base16'],
  ['F796573206d616e692021', 'F796573206D616E692021', 'base16upper'],
  ['bnbswy3dpeB3W64TMMQ', 'bnbswy3dpeb3w64tmmq', 'base32'],
  ['KfUVrSIVVnFRbJWAJo', 'KFUVRSIVVNFRBJWAJO', 'base36upper'],
  ['hYbhskh3ypiosh4jyrr', 'hybhskh3ypiosh4jyrr', 'base32z'],
];
for (const [text, canonical, base] of caseVariants) {
  const result = C.decode(text);
  assert.equal(result.base, base, text);
  assert.equal(result.canonical, false, `${text} is not canonical`);
  assert.equal(result.canonicalString, canonical, `${text} canonical spelling`);
  assert.ok(result.notes[0].includes(canonical), 'the note names the canonical spelling');
}

// ---- Refusals, with the exact copy the page shows.
const refusals = [
  ['', 'Paste a multibase string: its first character is the prefix that names the encoding.'],
  ['x1', '\u201cx\u201d is not a multibase prefix. The first character names the encoding: 0 base2, f base16, b base32, z base58btc, m base64, u base64url.'],
  ['1abc', '\u201c1\u201d is reserved in the multibase table and names no encoding.'],
  ['RABC', 'base45 (prefix R) is registered as a multibase encoding, but this page does not convert it.'],
  ['\u{1F680}abc', 'base256emoji (prefix \u{1F680}) is registered as a multibase encoding, but this page does not convert it.'],
  ['f', 'The prefix \u201cf\u201d is not followed by any digits.'],
  ['bA', 'That base32 string does not hold whole bytes: its last character leaves 5 bits unused.'],
  ['meWVzIG1hbmkgIR', 'The trailing 4 bits are not zero, so this is not a canonical base64 encoding.'],
  ['z0OIl', 'Invalid base58btc symbol \u201c0\u201d at position 2.'],
  ['bMZXW6===', 'The \u201c=\u201d padding character is not part of base32; this is the unpadded variant.'],
  ['cab4wk4zanvqw42jaee=====', 'The padding is the wrong length: 18 base32pad characters need 6 \u201c=\u201d.'],
  ['MAAAA===', 'The padding is the wrong length: 4 base64pad characters need 0 \u201c=\u201d.'],
  ['9ab', 'Invalid base10 symbol \u201ca\u201d at position 2.'],
  ['k-1', 'Invalid base36 symbol \u201c-\u201d at position 2.'],
];
for (const [text, message] of refusals) {
  assert.equal(failure({ text }), message, text);
}
assert.equal(failure({ text: '', code: 'm' }), 'Type the text to encode.', 'empty text');
assert.equal(failure({ text: 'abc', code: 'R' }), '\u201cR\u201d does not name a base this page can encode.', 'unsupported encode prefix');
assert.throws(() => C.encodeBytes([], 'm'), /no bytes to encode/);

// ---- UTF-8 handling agrees with the host and refuses unpaired surrogates.
const utf8Samples = [
  Buffer.from('yes mani !'), Buffer.from([0x24]), Buffer.from([0xc2, 0xa2]), Buffer.from([0xe2, 0x82, 0xac]),
  Buffer.from([0xf0, 0x9f, 0x98, 0x80]), Buffer.from([0xc0, 0xaf]), Buffer.from([0xe0, 0x80, 0xaf]),
  Buffer.from([0xed, 0xa0, 0x80]), Buffer.from([0xf4, 0x90, 0x80, 0x80]), Buffer.from([0xff]), Buffer.from([0x80]),
  Buffer.from('Grüße, 世界 🙂', 'utf8'),
];
for (const buffer of utf8Samples) {
  const ours = C.utf8Decode(Array.from(buffer));
  let valid = true;
  let text = '';
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    valid = false;
  }
  assert.equal(ours.valid, valid, 'UTF-8 validity of ' + buffer.toString('hex'));
  if (valid) assert.equal(ours.text, text, 'UTF-8 text of ' + buffer.toString('hex'));
  if (valid) assert.deepEqual(Array.from(C.utf8Encode(text)), Array.from(buffer), 'UTF-8 re-encode of ' + buffer.toString('hex'));
}
for (const text of ['', 'ascii', '\u0000', 'é', '世界', '🙂🙂', 'a\u0301']) {
  assert.deepEqual(Array.from(C.utf8Encode(text)), Array.from(Buffer.from(text, 'utf8')), 'encode ' + JSON.stringify(text));
}
assert.throws(() => C.utf8Encode('\ud800'), /unpaired UTF-16 surrogate/);
assert.throws(() => C.utf8Encode('\udc00x'), /unpaired UTF-16 surrogate/);

// ---- Display helpers.
assert.equal(C.hexOf([0, 1, 15, 16, 255]), '00 01 0f 10 ff');
assert.equal(spaces(C.decode('z7paNL19xttacUY').bytes), '79 65 73 20 6d 61 6e 69 20 21');
assert.equal(C.decode('z7paNL19xttacUY').codepoint, 'U+007A');
assert.throws(() => C.decode('\u{1F680}abc'), /base256emoji/);

// ---- The page contract: one self-contained document, no network, labelled inputs.
assert.match(html, /<title>Multibase Encoder \/ Decoder &mdash; Virtual Tools<\/title>/);
assert.match(html, /<meta name="description" content="[^"]+">/);
assert.match(html, /<script src="\/assets\/theme-init\.js"><\/script>/);
assert.match(html, /<link rel="stylesheet" href="\/assets\/style\.css">/);
assert.match(html, /<script src="\/assets\/app\.js"><\/script>/);
assert.match(html, /<h1>Multibase Encoder \/ Decoder<\/h1>/);
assert.match(html, /<label for="mode">/);
assert.match(html, /<label for="base">/);
assert.match(html, /<label for="input" id="input-label">/);
assert.match(html, /<form id="multibase-form" novalidate>/);
assert.match(html, /id="out" aria-live="polite"/);
assert.match(html, /id="err" role="alert"/);
assert.match(html, /id="prefix-body"/);
assert.ok(!/on(click|input|change|submit)=/i.test(html), 'no inline handlers');
assert.ok(!/\bhttps?:\/\//.test(html), 'no external URLs in the page');
assert.ok(!/\bfetch\(|XMLHttpRequest|WebSocket|innerHTML/.test(html), 'no network calls or HTML sinks');
assert.equal((html.match(/<option /g) || []).length, 2, 'only the mode select is written in the markup');
assert.ok(html.includes('does not convert'), 'the note names the bases that are registered but not converted');
assert.ok(html.includes('z7paNL19xttacUY'), 'the sample string is the documented example');

// ---- The catalog record stays conservative and cites the table.
assert.equal(record.name, 'Multibase Encoder / Decoder');
assert.equal(record.category, 'Encoding');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.aliases.length, 8);
assert.equal(record.sources.length, 3);
assert.equal(record.sources[0].url, 'https://github.com/multiformats/multibase');
assert.equal(record.sources[1].url, 'https://www.rfc-editor.org/rfc/rfc4648.html');
assert.ok(record.method.length > 900, 'method records the arithmetic');
assert.ok(record.guidance.length > 120, 'guidance says what the tool is for');
for (const tag of ['encoding', 'multibase', 'multiformats', 'prefix', 'conversion']) {
  assert.ok(record.tags.includes(tag), `tag ${tag}`);
}

// ---- Totals move by exactly one and the category keeps growing.
assert.equal(catalog.tools.length, 2969, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2707, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Encoding').length, 76, 'Encoding count');
assert.equal(new Set(catalog.tools.map((tool) => tool.slug)).size, catalog.tools.length, 'slugs stay unique');
