/* Stripline trace impedance: catalog replay of 44 cases, an independent
   recomputation over a grid, the exact zero-thickness conformal-mapping
   check through AGM elliptic integrals (Cohn), the IPC-2141A narrow-strip
   cross-check, 14 finite-difference field-solve vectors, published design
   widths, scaling laws and the page's offline contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'stripline-trace-impedance-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* stripline-core:start */';
const endMarker = '/* stripline-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = StriplineCore;', sandbox);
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

// ---- Exported contract.
assert.deepEqual(plain(Object.keys(C)).sort(), ['DEFAULTS', 'calculate']);
assert.deepEqual(plain(C.DEFAULTS), { width: 0.25, spacing: 0.7, thickness: 0.035, er: 4.3, freq: 1, unit: 'mm' });

const PS_PER_MM = 3.3356409519815204;
const NH_PER_MM = 0.0033356409519815204;
const DEFAULT_INPUT = { width: 0.25, spacing: 0.7, thickness: 0.035, er: 4.3, freq: 1, unit: 'mm' };
const NARROW_MESSAGE = 'The trace is too narrow for this estimate: width / (plane spacing - copper thickness) must be at least 0.05.';

function roundHalfUp(value, places) {
  const factor = 10 ** places;
  return Math.floor(value * factor + 0.5) / factor;
}

// Independent transcription of the documented arithmetic, with the same
// branch order and rounding as the core.
function recompute(input) {
  const merged = { ...DEFAULT_INPUT, ...(input || {}) };
  for (const key of Object.keys(merged)) if (merged[key] == null) merged[key] = DEFAULT_INPUT[key];
  const unit = String(merged.unit).trim().toLowerCase();
  if (unit !== 'mm' && unit !== 'mil') return { error: 'Choose a valid dimension unit: millimetres or mils.' };
  const factor = unit === 'mil' ? 0.0254 : 1;
  const width = Number(merged.width);
  const spacing = Number(merged.spacing);
  const thickness = Number(merged.thickness);
  const er = Number(merged.er);
  const freq = Number(merged.freq);
  const widthMm = width * factor;
  const spacingMm = spacing * factor;
  const thicknessMm = thickness * factor;
  const thicknessRatio = thicknessMm / spacingMm;
  if (thicknessRatio >= 0.5) return { error: 'The copper thickness must be less than half the plane spacing.' };
  const ratio = widthMm / spacingMm;
  if (ratio > 100) return { error: 'The width-to-spacing ratio w/b must not exceed 100 for this estimate.' };
  const narrowRatio = widthMm / (spacingMm - thicknessMm);
  if (narrowRatio < 0.05) return { error: NARROW_MESSAGE };
  const weffRatio = ratio < 0.35
    ? ratio - (0.35 - ratio) * (0.35 - ratio) / (1 + 12 * thicknessRatio)
    : ratio;
  let fringing;
  if (thicknessMm === 0) {
    fringing = 2 * Math.LN2 / Math.PI;
  } else {
    const remaining = 1 - thicknessRatio;
    fringing = (2 / Math.PI) * Math.log(1 / remaining + 1)
      - (thicknessRatio / Math.PI) * Math.log(1 / (remaining * remaining) - 1);
  }
  const z0 = (30 * Math.PI / Math.sqrt(er)) * (1 - thicknessRatio) / (weffRatio + fringing);
  const wave = Math.sqrt(er);
  return {
    unit, width, spacing, thickness, er, freq,
    widthMm: roundHalfUp(widthMm, 5), spacingMm: roundHalfUp(spacingMm, 5),
    thicknessMm: roundHalfUp(thicknessMm, 5),
    ratio: roundHalfUp(ratio, 4), thicknessRatio: roundHalfUp(thicknessRatio, 4),
    narrowRatio: roundHalfUp(narrowRatio, 4),
    weffRatio: roundHalfUp(weffRatio, 4), fringing: roundHalfUp(fringing, 4),
    eeff: roundHalfUp(er, 4), z0: roundHalfUp(z0, 2),
    velocityFactor: roundHalfUp(1 / wave, 4),
    delayPsPerMm: roundHalfUp(PS_PER_MM * wave, 3),
    delayPsPerInch: roundHalfUp(PS_PER_MM * wave * 25.4, 3),
    lambdaMm: roundHalfUp(299.792458 / freq / wave, 2),
    capPfPerMm: roundHalfUp(PS_PER_MM * wave / z0, 4),
    indNnPerMm: roundHalfUp(z0 * wave * NH_PER_MM, 4)
  };
}

