/* Image to TGA converter: the writer against an independent decoder written
   from the TGA specification, files Pillow 13 wrote byte for byte, round trips
   over random pixel buffers, the refusals, the 53 catalog cases and the page
   contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'image-to-tga-converter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const startMarker = '/* tgawriter-core:start */';
const endMarker = '/* tgawriter-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { Math, Number, String, Object, JSON, Uint8Array, Array, Error, isFinite, parseInt, module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = TgaCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const hexOf = (bytes) => Array.from(bytes).map((byte) => byte.toString(16).toUpperCase().padStart(2, '0')).join(' ');
const bytesOfHex = (hex) => Uint8Array.from(hex.trim().split(/\s+/).map((pair) => parseInt(pair, 16)));
const pick = (object, key) => object[key];
const failure = (input) => {
  try {
    C.buildTga(input, Uint8Array.from(input.pixels || []));
  } catch (error){ return error.message; }
  return null;
};
const FOOTER = '00 00 00 00 00 00 00 00 54 52 55 45 56 49 53 49 4F 4E 2D 58 46 49 4C 45 2E 00';

// ---------- Exported contract.
assert.deepEqual(Object.keys(C).sort(),
  ['DEFAULTS', 'ERRORS', 'IMAGE_TYPES', 'LIMITS', 'buildTga', 'bytesToHex', 'checkDims', 'parseId', 'plan']);
assert.deepEqual(plain(C.DEFAULTS), { depth: '32', compression: 'raw', origin: 'bottom', id: '' });
assert.deepEqual(plain(C.LIMITS),
  { headerBytes: 18, footerBytes: 26, maxIdBytes: 255, maxSide: 16384, pixelsMax: 25000000, runMax: 128, minRun: 2, idCharMin: 32, idCharMax: 126 });
assert.deepEqual(plain(C.IMAGE_TYPES), { raw: 2, rle: 10 });
assert.ok(C.ERRORS.side.indexOf('16,384') > -1, 'the side refusal names the limit');
assert.ok(C.ERRORS.id.indexOf('255') > -1, 'the id refusal names the limit');
assert.equal(C.bytesToHex(Uint8Array.from([0, 10, 255])), '00 0A FF');

// ---------- An independent decoder, written from the TGA specification.
function modelDecode(bytes){
  assert.ok(bytes.length >= 44, 'a file holds the header, data and footer');
  const idLength = bytes[0];
  const colorMapType = bytes[1];
  const imageType = bytes[2];
  const width = bytes[12] | (bytes[13] << 8);
  const height = bytes[14] | (bytes[15] << 8);
  const depth = bytes[16];
  const descriptor = bytes[17];
  const bpp = depth / 8;
  const total = width * height;
  const dataOffset = 18 + idLength;
  const dataEnd = bytes.length - 26;
  const id = Buffer.from(bytes.slice(18, 18 + idLength)).toString('latin1');
  const footer = Array.from(bytes.slice(bytes.length - 26));
  const footerOk = Buffer.from(bytes.slice(bytes.length - 26)).toString('latin1') === '\0\0\0\0\0\0\0\0TRUEVISION-XFILE.\0';
  const stream = new Uint8Array(total * bpp);
  const stats = { packets: 0, runs: 0, rawPackets: 0, longestRun: 0, rowCrossings: 0 };
  let p = dataOffset;
  if (imageType === 2){
    assert.equal(dataEnd - p, total * bpp, 'uncompressed data length');
    stream.set(bytes.slice(p, dataEnd), 0);
    p = dataEnd;
  } else if (imageType === 10){
    let written = 0;
    while (written < total){
      assert.ok(p < dataEnd, 'the packet stream ends before the footer');
      const control = bytes[p];
      p += 1;
      const count = (control & 0x7f) + 1;
      if (written % width + count > width) stats.rowCrossings += 1;
      if (control & 0x80){
        assert.ok(p + bpp <= dataEnd, 'a run packet has its pixel');
        for (let k = 0; k < count; k += 1){
          for (let c = 0; c < bpp; c += 1) stream[(written + k) * bpp + c] = bytes[p + c];
        }
        p += bpp;
        stats.runs += 1;
        if (count > stats.longestRun) stats.longestRun = count;
      } else {
        assert.ok(p + count * bpp <= dataEnd, 'a literal packet has its pixels');
        for (let k = 0; k < count * bpp; k += 1) stream[written * bpp + k] = bytes[p + k];
        p += count * bpp;
        stats.rawPackets += 1;
      }
      stats.packets += 1;
      written += count;
    }
    assert.equal(written, total, 'packets cover every pixel');
    assert.equal(p, dataEnd, 'no bytes left between the pixel data and the footer');
  } else {
    throw new Error('unexpected image type ' + imageType);
  }
  assert.equal(colorMapType, 0, 'no colour map');
  for (const at of [3, 4, 5, 6, 7, 8, 9, 10, 11]){
    assert.equal(bytes[at], 0, 'header byte ' + at + ' stays zero');
  }
  const topDown = (descriptor & 0x20) !== 0;
  assert.equal(descriptor & 0x10, 0, 'never right-to-left');
  assert.equal(descriptor & 0x0f, depth === 32 ? 8 : 0, 'attribute bits');
  const pixels = new Uint8Array(total * 4);
  for (let r = 0; r < height; r += 1){
    const fileRow = topDown ? r : height - 1 - r;
    for (let x = 0; x < width; x += 1){
      const s = (fileRow * width + x) * bpp;
      const d = (r * width + x) * 4;
      pixels[d] = stream[s + 2];
      pixels[d + 1] = stream[s + 1];
      pixels[d + 2] = stream[s];
      pixels[d + 3] = bpp === 4 ? stream[s + 3] : 255;
    }
  }
  return { idLength, id, imageType, width, height, depth, descriptor, topDown, dataOffset, pixels, footer, footerOk, stats };
}

