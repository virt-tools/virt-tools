/* DHCPv4 message decoder: the RFC 2131 header layout, the magic cookie, the
   option TLV rules, the IANA option and message-type names, the overload and
   relay sub-option handling, an independently built random sweep, the catalog
   replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'dhcp-message-decoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* dhcp-message-core:start */';
const endMarker = '/* dhcp-message-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn DhcpMessageCore;\n})', { filename: 'dhcp-core.js' })();

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (text) => plain(C.decode(text));
const failure = (text) => {
  try { run(text); } catch (error) { return error.message; }
  return null;
};
const hexstr = (bytes) => bytes.map((b) => (b < 16 ? '0' : '') + b.toString(16)).join(' ');
const bytesOf = (hex) => hex.trim().split(/\s+/).map((token) => parseInt(token, 16));

// ---- An independent builder and reader written from RFC 2131's figure 1 and
// RFC 2132's option format: fixed offsets, big-endian fields, a pad byte of 0
// and an end byte of 255.
const MAC = [0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0xff];
const ip = (text) => text.split('.').map(Number);
const option = (code, value) => {
  const body = typeof value === 'string' ? Array.from(value, (c) => c.charCodeAt(0))
    : typeof value === 'number' ? [value] : value;
  return [code, body.length].concat(body);
};
const flatten = (list) => list.reduce((all, item) => all.concat(Array.isArray(item) ? flatten(item) : [item]), []);
const build = ({
  op = 1, htype = 1, hlen = 6, hops = 0, xid = 0x3d1d2f0a, secs = 0, flags = 0,
  ciaddr = '0.0.0.0', yiaddr = '0.0.0.0', siaddr = '0.0.0.0', giaddr = '0.0.0.0',
  chaddr = MAC, sname = [], file = [], options = [], cookie = [99, 130, 83, 99],
} = {}) => {
  const fixed = [op, htype, hlen, hops,
    (xid >>> 24) & 0xff, (xid >>> 16) & 0xff, (xid >>> 8) & 0xff, xid & 0xff,
    (secs >> 8) & 0xff, secs & 0xff, (flags >> 8) & 0xff, flags & 0xff]
    .concat(ip(ciaddr), ip(yiaddr), ip(siaddr), ip(giaddr));
  const hardware = chaddr.slice(0, 16);
  while (hardware.length < 16) hardware.push(0);
  const name = flatten(sname).slice(0, 64);
  while (name.length < 64) name.push(0);
  const boot = flatten(file).slice(0, 128);
  while (boot.length < 128) boot.push(0);
  assert.equal(fixed.length + hardware.length + name.length + boot.length, 236);
  const body = fixed.concat(hardware, name, boot, cookie);
  for (const item of options) body.push(...item);
  return body;
};

const read = (bytes) => {
  assert.ok(bytes.length >= 240);
  const word = (at) => (bytes[at] << 8) | bytes[at + 1];
  const longs = (at) => ((bytes[at] * 16777216) + (bytes[at + 1] * 65536) + (bytes[at + 2] * 256) + bytes[at + 3]) >>> 0;
  const address = (at) => bytes.slice(at, at + 4).join('.');
  const hlen = bytes[2];
  const options = [];
  let at = 240;
  while (at < bytes.length) {
    if (bytes[at] === 0) { at += 1; continue; }
    if (bytes[at] === 255) break;
    const length = bytes[at + 1];
    assert.ok(at + 2 + length <= bytes.length, 'builder produced a short option');
    options.push({ code: bytes[at], length, value: bytes.slice(at + 2, at + 2 + length) });
    at += 2 + length;
  }
  return {
    op: bytes[0],
    hlen,
    hops: bytes[3],
    xidText: '0x' + ('00000000' + longs(4).toString(16)).slice(-8),
    secs: word(8),
    flags: word(10),
    ciaddr: address(12), yiaddr: address(16), siaddr: address(20), giaddr: address(24),
    clientText: hlen === 0 ? '(none)' : bytes[1] === 1 && hlen === 6
      ? bytes.slice(28, 34).map((b) => (b < 16 ? '0' : '') + b.toString(16)).join(':')
      : bytes.slice(28, 28 + hlen).map((b) => (b < 16 ? '0' : '') + b.toString(16)).join(' '),
    codes: options.map((one) => one.code),
    lengths: options.map((one) => one.length),
    messageType: (() => {
      const first = options.find((one) => one.code === 53 && one.length === 1);
      return first ? first.value[0] : null;
    })(),
    optionCount: options.length,
    byteLength: bytes.length,
    optionBytes: bytes.length - 240,
  };
};

