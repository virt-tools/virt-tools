/* Regression checks for the Basketball Court Marking Calculator: catalog cases,
   an independent millimetre implementation over random inputs, number
   notation, the page contract and catalog integrity. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'basketball-court-marking-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* bcm-core:start */';
const endMarker = '/* bcm-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = BasketballCourtCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Basketball Court Marking Calculator');
assert.equal(record.category, 'Sports & Outdoors');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.tags.includes('basketball') && record.tags.includes('court-marking'));
assert.ok(record.method.length > 900, 'method records the arithmetic');
assert.ok(Array.isArray(record.sources) && record.sources.length >= 1, 'a source is recorded');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 60, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url.includes('fiba.basketball')), 'FIBA source');

const run = (input) => C.calculate(input);
const failure = (input) => {
  try {
    C.calculate(input);
  } catch (error) {
    return error.message;
  }
  return null;
};

const kinds = { golden: 0, boundary: 0, validation: 0 };
const keys = ['lineWidthCm', 'coverage', 'paintedTotal', 'paintArea', 'paintLitres', 'centreCircle',
  'threePointArc', 'threePointStraight', 'freeThrowSemi', 'noChargeArc', 'diagonal', 'outerDiagonal',
  'floorLength', 'floorWidth'];
for (const testCase of record.testCases) {
  kinds[testCase.kind] = (kinds[testCase.kind] || 0) + 1;
  if (testCase.kind === 'validation') {
    const message = failure(testCase.input);
    assert.ok(message, `${testCase.name}: expected a refusal`);
    assert.equal(message, testCase.expected.error, `${testCase.name}: refused with the documented message`);
    continue;
  }
  const result = run(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    assert.equal(result[key], expected, `${testCase.name}: ${key}`);
  }
  for (const key of keys) {
    assert.equal(typeof result[key], 'number', `${testCase.name}: numeric ${key}`);
  }
  assert.ok(result.paintedTotal > 0 && result.paintArea > 0 && result.paintLitres > 0, `${testCase.name}: positive output`);
  assert.equal(result.rows.length, 12, `${testCase.name}: twelve line groups`);
  assert.equal(result.marking.length, 14, `${testCase.name}: fourteen marking checks`);
}
assert.equal(kinds.golden, 8, 'eight golden cases');
assert.equal(kinds.boundary, 4, 'four boundary cases');
assert.equal(kinds.validation, 12, 'twelve validation cases');
assert.equal(record.testCases.length, 24, 'twenty-four catalog cases');

// ---- Independent model in whole millimetres and exact rational rounding. ----
const DIM = {
  length: 28000,
  width: 15000,
  floorLength: 32000,
  floorWidth: 19000,
  circle: 1800,
  freeThrowSemi: 1800,
  freeThrowDistance: 5800,
  freeThrowLine: 3600,
  restrictedWidth: 4900,
  restrictedSide: 5800,
  basketCentre: 1575,
  threeRadius: 6750,
  threeCorner: 900,
  noChargeRadius: 1300,
  noChargeStraight: 375,
  throwIn: 150,
  throwInOffset: 8325
};

function units(mm) {
  return Math.floor(mm * 100 + 0.5);
}

