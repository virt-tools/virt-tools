/* Parabolic dish planner: catalog replay of 38 cases, a 400-point seeded
   sweep of the focal/depth/angle geometry and gain/beamwidth scaling,
   published reference values, formatting, refusals, name and alias
   uniqueness and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'parabolic-dish-antenna-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* parabolic-dish-core:start */';
const endMarker = '/* parabolic-dish-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = ParabolicDishCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.solve(input));
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};
const near = (actual, expected, tolerance, label) => {
  assert.ok(Math.abs(actual - expected) <= tolerance,
    label + ': ' + actual + ' vs ' + expected);
};
const base = {
  frequency: '12', freqUnit: 'ghz', diameter: '1.2', lengthUnit: 'm',
  ratio: '0.4', efficiency: '65'
};

// ---- Exported contract.
assert.equal(C.SPEED_OF_LIGHT, 299792458);
assert.equal(C.FEET_PER_METRE, 3.280839895);
assert.equal(C.MIN_FREQUENCY_MHZ, 100);
assert.equal(C.MAX_FREQUENCY_MHZ, 40000);
assert.equal(C.MIN_DIAMETER_M, 0.1);
assert.equal(C.MAX_DIAMETER_M, 30);
assert.equal(C.MIN_DIAMETER_FT, 0.33);
assert.equal(C.MAX_DIAMETER_FT, 98);
assert.equal(C.MIN_RATIO, 0.25);
assert.equal(C.MAX_RATIO, 0.75);
assert.equal(C.MIN_EFFICIENCY, 30);
assert.equal(C.MAX_EFFICIENCY, 85);
assert.equal(C.BEAMWIDTH_K, 70);
assert.deepEqual(plain(Object.keys(C)).sort(),
  ['BEAMWIDTH_K', 'FEET_PER_METRE', 'INCHES_PER_METRE', 'MAX_DIAMETER_FT',
    'MAX_DIAMETER_M', 'MAX_EFFICIENCY', 'MAX_FREQUENCY_MHZ', 'MAX_RATIO',
    'MESSAGES', 'MIN_DIAMETER_FT', 'MIN_DIAMETER_M', 'MIN_EFFICIENCY',
    'MIN_FREQUENCY_MHZ', 'MIN_RATIO', 'SPEED_OF_LIGHT', 'diameterMetres',
    'formatAngle', 'formatArea', 'formatFrequency', 'formatGain', 'formatLength',
    'formatWavelength', 'frequencyHz', 'parseNumber', 'round', 'solve', 'trim']);

// ---- Units and formatting.
assert.equal(C.frequencyHz(12, 'ghz'), 1.2e10);
assert.equal(C.frequencyHz(12000, 'mhz'), 1.2e10);
assert.equal(C.diameterMetres(1, 'm'), 1);
assert.equal(C.diameterMetres(1, 'ft'), 0.3048);
assert.equal(C.formatWavelength(0.024983, 'm'), '2.5 cm');
assert.equal(C.formatWavelength(0.024983, 'ft'), '0.98 in');
assert.equal(C.formatLength(0.48, 'm'), '0.48 m');
assert.equal(C.formatLength(12.192, 'ft'), '40 ft');
assert.equal(C.formatArea(1.131, 'm'), '1.13 m\u00b2');
assert.equal(C.formatAngle(64.011), '64\u00b0');
assert.equal(C.formatGain(41.7), '41.7 dBi');
assert.equal(C.formatFrequency({ freqUnit: 'ghz', frequencyMhz: 12000 }), '12 GHz');
assert.equal(C.formatFrequency({ freqUnit: 'mhz', frequencyMhz: 12000 }), '12000 MHz');
assert.equal(C.trim(0.25, 2), '0.25');
assert.equal(C.trim(2.5, 2), '2.5');

// ---- Published worked values: 1 m at 12 GHz at 60% is 39.8 dBi and 1.75
// degrees; 0.6 m at 5 GHz at 55% is 27.35 dBi and 7.00 degrees.
const metre12 = run({ ...base, diameter: '1', efficiency: '60' });
assert.equal(metre12.gainDbi, 39.77);
assert.equal(metre12.beamwidthDegrees, 1.749);
const halfMetre5 = run({ ...base, frequency: '5', diameter: '0.6', ratio: '0.55', efficiency: '55' });
assert.equal(halfMetre5.gainDbi, 27.35);
assert.equal(halfMetre5.beamwidthDegrees, 6.995);

// ---- The published f/D to rim-angle table.
for (const [ratio, angle] of [['0.25', 90], ['0.4', 64.011], ['0.5', 53.13], ['0.75', 36.87]]) {
  const plan = run({ ...base, ratio });
  near(plan.halfAngleDegrees, angle, 0.001, 'half-angle at f/D ' + ratio);
  near(plan.rimAngleDegrees, angle * 2, 0.002, 'rim angle at f/D ' + ratio);
}

