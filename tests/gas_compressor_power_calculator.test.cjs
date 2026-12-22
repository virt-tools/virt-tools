/* Regression checks for the Gas Compressor Power Calculator.
 *
 * Every expected number comes from an independent implementation of the
 * polytropic relations written in this file, with its own constants and its own
 * unit conversions, not from the page's helpers. The relations and their
 * definitions come from the NETL Carbon Dioxide Capture Handbook, the Compressor
 * article and the NASA Glenn compressor page cited in the catalog record.
 */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'gas-compressor-power-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* gas-compressor-core:start */';
const endMarker = '/* gas-compressor-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = CompressorCore;', sandbox);
const C = sandbox.module.exports;

// ---- Independent oracle, US units, constants stated as definitions.
const R = 1545.35;                    // ft.lbf/(lbmol.R)
const AIR_MW = 28.97;                 // lb/lbmol
const SCF_PER_LBMOL = 379.48;         // scf/lbmol at 60 F and 14.696 psia
const FT_LBF_PER_MIN_PER_HP = 33000;
const MECH = 0.98;
const FT_LBF_TO_J = 1.3558179483;
const LB_TO_KG = 0.45359237;
const KJ_PER_FT_LBF_LB = FT_LBF_TO_J / LB_TO_KG / 1000;
const num = (value) => Number(String(value).trim().replace(',', '.'));

const oracle = (input) => {
  const p1 = num(input.p1);
  const t1 = num(input.t1);
  const p2 = num(input.p2);
  const flow = num(input.flow);
  const gravity = num(input.gravity);
  const k = num(input.k);
  const eta = num(input.eta);
  const z = num(input.z);
  const ratio = p2 / p1;
  const exponent = (k - 1) / (k * eta);
  const t1R = t1 + 459.67;
  const mw = AIR_MW * gravity;
  const head = z * R * t1R / mw * (1 / exponent) * (ratio ** exponent - 1);
  const t2F = t1R * ratio ** exponent - 459.67;
  const mdot = flow * 1e6 / SCF_PER_LBMOL * mw / 1440;
  const ghp = mdot * head / (FT_LBF_PER_MIN_PER_HP * eta);
  const shp = ghp / MECH;
  const etaS = (ratio ** ((k - 1) / k) - 1) / (ratio ** exponent - 1);
  const rows = [1, 2, 3, 4].map((count) => {
    const stageRatio = ratio ** (1 / count);
    const stageHead = z * R * t1R / mw * (1 / exponent) * (stageRatio ** exponent - 1);
    const totalHp = mdot * stageHead / (FT_LBF_PER_MIN_PER_HP * eta) * count / MECH;
    return {
      stages: count,
      ratio: stageRatio,
      tempF: t1R * stageRatio ** exponent - 459.67,
      totalHp,
      totalKw: totalHp * 0.7457
    };
  });
  return {
    pressureRatio: ratio,
    polytropicExponent: 1 / (1 - exponent),
    headFtLbfLb: head,
    headKjKg: head * KJ_PER_FT_LBF_LB,
    dischargeTempF: t2F,
    dischargeTempC: (t2F - 32) * 5 / 9,
    gasPowerHp: ghp,
    gasPowerKw: ghp * 0.7457,
    shaftPowerHp: shp,
    shaftPowerKw: shp * 0.7457,
    isentropicEfficiency: etaS,
    massFlowLbMin: mdot,
    molarMass: mw,
    horsepowerPerMmscfd: shp / flow,
    rows
  };
};

// The page rounds the display, so each field is compared against half a unit of
// its last shown decimal.
const TOLERANCE = {
  pressureRatio: 6e-5,
  polytropicExponent: 6e-5,
  headFtLbfLb: 0.51,
  headKjKg: 0.006,
  dischargeTempF: 0.051,
  dischargeTempC: 0.051,
  gasPowerHp: 0.051,
  gasPowerKw: 0.051,
  shaftPowerHp: 0.051,
  shaftPowerKw: 0.051,
  isentropicEfficiency: 6e-5,
  massFlowLbMin: 0.006,
  molarMass: 0.006,
  horsepowerPerMmscfd: 0.006,
  ratio: 6e-5,
  tempF: 0.051,
  totalHp: 0.051,
  totalKw: 0.051
};

