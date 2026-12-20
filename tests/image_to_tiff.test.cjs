/* Image to TIFF: the baseline layout model against an independent calculation,
   a PackBits round trip, the TIFF byte structure read back by a separate parser,
   the refusals, the catalog cases and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'image-to-tiff';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const startMarker = '/* imagetiff-core:start */';
const endMarker = '/* imagetiff-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { Math, Number, String, Object, JSON, Uint8Array, Array, Error, isFinite, module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = ImageTiffCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.plan(input));
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};
const pick = (object, dotted) => dotted.split('.').reduce((value, key) => (value == null ? value : value[key]), object);

// ---------- Exported contract.
assert.deepEqual(Object.keys(C).sort(), ['DEFAULTS', 'ERRORS', 'LIMITS', 'buildTiff', 'packBits', 'plan']);
assert.deepEqual(plain(C.DEFAULTS), { dpi: '300', color: 'rgb', alpha: 'flatten', compression: 'none' });
assert.deepEqual(plain(C.LIMITS),
  { dpiMin: 1, dpiMax: 2400, sideMax: 16384, pixelsMax: 25000000, stripTargetBytes: 8192, packbitsCode: 32773 });
assert.equal(C.ERRORS.alphaGray.indexOf('grayscale') > -1, true, 'the grayscale alpha refusal is explicit');

// ---------- The layout model, written from the specification rather than from
// the page: a row is width x samples, strips target 8 KB, a strip is whole rows.
function layout(width, height, dpi, color, alpha, compression){
  const spp = color === 'gray' ? 1 : (alpha === 'keep' ? 4 : 3);
  const bytesPerRow = width * spp;
  const rowsPerStrip = Math.max(1, Math.min(height, Math.floor(8192 / bytesPerRow)));
  return {
    samplesPerPixel: spp,
    bitsPerSample: Array.from({ length: spp }, () => 8),
    photometric: color === 'gray' ? 1 : 2,
    extraSamples: alpha === 'keep' ? 1 : 0,
    compressionCode: compression === 'packbits' ? 32773 : 1,
    bytesPerRow,
    rowsPerStrip,
    stripCount: Math.ceil(height / rowsPerStrip),
    rawBytes: width * height * spp,
    megapixels: width * height / 1000000,
    resolutionNumerator: Math.round(Number(dpi) * 100),
    resolutionDenominator: 100,
    inchWidth: width / Number(dpi),
    inchHeight: height / Number(dpi)
  };
}

const SIZES = [[1, 1], [7, 5], [300, 200], [1200, 1800], [4032, 3024], [2000, 500], [5000, 5000], [1, 16384], [16384, 1], [16384, 1525]];
const DPIS = ['1', '72', '72.5', '150.5', '300', '600', '2400'];
const MODES = [
  ['rgb', 'flatten', 'none'], ['rgb', 'keep', 'none'], ['rgb', 'flatten', 'packbits'],
  ['rgb', 'keep', 'packbits'], ['gray', 'flatten', 'none'], ['gray', 'flatten', 'packbits']
];
let sweep = 0;
for (const [width, height] of SIZES){
  for (const dpi of DPIS){
    for (const [color, alpha, compression] of MODES){
      const where = `${width}x${height} ${dpi}dpi ${color}/${alpha}/${compression}`;
      const actual = run({ width, height, dpi, color, alpha, compression });
      const model = layout(width, height, dpi, color, alpha, compression);
      for (const key of Object.keys(model)){
        if (typeof model[key] === 'number'){
          assert.ok(Math.abs(actual[key] - model[key]) <= 1e-9 * Math.max(1, Math.abs(model[key])), `${key} ${where}: ${actual[key]} vs ${model[key]}`);
        } else {
          assert.deepEqual(actual[key], model[key], `${key} ${where}`);
        }
      }
      assert.equal(actual.width, width);
      assert.equal(actual.height, height);
      assert.equal(actual.stripCount * actual.rowsPerStrip >= height, true, 'strips cover every row ' + where);
      assert.equal((actual.stripCount - 1) * actual.rowsPerStrip < height, true, 'no empty trailing strip ' + where);
      sweep += 1;
    }
  }
}
assert.equal(sweep, SIZES.length * DPIS.length * MODES.length, 'the layout sweep ran');

