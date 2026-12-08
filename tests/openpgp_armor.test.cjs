/* OpenPGP ASCII armor: the RFC 4880/9580 examples, an independent CRC-24 and
   base64 reference, wrapping, whitespace, tamper behaviour, refusals and the
   page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'openpgp-armor';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* openpgp-armor-core:start */';
const endMarker = '/* openpgp-armor-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {}, TextEncoder, TextDecoder, Uint8Array, Math, Object, Array, String, Error, RegExp, parseInt };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = OpenpgpArmorCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.run(input));
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};

// ---- An independent reference: Buffer for base64, a generated bit table for
// the CRC-24 rather than the page's eight-shift loop.
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let byte = 0; byte < 256; byte += 1) {
    let value = byte << 16;
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value & 0x800000) ? ((value << 1) ^ 0x1864CFB) : (value << 1);
    }
    table[byte] = value & 0xFFFFFF;
  }
  return table;
})();

function referenceCrc(bytes) {
  let crc = 0xB704CE;
  for (const byte of bytes) {
    crc = ((crc << 8) & 0xFFFFFF) ^ CRC_TABLE[(crc >> 16) ^ byte];
  }
  return crc & 0xFFFFFF;
}

function referenceChecksum(bytes) {
  const crc = referenceCrc(bytes);
  return Buffer.from([(crc >> 16) & 0xFF, (crc >> 8) & 0xFF, crc & 0xFF]).toString('base64');
}

function referenceArmor(bytes, type = 'MESSAGE', comment = '', checksum = true) {
  const encoded = Buffer.from(bytes).toString('base64');
  const lines = [];
  for (let index = 0; index < encoded.length; index += 64) lines.push(encoded.slice(index, index + 64));
  const out = ['-----BEGIN PGP ' + type + '-----'];
  if (comment) out.push('Comment: ' + comment);
  out.push('');
  out.push(...lines);
  if (checksum) out.push('=' + referenceChecksum(bytes));
  out.push('-----END PGP ' + type + '-----');
  return out.join('\n') + '\n';
}

// ---- Exported contract.
assert.equal(C.MAX_PAYLOAD_BYTES, 65536);
assert.equal(C.MAX_INPUT_CHARS, 262144);
assert.equal(C.LINE_WIDTH, 64);
assert.deepEqual(plain(C.TYPES), ['MESSAGE', 'PUBLIC KEY BLOCK', 'PRIVATE KEY BLOCK', 'SIGNATURE']);
assert.deepEqual(plain(Object.keys(C)).sort(), ['LINE_WIDTH', 'MAX_INPUT_CHARS', 'MAX_PAYLOAD_BYTES', 'MESSAGES', 'TYPES',
  'armor', 'b64decode', 'b64encode', 'bytesToHex', 'crc24', 'crcB64', 'dearmor', 'run']);

// ---- The checksum is the RFC's CRC-24.
assert.equal(C.crc24(new Uint8Array([])), 0xB704CE, 'the published initial value survives an empty payload');
assert.equal(C.crcB64(new Uint8Array([])), 'twTO');
for (const text of ['', 'a', 'hello\n', 'OpenPGP', '\u00e9\u00e8\u00ea', 'x'.repeat(300)]) {
  const bytes = new TextEncoder().encode(text);
  assert.equal(C.crc24(bytes), referenceCrc(bytes), 'table reference agrees for ' + JSON.stringify(text.slice(0, 12)));
  assert.equal(C.crcB64(bytes), referenceChecksum(bytes), 'checksum text agrees');
}

