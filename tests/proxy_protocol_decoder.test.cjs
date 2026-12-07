/* PROXY protocol decoder: the version 1 line rules, the version 2 binary
   header, the TLV layout, the CRC32C check, the catalog replay and the page
   contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'proxy-protocol-decoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* proxy-protocol-core:start */';
const endMarker = '/* proxy-protocol-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = ProxyProtocolCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (text) => plain(C.decode(text));
const failure = (text) => {
  try { run(text); } catch (error) { return error.message; }
  return null;
};
const bytesOf = (text) => Array.from(Buffer.from(text, 'hex'));
const textOf = (bytes) => bytes.map((b) => (b < 16 ? '0' : '') + b.toString(16)).join(' ');

// ---- Constants and registry surface.
assert.equal(C.SIGNATURE.length, 12, 'the signature is 12 bytes');
assert.equal(C.SIGNATURE.join(' '), '13 10 13 10 0 13 10 81 85 73 84 10', 'the signature bytes');
assert.equal(Object.keys(C.TLV_TYPES).length, 7, 'every registered TLV type is named');
assert.equal(Object.keys(C.SSL_SUBTYPES).length, 5, 'the five SSL sub-TLV types are named');
assert.equal(Object.keys(C.FAMILY_NAMES).length, 4, 'the four address families are named');
assert.equal(Object.keys(C.PROTOCOL_NAMES).length, 3, 'the three transports are named');
assert.equal(C.DEFAULT_V2.split(/\s+/).length, 86, 'the sample is an 86-byte IPv4 header');
assert.equal(C.DEFAULT_V1.split('\r\n')[0], 'PROXY TCP4 192.168.0.1 192.168.0.11 56324 443');

// ---- The CRC-32C is the Castagnoli one, so the check value of "123456789" holds.
const ascii = (text) => Array.from(text, (c) => c.charCodeAt(0));
assert.equal(C.crc32c(ascii('123456789')), 0xE3069283, 'CRC-32C check value');

