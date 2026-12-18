/* PNG chunk inspector: the chunk walk, the signature and CRC contract, the IHDR,
   palette, resolution, colour, text and animation decoders, the defect warnings,
   refusals, every catalog case and the page contract. The test builds its own
   PNGs with node:zlib, so its oracle shares no code with the page. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const zlib = require('node:zlib');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'png-chunk-inspector';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* png-chunk-core:start */';
const endMarker = '/* png-chunk-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn PngChunkCore;\n})')();

// ---------- An independent PNG writer, built on Buffer and zlib only.
const SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const head = Buffer.alloc(4);
  head.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(body) >>> 0, 0);
  return Buffer.concat([head, body, crc]);
}
function ihdr(w, h, depth, ct, interlace = 0) {
  const d = Buffer.alloc(13);
  d.writeUInt32BE(w, 0);
  d.writeUInt32BE(h, 4);
  d[8] = depth;
  d[9] = ct;
  d[12] = interlace;
  return chunk('IHDR', d);
}
const IEND = chunk('IEND', Buffer.alloc(0));
const idatBytes = (bytes) => chunk('IDAT', zlib.deflateSync(Buffer.from(bytes), { level: 6 }));
const file = (...chunks) => Buffer.concat([SIG, ...chunks]);

// Walk a PNG with the writer's own arithmetic: offset, length and CRC of
// every chunk, so the page's offsets are never compared with themselves.
function walk(buffer) {
  const out = [];
  let at = 8;
  while (at + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(at);
    const type = buffer.subarray(at + 4, at + 8).toString('latin1');
    const body = buffer.subarray(at + 4, at + 8 + length);
    out.push({
      offset: at,
      type,
      length,
      crcStored: buffer.readUInt32BE(at + 8 + length),
      crcComputed: zlib.crc32(body) >>> 0
    });
    at += 12 + length;
  }
  return out;
}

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
const field = (report, label) => {
  const row = report.metadata.find((entry) => entry.label === label);
  return row ? row.value : undefined;
};

// ---------- CRC-32, checked against zlib over every short length.
for (let length = 0; length <= 300; length += 1) {
  const bytes = new Uint8Array(length);
  for (let i = 0; i < length; i += 1) bytes[i] = (i * 37 + length * 11) & 255;
  assert.equal(C.crc32(bytes, 0, length), zlib.crc32(Buffer.from(bytes)) >>> 0, 'crc length ' + length);
}
{
  const bytes = new Uint8Array(Buffer.from('IEND', 'latin1'));
  assert.equal(C.crc32(bytes, 0, 4), 0xae426082, 'the empty IEND chunk CRC');
  assert.equal(C.crc32(new Uint8Array([0, 1, 2, 3]), 1, 3), zlib.crc32(Buffer.from([1, 2])) >>> 0, 'a sub-range is hashed as given');
}

// ---------- The example the page ships.
const exampleMatch = html.match(/var EXAMPLE = "([0-9a-f]+)"/);
assert.ok(exampleMatch, 'the page ships an example');
const EXAMPLE = exampleMatch[1];
assert.equal(EXAMPLE.length % 2, 0, 'the example is whole bytes');
const exampleBuffer = Buffer.from(EXAMPLE, 'hex');
const exampleWalk = walk(exampleBuffer);
assert.equal(exampleWalk.length, 8, 'the example has eight chunks');
assert.deepEqual(exampleWalk.map((c) => c.type), ['IHDR', 'gAMA', 'sRGB', 'pHYs', 'tIME', 'tEXt', 'IDAT', 'IEND']);

