/* Regression checks for the Cation Exchange Capacity Calculator: catalog cases,
   an independent exact-integer model over random soil tests, number notation,
   the page contract and catalog integrity. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'cation-exchange-capacity-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* cec-core:start */';
const endMarker = '/* cec-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = CationExchangeCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Cation Exchange Capacity Calculator');
assert.equal(record.category, 'Civil & Geotechnical Engineering');
assert.equal(record.subcategory, 'Analysis & validation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
for (const tag of ['civil-&-geotechnical-engineering', 'analysis-validation', 'soil', 'soil-chemistry',
  'cec', 'cation-exchange', 'base-saturation', 'exchangeable-cations']) {
  assert.ok(record.tags.includes(tag), `tag ${tag}`);
}
assert.ok(record.aliases.length >= 12, 'aliases cover the search spellings');
assert.ok(record.method.length > 900, 'method records the arithmetic');
assert.equal(record.sources.length, 4, 'four sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 60, 'source title is specific');
}
const sourceUrls = record.sources.map((source) => source.url).join(' ');
for (const host of ['fieldreport.caes.uga.edu', 'agronext.iastate.edu', 'ars.usda.gov', 'ciaaw.org']) {
  assert.ok(sourceUrls.includes(host), `cites ${host}`);
}

const run = (input) => C.compute(input);
const failure = (input) => {
  try {
    C.compute(input);
  } catch (error) {
    return error.message;
  }
  return null;
};

const kinds = { golden: 0, boundary: 0, validation: 0 };
const keys = ['cec', 'bases', 'acidity', 'baseSaturation', 'esp', 'sodic',
  'ca', 'mg', 'k', 'na', 'h', 'al',
  'caShare', 'mgShare', 'kShare', 'naShare', 'hShare', 'alShare',
  'measuredCec', 'measuredDifference', 'measuredDifferencePercent',
  'measuredBaseSaturation', 'measuredEsp', 'measuredSodic'];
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
    assert.ok(key in result, `${testCase.name}: result has ${key}`);
  }
  assert.ok(result.cec > 0, `${testCase.name}: positive CEC`);
  assert.equal(result.cations.length, 6, `${testCase.name}: six cations`);
  assert.equal(result.cations.map((item) => item.key).join(','), 'ca,mg,k,na,h,al');
  assert.equal(result.headline, `${result.cec.toFixed(2)} cmol(+)/kg`);
}
assert.equal(kinds.golden, 8, 'eight golden cases');
assert.equal(kinds.boundary, 4, 'four boundary cases');
assert.equal(kinds.validation, 12, 'twelve validation cases');
assert.equal(record.testCases.length, 24, 'twenty-four catalog cases');

// The published worked example (Iowa State) is the model anchor: 4.88 + 1.75 +
// 0.31 + 2.40 = 9.34 meq/100 g, 6.94 / 9.34 = 74.3% base saturation.
assert.equal(run({}).cec, 9.34, 'worked example CEC');
assert.equal(run({}).bases, 6.94, 'worked example bases');
assert.equal(run({}).acidity, 2.4, 'worked example acidity');
assert.equal(run({}).baseSaturation, 74.3, 'worked example base saturation');
assert.equal(run({}).esp, 0, 'worked example ESP');
assert.equal(run({}).sodic, false, 'worked example is not sodic');

// ---- Independent model: BigInt arithmetic, remainder-compare rounding. ----
const CHARGE = { ca: 2n, mg: 2n, k: 1n, na: 1n, h: 1n, al: 3n };
const MASS = { ca: 40078n, mg: 24305n, k: 39098n, na: 22990n, h: 1008n, al: 26982n };
const ATOMS = ['ca', 'mg', 'k', 'na', 'h', 'al'];

function roundDiv(num, den) {
  if (num < 0n) return -roundDiv(-num, den);
  const quotient = num / den;
  const remainder = num % den;
  return remainder * 2n >= den ? quotient + 1n : quotient;
}

function milli(raw) {
  if (raw === undefined || raw === null) return null;
  if (typeof raw === 'number') return Math.round(raw * 1000);
  const text = String(raw).trim();
  if (text === '') return 0;
  return Math.round(Number(text.replace(/\u2212/g, '-').replace(',', '.')) * 1000);
}

