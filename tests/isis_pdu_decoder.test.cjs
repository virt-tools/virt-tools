/* IS-IS PDU decoder: the common header, the nine PDU types, the TLVs this
   page decodes, the Fletcher LSP checksum, the catalog replay, an independent
   packet writer in this suite, the scapy-built fixture vectors, the limits
   and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'isis-pdu-decoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* isis-pdu-core:start */';
const endMarker = '/* isis-pdu-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {}, DataView, ArrayBuffer };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = IsisPduCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'IS-IS PDU Decoder');
assert.equal(record.category, 'Networking');
assert.equal(record.subcategory, 'Packet analysis');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.added, '2026-12-21T21:50:00Z');
for (const tag of ['networking', 'isis', 'is-is', 'packet-analysis', 'wire-format', 'rfc-1195', 'routing', 'troubleshooting']) {
  assert.ok(record.tags.includes(tag), 'tag present: ' + tag);
}
assert.ok(record.aliases.length >= 16, 'aliases cover the search spellings');
assert.ok(record.method.includes('RFC 1142') && record.method.includes('RFC 1195'), 'method names the base IS-IS RFCs');
assert.ok(record.method.includes('RFC 5305') && record.method.includes('RFC 5308'), 'method names the TE and IPv6 RFCs');
assert.ok(record.method.includes('RFC 5303') && record.method.includes('RFC 7981'), 'method names the three-way and capability RFCs');
assert.ok(record.method.includes('browser'), 'method documents local execution');
assert.ok(record.guidance.length > 200 && record.guidance.length < 600, 'guidance is a short banner');
assert.ok(record.guidance.includes('browser') && record.guidance.includes('shared key'), 'guidance states the auth and browser limits');
assert.equal(record.sources.length, 7, 'seven sources are cited');
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url)), 'sources carry https URLs');
for (const fragment of ['rfc1142', 'rfc1195', 'rfc5305', 'rfc5308', 'rfc5303', 'rfc7981', 'isis-tlv-codepoints']) {
  assert.ok(record.sources.some((source) => source.url.includes(fragment)), 'source present: ' + fragment);
}

// The slug, name and aliases must not collide with another record.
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
assert.equal(catalog.tools.length, 3162, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2900, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Networking').length, 85, 'Networking count');

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (hex) => plain(C.decode(hex));
const failure = (hex) => {
  try {
    run(hex);
  } catch (error) {
    return error.message;
  }
  return null;
};

// ---- Tables and limits ----
assert.equal(C.MAX_BYTES, 8192);
assert.equal(C.MAX_TLVS, 256);
assert.equal(C.MAX_HEX, 70);
assert.equal(C.MAX_SUMMARY, 240);
assert.equal(C.MAX_TEXT, 160);
assert.equal(Object.keys(C.PDU_TYPES).length, 9);
assert.equal(C.PDU_TYPES[15], 'L1 LAN Hello');
assert.equal(C.PDU_TYPES[20], 'L2 LSP');
assert.equal(C.PDU_TYPES[27], 'L2 PSNP');
assert.equal(Object.keys(C.LEVELS).length, 8);
assert.equal(C.LEVELS[26], 'L1');
assert.equal(C.TLV_NAMES[22], 'Extended IS Reachability');
assert.equal(C.TLV_NAMES[242], 'Router Capability');
assert.equal(C.AUTH_TYPES[54], 'HMAC-MD5 Authentication');
assert.equal(C.AUTH_TYPES[3], 'Cryptographic Authentication');
assert.equal(C.NLPIDS[0xcc], 'IPv4');
assert.equal(C.NLPIDS[0x8e], 'IPv6');
assert.equal(C.CIRCUIT_TYPES[3], 'L1 and L2');
assert.equal(C.IS_TYPES[3], 'L2');
assert.equal(C.bwText(125000000), '125 MB/s');
assert.equal(C.bwText(1000), '1 KB/s');
assert.equal(C.bwText(1500), '1.5 KB/s');
assert.equal(C.bwText(250), '250 B/s');

// ---- Catalog cases replay exactly ----
const kinds = { golden: 0, boundary: 0, validation: 0 };
let checked = 0;
for (const testCase of record.testCases) {
  kinds[testCase.kind] = (kinds[testCase.kind] || 0) + 1;
  const hex = testCase.input.hex;
  if (testCase.kind === 'validation') {
    assert.equal(failure(hex), testCase.expectedError, testCase.name);
    checked += 1;
    continue;
  }
  const actual = run(hex);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    assert.deepEqual(actual[key], expected, testCase.name + ': ' + key);
    checked += 1;
  }
}
assert.equal(record.testCases.length, 63, 'catalog case count');
assert.equal(kinds.golden, 13, 'thirteen golden cases');
assert.equal(kinds.boundary, 16, 'sixteen boundary cases');
assert.equal(kinds.validation, 34, 'thirty-four validation cases');
assert.ok(checked > 400, 'the catalog replays hundreds of field expectations');

