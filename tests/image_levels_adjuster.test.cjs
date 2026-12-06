/* Image levels: per-channel curve, auto-range order statistics, catalog replay
   and the page contract. Independent oracles share no code with the page. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'image-levels-adjuster';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* levels-core:start */';
const endMarker = '/* levels-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = LevelsCore;', sandbox);
const C = sandbox.module.exports;

const hex = (r, g, b) => '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
const pixels = (data, count) => Array.from({ length: count }, (_, i) => hex(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]));
function buffer(hexes, alpha = 255) {
  const data = new Uint8ClampedArray(hexes.length * 4);
  hexes.forEach((value, index) => {
    const n = parseInt(value.slice(1), 16);
    data[index * 4] = (n >> 16) & 255;
    data[index * 4 + 1] = (n >> 8) & 255;
    data[index * 4 + 2] = n & 255;
    data[index * 4 + 3] = alpha;
  });
  return data;
}
// Round-half-up without Math.round, so the oracle does not lean on the page's helper.
const roundHalfUp = (x) => Math.floor(x + 0.5);
// Cross-realm safe copies of the core's plain objects.
const parsedOf = (p) => (p ? { black: p.black, white: p.white, gamma: p.gamma } : null);
const rangeOf = (r) => (r ? { black: r.black, white: r.white, flat: r.flat } : null);

// ---- Oracles, written from the definitions, not from the page code.
// Linear stretch solved with integers: floor(255*(v-b)/(w-b) + 1/2).
function oracleLinear(v, b, w) {
  if (v <= b) return 0;
  if (v >= w) return 255;
  return Math.floor((510 * (v - b) + (w - b)) / (2 * (w - b)));
}
function oracleSqrt(v, b, w) {
  if (v <= b) return 0;
  if (v >= w) return 255;
  return roundHalfUp(255 * Math.sqrt((v - b) / (w - b)));
}
function oracleSquare(v, b, w) {
  if (v <= b) return 0;
  if (v >= w) return 255;
  const t = (v - b) / (w - b);
  return roundHalfUp(255 * t * t);
}
// Auto levels as order statistics: the value just inside the clip budget.
function oracleAuto(values, clip) {
  const total = values.length;
  const budget = Math.floor(total * clip / 100);
  const sorted = values.slice().sort((a, b) => a - b);
  const black = sorted[budget];
  const white = sorted[total - 1 - budget];
  if (!(white > black)) return { black: 0, white: 255, flat: true };
  return { black, white, flat: false };
}
const countsFrom = (values) => {
  const counts = new Array(256).fill(0);
  values.forEach((v) => { counts[v] += 1; });
  return counts;
};

// ---- Constants and the parse contract.
assert.equal(C.MIN_GAMMA, 0.1);
assert.equal(C.MAX_GAMMA, 10);
assert.equal(C.MAX_CLIP, 5);
assert.deepEqual(parsedOf(C.parseLevels('0', '255', '1')), { black: 0, white: 255, gamma: 1 });
assert.deepEqual(parsedOf(C.parseLevels('16', '240', '2')), { black: 16, white: 240, gamma: 2 });
assert.deepEqual(parsedOf(C.parseLevels(' 12 ', ' 200 ', ' 1.5 ')), { black: 12, white: 200, gamma: 1.5 });
assert.deepEqual(parsedOf(C.parseLevels('0', '1', '0.1')), { black: 0, white: 1, gamma: 0.1 });
assert.deepEqual(parsedOf(C.parseLevels('254', '255', '10')), { black: 254, white: 255, gamma: 10 });
for (const bad of [
  ['', '255', '1'], ['0', '', '1'], ['0', '255', ''], ['255', '255', '1'], ['0', '0', '1'],
  ['100', '100', '1'], ['200', '100', '1'], ['0', '255', '0.09'], ['0', '255', '10.01'],
  ['0', '255', '1.234'], ['0', '255', '1e2'], ['0', '255', 'abc'], ['12.5', '200', '1'],
  ['-1', '200', '1'], ['1,000', '2000', '1'], ['0', '256', '1'], ['0x10', '200', '1'],
  ['+5', '200', '1'], [null, '255', '1'], [undefined, '255', '1']
]) {
  assert.equal(C.parseLevels(...bad), null, 'refuses ' + JSON.stringify(bad));
}

