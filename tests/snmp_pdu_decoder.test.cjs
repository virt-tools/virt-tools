/* SNMP PDU decoder: BER framing rules, the v1 and v2c message wrappers, every
   PDU layout, the SMIv2 value types, the catalog replay, an independent BER
   writer in this suite and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'snmp-pdu-decoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* snmp-pdu-core:start */';
const endMarker = '/* snmp-pdu-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = SnmpPduCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'SNMP PDU Decoder');
assert.equal(record.category, 'IT & Networking');
assert.equal(record.subcategory, 'Packet analysis');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.added, '2026-12-21T04:54:00Z');
assert.ok(record.tags.includes('snmp') && record.tags.includes('pdu') && record.tags.includes('network'), 'tags name the domain');
for (const tag of ['it-&-networking', 'snmpv2c', 'ber', 'wire-format', 'packet-analysis']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
assert.ok(record.aliases.length >= 8, 'aliases cover the search spellings');
assert.ok(record.method.includes('ITU-T X.690') && record.method.includes('RFC 3416'), 'method names the standards');
assert.ok(record.method.includes('RFC 1157') && record.method.includes('RFC 2578'), 'method names the v1 trap and SMIv2 definitions');
assert.ok(record.method.includes('browser'), 'method documents local execution');
assert.ok(record.guidance.length > 200 && record.guidance.length < 600, 'guidance is a short banner');
assert.ok(record.guidance.includes('SNMPv3') && record.guidance.includes('community string'), 'guidance states the v3 and community limits');
assert.equal(record.sources.length, 6, 'six sources are cited');
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url)), 'sources carry https URLs');
for (const fragment of ['rfc3416', 'rfc1157', 'rfc1901', 'rfc2578', 'rfc3417', 'T-REC-X.690']) {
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
assert.equal(catalog.tools.length, 3156, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2894, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'IT & Networking').length, 84, 'IT & Networking count');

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
assert.equal(C.MAX_VARBINDS, 256);
assert.equal(C.MAX_OID_ARCS, 128);
assert.equal(C.MAX_TEXT, 160);
assert.equal(Object.keys(C.VERSION_NAMES).length, 2);
assert.equal(C.VERSION_NAMES[0], 'SNMPv1');
assert.equal(C.VERSION_NAMES[1], 'SNMPv2c');
assert.equal(Object.keys(C.PDU_NAMES).length, 9);
assert.equal(C.PDU_NAMES[160], 'GetRequest');
assert.equal(C.PDU_NAMES[164], 'Trap-PDU');
assert.equal(C.PDU_NAMES[165], 'GetBulkRequest');
assert.equal(C.PDU_NAMES[167], 'SNMPv2-Trap');
assert.equal(C.PDU_NAMES[168], 'Report');
assert.equal(C.ERROR_STATUS.length, 19);
assert.equal(C.ERROR_STATUS[0], 'noError');
assert.equal(C.ERROR_STATUS[5], 'genErr');
assert.equal(C.ERROR_STATUS[18], 'inconsistentName');
assert.equal(C.GENERIC_TRAPS.length, 7);
assert.equal(C.GENERIC_TRAPS[0], 'coldStart');
assert.equal(C.GENERIC_TRAPS[6], 'enterpriseSpecific');
assert.equal(Object.keys(C.TYPE_LABELS).length, 13);
assert.equal(C.TYPE_LABELS[0x41], 'Counter32');
assert.equal(C.TYPE_LABELS[0x46], 'Counter64');
assert.equal(C.TYPE_LABELS[0x82], 'endOfMibView');
assert.equal(C.ticksText(0), '0 (0.00 s)');
assert.equal(C.ticksText(5), '5 (0.05 s)');
assert.equal(C.ticksText(123456), '123456 (1234.56 s)');
assert.equal(C.ticksText(4294967295), '4294967295 (42949672.95 s)');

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
assert.equal(record.testCases.length, 76, 'catalog case count');
assert.equal(kinds.golden, 16, 'sixteen golden cases');
assert.equal(kinds.boundary, 12, 'twelve boundary cases');
assert.equal(kinds.validation, 48, 'forty-eight validation cases');
assert.ok(checked > 600, 'the catalog replays hundreds of field expectations');

// ---- The shipped examples decode cleanly ----
assert.equal(Object.keys(C.EXAMPLES).length, 5, 'five shipped examples');
const request = run(C.EXAMPLES.getRequest);
assert.equal(request.headline, 'GetRequest');
assert.equal(request.subline, 'SNMPv2c, community "public", request-id 1001, error-status noError, 3 variable bindings, 69 bytes');
assert.equal(request.errorStatusName, 'noError');
assert.deepEqual(request.varBinds.map((bind) => bind.oid), ['1.3.6.1.2.1.1.1.0', '1.3.6.1.2.1.1.3.0', '1.3.6.1.2.1.1.5.0']);
assert.deepEqual(request.varBinds.map((bind) => bind.valueText), ['NULL', 'NULL', 'NULL']);
assert.deepEqual(request.notes, []);