// ---- The text parsers the version 1 line is validated with.
assert.deepEqual(plain(C.v4Bytes('192.168.0.1')), [192, 168, 0, 1]);
assert.equal(C.v4Bytes('192.168.0.256'), null, 'an octet above 255 is refused');
assert.equal(C.v4Bytes('192.168.00.1'), null, 'a leading zero is refused');
assert.equal(C.v4Bytes('192.168.0'), null, 'three octets are refused');
assert.deepEqual(plain(C.v6Bytes('2001:db8::1')), [0x20, 0x01, 0x0d, 0xb8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
assert.equal(C.v6Bytes('2001:db8::1::2'), null, 'two double colons are refused');
assert.equal(C.v6Bytes('1:2:3:4:5:6:7:8:9'), null, 'nine groups are refused');
assert.equal(C.v6Bytes('1:2:3:4:5:6:7'), null, 'seven groups without a double colon are refused');
assert.equal(C.ipv6Text(C.v6Bytes('2001:0db8:0000:0000:0000:0000:0000:0001'), 0), '2001:db8::1');
assert.equal(C.ipv6Text(C.v6Bytes('2001:db8:1:2:3:4:5:6'), 0), '2001:db8:1:2:3:4:5:6');
assert.equal(C.utf8([0x65, 0x78, 0x61, 0x6d]), 'exam');

// ---- The page's own sample.
const sample = run(C.DEFAULT_V2);
assert.equal(sample.version, '2');
assert.equal(sample.headline, 'PROXY command, TCP over IPv4');
assert.equal(sample.clientText, '192.0.2.10:56324');
assert.equal(sample.serverText, '198.51.100.20:443');
assert.equal(sample.headerLength, 86);
assert.equal(sample.tlvCount, 4);
assert.equal(sample.crc32cOk, true, 'the sample checksum verifies');
assert.deepEqual(sample.tlvs.map((tlv) => [tlv.typeHex, tlv.name]), [
  ['0x01', 'PP2_TYPE_ALPN'],
  ['0x02', 'PP2_TYPE_AUTHORITY'],
  ['0x20', 'PP2_TYPE_SSL'],
  ['0x03', 'PP2_TYPE_CRC32C'],
]);
assert.equal(sample.summary[0][0], 'Version');
assert.deepEqual(sample.summary[1], ['Command', 'PROXY']);

const v1Sample = run(C.DEFAULT_V1);
assert.equal(v1Sample.version, '1');
assert.equal(v1Sample.headerLength, 47);
assert.equal(v1Sample.payloadBytes, 16);
assert.equal(v1Sample.clientText, '192.168.0.1:56324');

// ---- A browser textarea stores a pasted line with LF, and that is accepted.
const lfLine = run('PROXY TCP4 192.168.0.1 192.168.0.11 56324 443\n');
assert.equal(lfLine.version, '1');
assert.equal(lfLine.headerLength, 46);
assert.ok(lfLine.notes.some((note) => note.includes('LF')), 'an LF ending is noted');

// ---- Rules that keep a version 1 line exact.
assert.equal(failure('PROXY TCP4 192.168.0.1 192.168.0.11 0443 443\r\n'),
  'The source port "0443" is not a decimal port from 0 to 65535.');
assert.equal(failure('PROXY TCP4 192.168.0.1 192.168.0.11 65536 443\r\n'),
  'The source port "65536" is not a decimal port from 0 to 65535.');
const unknownExtra = run('PROXY UNKNOWN 100.64.0.1\r\n');
assert.equal(unknownExtra.headline, 'PROXY v1, UNKNOWN');
assert.ok(unknownExtra.notes.some((note) => note.includes('UNKNOWN')), 'extra UNKNOWN text is ignored and noted');
assert.equal(failure('PROXY TCP4 192.168.0.1 192.168.0.11 1\r\n'),
  'A TCP4 line carries four fields after the family, but 3 were found.');
assert.equal(failure('PROXY tcp4 192.168.0.1 192.168.0.11 1 2\r\n'),
  'The family "tcp4" is not TCP4, TCP6 or UNKNOWN.');
assert.equal(failure('PROXY TCP6 2001:db8::1 192.168.0.11 1 2\r\n'),
  'The destination address "192.168.0.11" is not a valid IPv6 address.');
assert.equal(failure('PROXY TCP4 192.168.0.1 192.168.0.11 1 2\r'),
  'A version 1 line ends with CRLF, but this one carries a bare CR and no LF.');
assert.equal(failure('PROXY TCP4 192.168.0.1 192.168.0.11 1 2'),
  'A version 1 line ends with CRLF, and no CRLF or LF was found.');

// ---- Version 2 structural errors.
const header = (family, protocol, body) => C.SIGNATURE.concat([0x21, (family << 4) | protocol,
  (body.length >> 8) & 0xFF, body.length & 0xFF], body);
assert.equal(failure(textOf(header(1, 1, []))), 'The length field reads 0 bytes, but AF_INET addresses need 12 before any TLV.');
assert.equal(failure(textOf(C.SIGNATURE.concat([0x31, 0x11, 0, 12]).concat(Array(12).fill(0)))),
  'The version nibble reads 3; the specification accepts only 2.');
assert.equal(failure(textOf(C.SIGNATURE.concat([0x22, 0x11, 0, 12]).concat(Array(12).fill(0)))),
  'Command 2 is unassigned; receivers must drop a header that carries it.');
assert.equal(failure(textOf(C.SIGNATURE.concat([0x21, 0x41, 0, 0]))),
  'Address family 4 is not one of the four the specification defines.');
assert.equal(failure(textOf(C.SIGNATURE.concat([0x21, 0x13, 0, 12]).concat(Array(12).fill(0)))),
  'Transport protocol 3 is not UNSPEC, STREAM or DGRAM.');
assert.equal(failure('ff ff ff'), 'A version 2 header is at least 16 bytes; 3 were pasted.');

// ---- A truncated header decodes what is there and warns.
const truncated = run(textOf(C.SIGNATURE.concat([0x21, 0x11, 0, 12])));
assert.equal(truncated.headerLength, 28);
assert.equal(truncated.clientText, null);
assert.ok(truncated.warnings.join(' ').includes('truncated'));

// ---- LOCAL is accepted even with bytes after the command byte.
const local = run(textOf(C.SIGNATURE.concat([0x20, 0x00, 0, 0])));
assert.equal(local.headline, 'LOCAL command, AF_UNSPEC');
assert.equal(local.clientText, null);
const localBytes = run(textOf(C.SIGNATURE.concat([0x20, 0x00, 0, 3, 0x04, 0x00, 0x00])));
assert.ok(localBytes.notes.join(' ').includes('LOCAL command normally carries no address block'));

// ---- A corrupted CRC32C is reported, not accepted.
const corrupt = C.DEFAULT_V2.split(/\s+/).map((token) => parseInt(token, 16));
corrupt[corrupt.length - 1] ^= 1;
const mismatch = run(textOf(corrupt));
assert.equal(mismatch.crc32cOk, false);
assert.ok(mismatch.warnings.join(' ').includes('does not match'));

// ---- UNIX paths are read as null-terminated strings.
const unixBody = Array(216).fill(0);
for (const [offset, text] of [[0, '/run/a.sock'], [108, '/run/b.sock']]) {
  for (let i = 0; i < text.length; i += 1) unixBody[offset + i] = text.charCodeAt(i);
}
const unix = run(textOf(header(3, 1, unixBody)));
assert.equal(unix.clientText, '/run/a.sock');
assert.equal(unix.serverText, '/run/b.sock');
assert.equal(unix.headerLength, 232);

// ---- The catalog record and its cases agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'PROXY Protocol Decoder');
assert.equal(record.category, 'Networking');
assert.equal(record.subcategory, 'Reference');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.ok(record.description.length > 80, 'description is descriptive');
assert.ok(record.method.includes('version 1'), 'method names the text line');
assert.ok(record.method.includes('CRC-32C'), 'method names the checksum');
assert.ok(record.method.includes('browser'), 'method documents local execution');
assert.equal(record.sources.length, 4, 'four sources are cited');
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url)), 'sources carry fetched URLs');
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(record.testCases.length, 36, 'catalog case count');
assert.equal(kinds('golden'), 12, 'twelve golden cases');
assert.equal(kinds('boundary'), 6, 'six boundary cases');
assert.equal(kinds('validation'), 18, 'eighteen validation cases');

