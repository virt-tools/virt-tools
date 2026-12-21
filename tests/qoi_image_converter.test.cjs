/* QOI image converter: the codec against files written by the reference qoi.h,
   a second decoder written from the specification, round trips over random
   pixel buffers, the refusals, the 44 catalog cases and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'qoi-image-converter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const startMarker = '/* qoicodec-core:start */';
const endMarker = '/* qoicodec-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { Math, Number, String, Object, JSON, Uint8Array, Uint32Array, Array, Error, isFinite, parseInt, module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = QoiCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const bytesOfHex = (hex) => Uint8Array.from(hex.trim().split(/\s+/).map((pair) => parseInt(pair, 16)));
const hexOf = (bytes) => Array.from(bytes).map((byte) => byte.toString(16).toUpperCase().padStart(2, '0')).join(' ');
const pick = (object, dotted) => dotted.split('.').reduce((value, key) => (value == null ? value : value[key]), object);
const failure = (input) => {
  try {
    if (input.op === 'decode') C.decode(input.hex !== undefined ? { hex: input.hex } : { bytes: input.bytes });
    else C.encode(input);
  } catch (error){ return error.message; }
  return null;
};
const MARKER = '00 00 00 00 00 00 00 01';

// ---------- Exported contract.
assert.deepEqual(Object.keys(C).sort(),
  ['CHUNK_ORDER', 'CHUNK_TAGS', 'DEFAULTS', 'ERRORS', 'LIMITS', 'bytesToHex', 'checkDims', 'decode', 'encode', 'fingerprint', 'indexHash', 'parseHex']);
assert.deepEqual(plain(C.DEFAULTS), { channels: '4', colorspace: '0' });
assert.deepEqual(plain(C.LIMITS),
  { headerBytes: 14, endMarkerBytes: 8, minBytes: 22, maxSide: 16384, maxPixels: 16000000, bytesPerPixel: 4, maxRun: 62, hexMaxBytes: 65536 });
assert.deepEqual(plain(C.CHUNK_ORDER), ['index', 'diff', 'luma', 'run', 'rgb', 'rgba']);
assert.deepEqual(plain(C.CHUNK_TAGS), { index: '00', diff: '01', luma: '10', run: '11', rgb: 'FE', rgba: 'FF' });
assert.ok(C.ERRORS.magic.indexOf('qoif') > -1, 'the magic refusal names qoif');
assert.ok(C.ERRORS.endMarker.indexOf('seven zero bytes') > -1, 'the marker refusal is explicit');

// The index hash is the specification's (r*3 + g*5 + b*7 + a*11) mod 64.
const hashModel = (r, g, b, a) => (r * 3 + g * 5 + b * 7 + a * 11) % 64;
let hashed = 0;
for (const [r, g, b, a] of [[0, 0, 0, 0], [0, 0, 0, 255], [255, 255, 255, 255], [1, 2, 3, 4], [10, 20, 30, 255], [200, 100, 50, 128], [255, 0, 0, 255], [0, 255, 0, 0]]){
  assert.equal(C.indexHash(r, g, b, a), hashModel(r, g, b, a), `hash ${r},${g},${b},${a}`);
  hashed += 1;
}
assert.equal(hashed, 8);

// parseHex ignores separators and offset labels, and refuses anything else.
assert.deepEqual(Array.from(C.parseHex('71 6F:69,66')), [0x71, 0x6F, 0x69, 0x66]);
assert.deepEqual(Array.from(C.parseHex('0x71 0x6f 0X69 66')), [0x71, 0x6F, 0x69, 0x66]);
assert.deepEqual(Array.from(C.parseHex('0000: 71 6F\n\t69 66')), [0x71, 0x6F, 0x69, 0x66]);
assert.equal(failure({ op: 'decode', hex: '' }), C.ERRORS.empty);
assert.equal(failure({ op: 'decode', hex: '   ' }), C.ERRORS.empty);
assert.equal(failure({ op: 'decode', hex: 'zz' }), '"zz" is not a hex byte.');
assert.equal(failure({ op: 'decode', hex: '71 6F 9' }), '"9" has an odd number of hex digits.');
assert.equal(failure({ op: 'decode', hex: 'xyz: 71' }), 'The offset label "xyz:" is not hex.');
assert.equal(failure({ op: 'decode', hex: '00 '.repeat(65537) }), C.ERRORS.tooBig);

