/* Knurl blank diameter calculator: the published tracking rule, the tooth
   counts, the offsets, the neighbouring sizes, catalog replay and the page
   contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'knurl-blank-diameter-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* knurl-blank-core:start */';
const endMarker = '/* knurl-blank-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn KnurlBlank;\n})')();

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.select(input));
const failure = (input) => {
  try { C.select(input); } catch (error) { return error.message; }
  return null;
};
const near = (a, b, tolerance, label) => assert.ok(Math.abs(a - b) <= tolerance,
  label + ': ' + a + ' vs ' + b);

// ---------- The published pitch set and its spacing.
const DP = {'dp-64': 64, 'dp-96': 96, 'dp-128': 128, 'dp-160': 160};
const CP = {'cp-0.5': 0.5, 'cp-0.6': 0.6, 'cp-0.8': 0.8, 'cp-1.0': 1.0, 'cp-1.2': 1.2, 'cp-1.5': 1.5};
assert.equal(C.SPECS.length, 10, 'four diametral pitches and six metric pitches');
for (const spec of C.SPECS) {
  if (spec.kind === 'dp') {
    assert.equal(spec.dp, DP[spec.id], spec.id + ' diametral pitch');
    near(C.stepMmFor(spec), 25.4 / DP[spec.id], 1e-12, spec.id + ' size step');
    near(C.pitchMmFor(spec), Math.PI * 25.4 / DP[spec.id], 1e-12, spec.id + ' circular pitch');
    assert.ok(spec.odStraightMm > 0 && spec.odDiagonalMm > 0, spec.id + ' carries the OD increase');
    assert.ok(spec.odStraightMm > spec.odDiagonalMm, spec.id + ' straight grows more than diagonal');
  } else {
    assert.equal(spec.pitchMm, CP[spec.id], spec.id + ' circular pitch');
    near(C.stepMmFor(spec), CP[spec.id] / Math.PI, 1e-12, spec.id + ' size step');
    assert.equal(C.pitchMmFor(spec), CP[spec.id], spec.id + ' reports its own pitch');
    assert.equal(spec.odStraightMm, undefined, spec.id + ' models no OD increase');
  }
}
// Table I of the published page: straight / diagonal OD increase per DP.
const OD = {'dp-64': [0.61, 0.53], 'dp-96': [0.41, 0.36], 'dp-128': [0.30, 0.25], 'dp-160': [0.23, 0.20]};
for (const [id, pair] of Object.entries(OD)) {
  const spec = C.byId(id);
  assert.equal(spec.odStraightMm, pair[0], id + ' straight increase');
  assert.equal(spec.odDiagonalMm, pair[1], id + ' diagonal increase');
}

// ---------- The whole-tooth rule, recomputed from the size step.
function model(specId, diameterMm) {
  const spec = C.byId(specId);
  const stepMm = spec.kind === 'dp' ? 25.4 / spec.dp : spec.pitchMm / Math.PI;
  const count = Math.round(diameterMm / stepMm + 1e-12);
  return {stepMm, count, blankMm: count * stepMm};
}
const sweep = [];
for (const spec of C.SPECS) {
  const diameters = [0.55, 0.9, 1, 2.4, 3.175, 5, 6.35, 8, 9.525, 12.7, 15, 19.05, 22.225, 25.4, 31.75, 47.625, 63.5, 88.9, 127, 200, 299.9];
  for (const diameter of diameters) sweep.push([spec.id, diameter]);
}
assert.ok(sweep.length >= 200, 'a broad sweep of sizes');
for (const [specId, diameterMm] of sweep) {
  const expected = model(specId, diameterMm);
  const where = specId + ' at ' + diameterMm + ' mm: ';
  if (expected.count < 3) {
    assert.match(String(failure({units: 'mm', spec: specId, diameter: String(diameterMm)})),
      /use a finer pitch or a larger blank/, where + 'too few teeth is a refusal');
    continue;
  }
  const result = run({units: 'mm', spec: specId, diameter: String(diameterMm)});
  assert.equal(result.teeth, expected.count, where + 'the nearest whole tooth count');
  near(result.blankMm, expected.blankMm, 6e-4, where + 'the tracking diameter');
  near(result.deviationMm, expected.blankMm - diameterMm, 6e-4, where + 'the signed offset');
  assert.ok(Math.abs(result.deviationMm) <= result.stepMm / 2 + 6e-4, where + 'the offset never exceeds half a step');
  assert.equal(result.tracks, Math.abs(expected.blankMm - diameterMm) <= 0.005, where + 'the tracking window');
  // The reported diameter must reproduce the reported whole tooth count.
  if (C.byId(specId).kind === 'dp') {
    near(C.byId(specId).dp * (result.blankMm / 25.4), result.teeth, 0.02, where + 'the tooth count round-trips');
  } else {
    near(Math.PI * result.blankMm / C.byId(specId).pitchMm, result.teeth, 0.02, where + 'the tooth count round-trips');
  }
  // Neighbouring sizes are one step apart and the pick is marked.
  const first = Math.max(result.teeth - 2, 3);
  assert.equal(result.neighbours.length, result.teeth + 2 - first + 1, where + 'the neighbouring size list');
  const middle = result.neighbours[result.teeth - first];
  assert.equal(middle.teeth, result.teeth, where + 'the pick sits in the list');
  assert.equal(middle.nearest, true, where + 'the pick is marked');
  assert.equal(result.neighbours.filter((item) => item.nearest).length, 1, where + 'one marked row');
  for (let i = 1; i < result.neighbours.length; i += 1) {
    near(result.neighbours[i].blankMm - result.neighbours[i - 1].blankMm, result.stepMm, 0.0011,
      where + 'the size step between rows');
  }
}

