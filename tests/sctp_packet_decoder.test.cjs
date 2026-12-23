/* SCTP packet decoder: the RFC 9260 common header and chunk framing, the
   per-chunk bodies (DATA, I-DATA, INIT, INIT ACK, SACK, HEARTBEAT, ABORT,
   SHUTDOWN, ERROR, COOKIE ECHO, AUTH, RE-CONFIG, FORWARD TSN, ASCONF, PAD),
   the CRC32c checksum, an independently written builder and reader over a
   random sweep, the catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'sctp-packet-decoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* sctp-packet-core:start */';
const endMarker = '/* sctp-packet-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const C = vm.runInThisContext('(function(){\n' + coreSource + '\nreturn SctpPacketCore;\n})', { filename: 'sctp-core.js' })();

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'SCTP Packet Decoder');
assert.equal(record.category, 'Networking');
assert.equal(record.subcategory, 'Packet analysis');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(/^2026-12-22T\d\d:\d\d:\d\dZ$/.test(record.added), 'added date is an ISO timestamp on the release day');
for (const tag of ['networking', 'sctp', 'packet-analysis', 'wire-format', 'rfc-4960', 'transport-protocol', 'crc32c', 'troubleshooting']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
assert.ok(record.aliases.length >= 12, 'aliases cover the search spellings');
assert.ok(record.method.includes('RFC 9260') && record.method.includes('CRC32c'), 'method names the RFC and CRC32c');
assert.ok(record.method.includes('RFC 8260') && record.method.includes('RFC 4895') && record.method.includes('RFC 6525'), 'method names the extension RFCs');
assert.ok(record.method.includes('IANA') && record.method.includes('browser'), 'method names the registry and local execution');
assert.ok(record.guidance.length > 150 && record.guidance.length < 500, 'guidance is a short banner');
assert.ok(record.guidance.includes('CRC32c') && record.guidance.includes('not interpreted'), 'guidance states the checksum and the limits');
assert.equal(record.sources.length, 9, 'nine sources are cited');
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url)), 'sources carry https URLs');
for (const fragment of ['rfc-editor.org/rfc/rfc9260.txt', 'rfc-editor.org/rfc/rfc4960.txt', 'rfc-editor.org/rfc/rfc8260.txt',
  'rfc-editor.org/rfc/rfc4895.txt', 'rfc-editor.org/rfc/rfc6525.txt', 'rfc-editor.org/rfc/rfc3758.txt',
  'rfc-editor.org/rfc/rfc5061.txt', 'rfc-editor.org/rfc/rfc4820.txt', 'iana.org/assignments/sctp-parameters']) {
  assert.ok(record.sources.some((source) => source.url.includes(fragment)), 'source present: ' + fragment);
}

// ---- Independent helpers written from the RFC byte offsets.
const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (text) => plain(C.decode(text));
const failure = (text) => {
  try { run(text); } catch (error) { return error.message; }
  return null;
};
const put16 = (out, value) => { out.push((value >>> 8) & 255, value & 255); return out; };
const put32 = (out, value) => { out.push((value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255); return out; };
const u16 = (bytes, at) => (bytes[at] * 256) + bytes[at + 1];
const u32 = (bytes, at) => ((bytes[at] * 16777216) + (bytes[at + 1] * 65536) + (bytes[at + 2] * 256) + bytes[at + 3]) >>> 0;
const u32le = (bytes, at) => ((bytes[at + 3] * 16777216) + (bytes[at + 2] * 65536) + (bytes[at + 1] * 256) + bytes[at]) >>> 0;
const hexstr = (bytes) => bytes.map((b) => (b < 16 ? '0' : '') + b.toString(16).toUpperCase()).join(' ');
const hexBytes = (bytes, from, to) => bytes.slice(from, to).map((b) => (b < 16 ? '0' : '') + b.toString(16)).join(' ');
const preview = (bytes, from, to, limit) => {
  const count = Math.max(0, to - from);
  const shown = Math.min(count, limit);
  let text = hexBytes(bytes, from, from + shown);
  if (count > shown) text += ' ...';
  return text;
};
const pad4 = (bytes) => { const out = bytes.slice(); while (out.length % 4) out.push(0); return out; };
const tlv = (type, value) => { const out = []; put16(out, type); put16(out, 4 + value.length); return pad4(out.concat(value)); };
const chunkB = (type, flags, value) => { const out = [type, flags]; put16(out, 4 + value.length); return pad4(out.concat(value)); };
const ipv4B = (text) => text.split('.').map(Number);
const ipv6B = (text) => {
  const [left, right] = text.split('::');
  const lg = left ? left.split(':').filter(Boolean).map((g) => parseInt(g, 16)) : [];
  const rg = right ? right.split(':').filter(Boolean).map((g) => parseInt(g, 16)) : [];
  const groups = lg.concat(new Array(8 - lg.length - rg.length).fill(0), rg);
  const out = [];
  for (const g of groups) put16(out, g);
  return out;
};
const CRC_TABLE_LOCAL = (() => {
  const table = [];
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = (c & 1) ? ((c >>> 1) ^ 0x82F63B78) : (c >>> 1);
    table.push(c >>> 0);
  }
  return table;
})();
const crc32cLocal = (bytes) => {
  let crc = 0xFFFFFFFF;
  for (const b of bytes) crc = ((crc >>> 8) ^ CRC_TABLE_LOCAL[(crc ^ b) & 0xFF]) >>> 0;
  return (crc ^ 0xFFFFFFFF) >>> 0;
};
const packetB = (chunks, options = {}) => {
  const out = [];
  put16(out, options.src === undefined ? 5000 : options.src);
  put16(out, options.dst === undefined ? 5001 : options.dst);
  put32(out, options.vtag === undefined ? 0 : options.vtag);
  put32(out, 0);
  const body = out.concat(...chunks);
  const crc = crc32cLocal(body);
  body[8] = crc & 255; body[9] = (crc >>> 8) & 255; body[10] = (crc >>> 16) & 255; body[11] = (crc >>> 24) & 255;
  body.crc = crc;
  return body;
};
const INIT_HEAD = (tag, rwnd, os, mis, tsn) => { const out = []; put32(out, tag); put32(out, rwnd); put16(out, os); put16(out, mis); put32(out, tsn); return out; };

// ---- Published CRC32c check values (Castagnoli, reflected) and boundaries.
assert.equal(C.crc32c([], -1, -1), 0x00000000, 'CRC32c of nothing is 0');
assert.equal(C.crc32c([...Buffer.from('a')], -1, -1), 0xC1D04330, 'CRC32c("a")');
assert.equal(C.crc32c([...Buffer.from('abc')], -1, -1), 0x364B3FB7, 'CRC32c("abc")');
assert.equal(C.crc32c([...Buffer.from('123456789')], -1, -1), 0xE3069283, 'CRC32c("123456789")');
assert.equal(C.crc32c([...Buffer.from('The quick brown fox jumps over the lazy dog')], -1, -1), 0x22620404, 'CRC32c("The quick brown fox jumps over the lazy dog")');
assert.equal(C.crc32c([0, 1, 2, 3, 4, 5, 6, 7, 8, 9], -1, -1), 0x022C2131, 'CRC32c(00..09)');

