/* Can size converter: the per-can volumes, the round-up rule, the leftover,
   validation messages, the catalog record and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'can-size-converter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* can-core:start */';
const endMarker = '/* can-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = CanCore;', sandbox);
const C = sandbox.module.exports;

const failure = (fn) => {
  try { fn(); } catch (error) { return error.message; }
  return null;
};
const close = (got, expected, label) =>
  assert.ok(Math.abs(got - expected) <= 1e-6, label + ': got ' + got + ', expected ' + expected);
const run = (input) => C.plan(input);
const base = Object.assign({}, C.DEFAULTS);
const withInput = (patch) => Object.assign({}, base, patch);

// ---- Constants and the published per-can volumes.
assert.equal(C.ML_PER_CUP, 236.5882365, 'millilitres per cup');
assert.equal(C.LIMITS.count.join(','), '0.1,99', 'count limits');
assert.equal(C.SIZES.length, 11, 'eleven can sizes');
const cups = Object.fromEntries(C.SIZES.map((size) => [size.id, size.cups]));
assert.deepEqual(JSON.parse(JSON.stringify(cups)), {
  no10: 13, no5: 7, no3cyl: 5.75, no2half: 3.5, no2cyl: 3, no2: 2.5,
  no303: 2, no300: 1.75, no2vac: 1.5, no1: 1.25, no8oz: 1,
}, 'the average volumes per can');
const ids = C.SIZES.map((size) => size.id);
assert.equal(new Set(ids).size, ids.length, 'each can size appears once');
for (const size of C.SIZES) {
  assert.ok(size.name.length > 0 && size.note.length > 0, size.id + ' has a name and a note');
  assert.ok(size.cups > 0 && size.cups <= 13, size.id + ' has a plausible volume');
}

// ---- The defaults are legal and are the page's own starting state.
const defaults = run(null);
assert.equal(defaults.recipeSize.id, 'no10');
assert.equal(defaults.pantrySize.id, 'no300');
assert.equal(defaults.count, 1);
close(defaults.neededCups, 13, 'default recipe volume');
close(defaults.exactCans, 13 / 1.75, 'default exact cans');
assert.equal(defaults.cans, 8, 'a No. 10 needs eight No. 300 cans');
close(defaults.spareCups, 1, 'default leftover');
assert.equal(defaults.warnings.length, 2, 'the No. 10 range and the spare cup are both called out');
assert.match(defaults.warnings[0], /No\. 10 cans hold 12 to 13/, 'the range is named');
assert.match(defaults.warnings[1], /left over/, 'the spare cup is named');
assert.match(defaults.warnings[1], /1 cup is left over/, 'the leftover is singular');
assert.equal(C.cupsText(1), '1 cup', 'one cup stays singular');
assert.equal(C.cupsText(1.25), '1.25 cups', 'a fraction takes the plural');
assert.equal(C.cupsText(2.5), '2.5 cups', 'two and a half cups');

// ---- The model: volume, exact cans, round up, supplied volume, leftover.
const sample = run(withInput({ recipeSize: 'no5', recipeCount: '2', pantrySize: 'no2half' }));
close(sample.neededCups, 14, 'two No. 5 cans are 14 cups');
close(sample.exactCans, 4, 'exactly four No. 2 half cans');
assert.equal(sample.cans, 4);
close(sample.suppliedCups, 14, 'supplied volume');
close(sample.spareCups, 0, 'no leftover');
close(sample.neededMl, 14 * 236.5882365, 'millilitres');
close(sample.spareMl, 0, 'leftover millilitres');

// ---- Rounding up is the smallest whole number of cans that covers the need.
for (const recipe of C.SIZES) {
  for (const pantry of C.SIZES) {
    for (const count of [0.1, 1, 1.5, 2, 3.7, 12]) {
      const result = run({ recipeSize: recipe.id, recipeCount: String(count), pantrySize: pantry.id });
      assert.ok(result.cans >= 1, 'at least one can');
      assert.ok(result.suppliedCups + 1e-9 >= result.neededCups, 'the cans cover the recipe');
      if (result.cans > 1) {
        assert.ok((result.cans - 1) * pantry.cups < result.neededCups - 1e-9,
          'one can fewer would fall short for ' + recipe.id + ' -> ' + pantry.id + ' x' + count);
      }
      close(result.spareCups, result.suppliedCups - result.neededCups, 'leftover is the difference');
      close(result.suppliedCups, result.cans * pantry.cups, 'leftover is counted from whole cans');
    }
  }
}

// ---- A decimal comma is read as a decimal point and text is trimmed.
close(run(withInput({ recipeCount: '1,5', pantrySize: 'no8oz' })).count, 1.5, 'decimal comma');
close(run(withInput({ recipeCount: '  2  ', pantrySize: 'no8oz' })).count, 2, 'surrounding spaces');
assert.equal(run(withInput({ recipeCount: '99' })).count, 99, 'the largest accepted count');

