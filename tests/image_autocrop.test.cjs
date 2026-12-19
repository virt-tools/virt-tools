/* Image autocrop: the background rule, the content bounding box, padding and
   cropping, refusals, a row-and-column trimming oracle over seeded images,
   catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'image-autocrop';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* autocrop-core:start */';
const endMarker = '/* autocrop-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|fetch\s*\(/.test(core), 'the core stays free of DOM and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = AutocropCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const buffer = (hexes) => {
  const out = new Uint8ClampedArray(hexes.length * 4);
  hexes.forEach((value, index) => {
    const text = value.slice(1);
    out[index * 4] = parseInt(text.slice(0, 2), 16);
    out[index * 4 + 1] = parseInt(text.slice(2, 4), 16);
    out[index * 4 + 2] = parseInt(text.slice(4, 6), 16);
    out[index * 4 + 3] = text.length === 8 ? parseInt(text.slice(6, 8), 16) : 255;
  });
  return out;
};
const pixels = (data) => {
  const out = [];
  for (let i = 0; i < data.length; i += 4) {
    const part = (v) => v.toString(16).padStart(2, '0');
    out.push('#' + part(data[i]) + part(data[i + 1]) + part(data[i + 2]) + (data[i + 3] === 255 ? '' : part(data[i + 3])));
  }
  return out;
};
const failure = (fn) => {
  try { fn(); } catch (error) { return error.message; }
  return null;
};
const message = (options) => failure(() => C.measure(options));
const measure = (options) => plain(C.measure(options));
const boxOf = (result) => ({ left: result.box.left, top: result.box.top, width: result.box.width, height: result.box.height });
const removedOf = (result) => ({ left: result.removed.left, top: result.removed.top, right: result.removed.right, bottom: result.removed.bottom });

// ---- Exported contract.
assert.deepEqual(plain(C.LIMITS), { megapixels: 16, tolerance: 255, padding: 500 });
assert.deepEqual(plain(C.MODES), ['corner', 'white', 'transparent', 'custom']);

// ---- Parsing: whole numbers in range, one of the four modes, six hex digits.
assert.equal(C.parseTolerance('0'), 0);
assert.equal(C.parseTolerance('255'), 255);
assert.equal(C.parseTolerance(' 12 '), 12);
assert.equal(failure(() => C.parseTolerance('')), 'Tolerance must be a whole number from 0 to 255.');
assert.equal(failure(() => C.parseTolerance('12.5')), 'Tolerance must be a whole number from 0 to 255.');
assert.equal(failure(() => C.parseTolerance('-1')), 'Tolerance must be a whole number from 0 to 255.');
assert.equal(failure(() => C.parseTolerance('256')), 'Tolerance must be a whole number from 0 to 255.');
assert.equal(failure(() => C.parseTolerance('0x10')), 'Tolerance must be a whole number from 0 to 255.');
assert.equal(C.parsePadding('0'), 0);
assert.equal(C.parsePadding('500'), 500);
assert.equal(failure(() => C.parsePadding('501')), 'Margin must be a whole number from 0 to 500 pixels.');
assert.equal(failure(() => C.parsePadding('2.5')), 'Margin must be a whole number from 0 to 500 pixels.');
assert.equal(C.parseMode(' White '), 'white');
assert.equal(C.parseMode(undefined), 'corner', 'the default background is the corner sample');
assert.equal(failure(() => C.parseMode('grey')), 'Choose a background: corner, white, transparent or custom.');
assert.deepEqual(plain(C.parseColour('#F2E8D5')), { r: 242, g: 232, b: 213 });
assert.deepEqual(plain(C.parseColour('00ff00')), { r: 0, g: 255, b: 0 });
assert.equal(failure(() => C.parseColour('#fff')), 'Custom background must be a six-digit hex colour such as #ffffff.');
assert.equal(C.toHex({ r: 0, g: 15, b: 255 }), '#000fff');
assert.deepEqual(plain(C.options({ mode: 'custom', tolerance: '3', padding: '2', colour: '#010203' })),
  { mode: 'custom', tolerance: 3, padding: 2, colour: { r: 1, g: 2, b: 3 } });