// ---- Default page sample: INIT with IPv4, ECN capable and supported extensions.
const SAMPLE_HEX = '13 88 13 89 00 00 00 00 DD 8B F3 B2 01 00 00 28 A1 B2 C3 D4 00 01 A0 00 00 0A 00 0A 11 22 33 44 00 05 00 08 C0 00 02 0A 80 00 00 04 80 08 00 08 C1 80 0F 40';
const sample = run(SAMPLE_HEX);
assert.equal(sample.headline, 'INIT chunk');
assert.equal(sample.subline, 'Ports 5000 -> 5001, verification tag 0x00000000, 1 chunk, 52 bytes');
assert.equal(sample.checksumStoredHex, '0xb2f38bdd');
assert.equal(sample.checksumComputedHex, '0xb2f38bdd');
assert.equal(sample.checksumOk, true);
assert.equal(sample.checksumText, '0xb2f38bdd (CRC32c verified)');
assert.equal(sample.chunks[0].fields.initiateTag, 2712847316);
assert.equal(sample.chunks[0].fields.aRwnd, 106496);
assert.equal(sample.chunks[0].fields.initialTsn, 287454020);
assert.equal(sample.chunks[0].tlvs[0].valueText, '192.0.2.10');
assert.equal(sample.chunks[0].tlvs[2].valueText, 'ASCONF (193), ASCONF-ACK (128), AUTH (15), I-DATA (64)');
assert.deepEqual(sample.warnings, []);
assert.deepEqual(sample.notes, []);
// The checksum field holds the CRC32c little-endian: the wire bytes reverse the value.
assert.equal(sample.chunks.length, 1);
assert.equal(SAMPLE_HEX.slice(24, 35), 'DD 8B F3 B2', 'default sample pins the little-endian checksum bytes');

// ---- IPv6 address presentation (RFC 5952: longest zero run, first on a tie, never one group).
const ipv6Case = (text) => {
  const params = tlv(6, ipv6B(text));
  const bytes = packetB([chunkB(1, 0, INIT_HEAD(1, 2000, 1, 1, 0).concat(params))], { vtag: 0 });
  return run(hexstr(bytes)).chunks[0].tlvs[0].valueText;
};
assert.equal(ipv6Case('::'), '::');
assert.equal(ipv6Case('2001:db8::'), '2001:db8::');
assert.equal(ipv6Case('2001:db8::1'), '2001:db8::1');
assert.equal(ipv6Case('2001:db8:0:1:0:0:0:1'), '2001:db8:0:1::1');
assert.equal(ipv6Case('2001:db8:0:1:1:1:1:1'), '2001:db8:0:1:1:1:1:1');
assert.equal(ipv6Case('2001:0:0:1:0:0:0:1'), '2001:0:0:1::1');
assert.equal(ipv6Case('1:0:0:2:0:0:3:4'), '1::2:0:0:3:4');
assert.equal(ipv6Case('0:0:0:0:0:0:0:1'), '::1');

// ---- RFC 9260 section 3.3.4 SACK worked example and RFC 5061 section 4.2.1 ASCONF example.
{
  const sack = chunkB(3, 0, [].concat(put32([], 12), put32([], 4660), put16([], 2), put16([], 0), put16([], 2), put16([], 3), put16([], 5), put16([], 5)));
  const decoded = run(hexstr(packetB([sack], { src: 40000, dst: 9899, vtag: 0x0A0B0C0D })));
  assert.equal(decoded.chunks[0].fields.gaps[0].firstTsn, 14);
  assert.equal(decoded.chunks[0].fields.gaps[0].lastTsn, 15);
  assert.equal(decoded.chunks[0].fields.gaps[1].firstTsn, 17);
  assert.equal(decoded.chunks[0].fields.gaps[1].lastTsn, 17);
  assert.equal(decoded.chunks[0].rows.map((r) => r.label).join('|'), 'Cumulative TSN ack|a_rwnd|Gap ack blocks|Gap 1|Gap 2|Duplicate TSNs');
}
{
  const add = tlv(0xC001, [].concat(put32([], 0x01023474), tlv(5, ipv4B('192.0.2.1'))));
  const asconf = chunkB(193, 0, [].concat(put32([], 7), tlv(5, ipv4B('10.0.0.1')), add));
  const decoded = run(hexstr(packetB([asconf], { vtag: 0x10101010 })));
  assert.equal(decoded.chunks[0].tlvs[1].name, 'Add IP Address');
  assert.equal(decoded.chunks[0].tlvs[1].valueText, 'Correlation 0x01023474, IPv4 192.0.2.1');
  assert.equal(decoded.chunks[0].tlvs[1].length, 16);
  assert.equal(decoded.chunks[0].fields.sequenceNumber, 7);
  assert.ok(decoded.notes.some((note) => note.includes('AUTH chunk')));
}

// ---- Checksum mismatch, port zero and padding checks.
{
  const ack = chunkB(8, 0, []);
  const bytes = packetB([ack], { vtag: 0x12345678 });
  const good = crc32cLocal(bytes.map((b, i) => (i >= 8 && i < 12 ? 0 : b)));
  bytes[8] = 0; bytes[9] = 0; bytes[10] = 0; bytes[11] = 0;
  const decoded = run(hexstr(bytes));
  assert.equal(decoded.checksumOk, false);
  assert.equal(decoded.checksumComputedHex, '0x' + good.toString(16).padStart(8, '0'));
  assert.equal(decoded.warnings[0], 'The checksum does not match: the packet holds 0x00000000 but the CRC32c of the packet is 0x' + good.toString(16).padStart(8, '0') + '.');
  assert.ok(decoded.notes[0].includes('checksum offload'));
  // Wrong non-zero stored value: warning without the offload note.
  const wrong = packetB([ack], { vtag: 0x12345678 });
  wrong[8] = 0x78; wrong[9] = 0x56; wrong[10] = 0x34; wrong[11] = 0x12;
  const bad = run(hexstr(wrong));
  assert.equal(bad.checksumStoredHex, '0x12345678');
  assert.ok(bad.warnings[0].includes('0x12345678'));
  assert.deepEqual(bad.notes, []);
}
{
  const zeroPorts = run(hexstr(packetB([chunkB(8, 0, [])], { src: 0, dst: 0, vtag: 1 })));
  assert.ok(zeroPorts.warnings.includes('The source port is 0; RFC 9260 forbids port 0.'));
  assert.ok(zeroPorts.warnings.includes('The destination port is 0; RFC 9260 forbids port 0.'));
}
{
  // Non-zero chunk padding is warned, and a final chunk without padding is noted.
  const padded = chunkB(10, 0, [0xAB, 0xCD]);
  padded[6] = 0x01; padded[7] = 0x02; // length is 6, two padding bytes at offsets 6 and 7 (packet offset 18, 19)
  const bytes = packetB([padded]);
  const decoded = run(hexstr(bytes));
  assert.equal(decoded.chunks[0].padLength, 2);
  assert.equal(decoded.chunks[0].padHex, '01 02');
  assert.equal(decoded.warnings.join('|'), 'The padding after chunk 1 (COOKIE ECHO) at offset 18 is not zero: 01 02.');
  const raw = packetB([chunkB(10, 0, [0xAB, 0xCD])]);
  raw.length = 18; // cut the two padding bytes
  const crc = crc32cLocal(raw.map((b, i) => (i >= 8 && i < 12 ? 0 : b)));
  raw[8] = crc & 255; raw[9] = (crc >>> 8) & 255; raw[10] = (crc >>> 16) & 255; raw[11] = (crc >>> 24) & 255;
  const cut = run(hexstr(raw));
  assert.equal(cut.chunks[0].padLength, 0);
  assert.ok(cut.notes.includes('Chunk 1 (COOKIE ECHO) ends the packet without all of its padding bytes.'));
}

