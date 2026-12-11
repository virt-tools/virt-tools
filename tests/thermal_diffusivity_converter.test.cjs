/* Thermal diffusivity converter: exact unit factors, formatting, golden conversions,
   random round trips, validation messages, catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'thermal-diffusivity-converter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* thermal-diffusivity-core:start */';
const endMarker = '/* thermal-diffusivity-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = ThermalDiffusivityCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (value, from, to) => plain(C.parse(value, from, to));
const failure = (value, from, to) => {
  try { run(value, from, to); } catch (error) { return error.message; }
  return null;
};

// ---- Exact definitions and the unit table.
assert.equal(C.FOOT_METRES, 0.3048);
assert.equal(C.SQUARE_FOOT_SQUARE_METRES, 0.09290304);
assert.equal(C.SQUARE_INCH_SQUARE_METRES, 0.00064516);
assert.ok(Math.abs(C.SQUARE_FOOT_PER_HOUR - 0.0000258064) <= 1e-15, 'NIST square foot per hour factor');
assert.equal(C.MAX_BASE, 1000000);
assert.equal(C.SIGNIFICANT_DIGITS, 6);
assert.equal(C.DEFAULT_VALUE, '1');
assert.equal(C.DEFAULT_FROM, 'ft2-h');
assert.equal(C.DEFAULT_TO, 'm2-s');
assert.deepEqual(plain(C.UNITS.map((unit) => [unit.id, unit.symbol])), [
  ['m2-s', 'm\u00b2/s'],
  ['mm2-s', 'mm\u00b2/s'],
  ['cm2-s', 'cm\u00b2/s'],
  ['ft2-s', 'ft\u00b2/s'],
  ['ft2-h', 'ft\u00b2/h'],
  ['in2-s', 'in\u00b2/s']
]);

// ---- Every scale follows from the SI base by definition, not from a hand-typed number.
const SQ_FOOT = 0.3048 * 0.3048;
const SQ_INCH = 0.0254 * 0.0254;
const EXPECTED_SCALES = {
  'm2-s': 1,
  'mm2-s': 1e-6,
  'cm2-s': 1e-4,
  'ft2-s': SQ_FOOT,
  'ft2-h': SQ_FOOT / 3600,
  'in2-s': SQ_INCH
};
for (const unit of C.UNITS) {
  assert.ok(Math.abs(unit.scale - EXPECTED_SCALES[unit.id]) <= Math.abs(EXPECTED_SCALES[unit.id]) * 1e-15,
    unit.id + ' scale');
}
assert.equal(C.unitOf('nonsense').id, 'm2-s', 'an unknown unit falls back to SI');
assert.equal(C.unitOf(null).id, 'm2-s', 'a missing unit falls back to SI');
assert.equal(C.unitOf(' FT2-H ').id, 'ft2-h', 'unit ids are case-folded and trimmed');

// ---- Formatting: six significant digits, trailing zeros trimmed, thousands grouped.
assert.equal(C.format(0), '0');
assert.equal(C.format(1), '1');
assert.equal(C.format(0.5), '0.5');
assert.equal(C.format(0.0000258064), '0.0000258064');
assert.equal(C.format(0.09290304), '0.092903');
assert.equal(C.format(645.16), '645.16');
assert.equal(C.format(38750.077500155), '38,750.1');
assert.equal(C.format(4.518142786285572), '4.51814');
assert.equal(C.format(0.000000746667), '7.46667e-7');
assert.equal(C.format(0.000001), '0.000001');
assert.equal(C.format(1e-7), '1e-7');
assert.equal(C.format(1e12), '1e12');
assert.equal(C.format(-2.5), '-2.5', 'the formatter itself keeps a sign');

// ---- Base conversion helpers.
assert.ok(Math.abs(C.toBase(1, 'ft2-s') - 0.09290304) < 1e-15);
assert.ok(Math.abs(C.toBase(1, 'ft2-h') - 2.58064e-5) < 1e-20);
assert.ok(Math.abs(C.fromBase(1, 'ft2-h') - 1 / 2.58064e-5) < 1e-9);
assert.ok(Math.abs(C.fromBase(0.0001, 'cm2-s') - 1) < 1e-12);
assert.ok(Math.abs(C.fromBase(0.0001, 'unknown') - 0.0001) < 1e-18, 'unknown target falls back to SI');

// Every ordered pair round trips through the base unit.
for (const from of C.UNITS) {
  for (const to of C.UNITS) {
    const result = C.convert(3.14159, from.id, to.id);
    const back = C.convert(result.result, to.id, from.id);
    assert.ok(Math.abs(back.result - 3.14159) < 1e-12, from.id + ' -> ' + to.id + ' round trip');
  }
}

