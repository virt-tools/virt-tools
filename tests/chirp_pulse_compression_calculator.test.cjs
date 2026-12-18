/* Chirp pulse compression: TB = B T against an independent oracle, the
   c/(2B) range resolution and its published 1.5 m / 100 MHz anchor, the
   compression ratio and 10 log10(BT) gain, the below-one refusal, a seeded
   sweep, catalog replay and the page's offline contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'chirp-pulse-compression-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* chirp-core:start */';
const endMarker = '/* chirp-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|fetch\(|localStorage|navigator\./.test(core),
  'the core stays free of DOM and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = ChirpCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const close = (actual, expected, label, tolerance = 1e-9) => {
  assert.ok(Number.isFinite(actual), label + ': not finite');
  assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)),
    label + ': expected ' + expected + ', got ' + actual);
};

// ---- The reference's own numbers, written as literals so the page has to
// agree with the published arithmetic rather than with a copy of itself.
const LIGHT = 299792458;
const oracle = (bandwidthMhz, durationUs) => {
  const product = bandwidthMhz * durationUs;
  return {
    timeBandwidth: product,
    compressionRatio: product,
    compressedWidthUs: 1 / bandwidthMhz,
    rangeResolutionM: LIGHT / (2 * bandwidthMhz * 1e6),
    plainResolutionM: LIGHT * durationUs * 1e-6 / 2,
    gainDb: 10 * Math.log10(product),
    chirpRateMhzPerUs: bandwidthMhz / durationUs,
  };
};

// The page's range resolution is the compressed pulse length times c/2, which
// the reference writes as c0/(2B) for intrapulse modulation.
close(C.rangeResolution(100), 1.49896229, '100 MHz resolves 1.49896229 m', 1e-12);
close(C.rangeResolution(100), LIGHT / (2 * 100 * 1e6), 'c/(2B) at 100 MHz', 1e-15);
assert.ok(Math.abs(C.rangeResolution(100) - 1.5) < 2e-3, 'the reference quotes 1.5 m at a 100 MHz bandwidth');
close(C.rangeResolution(10), 14.9896229, '10 MHz resolves 14.9896229 m', 1e-12);
close(C.rangeResolution(1), 149.896229, '1 MHz resolves 149.896229 m', 1e-12);
close(C.plainResolution(1), 149.896229, 'a 1 us plain pulse resolves the same 149.896 m', 1e-12);
close(C.compressedWidthUs(10), 0.1, 'a 10 MHz sweep compresses to 0.1 us', 1e-15);
close(C.gainDb(100), 20, 'a product of 100 is 20 dB', 1e-15);
close(C.gainDb(1000), 30, 'a product of 1000 is 30 dB', 1e-15);
close(C.gainDb(1), 0, 'a product of one is 0 dB', 1e-15);

// ---- The two relations that tie the outputs together across a grid.
for (const bandwidthMhz of [0.001, 0.01, 0.1, 1, 2.5, 10, 25, 100, 1000, 10000]) {
  for (const durationUs of [0.001, 0.01, 0.1, 1, 10, 100, 1000, 10000]) {
    const product = C.timeBandwidth(bandwidthMhz, durationUs);
    // Range resolution is c tau_c / 2 with tau_c = 1/B.
    close(C.rangeResolution(bandwidthMhz), LIGHT * (C.compressedWidthUs(bandwidthMhz) * 1e-6) / 2,
      'R = c tau/2 at B ' + bandwidthMhz, 1e-15);
    // The improvement over a plain pulse of the same duration is TB.
    close(C.plainResolution(durationUs) / C.rangeResolution(bandwidthMhz), product,
      'the plain-to-chirped ratio is TB at B ' + bandwidthMhz + ' T ' + durationUs, 1e-12);
  }
}

// ---- Whole solutions against the oracle.
const pairs = [
  [10, 10], [100, 10], [1, 100], [0.001, 10000], [10000, 0.001], [25, 4],
  [2.5, 40], [1000, 1000], [0.5, 2], [1, 1], [3, 7], [12.5, 0.4], [0.75, 100],
];
for (const [bandwidthMhz, durationUs] of pairs) {
  const result = C.solve({ bandwidth: String(bandwidthMhz), duration: String(durationUs) });
  const expected = oracle(bandwidthMhz, durationUs);
  for (const field of Object.keys(expected)) {
    close(result[field], expected[field], field + ' at ' + bandwidthMhz + ' MHz / ' + durationUs + ' us', 1e-12);
  }
  close(result.bandwidthHz, bandwidthMhz * 1e6, 'bandwidth in hertz', 1e-15);
  close(result.durationS, durationUs * 1e-6, 'duration in seconds', 1e-15);
  close(result.compressedWidthS, expected.compressedWidthUs * 1e-6, 'compressed width in seconds', 1e-15);
  close(result.chirpRateHzPerS, expected.chirpRateMhzPerUs * 1e12, 'chirp rate in hertz per second', 1e-12);
  // Every answer is internally consistent: TB is the ratio, the gain is its log.
  close(result.timeBandwidth, result.bandwidthMhz * result.durationUs, 'TB is B times T', 1e-15);
  close(result.compressionRatio, result.timeBandwidth, 'the compression ratio is TB', 1e-15);
  close(result.gainDb, 10 * Math.log10(result.timeBandwidth), 'the gain is 10 log10(TB)', 1e-15);
}

