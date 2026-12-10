/* SMB2 packet decoder: the header fields read against an independent reference
   reader, the NetBIOS session shim, compound chains, the catalog replay and the
   page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'smb2-packet-decoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* smb2-core:start */';
const endMarker = '/* smb2-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { Math, Number, String, Object, Array, JSON, RegExp, BigInt, module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = Smb2Core;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const failure = (payload) => {
  try { plain(C.build(payload)); } catch (error) { return error.message; }
  return null;
};
const decode = (hex) => plain(C.build({ hex }));
const hexOf = (bytes) => bytes.map((byte) => byte.toString(16).padStart(2, '0')).join(' ');

// A header written field by field at its published offsets, so the test never
// copies a byte string out of the page.
const header = (fields) => {
  const options = Object.assign({
    command: 0, flags: 0, status: 0, creditCharge: 1, credits: 1, next: 0,
    messageId: 0, treeId: 0, sessionId: 0, asyncId: null, structureSize: 64,
    signature: new Array(16).fill(0)
  }, fields || {});
  const bytes = new Array(64).fill(0);
  const write16 = (offset, value) => { bytes[offset] = (value >> 8) & 0xff; bytes[offset + 1] = value & 0xff; };
  const write32 = (offset, value) => {
    for (let index = 0; index < 4; index += 1) bytes[offset + index] = Number((BigInt(value) >> BigInt(8 * (3 - index))) & 255n);
  };
  const write64 = (offset, value) => {
    for (let index = 0; index < 8; index += 1) bytes[offset + index] = Number((BigInt(value) >> BigInt(8 * (7 - index))) & 255n);
  };
  bytes[0] = 0xfe; bytes[1] = 0x53; bytes[2] = 0x4d; bytes[3] = 0x42;
  write16(4, options.structureSize);
  write16(6, options.creditCharge);
  write32(8, options.status);
  write16(12, options.command);
  write16(14, options.credits);
  write32(16, options.flags);
  write32(20, options.next);
  write64(24, options.messageId);
  if (options.asyncId === null) {
    write32(32, 0);
    write32(36, options.treeId);
  } else {
    write64(32, options.asyncId);
  }
  write64(40, options.sessionId);
  options.signature.forEach((byte, index) => { bytes[48 + index] = byte; });
  return bytes;
};

// ---- The fixed tables [MS-SMB2] 2.2.1.2 defines.
assert.equal(C.HEADER_BYTES, 64, 'the SMB2 header is 64 bytes');
assert.equal(C.MAX_MESSAGES, 16, 'sixteen compounded headers');
assert.equal(C.MAX_BYTES, 65536, 'input cap');
assert.equal(C.COMMANDS.length, 20, 'twenty command codes');
assert.deepEqual(plain(C.COMMANDS).map((entry) => entry[0]),
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19], 'commands run 0x0000 to 0x0013');
assert.equal(C.commandName(0x0000), 'NEGOTIATE');
assert.equal(C.commandName(0x000E), 'QUERY_DIRECTORY');
assert.equal(C.commandName(0x0013), 'SERVER_TO_CLIENT_NOTIFICATION');
assert.equal(C.commandName(0x00FF), null);
assert.deepEqual(plain(C.FLAGS).map((entry) => entry[0]),
  [0x1, 0x2, 0x4, 0x8, 0x10000000, 0x20000000], 'the named flag bits');
assert.equal(C.NBT_TYPES[0x81], 'session request');
assert.equal(C.NBT_TYPES[0x85], 'session keep-alive');