// ---------- Files written by the reference implementation (qoi.h), as hex.
const VECTORS = [
  { name: '1x1 black', width: 1, height: 1, channels: '4', colorspace: '0', pixels: [0, 0, 0, 255],
    hex: '71 6F 69 66 00 00 00 01 00 00 00 01 04 00 C0 ' + MARKER },
  { name: '1x1 red', width: 1, height: 1, channels: '4', colorspace: '0', pixels: [255, 0, 0, 255],
    hex: '71 6F 69 66 00 00 00 01 00 00 00 01 04 00 5A ' + MARKER },
  { name: '2x1 diff', width: 2, height: 1, channels: '4', colorspace: '0', pixels: [10, 20, 30, 255, 11, 21, 31, 255],
    hex: '71 6F 69 66 00 00 00 02 00 00 00 01 04 00 FE 0A 14 1E 7F ' + MARKER },
  { name: '2x2 alpha', width: 2, height: 2, channels: '4', colorspace: '0', pixels: [10, 20, 30, 255, 10, 20, 30, 128, 0, 0, 0, 0, 255, 255, 255, 255],
    hex: '71 6F 69 66 00 00 00 02 00 00 00 02 04 00 FE 0A 14 1E FF 0A 14 1E 80 00 FF FF FF FF FF ' + MARKER },
  { name: '4x1 run', width: 4, height: 1, channels: '4', colorspace: '0', pixels: [7, 8, 9, 255, 7, 8, 9, 255, 7, 8, 9, 255, 7, 8, 9, 255],
    hex: '71 6F 69 66 00 00 00 04 00 00 00 01 04 00 A8 79 C2 ' + MARKER },
  { name: '3x1 rgb', width: 3, height: 1, channels: '3', colorspace: '0', pixels: [1, 2, 3, 0, 4, 5, 6, 77, 7, 8, 9, 255],
    hex: '71 6F 69 66 00 00 00 03 00 00 00 01 03 00 A2 79 A3 88 A3 88 ' + MARKER },
  { name: '2x1 luma edge', width: 2, height: 1, channels: '4', colorspace: '0', pixels: [100, 100, 100, 255, 123, 131, 138, 255],
    hex: '71 6F 69 66 00 00 00 02 00 00 00 01 04 00 FE 64 64 64 BF 0F ' + MARKER }
];
for (const vector of VECTORS){
  const built = C.encode({ width: vector.width, height: vector.height, channels: vector.channels, colorspace: vector.colorspace, pixels: vector.pixels });
  assert.equal(hexOf(built.bytes), vector.hex, 'encode matches qoi.h: ' + vector.name);
  const decoded = C.decode({ hex: vector.hex });
  assert.equal(decoded.width, vector.width, 'width ' + vector.name);
  assert.equal(decoded.height, vector.height, 'height ' + vector.name);
  assert.equal(decoded.channels, Number(vector.channels), 'channels ' + vector.name);
  const expect = [];
  for (let i = 0; i < vector.pixels.length; i += 4){
    expect.push(vector.pixels[i], vector.pixels[i + 1], vector.pixels[i + 2], vector.channels === '3' ? 255 : vector.pixels[i + 3]);
  }
  assert.deepEqual(Array.from(decoded.pixels), expect, 'decode matches qoi.h pixels: ' + vector.name);
  assert.equal(hexOf(decoded.pixels), hexOf(expect));
  assert.equal(decoded.trailingBytes, 0, 'no unused bytes ' + vector.name);
}

