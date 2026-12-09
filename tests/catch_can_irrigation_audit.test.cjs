/* Catch-can irrigation audit: the precipitation-rate and low-quarter
   uniformity arithmetic against the published audit formulas, the unit
   conversions, the catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'catch-can-irrigation-audit';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* catch-can-core:start */';
const endMarker = '/* catch-can-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn CatchCan;\n})', { filename: 'catch-can-core.js' })();
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const close = (actual, expected, label, tolerance = 1e-4) => {
  assert.ok(Number.isFinite(actual), label + ': not finite');
  assert.ok(Math.abs(actual - expected) <= tolerance,
    label + ': expected ' + expected + ', got ' + actual);
};

// ---- Geometry: the mouth is a circle, and the area conversions tie back to
// the published 1 in2 = 6.4516 cm2.
close(C.canAreaCm2(25.4), Math.PI * 1.27 * 1.27, 'one-inch can area in cm2', 1e-9);
const fourInch = C.canAreaCm2(4.5 * 25.4);
close(fourInch, 102.6083, 'a 4.5 in can is about 15.9 in2', 0.02);
close(fourInch / 6.4516, Math.PI * 2.25 * 2.25, 'the in2 conversion', 1e-9);

// ---- Volume parsing and unit handling.
assert.deepEqual(C.parseVolumes('10, 20\n30;40', 'ml'), [10, 20, 30, 40], 'separators and whitespace');
assert.deepEqual(C.parseVolumes(' 5 , 6 ,7\n8 ', 'ml'), [5, 6, 7, 8], 'stray spaces are tolerated');
close(C.parseVolumes('1, 1, 1, 1', 'floz')[0], 29.5735295625, 'one US fluid ounce in millilitres', 1e-9);
close(C.parseVolumes('2, 2, 2, 2', 'floz')[1], 59.147059125, 'two fluid ounces', 1e-9);
assert.throws(() => C.parseVolumes('', 'ml'), /Enter the volume from each catch can/);
assert.throws(() => C.parseVolumes('10, 20, 30', 'ml'), /at least four catch-can readings/);
assert.throws(() => C.parseVolumes('10, x, 30, 40', 'ml'), /'x' is not a volume/);
assert.throws(() => C.parseVolumes('10, -1, 30, 40', 'ml'), /'-1' is not a volume/);
assert.throws(() => C.parseVolumes('10, 1e3, 30, 40', 'ml'), /not a volume/);

// ---- The published Irrigation Association precipitation-rate form, written
// independently in imperial units: PR = 3.66 x mL / (minutes x in2).
const imperial = (volumesMl, diameterMm, minutes) => {
  const areaIn2 = Math.PI * Math.pow(diameterMm / 2 / 25.4, 2);
  const mean = volumesMl.reduce((a, b) => a + b, 0) / volumesMl.length;
  return 3.66 * mean / (minutes * areaIn2);
};
function makeRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
const random = makeRandom(20261202);
for (let index = 0; index < 300; index += 1) {
  const cans = 4 + Math.floor(random() * 29);
  const volumes = Array.from({ length: cans }, () => Math.round(random() * 1200) / 10);
  const diameterMm = 50 + random() * 200;
  const minutes = 1 + random() * 60;
  const result = C.audit({ volumes, diameterMm, minutes, targetMm: 12.7, type: 'rotor' });
  const expected = imperial(volumes, diameterMm, minutes);
  // 3.66 is the published rounding of 3.6618, so allow 0.1% between the forms.
  assert.ok(Math.abs(result.prInH - expected) / expected < 0.001,
    'precipitation rate agrees with the published form: ' + result.prInH + ' vs ' + expected);
  assert.ok(result.du >= 0 && result.du <= 1, 'DU stays within 0 and 1');
  close(result.prMmH / result.prInH, 25.4, 'the mm/h and in/h rates are the same rate', 1e-9);
  close(result.meanDepthIn * 60 / minutes, result.prInH, 'depth over time equals the rate', 1e-9);
}

// ---- The low quarter is ceil(n/4) cans after sorting, so a 24-can test uses
// the six driest cans.
const quarterCount = (result) => result.quarterCans;
assert.equal(quarterCount(C.audit({ volumes: [1, 2, 3, 4], diameterMm: 100, minutes: 10, targetMm: 10, type: 'rotor' })), 1);
assert.equal(quarterCount(C.audit({ volumes: [1, 2, 3, 4, 5], diameterMm: 100, minutes: 10, targetMm: 10, type: 'rotor' })), 2);
assert.equal(quarterCount(C.audit({ volumes: Array(24).fill(5), diameterMm: 100, minutes: 10, targetMm: 10, type: 'rotor' })), 6);
assert.equal(quarterCount(C.audit({ volumes: Array(25).fill(5), diameterMm: 100, minutes: 10, targetMm: 10, type: 'rotor' })), 7);

