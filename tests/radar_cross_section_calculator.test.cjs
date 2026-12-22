/* Radar cross section: catalog replay of 44 cases, an independent recomputation
   over a grid, published anchors (the 1 m2 reference sphere, the 1 m plate at
   10 GHz, the 0.3 m trihedrals and Sandia SAND2014-0882 Table 1), scaling laws,
   optical-region warnings, unit equivalence, refusals and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'radar-cross-section-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* rcs-core:start */';
const endMarker = '/* rcs-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = RadarCrossSectionCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const calculate = (input) => plain(C.calculate(input));
const failure = (input) => {
  try { calculate(input); } catch (error) { return error.message; }
  return null;
};
const near = (actual, expected, tolerance, label) => {
  assert.ok(Math.abs(actual - expected) <= tolerance, label + ': ' + actual + ' vs ' + expected);
};
const relative = (actual, expected, tolerance, label) => {
  assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)),
    label + ': ' + actual + ' vs ' + expected);
};

// ---- Exported contract.
assert.deepEqual(plain(Object.keys(C)).sort(), ['DEFAULTS', 'calculate']);
assert.deepEqual(plain(C.DEFAULTS), { shape: 'sphere', freq: 10, unit: 'mm', radius: 150, width: 150, height: 150, edge: 150 });

const C0 = 299792458;
const FACTORS = { mm: 0.001, cm: 0.01, m: 1 };
const RANGES = {
  mm: { min: 1, max: 100000 },
  cm: { min: 0.1, max: 10000 },
  m: { min: 0.001, max: 100 }
};
const LABELS = {
  sphere: 'Sphere radius', plate: 'Plate width', triangular: 'Trihedral edge', square: 'Trihedral edge'
};
const r6 = (x) => Number(x.toPrecision(6));
const rf = (x, p) => Number(x.toFixed(p));

// Independent implementation of the documented arithmetic.
function recompute(input) {
  const merged = { ...C.DEFAULTS, ...(input || {}) };
  for (const key of Object.keys(merged)) if (merged[key] == null) merged[key] = C.DEFAULTS[key];
  const shape = String(merged.shape).trim().toLowerCase();
  if (!['sphere', 'plate', 'triangular', 'square'].includes(shape)) return { error: 'Choose a valid target shape.' };
  const unit = String(merged.unit).trim().toLowerCase();
  if (!FACTORS[unit]) return { error: 'Choose a valid dimension unit: millimetres, centimetres or metres.' };
  const check = (value, label, min, max, suffix) => {
    const raw = String(value == null ? '' : value).trim();
    const message = label + ' must be a number from ' + min + ' to ' + max + (suffix ? ' ' + suffix : '') + '.';
    if (!raw) return { error: label + ' is required.' };
    if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(raw)) return { error: message };
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed < min || parsed > max) return { error: message };
    return { value: parsed };
  };
  const freqCheck = check(merged.freq, 'Frequency', 0.001, 300, 'GHz');
  if (freqCheck.error) return freqCheck;
  const freq = freqCheck.value;
  const lambda = C0 / (freq * 1e9);
  const range = RANGES[unit];
  const factor = FACTORS[unit];
  let sigma;
  let size;
  let label;
  let threshold;
  let radiusM = null;
  let widthM = null;
  let heightM = null;
  let edgeM = null;
  if (shape === 'sphere') {
    const r = check(merged.radius, 'Sphere radius', range.min, range.max, unit);
    if (r.error) return r;
    radiusM = r.value * factor;
    sigma = Math.PI * radiusM * radiusM;
    size = 2 * Math.PI * radiusM / lambda;
    label = 'ka = 2πa/λ';
    threshold = 10;
  } else if (shape === 'plate') {
    const w = check(merged.width, 'Plate width', range.min, range.max, unit);
    if (w.error) return w;
    const h = check(merged.height, 'Plate height', range.min, range.max, unit);
    if (h.error) return h;
    widthM = w.value * factor;
    heightM = h.value * factor;
    sigma = 4 * Math.PI * (widthM * heightM) ** 2 / (lambda * lambda);
    size = Math.min(widthM, heightM) / lambda;
    label = 'smaller side / λ';
    threshold = 5;
  } else {
    const e = check(merged.edge, 'Trihedral edge', range.min, range.max, unit);
    if (e.error) return e;
    edgeM = e.value * factor;
    sigma = (shape === 'triangular' ? 4 * Math.PI / 3 : 12 * Math.PI) * edgeM ** 4 / (lambda * lambda);
    size = edgeM / lambda;
    label = 'edge / λ';
    threshold = 5;
  }
  return {
    shape, unit, freq,
    lambdaMm: rf(lambda * 1000, 4),
    sigmaM2: r6(sigma),
    sigmaDbsm: rf(10 * Math.log10(sigma), 2),
    equivalentSphereDiameterM: r6(2 * Math.sqrt(sigma / Math.PI)),
    electricalSize: r6(size),
    electricalSizeLabel: label,
    opticalThreshold: threshold,
    optical: size >= threshold,
    warnings: size < threshold ? ['warn'] : [],
    radiusM: radiusM == null ? null : r6(radiusM),
    widthM: widthM == null ? null : r6(widthM),
    heightM: heightM == null ? null : r6(heightM),
    edgeM: edgeM == null ? null : r6(edgeM)
  };
}