// A product of exactly one is the smallest compressible case and is accepted.
for (const [bandwidthMhz, durationUs] of [[1, 1], [0.5, 2], [100, 0.01], [0.001, 1000]]) {
  const result = C.solve({ bandwidth: String(bandwidthMhz), duration: String(durationUs) });
  assert.equal(result.timeBandwidth, 1, 'a product of one at ' + bandwidthMhz + ' MHz');
  close(result.gainDb, 0, 'no compression gain at a product of one', 1e-15);
}

// ---- The bandwidth ladder over one pulse length.
const rows = C.chart(10);
assert.equal(rows.length, 5, 'five ladder rows');
assert.deepEqual(Array.from(rows.map((row) => row.bandwidthMhz)), [0.1, 1, 10, 100, 1000], 'the ladder runs 0.1 to 1000 MHz');
for (const row of rows) {
  close(row.timeBandwidth, row.bandwidthMhz * 10, 'ladder TB at ' + row.bandwidthMhz, 1e-15);
  close(row.compressedWidthUs, 1 / row.bandwidthMhz, 'ladder compressed width at ' + row.bandwidthMhz, 1e-15);
  close(row.rangeResolutionM, LIGHT / (2 * row.bandwidthMhz * 1e6), 'ladder resolution at ' + row.bandwidthMhz, 1e-15);
  close(row.gainDb, 10 * Math.log10(row.bandwidthMhz * 10), 'ladder gain at ' + row.bandwidthMhz, 1e-12);
}
// A very short pulse leaves the low rungs below a product of one, where the
// page shows no gain rather than a negative one.
const shortRows = C.chart(0.001);
assert.equal(shortRows[0].gainDb, null, '0.1 MHz over 1 ns is not compressible');
assert.equal(shortRows[3].gainDb, null, '100 MHz over 1 ns is still below a product of one');
assert.equal(shortRows[4].gainDb, 0, '1000 MHz over 1 ns is exactly a product of one');
assert.equal(C.chart(1)[0].gainDb, null, '0.1 MHz over 1 us is below a product of one');
assert.ok(C.chart(1)[1].gainDb !== null, '1 MHz over 1 us is exactly compressible');

// ---- A seeded sweep of whole solutions.
function makeRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
const random = makeRandom(20261217);
const logUniform = (min, max) => min * (max / min) ** random();
let checked = 0;
let refused = 0;
for (let index = 0; index < 300; index += 1) {
  const bandwidthMhz = Math.round(logUniform(0.001, 10000) * 1e6) / 1e6;
  const durationUs = Math.round(logUniform(0.001, 10000) * 1e6) / 1e6;
  const input = { bandwidth: String(bandwidthMhz), duration: String(durationUs) };
  if (bandwidthMhz * durationUs < 1) {
    assert.throws(() => C.solve(input), (error) => /must reach 1 for the chirp to compress the pulse/.test(error.message), 'sweep refusal ' + index);
    refused += 1;
    continue;
  }
  const result = C.solve(input);
  const expected = oracle(bandwidthMhz, durationUs);
  for (const field of Object.keys(expected)) {
    close(result[field], expected[field], field + ' at sweep case ' + index, 1e-12);
  }
  checked += 1;
}
assert.ok(checked >= 150, 'the sweep solved most cases, got ' + checked);
assert.ok(refused >= 30, 'the sweep also exercised the below-one refusal, got ' + refused);

// ---- Boundaries and refusals by name.
const message = (input) => {
  try { C.solve(input); } catch (error) { return error.message; }
  return null;
};
assert.equal(C.solve({ bandwidth: '0.001', duration: '1000' }).timeBandwidth, 1, 'the lowest bandwidth is accepted');
assert.equal(C.solve({ bandwidth: '10000', duration: '0.001' }).timeBandwidth, 10, 'the highest bandwidth is accepted');
assert.equal(C.solve({ bandwidth: '10', duration: '0.1' }).timeBandwidth, 1, 'a short pulse is accepted once its product reaches one');
assert.equal(C.solve({ bandwidth: '10', duration: '10000' }).durationUs, 10000, 'the longest pulse is accepted');
assert.match(message({ bandwidth: '10', duration: '0.001' }), /must reach 1 for the chirp to compress the pulse/,
  'a short pulse below a product of one is refused rather than solved');