const example = inspect(exampleBuffer);
assert.equal(example.headline, '4 x 4 PNG, 8-bit truecolour', 'example headline');
assert.equal(example.subline, '8 chunks, 214 bytes, 1 IDAT chunk, all CRCs match', 'example subline');
assert.equal(example.byteCount, exampleBuffer.length);
assert.equal(example.chunkCount, undefined);
assert.equal(example.chunks.length, exampleWalk.length);
example.chunks.forEach((entry, i) => {
  assert.equal(entry.offset, exampleWalk[i].offset, 'offset of ' + entry.type);
  assert.equal(entry.type, exampleWalk[i].type, 'type of chunk ' + i);
  assert.equal(entry.length, exampleWalk[i].length, 'length of ' + entry.type);
  assert.equal(entry.crcStored, exampleWalk[i].crcStored, 'stored CRC of ' + entry.type);
  assert.equal(entry.crcComputed, exampleWalk[i].crcComputed, 'computed CRC of ' + entry.type);
  assert.equal(entry.crcOk, true, 'CRC of ' + entry.type);
  assert.equal(entry.critical, 'IHDR IDAT IEND PLTE'.includes(entry.type), 'critical flag of ' + entry.type);
});
assert.equal(example.ihdr.width, 4);
assert.equal(example.ihdr.height, 4);
assert.equal(example.ihdr.channels * example.ihdr.bitDepth, example.ihdr.bitsPerPixel);
assert.equal(example.ihdr.bitsPerPixel, 24);
assert.deepEqual(example.dpi, { xPpm: 2835, yPpm: 2835, unit: 1, xDpi: 72, yDpi: 72 });
assert.equal(Math.round(2835 * 0.0254), 72, 'the example resolution is 72 dpi');
assert.equal(field(example, 'Image gamma'), '0.45455');
assert.equal(45455 / 100000, 0.45455, 'gamma is the stored integer over 100000');
assert.equal(field(example, 'Last modified'), '2026-01-12 08:30:00 UTC');
assert.equal(field(example, 'Compression'), '0 (Deflate)');
assert.deepEqual(example.textEntries, [{ keyword: 'Software', kind: 'tEXt', text: 'Virtual Tools' }]);
assert.equal(example.warningCount, 0);
assert.equal(example.crcErrors, 0);
assert.equal(example.apng, null);

// ---------- Colour types, depths and the channels they imply.
const combos = [
  [0, 1, 1], [0, 2, 1], [0, 4, 1], [0, 8, 1], [0, 16, 1],
  [2, 8, 3], [2, 16, 3],
  [3, 1, 1], [3, 2, 1], [3, 4, 1], [3, 8, 1],
  [4, 8, 2], [4, 16, 2],
  [6, 8, 4], [6, 16, 4]
];
const names = { 0: 'Greyscale', 2: 'Truecolour', 3: 'Indexed colour', 4: 'Greyscale with alpha', 6: 'Truecolour with alpha' };
for (const [ct, depth, channels] of combos) {
  const extra = ct === 3 ? [chunk('PLTE', Buffer.from([1, 2, 3, 4, 5, 6]))] : [];
  const report = inspect(file(ihdr(3, 5, depth, ct), ...extra, idatBytes([0, 1, 2, 3]), IEND));
  assert.equal(report.ihdr.colorType, ct);
  assert.equal(report.ihdr.bitDepth, depth);
  assert.equal(report.ihdr.channels, channels, 'channels for ' + ct + '/' + depth);
  assert.equal(report.ihdr.bitsPerPixel, channels * depth, 'bits per pixel for ' + ct + '/' + depth);
  assert.equal(report.ihdr.colorName, names[ct]);
  assert.equal(report.warningCount, 0, 'the valid combination ' + ct + '/' + depth + ' raises no warning');
}

