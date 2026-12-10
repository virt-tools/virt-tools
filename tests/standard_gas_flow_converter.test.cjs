/* Regression checks for the standard gas flow converter: every unit is checked
   against an independent molar model built from the published molar contents of
   a standard cubic foot and a normal and standard cubic metre, plus catalog
   replay and the page's accessible, offline contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const slug = 'standard-gas-flow-converter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* gas-flow-core:start */';
const endMarker = '/* gas-flow-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'gas flow core markers missing');
const core = html.slice(start, end + endMarker.length);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = GasFlowCore;', sandbox);
const C = sandbox.module.exports;
const defaults = { value: '1000', unit: 'scfm', pressure: '14.696', pressureUnit: 'psia', temperature: '60', temperatureUnit: 'f' };
const closeTo = (actual, expected, label, epsilon = 1e-9) => assert.ok(
  Math.abs(actual - expected) <= epsilon * Math.max(1, Math.abs(expected)),
  `${label}: ${actual} vs ${expected}`);

// Independent model: the published molar content of one standard cubic foot
// (1.1953 mol at 60 F and 14.696 psia), one normal cubic metre (1000/22.414 mol
// at 0 C) and one standard cubic metre (1000/23.645 mol at 15 C), with the
// actual-to-standard relation written as Vs = Va * P/Pref * Tref/T.
const SCF_MOL = 1.1953;
const NM3_MOL = 1000 / 22.414;
const SM3_MOL = 1000 / 23.645;
const FT3 = 0.028316846592;
const PSI = 6894.757293168;
const P_REF = 101325;
const T_REF_SCF = 288.7055555555555;
const T_REF_N = 273.15;
const toKelvin = (value, unit) => (unit === 'f' ? (value - 32) / 1.8 + 273.15 : value + 273.15);
function referenceModel(input) {
  const value = Number(String(input.value).replace(/,/g, ''));
  const pressure = Number(String(input.pressure).replace(/,/g, '')) *
    { psia: PSI, bara: 100000, kpaa: 1000 }[input.pressureUnit];
  const temperature = toKelvin(Number(String(input.temperature).replace(/,/g, '')), input.temperatureUnit);
  let moles;
  if (input.unit === 'scfm') moles = value * SCF_MOL;
  else if (input.unit === 'scfh') moles = value * SCF_MOL / 60;
  else if (input.unit === 'nm3h') moles = value * NM3_MOL / 60;
  else if (input.unit === 'sm3h') moles = value * SM3_MOL / 60;
  else if (input.unit === 'acfm') moles = value * (pressure / P_REF) * (T_REF_SCF / temperature) * SCF_MOL;
  else moles = (value / 60) * (pressure / P_REF) * (T_REF_N / temperature) * NM3_MOL;
  return {
    scfm: moles / SCF_MOL,
    scfh: moles / SCF_MOL * 60,
    nm3h: moles / NM3_MOL * 60,
    sm3h: moles / SM3_MOL * 60,
    acfm: (moles / SCF_MOL) * (P_REF / pressure) * (temperature / T_REF_SCF),
    am3h: (moles / NM3_MOL) * 60 * (P_REF / pressure) * (temperature / T_REF_N),
    molarPerHour: moles * 60 / 1000
  };
}

const calculate = (input) => C.parse({ ...defaults, ...(input || {}) });
const failure = (input) => {
  try { calculate(input); } catch (error) { return error.message; }
  return null;
};

