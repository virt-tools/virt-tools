/* Pyramidal horn designer: catalog replay of 43 cases, published worked
   values (IITG optimum-horn example and Balanis's 22.6 dBi 11 GHz design),
   a 400-point seeded sweep of the gain-curve identities, formatting,
   refusals, name and alias uniqueness and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'pyramidal-horn-antenna-designer';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* pyramidal-horn-core:start */';
const endMarker = '/* pyramidal-horn-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = PyramidalHornCore;', sandbox);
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
const base = { frequency: '11', freqUnit: 'ghz', gain: '22.6', width: '22.86', height: '10.16' };

// ---- Exported contract.
assert.equal(C.SPEED_OF_LIGHT, 299792458);
assert.equal(C.APERTURE_EFFICIENCY, 0.51);
assert.equal(C.MIN_FREQUENCY_MHZ, 300);
assert.equal(C.MAX_FREQUENCY_MHZ, 40000);
assert.equal(C.MIN_GAIN_DBI, 3);
assert.equal(C.MAX_GAIN_DBI, 40);
assert.equal(C.MIN_DIMENSION_MM, 1);
assert.equal(C.MAX_DIMENSION_MM, 600);
assert.equal(C.BEAMWIDTH_E_K, 56);
assert.equal(C.BEAMWIDTH_H_K, 67);
assert.deepEqual(plain(Object.keys(C)).sort(),
  ['APERTURE_EFFICIENCY', 'BEAMWIDTH_E_K', 'BEAMWIDTH_H_K', 'MAX_DIMENSION_MM',
    'MAX_FREQUENCY_MHZ', 'MAX_GAIN_DBI', 'MESSAGES', 'MIN_DIMENSION_MM',
    'MIN_FREQUENCY_MHZ', 'MIN_GAIN_DBI', 'SPEED_OF_LIGHT', 'formatAngle',
    'formatArea', 'formatFrequency', 'formatGain', 'formatLength',
    'formatWavelength', 'frequencyHz', 'parseNumber', 'round', 'solve', 'trim']);

// ---- Units and formatting.
assert.equal(C.frequencyHz(11, 'ghz'), 1.1e10);
assert.equal(C.frequencyHz(11000, 'mhz'), 1.1e10);
assert.equal(C.formatLength(0.163496), '163.5 mm');
assert.equal(C.formatLength(0.281224), '281.2 mm');
assert.equal(C.formatWavelength(0.0272539), '27.25 mm');
assert.equal(C.formatArea(0.02109), '210.9 cm\u00b2');
assert.equal(C.formatAngle(14.039), '14\u00b0');
assert.equal(C.formatGain(22.6), '22.6 dBi');
assert.equal(C.formatFrequency({ freqUnit: 'ghz', frequencyMhz: 11000 }), '11 GHz');
assert.equal(C.formatFrequency({ freqUnit: 'mhz', frequencyMhz: 11000 }), '11000 MHz');
assert.equal(C.trim(0.25, 2), '0.25');
assert.equal(C.trim(2.5, 2), '2.5');

// ---- Published anchors.
// IITG EE540 Lecture 29 solves the same design equation for a = 22.86 mm,
// b = 10.16 mm, 10 dBi at 10 GHz with a rounded 3e8 m/s and gets 44.9088 mm.
// With the exact speed of light the aperture is 44.881 mm.
const iitg = run({ ...base, frequency: '10', gain: '10' });
near(iitg.apertureWidthMetres * 1000, 44.881, 0.001, 'IITG 10 dBi aperture');
near(iitg.apertureHeightMetres * 1000, 31.246, 0.001, 'IITG 10 dBi height');
// Balanis's worked optimum design: 22.6 dBi at 11 GHz from WR-90 gives
// A = 6.0 lambda and a flare length near 10 lambda.
const example = run(base);
assert.equal(example.gainCheckDbi, 22.6);
near(example.apertureWidthMetres / example.wavelengthMetres, 5.999, 0.002, 'Balanis 6 lambda');
near(example.apertureHeightMetres / example.wavelengthMetres, 4.733, 0.002, 'Balanis height');
near(example.flareLengthMetres / example.wavelengthMetres, 10.319, 0.005, 'Balanis flare');
assert.equal(example.apertureWidthMetres, 0.163496);
assert.equal(example.apertureHeightMetres, 0.128994);
assert.equal(example.flareLengthMetres, 0.281224);
assert.equal(example.slantHMetres, 0.337002);
assert.equal(example.slantEMetres, 0.312007);
assert.equal(example.flareAngleHDegrees, 14.039);
assert.equal(example.flareAngleEDegrees, 11.93);
assert.equal(example.beamwidthEDegrees, 11.832);
assert.equal(example.beamwidthHDegrees, 11.169);
// The same design entered in MHz is identical.
assert.equal(run({ ...base, frequency: '11000', freqUnit: 'mhz' }).apertureWidthMetres,
  example.apertureWidthMetres);
