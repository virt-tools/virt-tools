/* Booster pump sizing: the fixture values come from an independent Python
   oracle written straight from the definitions (0.433 psi/ft, WHP = Q x H /
   3960, input = hydraulic / (pump x motor)), and the suite also checks the
   identities, a seeded sweep, the refusals and the page and catalog contracts. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'booster-pump-size-selector';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* booster-core:start */';
const endMarker = '/* booster-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = BoosterCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);

const near = (actual, expected, label, relative) => {
  const rel = relative === undefined ? 1e-9 : relative;
  assert.ok(Number.isFinite(actual), label + ': ' + actual + ' is not a finite number');
  assert.ok(Math.abs(actual - expected) <= rel * Math.max(1e-12, Math.abs(expected)),
    label + ': ' + actual + ' is not within ' + rel + ' of ' + expected);
};
const failure = (input) => {
  try { C.analyze(input); } catch (error) { return error.message; }
  return null;
};

// ---- Constants the page turns on.
near(C.FT_PER_PSI, 2.31, 'feet per psi');
near(C.PSI_PER_FT, 1 / 2.31, 'psi per foot');
assert.equal(C.HP_CONSTANT, 3960);
near(C.WATTS_PER_HP, 745.7, 'watts per horsepower');
assert.equal(C.LOW_EFFICIENCY, 40);
assert.equal(C.HIGH_TARGET, 80);
assert.equal(C.LOW_SUPPLY, 20);
assert.deepEqual(Array.from(C.LIMITS.supply), [0, 300]);
assert.deepEqual(Array.from(C.LIMITS.target), [1, 300]);
assert.deepEqual(Array.from(C.LIMITS.rise), [0, 1000]);
assert.deepEqual(Array.from(C.LIMITS.loss), [0, 100]);
assert.deepEqual(Array.from(C.LIMITS.flow), [0.1, 1000]);
assert.deepEqual(Array.from(C.LIMITS.pumpEfficiency), [1, 100]);
assert.deepEqual(Array.from(C.LIMITS.motorEfficiency), [1, 100]);

// ---- The default house: 40 psi in, 50 psi wanted, 20 ft up, 5 psi of pipe.
const base = {
  supply: '40', target: '50', rise: '20', loss: '5',
  flow: '8', pumpEfficiency: '65', motorEfficiency: '85'
};
const first = C.analyze(base);
assert.equal(first.needed, true);
near(first.staticPsi, 20 / 2.31, 'static loss');
near(first.requiredPsi, 50 + 5 + 20 / 2.31, 'required pressure');
near(first.boostPsi, 50 + 5 + 20 / 2.31 - 40, 'boost');
near(first.headFt, (50 + 5 + 20 / 2.31 - 40) * 2.31, 'head');
near(first.waterHp, 8 * first.headFt / 3960, 'water horsepower');
near(first.inputWatts, first.waterHp * 745.7 / (0.65 * 0.85), 'input watts');
assert.equal(first.surplusPsi, 0);

// ---- Every case agrees with the independent oracle.
assert.equal(entry.testCases.length, 24, 'catalog cases');
for (const testCase of entry.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.error, 'refusal wording for ' + testCase.name);
    continue;
  }
  const value = C.analyze(testCase.input);
  const expected = testCase.expected;
  for (const key of ['staticPsi', 'requiredPsi', 'boostPsi', 'surplusPsi', 'headFt', 'waterHp', 'hydraulicWatts', 'inputWatts', 'inputHp']) {
    near(value[key], expected[key], key + ' in ' + testCase.name, 1e-9);
  }
  assert.equal(value.needed, expected.needed, 'needed flag in ' + testCase.name);
}