const SPHERE = { shape: 'sphere', freq: '10', unit: 'mm', radius: '150' };
const PLATE = { shape: 'plate', freq: '10', unit: 'mm', width: '150', height: '150' };
const TRI = { shape: 'triangular', freq: '10', unit: 'mm', edge: '150' };
const SQUARE = { shape: 'square', freq: '10', unit: 'mm', edge: '150' };

// ---- Published anchors.
const reference = calculate({ shape: 'sphere', freq: '10', unit: 'm', radius: String(Math.sqrt(1 / Math.PI)) });
near(reference.sigmaM2, 1, 1e-6, '1 m2 reference sphere');
near(reference.equivalentSphereDiameterM, 1.128379, 1e-6, '1 m2 sphere diameter');
near(reference.sigmaDbsm, 0, 0.001, '1 m2 sphere level');
const rt564 = calculate({ shape: 'sphere', freq: '10', unit: 'm', radius: '0.564' });
near(rt564.sigmaM2, 0.9993, 0.001, 'Radartutorial 0.564 m sphere');
const waveshedSphere = calculate(SPHERE);
near(waveshedSphere.sigmaM2, 0.070686, 1e-6, 'waveshed 0.15 m sphere');
near(waveshedSphere.sigmaDbsm, -11.51, 0.01, 'waveshed sphere dBsm');
near(waveshedSphere.equivalentSphereDiameterM, 0.3, 1e-6, 'sphere equivalent diameter is its own diameter');
const plate1m = calculate({ shape: 'plate', freq: '10', unit: 'm', width: '1', height: '1' });
near(plate1m.sigmaM2, 4 * Math.PI / ((C0 / 10e9) ** 2), 0.1, '1 m plate exact formula');
relative(plate1m.sigmaM2, 13963, 0.002, 'RFPCB rounded-c plate value');
near(plate1m.sigmaDbsm, 41.46, 0.01, '1 m plate dBsm');
const plateOracle = recompute({ shape: 'plate', freq: '10', unit: 'm', width: '1', height: '1' });
near(plate1m.sigmaM2, plateOracle.sigmaM2, 0.001, 'plate oracle agreement');
const tri300 = calculate({ shape: 'triangular', freq: '10', unit: 'mm', edge: '300' });
near(tri300.sigmaM2, 37.7513, 0.001, '0.3 m triangular trihedral');
near(tri300.sigmaDbsm, 15.77, 0.01, '0.3 m triangular level');
const square300 = calculate({ shape: 'square', freq: '10', unit: 'mm', edge: '300' });
near(square300.sigmaM2, 339.762, 0.01, '0.3 m square trihedral');
near(square300.sigmaDbsm, 25.31, 0.01, '0.3 m square level');
near(square300.sigmaM2 / tri300.sigmaM2, 9, 1e-4, 'square is nine times triangular');
// Sandia SAND2014-0882 Table 1, Ku-band rows reproduced at 16.7 GHz.
for (const [inches, expected] of [[12, 20.5], [16, 25.5], [20, 29.3]]) {
  const row = calculate({ shape: 'triangular', freq: '16.7', unit: 'mm', edge: String(inches * 25.4) });
  near(row.sigmaDbsm, expected, 0.08, 'Sandia Table 1 ' + inches + ' in');
}

