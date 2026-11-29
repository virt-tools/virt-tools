/* MPLS label stack decoder: the RFC 3032 four-octet entry layout, the
   bottom-of-stack rule, reserved label meanings, Ethernet wrapper handling,
   a builder sweep, the catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'mpls-label-stack-decoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* mpls-core:start */';
const endMarker = '/* mpls-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = MPLSCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (text, format) => plain(C.decode(format && format !== 'stack' ? { hex: text, format } : text));
const failure = (text, format) => {
  try { run(text, format); } catch (error) { return error.message; }
  return null;
};
const hexstr = (bytes) => bytes.map((b) => (b < 16 ? '0' : '') + b.toString(16)).join(' ');
const bh = (value) => (value < 16 ? '0' : '') + value.toString(16);
const entry = (label, tc, bottom, ttl) => {
  const value = ((label << 12) | (tc << 9) | (bottom ? 0x100 : 0) | ttl) >>> 0;
  return [value >>> 24, (value >>> 16) & 0xFF, (value >>> 8) & 0xFF, value & 0xFF];
};
const stack = (entries) => entries.flatMap((parts) => entry(...parts));
const DEFAULT = C.DEFAULT_HEX;

// ---- Constants and the published field tables.
assert.equal(C.MAX_ENTRIES, 32, 'the entry cap');
assert.match(DEFAULT, /^[0-9a-f ]+$/, 'the default example is hex');
assert.equal(Object.keys(C.SPECIAL).length, 19, 'nineteen named values from 0 to 18');
assert.equal(C.SPECIAL[0], 'IPv4 explicit null: pop the stack and forward on the IPv4 header');
assert.equal(C.SPECIAL[3], 'Implicit null: assigned by the control plane but never carried on the wire');
assert.equal(C.SPECIAL[7], 'Entropy label indicator: the entry below carries the entropy value');
assert.equal(C.SPECIAL[15], 'Extension label');
assert.equal(C.SPECIAL[18], 'Flow-ID label indicator');
assert.equal(C.meaningFor(16000, true), C.FORWARDING);
assert.match(C.meaningFor(0, false), /only legal at the bottom/);
assert.match(C.meaningFor(1, true), /not legal at the bottom/);
assert.match(C.meaningFor(9, true), /Unassigned special-purpose value/);

// ---- The four-octet layout: label, class, S bit and TTL.
const single = C.readEntry([0xFF, 0xFF, 0xFF, 0xFF], 0, 1);
assert.equal(single.label, 1048575, 'twenty bits of label');
assert.equal(single.trafficClass, 7, 'three bits of traffic class');
assert.equal(single.bottom, true);
assert.equal(single.ttl, 255);
const mixed = C.readEntry([0x03, 0xE8, 0x00, 0x40], 0, 1);
assert.equal(mixed.label, 16000);
assert.equal(mixed.trafficClass, 0);
assert.equal(mixed.bottom, false);
assert.equal(mixed.ttl, 64);
assert.equal(C.readEntry([0x00, 0x01, 0x01, 0x3F], 0, 1).label, 16);
assert.equal(C.readEntry([0x00, 0x01, 0x01, 0x3F], 0, 1).bottom, true);

// ---- The default two-label stack: an outer label and a VPN label.
const sample = run(DEFAULT);
assert.equal(sample.entryCount, 2);
assert.equal(sample.stackBytes, 8);
assert.equal(sample.byteLength, 12, 'the byte length counts every pasted byte after the link header');
assert.deepEqual(sample.labels, [16000, 24000]);
assert.equal(sample.bottomIndex, 2);
assert.equal(sample.bottomLabel, 24000);
assert.equal(sample.outerTtl, 64);
assert.equal(sample.outerTrafficClass, 0);
assert.equal(sample.payloadByteLength, 4);
assert.equal(sample.headline, 'Label 16000 > 24000');
assert.equal(sample.subline, '2 entries, 8 bytes; bottom of stack at entry 2; outer TTL 64, traffic class 0');
assert.deepEqual(sample.notes, []);
assert.equal(sample.entries[0].offset, 0);
assert.equal(sample.entries[1].offset, 4);
assert.equal(sample.entries[1].meaning, C.FORWARDING);