// ---- Extra refusals and structural rules beyond the catalog list.
{
  const packet = (bytes) => run(hexstr(bytes));
  const authShortRaw = packetB([chunkB(15, 0, [0, 0, 0, 0])]);
  authShortRaw[14] = 0; authShortRaw[15] = 4; // shorten declared length to 4
  assert.equal(failure(hexstr(authShortRaw)), 'Chunk 1 (AUTH) declares length 4, shorter than the 8-byte AUTH header.');
  const reconfigShort = packetB([chunkB(130, 0, [0, 0, 0, 0])]);
  assert.equal(failure(hexstr(reconfigShort)), 'Chunk 1 (RE-CONFIG) declares length 8; a RE-CONFIG chunk needs at least one parameter, so 12 bytes or more.');
  const ackShort = packetB([chunkB(128, 0, [])]);
  assert.equal(failure(hexstr(ackShort)), 'Chunk 1 (ASCONF-ACK) declares length 4; it needs a 4-byte sequence number and 4 bytes or more, so 8 bytes or more.');
  const asconfShort = packetB([chunkB(193, 0, [].concat(put32([], 1)))]);
  assert.equal(failure(hexstr(asconfShort)), 'Chunk 1 (ASCONF) declares length 8; it needs a 4-byte sequence number and an IPv4 or IPv6 Address parameter, so 16 bytes or more.');
  const badV6 = packetB([chunkB(1, 0, INIT_HEAD(1, 2000, 1, 1, 0).concat(tlv(6, [1, 2, 3, 4, 5, 6])))]); // six value bytes
  assert.equal(failure(hexstr(badV6)), 'The IPv6 Address parameter at offset 32 has 6 bytes of value; the parameter is 20 bytes in total.');
  const badIpv4 = packetB([chunkB(1, 0, INIT_HEAD(1, 2000, 1, 1, 0).concat(tlv(5, [1, 2, 3, 4])))]); // exactly four value bytes
  assert.equal(run(hexstr(badIpv4)).chunks[0].tlvs[0].valueText, '1.2.3.4');
  const shortParam = packetB([chunkB(1, 0, INIT_HEAD(1, 2000, 1, 1, 0).concat([0, 5, 0, 12, 192, 0]))]);
  assert.equal(failure(hexstr(shortParam)), 'The parameter at offset 32 (IPv4 Address) declares 12 bytes but only 6 remain in chunk 1 (INIT).');
  const tinyParam = packetB([chunkB(1, 0, INIT_HEAD(1, 2000, 1, 1, 0).concat([0, 5, 0, 2]))]);
  assert.equal(failure(hexstr(tinyParam)), 'The parameter at offset 32 (IPv4 Address) declares length 2, shorter than its 4-byte header.');
}

// ---- Bundling, ordering and reserved-field rules.
{
  const bundled = packetB([chunkB(1, 0, INIT_HEAD(1, 2000, 1, 1, 0)), chunkB(8, 0, [])], { vtag: 0x12345678 });
  const decoded = run(hexstr(bundled));
  assert.ok(decoded.warnings.includes('A packet that carries an INIT chunk must use a verification tag of 0 (RFC 9260 section 3.1); this packet has 0x12345678.'));
  assert.ok(decoded.notes.includes('A INIT chunk must not be bundled with other chunks (RFC 9260 section 3); this packet carries 2 chunks.'));
}
{
  const abortWithData = packetB([chunkB(0, 0x03, [].concat(put32([], 1), put16([], 0), put16([], 0), put32([], 51), [0x41])), chunkB(6, 0x00, [])], { vtag: 2 });
  const decoded = run(hexstr(abortWithData));
  assert.ok(decoded.warnings.includes('A DATA chunk must not be bundled with an ABORT chunk (RFC 9260 section 3.3.7).'));
}
{
  const twice = packetB([chunkB(11, 0, []), chunkB(15, 0, [].concat(put16([], 0), put16([], 3), new Array(8).fill(0))), chunkB(15, 0, [].concat(put16([], 1), put16([], 1), new Array(8).fill(0)))], { vtag: 3 });
  const decoded = run(hexstr(twice));
  assert.ok(decoded.warnings.includes('An SCTP packet carries at most one AUTH chunk (RFC 4895 section 5.1); this packet has 2.'));
  assert.ok(decoded.notes.includes('Chunks before the AUTH chunk are not authenticated (RFC 4895 section 5.1).'));
}
{
  const initCookie = packetB([chunkB(1, 0, INIT_HEAD(1, 2000, 1, 1, 0).concat(tlv(7, [1, 2, 3, 4]), tlv(11, [0x68, 0x6F, 0x73, 0x74, 0x00])))], { vtag: 0 });
  const decoded = run(hexstr(initCookie));
  assert.ok(decoded.notes.includes('Chunk 1 (INIT) carries a State Cookie parameter (7), which belongs in an INIT ACK chunk.'));
  assert.ok(decoded.warnings.includes('Chunk 1 (INIT) carries a Host Name Address parameter (11); RFC 9260 says the receiver should answer with an ABORT.'));
  assert.equal(decoded.chunks[0].tlvs[1].valueText, 'host');
}
{
  const initAckNoCookie = packetB([chunkB(2, 0, INIT_HEAD(1, 2000, 1, 1, 0))], { vtag: 0x1234 });
  const decoded = run(hexstr(initAckNoCookie));
  assert.ok(decoded.notes.includes('Chunk 1 (INIT ACK) carries no State Cookie parameter (7); RFC 9260 expects one in every INIT ACK.'));
}
{
  const errorEmpty = run(hexstr(packetB([chunkB(9, 0, [])], { vtag: 1 })));
  assert.ok(errorEmpty.warnings.includes('Chunk 1 (ERROR) carries no error causes; RFC 9260 expects one or more.'));
  const beatEmpty = run(hexstr(packetB([chunkB(4, 0, [])], { vtag: 1 })));
  assert.equal(failure(hexstr(packetB([chunkB(4, 0, [])], { vtag: 1 }))), null);
  assert.ok(beatEmpty.warnings.includes('Chunk 1 (HEARTBEAT) carries no Heartbeat Info parameter (type 1).'));
  const beatOdd = run(hexstr(packetB([chunkB(4, 0, tlv(5, [1, 2, 3, 4]))], { vtag: 1 })));
  assert.ok(beatOdd.notes.includes('A HEARTBEAT chunk normally carries a Heartbeat Info parameter (type 1) first; chunk 1 (HEARTBEAT) starts with IPv4 Address.'));
}
{
  const unknown = run(hexstr(packetB([chunkB(200, 0x07, [0xAA, 0xBB])], { vtag: 1 })));
  assert.equal(unknown.chunks[0].name, 'type 200');
  assert.equal(unknown.chunks[0].flagsText, '0x07');
  assert.equal(unknown.chunks[0].fields.preview, 'aa bb');
  assert.ok(unknown.notes.includes('Chunk 1 (type 200) is not decoded field by field; its value bytes are shown as hex.'));
  const reserved = run(hexstr(packetB([chunkB(63, 0, [])], { vtag: 1 })));
  assert.equal(reserved.chunks[0].name, 'reserved extension 63');
}
{
  const flagsData = run(hexstr(packetB([chunkB(0, 0x43, [].concat(put32([], 1), put16([], 0), put16([], 0), put32([], 51), [0x41]))], { vtag: 1 })));
  assert.equal(flagsData.chunks[0].flagsText, 'B, E');
  assert.ok(flagsData.warnings.includes('Chunk 1 (DATA) sets reserved flag bits 0x40.'));
  const abortFlags = run(hexstr(packetB([chunkB(6, 0x03, [])], { vtag: 1 })));
  assert.equal(abortFlags.chunks[0].flagsText, 'T');
  assert.ok(abortFlags.warnings.includes('Chunk 1 (ABORT) sets reserved flag bits 0x02.'));
  const idataReserved = run(hexstr(packetB([chunkB(64, 0x03, [].concat(put32([], 1), put16([], 0), put16([], 5), put32([], 1), put32([], 51), [0x41]))], { vtag: 1 })));
  assert.ok(idataReserved.warnings.includes('Chunk 1 (I-DATA) has 5 in its reserved 16-bit field; it is 0 on transmit.'));
}
{
  const idataFirst = run(hexstr(packetB([chunkB(64, 0x02, [].concat(put32([], 1), put16([], 0), put16([], 0), put32([], 9), put32([], 51), [0x41]))], { vtag: 1 })));
  assert.equal(idataFirst.chunks[0].fields.ppidName, 'WebRTC String');
  assert.equal(idataFirst.chunks[0].fields.fsn, null);
  assert.ok(idataFirst.notes.includes('Chunk 1 (I-DATA) sets B, so the four-byte word holds the PPID and the fragment sequence number is 0.'));
  const idataU = run(hexstr(packetB([chunkB(64, 0x07, [].concat(put32([], 1), put16([], 0), put16([], 0), put32([], 9), put32([], 51), [0x41]))], { vtag: 1 })));
  assert.equal(idataU.chunks[0].flagsText, 'U, B, E');
  assert.ok(idataU.notes.includes('Chunk 1 (I-DATA) sets U (unordered), so the message identifier 9 is used for reassembly only.'));
}
{
  // SACK with bytes past its gap and duplicate lists is a note, not a refusal.
  const extra = chunkB(3, 0, [].concat(put32([], 1), put32([], 2048), put16([], 0), put16([], 0), put32([], 99)));
  const decoded = run(hexstr(packetB([extra], { vtag: 1 })));
  assert.equal(decoded.chunks[0].fields.gapCount, 0);
  assert.ok(decoded.notes.includes('Chunk 1 (SACK) carries 4 bytes past its gap ack blocks and duplicate TSNs.'));
  const missing = run(hexstr(packetB([chunkB(2, 0, INIT_HEAD(1, 2000, 1, 1, 0))], { vtag: 1 })));
  assert.equal(missing.chunks[0].fields.paramCount, 0);
}
{
  // RE-CONFIG with three parameters is warned; response result names are shown.
  const response = tlv(16, [].concat(put32([], 4), put32([], 3)));
  const response20 = tlv(16, [].concat(put32([], 5), put32([], 1), put32([], 0x12345678), put32([], 0x90ABCDEF)));
  const decoded = run(hexstr(packetB([chunkB(130, 0, [].concat(tlv(15, put32([], 1)), response, response20))], { vtag: 1 })));
  assert.equal(decoded.chunks[0].tlvs[1].valueText, 'Response sequence 4, result 3 - Error - Wrong SSN');
  assert.equal(decoded.chunks[0].tlvs[2].valueText, "Response sequence 5, result 1 - Success - Performed, sender's next TSN 0x12345678, receiver's next TSN 0x90abcdef");
  assert.ok(decoded.warnings.includes('Chunk 1 (RE-CONFIG) carries 3 parameters; a RE-CONFIG chunk holds one or two.'));
  const reservedAdd = run(hexstr(packetB([chunkB(130, 0, tlv(17, [].concat(put32([], 2), put16([], 3), put16([], 1))))], { vtag: 1 })));
  assert.ok(reservedAdd.warnings.includes('The Add Outgoing Streams Request Parameter at offset 16 has 1 in its reserved 2-byte field; it is 0 on transmit.'));
}

