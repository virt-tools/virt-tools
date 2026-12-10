/* ARP packet decoder: the RFC 826 field layout as an independent oracle, the
   parser's own cases, the catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'arp-packet-decoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* arp-core:start */';
const endMarker = '/* arp-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const A = vm.runInThisContext('(function(){\n' + core + '\nreturn ArpPacketCore;\n})()',
  { filename: 'arp-core.js' });
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

// ---- Hex input forms: spaces, colons, 0x prefixes, Wireshark offsets and a
// hexdump-style ASCII gutter all describe the same bytes.
const requestBytes = [0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0xff];
const hexOf = (bytes) => bytes.map((value) => value.toString(16).padStart(2, '0'));
assert.deepEqual(Array.from(A.parseHex('aa bb cc')), [0xaa, 0xbb, 0xcc]);
assert.deepEqual(Array.from(A.parseHex('AA:BB:CC')), [0xaa, 0xbb, 0xcc]);
assert.deepEqual(Array.from(A.parseHex('0xaa, 0xbb;0xcc')), [0xaa, 0xbb, 0xcc]);
assert.deepEqual(Array.from(A.parseHex('0000  aa bb cc dd   ......')), [0xaa, 0xbb, 0xcc, 0xdd]);
assert.deepEqual(Array.from(A.parseHex('00\nAA BB')), [0x00, 0xaa, 0xbb]);
assert.deepEqual(Array.from(A.parseHex(hexOf(requestBytes).join(' '))), requestBytes);
assert.throws(() => A.parseHex(''), /Paste the bytes/);
assert.throws(() => A.parseHex('abc'), /odd number of hex digits/);
assert.throws(() => A.parseHex('gg'), /not hexadecimal bytes/);

// ---- Independent oracle: the RFC 826 layout is big-endian header fields, then
// two address pairs whose lengths come from the header itself.
function buildPacket({ op, sha, spa, tha, tpa, hlen = 6, plen = 4 }) {
  const header = [0x00, 0x01, 0x08, 0x00, hlen, plen, op >> 8, op & 0xff];
  assert.equal(sha.length, hlen);
  assert.equal(spa.length, plen);
  assert.equal(tha.length, hlen);
  assert.equal(tpa.length, plen);
  return header.concat(sha, spa, tha, tpa);
}
const zero = () => [0, 0, 0, 0, 0, 0];
const broadcast = () => [255, 255, 255, 255, 255, 255];
const same = (left, right) => left.length === right.length && left.every((value, index) => value === right[index]);

function oracleKind(op, spa, tpa) {
  if (op !== 1 && op !== 2) return 'other';
  if (op === 1 && spa.every((value) => value === 0)) return 'probe';
  if (same(spa, tpa)) return op === 1 ? 'announcement' : 'gratuitous-reply';
  return op === 1 ? 'request' : 'reply';
}

function makeRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
const random = makeRandom(20261202);
const pick = (list) => list[Math.floor(random() * list.length)];
const randomMac = () => [0, (random() * 256) | 0, (random() * 256) | 0,
  (random() * 256) | 0, (random() * 256) | 0, (random() * 256) | 0];
const randomIp = () => [(random() * 256) | 0, (random() * 256) | 0, (random() * 256) | 0, (random() * 256) | 0];

