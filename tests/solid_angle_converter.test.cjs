/* Solid angle converter: exact unit identities, reference conversions,
   formatting, the whole-sphere ceiling, round trips, validation messages,
   catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'solid-angle-converter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* solid-angle-core:start */';
const endMarker = '/* solid-angle-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = SolidAngleCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (value, from, to) => plain(C.parse(value, from, to));
const failure = (value, from, to) => {
  try { run(value, from, to); } catch (error) { return error.message; }
  return null;
};
const close = (actual, want, tolerance, label) => {
  assert.ok(Math.abs(actual - want) <= Math.abs(want) * tolerance,
    label + ': got ' + actual + ' want ' + want);
};

// ---- Exported contract.
assert.equal(C.MAX_SR, 4 * Math.PI);
assert.equal(C.MIN_EXPONENT, 0.0001);
assert.equal(C.MAX_DECIMAL, 1e9);
assert.equal(C.DEFAULT_VALUE, '1');
assert.equal(C.DEFAULT_FROM, 'deg2');
assert.equal(C.DEFAULT_TO, 'sr');
assert.equal(C.UNITS.length, 8, 'eight solid-angle units');
assert.equal(C.FAMILIES.length, 3, 'three unit families');

// ---- The unit table: unique ids and symbols, positive exact factors in sr.
assert.equal(new Set(C.UNITS.map((unit) => unit.id)).size, 8);
assert.equal(new Set(C.UNITS.map((unit) => unit.short)).size, 8);
for (const unit of C.UNITS) {
  assert.ok(C.FAMILIES.some((family) => family.id === unit.family), 'unit family exists: ' + unit.id);
  assert.ok(unit.factor > 0 && Number.isFinite(unit.factor), 'unit factor is a positive number: ' + unit.id);
}
const byId = (id) => C.UNITS.find((unit) => unit.id === id);
assert.equal(byId('sr').factor, 1);
assert.equal(byId('msr').factor, 1e-3);
assert.equal(byId('microsr').factor, 1e-6);
assert.equal(byId('hemisphere').factor, 2 * Math.PI);
assert.equal(byId('sphere').factor, 4 * Math.PI);
assert.equal(byId('hemisphere').factor * 2, byId('sphere').factor, 'two hemispheres fill the sphere');

// ---- The square-angle factors follow their definitions, not just each other.
const deg2 = Math.pow(Math.PI / 180, 2);
close(byId('deg2').factor, deg2, 1e-15, 'a square degree is (pi/180) squared');
close(byId('deg2').factor, 3.046174e-4, 1e-7, 'NIST appendix B.8 square degree = 3.046 174 E-04 sr');
close(byId('arcmin2').factor, deg2 / 3600, 1e-15, 'a square arcminute is a 1/60 by 1/60 degree');
close(byId('arcsec2').factor, deg2 / 12960000, 1e-15, 'a square arcsecond is a 1/3600 by 1/3600 arcminute');
assert.ok(byId('arcsec2').factor < byId('arcmin2').factor && byId('arcmin2').factor < byId('deg2').factor);

// ---- Formatting: six significant digits, grouped thousands, exponent at the edges.
assert.equal(C.formatSolidAngle(0), '0');
assert.equal(C.formatSolidAngle(1), '1');
assert.equal(C.formatSolidAngle(0.5), '0.5');
assert.equal(C.formatSolidAngle(0.00030461741978670857), '0.000304617');
assert.equal(C.formatSolidAngle(3282.806350011744), '3,282.81');
assert.equal(C.formatSolidAngle(41252.96124941928), '41,253');
assert.equal(C.formatSolidAngle(12.566370614359172), '12.5664');
assert.equal(C.formatSolidAngle(2.3504430539097885e-11), '2.35e-11');
assert.equal(C.formatSolidAngle(1e-6), '1e-6');
assert.equal(C.formatSolidAngle(42545170296.1522), '4.255e+10');
assert.equal(C.formatSolidAngle(1e9), '1e+9');
assert.equal(C.formatSolidAngle(999999999), '999,999,999');

