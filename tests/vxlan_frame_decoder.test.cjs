/* VXLAN frame decoder: the RFC 7348 header layout, the outer Ethernet, IPv4,
   IPv6 and UDP chain, inner 802.1Q tags, checksum verification, a seeded
   builder sweep, the catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'vxlan-frame-decoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* vxlan-core:start */';
const endMarker = '/* vxlan-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = VXLANCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.decode(input));
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};
const hexstr = (bytes) => bytes.map((b) => (b < 16 ? '0' : '') + b.toString(16)).join(' ');
const DEFAULT = C.DEFAULT_HEX;

// ---- Constants from RFC 7348 and the IANA registry.
assert.equal(C.MAX_BYTES, 4096, 'the paste cap');
assert.equal(C.VXLAN_PORT, 4789, 'the IANA VXLAN port');
assert.equal(C.ETHERTYPES[0x0800], 'IPv4');
assert.equal(C.ETHERTYPES[0x86DD], 'IPv6');
assert.equal(C.ETHERTYPES[0x0806], 'ARP');
assert.equal(C.ETHERTYPES[0x8100], '802.1Q VLAN tag');
assert.match(DEFAULT, /^[0-9a-f ]+$/, 'the default example is hex');

// ---- IPv6 text output: compression only where a run of two or more zeros is.
assert.equal(C.ipv6Text([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1], 0), '::1');
assert.equal(C.ipv6Text([0x20, 0x01, 0x0d, 0xb8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1], 0),
  '2001:db8::1');
