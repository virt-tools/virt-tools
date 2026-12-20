/* WebP structure inspector: the RIFF walk and padding, the VP8X flags and
   canvas, the VP8 and VP8L bitstream headers, the ALPH chunk, the ANIM loop
   and ANMF frame headers and their subchunks, the fault warnings, the
   refusals, the Pillow-written fixture files, every catalog case and the page
   contract.

   The test builds its own RIFF containers with Buffer, so every offset, size,
   flag and field in the structural checks is known by construction; the
   fixture block compares the page with files an independent encoder (Pillow's
   libwebp binding) wrote and read back. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'webp-structure-inspector';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* webp-structure-core:start */';
const endMarker = '/* webp-structure-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn WebpStructureCore;\n})')();

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'the catalog carries the tool');

// ---------- An independent RIFF container writer, built on Buffer only.
const u24 = (value) => {
  const buf = Buffer.alloc(4);
  buf.writeUInt32LE(value >>> 0, 0);
  return buf.subarray(0, 3);
};
const u32 = (value) => {
  const buf = Buffer.alloc(4);
  buf.writeUInt32LE(value >>> 0, 0);
  return buf;
};
const u16 = (value) => {
  const buf = Buffer.alloc(2);
  buf.writeUInt16LE(value & 0xffff, 0);
  return buf;
};
const chunk = (tag, payload, pad = 0) => {
  const head = Buffer.alloc(8);
  head.write(tag, 0, 'latin1');
  head.writeUInt32LE(payload.length, 4);
  const body = Buffer.concat([head, payload]);
  return payload.length % 2 ? Buffer.concat([body, Buffer.from([pad])]) : body;
};
const riff = (...chunks) => {
  const body = Buffer.concat([Buffer.from('WEBP', 'latin1'), ...chunks]);
  const head = Buffer.alloc(8);
  head.write('RIFF', 0, 'latin1');
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
};
const vp8x = (flags, width, height, reserved = [0, 0, 0]) => chunk('VP8X', Buffer.concat([
  Buffer.from([flags]), Buffer.from(reserved), u24(width - 1), u24(height - 1)
]));
const vp8l = (width, height, opts = {}) => {
  const value = ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14) |
    (((opts.alpha ? 1 : 0)) << 28) | (((opts.version || 0) & 7) << 29);
  const signature = opts.signature === undefined ? 0x2f : opts.signature;
  return chunk('VP8L', Buffer.concat([Buffer.from([signature]), u32(value), Buffer.alloc(opts.extra === undefined ? 6 : opts.extra)]));
};
const vp8 = (width, height, opts = {}) => {
  const tag = (opts.key === false ? 1 : 0) | ((opts.version || 0) << 1) | ((opts.show === false ? 0 : 1) << 4) | ((opts.part || 5) << 5);
  const head = Buffer.alloc(10);
  head.writeUIntLE(tag, 0, 3);
  head[3] = 0x9d;
  head[4] = 0x01;
  head[5] = opts.startByte === undefined ? 0x2a : opts.startByte;
  head.writeUInt16LE((width & 0x3fff) | (((opts.scaleH || 0) & 3) << 14), 6);
  head.writeUInt16LE((height & 0x3fff) | (((opts.scaleV || 0) & 3) << 14), 8);
  return chunk('VP8 ', Buffer.concat([head.subarray(0, opts.size === undefined ? 10 : opts.size), Buffer.alloc(opts.extra === undefined ? 8 : opts.extra)]));
};
const alph = (flags = 0x01, data = Buffer.from([1, 2, 3, 4])) => chunk('ALPH', Buffer.concat([Buffer.from([flags]), data]));
const anim = (loop = 0, bgra = [0, 0, 0, 0]) => chunk('ANIM', Buffer.concat([Buffer.from(bgra), u16(loop)]));
const anmf = (opts, ...sub) => chunk('ANMF', Buffer.concat([
  u24(Math.floor((opts.x || 0) / 2)), u24(Math.floor((opts.y || 0) / 2)),
  u24((opts.width || 1) - 1), u24((opts.height || 1) - 1),
  u24(opts.duration || 0), Buffer.from([((opts.blend ? 1 : 0) << 1) | (opts.dispose ? 1 : 0) | (opts.flagsExtra || 0)]),
  ...sub
]));

