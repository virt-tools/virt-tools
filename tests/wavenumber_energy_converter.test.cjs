/* Wavenumber and photon energy converter: NIST energy equivalents, six readings
   of one quantity, random round trips, validation messages, catalog replay and
   the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'wavenumber-energy-converter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* wavenumber-core:start */';
const endMarker = '/* wavenumber-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = WavenumberCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (value, unit) => plain(C.parse(value, unit));
const failure = (value, unit) => {
  try { run(value, unit); } catch (error) { return error.message; }
  return null;
};

// ---- Exported contract and the exact constants.
assert.equal(C.SPEED_OF_LIGHT, 299792458);
assert.equal(C.PLANCK, 6.62607015e-34);
assert.equal(C.ELEMENTARY_CHARGE, 1.602176634e-19);
assert.equal(C.AVOGADRO, 6.02214076e23);
assert.equal(C.JOULES_PER_KCAL, 4184);
assert.equal(C.MIN_WAVENUMBER, 10);
assert.equal(C.MAX_WAVENUMBER, 100000);
assert.equal(C.DEFAULT_VALUE, '1000');
assert.equal(C.DEFAULT_UNIT, 'cm-1');
assert.ok(Math.abs(C.THZ_PER_WAVENUMBER - 0.0299792458) < 1e-15, '29.9792458 GHz per cm-1');
assert.ok(Math.abs(C.EV_PER_WAVENUMBER - 1.239841984e-4) < 1e-12, '1.239841984e-4 eV per cm-1');
assert.ok(Math.abs(C.JOULES_PER_MOLE_PER_WAVENUMBER - 11.9626565639) < 1e-8, '11.962657 J/mol per cm-1');
assert.deepEqual(plain(C.UNITS.map((unit) => unit.id)), ['cm-1', 'um', 'nm', 'thz', 'ev', 'kj-mol', 'kcal-mol']);
assert.deepEqual(plain(C.ROWS.map((row) => row.id)), ['um', 'nm', 'thz', 'ev', 'kj-mol', 'kcal-mol']);

// ---- The NIST CODATA energy-equivalent table: 1 eV is 8065.544 cm-1,
//      96.4853 kJ/mol and 23.0605 kcal/mol.
const oneEv = run('1', 'ev');
assert.ok(Math.abs(oneEv.wavenumber - 8065.544) < 0.01, '1 eV in cm-1');
assert.ok(Math.abs(Number(oneEv.molarKjText.split(' ')[0]) - 96.485) < 0.01, '1 eV in kJ/mol');
assert.ok(Math.abs(Number(oneEv.molarKcalText.split(' ')[0]) - 23.061) < 0.01, '1 eV in kcal/mol');

// ---- Formatting: five significant figures, thousands grouped, no trailing zeros.
assert.equal(C.format(1000), '1,000');
assert.equal(C.format(2997.92), '2,997.9');
assert.equal(C.format(20163.85984), '20,164');
assert.equal(C.format(1196.265656), '1,196.3');
assert.equal(C.format(0.1239841984), '0.12398');
assert.equal(C.format(2.859143538), '2.8591');
assert.equal(C.format(0.02859143538), '0.028591');
assert.equal(C.format(1000000), '1,000,000');
assert.equal(C.format(10), '10');
assert.equal(C.format(2.5, 6), '2.5');

