/* sFlow version 5 datagram decoder: XDR header and sample layouts, the standard
   flow and counter records, the inner packet decode, an independent XDR writer
   in this suite, RFC 5952 IPv6 vectors, the catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'sflow-datagram-decoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* sflow-core:start */';
const endMarker = '/* sflow-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = SFlowCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'sFlow Datagram Decoder');
assert.equal(record.category, 'Networking');
assert.equal(record.subcategory, 'Packet analysis');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.added, '2026-12-20T08:50:00Z');
assert.ok(record.tags.includes('sflow') && record.tags.includes('networking'), 'tags name the domain');
for (const tag of ['packet-analysis', 'wire-format', 'xdr', 'flow-telemetry', 'udp']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
assert.ok(record.aliases.length >= 8, 'aliases cover the search spellings');
assert.ok(record.method.includes('XDR') && record.method.includes('RFC 4506'), 'method names the encoding');
assert.ok(record.method.includes('6343'), 'method names the registered UDP port');
assert.ok(record.method.includes('browser'), 'method documents local execution');
assert.ok(record.guidance.length > 200 && record.guidance.length < 600, 'guidance is a short banner');
assert.equal(record.sources.length, 7, 'seven sources are cited');
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url)), 'sources carry https URLs');
for (const fragment of ['sflow_version_5', 'SFLOW-STRUCTS5', 'SFLOW-DATAGRAM5', 'rfc4506', 'rfc3032', 'sflow.h', 'packet-sflow.c']) {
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
assert.equal(catalog.tools.length, 3120, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2858, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Networking').length, 82, 'Networking count');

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
assert.equal(C.MAX_SAMPLES, 64);
assert.equal(C.MAX_RECORDS, 64);
assert.equal(Object.keys(C.SAMPLE_NAMES).length, 4);
assert.equal(Object.keys(C.FLOW_RECORD_NAMES).length, 16);
assert.equal(Object.keys(C.COUNTER_RECORD_NAMES).length, 6);
assert.equal(Object.keys(C.HEADER_PROTOCOLS).length, 14);
assert.equal(Object.keys(C.REASONS).length, 23);
assert.equal(C.REASONS[0], 'net unreachable');
assert.equal(C.REASONS[15], 'precedence cutoff in effect');
assert.equal(C.REASONS[258], 'ACL');
assert.equal(C.REASONS[262], 'packet too big');
assert.equal(C.SAMPLE_NAMES[3], 'Expanded flow sample');
assert.equal(C.FLOW_RECORD_NAMES[1012], 'Extended VLAN tunnel');
assert.equal(C.COUNTER_RECORD_NAMES[1001], 'Processor information');
assert.equal(C.HEADER_PROTOCOLS[13], 'MPLS');

// ---- Uptime formatting ----
assert.equal(C.formatUptime(0), '0 s');
assert.equal(C.formatUptime(1000), '1 s');
assert.equal(C.formatUptime(1500), '1.5 s');
assert.equal(C.formatUptime(250), '0.25 s');
assert.equal(C.formatUptime(60000), '1 min');
assert.equal(C.formatUptime(90061001), '1 d 1 h 1 min 1.001 s');
assert.equal(C.formatUptime(4294967295), '49 d 17 h 2 min 47.295 s');
assert.equal(C.plural(1, 'byte', 'bytes'), '1 byte');
assert.equal(C.plural(0, 'byte', 'bytes'), '0 bytes');

// ---- RFC 5952 IPv6 text vectors ----
const v6 = (groups) => {
  const bytes = [];
  for (const group of groups) bytes.push((group >> 8) & 255, group & 255);
  return bytes;
};
assert.equal(C.formatIPv6(v6([0x2001, 0x0db8, 0, 0, 0, 0, 0, 1])), '2001:db8::1');
assert.equal(C.formatIPv6(v6([0x2001, 0x0db8, 0, 0, 1, 0, 0, 1])), '2001:db8::1:0:0:1', 'leftmost of two equal zero runs');
assert.equal(C.formatIPv6(v6([0x2001, 0x0db8, 0, 1, 1, 1, 1, 1])), '2001:db8:0:1:1:1:1:1', 'a single zero group is never compressed');
assert.equal(C.formatIPv6(v6([0x2001, 0, 0, 1, 0, 0, 0, 1])), '2001:0:0:1::1', 'the longest run wins');
assert.equal(C.formatIPv6(v6([0, 0, 0, 0, 0, 0, 0, 0])), '::');
assert.equal(C.formatIPv6(v6([0, 0, 0, 0, 0, 0, 0, 1])), '::1');
assert.equal(C.formatIPv6(v6([0xfe80, 0, 0, 0, 0, 0, 0, 0])), 'fe80::');
assert.equal(C.formatIPv6(v6([0x2001, 0xdb8, 0, 0, 0, 0, 2, 1])), '2001:db8::2:1');
assert.equal(C.formatIPv6([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff, 192, 0, 2, 128]), '::ffff:192.0.2.128', 'IPv4-mapped form');
assert.equal(C.formatIPv6([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 192, 0, 2, 1]), '::c000:201', 'IPv4-compatible form is not dotted');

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
assert.equal(record.testCases.length, 37, 'catalog case count');
assert.equal(kinds.golden, 9, 'nine golden cases');
assert.equal(kinds.boundary, 7, 'seven boundary cases');
assert.equal(kinds.validation, 21, 'twenty-one validation cases');
assert.ok(checked > 300, 'the catalog replays hundreds of field expectations');

// ---- The shipped examples decode cleanly ----
assert.equal(Object.keys(C.EXAMPLES).length, 5, 'five shipped examples');
const switchSample = run(C.EXAMPLES.switch);
assert.equal(switchSample.headline, '1 sample from 192.0.2.10');
assert.equal(switchSample.subline, 'sFlow v5, sub-agent 0, sequence 42, uptime 20 min 34.567 s, 196 bytes');
assert.equal(switchSample.uptimeText, '20 min 34.567 s');
assert.deepEqual(switchSample.sampleTypes, ['Flow sample']);
assert.deepEqual(switchSample.recordNames, ['Raw packet header', 'Extended switch data', 'Extended router data']);
assert.equal(switchSample.recordSummaries[0],
  'Ethernet, frame 60 bytes, 56 header bytes sampled, 4 stripped; Ethernet 00:11:22:33:44:55 → 66:77:88:99:aa:bb / IPv4 192.0.2.1 → 198.51.100.7, TCP 443 → 51234 [SYN], TTL 64, total length 42');
assert.equal(switchSample.recordSummaries[1], 'src VLAN 10 priority 3 → dst VLAN 20 priority 0');
assert.equal(switchSample.recordSummaries[2], 'next hop 192.0.2.254, source prefix /24, destination prefix /24');
assert.deepEqual(switchSample.notes, []);
assert.equal(switchSample.rows.length, 7, 'seven summary rows');
assert.equal(switchSample.rows[4].value, '20 min 34.567 s (1234567 ms)');
assert.equal(switchSample.rows[1].value, '192.0.2.10 (IPv4)');

const countersSample = run(C.EXAMPLES.counters);
assert.deepEqual(countersSample.sampleTypes, ['Counter sample']);
assert.equal(countersSample.recordSummaries[0],
  'ifIndex 2, ifType 6 (ethernetCsmacd), speed 1000000000 bit/s, full-duplex, admin up, oper up, in 123456789 octets / 1000 packets / 0 errors, out 987654321 octets / 2000 packets / 0 discards');
assert.equal(countersSample.recordSummaries[3], '5s 12.34%, 1m 9.87%, 5m 9.50%, memory 8589934592 total / 2147483648 free');

const expandedSample = run(C.EXAMPLES.expanded);
assert.equal(expandedSample.agentText, '2001:db8::99');
assert.equal(expandedSample.uptimeText, '1 d 1 h 1 min 1.001 s');
assert.equal(expandedSample.samples[0].outputText, 'discarded, ACL');
assert.equal(expandedSample.recordSummaries[4],
  'next hop 198.51.100.1, AS 64512, source AS 64513, peer AS 64514, path sequence [64512 64513]; set [64520], communities 0x0001F400 0x0001F401, localpref 100');
assert.equal(expandedSample.recordSummaries[5],
  'server at destination, host "example.com", request-line "GET /status HTTP/1.1"');
assert.deepEqual(expandedSample.notes, []);

const mixedSample = run(C.EXAMPLES.mixed);
assert.equal(mixedSample.headline, '2 samples from 2001:db8::1');
assert.deepEqual(mixedSample.sampleTypes, ['Flow sample', 'Counter sample']);
assert.equal(mixedSample.recordSummaries[1], 'ICMPv6 (58), [2001:db8::1] → [2001:db8::2], flags none, priority 5, 1500 bytes');
assert.equal(mixedSample.recordSummaries[2], 'src user "alice" (UTF-8), dst user "bob" (UTF-8)');
assert.equal(mixedSample.recordSummaries[3], 'stripped stack 0x88A8/0x600A, 0x8100/0x000A');
assert.equal(mixedSample.recordSummaries[4], '4 bytes, contents not decoded');
assert.equal(mixedSample.samples[0].outputText, 'no output interface (packet terminated at the device)');
assert.equal(mixedSample.recordSummaries[7], '80 bytes, 14 counters not decoded');
assert.deepEqual(mixedSample.notes, []);

const unknownSample = run(C.EXAMPLES.unknown);
assert.equal(unknownSample.agentText, '192.0.2.1');
assert.equal(unknownSample.headline, '2 samples from 192.0.2.1');
assert.deepEqual(unknownSample.sampleTypes, ['Enterprise 16 format 7', 'Expanded flow sample']);
assert.equal(unknownSample.notes.length, 2, 'the empty flow sample and the input discard format are both flagged');
assert.equal(unknownSample.notes[0], 'Sample 1 (Expanded flow sample) has no records; the sFlow v5 spec expects packet header information in every flow sample.');
assert.equal(unknownSample.notes[1], 'Sample 1 input interface uses format 1, which the sFlow v5 spec defines only for an output interface.');
assert.equal(unknownSample.samples[1].inputText, 'discarded, host unreachable');
assert.equal(unknownSample.samples[1].outputText, '3 output interfaces');

// ---- An independent XDR writer in this realm ----
const bytes32 = (value) => [(value / 0x1000000) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
const bytes64 = (value) => [...bytes32(Math.floor(value / 0x100000000)), ...bytes32(value >>> 0)];
const xdrOpaque = (bytes) => {
  const out = [...bytes32(bytes.length), ...bytes];
  while (out.length % 4) out.push(0);
  return out;
};
const xdrAddr = (type, payload = []) => [...bytes32(type), ...payload];
const flowRec = (format, body) => [...bytes32(format), ...xdrOpaque(body)];
const counterRec = (format, body) => [...bytes32(format), ...xdrOpaque(body)];
const sampleRec = (type, body) => [...bytes32(type), ...xdrOpaque(body)];
const datagram = (agentType, agentBytes, subAgent, seq, uptime, samples) => [
  ...bytes32(5), ...xdrAddr(agentType, agentBytes), ...bytes32(subAgent), ...bytes32(seq), ...bytes32(uptime),
  ...bytes32(samples.length), ...samples.flat()
];
const hexOf = (bytes) => bytes.map((b) => b.toString(16).padStart(2, '0')).join(' ');

// Build a datagram from scratch and assert the decoded fields, not the page's own helpers.
const headerBody = [
  ...bytes32(1), ...bytes32(64), ...bytes32(4), ...xdrOpaque([0x66, 0x77, 0x88, 0x99, 0xaa, 0xbb, 0x00, 0x11, 0x22, 0x33, 0x44, 0x55, 0x08, 0x00, 0x45, 0x00])
];
const switchBody = [
  ...bytes32(7), ...bytes32(2), ...bytes32(1024), ...bytes32(1048576), ...bytes32(0), ...bytes32(2), ...bytes32(5),
  ...bytes32(2),
  ...flowRec(1, headerBody),
  ...flowRec(1001, [...bytes32(10), ...bytes32(3), ...bytes32(20), ...bytes32(0)])
];
const freshSwitch = datagram(1, [192, 0, 2, 10], 0, 42, 1234567, [sampleRec(1, switchBody)]);
const freshResult = run(hexOf(freshSwitch));
assert.equal(freshResult.headline, '1 sample from 192.0.2.10');
assert.equal(freshResult.recordSummaries[0], 'Ethernet, frame 64 bytes, 16 header bytes sampled, 4 stripped; Ethernet 00:11:22:33:44:55 → 66:77:88:99:aa:bb / IPv4 header truncated (2 of 20 bytes)');

// A counter sample with an ifSpeed above 2^32 keeps the 64-bit value exact.
const highSpeed = [
  ...bytes32(1), ...bytes32(6), ...bytes64(10000000000), ...bytes32(1), ...bytes32(3),
  ...bytes32(0xffffffff), ...bytes32(0xffffffff), ...bytes32(1), ...bytes32(0), ...bytes32(0), ...bytes32(0), ...bytes32(0), ...bytes32(0),
  ...bytes64(0), ...bytes32(0), ...bytes32(0), ...bytes32(0), ...bytes32(0), ...bytes32(0), ...bytes32(0)
];
const bigCounters = datagram(2, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff, 192, 0, 2, 55], 4, 1, 0,
  [sampleRec(2, [...bytes32(1), ...bytes32(2), ...bytes32(1), ...counterRec(1, highSpeed)])]);
const bigResult = run(hexOf(bigCounters));
assert.equal(bigResult.agentText, '::ffff:192.0.2.55');
assert.equal(bigResult.recordSummaries[0],
  'ifIndex 1, ifType 6 (ethernetCsmacd), speed 10000000000 bit/s, full-duplex, admin up, oper up, in 18446744073709551615 octets / 1 packets / 0 errors, out 0 octets / 0 packets / 0 discards');

// A processor record with -1 percentages renders unknown, not a negative percentage.
const procBody = [...bytes32(0xffffffff), ...bytes32(150), ...bytes32(0x80000000), ...bytes64(8), ...bytes64(4)];
const procResult = run(hexOf(datagram(1, [192, 0, 2, 1], 0, 1, 0,
  [sampleRec(2, [...bytes32(1), ...bytes32(1), ...bytes32(1), ...counterRec(1001, procBody)])])));
assert.equal(procResult.recordSummaries[0], '5s unknown, 1m 1.50%, 5m unknown, memory 8 total / 4 free');

// ---- Byte-length and padding refusals that need a long input ----
assert.equal(failure(new Array(8193).fill('00').join(' ')), 'Paste at most 8192 bytes.');
const padRefusal = '00 00 00 05 00 00 00 01 C0 00 02 01 00 00 00 00 00 00 00 01 00 00 00 00 00 00 00 01 00 00 00 01 00 00 00 05 01 02 03 04 05';
assert.equal(failure(padRefusal), 'Datagram: sample 0 data padding needs 3 bytes at byte 41 but only 0 remain.');

// ---- Page contract ----
assert.match(html, /<label[^>]*\bfor="sflow-example"/);
assert.match(html, /<label[^>]*\bfor="sflow-hex"/);
assert.match(html, /role="alert"/);
assert.match(html, /aria-live="polite"/);
assert.match(html, /min-height:46px/);
assert.match(html, /color:var\(--on-accent,#fff\)/);
assert.match(html, /table\.rec\{display:table/);
assert.match(html, /@media \(max-width:560px\)/);
assert.match(html, /class="note"/);
assert.ok(!/\son(?:click|input|change|submit|load|keydown)\s*=/i.test(html), 'no inline event handlers');
assert.ok(!/<script[^>]+src=["'][^"']*(?:cdn|googleapis|unpkg)/i.test(html), 'no CDN script');
assert.ok(!/https?:\/\//.test(html), 'the page carries no off-site URL');
const inline = html.slice(html.indexOf(startMarker));
assert.ok(!/fetch\(|XMLHttpRequest|localStorage/.test(inline), 'the page script makes no network call');
assert.ok(html.includes('els.hex.value = C.EXAMPLES.switch;'), 'the shipped example is loaded on start');
const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'no duplicate element ids');
const requested = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requested.length >= 8, 'the page looks up its controls');
for (const id of requested) assert.ok(ids.includes(id), 'requested id exists in markup: ' + id);

console.log('sflow datagram decoder: 37 catalog cases (9 golden, 7 boundary, 21 refusals), ' + checked +
  ' field expectations, RFC 5952 vectors, 64-bit counters, independent writer and page contract pass');
