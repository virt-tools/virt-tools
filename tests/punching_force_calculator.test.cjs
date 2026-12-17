/* Punching force calculator: the cut length and force against an independent
   pound-force oracle, the unit conversions, the shape perimeters, the parse
   contract, the catalog replay and the page contract. The oracle shares no
   arithmetic with the page beyond the physical definition. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'punching-force-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* punching-force-core:start */';
const endMarker = '/* punching-force-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = PunchForceCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.calculate(input));
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};
const close = (actual, expected, tolerance, label) => {
  assert.ok(Math.abs(actual - expected) <= tolerance, label + ': ' + actual + ' vs ' + expected);
};
const relative = (expected) => 1e-9 * Math.max(1, Math.abs(expected));

// ---- Independent oracle: work the whole cut in inches and pounds-force from
// the perimeter and thickness in inches and the shear strength in psi, then
// bring the load back to kilonewtons, so no conversion constant in the page is
// reused and the definition is the only shared idea.
const PSI_PER_MPA = 145.03773773020923;
const NEWTONS_PER_LBF = 4.4482216152605;
function oracle(input) {
  const units = String(input.units || 'mm') === 'in' ? 'in' : 'mm';
  const shape = String(input.shape || 'square');
  let perimeter;
  if (shape === 'round') perimeter = Math.PI * Number(input.diameter);
  else if (shape === 'square') perimeter = 4 * Number(input.side);
  else if (shape === 'rectangle') perimeter = 2 * (Number(input.length) + Number(input.width));
  else perimeter = Number(input.perimeter);
  const perimeterIn = units === 'in' ? perimeter : perimeter / 25.4;
  const thicknessIn = units === 'in' ? Number(input.thickness) : Number(input.thickness) / 25.4;
  const psi = units === 'in' ? Number(input.shear) * 1000 : Number(input.shear) * PSI_PER_MPA;
  const forceKn = perimeterIn * Number(input.holes) * thicknessIn * psi * NEWTONS_PER_LBF / 1000;
  return {
    perimeter,
    cutLength: units === 'in' ? perimeterIn * Number(input.holes) * 25.4 / 25.4 : perimeterIn * Number(input.holes) * 25.4,
    forceKn,
    forceTf: forceKn / 9.80665,
    forceShortTons: forceKn * 1000 / (2000 * NEWTONS_PER_LBF),
    designKn: forceKn * Number(input.factor || 1.2),
  };
}

const SHIPPED = { units: 'mm', shape: 'square', side: '20', thickness: '3', shear: '344.7', holes: '1', factor: '1.2' };
const mix = (patch) => Object.assign({}, SHIPPED, patch);

// ---- The shipped example: the published worked example in the defaults.
const shipped = run(SHIPPED);
close(shipped.perimeter, 80, 1e-12, 'shipped perimeter');
close(shipped.cutLength, 80, 1e-12, 'shipped cut length');
close(shipped.forceKn, 82.728, 1e-9, 'shipped force');
close(shipped.forceTf, 82.728 / 9.80665, 1e-9, 'shipped metric tons');
close(shipped.forceShortTons, 82.728 / 8.896443230521, 1e-9, 'shipped US tons');
close(shipped.designKn, 82.728 * 1.2, 1e-9, 'shipped design force');
close(shipped.strippingLowKn, 82.728 * 0.05, 1e-9, 'shipped stripping low');
close(shipped.strippingHighKn, 82.728 * 0.1, 1e-9, 'shipped stripping high');
assert.equal(shipped.headline, '82.7 kN');
assert.ok(shipped.summary.includes('A 20 mm square in 3 mm sheet at 344.7 MPa of shear strength shears 80 mm of edge in one stroke'),
  'the summary states the shape, the sheet and the cut edge');
assert.ok(shipped.summary.includes('needs 82.7 kN (8.44 metric tf, 9.3 US short tons)'),
  'the summary states the force in all three tonnages');
assert.ok(shipped.summary.includes('puts the press figure at 99.3 kN (10.1 metric tf)'),
  'the summary applies the planning factor');
assert.equal(shipped.advisories.length, 0, 'the shipped example raises no advisory');
assert.equal(shipped.sweep.length, 8, 'the thickness sweep has eight rows');