// A file Pillow wrote (colorspace 1, RGBA chunks) decodes with its own pixels.
const PILLOW = '71 6F 69 66 00 00 00 06 00 00 00 03 04 01 FF 00 00 00 5A FF 28 00 00 FF FF 50 00 00 5A FF 78 00 00 FF FF A0 00 00 5A FF C8 00 00 FF FE 00 46 00 FF 28 46 14 5A FF 50 46 28 FF FF 78 46 3C 5A FF A0 46 50 FF FF C8 46 64 5A FE 00 8C 00 FF 28 8C 28 FF FF 50 8C 50 5A FF 78 8C 78 FF FF A0 8C A0 5A FF C8 8C C8 FF 00 00 00 00 00 00 00 01';
const pillow = C.decode({ hex: PILLOW });
assert.equal(pillow.width, 6);
assert.equal(pillow.height, 3);
assert.equal(pillow.channels, 4);
assert.equal(pillow.colorspace, 1);
assert.equal(pillow.byteLength, 110);
assert.equal(pillow.chunks, 18);
assert.equal(pillow.chunkCounts.rgb, 2);
assert.equal(pillow.chunkCounts.rgba, 16);
assert.equal(pillow.checksum, 'aec9a50a');
for (let y = 0; y < 3; y += 1){
  for (let x = 0; x < 6; x += 1){
    const at = (y * 6 + x) * 4;
    assert.deepEqual(Array.from(pillow.pixels.slice(at, at + 4)),
      [x * 40, y * 70, (x * y * 20) % 256, (x + y) % 2 ? 255 : 90], `pillow pixel ${x},${y}`);
  }
}

// ---------- A second decoder, written from the specification.
function modelDecode(bytes){
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(4, false);
  const height = view.getUint32(8, false);
  const channels = bytes[12];
  const colorspace = bytes[13];
  const total = width * height;
  const out = new Uint8Array(total * 4);
  const table = new Array(64).fill(0);
  const counts = { index: 0, diff: 0, luma: 0, run: 0, rgb: 0, rgba: 0 };
  const sizes = { index: 0, diff: 0, luma: 0, run: 0, rgb: 0, rgba: 0 };
  let r = 0, g = 0, b = 0, a = 255;
  let run = 0;
  let p = 14;
  const limit = bytes.length - 8;
  for (let i = 0; i < total; i += 1){
    if (run > 0){
      run -= 1;
    } else {
      const tag = bytes[p];
      if (tag === 0xFE){
        r = bytes[p + 1]; g = bytes[p + 2]; b = bytes[p + 3]; p += 4; counts.rgb += 1; sizes.rgb += 4;
      } else if (tag === 0xFF){
        r = bytes[p + 1]; g = bytes[p + 2]; b = bytes[p + 3]; a = bytes[p + 4]; p += 5; counts.rgba += 1; sizes.rgba += 5;
      } else if ((tag >> 6) === 0){
        const packed = table[tag & 63];
        r = (packed >>> 24) & 255; g = (packed >>> 16) & 255; b = (packed >>> 8) & 255; a = packed & 255;
        p += 1; counts.index += 1; sizes.index += 1;
      } else if ((tag >> 6) === 1){
        r = (r + ((tag >> 4) & 3) - 2 + 256) & 255;
        g = (g + ((tag >> 2) & 3) - 2 + 256) & 255;
        b = (b + (tag & 3) - 2 + 256) & 255;
        p += 1; counts.diff += 1; sizes.diff += 1;
      } else if ((tag >> 6) === 2){
        const dg = (tag & 63) - 32;
        const second = bytes[p + 1];
        g = (g + dg + 256) & 255;
        r = (r + dg - 8 + (second >> 4) + 256) & 255;
        b = (b + dg - 8 + (second & 15) + 256) & 255;
        p += 2; counts.luma += 1; sizes.luma += 2;
      } else {
        run = tag & 63; p += 1; counts.run += 1; sizes.run += 1;
      }
      table[(r * 3 + g * 5 + b * 7 + a * 11) & 63] = ((r << 24) | (g << 16) | (b << 8) | a) >>> 0;
    }
    out[i * 4] = r; out[i * 4 + 1] = g; out[i * 4 + 2] = b; out[i * 4 + 3] = a;
  }
  return { width, height, channels, colorspace, pixels: out, counts, sizes, end: p, limit };
}

