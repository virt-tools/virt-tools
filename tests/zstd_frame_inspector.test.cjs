/* Zstandard frame inspector: the RFC 8878 frame header, window descriptor,
   block headers, skippable frames, real encoder fixtures, a builder oracle over
   randomised frames, defect messages, catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'zstd-frame-inspector';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* zstd-frame-core:start */';
const endMarker = '/* zstd-frame-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn ZstdFrameCore;\n})')();

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const plain = (value) => JSON.parse(JSON.stringify(value));
const inspect = (text) => plain(C.inspect({ text }));
const failure = (text) => {
  try { inspect(text); } catch (error) { return error.message; }
  return null;
};
const levels = (report, level) => report.problems.filter((entry) => entry.level === level);
const messages = (report) => report.problems.map((entry) => entry.text).join(' | ');

// ---------- The frame the page ships as its example.
const exampleMatch = html.match(/var EXAMPLE = "([0-9a-f]+)"/);
assert.ok(exampleMatch, 'the page ships an example');
const EXAMPLE = exampleMatch[1];
assert.equal(EXAMPLE, '502a4d1816000000766972742d746f6f6c73206578616d706c6520736b2128b52ffd640007350200a4037a7374616e64617264206672616d6520696e73706563746f723a20626c6f636b732c20636865636b73756d732c20736b69707061626c65732e0a0200bd0fe18f8b9882029887c538', 'example bytes');

const sample = inspect(EXAMPLE);
assert.equal(sample.byteCount, 114, 'example byte count');
assert.equal(sample.totals.frames, 2, 'example frame count');
assert.equal(sample.totals.zstd, 1, 'one Zstandard frame in the example');
assert.equal(sample.totals.skippable, 1, 'one skippable frame in the example');
assert.equal(sample.frames[0].kind, 'skippable', 'the example opens with a skippable frame');
assert.equal(sample.frames[0].userDataBytes, 22, 'skippable user data');
assert.equal(sample.frames[0].bytes, 30, 'skippable frame size');
assert.equal(sample.frames[1].kind, 'zstd', 'second frame is Zstandard');
assert.equal(sample.frames[1].offset, 30, 'the Zstandard frame starts after the skippable frame');
assert.equal(sample.frames[1].descriptor, 0x64, 'example descriptor');
assert.equal(sample.frames[1].singleSegment, true, 'example is single segment');
assert.equal(sample.frames[1].contentSize, 2048, 'example content size');
assert.equal(sample.frames[1].windowSize, 2048, 'single segment window is the content size');
assert.equal(sample.frames[1].checksum, '0x38c58798', 'example checksum');
assert.equal(sample.totals.declared, 2048, 'declared total');
assert.equal(sample.totals.blocks, 1, 'one block');
assert.equal(sample.frames[1].blocks[0].type, 2, 'a compressed block');
assert.equal(sample.frames[1].blocks[0].last, true, 'the only block is the last');
assert.equal(sample.totals.frameBytes, 114, 'every byte belongs to a frame');
assert.equal(sample.errorCount, 0, 'the example is clean');
assert.equal(sample.warningCount, 0, 'the example raises no warning');

// ---------- Frames written by zstd 1.5.7 with `zstd -l -v` as the independent oracle.
const REAL = [
  {
    name: 'hello, level 1',
    hex: '28b52ffd241e6d00003868656c6c6f200a0100a94b111a4872ab',
    bytes: 26,
    contentSize: 30,
    checksum: '0xab72481a',
    blockSize: 13,
    descriptor: 0x24,
  },
  {
    name: '4096 zero bytes without a checksum',
    hex: '28b52ffd60000f4d00001000000100fbf70116',
    bytes: 19,
    contentSize: 4096,
    checksum: null,
    blockSize: 9,
    descriptor: 0x60,
  },
  {
    name: 'an HTML snippet at level 1',
    hex: '28b52ffd247605020014033c68746d6c3e3c626f64793e3c703e7a7374616e64617264206672616d6520696e73706563746f723c2f703e3c2f2f0a3c0400f2ea0015c1ab2eb31a941ef51b0bcf',
    bytes: 77,
    contentSize: 118,
    checksum: '0xcf0b1bf5',
    blockSize: 64,
    descriptor: 0x24,
  },
];
for (const fixture of REAL) {
  const report = inspect(fixture.hex);
  assert.equal(report.byteCount, fixture.bytes, fixture.name + ': byte count');
  assert.equal(report.totals.frames, 1, fixture.name + ': one frame');
  assert.equal(report.totals.frameBytes, fixture.bytes, fixture.name + ': the frame spans the file');
  const frame = report.frames[0];
  assert.equal(frame.descriptor, fixture.descriptor, fixture.name + ': descriptor');
  assert.equal(frame.contentSize, fixture.contentSize, fixture.name + ': content size');
  assert.equal(frame.checksum, fixture.checksum, fixture.name + ': checksum');
  assert.equal(frame.blocks.length, 1, fixture.name + ': block count');
  assert.equal(frame.blocks[0].size, fixture.blockSize, fixture.name + ': block size');
  assert.equal(frame.singleSegment, true, fixture.name + ': single segment');
  assert.equal(report.errorCount + report.warningCount, 0, fixture.name + ': no problems');
}

