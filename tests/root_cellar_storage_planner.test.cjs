/* Root cellar storage planner: crate arithmetic, stack columns and floor area
   against an independent oracle, the published storage table, the parse
   contract, the catalog replay and the page contract. The oracle shares no
   page code and keeps its own copy of the figures. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'root-cellar-storage-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* cellar-core:start */';
const endMarker = '/* cellar-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = CellarCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.calculate(input));
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};
const close = (actual, expected, tolerance, label) => {
  assert.ok(Math.abs(actual - expected) <= tolerance, label + ': ' + actual + ' vs ' + expected);
};

// ---- The published storage figures, typed again from Purdue Extension HO-125
// Table 1 and the University of Alaska Fairbanks HGA-00331 grouping. The page
// must carry exactly these numbers.
const PUBLISHED = [
  // key, label, group, temp low, temp high, rh low, rh high, life low, life high, fruit
  ['potatoes', 'Late potatoes', 'cold-moist', 40, 45, 90, 90, 2, 9, false],
  ['carrots', 'Carrots', 'cold-very-moist', 32, 32, 90, 95, 4, 5, false],
  ['beets', 'Beetroot', 'cold-very-moist', 32, 32, 95, 95, 3, 5, false],
  ['apples', 'Apples', 'cold-moist', 30, 40, 90, 90, 3, 8, true],
  ['onions', 'Dry onions', 'cool-dry', 32, 32, 65, 70, 1, 8, false],
  ['garlic', 'Garlic', 'cool-dry', 32, 32, 65, 70, 6, 7, false],
  ['cabbage', 'Late cabbage', 'cold-moist', 32, 32, 90, 95, 3, 4, false],
  ['parsnips', 'Parsnips', 'cold-very-moist', 32, 32, 90, 95, 2, 6, false],
  ['rutabaga', 'Rutabagas', 'cold-very-moist', 32, 32, 90, 95, 2, 4, false],
  ['squash', 'Winter squash', 'warm-dry', 50, 55, 50, 75, 2, 6, false]
];
const KEYS = PUBLISHED.map((row) => row[0]);

assert.equal(C.CROPS.length, PUBLISHED.length, 'ten crops');
for (const [key, label, group, tLo, tHi, rLo, rHi, lLo, lHi, fruit] of PUBLISHED) {
  const crop = C.CROPS.find((item) => item.key === key);
  assert.ok(crop, 'crop present: ' + key);
  assert.equal(crop.label, label, key + ' label');
  assert.equal(crop.group, group, key + ' group');
  assert.deepEqual(plain(crop.temp), [tLo, tHi], key + ' temperature');
  assert.deepEqual(plain(crop.rh), [rLo, rHi], key + ' humidity');
  assert.deepEqual(plain(crop.life), [lLo, lHi], key + ' keeping time');
  assert.equal(crop.fruit, fruit, key + ' fruit flag');
}

// ---- Independent oracle: crates from the weight, columns from the crates and
// the stack height, volume from the crate's own dimensions in metres.
function oracle(input) {
  const capacity = Number(input.capacity);
  const length = Number(input.length) / 1000;
  const width = Number(input.width) / 1000;
  const height = Number(input.height) / 1000;
  const tiers = Number(input.tiers);
  const clearance = Number(input.clearance) / 100;
  let totalKg = 0;
  let crates = 0;
  let columns = 0;
  const groups = new Set();
  const rows = [];
  for (const [key, label, group] of PUBLISHED) {
    const raw = String(input[key] === undefined ? '' : input[key]).trim();
    const mass = raw === '' ? 0 : Number(raw);
    if (!(mass > 0)) continue;
    const cropCrates = Math.ceil(mass / capacity);
    const cropColumns = Math.ceil(cropCrates / tiers);
    totalKg += mass;
    crates += cropCrates;
    columns += cropColumns;
    groups.add(group);
    rows.push([label, mass, cropCrates]);
  }
  if (!rows.length) throw new Error('Enter at least one crop to store.');
  const crateVolume = length * width * height;
  const crateArea = length * width;
  return {
    totalKg: totalKg,
    crates: crates,
    columns: columns,
    stackVolume: crates * crateVolume,
    floorArea: (columns * crateArea) / (1 - clearance),
    groupCount: groups.size,
    rows: rows
  };
}

const BASE = { capacity: '20', length: '600', width: '400', height: '300', tiers: '4', clearance: '35' };
function mix(masses, settings) {
  const input = Object.assign({}, BASE, settings || {});
  for (const key of KEYS) input[key] = masses[key] === undefined ? '' : String(masses[key]);
  return input;
}