// ---- Explicit null at the bottom, router alert above it, implicit null.
const explicit = run(hexstr([...stack([[0, 5, true, 255]]), 0x45, 0, 0, 0x28]));
assert.equal(explicit.entryCount, 1);
assert.deepEqual(explicit.labels, [0]);
assert.equal(explicit.outerTrafficClass, 5);
assert.equal(explicit.outerTtl, 255);
assert.match(explicit.entries[0].meaning, /^IPv4 explicit null/);
assert.equal(explicit.payloadText, '4 bytes, starting 45 00 00 28 (looks like an IPv4 header)');
const router = run(hexstr(stack([[1, 6, false, 64], [100000, 0, true, 62]])));
assert.deepEqual(router.labels, [1, 100000]);
assert.equal(router.outerTrafficClass, 6);
assert.deepEqual(router.notes, [], 'router alert above the bottom is legal');
assert.match(router.entries[0].meaning, /^Router alert/);
const implicit = run(hexstr(stack([[3, 0, false, 1], [16, 0, true, 64]])));
assert.equal(implicit.notes.length, 1);
assert.match(implicit.notes[0], /label 3, the implicit null/);
assert.equal(implicit.notes[0].indexOf('Entry 1'), 0);
assert.match(implicit.entries[1].meaning, /^Metadata label indicator/);

// ---- Reserved-value legality and the zero TTL warning.
const illegal = run(hexstr(stack([[0, 0, false, 64], [16000, 0, true, 64]])));
assert.equal(illegal.notes.length, 1);
assert.match(illegal.notes[0], /explicit null label above the bottom/);
const routerBottom = run(hexstr(stack([[16000, 0, false, 64], [1, 0, true, 64]])));
assert.match(routerBottom.notes[0], /router alert label at the bottom/);
const ttlZero = run(hexstr(stack([[7, 0, false, 0], [16000, 0, true, 64]])));
assert.equal(ttlZero.notes.length, 2);
assert.match(ttlZero.notes.join(' '), /entropy label indicator/);
assert.match(ttlZero.notes.join(' '), /TTL of 0/);

// ---- The payload after the bottom entry is reported, never decoded.
const shortPayload = run(hexstr([...stack([[16, 0, true, 64]]), 0x05]));
assert.equal(shortPayload.payloadByteLength, 1);
assert.equal(shortPayload.payloadText, '1 byte, starting 05');
const noPayload = run(hexstr(stack([[16, 0, true, 64]])));
assert.equal(noPayload.payloadByteLength, 0);
assert.equal(noPayload.payloadText, 'none');

// ---- Ethernet wrapper: VLAN tags, unicast and multicast EtherTypes.
const mac = (text) => text.split('-').map((part) => parseInt(part, 16));
const frame = (dst, src, tags, etherType, body) => [
  ...mac(dst), ...mac(src),
  ...tags.flatMap((tci) => [0x81, 0x00, (tci >> 8) & 0xFF, tci & 0xFF]),
  (etherType >> 8) & 0xFF, etherType & 0xFF, ...body
];
const tagged = run(hexstr(frame('00-11-22-33-44-55', '66-77-88-99-aa-bb', [0x0064], 0x8847,
  [...stack([[100, 3, true, 255]]), 0x60, 0, 0, 0])), 'frame');
assert.equal(tagged.frame.destination, '00-11-22-33-44-55');
assert.equal(tagged.frame.source, '66-77-88-99-aa-bb');
assert.equal(tagged.frame.tags, 1);
assert.equal(tagged.frame.etherType, 0x8847);
assert.equal(tagged.frame.group, false);
assert.equal(tagged.labels[0], 100);
assert.equal(tagged.outerTrafficClass, 3);
assert.equal(tagged.payloadText, '4 bytes, starting 60 00 00 00 (looks like an IPv6 header)');
assert.match(tagged.subline, /^66-77-88-99-aa-bb > 00-11-22-33-44-55; 1 entry, 4 bytes/);
const multicast = run(hexstr(frame('01-00-5e-00-00-05', '02-00-00-00-00-01', [], 0x8848,
  [...stack([[16000, 0, false, 64], [16001, 1, true, 63]]), 0x45, 0])), 'frame');
assert.equal(multicast.frame.etherType, 0x8848);
assert.equal(multicast.frame.group, true);
assert.deepEqual(multicast.notes, []);
const twoTags = run(hexstr(frame('00-11-22-33-44-55', '66-77-88-99-aa-bb', [0x0001, 0x0002], 0x8847,
  stack([[16000, 0, true, 64]]))), 'frame');
