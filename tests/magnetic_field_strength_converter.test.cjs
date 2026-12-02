/* Magnetic field strength: exact oersted factor, six-digit formatting, golden
   conversions, random round trips, the free-space relation, validation messages,
   catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'magnetic-field-strength-converter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* magnetic-strength-core:start */';
const endMarker = '/* magnetic-strength-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = MagneticStrengthCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (value, from, to) => plain(C.parse(value, from, to));
const failure = (value, from, to) => {
  try { run(value, from, to); } catch (error) { return error.message; }
  return null;
};

// ---- Constants and the unit table.
assert.equal(C.SIGNIFICANT_DIGITS, 6);
assert.equal(C.MAX_BASE, 1000000000);
assert.equal(C.DEFAULT_VALUE, '100');
assert.equal(C.DEFAULT_FROM, 'ka-m');
assert.equal(C.DEFAULT_TO, 'oe');
assert.deepEqual(plain(C.UNITS.map((unit) => [unit.id, unit.symbol])), [
  ['a-m', 'A/m'],
  ['ka-m', 'kA/m'],
  ['a-cm', 'A/cm'],
  ['oe', 'Oe'],
  ['koe', 'kOe']
]);

// ---- The oersted factor follows from the definition, and agrees with NIST's printed value.
const AMP_PER_OE = 1000 / (4 * Math.PI);
assert.ok(Math.abs(C.AMPERES_PER_OERSTED - AMP_PER_OE) < 1e-12, 'oersted factor');
assert.ok(Math.abs(C.AMPERES_PER_OERSTED - 79.57747154594767) < 1e-12, 'oersted factor value');
assert.ok(Math.abs(C.AMPERES_PER_OERSTED - 79.57747) / 79.57747 < 5e-8,
  'the exact ratio agrees with the 7.957 747 E+01 printed in NIST SP 811 Appendix B.9');
assert.ok(Math.abs(C.MU0 - 4 * Math.PI * 1e-7) < 1e-20, 'conventional vacuum permeability');
assert.ok(Math.abs(C.MU0 - 1.2566370614359173e-6) < 1e-18, 'mu0 value');

const EXPECTED_SCALES = {
  'a-m': 1,
  'ka-m': 1000,
  'a-cm': 100,
  oe: AMP_PER_OE,
  koe: AMP_PER_OE * 1000
};
for (const unit of C.UNITS) {
  const expected = EXPECTED_SCALES[unit.id];
  assert.ok(Math.abs(unit.scale - expected) <= Math.abs(expected) * 1e-15, unit.id + ' scale');
}
assert.equal(C.unitOf('nonsense').id, 'a-m', 'an unknown unit falls back to SI');
assert.equal(C.unitOf(null).id, 'a-m', 'a missing unit falls back to SI');
assert.equal(C.unitOf(' OE ').id, 'oe', 'unit ids are case-folded and trimmed');

// ---- Formatting: six significant digits, trailing zeros trimmed, thousands grouped.
assert.equal(C.format(0), '0');
assert.equal(C.format(1), '1');
assert.equal(C.format(0.5), '0.5');
assert.equal(C.format(AMP_PER_OE), '79.5775');
assert.equal(C.format(1256.6370614359173), '1,256.64');
assert.equal(C.format(0.5026548245743669), '0.502655');
assert.equal(C.format(12566370.614359172), '12,566,371');
assert.equal(C.format(0.000001), '0.000001');
assert.equal(C.format(1e-7), '1e-7');
assert.equal(C.format(1e12), '1e12');
assert.equal(C.format(-2.5), '-2.5', 'the formatter itself keeps a sign');

// ---- Base helpers.
assert.ok(Math.abs(C.toBase(100, 'ka-m') - 100000) < 1e-9);
assert.ok(Math.abs(C.toBase(1, 'a-cm') - 100) < 1e-12);
assert.ok(Math.abs(C.fromBase(79577.47154594767, 'oe') - 1000) < 1e-9);

// Every ordered pair round trips through the base unit.
for (const from of C.UNITS) {
  for (const to of C.UNITS) {
    const result = C.convert(3.14159, from.id, to.id);
    const back = C.convert(result.result, to.id, from.id);
    assert.ok(Math.abs(back.result - 3.14159) < 1e-12, from.id + ' -> ' + to.id + ' round trip');
  }
}

