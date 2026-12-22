/* PCX image converter: the writer and reader against an independent decoder
   written from the ZSoft PCX specification, files Pillow 13 wrote byte for
   byte, round trips over random pixel buffers, the refusals, the 68 catalog
   cases and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'pcx-image-converter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const startMarker = '/* pcxcodec-core:start */';
const endMarker = '/* pcxcodec-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { Math, Number, String, Object, JSON, Uint8Array, Array, Error, isFinite, parseInt, module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = PcxCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const hexOf = (bytes) => Array.from(bytes).map((byte) => byte.toString(16).toUpperCase().padStart(2, '0')).join(' ');
const bytesOfHex = (hex) => Uint8Array.from(hex.trim().split(/\s+/).map((pair) => parseInt(pair, 16)));
const pick = (object, key) => object[key];
const failure = (input) => {
  try {
    if (input.op === 'decode') C.decode({ hex: input.hex });
    else C.encode(input);
  } catch (error){ return error.message; }
  return null;
};

// ---------- Exported contract.
assert.deepEqual(Object.keys(C).sort(),
  ['DEFAULTS', 'ERRORS', 'LIMITS', 'VERSIONS', 'bytesToHex', 'checkDims', 'decode', 'encode', 'fingerprint', 'flatten', 'luma', 'parseHex']);
assert.deepEqual(plain(C.DEFAULTS), { color: 'rgb', dpi: '100' });
assert.deepEqual(plain(C.LIMITS),
  { headerBytes: 128, paletteBytes: 768, paletteMarkerBytes: 769, minBytes: 128, maxSide: 16384, maxPixels: 25000000, maxRun: 63, rowSlack: 64, maxDpi: 65535, hexMaxBytes: 262144, bytesPerPixel: 4 });
assert.deepEqual(Object.keys(C.VERSIONS).sort(), ['0', '2', '3', '4', '5']);
assert.ok(C.ERRORS.dpi.indexOf('65,535') > -1, 'the dpi refusal names the limit');
assert.ok(C.ERRORS.side.indexOf('16,384') > -1, 'the side refusal names the limit');
assert.equal(C.bytesToHex(Uint8Array.from([0, 10, 255])), '00 0A FF');
assert.equal(C.fingerprint(Uint8Array.from([97, 98, 99])), '1a47e90b', 'FNV-1a of abc');
assert.deepEqual(plain(C.flatten(200, 100, 50, 255)), [200, 100, 50]);
assert.deepEqual(plain(C.flatten(10, 20, 30, 0)), [255, 255, 255]);
assert.deepEqual(plain(C.flatten(10, 20, 30, 128)), [132, 137, 142]);
assert.equal(C.luma(118, 148, 3), 123, 'fixed point luma matches the 16-bit 601 form');
assert.equal(C.luma(255, 255, 255), 255);
assert.equal(C.luma(0, 0, 0), 0);
assert.equal(C.luma(255, 0, 0), 76);

