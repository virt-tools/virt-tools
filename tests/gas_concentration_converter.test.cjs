/* Gas concentration converter: independent unit algebra, the published
   per-gas factors, catalog replay and the page's offline contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'gas-concentration-converter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* gas-concentration-core:start */';
const endMarker = '/* gas-concentration-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = GasConcentrationCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.parse(input));
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};

// ---- Independent constants, written from the published definitions.
const MOLAR = {
  co: 28.010, co2: 44.009, no: 30.006, no2: 46.0055, so2: 64.066, o3: 47.998,
  nh3: 17.031, h2s: 34.081, ch4: 16.043, benzene: 78.114, toluene: 92.141,
  formaldehyde: 30.026,
};
const LITRES = { ntp: 24.45, stp: 22.414 };

const massMg = (ppm, molar, litres) => ppm * molar / litres;
const ppmFrom = (value, unit, molar, litres) => {
  if (unit === 'ppm') return value;
  if (unit === 'ppb') return value / 1000;
  const mass = unit === 'ug-m3' ? value / 1000 : value;
  return mass * litres / molar;
};

assert.equal(C.MIN_MOLAR, 1);
assert.equal(C.MAX_MOLAR, 1000);
assert.equal(C.MAX_PPM, 1000000);
assert.equal(C.SIGNIFICANT_DIGITS, 6);
assert.equal(C.MG_HEADLINE_FROM, 1);
assert.equal(C.DEFAULT_GAS, 'co');
assert.equal(C.DEFAULT_MOLAR, '28.01');
assert.equal(C.DEFAULT_VALUE, '35');
assert.equal(C.DEFAULT_UNIT, 'ppm');
assert.equal(C.DEFAULT_CONDITIONS, 'ntp');
assert.deepEqual(plain(C.CONDITIONS.map((condition) => condition.id)), ['ntp', 'stp']);
assert.deepEqual(plain(C.CONDITIONS.map((condition) => condition.litres)), [24.45, 22.414]);
assert.deepEqual(plain(C.UNIT_ORDER), ['ppm', 'ppb', 'mg-m3', 'ug-m3']);
assert.deepEqual(plain(C.UNITS.map((unit) => unit.id)), ['ppm', 'ppb', 'mg-m3', 'ug-m3']);
for (const [id, molar] of Object.entries(MOLAR)) {
  assert.ok(Math.abs(C.gasOf(id).molar - molar) < 1e-9, 'molar mass for ' + id);
}
assert.equal(C.gasOf('custom').molar, null);
assert.equal(C.gasOf('argon'), null);
assert.equal(C.conditionsOf('ntp').litres, LITRES.ntp);
assert.equal(C.conditionsOf('stp').litres, LITRES.stp);
assert.equal(C.conditionsOf('satp'), null);
assert.equal(C.unitOf('mole'), null);

// ---- The per-gas factors agree with the published air-quality table.
// NSW EPA lists mg/m3 per ppm to two decimals at 25 C and 0 C.
const published = {
  co: [1.15, 1.25], no: [1.23, 1.34], no2: [1.88, 2.05],
  so2: [2.62, 2.86], o3: [1.96, 2.14], nh3: [0.70, 0.76],
};
for (const [gas, pair] of Object.entries(published)) {
  assert.equal(Math.round(MOLAR[gas] / LITRES.ntp * 100) / 100, pair[0], gas + ' at 25 C');
  assert.equal(Math.round(MOLAR[gas] / LITRES.stp * 100) / 100, pair[1], gas + ' at 0 C');
}
// The EPA worked example: 10 mg/m3 of benzene is 3.13 ppm at 25 C.
assert.equal(run({ gas: 'benzene', molar: '78.114', value: '10', unit: 'mg-m3', conditions: 'ntp' }).ppmText, '3.13 ppm');