// ---- Reference conversions, derived independently from the definitions.
const oneSqDeg = run('1', 'deg2', 'sr');
close(oneSqDeg.value, Math.pow(Math.PI / 180, 2), 1e-15, 'one square degree in steradians');
assert.equal(oneSqDeg.text, '0.000304617');
assert.equal(oneSqDeg.bigText, '0.000304617 sr');
assert.equal(oneSqDeg.subText, '1 deg\u00b2 = 0.000304617 sr');

const oneSr = run('1', 'sr', 'deg2');
close(oneSr.value, Math.pow(180 / Math.PI, 2), 1e-15, 'one steradian in square degrees');
close(oneSr.value, 3282.8063500117437, 1e-12, 'one steradian is about 3,282.806 square degrees');
assert.equal(oneSr.text, '3,282.81');

const sphereDeg = run('1', 'sphere', 'deg2');
close(sphereDeg.value, 129600 / Math.PI, 1e-15, 'the whole sphere is 129,600/pi square degrees');
close(sphereDeg.value, 41252.96, 1e-5, 'the whole sphere is about 41,253 square degrees');
assert.equal(sphereDeg.bigText, '41,253 deg\u00b2');

assert.equal(run('1', 'sphere', 'sr').bigText, '12.5664 sr');
assert.equal(run('1', 'hemisphere', 'sr').bigText, '6.28319 sr');
assert.equal(run('1', 'hemisphere', 'deg2').bigText, '20,626.5 deg\u00b2');
assert.equal(run('3600', 'arcmin2', 'deg2').value, 1, '3,600 square arcminutes make a square degree');
assert.equal(run('12960000', 'arcsec2', 'deg2').value, 1, '12,960,000 square arcseconds make a square degree');
assert.equal(run('0.2', 'deg2', 'sr').bigText, '6.092e-5 sr', 'the full moon covers about 0.2 square degrees');
assert.equal(run('1', 'msr', 'microsr').bigText, '1,000 \u00b5sr');
assert.equal(run('1', 'microsr', 'sr').bigText, '1e-6 sr');
assert.equal(run('0', 'sr', 'msr').bigText, '0 msr');

// ---- The whole-sphere ceiling: exactly 4 pi sr is allowed, one part more is not.
assert.equal(run('1', 'sphere', 'sr').steradians, 4 * Math.PI);
assert.equal(run('41,252.96', 'deg2', 'sr').bigText, '12.5664 sr', 'just under the sphere is accepted');
assert.equal(failure('41253', 'deg2', 'sr'), C.CAP_MESSAGE, 'a round 41,253 square degrees is over the sphere');
assert.equal(failure('1.000001', 'sphere', 'sr'), C.CAP_MESSAGE);
assert.equal(failure('13', 'sr', 'deg2'), C.CAP_MESSAGE);
assert.equal(failure('148,510,700', 'arcmin2', 'sr'), C.CAP_MESSAGE);

// ---- Round trips: 400 seeded solid angles return to their starting unit.
let seed = 20261203;
const nextRandom = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const unitIds = ['sr', 'msr', 'microsr', 'deg2', 'arcmin2', 'arcsec2'];
let checked = 0;
while (checked < 400) {
  const from = unitIds[Math.floor(nextRandom() * unitIds.length)];
  const to = unitIds[Math.floor(nextRandom() * unitIds.length)];
  const steradians = 4 * Math.PI * nextRandom();
  const value = steradians / byId(from).factor;
  if (!(value > 0) || !Number.isFinite(value)) continue;
  const there = C.convert(value, from, to);
  const back = C.convert(there.value, to, from);
  close(there.steradians, steradians, 1e-12, 'forward steradians');
  close(back.value, value, 1e-11, 'round trip ' + from + '->' + to);
  close(back.steradians, steradians, 1e-11, 'round-trip steradians');
  checked += 1;
}