assert.equal(message({ bandwidth: '', duration: '10' }), C.MESSAGES.bandwidth, 'a blank bandwidth is refused');
assert.equal(message({ bandwidth: '0.0001', duration: '10' }), C.MESSAGES.bandwidth, 'a bandwidth below 0.001 MHz is refused');
assert.equal(message({ bandwidth: '10001', duration: '10' }), C.MESSAGES.bandwidth, 'a bandwidth above 10,000 MHz is refused');
assert.equal(message({ bandwidth: '10 MHz', duration: '10' }), C.MESSAGES.bandwidth, 'a unit inside the field is refused');
assert.equal(message({ bandwidth: 'wide', duration: '10' }), C.MESSAGES.bandwidth, 'a non-numeric bandwidth is refused');
assert.equal(message({ bandwidth: '10', duration: '' }), C.MESSAGES.duration, 'a blank duration is refused');
assert.equal(message({ bandwidth: '10', duration: '0' }), C.MESSAGES.duration, 'a zero duration is refused');
assert.equal(message({ bandwidth: '10', duration: '20000' }), C.MESSAGES.duration, 'a duration above 10,000 us is refused');
assert.equal(message({ bandwidth: '10', duration: '1,000' }), C.MESSAGES.duration, 'a thousands separator is refused');
assert.equal(message({ bandwidth: '10', duration: '0.01' }),
  C.MESSAGES.product.replace('{b}', '10').replace('{t}', '0.01').replace('{tb}', '0.1'),
  'a product below one is refused with its numbers');
assert.equal(message({ bandwidth: '0.001', duration: '0.001' }),
  C.MESSAGES.product.replace('{b}', '0.001').replace('{t}', '0.001').replace('{tb}', '0.000001'),
  'the smallest product is refused with its numbers');

// ---- Catalog replay.
let replayed = 0;
let cases = 0;
for (const testCase of record.testCases) {
  cases += 1;
  const run = () => C.solve(testCase.input);
  if (testCase.kind === 'validation') {
    assert.throws(run, (error) => error.message === testCase.expectedError, testCase.name);
    continue;
  }
  const result = run();
  for (const [field, expected] of Object.entries(testCase.expected)) {
    close(result[field], expected, testCase.name + ' ' + field, 1e-9);
    replayed += 1;
  }
}
assert.ok(cases >= 20, 'the catalog carries at least twenty cases');
assert.ok(replayed >= 90, 'the golden cases publish their fields');

// ---- Catalog metadata and the page contract.
assert.equal(record.name, 'Chirp Pulse Compression Calculator', 'name');
assert.equal(record.category, 'Communications Engineering', 'category');
assert.equal(record.subcategory, 'Estimation & calculation', 'subcategory');
assert.equal(record.risk, 'low', 'risk: arithmetic over the user\'s own waveform');
assert.equal(record.maturity, 'draft', 'maturity is draft');
assert.equal(record.reviewedAt, null, 'not yet reviewed');
assert.equal(record.listed, true, 'listed');
assert.ok(record.description.length > 100, 'description states the input and output');
assert.equal(record.sources.length, 2, 'two sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 80, 'source title is specific');
  assert.ok(source.url.startsWith('https://www.radartutorial.eu/'), 'the source is the verified reference page');
}
assert.ok(record.sources.some((source) => source.url.endsWith('/tx17.en.html')), 'the pulse compression source');
assert.ok(record.sources.some((source) => source.url.endsWith('/rb18.en.html')), 'the range resolution source');
assert.ok(/10 log10\(BT\)/.test(record.method), 'method states the gain');
assert.ok(/c \/ \(2B\)/.test(record.method), 'method states the resolution');
assert.ok(/299,792,458/.test(record.method), 'method states the speed of light');
assert.ok(/1\.49896229/.test(record.method), 'method states the 100 MHz anchor');
assert.ok(/below 1/.test(record.method), 'method states the below-one refusal');
assert.ok(record.method.length > 800, 'the method explains the arithmetic and its limits');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
for (const alias of ['LFM Pulse Compression Calculator', 'Chirp Radar Calculator', 'Time-Bandwidth Product Calculator']) {
  assert.ok(record.aliases.includes(alias), 'alias present: ' + alias);
}
assert.equal(catalog.tools.length, 3051, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2789, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Communications Engineering').length, 79, 'Communications Engineering count');

// ---- The slug, name and aliases are unique across every record.
const owners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!owners.has(folded)) owners.set(folded, new Set());
    owners.get(folded).add(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases)) {
  assert.deepEqual(Array.from(owners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}

const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 10, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
for (const id of ['bandwidth', 'duration']) {
  assert.ok(html.includes('<label for="' + id + '"'), 'control is labelled: ' + id);
}
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/@media \(max-width:600px\)/.test(html), 'the layout collapses on narrow screens');
assert.ok(/overflow-wrap:anywhere/.test(html), 'long values wrap');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import|<link[^>]+href="(?!\/assets\/style\.css)/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(!/\son[a-z]+="/i.test(html), 'no inline event handlers');

console.log('chirp: TB = B T, the 1.5 m / 100 MHz anchor, c/(2B) and the 10 log10(TB) gain over a 10 x 8 '
  + 'grid, ' + checked + ' seeded solutions, ' + refused + ' below-one refusals, '
  + replayed + ' catalog fields across ' + cases + ' cases replayed; page contract passes');