// ---- The identity LUT is exact for all 256 values.
const identity = C.buildLut(0, 255, 1);
for (let v = 0; v < 256; v += 1) assert.equal(identity[v], v, 'identity at ' + v);

// ---- Linear gamma matches the integer oracle at every point for 64 point pairs.
let linearChecks = 0;
for (let b = 0; b < 255; b += 17) {
  for (let w = b + 1; w <= 255; w += 23) {
    for (let v = 0; v < 256; v += 1) {
      assert.equal(C.mapValue(v, b, w, 1), oracleLinear(v, b, w), `linear ${v} ${b} ${w}`);
      linearChecks += 1;
    }
  }
}
assert.ok(linearChecks > 2000, 'the linear sweep is broad');

// ---- gamma 2 and 0.5 match the sqrt / square oracles, and the direction holds
// for a continuum of gamma values.
const gammas = [0.1, 0.25, 0.5, 0.8, 1, 1.2, 1.5, 2, 3.3, 5, 7.5, 10];
for (const gamma of gammas) {
  const lut = C.buildLut(0, 255, gamma);
  let previous = -1;
  for (let v = 0; v < 256; v += 1) {
    assert.ok(lut[v] >= previous, `monotone at gamma ${gamma}, value ${v}`);
    previous = lut[v];
    assert.ok(Number.isInteger(lut[v]) && lut[v] >= 0 && lut[v] <= 255, 'in range');
  }
  assert.equal(lut[0], 0);
  assert.equal(lut[255], 255);
}
for (let v = 0; v < 256; v += 1) {
  assert.equal(C.mapValue(v, 0, 255, 2), oracleSqrt(v, 0, 255), 'sqrt at ' + v);
  assert.equal(C.mapValue(v, 0, 255, 0.5), oracleSquare(v, 0, 255), 'square at ' + v);
  const linear = oracleLinear(v, 0, 255);
  if (v > 0 && v < 255) {
    assert.ok(C.mapValue(v, 0, 255, 2) >= linear, 'gamma above 1 never darkens ' + v);
    assert.ok(C.mapValue(v, 0, 255, 0.5) <= linear, 'gamma below 1 never lightens ' + v);
  }
}
// A black point above the midtone clamps it.
assert.equal(C.mapValue(128, 200, 255, 1), 0);
assert.equal(C.mapValue(128, 0, 100, 1), 255);

// ---- applyLevels writes exactly the selected channels and preserves alpha.
// Expected images come from the sqrt oracle, never from the page's table.
const mapHex = (pix, b, w, chans) => {
  const n = parseInt(pix.slice(1), 16);
  const rgb = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  chans.forEach((c) => { rgb[c] = oracleSqrt(rgb[c], b, w); });
  return hex(rgb[0], rgb[1], rgb[2]);
};
{
  const sourceHexes = ['#4080c0', '#102030', '#ffffff'];
  const source = buffer(sourceHexes, 77);
  const before = new Uint8ClampedArray(source);
  const written = C.applyLevels(source, 'rgb', 16, 240, 2);
  assert.equal(written, 9, 'RGB writes three samples per pixel');
  assert.deepEqual(pixels(source, 3), sourceHexes.map((p) => mapHex(p, 16, 240, [0, 1, 2])));
  for (let i = 0; i < 3; i += 1) assert.equal(source[i * 4 + 3], 77, 'alpha untouched');
  for (const [mode, channel] of [['r', 0], ['g', 1], ['b', 2]]) {
    const copy = new Uint8ClampedArray(before);
    const count = C.applyLevels(copy, mode, 16, 240, 2);
    assert.equal(count, 3, mode + ' writes one sample per pixel');
    assert.deepEqual(pixels(copy, 3), sourceHexes.map((p) => mapHex(p, 16, 240, [channel])), mode + ' expected');
    for (let i = 0; i < 3; i += 1) {
      for (let c = 0; c < 3; c += 1) {
        if (c !== channel) assert.equal(copy[i * 4 + c], before[i * 4 + c], mode + ' left channel ' + c);
      }
    }
  }
  const lut = C.buildLut(16, 240, 2);
  for (let v = 0; v < 256; v += 1) assert.equal(lut[v], C.mapValue(v, 16, 240, 2));
}