// ---- The shipped examples decode cleanly ----
assert.equal(Object.keys(C.EXAMPLES).length, 7, 'seven shipped examples');
const hello = run(C.EXAMPLES.l1LanHello);
assert.equal(hello.headline, 'L1 LAN Hello');
assert.equal(hello.systemId, '0102.0304.0506');
assert.equal(hello.lanId, '0102.0304.0506.00');
assert.equal(hello.holdingTime, 30);
assert.equal(hello.priority, 1);
assert.equal(hello.tlvCount, 5);
assert.deepEqual(hello.tlvs.map((tlv) => tlv.code), [1, 129, 132, 6, 8]);
assert.equal(hello.tlvs[3].summary, '2 neighbours: 0011.2233.4455, 6677.8899.aabb');
assert.deepEqual(hello.notes, []);

const l2Hello = run(C.EXAMPLES.l2LanHello);
assert.equal(l2Hello.circuitTypeName, 'L2');
assert.equal(l2Hello.tlvs[3].summary, '1 address: fe80::202:3ff:fe04:507');

const p2p = run(C.EXAMPLES.p2pHello);
assert.equal(p2p.headerLength, 20);
assert.equal(p2p.localCircuitId, 1);
assert.equal(p2p.tlvs[3].summary, 'Up, local circuit 1, neighbour 0102.0304.0506, neighbour circuit 2');

const l1Lsp = run(C.EXAMPLES.l1Lsp);
assert.equal(l1Lsp.checksum, '0x9979');
assert.equal(l1Lsp.checksumComputed, '0x9979');
assert.equal(l1Lsp.checksumValid, true);
assert.equal(l1Lsp.remainingLifetime, 1199);
assert.equal(l1Lsp.sequenceNumber, 1);
assert.equal(l1Lsp.flagsText, 'L1');
assert.deepEqual(l1Lsp.tlvs.map((tlv) => tlv.code), [1, 129, 2, 132, 128, 10, 137, 8]);
assert.equal(l1Lsp.tlvs[0].summary, '2 areas: 49.0001, 49.0002');
assert.equal(l1Lsp.tlvs[2].summary,
  'Virtual flag 0; 2 neighbours: 0102.0304.0507.00 default metric 10 (internal); 0102.0304.0508.01 default metric 20 (internal)');
assert.equal(l1Lsp.tlvs[5].summary, 'Cleartext Password, 6 bytes: "secret"');
assert.equal(l1Lsp.tlvs[6].summary, '"r1"');
assert.deepEqual(l1Lsp.notes, []);

const l2Lsp = run(C.EXAMPLES.l2Lsp);
assert.equal(l2Lsp.checksumValid, true);
assert.equal(l2Lsp.flagsText, 'L2');
assert.equal(l2Lsp.tlvs[2].summary,
  '1 neighbour: 0102.0304.0506.00 metric 10 [admin group 0x00000001; IPv4 interface 192.0.2.1; IPv4 neighbour 192.0.2.2; max bandwidth 125 MB/s; TE metric 1000]');
