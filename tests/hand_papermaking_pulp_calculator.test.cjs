/* Regression checks for the hand papermaking pulp core: published grammage
   anchor, independent dimensional identities, every catalog vector and the
   page's offline, no-storage contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'hand-papermaking-pulp-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* paper-pulp-core:start */';
const endMarker = '/* paper-pulp-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'paper pulp core markers missing');
const core = html.slice(start, end + endMarker.length);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = PaperPulpCore;', sandbox);
const C = sandbox.module.exports;
const plain = (value) => JSON.parse(JSON.stringify(value));
const plan = (options) => plain(C.plan(options));
const failure = (options) => {
  try { plan(options); } catch (error) { return error.message; }
  return null;
};
const near = (actual, expected, tolerance, label) => {
  assert.ok(Math.abs(actual - expected) <= tolerance,
    `${label || 'value'}: ${actual} != ${expected} within ${tolerance}`);
};
const base = { unit: 'cm', width: 21, height: 29.7, gsm: 150, sheets: 20, loss: 10, consistency: 1, pulp: '' };
const CM_PER_IN = 2.54;
const G_PER_OZ = 28.349523125;
const L_PER_GAL = 3.785411784;

// ---- Independent arithmetic, done from the definitions rather than the core.
{
  // Wikipedia's worked example: an A4 sheet (1/16 m²) of 80 g/m² paper is about 5 g.
  const a4 = plan({ ...base, gsm: 80, sheets: 1, loss: 0 });
  assert.equal(a4.areaCm2, 623.7, 'A4 area in cm²');
  assert.equal(a4.areaM2, 0.06237, 'A4 area in m²');
  near(a4.areaM2, 1 / 16, 0.0002, 'A4 is about one sixteenth of a square metre');
  assert.equal(a4.perSheetG, 4.99, '80 g/m² A4 sheet');
  near(a4.perSheetG, 5, 0.01, 'the published five-gram A4 sheet');
  assert.equal(a4.totalG, 4.99);
  assert.equal(a4.slurryL, 0.499, '0.5% of the fibre mass in litres at 1%');
}
{
  // Dimensional identities on the default batch.
  const run = plan(base);
  const wider = plan({ ...base, width: 42 });
  near(wider.areaCm2, 2 * run.areaCm2, 0.01, 'doubling the width doubles the area');
  near(wider.perSheetG, 2 * run.perSheetG, 0.01, 'twice the sheet area carries twice the fibre');
  near(run.perSheetG * 20, run.totalG, 0.02, 'twenty sheets carry twenty times the fibre');
  near(run.totalG * 1.1111111111111112, run.batchedG, 0.01, 'a 10% loss divides by 0.9');
  near(run.slurryL * 10, run.batchedG, 0.02, 'a 1% vat is ten litres per kilogram of fibre');
  near(run.waterL, run.slurryL - run.batchedG / 1000, 0.002, 'water is the slurry less the fibre volume');
  near(run.slurryGal * L_PER_GAL, run.slurryL, 0.003, 'US gallon conversion');
  near(run.perSheetOz * G_PER_OZ, run.perSheetG, 0.02, 'ounce conversion');
  assert.equal(run.fibrePerL, 10, '1% consistency is 10 g/L');
}
{
  // Consistency halves the volume when it doubles; loss raises the fibre.
  const one = plan({ ...base, consistency: 1 });
  const two = plan({ ...base, consistency: 2 });
  near(two.slurryL * 2, one.slurryL, 0.002, 'doubling consistency halves the vat');
  near(two.waterL, two.slurryL - two.batchedG / 1000, 0.002, 'water at 2% is its slurry less the fibre volume');
  assert.ok(two.waterL < one.waterL, 'a richer vat needs less added water');
  const none = plan({ ...base, loss: 0 });
  const half = plan({ ...base, loss: 50 });
  assert.ok(half.batchedG > none.batchedG, 'loss allowance adds fibre');
  assert.equal(half.batchedG, 2 * none.batchedG, 'a 50% loss doubles the batch');
}
{
  // Inches and centimetres describe the same sheet.
  const inches = plan({ unit: 'in', width: 8.5, height: 11, gsm: 120, sheets: 25, loss: 10, consistency: 1.5 });
  const cm = plan({ unit: 'cm', width: 8.5 * CM_PER_IN, height: 11 * CM_PER_IN, gsm: 120, sheets: 25, loss: 10, consistency: 1.5 });
  near(inches.areaCm2, cm.areaCm2, 0.01, 'inch input converts at exactly 2.54 cm');
  near(inches.perSheetG, cm.perSheetG, 0.002, 'the same sheet needs the same fibre');
  assert.equal(inches.areaIn2, 93.5, '8.5 × 11 in is 93.5 in²');
}
{
  // Pulp on hand: an exact multiple must not lose a sheet to floating point,
  // and the remainder is measured in the same dry fibre the input describes.
  const exact = plan({ unit: 'cm', width: 10, height: 10, gsm: 1000, sheets: 1, loss: 0, consistency: 1, pulp: 100 });
  assert.equal(exact.perSheetG, 10);
  assert.equal(exact.pulpSheets, 10, 'one hundred grams of ten-gram sheets is ten sheets');
  assert.equal(exact.pulpUsedG, 100);
  assert.equal(exact.pulpLeftG, 0);
  const halved = plan({ unit: 'cm', width: 10, height: 10, gsm: 1000, sheets: 1, loss: 50, consistency: 1, pulp: 250 });
  assert.equal(halved.pulpSheets, 12, 'half of 250 g leaves 125 g for twelve ten-gram sheets');
  assert.equal(halved.pulpUsedG, 240, 'twelve sheets consume 240 g of the 250 g stock');
  assert.equal(halved.pulpLeftG, 10);
  const zero = plan({ ...base, pulp: 0 });
  assert.equal(zero.pulpSheets, 0);
  assert.equal(zero.pulpLeftG, 0);
  const absent = plan(base);
  assert.equal(absent.pulpG, null, 'no pulp figure stays null');
  assert.equal(absent.pulpSheets, null);
}

