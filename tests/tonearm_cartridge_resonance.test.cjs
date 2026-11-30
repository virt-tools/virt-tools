/* Tonearm and cartridge resonance: replays every catalog case, recomputes the mass-compliance
   resonance from SI units in an independent evaluation, checks the published matching example,
   the zone boundaries, the refusals and the offline page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'tonearm-cartridge-resonance-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* tonearm-resonance-core:start */';
const endMarker = '/* tonearm-resonance-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|navigator\.|fetch\(|localStorage|XMLHttpRequest/.test(core),
  'the core stays free of DOM, storage and network access');

const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = TonearmResonanceCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(catalog.tools.length, 2603, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2342, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Audio').length, 61, 'Audio count');
assert.equal(entry.category, 'Audio', 'category');
assert.equal(entry.risk, 'low', 'risk');
assert.equal(entry.maturity, 'draft', 'maturity');
assert.equal(entry.listed, true, 'listed');
assert.equal(entry.sources.length, 1, 'the published matching model is cited');
assert.ok(entry.sources.every((source) => /^https:\/\//.test(source.url)), 'sources are https');
assert.ok(entry.testCases.length >= 20, `expected at least 20 cases, found ${entry.testCases.length}`);
for (const kind of ['golden', 'boundary', 'validation']) {
  assert.ok(entry.testCases.some((testCase) => testCase.kind === kind), `${kind} cases are pinned`);
}
assert.equal(new Set(catalog.tools.map((tool) => tool.slug)).size, catalog.tools.length,
  'no duplicate slugs');
assert.equal(catalog.tools.filter((tool) => tool.name === entry.name).length, 1, 'unique name');
const folded = new Set();
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  folded.add(tool.name.toLowerCase());
  for (const alias of tool.aliases || []) folded.add(alias.toLowerCase());
}
assert.ok(!folded.has(entry.name.toLowerCase()), 'name collides');
for (const alias of entry.aliases) assert.ok(!folded.has(alias.toLowerCase()), `alias collides: ${alias}`);

const close = (actual, expected, message) => {
  assert.ok(Number.isFinite(actual), `${message}: not a finite number`);
  const tolerance = Math.max(1e-9, Math.abs(expected) * 1e-9);
  assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: ${actual} vs ${expected}`);
};

// ---- An independent SI evaluation of the same physical model, not the page's constant.
// M in kilograms and C in metres per newton: f = 1 / (2 pi sqrt(M C)); 1 cu = 1e-3 m/N.
const resonance = (grams, complianceUnits) =>
  1 / (2 * Math.PI * Math.sqrt((grams / 1000) * (complianceUnits * 1e-3)));
const number = (raw) => Number(String(raw == null ? '' : raw).replace(',', '.'));

// ---- Published matching example: 12 g arm + 10 g cartridge + 1 g screws at 10 cu is about 10.5 Hz.
const published = resonance(23, 10);
assert.ok(Math.abs(published - 10.49) <= 0.01, `published example sits near 10.5 Hz: ${published}`);
assert.equal(C.calculate({ armMass: '12', cartridgeMass: '11', compliance: '10' }).frequency,
  Math.round(published * 100) / 100, 'the page matches the published example');

// ---- Catalog cases: every golden, boundary and refusal.
for (const testCase of entry.testCases) {
  const label = testCase.name;
  if (testCase.expected.error) {
    assert.throws(() => C.calculate(testCase.input), (error) => error.message === testCase.expected.error, label);
    continue;
  }
  const result = C.calculate(testCase.input);
  for (const [key, value] of Object.entries(testCase.expected)) {
    if (typeof value === 'string') {
      assert.equal(result[key], value, `${label}: ${key}`);
    } else {
      close(result[key], value, `${label}: ${key}`);
    }
  }
}

// ---- Every accepted case agrees with the independent evaluation.
for (const testCase of entry.testCases) {
  if (testCase.expected.error) continue;
  const result = C.calculate(testCase.input);
  const grams = number(testCase.input.armMass) + number(testCase.input.cartridgeMass);
  const compliance = number(testCase.input.compliance);
  close(result.totalMass, grams, `${testCase.name}: total mass`);
  close(result.frequency, Math.round(resonance(grams, compliance) * 100) / 100,
    `${testCase.name}: resonance`);
  close(result.complianceForLow, Math.round(1 / (2 * Math.PI * 8) ** 2 / (grams / 1000) / 1e-3 * 10) / 10,
    `${testCase.name}: compliance at 8 Hz`);
  close(result.complianceForHigh, Math.round(1 / (2 * Math.PI * 12) ** 2 / (grams / 1000) / 1e-3 * 10) / 10,
    `${testCase.name}: compliance at 12 Hz`);
  close(result.massForLow, Math.round(1 / (2 * Math.PI * 8) ** 2 / (compliance * 1e-3) * 1000 * 10) / 10,
    `${testCase.name}: mass at 8 Hz`);
  close(result.massForHigh, Math.round(1 / (2 * Math.PI * 12) ** 2 / (compliance * 1e-3) * 1000 * 10) / 10,
    `${testCase.name}: mass at 12 Hz`);
  assert.equal(result.warnings.length, result.zone === 'ideal' ? 0 : 1,
    `${testCase.name}: warnings follow the zone`);
}

// ---- The zone follows the displayed frequency, so 8.00 Hz is never shown as below 8 Hz.
const edgeLow = C.calculate({ armMass: '12', cartridgeMass: '8', compliance: '19.8' });
assert.equal(edgeLow.frequency, 8, 'the lower edge displays as 8 Hz');
assert.equal(edgeLow.zone, 'ideal', 'the displayed 8 Hz is inside the window');
const edgeHigh = C.calculate({ armMass: '12', cartridgeMass: '8', compliance: '8.9' });
assert.equal(edgeHigh.frequency, 11.93, 'just inside the upper edge');
assert.equal(edgeHigh.zone, 'ideal', '11.93 Hz is inside the window');

// ---- More mass lowers the resonance, more compliance lowers it too.
let previous = Infinity;
for (const arm of [2, 5, 10, 20, 30, 40]) {
  const frequency = C.calculate({ armMass: String(arm), cartridgeMass: '1', compliance: '15' }).frequency;
  assert.ok(frequency <= previous + 1e-9, 'a heavier total lowers the resonance');
  previous = frequency;
}
assert.ok(C.calculate({ armMass: '12', cartridgeMass: '8', compliance: '10' }).frequency >
  C.calculate({ armMass: '12', cartridgeMass: '8', compliance: '30' }).frequency,
  'a stiffer stylus suspension raises the resonance');

// ---- The once-per-turn figure is 33 1/3 revolutions per minute and the ratio follows it.
const spin = C.calculate({ armMass: '12', cartridgeMass: '8', compliance: '15' });
assert.equal(spin.warp33, 0.556, 'once per turn at 33 1/3 rpm');
close(spin.warpRatio, Math.round(spin.frequency / (100 / 180) * 10) / 10, 'resonance over the once-per-turn figure');

// ---- Formatting helpers.
assert.equal(C.fixed(9.1888, 2), '9.19', 'two decimals');
assert.equal(C.fixed(20, 1), '20', 'trailing zeros are dropped');
assert.equal(C.hertz(9.19), '9.19 Hz', 'hertz with decimals');
assert.equal(C.hertz(53.0516), '53.05 Hz', 'a large frequency keeps two decimals');
assert.equal(C.massText(20), '20 g', 'mass in grams');
assert.equal(C.complianceText(8.8), '8.8 cu', 'compliance units');
assert.equal(C.calculate({}).frequency, 9.19, 'blank options fall back to the defaults');

// ---- Comma decimals describe the same arm.
const comma = C.calculate({ armMass: '12,5', cartridgeMass: '7,5', compliance: '16' });
const dot = C.calculate({ armMass: '12.5', cartridgeMass: '7.5', compliance: '16' });
assert.equal(comma.frequency, dot.frequency, 'comma and dot decimals agree');
assert.equal(comma.totalMass, 20, 'comma decimals add up');

// ---- Refusals beyond the catalog cases.
assert.throws(() => C.calculate({ armMass: '-12', cartridgeMass: '8', compliance: '15' }),
  /The tonearm effective mass must be a number from 2 to 40 grams/, 'a negative arm is refused');
assert.throws(() => C.calculate({ armMass: '12', cartridgeMass: '31', compliance: '15' }),
  /The cartridge, headshell and screw mass must be a number from 1 to 30 grams/, 'a heavy cartridge is refused');
assert.throws(() => C.calculate({ armMass: '12', cartridgeMass: '8', compliance: '0' }),
  /The compliance must be a number from 3 to 50 compliance units/, 'zero compliance is refused');
assert.throws(() => C.calculate({ armMass: '12', cartridgeMass: '8', compliance: '1,5e1' }),
  /The compliance must be a number from 3 to 50 compliance units/, 'exponent notation is refused');
assert.throws(() => C.calculate({ armMass: '', cartridgeMass: '', compliance: '' }),
  /Enter the tonearm's effective mass/, 'the first blank field is named');

// ---- Determinism.
const once = JSON.stringify(C.calculate({ armMass: '13.2', cartridgeMass: '7.8', compliance: '18' }));
const twice = JSON.stringify(C.calculate({ armMass: '13.2', cartridgeMass: '7.8', compliance: '18' }));
assert.equal(once, twice, 'deterministic result');

// ---- Page contract: one self-contained page, shared shell, no remote resources.
assert.ok(/<html lang="en">/.test(html), 'language declared');
assert.ok(html.includes('name="viewport"'), 'viewport declared');
assert.ok(html.includes('/assets/style.css'), 'shared stylesheet');
assert.ok(html.includes('<div id="site-header"></div>'), 'shared header mount');
assert.ok(html.includes('/assets/app.js'), 'shared app script');
assert.ok(/<main[\s>]/.test(html), 'main landmark');
assert.ok(/<h1[^>]*>Tonearm &amp; Cartridge Resonance Calculator<\/h1>/.test(html), 'page heading');
assert.ok(!/<script[^>]+src="(?:https?:)?\/\//.test(html), 'no remote scripts');
assert.ok(!/fetch\(|XMLHttpRequest|localStorage/.test(html.slice(html.indexOf('<body>'))),
  'no network or storage in the page');
assert.ok(!/<form[^>]+action=/.test(html), 'the form does not post anywhere');
assert.ok(!/class="back"|All tools/.test(html), 'the shell owns the back link');
for (const id of ['in-arm', 'in-cartridge', 'in-compliance', 'out', 'err', 'warn']) {
  assert.ok(html.includes(`id="${id}"`), `control ${id}`);
}
assert.ok(html.includes('aria-live="polite"'), 'results are announced');
assert.ok(html.includes('role="alert"'), 'errors are announced');

console.log('tonearm cartridge resonance: all assertions passed');