// ---- RFC 4880 section 6.5's radix-64 examples.
assert.equal(C.b64encode(Uint8Array.from([0x14, 0xFB, 0x9C, 0x03, 0xD9, 0x7E])), 'FPucA9l+');
assert.equal(C.b64encode(Uint8Array.from([0x14, 0xFB, 0x9C, 0x03, 0xD9])), 'FPucA9k=');
assert.equal(C.b64encode(Uint8Array.from([0x14, 0xFB, 0x9C, 0x03])), 'FPucAw==');
assert.equal(C.bytesToHex(C.b64decode('FPucA9l+')), '14FB9C03D97E');
assert.equal(C.bytesToHex(C.b64decode('FPucA9k=')), '14FB9C03D9');
assert.equal(C.bytesToHex(C.b64decode('FPucAw==')), '14FB9C03');
assert.equal(C.bytesToHex(C.b64decode('')), '', 'an empty body decodes to no bytes');

// ---- RFC 4880 section 6.6's published armored message.
const PUBLISHED = `-----BEGIN PGP MESSAGE-----
Version: OpenPrivacy 0.99

yDgBO22WxBHv7O8X7O/jygAEzol56iUKiXmV+XmpCtmpqQUKiQrFqclFqUDBovzS
vBSFjNSiVHsuAA==
=njUN
-----END PGP MESSAGE-----`;
const published = run({ mode: 'dearmor', input: PUBLISHED });
assert.equal(published.blockType, 'MESSAGE');
assert.deepEqual(published.headers, [{ key: 'Version', value: 'OpenPrivacy 0.99' }]);
assert.equal(published.payloadBytes, 58);
assert.equal(published.base64Lines, 2);
assert.equal(published.longestLine, 64);
assert.equal(published.checksumPresent, true);
assert.equal(published.checksumDeclared, 'njUN');
assert.equal(published.checksumComputed, 'njUN');
assert.equal(published.checksumMatches, true);
assert.ok(published.output.startsWith('C838013B6D96C411'), 'the decoded bytes are the armored packet');
assert.equal(published.output.length, 116);
assert.equal(referenceChecksum(Buffer.from(published.output, 'hex')), 'njUN', 'the reference computes the published checksum');

// ---- Armor, then dearmor, and compare against the reference.
const cases = [
  { bytes: Buffer.from(''), type: 'MESSAGE', comment: '', checksum: true },
  { bytes: Buffer.from('hello\n'), type: 'MESSAGE', comment: '', checksum: true },
  { bytes: Buffer.from('abc'), type: 'SIGNATURE', comment: 'note', checksum: true },
  { bytes: Buffer.from([0, 1, 2, 255]), type: 'PUBLIC KEY BLOCK', comment: '', checksum: false },
  { bytes: Buffer.from('h\u00e9llo', 'utf8'), type: 'PRIVATE KEY BLOCK', comment: 'x'.repeat(120), checksum: true }
];
for (const item of cases) {
  const armored = C.armor(item.bytes, { type: item.type, comment: item.comment, checksum: item.checksum });
  assert.equal(armored.output, referenceArmor(item.bytes, item.type, item.comment, item.checksum), 'reference armor: ' + item.type);
  assert.equal(armored.payloadBytes, item.bytes.length);
  if (item.checksum) assert.equal(armored.checksum, referenceChecksum(item.bytes));
  const back = run({ mode: 'dearmor', input: armored.output });
  assert.equal(back.output, item.bytes.toString('hex').toUpperCase(), 'round trip: ' + item.type);
  assert.equal(back.checksumMatches, item.checksum ? true : null);
}

// ---- Seeded random payloads in every block type.
let seed = 20261205;
const random = () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296;
};
for (let trial = 0; trial < 200; trial += 1) {
  const length = Math.floor(random() * 400);
  const bytes = Buffer.alloc(length);
  for (let index = 0; index < length; index += 1) bytes[index] = Math.floor(random() * 256);
  const type = C.TYPES[trial % C.TYPES.length];
  const checksum = trial % 3 !== 0;
  const armored = C.armor(bytes, { type, checksum });
  assert.equal(armored.output, referenceArmor(bytes, type, '', checksum), 'reference armor, trial ' + trial);
  assert.ok(armored.longestLine <= 76, 'no line above the RFC limit');
  const back = C.dearmor(armored.output);
  assert.equal(back.output, bytes.toString('hex').toUpperCase(), 'reference round trip, trial ' + trial);
  assert.equal(back.payloadBytes, length);
  assert.equal(back.checksumMatches, checksum ? true : null);
  assert.equal(back.blockType, type);
}

