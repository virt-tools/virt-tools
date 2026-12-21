/* O-ring size cross-reference: the AS568 cross-section series and dash ranges,
   the published inside diameter, cross-section and tolerances, the reverse
   measurement lookup, refusals, the catalog record and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'o-ring-size-cross-reference';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* o-ring-size-core:start */';
const endMarker = '/* o-ring-size-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = ORingSizeCore;', sandbox);
const C = sandbox.module.exports;

const failure = (fn) => {
  try { fn(); } catch (error) { return error.message; }
  return null;
};
const run = (input) => C.calculate(input);
const decode = (dash) => run({ direction: 'dash', dash });
const measured = (inside, section, unit, allowance) => run({
  direction: 'measure', inside, section, unit: unit || 'in', allowance: allowance === undefined ? '' : allowance,
});

// ---- The published table: every size, once, in the right series.
assert.equal(C.total(), 369, 'AS568F lists 349 general-purpose and 20 boss sizes');
const counts = { 0: 50, 1: 77, 2: 84, 3: 87, 4: 51, 9: 20 };
const range = { 0: [1, 50], 1: [102, 178], 2: [201, 284], 3: [309, 395], 4: [425, 475], 9: [901, 932] };
const seriesMeta = Array.from(C.series(), (item) => item.key);
assert.deepEqual(seriesMeta, ['0', '1', '2', '3', '4', '9']);
C.series().forEach((item) => {
  assert.equal(item.label, item.key + 'xx');
  assert.ok(item.cord.length > 8, 'series cord ' + item.key);
  assert.ok(item.range.startsWith('-'), 'series range ' + item.key);
});
let total = 0;
Object.keys(counts).forEach((key) => {
  const list = C.sizes(key);
  total += list.length;
  assert.equal(list.length, counts[key], 'series ' + key + ' size count');
  assert.equal(list[0].dashNumber, range[key][0], 'series ' + key + ' first dash');
  assert.equal(list[list.length - 1].dashNumber, range[key][1], 'series ' + key + ' last dash');
  for (let i = 1; i < list.length; i++) {
    assert.ok(Number(list[i].insideIn) > Number(list[i - 1].insideIn), 'IDs climb inside series ' + key);
    assert.ok(Number(list[i].dashNumber) > Number(list[i - 1].dashNumber), 'dash numbers climb inside series ' + key);
  }
  list.forEach((item) => {
    const od = Number((Number(item.insideIn) + 2 * Number(item.sectionIn)).toFixed(3));
    assert.equal(Number(item.odIn), od, 'OD is ID plus twice the CS at ' + item.dash);
    assert.equal(item.insideTol[0], '±');
    assert.equal(item.sectionTol[0], '±');
  });
});
assert.equal(total, 369, 'every size is in exactly one series');
const sections = (key) => Array.from(new Set(Array.from(C.sizes(key), (item) => item.sectionIn)));
assert.deepEqual(sections('4'), ['0.275']);
assert.deepEqual(sections('3'), ['0.210']);
assert.deepEqual(sections('2'), ['0.139']);
assert.deepEqual(sections('1'), ['0.103']);
// The 0xx series carries the three miniature sections before the 0.070 in cord.
assert.deepEqual(Array.from(C.sizes('0')).slice(0, 4).map((item) => item.sectionIn), ['0.040', '0.050', '0.060', '0.070']);
// The 9xx boss series has gaps and varying sections, so its dashes are listed explicitly.
assert.deepEqual(Array.from(C.sizes('9'), (item) => item.dashNumber),
  [901, 902, 903, 904, 905, 906, 907, 908, 909, 910, 911, 912, 913, 914, 916, 918, 920, 924, 928, 932]);

