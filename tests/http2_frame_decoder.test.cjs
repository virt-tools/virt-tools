/* HTTP/2 frame decoder: the nine-byte header layout of RFC 9113, the ten
   frame types and their flags, fixed payload sizes, SETTINGS and GOAWAY
   fields, the stream-identifier rules, a builder sweep, the catalog replay
   and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'http2-frame-decoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* h2-core:start */';
const endMarker = '/* h2-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = H2Core;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (text) => plain(C.decode(text));
const failure = (text) => {
  try { run(text); } catch (error) {
    assert.equal(error.constructor.name, 'Error', 'refusals use Error: ' + error.message);
    return error.message;
  }
  return null;
};
const bh = (value) => (value < 16 ? '0' : '') + value.toString(16);
const hexstr = (bytes) => bytes.map(bh).join(' ');
const frame = (type, flags, stream, payload, reserved) => {
  const word = (((reserved ? 0x80000000 : 0) | (stream & 0x7fffffff)) >>> 0);
  const length = payload.length;
  return [(length >>> 16) & 0xff, (length >>> 8) & 0xff, length & 0xff, type, flags,
    (word >>> 24) & 0xff, (word >>> 16) & 0xff, (word >>> 8) & 0xff, word & 0xff, ...payload];
};
const fr = (type, flags, stream, payload, reserved) => hexstr(frame(type, flags, stream, payload, reserved));
const DEFAULT = C.DEFAULT_HEX;

// ---- Published constants and tables.
assert.equal(C.MAX_FRAMES, 64, 'the frame cap');
assert.equal(Object.keys(C.TYPES).length, 10, 'ten frame types');
assert.equal(C.TYPES[0], 'DATA');
assert.equal(C.TYPES[4], 'SETTINGS');
assert.equal(C.TYPES[9], 'CONTINUATION');
assert.equal(Object.keys(C.ERROR_CODES).length, 14, 'fourteen error codes');
assert.equal(C.ERROR_CODES[0], 'NO_ERROR');
assert.equal(C.ERROR_CODES[8], 'CANCEL');
assert.equal(C.ERROR_CODES[13], 'HTTP_1_1_REQUIRED');
assert.equal(Object.keys(C.SETTINGS).length, 6, 'six defined settings');
assert.equal(C.SETTINGS[5].name, 'MAX_FRAME_SIZE');
assert.equal(Object.keys(C.FLAGS[1]).length, 4, 'HEADERS defines four flags');
assert.deepEqual(plain(C.flagsFor(1, 0x25).names), ['END_STREAM', 'END_HEADERS', 'PRIORITY']);
assert.deepEqual(plain(C.flagsFor(1, 0x25).names), ['END_STREAM', 'END_HEADERS', 'PRIORITY']);
assert.equal(C.flagsFor(0, 0x10).unknown, 0x10, 'undefined flag bits are reported');
assert.equal(C.flagsFor(8, 1).unknown, 1, 'WINDOW_UPDATE defines no flags');
assert.match(DEFAULT, /^[0-9a-f ]+$/, 'the default example is hex');

// ---- The default trace: SETTINGS, WINDOW_UPDATE, HEADERS.
const sample = run(DEFAULT);
assert.equal(sample.frameCount, 3);
assert.equal(sample.byteLength, 49);
assert.equal(sample.payloadBytes, 22, 'the payload sum excludes the nine-byte headers');
assert.deepEqual(sample.streamIds, [0, 1]);
assert.equal(sample.headline, 'SETTINGS > WINDOW_UPDATE > HEADERS');
assert.equal(sample.subline, '3 frames, 49 bytes; streams 0, 1');
assert.deepEqual(sample.notes, []);
assert.equal(sample.frames[0].offset, 0);
assert.equal(sample.frames[1].offset, 21);
assert.equal(sample.frames[2].offset, 34);
assert.equal(sample.frames[0].summary, '2 settings: MAX_CONCURRENT_STREAMS=100, INITIAL_WINDOW_SIZE=65536');
assert.equal(sample.frames[0].detail.settings[0].value, 100);
assert.equal(sample.frames[1].summary, 'increment 65536');
assert.equal(sample.frames[2].streamId, 1);
assert.deepEqual(sample.frames[2].flagNames, ['END_STREAM', 'END_HEADERS']);
assert.equal(sample.frames[2].detail.headerBlockLength, 6);