// ---------- An independent decoder, written from the PCX specification.
function modelDecode(bytes){
  assert.ok(bytes.length >= 128, 'a file holds the 128-byte header');
  const u16 = (at) => bytes[at] | (bytes[at + 1] << 8);
  const version = bytes[1], bpp = bytes[3], planes = bytes[65], bpl = u16(66);
  const xMin = u16(4), yMin = u16(6), xMax = u16(8), yMax = u16(10);
  const width = xMax - xMin + 1, height = yMax - yMin + 1;
  assert.equal(bytes[0], 10, 'identifier');
  assert.equal(bytes[2], 1, 'encoding');
  assert.equal(bytes[64], 0, 'reserved byte');
  for (let at = 74; at < 128; at += 1) assert.equal(bytes[at], 0, 'filler byte ' + at);
  assert.ok(bpl >= 1, 'bytesPerLine is positive');
  assert.ok(bpl >= Math.ceil(width * bpp / 8), 'bytesPerLine holds a plane row');
  const rows = height * planes;
  const storage = new Uint8Array(rows * bpl);
  let p = 128;
  const stats = { runs: 0, literals: 0, escapes: 0, longestRun: 0 };
  for (let r = 0; r < rows; r += 1){
    let filled = 0;
    while (filled < bpl){
      assert.ok(p < bytes.length, 'data ends after row ' + r);
      const b = bytes[p]; p += 1;
      let count = 1, value = b;
      if ((b & 0xC0) === 0xC0){
        count = b & 0x3F;
        assert.ok(count >= 1 && count <= 63, 'run count in range');
        assert.ok(p < bytes.length, 'run has its value byte');
        value = bytes[p]; p += 1;
        if (count === 1){
          stats.escapes += 1;
          stats.literals += 1;
        } else {
          stats.runs += 1;
          if (count > stats.longestRun) stats.longestRun = count;
        }
      } else {
        stats.literals += 1;
      }
      assert.ok(filled + count <= bpl, 'run stays inside the plane row');
      for (let k = 0; k < count; k += 1) storage[r * bpl + filled + k] = value;
      filled += count;
    }
  }
  const trailing = bytes.length - p;
  let palette, paletteBytes = 0, mode, paletteSource, colors;
  if (bpp === 8 && planes === 1){
    if (trailing === 769 && bytes[p] === 12){
      mode = 'palette'; paletteSource = 'tail'; paletteBytes = 769; colors = 256;
      palette = bytes.slice(p + 1, p + 769);
      assert.equal(bytes.length, p + 769, 'the palette ends the file');
    } else {
      mode = 'gray'; paletteSource = 'gray'; colors = 256;
      palette = new Uint8Array(768);
      for (let i = 0; i < 256; i += 1){ palette[i * 3] = i; palette[i * 3 + 1] = i; palette[i * 3 + 2] = i; }
    }
  } else if (bpp === 8 && planes === 3){
    mode = 'rgb'; paletteSource = 'rgb'; colors = 16777216;
  } else if (bpp * planes === 1){
    mode = 'mono'; paletteSource = 'mono'; colors = 2;
    palette = Uint8Array.from([0, 0, 0, 255, 255, 255]);
  } else {
    mode = 'ega'; paletteSource = 'ega'; colors = 1 << (bpp * planes);
    palette = bytes.slice(16, 64);
  }
  const pixels = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1){
    const base = y * planes * bpl;
    for (let x = 0; x < width; x += 1){
      let r, g, b;
      if (mode === 'rgb'){
        r = storage[base + x]; g = storage[base + bpl + x]; b = storage[base + 2 * bpl + x];
      } else if (mode === 'mono'){
        const bit = (storage[base + (x >> 3)] >> (7 - (x & 7))) & 1;
        r = g = b = bit ? 255 : 0;
      } else if (mode === 'palette' || mode === 'gray'){
        const idx = storage[base + x];
        r = palette[idx * 3]; g = palette[idx * 3 + 1]; b = palette[idx * 3 + 2];
      } else {
        let idx = 0;
        for (let pl = 0; pl < planes; pl += 1){
          const bitpos = x * bpp;
          const byte = storage[base + pl * bpl + (bitpos >> 3)];
          const v = (byte >> (8 - bpp - (bitpos & 7))) & ((1 << bpp) - 1);
          idx |= v << (pl * bpp);
        }
        r = palette[idx * 3]; g = palette[idx * 3 + 1]; b = palette[idx * 3 + 2];
      }
      const at = (y * width + x) * 4;
      pixels[at] = r; pixels[at + 1] = g; pixels[at + 2] = b; pixels[at + 3] = 255;
    }
  }
  return { version, bpp, planes, bpl, width, height, mode, paletteSource, colors, trailing, stats, pixels, palette };
}
function fnv1a(bytes){
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i += 1){ h ^= bytes[i]; h = Math.imul(h, 0x01000193) >>> 0; }
  return ('00000000' + h.toString(16)).slice(-8);
}

// ---------- Files Pillow 13 wrote (im.save without options), byte for byte.
const PIXELS_4x3 = [10, 20, 30, 255, 10, 20, 30, 255, 200, 201, 202, 255, 0, 0, 0, 255,
  200, 201, 202, 255, 255, 255, 255, 255, 1, 2, 3, 255, 1, 2, 4, 255,
  1, 2, 4, 255, 1, 2, 4, 255, 0, 0, 0, 255, 0, 0, 0, 255];
const PILLOW_RGB = '0A 05 01 08 00 00 00 00 03 00 02 00 64 00 64 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 FF FF FF FF FF FF FF FF FF FF FF FF FF FF FF FF FF FF FF FF FF FF FF FF 00 03 04 00 01 00 04 00 03 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 C2 0A C1 C8 00 C2 14 C1 C9 00 C2 1E C1 CA 00 C1 C8 C1 FF C2 01 C1 C9 C1 FF C2 02 C1 CA C1 FF 03 04 C2 01 C2 00 C2 02 C2 00 C2 04 C2 00';
const builtRgb = C.encode({ width: 4, height: 3, color: 'rgb', dpi: '100', pixels: PIXELS_4x3 });
assert.equal(hexOf(builtRgb.bytes), PILLOW_RGB, '24-bit RGB matches Pillow byte for byte');
assert.equal(builtRgb.headerHex, hexOf(bytesOfHex(PILLOW_RGB).slice(0, 128)));
assert.equal(builtRgb.fileChecksum, fnv1a(builtRgb.bytes));
const rgbDecoded = modelDecode(builtRgb.bytes);
assert.deepEqual(Array.from(rgbDecoded.pixels), PIXELS_4x3, 'the model decoder reads the pixels back');
assert.equal(rgbDecoded.stats.runs, builtRgb.runs);
assert.equal(rgbDecoded.stats.literals, builtRgb.literals);
assert.equal(rgbDecoded.stats.longestRun, builtRgb.longestRun);
assert.equal(builtRgb.dataBytes, 45);
assert.equal(builtRgb.pixelBytes, 36);