const plain = (value) => JSON.parse(JSON.stringify(value));
const inspect = (buffer) => plain(C.inspectBytes(new Uint8Array(buffer)));
const failure = (buffer) => {
  try { inspect(buffer); } catch (error) { return error.message; }
  return null;
};
const hexFailure = (text) => {
  try { C.parseHex(text); } catch (error) { return error.message; }
  return null;
};
function pick(report, dotted) {
  if (dotted.startsWith('field.')) {
    const row = report.metadata.find((entry) => entry.label === dotted.slice(6));
    return row ? row.value : undefined;
  }
  let value = report;
  for (const part of dotted.split('.')) {
    if (value === null || value === undefined) return undefined;
    value = value[part];
  }
  return value;
}

let checks = 0;
const ok = (condition, message) => { assert.ok(condition, message); checks += 1; };
const eq = (actual, expected, message) => { assert.equal(actual, expected, message); checks += 1; };
const deep = (actual, expected, message) => { assert.deepEqual(actual, expected, message); checks += 1; };

// ---------- 1. Simple files, field by field against the bytes written.
const simpleLossy = riff(vp8(320, 240, { part: 21, extra: 40 }));
const lossyReport = inspect(simpleLossy);
eq(lossyReport.headline, '320 x 240 WebP, lossy', 'the headline names the size and lossy bitstream');
eq(lossyReport.subline, '1 chunk, ' + simpleLossy.length + ' bytes, VP8 bitstream', 'the subline counts the chunk and bytes');
eq(lossyReport.chunkCount, 1, 'a simple file has one chunk');
eq(pick(lossyReport, 'field.Format'), 'Simple lossy (VP8 )', 'the format names the simple lossy layout');
eq(lossyReport.chunks[0].fourcc, 'VP8 ', 'the FourCC keeps its trailing space');
eq(lossyReport.chunks[0].offset, 12, 'the first chunk starts after the 12-byte header');
eq(lossyReport.chunks[0].detail, 'lossy, 50 bytes, 320 x 240', 'the chunk detail names the bitstream and size');
eq(lossyReport.bitstream.kind, 'VP8 ', 'the bitstream kind is VP8');
eq(lossyReport.vp8.width, 320, 'the VP8 key frame width is read from the 14-bit field');
eq(lossyReport.vp8.height, 240, 'the VP8 key frame height is read from the 14-bit field');
eq(lossyReport.vp8.keyFrame, true, 'frame type bit 0 means a key frame');
eq(lossyReport.vp8.version, 0, 'the version is unpacked from the frame tag');
eq(lossyReport.vp8.showFrame, true, 'the show-frame bit is read');
eq(lossyReport.vp8.firstPartSize, 21, 'the 19-bit first-partition size is read');
eq(lossyReport.vp8.startCodeOk, true, 'the 9D 01 2A start code is accepted');
eq(lossyReport.vp8.scaleH, 0, 'the horizontal scale defaults to 0');
eq(lossyReport.vp8l, null, 'a VP8 file has no VP8L record');
eq(lossyReport.warnings.length, 0, 'a clean simple file raises no warning');
eq(lossyReport.extended, false, 'a simple file is not extended');

const simpleLossless = riff(vp8l(12, 9, { extra: 20 }));
const losslessReport = inspect(simpleLossless);
eq(losslessReport.headline, '12 x 9 WebP, lossless', 'the headline names the lossless bitstream');
eq(pick(losslessReport, 'field.Format'), 'Simple lossless (VP8L)', 'the format names the simple lossless layout');
eq(losslessReport.vp8l.width, 12, 'the VP8L width is read');
eq(losslessReport.vp8l.height, 9, 'the VP8L height is read');
eq(losslessReport.vp8l.alphaHint, false, 'the alpha hint reads 0');
eq(losslessReport.vp8l.version, 0, 'the VP8L version reads 0');
eq(losslessReport.vp8l.signatureOk, true, 'the 0x2F signature is accepted');
eq(losslessReport.vp8, null, 'a VP8L file has no VP8 record');
eq(losslessReport.warnings.length, 0, 'a clean lossless file raises no warning');