// ---- Line wrapping: 64 characters on every line but the last.
for (const length of [0, 1, 2, 3, 4, 47, 48, 49, 96, 97, 128, 129]) {
  const bytes = Buffer.alloc(length, 0x41);
  const result = C.armor(bytes, {});
  const encoded = bytes.toString('base64');
  assert.equal(result.base64Chars, encoded.length);
  assert.equal(result.base64Lines, Math.ceil(encoded.length / 64));
  assert.equal(result.longestLine, Math.min(64, encoded.length));
  for (const line of result.output.split('\n').slice(3, 3 + result.base64Lines)) {
    assert.ok(line.length <= 64, 'a written line is at most 64 characters');
  }
}

// ---- Whitespace is ignored inside the data, and text around the block is fine.
const spaced = PUBLISHED.replace('yDgBO22WxBHv7O8X7O', 'yDgB O22W\txBHv7O 8X7O');
assert.equal(run({ mode: 'dearmor', input: spaced }).checksumMatches, true, 'spaces and tabs inside a line');
assert.equal(run({ mode: 'dearmor', input: PUBLISHED.replace(/\n/g, '\r\n') }).payloadBytes, 58, 'CRLF line endings');
assert.equal(run({ mode: 'dearmor', input: 'quoted text\n' + PUBLISHED + '\ntrailing' }).payloadBytes, 58, 'text before and after');
assert.equal(run({ mode: 'dearmor', input: '  ' + PUBLISHED.replace('-----BEGIN', '   -----BEGIN') }).payloadBytes, 58, 'indented BEGIN line');
const eighty = '-----BEGIN PGP MESSAGE-----\n\n' + Buffer.alloc(60, 7).toString('base64') + '\n-----END PGP MESSAGE-----';
assert.equal(Buffer.alloc(60, 7).toString('base64').length, 80);
const accepted = run({ mode: 'dearmor', input: eighty });
assert.equal(accepted.payloadBytes, 60, 'a single 80-character line is read');
assert.equal(accepted.longestLine, 80);

// ---- A missing or disagreeing checksum is reported, never a refusal.
const withoutChecksum = PUBLISHED.replace('=njUN\n', '');
const noCrc = run({ mode: 'dearmor', input: withoutChecksum });
assert.equal(noCrc.checksumPresent, false);
assert.equal(noCrc.checksumMatches, null);
assert.equal(noCrc.payloadBytes, 58);
const tampered = PUBLISHED.replace('DBovzS', 'DBovzT');
const mismatch = run({ mode: 'dearmor', input: tampered });
assert.equal(mismatch.checksumMatches, false, 'a damaged body is flagged');
assert.equal(mismatch.checksumDeclared, 'njUN');
assert.notEqual(mismatch.output, published.output);
assert.equal(mismatch.payloadBytes, 58);

// ---- Multipart armor is read, not produced.
const multipart = PUBLISHED.replace('-----BEGIN PGP MESSAGE-----', '-----BEGIN PGP MESSAGE, PART 1/2-----')
  .replace('-----END PGP MESSAGE-----', '-----END PGP MESSAGE, PART 1/2-----');
assert.equal(run({ mode: 'dearmor', input: multipart }).blockType, 'MESSAGE, PART 1/2');
assert.equal(failure({ mode: 'armor', input: 'x', type: 'MESSAGE, PART 1/2' }), 'Pick an armor block type from the list.');

// ---- Hex input.
assert.equal(run({ mode: 'armor', input: '14 fb 9c 03 d9 7e', format: 'hex' }).checksum, 'abPZ');
assert.equal(run({ mode: 'armor', input: '0x14FB9C03D97E', format: 'hex' }).checksum, 'abPZ');
assert.equal(failure({ mode: 'armor', input: 'abc', format: 'hex' }),
  'Hexadecimal input needs an even number of digits; it has 3.');