// Walk an encoded stream and report its chunk types and sizes, independently.
function walkChunks(bytes){
  const types = [];
  const sizes = [];
  let p = 14;
  const limit = bytes.length - 8;
  while (p < limit){
    const tag = bytes[p];
    let type;
    let size;
    if (tag === 0xFE){ type = 'rgb'; size = 4; }
    else if (tag === 0xFF){ type = 'rgba'; size = 5; }
    else if ((tag >> 6) === 0){ type = 'index'; size = 1; }
    else if ((tag >> 6) === 1){ type = 'diff'; size = 1; }
    else if ((tag >> 6) === 2){ type = 'luma'; size = 2; }
    else { type = 'run'; size = 1; }
    types.push(type);
    sizes.push(size);
    p += size;
  }
  assert.equal(p, limit, 'the last chunk ends exactly at the marker');
  return { types, sizes };
}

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
  const palette = [[0, 0, 0, 255], [255, 255, 255, 255], [255, 0, 0, 255], [0, 255, 0, 128], [17, 34, 51, 255], [90, 30, 200, 0]];
  for (let i = 0; i < width * height; i += 1){
    const at = i * 4;
    if (kind === 'random'){
      pixels[at] = Math.floor(random() * 256); pixels[at + 1] = Math.floor(random() * 256);
      pixels[at + 2] = Math.floor(random() * 256); pixels[at + 3] = Math.floor(random() * 256);
    } else if (kind === 'runs'){
      const tone = Math.floor(i / 5) % 3;
      pixels[at] = [8, 200, 40][tone]; pixels[at + 1] = [9, 100, 40][tone]; pixels[at + 2] = [10, 50, 40][tone];
      pixels[at + 3] = [255, 255, 0][tone];
    } else {
      const colour = palette[Math.floor(random() * palette.length)];
      pixels[at] = colour[0]; pixels[at + 1] = colour[1]; pixels[at + 2] = colour[2]; pixels[at + 3] = colour[3];
    }
  }
  return pixels;
}

const SIZES = [[1, 1], [2, 2], [3, 2], [5, 3], [7, 5], [13, 4], [16, 16], [31, 17]];
const KINDS = ['random', 'runs', 'palette'];
let roundTrips = 0;
let seed = 100;
for (const [width, height] of SIZES){
  for (const kind of KINDS){
    for (const channels of ['3', '4']){
      for (const colorspace of ['0', '1']){
        seed += 7;
        const pixels = pixelsFor(kind, width, height, seed);
        const where = `${width}x${height} ${kind} ch${channels} cs${colorspace}`;
        const built = C.encode({ width, height, channels, colorspace, pixels });
        const bytes = built.bytes;
        assert.equal(bytes[0], 0x71, 'magic q ' + where);
        assert.equal(bytes[1], 0x6F, 'magic o ' + where);
        assert.equal(bytes[2], 0x69, 'magic i ' + where);
        assert.equal(bytes[3], 0x66, 'magic f ' + where);
        assert.equal(hexOf(bytes.slice(-8)), MARKER, 'end marker ' + where);
        assert.equal(built.byteLength, bytes.length, 'length ' + where);
        assert.ok(built.byteLength <= 22 + width * height * 5, 'the worst case fits ' + where);
        const walked = walkChunks(bytes);
        assert.equal(walked.types.length, built.chunks, 'chunk count ' + where);
        let sumBytes = 0;
        const counted = { index: 0, diff: 0, luma: 0, run: 0, rgb: 0, rgba: 0 };
        const sized = { index: 0, diff: 0, luma: 0, run: 0, rgb: 0, rgba: 0 };
        for (let i = 0; i < walked.types.length; i += 1){
          counted[walked.types[i]] += 1;
          sized[walked.types[i]] += walked.sizes[i];
          sumBytes += walked.sizes[i];
        }
        assert.equal(sumBytes, built.byteLength - 22, 'chunk bytes cover the gap ' + where);
        assert.deepEqual(plain(built.chunkCounts), counted, 'counts ' + where);
        assert.deepEqual(plain(built.chunkBytes), sized, 'sizes ' + where);
        // No two consecutive INDEX chunks may name the same slot.
        let p = 14;
        let previousIndex = -1;
        for (let i = 0; i < walked.types.length; i += 1){
          if (walked.types[i] === 'index'){
            const slot = bytes[p] & 63;
            assert.notEqual(slot, previousIndex, 'no repeated index chunk ' + where);
            previousIndex = slot;
          } else {
            previousIndex = -1;
          }
          if (walked.types[i] === 'run'){
            const length = (bytes[p] & 63) + 1;
            assert.ok(length >= 1 && length <= 62, 'run length in range ' + where);
          }
          p += walked.sizes[i];
        }
        const model = modelDecode(bytes);
        assert.equal(model.width, width, 'model width ' + where);
        assert.equal(model.height, height, 'model height ' + where);
        assert.equal(model.channels, Number(channels), 'model channels ' + where);
        assert.equal(model.colorspace, Number(colorspace), 'model colorspace ' + where);
        assert.equal(model.end, model.limit, 'model ends at the marker ' + where);
        assert.deepEqual(model.counts, plain(built.chunkCounts), 'model counts ' + where);
        assert.deepEqual(model.sizes, plain(built.chunkBytes), 'model sizes ' + where);
        const decoded = C.decode({ bytes });
        assert.deepEqual(Array.from(decoded.pixels), Array.from(model.pixels), 'core and model pixels agree ' + where);
        assert.deepEqual(plain(decoded.chunkCounts), counted, 'decoded counts ' + where);
        assert.deepEqual(plain(decoded.chunkBytes), sized, 'decoded sizes ' + where);
        assert.equal(decoded.trailingBytes, 0, 'no trailing bytes ' + where);
        assert.equal(decoded.chunks, built.chunks, 'decoded chunk count ' + where);
        for (let i = 0; i < width * height; i += 1){
          for (let c = 0; c < 3; c += 1){
            assert.equal(decoded.pixels[i * 4 + c], pixels[i * 4 + c], `pixel ${i} channel ${c} ${where}`);
          }
          assert.equal(decoded.pixels[i * 4 + 3], channels === '3' ? 255 : pixels[i * 4 + 3], `pixel ${i} alpha ${where}`);
        }
        // The decode of a re-encoded file is stable.
        const again = C.encode({ width, height, channels, colorspace, pixels: decoded.pixels });
        const twice = C.decode({ bytes: again.bytes });
        assert.equal(twice.checksum, decoded.checksum, 'second decode keeps the pixels ' + where);
        roundTrips += 1;
      }
    }
  }
}
assert.equal(roundTrips, SIZES.length * KINDS.length * 4, 'the round-trip sweep ran');