// 14-bit dimensions reach 16,384.
const maxLossless = inspect(riff(vp8l(16384, 16384, { extra: 4 })));
eq(maxLossless.vp8l.width, 16384, 'the 14-bit width field reaches 16,384');
eq(maxLossless.vp8l.height, 16384, 'the 14-bit height field reaches 16,384');
eq(maxLossless.warnings.length, 0, 'the largest lossless canvas is not flagged');

// VP8 scale bits live in the top two bits of each size word.
const scaled = inspect(riff(vp8(640, 480, { scaleH: 2, scaleV: 3, extra: 8 })));
eq(scaled.vp8.width, 640, 'the width ignores the scale bits');
eq(scaled.vp8.height, 480, 'the height ignores the scale bits');
eq(scaled.vp8.scaleH, 2, 'the horizontal scale is read from bits 15-14');
eq(scaled.vp8.scaleV, 3, 'the vertical scale is read from bits 15-14');

// ---------- 2. VP8X flags and the 24-bit canvas.
const allFlags = inspect(riff(vp8x(0x3e, 1000, 700), chunk('ICCP', Buffer.alloc(10)), anim(2), anmf({ width: 1000, height: 700, duration: 40, blend: true }, vp8l(1000, 700, { alpha: true, extra: 4 })), chunk('EXIF', Buffer.from('MM\x00*\x00\x00\x00\x08', 'latin1')), chunk('XMP ', Buffer.from('<x/>'))));
eq(allFlags.vp8x.flagsHex, '0x3E', 'the flags byte is reported in hex');
eq(allFlags.vp8x.icc, true, 'bit 5 is the ICC flag');
eq(allFlags.vp8x.alpha, true, 'bit 4 is the alpha flag');
eq(allFlags.vp8x.exif, true, 'bit 3 is the Exif flag');
eq(allFlags.vp8x.xmp, true, 'bit 2 is the XMP flag');
eq(allFlags.vp8x.animation, true, 'bit 1 is the animation flag');
eq(allFlags.vp8x.reservedFlags, 0, 'bits 7, 6 and 0 are reserved and clear here');
eq(allFlags.vp8x.canvasWidth, 1000, 'the 24-bit canvas width is read');
eq(allFlags.vp8x.canvasHeight, 700, 'the 24-bit canvas height is read');
eq(allFlags.icc.bytes, 10, 'the ICC profile length is counted');
eq(allFlags.exif.tiff, 'big-endian TIFF', 'an MM EXIF payload is named big-endian TIFF');
eq(allFlags.xmp.bytes, 4, 'the XMP length is counted');
eq(allFlags.warnings.length, 0, 'a complete extended animation raises no warning');
eq(pick(allFlags, 'field.Format'), 'Extended WebP (VP8X)', 'the format names the extended layout');

const littleExif = inspect(riff(vp8x(0x08, 8, 8), vp8l(8, 8, { extra: 4 }), chunk('EXIF', Buffer.from('II*\x00\x08\x00\x00\x00', 'latin1'))));
eq(littleExif.exif.tiff, 'little-endian TIFF', 'an II EXIF payload is named little-endian TIFF');
const prefixedExif = inspect(riff(vp8x(0x08, 8, 8), vp8l(8, 8, { extra: 4 }), chunk('EXIF', Buffer.from('Exif\x00\x00II*\x00', 'latin1'))));
eq(prefixedExif.exif.tiff, 'Exif prefix then little-endian TIFF', 'an Exif prefix before an II header is recognised');

// Odd chunk sizes carry one zero pad byte.
const padded = riff(vp8l(8, 8, { extra: 6 }));
eq(padded.length % 2, 0, 'a RIFF file is always an even number of bytes');
const paddedReport = inspect(padded);
eq(paddedReport.chunks[0].size, 11, 'the odd payload size is reported without its padding');
eq(paddedReport.chunks[0].padded, 12, 'the padded chunk is one byte longer');
eq(paddedReport.warnings.length, 0, 'a zero padding byte is clean');