// ---------- Named values from the verified run.
const half = run({units: 'mm', spec: 'dp-96', diameter: '12.7'});
assert.equal(half.teeth, 48, '48 teeth on a half inch');
assert.equal(half.blankMm, 12.7, 'the half inch is exact');
assert.equal(half.blankIn, 0.5, 'half an inch in inches');
assert.equal(half.deviationMm, 0, 'no offset');
assert.equal(half.tracks, true, 'a half inch tracks');
assert.equal(half.specLabel, '96 DP', 'the pitch label');
assert.equal(half.headline, '\u00D8 12.7 mm', 'the headline is the tracking size');
assert.match(half.subline, /48 teeth on a 96 DP knurl, on the exact size/, 'the subline');
assert.equal(half.knurledOdMm, 13.11, 'the blank plus the straight OD increase');
assert.equal(half.knurledOdDiagonalMm, 13.06, 'the blank plus the diagonal OD increase');
near(half.pitchMm, 0.8312, 1e-4, 'the 96 DP circular pitch');
near(half.stepMm, 0.264583, 1e-4, 'the 96 DP step');
assert.equal(half.teethPerInch, 96, 'teeth per inch is the diametral pitch');

const ten = run({units: 'mm', spec: 'dp-96', diameter: '10'});
assert.equal(ten.teeth, 38, 'a 10 mm blank rounds to 38 teeth');
assert.equal(ten.blankMm, 10.054, 'the tracking size');
assert.equal(ten.deviationMm, 0.054, 'it has to grow');
assert.equal(ten.tracks, false, '10 mm does not track');
assert.ok(ten.notes.some((note) => /Turn the blank to 10\.054 mm \(0\.3958 in\), 0\.054 mm larger/.test(note)),
  'the note names the size and the direction');

const eighth = run({units: 'in', spec: 'dp-96', diameter: '0.375'});
assert.equal(eighth.teeth, 36, '3/8 in carries 36 teeth');
assert.equal(eighth.blankIn, 0.375, '3/8 in is exact');
assert.equal(eighth.blankMm, 9.525, '3/8 in in millimetres');
assert.equal(eighth.headline, '\u00D8 0.375 in', 'the headline follows the chosen unit');

const metric = run({units: 'mm', spec: 'cp-0.8', diameter: '25'});
assert.equal(metric.teeth, 98, '98 teeth on a 0.8 mm pitch');
assert.equal(metric.blankMm, 24.955, 'the metric tracking size');
assert.equal(metric.deviationMm, -0.045, 'it has to shrink');
assert.equal(metric.specGroup, 'Circular pitch', 'the spec group');
assert.ok(metric.notes.some((note) => /test cut/.test(note)), 'the circular-pitch caveat');
assert.equal(metric.knurledOdMm, null, 'no OD increase is modelled for a metric pitch');

const fine = run({units: 'mm', spec: 'dp-128', diameter: '25'});
assert.equal(fine.tracks, true, 'a 3 um offset still counts as tracking');
assert.equal(fine.deviationMm, 0.003, 'the small offset is reported');

const coarse = run({units: 'in', spec: 'dp-64', diameter: '1.25'});
assert.ok(coarse.notes.some((note) => /avoiding 64 DP/.test(note)), 'the 64 DP warning');

