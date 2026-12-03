/* ISO 226 equal-loudness contours: replays every catalog case, checks the
   published 40-phon anchors and the 1 kHz identity independently of the page,
   exercises the inverse solve, the validity warnings and the offline contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'equal-loudness-contour-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* eq-core:start */';
const endMarker = '/* eq-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|navigator\.|fetch\(|localStorage|XMLHttpRequest/.test(core),
  'the core stays free of DOM, storage and network access');

const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = EqCore;', sandbox);
const C = sandbox.module.exports;

const close = (actual, expected, label, tolerance) => {
  const limit = tolerance === undefined ? 1e-9 : tolerance;
  assert.ok(Math.abs(actual - expected) <= limit, `${label}: ${actual} != ${expected}`);
};

// ---- Published 40-phon contour anchors. These are the values reproduced by
// standard references for ISO 226:2003, not numbers read back from this page.
for (const [freq, spl] of [[20, 99.85], [100, 64.37], [250, 50.40], [500, 43.05],
  [1000, 40.01], [2000, 39.23], [4000, 36.65], [8000, 51.80], [12500, 51.49]]) {
  close(C.splForPhon(40, freq), spl, `40 phon anchor ${freq} Hz`, 0.02);
}

// ---- By definition a loudness level equals the 1 kHz reference level, so the
// 1 kHz row must reproduce its phon figure across the validated range.
for (let phon = 20; phon <= 90; phon += 10) {
  close(C.splForPhon(phon, 1000), phon, `1 kHz identity ${phon} phon`, 0.02);
}

// ---- The contour must rise with loudness level at every frequency.
for (const freq of [20, 63, 250, 1000, 4000, 10000]) {
  let previous = -Infinity;
  for (let phon = 20; phon <= 90; phon += 5) {
    const level = C.splForPhon(phon, freq);
    assert.ok(level > previous, `contour rises at ${freq} Hz from ${phon - 5} to ${phon} phon`);
    previous = level;
  }
}

// ---- The threshold is the equation's lower limit: at about 2.43 phon the
// first term vanishes and the contour sits at the tabulated threshold.
for (const freq of [20, 100, 1000, 3150, 12500]) {
  close(C.splForPhon(C.PHON_MIN, freq), C.thresholdAt(freq), `threshold limit ${freq} Hz`, 0.05);
}

// ---- The inverse solve must reproduce the forward contour.
for (const freq of [25, 200, 1000, 2500, 8000]) {
  for (const phon of [20, 35, 55, 75, 90]) {
    close(C.phonFromSpl(C.splForPhon(phon, freq), freq), phon, `inverse ${phon} phon ${freq} Hz`, 1e-6);
  }
}

// ---- Interpolation between tabulated bands is monotonic and bracketed.
const between = C.splForPhon(50, 3000);
assert.ok(between < C.splForPhon(50, 2500) && between > C.splForPhon(50, 3150),
  'a between-band level sits between its neighbours');
close(C.splForPhon(50, 2000), C.splForPhon(50, 2000), 'tabulated frequency is exact');
assert.equal(C.describe({ mode: 'phon', freq: '2000', value: '50' }).interpolated, false);
assert.equal(C.describe({ mode: 'phon', freq: '3000', value: '50' }).interpolated, true);

// ---- Validity limits and the warnings behind them.
const warn = (input) => C.describe(input).warning || '';
assert.match(warn({ mode: 'phon', freq: '1000', value: '10' }), /informative below 20 phon/);
assert.match(warn({ mode: 'phon', freq: '8000', value: '85' }), /80 phon above 5 kHz/);
assert.match(warn({ mode: 'phon', freq: '1000', value: '95' }), /90 phon/);
assert.match(warn({ mode: 'spl', freq: '1000', value: '0' }), /hearing threshold/);
assert.match(warn({ mode: 'phon', freq: '1000', value: '0' }), /no solution/);
assert.equal(warn({ mode: 'phon', freq: '1000', value: '40' }), '');
assert.equal(C.describe({ mode: 'phon', freq: '12500', value: '80' }).validated, true);
assert.equal(C.describe({ mode: 'phon', freq: '12500', value: '81' }).validated, false);
assert.equal(C.describe({ mode: 'phon', freq: '4000', value: '90' }).validated, true);
assert.equal(C.describe({ mode: 'phon', freq: '4000', value: '91' }).validated, false);