// ---- Reference conversions worked out from the defining constants.
const REFERENCE = [
  {
    value: '1000', unit: 'cm-1', headline: '1,000 cm\u207b\u00b9',
    rows: ['10 \u00b5m', '10,000 nm', '29.979 THz', '0.12398 eV', '11.963 kJ/mol', '2.8591 kcal/mol'],
  },
  {
    value: '10', unit: 'um', headline: '1,000 cm\u207b\u00b9',
    rows: ['10 \u00b5m', '10,000 nm', '29.979 THz', '0.12398 eV', '11.963 kJ/mol', '2.8591 kcal/mol'],
  },
  {
    value: '29.9792458', unit: 'thz', headline: '1,000 cm\u207b\u00b9',
    rows: ['10 \u00b5m', '10,000 nm', '29.979 THz', '0.12398 eV', '11.963 kJ/mol', '2.8591 kcal/mol'],
  },
  {
    value: '2.5', unit: 'ev', headline: '20,164 cm\u207b\u00b9',
    rows: ['0.49594 \u00b5m', '495.94 nm', '604.5 THz', '2.5 eV', '241.21 kJ/mol', '57.651 kcal/mol'],
  },
  {
    value: '500', unit: 'nm', headline: '20,000 cm\u207b\u00b9',
    rows: ['0.5 \u00b5m', '500 nm', '599.58 THz', '2.4797 eV', '239.25 kJ/mol', '57.183 kcal/mol'],
  },
  {
    value: '20', unit: 'kj-mol', headline: '1,671.9 cm\u207b\u00b9',
    rows: ['5.9813 \u00b5m', '5,981.3 nm', '50.121 THz', '0.20729 eV', '20 kJ/mol', '4.7801 kcal/mol'],
  },
  {
    value: '5', unit: 'kcal-mol', headline: '1,748.8 cm\u207b\u00b9',
    rows: ['5.7183 \u00b5m', '5,718.3 nm', '52.427 THz', '0.21682 eV', '20.92 kJ/mol', '5 kcal/mol'],
  },
];
for (const item of REFERENCE) {
  const result = run(item.value, item.unit);
  const label = item.value + ' ' + item.unit;
  assert.equal(result.headline, item.headline, label + ' headline');
  assert.deepEqual(result.rows.map((row) => row.text), item.rows, label + ' rows');
  const entered = Number(item.value.replace(/,/g, ''));
  const echoed = Number(result.fromText.split(' ')[0].replace(/,/g, ''));
  assert.ok(Math.abs(echoed - entered) / entered < 1e-5, label + ' echo');
  assert.ok(result.fromText.endsWith(result.unitLabel), label + ' echoes the unit');
  assert.ok(result.subText.includes('vacuum wavelength'), label + ' notes the vacuum');
}

// ---- The rows are one quantity seen six ways.
const base = run('1700', 'cm-1');
assert.ok(Math.abs(base.rows[1].value - base.rows[0].value * 1000) < 1e-6, 'nm is 1000 um');
const perThz = base.rows[2].value / base.wavenumber;
const perEv = base.rows[3].value / base.wavenumber;
assert.ok(Math.abs(perThz - 0.0299792458) / 0.0299792458 < 1e-5, 'THz per cm-1');
assert.ok(Math.abs(perEv - 1.239841984e-4) / 1.239841984e-4 < 1e-5, 'eV per cm-1');
assert.ok(Math.abs(base.rows[4].value - base.rows[5].value * 4.184) < 1e-3, 'kcal is 4.184 kJ');

// ---- Range edges.
assert.equal(run('10', 'cm-1').headline, '10 cm\u207b\u00b9');
assert.equal(run('100000', 'cm-1').headline, '100,000 cm\u207b\u00b9');
assert.equal(run('100', 'nm').headline, '100,000 cm\u207b\u00b9');
assert.equal(run('1000', 'um').headline, '10 cm\u207b\u00b9');
assert.equal(run('100000', 'cm-1').wavelengthNmText, '100 nm');
assert.equal(run('10', 'cm-1').wavelengthUmText, '1,000 \u00b5m');
assert.equal(run('1,000', 'cm-1').headline, '1,000 cm\u207b\u00b9', 'grouped thousands are accepted');
assert.equal(run('.5', 'ev').headline, '4,032.8 cm\u207b\u00b9', 'a leading decimal point is accepted');

// ---- Every unit walks back to the wavenumber it came from.
let seed = 20261212;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const UNIT_IDS = C.UNITS.map((unit) => unit.id);
for (let iteration = 0; iteration < 300; iteration += 1) {
  const wavenumber = Math.exp(Math.log(10) + random() * (Math.log(100000) - Math.log(10)));
  const target = Math.round(wavenumber * 1e6) / 1e6;
  const start = run(String(target), 'cm-1');
  for (const unit of UNIT_IDS) {
    const row = start.rows.find((item) => item.id === unit);
    const value = unit === 'cm-1' ? target : row.value;
    const back = run(String(value), unit);
    assert.ok(Math.abs(back.wavenumber - start.wavenumber) / start.wavenumber < 2e-5,
      'round trip through ' + unit + ' at ' + target);
  }
  assert.equal(start.rows.length, 6, 'six readings at ' + target);
  for (const row of start.rows) {
    assert.ok(row.value > 0 && Number.isFinite(row.value), 'positive value at ' + target);
  }
  assert.equal(run(String(target), 'cm-1').headline, start.headline, 'deterministic at ' + target);
}

