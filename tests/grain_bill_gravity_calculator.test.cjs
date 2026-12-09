/* Grain bill gravity: the points-per-pound-per-gallon model, the extract
   conversion, both directions, validation messages, the catalog record and the
   page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'grain-bill-gravity-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* grain-bill-core:start */';
const endMarker = '/* grain-bill-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = GrainBillCore;', sandbox);
const C = sandbox.module.exports;

const failure = (fn) => {
  try { fn(); } catch (error) { return error.message; }
  return null;
};
const close = (got, expected, label) =>
  assert.ok(Math.abs(got - expected) <= 1e-6, label + ': got ' + got + ', expected ' + expected);
const run = (input) => C.plan(input);
const base = JSON.parse(JSON.stringify(C.DEFAULTS));
const withInput = (patch) => Object.assign({}, base, patch);

// ---- Constants.
assert.equal(C.SUCROSE_PPG, 46.21, 'sucrose points per pound per gallon');
close(C.KG_PER_LB, 0.45359237, 'kilograms per pound');
close(C.L_PER_GAL, 3.785411784, 'litres per US gallon');
assert.deepEqual(Object.keys(C.LIMITS).sort(),
  ['efficiency', 'extract', 'grainKg', 'grains', 'og', 'ppg', 'volumeL'], 'limit names');
assert.equal(C.LIMITS.grains, 12, 'grain limit');

// ---- Defaults: 10 lb at 37 plus 1 lb at 34 in 5 US gallons at 72 percent.
const defaults = run(null);
assert.equal(defaults.mode, 'plan');
assert.equal(defaults.grains.length, 2);
close(defaults.potentialPoints, 404, 'default potential points');
close(defaults.points, 58.176, 'default gravity points');
close(defaults.og, 1.058176, 'default original gravity');
close(defaults.efficiency, 72, 'default efficiency');
close(defaults.totalLb, 11, 'default grain weight');
close(defaults.totalKg, 11 * 0.45359237, 'default grain weight in kilograms');
close(defaults.volumeGal, 5, 'default volume');
close(defaults.grains[0].sharePct, 370 / 404 * 100, 'base malt share');
close(defaults.grains[1].sharePct, 34 / 404 * 100, 'specialty malt share');
assert.equal(defaults.warnings.length, 0, 'the defaults raise no warning');

// ---- Metric volume and weight agree with the US form.
const metric = run({ volume: '18.92705892', volumeUnit: 'l', efficiency: '72',
  grains: [{ weight: String(10 * 0.45359237), unit: 'kg', potential: '37' },
           { weight: String(0.45359237), unit: 'kg', potential: '34' }] });
close(metric.og, 1.058176, 'litres and kilograms round-trip the US example');
close(metric.volumeGal, 5, 'converted volume');

// ---- Extract percent converts through the sucrose reference.
const extract = run({ potentialUnit: 'extract',
  grains: [{ weight: '10', unit: 'lb', potential: '80' }] });
close(extract.grains[0].ppg, 36.968, '80 percent extract in PPG');
close(extract.potentialPoints, 369.68, 'potential from extract');

// ---- Check direction recovers the efficiency; collected points are gravity points times volume.
const check = run(withInput({ mode: 'check', measuredOg: '1.052' }));
close(check.points, 52, 'measured gravity points');
close(check.collectedPoints, 260, 'collected points');
close(check.efficiency, 260 / 404 * 100, 'efficiency from a measured gravity');
assert.equal(check.mode, 'check');

// ---- Mixed units add up.
const mixed = run({ volume: '20', volumeUnit: 'l', efficiency: '70',
  grains: [{ weight: '3', unit: 'kg', potential: '38' },
           { weight: '2', unit: 'lb', potential: '34' }] });
close(mixed.totalLb, 3 * 2.2046226218487757 + 2, 'mixed grain weight');
close(mixed.potentialPoints, mixed.grains[0].potentialPoints + mixed.grains[1].potentialPoints, 'grains sum');

// ---- Blank rows are ignored, a decimal comma is read as a point, and numbers are accepted.
const blanks = run(withInput({ grains: [{ weight: '10', unit: 'lb', potential: '37' },
  { weight: '', unit: 'lb', potential: '' }] }));
close(blanks.grains.length, 1, 'a blank row is skipped');
close(run(withInput({ volume: '5,5' })).volume, 5.5, 'decimal comma');
close(run(withInput({ efficiency: 72 })).efficiency, 72, 'numeric efficiency');
close(run(withInput({ grains: [{ weight: 10, unit: 'lb', potential: 37 }] })).grains.length, 1, 'numeric grain');