assert.deepEqual(plain(C.options({})), { mode: 'corner', tolerance: 12, padding: 0, colour: { r: 255, g: 255, b: 255 } });
// The colour is only read in custom mode.
assert.equal(C.options({ mode: 'white', colour: 'not a colour' }).mode, 'white');

// ---- The background rule.
const white = { alpha: false, r: 255, g: 255, b: 255 };
assert.equal(C.isBackground(255, 255, 255, 255, white, 0), true);
assert.equal(C.isBackground(243, 243, 243, 255, white, 12), true, 'within the tolerance');
assert.equal(C.isBackground(242, 242, 242, 255, white, 12), false, 'one over the tolerance');
assert.equal(C.isBackground(0, 0, 0, 0, white, 0), true, 'alpha zero is always background');
assert.equal(C.isBackground(0, 0, 0, 1, white, 0), false, 'an opaque-enough black pixel is content');
const alpha = { alpha: true, r: 0, g: 0, b: 0 };
assert.equal(C.isBackground(9, 9, 9, 0, alpha, 0), true);
assert.equal(C.isBackground(9, 9, 9, 3, alpha, 3), true, 'the tolerance is the alpha threshold');
assert.equal(C.isBackground(9, 9, 9, 4, alpha, 3), false);

// ---- Bounds: single pixels, opposite corners and non-square strides.
{
  const data = buffer([
    '#ffffff', '#ffffff', '#ffffff', '#ffffff',
    '#ffffff', '#ffffff', '#ffffff', '#ff0000',
    '#ffffff', '#ffffff', '#ffffff', '#ffffff'
  ]);
  assert.deepEqual(boxOf(measure({ width: 4, height: 3, data, mode: 'white', tolerance: 0, padding: 0 })),
    { left: 3, top: 1, width: 1, height: 1 }, 'row stride uses the width');
}
{
  const data = buffer(['#ff0000', '#ffffff', '#ffffff', '#ffffff', '#ffffff', '#ffffff', '#ffffff', '#ffffff', '#ffffff', '#ffffff', '#ffffff', '#0000ff']);
  assert.deepEqual(boxOf(measure({ width: 4, height: 3, data, mode: 'white', tolerance: 0, padding: 0 })),
    { left: 0, top: 0, width: 4, height: 3 }, 'marks in opposite corners span the image');
}
{
  const data = buffer(['#ffffff', '#ffffff', '#ffffff', '#ffffff']);
  const result = measure({ width: 2, height: 2, data, mode: 'white', tolerance: 0, padding: 0 });
  assert.equal(result.empty, true);
  assert.equal(result.content, null);
  assert.deepEqual(boxOf(result), { left: 0, top: 0, width: 2, height: 2 });
  assert.deepEqual(removedOf(result), { left: 0, top: 0, right: 0, bottom: 0 });
  assert.equal(result.trimmed, 0);
}

// ---- Padding grows the box and clamps to the image.
{
  const data = buffer(['#ffffff', '#ffffff', '#ffffff', '#ffffff', '#ffffff', '#ffffff', '#ff0000', '#ffffff', '#ffffff', '#ffffff', '#ffffff', '#ffffff', '#ffffff', '#ffffff', '#ffffff', '#ffffff', '#ffffff', '#ffffff', '#ffffff', '#ffffff', '#ffffff', '#ffffff', '#ffffff', '#ffffff', '#ffffff']);
  assert.deepEqual(boxOf(measure({ width: 5, height: 5, data, mode: 'white', tolerance: 0, padding: 2 })),
    { left: 0, top: 0, width: 4, height: 4 });
  assert.deepEqual(boxOf(measure({ width: 5, height: 5, data, mode: 'white', tolerance: 0, padding: 0 })),
    { left: 1, top: 1, width: 1, height: 1 });
  assert.deepEqual(plain(C.padBox({ left: 0, top: 0, right: 1, bottom: 1 }, 500, 3, 3)),
    { left: 0, top: 0, right: 3, bottom: 3, width: 3, height: 3 });
}

