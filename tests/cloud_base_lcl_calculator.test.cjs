/* Cloud base / LCL: the fixture is produced by an independent Fraction oracle
   built from Espy's equation (9.8 K/km dry adiabatic, 1.8 K/km dew point), plus
   the unit identities, a seeded property sweep and the page and catalog
   contracts. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'cloud-base-lcl-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* cloudbase-core:start */';
const endMarker = '/* cloudbase-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = CloudBaseCore;', sandbox);
const C = sandbox.module.exports;

const fixture = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/cloud_base_vectors.json'), 'utf8'));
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
near(C.M_PER_FT, 0.3048, 'metres per foot');
assert.equal(C.DRY_LAPSE, 0.0098);
assert.equal(C.DEW_LAPSE, 0.0018);
near(C.METRES_PER_K, 125, 'metres per kelvin of spread');
assert.deepEqual(Array.from(C.LIMITS.metric.temperature), [-60, 60]);
assert.deepEqual(Array.from(C.LIMITS.metric.dewPoint), [-80, 60]);
assert.deepEqual(Array.from(C.LIMITS.metric.elevation), [-500, 9000]);
assert.deepEqual(Array.from(C.LIMITS.imperial.temperature), [-76, 140]);
assert.deepEqual(Array.from(C.LIMITS.imperial.dewPoint), [-112, 140]);
assert.deepEqual(Array.from(C.LIMITS.imperial.elevation), [-1640, 29528]);
assert.equal(C.FOG_SPREAD, 1);
assert.equal(C.WIDE_SPREAD, 25);
assert.equal(C.HIGH_ELEVATION, 3000);

// ---- The default: 20 C air, 10 C dew point, 100 m above sea level.
const def = C.analyze({ unit: 'metric', temperature: '20', dewPoint: '10', elevation: '100' });
near(def.spreadC, 10, 'default spread');
near(def.heightM, 1250, 'default height');
near(def.heightFt * C.M_PER_FT, 1250, 'default height in feet');
near(def.mslM, 1350, 'default height above sea level');
near(def.lclTempC, 20 - 0.0098 * 1250, 'default LCL temperature');
assert.equal(def.fog, false);
assert.deepEqual(Array.from(def.warnings), []);

// ---- Every case agrees with the independent oracle.
for (const testCase of fixture.cases) {
  if (testCase.error) {
    assert.equal(failure(testCase.input), testCase.error, 'refusal wording for ' + testCase.name);
    continue;
  }
  const value = C.analyze(testCase.input);
  const e = testCase.expected;
  for (const key of ['temperatureC', 'dewPointC', 'elevationM', 'spreadC', 'spreadF', 'heightM', 'heightFt', 'mslM', 'mslFt', 'lclTempC', 'lclTempF']) {
    near(value[key], e[key], key + ' in ' + testCase.name);
  }
  assert.equal(value.unit, e.unit, 'unit in ' + testCase.name);
  assert.equal(value.fog, e.fog, 'fog flag in ' + testCase.name);
  assert.deepEqual(Array.from(value.warnings), e.warnings, 'warnings in ' + testCase.name);
}

// ---- Identities hold for every accepted case.
for (const testCase of fixture.cases) {
  if (testCase.error) continue;
  const value = C.analyze(testCase.input);
  near(value.heightM, 125 * value.spreadC, 'Espy identity in ' + testCase.name);
  near(value.heightFt * C.M_PER_FT, value.heightM, 'foot bridge in ' + testCase.name);
  near(value.mslM, value.elevationM + value.heightM, 'sea-level bridge in ' + testCase.name);
  near(value.mslFt * C.M_PER_FT, value.mslM, 'sea-level foot bridge in ' + testCase.name);
  near(value.lclTempC, value.temperatureC - 0.0098 * value.heightM, 'lapse identity in ' + testCase.name);
  near(value.lclTempC, value.dewPointC - 0.0018 * value.heightM, 'dew-point meeting in ' + testCase.name, 1e-9);
  assert.ok(value.heightM >= 0, 'a non-negative height in ' + testCase.name);
  near(value.spreadF, value.spreadC * 9 / 5, 'spread in Fahrenheit in ' + testCase.name);
}

// ---- The counts the case list commits to.
const byKind = (kind) => fixture.cases.filter((testCase) => testCase.kind === kind).length;
assert.equal(fixture.cases.length, 40, 'catalog cases');
assert.equal(byKind('golden'), 10, 'golden cases');
assert.equal(byKind('boundary'), 10, 'boundary cases');
assert.equal(byKind('validation'), 20, 'validation cases');

// ---- The same physical sounding entered in both unit systems.
const metric = C.analyze({ unit: 'metric', temperature: '20', dewPoint: '10', elevation: '100' });
const imperial = C.analyze({ unit: 'imperial', temperature: '68', dewPoint: '50', elevation: String(100 / C.M_PER_FT) });
near(imperial.heightM, metric.heightM, 'one sounding in both scales');
near(imperial.mslM, metric.mslM, 'one elevation in both scales');
near(imperial.lclTempC, metric.lclTempC, 'one LCL temperature in both scales');
assert.equal(imperial.fog, metric.fog);

