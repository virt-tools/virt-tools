/* IPv6 extension header decoder: the RFC 8200 fixed header, the next-header
   chain and each extension header length, option parsing, the placement and
   payload-length warnings, a builder sweep, the catalog replay and the page
   contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'ipv6-extension-header-decoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* ipv6-chain-core:start */';
const endMarker = '/* ipv6-chain-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = IPv6ChainCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (text) => plain(C.decode(text));
const failure = (text) => {
  try { run(text); } catch (error) { return error.message; }
  return null;
};
const by = (value) => (value < 16 ? '0' : '') + value.toString(16);
const hexstr = (bytes) => bytes.map(by).join(' ');
const addr = (text) => {
  const [head, tail] = text.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const fill = new Array(8 - left.length - right.length).fill('0');
  return [...left, ...fill, ...right].flatMap((group) => {
    const value = parseInt(group, 16);
    return [value >> 8, value & 255];
  });
};
const fixed = (next, payload, options = {}) => {
  const tc = options.tc || 0;
  const flow = options.flow || 0;
  const hop = options.hop == null ? 64 : options.hop;
  const plen = options.plen == null ? payload.length : options.plen;
  return [0x60 | (tc >> 4), ((tc & 15) << 4) | ((flow >> 16) & 15), (flow >> 8) & 255, flow & 255,
    (plen >> 8) & 255, plen & 255, next, hop,
    ...addr(options.src || '2001:db8::1'), ...addr(options.dst || '2001:db8::2'), ...payload];
};
const optionsHeader = (next, options) => {
  assert.equal((2 + options.length) % 8, 0, 'options must fill the header');
  return [next, (2 + options.length) / 8 - 1, ...options];
};
const routing = (next, type, segments, addresses) => [next, (8 + addresses.length * 16) / 8 - 1, type, segments,
  0, 0, 0, 0, ...addresses.flatMap(addr)];
const routingBytes = (next, type, segments, addresses) => [next, (8 + addresses.length * 16) / 8 - 1, type, segments,
  0, 0, 0, 0, ...addresses.flat()];
const fragment = (next, offsetField, more, id) => [next, 0, offsetField >> 5,
  ((offsetField & 31) << 3) | (more ? 1 : 0), (id >>> 24) & 255, (id >>> 16) & 255, (id >>> 8) & 255, id & 255];
const ah = (next, spi, sequence, icv) => [next, (12 + icv.length) / 4 - 2, 0, 0,
  (spi >>> 24) & 255, (spi >>> 16) & 255, (spi >>> 8) & 255, spi & 255,
  (sequence >>> 24) & 255, (sequence >>> 16) & 255, (sequence >>> 8) & 255, sequence & 255, ...icv];
const mobility = (next, type, extra) => [next, (8 + extra.length) / 8 - 1, type, 0, 0, 0, 0, 0, ...extra];
const tcp = [0xc0, 0x00, 0x01, 0xbb, 0, 0, 0, 1, 0, 0, 0, 0, 0x50, 0x02, 0xff, 0xff, 0, 0, 0, 0];
const udp = [0xc0, 0x00, 0x00, 0x35, 0, 0x20, 0, 0];
const icmp6 = [128, 0, 0, 0, 0, 0, 0, 0];
const DEFAULT = C.DEFAULT_HEX;

// ---- The published tables and the parser's input handling.
assert.equal(Object.keys(C.HEADER_NAMES).length, 8, 'eight extension header values');
assert.equal(C.HEADER_NAMES[0], 'Hop-by-Hop Options');
assert.equal(C.HEADER_NAMES[51], 'Authentication Header');
assert.equal(C.HEADER_NAMES[139], 'Host Identity Protocol');
assert.equal(C.nameOf(50), 'ESP');
assert.equal(C.nameOf(59), 'No Next Header');
assert.equal(C.nameOf(58), 'ICMPv6');
assert.equal(C.nameOf(253), 'Protocol 253');
assert.equal(C.isExtension(60), true);
assert.equal(C.isExtension(6), false);
assert.equal(C.OPTION_NAMES[194], 'Jumbo Payload');
assert.equal(C.MAX_HEADERS, 12);
assert.deepEqual(plain(C.parseBytes('60:00:0x00')), [0x60, 0x00, 0x00], 'colons and 0x prefixes are accepted');
assert.deepEqual(plain(C.parseBytes('0000: 60 00,00')), [0x60, 0x00, 0x00], 'dump offsets and commas are skipped');
assert.equal(failure(''), 'Paste the hex bytes of an IPv6 packet, starting at the fixed header.');

