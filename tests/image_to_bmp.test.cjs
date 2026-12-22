/* Image to BMP: the layout model against an independent calculation, the byte
   layout read back by a separate parser, a pixel round trip through the
   bottom-up BGR rows and their padding, the refusals, the catalog cases and the
   page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'image-to-bmp';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const startMarker = '/* imagebmp-core:start */';
const endMarker = '/* imagebmp-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { Math, Number, String, Object, JSON, Uint8Array, Array, Error, isFinite, module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = ImageBmpCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.plan(input));
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};
const pick = (object, dotted) => dotted.split('.').reduce((value, key) => (value == null ? value : value[key]), object);

// ---------- Exported contract.
assert.deepEqual(Object.keys(C).sort(), ['DEFAULTS', 'ERRORS', 'LIMITS', 'buildBmp', 'pixelsPerMetre', 'plan', 'rowBytes']);
assert.deepEqual(plain(C.DEFAULTS), { dpi: '300', background: 'white' });
assert.deepEqual(plain(C.LIMITS),
  { dpiMin: 1, dpiMax: 2400, sideMax: 16384, pixelsMax: 25000000, bitsPerPixel: 24, bytesPerPixel: 3, fileHeaderBytes: 14, infoHeaderBytes: 40, dataOffset: 54 });
assert.equal(C.ERRORS.samples.indexOf('pixel buffer') > -1, true, 'the buffer refusal is explicit');

// ---------- The row length rule, written from the format rather than from the page.
const stride = (width) => Math.ceil(width * 24 / 32) * 4;
const perMetre = (dpi) => Math.round(Number(dpi) * 10000 / 254);

function layout(width, height, dpi, background){
  const rowBytes = stride(width);
  return {
    bitsPerPixel: 24,
    bytesPerPixel: 3,
    rowBytes,
    rawRowBytes: width * 3,
    padding: rowBytes - width * 3,
    pixelBytes: rowBytes * height,
    dataOffset: 54,
    fileSize: 54 + rowBytes * height,
    pixelsPerMetre: perMetre(dpi),
    megapixels: width * height / 1000000,
    inchWidth: width / Number(dpi),
    inchHeight: height / Number(dpi)
  };
}

const SIZES = [[1, 1], [2, 3], [3, 7], [5, 5], [7, 5], [13, 17], [300, 200], [800, 600], [1001, 667], [1920, 1080], [4032, 3024], [5000, 5000], [1, 16384], [16384, 1], [16384, 1525]];
const DPIS = ['1', '39', '72', '72.5', '96', '150', '300', '600', '2400'];
let sweep = 0;
for (const [width, height] of SIZES){
  for (const dpi of DPIS){
    for (const background of ['white', 'black']){
      const where = `${width}x${height} ${dpi}dpi ${background}`;
      const actual = run({ width, height, dpi, background });
      const model = layout(width, height, dpi, background);
      for (const key of Object.keys(model)){
        assert.ok(Math.abs(actual[key] - model[key]) <= 1e-9 * Math.max(1, Math.abs(model[key])), `${key} ${where}: ${actual[key]} vs ${model[key]}`);
      }
      assert.equal(actual.rowBytes % 4, 0, 'rows are whole words ' + where);
      assert.ok(actual.padding >= 0 && actual.padding < 4, 'padding is under four bytes ' + where);
      assert.equal(actual.pixelBytes, actual.rowBytes * height, 'the pixel array is whole rows ' + where);
      assert.equal(actual.fileSize - actual.pixelBytes, 54, 'the headers are 54 bytes ' + where);
      sweep += 1;
    }
  }
}
assert.equal(sweep, SIZES.length * DPIS.length * 2, 'the layout sweep ran');

