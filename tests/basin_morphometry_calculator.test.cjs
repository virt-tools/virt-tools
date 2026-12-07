/* Regression checks for the basin morphometry core, its catalog cases and the
   page's offline, no-storage contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'basin-morphometry-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* basin-morphometry-core:start */');
const end = html.indexOf('/* basin-morphometry-core:end */');
assert.ok(start > -1 && end > start, 'basin morphometry core markers missing');
const core = html.slice(start, end + '/* basin-morphometry-core:end */'.length);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = BasinMorphometryCore;', sandbox);
const C = sandbox.module.exports;

const KM_PER_MI = 1.609344;
const M_PER_FT = 0.3048;
const KM2_PER_SQMI = 2.589988110336;
const plain = (value) => JSON.parse(JSON.stringify(value));
const plan = (options) => plain(C.plan(options));
const failure = (options) => {
  try {
    plan(options);
  } catch (error) {
    return error.message;
  }
  return null;
};
const round = (value, digits) => {
  const factor = Math.pow(10, digits);
  return Math.round(value * factor) / factor;
};

const base = { unit: 'metric', area: 100, perimeter: 50, basinLength: 20, maxElevation: 500, minElevation: 100, streamLength: 250, streamCount: 40 };

// ---- Units and field contract.
assert.deepEqual(Object.keys(plain(C.UNITS)).sort(), ['imperial', 'metric']);
assert.deepEqual(plain(C.FIELDS), ['area', 'perimeter', 'basinLength', 'maxElevation', 'minElevation', 'streamLength', 'streamCount']);
assert.deepEqual(Object.keys(plain(C.WHOLE_FIELDS)).sort(), ['streamCount']);
for (const unit of ['metric', 'imperial']) {
  const spec = plain(C.UNITS)[unit];
  assert.equal(spec.label, unit);
  assert.ok(spec.areaUnit.length > 0 && spec.lengthUnit.length > 0 && spec.elevationUnit.length > 0, unit + ' units named');
  for (const key of ['area', 'perimeter', 'basinLength', 'maxElevation', 'minElevation', 'streamLength']) {
    const range = spec.bounds[key];
    assert.ok(Array.isArray(range) && range.length === 2, unit + ' ' + key + ' bounds');
    assert.ok(range[0] < range[1], unit + ' ' + key + ' bounds ordered');
  }
  assert.ok(spec.bounds.area[0] > 0, unit + ' area lower bound is positive');
  assert.ok(spec.bounds.maxElevation[0] < 0, unit + ' elevations may go below sea level');
  assert.ok(spec.densityFactor > 0 && spec.frequencyFactor > 0, unit + ' conversion factors are positive');
}
assert.ok(Math.abs(plain(C.UNITS).imperial.lengthFactor * KM_PER_MI - 1) < 1e-12, 'miles convert back to kilometres');
assert.ok(Math.abs(plain(C.UNITS).imperial.elevationFactor * M_PER_FT - 1) < 1e-12, 'feet convert back to metres');

// ---- The documented construction, checked by hand on the default basin.
const drain = plan(base);
assert.equal(drain.relief, 400);
assert.equal(drain.reliefRatio, 0.02);      // 400 m / 20 km
assert.equal(drain.drainageDensity, 2.5);   // 250 km / 100 km²
assert.equal(drain.drainageFrequency, 0.4); // 40 segments / 100 km²
assert.equal(drain.formFactor, 0.25);       // 100 / 20²
assert.equal(drain.elongationRatio, 0.564); // 2 / 20 * sqrt(100 / pi)
assert.equal(drain.circularityRatio, 0.503); // 4 pi 100 / 50²
assert.equal(drain.ruggednessNumber, 1);    // 0.4 km * 2.5
assert.equal(drain.minPerimeter, 35.45);    // 2 sqrt(pi 100)

