/* Bike saddle height calculator: the LeMond and 109% figures checked against an
   exact rational oracle, the crank-length datum conversion, golden catalog cases,
   a seeded sweep, validation messages and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'bike-saddle-height-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* bike-saddle-core:start */';
const endMarker = '/* bike-saddle-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = SaddleCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.formulate(input));
const failure = (input) => {
  try { C.formulate(input); } catch (error) { return error.message; }
  return null;
};
const base = (overrides) => Object.assign({ inseam: '84', crank: '172.5' }, overrides || {});

// ---- Constants and defaults.
assert.equal(C.LE_MOND, 0.883);
assert.equal(C.HAMLEY, 1.09);
assert.deepEqual(plain(C.DEFAULTS), { inseam: '84', crank: '172.5' });

// ---- Exact oracle: inseam is held to hundredths of a centimetre and the crank to
// tenths of a millimetre, so every figure is an integer fraction with no drift.
const hundredths = (value) => BigInt(Math.round(Number(value) * 100));
const tenths = (value) => BigInt(Math.round(Number(value) * 10));
function oracle(inseam, crank) {
  const it = hundredths(inseam);
  const cr = tenths(crank);
  const lemond = Number(it * 883n) / 10000;      // hundredths cm x 8.83 mm/cm
  const pedal = Number(it * 109n) / 1000;        // hundredths cm x 10.9 mm/cm
  const bb = pedal - Number(cr) / 10;
  return { lemond, pedal, bb, gap: bb - lemond };
}
const close = (actual, expected, label) => {
  assert.ok(Math.abs(actual - expected) <= Math.abs(expected) * 1e-12 + 1e-12, label + ': ' + actual + ' vs ' + expected);
};
for (const [inseam, crank] of [
  ['84', '172.5'], ['80', '170'], ['86.5', '165'], ['76', '175'], ['92', '180'],
  ['84.5', '172.5'], ['50', '140'], ['110', '200'], ['97.25', '167.5'], ['63.75', '190']
]) {
  const result = run(base({ inseam, crank }));
  const expected = oracle(inseam, crank);
  close(result.lemondMm, expected.lemond, inseam + ' cm LeMond');
  close(result.hamleyPedalMm, expected.pedal, inseam + ' cm 109% pedal');
  close(result.hamleyBbMm, expected.bb, inseam + ' cm 109% bottom bracket');
  close(result.gapMm, expected.gap, inseam + ' cm gap');
  close(result.lemondCm, expected.lemond / 10, inseam + ' cm LeMond in cm');
  close(result.hamleyBbCm, expected.bb / 10, inseam + ' cm bottom bracket in cm');
}

// ---- The published anchors: 0.883 and 1.09 of the inseam, the datums a crank apart.
close(run(base()).lemondMm, 741.72, 'default LeMond');
close(run(base()).hamleyPedalMm, 915.6, 'default pedal axle');
close(run(base()).hamleyBbMm, 743.1, 'default bottom bracket');
close(run(base()).gapMm, 1.38, 'default gap');
close(run(base({ inseam: '80', crank: '170' })).hamleyBbMm, 702, '80 cm on 170 mm');

// ---- The 109% figure from the pedal axle ignores the crank; the bottom-bracket
// figure moves millimetre for millimetre with it.
const crankA = run(base({ crank: '170' }));
const crankB = run(base({ crank: '172.5' }));
assert.equal(crankA.hamleyPedalMm, crankB.hamleyPedalMm, 'pedal-axle figure is independent of the crank');
assert.equal(Number((crankB.hamleyBbMm - crankA.hamleyBbMm).toFixed(6)), -2.5, 'each 2.5 mm of crank lowers the figure 2.5 mm');
assert.equal(Number((crankA.gapMm - crankB.gapMm).toFixed(6)), 2.5, 'the gap moves the other way');
const longer = run(base({ inseam: '88' }));
assert.ok(longer.lemondMm > run(base()).lemondMm, 'longer inseam raises the saddle');
assert.ok(longer.gapMm > run(base()).gapMm, 'the two methods drift apart as the inseam grows');

// ---- Range edges are inclusive.
assert.equal(run(base({ inseam: '50', crank: '140' })).lemondMm, 441.5);
assert.equal(run(base({ inseam: '110', crank: '200' })).lemondMm, 971.3);
assert.equal(run(base({ inseam: '50' })).inseam, 50);
assert.equal(run(base({ crank: '140' })).crank, 140);

// ---- Formatting: millimetres to a whole number, centimetres to one decimal, a signed gap.
assert.equal(C.formatMm(741.72), '742');
assert.equal(C.formatMm(915.6), '916');
assert.equal(C.formatMm(702), '702');
assert.equal(C.formatCm(74.172), '74.2');
assert.equal(C.formatCm(74.31), '74.3');
assert.equal(C.formatCm(84), '84.0');
assert.equal(C.formatSigned(1.38), '+1.4');
assert.equal(C.formatSigned(-4.4), '\u22124.4');
assert.equal(C.formatSigned(0), '+0.0');

