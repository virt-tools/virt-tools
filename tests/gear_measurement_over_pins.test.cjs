/* Regression checks for the Gear Measurement Over Pins tool: the catalog
   cases, an independent involute-tangency model built by sampling the tooth
   flank, the scaling and parity invariants, the page contract and catalog
   integrity. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'gear-measurement-over-pins';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* gpin-core:start */';
const endMarker = '/* gpin-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = GearPinCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Gear Measurement Over Pins');
assert.equal(record.category, 'Mechanical & Structural Engineering');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.tags.includes('metrology') && record.tags.includes('over-pins'), 'tags name the domain');
assert.ok(record.aliases.length >= 8, 'aliases cover the search spellings');
assert.ok(record.method.length > 1200, 'method records the arithmetic');
assert.ok(typeof record.guidance === 'string' && record.guidance.length > 60, 'guidance states the limits');
assert.equal(record.sources.length, 2, 'two sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 80, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url === 'https://khkgears.net/new/gear_knowledge/gear_technical_reference/tooth-thickness.html'),
  'KHK tooth thickness source');
assert.ok(record.sources.some((source) => source.url === 'https://khkgears.net/wp-content/uploads/2015/10/gear_guide.pdf'),
  'KHK gear guide source');

assert.equal(catalog.tools.length, 2806, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2545, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Mechanical & Structural Engineering').length, 69,
  'Mechanical & Structural Engineering count');

// The slug, name and aliases must not be shared with another record.
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const others = [tool.slug, tool.name, ...(tool.aliases || []), ...(tool.tags || [])].map((value) => value.toLowerCase());
  for (const value of [record.name, ...record.aliases]) {
    assert.ok(!others.includes(value.toLowerCase()), `"${value}" collides with ${tool.slug}`);
  }
}

const failure = (input) => {
  try {
    C.calculate(input);
  } catch (error) {
    return error.message;
  }
  return null;
};

const kinds = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of record.testCases) {
  kinds[testCase.kind] = (kinds[testCase.kind] || 0) + 1;
  if (testCase.kind === 'validation') {
    const message = failure(testCase.input);
    assert.ok(message, `${testCase.name}: expected a refusal`);
    assert.ok(message.includes(testCase.expectedError),
      `${testCase.name}: "${message}" does not mention "${testCase.expectedError}"`);
    continue;
  }
  const result = C.calculate(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    assert.equal(result[key], expected, `${testCase.name}: ${key}`);
  }
  assert.equal(result.rows.length, 8, `${testCase.name}: eight result rows`);
  assert.equal(result.headline, result.measurement.toFixed(3) + ' mm', `${testCase.name}: headline matches the measurement`);
}
assert.equal(kinds.golden, 7, 'seven golden cases');
assert.equal(kinds.boundary, 4, 'four boundary cases');
assert.equal(kinds.validation, 10, 'ten validation cases');
assert.equal(record.testCases.length, 21, 'twenty-one catalog cases');

// ---- Independent model: sample the involute flank of the neighbouring tooth
//      and measure the gap to the page's pin centre. Tangency means the gap
//      equals the pin radius. Nothing here reuses the page's inv/invInverse. ----
const invFn = (x) => Math.tan(x) - x;

function clearance(m, z, alphaDeg, pin, result) {
  const alpha = alphaDeg * Math.PI / 180;
  const rb = m * z * Math.cos(alpha) / 2;
  const ra = m * z / 2 + m;
  const theta = Math.PI / z;
  const px = result.pinRadius * Math.cos(theta);
  const py = result.pinRadius * Math.sin(theta);
  let best = Infinity;
  const steps = 60000;
  for (let i = 0; i <= steps; i += 1) {
    const r = rb + (ra - rb) * i / steps;
    const ar = Math.acos(Math.min(1, rb / r));
    const psi = Math.PI / (2 * z) + invFn(alpha) - invFn(ar);
    const dx = px - r * Math.cos(psi);
    const dy = py - r * Math.sin(psi);
    const d = Math.hypot(dx, dy);
    if (d < best) best = d;
  }
  return best;
}

let checked = 0;
for (const alpha of [14.5, 17.5, 20, 22.5, 25]) {
  for (const m of [0.5, 1, 1.25, 2, 3, 5, 8]) {
    for (let z = 8; z <= 80; z += 7) {
      const result = C.calculate({ module: String(m), teeth: String(z), angle: String(alpha) });
      const gap = clearance(m, z, alpha, result.pin, result);
      assert.ok(Math.abs(gap - result.pin / 2) < 2e-3,
        `m ${m} z ${z} a ${alpha}: flank gap ${gap} vs pin radius ${result.pin / 2}`);
      assert.ok(result.measurement > m * z, 'the pins stand outside the reference circle');
      checked += 1;
    }
  }
}
assert.ok(checked >= 250, `independent tangency model covered ${checked} gears`);

