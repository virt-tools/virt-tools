/* Squash court marking: the line arithmetic against an independent model of the
   WSF dimensions, the paint figures, the tin and back-wall options, the
   formatter, the parser's refusals, the catalog cases and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'squash-court-marking-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* squash-court-core:start */';
const endMarker = '/* squash-court-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = SquashCourtCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const failure = (input) => {
  try {
    C.calculate(input);
  } catch (error) {
    return error.message;
  }
  return 'no error';
};
const close = (actual, expected, label) => {
  assert.ok(Math.abs(actual - expected) < 5e-3, label + ': ' + actual + ' vs ' + expected);
};

const base = () => ({ tin: 'standard', back: 'solid', coverage: '10', coats: '1' });

// ---- The arithmetic, restated from the WSF dimensions in metres.
const LENGTH = 9.75;
const WIDTH = 6.40;
const FRONT_LINE = 4.57;
const BACK_LINE = 2.13;
const SHORT_FROM_BACK = 4.26;
const SERVICE_BOX = 1.60;
const LINE = 0.05;
const SIDE_WALL_LINE = Math.sqrt(LENGTH * LENGTH + (FRONT_LINE - BACK_LINE) ** 2);
const round2 = (value) => Math.round((value + Number.EPSILON) * 100) / 100;
const model = (tin, back, coverage, coats) => {
  const wallLines = back === 'glass' ? 2 * WIDTH : 3 * WIDTH;
  const lines = wallLines + 2 * SIDE_WALL_LINE + WIDTH + SHORT_FROM_BACK + 4 * SERVICE_BOX;
  const area = lines * LINE;
  return {
    lineTotal: lines,
    paintArea: area,
    litresPerCoat: area / coverage,
    litresTotal: area / coverage * coats,
    lineCount: back === 'glass' ? 10 : 11,
    tinMm: tin === 'psa' ? 430 : 480,
    courtArea: LENGTH * WIDTH,
    courtLength: LENGTH,
    courtWidth: WIDTH
  };
};

let seed = 20261130;
const next = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
for (let step = 0; step < 300; step += 1) {
  const tin = next() < 0.5 ? 'standard' : 'psa';
  const back = next() < 0.5 ? 'solid' : 'glass';
  const coverage = Math.round((1 + next() * 49) * 10) / 10;
  const coats = 1 + Math.floor(next() * 3);
  const result = C.calculate({
    tin, back, coverage: String(coverage), coats: String(coats)
  });
  const want = model(tin, back, coverage, coats);
  for (const key of ['lineTotal', 'paintArea', 'litresPerCoat', 'litresTotal', 'courtArea', 'courtLength', 'courtWidth']) {
    close(result[key], round2(want[key]), 'model ' + key + ' at case ' + step);
  }
  assert.equal(result.lineCount, want.lineCount, 'line count at case ' + step);
  assert.equal(result.tinMm, want.tinMm, 'tin height at case ' + step);
  assert.equal(result.lineGroups, back === 'glass' ? 6 : 7, 'line groups at case ' + step);
}

// ---- The defaults on the page.
const defaults = C.calculate(base());
assert.equal(defaults.lineTotal, 56.36);
assert.equal(defaults.paintArea, 2.82);
assert.equal(defaults.litresPerCoat, 0.28);
assert.equal(defaults.litresTotal, 0.28);
assert.equal(defaults.courtArea, 62.4);
assert.equal(defaults.lineCount, 11);
assert.equal(defaults.lineWidth, 50);
assert.equal(defaults.headline, '56.36 m of painted line');
assert.equal(defaults.summary,
  'International singles court 9.75 m by 6.40 m, with the short line 4.26 m from the back wall, the half-court line 3.20 m from each side wall and two 1.60 m service boxes behind it.');
assert.equal(defaults.tinSummary,
  'Tin at 480 mm, the WSF standard, with the front wall line at 4.57 m and the service line at 1.78 m above the floor.');
assert.equal(defaults.backSummary,
  'Solid back wall: the back wall line runs at 2.13 m across the full width.');