// ---- The free-space readout follows B = mu0 * H and is linear in the base value.
for (const base of [0, 40, 100, 79577.47154594767, 1e9]) {
  const result = C.convert(base, 'a-m', 'a-m');
  assert.ok(Math.abs(result.milliTesla - base * C.MU0 * 1000) <= Math.abs(base * C.MU0 * 1000) * 1e-14 + 1e-300,
    'millitesla at ' + base);
  assert.ok(Math.abs(result.gauss - result.milliTesla * 10) <= Math.abs(result.milliTesla) * 1e-14 + 1e-300,
    'gauss is ten millitesla at ' + base);
}
const oneOersted = C.convert(1, 'oe', 'a-m');
assert.ok(Math.abs(oneOersted.gauss - 1) < 1e-6, 'one oersted is one gauss in free space');
assert.ok(Math.abs(oneOersted.milliTesla - 0.1) < 1e-7, 'one oersted is 0.1 mT in free space');
assert.ok(Math.abs(C.convert(1, 'koe', 'a-m').milliTesla - 100) < 1e-9, 'one kilo-oersted is 100 mT');
assert.equal(oneOersted.fluxText, 'In free space 0.1 mT (1 G)');

// ---- Golden conversions, each derived independently from 1000/(4 pi).
const REFERENCE = [
  { value: '100', from: 'ka-m', to: 'oe', toText: '1,256.64 Oe' },
  { value: '1', from: 'oe', to: 'a-m', toText: '79.5775 A/m' },
  { value: '1', from: 'koe', to: 'ka-m', toText: '79.5775 kA/m' },
  { value: '1000', from: 'a-m', to: 'oe', toText: '12.5664 Oe' },
  { value: '1', from: 'a-cm', to: 'oe', toText: '1.25664 Oe' },
  { value: '5', from: 'koe', to: 'a-m', toText: '397,887 A/m' },
  { value: '40', from: 'a-m', to: 'oe', toText: '0.502655 Oe' },
  { value: '0', from: 'oe', to: 'ka-m', toText: '0 kA/m' },
  { value: '12,500', from: 'a-m', to: 'koe', toText: '0.15708 kOe' },
  { value: '.5', from: 'oe', to: 'a-m', toText: '39.7887 A/m' },
  { value: '123.456789', from: 'a-m', to: 'a-m', toText: '123.457 A/m' },
  { value: '800', from: 'ka-m', to: 'koe', toText: '10.0531 kOe' }
];
for (const item of REFERENCE) {
  const result = run(item.value, item.from, item.to);
  const numeric = Number(item.value.replace(/,/g, ''));
  assert.equal(result.toText, item.toText, item.value + ' ' + item.from + ' -> ' + item.to);
  assert.equal(result.equation,
    C.format(numeric) + ' ' + C.unitOf(item.from).symbol + ' = ' + item.toText,
    item.value + ' ' + item.from + ' equation');
  const expected = numeric * EXPECTED_SCALES[item.from] / EXPECTED_SCALES[item.to];
  assert.ok(Math.abs(result.result - expected) <= Math.abs(expected) * 1e-12 + 1e-300,
    item.value + ' ' + item.from + ' -> ' + item.to + ' value');
  assert.equal(result.perUnit.length, C.UNITS.length, 'every unit is listed for ' + item.value);
  assert.ok(Math.abs(result.perUnit.find((unit) => unit.id === item.from).value - numeric) < 1e-12,
    'the table returns the entered value unchanged');
}

// ---- Range edges and refusals.
assert.equal(run('1000000000', 'a-m', 'oe').toText, '12,566,371 Oe');
assert.equal(run('1000000', 'ka-m', 'a-m').toText, '1,000,000,000 A/m');
assert.equal(failure('1000000001', 'a-m', 'oe'), 'Enter a value of at most 1,000,000,000 A/m.');
assert.equal(failure('1000001', 'ka-m', 'a-m'), 'Enter a value of at most 1,000,000,000 A/m.');
assert.equal(failure('10000001', 'a-cm', 'oe'), 'Enter a value of at most 1,000,000,000 A/m.');
assert.equal(run('0', 'a-m', 'koe').toText, '0 kOe');

