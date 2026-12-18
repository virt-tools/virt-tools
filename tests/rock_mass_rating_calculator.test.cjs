/* RMR89: the printed Bieniawski table pinned cell by cell, an independent
   model, a seeded sweep, the catalog replay and the page's offline contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'rock-mass-rating-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* rock-mass-rating-calculator-core:start */';
const endMarker = '/* rock-mass-rating-calculator-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|fetch\(|localStorage|navigator\./.test(core), 'the core stays free of DOM and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = RockMassRatingCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.rate(input));
const failure = (input) => {
  try { C.rate(input); } catch (error) { return error.message; }
  return null;
};

// ---- The printed table, cell by cell. A boundary value belongs to the band
// that starts there; the open top band needs strictly more than its bound.
const strengthCells = [
  [0.1, 0], [0.99, 0], [1, 1], [4.99, 1], [5, 2], [24.99, 2], [25, 4], [49.99, 4],
  [50, 7], [99.99, 7], [100, 12], [250, 12], [250.01, 15], [500, 15]
];
for (const [value, rating] of strengthCells) {
  assert.equal(C.strengthRating(value), rating, 'strength ' + value + ' MPa');
}
const rqdCells = [[0, 3], [24.99, 3], [25, 8], [49.99, 8], [50, 13], [74.99, 13], [75, 17], [89.99, 17], [90, 20], [100, 20]];
for (const [value, rating] of rqdCells) {
  assert.equal(C.rqdRating(value), rating, 'RQD ' + value);
}
const spacingCells = [[0.005, 5], [0.059, 5], [0.06, 8], [0.199, 8], [0.2, 10], [0.599, 10], [0.6, 15], [2, 15], [2.01, 20], [10, 20]];
for (const [value, rating] of spacingCells) {
  assert.equal(C.spacingRating(value), rating, 'spacing ' + value);
}
const waterCells = [[0, 15], [0.1, 10], [9.99, 10], [10, 7], [24.99, 7], [25, 4], [125, 4], [125.01, 0], [1000, 0]];
for (const [value, rating] of waterCells) {
  assert.equal(C.waterRating(value), rating, 'inflow ' + value);
}
assert.deepEqual(plain(C.JOINT), { rough: 30, slightly: 25, weathered: 20, slickensided: 10, gouge: 0 }, 'joint condition ratings');
assert.deepEqual(plain(C.ADJUST.tunnel), [0, -2, -5, -10, -12], 'tunnel adjustment');
assert.deepEqual(plain(C.ADJUST.foundation), [0, -2, -7, -15, -25], 'foundation adjustment');
assert.deepEqual(plain(C.ADJUST.slope), [0, -5, -25, -50, -60], 'slope adjustment');

// ---- Class table: 81/61/41/21 open the next class, 20 is the bottom.
assert.equal(C.classify(100).number, 'I');
assert.equal(C.classify(81).number, 'I');
assert.equal(C.classify(80).number, 'II');
assert.equal(C.classify(61).number, 'II');
assert.equal(C.classify(60).number, 'III');
assert.equal(C.classify(41).number, 'III');
assert.equal(C.classify(40).number, 'IV');
assert.equal(C.classify(21).number, 'IV');
assert.equal(C.classify(20).number, 'V');
assert.equal(C.classify(-51).number, 'V', 'a negative total is still class V');
assert.deepEqual(plain(C.classify(66)), { number: 'II', name: 'Good rock', range: '61 to 80' });