// ---- Shape perimeters.
close(run(mix({ shape: 'round', diameter: '20', shear: '300' })).perimeter, Math.PI * 20, 1e-12, 'round perimeter');
close(run(mix({ shape: 'rectangle', length: '30', width: '20' })).perimeter, 100, 1e-12, 'rectangle perimeter');
close(run(mix({ shape: 'custom', perimeter: '250' })).perimeter, 250, 1e-12, 'custom perimeter');
const perHole = run(mix({ shape: 'square', side: '10', holes: '4' }));
close(perHole.cutLength, 160, 1e-12, 'four cutouts multiply the cut edge');
close(perHole.perHoleKn, perHole.forceKn / 4, 1e-12, 'the per-cutout figure is the total over four');

// ---- A grid of shapes, thicknesses and strengths against the oracle.
let swept = 0;
for (const shape of [
  { shape: 'round', diameter: '3', thickness: '0.6', shear: '280', holes: '1' },
  { shape: 'round', diameter: '12.5', thickness: '2.4', shear: '510', holes: '7' },
  { shape: 'square', side: '4', thickness: '1', shear: '180', holes: '2' },
  { shape: 'rectangle', length: '45', width: '9.5', thickness: '3.2', shear: '420', holes: '1' },
  { shape: 'custom', perimeter: '133.5', thickness: '1.8', shear: '365', holes: '5' },
]) {
  for (const factor of ['1', '1.2', '2']) {
    const input = Object.assign({ units: 'mm' }, shape, { factor });
    const actual = run(input);
    const expected = oracle(input);
    close(actual.forceKn, expected.forceKn, relative(expected.forceKn), 'grid force ' + shape.shape);
    close(actual.forceTf, expected.forceTf, relative(expected.forceTf), 'grid metric tons');
    close(actual.forceShortTons, expected.forceShortTons, relative(expected.forceShortTons) * 10, 'grid US tons');
    close(actual.designKn, expected.designKn, relative(expected.designKn), 'grid design force');
    close(actual.perimeter, expected.perimeter, relative(expected.perimeter), 'grid perimeter');
    for (let index = 0; index < actual.sweep.length; index += 1) {
      const row = actual.sweep[index];
      const rowOracle = oracle(Object.assign({}, input, { thickness: String(row.thickness) }));
      close(row.forceKn, rowOracle.forceKn, relative(rowOracle.forceKn), 'sweep row ' + row.thickness);
    }
    swept += 1;
  }
}

// ---- Force rises with thickness and is linear in it.
let previous = -1;
for (const row of shipped.sweep) {
  assert.ok(row.forceKn > previous, 'the sweep rises with the thickness at ' + row.thickness);
  previous = row.forceKn;
}
close(shipped.sweep[3].forceKn, 80 * 2 * 344.7 / 1000, 1e-9, 'the 2 mm sweep row');

// ---- Metric and imperial describe the same cut.
const metricCut = run({ units: 'mm', shape: 'round', diameter: '25.4', thickness: '3.175', shear: '344.737864658', holes: '2', factor: '1.2' });
const imperialCut = run({ units: 'in', shape: 'round', diameter: '1', thickness: '0.125', shear: '50', holes: '2', factor: '1.2' });
close(metricCut.forceKn, imperialCut.forceKn, relative(imperialCut.forceKn) * 10, 'the same cut in either unit system');
assert.equal(imperialCut.unitLabel, 'in');
assert.equal(imperialCut.shearLabel, 'ksi');
assert.ok(imperialCut.summary.includes('of shear strength'));
const imperialOracle = oracle({ units: 'in', shape: 'round', diameter: '1', thickness: '0.125', shear: '50', holes: '2', factor: '1.2' });
close(imperialCut.forceKn, imperialOracle.forceKn, relative(imperialOracle.forceKn), 'the imperial oracle');

// ---- Advisories.
assert.ok(run(mix({ factor: '1' })).advisories.some((note) => note.includes('planning factor of 1 leaves nothing')),
  'a factor of 1 warns about edge wear');
assert.ok(run(mix({ thickness: '0.3' })).advisories.some((note) => note.includes('burr and the die clearance')),
  'thin sheet warns about the burr and the clearance');
assert.ok(run(mix({ shear: '1200' })).advisories.some((note) => note.includes('the stock is strong')),
  'very strong stock is flagged');