// ---- Scaling, monotonicity and unit equivalence.
const baseSphere = calculate(SPHERE);
const bigSphere = calculate({ ...SPHERE, radius: '300' });
near(bigSphere.sigmaM2 / baseSphere.sigmaM2, 4, 1e-4, 'sphere area scales with radius squared');
near(bigSphere.sigmaDbsm - baseSphere.sigmaDbsm, 6.02, 0.011, 'doubling radius adds 6.02 dB');
const sphereGHz = calculate({ ...SPHERE, freq: '20' });
assert.equal(sphereGHz.sigmaM2, baseSphere.sigmaM2, 'sphere RCS is frequency independent');
near(sphereGHz.lambdaMm, baseSphere.lambdaMm / 2, 0.001, 'wavelength inverse law');
assert.ok(calculate({ ...SPHERE, freq: '3' }).warnings.length > 0, 'a sphere below ka 10 warns');
assert.equal(calculate({ ...SPHERE, freq: '3' }).optical, false, 'a sphere below ka 10 is flagged');
assert.ok(calculate({ ...SPHERE, freq: '0.1' }).warnings[0].includes('Rayleigh'), 'ka under one names the Rayleigh region');
assert.equal(calculate({ ...SPHERE, freq: '0.1' }).warnings.length, 1, 'one sphere warning');
assert.equal(baseSphere.warnings.length, 0, 'an optical sphere has no warning');

const basePlate = calculate(PLATE);
const doubleFreqPlate = calculate({ ...PLATE, freq: '20' });
near(doubleFreqPlate.sigmaM2 / basePlate.sigmaM2, 4, 1e-5, 'plate grows with frequency squared');
const bigPlate = calculate({ ...PLATE, width: '300', height: '300' });
near(bigPlate.sigmaM2 / basePlate.sigmaM2, 16, 1e-4, 'plate area squared');
near(calculate({ ...PLATE, width: '150', height: '150' }).sigmaM2,
  calculate({ ...PLATE, width: '300', height: '150' }).sigmaM2 / 4, 1e-4, 'plate side ratio');
const thinPlate = calculate({ shape: 'plate', freq: '10', unit: 'mm', width: '150', height: '100' });
near(thinPlate.sigmaM2 / basePlate.sigmaM2, (100 / 150) ** 2, 1e-5, 'narrowing one side scales area squared');
assert.equal(calculate({ ...PLATE, width: '140' }).optical, false, 'a plate side at 4.7 wavelengths is flagged');
assert.ok(calculate({ ...PLATE, width: '140' }).warnings.length > 0, 'a narrow plate warns');
assert.equal(basePlate.optical, true, 'a 5-wavelength plate is optical');

const baseTri = calculate(TRI);
const bigTri = calculate({ ...TRI, edge: '300' });
near(bigTri.sigmaM2 / baseTri.sigmaM2, 16, 1e-4, 'trihedral edge to the fourth');
near(calculate({ ...TRI, freq: '20' }).sigmaM2 / baseTri.sigmaM2, 4, 1e-5, 'trihedral grows with frequency squared');
assert.equal(calculate({ ...TRI, edge: '140' }).optical, false, 'a trihedral edge below five wavelengths is flagged');
assert.ok(calculate({ ...TRI, edge: '140' }).warnings.length > 0, 'a small trihedral warns');
assert.equal(baseTri.warnings.length, 0, 'a 5-wavelength trihedral is optical');
assert.equal(calculate(SQUARE).optical, true, 'square trihedral optical');
near(calculate(SQUARE).sigmaM2 / baseTri.sigmaM2, 9, 1e-4, 'square/triangular ratio');
// dBsm identity on every shape.
for (const result of [baseSphere, basePlate, baseTri, calculate(SQUARE), thinPlate]) {
  near(10 ** (result.sigmaDbsm / 10), result.sigmaM2, 0.005 * result.sigmaM2 + 1e-6, 'dBsm conversion');
  near(result.equivalentSphereDiameterM, 2 * Math.sqrt(result.sigmaM2 / Math.PI),
    0.001 * result.equivalentSphereDiameterM, 'equivalent diameter relation');
}

