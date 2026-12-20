/* QUIC packet header decoder: the first byte's form and type bits, both
   connection IDs, an Initial token, the variable-length Length field, Retry
   tokens and Version Negotiation lists, the header protection caveat, a
   builder sweep, the RFC sample packets, the catalog replay and the page
   contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'quic-packet-header-decoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* quic-header-core:start */';
const endMarker = '/* quic-header-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {}, BigInt };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = QuicHeaderCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.decode(input));
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};
const hexstr = (bytes) => bytes.map((value) => (value < 16 ? '0' : '') + value.toString(16)).join(' ');
const bytesOf = (text) => (text.replace(/\s+/g, '').match(/../g) || []).map((pair) => parseInt(pair, 16));

// ---- The published tables and the parser's input handling.
assert.equal(C.MAX_CID, 20);
assert.equal(C.DEFAULT_DCID_LENGTH, 8);
assert.deepEqual(plain(C.TYPES_V1), ['Initial', '0-RTT', 'Handshake', 'Retry']);
assert.deepEqual(plain(C.TYPES_V2), ['Retry', 'Initial', '0-RTT', 'Handshake']);
assert.equal(C.versionName(1), 'QUIC version 1 (RFC 9000)');
assert.equal(C.versionName(0x6b3343cf), 'QUIC version 2 (RFC 9369)');
assert.equal(C.versionName(0x0a0a0a0a), null);
assert.equal(C.bitString(1, 2), '0b01');
assert.deepEqual(plain(C.parseBytes('c0:00:0x00')), [0xc0, 0x00, 0x00], 'colons and 0x prefixes are accepted');
assert.deepEqual(plain(C.parseBytes('0000: c0 00,00')), [0xc0, 0x00, 0x00], 'dump offsets and commas are skipped');
assert.equal(failure(''), 'Paste the hex bytes of a QUIC packet, starting at its first byte.');
assert.equal(failure('zz'), '"zz" is not a hex byte.');
assert.equal(failure('c3a'), '"c3a" has an odd number of hex digits.');

// ---- RFC 9000 Appendix A.1 sample variable-length integers.
const varint = (text) => C.readVarint(bytesOf(text), 0, 'length');
assert.equal(String(varint('c2 19 7c 5e ff 14 e8 8c').value), '151288809941952652', 'eight-byte varint');
assert.equal(varint('c2 19 7c 5e ff 14 e8 8c').width, 8);
assert.equal(String(varint('9d 7f 3e 7d').value), '494878333', 'four-byte varint');
assert.equal(varint('9d 7f 3e 7d').width, 4);
assert.equal(String(varint('7b bd').value), '15293', 'two-byte varint');
assert.equal(String(varint('25').value), '37', 'one-byte varint');
assert.equal(String(varint('40 25').value), '37', 'a non-minimal encoding decodes to the same value');
assert.equal(varint('40 25').width, 2, 'a non-minimal encoding keeps its width');

// ---- The default sample packet.
const sample = run(C.DEFAULT_HEX);
assert.equal(sample.form, 'long');
assert.equal(sample.packetType, 'Initial');
assert.equal(sample.version, 1);
assert.equal(sample.dcidLength, 8);
assert.equal(sample.dcid, '83 94 c8 f0 3e 51 57 08');
assert.equal(sample.scidLength, 4);
assert.equal(sample.scid, '9a 3b 1c 4d');
assert.equal(sample.tokenLength, 0);
assert.equal(sample.lengthValue, 24);
assert.equal(sample.lengthWidth, 1);
assert.equal(sample.headerBytes, 21);
assert.equal(sample.afterLength, 24);
assert.deepEqual(sample.notes, [], 'the default sample warns about nothing');
assert.equal(sample.headline, 'Initial packet, QUIC version 1');

// ---- RFC 9001 Appendix A sample packets, field by field.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
const caseByName = (needle) => {
  const found = record.testCases.filter((testCase) => testCase.name.includes(needle));
  assert.equal(found.length, 1, 'one catalog case for ' + needle);
  return found[0];
};

const client = run(caseByName('client Initial').input);
assert.equal(client.packetType, 'Initial');
assert.equal(client.dcid, '83 94 c8 f0 3e 51 57 08', 'RFC 9001 A.2 connection ID');
assert.equal(client.scidLength, 0);
assert.equal(client.lengthValue, 1182, 'RFC 9001 A.2 length');
assert.equal(client.lengthWidth, 2);
assert.equal(client.headerBytes, 18);
assert.equal(client.afterLength, 1182, 'the complete packet matches its own length field');
assert.equal(client.packetNumberLength, 1, 'the protected bits read one byte');
assert.deepEqual(client.notes, []);