// ---- The shipped example and the hand-checked arithmetic.
const shipped = run(mix({ potatoes: 45, carrots: 25, beets: 15, apples: 20, onions: 10 }));
assert.equal(shipped.headline, '115 kg in 8 crates', 'shipped headline');
assert.equal(shipped.crates, 8, 'shipped crates: 3 + 2 + 1 + 1 + 1');
assert.equal(shipped.columns, 5, 'shipped columns');
close(shipped.stackVolume, 8 * 0.6 * 0.4 * 0.3, 1e-12, 'shipped stack volume');
close(shipped.floorArea, (5 * 0.24) / 0.65, 1e-12, 'shipped floor area');
assert.equal(shipped.groupCount, 3, 'shipped groups');
assert.equal(shipped.shortest, 'Dry onions', 'the shortest keeper is the onion at one month');
assert.match(shipped.summary, /^8 crates of 20 kg fill 0\.58 m³/, 'shipped summary opens with the crate count');
assert.match(shipped.summary, /The list spans 3 storage groups\.$/, 'shipped summary names the groups');
assert.equal(shipped.warnings.length, 2, 'the group split and the fruit warning');
assert.match(shipped.warnings[0], /^These crops fall into 3 storage groups: cold and moist; cold and very moist; cool and dry\./,
  'the group warning lists the groups in the order the crops are listed');
assert.match(shipped.warnings[1], /ethylene/, 'the fruit warning names ethylene');

// ---- Sweep sixty mixes through the oracle.
let seed = 20261215;
function next(limit) {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed % limit;
}
const CAPACITIES = ['1', '5', '10', '12.5', '20', '25', '50', '100'];
const SIDES = [['100', '100', '50'], ['300', '200', '150'], ['400', '300', '200'], ['600', '400', '300'], ['1200', '1000', '800']];
const TIERS = ['1', '2', '3', '4', '6', '8', '12'];
const CLEARANCES = ['0', '10', '25', '35', '50', '65', '80'];
let swept = 0;
for (let index = 0; index < 60; index += 1) {
  const masses = {};
  let any = false;
  for (const key of KEYS) {
    const pick = next(5);
    const mass = pick === 0 ? '' : String([0.5, 1, 7, 12.5, 45, 120, 640][next(7)]);
    masses[key] = mass;
    if (mass !== '' && Number(mass) > 0) any = true;
  }
  const side = SIDES[next(SIDES.length)];
  const settings = {
    capacity: CAPACITIES[next(CAPACITIES.length)],
    length: side[0],
    width: side[1],
    height: side[2],
    tiers: TIERS[next(TIERS.length)],
    clearance: CLEARANCES[next(CLEARANCES.length)]
  };
  const input = mix(masses, settings);
  const actual = run(input);
  const expected = oracle(input);
  close(actual.totalKg, expected.totalKg, 1e-9, 'sweep ' + index + ' total');
  assert.equal(actual.crates, expected.crates, 'sweep ' + index + ' crates');
  assert.equal(actual.columns, expected.columns, 'sweep ' + index + ' columns');
  close(actual.stackVolume, expected.stackVolume, 1e-9, 'sweep ' + index + ' volume');
  close(actual.floorArea, expected.floorArea, 1e-9, 'sweep ' + index + ' floor');
  assert.equal(actual.groupCount, expected.groupCount, 'sweep ' + index + ' groups');
  assert.equal(actual.rows.length, expected.rows.length, 'sweep ' + index + ' rows');
  for (let row = 0; row < expected.rows.length; row += 1) {
    assert.equal(actual.rows[row].label, expected.rows[row][0], 'sweep ' + index + ' row label');
    assert.equal(actual.rows[row].crates, expected.rows[row][2], 'sweep ' + index + ' row crates');
    assert.ok(actual.rows[row].crates >= 1, 'a stored crop always needs a crate');
  }
  assert.ok(actual.floorArea >= actual.footprint - 1e-12, 'the floor is never smaller than the crates');
  assert.ok(actual.columns * Number(settings.tiers) >= actual.crates, 'columns hold every crate');
  swept += 1;
}
assert.equal(swept, 60, 'the sweep ran');

// ---- Monotonic and boundary behaviour.
const oneCrate = run(mix({ potatoes: 20 }));
assert.equal(oneCrate.crates, 1, 'a crop of exactly one crate still needs one crate');
assert.match(oneCrate.headline, /^20 kg in 1 crate$/, 'the singular headline');
assert.match(oneCrate.summary, /^1 crate of 20 kg fills /, 'the singular summary verb');
assert.match(oneCrate.summary, /The single crop is in the cold and moist group\.$/, 'the single-crop summary');

const noAisle = run(mix({ potatoes: 100 }, { clearance: '0' }));
close(noAisle.floorArea, noAisle.footprint, 1e-12, 'zero clearance leaves exactly the footprints');
assert.match(noAisle.summary, /with no aisle allowance\./, 'zero clearance is said in words');

