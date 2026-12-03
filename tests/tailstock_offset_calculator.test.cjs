/* Tailstock offset: an independent taper-geometry model, a seeded sweep,
   catalog replay, and the page's offline contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'tailstock-offset-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* tailstock-core:start */';
const endMarker = '/* tailstock-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|fetch\(|localStorage|navigator\./.test(core), 'the core stays free of DOM and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = TailstockCore;', sandbox);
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

// ---- Independent model: plain trigonometry, no shared code with the page.
const RAD = Math.PI / 180;
function oracle(input) {
  const pick = (key, fallback) => Number(input[key] == null ? fallback : input[key]);
  const large = pick('large', 60);
  const small = pick('small', 50);
  const taper = pick('taperLength', 200);
  const length = pick('workpieceLength', 300);
  const diff = large - small;
  const half = Math.atan(diff / (2 * taper)) / RAD;
  return {
    diff,
    offset: diff * length / (2 * taper),
    half,
    included: half * 2,
    perUnit: diff / taper,
    ratio: taper / diff
  };
}

// ---- Representative cases and their display strings.
const base = run({});
assert.equal(base.headline, '7.5 mm offset', 'default headline');
assert.equal(base.subline, '1.432\u00b0 compound rest for a 2.864\u00b0 included taper', 'default subline');
near(base.offset, 7.5, 'default offset');
near(base.halfAngle, 1.4320961841646465, 'default half angle');
near(base.taperPerUnit, 0.05, 'default taper per unit');
near(base.ratio, 20, 'default ratio');
assert.equal(base.unit, 'mm', 'default unit');

const inch = run({ unit: 'in', large: 2.5, small: 2, taperLength: 4, workpieceLength: 12 });
assert.equal(inch.headline, '0.75 in offset', 'inch headline');
near(inch.offset, 0.75, 'inch offset');
near(inch.ratio, 8, 'inch ratio');
assert.equal(inch.unitName, 'inch', 'inch unit name');

const point = run({ large: 20, small: 0, taperLength: 50, workpieceLength: 100 });
assert.equal(point.headline, '20 mm offset', 'point headline');
near(point.halfAngle, 11.309932474020215, 'point half angle');

const full = run({ large: 60, small: 50, taperLength: 200, workpieceLength: 200 });
assert.equal(full.headline, '5 mm offset', 'full-length taper is half the diameter difference');

// ---- Seeded sweep: 400 tapers against the independent model.
let seed = 20261203;
const rnd = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
let compared = 0;
for (let i = 0; i < 400; i++) {
  const unit = i % 2 ? 'in' : 'mm';
  const max = unit === 'in' ? 300 : 5000;
  const maxLength = unit === 'in' ? 400 : 10000;
  const large = Math.max(unit === 'in' ? 0.003 : 0.02, rnd() * max);
  const small = rnd() * large * 0.85;
  const taper = Math.max(unit === 'in' ? 0.001 : 0.01, rnd() * max * 0.5);
  const length = taper + rnd() * (maxLength - taper);
  const input = {
    unit,
    large: large.toFixed(3),
    small: small.toFixed(3),
    taperLength: taper.toFixed(3),
    workpieceLength: length.toFixed(3)
  };
  const expected = oracle(input);
  const actual = run(input);
  near(actual.offset, expected.offset, 'sweep ' + i + ' offset');
  near(actual.halfAngle, expected.half, 'sweep ' + i + ' half angle');
  near(actual.includedAngle, expected.included, 'sweep ' + i + ' included angle');
  near(actual.taperPerUnit, expected.perUnit, 'sweep ' + i + ' taper per unit');
  near(actual.ratio, expected.ratio, 'sweep ' + i + ' ratio');
  near(actual.difference, expected.diff, 'sweep ' + i + ' difference');
  assert.equal(actual.unit, unit, 'sweep ' + i + ' unit');
  assert.ok(actual.headline.endsWith(' ' + unit + ' offset'), 'sweep ' + i + ' headline unit');
  compared++;
}

