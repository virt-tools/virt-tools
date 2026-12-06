/* Regression checks for the Hull Form Coefficient Calculator.
 *
 * Expected values come from an independent implementation of the definitions in
 * this file (Cb = volume / LBT, Cm = Am / BT, Cp = volume / (L Am), Cw = Aw / (L B)),
 * not from the page's helpers. The definitions and the identity Cb = Cp x Cm come
 * from the Wartsila coefficients-of-form entry, the Cult of Sea form-coefficient
 * article and the Wikipedia hull-metrics section cited in the catalog record.
 */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'hull-form-coefficient-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* hull-form-core:start */';
const endMarker = '/* hull-form-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = HullFormCore;', sandbox);
const C = sandbox.module.exports;

// ---- Independent oracle: the definitions in SI, from the raw strings.
const parse = (value) => Number(String(value).trim().replace(',', '.'));
const oracle = (input) => {
  const L = parse(input.length);
  const B = parse(input.breadth);
  const T = parse(input.draft);
  const D = parse(input.displacement);
  const rho = parse(input.density);
  const volume = D / rho;
  const block = L * B * T;
  const cb = volume / block;
  const hasMidship = input.midshipArea !== undefined && String(input.midshipArea).trim() !== '';
  const hasWaterplane = input.waterplaneArea !== undefined && String(input.waterplaneArea).trim() !== '';
  const am = hasMidship ? parse(input.midshipArea) : null;
  const aw = hasWaterplane ? parse(input.waterplaneArea) : null;
  const cm = am === null ? null : am / (B * T);
  const cw = aw === null ? null : aw / (L * B);
  return {
    displacedVolume: volume,
    blockVolume: block,
    blockCoefficient: cb,
    midshipCoefficient: cm,
    prismaticCoefficient: cm === null ? null : cb / cm,
    waterplaneCoefficient: cw,
    verticalPrismaticCoefficient: cw === null ? null : cb / cw
  };
};

const compare = (actual, expected, label, tolerance) => {
  if (expected && typeof expected === 'object' && !Array.isArray(expected)) {
    assert.ok(actual && typeof actual === 'object', `${label}: expected an object`);
    for (const key of Object.keys(expected)) compare(actual[key], expected[key], `${label}.${key}`, tolerance);
    return;
  }
  if (typeof expected === 'number') {
    assert.ok(typeof actual === 'number' && Number.isFinite(actual), `${label}: not a finite number (${actual})`);
    const allow = tolerance === undefined ? 1e-6 : tolerance;
    assert.ok(Math.abs(actual - expected) <= allow * Math.max(1, Math.abs(expected)),
      `${label}: ${actual} is not ${expected}`);
    return;
  }
  assert.equal(actual, expected, label);
};
const run = (input) => C.build(input);

// ---- Catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Hull Form Coefficient Calculator');
assert.equal(record.category, 'Oil, Gas & Marine Engineering');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.tags.includes('block-coefficient') && record.tags.includes('prismatic-coefficient'),
  'the coefficient names are tags');
assert.ok(record.tags.includes('midship-coefficient') && record.tags.includes('waterplane-coefficient'),
  'both optional coefficients are tags');
assert.ok(record.aliases.includes('Block Coefficient Calculator') && record.aliases.includes('Cb Calculator'),
  'aliases cover the short and long search spellings');
