/* Sandpaper grit conversion: the published two-scale table, nearest-grade
 * matching in both directions, the bracket grades either side, the 27 catalog
 * cases and the page contract.
 *
 * The expected numbers come from an independent implementation in this file,
 * with its own table literal and its own nearest/bracket search, not from the
 * page's helpers. The values are the average particle diameters published on
 * the Klingspor grit-system chart, cross-checked against the Coated Abrasive
 * Fabricators Association chart (which also publishes CAMI 280 at 44 um).
 */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'sandpaper-grit-converter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* sandpaper-grit-core:start */';
const endMarker = '/* sandpaper-grit-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = GritCore;', sandbox);
const C = sandbox.module.exports;

// ---- Independent table: [micrometres, CAMI, FEPA P].
const PUBLISHED = [
  [740, null, 'P24'], [715, '24', null],
  [638, '30', null], [622, null, 'P30'],
  [535, '36', null], [524, null, 'P36'],
  [428, '40', null], [412, null, 'P40'],
  [351, '50', null], [326, null, 'P50'],
  [268, '60', null], [260, null, 'P60'],
  [197, null, 'P80'], [192, '80', null],
  [156, null, 'P100'], [141, '100', null],
  [127, null, 'P120'], [116, '120', null],
  [97, null, 'P150'], [93, '150', null],
  [78, '180', 'P180'],
  [66, '220', null], [65, null, 'P220'],
  [58.5, null, 'P240'], [53.5, '240', null],
  [52.5, null, 'P280'], [46.2, null, 'P320'],
  [44, '280', null], [40.5, null, 'P360'],
  [36, '320', null], [35, null, 'P400'],
  [30.2, null, 'P500'], [28.8, '360', null],
  [25.75, null, 'P600'], [23.6, '400', null],
  [21.8, null, 'P800'], [19.7, '500', null],
  [18.3, null, 'P1000'], [16, '600', null],
  [15.3, null, 'P1200'],
  [12.3, '800', 'P1500'],
  [9.5, '1000', 'P2000']
];

const roundTo = (value, places) => {
  const factor = 10 ** places;
  return Math.round(value * factor + 1e-9) / factor;
};
const scaleKey = (scale) => (scale === 'cami' ? 1 : 2);
const graded = (scale) => PUBLISHED.filter((row) => row[scaleKey(scale)] !== null);
const oracleNearest = (scale, um) => {
  let best = graded(scale)[0];
  for (const row of graded(scale)) {
    if (Math.abs(row[0] - um) < Math.abs(best[0] - um)) best = row;
  }
  return best;
};
const oracleBracket = (scale, um) => {
  let coarser = null;
  let finer = null;
  for (const row of graded(scale)) {
    if (row[0] >= um && (coarser === null || row[0] < coarser[0])) coarser = row;
    if (row[0] <= um && (finer === null || row[0] > finer[0])) finer = row;
  }
  return { coarser, finer };
};
const label = (scale, row) => (scale === 'cami' ? row[1] : row[2]);
const closeTo = (got, expected, labelText) => {
  assert.ok(typeof got === 'number' && Math.abs(got - expected) <= 1e-9,
    labelText + ': got ' + got + ', expected ' + expected);
};
const failure = (fn) => {
  try { fn(); } catch (error) { return error.message; }
  return null;
};
const run = (input) => C.lookup(input);

// ---- Table shape and internal consistency.
assert.equal(C.rows.length, 42, 'the table has 42 rows');
assert.equal(C.rows.length, PUBLISHED.length, 'the oracle and the page agree on the row count');
for (let i = 1; i < C.rows.length; i++) {
  assert.ok(C.rows[i].um < C.rows[i - 1].um, 'particle sizes descend at row ' + i);
}
assert.equal(new Set(C.rows.map((row) => row.cami).filter(Boolean)).size, 21, '21 CAMI grades');
assert.equal(new Set(C.rows.map((row) => row.fepa).filter(Boolean)).size, 24, '24 FEPA grades');
assert.equal(C.rows.filter((row) => row.cami && row.fepa).length, 3, 'three shared rows');
for (const row of C.rows) {
  assert.ok(row.cami !== null || row.fepa !== null, 'every row names at least one grade');
  closeTo(row.inch, roundTo(row.um / 25400, 5), 'inch of ' + row.um + ' um');
}
assert.equal(C.umPerIn, 25400, 'an inch is 25,400 micrometres');

