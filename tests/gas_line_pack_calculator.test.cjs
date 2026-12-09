/* Regression checks for the gas line pack calculator: the bore and volume
   arithmetic, the ideal gas density with a supplied Z, the standard volume at
   15 C and 101.325 kPa, the unit systems, and the page's offline contract.
   The model is re-derived here from the constants rather than calling the
   page's helpers, and the standard cubic foot ratio is computed from the
   temperature and pressure definitions so a wrong reference fails the suite. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'gas-line-pack-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* glp-core:start */');
const end = html.indexOf('/* glp-core:end */');
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + '/* glp-core:end */'.length);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = GasLinePackCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.solve(input));
const failure = (input) => {
  try {
    C.solve(input);
  } catch (error) {
    return error.message;
  }
  return null;
};

// ---- Independent constants, transcribed from the cited references.
const R = 8.314462618;              // CODATA molar gas constant, J/(mol K)
const P_ATM = 101325;               // Pa, one standard atmosphere
const T_STD = 273.15 + 15;          // 15 C, the standard cubic metre reference
const T_SCF = (459.67 + 60) * 5 / 9; // 60 F, the standard cubic foot reference
const SCF_M3 = 0.028316846592;      // m3 in one cubic foot
const M_AIR = 28.96;                // g/mol, molar mass of air
const MM_PER_IN = 25.4;
const M_PER_MI = 1609.344;
const PA_PER_PSI = 6894.757293168;

const round = (value, digits) => {
  const factor = 10 ** digits;
  const rounded = Math.round(value * factor + 1e-9) / factor;
  return rounded === 0 ? 0 : rounded;
};

// ---- The model, written from the definition rather than from the page.
function oracle(input) {
  const us = input.system === 'us';
  const odMm = Number(input.od) * (us ? MM_PER_IN : 1);
  const wallMm = Number(input.wall) * (us ? MM_PER_IN : 1);
  const lengthM = Number(input.length) * (us ? M_PER_MI : 1000);
  const pressureBar = us ? Number(input.pressure) * PA_PER_PSI / 1e5 : Number(input.pressure);
  const tempC = us ? (Number(input.temp) - 32) * 5 / 9 : Number(input.temp);
  const sg = Number(input.sg);
  const z = Number(input.z);

  const idMm = odMm - 2 * wallMm;
  const volume = Math.PI / 4 * (idMm / 1000) ** 2 * lengthM;
  const molarMass = M_AIR * sg;                     // g/mol
  const kelvin = tempC + 273.15;
  const pressureAbs = pressureBar * 1e5 + P_ATM;    // Pa
  const density = pressureAbs * (molarMass / 1000) / (z * R * kelvin);
  const mass = density * volume;
  const moles = mass / (molarMass / 1000);
  const stdDensity = P_ATM * (molarMass / 1000) / (R * T_STD);
  const stdVolume = mass / stdDensity;
  const scf = moles * (R * T_SCF / P_ATM) / SCF_M3;
  return {
    idMm: round(idMm, 2),
    idIn: round(idMm / MM_PER_IN, 3),
    volumeM3: round(volume, 2),
    volumeFt3: round(volume / SCF_M3, 1),
    pressureAbsBar: round(pressureAbs / 1e5, 3),
    tempK: round(kelvin, 2),
    molarMass: round(molarMass, 4),
    density: round(density, 4),
    massKg: round(mass, 1),
    massT: round(mass / 1000, 3),
    massLb: round(mass * 2.2046226218, 1),
    stdVolume: round(stdVolume, 1),
    perKm: round(stdVolume / (lengthM / 1000), 1),
    perMi: round(stdVolume / (lengthM / M_PER_MI), 1),
    scf: round(scf, 0),
    mmscf: round(scf / 1e6, 4)
  };
}

const base = {
  system: 'metric', od: '508', wall: '12.7', length: '100',
  pressure: '70', temp: '15', sg: '0.65', z: '1'
};