// ---- Golden conversions, each derived independently from 0.3048 m per foot and 0.0254 m per inch.
const REFERENCE = [
  { value: '1', from: 'ft2-h', to: 'm2-s', toText: '0.0000258064 m\u00b2/s' },
  { value: '1', from: 'ft2-s', to: 'm2-s', toText: '0.092903 m\u00b2/s' },
  { value: '1', from: 'in2-s', to: 'mm2-s', toText: '645.16 mm\u00b2/s' },
  { value: '1', from: 'cm2-s', to: 'mm2-s', toText: '100 mm\u00b2/s' },
  { value: '1', from: 'm2-s', to: 'ft2-h', toText: '38,750.1 ft\u00b2/h' },
  { value: '0.000116597', from: 'm2-s', to: 'ft2-h', toText: '4.51814 ft\u00b2/h' },
  { value: '0.000000147', from: 'm2-s', to: 'mm2-s', toText: '0.147 mm\u00b2/s' },
  { value: '0', from: 'm2-s', to: 'ft2-s', toText: '0 ft\u00b2/s' },
  { value: '1,000', from: 'mm2-s', to: 'm2-s', toText: '0.001 m\u00b2/s' },
  { value: '.5', from: 'cm2-s', to: 'm2-s', toText: '0.00005 m\u00b2/s' },
  { value: '123.456789', from: 'm2-s', to: 'm2-s', toText: '123.457 m\u00b2/s' },
  { value: '10', from: 'ft2-s', to: 'in2-s', toText: '1,440 in\u00b2/s' }
];
for (const item of REFERENCE) {
  const result = run(item.value, item.from, item.to);
  assert.equal(result.toText, item.toText, item.value + ' ' + item.from + ' -> ' + item.to);
  assert.equal(result.equation,
    C.format(Number(item.value.replace(/,/g, ''))) + ' ' + C.unitOf(item.from).symbol + ' = ' + item.toText,
    item.value + ' ' + item.from + ' equation');
  const expected = Number(item.value.replace(/,/g, '')) * EXPECTED_SCALES[item.from] / EXPECTED_SCALES[item.to];
  assert.ok(Math.abs(result.result - expected) <= Math.abs(expected) * 1e-12 + 1e-300,
    item.value + ' ' + item.from + ' -> ' + item.to + ' value');
}

// ---- The identity case never drifts and keeps six digits.
const identity = run('0.000123456789', 'm2-s', 'm2-s');
assert.equal(identity.result, 0.000123456789);
assert.equal(identity.toText, '0.000123457 m\u00b2/s');

// ---- Reference table: typical values near 300 K, pinned and descending.
assert.deepEqual(plain(C.TYPICAL.map((item) => [item.name, item.alpha])), [
  ['Copper, pure', 0.000116597],
  ['Aluminium, pure', 0.0000970563],
  ['Air at 300 K', 0.0000224878],
  ['Carbon steel, AISI 1010', 0.0000187991],
  ['Window glass', 0.000000746667],
  ['Water, liquid at 300 K', 0.000000147127]
]);
for (let index = 1; index < C.TYPICAL.length; index += 1) {
  assert.ok(C.TYPICAL[index].alpha <= C.TYPICAL[index - 1].alpha, 'typical values run from fast to slow');
}
const footHour = C.unitOf('ft2-h');
assert.equal(C.format(C.fromBase(0.000116597, footHour)), '4.51814');
assert.equal(C.format(C.fromBase(0.000000147127, footHour)), '0.00570118');

// ---- Range edges and refusals.
assert.equal(run('1000000', 'm2-s', 'm2-s').toText, '1,000,000 m\u00b2/s');
assert.equal(run('1000000000', 'mm2-s', 'm2-s').toText, '1,000 m\u00b2/s');
assert.equal(failure('1000001', 'm2-s', 'm2-s'), 'Enter a value of at most 1,000,000 m\u00b2/s.');
assert.equal(failure('2000000000000', 'mm2-s', 'm2-s'), 'Enter a value of at most 1,000,000 m\u00b2/s.');
assert.equal(run('0', 'ft2-h', 'in2-s').toText, '0 in\u00b2/s');

// ---- Input parsing.
assert.equal(failure('', 'm2-s', 'ft2-s'), 'Enter a thermal diffusivity value to convert.');
assert.equal(failure('   ', 'm2-s', 'ft2-s'), 'Enter a thermal diffusivity value to convert.');
assert.equal(failure(null, 'm2-s', 'ft2-s'), 'Enter a thermal diffusivity value to convert.');
assert.equal(failure(undefined, 'm2-s', 'ft2-s'), 'Enter a thermal diffusivity value to convert.');
assert.equal(failure('abc', 'm2-s', 'ft2-s'), 'Enter the value as a number, such as 1.');
assert.equal(failure('1 m2/s', 'm2-s', 'ft2-s'), 'Enter the value as a number, such as 1.');
assert.equal(failure('1e-7', 'm2-s', 'ft2-s'), 'Enter the value as a number, such as 1.');
assert.equal(failure('1.2.3', 'm2-s', 'ft2-s'), 'Enter the value as a number, such as 1.');
assert.equal(failure('1,00', 'm2-s', 'ft2-s'), 'Enter the value as a number, such as 1.');
assert.equal(failure('-1', 'm2-s', 'ft2-s'), 'Thermal diffusivity cannot be negative.');
assert.equal(failure('-0.001', 'cm2-s', 'm2-s'), 'Thermal diffusivity cannot be negative.');
assert.equal(run(' 1 ', 'ft2-h', 'm2-s').toText, '0.0000258064 m\u00b2/s', 'whitespace is trimmed');
assert.equal(run('1,000', 'ft2-h', 'm2-s').toText, '0.0258064 m\u00b2/s', 'grouped thousands are accepted');

