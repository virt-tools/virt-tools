/* OSPF packet decoder: the 24-byte header and its checksum, the five packet
   bodies, every LSA type this page decodes, the Fletcher LSA checksum, the
   catalog replay, an independent packet writer in this suite and the page
   contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'ospf-packet-decoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* ospf-packet-core:start */';
const endMarker = '/* ospf-packet-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = OspfPacketCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'OSPF Packet Decoder');
assert.equal(record.category, 'Networking');
assert.equal(record.subcategory, 'Packet analysis');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.added, '2026-12-21T05:58:00Z');
for (const tag of ['networking', 'ospf', 'packet-analysis', 'wire-format', 'rfc-2328', 'routing', 'lsa', 'troubleshooting']) {
  assert.ok(record.tags.includes(tag), 'tag present: ' + tag);
}
assert.ok(record.aliases.length >= 16, 'aliases cover the search spellings');
assert.ok(record.method.includes('RFC 2328') && record.method.includes('RFC 3101'), 'method names the OSPF RFCs');
assert.ok(record.method.includes('RFC 5250') && record.method.includes('RFC 1793') && record.method.includes('RFC 5613'),
  'method names the opaque, demand-circuit and LLS RFCs');
assert.ok(record.method.includes('browser'), 'method documents local execution');
assert.ok(record.guidance.length > 200 && record.guidance.length < 600, 'guidance is a short banner');
assert.ok(record.guidance.includes('OSPFv3') && record.guidance.includes('browser'), 'guidance states the v3 and browser limits');
assert.equal(record.sources.length, 5, 'five sources are cited');
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url)), 'sources carry https URLs');
for (const fragment of ['rfc2328', 'rfc3101', 'rfc5250', 'rfc5613', 'rfc1793']) {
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
assert.equal(catalog.tools.length, 3166, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2904, 'public tools');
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
assert.equal(C.MAX_LSAS, 256);
assert.equal(C.MAX_TEXT, 160);
assert.equal(C.MAX_HEX, 70);
assert.equal(C.MAX_SUMMARY, 240);
assert.equal(C.MAX_AGE, 3600);
assert.equal(Object.keys(C.PACKET_TYPES).length, 5);
assert.equal(C.PACKET_TYPES[1], 'Hello');
assert.equal(C.PACKET_TYPES[5], 'Link State Acknowledgment');
assert.equal(Object.keys(C.AUTH_TYPES).length, 3);
assert.equal(C.AUTH_TYPES[0], 'Null authentication');
assert.equal(C.AUTH_TYPES[2], 'Cryptographic authentication');
assert.equal(Object.keys(C.LSA_TYPES).length, 9);
assert.equal(C.LSA_TYPES[7], 'NSSA-LSA');
assert.equal(C.LSA_TYPES[10], 'Area-local Opaque LSA');
assert.equal(Object.keys(C.ROUTER_LINK_TYPES).length, 4);
assert.equal(C.ROUTER_LINK_TYPES[3], 'Stub network');
assert.equal(C.OPTION_BITS.length, 8);
assert.equal(C.ROUTER_FLAGS.length, 5);
assert.equal(C.optionsText(0), 'none');
assert.equal(C.optionsText(0x02), 'E');
assert.equal(C.optionsText(0x1b), 'MT, E, N/P, L');
assert.equal(C.optionsText(0xff), 'MT, E, MC, N/P, L, DC, O, DN');
assert.equal(C.ddFlagsText(0), 'none');
assert.equal(C.ddFlagsText(6), 'I, M');
assert.equal(C.ddFlagsText(7), 'I, M, MS');
assert.equal(C.ddFlagsText(9), 'MS');
assert.equal(C.fletcherLsa(Buffer.from(C.EXAMPLES.lsUpdateRouter.replace(/ /g, ''), 'hex'), 28, 48), 0x4c4f);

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
assert.equal(record.testCases.length, 96, 'catalog case count');
assert.equal(kinds.golden, 16, 'sixteen golden cases');
assert.equal(kinds.boundary, 23, 'twenty-three boundary cases');
assert.equal(kinds.validation, 57, 'fifty-seven validation cases');
assert.ok(checked > 250, 'the catalog replays hundreds of field expectations');

// ---- The shipped examples decode cleanly ----
assert.equal(Object.keys(C.EXAMPLES).length, 7, 'seven shipped examples');
const hello = run(C.EXAMPLES.hello);
assert.equal(hello.headline, 'Hello');
assert.equal(hello.subline, 'OSPFv2, Router ID 1.1.1.1, Area 0.0.0.0, 2 neighbors, 52 bytes');
assert.deepEqual(hello.neighbors, ['3.3.3.3', '4.4.4.4']);
assert.equal(hello.checksumValid, true);
assert.deepEqual(hello.notes, []);

const helloPassword = run(C.EXAMPLES.helloPassword);
assert.equal(helloPassword.password, '"secret00"');
assert.equal(helloPassword.auType, 1);
assert.equal(helloPassword.checksumValid, true);

const dbdesc = run(C.EXAMPLES.dbdesc);
assert.equal(dbdesc.headline, 'Database Description');
assert.equal(dbdesc.ddFlagsText, 'I, M');
assert.equal(dbdesc.ddSequence, 12345);
assert.equal(dbdesc.lsaHeaderCount, 1);
assert.equal(dbdesc.lsaHeaders[0].lsTypeName, 'Router-LSA');
assert.equal(dbdesc.lsaHeaders[0].checksumValid, null);

const lsRequest = run(C.EXAMPLES.lsRequest);
assert.equal(lsRequest.requestCount, 2);
assert.equal(lsRequest.requests[1].lsTypeName, 'Network-LSA');
assert.equal(lsRequest.requests[1].linkStateId, '192.168.1.1');

const lsUpdateRouter = run(C.EXAMPLES.lsUpdateRouter);
assert.equal(lsUpdateRouter.lsaCount, 1);
assert.equal(lsUpdateRouter.lsas[0].checksumValid, true);
assert.equal(lsUpdateRouter.lsas[0].bodySummary,
  'Flags E; 2 links: 10.0.0.2 p2p metric 10; 192.168.1.0/255.255.255.0 stub metric 20');
assert.deepEqual(lsUpdateRouter.lsas[0].body.links.map((link) => link.linkType), [1, 3]);

const lsUpdateMixed = run(C.EXAMPLES.lsUpdateMixed);
assert.equal(lsUpdateMixed.lsaCount, 3);
assert.deepEqual(lsUpdateMixed.lsas.map((lsa) => lsa.lsTypeName),
  ['Network-LSA', 'Summary-LSA (IP network)', 'AS-external-LSA']);
assert.equal(lsUpdateMixed.lsas[2].body.metricType, 2);
assert.equal(lsUpdateMixed.lsas[2].body.metric, 100);
assert.ok(lsUpdateMixed.lsas.every((lsa) => lsa.checksumValid === true));

const lsAck = run(C.EXAMPLES.lsAck);
assert.equal(lsAck.lsaHeaderCount, 2);
assert.equal(lsAck.lsaHeaders[1].advertisingRouter, '2.2.2.2');

// ---- An independent OSPFv2 writer in this realm ----
const b16 = (value) => [value & 255, (value >> 8) & 255];
const be16 = (value) => [(value >> 8) & 255, value & 255];
const be32 = (value) => [(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
const ip4 = (text) => text.split('.').map(Number);
const hexOf = (bytes) => bytes.map((byte) => byte.toString(16).padStart(2, '0')).join(' ');
function sum16(bytes) {
  let sum = 0;
  for (let at = 0; at < bytes.length; at += 2) {
    sum += (bytes[at] << 8) | (at + 1 < bytes.length ? bytes[at + 1] : 0);
    sum = (sum & 0xffff) + (sum >>> 16);
  }
  return (~sum) & 0xffff;
}
function lsaChecksum(lsa) {
  // The Fletcher check bytes of RFC 2328 12.1.7, independent of the page core.
  let c0 = 0;
  let c1 = 0;
  for (let at = 0; at < lsa.length; at += 1) {
    const value = (at === 0 || at === 1 || at === 16 || at === 17) ? 0 : lsa[at];
    c0 = (c0 + value) % 255;
    c1 = (c1 + c0) % 255;
  }
  let x = ((lsa.length - 17) * c0 - c1) % 255;
  if (x <= 0) x += 255;
  let y = 510 - c0 - x;
  if (y > 255) y -= 255;
  return (x << 8) | y;
}
function ospfPacket(type, body, options = {}) {
  const authtype = options.authtype || 0;
  const auth = options.auth || new Array(8).fill(0);
  const length = options.length === undefined ? 24 + body.length : options.length;
  const header = [2, type, ...be16(length), ...ip4(options.router || '1.1.1.1'), ...ip4(options.area || '0.0.0.0'),
    ...be16(0), ...be16(authtype), ...auth];
  const bytes = header.concat(body);
  if (authtype === 0 || authtype === 1) {
    const part = bytes.slice(0, 16).concat(bytes.slice(24));
    const sum = sum16(part);
    bytes[12] = (sum >> 8) & 255;
    bytes[13] = sum & 255;
  }
  return bytes.concat(options.trailing || []);
}
function lsa(options) {
  const body = options.body || [];
  const length = options.length === undefined ? 20 + body.length : options.length;
  const raw = [...be16(options.age === undefined ? 10 : options.age), options.options === undefined ? 2 : options.options,
    options.lsType === undefined ? 1 : options.lsType, ...ip4(options.id || '1.1.1.1'),
    ...ip4(options.adv || '1.1.1.1'), ...be32(options.seq === undefined ? 0x80000001 : options.seq),
    0, 0, ...be16(length), ...body];
  const sum = lsaChecksum(raw);
  raw[16] = (sum >> 8) & 255;
  raw[17] = sum & 255;
  if (options.badChecksum) raw[16] ^= 0x80;
  return raw;
}
const routerLsaBody = (flags, links) => {
  const out = [flags, 0, ...be16(links.length)];
  for (const link of links) {
    out.push(...ip4(link.id), ...ip4(link.data), link.type, link.tos ? link.tos.length : 0, ...be16(link.metric));
    for (const tos of link.tos || []) out.push(tos.tos, 0, ...be16(tos.metric));
  }
  return out;
};
const networkLsaBody = (mask, routers) => [...ip4(mask), ...routers.flatMap(ip4)];

const freshHello = run(hexOf(ospfPacket(1, [
  255, 255, 255, 0, ...be16(10), 0x02, 1, ...be32(40), ...ip4('10.0.0.1'), ...ip4('10.0.0.2'), ...ip4('192.0.2.9'),
])));
assert.equal(freshHello.checksumValid, true);
assert.equal(freshHello.neighborCount, 1);
assert.deepEqual(freshHello.neighbors, ['192.0.2.9']);
assert.equal(freshHello.optionsText, 'E');
assert.equal(freshHello.designatedRouter, '10.0.0.1');

const passwordBytes = [...Buffer.from('abc12345', 'ascii')];
const freshPassword = run(hexOf(ospfPacket(1, [
  255, 255, 255, 0, ...be16(10), 0x02, 1, ...be32(40), ...ip4('0.0.0.0'), ...ip4('0.0.0.0'),
], { authtype: 1, auth: passwordBytes })));
assert.equal(freshPassword.password, '"abc12345"');
assert.equal(freshPassword.checksumValid, true);
assert.equal(freshPassword.authHex, '0x6162633132333435');

const freshDbdesc = run(hexOf(ospfPacket(2, [
  ...be16(9000), 0x02, 0x07, ...be32(77),
  ...be16(5), 2, 1, ...ip4('1.1.1.1'), ...ip4('1.1.1.1'), ...be32(0x80000001), 0x12, 0x34, ...be16(36),
  ...be16(9), 2, 2, ...ip4('192.168.1.1'), ...ip4('2.2.2.2'), ...be32(0x80000002), 0xab, 0xcd, ...be16(32),
])));
assert.equal(freshDbdesc.interfaceMtu, 9000);
assert.equal(freshDbdesc.ddFlagsText, 'I, M, MS');
assert.equal(freshDbdesc.ddSequence, 77);
assert.equal(freshDbdesc.lsaHeaderCount, 2);
assert.equal(freshDbdesc.lsaHeaders[1].lsTypeName, 'Network-LSA');
assert.equal(freshDbdesc.lsaHeaders[1].linkStateId, '192.168.1.1');

const freshRequest = run(hexOf(ospfPacket(3, [...be32(5), ...ip4('203.0.113.0'), ...ip4('2.2.2.2')])));
assert.equal(freshRequest.requestCount, 1);
assert.equal(freshRequest.requests[0].lsTypeName, 'AS-external-LSA');
assert.equal(freshRequest.requests[0].linkStateId, '203.0.113.0');

const freshNetwork = run(hexOf(ospfPacket(4, [
  ...be32(1), ...lsa({ lsType: 2, id: '192.168.1.1', adv: '2.2.2.2', body: networkLsaBody('255.255.255.128', ['1.1.1.1', '2.2.2.2']) }),
])));
assert.equal(freshNetwork.lsas[0].checksumValid, true);
assert.deepEqual(freshNetwork.lsas[0].body.attachedRouters, ['1.1.1.1', '2.2.2.2']);
assert.equal(freshNetwork.lsas[0].bodySummary, 'Mask 255.255.255.128; 2 attached routers: 1.1.1.1, 2.2.2.2');

const freshRouter = run(hexOf(ospfPacket(4, [
  ...be32(1), ...lsa({ lsType: 1, body: routerLsaBody(0x03, [
    { id: '192.0.2.0', data: '255.255.255.0', type: 3, metric: 10, tos: [{ tos: 4, metric: 15 }] },
  ]) }),
])));
assert.equal(freshRouter.lsas[0].checksumValid, true);
assert.equal(freshRouter.lsas[0].body.flagsText, 'B, E');
assert.equal(freshRouter.lsas[0].body.links[0].tosMetrics[0].tos, 4);
assert.equal(freshRouter.lsas[0].bodySummary, 'Flags B, E; 1 link: 192.0.2.0/255.255.255.0 stub metric 10 (+1 TOS)');

const freshOpaque = run(hexOf(ospfPacket(4, [
  ...be32(1), ...lsa({ lsType: 10, id: '7.0.1.2', body: [0, 0, 0, 9, 0xde, 0xad, 0xbe, 0xef] }),
])));
assert.equal(freshOpaque.lsas[0].body.opaqueType, 7);
assert.equal(freshOpaque.lsas[0].body.opaqueId, 258);
assert.equal(freshOpaque.lsas[0].body.dataHex, '0x00000009deadbeef');

const freshAck = run(hexOf(ospfPacket(5, [
  ...be16(5), 2, 2, ...ip4('192.168.1.1'), ...ip4('1.1.1.1'), ...be32(0x80000003), 0xab, 0xcd, ...be16(32),
])));
assert.equal(freshAck.lsaHeaderCount, 1);
assert.equal(freshAck.lsaHeaders[0].ageSeconds, 5);
assert.equal(freshAck.lsaHeaders[0].length, 32);

// ---- Limits that need long inputs ----
assert.equal(failure(new Array(8193).fill('00').join(' ')), 'Paste at most 8192 bytes.');
assert.equal(failure(hexOf(ospfPacket(4, be32(257)))), 'The Link State Update declares 257 LSAs; this page decodes at most 256.');
const manyBody = [...be32(256)];
for (let i = 0; i < 256; i += 1) {
  manyBody.push(...lsa({ lsType: 2, id: '192.168.1.1', adv: '1.1.1.1', age: 10, body: networkLsaBody('255.255.255.0', []) }));
}
const many = run(hexOf(ospfPacket(4, manyBody)));
assert.equal(many.lsaCount, 256);
assert.equal(many.lsas.length, 256);
assert.ok(many.lsas.every((item) => item.checksumValid === true));

const longOpaque = [...be32(1), ...lsa({ lsType: 11, id: '3.0.0.4', body: new Array(80).fill(0xab) })];
const opaqueResult = run(hexOf(ospfPacket(4, longOpaque)));
assert.equal(opaqueResult.lsas[0].body.dataHex.length, 145, 'opaque data is clipped after 70 octets');
assert.ok(opaqueResult.lsas[0].body.dataHex.startsWith('0xabab') && opaqueResult.lsas[0].body.dataHex.endsWith('...'));

const wideLinks = [];
for (let i = 1; i <= 8; i += 1) wideLinks.push({ id: '192.168.100.' + i, data: '255.255.255.0', type: 3, metric: 10 });
const wideBody = routerLsaBody(0x02, wideLinks);
const wide = run(hexOf(ospfPacket(4, [...be32(1), ...lsa({ lsType: 1, body: wideBody })])));
assert.equal(wide.lsas[0].body.links.length, 8);
assert.equal(wide.lsas[0].bodySummary.length, 240, 'a long body summary is clipped at 240 characters');
assert.ok(wide.lsas[0].bodySummary.endsWith('...'));

// Input formats: offset labels, colon-separated pairs, 0x prefixes and case.
const exampleHex = C.EXAMPLES.hello;
assert.equal(run('0000: ' + exampleHex).packetLength, 52);
assert.equal(run(exampleHex.replace(/ /g, ':')).byteLength, 52);
assert.equal(run(exampleHex.toUpperCase()).headline, 'Hello');
assert.equal(run(exampleHex.split(' ').map((pair) => '0x' + pair).join(' ')).headline, 'Hello');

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
for (const id of ['summary-table', 'neighbors-table', 'lsa-headers-table', 'requests-table', 'lsas-table',
  'neighbors-wrap', 'lsa-headers-wrap', 'requests-wrap', 'lsas-wrap']) {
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
assert.ok(requested.length >= 12, 'the page looks up its controls');
for (const id of requested) assert.ok(ids.includes(id), 'requested id exists in markup: ' + id);

console.log('ospf packet decoder: 96 catalog cases (16 golden, 23 boundary, 57 refusals), ' + checked +
  ' field expectations, independent packet writer, limits and page contract pass');
