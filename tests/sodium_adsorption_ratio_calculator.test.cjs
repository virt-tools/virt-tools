/* Sodium adsorption ratio: the ratio arithmetic, the equivalent-weight
   conversion, the FAO band and ECw thresholds at their edges, an independent
   oracle over a swept set of analyses, the refusals, the catalog cases and the
   page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'sodium-adsorption-ratio-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* sar-core:start */';
const endMarker = '/* sar-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = SarCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const near = (actual, expected, label, tolerance) => {
  const limit = tolerance === undefined ? 1e-9 : tolerance;
  const scale = Math.max(1, Math.abs(expected));
  assert.ok(Math.abs(actual - expected) <= limit * scale,
    label + ': ' + actual + ' is not within ' + limit + ' of ' + expected);
};
const solve = (input) => plain(C.solve(input));
const failure = (input) => {
  try { C.solve(input); } catch (error) { return error.message; }
  return null;
};
const analysis = (sodium, calcium, magnesium, ecw, unit) => ({
  sodium: String(sodium), calcium: String(calcium), magnesium: String(magnesium),
  unit: unit || 'meq', ecw: ecw === undefined ? '' : String(ecw)
});

// ---- The exported surface and the published constants.
assert.deepEqual(plain(Object.keys(C)).sort(), [
  'BANDS', 'EQUIVALENT_WEIGHTS', 'LEVELS', 'MAX_CONCENTRATION', 'MAX_EC', 'MAX_SAR',
  'MESSAGES', 'UNITS', 'bandIndexFor', 'infiltrationFor', 'ladder', 'ratio', 'round',
  'solve', 'toMeq', 'toxicityFor'
]);
assert.deepEqual(plain(C.UNITS), ['meq', 'mg']);
assert.deepEqual(plain(C.EQUIVALENT_WEIGHTS), { na: 22.99, ca: 20.04, mg: 12.15 });
assert.equal(C.MAX_SAR, 40);
assert.equal(C.MAX_EC, 100);
assert.equal(C.round(2.005, 2), 2.01, 'half-up rounding');
assert.equal(C.round(0.125, 2), 0.13, 'half-up rounding');
assert.equal(C.round(5.63774, 4), 5.6377, 'four places');

// ---- The two hand-worked analyses of the published example.
const waterOne = solve(analysis('7.73', '2.32', '1.44', '1.15'));
assert.equal(waterOne.sar, 5.6377);
near(waterOne.sar, 5.64, 'the reference rounds this water to 5.64', 1e-3);
assert.equal(waterOne.divalentMeq, 3.76);
assert.equal(waterOne.halfDivalentMeq, 1.88);
assert.equal(waterOne.band, '3 \u2013 6');
assert.equal(waterOne.infiltrationLevel, 'Slight to moderate');
assert.equal(waterOne.toxicityLevel, 'Slight to moderate');
const waterTwo = solve(analysis('11.75', '0.93', '0.50', '1.50'));
assert.equal(waterTwo.sar, 13.8958);
near(waterTwo.sar, 13.9, 'the reference rounds this water to 13.90', 1e-3);
assert.equal(waterTwo.band, '12 \u2013 20');
assert.equal(waterTwo.toxicityLevel, 'Severe');

// ---- The ratio is sodium over the square root of half the divalent sum.
for (const [na, ca, mg] of [[1, 1, 1], [7.73, 2.32, 1.44], [0.01, 40, 5], [30, 3.5, 0.5], [3.3, 0.7, 0.9]]) {
  const answer = solve(analysis(na, ca, mg));
  near(answer.sar * Math.sqrt((ca + mg) / 2), na, 'the ratio inverts to sodium ' + na, 2e-4);
}

// ---- Milligrams are divided by the equivalent weights.
near(C.toMeq(100, 'mg', 'na'), 100 / 22.99, 'sodium equivalent weight');
near(C.toMeq(100, 'mg', 'na'), 100 * 0.0435, 'the published sodium factor', 1e-3);
near(C.toMeq(100, 'mg', 'ca'), 100 / 20.04, 'calcium equivalent weight');
near(C.toMeq(100, 'mg', 'ca'), 100 * 0.0499, 'the published calcium factor', 1e-3);
near(C.toMeq(100, 'mg', 'mg'), 100 / 12.15, 'magnesium equivalent weight');
near(C.toMeq(100, 'mg', 'mg'), 100 * 0.0823, 'the published magnesium factor', 1e-3);
assert.equal(C.toMeq(7.73, 'meq', 'na'), 7.73, 'meq/L passes through');
assert.equal(solve(analysis(150, 80, 24, 1.2, 'mg')).sar, 3.7773);
assert.equal(solve(analysis(150, 80, 24, 1.2, 'mg')).unit, 'mg');

