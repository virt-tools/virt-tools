/* NTP packet decoder: the RFC 5905 figure 8 header layout, the NTP timestamp
   and short formats, the reference ID rules and kiss codes, an independently
   built random sweep, the catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'ntp-packet-decoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* ntp-packet-core:start */');
const end = html.indexOf('/* ntp-packet-core:end */');
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + '/* ntp-packet-core:end */'.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn NtpPacketCore;\n})', { filename: 'ntp-core.js' })();

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (text) => plain(C.decode(text));
const failure = (text) => {
  try { run(text); } catch (error) { return error.message; }
  return null;
};
const hexstr = (bytes) => bytes.map((b) => (b < 16 ? '0' : '') + b.toString(16).toUpperCase()).join(' ');

// ---- An independent builder and reader written from RFC 5905 figure 8,
// figure 3 and the field descriptions in section 7.3.
const u32 = (bytes, at) => ((bytes[at] * 16777216) + (bytes[at + 1] * 65536) + (bytes[at + 2] * 256) + bytes[at + 3]) >>> 0;
const s32 = (bytes, at) => {
  const value = u32(bytes, at);
  return value >= 2147483648 ? value - 4294967296 : value;
};
const put32 = (out, value) => {
  out.push((value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255);
};
const ascii = (text) => Array.from(text, (c) => c.charCodeAt(0));
const build = ({
  li = 0, version = 4, mode = 4, stratum = 2, poll = 6, precision = -20,
  rootDelayRaw = 256, rootDispRaw = 806, refid = [0xcb, 0x00, 0x71, 0x07],
  reference = [0, 0], origin = [0, 0], receive = [0, 0], transmit = [0, 0], extra = [],
} = {}) => {
  const out = [(li << 6) | (version << 3) | mode, stratum, poll & 255, precision & 255];
  put32(out, rootDelayRaw);
  put32(out, rootDispRaw);
  const code = refid.slice(0, 4);
  while (code.length < 4) code.push(0);
  out.push(...code);
  for (const stamp of [reference, origin, receive, transmit]) {
    put32(out, stamp[0]);
    put32(out, stamp[1]);
  }
  out.push(...extra);
  assert.ok(out.length >= 48);
  return out;
};

const KISS_LOCAL = {
  RATE: 'rate exceeded, the server asks the client to poll less often',
  DENY: 'access denied by the remote server',
};
const CLOCKS_LOCAL = {
  GPS: 'Global Position System',
  PPS: 'Generic pulse-per-second',
};
const stampText = (seconds, fraction) => {
  if (seconds === 0 && fraction === 0) return 'zero (not set)';
  const ms = Math.round(fraction / 4294967296 * 1000);
  const date = new Date(Date.UTC(1900, 0, 1) + seconds * 1000 + ms);
  const iso = date.toISOString();
  return iso.slice(0, 10) + ' ' + iso.slice(11, 23) + ' UTC';
};
const read = (bytes) => {
  assert.ok(bytes.length >= 48);
  const stratum = bytes[1];
  const refid = bytes.slice(12, 16);
  let refidKind;
  let refidText;
  if (stratum === 0 && refid.every((b) => b === 0)) {
    refidKind = 'none';
    refidText = '(none)';
  } else if (stratum === 0) {
    refidKind = 'kiss';
    const code = String.fromCharCode(...refid.filter((b, at) => at < 4 && b !== 0));
    refidText = code + ' - ' + (KISS_LOCAL[code] || (/^X/.test(code) ? 'unregistered experimental kiss code' : 'unregistered kiss code'));
  } else if (stratum === 1) {
    refidKind = 'clock';
    const code = String.fromCharCode(...refid.filter((b) => b !== 0));
    refidText = (code || '(empty)') + ' - ' + (CLOCKS_LOCAL[code] || (/^X/.test(code) ? 'unregistered experimental reference identifier' : 'unregistered reference clock code'));
  } else {
    refidKind = 'ipv4';
    refidText = refid.join('.') + ' (IPv4 address of the reference source)';
  }
  const stamps = [16, 24, 32, 40].map((at) => {
    const seconds = u32(bytes, at);
    const fraction = u32(bytes, at + 4);
    return {
      seconds,
      fractionHex: ('00000000' + fraction.toString(16)).slice(-8),
      fractionText: (fraction / 4294967296).toFixed(6),
      text: stampText(seconds, fraction),
    };
  });
  return {
    byteLength: bytes.length,
    extraBytes: bytes.length - 48,
    li: bytes[0] >> 6,
    version: (bytes[0] >> 3) & 7,
    mode: bytes[0] & 7,
    stratum,
    poll: bytes[2] >= 128 ? bytes[2] - 256 : bytes[2],
    precision: bytes[3] >= 128 ? bytes[3] - 256 : bytes[3],
    rootDelay: s32(bytes, 4) / 65536,
    rootDisp: u32(bytes, 8) / 65536,
    refidKind,
    refidText,
    stamps,
  };
};

// ---- Constants and the sample.
assert.equal(C.HEADER_BYTES, 48, 'the NTP header is twelve 32-bit words');
assert.equal(Object.keys(C.LEAP).length, 4, 'four leap indicator values');
assert.equal(Object.keys(C.MODES).length, 8, 'eight mode values');
assert.equal(Object.keys(C.KISS).length, 15, 'every IANA kiss code is named');
assert.equal(Object.keys(C.CLOCKS).length, 20, 'every IANA reference identifier is named');
assert.equal(C.KISS.RATE, 'rate exceeded, the server asks the client to poll less often');
assert.equal(C.KISS.RSTR, "access denied by the server's local policy");
assert.equal(C.CLOCKS.GPS, 'Global Position System');
assert.equal(C.CLOCKS.DFMA, undefined, 'unregistered codes stay unnamed');

const sample = run(html.match(/els\.hex\.value = "([^"]+)"\s*\n?\s*\+ "([^"]+)";/).slice(1, 3).join(''));
assert.equal(sample.headline, 'Server reply, stratum 2');
assert.equal(sample.subline, 'NTPv4, leap 0, 48 bytes');
assert.equal(sample.byteLength, 48);
assert.equal(sample.extraBytes, 0);
assert.equal(sample.version, 4);
assert.equal(sample.mode, 4);
assert.equal(sample.modeName, 'server');
assert.equal(sample.stratum, 2);
assert.equal(sample.stratumName, 'secondary server');
assert.equal(sample.poll, 6);
assert.equal(sample.pollText, '6 - 64 s (1 minute 4 seconds)');
assert.equal(sample.precision, -20);
assert.equal(sample.precisionText, '-20 - 2^-20 s = 953.674 ns');
assert.equal(sample.rootDelay, 0.00390625);
assert.equal(sample.rootDelayText, '0.003906 s (3.906 ms)');
assert.equal(sample.rootDisp, 806 / 65536);
assert.equal(sample.rootDispText, '0.012299 s (12.299 ms)');
assert.equal(sample.refidKind, 'ipv4');
assert.equal(sample.refidText, '203.0.113.7 (IPv4 address of the reference source)');
assert.equal(sample.reference.text, '2026-12-01 23:50:00.000 UTC');
assert.equal(sample.origin.text, '2026-12-02 00:00:00.100 UTC');
assert.equal(sample.receive.text, '2026-12-02 00:00:00.104 UTC');
assert.equal(sample.transmit.text, '2026-12-02 00:00:00.104 UTC');
assert.deepEqual(sample.warnings, [], 'the sample is a well-formed reply');
assert.deepEqual(sample.notes, []);

// ---- Independent sweep: 600 random packets, every structural field checked
// against the reader above.
let seed = 20261202;
const random = () => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x80000000;
};
const pick = (list) => list[Math.floor(random() * list.length)];
const int32 = () => Math.floor(random() * 4294967296);
let swept = 0;
for (let round = 0; round < 600; round += 1) {
  const stratum = pick([0, 1, 2, 3, 7, 15, 16, 200]);
  let refid;
  if (stratum === 0) refid = pick([[0, 0, 0, 0], ascii('RATE'), ascii('DENY'), ascii('XABC')]);
  else if (stratum === 1) refid = pick([ascii('GPS'), ascii('PPS'), ascii('FOO'), ascii('XQ'), [0, 0, 0, 0]]);
  else refid = [Math.floor(random() * 256), Math.floor(random() * 256), Math.floor(random() * 256), Math.floor(random() * 256)];
  const stamp = () => (random() < 0.25 ? [0, 0] : [int32(), int32()]);
  const bytes = build({
    li: Math.floor(random() * 4), version: Math.floor(random() * 8), mode: Math.floor(random() * 8),
    stratum, poll: pick([-6, 0, 4, 6, 10, 17, 18, 20]), precision: pick([-30, -20, -18, 0, 4]),
    rootDelayRaw: int32(), rootDispRaw: int32(), refid,
    reference: stamp(), origin: stamp(), receive: stamp(), transmit: stamp(),
    extra: Array.from({ length: pick([0, 0, 0, 4, 16, 20, 21]) }, () => Math.floor(random() * 256)),
  });
  const want = read(bytes);
  const got = run(hexstr(bytes));
  for (const key of ['byteLength', 'extraBytes', 'li', 'version', 'mode', 'stratum', 'poll', 'precision',
    'rootDelay', 'rootDisp', 'refidKind', 'refidText']) {
    assert.equal(got[key], want[key], 'round ' + round + ' field ' + key);
  }
  ['reference', 'origin', 'receive', 'transmit'].forEach((name, index) => {
    const actual = got[name];
    const expected = want.stamps[index];
    for (const key of ['seconds', 'fractionHex', 'fractionText', 'text']) {
      assert.equal(actual[key], expected[key], 'round ' + round + ' ' + name + '.' + key);
    }
    assert.equal(actual.zero, expected.seconds === 0 && actual.fractionHex === '00000000', 'round ' + round + ' ' + name + '.zero');
  });
  swept += 1;
}

