/* A-frame tarp calculator: catalog replay, an independent geometry reference,
   round trips between sizing and checking, refusals and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'a-frame-tarp-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* tarp-core:start */';
const endMarker = '/* tarp-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = TarpCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.run(input));
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};
const near = (actual, expected, label, tolerance) => {
  const limit = tolerance === undefined ? 0.006 : tolerance;
  assert.ok(Math.abs(actual - expected) < limit, label + ': ' + actual + ' vs ' + expected);
};

// ---- An independent reference written from the A-frame geometry, using
// Math.hypot and Math.asin rather than the page's sqrt/atan2 path.
function referenceSize(span, height, length, skirt, overhang) {
  const halfSpan = span / 2;
  const slope = Math.hypot(halfSpan, height);
  const width = 2 * slope + 2 * skirt;
  const totalLength = length + 2 * overhang;
  return {
    slope,
    pitch: Math.atan2(height, halfSpan) * 180 / Math.PI,
    tarpWidth: width,
    tarpLength: totalLength,
    ridgeLength: length,
    footprint: span * length,
    fabricArea: width * totalLength
  };
}

function referenceCheck(width, totalLength, height, skirt, overhang) {
  const half = width / 2 - skirt;
  const halfSpan = Math.sqrt(half * half - height * height);
  const span = 2 * halfSpan;
  const ridge = totalLength - 2 * overhang;
  return {
    span,
    slope: half,
    pitch: Math.asin(height / half) * 180 / Math.PI,
    ridgeLength: ridge,
    footprint: span * ridge,
    fabricArea: width * totalLength
  };
}

// ---- Exported contract.
assert.equal(C.LIMITS.m.spanMax, 12);
assert.equal(C.LIMITS.ft.spanMax, 40);
assert.equal(typeof C.MESSAGES.badMode, 'string');
assert.deepEqual(plain(Object.keys(C)).sort(),
  ['LIMITS', 'MESSAGES', 'parseNumber', 'roundTo', 'run']);

// ---- Hand-worked cases.
const worked = run({ mode: 'size', unit: 'm', span: '3', length: '2.4', height: '1.2' });
assert.equal(worked.tarpWidth, 3.84, 'two panels of sqrt(1.5^2 + 1.2^2)');
assert.equal(worked.tarpLength, 2.4);
assert.equal(worked.slope, 1.92);
assert.equal(worked.pitch, 38.7, 'atan(1.2 / 1.5)');
assert.equal(worked.footprint, 7.2);
assert.equal(worked.fabricArea, 9.22);
assert.deepEqual(worked.warnings, []);

const skirted = run({ mode: 'size', unit: 'm', span: '3', length: '2.4', height: '1.2', skirt: '0.15' });
assert.equal(skirted.tarpWidth, 4.14, 'the skirt adds 0.15 m at each side');
assert.equal(skirted.slope, 1.92, 'the skirt is not part of the roof');
assert.equal(skirted.pitch, 38.7);

const overhung = run({ mode: 'size', unit: 'm', span: '3', length: '2.4', height: '1.2', overhang: '0.1' });
assert.equal(overhung.tarpLength, 2.6);
assert.equal(overhung.ridgeLength, 2.4, 'the sheltered ridge excludes the overhang');

const checked = run({ mode: 'check', unit: 'm', tarpWidth: '4', tarpLength: '2.6', height: '1.2' });
assert.equal(checked.span, 3.2, '2 x sqrt(2^2 - 1.2^2)');
assert.equal(checked.slope, 2);
assert.equal(checked.pitch, 36.9, 'asin(1.2 / 2)');
assert.equal(checked.ridgeLength, 2.6);
assert.equal(checked.footprint, 8.32);
assert.equal(checked.fabricArea, 10.4);

const checkedSkirt = run({ mode: 'check', unit: 'm', tarpWidth: '4', tarpLength: '2.6', height: '1.2', skirt: '0.2', overhang: '0.1' });
assert.equal(checkedSkirt.span, 2.68, 'half-width 1.8 m for the panel');
assert.equal(checkedSkirt.pitch, 41.8);
assert.equal(checkedSkirt.ridgeLength, 2.4);

// ---- Feet are the same geometry in the entered unit.
const feet = run({ mode: 'size', unit: 'ft', span: '10', length: '8', height: '4' });
assert.equal(feet.unit, 'ft');
assert.equal(feet.tarpWidth, 12.81);
assert.equal(feet.footprint, 80);
assert.equal(feet.fabricArea, 102.45);
assert.equal(feet.pitch, 38.7, 'the pitch is unit-free');

// ---- A 45 degree pitch is the symmetric case.
const square = run({ mode: 'size', unit: 'm', span: '2', length: '2', height: '1' });
assert.equal(square.pitch, 45);
assert.equal(square.slope, 1.41, 'sqrt(2)');
assert.equal(square.tarpWidth, 2.83);