// ---------- 3. The ALPH chunk header and its four two-bit fields.
const alphaCases = [
  [0x00, 'raw', 'none', 'none'],
  [0x01, 'lossless', 'none', 'none'],
  [0x07, 'method 3', 'horizontal', 'none'],
  [0x0e, 'method 2', 'gradient', 'none'],
  [0x15, 'lossless', 'horizontal', 'level reduction']
];
for (const [flags, compression, filter, preprocessing] of alphaCases) {
  const report = inspect(riff(vp8x(0x10, 8, 8), alph(flags, Buffer.alloc(4)), vp8(8, 8, { extra: 8 })));
  if (flags === 0x00 || flags === 0x01 || flags === 0x15) {
    eq(report.alph.compressionName, compression, `ALPH flags 0x${flags.toString(16)} compression`);
    eq(report.alph.filterName, filter, `ALPH flags 0x${flags.toString(16)} filter`);
    eq(report.alph.preprocessingName, preprocessing, `ALPH flags 0x${flags.toString(16)} preprocessing`);
    eq(report.alph.bytes, 4, 'the alpha payload length excludes the header byte');
  } else {
    eq(report.alph.compressionName, compression, `ALPH flags 0x${flags.toString(16)} compression`);
    eq(report.alph.filterName, filter, `ALPH flags 0x${flags.toString(16)} filter`);
    eq(report.alph.preprocessingName, preprocessing, `ALPH flags 0x${flags.toString(16)} preprocessing`);
    ok(report.warnings.length >= 1, 'an undefined method is flagged');
  }
}
ok(inspect(riff(vp8x(0x10, 8, 8), alph(0x41, Buffer.alloc(4)), vp8(8, 8, { extra: 8 }))).warnings.some((text) => text.includes('reserved bits')), 'ALPH reserved bits are flagged');

// ---------- 4. Animation: loop, frame rectangle, duration, blending and disposal.
const animFile = riff(
  vp8x(0x12, 16, 12),
  anim(3, [10, 20, 30, 255]),
  anmf({ x: 2, y: 4, width: 8, height: 6, duration: 120, blend: false, dispose: false }, alph(0x01, Buffer.alloc(4)), vp8(8, 6, { extra: 8 })),
  anmf({ x: 0, y: 0, width: 8, height: 6, duration: 80, blend: true, dispose: true }, vp8l(8, 6, { alpha: true, extra: 4 }))
);
const animReport = inspect(animFile);
eq(animReport.headline, '16 x 12 animated WebP, 2 frames, mixed', 'a VP8 and VP8L pair of frames is mixed');
eq(animReport.frameCount, 2, 'two ANMF frames are counted');
eq(animReport.animation.loopCount, 3, 'the 16-bit loop count is read');
eq(animReport.animation.frames[0].x, 2, 'frame X is doubled from its stored half-pixel units');
eq(animReport.animation.frames[0].y, 4, 'frame Y is doubled from its stored half-pixel units');
eq(animReport.animation.frames[0].width, 8, 'frame width is the stored value plus one');
eq(animReport.animation.frames[0].height, 6, 'frame height is the stored value plus one');
eq(animReport.animation.frames[0].duration, 120, 'the 24-bit frame duration is read in ms');
eq(animReport.animation.frames[0].blending, 'alpha blend', 'blending bit 0 means alpha blend');
eq(animReport.animation.frames[0].disposal, 'none', 'disposal bit 0 means no disposal');
eq(animReport.animation.frames[1].blending, 'do not blend', 'blending bit 1 means do not blend');
eq(animReport.animation.frames[1].disposal, 'background', 'disposal bit 1 means restore the background');
eq(animReport.animation.totalMs, 200, 'the frame durations add up');
eq(animReport.animation.background.r, 30, 'the background red byte is the third BGRA byte');
eq(animReport.animation.background.a, 255, 'the background alpha byte is read');
eq(pick(animReport, 'field.Animation'), '2 frames, 200 ms total, loops 3 times', 'the summary states frames, time and loops');
eq(pick(animReport, 'field.Background'), 'rgba(30, 20, 10, 1), BGRA bytes 10 20 30 255', 'the background is printed in RGBA after BGRA bytes');
eq(animReport.animation.frames[0].alpha.compressionName, 'lossless', 'the frame ALPH subchunk is decoded');
eq(animReport.animation.frames[1].bitstream.kind, 'VP8L', 'the second frame carries a VP8L subchunk');
eq(animReport.warnings.length, 0, 'a valid animation raises no warning');
eq(animReport.subline, '4 chunks, ' + animFile.length + ' bytes, 2 frames, 200 ms, loops 3 times', 'the subline summarises the animation');

