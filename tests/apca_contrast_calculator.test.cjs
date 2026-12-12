/* APCA contrast: the published 0.1.9 (SAPC-8, G-4g) constants against the
   reference implementation's outputs, luminance anchors, the soft black clamp,
   the polarity sign, the use-case levels, input parsing, the catalog replay and
   the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'apca-contrast-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* apca-core:start */';
const endMarker = '/* apca-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const A = vm.runInThisContext('(function(){\n' + core + '\nreturn APCA;\n})', { filename: 'apca-core.js' })();
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const close = (actual, expected, label, tolerance = 5e-3) => {
  assert.ok(Number.isFinite(actual), label + ': not finite');
  assert.ok(Math.abs(actual - expected) <= tolerance,
    label + ': expected ' + expected + ', got ' + actual);
};

// ---- The reference implementation's outputs (apca-w3 0.1.9, fetched from the
// W3 licensed repository). These are independent goldens, not values read back
// from this page.
const REFERENCE = [
  ['#000000', '#ffffff', 106.0407],
  ['#ffffff', '#000000', -107.8847],
  ['#767676', '#ffffff', 71.5724],
  ['#888888', '#ffffff', 63.0565],
  ['#aaaaaa', '#000000', -56.2411],
  ['#777777', '#ffffff', 71.1111],
  ['#ff0000', '#ffffff', 64.1262],
  ['#0000ff', '#ffffff', 85.8208],
  ['#ffff00', '#000000', -102.7110],
  ['#123456', '#fedcba', 81.3099],
  ['#1a1a1a', '#f5f5f5', 98.3033],
  ['#2563eb', '#ffffff', 74.8576],
  ['#b1b1b1', '#000000', -60.0999]
];
for (const [text, background, expected] of REFERENCE) {
  const got = A.contrast(A.parseColor(text, true).rgb, A.parseColor(background, false).rgb);
  close(got, expected, text + ' on ' + background, 1e-3);
}

// ---- Published anchors: black on white is Lc 106.04, white on black -107.88.
assert.equal(A.contrast([0, 0, 0], [255, 255, 255]).toFixed(2), '106.04', 'published black-on-white anchor');
assert.equal(A.contrast([255, 255, 255], [0, 0, 0]).toFixed(2), '-107.88', 'published white-on-black anchor');

// ---- Luminance anchors: white is 1, black is 0 before the soft clamp, and the
// channel order follows the published coefficients (green dominates).
close(A.luminance([255, 255, 255]), 1, 'white luminance', 2e-7);
close(A.luminance([0, 0, 0]), 0, 'black luminance', 1e-12);
close(A.luminance([0, 255, 0]), 0.7151522, 'green coefficient', 1e-9);
close(A.luminance([255, 0, 0]), 0.2126729, 'red coefficient', 1e-9);
close(A.luminance([0, 0, 255]), 0.072175, 'blue coefficient', 1e-9);

// ---- The 2.4 exponent is not the piecewise sRGB transfer function: mid grey
// must follow (128/255)^2.4 = 0.19125, not the sRGB branch's 0.21586.
close(A.luminance([128, 128, 128]), 0.19125268, 'mid grey uses the 2.4 exponent', 1e-7);

// ---- The soft black clamp lifts near-black values and the low clip returns 0
// for pairs that are visually identical.
assert.equal(A.contrast([0, 0, 0], [0, 0, 0]), 0, 'identical black is zero');
assert.equal(A.contrast([1, 1, 1], [0, 0, 0]), 0, 'near-black pair is below the low clip');
assert.equal(A.contrast([128, 128, 128], [138, 138, 138]), 0, 'close greys are below the low clip');
assert.ok(A.contrast([0, 0, 0], [2, 2, 2]) === 0, 'two very dark greys clip to zero');
assert.ok(A.contrast([2, 2, 2], [0, 0, 0]) === 0, 'the reversed dark pair also clips to zero');