// A 20 dBi design at 10 GHz from WR-90: 133.9 x 104.8 mm, close to the
// 13 x 10.5 cm figures the worked online example rounds to.
const twenty = run({ ...base, frequency: '10', gain: '20' });
assert.equal(twenty.apertureWidthMetres, 0.133877);
assert.equal(twenty.apertureHeightMetres, 0.10475);
assert.equal(twenty.gainCheckDbi, 20);

// ---- A 400-point seeded sweep of the design identities.
let seed = 20261220;
const random = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};
for (let trial = 0; trial < 400; trial += 1) {
  const useMhz = random() < 0.3;
  const freqGhz = 1 + random() * 39;
  const frequency = useMhz ? (freqGhz * 1000).toFixed(2) : freqGhz.toFixed(3);
  const freqUnit = useMhz ? 'mhz' : 'ghz';
  const freqMhz = Number(frequency) * (useMhz ? 1 : 1000);
  const wavelength = C.SPEED_OF_LIGHT / (freqMhz * 1e6);
  const width = (Math.max(wavelength * 1000 * 0.55, 2) + random() * 80).toFixed(3);
  const height = (Number(width) * (0.35 + random() * 0.5)).toFixed(3);
  if (Number(height) < 1 || Number(width) > 600 || Number(height) >= Number(width)) continue;
  const a = Number(width) / 1000;
  const b = Number(height) / 1000;
  const minGain = 10 * Math.log10(4 * Math.PI * 0.51 * a * b / (wavelength * wavelength));
  const gain = Math.min(40, Math.max(3, minGain + 0.5 + random() * 25));
  if (!(gain > minGain + 0.02) || gain > 40) continue;
  const label = trial + ': ' + frequency + ' ' + freqUnit + ', ' + gain.toFixed(2) + ' dBi, ' + width + ' x ' + height;

  const plan = run({ frequency, freqUnit, gain: gain.toFixed(2), width, height });
  assert.ok(Number.isFinite(plan.apertureWidthMetres), 'finite A ' + label);
  near(plan.gainCheckDbi, Number(gain.toFixed(2)), 0.0011, 'achieved gain ' + label);
  assert.ok(plan.apertureWidthMetres > a, 'A above a ' + label);
  assert.ok(plan.apertureHeightMetres > b, 'B above b ' + label);
  assert.ok(plan.flareLengthMetres > 0, 'flare positive ' + label);
  near(plan.apertureAreaSquareMetres,
    Math.pow(10, Number(gain.toFixed(2)) / 10) * wavelength * wavelength / (4 * Math.PI * 0.51),
    2e-4 * plan.apertureAreaSquareMetres + 6e-9, 'aperture area ' + label);
  // The two planes must share one axial flare length.
  near(plan.flareLengthMetres,
    (plan.apertureHeightMetres * plan.apertureHeightMetres - b * plan.apertureHeightMetres) /
      (2 * wavelength), 1e-3 * plan.flareLengthMetres + 1e-6, 'flare from B ' + label);
  near(plan.flareLengthMetres,
    plan.apertureWidthMetres * (plan.apertureWidthMetres - a) / (3 * wavelength),
    1e-3 * plan.flareLengthMetres + 1e-6, 'flare from A ' + label);
  const apexH = plan.flareLengthMetres * plan.apertureWidthMetres /
    (plan.apertureWidthMetres - a);
  const apexE = plan.flareLengthMetres * plan.apertureHeightMetres /
    (plan.apertureHeightMetres - b);
  near(plan.slantHMetres,
    Math.sqrt(apexH * apexH + Math.pow(plan.apertureWidthMetres / 2, 2)),
    1e-3 * plan.slantHMetres + 1e-6, 'slant H ' + label);
  near(plan.slantEMetres,
    Math.sqrt(apexE * apexE + Math.pow(plan.apertureHeightMetres / 2, 2)),
    1e-3 * plan.slantEMetres + 1e-6, 'slant E ' + label);
  near(plan.flareAngleHDegrees,
    Math.atan((plan.apertureWidthMetres - a) / (2 * plan.flareLengthMetres)) * 180 / Math.PI,
    0.05, 'angle H ' + label);
  near(plan.flareAngleEDegrees,
    Math.atan((plan.apertureHeightMetres - b) / (2 * plan.flareLengthMetres)) * 180 / Math.PI,
    0.05, 'angle E ' + label);
  near(plan.beamwidthEDegrees, 56 * wavelength / plan.apertureHeightMetres,
    2e-3 * plan.beamwidthEDegrees + 0.001, 'beamwidth E ' + label);
  near(plan.beamwidthHDegrees, 67 * wavelength / plan.apertureWidthMetres,
    2e-3 * plan.beamwidthHDegrees + 0.001, 'beamwidth H ' + label);
  near(plan.wavelengthMetres, wavelength, 1e-7, 'wavelength ' + label);
}