// ---- 47 sizes pinned straight from the published charts.
const SAMPLE = [
  [1, '0.029', '0.004', '0.040', '0.003', '0.74', '1.02'],
  [2, '0.042', '0.004', '0.050', '0.003', '1.07', '1.27'],
  [3, '0.056', '0.004', '0.060', '0.003', '1.42', '1.52'],
  [4, '0.070', '0.005', '0.070', '0.003', '1.78', '1.78'],
  [5, '0.101', '0.005', '0.070', '0.003', '2.57', '1.78'],
  [10, '0.239', '0.005', '0.070', '0.003', '6.07', '1.78'],
  [14, '0.489', '0.005', '0.070', '0.003', '12.42', '1.78'],
  [22, '0.989', '0.010', '0.070', '0.003', '25.12', '1.78'],
  [29, '1.489', '0.013', '0.070', '0.003', '37.82', '1.78'],
  [33, '1.989', '0.018', '0.070', '0.003', '50.52', '1.78'],
  [41, '2.989', '0.024', '0.070', '0.003', '75.92', '1.78'],
  [45, '3.989', '0.027', '0.070', '0.003', '101.32', '1.78'],
  [49, '4.989', '0.037', '0.070', '0.003', '126.72', '1.78'],
  [50, '5.239', '0.037', '0.070', '0.003', '133.07', '1.78'],
  [102, '0.049', '0.005', '0.103', '0.003', '1.24', '2.62'],
  [105, '0.143', '0.005', '0.103', '0.003', '3.63', '2.62'],
  [110, '0.362', '0.005', '0.103', '0.003', '9.19', '2.62'],
  [120, '0.987', '0.010', '0.103', '0.003', '25.07', '2.62'],
  [130, '1.612', '0.015', '0.103', '0.003', '40.94', '2.62'],
  [140, '2.237', '0.017', '0.103', '0.003', '56.82', '2.62'],
  [150, '2.862', '0.022', '0.103', '0.003', '72.69', '2.62'],
  [160, '5.237', '0.035', '0.103', '0.003', '133.02', '2.62'],
  [170, '7.737', '0.045', '0.103', '0.003', '196.52', '2.62'],
  [178, '9.737', '0.055', '0.103', '0.003', '247.32', '2.62'],
  [201, '0.171', '0.005', '0.139', '0.004', '4.34', '3.53'],
  [210, '0.734', '0.010', '0.139', '0.004', '18.64', '3.53'],
  [214, '0.984', '0.010', '0.139', '0.004', '24.99', '3.53'],
  [220, '1.359', '0.012', '0.139', '0.004', '34.52', '3.53'],
  [230, '2.484', '0.020', '0.139', '0.004', '63.09', '3.53'],
  [240, '3.734', '0.028', '0.139', '0.004', '94.84', '3.53'],
  [250, '4.984', '0.035', '0.139', '0.004', '126.59', '3.53'],
  [260, '6.484', '0.040', '0.139', '0.004', '164.69', '3.53'],
  [270, '8.984', '0.050', '0.139', '0.004', '228.19', '3.53'],
  [284, '17.955', '0.085', '0.139', '0.004', '456.06', '3.53'],
  [309, '0.412', '0.005', '0.210', '0.005', '10.46', '5.33'],
  [320, '1.100', '0.012', '0.210', '0.005', '27.94', '5.33'],
  [340, '3.350', '0.024', '0.210', '0.005', '85.09', '5.33'],
  [360, '5.850', '0.037', '0.210', '0.005', '148.59', '5.33'],
  [380, '11.475', '0.065', '0.210', '0.005', '291.46', '5.33'],
  [395, '25.940', '0.120', '0.210', '0.005', '658.88', '5.33'],
  [425, '4.475', '0.033', '0.275', '0.006', '113.66', '6.99'],
  [450, '10.475', '0.060', '0.275', '0.006', '266.06', '6.99'],
  [475, '25.940', '0.120', '0.275', '0.006', '658.88', '6.99'],
  [901, '0.185', '0.005', '0.056', '0.003', '4.70', '1.42'],
  [910, '0.755', '0.009', '0.097', '0.003', '19.18', '2.46'],
  [920, '1.475', '0.014', '0.118', '0.004', '37.47', '3.00'],
  [932, '2.337', '0.018', '0.118', '0.004', '59.36', '3.00']
];
SAMPLE.forEach(([dash, id, idTol, cs, csTol, idMm, csMm]) => {
  const result = decode(String(dash));
  assert.equal(result.label, 'AS568-' + String(dash).padStart(3, '0'), 'label for ' + dash);
  assert.equal(result.insideIn, id, 'ID at ' + dash);
  assert.equal(result.insideTol, '±' + idTol, 'ID tolerance at ' + dash);
  assert.equal(result.sectionIn, cs, 'CS at ' + dash);
  assert.equal(result.sectionTol, '±' + csTol, 'CS tolerance at ' + dash);
  assert.equal(result.insideMm, idMm, 'ID in mm at ' + dash);
  assert.equal(result.sectionMm, csMm, 'CS in mm at ' + dash);
});

// ---- The prefix forms all name the same ring.
for (const form of ['214', '-214', 'AS568-214', 'as568-214', '2-214', ' AS568 214 ']) {
  const result = decode(form);
  assert.equal(result.label, 'AS568-214', 'prefix form ' + form);
  assert.equal(result.insideIn, '0.984', 'inside diameter from ' + form);
}
assert.ok(decode('2-214').warnings.some((w) => w.indexOf('2-214 form is a manufacturer') > -1), 'the Parker form is explained');
assert.ok(decode('001').warnings.some((w) => w.indexOf('-001 to -003 are the miniature sizes') > -1), 'miniature note');
assert.ok(decode('901').warnings.some((w) => w.indexOf('9xx rings are boss seals') > -1), 'boss seal note');