const tighter = run(mix({ potatoes: 100 }, { clearance: '10' }));
const wider = run(mix({ potatoes: 100 }, { clearance: '60' }));
assert.ok(wider.floorArea > tighter.floorArea && tighter.floorArea > noAisle.floorArea, 'more aisle allowance needs more floor');

const taller = run(mix({ potatoes: 100 }, { tiers: '8' }));
assert.equal(taller.columns, 1, 'eight high holds five crates in one column');
assert.ok(taller.floorArea < noAisle.floorArea, 'one column needs less floor than two');

const roots = run(mix({ carrots: 60, beets: 40, parsnips: 20 }));
assert.equal(roots.groupCount, 1, 'the roots share one group');
assert.equal(roots.warnings.length, 0, 'one group with no fruit raises nothing');
assert.match(roots.summary, /All 3 crops share the cold and very moist group\.$/, 'the shared group is named');

const fruitOnly = run(mix({ apples: 30 }));
assert.equal(fruitOnly.warnings.length, 0, 'fruit alone raises nothing');

const onionsApples = run(mix({ onions: 10, apples: 10 }));
assert.equal(onionsApples.warnings.length, 2, 'mixed fruit and vegetables raise both warnings');

const allTen = run(mix(Object.fromEntries(KEYS.map((key) => [key, 1]))));
assert.equal(allTen.rows.length, 10, 'ten crops give ten rows');
assert.equal(allTen.groupCount, 4, 'the ten crops span four groups');

// ---- Formatting and parse helpers.
assert.equal(C.fixed1(1.84615), '1.8');
assert.equal(C.fixed2(0.576), '0.58');
assert.equal(C.formatVolume(0.576), '0.58');
assert.equal(C.formatVolume(0.0154), '0.015');
assert.equal(C.formatVolume(0.0005), '0.0005');
assert.equal(C.formatKg(115), '115');
assert.equal(C.formatKg(7.5), '7.5');
assert.equal(C.formatTemp([32, 32]), '32 \u00b0F');
assert.equal(C.formatTemp([40, 45]), '40\u201345 \u00b0F');
assert.equal(C.formatC([32, 32]), '0 \u00b0C');
assert.equal(C.formatC([30, 40]), '-1.1\u20134.4 \u00b0C');
assert.equal(C.formatRh([90, 90]), '90 %');
assert.equal(C.formatRh([90, 95]), '90\u201395 %');
assert.equal(C.formatLife([1, 8]), '1\u20138 months');
assert.equal(C.formatLife([6, 7]), '6\u20137 months');
assert.equal(C.parseMass('', 'Carrots'), 0);
assert.equal(C.parseMass('  ', 'Carrots'), 0);
assert.equal(C.parseMass(' 12.5 ', 'Carrots'), 12.5);
assert.equal(C.parseMass('0', 'Carrots'), 0);
assert.equal(C.parseSetting('20', 'crate capacity', 1, 100, 'kg'), 20);

// ---- Refusals, each by name.
assert.equal(failure(mix({})), 'Enter at least one crop to store.');
assert.equal(failure(mix({ potatoes: '-1' })), 'Late potatoes must be between 0 and 5000 kg.');
assert.equal(failure(mix({ potatoes: '5001' })), 'Late potatoes must be between 0 and 5000 kg.');
assert.equal(failure(mix({ squash: 'lots' })), 'Winter squash must be a number of kilograms, or left blank.');
assert.equal(failure(mix({ carrots: '3 boxes' })), 'Carrots must be a number of kilograms, or left blank.');
assert.equal(failure(mix({ potatoes: 5 }, { capacity: '' })), 'Enter the crate capacity.');
assert.equal(failure(mix({ potatoes: 5 }, { capacity: '0' })), 'The crate capacity must be between 1 and 100 kg.');
assert.equal(failure(mix({ potatoes: 5 }, { length: '99' })), 'The crate length must be between 100 and 1200 mm.');
assert.equal(failure(mix({ potatoes: 5 }, { width: '1300' })), 'The crate width must be between 100 and 1200 mm.');
assert.equal(failure(mix({ potatoes: 5 }, { height: '40' })), 'The crate height must be between 50 and 800 mm.');
assert.equal(failure(mix({ potatoes: 5 }, { tiers: '0' })), 'The stack height must be between 1 and 12 crates.');
assert.equal(failure(mix({ potatoes: 5 }, { tiers: '2.5' })), 'The stack height must be a whole number of crates.');
assert.equal(failure(mix({ potatoes: 5 }, { clearance: '81' })), 'The aisle allowance must be between 0 and 80 %.');
assert.equal(failure(mix({ potatoes: 5 }, { clearance: '-5' })), 'Enter the aisle allowance as a number, in %.');
assert.equal(failure(mix({ potatoes: 5 }, { capacity: 'twenty' })), 'Enter the crate capacity as a number, in kg.');