const compare = (actual, expected, label) => {
  if (Array.isArray(expected)) {
    assert.ok(Array.isArray(actual), `${label}: expected an array`);
    assert.equal(actual.length, expected.length, `${label}: length`);
    expected.forEach((item, index) => compare(actual[index], item, `${label}[${index}]`));
    return;
  }
  if (expected && typeof expected === 'object') {
    assert.ok(actual && typeof actual === 'object', `${label}: expected an object`);
    for (const key of Object.keys(expected)) compare(actual[key], expected[key], `${label}.${key}`);
    return;
  }
  if (typeof expected === 'number') {
    assert.ok(typeof actual === 'number' && Number.isFinite(actual), `${label}: not a finite number (${actual})`);
    const tolerance = TOLERANCE[label.split('.').pop()] ?? 1e-9;
    assert.ok(Math.abs(actual - expected) <= tolerance,
      `${label}: ${actual} is not ${expected} (tolerance ${tolerance})`);
    return;
  }
  assert.equal(actual, expected, label);
};

const run = (input) => C.solve(input);
const BASE = { p1: '100', t1: '100', p2: '300', flow: '10', gravity: '0.65', k: '1.27', eta: '0.78', z: '0.95' };
const withInput = (overrides) => Object.assign({}, BASE, overrides);

// ---- Catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Gas Compressor Power Calculator');
assert.equal(record.category, 'Oil, Gas & Marine Engineering');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.tags.includes('polytropic-head') && record.tags.includes('polytropic-efficiency'),
  'the method is tagged both ways');
assert.ok(record.tags.includes('compressor-power') && record.tags.includes('discharge-temperature'),
  'the outputs are tagged');
assert.ok(record.aliases.includes('Compressor Power Calculator') &&
  record.aliases.includes('Polytropic Head Calculator'), 'aliases cover the search spellings');
