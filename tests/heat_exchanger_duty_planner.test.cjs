/* Heat exchanger duty planner: the duty from both sides, the LMTD and its
   equal-approach limit, UA, area, NTU, capacity ratio and effectiveness, an
   independent invariant sweep over consistent plans, the catalog replay and
   the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'heat-exchanger-duty-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* heat-exchanger-core:start */';
const endMarker = '/* heat-exchanger-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = HeatExchanger;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.build(input));
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};
const payload = (changes) => Object.assign({
  thIn: '90', thOut: '70', tcIn: '20', tcOut: '50',
  mh: '1.2', mc: '0.8', cph: '4.18', cpc: '4.18', u: '1200', arrangement: 'counterflow'
}, changes);
const near = (actual, expected, tolerance, label) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, label + ': ' + actual + ' != ' + expected);

// ---- Constants restated from the sources, not read from the page.
assert.deepEqual(plain(C.AREA_FRACTIONS), [0.5, 0.75, 1, 1.25, 1.5]);
assert.equal(C.FIELDS.thIn.unit, '\u00b0C');
assert.equal(C.FIELDS.u.unit, 'W/(m\u00b2\u00b7K)');

// ---- The default sample: 1.2 kg/s of water 90 -> 70 against 0.8 kg/s 20 -> 50.
const sample = run({});
const ch = 1.2 * 4.18;
const cc = 0.8 * 4.18;
near(sample.dutyHot, ch * 20, 1e-12, 'hot-side duty');
near(sample.dutyCold, cc * 30, 1e-12, 'cold-side duty');
assert.equal(sample.dutyText, '100.3 kW');
assert.equal(sample.imbalanceText, '0%', 'a matched pair reports no imbalance');
near(sample.dT1, 40, 1e-12, 'counterflow pairs the hot inlet with the cold outlet');
near(sample.dT2, 50, 1e-12, 'and the hot outlet with the cold inlet');
near(sample.lmtd, 10 / Math.log(50 / 40), 1e-12, 'LMTD formula');
assert.equal(sample.lmtdText, '44.81 K');
near(sample.ua, sample.dutyHot / sample.lmtd, 1e-12, 'UA = Q / LMTD');
near(sample.area, sample.ua * 1000 / 1200, 1e-12, 'area = UA / U');
assert.equal(sample.areaText, '1.87 m\u00b2');
near(sample.cMin, cc, 1e-12, 'the cold stream is the smaller capacity rate');
near(sample.cr, cc / ch, 1e-12, 'capacity ratio');
near(sample.ntu, sample.ua / sample.cMin, 1e-12, 'NTU = UA / Cmin');
near(sample.effectiveness, sample.dutyHot / (sample.cMin * 70), 1e-12, 'effectiveness from the duty');
assert.equal(sample.effectivenessText, '42.86%');
near(sample.approach, 40, 1e-12, 'closest approach');
assert.equal(sample.warningCount, 0);
assert.equal(sample.points.length, 5, 'five table rows');
near(sample.points[2].area, sample.area, 1e-12, 'the middle row is the required area');
near(sample.points[2].effectiveness, sample.effectiveness, 1e-9, 'a balanced plan reproduces its own effectiveness');

// ---- Equal end approaches take the limit, not a division by zero.
const even = run(payload({ thIn: '80', thOut: '60', tcIn: '20', tcOut: '40', mh: '0.5', mc: '0.5' }));
near(even.dT1, even.dT2, 1e-12, 'the two ends match');
near(even.lmtd, 40, 1e-12, 'the limit is the common approach');
assert.equal(even.lmtdText, '40 K');
assert.ok(Number.isFinite(even.area), 'the area stays finite');

// ---- Parallel flow pairs the inlets, so the same streams need more area.
const par = run(payload({ arrangement: 'parallel' }));
near(par.dT1, 70, 1e-12, 'parallel pairs the two inlets');
near(par.dT2, 20, 1e-12, 'and the two outlets');
near(par.lmtd, 50 / Math.log(70 / 20), 1e-12, 'parallel LMTD');
assert.ok(par.area > sample.area, 'parallel flow needs the larger area');
assert.equal(par.effectivenessText, sample.effectivenessText, 'the same four temperatures carry the same effectiveness');

// ---- The LMTD is symmetric in the two end approaches.
near(C.lmtdFor(30, 70), C.lmtdFor(70, 30), 1e-12, 'LMTD is symmetric');
assert.equal(C.lmtdFor(0, 20), null, 'a zero approach has no LMTD');
assert.equal(C.lmtdFor(-5, 20), null, 'a crossed end has no LMTD');