// ---- DATA: padding is excluded from the data length.
const padded = run(fr(0, 0x9, 1, [3, 0x68, 0x69, 0, 0, 0]));
assert.equal(padded.frames[0].summary, '2 data bytes, 3 padding bytes');
assert.equal(padded.frames[0].detail.dataLength, 2);
assert.equal(padded.frames[0].detail.padLength, 3);
assert.deepEqual(padded.frames[0].flagNames, ['END_STREAM', 'PADDED']);
const emptyData = run(fr(0, 0, 1, []));
assert.equal(emptyData.frames[0].summary, '0 data bytes');
assert.equal(emptyData.frames[0].length, 0);

// ---- HEADERS: padding, exclusive priority and the fragment length.
const headers = run(fr(1, 0x28, 3, [2, 0x80, 0, 0, 5, 15, 0x82, 0x84, 0, 0]));
assert.equal(headers.frames[0].summary,
  '2 header block bytes, priority on stream 5 at weight 16, exclusive, 2 padding bytes');
assert.equal(headers.frames[0].detail.priority.dependency, 5);
assert.equal(headers.frames[0].detail.priority.weight, 16);
assert.equal(headers.frames[0].detail.priority.exclusive, true);
assert.equal(headers.frames[0].detail.padLength, 2);
assert.equal(headers.frames[0].detail.headerBlockLength, 2);
const plainHeaders = run(fr(1, 0x4, 5, [0x82, 0x86]));
assert.equal(plainHeaders.frames[0].summary, '2 header block bytes');
assert.equal(plainHeaders.frames[0].detail.priority, null);

// ---- PRIORITY, RST_STREAM, PING, GOAWAY and WINDOW_UPDATE fields.
const priority = run(fr(2, 0, 5, [0, 0, 0, 3, 219]));
assert.equal(priority.frames[0].summary, 'priority on stream 3 at weight 220');
assert.equal(priority.frames[0].detail.priority.weight, 220);
assert.equal(priority.frames[0].detail.priority.exclusive, false);
const exclusive = run(fr(2, 0, 5, [0x80, 0, 0, 5, 0]));
assert.equal(exclusive.frames[0].detail.priority.exclusive, true);
assert.equal(exclusive.frames[0].detail.priority.dependency, 5);
assert.equal(exclusive.frames[0].detail.priority.weight, 1, 'a weight byte of 0 means weight 1');
const rst = run(fr(3, 0, 7, [0, 0, 0, 8]));
assert.equal(rst.frames[0].summary, 'error CANCEL (0x0008)');
assert.equal(rst.frames[0].detail.errorCode, 8);
const unknownRst = run(fr(3, 0, 7, [0, 0, 0, 0x20]));
assert.equal(unknownRst.frames[0].summary, 'error unknown code 0x0020');
const ping = run(fr(6, 0, 0, [1, 2, 3, 4, 5, 6, 7, 8]));
assert.equal(ping.frames[0].summary, 'opaque data 01 02 03 04 05 06 07 08');
const pingAck = run(fr(6, 1, 0, [0, 0, 0, 0, 0, 0, 0, 0]));
assert.deepEqual(pingAck.frames[0].flagNames, ['ACK']);
const goaway = run(fr(7, 0, 0, [0, 0, 0, 1, 0, 0, 0, 0, ...Buffer.from('goaway')]));
assert.equal(goaway.frames[0].summary, 'last stream 1, error NO_ERROR (0x0000), 6 debug bytes');
assert.equal(goaway.frames[0].detail.debugText, 'goaway');
assert.equal(goaway.frames[0].detail.lastStreamId, 1);
const noDebug = run(fr(7, 0, 0, [0, 0, 0, 2, 0, 0, 0, 0]));
assert.equal(noDebug.frames[0].summary, 'last stream 2, error NO_ERROR (0x0000), no debug data');
const binaryDebug = run(fr(7, 0, 0, [0, 0, 0, 2, 0, 0, 0, 0, 0xff]));
assert.equal(binaryDebug.frames[0].detail.debugText, null);
assert.equal(binaryDebug.frames[0].detail.debugLength, 1);
const window = run(fr(8, 0, 0, [0, 1, 0, 0]));
assert.equal(window.frames[0].summary, 'increment 65536');
const maxWindow = run(fr(8, 0, 1, [0x7f, 0xff, 0xff, 0xff]));
assert.equal(maxWindow.frames[0].detail.increment, 2147483647);