// ---------- Files Pillow 13 wrote (im.save without options), byte for byte.
const PILLOW_RGBA = '00 00 02 00 00 00 00 00 00 00 00 00 03 00 02 00 20 08 FF FF FF FF 03 02 01 04 32 64 C8 80 1E 14 0A FF 1E 14 0A 28 00 00 00 00 00 00 00 00 00 00 00 00 54 52 55 45 56 49 53 49 4F 4E 2D 58 46 49 4C 45 2E 00';
const PILLOW_RGB = '00 00 02 00 00 00 00 00 00 00 00 00 03 00 02 00 18 00 FF FF FF 03 02 01 32 64 C8 1E 14 0A 1E 14 0A 00 00 00 00 00 00 00 00 00 00 00 54 52 55 45 56 49 53 49 4F 4E 2D 58 46 49 4C 45 2E 00';
const pillowRgbaPixels = [10, 20, 30, 255, 10, 20, 30, 40, 0, 0, 0, 0, 255, 255, 255, 255, 1, 2, 3, 4, 200, 100, 50, 128];
const builtRgba = C.buildTga({ width: 3, height: 2, depth: '32', compression: 'raw', origin: 'bottom' }, Uint8Array.from(pillowRgbaPixels));
assert.equal(hexOf(builtRgba.bytes), PILLOW_RGBA, '32-bit uncompressed matches Pillow byte for byte');
const builtRgb = C.buildTga({ width: 3, height: 2, depth: '24', compression: 'raw', origin: 'bottom' }, Uint8Array.from(pillowRgbaPixels));
assert.equal(hexOf(builtRgb.bytes), PILLOW_RGB, '24-bit uncompressed matches Pillow byte for byte');
const pillowMeta = modelDecode(bytesOfHex(PILLOW_RGBA));
assert.equal(pillowMeta.footerOk, true);
assert.deepEqual(Array.from(pillowMeta.pixels), pillowRgbaPixels, 'the independent decoder reads the Pillow file');
assert.equal(pillowMeta.stats.rowCrossings, 0);
assert.equal(modelDecode(bytesOfHex(PILLOW_RGB)).depth, 24);