// ---- Warnings: unusual efficiency, over-potential reading, very strong wort.
assert.ok(run(withInput({ efficiency: '50' })).warnings.some((w) => /outside 55 to 90 percent/.test(w)),
  'an unusual efficiency is called out');
const over = run(withInput({ mode: 'check', measuredOg: '1.200' }));
assert.ok(over.efficiency > 100, 'the reading exceeds the bill potential');
assert.ok(over.warnings.some((w) => /above the grain bill's maximum potential/.test(w)),
  'the impossible reading is called out');
assert.ok(over.warnings.some((w) => /very strong wort/.test(w)), 'a 1.200 wort is called out');
assert.ok(!run(withInput({ efficiency: '72' })).warnings.length, 'a normal bill is quiet');

// ---- Validation messages.
assert.equal(failure(() => run(withInput({ volume: '' }))), 'Enter the batch volume.');
assert.equal(failure(() => run(withInput({ volume: 'five' }))), 'Batch volume must be a number.');
assert.equal(failure(() => run(withInput({ volume: '0.05' }))), 'Enter a batch volume from 0.1 to 10,000 litres.');
assert.equal(failure(() => run(withInput({ volume: '10001' }))), 'Enter a batch volume from 0.1 to 10,000 litres.');
assert.equal(failure(() => run(withInput({ volumeUnit: 'oz' }))), 'Choose gallons or litres for the batch volume.');
assert.equal(failure(() => run(withInput({ efficiency: '' }))), 'Enter the brewhouse efficiency.');
assert.equal(failure(() => run(withInput({ efficiency: '0' }))), 'Enter an efficiency from 1 to 100 percent.');
assert.equal(failure(() => run(withInput({ efficiency: '101' }))), 'Enter an efficiency from 1 to 100 percent.');
assert.equal(failure(() => run(withInput({ mode: 'check', measuredOg: '' }))), 'Enter the measured original gravity.');
assert.equal(failure(() => run(withInput({ mode: 'check', measuredOg: '0.999' }))), 'Enter a measured gravity from 1.000 to 1.200.');
assert.equal(failure(() => run(withInput({ mode: 'check', measuredOg: '1.201' }))), 'Enter a measured gravity from 1.000 to 1.200.');
assert.equal(failure(() => run(withInput({ mode: 'guess' }))), 'Choose whether to plan from efficiency or check a measured gravity.');
assert.equal(failure(() => run(withInput({ potentialUnit: 'brix' }))), 'Choose PPG or extract percent for the potentials.');
assert.equal(failure(() => run(withInput({ grains: [] }))), 'Add at least one grain or fermentable.');
assert.equal(failure(() => run(withInput({ grains: new Array(13).fill({ weight: '1', unit: 'lb', potential: '36' }) }))),
  'Use at most 12 grains or fermentables.');
assert.equal(failure(() => run(withInput({ grains: [{ weight: '', unit: 'lb', potential: '37' }] }))),
  'Enter a weight for every grain.');
assert.equal(failure(() => run(withInput({ grains: [{ weight: '10', unit: 'lb', potential: '' }] }))),
  'Enter a potential for every grain.');
assert.equal(failure(() => run(withInput({ grains: [{ weight: '10', unit: 'lb', potential: '0' }] }))),
  'Enter each potential from 1 to 50 PPG.');
assert.equal(failure(() => run(withInput({ grains: [{ weight: '10', unit: 'lb', potential: '51' }] }))),
  'Enter each potential from 1 to 50 PPG.');
assert.equal(failure(() => run(withInput({ potentialUnit: 'extract', grains: [{ weight: '10', unit: 'lb', potential: '10' }] }))),
  'Enter each extract from 20 to 100 percent.');
assert.equal(failure(() => run(withInput({ grains: [{ weight: '0', unit: 'lb', potential: '37' }] }))),
  'Enter each grain weight from 0.001 to 500 kg.');
assert.equal(failure(() => run(withInput({ grains: [{ weight: '10', unit: 'oz', potential: '37' }] }))),
  'Choose pounds or kilograms for each grain.');

// ---- Catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'the catalog record exists');
assert.equal(record.name, 'Grain Bill Gravity Calculator');
assert.equal(record.category, 'Food');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
for (const tag of ['food', 'brewing', 'beer', 'grain-bill', 'original-gravity', 'brewhouse-efficiency',
  'mash-efficiency', 'gravity-points', 'estimation-calculation']) {
  assert.ok(record.tags.includes(tag), 'tag ' + tag);
}
assert.ok(record.aliases.length >= 8, 'aliases cover the search spellings');
assert.ok(record.aliases.includes(record.name), 'the page title is an alias');
assert.ok(record.method.length > 900, 'method records the model, the ranges and the limits');
assert.equal(record.sources.length, 2, 'both brewing references are cited');
assert.match(record.sources[0].url, /^https:\/\/howtobrew\.com\/section-3\/chapter-18\/$/, 'How to Brew source');
assert.match(record.sources[1].url, /^https:\/\/byo\.com\/articles\/hot-side-math/, 'Brew Your Own source');
assert.ok(record.testCases.length >= 30, 'catalog cases');

assert.equal(catalog.tools.length, 2845, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2584, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Food').length, 70, 'Food count');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');

for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const others = [tool.slug, tool.name, ...(tool.aliases || [])].map((value) => value.toLowerCase());
  for (const value of [record.slug, record.name, ...record.aliases]) {
    assert.ok(!others.includes(value.toLowerCase()), '"' + value + '" collides with ' + tool.slug);
  }
}