// ---- RFC 5952 text form for the two addresses.
const address = (text) => C.addrText(addr(text), 0);
assert.equal(address('::'), '::');
assert.equal(address('2001:db8::1'), '2001:db8::1');
assert.equal(address('2001:0db8:0000:0000:0000:0000:0000:0000'), '2001:db8::');
assert.equal(address('2001:db8:0:1:1:1:1:1'), '2001:db8:0:1:1:1:1:1', 'a single zero group is not compressed');
assert.equal(address('2001:db8:0:0:1:0:0:1'), '2001:db8::1:0:0:1', 'the longest run wins');
assert.equal(address('2001:0:0:1:0:0:0:1'), '2001:0:0:1::1', 'the longest run wins over the earlier one');
assert.equal(address('fe80:0:0:0:200:ff:fe00:1'), 'fe80::200:ff:fe00:1');
assert.equal(address('0:0:0:0:0:1:0:0'), '::1:0:0', 'a tie takes the leftmost run');

// ---- Fixed header fields of the default packet.
const sample = run(DEFAULT);
assert.equal(sample.version, 6);
assert.equal(sample.trafficClass, 0);
assert.equal(sample.flowLabel, 0);
assert.equal(sample.payloadLength, 44);
assert.equal(sample.actualPayload, 44);
assert.equal(sample.hopLimit, 64);
assert.equal(sample.source, '2001:db8::1');
assert.equal(sample.destination, '2001:db8::2');
assert.equal(sample.byteLength, 84);
assert.equal(sample.headerCount, 2);
assert.equal(sample.consumed, 24);
assert.equal(sample.upperLayerNumber, 6);
assert.equal(sample.upperLayerName, 'TCP');
assert.equal(sample.upperLayerOffset, 64);
assert.equal(sample.trailing, 20);
assert.equal(sample.headline, 'Hop-by-Hop Options > Destination Options > TCP');
assert.equal(sample.subline, '2 extension headers, 24 bytes after the fixed header; TCP at byte 64, 20 bytes');
assert.deepEqual(sample.notes, []);
assert.deepEqual(sample.headers.map((header) => [header.offset, header.length, header.nextName]), [
  [40, 16, 'Destination Options'], [56, 8, 'TCP']
]);
assert.equal(sample.headers[0].details, 'Router Alert (type 5, value 0); PadN (type 1, 8 bytes)');
assert.equal(sample.headers[1].details, 'PadN (type 1, 4 bytes)');

// ---- Priority, flow label and hop limit come from their own bit fields.
const flagged = run(hexstr(fixed(17, udp, { tc: 0xab, flow: 0x12345, hop: 3 })));
assert.equal(flagged.trafficClass, 0xab);
assert.equal(flagged.flowLabel, 0x12345);
assert.equal(flagged.hopLimit, 3);
assert.equal(flagged.headerCount, 0);
assert.equal(flagged.headline, 'UDP');
assert.equal(flagged.subline, '0 extension headers, 0 bytes after the fixed header; UDP at byte 40, 8 bytes');