// ---- Constants and the sample.
assert.equal(C.MIN_BYTES, 240, 'a DHCP message is 236 header bytes plus the 4-byte cookie');
assert.equal(C.HEADER_BYTES, 236, 'the fixed header ends at the cookie');
assert.equal(Object.keys(C.REGISTRY).length, 167, 'every registered option code is named');
assert.equal(Object.keys(C.MESSAGE_TYPES).length, 18, 'message types 1 to 18 are named');
assert.equal(C.MESSAGE_TYPES[1], 'DHCPDISCOVER');
assert.equal(C.MESSAGE_TYPES[2], 'DHCPOFFER');
assert.equal(C.MESSAGE_TYPES[5], 'DHCPACK');
assert.equal(C.MESSAGE_TYPES[6], 'DHCPNAK');
assert.equal(C.MESSAGE_TYPES[7], 'DHCPRELEASE');
assert.equal(C.MESSAGE_TYPES[8], 'DHCPINFORM');
assert.equal(C.MESSAGE_TYPES[18], 'DHCPTLS');
assert.equal(C.HARDWARE_TYPES[1], 'Ethernet (10Mb)');
assert.equal(C.HARDWARE_TYPES[6], 'IEEE 802 Networks');
assert.equal(C.REGISTRY[1], 'Subnet Mask');
assert.equal(C.REGISTRY[53], 'DHCP Msg Type');
assert.equal(C.REGISTRY[82], 'Relay Agent Information');
assert.equal(C.REGISTRY[121], 'Classless Static Route Option');
assert.equal(C.REGISTRY[200], undefined, 'option 200 is unassigned');

const sample = run(C.DEFAULT_HEX);
assert.equal(sample.messageTypeName, 'DHCPOFFER');
assert.equal(sample.op, 2);
assert.equal(sample.byteLength, 304);
assert.equal(sample.optionCount, 9);
assert.equal(sample.optionBytes, 64);
assert.deepEqual(sample.warnings, [], 'the sample is a well-formed offer');
assert.equal(sample.broadcast, true, 'the sample sets the broadcast flag');
assert.equal(sample.clientText, 'aa:bb:cc:dd:ee:ff');
assert.equal(sample.headline, 'DHCPOFFER, xid 3d1d2f0a');
assert.equal(sample.subline, 'server to client, 9 options, 304-byte message');