// Pillow's greyscale file: same header with one plane, six luma bytes a row, then the ramp trailer.
const builtGray = C.encode({ width: 4, height: 3, color: 'gray', dpi: '100', pixels: PIXELS_4x3 });
const pillHeader = bytesOfHex(PILLOW_RGB).slice(0, 128);
pillHeader[65] = 1;
assert.equal(hexOf(builtGray.bytes.slice(0, 128)), hexOf(pillHeader), 'greyscale header is Pillow\'s header with one plane');
assert.equal(builtGray.dataHex, 'C2 12 C1 C9 00 C1 C9 C1 FF C2 02 C2 02 C2 00', 'greyscale data matches Pillow byte for byte');
assert.equal(builtGray.bytes[128 + builtGray.dataBytes], 12, 'the palette trailer starts with 0x0C');
assert.equal(builtGray.bytes.length, 128 + builtGray.dataBytes + 769, 'the trailer is 769 bytes');
for (let i = 0; i < 256; i += 1){
  assert.equal(builtGray.bytes[128 + builtGray.dataBytes + 1 + i * 3], i, 'ramp red ' + i);
  assert.equal(builtGray.bytes[128 + builtGray.dataBytes + 2 + i * 3], i, 'ramp green ' + i);
  assert.equal(builtGray.bytes[128 + builtGray.dataBytes + 3 + i * 3], i, 'ramp blue ' + i);
}
const grayDecoded = modelDecode(builtGray.bytes);
assert.equal(grayDecoded.mode, 'palette');
assert.equal(grayDecoded.paletteSource, 'tail');

// Pillow's flat 130 by 1 RGB file (runs capped at 63, then a 4-run).
const FLAT_PIXELS = [];
for (let i = 0; i < 130; i += 1) FLAT_PIXELS.push(7, 8, 9, 255);
const PILLOW_FLAT = '0A 05 01 08 00 00 00 00 81 00 00 00 64 00 64 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 FF FF FF FF FF FF FF FF FF FF FF FF FF FF FF FF FF FF FF FF FF FF FF FF 00 03 82 00 01 00 82 00 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 FF 07 FF 07 C4 07 FF 08 FF 08 C4 08 FF 09 FF 09 C4 09';
const builtFlat = C.encode({ width: 130, height: 1, color: 'rgb', dpi: '100', pixels: FLAT_PIXELS });
assert.equal(hexOf(builtFlat.bytes), PILLOW_FLAT, 'flat 130 by 1 matches Pillow byte for byte');
assert.equal(builtFlat.runs, 9);
assert.equal(builtFlat.longestRun, 63);
assert.equal(builtFlat.bytesPerLine, 130);

// Pillow's 1-bit file (9 pixels wide, 2 rows), read back as black and white.
const PILLOW_1BIT = '0A 02 01 01 00 00 00 00 03 00 02 00 64 00 64 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 FF FF FF FF FF FF FF FF FF FF FF FF FF FF FF FF FF FF FF FF FF FF FF FF 00 01 02 00 01 00 04 00 03 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 20 00 C1 C0 00 00 00';
const oneBit = C.decode({ hex: PILLOW_1BIT });
assert.equal(oneBit.mode, 'mono');
assert.equal(oneBit.version, 2);
assert.equal(oneBit.width, 4);
assert.equal(oneBit.height, 3);
assert.equal(oneBit.bytesPerLine, 2);
assert.equal(oneBit.dataBytes, 7);
assert.equal(oneBit.notes.length, 1);
assert.ok(oneBit.notes[0].indexOf('padding') > -1, 'the padding note is reported');
assert.equal(oneBit.pixelChecksum, fnv1a(oneBit.pixels));
const oneBitModel = modelDecode(bytesOfHex(PILLOW_1BIT));
assert.equal(oneBitModel.bpl, 2);
assert.equal(oneBitModel.trailing, 0);

