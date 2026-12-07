/* Regression checks for the volumetric oil-in-place calculator: every catalog
   case is replayed against the page core, OOIP is recomputed from the raw
   area, net pay, porosity, water saturation and formation volume factor with
   the published 7,758 barrels per acre-foot equation, the metric hectare-metre
   route is checked against the same reservoir, the unit conversion and both
   warnings are exercised, and the page's offline and accessible contract is
   verified. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'oil-in-place-calculator';
const file = path.join(root, 'frontend/tools', slug, 'index.html');
const html = fs.readFileSync(file, 'utf8');
const start = html.indexOf('/* oip-core:start */');
const end = html.indexOf('/* oip-core:end */');
assert.ok(start > -1 && end > start, 'oil-in-place core markers missing');
const core = html.slice(start, html.indexOf('*/', end) + 2);
const sandbox = { module: {}, String, Math, RegExp, Number, Error, isFinite, Object };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = OipCore;', sandbox);
const C = sandbox.module.exports;

const solve = (input) => C.solve(input);
const failure = (input) => {
  try {
    solve(input);
  } catch (error) {
    return error.message;
  }
  return null;
};

const catalog = JSON.parse(
  fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8')
);
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog entry missing');
assert.equal(entry.listed, true);
assert.equal(entry.category, 'Oil, Gas & Marine Engineering');
assert.equal(entry.subcategory, 'Estimation & calculation');
assert.equal(entry.risk, 'moderate');
assert.equal(entry.maturity, 'draft');
assert.ok(entry.tags.includes('oil-in-place'));
assert.ok(entry.tags.includes('ooip'));
assert.ok(entry.tags.includes('stoiip'));
assert.ok(entry.sources.length >= 3, 'three volumetric references are expected');
for (const source of entry.sources) {
  assert.ok(/^https?:\/\//.test(source.url), 'source needs an http(s) url');
  assert.ok(source.title.length > 40, 'source needs a descriptive title');
}
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1,
  'the slug may appear exactly once');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Oil, Gas & Marine Engineering').length,
  69, 'Oil, Gas & Marine Engineering count');

// --- every catalog case, replayed against the page core --------------------
const seen = new Set();
const kinds = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of entry.testCases) {
  assert.ok(!seen.has(testCase.name), 'duplicate case name ' + testCase.name);
  seen.add(testCase.name);
  kinds[testCase.kind] += 1;
  if (testCase.expectedError) {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
  } else {
    const result = solve(testCase.input);
    for (const key of Object.keys(testCase.expected)) {
      assert.deepEqual(result[key], testCase.expected[key], testCase.name + ': ' + key);
    }
  }
}
assert.ok(entry.testCases.length >= 32, 'catalog case count dropped');
assert.ok(kinds.golden >= 10 && kinds.boundary >= 8 && kinds.validation >= 14,
  'case mix drifted');

// --- second route: rebuild OOIP from the raw inputs ------------------------
const close = (actual, expected, message, tolerance) => {
  const limit = tolerance === undefined ? 1e-12 : tolerance;
  assert.ok(Math.abs(actual - expected) <= Math.abs(expected) * limit + 1e-18,
    message + ' (got ' + actual + ', want ' + expected + ')');
};
const BBL_PER_ACRE_FT = 7758;
const M3_PER_BBL = 0.158987294928;
const M3_PER_ACRE_FT = 1233.48183754752;

function model(input) {
  const unit = input.unit === 'metric' ? 'metric' : 'oilfield';
  const area = Number(input.area);
  const pay = Number(input.pay);
  const phi = Number(input.porosity) / 100;
  const oil = 1 - Number(input.sw) / 100;
  const bo = Number(input.bo);
  const rf = Number(input.rf) / 100;
  let rockAcreFt;
  let rockM3;
  let ooipStb;
  let ooipM3;
  let hcpvBbl;
  if (unit === 'metric') {
    rockM3 = 1e4 * area * pay;
    rockAcreFt = rockM3 / M3_PER_ACRE_FT;
    hcpvBbl = rockM3 * phi * oil / M3_PER_BBL;
    ooipM3 = rockM3 * phi * oil / bo;
    ooipStb = ooipM3 / M3_PER_BBL;
  } else {
    rockAcreFt = area * pay;
    rockM3 = rockAcreFt * M3_PER_ACRE_FT;
    hcpvBbl = rockAcreFt * BBL_PER_ACRE_FT * phi * oil;
    ooipStb = hcpvBbl / bo;
    ooipM3 = ooipStb * M3_PER_BBL;
  }
  return {
    rockAcreFt,
    rockM3,
    poreM3: rockM3 * phi,
    hcpvBbl,
    ooipStb,
    ooipM3,
    recoverableStb: ooipStb * rf,
    perAcreFoot: BBL_PER_ACRE_FT * phi * oil / bo,
  };
}