assert.ok(record.aliases.length >= 8, 'aliases cover the search spellings');
assert.ok(record.method.length > 1000, 'method records the definitions and the limits');
assert.ok(record.method.includes('Cb = ∇ ÷ (L × B × T)'), 'method states the block definition');
assert.ok(record.method.includes('Cb = Cp × Cm'), 'method states the identity');
assert.ok(record.method.includes('2,000,000'), 'method states the displacement limit');
assert.ok(typeof record.guidance === 'string' && record.guidance.length > 60, 'guidance states the limits');
assert.equal(record.sources.length, 3, 'three sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 80, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url.includes('wartsila.com')), 'Wartsila is cited');
assert.ok(record.sources.some((source) => source.url.includes('cultofsea.com')), 'Cult of Sea is cited');
assert.ok(record.sources.some((source) => source.url.includes('wikipedia.org')), 'Wikipedia is cited');

assert.equal(catalog.tools.length, 2769, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2508, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Oil, Gas & Marine Engineering').length, 67,
  'Oil, Gas & Marine Engineering count');

// ---- Every catalog case replays through the same core the page uses.
for (const item of record.testCases) {
  const expectedError = item.expected && item.expected.expectedError;
  if (expectedError) {
    assert.throws(() => run(item.input), (error) => error.message === expectedError,
      `[${item.name}] expected the error "${expectedError}"`);
  } else {
    compare(run(item.input), item.expected, `[${item.name}]`);
  }
}
assert.equal(record.testCases.length, 35, 'the catalog carries the golden, boundary and validation cases');
const kinds = (kind) => record.testCases.filter((item) => item.kind === kind).length;
assert.equal(kinds('golden'), 7, 'golden cases');
assert.equal(kinds('boundary'), 7, 'boundary cases');
assert.equal(kinds('validation'), 21, 'validation cases');

// ---- The formulas agree with the independent oracle on a seeded sweep.
let seed = 20261204;
const random = () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};
const between = (low, high) => low + (high - low) * random();
for (let index = 0; index < 500; index += 1) {
  const L = between(5, 500);
  const B = between(1, 100);
  const T = between(0.2, 30);
  const rho = between(0.9, 1.1);
  const targetCb = between(0.2, 0.95);
  const block = L * B * T;
  const D = targetCb * block * rho;
  if (D < 0.1 || D > 2000000) continue;
  const cb = D / rho / block;
  const cm = between(cb + 0.001, 1);
  const cw = between(0.3, 1);
  const input = {
    length: String(L), breadth: String(B), draft: String(T),
    displacement: String(D), density: String(rho),
    midshipArea: String(cm * B * T), waterplaneArea: String(cw * L * B)
  };
  const actual = run(input);
  const expected = oracle(input);
  compare(actual, expected, `sweep ${index}`);
  assert.ok(Math.abs(actual.blockCoefficient - actual.prismaticCoefficient * actual.midshipCoefficient) <= 1e-12,
    `sweep ${index}: Cb = Cp x Cm`);
  assert.ok(actual.blockCoefficient > 0 && actual.blockCoefficient <= 1 + 1e-12, `sweep ${index}: Cb in range`);
  assert.ok(actual.midshipCoefficient <= 1 + 1e-12, `sweep ${index}: Cm in range`);
  assert.ok(actual.prismaticCoefficient <= 1 + 1e-12, `sweep ${index}: Cp in range`);
  assert.ok(actual.waterplaneCoefficient <= 1 + 1e-12, `sweep ${index}: Cw in range`);
}

// ---- Formatting keeps the display short but the numbers intact.
const base = run(C.DEFAULTS);
assert.equal(base.headline, '0.697');
assert.equal(base.blockCoefficientText, '0.697');
assert.equal(base.volumeText, '11,707.317 m³');
assert.equal(base.blockVolumeText, '16,800 m³');
assert.equal(base.midshipCoefficientText, '0.857');
assert.equal(base.prismaticCoefficientText, '0.813');
assert.equal(base.waterplaneCoefficientText, '0.75');
assert.equal(base.verticalPrismaticCoefficientText, '0.929');
assert.equal(base.subline, 'Block coefficient Cb — 69.7% of the L × B × T block.');
assert.equal(base.warnings.length, 0, 'the default hull is inside the usual bands');
assert.ok(base.explanation.length >= 6, 'the explanation shows every step');
assert.equal(C.build({ ...C.DEFAULTS, midshipArea: '', waterplaneArea: '' }).midshipCoefficientText, 'not entered');
assert.equal(C.build({ ...C.DEFAULTS, midshipArea: '', waterplaneArea: '' }).waterplaneCoefficientText, 'not entered');
assert.equal(C.EXAMPLE.length, '250', 'the example is a loaded tanker');
assert.equal(run(C.EXAMPLE).warnings.length, 0, 'the example is inside the usual bands');