// ---- Validation messages, refused rather than guessed.
assert.equal(failure('', 'cm-1'), 'Enter a wavenumber or energy to convert.');
assert.equal(failure('   ', 'nm'), 'Enter a wavenumber or energy to convert.');
assert.equal(failure(null, 'cm-1'), 'Enter a wavenumber or energy to convert.');
assert.equal(failure('a thousand', 'cm-1'), 'Enter the value as a number, such as 1000 or 2.5.');
assert.equal(failure('1000 cm-1', 'cm-1'), 'Enter the value as a number, such as 1000 or 2.5.');
assert.equal(failure('1e3', 'cm-1'), 'Enter the value as a number, such as 1000 or 2.5.');
assert.equal(failure('1,00', 'cm-1'), 'Enter the value as a number, such as 1000 or 2.5.');
assert.equal(failure('0', 'ev'), 'Enter a value greater than zero.');
assert.equal(failure('-5', 'nm'), 'Enter a value greater than zero.');
assert.equal(failure('0', 'cm-1'), 'Enter a value greater than zero.');
assert.equal(failure('5', 'cm-1'),
  'That is outside the 10 to 100,000 cm\u207b\u00b9 range this converter covers (1 mm to 100 nm).');
assert.equal(failure('100000.001', 'cm-1'),
  'That is outside the 10 to 100,000 cm\u207b\u00b9 range this converter covers (1 mm to 100 nm).');
assert.equal(failure('20', 'ev'),
  'That is outside the 10 to 100,000 cm\u207b\u00b9 range this converter covers (1 mm to 100 nm).');
assert.equal(failure('2000', 'um'),
  'That is outside the 10 to 100,000 cm\u207b\u00b9 range this converter covers (1 mm to 100 nm).');

// ---- Catalog record and its cases must agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
assert.equal(catalog.tools.length, 2913, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2651, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Converters').length, 73, 'Converters count');

const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Wavenumber & Photon Energy Converter');
assert.equal(record.category, 'Converters');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.icon, '\u{1f52c}');
assert.equal(record.reviewedAt, null);
assert.ok(record.method.includes('browser'), 'method documents local execution');
assert.ok(record.method.includes('299 792 458'), 'method states the exact speed of light');
assert.ok(record.description.length > 80, 'description is descriptive');
assert.ok(record.sources.length >= 2, 'sources are cited');
for (const source of record.sources) {
  assert.ok(source.url.startsWith('https://physics.nist.gov/cuu/Constants/'), 'NIST source: ' + source.url);
}
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(record.testCases.length, 24, 'catalog case count');
assert.equal(kinds('golden'), 9, 'nine golden cases');
assert.equal(kinds('boundary'), 5, 'five boundary cases');
assert.equal(kinds('validation'), 10, 'ten validation cases');
for (const testCase of record.testCases) {
  const result = testCase.expected && testCase.expected.error
    ? failure(testCase.input.value, testCase.input.unit)
    : null;
  if (result !== null) {
    assert.equal(result, testCase.expected.error, testCase.name + ' error');
    continue;
  }
  const actual = run(testCase.input.value, testCase.input.unit);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    assert.deepEqual(actual[key], expected, testCase.name + ' ' + key);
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
for (const tag of ['wavenumber', 'spectroscopy', 'photon-energy', 'molar-energy']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
assert.equal(catalog.tools.filter((tool) => !tool.aliases || !tool.tags).length, 0, 'every record has aliases and tags');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 6, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label for="value">/.test(html) && /<label for="unit">/.test(html), 'both controls have visible labels');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/role="status"/.test(html), 'copy feedback is announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:46px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/inputmode="decimal"/.test(html), 'a numeric keyboard is offered on touch');
assert.equal((html.match(/<option value="/g) || []).length, 7, 'seven units in the picker');
for (const unit of C.UNITS) {
  assert.ok(html.includes('<option value="' + unit.id + '"'), 'unit option present: ' + unit.id);
}
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('wavenumber converter: NIST equivalents, 7 reference conversions, 300 random round trips, 24 catalog cases and the page contract pass');