// Units: the same physical size in mm, cm and m agrees.
const sphereMm = calculate(SPHERE);
const sphereCm = calculate({ ...SPHERE, unit: 'cm', radius: '15' });
const sphereM = calculate({ ...SPHERE, unit: 'm', radius: '0.15' });
for (const result of [sphereCm, sphereM]) {
  assert.equal(result.sigmaM2, sphereMm.sigmaM2, 'sphere unit equivalence');
  assert.equal(result.optical, sphereMm.optical, 'sphere unit optical flag');
  near(result.radiusM, 0.15, 1e-9, 'sphere radius echo in metres');
}
const plateCm = calculate({ ...PLATE, unit: 'cm', width: '15', height: '15' });
const plateM = calculate({ ...PLATE, unit: 'm', width: '0.15', height: '0.15' });
for (const result of [plateCm, plateM]) assert.equal(result.sigmaM2, basePlate.sigmaM2, 'plate unit equivalence');
const triCm = calculate({ ...TRI, unit: 'cm', edge: '15' });
assert.equal(triCm.sigmaM2, baseTri.sigmaM2, 'trihedral unit equivalence');
// Hidden fields are ignored for the shape in use.
assert.equal(calculate({ ...SPHERE, width: 'not a number', height: '', edge: '-1' }).sigmaM2, baseSphere.sigmaM2,
  'sphere ignores the plate and trihedral fields');
assert.equal(calculate({ ...PLATE, radius: '1e9', edge: '' }).sigmaM2, basePlate.sigmaM2,
  'plate ignores the sphere and trihedral fields');

// ---- Refusals and bounds.
assert.equal(failure({ ...SPHERE, freq: '' }), 'Frequency is required.');
assert.equal(failure({ ...SPHERE, freq: '0' }), 'Frequency must be a number from 0.001 to 300 GHz.');
assert.equal(failure({ ...SPHERE, freq: '300.1' }), 'Frequency must be a number from 0.001 to 300 GHz.');
assert.equal(failure({ ...SPHERE, freq: '1e1' }), 'Frequency must be a number from 0.001 to 300 GHz.');
assert.equal(failure({ ...SPHERE, shape: 'cone' }), 'Choose a valid target shape.');
assert.equal(failure({ ...SPHERE, unit: 'ft' }), 'Choose a valid dimension unit: millimetres, centimetres or metres.');
assert.equal(failure({ ...SPHERE, radius: '' }), 'Sphere radius is required.');
assert.equal(failure({ ...SPHERE, radius: '0.5' }), 'Sphere radius must be a number from 1 to 100000 mm.');
assert.equal(failure({ ...SPHERE, radius: '100001' }), 'Sphere radius must be a number from 1 to 100000 mm.');
assert.equal(failure({ ...PLATE, width: '' }), 'Plate width is required.');
assert.equal(failure({ ...PLATE, height: '0' }), 'Plate height must be a number from 1 to 100000 mm.');
assert.equal(failure({ ...PLATE, unit: 'cm', height: '0' }), 'Plate height must be a number from 0.1 to 10000 cm.');
assert.equal(failure({ ...PLATE, unit: 'm', width: '101' }), 'Plate width must be a number from 0.001 to 100 m.');
assert.equal(failure({ ...TRI, edge: '0.0005' }), 'Trihedral edge must be a number from 1 to 100000 mm.');
assert.equal(failure({ ...TRI, unit: 'm', edge: '0.0005' }), 'Trihedral edge must be a number from 0.001 to 100 m.');
assert.equal(failure({ ...TRI, unit: 'm', edge: '1e2' }), 'Trihedral edge must be a number from 0.001 to 100 m.');
assert.equal(failure({ ...SQUARE, unit: 'm', edge: '100.1' }), 'Trihedral edge must be a number from 0.001 to 100 m.');
// Bounds themselves are accepted and keep the geometry inside the stated window.
assert.ok(calculate({ ...SPHERE, radius: '1', freq: '300' }).sigmaM2 > 0, 'minimum sphere accepted');
assert.ok(calculate({ ...SPHERE, unit: 'm', radius: '100', freq: '1' }).sigmaM2 > 0, 'maximum sphere accepted');
assert.ok(calculate({ ...TRI, unit: 'm', edge: '100', freq: '1' }).sigmaM2 > 0, 'maximum trihedral accepted');
assert.ok(calculate({ ...PLATE, unit: 'cm', width: '0.1', height: '0.1', freq: '300' }).sigmaM2 > 0, 'minimum plate accepted');
near(calculate({ ...SPHERE, radius: '47' }).electricalSize, 9.85, 0.01, 'sphere 47 mm ka');
near(calculate({ ...SPHERE, radius: '48' }).electricalSize, 10.06, 0.01, 'sphere 48 mm ka');
assert.equal(calculate({ ...SPHERE, radius: '47' }).optical, false, 'sphere 47 mm below optical');
assert.equal(calculate({ ...SPHERE, radius: '48' }).optical, true, 'sphere 48 mm optical');

