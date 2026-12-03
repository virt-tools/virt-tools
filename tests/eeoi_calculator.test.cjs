/* EEOI: an independent CO2-per-transport-work model, a seeded voyage sweep,
   catalog replay, and the page's offline contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'eeoi-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* eeoi-core:start */';
const endMarker = '/* eeoi-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|fetch\(|localStorage|navigator\./.test(core), 'the core stays free of DOM and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = EeoiCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.solve(input));
const failure = (input) => {
  try { C.solve(input); } catch (error) { return error.message; }
  return null;
};
const near = (actual, expected, label, tolerance = 1e-9) => {
  assert.ok(Number.isFinite(actual), label + ' is finite');
  assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)),
    label + ': ' + actual + ' != ' + expected);
};

// ---- Independent model: carbon factors multiplied out and divided by work.
const CF = { hfo: 3.1144, lfo: 3.15104, mgo: 3.206, lng: 2.75 };
const DEFAULTS = { cargo: 50000, distance: 1000, distanceUnit: 'nm', hfo: 120, lfo: 0, mgo: 8, lng: 0 };
function oracle(input) {
  const unit = input.distanceUnit || DEFAULTS.distanceUnit;
  const pick = (key) => Number(input[key] == null ? DEFAULTS[key] : input[key]);
  const cargo = pick('cargo');
  const distance = pick('distance');
  const co2 = pick('hfo') * CF.hfo + pick('lfo') * CF.lfo + pick('mgo') * CF.mgo + pick('lng') * CF.lng;
  const work = cargo * distance;
  return { co2, work, eeoi: co2 * 1000000 / work, perTonne: co2 * 1000 / cargo };
}

// ---- Representative cases and their display strings.
const base = run({});
assert.equal(base.headline, '7.99 g CO\u2082/(t\u00b7nm)', 'default headline');
assert.equal(base.subline, '399.38 t CO\u2082 over 50,000,000 t\u00b7nm of transport work', 'default subline');
near(base.co2Total, 399.376, 'default CO2');
near(base.eeoi, 7.98752, 'default EEOI');
near(base.co2PerTonne, 7.98752, 'default CO2 per tonne');
assert.equal(run({ distance: 1852, distanceUnit: 'km' }).headline, '4.31 g CO\u2082/(t\u00b7km)', 'kilometres change the unit');
assert.equal(run({ cargo: 25000, distance: 1140, hfo: 100, lfo: 23, mgo: 0 }).headline,
  '13.47 g CO\u2082/(t\u00b7nm)', 'the guideline example totals give 13.47');
assert.equal(run({ cargo: 100000, distance: 5000, hfo: 0, mgo: 0.01 }).headline,
  '0.0000641 g CO\u2082/(t\u00b7nm)', 'very small indicators keep three significant digits');
const mixed = run({ cargo: 12000, distance: 450, hfo: 0, mgo: 0, lfo: 10, lng: 15 });
assert.equal(mixed.headline, '13.47 g CO\u2082/(t\u00b7nm)', 'LFO and LNG mix');
near(mixed.co2Total, 31.5104 + 41.25, 'mixed CO2');

// ---- Seeded sweep: 400 voyages against the independent model.
let seed = 20261203;
const rnd = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
let compared = 0;
for (let i = 0; i < 400; i++) {
  const unit = i % 2 ? 'km' : 'nm';
  const input = {
    distanceUnit: unit,
    cargo: (1 + rnd() * 499999).toFixed(3),
    distance: (1 + rnd() * 99999).toFixed(3),
    hfo: (rnd() * 20000).toFixed(3),
    lfo: (rnd() * 1000).toFixed(3),
    mgo: (rnd() * 500).toFixed(3),
    lng: (rnd() * 2000).toFixed(3)
  };
  if (input.hfo === '0.000' && input.lfo === '0.000' && input.mgo === '0.000' && input.lng === '0.000') {
    input.mgo = '1';
  }
  const expected = oracle(input);
  const actual = run(input);
  near(actual.co2Total, expected.co2, 'sweep ' + i + ' CO2');
  near(actual.transportWork, expected.work, 'sweep ' + i + ' work');
  near(actual.eeoi, expected.eeoi, 'sweep ' + i + ' EEOI');
  near(actual.co2PerTonne, expected.perTonne, 'sweep ' + i + ' per tonne');
  assert.equal(actual.distanceUnit, unit, 'sweep ' + i + ' unit');
  assert.ok(actual.headline.endsWith(' g CO\u2082/(t\u00b7' + unit + ')'), 'sweep ' + i + ' headline unit');
  compared++;
}

// ---- Fuel factors are the IMO values, and each fuel contributes separately.
for (const fuel of C.FUELS) {
  const total = run({ hfo: 0, lfo: 0, mgo: 0, lng: 0, [fuel.id]: 10 });
  near(total.co2Total, 10 * fuel.cf, fuel.id + ' carbon factor');
}
assert.equal(C.FUELS.length, 4, 'four fuel types');

// ---- Refusals read in the right units and name the field.
assert.equal(failure({ cargo: '' }), 'Cargo carried is required.', 'empty cargo');
assert.equal(failure({ cargo: '0' }), 'Cargo carried must be a number from 1 to 500,000 tonnes.', 'zero cargo');
assert.equal(failure({ cargo: '500001' }), 'Cargo carried must be a number from 1 to 500,000 tonnes.', 'cargo maximum');
assert.equal(failure({ distance: '' }), 'Distance sailed is required.', 'empty distance');
assert.equal(failure({ distance: '0' }), 'Distance sailed must be a number from 1 to 100,000 nm.', 'zero distance');
assert.equal(failure({ distance: '100001', distanceUnit: 'km' }),
  'Distance sailed must be a number from 1 to 100,000 km.', 'kilometre maximum');
