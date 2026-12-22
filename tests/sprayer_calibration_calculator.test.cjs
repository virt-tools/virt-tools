/* Regression checks for the sprayer calibration core, published anchors, catalog
   cases and the page's offline, no-storage contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'sprayer-calibration-calculator';
const file = path.join(root, 'frontend/tools', slug, 'index.html');
const html = fs.readFileSync(file, 'utf8');
const start = html.indexOf('/* sprayer-calibration-core:start */');
const end = html.indexOf('/* sprayer-calibration-core:end */');
assert.ok(start > -1 && end > start, 'sprayer core markers missing');
const core = html.slice(start, end + '/* sprayer-calibration-core:end */'.length);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = SprayerCalibrationCore;', sandbox);
const T = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(T.compute(input));
const failure = (input) => {
  try {
    run(input);
  } catch (error) {
    return { message: error.message, field: error.field };
  }
  return null;
};

// ---- Documented surface ---------------------------------------------------
assert.equal(T.CONSTANTS.SPRAY_CONSTANT, 5940, 'the 5940 constant');
assert.equal(T.CONSTANTS.ML_PER_FL_OZ, 29.5735295625, 'exact fl oz in mL');
assert.equal(T.CONSTANTS.ML_PER_GAL, 3785.411784, 'exact US gallon in mL');
assert.equal(T.CONSTANTS.L_PER_GAL, 3.785411784, 'exact US gallon in litres');
assert.equal(T.CONSTANTS.SQFT_PER_ACRE, 43560, 'square feet per acre');
assert.equal(T.CONSTANTS.HA_PER_ACRE, 0.40468564224, 'hectares per acre');
assert.equal(T.CONSTANTS.M_PER_FT, 0.3048, 'metres per foot');
assert.equal(T.CONSTANTS.KM_PER_MILE, 1.609344, 'kilometres per mile');
assert.equal(T.CONSTANTS.CM_PER_IN, 2.54, 'centimetres per inch');
assert.equal(T.DEFAULTS.method, 'nozzle', 'default method');
assert.equal(T.DEFAULTS.volume, '12', 'default nozzle volume');
assert.equal(T.DEFAULTS.seconds, '30', 'default catch time');
assert.equal(T.DEFAULTS.tank, '4', 'default tank');