// ---- histogram: RGB counts three samples per pixel, single modes one.
{
  const data = buffer(['#010203', '#0a0b0c']);
  const rgb = C.histogram(data, 'rgb');
  assert.equal(rgb.total, 6);
  assert.equal(rgb.counts[1], 1);
  assert.equal(rgb.counts[2], 1);
  assert.equal(rgb.counts[3], 1);
  const red = C.histogram(data, 'r');
  assert.equal(red.total, 2);
  assert.equal(red.counts[1], 1);
  assert.equal(red.counts[10], 1);
  assert.equal(red.counts[2], 0);
  const green = C.histogram(data, 'g');
  assert.equal(green.counts[2], 1);
  assert.equal(green.counts[11], 1);
  const blue = C.histogram(data, 'b');
  assert.equal(blue.counts[3], 1);
  assert.equal(blue.counts[12], 1);
}

// ---- autoRange matches the order-statistic oracle across a seeded sweep.
const seeded = (() => {
  let state = 202612050750;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
})();
let autoTrials = 0;
for (let trial = 0; trial < 300; trial += 1) {
  const total = 1 + Math.floor(seeded() * 600);
  const values = new Array(total);
  const spread = 1 + Math.floor(seeded() * 12);
  const base = Math.floor(seeded() * 200);
  for (let i = 0; i < total; i += 1) {
    values[i] = Math.max(0, Math.min(255, base + Math.floor(seeded() * spread * 8)));
  }
  const counts = countsFrom(values);
  const clip = [0, 0.01, 0.25, 0.5, 1, 2, 5][trial % 7];
  assert.deepEqual(rangeOf(C.autoRange(counts, total, clip)), oracleAuto(values, clip), 'auto trial ' + trial);
  autoTrials += 1;
}
assert.equal(autoTrials, 300);
assert.deepEqual(C.autoRange(new Array(256).fill(0.5), 0, 1), null, 'a zero total is refused');
assert.deepEqual(rangeOf(C.autoRange(countsFrom([5, 5, 5]), 3, 1)), { black: 0, white: 255, flat: true }, 'a single-value channel is flat');
assert.equal(C.autoRange(countsFrom([1]), 1, 6), null, 'a clip above 5 is refused');
assert.equal(C.autoRange(countsFrom([1]), 1, -1), null, 'a negative clip is refused');
assert.equal(C.autoRange(countsFrom([1]), 1, ''), null, 'a blank clip is refused');

// ---- clipStats counts the shares outside the points.
{
  const counts = countsFrom([0, 5, 5, 10, 200, 255, 255, 255]);
  const stats = C.clipStats(counts, 10, 200);
  assert.equal(stats.total, 8);
  assert.equal(stats.below, 3);
  assert.equal(stats.above, 3);
  assert.equal(stats.belowPct, 37.5);
  assert.equal(stats.abovePct, 37.5);
  const clean = C.clipStats(countsFrom([1]), 0, 255);
  assert.equal(clean.below + clean.above, 0);
}