// ---- A 400-point seeded sweep of the geometry and scaling laws.
let seed = 20261204;
const random = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};
for (let trial = 0; trial < 400; trial += 1) {
  const freqUnit = random() < 0.5 ? 'ghz' : 'mhz';
  const frequency = freqUnit === 'ghz'
    ? (0.1 + random() * 39.9).toFixed(3)
    : (100 + random() * 39900).toFixed(2);
  const lengthUnit = random() < 0.5 ? 'm' : 'ft';
  const diameter = lengthUnit === 'm'
    ? (0.1 + random() * 29.9).toFixed(3)
    : (0.34 + random() * 97.56).toFixed(2);
  const ratio = (0.25 + random() * 0.5).toFixed(3);
  const efficiency = (30 + random() * 55).toFixed(2);
  const label = trial + ': ' + frequency + ' ' + freqUnit + ', ' + diameter + ' ' + lengthUnit;

  const plan = run({ frequency, freqUnit, diameter, lengthUnit, ratio, efficiency });
  assert.ok(Number.isFinite(plan.gainDbi) && Number.isFinite(plan.beamwidthDegrees), 'finite ' + label);
  const diameterMetres = Number(diameter) * (lengthUnit === 'ft' ? 0.3048 : 1);
  const frequencyHz = Number(frequency) * (freqUnit === 'ghz' ? 1e9 : 1e6);
  near(plan.focalMetres, diameterMetres * Number(ratio), 0.0001, 'focal ' + label);
  near(plan.depthMetres, diameterMetres / (16 * Number(ratio)), 0.0001, 'depth ' + label);
  near(plan.halfAngleDegrees, 2 * Math.atan(1 / (4 * Number(ratio))) * 180 / Math.PI, 0.001,
    'half-angle ' + label);
  near(plan.rimAngleDegrees, 2 * plan.halfAngleDegrees, 0.002, 'rim ' + label);
  near(plan.apertureSquareMetres, Math.PI * diameterMetres * diameterMetres / 4, 0.001,
    'aperture ' + label);
  near(plan.effectiveApertureSquareMetres,
    plan.apertureSquareMetres * Number(efficiency) / 100, 0.002, 'effective ' + label);

  const wavelength = C.SPEED_OF_LIGHT / frequencyHz;
  near(plan.wavelengthMetres, wavelength, 1e-6, 'wavelength ' + label);
  near(plan.gainDbi,
    10 * Math.log10(Number(efficiency) / 100 * Math.pow(Math.PI * diameterMetres / wavelength, 2)),
    0.005, 'gain ' + label);
  near(plan.beamwidthDegrees, 70 * wavelength / diameterMetres, 0.001, 'beamwidth ' + label);

  // Doubling the diameter adds about 6 dB and halves the beam.
  if (diameterMetres <= 15) {
    const doubled = run({ frequency, freqUnit, diameter: String(Number(diameter) * 2),
      lengthUnit, ratio, efficiency });
    near(doubled.gainDbi - plan.gainDbi, 6.0206, 0.02, '6 dB per doubling ' + label);
    near(doubled.beamwidthDegrees * 2, plan.beamwidthDegrees, 0.002, 'half beam ' + label);
  }
  // Efficiency scales the gain by 10 log10 of the ratio and nothing else.
  if (Number(efficiency) >= 40) {
    const lower = run({ frequency, freqUnit, diameter, lengthUnit, ratio,
      efficiency: String(Number(efficiency) * 0.8) });
    near(plan.gainDbi - lower.gainDbi, 10 * Math.log10(1.25), 0.02, 'efficiency scaling ' + label);
    near(lower.beamwidthDegrees, plan.beamwidthDegrees, 0.001, 'beamwidth ignores efficiency ' + label);
  }
}

// ---- Catalog replay of the published cases.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');
assert.equal(record.name, 'Parabolic Dish Antenna Planner');
assert.equal(record.category, 'Communications Engineering');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.sources.length, 2, 'gain/beamwidth and geometry carry two citations');
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url)), 'both sources are https');
assert.equal(record.testCases.length, 39, '39 catalog cases');
assert.equal(record.testCases.filter((entry) => entry.kind === 'golden').length, 12);
assert.equal(record.testCases.filter((entry) => entry.kind === 'boundary').length, 8);
assert.equal(record.testCases.filter((entry) => entry.kind === 'validation').length, 19);

for (const testCase of record.testCases) {
  const input = testCase.input;
  if (testCase.expectedError) {
    assert.equal(failure(input), testCase.expectedError, 'refusal: ' + testCase.name);
    continue;
  }
  const result = run(input);
  const expected = testCase.expected;
  for (const key of Object.keys(expected)) {
    near(result[key], expected[key], 1e-9, testCase.name + ' ' + key);
  }
  assert.equal(result.ratio, Number(input.ratio), testCase.name + ' ratio');
  assert.equal(result.efficiency, Number(input.efficiency), testCase.name + ' efficiency');
}