// A 2-plane 1-bpp file: Pillow decodes it as palette indices [1, 2, 3, 0],
// so plane 0 is the least significant bit and the header EGA palette is used.
const TWO_PLANE = '0A 05 01 01 00 00 00 00 03 00 00 00 64 00 64 00 00 00 00 10 10 10 20 20 20 30 30 30 40 40 40 50 50 50 60 60 60 70 70 70 80 80 80 90 90 90 A0 A0 A0 B0 B0 B0 C0 C0 C0 D0 D0 D0 E0 E0 E0 F0 F0 F0 00 02 02 00 01 00 04 00 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 A0 00 60 00';
const twoPlane = C.decode({ hex: TWO_PLANE });
assert.equal(twoPlane.mode, 'ega');
assert.equal(twoPlane.colors, 4);
assert.deepEqual(Array.from(twoPlane.pixels.slice(0, 4)), [16, 16, 16, 255]);
assert.deepEqual(Array.from(twoPlane.pixels.slice(4, 8)), [32, 32, 32, 255]);
assert.deepEqual(Array.from(twoPlane.pixels.slice(8, 12)), [48, 48, 48, 255]);
assert.deepEqual(Array.from(twoPlane.pixels.slice(12, 16)), [0, 0, 0, 255]);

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
  const palette = [[0, 0, 0, 255], [255, 255, 255, 255], [10, 20, 30, 255], [192, 193, 255, 255], [200, 100, 50, 255], [1, 2, 3, 255]];
  for (let i = 0; i < width * height; i += 1){
    const at = i * 4;
    if (kind === 'random'){
      pixels[at] = Math.floor(random() * 256); pixels[at + 1] = Math.floor(random() * 256);
      pixels[at + 2] = Math.floor(random() * 256); pixels[at + 3] = 255;
    } else if (kind === 'flat'){
      pixels[at] = 7; pixels[at + 1] = 8; pixels[at + 2] = 9; pixels[at + 3] = 255;
    } else if (kind === 'runs'){
      const tone = palette[Math.floor(i / 5) % 3];
      pixels.set(tone, at);
    } else if (kind === 'high'){
      pixels[at] = palette[3 + Math.floor(random() * 3)][0]; pixels[at + 1] = 193; pixels[at + 2] = 255; pixels[at + 3] = 255;
    } else {
      pixels.set(palette[Math.floor(random() * palette.length)], at);
    }
  }
  return pixels;
}
const WIDTHS = [1, 2, 3, 4, 5, 7, 8, 16, 33, 63, 64, 65, 127, 130, 257];
const HEIGHTS = [1, 2, 3, 5];
const KINDS = ['random', 'flat', 'runs', 'high', 'palette'];
let roundTrips = 0;
let seed = 700;
for (const kind of KINDS){
  for (const width of WIDTHS){
    for (const height of HEIGHTS){
      for (const color of ['rgb', 'gray']){
        seed += 17;
        const where = `${width}x${height} ${kind} ${color}`;
        const dpi = [72, 100, 300, 1200, 65535][seed % 5];
        const pixels = pixelsFor(kind, width, height, seed);
        const built = C.encode({ width, height, color, dpi, pixels });
        const bpl = width + (width % 2);
        assert.equal(built.bytesPerLine, bpl, 'bytesPerLine ' + where);
        assert.equal(built.version, 5);
        assert.equal(built.bitsPerPixel, 8);
        assert.equal(built.planes, color === 'rgb' ? 3 : 1, 'planes ' + where);
        assert.equal(built.paletteBytes, color === 'gray' ? 769 : 0, 'palette bytes ' + where);
        assert.equal(built.fileSize, built.bytes.length, 'file size ' + where);
        assert.equal(built.fileSize, 128 + built.dataBytes + built.paletteBytes, 'size parts ' + where);
        assert.equal(built.pixelBytes, height * built.planes * bpl, 'pixel bytes ' + where);
        assert.equal(built.bytes[1], 5, 'version byte ' + where);
        assert.equal(built.bytes[65], built.planes, 'plane byte ' + where);
        assert.equal(built.bytes[66], bpl & 255, 'bytesPerLine low ' + where);
        assert.equal(built.bytes[68], 1, 'palette type ' + where);
        assert.equal(built.bytes[12] + (built.bytes[13] << 8), dpi, 'dpi ' + where);
        assert.equal(built.bytes[8] + (built.bytes[9] << 8), width - 1, 'xMax ' + where);
        assert.equal(built.bytes[10] + (built.bytes[11] << 8), height - 1, 'yMax ' + where);
        assert.equal(built.runs + built.literals > 0, true, 'the RLE stream has packets ' + where);
        assert.ok(built.longestRun <= 63, 'runs stop at 63 ' + where);
        assert.ok(built.longestRun === 0 || built.longestRun >= 2, 'runs are at least two ' + where);
        assert.ok(built.dataBytes <= built.planes * (height * width * 2 + height * (bpl - width)), 'worst-case data bound ' + where);
        const model = modelDecode(built.bytes);
        assert.equal(model.width, width, 'model width ' + where);
        assert.equal(model.height, height, 'model height ' + where);
        assert.equal(model.bpl, bpl, 'model bpl ' + where);
        assert.equal(model.stats.runs, built.runs, 'model runs ' + where);
        assert.equal(model.stats.literals, built.literals, 'model literals ' + where);
        assert.equal(model.stats.longestRun, built.longestRun, 'model longest ' + where);
        assert.equal(model.trailing, built.paletteBytes, 'model trailing ' + where);
        if (width % 2 === 1){
          // The padding byte of every plane row is a plain zero literal.
          assert.ok(bpl - width === 1, 'padding ' + where);
        }
        const decoded = C.decode(built.bytes);
        assert.equal(decoded.pixelChecksum, fnv1a(decoded.pixels), 'checksum ' + where);
        assert.deepEqual(Array.from(decoded.pixels), Array.from(model.pixels), 'core and model pixels agree ' + where);
        assert.equal(decoded.dataBytes, built.dataBytes, 'decoded data bytes ' + where);
        assert.equal(decoded.runs, built.runs, 'decoded runs ' + where);
        if (color === 'rgb'){
          assert.equal(decoded.mode, 'rgb');
          for (let i = 0; i < width * height; i += 1){
            const at = i * 4;
            assert.equal(decoded.pixels[at], pixels[at], `red ${i} ${where}`);
            assert.equal(decoded.pixels[at + 1], pixels[at + 1], `green ${i} ${where}`);
            assert.equal(decoded.pixels[at + 2], pixels[at + 2], `blue ${i} ${where}`);
            assert.equal(decoded.pixels[at + 3], 255, `alpha ${i} ${where}`);
          }
        } else {
          assert.equal(decoded.mode, 'palette');
          assert.equal(decoded.paletteSource, 'tail');
          assert.equal(decoded.fileSize, 128 + built.dataBytes + 769);
          for (let i = 0; i < width * height; i += 1){
            const at = i * 4;
            const luma = C.luma(pixels[at], pixels[at + 1], pixels[at + 2]);
            assert.equal(decoded.pixels[at], luma, `grey ${i} ${where}`);
            assert.equal(decoded.pixels[at + 1], luma, `grey g ${i} ${where}`);
            assert.equal(decoded.pixels[at + 2], luma, `grey b ${i} ${where}`);
          }
        }
        // A decode re-encoded is stable for these opaque pixels.
        const again = C.encode({ width, height, color, dpi, pixels: decoded.pixels });
        assert.equal(again.fileChecksum, built.fileChecksum, 're-encode is stable ' + where);
        roundTrips += 1;
      }
    }
  }
}
assert.equal(roundTrips, KINDS.length * WIDTHS.length * HEIGHTS.length * 2, 'the round-trip sweep ran');

