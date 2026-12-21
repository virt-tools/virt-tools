/* Rational method peak flow: an independent unit-definition model over a
   seeded sweep of catchments, both unit systems, the Iowa DOT worked examples,
   the Kirpich anchors, every refusal, catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'rational-method-peak-flow';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* rational-core:start */';
const endMarker = '/* rational-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|fetch\(|localStorage|navigator\./.test(core),
  'the core stays free of DOM and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = RationalCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const close = (actual, expected, label, tolerance = 1e-9) => {
  assert.ok(Number.isFinite(actual), label + ': not finite');
  assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)),
    label + ': expected ' + expected + ', got ' + actual);
};

// ---- An independent model built only from exact unit definitions: an inch is
// 0.0254 m, a foot 0.3048 m, an acre 43,560 square feet, a hectare 10^4 m^2.
// Nothing here reuses the page's constants or its order of operations.
const FOOT = 0.3048;
const ACRE_M2 = 43560 * FOOT * FOOT;
const HECTARE_M2 = 10000;
const INCH_M = 0.0254;
const M3S_PER_CFS = FOOT * FOOT * FOOT;

function oracle(input) {
  const coefficient = Number(input.coefficient);
  const area = Number(input.area);
  const areaM2 = input.areaUnit === 'hectares' ? area * HECTARE_M2 : area * ACRE_M2;
  const intensity = Number(input.intensity);
  const intensityM = (input.intensityUnit === 'mmhr' ? intensity / 1000 : intensity * INCH_M / 1000) * 1000;
  const rainRate = (input.intensityUnit === 'mmhr' ? intensity : intensity * (INCH_M * 1000)) / 1000;
  // rainRate is metres per hour.
  const peakM3s = coefficient * rainRate * areaM2 / 3600;
  const duration = input.duration === undefined || input.duration === '' ? null : Number(input.duration);
  const volumeM3 = duration === null ? null : peakM3s * duration * 60;
  const rainMm = duration === null ? null : (input.intensityUnit === 'mmhr' ? intensity : intensity * (INCH_M * 1000)) * duration / 60;
  let tcMin = null;
  if (input.length !== undefined && input.length !== '' && input.slope !== undefined && input.slope !== '') {
    const lengthM = input.lengthUnit === 'm' ? Number(input.length) : Number(input.length) * FOOT;
    tcMin = 0.0195 * Math.pow(lengthM, 0.77) * Math.pow(Number(input.slope) / 100, -0.385);
  }
  return { areaM2, intensityM, peakM3s, volumeM3, rainMm, tcMin };
}