// ---- Seeded sweep against the independent reference.
let seed = 20261130;
const random = () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296;
};
for (let trial = 0; trial < 200; trial += 1) {
  const span = 2 + random() * 9;
  const height = 0.3 + random() * Math.min(5.5, span * 0.8);
  const length = 1 + random() * 10;
  const skirt = random() < 0.5 ? 0 : random() * 1.4;
  const overhang = random() < 0.5 ? 0 : random() * 1.9;
  const input = {
    mode: 'size', unit: 'm',
    span: span.toFixed(2), height: height.toFixed(2), length: length.toFixed(2),
    skirt: skirt.toFixed(2), overhang: overhang.toFixed(2)
  };
  const result = run(input);
  const reference = referenceSize(Number(input.span), Number(input.height), Number(input.length),
    Number(input.skirt), Number(input.overhang));
  near(result.tarpWidth, reference.tarpWidth, 'reference width, trial ' + trial);
  near(result.tarpLength, reference.tarpLength, 'reference length, trial ' + trial);
  near(result.pitch, reference.pitch, 'reference pitch, trial ' + trial, 0.05);
  near(result.footprint, reference.footprint, 'reference footprint, trial ' + trial);
  near(result.fabricArea, reference.fabricArea, 'reference area, trial ' + trial);
  assert.ok(result.tarpWidth >= 2 * result.slope - 0.03, 'the tarp is at least the two panels wide');

  // The tarp it asks for must pitch back over the same span, where that tarp
  // still fits the page's own 12 m input cap.
  if (result.tarpWidth <= 12 && result.tarpLength <= 12) {
    const back = run({
      mode: 'check', unit: 'm',
      tarpWidth: result.tarpWidth.toFixed(2), tarpLength: result.tarpLength.toFixed(2),
      height: input.height, skirt: input.skirt, overhang: input.overhang
    });
    near(back.span, Number(input.span), 'round trip span, trial ' + trial, 0.02);
    near(back.ridgeLength, Number(input.length), 'round trip ridge, trial ' + trial, 0.02);
  }
}

// ---- The check direction against its own reference.
for (const probe of [
  ['4', '2.6', '1.2', '0', '0'],
  ['4', '2.6', '1.2', '0.2', '0.1'],
  ['6', '4', '2', '0.5', '0.4'],
  ['3.5', '2', '1', '0', '0.3']
]) {
  const result = run({ mode: 'check', unit: 'm', tarpWidth: probe[0], tarpLength: probe[1], height: probe[2], skirt: probe[3], overhang: probe[4] });
  const reference = referenceCheck(Number(probe[0]), Number(probe[1]), Number(probe[2]), Number(probe[3]), Number(probe[4]));
  near(result.span, reference.span, 'reference check span ' + probe.join('/'));
  near(result.pitch, reference.pitch, 'reference check pitch ' + probe.join('/'), 0.05);
  near(result.footprint, reference.footprint, 'reference check footprint ' + probe.join('/'));
}

// ---- Warnings are advice, not refusals.
assert.deepEqual(run({ mode: 'size', unit: 'm', span: '1.6', length: '2', height: '1.4' }).warnings,
  ['A pitch above 60 degrees sheds water well but catches wind; guy out the ridge and edges.']);
assert.deepEqual(run({ mode: 'size', unit: 'm', span: '10', length: '4', height: '1' }).warnings,
  ['A pitch under 20 degrees can sag and pool water; tighten the ridge and add a centre pole.']);
assert.deepEqual(run({ mode: 'size', unit: 'm', span: '2', length: '2', height: '1' }).warnings, [],
  '45 degrees is inside both warning bands');

// ---- Refusals stay specific.
assert.equal(failure({ mode: 'size', unit: 'm', span: '1.2', length: '2', height: '1.2' }),
  'Ridge height must stay below the ground span, or the walls become vertical.');
assert.equal(failure({ mode: 'size', unit: 'm', span: '3', length: '2.4', height: '' }),
  'Ridge height is empty; enter a number in metres.');
assert.equal(failure({ mode: 'size', unit: 'm', span: '1,000', length: '2.4', height: '1.2' }),
  'Ground span contains a thousands separator; write 1000, not 1,000.');
assert.equal(failure({ mode: 'size', unit: 'm', span: '3e0', length: '2.4', height: '1.2' }),
  'Ground span uses an exponent; write a plain decimal number such as 1.2.');
assert.equal(failure({ mode: 'size', unit: 'm', span: '3.0.0', length: '2.4', height: '1.2' }),
  'Ground span has more than one decimal point.');
assert.equal(failure({ mode: 'size', unit: 'm', span: '-3', length: '2.4', height: '1.2' }),
  'Ground span cannot be negative.');
assert.equal(failure({ mode: 'size', unit: 'm', span: '13', length: '2.4', height: '1.2' }),
  'Ground span must be between 0.5 and 12 metres.');
assert.equal(failure({ mode: 'check', unit: 'm', tarpWidth: '4', tarpLength: '2.6', height: '2.1' }),
  'Ridge height 2.10 metres needs a tarp wider than 4.20 metres; this one is 4.00 metres wide.');
