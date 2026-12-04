/* Vapor pressure deficit: the FAO-56 saturation curve and dew-point
   inversion over 300 seeded readings, the greenhouse reading bands, the
   catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'vapor-pressure-deficit-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* vpd-core:start */';
const endMarker = '/* vpd-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const V = vm.runInThisContext('(function(){\n' + core + '\nreturn VPD;\n})', { filename: 'vpd-core.js' })();
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const close = (actual, expected, label, tolerance = 1e-9) => {
  assert.ok(Number.isFinite(actual), label + ': not finite');
  assert.ok(Math.abs(actual - expected) <= tolerance,
    label + ': expected ' + expected + ', got ' + actual);
};

// ---- Independent oracle: FAO-56 Eq. 11 and its inverse, written without the
// page's band or range constants.
const oracleEs = (t) => 0.6108 * Math.exp(17.27 * t / (t + 237.3));
const oracleDew = (e) => {
  const ln = Math.log(e / 0.6108);
  return 237.3 * ln / (17.27 - ln);
};
const input = (temp, unit, rh, offset) => ({ temp, unit, rh, offset });

function makeRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
const random = makeRandom(20261202);
for (let index = 0; index < 300; index += 1) {
  const unit = random() < 0.5 ? 'C' : 'F';
  const temp = unit === 'C' ? -40 + random() * 100 : -40 + random() * 180;
  const rh = 1 + random() * 99;
  const offset = -15 + random() * 30;
  const result = V.analyze(input(temp, unit, rh, offset));
  const tempC = unit === 'F' ? (temp - 32) * 5 / 9 : temp;
  const offsetC = unit === 'F' ? offset * 5 / 9 : offset;
  const leafC = tempC + offsetC;
  const esLeaf = oracleEs(leafC);
  const esAir = oracleEs(tempC);
  const ea = (rh / 100) * esAir;
  close(result.esLeafKpa, esLeaf, 'saturation at the leaf', 1e-9);
  close(result.airVpdKpa, esAir - ea, 'air VPD', 1e-9);
  close(result.vpdKpa, esLeaf - ea, 'leaf VPD', 1e-9);
  close(result.eaKpa, ea, 'actual vapour pressure', 1e-12);
  close(result.dewPointC, oracleDew(ea), 'dew point', 1e-8);
  close(result.leafC, leafC, 'leaf temperature', 1e-9);
  // The leaf reading is the air reading once the leaf sits at air temperature.
  close(result.airVpdKpa + (esLeaf - esAir), result.vpdKpa, 'VPD splits into air plus leaf lift', 1e-9);
}
// With no offset the two readings coincide; a warmer leaf always raises VPD.
const noOffset = V.analyze(input(23, 'C', 60, 0));
close(noOffset.vpdKpa, noOffset.airVpdKpa, 'zero offset gives the air VPD', 1e-12);
assert.ok(V.analyze(input(23, 'C', 60, 2)).vpdKpa > noOffset.vpdKpa, 'a warmer leaf raises VPD');
assert.ok(V.analyze(input(23, 'C', 60, -2)).vpdKpa < noOffset.vpdKpa, 'a cooler leaf lowers VPD');

// ---- The published equation against the FAO-56 worked values.
close(V.saturationKpa(25), 3.168, 'FAO-56 Table 2.3: e(25 C)', 0.001);
close(V.saturationKpa(15), 1.705, 'FAO-56 Table 2.3: e(15 C)', 0.001);
close(V.saturationKpa(24.5), 3.075, 'FAO-56 worked example e(24.5 C)', 0.001);
close(V.analyze(input(20, 'C', 100, 0)).dewPointC, 20, 'saturated air has its dew point at the air temperature', 1e-6);
close(V.analyze(input(20, 'C', 100, 0)).vpdKpa, 0, 'saturated air has no deficit', 1e-12);

// ---- Bands: zero and the range edges, inclusive where stated.
assert.equal(V.bandFor(0), 'Saturated');
assert.equal(V.bandFor(-0.5), 'Saturated');
assert.equal(V.bandFor(0.0001), 'Very humid');
assert.equal(V.bandFor(0.3999), 'Very humid');
assert.equal(V.bandFor(0.4), 'Propagation range');
assert.equal(V.bandFor(0.7999), 'Propagation range');
assert.equal(V.bandFor(0.8), 'Vegetative range');
assert.equal(V.bandFor(1.1999), 'Vegetative range');
assert.equal(V.bandFor(1.2), 'Flower and fruit range');
assert.equal(V.bandFor(1.6), 'Flower and fruit range');
assert.equal(V.bandFor(1.6001), 'Very dry');
assert.equal(noOffset.band, 'Vegetative range');

// ---- Accepted range edges and refusals.
assert.ok(Number.isFinite(V.analyze(input(-40, 'C', 1, -15)).vpdKpa));
assert.ok(Number.isFinite(V.analyze(input(60, 'C', 100, 15)).vpdKpa));
assert.ok(Number.isFinite(V.analyze(input(140, 'F', 50, 0)).vpdKpa));
assert.ok(Number.isFinite(V.analyze(input(-40, 'F', 50, 0)).vpdKpa));
assert.throws(() => V.analyze(input(61, 'C', 65, 0)),
  /Enter an air temperature between -40 and 60 C \(-40 and 140 F\)\./);