// Defaults fill in when a field is missing, and the default is RGB, flattened, uncompressed at 300 DPI.
const defaulted = run({ width: 10, height: 10 });
assert.equal(defaulted.samplesPerPixel, 3);
assert.equal(defaulted.dpi, 300);
assert.equal(defaulted.compressionCode, 1);

// ---------- PackBits: encode, then decode with a separate decoder.
function decodePackBits(input){
  const out = [];
  let i = 0;
  while (i < input.length){
    const control = input[i];
    i += 1;
    if (control < 128){
      const count = control + 1;
      assert.ok(i + count <= input.length, 'literal run fits');
      for (let k = 0; k < count; k += 1) out.push(input[i + k]);
      i += count;
    } else if (control > 128){
      const count = 257 - control;
      assert.ok(i < input.length, 'replicate run has its byte');
      const value = input[i];
      i += 1;
      for (let k = 0; k < count; k += 1) out.push(value);
    }
  }
  return out;
}

function patterns(){
  const list = [];
  const allEqual = new Uint8Array(1000).fill(42);
  list.push(['a thousand identical bytes', allEqual]);
  const alternating = new Uint8Array(1000);
  for (let i = 0; i < alternating.length; i += 1) alternating[i] = i % 2 ? 200 : 10;
  list.push(['alternating bytes', alternating]);
  const lcg = new Uint8Array(4096);
  let seed = 123456789;
  for (let i = 0; i < lcg.length; i += 1){ seed = (seed * 1103515245 + 12345) >>> 0; lcg[i] = seed >>> 24; }
  list.push(['pseudo-random bytes', lcg]);
  const runs = new Uint8Array(600);
  runs.fill(9, 0, 2);
  runs.fill(8, 2, 5);
  runs.fill(7, 5, 133);
  runs.fill(6, 133, 134);
  runs.fill(5, 134, 262);
  list.push(['runs of two, three and 128 bytes', runs]);
  const edges = new Uint8Array(257);
  for (let i = 0; i < edges.length; i += 1) edges[i] = i & 255;
  list.push(['one of every byte value plus one', edges]);
  list.push(['a single byte', Uint8Array.from([77])]);
  return list;
}
let packed = 0;
for (const [name, bytes] of patterns()){
  const encoded = C.packBits(bytes);
  const decoded = decodePackBits(encoded);
  assert.deepEqual(decoded, Array.from(bytes), 'PackBits round trip: ' + name);
  assert.ok(encoded.length <= bytes.length + Math.ceil(bytes.length / 128) + 1, 'PackBits stays inside its bound: ' + name);
  assert.ok(encoded.length > 0, 'PackBits emits something: ' + name);
  packed += 1;
}
assert.equal(packed, 6);