assert.ok(run(mix({ shear: '60' })).advisories.some((note) => note.includes('unusually low')),
  'a low shear strength is questioned');
assert.ok(run(mix({ holes: '120', shear: '300' })).advisories.some((note) => note.includes('every edge engages at once')),
  'many cutouts warn about cluster tooling');
assert.ok(run(mix({ shape: 'square', side: '200', thickness: '20', shear: '1000' }))
  .advisories.some((note) => note.includes('about 400 metric tons')), 'a very heavy cut asks for a tooling check');
assert.ok(run(mix({ shape: 'round', diameter: '1', thickness: '2', shear: '300' }))
  .advisories.some((note) => note.includes('narrower than the sheet is thick')), 'a slender punch is flagged');
assert.equal(run(mix({ shape: 'round', diameter: '1', thickness: '2', shear: '300', factor: '2' })).advisories.length, 1,
  'the narrow hole is the only advisory at a factor of 2');

// ---- Formats.
assert.equal(C.formatForce(82.728), '82.7');
assert.equal(C.formatForce(105), '105');
assert.equal(C.formatForce(9.5), '9.5');
assert.equal(C.formatForce(0.0016), '0.002');
assert.equal(C.formatForce(1350), '1350');
assert.equal(C.formatLength(80), '80');
assert.equal(C.formatLength(7.5), '7.5');
assert.equal(C.formatLength(0.628), '0.63');
assert.equal(C.fixed2(1.5), '1.5');
assert.equal(C.MM_PER_IN, 25.4);
assert.equal(C.KN_PER_TONNE, 9.80665);
assert.equal(C.parseShape('RECT'), 'rectangle');
assert.equal(C.parseShape('circle'), 'round');
assert.equal(C.parseShape('perimeter'), 'custom');
assert.deepEqual(Array.from(C.FACTORS), [1, 1.1, 1.2, 1.3, 1.5, 2]);

// ---- Refusals, each by name.
assert.equal(failure(mix({ shape: 'round', diameter: '' })), 'Enter the hole diameter.');
assert.equal(failure(mix({ shape: 'round', diameter: '20 mm' })), 'The hole diameter must be a number, in millimetres.');
assert.equal(failure(mix({ shape: 'round', diameter: '0.1' })), 'The hole diameter must be between 0.2 and 2000 mm.');
assert.equal(failure(mix({ shape: 'round', diameter: '2500' })), 'The hole diameter must be between 0.2 and 2000 mm.');
assert.equal(failure(mix({ shape: 'round', diameter: '100', units: 'in' })), 'The hole diameter must be between 0.01 and 80 in.');
assert.equal(failure(mix({ thickness: '' })), 'Enter the sheet thickness.');
assert.equal(failure(mix({ thickness: '30' })), 'The sheet thickness must be between 0.05 and 25 mm.');
assert.equal(failure(mix({ thickness: 'thick' })), 'The sheet thickness must be a number, in millimetres.');
assert.equal(failure(mix({ shear: 'steel' })), 'The shear strength must be a number, in MPa.');
assert.equal(failure(mix({ shear: '10' })), 'The shear strength must be between 20 and 2000 MPa.');
assert.equal(failure(mix({ shear: '400', units: 'in', thickness: '0.1' })), 'The shear strength must be between 3 and 300 ksi.');
assert.equal(failure(mix({ shape: 'custom', perimeter: '' })), 'Enter the cut perimeter.');
assert.equal(failure(mix({ shape: 'custom', perimeter: '0.2' })), 'The cut perimeter must be between 0.5 and 20000 mm.');
assert.equal(failure(mix({ holes: '' })), 'Enter the number of cutouts per stroke.');
assert.equal(failure(mix({ holes: '2.5' })), 'The cutouts per stroke must be a whole number.');
assert.equal(failure(mix({ holes: '1001' })), 'The cutouts per stroke must be between 1 and 1000.');
assert.equal(failure(mix({ shape: 'hexagon' })), 'Choose a hole shape.');
assert.equal(failure(mix({ units: 'cm' })), 'Choose millimetres or inches.');
assert.equal(failure(mix({ factor: '3' })), 'Choose a planning factor from the list.');