// ---- An independent exact-rational model ---------------------------------
// BigInt fractions and a separate half-up rounding helper, so the page is never
// checked against a copy of its own floating-point arithmetic.
const R = (n, d = 1n) => ({ n, d });
const mul = (a, b) => R(a.n * b.n, a.d * b.d);
const div = (a, b) => R(a.n * b.d, a.d * b.n);
const dec = (text) => {
  const [whole, frac = ''] = String(text).split('.');
  return R(BigInt(whole + frac), 10n ** BigInt(frac.length));
};
const C = {
  ML_PER_FL_OZ: R(295735295625n, 10000000000n),
  ML_PER_GAL: R(3785411784n, 1000000n),
  L_PER_GAL: R(3785411784n, 1000000000n),
  M_PER_FT: R(3048n, 10000n),
  KM_PER_MILE: R(1609344n, 1000000n),
  CM_PER_IN: R(254n, 100n),
  SQFT_PER_ACRE: R(43560n, 1n),
  M2_PER_SQFT: R(9290304n, 100000000n),
  HA_PER_ACRE: R(40468564224n, 100000000000n),
  K: R(5940n, 1n),
};
const roundHalf = (value, places) => {
  const factor = 10n ** BigInt(places);
  const q = (2n * value.n * factor + value.d) / (2n * value.d);
  return Number(q) / 10 ** places;
};
const modelDefaults = {
  method: 'nozzle', volume: '12', volumeUnit: 'floz', seconds: '30',
  speed: '4', speedUnit: 'mph', spacing: '18', spacingUnit: 'in',
  length: '18.5', width: '18.5', plotUnit: 'ft', plotVolume: '25',
  plotVolumeUnit: 'floz', tank: '4', tankUnit: 'gal',
};
const model = (input) => {
  const d = Object.assign({}, modelDefaults, Object.fromEntries(
    Object.entries(input).map(([key, value]) => [key, String(value).trim()])));
  const tank = dec(d.tank);
  const tankGal = d.tankUnit === 'gal' ? tank : div(tank, C.L_PER_GAL);
  let method = d.method;
  let gpm = null;
  let area = null;
  let speedMph = null;
  let spacingIn = null;
  let gpa;
  if (method === 'nozzle') {
    const volMl = d.volumeUnit === 'floz' ? mul(dec(d.volume), C.ML_PER_FL_OZ) : dec(d.volume);
    const volGal = div(volMl, C.ML_PER_GAL);
    gpm = div(mul(volGal, R(60n, 1n)), dec(d.seconds));
    speedMph = d.speedUnit === 'mph' ? dec(d.speed) : div(dec(d.speed), C.KM_PER_MILE);
    spacingIn = d.spacingUnit === 'in' ? dec(d.spacing) : div(dec(d.spacing), C.CM_PER_IN);
    gpa = div(mul(C.K, gpm), mul(speedMph, spacingIn));
  } else {
    const lenFt = d.plotUnit === 'ft' ? dec(d.length) : div(dec(d.length), C.M_PER_FT);
    const widFt = d.plotUnit === 'ft' ? dec(d.width) : div(dec(d.width), C.M_PER_FT);
    area = mul(lenFt, widFt);
    const plotMl = d.plotVolumeUnit === 'floz' ? mul(dec(d.plotVolume), C.ML_PER_FL_OZ) : dec(d.plotVolume);
    gpa = div(mul(div(plotMl, C.ML_PER_GAL), C.SQFT_PER_ACRE), area);
  }
  const lPerHa = div(mul(gpa, C.L_PER_GAL), C.HA_PER_ACRE);
  const gal1000 = div(mul(gpa, R(1000n, 1n)), C.SQFT_PER_ACRE);
  const tankAcres = div(tankGal, gpa);
  return {
    method,
    gpa: roundHalf(gpa, 2),
    lPerHa: roundHalf(lPerHa, 2),
    lPer100M2: roundHalf(div(lPerHa, R(100n, 1n)), 2),
    galPer1000SqFt: roundHalf(gal1000, 3),
    gpm: gpm === null ? null : roundHalf(gpm, 3),
    flOzPerMin: gpm === null ? null : roundHalf(mul(gpm, R(128n, 1n)), 2),
    mlPerMin: gpm === null ? null : roundHalf(mul(gpm, C.ML_PER_GAL), 1),
    areaSqFt: area === null ? null : roundHalf(area, 2),
    areaM2: area === null ? null : roundHalf(mul(area, C.M2_PER_SQFT), 2),
    tankAcres: roundHalf(tankAcres, 3),
    tankHectares: roundHalf(mul(tankAcres, C.HA_PER_ACRE), 3),
    tankSqFt: roundHalf(mul(tankAcres, C.SQFT_PER_ACRE), 0),
    speedMph: speedMph === null ? null : roundHalf(speedMph, 2),
    speedKph: speedMph === null ? null : roundHalf(mul(speedMph, C.KM_PER_MILE), 2),
    spacingIn: spacingIn === null ? null : roundHalf(spacingIn, 2),
    spacingCm: spacingIn === null ? null : roundHalf(mul(spacingIn, C.CM_PER_IN), 2),
  };
};

const compare = (input, label) => {
  const actual = run(input);
  const want = model(input);
  for (const key of Object.keys(want)) {
    assert.equal(actual[key], want[key], `${label} at ${key}`);
  }
  return actual;
};

