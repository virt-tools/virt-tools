/* Emergency sanitation supplies: the twin-bucket arithmetic, the three-day
   change rule, the bag-capacity check, cover material, refusals, the catalog
   cases and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'emergency-sanitation-supply-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* sanitation-core:start */';
const endMarker = '/* sanitation-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = EmergencySanitationCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const run = (overrides) => C.build(overrides || {});
const close = (a, b, tolerance, message) => assert.ok(Math.abs(a - b) <= tolerance,
  (message || '') + ' expected ' + b + ' got ' + a);
const failure = (overrides) => {
  try {
    run(overrides);
  } catch (error) {
    return error.message;
  }
  return 'no error';
};

// ---- Constants: 13 US gallons is 49.21 L, half is 24.61 L, about 98 uses of
//      0.25 L each; a US cup is 0.2365882365 L.
close(C.BAG_HALF_L, 24.6052, 0.0001, 'half a 13-gallon bag');
assert.equal(C.BAG_USES, 98);
close(C.CUP_L, 0.2365882365, 1e-12, 'US cup');
assert.equal(C.CHANGE_INTERVAL_DAYS, 3);
assert.equal(C.BAGS_PER_CHANGE, 2);
assert.equal(C.COVER_CUPS_PER_USE, 0.5);

// ---- The default: four people, fourteen days, one solid use a day.
const dflt = run();
assert.equal(dflt.people, 4);
assert.equal(dflt.days, 14);
assert.equal(dflt.rate, 1);
assert.equal(dflt.uses, 56);
assert.equal(dflt.timeChanges, 5);
assert.equal(dflt.capacityChanges, 1);
assert.equal(dflt.changes, 5);
assert.equal(dflt.bags, 10);
assert.equal(dflt.gloves, 10);
assert.equal(dflt.coverCups, 28);
assert.equal(dflt.coverLitres, 6.62);
assert.equal(dflt.coverSacks, 1);
assert.equal(dflt.parcels, 5);
assert.equal(dflt.warnings.length, 0);
assert.equal(dflt.statusKind, 'ok');
assert.equal(dflt.summary, '4 people for 14 days at 1 solid use a day need supplies for 56 uses: 5 liner changes, 10 heavy-duty bags, 28 cups (6.62 L) of cover material and 10 gloves.');

// ---- The three-day rule: 3 days is one change, 4 days is two.
assert.equal(run({ days: '3' }).changes, 1);
assert.equal(run({ days: '4' }).changes, 2);
assert.equal(run({ days: '30' }).timeChanges, 10);

// ---- Capacity overrides the clock when the bucket fills sooner.
const heavy = run({ people: '12', days: '10', rate: '4' });
assert.equal(heavy.uses, 480);
assert.equal(heavy.timeChanges, 4);
assert.equal(heavy.capacityChanges, 5);
assert.equal(heavy.changes, 5);
assert.equal(heavy.bags, 10);
assert.equal(heavy.statusKind, 'warning');
assert.match(heavy.warnings[0], /reaches half full before the three-day interval/);
const biggest = run({ people: '12', days: '30', rate: '4' });
assert.equal(biggest.capacityChanges, 15);
assert.equal(biggest.changes, 15);
assert.equal(biggest.bags, 30);
assert.equal(biggest.coverCups, 720);
assert.equal(biggest.coverLitres, 170.34);
assert.equal(biggest.coverSacks, 9);

// ---- Cover material is half a cup per use, in cups and litres.
close(run({ people: '1', days: '2' }).coverCups, 1, 1e-9, 'one use per day');
assert.equal(run({ people: '1', days: '1' }).coverLitres, 0.12);
assert.equal(run({ people: '8', days: '14', rate: '2' }).coverSacks, 2);

// ---- Warnings: short plans and larger households are flagged, not silently
//      planned differently.
const short = run({ days: '1' });
assert.match(short.warnings[0], /fewer than the several days Ready.gov suggests/);
const six = run({ people: '6', days: '21' });
assert.match(six.warnings[0], /second lined bucket/);
assert.equal(six.changes, 7);

// ---- Numeric strings behave like numbers.
assert.deepEqual(run({ people: '4', days: '14', rate: '1' }), dflt);

// ---- A sweep of every accepted input keeps the relationships intact.
let checked = 0;
for (let people = 1; people <= 12; people += 1) {
  for (let days = 1; days <= 30; days += 1) {
    for (let rate = 1; rate <= 4; rate += 1) {
      const result = run({ people: String(people), days: String(days), rate: String(rate) });
      assert.equal(result.uses, people * days * rate, 'uses');
      assert.equal(result.timeChanges, Math.ceil(days / 3), 'time changes');
      assert.equal(result.capacityChanges, Math.ceil(result.uses / 98), 'capacity changes');
      assert.equal(result.changes, Math.max(result.timeChanges, result.capacityChanges), 'changes');
      assert.equal(result.bags, 2 * result.changes, 'bags');
      assert.equal(result.gloves, 2 * result.changes, 'gloves');
      assert.equal(result.parcels, result.changes, 'parcels');
      close(result.coverCups, result.uses / 2, 1e-9, 'cups');
      close(result.coverLitres, result.uses / 2 * 0.2365882365, 0.005, 'litres');
      assert.equal(result.coverSacks, Math.ceil(result.uses / 2 * 0.2365882365 / 20 - 1e-12), 'sacks');
      assert.ok(result.changes >= 1 && result.bags >= 2, 'at least one change');
      assert.ok(result.coverLitres > 0, 'cover material is positive');
      checked += 1;
    }
  }
}