// ---- Routing, Fragment and Authentication headers.
const routed = run(hexstr(fixed(43, [...routing(17, 4, 1, ['2001:db8:1::a', '2001:db8:2::b']), ...udp])));
assert.equal(routed.headerCount, 1);
assert.equal(routed.consumed, 40);
assert.equal(routed.headers[0].length, 40);
assert.equal(routed.headers[0].segmentsLeft, 1);
assert.equal(routed.headers[0].details, 'routing type 4, 1 segment left, 2 addresses');
assert.equal(routed.notes.length, 1);
assert.match(routed.notes[0], /still has segments left/);
const routedDone = run(hexstr(fixed(43, [...routing(17, 4, 0, ['2001:db8:1::a']), ...udp])));
assert.deepEqual(routedDone.notes, []);
assert.equal(routedDone.headers[0].details, 'routing type 4, 0 segments left, 1 address');
const firstFragment = run(hexstr(fixed(44, [...fragment(6, 0, true, 0x12345678), ...tcp])));
assert.equal(firstFragment.headers[0].length, 8);
assert.equal(firstFragment.headers[0].fragmentOffset, 0);
assert.equal(firstFragment.headers[0].details, 'offset 0 bytes (field 0), M set, identification 0x12345678');
assert.deepEqual(firstFragment.notes, []);
const laterFragment = run(hexstr(fixed(44, [...fragment(59, 100, false, 1), 0, 0, 0, 0])));
assert.equal(laterFragment.headers[0].fragmentOffset, 800);
assert.equal(laterFragment.notes.length, 2);
assert.match(laterFragment.notes[0], /No Next Header \(59\)/);
assert.match(laterFragment.notes[1], /non-zero offset, so this is not the first fragment/);
const authenticated = run(hexstr(fixed(51, [...ah(6, 0xdeadbeef, 7, [0xa1, 0xa2, 0xa3, 0xa4]), ...tcp])));
assert.equal(authenticated.headers[0].length, 16, 'payload length 2 is sixteen octets');
assert.equal(authenticated.headers[0].details, 'SPI 0xdeadbeef, sequence 7, ICV 4 bytes');

// ---- ESP, No Next Header and an unrecognized next header end the walk.
const encrypted = run(hexstr(fixed(50, [0, 0, 0, 1, 0, 0, 0, 1, 9, 9, 9, 9])));
assert.equal(encrypted.headerCount, 0);
assert.equal(encrypted.upperLayerNumber, 50);
assert.equal(encrypted.upperLayerName, 'ESP');
assert.equal(encrypted.trailing, 12);
assert.equal(encrypted.notes.length, 1);
assert.match(encrypted.notes[0], /payload is encrypted/);
const nothing = run(hexstr(fixed(59, [1, 2, 3, 4])));
assert.equal(nothing.upperLayerName, 'No Next Header');
assert.equal(nothing.subline, '0 extension headers, 0 bytes after the fixed header; no next header at byte 40; 4 bytes follow');
assert.match(nothing.notes[0], /^The chain ends with No Next Header \(59\), but 4 bytes still follow/);
const unknown = run(hexstr(fixed(253, [1, 2, 3, 4])));
assert.equal(unknown.upperLayerName, 'Protocol 253');
assert.equal(unknown.trailing, 4);
assert.match(unknown.notes[0], /^Next header 253 is not an extension header/);

// ---- Payload length, jumbograms and hop limit warnings.
const mismatch = run(hexstr(fixed(17, udp, { plen: 99 })));
assert.equal(mismatch.payloadLength, 99);
assert.equal(mismatch.actualPayload, 8);
assert.equal(mismatch.notes.length, 1);
assert.equal(mismatch.notes[0], 'The payload length field says 99 bytes but 8 bytes follow the fixed header.');
const jumbo = run(hexstr(fixed(0, optionsHeader(6, [194, 4, 0, 0, 0, 0x54]), { plen: 0 }).concat(tcp)));
assert.equal(jumbo.jumboPayload, 84);
assert.equal(jumbo.headers[0].details, 'Jumbo Payload (type 194, 4 bytes)');
assert.equal(jumbo.notes.length, 1);
assert.match(jumbo.notes[0], /payload length field is 0/);
assert.equal(jumbo.trailing, 20);
const jumboMismatch = run(hexstr(fixed(0, optionsHeader(6, [194, 4, 0, 0, 0, 0x54]), { plen: 8 })));
assert.equal(jumboMismatch.notes.length, 1);
assert.match(jumboMismatch.notes[0], /Jumbo Payload option is present but the payload length field is 8/);
const hopZero = run(hexstr(fixed(17, udp, { hop: 0 })));
assert.match(hopZero.notes[0], /^The hop limit is 0/);
const hopOne = run(hexstr(fixed(17, udp, { hop: 1 })));
assert.match(hopOne.notes[0], /^The hop limit is 1/);
const misplaced = run(hexstr(fixed(43, [...routing(0, 4, 0, []), ...optionsHeader(17, [1, 4, 0, 0, 0, 0]), ...udp])));
assert.equal(misplaced.headerCount, 2);
assert.match(misplaced.notes[0], /^A Hop-by-Hop Options header appears at byte 48/);
assert.equal(misplaced.notes.length, 1, 'a routing header with no segments left adds no warning');

