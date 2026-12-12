/* Regression checks for the Volleyball Court Marking Calculator: catalog cases,
   an independent millimetre implementation over random inputs, number
   notation, the page contract and catalog integrity. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'volleyball-court-marking-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* vcm-core:start */';
const endMarker = '/* vcm-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = VolleyballCourtCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Volleyball Court Marking Calculator');
assert.equal(record.category, 'Sports & Outdoors');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.tags.includes('volleyball') && record.tags.includes('court-marking'));
assert.ok(record.method.length > 900, 'method records the arithmetic');
assert.ok(Array.isArray(record.sources) && record.sources.length >= 1, 'a source is recorded');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 60, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url.includes('fivb.com')), 'FIVB source');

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
for (const testCase of record.testCases) {
  kinds[testCase.kind] = (kinds[testCase.kind] || 0) + 1;
  if (testCase.kind === 'validation') {
    const message = failure(testCase.input);
    assert.ok(message, `${testCase.name}: expected a refusal`);
    assert.ok(
      message.includes(testCase.expectedError),
      `${testCase.name}: "${message}" does not mention "${testCase.expectedError}"`
    );
    continue;
  }
  const result = run(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    assert.equal(result[key], expected, `${testCase.name}: ${key}`);
  }
  assert.ok(result.lineTotal > 0 && result.paintArea > 0 && result.paintLitres > 0, `${testCase.name}: positive output`);
}
assert.equal(kinds.golden, 8, 'eight golden cases');
assert.equal(kinds.boundary, 4, 'four boundary cases');
assert.equal(kinds.validation, 12, 'twelve validation cases');
assert.equal(record.testCases.length, 24, 'twenty-four catalog cases');

// ---- Independent model in whole millimetres and exact rational rounding. ----
const DIM = {
  length: 18000,
  width: 9000,
  centre: 9000,
  attack: 9000,
  dashes: 5,
  dash: 150,
  extensions: 4
};

function reference(input) {
  const extensions = input.extensions == null ? 'include' : input.extensions;
  const widthHundredths = input.lineWidth == null ? 500 : Math.round(Number(String(input.lineWidth).replace(',', '.')) * 100);
  const coverageHundredths = input.coverage == null ? 1000 : Math.round(Number(String(input.coverage).replace(',', '.')) * 100);
  const solidMm = 2 * DIM.width + 2 * DIM.length + DIM.centre + 2 * DIM.attack;
  const extensionMm = extensions === 'include' ? DIM.extensions * DIM.dashes * DIM.dash : 0;
  const paintedMm = solidMm + extensionMm;

  const product = BigInt(paintedMm) * BigInt(widthHundredths); // millimetres squared times ten
  const div = (numerator, denominator) => Number(numerator / denominator);
  const areaHundredths = div(product + 50000n, 100000n);
  const litreThousandths = div(2n * product + 100n * BigInt(coverageHundredths), 200n * BigInt(coverageHundredths));
  const diagonal = Math.round(Math.sqrt(DIM.length * DIM.length + DIM.width * DIM.width) / 10) / 100;
  const halfDiagonal = Math.round(Math.sqrt(DIM.length * DIM.length / 4 + DIM.width * DIM.width) / 10) / 100;
  return {
    extensions,
    courtLength: DIM.length / 1000,
    courtWidth: DIM.width / 1000,
    lineTotal: solidMm / 1000,
    extensionTotal: extensionMm / 1000,
    extensionSpan: extensions === 'include' ? (DIM.extensions * 1750) / 1000 : 0,
    paintedTotal: paintedMm / 1000,
    paintArea: areaHundredths / 100,
    paintLitres: litreThousandths / 1000,
    diagonal,
    halfDiagonal,
    attackCheck: Math.round(Math.sqrt(12000 * 12000 + DIM.width * DIM.width) / 10) / 100
  };
}

let seed = 20261211;
const random = () => {
  seed = (seed * 48271) % 2147483647;
  return seed / 2147483647;
};
const randomInt = (min, max) => min + Math.floor(random() * (max - min + 1));