let sweeps = 0;
// Published anchors first: the numbers printed by the cited extension guides.
const montana = compare({ method: 'nozzle', volume: '25.6', seconds: '60', speed: '4', spacing: '18', tank: '4' }, 'Montana 16.5 GPA');
assert.equal(montana.gpa, 16.5, '0.2 GPM at 4 mph and 18 in is 16.5 GPA');
assert.equal(montana.gpm, 0.2, '25.6 fl oz per minute is 0.2 GPM');
const msu = compare({ method: 'nozzle', volume: '21.5488', seconds: '60', speed: '5', spacing: '20', tank: '50' }, 'Mississippi State 10 GPA');
assert.equal(msu.gpa, 10, '5 mph, 20 in and 10 GPA needs 21.5 fl oz/min');
assert.equal(msu.flOzPerMin, 21.55, 'the printed 21.5 fl oz per minute');
assert.equal(roundHalf(dec('21.5488'), 1), 21.5, 'the printed one-decimal figure');
// The ounces-to-gallons rule: 40 fl oz on 1/128 acre (340.3125 sq ft) is 40 GPA.
const exactPlot = compare({ method: 'plot', length: '18.5', width: '18.4', plotVolume: '40', tank: '4' }, 'ounces-to-gallons plot');
assert.equal(exactPlot.gpa, 39.99, '340.4 sq ft is a hair under 1/128 acre');
const near = model({ method: 'plot', length: '340.3125', width: '1', plotVolume: '40', tank: '4' });
assert.equal(near.gpa, 40, 'exactly 1/128 acre makes 40 fl oz 40 GPA');
assert.equal(roundHalf(div(mul(div(mul(dec('25'), C.ML_PER_FL_OZ), C.ML_PER_GAL), C.SQFT_PER_ACRE), dec('340.3125')), 2), 25, '25 fl oz on 1/128 acre is 25 GPA');
sweeps += 4;

// A grid of valid inputs in both methods and every unit pairing.
const grids = [
  { volumeUnit: ['floz', 'ml'], volume: { floz: ['1', '12', '25.6', '640'], ml: ['30', '500', '18927'] } },
  { seconds: ['5', '30', '60', '300'] },
  { speedUnit: ['mph', 'kmh'], speed: { mph: ['1', '4', '13.5', '20'], kmh: ['1.6', '6.4', '21.7', '32'] } },
  { spacingUnit: ['in', 'cm'], spacing: { in: ['6', '18', '240'], cm: ['15', '50', '610'] } },
  { tankUnit: ['gal', 'l'], tank: { gal: ['0.5', '4', '2000'], l: ['2', '15', '7570'] } },
];
for (const volumeUnit of grids[0].volumeUnit) {
  for (const volume of grids[0].volume[volumeUnit]) {
    for (const seconds of grids[1].seconds) {
      for (const speedUnit of grids[2].speedUnit) {
        for (const speed of grids[2].speed[speedUnit]) {
          for (const spacingUnit of grids[3].spacingUnit) {
            for (const spacing of grids[3].spacing[spacingUnit]) {
              for (const tankUnit of grids[4].tankUnit) {
                for (const tank of grids[4].tank[tankUnit]) {
                  compare({ method: 'nozzle', volumeUnit, volume, seconds, speedUnit, speed, spacingUnit, spacing, tankUnit, tank },
                    `nozzle ${volumeUnit} ${volume} ${seconds}s ${speedUnit} ${speed} ${spacingUnit} ${spacing} ${tankUnit} ${tank}`);
                  sweeps += 1;
                }
              }
            }
          }
        }
      }
    }
  }
}
for (const plotUnit of ['ft', 'm']) {
  const lengths = plotUnit === 'ft' ? ['1', '18.5', '34', '1000'] : ['0.3', '3.4', '10', '305'];
  const widths = plotUnit === 'ft' ? ['1', '10', '18.5', '1000'] : ['0.3', '1.2', '3.4', '305'];
  for (const length of lengths) {
    for (const width of widths) {
      for (const plotVolumeUnit of ['floz', 'ml']) {
        const vols = plotVolumeUnit === 'floz' ? ['1', '25', '640'] : ['30', '1200', '18927'];
        for (const plotVolume of vols) {
          for (const tankUnit of ['gal', 'l']) {
            const tanks = tankUnit === 'gal' ? ['0.5', '4', '2000'] : ['2', '15', '7570'];
            for (const tank of tanks) {
              compare({ method: 'plot', plotUnit, length, width, plotVolumeUnit, plotVolume, tankUnit, tank },
                `plot ${plotUnit} ${length}x${width} ${plotVolumeUnit} ${plotVolume} ${tankUnit} ${tank}`);
              sweeps += 1;
            }
          }
        }
      }
    }
  }
}