// ---- SETTINGS entries, the ACK form and value-range notes.
const ack = run(fr(4, 1, 0, []));
assert.equal(ack.frames[0].summary, 'acknowledgement, no settings');
assert.equal(ack.frames[0].detail.ack, true);
const emptySettings = run(fr(4, 0, 0, []));
assert.equal(emptySettings.frames[0].summary, 'no settings');
const unknownSetting = run(fr(4, 0, 0, [0, 9, 0, 0, 0, 5]));
assert.equal(unknownSetting.frames[0].summary, '1 setting: 0x0009=5');
const pushTwo = run(fr(4, 0, 0, [0, 2, 0, 0, 0, 2]));
assert.match(pushTwo.notes[0], /ENABLE_PUSH=2/);
const hugeWindow = run(fr(4, 0, 0, [0, 4, 0x80, 0, 0, 0]));
assert.match(hugeWindow.notes[0], /INITIAL_WINDOW_SIZE=2147483648/);
const smallFrames = run(fr(4, 0, 0, [0, 5, 0, 0, 0x3f, 0xff]));
assert.match(smallFrames.notes[0], /MAX_FRAME_SIZE=16383/);
const goodSettings = run(fr(4, 0, 0, [0, 5, 0, 1, 0, 0]));
assert.deepEqual(goodSettings.notes, []);

// ---- CONTINUATION, PUSH_PROMISE and unknown frame types.
const continuation = run(fr(9, 4, 1, [0x82]));
assert.equal(continuation.frames[0].summary, '1 header block byte');
assert.deepEqual(continuation.frames[0].flagNames, ['END_HEADERS']);
const push = run(fr(5, 4, 1, [0, 0, 0, 2, 0x82, 0x84, 0x86]));
assert.equal(push.frames[0].summary, 'promised stream 2, 3 header block bytes');
assert.equal(push.frames[0].detail.promisedStreamId, 2);
const pushPadded = run(fr(5, 0xc, 1, [1, 0, 0, 0, 9, 0x82, 0]));
assert.equal(pushPadded.frames[0].summary, 'promised stream 9, 1 header block byte, 1 padding byte');
const unknown = run(fr(11, 0, 0, [9, 9]));
assert.equal(unknown.frames[0].typeName, 'UNKNOWN');
assert.equal(unknown.frames[0].known, false);
assert.equal(unknown.frames[0].summary, '2 payload bytes, type not decoded');
assert.match(unknown.notes[0], /frame type 11/);

// ---- Stream-identifier rules and reserved bits.
const dataZero = run(fr(0, 0, 0, [1]));
assert.match(dataZero.notes[0], /DATA on stream 0/);
const settingsThree = run(fr(4, 0, 3, []));
assert.match(settingsThree.notes[0], /SETTINGS on stream 3/);
const pingZero = run(fr(6, 0, 0, [0, 0, 0, 0, 0, 0, 0, 0]));
assert.deepEqual(pingZero.notes, []);
const windowZero = run(fr(8, 0, 0, [0, 0, 0, 1]));
assert.deepEqual(windowZero.notes, [], 'WINDOW_UPDATE may address the connection');
const reserved = run(fr(0, 0, 1, [1], true));
assert.equal(reserved.frames[0].reserved, true);
assert.equal(reserved.frames[0].streamId, 1);
assert.match(reserved.notes[0], /^Frame 1 has the reserved bit set/);
const undef = run(fr(0, 0x10, 1, [1]));
assert.equal(undef.frames[0].unknownFlags, 0x10);
assert.match(undef.notes[0], /undefined flag bits 0x0010/);
const zeroUpdate = run(fr(8, 0, 1, [0, 0, 0, 0]));
assert.match(zeroUpdate.notes[0], /increment of 0/);
const selfDependency = run(fr(2, 0, 5, [0, 0, 0, 5, 0]));
assert.match(selfDependency.notes[0], /depend on itself/);
const goawayReserved = run(fr(7, 0, 0, [0x80, 0, 0, 1, 0, 0, 0, 0]));
assert.match(goawayReserved.notes[0], /reserved bit above the last-stream identifier/);
const promisedReserved = run(fr(5, 4, 1, [0x80, 0, 0, 2, 0x82]));
assert.match(promisedReserved.notes[0], /reserved bit above the promised stream identifier/);