// ---------- Refusals.
assert.equal(failure({units: 'mm', spec: '', diameter: '12.7'}), 'Choose a knurl from the list.');
assert.equal(failure({units: 'mm', spec: 'dp-72', diameter: '12.7'}), 'Choose a knurl from the list.');
assert.equal(failure({units: 'ft', spec: 'dp-96', diameter: '0.5'}),
  'Choose millimetres or inches for the blank diameter.');
assert.equal(failure({units: 'mm', spec: 'dp-96', diameter: ''}), 'Enter the blank diameter.');
assert.equal(failure({units: 'mm', spec: 'dp-96', diameter: 'twelve'}),
  'The blank diameter must be a number, such as 12.7.');
assert.equal(failure({units: 'mm', spec: 'dp-96', diameter: '12,7'}),
  'The blank diameter must be a number, such as 12.7.');
assert.equal(failure({units: 'mm', spec: 'dp-96', diameter: '12 mm'}),
  'The blank diameter must be a number, such as 12.7.');
assert.equal(failure({units: 'mm', spec: 'dp-96', diameter: '-5'}),
  'The blank diameter must be a number, such as 12.7.');
assert.equal(failure({units: 'mm', spec: 'dp-96', diameter: '0'}),
  'The blank diameter must be between 0.5 and 300 mm (0.02 and 12 in); 0 mm is outside that range.');
assert.equal(failure({units: 'mm', spec: 'dp-96', diameter: '301'}),
  'The blank diameter must be between 0.5 and 300 mm (0.02 and 12 in); 301 mm is outside that range.');
assert.equal(failure({units: 'mm', spec: 'cp-1.5', diameter: '0.5'}),
  'A 0.5 mm blank carries only 1 tooth with a 1.5 mm pitch knurl; use a finer pitch or a larger blank.');

// ---------- Catalog replay.
const counts = {golden: 0, boundary: 0, validation: 0};
for (const testCase of record.testCases) {
  counts[testCase.kind] += 1;
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expected.error, testCase.name + ': refusal text');
    continue;
  }
  const result = run(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    assert.equal(result[key], expected, testCase.name + ': ' + key);
  }
}
assert.ok(counts.golden >= 5, 'at least five golden cases');
assert.ok(counts.boundary >= 6, 'at least six boundary cases');
assert.ok(counts.validation >= 10, 'at least ten validation cases');

// ---------- Metadata and page contract.
assert.equal(record.name, 'Knurl Blank Diameter Calculator', 'name');
assert.equal(record.category, 'Mechanical & Structural Engineering', 'category');
assert.equal(record.listed, true, 'listed');
assert.equal(record.risk, 'low', 'risk');
assert.equal(record.maturity, 'draft', 'maturity');
assert.equal(record.reviewedAt, null, 'unreviewed');
assert.ok(record.sources.length >= 1 && record.sources.length <= 2, 'one or two citations');
assert.match(record.sources[0].url, /^https:\/\/accu-trak\.com\//, 'the blank-diameter page is cited');
assert.ok(record.method.length > 600, 'method text');
assert.ok(record.guidance.length <= 500, 'guidance stays short enough to render above the form');
assert.ok(record.description.length > 150, 'description');
assert.equal(record.aliases.length, new Set(record.aliases.map((alias) => alias.toLowerCase())).size,
  'aliases are distinct');
for (const tag of ['mechanical-engineering', 'knurling', 'knurl', 'lathe']) {
  assert.ok(record.tags.includes(tag), 'tag: ' + tag);
}
assert.equal(html.includes('id="knurl-form"'), true, 'the form has an id');
assert.equal(/<button(?![^>]*\btype=)/.test(html), false, 'every button carries a type');
const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'ids are unique');
assert.ok(!/https?:\/\/(?!www\.w3\.org\/2000\/svg)/.test(html), 'no off-site URLs in the page');
assert.ok(html.includes('novalidate'), 'the form is novalidate');
for (const field of ['units', 'spec', 'diameter']) {
  assert.ok(new RegExp('<label[^>]*for="' + field + '"').test(html), field + ' is labelled');
}
assert.ok(html.includes('aria-live="polite"'), 'results are announced');
assert.ok(html.includes('role="alert"'), 'errors are announced');
assert.ok(html.includes('min-height:44px'), 'the buttons keep a 44 px target');
assert.ok(html.includes('id="example"'), 'the example button exists');
assert.equal(html.includes('els.diameter.value = "12.7";'), true, 'the example sets 12.7 mm');
assert.ok(!/fetch\(|XMLHttpRequest|form\.action/.test(html), 'the page never sends anything');

// Growth pins for this cycle.
assert.equal(catalog.tools.length, 3063, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2801, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Mechanical & Structural Engineering').length,
  79, 'Mechanical & Structural Engineering count');