const base = { width: '0.25', spacing: '0.7', thickness: '0.035', unit: 'mm', er: '4.3', freq: '1' };

// ---- Defaults: a 50 ohm inner layer on 0.7 mm FR-4 with 1 oz copper.
const example = calculate(base);
assert.equal(example.ratio, 0.3571);
assert.equal(example.thicknessRatio, 0.05);
assert.equal(example.narrowRatio, 0.3759);
assert.equal(example.weffRatio, 0.3571);
assert.equal(example.fringing, 0.4932);
assert.equal(example.eeff, 4.3);
assert.equal(example.z0, 50.78);
assert.equal(example.velocityFactor, 0.4822);
assert.equal(example.delayPsPerMm, 6.917);
assert.equal(example.delayPsPerInch, 175.69);
assert.equal(example.lambdaMm, 144.57);
assert.equal(example.capPfPerMm, 0.1362);
assert.equal(example.indNnPerMm, 0.3512);
near(example.capPfPerMm * example.z0, example.delayPsPerMm, 5.1e-3, 'capacitance relation');
near(example.indNnPerMm * 1000, example.z0 * example.delayPsPerMm, 0.06, 'inductance relation');

// ---- Published anchors.
// Steer's worked thin strip, 0.5 mm in a 1 mm, er 5.6 stack: the closed form
// gives 42.31 ohm (the LibreTexts page prints 42.77, a 1% arithmetic slip).
// Cohn's exact conformal result is 42.36 ohm, within 0.15%.
const steerThin = calculate({ ...base, width: '0.5', spacing: '1', thickness: '0', er: '5.6' });
assert.equal(steerThin.z0, 42.31);
assert.equal(steerThin.fringing, 0.4413);
// Field-solver-derived design widths on common stackups (widths published for
// 50, 75 and 40 ohm lines) land on their target impedance.
for (const [width, spacing, thickness, er, target] of [
  ['0.2593', '0.7', '0.035', '4.3', 50],
  ['0.1697', '0.5', '0.035', '4.3', 50],
  ['0.0891', '0.254', '0.0175', '4.2', 50],
  ['0.0816', '0.7', '0.035', '4.3', 75],
  ['0.4103', '0.7', '0.035', '4.3', 40],
  ['0.2083', '0.7', '0.07', '4.3', 50]
]) {
  const result = calculate({ width, spacing, thickness, unit: 'mm', er, freq: '1' });
  near(result.z0, target, 0.02, 'design width ' + width + ' mm for ' + target + ' ohm');
}

// ---- Cohn's exact zero-thickness solution, computed by AGM elliptic integrals.
function agm(a, b) {
  for (let i = 0; i < 80; i += 1) {
    const next = 0.5 * (a + b);
    b = Math.sqrt(a * b);
    a = next;
    if (Math.abs(a - b) < 1e-15) break;
  }
  return a;
}
function ellipK(modulus) {
  return Math.PI / (2 * agm(1, Math.sqrt(1 - modulus * modulus)));
}
function cohnZ0(widthRatio, er) {
  const k = Math.tanh(Math.PI * widthRatio / 2);
  const kp = 1 / Math.cosh(Math.PI * widthRatio / 2);
  return (376.730313668 / (4 * Math.sqrt(er))) * ellipK(kp) / ellipK(k);
}
let cohnCases = 0;
let cohnWorst = 0;
for (const er of [1, 1.5, 2.2, 4.3, 5.6, 10, 100]) {
  for (let i = 0; i < 60; i += 1) {
    const widthRatio = Number((0.05 * 200 ** (i / 59)).toFixed(6));
    const result = calculate({ width: String(widthRatio), spacing: '1', thickness: '0', unit: 'mm', er: String(er), freq: '1' });
    const exact = cohnZ0(widthRatio, er);
    const gap = Math.abs(result.z0 - exact) / exact;
    if (gap > cohnWorst) cohnWorst = gap;
    assert.ok(gap < 0.015, 'Cohn exact disagrees at w/b=' + widthRatio + ' er=' + er + ': ' + result.z0 + ' vs ' + exact);
    cohnCases += 1;
  }
}

