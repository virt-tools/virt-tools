/* Image quality (PSNR and SSIM): the fixture comes from an independent Python
   oracle written from the published definitions, and the suite also checks the
   metric identities, symmetry, a seeded sweep over both window paths and the
   page and catalog contracts. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'image-quality-psnr-ssim';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* imgquality-core:start */';
const endMarker = '/* imgquality-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = ImageQualityCore;', sandbox);
const C = sandbox.module.exports;

const fixture = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/image_quality_vectors.json'), 'utf8'));
const near = (actual, expected, label, relative) => {
  const rel = relative === undefined ? 1e-9 : relative;
  assert.ok(Number.isFinite(actual), label + ': ' + actual + ' is not a finite number');
  assert.ok(Math.abs(actual - expected) <= rel * Math.max(1e-12, Math.abs(expected)),
    label + ': ' + actual + ' is not within ' + rel + ' of ' + expected);
};
const failure = (input) => {
  try { C.compare(input); } catch (error) { return error.message; }
  return null;
};
const pixels = (hexes) => {
  const out = [];
  for (const value of hexes) {
    const body = value.slice(1);
    out.push(parseInt(body.slice(0, 2), 16), parseInt(body.slice(2, 4), 16), parseInt(body.slice(4, 6), 16),
      body.length === 8 ? parseInt(body.slice(6, 8), 16) : 255);
  }
  return out;
};
const input = (testCase) => ({
  width: testCase.input.width,
  height: testCase.input.height,
  reference: pixels(testCase.input.reference),
  test: pixels(testCase.input.test)
});

// ---- Constants the page turns on.
assert.equal(C.MAX_VALUE, 255);
assert.equal(C.K1, 0.01);
assert.equal(C.K2, 0.03);
near(C.C1, 6.5025, 'C1');
near(C.C2, 58.5225, 'C2');
assert.equal(C.WINDOW, 11);
assert.equal(C.SIGMA, 1.5);
assert.equal(C.MAX_SIDE, 8192);
assert.equal(C.MAX_PIXELS, 4194304);
assert.deepEqual(Array.from(C.LUMA), [0.299, 0.587, 0.114]);

// ---- The default pair: a 4 x 3 ramp against itself.
const ramp = pixels(fixture.cases[0].input.reference);
const same = C.compare({ width: 4, height: 3, reference: ramp, test: ramp });
assert.equal(same.identical, true);
assert.equal(same.mse, 0);
assert.equal(same.psnr, Infinity);
near(same.ssim, 1, 'an identical pair scores 1', 1e-9);
assert.equal(same.samples, 36);
assert.equal(same.pixels, 12);

// ---- Every case agrees with the independent oracle.
for (const testCase of fixture.cases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.error, 'refusal wording for ' + testCase.name);
    continue;
  }
  const value = C.compare(input(testCase));
  const expected = testCase.expected;
  near(value.mse, expected.mse, 'mse in ' + testCase.name, 1e-9);
  if (expected.psnr === null) {
    assert.equal(value.psnr, Infinity, 'psnr in ' + testCase.name);
  } else {
    near(value.psnr, expected.psnr, 'psnr in ' + testCase.name, 1e-9);
  }
  near(value.ssim, expected.ssim, 'ssim in ' + testCase.name, 2e-4);
  assert.equal(value.maxDiff, expected.maxDiff, 'max difference in ' + testCase.name);
  near(value.meanAbsDiff, expected.meanAbsDiff, 'mean absolute difference in ' + testCase.name, 1e-9);
  assert.equal(value.identical, expected.identical, 'identical flag in ' + testCase.name);
}