// ---- A crop copies exactly the selected window and keeps alpha.
{
  const data = buffer(['#010203', '#040506', '#070809', '#0a0b0c', '#0d0e0f', '#101112']);
  const out = C.crop({ width: 3, height: 2, data, box: { left: 1, top: 0, width: 2, height: 2 } });
  assert.equal(out.width, 2);
  assert.equal(out.height, 2);
  assert.deepEqual(pixels(out.data), ['#040506', '#070809', '#0d0e0f', '#101112']);
  const alphaData = buffer(['#11223344', '#55667788']);
  const one = C.crop({ width: 2, height: 1, data: alphaData, box: { left: 1, top: 0, width: 1, height: 1 } });
  assert.deepEqual(pixels(one.data), ['#55667788'], 'alpha survives the copy');
  assert.equal(failure(() => C.crop({ width: 2, height: 2, data: buffer(['#ffffff', '#ffffff', '#ffffff', '#ffffff']), box: { left: 1, top: 1, width: 2, height: 2 } })),
    'The crop box must fit inside the image.');
  assert.equal(failure(() => C.crop({ width: 2, height: 2, data: buffer(['#ffffff', '#ffffff', '#ffffff', '#ffffff']), box: { left: 0.5, top: 0, width: 1, height: 1 } })),
    'The crop box needs whole numbers for left, top, width and height.');
}

// ---- Refusals.
assert.equal(C.checkSize(4000, 4000), undefined, '16 megapixels is allowed');
assert.equal(failure(() => C.checkSize(5000, 4000)), 'That image is 20.0 megapixels; this tool accepts up to 16.');
assert.equal(failure(() => C.checkSize(0, 10)), 'Width and height must be whole numbers above zero.');
assert.equal(failure(() => C.checkSize(2.5, 10)), 'Width and height must be whole numbers above zero.');
assert.equal(message({ width: 2, height: 2, data: buffer(['#ffffff']), mode: 'white', tolerance: 0, padding: 0 }),
  'The image data does not match its width and height.');
assert.equal(message({ width: 2, height: 2, data: null, mode: 'white', tolerance: 0, padding: 0 }),
  'The image data does not match its width and height.');

// ---- An independent oracle: trim whole background rows and columns from each
// edge, which is a different walk from the per-pixel min/max in the page.
const oracleReference = (mode, data, colour) => {
  if (mode === 'transparent') return null;
  if (mode === 'white') return [255, 255, 255];
  if (mode === 'custom') return [colour.r, colour.g, colour.b];
  if (data[3] === 0) return null;
  return [data[0], data[1], data[2]];
};
const oracleEmpty = (data, index, reference, tolerance) => {
  const a = data[index + 3];
  if (a === 0) return true;
  if (reference === null) return a <= tolerance;
  return Math.abs(data[index] - reference[0]) <= tolerance &&
    Math.abs(data[index + 1] - reference[1]) <= tolerance &&
    Math.abs(data[index + 2] - reference[2]) <= tolerance;
};
const oracleBounds = (data, width, height, mode, tolerance, colour, padding) => {
  const reference = oracleReference(mode, data, colour || { r: 255, g: 255, b: 255 });
  const rowEmpty = (y) => {
    for (let x = 0; x < width; x += 1) if (!oracleEmpty(data, (y * width + x) * 4, reference, tolerance)) return false;
    return true;
  };
  const columnEmpty = (x) => {
    for (let y = 0; y < height; y += 1) if (!oracleEmpty(data, (y * width + x) * 4, reference, tolerance)) return false;
    return true;
  };
  let top = 0;
  while (top < height && rowEmpty(top)) top += 1;
  if (top === height) {
    return { box: { left: 0, top: 0, width, height }, empty: true, ink: 0 };
  }
  let bottom = height - 1;
  while (rowEmpty(bottom)) bottom -= 1;
  let left = 0;
  while (columnEmpty(left)) left += 1;
  let right = width - 1;
  while (columnEmpty(right)) right -= 1;
  let ink = 0;
  for (let y = top; y <= bottom; y += 1) {
    for (let x = left; x <= right; x += 1) if (!oracleEmpty(data, (y * width + x) * 4, reference, tolerance)) ink += 1;
  }
  const pad = (box) => ({
    left: Math.max(0, box.left - padding),
    top: Math.max(0, box.top - padding),
    right: Math.min(width, box.left + box.width + padding),
    bottom: Math.min(height, box.top + box.height + padding)
  });
  const trimmed = pad({ left, top, width: right + 1 - left, height: bottom + 1 - top });
  return { box: { left: trimmed.left, top: trimmed.top, width: trimmed.right - trimmed.left, height: trimmed.bottom - trimmed.top }, empty: false, ink };
};

