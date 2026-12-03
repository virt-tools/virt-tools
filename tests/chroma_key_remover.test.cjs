/* Chroma key: BT.601 chroma distance, the alpha ramp, spill suppression and the
   apply loop against an independently written oracle, plus catalog replay and
   the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'chroma-key-remover';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* chroma-core:start */';
const endMarker = '/* chroma-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn ChromaKeyCore;\n})', { filename: 'chroma-core.js' })();

// ---- Independent oracle: BT.601 expressed as luma plus the 1.772/1.402 scale
// factors, with its own round-half-up helper and no shared code with the page.
// The two forms can land on opposite sides of an exact .5 chroma tie through
// floating-point noise, so the sweep skips those rare ties (a few per thousand).
const roundHalfUp = (x) => Math.floor(x + 0.5);
const rawOracle = (r, g, b) => {
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  return [128 + (b - y) / 1.772, 128 + (r - y) / 1.402];
};
const oracleChroma = (r, g, b) => rawOracle(r, g, b).map(roundHalfUp);
const rawPage = (r, g, b) => [128 - 0.168736 * r - 0.331264 * g + 0.5 * b, 128 + 0.5 * r - 0.418688 * g - 0.081312 * b];
const isHalfTie = (value) => Math.abs(value - Math.floor(value) - 0.5) < 1e-6;
const tie = (rgb, key) => [].concat(rawPage(...rgb), rawOracle(...rgb), rawPage(key[0], key[1], key[2]), rawOracle(key[0], key[1], key[2])).some(isHalfTie);
const oracleDistance = (r, g, b, key) => {
  const [cb, cr] = oracleChroma(r, g, b);
  const [kb, kr] = oracleChroma(key[0], key[1], key[2]);
  return Math.hypot(cb - kb, cr - kr);
};
const oracleChromaDirect = (r, g, b) => rawPage(r, g, b).map(roundHalfUp);
const oracleKeyPixelDirect = (rgb, alpha, key, tolerance, softness, spill) => {
  const [cb, cr] = oracleChromaDirect(rgb[0], rgb[1], rgb[2]);
  const [kb, kr] = oracleChromaDirect(key[0], key[1], key[2]);
  const factor = oracleFactor(Math.hypot(cb - kb, cr - kr), tolerance, softness);
  const a = roundHalfUp(alpha * factor);
  if (a <= 0) return { rgb: [0, 0, 0], alpha: 0 };
  const out = spill > 0 ? oracleSpill(rgb, key, spill) : rgb.slice();
  return { rgb: out, alpha: Math.max(1, Math.min(255, a)) };
};
const oracleFactor = (d, tolerance, softness) => {
  if (d <= tolerance) return 0;
  if (softness === 0 || d >= tolerance + softness) return 1;
  return (d - tolerance) / softness;
};
const oracleSpill = (rgb, key, spill) => {
  const out = rgb.slice();
  let dom;
  if (key[0] >= key[1] && key[0] >= key[2]) dom = 0;
  else if (key[1] >= key[2]) dom = 1;
  else dom = 2;
  const others = [0, 1, 2].filter((i) => i !== dom);
  const limit = (out[others[0]] + out[others[1]]) / 2;
  if (out[dom] > limit) out[dom] = roundHalfUp(limit + (out[dom] - limit) * (1 - spill / 100));
  return out;
};
const oracleKeyPixel = (rgb, alpha, key, tolerance, softness, spill) => {
  const factor = oracleFactor(oracleDistance(rgb[0], rgb[1], rgb[2], key), tolerance, softness);
  const a = roundHalfUp(alpha * factor);
  if (a <= 0) return { rgb: [0, 0, 0], alpha: 0 };
  const out = spill > 0 ? oracleSpill(rgb, key, spill) : rgb.slice();
  return { rgb: out, alpha: Math.max(1, Math.min(255, a)) };
};

