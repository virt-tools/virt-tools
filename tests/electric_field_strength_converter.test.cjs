/* Electric field strength converter: exact unit factors, formatting, reference
   conversions, validation messages, the all-units table, catalog replay and the
   page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'electric-field-strength-converter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* electric-field-strength-core:start */';
const endMarker = '/* electric-field-strength-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = ElectricFieldStrengthCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (value, from, to) => plain(C.parse(value, from, to));
const failure = (value, from, to) => {
  try { run(value, from, to); } catch (error) { return error.message; }
  return null;
};

// ---- Exported contract.
assert.equal(C.MAX_BASE, 1e9);
assert.equal(C.MIN_EXPONENT, 0.0001);
assert.equal(C.MAX_DECIMAL, 1e13);
assert.equal(C.MICRO, '\u00b5');
assert.equal(C.DEFAULT_VALUE, '1');
assert.equal(C.DEFAULT_FROM, 'kilovolt-metre');
assert.equal(C.DEFAULT_TO, 'volt-metre');
assert.equal(C.UNITS.length, 8, 'eight field-strength units');
assert.equal(C.FAMILIES.length, 2, 'per-metre and sub-metre families');

// ---- Unit table: ids and symbols are unique and every factor is exact.
const byId = (id) => C.UNITS.find((unit) => unit.id === id);
assert.equal(new Set(C.UNITS.map((unit) => unit.id)).size, 8);
assert.equal(new Set(C.UNITS.map((unit) => unit.short)).size, 8);
for (const unit of C.UNITS) {
  assert.ok(C.FAMILIES.some((family) => family.id === unit.family), 'unit family exists: ' + unit.id);
  assert.ok(unit.scale > 0 && Number.isFinite(unit.scale), 'unit factor is positive: ' + unit.id);
}
assert.equal(byId('volt-metre').scale, 1);
assert.equal(byId('kilovolt-metre').scale, 1e3);
assert.equal(byId('megavolt-metre').scale, 1e6);
assert.equal(byId('millivolt-metre').scale, 1e-3);
assert.equal(byId('microvolt-metre').scale, 1e-6);
assert.equal(byId('volt-centimetre').scale, 100);
assert.equal(byId('volt-millimetre').scale, 1e3);
assert.ok(Math.abs(byId('volt-mil').scale - 1 / 0.0000254) < 1e-9, 'one mil is 25.4 micrometres');
assert.equal(byId('microvolt-metre').short, '\u00b5V/m');
assert.equal(byId('volt-mil').short, 'V/mil');

// ---- The sub-metre units are exact powers of ten over the metre units.
assert.ok(Math.abs(byId('volt-centimetre').scale / byId('volt-metre').scale - 1e2) < 1e-12, '1 V/cm is 100 V/m');
assert.ok(Math.abs(byId('volt-millimetre').scale / byId('volt-metre').scale - 1e3) < 1e-12, '1 V/mm is 1,000 V/m');
assert.ok(Math.abs(byId('volt-mil').scale / byId('volt-millimetre').scale - 1 / 2.54e-5 / 1e3) < 1e-6, 'one mil is 0.0254 mm');
assert.ok(Math.abs(byId('kilovolt-metre').scale / byId('volt-metre').scale - 1e3) < 1e-12, '1 kV/m is 1,000 V/m');
assert.ok(Math.abs(byId('megavolt-metre').scale / byId('kilovolt-metre').scale - 1e3) < 1e-12, '1 MV/m is 1,000 kV/m');

// ---- Formatting: six significant digits, grouped thousands, exponent at the edges.
assert.equal(C.format(0), '0');
assert.equal(C.format(1000), '1,000');
assert.equal(C.format(2500), '2,500');
assert.equal(C.format(0.5), '0.5');
assert.equal(C.format(0.0254), '0.0254');
assert.equal(C.format(0.0001), '0.0001');
assert.equal(C.format(1000000000), '1,000,000,000');
assert.equal(C.format(39370.07874015748), '39,370.1');
assert.equal(C.format(1e-5), '1e-5');
assert.equal(C.format(1e13), '1e13');
assert.equal(C.format(1234.5678), '1,234.57');