// ---- Independent builder and reader over a random sweep.
const PARAM_NAMES = {1: 'Heartbeat Info', 5: 'IPv4 Address', 6: 'IPv6 Address', 7: 'State Cookie', 9: 'Cookie Preservative', 11: 'Host Name Address', 12: 'Supported Address Types',
  32768: 'ECN Capable', 32770: 'Random', 32771: 'Chunk List', 32772: 'Requested HMAC Algorithm', 32776: 'Supported Extensions',
  49153: 'Add IP Address', 49154: 'Delete IP Address', 49155: 'Error Cause Indication', 49156: 'Set Primary Address', 49157: 'Success Indication'};
const CAUSE_NAMES = {1: 'Invalid Stream Identifier', 2: 'Missing Mandatory Parameter', 3: 'Stale Cookie', 4: 'Out of Resource', 5: 'Unresolvable Address', 6: 'Unrecognized Chunk Type', 7: 'Invalid Mandatory Parameter', 8: 'Unrecognized Parameters',
  9: 'No User Data', 10: 'Cookie Received While Shutting Down', 11: 'Restart of an Association with New Addresses', 12: 'User-Initiated Abort', 13: 'Protocol Violation', 160: 'Request to Delete Last Remaining IP Address', 162: 'Request to Delete Source IP Address', 261: 'Unsupported HMAC Identifier'};
const RECONFIG_NAMES = {13: 'Outgoing SSN Reset Request Parameter', 14: 'Incoming SSN Reset Request Parameter', 15: 'SSN/TSN Reset Request Parameter', 16: 'Re-configuration Response Parameter', 17: 'Add Outgoing Streams Request Parameter', 18: 'Add Incoming Streams Request Parameter'};
const CHUNK_NAMES = {0: 'DATA', 1: 'INIT', 2: 'INIT ACK', 3: 'SACK', 4: 'HEARTBEAT', 5: 'HEARTBEAT ACK', 6: 'ABORT', 7: 'SHUTDOWN', 8: 'SHUTDOWN ACK', 9: 'ERROR', 10: 'COOKIE ECHO', 11: 'COOKIE ACK', 14: 'SHUTDOWN COMPLETE', 15: 'AUTH', 64: 'I-DATA', 128: 'ASCONF-ACK', 130: 'RE-CONFIG', 132: 'PAD', 192: 'FORWARD TSN', 193: 'ASCONF'};
const PPID_NAMES = {0: 'Reserved by SCTP', 1: 'IUA', 3: 'M3UA', 4: 'SUA', 9: 'TALI', 33: 'Ping Pong Protocol', 45: 'SSH over SCTP', 46: 'Diameter in a SCTP DATA chunk', 50: 'WebRTC DCEP', 51: 'WebRTC String', 53: 'WebRTC Binary', 60: 'NGAP', 63: 'HTTP/SCTP', 70: 'E2-CP'};
const ipv6Read = (bytes, at) => {
  const groups = [];
  for (let i = 0; i < 8; i += 1) groups.push(u16(bytes, at + (i * 2)).toString(16));
  let bestStart = 8, bestLen = 0, i = 0;
  while (i < 8) {
    if (groups[i] !== '0') { i += 1; continue; }
    let j = i;
    while (j < 8 && groups[j] === '0') j += 1;
    if (j - i > bestLen) { bestLen = j - i; bestStart = i; }
    i = j;
  }
  if (bestLen < 2) return groups.join(':');
  return groups.slice(0, bestStart).join(':') + '::' + groups.slice(bestStart + bestLen).join(':');
};
const textOf = (bytes, from, to) => {
  let end = from;
  while (end < to && bytes[end] !== 0) end += 1;
  let out = '';
  for (let i = from; i < Math.min(end, from + 255); i += 1) out += (bytes[i] >= 32 && bytes[i] <= 126) ? String.fromCharCode(bytes[i]) : '.';
  return out || '(empty)';
};
let seed = 0x53435450;
const rand = () => { seed = ((seed * 1664525) + 1013904223) >>> 0; return seed; };
const rint = (n) => rand() % n;
const rbytes = (n) => Array.from({ length: n }, () => rint(256));
const pick = (list) => list[rint(list.length)];