assert.equal(failure({ mode: 'check', unit: 'm', tarpWidth: '4', tarpLength: '2.6', height: '1.2', overhang: '1.4' }),
  'End overhang uses the whole tarp length; shorten it or use a longer tarp.');
assert.equal(failure({ mode: 'check', unit: 'm', tarpWidth: '3', tarpLength: '2.6', height: '1.2', skirt: '1.5' }),
  'Ground skirt uses the whole half-width, leaving no roof; lower the skirt.');
assert.equal(failure({ mode: 'size', unit: 'yd', span: '3', length: '2.4', height: '1.2' }),
  'Pick metres or feet.');
assert.equal(failure({ mode: 'build', unit: 'm', span: '3', length: '2.4', height: '1.2' }),
  'Pick size a tarp or check my tarp.');

// ---- Limits are inclusive.
assert.equal(run({ mode: 'size', unit: 'm', span: '12', length: '12', height: '6' }).tarpWidth, 16.97);
assert.equal(run({ mode: 'size', unit: 'm', span: '0.5', length: '0.5', height: '0.2' }).tarpWidth, 0.64);
assert.equal(run({ mode: 'size', unit: 'm', span: '3', length: '2.4', height: '1.2', overhang: '2' }).tarpLength, 6.4);
assert.equal(run({ mode: 'size', unit: 'ft', span: '40', length: '40', height: '20' }).pitch, 45);

// ---- Catalog replay.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');
assert.equal(record.name, 'A-Frame Tarp Calculator');
assert.equal(record.category, 'Sports & Outdoors');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.deepEqual(record.sources, [], 'flat-panel geometry, so no citation is invented');
assert.equal(record.testCases.length, 24, '24 catalog cases');
assert.equal(record.testCases.filter((entry) => entry.kind === 'golden').length, 10);
assert.equal(record.testCases.filter((entry) => entry.kind === 'boundary').length, 4);
assert.equal(record.testCases.filter((entry) => entry.kind === 'validation').length, 10);

for (const testCase of record.testCases) {
  const input = Object.assign({}, testCase.input);
  if (testCase.expected.error) {
    assert.equal(failure(input), testCase.expected.error, 'refusal: ' + testCase.name);
    continue;
  }
  const result = run(input);
  for (const key of ['span', 'slope', 'pitch', 'tarpWidth', 'tarpLength', 'ridgeLength', 'footprint', 'fabricArea']) {
    if (testCase.expected[key] !== undefined) {
      near(result[key], testCase.expected[key], testCase.name + ' ' + key, key === 'pitch' ? 0.05 : 0.006);
    }
  }
  if (testCase.expected.warnings !== undefined) {
    assert.deepEqual(result.warnings, testCase.expected.warnings, testCase.name + ' warnings');
  }
}

// ---- The catalog is the single place a slug, name or alias may live.
const names = new Map();
for (const tool of catalog.tools) {
  for (const value of [tool.name, ...(tool.aliases || [])]) {
    const key = value.toLowerCase();
    if (!names.has(key)) names.set(key, new Set());
    names.get(key).add(tool.slug);
  }
}
for (const value of [record.name, ...record.aliases]) {
  const owners = names.get(value.toLowerCase());
  assert.equal(owners.size, 1, 'name or alias belongs to one tool: ' + value);
  assert.ok(owners.has(slug), 'name or alias belongs to this tool: ' + value);
}

// ---- Catalog totals and the category this tool joins.
assert.equal(catalog.tools.length, 2788, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2527, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Sports & Outdoors').length, 68, 'Sports count');

// ---- Page contract.
assert.ok(/<h1>A-Frame Tarp Calculator<\/h1>/.test(html), 'heading');
assert.ok(/<form id="tarp-form" novalidate>/.test(html), 'form');
for (const id of ['unit', 'span', 'length', 'tarp-width', 'tarp-length', 'height', 'skirt', 'overhang',
  'err', 'run', 'clear', 'status', 'out', 'result-label', 'headline', 'stats', 'notes', 'warn']) {
  assert.ok(html.includes('id="' + id + '"'), 'element id: ' + id);
}
for (const label of ['Ground span, edge to edge', 'Shelter length along the ridge', 'Tarp width, across the ridge',
  'Tarp length, along the ridge', 'Ridge height above the ground']) {
  assert.ok(html.includes('>' + label + '</label>'), 'label: ' + label);
}
assert.ok(/<input type="radio" name="mode" id="m-check" value="check">/.test(html), 'check radio');
assert.ok(/<label for="m-check">Check my tarp<\/label>/.test(html), 'check label');
assert.ok(/<button type="submit" id="run">Calculate tarp<\/button>/.test(html), 'submit button');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/\[hidden\]\{display:none !important\}/.test(html), 'hidden panels stay hidden');
assert.ok(/the square root of \(S\/2\)/.test(html), 'the method note states the panel geometry');
assert.ok(/0\.5 to 12 m/.test(html) || /0\.5 to 12/.test(html), 'the span range is stated');
assert.ok(!/https?:\/\//.test(html), 'no off-site links or requests');
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'no inline event handlers');
