/* Regression checks for the sail area to displacement ratio core, its catalog
   cases and the page's offline, no-storage contract. The published formula is
   re-derived here from its own constants (sail area over displaced volume to
   the 2/3 power, seawater at 64 lb per cubic foot) so the suite does not simply
   replay the page's arithmetic. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'sail-area-displacement-ratio';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* sad-core:start */');
const end = html.indexOf('/* sad-core:end */');
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + '/* sad-core:end */'.length);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = SailAreaDisplacementCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.solve(input));
const failure = (input) => {
  try {
    C.solve(input);
  } catch (error) {
    return error.message;
  }
  return null;
};

// ---- The published constants.
assert.equal(C.SEAWATER_LB_PER_CUFT, 64, 'a cubic foot of seawater weighs 64 lb');
assert.equal(C.LB_PER_LONG_TON, 2240, 'a long ton is 2,240 lb');
assert.equal(C.SQFT_TO_SQM, 0.09290304, 'one square foot is 0.09290304 m2');
assert.equal(C.CUFT_TO_CUM, 0.028316846592, 'one cubic foot is 0.028316846592 m3');
assert.equal(C.LB_TO_KG, 0.45359237, 'one pound is 0.45359237 kg');

// ---- Hand arithmetic: 8,000 lb displaces 125 cu ft, whose 2/3 power is 25,
// so 400 sq ft of sail is exactly 16.00 and 325 sq ft exactly 13.00.
const base = run({ sail: '400', sailUnit: 'sqft', disp: '8000', dispUnit: 'lb' });
assert.equal(base.volumeCuft, 125);
assert.equal(base.ratio, 16);
assert.equal(base.headline, 'SA/D 16.00');
assert.equal(base.type, 'Coastal cruiser');
assert.equal(base.typeRange, '16 \u2013 17');
assert.equal(base.band, 'Reasonable sail power for a cruiser');
assert.equal(run({ sail: '325', sailUnit: 'sqft', disp: '8000', dispUnit: 'lb' }).ratio, 13);
assert.equal(run({ sail: '500', sailUnit: 'sqft', disp: '8000', dispUnit: 'lb' }).ratio, 20);

// ---- The ratio recomputed independently from the entered numbers.
for (const input of [
  { sail: '500', sailUnit: 'sqft', disp: '20000', dispUnit: 'lb' },
  { sail: '40', sailUnit: 'sqm', disp: '3000', dispUnit: 'kg' },
  { sail: '1', sailUnit: 'sqft', disp: '1', dispUnit: 'lton' },
  { sail: '1200', sailUnit: 'sqft', disp: '26000', dispUnit: 'lb' }
]) {
  const result = run(input);
  const sailSqft = input.sailUnit === 'sqm' ? Number(input.sail) / C.SQFT_TO_SQM : Number(input.sail);
  const dispLb = input.dispUnit === 'kg'
    ? Number(input.disp) / C.LB_TO_KG
    : (input.dispUnit === 'lton' ? Number(input.disp) * C.LB_PER_LONG_TON : Number(input.disp));
  const expected = sailSqft / Math.pow(dispLb / C.SEAWATER_LB_PER_CUFT, 2 / 3);
  assert.ok(Math.abs(result.ratio - expected) <= 0.005, 'ratio matches the formula for ' + JSON.stringify(input));
}

// ---- More sail raises the ratio; more displacement lowers it.
const ratioAt = (sail, disp) => run({ sail: String(sail), sailUnit: 'sqft', disp: String(disp), dispUnit: 'lb' }).ratioExact;
assert.ok(ratioAt(500, 8000) > ratioAt(400, 8000));
assert.ok(ratioAt(400, 9000) < ratioAt(400, 8000));
assert.ok(Math.abs(ratioAt(400, 8000) - 16) < 1e-9);

// ---- Imperial and metric entries for the same boat agree to floating point.
const imperial = run({ sail: '400', sailUnit: 'sqft', disp: '8000', dispUnit: 'lb' });
const metricSail = 400 * C.SQFT_TO_SQM;
const metricDisp = 8000 * C.LB_TO_KG;
const metric = run({ sail: String(metricSail), sailUnit: 'sqm', disp: String(metricDisp), dispUnit: 'kg' });
assert.ok(Math.abs(imperial.ratioExact - metric.ratioExact) < 1e-9, 'metric and imperial agree');
assert.equal(metric.ratio, 16);

// ---- The metric form of the formula gives the same ratio within the rounded
// seawater density (64 lb per cubic foot is about 1,025 kg per cubic metre).
const metricForm = 40 / Math.pow(3000 / 1025, 2 / 3);
assert.ok(Math.abs(run({ sail: '40', sailUnit: 'sqm', disp: '3000', dispUnit: 'kg' }).ratio - metricForm) < 0.01);

// ---- Bands and boat-type ranges, including the half-open boundaries.
assert.equal(C.performanceBand(12.9), 'Under-canvassed for most cruisers');
assert.equal(C.performanceBand(14.99), 'Under-canvassed for most cruisers');
assert.equal(C.performanceBand(15), 'Reasonable sail power for a cruiser');
assert.equal(C.performanceBand(17.99), 'Reasonable sail power for a cruiser');
assert.equal(C.performanceBand(18), 'High sail power');
assert.equal(C.performanceBand(19.99), 'High sail power');
assert.equal(C.performanceBand(20), 'Very high sail power');
assert.equal(C.typeFor(12.99), null);
assert.equal(C.typeFor(13).name, 'Motorsailer');
assert.equal(C.typeFor(14).name, 'Slow auxiliary sailboat');
assert.equal(C.typeFor(16).name, 'Coastal cruiser');
assert.equal(C.typeFor(19), null, '19 to 20 matches no published row');
assert.equal(C.typeFor(19.5), null);
assert.equal(C.typeFor(20).name, 'Ultra-light racer or daysailer');
assert.equal(run({ sail: '500', sailUnit: 'sqft', disp: '20000', dispUnit: 'lb' }).typeNote,
  'below the published boat-type ranges');