// ---- Warnings: the No. 10 range, a big leftover, and an exact landing.
const exact = run(withInput({ recipeSize: 'no2', recipeCount: '1', pantrySize: 'no1' }));
assert.equal(exact.spareCups, 0, 'an exact swap has no leftover');
assert.ok(exact.warnings.some((text) => /exactly on 2 cans/.test(text)), 'an exact swap is called out');
const bigLeftover = run(withInput({ recipeSize: 'no2cyl', recipeCount: '1', pantrySize: 'no5' }));
assert.ok(bigLeftover.warnings.some((text) => /left over/.test(text)), 'a spare can is called out');
const tight = run(withInput({ recipeSize: 'no300', recipeCount: '1', pantrySize: 'no300' }));
assert.ok(!tight.warnings.some((text) => /No\. 10/.test(text)), 'no No. 10 warning without a No. 10');

// ---- Validation messages.
assert.equal(failure(() => run(withInput({ recipeCount: '' }))), 'Enter how many cans the recipe calls for.');
assert.equal(failure(() => run(withInput({ recipeCount: 'abc' }))), 'Cans must be a number.');
assert.equal(failure(() => run(withInput({ recipeCount: '0' }))), 'Enter from 0.1 to 99 cans.');
assert.equal(failure(() => run(withInput({ recipeCount: '0.05' }))), 'Enter from 0.1 to 99 cans.');
assert.equal(failure(() => run(withInput({ recipeCount: '100' }))), 'Enter from 0.1 to 99 cans.');
assert.equal(failure(() => run(withInput({ recipeCount: '-1' }))), 'Cans must be a number.');
assert.equal(failure(() => run(withInput({ recipeSize: 'bogus' }))), 'Choose the recipe can size from the list.');
assert.equal(failure(() => run(withInput({ pantrySize: '' }))), 'Choose the pantry can size from the list.');
assert.equal(failure(() => C.findSize('nope')), null, 'an unknown size is not silently mapped');

// ---- Catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'the catalog record exists');
assert.equal(record.name, 'Can Size Converter');
assert.equal(record.category, 'Food');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
for (const tag of ['food', 'can', 'canned', 'conversion', 'cooking', 'substitution', 'measurement', 'pantry', 'food-storage']) {
  assert.ok(record.tags.includes(tag), 'tag ' + tag);
}
assert.ok(record.aliases.length >= 8, 'aliases cover the search spellings');
assert.ok(record.aliases.includes(record.name), 'the page title is an alias');
assert.ok(record.method.length > 700, 'method records the volumes, the rule and the limits');
assert.ok(record.sources.length >= 2, 'both reference sources are cited');
assert.match(record.sources[0].url, /^https:\/\/foodbuyingguide\.fns\.usda\.gov\//, 'USDA source URL');
assert.ok(record.sources[0].title.includes('Table 2'), 'the USDA table is named');
assert.match(record.sources[1].url, /^https:\/\/food\.unl\.edu\//, 'Nebraska source URL');
assert.ok(record.testCases.length >= 12, 'catalog cases');

assert.equal(catalog.tools.length, 2796, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2535, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Food').length, 69, 'Food count');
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
  close(result.neededCups, expected.neededCups, testCase.name + ': recipe volume');
  close(result.exactCans, expected.exactCans, testCase.name + ': exact cans');
  assert.equal(result.cans, expected.cans, testCase.name + ': cans');
  close(result.suppliedCups, expected.suppliedCups, testCase.name + ': supplied volume');
  close(result.spareCups, expected.spareCups, testCase.name + ': leftover');
}
assert.deepEqual(kinds, { golden: 6, boundary: 5, validation: 4 }, 'case mix');

// ---- Page contract.
assert.match(html, /<title>Can Size Converter &mdash; Virtual Tools<\/title>/);
assert.match(html, /<h1>Can Size Converter<\/h1>/);
assert.match(html, /<select id="recipe-size">/);
assert.match(html, /<input id="recipe-count" type="text" inputmode="decimal" autocomplete="off" value="1">/);
assert.match(html, /<select id="pantry-size">/);
assert.match(html, /<button type="submit">Convert can size<\/button>/);
assert.match(html, /<button type="button" class="secondary" id="reset">Reset<\/button>/);
assert.match(html, /<div class="out" id="out" aria-live="polite" aria-atomic="true">/);
assert.match(html, /<dl class="facts" id="facts">/);
assert.match(html, /<div class="warnings" id="warnings" hidden>/);
assert.match(html, /<tbody id="ref-rows">/);
assert.match(html, /role="alert" aria-live="polite"/);
assert.ok(!/https?:\/\//.test(html), 'the page loads nothing from another origin and links nowhere');
assert.ok(!/\son[a-z]+=/.test(html), 'no inline event handler attributes');
assert.ok(html.includes('Table 2 of the USDA Food Buying Guide'), 'the note names the source');

console.log(`can-size-converter: ${record.testCases.length} catalog cases and the page contract pass`);