// ---- Seeded property sweep: 300 draws inside the accepted ranges.
let state = 20261208;
const next = () => {
  state = (state * 1103515245 + 12345) % 2147483648;
  return state / 2147483648;
};
for (let i = 0; i < 300; i += 1) {
  const imperialUnits = next() < 0.5;
  let t = imperialUnits ? -76 + next() * 216 : -60 + next() * 120;
  let td = imperialUnits ? -112 + next() * 252 : -80 + next() * 140;
  t = Math.round(t * 10) / 10;
  td = Math.round(td * 10) / 10;
  if (td > t) {
    const swap = t;
    t = td;
    td = swap;
  }
  const el = imperialUnits ? -1640 + next() * 31168 : -500 + next() * 9500;
  const value = C.analyze({
    unit: imperialUnits ? 'imperial' : 'metric',
    temperature: String(t),
    dewPoint: String(td),
    elevation: String(Math.round(el * 10) / 10)
  });
  const spreadC = value.spreadC;
  near(value.heightM, 125 * spreadC, 'sweep height ' + i, 1e-9);
  near(value.heightFt * C.M_PER_FT, value.heightM, 'sweep foot bridge ' + i, 1e-9);
  near(value.mslM, value.elevationM + value.heightM, 'sweep sea level ' + i, 1e-9);
  near(value.lclTempC, value.dewPointC - 0.0018 * value.heightM, 'sweep meeting ' + i, 1e-8);
  assert.ok(value.heightM >= 0 && Number.isFinite(value.mslFt), 'sweep finite ' + i);
  assert.equal(value.fog, spreadC < 1, 'sweep fog ' + i);
  assert.equal(value.warnings.some((line) => /^The dew-point spread is under 1 K/.test(line)), spreadC < 1, 'sweep fog warning ' + i);
  assert.equal(value.warnings.some((line) => /^A dew-point spread this large/.test(line)), spreadC > 25, 'sweep wide warning ' + i);
  assert.equal(value.warnings.some((line) => /^Above about 3,000 m/.test(line)), value.elevationM > 3000, 'sweep elevation warning ' + i);
}

// ---- Exact refusals for the corners of the ranges.
assert.equal(failure({ unit: 'metric', temperature: '-60', dewPoint: '-80', elevation: '-500' }), null);
assert.equal(failure({ unit: 'imperial', temperature: '140', dewPoint: '140', elevation: '29528' }), null);
assert.equal(failure({ unit: 'metric', temperature: '10', dewPoint: '10.1', elevation: '0' }), 'Dew point cannot be above the air temperature.');
assert.equal(failure({ unit: 'metric', temperature: '20', dewPoint: '10', elevation: '1e3' }), 'Station elevation must be a number.');
assert.equal(failure({ unit: 'metric', temperature: '61', dewPoint: '10', elevation: '0' }), 'Air temperature must be between -60 and 60 \u00B0C.');

// ---- Catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(entry.name, 'Cloud Base & LCL Calculator');
assert.equal(entry.category, 'Environment');
assert.equal(entry.subcategory, 'Estimation & calculation');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.reviewedAt, null);
assert.equal(entry.listed, true);
assert.equal(entry.legacyCategory, null);
assert.equal(entry.icon, '\u2601\uFE0F');
assert.ok(new Set(entry.tags).size === entry.tags.length, 'duplicate tags');
assert.ok(new Set(entry.aliases).size === entry.aliases.length, 'duplicate aliases');
assert.ok(entry.tags.includes('cloud-base') && entry.tags.includes('lcl'), 'tags name the subject');
assert.ok(entry.aliases.includes('LCL Calculator'), 'the common alias is present');
assert.ok(entry.method.length > 800, 'method documents the model, the limits and the caveats');
assert.equal(entry.sources.length, 1);
assert.equal(entry.sources[0].url, 'https://en.wikipedia.org/wiki/Lifting_condensation_level');
assert.deepEqual(entry.testCases, fixture.cases, 'the catalog cases are the fixture cases');
assert.ok(entry.description.length > 80 && entry.description.length < 220, 'description stays short');

// ---- Page contract: shared shell, accessible controls, no runtime foreign APIs.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|WebSocket/.test(html), 'network or storage API found');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'remote script');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'remote stylesheet');
assert.ok(!/on(?:click|input|change|submit)=/i.test(html), 'inline handler');
assert.ok(!/\beval\s*\(|new\s+Function\b/.test(html), 'unsafe script evaluation');
assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML/.test(html), 'HTML string sinks');
assert.ok(html.includes('<form id="cb-form" novalidate>'), 'form missing');
assert.ok(html.includes('type="submit"'), 'submit missing');
assert.ok(html.includes('role="alert"'), 'error announcement missing');
assert.ok(html.includes('aria-live="polite" aria-atomic="true"'), 'result region missing');
assert.ok(html.includes('/assets/app.js') && html.includes('/assets/style.css'), 'shared shell assets missing');
assert.ok(html.includes('min-height:44px'), 'controls must stay at a 44 px touch target');
assert.ok(/@media \(max-width:360px\)/.test(html), 'small-screen rule missing');
assert.ok(html.includes('createElementNS'), 'the gauge is built with DOM nodes');
for (const id of ['unit', 'temp', 'dew', 'elev']) {
  assert.ok(html.includes('for="' + id + '"'), 'missing label for ' + id);
  assert.ok(html.includes('id="' + id + '"'), 'missing control ' + id);
}
for (const id of ['cb-form', 'cb-err', 'cb-out', 'reset', 'submit']) {
  assert.ok(html.includes('id="' + id + '"'), 'missing id ' + id);
}
assert.ok(html.includes('125 m'), 'the rule of thumb is stated');

const publicCount = catalog.tools.filter((tool) => tool.listed).length;
assert.equal(catalog.tools.length, 2834, 'catalog total');
assert.equal(publicCount, 2573, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Environment').length, 71, 'Environment count');

console.log('cloud-base-lcl: ' + fixture.cases.length + ' catalog cases, the Fraction fixture, the unit identities, 300 seeded draws and the page contracts passed');