// ---- Catalog record and replay.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(record.name, 'Punching Force Calculator');
assert.equal(record.category, 'Mechanical & Structural Engineering');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'moderate');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.description.length > 120, 'the description says what the tool does');
assert.ok(record.guidance.length > 80 && record.guidance.length < 500, 'guidance stays a banner');
assert.ok(record.method.length > 900, 'the method explains the arithmetic and its limits');
for (const phrase of ['perimeter', 'shear strength', 'tonne-force', 'planning factor', 'buckling', 'no network']) {
  assert.ok(record.method.includes(phrase), 'the method states: ' + phrase);
}
assert.equal(record.sources.length, 2, 'two published references are cited');
for (const source of record.sources) {
  assert.ok(source.url.startsWith('https://'), 'the citation is a fetched page');
  assert.ok(source.title.length > 60, 'the citation names the formula it supports');
}
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(record.testCases.length, 25, 'catalog case count');
assert.equal(kinds('golden'), 6, 'six golden cases');
assert.equal(kinds('boundary'), 6, 'six boundary cases');
assert.equal(kinds('validation'), 13, 'thirteen validation cases');

let replayed = 0;
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const actual = run(testCase.input);
  const expectedOracle = oracle(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (typeof expected === 'string') {
      assert.equal(actual[key], expected, testCase.name + ' ' + key);
      continue;
    }
    close(actual[key], expected, relative(expected), testCase.name + ' ' + key);
    replayed += 1;
  }
  close(actual.forceKn, expectedOracle.forceKn, relative(expectedOracle.forceKn), testCase.name + ' oracle force');
  close(actual.designKn, expectedOracle.designKn, relative(expectedOracle.designKn), testCase.name + ' oracle design');
}

// ---- Keys and totals.
const keyOwners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!keyOwners.has(folded)) keyOwners.set(folded, new Set());
    keyOwners.get(folded).add(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases)) {
  assert.deepEqual(Array.from(keyOwners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
for (const tag of ['mechanical-&-structural-engineering', 'sheet-metal', 'punching', 'press-tonnage']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
assert.equal(catalog.tools.length, 3031, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2769, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Mechanical & Structural Engineering').length, 78,
  'Mechanical & Structural Engineering records');
assert.ok(!catalog.tools.some((tool) => /punch(ing)?[- ]?(force|tonnage)|press[- ]tonnage|blanking[- ]force/i.test(tool.slug)
  && tool.slug !== slug), 'no other tool covers punching force');

// ---- Page contract: shared assets, labelled controls, no storage or network.
assert.ok(/<html lang="en">/.test(html), 'the page declares its language');
assert.ok(/name="viewport"/.test(html), 'the page is mobile-sized');
assert.ok(/name="description"/.test(html), 'the page has a description');
assert.ok(/\/assets\/style\.css/.test(html), 'the shared stylesheet is used');
assert.ok(/\/assets\/app\.js/.test(html), 'the shared header script is used');
assert.equal((html.match(/<h1/g) || []).length, 1, 'one page heading');
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 10, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
for (const field of ['units', 'shape', 'diameter', 'side', 'length', 'width', 'perimeter', 'thickness', 'shear', 'holes', 'factor']) {
  assert.ok(new RegExp('<label for="' + field + '"[ >]').test(html), 'the ' + field + ' field has a label');
}
assert.ok(/value="20"/.test(html), 'the shipped square side is in the markup');
assert.ok(/value="344.7"/.test(html), 'the shipped shear strength is in the markup');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/<caption>/.test(html) && /<th scope="col">/.test(html), 'the table is described');
assert.ok(/\.scope = "row"/.test(html), 'the rows are headed');
assert.ok(/dataset\.label/.test(html), 'the stacked mobile table labels its cells');
assert.ok(/\.hidden = value !==/.test(html), 'the shape fields are shown and hidden');
assert.ok(/textContent = "Sheet thickness \("/.test(html), 'the labels follow the unit switch');
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|https?:\/\//.test(html), 'no network, storage or external URL');
assert.ok(!/<script[^>]+src="(?!\/assets\/)/.test(html), 'scripts are local');
assert.ok(!/on(click|input|change|submit)=/.test(html), 'no inline event handlers');
assert.ok(!/innerHTML|outerHTML|document\.write|eval\(|new Function/.test(html), 'no HTML sinks or eval');

console.log('punching force: ' + replayed + ' catalog fields, ' + swept + ' swept cuts, '
  + record.testCases.length + ' cases');