// ---- Band edges: a ratio exactly on an edge is read from the higher band.
for (const [sar, index] of [[0, 0], [0.0001, 0], [2.9999, 0], [3, 1], [4.2, 1], [5.9999, 1],
  [6, 2], [11.99, 2], [12, 3], [19.9999, 3], [20, 4], [39.9999, 4], [40, 4]]) {
  assert.equal(C.bandIndexFor(sar), index, 'band for SAR ' + sar);
}
assert.deepEqual(plain(C.ladder()).map((row) => row.label),
  ['0 \u2013 3', '3 \u2013 6', '6 \u2013 12', '12 \u2013 20', '20 \u2013 40']);
assert.deepEqual(plain(C.ladder()).map((row) => [row.noneAbove, row.severeBelow]),
  [[0.7, 0.2], [1.2, 0.3], [1.9, 0.5], [2.9, 1.3], [5.0, 2.9]]);

// ---- The infiltration class reads SAR and ECw together, strictly above the
// upper threshold and inclusive at the lower one.
for (const band of C.BANDS) {
  const sar = band.lower + 0.5;
  assert.equal(C.infiltrationFor(sar, band.noneAbove + 0.001).level, 'None', 'above ' + band.label);
  assert.equal(C.infiltrationFor(sar, band.noneAbove).level, 'Slight to moderate', 'at the top of ' + band.label);
  assert.equal(C.infiltrationFor(sar, band.severeBelow).level, 'Slight to moderate', 'at the bottom of ' + band.label);
  assert.equal(C.infiltrationFor(sar, band.severeBelow - 0.001).level, 'Severe', 'below ' + band.label);
}
assert.equal(C.infiltrationFor(2, null), null, 'no ECw, no class');
assert.equal(C.infiltrationFor(2, 0).level, 'Severe', 'zero conductivity is severe');
assert.equal(C.infiltrationFor(39, 4.9).level, 'Slight to moderate', 'the top band has its own thresholds');
assert.equal(C.infiltrationFor(39, 5.1).level, 'None');

// ---- The sodium toxicity row of the same table.
assert.equal(C.toxicityFor(0), 'None');
assert.equal(C.toxicityFor(2.999), 'None');
assert.equal(C.toxicityFor(3), 'Slight to moderate');
assert.equal(C.toxicityFor(9), 'Slight to moderate');
assert.equal(C.toxicityFor(9.001), 'Severe');
assert.equal(C.toxicityFor(40), 'Severe');

// ---- An independent model of the whole page, written from the definitions.
const oracle = (na, ca, mg, ecw, unit) => {
  const weights = { na: 22.99, ca: 20.04, mg: 12.15 };
  const divisor = unit === 'mg' ? [weights.na, weights.ca, weights.mg] : [1, 1, 1];
  const naMeq = na / divisor[0];
  const caMeq = ca / divisor[1];
  const mgMeq = mg / divisor[2];
  const sar = Math.round(naMeq / Math.sqrt((caMeq + mgMeq) / 2) * 1e4) / 1e4;
  const rows = [[0, 0.7, 0.2], [3, 1.2, 0.3], [6, 1.9, 0.5], [12, 2.9, 1.3], [20, 5.0, 2.9]];
  let row = rows[0];
  for (const candidate of rows) if (sar >= candidate[0]) row = candidate;
  let level = null;
  if (ecw !== null) {
    if (ecw > row[1]) level = 'None';
    else if (ecw >= row[2]) level = 'Slight to moderate';
    else level = 'Severe';
  }
  const toxicity = sar < 3 ? 'None' : (sar <= 9 ? 'Slight to moderate' : 'Severe');
  return { sar, level, toxicity, band: rows.indexOf(row) };
};
let seed = 20261217;
const rand = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
let swept = 0;
for (let trial = 0; trial < 260; trial += 1) {
  const unit = rand() < 0.35 ? 'mg' : 'meq';
  const na = Number((rand() * (unit === 'mg' ? 900 : 60)).toFixed(3));
  const ca = Number((rand() * (unit === 'mg' ? 400 : 25)).toFixed(3));
  const mg = Number((rand() * (unit === 'mg' ? 150 : 10)).toFixed(3));
  if (ca + mg === 0) continue;
  const ecw = rand() < 0.25 ? null : Number((rand() * 6).toFixed(2));
  const expected = oracle(na, ca, mg, ecw, unit);
  if (expected.sar > 40) {
    const refused = failure(analysis(na, ca, mg, ecw === null ? '' : ecw, unit));
    assert.ok(/^A sodium adsorption ratio of /.test(refused || ''), 'above forty is refused ' + trial);
    continue;
  }
  const answer = solve(analysis(na, ca, mg, ecw === null ? '' : ecw, unit));
  assert.equal(answer.sar, expected.sar, 'SAR ' + trial);
  assert.equal(answer.bandIndex, expected.band, 'band ' + trial);
  assert.equal(answer.infiltrationLevel, expected.level, 'infiltration ' + trial);
  assert.equal(answer.toxicityLevel, expected.toxicity, 'toxicity ' + trial);
  assert.ok(answer.sar >= 0 && answer.sar <= 40, 'the ratio stays in the table');
  swept += 1;
}
assert.ok(swept > 220, 'the sweep ran (' + swept + ' cases)');

