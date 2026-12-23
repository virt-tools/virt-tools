/* LZ4 frame inspector: the FLG and BD descriptor bits, block sizes, the
   xxHash32 header, block and content checksums, linked-block decoding, the
   liblz4 1.10.0 fixtures under tests/fixtures, hand-built frames for the caps,
   every catalog case and the page contract. The writers below build frames
   from the frame format description, not from the page's core. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'lz4-frame-inspector';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* lz4-frame-core:start */';
const endMarker = '/* lz4-frame-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn Lz4FrameCore;\n})')();

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
const fixture = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/lz4_frame_vectors.json'), 'utf8'));

const plain = (value) => JSON.parse(JSON.stringify(value));
const inspect = (text, options) => plain(C.inspect(text, options));
const failure = (text) => {
  try { inspect(text); } catch (error) { return error.message; }
  return null;
};
const bytesOf = (hex) => C.parseHex(hex);
const rawBytes = (hex) => new Uint8Array(Buffer.from(hex, 'hex'));
const hexOf = (u8) => Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength).toString('hex');
const vec = (prefix) => {
  const found = fixture.vectors.find((v) => v.name.startsWith(prefix + ' '));
  assert.ok(found, 'fixture vector ' + prefix);
  return found;
};

// ---------- XXH32 against liblz4's XXH32.
assert.equal(C.xxh32(rawBytes(''), 0), 0x02cc5d05, 'xxh32 of nothing');
assert.equal(C.xxh32(rawBytes('61'), 0), 0x550d7456, 'xxh32 of "a"');
assert.equal(C.xxh32(rawBytes('616263'), 0), 0x32d153ff, 'xxh32 of "abc"');
for (const v of fixture.xxh32Vectors) {
  const data = rawBytes(v.dataHex);
  assert.equal(C.xxh32(data, v.seed), v.hash, 'xxh32 ' + v.dataHex.length / 2 + ' bytes seed ' + v.seed);
}

// ---------- Every liblz4 fixture decodes to the bytes liblz4 decoded.
for (const v of fixture.vectors) {
  const report = C.inspect(v.hex, { content: true });
  const joined = report.frames
    .filter((frame) => frame.kind !== 'skippable')
    .map((frame) => (frame.content ? hexOf(frame.content) : ''))
    .join('');
  if (v.decodedLength !== undefined) {
    const content = Buffer.from(joined, 'hex');
    assert.equal(content.length, v.decodedLength, v.name + ': decoded length');
    assert.equal(C.xxh32(new Uint8Array(content), 0), v.decodedXxh32, v.name + ': decoded xxh32');
    if (v.decodedHex !== undefined) assert.equal(joined, v.decodedHex, v.name + ': decoded bytes');
  }
}

// ---------- The shipped example.
const exampleMatch = html.match(/var EXAMPLE = "([0-9a-f]+)"/);
assert.ok(exampleMatch, 'the page ships an example');
assert.equal(exampleMatch[1], fixture.example.hex, 'example hex matches the fixture');
const example = inspect(exampleMatch[1]);
assert.equal(example.byteCount, 418, 'example size');
assert.equal(example.headline, 'LZ4 frame', 'example headline');
assert.equal(example.subline, '2 blocks \u00b7 checksums ok \u00b7 418 bytes', 'example subline');
assert.equal(example.valid, true, 'example is valid');
assert.equal(example.errorCount, 0, 'example has no errors');
assert.equal(example.frameCount, 1, 'example frame count');
assert.equal(example.blockCount, 2, 'example block count');
assert.equal(example.decodedBytes, 70000, 'example decoded bytes');
assert.equal(example.checksumStatus, 'ok', 'example checksums');
assert.deepEqual(example.frames[0].blocks.map((b) => b.storedSize), [309, 70], 'example block sizes');
assert.deepEqual(example.frames[0].blocks.map((b) => b.decodedSize), [65536, 4464], 'example decoded block sizes');
assert.deepEqual(example.frames[0].blocks.map((b) => b.checksumOk), [true, true], 'example block checksums');
assert.equal(example.frames[0].blockMaxText, '64 KB', 'example block maximum');
assert.equal(example.frames[0].contentSize, 70000, 'example declared content size');
assert.equal(example.frames[0].contentChecksumOk, true, 'example content checksum');
assert.equal(example.frames[0].headerChecksumOk, true, 'example header checksum');
assert.deepEqual(example.rows.map((row) => row[0]), ['Frames', 'Blocks', 'File size', 'Decoded', 'Checksums'], 'row labels');
assert.equal(example.rows[0][1], 'LZ4 frame', 'frames row');
assert.equal(example.rows[3][1], '70,000 bytes', 'decoded row');
assert.equal(example.rows[4][1], 'all 4 match', 'checksums row');