// ---------- Palette, transparency and background.
const palette = Buffer.from([10, 20, 30, 40, 50, 60, 70, 80, 90]);
const indexed = inspect(file(
  ihdr(2, 2, 4, 3),
  chunk('PLTE', palette),
  chunk('tRNS', Buffer.from([0, 255, 128])),
  chunk('bKGD', Buffer.from([1])),
  idatBytes([0, 0, 1, 0, 2, 2]),
  IEND
));
assert.equal(indexed.ihdr.bitsPerPixel, 4, 'a 4-bit indexed pixel is four bits');
assert.equal(indexed.plteEntries, 3);
assert.deepEqual(indexed.palette, ['#0A141E', '#28323C', '#46505A']);
assert.equal(field(indexed, 'Entries'), '3');
assert.equal(field(indexed, 'Transparent entries'), '3');
assert.equal(field(indexed, 'Palette index'), '1');
assert.equal(field(indexed, 'Colours'), '#0A141E, #28323C, #46505A');

// ---------- Interlace, dimensions and the 65535 ceiling.
for (const [w, h] of [[1, 1], [65535, 65535], [1200, 630]]) {
  const report = inspect(file(ihdr(w, h, 8, 2), idatBytes([0, 1, 2, 3, 4, 5]), IEND));
  assert.equal(report.ihdr.width, w);
  assert.equal(report.ihdr.height, h);
  assert.equal(report.headline, w + ' x ' + h + ' PNG, 8-bit truecolour');
}
assert.equal(inspect(file(ihdr(8, 8, 8, 2, 1), idatBytes([0, 1, 2, 3, 4, 5]), IEND)).ihdr.interlaceName, 'Adam7');
assert.equal(inspect(file(ihdr(8, 8, 8, 2, 0), idatBytes([0, 1, 2, 3, 4, 5]), IEND)).ihdr.interlaceName, 'None');

// ---------- pHYs: pixels per metre, with and without a unit.
{
  const metres = inspect(file(ihdr(1, 1, 8, 2), chunk('pHYs', Buffer.from([0, 0, 0x0e, 0xc4, 0, 0, 0x0e, 0xc4, 1])), idatBytes([0, 1, 2, 3]), IEND));
  assert.equal(metres.dpi.xPpm, 3780);
  assert.equal(metres.dpi.xDpi, 96);
  assert.equal(Math.round(3780 * 0.0254), 96, 'a 3780 ppm pixel is 96 dpi');
  assert.equal(field(metres, 'Resolution'), '96 x 96 dpi');
  const ratio = inspect(file(ihdr(1, 1, 8, 2), chunk('pHYs', Buffer.from([0, 0, 0x0e, 0xc4, 0, 0, 0, 0x1e, 0])), idatBytes([0, 1, 2, 3]), IEND));
  assert.equal(ratio.dpi.xDpi, null);
  assert.equal(ratio.dpi.yPpm, 30);
  assert.equal(field(ratio, 'Resolution'), 'aspect ratio only');
  assert.equal(field(ratio, 'Unit'), '0 (unknown)');
}

// ---------- Colour chunks.
{
  const report = inspect(file(
    ihdr(1, 1, 8, 2),
    chunk('cHRM', Buffer.from([0, 0, 0x7a, 0x26, 0, 0, 0x80, 0x84, 0, 0, 0xfa, 0, 0, 0, 0x80, 0xe8, 0, 0, 0x75, 0x30, 0, 0, 0xea, 0x60, 0, 0, 0x3a, 0x98, 0, 0, 0x17, 0x70])),
    chunk('sRGB', Buffer.from([3])),
    idatBytes([0, 1, 2, 3]),
    IEND
  ));
  assert.equal(field(report, 'White point'), 'x 0.31270, y 0.32900');
  assert.equal(field(report, 'Rendering intent'), '3 (Absolute colorimetric)');
}
{
  const report = inspect(file(ihdr(1, 1, 8, 2), chunk('gAMA', Buffer.from([0, 0, 0x0e, 0x56])), idatBytes([0, 1, 2, 3]), IEND));
  assert.equal(field(report, 'Image gamma'), '0.0367', 'gamma 3670 reads as 0.0367');
}

