/* Regression checks for the soil shrinkage limit core, page contract and catalog cases. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'frontend/tools/soil-shrinkage-limit-calculator/index.html'), 'utf8');
const start = html.indexOf('/* soil-shrinkage-core:start */');
const end = html.indexOf('/* soil-shrinkage-core:end */');
assert.ok(start > -1 && end > start, 'soil shrinkage core markers missing');
const core = html.slice(start, end + '/* soil-shrinkage-core:end */'.length);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = SoilShrinkageCore;', sandbox);
const C = sandbox.module.exports;

// The core stays free of DOM access so it can be replayed head-less.
assert.doesNotMatch(core, /document\.|window\.|localStorage/, 'the core must not touch the DOM');
assert.equal(C.WATER_DENSITY, 1);

const run = (input) => C.build(input);
const rejected = (input, pattern) => assert.throws(() => run(input), pattern);

// The page sample: 68.4 g wet, 51.2 g dry, 32 cm3 wet, 27.6 cm3 dry.
const sample = run({});
assert.equal(sample.wetMass, 68.4);
assert.equal(sample.dryMass, 51.2);
assert.equal(sample.waterContent, 33.59);
assert.equal(sample.waterLost, 8.59);
assert.equal(sample.shrinkLimit, 25);
assert.equal(sample.ratio, 1.855);
assert.equal(sample.volumetric, 15.94);
assert.equal(sample.linear, 4.81);
assert.equal(sample.waterAtLimit, 12.8);

// Hand-checked pairs: a 22 cm3 pat dries by 8 cm3 and loses 20 g of water, so
// its limit is w_i - 16; the high-shrinkage clay drops 36 points to 44.
assert.equal(run({ wet: '60', dry: '50', vwet: '40', vdry: '30' }).shrinkLimit, 0);
assert.equal(run({ wet: '90', dry: '50', vwet: '40', vdry: '22' }).shrinkLimit, 44);
assert.equal(run({ wet: '120', dry: '115', vwet: '62', vdry: '59.5' }).shrinkLimit, 2.17);
assert.equal(run({ wet: '120', dry: '115', vwet: '62', vdry: '59.5' }).ratio, 1.933);

// Decimal commas are accepted in every reading.
const comma = run({ wet: '68,4', dry: '51,2', vwet: '32,0', vdry: '27,6' });
assert.equal(comma.shrinkLimit, 25);
assert.equal(comma.ratio, 1.855);

// The derived factors agree with their independent definitions.
const identities = [
  { wet: '71.8', dry: '54.6', vwet: '33.5', vdry: '28.9' },
  { wet: '82.5', dry: '46', vwet: '38', vdry: '25' },
  { wet: '12.8', dry: '9.6', vwet: '6.2', vdry: '5.3' }
];
for (const input of identities) {
  const r = run(input);
  assert.ok(Math.abs(r.volumetric - r.ratio * (r.waterContent - r.shrinkLimit)) < 0.06, 'VS = R (w - SL)');
  assert.ok(Math.abs(r.waterAtLimit - r.dryMass * r.shrinkLimit / 100) < 0.02, 'water at the limit');
  assert.ok(Math.abs(Math.pow(1 - r.linear / 100, 3) - r.dryVolume / r.wetVolume) < 0.002, 'linear shrinkage cube');
  assert.ok(r.shrinkLimit <= r.waterContent, 'the limit cannot exceed the initial water content');
}

// Boundaries: the smallest and largest accepted readings, a dry volume just
// below the wet, and limits that sit exactly at and just above zero.
assert.equal(run({ wet: '0.2', dry: '0.1', vwet: '0.02', vdry: '0.01' }).shrinkLimit, 90);
assert.equal(run({ wet: '5000', dry: '3000', vwet: '2000', vdry: '1500' }).shrinkLimit, 50);
assert.equal(run({ wet: '70', dry: '52', vwet: '30', vdry: '29.99' }).volumetric, 0.03);
assert.equal(run({ wet: '80', dry: '40', vwet: '50', vdry: '10' }).shrinkLimit, 0);
assert.equal(run({ wet: '51.21', dry: '51.2', vwet: '27.61', vdry: '27.6' }).shrinkLimit, 0);
const justAbove = run({ wet: '60', dry: '50', vwet: '39.75', vdry: '30' });
assert.equal(justAbove.shrinkLimit, 0.5);
assert.equal(justAbove.volumetric, 32.5);