const paramText = (bytes, type, at, length, vStart, vEnd) => {
  const vlen = length - 4;
  if (type === 5) return [bytes[vStart], bytes[vStart + 1], bytes[vStart + 2], bytes[vStart + 3]].join('.');
  if (type === 6) return ipv6Read(bytes, vStart);
  if (type === 7) return vlen + (vlen === 1 ? ' byte' : ' bytes');
  if (type === 9) return u32(bytes, vStart) + ' ms';
  if (type === 12) {
    const list = [];
    for (let p = vStart; p < vEnd; p += 2) { const t = u16(bytes, p); list.push((PARAM_NAMES[t] || ('type ' + t)) + ' (' + t + ')'); }
    return list.length ? list.join(', ') : '(no address types)';
  }
  if (type === 32768) return 'present';
  if (type === 32770) return vlen + (vlen === 1 ? ' byte' : ' bytes');
  if (type === 32771 || type === 32776) {
    const list = [];
    for (let p = vStart; p < vEnd; p += 1) {
      const t = bytes[p];
      list.push(CHUNK_NAMES[t] ? CHUNK_NAMES[t] + ' (' + t + ')' : 'type ' + t);
    }
    return list.length ? list.join(', ') : '(no chunk types)';
  }
  if (type === 32772) {
    const list = [];
    for (let p = vStart; p < vEnd; p += 2) {
      const id = u16(bytes, p);
      list.push(id + ' - ' + ({ 1: 'SHA-1', 3: 'SHA-256' }[id] || 'unassigned'));
    }
    return list.join(', ');
  }
  if (type === 49153 || type === 49154 || type === 49156) {
    const cid = u32(bytes, vStart);
    const nt = u16(bytes, vStart + 4);
    const addr = nt === 5 ? [bytes[vStart + 8], bytes[vStart + 9], bytes[vStart + 10], bytes[vStart + 11]].join('.') : ipv6Read(bytes, vStart + 8);
    return 'Correlation 0x' + cid.toString(16).padStart(8, '0') + ', ' + (nt === 5 ? 'IPv4 ' : 'IPv6 ') + addr;
  }
  if (type === 49155) return 'Correlation 0x' + u32(bytes, vStart).toString(16).padStart(8, '0') + ', ' + (vlen - 4) + ((vlen - 4) === 1 ? ' byte' : ' bytes') + ' of error causes';
  if (type === 49157) return 'Correlation 0x' + u32(bytes, vStart).toString(16).padStart(8, '0');
  return vlen ? vlen + (vlen === 1 ? ' byte' : ' bytes') + ': ' + preview(bytes, vStart, vEnd, 16) : '(no value bytes)';
};
const causeText = (bytes, type, at, length, vStart, vEnd) => {
  const vlen = length - 4;
  if (type === 1) return 'Stream ' + u16(bytes, vStart);
  if (type === 2) {
    const count = u32(bytes, vStart);
    const list = [];
    for (let p = vStart + 4; p + 1 < vEnd; p += 2) { const t = u16(bytes, p); list.push((PARAM_NAMES[t] || ('type ' + t)) + ' (' + t + ')'); }
    return count + (count === 1 ? ' missing parameter' : ' missing parameters') + (list.length ? ': ' + list.join(', ') : '');
  }
  if (type === 3) return u32(bytes, vStart) + ' us stale';
  if (type === 9) return 'TSN ' + u32(bytes, vStart);
  if (type === 12 || type === 13) {
    let out = '';
    for (let i = vStart; i < vEnd; i += 1) out += (bytes[i] >= 32 && bytes[i] <= 126) ? String.fromCharCode(bytes[i]) : '.';
    return out || (type === 12 ? '(no reason text)' : '(no additional information)');
  }
  if (type === 4 || type === 7 || type === 10 || type === 160 || type === 162 || type === 261) return vlen ? vlen + ' bytes: ' + preview(bytes, vStart, vEnd, 16) : '(no value bytes)';
  return vlen ? vlen + (vlen === 1 ? ' byte' : ' bytes') + ': ' + preview(bytes, vStart, vEnd, 16) : '(no value bytes)';
};
const reconfigText = (bytes, type, at, length, vStart, vEnd) => {
  if (type === 13) {
    const streams = [];
    for (let p = vStart + 12; p < vEnd; p += 2) streams.push(u16(bytes, p));
    return 'Request sequence ' + u32(bytes, vStart) + ', response sequence ' + u32(bytes, vStart + 4) +
      ', last assigned TSN 0x' + u32(bytes, vStart + 8).toString(16).padStart(8, '0') +
      (streams.length ? ', streams ' + streams.join(', ') : ', all streams');
  }
  if (type === 14) {
    const streams = [];
    for (let p = vStart + 4; p < vEnd; p += 2) streams.push(u16(bytes, p));
    return 'Request sequence ' + u32(bytes, vStart) + (streams.length ? ', streams ' + streams.join(', ') : ', all streams');
  }
  if (type === 15) return 'Request sequence ' + u32(bytes, vStart);
  if (type === 16) {
    const result = u32(bytes, vStart + 4);
    const names = ['Success - Nothing to do', 'Success - Performed', 'Denied', 'Error - Wrong SSN', 'Error - Request already in progress', 'Error - Bad Sequence Number', 'In progress'];
    let text = 'Response sequence ' + u32(bytes, vStart) + ', result ' + result + ' - ' + (names[result] || 'unknown result');
    if (length === 20) text += ", sender's next TSN 0x" + u32(bytes, vStart + 8).toString(16).padStart(8, '0') + ", receiver's next TSN 0x" + u32(bytes, vStart + 12).toString(16).padStart(8, '0');
    return text;
  }
  return 'Request sequence ' + u32(bytes, vStart) + ', ' + u16(bytes, vStart + 4) + ' new streams';
};
const readTlvs = (bytes, from, to, names, kind, decoder) => {
  const list = [];
  let at = from;
  while (at < to) {
    const type = u16(bytes, at);
    const length = u16(bytes, at + 2);
    const vStart = at + 4, vEnd = at + length;
    list.push({
      offset: at, type: type, typeHex: '0x' + type.toString(16).padStart(4, '0'),
      name: names[type] || (kind + ' 0x' + type.toString(16).padStart(4, '0')),
      length: length, valueLength: length - 4,
      valueText: decoder(bytes, type, at, length, vStart, vEnd),
      preview: preview(bytes, vStart, vEnd, 16)
    });
    at += Math.ceil(length / 4) * 4;
  }
  return list;
};
const readChunk = (bytes, offset, index) => {
  const type = bytes[offset], flags = bytes[offset + 1], length = u16(bytes, offset + 2);
  const vStart = offset + 4, vEnd = offset + length, vlen = length - 4;
  const name = CHUNK_NAMES[type] || ('type ' + type);
  const chunk = { index: index, offset: offset, type: type, name: name, flags: flags, length: length, padLength: (4 - (length % 4)) % 4, padHex: '', rows: [], tlvs: [], fields: {} };
  const f = chunk.fields;
  const padLen = chunk.padLength;
  chunk.padHex = padLen ? hexBytes(bytes, offset + length, offset + length + padLen) : '';
  if (type === 0) {
    f.tsn = u32(bytes, vStart); f.streamId = u16(bytes, vStart + 4); f.streamSeq = u16(bytes, vStart + 6); f.ppid = u32(bytes, vStart + 8);
    f.ppidName = PPID_NAMES[f.ppid] || 'unassigned'; f.userDataLength = vlen - 12;
    const bits = [];
    if (flags & 8) bits.push('I'); if (flags & 4) bits.push('U'); if (flags & 2) bits.push('B'); if (flags & 1) bits.push('E');
    chunk.flagsText = bits.length ? bits.join(', ') : 'none';
    f.fragment = (flags & 2) ? ((flags & 1) ? 'Unfragmented message' : 'First fragment') : ((flags & 1) ? 'Last fragment' : 'Middle fragment');
  } else if (type === 64) {
    f.tsn = u32(bytes, vStart); f.streamId = u16(bytes, vStart + 4); f.reserved = u16(bytes, vStart + 6); f.mid = u32(bytes, vStart + 8);
    const word = u32(bytes, vStart + 12); f.userDataLength = vlen - 16;
    if (flags & 2) { f.ppid = word; f.ppidName = PPID_NAMES[word] || 'unassigned'; f.fsn = null; } else { f.ppid = null; f.ppidName = null; f.fsn = word; }
    const bits = [];
    if (flags & 8) bits.push('I'); if (flags & 4) bits.push('U'); if (flags & 2) bits.push('B'); if (flags & 1) bits.push('E');
    chunk.flagsText = bits.length ? bits.join(', ') : 'none';
    f.fragment = (flags & 2) ? ((flags & 1) ? 'Unfragmented message' : 'First fragment') : ((flags & 1) ? 'Last fragment' : 'Middle fragment');
  } else if (type === 1 || type === 2) {
    f.initiateTag = u32(bytes, vStart); f.aRwnd = u32(bytes, vStart + 4); f.outboundStreams = u16(bytes, vStart + 8); f.inboundStreams = u16(bytes, vStart + 10); f.initialTsn = u32(bytes, vStart + 12);
    chunk.flagsText = flags ? '0x' + flags.toString(16).padStart(2, '0') : 'none';
    chunk.tlvs = readTlvs(bytes, vStart + 16, vEnd, PARAM_NAMES, 'type', paramText);
    f.paramCount = chunk.tlvs.length;
  } else if (type === 3) {
    f.cumulativeTsn = u32(bytes, vStart); f.aRwnd = u32(bytes, vStart + 4); f.gapCount = u16(bytes, vStart + 8); f.dupCount = u16(bytes, vStart + 10);
    chunk.flagsText = flags ? '0x' + flags.toString(16).padStart(2, '0') : 'none';
    f.gaps = []; f.duplicates = [];
    let cursor = vStart + 12;
    for (let g = 0; g < f.gapCount; g += 1) {
      const gs = u16(bytes, cursor), ge = u16(bytes, cursor + 2); cursor += 4;
      f.gaps.push({ start: gs, end: ge, firstTsn: (f.cumulativeTsn + gs) >>> 0, lastTsn: (f.cumulativeTsn + ge) >>> 0 });
    }
    for (let d = 0; d < f.dupCount; d += 1) { f.duplicates.push(u32(bytes, cursor)); cursor += 4; }
  } else if (type === 4 || type === 5) {
    chunk.flagsText = flags ? '0x' + flags.toString(16).padStart(2, '0') : 'none';
    chunk.tlvs = readTlvs(bytes, vStart, vEnd, PARAM_NAMES, 'type', paramText);
    f.paramCount = chunk.tlvs.length;
  } else if (type === 6) {
    chunk.flagsText = (flags & 1) ? 'T' : 'none';
    f.tagReflected = (flags & 1) === 1;
    chunk.tlvs = vlen ? readTlvs(bytes, vStart, vEnd, CAUSE_NAMES, 'cause', causeText) : [];
    f.causeCount = chunk.tlvs.length;
  } else if (type === 7) {
    f.cumulativeTsn = u32(bytes, vStart); chunk.flagsText = 'none';
  } else if (type === 8 || type === 11) {
    chunk.flagsText = 'none';
  } else if (type === 14) {
    chunk.flagsText = (flags & 1) ? 'T' : 'none';
    f.tagReflected = (flags & 1) === 1;
  } else if (type === 9) {
    chunk.flagsText = 'none';
    chunk.tlvs = vlen ? readTlvs(bytes, vStart, vEnd, CAUSE_NAMES, 'cause', causeText) : [];
    f.causeCount = chunk.tlvs.length;
  } else if (type === 10) {
    chunk.flagsText = 'none'; f.cookieLength = vlen; f.cookiePreview = preview(bytes, vStart, vEnd, 16);
  } else if (type === 15) {
    chunk.flagsText = 'none';
    f.sharedKeyId = u16(bytes, vStart); f.hmacId = u16(bytes, vStart + 2);
    f.hmacName = { 1: 'SHA-1', 3: 'SHA-256' }[f.hmacId] || 'unassigned'; f.hmacLength = length - 8;
  } else if (type === 130) {
    chunk.flagsText = 'none';
    chunk.tlvs = readTlvs(bytes, vStart, vEnd, RECONFIG_NAMES, 'type', reconfigText);
    f.paramCount = chunk.tlvs.length;
  } else if (type === 132) {
    chunk.flagsText = 'none'; f.paddingLength = vlen; f.paddingPreview = preview(bytes, vStart, vEnd, 16);
  } else if (type === 192) {
    chunk.flagsText = 'none'; f.newCumulativeTsn = u32(bytes, vStart); f.skipped = [];
    for (let p = vStart + 4; p < vEnd; p += 4) f.skipped.push({ stream: u16(bytes, p), sequence: u16(bytes, p + 2) });
  } else if (type === 193) {
    chunk.flagsText = 'none'; f.sequenceNumber = u32(bytes, vStart);
    chunk.tlvs = readTlvs(bytes, vStart + 4, vEnd, PARAM_NAMES, 'type', paramText);
    f.paramCount = chunk.tlvs.length;
  } else if (type === 128) {
    chunk.flagsText = 'none'; f.sequenceNumber = u32(bytes, vStart);
    chunk.tlvs = readTlvs(bytes, vStart + 4, vEnd, PARAM_NAMES, 'type', paramText);
    f.paramCount = chunk.tlvs.length;
  } else {
    chunk.flagsText = flags ? '0x' + flags.toString(16).padStart(2, '0') : 'none';
    f.preview = preview(bytes, vStart, vEnd, 24);
  }
  if (type !== 6 && type !== 9 && type !== 14) {
    // flagsText for chunks with no defined flags is already set above
  }
  return chunk;
};
const readMessage = (bytes) => {
  const chunks = [];
  let offset = 12;
  while (offset < bytes.length) {
    const length = u16(bytes, offset + 2);
    const chunk = readChunk(bytes, offset, chunks.length + 1);
    chunk.padLength = (4 - (length % 4)) % 4;
    chunks.push(chunk);
    offset += length + chunk.padLength;
  }
  const names = chunks.map((c) => c.name);
  const src = u16(bytes, 0), dst = u16(bytes, 2), vtag = u32(bytes, 4);
  return {
    headline: names.length === 1 ? names[0] + ' chunk' : names.join(' + '),
    subline: 'Ports ' + src + ' -> ' + dst + ', verification tag 0x' + vtag.toString(16).padStart(8, '0') + ', ' + names.length + (names.length === 1 ? ' chunk, ' : ' chunks, ') + bytes.length + ' bytes',
    chunkNames: names, chunks: chunks
  };
};