assert.ok(record.aliases.length >= 8, 'aliases cover the search spellings');
assert.ok(record.method.length > 1500, 'method records the relations, ranges and limits');
for (const phrase of ['(n - 1)/n = (k - 1)/(k eta_p)', '1545.35', '379.48', '33000', '98 percent', '1 - 1/k']) {
  assert.ok(record.method.includes(phrase), `method states ${phrase}`);
}
assert.ok(typeof record.guidance === 'string' && record.guidance.length > 60, 'guidance states the limits');
assert.equal(record.sources.length, 3, 'three sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 100, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url.includes('netl.doe.gov')), 'the DOE handbook is cited');
assert.ok(record.sources.some((source) => source.url.includes('en.wikipedia.org/wiki/Gas_compressor')),
  'the compressor reference is cited');
assert.ok(record.sources.some((source) => source.url.includes('grc.nasa.gov')), 'the NASA page is cited');

assert.equal(catalog.tools.length, 3163, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2901, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Oil, Gas & Marine Engineering').length, 80,
  'Oil, Gas & Marine Engineering count');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug is unique');
for (const other of catalog.tools) {
  if (other.slug === slug) continue;
  assert.ok(!other.aliases.includes(record.name), `the name is not an alias of ${other.slug}`);
}

// ---- Every catalog case replays through the same core the page uses.
for (const item of record.testCases) {
  const input = item.input;
  if (item.expectedError) {
    assert.throws(() => run(input), (error) => error.message === item.expectedError,
      `[${item.name}] expected the error "${item.expectedError}"`);
  } else {
    compare(run(input), item.expected, `[${item.name}]`);
  }
}
assert.ok(record.testCases.length >= 20, 'the catalog carries the golden, boundary and validation cases');
assert.ok(record.testCases.filter((item) => item.kind === 'golden').length >= 5, 'five golden cases');
assert.ok(record.testCases.filter((item) => item.kind === 'validation').length >= 8, 'validation coverage');

// ---- The staged rows follow the definition and never rise with more stages.
for (const duty of [
  BASE,
  { p1: '50', t1: '60', p2: '1200', flow: '2', gravity: '0.7', k: '1.3', eta: '0.72', z: '0.9' },
  { p1: '900', t1: '120', p2: '1100', flow: '80', gravity: '0.6', k: '1.25', eta: '0.85', z: '1.0' }
]) {
  const result = run(duty);
  const expected = oracle(duty);
  compare(result.rows, expected.rows, 'stages');
  assert.equal(result.rows.length, 4, 'one to four stages');
  assert.equal(result.rows[0].totalHp, result.shaftPowerHp, 'the one-stage row is the un-staged shaft power');
  assert.equal(result.rows[0].tempF, result.dischargeTempF, 'the one-stage row is the un-staged discharge');
  for (let index = 1; index < result.rows.length; index += 1) {
    assert.ok(result.rows[index].totalHp <= result.rows[index - 1].totalHp,
      'intercooling never raises the total power');
    assert.ok(result.rows[index].tempF <= result.rows[index - 1].tempF,
      'intercooling never raises the stage discharge temperature');
    const stage = result.rows[index];
    assert.ok(Math.abs(stage.ratio ** stage.stages - result.pressureRatio) < 0.002 * result.pressureRatio,
      'the stage ratios multiply back to the overall ratio');
  }
  assert.ok(result.shaftPowerHp > result.gasPowerHp, 'shaft power includes the mechanical loss');
  assert.ok(result.isentropicEfficiency < Number(duty.eta),
    'the implied isentropic efficiency sits below the polytropic one');
  assert.ok(result.isentropicEfficiency > 0 && result.isentropicEfficiency < 1, 'the efficiency is a fraction');
}

// ---- The unit chain matches the definitions.
assert.ok(Math.abs(KJ_PER_FT_LBF_LB - 0.00298907) < 1e-8, 'one ft.lbf/lb is 0.00298907 kJ/kg');
const base = run(BASE);
assert.ok(Math.abs(base.headKjKg / base.headFtLbfLb - KJ_PER_FT_LBF_LB) < 1e-4, 'the head conversions agree');
assert.ok(Math.abs(base.shaftPowerHp / base.gasPowerHp - 1 / MECH) < 1e-2, 'the shaft power is gas power over 0.98');
assert.ok(Math.abs(base.horsepowerPerMmscfd * 10 - base.shaftPowerHp) < 0.1, 'the specific power is per MMscfd');
assert.ok(Math.abs(base.molarMass - 28.97 * 0.65) < 0.005, 'the molar mass is 28.97 times the gas gravity');
assert.ok(Math.abs(base.massFlowLbMin - 10 * 1e6 / 379.48 * 18.8305 / 1440) < 0.01,
  'the mass flow uses 379.48 scf/lbmol');
assert.ok(Math.abs(base.gasPowerKw / base.gasPowerHp - 0.7457) < 1e-4, 'the kW conversion is 0.7457');
assert.ok(Math.abs(base.dischargeTempC - (base.dischargeTempF - 32) * 5 / 9) < 0.06, 'the Celsius conversion agrees');

// ---- The polytropic exponent is above k and rises as the efficiency falls.
for (const eta of ['0.95', '0.85', '0.78', '0.6', '0.45']) {
  const result = run(withInput({ eta }));
  const k = 1.27;
  assert.ok(result.polytropicExponent > k, 'the exponent exceeds the specific heat ratio');
  assert.ok(Math.abs(result.polytropicExponent - oracle(withInput({ eta })).polytropicExponent) < 1e-4,
    'the exponent follows the relation');
}
const lowEta = run(withInput({ eta: '0.45' }));
const highEta = run(withInput({ eta: '0.95' }));
assert.ok(lowEta.polytropicExponent > highEta.polytropicExponent, 'a lower efficiency gives a higher exponent');
assert.ok(lowEta.shaftPowerHp > highEta.shaftPowerHp, 'a lower efficiency needs more power');

// ---- A higher pressure ratio raises the head, the temperature and the power.
const mild = run(withInput({ p2: '150' }));
const steep = run(withInput({ p2: '900' }));
assert.ok(steep.headFtLbfLb > mild.headFtLbfLb, 'the head rises with the ratio');
assert.ok(steep.dischargeTempF > mild.dischargeTempF, 'the discharge temperature rises with the ratio');
assert.ok(steep.shaftPowerHp > mild.shaftPowerHp, 'the power rises with the ratio');
assert.ok(mild.hotDischarge === false, 'a mild ratio does not warn');
assert.ok(steep.hotDischarge === true, 'a steep ratio trips the temperature warning');

// ---- Decimal commas and plain decimals are the same number.
const comma = run(withInput({ gravity: '0,65', k: '1,27', eta: '0,78', z: '0,95' }));
compare(comma, base, 'decimal comma');

// ---- Refusals the page owns.
assert.throws(() => run(withInput({ p1: '' })), /Suction pressure is required\./);
assert.throws(() => run(withInput({ p1: '0' })), /Suction pressure must be a number from 1 to 5000\./);
assert.throws(() => run(withInput({ p1: 'abc' })), /Suction pressure must be a number from 1 to 5000\./);
assert.throws(() => run(withInput({ p2: '100' })), /higher than the suction pressure/);
assert.throws(() => run(withInput({ p2: '15001' })), /Discharge pressure must be a number from 1 to 15000\./);
assert.throws(() => run(withInput({ t1: '-30' })), /Suction temperature must be a number from -20 to 400\./);
assert.throws(() => run(withInput({ flow: '0' })), /Flow must be a number from 0\.001 to 2000\./);
assert.throws(() => run(withInput({ gravity: '1.3' })), /Gas specific gravity must be a number from 0\.5 to 1\.2\./);
assert.throws(() => run(withInput({ k: '1.005' })), /Specific heat ratio must be a number from 1\.01 to 1\.7\./);
assert.throws(() => run(withInput({ eta: '0.39' })), /Polytropic efficiency must be a number from 0\.4 to 0\.95\./);
assert.throws(() => run(withInput({ z: '0.39' })), /Average Z must be a number from 0\.4 to 1\.2\./);
assert.throws(() => run(withInput({ k: '1.7', eta: '0.41' })), /too low for this specific heat ratio/);
assert.doesNotThrow(() => run(withInput({ k: '1.7', eta: '0.6' })), 'an efficiency above 1 - 1/k is accepted');

// ---- The page contract: one inline script, local assets, accessible controls.
assert.match(html, /<title>Gas Compressor Power Calculator — Virtual Tools<\/title>/);
assert.match(html, /<h1>Gas Compressor Power Calculator<\/h1>/);
assert.match(html, /name="description" content="[^"]{80,}"/);
assert.match(html, /<html lang="en">/);
assert.match(html, /<meta name="viewport"/);
assert.match(html, /href="\/assets\/style.css"/);
assert.match(html, /src="\/assets\/app\.js"/);
assert.match(html, /src="\/assets\/theme-init\.js"/);
assert.match(html, /id="site-header"/);
assert.match(html, /Everything runs locally in your browser\./);
assert.equal((html.match(/<script(?![^>]*\bsrc=)/g) || []).length, 1, 'one inline script');
assert.ok(!/https?:\/\//.test(html.slice(html.indexOf('<script>'))), 'the script fetches nothing');
for (const id of ['p1', 't1', 'p2', 'flow', 'gravity', 'k', 'eta', 'z']) {
  assert.match(html, new RegExp(`<label for="${id}">`), `${id} has a label`);
  assert.match(html, new RegExp(`id="${id}"[^>]*aria-describedby="${id}-hint"`), `${id} has a hint`);
  assert.match(html, new RegExp(`id="${id}-hint"`), `${id} hint exists`);
}
assert.match(html, /role="alert"/);
assert.match(html, /aria-live="polite"/);
assert.match(html, /<button class="primary" type="submit"/);
assert.match(html, /<button type="button" id="reset">/);
assert.match(html, /novalidate/);
assert.match(html, /<table class="tbl"/);
assert.match(html, /id="warning"/);

console.log('gas compressor power: all checks passed');