// ---- A seeded sweep across areas, coefficients, intensities and unit choices.
let seed = 20261218;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
let checked = 0;
for (let index = 0; index < 60; index += 1) {
  const areaAcres = [0.002, 0.05, 0.34, 1, 2.5, 7.5, 40, 120, 160, 200, 640, 5000][index % 12];
  const hectares = index % 2 === 1;
  const coefficient = [0, 0.1, 0.35, 0.55, 0.75, 0.9, 0.95, 1][index % 8];
  const intensityInHr = [0.01, 0.2, 1, 2.5, 4, 6.79, 8.1, 25, 60][index % 9];
  const metric = index % 3 === 0;
  const duration = index % 4 === 0 ? null : [1, 5, 15, 60, 240, 1440][index % 6];
  const timing = index % 5 !== 0;
  const length = Math.max(1.5, [1, 50, 300, 800, 2400, 9800][index % 6] * (0.5 + random() * 1.5));
  const slope = [0.05, 0.5, 1.2, 2, 6, 25][index % 6];
  const input = {
    coefficient: String(coefficient),
    area: String(hectares ? areaAcres * ACRE_M2 / HECTARE_M2 : areaAcres),
    areaUnit: hectares ? 'hectares' : 'acres',
    intensity: String(metric ? intensityInHr * 25.4 : intensityInHr),
    intensityUnit: metric ? 'mmhr' : 'inhr',
    duration: duration === null ? '' : String(duration),
    length: timing ? String(length) : '',
    lengthUnit: index % 2 === 0 ? 'ft' : 'm',
    slope: timing ? String(slope) : '',
  };
  const result = C.solve(input);
  const model = oracle(input);
  close(result.peakM3s, model.peakM3s, 'the peak discharge in SI units', 1e-12);
  close(result.peakCfs * M3S_PER_CFS, result.peakM3s, 'cfs and cubic metres per second agree', 1e-12);
  if (model.volumeM3 === null) {
    assert.equal(result.volumeM3, null, 'no duration means no volume');
    assert.equal(result.rainfallMm, null, 'no duration means no rain depth');
  } else {
    close(result.volumeM3, model.volumeM3, 'the runoff volume', 1e-12);
    close(result.rainfallMm, model.rainMm, 'the rain depth', 1e-12);
    close(result.volumeM3, result.peakM3s * result.durationMin * 60, 'volume is the peak over the storm', 1e-12);
  }
  if (model.tcMin === null) {
    assert.equal(result.tcMin, null, 'no timing means no time of concentration');
  } else {
    close(result.tcMin, model.tcMin, 'the Kirpich time of concentration', 1e-12);
    const floorLength = input.lengthUnit === 'ft' ? 1.5 : 0.5;
    const shorterValue = Math.max(floorLength, length * 0.6);
    if (shorterValue < length) {
      const shorter = C.solve(Object.assign({}, input, { length: String(shorterValue) }));
      assert.ok(shorter.tcMin < result.tcMin, 'a shorter flow path takes less time');
    }
    const steeper = C.solve(Object.assign({}, input, { slope: String(slope * 2) }));
    assert.ok(steeper.tcMin < result.tcMin, 'a steeper slope is faster');
  }
  // The same physical catchment in the other unit system is the same discharge.
  const mirrored = C.solve(Object.assign({}, input, {
    area: String(hectares ? areaAcres : areaAcres * ACRE_M2 / HECTARE_M2),
    areaUnit: hectares ? 'acres' : 'hectares',
    intensity: String(metric ? intensityInHr : intensityInHr * 25.4),
    intensityUnit: metric ? 'inhr' : 'mmhr',
  }));
  close(mirrored.peakM3s, result.peakM3s, 'the unit system does not change the discharge', 1e-12);
  // Doubling a single factor doubles the peak, as long as it stays in range.
  const factor = Number(input.intensity) * 2 * (input.intensityUnit === 'mmhr' ? 1 : 25.4) <= 2540 ? 2 : 0.5;
  const doubled = C.solve(Object.assign({}, input, { intensity: String(Number(input.intensity) * factor) }));
  close(doubled.peakM3s, result.peakM3s * factor, 'the peak is linear in the intensity', 1e-12);
  const doubledArea = C.solve(Object.assign({}, input, { area: String(Number(input.area) * 2) }));
  close(doubledArea.peakM3s, result.peakM3s * 2, 'the peak is linear in the area', 1e-12);
  checked += 1;
}
assert.ok(checked === 60, 'the sweep solved every case, got ' + checked);

// A zero coefficient really is dry, and a coefficient of one is all runoff.
assert.equal(C.solve({ coefficient: '0', area: '3', areaUnit: 'acres', intensity: '2', intensityUnit: 'inhr' }).peakCfs, 0,
  'no runoff coefficient gives no flow');
close(C.solve({ coefficient: '1', area: '3', areaUnit: 'acres', intensity: '2', intensityUnit: 'inhr' }).peakM3s,
  1 * (2 * 0.0254) * (3 * ACRE_M2) / 3600, 'a coefficient of one passes all the rain', 1e-12);

// ---- The published anchors.
const iowaCombined = C.solve({ coefficient: '0.44', area: '0.34', areaUnit: 'acres', intensity: '6.79', intensityUnit: 'inhr', duration: '7' });
assert.ok(Math.abs(iowaCombined.peakCfs - 1.02) < 0.01, 'Iowa DOT combined area: 1.02 cfs, got ' + iowaCombined.peakCfs);
const iowaLawn = C.solve({ coefficient: '0.25', area: '0.25', areaUnit: 'acres', intensity: '6.79', intensityUnit: 'inhr' });
assert.ok(Math.abs(iowaLawn.peakCfs - 0.42) < 0.01, 'Iowa DOT lawn: 0.42 cfs, got ' + iowaLawn.peakCfs);
const iowaPavement = C.solve({ coefficient: '0.95', area: '0.09', areaUnit: 'acres', intensity: '8.10', intensityUnit: 'inhr' });
assert.ok(Math.abs(iowaPavement.peakCfs - 0.69) < 0.01, 'Iowa DOT pavement: 0.69 cfs, got ' + iowaPavement.peakCfs);
// The composite coefficient in the same example is area weighted: (0.25 * 0.25 + 0.95 * 0.09) / 0.34 = 0.435, which the manual rounds to 0.44.
const weighted = (0.25 * 0.25 + 0.95 * 0.09) / 0.34;
close(weighted, 0.43529411764705883, 'the example composite coefficient', 1e-12);
assert.equal(iowaCombined.coefficient, 0.44, 'the example enters the manual\'s rounded 0.44');
assert.ok(Math.abs(iowaCombined.peakCfs - weighted * 6.79 * 0.34 * (43560 / 12 / 3600)) < 0.02,
  'the rounded coefficient changes the peak by about 0.01 cfs, which is why the manual prints 1.02');