assert.equal(l2Lsp.tlvs[3].summary,
  '3 prefixes: 192.0.2.0/24 metric 10; 198.51.100.4/30 metric 20 (up/down); 10.0.0.0/24 metric 30 [sub-TLV 1 (4 bytes) 0x0000000a]');
assert.equal(l2Lsp.tlvs[6].summary,
  '2 prefixes: 2001:db8:1::/64 metric 10; 2001:db8:2::/48 metric 20 (up/down, external)');
assert.equal(l2Lsp.tlvs[9].summary, 'Router ID 192.0.2.2, flags S, D');

const csnp = run(C.EXAMPLES.l1Csnp);
assert.equal(csnp.systemId, '0102.0304.0506.00');
assert.equal(csnp.lspEntryCount, 2);
assert.deepEqual(csnp.lspEntries, [
  { remainingLifetime: 1199, lspId: '0102.0304.0506.00-00', sequenceNumber: 1, checksum: '0x1234' },
  { remainingLifetime: 900, lspId: '0102.0304.0507.00-00', sequenceNumber: 2, checksum: '0xabcd' },
]);

const psnp = run(C.EXAMPLES.l1Psnp);
assert.equal(psnp.lspEntryCount, 1);
assert.equal(psnp.tlvs[1].summary, 'HMAC-MD5 Authentication, 16 bytes: 0x11111111111111111111111111111111');
assert.deepEqual(psnp.notes, ['TLV 10 uses HMAC-MD5 Authentication; the digest is shown as hex and not verified because that needs the shared key.']);

// ---- The scapy-built fixture vectors ----
const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'isis_pdu_vectors.json'), 'utf8'));
assert.equal(fixture.packets.length, 15, 'fifteen fixture packets');
let fixtureFields = 0;
for (const packet of fixture.packets) {
  const actual = run(packet.hex);
  if (!packet.scapy) {
    assert.equal(packet.name, 'l2_lsp_idlen8');
    assert.equal(actual.headerLength, 29);
    assert.equal(actual.lspId, '0102.0304.0506.0708.00-00');
    assert.equal(actual.checksumValid, true);
    fixtureFields += 3;
    continue;
  }
  const scapy = packet.scapy;
  assert.equal(actual.pduType, scapy.pduType, packet.name + ' pduType');
  assert.equal(actual.headerLength, scapy.headerLength, packet.name + ' headerLength');
  assert.equal(actual.idLengthField, scapy.idLengthField, packet.name + ' idLengthField');
  assert.equal(actual.pduLength, scapy.pduLength, packet.name + ' pduLength');
  assert.deepEqual(actual.tlvs.map((tlv) => tlv.code), scapy.tlvCodes, packet.name + ' tlv codes');
  assert.deepEqual(actual.tlvs.map((tlv) => tlv.length), scapy.tlvLengths, packet.name + ' tlv lengths');
  fixtureFields += 5;
  if (scapy.sourceId !== undefined) {
    assert.equal(actual.systemId, scapy.sourceId, packet.name + ' sourceId');
    fixtureFields += 1;
  }
  if (scapy.lspId !== undefined) {
    assert.equal(actual.lspId, scapy.lspId, packet.name + ' lspId');
    fixtureFields += 1;
  }
  if (scapy.sequenceNumber !== undefined) {
    assert.equal(actual.sequenceNumber, scapy.sequenceNumber, packet.name + ' sequenceNumber');
    fixtureFields += 1;
  }
  if (scapy.checksum !== undefined) {
    assert.equal(actual.checksum, '0x' + scapy.checksum.toString(16).padStart(4, '0'), packet.name + ' checksum');
    assert.equal(actual.checksumValid, true, packet.name + ' checksum valid');
    fixtureFields += 2;
  }
  if (scapy.holdingTime !== undefined) {
    assert.equal(actual.holdingTime, scapy.holdingTime, packet.name + ' holdingTime');
    fixtureFields += 1;
  }
  if (scapy.priority !== undefined) {
    assert.equal(actual.priority, scapy.priority, packet.name + ' priority');
    fixtureFields += 1;
  }
  if (scapy.lanId !== undefined) {
    assert.equal(actual.lanId, scapy.lanId, packet.name + ' lanId');
    fixtureFields += 1;
  }
  if (scapy.localCircuitId !== undefined) {
    assert.equal(actual.localCircuitId, scapy.localCircuitId, packet.name + ' localCircuitId');
    fixtureFields += 1;
  }
  if (scapy.remainingLifetime !== undefined) {
    assert.equal(actual.remainingLifetime, scapy.remainingLifetime, packet.name + ' lifetime');
    fixtureFields += 1;
  }
  if (scapy.flags !== undefined) {
    assert.equal(actual.flags, scapy.flags, packet.name + ' flags');
    fixtureFields += 1;
  }
  if (scapy.startLspId !== undefined) {
    const parts = actual.systemId.split('.');
    const node = parts.slice(0, 4).join('.');
    assert.equal(scapy.startLspId.slice(0, 14).toLowerCase(), '0000.0000.0000');
    assert.equal(scapy.endLspId.slice(0, 14).toLowerCase(), 'ffff.ffff.ffff');
    assert.equal(parts.length, 4);
    fixtureFields += 2;
  }
}
assert.ok(fixtureFields > 100, 'the fixture vectors pin over a hundred scapy fields');

