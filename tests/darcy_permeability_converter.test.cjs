/* Darcy permeability converter: the darcy's definition, unit factors,
   formatting, golden conversions, random round trips, validation messages,
   catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'darcy-permeability-converter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* darcy-permeability-core:start */';
const endMarker = '/* darcy-permeability-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = DarcyPermeabilityCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (value, from, to) => plain(C.parse(value, from, to));
const failure = (value, from, to) => {
  try { run(value, from, to); } catch (error) { return error.message; }
  return null;
};

// ---- Exported constants and the unit table.
assert.equal(C.SIGNIFICANT_DIGITS, 6);
assert.equal(C.ATM_PASCALS, 101325);
assert.equal(C.CENTIPOISE_PASCAL_SECONDS, 0.001);
assert.equal(C.SQUARE_METRE_PER_SQUARE_MICROMETRE, 1e-12);
assert.equal(C.MAX_BASE, 0.001);
assert.equal(C.DEFAULT_VALUE, '1');
assert.equal(C.DEFAULT_FROM, 'd');
assert.equal(C.DEFAULT_TO, 'md');
assert.deepEqual(plain(C.UNITS.map((unit) => [unit.id, unit.symbol])), [
  ['m2', 'm\u00b2'],
  ['um2', '\u00b5m\u00b2'],
  ['d', 'd'],
  ['md', 'md'],
  ['ud', '\u00b5d'],
  ['nd', 'nd']
]);

// ---- The darcy itself follows from the definition, not from a measurement.
const DARCY = 1e-6 * 0.001 / (1e-4 * 101325 / 0.01);
assert.ok(Math.abs(C.DARCY_SQUARE_METRES - DARCY) < 1e-30, 'darcy derived from the reference flow');
assert.ok(Math.abs(C.DARCY_SQUARE_METRES - 9.869232667160128e-13) < 1e-28, 'darcy in square metres');
assert.ok(Math.abs(C.DARCY_SQUARE_METRES * 1e12 - 0.9869232667160128) < 1e-15, 'one darcy is 0.986923 um2');
assert.ok(Math.abs(101325 * C.DARCY_SQUARE_METRES - 1e-7) < 1e-22,
  'one darcy times 1 atm/cm is the definition');
const EXPECTED_SCALES = {
  m2: 1,
  um2: 1e-12,
  d: DARCY,
  md: DARCY / 1e3,
  ud: DARCY / 1e6,
  nd: DARCY / 1e9
};
for (const unit of C.UNITS) {
  assert.ok(Math.abs(unit.scale - EXPECTED_SCALES[unit.id]) <= Math.abs(EXPECTED_SCALES[unit.id]) * 1e-12,
    unit.id + ' scale');
}
assert.equal(C.unitOf('nonsense').id, 'm2', 'an unknown unit falls back to SI');
assert.equal(C.unitOf(null).id, 'm2', 'a missing unit falls back to SI');
assert.equal(C.unitOf(' MD ').id, 'md', 'unit ids are case-folded and trimmed');

// ---- Formatting: six significant digits, trailing zeros trimmed, thousands grouped.
assert.equal(C.format(0), '0');
assert.equal(C.format(1000.0000000000001), '1,000');
assert.equal(C.format(0.9869232667160128), '0.986923');
assert.equal(C.format(9.869232667160128e-13), '9.86923e-13');
assert.equal(C.format(250000), '250,000');
assert.equal(C.format(1013250000000.0001), '1.01325e12');
assert.equal(C.format(1.01325), '1.01325');
assert.equal(C.format(9.869232667160128e-8), '9.86923e-8');

// ---- Conversions: the definition of each unit, in both directions.
const base = run('1', 'd', 'md');
assert.equal(base.value, 1);
assert.equal(base.from, 'd');
assert.equal(base.to, 'md');
assert.equal(base.base, C.DARCY_SQUARE_METRES);
assert.ok(Math.abs(base.result - 1000) < 1e-9);
assert.equal(base.fromText, '1 d');
assert.equal(base.toText, '1,000 md');
assert.equal(base.equation, '1 d = 1,000 md');
assert.equal(base.fromLabel, 'Darcy');
assert.equal(base.toLabel, 'Millidarcy');
assert.equal(base.rows.length, 6, 'every unit is listed for the entered value');
assert.deepEqual(base.rows.map((row) => row.id), ['m2', 'um2', 'd', 'md', 'ud', 'nd']);
assert.deepEqual(base.rows.map((row) => row.text), [
  '9.86923e-13 m\u00b2', '0.986923 \u00b5m\u00b2', '1 d', '1,000 md', '1,000,000 \u00b5d', '1,000,000,000 nd'
]);
assert.equal(run('1', 'd', 'um2').toText, '0.986923 \u00b5m\u00b2');
assert.equal(run('100', 'md', 'd').toText, '0.1 d');
assert.equal(run('250', 'md', 'ud').toText, '250,000 \u00b5d');
assert.equal(run('1', 'um2', 'd').toText, '1.01325 d');
assert.equal(run('1', 'nd', 'm2').toText, '9.86923e-22 m\u00b2');
assert.equal(run('10', 'md', 'm2').toText, '9.86923e-15 m\u00b2');
assert.equal(run('0', 'md', 'd').toText, '0 d', 'zero stays zero');
assert.equal(run('1,000', 'md', 'd').toText, '1 d', 'grouped input is accepted');
assert.ok(Math.abs(run(' 250 ', 'md', 'ud').result - 250000) < 1e-6, 'surrounding space is trimmed');
assert.ok(Math.abs(run('.5', 'd', 'md').result - 500) < 1e-9, 'a leading point is accepted');