const server = run(caseByName('server Initial').input);
assert.equal(server.dcidLength, 0);
assert.equal(server.scid, 'f0 67 a5 50 2a 42 62 b5', 'RFC 9001 A.3 connection ID');
assert.equal(server.lengthValue, 117);
assert.equal(server.afterLength, 117);
assert.deepEqual(server.notes, []);

const retry = run(caseByName('Retry packet with a five-byte token').input);
assert.equal(retry.packetType, 'Retry');
assert.equal(retry.tokenLength, 5, 'RFC 9001 A.4 token length');
assert.equal(retry.token, '74 6f 6b 65 6e', 'RFC 9001 A.4 token bytes');
assert.equal(retry.headerBytes, 15);
assert.equal(retry.afterLength, 21, 'token plus the 16-byte tag');
assert.equal(retry.packetNumberLength, null, 'a Retry packet carries no packet number');
assert.equal(retry.notes.length, 1, 'the page says the integrity tag is not checked');

const short = run(caseByName('ChaCha20 short header').input);
assert.equal(short.form, 'short');
assert.equal(short.packetType, '1-RTT');
assert.equal(short.version, null);
assert.equal(short.dcidLength, 0);
assert.equal(short.afterLength, 20);
assert.equal(short.packetNumberLength, 1, 'the protected bits read one byte');
assert.deepEqual(short.notes, []);

// The version 2 type remapping is what distinguishes 0b01 and 0b00 from version 1.
const versionTwoInitial = run(caseByName('Version 2 Initial').input);
assert.equal(versionTwoInitial.version, 0x6b3343cf);
assert.equal(versionTwoInitial.packetType, 'Initial', 'version 2 type 0b01 is an Initial');
const versionTwoRetry = run(caseByName('Version 2 Retry').input);
assert.equal(versionTwoRetry.packetType, 'Retry', 'version 2 type 0b00 is a Retry');

// ---- An Initial with a token, and the short header's fixed connection ID length.
const tokenPacket = bytesOf('c0 00 00 00 01 04 01 02 03 04 00 03 aa bb cc 08 01 02 03 04 05 06 07 08');
const withToken = run(hexstr(tokenPacket));
assert.equal(withToken.tokenLength, 3);
assert.equal(withToken.token, 'aa bb cc');
assert.equal(withToken.lengthValue, 8);
assert.equal(withToken.headerBytes, 16);
assert.equal(withToken.afterLength, 8);

const shortOne = run({ hex: '40 01 02 03 00 09 08 07', dcidLength: 3 });
assert.equal(shortOne.dcid, '01 02 03');
assert.equal(shortOne.packetNumberLength, 1);
assert.equal(shortOne.afterLength, 4);
assert.equal(failure({ hex: '40 01 02 03 00 09 08 07', dcidLength: 21 }),
  'The destination connection ID length must be a whole number from 0 to 20.');
assert.equal(failure({ hex: '40 01 02', dcidLength: '4' }),
  'With a 4-byte destination connection ID a short header needs at least 6 bytes including one packet number '
  + 'byte; 3 bytes were pasted.', 'a four-byte connection ID does not fit the paste');
assert.equal(run({ hex: '40 01 02 03 00 09 08 07', dcidLength: '3' }).dcid, '01 02 03', 'the option accepts text');

// ---- Refusals.
assert.equal(failure('c0'), 'A QUIC long header needs at least 7 bytes: the first byte, the 4-byte version and '
  + 'a length byte for each connection ID; 1 byte was pasted.');
assert.equal(failure('00 11 22 33'), 'The fixed bit (0x40) of the first byte is 0. RFC 9000 section 17.3 says a '
  + 'short header packet with that value is not valid in this version.');
assert.equal(failure('80 00 00 00 01 00 00'), 'The fixed bit (0x40) of the first byte is 0. RFC 9000 section 17.2 '
  + 'says a long header packet with that value is not valid in this version.');
assert.equal(failure('c3 00 00 00 01 15 83 94'), 'The destination connection ID length byte is 21, but version 1 '
  + 'and version 2 allow at most 20 bytes (RFC 9000 section 17.2).');