for (const testCase of entry.testCases) {
  if (testCase.expectedError) continue;
  const want = model(testCase.input);
  const got = solve(testCase.input);
  for (const key of ['rockAcreFt', 'rockM3', 'poreM3', 'hcpvBbl', 'ooipStb', 'ooipM3',
    'recoverableStb', 'perAcreFoot']) {
    close(got[key], want[key], testCase.name + ': ' + key);
  }
  // The oil per acre-foot times the net rock volume is the oil in place.
  if ((testCase.input.unit || 'oilfield') === 'oilfield') {
    close(want.perAcreFoot * want.rockAcreFt, want.ooipStb,
      testCase.name + ': per-acre-foot route');
  }
}

// --- the headline figure, written down before the page was trusted ---------
// 100 acres x 50 ft = 5,000 acre-ft; 5,000 x 7,758 x 0.25 x 0.70 / 1.2.
const base = solve({ unit: 'oilfield', area: '100', pay: '50', porosity: '25', sw: '30', bo: '1.2', rf: '30' });
assert.equal(base.ooipStb, 5656875);
assert.equal(base.headline, 'N = 5,656,875 STB');
assert.equal(base.ooipStbText, '5,656,875 STB');
assert.equal(base.ooipM3Text, '899,371 m\u00b3');
assert.equal(base.perAcreFootText, '1,131 STB/acre-ft');
assert.equal(base.recoverableStb, 5656875 * 0.3);
close(base.hcpvBbl, 6788250, 'hydrocarbon pore volume in reservoir barrels');
assert.equal(base.notes.length, 0, 'the default field raises no warning');

// --- the same reservoir through the metric equation -----------------------
// 100 acres and 50 ft are 40.4686 ha and 15.24 m; 7,758 barrels per acre-foot
// and 10^4 m3 per hectare-metre differ by the 7,758.4 rounding only.
const metric = solve({ unit: 'metric', area: '40.4686', pay: '15.24', porosity: '25', sw: '30', bo: '1.2', rf: '30' });
close(metric.ooipM3, base.ooipM3, 'metric route on the same reservoir', 2e-4);
close(metric.ooipStb, base.ooipStb, 'metric route in STB', 2e-4);
assert.equal(metric.headline.slice(0, 4), 'N = ');
assert.ok(/m\u00b3$/.test(metric.headline), 'the metric headline reports cubic metres');

// --- one hectare-metre of rock holds 10^4 m3 ------------------------------
assert.equal(failure({ unit: 'metric', area: '1', pay: '1', porosity: '100', sw: '0', bo: '1', rf: '80' }),
  'Porosity must be a number from 1 to 45 %.');
const full = solve({ unit: 'metric', area: '1', pay: '1', porosity: '45', sw: '0', bo: '1', rf: '80' });
assert.equal(full.rockM3, 1e4);
close(full.ooipM3, 4500, 'one hectare-metre at 45 % porosity');

// --- Bo divides the stock-tank volume -------------------------------------
const shrunk = solve({ unit: 'oilfield', area: '100', pay: '50', porosity: '25', sw: '30', bo: '2.4', rf: '30' });
close(shrunk.ooipStb, base.ooipStb / 2, 'doubling Bo halves the stock-tank oil');
close(shrunk.hcpvBbl, base.hcpvBbl, 'hydrocarbon pore volume does not depend on Bo');

// --- warnings ------------------------------------------------------------
const tight = solve({ unit: 'oilfield', area: '100', pay: '50', porosity: '3', sw: '30', bo: '1.2', rf: '30' });
assert.equal(tight.notes.length, 1);
assert.ok(/porosity of 3% is tight/.test(tight.notes[0]), 'a tight net-pay average needs a caution');
const greedy = solve({ unit: 'oilfield', area: '100', pay: '50', porosity: '25', sw: '30', bo: '1.2', rf: '65' });
assert.equal(greedy.notes.length, 1);
assert.ok(/above 60%/.test(greedy.notes[0]), 'an optimistic recovery factor needs a caution');
assert.equal(solve({ unit: 'oilfield', area: '100', pay: '50', porosity: '25', sw: '30', bo: '1.2', rf: '60' }).notes.length,
  0, 'exactly 60 % is inside the usual range');
const both = solve({ unit: 'metric', area: '20', pay: '10', porosity: '4', sw: '30', bo: '1.2', rf: '70' });
assert.equal(both.notes.length, 2, 'both notes can fire together');

// --- input handling -------------------------------------------------------
assert.equal(solve({ unit: 'oilfield', area: 100, pay: 50, porosity: 25, sw: 30, bo: 1.2, rf: 30 }).ooipStb,
  base.ooipStb, 'numeric input should match the typed strings');
assert.equal(solve({ unit: 'oilfield', area: ' 100 ', pay: ' 50', porosity: '25 ', sw: ' 30', bo: '1.2 ', rf: ' 30 ' }).ooipStb,
  base.ooipStb, 'padded values should be accepted');
assert.equal(solve({ unit: 'oilfield', area: '100', pay: '50', porosity: '25', sw: '30', bo: '1,2', rf: '30' }).ooipStb,
  base.ooipStb, 'decimal commas should be accepted');