// ---- Scaling and parity invariants ----
for (const [z, alpha] of [[12, 20], [19, 20], [20, 20], [40, 14.5], [31, 25]]) {
  const one = C.calculate({ module: '1', teeth: String(z), angle: String(alpha) });
  const three = C.calculate({ module: '3', teeth: String(z), angle: String(alpha) });
  assert.ok(Math.abs(three.measurement - 3 * one.measurement) <= 0.002,
    `m ${z}/${alpha}: the reading scales with the module`);
  assert.equal(one.odd, z % 2 === 1, `z ${z}: parity`);
  const derived = (one.measurementEven - one.pin) * Math.cos(Math.PI / (2 * z)) + one.pin;
  assert.ok(Math.abs(derived - one.measurementOdd) <= 0.002,
    `z ${z}: the odd reading is the even one taken on the chord between two spaces`);
  assert.ok(one.measurementOdd < one.measurementEven, `z ${z}: the odd reading is the shorter one`);
}

// A blank pin is the KHK default of 1.7 x module, and the KHK worked example
// (m = 1, z = 20, 20 degrees, 1.7 mm pin) reads 22.2941 mm.
assert.equal(C.calculate({}).pin, 1.7);
assert.equal(C.calculate({ module: '2', teeth: '16' }).pin, 3.4);
assert.ok(Math.abs(C.calculate({}).measurement - 22.2941) <= 0.001, 'the published example is reproduced');

// The pin diameter must not change the geometry it is measured against.
const base = C.calculate({});
for (const pin of ['1.7', '1.75', '1.8']) {
  const other = C.calculate({ pin });
  assert.equal(other.referenceDiameter, base.referenceDiameter, 'a different pin does not move the gear');
  assert.equal(other.baseDiameter, base.baseDiameter, 'the base diameter is independent of the pin');
}

// ---- Input handling ----
assert.equal(C.calculate({ module: '1,5', teeth: '20', pin: '2,55' }).pin, 2.55, 'a decimal comma is accepted');
assert.equal(C.calculate({ module: 1.5, teeth: 20 }).pin, 2.55, 'numbers are accepted directly');
assert.equal(C.calculate({ teeth: '20.0' }).teeth, 20, 'a whole number written with a decimal point is accepted');
assert.ok(failure({ pin: '1e3' }), 'exponent notation is refused');
assert.equal(failure({ module: '', teeth: '' }), null, 'blank fields fall back to the defaults');
assert.equal(C.calculate({ module: '', teeth: '', angle: '', pin: '' }).teeth, 20, 'blank fields use the defaults');

// ---- Refusals the page must not guess at ----
const refusals = [
  [{ angle: '10' }, 'pressure angle between 12 and 30'],
  [{ teeth: '401' }, 'whole number between 4 and 400'],
  [{ module: '0.05' }, 'module between 0.1 and 100'],
  [{ pin: '-1' }, 'greater than zero'],
  [{ pin: '0,0' }, 'greater than zero'],
  [{ pin: '1.1' }, 'would drop to the root'],
  [{ pin: '1.2' }, 'below the tip circle'],
  [{ pin: '7' }, 'too large'],
  [{ pin: '1.6' }, 'below the tip circle'],
];
for (const [input, expected] of refusals) {
  const message = failure(input);
  assert.ok(message, `${JSON.stringify(input)} should be refused`);
  assert.ok(message.includes(expected), `${JSON.stringify(input)}: "${message}" does not mention "${expected}"`);
}

// A pin that is too small for one gear may be right for a coarser one.
assert.ok(failure({ module: '1', teeth: '20', pin: '0.5' }), 'a small pin is refused on a fine gear');
assert.ok(C.calculate({ module: '0.3', teeth: '20', pin: '0.5' }).measurement > 0, 'the same pin works on a 0.3 module gear');

// ---- Page contract ----
const markup = html.replace(/<script(?![^>]*\bsrc=)[^>]*>[\s\S]*?<\/script>/gi, '');
assert.equal((markup.match(/<h1\b/g) || []).length, 1, 'one h1');
assert.match(markup, /<form id="gpin-form" novalidate>/, 'the form is present');
assert.match(markup, /aria-live="polite"/, 'the result is annunciated');
for (const field of ['module', 'teeth', 'angle', 'pin']) {
  assert.match(markup, new RegExp(`<label for="${field}">`), `the ${field} field is labelled`);
  assert.match(markup, new RegExp(`<input[^>]*id="${field}"`), `the ${field} input exists`);
}
assert.match(markup, /min-height:46px/, 'the button is touch sized');
assert.ok(!/https?:\/\//.test(html), 'the page makes no external reference');
assert.ok(!/localStorage|sessionStorage|indexedDB/.test(html), 'nothing is stored');
assert.ok(!/fetch\(|XMLHttpRequest|navigator\.sendBeacon/.test(html), 'nothing is sent');
assert.ok(html.includes('id="site-header"') && html.includes('/assets/app.js'), 'shared header and app script');
assert.ok(!/class="back"/.test(html), 'no page-level back link: the shell injects the breadcrumb');

// Results keep three decimals regardless of size.
for (const input of [{}, { module: '100', teeth: '400' }, { module: '0.1', teeth: '4' }]) {
  const result = C.calculate(input);
  assert.equal(result.headline, result.measurement.toFixed(3) + ' mm', 'three decimals on the headline');
}

console.log(`gear measurement over pins: ${record.testCases.length} catalog cases and ${checked} tangency-modelled gears pass`);