const forever = inspect(riff(vp8x(0x02, 4, 4), anim(0), anmf({ width: 4, height: 4, duration: 10, blend: true }, vp8l(4, 4, { extra: 4 }))));
eq(pick(forever, 'field.Animation'), '1 frame, 10 ms total, loops forever', 'a loop count of 0 reads as forever');
eq(forever.headline, '4 x 4 animated WebP, 1 frame, lossless', 'a single frame is spelled in the singular');
const once = inspect(riff(vp8x(0x02, 4, 4), anim(1), anmf({ width: 4, height: 4, duration: 10, blend: true }, vp8l(4, 4, { extra: 4 }))));
eq(pick(once, 'field.Animation'), '1 frame, 10 ms total, loops once', 'a loop count of 1 reads as once');
const noLoop = inspect(riff(anmf({ width: 4, height: 4, duration: 10, blend: true }, vp8l(4, 4, { extra: 4 }))));
eq(noLoop.animation.loopCount, null, 'ANMF without ANIM leaves the loop count null');
eq(pick(noLoop, 'field.Animation'), '1 frame, 10 ms total, no loop count', 'the missing loop count is named');

// ---------- 5. Faults that are reported rather than refused.
const badPad = inspect(riff(chunk('XMP ', Buffer.from('<x>ab</x>'), 0x55)));
ok(badPad.warnings.some((text) => text.includes('padding byte')), 'a non-zero padding byte is flagged');

const wrongStart = inspect(riff(vp8(8, 8, { startByte: 0x00, extra: 8 })));
ok(wrongStart.warnings.some((text) => text.includes('9D 01 00, not 9D 01 2A')), 'a wrong start code is flagged');
eq(wrongStart.vp8.width, null, 'a wrong start code leaves the dimensions unread');

const interframe = inspect(riff(vp8(8, 8, { key: false, extra: 8 })));
eq(interframe.vp8.keyFrame, false, 'frame type bit 1 is an interframe');
ok(interframe.warnings.some((text) => text.includes('does not start with a key frame')), 'a non-key first frame is flagged');

const badSignature = inspect(riff(vp8l(8, 8, { signature: 0x11, extra: 4 })));
eq(badSignature.vp8l.signatureOk, false, 'the signature check fails on 0x11');
ok(badSignature.warnings.some((text) => text.includes('0x11, not 0x2F')), 'the bad signature is named');

const badVersion = inspect(riff(vp8l(8, 8, { version: 5, extra: 4 })));
eq(badVersion.vp8l.version, 5, 'the 3-bit version field is read');
ok(badVersion.warnings.some((text) => text.includes('version 5; it must be 0')), 'a non-zero VP8L version is flagged');
eq(badVersion.vp8l.width, 8, 'the dimensions are still read alongside a bad version');

const overrun = inspect(riff(vp8l(8, 8, { extra: 20 })).subarray(0, 30));
eq(overrun.chunkCount, 0, 'a chunk that overruns the file is not listed');
ok(overrun.warnings.some((text) => text.includes('the listing stops there')), 'the overrun is flagged');

const cutHeader = inspect(Buffer.concat([riff(vp8l(8, 8, { extra: 4 })), Buffer.from([1, 2, 3])]));
eq(cutHeader.trailing, 3, 'bytes beyond the RIFF payload are counted as trailing');
ok(cutHeader.warnings.some((text) => text.includes('3 bytes follow the end of the RIFF payload')), 'trailing bytes are flagged');

const duplicateVp8x = inspect(riff(vp8x(0x00, 8, 8), vp8x(0x10, 4, 4), vp8l(8, 8, { extra: 4 })));
ok(duplicateVp8x.warnings.some((text) => text.includes("more than one 'VP8X' chunk")), 'a duplicate VP8X is flagged');
eq(duplicateVp8x.vp8x.canvasWidth, 8, 'only the first VP8X is read');