// ---- Refusals carry the page's own wording.
assert.equal(failure(''),
  'Paste the hex bytes of at least one HTTP/2 frame, such as 00 00 0c 04 00 00 00 00 00.');
assert.equal(failure('zz'), '"zz" is not a hex byte.');
assert.equal(failure('00 0'), '"0" has an odd number of hex digits.');
assert.equal(failure('00 00 0c 04 00 00 00 00'),
  'Frame 1 starts at byte 0 but only 8 bytes remain; the frame header is nine bytes.');
assert.equal(failure('00 00 0a 00 00 00 00 00 01 01 02 03 04'),
  'Frame 1 declares a 10-byte payload but only 4 bytes follow its header.');
assert.equal(failure(fr(4, 0, 0, [0, 1, 0, 0, 0])),
  'Frame 1 is a SETTINGS frame whose payload is 5 bytes; settings come in six-byte entries, so the payload must be a multiple of six.');
assert.equal(failure(fr(4, 1, 0, [0, 1, 0, 0, 0, 1])),
  'Frame 1 sets the SETTINGS ACK flag but carries 6 payload bytes; an acknowledgement has an empty payload.');
assert.equal(failure(fr(6, 0, 0, [1, 2, 3, 4, 5, 6, 7])),
  'Frame 1 is a PING frame of 7 bytes; a PING payload is exactly eight bytes.');
assert.equal(failure(fr(3, 0, 1, [0, 0, 0])),
  'Frame 1 is a RST_STREAM frame of 3 bytes; a RST_STREAM payload is exactly four bytes.');
assert.equal(failure(fr(2, 0, 1, [0, 0, 0, 0])),
  'Frame 1 is a PRIORITY frame of 4 bytes; a PRIORITY payload is exactly five bytes.');
assert.equal(failure(fr(8, 0, 0, [0, 0, 0])),
  'Frame 1 is a WINDOW_UPDATE frame of 3 bytes; a WINDOW_UPDATE payload is exactly four bytes.');
assert.equal(failure(fr(7, 0, 0, [0, 0, 0, 1, 0, 0, 0])),
  'Frame 1 is a GOAWAY frame of 7 bytes; a GOAWAY payload starts with eight bytes of last-stream identifier and error code.');
assert.equal(failure(fr(0, 8, 1, [])),
  'Frame 1 sets the PADDED flag but carries no payload, so the pad length byte is missing.');
assert.equal(failure(fr(0, 8, 1, [5, 0, 0])),
  'Frame 1 declares 5 bytes of padding in a 3-byte payload; the padding must fit after the pad length byte.');
assert.equal(failure(fr(1, 0x24, 1, [0, 0, 0, 0])),
  'Frame 1 sets the PRIORITY flag but carries only 4 bytes before the header block; the priority fields take five bytes.');
assert.equal(failure(fr(5, 0, 1, [0, 0, 1])),
  'Frame 1 is a PUSH_PROMISE frame with only 3 bytes before the header block; the promised stream identifier takes four bytes.');
assert.equal(failure(fr(5, 8, 1, [])),
  'Frame 1 sets the PADDED flag but carries no payload, so the pad length byte is missing.');

