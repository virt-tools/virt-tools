/* Dissolved oxygen saturation: replays every catalog case, recomputes the solubility and the
   percent of saturation from an independently written Benson-Krause evaluation, checks the
   published table anchors, the refusals and the offline page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'dissolved-oxygen-saturation-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* dissolved-oxygen-core:start */';
const endMarker = '/* dissolved-oxygen-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|navigator\.|fetch\(|localStorage|XMLHttpRequest/.test(core),
  'the core stays free of DOM, storage and network access');

const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = DissolvedOxygenCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(catalog.tools.length, 2824, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2563, 'public tools');
assert.equal(entry.category, 'Environment', 'category');
assert.equal(entry.risk, 'low', 'risk');
assert.equal(entry.maturity, 'draft', 'maturity');
assert.equal(entry.sources.length, 2, 'the solubility method and a worked check are cited');
assert.ok(entry.sources.every((source) => /^https:\/\//.test(source.url)), 'sources are https');
assert.ok(entry.testCases.length >= 20, `expected at least 20 cases, found ${entry.testCases.length}`);
for (const kind of ['golden', 'boundary', 'validation']) {
  assert.ok(entry.testCases.some((testCase) => testCase.kind === kind), `${kind} cases are pinned`);
}
assert.equal(new Set(catalog.tools.map((tool) => tool.slug)).size, catalog.tools.length,
  'no duplicate slugs');

const close = (actual, expected, message) => {
  assert.ok(Number.isFinite(actual), `${message}: not a finite number`);
  const tolerance = Math.max(1e-9, Math.abs(expected) * 1e-9);
  assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: ${actual} vs ${expected}`);
};

// ---- An independent evaluation of the same published equation, written from the coefficients.
const solubility = (celsius, salinity) => {
  const kelvin = celsius + 273.15;
  const inverse = 1 / kelvin;
  const ln = -139.34411
    + 157570.1 * inverse
    - 66423080 * inverse ** 2
    + 12438000000 * inverse ** 3
    - 862194900000 * inverse ** 4
    - salinity * (0.017674 - 10.754 * inverse + 2140.6 * inverse ** 2);
  return Math.exp(ln);
};

// ---- Published table anchors: air-saturation concentration of fresh water at 1 atm, mg/L.
const published = {
  0: 14.62, 5: 12.77, 10: 11.29, 15: 10.08, 20: 9.09, 25: 8.26, 30: 7.56, 35: 6.95, 40: 6.41
};
for (const [celsius, value] of Object.entries(published)) {
  const actual = C.saturationAt(Number(celsius), 0);
  assert.ok(Math.abs(actual - value) <= 0.005,
    `${celsius} °C matches the published table: ${actual} vs ${value}`);
}
// Seawater check from the cited reference: 8.135 mg/L at 15 °C and 35 g/kg.
assert.ok(Math.abs(C.saturationAt(15, 35) - 8.135) <= 0.001,
  'seawater at 15 °C and 35 g/kg');

// ---- Catalog cases: every golden, boundary and refusal.
for (const testCase of entry.testCases) {
  const label = testCase.name;
  if (testCase.expected.error) {
    assert.throws(() => C.compute(testCase.input), (error) => error.message === testCase.expected.error, label);
    continue;
  }
  const result = C.compute(testCase.input);
  for (const [key, value] of Object.entries(testCase.expected)) {
    if (value === null) {
      assert.equal(result[key], null, `${label}: ${key}`);
    } else if (typeof value === 'boolean') {
      assert.equal(result[key], value, `${label}: ${key}`);
    } else if (typeof value === 'string') {
      assert.equal(result[key], value, `${label}: ${key}`);
    } else {
      close(result[key], value, `${label}: ${key}`);
    }
  }
}

// ---- Every accepted case agrees with the independent evaluation of the equation.
const readNumber = (raw) => Number(String(raw == null ? '' : raw).replace(/[\s_]/g, ''));
for (const testCase of entry.testCases) {
  if (testCase.expected.error) continue;
  const result = C.compute(testCase.input);
  const salinity = String(testCase.input.salinity).replace(/[\s_]/g, '') === ''
    ? 0 : readNumber(testCase.input.salinity);
  const celsius = testCase.input.unit === 'F'
    ? (readNumber(testCase.input.temperature) - 32) * 5 / 9
    : readNumber(testCase.input.temperature);
  close(result.celsius, celsius, `${testCase.name}: celsius`);
  close(result.saturation, solubility(celsius, salinity), `${testCase.name}: saturation`);
  if (result.measured === null) {
    assert.equal(result.percentSaturation, null, `${testCase.name}: no percent without a reading`);
    assert.equal(result.deficit, null, `${testCase.name}: no deficit without a reading`);
    assert.equal(result.status, null, `${testCase.name}: no status without a reading`);
    continue;
  }
  close(result.percentSaturation, result.measured / result.saturation * 100,
    `${testCase.name}: percent of saturation`);
  close(result.deficit, result.saturation - result.measured, `${testCase.name}: deficit`);
  assert.equal(result.status,
    result.measured > result.saturation ? 'above' : (result.measured < result.saturation ? 'below' : 'at'),
    `${testCase.name}: status`);
}

// ---- Fahrenheit and Celsius describe the same water.
for (const celsius of [0, 4, 10, 20, 37.5, 40]) {
  const fromF = C.compute({ temperature: String(celsius * 9 / 5 + 32), unit: 'F', salinity: '0', measured: '' });
  close(fromF.celsius, celsius, `${celsius} °C read back from Fahrenheit`);
  close(fromF.saturation, C.saturationAt(celsius, 0), `${celsius} °C in Fahrenheit saturates alike`);
}

// ---- Saturation falls with warmth and with salt.
const fresh = [0, 10, 20, 30, 40].map((t) => C.saturationAt(t, 0));
for (let i = 1; i < fresh.length; i += 1) {
  assert.ok(fresh[i] < fresh[i - 1], 'warmer fresh water holds less oxygen');
}
for (const salinity of [0, 5, 20, 40]) {
  if (salinity === 0) continue;
  assert.ok(C.saturationAt(20, salinity) < C.saturationAt(20, salinity - 5),
    'saltier water holds less oxygen');
}

// ---- A reading equal to the solubility is exactly at saturation.
const exact = C.compute({ temperature: '20', unit: 'C', salinity: '0', measured: String(C.saturationAt(20, 0)) });
assert.equal(exact.status, 'at', 'an equal reading is at saturation');
close(exact.percentSaturation, 100, 'an equal reading is 100%');
close(exact.deficit, 0, 'an equal reading has no deficit');

// ---- Supersaturation is reported, not clamped.
const above = C.compute({ temperature: '20', unit: 'C', salinity: '0', measured: '15' });
assert.equal(above.status, 'above', 'a high reading is supersaturated');
assert.ok(above.percentSaturation > 100, 'supersaturation exceeds 100%');
assert.ok(above.deficit < 0, 'the deficit is negative above saturation');

// ---- Formatting helpers.
assert.equal(C.fixed(9.0924, 2), '9.09', 'two decimals');
assert.equal(C.fixed(20, 3), '20', 'trailing zeros are dropped');
assert.equal(C.fixed(0.5, 3), '0.5', 'small values keep their digits');
assert.equal(C.percentText(90.24), '90.2%', 'one decimal above one percent');
assert.equal(C.percentText(0.4), '0.4%', 'a small percentage stays visible');
assert.equal(C.percentText(0), '0%', 'zero is shown as zero');
assert.equal(C.percentText(132.03), '132%', 'a whole percentage drops the decimal');

// ---- Refusals beyond the catalog cases.
assert.throws(() => C.compute({ temperature: '105', unit: 'F', salinity: '0', measured: '' }),
  /Enter a water temperature from 0 °C to 40 °C/, '105 °F is outside the range');
assert.throws(() => C.compute({ temperature: '20', unit: 'C', salinity: 'sea', measured: '' }),
  /"sea" is not a number for the salinity/, 'a word salinity is refused');
assert.throws(() => C.compute({ temperature: '20', unit: 'C', salinity: '0', measured: '1e2' }),
  /is not a number for the measured dissolved oxygen/, 'exponent notation is refused');
assert.throws(() => C.compute({ temperature: '20', unit: 'C', salinity: '0', measured: 'x' }),
  /is not a number for the measured dissolved oxygen/, 'text is refused');
assert.equal(C.compute({ temperature: '20', unit: 'C', salinity: '  ', measured: '' }).salinity, 0,
  'whitespace salinity is fresh water');

// ---- Copy text carries the numbers and nothing else.
const copy = C.copyText(C.compute({ temperature: '20', unit: 'C', salinity: '0', measured: '8.2' }));
assert.ok(copy.startsWith('Dissolved oxygen saturation'), 'copy names the tool');
assert.equal(copy.split('\n').length, 4, 'copy is four plain lines');
assert.ok(copy.includes('9.092 mg/L'), 'copy gives the saturation value');
assert.ok(copy.includes('90.2%'), 'copy gives the percent of saturation');
assert.ok(copy.includes('salinity 0 g/kg'), 'copy records the salinity');
assert.ok(!/[<>]/.test(copy), 'copy carries no markup');

// ---- Determinism.
const once = JSON.stringify(C.compute({ temperature: '17.5', unit: 'C', salinity: '3.5', measured: '7.1' }));
const twice = JSON.stringify(C.compute({ temperature: '17.5', unit: 'C', salinity: '3.5', measured: '7.1' }));
assert.equal(once, twice, 'deterministic result');

// ---- Page contract: one self-contained page, shared shell, no remote resources.
assert.ok(/<html lang="en">/.test(html), 'language declared');
assert.ok(html.includes('name="viewport"'), 'viewport declared');
assert.ok(html.includes('/assets/style.css'), 'shared stylesheet');
assert.ok(html.includes('<div id="site-header"></div>'), 'shared header mount');
assert.ok(html.includes('/assets/app.js'), 'shared app script');
assert.ok(/<main[\s>]/.test(html), 'main landmark');
assert.ok(/<h1[^>]*>Dissolved Oxygen Saturation Calculator<\/h1>/.test(html), 'page heading');
assert.ok(!/<script[^>]+src="(?:https?:)?\/\//.test(html), 'no remote scripts');
assert.ok(!/fetch\(|XMLHttpRequest|localStorage/.test(html.slice(html.indexOf('<body>'))),
  'no network or storage in the page');
assert.ok(!/<form[^>]+action=/.test(html), 'the form does not post anywhere');
for (const id of ['temp', 'unit', 'salinity', 'measured']) {
  assert.ok(html.includes(`id="${id}"`), `control ${id}`);
}
assert.ok(html.includes('<label for="temp">'), 'temperature label');
assert.ok(html.includes('<label for="salinity">'), 'salinity label');
assert.ok(html.includes('<label for="measured">'), 'reading label');
assert.ok(html.includes('aria-label="Temperature unit"'), 'unit select is labelled');
assert.ok(html.includes('role="alert"'), 'error region is announced');
assert.ok(html.includes('aria-live="polite"'), 'result region is announced');
assert.ok(html.includes('@media (max-width:360px)'), 'small-screen rule present');

console.log(`dissolved oxygen: ${entry.testCases.length} catalog cases, table anchors and the definition checks passed`);