// Pillow 13 with compression="tga_rle" on a flat 5 by 5 RGBA image.
const PILLOW_RLE = '00 00 0A 00 00 00 00 00 00 00 00 00 05 00 05 00 20 08 84 1E 14 0A FF 84 1E 14 0A FF 84 1E 14 0A FF 84 1E 14 0A FF 84 1E 14 0A FF ' + FOOTER;
const flat25 = [];
for (let i = 0; i < 25; i += 1) flat25.push(10, 20, 30, 255);
const builtRle = C.buildTga({ width: 5, height: 5, depth: '32', compression: 'rle', origin: 'bottom' }, Uint8Array.from(flat25));
assert.equal(hexOf(builtRle.bytes), PILLOW_RLE, 'RLE matches Pillow byte for byte');
assert.equal(builtRle.packets, 5, 'one run packet per row');
assert.equal(builtRle.longestRun, 5);
assert.equal(builtRle.pixelBytes, 25);

// ---------- Random round trips and encoder invariants.
function rng(seed){
  let a = seed >>> 0;
  return function(){
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function pixelsFor(kind, width, height, seed){
  const random = rng(seed);
  const pixels = new Uint8Array(width * height * 4);
  const palette = [[0, 0, 0, 0], [255, 255, 255, 255], [10, 20, 30, 255], [10, 20, 30, 128], [200, 100, 50, 40], [1, 2, 3, 4]];
  const tones = [[8, 9, 10, 255], [200, 100, 50, 40], [8, 9, 10, 255]];
  for (let i = 0; i < width * height; i += 1){
    const at = i * 4;
    if (kind === 'random'){
      pixels[at] = Math.floor(random() * 256); pixels[at + 1] = Math.floor(random() * 256);
      pixels[at + 2] = Math.floor(random() * 256); pixels[at + 3] = Math.floor(random() * 256);
    } else if (kind === 'flat'){
      pixels[at] = 7; pixels[at + 1] = 8; pixels[at + 2] = 9; pixels[at + 3] = 255;
    } else if (kind === 'runs'){
      const tone = tones[Math.floor(i / 5) % 3];
      pixels.set(tone, at);
    } else if (kind === 'pairs'){
      const tone = tones[(Math.floor(i / 2) + 1) % 3];
      pixels.set(tone, at);
    } else if (kind === 'long'){
      if (i < 130){ pixels.set([30, 40, 50, 255], at); }
      else { pixels.set(palette[Math.floor(random() * palette.length)], at); }
    } else {
      pixels.set(palette[Math.floor(random() * palette.length)], at);
    }
  }
  return pixels;
}
const WIDTHS = [1, 2, 3, 4, 5, 7, 8, 16, 33, 64, 127, 128, 129, 130, 257];
const HEIGHTS = [1, 2, 3, 5, 9];
const KINDS = ['random', 'flat', 'runs', 'pairs', 'long', 'palette'];
let roundTrips = 0;
let seed = 500;
for (const kind of KINDS){
  for (const width of WIDTHS){
    for (const height of HEIGHTS){
      for (const depth of ['24', '32']){
        for (const compression of ['raw', 'rle']){
          seed += 13;
          const where = `${width}x${height} ${kind} ${depth} ${compression}`;
          const origin = seed % 2 ? 'top' : 'bottom';
          const id = seed % 5 === 0 ? 'id ' + (seed % 97) : '';
          const pixels = pixelsFor(kind, width, height, seed);
          const built = C.buildTga({ width, height, depth, compression, origin, id }, pixels);
          const p = built.plan;
          assert.equal(p.width, width, 'width ' + where);
          assert.equal(p.height, height, 'height ' + where);
          assert.equal(p.descriptor, (origin === 'top' ? 0x20 : 0) | (depth === '32' ? 8 : 0), 'descriptor ' + where);
          assert.equal(built.fileSize, built.bytes.length, 'file size ' + where);
          assert.equal(built.fileSize, 18 + id.length + built.pixelBytes + 26, 'size parts ' + where);
          assert.equal(built.bytes[0], id.length, 'id length byte ' + where);
          assert.equal(built.bytes[2], compression === 'rle' ? 10 : 2, 'image type ' + where);
          assert.equal(hexOf(built.bytes.slice(-26)), FOOTER, 'footer ' + where);
          const meta = modelDecode(built.bytes);
          assert.equal(meta.width, width, 'model width ' + where);
          assert.equal(meta.height, height, 'model height ' + where);
          assert.equal(meta.depth, Number(depth), 'model depth ' + where);
          assert.equal(meta.imageType, compression === 'rle' ? 10 : 2, 'model type ' + where);
          assert.equal(meta.topDown, origin === 'top', 'model origin ' + where);
          assert.equal(meta.id, id, 'model id ' + where);
          assert.equal(meta.footerOk, true, 'model footer ' + where);
          assert.equal(meta.dataOffset, 18 + id.length, 'data offset ' + where);
          assert.equal(meta.stats.rowCrossings, 0, 'no packet crosses a row ' + where);
          assert.equal(meta.stats.packets, built.packets, 'packet count ' + where);
          assert.equal(meta.stats.runs, built.runs, 'run count ' + where);
          assert.equal(meta.stats.rawPackets, built.rawPackets, 'literal count ' + where);
          assert.equal(meta.stats.longestRun, built.longestRun, 'longest run ' + where);
          if (compression === 'raw'){
            assert.equal(built.packets, 0, 'raw files report no packets ' + where);
            assert.equal(built.pixelBytes, p.rawBytes, 'raw byte count ' + where);
          } else {
            assert.equal(built.packets, built.runs + built.rawPackets, 'packets add up ' + where);
            assert.ok(built.pixelBytes <= p.rawBytes + built.packets, 'RLE overhead is one byte per packet ' + where);
            assert.ok(built.longestRun === 0 || built.longestRun >= 2, 'runs are at least two pixels ' + where);
            assert.ok(built.longestRun <= 128, 'runs stop at 128 ' + where);
          }
          for (let i = 0; i < width * height; i += 1){
            const at = i * 4;
            assert.equal(meta.pixels[at], pixels[at], `red ${i} ${where}`);
            assert.equal(meta.pixels[at + 1], pixels[at + 1], `green ${i} ${where}`);
            assert.equal(meta.pixels[at + 2], pixels[at + 2], `blue ${i} ${where}`);
            assert.equal(meta.pixels[at + 3], depth === '32' ? pixels[at + 3] : 255, `alpha ${i} ${where}`);
          }
          roundTrips += 1;
        }
      }
    }
  }
}
assert.equal(roundTrips, KINDS.length * WIDTHS.length * HEIGHTS.length * 4, 'the round-trip sweep ran');

// ---------- Run boundaries and row-bounded packets, pinned by hand.
const flatRow = (width, rgba) => {
  const out = [];
  for (let i = 0; i < width; i += 1) out.push.apply(out, rgba);
  return out;
};
const run128 = C.buildTga({ width: 128, height: 1, compression: 'rle' }, Uint8Array.from(flatRow(128, [1, 2, 3, 255])));
assert.equal(run128.packets, 1);
assert.equal(run128.runs, 1);
assert.equal(run128.longestRun, 128);
assert.equal(run128.dataHex.slice(0, 2), 'FF', '128 identical pixels are control 0xFF');
const run129 = C.buildTga({ width: 129, height: 1, compression: 'rle' }, Uint8Array.from(flatRow(129, [1, 2, 3, 255])));
assert.equal(run129.packets, 2, '129 identical pixels are a 128-run and a single literal');
assert.equal(run129.runs, 1);
assert.equal(run129.rawPackets, 1);
assert.equal(run129.longestRun, 128);
const run130 = C.buildTga({ width: 130, height: 1, compression: 'rle' }, Uint8Array.from(flatRow(130, [1, 2, 3, 255])));
assert.equal(run130.packets, 2);
assert.equal(run130.runs, 2);
assert.equal(run130.longestRun, 128);
assert.equal(run130.pixelBytes, 10, 'two run packets are five bytes each at 32 bits');
const alternating = [];
for (let i = 0; i < 200; i += 1) alternating.push.apply(alternating, [i % 2 ? 9 : 1, 2, 3, 255]);
const altBuild = C.buildTga({ width: 200, height: 1, depth: '24', compression: 'rle' }, Uint8Array.from(alternating));
assert.equal(altBuild.packets, 2, '200 alternating pixels split into two literals');
assert.equal(altBuild.rawPackets, 2);
assert.equal(altBuild.runs, 0);
assert.equal(altBuild.pixelBytes, 2 + 600, 'two control bytes plus 600 pixel bytes');
assert.equal(altBuild.longestRun, 0);
const column = [];
for (let i = 0; i < 130; i += 1) column.push(10, 20, 30, 255);
const columnBuild = C.buildTga({ width: 1, height: 130, compression: 'rle' }, Uint8Array.from(column));
assert.equal(columnBuild.packets, 130, 'a width-1 column makes one literal packet per row');
assert.equal(columnBuild.rawPackets, 130);
assert.equal(columnBuild.pixelBytes, 650, '130 five-byte packets');
assert.equal(columnBuild.fileSize, 18 + 650 + 26);
// Identical pixels on adjacent rows are not merged into one packet.
const stacked = [];
for (let i = 0; i < 6; i += 1) stacked.push.apply(stacked, [10, 20, 30, 255]);
const stackedBuild = C.buildTga({ width: 3, height: 2, compression: 'rle' }, Uint8Array.from(stacked));
assert.equal(stackedBuild.packets, 2, 'one run packet per row');
assert.equal(stackedBuild.longestRun, 3, 'runs stop at the row end');
assert.equal(stackedBuild.pixelBytes, 10);
// A lone pixel before a long run is a literal packet of one.
const lead = [];
lead.push.apply(lead, [7, 8, 9, 255]);
for (let i = 0; i < 127; i += 1) lead.push.apply(lead, [10, 20, 30, 255]);
lead.push.apply(lead, [7, 8, 9, 255]);
lead.push.apply(lead, [7, 8, 9, 255]);
const leadBuild = C.buildTga({ width: 130, height: 1, compression: 'rle' }, Uint8Array.from(lead));
assert.equal(leadBuild.packets, 3, 'a lone pixel, a 127-run and a 2-run');
assert.equal(leadBuild.runs, 2);
assert.equal(leadBuild.rawPackets, 1);
assert.equal(leadBuild.longestRun, 127);
assert.equal(leadBuild.dataHex.slice(0, 2), '00', 'a single literal pixel has control 0x00');
assert.equal(leadBuild.dataHex.split(' ')[5], 'FE', 'the 127-run has control 0xFE');
assert.equal(leadBuild.dataHex.split(' ').length, 15, 'three packets of one control byte and four pixel bytes');

// ---------- Image IDs.
assert.equal(C.parseId(undefined), '');
assert.equal(C.parseId('logo-2026'), 'logo-2026');
assert.equal(C.parseId('x'.repeat(255)).length, 255);
assert.equal(failure({ width: 1, height: 1, id: 'y'.repeat(256) }), C.ERRORS.id);
assert.equal(failure({ width: 1, height: 1, id: 'a\nb' }), C.ERRORS.id);
assert.equal(failure({ width: 1, height: 1, id: 'a\tb' }), C.ERRORS.id);
assert.equal(failure({ width: 1, height: 1, id: 'caf\u00e9' }), C.ERRORS.id);
assert.equal(failure({ width: 1, height: 1, id: 'a\x7fb' }), C.ERRORS.id);
const idPixels = Uint8Array.from([10, 20, 30, 255]);
const withId = C.buildTga({ width: 1, height: 1, id: 'logo-2026' }, idPixels);
assert.equal(withId.fileSize, 18 + 9 + 4 + 26);
assert.equal(withId.bytes[0], 9);
assert.equal(withId.bytes[18], 0x6C, 'the ID starts right after the 18-byte header');
assert.equal(withId.bytes[26], 0x36, 'the last ID byte sits before the pixel data');
const idMeta = modelDecode(withId.bytes);
assert.equal(idMeta.id, 'logo-2026');
assert.equal(idMeta.dataOffset, 27);
assert.deepEqual(Array.from(idMeta.pixels), [10, 20, 30, 255]);

// ---------- Dimension refusals.
assert.doesNotThrow(() => C.checkDims(16384, 1));
assert.doesNotThrow(() => C.checkDims(16384, 1525));
assert.doesNotThrow(() => C.checkDims(5000, 5000));
assert.throws(() => C.checkDims(16384, 1526), new RegExp(C.ERRORS.pixels));
assert.throws(() => C.checkDims(5000, 5001), new RegExp(C.ERRORS.pixels));
assert.throws(() => C.checkDims(16385, 1), new RegExp(C.ERRORS.side));
assert.throws(() => C.checkDims(1, 16385), new RegExp(C.ERRORS.side));
assert.throws(() => C.checkDims(0, 1), new RegExp(C.ERRORS.size));
assert.throws(() => C.checkDims(1, 0), new RegExp(C.ERRORS.size));
assert.throws(() => C.checkDims(2.5, 2), new RegExp(C.ERRORS.size));
assert.throws(() => C.checkDims(2, 'abc'), new RegExp(C.ERRORS.size));
const maxPlan = C.plan({ width: 16384, height: 1525, depth: '32' });
assert.equal(maxPlan.rawBytes, 24985600 * 4);
assert.equal(maxPlan.pixelCount, 24985600);

// ---------- Catalog cases.
assert.equal(record.testCases.length, 53, 'the record ships fifty-three cases');
const kinds = { golden: 0, boundary: 0, validation: 0 };
let checked = 0;
function summarize(built){
  const p = built.plan;
  return {
    width: p.width, height: p.height, depth: p.depth, bytesPerPixel: p.bytesPerPixel,
    compression: p.compression, imageType: p.imageType, origin: p.origin, descriptor: p.descriptor,
    id: p.id, idLength: p.idLength, headerHex: built.headerHex, dataHex: built.dataHex,
    pixelBytes: built.pixelBytes, rawBytes: p.rawBytes, fileSize: built.fileSize,
    packets: built.packets, runs: built.runs, rawPackets: built.rawPackets, longestRun: built.longestRun
  };
}
for (const testCase of record.testCases){
  kinds[testCase.kind] += 1;
  const message = failure(testCase.input);
  if (testCase.expectedError){
    assert.equal(message, testCase.expectedError, testCase.name);
    continue;
  }
  assert.equal(message, null, testCase.name + ' should compute: ' + message);
  const input = Object.assign({}, testCase.input);
  const result = summarize(C.buildTga(input, Uint8Array.from(input.pixels || [])));
  for (const [target, expected] of Object.entries(testCase.expected)){
    const actual = pick(result, target);
    if (expected && typeof expected === 'object'){
      assert.deepEqual(plain(actual), plain(expected), `${testCase.name}: ${target}`);
      checked += Object.keys(expected).length;
    } else {
      assert.equal(actual, expected, `${testCase.name}: ${target}`);
      checked += 1;
    }
  }
  // Every accepted case also decodes back to its own pixels.
  const meta = modelDecode(C.buildTga(input, Uint8Array.from(input.pixels)).bytes);
  assert.equal(meta.stats.rowCrossings, 0, testCase.name + ' keeps packets inside rows');
  const px = input.pixels;
  for (let i = 0; i < input.width * input.height; i += 1){
    const at = i * 4;
    assert.equal(meta.pixels[at], px[at], `${testCase.name}: red ${i}`);
    assert.equal(meta.pixels[at + 1], px[at + 1], `${testCase.name}: green ${i}`);
    assert.equal(meta.pixels[at + 2], px[at + 2], `${testCase.name}: blue ${i}`);
    assert.equal(meta.pixels[at + 3], input.depth === '32' ? px[at + 3] : 255, `${testCase.name}: alpha ${i}`);
  }
}
assert.deepEqual(kinds, { golden: 16, boundary: 15, validation: 22 }, 'case mix');
assert.ok(checked >= 300, 'the cases replay many fields: ' + checked);

// ---------- Counts the release ships.
assert.equal(catalog.tools.length, 3159, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2897, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Image').length, 84, 'Image count');

// ---------- Uniqueness.
const others = catalog.tools.filter((tool) => tool.slug !== slug);
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');
assert.ok(!others.some((tool) => tool.name.toLowerCase() === record.name.toLowerCase()), 'the name is new');
const aliases = new Set(others.flatMap((tool) => (tool.aliases || []).map((alias) => alias.toLowerCase())));
for (const alias of record.aliases) assert.ok(!aliases.has(alias.toLowerCase()), 'alias reused: ' + alias);
const tagSets = new Set(others.map((tool) => (tool.tags || []).slice().sort().join('|')));
assert.ok(!tagSets.has(record.tags.slice().sort().join('|')), 'the tag set is reused');
for (const tool of others){
  const blob = (tool.slug + ' ' + tool.name + ' ' + (tool.aliases || []).join(' ')).toLowerCase();
  assert.ok(!/(?<![a-z])(tga|targa|truevision)(?![a-z])/.test(blob), 'a TGA concept already exists: ' + tool.slug);
}
const conversions = JSON.parse(fs.readFileSync(path.join(root, 'data/generated-conversion-tools.json'), 'utf8'));
assert.ok(JSON.stringify(conversions).indexOf(slug) === -1, 'not a conversion redirect');
const workbenches = JSON.parse(fs.readFileSync(path.join(root, 'data/formula-workbenches.json'), 'utf8'));
assert.ok(JSON.stringify(workbenches).indexOf(slug) === -1, 'not a formula workbench');

// ---------- The record itself.
assert.equal(record.category, 'Image');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.ok(record.method.length > 1500, 'the method is documented');
for (const term of ['18-byte header', 'image type', 'descriptor', 'attribute', 'image ID', 'TRUEVISION-XFILE', 'run-length', 'count + 1', 'Pillow', '25 megapixels']) {
  assert.ok(record.method.indexOf(term) > -1, 'the method names ' + term);
}
assert.ok(record.description.length > 140 && record.description.length < 400, 'the description is a summary');
assert.ok(record.sources.length >= 2, 'at least two sources');
for (const source of record.sources){
  assert.ok(/^https:\/\//.test(source.url), 'absolute https source: ' + source.url);
  assert.ok(source.title.length > 20, 'the source has a specific title');
}
assert.ok(record.sources.some((source) => source.url.indexOf('paulbourke.net') > -1), 'the format specification is cited');
assert.ok(record.sources.some((source) => source.url.indexOf('Truevision_TGA') > -1), 'the header and footer reference is cited');
assert.ok(!('testCaseCount' in record), 'testCaseCount belongs to tool-meta');

// ---------- Page contract.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\(['"]([^'"]+)['"]\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 15, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
for (const field of ['in-depth', 'in-compression', 'in-origin', 'in-id']){
  assert.ok(new RegExp(`<label[^>]*for="${field}"`).test(html), 'labelled control: ' + field);
  assert.ok(new RegExp(`id="${field}"`).test(html), 'present control: ' + field);
}
assert.ok(/<label[^>]*for="in-file"/.test(html), 'labelled picker');
assert.ok(/type="file" id="in-file" accept="image\/\*"/.test(html), 'one image input');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/aria-live="polite" aria-atomic="true"/.test(html), 'the result panel is announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main\b/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/overflow-wrap:anywhere/.test(html), 'long values wrap instead of clipping');
assert.ok(/max-width:none/.test(html), 'the shared 720 px input cap is lifted');
assert.ok(/\[hidden\]\{display:none!important\}/.test(html), 'hidden panels stay hidden');
assert.ok(/\.field select\{cursor:pointer;min-height:44px/.test(html), 'selects meet the touch target');
assert.ok(!/class="back"/.test(html), 'the shell injects the breadcrumb');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs on the page');
assert.ok(/<img id="preview" alt="/.test(html), 'the preview image has alt text');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(/type="submit"/.test(html) && /type="button"/.test(html), 'buttons declare their type');
assert.ok(/new Blob\(\[built\.bytes\], \{ type: 'image\/tga' \}\)/.test(html), 'the download is a TGA blob');
assert.ok(/download\.href = state\.blobUrl/.test(html), 'the download link points at the file');
assert.ok(/core\.buildTga\(/.test(html), 'the page hands the pixels to the core');
assert.ok(/core\.checkDims\(/.test(html), 'the page checks dimensions before reading pixels');
assert.ok(/<p class="note" id="method">/.test(html), 'the method note is on the page');
assert.ok(/function esc\(value\)/.test(html) && /&amp;/.test(html) && /&lt;/.test(html), 'the image ID is escaped before display');

console.log('image to tga converter: ' + record.testCases.length + ' catalog cases (' + checked + ' fields), '
  + roundTrips + ' round trips, 3 Pillow fixtures, ' + catalog.tools.length + ' records');
