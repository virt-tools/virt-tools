/* RTP / RTCP packet decoder: the RFC 3550 header layout, the RFC 3551 payload
   table, the RFC 5761 demux rule, the RTCP compound layout, the parser
   refusals, the catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'rtp-packet-decoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* rtp-packet-core:start */';
const endMarker = '/* rtp-packet-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = RtpPacketCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (text) => plain(C.decode(text));
const failure = (text) => {
  try { run(text); } catch (error) { return error.message; }
  return null;
};
const hexstr = (bytes) => bytes.map((b) => (b < 16 ? '0' : '') + b.toString(16)).join(' ');
const bytesOf = (hex) => hex.trim().split(/\s+/).map((token) => parseInt(token, 16));

// ---- The published tables the page carries.
assert.equal(Object.keys(C.PAYLOAD_TYPES).length, 24, 'the RFC 3551 static payload types');
assert.equal(Object.keys(C.RTCP_TYPES).length, 10, 'the assigned RTCP types');
assert.equal(Object.keys(C.SDES_ITEMS).length, 8, 'the eight SDES item types');
assert.equal(Object.keys(C.XR_BLOCKS).length, 6, 'the six extended report blocks');
assert.equal(C.DEFAULT_HEX.split(/\s+/).length, 16, 'the sample is a 16-byte RTP packet');
assert.equal(bytesOf(C.SAMPLE_HEX).length, 88, 'the RTCP sample is the 88-byte compound');

// ---- Payload type labels: static, video, dynamic, and the RFC 5761 block.
assert.equal(C.payloadLine(0), '0 - PCMU (G.711 mu-law), 8000 Hz');
assert.equal(C.payloadLine(8), '8 - PCMA (G.711 A-law), 8000 Hz');
assert.equal(C.payloadLine(33), '33 - MP2T (MPEG transport), 90000 Hz');
assert.equal(C.payloadLine(96), '96 - dynamic payload type, declared in SDP');
assert.equal(C.payloadLine(72), '72 - reserved by RFC 5761 for the RTCP demux');
assert.equal(C.payloadLine(35), '35 - unassigned in RFC 3551');

// ---- NTP timestamps count seconds from 1900, not from the Unix epoch.
assert.equal(C.ntpText(0xE82B4C00, 0x80000000), '2023-06-07T18:33:36.500Z');
assert.equal(C.ntpText(0, 0), '1900-01-01T00:00:00.000Z');
assert.equal(C.ntpText(0xE82B4C00, 0), '2023-06-07T18:33:36.000Z');

// ---- An RTP packet built from the section 5.1 layout.
const header = [0x80, 0x60, 0x1f, 0x2a, 0x00, 0x00, 0x0f, 0xa0, 0x1a, 0x2b, 0x3c, 0x4d];
const simple = run(hexstr(header.concat([0xde, 0xad, 0xbe, 0xef])));
assert.equal(simple.kind, 'RTP');
assert.equal(simple.payloadType, 96);
assert.equal(simple.sequenceNumber, 7978, '0x1f2a');
assert.equal(simple.timestamp, 4000, '0x00000fa0');
assert.equal(simple.ssrcHex, '0x1a2b3c4d');
assert.equal(simple.marker, false);
assert.equal(simple.headerBytes, 12);
assert.equal(simple.payloadBytes, 4);
assert.equal(simple.payloadPreviewHex, 'de ad be ef');

// A marker bit does not change the payload type; the type is the low seven bits.
const marked = run(hexstr([0x80, 0xEF].concat(header.slice(2))));
assert.equal(marked.marker, true);
assert.equal(marked.payloadType, 111);

// ---- CSRC count adds four bytes each and the header length follows.
const csrc = run(hexstr([0x82, 0x60].concat(header.slice(2), [0, 0, 0, 1, 0, 0, 0, 2])));
assert.equal(csrc.csrcCount, 2);
assert.equal(csrc.headerBytes, 20);
assert.equal(csrc.csrcText, '0x00000001, 0x00000002');