// ---- The default sample: a negotiate request with all four dialects.
const sample = decode(C.SAMPLE);
assert.equal(sample.byteCount, 112, 'four header bytes plus 108');
assert.equal(sample.nbssPresent, true);
assert.equal(sample.nbssLength, 108);
assert.equal(sample.messageCount, 1);
assert.equal(sample.commandName, 'NEGOTIATE');
assert.equal(sample.commandHex, '0x0000');
assert.equal(sample.isResponse, false);
assert.equal(sample.creditCharge, 1);
assert.equal(sample.credits, 31);
assert.equal(sample.creditLabel, 'credits requested');
assert.equal(sample.payloadBytes, 44, 'four dialects come to a 44-byte body');
assert.equal(sample.messageId, '0');
assert.equal(sample.treeId, 0);
assert.equal(sample.sessionId, '0');
assert.equal(sample.statusText, 'not a status in a request (0x00000000)');
assert.equal(sample.warningCount, 0, 'the sample is clean');
assert.match(sample.summary, /^Decoded SMB2 NEGOTIATE request in 112 bytes/);

// ---- Direction, the status field and the async layout.
const response = decode(hexOf(header({
  command: 5, flags: 1, status: 0xC0000034, credits: 9, messageId: 7, treeId: 3, sessionId: 0x1122334455667788n
})));
assert.equal(response.isResponse, true);
assert.equal(response.creditLabel, 'credits granted');
assert.equal(response.treeId, 3);
assert.equal(BigInt(response.sessionId), 0x1122334455667788n);
assert.equal(response.statusText, '0xc0000034 (non-zero NTSTATUS)');
const asyncHeader = decode(hexOf(header({
  command: 0x000E, flags: 3, messageId: 9, asyncId: 0x0102030405060708n, sessionId: 0x99
})));
assert.equal(asyncHeader.treeId, null, 'the async layout has no tree id');
assert.equal(asyncHeader.processId, null);
assert.equal(asyncHeader.asyncId, '72623859790382856');
assert.equal(asyncHeader.flagText, 'SERVER_TO_REDIR, ASYNC_COMMAND');
assert.equal(asyncHeader.isResponse, true);

// ---- Compound chains follow NextCommand and count the payload before it.
const pairBytes = header({ command: 5, credits: 4, messageId: 12, next: 72 })
  .concat(new Array(8).fill(0xaa))
  .concat(header({ command: 8, flags: 4, credits: 4, messageId: 13, treeId: 3, sessionId: 0x99 }))
  .concat(new Array(16).fill(0xbb));
const pair = decode(hexOf(pairBytes));
assert.equal(pair.messageCount, 2);
assert.equal(pair.messages[0].nextCommand, 72);
assert.equal(pair.messages[0].payloadBytes, 8);
assert.equal(pair.messages[1].commandName, 'READ');
assert.equal(pair.messages[1].flagText, 'RELATED_OPERATIONS');
assert.equal(pair.messages[1].payloadBytes, 16);
assert.equal(pair.messages[1].offset, 72);

// ---- The NetBIOS session shim and its warnings.
const bare = decode(hexOf(header({ command: 0x000D, messageId: 1 })));
assert.equal(bare.nbssPresent, false);
assert.equal(bare.byteCount, 64);
assert.equal(bare.payloadBytes, 0);
const shim = (payload, declared, flags) => [0x00, flags || 0, (declared >> 8) & 0xff, declared & 0xff].concat(payload);
const sampleBody = C.SAMPLE.split(' ').slice(4).map((pairText) => parseInt(pairText, 16));
const truncated = decode(hexOf(shim(sampleBody, 200)));
assert.equal(truncated.nbssLength, 200);
assert.equal(truncated.byteCount, 112);
assert.equal(truncated.warningCount, 1);
assert.match(truncated.warnings[0], /declares 200 bytes but only 108 follow/);
const trailing = decode(C.SAMPLE + ' ff ff ff ff');
assert.equal(trailing.warningCount, 1);
assert.match(trailing.warnings[0], /4 bytes follow the declared 108-byte session message/);
const reservedFlags = decode(hexOf(shim(sampleBody, 108, 0x40)));
assert.equal(reservedFlags.nbssLength, 108);
assert.equal(reservedFlags.warningCount, 1);
assert.match(reservedFlags.warnings[0], /bits above the 17-bit length/);