// Random packet generator for the sweep: single-chunk packets whose fields and TLVs the
// independent reader above models, with every checksum valid and every frame well formed.
const randomParam = (noCookie) => {
  let kind = pick(['ipv4', 'ipv6', 'cookie', 'preservative', 'types', 'ecn', 'random', 'chunks', 'hmac', 'ext']);
  while (noCookie && kind === 'cookie') kind = pick(['ipv4', 'ipv6', 'preservative', 'types', 'ecn', 'random', 'chunks', 'hmac', 'ext']);
  if (kind === 'ipv4') return tlv(5, rbytes(4));
  if (kind === 'ipv6') {
    const groups = [];
    for (let i = 0; i < 8; i += 1) { const out = []; put16(out, rint(4) ? rint(65536) : 0); groups.push(...out); }
    return tlv(6, groups);
  }
  if (kind === 'cookie') return tlv(7, rbytes(4 + rint(9)));
  if (kind === 'preservative') { const out = []; put32(out, rint(200000)); return tlv(9, out); }
  if (kind === 'types') {
    const out = [];
    const count = 1 + rint(3);
    for (let i = 0; i < count; i += 1) put16(out, pick([5, 6, 9]));
    return tlv(12, out);
  }
  if (kind === 'ecn') return tlv(32768, []);
  if (kind === 'random') return tlv(32770, rbytes(rint(13)));
  if (kind === 'chunks') return tlv(32771, Array.from({ length: rint(4) }, () => pick([0, 1, 3, 15, 64])));
  if (kind === 'hmac') { const out = []; const count = 1 + rint(2); for (let i = 0; i < count; i += 1) put16(out, pick([1, 3])); return tlv(32772, out); }
  return tlv(32776, Array.from({ length: 1 + rint(3) }, () => pick([193, 128, 15, 64])));
};
const randomCause = () => {
  const kind = pick(['stream', 'missing', 'stale', 'empty', 'tsn', 'reason', 'violation', 'wrapped', 'lastaddr']);
  if (kind === 'stream') { const out = []; put16(out, rint(65536)); put16(out, 0); return tlv(1, out); }
  if (kind === 'missing') {
    const out = []; const types = [pick([5, 6, 9])];
    if (rint(2)) types.push(pick([5, 6, 9]));
    put32(out, types.length);
    for (const t of types) put16(out, t);
    return tlv(2, out);
  }
  if (kind === 'stale') { const out = []; put32(out, rint(1000000)); return tlv(3, out); }
  if (kind === 'empty') return tlv(pick([4, 7, 10]), []);
  if (kind === 'tsn') { const out = []; put32(out, rint(4294967296)); return tlv(9, out); }
  if (kind === 'reason') return tlv(12, Array.from({ length: 3 + rint(8) }, () => 32 + rint(95)));
  if (kind === 'violation') return tlv(13, Array.from({ length: 3 + rint(8) }, () => 32 + rint(95)));
  if (kind === 'wrapped') { const out = []; put32(out, rint(4294967296)); return tlv(pick([6, 8, 11]), out); }
  return tlv(pick([160, 162, 261]), []);
};
const randomChunk = () => {
  const type = pick([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 14, 15, 64, 130, 132, 192, 193, 128, 200]);
  if (type === 0) {
    const flags = (rint(2) ? 8 : 0) | pick([0, 1, 2, 3]);
    return chunkB(0, flags, [].concat(put32([], rint(4294967296)), put16([], rint(65536)), put16([], rint(65536)), put32([], pick([0, 1, 3, 51, 53, 63, 45, 255])), rbytes(1 + rint(12))));
  }
  if (type === 64) {
    const flags = (rint(2) ? 8 : 0) | pick([0, 1, 3]);
    const word = (flags & 2) ? pick([0, 1, 3, 51, 53, 60, 45, 255]) : rint(1000);
    return chunkB(64, flags, [].concat(put32([], rint(4294967296)), put16([], rint(65536)), put16([], 0), put32([], rint(100000)), put32([], word), rbytes(1 + rint(12))));
  }
  if (type === 1 || type === 2) {
    const base = INIT_HEAD(1 + rint(0x7FFFFFFF), 1500 + rint(100000), 1 + rint(32), 1 + rint(32), rint(4294967296));
    const params = [];
    if (type === 2) params.push(tlv(7, rbytes(4 + rint(9))));
    const count = rint(3);
    for (let i = 0; i < count; i += 1) params.push(randomParam(true));
    return chunkB(type, 0, base.concat(...params));
  }
  if (type === 3) {
    const out = [];
    const cum = rint(4294967296);
    put32(out, cum); put32(out, 1500 + rint(100000));
    const gapCount = rint(4), dupCount = rint(3);
    put16(out, gapCount); put16(out, dupCount);
    for (let g = 0; g < gapCount; g += 1) { const start = rint(50); const end = start + rint(20); put16(out, start); put16(out, end); }
    for (let d = 0; d < dupCount; d += 1) put32(out, rint(4294967296));
    return chunkB(3, 0, out);
  }
  if (type === 4 || type === 5) {
    return chunkB(type, 0, tlv(1, rbytes(4 + rint(9))));
  }
  if (type === 7) return chunkB(7, 0, put32([], rint(4294967296)));
  if (type === 8 || type === 11) return chunkB(type, 0, []);
  if (type === 14) return chunkB(14, rint(2), []);
  if (type === 9 || type === 6) {
    const causes = [];
    const count = type === 9 ? 1 + rint(2) : rint(3);
    for (let i = 0; i < count; i += 1) causes.push(randomCause());
    return chunkB(type, type === 6 ? rint(2) : 0, causes.flat());
  }
  if (type === 10) return chunkB(10, 0, rbytes(1 + rint(12)));
  if (type === 15) return chunkB(15, 0, [].concat(put16([], rint(65536)), put16([], pick([1, 3])), rbytes(pick([8, 16, 20, 32]))));
  if (type === 130) {
    const params = [];
    const count = 1 + rint(2);
    for (let i = 0; i < count; i += 1) {
      const kind = pick([13, 14, 15, 16, 17, 18]);
      if (kind === 13) { const out = []; put32(out, rint(1000)); put32(out, rint(1000)); put32(out, rint(4294967296)); for (let s = 0; s < rint(4); s += 1) put16(out, rint(64)); params.push(tlv(13, out)); }
      else if (kind === 14) { const out = []; put32(out, rint(1000)); for (let s = 0; s < rint(4); s += 1) put16(out, rint(64)); params.push(tlv(14, out)); }
      else if (kind === 15) params.push(tlv(15, put32([], rint(1000))));
      else if (kind === 16) { const out = []; put32(out, rint(1000)); put32(out, rint(7)); if (rint(2)) { put32(out, rint(4294967296)); put32(out, rint(4294967296)); } params.push(tlv(16, out)); }
      else if (kind === 17 || kind === 18) { const out = []; put32(out, rint(1000)); put16(out, rint(100)); put16(out, 0); params.push(tlv(kind, out)); }
    }
    return chunkB(130, 0, params.flat());
  }
  if (type === 132) return chunkB(132, 0, rbytes(rint(9)));
  if (type === 192) {
    const out = [];
    put32(out, rint(4294967296));
    for (let i = 0; i < rint(4); i += 1) { put16(out, rint(64)); put16(out, rint(1000)); }
    return chunkB(192, 0, out);
  }
  if (type === 193) {
    const addr = rint(2) ? tlv(5, rbytes(4)) : tlv(6, rbytes(16));
    const params = [];
    for (let i = 0; i < rint(3); i += 1) {
      const kind = pick([49153, 49154, 49156]);
      const nested = rint(2) ? tlv(5, rbytes(4)) : tlv(6, rbytes(16));
      params.push(tlv(kind, [].concat(put32([], rint(4294967296)), nested)));
    }
    return chunkB(193, 0, [].concat(put32([], rint(4294967296)), addr, params.flat()));
  }
  if (type === 128) {
    const params = [];
    for (let i = 0; i < rint(3); i += 1) {
      if (rint(2)) params.push(tlv(49157, put32([], rint(4294967296))));
      else params.push(tlv(49155, [].concat(put32([], rint(4294967296)), randomCause())));
    }
    return chunkB(128, 0, [].concat(put32([], rint(4294967296)), params.flat()));
  }
  return chunkB(200, rint(256), rbytes(rint(9)));
};

