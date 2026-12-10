/* Potting mix volume: the frustum arithmetic checked against the geometry
   definition, the unit path, the bag rounding, the refusals, the page markup
   and every catalog case. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'potting-mix-volume-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* potting-mix-core:start */';
const endMarker = '/* potting-mix-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { Math, Number, String, Object, JSON, Error, module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = PottingMixCore;', sandbox);
const C = sandbox.module.exports;

const failure = (payload) => {
  try { C.calculate(payload); } catch (error) { return error.message; }
  return null;
};
const near = (a, b, eps) => Math.abs(a - b) <= (eps || 1e-6);
const DEFAULTS = C.DEFAULTS;
assert.equal(DEFAULTS.shape, 'round');
assert.equal(DEFAULTS.unit, 'cm');
assert.equal(DEFAULTS.top, 20);
assert.equal(DEFAULTS.bag, 10);

// ---- The volume is the frustum formula on the filled depth.
const frustum = (h, a, b) => h / 3 * (a + Math.sqrt(a * b) + b);
for (const [top, bottom, height, rim] of [[20, 15, 18, 2], [30, 30, 30, 0], [50, 10, 40, 5], [2, 2, 2, 0], [200, 199.5, 200, 0.5]]) {
  const row = C.calculate({ top, bottom, height, rim });
  const A = Math.PI * Math.pow(top / 2, 2);
  const B = Math.PI * Math.pow(bottom / 2, 2);
  assert.ok(near(row.topArea, A, 1e-6), 'top area for ' + top);
  assert.ok(near(row.bottomArea, B, 1e-6), 'bottom area for ' + bottom);
  assert.ok(near(row.litresPerPot, frustum(height - rim, A, B) / 1000, 1e-6), 'litres for ' + top + '/' + bottom);
  assert.ok(near(row.fillDepth, height - rim, 1e-6), 'fill depth');
}

// ---- A straight pot is the cylinder, and a square pot is the pyramid frustum.
for (const width of [5, 16, 40, 120]) {
  for (const height of [4, 16, 60]) {
    const round = C.calculate({ top: width, bottom: width, height, rim: 0 });
    assert.ok(near(round.litresPerPot, Math.PI * Math.pow(width / 2, 2) * height / 1000, 1e-6), 'cylinder ' + width + 'x' + height);
    const square = C.calculate({ shape: 'square', top: width, bottom: width, height, rim: 0 });
    assert.ok(near(square.litresPerPot, width * width * height / 1000, 1e-6), 'square prism ' + width + 'x' + height);
  }
}

// ---- More height or a wider pot never asks for less mix, and the rim never adds mix.
let previous = 0;
for (const height of [2, 10, 18, 50, 200]) {
  const row = C.calculate({ height, rim: 0 });
  assert.ok(row.litresPerPot >= previous - 1e-9, 'taller never holds less');
  previous = row.litresPerPot;
}
for (const rim of [0, 0.5, 2, 9, 17]) {
  const base = C.calculate({ rim: 0 }).litresPerPot;
  assert.ok(C.calculate({ rim }).litresPerPot <= base + 1e-9, 'the rim shortens the fill');
}

// ---- The same physical pot in either unit holds the same mix.
for (const [topCm, bottomCm, heightCm, rimCm] of [[20, 15, 18, 2], [8, 6, 10, 1], [45, 40, 60, 3]]) {
  const metric = C.calculate({ top: topCm, bottom: bottomCm, height: heightCm, rim: rimCm, count: 3 });
  const imperial = C.calculate({ unit: 'in', top: topCm / 2.54, bottom: bottomCm / 2.54,
    height: heightCm / 2.54, rim: rimCm / 2.54, count: 3 });
  // The inch inputs are rounded to six decimals by the display layer only, so compare within a micro-litre.
  assert.ok(Math.abs(metric.totalLitres - imperial.totalLitres) < 1e-4, 'unit equivalence ' + topCm);
  assert.equal(metric.bags, imperial.bags, 'unit equivalence bags ' + topCm);
}

// ---- Bags round up, an exact multiple leaves nothing, and the leftover is what the shop adds.
for (const [bag, count, perPot] of [[10, 1, 3.874631], [40, 5, 19.764], [10, 2, 10], [1, 3, 3.015929], [200, 1, 166.833333]]) {
  const row = C.calculate({ shape: 'square', top: 20, bottom: 20, height: 25, rim: 0, count, bag });
  const wanted = row.totalLitres / bag;
  assert.equal(row.bags, Math.ceil(wanted - 1e-9), 'bags at ' + bag + ' L');
  assert.ok(near(row.leftover, row.bags * bag - row.totalLitres, 1e-6), 'leftover at ' + bag + ' L');
  assert.ok(row.leftover >= -1e-9 && row.leftover < bag + 1e-9, 'less than one bag over');
}

// ---- The warning flags sit where the copy says they do.
assert.equal(C.calculate({ rim: 0.9 }).thinRim, true);
assert.equal(C.calculate({ rim: 1 }).thinRim, false);
assert.equal(C.calculate({ top: 20, height: 31 }).tallNarrow, true);
assert.equal(C.calculate({ top: 20, height: 30 }).tallNarrow, false);
assert.equal(C.calculate({ shape: 'square', top: 60, bottom: 60, height: 60, rim: 0, count: 1 }).bulkNeeded, true);
assert.equal(C.calculate({ top: 20, height: 18, rim: 2 }).bulkNeeded, false);
assert.equal(C.calculate({}).partialBag, true);
assert.equal(C.calculate({ shape: 'square', top: 20, bottom: 20, height: 25, rim: 0, count: 2, bag: 10 }).partialBag, false);