// ---- A close approach raises a note, not a refusal.
const close = run(payload({ thIn: '100', thOut: '80', tcIn: '30', tcOut: '94', mh: '3.2', mc: '1' }));
near(close.approach, 6, 1e-12, 'six kelvin at the hot end');
assert.equal(close.warningCount, 0);
const nearer = run(payload({ thIn: '100', thOut: '80', tcIn: '30', tcOut: '95', mh: '3.2', mc: '1' }));
near(nearer.approach, 5, 1e-12, 'five kelvin is the boundary');
assert.equal(nearer.warningCount, 0, 'exactly five kelvin does not warn');
const crossing = run(payload({ thIn: '100', thOut: '80', tcIn: '30', tcOut: '95.5', mh: '3.2', mc: '1' }));
assert.ok(crossing.approach < 5, 'four and a half kelvin');
assert.equal(crossing.warningCount, 1, 'under five kelvin warns');

// ---- A duty imbalance is reported, never silently averaged away.
const skewed = run(payload({ tcIn: '20', tcOut: '62.1', mh: '1', mc: '0.5' }));
assert.ok(skewed.imbalance > 5, 'the cold side carries more than the hot side');
near(skewed.duty, skewed.dutyHot, 1e-12, 'the hot side stays the headline duty');
assert.equal(skewed.warningCount, 1, 'the imbalance warns');
assert.equal(skewed.imbalanceText, '+5.25%');

// ---- Independent sweep: build a consistent plan, then re-derive everything.
let seed = 20261209;
const rand = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
let swept = 0;
for (let i = 0; i < 400; i++) {
  const arrangement = i % 2 ? 'parallel' : 'counterflow';
  const thIn = 40 + rand() * 300;
  const thOut = thIn - 5 - rand() * (thIn - 20) * 0.5;
  const tcIn = -20 + rand() * 30;
  const chRate = 0.2 + rand() * 8;
  const ccRate = 0.05 + rand() * 12;
  const tcOut = tcIn + chRate * (thIn - thOut) / ccRate;
  if (tcOut >= thIn - 0.5) continue;
  if (arrangement === 'parallel' && thOut <= tcOut + 0.5) continue;
  if (arrangement === 'counterflow' && thOut <= tcIn + 0.5) continue;
  const u = 30 + rand() * 4000;
  const result = run({
    thIn: String(thIn), thOut: String(thOut), tcIn: String(tcIn), tcOut: String(tcOut),
    mh: String(chRate / 4.18), mc: String(ccRate / 4.18),
    cph: '4.18', cpc: '4.18', u: String(u), arrangement
  });
  const dT1 = arrangement === 'counterflow' ? thIn - tcOut : thIn - tcIn;
  const dT2 = arrangement === 'counterflow' ? thOut - tcIn : thOut - tcOut;
  const lmtd = Math.abs(dT1 - dT2) <= 1e-9 ? (dT1 + dT2) / 2 : (dT1 - dT2) / Math.log(dT1 / dT2);
  near(result.lmtd, lmtd, 1e-9 * Math.max(1, lmtd), 'sweep LMTD');
  near(result.dutyHot, chRate * (thIn - thOut), 1e-9 * result.dutyHot, 'sweep duty');
  near(result.area, result.dutyHot / result.lmtd * 1000 / u, 1e-9 * result.area, 'sweep area');
  near(result.ua, result.ntu * result.cMin, 1e-9 * result.ua, 'sweep UA = NTU Cmin');
  near(result.cr, result.cMin / result.cMax, 1e-12, 'sweep capacity ratio');
  near(result.effectiveness, result.dutyHot / (result.cMin * (thIn - tcIn)), 1e-9, 'sweep effectiveness');
  near(result.approach, Math.min(dT1, dT2), 1e-12, 'sweep approach');
  near(result.imbalance, 0, 1e-6, 'a consistent plan balances');
  // The temperature-based effectiveness and the published NTU relation must
  // agree to the last bit on a consistent plan.
  near(result.points[2].effectiveness, result.effectiveness, 1e-9, 'sweep NTU relation');
  assert.ok(result.effectiveness > 0 && result.effectiveness <= 1, 'effectiveness stays in (0, 1]');
  assert.ok(result.area > 0, 'area is positive');
  for (const point of result.points) {
    assert.ok(point.area > 0 && point.effectiveness > 0 && point.effectiveness < 1.0000001, 'table row is admissible');
    assert.ok(point.duty > 0, 'table row carries a positive duty');
  }
  for (let k = 1; k < result.points.length; k++) {
    assert.ok(result.points[k].area > result.points[k - 1].area, 'areas increase');
    assert.ok(result.points[k].effectiveness > result.points[k - 1].effectiveness, 'effectiveness increases with area');
  }
  swept++;
}
assert.ok(swept > 200, 'the sweep exercised enough consistent plans (' + swept + ')');