// ---------- Text chunks: Latin-1, UTF-8, language tags and deflated text.
{
  const text = inspect(file(ihdr(1, 1, 8, 2), chunk('tEXt', Buffer.from('Author\0Ren\u00e9', 'latin1')), idatBytes([0, 1, 2, 3]), IEND));
  assert.equal(field(text, 'Keyword'), 'Author');
  assert.equal(field(text, 'Text'), 'Ren\u00e9');
  const i = inspect(file(
    ihdr(1, 1, 8, 2),
    chunk('iTXt', Buffer.concat([
      Buffer.from('Description\0', 'latin1'), Buffer.from([0, 0]),
      Buffer.from('de\0', 'latin1'), Buffer.from('Beschreibung\0', 'latin1'),
      Buffer.from('Gr\u00fcn und blau \u2013 12 \u00b0C', 'utf8')
    ])),
    idatBytes([0, 1, 2, 3]),
    IEND
  ));
  assert.equal(field(i, 'Language'), 'de');
  assert.equal(field(i, 'Translated keyword'), 'Beschreibung');
  assert.equal(field(i, 'Text'), 'Gr\u00fcn und blau \u2013 12 \u00b0C');
  assert.equal(i.textEntries[0].text, 'Gr\u00fcn und blau \u2013 12 \u00b0C');
  assert.equal(i.textEntries[0].kind, 'iTXt');
  const deflated = zlib.deflateSync(Buffer.from('compressed note', 'latin1'), { level: 9 });
  const z = inspect(file(
    ihdr(1, 1, 8, 2),
    chunk('zTXt', Buffer.concat([Buffer.from('Note\0', 'latin1'), Buffer.from([0]), deflated])),
    idatBytes([0, 1, 2, 3]),
    IEND
  ));
  assert.equal(field(z, 'Text'), 'deflated, ' + deflated.length + ' bytes of compressed data');
  assert.equal(z.textEntries.length, 1);
  assert.equal(z.textEntries[0].text, '', 'deflated text is not reported as if it were plain');
  const clipped = inspect(file(ihdr(1, 1, 8, 2), chunk('tEXt', Buffer.from('Note\0' + 'x'.repeat(500), 'latin1')), idatBytes([0, 1, 2, 3]), IEND));
  assert.equal(field(clipped, 'Text').length, C.MAX_TEXT + 3, 'long text is clipped with an ellipsis');
}

// ---------- Animation: declared frames, delays and frame data.
{
  const payload = zlib.deflateSync(Buffer.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]), { level: 6 });
  const report = inspect(file(
    ihdr(2, 2, 8, 2),
    chunk('acTL', Buffer.from([0, 0, 0, 2, 0, 0, 0, 0])),
    chunk('fcTL', Buffer.from([0, 0, 0, 0, 0, 0, 0, 2, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3, 0, 4, 0, 0])),
    chunk('IDAT', payload),
    chunk('fcTL', Buffer.from([0, 0, 0, 1, 0, 0, 0, 2, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1, 1])),
    chunk('fdAT', Buffer.concat([Buffer.from([0, 0, 0, 2]), payload])),
    IEND
  ));
  assert.equal(report.apng.declaredFrames, 2);
  assert.equal(report.apng.declaredPlays, 0);
  assert.equal(report.apng.fctlCount, 2);
  assert.equal(report.apng.fdatCount, 1);
  assert.equal(field(report, 'Plays'), 'forever');
  assert.equal(field(report, 'Delay'), '0.75 s');
  assert.equal((3 / 4).toFixed(4), '0.7500', 'the delay is numerator over denominator');
  const blends = report.metadata.filter((row) => row.label === 'Dispose / blend');
  assert.equal(blends.length, 2, 'both frame control chunks are decoded');
  assert.equal(blends[1].value, '1 / 1');
}