// ---- The extension header is a profile, a word count, then the words.
const extended = run(hexstr([0x90, 0x60].concat(header.slice(2),
  [0xbe, 0xde, 0x00, 0x02, 0x10, 0xaa, 0x00, 0x01, 0x20, 0xbb, 0x00, 0x02, 0x01, 0x02])));
assert.equal(extended.hasExtension, true);
assert.equal(extended.extensionProfileHex, '0xbede');
assert.equal(extended.extensionWords, 2);
assert.equal(extended.headerBytes, 24);
assert.equal(extended.payloadBytes, 2, 'the extension words are header, not payload');

// ---- Padding: the last byte counts itself, and payload shrinks by that count.
const padded = run(hexstr([0xA0, 0x60].concat(header.slice(2), [1, 2, 3, 4, 0, 0, 0, 4])));
assert.equal(padded.paddingBytes, 4);
assert.equal(padded.payloadBytes, 4, 'eight bytes carried, four of them padding');
assert.equal(padded.payloadPreviewHex, '01 02 03 04');

// ---- RFC 5761: payload types 64 to 95 are blocked for the RTCP demux.
const reserved = run(hexstr([0x80, 0x48].concat(header.slice(2), [0x00])));
assert.equal(reserved.kind, 'RTP', 'the marker bit is clear, so 0x48 is RTP payload type 72');
assert.equal(reserved.payloadType, 72);
assert.ok(reserved.warnings.join(' ').includes('64 to 95'), 'the block is reported');

// ---- An RTCP sender report: 28 bytes of sender info, then 24-byte blocks.
const sr = run('81 c8 00 0c 0b ad ca fe e8 2b 4c 00 80 00 00 00 00 01 2c 00 00 00 00 64 00 00 3e 80 '
  + '11 22 33 44 40 00 00 0c 00 00 23 28 00 00 01 e0 00 01 00 00 00 02 00 00');
assert.equal(sr.kind, 'RTCP');
assert.equal(sr.headline, 'RTCP SR');
assert.equal(sr.packetCount, 1, 'a report block is part of the report, not another packet');
assert.equal(sr.packets.length, 2, 'the report and its single block');
assert.ok(sr.packets[0].detail.includes('NTP 2023-06-07T18:33:36.500Z'), 'the NTP stamp is dated from 1900');
assert.equal(sr.packets[1].detail,
  'report block 1: SSRC 0x11223344, 25.00% lost, cumulative 12, highest seq 9000, jitter 480, last SR 65536, delay since last SR 131072');

// The length field counts 32-bit words minus one, so a 52-byte report reads 12.
assert.equal(sr.packets[0].lengthWords, 12);
assert.equal(sr.packets[0].lengthBytes, 52);

// ---- A negative cumulative loss is a signed 24-bit field.
const negative = run('81 c9 00 07 00 00 00 01 00 00 00 02 ff ff ff fa 00 00 10 00 00 00 00 20 00 00 00 00 00 00 00 00');
assert.ok(negative.packets[1].detail.includes('cumulative -6'), '0xfffffa is minus six');
assert.ok(negative.packets[1].detail.includes('99.61% lost'), '0xff is 255/256');

// ---- The compound layout runs packets back to back after the first report.
const compound = run(C.SAMPLE_HEX);
assert.equal(compound.kind, 'RTCP');
assert.equal(compound.headline, 'RTCP SR + SDES + BYE');
assert.equal(compound.packetCount, 3);
assert.equal(compound.packets[2].detail, 'SSRC 0x0badcafe (CNAME=devbot@virt.tools)', 'SDES items decode');
assert.equal(compound.packets[3].detail, '0x0badcafe', 'the goodbye lists its source');