function reference(input) {
  const widthCm = input.lineWidth == null ? 500
    : Math.round(Number(String(input.lineWidth).replace(',', '.')) * 100);
  const coverageHundredths = input.coverage == null ? 1000
    : Math.round(Number(String(input.coverage).replace(',', '.')) * 100);
  const widthMm = widthCm / 10;
  const widthUnits = widthCm * 10;
  const threeLateral = DIM.width / 2 - DIM.threeCorner;
  const junction = Math.sqrt(DIM.threeRadius * DIM.threeRadius - threeLateral * threeLateral);
  const threeStraight = DIM.basketCentre + junction;
  const threeArc = DIM.threeRadius * 2 * Math.atan2(threeLateral, junction);
  const rows = [
    [2, DIM.width + 2 * widthMm],
    [2, DIM.length + 2 * widthMm],
    [1, DIM.width + 2 * widthMm + 300],
    [1, 2 * Math.PI * DIM.circle],
    [2, threeArc],
    [4, threeStraight],
    [2, DIM.restrictedWidth],
    [4, DIM.restrictedSide],
    [2, Math.PI * DIM.freeThrowSemi],
    [2, Math.PI * DIM.noChargeRadius],
    [4, DIM.noChargeStraight],
    [4, DIM.throwIn]
  ];
  let total = 0;
  for (const [count, mm] of rows) total += count * units(mm);
  const product = BigInt(total) * BigInt(widthUnits);
  const areaHundredths = Number((product + 50000000n) / 100000000n);
  const denom = 100000000n * BigInt(coverageHundredths);
  const litreThousandths = Number((product * 1000n + denom / 2n) / denom);
  const inner = Math.sqrt(DIM.length * DIM.length + DIM.width * DIM.width) / 1000;
  const outer = Math.sqrt((DIM.length + 2 * widthMm) ** 2 + (DIM.width + 2 * widthMm) ** 2) / 1000;
  return {
    lineWidthCm: widthCm / 100,
    coverage: coverageHundredths / 100,
    paintedTotal: Math.round(total / 1000) / 100,
    paintArea: areaHundredths / 100,
    paintLitres: litreThousandths / 1000,
    centreCircle: Math.round(units(2 * Math.PI * DIM.circle) / 1000) / 100,
    threePointArc: Math.round(units(threeArc) / 1000) / 100,
    threePointStraight: Math.round(units(threeStraight) / 1000) / 100,
    freeThrowSemi: Math.round(units(Math.PI * DIM.freeThrowSemi) / 1000) / 100,
    noChargeArc: Math.round(units(Math.PI * DIM.noChargeRadius) / 1000) / 100,
    diagonal: Math.round(inner * 100) / 100,
    outerDiagonal: Math.round(outer * 100) / 100,
    floorLength: DIM.floorLength / 1000,
    floorWidth: DIM.floorWidth / 1000
  };
}

let seed = 20261220;
const random = () => {
  seed = (seed * 48271) % 2147483647;
  return seed / 2147483647;
};
const randomInt = (min, max) => min + Math.floor(random() * (max - min + 1));

let randomCases = 0;
for (let round = 0; round < 200; round++) {
  const widthHundredths = randomInt(200, 1000);
  const coverageHundredths = randomInt(100, 5000);
  const input = {
    lineWidth: (widthHundredths / 100).toFixed(2),
    coverage: (coverageHundredths / 100).toFixed(2)
  };
  const actual = run(input);
  const expected = reference(input);
  for (const key of keys) {
    assert.equal(actual[key], expected[key], `${JSON.stringify(input)} ${key}`);
  }
  assert.equal(actual.rows.length, 12, 'twelve rows');
  assert.equal(actual.warnings.length, widthHundredths === 500 ? 0 : 1, 'a non-5 cm width warns once');
  randomCases++;
}
assert.equal(randomCases, 200);

// ---- Notation, defaults and the number branch. ----
const base = { lineWidth: '5', coverage: '10' };
assert.deepEqual(run({}), run(base), 'empty input takes the documented defaults');
assert.deepEqual(run({ lineWidth: 5, coverage: 10 }), run(base), 'integer numbers equal their strings');
assert.equal(run({ ...base, lineWidth: '2,5' }).paintArea, run({ ...base, lineWidth: '2.5' }).paintArea, 'decimal comma');
assert.equal(run({ ...base, lineWidth: '5e0' }).lineWidthCm, 5, 'exponent notation');
assert.equal(run({ ...base, coverage: ' 10 ' }).paintLitres, 1.082, 'spaces are trimmed');
assert.ok(failure({ ...base, lineWidth: '\u22122' }).includes('between 2 and 10 cm'), 'unicode minus is read as a sign');
assert.equal(run({ ...base, lineWidth: '5.00' }).paintArea, 10.82, 'trailing zeros are accepted');
assert.equal(run({ ...base, coverage: '10.00' }).paintLitres, 1.082, 'trailing zeros on coverage are accepted');
assert.ok(failure({ ...base, lineWidth: 5.125 }).includes('at most two decimal places'), 'number precision is checked');
assert.ok(failure({ ...base, coverage: 10.125 }).includes('at most two decimal places'), 'coverage precision is checked');
assert.ok(failure({ ...base, lineWidth: Infinity }).includes('as a number'), 'non-finite number is refused');
assert.ok(Array.isArray(run({}).rows) && run({}).rows.length === 12, 'a full court paints twelve line groups');
assert.ok(Array.isArray(run({}).marking) && run({}).marking.length === 14, 'fourteen marking checks');
assert.ok(run({ ...base, lineWidth: '7' }).warnings.some((text) => text.includes('5 cm')), 'a non-compliant width warns');
assert.equal(run(base).warnings.length, 0, 'a 5 cm court carries no warning');
assert.equal(run({}).paintedTotal, 216.36, 'the default painted length is 216.36 m');
assert.equal(run({}).paintArea, 10.82, 'the default paint area is 10.82 square metres');
assert.equal(run({}).paintLitres, 1.082, 'the default paint volume is 1.082 litres');
assert.equal(run({}).diagonal, 31.76, 'inner diagonal');
assert.equal(run({}).outerDiagonal, 31.9, 'outer diagonal');
assert.equal(run({}).threePointArc, 18.35, 'each 3-point arc');
assert.equal(run({}).threePointStraight, 2.99, 'each 3-point straight line');
assert.equal(run({}).centreCircle, 11.31, 'centre circle');
assert.equal(run({}).freeThrowSemi, 5.65, 'each free-throw semi-circle');
assert.equal(run({}).noChargeArc, 4.08, 'each no-charge semi-circle');
assert.equal(run({}).headline, '216.36 m of painted line', 'headline');
assert.equal(run({}).rows.find((row) => row.key === 'free-throw-lines').each, '4.90 m', 'free-throw line across the key');
assert.equal(run({}).rows.find((row) => row.key === 'throw-in-lines').subtotal, '0.60 m', 'four throw-in lines');
assert.equal(run({}).marking.find((row) => row.key === 'three-point-straight').value, '2.990 m', '3-point straight check');
assert.equal(run({}).marking.find((row) => row.key === 'no-charge').value, '1.30 m / 0.375 m', 'no-charge check');
assert.equal(run({}).marking.find((row) => row.key === 'outer').value, '28.10 m \u00D7 15.10 m', 'outer edge check');