// ---- Shape and bounds of the exposed model.
assert.deepEqual(Object.keys(plain(C.UNITS)).sort(), ['cm', 'in']);
assert.equal(plain(C.UNITS).cm.other, 'in');
assert.equal(plain(C.UNITS).in.other, 'cm');
near(plain(C.UNITS).cm.otherFactor * CM_PER_IN, 1, 1e-15, 'centimetres to inches');
near(plain(C.UNITS).in.otherFactor, CM_PER_IN, 1e-15, 'inches to centimetres');
for (const unit of ['cm', 'in']) {
  const spec = plain(C.UNITS)[unit];
  for (const key of ['width', 'height']) {
    const range = spec.bounds[key];
    assert.ok(range[0] < range[1] && range[0] > 0, `${unit} ${key} bounds`);
  }
}
assert.deepEqual(plain(C.BOUNDS), { gsm: [20, 1000], sheets: [1, 2000], loss: [0, 50], consistency: [0.1, 5], pulp: [0, 100000] });
assert.equal(failure({ unit: 'cm' }), 'Sheet width must be a number from 1 to 200 cm.');
assert.equal(failure({ unit: 'pt', width: 21, height: 29.7, gsm: 150, sheets: 1, loss: 0, consistency: 1 }), 'Choose centimetres or inches.');