// ---- Signature, structure size, unknown command and unnamed flags are warnings.
const signedHeader = decode(hexOf(header({
  command: 1, flags: 8, credits: 4, messageId: 11,
  signature: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]
})));
assert.equal(signedHeader.signed, true);
assert.equal(signedHeader.warningCount, 0, 'a signed packet with a signature is clean');
assert.match(decode(hexOf(header({ command: 1, flags: 8 }))).warnings[0], /signature is all zeroes/);
assert.match(decode(hexOf(header({ command: 1, signature: [1] }))).warnings[0], /not zero but the SIGNED flag is clear/);
assert.match(decode(hexOf(header({ command: 0x00FF, credits: 2 }))).warnings.join(' '), /0x00ff at offset 0 is not one/);
assert.match(decode(hexOf(header({ command: 9, flags: 0x40000000, credits: 2 }))).warnings.join(' '),
  /bits this page does not name/);
assert.match(decode(hexOf(header({ command: 9, structureSize: 32 }))).warnings.join(' '), /sets StructureSize to 32/);

// ---- Boundaries: the chain limit, the payload arithmetic and the input cap.
const chain = (count) => {
  const bytes = [];
  for (let index = 0; index < count; index += 1) {
    bytes.push(...header({ command: 0x0D, messageId: index, next: index === count - 1 ? 0 : 64 }));
  }
  return hexOf(bytes);
};
const sixteenChain = decode(chain(16));
assert.equal(sixteenChain.messageCount, 16);
assert.equal(sixteenChain.payloadBytes, 0);
assert.equal(sixteenChain.messages[15].messageId, '15');
assert.equal(failure({ hex: chain(17) }), 'This page follows at most 16 compounded SMB2 headers.');
assert.equal(failure({ hex: 'fe '.repeat(65537) }), 'The input is 65537 bytes; this page reads at most 65536 bytes at a time.');
const big = decode(hexOf(header({ command: 0x0D }).concat(new Array(65536 - 64).fill(0))));
assert.equal(big.byteCount, 65536, 'the cap itself is read');
assert.equal(big.payloadBytes, 65536 - 64);

// ---- Validation messages.
assert.equal(failure({ hex: '' }), 'Paste the hex bytes of an SMB2 message.');
assert.equal(failure({ hex: 'fe 53 4' }), 'The hex bytes must come in pairs; there are 5 digits.');
assert.equal(failure({ hex: 'fe 5z 4d 42' }), 'The input contains a character that is not a hex digit: "z".');
assert.equal(failure({ hex: '00 00' }), 'The NetBIOS session header needs four bytes; only 2 are present.');
assert.equal(failure({ hex: '00 00 00 00' }),
  'The NetBIOS session header declares a zero-length message; there is no SMB2 header to read.');
assert.equal(failure({ hex: '81 00 00 00 fe 53 4d 42' }),
  'A NetBIOS session request packet (type 0x81) does not carry SMB2; an SMB2 message rides in a 0x00 session message.');
assert.match(failure({ hex: 'de ad be ef 00 00 00 00' }), /^An SMB2 message starts with the bytes fe 53 4d 42/);
assert.equal(failure({ hex: 'fe 53 4d 42 00 40 00 01 00 00' }),
  'The SMB2 header at offset 0 needs 64 bytes; only 10 are present.');
assert.equal(failure({ hex: '00 00 00 64' }),
  'The session message carries 0 bytes after its four-byte header; an SMB2 message needs at least a four-byte protocol id.');
assert.equal(failure({ hex: '00 00 00 08 00 00 00 00' }),
  'The session message does not begin with an SMB2 header (fe 53 4d 42); it starts with 00 00 00 00.');
assert.equal(failure({ hex: hexOf(header({ command: 0x0D, next: 68 })) }),
  'The header at offset 0 sets NextCommand to 68, but a compound SMB2 header must start at least 64 bytes on and on an 8-byte boundary.');