// ---------- The standard frame layouts.
const basic = inspect(vec('a').hex);
assert.equal(basic.frames[0].blockIndependent, true, 'basic frame has independent blocks');
assert.equal(basic.frames[0].blockChecksum, false, 'basic frame has no block checksum');
assert.equal(basic.frames[0].hasContentSize, false, 'basic frame declares no content size');
assert.equal(basic.frames[0].endMarkOffset, 59, 'basic frame end mark');
assert.equal(basic.frames[0].flagsText, 'independent blocks, content checksum', 'basic flags');
assert.equal(basic.frames[0].headerChecksum, 0xa7, 'basic header checksum byte');
assert.deepEqual(basic.frames[0].blocks.map((b) => b.compressed), [true], 'basic block is compressed');

const sized = inspect(vec('b').hex);
assert.equal(sized.frames[0].hasContentSize, true, 'content size flag');
assert.equal(sized.frames[0].contentSize, 952, 'declared content size');
assert.equal(sized.frames[0].contentSizeText, '952 bytes', 'content size text');
assert.equal(sized.frames[0].blockChecksum, true, 'block checksum flag');
assert.equal(sized.frames[0].blocks[0].checksumOk, true, 'block checksum ok');

const linked = inspect(vec('c').hex);
assert.equal(linked.frames[0].blockIndependent, false, 'linked blocks');
assert.equal(linked.frames[0].flagsText, 'content checksum', 'linked flags omit independent blocks');
assert.deepEqual(linked.frames[0].blocks.map((b) => b.decodedSize), [65536, 10224], 'linked block sizes');
assert.equal(linked.decodedBytes, 75760, 'linked decoded total');
assert.equal(linked.frames[0].contentChecksumOk, true, 'linked content checksum');

const raw = inspect(vec('e').hex);
assert.equal(raw.frames[0].blocks[0].compressed, false, 'raw block flag');
assert.equal(raw.frames[0].blocks[0].decodedSize, 300, 'raw block size');
assert.equal(raw.frames[0].blocks[0].checksum, null, 'raw block has no checksum without the flag');

const rawChecked = inspect(vec('f').hex);
assert.equal(rawChecked.frames[0].blocks[0].compressed, false, 'raw block with checksum');
assert.equal(rawChecked.frames[0].blocks[0].checksumOk, true, 'raw block checksum ok');
assert.equal(rawChecked.frames[0].contentSize, 300, 'raw frame content size');

const empty = inspect(vec('g').hex);
assert.equal(empty.blockCount, 0, 'empty frame blocks');
assert.equal(empty.decodedBytes, 0, 'empty frame content');
assert.equal(empty.frames[0].contentChecksumOk, true, 'empty frame content checksum');
assert.equal(empty.frames[0].endMarkOffset, 7, 'empty frame end mark');

