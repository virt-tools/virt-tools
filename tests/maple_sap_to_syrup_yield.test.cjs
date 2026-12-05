/* Regression checks for the Maple Sap to Syrup Yield tool: the catalog cases,
   sugar and density conservation, linearity and unit equivalence, agreement
   with the Rule of 86, the page contract and catalog integrity. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'maple-sap-to-syrup-yield';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* msy-core:start */';
const endMarker = '/* msy-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = MapleYieldCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Maple Sap to Syrup Yield');
assert.equal(record.category, 'Food');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.tags.includes('maple') && record.tags.includes('sap'), 'tags name the domain');
assert.ok(record.aliases.length >= 8, 'aliases cover the search spellings');
assert.ok(record.method.length > 1200, 'method records the arithmetic');
assert.ok(typeof record.guidance === 'string' && record.guidance.length > 60, 'guidance states the limits');
assert.equal(record.sources.length, 3, 'three sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 80, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url.includes('1013jonesruleof86.pdf')),
  'the UVM Rule of 86 bulletin is cited');
assert.ok(record.sources.some((source) => source.url.startsWith('https://ncat.org/')),
  'the 66 percent / 11 lb per gallon source is cited');

assert.equal(catalog.tools.length, 2750, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2489, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Food').length, 67, 'Food count');

// The slug, name and aliases must not be shared with another record.
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const others = [tool.slug, tool.name, ...(tool.aliases || []), ...(tool.tags || [])].map((value) => value.toLowerCase());
  for (const value of [record.name, ...record.aliases]) {
    assert.ok(!others.includes(value.toLowerCase()), `"${value}" collides with ${tool.slug}`);
  }
}

const failure = (input) => {
  try {
    C.calculate(input);
  } catch (error) {
    return error.message;
  }
  return null;
};

const kinds = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of record.testCases) {
  kinds[testCase.kind] = (kinds[testCase.kind] || 0) + 1;
  if (testCase.kind === 'validation') {
    const message = failure(testCase.input);
    assert.ok(message, `${testCase.name}: expected a refusal`);
    assert.ok(message.includes(testCase.expectedError),
      `${testCase.name}: "${message}" does not mention "${testCase.expectedError}"`);
    continue;
  }
  const result = C.calculate(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    assert.equal(result[key], expected, `${testCase.name}: ${key}`);
  }
  assert.equal(result.rows.length, 8, `${testCase.name}: eight result rows`);
}
assert.equal(kinds.golden, 7, 'seven golden cases');
assert.equal(kinds.boundary, 4, 'four boundary cases');
assert.equal(kinds.validation, 10, 'ten validation cases');
assert.equal(record.testCases.length, 21, 'twenty-one catalog cases');

// ---- Independent checks: sugar and the statutory syrup density ----
for (const caseInput of [{ volume: '100', brix: '2' }, { volume: '37.5', brix: '4.6' }, { volume: '800', unit: 'gal', brix: '1.1' }]) {
  const r = C.calculate(caseInput);
  assert.ok(Math.abs(r.sugarKg / r.syrupKg - 0.66) < 0.001,
    'the syrup mass is the sugar divided by the 66 Brix share');
  assert.ok(Math.abs(r.sugarKg / (r.litres * r.sapDensity) * 100 - r.brix) < 0.01,
    'the sap sugar is the Brix share of the sap mass');
  assert.ok(Math.abs(r.syrupKg / r.syrupGallons - 4.98951607) < 0.01,
    'a US gallon of syrup weighs 11 lb');
}

// Yield scales with the volume and the sap-per-syrup ratio does not.
const base = C.calculate({ volume: '250', brix: '2.8' });
for (const multiplier of [0.37, 2, 9, 40]) {
  const scaled = C.calculate({ volume: String(250 * multiplier), brix: '2.8' });
  assert.ok(Math.abs(scaled.syrupLitres - base.syrupLitres * multiplier) < Math.max(0.02, base.syrupLitres * multiplier * 0.001),
    `yield scales with volume (${multiplier}x)`);
  assert.equal(scaled.ratio, base.ratio, `the sap-per-syrup ratio is volume-independent (${multiplier}x)`);
}

// The same batch entered in litres and in US gallons gives the same syrup.
const litres = C.calculate({ volume: '757.0823568', unit: 'l', brix: '3.2' });
const gallons = C.calculate({ volume: '200', unit: 'gal', brix: '3.2' });
assert.ok(Math.abs(litres.syrupLitres - gallons.syrupLitres) <= 0.001, 'litres and US gallons agree');
assert.ok(Math.abs(litres.waterKg - gallons.waterKg) <= 0.1, 'the water boiled off agrees across units');

// The exact balance tracks the Rule of 86 for ordinary 1 to 5 Brix sap.
for (const brix of [1, 2, 3, 4, 5]) {
  const r = C.calculate({ volume: '100', brix: String(brix) });
  const rule = 100 * brix / 86;
  assert.ok(Math.abs(r.syrupLitres - rule) / rule < 0.02,
    `the balance is within two per cent of the Rule of 86 at ${brix} Brix`);
  assert.ok(Math.abs(r.rule86Gap) < 2, 'the reported gap matches the rule');
}

// Sugar readings raise the syrup fraction monotonically, and the density grows with Brix.
let previousShare = 0;
for (const brix of [0.5, 1, 2, 3, 5, 8, 12, 20, 25]) {
  const r = C.calculate({ volume: '100', brix: String(brix) });
  const share = r.syrupLitres / r.litres;
  assert.ok(share > previousShare, `the syrup fraction rises at ${brix} Brix`);
  previousShare = share;
}
assert.equal(C.sgFromBrix(0), 1);
assert.ok(Math.abs(C.sgFromBrix(2) - 1.007787) < 1e-6, 'two Brix sap is 1.007787 SG');
assert.ok(C.sgFromBrix(20) < C.sgFromBrix(25), 'the density rises with Brix');
assert.ok(Math.abs(C.SYRUP_DENSITY - 1.3180907) < 1e-6, 'the statutory syrup density is 1.3181 kg/L');

// ---- Page contract ----
assert.match(html, /<label for="sapvolume"/);
assert.match(html, /<label for="sapbrix"/);
assert.match(html, /<select class="num" id="sapunit" aria-label=/);
assert.match(html, /aria-live="polite"/);
assert.match(html, /min-height:46px/);
assert.match(html, /@media \(max-width:520px\)/);
assert.ok(!/on(?:click|input|change|submit)\s*=/.test(html), 'no inline event handlers');
assert.ok(!/<script[^>]+src=["'][^"']*(?:cdn|googleapis|unpkg)/i.test(html), 'no CDN script');

console.log('maple sap to syrup yield: 21 catalog cases, 7 golden, 4 boundary, 10 refusals, invariants and page contract pass');