// ---- Grid replay: the page and the oracle agree on every field.
const grid = [
  base,
  { ...base, z: '0.9' },
  { ...base, pressure: '0' },
  { ...base, pressure: '150', sg: '0.72', z: '0.85' },
  { ...base, od: '168.3', wall: '7.11', length: '12.5', pressure: '12', temp: '4', sg: '0.58', z: '0.97' },
  { ...base, od: '3000', wall: '25', length: '5000', pressure: '700', temp: '120', sg: '1.2', z: '1.5' },
  { ...base, od: '60.3', wall: '5.54', length: '0.25', pressure: '1', temp: '-50', sg: '0.4', z: '0.5' },
  { ...base, od: '1219', wall: '19.1', length: '500', pressure: '150', temp: '5', sg: '0.72', z: '0.85' }
];
for (const input of grid) {
  const got = run(input);
  const want = oracle(input);
  for (const [key, value] of Object.entries(want)) {
    assert.equal(got[key], value, JSON.stringify(input) + ' ' + key);
  }
}

// ---- The two unit systems describe the same pipe.
const metric = run(base);
const usInput = {
  system: 'us',
  od: String(508 / MM_PER_IN),
  wall: String(12.7 / MM_PER_IN),
  length: String(100000 / M_PER_MI),
  pressure: String(70 * 1e5 / PA_PER_PSI),
  temp: String(15 * 9 / 5 + 32),
  sg: '0.65',
  z: '1'
};
const us = run(usInput);
for (const key of ['idMm', 'volumeM3', 'density', 'massKg', 'massT', 'stdVolume', 'scf']) {
  assert.ok(Math.abs(us[key] - metric[key]) <= Math.abs(metric[key]) * 1e-5,
    'unit systems agree on ' + key + ': ' + us[key] + ' vs ' + metric[key]);
}
assert.equal(us.tempC, 15, '59 F is 15 C');
assert.equal(us.pressureBar, 70, '1,015.26 psi is 70 bar');

// ---- Hand arithmetic: bore, volume and density for the default case.
const idMm = 508 - 2 * 12.7;
assert.equal(idMm, 482.6);
assert.ok(Math.abs(metric.idMm - idMm) < 1e-9, 'bore is diameter less twice the wall');
const volume = Math.PI / 4 * (idMm / 1000) ** 2 * 100000;
assert.ok(Math.abs(metric.volumeM3 - volume) / volume < 1e-6, 'cylinder volume');
const density = (70 * 1e5 + 101325) * (28.96 * 0.65 / 1000) / (8.314462618 * 288.15);
assert.ok(Math.abs(metric.density - density) / density < 2e-6, 'ideal gas density');
assert.ok(Math.abs(metric.massKg - density * volume) / metric.massKg < 1e-6, 'mass is density times volume');

// ---- At atmosphere with Z = 1 the line holds its own volume of standard gas.
const atAtmosphere = run({ ...base, pressure: '0' });
assert.ok(Math.abs(atAtmosphere.stdVolume / atAtmosphere.volumeM3 - 1) < 1e-4,
  'a line at 15 C and 1 atm holds its own volume in standard cubic metres');
assert.ok(Math.abs(atAtmosphere.density - 0.7961) < 5e-4, 'natural gas at 15 C and 1 atm is about 0.8 kg/m3');

// ---- Standard cubic feet keep 60 F, so the ratio is 35.38, not 35.31.
const ratio = metric.scf / metric.stdVolume;
const expectedRatio = T_SCF / (T_STD * SCF_M3);
assert.ok(Math.abs(ratio - expectedRatio) / expectedRatio < 1e-5, 'scf per standard cubic metre');
assert.ok(Math.abs(ratio - 35.3137) > 0.05, 'the cold 60 F reference is not a bare cubic-foot conversion');

// ---- Linearity and monotonicity.
const doubleLength = run({ ...base, length: '200' });
assert.ok(Math.abs(doubleLength.massKg / metric.massKg - 2) < 1e-6, 'mass doubles with length');
assert.ok(Math.abs(doubleLength.stdVolume / metric.stdVolume - 2) < 1e-6, 'standard volume doubles with length');
assert.ok(Math.abs(metric.perMi / metric.perKm - 1.609344) < 1e-4, 'a mile holds 1.61 km worth of line pack');
const higherPressure = run({ ...base, pressure: '140' });
const hotter = run({ ...base, temp: '45' });
const higherZ = run({ ...base, z: '1.2' });
const heavier = run({ ...base, sg: '0.8' });
assert.ok(higherPressure.massKg > metric.massKg, 'more pressure packs more gas');
assert.ok(hotter.massKg < metric.massKg, 'a hotter line packs less gas');
assert.ok(higherZ.massKg < metric.massKg, 'a larger Z packs less gas');
assert.ok(heavier.massKg > metric.massKg, 'a heavier gas packs more mass');
assert.equal(heavier.stdVolume, metric.stdVolume, 'standard volume counts moles, so specific gravity cancels');

