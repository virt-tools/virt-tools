/* Regression checks for the hydrometer temperature correction: the shipped catalog cases,
   an independent water-density model (CIPM-2007 / Tanaka) over a generated sweep, the
   identities the ratio must satisfy, the published correction chart, unit invariance, the
   sweep table, the refusals, the formatters and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'hydrometer-temperature-correction';
const pagePath = path.join(root, 'frontend/tools', slug, 'index.html');
const html = fs.readFileSync(pagePath, 'utf8');
const startMark = '/* hydrometer-core:start */';
const endMark = '/* hydrometer-core:end */';
const start = html.indexOf(startMark);
const end = html.indexOf(endMark);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMark.length);
assert.ok(!/document\.|window\.|localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = HydrometerCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.category, 'Food');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.sources.length, 2, 'the correction is cited to a published chart and a density table');
for (const source of record.sources) {
  assert.ok(/^https:\/\//.test(source.url), 'source url is absolute https: ' + source.url);
  assert.ok(source.title.length > 40, 'source title says what the page supports');
}
assert.ok(record.method.length > 400 && record.method.length < 2200, 'method is a full explanation');
assert.ok(record.guidance.length > 80 && record.guidance.length < 500, 'guidance fits the banner');
assert.ok(record.testCases.filter((one) => one.kind === 'golden').length >= 5);
assert.ok(record.testCases.filter((one) => one.kind === 'boundary').length >= 3);
assert.ok(record.testCases.filter((one) => one.kind === 'validation').length >= 8);
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'one record for the slug');
assert.equal(catalog.tools.filter((tool) => tool.name === record.name).length, 1, 'one record for the name');

// No other record claims the name or an alias, and no other tool is the hydrometer correction.
for (const other of catalog.tools) {
  if (other.slug === slug) continue;
  assert.notEqual(other.name.toLowerCase(), record.name.toLowerCase(), 'name is unique: ' + other.slug);
  const aliases = (other.aliases || []).map((value) => value.toLowerCase());
  for (const alias of record.aliases) {
    assert.ok(!aliases.includes(alias.toLowerCase()), 'alias is unique: ' + alias + ' in ' + other.slug);
  }
  for (const tag of ['gravity', 'correction']) {
    assert.ok(!(other.tags || []).includes(tag), tag + ' tag is unique: ' + other.slug);
  }
}

const failure = (input) => {
  try {
    C.compute(input);
  } catch (error) {
    return error.message;
  }
  return null;
};

// ---- Library surface.
assert.deepEqual(Array.from(C.FIELDS), ['reading', 'unit', 'sample', 'cal']);
assert.deepEqual(Array.from(C.BOUNDS.reading), [0.95, 1.2]);
assert.deepEqual(Array.from(C.BOUNDS.celsius), [0, 50]);
assert.deepEqual(Array.from(C.SWEEP_C), [5, 10, 15, 20, 25, 30, 40, 50]);
assert.ok(Math.abs(C.density(20) - 998.2063) < 1e-4, 'water density at 20 C');