// ---- Validation messages.
assert.equal(failure('', 'deg2', 'sr'), 'Enter a solid angle to convert.');
assert.equal(failure('   ', 'deg2', 'sr'), 'Enter a solid angle to convert.');
assert.equal(failure('abc', 'deg2', 'sr'), 'Enter the solid angle as a number, such as 1.');
assert.equal(failure('1e3', 'sr', 'deg2'), 'Enter the solid angle as a number, such as 1.');
assert.equal(failure('1,2', 'sr', 'deg2'), 'Enter the solid angle as a number, such as 1.');
assert.equal(failure('-1', 'sr', 'deg2'), 'Enter a solid angle of zero or more.');
assert.equal(failure('-0.0001', 'deg2', 'sr'), 'Enter a solid angle of zero or more.');
try { C.convert(1, 'nope', 'sr'); assert.fail('unknown from unit accepted'); }
catch (error) { assert.equal(error.message, 'Pick the unit the value is written in.'); }
try { C.convert(1, 'sr', 'nope'); assert.fail('unknown to unit accepted'); }
catch (error) { assert.equal(error.message, 'Pick the unit to convert to.'); }

// ---- The catalog record matches the page and every catalog case replays.
const catalogPath = path.join(root, 'frontend/assets/tool-catalog.json');
const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
const records = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(records.length, 1, 'exactly one catalog record');
const record = records[0];
assert.equal(record.name, 'Solid Angle Converter');
assert.equal(record.category, 'Converters');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.ok(Array.isArray(record.sources) && record.sources.length === 3, 'three sources');
for (const source of record.sources) {
  assert.ok(source.title && source.title.length > 20, 'source title is specific');
  assert.ok(/^https:\/\//.test(source.url), 'source URL is https');
}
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
assert.equal(catalog.tools.length, 2774, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2513, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Converters').length, 68, 'Converters count');

const pick = (result, key) => {
  switch (key) {
    case 'value': return result.value;
    case 'text': return result.bigText;
    case 'steradians': return result.steradians;
    default: throw new Error('unknown expected key: ' + key);
  }
};
let replayed = 0;
for (const testCase of record.testCases) {
  const input = testCase.input;
  if (testCase.kind === 'validation') {
    assert.equal(failure(input.value, input.from, input.to), testCase.expected.error, testCase.name);
    replayed += 1;
    continue;
  }
  const result = C.parse(input.value, input.from, input.to);
  for (const [key, want] of Object.entries(testCase.expected)) {
    const actual = pick(result, key);
    if (typeof want === 'number') {
      assert.ok(Math.abs(actual - want) <= Math.abs(want) * 2e-5 + 1e-30,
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
assert.ok(requestedIds.length >= 9, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
for (const id of ['value', 'from', 'to']) {
  assert.ok(new RegExp('<label for="' + id + '">').test(html), 'control has a visible label: ' + id);
}
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/role="status"/.test(html), 'copy feedback is announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:46px/.test(html), 'inputs and pickers keep a touch-sized target');
assert.ok(/min-height:44px/.test(html), 'buttons keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/inputmode="decimal"/.test(html), 'a numeric keyboard is offered on touch');
const options = [...html.matchAll(/<option value="([a-z0-9-]+)"/g)].map((match) => match[1]);
assert.equal(options.length, 16, 'two pickers of eight units');
for (const unit of C.UNITS) {
  assert.equal(options.filter((id) => id === unit.id).length, 2, 'unit option appears in both pickers: ' + unit.id);
}
assert.ok(/<option value="deg2" selected>/.test(html) && /<option value="sr" selected>/.test(html), 'defaults are marked selected');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');

console.log('solid angle converter: 8 golden conversions, 400 round trips, ' + record.testCases.length + ' catalog cases and the page contract pass');
