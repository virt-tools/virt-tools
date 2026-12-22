/* ASN.1 DER inspector: the tag-length-value reader, the length and tag forms,
   the value decoders, the DER refusals, a real certificate agreed element by
   element with openssl asn1parse, the catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'asn1-der-inspector';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* asn1-core:start */';
const endMarker = '/* asn1-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
assert.ok(!/fetch\(|XMLHttpRequest|WebSocket|sendBeacon|eval\(|new Function/.test(core), 'the core never leaves the browser');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = Asn1Core;', sandbox);
const C = sandbox.module.exports;
const plain = (value) => JSON.parse(JSON.stringify(value));
const read = (value) => plain(C.decode(value));
const failure = (value) => {
  try { read(value); } catch (error) { return error.message; }
  return null;
};
const bytesOf = (list) => C.hexOf(list, 0, list.length);
const bytesIn = (value) => Array.from(C.parseBytes(value).bytes);

// ---- The octets: hex in three notations, base64 and PEM armor all become the same bytes.
assert.deepEqual(bytesIn('30 03 02 01 01'), [0x30, 0x03, 0x02, 0x01, 0x01], 'spaced hex');
assert.deepEqual(bytesIn('30:03:02:01:01'), [0x30, 0x03, 0x02, 0x01, 0x01], 'colon hex');
assert.deepEqual(bytesIn('0x3003020101'), [0x30, 0x03, 0x02, 0x01, 0x01], '0x run');
assert.deepEqual(bytesIn('3003020101'), [0x30, 0x03, 0x02, 0x01, 0x01], 'bare run');
assert.equal(C.parseBytes('3003020101').format, 'hex');
assert.equal(C.parseBytes('MAMCAQE=').format, 'base64');
assert.equal(C.parseBytes('-----BEGIN CERTIFICATE-----\nMAMCAQE=\n-----END CERTIFICATE-----').format, 'pem');
assert.deepEqual(bytesIn('MAMCAQE='), [0x30, 0x03, 0x02, 0x01, 0x01], 'base64');
assert.deepEqual(Array.from(C.fromBase64('AAECAw==')), [0x00, 0x01, 0x02, 0x03], 'base64 with padding');
assert.equal(bytesOf([0x00, 0x0f, 0xff]), '00 0f ff', 'two digits per octet');

// ---- The value decoders: signed integers, OID arcs and the two time forms.
assert.equal(C.integerText([0x13, 0x37], 0, 2), '4919', '0x1337');
assert.equal(C.integerText([0xff], 0, 1), '-1', 'a single ff is minus one');
assert.equal(C.integerText([0x80], 0, 1), '-128', 'the smallest one-octet integer');
assert.equal(C.integerText([0x7f], 0, 1), '127', 'the largest one-octet integer');
assert.equal(C.integerText([0x00, 0x80], 0, 2), '128', 'the sign octet keeps 128 positive');
assert.equal(C.integerText([0x00, 0xff, 0xff], 0, 3), '65535', 'two octets plus a sign octet');
assert.equal(C.oidText([0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d], 0, 6), '1.2.840.113549');
assert.equal(C.oidText([0x55, 0x04, 0x03], 0, 3), '2.5.4.3');
assert.equal(C.oidText([0x2b, 0x06, 0x01, 0x04, 0x01, 0x82, 0x37, 0x15, 0x14], 0, 9), '1.3.6.1.4.1.311.21.20');
assert.equal(C.utcTime('261215141000Z'), '2026-12-15T14:10:00Z');
assert.equal(C.utcTime('491231235959Z'), '2049-12-31T23:59:59Z', '49 is 2049');
assert.equal(C.utcTime('501231235959Z'), '1950-12-31T23:59:59Z', '50 is 1950');
assert.equal(C.utcTime('261215141000'), null, 'the trailing Z is required');
assert.equal(C.generalizedTime('20261215141000Z'), '2026-12-15T14:10:00Z');
assert.equal(C.generalizedTime('20261215141000.500Z'), '2026-12-15T14:10:00.500Z');

// ---- A certificate-shaped structure: offsets, depths, lengths and resolved values.
const EXAMPLE = '30 51 02 02 13 37 06 09 2a 86 48 86 f7 0d 01 01 0b 30 15 31 13 30 11 06 03 55 04 03 13 0a ' +
  '76 69 72 74 2e 74 6f 6f 6c 73 17 0d 32 36 31 32 31 35 31 34 31 30 30 30 5a 04 05 30 03 02 01 05 ' +
  'a0 03 01 01 ff 03 04 05 de ad be 1e 02 00 b5 1f 81 48 02 01 02';
const example = read(EXAMPLE);
assert.equal(example.format, 'hex');
assert.equal(example.bytes, 83);
assert.equal(example.elements, 15);
assert.equal(example.topLevel, 1);
assert.equal(example.maxDepth, 4);
assert.equal(example.warnings.length, 0);
assert.deepEqual(example.rows.map((row) => row.offset), [0, 2, 6, 17, 19, 21, 23, 28, 40, 55, 62, 64, 67, 73, 77]);
assert.deepEqual(example.rows.map((row) => row.depth), [0, 1, 1, 1, 2, 3, 4, 4, 1, 1, 1, 2, 1, 1, 1]);
assert.deepEqual(example.rows.map((row) => row.name), ['SEQUENCE', 'INTEGER', 'OID', 'SEQUENCE', 'SET', 'SEQUENCE',
  'OID', 'PrintableString', 'UTCTime', 'OCTET STRING', 'context [0]', 'BOOLEAN', 'BIT STRING', 'BMPString', 'tag 200']);
assert.equal(example.rows[0].length, 81, 'the outer SEQUENCE holds 81 octets');
assert.equal(example.rows[0].headerBytes, 2);
assert.equal(example.rows[0].value, '9 elements');
assert.equal(example.rows[1].value, '4919');
assert.equal(example.rows[2].value, '1.2.840.113549.1.1.11 (sha256WithRSAEncryption)');
assert.equal(example.rows[6].value, '2.5.4.3 (commonName)');
assert.equal(example.rows[7].value, '"virt.tools"');
assert.equal(example.rows[8].value, '2026-12-15T14:10:00Z');
assert.equal(example.rows[9].value, '30 03 02 01 05', 'an OCTET STRING of binary bytes shows hex');
assert.equal(example.rows[10].value, '1 element');
assert.equal(example.rows[11].value, 'TRUE');
assert.equal(example.rows[12].value, '5 unused bits  de ad be');
assert.equal(example.rows[13].value, '"\u00b5"');
assert.equal(example.rows[14].name, 'tag 200', 'the high-tag-number form decodes to 200');
assert.equal(example.rows[14].headerBytes, 4, 'one identifier octet group pair plus the length octet');
assert.equal(example.rows[14].value, '01 02');
assert.equal(example.rows[0].headerBytes + example.rows[0].length, example.bytes, 'the root covers the input');

// ---- A real certificate: openssl asn1parse agreed on all 61 elements (offset, depth, length).
const CERT =
  '3082037c30820264a003020102021473b2a830cb215bcd40d2c2748671a173485e3ea1300d06092a864886f70d01010b' +
  '0500303a310b300906035504061302444531163014060355040a0c0d5669727475616c20546f6f6c7331133011060355' +
  '04030c0a766972742e746f6f6c73301e170d3236313231353134313530335a170d3336313231323134313530335a303a' +
  '310b300906035504061302444531163014060355040a0c0d5669727475616c20546f6f6c733113301106035504030c0a' +
  '766972742e746f6f6c7330820122300d06092a864886f70d01010105000382010f003082010a0282010100bea70da4b5' +
  '14224910862466ba4c6731af4d1ec44bc076d71b0e39fa5a799927fae3a83e036396aea6452c935939d6a19de6b0fef4' +
  '8144ddb5b7bcdbe833c3ef087c31e1c27312ed0d5abbd35978a64193300c1c143359682527f292963354b56478b471d0' +
  'bb817b13ae190b18cf44a652c11e5a0ec13e6dc0bd697685a74c2763d4f56b7c6dfc4762e0997f10301029c6e6f35cc2' +
  '5462b8ea502398c4fc73c07fda060cfaa3dfd1fbe9683d156080c943a4333680b9a91ac5c82f1f39f8cf1ac2063ce8ae' +
  '7dca48a712dbfaba39d159c334e436276f2d36b382640af2fa446777782296b0214a5dd1106167049f8da07d0b75f007' +
  'c78131392f0be7dcd018bb0203010001a37a3078301d0603551d0e041604147cf0f891e60320c34f9b09c406d466dd6b' +
  'ed07b1301f0603551d230418301680147cf0f891e60320c34f9b09c406d466dd6bed07b1300f0603551d130101ff0405' +
  '30030101ff30250603551d11041e301c820a766972742e746f6f6c73820e7777772e766972742e746f6f6c73300d0609' +
  '2a864886f70d01010b0500038201010033dc5b5448ef351ae72a41cc27fa23580e39187db9ce9802506e03293e44d4b7' +
  'd72e263d16aa6703c5c675da70d5150cb7c9cdf844f84ce910077447da827a58fd39337bcaddb7d236d4fcf07f86875b' +
  '09db7948a842975bced44bf4eef76fd876921b3d5c44ec54b3aef4f4b6910d72f045409ad3e11349f1eb6721b988897d' +
  '080b21cb72c7a3b405ccadf881bb233c094494c8bb6bcf2b7cc88c5bceff0aa0a7cd949cdfcfb3cb3123f508767c23f1' +
  '75dc8cafe2631f4275b95856b6fd7410b32dcfa48cac7dfec66cd0d219592058ad18d88d798574f4e74b22642ff51ec6' +
  'eeb37d42f3a88c42427fa814a7c85ab0978fed807c1b5d175f95c684583e333e';
const cert = read(CERT);
assert.equal(cert.bytes, 896, 'the certificate is 896 octets');
assert.equal(cert.elements, 61, 'the certificate holds 61 elements');
assert.equal(cert.maxDepth, 5, 'the certificate nests five levels deep');
assert.equal(cert.warnings.length, 0, 'a DER certificate reads without a warning');
assert.equal(cert.rows[0].headerBytes + cert.rows[0].length, 896, 'the outer SEQUENCE covers the file');
assert.equal(cert.rows[0].length, 892);
assert.deepEqual(cert.rows.slice(0, 6).map((row) => [row.offset, row.depth, row.name, row.length]),
  [[0, 0, 'SEQUENCE', 892], [4, 1, 'SEQUENCE', 612], [8, 2, 'context [0]', 3], [10, 3, 'INTEGER', 1],
    [13, 2, 'INTEGER', 20], [35, 2, 'SEQUENCE', 13]], 'the first six elements');
assert.equal(cert.rows.filter((row) => row.name === 'OID').length, 13, 'thirteen object identifiers');
assert.equal(cert.rows.find((row) => row.offset === 37).value, '1.2.840.113549.1.1.11 (sha256WithRSAEncryption)',
  'the signature algorithm is named');
assert.equal(cert.rows.find((row) => row.offset === 502).value, '2.5.29.14 (subjectKeyIdentifier)', 'the extensions are named');
assert.equal(cert.rows.find((row) => row.offset === 583).value, '2.5.29.17 (subjectAltName)');
const san = cert.rows[cert.rows.findIndex((row) => row.offset === 583) + 1];
assert.equal(san.name, 'OCTET STRING', 'an extension value is opaque octets, so it is not walked as elements');
assert.equal(san.length, 30);
assert.match(san.value, /^30 1c 82 0a 76 69 72 74 2e 74 6f 6f 6c 73/, 'the GeneralNames bytes show as hex');
assert.match(san.value, /\(30 octets\)$/, 'a long value says how many octets it holds');
assert.equal(cert.rows[cert.rows.length - 1].name, 'BIT STRING', 'the signature ends the file');
assert.equal(cert.rows[cert.rows.length - 1].length, 257);
cert.rows.forEach((row) => assert.ok(row.offset + row.headerBytes + row.length <= 896, 'element ' + row.offset + ' fits the file'));

// ---- Refusals name the offset and the field that is wrong.
const refusals = [
  { input: '', error: 'Paste some DER bytes first.' },
  { input: '   \n\t ', error: 'Paste some DER bytes first.' },
  { input: '30 1', error: 'The hex input holds 3 digits, an odd count; every octet needs two hex digits.' },
  { input: '30 1a zz', error: 'The hex input holds "zz", which is not a pair of hex digits.' },
  { input: '30 80 02 01 01 00 00',
    error: 'Offset 1: indefinite length (0x80) belongs to BER, not DER; a DER length is always definite.' },
  { input: '04 81 05 01 02 03 04 05',
    error: 'Offset 1: the value is 5 octets long, so the short length form fits; DER forbids the long form here.' },
  { input: '04 82 00 90 ' + Array(144).fill('00').join(' '),
    error: 'Offset 1: the long-form length starts with a zero octet, which DER does not allow.' },
  { input: '30 10 02 01 01',
    error: 'Offset 0: the header claims 16 content octets but only 3 remain before the end of the input.' },
  { input: '30', error: 'Offset 0: the length octet is missing; the input ends after the tag.' },
  { input: '10 03 02 01 01',
    error: 'Offset 0: SEQUENCE is encoded primitive; DER requires a constructed encoding so its elements can be read.' },
  { input: '1f 80 01 00',
    error: 'Offset 0: the high-tag-number form starts with a zero group, which DER does not allow.' },
  { input: '1f 05 01 00',
    error: 'Offset 0: tag number 5 is written in the high-tag-number form but fits in the low five bits.' },
  { input: '02 00', error: 'Offset 0: INTEGER has no content octets, so it has no value.' },
  { input: '06 00', error: 'Offset 0: OID has no content octets, so it names nothing.' },
  { input: '-----BEGIN CERTIFICATE-----\nMAMCAQE=\n',
    error: 'The armor opens with "-----BEGIN CERTIFICATE-----" but no matching -----END CERTIFICATE----- line follows.' },
];
refusals.forEach((entry, index) => {
  assert.equal(failure(entry.input), entry.error, 'refusal ' + index);
});

// ---- Structures that read but are not minimal are reported, not refused.
const redundant = read('02 02 00 01');
assert.equal(redundant.rows[0].value, '1');
assert.equal(redundant.warnings.length, 1);
assert.match(redundant.warnings[0], /redundant leading 00 octet/);
const constructedOctets = read('24 03 04 01 41');
assert.equal(constructedOctets.rows[0].value, '1 element');
assert.match(constructedOctets.warnings[0], /OCTET STRING is marked constructed/);
const twoTop = read('02 01 01 02 01 02');
assert.equal(twoTop.topLevel, 2);
assert.match(twoTop.warnings[0], /2 top-level elements/);
const badTime = read('17 03 61 62 63');
assert.match(badTime.warnings[0], /UTCTime is not in the DER form/);
const oddBmp = read('1e 03 00 41 00');
assert.match(oddBmp.warnings[0], /BMPString holds 3 octets; each character needs two/);
const longBoolean = read('01 02 ff ff');
assert.equal(longBoolean.rows[0].value, 'TRUE');
assert.match(longBoolean.warnings[0], /BOOLEAN holds 2 octets/);

// ---- A long-form length and the boundaries either side of it.
const short = read('04 7f ' + Array(127).fill('ab').join(' '));
assert.equal(short.rows[0].headerBytes, 2);
assert.equal(short.rows[0].lengthForm, 'short');
assert.equal(short.rows[0].length, 127);
const longer = read('04 81 80 ' + Array(128).fill('ab').join(' '));
assert.equal(longer.rows[0].headerBytes, 3);
assert.equal(longer.rows[0].lengthForm, 'long');
assert.equal(longer.rows[0].length, 128);
assert.equal(longer.bytes, 131);

// ---- The catalog record and every case it carries.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'the catalog carries the tool');
assert.equal(record.name, 'ASN.1 DER Inspector');
assert.equal(record.category, 'Security');
assert.equal(record.subcategory, 'Analysis & validation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.ok(record.description.length > 120, 'the description explains the tool');
assert.match(record.method, /identifier octet/);
assert.match(record.method, /openssl/i);
assert.equal(record.sources.length, 2, 'two sources');
record.sources.forEach((source) => assert.match(source.url, /^https:\/\//, 'sources are absolute https links'));
assert.ok(record.sources[0].title.includes('X.690'), 'the encoding rules are cited');
assert.ok(record.sources.some((source) => /rfc5280/.test(source.url)), 'the certificate profile is cited');
assert.ok(record.testCases.length >= 20, 'the record carries the cases');
assert.ok(record.testCases.some((testCase) => testCase.kind === 'validation'), 'refusals are pinned');
assert.ok(record.testCases.some((testCase) => testCase.kind === 'golden'), 'goldens are pinned');

const fields = {
  format: (result) => result.format,
  bytes: (result) => result.bytes,
  elements: (result) => result.elements,
  topLevel: (result) => result.topLevel,
  maxDepth: (result) => result.maxDepth,
  warnings: (result) => result.warnings.length,
  names: (result) => result.rows.map((row) => row.name),
  values: (result) => result.rows.map((row) => row.value),
  lengths: (result) => result.rows.map((row) => row.length),
  headerBytes: (result) => result.rows[0].headerBytes,
  lengthForm: (result) => result.rows[0].lengthForm,
  rows: (result) => result.rows.map((row) => [row.offset, row.depth, row.name, row.length, row.value]),
};
record.testCases.forEach((testCase) => {
  if (testCase.expectedError) {
    assert.equal(failure(testCase.input.bytes), testCase.expectedError, testCase.name);
    return;
  }
  const result = read(testCase.input.bytes);
  Object.keys(testCase.expected).forEach((key) => {
    assert.ok(fields[key], 'unknown expected field ' + key);
    assert.deepEqual(fields[key](result), testCase.expected[key], testCase.name + ' - ' + key);
  });
});

// ---- The page contract: one self-contained page, the shared shell, no remote assets.
assert.match(html, /<title>ASN\.1 DER Inspector &mdash; Virtual Tools<\/title>/, 'the title');
assert.match(html, /<meta name="description" content="Walk a DER or BER blob/, 'the description meta');
assert.match(html, /<div id="site-header"><\/div>/, 'the shared header');
assert.match(html, /<script src="\/assets\/app\.js"><\/script>/, 'the shared shell script');
assert.match(html, /<link rel="stylesheet" href="\/assets\/style\.css">/, 'the shared stylesheet');
assert.match(html, /<label for="der">/, 'the bytes field is labelled');
assert.ok(!/<script src="(?!\/assets\/)/.test(html), 'only local scripts');
assert.ok(!/innerHTML/.test(html), 'the page builds its output without innerHTML');
assert.match(html, /id="err" role="alert"/, 'the error line is announced');
assert.match(html, /id="status" role="status"/, 'the summary line is announced');
assert.match(html, /\.table-scroll\{overflow-x:auto/, 'the table scrolls instead of overflowing');
assert.match(html, /@media \(max-width:560px\)/, 'a small-screen rule');
assert.equal(catalog.tools.length, 3156, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2894, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Security').length, 80, 'Security count');
console.log('asn1-der-inspector: ' + record.testCases.length + ' catalog cases and the core invariants pass');