assert.throws(() => V.analyze(input(-41, 'C', 65, 0)),
  /Enter an air temperature between -40 and 60 C \(-40 and 140 F\)\./);
assert.throws(() => V.analyze(input(141, 'F', 65, 0)),
  /Enter an air temperature between -40 and 60 C \(-40 and 140 F\)\./);
assert.throws(() => V.analyze(input(24, 'C', 0, 0)), /Enter a relative humidity between 1 and 100%\./);
assert.throws(() => V.analyze(input(24, 'C', 101, 0)), /Enter a relative humidity between 1 and 100%\./);
assert.throws(() => V.analyze(input(24, 'C', 65, 16)), /Enter a leaf offset between -15 and 15 degrees\./);
assert.throws(() => V.analyze(input(24, 'C', 65, -16)), /Enter a leaf offset between -15 and 15 degrees\./);
assert.throws(() => V.analyze(input('warm', 'C', 65, 0)),
  /Enter an air temperature between -40 and 60 C \(-40 and 140 F\)\./);
assert.throws(() => V.analyze(input('', 'C', 65, 0)),
  /Enter an air temperature between -40 and 60 C \(-40 and 140 F\)\./);

// ---- Catalog metadata.
assert.equal(record.name, 'Vapor Pressure Deficit Calculator', 'name');
assert.equal(record.category, 'Environment', 'Environment category');
assert.equal(record.subcategory, 'Estimation & calculation', 'calculation subcategory');
assert.equal(record.risk, 'low', 'risk is low: horticultural guidance only');
assert.equal(record.maturity, 'draft', 'maturity is draft like the other new pages');
assert.equal(record.reviewedAt, null, 'not yet reviewed');
assert.ok(record.description.length > 100, 'description states the inputs and outputs');
for (const word of ['vapor pressure deficit', 'kPa', 'leaf']) {
  assert.ok(record.description.includes(word), 'description mentions ' + word);
}
assert.equal(record.sources.length, 3, 'three sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 80, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url.includes('fao.org/4/x0490e')),
  'the FAO-56 saturation equation source');
assert.ok(record.sources.some((source) => source.url.includes('canr.msu.edu')),
  'the extension VPD guidance source');
assert.ok(record.sources.some((source) => source.url.includes('ars.usda.gov')),
  'the USDA review source');
assert.ok(/0\.6108 exp\[17\.27 T \/ \(T \+ 237\.3\)\]/.test(record.method), 'method states the FAO-56 equation');
assert.ok(/0\.4 to 0\.8 kPa/.test(record.method), 'method states the propagation band');
assert.ok(record.method.length > 600, 'the method explains the formulas and limits');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
for (const alias of ['VPD Calculator', 'Leaf VPD Calculator', 'Greenhouse VPD Calculator']) {
  assert.ok(record.aliases.includes(alias), 'alias present: ' + alias);
}
assert.equal(catalog.tools.length, 2698, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2437, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Environment').length, 65, 'Environment count');

// ---- Slug, name and aliases are unique across every record.
const owners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!owners.has(folded)) owners.set(folded, new Set());
    owners.get(folded).add(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases)) {
  assert.deepEqual(Array.from(owners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}

// ---- Replay every catalog test case.
let replayed = 0;
let cases = 0;
for (const testCase of record.testCases) {
  cases += 1;
  const values = testCase.input;
  const run = () => V.analyze(values);
  if (testCase.kind === 'validation') {
    assert.throws(run, (error) => error.message === testCase.expectedError, testCase.name);
    replayed += 1;
    continue;
  }
  const result = run();
  for (const [field, expected] of Object.entries(testCase.expected)) {
    if (field === 'band') {
      assert.equal(result.band, expected, testCase.name + ' band');
    } else {
      close(result[field], expected, testCase.name + ' ' + field, 5e-6);
    }
    replayed += 1;
  }
}
assert.ok(cases >= 12, 'the catalog carries at least twelve cases');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 10, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
for (const id of ['temp', 'unit', 'rh', 'offset']) {
  assert.ok(html.includes('<label for="' + id + '"'), 'control is labelled: ' + id);
}
assert.ok(/aria-describedby="offset-hint"/.test(html), 'the leaf offset field explains the sign');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/@media \(max-width:460px\)/.test(html), 'the layout collapses on narrow screens');
assert.ok(/overflow-wrap:anywhere/.test(html), 'long values wrap');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import|<link[^>]+href="(?!\/assets\/style\.css)/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(!/\son[a-z]+="/i.test(html), 'no inline event handlers');

console.log('vapor pressure deficit: the FAO-56 curve and dew-point inversion over 300 seeded readings, '
  + 'the reading bands and ' + replayed + ' catalog fields across ' + cases + ' cases replayed; page contract passes');