// ---- The frame cap, measured in whole frames.
const atCap = Array.from({ length: 64 }, () => fr(0, 0, 1, [1])).join(' ');
assert.equal(run(atCap).frameCount, 64);
assert.equal(failure(Array.from({ length: 65 }, () => fr(0, 0, 1, [1])).join(' ')),
  'Paste at most 64 frames.');
const twoHeaders = run(fr(1, 0x4, 1, [0x82]) + ' ' + fr(1, 0x4, 3, [0x84]));
assert.equal(twoHeaders.headline, 'HEADERS > HEADERS');
assert.deepEqual(twoHeaders.streamIds, [1, 3]);
const five = run(Array.from({ length: 5 }, () => fr(9, 4, 1, [0x82])).join(' '));
assert.equal(five.headline, '5 frames', 'more than four names collapse to a count');

// ---- Offset labels and separators are tolerated.
const labelled = run('0000: 00 00 00 04 01 00 00 00 00');
assert.equal(labelled.frameCount, 1, 'offset labels are skipped');
assert.equal(labelled.frames[0].typeName, 'SETTINGS');
assert.equal(labelled.frames[0].summary, 'acknowledgement, no settings');

// ---- A seeded builder sweep: encode fields, then demand them back.
let seed = 20261203;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const randomInt = (limit) => Math.floor(random() * limit);
const pick = (values) => values[randomInt(values.length)];

function randomBytes(count) {
  return Array.from({ length: count }, () => randomInt(256));
}

function randomFrame() {
  const type = randomInt(10);
  const stream = type === 4 || type === 6 || type === 7 ? 0 : 1 + randomInt(1000);
  let flags = 0, payload = [];
  if (type === 0) {
    flags = pick([0, 1, 8, 9]);
    const data = randomBytes(randomInt(9));
    if (flags & 8) {
      const pad = randomInt(4);
      payload = [pad, ...data, ...randomBytes(pad)];
    } else payload = data;
  } else if (type === 1) {
    flags = pick([0, 1, 4, 5, 0x20, 0x24, 0x28, 0x2c]);
    const fragment = randomBytes(randomInt(6));
    const priority = (flags & 0x20) ? [(random() < 0.5 ? 0x80 : 0) | (randomInt(3) & 0x7f), 0, 0, 3, randomInt(256)] : [];
    if (flags & 8) {
      const pad = randomInt(4);
      payload = [pad, ...priority, ...fragment, ...randomBytes(pad)];
    } else payload = [...priority, ...fragment];
  } else if (type === 2) {
    payload = [(random() < 0.5 ? 0x80 : 0) | 3, 0, 0, randomInt(256), randomInt(256)];
  } else if (type === 3) {
    payload = [0, 0, 0, randomInt(14)];
  } else if (type === 4) {
    const count = randomInt(4);
    for (let index = 0; index < count; index += 1) {
      payload.push(0, 1 + randomInt(6), ...randomBytes(4));
    }
  } else if (type === 5) {
    flags = pick([4, 0xc]);
    const fragment = randomBytes(randomInt(5));
    if (flags & 8) {
      const pad = randomInt(3);
      payload = [pad, 0, 0, 0, 1 + randomInt(100), ...fragment, ...randomBytes(pad)];
    } else payload = [0, 0, 0, 1 + randomInt(100), ...fragment];
  } else if (type === 6) {
    payload = randomBytes(8);
  } else if (type === 7) {
    payload = [0, 0, 0, randomInt(16), ...randomBytes(4), ...randomBytes(randomInt(5))];
  } else if (type === 8) {
    payload = [(randomInt(256)), randomInt(256), randomInt(256), randomInt(256)];
    payload[0] &= 0x7f;
  } else {
    flags = pick([0, 4]);
    payload = randomBytes(randomInt(6));
  }
  return { type, flags, stream, payload };
}

function expectedFlags(type, flags) {
  const table = C.FLAGS[type] || {};
  return Object.keys(table).map(Number).filter((bit) => flags & bit).map((bit) => table[bit]);
}