const base = calculate({});
assert.equal(base.unit, 'scfm');
assert.equal(base.headlineUnit, 'nm3h');
assert.equal(base.headline, base.nm3hText);
closeTo(base.scfh, base.scfm * 60, 'SCFH is sixty times SCFM');
closeTo(base.nm3h / base.scfm, 1.60749, 'Nm3/h per SCFM', 1e-4);
closeTo(base.sm3h / base.nm3h, 288.15 / 273.15, 'Sm3/h per Nm3/h is the reference-temperature ratio', 2e-4);
// A standard cubic foot holds 1.1953 mol, so 1,000 SCFM is 71.72 kmol/h.
closeTo(base.molarPerHour, 1000 * 1.1953 * 60 / 1000, 'molar flow', 2e-4);
// Actual flow at the reference conditions must read back as standard flow.
const atReference = calculate({ unit: 'acfm' });
closeTo(atReference.acfm, 1000, 'ACFM at the reference conditions', 1e-4);
closeTo(atReference.scfm, 1000, 'SCFM from ACFM at the reference conditions', 1e-4);
// Rows never repeat the entered or headline unit and always end with molar flow.
for (const unit of C.UNIT_ORDER) {
  const result = calculate({ unit });
  const ids = result.rows.map((row) => row.id);
  assert.equal(ids.length, 5, `${unit} rows`);
  assert.ok(!ids.includes(result.unit), `${unit} row repeats the entered unit`);
  assert.ok(!ids.includes(result.headlineUnit), `${unit} row repeats the headline unit`);
  assert.equal(new Set(ids).size, ids.length, `${unit} duplicate rows`);
  assert.equal(ids[ids.length - 1], 'molar', `${unit} molar row must be last`);
  assert.ok(result.molarPerHour > 0, `${unit} molar flow must be positive`);
}
// Headline follows the other unit system.
for (const unit of ['scfm', 'scfh', 'acfm']) {
  assert.equal(calculate({ unit }).headlineUnit, 'nm3h', `${unit} headline`);
  assert.equal(calculate({ unit }).headlineLabel, 'normal cubic metres per hour', `${unit} headline label`);
}
for (const unit of ['nm3h', 'sm3h', 'am3h']) {
  assert.equal(calculate({ unit }).headlineUnit, 'scfm', `${unit} headline`);
  assert.equal(calculate({ unit }).headlineLabel, 'standard cubic feet per minute', `${unit} headline label`);
}

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const matches = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(matches.length, 1, 'catalog slug must exist exactly once');
const entry = matches[0];
assert.equal(entry.name, 'Standard Gas Flow Converter');
assert.equal(entry.category, 'Converters');
assert.equal(entry.subcategory, 'Conversion');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.reviewedAt, null);
assert.equal(entry.listed, true);
assert.equal(entry.legacyCategory, null);
assert.equal(new Set(entry.tags).size, entry.tags.length, 'duplicate tags');
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'duplicate aliases');
assert.ok(entry.method.length > 1000, 'method must document arithmetic, ranges and limits');
assert.equal(entry.sources.length, 2, 'both reference-condition sources must be cited');
for (const source of entry.sources) assert.match(source.url, /^https:\/\/en\.wikipedia\.org\/wiki\//);
assert.ok(entry.sources[0].title.includes('Standard cubic foot') && entry.sources[0].title.includes('1.1953'),
  'the scf source must name the molar content it supports');
const kinds = Object.fromEntries(['golden', 'boundary', 'validation'].map((kind) =>
  [kind, entry.testCases.filter((testCase) => testCase.kind === kind).length]));
assert.deepEqual(kinds, { golden: 8, boundary: 5, validation: 10 });
for (const testCase of entry.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure({ ...defaults, ...testCase.input }), testCase.expectedError, testCase.name);
    continue;
  }
  const input = { ...defaults, ...testCase.input };
  const result = calculate(input);
  const expected = testCase.expected;
  for (const [key, value] of Object.entries(expected)) {
    if (key === 'rows') {
      assert.equal(result.rows.length, value.length, `${testCase.name} row count`);
      result.rows.forEach((row, index) => {
        assert.equal(row.id, value[index].id, `${testCase.name} row ${index} id`);
        assert.equal(row.label, value[index].label, `${testCase.name} row ${index} label`);
        assert.equal(row.text, value[index].text, `${testCase.name} row ${index} text`);
        closeTo(row.value, value[index].value, `${testCase.name} row ${index} value`);
      });
    } else if (typeof value === 'number') {
      closeTo(result[key], value, `${testCase.name} ${key}`);
    } else {
      assert.equal(result[key], value, `${testCase.name} ${key}`);
    }
  }
  const oracle = referenceModel(input);
  for (const key of ['scfm', 'scfh', 'nm3h', 'sm3h', 'acfm', 'am3h']) {
    closeTo(result[key], oracle[key], `${testCase.name} oracle ${key}`, 5e-4);
  }
  closeTo(result.molarPerHour, oracle.molarPerHour, `${testCase.name} oracle molar`, 5e-4);
}

// Deterministic sweep over units, pressures, temperatures and flows.
let seed = 20261210;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const PRESSURE_UNITS = ['psia', 'bara', 'kpaa'];
const TEMPERATURE_UNITS = ['f', 'c'];
let sweeps = 0;
let refused = 0;
for (let index = 0; index < 500; index += 1) {
  const pressureUnit = PRESSURE_UNITS[index % 3];
  const temperatureUnit = TEMPERATURE_UNITS[index % 2];
  const input = {
    value: (random() * 200000).toFixed(3),
    unit: C.UNIT_ORDER[index % C.UNIT_ORDER.length],
    pressureUnit,
    temperatureUnit,
    pressure: pressureUnit === 'psia' ? (1 + random() * 499).toFixed(3)
      : pressureUnit === 'bara' ? (0.5 + random() * 60).toFixed(3)
        : (50 + random() * 4000).toFixed(2),
    temperature: index % 9 === 0
      ? (temperatureUnit === 'f' ? '-250' : '-150')
      : temperatureUnit === 'f' ? (-140 + random() * 1780).toFixed(2) : (-95 + random() * 990).toFixed(2),
  };
  let result;
  try {
    result = calculate(input);
  } catch (error) {
    refused += 1;
    assert.ok(/Temperature must be between|Pressure must be between/.test(error.message),
      `unexpected sweep error for ${JSON.stringify(input)}: ${error.message}`);
    continue;
  }
  const oracle = referenceModel({ ...defaults, ...input });
  for (const key of ['scfm', 'scfh', 'nm3h', 'sm3h', 'acfm', 'am3h']) {
    closeTo(result[key], oracle[key], `${JSON.stringify(input)} ${key}`, 5e-4);
  }
  closeTo(result.molarPerHour, oracle.molarPerHour, 'sweep molar', 5e-4);
  assert.ok(result.scfm >= 0 && result.acfm >= 0, 'flows cannot be negative');
  sweeps += 1;
}