// ---- Every published grade resolves to the oracle's neighbour.
for (const scale of ['cami', 'fepa']) {
  for (const row of graded(scale)) {
    const um = row[0];
    const other = scale === 'cami' ? 'fepa' : 'cami';
    const expectedNear = oracleNearest(other, um);
    const expectedBracket = oracleBracket(other, um);
    const result = run({ scale, grade: String(row[scaleKey(scale)]) });
    assert.equal(result.um, um, scale + ' ' + row[scaleKey(scale)] + ': own size');
    assert.equal(result.cami, row[1], scale + ' ' + row[1] + ': CAMI cell');
    assert.equal(result.fepa, row[2], scale + ' ' + row[1] + ': FEPA cell');
    const nearKey = other === 'cami' ? 'nearestCami' : 'nearestFepa';
    const nearUmKey = other === 'cami' ? 'nearestCamiUm' : 'nearestFepaUm';
    const nearDeltaKey = other === 'cami' ? 'nearestCamiDelta' : 'nearestFepaDelta';
    assert.equal(result[nearKey], label(other, expectedNear), scale + ' ' + row[1] + ': nearest');
    assert.equal(result[nearUmKey], expectedNear[0], scale + ' ' + row[1] + ': nearest size');
    closeTo(result[nearDeltaKey], roundTo(expectedNear[0] - um, 2), scale + ' ' + row[1] + ': delta');
    const coarserKey = other === 'cami' ? 'camiCoarser' : 'fepaCoarser';
    const coarserUmKey = other === 'cami' ? 'camiCoarserUm' : 'fepaCoarserUm';
    const finerKey = other === 'cami' ? 'camiFiner' : 'fepaFiner';
    const finerUmKey = other === 'cami' ? 'camiFinerUm' : 'fepaFinerUm';
    assert.equal(result[coarserKey], expectedBracket.coarser ? label(other, expectedBracket.coarser) : null,
      scale + ' ' + row[1] + ': bracket above');
    assert.equal(result[finerKey], expectedBracket.finer ? label(other, expectedBracket.finer) : null,
      scale + ' ' + row[1] + ': bracket below');
    if (expectedBracket.coarser) assert.equal(result[coarserUmKey], expectedBracket.coarser[0]);
    if (expectedBracket.finer) assert.equal(result[finerUmKey], expectedBracket.finer[0]);
    assert.equal(result.exact, !!(row[1] && row[2]), scale + ' ' + row[1] + ': shared row');
  }
}

// ---- A deterministic sweep of measured particle sizes.
let seed = 20261217;
const nextRandom = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
for (let i = 0; i < 60; i++) {
  const um = roundTo(9.5 + nextRandom() * 730.5, 1);
  const result = run({ scale: 'micron', grade: String(um) });
  const cami = oracleNearest('cami', um);
  const fepa = oracleNearest('fepa', um);
  assert.equal(result.nearestCami, cami[1], 'sweep ' + um + ' um: CAMI');
  assert.equal(result.nearestFepa, fepa[2], 'sweep ' + um + ' um: FEPA');
  assert.equal(result.nearestCamiUm, cami[0], 'sweep ' + um + ' um: CAMI size');
  assert.equal(result.nearestFepaUm, fepa[0], 'sweep ' + um + ' um: FEPA size');
  assert.equal(result.cami, null, 'sweep ' + um + ' um: no entered CAMI grade');
  assert.equal(result.fepa, null, 'sweep ' + um + ' um: no entered FEPA grade');
}

// ---- Anchors that a coarse reader of the chart gets wrong.
assert.equal(run({ scale: 'cami', grade: '180' }).headline, 'CAMI 180 = P180');
assert.equal(run({ scale: 'cami', grade: '1000' }).headline, 'CAMI 1000 = P2000');
assert.equal(run({ scale: 'cami', grade: '800' }).headline, 'CAMI 800 = P1500');
assert.equal(run({ scale: 'cami', grade: '400' }).nearestFepa, 'P800', 'CAMI 400 is nearer P800 than P400');
assert.equal(run({ scale: 'cami', grade: '600' }).nearestFepa, 'P1200', 'CAMI 600 is nearer P1200');
assert.equal(run({ scale: 'cami', grade: '100' }).nearestFepa, 'P120', 'CAMI 100 falls nearest P120');
assert.equal(run({ scale: 'cami', grade: '100' }).fepaCoarser, 'P100', 'CAMI 100 is bracketed by P100 above');
assert.equal(run({ scale: 'fepa', grade: 'P400' }).nearestCami, '320', 'P400 is nearer CAMI 320');
assert.equal(run({ scale: 'fepa', grade: 'P100' }).nearestCami, '100', 'P100 is nearer CAMI 100');
assert.equal(run({ scale: 'fepa', grade: 'P24' }).nearestCami, '24', 'P24 pairs with CAMI 24');
assert.equal(run({ scale: 'micron', grade: '35' }).inch, 0.00138, '35 um in inches');

// ---- Input forms that name the same grade.
for (const grade of ['220', 'cami 220', 'CAMI 220', '220 grit', '#220', 'cami220']) {
  assert.equal(run({ scale: 'cami', grade }).cami, '220', 'CAMI form: ' + grade);
}
for (const grade of ['P120', 'p120', '120', 'fepa p120', 'P 120', 'P120 grit']) {
  assert.equal(run({ scale: 'fepa', grade }).fepa, 'P120', 'FEPA form: ' + grade);
}
for (const grade of ['35', '35 um', '35 \u00b5m', '35 microns', '35 micrometres']) {
  assert.equal(run({ scale: 'micron', grade }).um, 35, 'micron form: ' + grade);
}
assert.equal(run({ scale: 'micron', grade: '58,5' }).nearestFepa, 'P240', 'a decimal comma reads as a point');