// ---- An independent IS-IS writer in this realm ----
const be16 = (value) => [(value >> 8) & 255, value & 255];
const be24 = (value) => [(value >> 16) & 255, (value >> 8) & 255, value & 255];
const be32 = (value) => [(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
const ip4 = (text) => text.split('.').map(Number);
const hexOf = (bytes) => bytes.map((byte) => byte.toString(16).padStart(2, '0')).join(' ');
const tlv = (code, value) => [code, value.length, ...value];

function fletcher(bytes) {
  // ISO 8473 Fletcher check bytes over the LSP from byte 12, checksum at offset 12.
  let c0 = 0;
  let c1 = 0;
  for (let at = 12; at < bytes.length; at += 1) {
    const value = (at === 24 || at === 25) ? 0 : bytes[at];
    c0 = (c0 + value) % 255;
    c1 = (c1 + c0) % 255;
  }
  const length = bytes.length - 12;
  let x = ((length - 13) * c0 - c1) % 255;
  if (x <= 0) x += 255;
  let y = 510 - c0 - x;
  if (y > 255) y -= 255;
  return (x << 8) | y;
}

function lanHello({ level = 1, circuit = 1, sysid = '010203040506', holding = 30, priority = 1, lanid = '01020304050600', tlvs = [] }) {
  const body = [circuit, ...ip4Mac(sysid), ...be16(holding), 0, 0, priority, ...ip4Mac(lanid), ...tlvs.flat()];
  const bytes = [0x83, 27, 1, 0, level === 1 ? 15 : 16, 1, 0, 0, ...body];
  const length = bytes.length;
  bytes[17] = (length >> 8) & 255;
  bytes[18] = length & 255;
  return bytes;
}
function p2pHello({ circuit = 2, sysid = '010203040506', holding = 30, local = 1, tlvs = [] }) {
  const body = [circuit, ...ip4Mac(sysid), ...be16(holding), 0, 0, local, ...tlvs.flat()];
  const bytes = [0x83, 20, 1, 0, 17, 1, 0, 0, ...body];
  const length = bytes.length;
  bytes[17] = (length >> 8) & 255;
  bytes[18] = length & 255;
  return bytes;
}
function ip4Mac(textHex) {
  const out = [];
  for (let i = 0; i < textHex.length; i += 2) out.push(parseInt(textHex.slice(i, i + 2), 16));
  return out;
}
function lsp({ level = 1, source = '010203040506', pseudo = 0, fragment = 0, lifetime = 1199, seq = 1, flags = 0x01, tlvs = [] }) {
  const body = [...ip4Mac(source), pseudo, fragment];
  const fixed = [0x83, 27, 1, 0, level === 1 ? 18 : 20, 1, 0, 0, 0, 0, ...be16(lifetime),
    ...body, ...be32(seq), 0, 0, flags, ...tlvs.flat()];
  const bytes = fixed;
  const length = bytes.length;
  bytes[8] = (length >> 8) & 255;
  bytes[9] = length & 255;
  const sum = fletcher(bytes);
  bytes[24] = (sum >> 8) & 255;
  bytes[25] = sum & 255;
  return bytes;
}
function csnpPdu({ level = 1, source = '010203040506', start = '0000000000000000', end = 'ffffffffffffffff', tlvs = [] }) {
  const bytes = [0x83, 33, 1, 0, level === 1 ? 24 : 25, 1, 0, 0, 0, 0,
    ...ip4Mac(source), 0, ...ip4Mac(start), ...ip4Mac(end), ...tlvs.flat()];
  const length = bytes.length;
  bytes[8] = (length >> 8) & 255;
  bytes[9] = length & 255;
  return bytes;
}
function psnpPdu({ level = 1, source = '010203040506', tlvs = [] }) {
  const bytes = [0x83, 17, 1, 0, level === 1 ? 26 : 27, 1, 0, 0, 0, 0, ...ip4Mac(source), 0, ...tlvs.flat()];
  const length = bytes.length;
  bytes[8] = (length >> 8) & 255;
  bytes[9] = length & 255;
  return bytes;
}

const freshHello = run(hexOf(lanHello({
  tlvs: [tlv(1, [3, 0x49, 0x00, 0x01]), tlv(129, [0xcc]), tlv(132, ip4('10.1.2.3')),
    tlv(6, [...ip4Mac('aabbccddeeff'), ...ip4Mac('112233445566')]), tlv(8, [0, 0])],
})));
assert.equal(freshHello.pduTypeName, 'L1 LAN Hello');
assert.equal(freshHello.systemId, '0102.0304.0506');
assert.equal(freshHello.lanId, '0102.0304.0506.00');
assert.equal(freshHello.tlvs[0].summary, '1 area: 49.0001');
assert.equal(freshHello.tlvs[2].summary, '1 address: 10.1.2.3');
assert.equal(freshHello.tlvs[3].summary, '2 neighbours: aabb.ccdd.eeff, 1122.3344.5566');
assert.deepEqual(freshHello.notes, []);
assert.equal(failure(hexOf(lanHello({ circuit: 0, tlvs: [] }))), null);
assert.deepEqual(run(hexOf(lanHello({ circuit: 0, tlvs: [] }))).notes,
  ['Circuit type 0 is reserved; the PDU should be ignored.']);

const freshP2P = run(hexOf(p2pHello({ tlvs: [tlv(240, [0, ...be32(7), ...ip4Mac('aabbccddeeff'), ...be32(9)])] })));
assert.equal(freshP2P.tlvs[0].summary, 'Up, local circuit 7, neighbour aabb.ccdd.eeff, neighbour circuit 9');
const p2pStates = [
  [[2], 'Down'],
  [[1, ...be32(3)], 'Initializing, local circuit 3'],
  [[0, ...be32(4), ...ip4Mac('010203040506')], 'Up, local circuit 4, neighbour 0102.0304.0506'],
];
for (const [value, text] of p2pStates) {
  assert.equal(run(hexOf(p2pHello({ tlvs: [tlv(240, value)] }))).tlvs[0].summary, text);
}

const freshLsp = run(hexOf(lsp({
  tlvs: [
    tlv(1, [3, 0x49, 0x00, 0x01]),
    tlv(2, [0, 10, 0x80, 0x80, 0x80, ...ip4Mac('01020304050700'), 0x14, 0x80, 0x80, 0x80, ...ip4Mac('01020304050801')]),
    tlv(128, [10, 0x80, 0x80, 0x80, ...ip4('192.0.2.0'), ...ip4('255.255.255.0')]),
    tlv(137, [...Buffer.from('core-r1', 'ascii')]),
  ],
})));
assert.equal(freshLsp.checksumValid, true);
assert.equal(freshLsp.flagsText, 'L1');
assert.equal(freshLsp.tlvs[1].summary,
  'Virtual flag 0; 2 neighbours: 0102.0304.0507.00 default metric 10 (internal); 0102.0304.0508.01 default metric 20 (internal)');
assert.equal(freshLsp.tlvs[2].summary, '1 prefix: 192.0.2.0/255.255.255.0 metric 10 (internal)');
assert.equal(freshLsp.tlvs[3].summary, '"core-r1"');

const badLsp = lsp({ tlvs: [tlv(1, [3, 0x49, 0x00, 0x01])] });
badLsp[badLsp.length - 1] ^= 0x40;
const badResult = run(hexOf(badLsp));
assert.equal(badResult.checksumValid, false);
assert.ok(badResult.checksumComputed.startsWith('0x'));
assert.equal(badResult.notes.length, 1);
assert.ok(badResult.notes[0].startsWith('The LSP checksum '));

const purged = run(hexOf(lsp({ lifetime: 0, tlvs: [] })));
assert.equal(purged.remainingLifetime, 0);
assert.equal(purged.checksumValid, true);
assert.ok(purged.notes.includes('The LSP has a remaining lifetime of 0, which marks it as purged.'));

const flagsAll = run(hexOf(lsp({ flags: 0xff, tlvs: [] })));
assert.equal(flagsAll.flagsText, 'P, ATT-default, ATT-delay, ATT-expense, ATT-error, OL, L2');

function float32(value) {
  const buf = new ArrayBuffer(4);
  const view = new DataView(buf);
  view.setFloat32(0, value);
  return [view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3)];
}
const subTlvs = [
  ...tlv(3, [0, 0, 0, 1]),
  ...tlv(6, ip4('192.0.2.1')),
  ...tlv(8, ip4('192.0.2.2')),
  ...tlv(9, float32(100000000)),
  ...tlv(10, float32(50000000)),
  ...tlv(11, [...float32(1e9), ...float32(9e8), ...float32(8e8), ...float32(7e8), ...float32(6e8), ...float32(5e8), ...float32(4e8), ...float32(3e8)]),
  ...tlv(18, be24(1234)),
  ...tlv(99, [0xde, 0xad]),
];
const te = run(hexOf(lsp({
  level: 2, flags: 0x03,
  tlvs: [
    tlv(22, [...ip4Mac('010203040506'), 0, 0, 0, 10, subTlvs.length, ...subTlvs]),
    tlv(135, [...be32(10), 0x18, 192, 0, 2, ...be32(20), 0x80 | 0x1e, 198, 51, 100, 4]),
    tlv(236, [...be32(10), 0x20, 64, 0x20, 0x01, 0x0d, 0xb8, 0, 1, 0, 0, 2, 0, 0,
      ...be32(20), 0xc0, 48, 0x20, 0x01, 0x0d, 0xb8, 0, 2]),
    tlv(242, [192, 0, 2, 2, 0x03, ...tlv(2, [0xaa, 0xbb])]),
    tlv(10, [3, 1, 2, 3, 4]),
    tlv(8, [0, 0, 0]),
    tlv(200, [0xab, 0xcd, 0xef]),
  ],
})));
assert.equal(te.checksumValid, true);
assert.equal(te.tlvs[0].summary.length, 240, 'the TE neighbour summary is clipped at 240 characters');
assert.ok(te.tlvs[0].summary.startsWith('1 neighbour: 0102.0304.0506.00 metric 10 [admin group 0x00000001; IPv4 interface 192.0.2.1; IPv4 neighbour 192.0.2.2; max bandwidth 100 MB/s; max reservable bandwidth 50 MB/s; unreserved bandwidth 1 GB/s/900 MB/s/8'));
const teSmall = run(hexOf(lsp({
  level: 2, flags: 0x03,
  tlvs: [tlv(22, [...ip4Mac('010203040506'), 0, 0, 0, 10, 9, ...tlv(18, be24(1234)), ...tlv(99, [0xde, 0xad])])],
})));
assert.equal(teSmall.tlvs[0].summary, '1 neighbour: 0102.0304.0506.00 metric 10 [TE metric 1234; sub-TLV 99 (2 bytes) 0xdead]');
assert.equal(te.tlvs[1].summary, '2 prefixes: 192.0.2.0/24 metric 10; 198.51.100.4/30 metric 20 (up/down)');
assert.equal(te.tlvs[2].summary, '2 prefixes: 2001:db8:1::/64 metric 10 [sub-TLV 0 (0 bytes)]; 2001:db8:2::/48 metric 20 (up/down, external)');
assert.equal(te.tlvs[3].summary, 'Router ID 192.0.2.2, flags S, D; sub-TLV 2 (2 bytes) 0xaabb');
assert.equal(te.tlvs[4].summary, 'Cryptographic Authentication, 4 bytes: 0x01020304');
assert.equal(te.tlvs[6].name, 'Unknown');
assert.equal(te.tlvs[6].summary, '0xabcdef');
assert.deepEqual(te.notes, ['TLV 10 uses Cryptographic Authentication; the digest is shown as hex and not verified because that needs the shared key.']);

const snp = run(hexOf(csnpPdu({
  tlvs: [tlv(9, [...be16(1199), ...ip4Mac('010203040506'), 0, 0, ...be32(7), 0x12, 0x34, ...be16(900), ...ip4Mac('010203040507'), 0, 0, ...be32(8), 0x56, 0x78])],
})));
assert.equal(snp.lspEntryCount, 2);
assert.deepEqual(snp.lspEntries.map((entry) => entry.lspId), ['0102.0304.0506.00-00', '0102.0304.0507.00-00']);
assert.deepEqual(snp.lspEntries.map((entry) => entry.checksum), ['0x1234', '0x5678']);
assert.equal(snp.tlvs[0].summary, '2 LSP entries: 0102.0304.0506.00-00 lifetime 1199 seq 0x00000007; 0102.0304.0507.00-00 lifetime 900 seq 0x00000008');
const pSnp = run(hexOf(psnpPdu({ tlvs: [tlv(8, [])] })));
assert.equal(pSnp.lspEntryCount, 0);
assert.equal(pSnp.tlvs[0].summary, '0 padding bytes');
assert.equal(pSnp.notes[0], undefined);

// Length rules for TLV 135 and 236 at the /0 and /32, /0 and /128 bounds.
const extremes = run(hexOf(lsp({
  level: 2,
  tlvs: [
    tlv(135, [...be32(5), 0x00, ...be32(6), 0x20, 192, 0, 2, 1]),
    tlv(236, [...be32(5), 0x00, 0, ...be32(6), 0x00, 128, 0x20, 0x01, 0x0d, 0xb8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]),
    tlv(240, [0]),
    tlv(132, []),
    tlv(129, []),
  ],
})));
assert.equal(extremes.tlvs[0].summary, '2 prefixes: 0.0.0.0/0 metric 5; 192.0.2.1/32 metric 6');
assert.equal(extremes.tlvs[1].summary, '2 prefixes: ::/0 metric 5; 2001:db8::1/128 metric 6');
assert.equal(extremes.tlvs[2].summary, 'Up');
assert.equal(extremes.tlvs[3].summary, '0 addresses');
assert.equal(extremes.tlvs[4].summary, '0 protocols');
assert.equal(extremes.checksumValid, true);

// ---- Limits that need long inputs ----
assert.equal(failure(new Array(8193).fill('00').join(' ')), 'Paste at most 8192 bytes.');
const manyTlvs = [];
for (let i = 0; i < 256; i += 1) manyTlvs.push([8, 0]);
const full = run(hexOf(lsp({ tlvs: manyTlvs })));
assert.equal(full.tlvCount, 256);
const tooMany = manyTlvs.concat([[8, 0]]);
assert.equal(failure(hexOf(lsp({ tlvs: tooMany }))), 'The PDU carries more than 256 TLVs; this page decodes at most 256.');

const wideEntries = [];
for (let i = 1; i <= 20; i += 1) wideEntries.push(10, 0x80, 0x80, 0x80, ...ip4('192.168.100.' + i), ...ip4('255.255.255.0'));
const wide = run(hexOf(lsp({ tlvs: [tlv(128, wideEntries)] })));
assert.equal(wide.tlvs[0].summary.length, 240, 'a long TLV summary is clipped at 240 characters');
assert.ok(wide.tlvs[0].summary.endsWith('...'));

const longUnknown = run(hexOf(lsp({ tlvs: [tlv(250, new Array(80).fill(0xab))] })));
assert.equal(longUnknown.tlvs[0].summary.length, 145, 'a hex preview is clipped after 70 octets');
assert.ok(longUnknown.tlvs[0].summary.startsWith('0xabab') && longUnknown.tlvs[0].summary.endsWith('...'));

// Input formats: offset labels, colon-separated pairs, 0x prefixes and case.
const exampleHex = C.EXAMPLES.l1LanHello;
assert.equal(run('0000: ' + exampleHex).pduLength, 62);
assert.equal(run(exampleHex.replace(/ /g, ':')).byteLength, 62);
assert.equal(run(exampleHex.toUpperCase()).headline, 'L1 LAN Hello');
assert.equal(run(exampleHex.split(' ').map((pair) => '0x' + pair).join(' ')).headline, 'L1 LAN Hello');

// ---- Page contract ----
assert.match(html, /<label[^>]*\bfor="example"/);
assert.match(html, /<label[^>]*\bfor="hex"/);
assert.match(html, /role="alert"/);
assert.match(html, /aria-live="polite"/);
assert.match(html, /min-height:44px/);
assert.match(html, /color:var\(--on-accent,#fff\)/);
assert.match(html, /table\.ref\{display:table/);
assert.match(html, /@media \(max-width:600px\)/);
assert.match(html, /@media \(max-width:760px\)/);
assert.match(html, /\[hidden\]\{display:none !important\}/);
assert.match(html, /class="note"/);
for (const id of ['summary-table', 'tlvs-table', 'entries-table', 'tlvs-wrap', 'entries-wrap']) {
  assert.ok(html.includes('id="' + id + '"'), 'markup carries #' + id);
}
assert.ok(!/\son(?:click|input|change|submit|load|keydown)\s*=/i.test(html), 'no inline event handlers');
assert.ok(!/<script[^>]+src=["'][^"']*(?:cdn|googleapis|unpkg)/i.test(html), 'no CDN script');
assert.ok(!/https?:\/\//.test(html), 'the page carries no off-site URL');
const inline = html.slice(html.indexOf(startMarker));
assert.ok(!/fetch\(|XMLHttpRequest|localStorage/.test(inline), 'the page script makes no network call');
assert.ok(html.includes('els.hex.value = C.EXAMPLES[els.example.value]'), 'the shipped example is loaded on start');
assert.ok(html.includes('event.ctrlKey || event.metaKey'), 'Ctrl+Enter decodes a textarea');
for (const option of html.matchAll(/<option value="[^"]+">([^<]+)<\/option>/g)) {
  assert.ok(option[1].length <= 24, 'option label fits the 320 px select: ' + option[1]);
}
const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'no duplicate element ids');
const requested = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requested.length >= 8, 'the page looks up its controls');
for (const id of requested) assert.ok(ids.includes(id), 'requested id exists in markup: ' + id);

console.log('isis pdu decoder: 63 catalog cases (13 golden, 16 boundary, 34 refusals), ' + checked +
  ' field expectations, ' + fixtureFields + ' scapy fixture fields, independent packet writer, limits and page contract pass');