// ---- IPC-2141A symmetric-stripline cross-check in the narrow-strip range.
function ipcZ0(width, spacing, thickness, er) {
  return (60 / Math.sqrt(er)) * Math.log(4 * spacing / (0.67 * Math.PI * (0.8 * width + thickness)));
}
let ipcCases = 0;
let ipcWorst = 0;
for (const er of [1, 2.2, 4.3, 5.6, 10]) {
  for (const thicknessRatio of [0, 0.01, 0.02, 0.035, 0.05]) {
    for (let i = 0; i < 31; i += 1) {
      const widthRatio = Number((0.05 * 7 ** (i / 30)).toFixed(6));
      const thickness = thicknessRatio;
      if (widthRatio / (1 - thickness) < 0.05) continue;
      const result = calculate({ width: String(widthRatio), spacing: '1', thickness: String(thickness), unit: 'mm', er: String(er), freq: '1' });
      const ipc = ipcZ0(widthRatio, 1, thickness, er);
      const gap = Math.abs(result.z0 - ipc) / ipc;
      if (gap > ipcWorst) ipcWorst = gap;
      assert.ok(gap < 0.04, 'IPC cross-check disagrees at w/b=' + widthRatio + ' t/b=' + thickness + ' er=' + er);
      ipcCases += 1;
    }
  }
}

// ---- Finite-difference field-solve vectors (an independent physics oracle).
const vectors = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/stripline_impedance_vectors.json'), 'utf8'));
assert.equal(vectors.cases.length, 14, 'fourteen field-solve vectors');
let fdWorst = 0;
for (const vector of vectors.cases) {
  const result = calculate({
    width: String(vector.width), spacing: String(vector.spacing), thickness: String(vector.thickness),
    unit: 'mm', er: '1', freq: '1'
  });
  near(result.z0, vector.steerZ0, 0.005, 'fixture closed form: ' + vector.name);
  const gap = Math.abs(result.z0 - vector.fdZ0) / vector.fdZ0;
  if (gap > fdWorst) fdWorst = gap;
  assert.ok(gap < 0.025, 'finite-difference solver disagrees at ' + vector.name + ': ' + result.z0 + ' vs ' + vector.fdZ0);
  assert.ok(Math.abs(vector.differencePercent) < 2.5, 'fixture difference bound: ' + vector.name);
}

// ---- A deterministic grid over both units, both branches and the ranges.
const widths = [0.02, 0.05, 0.1, 0.25, 0.5, 1, 3, 10, 50];
const spacings = [0.02, 0.1, 0.254, 0.5, 0.7, 1.6, 5, 20, 50];
const thicknesses = [0, 0.0175, 0.035, 0.1];
const permittivities = [1, 2.2, 4.3, 5.6, 9.8, 100];
const frequencies = [0.01, 0.1, 1, 10, 100];
const milWidths = [0.4, 1, 2, 10, 40, 100, 500, 2000];
const milSpacings = [0.4, 1, 5, 28, 100, 500, 2000];
const milThicknesses = [0, 0.7, 1.4, 5, 200];

let rows = 0;
function checkRow(input) {
  const expected = recompute(input);
  if (expected.error) {
    assert.equal(failure(input), expected.error, 'refusal ' + JSON.stringify(input));
    return;
  }
  const result = calculate(input);
  for (const field of ['ratio', 'thicknessRatio', 'narrowRatio', 'weffRatio', 'fringing', 'eeff', 'z0',
    'velocityFactor', 'delayPsPerMm', 'delayPsPerInch', 'lambdaMm', 'capPfPerMm', 'indNnPerMm',
    'widthMm', 'spacingMm', 'thicknessMm']) {
    assert.equal(result[field], expected[field], field + ' ' + JSON.stringify(input));
  }
  assert.equal(result.unit, input.unit, 'unit echo');
  assert.equal(result.width, Number(input.width), 'width echo');
  assert.equal(result.spacing, Number(input.spacing), 'spacing echo');
  assert.equal(result.thickness, Number(input.thickness), 'thickness echo');
  assert.equal(result.er, Number(input.er), 'er echo');
  assert.equal(result.freq, Number(input.freq), 'freq echo');
  rows += 1;
}

let gridIndex = 0;
for (const width of widths) {
  for (const spacing of spacings) {
    for (const thickness of thicknesses) {
      checkRow({
        width: String(width), spacing: String(spacing), thickness: String(thickness), unit: 'mm',
        er: String(permittivities[gridIndex % permittivities.length]),
        freq: String(frequencies[(gridIndex * 2) % frequencies.length])
      });
      gridIndex += 1;
    }
  }
}
for (const width of milWidths) {
  for (const spacing of milSpacings) {
    for (const thickness of milThicknesses) {
      checkRow({
        width: String(width), spacing: String(spacing), thickness: String(thickness), unit: 'mil',
        er: String(permittivities[gridIndex % permittivities.length]),
        freq: String(frequencies[(gridIndex * 3) % frequencies.length])
      });
      gridIndex += 1;
    }
  }
}