// Metric and US inputs of the same physical setup agree.
for (const setup of [
  { us: { volume: '25.6', volumeUnit: 'floz', speed: '4', speedUnit: 'mph', spacing: '18', spacingUnit: 'in', tank: '4', tankUnit: 'gal' },
    metric: { volume: '757.084', volumeUnit: 'ml', speed: '6.437376', speedUnit: 'kmh', spacing: '45.72', spacingUnit: 'cm', tank: '15.141647136', tankUnit: 'l' } },
  { us: { method: 'plot', length: '34', width: '10', plotUnit: 'ft', plotVolume: '30', plotVolumeUnit: 'floz', tank: '3', tankUnit: 'gal' },
    metric: { method: 'plot', length: '10.3632', width: '3.048', plotUnit: 'm', plotVolume: '887.205', plotVolumeUnit: 'ml', tank: '11.356235352', tankUnit: 'l' } },
]) {
  const us = run(setup.us);
  const metric = run(setup.metric);
  assert.equal(metric.gpa, us.gpa, 'GPA agrees across unit systems');
  assert.equal(metric.tankAcres, us.tankAcres, 'tank acres agrees across unit systems');
  sweeps += 2;
}

// ---- Refusals --------------------------------------------------------------
const expectFailure = (input, message, field) => {
  const got = failure(input);
  assert.ok(got, 'expected a refusal for ' + JSON.stringify(input));
  assert.equal(got.message, message);
  assert.equal(got.field, field);
};
expectFailure({ volume: '' }, 'Volume from one nozzle is required.', 'volume');
expectFailure({ volume: '12 fl oz' }, 'Volume from one nozzle must be a number without units.', 'volume');
expectFailure({ volume: '0' }, 'Volume from one nozzle must be between 1 and 640 fl oz.', 'volume');
expectFailure({ volume: '641' }, 'Volume from one nozzle must be between 1 and 640 fl oz.', 'volume');
expectFailure({ volume: '20', volumeUnit: 'ml' }, 'Volume from one nozzle must be between 30 and 18927 mL.', 'volume');
expectFailure({ volume: '1', volumeUnit: 'gallons' }, 'Nozzle volume unit must be floz or ml.', 'volumeUnit');
expectFailure({ seconds: '2' }, 'Catch time must be between 5 and 300 seconds.', 'seconds');
expectFailure({ seconds: '301' }, 'Catch time must be between 5 and 300 seconds.', 'seconds');
expectFailure({ speed: '0.5' }, 'Travel speed must be between 1 and 20 mph.', 'speed');
expectFailure({ speed: '25' }, 'Travel speed must be between 1 and 20 mph.', 'speed');
expectFailure({ speed: '1', speedUnit: 'kmh' }, 'Travel speed must be between 1.6 and 32 km/h.', 'speed');
expectFailure({ spacing: '0' }, 'Nozzle spacing must be between 6 and 240 in.', 'spacing');
expectFailure({ spacing: '241' }, 'Nozzle spacing must be between 6 and 240 in.', 'spacing');
expectFailure({ spacing: '10', spacingUnit: 'cm' }, 'Nozzle spacing must be between 15 and 610 cm.', 'spacing');
expectFailure({ tank: '0' }, 'Tank size must be between 0.5 and 2000 gal.', 'tank');
expectFailure({ tank: '1', tankUnit: 'l' }, 'Tank size must be between 2 and 7570 L.', 'tank');
expectFailure({ method: 'plot', length: '' }, 'Plot length is required.', 'length');
expectFailure({ method: 'plot', width: '1001' }, 'Plot width must be between 1 and 1000 ft.', 'width');
expectFailure({ method: 'plot', length: '0.2', plotUnit: 'm' }, 'Plot length must be between 0.3 and 305 m.', 'length');
expectFailure({ method: 'plot', plotVolume: '' }, 'Volume from the plot is required.', 'plotVolume');
expectFailure({ method: 'plot', plotVolume: '10', plotVolumeUnit: 'ml' }, 'Volume from the plot must be between 30 and 18927 mL.', 'plotVolume');
expectFailure({ method: 'other' }, 'Calibration method must be nozzle or plot.', 'method');
expectFailure({ tank: '4', tankUnit: 'qt' }, 'Tank size unit must be gal or l.', 'tankUnit');