// ---- Input parsing.
assert.equal(failure('', 'ka-m', 'oe'), 'Enter a magnetic field strength to convert.');
assert.equal(failure('   ', 'ka-m', 'oe'), 'Enter a magnetic field strength to convert.');
assert.equal(failure(null, 'ka-m', 'oe'), 'Enter a magnetic field strength to convert.');
assert.equal(failure(undefined, 'ka-m', 'oe'), 'Enter a magnetic field strength to convert.');
assert.equal(failure('abc', 'ka-m', 'oe'), 'Enter the value as a number, such as 100.');
assert.equal(failure('100 kA/m', 'ka-m', 'oe'), 'Enter the value as a number, such as 100.');
assert.equal(failure('1e3', 'ka-m', 'oe'), 'Enter the value as a number, such as 100.');
assert.equal(failure('1.2.3', 'ka-m', 'oe'), 'Enter the value as a number, such as 100.');
assert.equal(failure('1,00', 'ka-m', 'oe'), 'Enter the value as a number, such as 100.');
assert.equal(failure('-1', 'ka-m', 'oe'), 'Magnetic field strength cannot be negative.');
assert.equal(failure('-0.001', 'oe', 'a-m'), 'Magnetic field strength cannot be negative.');
assert.equal(run(' 250 ', 'a-m', 'oe').toText, '3.14159 Oe', 'whitespace is trimmed');
assert.equal(run('1,000,000', 'a-m', 'ka-m').toText, '1,000 kA/m', 'grouped thousands are accepted');

// ---- Random values: linear in the base unit, stable formatted round trips.
let seed = 20261202;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
for (let iteration = 0; iteration < 200; iteration += 1) {
  const places = iteration % 4;
  const value = Number((random() * 1000).toFixed(places));
  const unit = C.UNITS[iteration % C.UNITS.length];
  const target = C.UNITS[(iteration * 3 + 5) % C.UNITS.length];
  const label = 'random ' + value + ' ' + unit.id + ' -> ' + target.id;
  const result = run(String(value), unit.id, target.id);

  assert.equal(result.base, value * unit.scale, label + ' base');
  const slack = Math.abs(result.base) * 1e-12 + 1e-12;
  assert.ok(Math.abs(result.result * target.scale - result.base) <= slack, label + ' back to base');
  assert.ok(Math.abs(result.result - result.base / target.scale) <= slack / target.scale, label + ' quotient');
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
const matches = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(matches.length, 1, 'slug must exist exactly once');
const record = matches[0];
assert.equal(record.name, 'Magnetic Field Strength Converter');
assert.equal(record.category, 'Converters');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.legacyCategory, null);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.icon, '\u{1f9f2}');
assert.ok(record.method.length > 1200, 'method documents the quantity, the factor and the limits');
assert.ok(record.method.includes('1000/(4*pi)'), 'method states the exact oersted ratio');
assert.ok(record.method.includes('7.957 747 E+01'), 'method quotes the NIST printed factor');
assert.ok(record.description.length > 80, 'description is descriptive');
assert.equal(record.sources.length, 2, 'source count');
for (const source of record.sources) {
  assert.ok(source.title && source.url, 'every source needs a title and URL');
  assert.match(source.url, /^https:\/\//);
}
assert.equal(record.testCases.length, 19, 'catalog case count');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'golden').length, 12, 'twelve golden cases');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'boundary').length, 2, 'two boundary cases');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'validation').length, 5, 'five validation cases');
for (const testCase of record.testCases) {
  const { value, from, to } = testCase.input;
  if (testCase.kind === 'validation') {
    assert.equal(failure(value, from, to), testCase.expectedError, testCase.name);
    continue;
  }
  const result = run(value, from, to);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (typeof expected === 'number') {
      assert.ok(Math.abs(result[key] - expected) <= Math.abs(expected) * 1e-12 + 1e-300,
        testCase.name + ' ' + key);
    } else {
      assert.equal(result[key], expected, testCase.name + ' ' + key);
    }
  }
}

// The record's slug, name and aliases must not collide with any other record.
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
assert.ok(record.tags.includes('magnetic-field-strength'), 'the quantity is a tag');
assert.ok(record.tags.includes('oersted'), 'the CGS unit is a tag');
assert.ok(!catalog.tools.some((tool) => tool.slug !== slug && /oersted|magnetic-field-strength/.test(tool.slug)),
  'no other oersted or magnetic field strength tool slug');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 7, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label for="value">/.test(html), 'the value field has a visible label');
assert.ok(/<label for="from-unit">/.test(html) && /<label for="to-unit">/.test(html), 'both unit pickers have labels');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/<caption>/.test(html) && /<th scope="col">/.test(html), 'the unit table is described');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/inputmode="decimal"/.test(html), 'a numeric keyboard is offered on touch');
assert.equal((html.match(/<option value="/g) || []).length, 10, 'five units in each picker');
for (const unit of C.UNITS) {
  assert.ok(html.includes('<option value="' + unit.id + '"'), 'unit option present: ' + unit.id);
}
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('magnetic field strength converter: 5 units, 12 reference conversions, 200 random round trips, 19 catalog cases and the page contract pass');