assert.equal(failure('c3 00 00 00 01 08 83 94'), 'The destination connection ID needs 8 bytes but only 2 bytes remain.');
assert.equal(failure('c3 00 00 00 01 00 08 01 02 03 04'), 'The source connection ID needs 8 bytes but '
  + 'only 4 bytes remain.');
assert.equal(failure('f0 00 00 00 01 00 01 aa 03 04'), 'A Retry packet needs a non-empty token and a 16-byte Retry '
  + 'Integrity Tag, so at least 17 bytes must follow the source connection ID; 2 bytes do.');
assert.ok(failure('c0 00 00 00 01 00 00 40').includes('is a 2-byte variable-length integer'),
  'a length field cut in half is refused');

// ---- A builder sweep: build from fields, decode, compare.
let seed = 20261216;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const pick = (list) => list[Math.floor(random() * list.length)];
const range = (count) => Array.from({ length: count }, () => Math.floor(random() * 256));
const varintBytes = (value, width) => {
  const bytes = [(Math.log2(width) << 6) | (Math.floor(value / 256 ** (width - 1)) & 0x3f)];
  for (let index = 1; index < width; index += 1) {
    bytes.push(Math.floor(value / 256 ** (width - 1 - index)) & 0xff);
  }
  return bytes;
};
const CID_SIZES = [0, 1, 4, 8, 16, 20];
const swept = { long: 0, short: 0 };

for (let iteration = 0; iteration < 400; iteration += 1) {
  const version = pick([1, 0x6b3343cf]);
  const types = version === 1 ? C.TYPES_V1 : C.TYPES_V2;
  const typeBits = Math.floor(random() * 4);
  const name = types[typeBits];
  const dcid = range(pick(CID_SIZES));
  const scid = range(pick(CID_SIZES));
  const token = name === 'Initial' ? range(pick([0, 0, 1, 9, 20])) : [];
  const pnLength = 1 + Math.floor(random() * 4);
  const pn = range(pnLength);
  const lengthWidth = pick([1, 1, 2, 4]);
  const payloadLength = Math.floor(random() * 30);
  const pnBits = pnLength - 1;
  const first = 0xc0 | (typeBits << 4) | (Math.floor(random() * 4) << 2) | pnBits;
  let header = [first, (version >>> 24) & 255, (version >>> 16) & 255, (version >>> 8) & 255, version & 255,
    dcid.length, ...dcid, scid.length, ...scid];
  if (name === 'Retry') {
    const retryToken = range(1 + Math.floor(random() * 10));
    header = header.concat(retryToken, range(16));
    const decoded = run(hexstr(header));
    assert.equal(decoded.packetType, 'Retry', 'sweep retry type ' + iteration);
    assert.equal(decoded.dcid, hexstr(dcid), 'sweep retry dcid ' + iteration);
    assert.equal(decoded.scid, hexstr(scid), 'sweep retry scid ' + iteration);
    assert.equal(decoded.tokenLength, retryToken.length, 'sweep retry token ' + iteration);
    assert.equal(decoded.token, hexstr(retryToken), 'sweep retry token bytes ' + iteration);
    assert.equal(decoded.headerBytes, 7 + dcid.length + scid.length, 'sweep retry header ' + iteration);
    swept.long += 1;
    continue;
  }
  if (name === 'Initial') header = header.concat(varintBytes(token.length, 1), token);
  const length = pnLength + payloadLength;
  header = header.concat(varintBytes(length, lengthWidth), pn, range(payloadLength));
  const decoded = run(hexstr(header));
  const beforeLength = 7 + dcid.length + scid.length + (name === 'Initial' ? 1 + token.length : 0);
  assert.equal(decoded.packetType, name, 'sweep type ' + iteration);
  assert.equal(decoded.typeBits, typeBits, 'sweep type bits ' + iteration);
  assert.equal(decoded.version, version, 'sweep version ' + iteration);
  assert.equal(decoded.dcid, hexstr(dcid), 'sweep dcid ' + iteration);
  assert.equal(decoded.scid, hexstr(scid), 'sweep scid ' + iteration);
  assert.equal(decoded.tokenLength, name === 'Initial' ? token.length : null, 'sweep token ' + iteration);
  assert.equal(decoded.lengthValue, length, 'sweep length ' + iteration);
  assert.equal(decoded.lengthWidth, lengthWidth, 'sweep length width ' + iteration);
  assert.equal(decoded.packetNumberLength, pnLength, 'sweep packet number length ' + iteration);
  assert.equal(decoded.packetNumberHex, hexstr(pn), 'sweep packet number ' + iteration);
  assert.equal(decoded.headerBytes, beforeLength + lengthWidth, 'sweep header bytes ' + iteration);
  assert.equal(decoded.afterLength, length, 'sweep bytes after the length field ' + iteration);
  assert.deepEqual(decoded.notes, [], 'a consistent sweep packet warns about nothing ' + iteration);
  swept.long += 1;
}