// ---- The catalog record and its cases ------------------------------------
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Sprayer Calibration Calculator');
assert.equal(record.category, 'Home & Garden');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'moderate');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
for (const tag of ['calibration', 'sprayer', 'nozzle', 'pesticide', 'application-rate', 'gpa']) {
  assert.ok(record.tags.includes(tag), 'record tag: ' + tag);
}
assert.ok(record.aliases.includes('Sprayer Calibration'), 'record alias');
assert.ok(record.guidance.length < 500, 'guidance stays a banner');
assert.ok(/5940/.test(record.method) && /43,560/.test(record.method), 'method states both formulas');
assert.ok(/340\.3125/.test(record.method), 'method states the exact 1/128 acre area');
assert.ok(/128/.test(record.method) && /29\.5735295625/.test(record.method), 'method states the volume conversions');
assert.ok(/no storage, uploads or network access/.test(record.method), 'method documents local limits');
assert.equal(record.sources.length, 3, 'three sources');
for (const source of record.sources) {
  assert.ok(source.title && /^https:\/\//.test(source.url), 'source has a title and URL');
}
assert.ok(record.sources.some((source) => /Montana State University/.test(source.title)), 'the MontGuide is cited');
assert.ok(record.sources.some((source) => /Utah State University/.test(source.title)), 'the USU fact sheet is cited');
assert.ok(record.sources.some((source) => /Mississippi State/.test(source.title)), 'the MSU guide is cited');

assert.equal(record.testCases.length, 24, 'catalog case count');
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(kinds('golden'), 8, 'eight golden cases');
assert.equal(kinds('boundary'), 6, 'six boundary cases');
assert.equal(kinds('validation'), 10, 'ten validation cases');

let checked = 0;
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    const got = failure(testCase.input);
    assert.ok(got, `${testCase.name}: refused`);
    assert.equal(got.message, testCase.expectedError, testCase.name);
    if (testCase.expectedField) assert.equal(got.field, testCase.expectedField, `${testCase.name}.field`);
    checked += 1;
    continue;
  }
  const actual = run(testCase.input);
  assert.ok(Object.keys(testCase.expected).length >= 6, `${testCase.name} pins enough fields`);
  for (const [key, value] of Object.entries(testCase.expected)) {
    assert.equal(actual[key], value, `${testCase.name}.${key}`);
    checked += 1;
  }
  const want = model(testCase.input);
  for (const key of Object.keys(want)) {
    assert.equal(actual[key], want[key], `${testCase.name} matches the model at ${key}`);
  }
}

// ---- Uniqueness and absence ----------------------------------------------
const others = catalog.tools.filter((tool) => tool.slug !== slug);
const names = new Set([slug, record.name, ...record.aliases].map((value) => value.toLowerCase()));
for (const tool of others) {
  for (const value of [tool.slug, tool.name, ...(tool.aliases || [])]) {
    assert.ok(!names.has(String(value).toLowerCase()), 'duplicate name, slug or alias: ' + value);
  }
}
for (const tool of others) {
  const fields = [tool.slug, tool.name, tool.description || '', ...(tool.aliases || []), ...(tool.tags || [])].join(' ').toLowerCase();
  assert.ok(!/sprayer/.test(fields), 'sprayer is unique to this record: ' + tool.slug);
}
const pageDirs = fs.readdirSync(path.join(root, 'frontend/tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).map((entry) => entry.name);
assert.equal(pageDirs.filter((name) => name === slug).length, 1, 'exactly one page directory');

// ---- Page contract --------------------------------------------------------
assert.ok(/<label for="volume">/.test(html), 'the nozzle volume field is labelled');
assert.ok(/<label for="method">/.test(html), 'the method field is labelled');
assert.ok(/aria-live="polite"/.test(html), 'the result is announced');
assert.ok(/type="submit"/.test(html) && /type="button"/.test(html), 'buttons are explicitly typed');
assert.ok(/id="volume"[^>]*inputmode="decimal"/.test(html), 'the volume field asks for a numeric keypad');
assert.ok(/id="method"[\s\S]*?<option value="nozzle" selected>/.test(html), 'nozzle is the default method');
for (const forbidden of ['fetch(', 'XMLHttpRequest', 'localStorage', 'sessionStorage', 'indexedDB', 'https://', 'http://']) {
  assert.ok(!html.includes(forbidden), `page must not use ${forbidden}`);
}

// ---- The catalog keeps growing -------------------------------------------
assert.equal(catalog.tools.length, 3163, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2901, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Home & Garden').length, 81, 'Home & Garden count');

console.log('sprayer-calibration-calculator: all checks passed ('
  + record.testCases.length + ' catalog cases, ' + checked + ' expected fields, '
  + sweeps + ' model comparisons)');
