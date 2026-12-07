/* Cooling tower water balance: replays every catalog case from an independent
   US-unit reference built on the heat load, then checks the mass and salt
   balances, the unit equivalence, the DOE 3-to-6-cycle anchor and the page
   contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'cooling-tower-water-balance';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* ctb-core:start */';
const endMarker = '/* ctb-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|navigator\.|fetch\(|localStorage|XMLHttpRequest/.test(core),
  'the core stays free of DOM, storage and network access');

const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = CoolingTowerCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(catalog.tools.length, 2800, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2539, 'public tools');
assert.equal(entry.category, 'Environment', 'category');
assert.equal(entry.subcategory, 'Estimation & calculation', 'subcategory');
assert.equal(entry.risk, 'low', 'risk');
assert.equal(entry.maturity, 'draft', 'maturity');
assert.equal(entry.listed, true, 'listed');
assert.equal(entry.icon, '\u{1F4A8}', 'icon');
assert.ok(entry.sources.length >= 2, 'the DOE practice and the EnergyPlus reference are cited');
assert.ok(entry.sources.some((source) => /energy\.gov/.test(source.url || '')), 'DOE source');
assert.ok(entry.sources.some((source) => /bigladdersoftware\.com/.test(source.url || '')), 'EnergyPlus source');
assert.ok(entry.method && entry.method.length > 800, 'method explains the balance');
assert.ok(entry.guidance && /water-treatment/.test(entry.guidance), 'guidance names the treatment limit');

const fixture = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/cooling_tower_water_balance_vectors.json'), 'utf8'));
assert.equal(entry.testCases.length, fixture.cases.length, 'catalog cases match the fixture');
assert.equal(fixture.cases.filter((c) => c.kind === 'golden').length, 12, 'twelve golden cases');
assert.equal(fixture.cases.filter((c) => c.kind === 'boundary').length, 14, 'fourteen boundary cases');
assert.equal(fixture.cases.filter((c) => c.kind === 'validation').length, 21, 'twenty-one validation cases');

const near = (actual, expected, label, tolerance) => {
  const tol = tolerance === undefined ? 1e-9 : tolerance;
  assert.ok(Number.isFinite(actual), label + ': ' + actual + ' is not a finite number');
  assert.ok(Math.abs(actual - expected) <= tol * Math.max(1, Math.abs(expected)),
    label + ': ' + actual + ' is not within ' + tol + ' of ' + expected);
};

for (const item of fixture.cases) {
  const label = '[' + item.name + ']';
  if (item.expectedError) {
    assert.throws(() => C.calculate(item.input), (error) => error.message === item.expectedError,
      label + ' expected "' + item.expectedError + '"');
    continue;
  }
  const result = C.calculate(item.input);
  for (const key of Object.keys(item.expected)) {
    near(result[key], item.expected[key], label + ' ' + key, 1e-9);
  }
}

// ---- The mass balance and the salt balance the model turns on.
const base = { flow: '1,000', range: '5.6', cycles: '4', drift: '0.1', hours: '24', days: '365', unit: 'metric' };
const r = C.calculate(base);
near(r.makeup, r.evap + r.blowdown + r.drift, 'makeup = evaporation + blowdown + drift', 1e-12);
near(r.makeup, r.cycles * (r.blowdown + r.drift), 'makeup = cycles x (blowdown + drift)', 1e-12);
near(r.blowdown, r.evap / (r.cycles - 1) - r.drift, 'blowdown from the evaporation and drift', 1e-12);
near(r.share, r.evap / r.flowM3h * 100, 'evaporation share', 1e-12);

const twiceFlow = C.calculate({ ...base, flow: '2,000' });
near(twiceFlow.evap, r.evap * 2, 'evaporation scales with flow', 1e-12);
near(twiceFlow.makeup, r.makeup * 2, 'makeup scales with flow', 1e-12);

const twiceRange = C.calculate({ ...base, range: '11.2' });
near(twiceRange.evap, r.evap * 2, 'evaporation scales with range', 1e-12);
assert.ok(twiceRange.makeup > r.makeup, 'a wider range needs more makeup');

const moreCycles = C.calculate({ ...base, cycles: '8' });
assert.ok(moreCycles.blowdown < r.blowdown, 'more cycles means less blowdown');
assert.ok(moreCycles.makeup < r.makeup, 'more cycles means less makeup');
assert.ok(moreCycles.makeup > moreCycles.evap, 'makeup stays above evaporation');

const noDrift = C.calculate({ ...base, drift: '0' });
near(noDrift.blowdown, noDrift.evap / (noDrift.cycles - 1), 'no drift leaves the hand formula', 1e-12);

// The industry rule of thumb: about 1 percent of circulation per 5.6 C of range.
assert.ok(r.share > 0.94 && r.share < 0.98, 'evaporation near 1 percent per 5.6 C, got ' + r.share);

// The DOE anchor: raising cycles from three to six cuts makeup by exactly 20 percent.
const three = C.calculate({ ...base, cycles: '3' });
const six = C.calculate({ ...base, cycles: '6' });
near((three.annual - six.annual) / three.annual * 100, 20, '3 to 6 cycles cuts makeup by 20 percent', 1e-9);
near(three.baselineAnnual, three.annual, 'the baseline is the same duty at 3 cycles', 1e-9);

// The same physical tower entered in either unit system.
const us = C.calculate({ flow: '10,000', range: '10', cycles: '4', drift: '0.1', hours: '24', days: '365', unit: 'us' });
const metric = C.calculate({ flow: String(10000 * C.M3H_PER_GPM), range: String(10 * 5 / 9), cycles: '4', drift: '0.1', hours: '24', days: '365', unit: 'metric' });
near(us.evap, metric.evap, 'evaporation agrees across unit systems', 1e-9);
near(us.makeup, metric.makeup, 'makeup agrees across unit systems', 1e-9);
near(us.annual * C.L_PER_GAL / 1000, metric.annual, 'annual volume agrees across unit systems', 1e-9);
near(us.share, metric.share, 'the share does not depend on the unit system', 1e-12);

// ---- Formatting and the page contract.
assert.equal(C.rate(9.646, 'metric'), '9.65 m\u00b3/h');
assert.equal(C.rate(95.701875, 'us'), '95.7 gal/min');
assert.equal(C.rate(0.004306, 'metric'), '0.0043 m\u00b3/h');
assert.equal(C.volume(112660.4, 'metric', '/yr'), '112,660 m\u00b3/yr');
assert.equal(C.volume(67067873.8, 'us', '/yr'), '67,067,874 gal/yr');
assert.equal(C.percent(0.957), '1%');
assert.equal(C.percent(11.11), '11.1%');
assert.equal(C.show(C.round(0.5, 0), 0), '1');
assert.ok(html.includes('<meta name="viewport" content="width=device-width,initial-scale=1">'), 'viewport meta');
assert.ok(html.includes('@media(max-width:560px)'), 'small-screen rule');
assert.ok(html.includes('min-height:44px'), '44 px controls');
assert.ok(!/https?:\/\//.test(html.slice(html.indexOf('<body')), 'no external URL in the page body'));

const defaults = C.calculate({ flow: '10000', range: '10', cycles: '4', drift: '0.1', hours: '24', days: '365', unit: 'us' });
assert.equal(defaults.big, '67,067,874', 'the headline is the annual makeup volume');
assert.ok(defaults.rows.length >= 9, 'the result shows the water balance');

console.log(`cooling tower water balance: ${fixture.cases.length} catalog cases, the balances, unit equivalence and the page contract passed`);