assert.equal(failure({ mode: 'armor', input: '4G', format: 'hex' }),
  'The payload has a character that is not a hexadecimal digit: G.');

// ---- Refusals stay specific.
assert.equal(failure({ mode: 'dearmor', input: '' }),
  'Paste an armored block that starts with -----BEGIN PGP MESSAGE-----.');
assert.equal(failure({ mode: 'dearmor', input: ' \n\t ' }),
  'Paste an armored block that starts with -----BEGIN PGP MESSAGE-----.');
assert.equal(failure({ mode: 'dearmor', input: 'hello' }),
  'Start the armored block with a -----BEGIN PGP MESSAGE----- line.');
assert.equal(failure({ mode: 'dearmor', input: '-----BEGIN PGP MESSAGE----' }),
  'The -----BEGIN line must end with five dashes.');
assert.equal(failure({ mode: 'dearmor', input: '-----BEGIN PGP MESSAGE-----\n\nYWJj\n-----END PGP SIGNATURE-----' }),
  'The block ends with -----END PGP SIGNATURE----- but began with -----BEGIN PGP MESSAGE-----.');
assert.equal(failure({ mode: 'dearmor', input: '-----BEGIN PGP MESSAGE-----\nComment no colon\n\nYWJj\n-----END PGP MESSAGE-----' }),
  'Armor headers are "Key: Value" pairs; this line has no colon: Comment no colon.');
assert.equal(failure({ mode: 'dearmor', input: '-----BEGIN PGP MESSAGE-----\n\nYWJj\n=abc\n-----END PGP MESSAGE-----' }),
  'The checksum line must be = and four base64 characters.');
assert.equal(failure({ mode: 'dearmor', input: '-----BEGIN PGP MESSAGE-----\n\nYWJ\n-----END PGP MESSAGE-----' }),
  'The base64 data is not a multiple of four characters; its padding may be missing.');
assert.equal(failure({ mode: 'dearmor', input: '-----BEGIN PGP MESSAGE-----\n\nYW@j\n-----END PGP MESSAGE-----' }),
  'The armored data contains a character that is not in the base64 alphabet: @.');
assert.equal(failure({ mode: 'dearmor', input: '-----BEGIN PGP MESSAGE-----\n\nYW=j\n-----END PGP MESSAGE-----' }),
  'The armored data contains a character that is not in the base64 alphabet: =.');
assert.equal(failure({ mode: 'dearmor', input: '-----BEGIN PGP MESSAGE-----\n\nYWJj' }),
  'The armored block has no matching -----END PGP line.');
assert.equal(failure({ mode: 'armor', input: 'x', type: 'BOGUS' }), 'Pick an armor block type from the list.');
assert.equal(failure({ mode: 'armor', input: 'x', format: 'octal' }), 'Pick text or hexadecimal for the payload.');
assert.equal(failure({ mode: 'armor', input: 'x', comment: 'c'.repeat(121) }),
  'Keep the comment under 120 characters so its header line survives transport.');
assert.equal(failure({ mode: 'flip', input: 'x' }), 'Pick armor or dearmor.');

// ---- Limits are inclusive.
const atLimit = C.run({ mode: 'armor', input: 'a'.repeat(65536) });
assert.equal(atLimit.payloadBytes, 65536);
assert.equal(atLimit.base64Lines, 1366);
assert.equal(failure({ mode: 'armor', input: 'a'.repeat(65537) }),
  'That is more than 65,536 bytes; split the payload into smaller pieces.');
assert.equal(failure({ mode: 'armor', input: 'a'.repeat(262145) }),
  'That is more than 262,144 characters; split the block into smaller pieces.');
const bigBlock = C.run({ mode: 'armor', input: 'a'.repeat(65536) }).output;
assert.equal(C.dearmor(bigBlock).payloadBytes, 65536, 'the largest accepted block decodes');