// ---- Conversion agrees with the independent algebra over a sweep.
let comparisons = 0;
const quantities = [0, 0.0004, 0.001, 0.07, 0.5, 1, 3.5, 35, 200, 1000, 25000, 999999];
for (const gas of Object.keys(MOLAR)) {
  for (const conditions of Object.keys(LITRES)) {
    const molar = MOLAR[gas];
    const litres = LITRES[conditions];
    for (const unit of ['ppm', 'ppb', 'mg-m3', 'ug-m3']) {
      for (const value of quantities) {
        const wantedPpm = ppmFrom(value, unit, molar, litres);
        if (wantedPpm > C.MAX_PPM) continue;
        const result = run({ gas, molar: String(molar), value: String(value), unit, conditions });
        const wantMg = massMg(wantedPpm, molar, litres);
        // Six significant figures internally, so allow one ulp of that.
        assert.ok(Math.abs(result.mg - wantMg) <= 2e-5 * Math.max(Math.abs(wantMg), 1e-9),
          'mg for ' + value + ' ' + unit + ' ' + gas + ' ' + conditions);
        assert.ok(Math.abs(result.ppm - wantedPpm) <= 2e-5 * Math.max(Math.abs(wantedPpm), 1e-9),
          'ppm for ' + value + ' ' + unit + ' ' + gas + ' ' + conditions);
        assert.ok(Math.abs(result.factor - molar / litres) < 1e-12, 'factor ' + gas);
        comparisons += 1;
      }
    }
  }
}

// ---- Round trips: every reported figure converts back to the same mass.
for (const gas of Object.keys(MOLAR)) {
  for (const conditions of Object.keys(LITRES)) {
    const molar = MOLAR[gas];
    const litres = LITRES[conditions];
    const first = run({ gas, molar: String(molar), value: '7.5', unit: 'ppm', conditions });
    for (const figure of [first.ppmText, first.ppbText, first.mgText, first.ugText]) {
      const value = figure.split(' ')[0].replace(/,/g, '');
      const unit = figure.indexOf('ppb') > -1 ? 'ppb'
        : figure.indexOf('mg/m') > -1 ? 'mg-m3'
          : figure.indexOf('\u00b5g/m') > -1 ? 'ug-m3' : 'ppm';
      const back = run({ gas, molar: String(molar), value, unit, conditions });
      assert.ok(Math.abs(back.ug - first.ug) <= 1e-3 * Math.max(first.ug, 1e-9),
        'round trip through ' + unit + ' for ' + gas + ' ' + conditions);
    }
  }
}

// ---- Displayed figures and the headline boundary.
const carbonMonoxide = run({ gas: 'co', molar: '28.01', value: '35', unit: 'ppm', conditions: 'ntp' });
assert.equal(carbonMonoxide.headline, '40.1 mg/m\u00b3');
assert.equal(carbonMonoxide.headlineUnit, 'mg-m3');
assert.equal(carbonMonoxide.factorText, '1.146 mg/m\u00b3 per ppm');
assert.equal(carbonMonoxide.molarVolumeText, '24.45 L/mol at 25 \u00b0C, 1 atm');
assert.equal(carbonMonoxide.subText,
  'Entered as 35 ppm of carbon monoxide (28.01 g/mol) \u00b7 24.45 L/mol at 25 \u00b0C, 1 atm');
assert.deepEqual(carbonMonoxide.rows.map((row) => row.text), ['35,000 ppb', '40,100 \u00b5g/m\u00b3']);
assert.deepEqual(carbonMonoxide.rows.map((row) => row.id), ['ppb', 'ug-m3']);

const ozone = run({ gas: 'o3', molar: '47.998', value: '0.07', unit: 'ppm', conditions: 'ntp' });
assert.equal(ozone.headline, '137.4 \u00b5g/m\u00b3');
assert.equal(ozone.headlineUnit, 'ug-m3');
assert.deepEqual(ozone.rows.map((row) => row.text), ['70 ppb', '0.1374 mg/m\u00b3']);