assert.equal(C.ipv6Text([0x20, 0x01, 0x0d, 0xb8, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 0),
  '2001:db8:1::', 'a trailing run compresses');
assert.equal(C.ipv6Text([0x20, 0x01, 0x0d, 0xb8, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0], 0),
  '2001:db8:0:1::', 'the longest run wins over an earlier short one');
assert.equal(C.ipv6Text([0xfe, 0x80, 0, 0, 0, 0, 0, 0, 0x02, 0x00, 0, 0, 0, 0, 0, 1], 0),
  'fe80::200:0:0:1', 'a single zero group stays spelled out');

// ---- The default tunnel.
const sample = run({ hex: DEFAULT });
assert.equal(sample.mode, 'frame');
assert.equal(sample.byteLength, 88);
assert.equal(sample.vni, 5000);
assert.equal(sample.vniHex, '0x001388');
assert.equal(sample.sourcePort, 54123);
assert.equal(sample.destinationPort, 4789);
assert.equal(sample.outerSrcIp, '198.51.100.10');
assert.equal(sample.outerDstIp, '203.0.113.20');
assert.equal(sample.innerEtherType, 0x0800);
assert.deepEqual(sample.innerVlanIds, [100]);
assert.equal(sample.innerPayloadBytes, 20);
assert.equal(sample.innerPayloadAt, 68, 'the payload offset is absolute');
assert.equal(sample.headline, 'VNI 5000 (0x001388)');
assert.equal(sample.subline,
  '198.51.100.10:54123 > 203.0.113.20:4789; inner IPv4, 20 bytes of payload');
assert.deepEqual(sample.notes, []);
assert.equal(sample.outer.ip.version, 4);
assert.equal(sample.outer.ip.headerBytes, 20);
assert.equal(sample.outer.ip.ttl, 64);
assert.equal(sample.outer.ip.df, true);
assert.equal(sample.outer.ip.checksumOk, true, 'the outer IPv4 header checksum verifies');
assert.equal(sample.udp.length, 54);
assert.equal(sample.udp.checksumOk, true, 'the outer UDP checksum verifies');
assert.equal(sample.vxlan.flags, 0x08);
assert.equal(sample.vxlan.reservedFlags, 0);
assert.equal(sample.vxlan.reservedFields, false);
assert.equal(sample.inner.tags, 1);
assert.equal(sample.inner.headerBytes, 18);
assert.deepEqual(sample.layers.map((layer) => layer.name + '@' + layer.offset + '/' + layer.bytes),
  ['Outer Ethernet@0/14', 'Outer IPv4@14/20', 'Outer UDP@34/8', 'VXLAN@42/8',
    'Inner Ethernet@50/18', 'Inner payload@68/20']);

// ---- VXLAN header mode: offset zero, no outer headers, IPv6 inner frame.
const vxlanOnly = sample.inner.headerBytes + sample.innerPayloadBytes;
const onlyBytes = C.parseBytes(DEFAULT).slice(42);
const only = run({ hex: hexstr(onlyBytes), mode: 'vxlan' });
assert.equal(only.mode, 'vxlan');
assert.equal(only.byteLength, 8 + vxlanOnly);
assert.equal(only.outer, null);
assert.equal(only.sourcePort, null);
assert.equal(only.destinationPort, null);
assert.equal(only.vni, 5000);
assert.equal(only.subline, 'no outer IP or UDP headers; inner IPv4, 20 bytes of payload');
assert.deepEqual(only.layers.map((layer) => layer.name + '@' + layer.offset),
  ['VXLAN@0', 'Inner Ethernet@8', 'Inner payload@26']);
assert.equal(only.innerPayloadAt, 26, 'header mode keeps the offset inside the paste');
assert.deepEqual(only.notes, []);

// ---- Refusals carry the page's own wording.
const shortInner = hexstr([0x08, 0, 0, 0, 0, 0, 0, 0, 0, 0x11, 0x22, 0x33, 0x44, 0x55]);
assert.equal(failure({ hex: shortInner, mode: 'vxlan' }),
  'Only 6 bytes follow the VXLAN header; an inner Ethernet frame needs at least 14.');
assert.equal(failure({ hex: '' }), 'Paste the hex bytes of a VXLAN packet.');
assert.equal(failure({ hex: 'x' }), '"x" is not a hex byte.');
assert.equal(failure({ hex: '08 0' }), '"0" has an odd number of hex digits.');
assert.equal(failure({ hex: C.DEFAULT_HEX, mode: 'other' }),
  'The starting point "other" is not frame or vxlan.');

// ---- A seeded builder sweep, with its own checksum implementation.
let seed = 20261208;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const randomInt = (limit) => Math.floor(random() * limit);
const mac = (prefix) => [prefix, 1, 2, 3, 4, 5];
const checksum16 = (bytes) => {
  let sum = 0;
  for (let index = 0; index < bytes.length; index += 2){
    sum += (bytes[index] << 8) | (bytes[index + 1] || 0);
  }
  while (sum >>> 16) sum = (sum & 0xffff) + (sum >>> 16);
  return (~sum) & 0xffff;
};
const word = (value) => [(value >> 8) & 0xff, value & 0xff];
const ethernet = (dst, src, tags, etherType, body) => {
  const out = [...dst, ...src];
  for (const tci of tags) out.push(...word(0x8100), ...word(tci));
  out.push(...word(etherType), ...body);
  return out;
};
const ipv4 = (src, dst, payload, ttl) => {
  const header = [0x45, 0, ...word(20 + payload.length), 0x1a, 0x2b, 0x40, 0, ttl, 17, 0, 0,
    ...src, ...dst];
  const value = checksum16(header);
  header[10] = (value >> 8) & 0xff;
  header[11] = value & 0xff;
  return [...header, ...payload];
};
const udpDatagram = (src, dst, body) => {
  const header = [...word(40000), ...word(4789), ...word(8 + body.length), 0, 0];
  const pseudo = [...src, ...dst, 0, 17, ...word(8 + body.length)];
  const value = checksum16([...pseudo, ...header, ...body]) || 0xffff;
  header[6] = (value >> 8) & 0xff;
  header[7] = value & 0xff;
  return [...header, ...body];
};
const vxlanHeader = (vni, flags) => [flags, 0, 0, 0, ...word((vni >> 8) & 0xffff), vni & 0xff, 0];
const ip = [198, 51, 100, 10];
const ipDst = [203, 0, 113, 20];

let swept = 0;
for (let iteration = 0; iteration < 300; iteration += 1){
  const vni = randomInt(1 << 24);
  const tags = randomInt(3);
  const tcis = Array.from({ length: tags }, () => randomInt(0x1000));
  const innerEther = [0x0800, 0x86dd, 0x0806][randomInt(3)];
  const innerPayload = Array.from({ length: randomInt(41) }, () => randomInt(256));
  const inner = ethernet(mac(0x02), mac(0x04), tcis, innerEther, innerPayload);
  const body = [...vxlanHeader(vni, 0x08), ...inner];
  const outer = ethernet(mac(0x00), mac(0x06), [], 0x0800,
    ipv4(ip, ipDst, udpDatagram(ip, ipDst, body), 64));
  const decoded = run({ hex: hexstr(outer) });
  assert.equal(decoded.vni, vni, 'sweep VNI ' + iteration);
  assert.equal(decoded.destinationPort, 4789, 'sweep port ' + iteration);
  assert.deepEqual(decoded.innerVlanIds, tcis, 'sweep inner tags ' + iteration);
  assert.equal(decoded.innerEtherType, innerEther, 'sweep inner EtherType ' + iteration);
  assert.equal(decoded.innerPayloadBytes, innerPayload.length, 'sweep payload ' + iteration);
  assert.equal(decoded.byteLength, outer.length, 'sweep byte length ' + iteration);
  assert.deepEqual(decoded.notes, [], 'sweep notes ' + iteration);
  assert.equal(decoded.outer.ip.checksumOk, true, 'sweep IPv4 checksum ' + iteration);
  assert.equal(decoded.udp.checksumOk, true, 'sweep UDP checksum ' + iteration);
  if (innerPayload.length){
    const last = decoded.layers[decoded.layers.length - 1];
    assert.equal(last.name, 'Inner payload', 'sweep payload layer ' + iteration);
    assert.equal(last.offset, outer.length - innerPayload.length, 'sweep payload offset ' + iteration);
  } else {
    assert.equal(decoded.layers[decoded.layers.length - 1].name, 'Inner Ethernet',
      'sweep stops at the inner header when there is no payload ' + iteration);
  }
  const fromHeader = run({ hex: hexstr(body), mode: 'vxlan' });
  assert.equal(fromHeader.vni, vni, 'sweep header mode ' + iteration);
  assert.deepEqual(fromHeader.innerVlanIds, tcis, 'sweep header mode tags ' + iteration);
  swept += 1;
}
assert.equal(swept, 300);

// ---- Corruption and reserved bits are reported, not swallowed.
const corruptIp = C.parseBytes(DEFAULT).slice();
corruptIp[22] ^= 0x01;
const badIp = run({ hex: hexstr(corruptIp) });
assert.equal(badIp.outer.ip.checksumOk, false);
assert.match(badIp.notes.join(' '), /IPv4 header checksum does not verify/);
const corruptUdp = C.parseBytes(DEFAULT).slice();
corruptUdp[41] ^= 0x01;
const badUdp = run({ hex: hexstr(corruptUdp) });
assert.equal(badUdp.udp.checksumOk, false);
assert.match(badUdp.notes.join(' '), /UDP checksum does not verify/);
const reserved = C.parseBytes(DEFAULT).slice();
reserved[40] = 0;
reserved[41] = 0;
reserved[42] |= 0x01;
reserved[49] = 0x01;
const flagged = run({ hex: hexstr(reserved) });
assert.equal(flagged.notes.length, 2);
assert.match(flagged.notes[0], /reserved bits set \(0x0001\)/);
assert.match(flagged.notes[1], /reserved VXLAN field is not zero/);
assert.equal(flagged.vni, 5000, 'reserved bytes do not disturb the VNI');

// ---- The catalog record and its cases agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'VXLAN Frame Decoder');
assert.equal(record.category, 'Networking');
assert.equal(record.subcategory, 'Packet analysis');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.equal(record.added, '2026-12-08T05:10:00Z');
assert.ok(record.method.includes('RFC 7348'), 'method names the standard');
assert.ok(record.method.includes('browser'), 'method documents local execution');
assert.ok(record.guidance.length > 200, 'guidance covers the limits');
assert.ok(record.guidance.length < 600, 'guidance stays short enough for the banner');
assert.equal(record.sources.length, 2, 'two sources are cited');
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url)), 'sources carry fetched URLs');
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(record.testCases.length, 27, 'catalog case count');
assert.equal(kinds('golden'), 8, 'eight golden cases');
assert.equal(kinds('boundary'), 7, 'seven boundary cases');
assert.equal(kinds('validation'), 12, 'twelve validation cases');