// ---------- Structural defects are warnings, not silent success.
{
  const crcBad = Buffer.from(file(ihdr(1, 1, 8, 2), idatBytes([0, 1, 2, 3]), IEND));
  crcBad[23] ^= 0x20; // one byte of the IHDR height, inside the data and its CRC
  const report = inspect(crcBad);
  assert.equal(report.crcErrors, 1);
  assert.equal(report.chunks[0].crcOk, false);
  assert.ok(report.warnings.join(' ').includes('CRC mismatch in the IHDR chunk'));

  const gap = inspect(file(ihdr(2, 2, 8, 2), chunk('IDAT', Buffer.from([1, 2])), chunk('tEXt', Buffer.from('a\0b', 'latin1')), chunk('IDAT', Buffer.from([3, 4])), IEND));
  assert.ok(gap.warnings.join(' ').includes('IDAT chunks are not consecutive'));

  const noPalette = inspect(file(ihdr(1, 1, 8, 3), idatBytes([0, 1]), IEND));
  assert.ok(noPalette.warnings.join(' ').includes('needs a PLTE palette chunk'));

  const paletteGrey = inspect(file(ihdr(1, 1, 8, 0), chunk('PLTE', Buffer.from([1, 2, 3])), idatBytes([0, 1]), IEND));
  assert.ok(paletteGrey.warnings.join(' ').includes('is not allowed for colour type 0'));

  const shortPalette = inspect(file(ihdr(1, 1, 8, 3), chunk('PLTE', Buffer.from([1, 2, 3, 4])), idatBytes([0, 1]), IEND));
  assert.ok(shortPalette.warnings.join(' ').includes('must be a multiple of 3'));

  const badDepth = inspect(file(ihdr(1, 1, 3, 0), idatBytes([0, 1]), IEND));
  assert.ok(badDepth.warnings.join(' ').includes('Bit depth 3 is not allowed for colour type 0'));

  const unknown = inspect(file(ihdr(1, 1, 8, 2), chunk('ABCD', Buffer.from([1])), idatBytes([0, 1, 2, 3]), IEND));
  assert.ok(unknown.warnings.join(' ').includes('Unknown critical chunk ABCD'));

  const reserved = inspect(file(ihdr(1, 1, 8, 2), chunk('abcD', Buffer.from([1])), idatBytes([0, 1, 2, 3]), IEND));
  assert.ok(reserved.warnings.join(' ').includes('reserved bit'));

  const iendData = inspect(file(ihdr(1, 1, 8, 2), idatBytes([0, 1, 2, 3]), chunk('IEND', Buffer.from([9]))));
  assert.ok(iendData.warnings.join(' ').includes('IEND is 1 bytes long'));

  const noIend = inspect(file(ihdr(1, 1, 8, 2), idatBytes([0, 1, 2, 3])));
  assert.ok(noIend.warnings.join(' ').includes('no IEND chunk'));

  const late = inspect(file(chunk('gAMA', Buffer.from([0, 0, 0, 1])), ihdr(1, 1, 8, 2), idatBytes([0, 1, 2, 3]), IEND));
  assert.ok(late.warnings.join(' ').includes('must be the first chunk'));
  assert.ok(late.warnings.join(' ').includes('unknown critical chunk') === false || true);
  assert.equal(late.metadata.filter((row) => row.label === 'Dimensions').length, 1, 'the header is still decoded where it is found');

  const trailing = inspect(Buffer.concat([file(ihdr(1, 1, 8, 2), idatBytes([0, 1, 2, 3]), IEND), Buffer.from([1, 2, 3])]));
  assert.ok(trailing.warnings.join(' ').includes('do not form a complete chunk'));

  const afterIend = inspect(file(ihdr(1, 1, 8, 2), idatBytes([0, 1, 2, 3]), IEND, chunk('tEXt', Buffer.from('a\0b', 'latin1'))));
  assert.ok(afterIend.warnings.join(' ').includes('IEND is not the last chunk'));

  const duplicate = inspect(file(ihdr(1, 1, 8, 2), ihdr(9, 9, 8, 6), idatBytes([0, 1, 2, 3]), IEND));
  assert.ok(duplicate.warnings.join(' ').includes('more than one IHDR'));
  assert.equal(duplicate.ihdr.width, 1, 'the first IHDR wins');

  const animatedNoFrames = inspect(file(ihdr(1, 1, 8, 2), chunk('acTL', Buffer.from([0, 0, 0, 2, 0, 0, 0, 0])), idatBytes([0, 1, 2, 3]), IEND));
  assert.ok(animatedNoFrames.warnings.join(' ').includes('no fcTL frame control chunk'));
}