const response = run(C.EXAMPLES.response);
assert.equal(response.headline, 'Response');
assert.equal(response.byteLength, 224);
assert.equal(response.varBindCount, 9);
assert.deepEqual(response.varBinds.map((bind) => bind.typeLabel),
  ['OCTET STRING', 'TimeTicks', 'OBJECT IDENTIFIER', 'Counter32', 'Gauge32', 'IpAddress', 'Counter64', 'Opaque', 'noSuchObject']);
assert.deepEqual(response.varBinds.map((bind) => bind.valueText),
  ['"Cisco IOS XE Software"', '123456 (1234.56 s)', '1.3.6.1.4.1.9.1.1745', '4294967295', '1000000000', '192.0.2.1',
    '4294967296', '0x9f780441', 'no value']);
assert.equal(response.varBinds[6].typeHex, '0x46');
assert.deepEqual(response.notes, []);

const bulk = run(C.EXAMPLES.getBulk);
assert.equal(bulk.pduName, 'GetBulkRequest');
assert.equal(bulk.nonRepeaters, 1);
assert.equal(bulk.maxRepetitions, 10);
assert.equal(bulk.requestId, 2002);
assert.equal(bulk.errorStatus, null);
assert.equal(bulk.errorStatusName, null);
assert.deepEqual(bulk.notes, []);

const trap1 = run(C.EXAMPLES.trapV1);
assert.equal(trap1.versionName, 'SNMPv1');
assert.equal(trap1.pduName, 'Trap-PDU');
assert.equal(trap1.enterprise, '1.3.6.1.4.1.9');
assert.equal(trap1.agentAddress, '192.0.2.1');
assert.equal(trap1.genericTrap, 2);
assert.equal(trap1.genericTrapName, 'linkDown');
assert.equal(trap1.specificTrap, 0);
assert.equal(trap1.timeStamp, 123456);
assert.equal(trap1.timeStampText, '123456 (1234.56 s)');
assert.equal(trap1.requestId, null);
assert.equal(trap1.varBindCount, 3);
assert.deepEqual(trap1.notes, []);

const trap2 = run(C.EXAMPLES.trapV2);
assert.equal(trap2.pduName, 'SNMPv2-Trap');
assert.equal(trap2.requestId, 3003);
assert.equal(trap2.varBinds[1].valueText, '1.3.6.1.6.3.1.1.5.3');
assert.equal(trap2.varBinds[0].valueText, '98765 (987.65 s)');
assert.deepEqual(trap2.notes, []);

// ---- An independent BER writer in this realm ----
const lengthBytes = (n) => {
  if (n < 128) return [n];
  const bytes = [];
  let value = n;
  while (value > 0) { bytes.unshift(value & 255); value = Math.floor(value / 256); }
  return [0x80 | bytes.length, ...bytes];
};
const tlv = (tag, body) => [tag, ...lengthBytes(body.length), ...body];
const intBody = (value) => {
  let bytes = [];
  let x = BigInt(value);
  if (x >= 0n) {
    bytes = [Number(x & 255n)];
    x >>= 8n;
    while (x > 0n) { bytes.unshift(Number(x & 255n)); x >>= 8n; }
    if (bytes[0] & 0x80) bytes.unshift(0);
  } else {
    let n = 1;
    while (x < -(1n << BigInt(8 * n - 1))) n += 1;
    let y = (1n << BigInt(8 * n)) + x;
    for (let i = 0; i < n; i += 1) { bytes.unshift(Number(y & 255n)); y >>= 8n; }
  }
  return bytes;
};
const int = (value) => tlv(0x02, intBody(value));
const uint = (tag, value) => {
  let x = BigInt(value);
  const body = [Number(x & 255n)];
  x >>= 8n;
  while (x > 0n) { body.unshift(Number(x & 255n)); x >>= 8n; }
  if (body[0] & 0x80) body.unshift(0);
  return tlv(tag, body);
};
const oidBody = (dotted) => {
  const arcs = dotted.split('.').map(BigInt);
  const out = [];
  const push = (value) => {
    if (value === 0n) { out.push(0); return; }
    const groups = [];
    let x = value;
    while (x > 0n) { groups.unshift(Number(x & 127n)); x >>= 7n; }
    groups.forEach((group, index) => out.push(group | (index < groups.length - 1 ? 128 : 0)));
  };
  push(arcs[0] * 40n + arcs[1]);
  for (let i = 2; i < arcs.length; i += 1) push(arcs[i]);
  return out;
};
const oid = (dotted) => tlv(0x06, oidBody(dotted));
const octet = (text) => tlv(0x04, [...Buffer.from(text, 'utf8')]);
const varbind = (name, value) => tlv(0x30, [...oid(name), ...value]);
const varbindList = (binds) => tlv(0x30, binds.flat());
const message = (version, community, pdu) => tlv(0x30, [...int(version), ...octet(community), ...pdu]);
const pdu = (tag, id, second, third, binds) => tlv(tag, [...int(id), ...int(second), ...int(third), ...varbindList(binds)]);
const hexOf = (bytes) => bytes.map((byte) => byte.toString(16).padStart(2, '0')).join(' ');