// ---- A thicker wall squeezes the bore and the volume with its square.
const thicker = run({ ...base, wall: '25.4' });
const boreRatio = (508 - 2 * 25.4) / (508 - 2 * 12.7);
assert.ok(Math.abs(thicker.volumeM3 / metric.volumeM3 - boreRatio ** 2) < 1e-6,
  'volume follows the square of the bore');

// ---- Refusals carry their own wording.
const refusals = [
  [{ ...base, od: '' }, 'Enter the outside diameter.'],
  [{ ...base, od: 'big' }, 'The outside diameter must be a number, such as 508 or 20.'],
  [{ ...base, od: '0' }, 'The outside diameter must be greater than 0.'],
  [{ ...base, od: '3100' }, 'The outside diameter must be at most 3,000 mm (118.11 in).'],
  [{ ...base, wall: '' }, 'Enter the wall thickness.'],
  [{ ...base, wall: 'x' }, 'The wall thickness must be a number, such as 12.7 or 0.5.'],
  [{ ...base, wall: '0' }, 'The wall thickness must be greater than 0.'],
  [{ ...base, wall: '254' }, 'The wall thickness must be less than half the outside diameter, so the pipe keeps a bore.'],
  [{ ...base, length: '' }, 'Enter the length of the section.'],
  [{ ...base, length: 'q' }, 'The length must be a number, such as 100 or 62.'],
  [{ ...base, length: '0' }, 'The length must be greater than 0.'],
  [{ ...base, length: '6000' }, 'The length must be at most 5,000 km (3,106.86 mi).'],
  [{ ...base, pressure: '' }, 'Enter the operating pressure, or 0 for a line at atmospheric pressure.'],
  [{ ...base, pressure: 'p' }, 'The operating pressure must be a number, such as 70 or 1015.'],
  [{ ...base, pressure: '-1' }, 'The operating pressure cannot be negative.'],
  [{ ...base, pressure: '800' }, 'The operating pressure must be at most 700 bar (10,152.64 psi).'],
  [{ ...base, temp: '' }, 'Enter the gas temperature.'],
  [{ ...base, temp: 't' }, 'The gas temperature must be a number, such as 15 or 59.'],
  [{ ...base, temp: '-60' }, 'The gas temperature must be at least -50 \u00b0C (-58 \u00b0F).'],
  [{ ...base, temp: '130' }, 'The gas temperature must be at most 120 \u00b0C (248 \u00b0F).'],
  [{ ...base, sg: '' }, 'Enter the gas specific gravity.'],
  [{ ...base, sg: 's' }, 'The specific gravity must be a number, such as 0.65.'],
  [{ ...base, sg: '0.3' }, 'The specific gravity must be between 0.4 and 1.2.'],
  [{ ...base, sg: '1.3' }, 'The specific gravity must be between 0.4 and 1.2.'],
  [{ ...base, z: '' }, 'Enter the compressibility factor.'],
  [{ ...base, z: 'z' }, 'The compressibility factor must be a number, such as 0.9.'],
  [{ ...base, z: '0.4' }, 'The compressibility factor must be between 0.5 and 1.5.'],
  [{ ...base, z: '1.6' }, 'The compressibility factor must be between 0.5 and 1.5.'],
  [{ ...base, system: 'si' }, 'Choose a unit system from the list.']
];
for (const [input, message] of refusals) {
  assert.equal(failure(input), message, JSON.stringify(input));
}
// The limits themselves are accepted.
for (const input of [{ ...base, od: '3000' }, { ...base, pressure: '700' }, { ...base, temp: '-50' },
  { ...base, temp: '120' }, { ...base, sg: '0.4' }, { ...base, sg: '1.2' },
  { ...base, z: '0.5' }, { ...base, z: '1.5' }, { ...base, length: '5000' }]) {
  assert.equal(failure(input), null, 'limit accepted: ' + JSON.stringify(input));
}