let roundTrips = 0;
let classifications = 0;
for (let round = 0; round < 800; round += 1) {
  const op = pick([1, 2, 3, 8, 30]);
  const sha = randomMac();
  const tha = pick([zero(), broadcast(), randomMac()]);
  let spa = randomIp();
  let tpa = randomIp();
  const shape = pick(['plain', 'plain', 'zero-sender', 'same-address']);
  if (shape === 'zero-sender') spa = [0, 0, 0, 0];
  if (shape === 'same-address') tpa = spa.slice();
  const packet = buildPacket({ op, sha, spa, tha, tpa });
  const padding = Math.floor(random() * 19);
  const framed = random() < 0.6;
  const body = packet.concat(new Array(padding).fill(0));
  const wire = framed
    ? [0xff, 0xff, 0xff, 0xff, 0xff, 0xff].concat(randomMac(), [0x08, 0x06], body)
    : body;
  const text = wire.map((value) => value.toString(16).padStart(2, '0')).join(' ');
  const result = A.decode(text);
  assert.equal(result.packet.opcode, op, 'opcode round-trips');
  assert.deepEqual(Array.from(result.packet.senderHardware), sha, 'sender hardware round-trips');
  assert.deepEqual(Array.from(result.packet.senderProtocol), spa, 'sender protocol round-trips');
  assert.deepEqual(Array.from(result.packet.targetHardware), tha, 'target hardware round-trips');
  assert.deepEqual(Array.from(result.packet.targetProtocol), tpa, 'target protocol round-trips');
  assert.equal(result.packet.padding, padding, 'padding is counted from the declared addresses');
  assert.equal(!!result.frame, framed, 'frame context matches the input shape');
  assert.equal(result.packet.offset, framed ? 14 : 0, 'payload offset follows the frame');
  assert.equal(A.isArpRequest(result.packet), oracleKind(op, spa, tpa), 'classification matches the oracle');
  roundTrips += 6;
  classifications += 1;
}

// ---- Field rendering and the request/reply sentences.
const host = [0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0xff];
const client = [192, 168, 1, 50];
const gateway = [192, 168, 1, 1];
const ask = buildPacket({ op: 1, sha: host, spa: client, tha: zero(), tpa: gateway });
const asked = A.decode(ask.map((value) => value.toString(16).padStart(2, '0')).join(' '));
assert.equal(asked.verdict, 'ARP request \u2014 who has 192.168.1.1? Tell 192.168.1.50');
assert.equal(asked.packet.senderHardwareText, 'aa:bb:cc:dd:ee:ff');
assert.equal(asked.packet.targetHardwareText, '00:00:00:00:00:00');
assert.equal(asked.packet.opcodeName, 'REQUEST');
assert.ok(asked.notes.some((note) => /target hardware address is empty/.test(note)), 'an empty target is explained');

const answer = buildPacket({ op: 2, sha: host, spa: gateway, tha: host, tpa: client });
const answered = A.decode(answer.map((value) => value.toString(16).padStart(2, '0')).join(' '));
assert.equal(answered.verdict, 'ARP reply \u2014 192.168.1.1 is at aa:bb:cc:dd:ee:ff');
assert.equal(answered.kind, 'reply');

const probe = buildPacket({ op: 1, sha: host, spa: [0, 0, 0, 0], tha: zero(), tpa: [192, 168, 1, 77] });
const probed = A.decode(probe.map((value) => value.toString(16).padStart(2, '0')).join(' '));
assert.equal(probed.kind, 'probe');
assert.equal(probed.verdict, 'ARP probe \u2014 is 192.168.1.77 already in use?');
assert.ok(probed.notes.some((note) => /RFC 5227 section 2\.1\.1/.test(note)), 'the probe is attributed');

const announce = buildPacket({ op: 1, sha: host, spa: [192, 168, 1, 9], tha: zero(), tpa: [192, 168, 1, 9] });
const announced = A.decode(announce.map((value) => value.toString(16).padStart(2, '0')).join(' '));
assert.equal(announced.kind, 'announcement');
assert.ok(/announcement/.test(announced.verdict), 'the announcement sentence names it');

const gratuitous = buildPacket({ op: 2, sha: host, spa: [192, 168, 1, 9], tha: broadcast(), tpa: [192, 168, 1, 9] });
const gratuitousResult = A.decode(gratuitous.map((value) => value.toString(16).padStart(2, '0')).join(' '));
assert.equal(gratuitousResult.kind, 'gratuitous-reply');
assert.ok(gratuitousResult.notes.some((note) => /gratuitous-reply form/.test(note)), 'the reply form is explained');

const rarp = buildPacket({ op: 3, sha: host, spa: [0, 0, 0, 0], tha: broadcast(), tpa: [0, 0, 0, 0] });
const rarpResult = A.decode(rarp.map((value) => value.toString(16).padStart(2, '0')).join(' '));
assert.equal(rarpResult.kind, 'other');
assert.equal(rarpResult.packet.opcodeName, 'request Reverse');
assert.ok(/not a request or a reply/.test(rarpResult.verdict), 'unknown roles are stated');