const fresh = run(hexOf(message(1, 'ops', pdu(0xa2, 77, 0, 0, [
  varbind('1.3.6.1.2.1.1.3.0', uint(0x43, 250)),
  varbind('1.3.6.1.2.1.4.20.1.1.10.0.0.1', tlv(0x40, [10, 0, 0, 1])),
  varbind('1.3.6.1.2.1.31.1.1.1.6.9', uint(0x46, 18446744073709551615n)),
  varbind('1.3.6.1.2.1.1.4.0', tlv(0x04, [0x00, 0xff])),
]))));
assert.equal(fresh.community, '"ops"');
assert.equal(fresh.requestId, 77);
assert.equal(fresh.varBinds[0].valueText, '250 (2.50 s)');
assert.equal(fresh.varBinds[1].valueText, '10.0.0.1');
assert.equal(fresh.varBinds[2].typeLabel, 'Counter64');
assert.equal(fresh.varBinds[2].valueText, '18446744073709551615');
assert.equal(fresh.varBinds[3].valueText, '0x00ff');

const freshTrap = run(hexOf(message(0, 'public', tlv(0xa4, [
  ...oid('1.3.6.1.4.1.8072'), ...tlv(0x40, [198, 51, 100, 7]), ...int(4), ...int(0), ...uint(0x43, 250),
  ...varbindList([varbind('1.3.6.1.2.1.2.2.1.1.3', int(3))]),
]))));
assert.equal(freshTrap.genericTrapName, 'authenticationFailure');
assert.equal(freshTrap.agentAddress, '198.51.100.7');
assert.equal(freshTrap.specificTrap, 0);
assert.equal(freshTrap.timeStamp, 250);
assert.equal(freshTrap.varBinds[0].valueText, '3');

// A GetBulkRequest built here uses non-repeaters and max-repetitions.
const freshBulk = run(hexOf(message(1, 'public', pdu(0xa5, 9, 2, 25, [
  varbind('1.3.6.1.2.1.2.2.1.2.1', tlv(0x05, [])),
]))));
assert.equal(freshBulk.nonRepeaters, 2);
assert.equal(freshBulk.maxRepetitions, 25);
assert.equal(freshBulk.errorStatusName, null);

// ---- Byte-length, binding-count and display limits that need long inputs ----
assert.equal(failure(new Array(8193).fill('00').join(' ')), 'Paste at most 8192 bytes.');
const manyBinds = [];
for (let i = 0; i < 257; i += 1) manyBinds.push(varbind('1.3.6.1.4.1', tlv(0x05, [])));
assert.equal(failure(hexOf(message(1, 'public', pdu(0xa2, 1, 0, 0, manyBinds)))),
  'The variable-bindings list has more than 256 entries.');
const longText = 'x'.repeat(200);
const clipped = run(hexOf(message(1, 'public', pdu(0xa2, 1, 0, 0, [
  varbind('1.3.6.1.2.1.1.4.0', octet(longText)),
  varbind('1.3.6.1.2.1.1.5.0', tlv(0x04, new Array(80).fill(0xab))),
]))));
assert.equal(clipped.varBinds[0].valueText.length, 160, 'a long printable string is clipped with quotes');
assert.ok(clipped.varBinds[0].valueText.startsWith('"xxx') && clipped.varBinds[0].valueText.endsWith('..."'));
assert.equal(clipped.varBinds[1].valueText.length, 145, 'a long binary string is clipped after 70 octets');
assert.ok(clipped.varBinds[1].valueText.startsWith('0xabab') && clipped.varBinds[1].valueText.endsWith('...'));

// Offset labels and colon-separated hex parse the same message.
const exampleHex = C.EXAMPLES.getRequest;
assert.equal(run('0000: ' + exampleHex).headline, 'GetRequest');
assert.equal(run(exampleHex.replace(/ /g, ':')).byteLength, 69);

// ---- Page contract ----
assert.match(html, /<label[^>]*\bfor="example"/);
assert.match(html, /<label[^>]*\bfor="hex"/);
assert.match(html, /role="alert"/);
assert.match(html, /aria-live="polite"/);
assert.match(html, /min-height:44px/);
assert.match(html, /color:var\(--on-accent,#fff\)/);
assert.match(html, /table\.ref\{display:table/);
assert.match(html, /@media \(max-width:600px\)/);
assert.match(html, /\[hidden\]\{display:none !important\}/);
assert.match(html, /class="note"/);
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
assert.ok(requested.length >= 7, 'the page looks up its controls');
for (const id of requested) assert.ok(ids.includes(id), 'requested id exists in markup: ' + id);

console.log('snmp pdu decoder: 76 catalog cases (16 golden, 12 boundary, 48 refusals), ' + checked +
  ' field expectations, independent BER writer, limits and page contract pass');