assert.equal(failure({ hex: hexOf(header({ command: 0x0D, next: 200 })) }),
  'NextCommand 200 at offset 0 points past the end of the message, which has 64 bytes left.');

// ---- An independent reader at the same offsets, compared over a seeded sweep.
const reference = (hex) => {
  const numbers = hex.trim().split(/\s+/).filter(Boolean).map((pairText) => parseInt(pairText, 16));
  let body = 0;
  let tail = numbers.length;
  let framed = false;
  if (numbers[0] === 0) {
    framed = true;
    body = 4;
    tail = 4 + Math.min(((numbers[1] & 1) << 16) | (numbers[2] << 8) | numbers[3], numbers.length - 4);
  }
  const u16 = (offset) => numbers[offset] * 256 + numbers[offset + 1];
  const u32 = (offset) => ((numbers[offset] << 24) | (numbers[offset + 1] << 16)
    | (numbers[offset + 2] << 8) | numbers[offset + 3]) >>> 0;
  const u64 = (offset) => {
    let value = 0n;
    for (let index = 0; index < 8; index += 1) value = (value << 8n) | BigInt(numbers[offset + index]);
    return value;
  };
  const messages = [];
  let offset = body;
  while (offset < tail) {
    const flags = u32(offset + 16);
    const next = u32(offset + 20);
    const remaining = tail - offset;
    messages.push({
      offset: offset - body,
      command: u16(offset + 12),
      flags,
      next,
      payload: next === 0 ? remaining - 64 : next - 64,
      credits: u16(offset + 14),
      creditCharge: u16(offset + 6),
      structureSize: u16(offset + 4),
      messageId: u64(offset + 24),
      sessionId: u64(offset + 40),
      treeId: (flags & 2) ? null : u32(offset + 36),
      asyncId: (flags & 2) ? u64(offset + 32) : null
    });
    if (next === 0) break;
    offset += next;
  }
  return {framed, messages};
};

let seed = 20261208;
const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const pick = (list) => list[Math.floor(random() * list.length)];
let swept = 0;
let sweptMessages = 0;
for (let round = 0; round < 200; round += 1) {
  const count = pick([1, 1, 2, 3]);
  let bytes = [];
  for (let index = 0; index < count; index += 1) {
    const payload = random() < 0.5 ? 0 : pick([8, 16, 40]);
    const command = pick([0, 1, 3, 5, 8, 9, 0x0E, 0x10, 0x12]);
    const flags = pick([0, 0, 1, 2, 3, 4, 8]);
    bytes = bytes.concat(
      header({
        command,
        flags,
        creditCharge: pick([0, 1, 2]),
        credits: pick([0, 1, 4, 31, 63]),
        next: index === count - 1 ? 0 : 64 + payload,
        messageId: Math.floor(random() * 2 ** 40),
        treeId: 3,
        sessionId: 0x99
      }),
      new Array(payload).fill(0x5a)
    );
  }
  const hex = random() < 0.7 ? hexOf(shim(bytes, bytes.length)) : hexOf(bytes);
  const actual = decode(hex);
  const expected = reference(hex);
  assert.equal(actual.nbssPresent, expected.framed, 'sweep framing ' + round);
  assert.equal(actual.messageCount, expected.messages.length, 'sweep count ' + round);
  for (let index = 0; index < expected.messages.length; index += 1) {
    const got = actual.messages[index];
    const want = expected.messages[index];
    assert.equal(got.offset, want.offset, 'sweep offset ' + round);
    assert.equal(got.commandCode, want.command, 'sweep command ' + round);
    assert.equal(got.flags, want.flags, 'sweep flags ' + round);
    assert.equal(got.credits, want.credits, 'sweep credits ' + round);
    assert.equal(got.creditCharge, want.creditCharge, 'sweep charge ' + round);
    assert.equal(got.structureSize, want.structureSize, 'sweep structure ' + round);
    assert.equal(got.nextCommand, want.next, 'sweep next ' + round);
    assert.equal(got.payloadBytes, want.payload, 'sweep payload ' + round);
    assert.equal(BigInt(got.messageId), want.messageId, 'sweep message id ' + round);
    assert.equal(BigInt(got.sessionId), want.sessionId, 'sweep session id ' + round);
    if (want.asyncId === null) {
      assert.equal(got.treeId, want.treeId, 'sweep tree id ' + round);
      assert.equal(got.asyncId, null, 'sweep async null ' + round);
    } else {
      assert.equal(got.treeId, null, 'sweep tree null ' + round);
      assert.equal(BigInt(got.asyncId), want.asyncId, 'sweep async id ' + round);
    }
    sweptMessages += 1;
  }
  swept += 1;
}
assert.equal(swept, 200);
assert.ok(sweptMessages > 240, 'the sweep covers more than two hundred headers');