// ---- Every case recorded in the catalog must agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Hand Papermaking Pulp Calculator');
assert.equal(record.category, 'Crafts & Hobbies');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.equal(record.legacyCategory, null);
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are unique');
assert.ok(record.tags.includes('papermaking'));
assert.ok(record.tags.includes('grammage'));
assert.ok(record.aliases.includes('Paper Pulp Calculator'));
assert.ok(record.method.length > 1200, 'the method documents the model and its limits');
for (const phrase of ['Grammage', 'consistency', '1 kg/L', 'floor', 'no network']) {
  assert.ok(record.method.includes(phrase), 'method states ' + phrase);
}
assert.equal(record.sources.length, 2, 'sources are cited');
for (const source of record.sources) assert.match(source.url, /^https:\/\//);
assert.ok(record.sources.some((source) => source.title.includes('Grammage')));
assert.ok(record.sources.some((source) => source.title.includes('Papermaking')));
assert.equal(catalog.tools.length, 2849, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2588, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Crafts & Hobbies').length, 72, 'Crafts & Hobbies count');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'one record');
assert.equal(catalog.tools.filter((tool) => tool.name === record.name).length, 1, 'one name');
assert.equal(catalog.tools.filter((tool) => (tool.tags || []).includes('papermaking')).length, 1, 'one papermaking tag');
assert.equal(catalog.tools.filter((tool) => (tool.tags || []).includes('pulp')).length, 1, 'one pulp tag');
const meta = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-meta', slug + '.json'), 'utf8'));
assert.equal(meta.slug, slug, 'generated meta names the tool');

function compare(actual, expected, where) {
  if (Array.isArray(expected)) {
    assert.ok(Array.isArray(actual), where + ': not an array');
    assert.equal(actual.length, expected.length, where + ': length');
    expected.forEach((item, index) => compare(actual[index], item, where + '[' + index + ']'));
    return;
  }
  if (expected && typeof expected === 'object') {
    assert.ok(actual && typeof actual === 'object', where + ': not an object');
    for (const key of Object.keys(expected)) compare(actual[key], expected[key], where + '.' + key);
    return;
  }
  if (typeof expected === 'number') {
    near(actual, expected, 1e-9, where);
    return;
  }
  assert.deepEqual(actual, expected, where);
}

assert.equal(record.testCases.length, 29, 'catalog case count');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'golden').length, 7);
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'boundary').length, 9);
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'validation').length, 13);
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expected.error, testCase.name);
    continue;
  }
  compare(plan(testCase.input), testCase.expected, testCase.name);
}

// ---- Page contract: accessible, offline and free of inline handlers.
assert.ok(html.includes('<title>Hand Papermaking Pulp Calculator — Virtual Tools</title>'));
assert.ok(/<h1>Hand Papermaking Pulp Calculator<\/h1>/.test(html));
assert.ok(html.includes('/assets/theme-init.js'), 'the theme is applied before paint');
assert.ok(html.includes('/assets/style.css'), 'the shared stylesheet is used');
assert.ok(html.includes('/assets/app.js'), 'the shared header is loaded');
assert.ok(html.includes('@media(max-width:380px)'), 'the layout reflows for phones');
assert.ok(html.includes('min-height:44px'), 'controls keep a 44 px target');
assert.ok(/<form id="pulp-form" novalidate>/.test(html));
for (const id of ['unit', 'width', 'height', 'gsm', 'sheets', 'loss', 'consistency', 'pulp']) {
  assert.ok(html.includes('for="' + id + '"'), `label for ${id}`);
  assert.ok(html.includes('id="' + id + '"'), `control ${id}`);
}
assert.ok(/<button class="primary" type="submit">/.test(html), 'the calculate button submits');
assert.ok(/<button type="button" id="reset">/.test(html), 'reset is a plain button');
assert.ok(/id="error" class="error" role="alert"/.test(html), 'the error line is live');
assert.ok(/aria-live="polite"/.test(html), 'the result block is announced');
assert.ok(/id="results" class="results" aria-label="Pulp plan" hidden/.test(html), 'results start hidden');
assert.ok(!/\son(click|change|input|submit|load)=/.test(html), 'no inline event handlers');
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|navigator\.sendBeacon/.test(html),
  'the page makes no network or storage calls');
assert.ok(!/<script[^>]+src="https?:/.test(html), 'no third-party scripts');
assert.ok(html.includes('g/m²') && html.includes('consistency'), 'the page explains grammage and consistency');
assert.ok(html.includes('nothing is uploaded or stored'), 'the page states its privacy contract');

console.log(slug + ': ' + record.testCases.length + ' catalog cases, the published A4 anchor, ' +
  'dimensional identities, the pulp-on-hand remainder and the page contract pass');
