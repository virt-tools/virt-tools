/* Image to bitmap array: the fixture comes from an independent luminance-grid
   reference model (exact Otsu plateau, byte packing from the PBM and XBM layout
   rules), plus the identity checks and the page and catalog contracts. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'image-to-bitmap-array';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* bitmaparray-core:start */';
const endMarker = '/* bitmaparray-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = BitmapCore;', sandbox);
const C = sandbox.module.exports;

const fixture = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/image_to_bitmap_array_vectors.json'), 'utf8'));
const near = (actual, expected, label) => {
  assert.ok(Number.isFinite(actual), label + ': ' + actual + ' is not a finite number');
  assert.ok(Math.abs(actual - expected) <= 1e-12 * Math.max(1, Math.abs(expected)),
    label + ': ' + actual + ' is not within 1e-12 of ' + expected);
};
const failure = (fn) => {
  try { fn(); } catch (error) { return error.message; }
  return null;
};

// ---- Constants the page turns on.
assert.equal(JSON.stringify(C.LIMITS), JSON.stringify({ width: [8, 512], height: [1, 512], threshold: [0, 255], name: 32 }));
assert.equal(JSON.stringify(C.MODES), JSON.stringify(['threshold', 'bayer', 'floyd']));
assert.equal(JSON.stringify(C.FORMATS), JSON.stringify(['c', 'xbm', 'pbm']));
assert.equal(JSON.stringify(C.ORDERS), JSON.stringify(['lsb', 'msb']));

// ---- Rec. 709 luma and the white composite for transparency.
near(C.luminance(255, 255, 255), 255, 'white luma');
near(C.luminance(0, 0, 0), 0, 'black luma');
near(C.luminance(255, 0, 0), 54.213, 'red weight');
const grayFromRgba = C.toGray(new Uint8ClampedArray([0, 0, 0, 255, 0, 0, 0, 0, 255, 255, 255, 128]));
near(grayFromRgba[0], 0, 'opaque black');
near(grayFromRgba[1], 255, 'fully transparent composites to white');
assert.ok(Math.abs(grayFromRgba[2] - (255 * (128 / 255) + 255 * (1 - 128 / 255))) < 1e-9, 'half transparent stays white');

// ---- The independent fixture: every golden, boundary and validation case.
const byKind = (kind) => fixture.cases.filter((testCase) => testCase.kind === kind).length;
assert.equal(fixture.cases.length, 33, 'catalog cases');
assert.equal(byKind('golden'), 12);
assert.equal(byKind('boundary'), 4);
assert.equal(byKind('validation'), 17);
for (const testCase of fixture.cases) {
  const { gray, width, height, options } = testCase.input;
  if (testCase.expectedError) {
    const check = testCase.check;
    const run = () => {
      if (check === 'width') C.parseWidth(options.width);
      else if (check === 'height') C.parseHeight(options.height);
      else if (check === 'threshold') C.build(gray, width, height, options);
      else C.build(gray, width, height, options);
    };
    assert.equal(failure(run), testCase.expectedError, testCase.name);
    continue;
  }
  const value = C.build(gray, width, height, options);
  const expected = testCase.expected;
  assert.equal(value.width, width, 'width in ' + testCase.name);
  assert.equal(value.height, height, 'height in ' + testCase.name);
  assert.equal(value.rowBytes, expected.rowBytes, 'row stride in ' + testCase.name);
  assert.equal(value.byteCount, expected.byteCount, 'byte count in ' + testCase.name);
  assert.equal(value.byteCount, value.rowBytes * height, 'stride identity in ' + testCase.name);
  assert.equal(value.bitCount, width * height, 'bit count in ' + testCase.name);
  near(value.coverage, expected.coverage, 'coverage in ' + testCase.name);
  assert.equal(value.order, expected.order, 'effective order in ' + testCase.name);
  assert.equal(value.format, expected.format, 'format in ' + testCase.name);
  assert.equal(value.mode, expected.mode, 'mode in ' + testCase.name);
  assert.equal(value.threshold, expected.threshold, 'threshold used in ' + testCase.name);
  assert.equal(JSON.stringify(Array.from(value.bytes)), JSON.stringify(expected.bytes), 'packed bytes in ' + testCase.name);
  if (expected.bits) {
    assert.equal(JSON.stringify(Array.from(value.bits)), JSON.stringify(expected.bits), 'bits in ' + testCase.name);
    const inked = value.bits.reduce((total, bit) => total + bit, 0);
    near(value.coverage, inked / value.bits.length, 'coverage identity in ' + testCase.name);
  }
  if (expected.text) assert.equal(value.text, expected.text, 'generated text in ' + testCase.name);
}

// ---- XBM ignores the C array order because the format stores LSB first.
const xbm = C.build([0, 255, 0, 255, 0, 255, 0, 255], 8, 1, {
  mode: 'threshold', threshold: '128', autoThreshold: false, invert: false,
  order: 'msb', format: 'xbm', name: 'logo'
});
assert.equal(xbm.order, 'lsb', 'XBM is LSB first');
assert.ok(xbm.text.includes('0x55'), 'XBM byte follows the LSB rule');
assert.ok(xbm.text.includes('#define logo_width 8'), 'XBM width macro');
assert.ok(xbm.text.includes('#define logo_height 1'), 'XBM height macro');
assert.ok(xbm.text.includes('static unsigned char logo_bits[]'), 'XBM array name');