let swept = 0;
for (let round = 0; round < 220; round += 1) {
  const chunk = randomChunk();
  const type = chunk[0];
  const bytes = packetB([chunk], { src: 1 + rint(65535), dst: 1 + rint(65535), vtag: type === 1 ? 0 : rint(4294967296) });
  const actual = plain(C.decode(hexstr(bytes)));
  const expected = readMessage(bytes);
  assert.equal(actual.headline, expected.headline, 'round ' + round + ' headline');
  assert.equal(actual.subline, expected.subline, 'round ' + round + ' subline');
  assert.equal(actual.chunkCount, expected.chunks.length, 'round ' + round + ' chunkCount');
  assert.deepEqual(actual.chunkNames.join('|'), expected.chunkNames.join('|'), 'round ' + round + ' names');
  assert.equal(actual.checksumOk, true, 'round ' + round + ' checksum');
  assert.deepEqual(actual.warnings, [], 'round ' + round + ' warnings');
  const expNotes = type === 15 ? ['Chunk 1 (AUTH): the HMAC bytes are shown, not verified; checking them needs the association shared key.']
    : (type === 193 || type === 128) ? ['ASCONF and ASCONF-ACK chunks are meant to be sent with an AUTH chunk (RFC 5061); none appears in this packet.']
      : type === 200 ? ['Chunk 1 (type 200) is not decoded field by field; its value bytes are shown as hex.'] : [];
  assert.deepEqual(actual.notes.join('|'), expNotes.join('|'), 'round ' + round + ' notes');
  const ac = actual.chunks[0], ec = expected.chunks[0];
  assert.equal(ac.name, ec.name, 'round ' + round + ' name');
  assert.equal(ac.offset, ec.offset, 'round ' + round + ' offset');
  assert.equal(ac.length, ec.length, 'round ' + round + ' length');
  assert.equal(ac.flagsText, ec.flagsText, 'round ' + round + ' flagsText');
  assert.equal(ac.padLength, ec.padLength, 'round ' + round + ' padLength');
  assert.equal(ac.padHex, ec.padHex, 'round ' + round + ' padHex');
  assert.deepEqual(ac.fields, ec.fields, 'round ' + round + ' fields (' + ec.name + ')');
  assert.deepEqual(ac.tlvs, ec.tlvs, 'round ' + round + ' tlvs (' + ec.name + ')');
  swept += 1;
}