assert.equal(defaults.paintSummary, '50 mm lines cover 2.82 m\u00B2; about 0.28 L per coat at 10 m\u00B2 per litre.');
assert.deepEqual(plain(defaults.rows.map((row) => row.label)),
  ['Front wall line', 'Front wall service line', 'Back wall line', 'Side wall lines',
    'Short line', 'Half-court line', 'Service box lines']);
assert.deepEqual(plain(defaults.rows.map((row) => row.subtotal)),
  ['6.40 m', '6.40 m', '6.40 m', '20.10 m', '6.40 m', '4.26 m', '6.40 m']);
assert.equal(defaults.rows[3].each, '10.05 m', 'the side wall lines are the 2.44 m rise over 9.75 m');
assert.equal(defaults.marking.length, 15);
assert.deepEqual(plain(defaults.marking.map((row) => row.value)), [
  '9.75 m', '6.40 m', '11.66 m', '11.665 m \u00B1 0.020 m', '4.57 m', '1.78 m', '2.13 m', '0.48 m',
  '4.26 m', '5.49 m', '3.20 m', '1.60 m', '10.05 m', '5.64 m', '50 mm'
]);

// ---- The PSA tin lowers the tin without moving the painted lines.
const psa = C.calculate(Object.assign(base(), { tin: 'psa' }));
assert.equal(psa.tinMm, 430);
assert.equal(psa.lineTotal, defaults.lineTotal);
assert.equal(psa.marking[7].value, '0.43 m');
assert.match(psa.tinSummary, /^Tin at 430 mm for PSA tournaments/);

// ---- A glass back wall omits the back wall line.
const glass = C.calculate(Object.assign(base(), { back: 'glass' }));
assert.equal(glass.lineTotal, 49.96);
assert.equal(glass.paintArea, 2.5);
assert.equal(glass.lineCount, 10);
assert.equal(glass.lineGroups, 6);
assert.deepEqual(plain(glass.rows.map((row) => row.label)),
  ['Front wall line', 'Front wall service line', 'Side wall lines', 'Short line', 'Half-court line', 'Service box lines']);
assert.equal(glass.marking[6].value, 'Omitted on a glass wall');
assert.match(glass.backSummary, /^Glass back wall 2\.13 m or taller/);

// ---- Coats multiply the paint, and the comma is accepted.
const twoCoats = C.calculate(Object.assign(base(), { coverage: '8', coats: '2' }));
assert.equal(twoCoats.litresPerCoat, 0.35);
assert.equal(twoCoats.litresTotal, 0.7);
assert.equal(twoCoats.paintSummary,
  '50 mm lines cover 2.82 m\u00B2; about 0.35 L per coat at 8 m\u00B2 per litre, 0.70 L for 2 coats.');
const comma = C.calculate(Object.assign(base(), { coverage: '7,5', coats: '3' }));
assert.equal(comma.coverage, 7.5);
assert.equal(comma.litresPerCoat, 0.38);
assert.equal(comma.litresTotal, 1.13);

// ---- Rounding and the two-decimal formatter.
assert.equal(C.round2(2.818067), 2.82);
assert.equal(C.fix(2.3365), '2.34');
assert.equal(C.metres(6.4), '6.40 m');
assert.equal(C.fix(56.36), '56.36');

// ---- Refusals.
assert.equal(failure({}), 'Choose the "standard" 480 mm tin or the "psa" 430 mm tin.');
assert.equal(failure(Object.assign(base(), { tin: '' })),
  'Choose the "standard" 480 mm tin or the "psa" 430 mm tin.');
assert.equal(failure(Object.assign(base(), { tin: 'club' })),
  'Choose the "standard" 480 mm tin or the "psa" 430 mm tin.');
assert.equal(failure(Object.assign(base(), { back: '' })),
  'Choose "solid" for a back wall with a line or "glass" to omit it.');
assert.equal(failure(Object.assign(base(), { back: 'curtain' })),
  'Choose "solid" for a back wall with a line or "glass" to omit it.');
assert.equal(failure(Object.assign(base(), { coverage: '' })), 'Enter the paint coverage, such as 10.');
assert.equal(failure(Object.assign(base(), { coverage: 'lots' })),
  'Enter the paint coverage as a number, such as 10.');
assert.equal(failure(Object.assign(base(), { coverage: '0.5' })),
  'Paint coverage must be between 1 and 50 m\u00B2 per litre.');