assert.equal(failure({ distance: '1e3' }), 'Distance sailed must be a number from 1 to 100,000 nm.', 'exponent notation');
assert.equal(failure({ hfo: '-5' }), 'Heavy fuel oil (HFO) must be a number from 0 to 20,000 tonnes.', 'negative fuel');
assert.equal(failure({ lng: '20001' }), 'LNG must be a number from 0 to 20,000 tonnes.', 'fuel maximum');
assert.equal(failure({ hfo: '0', lfo: '0', mgo: '0', lng: '0' }), 'Enter at least one fuel quantity above zero.', 'no fuel');
assert.equal(failure({ distanceUnit: 'miles' }), 'Distance unit must be nautical miles or kilometres.', 'unknown unit');
assert.equal(failure({ mgo: '1,5' }),
  'Diesel / gas oil (MGO, MDO) must be a number from 0 to 20,000 tonnes.', 'decimal comma');
assert.equal(failure({ hfo: '' }), 'Heavy fuel oil (HFO) is required.', 'empty fuel field');

// ---- Catalog replay: every case in the shipped record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(entry.category, 'Oil, Gas & Marine Engineering', 'category');
assert.equal(entry.subcategory, 'Estimation & calculation', 'subcategory');
assert.equal(entry.risk, 'moderate', 'risk');
assert.equal(entry.maturity, 'draft', 'maturity');
assert.equal(entry.listed, true, 'listed');
assert.ok(entry.method.length > 900, 'the method explains the arithmetic');
assert.equal(entry.sources.length, 2, 'two sources');
assert.deepEqual(entry.sources.map((source) => source.url), [
  'https://wwwcdn.imo.org/localresources/en/OurWork/Environment/Documents/Circ-684.pdf',
  'https://wwwcdn.imo.org/localresources/en/OurWork/Environment/Documents/Air%20pollution/M2%20EE%20regulations%20and%20guidelines%20final.pdf'
], 'the sources are the guideline and the module that repeats its carbon factors');
assert.equal(entry.testCases.length, 26, 'all catalog cases shipped');
const kinds = (kind) => entry.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(kinds('golden'), 7, 'golden cases');
assert.equal(kinds('boundary'), 6, 'boundary cases');
assert.equal(kinds('validation'), 13, 'validation cases');
for (const testCase of entry.testCases) {
  if (testCase.expected.expectedError) {
    assert.equal(failure(testCase.input), testCase.expected.expectedError, testCase.name);
    continue;
  }
  const result = run(testCase.input);
  for (const [key, value] of Object.entries(testCase.expected)) {
    if (typeof value === 'number') {
      near(result[key], value, testCase.name + ' ' + key);
    } else {
      assert.deepEqual(result[key], value, testCase.name + ' ' + key);
    }
  }
}

// ---- Uniqueness: no other record claims this slug, name, alias or capability.
const keyOwners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!keyOwners.has(folded)) keyOwners.set(folded, new Set());
    keyOwners.get(folded).add(tool.slug);
  }
}
for (const key of [entry.slug, entry.name].concat(entry.aliases)) {
  assert.deepEqual(Array.from(keyOwners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'aliases are internally unique');
assert.equal(new Set(entry.tags).size, entry.tags.length, 'tags are internally unique');
for (const tag of ['oil-gas-marine-engineering', 'eeoi', 'energy-efficiency', 'shipping']) {
  assert.ok(entry.tags.includes(tag), 'new tag present: ' + tag);
}
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const haystack = [tool.slug, tool.name, tool.description, (tool.aliases || []).join(' '), tool.method || '']
    .join(' ').toLowerCase();
  assert.ok(!/eeoi|energy efficiency operational|tonne-mile|ton-mile|carbon intensity/.test(haystack),
    'no duplicate capability: ' + tool.slug);
}

// ---- The page stays self-contained, offline and keyboard accessible.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'page must not use the network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'page must not load remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'page must not load remote styles');
assert.ok(!/https?:\/\//.test(html), 'page must not link off-site');
assert.ok(html.includes('<form id="eeoi-form"'), 'form missing');
assert.ok(html.includes('<div id="site-header"></div>'), 'shared header hook missing');
assert.ok(html.includes('aria-live="polite"'), 'result region must be announced');
assert.ok(html.includes('role="alert"'), 'error region must be announced');
assert.ok(html.includes('[hidden]{display:none!important}'), 'the hidden rule must beat the grid display rule');
for (const id of ['cargo', 'distance', 'distance-unit', 'fuel-hfo', 'fuel-lfo', 'fuel-mgo', 'fuel-lng']) {
  assert.ok(html.includes('id="' + id + '"'), 'control ' + id + ' missing');
  assert.ok(new RegExp('<label[^>]+for="' + id + '"').test(html), 'label for ' + id + ' missing');
}
assert.ok(html.includes('<option value="nm" selected>'), 'nautical miles are the default');
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'page must not use inline event handlers');
assert.ok(!/type="hidden"/i.test(html), 'no hidden inputs');
assert.equal((html.match(/<button /g) || []).length, 2, 'one action and one copy button');
assert.ok(!/autocomplete="on"/.test(html), 'inputs are not autocompleted');
const ids = Array.from(html.matchAll(/\sid="([^"]+)"/g), (match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'no duplicate ids');

console.log('eeoi: ' + entry.testCases.length + ' catalog cases, '
  + compared + ' voyages compared with an independent model, '
  + C.FUELS.length + ' fuel factors checked');