// ---- Refusals beyond the catalog cases.
assert.equal(C.MAX_PEOPLE, 12);
assert.equal(C.MAX_DAYS, 30);
assert.equal(C.MAX_RATE, 4);
assert.equal(failure({ people: '' }), 'Enter the number of people as a whole number from 1 to 12.');
assert.equal(failure({ days: '' }), 'Enter the days to cover as a whole number from 1 to 30.');
assert.equal(failure({ rate: '' }), 'Enter the solid uses per person per day as a whole number from 1 to 4.');
assert.equal(failure({ people: '-2' }), 'Enter the number of people as a whole number from 1 to 12; "-2" is not a whole number.');
assert.equal(failure({ days: 'two' }), 'Enter the days to cover as a whole number from 1 to 30; "two" is not a whole number.');

// ---- Catalog record: counts, cases and metadata.
assert.equal(catalog.tools.length, 2763, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2502, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Safety & Emergency').length, 57,
  'Safety & Emergency count');
assert.equal(record.category, 'Safety & Emergency');
assert.equal(record.subcategory, 'Planning');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.ok(record.method.length > 600);
assert.equal(record.sources.length, 4);
assert.equal(record.sources[0].url, 'https://www.wremo.nz/get-ready/home-ready/emergency-toilets');
assert.equal(record.sources[1].url, 'https://extension.oregonstate.edu/catalog/pub/em-9334-survival-basics-sanitation-waste-management');
assert.equal(record.sources[2].url, 'https://www.washingtoncountyor.gov/take5/disaster-sanitation');
assert.equal(record.sources[3].url, 'https://www.ready.gov/kit');
assert.ok(record.tags.length === new Set(record.tags).size, 'tags are internally unique');
assert.ok(record.aliases.length === new Set(record.aliases).size, 'aliases are internally unique');
assert.equal(record.testCases.length, 23, 'twenty-three catalog cases');

const kinds = record.testCases.reduce((acc, item) => {
  acc[item.kind] = (acc[item.kind] || 0) + 1;
  return acc;
}, {});
assert.deepEqual(kinds, { golden: 10, boundary: 4, validation: 9 });

for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const actual = run(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    assert.equal(JSON.stringify(actual[key]), JSON.stringify(expected), testCase.name + ': ' + key);
  }
}

// ---- Uniqueness across the catalog.
assert.equal(catalog.tools.filter((tool) => tool.name.toLowerCase() === record.name.toLowerCase()).length, 1);
for (const alias of record.aliases) {
  assert.equal(catalog.tools.filter((tool) =>
    (tool.aliases || []).some((item) => item.toLowerCase() === alias.toLowerCase())).length,
  1, 'alias is unique: ' + alias);
}
assert.equal(catalog.tools.filter((tool) => tool.slug === record.slug).length, 1, 'slug is unique');

// ---- Page contract.
assert.match(html, /<html lang="en">/);
assert.match(html, /<meta name="viewport"/);
assert.match(html, /<link rel="stylesheet" href="\/assets\/style.css">/);
assert.match(html, /<script src="\/assets\/app.js"><\/script>/);
assert.match(html, /<div id="site-header"><\/div>/);
assert.match(html, /<h1>Emergency Sanitation Supply Planner<\/h1>/);
assert.match(html, /<form id="esp-form" novalidate>/);
assert.equal((html.match(/<h1/g) || []).length, 1, 'one page heading');
assert.equal((html.match(/<label for="/g) || []).length, 3, 'each input is labelled');
assert.equal((html.match(/<input/g) || []).length, 3, 'three number inputs');
assert.equal((html.match(/<button[^>]*type="submit"/g) || []).length, 1);
assert.ok(!/\bfetch\(|XMLHttpRequest|import\s*\(|\beval\(|new Function|localStorage|sessionStorage/.test(html),
  'no network calls, no eval, no storage');
assert.ok(!/<iframe|<img|<canvas/.test(html), 'no embedded media');
assert.ok(!/https?:\/\/(?!www\.w3\.org)/.test(html), 'no external reference in the page');
assert.match(html, /nothing is uploaded, stored or sent anywhere/i, 'the privacy note stays on the page');
assert.match(html, /min-height:46px/, 'controls keep a touch-sized target');
assert.equal((html.match(/\/\* sanitation-core:start \*\//g) || []).length, 1);
assert.equal((html.match(/\/\* sanitation-core:end \*\//g) || []).length, 1);

// Every id the script reaches for exists in the markup.
const ids = ['esp-form', 'in-people', 'in-days', 'in-rate', 'status', 'error', 'summary',
  'out-uses', 'out-uses-note', 'out-changes', 'out-changes-note', 'out-bags', 'out-bags-note',
  'out-cover', 'out-cover-note', 'out-sacks', 'out-sacks-note', 'out-gloves', 'out-gloves-note',
  'out-parcels', 'out-parcels-note', 'warnings', 'explanation', 'calculate', 'example', 'reset'];
for (const id of ids) {
  assert.ok(html.includes('id="' + id + '"'), 'missing id ' + id);
}

console.log('emergency sanitation supply planner OK: ' + checked + ' sweep cases, ' +
  record.testCases.length + ' catalog cases, the three-day and capacity rules, cover material, ' +
  'refusals, uniqueness and page contract OK');