function reference(input) {
  const unit = input.unit || 'cmol';
  const defaults = { ca: '4.88', mg: '1.75', k: '0.31', na: '0', h: '2.40', al: '0' };
  const micro = {};
  let total = 0n;
  for (const key of ATOMS) {
    const raw = input[key];
    const value = milli(raw === undefined || raw === null ? defaults[key] : raw);
    const m = unit === 'cmol'
      ? BigInt(value) * 1000n
      : roundDiv(BigInt(value) * CHARGE[key] * 100000n, MASS[key]);
    micro[key] = m;
    total += m;
  }
  const bases = micro.ca + micro.mg + micro.k + micro.na;
  const acidity = micro.h + micro.al;
  const out = {
    cec: Number(roundDiv(total, 10000n)) / 100,
    bases: Number(roundDiv(bases, 10000n)) / 100,
    acidity: Number(roundDiv(acidity, 10000n)) / 100,
    baseSaturation: Number(roundDiv(bases * 1000n, total)) / 10,
    esp: Number(roundDiv(micro.na * 1000n, total)) / 10,
    sodic: micro.na * 100n > total * 15n
  };
  for (const key of ATOMS) {
    out[key] = Number(roundDiv(micro[key], 10000n)) / 100;
    out[key + 'Share'] = Number(roundDiv(micro[key] * 1000n, total)) / 10;
  }
  const measured = milli(input.measuredCec);
  if (measured === null) {
    out.measuredCec = null;
    out.measuredDifference = null;
    out.measuredDifferencePercent = null;
    out.measuredBaseSaturation = null;
    out.measuredEsp = null;
    out.measuredSodic = null;
    out.warningCodes = [];
  } else {
    const meas = BigInt(measured) * 1000n;
    const diff = total - meas;
    out.measuredCec = measured / 1000;
    out.measuredDifference = Number(roundDiv(diff, 10000n)) / 100;
    out.measuredDifferencePercent = Number(roundDiv(diff * 1000n, meas)) / 10;
    out.measuredBaseSaturation = Number(roundDiv(bases * 1000n, meas)) / 10;
    out.measuredEsp = Number(roundDiv(micro.na * 1000n, meas)) / 10;
    out.measuredSodic = micro.na * 100n > meas * 15n;
    out.warningCodes = [];
    if (meas < bases) out.warningCodes.push('below-bases');
    else if ((diff < 0n ? -diff : diff) * 5n > meas) out.warningCodes.push('gap');
  }
  return out;
}

const warningText = {
  'below-bases': 'below the sum of exchangeable bases',
  gap: 'more than 20%'
};

let seed = 20261220;
const random = () => {
  seed = (seed * 48271) % 2147483647;
  return seed / 2147483647;
};
const randomInt = (min, max) => min + Math.floor(random() * (max - min + 1));

let randomCases = 0;
for (let round = 0; round < 200; round++) {
  const unit = round % 4 === 0 ? 'mgkg' : 'cmol';
  const input = { unit };
  for (const key of ATOMS) {
    const thousandths = unit === 'cmol'
      ? randomInt(0, 400000)
      : randomInt(0, 40000000);
    input[key] = (thousandths / 1000).toFixed(3);
  }
  if (random() < 0.4) {
    input.measuredCec = (randomInt(500, 499999) / 1000).toFixed(3);
  }
  const actual = run(input);
  const expected = reference(input);
  for (const key of keys) {
    assert.equal(actual[key], expected[key], `${JSON.stringify(input)} ${key}`);
  }
  assert.equal(actual.cations.length, 6, 'six cations');
  assert.equal(actual.cations.length, 6);
  const mappedWarnings = Array.from(actual.warnings, (text) => {
    const code = Object.keys(warningText).find((name) => text === C.MESSAGES[name === 'gap' ? 'measuredGap' : 'measuredBelowBases']);
    return code || 'unknown';
  });
  assert.deepEqual(mappedWarnings, expected.warningCodes, `${JSON.stringify(input)} warnings`);
  randomCases++;
}
assert.equal(randomCases, 200);

// ---- Notation, defaults, notes and the number branch. ----
assert.deepEqual(run({}), run({ unit: 'cmol', ca: '4.88', mg: '1.75', k: '0.31', na: '0', h: '2.40', al: '0' }),
  'empty input takes the documented defaults');