// The four-byte rule really does bite: 1 byte for width 1, 3 for width 3, none for width 4 or 8.
assert.equal(C.rowBytes(1), 4);
assert.equal(C.rowBytes(3), 12);
assert.equal(C.rowBytes(4), 12);
assert.equal(C.rowBytes(5), 16);
assert.equal(C.rowBytes(800), 2400);
assert.equal(C.rowBytes(1001), 3004);
// Pixels per metre: the inch is 0.0254 m, so the factor is 10000/254.
assert.equal(C.pixelsPerMetre(300), 11811);
assert.equal(C.pixelsPerMetre(72), 2835);
assert.equal(C.pixelsPerMetre(96), 3780);
assert.equal(C.pixelsPerMetre(1), 39);
assert.equal(C.pixelsPerMetre(2400), 94488);

// Defaults fill in when a field is missing.
const defaulted = run({ width: 10, height: 10 });
assert.equal(defaulted.dpi, 300);
assert.equal(defaulted.background, 'white');
assert.equal(defaulted.bitsPerPixel, 24);

// ---------- A separate BMP reader.
function parseBmp(bytes){
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  assert.equal(bytes[0], 0x42, 'signature B');
  assert.equal(bytes[1], 0x4d, 'signature M');
  const header = {
    bfSize: dv.getUint32(2, true),
    reserved: [dv.getUint16(6, true), dv.getUint16(8, true)],
    offBits: dv.getUint32(10, true),
    biSize: dv.getUint32(14, true),
    width: dv.getUint32(18, true),
    height: dv.getInt32(22, true),
    planes: dv.getUint16(26, true),
    bitCount: dv.getUint16(28, true),
    compression: dv.getUint32(30, true),
    sizeImage: dv.getUint32(34, true),
    xPels: dv.getInt32(38, true),
    yPels: dv.getInt32(42, true),
    clrUsed: dv.getUint32(46, true),
    clrImportant: dv.getUint32(50, true)
  };
  return header;
}

function rgbaFor(width, height){
  const buffer = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1){
    buffer[i * 4] = (i * 53 + 7) & 255;
    buffer[i * 4 + 1] = (i * 97 + 29) & 255;
    buffer[i * 4 + 2] = (i * 151 + 61) & 255;
    buffer[i * 4 + 3] = [255, 0, 128, 64][i % 4];
  }
  return buffer;
}

const STRUCTURES = [
  [1, 1, '300', 'white'],
  [3, 2, '72', 'black'],
  [5, 3, '150', 'white'],
  [7, 5, '72.5', 'black'],
  [13, 4, '96', 'white'],
  [300, 200, '300', 'black'],
  [1001, 3, '2400', 'white'],
  [800, 600, '600', 'white'],
  [1, 200, '1', 'black']
];
let structures = 0;
for (const [width, height, dpi, background] of STRUCTURES){
  const where = `${width}x${height} ${dpi}dpi ${background}`;
  const input = { width, height, dpi, background };
  const p = run(input);
  const rgba = rgbaFor(width, height);
  const built = C.buildBmp(input, rgba);
  const bytes = Uint8Array.from(built.bytes);
  assert.equal(bytes.length, p.fileSize, 'the file has the planned length ' + where);
  const header = parseBmp(bytes);
  assert.equal(header.bfSize, bytes.length, 'bfSize is the file length ' + where);
  assert.deepEqual(header.reserved, [0, 0], 'both reserved words are zero ' + where);
  assert.equal(header.offBits, 54, 'the pixels start after the two headers ' + where);
  assert.equal(header.biSize, 40, 'the info header declares 40 bytes ' + where);
  assert.equal(header.width, width, 'biWidth ' + where);
  assert.equal(header.height, height, 'biHeight is positive, so rows are bottom-up ' + where);
  assert.equal(header.planes, 1, 'one colour plane ' + where);
  assert.equal(header.bitCount, 24, '24 bits per pixel ' + where);
  assert.equal(header.compression, 0, 'BI_RGB, no compression ' + where);
  assert.equal(header.sizeImage, p.pixelBytes, 'biSizeImage is the padded pixel array ' + where);
  assert.equal(header.xPels, p.pixelsPerMetre, 'x pixels per metre ' + where);
  assert.equal(header.yPels, p.pixelsPerMetre, 'y pixels per metre ' + where);
  assert.equal(header.clrUsed, 0, 'no colour table ' + where);
  assert.equal(header.clrImportant, 0, 'no important colours ' + where);

  const fill = background === 'white' ? 255 : 0;
  for (let y = 0; y < height; y += 1){
    const base = 54 + (height - 1 - y) * p.rowBytes;
    for (let x = 0; x < width; x += 1){
      const src = (y * width + x) * 4;
      const alpha = rgba[src + 3] / 255;
      const expect = [2, 1, 0].map((channel) => Math.round(rgba[src + channel] * alpha + fill * (1 - alpha)));
      const actual = [bytes[base + x * 3], bytes[base + x * 3 + 1], bytes[base + x * 3 + 2]];
      assert.deepEqual(actual, expect, `pixel ${x},${y} is BGR and composited: ${where}`);
    }
    for (let pad = p.rawRowBytes; pad < p.rowBytes; pad += 1){
      assert.equal(bytes[base + pad], 0, `row ${y} pads with zero bytes: ${where}`);
    }
  }
  // The first stored row is the last image row.
  const firstStored = 54;
  const lastRow = (height - 1) * width * 4;
  assert.equal(bytes[firstStored + 2], Math.round(rgba[lastRow] * rgba[lastRow + 3] / 255 + fill * (1 - rgba[lastRow + 3] / 255)),
    'the bottom image row is written first ' + where);
  structures += 1;
}
assert.equal(structures, STRUCTURES.length);