// ---- Catalog replay.
const kinds = (kind) => record.testCases.filter((one) => one.kind === kind).length;
assert.equal(record.testCases.length, 46, 'catalog case count');
assert.equal(kinds('golden'), 14, 'fourteen golden cases');
assert.equal(kinds('boundary'), 14, 'fourteen boundary cases');
assert.equal(kinds('validation'), 18, 'eighteen validation cases');

const getPath = (obj, key) => key.split('.').reduce((o, k) => (o == null ? undefined : o[/^\d+$/.test(k) ? Number(k) : k]), obj);
const aliases = {
  chunkNamesText: (r) => r.chunkNames.join('|'),
  warningsText: (r) => r.warnings.join('|'),
  notesText: (r) => r.notes.join('|'),
  firstParamNames: (r) => r.chunks[0].tlvs.map((t) => t.name).join('|'),
  firstParamTexts: (r) => r.chunks[0].tlvs.map((t) => t.valueText).join('|'),
  firstParamTypes: (r) => r.chunks[0].tlvs.map((t) => t.typeHex).join('|'),
  firstParamLengths: (r) => r.chunks[0].tlvs.map((t) => String(t.length)).join('|'),
  gapTexts: (r) => r.chunks[0].fields.gaps.map((g) => (g.firstTsn === g.lastTsn ? 'TSN ' + g.firstTsn + ' (offset ' + g.start + ')' : 'TSNs ' + g.firstTsn + '-' + g.lastTsn + ' (offsets ' + g.start + '-' + g.end + ')')).join('|'),
  skippedTexts: (r) => r.chunks[0].fields.skipped.map((s) => 'stream ' + s.stream + ', sequence ' + s.sequence).join('|'),
  rowLabels0: (r) => r.chunks[0].rows.map((x) => x.label).join('|'),
  rowValues0: (r) => r.chunks[0].rows.map((x) => x.value).join('|')
};
let checked = 0;
for (const testCase of record.testCases) {
  const text = testCase.input.hex;
  if (testCase.kind === 'validation') {
    assert.equal(failure(text), testCase.expectedError, testCase.name);
    checked += 1;
    continue;
  }
  const actual = run(text);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    const direct = getPath(actual, key);
    const got = direct !== undefined ? direct : (aliases[key] ? aliases[key](actual) : undefined);
    assert.equal(got, expected, testCase.name + ' ' + key);
    checked += 1;
  }
}

// ---- Unique slug, name, aliases and tags; catalog counts.
const owners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!owners.has(folded)) owners.set(folded, new Set());
    owners.get(folded).add(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases)) {
  assert.deepEqual(Array.from(owners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
assert.equal(catalog.tools.length, 3167, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2905, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Networking').length, 85, 'Networking count');

// ---- Page contract.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 4, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label for="hex">/.test(html), 'the byte field has a label');
assert.ok(/<textarea id="hex"[^>]*rows="4"/.test(html), 'the packet is pasted into a four-row textarea');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/ctrlKey \|\| event\.metaKey/.test(html) && /event\.key === "Enter"/.test(html), 'Ctrl+Enter decodes pasted hex');
assert.ok(!/localStorage|sessionStorage|XMLHttpRequest|fetch\(|sendBeacon/.test(html), 'no storage or network calls');
assert.ok(!/https?:\/\//.test(html), 'no off-site URLs in the page');
assert.ok(!/\son[a-z]+="/.test(html), 'no inline event handlers');
assert.ok(html.includes('DD 8B F3 B2 01 00 00 28'), 'the default example is the verified INIT');
assert.ok(/color:var\(--bg/.test(html), 'the button label uses the contrast-safe token');

console.log('SCTP packet decoder: ' + record.testCases.length + ' catalog cases, ' + checked + ' replayed fields, '
  + swept + ' independent random packets and the page contract pass');