// ---- Identities that only the definition satisfies.
const close = (a, b, label) => assert.ok(Math.abs(a - b) <= Math.abs(b) * 1e-12 + 1e-30, label);
close(C.unitOf('d').scale, C.unitOf('md').scale * 1000, 'one thousand millidarcy in a darcy');
close(C.unitOf('md').scale, C.unitOf('ud').scale * 1000, 'one thousand microdarcy in a millidarcy');
close(C.unitOf('ud').scale, C.unitOf('nd').scale * 1000, 'one thousand nanodarcy in a microdarcy');
close(C.unitOf('um2').scale, C.unitOf('d').scale * 1.01325, 'one square micrometre is 1.01325 darcy');
close(run('1', 'um2', 'd').result * C.unitOf('d').scale, 1e-12, 'square micrometre round trip');
close(run('100000', 'd', 'm2').base, 1e5 * C.DARCY_SQUARE_METRES, 'gravel base');

// ---- Validation messages are the page's own wording.
assert.equal(failure('', 'md', 'd'), 'Enter a permeability value to convert.');
assert.equal(failure('   ', 'md', 'd'), 'Enter a permeability value to convert.');
assert.equal(failure(null, 'md', 'd'), 'Enter a permeability value to convert.');
assert.equal(failure('tight', 'md', 'd'), 'Enter the value as a number, such as 100 or 1e-13.');
assert.equal(failure('5 mD', 'md', 'd'), 'Enter the value as a number, such as 100 or 1e-13.');
assert.equal(failure('1,2', 'md', 'd'), 'Enter the value as a number, such as 100 or 1e-13.');
assert.equal(failure('1e-13', 'm2', 'd'), null, 'scientific notation is accepted');
assert.ok(Math.abs(run('1e-13', 'm2', 'd').result - 0.101325) < 1e-12, 'scientific notation converts');
assert.equal(failure('-5', 'md', 'd'), 'Permeability cannot be negative.');
assert.equal(failure('0.01', 'm2', 'md'), 'Enter a value of at most 0.001 m\u00b2 (about 1 billion darcy).');
assert.equal(failure('0.001', 'm2', 'md'), null, 'the ceiling itself is accepted');
assert.equal(failure('2000000000', 'd', 'm2'), 'Enter a value of at most 0.001 m\u00b2 (about 1 billion darcy).',
  'the ceiling is checked on the SI base, not on the typed number');

// ---- Random round trips across every ordered pair of units.
let seed = 20261205;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const unitLimits = { m2: 0.0009, um2: 900000, d: 900000, md: 900000, ud: 900000, nd: 900000 };
for (let iteration = 0; iteration < 240; iteration += 1) {
  const unit = C.UNITS[iteration % C.UNITS.length];
  const places = unit.id === 'm2' ? 6 : iteration % 4;
  const value = Number((random() * unitLimits[unit.id]).toFixed(places));
  const target = C.UNITS[(iteration * 5 + 3) % C.UNITS.length];
  const label = 'random ' + value + ' ' + unit.id + ' -> ' + target.id;
  const result = run(String(value), unit.id, target.id);

  assert.equal(result.base, value * unit.scale, label + ' base');
  const slack = Math.abs(result.base) * 1e-12 + 1e-30;
  assert.ok(Math.abs(result.result * target.scale - result.base) <= Math.max(slack, Math.abs(result.base) * 1e-12),
    label + ' back to base');
  assert.ok(Math.abs(result.result - result.base / target.scale) <= Math.abs(result.base / target.scale) * 1e-12,
    label + ' quotient');
  assert.equal(result.rows.length, 6, label + ' rows');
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
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, 2510, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Converters').length, 68,
  'Converters count');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Darcy Permeability Converter');
assert.equal(record.category, 'Converters');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.ok(record.guidance.includes('core-analysis'), 'guidance names the source of the number');
assert.ok(record.guidance.includes('hydraulic conductivity'), 'guidance separates the quantities');
assert.ok(record.method.includes('9.869232667160128e-13'), 'method derives the darcy');
assert.ok(record.method.includes('browser'), 'method documents local execution');
assert.ok(record.description.length > 80, 'description is descriptive');
assert.ok(record.sources.length >= 3, 'sources are cited');
for (const source of record.sources) {
  assert.ok(source.title.length > 20, 'a source names the document and the part used');
  assert.match(source.url, /^https:\/\//, 'every source has an absolute https URL');
}
assert.ok(record.sources.some((source) => source.url.includes('Darcy_(unit)')), 'the darcy definition is cited');
assert.ok(record.sources.some((source) => source.url.includes('Permeability_(earth_sciences)')),
  'the quantity definition is cited');
assert.ok(record.sources.some((source) => source.url.includes('bipm.org')), 'the SI brochure is cited');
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
for (const tag of ['permeability', 'darcy', 'millidarcy', 'unit-conversion']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 7, 'the page looks up its controls');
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
assert.ok(/<dl class="all" id="all-units"><\/dl>/.test(html), 'the all-units list is present');
assert.ok(/\.all-row\{[^}]*display:flex/.test(html), 'unit rows are flex rows that wrap on narrow screens');
assert.equal((html.match(/<option value="/g) || []).length, 12, 'six units in each picker');
for (const unit of C.UNITS) {
  assert.ok(html.includes('<option value="' + unit.id + '"'), 'unit option present: ' + unit.id);
}
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('darcy permeability converter: 6 units, derived factors, 240 random round trips, 16 catalog cases and the page contract pass');