assert.equal(twoTags.frame.tags, 2);
// A group destination with the unicast EtherType, and the reverse, are flagged.
const mismatch = run(hexstr(frame('01-00-5e-00-00-05', '02-00-00-00-00-01', [], 0x8847,
  stack([[16000, 0, true, 64]]))), 'frame');
assert.equal(mismatch.notes.length, 1);
assert.match(mismatch.notes[0], /group address but the EtherType is 0x8847/);
const mismatch2 = run(hexstr(frame('00-11-22-33-44-55', '66-77-88-99-aa-bb', [], 0x8848,
  stack([[16000, 0, true, 64]]))), 'frame');
assert.match(mismatch2.notes[0], /single address but the EtherType is 0x8848/);

// ---- Refusals carry the page's own wording.
assert.equal(failure(''),
  'Paste the hex bytes of an MPLS label stack, such as 03 e8 00 40 05 dc 01 3f.');
assert.equal(failure('03 e8 00 40 zz'), '"zz" is not a hex byte.');
assert.equal(failure('03 e8 0 40'), '"0" has an odd number of hex digits.');
assert.equal(failure('03 e8 00 00 05'),
  'The label stack ends with 1 byte after entry 1; an entry is four bytes and the bottom-of-stack bit was never set.');
assert.equal(failure('03 e8 00 00'),
  'No entry sets the bottom-of-stack bit; a label stack ends at the bottom entry, so the paste is incomplete.');
assert.equal(failure(hexstr(stack(Array.from({ length: 33 }, (_, index) => [16000 + index, 0, false, 64])))),
  'Paste at most 32 label stack entries (128 bytes).');
assert.equal(failure('00 11 22', 'frame'), 'An Ethernet frame is at least 14 bytes; 3 bytes were pasted.');
assert.equal(failure(hexstr(frame('00-11-22-33-44-55', '66-77-88-99-aa-bb', [], 0x0800, [0x45, 0])), 'frame'),
  "The Ethernet header's EtherType is 0x0800, not 0x8847 or 0x8848, so no MPLS label stack follows.");
assert.equal(failure(hexstr([...mac('00-11-22-33-44-55'), ...mac('66-77-88-99-aa-bb'),
  0x81, 0x00, 0x00]), 'frame'), 'The 802.1Q tag at byte 12 is cut off by the end of the frame.');
assert.equal(failure(hexstr(frame('00-11-22-33-44-55', '66-77-88-99-aa-bb', [0x0001, 0x0002, 0x0003], 0x8847,
  stack([[16000, 0, true, 64]]))), 'frame'),
  'The frame carries more than two stacked 802.1Q tags, which this page does not model.');
assert.equal(failure(hexstr([...mac('00-11-22-33-44-55'), ...mac('66-77-88-99-aa-bb'), 0x88, 0x47]), 'frame'),
  'The Ethernet header is valid, but no label stack follows the 0x8847 EtherType.');