// ---- Reference conversions.
const golden = [
  ['1', 'kilovolt-metre', 'volt-metre', 1000, '1,000 V/m'],
  ['2.5', 'megavolt-metre', 'kilovolt-metre', 2500, '2,500 kV/m'],
  ['1', 'volt-centimetre', 'volt-metre', 100, '100 V/m'],
  ['1', 'volt-millimetre', 'volt-centimetre', 10, '10 V/cm'],
  ['1', 'volt-mil', 'volt-metre', 1 / 0.0000254, '39,370.1 V/m'],
  ['500', 'volt-metre', 'volt-millimetre', 0.5, '0.5 V/mm'],
  ['1000', 'microvolt-metre', 'millivolt-metre', 1, '1 mV/m'],
  ['0', 'megavolt-metre', 'microvolt-metre', 0, '0 \u00b5V/m']
];
for (const [value, from, to, want, text] of golden) {
  const result = run(value, from, to);
  assert.ok(Math.abs(result.value - want) <= Math.abs(want) * 1e-12 + 1e-12, value + ' ' + from + ' -> ' + to);
  assert.equal(result.bigText, text, value + ' ' + from + ' -> ' + to + ' text');
  assert.equal(result.subText, C.format(Number(value)) + ' ' + byId(from).short + ' = ' + text,
    value + ' ' + from + ' -> ' + to + ' sub');
}
const zero = run('0', 'volt-metre', 'microvolt-metre');
assert.equal(zero.bigText, '0 \u00b5V/m', 'a zero reading keeps its unit');
assert.equal(zero.voltsPerMetre, 0, 'zero is zero in the base unit');

// ---- Every supported unit is listed once, grouped under its family.
const table = run('1', 'kilovolt-metre', 'volt-metre');
assert.equal(table.families.length, 2);
assert.deepEqual(table.families.map((family) => family.id), ['metre', 'submetre']);
let listed = 0;
for (const family of table.families) {
  assert.ok(family.label.length > 0);
  for (const item of family.items) {
    listed += 1;
    assert.equal(item.text, C.format(item.value), 'table text matches the value: ' + item.id);
    assert.equal(item.value, table.voltsPerMetre / byId(item.id).scale, 'table value uses the V/m base: ' + item.id);
  }
}
assert.equal(listed, 8, 'the table covers every unit');
assert.equal(table.voltsPerMetre, 1000, '1 kV/m is 1,000 V/m');
assert.equal(table.families[0].items.map((item) => item.id).join(','), 'volt-metre,kilovolt-metre,megavolt-metre,millivolt-metre,microvolt-metre');
assert.equal(table.families[1].items.map((item) => item.id).join(','), 'volt-centimetre,volt-millimetre,volt-mil');
assert.equal(table.families[0].items.find((item) => item.id === 'microvolt-metre').text, '1,000,000,000');
assert.equal(table.families[1].items.find((item) => item.id === 'volt-mil').text, '0.0254');

// ---- Exactness and round trips across every unit pair.
const seeded = (() => {
  let state = 20261130;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
})();
let roundTrips = 0;
for (let index = 0; index < 400; index += 1) {
  const from = C.UNITS[Math.floor(seeded() * C.UNITS.length)];
  const to = C.UNITS[Math.floor(seeded() * C.UNITS.length)];
  const ceiling = Math.min(1e6, C.MAX_BASE / from.scale);
  const value = Math.round(seeded() * ceiling * 1e4) / 1e4;
  const result = C.convert(value, from.id, to.id);
  const expected = value * from.scale / to.scale;
  assert.ok(Math.abs(result.value - expected) <= Math.abs(expected) * 1e-12 + 1e-12,
    'conversion ' + value + ' ' + from.id + ' -> ' + to.id);
  const back = C.convert(result.value, to.id, from.id);
  assert.ok(Math.abs(back.value - value) <= Math.abs(value) * 1e-9 + 1e-9,
    'round trip ' + value + ' ' + from.id + ' -> ' + to.id);
  roundTrips += 1;
}
assert.equal(roundTrips, 400);
assert.ok(Math.abs(C.convert(42.125, 'VOLT-METRE', 'volt-metre').value - 42.125) < 1e-12, 'unit lookup is case-insensitive');

// ---- Validation.
assert.equal(failure('', 'volt-metre', 'microvolt-metre'), 'Enter a field strength to convert.');
assert.equal(failure('   ', 'volt-metre', 'microvolt-metre'), 'Enter a field strength to convert.');
assert.equal(failure('fast', 'volt-metre', 'microvolt-metre'), 'Enter the field strength as a number, such as 1.5 or 750.');
assert.equal(failure('1e6', 'volt-metre', 'microvolt-metre'), 'Enter the field strength as a number, such as 1.5 or 750.');
assert.equal(failure('1,5', 'volt-metre', 'microvolt-metre'), 'Enter the field strength as a number, such as 1.5 or 750.');
assert.equal(failure('1.2.3', 'volt-metre', 'microvolt-metre'), 'Enter the field strength as a number, such as 1.5 or 750.');
assert.equal(failure('1.5 kV/m', 'volt-metre', 'microvolt-metre'), 'Enter the field strength as a number, such as 1.5 or 750.');
assert.equal(failure('-5', 'volt-metre', 'microvolt-metre'), 'Enter a field strength of zero or more.');
assert.equal(failure('1000000001', 'volt-metre', 'megavolt-metre'),
  'That is above 1,000,000,000 V/m, the largest field strength this converter covers.');