// ---------- 6. Refusals.
eq(failure(Buffer.from([0x52, 0x49, 0x46, 0x46])), 'A WebP starts with a 12-byte RIFF header, so at least 12 bytes are needed; 4 were given.', 'a short file is refused by length');
eq(failure(Buffer.from('RIFF\x04\x00\x00\x00WAVE', 'latin1')), "The RIFF form type is 'WAVE', not 'WEBP'.", 'a WAVE file is refused by form type');
eq(failure(Buffer.from('RIFF\x04\x00\x00\x00WEBP', 'latin1')), 'The RIFF header is followed by no chunks.', 'a bare header is refused');
eq(failure(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d])), 'Those bytes are not a WebP: the file does not start with the RIFF header.', 'a PNG is refused by its signature');
eq(hexFailure('5249464'), 'The hex has 7 digits, an odd number; every byte needs two.', 'odd hex is refused');
eq(hexFailure('52 49 xx'), "The hex contains 'x', which is not a hex digit.", 'a non-hex character is named');
eq(hexFailure('   '), 'Paste the WebP bytes as hex first, or open a .webp file.', 'a blank paste is refused');
eq(C.parseHex('52 49 46 46 04 00 00 00 57 45 42 50').length, 12, 'spaced hex is accepted');
eq(C.parseHex('0x524946460400000057454250').length, 12, 'a 0x prefix is accepted');
eq(C.toHex(new Uint8Array([0x52, 0x49, 0x46, 0x46])), '52494646', 'bytes are formatted as hex');
eq(C.fourcc(new Uint8Array([0x56, 0x50, 0x38, 0x20]), 0), 'VP8 ', 'a FourCC keeps its spaces');
eq(C.formatBytes(512), '512 bytes', 'byte formatting below a thousand');
eq(C.formatBytes(1500), '1.50 KB', 'byte formatting in kilobytes');

// ---------- 7. Pillow-written fixtures agree with the decoder that wrote them.
const fixtures = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/webp_encoder_fixtures.json'), 'utf8')).fixtures;
const fixtureNames = Object.keys(fixtures);
ok(fixtureNames.length >= 9, 'the fixture set covers the formats');
for (const fixtureName of fixtureNames) {
  const fixture = fixtures[fixtureName];
  const report = inspect(Buffer.from(fixture.hex, 'hex'));
  eq(report.warnings.length, 0, `${fixtureName}: a Pillow-written file raises no warning`);
  eq(report.frameCount, fixture.n_frames === 1 ? 0 : fixture.n_frames, `${fixtureName}: frame count matches Pillow`);
  if (fixture.n_frames > 1) {
    eq(report.animation.totalMs, fixture.durations.reduce((a, b) => a + b, 0), `${fixtureName}: total duration matches Pillow`);
    eq(report.animation.loopCount, fixture.loop, `${fixtureName}: loop count matches Pillow`);
    for (let i = 0; i < fixture.n_frames; i += 1) {
      eq(report.animation.frames[i].duration, fixture.durations[i], `${fixtureName}: frame ${i} duration matches Pillow`);
      eq(report.animation.frames[i].width, fixture.width, `${fixtureName}: frame ${i} spans the canvas width`);
      eq(report.animation.frames[i].height, fixture.height, `${fixtureName}: frame ${i} spans the canvas height`);
    }
    eq(report.headline.includes(fixture.width + ' x ' + fixture.height), true, `${fixtureName}: headline carries the canvas size`);
  } else {
    eq(report.bitstream.width, fixture.width, `${fixtureName}: width matches Pillow`);
    eq(report.bitstream.height, fixture.height, `${fixtureName}: height matches Pillow`);
    eq(report.headline.startsWith(fixture.width + ' x ' + fixture.height + ' WebP'), true, `${fixtureName}: headline carries the size`);
  }
  eq(report.exif ? report.exif.bytes : 0, fixture.exif_bytes, `${fixtureName}: Exif payload size matches Pillow`);
  eq(report.xmp ? report.xmp.bytes : 0, fixture.xmp_bytes, `${fixtureName}: XMP payload size matches Pillow`);
  eq(report.icc ? report.icc.bytes : 0, fixture.icc_bytes, `${fixtureName}: ICC profile size matches Pillow`);
  eq(report.byteCount, fixture.bytes, `${fixtureName}: byte count matches the file`);
  const needsAlpha = fixture.mode === 'RGBA';
  eq(report.vp8x ? report.vp8x.alpha : (report.bitstream && report.bitstream.alphaHint) ? true : false, needsAlpha, `${fixtureName}: the alpha flag or hint matches the Pillow mode`);
  eq(report.vp8x ? report.vp8x.animation : false, fixture.n_frames > 1, `${fixtureName}: the animation flag matches the frame count`);
}

