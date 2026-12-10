/* Background blur: replay every catalog case through the page's own parsers and
   core, cross-check the published relation in its two forms, and pin the page
   and catalog contracts. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'background-blur-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* blurdisk-core:start */';
const endMarker = '/* blurdisk-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = BlurCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record present');

const run = (input) => C.analyze({
  focalMm: C.parseNumber(input.focal, 'focal length'),
  aperture: C.parseAperture(input.aperture),
  subjectM: C.parseNumber(input.subject, 'subject distance'),
  detailM: C.parseNumber(input.detail, 'distance to the detail'),
  sensorWidthMm: C.parseNumber(input.sensorWidth, 'sensor width'),
  imageWidthPx: C.parseNumber(input.imageWidth, 'image width'),
});

const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};

// ---- Catalog cases: golden values, boundaries and refusals.
assert.ok(record.testCases.length >= 18, 'at least 18 catalog cases');
const kinds = new Set(record.testCases.map((c) => c.kind));
for (const kind of ['golden', 'boundary', 'validation']) assert.ok(kinds.has(kind), 'has ' + kind + ' cases');
let golden = 0;
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    const message = failure(testCase.input);
    assert.ok(message, testCase.name + ' is refused');
    assert.ok(message.includes(testCase.expectedError), testCase.name + ': got "' + message + '"');
    continue;
  }
  const result = run(testCase.input);
  const expected = testCase.expected;
  const label = testCase.name;
  assert.equal(C.round(result.blurMm, 3), expected.blurMm, label + ' blur mm');
  assert.equal(C.round(result.blurPx, 1), expected.blurPx, label + ' blur px');
  assert.equal(C.round(result.sharePct, 2), expected.sharePct, label + ' share');
  assert.equal(C.round(result.maxMm, 3), expected.maxMm, label + ' ceiling');
  assert.equal(C.round(result.halfAperture, 1), expected.halfAperture, label + ' half aperture');
  assert.equal(C.round(result.pitchUm, 2), expected.pitchUm, label + ' pitch');
  assert.equal(result.direction, expected.direction, label + ' direction');
  if (testCase.kind === 'golden') golden++;
}
assert.ok(golden >= 6, 'at least six golden cases');

// ---- Hand anchors, derived once from the published relation by hand.
const portrait = run({ focal: '85', aperture: '1.8', subject: '2', detail: '10', sensorWidth: '36', imageWidth: '6000' });
// b = (f/N) * (f/(s-f)) * (D-s)/D = (85/1.8) * (85/1915) * (8000/10000) mm
assert.ok(Math.abs(portrait.blurMm - (85 / 1.8) * (85 / 1915) * 0.8) < 1e-12, 'portrait anchor');
assert.equal(C.round(portrait.blurMm * 1000, 0), 1677, 'portrait disk in micrometres');
assert.equal(C.round(portrait.blurPx, 1), 279.5, 'portrait disk in pixels');
const f8 = run({ focal: '50', aperture: '8', subject: '3', detail: '10', sensorWidth: '36', imageWidth: '6000' });
assert.equal(C.round(f8.blurMm, 3), 0.074, 'f/8 is nearly sharp');
const foreground = run({ focal: '50', aperture: '1.8', subject: '3', detail: '1', sensorWidth: '36', imageWidth: '6000' });
assert.equal(foreground.direction, 'foreground');
assert.ok(foreground.blurMm > foreground.maxMm, 'a near detail can blur past the infinity ceiling');

// ---- The two published forms agree for every case, and the model behaves.
const aperture = (r) => r.focalMm / r.aperture;                  // entrance pupil, mm
const magnification = (r) => r.focalMm / (r.subjectM * 1000 - r.focalMm);
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') continue;
  const r = run(testCase.input);
  const offset = Math.abs(r.detailM * 1000 - r.subjectM * 1000);
  const diameterForm = aperture(r) * magnification(r) * offset / (r.detailM * 1000);
  const focalForm = r.focalMm * magnification(r) * offset
    / (r.aperture * (r.subjectM * 1000 + (r.detailM > r.subjectM ? offset : -offset)));
  assert.ok(Math.abs(diameterForm - r.blurMm) < 1e-9, 'aperture-diameter form');
  assert.ok(Math.abs(focalForm - r.blurMm) < 1e-9, 'focal-length form');
  assert.ok(Math.abs(r.sharePct - (r.blurMm / r.sensorWidthMm) * 100) < 1e-9, 'frame share');
  assert.ok(Math.abs(r.pitchUm - (r.sensorWidthMm / r.imageWidthPx) * 1000) < 1e-9, 'pixel pitch');
}