// ---------- A separate TIFF reader.
function parseTiff(bytes){
  assert.equal(bytes[0], 0x49, 'byte order I');
  assert.equal(bytes[1], 0x49, 'byte order I');
  assert.equal(bytes[2], 42, 'magic 42');
  assert.equal(bytes[3], 0, 'magic high byte');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ifd = dv.getUint32(4, true);
  assert.equal(ifd, 8, 'the first IFD follows the header');
  const count = dv.getUint16(ifd, true);
  const tags = {};
  const order = [];
  for (let i = 0; i < count; i += 1){
    const at = ifd + 2 + i * 12;
    const tag = dv.getUint16(at, true);
    const type = dv.getUint16(at + 2, true);
    const n = dv.getUint32(at + 4, true);
    const field = at + 8;
    let values;
    if (type === 3 && n <= 2){
      values = Array.from({ length: n }, (_, k) => dv.getUint16(field + 2 * k, true));
    } else if (type === 4 && n === 1){
      values = [dv.getUint32(field, true)];
    } else if (type === 3){
      const off = dv.getUint32(field, true);
      values = Array.from({ length: n }, (_, k) => dv.getUint16(off + 2 * k, true));
    } else if (type === 4){
      const off = dv.getUint32(field, true);
      values = Array.from({ length: n }, (_, k) => dv.getUint32(off + 4 * k, true));
    } else if (type === 5){
      const off = dv.getUint32(field, true);
      values = Array.from({ length: n }, (_, k) => [dv.getUint32(off + 8 * k, true), dv.getUint32(off + 8 * k + 4, true)]);
    } else if (type === 2){
      const off = dv.getUint32(field, true);
      let text = '';
      for (let k = 0; k < n; k += 1){
        const code = bytes[off + k];
        if (code === 0) break;
        text += String.fromCharCode(code);
      }
      values = text;
    } else {
      throw new Error('unexpected field type ' + type);
    }
    order.push(tag);
    tags[tag] = values;
  }
  assert.equal(dv.getUint32(ifd + 2 + count * 12, true), 0, 'one page, so the next IFD offset is zero');
  assert.deepEqual(order, order.slice().sort((a, b) => a - b), 'IFD entries ascend by tag');
  return { tags, count };
}

function samplesFor(plan){
  const bytes = new Uint8Array(plan.rawBytes);
  for (let i = 0; i < bytes.length; i += 1) bytes[i] = (i * 37 + 11) & 255;
  for (let i = 6; i < Math.min(bytes.length, 240); i += 1) bytes[i] = 7;
  return bytes;
}