// ---- Sign, exponent and reference ID formatting.
const withFields = (fields) => hexstr(build(fields));
assert.equal(run(withFields({ rootDelayRaw: 0x80000000 })).rootDelayText, '-32768.000000 s (-32768000.000 ms)');
assert.equal(run(withFields({ rootDelayRaw: 0x7fffffff })).rootDelayText, '32767.999985 s (32767999.985 ms)');
assert.equal(run(withFields({ rootDispRaw: 0xffffffff })).rootDispText, '65535.999985 s (65535999.985 ms)');
assert.equal(run(withFields({ poll: 0 })).pollText, '0 - 1 s (1 second)');
assert.equal(run(withFields({ poll: 17 })).pollText, '17 - 131072 s (1 day 12 hours 24 minutes 32 seconds)');
assert.equal(run(withFields({ poll: -6 })).pollText, '-6 - 15.625 ms');
assert.equal(run(withFields({ precision: -6 })).precisionText, '-6 - 2^-6 s = 15.625 ms');
assert.equal(run(withFields({ precision: 0 })).precisionText, '0 - 2^0 s = 1.000000 s');
assert.equal(run(withFields({ stratum: 1, refid: ascii('GPS') })).refidText, 'GPS - Global Position System');
assert.equal(run(withFields({ stratum: 1, refid: ascii('XQ') })).refidText, 'XQ - unregistered experimental reference identifier');
assert.equal(run(withFields({ stratum: 0, refid: ascii('RATE') })).refidText, 'RATE - rate exceeded, the server asks the client to poll less often');
assert.equal(run(withFields({ stratum: 0, refid: ascii('XABC') })).refidText, 'XABC - unregistered experimental kiss code');
assert.equal(run(withFields({ stratum: 0, refid: [0, 0, 0, 0] })).refidText, '(none)');
assert.equal(run(withFields({ stratum: 0, refid: ascii('ABCD') })).refidText, 'ABCD - unregistered kiss code');
assert.equal(run(withFields({ stratum: 2, refid: [10, 1, 2, 3] })).refidText, '10.1.2.3 (IPv4 address of the reference source)');