const hexToRgb = (text) => {
  const n = parseInt(text.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const rgbToHex = (rgb) => '#' + rgb.map((v) => v.toString(16).padStart(2, '0')).join('');
const keyOf = (text) => {
  const rgb = hexToRgb(text);
  return { r: rgb[0], g: rgb[1], b: rgb[2] };
};
function buffer(width, height, hexes, alphas) {
  const data = new Uint8ClampedArray(width * height * 4);
  hexes.forEach((value, index) => {
    const [r, g, b] = hexToRgb(value);
    data[index * 4] = r;
    data[index * 4 + 1] = g;
    data[index * 4 + 2] = b;
    data[index * 4 + 3] = alphas ? alphas[index] : 255;
  });
  return data;
}

const KEY = keyOf('#00b140');
const GREEN = keyOf('#00b140');

// ---- Exported contract.
assert.equal(C.MAX_TOLERANCE, 180);
assert.equal(C.MAX_SOFTNESS, 90);
assert.equal(C.MAX_SPILL, 100);
assert.deepEqual(C.hex('#00b140'), { r: 0, g: 177, b: 64 });
assert.deepEqual(C.hex('00B140'), { r: 0, g: 177, b: 64 });
assert.deepEqual(C.hex('  #0f4bd8  '), { r: 15, g: 75, b: 216 });
for (const bad of ['#00b14', '00b1400', 'green', '', null, undefined, '#gggggg', 'rgb(0,177,64)']) {
  assert.equal(C.hex(bad), null, 'hex accepts only six digits: ' + String(bad));
}
assert.equal(C.toHex({ r: 0, g: 177, b: 64 }), '#00b140');
assert.equal(C.toHex({ r: 0, g: 0, b: 0 }), '#000000');
assert.equal(C.toHex({ r: 300, g: -20, b: 12.6 }), '#ff000d', 'toHex clamps and rounds');
assert.deepEqual(C.chroma(0, 177, 64), { cb: 101, cr: 49 });
assert.deepEqual(C.chroma(255, 255, 255), { cb: 128, cr: 128 });
assert.ok(Math.abs(C.distance(128, 128, 128, KEY) - 83.486526) < 1e-5);
assert.equal(C.distance(0, 177, 64, KEY), 0);
assert.equal(C.distanceSquared(0, 177, 64, KEY), 0);

// ---- Luminance is ignored: a dark and a light tint of the backdrop share a
// chroma point closely enough that one tolerance clears both.
{
  const dark = C.distance(0, 106, 38, KEY);
  const light = C.distance(0, 177, 64, KEY);
  assert.ok(dark > 30 && dark < 36, 'the shadowed green sits about 34 units away: ' + dark);
  assert.equal(light, 0);
  assert.equal(C.factorFor(dark, 40, 20), 0, 'the tolerance the lit backdrop needs also clears its shadow');
}

// ---- The alpha ramp.
assert.equal(C.factorFor(10, 10, 20), 0, 'at the tolerance the pixel is cleared');
assert.ok(C.factorFor(10.0001, 10, 20) > 0 && C.factorFor(10.0001, 10, 20) < 1e-4, 'just past the tolerance the ramp begins');
assert.equal(C.factorFor(20, 10, 10), 1, 'at tolerance plus softness the pixel is kept');
assert.equal(C.factorFor(15, 10, 10), 0.5, 'the ramp is linear');
assert.equal(C.factorFor(11, 10, 0), 1, 'no softness gives a hard edge');
assert.equal(C.factorFor(9, 10, 0), 0);
assert.equal(C.factorFor(0, 0, 0), 0, 'an exact key colour is always cleared');
assert.equal(C.share(1, 4), 25);
assert.equal(C.share(1, 3), 33.3);
assert.equal(C.share(0, 0), 0);

// ---- Settings validation keeps whole numbers inside their ranges.
assert.deepEqual(C.parseSettings('40', '20', '0'), { tolerance: 40, softness: 20, spill: 0 });
assert.deepEqual(C.parseSettings(0, 0, 0), { tolerance: 0, softness: 0, spill: 0 });
assert.deepEqual(C.parseSettings('180', '90', '100'), { tolerance: 180, softness: 90, spill: 100 });
assert.deepEqual(C.parseSettings(' 40 ', ' 20 ', ' 5 '), { tolerance: 40, softness: 20, spill: 5 });
for (const [args, message] of [
  [['-1', '20', '0'], 'Tolerance must be a whole number from 0 to 180.'],
  [['181', '20', '0'], 'Tolerance must be a whole number from 0 to 180.'],
  [['40.5', '20', '0'], 'Tolerance must be a whole number from 0 to 180.'],
  [['forty', '20', '0'], 'Tolerance must be a whole number from 0 to 180.'],
  [['', '20', '0'], 'Tolerance must be a whole number from 0 to 180.'],
  [['40', '-1', '0'], 'Softness must be a whole number from 0 to 90.'],
  [['40', '91', '0'], 'Softness must be a whole number from 0 to 90.'],
  [['40', '20', '101'], 'Spill suppression must be a whole number from 0 to 100.'],
  [['40', '20', 'half'], 'Spill suppression must be a whole number from 0 to 100.'],
]) {
  assert.throws(() => C.parseSettings(...args), (error) => error.message === message, 'message for ' + args.join('/'));
}

// ---- Pixel behaviour.
{
  const cleared = C.keyPixel(0, 177, 64, 255, GREEN, 40, 20, 0);
  assert.deepEqual(cleared, { r: 0, g: 0, b: 0, a: 0 });
  const kept = C.keyPixel(128, 128, 128, 255, GREEN, 40, 20, 0);
  assert.deepEqual(kept, { r: 128, g: 128, b: 128, a: 255 });
  const half = C.keyPixel(0, 114, 21, 255, GREEN, 20, 20, 0);
  assert.deepEqual(half, { r: 0, g: 114, b: 21, a: 128 });
  const sourceAlpha = C.keyPixel(47, 111, 125, 128, GREEN, 40, 20, 0);
  assert.deepEqual(sourceAlpha, { r: 47, g: 111, b: 125, a: 128 }, 'a kept pixel keeps its own alpha');
  const spill = C.keyPixel(102, 170, 119, 255, GREEN, 40, 20, 100);
  assert.deepEqual(spill, { r: 102, g: 111, b: 119, a: 136 });
  const noSpill = C.keyPixel(102, 170, 119, 255, GREEN, 40, 20, 0);
  assert.deepEqual(noSpill, { r: 102, g: 170, b: 119, a: 136 });
  const partialSpill = C.keyPixel(102, 170, 119, 255, GREEN, 40, 20, 50);
  assert.equal(partialSpill.g, 140, 'half spill moves green halfway to the mean');
  assert.equal(partialSpill.r, 102);
  assert.equal(partialSpill.b, 119);
  const blue = C.keyPixel(16, 80, 224, 255, keyOf('#0f4bd8'), 30, 20, 0);
  assert.deepEqual(blue, { r: 0, g: 0, b: 0, a: 0 });
  const neutral = C.keyPixel(120, 120, 120, 255, keyOf('#ffffff'), 20, 10, 0);
  assert.deepEqual(neutral, { r: 0, g: 0, b: 0, a: 0 }, 'a neutral key removes every neutral tone');
}

// ---- apply() writes the pixels and counts them.
{
  const hexes = ['#00b140', '#808080', '#66aa77', '#2f6f7d'];
  const data = buffer(2, 2, hexes);
  const stats = C.apply(data, GREEN, 40, 20, 0);
  assert.deepEqual(stats, { total: 4, cleared: 1, partial: 1, kept: 2 });
  assert.equal(rgbToHex([data[0], data[1], data[2]]), '#000000', 'a cleared pixel loses its colour');
  assert.equal(data[3], 0);
  assert.equal(rgbToHex([data[4], data[5], data[6]]), '#808080');
  assert.equal(data[7], 255);
  assert.equal(data[11], 136, 'the soft edge keeps a partial alpha');
  assert.equal(rgbToHex([data[12], data[13], data[14]]), '#2f6f7d');
  const transparent = buffer(1, 1, ['#00b140'], [0]);
  assert.deepEqual(C.apply(transparent, GREEN, 40, 20, 0), { total: 1, cleared: 1, partial: 0, kept: 0 },
    'an already transparent pixel stays cleared');
}

// ---- Seeded sweep against the oracle.
const seeded = (() => {
  let state = 202612011830;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
})();
let pixelTrials = 0;
let skippedTies = 0;
for (let trial = 0; trial < 4200; trial += 1) {
  const r = Math.floor(seeded() * 256);
  const g = Math.floor(seeded() * 256);
  const b = Math.floor(seeded() * 256);
  const alpha = Math.floor(seeded() * 256);
  const key = { r: Math.floor(seeded() * 256), g: Math.floor(seeded() * 256), b: Math.floor(seeded() * 256) };
  const tolerance = Math.floor(seeded() * 181);
  const softness = Math.floor(seeded() * 91);
  const spill = Math.floor(seeded() * 101);
  if (tie([r, g, b], [key.r, key.g, key.b])) { skippedTies += 1; continue; }
  assert.deepEqual(C.chroma(r, g, b), { cb: oracleChroma(r, g, b)[0], cr: oracleChroma(r, g, b)[1] }, 'chroma at trial ' + trial);
  const actual = C.keyPixel(r, g, b, alpha, key, tolerance, softness, spill);
  const expected = oracleKeyPixel([r, g, b], alpha, [key.r, key.g, key.b], tolerance, softness, spill);
  assert.deepEqual([actual.r, actual.g, actual.b, actual.a], [expected.rgb[0], expected.rgb[1], expected.rgb[2], expected.alpha],
    'pixel mismatch at trial ' + trial);
  pixelTrials += 1;
}
assert.ok(pixelTrials >= 4000, 'the pixel sweep ran: ' + pixelTrials);
assert.ok(skippedTies < 200, 'only a few exact half-chroma ties were skipped: ' + skippedTies);

let bufferTrials = 0;
for (let trial = 0; trial < 120; trial += 1) {
  const width = 2 + Math.floor(seeded() * 5);
  const height = 2 + Math.floor(seeded() * 5);
  const hexes = [];
  const alphas = [];
  for (let i = 0; i < width * height; i += 1) {
    hexes.push(rgbToHex([Math.floor(seeded() * 256), Math.floor(seeded() * 256), Math.floor(seeded() * 256)]));
    alphas.push(255);
  }
  const key = { r: Math.floor(seeded() * 256), g: Math.floor(seeded() * 256), b: Math.floor(seeded() * 256) };
  const tolerance = Math.floor(seeded() * 181);
  const softness = Math.floor(seeded() * 91);
  const spill = Math.floor(seeded() * 101);
  const data = buffer(width, height, hexes, alphas);
  const source = new Uint8ClampedArray(data);
  const stats = C.apply(data, key, tolerance, softness, spill);
  let cleared = 0, partial = 0, kept = 0;
  for (let i = 0; i < data.length; i += 4) {
    const expected = oracleKeyPixelDirect([source[i], source[i + 1], source[i + 2]], source[i + 3],
      [key.r, key.g, key.b], tolerance, softness, spill);
    assert.equal(rgbToHex([data[i], data[i + 1], data[i + 2]]), rgbToHex(expected.rgb), 'buffer rgb at trial ' + trial);
    assert.equal(data[i + 3], expected.alpha, 'buffer alpha at trial ' + trial);
    if (data[i + 3] === 0) {
      cleared += 1;
      assert.equal(rgbToHex([data[i], data[i + 1], data[i + 2]]), '#000000', 'cleared pixels carry no colour');
    } else if (data[i + 3] === 255) kept += 1;
    else partial += 1;
  }
  assert.deepEqual(stats, { total: width * height, cleared, partial, kept }, 'stats at trial ' + trial);
  assert.equal(stats.cleared + stats.partial + stats.kept, stats.total);
  bufferTrials += 1;
}
assert.equal(bufferTrials, 120, 'the buffer sweep ran');

// ---- The catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(record.name, 'Chroma Key Background Remover');
assert.equal(record.category, 'Image');
assert.equal(record.subcategory, 'General');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.method.length > 1500, 'method paragraph describes the behaviour');
for (const needle of ['BT.601', 'tolerance', 'softness', 'Spill suppression', '16 megapixels', 'toBlob', 'EXIF']) {
  assert.ok(record.method.includes(needle), 'method names ' + needle);
}
assert.equal(record.sources.length, 2);
for (const source of record.sources) {
  assert.ok(/^https:\/\//.test(source.url), 'source URL is https');
  assert.ok(source.title.length > 60, 'source title is specific');
}
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are unique');
for (const tag of record.tags) assert.equal(tag, tag.toLowerCase(), 'tags are lowercase');
for (const tag of ['image', 'background', 'transparency', 'chroma-key', 'png']) {
  assert.ok(record.tags.includes(tag), 'tag present: ' + tag);
}
assert.equal(record.testCases.length, 23);
assert.equal(record.testCases.filter((test) => test.kind === 'golden').length, 11);
assert.equal(record.testCases.filter((test) => test.kind === 'boundary').length, 6);
assert.equal(record.testCases.filter((test) => test.kind === 'validation').length, 6);
assert.equal(new Set(record.testCases.map((test) => test.name)).size, record.testCases.length, 'case names are unique');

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
assert.equal(catalog.tools.length, 2668, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2407, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Image').length, 64, 'Image count');

// ---- Replay every catalog case.
let replayed = 0;
for (const testCase of record.testCases) {
  const input = testCase.input;
  const expected = testCase.expected;
  if (input.kind === 'pixel') {
    const data = buffer(1, 1, [input.rgb], [input.alpha]);
    C.apply(data, keyOf(input.key), input.tolerance, input.softness, input.spill);
    assert.equal(rgbToHex([data[0], data[1], data[2]]), expected.rgb, testCase.name);
    assert.equal(data[3], expected.alpha, testCase.name);
  } else if (input.kind === 'distance') {
    const rgb = hexToRgb(input.rgb);
    const key = hexToRgb(input.key);
    assert.ok(Math.abs(C.distance(rgb[0], rgb[1], rgb[2], { r: key[0], g: key[1], b: key[2] }) - expected.distance) < 1e-6, testCase.name);
  } else if (input.kind === 'settings') {
    assert.throws(() => C.parseSettings(input.tolerance, input.softness, input.spill),
      (error) => error.message === testCase.expectedError, testCase.name);
  } else if (input.kind === 'hex') {
    assert.equal(C.hex(input.text), expected.color, testCase.name);
  } else {
    throw new Error('unknown case kind: ' + input.kind);
  }
  replayed += 1;
}
assert.equal(replayed, record.testCases.length);

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 12, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
for (const id of ['key', 'tolerance', 'softness', 'spill', 'file', 'matte']) {
  const labelled = new RegExp('<label[^>]*\\bfor="' + id + '"').test(html) || /aria-label/.test(html);
  assert.ok(labelled, 'control has an accessible name: ' + id);
}
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="status"/.test(html), 'the status line is a live region');
assert.ok(/aria-describedby="stage-hint"/.test(html), 'the canvas points at its hint');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/type="number"/.test(html) && /inputmode="numeric"/.test(html), 'numeric settings are plain number inputs');
assert.ok(/accept="image\/\*"/.test(html), 'the file picker is limited to images');
assert.ok(/createPattern/.test(html) && /putImageData/.test(html), 'the preview draws the result itself');
assert.ok(/getImageData\(/.test(html), 'the source pixels are read locally');
assert.ok(/ChromaKeyCore\.toHex/.test(html) && /pointerevents|sampleKey/.test(html), 'clicking the preview samples the key colour');
assert.ok(/URL\.revokeObjectURL/.test(html), 'the download URL is released');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/class="back"|&larr;/.test(html), 'the shell owns the back link');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('chroma key: 4,000 oracle-checked pixels, 120 buffers, 23 catalog cases and the page contract pass');