// ---- Catalog replay of the published cases.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(catalog.tools.length, 3140, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, 2878, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');
assert.equal(record.name, 'Pyramidal Horn Antenna Designer');
assert.equal(record.category, 'Communications Engineering');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.sources.length, 3, 'three sources');
assert.ok(record.sources.filter((source) => source.url).every((source) => /^https:\/\//.test(source.url)),
  'cited URLs are https');
assert.equal(record.testCases.length, 43, '43 catalog cases');
assert.equal(record.testCases.filter((entry) => entry.kind === 'golden').length, 12);
assert.equal(record.testCases.filter((entry) => entry.kind === 'boundary').length, 10);
assert.equal(record.testCases.filter((entry) => entry.kind === 'validation').length, 21);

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
  assert.equal(result.freqUnit, input.freqUnit, testCase.name + ' unit');
  assert.equal(result.targetGainDbi, Number(input.gain), testCase.name + ' gain');
  assert.equal(result.apertureEfficiency, 0.51, testCase.name + ' efficiency');
}

// ---- The catalog is the single place a name or alias may live.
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
assert.equal(failure({ ...base, gain: '' }), 'Enter the target gain.');
assert.equal(failure({ ...base, width: '' }), 'Enter the waveguide width a.');
assert.equal(failure({ ...base, height: '' }), 'Enter the waveguide height b.');
assert.equal(failure({ ...base, frequency: 'eleven' }),
  'Use digits only for the frequency, gain and waveguide dimensions.');
assert.equal(failure({ ...base, gain: '22,6' }),
  'Use digits only for the frequency, gain and waveguide dimensions.');
assert.equal(failure({ ...base, frequency: '0' }),
  'The frequency must be between 300 MHz and 40 GHz.');
assert.equal(failure({ ...base, frequency: '299', freqUnit: 'mhz' }),
  'The frequency must be between 300 MHz and 40 GHz.');
assert.equal(failure({ ...base, frequency: '41' }),
  'The frequency must be between 300 MHz and 40 GHz.');
assert.equal(failure({ ...base, gain: '2.9' }),
  'The target gain must be between 3 and 40 dBi.');
assert.equal(failure({ ...base, gain: '40.5' }),
  'The target gain must be between 3 and 40 dBi.');
assert.equal(failure({ ...base, width: '0.9' }),
  'The waveguide width a must be between 1 and 600 mm.');
assert.equal(failure({ ...base, width: '601' }),
  'The waveguide width a must be between 1 and 600 mm.');
assert.equal(failure({ ...base, height: '0.9' }),
  'The waveguide height b must be between 1 and 600 mm.');
assert.equal(failure({ ...base, height: '601' }),
  'The waveguide height b must be between 1 and 600 mm.');
assert.equal(failure({ ...base, height: '22.86' }),
  'The waveguide height b must be smaller than the width a.');
assert.equal(failure({ ...base, height: '30' }),
  'The waveguide height b must be smaller than the width a.');
assert.equal(failure({ ...base, freqUnit: 'khz' }),
  'Choose gigahertz or megahertz for the frequency.');
assert.equal(failure({ ...base, frequency: '6.5' }),
  'The waveguide width a is too small for this frequency: it must exceed half a wavelength so the TE10 mode propagates.');
assert.equal(failure({ ...base, gain: '3' }),
  'The gain is too low for this waveguide at this frequency: the horn must beat the open-ended waveguide aperture, so raise the target gain or use a smaller guide.');

// ---- Page contract.
assert.ok(/<h1>Pyramidal Horn Antenna Designer<\/h1>/.test(html), 'heading');
assert.ok(/<form id="horn-form" novalidate>/.test(html), 'form');
for (const id of ['in-frequency', 'frequency-hint', 'in-freq-unit', 'in-gain', 'gain-hint',
  'in-width', 'width-hint', 'in-height', 'height-hint', 'err', 'run', 'copy', 'clear',
  'status', 'out', 'headline', 'sub', 'rows', 'method']) {
  assert.ok(html.includes('id="' + id + '"'), 'element id: ' + id);
}
for (const label of ['Frequency', 'Frequency unit', 'Target gain', 'Waveguide width a',
  'Waveguide height b']) {
  assert.ok(html.includes('>' + label + '</label>'), 'label: ' + label);
}
assert.ok(/<button type="submit" id="run">Design the horn<\/button>/.test(html), 'submit button');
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

console.log('pyramidal horn antenna designer: all assertions passed');
