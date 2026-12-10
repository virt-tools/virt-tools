/* Tilt-shift focus plane: replay every catalog case through the page's own
   parsers and core, re-derive the geometry independently, and pin the page and
   catalog contracts. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'tilt-shift-focus-plane-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* tiltcore:start */';
const endMarker = '/* tiltcore:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = TiltCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record present');

const DEG = 180 / Math.PI;
const FT = 0.3048;
const norm = (value) => (value === 0 ? 0 : value);

const run = (input) => C.analyze({
  focalMm: input.focalMm,
  height: input.height,
  unit: input.unit,
  focusLength: input.focusLength,
});

const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};

// ---- Catalog cases: golden values, boundaries and refusals.
assert.ok(record.testCases.length >= 20, 'at least 20 catalog cases');
const kinds = new Set(record.testCases.map((c) => c.kind));
for (const kind of ['golden', 'boundary', 'validation']) assert.ok(kinds.has(kind), 'has ' + kind + ' cases');
for (const item of record.testCases) {
  if (item.kind === 'validation') {
    assert.equal(failure(item.input), item.expectedError, '[' + item.name + '] expected a refusal');
    continue;
  }
  const result = run(item.input);
  const expected = item.expected;
  const label = '[' + item.name + ']';
  assert.equal(norm(C.round(result.tiltDeg, 2)), norm(expected.tiltDeg), label + ' tilt');
  assert.equal(norm(C.round(result.groundFocusM, 2)), norm(expected.groundFocusM), label + ' ground focus');
  assert.equal(norm(C.round(result.slopeDeg, 2)), norm(expected.slopeDeg), label + ' slope');
  assert.equal(norm(C.round(result.riseM, 2)), norm(expected.riseM), label + ' rise');
  assert.equal(result.steep, expected.steep, label + ' steep flag');
  assert.equal(result.level, expected.level, label + ' level flag');
}

// ---- The tilt against a second expression of the hinge rule.
for (const [focal, height] of [[50, 1.4], [24, 0.5], [90, 2.5], [4, 0.05], [1200, 20], [35, 0.75]]) {
  const heightMm = height * 1000;
  const independent = Math.atan2(focal, Math.sqrt(heightMm * heightMm - focal * focal)) * DEG;
  const result = C.analyze({ focalMm: String(focal), height: String(height), unit: 'm', focusLength: '' });
  assert.equal(C.round(result.tiltDeg, 6), C.round(independent, 6), focal + ' mm at ' + height + ' m');
  // The hinge distance times the sine of the tilt is the focal length.
  const hingeMm = result.hingeM * 1000;
  assert.ok(Math.abs(hingeMm * Math.sin(result.tiltDeg / DEG) - focal) < 1e-6, 'hinge rule holds');
  // The ground focus distance is also height divided by the sine of the tilt.
  assert.ok(Math.abs(result.groundFocusM - height / Math.sin(result.tiltDeg / DEG)) < 1e-9,
    'ground focus is height over sin(tilt)');
  assert.ok(Math.abs(result.groundFocusM - height * height * 1000 / focal) < 1e-9,
    'ground focus is height squared over focal length');
  assert.ok(Math.abs(result.hingeM - height) < 1e-12, 'the hinge sits at the camera height');
}

// ---- The plane of sharp focus runs through the hinge point and through the
// point the lens is focused on, so its slope and height follow from those two
// points in the plane of the cross-section.
for (const [focal, height, focus] of [[50, 1.4, 12], [90, 2.5, 20], [150, 1, 8], [35, 0.75, 3], [24, 0.5, 40]]) {
  const result = C.analyze({ focalMm: String(focal), height: String(height), unit: 'm', focusLength: String(focus) });
  const alpha = result.tiltDeg / DEG;
  const hinge = { x: 0, z: -height };
  const point = { x: focus * Math.cos(alpha), z: -focus * Math.sin(alpha) };
  const slope = (point.z - hinge.z) / (point.x - hinge.x);
  assert.ok(Math.abs(slope - result.slope) < 1e-12, focal + ' mm: slope from the two points');
  assert.ok(Math.abs((point.z + height) - result.riseM) < 1e-12, focal + ' mm: height of the focus point');
  assert.ok(Math.abs(Math.atan(slope) * DEG - result.slopeDeg) < 1e-12, focal + ' mm: slope angle');
}

// ---- Feet and metres are the same physical camera position.
for (const [focal, feet] of [[50, 10], [24, 2], [90, 15]]) {
  const metres = feet * FT;
  const inFeet = C.analyze({ focalMm: String(focal), height: String(feet), unit: 'ft', focusLength: '' });
  const inMetres = C.analyze({ focalMm: String(focal), height: metres.toFixed(9), unit: 'm', focusLength: '' });
  assert.ok(Math.abs(inFeet.tiltDeg - inMetres.tiltDeg) < 1e-9, 'tilt matches across units');
  assert.ok(Math.abs(inFeet.groundFocusM - inMetres.groundFocusM) < 1e-6, 'ground focus matches across units');
  assert.ok(Math.abs(inFeet.heightM - metres) < 1e-12, 'the height converts at 0.3048 m per foot');
}