for (let iteration = 0; iteration < 100; iteration += 1) {
  const dcidLength = pick(CID_SIZES);
  const dcid = range(dcidLength);
  const pnLength = 1 + Math.floor(random() * 4);
  const pn = range(pnLength);
  const payload = range(Math.floor(random() * 20));
  const first = 0x40 | (Math.floor(random() * 2) << 5) | (Math.floor(random() * 4) << 2) | (pnLength - 1);
  const decoded = run({ hex: hexstr([first, ...dcid, ...pn, ...payload]), dcidLength: dcidLength });
  assert.equal(decoded.form, 'short', 'short sweep form ' + iteration);
  assert.equal(decoded.dcidLength, dcidLength, 'short sweep cid length ' + iteration);
  assert.equal(decoded.dcid, hexstr(dcid), 'short sweep dcid ' + iteration);
  assert.equal(decoded.packetNumberLength, pnLength, 'short sweep packet number length ' + iteration);
  assert.equal(decoded.packetNumberHex, hexstr(pn), 'short sweep packet number ' + iteration);
  assert.equal(decoded.afterLength, pnLength + payload.length, 'short sweep remaining ' + iteration);
  assert.deepEqual(decoded.notes, [], 'a consistent short packet warns about nothing ' + iteration);
  swept.short += 1;
}
assert.equal(swept.long, 400);
assert.equal(swept.short, 100);

// ---- The catalog record and its cases agree with the core.
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
assert.equal(record.name, 'QUIC Packet Header Decoder');
assert.equal(record.category, 'Networking');
assert.equal(record.subcategory, 'Packet analysis');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.equal(record.added, '2026-12-16T11:51:00Z');
assert.ok(record.method.includes('RFC 9000'), 'method names the standard');
assert.ok(record.method.includes('RFC 9001'), 'method names header protection');
assert.ok(record.method.includes('browser'), 'method documents local execution');
assert.ok(record.guidance.length > 300, 'guidance covers the limits');
assert.ok(record.guidance.length < 700, 'guidance stays short enough for the banner');
assert.equal(record.sources.length, 4, 'four sources are cited');
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url)), 'sources carry fetched URLs');
const kindsOf = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(record.testCases.length, 20, 'catalog case count');
assert.equal(kindsOf('golden'), 8, 'eight golden cases');
assert.equal(kindsOf('boundary'), 6, 'six boundary cases');
assert.equal(kindsOf('validation'), 6, 'six validation cases');

let checked = 0;
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expected.expectedError, testCase.name);
    continue;
  }
  const actual = run(testCase.input);
  for (const [key, value] of Object.entries(testCase.expected)) {
    assert.deepEqual(actual[key], value, testCase.name + ' ' + key);
    checked += 1;
  }
}

// The new record's slug, name and aliases must not collide with any other record.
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
for (const tag of ['networking', 'quic', 'packet-analysis', 'wire-format']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
assert.equal(catalog.tools.length, 3113, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2851, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Networking').length, 82, 'Networking count');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 6, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label for="hex">/.test(html), 'the byte field has a label');
assert.ok(/<label for="dcid-length">/.test(html), 'the connection ID length has a label');
assert.ok(/<textarea id="hex"/.test(html), 'the bytes are pasted into a textarea');
assert.ok(/<input id="dcid-length" type="number"/.test(html), 'the connection ID length is a number field');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/<caption>/.test(html), 'the field table is captioned');
assert.ok(/<th scope="row">|<th scope="col">/.test(html), 'the table carries headers');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/overflow-x:auto/.test(html), 'the field table scrolls instead of clipping');
assert.ok(/pre-wrap/.test(html), 'the pasted bytes wrap instead of clipping');
assert.equal((html.match(/<textarea/g) || []).length, 1, 'one textarea');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(html.includes('RFC 9000') && html.includes('RFC 9001'), 'the method names both standards');
assert.ok(html.includes('header protection'), 'the page names header protection');
assert.ok(checked > 200, 'the catalog replays more than two hundred field expectations');

console.log('quic-packet-header-decoder: all checks passed (' + (swept.long + swept.short) +
  ' sweep packets, ' + checked + ' catalog fields)');