assert.equal(failure(Object.assign(base(), { coverage: '51' })),
  'Paint coverage must be between 1 and 50 m\u00B2 per litre.');
assert.equal(failure(Object.assign(base(), { coats: '' })), 'Enter the number of coats, such as 1.');
assert.equal(failure(Object.assign(base(), { coats: 'two' })),
  'Enter the number of coats as a number, such as 1.');
assert.equal(failure(Object.assign(base(), { coats: '0' })), 'Coats must be between 1 and 3.');
assert.equal(failure(Object.assign(base(), { coats: '4' })), 'Coats must be between 1 and 3.');

// ---- The catalog record and its cases.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');
assert.equal(record.name, 'Squash Court Marking Calculator');
assert.equal(record.category, 'Sports & Outdoors');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.sources.length, 1);
assert.match(record.sources[0].url, /^https:\/\/www\.worldsquash\.sport\//);
assert.ok(record.method.length > 500, 'the method explains the arithmetic');
assert.ok(record.method.includes('56.361 m') && record.method.includes('49.961 m'), 'the method states both totals');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Sports & Outdoors').length, 67, 'Sports & Outdoors count');
assert.equal(catalog.tools.length, 2757, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2496, 'public tools');

const kinds = record.testCases.reduce((acc, item) => {
  acc[item.kind] = (acc[item.kind] || 0) + 1;
  return acc;
}, {});
assert.deepEqual(kinds, { golden: 8, boundary: 6, validation: 12 });

for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const actual = plain(C.calculate(testCase.input));
  for (const [key, value] of Object.entries(testCase.expected)) {
    assert.deepEqual(actual[key], value, testCase.name + ': ' + key);
  }
}

// ---- Uniqueness across the catalog: slug, name and aliases stay distinct.
assert.equal(catalog.tools.filter((tool) => tool.name.toLowerCase() === record.name.toLowerCase()).length, 1);
for (const alias of record.aliases) {
  assert.equal(catalog.tools.filter((tool) =>
    (tool.aliases || []).some((item) => item.toLowerCase() === alias.toLowerCase())).length,
  1, 'alias is unique: ' + alias);
}
for (const tag of record.tags) assert.ok(tag.length > 1);

// ---- Page contract: one self-contained page on the shared shell.
assert.match(html, /<html lang="en">/);
assert.match(html, /<meta name="viewport"/);
assert.match(html, /<link rel="stylesheet" href="\/assets\/style.css">/);
assert.match(html, /<script src="\/assets\/app.js"><\/script>/);
assert.match(html, /<div id="site-header"><\/div>/);
assert.match(html, /<h1>Squash Court Marking Calculator<\/h1>/);
assert.match(html, /<form id="sc-form" novalidate>/);
assert.equal((html.match(/<h1/g) || []).length, 1, 'one page heading');
assert.equal((html.match(/<label for="/g) || []).length, 4, 'every control is labelled');
assert.equal((html.match(/<button type="submit">/g) || []).length, 1);
assert.match(html, /id="tin"/);
assert.match(html, /id="back"/);
assert.match(html, /id="coverage"[^>]*value="10"/, 'the default coverage is in the markup');
assert.match(html, /id="coats"[^>]*value="1"/, 'the default coat count is in the markup');
assert.ok(!/\bfetch\(|XMLHttpRequest|import\s*\(/.test(html), 'no network calls');
assert.ok(!/<iframe|<img|<canvas/.test(html), 'no embedded media');
assert.ok(!/https?:\/\/(?!www\.w3\.org)/.test(html), 'no external reference in the page');
assert.match(html, /nothing is sent or stored/i, 'the privacy note stays on the page');
assert.match(html, /min-height:44px/, 'controls keep a touch-sized target');
assert.equal((html.match(/\/\* squash-court-core:start \*\//g) || []).length, 1);

// Every id the script reaches for exists in the markup.
for (const id of html.match(/getElementById\("([^"]+)"\)/g) || []) {
  const name = id.slice(16, -2);
  assert.ok(html.includes('id="' + name + '"'), 'the page defines #' + name);
}

console.log('squash-court-marking-calculator: 300 model cases, formatter, ' +
  record.testCases.length + ' catalog cases, refusals, uniqueness and page contract OK');