let swept = 0;
for (let iteration = 0; iteration < 300; iteration += 1) {
  const count = 1 + randomInt(4);
  const built = [], bytes = [];
  for (let index = 0; index < count; index += 1) {
    const item = randomFrame();
    built.push(item);
    bytes.push(...frame(item.type, item.flags, item.stream, item.payload));
  }
  const decoded = run(hexstr(bytes));
  assert.equal(decoded.frameCount, count, 'sweep frame count ' + iteration);
  assert.equal(decoded.byteLength, bytes.length, 'sweep byte length ' + iteration);
  assert.equal(decoded.payloadBytes, built.reduce((sum, item) => sum + item.payload.length, 0),
    'sweep payload bytes ' + iteration);
  const expectedStreams = Array.from(new Set(built.map((item) => item.stream))).sort((a, b) => a - b);
  assert.deepEqual(decoded.streamIds, expectedStreams, 'sweep streams ' + iteration);
  const names = built.map((item) => C.TYPES[item.type]);
  assert.equal(decoded.headline, names.length <= 4 ? names.join(' > ') : count + ' frames',
    'sweep headline ' + iteration);
  let offset = 0;
  built.forEach((item, index) => {
    const actual = decoded.frames[index];
    assert.equal(actual.offset, offset, 'sweep offset ' + iteration + '/' + index);
    assert.equal(actual.length, item.payload.length, 'sweep length ' + iteration + '/' + index);
    assert.equal(actual.type, item.type);
    assert.equal(actual.typeName, C.TYPES[item.type]);
    assert.equal(actual.streamId, item.stream);
    assert.equal(actual.flags, item.flags);
    assert.deepEqual(actual.flagNames, expectedFlags(item.type, item.flags),
      'sweep flags ' + iteration + '/' + index);
    offset += 9 + item.payload.length;
  });
  assert.equal(offset, bytes.length);
  swept += 1;
}
assert.equal(swept, 300);

// ---- The catalog record and its cases agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'HTTP/2 Frame Decoder');
assert.equal(record.category, 'Networking');
assert.equal(record.subcategory, 'Packet analysis');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.equal(record.added, '2026-12-03T19:14:00Z');
assert.ok(record.method.includes('RFC 9113'), 'method names the standard');
assert.ok(record.method.includes('HPACK'), 'method states that HPACK is not decoded');
assert.ok(record.method.includes('browser'), 'method documents local execution');
assert.ok(record.guidance.length > 200, 'guidance covers the limits');
assert.ok(record.guidance.length < 600, 'guidance stays short enough for the banner');
assert.equal(record.sources.length, 2);
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url)), 'sources carry fetched URLs');
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(record.testCases.length, 22, 'catalog case count');
assert.equal(kinds('golden'), 12, 'twelve golden cases');
assert.equal(kinds('boundary'), 3, 'three boundary cases');
assert.equal(kinds('validation'), 7, 'seven validation cases');

const getPath = (value, dotted) => dotted.split('.').reduce((node, key) => node[key], value);
let checked = 0;
for (const testCase of record.testCases) {
  const text = testCase.input.hex;
  if (testCase.kind === 'validation') {
    assert.equal(failure(text), testCase.expectedError, testCase.name);
    continue;
  }
  const actual = run(text);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    assert.deepEqual(getPath(actual, key), expected, testCase.name + ' ' + key);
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
for (const tag of ['networking', 'http2', 'packet-analysis', 'wire-format']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
assert.equal(catalog.tools.length, 2706, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2445, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Networking').length, 65, 'Networking count');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 8, 'the page looks up its controls');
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
assert.ok(/overflow-x:auto/.test(html), 'the frame table scrolls instead of clipping');
assert.ok(/pre-wrap/.test(html), 'the pasted bytes wrap instead of clipping');
assert.equal((html.match(/<textarea/g) || []).length, 1, 'one textarea');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(html.includes('RFC 9113'), 'the method names the standard');
assert.ok(html.includes('HPACK'), 'the method names the undecoded block');
assert.ok(checked > 30, 'the catalog replays more than thirty field expectations');

console.log('http2-frame-decoder: all checks passed (' + swept + ' sweep cases, ' + checked + ' catalog fields)');