// ---- Higher cameras need less tilt, and the steep flag flips at 15 degrees.
let previous = Infinity;
for (const height of [0.1, 0.2, 0.5, 1, 2, 5, 20]) {
  const result = C.analyze({ focalMm: '50', height: String(height), unit: 'm', focusLength: '' });
  assert.ok(result.tiltDeg < previous, 'tilt falls as the camera rises');
  previous = result.tiltDeg;
}
assert.ok(!C.analyze({ focalMm: '50', height: '0.2', unit: 'm', focusLength: '' }).steep, '14.5 degrees is gentle');
assert.ok(C.analyze({ focalMm: '50', height: '0.19', unit: 'm', focusLength: '' }).steep, '15.3 degrees is steep');

// ---- The auto focus distance is the one that lays the plane on the ground,
// and a different focus tips it the other way.
const auto = C.analyze({ focalMm: '50', height: '1.4', unit: 'm', focusLength: '' });
assert.equal(auto.focusAuto, true, 'an empty focus field is auto');
assert.ok(Math.abs(auto.focusM - auto.groundFocusM) < 1e-12, 'auto focuses at the ground distance');
assert.equal(auto.level, true, 'the plane is level at the ground distance');
assert.ok(Math.abs(auto.riseM) < 1e-9, 'the focus point sits on the plane');
assert.equal(C.analyze({ focalMm: '50', height: '1.4', unit: 'm', focusLength: '   ' }).focusAuto, true,
  'whitespace counts as empty');
const nearer = C.analyze({ focalMm: '50', height: '1.4', unit: 'm', focusLength: '10' });
assert.equal(nearer.focusAuto, false, 'a typed focus distance is used');
assert.ok(nearer.slope > 0 && nearer.riseM > 0, 'a nearer focus tips the plane up');
const farther = C.analyze({ focalMm: '50', height: '1.4', unit: 'm', focusLength: '100' });
assert.ok(farther.slope < 0 && farther.riseM < 0, 'a farther focus tips the plane down');
assert.equal(farther.level, false, 'an off-plane focus is not level');

// ---- Every refusal names its field, and the parser takes grouped thousands.
assert.equal(failure({ focalMm: '', height: '1.4', unit: 'm', focusLength: '' }), 'Enter a focal length.');
assert.equal(failure({ focalMm: 'abc', height: '1.4', unit: 'm', focusLength: '' }),
  "'abc' is not a valid focal length. Enter a number such as 50.");
assert.equal(failure({ focalMm: '50', height: '1.4', unit: 'ft', focusLength: '' }), null,
  '1.4 ft is a valid height');
assert.equal(C.parseNumber('1,200', 'focal length', '50'), 1200, 'grouped thousands are read');
assert.equal(norm(C.round(C.analyze({ focalMm: '1,200', height: '20', unit: 'm', focusLength: '1,000' }).focusM, 3)),
  1000, 'grouped thousands work in every length field');

// ---- The page contract: four labelled controls, a live result, no network.
assert.match(html, /<label class="f" for="focal">/, 'the focal length has a label');
assert.match(html, /<label class="f" for="height">/, 'the height has a label');
assert.match(html, /<label class="f" for="unit">/, 'the unit has a label');
assert.match(html, /<label class="f" for="focus">/, 'the focus distance has a label');
assert.match(html, /<select id="unit"[^>]*>[\s\S]*?value="m"[\s\S]*?value="ft"/, 'the unit offers metres and feet');
assert.match(html, /id="tilt-out"[^>]*aria-live="polite"/, 'the result is announced');
assert.match(html, /role="alert"/, 'the error is announced');
assert.match(html, /id="reset"/, 'there is a reset');
assert.match(html, /inputmode="decimal"/, 'the fields ask for a decimal keyboard');
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage/.test(html), 'the page makes no request and stores nothing');

// ---- The catalog record.
assert.equal(record.name, 'Tilt-Shift Focus Plane Calculator');
assert.equal(record.category, 'Image');
assert.equal(record.subcategory, 'Planning');
assert.equal(record.icon, '\u{1F4F7}');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.tags.includes('scheimpflug') && record.tags.includes('tilt-shift'), 'tags name the job');
assert.ok(record.aliases.includes('Hinge Rule Calculator'), 'aliases cover the search spelling');
assert.ok(record.aliases.length >= 6, 'aliases cover the search spellings');
assert.ok(record.method.length > 900, 'method records the relation and the limits');
assert.ok(record.method.includes('hinge line') && record.method.includes('h squared over f'),
  'method states the tilt and the ground focus distance');
assert.equal(record.sources.length, 2, 'two sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 80, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url.includes('wikipedia.org/wiki/Scheimpflug_principle')),
  'the Scheimpflug principle is cited');
assert.ok(record.sources.some((source) => source.url.includes('FVC16.pdf')), 'Merklinger is cited');
assert.ok(!/\bbearer\b/i.test(JSON.stringify(record)), 'no feedback identifiers');

assert.equal(catalog.tools.length, 2875, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2614, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Image').length, 72, 'Image count');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');

console.log('tilt-shift focus plane calculator: ok');
