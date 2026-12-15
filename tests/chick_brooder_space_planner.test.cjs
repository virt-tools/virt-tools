/* Regression checks for the Chick Brooder Space & Heat Planner: the input
   grammar, the weekly heat ramp, the age-band allowances, the guard-ring
   plan, every catalog case and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'chick-brooder-space-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* chick-brooder-core:start */';
const endMarker = '/* chick-brooder-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = BrooderCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Chick Brooder Space & Heat Planner');
assert.equal(record.category, 'Home & Garden');
assert.equal(record.subcategory, 'Planning');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
for (const tag of ['home-&-garden', 'planning', 'chickens', 'chicks', 'brooder', 'poultry', 'heat', 'space']) {
  assert.ok(record.tags.includes(tag), `tag ${tag}`);
}
assert.ok(record.aliases.length >= 8, 'aliases cover the search spellings');
assert.ok(record.method.length > 1200, 'method records the rules and the limits');
assert.equal(record.sources.length, 2, 'both published sources ship');
assert.match(record.sources[0].url, /^https:\/\/extension\.umaine\.edu\/publications\/2219e\/$/, 'the brooding table source');
assert.match(record.sources[0].title, /95 F/, 'the first source names the heat rule it supplies');
assert.match(record.sources[1].url, /^https:\/\/extension\.psu\.edu\/brooding-of-domestic-fowl$/, 'the second table source');
assert.match(record.sources[1].title, /quarter square foot/, 'the second source names the allowance it disagrees on');

assert.equal(catalog.tools.length, 2978, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2716, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Home & Garden').length, 76, 'Home & Garden count');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');

for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const others = [tool.slug, tool.name, ...(tool.aliases || [])].map((value) => value.toLowerCase());
  for (const value of [record.slug, record.name, ...record.aliases]) {
    assert.ok(!others.includes(value.toLowerCase()), `"${value}" collides with ${tool.slug}`);
  }
}

const codes = (list) => list.map((item) => item.code).sort().join(',');
const run = (overrides) => C.compute(Object.assign({ chicks: '25', age: '0' }, overrides));

// ---- Every published catalog case replays through the shipped core.
const kinds = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of record.testCases) {
  kinds[testCase.kind] = (kinds[testCase.kind] || 0) + 1;
  const expected = testCase.expected;
  const result = C.compute(testCase.input);
  const label = testCase.name;
  assert.equal(result.ok, expected.ok, `${label}: ok`);
  if (!expected.ok) {
    assert.equal(codes(result.errors), expected.errorCodes, `${label}: error codes`);
    continue;
  }
  assert.equal(result.tempFLabel, expected.tempF, `${label}: heat`);
  assert.equal(result.tempCLabel, expected.tempC, `${label}: heat in celsius`);
  assert.equal(result.band, expected.band, `${label}: age band`);
  assert.equal(result.floorSqFtLabel, expected.floorSqFt, `${label}: floor`);
  assert.equal(result.floorM2Label, expected.floorM2, `${label}: floor in metres`);
  assert.equal(result.feederInLabel, expected.feederIn, `${label}: feeder inches`);
  assert.equal(result.feederCmLabel, expected.feederCm, `${label}: feeder centimetres`);
  assert.equal(result.feeders, expected.feeders, `${label}: feeders`);
  assert.equal(result.waterersLabel, expected.waterers, `${label}: waterers`);
  assert.equal(result.ringFtLabel, expected.ringFt, `${label}: ring`);
  assert.equal(result.ringMLabel, expected.ringM, `${label}: ring in metres`);
  assert.equal(result.rings, expected.rings, `${label}: ring count`);
  assert.equal(codes(result.notes), expected.notes, `${label}: note codes`);
}
assert.deepEqual(kinds, { golden: 5, boundary: 5, validation: 7 }, 'case mix');
assert.equal(record.testCases.length, 17, 'every authored case ships');