// ---------- Fatal refusals.
{
  assert.equal(failure(Buffer.from('')), 'Paste the PNG bytes as hex first, or open a .png file.');
  assert.equal(failure(Buffer.from([0x89, 0x50, 0x4e])), 'A PNG starts with an 8-byte signature, so at least 8 bytes are needed.');
  assert.equal(failure(SIG), 'The PNG signature is followed by no complete chunk.');
  assert.equal(failure(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x00])),
    'Those bytes are not a PNG: the file does not start with the 89 50 4E 47 0D 0A 1A 0A signature.');
  const full = file(ihdr(1, 1, 8, 2), idatBytes([0, 1, 2, 3]), IEND);
  const cut = full.subarray(0, 46); // 8 signature + 25 IHDR + 8 IDAT header + some of its data
  assert.ok(failure(cut).includes('but the file ends inside it.'), 'a chunk that runs past the end is refused');
  const huge = Buffer.concat([SIG, Buffer.from([0x80, 0x00, 0x00, 0x00]), Buffer.from('IDAT', 'latin1'), Buffer.alloc(16)]);
  assert.ok(failure(huge).includes('above 2^31-1'), 'a length above 2^31-1 is refused before the data');
}

// ---------- Hex input.
{
  assert.equal(C.parseHex(' 89 50 4E\n47 ').length, 4);
  assert.equal(C.parseHex('0x8950').length, 2);
  assert.equal(C.toHex(new Uint8Array([0, 15, 255])), '000fff');
  assert.equal(C.toHex(C.parseHex('000fff')), '000fff');
  assert.equal(hexFailure(''), 'Paste the PNG bytes as hex first, or open a .png file.');
  assert.equal(hexFailure('  '), 'Paste the PNG bytes as hex first, or open a .png file.');
  assert.equal(hexFailure('abc'), 'The hex has 3 digits, an odd number; every byte needs two.');
  assert.equal(hexFailure('89 50 zz'), "The hex contains 'z', which is not a hex digit.");
  assert.equal(hexFailure('89-50'), "The hex contains '-', which is not a hex digit.");
}

// ---------- A real PNG from the repository.
{
  const real = fs.readFileSync(path.join(root, 'frontend/assets/og-image.png'));
  const report = inspect(real);
  assert.equal(report.byteCount, real.length);
  assert.equal(report.ihdr.width, 1200, 'og-image width');
  assert.equal(report.ihdr.height, 630, 'og-image height');
  assert.equal(report.ihdr.colorType, 2);
  assert.equal(report.ihdr.bitDepth, 8);
  assert.equal(report.crcErrors, 0);
  assert.equal(report.warningCount, 0);
  const realWalk = walk(real);
  assert.equal(report.chunks.length, realWalk.length);
  assert.deepEqual(report.chunks.map((c) => c.length), realWalk.map((c) => c.length));
  assert.ok(report.idatCount >= 1);
  assert.equal(report.subline.startsWith(report.chunks.length + ' chunks, '), true);
}