// ---- Independent sweep: 500 random messages, every structural field checked
// against the reader above.
let seed = 20261202;
const random = () => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x80000000;
};
const pick = (list) => list[Math.floor(random() * list.length)];
const POOL = [1, 3, 6, 12, 15, 26, 28, 42, 50, 51, 52, 53, 54, 55, 57, 58, 59, 60, 61, 66, 67, 82];
const SIZES = { 1: 4, 3: 4, 6: 8, 12: null, 15: null, 26: 2, 28: 4, 42: 4, 50: 4, 51: 4, 52: 1, 54: 4, 55: null, 57: 2, 58: 4, 59: 4, 60: null, 61: null, 66: null, 67: null, 82: null };
let swept = 0;
for (let round = 0; round < 500; round += 1) {
  const hlen = pick([0, 6, 6, 6, 8, 16]);
  const htype = pick([1, 1, 1, 6]);
  const hardware = Array.from({ length: 16 }, () => Math.floor(random() * 256));
  const options = [];
  if (random() < 0.9) options.push(option(53, 1 + Math.floor(random() * 18)));
  const count = Math.floor(random() * 6);
  const used = new Set([53]);
  for (let index = 0; index < count; index += 1) {
    const code = pick(POOL);
    if (used.has(code)) continue;
    used.add(code);
    const size = SIZES[code];
    let value;
    if (size === null) value = Array.from({ length: 1 + Math.floor(random() * 20) }, () => 0x41 + Math.floor(random() * 26));
    else if (size === 1) value = [pick([1, 2, 3])];
    else if (size === 2) value = [0x05, 0xdc];
    else if (size === 4) value = [Math.floor(random() * 256), 192, 0, 2];
    else value = [0];
    if (code === 61) value = [1].concat(hardware.slice(0, 6));
    if (code === 55) value = [1, 3, 6];
    if (code === 82) value = [1, 3, 0x41, 0x42, 0x43];
    options.push(option(code, value));
  }
  options.push(option(255, []));
  const bytes = build({
    op: pick([1, 2]), htype, hlen, hops: Math.floor(random() * 4),
    xid: Math.floor(random() * 4294967296), secs: Math.floor(random() * 900),
    flags: pick([0, 0x8000]),
    ciaddr: pick(['0.0.0.0', '10.0.0.1', '172.16.4.20']),
    yiaddr: pick(['0.0.0.0', '192.168.1.50']),
    siaddr: pick(['0.0.0.0', '192.168.1.1']),
    giaddr: pick(['0.0.0.0', '10.20.30.1']),
    chaddr: hardware, options,
  });
  const want = read(bytes);
  const got = run(hexstr(bytes));
  for (const key of ['op', 'hlen', 'hops', 'xidText', 'secs', 'flags', 'ciaddr', 'yiaddr', 'siaddr', 'giaddr',
    'clientText', 'messageType', 'optionCount', 'byteLength', 'optionBytes']) {
    assert.equal(got[key], want[key], 'round ' + round + ' field ' + key);
  }
  assert.deepEqual(got.options.map((one) => one.code), want.codes, 'round ' + round + ' option codes');
  assert.deepEqual(got.options.map((one) => one.length), want.lengths, 'round ' + round + ' option lengths');
  swept += got.options.length;
}

// ---- Durations and value formatting.
const withOptions = (options, extra = {}) => hexstr(build({ options: options.concat([option(255, [])]), ...extra }));
const lease = run(withOptions([option(53, 5), option(51, [0x00, 0x00, 0x0e, 0x10]), option(58, [0x00, 0x00, 0x07, 0x08]), option(59, [0x00, 0x00, 0x0a, 0x8c])], { op: 2 }));
assert.equal(lease.options[1].valueText, '3600 s (1 hour)');
assert.equal(lease.options[2].valueText, '1800 s (30 minutes)');
assert.equal(lease.options[3].valueText, '2700 s (45 minutes)');
assert.equal(run(withOptions([option(51, [0xff, 0xff, 0xff, 0xff])], { op: 2 })).options[0].valueText,
  '4294967295 s (infinite lease)', 'RFC 2132 section 9.2 infinite lease');
assert.equal(run(withOptions([option(51, [0x00, 0x01, 0x51, 0x80])], { op: 2 })).options[0].valueText,
  '86400 s (1 day)');
assert.equal(run(withOptions([option(51, [0x00, 0x00, 0x00, 0x5a])], { op: 2 })).options[0].valueText,
  '90 s (1 minute 30 seconds)');
assert.equal(run(withOptions([option(51, [0, 0, 0, 0])], { op: 2 })).options[0].valueText, '0 s');

// Address lists, booleans, parameter lists and the client identifier.
const rich = run(withOptions([
  option(53, 1), option(3, ip('192.168.1.1').concat(ip('192.168.1.2'))), option(6, ip('1.1.1.1')),
  option(19, 1), option(46, 8), option(55, [1, 3, 121, 200]),
  option(61, [1].concat(MAC)), option(12, 'alpha'), option(60, 'PXEClient:Arch:00000'),
]));
assert.equal(rich.options[1].valueText, '192.168.1.1, 192.168.1.2');
assert.equal(rich.options[2].valueText, '1.1.1.1');
assert.equal(rich.options[3].valueText, '1 - true');
assert.equal(rich.options[4].valueText, '8 - H-node (hybrid)');
assert.equal(rich.options[5].valueText, '1 Subnet Mask, 3 Router, 121 Classless Static Route Option, 200 unassigned');
assert.equal(rich.options[6].valueText, 'type 1 (Ethernet), aa:bb:cc:dd:ee:ff');
assert.equal(rich.options[7].valueText, 'alpha');
assert.equal(rich.options[8].valueText, 'PXEClient:Arch:00000');

