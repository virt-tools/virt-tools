/* Sound transmission loss calculator: the fixture is produced by an independent
   Python reference from the published mass-law formula and the cited table of
   surface masses and critical-frequency constants, plus the identities that
   follow from it, the parsing contract, and the page and catalogue contracts. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'sound-transmission-loss-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* soundtl-core:start */';
const endMarker = '/* soundtl-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = { module: {}, Math };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = SoundTransmissionCore;', sandbox);
const C = sandbox.module.exports;

const fixture = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/sound_transmission_loss_vectors.json'), 'utf8'));
const close = (actual, expected, label, tol) => {
  const limit = tol === undefined ? 0.0006 : tol;
  assert.ok(Number.isFinite(actual), label + ': ' + actual + ' is not a finite number');
  assert.ok(Math.abs(actual - expected) <= limit, label + ': ' + actual + ' is not within ' + limit + ' of ' + expected);
};
const failure = (input) => {
  try { C.analyze(input); } catch (error) { return error.message; }
  return null;
};

// ---- Constants the page turns on.
assert.equal(C.MASS_LAW_CONSTANT, 48, 'the cited mass-law constant');
assert.equal(C.REF_HZ, 500, 'the reference frequency is 500 Hz');
assert.equal(C.MM_PER_IN, 25.4, 'an inch is exactly 25.4 millimetres');
assert.equal(C.THICKNESS_MIN_MM, 0.5, 'lightest accepted layer');
assert.equal(C.THICKNESS_MAX_MM, 500, 'heaviest accepted layer');
assert.equal(C.BANDS.join(','), '125,250,500,1000,2000,4000', 'the six octave bands');

// ---- The published table: mass per millimetre and the critical-frequency constant A.
const published = {
  aluminium: [2.7, 12900], concrete: [2.3, 18700], block: [1.1, 20900], fir: [0.55, 8900],
  glass: [2.5, 15200], lead: [11, 55900], acrylic: [1.15, 30800], steel: [7.7, 12700],
  gypsum: [0.82, 39000], plywood: [0.6, 21700]
};
assert.equal(Object.keys(C.MATERIALS).length, 10, 'ten materials');
for (const [key, values] of Object.entries(published)) {
  assert.ok(C.MATERIALS[key], 'missing material ' + key);
  assert.equal(C.MATERIALS[key].msPerMm, values[0], key + ' mass per mm');
  assert.equal(C.MATERIALS[key].aHzMm, values[1], key + ' critical-frequency constant');
}

// ---- Formula and identities: 6.02 dB per doubling of mass or frequency.
close(C.massLaw(10.25, 500), 20 * Math.log10(10.25 * 500) - 48, 'mass law at 500 Hz');
close(C.massLaw(20.5, 500) - C.massLaw(10.25, 500), 20 * Math.log10(2), 'doubling the mass');
close(C.massLaw(10.25, 1000) - C.massLaw(10.25, 500), 20 * Math.log10(2), 'doubling the frequency');
const target = 55;
close(C.massLaw(C.massForTarget(target, 500), 500), target, 'the inverse mass reaches the target', 1e-9);

// ---- The source's own worked examples: steel 5 mm at 2540 Hz and concrete 100 mm at 187 Hz.
close(C.analyze({ material: 'steel', thickness: '5', unit: 'mm', target: '50' }).criticalHz, 2540, 'steel 5 mm coincidence');
close(C.analyze({ material: 'concrete', thickness: '100', unit: 'mm', target: '55' }).criticalHz, 187, 'concrete 100 mm coincidence');

// ---- Identities every analysed case obeys, independent of the page's output format.
for (const testCase of fixture.cases) {
  if (testCase.expectedError) continue;
  const value = C.analyze(testCase.input);
  const spec = C.MATERIALS[testCase.input.material];
  const mm = Number(testCase.input.thickness) * (testCase.input.unit === 'in' ? 25.4 : 1);
  close(value.surfaceMass, spec.msPerMm * mm, 'surface mass ' + testCase.name, 1e-9);
  close(value.thicknessMm, mm, 'thickness in mm ' + testCase.name, 1e-9);
  close(value.criticalHz * mm, spec.aHzMm, 'critical frequency times thickness ' + testCase.name, 1e-9);
  assert.equal(value.bands.length, 6, 'six bands in ' + testCase.name);
  value.bands.forEach((band, index) => {
    assert.equal(band.hz, C.BANDS[index], 'band order in ' + testCase.name);
    close(band.tl, C.massLaw(value.surfaceMass, band.hz), 'band value in ' + testCase.name, 1e-9);
    assert.equal(band.aboveCritical, band.hz >= value.criticalHz, 'coincidence flag in ' + testCase.name);
    assert.equal(band.belowZero, band.tl <= 0, 'zero flag in ' + testCase.name);
  });
  close(C.massLaw(value.requiredMass, 500), value.target, 'needed mass hits the target in ' + testCase.name, 1e-9);
  close(value.requiredThicknessMm, value.requiredMass / spec.msPerMm, 'needed thickness in ' + testCase.name, 1e-9);
  assert.equal(value.aboveCriticalBands, value.bands.filter((band) => band.aboveCritical).length, 'counted coincidence bands');
  assert.equal(value.belowZeroBands, value.bands.filter((band) => band.belowZero).length, 'counted zero bands');
}