// ---- A plain PBM needs no array name; a C array does.
const pbm = C.build([0, 255, 0, 255, 0, 255, 0, 255], 8, 1, {
  mode: 'threshold', threshold: '128', autoThreshold: false, invert: false,
  order: 'lsb', format: 'pbm', name: ''
});
assert.equal(pbm.text.split('\n')[0], 'P1', 'PBM magic');
assert.equal(pbm.text.split('\n')[2], '8 1', 'PBM dimensions');
assert.equal(pbm.text.split('\n')[3], '10101010', 'PBM 1 means black');
assert.equal(failure(() => C.build(new Float64Array(8), 8, 1, {
  mode: 'threshold', threshold: '128', autoThreshold: false, invert: false,
  order: 'lsb', format: 'c', name: ''
})), 'Array name is required.');

// ---- Trimming and the option parsers.
assert.equal(C.parseWidth(' 16 '), 16);
assert.equal(C.parseHeight(''), null);
assert.equal(C.parseHeight('  '), null);
assert.equal(C.parseThreshold('0'), 0);
assert.equal(C.parseName('_icon1'), '_icon1');
assert.equal(failure(() => C.parseWidth('+16')), 'Output width must be a whole number from 8 to 512.');
assert.equal(failure(() => C.parseThreshold('12.0')), 'Threshold must be a whole number from 0 to 255.');
assert.equal(failure(() => C.packBits(new Uint8Array(3), 8, 1, 'lsb')), 'Pixel count does not match the dimensions.');

// ---- Otsu picks the middle of the maximal between-class plateau.
assert.equal(C.otsu(new Float64Array([20, 220])), 121);
assert.equal(C.otsu(new Float64Array([90, 90, 90, 90])), 128);
assert.equal(C.otsu(new Float64Array([])), 128);

// ---- Catalog contract.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const matches = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(matches.length, 1, 'slug must exist exactly once');
const entry = matches[0];
assert.equal(entry.name, 'Image to Bitmap Array Converter');
assert.equal(entry.category, 'Image');
assert.equal(entry.subcategory, 'Conversion');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.reviewedAt, null);
assert.equal(entry.listed, true);
assert.equal(new Set(entry.tags).size, entry.tags.length, 'duplicate tags');
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'duplicate aliases');
assert.ok(entry.tags.includes('xbm') && entry.tags.includes('oled'), 'tags name the subject');
assert.ok(entry.method.length > 900, 'method documents the model, the limits and the caveats');
assert.equal(entry.sources.length, 4);
assert.deepEqual(entry.sources.map((source) => source.url).sort(), [
  'https://cdn-shop.adafruit.com/datasheets/SSD1306.pdf',
  'https://en.wikipedia.org/wiki/X_BitMap',
  'https://netpbm.sourceforge.net/doc/pbm.html',
  'https://www.itu.int/rec/R-REC-BT.709/en'
]);
assert.deepEqual(entry.testCases, fixture.cases, 'the catalog cases are the fixture cases');

// ---- Page contract: shared shell, accessible controls, no runtime foreign APIs.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|WebSocket/.test(html), 'network or storage API found');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'remote script');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'remote stylesheet');
assert.ok(!/on(?:click|input|change|submit|drop|dragover)=/i.test(html), 'inline handler');
assert.ok(!/\beval\s*\(|new\s+Function\b/.test(html), 'unsafe script evaluation');
assert.ok(html.includes('<form id="bitmap-form" novalidate>'), 'form missing');
assert.ok(html.includes('type="submit"'), 'submit missing');
assert.ok(html.includes('role="alert"'), 'error announcement missing');
assert.ok(html.includes('aria-live="polite" aria-atomic="true"'), 'result region missing');
assert.ok(html.includes('/assets/app.js') && html.includes('/assets/style.css'), 'shared shell assets missing');
assert.ok(html.includes('min-height:44px'), 'controls must stay at a 44 px touch target');
assert.ok(/@media \(max-width:360px\)/.test(html), 'small-screen rule missing');
for (const [id, help] of [
  ['file', 'file-help'], ['width', 'width-help'], ['height', 'height-help'], ['mode', 'mode-help'],
  ['threshold', 'threshold-help'], ['order', 'order-help'], ['format', 'format-help'],
  ['name', 'name-help']
]) {
  assert.ok(html.includes('for="' + id + '"'), 'missing label for ' + id);
  assert.ok(html.includes('id="' + id + '"'), 'missing control ' + id);
  assert.ok(html.includes('aria-describedby="' + help + '"'), 'missing help link for ' + id);
}
for (const id of ['file-help', 'width-help', 'height-help', 'mode-help', 'threshold-help', 'order-help',
  'format-help', 'name-help', 'bitmap-form', 'bitmap-err', 'bitmap-out', 'preview', 'code', 'copy',
  'download', 'status', 'reset', 'submit', 'invert', 'auto']) {
  assert.ok(html.includes('id="' + id + '"'), 'missing id ' + id);
}
assert.ok(html.includes('<h1>Image to Bitmap Array Converter</h1>'), 'page heading');

const publicCount = catalog.tools.filter((tool) => tool.listed).length;
assert.equal(catalog.tools.length, 2867, 'catalog total');
assert.equal(publicCount, 2606, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Image').length, 72, 'Image count');

console.log('image to bitmap array: ' + fixture.cases.length + ' catalog cases, the reference fixture, the packing identities and page contracts passed');