// ---------- Run boundaries, escapes and padding, pinned by hand.
const solid = (width, rgba) => {
  const out = [];
  for (let i = 0; i < width; i += 1) out.push.apply(out, rgba);
  return out;
};
const run63 = C.encode({ width: 63, height: 1, color: 'gray', dpi: '100', pixels: solid(63, [7, 8, 9, 255]) });
assert.equal(run63.dataHex, 'FF 08 00', '63 identical luma bytes are a 63-run and the pad byte');
assert.equal(run63.runs, 1);
assert.equal(run63.longestRun, 63);
const run64 = C.encode({ width: 64, height: 1, color: 'gray', dpi: '100', pixels: solid(64, [7, 8, 9, 255]) });
assert.equal(run64.dataHex, 'FF 08 08', '64 identical bytes are a 63-run and one literal');
assert.equal(run64.runs, 1);
assert.equal(run64.literals, 1);
const run65 = C.encode({ width: 65, height: 1, color: 'gray', dpi: '100', pixels: solid(65, [10, 20, 30, 255]) });
assert.equal(run65.dataHex, 'FF 12 C2 12 00', '65 identical bytes are a 63-run, a 2-run and the pad byte');
assert.equal(run65.runs, 2);
assert.equal(run65.longestRun, 63);
const run130 = C.encode({ width: 130, height: 1, color: 'gray', dpi: '100', pixels: solid(130, [7, 8, 9, 255]) });
assert.equal(run130.dataHex, 'FF 08 FF 08 C4 08');
// Escapes: a lone byte at or above 0xC0, a run of two high bytes elsewhere, and the 0xC1 form.
const high = C.encode({ width: 5, height: 1, color: 'rgb', dpi: '100',
  pixels: [192, 0, 0, 255, 193, 0, 0, 255, 255, 0, 0, 255, 10, 0, 0, 255, 10, 0, 0, 255] });
assert.equal(high.dataHex, 'C1 C0 C1 C1 C1 FF C2 0A 00 C5 00 00 C5 00 00', 'high bytes are escaped, the odd width pads each plane with a zero literal');
assert.equal(high.escapes, 3);
assert.equal(high.runs, 3);
assert.equal(high.literals, 6, 'three escaped bytes and three pad bytes');
assert.equal(high.longestRun, 5);
const twoHigh = C.encode({ width: 2, height: 1, color: 'gray', dpi: '100', pixels: solid(2, [200, 200, 200, 255]) });
assert.equal(twoHigh.dataHex, 'C2 C8', 'two equal high bytes are a run of two');
assert.equal(twoHigh.runs, 1);
assert.equal(twoHigh.longestRun, 2);
assert.equal(twoHigh.escapes, 0);
const alternating = [];
for (let i = 0; i < 200; i += 1) alternating.push.apply(alternating, i % 2 ? [9, 8, 7, 255] : [1, 2, 3, 255]);
const alt = C.encode({ width: 200, height: 1, color: 'rgb', dpi: '100', pixels: alternating });
assert.equal(alt.runs, 0, 'alternating bytes never form a run');
assert.equal(alt.longestRun, 0);
assert.equal(alt.dataBytes, 600, 'three planes of 200 literals');
const column = C.encode({ width: 1, height: 3, color: 'rgb', dpi: '100', pixels: [10, 20, 30, 255, 10, 20, 30, 255, 1, 2, 3, 255] });
assert.equal(column.dataHex, '0A 00 14 00 1E 00 0A 00 14 00 1E 00 01 00 02 00 03 00', 'a one-pixel row is a literal plus the pad');
assert.equal(column.literals, 18);
assert.equal(column.planes, 3);

