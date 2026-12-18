/* Furnace temperature rise: the sensible-heat airflow arithmetic against the
   published field procedure, the rating-plate bands, the catalog replay and the
   page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'furnace-temperature-rise-check';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* furnace-rise-core:start */';
const endMarker = '/* furnace-rise-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const F = vm.runInThisContext('(function(){\n' + core + '\nreturn Furnace;\n})', { filename: 'furnace-core.js' })();
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const close = (actual, expected, label, tolerance = 1e-9) => {
  assert.ok(Number.isFinite(actual), label + ': not finite');
  assert.ok(Math.abs(actual - expected) <= tolerance,
    label + ': expected ' + expected + ', got ' + actual);
};

// ---- Independent oracle: the sensible-heat balance and the standard-atmosphere
// pressure ratio, written from the published definitions rather than the page.
const pressureRatio = (feet) => {
  const metres = feet * 0.3048;
  return Math.pow(1 - 0.0000225577 * metres, 5.25588);
};
const oracle = (supply, ret, output, low, high, feet) => {
  const rise = supply - ret;
  const factor = pressureRatio(feet);
  const constant = 1.08 * factor;
  return {
    rise,
    factor,
    constant,
    cfm: output / (constant * rise),
    cfmAtMinRise: output / (constant * low),
    cfmAtMaxRise: output / (constant * high),
    band: rise < low ? 'Below range' : (rise > high ? 'Above range' : 'Within range'),
  };
};
const input = (supply, ret, output, low, high, feet) => ({
  supplyF: supply, returnF: ret, outputBtu: output, riseMinF: low, riseMaxF: high, elevationFt: feet,
});

function makeRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
const random = makeRandom(20261215);
for (let index = 0; index < 300; index += 1) {
  const ret = 40 + random() * 60;
  const supply = Math.min(180, ret + 5 + random() * 110);
  const output = 10000 + random() * 190000;
  const low = 10 + random() * 40;
  const high = low + 5 + random() * 50;
  const feet = random() * 10000;
  const result = F.analyze(input(supply, ret, output, low, high, feet));
  const expected = oracle(supply, ret, output, low, high, feet);
  close(result.riseF, Math.round(expected.rise * 10) / 10, 'rise', 1e-9);
  close(result.cfm, Math.round(expected.cfm * 10) / 10, 'airflow', 1e-6);
  close(result.cfmAtMinRise, Math.round(expected.cfmAtMinRise * 10) / 10, 'airflow at the low limit', 1e-6);
  close(result.cfmAtMaxRise, Math.round(expected.cfmAtMaxRise * 10) / 10, 'airflow at the high limit', 1e-6);
  close(result.sensibleConstant, Math.round(expected.constant * 1000) / 1000, 'sensible constant', 1e-9);
  assert.equal(result.band, expected.band, 'band');
  // The window runs from the low limit (most air) to the high limit (least air).
  assert.ok(result.cfmAtMinRise >= result.cfmAtMaxRise, 'the low limit carries more air than the high limit');
  // Output and airflow are proportional at a fixed rise.
  const doubled = F.analyze(input(supply, ret, output * 2, low, high, feet));
  close(doubled.cfm, result.cfm * 2, 'airflow is linear in the output', 0.2);
}

// ---- The published field example: 60,000 BTU/h output over a 60 F rise.
const field = F.analyze(input(130, 70, 60000, 35, 65, 0));
close(field.cfm, Math.round((60000 / (1.08 * 60)) * 10) / 10, 'the field procedure gives 926 cfm', 1e-9);
assert.ok(Math.round(field.cfm) === 926, 'the published example rounds to 926 cfm');
assert.equal(field.band, 'Within range');
assert.equal(field.densityFactor, 1, 'the sea-level density factor is one');
assert.equal(field.sensibleConstant, 1.08, 'the sea-level constant is 1.08');
assert.equal(F.analyze(input(130, 70, 60000, 35, 65, 0)).midpointF, 50, 'the range midpoint is reported');

// ---- Altitude thins the air, so the airflow rises for the same heat.
const sea = F.analyze(input(125, 65, 76800, 30, 60, 0));
const thin = F.analyze(input(125, 65, 76800, 30, 60, 5280));
assert.ok(thin.densityFactor < 0.83 && thin.densityFactor > 0.82, 'the 5,280 ft factor is about 0.823');
assert.ok(Math.abs(thin.sensibleConstant - 0.889) < 0.001, 'the constant falls to about 0.889 at 5,280 ft');
assert.ok(thin.cfm > sea.cfm * 1.2, 'thinner air needs more cubic feet for the same heat');
close(thin.cfm / sea.cfm, 1 / pressureRatio(5280), 'the airflow scales with the inverse pressure ratio', 1e-3);
assert.equal(F.analyze(input(120, 60, 10000, 10, 100, 10000)).densityFactor, 0.688,
  'the factor at 10,000 ft is about 0.688');

// ---- The bands are inclusive at both limits.
assert.equal(F.bandFor(35, 35, 65), 'Within range');
assert.equal(F.bandFor(65, 35, 65), 'Within range');
assert.equal(F.bandFor(34.9, 35, 65), 'Below range');
assert.equal(F.bandFor(65.1, 35, 65), 'Above range');
assert.equal(F.analyze(input(105, 70, 60000, 35, 65, 0)).band, 'Within range');
assert.equal(F.analyze(input(135.1, 70, 60000, 35, 65, 0)).band, 'Above range');