// ---- The input grammar.
assert.equal(C.parseCount('chicks', '25', 'Number of chicks').value, 25, 'a whole count is accepted');
assert.equal(C.parseCount('chicks', ' 050 ', 'Number of chicks').value, 50, 'spaces and leading zeros are tolerated');
assert.equal(C.parseCount('chicks', 7, 'Number of chicks').value, 7, 'a number from a sweep is accepted');
assert.equal(C.parseCount('chicks', '25.0', 'Number of chicks').error.code, 'chicks-not-whole', 'a decimal count is refused');
assert.equal(C.parseCount('chicks', '1e2', 'Number of chicks').error.code, 'chicks-not-whole', 'exponent notation is refused');
assert.equal(C.parseCount('chicks', '', 'Number of chicks').error.code, 'chicks-blank', 'an empty box is refused');
assert.equal(C.parseNumber('age', '3,5', 'Age in weeks').value, 3.5, 'a decimal comma is accepted');
assert.equal(C.parseNumber('age', ' 0 ', 'Age in weeks').value, 0, 'surrounding spaces are trimmed');
assert.equal(C.parseNumber('age', '+2', 'Age in weeks').value, 2, 'a leading plus is accepted');
assert.equal(C.parseNumber('age', '1e1', 'Age in weeks').error.code, 'age-not-numeric', 'exponent notation is refused');
assert.equal(C.parseNumber('age', '2 weeks', 'Age in weeks').error.code, 'age-not-numeric', 'units in the box are refused');
assert.match(C.parseNumber('age', 'old', 'Age in weeks').error.message, /^Age in weeks must be a plain number/, 'the label is used');

// ---- The arithmetic, straight from the published method.
assert.equal(C.START_TEMP_F, 95, 'week one runs at 95 F');
assert.equal(C.TEMP_STEP_F, 5, 'the hover drops 5 F a week');
assert.equal(C.MIN_TEMP_F, 70, 'and stops at 70 F');
assert.ok(Math.abs(C.SQFT_TO_M2 - 0.09290304) < 1e-12, 'square feet to square metres');
assert.ok(Math.abs(C.IN_TO_CM - 2.54) < 1e-12, 'inches to centimetres');
assert.ok(Math.abs(C.FT_TO_M - 0.3048) < 1e-12, 'feet to metres');
assert.equal(C.FEEDER_LENGTH_IN, 24, 'feeders are counted at 24 in');

const def = run({});
assert.equal(def.tempFLabel, '95', 'a day-old brood runs at 95 F');
assert.equal(def.tempCLabel, '35.0', 'and 35.0 C');
assert.equal(def.floorSqFtLabel, '12.5', '25 chicks at half a square foot each');
assert.equal(def.floorM2Label, '1.16', 'the floor in square metres');
assert.equal(def.feederInLabel, '25', 'an inch of feeder per chick');
assert.equal(def.feederCmLabel, '64', 'the feeder run in centimetres');
assert.equal(def.feeders, 2, '25 in of feeder wants two 24 in feeders');
assert.equal(def.waterersLabel, '2 x 1 qt', 'one quart jar per 16 chicks');
assert.equal(def.ringFtLabel, '4.0', 'a 4 ft ring holds the first 25');
assert.equal(def.ringMLabel, '1.2', 'the ring in metres');
assert.equal(def.rings, 1, 'and one ring is enough');
assert.equal(def.notes.length, 0, 'a day-old flock raises no note');
assert.equal(def.summary, '25 chicks at 0.0 weeks, week 1 of brooding, 0 to 4 weeks.', 'the summary spells out the age');

for (let age = 0; age <= 6; age += 1) {
  assert.equal(C.brooderTempF(age), Math.max(70, 95 - 5 * age), `week ${age + 1} heat`);
}
assert.equal(C.brooderTempF(0), 95, 'week 1');
assert.equal(C.brooderTempF(1), 90, 'week 2');
assert.equal(C.brooderTempF(2), 85, 'week 3');
assert.equal(C.brooderTempF(4), 75, 'week 5');
assert.equal(C.brooderTempF(5), 70, 'week 6');
assert.equal(C.brooderTempF(12), 70, 'and it stays there');
assert.equal(C.brooderTempF(3.9), 80, 'a part week counts as its whole week');

// ---- The age bands sit at four, eight and twelve weeks.
assert.equal(C.ruleFor(0).floor, 0.5, '0 to 4 weeks');
assert.equal(C.ruleFor(3.99).floor, 0.5, 'just under four weeks keeps the first band');
assert.equal(C.ruleFor(4).floor, 1.0, 'four weeks steps up');
assert.equal(C.ruleFor(8).floor, 2.0, 'eight weeks steps up again');
assert.equal(C.ruleFor(12).floor, 3.0, 'twelve weeks is the grow-out band');
assert.equal(C.ruleFor(12).feeder, 3.0, 'with three inches of feeder');
assert.deepEqual([C.ruleFor(0).band, C.ruleFor(4).band, C.ruleFor(8).band, C.ruleFor(12).band],
  ['0 to 4 weeks', '4 to 8 weeks', '8 to 12 weeks', '12 weeks and up'], 'the bands are named');