// ---- Uniformity and the run time multiplier.
const even = C.audit({ volumes: [40, 40, 40, 40], diameterMm: 100, minutes: 20, targetMm: 10, type: 'rotor' });
close(even.du, 1, 'an even pattern is perfectly uniform', 1e-12);
close(even.rtm, 1, 'perfect uniformity needs no multiplier', 1e-12);
const uneven = C.audit({ volumes: [10, 20, 30, 40], diameterMm: 100, minutes: 10, targetMm: 10, type: 'rotor' });
close(uneven.du, 0.4, 'four cans take the driest one', 1e-12);
close(uneven.rtm, 1 / (0.4 + 0.6 * 0.4), 'the multiplier is 1 / (0.4 + 0.6 DU)', 1e-12);
close(uneven.adjustedMin, uneven.runtimeMin * uneven.rtm, 'the adjusted run time applies the multiplier', 1e-9);
assert.ok(uneven.rtm > 1 && uneven.rtm < 2.5, 'the multiplier stays in a practical band');
const dry = C.audit({ volumes: [0, 0, 0, 0], diameterMm: 100, minutes: 10, targetMm: 10, type: 'rotor' });
assert.equal(dry.rtm, null, 'no catch means no multiplier');
assert.equal(dry.runtimeMin, null, 'no catch means no run time');
assert.equal(dry.prMmH, 0, 'no catch means no rate');

// ---- Ratings follow the two published threshold tables.
assert.equal(C.ratingFor(0.81, 'rotor'), 'Excellent');
assert.equal(C.ratingFor(0.80, 'rotor'), 'Excellent');
assert.equal(C.ratingFor(0.66, 'rotor'), 'Good');
assert.equal(C.ratingFor(0.66, 'spray'), 'Very good');
assert.equal(C.ratingFor(0.56, 'spray'), 'Good');
assert.equal(C.ratingFor(0.52, 'spray'), 'Fair');
assert.equal(C.ratingFor(0.45, 'spray'), 'Poor');
assert.equal(C.ratingFor(0.39, 'spray'), 'Below poor');
assert.equal(C.ratingFor(0.49, 'rotor'), 'Below poor');

// ---- Catalog metadata.
assert.equal(record.name, 'Catch-Can Irrigation Audit Calculator', 'name');
assert.equal(record.category, 'Home & Garden', 'Home & Garden category');
assert.equal(record.subcategory, 'Analysis & validation', 'analysis subcategory');
assert.equal(record.risk, 'low', 'risk stays low: the page only reports measurements');
assert.equal(record.maturity, 'draft', 'maturity is draft like the other new pages');
assert.equal(record.reviewedAt, null, 'not yet reviewed');
assert.ok(record.description.length > 100, 'description states the inputs and outputs');
for (const word of ['precipitation rate', 'uniformity']) {
  assert.ok(record.description.includes(word), 'description mentions ' + word);
}
assert.equal(record.sources.length, 2, 'two sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 80, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url.includes('irrigation.org')), 'Irrigation Association source');
assert.ok(record.sources.some((source) => source.url.includes('pubs.nmsu.edu')), 'NMSU extension source');
assert.ok(/3\.66/.test(record.method), 'method states the published rate constant');
assert.ok(/1 \/ \(0\.4 \+ 0\.6/.test(record.method), 'method states the multiplier formula');
assert.ok(record.method.length > 700, 'the method explains the formulas and limits');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
for (const alias of ['Catch Can Test Calculator', 'Distribution Uniformity Calculator']) {
  assert.ok(record.aliases.includes(alias), 'alias present: ' + alias);
}
assert.equal(catalog.tools.length, 2849, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2588, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Home & Garden').length, 71, 'Home & Garden count');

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
for (const testCase of record.testCases) {
  const input = testCase.input;
  if (testCase.kind === 'validation') {
    const run = () => {
      if (input.volumesText !== undefined) return C.parseVolumes(input.volumesText, input.volumeUnit);
      return C.audit(input);
    };
    assert.throws(run, (error) => error.message === testCase.expectedError, testCase.name);
    replayed += 1;
    continue;
  }
  let auditInput = input;
  if (input.volumesText !== undefined) {
    auditInput = Object.assign({}, input, {
      volumes: C.parseVolumes(input.volumesText, input.volumeUnit)
    });
    delete auditInput.volumesText;
    delete auditInput.volumeUnit;
  }
  const result = C.audit(auditInput);
  for (const [field, expected] of Object.entries(testCase.expected)) {
    if (field === 'rating') {
      assert.equal(result.rating, expected, testCase.name + ' rating');
    } else if (expected === null) {
      assert.equal(result[field], null, testCase.name + ' ' + field);
    } else {
      close(result[field], expected, testCase.name + ' ' + field, 5e-6);
    }
    replayed += 1;
  }
}

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 15, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
for (const label of ['for="head-type"', 'for="diameter"', 'for="minutes"', 'for="volume-unit"',
  'for="target"', 'for="volumes"']) {
  assert.ok(html.includes('<label ' + label), 'control is labelled: ' + label);
}
assert.ok(/aria-label="Can diameter unit"/.test(html) && /aria-label="Target depth unit"/.test(html),
  'the unit selects are labelled');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/@media \(max-width:460px\)/.test(html), 'the layout collapses on narrow screens');
assert.ok(/overflow-wrap:anywhere/.test(html), 'long values wrap');
assert.ok(/autocomplete|spellcheck="false"/.test(html), 'the volumes field does not autocorrect');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import|<link[^>]+href="(?!\/assets\/style\.css)/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(!/\son[a-z]+="/i.test(html), 'no inline event handlers');

console.log('catch-can irrigation audit: published-form agreement over 300 seeded zones, '
  + 'quarter sizing, ratings and ' + replayed + ' catalog fields replayed; page contract passes');