// A text option with a non-printable byte falls back to hex and warns.
const binary = run(withOptions([option(12, [0x41, 0x00, 0x42])]));
assert.equal(binary.options[0].valueText, '41 00 42');
assert.ok(binary.warnings.some((line) => /outside printable ASCII/.test(line)));

// ---- Overload: option 52 in the 'file' field, plus its own options.
const overloaded = run(hexstr(build({
  op: 2,
  options: [option(53, 2), option(52, 1), option(255, [])],
  file: [option(67, 'pxelinux.0'), option(66, '10.0.0.5'), option(255, [])],
})));
assert.equal(overloaded.optionCount, 4, 'two main options and two overloaded options');
assert.equal(overloaded.options[2].source, 'overloaded file');
assert.equal(overloaded.options[2].valueText, 'pxelinux.0');
assert.equal(overloaded.options[3].source, 'overloaded file');
assert.equal(overloaded.options[3].valueText, '10.0.0.5');
assert.ok(/2 from overloaded fields/.test(overloaded.subline));

// Option 52 naming the sname field, value 3 naming both.
const both = run(hexstr(build({
  op: 2,
  options: [option(53, 2), option(52, 3), option(255, [])],
  sname: [option(12, 'srv-a'), option(255, [])],
  file: [option(67, 'boot.img'), option(255, [])],
})));
assert.equal(both.optionCount, 4);
assert.equal(both.options[2].source, 'overloaded file');
assert.equal(both.options[3].source, 'overloaded sname');
assert.equal(both.options[3].valueText, 'srv-a');

// ---- Relay agent information: circuit and remote identifiers.
const relay = run(withOptions([option(53, 3), option(82, [1, 7].concat(Array.from('Gi1/0/4', (c) => c.charCodeAt(0)), [2, 6, 0, 0x11, 0x22, 0x33, 0x44, 0x55]))],
  { hops: 1, giaddr: '10.20.30.1' }));
assert.equal(relay.options[1].valueText, '2 sub-options: Agent Circuit ID = Gi1/0/4, Agent Remote ID = 00 11 22 33 44 55');
assert.ok(relay.notes.some((line) => /relay agent at giaddr 10\.20\.30\.1/.test(line)));
assert.ok(relay.notes.some((line) => /1 relay agent/.test(line)));

// A malformed option 82 warns instead of throwing.
const badRelay = run(withOptions([option(53, 3), option(82, [1, 9, 0x41])]));
assert.ok(/malformed sub-option/.test(badRelay.options[1].valueText));
assert.ok(badRelay.warnings.some((line) => /Relay Agent Information/.test(line)));

// ---- Consistency warnings.
const noType = run(withOptions([option(12, 'host')]));
assert.equal(noType.messageType, null);
assert.equal(noType.messageText, 'No message type (53)');
assert.ok(noType.warnings.some((line) => /No DHCP Message Type/.test(line)));

const twoTypes = run(withOptions([option(53, 1), option(53, 5)]));
assert.equal(twoTypes.messageType, 1, 'the first message type is used');
assert.ok(twoTypes.warnings.some((line) => /More than one DHCP Message Type/.test(line)));

const wrongOp = run(withOptions([option(53, 5)]));
assert.ok(wrongOp.warnings.some((line) => /BOOTREQUEST.*DHCPACK/.test(line)));

const reserved = run(withOptions([option(53, 1)], { flags: 0x0001 }));
assert.ok(reserved.warnings.some((line) => /every bit except the broadcast bit/.test(line)));

const noEnd = run(hexstr(build({ options: [option(53, 1)] })));
assert.ok(noEnd.notes.some((line) => /no End option/.test(line)));