// A larger dry volume at the same masses leaves more water at the limit.
assert.ok(run({ wet: '60', dry: '50', vwet: '40', vdry: '31' }).shrinkLimit >
  run({ wet: '60', dry: '50', vwet: '40', vdry: '30' }).shrinkLimit);

// Refusals carry the messages the page shows.
rejected({ wet: '' }, /^Error: Wet pat mass is required\.$/);
rejected({ wet: 'abc' }, /^Error: Wet pat mass must be a number between 0\.1 and 5000 g\.$/);
rejected({ wet: '0.05' }, /^Error: Wet pat mass must be between 0\.1 and 5000 g\.$/);
rejected({ wet: '5001' }, /^Error: Wet pat mass must be between 0\.1 and 5000 g\.$/);
rejected({ dry: '' }, /^Error: Oven-dry pat mass is required\.$/);
rejected({ wet: '50', dry: '50' }, /^Error: Oven-dry pat mass must be less than the wet pat mass\.$/);
rejected({ wet: '50', dry: '52' }, /^Error: Oven-dry pat mass must be less than the wet pat mass\.$/);
rejected({ vwet: '' }, /^Error: Wet pat volume is required\.$/);
rejected({ vwet: 'abc' }, /^Error: Wet pat volume must be a number between 0\.01 and 5000 cm³\.$/);
rejected({ vwet: '0' }, /^Error: Wet pat volume must be between 0\.01 and 5000 cm³\.$/);
rejected({ wet: '60', dry: '50', vwet: '40', vdry: '40' }, /^Error: Dry pat volume must be less than the wet pat volume\.$/);
rejected({ wet: '60', dry: '50', vwet: '40', vdry: '25' }, /^Error: The volume change is larger than the water lost, so these readings cannot come from one saturated pat\.$/);
rejected({ wet: '1e1' }, /^Error: Wet pat mass must be a number between 0\.1 and 5000 g\.$/);
rejected({ wet: -1 }, /^Error: Wet pat mass must be between 0\.1 and 5000 g\.$/);

// Independent model: build a saturated two-phase pat from dry mass, specific
// gravity and dry void ratio, then check the limit is e/Gs and R is Gs/(1+e).
let seed = 20261130;
const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
let compared = 0;
for (let i = 0; i < 300; i += 1) {
  const dryMass = 10 + rand() * 190;
  const gs = 2.5 + rand() * 0.3;
  const e = 0.3 + rand() * 0.9;
  const vs = dryMass / gs;
  const dryVolume = vs * (1 + e);
  const extra = 0.02 + rand() * 0.28;
  const initialWater = e / gs + extra;
  const wetMass = dryMass * (1 + initialWater);
  const wetVolume = vs + initialWater * dryMass;
  const result = C.build({
    wet: String(wetMass), dry: String(dryMass), vwet: String(wetVolume), vdry: String(dryVolume)
  });
  const limit = 100 * e / gs;
  const ratio = gs / (1 + e);
  const volumetric = 100 * (initialWater - e / gs) * gs / (1 + e);
  assert.ok(Math.abs(result.shrinkLimit - limit) < 0.006, `limit at ${dryMass}/${gs}/${e}: ${result.shrinkLimit} vs ${limit}`);
  assert.ok(Math.abs(result.volumetric - volumetric) < 0.006, `volumetric at ${dryMass}/${gs}/${e}`);
  assert.ok(Math.abs(result.ratio - ratio) < 0.0006, `ratio at ${dryMass}/${gs}/${e}`);
  assert.ok(result.shrinkLimit < result.waterContent, 'the limit stays below the initial water content');
  compared += 1;
}
assert.equal(compared, 300);

