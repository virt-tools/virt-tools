/* Regression checks for the Vermicompost Bin & Feeding Calculator: the catalog
   cases, the two-ceiling model, the scraps comparison, refusals and the page
   contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'vermicompost-bin-feeding-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* vermicompost-bin-core:start */';
const endMarker = '/* vermicompost-bin-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = VermicompostBinCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Vermicompost Bin & Feeding Calculator');
assert.equal(record.category, 'Home & Garden');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
for (const tag of ['home-&-garden', 'vermicompost', 'worm-bin', 'red-wigglers', 'feeding-rate']) {
  assert.ok(record.tags.includes(tag), `tag ${tag}`);
}
assert.ok(record.aliases.length >= 8, 'aliases cover the search spellings');
assert.ok(record.method.length > 900, 'method records the arithmetic');
assert.equal(record.sources.length, 3, 'three sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'every source has an https URL');
  assert.ok(source.title.length > 40, 'the source titles describe what they support');
}
assert.match(record.sources[0].url, /worms\.as\.ucsb\.edu\/vermicomposting-feeding-maintenance\/$/);
assert.match(record.sources[1].url, /calumetcounty\.org\/634\/Vermicomposting$/);
assert.match(record.sources[2].url, /uaf\.edu\/ces\/publications\/database\/gardening\/composting-with-worms\.php$/);

assert.equal(catalog.tools.length, 2890, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2629, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Home & Garden').length, 72, 'Home & Garden count');

// The slug, name and aliases must not be shared with another record.
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const others = [tool.slug, tool.name, ...(tool.aliases || [])].map((value) => value.toLowerCase());
  for (const value of [record.slug, record.name, ...record.aliases]) {
    assert.ok(!others.includes(value.toLowerCase()), `"${value}" collides with ${tool.slug}`);
  }
}

const plan = (overrides = {}) => C.calculate({ length: '24', width: '18', worms: '1', scraps: '', ...overrides });
const failure = (overrides) => {
  try {
    plan(overrides);
  } catch (error) {
    return error.message;
  }
  return null;
};
const close = (actual, expected, label) => {
  assert.ok(Math.abs(actual - expected) <= 1e-9 * Math.max(1, Math.abs(expected)),
    `${label}: expected ${expected}, got ${actual}`);
};

// The default bin: 3 sq ft of surface, 1 lb of worms, 3 lb of scraps.
const standard = plan({ scraps: '3' });
close(standard.areaSqFt, 3, 'default area');
assert.equal(standard.areaCapacity, 3);
assert.equal(standard.wormCapacity, 3.5);
assert.equal(standard.weeklyCapacity, 3);
assert.equal(standard.binding, 'area');
assert.equal(standard.wormCount, 1000);
assert.equal(standard.fits, true);
assert.equal(standard.areaShort, 0);
assert.equal(standard.wormsNeeded, 3 / 3.5);
assert.equal(standard.wormsShort, 0);

const cases = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of record.testCases) {
  cases[testCase.kind] += 1;
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, `${testCase.name}: refusal text`);
    continue;
  }
  const result = C.calculate(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    const actual = result[key];
    if (typeof expected === 'number') {
      close(actual, expected, `${testCase.name}: ${key}`);
    } else {
      assert.equal(actual, expected, `${testCase.name}: ${key}`);
    }
  }
}
assert.equal(cases.golden, 8, 'eight golden cases');
assert.equal(cases.boundary, 6, 'six boundary cases');
assert.equal(cases.validation, 16, 'sixteen validation cases');
assert.equal(record.testCases.length, 30, 'thirty catalog cases');

// ---- Invariant sweep: two ceilings, their minimum, and the scraps comparison.
let seed = 0x5eed2026;
const random = () => {
  seed = (1664525 * seed + 1013904223) >>> 0;
  return seed / 0x100000000;
};
const decimal = (value, places) => value.toFixed(places);
for (let i = 0; i < 500; i += 1) {
  const length = 1 + Math.floor(random() * 11901) / 100;
  const width = 1 + Math.floor(random() * 11901) / 100;
  const worms = 0.01 + Math.floor(random() * 9999) / 100;
  const scraps = random() < 0.6 ? 0.01 + Math.floor(random() * 99999) / 100 : '';
  const input = { length: decimal(length, 2), width: decimal(width, 2), worms: decimal(worms, 2), scraps: scraps === '' ? '' : decimal(scraps, 2) };
  const result = C.calculate(input);
  const area = (Number(input.length) * Number(input.width)) / 144;
  close(result.areaSqFt, area, `area ${i}`);
  close(result.areaCapacity, area, `area ceiling ${i}`);
  close(result.wormCapacity, Number(input.worms) * 3.5, `worm ceiling ${i}`);
  close(result.weeklyCapacity, Math.min(area, Number(input.worms) * 3.5), `practical limit ${i}`);
  close(result.dailyCapacity, result.weeklyCapacity / 7, `daily limit ${i}`);
  close(result.dailyOz, result.dailyCapacity * 16, `daily ounces ${i}`);
  close(result.dailyGrams, result.dailyCapacity * 453.59237, `daily grams ${i}`);
  close(result.areaSqM, result.areaSqFt * 0.09290304, `metric area ${i}`);
  assert.equal(result.wormCount, Math.round(Number(input.worms) * 1000), `worm count ${i}`);
  const difference = result.areaCapacity - result.wormCapacity;
  assert.equal(result.binding,
    Math.abs(difference) < 1e-9 ? 'balanced' : difference < 0 ? 'area' : 'worms', `binding ${i}`);
  if (input.scraps === '') {
    assert.equal(result.scraps, null, `no scraps ${i}`);
    assert.equal(result.fits, null, `no verdict ${i}`);
    assert.equal(result.areaNeeded, null, `no area needed ${i}`);
  } else {
    const scrapLb = Number(input.scraps);
    close(result.areaNeeded, scrapLb, `area needed ${i}`);
    close(result.wormsNeeded, scrapLb / 3.5, `worms needed ${i}`);
    close(result.areaShort, Math.max(0, scrapLb - result.areaCapacity), `area short ${i}`);
    close(result.wormsShort, Math.max(0, result.wormsNeeded - Number(input.worms)), `worms short ${i}`);
    close(result.scrapsShort, Math.max(0, scrapLb - result.weeklyCapacity), `scraps over ${i}`);
    assert.equal(result.fits, scrapLb <= result.weeklyCapacity + 1e-9, `fits ${i}`);
    if (result.fits) {
      assert.equal(result.areaShort, 0, `no area short when it fits ${i}`);
      assert.equal(result.wormsShort, 0, `no worm short when it fits ${i}`);
    }
  }
}