// ---------- Header and limit checks.
const wideMax = C.encode({ width: 16384, height: 1, color: 'rgb', dpi: '65535', pixels: new Uint8Array(16384 * 4) });
assert.equal(wideMax.pixelBytes, 16384 * 3);
assert.equal(wideMax.bytesPerLine, 16384);
assert.equal(wideMax.dpi, 65535);
assert.equal(wideMax.fileSize, 128 + wideMax.dataBytes);
assert.equal(wideMax.runs, 3 * Math.ceil(16384 / 63), '16384 zero bytes are 261 runs per plane');
assert.equal(wideMax.longestRun, 63);
assert.doesNotThrow(() => C.checkDims(16384, 1));
assert.doesNotThrow(() => C.checkDims(16384, 1525));
assert.doesNotThrow(() => C.checkDims(5000, 5000));
assert.throws(() => C.checkDims(16384, 1526), new RegExp(C.ERRORS.pixels));
assert.throws(() => C.checkDims(5001, 5000), new RegExp(C.ERRORS.pixels));
assert.throws(() => C.checkDims(16385, 1), new RegExp(C.ERRORS.side));
assert.throws(() => C.checkDims(0, 1), new RegExp(C.ERRORS.size));
assert.throws(() => C.checkDims(2, 1.5), new RegExp(C.ERRORS.size));
const onePixel = [0, 0, 0, 255];
assert.equal(failure({ width: 1, height: 1, color: 'rgb', dpi: '1', pixels: onePixel }), null);
assert.equal(failure({ width: 1, height: 1, color: 'gray', dpi: '65535', pixels: onePixel }), null);
for (const bad of [0, 65536, '1.5', 'abc', '']){
  assert.equal(failure({ width: 1, height: 1, color: 'rgb', dpi: bad, pixels: onePixel }), bad === '' ? C.ERRORS.dpi : C.ERRORS.dpi, 'dpi refusal ' + bad);
}
assert.equal(failure({ width: 1, height: 1, color: 'rgb', dpi: '10.5', pixels: onePixel }), C.ERRORS.dpi);
assert.equal(failure({ width: 1, height: 1, color: 'rgba', dpi: '100', pixels: onePixel }), C.ERRORS.color);
assert.equal(failure({ width: 1, height: 1, color: 'rgb', dpi: '100', pixels: [0, 0, 0] }), C.ERRORS.samples);
assert.equal(failure({ width: 1, height: 1, color: 'rgb', dpi: '100', pixels: [256, 0, 0, 255] }), C.ERRORS.sampleByte);
assert.equal(failure({ width: 1, height: 1, color: 'rgb', dpi: '100', pixels: [0, -1, 0, 255] }), C.ERRORS.sampleByte);
assert.equal(failure({ width: 0, height: 1, color: 'rgb', dpi: '100', pixels: [] }), C.ERRORS.size);
assert.equal(failure({ width: 16385, height: 1, color: 'rgb', dpi: '100', pixels: [] }), C.ERRORS.side);
assert.equal(failure({ width: 16384, height: 1526, color: 'rgb', dpi: '100', pixels: [] }), C.ERRORS.pixels);