// ---- A seeded builder sweep over random stacks and frames.
let seed = 20261128;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const randomInt = (limit) => Math.floor(random() * limit);
let swept = 0;
for (let iteration = 0; iteration < 400; iteration += 1){
  const depth = 1 + randomInt(6);
  const built = [], expectedLabels = [], expectedTtls = [], expectedClasses = [];
  let expectedNotes = 0;
  for (let index = 0; index < depth; index += 1){
    const label = randomInt(1 << 20);
    const tc = randomInt(8);
    const ttl = randomInt(256);
    const bottom = index === depth - 1;
    built.push([label, tc, bottom, ttl]);
    expectedLabels.push(label);
    expectedTtls.push(ttl);
    expectedClasses.push(tc);
    if (label === 3) expectedNotes += 1;
    if (label === 1 && bottom) expectedNotes += 1;
    if ((label === 0 || label === 2) && !bottom) expectedNotes += 1;
    if (label === 7 && !bottom) expectedNotes += 1;
    if (ttl === 0) expectedNotes += 1;
  }
  const payloadLength = randomInt(21);
  const payload = Array.from({ length: payloadLength }, () => randomInt(256));
  const decoded = run(hexstr([...stack(built), ...payload]));
  assert.equal(decoded.entryCount, depth, 'sweep depth ' + iteration);
  assert.equal(decoded.stackBytes, 4 * depth, 'sweep stack bytes ' + iteration);
  assert.equal(decoded.byteLength, 4 * depth + payloadLength, 'the byte length counts the paste');
  assert.deepEqual(decoded.labels, expectedLabels, 'sweep labels ' + iteration);
  assert.equal(decoded.entries[depth - 1].ttl, expectedTtls[depth - 1]);
  assert.equal(decoded.entries[0].trafficClass, expectedClasses[0]);
  assert.equal(decoded.entries[depth - 1].bottom, true);
  assert.ok(decoded.entries.slice(0, depth - 1).every((item) => !item.bottom), 'sweep S bits ' + iteration);
  assert.equal(decoded.payloadByteLength, payloadLength, 'sweep payload ' + iteration);
  assert.equal(decoded.notes.length, expectedNotes, 'sweep notes ' + iteration);
  assert.equal(decoded.headline, 'Label ' + expectedLabels.join(' > '));
  // Byte length in the summary counts the stack only, never the payload.
  assert.equal(decoded.subline,
    depth + (depth === 1 ? ' entry, ' : ' entries, ') + 4 * depth + ' bytes; bottom of stack at entry ' +
    depth + '; outer TTL ' + expectedTtls[0] + ', traffic class ' + expectedClasses[0]);
  swept += 1;
}
for (let iteration = 0; iteration < 100; iteration += 1){
  const tags = randomInt(3);
  const etherType = random() < 0.5 ? 0x8847 : 0x8848;
  const tcis = Array.from({ length: tags }, () => randomInt(4096));
  const built = [[randomInt(1 << 20), randomInt(8), true, randomInt(256)]];
  const decoded = run(hexstr(frame('00-11-22-33-44-55', '66-77-88-99-aa-bb', tcis, etherType,
    stack(built))), 'frame');
  assert.equal(decoded.frame.tags, tags, 'frame sweep tags ' + iteration);
  assert.equal(decoded.frame.etherType, etherType, 'frame sweep ethertype ' + iteration);
  assert.equal(decoded.entryCount, 1, 'frame sweep depth ' + iteration);
  assert.equal(decoded.payloadByteLength, 0, 'frame sweep payload ' + iteration);
  swept += 1;
}
assert.equal(swept, 500);

// ---- The catalog record and its cases agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'MPLS Label Stack Decoder');
assert.equal(record.category, 'Networking');
assert.equal(record.subcategory, 'Packet analysis');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.equal(record.added, '2026-11-28T21:45:00Z');
assert.ok(record.method.includes('RFC 3032'), 'method names the standard');
assert.ok(record.method.includes('browser'), 'method documents local execution');
assert.ok(record.guidance.length > 200, 'guidance covers the limits');
assert.ok(record.guidance.length < 600, 'guidance stays short enough for the banner');
assert.equal(record.sources.length, 3, 'three sources are cited');
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url)), 'sources carry fetched URLs');
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(record.testCases.length, 19, 'catalog case count');
assert.equal(kinds('golden'), 8, 'eight golden cases');
assert.equal(kinds('boundary'), 3, 'three boundary cases');
assert.equal(kinds('validation'), 8, 'eight validation cases');

let checked = 0;
for (const testCase of record.testCases){
  const text = testCase.input.hex;
  const format = testCase.input.format;
  if (testCase.kind === 'validation'){
    assert.equal(failure(text, format), testCase.expectedError, testCase.name);
    continue;
  }
  const actual = run(text, format);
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
for (const tag of ['networking', 'mpls', 'packet-analysis', 'wire-format']){
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
assert.equal(catalog.tools.length, 2567, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2306, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Networking').length, 60, 'Networking count');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 10, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label for="hex">/.test(html), 'the byte field has a label');
assert.ok(/<label for="format">/.test(html), 'the format select has a label');
assert.ok(/<select id="format">/.test(html) && /value="stack"/.test(html) && /value="frame"/.test(html),
  'the input format offers stack and frame');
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
assert.ok(/overflow-x:auto/.test(html), 'the entry table scrolls instead of clipping');
assert.ok(/pre-wrap/.test(html), 'the pasted bytes wrap instead of clipping');
assert.equal((html.match(/<textarea/g) || []).length, 1, 'one textarea');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(html.includes('RFC 3032'), 'the method names the standard');
assert.ok(html.includes('0x8847') && html.includes('0x8848'), 'the method names both MPLS EtherTypes');
assert.ok(checked > 30, 'the catalog replays more than thirty field expectations');

console.log('mpls-label-stack-decoder: all checks passed (' + swept + ' sweep cases, ' + checked + ' catalog fields)');