const oneAcre = C.solve({ coefficient: '1', area: '1', areaUnit: 'acres', intensity: '1', intensityUnit: 'inhr' });
close(oneAcre.peakCfs, 43560 / 12 / 3600, 'one acre at one inch per hour is 1.0083 cfs', 1e-12);
assert.ok(Math.abs(oneAcre.peakCfs - 1) < 0.01, 'the acre-inch-per-hour identity rounds to one cfs');

const hectares = C.solve({ coefficient: '0.5', area: '1', areaUnit: 'hectares', intensity: '36', intensityUnit: 'mmhr' });
close(hectares.peakM3s, 0.5 * 36 * 1 / 360, 'the SI form is C i A / 360', 1e-12);
close(hectares.peakM3s, 0.05, 'one hectare at 36 mm/h with C = 0.5 is 0.05 cubic metres per second', 1e-12);

// Kirpich: 2,400 ft at a 1.2 per cent slope is the published 17.2 minutes,
// and 2400^0.77 * 0.012^-0.385 * 0.0078 is the traditional form of the same line.
const kirpichUs = C.solve({ coefficient: '0.5', area: '10', areaUnit: 'acres', intensity: '2', intensityUnit: 'inhr', length: '2400', lengthUnit: 'ft', slope: '1.2' });
assert.ok(Math.abs(kirpichUs.tcMin - 17.2) < 0.15, 'Kirpich 2,400 ft at 1.2 per cent: 17.2 min, got ' + kirpichUs.tcMin);
close(kirpichUs.tcMin, 0.0078 * Math.pow(2400, 0.77) * Math.pow(0.012, -0.385), 'the traditional K = 0.0078 form agrees', 4e-3);
const kirpichSi = C.solve({ coefficient: '0.5', area: '4', areaUnit: 'hectares', intensity: '50', intensityUnit: 'mmhr', length: '500', lengthUnit: 'm', slope: '2' });
assert.ok(Math.abs(kirpichSi.tcMin - 10.5) < 0.1, 'Kirpich 500 m at 2 per cent: 10.5 min, got ' + kirpichSi.tcMin);
close(kirpichSi.tcMin, 0.0195 * Math.pow(500, 0.77) * Math.pow(0.02, -0.385), 'the SI K = 0.0195 form', 1e-12);
// The units of the flow path do not change the answer: 2,400 ft is 731.52 m.
const kirpichMetres = C.solve({ coefficient: '0.5', area: '10', areaUnit: 'acres', intensity: '2', intensityUnit: 'inhr', length: '731.52', lengthUnit: 'm', slope: '1.2' });
close(kirpichMetres.tcMin, kirpichUs.tcMin, 'the flow length unit does not change the time of concentration', 1e-12);