// ---- The exact fixture: every golden, boundary and validation case.
const byKind = (kind) => fixture.cases.filter((testCase) => testCase.kind === kind).length;
assert.equal(fixture.cases.length, 28, 'catalog cases');
assert.equal(byKind('golden'), 13, 'golden cases');
assert.equal(byKind('boundary'), 5, 'boundary cases');
assert.equal(byKind('validation'), 10, 'validation cases');
for (const testCase of fixture.cases) {
  if (testCase.expectedError) {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const value = C.analyze(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (key === 'aboveCriticalBands' || key === 'belowZeroBands') assert.equal(value[key], expected, testCase.name + '.' + key);
    else close(value[key], expected, testCase.name + '.' + key);
  }
}

// ---- Parsing: trimmed spaces and a decimal comma are accepted, signs and exponents are not.
assert.equal(C.parseNumber(' 12,5 ', 0.5, 500, 'x'), 12.5, 'comma decimal');
assert.equal(C.parseNumber('012.5', 0.5, 500, 'x'), 12.5, 'leading zero');
assert.match(failure({ material: 'gypsum', thickness: '+12', unit: 'mm', target: '50' }), /Thickness must be between/);
assert.match(failure({ material: 'gypsum', thickness: '1e1', unit: 'mm', target: '50' }), /Thickness must be between/);
assert.match(failure({ material: 'gypsum', thickness: '12.5.1', unit: 'mm', target: '50' }), /Thickness must be between/);
assert.match(failure({ material: 'Gypsum', thickness: '12.5', unit: 'mm', target: '50' }), /Choose one of the listed materials/);

// ---- Catalog contract.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const matches = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(matches.length, 1, 'slug must exist exactly once');
const entry = matches[0];
assert.equal(entry.name, 'Sound Transmission Loss Calculator');
assert.equal(entry.category, 'Audio');
assert.equal(entry.subcategory, 'Estimation & calculation');
assert.equal(entry.risk, 'moderate');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.reviewedAt, null);
assert.equal(entry.listed, true);
assert.equal(entry.legacyCategory, null);
assert.equal(new Set(entry.tags).size, entry.tags.length, 'duplicate tags');
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'duplicate aliases');
assert.ok(entry.tags.includes('mass-law') && entry.tags.includes('transmission-loss'), 'tags name the subject');
assert.ok(entry.method.length > 800, 'method documents the formula, the ranges and the caveats');
assert.equal(entry.sources.length, 2);
assert.equal(entry.sources[0].url, 'https://web.mit.edu/parmstr/Public/NRCan/CanBldgDigests/cbd239_e.html');
assert.equal(entry.sources[1].url, 'https://docs.insul.co.nz/v10/SoundInsulationTheory/Airborne-SinglePanels-Overview/');
assert.ok(/20 log10/.test(entry.sources[0].title), 'the formula is cited');
assert.ok(/fc = A \/ t/.test(entry.sources[0].title), 'the critical frequency is cited');
assert.deepEqual(entry.testCases, fixture.cases, 'the catalog cases are the fixture cases');

// ---- Page contract: shared shell, accessible controls, no runtime foreign APIs.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|WebSocket/.test(html), 'network or storage API found');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'remote script');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'remote stylesheet');
assert.ok(!/on(?:click|input|change|submit)=/i.test(html), 'inline handler');
assert.ok(!/\beval\s*\(|new\s+Function\b/.test(html), 'unsafe script evaluation');
assert.ok(html.includes('<form id="tl-form" novalidate>'), 'form missing');
assert.ok(html.includes('type="submit"'), 'submit missing');
assert.ok(html.includes('role="alert"'), 'error announcement missing');
assert.ok(html.includes('aria-live="polite" aria-atomic="true"'), 'result region missing');
assert.ok(html.includes('/assets/app.js') && html.includes('/assets/style.css'), 'shared shell assets missing');
assert.ok(html.includes('<option value="gypsum" selected>'), 'gypsum board is the default');
assert.ok(html.includes('min-height:44px'), 'controls must stay at a 44 px touch target');
assert.ok(/@media \(max-width:360px\)/.test(html), 'small-screen rule missing');
assert.ok(html.includes('var(--on-accent,#fff)'), 'the primary button uses the on-accent token');
assert.ok(!/style="[^"]*width:\s*\d{3,}px/.test(html), 'fixed wide inline styles');
for (const id of ['material', 'thickness', 'unit', 'target']) {
  assert.ok(html.includes('for="' + id + '"'), 'missing label for ' + id);
  assert.ok(html.includes('id="' + id + '"'), 'missing control ' + id);
}
for (const id of ['tl-form', 'tl-err', 'tl-out', 'submit', 'reset']) {
  assert.ok(html.includes('id="' + id + '"'), 'missing id ' + id);
}

const publicCount = catalog.tools.filter((tool) => tool.listed).length;
assert.equal(publicCount, 2607, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Audio').length, 71, 'Audio count');

console.log('sound transmission loss: ' + fixture.cases.length + ' catalog cases, the mass-law identities and page contracts passed');