// ---------- A builder that writes frames from the RFC and records what the page must report.
function le(value, width) {
  const out = [];
  for (let index = 0; index < width; index += 1) {
    out.push(Math.floor(value / Math.pow(256, index)) % 256);
  }
  return out;
}
const FCS_FLAG = { 0: 0, 1: 0, 2: 1, 4: 2, 8: 3 };
const DICT_FLAG = { 0: 0, 1: 1, 2: 2, 4: 3 };
function buildFrame(options = {}) {
  const o = Object.assign({
    singleSegment: true,
    fcsFieldSize: 1,
    contentSize: 7,
    windowExponent: 0,
    windowMantissa: 0,
    dictFieldSize: 0,
    dictionaryId: 0,
    checksum: null,
    unused: false,
    reserved: false,
    blocks: [{ type: 0, size: 4 }],
  }, options);
  assert.ok(!o.singleSegment || o.fcsFieldSize >= 1, 'single segment needs a content size');
  assert.ok(o.fcsFieldSize !== 1 || o.contentSize < 256, 'a one-byte content size fits a byte');
  assert.ok(o.fcsFieldSize === 0 || FCS_FLAG[o.fcsFieldSize] !== undefined, 'fcs field size');
  const out = [0x28, 0xb5, 0x2f, 0xfd];
  const descriptor = (FCS_FLAG[o.fcsFieldSize] << 6)
    | (o.singleSegment ? 0x20 : 0)
    | (o.unused ? 0x10 : 0)
    | (o.reserved ? 0x08 : 0)
    | (o.checksum === null ? 0 : 0x04)
    | DICT_FLAG[o.dictFieldSize];
  out.push(descriptor);
  if (!o.singleSegment) out.push((o.windowExponent << 3) | o.windowMantissa);
  for (const byte of le(o.dictionaryId, o.dictFieldSize)) out.push(byte);
  if (o.fcsFieldSize === 1) out.push(o.contentSize);
  else if (o.fcsFieldSize === 2) for (const byte of le(o.contentSize - 256, 2)) out.push(byte);
  else if (o.fcsFieldSize === 4) for (const byte of le(o.contentSize, 4)) out.push(byte);
  else if (o.fcsFieldSize === 8) for (const byte of le(o.contentSize, 8)) out.push(byte);
  o.blocks.forEach((block, index) => {
    const last = index === o.blocks.length - 1 ? 1 : 0;
    const header = block.size * 8 + block.type * 2 + last;
    for (const byte of le(header, 3)) out.push(byte);
    if (block.type === 0) for (let count = 0; count < block.size; count += 1) out.push(0x41 + (count % 26));
    else if (block.type === 1) out.push(0x7a);
    else if (block.type === 2) for (let count = 0; count < block.size; count += 1) out.push(0x80 + (count % 20));
  });
  if (o.checksum !== null) for (const byte of le(o.checksum, 4)) out.push(byte);
  const windowBase = Math.pow(2, 10 + o.windowExponent);
  const expected = {
    descriptor,
    contentSize: o.fcsFieldSize === 0 ? null : o.contentSize,
    dictionaryId: o.dictFieldSize === 0 ? null : o.dictionaryId,
    checksum: o.checksum === null ? null : '0x' + (o.checksum >>> 0).toString(16).padStart(8, '0'),
    windowSize: o.singleSegment ? o.contentSize : windowBase + (windowBase / 8) * o.windowMantissa,
    blockTypes: o.blocks.map((block) => block.type),
    blockSizes: o.blocks.map((block) => block.size),
    bytes: out.length,
  };
  return { hex: out.map((byte) => byte.toString(16).padStart(2, '0')).join(''), expected };
}
function hexOf(bytes) {
  return bytes.map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

// Header variants, one at a time.
const variants = [
  { name: 'single segment, one-byte content size', options: { contentSize: 7 } },
  { name: 'single segment, two-byte content size with the 256 offset', options: { fcsFieldSize: 2, contentSize: 300 } },
  { name: 'single segment, four-byte content size', options: { fcsFieldSize: 4, contentSize: 65535, blocks: [{ type: 2, size: 12 }] } },
  { name: 'single segment, eight-byte content size', options: { fcsFieldSize: 8, contentSize: 1, blocks: [{ type: 0, size: 1 }] } },
  { name: 'window descriptor, no content size', options: { singleSegment: false, fcsFieldSize: 0, windowExponent: 9, windowMantissa: 0 } },
  { name: 'window descriptor with a mantissa', options: { singleSegment: false, fcsFieldSize: 0, windowExponent: 3, windowMantissa: 5 } },
  { name: 'window descriptor with a checksum', options: { singleSegment: false, fcsFieldSize: 0, windowExponent: 0, windowMantissa: 7, checksum: 0xdeadbeef } },
  { name: 'one-byte dictionary ID', options: { dictFieldSize: 1, dictionaryId: 13 } },
  { name: 'two-byte dictionary ID', options: { dictFieldSize: 2, dictionaryId: 4096 } },
  { name: 'four-byte dictionary ID', options: { dictFieldSize: 4, dictionaryId: 2147483904 } },
  { name: 'raw, RLE and compressed blocks', options: { contentSize: 40, blocks: [{ type: 0, size: 5 }, { type: 1, size: 12 }, { type: 2, size: 9 }] } },
];
for (const variant of variants) {
  const built = buildFrame(variant.options);
  const report = inspect(built.hex);
  assert.equal(report.totals.frames, 1, variant.name + ': one frame');
  assert.equal(report.byteCount, built.expected.bytes, variant.name + ': byte count');
  assert.equal(report.totals.frameBytes, built.expected.bytes, variant.name + ': frame bytes');
  const frame = report.frames[0];
  assert.equal(frame.descriptor, built.expected.descriptor, variant.name + ': descriptor');
  assert.equal(frame.contentSize, built.expected.contentSize, variant.name + ': content size');
  assert.equal(frame.windowSize, built.expected.windowSize, variant.name + ': window size');
  assert.equal(frame.dictionaryId, built.expected.dictionaryId, variant.name + ': dictionary ID');
  assert.equal(frame.checksum, built.expected.checksum, variant.name + ': checksum');
  assert.equal(frame.blocks.map((block) => block.type).join(','), built.expected.blockTypes.join(','), variant.name + ': block types');
  assert.equal(frame.blocks.map((block) => block.size).join(','), built.expected.blockSizes.join(','), variant.name + ': block sizes');
  assert.equal(frame.blocks[frame.blocks.length - 1].last, true, variant.name + ': last block flag');
  assert.equal(frame.blocks.filter((block) => block.last).length, 1, variant.name + ': exactly one last block');
  assert.equal(report.errorCount, 0, variant.name + ': no error');
}

// The two-byte content size really does carry the implicit 256.
assert.equal(inspect(buildFrame({ fcsFieldSize: 2, contentSize: 256 }).hex).frames[0].contentSize, 256, '256 is the bottom of the two-byte range');
assert.equal(inspect(buildFrame({ fcsFieldSize: 2, contentSize: 65791 }).hex).frames[0].contentSize, 65791, '65791 is the top of the two-byte range');

// The window formula from the RFC, at both ends of the descriptor.
for (const exponent of [0, 1, 5, 7, 15, 31]) {
  for (const mantissa of [0, 1, 3, 7]) {
    const built = buildFrame({ singleSegment: false, fcsFieldSize: 0, windowExponent: exponent, windowMantissa: mantissa });
    const frame = inspect(built.hex).frames[0];
    assert.equal(frame.windowLog, 10 + exponent, 'window log');
    assert.equal(frame.windowMantissa, mantissa, 'window mantissa');
    assert.equal(frame.windowSize, Math.pow(2, 10 + exponent) * (1 + mantissa / 8), 'window size');
  }
}

// Known decoded bytes only cover raw and RLE blocks.
const mixed = buildFrame({ contentSize: 40, blocks: [{ type: 0, size: 5 }, { type: 1, size: 12 }, { type: 2, size: 9 }] });
assert.equal(inspect(mixed.hex).frames[0].knownDecoded, 17, 'raw and RLE blocks decode to their declared sizes');

// ---------- Randomised builder sweep: writer and reader must agree on every field.
let rngState = 0x2545f491;
function random() {
  rngState ^= rngState << 13; rngState >>>= 0;
  rngState ^= rngState >>> 17;
  rngState ^= rngState << 5; rngState >>>= 0;
  return rngState / 4294967296;
}
function pick(list) { return list[Math.floor(random() * list.length)]; }
const sweep = 400;
for (let trial = 0; trial < sweep; trial += 1) {
  const singleSegment = random() < 0.6;
  const fcsFieldSize = pick(singleSegment ? [1, 2, 4, 8] : [0, 2, 4, 8]);
  const contentSize = fcsFieldSize === 0 ? 0 : (fcsFieldSize === 1 ? Math.floor(random() * 256) : fcsFieldSize === 2 ? 256 + Math.floor(random() * 2000) : Math.floor(random() * 70000) + 1);
  const dictFieldSize = pick([0, 0, 1, 2, 4]);
  const dictionaryId = dictFieldSize === 0 ? 0 : Math.floor(random() * (dictFieldSize === 1 ? 256 : dictFieldSize === 2 ? 65536 : 4294967296));
  const blockCount = 1 + Math.floor(random() * 6);
  const blocks = [];
  for (let index = 0; index < blockCount; index += 1) {
    const type = pick([0, 1, 2]);
    blocks.push({ type, size: type === 1 ? 1 + Math.floor(random() * 3000) : Math.floor(random() * 3000) });
  }
  const options = {
    singleSegment,
    fcsFieldSize,
    contentSize,
    windowExponent: Math.floor(random() * 16),
    windowMantissa: Math.floor(random() * 8),
    dictFieldSize,
    dictionaryId,
    checksum: random() < 0.5 ? Math.floor(random() * 4294967296) : null,
    unused: false,
    reserved: false,
    blocks,
  };
  const built = buildFrame(options);
  // A declared content size that disagrees with raw and RLE blocks is a real
  // warning; keep the sweep clean by trusting the declared size only when the
  // frame also carries a compressed block.
  const report = inspect(built.hex);
  const frame = report.frames[0];
  assert.equal(frame.descriptor, built.expected.descriptor, 'sweep descriptor');
  assert.equal(frame.contentSize, built.expected.contentSize, 'sweep content size');
  assert.equal(frame.windowSize, built.expected.windowSize, 'sweep window');
  assert.equal(frame.dictionaryId, built.expected.dictionaryId, 'sweep dictionary');
  assert.equal(frame.checksum, built.expected.checksum, 'sweep checksum');
  assert.equal(frame.blocks.length, blockCount, 'sweep block count');
  assert.equal(frame.blocks.map((block) => block.type + ':' + block.size).join('|'), blocks.map((block) => block.type + ':' + block.size).join('|'), 'sweep blocks');
  assert.equal(frame.endOffset, built.expected.bytes, 'sweep end offset');
  assert.equal(report.byteCount, built.expected.bytes, 'sweep byte count');
  assert.equal(report.errorCount, 0, 'sweep has no error');
  const warningText = messages(report);
  if (!warningText) {
    assert.equal(frame.contentSize === null || frame.compressedBlocks > 0 || frame.knownDecoded === frame.contentSize, true, 'no silent size mismatch');
  }
}

// ---------- Skippable frames.
const skip = (size, fill) => {
  const out = [0x50, 0x2a, 0x4d, 0x18, ...le(size, 4)];
  for (let index = 0; index < size; index += 1) out.push(fill === undefined ? 0 : fill + (index % 4));
  return out;
};
const skippable = inspect(hexOf(skip(10)));
assert.equal(skippable.totals.skippable, 1, 'skippable frame counted');
assert.equal(skippable.frames[0].userDataBytes, 10, 'skippable payload size');
assert.equal(skippable.frames[0].bytes, 18, 'skippable frame size');
assert.equal(skippable.totals.ratio, null, 'a skippable-only paste has no ratio');
for (const last of [0x50, 0x55, 0x5f]) {
  const bytes = skip(2);
  bytes[0] = last;
  assert.equal(inspect(hexOf(bytes)).totals.skippable, 1, 'any 0x184d2a5? magic opens a skippable frame');
}
// Two frames in a row, the second one skippable.
const pair = hexOf([...skip(4), ...buildFrameBytes()]);
function buildFrameBytes() {
  return Buffer.from(buildFrame({ contentSize: 7 }).hex, 'hex');
}
const pairReport = inspect(pair);
assert.equal(pairReport.totals.frames, 2, 'skippable plus zstd');
assert.equal(pairReport.totals.skippable, 1, 'one skippable');
assert.equal(pairReport.totals.zstd, 1, 'one zstd');
assert.equal(pairReport.totals.frameBytes, pairReport.byteCount, 'both frames cover the paste');

// ---------- Defects the page names instead of swallowing.
const reservedBit = inspect(buildFrame({ contentSize: 7, reserved: true }).hex);
assert.equal(reservedBit.errorCount, 1, 'reserved descriptor bit is an error');
assert.match(messages(reservedBit), /reserved descriptor bit/);

const unusedBit = inspect(buildFrame({ contentSize: 7, unused: true }).hex);
assert.equal(unusedBit.errorCount, 0, 'the unused bit is not an error');
assert.match(messages(unusedBit), /unused descriptor bit/);

const reservedBlock = inspect(buildFrame({ contentSize: 9, blocks: [{ type: 0, size: 3 }, { type: 3, size: 4 }] }).hex);
assert.equal(reservedBlock.errorCount, 1, 'reserved block type is an error');
assert.equal(reservedBlock.frames[0].rejected, true, 'the frame is marked rejected');
assert.match(messages(reservedBlock), /reserved block type 3/);

const oversized = inspect(buildFrame({ fcsFieldSize: 2, contentSize: 1024, blocks: [{ type: 0, size: 2048 }] }).hex);
assert.match(messages(oversized), /above this frame's Block_Maximum_Size of 1024 bytes/);

const mismatch = inspect(buildFrame({ contentSize: 20, blocks: [{ type: 0, size: 10 }] }).hex);
assert.match(messages(mismatch), /declares a content size of 20 bytes, but its raw and RLE blocks decode to 10 bytes/);

const noSize = inspect(buildFrame({ singleSegment: false, fcsFieldSize: 0, blocks: [{ type: 2, size: 6 }] }).hex);
assert.equal(noSize.totals.unknownSize, 1, 'an undeclared size is counted');
assert.match(messages(noSize), /decoded size is unknown from the header alone/);

const fullHex = buildFrame({ contentSize: 7, blocks: [{ type: 0, size: 8 }] }).hex;
const truncated = inspect(fullHex.slice(0, fullHex.length - 6));
assert.equal(truncated.totals.truncated, true, 'a cut-off paste is flagged');
assert.match(messages(truncated), /is cut off/);
assert.equal(truncated.valid, false, 'a truncated frame is not valid');

const trailing = inspect(fullHex + '00112233');
assert.equal(trailing.totals.frames, 1, 'trailing junk does not add a frame');
assert.match(messages(trailing), /do not start another Zstandard or skippable frame/);

const shortTail = inspect(fullHex + '0011');
assert.match(messages(shortTail), /cannot hold a frame magic number/);

const cutSkip = inspect(hexOf(skip(10)).slice(0, 12));
assert.equal(cutSkip.totals.truncated, true, 'a cut-off skippable frame is flagged');
assert.match(messages(cutSkip), /eight-byte header is incomplete/);

const missingChecksum = inspect(buildFrame({ contentSize: 5, checksum: 1 }).hex.slice(0, -8));
assert.match(messages(missingChecksum), /checksum bytes are missing|cut off/);

// ---------- Refusals.
assert.equal(failure(''), 'Paste the bytes of a Zstandard file as hexadecimal: a .zst file starts with 28 b5 2f fd.');
assert.equal(failure('   \n  '), 'Paste the bytes of a Zstandard file as hexadecimal: a .zst file starts with 28 b5 2f fd.');
assert.equal(failure('hello'), '"hello" is not hexadecimal; paste the hex bytes only.');
assert.equal(failure('28 b5 2f fd 24 1e 6'), 'The hex input has an odd number of digits (13); every byte needs two.');
assert.equal(failure('00010203'), 'These bytes are not a Zstandard frame: they start 00 01 02 03, not 28 b5 2f fd.');
assert.equal(failure('28b5'), 'The paste is only 2 bytes; a Zstandard frame needs at least four bytes for its magic number.');
assert.equal(C.MAX_BYTES, 262144, 'byte ceiling');

// xxd and hexdump -C columns are accepted.
const xxd = ['00000000: 28b5 2ffd 241e 6d00 0038 6865 6c6c  (.+/.$.m..8hell',
  '00000010: 6f20 0a01 00a9 4b11 1a48 72ab            o ....K..Hr.'].join('\n');
assert.equal(inspect(xxd).totals.frames, 1, 'xxd column');
assert.equal(inspect(xxd).frames[0].contentSize, 30, 'xxd content size');
assert.equal(inspect('28 b5 2f fd\n24 1e\n6d 00 00 38 68 65 6c 6c 6f 20 0a 01 00 a9 4b 11 1a 48 72 ab').totals.frames, 1, 'line-wrapped hex');
assert.equal(inspect('0x28 0xb5 0x2f 0xfd 0x24 0x1e 0x6d 0x00 0x00 0x38 0x68 0x65 0x6c 0x6c 0x6f 0x20 0x0a 0x01 0x00 0xa9 0x4b 0x11 0x1a 0x48 0x72 0xab').frames[0].contentSize, 30, 'prefixed hex');

// ---------- Catalog replay.
const cases = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of record.testCases) {
  cases[testCase.kind] += 1;
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input.text), testCase.expected.error, testCase.name + ': refusal text');
    continue;
  }
  const report = inspect(testCase.input.text);
  const zstdFrame = report.frames.find((frame) => frame.kind === 'zstd') || report.frames[0];
  for (const [key, expected] of Object.entries(testCase.expected)) {
    const actual = key === 'frames' ? report.totals.frames
      : key === 'zstd' ? report.totals.zstd
        : key === 'skippable' ? report.totals.skippable
          : key === 'blocks' ? report.totals.blocks
            : key === 'declared' ? report.totals.declared
              : key === 'byteCount' ? report.byteCount
                : key === 'contentSize' ? zstdFrame.contentSize
                  : key === 'windowSize' ? zstdFrame.windowSize
                    : key === 'dictionaryId' ? zstdFrame.dictionaryId
                      : key === 'checksum' ? zstdFrame.checksum
                      : key === 'truncated' ? report.totals.truncated
                        : key === 'errorCount' ? report.errorCount
                          : report[key];
    if (typeof expected === 'number' && key === 'ratio') {
      assert.ok(Math.abs(actual - expected) <= 1e-6, testCase.name + ': ' + key);
    } else {
      assert.equal(actual, expected, testCase.name + ': ' + key);
    }
  }
}
assert.ok(cases.golden >= 8, 'at least eight golden cases');
assert.ok(cases.boundary >= 6, 'at least six boundary cases');
assert.ok(cases.validation >= 4, 'at least four validation cases');