// ---- Identities hold for every accepted case.
for (const testCase of entry.testCases) {
  if (testCase.kind === 'validation') continue;
  const value = C.analyze(testCase.input);
  const supply = Number(testCase.input.supply);
  const target = Number(testCase.input.target);
  const rise = Number(testCase.input.rise);
  const loss = Number(testCase.input.loss);
  const flow = Number(testCase.input.flow);
  const pump = Number(testCase.input.pumpEfficiency) / 100;
  const motor = Number(testCase.input.motorEfficiency) / 100;
  near(value.staticPsi, rise / 2.31, 'static identity in ' + testCase.name);
  near(value.requiredPsi, target + loss + rise / 2.31, 'requirement identity in ' + testCase.name);
  assert.equal(value.requiredPsi - supply > 0, value.needed, 'needed follows the sign in ' + testCase.name);
  if (value.needed) {
    near(value.boostPsi, value.requiredPsi - supply, 'boost identity in ' + testCase.name);
    near(value.headFt, value.boostPsi * 2.31, 'head identity in ' + testCase.name);
    near(value.waterHp, flow * value.headFt / 3960, 'water hp identity in ' + testCase.name);
    near(value.hydraulicWatts, value.waterHp * 745.7, 'hydraulic identity in ' + testCase.name);
    near(value.inputWatts, value.hydraulicWatts / (pump * motor), 'input identity in ' + testCase.name);
    near(value.inputHp, value.waterHp / (pump * motor), 'input hp identity in ' + testCase.name);
    assert.ok(value.boostPsi > 0 && value.headFt > 0 && value.waterHp > 0, 'positive figures when a pump is needed in ' + testCase.name);
    assert.equal(value.surplusPsi, 0, 'no surplus when a pump is needed in ' + testCase.name);
  } else {
    assert.equal(value.boostPsi, 0, 'no negative boost in ' + testCase.name);
    assert.equal(value.headFt, 0, 'no head when no pump is needed in ' + testCase.name);
    assert.equal(value.waterHp, 0, 'no water horsepower when no pump is needed in ' + testCase.name);
    near(value.surplusPsi, supply - value.requiredPsi, 'surplus identity in ' + testCase.name);
    assert.ok(value.surplusPsi >= 0, 'surplus is never negative in ' + testCase.name);
  }
}

// ---- Case mix the catalog commits to.
const byKind = (kind) => entry.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(byKind('golden'), 8, 'golden cases');
assert.equal(byKind('boundary'), 6, 'boundary cases');
assert.equal(byKind('validation'), 10, 'validation cases');

// ---- Warnings at the stated thresholds.
assert.ok(C.analyze({ ...base, target: '81' }).warnings.some((text) => /80 psi/.test(text)), 'high target warning');
assert.ok(!C.analyze({ ...base, target: '80' }).warnings.some((text) => /80 psi/.test(text)), 'no high target warning at 80');
assert.ok(C.analyze({ ...base, supply: '19' }).warnings.some((text) => /20 psi/.test(text)), 'low supply warning');
assert.ok(!C.analyze({ ...base, supply: '20' }).warnings.some((text) => /20 psi/.test(text)), 'no low supply warning at 20');
assert.ok(C.analyze({ ...base, pumpEfficiency: '39' }).warnings.some((text) => /40%/.test(text)), 'low efficiency warning');
assert.ok(!C.analyze({ ...base, pumpEff: '40', pumpEfficiency: '40' }).warnings.some((text) => /40%/.test(text)), 'no low efficiency warning at 40');
const big = C.analyze({ ...base, supply: '10', target: '80', rise: '30', loss: '10', flow: '10' });
assert.ok(big.boostPsi > 50 && big.warnings.some((text) => /multi-stage/.test(text)), 'large boost warning');
const noPump = C.analyze({ ...base, supply: '70' });
assert.equal(noPump.needed, false);
assert.ok(noPump.warnings.some((text) => /unnecessary/.test(text)), 'no-booster warning');

// ---- Seeded sweep: 64 draws across the accepted ranges.
let state = 20261208;
const next = () => {
  state = (state * 1103515245 + 12345) % 2147483648;
  return state / 2147483648;
};
for (let draw = 0; draw < 64; draw += 1) {
  const supply = String(Math.round(next() * 2000) / 10);
  const target = String(1 + Math.round(next() * 1190) / 10);
  const rise = String(Math.round(next() * 2000) / 10);
  const loss = String(Math.round(next() * 400) / 10);
  const flow = String(1 + Math.round(next() * 990) / 10);
  const pump = String(40 + Math.round(next() * 60));
  const motor = String(60 + Math.round(next() * 40));
  const value = C.analyze({ supply, target, rise, loss, flow, pumpEfficiency: pump, motorEfficiency: motor });
  const required = Number(target) + Number(loss) + Number(rise) / 2.31;
  near(value.requiredPsi, required, 'sweep requirement ' + draw, 1e-12);
  assert.equal(value.needed, required - Number(supply) > 0, 'sweep needed ' + draw);
  if (value.needed) {
    near(value.headFt, (required - Number(supply)) * 2.31, 'sweep head ' + draw, 1e-12);
    near(value.waterHp, Number(flow) * value.headFt / 3960, 'sweep whp ' + draw, 1e-12);
    near(value.inputWatts, value.waterHp * 745.7 / ((Number(pump) / 100) * (Number(motor) / 100)), 'sweep input ' + draw, 1e-12);
    assert.ok(value.boostPsi >= 0 && value.headFt >= 0 && value.inputWatts > 0, 'sweep signs ' + draw);
  } else {
    near(value.surplusPsi, Number(supply) - required, 'sweep surplus ' + draw, 1e-12);
    assert.equal(value.inputWatts, 0, 'sweep zero input ' + draw);
  }
}