// ---- Page contract. ----
assert.ok(html.includes('<html lang="en">'));
assert.equal((html.match(/<script/g) || []).length, 3, 'one inline script plus theme-init and app.js');
assert.equal((html.match(/<script(?![^>]*\bsrc=)/g) || []).length, 1, 'exactly one inline script');
assert.ok(!/(?:src|href)="https?:\/\//.test(html), 'no external assets');
for (const forbidden of ['fetch(', 'XMLHttpRequest', 'localStorage', 'sessionStorage', 'WebSocket', 'indexedDB', 'navigator.sendBeacon']) {
  assert.ok(!html.includes(forbidden), `offline page does not use ${forbidden}`);
}
assert.equal((html.match(/<input\b/g) || []).length, 2, 'two text fields');
assert.equal((html.match(/<select\b/g) || []).length, 0, 'no selector');
for (const id of ['width', 'coverage']) {
  assert.ok(html.includes(`<label for="${id}">`), `label for ${id}`);
  assert.ok(html.includes(`id="${id}"`), `control ${id}`);
}
assert.ok(/id="bcm-out" aria-live="polite"/.test(html), 'live result region');
assert.ok(/id="bcm-warn" role="status"/.test(html), 'live warning region');
assert.ok(/<button type="submit">Mark out the court<\/button>/.test(html), 'submit button');
assert.ok(html.includes('28 m by 15 m') && html.includes('6.75 m') && html.includes('5 cm'), 'notes carry the FIBA figures');
assert.ok(html.includes('Rule 2.5.4') && html.includes('1.30 m') && html.includes('2.990 m'), 'notes name the rules and check');
assert.ok(html.includes('2026') && html.includes('Diagram 3'), 'notes carry the edition and exclusion');
assert.ok(!/←\s*(?:All tools|Back to all tools)/.test(html), 'no page-level back link');

// ---- Catalog integrity and duplicate-name guard. ----
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
assert.equal(catalog.tools.length, 3147, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2885, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Sports & Outdoors').length, 82,
  'Sports & Outdoors count');
const names = new Map();
for (const tool of catalog.tools) {
  if (tool.slug === record.slug) continue;
  for (const value of [tool.slug, tool.name, ...(tool.aliases || [])]) {
    names.set(String(value).toLowerCase(), tool.slug);
  }
}
for (const value of [record.slug, record.name, ...record.aliases]) {
  assert.equal(names.get(String(value).toLowerCase()), undefined, `duplicate name or alias: ${value}`);
}
assert.ok(fs.existsSync(path.join(root, 'frontend/tools', record.slug, 'index.html')));

console.log(`${slug}: ${record.testCases.length} catalog cases, ${randomCases} random plans match the independent millimetre model, notation and page contract green`);