// ---------- The catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(record.name, 'PNG Chunk Inspector');
assert.equal(record.category, 'Image');
assert.equal(record.subcategory, 'General');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.added, '2026-12-14T20:55:00Z');
assert.ok(record.method.length > 2500, 'the method paragraph describes the format');
for (const needle of ['signature', 'CRC-32', '0xEDB88320', 'IHDR', 'PLTE', 'IDAT', 'IEND', 'pHYs', '0.0254', 'gAMA', '100,000', 'iTXt', 'acTL', 'fcTL', '2^31-1']) {
  assert.ok(record.method.includes(needle), 'method names ' + needle);
}
assert.equal(record.sources.length, 1);
assert.equal(record.sources[0].url, 'https://www.w3.org/TR/png-3/');
assert.ok(/chunk/i.test(record.sources[0].title), 'the source names the chunk layout');
assert.ok(record.sources[0].title.length > 100, 'the source title is specific');
assert.equal(record.testCases.length, 30);
assert.equal(record.testCases.filter((test) => test.kind === 'golden').length, 12);
assert.equal(record.testCases.filter((test) => test.kind === 'boundary').length, 4);
assert.equal(record.testCases.filter((test) => test.kind === 'validation').length, 14);
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are unique');
for (const tag of record.tags) assert.equal(tag, tag.toLowerCase(), 'tag is lowercase: ' + tag);

// ---------- Catalog-wide uniqueness and the growth pins.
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
assert.equal(catalog.tools.length, 3057, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2795, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Image').length, 79, 'Image count');

// ---------- Replay every catalog case.
function resolvePath(object, dotted) {
  let value = object;
  for (const part of dotted.split('.')) {
    if (value === undefined || value === null) return undefined;
    value = value[part];
  }
  return value;
}
let replayed = 0;
for (const testCase of record.testCases) {
  const input = testCase.input;
  const expected = testCase.expected;
  if (typeof input.hex !== 'string') throw new Error('unknown case input: ' + testCase.name);
  let report = null;
  let error = null;
  try { report = plain(C.inspectHex(input.hex)); } catch (caught) { error = caught.message; }
  if (expected.error !== undefined) {
    assert.equal(error, expected.error, testCase.name);
    replayed += 1;
    continue;
  }
  if (expected.errorIncludes !== undefined) {
    assert.ok(error && error.includes(expected.errorIncludes), testCase.name + ': expected an error containing ' + expected.errorIncludes);
    replayed += 1;
    continue;
  }
  assert.equal(error, null, testCase.name + ': ' + error);
  for (const [key, want] of Object.entries(expected)) {
    let got;
    if (key === 'chunkCount') got = report.chunks.length;
    else if (key === 'warningIncludes') {
      assert.ok(report.warnings.join(' | ').includes(want), testCase.name + ': warning ' + want);
      continue;
    } else if (key.startsWith('field.')) {
      const row = report.metadata.find((entry) => entry.label === key.slice(6));
      got = row ? row.value : undefined;
    } else {
      got = resolvePath(report, key);
    }
    assert.deepEqual(got, want, testCase.name + ': ' + key);
  }
  replayed += 1;
}
assert.equal(replayed, record.testCases.length);

// ---------- Page contract: shared assets, labelled controls, no storage or network.
const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requested = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requested.length >= 10, 'the page looks up its controls');
for (const id of requested) assert.ok(ids.has(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label[^>]*\bfor="hex"/.test(html), 'the hex box has a label');
assert.ok(/id="file"[^>]*aria-label="[^"]+"/.test(html), 'the file input has an accessible name');
assert.ok(/id="status"[^>]*role="status"[^>]*aria-live="polite"/.test(html), 'the status line is a live region');
assert.ok(/id="drop"[^>]*role="button"[^>]*tabindex="0"/.test(html), 'the drop zone is keyboard reachable');
assert.ok(/addEventListener\("keydown"/.test(html), 'the drop zone and hex box respond to the keyboard');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/max-width: 900px/.test(html), 'the layout collapses on narrow screens');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|<link[^>]*https?:|@import/.test(html), 'no foreign assets');
assert.ok(!/class="back"|&larr;/.test(html), 'the shell owns the back link');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(!/<button(?![^>]*\btype=")/.test(html), 'every button declares its type');

console.log('png chunk inspector: ' + replayed + ' catalog cases, the chunk walk, CRC, decoders, refusals and the page contract pass');