// ---- Refusals keep the page's own wording.
assert.equal(failure(payload({ thIn: '' })), 'Enter the hot inlet temperature in \u00b0C.');
assert.equal(failure(payload({ thOut: 'seventy' })), 'Hot outlet temperature must be a number.');
assert.equal(failure(payload({ thIn: '-300' })), 'Hot inlet temperature must be between -200 and 1,500 \u00b0C.');
assert.equal(failure(payload({ u: '100001' })), 'Overall heat transfer coefficient must be between 1 and 100,000 W/(m\u00b2\u00b7K).');
assert.equal(failure(payload({ thOut: '90' })), 'The hot outlet must be below the hot inlet.');
assert.equal(failure(payload({ tcOut: '20' })), 'The cold outlet must be above the cold inlet.');
assert.equal(failure(payload({ thIn: '20', thOut: '10', tcIn: '20', tcOut: '30' })), 'The hot inlet must be above the cold inlet.');
assert.equal(failure(payload({ thIn: '100', thOut: '90', tcIn: '20', tcOut: '105', mh: '1', mc: '1' })),
  'In counterflow the cold outlet must stay below the hot inlet.');
assert.equal(failure(payload({ thIn: '90', thOut: '40', tcIn: '20', tcOut: '50', arrangement: 'parallel', mh: '1', mc: '1' })),
  'In parallel flow the hot outlet must stay above the cold outlet.');
assert.equal(failure(payload({ arrangement: 'crossflow' })), 'Choose counterflow or parallel flow.');

// ---- Catalog record: identity, metadata and pins.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Heat Exchanger Duty & LMTD Planner');
assert.equal(record.category, 'Mechanical & Structural Engineering');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'moderate');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
for (const tag of ['heat-transfer', 'heat-exchanger', 'lmtd', 'ntu', 'effectiveness']) {
  assert.ok(record.tags.includes(tag), `tag ${tag}`);
}
assert.ok(record.aliases.length >= 6, 'aliases cover the search spellings');
assert.ok(record.method.length > 1200, 'method records the arithmetic');
assert.ok(typeof record.guidance === 'string' && record.guidance.length > 60 && record.guidance.length < 500,
  'guidance states the limits and stays a banner');
assert.equal(record.sources.length, 2, 'two sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 80, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url.includes('Logarithmic_mean_temperature_difference')),
  'the LMTD source');
assert.ok(record.sources.some((source) => source.url.includes('NTU_method')), 'the NTU source');

assert.equal(catalog.tools.length, 2885, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2624, 'public tools');
assert.equal(
  catalog.tools.filter((tool) => tool.category === 'Mechanical & Structural Engineering').length,
  73,
  'Mechanical & Structural Engineering count'
);

// The slug, name and aliases must not be shared with another record.
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const others = [tool.slug, tool.name, ...(tool.aliases || []), ...(tool.tags || [])]
    .map((value) => value.toLowerCase());
  for (const value of [record.name, ...record.aliases]) {
    assert.ok(!others.includes(value.toLowerCase()), `"${value}" collides with ${tool.slug}`);
  }
}

// ---- Every catalog case replays through the page core.
assert.ok(record.testCases.length >= 20, 'the record carries the case set');
const kinds = {};
for (const testCase of record.testCases) {
  kinds[testCase.kind] = (kinds[testCase.kind] || 0) + 1;
  if (testCase.kind === 'refusal') {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const result = run(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    assert.deepEqual(result[key], expected, testCase.name + ': ' + key);
  }
}
assert.ok(kinds.golden >= 6 && kinds.boundary >= 6 && kinds.refusal >= 8,
  'golden, boundary and refusal cases are all present: ' + JSON.stringify(kinds));

// ---- The page contract.
assert.ok(html.includes('<div id="site-header"></div>'), 'the shared header mounts');
assert.ok(html.includes('aria-live="polite"'), 'the result is announced');
assert.ok(html.includes('id="reset"'), 'the reset control exists');
assert.ok(!html.includes('http://') && !html.includes('https://') && !html.includes('fetch('),
  'the page makes no network request');
console.log('heat exchanger duty planner: ' + record.testCases.length + ' catalog cases, '
  + swept + ' swept plans, ' + JSON.stringify(kinds));