// ---- Scaling laws, monotonicity and unit equivalence.
for (const scale of [0.25, 0.5, 2, 4]) {
  const scaled = calculate({
    width: String(0.25 * scale), spacing: String(0.7 * scale), thickness: String(0.035 * scale),
    unit: 'mm', er: '4.3', freq: '1'
  });
  assert.equal(scaled.z0, example.z0, 'scaled impedance at ' + scale);
  assert.equal(scaled.delayPsPerMm, example.delayPsPerMm, 'scaled delay at ' + scale);
}
const er4 = calculate({ ...base, er: String(4.3 * 4) });
near(er4.z0, example.z0 / 2, 0.02, 'impedance scales as 1/sqrt(er)');
const twice = calculate({ ...base, freq: '2' });
assert.equal(twice.z0, example.z0, 'frequency must not move impedance');
near(twice.lambdaMm * 2, example.lambdaMm, 0.02, 'wavelength inverse law');
assert.ok(calculate({ ...base, width: '0.3' }).z0 < example.z0, 'wider trace lowers impedance');
assert.ok(calculate({ ...base, thickness: '0.05' }).z0 < example.z0, 'thicker copper lowers impedance');
assert.ok(calculate({ ...base, spacing: '0.8' }).z0 > example.z0, 'more spacing raises impedance');
assert.ok(calculate({ ...base, er: '5' }).z0 < example.z0, 'higher permittivity lowers impedance');

// A 300-point sweep keeps the identities and never reverses a trend.
let seed = 20261220;
const random = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};
let swept = 0;
for (let trial = 0; trial < 300; trial += 1) {
  const spacing = Number((0.2 + random() * 4.8).toFixed(4));
  const thicknessRatio = random() < 0.2 ? 0 : Number((0.005 + random() * 0.095).toFixed(4));
  const thickness = (spacing * thicknessRatio).toFixed(5);
  const widthRatio = Number((0.06 + random() * 2.94).toFixed(4));
  const width = (spacing * widthRatio).toFixed(5);
  const er = Number((1 + random() * 9).toFixed(3));
  const freq = Number((0.05 + random() * 19.95).toFixed(3));
  const input = { width, spacing: String(spacing), thickness, unit: 'mm', er: String(er), freq: String(freq) };
  const result = calculate(input);
  const wave = Math.sqrt(er);
  near(result.velocityFactor, 1 / wave, 5.1e-5, 'velocity ' + JSON.stringify(input));
  near(result.delayPsPerMm, PS_PER_MM * wave, 5.1e-4, 'delay ' + JSON.stringify(input));
  near(result.lambdaMm, 299.792458 / freq / wave, 5.1e-3, 'wavelength ' + JSON.stringify(input));
  const capExpected = PS_PER_MM * wave / result.z0;
  near(result.capPfPerMm, capExpected, 0.0002 + 0.006 * capExpected / result.z0, 'capacitance ' + JSON.stringify(input));
  const indExpected = result.z0 * result.delayPsPerMm * 0.001;
  near(result.indNnPerMm, indExpected, 0.0002 + 0.007 * indExpected / result.z0, 'inductance ' + JSON.stringify(input));

  const scaled = calculate({
    width: String(Number((Number(width) * 2).toFixed(5))),
    spacing: String(Number((spacing * 2).toFixed(5))),
    thickness: String(Number((Number(thickness) * 2).toFixed(5))),
    unit: 'mm', er: String(er), freq: String(freq)
  });
  near(scaled.z0, result.z0, 0.001 * result.z0 + 0.03, 'scaling ' + JSON.stringify(input));

  const quarterEr = calculate({ ...input, er: String(er * 4) });
  near(quarterEr.z0, result.z0 / 2, 0.001 * result.z0 / 2 + 0.03, 'permittivity scaling ' + JSON.stringify(input));

  const mil = calculate({
    width: String(Number((Number(width) / 0.0254).toFixed(4))),
    spacing: String(Number((spacing / 0.0254).toFixed(4))),
    thickness: String(Number((Number(thickness) / 0.0254).toFixed(4))),
    unit: 'mil', er: String(er), freq: String(freq)
  });
  near(mil.z0, result.z0, 0.002 * result.z0 + 0.04, 'mil equivalence ' + JSON.stringify(input));

  if (result.z0 > 3) {
    const wider = calculate({ ...input, width: String(Number((Number(width) * 1.1).toFixed(5))) });
    assert.ok(wider.z0 <= result.z0 + 0.011, 'wider must not raise impedance');
    const thicker = calculate({ ...input, thickness: String(Number((Number(thickness) * 1.1 + 1e-5).toFixed(5))) });
    assert.ok(thicker.z0 <= result.z0 + 0.011, 'thicker must not raise impedance');
    const roomier = calculate({ ...input, spacing: String(Number((spacing * 1.1).toFixed(5))) });
    assert.ok(roomier.z0 >= result.z0 - 0.011, 'more spacing must not lower impedance');
    const denser = calculate({ ...input, er: String(er * 1.1) });
    assert.ok(denser.z0 <= result.z0 + 0.011, 'higher er must not raise impedance');
  }
  swept += 1;
}