// ---- Polarity: dark text on a light background is positive, light on dark is
// negative, and reversing the pair flips the sign (the magnitudes differ
// because the exponents differ by polarity, which is intentional in APCA).
for (const [text, background] of REFERENCE.slice(0, 6)) {
  const forward = A.contrast(A.parseColor(text, true).rgb, A.parseColor(background, false).rgb);
  const reversed = A.contrast(A.parseColor(background, true).rgb, A.parseColor(text, false).rgb);
  if (forward !== 0) {
    assert.equal(Math.sign(forward), -Math.sign(reversed), 'reversing polarity flips the sign: ' + text);
    assert.notEqual(reversed, 0, 'the reversed pair is also measurable: ' + text);
  }
}

// ---- Monotonicity: with a white background, darkening the text raises Lc.
let previous = 0;
for (let grey = 200; grey >= 120; grey -= 10) {
  const lc = A.contrast([grey, grey, grey], [255, 255, 255]);
  assert.ok(lc > 0, 'grey ' + grey + ' has measurable contrast');
  assert.ok(lc > previous, 'darker text raises Lc at grey ' + grey);
  previous = lc;
}

// ---- The published use-case levels are thresholds on the magnitude.
assert.equal(A.level(106.04), 'Preferred for body text');
assert.equal(A.level(-107.88), 'Preferred for body text');
assert.equal(A.level(90), 'Preferred for body text');
assert.equal(A.level(89.99), 'Minimum for body text');
assert.equal(A.level(-75), 'Minimum for body text');
assert.equal(A.level(74.99), 'Minimum for content text');
assert.equal(A.level(60), 'Minimum for content text');
assert.equal(A.level(59.99), 'Minimum for large or bold text');
assert.equal(A.level(45), 'Minimum for large or bold text');
assert.equal(A.level(44.99), 'Absolute minimum for spot text');
assert.equal(A.level(30), 'Absolute minimum for spot text');
assert.equal(A.level(29.99), 'Minimum for non-text elements');
assert.equal(A.level(15), 'Minimum for non-text elements');
assert.equal(A.level(14.99), 'Below the discernible minimum');
assert.equal(A.level(0), 'Below the discernible minimum');

// ---- Seeded sweep: every result is finite, inside the model's range, and has
// the same sign as the luminance order whenever it is non-zero.
function makeRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
const random = makeRandom(20261211);
let swept = 0;
let nonZero = 0;
for (let index = 0; index < 500; index += 1) {
  const text = [0, 1, 2].map(() => Math.floor(random() * 256));
  const background = [0, 1, 2].map(() => Math.floor(random() * 256));
  const yt = A.luminance(text), yb = A.luminance(background);
  const lc = A.contrast(text, background);
  assert.ok(Number.isFinite(lc), 'sweep result is finite');
  assert.ok(Math.abs(lc) <= 110, 'sweep result inside the Lc range: ' + lc);
  if (lc !== 0) {
    nonZero += 1;
    assert.equal(lc > 0, yb > yt, 'positive Lc means a lighter background: ' + lc);
  }
  swept += 1;
}
assert.ok(nonZero > 400, 'the sweep exercises real contrasts');

// ---- Input parsing: #rgb, #rrggbb, optional hash, rgb() with 0-255 channels.
assert.deepEqual(A.parseColor('#0aF', true).rgb, [0, 170, 255], 'three-digit hex expands');
assert.deepEqual(A.parseColor('3366cc', false).rgb, [51, 102, 204], 'the hash is optional');
assert.deepEqual(A.parseColor('#3366CC', true).rgb, [51, 102, 204], 'hex is case-insensitive');
assert.deepEqual(A.parseColor('rgb(12, 34, 56)', true).rgb, [12, 34, 56], 'rgb() parses');
assert.equal(A.parseColor('#3366CC', true).hex, '#3366cc', 'hex output is lowercase');
assert.equal(A.parseColor('#0aF', true).hex, '#00aaff', 'short hex expands on output');

const TEXT_BAD = 'Enter the text color as #rgb, #rrggbb or rgb(r, g, b).';
const BG_BAD = 'Enter the background color as #rgb, #rrggbb or rgb(r, g, b).';
const refuses = (value, isText, message) => assert.throws(() => A.parseColor(value, isText),
  (error) => error.message === message, 'refuses ' + JSON.stringify(value));