let checked = 0;
for (const testCase of record.testCases) {
  const text = testCase.input.text;
  if (testCase.kind === 'validation') {
    assert.equal(failure(text), testCase.expectedError, testCase.name);
    continue;
  }
  const actual = run(text);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (key === 'tlvs') {
      const have = actual.tlvs.map((tlv) => ({ type: tlv.type, name: tlv.name, length: tlv.length, valueText: tlv.valueText }));
      assert.deepEqual(have, expected, testCase.name + ' tlvs');
    } else {
      assert.equal(actual[key], expected, testCase.name + ' ' + key);
    }
    checked += 1;
  }
}
assert.ok(checked >= 60, 'the cases pin a useful number of fields');

// ---- The new record's slug, name and aliases must not collide with any other record.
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
for (const tag of ['networking', 'proxy-protocol', 'haproxy', 'packet-analysis', 'crc32c']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
assert.equal(catalog.tools.length, 2794, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2533, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Networking').length, 69, 'Networking count');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 4, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label for="input">/.test(html), 'the header field has a label');
assert.ok(/<textarea id="input"/.test(html), 'the header is pasted into a textarea');
assert.ok(/rows="4"/.test(html), 'the textarea starts at four rows');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/pre-wrap/.test(html), 'the pasted bytes wrap instead of clipping');
assert.equal((html.match(/<textarea/g) || []).length, 1, 'one textarea');
assert.ok(!/class="back"/.test(html), 'the shell injects the breadcrumb, so no page back link');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('proxy protocol decoder: ' + Object.keys(C.TLV_TYPES).length + ' TLV names, '
  + record.testCases.length + ' catalog cases, ' + checked + ' replayed fields and the page contract pass');