const noT1 = run(withOptions([option(53, 5), option(51, [0, 0, 0x0e, 0x10])], { op: 2 }));
assert.ok(noT1.notes.some((line) => /0\.5 and 0\.875/.test(line)));

// ---- Refusals.
assert.equal(failure(''), 'Paste the hex bytes of a DHCP message, such as 02 01 06 00 3d 1d 2f 0a.');
assert.equal(failure('  \n\t '), 'Paste the hex bytes of a DHCP message, such as 02 01 06 00 3d 1d 2f 0a.');
assert.equal(failure('02 01 06 00 zz 00'), '"zz" is not a hex byte.');
assert.equal(failure('02 01 06 0'), '"0" has an odd number of hex digits.');
assert.equal(failure('0xzz: 02 01 06 00'), 'The offset label "0xzz:" is not hex.');
assert.equal(failure(hexstr(build({ options: [option(53, 1)] }).slice(0, 239))),
  'A DHCP message is at least 240 bytes; 239 were pasted.');
const badCookie = build({ options: [option(53, 1), option(255, [])] });
badCookie[236] = 1;
assert.ok(/magic cookie \(63 82 53 63\)/.test(failure(hexstr(badCookie))));
assert.equal(failure(hexstr(build({ hlen: 17, options: [option(53, 1), option(255, [])] }))),
  'The hardware address length is 17 bytes; chaddr holds at most 16.');
assert.equal(failure(hexstr(build({ options: [option(53, 1), [3, 20, 0, 0, 0, 0], option(255, [])] }))),
  'Option 3 at byte 243 runs 22 bytes, past the end of the 251-byte message.');
assert.equal(failure(hexstr(build({ options: [option(53, 1), [0x41]] }))),
  'A single byte at offset 243 cannot form an option.');

// A 240-byte message still decodes: no options, and a warning about the missing type.
const bare = run(hexstr(build({ xid: 0, options: [] })));
assert.equal(bare.byteLength, 240);
assert.equal(bare.optionCount, 0);
assert.ok(bare.warnings.some((line) => /No DHCP Message Type/.test(line)));

// ---- Catalog record and its cases agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'DHCP Message Decoder');
assert.equal(record.category, 'Networking');
assert.equal(record.subcategory, 'Reference');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.ok(record.method.includes('RFC 2131'), 'method names the message layout');
assert.ok(record.method.includes('RFC 2132'), 'method names the option format');
assert.ok(record.method.includes('RFC 3046'), 'method names the relay sub-options');
assert.ok(record.method.includes('IANA'), 'method names the registries');
assert.ok(record.method.includes('browser'), 'method documents local execution');
assert.equal(record.sources.length, 6, 'six sources are cited');
assert.ok(record.sources.every((source) => /^https:\/\/www\.(rfc-editor\.org|iana\.org)\//.test(source.url)),
  'sources are the RFC editor and IANA');

const kinds = (kind) => record.testCases.filter((one) => one.kind === kind).length;
assert.equal(record.testCases.length, 28, 'catalog case count');
assert.equal(kinds('golden'), 10, 'ten golden cases');
assert.equal(kinds('boundary'), 8, 'eight boundary cases');
assert.equal(kinds('validation'), 10, 'ten validation cases');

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
    if (key === 'options') {
      const have = actual.options.map((one) => ({ code: one.code, name: one.name, length: one.length, valueText: one.valueText }));
      assert.deepEqual(have, expected, testCase.name + ' options');
    } else {
      assert.equal(actual[key], expected, testCase.name + ' ' + key);
    }
    checked += 1;
  }
}

// Slug, name and aliases are unique across every record.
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
for (const tag of ['networking', 'dhcp', 'bootp', 'packet-analysis', 'wire-format']) {
  assert.ok(record.tags.includes(tag), 'tag present: ' + tag);
}
assert.equal(catalog.tools.length, 2834, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2573, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Networking').length, 70, 'Networking count');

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
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('dhcp message decoder: RFC 2131 layout, ' + Object.keys(C.REGISTRY).length + ' option names, '
  + swept + ' swept options, ' + record.testCases.length + ' catalog cases, ' + checked + ' replayed fields and the page contract pass');