// ---- Refusals.
const refusals = [
  [{ scale: 'cami', grade: '' }, 'Enter a CAMI grit number, such as 220.'],
  [{ scale: 'cami', grade: '260' }, 'CAMI grades on this chart are 24, 30, 36, 40, 50, 60, 80, 100, 120, 150, 180, 220, 240, 280, 320, 360, 400, 500, 600, 800 and 1000.'],
  [{ scale: 'cami', grade: 'CAMIx' }, 'A CAMI grit is a whole number, such as 80, 220 or 400.'],
  [{ scale: 'cami', grade: '2.5' }, 'A CAMI grit is a whole number, such as 80, 220 or 400.'],
  [{ scale: 'fepa', grade: '' }, 'Enter a FEPA P grade, such as P220.'],
  [{ scale: 'fepa', grade: 'P2500' }, 'FEPA P grades on this chart run from P24 to P2000: P24, P30, P36, P40, P50, P60, P80, P100, P120, P150, P180, P220, P240, P280, P320, P360, P400, P500, P600, P800, P1000, P1200, P1500 and P2000.'],
  [{ scale: 'fepa', grade: 'Pabc' }, 'A FEPA P grade is a number with a P, such as P220.'],
  [{ scale: 'fepa', grade: 'x120' }, 'A FEPA P grade is a number with a P, such as P220.'],
  [{ scale: 'micron', grade: '' }, 'Enter an average particle size in micrometres.'],
  [{ scale: 'micron', grade: 'abc' }, 'Enter the particle size as a number of micrometres, such as 35 or 58.5.'],
  [{ scale: 'micron', grade: '0' }, 'The particle size must be greater than zero.'],
  [{ scale: 'micron', grade: '-5' }, 'Enter the particle size as a number of micrometres, such as 35 or 58.5.'],
  [{ scale: 'micron', grade: '5000' }, 'The chart covers 9.5 \u00b5m (P2000) to 740 \u00b5m (P24).'],
  [{ scale: 'grit', grade: '220' }, 'Choose CAMI, FEPA P or micrometres.']
];
for (const [input, message] of refusals) {
  assert.equal(failure(() => run(input)), message, 'refusal: ' + JSON.stringify(input));
}

// ---- Catalog record and published cases.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'the catalog carries the tool');
assert.equal(record.name, 'Sandpaper Grit Converter');
assert.equal(record.category, 'Converters');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.ok(typeof record.method === 'string' && record.method.length > 600, 'the method is a plain string');
assert.ok(record.method.includes('42 rows'), 'the method states the table size');
assert.equal(record.sources.length, 2, 'two sources');
assert.match(record.sources[0].url, /^https:\/\/klingspor\.com\/coated-abrasives-grid$/, 'the Klingspor chart is cited');
assert.match(record.sources[1].url, /^https:\/\/cafa-info\.org\/page\/GritComparisonCharts$/, 'the CAFA chart is cited');
assert.equal(record.testCases.length, 27, 'catalog cases');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'golden').length, 6, 'six golden cases');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'boundary').length, 8, 'eight boundary cases');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'validation').length, 13, 'thirteen validation cases');

assert.equal(catalog.tools.length, 3047, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2785, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Converters').length, 78, 'Converters count');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');

for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const names = [tool.slug, tool.name, ...(tool.aliases || [])].map((value) => value.toLowerCase());
  for (const value of [record.slug, record.name, ...record.aliases]) {
    assert.ok(!names.includes(value.toLowerCase()), '"' + value + '" collides with ' + tool.slug);
  }
  const tagOverlap = (tool.tags || []).filter((tag) => (record.tags || []).includes(tag));
  assert.ok(tagOverlap.length < record.tags.length, 'every tag is not borrowed from ' + tool.slug);
}

// ---- Every published catalog case replays through the shipped core.
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(() => run(testCase.input)), testCase.expected.error, testCase.name);
    continue;
  }
  const result = run(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    assert.deepEqual(result[key], expected, testCase.name + ': ' + key);
  }
}

// ---- Page contract.
assert.match(html, /<title>Sandpaper Grit Converter &mdash; Virtual Tools<\/title>/);
assert.match(html, /<h1>Sandpaper Grit Converter<\/h1>/);
assert.match(html, /<form id="sandpaper-form" novalidate>/);
assert.match(html, /<select id="scale">/);
assert.match(html, /<input id="grade" type="text" inputmode="decimal"/);
assert.match(html, /<button type="submit">Convert<\/button>/);
assert.match(html, /<button type="button" class="secondary" id="reset">Reset<\/button>/);
assert.match(html, /<div class="out" id="out" aria-live="polite" aria-atomic="true">/);
assert.match(html, /<dl class="facts" id="facts"><\/dl>/);
assert.match(html, /<table class="ref" id="grit-table">/);
assert.match(html, /role="alert" aria-live="polite"/);
assert.ok(!/class="back"/.test(html), 'the shell injects the breadcrumb, not the page');
assert.ok(!/https?:\/\//.test(html), 'the page loads nothing from another origin and links nowhere');
assert.ok(!/\son[a-z]+=/.test(html), 'no inline event handler attributes');

console.log('sandpaper grit converter: all checks passed');