// ---------- 8. Catalog cases replay exactly.
assert.ok(Array.isArray(record.testCases) && record.testCases.length >= 50, 'the catalog carries the tool cases');
for (const testCase of record.testCases) {
  let bytes = null;
  try {
    bytes = C.parseHex(testCase.input.hex);
  } catch (error) {
    eq(error.message, testCase.expected.error, `${testCase.name}: the hex refusal message`);
    continue;
  }
  if (testCase.expected.error || testCase.expected.errorIncludes) {
    const message = failure(Buffer.from(bytes));
    if (testCase.expected.error) eq(message, testCase.expected.error, `${testCase.name}: the refusal message`);
    else ok(message !== null && message.includes(testCase.expected.errorIncludes), `${testCase.name}: the refusal message`);
    continue;
  }
  const report = inspect(Buffer.from(bytes));
  for (const [key, value] of Object.entries(testCase.expected)) {
    if (key === 'error' || key === 'errorIncludes') continue;
    if (key === 'warningIncludes') {
      ok(report.warnings.some((text) => text.includes(value)), `${testCase.name}: warningIncludes ${value}`);
      continue;
    }
    deep(pick(report, key), value, `${testCase.name}: ${key}`);
  }
}

// ---------- 9. The page contract.
ok(html.includes('<title>WebP Structure &amp; Animation Inspector - Virtual Tools</title>'), 'the title names the tool');
eq((html.match(/<h1>/g) || []).length, 1, 'one page heading');
ok(html.includes('id="drop" role="button" tabindex="0"'), 'the drop zone is a keyboard reachable button');
ok(html.includes('aria-label="WebP file"'), 'the file input has an accessible name');
ok(html.includes('type="button"'), 'the page buttons declare their type');
ok(html.includes('aria-live="polite"'), 'the status line is announced');
ok(!/innerHTML\s*=/.test(html), 'the page builds no markup from strings');
ok(html.includes('window.VT_WEBP_STRUCTURE_TEST'), 'the core is exposed for the browser probe');
ok(html.includes('accept=".webp,image/webp"'), 'the file picker accepts WebP files');
eq(record.listed, true, 'the record is listed');
eq(record.category, 'Image', 'the tool sits in Image');
eq(record.risk, 'low', 'reading bytes is a low-risk tool');
eq(record.maturity, 'draft', 'the tool ships as a draft');
eq(record.subcategory, 'Analysis & validation', 'the subcategory matches the sibling inspectors');
ok(record.sources.length === 4, 'the record cites its specification and bitstream documents');
for (const source of record.sources) {
  ok(/^https:\/\//.test(source.url), 'every source uses https: ' + source.title);
}
eq(record.sources.some((source) => source.url === 'https://www.rfc-editor.org/rfc/rfc9649.txt'), true, 'RFC 9649 is cited');
eq(record.sources.some((source) => source.url === 'https://www.rfc-editor.org/rfc/rfc6386.txt'), true, 'RFC 6386 is cited');
ok(record.method.includes('0x9D 0x01 0x2A'), 'the method names the VP8 start code');
ok(record.method.includes('0x2F'), 'the method names the VP8L signature');

// The uniqueness block: no other record claims the slug, name or an alias.
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const names = [tool.slug, tool.name, ...(tool.aliases || [])].map((value) => value.toLowerCase());
  for (const candidate of [slug, record.name, ...record.aliases]) {
    ok(!names.includes(candidate.toLowerCase()), `no other record claims ${candidate}: ${tool.slug}`);
  }
}

console.log(`WebP structure inspector: ${checks} assertions passed`);