// ---- Doubling the f-number halves the disk; the ceiling holds the limit.
const base = { focal: '85', subject: '2', detail: '10', sensorWidth: '36', imageWidth: '6000' };
const wide = run({ ...base, aperture: '1.8' });
const stopped = run({ ...base, aperture: '3.6' });
assert.ok(Math.abs(stopped.blurMm * 2 - wide.blurMm) < 1e-12, 'one stop halves the disk');
assert.ok(Math.abs(stopped.maxMm * 2 - wide.maxMm) < 1e-12, 'one stop halves the ceiling');
const nearlyInfinite = run({ ...base, aperture: '1.8', detail: '200000' });
assert.ok(nearlyInfinite.blurMm < nearlyInfinite.maxMm, 'a finite background stays under the ceiling');
assert.ok(nearlyInfinite.blurMm / nearlyInfinite.maxMm > 0.999, 'a 200 km background reaches it');
assert.ok(C.round(nearlyInfinite.blurMm, 3) === C.round(wide.maxMm, 3), 'and rounds to the same millimetres');

// ---- Monotonic in the offset, and zero at the plane of focus.
let previous = 0;
for (const detail of ['2.1', '2.5', '3', '5', '10', '50', '1000']) {
  const r = run({ ...base, aperture: '2.8', detail });
  assert.ok(r.blurMm > previous, 'blur grows with the offset at ' + detail + ' m');
  previous = r.blurMm;
}

// ---- Parser contracts.
assert.equal(C.parseAperture('f/1.8'), 1.8);
assert.equal(C.parseAperture(' 8 '), 8);
assert.equal(C.parseNumber('6,000', 'image width'), 6000);
const commaError = (() => { try { C.parseNumber('1,8', 'image width'); } catch (e) { return e.message; } })();
assert.ok(/is not a valid image width/.test(commaError),
  'a comma decimal is refused rather than read as a thousands separator');
assert.ok(/is not a valid focal length/.test((() => { try { C.parseNumber('eighty', 'focal length'); } catch (e) { return e.message; } })()));
assert.ok(/not an aperture/.test((() => { try { C.parseAperture('wide'); } catch (e) { return e.message; } })()));
assert.equal(C.verdictFor(0.05), 'Nearly sharp');
assert.equal(C.verdictFor(0.3), 'Slightly soft');
assert.equal(C.verdictFor(1), 'Clearly blurred');
assert.equal(C.verdictFor(5), 'Heavily blurred');

// ---- Page contract: the form, the readable outputs and the controls.
const ids = ['focal', 'aperture', 'subject', 'background', 'sensor', 'width', 'pixels', 'err', 'out',
  'blur', 'blur-alt', 'verdict', 'sensor-stat', 'pixels-stat', 'share-stat', 'max-stat', 'half-stat',
  'pitch-stat', 'foot', 'copy', 'copy-status', 'example'];
for (const id of ids) assert.ok(html.includes('id="' + id + '"'), 'element ' + id);
for (const id of ['focal', 'aperture', 'subject', 'background', 'sensor', 'width', 'pixels']) {
  assert.ok(html.includes('for="' + id + '"'), 'label for ' + id);
  assert.ok(html.includes('aria-describedby="' + id + '-hint"'), 'hint for ' + id);
}
assert.ok(/<form id="blur-form" novalidate>/.test(html), 'the form is present');
assert.equal((html.match(/<script\b/g) || []).length, 3, 'theme-init, app.js and the tool script');
assert.ok(html.includes('role="alert"'), 'the error box announces itself');
assert.ok(html.includes('id="out" hidden aria-live="polite"'), 'the result panel is a live region');
assert.ok(!/https?:\/\//.test(html.slice(html.indexOf('<body>'))), 'no network references in the body');
assert.ok(!/localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(html), 'no storage or network calls');

// ---- Catalog record.
assert.equal(record.name, 'Background Blur (Bokeh) Calculator');
assert.equal(record.category, 'Image');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.deepEqual(record.sources.map((s) => s.url),
  ['https://en.wikipedia.org/wiki/Depth_of_field', 'https://en.wikipedia.org/wiki/Circle_of_confusion']);
assert.ok(/Foreground and background blur/.test(record.sources[0].title), 'the source names the section');
assert.ok(/m = f\/\(s - f\)/.test(record.method), 'the method states the magnification');
assert.ok(/pupil magnification/.test(record.method), 'the method states the pupil-magnification limit');
assert.ok(record.method.length > 900, 'the method explains the model and its limits');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');

const publicCount = catalog.tools.filter((tool) => tool.listed).length;
assert.equal(catalog.tools.length, 2856, 'catalog records');
assert.equal(publicCount, 2595, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Image').length, 71, 'Image count');

console.log('background blur: ' + record.testCases.length + ' catalog cases, both published forms, parser and page contracts passed');