// ---- Refusals name the field and stay in the chosen unit.
assert.equal(failure({ large: '' }), 'Large-end diameter is required.', 'empty large end');
assert.equal(failure({ large: '0' }), 'Large-end diameter must be a number from 0.01 to 10,000 mm.', 'zero large end');
assert.equal(failure({ unit: 'in', large: '401' }), 'Large-end diameter must be a number from 0.001 to 400 in.', 'inch maximum');
assert.equal(failure({ large: 50, small: 50 }), 'Large-end diameter must be greater than the small-end diameter.', 'equal diameters');
assert.equal(failure({ large: 40, small: 50 }), 'Large-end diameter must be greater than the small-end diameter.', 'reversed diameters');
assert.equal(failure({ small: '-1' }), 'Small-end diameter must be a number from 0 to 10,000 mm.', 'negative small end');
assert.equal(failure({ taperLength: '' }), 'Taper length is required.', 'empty taper length');
assert.equal(failure({ taperLength: '0' }), 'Taper length must be a number from 0.01 to 10,000 mm.', 'zero taper length');
assert.equal(failure({ taperLength: 300, workpieceLength: 250 }), 'Taper length cannot be longer than the length between centres.', 'taper longer than the work');
assert.equal(failure({ workpieceLength: '' }), 'Length between centres is required.', 'empty work length');
assert.equal(failure({ workpieceLength: '1e3' }), 'Length between centres must be a number from 0.01 to 10,000 mm.', 'exponent notation');
assert.equal(failure({ small: '1,5' }), 'Small-end diameter must be a number from 0 to 10,000 mm.', 'decimal comma');
assert.equal(failure({ unit: 'cm' }), 'Unit must be millimetres or inches.', 'unknown unit');

// ---- Catalog replay: every case in the shipped record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(entry.category, 'Mechanical & Structural Engineering', 'category');
assert.equal(entry.subcategory, 'Estimation & calculation', 'subcategory');
assert.equal(entry.risk, 'low', 'risk');
assert.equal(entry.maturity, 'draft', 'maturity');
assert.equal(entry.listed, true, 'listed');
assert.ok(entry.method.length > 900, 'the method explains the arithmetic');
assert.equal(entry.sources.length, 2, 'two sources');
assert.deepEqual(entry.sources.map((source) => source.url), [
  'https://engineer-data.com/engineering-guides/lathe-machine-taper.html',
  'https://indumor.com/en/calculators/taper-calculator.php'
], 'the sources document the offset formula');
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
for (const tag of ['mechanical-&-structural-engineering', 'lathe', 'taper-turning', 'tailstock']) {
  assert.ok(entry.tags.includes(tag), 'new tag present: ' + tag);
}
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const haystack = [tool.slug, tool.name, tool.description, (tool.aliases || []).join(' '), tool.method || '']
    .join(' ').toLowerCase();
  assert.ok(!/tailstock|taper turning|setover/.test(haystack), 'no duplicate capability: ' + tool.slug);
}

// ---- The page stays self-contained, offline and keyboard accessible.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'page must not use the network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'page must not load remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'page must not load remote styles');
assert.ok(!/https?:\/\//.test(html), 'page must not link off-site');
assert.ok(html.includes('<form id="tailstock-form"'), 'form missing');
assert.ok(html.includes('<div id="site-header"></div>'), 'shared header hook missing');
assert.ok(html.includes('aria-live="polite"'), 'result region must be announced');
assert.ok(html.includes('role="alert"'), 'error region must be announced');
assert.ok(html.includes('[hidden]{display:none!important}'), 'the hidden rule must beat the grid display rule');
for (const id of ['unit', 'large', 'small', 'taper-length', 'workpiece-length']) {
  assert.ok(html.includes('id="' + id + '"'), 'control ' + id + ' missing');
  assert.ok(new RegExp('<label[^>]+for="' + id + '"').test(html), 'label for ' + id + ' missing');
}
assert.ok(html.includes('<option value="mm" selected>'), 'millimetres are the default');
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'page must not use inline event handlers');
assert.ok(!/type="hidden"/i.test(html), 'no hidden inputs');
assert.equal((html.match(/<button /g) || []).length, 2, 'one action and one copy button');
assert.ok(!/autocomplete="on"/.test(html), 'inputs are not autocompleted');
const ids = Array.from(html.matchAll(/\sid="([^"]+)"/g), (match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'no duplicate ids');

console.log('tailstock: ' + entry.testCases.length + ' catalog cases, '
  + compared + ' tapers compared with an independent geometric model');