// ---- Validation refuses rather than clamps, in the page's own words.
const refuses = (input, message, label) => {
  assert.throws(() => run({ ...C.DEFAULTS, ...input }), (error) => error.message === message, label);
};
refuses({ length: '' }, 'Enter the length between perpendiculars in metres.', 'blank length');
refuses({ breadth: '' }, 'Enter the moulded breadth in metres.', 'blank breadth');
refuses({ draft: '' }, 'Enter the moulded draft in metres.', 'blank draft');
refuses({ displacement: '' }, 'Enter the displacement in tonnes.', 'blank displacement');
refuses({ density: '' }, 'Enter the water density in tonnes per cubic metre.', 'blank density');
refuses({ length: '12o' }, 'The length between perpendiculars must be a number; got "12o".', 'text length');
refuses({ draft: '-7' }, 'The moulded draft must be a number; got "-7".', 'signed draft');
refuses({ length: '4' }, 'The length between perpendiculars must be between 5 and 500 m; got 4.', 'short length');
refuses({ length: '501' }, 'The length between perpendiculars must be between 5 and 500 m; got 501.', 'long length');
refuses({ breadth: '0' }, 'The moulded breadth must be between 1 and 100 m; got 0.', 'zero breadth');
refuses({ draft: '0.1' }, 'The moulded draft must be between 0.2 and 30 m; got 0.1.', 'shallow draft');
refuses({ density: '1.2' }, 'The water density must be between 0.9 and 1.1 t/m³; got 1.2.', 'dense water');
refuses({ midshipArea: '150' }, 'The midship section area must be no more than B × T = 140 m²; got 150.', 'midship too large');
refuses({ waterplaneArea: '2500' }, 'The waterplane area must be no more than L × B = 2,400 m²; got 2,500.', 'waterplane too large');
refuses({ midshipArea: '0' }, 'The midship section area must be greater than 0 m².', 'zero midship');
refuses({ waterplaneArea: '0' }, 'The waterplane area must be greater than 0 m².', 'zero waterplane');
refuses({ midshipArea: '80' },
  'The midship section area is too small for this displacement: it gives a prismatic coefficient of 1.22, above the maximum of 1. Check the area, the displacement and the dimensions.',
  'prismatic above one');
refuses({ length: '1,2,3' }, 'The length between perpendiculars must be a number; got "1,2,3".', 'several commas');
const exponent = run({ ...C.DEFAULTS, length: '1.2e2' });
assert.ok(Math.abs(exponent.length - 120) <= 1e-12, 'an exponent is read as a plain magnitude');
const comma = run({ ...C.DEFAULTS, length: '120,5' });
assert.ok(Math.abs(comma.length - 120.5) <= 1e-12, 'a decimal comma is accepted');

// ---- Page contract.
assert.match(html, /<h1>Hull Form Coefficient Calculator<\/h1>/, 'page heading');
assert.match(html, /role="alert" aria-live="polite"/, 'error region');
assert.match(html, /aria-live="polite" aria-atomic="true"/, 'live result region');
for (const id of ['in-length', 'in-breadth', 'in-draft', 'in-displacement', 'in-density', 'in-midship', 'in-waterplane']) {
  assert.ok(html.includes(`for="${id}"`), `label for ${id}`);
}
assert.match(html, /<meta name="description"/, 'page description');
assert.match(html, /src="\/assets\/tools\.js"/, 'shared tool chrome');
assert.match(html, /src="\/assets\/app\.js"/, 'shared app shell');
assert.ok(!/on(?:click|load|change|input|submit)=/i.test(html), 'no inline event handlers');
assert.ok(!/https?:\/\//.test(html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '')),
  'no external URL in the page markup');
assert.match(html, /hydrostatic table/, 'the note names the governing table');

console.log(`hull-form-coefficient-calculator: ${record.testCases.length} catalog cases and the form-coefficient oracle passed`);