assert.equal(failure('5', 'vm', 'microvolt-metre'), 'Pick the unit the field strength is written in.');
assert.equal(failure('5', 'volt-metre', 'volts'), 'Pick the unit to convert to.');
assert.equal(run('1000000000', 'volt-metre', 'volt-metre').voltsPerMetre, 1e9, 'the ceiling is inclusive');
assert.equal(run(' 0 ', 'volt-metre', 'volt-mil').value, 0, 'a zero reading is accepted');
assert.equal(run('1,500', 'volt-metre', 'kilovolt-metre').bigText, '1.5 kV/m', 'grouped thousands are accepted');
assert.equal(run('.5', 'kilovolt-metre', 'volt-metre').bigText, '500 V/m', 'a leading decimal point is accepted');

// ---- The catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(record.name, 'Electric Field Strength Converter');
assert.equal(record.category, 'Converters');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.method.length > 400, 'method paragraph describes the model');
assert.equal(record.sources.length, 2);
for (const source of record.sources) {
  assert.ok(source.title.length > 20, 'source title is specific');
  assert.ok(/^https:\/\//.test(source.url), 'source url is https: ' + source.url);
}
assert.equal(record.testCases.length, 22);
assert.equal(record.testCases.filter((test) => test.kind === 'golden').length, 8);
assert.equal(record.testCases.filter((test) => test.kind === 'boundary').length, 6);
assert.equal(record.testCases.filter((test) => test.kind === 'validation').length, 8);
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are unique');
for (const tag of record.tags) assert.equal(tag, tag.toLowerCase(), 'tags are lowercase');
for (const tag of ['converters', 'electric-field', 'volts-per-metre', 'v-m', 'v-mil', 'emc']) {
  assert.ok(record.tags.includes(tag), 'tag present: ' + tag);
}
for (const alias of ['V/m Converter', 'Volts per Metre Converter', 'Electric Field Converter']) {
  assert.ok(record.aliases.includes(alias), 'alias present: ' + alias);
}

// ---- Catalog-wide uniqueness and the growth pins.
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
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2377, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Converters').length, 62, 'Converters count');

// ---- Replay every catalog case.
const pick = (result, key) => {
  switch (key) {
    case 'value': return result.value;
    case 'text': return result.bigText;
    case 'voltsPerMetre': return result.voltsPerMetre;
    default: throw new Error('unknown expected key: ' + key);
  }
};
let replayed = 0;
for (const testCase of record.testCases) {
  const input = testCase.input;
  if (testCase.kind === 'validation') {
    assert.equal(failure(input.value, input.from, input.to), testCase.expectedError, testCase.name);
    replayed += 1;
    continue;
  }
  const result = C.parse(input.value, input.from, input.to);
  for (const [key, want] of Object.entries(testCase.expected)) {
    const actual = pick(result, key);
    if (typeof want === 'number') {
      assert.ok(Math.abs(actual - want) <= Math.abs(want) * 2e-5 + 1e-12,
        testCase.name + ': ' + key + ' got ' + actual + ' want ' + want);
    } else {
      assert.equal(actual, want, testCase.name + ': ' + key);
    }
  }
  replayed += 1;
}
assert.equal(replayed, record.testCases.length);

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 8, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label for="value">/.test(html) && /<label for="from">/.test(html) && /<label for="to">/.test(html),
  'all three controls have visible labels');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/role="status"/.test(html), 'copy feedback is announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/inputmode="decimal"/.test(html), 'a numeric keyboard is offered on touch');
const options = [...html.matchAll(/<option value="([a-z-]+)"/g)].map((match) => match[1]);
assert.equal(options.length, 16, 'two pickers of eight units');
for (const unit of C.UNITS) {
  assert.equal(options.filter((id) => id === unit.id).length, 2, 'unit option appears in both pickers: ' + unit.id);
}
assert.ok(/<option value="kilovolt-metre" selected>/.test(html) && /<option value="volt-metre" selected>/.test(html),
  'defaults are marked selected');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('electric field strength converter: 8 golden conversions, 400 round trips, 22 catalog cases and the page contract pass');
