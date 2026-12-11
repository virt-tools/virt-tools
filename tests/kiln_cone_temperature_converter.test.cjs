/* Kiln cone temperature converter: the fixture is a separate transcription of
   the Orton chart, and the suite checks the page table against it, the unit
   conversions, every catalog case, the page contracts and the catalog record. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'kiln-cone-temperature-converter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* kilncone-core:start */';
const endMarker = '/* kilncone-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = KilnConeCore;', sandbox);
const C = sandbox.module.exports;
const same = (actual, expected) => JSON.stringify(actual) === JSON.stringify(expected);

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record present');
const fixture = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/kiln_cone_vectors.json'), 'utf8'));

const failure = (input) => {
  try { C.convert(input); } catch (error) { return error.message; }
  return null;
};

// ---- Rate vocabulary.
assert.ok(same(C.RATES.map((rate) => rate.key), ['slow', 'medium', 'fast']));
assert.ok(same(C.RATES.map((rate) => rate.label), ['Slow', 'Medium', 'Fast']));
assert.equal(C.RATES[0].fRate, '27 °F/hr');
assert.equal(C.RATES[1].cRate, '60 °C/hr');

// ---- The page table is the fixture, cell for cell.
assert.equal(C.CONES.length, 38, '38 cone rows');
assert.equal(fixture.cones.length, 38, 'fixture rows');
assert.equal(new Set(C.CONES.map((cone) => cone.cone)).size, 38, 'unique cone labels');
for (let i = 0; i < fixture.cones.length; i++) {
  assert.ok(same(C.CONES[i], fixture.cones[i]), 'row ' + fixture.cones[i].cone);
}

// ---- Every published Fahrenheit value agrees with its Celsius partner, both
// columns climb with the cone number, and the blanks are the documented ones.
const blanks = [];
for (const cone of C.CONES) {
  for (let i = 0; i < 3; i++) {
    const f = cone.f[i];
    const c = cone.c[i];
    assert.equal(f === null, c === null, 'paired blanks at cone ' + cone.cone + ' rate ' + i);
    if (f === null) { blanks.push(cone.cone + ':' + C.RATES[i].key); continue; }
    assert.ok(Math.abs((f - 32) * 5 / 9 - c) <= 1, 'unit pair at cone ' + cone.cone + ' rate ' + i);
  }
}
assert.deepEqual(blanks, [
  '022:slow', '021:slow', '020:slow'
], 'the only unpublished cells');
for (let i = 0; i < 3; i++) {
  let previous = null;
  for (const cone of C.CONES) {
    if (cone.f[i] === null) continue;
    if (previous !== null) assert.ok(cone.f[i] > previous, 'column ' + i + ' climbs at cone ' + cone.cone);
    previous = cone.f[i];
  }
}

// ---- Published anchors.
assert.deepEqual([C.CONES.find((c) => c.cone === '6').f[1], C.CONES.find((c) => c.cone === '6').c[1]], [2232, 1222]);
assert.deepEqual([C.CONES.find((c) => c.cone === '04').f[1], C.CONES.find((c) => c.cone === '04').c[1]], [1945, 1063]);
assert.deepEqual([C.CONES.find((c) => c.cone === '10').f[1], C.CONES.find((c) => c.cone === '10').c[1]], [2345, 1285]);
assert.deepEqual([C.CONES[0].f[1], C.CONES[0].c[1]], [1087, 586]);
assert.deepEqual([C.CONES[37].f[2], C.CONES[37].c[2]], [2523, 1384]);

// ---- The default lookup.
const six = C.convert({ mode: 'cone', cone: '6', rate: 'medium' });
assert.equal(six.f, 2232);
assert.equal(six.c, 1222);
assert.equal(six.published, true);
assert.ok(same(six.rates.map((row) => [row.key, row.f, row.c]), [['slow', 2165, 1185], ['medium', 2232, 1222], ['fast', 2269, 1243]]));
assert.equal(six.cooler.cone, '5½');
assert.equal(six.hotter.cone, '7');

// ---- The first and last cones have only one neighbour.
const first = C.convert({ mode: 'cone', cone: '022', rate: 'medium' });
assert.equal(first.cooler, null);
assert.equal(first.hotter.cone, '021');
const last = C.convert({ mode: 'cone', cone: '14', rate: 'medium' });
assert.equal(last.hotter, null);
assert.equal(last.cooler.cone, '13');