// ---- The catalog is the single place a slug, name or alias may live.
const names = new Map();
for (const tool of catalog.tools) {
  for (const value of [tool.name, ...(tool.aliases || [])]) {
    const key = value.toLowerCase();
    if (!names.has(key)) names.set(key, new Set());
    names.get(key).add(tool.slug);
  }
}
for (const value of [record.name, ...record.aliases]) {
  const owners = names.get(value.toLowerCase());
  assert.equal(owners.size, 1, 'name or alias belongs to one tool: ' + value);
  assert.ok(owners.has(slug), 'name or alias belongs to this tool: ' + value);
}
assert.equal(catalog.tools.filter((tool) => tool.name === record.name).length, 1,
  'the name appears once');

// ---- Refusals stay specific.
assert.equal(failure({ ...base, frequency: '' }), 'Enter the frequency.');
assert.equal(failure({ ...base, diameter: '' }), 'Enter the dish diameter.');
assert.equal(failure({ ...base, ratio: '' }), 'Enter the f/D ratio.');
assert.equal(failure({ ...base, efficiency: '' }), 'Enter the aperture efficiency.');
assert.equal(failure({ ...base, frequency: 'twelve' }),
  'Use digits only for the frequency, diameter, f/D and efficiency.');
assert.equal(failure({ ...base, diameter: '1,200' }),
  'Use digits only for the frequency, diameter, f/D and efficiency.');
assert.equal(failure({ ...base, frequency: '0' }),
  'The frequency must be between 100 MHz and 40 GHz.');
assert.equal(failure({ ...base, frequency: '50', freqUnit: 'mhz' }),
  'The frequency must be between 100 MHz and 40 GHz.');
assert.equal(failure({ ...base, frequency: '41' }),
  'The frequency must be between 100 MHz and 40 GHz.');
assert.equal(failure({ ...base, diameter: '0.05' }),
  'The dish diameter must be between 0.1 and 30 metres.');
assert.equal(failure({ ...base, diameter: '31' }),
  'The dish diameter must be between 0.1 and 30 metres.');
assert.equal(failure({ ...base, diameter: '0.3', lengthUnit: 'ft' }),
  'The dish diameter must be between 0.33 and 98 feet.');
assert.equal(failure({ ...base, diameter: '99', lengthUnit: 'ft' }),
  'The dish diameter must be between 0.33 and 98 feet.');
assert.equal(failure({ ...base, ratio: '0.24' }),
  'The f/D ratio must be between 0.25 and 0.75.');
assert.equal(failure({ ...base, ratio: '0.8' }),
  'The f/D ratio must be between 0.25 and 0.75.');
assert.equal(failure({ ...base, efficiency: '29' }),
  'The aperture efficiency must be between 30% and 85%.');
assert.equal(failure({ ...base, efficiency: '90' }),
  'The aperture efficiency must be between 30% and 85%.');
assert.equal(failure({ ...base, freqUnit: 'hz' }),
  'Choose gigahertz or megahertz for the frequency.');
assert.equal(failure({ ...base, lengthUnit: 'cm' }),
  'Choose metres or feet for the dish diameter.');

// ---- Page contract.
assert.ok(/<h1>Parabolic Dish Antenna Planner<\/h1>/.test(html), 'heading');
assert.ok(/<form id="dish-form" novalidate>/.test(html), 'form');
for (const id of ['in-frequency', 'frequency-hint', 'in-freq-unit', 'in-diameter',
  'diameter-hint', 'in-length-unit', 'in-ratio', 'ratio-hint', 'in-efficiency',
  'efficiency-hint', 'err', 'run', 'copy', 'clear', 'status', 'out', 'headline',
  'sub', 'rows']) {
  assert.ok(html.includes('id="' + id + '"'), 'element id: ' + id);
}
for (const label of ['Frequency', 'Frequency unit', 'Dish diameter', 'Length unit',
  'f/D ratio', 'Aperture efficiency']) {
  assert.ok(html.includes('>' + label + '</label>'), 'label: ' + label);
}
assert.ok(/<button type="submit" id="run">Plan the dish<\/button>/.test(html), 'submit button');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/<th scope="col" class="num">Value<\/th>/.test(html), 'results header');
assert.ok(/nothing is sent or stored/.test(html), 'the note states local only');
assert.ok(!/https?:\/\//.test(html), 'no off-site links or requests');
assert.ok(!/<script[^>]+src="(?!\/assets\/)/.test(html), 'only local scripts');
assert.ok(!/\son(click|input|change|submit|keydown)=/.test(html), 'no inline event handlers');
assert.equal(html.match(/<script/g).length, 3, 'theme init, shared app and the tool script');
assert.ok(/min-height:44px/.test(html), '44px touch targets');
const ids = html.match(/\bid="[^"]+"/g).map((value) => value.slice(4, -1));
assert.equal(new Set(ids).size, ids.length, 'no duplicate ids');

console.log('parabolic dish antenna planner: all assertions passed');