// ---- Refusals, pinned by the page's own wording.
const refusals = [
  [{ sail: '', sailUnit: 'sqft', disp: '8000', dispUnit: 'lb' }, 'Enter the sail area.'],
  [{ sail: 'many', sailUnit: 'sqft', disp: '8000', dispUnit: 'lb' }, 'The sail area must be a number, such as 400 or 37.2.'],
  [{ sail: '37,2', sailUnit: 'sqm', disp: '3000', dispUnit: 'kg' }, 'The sail area must be a number, such as 400 or 37.2.'],
  [{ sail: '0', sailUnit: 'sqft', disp: '8000', dispUnit: 'lb' }, 'The sail area must be greater than 0.'],
  [{ sail: '400', sailUnit: 'sqft', disp: '', dispUnit: 'lb' }, 'Enter the displacement.'],
  [{ sail: '400', sailUnit: 'sqft', disp: 'heavy', dispUnit: 'lb' }, 'The displacement must be a number, such as 8000 or 3600.5.'],
  [{ sail: '400', sailUnit: 'sqft', disp: '-5000', dispUnit: 'lb' }, 'The displacement must be greater than 0.'],
  [{ sail: '400', sailUnit: 'acre', disp: '8000', dispUnit: 'lb' }, 'Choose a sail-area unit from the list.'],
  [{ sail: '400', sailUnit: 'sqft', disp: '8000', dispUnit: 'ton' }, 'Choose a displacement unit from the list.'],
  [{ sail: '20000', sailUnit: 'sqm', disp: '8000', dispUnit: 'lb' }, 'The sail area must be at most 100,000 sq ft (9,290 m\u00b2).'],
  [{ sail: '400', sailUnit: 'sqft', disp: '20000000', dispUnit: 'lb' }, 'The displacement must be at most 10,000,000 lb (4,536 t).']
];
for (const [input, message] of refusals) {
  assert.equal(failure(input), message, JSON.stringify(input));
}

// ---- Catalog replay: every case in the shipped record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(entry.category, 'Sports & Outdoors');
assert.equal(entry.subcategory, 'Estimation & calculation');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.listed, true);
assert.ok(entry.method.length > 1500, 'the method explains the formula, ranges and limits');
assert.equal(entry.sources.length, 2, 'two sources');
assert.deepEqual(entry.sources.map((source) => source.url), [
  'https://en.wikipedia.org/wiki/Sail_area-displacement_ratio',
  'https://www.sailmagazine.com/boats/comparing-design-ratios'
], 'the definition and the design-ratio comparison');
assert.equal(entry.testCases.length, 17, 'all catalog cases shipped');
const kinds = (kind) => entry.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(kinds('golden'), 6);
assert.equal(kinds('boundary'), 3);
assert.equal(kinds('validation'), 8);
for (const testCase of entry.testCases) {
  if (testCase.expected.expectedError) {
    assert.equal(failure(testCase.input), testCase.expected.expectedError, testCase.name);
    continue;
  }
  const result = run(testCase.input);
  for (const [key, value] of Object.entries(testCase.expected)) {
    assert.deepEqual(result[key], value, testCase.name + ' ' + key);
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
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const haystack = [tool.slug, tool.name, tool.description, (tool.aliases || []).join(' ')].join(' ').toLowerCase();
  assert.ok(!/sail area|sa\/d|sail power/.test(haystack), 'no duplicate SA/D capability: ' + tool.slug);
}

// ---- The page stays self-contained, offline, labelled and keyboard accessible.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'page must not use the network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'page must not load remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'page must not load remote styles');
assert.ok(!/https?:\/\/(?!www\.w3\.org\/)/.test(html), 'page must not link off-site');
assert.ok(html.includes('<form id="sad-form"'), 'form missing');
assert.ok(html.includes('id="sad-sail"') && html.includes('id="sad-sail-unit"'), 'sail inputs missing');
assert.ok(html.includes('id="sad-disp"') && html.includes('id="sad-disp-unit"'), 'displacement inputs missing');
assert.ok(html.includes('id="sad-types"') && html.includes('id="sad-notes"'), 'result blocks missing');
assert.ok(html.includes('aria-live="polite"'), 'results are announced');
assert.ok(html.includes('role="alert"'), 'errors are announced');
assert.ok(html.includes('inputmode="decimal"'), 'the inputs ask for a decimal keyboard');
assert.ok(!/<input[^>]+type="number"/.test(html), 'text fields keep full control of validation');
assert.ok(html.indexOf('id="sad-out"') < html.indexOf('id="sad-types"'), 'the output block wraps the table');
assert.ok(!/Math\.random|Date\.now|performance\.now/.test(core), 'the core is deterministic');
for (const unit of ['sqft', 'sqm', 'lb', 'kg', 'lton']) {
  assert.ok(html.includes('value="' + unit + '"'), 'unit option missing: ' + unit);
}

console.log('sail area to displacement ratio: all checks passed');