// ---- A rise above the range is less air than the range allows, and below it more.
const starved = F.analyze(input(150, 70, 60000, 35, 65, 0));
assert.equal(starved.band, 'Above range');
assert.ok(starved.cfm < starved.cfmAtMaxRise, 'fewer cfm than the high limit allows');
const flooded = F.analyze(input(100, 75, 60000, 35, 65, 0));
assert.equal(flooded.band, 'Below range');
assert.ok(flooded.cfm > flooded.cfmAtMinRise, 'more cfm than the low limit allows');

// ---- Boundaries of the accepted inputs and their messages.
assert.equal(F.analyze(input(180, 60, 60000, 35, 65, 10000)).riseF, 120, 'a 120 F rise is accepted');
assert.throws(() => F.analyze(input(40, 40, 60000, 35, 65, 0)),
  /The supply air must be at least 5 F warmer than the return air\./);
assert.throws(() => F.analyze(input(180, 59, 60000, 35, 65, 0)),
  /The temperature rise is above 120 F; recheck the supply and return readings\./);
assert.throws(() => F.analyze(input(181, 70, 60000, 35, 65, 0)),
  /Enter a supply air temperature between 40 and 180 F\./);
assert.throws(() => F.analyze(input(130, 121, 60000, 35, 65, 0)),
  /Enter a return air temperature between 40 and 120 F\./);
assert.throws(() => F.analyze(input(130, 70, 500000.1, 35, 65, 0)),
  /Enter the heating output between 10,000 and 500,000 BTU\/h\./);
assert.throws(() => F.analyze(input(130, 70, 60000, 65, 65, 0)),
  /The rated rise maximum must be above the minimum\./);
assert.throws(() => F.analyze(input(130, 70, 60000, 35, 101, 0)),
  /Enter a rated rise limit between 10 and 100 F\./);
assert.throws(() => F.analyze(input(130, 70, 60000, 35, 65, 10010)),
  /Enter an elevation between 0 and 10,000 ft\./);
assert.throws(() => F.analyze({ supplyF: null, returnF: 70, outputBtu: 60000, riseMinF: 35, riseMaxF: 65, elevationFt: 0 }),
  /Enter a supply air temperature between 40 and 180 F\./);

// ---- Catalog metadata.
assert.equal(record.name, 'Furnace Temperature-Rise Check', 'name');
assert.equal(record.category, 'Home Systems', 'Home Systems category');
assert.equal(record.subcategory, 'Analysis & validation', 'analysis subcategory');
assert.equal(record.risk, 'moderate', 'risk is moderate: a wrong reading can mislead a service call');
assert.equal(record.maturity, 'draft', 'maturity is draft like the other new pages');
assert.equal(record.reviewedAt, null, 'not yet reviewed');
assert.ok(record.description.length > 100, 'description states the inputs and outputs');
for (const word of ['temperature rise', 'rating plate', 'airflow']) {
  assert.ok(record.description.includes(word), 'description mentions ' + word);
}
assert.equal(record.sources.length, 2, 'two sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 80, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url.includes('achrnews.com/articles/95758')),
  'the field airflow procedure source');
assert.ok(record.sources.some((source) => source.url.includes('livingcompendium.cive.uvic.ca')),
  'the heat pump retrofit guide source');
assert.ok(/1\.08/.test(record.method), 'method states the sensible-heat constant');
assert.ok(/926 CFM/.test(record.method), 'method states the published worked example');
assert.ok(/0\.823/.test(record.method), 'method states the altitude factor');
assert.ok(record.method.length > 600, 'the method explains the formulas and limits');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
for (const alias of ['Furnace Temperature Rise Calculator', 'Furnace Airflow Calculator', 'Furnace CFM Calculator']) {
  assert.ok(record.aliases.includes(alias), 'alias present: ' + alias);
}
assert.equal(catalog.tools.length, 3058, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2796, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Home Systems').length, 79, 'Home Systems count');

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
  const run = () => F.analyze(values);
  if (testCase.kind === 'validation') {
    assert.throws(run, (error) => error.message === testCase.expectedError, testCase.name);
    replayed += 1;
    continue;
  }
  const result = run();
  for (const [fieldName, expected] of Object.entries(testCase.expected)) {
    if (fieldName === 'band') {
      assert.equal(result.band, expected, testCase.name + ' band');
    } else {
      close(result[fieldName], expected, testCase.name + ' ' + fieldName, 5e-6);
    }
    replayed += 1;
  }
}
assert.ok(cases >= 15, 'the catalog carries at least fifteen cases');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 12, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
for (const id of ['supply', 'return', 'output', 'risemin', 'risemax', 'elevation']) {
  assert.ok(html.includes('<label for="' + id + '"'), 'control is labelled: ' + id);
}
assert.ok(/aria-describedby="supply-hint"/.test(html), 'the supply field explains where to read it');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/@media \(max-width:460px\)/.test(html), 'the layout collapses on narrow screens');
assert.ok(/overflow-wrap:anywhere/.test(html), 'long values wrap');
assert.ok(/name="vt:guidance"/.test(html), 'the page carries its own guidance');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import|<link[^>]+href="(?!\/assets\/style\.css)/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(!/\son[a-z]+="/i.test(html), 'no inline event handlers');

console.log('furnace temperature rise: 300 seeded readings against the sensible-heat oracle, the published '
  + '926 cfm example, the rating-plate bands and ' + replayed + ' catalog fields across ' + cases
  + ' cases replayed; page contract passes');