const bigBlock = inspect(vec('i').hex);
assert.equal(bigBlock.frames[0].blockMaxText, '1 MB', 'block maximum code 6');
assert.equal(bigBlock.frames[0].blockSizeId, 6, 'block size code 6');
const hugeBlock = inspect(vec('i7').hex);
assert.equal(hugeBlock.frames[0].blockMaxText, '4 MB', 'block maximum code 7');
assert.equal(hugeBlock.frames[0].blockSizeId, 7, 'block size code 7');
const split = inspect(vec('j').hex);
assert.equal(split.frames[0].blockMaxText, '256 KB', 'block maximum code 5');
assert.deepEqual(split.frames[0].blocks.map((b) => b.decodedSize), [262144, 88856], '256 KB split blocks');
assert.equal(split.decodedBytes, 351000, '256 KB split total');

const plainFrame = inspect(vec('r0').hex);
assert.equal(plainFrame.frames[0].blockChecksum, false, 'frame without checksums');
assert.equal(plainFrame.frames[0].hasContentChecksum, false, 'frame without content checksum');
assert.equal(plainFrame.checksumStatus, 'ok', 'header checksum still verified');
assert.equal(plainFrame.rows[4][1], 'all 1 match', 'only the header checksum is compared');
assert.equal(plainFrame.subline, '1 block \u00b7 checksums ok \u00b7 63 bytes', 'no-checksum subline');

const overlap = inspect(vec('r1').hex);
assert.equal(overlap.frames[0].blocks[0].decodedSize, 81, 'overlapping match block size');
assert.equal(overlap.frames[0].contentChecksumOk, true, 'overlapping match content checksum');

// ---------- Skippable frames.
const skip = inspect(vec('k').hex);
assert.equal(skip.frameCount, 3, 'three frames with a skippable one');
assert.deepEqual(skip.frames.map((f) => f.kind), ['frame', 'skippable', 'frame'], 'frame kinds');
assert.deepEqual(skip.frames.map((f) => f.offset), [0, 67, 93], 'frame offsets');
assert.equal(skip.frames[1].userDataSize, 18, 'skippable user data size');
assert.equal(skip.frames[2].blocks[0].checksumOk, true, 'frame after the skipped one');
assert.equal(skip.rows[0][1], '3 frames (2 LZ4, 1 skippable)', 'frames row names the mix');
const skipOnly = inspect(vec('p').hex);
assert.equal(skipOnly.headline, 'Skippable frame', 'skippable-only headline');
assert.equal(skipOnly.checksumStatus, 'not-stored', 'skippable carries no checksums');
assert.equal(skipOnly.rows[4][1], 'not stored', 'skippable checksum row');

// ---------- Legacy frames.
const legacy = inspect(vec('l').hex);
assert.equal(legacy.frames[0].kind, 'legacy', 'legacy kind');
assert.equal(legacy.headline, 'LZ4 legacy frame', 'legacy headline');
assert.equal(legacy.frames[0].blockMaxText, '8 MB', 'legacy block maximum');
assert.equal(legacy.frames[0].endReason, 'eof', 'legacy runs to the end of the input');
assert.equal(legacy.frames[0].blocks[0].decodedSize, 460, 'legacy block decoded');
assert.equal(legacy.checksumStatus, 'not-stored', 'legacy has no checksums');
assert.equal(legacy.subline, '1 block \u00b7 no checksums \u00b7 43 bytes', 'legacy subline');
const legacyZero = inspect(vec('m').hex);
assert.equal(legacyZero.frames[0].endReason, 'zero', 'legacy zero end marker');
assert.equal(legacyZero.frames[0].bytes, 47, 'legacy zero frame size');
const legacyTwo = inspect(vec('n').hex);
assert.deepEqual(legacyTwo.frames[0].blocks.map((b) => b.decodedSize), [460, 50], 'legacy two blocks');
const legacyNext = inspect(vec('o').hex);
assert.deepEqual(legacyNext.frames.map((f) => f.kind), ['legacy', 'frame'], 'legacy then standard');
assert.equal(legacyNext.frames[0].endReason, 'magic', 'legacy ends on the next frame magic');
assert.equal(legacyNext.frames[1].offset, 43, 'standard frame starts after the legacy one');

