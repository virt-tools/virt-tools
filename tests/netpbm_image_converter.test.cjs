/* Netpbm image converter: the writer and reader against an independent model
   written from the Netpbm format specifications, files Pillow 13 wrote byte
   for byte, random sweeps over every format, the refusals, the catalog cases
   and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'netpbm-image-converter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const startMarker = '/* pnmcodec-core:start */';
const endMarker = '/* pnmcodec-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { Math, Number, String, Object, JSON, Uint8Array, Array, Error, isFinite, parseInt, module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = PnmCore;', sandbox);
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
const textBytes = (text) => Uint8Array.from(Array.from(text, (ch) => ch.charCodeAt(0) & 255));

// ---------- Exported contract.
assert.deepEqual(plain(Object.keys(C).sort()),
  ['DEFAULTS', 'ERRORS', 'FORMATS', 'LIMITS', 'WRITABLE', 'bytesToHex', 'checkDims', 'decode', 'encode', 'fingerprint', 'flatten', 'luma', 'parseHex', 'plan', 'scaleSample']);
assert.deepEqual(plain(C.DEFAULTS), { format: 'p6' });
assert.deepEqual(plain(C.LIMITS),
  { maxSide: 16384, maxPixels: 25000000, maxvalMax: 65535, plainSamples: 3000000, lineMax: 70, hexMaxBytes: 262144, previewBytes: 256, previewChars: 1024 });
assert.deepEqual(plain(C.WRITABLE), ['p2', 'p3', 'p5', 'p6']);
assert.deepEqual(Object.keys(C.FORMATS).sort(), ['p1', 'p2', 'p3', 'p4', 'p5', 'p6']);
assert.deepEqual(plain(C.FORMATS.p6), { magic: 'P6', kind: 'ppm', label: 'PPM', plain: false, components: 3, suffix: 'ppm' });
assert.deepEqual(plain(C.FORMATS.p2), { magic: 'P2', kind: 'pgm', label: 'PGM', plain: true, components: 1, suffix: 'pgm' });
assert.ok(C.ERRORS.side.indexOf('16,384') > -1, 'the side refusal names the limit');
assert.ok(C.ERRORS.maxval.indexOf('65,535') > -1, 'the maximum value refusal names the limit');
assert.ok(C.ERRORS.plainSize.indexOf('3,000,000') > -1, 'the plain refusal names the limit');
assert.ok(C.ERRORS.hexSize.indexOf('262,144') > -1, 'the hex refusal names the limit');
assert.equal(C.fingerprint(Uint8Array.from([97, 98, 99])), '1a47e90b', 'FNV-1a of abc');
assert.equal(C.bytesToHex(Uint8Array.from([0, 10, 255])), '00 0A FF');
assert.deepEqual(plain(C.flatten(200, 100, 50, 255)), [200, 100, 50]);
assert.deepEqual(plain(C.flatten(10, 20, 30, 0)), [255, 255, 255]);
assert.deepEqual(plain(C.flatten(10, 20, 30, 128)), [132, 137, 142]);
assert.equal(C.luma(118, 148, 3), 123, 'fixed point luma matches the 16-bit 601 form');
assert.equal(C.luma(255, 0, 0), 76);
assert.equal(C.luma(0, 255, 0), 150);
assert.equal(C.luma(0, 0, 255), 29);
assert.equal(C.scaleSample(255, 255), 255);
assert.equal(C.scaleSample(7, 15), 119);
assert.equal(C.scaleSample(4, 15), 68);
assert.equal(C.scaleSample(512, 1023), 128);
assert.equal(C.scaleSample(32768, 65535), 128);
assert.deepEqual(Array.from(C.parseHex('50 0a, 0xFF:36')), [0x50, 0x0a, 0xff, 0x36]);
assert.throws(() => C.parseHex('50 3'), new RegExp(C.ERRORS.hex));
assert.throws(() => C.parseHex('zz'), new RegExp(C.ERRORS.hex));