// Page contract: shared shell, labelled controls, live region, no inline
// handlers, no off-site requests and no duplicate ids.
assert.match(html, /<html lang="en">/);
assert.match(html, /name="viewport"/);
assert.match(html, /href="\/assets\/style\.css"/);
assert.match(html, /src="\/assets\/app\.js"/);
assert.match(html, /<div id="site-header"><\/div>/);
assert.match(html, /<main>/);
assert.match(html, /<h1>Soil Shrinkage Limit Calculator<\/h1>/);
assert.match(html, /aria-live="polite"/);
assert.match(html, /class="note" id="note"/);
assert.match(html, /@media \(max-width: 640px\)/);
assert.doesNotMatch(html, /\son[a-z]+\s*=/i);
assert.doesNotMatch(html, /https?:\/\//);
assert.doesNotMatch(html, /\beval\(|new Function\(/);
for (const id of ['in-wet', 'in-dry', 'in-vwet', 'in-vdry']) {
  assert.match(html, new RegExp(`<label for="${id}">`), `${id} label`);
  assert.match(html, new RegExp(`id="${id}"`), `${id} control`);
}
const ids = Array.from(html.matchAll(/\sid="([^"]+)"/g), (match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'duplicate ids in the page');

// Catalog record, totals and every stored case.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.length, 2896, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, 2635, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs, 'every listed tool record has a page');
const record = catalog.tools.find((tool) => tool.slug === 'soil-shrinkage-limit-calculator');
assert.ok(record, 'catalog record');
assert.equal(record.name, 'Soil Shrinkage Limit Calculator');
assert.equal(record.category, 'Civil & Geotechnical Engineering');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.equal(record.legacyCategory, null);
assert.ok(record.tags.includes('civil-&-geotechnical-engineering'));
assert.ok(record.tags.includes('estimation-calculation'));
assert.ok(record.tags.includes('shrinkage-limit'));
assert.ok(record.method.length > 800);
assert.ok(record.guidance.length < 500);
assert.equal(record.testCases.length, 31);
assert.equal(record.sources.length, 2);
for (const source of record.sources) {
  assert.ok(source.title.length > 30, 'source titles name the document and the part used');
  assert.match(source.url, /^https:\/\//);
}
assert.equal(catalog.tools.filter((tool) => tool.category === 'Civil & Geotechnical Engineering').length, 72, 'Civil count');
assert.ok(fs.existsSync(path.join(root, 'frontend/tools', record.slug, 'index.html')));
assert.ok(fs.existsSync(path.join(root, 'frontend/assets/tool-meta', record.slug + '.json')));

// No other record claims this slug, name or alias.
const names = new Map();
for (const tool of catalog.tools) {
  if (tool.slug === record.slug) continue;
  for (const value of [tool.slug, tool.name, ...(tool.aliases || [])]) {
    names.set(String(value).toLowerCase(), tool.slug);
  }
}
for (const value of [record.slug, record.name, ...record.aliases]) {
  assert.equal(names.get(String(value).toLowerCase()), undefined, `duplicate name or alias: ${value}`);
}
// The tags stay specific enough not to shadow an existing record.
const tagOwners = new Map();
for (const tool of catalog.tools) {
  if (tool.slug === record.slug) continue;
  for (const tag of tool.tags || []) tagOwners.set(tag, (tagOwners.get(tag) || []).concat(tool.slug));
}
for (const tag of ['atterberg-limits', 'shrinkage-limit', 'shrinkage-ratio', 'volumetric-shrinkage', 'linear-shrinkage', 'geotechnical-lab']) {
  assert.equal(tagOwners.get(tag), undefined, `tag already claimed: ${tag}`);
}

const kindCounts = record.testCases.reduce((acc, testCase) => {
  acc[testCase.kind] = (acc[testCase.kind] || 0) + 1;
  return acc;
}, {});
assert.ok(kindCounts.golden >= 10, 'golden cases');
assert.ok(kindCounts.boundary >= 5, 'boundary cases');
assert.ok(kindCounts.validation >= 10, 'validation cases');

const fields = ['wetMass', 'dryMass', 'wetVolume', 'dryVolume', 'waterContent', 'waterLost',
  'shrinkLimit', 'ratio', 'volumetric', 'linear', 'waterAtLimit'];
for (const testCase of record.testCases) {
  if (testCase.expectedError) {
    assert.throws(() => run(testCase.input), (error) => {
      assert.equal(error.message, testCase.expectedError, testCase.name);
      return true;
    });
    continue;
  }
  const result = run(testCase.input);
  for (const field of fields) {
    assert.equal(result[field], testCase.expected[field], `${testCase.name}: ${field}`);
  }
}

console.log('soil shrinkage limit checks passed');