// ---- Text previews escape control characters and refuse invalid UTF-8.
assert.equal(C.dearmor(C.armor(new TextEncoder().encode('a\tb\nc')).output).preview, 'a\\tb\\nc');
assert.equal(C.dearmor(C.armor(new TextEncoder().encode('plain')).output).text, 'plain');
assert.equal(C.dearmor(C.armor(Uint8Array.from([0xFF, 0xFE])).output).text, null, 'invalid UTF-8 has no text form');
assert.equal(C.dearmor(C.armor(Uint8Array.from([0xFF, 0xFE])).output).output, 'FFFE');

// ---- Catalog replay.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');
assert.equal(record.name, 'OpenPGP ASCII Armor Encoder / Decoder');
assert.equal(record.category, 'Encoding');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.sources.length, 2, 'both RFCs are cited');
assert.match(record.sources[0].url, /rfc4880/);
assert.match(record.sources[1].url, /rfc9580/);
assert.equal(record.testCases.length, 16, '16 catalog cases');
assert.equal(record.testCases.filter((entry) => entry.kind === 'golden').length, 6);
assert.equal(record.testCases.filter((entry) => entry.kind === 'boundary').length, 5);
assert.equal(record.testCases.filter((entry) => entry.kind === 'validation').length, 5);

for (const testCase of record.testCases) {
  const input = plain(testCase.input);
  if (testCase.expected.error) {
    assert.equal(failure(input), testCase.expected.error, 'refusal: ' + testCase.name);
    continue;
  }
  const result = run(input);
  for (const key of ['output', 'blockType', 'payloadBytes', 'base64Chars', 'base64Lines', 'longestLine',
    'checksum', 'checksumPresent', 'checksumDeclared', 'checksumComputed', 'checksumMatches']) {
    if (testCase.expected[key] !== undefined) {
      assert.deepEqual(result[key], testCase.expected[key], testCase.name + ' ' + key);
    }
  }
}

// ---- The catalog is the single place a slug, name or alias may live.
const names = new Map();
for (const tool of catalog.tools) {
  for (const value of [tool.name, ...(tool.aliases || [])]) {
    const key = value.toLowerCase();
    if (!names.has(key)) names.set(key, new Set());
    names.get(key).add(tool.slug);
  }
}
for (const value of [record.name, ...record.aliases]) {
  const owners = names.get(value.toLowerCase());
  assert.equal(owners.size, 1, 'name or alias belongs to one tool: ' + value);
  assert.ok(owners.has(slug), 'name or alias belongs to this tool: ' + value);
}

// ---- Catalog totals and the category this tool joins.
assert.equal(catalog.tools.length, 2820, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2559, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Encoding').length, 69, 'Encoding count');

// ---- Page contract.
assert.ok(/<h1>OpenPGP ASCII Armor Encoder \/ Decoder<\/h1>/.test(html), 'heading');
assert.ok(/<form id="armor-form" novalidate>/.test(html), 'form');
for (const id of ['input', 'input-label', 'input-hint', 'err', 'run', 'copy', 'clear', 'status',
  'out', 'out-label', 'out-text', 'stats', 'details-body', 'block-type', 'format', 'comment', 'checksum']) {
  assert.ok(html.includes('id="' + id + '"'), 'element id: ' + id);
}
assert.ok(/<input type="radio" name="mode" id="m-dearm" value="dearmor" checked>/.test(html), 'dearmor is the default');
assert.ok(/<label for="m-arm">Armor<\/label>/.test(html), 'armor label');
assert.ok(/<button type="submit" id="run">Armor bytes<\/button>/.test(html), 'submit button');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/0xB704CE/.test(html) && /0x864CFB/.test(html), 'the CRC parameters are stated');
assert.ok(/76 characters/.test(html), 'the RFC line limit is stated');
assert.ok(/no packet parsing, encryption, signature checking or key material/.test(html), 'the scope is stated');
assert.ok(/65,536/.test(html) && /262,144/.test(html), 'the caps are stated');
assert.ok(!/https?:\/\//.test(html), 'no off-site links or requests');
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'no inline event handlers');