assert.equal(run({ ca: 4.88, mg: 1.75, k: 0.31, na: 0, h: 2.4, al: 0 }).cec, 9.34, 'integer numbers equal their strings');
assert.equal(run({ ca: '4,88' }).cec, 9.34, 'decimal comma');
assert.equal(run({ ca: '4.88e0' }).cec, 9.34, 'exponent notation');
assert.equal(run({ ca: ' 4.88 ' }).cec, 9.34, 'spaces are trimmed');
assert.equal(run({ ca: '4.880' }).cec, 9.34, 'trailing zeros are accepted');
assert.equal(run({ ca: '4.8800' }).cec, 9.34, 'four trailing zeros are three decimals');
assert.ok(failure({ ca: '\u22121' }).includes('between 0 and 500 cmol(+)/kg'), 'unicode minus is read as a sign');
assert.ok(failure({ ca: 4.8812 }).includes('at most three decimal places'), 'number precision is checked');
assert.ok(failure({ ca: Infinity }).includes('as a number'), 'non-finite number is refused');
assert.ok(failure({ ca: '1e999' }).includes('as a number'), 'overflowing exponent is refused');
assert.ok(failure({ measuredCec: '9.3456' }).includes('at most three'), 'four decimal places on the measured CEC are refused');
assert.equal(run({ measuredCec: '9.3400' }).measuredCec, 9.34, 'trailing zeros on the measured CEC are accepted');
assert.equal(run({ measuredCec: ' 9.34 ' }).measuredDifference, 0, 'spaces around the measured CEC are trimmed');
assert.equal(run({ unit: 'cmol', ca: '', mg: '1', k: '0', na: '0', h: '0', al: '0' }).cec, 1, 'blank calcium counts as zero');
assert.ok(failure({ ca: '', mg: '', k: '', na: '', h: '', al: '', measuredCec: '10' }).includes('at least one exchangeable cation'),
  'a blank soil is refused even when a measured CEC is given');
assert.ok(failure({ ca: '0', mg: '0', k: '0', na: '0', h: '0', al: '0', measuredCec: '10' }).includes('at least one exchangeable cation'),
  'six zeros are refused even when a measured CEC is given');

// Notes and warnings carry the interpretation rules.
const dflt = run({});
assert.ok(dflt.notes.some((text) => text.includes('shares add to 99.9%')), 'default shares round to 99.9% and say so');
assert.ok(dflt.notes.every((text) => !text.includes('No exchangeable acidity')), 'default has acidity');
assert.equal(dflt.warnings.length, 0, 'default carries no warning');
assert.deepEqual({ ...dflt.cations[0] }, { key: 'ca', name: 'Calcium', entered: 4.88, cmol: 4.88, share: 52.2 }, 'calcium row');
assert.equal(dflt.cations[3].name, 'Sodium', 'sodium row');
assert.equal(dflt.cations[5].name, 'Aluminium', 'aluminium row');
const noAcidity = run({ ca: '12.5', mg: '3.1', k: '0.45', na: '0.08', h: '', al: '' });
assert.equal(noAcidity.acidity, 0, 'blank hydrogen and aluminium are zero');
assert.equal(noAcidity.baseSaturation, 100, 'no acidity means 100% base saturation');
assert.ok(noAcidity.notes.some((text) => text.includes('No exchangeable acidity')), 'no-acidity note');
assert.ok(!noAcidity.notes.some((text) => text.includes('shares add to')), 'no rounding note when shares total 100.0%');
const boundary = run({ ca: '6', mg: '1', k: '1.5', na: '1.5', h: '0', al: '0' });
assert.equal(boundary.esp, 15, 'exact ESP is 15.0');
assert.equal(boundary.sodic, false, 'exactly 15% is not sodic');
assert.equal(boundary.onBoundary, true, 'exactly 15% is on the boundary');
assert.ok(boundary.notes.some((text) => text.includes('sits on the boundary')), 'boundary note');
const justAbove = run({ ca: '6', mg: '1', k: '1.499', na: '1.501', h: '0', al: '0' });
assert.equal(justAbove.esp, 15, 'just above 15% rounds to 15.0');
assert.equal(justAbove.sodic, true, 'just above 15% is sodic');
assert.ok(justAbove.notes.some((text) => text.includes('just above 15%')), 'just-above note');
const sodicCase = run({ ca: '2', mg: '0.5', k: '0.2', na: '1.5', h: '0', al: '0' });
assert.ok(sodicCase.notes.some((text) => text.includes('Handbook 60')), 'sodic note names the source');
const inPpm = run({ unit: 'mgkg', ca: '975', mg: '210', k: '120', na: '0', h: '24.19', al: '0' });
assert.equal(inPpm.cec, 9.3, 'ppm example converts to 9.30');
assert.equal(inPpm.baseSaturation, 74.2, 'ppm example base saturation 74.2%');
assert.ok(inPpm.notes.some((text) => text.includes('mg/kg were converted')), 'mg/kg conversion note');
assert.ok(inPpm.notes.some((text) => text.includes('IUPAC')), 'mg/kg note names the atomic weights');
assert.equal(inPpm.cations[0].entered, 975, 'entered value is kept for the table');
assert.equal(inPpm.cations[0].cmol, 4.87, 'ppm calcium converts to 4.87');
const gapCase = run({ measuredCec: '12' });
assert.equal(gapCase.measuredDifference, -2.66, 'signed difference');
assert.equal(gapCase.measuredDifferencePercent, -22.2, 'signed percentage');
assert.equal(gapCase.measuredBaseSaturation, 57.8, 'base saturation on the measured CEC');
assert.equal(gapCase.measuredSodic, false, 'sodicity on the measured CEC');
assert.ok(gapCase.warnings.length === 1 && gapCase.warnings[0].includes('more than 20%'), 'gap warning');
const belowCase = run({ ca: '2', mg: '0.5', k: '0.2', na: '0.1', h: '0.2', al: '0', measuredCec: '2.5' });
assert.ok(belowCase.warnings[0].includes('below the sum of exchangeable bases'), 'below-bases warning');
assert.equal(belowCase.measuredBaseSaturation, 112, 'base saturation above 100% is shown with the warning');
const quietCase = run({ measuredCec: '8' });
assert.equal(quietCase.measuredDifferencePercent, 16.8, 'a 16.8% gap');
assert.equal(quietCase.measuredBaseSaturation, 86.8, 'a half-up tie on the measured base saturation');
assert.equal(quietCase.warnings.length, 0, 'a gap under 20% carries no warning');
const disagree = run({ ca: '6', mg: '1', k: '1', na: '1', h: '1', al: '0', measuredCec: '6' });
assert.equal(disagree.sodic, false, 'summation ESP 10% is not sodic');
assert.equal(disagree.measuredEsp, 16.7, 'measured ESP 16.7%');
assert.equal(disagree.measuredSodic, true, 'measured CEC makes the soil sodic');
assert.ok(disagree.notes.some((text) => text.includes('disagree on sodicity')), 'disagreement note');