// ---- Neighbours stay inside the series and stop at its ends.
assert.deepEqual(Array.from(decode('214').neighbours, (n) => n.label), ['AS568-213', 'AS568-215']);
assert.deepEqual(Array.from(decode('201').neighbours, (n) => n.label), ['AS568-202']);
assert.deepEqual(Array.from(decode('284').neighbours, (n) => n.label), ['AS568-283']);
assert.deepEqual(Array.from(decode('901').neighbours, (n) => n.label), ['AS568-902']);
assert.equal(decode('214').odIn, '1.262', 'reference OD');

// ---- Refusals: gaps between series, missing boss sizes, malformed input.
assert.equal(failure(() => decode('')), 'Enter a dash number such as 214, -214 or AS568-214.');
assert.equal(failure(() => decode('0')), 'Dash numbers start at -001; there is no -000 size.');
assert.equal(failure(() => decode('051')),
  'There is no AS568-051: the 0xx series runs -001 to -050 and the 1xx series starts at -102.');
assert.equal(failure(() => decode('101')),
  'There is no AS568-101: the 0xx series runs -001 to -050 and the 1xx series starts at -102.');
assert.equal(failure(() => decode('179')),
  'There is no AS568-179: the 1xx series runs -102 to -178 and the 2xx series starts at -201.');
assert.equal(failure(() => decode('300')),
  'There is no AS568-300: the 2xx series runs -201 to -284 and the 3xx series starts at -309.');
assert.equal(failure(() => decode('400')),
  'There is no AS568-400: the 3xx series ends at -395 and the 4xx series starts at -425.');
assert.equal(failure(() => decode('476')),
  'There is no AS568-476: the 4xx series ends at -475 and the 9xx boss series starts at -901.');
assert.equal(failure(() => decode('915')),
  'There is no AS568-915 in the 9xx boss series; those sizes run -901 to -932, with gaps at -915, -917, -919, -921 to -923 and -925 to -931.');
assert.equal(failure(() => decode('214a')),
  'A dash number is one to three digits, such as 010, 214 or 932. The prefix forms -214, AS568-214 and 2-214 are accepted too.');
assert.equal(failure(() => decode('2140')),
  'A dash number is one to three digits, such as 010, 214 or 932. The prefix forms -214, AS568-214 and 2-214 are accepted too.');

// ---- The measured-size direction matches on both dimensions.
const exact = measured('0.984', '0.139', 'in');
assert.equal(exact.summary, '1 size fits within 0.010 in');
assert.equal(exact.matches.length, 1);
assert.equal(exact.matches[0].dash, 'AS568-214');
assert.equal(exact.matches[0].delta, 'exact');
assert.equal(exact.matches[0].size, '0.984 × 0.139 in');
assert.equal(exact.matches[0].metric, '24.99 × 3.53 mm');

const metric = measured('25.0', '3.53', 'mm');
assert.equal(metric.summary, '1 size fits within 0.25 mm');
assert.equal(metric.matches[0].dash, 'AS568-214');
assert.equal(metric.headline, '25.00 × 3.53 mm');

const miss = measured('1.5', '0.139', 'in');
assert.equal(miss.summary, 'No size within 0.010 in');
assert.equal(miss.matches.length, 3);
assert.equal(miss.matches[0].dash, 'AS568-222');
assert.equal(miss.matches[0].delta, '±0.016 in');
assert.ok(miss.warnings.some((w) => w.indexOf('No size is within 0.010 in') === 0), 'closest warning');

const two = measured('1.1935', '0.210', 'in', '0.032');
assert.equal(two.matches.length, 2, 'two sizes inside the allowance');
assert.deepEqual(Array.from(two.matches, (m) => m.dash).sort(), ['AS568-321', 'AS568-322']);
assert.ok(two.warnings.some((w) => w.indexOf('2 sizes fit') === 0), 'ambiguity warning');

const bossMix = measured('0.9525', '0.139', 'in', '0.035');
assert.equal(bossMix.matches.length, 4, 'boss seals enter the candidate list');
assert.ok(bossMix.warnings.some((w) => w.indexOf('Some matches are 9xx boss seals') === 0), 'boss seal warning');

const tight = measured('0.239', '0.070', 'in', '0.002');
assert.equal(tight.summary, '1 size fits within 0.002 in');
assert.equal(tight.matches[0].dash, 'AS568-010');

