/* Colour difference: the CIEDE2000 formula against all 34 published test
   pairs, CIE76 and the asymmetric CIE94, the sRGB-to-Lab conversion and its
   inverse, the catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'color-difference-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* color-diff-core:start */';
const endMarker = '/* color-diff-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn ColorDiff;\n})', { filename: 'color-diff-core.js' })();
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const close = (actual, expected, label, tolerance = 1e-4) => {
  assert.ok(Number.isFinite(actual), label + ': not finite');
  assert.ok(Math.abs(actual - expected) <= tolerance,
    label + ': expected ' + expected + ', got ' + actual);
};

// ---- The published CIEDE2000 test data (Sharma, Wu and Dalal, 2005): each
// row is L1 a1 b1 L2 a2 b2 and the expected difference, rounded to 4 places.
const PUBLISHED = `
50.0000 2.6772 -79.7751 50.0000 0.0000 -82.7485 2.0425
50.0000 3.1571 -77.2803 50.0000 0.0000 -82.7485 2.8615
50.0000 2.8361 -74.0200 50.0000 0.0000 -82.7485 3.4412
50.0000 -1.3802 -84.2814 50.0000 0.0000 -82.7485 1.0000
50.0000 -1.1848 -84.8006 50.0000 0.0000 -82.7485 1.0000
50.0000 -0.9009 -85.5211 50.0000 0.0000 -82.7485 1.0000
50.0000 0.0000 0.0000 50.0000 -1.0000 2.0000 2.3669
50.0000 -1.0000 2.0000 50.0000 0.0000 0.0000 2.3669
50.0000 2.4900 -0.0010 50.0000 -2.4900 0.0009 7.1792
50.0000 2.4900 -0.0010 50.0000 -2.4900 0.0010 7.1792
50.0000 2.4900 -0.0010 50.0000 -2.4900 0.0011 7.2195
50.0000 2.4900 -0.0010 50.0000 -2.4900 0.0012 7.2195
50.0000 -0.0010 2.4900 50.0000 0.0009 -2.4900 4.8045
50.0000 -0.0010 2.4900 50.0000 0.0010 -2.4900 4.8045
50.0000 -0.0010 2.4900 50.0000 0.0011 -2.4900 4.7461
50.0000 2.5000 0.0000 50.0000 0.0000 -2.5000 4.3065
50.0000 2.5000 0.0000 73.0000 25.0000 -18.0000 27.1492
50.0000 2.5000 0.0000 61.0000 -5.0000 29.0000 22.8977
50.0000 2.5000 0.0000 56.0000 -27.0000 -3.0000 31.9030
50.0000 2.5000 0.0000 58.0000 24.0000 15.0000 19.4535
50.0000 2.5000 0.0000 50.0000 3.1736 0.5854 1.0000
50.0000 2.5000 0.0000 50.0000 3.2972 0.0000 1.0000
50.0000 2.5000 0.0000 50.0000 1.8634 0.5757 1.0000
50.0000 2.5000 0.0000 50.0000 3.2592 0.3350 1.0000
60.2574 -34.0099 36.2677 60.4626 -34.1751 39.4387 1.2644
63.0109 -31.0961 -5.8663 62.8187 -29.7946 -4.0864 1.2630
61.2901 3.7196 -5.3901 61.4292 2.2480 -4.9620 1.8731
35.0831 -44.1164 3.7933 35.0232 -40.0716 1.5901 1.8645
22.7233 20.0904 -46.6940 23.0331 14.9730 -42.5619 2.0373
36.4612 47.8580 18.3852 36.2715 50.5065 21.2231 1.4146
90.8027 -2.0831 1.4410 91.1528 -1.6435 0.0447 1.4441
90.9257 -0.5406 -0.9208 88.6381 -0.8985 -0.7239 1.5381
6.7747 -0.2908 -2.4247 5.8714 -0.0985 -2.2286 0.6377
2.0776 0.0795 -1.1350 0.9033 -0.0636 -0.5514 0.9082
`.trim().split('\n').map((line) => line.trim().split(/\s+/).map(Number));