// ---- Options: Pad1 runs, a truncated option and an unnamed type.
const pad = C.optionText([0, 0, 0, 1, 2, 0xaa, 0xbb], 0, 7);
assert.equal(pad, 'Pad1 (1 byte); Pad1 (1 byte); Pad1 (1 byte); PadN (type 1, 2 bytes)');
assert.equal(C.optionText([1, 6, 0xaa, 0xbb], 0, 4), 'PadN claims 6 bytes but only 2 remain');
assert.equal(C.optionText([0xaa, 6, 0xbb], 0, 3), 'option type 170 claims 6 bytes but only 1 remain');
const named = C.optionText([5, 2, 0x01, 0x00, 99, 0], 0, 6);
assert.equal(named, 'Router Alert (type 5, value 256); RPL Option (type 99, 0 bytes)');

// ---- Refusals carry the page's own wording.
assert.equal(failure('60 00 00'),
  'An IPv6 fixed header is 40 bytes; 3 bytes were pasted.');
assert.equal(failure(hexstr([0x40, ...fixed(6, tcp).slice(1)])),
  'The first four bits are version 4, not 6, so this is not an IPv6 packet.');
assert.equal(failure('60 00 zz'), '"zz" is not a hex byte.');
assert.equal(failure('60 00 0'), '"0" has an odd number of hex digits.');
assert.equal(failure(hexstr(fixed(0, [6, 3, 0, 0, 0, 0, 0, 0], { plen: 8 }))),
  'The Hop-by-Hop Options header at byte 40 declares 32 bytes, but only 8 bytes remain in the packet.');
const chain = [];
let inner = 6;
for (let index = 0; index < 13; index += 1) {
  chain.unshift(...optionsHeader(inner, [1, 4, 0, 0, 0, 0]));
  inner = 60;
}
assert.equal(failure(hexstr(fixed(60, chain))),
  'The chain carries more than 12 extension headers, which this page does not walk.');
assert.equal(failure(hexstr(fixed(60, []))),
  'The Destination Options header at byte 40 is cut off: 0 bytes remain.');

// ---- A seeded builder sweep over random chains.
let seed = 20261201;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const randomInt = (limit) => Math.floor(random() * limit);
const kinds = [0, 43, 44, 51, 60, 135, 139, 140];
const uppers = [6, 17, 58, 41, 1, 47, 89, 132];
let swept = 0;
for (let iteration = 0; iteration < 400; iteration += 1) {
  const depth = randomInt(4);
  const chainKinds = [];
  for (let index = 0; index < depth; index += 1) {
    const pool = index === 0 ? kinds : kinds.filter((kind) => kind !== 0);
    chainKinds.push(pool[randomInt(pool.length)]);
  }
  const upper = uppers[randomInt(uppers.length)];
  const parts = [];
  const expected = [];
  let offset = 40;
  for (let index = 0; index < chainKinds.length; index += 1) {
    const kind = chainKinds[index];
    const next = index + 1 < chainKinds.length ? chainKinds[index + 1] : upper;
    let body;
    if (kind === 44) body = fragment(next, 0, randomInt(2), randomInt(1 << 30));
    else if (kind === 51) body = ah(next, randomInt(1 << 30), randomInt(1 << 30),
      Array.from({ length: 4 * randomInt(4) }, () => randomInt(256)));
    else if (kind === 43) body = routingBytes(next, randomInt(256), 0,
      Array.from({ length: randomInt(3) }, () => Array.from({ length: 16 }, () => randomInt(256))));
    else {
      const total = 8 * (randomInt(3) + 1);
      const options = [];
      while (options.length < total - 2) {
        const left = total - 2 - options.length;
        if (left === 1) options.push(0);
        else { options.push(1, left - 2); options.push(...new Array(left - 2).fill(0)); }
      }
      body = [next, total / 8 - 1, ...options];
    }
    expected.push({ offset, length: body.length, name: C.HEADER_NAMES[kind] });
    parts.push(...body);
    offset += body.length;
  }
  const payload = Array.from({ length: 1 + randomInt(23) }, () => randomInt(256));
  const packet = fixed(depth ? chainKinds[0] : upper, [...parts, ...payload], { hop: 2 + randomInt(200) });
  const decoded = run(hexstr(packet));
  assert.equal(decoded.headerCount, depth, 'sweep depth ' + iteration);
  assert.equal(decoded.consumed, offset - 40, 'sweep consumed ' + iteration);
  assert.equal(decoded.upperLayerNumber, upper, 'sweep upper layer ' + iteration);
  assert.equal(decoded.upperLayerName, C.nameOf(upper), 'sweep upper name ' + iteration);
  assert.equal(decoded.upperLayerOffset, offset, 'sweep upper offset ' + iteration);
  assert.equal(decoded.trailing, payload.length, 'sweep trailing ' + iteration);
  assert.deepEqual(decoded.headers.map((header) => [header.offset, header.length, header.name]),
    expected.map((item) => [item.offset, item.length, item.name]), 'sweep chain ' + iteration);
  assert.equal(decoded.headline,
    (depth ? expected.map((item) => item.name).concat([C.nameOf(upper)]) : [C.nameOf(upper)]).join(' > '),
    'sweep headline ' + iteration);
  assert.deepEqual(decoded.notes, [], 'a well-formed sweep packet warns about nothing ' + iteration);
  swept += 1;
}
assert.equal(swept, 400);