// ---- The catalog record and its cases agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'SMB2 Packet Decoder');
assert.equal(record.category, 'IT & Networking');
assert.equal(record.subcategory, 'Reference');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.equal(record.added, '2026-12-08T08:35:00Z');
assert.equal(record.icon, '\u{1F5C4}\u{FE0F}');
assert.ok(record.description.length > 140, 'description is descriptive');
assert.ok(record.method.includes('NextCommand'), 'method documents the compound offset');
assert.ok(record.method.includes('ASYNC_COMMAND'), 'method documents the async layout');
assert.ok(record.method.includes('browser'), 'method documents local execution');
assert.ok(record.guidance.length > 200 && record.guidance.length < 600, 'guidance stays short');
assert.equal(record.sources.length, 3, 'three sources are cited');
assert.ok(record.sources.every((source) => /^https:\/\/(learn\.microsoft\.com|www\.rfc-editor\.org)\//.test(source.url)),
  'sources are the Microsoft specification and the RFC editor');
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(record.testCases.length, 26, 'catalog case count');
assert.equal(kinds('golden'), 8, 'eight golden cases');
assert.equal(kinds('boundary'), 6, 'six boundary cases');
assert.equal(kinds('validation'), 12, 'twelve validation cases');

let checked = 0;
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const actual = plain(C.build(testCase.input));
  for (const [key, expected] of Object.entries(testCase.expected)) {
    assert.deepEqual(actual[key], expected, testCase.name + ' ' + key);
    checked += 1;
  }
}

// The record's slug, name and aliases must not collide with any other record.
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
for (const tag of ['smb2', 'smb3', 'packet-analysis', 'wire-format']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
assert.equal(catalog.tools.length, 2862, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2601, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'IT & Networking').length, 71, 'IT & Networking count');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/(?:\$\('([A-Za-z][\w-]*)'\))/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 4, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label for="in-hex">/.test(html), 'the hex field has a label');
assert.ok(/<textarea id="in-hex"/.test(html), 'the bytes are a textarea');
assert.ok(/aria-describedby="hex-hint"/.test(html), 'the hint is tied to the field');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main class="tool-container">/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/overflow-wrap:anywhere/.test(html), 'long values wrap instead of clipping');
assert.ok(/var\(--on-accent,#fff\)/.test(html), 'the primary button uses the theme on-accent token');
assert.ok(/@media\(max-width:720px\)/.test(html), 'a small-screen query exists');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(|innerHTML/.test(html),
  'no network, storage, dynamic evaluation or raw HTML sinks');
assert.ok(!/https?:\/\//.test(html), 'no external URLs in the page');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(checked > 60, 'the catalog replays more than sixty field expectations');

console.log('smb2 packet decoder: ' + swept + ' sweep packets, ' + sweptMessages + ' headers, '
  + checked + ' catalog fields, 26 catalog cases and the page contract pass');