// ---- Metric identities hold for every accepted case.
for (const testCase of fixture.cases) {
  if (testCase.kind === 'validation') continue;
  const value = C.compare(input(testCase));
  if (value.mse > 0) near(value.psnr, 10 * Math.log10(255 * 255 / value.mse), 'psnr identity in ' + testCase.name, 1e-9);
  assert.ok(value.ssim >= -1 && value.ssim <= 1, 'ssim stays in -1..1 in ' + testCase.name);
  assert.ok(value.maxDiff >= 0 && value.maxDiff <= 255, 'max difference stays in range in ' + testCase.name);
  assert.ok(value.meanAbsDiff >= 0 && value.meanAbsDiff <= value.maxDiff, 'mean absolute difference is bounded in ' + testCase.name);
  assert.equal(value.identical, value.maxDiff === 0, 'identical means no sample differs in ' + testCase.name);
  if (value.identical) assert.equal(value.psnr, Infinity, 'a perfect match has no finite psnr in ' + testCase.name);
}

// ---- The counts the case list commits to.
const byKind = (kind) => fixture.cases.filter((testCase) => testCase.kind === kind).length;
assert.equal(fixture.cases.length, 40, 'catalog cases');
assert.equal(byKind('golden'), 10, 'golden cases');
assert.equal(byKind('boundary'), 10, 'boundary cases');
assert.equal(byKind('validation'), 20, 'validation cases');

// ---- Symmetry and self-comparison on a fixture case.
const swapped = C.compare({
  width: fixture.cases[1].input.width,
  height: fixture.cases[1].input.height,
  reference: pixels(fixture.cases[1].input.test),
  test: pixels(fixture.cases[1].input.reference)
});
const straight = C.compare(input(fixture.cases[1]));
near(swapped.ssim, straight.ssim, 'ssim is symmetric', 1e-6);
near(swapped.mse, straight.mse, 'mse is symmetric', 1e-12);

// ---- Seeded sweep: 64 draws over both the single-window and the sliding-window path.
let state = 20261208;
const next = () => {
  state = (state * 1103515245 + 12345) % 2147483648;
  return state / 2147483648;
};
for (let draw = 0; draw < 64; draw += 1) {
  const wide = draw % 2 === 0;
  const width = wide ? 11 + Math.floor(next() * 4) : 1 + Math.floor(next() * 6);
  const height = wide ? 11 + Math.floor(next() * 4) : 1 + Math.floor(next() * 6);
  const count = width * height;
  const a = new Uint8ClampedArray(count * 4);
  const b = new Uint8ClampedArray(count * 4);
  let sumSquares = 0;
  let maxDiff = 0;
  for (let p = 0; p < count; p += 1) {
    for (let channel = 0; channel < 3; channel += 1) {
      const value = Math.floor(next() * 256);
      const other = Math.max(0, Math.min(255, value + Math.floor(next() * 9) - 4));
      a[p * 4 + channel] = value;
      b[p * 4 + channel] = other;
      const diff = value - other;
      sumSquares += diff * diff;
      maxDiff = Math.max(maxDiff, Math.abs(diff));
    }
    a[p * 4 + 3] = 255;
    b[p * 4 + 3] = 255;
  }
  const value = C.compare({ width: width, height: height, reference: a, test: b });
  near(value.mse, sumSquares / (count * 3), 'sweep mse ' + draw, 1e-12);
  if (value.mse > 0) near(value.psnr, 10 * Math.log10(65025 / value.mse), 'sweep psnr ' + draw, 1e-12);
  assert.equal(value.maxDiff, maxDiff, 'sweep max difference ' + draw);
  assert.ok(value.ssim > -1.0001 && value.ssim < 1.0001, 'sweep ssim in range ' + draw);
  const reverse = C.compare({ width: width, height: height, reference: b, test: a });
  near(reverse.ssim, value.ssim, 'sweep symmetry ' + draw, 1e-5);
  // A copy of the reference is always a perfect match, alpha included.
  const self = C.compare({ width: width, height: height, reference: a, test: Array.from(a) });
  assert.equal(self.identical, true, 'sweep self match ' + draw);
  near(self.ssim, 1, 'sweep self ssim ' + draw, 1e-6);
}