// Exact balance: 21 by 24 inches is 3.5 sq ft, and 1 lb of worms also allows 3.5.
const balanced = plan({ length: '21', width: '24', worms: '1', scraps: '' });
assert.equal(balanced.areaSqFt, 3.5);
assert.equal(balanced.areaCapacity, 3.5);
assert.equal(balanced.wormCapacity, 3.5);
assert.equal(balanced.binding, 'balanced');

// Stocking more worms moves the limit to the area; more area moves it to the worms.
assert.equal(plan({ worms: '2', scraps: '' }).binding, 'area');
assert.equal(plan({ worms: '0.5', scraps: '' }).binding, 'worms');

// Doubling the footprint doubles the area ceiling and leaves the worms alone.
const small = plan({ length: '12', width: '12', worms: '1', scraps: '' });
const doubled = plan({ length: '24', width: '12', worms: '1', scraps: '' });
close(doubled.areaCapacity, small.areaCapacity * 2, 'doubling the footprint');
close(doubled.wormCapacity, small.wormCapacity, 'worm ceiling is unchanged');

// Feeding exactly the practical limit fits; one hundredth over does not.
const atLimit = plan({ scraps: '3' });
assert.equal(atLimit.fits, true);
assert.equal(atLimit.scrapsShort, 0);
const overLimit = plan({ scraps: '3.01' });
assert.equal(overLimit.fits, false);
close(overLimit.scrapsShort, 0.01, 'one hundredth over');
close(overLimit.areaShort, 0.01, 'area short by one hundredth');

// Extra spellings and refusals beyond the catalog cases.
const extra = [
  [{ length: ' 24 ', width: ' 18 ', worms: ' 1 ', scraps: '' }, null],
  [{ length: '024', width: '018', worms: '01', scraps: '' }, null],
  [{ length: '24.0', width: '18.00', worms: '1.00', scraps: '' }, null],
  [{ length: '24.', width: '18', worms: '1', scraps: '' },
    'Bin length must be a number from 1 to 120 inches, with at most two decimal places.'],
  [{ length: '.5', width: '18', worms: '1', scraps: '' },
    'Bin length must be a number from 1 to 120 inches, with at most two decimal places.'],
  [{ length: '-24', width: '18', worms: '1', scraps: '' },
    'Bin length must be a number from 1 to 120 inches, with at most two decimal places.'],
  [{ length: '24', width: '18', worms: '1', scraps: '  ' }, null],
];
for (const [input, message] of extra) {
  assert.equal(failure(input), message, `extra refusal: ${JSON.stringify(input)}`);
}
assert.equal(C.calculate({ length: '024', width: '018', worms: '01', scraps: '' }).length, 24);

// ---- Page contract.
for (const id of ['length', 'width', 'worms', 'scraps', 'worm-form', 'out', 'err', 'reset']) {
  assert.ok(html.includes(`id="${id}"`), `field ${id}`);
}
for (const id of ['length', 'width', 'worms', 'scraps']) {
  assert.ok(html.includes(`<label for="${id}">`), `label for ${id}`);
}
assert.match(html, /aria-live="polite"/, 'the result region announces changes');
assert.match(html, /role="alert"/, 'the error region is announced');
assert.match(html, /<div id="site-header"><\/div>/, 'the shared header mount is present');
assert.ok(!/https?:\/\//.test(html.slice(html.indexOf('<body>'))), 'the page body has no external URLs');
assert.ok(!/\.back\b/.test(html), 'the page adds no back link');
assert.ok(!/src="\/assets\/(?!app|theme-init)/.test(html), 'the page loads only the shared scripts');
assert.ok(!/\son[a-z]+=/.test(html), 'the page uses no inline event handlers');
assert.ok(html.includes('half their weight'), 'the page note states the feeding rule');
assert.ok(html.includes('1,000 worms to the pound'), 'the page note states the worm count');
assert.ok(html.includes('12 to 18 inches'), 'the page note states the shallow-bin guidance');

console.log(`${slug}: ${record.testCases.length} catalog cases, 500 invariant plans, refusals and page contract ok`);
