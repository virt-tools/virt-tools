/* Moment of inertia converter: exact unit factors, published definitions,
   formatting, golden conversions, random round trips, validation messages,
   catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'moment-of-inertia-unit-converter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* moment-of-inertia-core:start */';
const endMarker = '/* moment-of-inertia-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = MomentOfInertiaCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (value, from, to) => plain(C.parse(value, from, to));
const failure = (value, from, to) => {
  try { run(value, from, to); } catch (error) { return error.message; }
  return null;
};

// ---- Exported constants and the unit table.
assert.equal(C.SIGNIFICANT_DIGITS, 6);
assert.equal(C.KG_PER_POUND, 0.45359237);
assert.equal(C.KG_PER_OUNCE, 0.028349523125);
assert.equal(C.POUND_FORCE_NEWTONS, 4.4482216152605);
assert.equal(C.FOOT_METRES, 0.3048);
assert.equal(C.INCH_METRES, 0.0254);
assert.equal(C.CENTIMETRE_METRES, 0.01);
assert.equal(C.MILLIMETRE_METRES, 0.001);
assert.equal(C.MAX_BASE, 1000000000);
assert.equal(C.DEFAULT_VALUE, '1');
assert.equal(C.DEFAULT_FROM, 'kg-m2');
assert.equal(C.DEFAULT_TO, 'lb-ft2');
assert.deepEqual(plain(C.UNITS.map((unit) => [unit.id, unit.symbol])), [
  ['kg-m2', 'kg\u00b7m\u00b2'],
  ['kg-cm2', 'kg\u00b7cm\u00b2'],
  ['kg-mm2', 'kg\u00b7mm\u00b2'],
  ['g-cm2', 'g\u00b7cm\u00b2'],
  ['lb-ft2', 'lb\u00b7ft\u00b2'],
  ['lb-in2', 'lb\u00b7in\u00b2'],
  ['oz-in2', 'oz\u00b7in\u00b2'],
  ['slug-ft2', 'slug\u00b7ft\u00b2'],
  ['slug-in2', 'slug\u00b7in\u00b2']
]);

// ---- Every scale follows from the base kg m2 by definition.
const POUND = 0.45359237;
const OUNCE = 0.028349523125;
const FOOT = 0.3048;
const INCH = 0.0254;
const CM = 0.01;
const MM = 0.001;
const SLUG = 4.4482216152605 / FOOT;
const EXPECTED_SCALES = {
  'kg-m2': 1,
  'kg-cm2': CM * CM,
  'kg-mm2': MM * MM,
  'g-cm2': 0.001 * CM * CM,
  'lb-ft2': POUND * FOOT * FOOT,
  'lb-in2': POUND * INCH * INCH,
  'oz-in2': OUNCE * INCH * INCH,
  'slug-ft2': SLUG * FOOT * FOOT,
  'slug-in2': SLUG * INCH * INCH
};
for (const unit of C.UNITS) {
  assert.ok(Math.abs(unit.scale - EXPECTED_SCALES[unit.id]) < 1e-15, unit.id + ' scale');
}

// ---- The factors must reproduce the published definitions and rounded factors.
assert.ok(Math.abs(C.KG_PER_SLUG - 14.593902937206364) < 1e-12, 'one slug is 14.59390294 kg');
assert.ok(Math.abs(C.unitOf('slug-ft2').scale - 1.3558179483314004) < 1e-15,
  'one slug square foot is 1.355817948 kg m2');
assert.ok(Math.abs(C.unitOf('lb-ft2').scale - 0.0421401100938048) < 1e-15,
  'one pound square foot is 0.04214011 kg m2');
assert.ok(Math.abs(C.unitOf('lb-in2').scale - 0.0002926396534292) < 1e-15,
  'one pound square inch is 0.0002926397 kg m2');
assert.ok(Math.abs(C.unitOf('oz-in2').scale - 0.000018289978339325) < 1e-15,
  'one ounce square inch is 0.00001828998 kg m2');
assert.equal(C.unitOf('nonsense').id, 'kg-m2', 'an unknown unit falls back to SI');
assert.equal(C.unitOf(null).id, 'kg-m2', 'a missing unit falls back to SI');
assert.equal(C.unitOf(' LB-FT2 ').id, 'lb-ft2', 'unit ids are case-folded and trimmed');

// ---- Formatting: six significant digits, trailing zeros trimmed, thousands grouped.
assert.equal(C.format(0), '0');
assert.equal(C.format(23.730360404231934), '23.7304');
assert.equal(C.format(0.0421401100938048), '0.0421401');
assert.equal(C.format(0.0002926396534292), '0.00029264');
assert.equal(C.format(10000000), '10,000,000');
assert.equal(C.format(1e-7), '1e-7');
assert.equal(C.format(421.401100938048), '421.401');
assert.equal(C.format(3), '3');
assert.equal(C.format(737562149.2772654), '737,562,149');