// ---- The catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(record.name, 'Image Levels & Auto-Contrast');
assert.equal(record.category, 'Image');
assert.equal(record.subcategory, 'General');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.method.length > 1800, 'method paragraph describes the behaviour');
for (const needle of ['16 megapixels', '254', '255', 'gamma', 'lookup table', '1/gamma', 'histogram', 'order statistics', 'falls back', 'PNG']) {
  assert.ok(record.method.includes(needle), 'method names ' + needle);
}
assert.equal(record.sources.length, 1);
assert.ok(/^https:\/\//.test(record.sources[0].url), 'source URL is https');
assert.ok(/-level/.test(record.sources[0].title) && /-contrast-stretch/.test(record.sources[0].title), 'the level and stretch operators are cited');
assert.ok(record.sources[0].title.length > 100, 'source title is specific');
assert.equal(record.testCases.length, 30);
assert.equal(record.testCases.filter((test) => test.kind === 'golden').length, 8);
assert.equal(record.testCases.filter((test) => test.kind === 'boundary').length, 6);
assert.equal(record.testCases.filter((test) => test.kind === 'validation').length, 16);
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are unique');
for (const tag of record.tags) assert.equal(tag, tag.toLowerCase(), 'tag is lowercase: ' + tag);
for (const tag of ['image', 'photo', 'levels', 'gamma']) assert.ok(record.tags.includes(tag), 'tag present: ' + tag);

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
assert.equal(catalog.tools.length, 2759, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2498, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Image').length, 68, 'Image count');

// ---- Replay every catalog case.
let replayed = 0;
for (const testCase of record.testCases) {
  const input = testCase.input;
  const expected = testCase.expected;
  if (input.kind === 'parse') {
    const parsed = C.parseLevels(input.black, input.white, input.gamma);
    if (!expected.ok) {
      assert.equal(parsed, null, testCase.name);
    } else {
      assert.deepEqual(parsedOf(parsed), { black: expected.black, white: expected.white, gamma: expected.gamma }, testCase.name);
    }
  } else if (input.kind === 'apply') {
    const data = buffer(input.pixels);
    const written = C.applyLevels(data, input.mode, input.black, input.white, input.gamma);
    assert.deepEqual(pixels(data, input.pixels.length), expected.pixels, testCase.name);
    assert.equal(written, input.pixels.length * (input.mode === 'rgb' ? 3 : 1), testCase.name + ': samples written');
  } else if (input.kind === 'auto') {
    assert.deepEqual(rangeOf(C.autoRange(input.counts, input.total, input.clip)), expected, testCase.name);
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
for (const id of ['black', 'white', 'gamma', 'clip']) {
  assert.ok(new RegExp('<label[^>]*\\bfor="' + id + '"').test(html), 'control has a label: ' + id);
}
assert.ok(/id="file"[^>]*aria-label="[^"]+"/.test(html), 'the file input has an accessible name');
assert.ok(/aria-labelledby="channelLabel"/.test(html), 'the channel group is labelled');
assert.ok(/aria-pressed="(true|false)"/.test(html), 'the channel buttons are toggle buttons');
assert.ok(/id="status"[^>]*role="status"[^>]*aria-live="polite"/.test(html), 'the status line is a live region');
assert.ok(/id="drop"[^>]*role="button"[^>]*tabindex="0"/.test(html), 'the drop zone is keyboard reachable');
assert.ok(/addEventListener\("keydown"/.test(html), 'the drop zone responds to the keyboard');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/max-width:\s*900px/.test(html), 'the layout collapses on narrow screens');
assert.ok(/URL\.revokeObjectURL/.test(html), 'the download URL is released');
assert.ok(/toBlob\(/.test(html), 'the export is a PNG blob');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|<link[^>]*https?:|@import/.test(html), 'no foreign assets');
assert.ok(!/class="back"|&larr;/.test(html), 'the shell owns the back link');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('image levels: 300 auto-range oracles, 30 catalog cases and the page contract pass');