// ---- Display helpers never print a bare zero for a short spur.
assert.equal(C.group(1095.375, 2), '1,095.38');
assert.equal(C.group(1234567.8, 0), '1,234,568');
assert.equal(C.group(-12.5, 1), '-12.5');
assert.equal(C.rate(12820), '12,820');
assert.equal(C.rate(0.2), '0.2');

// ---- Catalog replay: every case in the shipped record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(entry.category, 'Oil, Gas & Marine Engineering');
assert.equal(entry.subcategory, 'Estimation & calculation');
assert.equal(entry.risk, 'moderate');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.listed, true);
assert.ok(entry.guidance.length > 200, 'guidance explains what the estimate leaves out');
assert.ok(entry.method.length > 1200, 'the method explains the bore, density, references and limits');
assert.equal(entry.sources.length, 2, 'two sources');
assert.deepEqual(entry.sources.map((source) => source.url), [
  'https://physics.nist.gov/cgi-bin/cuu/Value?r',
  'https://en.wikipedia.org/wiki/Standard_conditions_for_temperature_and_pressure'
], 'the gas constant and the standard references');
for (const source of entry.sources) {
  assert.ok(source.title.length > 40, 'each source names what it supports');
}
assert.equal(entry.testCases.length, 23, 'all catalog cases shipped');
const kinds = (kind) => entry.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(kinds('golden'), 6);
assert.equal(kinds('boundary'), 4);
assert.equal(kinds('validation'), 13);
for (const testCase of entry.testCases) {
  if (testCase.expected.expectedError) {
    assert.equal(failure(testCase.input), testCase.expected.expectedError, testCase.name);
    continue;
  }
  const result = run(testCase.input);
  for (const [key, value] of Object.entries(testCase.expected)) {
    assert.deepEqual(result[key], value, testCase.name + ' ' + key);
  }
}

// ---- Uniqueness: no other record claims this slug, name, alias or capability.
const keyOwners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!keyOwners.has(folded)) keyOwners.set(folded, new Set());
    keyOwners.get(folded).add(tool.slug);
  }
}
for (const key of [entry.slug, entry.name].concat(entry.aliases)) {
  assert.deepEqual(Array.from(keyOwners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'aliases are internally unique');
assert.equal(new Set(entry.tags).size, entry.tags.length, 'tags are internally unique');
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const haystack = [tool.slug, tool.name, tool.description, (tool.aliases || []).join(' '), (tool.tags || []).join(' ')]
    .join(' ').toLowerCase();
  assert.ok(!/line pack|linepack|gas in (a |the )?pipeline|pipeline inventory|pipe internal volume/.test(haystack),
    'no duplicate line pack capability: ' + tool.slug);
}

// ---- Catalog totals and the category this tool joins.
assert.equal(catalog.tools.length, 2842, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2581, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Oil, Gas & Marine Engineering').length, 70, 'Oil, gas and marine count');

// ---- The page stays self-contained, offline, labelled and keyboard accessible.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'page must not use the network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'page must not load remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'page must not load remote styles');
assert.ok(!/https?:\/\/(?!www\.w3\.org\/)/.test(html), 'page must not link off-site');
assert.ok(html.includes('<form id="glp-form"'), 'form missing');
for (const id of ['system', 'od', 'wall', 'length', 'press', 'temp', 'sg', 'z', 'err', 'run', 'copy',
  'status', 'out', 'headline', 'subline', 'facts', 'notes']) {
  assert.ok(html.includes('id="glp-' + id + '"'), 'element id: glp-' + id);
}
assert.ok(html.includes('aria-live="polite"'), 'results are announced');
assert.ok(html.includes('role="alert"'), 'errors are announced');
assert.ok((html.match(/inputmode="decimal"/g) || []).length >= 7, 'the inputs ask for a decimal keyboard');
assert.ok(!/<input[^>]+type="number"/.test(html), 'text fields keep full control of validation');
assert.ok(html.indexOf('id="glp-od"') < html.indexOf('id="glp-out"'), 'inputs come before the result');
assert.ok(html.includes('id="glp-od-unit"') && html.includes('id="glp-temp-unit"'), 'units are labelled in the form');

console.log('gas line pack calculator: all checks passed');
