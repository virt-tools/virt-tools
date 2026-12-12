/* Carlson Trophic State Index: replays every catalog case, recomputes the three
   published equations independently, checks the band boundaries, the
   chlorophyll-first priority, the refusals and the offline page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'carlson-trophic-state-index';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* tsi-core:start */';
const endMarker = '/* tsi-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|navigator\.|fetch\(|localStorage|XMLHttpRequest/.test(core),
  'the core stays free of DOM, storage and network access');

const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = TsiCore;', sandbox);
const C = sandbox.module.exports;

const close = (actual, expected, label) =>
  assert.ok(Math.abs(actual - expected) < 1e-9, `${label}: ${actual} != ${expected}`);

// ---- Published equations, recomputed here from Carlson's constants rather than
// read back from the page.
const sd = (m) => 60 - 14.41 * Math.log(m);
const chl = (x) => 9.81 * Math.log(x) + 30.6;
const tp = (x) => 14.42 * Math.log(x) + 4.15;
for (const [value, expected] of [[1, 60], [2, sd(2)], [8, sd(8)], [0.25, sd(0.25)], [1.5, sd(1.5)]]) {
  close(C.tsiSecchi(value), expected, `Secchi ${value}`);
}
for (const [value, expected] of [[0.95, chl(0.95)], [2.6, chl(2.6)], [8, chl(8)], [12, chl(12)]]) {
  close(C.tsiChlorophyll(value), expected, `chlorophyll ${value}`);
}
for (const [value, expected] of [[6, tp(6)], [30, tp(30)], [48, tp(48)], [192, tp(192)]]) {
  close(C.tsiPhosphorus(value), expected, `phosphorus ${value}`);
}

// ---- NALMS anchors: 1 m Secchi is 60, 0.95 ug/L chlorophyll and 6 ug/L
// phosphorus are about 30, 48 ug/L phosphorus is about 60 and 192 ug/L is
// about 80. These follow from the published table, not from the page.
close(C.tsiSecchi(1), 60, '1 m anchor');
assert.ok(Math.abs(C.tsiChlorophyll(0.95) - 30) < 0.2, 'chlorophyll TSI 30 anchor');
assert.ok(Math.abs(C.tsiPhosphorus(6) - 30) < 0.2, 'phosphorus TSI 30 anchor');
assert.ok(Math.abs(C.tsiPhosphorus(48) - 60) < 0.2, 'phosphorus TSI 60 anchor');
assert.ok(Math.abs(C.tsiPhosphorus(192) - 80) < 0.2, 'phosphorus TSI 80 anchor');
// A doubling of Secchi depth lowers the index by 10 units (base-2 scale).
close(C.tsiSecchi(1) - C.tsiSecchi(2), 14.41 * Math.LN2, 'Secchi doubling step');

// ---- Band edges, including the exact boundaries and the upper cap at 80.
const bandAt = (tsi) => C.bandFor(tsi);
assert.equal(bandAt(29.999).index, 0);
assert.equal(bandAt(30).index, 1);
assert.equal(bandAt(30).term, 'Oligotrophic');
assert.equal(bandAt(39.999).index, 1);
assert.equal(bandAt(40).index, 2);
assert.equal(bandAt(40).term, 'Mesotrophic');
assert.equal(bandAt(49.999).index, 2);
assert.equal(bandAt(50).index, 3);
assert.equal(bandAt(50).term, 'Eutrophic');
assert.equal(bandAt(59.999).index, 3);
assert.equal(bandAt(60).index, 4);
assert.equal(bandAt(69.999).index, 4);
assert.equal(bandAt(70).index, 5);
assert.equal(bandAt(70).term, 'Hypereutrophic');
assert.equal(bandAt(80).index, 5);
assert.equal(bandAt(80.001).index, 6);
assert.equal(C.BANDS.length, 7, 'seven published bands');