refuses('#12345', true, TEXT_BAD);
refuses('#GGGGGG', true, TEXT_BAD);
refuses('', true, TEXT_BAD);
refuses('   ', true, TEXT_BAD);
refuses('rgb(300, 0, 0)', false, BG_BAD);
refuses('rgb(1, 2)', false, BG_BAD);
refuses('hsl(0, 0%, 0%)', true, TEXT_BAD);
refuses('red', false, BG_BAD);

// ---- Catalog metadata.
assert.equal(record.name, 'APCA Contrast Calculator', 'name');
assert.equal(record.category, 'Design', 'Design category');
assert.equal(record.subcategory, 'Analysis & validation', 'analysis subcategory');
assert.equal(record.risk, 'low', 'risk stays low: the page only compares two colors');
assert.equal(record.maturity, 'draft', 'maturity is draft like the other new pages');
assert.equal(record.reviewedAt, null, 'not yet reviewed');
assert.equal(record.listed, true, 'listed');
assert.ok(record.description.includes('APCA') && record.description.includes('Lc'), 'description names the model and output');
assert.equal(record.sources.length, 2, 'two sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 80, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url.includes('apca-w3') && source.url.includes('src/apca-w3.js')), 'reference implementation source');
assert.ok(record.sources.some((source) => source.url.includes('APCA_in_a_Nutshell')), 'use-case range source');
assert.ok(/2\.4 exponent/.test(record.method), 'method states the 2.4 exponent');
assert.ok(/0\.2126729/.test(record.method) && /0\.7151522/.test(record.method) && /0\.0721750/.test(record.method), 'method states the coefficients');
assert.ok(/0\.022/.test(record.method) && /1\.414/.test(record.method), 'method states the soft black clamp');
assert.ok(/0\.56/.test(record.method) && /0\.65/.test(record.method), 'method states both polarity exponents');
assert.ok(/WCAG 3/.test(record.method) && /not a W3C Recommendation/.test(record.method), 'method states the WCAG 3 status');
assert.ok(record.method.length > 900, 'the method explains the formulas and limits');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
for (const alias of ['APCA Calculator', 'Perceptual Contrast Calculator']) {
  assert.ok(record.aliases.includes(alias), 'alias present: ' + alias);
}
assert.equal(catalog.tools.length, 2902, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2640, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Design').length, 73, 'Design count');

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
assert.equal(kinds('golden'), 6, 'six golden cases');
assert.equal(kinds('boundary'), 3, 'three boundary cases');
assert.equal(kinds('validation'), 4, 'four validation cases');
let replayed = 0;
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    const isText = testCase.input.text === undefined ? true : true;
    const message = testCase.expectedError;
    const value = message.startsWith('Enter the text') ? testCase.input.text : testCase.input.background;
    assert.throws(() => A.parseColor(value, message.startsWith('Enter the text')), (error) =>
      error.message === message, testCase.name);
    replayed += 1;
    continue;
  }
  const text = A.parseColor(testCase.input.text, true).rgb;
  const background = A.parseColor(testCase.input.background, false).rgb;
  const lc = A.contrast(text, background);
  const polarity = lc === 0 ? 'none' : (lc > 0 ? 'dark-on-light' : 'light-on-dark');
  close(lc, testCase.expected.lc, testCase.name + ' lc', 5e-3);
  assert.equal(polarity, testCase.expected.polarity, testCase.name + ' polarity');
  assert.equal(A.level(lc), testCase.expected.level, testCase.name + ' level');
  replayed += 3;
}

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 8, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label for="text">/.test(html) && /<label for="background">/.test(html), 'both colors have labels');
assert.ok(/<input type="color" id="text-pick"/.test(html) && /<input type="color" id="background-pick"/.test(html),
  'both colors have pickers');
assert.ok(/aria-label="Text color, hex or rgb"/.test(html) && /aria-label="Background color, hex or rgb"/.test(html),
  'both text inputs are labelled');
assert.ok(/aria-live="polite"/.test(html), 'the Lc result is announced');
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

console.log('apca contrast calculator: ' + REFERENCE.length + ' reference-implementation pairs, '
  + swept + ' seeded pairs (' + nonZero + ' non-zero), 15 level boundaries, ' + replayed
  + ' catalog fields replayed and the page contract pass');