// ---- Every result satisfies the identities the page text describes.
const cases = [
  base,
  { unit: 'metric', area: 250, perimeter: 120, basinLength: 60, maxElevation: 1200, minElevation: 200, streamLength: 500, streamCount: 80 },
  { unit: 'metric', area: 2.5, perimeter: 8, basinLength: 3, maxElevation: 320, minElevation: 140, streamLength: 9, streamCount: 12 },
  { unit: 'metric', area: 100, perimeter: 35.45, basinLength: 12, maxElevation: 800, minElevation: 300, streamLength: 300, streamCount: 50 },
  { unit: 'metric', area: 40, perimeter: 30, basinLength: 12, maxElevation: 4800, minElevation: 600, streamLength: 90, streamCount: 30 },
  { unit: 'metric', area: 1200, perimeter: 260, basinLength: 50, maxElevation: 105, minElevation: 5, streamLength: 900, streamCount: 150 },
  { unit: 'imperial', area: 50, perimeter: 40, basinLength: 12, maxElevation: 2000, minElevation: 500, streamLength: 120, streamCount: 30 },
  { unit: 'metric', area: 0.5, perimeter: 3, basinLength: 1.2, maxElevation: 220, minElevation: 200, streamLength: 1.5, streamCount: 4 },
  { unit: 'metric', area: 500000, perimeter: 8000, basinLength: 2500, maxElevation: 5000, minElevation: 0, streamLength: 250000, streamCount: 4000 },
  { unit: 'imperial', area: 2, perimeter: 7, basinLength: 2.5, maxElevation: 900, minElevation: 400, streamLength: 6, streamCount: 12 },
  { unit: 'metric', area: 0.01, perimeter: 0.4, basinLength: 0.2, maxElevation: 150, minElevation: 100, streamLength: 0.01, streamCount: 1 },
  { unit: 'metric', area: 1000000, perimeter: 50000, basinLength: 3000, maxElevation: 9000, minElevation: -500, streamLength: 300000, streamCount: 1000000 },
  { unit: 'imperial', area: 0.0039, perimeter: 0.8, basinLength: 0.3, maxElevation: 200, minElevation: 100, streamLength: 0.05, streamCount: 2 },
  { unit: 'metric', area: 1, perimeter: 4, basinLength: 1.5, maxElevation: 300, minElevation: 200, streamLength: 0.01, streamCount: 1 }
];
for (const options of cases) {
  const r = plan(options);
  const imperial = options.unit === 'imperial';
  const areaKm2 = Number(options.area) * (imperial ? KM2_PER_SQMI : 1);
  const perimeterKm = Number(options.perimeter) * (imperial ? KM_PER_MI : 1);
  const lengthKm = Number(options.basinLength) * (imperial ? KM_PER_MI : 1);
  const reliefM = (Number(options.maxElevation) - Number(options.minElevation)) * (imperial ? M_PER_FT : 1);
  const streamKm = Number(options.streamLength) * (imperial ? KM_PER_MI : 1);
  const count = Number(options.streamCount);
  const densityKm = streamKm / areaKm2;
  assert.equal(r.relief, round(reliefM * (imperial ? 1 / M_PER_FT : 1), 2), 'basin relief');
  assert.equal(r.reliefRatio, round(reliefM / (lengthKm * 1000), 4), 'relief ratio');
  assert.equal(r.drainageDensity, round(densityKm * (imperial ? KM_PER_MI : 1), 3), 'drainage density');
  assert.equal(r.drainageFrequency, round((count / areaKm2) * (imperial ? KM2_PER_SQMI : 1), 3), 'drainage frequency');
  assert.equal(r.formFactor, round(areaKm2 / (lengthKm * lengthKm), 3), 'form factor');
  assert.equal(r.elongationRatio, round((2 / lengthKm) * Math.sqrt(areaKm2 / Math.PI), 3), 'elongation ratio');
  assert.equal(r.circularityRatio, round((4 * Math.PI * areaKm2) / (perimeterKm * perimeterKm), 3), 'circularity ratio');
  assert.equal(r.ruggednessNumber, round((reliefM / 1000) * densityKm, 3), 'ruggedness number');
  assert.equal(r.minPerimeter, round((2 * Math.sqrt(Math.PI * areaKm2)) / (imperial ? KM_PER_MI : 1), 2), 'circle perimeter');
  assert.ok(r.circularityRatio <= 1, 'circularity cannot exceed one');
  assert.ok(r.relief > 0, 'relief is positive');
  assert.ok(r.drainageDensity > 0 && r.drainageFrequency > 0, 'density and frequency are positive');
}