// ---- An independent model: interval rows read from the printed table, not the
// page's branch order. A row is [from, to, rating, openTop]; the last row's open
// flag makes its bound strict, and rows are tried from the strongest down.
function pick(value, rows) {
  for (const [from, to, rating, openTop] of rows) {
    if (openTop) {
      if (value > from) return rating;
      continue;
    }
    if (value >= from && value <= to) return rating;
  }
  return null;
}
const STRENGTH_ROWS = [
  [250, Infinity, 15, true], [100, 250, 12], [50, 100, 7], [25, 50, 4], [5, 25, 2], [1, 5, 1], [0, 1, 0]
];
const RQD_ROWS = [[90, 100, 20], [75, 90, 17], [50, 75, 13], [25, 50, 8], [0, 25, 3]];
const SPACING_ROWS = [
  [2, Infinity, 20, true], [0.6, 2, 15], [0.2, 0.6, 10], [0.06, 0.2, 8], [0, 0.06, 5]
];
function waterModel(q) {
  if (q === 0) return 15;
  if (q >= 25 && q <= 125) return 4;
  if (q > 125) return 0;
  if (q < 10) return 10;
  return 7;
}
function classModel(total) {
  const rows = [[81, 'I', 'Very good rock', '81 to 100'], [61, 'II', 'Good rock', '61 to 80'],
    [41, 'III', 'Fair rock', '41 to 60'], [21, 'IV', 'Poor rock', '21 to 40'], [-Infinity, 'V', 'Very poor rock', '20 or less']];
  for (const [floor, number, name, range] of rows) {
    if (total >= floor) return { number, name, range };
  }
  return null;
}
function model(input) {
  const ucs = Number(input.ucs);
  const rqd = Number(input.rqd);
  const spacing = Number(input.spacing);
  const water = Number(input.water);
  const strength = pick(ucs, STRENGTH_ROWS);
  const rqdScore = pick(rqd, RQD_ROWS);
  const spacingScore = pick(spacing, SPACING_ROWS);
  const jointScore = C.JOINT[input.joint];
  const waterScore = waterModel(water);
  const basic = strength + rqdScore + spacingScore + jointScore + waterScore;
  const adjustment = C.ADJUST[input.application][Number(input.orientation)];
  const total = basic + adjustment;
  const category = classModel(total);
  const edges = [21, 41, 61, 81];
  const gap = Math.min(...edges.map((edge) => Math.abs(total - edge)));
  return {
    strength, rqdScore, spacingScore, jointScore, waterScore, basic, adjustment, total,
    classNumber: category.number, className: category.name, classRange: category.range,
    nearBoundary: gap <= 2
  };
}

// ---- Seeded sweep: the page and the model must agree on every field.
let seed = 20261218;
function random() {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
}
const joints = ['rough', 'slightly', 'weathered', 'slickensided', 'gouge'];
const applications = ['tunnel', 'foundation', 'slope'];
const round2 = (value) => Math.round(value * 100) / 100;
const round3 = (value) => Math.round(value * 1000) / 1000;
let compared = 0;
for (let trial = 0; trial < 600; trial += 1) {
  const ucs = Math.max(0.1, round2(0.1 + random() * 499.9));
  const rqd = round2(random() * 100);
  const spacing = Math.max(0.005, round3(random() * 9.995));
  const water = round2(random() * 400);
  const input = {
    ucs: String(ucs), rqd: String(rqd), spacing: String(spacing), water: String(water),
    joint: joints[Math.floor(random() * joints.length)],
    application: applications[Math.floor(random() * applications.length)],
    orientation: String(Math.floor(random() * 5))
  };
  let result;
  try {
    result = run(input);
  } catch (error) {
    assert.fail('trial ' + trial + ' threw: ' + error.message + ' ' + JSON.stringify(input));
  }
  const want = model(input);
  for (const key of ['strength', 'rqdScore', 'spacingScore', 'jointScore', 'waterScore', 'basic',
    'adjustment', 'total', 'classNumber', 'className', 'classRange', 'nearBoundary']) {
    assert.deepEqual(result[key], want[key], key + ' in trial ' + trial + ' ' + JSON.stringify(input));
  }
  compared += 1;
}
assert.ok(compared === 600, 'the sweep compared every trial');

// ---- The worked example and the identities the classification must satisfy.
const example = run({ ucs: '80', rqd: '85', spacing: '0.8', water: '12', joint: 'slightly', application: 'tunnel', orientation: '2' });
assert.equal(example.strength, 7);
assert.equal(example.rqdScore, 17);
assert.equal(example.spacingScore, 15);
assert.equal(example.jointScore, 25);
assert.equal(example.waterScore, 7);
assert.equal(example.basic, 71);
assert.equal(example.adjustment, -5);
assert.equal(example.total, 66);
assert.equal(example.classNumber, 'II');
assert.equal(example.className, 'Good rock');
assert.equal(example.orientationLabel, 'fair');
assert.equal(run({ ucs: '300', rqd: '95', spacing: '3', water: '0', joint: 'rough', application: 'tunnel', orientation: '0' }).total, 100, 'a perfect mass scores 100');
for (let trial = 0; trial < 120; trial += 1) {
  const input = {
    ucs: String(Math.max(0.1, round2(random() * 500))), rqd: String(round2(random() * 100)),
    spacing: String(Math.max(0.005, round3(random() * 10))), water: String(round2(random() * 200)),
    joint: joints[Math.floor(random() * 5)], application: applications[Math.floor(random() * 3)],
    orientation: String(Math.floor(random() * 5))
  };
  const result = run(input);
  assert.ok(result.basic >= 0 && result.basic <= 100, 'the five parameters stay inside 0 to 100');
  assert.equal(result.total, result.basic + result.adjustment, 'the total is the basic rating plus the deduction');
  assert.ok(result.strength + result.rqdScore + result.spacingScore + result.jointScore + result.waterScore === result.basic);
  assert.equal(result.classNumber, classModel(result.total).number, 'the class follows the total');
  const favourable = run(Object.assign({}, input, { orientation: '0' })).total;
  assert.ok(result.total <= favourable, 'an adverse orientation never raises the rating');
}