// ---- Conversions: the definition of each unit, in both directions.
assert.deepEqual(run('1', 'kg-m2', 'lb-ft2'), {
  value: 1,
  from: 'kg-m2',
  to: 'lb-ft2',
  base: 1,
  result: 23.730360404231934,
  fromText: '1 kg\u00b7m\u00b2',
  toText: '23.7304 lb\u00b7ft\u00b2',
  equation: '1 kg\u00b7m\u00b2 = 23.7304 lb\u00b7ft\u00b2',
  fromLabel: 'Kilogram square metre',
  toLabel: 'Pound square foot'
});
assert.equal(run('10', 'lb-ft2', 'kg-m2').toText, '0.421401 kg\u00b7m\u00b2');
assert.equal(run('1', 'slug-ft2', 'kg-m2').toText, '1.35582 kg\u00b7m\u00b2');
assert.equal(run('5000', 'g-cm2', 'kg-m2').toText, '0.0005 kg\u00b7m\u00b2');
assert.equal(run('250', 'kg-cm2', 'lb-in2').toText, '85.4293 lb\u00b7in\u00b2');
assert.equal(run('3', 'oz-in2', 'g-cm2').toText, '548.699 g\u00b7cm\u00b2');
assert.equal(run('2.5', 'slug-in2', 'lb-ft2').toText, '0.558577 lb\u00b7ft\u00b2');
assert.equal(run('1', 'kg-mm2', 'lb-in2').toText, '0.00341717 lb\u00b7in\u00b2');
assert.equal(run('0', 'kg-m2', 'slug-ft2').toText, '0 slug\u00b7ft\u00b2', 'zero stays zero');

// ---- Identities that only exact factors satisfy.
const close = (a, b, label) => assert.ok(Math.abs(a - b) <= Math.abs(b) * 1e-12 + 1e-15, label);
close(C.unitOf('kg-cm2').scale * 10000, 1, '10000 cm2 in a m2');
close(C.unitOf('kg-mm2').scale * 1000000, 1, 'one million mm2 in a m2');
close(C.unitOf('g-cm2').scale * 10000000, 1, 'ten million g cm2 in a kg m2');
close(C.unitOf('lb-ft2').scale, C.unitOf('lb-in2').scale * 144, '144 square inches in a square foot');
close(C.unitOf('slug-ft2').scale, C.unitOf('slug-in2').scale * 144, '144 square inches in a slug square foot');
close(C.unitOf('slug-ft2').scale / C.unitOf('lb-ft2').scale, 32.17404855643044, 'a slug is 32.17405 lb');
close(run('1', 'kg-m2', 'lb-ft2').result * C.unitOf('lb-ft2').scale, 1, 'lb ft2 round trip');
close(run('12', 'lb-in2', 'kg-m2').base, 12 * 0.0002926396534292, 'pound square inch base');
assert.equal(run('1200', 'kg-cm2', 'kg-m2').toText, '0.12 kg\u00b7m\u00b2', 'grouped input is accepted');
assert.ok(Math.abs(run(' 1200 ', 'kg-cm2', 'kg-m2').result - 0.12) < 1e-15, 'surrounding space is trimmed');
assert.ok(Math.abs(run('.5', 'lb-ft2', 'kg-m2').result - 0.0210700550469024) < 1e-16, 'a leading point is accepted');

// ---- Validation messages are the page's own wording.
assert.equal(failure('', 'kg-m2', 'lb-ft2'), 'Enter a moment of inertia value to convert.');
assert.equal(failure('   ', 'kg-m2', 'lb-ft2'), 'Enter a moment of inertia value to convert.');
assert.equal(failure(null, 'kg-m2', 'lb-ft2'), 'Enter a moment of inertia value to convert.');
assert.equal(failure('abc', 'kg-m2', 'lb-ft2'), 'Enter the value as a number, such as 1.');
assert.equal(failure('1 kg m2', 'kg-m2', 'lb-ft2'), 'Enter the value as a number, such as 1.');
assert.equal(failure('1,2', 'kg-m2', 'lb-ft2'), 'Enter the value as a number, such as 1.');
assert.equal(failure('-5', 'kg-m2', 'lb-ft2'), 'Moment of inertia cannot be negative.');
assert.equal(failure('30000000000', 'lb-ft2', 'kg-m2'), 'Enter a value of at most 1,000,000,000 kg\u00b7m\u00b2.');
assert.equal(failure('1000000000', 'kg-m2', 'lb-ft2'), null, 'the ceiling itself is accepted');
assert.equal(failure('800000000', 'slug-ft2', 'kg-m2'), 'Enter a value of at most 1,000,000,000 kg\u00b7m\u00b2.',
  'the ceiling is checked on the SI base, not on the typed number');