let checked = 0;
for (const testCase of record.testCases){
  const input = { hex: testCase.input.hex };
  if (testCase.input.mode) input.mode = testCase.input.mode;
  if (testCase.kind === 'validation'){
    assert.equal(failure(input), testCase.expectedError, testCase.name);
    continue;
  }
  const actual = run(input);
  for (const [key, expected] of Object.entries(testCase.expected)){
    assert.deepEqual(actual[key], expected, testCase.name + ' ' + key);
    checked += 1;
  }
}

// The new record's slug, name and aliases must not collide with any other record.
const keyOwners = new Map();
for (const tool of catalog.tools){
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])){
    const folded = String(key).toLowerCase();
    if (!keyOwners.has(folded)) keyOwners.set(folded, new Set());
    keyOwners.get(folded).add(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases)){
  assert.deepEqual(Array.from(keyOwners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
for (const tag of ['networking', 'vxlan', 'packet-analysis', 'wire-format']){
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
assert.equal(catalog.tools.length, 2826, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2565, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Networking').length, 70, 'Networking count');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 10, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label for="hex">/.test(html), 'the byte field has a label');
assert.ok(/<label for="mode">/.test(html), 'the starting-point select has a label');
assert.ok(/<select id="mode">/.test(html) && /value="frame"/.test(html) && /value="vxlan"/.test(html),
  'the starting point offers frame and vxlan');
assert.ok(/<textarea id="hex"/.test(html), 'the bytes are pasted into a textarea');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.equal((html.match(/<caption>/g) || []).length, 2, 'each table is captioned');
assert.ok(/<th scope="row">/.test(html) && /<th scope="col">/.test(html), 'the tables carry headers');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/overflow-x:auto/.test(html), 'the layer table scrolls instead of clipping');
assert.ok(/pre-wrap/.test(html), 'the pasted bytes wrap instead of clipping');
assert.equal((html.match(/<textarea/g) || []).length, 1, 'one textarea');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(html.includes('RFC 7348'), 'the method names the standard');
assert.ok(html.includes('4789'), 'the method names the VXLAN port');
assert.ok(checked > 50, 'the catalog replays more than fifty field expectations');

console.log('vxlan-frame-decoder: all checks passed (' + swept + ' sweep cases, ' + checked + ' catalog fields)');