// ---- Catalog replay: every case in the shipped record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(entry.category, 'Civil & Geotechnical Engineering', 'category');
assert.equal(entry.subcategory, 'Analysis & validation', 'subcategory');
assert.equal(entry.risk, 'moderate', 'risk');
assert.equal(entry.maturity, 'draft', 'maturity');
assert.equal(entry.listed, true, 'listed');
assert.ok(entry.method.length > 1200, 'the method explains the rating table');
assert.equal(entry.sources.length, 2, 'two sources');
assert.deepEqual(entry.sources.map((source) => source.url), [
  'https://tu-freiberg.de/sites/default/files/2023-11/10_Rock_mass_classification_systems_5_0.pdf',
  'https://en.wikipedia.org/wiki/Rock_mass_rating'
], 'the sources are the rating table and the class table');
assert.equal(entry.testCases.length, 35, 'all catalog cases shipped');
const kinds = (kind) => entry.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(kinds('golden'), 10, 'golden cases');
assert.equal(kinds('boundary'), 13, 'boundary cases');
assert.equal(kinds('validation'), 12, 'validation cases');
for (const testCase of entry.testCases) {
  if (testCase.expected.expectedError) {
    assert.equal(failure(testCase.input), testCase.expected.expectedError, testCase.name);
    continue;
  }
  const result = run(testCase.input);
  for (const [key, value] of Object.entries(testCase.expected)) {
    assert.deepEqual(result[key], value, testCase.name + ' ' + key);
  }
}

// ---- Uniqueness: no other record claims this slug, name, alias or capability.
const keyOwners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!keyOwners.has(folded)) keyOwners.set(folded, new Set());
    keyOwners.get(folded).add(tool.slug);
  }
}
for (const key of [entry.slug, entry.name].concat(entry.aliases)) {
  assert.deepEqual(Array.from(keyOwners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'aliases are internally unique');
assert.equal(new Set(entry.tags).size, entry.tags.length, 'tags are internally unique');
for (const tag of ['civil-&-geotechnical-engineering', 'analysis-validation', 'rmr', 'bieniawski']) {
  assert.ok(entry.tags.includes(tag), 'new tag present: ' + tag);
}
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const haystack = [tool.slug, tool.name, tool.description, (tool.aliases || []).join(' ')]
    .join(' ').toLowerCase();
  assert.ok(!/\brmr\b|rock mass rating|rock-mass rating|bieniawski|geomechanics classification/.test(haystack),
    'no duplicate capability: ' + tool.slug);
}

// ---- The page stays self-contained, offline and keyboard accessible.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'page must not use the network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'page must not load remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'page must not load remote styles');
assert.ok(!/https?:\/\/(?!www\.w3\.org\/)/.test(html), 'page must not link off-site');
assert.ok(html.includes('<form id="rmr-form"'), 'form missing');
assert.ok(html.includes('<div id="site-header"></div>'), 'shared header hook missing');
assert.ok(html.includes('aria-live="polite"'), 'result region must be announced');
assert.ok(html.includes('role="alert"'), 'error region must be announced');
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'page must not use inline event handlers');
assert.ok(!/type="hidden"/i.test(html), 'no hidden inputs');
assert.equal((html.match(/<button /g) || []).length, 3, 'one action, one example and one clear button');
assert.ok(!/autocomplete="on"/.test(html), 'inputs are not autocompleted');
for (const id of ['ucs', 'rqd', 'spacing', 'water', 'joint', 'application', 'orientation']) {
  assert.ok(html.includes('id="' + id + '"'), 'control ' + id + ' missing');
  assert.ok(new RegExp('<label[^>]+for="' + id + '"').test(html), 'label for ' + id + ' missing');
}
for (const id of ['joint', 'application', 'orientation']) {
  assert.ok(new RegExp('<select id="' + id + '"').test(html), 'select ' + id + ' missing');
}
const ids = Array.from(html.matchAll(/\sid="([^"]+)"/g), (match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'no duplicate ids');

console.log('rock mass rating: ' + entry.testCases.length + ' catalog cases, '
  + compared + ' ratings compared with an independent model, 12 refusals and the offline contract pass');