const STRUCTURES = [
  [8, 4, '300', 'rgb', 'flatten', 'none'],
  [6, 3, '72.5', 'rgb', 'keep', 'none'],
  [7, 5, '150', 'gray', 'flatten', 'none'],
  [5, 9, '600', 'rgb', 'flatten', 'packbits'],
  [1200, 50, '300', 'gray', 'flatten', 'packbits'],
  [3000, 3, '300', 'rgb', 'flatten', 'packbits'],
  [2000, 9, '96', 'rgb', 'keep', 'packbits'],
  [1, 40, '2400', 'gray', 'flatten', 'packbits']
];
let structures = 0;
for (const [width, height, dpi, color, alpha, compression] of STRUCTURES){
  const input = { width, height, dpi, color, alpha, compression };
  const p = run(input);
  const samples = samplesFor(p);
  const built = C.buildTiff(input, samples);
  const bytes = Uint8Array.from(built.bytes);
  const where = `${width}x${height} ${color}/${alpha}/${compression}`;
  assert.equal(built.plan.stripCount, p.stripCount, 'the build reports the planned strip count ' + where);
  const parsed = parseTiff(bytes);
  const tags = parsed.tags;
  assert.deepEqual(tags[256], [width], 'ImageWidth ' + where);
  assert.deepEqual(tags[257], [height], 'ImageLength ' + where);
  assert.deepEqual(tags[258], p.bitsPerSample, 'BitsPerSample ' + where);
  assert.deepEqual(tags[259], [p.compressionCode], 'Compression ' + where);
  assert.deepEqual(tags[262], [p.photometric], 'PhotometricInterpretation ' + where);
  assert.deepEqual(tags[277], [p.samplesPerPixel], 'SamplesPerPixel ' + where);
  assert.deepEqual(tags[278], [p.rowsPerStrip], 'RowsPerStrip ' + where);
  assert.deepEqual(tags[284], [1], 'PlanarConfiguration ' + where);
  assert.deepEqual(tags[296], [2], 'ResolutionUnit is inches ' + where);
  assert.equal(tags[305], 'Virtual Tools TIFF writer', 'Software ' + where);
  assert.deepEqual(tags[282], [[p.resolutionNumerator, p.resolutionDenominator]], 'XResolution ' + where);
  assert.deepEqual(tags[283], [[p.resolutionNumerator, p.resolutionDenominator]], 'YResolution ' + where);
  if (alpha === 'keep'){
    assert.deepEqual(tags[338], [2], 'unassociated alpha ' + where);
  } else {
    assert.equal(tags[338], undefined, 'no ExtraSamples without alpha ' + where);
  }

  const offsets = tags[273];
  const counts = tags[279];
  assert.equal(offsets.length, p.stripCount, 'one offset per strip ' + where);
  assert.equal(counts.length, p.stripCount, 'one byte count per strip ' + where);
  let total = 0;
  for (let i = 0; i < offsets.length; i += 1){
    assert.equal(offsets[i] % 2, 0, 'strip offsets are word aligned ' + where);
    if (i > 0) assert.ok(offsets[i] > offsets[i - 1], 'strip offsets ascend ' + where);
    assert.ok(offsets[i] + counts[i] <= bytes.length, 'strip stays inside the file ' + where);
    const chunk = bytes.slice(offsets[i], offsets[i] + counts[i]);
    const decoded = p.compressionCode === 32773 ? Uint8Array.from(decodePackBits(chunk)) : chunk;
    const rows = Math.min(p.rowsPerStrip, p.height - i * p.rowsPerStrip);
    assert.equal(decoded.length, rows * p.bytesPerRow, 'the decoded strip holds its rows ' + where);
    total += decoded.length;
  }
  assert.equal(total, p.rawBytes, 'the strips hold every sample ' + where);
  const rebuilt = [];
  for (let i = 0; i < offsets.length; i += 1){
    const chunk = bytes.slice(offsets[i], offsets[i] + counts[i]);
    const decoded = p.compressionCode === 32773 ? Uint8Array.from(decodePackBits(chunk)) : chunk;
    for (const value of decoded) rebuilt.push(value);
  }
  assert.deepEqual(rebuilt, Array.from(samples), 'the decoded pixels match the input ' + where);
  const last = offsets.length - 1;
  assert.equal(offsets[last] + counts[last], bytes.length, 'nothing trails the last strip ' + where);
  structures += 1;
}
assert.equal(structures, STRUCTURES.length);

// The strip target really does bite: a 3,000 px RGB row is 9,000 bytes, so each row is its own strip.
const wide = run({ width: 3000, height: 3, dpi: '300', color: 'rgb', alpha: 'flatten', compression: 'none' });
assert.equal(wide.rowsPerStrip, 1);
assert.equal(wide.stripCount, 3);
const narrow = run({ width: 300, height: 200, dpi: '300', color: 'gray', alpha: 'flatten', compression: 'none' });
assert.equal(narrow.rowsPerStrip, 27);
assert.equal(narrow.stripCount, 8);