// ---- Priority: chlorophyll, then Secchi depth, then total phosphorus. The
// page never averages the three.
const order = (input) => C.describe(input).indices.map((item) => item.key).join(',');
assert.equal(order({ secchi: '2', chlorophyll: '8', phosphorus: '30' }), 'chlorophyll,secchi,phosphorus');
assert.equal(order({ secchi: '2', phosphorus: '30' }), 'secchi,phosphorus');
assert.equal(order({ phosphorus: '30' }), 'phosphorus');
assert.equal(C.describe({ secchi: '2', chlorophyll: '8', phosphorus: '30' }).primary, 'chlorophyll');
assert.equal(C.describe({ secchi: '2', phosphorus: '30' }).primary, 'secchi');
assert.equal(C.describe({ phosphorus: '30' }).primary, 'phosphorus');
const full = C.describe({ secchi: '2', chlorophyll: '8', phosphorus: '30' });
assert.ok(!('average' in full), 'no averaged TSI is produced');
assert.equal(full.indices.filter((item) => item.primary).length, 1, 'exactly one primary index');
assert.equal(full.spread, Math.max(chl(8), sd(2), tp(30)) - Math.min(chl(8), sd(2), tp(30)), 'spread is arithmetic');

// ---- Refusals.
const rejects = (input, pattern, label) => assert.throws(() => C.describe(input), pattern, label);
rejects({}, /Enter at least one measurement/);
rejects({ secchi: '', chlorophyll: '', phosphorus: '' }, /Enter at least one measurement/);
rejects({ secchi: '0' }, /Enter a Secchi depth above 0 m\./);
rejects({ chlorophyll: '-1' }, /Enter a chlorophyll-a concentration above 0/);
rejects({ phosphorus: '0.0' }, /Enter a total phosphorus concentration above 0/);
rejects({ secchi: 'abc' }, /"abc" is not a number for the Secchi depth\./);
rejects({ chlorophyll: '1e3' }, /is not a number for the chlorophyll-a concentration\./);
rejects({ secchi: '500' }, /Enter a Secchi depth up to 200 m\./);
rejects({ chlorophyll: '6000' }, /Enter a chlorophyll-a concentration up to 5000/);
rejects({ phosphorus: '10001' }, /Enter a total phosphorus concentration up to 10000/);
assert.equal(C.parseMeasurement('  ', 'secchi'), null, 'blank is an absent measurement');
assert.equal(C.parseMeasurement('.5', 'secchi'), 0.5, 'a leading decimal point is accepted');
assert.equal(C.parseMeasurement(' 16 ', 'chlorophyll'), 16, 'surrounding whitespace is accepted');

// ---- The page contract.
assert.match(html, /<h1>Carlson Trophic State Index Calculator<\/h1>/);
assert.match(html, /id="in-secchi"/);
assert.match(html, /id="in-chl"/);
assert.match(html, /id="in-tp"/);
assert.match(html, /<label class="f" for="in-secchi">Secchi depth<\/label>/);
assert.match(html, /<label class="f" for="in-chl">Chlorophyll-a<\/label>/);
assert.match(html, /<label class="f" for="in-tp">Total phosphorus<\/label>/);
assert.match(html, /Everything runs locally in your browser/);
assert.ok(!/https?:\/\//.test(html), 'no external resources on the page');
assert.ok(!/onclick=|onsubmit=|oninput=/.test(html), 'no inline event handler attributes');

// ---- Catalog record and every canonical test case.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog entry present');
assert.equal(record.category, 'Environment');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.sources.length, 2, 'two published sources');
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url)), 'sources are https');
assert.ok(record.method && record.method.length > 700, 'method explains the equations and the no-averaging rule');
assert.ok(record.description.endsWith('Runs locally in your browser.'));
assert.equal(record.testCases.length, 20, 'catalog has the full test case set');
assert.equal(catalog.tools.length, 2903, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2641, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Environment').length, 73, 'Environment count');
assert.equal(new Set(catalog.tools.map((tool) => tool.slug)).size, catalog.tools.length, 'slugs are unique');

for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.throws(
      () => C.describe(testCase.input),
      new RegExp(testCase.expectedError.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
      testCase.name
    );
    continue;
  }
  const result = C.describe(testCase.input);
  for (const [key, value] of Object.entries(testCase.expected)) {
    const actual = key === 'bandIndex' ? result.primaryBand.index
      : ['range', 'term'].includes(key) ? result.primaryBand[key]
      : result[key];
    if (key === 'indexCount') {
      assert.equal(result.indices.length, value, testCase.name + ' indexCount');
    } else if (value === null) {
      assert.equal(actual, null, testCase.name + ' ' + key);
    } else if (typeof value === 'number' && key !== 'bandIndex') {
      close(actual, value, testCase.name + ' ' + key);
    } else {
      assert.equal(actual, value, testCase.name + ' ' + key);
    }
  }
}

console.log(slug + ': all checks passed (' + record.testCases.length + ' catalog cases)');