// ---- The same basin measured both ways lands on the same dimensionless indices.
for (const basin of [
  { area: 100, perimeter: 50, basinLength: 20, maxElevation: 500, minElevation: 100, streamLength: 250, streamCount: 40 },
  { area: 250, perimeter: 120, basinLength: 60, maxElevation: 1200, minElevation: 200, streamLength: 500, streamCount: 80 }
]) {
  const metric = plan(Object.assign({ unit: 'metric' }, basin));
  const imperial = plan({
    unit: 'imperial',
    area: basin.area / KM2_PER_SQMI,
    perimeter: basin.perimeter / KM_PER_MI,
    basinLength: basin.basinLength / KM_PER_MI,
    maxElevation: basin.maxElevation / M_PER_FT,
    minElevation: basin.minElevation / M_PER_FT,
    streamLength: basin.streamLength / KM_PER_MI,
    streamCount: basin.streamCount
  });
  assert.ok(Math.abs(imperial.formFactor - metric.formFactor) <= 0.001, 'form factor agrees across units');
  assert.ok(Math.abs(imperial.elongationRatio - metric.elongationRatio) <= 0.001, 'elongation agrees across units');
  assert.ok(Math.abs(imperial.circularityRatio - metric.circularityRatio) <= 0.001, 'circularity agrees across units');
  assert.ok(Math.abs(imperial.ruggednessNumber - metric.ruggednessNumber) <= 0.001, 'ruggedness agrees across units');
  assert.ok(Math.abs(imperial.relief * M_PER_FT - metric.relief) < 0.01, 'relief agrees across units');
  assert.ok(Math.abs(imperial.drainageDensity - metric.drainageDensity * KM_PER_MI) < 0.001, 'density converts between units');
  assert.ok(Math.abs(imperial.drainageFrequency - metric.drainageFrequency * KM2_PER_SQMI) < 0.001, 'frequency converts between units');
}

// ---- Whole-number fields accept padded integers and refuse fractions.
assert.equal(plan(Object.assign({}, base, { streamCount: '040' })).streamCount, 40);
for (const bad of ['1.5', '2e1', '-5', '+5', 'abc', '  ', 'NaN', 'Infinity', '0x10', '']) {
  assert.ok(failure(Object.assign({}, base, { streamCount: bad })), 'stream segments refuses ' + JSON.stringify(bad));
}

// ---- Errors name the failing field, its bounds or the broken rule.
assert.equal(failure({ unit: 'metric' }), 'Basin area must be a number from 0.01 to 1000000 km².');
assert.equal(failure({}), 'Basin area must be a number from 0.01 to 1000000 km².');
assert.equal(failure(Object.assign({}, base, { unit: 'furlongs' })), 'Choose metric or imperial units.');
assert.equal(failure(Object.assign({}, base, { maxElevation: 100 })),
  'The highest elevation must be above the outlet elevation.');
assert.equal(failure(Object.assign({}, base, { perimeter: 20 })),
  'A basin of 100 km² needs at least 35.45 km of perimeter; check the area and perimeter.');
for (const [key, value, message] of [
  ['area', 0, 'Basin area must be a number from 0.01 to 1000000 km².'],
  ['area', 1000001, 'Basin area must be a number from 0.01 to 1000000 km².'],
  ['perimeter', 0.05, 'Basin perimeter must be a number from 0.1 to 50000 km.'],
  ['basinLength', 0.05, 'Basin length must be a number from 0.1 to 3000 km.'],
  ['maxElevation', 9001, 'Highest elevation must be a number from -500 to 9000 m.'],
  ['minElevation', -501, 'Outlet elevation must be a number from -500 to 9000 m.'],
  ['streamLength', 0, 'Total stream length must be a number from 0.01 to 300000 km.'],
  ['streamCount', 0, 'Stream segment count must be a whole number from 1 to 1000000.']
]) {
  assert.equal(failure(Object.assign({}, base, { [key]: value })), message, key + ' out of range');
}
// The imperial bounds are the same physical limits at the edges.
assert.equal(failure(Object.assign({}, base, { unit: 'imperial', area: 0.001 })),
  'Basin area must be a number from 0.0039 to 386102 mi².');