// ---------- An independent decoder, written from the Netpbm specifications.
function modelDecode(bytes){
  const text = Buffer.from(bytes).toString('latin1');
  const magicMatch = /^P([1-6])/.exec(text);
  assert.ok(magicMatch, 'magic number');
  const fmt = 'p' + magicMatch[1];
  const kind = fmt === 'p1' || fmt === 'p4' ? 'pbm' : (fmt === 'p2' || fmt === 'p5' ? 'pgm' : 'ppm');
  const comps = kind === 'ppm' ? 3 : 1;
  const plain = fmt === 'p1' || fmt === 'p2' || fmt === 'p3';
  assert.ok(text.length > 2 && /[\s#]/.test(text[2]), 'magic is followed by white space');
  let pos = 2;
  let comments = 0;
  function skip(){
    let saw = false;
    for (;;){
      const ws = /^[ \t\n\v\f\r]+/.exec(text.slice(pos));
      if (ws){ pos += ws[0].length; saw = true; continue; }
      const comment = /^#[^\r\n]*(?:\r\n|\r|\n)?/.exec(text.slice(pos));
      if (comment){ pos += comment[0].length; comments += 1; saw = true; continue; }
      break;
    }
    return saw;
  }
  function token(){
    skip();
    assert.ok(pos < text.length, 'header token present');
    const m = /^[0-9]+/.exec(text.slice(pos));
    assert.ok(m, 'header token numeric');
    pos += m[0].length;
    assert.ok(pos === text.length || /[\s#]/.test(text[pos]), 'token delimiter');
    return m[0].length > 5 ? 100000 : Number(m[0]);
  }
  const width = token();
  const height = token();
  const maxval = kind === 'pbm' ? 1 : token();
  assert.ok(width >= 1 && height >= 1 && maxval >= 1 && maxval <= 65535, 'header ranges');
  assert.ok(/[ \t\n\v\f\r]/.test(text[pos]), 'raster delimiter');
  pos += (text[pos] === '\r' && text[pos + 1] === '\n') ? 2 : 1;
  const rasterOffset = pos;
  const pixels = width * height;
  const samples = pixels * comps;
  const headerText = fmt.toUpperCase() + '\n' + width + ' ' + height + (kind === 'pbm' ? '' : '\n' + maxval);
  const rgba = new Array(pixels * 4).fill(0);
  const scale = (value) => maxval === 255 ? value : Math.round(value * 255 / maxval);
  let need = 0;
  let trailing = 0;
  let fillRows = 0;
  const notes = [];
  if (plain){
    let scan = pos;
    const vals = [];
    for (let p = 0; p < samples; p += 1){
      for (;;){
        const ws = /^[ \t\n\v\f\r]+/.exec(text.slice(scan));
        if (ws){ scan += ws[0].length; continue; }
        const cm = /^#[^\r\n]*(?:\r\n|\r|\n)?/.exec(text.slice(scan));
        if (cm){ scan += cm[0].length; continue; }
        break;
      }
      if (fmt === 'p1'){
        assert.ok(/^[01]/.test(text.slice(scan)), 'P1 digit at sample ' + p);
        vals.push(Number(text[scan]));
        scan += 1;
        continue;
      }
      const m = /^[0-9]+/.exec(text.slice(scan));
      assert.ok(m, 'plain token at sample ' + p);
      vals.push(m[0].length > 5 ? 100000 : Number(m[0]));
      scan += m[0].length;
      assert.ok(scan === text.length || /[ \t\n\v\f\r#]/.test(text[scan]), 'plain token delimiter');
    }
    for (let z = scan; z < text.length; z += 1){
      if (!/[ \t\n\v\f\r]/.test(text[z])){ trailing = text.length - z; break; }
    }
    need = scan - pos;
    for (let p = 0; p < samples; p += 1){
      const value = vals[p];
      if (fmt === 'p1'){
        assert.ok(value === 0 || value === 1, 'P1 digit');
        const tone = value === 1 ? 0 : 255;
        rgba[p * 4] = tone; rgba[p * 4 + 1] = tone; rgba[p * 4 + 2] = tone; rgba[p * 4 + 3] = 255;
      } else {
        assert.ok(value <= maxval, 'plain sample range');
        if (comps === 3){
          const pix = Math.floor(p / 3);
          rgba[pix * 4 + (p % 3)] = scale(value);
          if (p % 3 === 2) rgba[pix * 4 + 3] = 255;
        } else {
          const g = scale(value);
          rgba[p * 4] = g; rgba[p * 4 + 1] = g; rgba[p * 4 + 2] = g; rgba[p * 4 + 3] = 255;
        }
      }
    }
  } else if (fmt === 'p4'){
    const rowBytes = Math.ceil(width / 8);
    need = rowBytes * height;
    assert.ok(bytes.length - rasterOffset >= need, 'P4 raster complete');
    trailing = bytes.length - rasterOffset - need;
    const pad = rowBytes * 8 - width;
    for (let row = 0; row < height; row += 1){
      const at = rasterOffset + row * rowBytes;
      if (pad > 0 && (bytes[at + rowBytes - 1] & ((1 << pad) - 1)) !== 0) fillRows += 1;
      for (let x = 0; x < width; x += 1){
        const bit = (bytes[at + (x >> 3)] >> (7 - (x & 7))) & 1;
        const g = bit ? 0 : 255;
        const idx = (row * width + x) * 4;
        rgba[idx] = g; rgba[idx + 1] = g; rgba[idx + 2] = g; rgba[idx + 3] = 255;
      }
    }
  } else {
    const bps = maxval < 256 ? 1 : 2;
    need = samples * bps;
    assert.ok(bytes.length - rasterOffset >= need, 'raw raster complete');
    trailing = bytes.length - rasterOffset - need;
    let at = rasterOffset;
    for (let p = 0; p < pixels; p += 1){
      if (comps === 3){
        for (let ch = 0; ch < 3; ch += 1){
          const value = bps === 2 ? (bytes[at] << 8) | bytes[at + 1] : bytes[at];
          at += bps;
          assert.ok(value <= maxval, 'raw sample range');
          rgba[p * 4 + ch] = scale(value);
        }
        rgba[p * 4 + 3] = 255;
      } else {
        const value = bps === 2 ? (bytes[at] << 8) | bytes[at + 1] : bytes[at];
        at += bps;
        assert.ok(value <= maxval, 'raw sample range');
        const g = scale(value);
        rgba[p * 4] = g; rgba[p * 4 + 1] = g; rgba[p * 4 + 2] = g; rgba[p * 4 + 3] = 255;
      }
    }
  }
  if (comments > 0) notes.push(comments + (comments === 1 ? ' comment line' : ' comment lines') + ' in the header were ignored.');
  if (fmt === 'p4' && fillRows > 0) notes.push(fillRows + (fillRows === 1 ? ' row carries' : ' rows carry') + ' non-zero fill bits in the last byte; the format leaves those bits unused.');
  if (kind !== 'pbm' && maxval !== 255) notes.push('Samples run from 0 to ' + maxval + ' and are scaled to 0 to 255 for the preview.');
  if (trailing > 0) notes.push(trailing + (trailing === 1 ? ' byte follows' : ' bytes follow') + ' the raster and were ignored; a Netpbm file may hold more than one image.');
  return {
    format: fmt, label: fmt.toUpperCase(), kind, plain, width, height, maxval, components: comps,
    sampleBits: kind === 'pbm' ? 1 : (maxval < 256 ? 8 : 16),
    headerText, rasterOffset, rasterBytes: need, bytes: bytes.length, trailingBytes: trailing,
    samples, comments, fillRows, pixelBytes: pixels * 4,
    fileChecksum: C.fingerprint(bytes), notes,
    pixels: rgba
  };
}

// ---------- An independent encoder, written from the specifications.
function modelEncode(fmt, width, height, rgba){
  const colour = fmt === 'p3' || fmt === 'p6';
  const plainFmt = fmt === 'p2' || fmt === 'p3';
  assert.ok(rgba.length === width * height * 4, 'pixel count');
  const magic = fmt.toUpperCase();
  const header = Buffer.from(magic + '\n' + width + ' ' + height + '\n255\n', 'latin1');
  const values = [];
  for (let i = 0; i < width * height; i += 1){
    const r = rgba[i * 4], g = rgba[i * 4 + 1], b = rgba[i * 4 + 2], a = rgba[i * 4 + 3];
    const fr = a === 255 ? r : Math.floor((r * a + 255 * (255 - a) + 127) / 255);
    const fg = a === 255 ? g : Math.floor((g * a + 255 * (255 - a) + 127) / 255);
    const fb = a === 255 ? b : Math.floor((b * a + 255 * (255 - a) + 127) / 255);
    if (colour) values.push(fr, fg, fb);
    else values.push(((fr * 19595 + fg * 38470 + fb * 7471 + 32768) >> 16));
  }
  let raster;
  let lines = 0;
  if (plainFmt){
    const rows = [];
    let line = '';
    for (const value of values){
      const tok = String(value);
      if (line === '') line = tok;
      else if (line.length + 1 + tok.length <= 70) line += ' ' + tok;
      else { rows.push(line); line = tok; }
    }
    rows.push(line);
    lines = rows.length;
    raster = Buffer.from(rows.join('\n') + '\n', 'latin1');
  } else {
    raster = Buffer.from(Uint8Array.from(values));
  }
  return { bytes: Buffer.concat([header, raster]), headerText: magic + '\n' + width + ' ' + height + '\n255', lines, headerBytes: header.length };
}

// ---------- Files Pillow 13 wrote, byte for byte.
const PILLOW_P6 = '50 36 0A 33 20 32 0A 32 35 35 0A 0A 14 1E 28 32 3C 46 50 5A 64 6E 78 82 8C 96 C8 D2 DC';
const PILLOW_P5 = '50 35 0A 33 20 32 0A 32 35 35 0A 12 30 4E 6C 8A D0';
const PILLOW_P4 = '50 34 0A 31 30 20 33 0A 57 00 CD 40 00 00';
const opaquePixels = [10, 20, 30, 255, 40, 50, 60, 255, 70, 80, 90, 255, 100, 110, 120, 255, 130, 140, 150, 255, 200, 210, 220, 255];
const opaqueAlpha = [10, 20, 30, 255, 40, 50, 60, 255, 70, 80, 90, 255, 100, 110, 120, 255, 130, 140, 150, 255, 200, 210, 220, 255];
assert.equal(hexOf(C.encode({ format: 'p6', width: 3, height: 2 }, Uint8Array.from(opaquePixels)).bytes), PILLOW_P6, 'P6 matches Pillow byte for byte');
assert.equal(hexOf(C.encode({ format: 'p5', width: 3, height: 2 }, Uint8Array.from(opaqueAlpha)).bytes), PILLOW_P5, 'P5 matches Pillow byte for byte');
const pillowDecoded = C.decode({ hex: PILLOW_P6 });
assert.deepEqual(Array.from(pillowDecoded.pixels), opaquePixels);
assert.equal(pillowDecoded.maxval, 255);
assert.equal(pillowDecoded.rasterOffset, 11);
const pillowGrey = C.decode({ hex: PILLOW_P5 });
assert.deepEqual(Array.from(pillowGrey.pixels), [18, 18, 18, 255, 48, 48, 48, 255, 78, 78, 78, 255, 108, 108, 108, 255, 138, 138, 138, 255, 208, 208, 208, 255]);
const pillowBits = C.decode({ hex: PILLOW_P4 });
assert.equal(pillowBits.width, 10);
assert.equal(pillowBits.height, 3);
assert.equal(pillowBits.sampleBits, 1);
assert.equal(pillowBits.trailingBytes, 0);
assert.equal(pillowBits.notes.length, 0, 'a Pillow bitmap has no notes');
assert.deepEqual(Array.from(pillowBits.pixels), modelDecode(bytesOfHex(PILLOW_P4)).pixels, 'the model reads the Pillow bitmap');
assert.equal(pillowBits.pixelChecksum, C.fingerprint(Uint8Array.from(pillowBits.pixels)));

// ---------- Deterministic random sweep.
let seed = 0x9e3779b9;
function rand(){
  seed = (seed + 0x6d2b79f5) >>> 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
function randInt(low, high){ return low + Math.floor(rand() * (high - low + 1)); }
function randPixels(width, height){
  const out = new Uint8Array(width * height * 4);
  for (let i = 0; i < out.length; i += 1) out[i] = randInt(0, 255);
  return out;
}
const MAXVALS = [1, 3, 15, 37, 200, 255, 256, 1000, 65535];

// Encode: the core against the independent encoder, then decode both ways.
let encodeSweep = 0;
for (const fmt of ['p6', 'p5', 'p3', 'p2']){
  for (let round = 0; round < 26; round += 1){
    const width = randInt(1, 18);
    const height = randInt(1, 12);
    const pixels = randPixels(width, height);
    const built = C.encode({ format: fmt, width, height }, pixels);
    const model = modelEncode(fmt, width, height, pixels);
    assert.equal(hexOf(built.bytes), hexOf(model.bytes), `${fmt} ${width}x${height} matches the model encoder`);
    assert.equal(built.headerText, model.headerText);
    assert.equal(built.lines, model.lines, `${fmt} line count`);
    assert.ok(built.lines <= 1 || built.rasterText.split('\n').every((row) => row.length <= 70), 'plain lines stay within 70 characters');
    const decoded = C.decode({ bytes: built.bytes });
    assert.equal(decoded.width, width);
    assert.equal(decoded.height, height);
    assert.equal(decoded.format, fmt);
    const modelDecoded = modelDecode(built.bytes);
    assert.deepEqual(Array.from(decoded.pixels), modelDecoded.pixels, `${fmt} ${width}x${height} pixels round trip`);
    if (fmt === 'p6' || fmt === 'p3'){
      for (let i = 0; i < width * height; i += 1){
        const a = pixels[i * 4 + 3];
        const expected = a === 255 ? [pixels[i * 4], pixels[i * 4 + 1], pixels[i * 4 + 2]] : Array.from(C.flatten(pixels[i * 4], pixels[i * 4 + 1], pixels[i * 4 + 2], a));
        assert.deepEqual(Array.from(decoded.pixels.slice(i * 4, i * 4 + 3)), expected, 'colour pixel ' + i);
      }
    } else {
      for (let i = 0; i < width * height; i += 1){
        const f = C.flatten(pixels[i * 4], pixels[i * 4 + 1], pixels[i * 4 + 2], pixels[i * 4 + 3]);
        assert.equal(decoded.pixels[i * 4], C.luma(f[0], f[1], f[2]), 'grey pixel ' + i);
        assert.equal(decoded.pixels[i * 4], decoded.pixels[i * 4 + 1]);
        assert.equal(decoded.pixels[i * 4], decoded.pixels[i * 4 + 2]);
      }
    }
    encodeSweep += 1;
  }
}

// Decode: random files in all six formats, with comments, CR LF headers and trailing bytes.
function makeNetpbm(fmt, width, height, maxval, opts){
  opts = opts || {};
  const kind = fmt === 'p1' || fmt === 'p4' ? 'pbm' : (fmt === 'p2' || fmt === 'p5' ? 'pgm' : 'ppm');
  const comps = kind === 'ppm' ? 3 : 1;
  const eol = opts.crlf ? '\r\n' : '\n';
  const comment = () => opts.comment && rand() < 0.5 ? '# note' + randInt(1, 999) + eol : '';
  let header = fmt.toUpperCase() + eol + comment() + width + ' ' + height + eol;
  if (kind !== 'pbm') header += comment() + maxval + eol;
  const head = Buffer.from(header, 'latin1');
  let raster;
  if (fmt === 'p1'){
    let chars = '';
    for (let i = 0; i < width * height; i += 1) chars += rand() < 0.5 ? '0' : '1';
    let wrapped = '';
    for (let i = 0; i < chars.length; i += 1){
      wrapped += chars[i];
      if ((i + 1) % width === 0) wrapped += '\n';
      else if (rand() < 0.4) wrapped += rand() < 0.2 ? '\t' : ' ';
    }
    raster = Buffer.from(wrapped, 'latin1');
  } else if (fmt === 'p2' || fmt === 'p3'){
    let text = '';
    for (let i = 0; i < width * height * comps; i += 1){
      if (rand() < 0.15) text += opComment();
      text += randInt(0, maxval) + (rand() < 0.3 ? '  ' : ' ');
    }
    raster = Buffer.from(text + '\n', 'latin1');
  } else if (fmt === 'p4'){
    const rowBytes = Math.ceil(width / 8);
    raster = Buffer.alloc(rowBytes * height);
    for (let i = 0; i < raster.length; i += 1) raster[i] = randInt(0, 255);
  } else {
    const bps = maxval < 256 ? 1 : 2;
    raster = Buffer.alloc(width * height * comps * bps);
    for (let i = 0; i < width * height * comps; i += 1){
      const v = randInt(0, maxval);
      if (bps === 1) raster[i] = v;
      else raster.writeUInt16BE(v, i * 2);
    }
  }
  let tail = Buffer.alloc(0);
  if (opts.tail) tail = Buffer.from('\n#next\n', 'latin1');
  return Buffer.concat([head, raster, tail]);
  function opComment(){ return rand() < 0.3 ? '# v' + randInt(0, 9) + '\n' : ''; }
}
let decodeSweep = 0;
for (const fmt of ['p1', 'p2', 'p3', 'p4', 'p5', 'p6']){
  for (let round = 0; round < 30; round += 1){
    const width = randInt(1, 15);
    const height = randInt(1, 9);
    const maxval = fmt === 'p1' || fmt === 'p4' ? 1 : MAXVALS[randInt(0, MAXVALS.length - 1)];
    const file = makeNetpbm(fmt, width, height, maxval, { comment: true, crlf: rand() < 0.2, tail: rand() < 0.25 });
    let model;
    let decoded;
    try {
      model = modelDecode(file);
    } catch (error){
      assert.ok(/sample|P1 digit/.test(String(error.message)), 'unexpected model refusal: ' + error.message + ' in ' + fmt + ' ' + width + 'x' + height + ' maxval ' + maxval);
      continue;
    }
    decoded = C.decode({ bytes: Uint8Array.from(file) });
    assert.equal(decoded.format, fmt);
    assert.equal(decoded.width, width);
    assert.equal(decoded.height, height);
    assert.equal(decoded.maxval, maxval);
    assert.equal(decoded.comments, model.comments, fmt + ' comment count');
    assert.equal(decoded.fillRows, model.fillRows, fmt + ' fill rows');
    assert.equal(decoded.rasterOffset, model.rasterOffset, fmt + ' raster offset');
    assert.equal(decoded.rasterBytes, model.rasterBytes, fmt + ' raster size');
    assert.equal(decoded.trailingBytes, model.trailingBytes, fmt + ' trailing bytes');
    assert.equal(decoded.pixelChecksum, C.fingerprint(Uint8Array.from(model.pixels)), fmt + ' pixel checksum');
    assert.deepEqual(Array.from(decoded.notes), model.notes, fmt + ' notes');
    assert.equal(decoded.pixelChecksum, C.fingerprint(Uint8Array.from(decoded.pixels)));
    decodeSweep += 1;
  }
}
assert.ok(decodeSweep >= 150, 'the decode sweep covers many files: ' + decodeSweep);
assert.equal(encodeSweep, 104, 'the encode sweep covers every writable format');

// ---------- Refusals reachable without catalog cases.
assert.doesNotThrow(() => C.plan({ format: 'p6', width: 1, height: 1, padding: 'x' }), 'unknown plan fields are ignored');
assert.deepEqual(plain(C.plan({ format: 'p6', width: 2, height: 3 }).rasterBytes), 18);
assert.equal(C.plan({ width: 1, height: 1 }).format, 'p6', 'the default format');
assert.equal(C.plan({ format: 'P3', width: 1, height: 1 }).format, 'p3', 'the format is case-insensitive');
assert.equal(C.plan({ format: 'p3', width: 2, height: 1 }).rasterBytes, null, 'plain raster size comes from the encoding');
assert.doesNotThrow(() => C.plan({ format: 'p6', width: 16384, height: 1525 }), 'the largest binary image is allowed');
assert.throws(() => C.plan({ format: 'p5', width: 16384, height: 1526 }), new RegExp(C.ERRORS.pixels));
assert.throws(() => C.plan({ format: 'p5', width: 16385, height: 1 }), new RegExp(C.ERRORS.side));
assert.doesNotThrow(() => C.plan({ format: 'p3', width: 1000, height: 1000 }), 'a 3,000,000 sample plain image is allowed');
assert.throws(() => C.plan({ format: 'p3', width: 1000, height: 1001 }), new RegExp(C.ERRORS.plainSize));
assert.equal(C.encode({ format: 'p6', width: 1, height: 1, pixels: [1, 2, 3, 4] }, null).fileSize, 14);
assert.throws(() => C.encode({ format: 'p6', width: 1, height: 1 }, null), new RegExp(C.ERRORS.samples));
assert.throws(() => C.decode({}), new RegExp(C.ERRORS.magic));
assert.throws(() => C.decode({ hex: '   ' }), new RegExp(C.ERRORS.hex));
// The hex box limit is 262,144 bytes; one byte more is refused before allocation.
const hugeHex = '50'.repeat(262145);
assert.throws(() => C.parseHex(hugeHex), new RegExp(C.ERRORS.hexSize));
assert.equal(C.parseHex('50'.repeat(262144)).length, 262144);
// Text pasted through the page keeps its bytes; a P3 document round trips.
const textFile = 'P3\n# pasted\n2 1\n255\n1 2 3  4 5 6\n';
const textDecoded = C.decode({ bytes: textBytes(textFile) });
assert.equal(textDecoded.format, 'p3');
assert.deepEqual(Array.from(textDecoded.pixels), [1, 2, 3, 255, 4, 5, 6, 255]);
assert.equal(textDecoded.comments, 1);
// The hex path and the bytes path agree.
const hexRound = C.decode({ hex: hexOf(C.encode({ format: 'p6', width: 2, height: 1 }, Uint8Array.from([1, 2, 3, 255, 4, 5, 6, 255])).bytes) });
assert.deepEqual(Array.from(hexRound.pixels), [1, 2, 3, 255, 4, 5, 6, 255]);
// A transparent pixel is flattened onto white on the way out.
assert.deepEqual(Array.from(C.decode({ bytes: C.encode({ format: 'p6', width: 2, height: 1 }, Uint8Array.from([1, 2, 3, 255, 4, 5, 6, 128])).bytes }).pixels), [1, 2, 3, 255, 129, 130, 130, 255]);
// Byte arrays are accepted as plain arrays too.
assert.equal(C.decode({ bytes: [0x50, 0x31, 0x0a, 0x31, 0x20, 0x31, 0x0a, 0x31, 0x0a] }).pixels[0], 0);

// ---------- Preview truncation for large rasters.
const wide = new Uint8Array(300 * 1 * 4).fill(200);
const wideBuilt = C.encode({ format: 'p6', width: 300, height: 1 }, wide);
assert.ok(wideBuilt.rasterHex.endsWith(' ...'), 'a long raster is shortened for display');
assert.equal(wideBuilt.rasterHex.split(' ').length, 257, '256 bytes plus the ellipsis');
const widePlain = C.encode({ format: 'p3', width: 200, height: 1 }, new Uint8Array(200 * 4).fill(0));
assert.ok(widePlain.rasterText.endsWith('...'), 'a long plain raster is shortened for display');
assert.ok(widePlain.rasterText.length <= 1027, 'the preview text stays bounded');

// ---------- Catalog cases.
assert.equal(record.testCases.length, 73, 'the record ships seventy-three cases');
const kinds = { golden: 0, boundary: 0, validation: 0 };
let checked = 0;
function summarizeEncode(built){
  const out = {};
  for (const key of ['format', 'label', 'kind', 'plain', 'width', 'height', 'maxval', 'components', 'samples',
    'headerText', 'headerBytes', 'rasterBytes', 'fileSize', 'lines', 'rasterHex', 'rasterText', 'fileChecksum']){
    out[key] = built[key];
  }
  return out;
}
function summarizeDecode(decoded){
  const out = {};
  for (const key of ['format', 'label', 'kind', 'plain', 'width', 'height', 'maxval', 'components', 'sampleBits',
    'headerText', 'rasterOffset', 'rasterBytes', 'bytes', 'trailingBytes', 'samples', 'comments', 'fillRows',
    'pixelBytes', 'pixelChecksum', 'fileChecksum', 'notes']){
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
  if (testCase.input.op === 'decode'){
    const bytes = bytesOfHex(testCase.input.hex);
    const result = summarizeDecode(C.decode({ hex: testCase.input.hex }));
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
    const model = modelDecode(bytes);
    assert.equal(C.fingerprint(Uint8Array.from(model.pixels)), testCase.expected.pixelChecksum, testCase.name + ' model pixels agree');
    assert.equal(model.rasterOffset, testCase.expected.rasterOffset, testCase.name + ' model offset agrees');
    assert.deepEqual(Array.from(model.notes), testCase.expected.notes, testCase.name + ' model notes agree');
  } else {
    const result = summarizeEncode(C.encode(testCase.input));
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
    const built = C.encode(testCase.input);
    const model = modelEncode(testCase.input.format, testCase.input.width, testCase.input.height, Uint8Array.from(testCase.input.pixels || []));
    assert.equal(hexOf(built.bytes), hexOf(model.bytes), testCase.name + ' model bytes agree');
    const decoded = modelDecode(built.bytes);
    assert.equal(decoded.width, testCase.input.width, testCase.name + ' model width');
    assert.equal(decoded.height, testCase.input.height, testCase.name + ' model height');
    assert.deepEqual(Array.from(decoded.pixels), Array.from(C.decode({ bytes: built.bytes }).pixels), testCase.name + ' round trip pixels');
  }
}
assert.deepEqual(kinds, { golden: 16, boundary: 20, validation: 37 }, 'case mix');
assert.ok(checked >= 600, 'the cases replay many fields: ' + checked);

// ---------- Counts the release ships.
assert.equal(catalog.tools.length, 3166, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2904, 'public tools');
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
  assert.ok(!/(?<![a-z])(netpbm|pnm|portable pixmap|portable graymap)(?![a-z])/.test(blob), 'a Netpbm concept already exists: ' + tool.slug);
  if (tool.slug !== 'image-to-bitmap-array'){
    assert.ok(!/(p[pgb]m to png|png to p[pgb]m|p[pgb]m (converter|image|encoder|decoder|writer|file))/.test(blob), 'a Netpbm format converter already exists: ' + tool.slug);
  }
}
const pbmMentions = others.filter((tool) => /(?<![a-z])pbm(?![a-z])/.test((tool.slug + ' ' + tool.name + ' ' + (tool.aliases || []).join(' ')).toLowerCase()));
assert.deepEqual(pbmMentions.map((tool) => tool.slug), ['image-to-bitmap-array'], 'only the 1-bit bitmap page mentions PBM, and it writes P1 only');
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
for (const term of ['P6', 'P3', 'P5', 'P2', 'magic number', 'maximum value', 'comment', 'white space', 'P4', 'fill bits', 'P1', 'BT.601', 'Pillow', '70 characters', '25 megapixels', 'PBM']) {
  assert.ok(record.method.indexOf(term) > -1, 'the method names ' + term);
}
assert.ok(record.description.length > 140 && record.description.length < 400, 'the description is a summary');
assert.ok(record.sources.length >= 3, 'at least three sources');
for (const source of record.sources){
  assert.ok(/^https:\/\//.test(source.url), 'absolute https source: ' + source.url);
  assert.ok(source.title.length > 20, 'the source has a specific title');
}
for (const page of ['ppm', 'pgm', 'pbm']) {
  assert.ok(record.sources.some((source) => source.url === 'https://netpbm.sourceforge.net/doc/' + page + '.html'), 'the ' + page + ' specification is cited');
}
assert.ok(!('testCaseCount' in record), 'testCaseCount belongs to tool-meta');

// ---------- Page contract.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [
  ...html.matchAll(/getElementById\(['"]([^'"]+)['"]\)/g),
  ...html.matchAll(/\$\(['"]([^'"]+)['"]\)/g)
].map((match) => match[1]);
assert.ok(requestedIds.length >= 20, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
for (const field of ['pnm-mode', 'in-format', 'pnm-text']){
  assert.ok(new RegExp(`<label[^>]*for="${field}"`).test(html), 'labelled control: ' + field);
  assert.ok(new RegExp(`id="${field}"`).test(html), 'present control: ' + field);
}
assert.ok(/<label[^>]*for="in-file"/.test(html), 'labelled picker');
assert.ok(/<label[^>]*for="pnm-file"/.test(html), 'labelled file picker');
assert.ok(/type="file" id="in-file" accept="image\/\*"/.test(html), 'one image input');
assert.ok(/type="file" id="pnm-file" accept="\.pbm,\.pgm,\.ppm,\.pnm/.test(html), 'one Netpbm file input');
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
assert.ok(/new Blob\(\[built\.bytes\], \{ type: built\.kind === "ppm" \? "image\/x-portable-pixmap" : "image\/x-portable-graymap" \}\)/.test(html), 'the download is a Netpbm blob');
assert.ok(/download\.href = state\.blobUrl/.test(html), 'the download link points at the file');
assert.ok(/core\.encode\(|C\.encode\(/.test(html), 'the page hands the pixels to the core');
assert.ok(/C\.checkDims\(/.test(html), 'the page checks dimensions before reading pixels');
assert.ok(/canvas\.toBlob\(/.test(html), 'the decoded image is offered as a PNG');
assert.ok(/function textBytes\(text\)/.test(html), 'pasted text is turned into bytes');
assert.ok(/function looksHex\(text\)/.test(html), 'the text box tells hex from plain text');
assert.ok(/<p class="note" id="method">/.test(html), 'the method note is on the page');
assert.ok(/C\.decode\(\{ bytes: state\.decodeBytes \}\)/.test(html), 'loaded files are decoded from bytes');

console.log('netpbm image converter: ' + record.testCases.length + ' catalog cases (' + checked + ' fields), '
  + encodeSweep + ' encoded files, ' + decodeSweep + ' decoded files, 3 Pillow fixtures, ' + catalog.tools.length + ' records');