let randomCases = 0;
for (let round = 0; round < 200; round++) {
  const extensions = random() < 0.5 ? 'include' : 'exclude';
  const widthHundredths = randomInt(200, 1000);
  const coverageHundredths = randomInt(100, 5000);
  const input = {
    extensions,
    lineWidth: (widthHundredths / 100).toFixed(2),
    coverage: (coverageHundredths / 100).toFixed(2)
  };
  const actual = run(input);
  const expected = reference(input);
  for (const key of ['extensions', 'courtLength', 'courtWidth', 'lineTotal', 'extensionTotal', 'extensionSpan',
    'paintedTotal', 'paintArea', 'paintLitres', 'diagonal', 'halfDiagonal', 'attackCheck']) {
    assert.equal(actual[key], expected[key], `${JSON.stringify(input)} ${key}`);
  }
  randomCases++;
}
assert.equal(randomCases, 200);

// ---- Notation, defaults and the number branch. ----
const base = { extensions: 'include', lineWidth: '5', coverage: '10' };
assert.deepEqual(run({}), run(base), 'empty input takes the documented defaults');
assert.deepEqual(run({ lineWidth: 5, coverage: 10 }), run(base), 'integer numbers equal their strings');
assert.equal(run({ ...base, lineWidth: '2,5' }).paintArea, run({ ...base, lineWidth: '2.5' }).paintArea, 'decimal comma');
assert.equal(run({ ...base, lineWidth: '5e0' }).lineWidthCm, 5, 'exponent notation');
assert.equal(run({ ...base, coverage: ' 10 ' }).paintLitres, 0.42, 'spaces are trimmed');
assert.ok(failure({ ...base, lineWidth: '\u22122' }).includes('between 2 and 10 cm'), 'unicode minus is read as a sign');
assert.equal(run({ ...base, lineWidth: '5.00' }).paintArea, 4.2, 'trailing zeros are accepted');
assert.ok(Array.isArray(run({}).rows) && run({}).rows.length === 5, 'a full court paints five line groups');
assert.ok(Array.isArray(run({ extensions: 'exclude' }).rows) && run({ extensions: 'exclude' }).rows.length === 4,
  'a solid court paints four line groups');
assert.ok(run({ ...base, lineWidth: '7' }).warnings.some((text) => text.includes('5 cm')), 'a non-compliant width warns');
assert.ok(run({ ...base, extensions: 'exclude' }).warnings.some((text) => text.includes('1.75 m')),
  'leaving the extensions off warns');
assert.equal(run(base).warnings.length, 0, 'a 5 cm court with extensions carries no warning');
assert.equal(run({}).paintedTotal, 84, 'the default painted length is 84.00 m');
assert.equal(run({ extensions: 'exclude' }).paintedTotal, 81, 'the solid painted length is 81.00 m');

// ---- Page contract. ----
assert.ok(html.includes('<html lang="en">'));
assert.equal((html.match(/<script/g) || []).length, 3, 'one inline script plus theme-init and app.js');
assert.equal((html.match(/<script(?![^>]*\bsrc=)/g) || []).length, 1, 'exactly one inline script');
assert.ok(!/(?:src|href)="https?:\/\//.test(html), 'no external assets');
for (const forbidden of ['fetch(', 'XMLHttpRequest', 'localStorage', 'sessionStorage', 'WebSocket', 'indexedDB', 'navigator.sendBeacon']) {
  assert.ok(!html.includes(forbidden), `offline page does not use ${forbidden}`);
}
assert.equal((html.match(/<input\b/g) || []).length, 2, 'two text fields');
assert.equal((html.match(/<select\b/g) || []).length, 1, 'one extension selector');
assert.equal((html.match(/<option\b/g) || []).length, 2, 'two extension options');
for (const id of ['extensions', 'width', 'coverage']) {
  assert.ok(html.includes(`<label for="${id}">`), `label for ${id}`);
  assert.ok(html.includes(`id="${id}"`), `control ${id}`);
}
assert.ok(/id="vcm-out" aria-live="polite"/.test(html), 'live result region');
assert.ok(/id="vcm-warn" role="status"/.test(html), 'live warning region');
assert.ok(/<button type="submit">Mark out the court<\/button>/.test(html), 'submit button');
assert.ok(html.includes('18 m by 9 m') && html.includes('1.75 m') && html.includes('5 cm'), 'notes carry the FIVB figures');
assert.ok(html.includes('Rule 1.3.4') && html.includes('15.00 m'), 'notes name the rule and the tape check');
assert.ok(!/←\s*(?:All tools|Back to all tools)/.test(html), 'no page-level back link');

// ---- Catalog integrity and duplicate-name guard. ----
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
assert.equal(catalog.tools.length, 2902, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2640, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Sports & Outdoors').length, 74,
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