// ---- More sodium raises the ratio, more calcium lowers it, and at a fixed
// ratio less salt never makes the restriction milder.
const base = solve(analysis(5, 3, 1));
assert.ok(solve(analysis(6, 3, 1)).sar > base.sar, 'more sodium raises the ratio');
assert.ok(solve(analysis(5, 4, 1)).sar < base.sar, 'more calcium lowers it');
assert.ok(solve(analysis(5, 3, 2)).sar < base.sar, 'more magnesium lowers it');
let previous = 'Severe';
for (const ecw of [0.1, 0.5, 0.9, 1.5, 3, 6]) {
  const level = solve(analysis(5, 3, 1, ecw)).infiltrationLevel;
  const order = ['Severe', 'Slight to moderate', 'None'];
  assert.ok(order.indexOf(level) >= order.indexOf(previous), 'raising ECw never worsens the class at ' + ecw);
  previous = level;
}

// ---- Zero sodium is a valid, harmless analysis.
const zero = solve(analysis(0, 2, 1, 0.5));
assert.equal(zero.sar, 0);
assert.equal(zero.band, '0 \u2013 3');
assert.equal(zero.toxicityLevel, 'None');

// ---- Refusals.
assert.equal(failure(analysis('', 2, 1, 1)),
  'Sodium must be a number from 0 to 20,000 in the unit you chose.');
assert.equal(failure(analysis('75 mg/L', 2, 1, 1)),
  'Sodium must be a number from 0 to 20,000 in the unit you chose.');
assert.equal(failure(analysis('ten', 2, 1, 1)),
  'Sodium must be a number from 0 to 20,000 in the unit you chose.');
assert.equal(failure(analysis(5, '-2', 1, 1)),
  'Calcium must be a number from 0 to 20,000 in the unit you chose.');
assert.equal(failure(analysis(5, '2', '20001', 1)),
  'Magnesium must be a number from 0 to 20,000 in the unit you chose.');
assert.equal(failure(analysis(5, '0', '0', 1)),
  'Enter calcium or magnesium above zero: the ratio divides by their sum.');
assert.equal(failure(analysis(5, 2, 1, 1, 'mol')),
  'Choose meq/L or mg/L for the cation concentrations.');
assert.equal(failure(analysis(5, 2, 1, 'high')),
  'ECw must be a number from 0 to 100 dS/m, or left blank.');
assert.equal(failure(analysis(5, 2, 1, '-0.5')),
  'ECw must be a number from 0 to 100 dS/m, or left blank.');
assert.equal(failure(analysis(5, 2, 1, '150')),
  'ECw must be a number from 0 to 100 dS/m, or left blank.');
assert.equal(failure(analysis(40.5, 2, 0, 5)),
  'A sodium adsorption ratio of 40.5 is above 40, the highest band in the guideline table; ' +
  'dilute or blend the sample before classifying it.');
assert.equal(failure(analysis(20000, 0.01, 0, 5)).includes('above 40'), true, 'a huge ratio is refused');
assert.equal(solve(analysis(40, 2, 0, 5)).sar, 40, 'exactly forty is accepted');
assert.equal(solve(analysis(2000, 20000, 20000)).sar, 14.1421, 'the concentration ceiling is accepted');