// ---- Timestamps: zero, the 1900 epoch, fractions and the rounding carry.
assert.equal(run(withFields({ transmit: [0, 0] })).transmit.text, 'zero (not set)');
assert.equal(run(withFields({ transmit: [1, 0] })).transmit.text, '1900-01-01 00:00:01.000 UTC');
assert.equal(run(withFields({ transmit: [0xeeb9de00, 0x80000000] })).transmit.fractionText, '0.500000');
const carry = run(withFields({ transmit: [3987201024, 0xffffffff] }));
assert.equal(carry.transmit.text, '2026-05-08 03:50:25.000 UTC', 'a full fraction plus a millisecond rounds up');
assert.equal(carry.transmit.fractionHex, 'ffffffff');
assert.equal(carry.transmit.fractionText, '1.000000');

// ---- Warnings and notes.
const warn = (fields) => run(withFields(fields)).warnings;
const notes = (fields) => run(withFields(fields)).notes;
assert.ok(warn({ version: 0 }).some((line) => /not a valid NTP version/.test(line)));
assert.ok(notes({ version: 5 }).some((line) => /RFC 5905 defines version 4/.test(line)));
assert.ok(warn({ li: 3 }).some((line) => /clock is unsynchronized/.test(line)));
assert.ok(notes({ li: 1 }).some((line) => /61 seconds/.test(line)));
assert.ok(notes({ li: 2 }).some((line) => /59 seconds/.test(line)));
assert.ok(warn({ mode: 0 }).some((line) => /Mode 0 is reserved/.test(line)));
assert.ok(warn({ mode: 6 }).some((line) => /NTP control message/.test(line)));
assert.ok(notes({ mode: 7 }).some((line) => /private use/.test(line)));
assert.ok(warn({ stratum: 16 }).some((line) => /unsynchronized/.test(line)));
assert.ok(warn({ stratum: 200 }).some((line) => /reserved range 17 to 255/.test(line)));
assert.ok(warn({ rootDelayRaw: -1 }).some((line) => /root delay is negative/.test(line)));
assert.ok(notes({ poll: 18 }).some((line) => /MAXPOLL 17/.test(line)));
assert.ok(notes({ poll: 3 }).some((line) => /MINPOLL 4/.test(line)));
assert.ok(notes({ precision: 2 }).some((line) => /no finer than 2\^2 s/.test(line)));
assert.ok(warn({ transmit: [0, 0] }).some((line) => /transmit timestamp is zero/.test(line)));
assert.ok(notes({ reference: [0, 0], transmit: [1, 0] }).some((line) => /reference timestamp is zero/.test(line)));
assert.ok(!notes({ reference: [0, 0], mode: 3, transmit: [1, 0] }).some((line) => /reference timestamp is zero/.test(line)),
  'a client request is not nagged about its empty reference timestamp');