// ---- Catalog record and replay.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(record.name, 'Root Cellar Storage Planner');
assert.equal(record.category, 'Home & Garden');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.icon, '\u{1F955}');
assert.ok(record.description.length > 120, 'the description says what the tool does');
assert.ok(record.guidance.length > 80 && record.guidance.length < 500, 'guidance stays a banner');
assert.ok(record.method.length > 900, 'the method explains the arithmetic and its limits');
for (const phrase of ['rounded up to whole crates', 'divided by one minus', 'Purdue', 'ethylene', 'no network']) {
  assert.ok(record.method.includes(phrase), 'the method states: ' + phrase);
}
assert.equal(record.sources.length, 2, 'two cited references');
assert.match(record.sources[0].url, /^https:\/\/ag\.purdue\.edu\//, 'the first source is Purdue HO-125');
assert.match(record.sources[1].url, /^https:\/\/uaf\.edu\/ces\//, 'the second source is the UAF root cellar page');
for (const source of record.sources) {
  assert.ok(source.title.length > 60, 'the source title names the reference');
}
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(record.testCases.length, 25, 'catalog case count');
assert.equal(kinds('golden'), 7, 'seven golden cases');
assert.equal(kinds('boundary'), 7, 'seven boundary cases');
assert.equal(kinds('validation'), 11, 'eleven validation cases');

let replayed = 0;
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const actual = run(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (typeof expected === 'string') {
      assert.equal(actual[key], expected, testCase.name + ' ' + key);
      continue;
    }
    close(actual[key], expected, 1e-9 * Math.max(1, Math.abs(expected)), testCase.name + ' ' + key);
    replayed += 1;
  }
  const expectedOracle = oracle(testCase.input);
  close(actual.totalKg, expectedOracle.totalKg, 1e-9, testCase.name + ' oracle total');
  assert.equal(actual.crates, expectedOracle.crates, testCase.name + ' oracle crates');
  assert.equal(actual.columns, expectedOracle.columns, testCase.name + ' oracle columns');
  close(actual.floorArea, expectedOracle.floorArea, 1e-9, testCase.name + ' oracle floor');
}
assert.ok(replayed >= 80, 'the replay checked the numeric fields');

// ---- Keys and totals.
const keyOwners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!keyOwners.has(folded)) keyOwners.set(folded, new Set());
    keyOwners.get(folded).add(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases)) {
  assert.deepEqual(Array.from(keyOwners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
for (const tag of ['home-&-garden', 'root-cellar', 'cold-storage', 'vegetable-storage', 'estimation-calculation']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
assert.equal(catalog.tools.length, 3136, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2874, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Home & Garden').length, 80, 'Home & Garden records');

// ---- Page contract: shared assets, labelled controls, no storage or network.
assert.ok(/<html lang="en">/.test(html), 'the page declares its language');
assert.ok(/name="viewport"/.test(html), 'the page is mobile-sized');
assert.ok(/name="description"/.test(html), 'the page has a description');
assert.ok(/\/assets\/style\.css/.test(html), 'the shared stylesheet is used');
assert.ok(/\/assets\/app\.js/.test(html), 'the shared header script is used');
assert.equal((html.match(/<h1/g) || []).length, 1, 'one page heading');
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 3, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
for (const field of KEYS.concat(['capacity', 'length', 'width', 'height', 'tiers', 'clearance'])) {
  assert.ok(new RegExp('<label for="' + field + '">').test(html), 'the ' + field + ' field has a label');
}
for (const value of ['45', '25', '15', '20', '10', '600', '400', '300', '35']) {
  assert.ok(new RegExp('value="' + value + '"').test(html), 'a default is in the markup: ' + value);
}
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/<caption>/.test(html) && /<th scope="col">/.test(html), 'the table is described');
assert.ok(/\.scope = "row"/.test(html), 'the rows are headed');
assert.ok(/dataset\.label/.test(html), 'the stacked mobile table labels its cells');
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|https?:\/\//.test(html), 'no network, storage or external URL');
assert.ok(!/<script[^>]+src="(?!\/assets\/)/.test(html), 'scripts are local');
assert.ok(!/on(click|input|change|submit)=/.test(html), 'no inline event handlers');
assert.ok(!/innerHTML|outerHTML|document\.write|eval\(|new Function/.test(html), 'no HTML sinks or eval');

console.log('root cellar: ' + replayed + ' catalog fields, ' + swept + ' swept mixes, ' + KEYS.length + ' published crops');