// ---- Below-threshold and threshold cases.
const below = C.describe({ mode: 'spl', freq: '1000', value: '0' });
assert.equal(below.phon, null);
assert.equal(below.belowThreshold, true);
assert.equal(below.spl, 0);
const floor = C.describe({ mode: 'phon', freq: '1000', value: '0' });
assert.equal(floor.atThreshold, true);
assert.equal(floor.spl, 2.4);
assert.equal(floor.referenceSpl, null);
assert.equal(floor.offset, null);

// ---- Refusals.
const rejects = (input, pattern, label) => assert.throws(() => C.describe(input), pattern, label);
rejects({ mode: 'phon', freq: '', value: '40' }, /Enter a frequency\./);
rejects({ mode: 'phon', freq: '19.9', value: '40' }, /20 Hz to 12,500 Hz/);
rejects({ mode: 'phon', freq: '12501', value: '40' }, /20 Hz to 12,500 Hz/);
rejects({ mode: 'phon', freq: '1000', value: '' }, /Enter a loudness level\./);
rejects({ mode: 'spl', freq: '1000', value: '' }, /Enter a sound pressure level\./);
rejects({ mode: 'phon', freq: '1000', value: '-1' }, /0 to 120 phon/);
rejects({ mode: 'spl', freq: '1000', value: '-21' }, /-20 to 140 dB SPL/);
rejects({ mode: 'spl', freq: '1e3', value: 'abc' }, /"abc" is not a number for the sound pressure level\./);
assert.equal(C.describe({ mode: 'phon', freq: ' 250 ', value: ' 40 ' }).spl, C.splForPhon(40, 250));
assert.equal(C.describe({ mode: 'phon', freq: '250', value: '.5' }).phon, 0.5);

// ---- The page contract.
assert.match(html, /<h1>ISO 226 Equal-Loudness Contour Calculator<\/h1>/);
assert.match(html, /id="in-freq"/);
assert.match(html, /id="in-value"/);
assert.match(html, /id="in-mode"/);
assert.match(html, /<label class="f" for="in-freq">Frequency<\/label>/);
assert.match(html, /Everything runs locally in your browser/);
assert.match(html, /<div id="site-header"><\/div>/);
assert.ok(!/https?:\/\//.test(html), 'no external resources on the page');
assert.ok(!/onclick=|onsubmit=|oninput=/.test(html), 'no inline event handler attributes');

// ---- Catalog record and every canonical test case.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog entry present');
assert.equal(record.category, 'Audio');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.sources.length, 1, 'one published source');
assert.ok(/^https:\/\//.test(record.sources[0].url), 'source is https');
assert.ok(record.method && record.method.length > 700, 'method explains the equation and the limits');
assert.ok(record.description.endsWith('Runs locally in your browser.'));
assert.equal(record.testCases.length, 24, 'catalog has the full test case set');
assert.equal(catalog.tools.length, 2680, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2419, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Audio').length, 64, 'Audio count');
assert.equal(new Set(catalog.tools.map((tool) => tool.slug)).size, catalog.tools.length, 'slugs are unique');
assert.equal(new Set(catalog.tools.filter((tool) => tool.listed).map((tool) => tool.slug.toLowerCase())).size,
  catalog.tools.filter((tool) => tool.listed).length, 'public slugs are unique');

for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.throws(
      () => C.describe(testCase.input),
      new RegExp(testCase.expectedError.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
      testCase.name
    );
    continue;
  }
  const result = C.describe(testCase.input);
  for (const [key, value] of Object.entries(testCase.expected)) {
    const actual = result[key];
    if (value === null) {
      assert.equal(actual, null, testCase.name + ' ' + key);
    } else if (typeof value === 'number') {
      close(actual, value, testCase.name + ' ' + key, 1e-9);
    } else {
      assert.equal(actual, value, testCase.name + ' ' + key);
    }
  }
}

console.log(slug + ': all checks passed (' + record.testCases.length + ' catalog cases)');