assert.equal(solve({ unit: 'metric', area: '40', pay: '15', porosity: '25', sw: '30', bo: '1.2', rf: '30' }).headline,
  'N = 875,000 m\u00b3');
assert.equal(solve({}).ooipStb, base.ooipStb, 'an empty input should use the oilfield defaults');

// every range endpoint is refused just outside its bound
assert.equal(failure({ unit: 'oilfield', area: '1000001', pay: '50', porosity: '25', sw: '30', bo: '1.2', rf: '30' }),
  'Drainage area must be a number from 0.1 to 1,000,000 acres.');
assert.equal(failure({ unit: 'metric', area: '0.04', pay: '15', porosity: '25', sw: '30', bo: '1.2', rf: '30' }),
  'Drainage area must be a number from 0.05 to 400,000 hectares.');
assert.equal(failure({ unit: 'metric', area: '40', pay: '601', porosity: '25', sw: '30', bo: '1.2', rf: '30' }),
  'Net pay thickness must be a number from 0.15 to 600 m.');
assert.equal(failure({ unit: 'oilfield', area: '100', pay: '50', porosity: '46', sw: '30', bo: '1.2', rf: '30' }),
  'Porosity must be a number from 1 to 45 %.');
assert.equal(failure({ unit: 'oilfield', area: '100', pay: '50', porosity: '25', sw: '91', bo: '1.2', rf: '30' }),
  'Water saturation must be a number from 0 to 90 %.');
assert.equal(failure({ unit: 'oilfield', area: '100', pay: '50', porosity: '25', sw: '30', bo: '0.99', rf: '30' }),
  'Oil formation volume factor must be a number from 1 to 3 rb/STB.');
assert.equal(failure({ unit: 'oilfield', area: '100', pay: '50', porosity: '25', sw: '30', bo: '1.2', rf: '81' }),
  'Recovery factor must be a number from 1 to 80 %.');
assert.equal(failure({ unit: 'oilfield', area: 'many', pay: '50', porosity: '25', sw: '30', bo: '1.2', rf: '30' }),
  'Drainage area must be a number from 0.1 to 1,000,000 acres.');
assert.equal(failure({ unit: 'metric', area: '', pay: '15', porosity: '25', sw: '30', bo: '1.2', rf: '30' }),
  'Drainage area must be a number from 0.05 to 400,000 hectares.');

// --- page contract --------------------------------------------------------
assert.ok(html.includes('<form id="oip-form"'), 'form missing');
assert.ok(html.includes('novalidate'), 'form should validate in script');
assert.ok(/aria-live="polite"/.test(html), 'results need a live region');
assert.ok(/role="alert"/.test(html), 'error needs an alert role');
assert.ok(/inputmode="decimal"/.test(html), 'numeric input needs a decimal keyboard');
assert.ok(html.includes('/assets/app.js'), 'shared app script missing');
assert.ok(html.includes('/assets/theme-init.js'), 'theme init missing');
assert.ok(html.includes('id="results" class="results" aria-label="Oil-in-place results" hidden'),
  'results must start hidden');
assert.deepEqual(html.match(/https?:\/\/[^"'\s)<]+/g) || [], [], 'the page may not name an external URL');
assert.ok(!/(?:src|href)\s*=\s*["']https?:/i.test(html), 'page must not fetch from an external origin');
assert.ok(!/url\(\s*["']?https?:/i.test(html), 'no external stylesheet urls');
assert.ok(!/\son\w+=/i.test(html), 'inline event handlers are blocked by the CSP');
assert.ok(!/\beval\s*\(/.test(html), 'eval is blocked by the CSP');
assert.equal((html.match(/<label for="/g) || []).length, 7, 'every field needs a label');
assert.equal((html.match(/aria-describedby="/g) || []).length, 7, 'every field needs a hint');
assert.equal((html.match(/type="number"/g) || []).length, 6, 'six numeric fields expected');
assert.equal((html.match(/<select\b/g) || []).length, 1, 'one unit selector expected');
assert.ok(html.includes('id="reset"'), 'reset button missing');
assert.ok(html.includes('min-height:44px'), 'controls should keep a 44 px target');
for (const match of html.matchAll(/getElementById\("([\w-]+)"\)/g)) {
  assert.ok(html.includes('id="' + match[1] + '"'), 'missing element id: ' + match[1]);
}
for (const [id, value] of [['area', 100], ['pay', 50], ['porosity', 25], ['sw', 30],
  ['bo', 1.2], ['rf', 30]]) {
  assert.ok(html.includes('id="' + id + '"') && html.includes('value="' + value + '"'),
    'the page should open at its oilfield default for ' + id);
}
assert.equal(C.DEFAULTS.metric.area, 40, 'metric default area');
assert.equal(C.DEFAULTS.metric.pay, 15, 'metric default net pay');

console.log('oil-in-place calculator: ' + entry.testCases.length
  + ' catalog cases, independent acre-foot and hectare-metre recomputation, Bo shrinkage, warnings and page contract pass');