// ---- Inputs are not mutated.
const frozen = Object.freeze({ top: 22, bottom: 16, height: 20, rim: 2, count: 2, bag: 15 });
const before = JSON.stringify(frozen);
C.calculate(frozen);
assert.equal(JSON.stringify(frozen), before, 'input untouched');

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Potting Mix Volume Calculator');
assert.equal(record.category, 'Home & Garden');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.equal(record.legacyCategory, null);
assert.ok(record.description.length >= 80 && record.description.length <= 400, 'description length ' + record.description.length);
assert.equal(record.testCases.length, 20, 'catalog case count');
assert.equal(record.sources.length, 1, 'one geometry citation');
assert.match(record.sources[0].url, /^https:\/\/en\.wikipedia\.org\/wiki\/Frustum$/);
assert.ok(record.method.length > 400, 'method explains the arithmetic');
assert.ok(record.guidance.length > 40, 'guidance');
assert.ok(record.tags.includes('pots') && record.tags.includes('potting-mix'), 'tags');

const others = catalog.tools.filter((tool) => tool.slug !== slug);
const takenSlugs = new Set(others.map((tool) => tool.slug));
const takenNames = new Set(others.map((tool) => tool.name.toLowerCase()));
const takenAliases = new Set();
for (const tool of others) for (const alias of tool.aliases || []) takenAliases.add(alias.toLowerCase());
assert.ok(!takenSlugs.has(slug), 'slug collides with another tool');
assert.ok(!takenNames.has(record.name.toLowerCase()), 'name collides with another tool');
for (const alias of record.aliases) {
  const key = alias.toLowerCase();
  assert.ok(!takenAliases.has(key), 'alias collides with another alias: ' + alias);
  assert.ok(!takenNames.has(key), 'alias repeats another tool name: ' + alias);
}
assert.ok(record.aliases.includes(record.name), 'the page title is listed as an alias');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'alias duplicates');

let goldens = 0;
let refusals = 0;
for (const testCase of record.testCases) {
  assert.ok(testCase.name && testCase.input, 'malformed case');
  if (testCase.kind === 'golden') {
    const result = C.calculate(testCase.input);
    for (const [key, want] of Object.entries(testCase.expected)) {
      assert.equal(typeof result[key], typeof want, testCase.name + ': ' + key + ' type');
      assert.ok(near(result[key], want), testCase.name + ': ' + key + ' (' + result[key] + ' vs ' + want + ')');
    }
    goldens += 1;
  } else {
    assert.equal(testCase.kind, 'validation');
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    refusals += 1;
  }
}
assert.equal(goldens, 6, 'golden cases');
assert.equal(refusals, 14, 'refusal cases');

// ---- Catalog totals pinned site-wide.
assert.equal(catalog.tools.length, 2873, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2612, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Home & Garden').length, 72,
  'Home & Garden count');

// ---- Page contract.
assert.match(html, /<title>Potting Mix Volume Calculator/);
assert.match(html, /<meta name="description" content="Work out how much potting mix/);
assert.match(html, /<html lang="en">/);
assert.match(html, /name="viewport"/);
assert.ok(html.includes('/assets/style.css'));
assert.ok(html.includes('/assets/theme-init.js'));
assert.ok(html.includes('/assets/app.js'));
for (const id of ['in-shape', 'in-unit', 'in-top', 'in-bottom', 'in-height', 'in-rim',
  'in-count', 'in-bag', 'out', 'err', 'warn', 'reset']) {
  assert.ok(html.includes('id="' + id + '"'), 'control ' + id);
}
assert.ok(html.includes('for="in-shape"') && html.includes('for="in-bag"'), 'labels');
assert.ok(html.includes('<option value="round" selected>') && html.includes('<option value="square">'), 'shape options');
assert.ok(html.includes('<option value="cm" selected>') && html.includes('<option value="in">'), 'unit options');
assert.ok(html.includes('role="alert"'), 'error alert');
assert.ok(html.includes('aria-live="polite"'), 'live region');
assert.ok((html.match(/<button\b[^>]*>/g) || []).every((tag) => /type="(button|submit)"/.test(tag)), 'button types');
assert.ok(!/<[a-z][^>]*\son[a-z]+\s*=/i.test(html), 'no inline handlers');
assert.ok(!/eval\(|new Function\(/.test(html), 'no eval');
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'no network or storage');
assert.ok(!/https?:\/\//.test(html.replace(/<script\b[\s\S]*?<\/script>/gi, '')), 'no off-site references in markup');
assert.equal((html.match(/<script(?![^>]*\bsrc=)/g) || []).length, 1, 'one inline script');
assert.ok(html.includes('<h1>Potting Mix Volume Calculator</h1>'));
assert.ok(html.includes('Everything runs in your browser'), 'storage disclosure');

console.log('potting mix volume: ' + goldens + ' goldens, ' + refusals +
  ' refusals, page and catalog contract ok');