// ---------- Page contract and catalog metadata.
assert.equal(record.category, 'Encoding', 'category');
assert.equal(record.listed, true, 'listed');
assert.equal(record.risk, 'low', 'risk');
assert.ok(record.sources.length >= 1, 'a cited specification');
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url)), 'sources are https');
assert.ok(record.method && record.method.length > 400, 'method text');
assert.ok(record.description.length > 100, 'description');
assert.equal(record.aliases.length, new Set(record.aliases.map((alias) => alias.toLowerCase())).size, 'aliases are distinct');
assert.ok(record.aliases.includes('Zstd Frame Inspector'), 'alias present');
for (const tag of ['encoding', 'file-format', 'zstd', 'analysis-validation']) {
  assert.ok(record.tags.includes(tag), 'tag: ' + tag);
}
assert.equal(html.includes('id="zstd-form"'), true, 'the form has an id');
assert.equal(/<button(?![^>]*\btype=)/.test(html), false, 'every button carries a type');
const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'ids are unique');
assert.ok(html.includes('[hidden]{display:none !important}'), 'hidden wins over the shared display rules');
assert.ok(!/https?:\/\/(?!www\.w3\.org\/2000\/svg)/.test(html), 'no off-site URLs in the page');
assert.ok(html.includes('novalidate'), 'the form is novalidate');
assert.ok(/<label[^>]*for="hex-text"/.test(html), 'the textarea is labelled');
assert.ok(/<label[^>]*for="file-input"/.test(html), 'the file input is labelled');
assert.ok(html.includes('aria-live="polite"'), 'results are announced');

// Growth pins for this cycle.
assert.equal(catalog.tools.length, 3015, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2753, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Encoding').length, 79, 'Encoding count');

console.log(`${slug}: ${record.testCases.length} catalog cases, ${variants.length} header variants, ${sweep} generated frames, refusals and page contract ok`);
