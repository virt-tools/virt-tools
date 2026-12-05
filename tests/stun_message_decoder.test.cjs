/* STUN message decoder: the RFC 8489 header and attribute layout, the IANA
   names, the XOR address and ERROR-CODE rules, the FINGERPRINT check, the
   parser refusals, the catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'stun-message-decoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* stun-message-core:start */';
const endMarker = '/* stun-message-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = StunMessageCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (text) => plain(C.decode(text));
const failure = (text) => {
  try { run(text); } catch (error) { return error.message; }
  return null;
};
const hexstr = (bytes) => bytes.map((b) => (b < 16 ? '0' : '') + b.toString(16)).join(' ');

// ---- Constants and registry surface.
assert.equal(C.COOKIE, 0x2112A442);
assert.equal(C.FP_XOR, 0x5354554e);
assert.equal(Object.keys(C.ATTRS).length, 74, 'every registered attribute name is carried');
assert.equal(Object.keys(C.METHODS).length, 13, 'every registered method name is carried');
assert.equal(Object.keys(C.ERRORS).length, 18, 'every registered error code is carried');
assert.equal(Object.keys(C.ALGORITHMS).length, 3, 'the three password algorithms are named');
assert.equal(C.CLASSES.length, 4, 'the four classes are named');
assert.equal(C.DEFAULT_HEX.split(/\s+/).length, 108, 'the sample is the 108-byte RFC 5769 request');

// ---- The CRC-32 is the ITU V.42 one, so the check value of "123456789" holds.
const ascii = (text) => Array.from(text, (c) => c.charCodeAt(0));
assert.equal(C.crc32(ascii('123456789'), 9), 0xCBF43926, 'CRC-32 check value');

// ---- UTF-8 decoding, including a two-byte sequence and a refusal.
assert.equal(C.utf8([0x6d, 0xc3, 0xa4, 0x74]), 'm\u00e4t', 'two-byte UTF-8');
assert.equal(C.utf8([0x41, 0xff, 0x42]), null, 'a stray 0xff is not UTF-8');

// ---- IPv6 text follows RFC 5952: no leading zeros, longest zero run compressed.
const v6 = (hex) => Array.from(Buffer.from(hex.replace(/[^0-9a-f]/gi, ''), 'hex'));
assert.equal(C.ipv6Text(v6('2001:0db8:0000:0000:0000:0000:0000:0001'), 0), '2001:db8::1');
assert.equal(C.ipv6Text(v6('2001:0db8:1234:5678:0011:2233:4455:6677'), 0),
  '2001:db8:1234:5678:11:2233:4455:6677');

// ---- The three RFC 5769 vectors: addresses, lengths and FINGERPRINT.
const V5769_REQUEST = '00 01 00 58 21 12 a4 42 b7 e7 a7 01 bc 34 d6 86 fa 87 df ae 80 22 00 10 53 54 55 4e 20 74 65 73 74 20 63 6c 69 65 6e 74 00 24 00 04 6e 00 01 ff 80 29 00 08 93 2f f9 b1 51 26 3b 36 00 06 00 09 65 76 74 6a 3a 68 36 76 59 20 20 20 00 08 00 14 9a ea a7 0c bf d8 cb 56 78 1e f2 b5 b2 d3 f2 49 c1 b5 71 a2 80 28 00 04 e5 7a 3b cf';
const V5769_IPV4 = '01 01 00 3c 21 12 a4 42 b7 e7 a7 01 bc 34 d6 86 fa 87 df ae 80 22 00 0b 74 65 73 74 20 76 65 63 74 6f 72 20 00 20 00 08 00 01 a1 47 e1 12 a6 43 00 08 00 14 2b 91 f5 99 fd 9e 90 c3 8c 74 89 f9 2a f9 ba 53 f0 6b e7 d7 80 28 00 04 c0 7d 4c 96';
const V5769_IPV6 = '01 01 00 48 21 12 a4 42 b7 e7 a7 01 bc 34 d6 86 fa 87 df ae 80 22 00 0b 74 65 73 74 20 76 65 63 74 6f 72 20 00 20 00 14 00 02 a1 47 01 13 a9 fa a5 d3 f1 79 bc 25 f4 b5 be d2 b9 d9 00 08 00 14 a3 82 95 4e 4b e6 7b f1 17 84 c9 7c 82 92 c2 75 bf e3 ed 41 80 28 00 04 c8 fb 0b 4c';