// ---------- The checksum and structure failures.
const badHeader = inspect(vec('q').hex);
assert.equal(badHeader.valid, false, 'bad header checksum is invalid');
assert.equal(badHeader.frames[0].headerChecksumOk, false, 'bad header checksum flag');
assert.equal(badHeader.frames[0].headerChecksum, 0xa6, 'bad header checksum byte');
assert.equal(badHeader.frames[0].headerChecksumComputed, 0xa7, 'computed header checksum');
assert.equal(badHeader.checksumStatus, 'bad', 'bad header status');
assert.match(badHeader.errors[0], /header checksum byte at offset 6 is 0xa6, but the descriptor hashes to 0xa7/, 'header message');
assert.equal(badHeader.decodedBytes, 952, 'a frame with a bad header checksum still decodes');

const badBlock = inspect(vec('r').hex);
assert.deepEqual(badBlock.frames[0].blocks.map((b) => b.checksumOk), [false, true], 'one bad block checksum');
assert.equal(badBlock.frames[0].contentChecksumOk, true, 'content checksum still ok');
assert.equal(badBlock.checksumMismatches.length, 1, 'one mismatch counted');
assert.match(badBlock.errors[0], /Block 1 of frame 1 has checksum 0xccce65fd, but its stored bytes hash to 0xccce657d/, 'block message');

const badContent = inspect(vec('s').hex);
assert.equal(badContent.frames[0].contentChecksumOk, false, 'bad content checksum');
assert.equal(badContent.checksumStatus, 'bad', 'bad content status');

const tiny = inspect(vec('t').hex);
assert.equal(tiny.valid, false, 'declared content size mismatch is invalid');
assert.equal(tiny.frames[0].contentSize, 953, 'declared size read');
assert.match(tiny.errors[0], /declares a content size of 953 bytes, but its blocks decode to 952 bytes/, 'size message');
assert.equal(tiny.checksumStatus, 'ok', 'the checksums themselves still match');

const cutTail = inspect(vec('u').hex);
assert.equal(cutTail.valid, false, 'cut content checksum is invalid');
assert.equal(cutTail.frames[0].contentChecksum, null, 'cut content checksum unread');
assert.equal(cutTail.checksumStatus, 'incomplete', 'cut content checksum is unverified');
assert.equal(cutTail.checksumUnverified, 1, 'unverified count');
assert.equal(cutTail.rows[4][1], '1 match, 1 unverified', 'partial checksum row');

const cutBlock = inspect(vec('v').hex);
assert.equal(cutBlock.valid, false, 'cut block is invalid');
assert.match(cutBlock.errors[0], /Block 1 of frame 1 declares 48 bytes at offset 11, but the input ends at byte 20/, 'cut block message');
assert.equal(cutBlock.decodedBytes, 0, 'cut block decoded nothing');

const noEnd = inspect(vec('w').hex);
assert.equal(noEnd.valid, false, 'missing end mark is invalid');
assert.equal(noEnd.frames[0].endMarkOffset, null, 'end mark missing');
assert.match(noEnd.errors[0], /ends at byte 59 before its end mark/, 'end mark message');