let worst = 0;
PUBLISHED.forEach((row, index) => {
  const got = C.deltaE2000([row[0], row[1], row[2]], [row[3], row[4], row[5]]);
  const error = Math.abs(got - row[6]);
  worst = Math.max(worst, error);
  // The published values are rounded to four decimals.
  assert.ok(error <= 5e-5, 'published pair ' + (index + 1) + ': expected ' + row[6] + ', got ' + got);
});

// ---- Symmetry and identity of CIEDE2000 over seeded random Lab values.
function makeRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
const random = makeRandom(20261202);
let symmetric = 0;
for (let index = 0; index < 400; index += 1) {
  const a = [random() * 100, random() * 320 - 160, random() * 320 - 160];
  const b = [random() * 100, random() * 320 - 160, random() * 320 - 160];
  const forward = C.deltaE2000(a, b);
  const backward = C.deltaE2000(b, a);
  assert.ok(forward >= 0 && Number.isFinite(forward), 'CIEDE2000 is finite and non-negative');
  close(forward, backward, 'CIEDE2000 is symmetric', 1e-9);
  close(C.deltaE2000(a, a), 0, 'identical colours are zero apart', 1e-12);
  close(C.deltaE76(a, b), C.deltaE76(b, a), 'CIE76 is symmetric', 1e-9);
  symmetric += 1;
}

// A hue pair that straddles the 0/360 wrap must stay continuous: a wrapped
// implementation would report a large difference instead of a tiny one.
const wrap = C.deltaE2000([50, 40, -0.0001], [50, 40, 0.0001]);
assert.ok(wrap < 0.01, 'hue wrap is continuous, got ' + wrap);

// ---- CIE94 is asymmetric: the reference colour sets the weighting.
assert.equal(C.deltaE94([50, 0, 0], [50, 10, 0]), 10, 'zero-chroma reference uses unit weights');
close(C.deltaE94([50, 10, 0], [50, 0, 0]), 10 / 1.45, 'the reversed pair divides by SC', 1e-12);
close(C.deltaE94([50, 20, 10], [50, 20, 10]), 0, 'CIE94 identity', 1e-12);

// ---- The sRGB conversion is anchored on white, black and the primaries.
const whiteLab = C.hexToLab([255, 255, 255]);
close(whiteLab[0], 100, 'white L', 1e-9);
close(whiteLab[1], 0, 'white a', 1e-9);
close(whiteLab[2], 0, 'white b', 1e-9);
const blackLab = C.hexToLab([0, 0, 0]);
close(blackLab[0], 0, 'black L', 1e-12);
close(blackLab[1], 0, 'black a', 1e-12);
close(blackLab[2], 0, 'black b', 1e-12);
const redLab = C.hexToLab([255, 0, 0]);
close(redLab[0], 53.2371, 'sRGB red L', 1e-3);
close(redLab[1], 80.0901, 'sRGB red a', 1e-3);
close(redLab[2], 67.2033, 'sRGB red b', 1e-3);

// Converting an in-gamut colour to Lab and back returns the same bytes, and a
// seeded sweep confirms the inverse over the cube.
let roundTrips = 0;
for (let index = 0; index < 300; index += 1) {
  const rgb = [Math.floor(random() * 256), Math.floor(random() * 256), Math.floor(random() * 256)];
  const back = C.labToRgb(C.hexToLab(rgb)).rgb;
  assert.deepEqual(back, rgb, 'Lab round trip for ' + rgb.join(','));
  roundTrips += 1;
}
assert.equal(C.labToRgb([50, 100, 100]).clipped, true, 'a Lab colour outside sRGB is flagged');