// An opaque image passes through unchanged, and a fully transparent one becomes the fill.
const opaque = Uint8Array.from([10, 20, 30, 255, 200, 100, 50, 255]);
const opaqueBmp = C.buildBmp({ width: 2, height: 1, dpi: '72', background: 'black' }, opaque);
assert.deepEqual(Array.from(opaqueBmp.bytes.slice(54, 60)), [30, 20, 10, 50, 100, 200], 'opaque pixels keep their colours in BGR order');
const clear = Uint8Array.from([10, 20, 30, 0, 200, 100, 50, 0]);
const clearWhite = C.buildBmp({ width: 2, height: 1, dpi: '72', background: 'white' }, clear);
assert.deepEqual(Array.from(clearWhite.bytes.slice(54, 60)), [255, 255, 255, 255, 255, 255], 'transparent pixels become white');
const clearBlack = C.buildBmp({ width: 2, height: 1, dpi: '72', background: 'black' }, clear);
assert.deepEqual(Array.from(clearBlack.bytes.slice(54, 60)), [0, 0, 0, 0, 0, 0], 'transparent pixels become black');

// ---------- Refusals.
const base = { width: 10, height: 10, dpi: '300', background: 'white' };
assert.equal(failure({ ...base, width: 0 }), C.ERRORS.size);
assert.equal(failure({ ...base, height: 10.5 }), C.ERRORS.size);
assert.equal(failure({ ...base, width: 'ten' }), C.ERRORS.size);
assert.equal(failure({ ...base, width: undefined }), C.ERRORS.size);
assert.equal(failure({ ...base, width: 16385 }), C.ERRORS.side);
assert.equal(failure({ ...base, width: 5001, height: 5000 }), C.ERRORS.pixels);
assert.equal(failure({ ...base, dpi: '0' }), C.ERRORS.dpi);
assert.equal(failure({ ...base, dpi: '2401' }), C.ERRORS.dpi);
assert.equal(failure({ ...base, dpi: 'high' }), C.ERRORS.dpi);
assert.equal(failure({ ...base, background: 'grey' }), C.ERRORS.background);
assert.equal(failure(undefined), C.ERRORS.size);
let mismatch = null;
try { C.buildBmp(base, new Uint8Array(10 * 10 * 4 + 1)); } catch (error){ mismatch = error.message; }
assert.equal(mismatch, C.ERRORS.samples, 'a short or long pixel buffer is refused');
let missing = null;
try { C.buildBmp(base, undefined); } catch (error){ missing = error.message; }
assert.equal(missing, C.ERRORS.samples, 'a missing pixel buffer is refused');