// ---- Exact refusals at the corners of the accepted range.
assert.equal(failure({ width: 1, height: 1, reference: pixels(['#000000']), test: pixels(['#ffffff']) }), null);
assert.equal(failure({ width: ' 4 ', height: '3', reference: pixels(fixture.cases[0].input.reference), test: pixels(fixture.cases[0].input.reference) }), null);
assert.equal(failure({ width: 2049, height: 2049, reference: [], test: [] }),
  'Images above 4 megapixels are not measured; scale them down first.');
assert.equal(failure({ width: 8192, height: 513, reference: [], test: [] }),
  'Images above 4 megapixels are not measured; scale them down first.');

// ---- Catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(entry.name, 'Image Quality Comparator (PSNR & SSIM)');
assert.equal(entry.category, 'Image');
assert.equal(entry.subcategory, 'Estimation & calculation');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.reviewedAt, null);
assert.equal(entry.listed, true);
assert.equal(entry.legacyCategory, null);
assert.equal(entry.icon, '\u{1F50D}');
assert.ok(new Set(entry.tags).size === entry.tags.length, 'duplicate tags');
assert.ok(new Set(entry.aliases).size === entry.aliases.length, 'duplicate aliases');
assert.ok(entry.tags.includes('psnr') && entry.tags.includes('ssim'), 'tags name the metrics');
assert.ok(entry.aliases.includes('PSNR Calculator'), 'the common alias is present');
assert.ok(entry.method.length > 800, 'method documents the model, the limits and the caveats');
assert.equal(entry.sources.length, 2);
assert.equal(entry.sources[0].url, 'https://en.wikipedia.org/wiki/Peak_signal-to-noise_ratio');
assert.equal(entry.sources[1].url, 'https://en.wikipedia.org/wiki/Structural_similarity_index_measure');
assert.deepEqual(entry.testCases, fixture.cases, 'the catalog cases are the fixture cases');
assert.ok(entry.description.length > 80 && entry.description.length < 220, 'description stays short');

// ---- Page contract: shared shell, accessible controls, no runtime foreign APIs.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|WebSocket/.test(html), 'network or storage API found');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'remote script');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'remote stylesheet');
assert.ok(!/on(?:click|input|change|submit)=/i.test(html), 'inline handler');
assert.ok(!/\beval\s*\(|new\s+Function\b/.test(html), 'unsafe script evaluation');
assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML/.test(html), 'HTML string sinks');
assert.ok(html.includes('<form id="iq-form" novalidate>'), 'form missing');
assert.ok(html.includes('type="submit"'), 'submit missing');
assert.ok(html.includes('role="alert"'), 'error announcement missing');
assert.ok(html.includes('aria-live="polite" aria-atomic="true"'), 'result region missing');
assert.ok(html.includes('/assets/app.js') && html.includes('/assets/style.css'), 'shared shell assets missing');
assert.ok(html.includes('min-height:44px'), 'controls must stay at a 44 px touch target');
assert.ok(/@media \(max-width:420px\)/.test(html), 'small-screen rule missing');
for (const id of ['ref', 'test']) {
  assert.ok(html.includes('for="' + id + '"'), 'missing label for ' + id);
  assert.ok(html.includes('id="' + id + '"'), 'missing control ' + id);
  assert.ok(html.includes('accept="image/*"'), 'file picker does not filter to images');
}
for (const id of ['iq-form', 'iq-err', 'iq-out', 'iq-status', 'reset', 'submit', 'ref-preview', 'test-preview']) {
  assert.ok(html.includes('id="' + id + '"'), 'missing id ' + id);
}
assert.ok(html.includes('11 by 11 Gaussian'), 'the SSIM window is stated');
assert.ok(html.includes('4 megapixels'), 'the scaling limit is stated');

const publicCount = catalog.tools.filter((tool) => tool.listed).length;
assert.equal(catalog.tools.length, 2824, 'catalog total');
assert.equal(publicCount, 2563, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Image').length, 70, 'Image count');

console.log('image-quality: ' + fixture.cases.length + ' catalog cases, the independent fixture, the metric identities, 64 seeded draws and the page contracts passed');