// ---- Every published catalog case replays through the shipped core.
const kinds = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of record.testCases) {
  kinds[testCase.kind] = (kinds[testCase.kind] || 0) + 1;
  const expected = testCase.expected;
  if (testCase.kind === 'validation') {
    assert.equal(failure(() => run(testCase.input)), expected.error, testCase.name);
    continue;
  }
  const result = run(testCase.input);
  close(result.og, expected.og, testCase.name + ': original gravity');
  close(result.points, expected.points, testCase.name + ': gravity points');
  close(result.potentialPoints, expected.potentialPoints, testCase.name + ': potential points');
  close(result.collectedPoints, expected.collectedPoints, testCase.name + ': collected points');
  close(result.efficiency, expected.efficiency, testCase.name + ': efficiency');
  close(result.totalKg, expected.totalKg, testCase.name + ': total kilograms');
  close(result.totalLb, expected.totalLb, testCase.name + ': total pounds');
  close(result.volumeGal, expected.volumeGal, testCase.name + ': volume');
  for (let index = 0; index < result.grains.length; index++) {
    const grain = expected['grain' + (index + 1)];
    close(result.grains[index].ppg, grain.ppg, testCase.name + ': grain ' + (index + 1) + ' PPG');
    close(result.grains[index].potentialPoints, grain.points, testCase.name + ': grain ' + (index + 1) + ' points');
    close(result.grains[index].sharePct, grain.sharePct, testCase.name + ': grain ' + (index + 1) + ' share');
  }
}
assert.deepEqual(kinds, { golden: 8, boundary: 10, validation: 19 }, 'case mix');

// ---- Page contract.
assert.match(html, /<title>Grain Bill Gravity Calculator &mdash; Virtual Tools<\/title>/);
assert.match(html, /<h1>Grain Bill Gravity Calculator<\/h1>/);
assert.match(html, /<form id="grain-form" novalidate>/);
assert.match(html, /<input id="volume" type="text" inputmode="decimal"/);
assert.match(html, /<select id="volume-unit" aria-label="Batch volume unit">/);
assert.match(html, /<select id="mode">/);
assert.match(html, /<input id="efficiency" type="text" inputmode="decimal"/);
assert.match(html, /<input id="measured-og" type="text" inputmode="decimal"/);
assert.match(html, /<select id="potential-unit">/);
assert.match(html, /<div class="grain-list" id="grain-list">/);
assert.equal((html.match(/class="grain-row"/g) || []).length, 2, 'two starting grain rows');
assert.match(html, /aria-label="Grain 1 weight"/);
assert.match(html, /aria-label="Grain 1 potential in points per pound per gallon"/);
assert.match(html, /<button type="button" id="add-grain">Add grain<\/button>/);
assert.match(html, /<button type="submit">Calculate gravity<\/button>/);
assert.match(html, /<button type="button" class="secondary" id="reset">Reset<\/button>/);
assert.match(html, /<div class="out" id="out" aria-live="polite" aria-atomic="true">/);
assert.match(html, /<dl class="facts" id="facts">/);
assert.match(html, /<ul class="contrib" id="contrib">/);
assert.match(html, /<div class="warnings" id="warnings" hidden>/);
assert.match(html, /role="alert" aria-live="polite"/);
assert.ok(!/https?:\/\//.test(html), 'the page loads nothing from another origin and links nowhere');
assert.ok(!/\son[a-z]+=/.test(html), 'no inline event handler attributes');
assert.ok(html.includes('46.21'), 'the note names the sucrose constant');
assert.ok(html.includes('points-per-pound-per-gallon'), 'the note names the model');

console.log(`grain-bill-gravity-calculator: ${record.testCases.length} catalog cases and the page contract pass`);