const seeded = (() => {
  let state = 202612172245;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
})();
const pick = (limit) => Math.floor(seeded() * limit);
const clamp = (v) => Math.max(0, Math.min(255, v));
const hexOf = (rgb) => '#' + rgb.map((v) => v.toString(16).padStart(2, '0')).join('');

let colourTrials = 0;
for (let trial = 0; trial < 200; trial += 1) {
  const width = 1 + pick(20);
  const height = 1 + pick(16);
  const tolerance = pick(25);
  const background = [pick(256), pick(256), pick(256)];
  const mode = ['corner', 'white', 'custom'][trial % 3];
  const reference = mode === 'white' ? [255, 255, 255] : background;
  const hexes = [];
  let ink = 0;
  const total = width * height;
  for (let i = 0; i < total; i += 1) {
    if (seeded() < 0.22) {
      const rgb = [pick(256), pick(256), pick(256)];
      // Move one channel away from the nearest edge so clamping can never pull
      // the mark back inside the tolerance.
      const channel = pick(3);
      const offset = tolerance + 1 + pick(40);
      rgb[channel] = clamp(reference[channel] + (reference[channel] < 128 ? offset : -offset));
      hexes.push(hexOf(rgb));
    } else {
      hexes.push(hexOf([
        clamp(reference[0] + pick(tolerance + 1) - Math.floor(tolerance / 2)),
        clamp(reference[1] + pick(tolerance + 1) - Math.floor(tolerance / 2)),
        clamp(reference[2] + pick(tolerance + 1) - Math.floor(tolerance / 2))
      ]));
    }
  }
  const data = buffer(hexes);
  const padding = pick(4);
  const expected = oracleBounds(data, width, height, mode, tolerance, { r: background[0], g: background[1], b: background[2] }, padding);
  const actual = plain(C.measure({
    width, height, data, mode, tolerance, padding,
    colour: hexOf(background)
  }));
  assert.deepEqual(boxOf(actual), expected.box, 'colour trial ' + trial + ' box');
  assert.equal(actual.empty, expected.empty, 'colour trial ' + trial + ' empty');
  if (!expected.empty) {
    assert.equal(actual.content.ink, expected.ink, 'colour trial ' + trial + ' ink count');
  }
  colourTrials += 1;
}
assert.equal(colourTrials, 200);

let alphaTrials = 0;
for (let trial = 0; trial < 100; trial += 1) {
  const width = 1 + pick(14);
  const height = 1 + pick(12);
  const tolerance = pick(60);
  const total = width * height;
  const hexes = [];
  for (let i = 0; i < total; i += 1) {
    const alpha = seeded() < 0.5 ? 0 : pick(256);
    hexes.push(hexOf([pick(256), pick(256), pick(256)]) + alpha.toString(16).padStart(2, '0'));
  }
  const data = buffer(hexes);
  const padding = pick(3);
  const expected = oracleBounds(data, width, height, 'transparent', tolerance, null, padding);
  const actual = plain(C.measure({ width, height, data, mode: 'transparent', tolerance, padding, colour: '#ffffff' }));
  assert.deepEqual(boxOf(actual), expected.box, 'alpha trial ' + trial + ' box');
  assert.equal(actual.empty, expected.empty, 'alpha trial ' + trial + ' empty');
  if (!expected.empty) assert.equal(actual.content.ink, expected.ink, 'alpha trial ' + trial + ' ink count');
  alphaTrials += 1;
}
assert.equal(alphaTrials, 100);

// ---- The catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(record.name, 'Image Autocrop');
assert.equal(record.category, 'Image');
assert.equal(record.subcategory, 'General');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.method.length > 1500, 'method paragraph describes the behaviour');
for (const needle of ['16 megapixels', 'alpha', 'tolerance', 'largest per-channel difference', 'clamped', 'empty', 'deskew', 'PNG']) {
  assert.ok(record.method.includes(needle), 'method names ' + needle);
}
assert.equal(record.sources.length, 0, 'the arithmetic is bespoke, so no citation is invented');
assert.equal(record.testCases.length, 26);
assert.equal(record.testCases.filter((test) => test.kind === 'golden').length, 7);
assert.equal(record.testCases.filter((test) => test.kind === 'boundary').length, 7);
assert.equal(record.testCases.filter((test) => test.kind === 'validation').length, 12);
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are unique');
for (const tag of record.tags) assert.equal(tag, tag.toLowerCase(), 'tag is lowercase: ' + tag);
for (const tag of ['image', 'crop', 'autocrop', 'trim']) assert.ok(record.tags.includes(tag), 'tag present: ' + tag);