// ---- The catalog record and its cases agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'IPv6 Extension Header Decoder');
assert.equal(record.category, 'Networking');
assert.equal(record.subcategory, 'Packet analysis');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.equal(record.added, '2026-12-01T06:40:00Z');
assert.ok(record.method.includes('RFC 8200'), 'method names the standard');
assert.ok(record.method.includes('browser'), 'method documents local execution');
assert.ok(record.guidance.length > 200, 'guidance covers the limits');
assert.ok(record.guidance.length < 600, 'guidance stays short enough for the banner');
assert.equal(record.sources.length, 3, 'three sources are cited');
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url)), 'sources carry fetched URLs');
const kindsOf = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(record.testCases.length, 20, 'catalog case count');
assert.equal(kindsOf('golden'), 8, 'eight golden cases');
assert.equal(kindsOf('boundary'), 6, 'six boundary cases');
assert.equal(kindsOf('validation'), 6, 'six validation cases');

let checked = 0;
for (const testCase of record.testCases) {
  const actual = testCase.kind === 'validation' ? failure(testCase.input.hex) : plain(C.decode(testCase.input.hex));
  if (testCase.kind === 'validation') {
    assert.equal(actual, testCase.expected.expectedError, testCase.name);
    continue;
  }
  for (const [key, value] of Object.entries(testCase.expected)) {
    if (key === 'headerNames') assert.deepEqual(actual.headers.map((header) => header.name), value, testCase.name + ' names');
    else if (key === 'headerDetails') assert.deepEqual(actual.headers.map((header) => header.details), value, testCase.name + ' details');
    else assert.deepEqual(actual[key], value, testCase.name + ' ' + key);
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
for (const tag of ['networking', 'ipv6', 'packet-analysis', 'wire-format']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
assert.equal(catalog.tools.length, 2820, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2559, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Networking').length, 70, 'Networking count');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 10, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label for="hex">/.test(html), 'the byte field has a label');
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
assert.ok(/overflow-x:auto/.test(html), 'the chain table scrolls instead of clipping');
assert.ok(/pre-wrap/.test(html), 'the pasted bytes wrap instead of clipping');
assert.equal((html.match(/<textarea/g) || []).length, 1, 'one textarea');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(html.includes('RFC 8200'), 'the method names the standard');
assert.ok(html.includes('ESP') && html.includes('No Next Header'), 'the method names both terminal values');
assert.ok(checked > 60, 'the catalog replays more than sixty field expectations');

console.log('ipv6-extension-header-decoder: all checks passed (' + swept + ' sweep cases, ' + checked + ' catalog fields)');