const extra = run(withFields({ extra: Array(36).fill(0xaa), transmit: [1, 0] }));
assert.equal(extra.extraBytes, 36);
assert.ok(extra.notes.some((line) => /extension fields and an optional MAC/.test(line)));
assert.equal(extra.warnings.length, 0, '36 trailing bytes are a whole number of words');
const odd = run(withFields({ extra: [0xaa], transmit: [1, 0] }));
assert.equal(odd.extraBytes, 1);
assert.ok(odd.warnings.some((line) => /not a whole number of 32-bit words/.test(line)));
assert.ok(/First bytes: aa\./.test(odd.notes.join(' ')));

// ---- Refusals.
assert.equal(failure(''), 'Paste the hex bytes of an NTP packet, such as 24 02 06 ec 00 00 01 00.');
assert.equal(failure('  \n\t '), 'Paste the hex bytes of an NTP packet, such as 24 02 06 ec 00 00 01 00.');
assert.equal(failure('24 02 06 EC zz'), '"zz" is not a hex byte.');
assert.equal(failure('24 02 06 E'), '"E" has an odd number of hex digits.');
assert.equal(failure('0xzz: 24 02 06 EC'), 'The offset label "0xzz:" is not hex.');
assert.equal(failure('0x'), '"0x" is not a hex byte.');
assert.equal(failure(hexstr(build({}).slice(0, 47))), 'An NTP packet header is 48 bytes; 47 were pasted.');
assert.equal(failure('24 02 06'), 'An NTP packet header is 48 bytes; 3 were pasted.');

// ---- Catalog record and its cases agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'NTP Packet Decoder');
assert.equal(record.category, 'IT & Networking');
assert.equal(record.subcategory, 'Reference');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.ok(record.method.includes('RFC 5905'), 'method names the packet layout');
assert.ok(record.method.includes('IANA'), 'method names the registry');
assert.ok(record.method.includes('browser'), 'method documents local execution');
assert.equal(record.sources.length, 3, 'three sources are cited');
assert.ok(record.sources.every((source) => /^https:\/\/www\.(rfc-editor\.org|iana\.org)\//.test(source.url)),
  'sources are the RFC editor and IANA');

const kinds = (kind) => record.testCases.filter((one) => one.kind === kind).length;
assert.equal(record.testCases.length, 28, 'catalog case count');
assert.equal(kinds('golden'), 10, 'ten golden cases');
assert.equal(kinds('boundary'), 8, 'eight boundary cases');
assert.equal(kinds('validation'), 10, 'ten validation cases');

const aliases = {
  referenceText: (result) => result.reference.text,
  originText: (result) => result.origin.text,
  receiveText: (result) => result.receive.text,
  transmitText: (result) => result.transmit.text,
  warningCount: (result) => result.warnings.length,
  noteCount: (result) => result.notes.length,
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
    const got = aliases[key] ? aliases[key](actual) : actual[key];
    assert.equal(got, expected, testCase.name + ' ' + key);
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
for (const tag of ['networking', 'ntp', 'packet-analysis', 'wire-format']) {
  assert.ok(record.tags.includes(tag), 'tag present: ' + tag);
}
assert.equal(catalog.tools.length, 2723, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2462, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'IT & Networking').length, 66, 'IT & Networking count');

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
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('ntp packet decoder: RFC 5905 header layout, ' + Object.keys(C.KISS).length + ' kiss codes, '
  + Object.keys(C.CLOCKS).length + ' reference clocks, ' + swept + ' swept packets, '
  + record.testCases.length + ' catalog cases, ' + checked + ' replayed fields and the page contract pass');