// ---- 250-draw sweep against the independent model.
let seed = 20261222;
const random = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};
const shapes = ['sphere', 'plate', 'triangular', 'square'];
const units = ['mm', 'cm', 'm'];
let swept = 0;
for (let trial = 0; trial < 250; trial += 1) {
  const shape = shapes[trial % shapes.length];
  const unit = units[(trial * 7) % units.length];
  const range = RANGES[unit];
  const logMin = Math.log10(range.min);
  const logMax = Math.log10(range.max);
  const dim = (lo, hi) => Number((10 ** (lo + random() * (hi - lo))).toPrecision(5));
  const freq = Number((10 ** (-3 + random() * 5.477)).toPrecision(5));
  const input = { shape, unit, freq: String(Math.min(300, Math.max(0.001, freq))),
    radius: String(Math.min(range.max, dim(logMin, Math.min(logMax, logMin + 2)))),
    width: String(dim(logMin, Math.min(logMax, logMin + 2))),
    height: String(dim(logMin, Math.min(logMax, logMin + 2))),
    edge: String(dim(logMin, Math.min(logMax, logMin + 2))) };
  let result;
  try {
    result = calculate(input);
  } catch (error) {
    assert.fail('a sweep draw refused unexpectedly: ' + JSON.stringify(input) + ' ' + error.message);
  }
  const expected = recompute(input);
  for (const key of ['lambdaMm', 'sigmaM2', 'sigmaDbsm', 'equivalentSphereDiameterM', 'electricalSize',
    'optical', 'opticalThreshold', 'electricalSizeLabel', 'shape', 'unit']) {
    if (typeof expected[key] === 'number') {
      relative(result[key], expected[key], 1e-5, 'sweep ' + key + ' ' + JSON.stringify(input));
    } else {
      assert.equal(result[key], expected[key], 'sweep ' + key + ' ' + JSON.stringify(input));
    }
  }
  assert.equal(result.warnings.length > 0, expected.warnings.length > 0, 'sweep warning flag ' + JSON.stringify(input));
  assert.ok(result.sigmaM2 > 0 && Number.isFinite(result.sigmaDbsm), 'sweep finite result');
  if (result.shape === 'sphere') {
    near(result.radiusM, Number(input.radius) * FACTORS[unit], 1e-4 * result.radiusM + 1e-9, 'sweep radius echo');
  } else if (result.shape === 'plate') {
    near(result.widthM, Number(input.width) * FACTORS[unit], 1e-4 * result.widthM + 1e-9, 'sweep width echo');
    near(result.heightM, Number(input.height) * FACTORS[unit], 1e-4 * result.heightM + 1e-9, 'sweep height echo');
  } else {
    near(result.edgeM, Number(input.edge) * FACTORS[unit], 1e-4 * result.edgeM + 1e-9, 'sweep edge echo');
  }
  swept += 1;
}

// ---- Catalog replay.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(catalog.tools.length, 3160, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, 2898, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Communications Engineering').length, 85,
  'Communications Engineering count');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');