// ---- Catalog-wide uniqueness and the growth pins.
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
assert.equal(catalog.tools.length, 3090, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2828, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Image').length, 80, 'Image count');

// ---- Replay every catalog case.
let replayed = 0;
for (const testCase of record.testCases) {
  const input = testCase.input;
  const expected = testCase.expected;
  if (input.kind === 'measure') {
    const options = {
      width: input.width, height: input.height, data: buffer(input.pixels),
      mode: input.mode, tolerance: input.tolerance, padding: input.padding
    };
    if (expected.ok === false) {
      assert.equal(failure(() => C.measure(options)), expected.error, testCase.name);
    } else {
      const result = measure(options);
      assert.deepEqual(boxOf(result), expected.box, testCase.name + ': box');
      assert.deepEqual(removedOf(result), expected.removed, testCase.name + ': removed');
      assert.equal(result.empty, expected.empty, testCase.name + ': empty');
      assert.equal(result.kept, expected.kept, testCase.name + ': kept');
      assert.equal(result.trimmed, expected.trimmed, testCase.name + ': trimmed');
    }
  } else if (input.kind === 'crop') {
    const options = {
      width: input.width, height: input.height, data: buffer(input.pixels), box: input.box
    };
    if (expected.ok === false) {
      assert.equal(failure(() => C.crop(options)), expected.error, testCase.name);
    } else {
      const out = C.crop(options);
      assert.equal(out.width, expected.width, testCase.name + ': width');
      assert.equal(out.height, expected.height, testCase.name + ': height');
      assert.deepEqual(pixels(out.data), expected.pixels, testCase.name + ': pixels');
    }
  } else if (input.kind === 'parse') {
    const options = { mode: input.mode, tolerance: input.tolerance, padding: input.padding, colour: input.colour };
    if (expected.ok === false) {
      assert.equal(failure(() => C.options(options)), expected.error, testCase.name);
    } else {
      assert.deepEqual(plain(C.options(options)), {
        mode: expected.mode, tolerance: expected.tolerance, padding: expected.padding,
        colour: { r: expected.r, g: expected.g, b: expected.b }
      }, testCase.name);
    }
  } else {
    throw new Error('unknown case kind: ' + input.kind);
  }
  replayed += 1;
}
assert.equal(replayed, record.testCases.length);

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 10, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
for (const id of ['tolerance', 'padding', 'colour']) {
  assert.ok(new RegExp('<label[^>]*\\bfor="' + id + '"').test(html), 'control has a label: ' + id);
}
assert.ok(/id="file"[^>]*aria-label="[^"]+"/.test(html), 'the file input has an accessible name');
assert.ok(/aria-labelledby="modeLabel"/.test(html), 'the background group is labelled');
assert.ok(/aria-pressed="true"/.test(html) && /aria-pressed="false"/.test(html), 'the background buttons are toggle buttons');
assert.ok(/id="status"[^>]*role="status"[^>]*aria-live="polite"/.test(html), 'the status line is a live region');
assert.ok(/id="drop"[^>]*role="button"[^>]*tabindex="0"/.test(html), 'the drop zone is keyboard reachable');
assert.ok(/addEventListener\("keydown"/.test(html), 'the drop zone responds to the keyboard');
assert.ok(/<canvas id="preview" aria-label="[^"]+"/.test(html), 'the preview has an accessible name');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/max-width:900px/.test(html), 'the layout collapses on narrow screens');
assert.ok(/URL\.revokeObjectURL/.test(html), 'the download URL is released');
assert.ok(/toBlob\(/.test(html), 'the export is a PNG blob');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|<link[^>]*https?:|@import/.test(html), 'no foreign assets');
assert.ok(!/class="back"|&larr;/.test(html), 'the shell owns the back link');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('image autocrop: 200 colour and 100 alpha oracle trials, 26 catalog cases and the page contract pass');