const ammonia = run({ gas: 'nh3', molar: '17.031', value: '25', unit: 'ppm', conditions: 'stp' });
assert.equal(ammonia.headline, '19 mg/m\u00b3');
assert.equal(ammonia.molarVolumeText, '22.414 L/mol at 0 \u00b0C, 1 atm');
assert.equal(ammonia.subText,
  'Entered as 25 ppm of ammonia (17.031 g/mol) \u00b7 22.414 L/mol at 0 \u00b0C, 1 atm');

// Exactly one milligram per cubic metre headlines in mg/m3; just below it in ug/m3.
const atOne = run({ gas: 'h2s', molar: '34.081', value: '1000', unit: 'ug-m3', conditions: 'stp' });
assert.equal(atOne.headline, '1 mg/m\u00b3');
const belowOne = run({ gas: 'h2s', molar: '34.081', value: '999', unit: 'ug-m3', conditions: 'stp' });
assert.equal(belowOne.headline, '999 \u00b5g/m\u00b3');

// The entered unit and the headline unit never repeat in the rows.
for (const unit of ['ppm', 'ppb', 'mg-m3', 'ug-m3']) {
  const result = run({ gas: 'so2', molar: '64.066', value: '10', unit, conditions: 'ntp' });
  const ids = result.rows.map((row) => row.id);
  assert.ok(!ids.includes(unit), 'input unit repeated for ' + unit);
  assert.ok(!ids.includes(result.headlineUnit), 'headline unit repeated for ' + unit);
  assert.equal(new Set([unit, result.headlineUnit, ...ids]).size, 4, 'all four units shown once');
}

const zero = run({ gas: 'so2', molar: '64.066', value: '0', unit: 'ppb', conditions: 'ntp' });
assert.equal(zero.headline, '0 \u00b5g/m\u00b3');
assert.equal(zero.ppbText, '0 ppb');
assert.equal(zero.mgText, '0 mg/m\u00b3');

const ceiling = run({ gas: 'co2', molar: '44.009', value: '1000000', unit: 'ppm', conditions: 'ntp' });
assert.equal(ceiling.headline, '1,800,000 mg/m\u00b3');
assert.equal(ceiling.ppbText, '1,000,000,000 ppb');

assert.equal(C.format(0), '0');
assert.equal(C.format(40.096), '40.1');
assert.equal(C.format(0.13742), '0.1374');
assert.equal(C.format(137.42), '137.4');
assert.equal(C.format(40096), '40,100');
assert.equal(C.format(1800000), '1,800,000');
assert.equal(C.format(0.000001636), '0.000001636');
assert.equal(C.format(1), '1');
assert.equal(C.format(1.146), '1.146');

// ---- Inputs that are not a concentration.
const base = { gas: 'co', molar: '28.01', unit: 'ppm', conditions: 'ntp' };
assert.equal(failure({ ...base, value: '' }), 'Enter a concentration to convert.');
assert.equal(failure({ ...base, value: '   ' }), 'Enter a concentration to convert.');
assert.equal(failure({ ...base, value: '35 ppm' }), 'Enter the concentration as a number, such as 3.5 or 0.04.');
assert.equal(failure({ ...base, value: 'abc' }), 'Enter the concentration as a number, such as 3.5 or 0.04.');
assert.equal(failure({ ...base, value: '3,5' }), 'Enter the concentration as a number, such as 3.5 or 0.04.');
assert.equal(failure({ ...base, value: '-1' }), 'Concentration cannot be negative.');
assert.equal(failure({ ...base, value: '1000001' }),
  'That is above 1,000,000 ppm (100%), the range this converter covers.');
assert.equal(failure({ ...base, value: '1', unit: 'mole' }), 'Choose one of the listed concentration units.');
assert.equal(failure({ ...base, value: '1', conditions: 'sea-level' }),
  'Choose one of the listed reference conditions.');