// ---- Numeric (non-string) input from a sweep is accepted when finite.
assert.equal(run(1, 'ft2-h', 'm2-s').toText, '0.0000258064 m\u00b2/s');

// ---- Random values: linear in the base unit, stable formatted round trips.
let seed = 20261130;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
for (let iteration = 0; iteration < 240; iteration += 1) {
  const places = iteration % 4;
  const value = Number((random() * 2).toFixed(places));
  const unit = C.UNITS[iteration % C.UNITS.length];
  const target = C.UNITS[(iteration * 3 + 5) % C.UNITS.length];
  const label = 'random ' + value + ' ' + unit.id + ' -> ' + target.id;
  const result = run(String(value), unit.id, target.id);

  assert.equal(result.base, value * unit.scale, label + ' base');
  const slack = Math.abs(result.base) * 1e-12 + 1e-300;
  assert.ok(Math.abs(result.result * target.scale - result.base) <= slack || result.base === 0,
    label + ' back to base');
  assert.ok(Math.abs(result.result - result.base / target.scale) <= slack / target.scale || result.base === 0,
    label + ' quotient');
  assert.match(result.toText, /^[\d,]+(?:\.\d+)?(?:e[+-]?\d+)? \S+$/, label + ' text shape');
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
assert.equal(catalog.tools.length, 2883, 'catalog records');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'slug must exist exactly once');
assert.equal(record.name, 'Thermal Diffusivity Converter');
assert.equal(record.category, 'Converters');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.icon, '\u{1f321}');
assert.equal(record.added, '2026-11-30T04:12:00Z');
assert.equal(record.reviewedAt, null);
assert.ok(record.method.includes('0.09290304'), 'method states the square-foot factor');
assert.ok(record.method.includes('0.00064516'), 'method states the square-inch factor');
assert.ok(record.method.includes('0.0000258064'), 'method states the square-foot-per-hour factor');
assert.ok(record.method.includes('1,000,000'), 'method states the ceiling');
assert.ok(record.method.length > 900, 'method documented');
assert.ok(record.description.length > 80, 'description is descriptive');
assert.equal(record.sources.length, 1, 'one verified citation');
assert.ok(record.sources[0].url.startsWith('https://www.nist.gov/'), 'citation points at NIST');
assert.ok(record.sources[0].title.includes('thermal diffusivity'), 'citation names the quantity');
assert.equal(record.testCases.length, 16, 'catalog case count');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'golden').length, 12, 'twelve golden cases');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'validation').length, 4, 'four validation cases');
for (const testCase of record.testCases) {
  const { value, from, to } = testCase.input;
  if (testCase.kind === 'validation') {
    assert.equal(failure(value, from, to), testCase.expected.error, testCase.name);
    continue;
  }
  const result = run(value, from, to);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (typeof expected === 'number') {
      assert.ok(Math.abs(result[key] - expected) <= Math.abs(expected) * 1e-12 + 1e-300,
        testCase.name + ' ' + key);
    } else {
      assert.deepEqual(result[key], expected, testCase.name + ' ' + key);
    }
  }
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
for (const tag of ['thermal', 'diffusivity', 'heat-transfer', 'unit-conversion']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}

// ---- Page contract: shared shell, labelled controls, one action, live result.
for (const needle of [
  '/assets/theme-init.js', '/assets/style.css', '/assets/app.js',
  '<div id="site-header"></div>', '<h1>Thermal Diffusivity Converter</h1>',
  'id="convert-form"', 'id="value"', 'id="from-unit"', 'id="to-unit"',
  'id="swap"', 'id="err"', 'id="out"', 'id="typical-body"',
  'aria-live="polite"', 'inputmode="decimal"', 'novalidate'
]) {
  assert.ok(html.includes(needle), 'page contains ' + needle);
}
assert.equal((html.match(/<select id="from-unit">/g) || []).length, 1);
assert.equal((html.match(/<option value="/g) || []).length, 12, 'six units on each side');
assert.ok(!html.includes('<script src="http'), 'no third-party script');
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage/.test(html), 'no network or storage');
assert.ok(html.includes('min-height:46px'), 'controls stay touch sized');
assert.ok(html.includes('@media (max-width:560px)'), 'mobile layout query present');
console.log('thermal diffusivity converter: all assertions passed');