assert.equal(failure(() => measured('wide', '0.139')), 'Enter the inside diameter as a number, such as 0.984.');
assert.equal(failure(() => measured('0.984', '')), 'Enter the cross-section.');
assert.equal(failure(() => measured('0.984', '0.139', 'in', 'abc')), 'Enter the allowance as a number, such as 0.010.');
assert.equal(failure(() => measured('0.984', '0.139', 'in', '0')), 'The allowance must be greater than zero.');
assert.equal(failure(() => measured('30', '0.139')),
  'No AS568 size has an inside diameter above 25.94 in (about 659 mm); check the measurement and the unit.');
assert.equal(failure(() => measured('0.984', '1.5')),
  'No AS568 cross-section is thicker than 0.275 in (6.99 mm); check the measurement and the unit.');
assert.equal(failure(() => measured('1', '0.139', 'in', '0.5')),
  'An allowance that wide would match most of the chart; enter a tighter one.');

// ---- The catalog record: shape, sources and executable cases.
const catalogPath = path.join(root, 'frontend/assets/tool-catalog.json');
const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record');
assert.equal(record.name, 'O-Ring Size Cross-Reference');
assert.equal(record.category, 'Converters');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.ok(record.description.length > 80 && record.description.length < 240, 'description length');
assert.equal(record.sources.length, 3);
record.sources.forEach((source) => {
  assert.match(source.url, /^https:\/\//);
  assert.ok(source.title.length > 40, 'source title names the reference');
  assert.match(source.title, /retrieved 2026-12-17/);
});
assert.match(record.sources[0].url, /openspindle\.com\/reference\/o-ring-size-chart$/);
assert.match(record.sources[1].url, /conquestseal\.com\/o-rings-chart$/);
assert.match(record.sources[2].url, /americanrubbercorp\.com\/products\/standard-o-rings\/as568-o-ring-size-chart$/);
assert.equal(record.testCases.length, 24);
assert.equal(record.method.length > 1500, true, 'method explains the model');
assert.ok(record.aliases.length >= 12, 'aliases cover the trade names');

const compare = (expected, actual, label) => {
  Object.keys(expected).forEach((key) => {
    if (key === 'firstDash') assert.equal(actual.matches[0].dash, expected.firstDash, label + ' first dash');
    else if (key === 'firstDelta') assert.equal(actual.matches[0].delta, expected.firstDelta, label + ' first delta');
    else assert.deepEqual(actual[key], expected[key], label + ' ' + key);
  });
};
record.testCases.forEach((testCase) => {
  if (testCase.expected && testCase.expected.error) {
    assert.equal(failure(() => run(testCase.input)), testCase.expected.error, testCase.name);
    return;
  }
  compare(testCase.expected, run(testCase.input), testCase.name);
});

// ---- The catalog-wide pins and uniqueness.
assert.equal(catalog.tools.length, 3125, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2863, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Converters').length, 81, 'Converters count');
const others = catalog.tools.filter((tool) => tool.slug !== slug);
for (const tool of others) {
  const values = [tool.slug, tool.name, ...(tool.aliases || [])].map((value) => value.toLowerCase());
  for (const value of [record.slug, record.name, ...record.aliases]) {
    assert.ok(!values.includes(value.toLowerCase()), `"${value}" collides with ${tool.slug}`);
  }
}
const toolMeta = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-meta', slug + '.json'), 'utf8'));
assert.equal(toolMeta.slug, slug);
assert.equal(toolMeta.category, 'Converters');
assert.equal(toolMeta.testCaseCount, 24);

// ---- The page contract.
assert.match(html, /<title>O-Ring Size Cross-Reference &mdash; Virtual Tools<\/title>/);
assert.match(html, /<h1>O-Ring Size Cross-Reference<\/h1>/);
assert.match(html, /id="site-header"/);
assert.match(html, /<script src="\/assets\/app\.js"><\/script>/);
assert.match(html, /id="direction"/);
assert.match(html, /id="dash"[^>]*value="214"/);
assert.match(html, /id="inside"[^>]*value="0\.984"/);
assert.match(html, /id="section"[^>]*value="0\.139"/);
assert.match(html, /id="allowance"/);
assert.match(html, /id="oring-err" role="alert" aria-live="polite"/);
assert.match(html, /id="oring-out" aria-live="polite"/);
assert.match(html, /id="size-rows"/);
assert.match(html, /id="series"/);
assert.match(html, /AS568 is the SAE Aerospace Standard/);
assert.match(html, /data-i18n|Sources/);

console.log('o-ring size cross-reference tests passed');