// ---------- Refusals.
const base = { width: 10, height: 10, dpi: '300', color: 'rgb', alpha: 'flatten', compression: 'none' };
assert.equal(failure({ ...base, width: 0 }), C.ERRORS.size);
assert.equal(failure({ ...base, height: 10.5 }), C.ERRORS.size);
assert.equal(failure({ ...base, width: 'ten' }), C.ERRORS.size);
assert.equal(failure({ ...base, width: undefined }), C.ERRORS.size);
assert.equal(failure({ ...base, width: 16385 }), C.ERRORS.side);
assert.equal(failure({ ...base, width: 5001, height: 5000, color: 'gray' }), C.ERRORS.pixels);
assert.equal(failure({ ...base, dpi: '0' }), C.ERRORS.dpi);
assert.equal(failure({ ...base, dpi: '2401' }), C.ERRORS.dpi);
assert.equal(failure({ ...base, dpi: 'high' }), C.ERRORS.dpi);
assert.equal(failure({ ...base, color: 'cmyk' }), C.ERRORS.color);
assert.equal(failure({ ...base, alpha: 'maybe' }), C.ERRORS.alpha);
assert.equal(failure({ ...base, color: 'gray', alpha: 'keep' }), C.ERRORS.alphaGray);
assert.equal(failure({ ...base, compression: 'lzw' }), C.ERRORS.compression);
assert.equal(failure(undefined), C.ERRORS.size);
let mismatch = null;
try { C.buildTiff(base, new Uint8Array(10 * 10 * 3 + 1)); } catch (error){ mismatch = error.message; }
assert.equal(mismatch, C.ERRORS.samples, 'a short or long pixel buffer is refused');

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
    } else if (Array.isArray(expected)){
      assert.deepEqual(actual, expected, `${testCase.name}: ${target}`);
    } else {
      assert.equal(actual, expected, `${testCase.name}: ${target}`);
    }
    checked += 1;
  }
}
assert.deepEqual(kinds, { golden: 6, boundary: 6, validation: 12 }, 'case mix');
assert.ok(checked >= 100, 'the cases replay many fields: ' + checked);

// ---------- Counts the release ships.
assert.equal(catalog.tools.length, 3117, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2855, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Image').length, 82, 'Image count');

// ---------- Uniqueness.
const others = catalog.tools.filter((tool) => tool.slug !== slug);
assert.ok(!others.some((tool) => tool.name.toLowerCase() === record.name.toLowerCase()), 'the name is new');
const names = new Set(others.map((tool) => tool.name.toLowerCase()));
assert.ok(!names.has(record.name.toLowerCase()));
const aliases = new Set(others.flatMap((tool) => (tool.aliases || []).map((alias) => alias.toLowerCase())));
for (const alias of record.aliases) assert.ok(!aliases.has(alias.toLowerCase()), 'alias reused: ' + alias);
const tagSets = new Set(others.map((tool) => (tool.tags || []).slice().sort().join('|')));
assert.ok(!tagSets.has(record.tags.slice().sort().join('|')), 'the tag set is reused');
for (const tool of others){
  const blob = (tool.slug + ' ' + tool.name + ' ' + (tool.aliases || []).join(' ')).toLowerCase();
  assert.ok(!/(?<![a-z])tiff?(?![a-z])/.test(blob), 'a tiff concept already exists: ' + tool.slug);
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
for (const term of ['PackBits', 'ExtraSamples', 'RowsPerStrip', 'little-endian', '8 KB']) {
  assert.ok(record.method.indexOf(term) > -1, 'the method names ' + term);
}
assert.ok(record.description.length > 140 && record.description.length < 400, 'the description is a summary');
assert.ok(record.sources.length >= 2, 'at least two sources');
for (const source of record.sources){
  assert.ok(/^https:\/\//.test(source.url), 'absolute https source: ' + source.url);
  assert.ok(source.title.length > 20, 'the source has a specific title');
}
assert.ok(record.sources.some((source) => source.url.indexOf('TIFF6.pdf') > -1), 'the TIFF 6.0 specification is cited');
assert.ok(!('testCaseCount' in record), 'testCaseCount belongs to tool-meta');

// ---------- Page contract.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\(['"]([^'"]+)['"]\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 8, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
for (const field of ['in-file', 'in-dpi', 'in-color', 'in-alpha', 'in-compression']){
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
assert.ok(/Blob\(\[built\.bytes\], \{ type: 'image\/tiff' \}\)/.test(html), 'the download is a TIFF blob');
assert.ok(/download\.href = state\.blobUrl/.test(html), 'the download link points at the file');

console.log('image to tiff: ' + record.testCases.length + ' catalog cases (' + checked + ' fields), '
  + structures + ' TIFF structures, ' + sweep + ' layout points, ' + packed + ' PackBits patterns, '
  + catalog.tools.length + ' records');