assert.equal(record.name, 'Radar Cross Section Calculator');
assert.equal(record.category, 'Communications Engineering');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.legacyCategory, null);
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
assert.ok(record.method.length > 900, 'method must describe the arithmetic');
assert.ok(record.sources.length === 3, 'three sources');
assert.ok(record.sources.filter((source) => source.url).every((source) => /^https:\/\//.test(source.url)),
  'cited URLs are https');
assert.equal(record.testCases.length, 44, '44 catalog cases');
assert.equal(record.testCases.filter((entry) => entry.kind === 'golden').length, 14);
assert.equal(record.testCases.filter((entry) => entry.kind === 'boundary').length, 12);
assert.equal(record.testCases.filter((entry) => entry.kind === 'validation').length, 18);

for (const testCase of record.testCases) {
  const input = testCase.input;
  if (testCase.expectedError) {
    assert.equal(failure(input), testCase.expectedError, 'refusal: ' + testCase.name);
    continue;
  }
  const result = calculate(input);
  const expected = testCase.expected;
  for (const key of Object.keys(expected)) {
    const want = expected[key];
    const got = key === 'warning' ? result.warnings.length > 0 : result[key];
    if (typeof want === 'number') {
      near(got, want, Math.max(1e-6, Math.abs(want) * 1e-6), testCase.name + ' ' + key);
    } else {
      assert.equal(got, want, testCase.name + ' ' + key);
    }
  }
  assert.equal(result.shape, input.shape, testCase.name + ' shape echo');
  assert.equal(result.unit, input.unit, testCase.name + ' unit echo');
  assert.equal(result.freq, Number(input.freq), testCase.name + ' frequency echo');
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
assert.equal(catalog.tools.filter((tool) => tool.name === record.name).length, 1, 'the name appears once');

// ---- Page contract.
assert.ok(/<h1>Radar Cross Section Calculator<\/h1>/.test(html), 'heading');
assert.ok(/<form id="rcs-form" novalidate>/.test(html), 'form');
for (const id of ['in-shape', 'shape-help', 'in-freq', 'freq-help', 'in-unit', 'unit-help',
  'in-radius', 'radius-help', 'in-width', 'width-help', 'in-height', 'height-help',
  'in-edge', 'edge-help', 'field-radius', 'field-width', 'field-height', 'field-edge',
  'err', 'run', 'reset', 'out', 'warn']) {
  assert.ok(html.includes('id="' + id + '"'), 'element id: ' + id);
}
for (const label of ['Target shape', 'Frequency', 'Dimensions in', 'Sphere radius',
  'Plate width', 'Plate height', 'Trihedral edge']) {
  assert.ok(html.includes('>' + label + '</label>'), 'label: ' + label);
}
assert.ok(/<option value="sphere" selected>Sphere<\/option>/.test(html), 'sphere option');
assert.ok(/<option value="plate">Flat plate<\/option>/.test(html), 'plate option');
assert.ok(/<option value="triangular">Triangular trihedral<\/option>/.test(html), 'triangular option');
assert.ok(/<option value="square">Square trihedral<\/option>/.test(html), 'square option');
assert.ok(/<option value="mm" selected>millimetres<\/option>/.test(html), 'mm option');
assert.ok(/<option value="cm">centimetres<\/option>/.test(html), 'cm option');
assert.ok(/<option value="m">metres<\/option>/.test(html), 'm option');
assert.ok(/<button type="submit" id="run">Calculate RCS<\/button>/.test(html), 'submit button');
assert.ok(/<button type="button" class="secondary" id="reset">Reset<\/button>/.test(html), 'reset button');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/aria-describedby="/.test(html), 'fields reference help text');
assert.ok(/no storage, uploads or network access/.test(html), 'the note states local only');
assert.ok(/\[hidden\]\{display:none!important\}/.test(html), 'hidden rows stay hidden');
assert.ok(/els\.fieldRadius\.hidden = shape !== "sphere"/.test(html), 'sphere field toggles');
assert.ok(/els\.fieldWidth\.hidden = shape !== "plate"/.test(html), 'plate width toggles');
assert.ok(/els\.fieldHeight\.hidden = shape !== "plate"/.test(html), 'plate height toggles');
assert.ok(/els\.fieldEdge\.hidden = shape !== "triangular" && shape !== "square"/.test(html), 'trihedral field toggles');
assert.ok(!/https?:\/\//.test(html), 'no off-site links or requests');
assert.ok(!/<script[^>]+src="(?!\/assets\/)/.test(html), 'only local scripts');
assert.ok(!/\son(click|input|change|submit|keydown)=/.test(html), 'no inline event handlers');
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html),
  'page must not use the network or storage');
assert.equal(html.match(/<script/g).length, 3, 'theme init, shared app and the tool script');
assert.ok(html.includes('/assets/app.js'), 'shared script missing');
assert.ok(html.includes('/assets/style.css'), 'shared stylesheet missing');
assert.ok(/RadarCrossSectionCore/.test(html), 'core export present');
const ids = html.match(/\bid="[^"]+"/g).map((value) => value.slice(4, -1));
assert.equal(new Set(ids).size, ids.length, 'no duplicate ids');

console.log('radar cross section: ' + record.testCases.length + ' catalog cases, ' + swept
  + ' swept trials, the published anchors and the independent model passed');