// ---- Page contract. ----
assert.ok(html.includes('<html lang="en">'));
assert.equal((html.match(/<script/g) || []).length, 3, 'one inline script plus theme-init and app.js');
assert.equal((html.match(/<script(?![^>]*\bsrc=)/g) || []).length, 1, 'exactly one inline script');
assert.ok(!/(?:src|href)="https?:\/\//.test(html), 'no external assets');
for (const forbidden of ['fetch(', 'XMLHttpRequest', 'localStorage', 'sessionStorage', 'WebSocket', 'indexedDB', 'navigator.sendBeacon']) {
  assert.ok(!html.includes(forbidden), `offline page does not use ${forbidden}`);
}
assert.equal((html.match(/<input\b/g) || []).length, 7, 'six cation fields and the measured CEC field');
assert.equal((html.match(/<select\b/g) || []).length, 1, 'one unit selector');
for (const id of ['ca', 'mg', 'k', 'na', 'h', 'al', 'measured-cec', 'unit']) {
  assert.ok(html.includes(`<label for="${id}">`), `label for ${id}`);
  assert.ok(html.includes(`id="${id}"`), `control ${id}`);
}
assert.ok(/id="cec-out" aria-live="polite"/.test(html), 'live result region');
assert.ok(/id="cec-err" role="alert" aria-live="polite"/.test(html), 'alert region');
assert.ok(/id="cec-warn" role="status"/.test(html), 'live warning region');
assert.ok(/<button type="submit">Calculate CEC<\/button>/.test(html), 'submit button');
assert.ok(/<button type="button" class="ghost" id="cec-example">Example<\/button>/.test(html), 'example button');
assert.ok(/<button type="button" class="ghost" id="cec-clear">Clear<\/button>/.test(html), 'clear button');
assert.ok(html.includes('cmol(+)/kg') && html.includes('meq/100 g') && html.includes('Handbook 60'), 'notes carry the units and the source');
assert.ok(html.includes('1.0080') && html.includes('26.982') && html.includes('IUPAC'), 'notes carry the atomic weights');
assert.ok(html.includes('15%') && html.includes('100,000 mg/kg'), 'notes carry the boundary and the ppm limit');
assert.ok(!/←\s*(?:All tools|Back to all tools)/.test(html), 'no page-level back link');

// ---- Catalog integrity and duplicate-name guard. ----
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
assert.equal(catalog.tools.length, 3112, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2850, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Civil & Geotechnical Engineering').length, 81,
  'Civil & Geotechnical Engineering count');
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

console.log(`${slug}: ${record.testCases.length} catalog cases, ${randomCases} random soil tests match the independent model, notation and page contract green`);