// ---- Refusals.
assert.equal(failure(''),
  'Paste the hex bytes of an RTP or RTCP packet, such as 80 60 1f 2a 00 00 0f a0 1a 2b 3c 4d de ad be ef.');
assert.equal(failure('80 60'), 'A packet needs at least 4 bytes; 2 were pasted.');
assert.equal(failure('40 60 00 01 00 00 00 00 00 00 00 01 00 00 00 00'),
  'The version field reads 1; RTP and RTCP are version 2.');
assert.equal(failure('80 60 00 01 00 00 00 00'), 'An RTP header is at least 12 bytes; 8 were pasted.');
assert.equal(failure('a0 60 00 01 00 00 00 00 00 00 00 01 de ad be 09'),
  'The padding count is 9, larger than the 4-byte payload.');

// ---- The decoded numbers reproduce the packet: header plus payload is the length.
for (const text of [C.DEFAULT_HEX, C.SAMPLE_HEX]) {
  const result = run(text);
  const total = bytesOf(text).length;
  if (result.kind === 'RTP') {
    assert.equal(result.headerBytes + result.payloadBytes + result.paddingBytes, total, 'RTP byte accounting');
  } else {
    const summed = result.packets.filter((packet) => packet.entry !== false)
      .reduce((sum, packet) => sum + packet.lengthBytes, 0);
    assert.equal(summed, total, 'RTCP packet lengths fill the datagram');
  }
}

// ---- The catalog record and its cases agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'RTP / RTCP Packet Decoder');
assert.equal(record.category, 'Networking');
assert.equal(record.subcategory, 'Reference');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.ok(record.method.includes('RFC 3550'), 'method names the packet layout');
assert.ok(record.method.includes('RFC 3551'), 'method names the payload table');
assert.ok(record.method.includes('browser'), 'method documents local execution');
assert.ok(record.description.length > 80, 'description is descriptive');
assert.equal(record.sources.length, 7, 'seven sources are cited');
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url)), 'sources carry fetched URLs');
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(record.testCases.length, 36, 'catalog case count');
assert.equal(kinds('golden'), 12, 'twelve golden cases');
assert.equal(kinds('boundary'), 6, 'six boundary cases');
assert.equal(kinds('validation'), 18, 'eighteen validation cases');

let checked = 0;
for (const testCase of record.testCases) {
  const text = testCase.input.hex;
  if (testCase.kind === 'validation') {
    assert.equal(failure(text), testCase.expectedError, testCase.name);
    continue;
  }
  const actual = run(text);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (key === 'packets') {
      const have = actual.packets.map((packet) => ({
        type: packet.type, typeHex: packet.typeHex, name: packet.name, count: packet.count,
        lengthWords: packet.lengthWords, lengthBytes: packet.lengthBytes,
        entry: packet.entry, detail: packet.detail
      }));
      assert.deepEqual(have, expected, testCase.name + ' packets');
    } else {
      assert.deepEqual(actual[key], expected, testCase.name + ' ' + key);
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
for (const tag of ['networking', 'rtp', 'rtcp', 'packet-analysis', 'rfc-3550', 'webrtc']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
assert.equal(catalog.tools.length, 2901, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2639, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Networking').length, 73, 'Networking count');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 4, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label for="hex">/.test(html), 'the byte field has a label');
assert.ok(/<textarea id="hex"/.test(html), 'the packet is pasted into a textarea');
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
assert.ok(/<button[^>]*type="button"[^>]*id="sample"|<button[^>]*id="sample"[^>]*type="button"/.test(html)
  || /id="sample"[^>]*type="button"/.test(html), 'the sample button is a plain button');
assert.ok(!/class="back"/.test(html), 'the shell injects the breadcrumb, so no page back link');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('rtp packet decoder: RFC 3550 layout, ' + Object.keys(C.PAYLOAD_TYPES).length
  + ' static payload types, ' + record.testCases.length + ' catalog cases, ' + checked
  + ' replayed fields and the page contract pass');