// ---- An unpublished cell is reported, not guessed.
const unpublished = C.convert({ mode: 'cone', cone: '022', rate: 'slow' });
assert.equal(unpublished.published, false);
assert.equal(unpublished.f, null);
assert.equal(unpublished.c, null);

// ---- The nearest cone brackets the entered temperature, ties go to the cooler cone.
const bracket = C.convert({ mode: 'temp', temperature: '2180', unit: 'F', rate: 'medium' });
assert.equal(bracket.cone, '5');
assert.equal(bracket.delta, 13);
assert.equal(bracket.below.cone, '5');
assert.equal(bracket.above.cone, '5½');
const tie = C.convert({ mode: 'temp', temperature: '2247', unit: 'F', rate: 'medium' });
assert.equal(tie.cone, '6', 'tie resolves to the cooler cone');
assert.equal(tie.delta, 15);
const exact = C.convert({ mode: 'temp', temperature: '1222', unit: 'C', rate: 'medium' });
assert.equal(exact.cone, '6');
assert.equal(exact.delta, 0);

// ---- The catalog cases (goldens, boundaries and every refusal).
const byKind = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(record.testCases.length, 20, 'catalog cases');
assert.equal(byKind('golden'), 8);
assert.equal(byKind('boundary'), 5);
assert.equal(byKind('validation'), 7);
for (const testCase of record.testCases) {
  if (testCase.expectedError) {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const value = C.convert(testCase.input);
  for (const key of Object.keys(testCase.expected)) {
    assert.ok(same(value[key], testCase.expected[key]), testCase.name + '.' + key);
  }
}

// ---- Page contracts.
assert.ok(html.includes('/assets/app.js') && html.includes('/assets/style.css'), 'shared shell assets missing');
assert.ok(html.includes('role="alert"'), 'error announcement missing');
assert.ok(html.includes('aria-live="polite" aria-atomic="true"'), 'result region missing');
assert.ok(html.includes('min-height:44px'), 'controls must stay at a 44 px touch target');
assert.ok(/@media \(max-width:360px\)/.test(html), 'small-screen rule missing');
assert.ok(html.includes('overflow-x:auto'), 'the wide table must scroll inside its own box');
assert.ok(!/style="[^"]*width:\s*\d{3,}px/.test(html), 'fixed wide inline styles');
for (const id of ['cone', 'temp', 'unit', 'rate']) {
  assert.ok(html.includes('for="' + id + '"'), 'missing label for ' + id);
  assert.ok(html.includes('id="' + id + '"'), 'missing control ' + id);
}
for (const id of ['cone-form', 'cone-err', 'cone-out', 'rate-table', 'rate-body', 'rate-caption', 'submit', 'reset', 'cone-field', 'temp-field', 'unit-field']) {
  assert.ok(html.includes('id="' + id + '"'), 'missing id ' + id);
}
assert.ok(html.includes('name="mode"'), 'mode choice missing');
assert.ok(html.includes('value="cone"') && html.includes('value="temp"'), 'both modes missing');

// ---- Catalog record.
assert.equal(record.name, 'Kiln Cone Temperature Converter');
assert.equal(record.category, 'Crafts & Hobbies');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.sources.length, 1, 'one published source');
assert.ok(/ortonceramic\.com/.test(record.sources[0].url), 'Orton source');
assert.deepEqual(record.sources[0].url, 'https://ortonceramic.com/_files/ugd/7c9d79_655ff5f02f474711ad75e37f7f5bd03b.pdf');
assert.ok(record.method.length > 700, 'the method explains the chart and its limits');
assert.ok(/not replace witness cones|does not replace/.test(record.method), 'the method states the limit');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');

const publicCount = catalog.tools.filter((tool) => tool.listed).length;
assert.equal(catalog.tools.length, 2889, 'catalog records');
assert.equal(publicCount, 2628, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Crafts & Hobbies').length, 73, 'Crafts & Hobbies count');

console.log('kiln cone: ' + C.CONES.length + ' chart rows, ' + record.testCases.length + ' catalog cases, unit pairs, brackets and page contracts passed');