// The published values the page relies on.
assert.ok(Math.abs(1 / C.molarVolume(C.TEMPERATURE_SCF, C.STANDARD_PRESSURE) * C.CUBIC_FOOT - 1.1953) < 1e-4,
  'one standard cubic foot must hold 1.1953 mol');
assert.ok(Math.abs(1 / C.molarVolume(C.TEMPERATURE_NORMAL, C.STANDARD_PRESSURE) - 44.615) < 5e-3,
  'one normal cubic metre must hold 44.615 mol');
assert.ok(Math.abs(1 / C.molarVolume(C.TEMPERATURE_STANDARD_15, C.STANDARD_PRESSURE) - 42.293) < 5e-3,
  'one standard cubic metre at 15 C must hold 42.293 mol');

// Exact parsing and the documented bounds.
assert.equal(failure({ value: ' 01000.0 ', pressure: ' 0014.696 ' }), null);
assert.equal(failure({ value: '1,000' }), null);
assert.equal(failure({ ...defaults, value: '1000000001' }),
  'That is above 1,000,000,000 in the entered unit, the range this converter covers.');
assert.equal(failure({ ...defaults, pressure: '0.9', pressureUnit: 'kpaa' }),
  'Pressure must be between 1 and 100,000 kPa absolute (0.145 and 14,504 psia).');
assert.equal(failure({ ...defaults, pressure: '1001', pressureUnit: 'bara' }),
  'Pressure must be between 1 and 100,000 kPa absolute (0.145 and 14,504 psia).');
assert.equal(failure({ ...defaults, temperature: '-100.5', temperatureUnit: 'c' }),
  'Temperature must be between -100 and 1,000 °C (173 and 1,273 K).');
assert.equal(failure({ ...defaults, temperature: '-149', temperatureUnit: 'f' }),
  'Temperature must be between -100 and 1,000 °C (173 and 1,273 K).');
// °F boundaries convert exactly: 1,832 °F is 1,000 °C.
assert.equal(failure({ ...defaults, temperature: '1832' }), null);
assert.equal(failure({ ...defaults, temperature: '1833' }),
  'Temperature must be between -100 and 1,000 °C (173 and 1,273 K).');

// The page stays self-contained, labelled, keyboard-operable and offline.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'no network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'no remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'no remote styles');
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'no inline event handlers');
assert.ok(html.includes('<form id="gas-flow-form"'), 'form missing');
assert.ok(html.includes('aria-live="polite"'), 'result region must be announced');
assert.ok(html.includes('role="alert"'), 'error region must be announced');
assert.ok(html.includes('/assets/app.js'), 'shared script missing');
assert.ok(html.includes('/assets/style.css'), 'shared stylesheet missing');
assert.ok(html.includes('type="submit"'), 'submit button missing');
assert.ok(/<button type="button"[^>]*id="reset"/.test(html), 'reset button missing');
assert.ok(html.includes('color:var(--on-accent,#0b1017)'), 'primary button needs the on-accent token');
for (const id of ['flow', 'pressure', 'temperature']) {
  assert.ok(html.includes(`id="${id}"`), `control ${id} missing`);
  assert.ok(html.includes(`for="${id}"`), `label ${id} missing`);
}
for (const id of ['unit', 'pressure-unit', 'temperature-unit']) {
  assert.ok(html.includes(`id="${id}"`), `control ${id} missing`);
  assert.ok(html.includes(`aria-label=`), `select ${id} needs an accessible name`);
}
const ids = Array.from(html.matchAll(/\sid="([^"]+)"/g), (match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'duplicate HTML id');
for (const match of html.matchAll(/getElementById\("([^"]+)"\)/g)) {
  assert.ok(ids.includes(match[1]), `script references missing id ${match[1]}`);
}
assert.ok(html.includes('min-height:44px'), 'controls need 44 px tap targets');
assert.ok(html.includes('@media (max-width:400px)'), 'mobile layout must adapt');
console.log(`Gas flow: ${entry.testCases.length} catalog cases, ${sweeps} sweeps (${refused} refused at the limits) passed`);