// ---- Catalog cases replay through the core.
for (const testCase of record.testCases) {
  if (testCase.expectedError !== undefined) {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const result = JSON.parse(JSON.stringify(C.compute(testCase.input)));
  for (const [key, value] of Object.entries(testCase.expected)) {
    assert.equal(result[key], value, testCase.name + ': ' + key);
  }
}

// ---- Independent water-density model: CIPM-2007 / Tanaka et al. (2001).
//      A different published formulation from the page's Bigg quintic, so agreeing values
//      mean the polynomial is right rather than the page agreeing with itself.
const A1 = -3.983035;
const A2 = 301.797;
const A3 = 522528.9;
const A4 = 69.34881;
const A5 = 999.974950;
const tanaka = (t) => A5 * (1 - (((t + A1) ** 2) * (t + A2)) / (A3 * (t + A4)));
const toC = (value, unit) => (unit === 'f' ? (value - 32) * 5 / 9 : value);
const model = (reading, unit, sample, cal) => {
  const corr = reading * tanaka(toC(cal, unit)) / tanaka(toC(sample, unit));
  return corr;
};

// The two formulations agree to a few parts per million, so a displayed fourth decimal
// may differ by one step and nothing more.
let seed = 20261216;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
let swept = 0;
while (swept < 160) {
  const unit = swept % 2 === 0 ? 'c' : 'f';
  const reading = 0.95 + rnd() * 0.25;
  const sample = 0 + rnd() * 50;
  const cal = 0 + rnd() * 50;
  const input = {
    reading: reading.toFixed(3),
    unit,
    sample: (unit === 'f' ? sample * 9 / 5 + 32 : sample).toFixed(2),
    cal: (unit === 'f' ? cal * 9 / 5 + 32 : cal).toFixed(2)
  };
  const got = C.compute(input);
  const want = model(Number(input.reading), unit, Number(input.sample), Number(input.cal));
  assert.ok(Math.abs(got.corrected - want) <= 1.5e-4,
    'corrected gravity for ' + JSON.stringify(input) + ': ' + got.corrected + ' vs ' + want);
  assert.ok(Math.abs(got.points - (want - Number(input.reading)) * 1000) <= 0.2,
    'points for ' + JSON.stringify(input) + ': ' + got.points);
  swept += 1;
}

// ---- Identities the ratio has to satisfy.
const same = C.compute({ reading: '1.050', unit: 'c', sample: '20', cal: '20' });
assert.equal(same.corrected, 1.05, 'a sample at the calibration temperature is unchanged');
assert.equal(same.points, 0);
const warm = C.compute({ reading: '1.040', unit: 'c', sample: '30', cal: '20' });
const warmer = C.compute({ reading: '1.040', unit: 'c', sample: '45', cal: '20' });
const cold = C.compute({ reading: '1.040', unit: 'c', sample: '5', cal: '20' });
assert.ok(warm.corrected > 1.04 && warmer.corrected > warm.corrected, 'warmer samples correct upwards');
assert.ok(cold.corrected < 1.04, 'a colder sample corrects downwards');
const swapped = C.compute({ reading: '1.040', unit: 'c', sample: '20', cal: '30' });
assert.ok(Math.abs(swapped.points + warm.points) < 0.05, 'swapping the two temperatures inverts the correction');
assert.ok(Math.abs((C.density(20) / C.density(30)) * (C.density(30) / C.density(20)) - 1) < 1e-12,
  'the density ratios are reciprocal');
// A heavier sample is corrected by a bigger absolute amount, the ratio being the same.
const heavy = C.compute({ reading: '1.100', unit: 'c', sample: '30', cal: '20' });
assert.ok(Math.abs(heavy.factor - warm.factor) < 1e-12, 'the factor does not depend on the reading');
assert.ok(heavy.points > warm.points, 'the same ratio moves a heavier reading further');

// ---- The published correction chart (15 C standard, reading 1.000).
const chart = { 0: -0.0007, 5: -0.0009, 10: -0.0006, 15: 0.0, 20: 0.0009, 25: 0.0021,
  30: 0.0035, 35: 0.0051, 40: 0.0069, 45: 0.0089 };
for (const [celsius, delta] of Object.entries(chart)) {
  const row = C.compute({ reading: '1.000', unit: 'c', sample: celsius, cal: '15' });
  assert.ok(Math.abs(row.correction - delta) <= 0.0003,
    'chart row at ' + celsius + ' C: ' + row.correction + ' vs ' + delta);
}
// The chart's worked example: 1.042 at 108 F on a 59 F hydrometer is 1.050 at 3 decimals.
const example = C.compute({ reading: '1.042', unit: 'f', sample: '108', cal: '59' });
assert.equal(C.sgText(example.corrected).slice(0, 6), '1.0501');
assert.equal(Number(example.corrected.toFixed(3)), 1.05, 'the worked example rounds to 1.050');

// ---- The same physical sample reads the same in either unit.
const inC = C.compute({ reading: '1.048', unit: 'c', sample: '32', cal: '20' });
const inF = C.compute({ reading: '1.048', unit: 'f', sample: '89.6', cal: '68' });
assert.equal(inC.corrected, inF.corrected, 'unit invariance of the corrected gravity');
assert.equal(inC.points, inF.points, 'unit invariance of the points');
assert.equal(inC.densitySample, inF.densitySample, 'unit invariance of the sample density');

// ---- The sweep table repeats the calculation at each sample temperature.
const sweep = C.compute({ reading: '1.040', unit: 'c', sample: '25', cal: '20' });
assert.equal(sweep.rows.length, 8, 'one row per sweep temperature');
assert.deepEqual(Array.from(sweep.rows.map((row) => row.celsius)), [5, 10, 15, 20, 25, 30, 40, 50]);
const current = sweep.rows.filter((row) => row.current);
assert.equal(current.length, 1, 'exactly one row is the entered sample temperature');
assert.equal(current[0].celsius, 25, 'the entered sample marks its own row');
for (const row of sweep.rows) {
  const same = C.compute({ reading: '1.040', unit: 'c', sample: String(row.celsius), cal: '20' });
  assert.equal(row.sg, same.corrected, 'sweep row agrees with the calculation: ' + row.celsius);
  assert.equal(row.points, same.points, 'sweep points agree: ' + row.celsius);
}
const inFUnit = C.compute({ reading: '1.040', unit: 'f', sample: '77', cal: '68' });
assert.deepEqual(Array.from(inFUnit.rows.map((row) => row.shown)), [41, 50, 59, 68, 77, 86, 104, 122],
  'sweep temperatures are shown in the chosen unit');
assert.ok(inFUnit.rows.some((row) => row.current), 'the Fahrenheit sample still marks its row');
const offGrid = C.compute({ reading: '1.040', unit: 'c', sample: '33', cal: '20' });
assert.equal(offGrid.rows.filter((row) => row.current).length, 0, 'a sample off the grid marks no row');

// ---- Warnings start where the sugar and the top of the range take over.
assert.equal(C.compute({ reading: '1.040', unit: 'c', sample: '30', cal: '20' }).warning, null);
assert.ok(C.compute({ reading: '1.040', unit: 'c', sample: '45', cal: '20' }).warning);
assert.ok(C.compute({ reading: '1.100', unit: 'c', sample: '20', cal: '20' }).warning);
assert.equal(C.compute({ reading: '1.090', unit: 'c', sample: '20', cal: '20' }).warning, null);

// ---- Refusals.
assert.equal(failure({ reading: '', unit: 'c', sample: '30', cal: '20' }), 'Enter the hydrometer reading.');
assert.equal(failure({ reading: '1.040', unit: 'c', sample: '', cal: '20' }), 'Enter the sample temperature.');
assert.equal(failure({ reading: '1.040', unit: 'c', sample: '30', cal: '' }), 'Enter the calibration temperature.');
assert.equal(failure({ reading: 'abc', unit: 'c', sample: '30', cal: '20' }),
  'The hydrometer reading must be a number, such as 1.040.');
assert.equal(failure({ reading: '1,040', unit: 'c', sample: '30', cal: '20' }),
  'The hydrometer reading must be a number, such as 1.040.');
assert.equal(failure({ reading: '-1.040', unit: 'c', sample: '30', cal: '20' }),
  'The hydrometer reading must be a number, such as 1.040.');
assert.equal(failure({ reading: '0.9', unit: 'c', sample: '30', cal: '20' }),
  'The hydrometer reading must be between 0.95 and 1.2.');
assert.equal(failure({ reading: '1.3', unit: 'c', sample: '30', cal: '20' }),
  'The hydrometer reading must be between 0.95 and 1.2.');
assert.equal(failure({ reading: '1.040', unit: 'c', sample: '51', cal: '20' }),
  'The sample temperature must be between 0 and 50 degrees Celsius.');
assert.equal(failure({ reading: '1.040', unit: 'c', sample: '-1', cal: '20' }),
  'The sample temperature must be between 0 and 50 degrees Celsius.');
assert.equal(failure({ reading: '1.040', unit: 'f', sample: '123', cal: '60' }),
  'The sample temperature must be between 32 and 122 degrees Fahrenheit.');
assert.equal(failure({ reading: '1.040', unit: 'f', sample: '86', cal: '31' }),
  'The calibration temperature must be between 32 and 122 degrees Fahrenheit.');
assert.equal(failure({ reading: '1.040', unit: 'c', sample: 'warm', cal: '20' }),
  'The sample temperature must be a number, such as 20.');
assert.equal(failure({ reading: '1.040', unit: 'f', sample: 'warm', cal: '60' }),
  'The sample temperature must be a number, such as 68.');
assert.equal(failure({ reading: '0.95', unit: 'c', sample: '0', cal: '50' }), null, 'the box corners are accepted');
assert.equal(failure({ reading: '1.2', unit: 'f', sample: '122', cal: '32' }), null, 'the Fahrenheit corners are accepted');

// The error names the field that has to be fixed.
try {
  C.compute({ reading: '1.040', unit: 'c', sample: '30', cal: '80' });
  assert.fail('the range refusal did not throw');
} catch (error) {
  assert.equal(error.field, 'cal', 'the refusal names the calibration field');
}

// ---- Formatting helpers.
assert.equal(C.sgText(1.0427), '1.0427');
assert.equal(C.sgText(1.05), '1.0500');
assert.equal(C.sgText(0.9984), '0.9984');
assert.equal(C.readingText(1.04), '1.040');
assert.equal(C.readingText(1.0425), '1.0425');
assert.equal(C.readingText(0.95), '0.950');
assert.equal(C.pointsText(2.7), '+2.7');
assert.equal(C.pointsText(-1.6), '-1.6');
assert.equal(C.pointsText(0), '0.0');
assert.equal(C.pointsText(0.04), '0.0');
assert.equal(C.tempText(30, 'c'), '30 \u00b0C');
assert.equal(C.tempText(86, 'f'), '86 \u00b0F');
assert.equal(C.tempText(21.5, 'c'), '21.5 \u00b0C');

// ---- Page contract.
assert.ok(/<main>/.test(html), 'the page keeps the shared main element');
assert.ok(html.includes('[hidden]{display:none!important}'), 'hidden sections stay hidden under the shared table rules');
const inline = html.match(/<script(?![^>]*\bsrc=)[^>]*>/g) || [];
assert.equal(inline.length, 1, 'exactly one inline script');
const markup = html.replace(/<script[\s\S]*?<\/script>/g, '');
assert.ok(!/<\w+[^>]*\son[a-z]+\s*=/i.test(markup), 'no inline event handlers');
assert.ok(!/\b(?:fetch|XMLHttpRequest|localStorage|sessionStorage)\b/.test(markup), 'no network or storage calls');
assert.ok(!/https?:\/\//.test(markup), 'the page loads nothing off-site');
for (const id of ['reading', 'unit', 'sample', 'cal', 'hyd-form', 'out', 'facts', 'err', 'warn', 'sweep-body', 'sweep-title', 'sweep-table']) {
  assert.ok(html.includes('id="' + id + '"'), 'control ' + id + ' is present');
}
for (const id of ['reading', 'unit', 'sample', 'cal']) {
  assert.ok(new RegExp('<label[^>]*\\bfor="' + id + '"').test(html), 'label for ' + id);
}
const ids = (html.match(/\bid="[^"]+"/g) || []).map((value) => value.slice(4, -1));
assert.equal(new Set(ids).size, ids.length, 'every id is unique');
assert.ok(html.includes('aria-live="polite"'), 'the result region announces changes');
assert.ok(/water/i.test(markup) && /density/i.test(markup), 'the page states the model it uses');
assert.ok(/dissolved sugar/i.test(markup), 'the page says the sugar correction is larger');

// The shipped defaults match the core's own table and the markup's selected options.
const defaults = C.DEFAULTS;
for (const key of ['reading', 'sample', 'cal']) {
  assert.ok(new RegExp('id="' + key + '"[^>]*value="' + defaults[key].replace('.', '\\.') + '"').test(html),
    'the markup prefills ' + key + ' with the core default');
}
assert.equal((html.match(/<option[^>]*\bselected\b/g) || []).length, 1, 'exactly one option is selected');
assert.ok(/<option value="c" selected>/.test(html), 'Celsius is the default unit');

// The generated set carries the page and the record.
assert.ok(fs.existsSync(path.join(root, 'frontend/assets/tool-meta', slug + '.json')), 'generated meta exists');
assert.equal(catalog.tools.length, 3060, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2798, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Food').length, 78, 'Food count');

console.log('hydrometer-temperature-correction: ' + record.testCases.length + ' catalog cases, ' + swept +
  ' independent-model cases, identities, chart rows, sweep, unit and refusal checks passed');