const request = run(V5769_REQUEST);
assert.equal(request.typeHex, '0x0001');
assert.equal(request.className, 'request');
assert.equal(request.methodName, 'Binding');
assert.equal(request.declaredLength, 88);
assert.equal(request.lengthText, '88 bytes, matching the 88 pasted');
assert.equal(request.fingerprintOk, true, 'the RFC 5769 request fingerprint checks');
assert.deepEqual(request.attributes.map((a) => [a.typeHex, a.name, a.length, a.valueText]), [
  ['0x8022', 'SOFTWARE', 16, 'STUN test client'],
  ['0x0024', 'PRIORITY', 4, '1845494271'],
  ['0x8029', 'ICE-CONTROLLED', 8, '10605970187446795062'],
  ['0x0006', 'USERNAME', 9, 'evtj:h6vY'],
  ['0x0008', 'MESSAGE-INTEGRITY', 20, '9a ea a7 0c bf d8 cb 56 78 1e f2 b5 b2 d3 f2 49 c1 b5 71 a2'],
  ['0x8028', 'FINGERPRINT', 4, 'verified'],
]);
assert.ok(request.notes.join(' ').includes('credential'), 'integrity is not verified');

const ipv4 = run(V5769_IPV4);
assert.equal(ipv4.attributes[1].name, 'XOR-MAPPED-ADDRESS');
assert.equal(ipv4.attributes[1].valueText, '192.0.2.1:32853', 'the RFC 5769 IPv4 address');
assert.equal(ipv4.fingerprintOk, true);

const ipv6 = run(V5769_IPV6);
assert.equal(ipv6.attributes[1].valueText, '[2001:db8:1234:5678:11:2233:4455:6677]:32853',
  'the RFC 5769 IPv6 address');
assert.equal(ipv6.fingerprintOk, true);

// A packet built from the RFC 8489 layout: class 3 and method 1 encode as 0x0111.
const typeFor = (method, cls) => (method & 0x000f) | ((method & 0x0070) << 1)
  | ((method & 0x0f80) << 2) | ((cls & 0x02) << 7) | ((cls & 0x01) << 4);
assert.equal(typeFor(0x001, 0x0), 0x0001);
assert.equal(typeFor(0x001, 0x1), 0x0011);
assert.equal(typeFor(0x001, 0x2), 0x0101);
assert.equal(typeFor(0x001, 0x3), 0x0111);
for (const [method, cls] of [[0x001, 0x0], [0x003, 0x0], [0x006, 0x1], [0x0ff, 0x3], [0x080, 0x2]]) {
  const type = typeFor(method, cls);
  const header = [type >> 8, type & 0xff, 0x00, 0x00, 0x21, 0x12, 0xa4, 0x42]
    .concat(Array.from({ length: 12 }, (_, i) => i));
  const decoded = run(hexstr(header));
  assert.equal(decoded.method, method, 'method round trip ' + method);
  assert.equal(decoded.klass, cls, 'class round trip ' + cls);
}

// ---- Address decoding from the RFC 8489 section 14.2 rules.
const xorIpv4 = run(hexstr([0x01, 0x01, 0x00, 0x0c, 0x21, 0x12, 0xa4, 0x42]
  .concat(Array.from({ length: 12 }, (_, i) => i))
  .concat([0x00, 0x20, 0x00, 0x08, 0x00, 0x01, 0xa1, 0x47, 0xe1, 0x12, 0xa6, 0x43])));
assert.equal(xorIpv4.attributes[0].valueText, '192.0.2.1:32853');

const mapped = run(hexstr([0x01, 0x01, 0x00, 0x0c, 0x21, 0x12, 0xa4, 0x42]
  .concat(Array.from({ length: 12 }, (_, i) => i))
  .concat([0x00, 0x01, 0x00, 0x08, 0x00, 0x01, 0x13, 0x88, 0xc6, 0x33, 0x64, 0x07])));
assert.equal(mapped.attributes[0].valueText, '198.51.100.7:5000', 'MAPPED-ADDRESS is not XORed');

// ---- ERROR-CODE splits the hundreds digit from the number.
const errorCode = run(hexstr([0x01, 0x01, 0x00, 0x14, 0x21, 0x12, 0xa4, 0x42]
  .concat(Array.from({ length: 12 }, (_, i) => i))
  .concat([0x00, 0x09, 0x00, 0x10, 0x00, 0x00, 0x04, 0x26])
  .concat(ascii('Stale Nonce!'))));