// ---- Random round trips across every ordered pair of units.
let seed = 20261204;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
for (let iteration = 0; iteration < 200; iteration += 1) {
  const places = iteration % 4;
  const value = Number((random() * 400).toFixed(places));
  const unit = C.UNITS[iteration % C.UNITS.length];
  const target = C.UNITS[(iteration * 5 + 2) % C.UNITS.length];
  const label = 'random ' + value + ' ' + unit.id + ' -> ' + target.id;
  const result = run(String(value), unit.id, target.id);

  assert.equal(result.base, value * unit.scale, label + ' base');
  const slack = Math.abs(result.base) * 1e-12 + 1e-12;
  assert.ok(Math.abs(result.result * target.scale - result.base) <= slack, label + ' back to base');
  assert.ok(Math.abs(result.result - result.base / target.scale) <= slack / target.scale, label + ' quotient');
  assert.match(result.toText, /^-?[\d,]+(?:\.\d+)?(?:e[+-]?\d+)? \S+$/, label + ' text shape');
  assert.deepEqual(run(String(value), unit.id, target.id), result, label + ' deterministic');

  const again = run(result.toText.split(' ')[0].replace(/,/g, ''), target.id, unit.id);
  const tolerance = Math.max(Math.abs(value), 1e-12) * 2e-5;
  assert.ok(Math.abs(again.result - value) <= tolerance, label + ' six-digit round trip');
}

// ---- Catalog record and its cases must agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, 2500, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Converters').length, 67,
  'Converters count');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Moment of Inertia Unit Converter');
assert.equal(record.category, 'Converters');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.ok(record.method.includes('browser'), 'method documents local execution');
assert.ok(record.method.includes('0.45359237'), 'method states the exact pound');
assert.ok(record.method.includes('14.59390'), 'method states the slug mass');
assert.ok(record.description.length > 80, 'description is descriptive');
assert.ok(record.sources.length >= 3, 'sources are cited');
for (const source of record.sources) {
  assert.ok(source.title.length > 20, 'a source names the document and the part used');
  assert.match(source.url, /^https:\/\//, 'every source has an absolute https URL');
}
assert.ok(record.sources.some((source) => source.url.includes('nist.gov')), 'NIST SP 811 is cited');
assert.ok(record.sources.some((source) => source.url.includes('Moment_of_inertia')), 'the quantity definition is cited');
assert.ok(record.sources.some((source) => source.url.includes('Slug_(mass)')), 'the slug definition is cited');
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(record.testCases.length, 16, 'catalog case count');
assert.equal(kinds('golden'), 7, 'seven golden cases');
assert.equal(kinds('boundary'), 4, 'four boundary cases');
assert.equal(kinds('validation'), 5, 'five validation cases');
for (const testCase of record.testCases) {
  const { value, from, to } = testCase.input;
  if (testCase.expectedError) {
    assert.equal(failure(value, from, to), testCase.expectedError, testCase.name);
    continue;
  }
  const result = run(value, from, to);
  assert.equal(result.toText, testCase.expected.toText, testCase.name + ' text');
  assert.ok(Math.abs(result.result - testCase.expected.result) <= Math.abs(testCase.expected.result) * 1e-9,
    testCase.name + ' result');
}

// The new record's slug, name and aliases must not collide with any other record.
const keyOwners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!keyOwners.has(folded)) keyOwners.set(folded, new Set());
    keyOwners.get(folded).add(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases)) {
  assert.deepEqual(Array.from(keyOwners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
for (const tag of ['moment-of-inertia', 'rotational-inertia', 'unit-conversion', 'mechanical']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 6, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label for="value">/.test(html), 'the value field has a visible label');
assert.ok(/<label for="from-unit">/.test(html) && /<label for="to-unit">/.test(html), 'both unit pickers have labels');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/inputmode="decimal"/.test(html), 'a numeric keyboard is offered on touch');
assert.ok(/<form id="convert-form" novalidate>/.test(html), 'the form is a real form and does not native-validate');
assert.equal((html.match(/<option value="/g) || []).length, 18, 'nine units in each picker');
for (const unit of C.UNITS) {
  assert.ok(html.includes('<option value="' + unit.id + '"'), 'unit option present: ' + unit.id);
}
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('moment of inertia converter: 9 units, exact factors, 200 random round trips, 16 catalog cases and the page contract pass');