// ---- Boundaries are accepted and refusals name the field.
const base = { coefficient: '0.5', area: '1', areaUnit: 'acres', intensity: '2', intensityUnit: 'inhr', duration: '', length: '', lengthUnit: 'ft', slope: '' };
const message = (input) => {
  try { C.solve(input); } catch (error) { return error.message; }
  return null;
};
assert.ok(C.solve(Object.assign({}, base, { area: '0.001' })).peakCfs > 0, 'the smallest area is accepted');
assert.ok(C.solve(Object.assign({}, base, { area: '100000' })).peakCfs > 0, 'the largest area is accepted');
assert.ok(C.solve(Object.assign({}, base, { intensity: '0.01' })).peakCfs > 0, 'the weakest intensity is accepted');
assert.ok(C.solve(Object.assign({}, base, { intensity: '100' })).peakCfs > 0, 'the strongest intensity is accepted');
assert.ok(C.solve(Object.assign({}, base, { coefficient: '0' })).peakCfs === 0, 'a zero coefficient is accepted');
assert.ok(C.solve(Object.assign({}, base, { coefficient: '1' })).peakCfs > 0, 'a coefficient of one is accepted');
assert.ok(C.solve(Object.assign({}, base, { duration: '1' })).volumeM3 > 0, 'a one-minute storm is accepted');
assert.ok(C.solve(Object.assign({}, base, { duration: '10080' })).volumeM3 > 0, 'a seven-day storm is accepted');
assert.ok(C.solve(Object.assign({}, base, { length: '1', slope: '0.01' })).tcMin > 0, 'the shallowest path is accepted');
assert.ok(C.solve(Object.assign({}, base, { length: '98000', slope: '50' })).tcMin > 0, 'the steepest path is accepted');

assert.equal(message(Object.assign({}, base, { coefficient: '' })), C.MESSAGES.coefficient, 'a blank coefficient is refused');
assert.equal(message(Object.assign({}, base, { coefficient: '1.5' })), C.MESSAGES.coefficient, 'a coefficient above one is refused');
assert.equal(message(Object.assign({}, base, { area: '' })), C.MESSAGES.area, 'a blank area is refused');
assert.equal(message(Object.assign({}, base, { area: '0' })), C.MESSAGES.area, 'a zero area is refused');
assert.equal(message(Object.assign({}, base, { area: '200000' })), C.MESSAGES.area, 'an oversized area is refused');
assert.equal(message(Object.assign({}, base, { areaUnit: 'roods' })), C.MESSAGES.areaUnit, 'an unknown area unit is refused');
assert.equal(message(Object.assign({}, base, { intensity: '0' })), C.MESSAGES.intensity, 'a zero intensity is refused');
assert.equal(message(Object.assign({}, base, { intensity: '2 in/hr' })), C.MESSAGES.intensity, 'a unit inside the intensity is refused');
assert.equal(message(Object.assign({}, base, { intensityUnit: 'cfs' })), C.MESSAGES.intensityUnit, 'an unknown intensity unit is refused');
assert.equal(message(Object.assign({}, base, { duration: '0' })), C.MESSAGES.duration, 'a zero-length storm is refused');
assert.equal(message(Object.assign({}, base, { duration: '20000' })), C.MESSAGES.duration, 'an over-long storm is refused');
assert.equal(message(Object.assign({}, base, { length: '0.1', slope: '1' })), C.MESSAGES.length, 'a flow path below one foot is refused');
assert.equal(message(Object.assign({}, base, { length: '500' })), C.MESSAGES.timing, 'a length without a slope is refused');
assert.equal(message(Object.assign({}, base, { slope: '2' })), C.MESSAGES.timing, 'a slope without a length is refused');
assert.equal(message(Object.assign({}, base, { length: '500', slope: '0' })), C.MESSAGES.slope, 'a zero slope is refused');
assert.equal(message(Object.assign({}, base, { length: '500', slope: '60' })), C.MESSAGES.slope, 'a slope above 50 per cent is refused');
assert.equal(message(Object.assign({}, base, { length: '500', lengthUnit: 'miles', slope: '1' })), C.MESSAGES.lengthUnit, 'an unknown length unit is refused');

// Numeric input is accepted as well as text, because the catalog and a Node
// sweep both hand the core numbers.
close(C.solve({ coefficient: 0.5, area: 1, areaUnit: 'acres', intensity: 2, intensityUnit: 'inhr' }).peakCfs,
  C.solve(base).peakCfs, 'numeric and textual inputs agree', 1e-12);

// ---- Catalog replay.
let replayed = 0;
let cases = 0;
for (const testCase of record.testCases) {
  cases += 1;
  const run = () => C.solve(testCase.input);
  if (testCase.kind === 'validation') {
    assert.throws(run, (error) => error.message === testCase.expectedError, testCase.name);
    continue;
  }
  const result = run();
  for (const [field, expected] of Object.entries(testCase.expected)) {
    const actual = result[field];
    if (expected === null) {
      assert.equal(actual, null, testCase.name + ': ' + field + ' should be null');
    } else {
      close(actual, expected, testCase.name + ' ' + field, 1e-12);
    }
    replayed += 1;
  }
}
assert.ok(cases >= 30, 'the catalog carries at least thirty cases');
assert.ok(replayed >= 40, 'the golden cases publish their fields');