// ---------- Hex input, truncation and decode refusals.
const mini = C.encode({ width: 1, height: 1, color: 'rgb', dpi: '100', pixels: onePixel });
const miniHex = hexOf(mini.bytes);
assert.equal(failure({ op: 'decode', hex: '' }), C.ERRORS.empty);
assert.equal(failure({ op: 'decode', hex: '   ' }), C.ERRORS.empty);
assert.equal(failure({ op: 'decode', hex: 'zz' }), '"zz" is not a hex byte.');
assert.equal(failure({ op: 'decode', hex: '0A 0' }), '"0" has an odd number of hex digits.');
assert.equal(failure({ op: 'decode', hex: 'xyz: ' + miniHex }), 'The offset label "xyz:" is not hex.');
assert.equal(failure({ op: 'decode', hex: '00 '.repeat(262145) }), C.ERRORS.tooBigHex);
assert.equal(C.bytesToHex(C.parseHex('0x' + miniHex.split(' ').join(':'))), miniHex, 'parseHex ignores 0x prefixes and colons');
assert.equal(C.decode('00FF: ' + miniHex).width, 1);
assert.equal(failure({ op: 'decode', hex: hexOf(mini.bytes.slice(0, 127)) }), C.ERRORS.short);
const wrongMfr = new Uint8Array(mini.bytes); wrongMfr[0] = 9;
assert.equal(failure({ op: 'decode', hex: hexOf(wrongMfr) }), C.ERRORS.manufacturer);
const wrongVer = new Uint8Array(mini.bytes); wrongVer[1] = 7;
assert.equal(failure({ op: 'decode', hex: hexOf(wrongVer) }), C.ERRORS.version);
const wrongEnc = new Uint8Array(mini.bytes); wrongEnc[2] = 0;
assert.equal(failure({ op: 'decode', hex: hexOf(wrongEnc) }), C.ERRORS.encoding);
const wrongBpp = new Uint8Array(mini.bytes); wrongBpp[3] = 3;
assert.equal(failure({ op: 'decode', hex: hexOf(wrongBpp) }), C.ERRORS.bpp);
const noPlanes = new Uint8Array(mini.bytes); noPlanes[65] = 0;
assert.equal(failure({ op: 'decode', hex: hexOf(noPlanes) }), C.ERRORS.planes);
const fivePlanes = new Uint8Array(mini.bytes); fivePlanes[65] = 5;
assert.equal(failure({ op: 'decode', hex: hexOf(fivePlanes) }), C.ERRORS.planes);
const fourPlanes = new Uint8Array(mini.bytes); fourPlanes[65] = 4;
assert.equal(failure({ op: 'decode', hex: hexOf(fourPlanes) }), C.ERRORS.layout);
const narrowRow = new Uint8Array(mini.bytes); narrowRow[66] = 0;
assert.equal(failure({ op: 'decode', hex: hexOf(narrowRow) }), C.ERRORS.rowBytes);
const wideRow = new Uint8Array(mini.bytes); wideRow[66] = 100; wideRow[67] = 0;
assert.equal(failure({ op: 'decode', hex: hexOf(wideRow) }), C.ERRORS.rowBytesWide);
const emptyWindow = new Uint8Array(mini.bytes); emptyWindow[4] = 5; emptyWindow[5] = 0;
assert.equal(failure({ op: 'decode', hex: hexOf(emptyWindow) }), C.ERRORS.window);
const oldEight = new Uint8Array(mini.bytes); oldEight[1] = 3;
assert.equal(failure({ op: 'decode', hex: hexOf(oldEight) }), C.ERRORS.version8);
const cut = mini.bytes.slice(0, mini.bytes.length - 2);
assert.equal(failure({ op: 'decode', hex: hexOf(cut) }), C.ERRORS.truncated);
const runZero = new Uint8Array(mini.bytes); runZero[128] = 0xC0; runZero[129] = 0;
assert.equal(failure({ op: 'decode', hex: hexOf(runZero) }), C.ERRORS.runZero);
const overrun = new Uint8Array(mini.bytes); overrun[128] = 0xC5; overrun[129] = 1;
assert.equal(failure({ op: 'decode', hex: hexOf(overrun) }), C.ERRORS.overrun);
const trailing = new Uint8Array(mini.bytes.length + 2); trailing.set(mini.bytes); trailing[trailing.length - 1] = 1;
const withTrail = C.decode({ hex: hexOf(trailing) });
assert.equal(withTrail.trailingBytes, 2);
assert.equal(withTrail.notes.length, 2, 'a trailing note and the padding note');
assert.ok(withTrail.notes[0].indexOf('after the image data are not used') > -1);
assert.ok(withTrail.notes[1].indexOf('padding') > -1);
const offsetWindow = new Uint8Array(mini.bytes);
offsetWindow[4] = 5; offsetWindow[8] = 5;
const shifted = C.decode({ hex: hexOf(offsetWindow) });
assert.equal(shifted.width, 1);
assert.ok(shifted.notes.some((note) => note.indexOf('offset is ignored') > -1), 'the window offset is noted');
const noPalette = C.decode({ hex: hexOf(bytesOfHex(PILLOW_1BIT)) });
assert.equal(noPalette.paletteBytes, 0);
const grayNoTail = (() => {
  const b = new Uint8Array(mini.bytes);
  b[65] = 1; b[66] = 2; b[67] = 0; b[128] = 16; b[129] = 0;
  return C.decode({ hex: hexOf(b) });
})();
assert.equal(grayNoTail.mode, 'gray');
assert.equal(grayNoTail.paletteSource, 'gray');
assert.deepEqual(Array.from(grayNoTail.pixels.slice(0, 4)), [16, 16, 16, 255]);
const customTail = (() => {
  const base = mini.bytes.slice(0, 130);
  base[8] = 1;
  base[65] = 1; base[66] = 2; base[67] = 0; base[128] = 1; base[129] = 2;
  const out = new Uint8Array(base.length + 769);
  out.set(base, 0);
  out[out.length - 769] = 12;
  for (let i = 0; i < 256; i += 1){
    out[out.length - 768 + i * 3] = 255 - i;
    out[out.length - 768 + i * 3 + 1] = i;
    out[out.length - 768 + i * 3 + 2] = (i * 2) & 255;
  }
  return C.decode({ hex: hexOf(out) });
})();
assert.equal(customTail.paletteSource, 'tail');
assert.equal(customTail.paletteBytes, 769);
assert.deepEqual(Array.from(customTail.pixels.slice(0, 4)), [254, 1, 2, 255]);
assert.deepEqual(Array.from(customTail.pixels.slice(4, 8)), [253, 2, 4, 255]);
// The 0x0C marker must come exactly 769 bytes from the end to count as a palette.
const markerWrongPlace = new Uint8Array(130 + 768);
markerWrongPlace.set(mini.bytes.slice(0, 130), 0);
markerWrongPlace[8] = 1;
markerWrongPlace[65] = 1; markerWrongPlace[66] = 2; markerWrongPlace[67] = 0;
markerWrongPlace[128] = 1; markerWrongPlace[129] = 2;
markerWrongPlace[markerWrongPlace.length - 768] = 12;
const notAPalette = C.decode({ hex: hexOf(markerWrongPlace) });
assert.equal(notAPalette.paletteSource, 'gray');
assert.equal(notAPalette.trailingBytes, 768);