assert.equal(failure({ gas: 'co', molar: '0', value: '1', unit: 'ppm', conditions: 'ntp' }),
  'Molar mass must be between 1 and 1,000 g/mol.');
assert.equal(failure({ gas: 'co', molar: '1001', value: '1', unit: 'ppm', conditions: 'ntp' }),
  'Molar mass must be between 1 and 1,000 g/mol.');
assert.equal(failure({ gas: 'custom', molar: 'air', value: '1', unit: 'ppm', conditions: 'ntp' }),
  'Enter the molar mass as a number of grams per mole, such as 46.01.');
assert.equal(failure({ gas: 'custom', molar: '', value: '1', unit: 'ppm', conditions: 'ntp' }),
  'Choose a gas from the list or enter its molar mass.');
assert.equal(failure({ gas: 'co', molar: '', value: '1', unit: 'ppm', conditions: 'ntp' }), null,
  'a listed gas supplies its own molar mass');
assert.equal(failure({ ...base, value: '1,234.5' }), null, 'a grouped number is accepted');
assert.equal(failure({ ...base, value: '1000000' }), null, 'the ceiling itself is accepted');

// ---- Catalog replay.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog entry missing');
assert.equal(entry.category, 'Converters');
assert.equal(entry.subcategory, 'Conversion');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.listed, true);
assert.equal(entry.testCases.length, 18, 'catalog case count');
const kinds = (kind) => entry.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(kinds('golden'), 5);
assert.equal(kinds('boundary'), 4);
assert.equal(kinds('validation'), 9);
for (const testCase of entry.testCases) {
  if (testCase.expectedError) {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const result = run(testCase.input);
  for (const [key, value] of Object.entries(testCase.expected)) {
    assert.deepEqual(result[key], value, testCase.name + ' ' + key);
  }
}

// The three cited sources stay reachable and address the equation and factors.
assert.ok(Array.isArray(entry.sources) && entry.sources.length >= 3, 'sources missing');
for (const source of entry.sources) {
  assert.ok(/^https?:\/\//.test(source.url), 'source needs an absolute URL');
  assert.ok(source.title.length > 40, 'source needs a specific title');
}
assert.ok(entry.sources.some((source) => source.url.includes('epa.nsw.gov.au')), 'published factor table source');
assert.ok(entry.sources.some((source) => source.url.includes('cdc.gov')), 'NIOSH equation source');

// ---- Uniqueness: no other record claims this slug, name or alias.
const others = catalog.tools
  .filter((tool) => tool.slug !== slug)
  .flatMap((tool) => [tool.slug, tool.name, ...(tool.aliases || [])].map((value) => value.toLowerCase()));
for (const value of [entry.name, ...entry.aliases]) {
  assert.ok(!others.includes(value.toLowerCase()), 'duplicate name or alias: ' + value);
}

// ---- The page stays self-contained, offline and keyboard accessible.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'page must not use the network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'page must not load remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'page must not load remote styles');
assert.ok(html.includes('<form id="gas-form"'), 'page form missing');
assert.ok(html.includes('aria-live="polite"'), 'result region must be announced');
assert.ok(html.includes('role="alert"'), 'error region must be announced');
assert.ok(html.includes('<div id="site-header"></div>'), 'shared header hook missing');
for (const id of ['gas', 'molar', 'conc', 'conditions']) {
  assert.ok(html.includes('id="' + id + '"'), 'control ' + id + ' missing');
  assert.ok(html.includes('for="' + id + '"'), 'label for ' + id + ' missing');
}
assert.ok(html.includes('id="unit" aria-label="Concentration unit"'), 'unit select needs an accessible name');
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'page must not use inline event handlers');
assert.ok(!/type="hidden"/i.test(html), 'no hidden inputs');
assert.equal((html.match(/<option value="/g) || []).length, 13 + 4 + 2, 'gas, unit and condition options');

console.log('gas concentration converter: ' + entry.testCases.length + ' catalog cases, ' + comparisons
  + ' swept conversions and the page contract pass');