// ---------- Catalog cases.
assert.equal(record.testCases.length, 24, 'the record ships twenty-four cases');
let kinds = { golden: 0, boundary: 0, validation: 0 };
let checked = 0;
for (const testCase of record.testCases){
  kinds[testCase.kind] += 1;
  const message = failure(testCase.input);
  if (testCase.expectedError){
    assert.equal(message, testCase.expectedError, testCase.name);
    continue;
  }
  assert.equal(message, null, testCase.name + ' should compute: ' + message);
  const result = run(testCase.input);
  for (const [target, expected] of Object.entries(testCase.expected)){
    const actual = pick(result, target);
    if (typeof expected === 'number' && typeof actual === 'number'){
      assert.ok(Math.abs(actual - expected) <= 1e-9 * Math.max(1, Math.abs(expected)),
        `${testCase.name}: ${target} ${actual} vs ${expected}`);
    } else {
      assert.equal(actual, expected, `${testCase.name}: ${target}`);
    }
    checked += 1;
  }
}
assert.deepEqual(kinds, { golden: 6, boundary: 6, validation: 12 }, 'case mix');
assert.ok(checked >= 100, 'the cases replay many fields: ' + checked);

// ---------- Counts the release ships.
assert.equal(catalog.tools.length, 3159, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2897, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Image').length, 84, 'Image count');

// ---------- Uniqueness.
const others = catalog.tools.filter((tool) => tool.slug !== slug);
assert.ok(!others.some((tool) => tool.name.toLowerCase() === record.name.toLowerCase()), 'the name is new');
const aliases = new Set(others.flatMap((tool) => (tool.aliases || []).map((alias) => alias.toLowerCase())));
for (const alias of record.aliases) assert.ok(!aliases.has(alias.toLowerCase()), 'alias reused: ' + alias);
const tagSets = new Set(others.map((tool) => (tool.tags || []).slice().sort().join('|')));
assert.ok(!tagSets.has(record.tags.slice().sort().join('|')), 'the tag set is reused');
for (const tool of others){
  const blob = (tool.slug + ' ' + tool.name + ' ' + (tool.aliases || []).join(' ')).toLowerCase();
  assert.ok(!/(?<![a-z])bmp(?![a-z])/.test(blob), 'a bmp concept already exists: ' + tool.slug);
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
for (const term of ['BITMAPFILEHEADER', 'BITMAPINFOHEADER', 'BI_RGB', 'bottom-up', 'multiple of four', 'pixels per metre']) {
  assert.ok(record.method.indexOf(term) > -1, 'the method names ' + term);
}
assert.ok(record.description.length > 140 && record.description.length < 400, 'the description is a summary');
assert.ok(record.sources.length >= 2, 'at least two sources');
for (const source of record.sources){
  assert.ok(/^https:\/\//.test(source.url), 'absolute https source: ' + source.url);
  assert.ok(source.title.length > 20, 'the source has a specific title');
}
assert.ok(record.sources.some((source) => source.url.indexOf('bitmap-storage') > -1), 'the Bitmap Storage page is cited');
assert.ok(!('testCaseCount' in record), 'testCaseCount belongs to tool-meta');

// ---------- Page contract.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\(['"]([^'"]+)['"]\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 8, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
for (const field of ['in-file', 'in-dpi', 'in-background']){
  assert.ok(new RegExp(`<label[^>]*for="${field}"`).test(html), 'labelled control: ' + field);
  assert.ok(new RegExp(`id="${field}"`).test(html), 'present control: ' + field);
}
assert.ok(/type="file" id="in-file" accept="image\/\*"/.test(html), 'one image input');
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
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(/type="submit"/.test(html) && /type="button"/.test(html), 'buttons declare their type');
assert.ok(/Blob\(\[built\.bytes\], \{ type: 'image\/bmp' \}\)/.test(html), 'the download is a BMP blob');
assert.ok(/download\.href = state\.blobUrl/.test(html), 'the download link points at the file');
assert.ok(/core\.buildBmp\(input, state\.data\.data\)/.test(html), 'the page hands the raw pixels to the core');

console.log('image to bmp: ' + record.testCases.length + ' catalog cases (' + checked + ' fields), '
  + structures + ' BMP structures, ' + sweep + ' layout points, '
  + catalog.tools.length + ' records');