const overMax = inspect(vec('x').hex);
assert.equal(overMax.valid, false, 'block over the maximum is invalid');
assert.match(overMax.errors[0], /declares 70,000 bytes, above the frame's 64 KB block maximum/, 'over max message');
assert.equal(overMax.warningCount, 0, 'no trailing-padding warning after a frame error');

const badVersion = inspect(vec('y').hex);
assert.equal(badVersion.valid, false, 'version 00 is invalid');
assert.match(badVersion.errors[0], /has version bits 0; this format uses version 01/, 'version message');
assert.equal(badVersion.frames[0].blockCount, 0, 'version error stops the frame');
assert.equal(badVersion.checksumStatus, 'not-stored', 'unreadable descriptor has no checksum');

const reservedFlg = inspect(vec('z').hex);
assert.equal(reservedFlg.valid, false, 'reserved FLG bit frame is invalid (no end mark)');
assert.equal(reservedFlg.frames[0].hasContentChecksum, true, 'reserved bit does not change the other flags');
assert.match(reservedFlg.warnings[0], /sets the reserved FLG bit 1/, 'reserved FLG message');

const reservedBd = inspect(vec('aa').hex);
assert.equal(reservedBd.valid, false, 'reserved BD bit frame is invalid (no end mark)');
assert.match(reservedBd.warnings[0], /sets reserved bits \(0x01\)/, 'reserved BD message');

const badCode = inspect(vec('ab').hex);
assert.equal(badCode.valid, false, 'block maximum code 3 is invalid');
assert.match(badCode.errors[0], /has block maximum code 3; only 4 \(64 KB\) to 7 \(4 MB\) are defined/, 'block code message');

const dict = inspect(vec('h').hex);
assert.equal(dict.valid, true, 'a dictionary frame is structurally valid');
assert.equal(dict.warningCount, 1, 'dictionary warning');
assert.equal(dict.frames[0].dictId, 0x12345678, 'dictionary id');
assert.equal(dict.frames[0].decodedComplete, false, 'dictionary frame is not decoded');
assert.equal(dict.frames[0].decodeReason, 'dictionary', 'decode reason');
assert.equal(dict.frames[0].contentChecksumOk, null, 'content checksum unverified');
assert.equal(dict.checksumStatus, 'incomplete', 'dictionary status');
assert.equal(dict.rows[3][1], 'not decoded (dictionary required)', 'dictionary decoded row');
assert.equal(dict.rows[4][1], '1 match, 1 unverified', 'dictionary checksum row');
assert.match(dict.warnings[0], /names dictionary 0x12345678/, 'dictionary message');

const padded = inspect(vec('ac').hex);
assert.equal(padded.valid, true, 'zero padding after a frame is a warning only');
assert.equal(padded.warningCount, 1, 'zero padding warning');
assert.match(padded.warnings[0], /8 zero bytes follow the last frame at offset 67/, 'zero padding message');

const junk = inspect(vec('ad').hex);
assert.equal(junk.valid, false, 'non-zero junk is an error');
assert.match(junk.errors[0], /Unexpected bytes at offset 67: ff ee dd cc/, 'junk message');
assert.equal(junk.decodedBytes, 952, 'the frame before the junk still decodes');

const skipCut = inspect(vec('ae').hex);
assert.equal(skipCut.valid, false, 'truncated skippable frame is invalid');
assert.match(skipCut.errors[0], /declares 100 bytes of user data, but the input ends at byte 11/, 'skippable message');

const legacyBig = inspect(vec('af').hex);
assert.equal(legacyBig.valid, false, 'legacy block over 8 MB is invalid');
assert.match(legacyBig.errors[0], /declares 9,000,000 bytes at offset 8, above the legacy format's 8 MB block limit/, 'legacy limit message');
assert.equal(legacyBig.errors.length, 1, 'one error, then parsing stops');

// ---------- Hand-built frames: the decoding caps and the block decoder.
const u32 = (value) => Buffer.from([value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff]);
const magic = u32(0x184d2204);
// One compliant 64 KB block of "a": 12 literals, an overlapping match at offset 12
// (65519 bytes), then the 5 literal bytes the block format wants at the end.
const rleBlock = Buffer.concat([
  Buffer.from([0xcf]), Buffer.from('a'.repeat(12)), Buffer.from([12, 0]),
  Buffer.alloc(256, 255), Buffer.from([220]),
  Buffer.from([0x50]), Buffer.from('a'.repeat(5))
]);
assert.equal(rleBlock.length, 278, 'hand-built RLE block length');
const oneBlock = Buffer.concat([magic, Buffer.from([0x60, 0x40, 0x82]), u32(rleBlock.length), rleBlock, u32(0)]);
const oneBlockReport = inspect(oneBlock.toString('hex'));
assert.equal(oneBlockReport.valid, true, 'hand-built 64 KB block frame is valid');
assert.equal(oneBlockReport.frames[0].blockMaxText, '64 KB', 'hand-built block maximum');
assert.equal(oneBlockReport.frames[0].blocks[0].decodedSize, 65536, 'hand-built block decodes to 64 KB');

const capBlocks = [magic, Buffer.from([0x64, 0x40, 0xa7])];
for (let i = 0; i < 129; i += 1) {
  capBlocks.push(u32(rleBlock.length), rleBlock);
}
capBlocks.push(u32(0), u32(0));
const capFrame = Buffer.concat(capBlocks);
const cap = inspect(capFrame.toString('hex'));
assert.equal(cap.valid, true, 'the cap frame is structurally valid');
assert.equal(cap.blockCount, 129, 'all 129 blocks are listed');
assert.equal(cap.decodedBytes, 8388608, 'decoding stops at 8 MB');
assert.equal(cap.decodedComplete, false, 'decoding is incomplete at the cap');
assert.equal(cap.frames[0].decodeReason, 'cap', 'cap decode reason');
assert.equal(cap.frames[0].blocks[128].decodedSize, null, 'the block past the cap is not decoded');
assert.equal(cap.frames[0].contentChecksumOk, null, 'content checksum unverified at the cap');
assert.equal(cap.checksumStatus, 'incomplete', 'cap status');
assert.equal(cap.rows[3][1], '8,388,608 bytes (8 MB cap)', 'cap decoded row');
assert.equal(cap.rows[0][1], 'LZ4 frame', 'cap frames row');
assert.match(cap.notes.join(' '), /stopped at the 8 MB verification cap/, 'cap note');

const emptyBlocks = [magic, Buffer.from([0x60, 0x40, 0x82])];
for (let i = 0; i < 4097; i += 1) emptyBlocks.push(u32(0x80000000));
emptyBlocks.push(u32(0));
const cappedBlocks = inspect(Buffer.concat(emptyBlocks).toString('hex'));
assert.equal(cappedBlocks.frameCount, 1, 'block cap frame count');
assert.equal(cappedBlocks.blockCount, 4096, 'block list stops at 4,096 blocks');
assert.equal(cappedBlocks.warningCount, 1, 'block cap warning');
assert.match(cappedBlocks.warnings[0], /Only the first 4096 blocks of frame 1 are read/, 'block cap message');
assert.equal(cappedBlocks.valid, false, 'the end mark is never reached after the block cap');

const emptyFrame = Buffer.concat([magic, Buffer.from([0x60, 0x40, 0x82]), u32(0)]);
const manyFrames = Buffer.concat(Array.from({ length: 65 }, () => emptyFrame));
const cappedFrames = inspect(manyFrames.toString('hex'));
assert.equal(cappedFrames.frameCount, 64, 'frame list stops at 64 frames');
assert.equal(cappedFrames.warningCount, 1, 'frame cap warning');
assert.match(cappedFrames.warnings[0], /Only the first 64 frames are read; 11 bytes remain/, 'frame cap message');
assert.equal(cappedFrames.valid, true, 'the 64 frames themselves are valid');

assert.equal(failure('01'.repeat(1048577)), 'Frames are read up to 1048576 bytes; more were pasted. Load the file instead.', 'byte cap message');

const overlapDecode = C.blockDecode(bytesOf('2661620200'), 0, 5, null, 100);
assert.equal(overlapDecode.error, null, 'overlapping match decodes');
assert.equal(hexOf(overlapDecode.decoded), '616261626162616261626162', 'overlapping match bytes');
assert.equal(C.blockDecode(bytesOf('2661620000'), 0, 5, null, 100).error, 'the match offset is zero', 'zero offset');
assert.equal(C.blockDecode(bytesOf('10610500'), 0, 4, null, 100).error,
  "the match offset 5 reaches before the start of the frame's decoded data", 'offset before history');
assert.equal(C.blockDecode(bytesOf('f0'), 0, 1, null, 100).error, 'the literal length runs past the end of the block', 'short literal run');
assert.equal(C.blockDecode(bytesOf('356162'), 0, 3, null, 100).error, 'the block ends inside its literals', 'cut literals');
const prefixed = C.blockDecode(bytesOf('000200'), 0, 3, bytesOf('7879'), 100);
assert.equal(prefixed.error, null, 'prefix decode');
assert.equal(hexOf(prefixed.decoded), '78797879', 'prefix bytes');
const tooSmall = C.blockDecode(bytesOf(rleBlock.toString('hex')), 0, rleBlock.length, null, 100);
assert.equal(tooSmall.error, 'the match exceeds the block maximum', 'maxOut overflow');
assert.equal(tooSmall.overflow, true, 'overflow flag');

// ---------- Catalog replay.
const lookup = (report, key) => {
  if (key === 'framesRow') return report.rows[0][1];
  if (key === 'blocksRow') return report.rows[1][1];
  if (key === 'fileSizeRow') return report.rows[2][1];
  if (key === 'decodedRow') return report.rows[3][1];
  if (key === 'checksumRow') return report.rows[4][1];
  const frames = report.frames;
  if (key === 'kinds') return frames.map((f) => f.kind);
  if (key === 'flagsTexts') return frames.map((f) => f.flagsText);
  if (key === 'blockMaxTexts') return frames.map((f) => f.blockMaxText);
  if (key === 'contentSizes') return frames.map((f) => f.contentSize);
  if (key === 'dictIds') return frames.map((f) => f.dictId);
  if (key === 'headerChecksumOks') return frames.map((f) => f.headerChecksumOk);
  if (key === 'contentChecksumOks') return frames.map((f) => f.contentChecksumOk);
  if (key === 'blockStoredSizes') return frames.flatMap((f) => f.blocks.map((b) => b.storedSize));
  if (key === 'blockDecodedSizes') return frames.flatMap((f) => f.blocks.map((b) => b.decodedSize));
  if (key === 'blockCompressed') return frames.flatMap((f) => f.blocks.map((b) => b.compressed));
  if (key === 'blockChecksumOks') return frames.flatMap((f) => f.blocks.map((b) => b.checksumOk));
  return report[key];
};
const counts = { golden: 0, boundary: 0, validation: 0 };
let replayedFields = 0;
for (const testCase of record.testCases) {
  counts[testCase.kind] += 1;
  if (testCase.kind === 'validation' && testCase.expectedError !== undefined) {
    assert.equal(failure(testCase.input.text), testCase.expectedError, testCase.name + ': refusal text');
    replayedFields += 1;
    continue;
  }
  const report = inspect(testCase.input.text);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    const actual = lookup(report, key);
    if (Array.isArray(expected)) assert.deepEqual(actual, expected, testCase.name + ': ' + key);
    else assert.equal(actual, expected, testCase.name + ': ' + key);
    replayedFields += 1;
  }
}
assert.ok(counts.golden >= 8, 'at least eight golden cases');
assert.ok(counts.boundary >= 8, 'at least eight boundary cases');
assert.ok(counts.validation >= 12, 'at least twelve validation cases');
assert.equal(record.testCases.length, counts.golden + counts.boundary + counts.validation, 'case kinds cover every case');
assert.equal(record.testCases.length, 54, 'the record carries 54 cases');

// ---------- Catalog metadata, uniqueness and the page contract.
assert.equal(record.category, 'Encoding', 'category');
assert.equal(record.subcategory, 'Analysis & validation', 'subcategory');
assert.equal(record.listed, true, 'listed');
assert.equal(record.risk, 'low', 'risk');
assert.equal(record.maturity, 'draft', 'maturity');
assert.equal(record.reviewedAt, null, 'unreviewed');
assert.equal(record.added, '2026-12-23T02:58:00Z', 'added date');
assert.equal(record.sources.length, 3, 'three citations');
assert.deepEqual(record.sources.map((source) => source.url), [
  'https://github.com/lz4/lz4/blob/dev/doc/lz4_Frame_format.md',
  'https://github.com/lz4/lz4/blob/dev/doc/lz4_Block_format.md',
  'https://github.com/Cyan4973/xxHash/blob/dev/doc/xxhash_spec.md'
], 'source URLs');
for (const source of record.sources) assert.ok(source.title.length > 30, 'source title is specific');
assert.ok(record.method.length > 900, 'method text');
assert.ok(record.description.length > 150, 'description');
assert.ok(record.guidance.length < 520, 'guidance stays short');
assert.equal(record.aliases.length, new Set(record.aliases.map((alias) => alias.toLowerCase())).size, 'aliases are distinct');
for (const tag of ['encoding', 'file-format', 'compression', 'lz4', 'checksum', 'analysis-validation']) {
  assert.ok(record.tags.includes(tag), 'tag: ' + tag);
}
const slugOwners = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(slugOwners.length, 1, 'the slug appears once');
for (const other of catalog.tools) {
  if (other.slug === slug) continue;
  assert.notEqual(other.name.toLowerCase(), record.name.toLowerCase(), 'name is unique: ' + other.slug);
  for (const alias of record.aliases) {
    assert.ok(!other.aliases.map((value) => value.toLowerCase()).includes(alias.toLowerCase()),
      'alias is unique: ' + alias + ' in ' + other.slug);
  }
  assert.ok(!other.tags.includes('lz4'), 'lz4 tag is unique: ' + other.slug);
}

assert.equal(html.includes('id="lz4-form"'), true, 'the form has an id');
assert.equal(/<button(?![^>]*\btype=)/.test(html), false, 'every button carries a type');
const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'ids are unique');
assert.ok(!/https?:\/\/(?!www\.w3\.org\/2000\/svg)/.test(html), 'no off-site URLs in the page');
assert.ok(html.includes('novalidate'), 'the form is novalidate');
assert.ok(/<label[^>]*for="hex"/.test(html), 'the textarea is labelled');
assert.ok(/<label[^>]*for="file"/.test(html), 'the file input is labelled');
assert.ok(html.includes('aria-live="polite"'), 'results are announced');
assert.ok(html.includes('role="alert"'), 'errors are announced');
assert.ok(html.includes('min-height:44px'), 'the buttons keep a 44 px target');
assert.ok(/Ctrl\+Enter/.test(html), 'the shortcut is documented');
assert.ok(/event\.ctrlKey \|\| event\.metaKey/.test(html), 'the shortcut is wired');
assert.ok(html.includes('id="example"'), 'the example button exists');
assert.ok(html.includes('readAsArrayBuffer'), 'the file is read locally');
assert.ok(html.includes('tool-sources li,.tool-sources a{overflow-wrap:anywhere}'), 'source titles wrap');
assert.ok(!/form\.action|fetch\(|XMLHttpRequest/.test(html), 'the page never sends the file');
assert.ok(!/innerHTML|outerHTML|document\.write/.test(html), 'the page builds no HTML strings');
assert.ok(html.includes('id="method"'), 'the method note exists');
assert.ok(html.includes('xxHash32'), 'the page names the checksum');

// Growth pins for this cycle.
assert.equal(catalog.tools.length, 3168, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2906, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Encoding').length, 84, 'Encoding count');

console.log(`${slug}: ${record.testCases.length} catalog cases (${replayedFields} fields), ` +
  `${fixture.vectors.length} liblz4 vectors, ${fixture.xxh32Vectors.length} XXH32 vectors, ` +
  `hand-built cap and block cases, page contract ok`);