// ---- Metadata and the page contract.
assert.equal(record.name, 'Rational Method Peak Flow Calculator', 'name');
assert.equal(record.category, 'Environment', 'category');
assert.equal(record.subcategory, 'Estimation & calculation', 'subcategory');
assert.equal(record.risk, 'low', 'risk: hydrology arithmetic over the user\'s own numbers');
assert.equal(record.maturity, 'draft', 'maturity is draft');
assert.equal(record.reviewedAt, null, 'not yet reviewed');
assert.equal(record.listed, true, 'listed');
assert.ok(record.description.length > 100, 'description states the input and output');
assert.equal(record.sources.length, 2, 'two sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 80, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url.includes('iowadot.gov/design-manual')), 'the Iowa DOT source');
assert.ok(record.sources.some((source) => source.url.includes('txdot.gov/manuals/des/hyd')), 'the Texas DOT source');
assert.ok(/Q = C i A/.test(record.method), 'method states the rational formula');
assert.ok(/0\.0195 L\^0\.77 S\^-0\.385/.test(record.method), 'method states Kirpich');
assert.ok(/4,046\.8564224/.test(record.method), 'method states the acre');
assert.ok(/1\.0083/.test(record.method), 'method states the acre-inch identity');
assert.ok(/1\.02/.test(record.method) && /0\.69/.test(record.method), 'method states the worked anchors');
assert.ok(/10\.5 minutes/.test(record.method), 'method states the Kirpich anchor');
assert.ok(/160 acres/.test(record.method), 'method states the manual limit');
assert.ok(record.method.length > 800, 'the method explains the arithmetic and its limits');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
for (const alias of ['Rational Runoff Calculator', 'Peak Discharge Calculator', 'Q = CiA Calculator']) {
  assert.ok(record.aliases.includes(alias), 'alias present: ' + alias);
}
for (const tag of ['hydrology', 'stormwater', 'rational-method', 'peak-flow', 'kirpich']) {
  assert.ok(record.tags.includes(tag), 'tag present: ' + tag);
}
assert.equal(catalog.tools.length, 3139, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2877, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Environment').length, 82, 'Environment count');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears exactly once');

// ---- The slug, name and aliases stay unique across every record.
const owners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!owners.has(folded)) owners.set(folded, new Set());
    owners.get(folded).add(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases)) {
  assert.deepEqual(Array.from(owners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
const others = catalog.tools.filter((tool) => tool.slug !== slug);
assert.ok(!others.some((tool) => /rational|kirpich|peak-discharge/i.test(tool.slug)), 'no other slug is a rational-method tool');
assert.ok(!others.some((tool) => /rational method|kirpich/i.test(tool.name)), 'no other name is a rational-method tool');

const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 10, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
for (const id of ['coefficient', 'area', 'intensity', 'duration', 'length', 'slope']) {
  assert.ok(html.includes('<label for="' + id + '"'), 'control is labelled: ' + id);
}
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/aria-describedby="rational-hint"/.test(html), 'the inputs share a hint');
assert.ok(/aria-label="Drainage area unit"/.test(html), 'the unit select is labelled');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/@media \(max-width:600px\)/.test(html), 'the layout collapses on narrow screens');
assert.ok(/overflow-wrap:anywhere/.test(html), 'long values wrap');
// The shared sheet sets width:100% on every select, so the paired ones need width:auto.
assert.ok(/\.field select\{width:auto/.test(html), 'the unit select keeps its own width');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/<img\b|<iframe\b|@import|<link[^>]+href="(?!\/assets\/style\.css)/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(!/\son[a-z]+="/i.test(html), 'no inline event handlers');

console.log('rational method: ' + checked + ' catchments against an independent unit model, '
  + 'the 1.02/0.42/0.69 cfs and 17.2/10.5 minute published anchors, '
  + replayed + ' catalog fields across ' + cases + ' cases replayed; page contract passes');