// ---------- Run boundaries and channel handling, pinned by hand.
const flat = (count, rgba) => {
  const out = [];
  for (let i = 0; i < count; i += 1) out.push.apply(out, rgba);
  return out;
};
const longRun = C.encode({ width: 63, height: 1, pixels: flat(63, [1, 2, 3, 255]) });
assert.equal(longRun.chunks, 2, '63 identical pixels are a leading pixel plus one 62-run');
assert.equal(longRun.chunkCounts.run, 1);
assert.equal(longRun.chunkCounts.luma + longRun.chunkCounts.diff + longRun.chunkCounts.rgb + longRun.chunkCounts.rgba, 1);
const splitRun = C.encode({ width: 64, height: 1, pixels: flat(64, [1, 2, 3, 255]) });
assert.equal(splitRun.chunkCounts.run, 2, '64 identical pixels split into 62 and 1');
assert.equal(splitRun.chunks, 3);
const rgbDrop = C.encode({ width: 1, height: 1, channels: '3', pixels: [1, 2, 3, 0] });
assert.equal(rgbDrop.channels, 3);
assert.equal(rgbDrop.chunkCounts.rgba, 0, 'a 3-channel file never emits an RGBA chunk');
const rgbBack = C.decode({ bytes: rgbDrop.bytes });
assert.deepEqual(Array.from(rgbBack.pixels), [1, 2, 3, 255], 'a 3-channel decode is opaque');
const rgbaKeep = C.encode({ width: 1, height: 1, channels: '4', pixels: [1, 2, 3, 0] });
assert.equal(rgbaKeep.chunkCounts.rgba, 1, 'a 4-channel file codes the alpha change');
assert.deepEqual(Array.from(C.decode({ bytes: rgbaKeep.bytes }).pixels), [1, 2, 3, 0]);
// A run that repeats past the last pixel stops at the pixel count, as the reference does.
const longRunDecode = C.decode({ hex: '71 6F 69 66 00 00 00 02 00 00 00 02 04 00 FC ' + MARKER });
assert.equal(longRunDecode.chunks, 1);
assert.deepEqual(Array.from(longRunDecode.pixels), [0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255]);
// An index chunk before any write reads the zero-initialised slot.
const untouched = C.decode({ hex: '71 6F 69 66 00 00 00 01 00 00 00 01 04 00 05 ' + MARKER });
assert.deepEqual(Array.from(untouched.pixels), [0, 0, 0, 0]);
// Bytes between the last chunk and the marker are reported, not dropped.
const trailing = C.decode({ hex: '71 6F 69 66 00 00 00 01 00 00 00 01 04 00 C0 AA BB ' + MARKER });
assert.equal(trailing.trailingBytes, 2);
assert.equal(trailing.notes.length, 1);
assert.ok(trailing.notes[0].indexOf('2 bytes') === 0);
assert.deepEqual(Array.from(trailing.pixels), [0, 0, 0, 255]);