// ---- The catalog record and its cases.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const matches = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(matches.length, 1, 'slug must exist exactly once');
const entry = matches[0];
assert.equal(entry.name, 'Sodium Adsorption Ratio (SAR) Calculator');
assert.equal(entry.category, 'Environment');
assert.equal(entry.subcategory, 'Analysis & validation');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.reviewedAt, null);
assert.equal(entry.listed, true);
assert.equal(entry.legacyCategory, null);
assert.equal(new Set(entry.tags).size, entry.tags.length, 'duplicate tags');
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'duplicate aliases');
assert.ok(entry.guidance.length > 180 && entry.guidance.length < 520, 'guidance stays a banner');
assert.ok(entry.method.length > 900, 'method must document the model and its limits');
assert.ok(/SAR = Na \/ sqrt\(\(Ca \+ Mg\) \/ 2\)/.test(entry.method), 'the ratio is stated');
assert.ok(/ECw/.test(entry.method), 'the conductivity is named');
assert.ok(/adjusted/.test(entry.method), 'the adjusted ratio is out of scope');
assert.equal(entry.sources.length, 2);
assert.ok(entry.sources.every((source) => /^https:\/\//.test(source.url)), 'https sources');
assert.ok(entry.sources.some((source) => /caes\.uga\.edu/.test(source.url)), 'the extension bulletin is cited');
assert.ok(entry.sources.some((source) => /fao\.org/.test(source.url)), 'the FAO guideline is cited');
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'golden').length, 13);
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'validation').length, 11);

for (const testCase of entry.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const answer = solve(testCase.input);
  for (const [field, expected] of Object.entries(testCase.expected)) {
    assert.equal(answer[field], expected, testCase.name + ' ' + field);
  }
}

// ---- Catalog totals and the Environment count.
assert.equal(catalog.tools.length, 3161, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2899, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Environment').length, 84,
  'Environment count');

// ---- The new name and aliases belong to no other tool.
const others = new Map();
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  for (const value of [tool.name, ...(tool.aliases || [])]) {
    others.set(value.toLowerCase(), tool.slug);
  }
}
for (const value of [entry.name, ...entry.aliases]) {
  assert.ok(!others.has(value.toLowerCase()), 'name or alias already used: ' + value);
}

// ---- The page contract.
assert.match(html, /<html lang="en">/, 'language');
assert.match(html, /name="viewport"/, 'viewport');
assert.match(html, /\/assets\/style\.css/, 'shared stylesheet');
assert.match(html, /<main>/, 'main landmark');
assert.match(html, /<h1>Sodium Adsorption Ratio \(SAR\) Calculator<\/h1>/, 'page heading');
assert.match(html, /id="sar-err" role="alert" aria-live="polite"/, 'live error region');
assert.match(html, /id="sar-out" hidden aria-live="polite"/, 'live result region');
assert.ok(!/https?:\/\//.test(html), 'no third-party reference on the page');
assert.ok(!/eval\(|new Function/.test(html), 'no eval');
assert.ok(!/\son(?:click|change|input|submit|load|error|focus|blur|reset)\s*=/i.test(html),
  'no inline event handlers');
assert.match(html, /@media \(max-width:640px\)/, 'the layout adapts on a tablet');
assert.match(html, /@media \(max-width:420px\)/, 'the layout stacks on a phone');
assert.match(html, /min-height:44px/, 'touch targets');
for (const id of ['sar-form', 'sodium', 'calcium', 'magnesium', 'unit', 'ecw', 'sar-err',
  'sar-out', 'sar-big', 'sar-sub', 'sar-facts', 'sar-band-body', 'sar-bands',
  'sar-run', 'sar-example', 'sar-clear']) {
  assert.match(html, new RegExp('id="' + id + '"'), 'missing control ' + id);
}
assert.match(html, /<button type="submit" id="sar-run">Calculate SAR<\/button>/, 'submit button');
assert.match(html, /<option value="meq" selected>meq\/L \(milliequivalents\)<\/option>/, 'meq option');
assert.match(html, /<option value="mg">mg\/L \(milligrams\)<\/option>/, 'mg option');
assert.match(html, /var EXAMPLE = \{ sodium: "7\.73"/, 'the sample analysis ships with the page');
assert.match(html, /SAR = Na \/ sqrt\(\(Ca \+ Mg\) \/ 2\)/, 'the formula is on the page');
assert.match(html, /20&ndash;40/, 'the top band is named');
assert.match(html, /Infiltration restriction by SAR band and ECw/, 'the table has a caption');
assert.ok(!/[^\x00-\x7e]/.test(html), 'the page source is ASCII');

console.log('sodium adsorption ratio calculator: ok');