// ---- Validation: every refusal names its own field and range.
assert.equal(failure(base({ inseam: '' })), 'Enter your inseam.');
assert.equal(failure(base({ inseam: '   ' })), 'Enter your inseam.');
assert.equal(failure(base({ inseam: null })), 'Enter your inseam.');
assert.equal(failure(base({ inseam: '84 cm' })), 'Enter the inseam as a number of centimetres, such as 84.5.');
assert.equal(failure(base({ inseam: '8e1' })), 'Enter the inseam as a number of centimetres, such as 84.5.');
assert.equal(failure(base({ inseam: '84.123' })), 'Enter the inseam as a number of centimetres, such as 84.5.');
assert.equal(failure(base({ inseam: '49.9' })), 'Inseam must be from 50 to 110 cm.');
assert.equal(failure(base({ inseam: '110.01' })), 'Inseam must be from 50 to 110 cm.');
assert.equal(failure(base({ crank: '' })), 'Enter the crank length.');
assert.equal(failure(base({ crank: '172,5' })), 'Enter the crank length as a number of millimetres, such as 172.5.');
assert.equal(failure(base({ crank: '172.55' })), 'Enter the crank length as a number of millimetres, such as 172.5.');
assert.equal(failure(base({ crank: '139.9' })), 'Crank length must be from 140 to 200 mm.');
assert.equal(failure(base({ crank: '200.1' })), 'Crank length must be from 140 to 200 mm.');

// ---- Numeric input and padded decimals survive.
assert.equal(run(base({ inseam: 84, crank: 172.5 })).lemondMm, 741.72);
assert.equal(run(base({ inseam: ' 84.00 ', crank: ' 172.5 ' })).lemondMm, 741.72);
assert.equal(run(base({ inseam: '84.5' })).lemondMm, 746.135);

// ---- A seeded sweep against the exact oracle.
let seed = 20261209;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
for (let iteration = 0; iteration < 300; iteration += 1) {
  const inseam = (50 + random() * 60).toFixed(2);
  const crank = (140 + random() * 60).toFixed(1);
  const result = run(base({ inseam, crank }));
  const expected = oracle(inseam, crank);
  const label = 'sweep ' + iteration + ' ' + inseam + ' cm / ' + crank + ' mm';
  close(result.lemondMm, expected.lemond, label + ' LeMond');
  close(result.hamleyPedalMm, expected.pedal, label + ' pedal');
  close(result.hamleyBbMm, expected.bb, label + ' bottom bracket');
  close(result.gapMm, expected.gap, label + ' gap');
  assert.ok(result.lemondMm >= 441.5 && result.lemondMm <= 971.3, label + ' stays in range');
  assert.equal(C.formatMm(result.lemondMm).includes('.'), false, label + ' millimetres are whole');
}

// ---- The page contract.
assert.ok(html.includes('<h1>Bike Saddle Height Calculator</h1>'), 'heading');
assert.ok(html.includes('id="site-header"'), 'shared header mount');
assert.ok(html.includes('/assets/app.js'), 'shared app shell');
assert.ok(html.includes('id="in-inseam"') && html.includes('id="in-crank"'), 'two inputs');
assert.ok(html.includes('min-height:44px'), 'touch-sized controls');
assert.ok(html.includes('Holmes'), 'page states the on-bike knee-angle check');
assert.ok(html.includes('25&ndash;35&deg;'), 'page states the knee angle range');
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage/.test(html), 'no network or storage');

// ---- Catalog record and its cases must agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
assert.equal(catalog.tools.length, 2876, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2615, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Sports & Outdoors').length, 72, 'Sports count');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'slug must exist exactly once');
assert.equal(record.name, 'Bike Saddle Height Calculator');
assert.equal(record.category, 'Sports & Outdoors');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.icon, '\u{1f6b2}');
assert.equal(record.reviewedAt, null);
assert.ok(record.method.includes('0.883'), 'method states the LeMond factor');
assert.ok(record.method.includes('1.09'), 'method states the 109% factor');
assert.ok(record.method.includes('50 to 110 cm'), 'method states the inseam range');
assert.ok(record.method.includes('140 to 200 mm'), 'method states the crank range');
assert.ok(record.method.includes('25-35 degrees'), 'method states the knee-angle check');
assert.ok(record.method.length > 1400, 'method documented');
assert.ok(record.description.length > 120, 'description is descriptive');
assert.equal(record.sources.length, 2, 'two verified citations');
assert.ok(record.sources.every((source) => source.url.startsWith('https://')), 'citations are https');
assert.ok(record.sources.some((source) => source.url.includes('bikeradar.com')), 'citation points at BikeRadar');
assert.ok(record.sources.some((source) => source.url.includes('rapha.cc')), 'citation points at Rapha');
assert.ok(record.sources.some((source) => source.title.includes('0.883')), 'citation states the LeMond factor');
assert.ok(record.sources.some((source) => source.title.includes('1.09')), 'citation states the 109% factor');
assert.equal(record.testCases.length, 19, 'catalog case count');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'golden').length, 6, 'six golden cases');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'boundary').length, 4, 'four boundary cases');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'validation').length, 9, 'nine validation cases');
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expected.error, testCase.name);
    continue;
  }
  const result = run(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (typeof expected === 'number') {
      assert.ok(Math.abs(result[key] - expected) <= Math.abs(expected) * 1e-12 + 1e-300,
        testCase.name + ' ' + key);
    } else {
      assert.deepEqual(result[key], expected, testCase.name + ' ' + key);
    }
  }
}

console.log('bike saddle height calculator: all checks passed');