// ---- Warnings: the cases a capture reviewer should not have to spot by eye.
const badReply = A.decode(buildPacket({ op: 2, sha: host, spa: gateway, tha: zero(), tpa: client })
  .map((value) => value.toString(16).padStart(2, '0')).join(' '));
assert.ok(badReply.warnings.some((warning) => /reply should name the target hardware address/.test(warning)),
  'a reply with no target hardware address is flagged');
const groupSender = [0x01, 0x00, 0x5e, 0x00, 0x00, 0x01];
const groupPacket = A.decode(buildPacket({ op: 1, sha: groupSender, spa: client, tha: zero(), tpa: gateway })
  .map((value) => value.toString(16).padStart(2, '0')).join(' '));
assert.ok(groupPacket.warnings.some((warning) => /group bit/.test(warning)), 'a multicast sender is flagged');
const unknownOpcode = A.decode(buildPacket({ op: 30, sha: host, spa: client, tha: zero(), tpa: gateway })
  .map((value) => value.toString(16).padStart(2, '0')).join(' '));
assert.equal(unknownOpcode.packet.opcodeName, null);
assert.ok(unknownOpcode.warnings.some((warning) => /IANA operation-code table/.test(warning)),
  'an unassigned opcode is flagged');

// ---- Ethernet framing: a 0x0806 frame is unwrapped, an 802.1Q tag is skipped
// and counted, and trailing frame padding is reported rather than decoded.
const framed = [0xff, 0xff, 0xff, 0xff, 0xff, 0xff].concat(host, [0x08, 0x06], ask);
const unwrapped = A.decode(framed.map((value) => value.toString(16).padStart(2, '0')).join(' '));
assert.equal(unwrapped.frame.headerLength, 14);
assert.equal(unwrapped.packet.offset, 14);
assert.ok(unwrapped.notes[0].indexOf('broadcast') > -1, 'the frame destination is described');

const tagged = [0xff, 0xff, 0xff, 0xff, 0xff, 0xff].concat(host, [0x81, 0x00, 0x00, 0x64, 0x08, 0x06], ask);
const vlan = A.decode(tagged.map((value) => value.toString(16).padStart(2, '0')).join(' '));
assert.equal(vlan.frame.headerLength, 18);
assert.equal(vlan.frame.vlan.id, 100);
assert.equal(vlan.packet.offset, 18);
assert.ok(/VLAN id 100/.test(vlan.notes.join(' ')), 'the tag is reported');

const padded = framed.concat(new Array(18).fill(0));
const paddedResult = A.decode(padded.map((value) => value.toString(16).padStart(2, '0')).join(' '));
assert.equal(paddedResult.packet.padding, 18);
assert.ok(/padding/.test(paddedResult.notes.join(' ')), 'padding is named');

// A bare payload that happens to carry 08 06 where an EtherType would sit still
// decodes as a payload, because only that reading fits the declared lengths.
const coincidence = buildPacket({ op: 1, sha: [0xaa, 0xbb, 0xcc, 0xdd, 0x08, 0x06], spa: client, tha: zero(), tpa: gateway });
const coincident = A.decode(coincidence.map((value) => value.toString(16).padStart(2, '0')).join(' '));
assert.equal(coincident.frame, null);
assert.equal(coincident.packet.senderHardwareText, 'aa:bb:cc:dd:08:06');
assert.ok(/only parse as a bare/.test(coincident.notes.join(' ')), 'the choice is explained');

// ---- Refusals: short input, impossible lengths and a foreign EtherType.
assert.throws(() => A.decode('ff ff ff'), /An ARP header is 8 bytes/);
assert.throws(() => A.decode(buildPacket({ op: 1, sha: host, spa: client, tha: zero(), tpa: gateway })
  .slice(0, 20).map((value) => value.toString(16).padStart(2, '0')).join(' ')),
/needs 28 bytes, but only 20 were found/);
assert.throws(() => A.decode('00 01 08 00 00 04 00 01 00 00 00 00'), /neither can be zero/);
const ipFrame = [0xff, 0xff, 0xff, 0xff, 0xff, 0xff].concat(host, [0x08, 0x00],
  [0x45, 0x00, 0x00, 0x1c, 0x00, 0x01, 0x00, 0x00, 0x40, 0x01, 0x00, 0x00,
    10, 0, 0, 1, 10, 0, 0, 2, 1, 2, 3, 4]);