// ---- Hex and Lab input parsing.
assert.deepEqual(C.parseHex('#0aF'), [0, 170, 255], 'three-digit hex expands');
assert.deepEqual(C.parseHex('3366cc'), [51, 102, 204], 'the hash is optional');
assert.equal(C.parseHex('#12345'), null, 'five digits are refused');
assert.equal(C.parseHex('#GGGGGG'), null, 'non-hex characters are refused');
assert.deepEqual(C.parseLab('lab(50 2.6772 -79.7751)'), [50, 2.6772, -79.7751], 'space-separated Lab');
assert.deepEqual(C.parseLab('LAB(50, 2.6772, -79.7751)'), [50, 2.6772, -79.7751], 'commas and case are accepted');
assert.equal(C.parseLab('lab(101 0 0)'), null, 'L above 100 is refused');
assert.equal(C.parseLab('lab(-1 0 0)'), null, 'negative L is refused');
assert.equal(C.parseLab('lab(50 -201 0)'), null, 'a beyond -200 is refused');
assert.equal(C.parseLab('rgb(1 2 3)'), null, 'only hex and lab() are accepted');
const parsedLab = C.parseColor('lab(50 2.6772 -79.7751)');
assert.equal(parsedLab.source, 'lab', 'the source format is recorded');
assert.equal(parsedLab.clipped, true, 'the example Lab colour lies outside sRGB');
assert.equal(C.parseColor('#3366CC').hex, '#3366CC', 'hex colours keep their value');

// ---- Catalog metadata.
assert.equal(record.name, 'Color Difference (ΔE) Calculator', 'name');
assert.equal(record.category, 'Design', 'Design category');
assert.equal(record.subcategory, 'Analysis & validation', 'analysis subcategory');
assert.equal(record.risk, 'low', 'risk stays low: the page only compares two colours');
assert.equal(record.maturity, 'draft', 'maturity is draft like the other new pages');
assert.equal(record.reviewedAt, null, 'not yet reviewed');
assert.ok(record.description.length > 100, 'description states the three metrics and the inputs');
for (const metric of ['CIEDE2000', 'CIE94', 'CIE76']) {
  assert.ok(record.description.includes(metric), 'description names ' + metric);
}
assert.equal(record.sources.length, 2, 'two sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 80, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url.includes('gsharma/ciede2000')), 'Sharma CIEDE2000 source');
assert.ok(record.sources.some((source) => source.url.includes('css-color-4')), 'CSS Color 4 source');
assert.ok(/D65/.test(record.method) && /kL = kC = kH = 1/.test(record.method), 'method states the white point and weights');
assert.ok(record.method.length > 700, 'the method explains the formulas and limits');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
for (const alias of ['Delta E Calculator', 'CIEDE2000 Calculator']) {
  assert.ok(record.aliases.includes(alias), 'alias present: ' + alias);
}
assert.equal(catalog.tools.length, 2745, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2484, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Design').length, 67, 'Design count');

// ---- Slug, name and aliases are unique across every record.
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

// ---- Replay every catalog test case.
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(kinds('golden'), 5, 'five golden cases');
assert.equal(kinds('boundary'), 3, 'three boundary cases');
assert.equal(kinds('validation'), 3, 'three validation cases');
let replayed = 0;
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.throws(() => C.parseColor(testCase.input.reference), (error) =>
      error.message === testCase.expectedError, testCase.name);
    replayed += 1;
    continue;
  }
  const result = C.compare(testCase.input.reference, testCase.input.sample);
  for (const [metric, expected] of Object.entries(testCase.expected)) {
    close(result[metric], expected, testCase.name + ' ' + metric, 5e-5);
    replayed += 1;
  }
}

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 10, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label for="tolerance">/.test(html), 'the tolerance has a label');
assert.ok(/<input type="color" id="ref-picker"/.test(html) && /<input type="color" id="sample-picker"/.test(html),
  'both colours have a picker');
assert.ok(/aria-label="Reference color, hex or Lab"/.test(html), 'the reference text input is labelled');
assert.ok(/aria-label="Sample color, hex or Lab"/.test(html), 'the sample text input is labelled');
assert.ok(/<fieldset class="color-card">/.test(html), 'the two colours are grouped');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/@media \(max-width:460px\)/.test(html), 'the layout collapses on narrow screens');
assert.ok(/overflow-wrap:anywhere/.test(html), 'long values wrap');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import|<link[^>]+href="(?!\/assets\/style\.css)/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(!/\son[a-z]+="/i.test(html), 'no inline event handlers');

console.log('color difference calculator: 34 published CIEDE2000 pairs (worst error '
  + worst.toExponential(2) + '), ' + symmetric + ' symmetry checks, ' + roundTrips
  + ' Lab round trips, ' + replayed + ' catalog fields replayed and the page contract pass');