// ---- Catalog replay.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(catalog.tools.length, 3137, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, 2875, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Communications Engineering').length, 83,
  'Communications Engineering count');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');
assert.equal(record.name, 'Stripline Trace Impedance Calculator');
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
assert.ok(record.sources.length === 4, 'four sources');
assert.ok(record.sources.filter((source) => source.url).every((source) => /^https:\/\//.test(source.url)),
  'cited URLs are https');
assert.equal(record.testCases.length, 44, '44 catalog cases');
assert.equal(record.testCases.filter((entry) => entry.kind === 'golden').length, 11);
assert.equal(record.testCases.filter((entry) => entry.kind === 'boundary').length, 11);
assert.equal(record.testCases.filter((entry) => entry.kind === 'validation').length, 22);

for (const testCase of record.testCases) {
  const input = testCase.input;
  if (testCase.expectedError) {
    assert.equal(failure(input), testCase.expectedError, 'refusal: ' + testCase.name);
    continue;
  }
  const result = calculate(input);
  const expected = testCase.expected;
  for (const key of Object.keys(expected)) {
    assert.equal(result[key], expected[key], testCase.name + ' ' + key);
  }
  assert.equal(result.unit, input.unit, testCase.name + ' unit');
  assert.equal(result.width, Number(input.width), testCase.name + ' width echo');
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
assert.ok(/<h1>Stripline Trace Impedance Calculator<\/h1>/.test(html), 'heading');
assert.ok(/<form id="stripline-form" novalidate>/.test(html), 'form');
for (const id of ['in-width', 'width-help', 'in-spacing', 'spacing-help', 'in-thickness', 'thickness-help',
  'in-unit', 'unit-help', 'in-er', 'er-help', 'in-freq', 'freq-help', 'err', 'run', 'reset',
  'out', 'warn']) {
  assert.ok(html.includes('id="' + id + '"'), 'element id: ' + id);
}
for (const label of ['Trace width', 'Plane spacing', 'Copper thickness', 'Dimensions in',
  'Relative permittivity', 'Frequency']) {
  assert.ok(html.includes('>' + label + '</label>'), 'label: ' + label);
}
assert.ok(/<button type="submit" id="run">Calculate impedance<\/button>/.test(html), 'submit button');
assert.ok(/<button type="button" class="secondary" id="reset">Reset<\/button>/.test(html), 'reset button');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/aria-describedby="/.test(html), 'fields reference help text');
assert.ok(/no storage, uploads or network access/.test(html), 'the note states local only');
assert.ok(/\[hidden\]\{display:none!important\}/.test(html), 'hidden rows stay hidden');
assert.ok(!/https?:\/\//.test(html), 'no off-site links or requests');
assert.ok(!/<script[^>]+src="(?!\/assets\/)/.test(html), 'only local scripts');
assert.ok(!/\son(click|input|change|submit|keydown)=/.test(html), 'no inline event handlers');
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html),
  'page must not use the network or storage');
assert.equal(html.match(/<script/g).length, 3, 'theme init, shared app and the tool script');
assert.ok(html.includes('/assets/app.js'), 'shared script missing');
assert.ok(html.includes('/assets/style.css'), 'shared stylesheet missing');
const ids = html.match(/\bid="[^"]+"/g).map((value) => value.slice(4, -1));
assert.equal(new Set(ids).size, ids.length, 'no duplicate ids');

console.log('stripline trace impedance: ' + record.testCases.length + ' catalog cases, ' + rows
  + ' grid rows, ' + cohnCases + ' Cohn checks (worst ' + (cohnWorst * 100).toFixed(2) + '%), '
  + ipcCases + ' IPC checks (worst ' + (ipcWorst * 100).toFixed(2) + '%), ' + swept
  + ' swept trials and the field-solve vectors passed');