// ---- Whitespace is tolerated, exact refusals at the range edges.
assert.equal(failure({ ...base, supply: ' 40 ', flow: '8.0' }), null);
assert.equal(failure({ ...base, supply: '300', target: '300', rise: '1000', loss: '100', flow: '1000' }), null);
assert.equal(failure({ ...base, supply: '0' }), null);
assert.equal(failure({ ...base, rise: '0' }), null);
assert.equal(failure({ ...base, supply: '-1' }),
  'Supply pressure must be between 0 and 300 psi.');
assert.equal(failure({ ...base, target: '300.5' }),
  'Target fixture pressure must be between 1 and 300 psi.');
assert.equal(failure({ ...base, rise: '1001' }),
  'Rise to the highest fixture must be between 0 and 1000 ft.');
assert.equal(failure({ ...base, flow: '1001' }),
  'Design flow must be between 0.1 and 1000 gpm.');
assert.equal(failure({ ...base, pumpEfficiency: '100.5' }),
  'Pump efficiency must be between 1 and 100 percent.');
assert.equal(failure({ ...base, motorEfficiency: '' }),
  'Motor efficiency is required.');

// ---- Catalog record.
assert.ok(entry, 'catalog record missing');
assert.equal(entry.name, 'Water Pressure Booster Pump Sizing');
assert.equal(entry.category, 'Home Systems');
assert.equal(entry.subcategory, 'Estimation & calculation');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.reviewedAt, null);
assert.equal(entry.listed, true);
assert.equal(entry.legacyCategory, null);
assert.equal(entry.icon, '\u{1F6B0}');
assert.ok(new Set(entry.tags).size === entry.tags.length, 'duplicate tags');
assert.ok(new Set(entry.aliases).size === entry.aliases.length, 'duplicate aliases');
assert.ok(entry.tags.includes('booster') && entry.tags.includes('plumbing'), 'tags name the subject');
assert.ok(entry.aliases.includes('Booster Pump Calculator'), 'the common alias is present');
assert.ok(entry.method.length > 800, 'method documents the model, the limits and the caveats');
assert.equal(entry.sources.length, 2);
assert.equal(entry.sources[0].url, 'https://www.engineeringtoolbox.com/pump-head-pressure-d_663.html');
assert.equal(entry.sources[1].url, 'https://pubs.nmsu.edu/_m/M227/index.html');
assert.ok(entry.description.length > 80 && entry.description.length < 220, 'description stays short');

// ---- Page contract: shared shell, accessible controls, no foreign APIs.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|WebSocket/.test(html), 'network or storage API found');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'remote script');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'remote stylesheet');
assert.ok(!/on(?:click|input|change|submit)=/i.test(html), 'inline handler');
assert.ok(!/\beval\s*\(|new\s+Function\b/.test(html), 'unsafe script evaluation');
assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML/.test(html), 'HTML string sinks');
assert.ok(html.includes('<form id="bp-form" novalidate>'), 'form missing');
assert.ok(html.includes('type="submit"'), 'submit missing');
assert.ok(html.includes('role="alert"'), 'error announcement missing');
assert.ok(html.includes('aria-live="polite" aria-atomic="true"'), 'result region missing');
assert.ok(html.includes('/assets/app.js') && html.includes('/assets/style.css'), 'shared shell assets missing');
assert.ok(html.includes('min-height:44px'), 'controls must stay at a 44 px touch target');
assert.ok(/@media \(max-width:420px\)/.test(html), 'small-screen rule missing');
for (const id of ['supply', 'target', 'rise', 'loss', 'flow', 'pump-eff', 'motor-eff']) {
  assert.ok(html.includes('for="' + id + '"'), 'missing label for ' + id);
  assert.ok(html.includes('id="' + id + '"'), 'missing control ' + id);
  assert.ok(html.includes('aria-describedby="' + id + '-help"'), 'missing help reference for ' + id);
}
for (const id of ['bp-form', 'bp-err', 'bp-out', 'reset', 'submit']) {
  assert.ok(html.includes('id="' + id + '"'), 'missing id ' + id);
}
assert.ok(html.includes('2.31 ft of water column per psi'), 'the head conversion is stated');
assert.ok(html.includes('3,960'), 'the water-horsepower constant is stated');

const publicCount = catalog.tools.filter((tool) => tool.listed).length;
assert.equal(catalog.tools.length, 2900, 'catalog total');
assert.equal(publicCount, 2638, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Home Systems').length, 73, 'Home Systems count');

console.log('booster-pump: ' + entry.testCases.length + ' catalog cases, the independent oracle, the identities, 64 seeded draws and the page contracts passed');