// ---- The guard ring grows in twenty-five bird steps and repeats above a hundred.
const plan = (n) => {
  const value = C.ringPlan(n);
  return value.rings + 'x' + value.diameter;
};
assert.equal(plan(25), '1x4', '25 chicks fit a 4 ft ring');
assert.equal(plan(26), '1x6', 'the 26th chick widens it');
assert.equal(plan(50), '1x6', '50 chicks share the 6 ft ring');
assert.equal(plan(75), '1x8', '75 chicks want 8 ft');
assert.equal(plan(100), '1x10', '100 chicks top out at 10 ft');
assert.equal(plan(101), '2x10', 'above 100 the flock is split');
assert.equal(plan(500), '5x10', '500 birds need five rings');

// ---- Warnings sit on the right side of their thresholds.
assert.equal(codes(run({ age: '4.99' }).notes), '', 'a bird still under five weeks gets no coop note');
assert.equal(codes(run({ age: '5' }).notes), 'feathered', 'five weeks suggests the coop');
assert.match(run({ age: '6' }).notes[0].message, /move to the coop/, 'the note says so');
assert.equal(codes(run({ chicks: '100' }).notes), '', 'a hundred chicks still fit one ring');
assert.equal(codes(run({ chicks: '101' }).notes), 'split-flock', 'a hundred and one are split');
assert.match(run({ chicks: '120' }).notes[0].message, /2 rings of about 10 ft/, 'the split note counts the rings');
assert.equal(codes(run({ chicks: '120', age: '6' }).notes), 'feathered,split-flock', 'both notes can fire');

// ---- Rounding is half up and the conversions follow the constants.
assert.equal(C.roundTo(12.25, 1), 12.3, 'a half rounds up');
assert.equal(C.roundTo(35, 1), 35, 'a whole number stays whole');
assert.equal(C.fixed(190.5, 0), '191', 'a half inch rounds up');
assert.equal(C.fixed(2.22967296, 2), '2.23', 'square metres keep two decimals');
assert.equal(C.fixed(95, 0), '95', 'degrees keep no decimals');

// ---- Refusals name the failing field and stack when several fail.
const stacked = run({ chicks: '', age: 'x' });
assert.equal(stacked.ok, false, 'two bad fields refuse the calculation');
assert.equal(codes(stacked.errors), 'age-not-numeric,chicks-blank', 'both fields are reported');
assert.equal(run({ chicks: '0' }).errors[0].code, 'chicks-out-of-range', 'an empty flock is refused');
assert.equal(run({ chicks: '501' }).errors[0].code, 'chicks-out-of-range', 'more than 500 is refused');
assert.equal(run({ age: '12.5' }).errors[0].code, 'age-out-of-range', 'past twelve weeks is refused');
assert.equal(run({ age: '-1' }).errors[0].code, 'age-out-of-range', 'a negative age is refused');

// ---- Boundaries are inclusive and the defaults are legal.
assert.equal(run({ chicks: '1', age: '0' }).ok, true, '1 chick is inside the limit');
assert.equal(run({ chicks: '500', age: '12' }).ok, true, 'the ceilings are inclusive');
assert.equal(run({ chicks: '1', age: '0' }).feeders, 1, 'a single chick still needs one feeder');
assert.equal(run(C.DEFAULT_INPUT).ok, true, 'the page defaults compute');
assert.equal(run(C.DEFAULT_INPUT).tempFLabel, '95', 'and print the hero figure');
assert.equal(run({}).summary, run({}).summary, 'the same flock always gives the same result');

// ---- Page contract.
assert.match(html, /<title>Chick Brooder Space &amp; Heat Planner — Virtual Tools<\/title>/);
assert.match(html, /<h1>Chick Brooder Space &amp; Heat Planner<\/h1>/);
assert.match(html, /<input id="chicks"[^>]*inputmode="numeric"[^>]*value="25"/);
assert.match(html, /<input id="age"[^>]*inputmode="decimal"[^>]*value="0"/);
assert.match(html, /<button type="submit" class="primary" id="submit">Calculate<\/button>/);
assert.match(html, /<button type="button" id="reset">Reset<\/button>/);
assert.match(html, /<div class="out" id="brooder-out" aria-live="polite"/);
assert.match(html, /id="method"/);
assert.match(html, /href="\/tools\/chicken-coop-space-calculator\/"/, 'the page points at the coop tool');
assert.match(html, /chicksEl\.value = core\.DEFAULT_INPUT\.chicks;/, 'the boxes are seeded with the example');
assert.match(html, /<script src="\/assets\/app\.js"><\/script>/, 'the shared shell script is loaded');
assert.ok(!/All tools/.test(html), 'the shell owns the back link');

console.log('chick brooder space planner: 17 catalog cases and the page contract pass');