assert.throws(() => A.decode(ipFrame.map((value) => value.toString(16).padStart(2, '0')).join(' ')),
  /carrying IPv4 \(EtherType 0x0800\), not ARP/);

// ---- Catalog record, counts and uniqueness.
assert.equal(record.category, 'Networking');
assert.equal(record.subcategory, 'Packet analysis');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.sources.length, 3);
assert.ok(record.sources.some((source) => source.url === 'https://www.rfc-editor.org/rfc/rfc826'),
  'RFC 826 is cited');
assert.ok(record.sources.some((source) => source.url.includes('iana.org/assignments/arp-parameters')),
  'the IANA registry is cited');
assert.ok(record.sources.some((source) => source.url === 'https://www.rfc-editor.org/rfc/rfc5227'),
  'RFC 5227 is cited');
assert.ok(record.guidance.length > 60 && record.guidance.length < 500, 'guidance stays a banner');
assert.ok(record.method.length > 900, 'the method explains the layout and limits');
assert.ok(/big-endian|16-bit/.test(record.method), 'the method describes the header');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
for (const alias of ['ARP Packet Decoder', 'ARP Decoder', 'Address Resolution Protocol Decoder']) {
  assert.ok(record.aliases.includes(alias), 'alias present: ' + alias);
}
assert.equal(catalog.tools.length, 2865, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2604, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Networking').length, 71, 'Networking count');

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

// ---- Replay every catalog test case through the same core.
function resolve(result, field) {
  switch (field) {
    case 'kind': return result.kind;
    case 'verdict': return result.verdict;
    case 'opcode': return result.packet.opcode;
    case 'opcodeName': return result.packet.opcodeName;
    case 'senderHardware': return result.packet.senderHardwareText;
    case 'senderProtocol': return result.packet.senderProtocolText;
    case 'targetHardware': return result.packet.targetHardwareText;
    case 'targetProtocol': return result.packet.targetProtocolText;
    case 'padding': return result.packet.padding;
    case 'framed': return result.frame !== null;
    case 'vlanId': return result.frame && result.frame.vlan ? result.frame.vlan.id : null;
    case 'warningCount': return result.warnings.length;
    default: throw new Error('unmapped expected field ' + field);
  }
}
let replayed = 0;
let cases = 0;
for (const testCase of record.testCases) {
  cases += 1;
  if (testCase.kind === 'validation') {
    assert.throws(() => A.decode(testCase.input.bytes),
      (error) => error.message === testCase.expectedError, testCase.name);
    replayed += 1;
    continue;
  }
  const result = A.decode(testCase.input.bytes);
  for (const [field, expected] of Object.entries(testCase.expected)) {
    assert.deepEqual(resolve(result, field), expected, testCase.name + ' / ' + field);
    replayed += 1;
  }
}
assert.ok(cases >= 20, 'the catalog carries twenty cases');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\(["']([^"']+)["']\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 6, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
assert.ok(html.includes('<label for="bytes"'), 'the field is labelled');
assert.ok(html.includes('aria-describedby="bytes-hint"'), 'the field explains itself');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main\b/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/@media\(max-width:720px\)/.test(html), 'the layout collapses on narrow screens');
assert.ok(/overflow-x:auto/.test(html), 'wide tables scroll instead of overflowing');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import|<link[^>]+href="(?!\/assets\/style\.css)/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(!/\son[a-z]+="/i.test(html), 'no inline event handlers');

console.log('arp packet decoder: ' + roundTrips + ' field round-trips and ' + classifications
  + ' classifications over 800 generated packets, ' + replayed + ' catalog fields across ' + cases
  + ' cases replayed; page contract passes');