assert.ok(failure({ unit: 'imperial', area: 50, perimeter: 40, basinLength: 12, maxElevation: 2000, minElevation: 500, streamLength: 120, streamCount: 30.5 }));

// ---- The page must not reach the network, store data or inject markup.
assert.ok(!/https?:\/\//.test(html), 'page references an external URL');
assert.ok(!/localStorage|sessionStorage|indexedDB|fetch\(|XMLHttpRequest/.test(html), 'page uses storage or network APIs');
assert.ok(!/\son[a-z]+\s*=/i.test(html.replace(/<script[\s\S]*?<\/script>/g, '')), 'page uses inline event handlers');
assert.ok(!/innerHTML/.test(html), 'page injects markup strings');
assert.ok(!/\beval\(|new Function/.test(html), 'page evaluates strings');
assert.ok(/<form id="morph-form"/.test(html), 'page has a form');
assert.ok(/type="submit"/.test(html), 'page has a submit button');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/<h1>Basin Morphometry Calculator<\/h1>/.test(html), 'page heading');
for (const id of ['unit', 'area', 'perimeter', 'length', 'maxel', 'minel', 'stream', 'count']) {
  assert.ok(new RegExp('for="' + id + '"').test(html), 'label for ' + id);
  assert.ok(new RegExp('id="' + id + '"').test(html), 'control ' + id);
}
assert.ok(/name="viewport"/.test(html), 'viewport');
// Every element the page script looks up must exist in the markup.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 17, 'the page looks up its controls');
for (const id of requestedIds) {
  assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
}
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');

// ---- Reset must restore every field the core reads, under the core's own names.
const defaultsMatch = html.match(/var defaults = \{([^}]*)\}/);
assert.ok(defaultsMatch, 'the page declares defaults');
const defaultKeys = [...defaultsMatch[1].matchAll(/([A-Za-z]+)\s*:/g)]
  .map((match) => match[1])
  .filter((key) => key !== 'unit')
  .sort();
assert.deepEqual(defaultKeys, plain(C.FIELDS).slice().sort(), 'defaults cover every core field by its core name');

// ---- Catalog record and its cases must agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Basin Morphometry Calculator');
assert.equal(record.category, 'Geography');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.ok(record.method.includes('browser'), 'method documents local execution');
assert.ok(record.description.length > 80, 'description is descriptive');
assert.equal(record.sources.length, 2, 'two published sources');
for (const source of record.sources) {
  assert.ok(source.title.length > 10, 'source title is specific');
  assert.ok(/^https:\/\//.test(source.url), 'source URL is absolute');
}
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(record.testCases.length, 28, 'catalog case count');
assert.equal(kinds('golden'), 10, 'ten golden cases');
assert.equal(kinds('boundary'), 4, 'four boundary cases');
assert.equal(kinds('validation'), 14, 'fourteen validation cases');
for (const testCase of record.testCases) {
  const { input, expected } = testCase;
  if (expected.error) {
    assert.equal(failure(input), expected.error, testCase.name);
    continue;
  }
  const result = plan(input);
  for (const [key, value] of Object.entries(expected)) {
    assert.equal(result[key], value, testCase.name + ' ' + key);
  }
}

// The new record's slug, name and aliases must not collide with any other record.
const keyOwners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!keyOwners.has(folded)) keyOwners.set(folded, new Set());
    keyOwners.get(folded).add(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases || [])) {
  const owners = keyOwners.get(String(key).toLowerCase());
  assert.deepEqual([...owners], [slug], 'catalog key is unique: ' + key);
}

// ---- The audit ledger carries exactly one pending row for the new page.
const ledger = JSON.parse(fs.readFileSync(path.join(root, 'data/individual-tool-audit.json'), 'utf8'));
const rows = ledger.tools.filter((row) => row.slug === slug);
assert.equal(rows.length, 1, 'one ledger row');
assert.equal(rows[0].status, 'pending');
assert.equal(ledger.total, ledger.tools.length, 'ledger total matches its rows');

console.log('basin morphometry calculator: all checks passed');