// ---------- Dimension refusals.
assert.doesNotThrow(() => C.checkDims(16384, 1));
assert.doesNotThrow(() => C.checkDims(4000, 4000));
assert.doesNotThrow(() => C.checkDims(16384, 976));
assert.throws(() => C.checkDims(16384, 977), new RegExp(C.ERRORS.pixels));
assert.throws(() => C.checkDims(4001, 4000), new RegExp(C.ERRORS.pixels));
assert.throws(() => C.checkDims(16385, 1), new RegExp(C.ERRORS.side));
assert.throws(() => C.checkDims(0, 1), new RegExp(C.ERRORS.size));
// A header over the pixel cap is refused before any memory is claimed.
const huge = '71 6F 69 66 00 00 0F A1 00 00 0F A0 04 00 ' + MARKER;
assert.equal(failure({ op: 'decode', hex: huge }), C.ERRORS.pixels);

// ---------- Catalog cases.
assert.equal(record.testCases.length, 44, 'the record ships forty-four cases');
const kinds = { golden: 0, boundary: 0, validation: 0 };
let checked = 0;
function summaryEncode(result){
  return {
    width: result.width, height: result.height, channels: result.channels, colorspace: result.colorspace,
    pixelCount: result.pixelCount, byteLength: result.byteLength, chunks: result.chunks,
    rawBytes: result.rawBytes, checksum: result.checksum,
    chunkCounts: plain(result.chunkCounts), chunkBytes: plain(result.chunkBytes),
    hex: C.bytesToHex(result.bytes)
  };
}
function summaryDecode(result){
  const out = {
    width: result.width, height: result.height, channels: result.channels, colorspace: result.colorspace,
    pixelCount: result.pixelCount, byteLength: result.byteLength, chunks: result.chunks,
    trailingBytes: result.trailingBytes, rawBytes: result.rawBytes, checksum: result.checksum,
    chunkCounts: plain(result.chunkCounts), chunkBytes: plain(result.chunkBytes),
    noteCount: result.notes.length
  };
  if (result.pixelCount <= 12) out.pixelsHex = C.bytesToHex(result.pixels);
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
    ? summaryDecode(C.decode({ hex: testCase.input.hex }))
    : summaryEncode(C.encode(testCase.input));
  for (const [target, expected] of Object.entries(testCase.expected)){
    const actual = pick(result, target);
    if (typeof expected === 'number' && typeof actual === 'number'){
      assert.equal(actual, expected, `${testCase.name}: ${target}`);
    } else if (expected && typeof expected === 'object'){
      assert.deepEqual(plain(actual), plain(expected), `${testCase.name}: ${target}`);
      checked += Object.keys(expected).length;
    } else {
      assert.equal(actual, expected, `${testCase.name}: ${target}`);
      checked += 1;
    }
  }
}
assert.deepEqual(kinds, { golden: 15, boundary: 9, validation: 20 }, 'case mix');
assert.ok(checked >= 250, 'the cases replay many fields: ' + checked);