// ---------- Catalog cases.
assert.equal(record.testCases.length, 68, 'the record ships sixty-eight cases');
const kinds = { golden: 0, boundary: 0, validation: 0 };
let checked = 0;
function summarizeEncode(built){
  const out = {};
  for (const key of ['width', 'height', 'color', 'dpi', 'version', 'bitsPerPixel', 'planes', 'bytesPerLine', 'paletteType',
    'dataBytes', 'pixelBytes', 'paletteBytes', 'fileSize', 'runs', 'literals', 'escapes', 'longestRun', 'headerHex', 'dataHex', 'fileChecksum']){
    out[key] = built[key];
  }
  return out;
}
function summarizeDecode(decoded){
  const out = {};
  for (const key of ['width', 'height', 'version', 'bitsPerPixel', 'planes', 'xMin', 'yMin', 'dpiX', 'dpiY', 'bytesPerLine',
    'paletteType', 'mode', 'paletteSource', 'colors', 'pixelBytes', 'dataBytes', 'trailingBytes', 'paletteBytes', 'fileSize',
    'runs', 'literals', 'escapes', 'longestRun', 'pixelChecksum', 'fileChecksum', 'notes']){
    out[key] = decoded[key];
  }
  return out;
}
for (const testCase of record.testCases){
  kinds[testCase.kind] += 1;
  const message = failure(testCase.input);
  if (testCase.expectedError){
    assert.equal(message, testCase.expectedError, testCase.name);
    continue;
  }
  assert.equal(message, null, testCase.name + ' should compute: ' + message);
  const result = testCase.input.op === 'decode'
    ? summarizeDecode(C.decode({ hex: testCase.input.hex }))
    : summarizeEncode(C.encode(testCase.input));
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
  if (testCase.input.op === 'decode'){
    const meta = modelDecode(bytesOfHex(testCase.input.hex));
    assert.equal(fnv1a(meta.pixels), testCase.expected.pixelChecksum, testCase.name + ' model pixels agree');
    assert.equal(meta.stats.runs, testCase.expected.runs, testCase.name + ' model runs agree');
  } else {
    const meta = modelDecode(C.encode(testCase.input).bytes);
    assert.equal(meta.width, testCase.input.width, testCase.name + ' model width');
    assert.equal(meta.height, testCase.input.height, testCase.name + ' model height');
    assert.equal(meta.stats.runs, testCase.expected.runs, testCase.name + ' model runs');
    assert.equal(meta.stats.longestRun, testCase.expected.longestRun, testCase.name + ' model longest run');
  }
}
assert.deepEqual(kinds, { golden: 16, boundary: 23, validation: 29 }, 'case mix');
assert.ok(checked >= 700, 'the cases replay many fields: ' + checked);

// ---------- Counts the release ships.
assert.equal(catalog.tools.length, 3163, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2901, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Image').length, 85, 'Image count');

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
  assert.ok(!/(?<![a-z])(pcx|zsoft|pc paintbrush|pixel paintbrush)(?![a-z])/.test(blob), 'a PCX concept already exists: ' + tool.slug);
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
for (const term of ['128-byte header', '0x0A', '0x0C', 'run-length', 'low six bits', 'bytesPerLine', 'EGA palette', 'Pillow', '25 megapixels', '0xC0']) {
  assert.ok(record.method.indexOf(term) > -1, 'the method names ' + term);
}
assert.ok(record.description.length > 140 && record.description.length < 400, 'the description is a summary');
assert.ok(record.sources.length >= 3, 'at least three sources');
for (const source of record.sources){
  assert.ok(/^https:\/\//.test(source.url), 'absolute https source: ' + source.url);
  assert.ok(source.title.length > 20, 'the source has a specific title');
}
assert.ok(record.sources.some((source) => source.url.indexOf('en.wikipedia.org/wiki/PCX') > -1), 'the header and RLE reference is cited');
assert.ok(record.sources.some((source) => source.url.indexOf('fileformat.info/format/pcx') > -1), 'the PCX specification summary is cited');
assert.ok(record.sources.some((source) => source.url.indexOf('pillow.readthedocs.io') > -1), 'the Pillow PCX modes are cited');
assert.ok(!('testCaseCount' in record), 'testCaseCount belongs to tool-meta');

// ---------- Page contract.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\(['"]([^'"]+)['"]\)|\$\("([^"]+)"\)/g)].map((match) => match[1] || match[2]);
assert.ok(requestedIds.length >= 20, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
for (const field of ['in-color', 'in-dpi']){
  assert.ok(new RegExp(`<label[^>]*for="${field}"`).test(html), 'labelled control: ' + field);
  assert.ok(new RegExp(`id="${field}"`).test(html), 'present control: ' + field);
}
assert.ok(/<label[^>]*for="in-file"/.test(html), 'labelled image picker');
assert.ok(/type="file" id="in-file" accept="image\/\*"/.test(html), 'one image input');
assert.ok(/<label[^>]*for="pcx-file"/.test(html), 'labelled pcx picker');
assert.ok(/type="file" id="pcx-file"/.test(html), 'one pcx input');
assert.ok(/<label[^>]*for="pcx-hex"/.test(html), 'labelled hex box');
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
assert.ok(/new Blob\(\[built\.bytes\], \{ type: "image\/x-pcx" \}\)/.test(html), 'the download is a PCX blob');
assert.ok(/download\.href = state\.blobUrl/.test(html), 'the download link points at the file');
assert.ok(/canvas\.toBlob\(/.test(html), 'the decoded picture becomes a PNG');
assert.ok(/C\.encode\(/.test(html), 'the page hands the pixels to the core');
assert.ok(/C\.decode\(\{ bytes: state\.decodeBytes \}\)/.test(html), 'the page decodes file bytes with the core');
assert.ok(/C\.decode\(\{ hex: els\.pcxHex\.value \}\)/.test(html), 'the page decodes pasted hex with the core');
assert.ok(/<p class="note" id="method">/.test(html), 'the method note is on the page');
assert.ok(/<canvas id="pcx-canvas"[^>]*role="img"/.test(html), 'the decoded canvas is labelled');
assert.ok(/keydown/.test(html) && /ctrlKey/.test(html), 'Ctrl+Enter decodes the hex box');

console.log('pcx image converter: ' + record.testCases.length + ' catalog cases (' + checked + ' fields), '
  + roundTrips + ' round trips, 4 Pillow fixtures, ' + catalog.tools.length + ' records');