assert.equal(errorCode.attributes[0].valueText, '438 Stale Nonce: "Stale Nonce!"');
const badClass = run(hexstr([0x01, 0x01, 0x00, 0x08, 0x21, 0x12, 0xa4, 0x42]
  .concat(Array.from({ length: 12 }, (_, i) => i))
  .concat([0x00, 0x09, 0x00, 0x04, 0x00, 0x00, 0x02, 0x1a])));
assert.ok(badClass.warnings.join(' ').includes('class 2'), 'a class below 3 is reported');

// ---- FINGERPRINT covers the message before it, so a changed byte must fail.
const corrupted = V5769_IPV4.split(' ').map((token) => parseInt(token, 16));
corrupted[24] ^= 1;
const mismatch = run(hexstr(corrupted));
assert.equal(mismatch.fingerprintOk, false, 'a corrupted message fails the fingerprint');
assert.ok(mismatch.warnings.join(' ').includes('does not match'));

// ---- Truncation, padding and the declared-length rules.
const truncated = run(V5769_REQUEST.split(' ').slice(0, 40).join(' '));
assert.ok(truncated.warnings.join(' ').includes('truncated'));
assert.equal(truncated.attributeCount, 1);
const overrun = failure(hexstr([0x00, 0x01, 0x00, 0x08, 0x21, 0x12, 0xa4, 0x42]
  .concat(Array.from({ length: 12 }, (_, i) => i))
  .concat([0x00, 0x06, 0x00, 0xc8, 0x00, 0x00, 0x00, 0x00])));
assert.equal(overrun, 'Attribute 1 at byte 20 runs 204 bytes, past the end of the 8-byte message.');

// ---- Refusals.
assert.equal(failure(''), 'Paste the hex bytes of a STUN message, such as 00 01 00 00 21 12 a4 42.');
assert.equal(failure('  \n\t '), 'Paste the hex bytes of a STUN message, such as 00 01 00 00 21 12 a4 42.');
assert.equal(failure('00 01 00 zz'), '"zz" is not a hex byte.');
assert.equal(failure('00 0'), '"0" has an odd number of hex digits.');
assert.equal(failure('0xzz: 00 01'), 'The offset label "0xzz:" is not hex.');
assert.equal(failure(V5769_REQUEST.split(' ').slice(0, 19).join(' ')),
  'A STUN message is at least 20 bytes; 19 were pasted.');

// ---- The catalog record and its cases agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'STUN Message Decoder');
assert.equal(record.category, 'Networking');
assert.equal(record.subcategory, 'Reference');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.ok(record.method.includes('RFC 8489'), 'method names the message layout');
assert.ok(record.method.includes('IANA'), 'method names the registry');
assert.ok(record.method.includes('browser'), 'method documents local execution');
assert.ok(record.description.length > 80, 'description is descriptive');
assert.equal(record.sources.length, 7, 'seven sources are cited');
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url)), 'sources carry fetched URLs');
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(record.testCases.length, 27, 'catalog case count');
assert.equal(kinds('golden'), 12, 'twelve golden cases');
assert.equal(kinds('boundary'), 6, 'six boundary cases');
assert.equal(kinds('validation'), 9, 'nine validation cases');

let checked = 0;
for (const testCase of record.testCases) {
  const text = testCase.input.hex;
  if (testCase.kind === 'validation') {
    assert.equal(failure(text), testCase.expectedError, testCase.name);
    continue;
  }
  const actual = run(text);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (key === 'attributes') {
      const have = actual.attributes.map((a) => ({ type: a.type, name: a.name, length: a.length, valueText: a.valueText }));
      assert.deepEqual(have, expected, testCase.name + ' attributes');
    } else {
      assert.equal(actual[key], expected, testCase.name + ' ' + key);
    }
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
for (const tag of ['networking', 'stun', 'packet-analysis', 'rfc-8489']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
assert.equal(catalog.tools.length, 2726, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2465, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Networking').length, 66, 'Networking count');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 4, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label for="hex">/.test(html), 'the byte field has a label');
assert.ok(/<textarea id="hex"/.test(html), 'the message is pasted into a textarea');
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

console.log('stun message decoder: RFC 8489 layout, ' + Object.keys(C.ATTRS).length + ' registry names, '
  + record.testCases.length + ' catalog cases, ' + checked + ' replayed fields and the page contract pass');