// ---------- Counts the release ships.
assert.equal(catalog.tools.length, 3129, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2867, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Image').length, 83, 'Image count');

// ---------- Uniqueness.
const others = catalog.tools.filter((tool) => tool.slug !== slug);
assert.ok(!others.some((tool) => tool.name.toLowerCase() === record.name.toLowerCase()), 'the name is new');
const aliases = new Set(others.flatMap((tool) => (tool.aliases || []).map((alias) => alias.toLowerCase())));
for (const alias of record.aliases) assert.ok(!aliases.has(alias.toLowerCase()), 'alias reused: ' + alias);
const tagSets = new Set(others.map((tool) => (tool.tags || []).slice().sort().join('|')));
assert.ok(!tagSets.has(record.tags.slice().sort().join('|')), 'the tag set is reused');
for (const tool of others){
  const blob = (tool.slug + ' ' + tool.name + ' ' + (tool.aliases || []).join(' ')).toLowerCase();
  assert.ok(!/(?<![a-z])qoi(?![a-z])/.test(blob), 'a qoi concept already exists: ' + tool.slug);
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
assert.ok(record.method.length > 1200, 'the method is documented');
for (const term of ['qoif', '14-byte header', 'QOI_OP_INDEX', 'QOI_OP_DIFF', 'QOI_OP_LUMA', 'QOI_OP_RUN', 'QOI_OP_RGB', 'QOI_OP_RGBA', 'end marker', '62', 'hash']) {
  assert.ok(record.method.indexOf(term) > -1, 'the method names ' + term);
}
assert.ok(record.description.length > 140 && record.description.length < 400, 'the description is a summary');
assert.ok(record.sources.length >= 2, 'at least two sources');
for (const source of record.sources){
  assert.ok(/^https:\/\//.test(source.url), 'absolute https source: ' + source.url);
  assert.ok(source.title.length > 20, 'the source has a specific title');
}
assert.ok(record.sources.some((source) => source.url.indexOf('qoi-specification.pdf') > -1), 'the specification is cited');
assert.ok(record.sources.some((source) => source.url.indexOf('qoi.h') > -1), 'the reference implementation is cited');
assert.ok(!('testCaseCount' in record), 'testCaseCount belongs to tool-meta');

// ---------- Page contract.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\(['"]([^'"]+)['"]\)|\$\("([^"]+)"\)/g)].map((match) => match[1] || match[2]);
assert.ok(requestedIds.length >= 20, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
for (const field of ['qoi-mode', 'in-channels', 'in-colorspace', 'qoi-hex']){
  assert.ok(new RegExp(`<label[^>]*for="${field}"`).test(html), 'labelled control: ' + field);
  assert.ok(new RegExp(`id="${field}"`).test(html), 'present control: ' + field);
}
for (const field of ['in-file', 'qoi-file']){
  assert.ok(new RegExp(`<label[^>]*for="${field}"`).test(html), 'labelled picker: ' + field);
  assert.ok(new RegExp(`type="file" id="${field}"`).test(html), 'present picker: ' + field);
}
assert.ok(/type="file" id="in-file" accept="image\/\*"/.test(html), 'one image input');
assert.ok(/type="file" id="qoi-file" accept="\.qoi/.test(html), 'one .qoi input');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main\b/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/overflow-wrap:anywhere/.test(html), 'long values wrap instead of clipping');
assert.ok(/max-width:none/.test(html), 'the shared 720 px input cap is lifted');
assert.ok(/\[hidden\]\{display:none!important\}/.test(html), 'hidden panels stay hidden');
assert.ok(!/class="back"/.test(html), 'the shell injects the breadcrumb');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs on the page');
assert.ok(!/<img\b[^>]*src="https?:/.test(html), 'no remote image');
assert.ok(/<img id="preview" alt="/.test(html), 'the preview image has alt text');
assert.ok(/<canvas id="qoi-canvas"[^>]*role="img"/.test(html), 'the decoded canvas is labelled');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(/type="submit"/.test(html) && /type="button"/.test(html), 'buttons declare their type');
assert.ok(/Blob\(\[built\.bytes\], \{ type: "image\/qoi" \}\)/.test(html), 'the download is a QOI blob');
assert.ok(/download\.href = state\.blobUrl/.test(html), 'the download link points at the file');
assert.ok(/core\.encode\(/.test(html) || /C\.encode\(/.test(html), 'the page hands the pixels to the core');
assert.ok(/C\.decode\(\{ bytes: state\.decodeBytes \}\)/.test(html), 'the page decodes file bytes with the core');
assert.ok(/canvas\.toBlob\(/.test(html), 'the decoded picture becomes a PNG');

console.log('qoi image converter: ' + record.testCases.length + ' catalog cases (' + checked + ' fields), '
  + VECTORS.length + ' qoi.h vectors, ' + roundTrips + ' round trips, '
  + catalog.tools.length + ' records');
