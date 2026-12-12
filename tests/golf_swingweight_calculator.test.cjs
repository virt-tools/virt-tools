/* Golf swingweight: the 14-inch Lorythmic scale, the published anchors, the
   balance-point moment, target-weight arithmetic, validation messages, catalog
   replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'golf-swingweight-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* golf-swingweight-core:start */';
const endMarker = '/* golf-swingweight-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = GolfSwingweightCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const read = (weight, wunit, balance, lunit) => plain(C.read(weight, wunit, balance, lunit));
const reach = (weight, wunit, balance, lunit, target, addAt) =>
  plain(C.reach(weight, wunit, balance, lunit, target, addAt));
const failure = (fn) => {
  try { fn(); } catch (error) { return error.message; }
  return null;
};

// ---- Constants and units follow the published definitions.
assert.equal(C.GRAMS_PER_OUNCE, 28.349523125);
assert.equal(C.FULCRUM_IN, 14);
assert.equal(C.POINT_OZ_IN, 1.75);
assert.equal(C.A0_OZ_IN, 161);
assert.equal(C.C0_OZ_IN, 196);
assert.equal(C.LAST_INDEX, 59);
assert.equal(C.MIN_WEIGHT_G, 100);
assert.equal(C.MAX_WEIGHT_G, 1000);
assert.equal(C.MAX_BP_IN, 48);
assert.equal(C.MIN_ARM_IN, 0.5);
assert.equal(C.MIN_ADD_IN, 3);
assert.equal(C.MAX_ADD_IN, 48);
assert.equal(C.LETTERS, 'ABCDEF');
assert.deepEqual(plain(C.WEIGHT_UNITS.map((unit) => [unit.id, unit.grams])), [
  ['g', 1],
  ['oz', 28.349523125]
]);
assert.ok(Math.abs(C.LENGTH_UNITS.find((unit) => unit.id === 'cm').inches - 1 / 2.54) < 1e-15);
assert.equal(C.weightUnitOf(' OZ ').id, 'oz');
assert.equal(C.weightUnitOf('pounds').id, 'g', 'an unknown weight unit falls back to grams');
assert.equal(C.lengthUnitOf('CM').id, 'cm');
assert.equal(C.lengthUnitOf(null).id, 'in', 'a missing length unit falls back to inches');

// ---- The published anchors and the 1.75 oz-in step.
assert.equal(C.labelFor(196).text, 'C0');
assert.equal(C.labelFor(196).nearest, 'C0');
assert.equal(C.labelFor(213.5).text, 'D0');
assert.equal(C.labelFor(215.25).text, 'D1');
assert.equal(C.labelFor(217).text, 'D2');
assert.equal(C.labelFor(231).text, 'E0');
assert.equal(C.labelFor(161).text, 'A0');
assert.equal(C.labelFor(264.25).text, 'F9');
assert.equal(C.labelFor(211.75).text, 'C9');
assert.equal(C.labelFor(213.4).text, 'C9.9', 'the last tenth below D0 stays on C');
assert.equal(C.labelFor(160.9).state, 'below', 'a moment below A0 is outside the chart');
assert.equal(C.labelFor(160.94).text, 'A0', 'a moment within rounding of A0 stays on the chart');
assert.equal(C.labelFor(270).state, 'above', 'a moment above F9.9 is outside the chart');
assert.equal(C.labelFor(264).text, 'F8.9');
assert.equal(C.labelFor(213.75).text, 'D0.1');
assert.equal(C.labelFor(222.23).text, 'D5');
assert.equal(C.labelFor(216.6526742943229).text, 'D1.8');
assert.equal(C.labelOf(30), 'D0');
assert.equal(C.labelOf(31.8), 'D1.8');
assert.equal(C.nearestOf(31.8), 'D2');
assert.equal(C.nearestOf(-4), 'A0');
assert.equal(C.nearestOf(400), 'F9');

// ---- The moment is weight times the arm past the 14-inch fulcrum.
const OZIN = (grams, inches) => grams / 28.349523125 * (inches - 14);
let result = read('415', 'g', '28.8', 'in');
assert.ok(Math.abs(result.moment - OZIN(415, 28.8)) < 1e-12, 'moment from grams and inches');
assert.ok(Math.abs(result.moment - 216.6526742943229) < 1e-12, 'default moment');
assert.ok(Math.abs(result.momentGrams - 415 * 14.8) < 1e-9, 'gram-inches are grams times the arm');
assert.equal(result.label, 'D1.8');
assert.equal(result.nearest, 'D2');
assert.equal(result.state, 'in');
assert.equal(result.momentText, '216.65 oz\u00b7in');
assert.equal(result.momentGramsText, '6,142 g\u00b7in');
assert.equal(result.weightText, '415 g');
assert.equal(result.balanceText, '28.8 in');

// unit changes describe the same club
const inOz = read('14.63869420907587', 'oz', '28.8', 'in');
assert.ok(Math.abs(inOz.moment - result.moment) < 1e-9, 'grams and ounces agree');
const inCm = read('415', 'g', '73.152', 'cm');
assert.ok(Math.abs(inCm.moment - result.moment) < 1e-9, 'inches and centimetres agree');
assert.equal(inCm.label, 'D1.8');

// published worked examples
const hireko = read('11.25', 'oz', '33', 'in');
assert.ok(Math.abs(hireko.moment - 213.75) < 1e-12, '11.25 oz at 33 in is a 213.75 oz-in moment');
assert.equal(hireko.label, 'D0.1');
assert.equal(hireko.nearest, 'D0');
assert.ok(Math.abs(read('450', 'g', '73.66', 'cm').moment - 238.09924315966774) < 1e-9);
assert.equal(read('450', 'g', '73.66', 'cm').label, 'E4.1');
assert.ok(Math.abs(read('14', 'oz', '76.2', 'cm').moment - 224) < 1e-9);
assert.equal(read('14', 'oz', '76.2', 'cm').label, 'D6');

// the chart bounds
assert.equal(read('100', 'g', '15', 'in').state, 'below');
assert.equal(read('1000', 'g', '48', 'in').state, 'above');
assert.equal(read('14', 'oz', '29.25', 'in').label, 'D0', 'exactly D0');
assert.equal(read('350', 'g', '32', 'in').label, 'D5', 'a reading just under D5 rounds up');

// ---- Target mode: mass times arm reproduces the moment change exactly.
const target = reach('415', 'g', '28.8', 'in', 'D2', '43');
assert.ok(Math.abs(target.grams - 0.33953510775861034) < 1e-12);
assert.equal(target.sign, 'add');
assert.equal(target.gramsText, '0.3 g');
assert.equal(target.targetLabel, 'D2');
assert.equal(target.targetMoment, 217);
assert.ok(Math.abs(target.grams * C.OZ_PER_GRAM * target.addArm - target.deltaMoment) < 1e-12,
  'grams times the arm is the moment change');
assert.ok(Math.abs(read('415', 'g', '28.8', 'in').moment + target.deltaMoment - 217) < 1e-12);

const gripSide = reach('415', 'g', '28.8', 'in', 'D2', '4');
assert.ok(gripSide.grams < 0, 'weight on the grip side must be removed');
assert.equal(gripSide.sign, 'remove');
assert.ok(Math.abs(gripSide.addArm + 10) < 1e-12);

const lower = reach('415', 'g', '28.8', 'in', 'C9', '43');
assert.ok(Math.abs(lower.grams + 4.79270614762932) < 1e-12);
assert.equal(lower.sign, 'remove');
assert.equal(lower.gramsText, '4.8 g');

const bigger = reach('415', 'g', '28.8', 'in', 'E0', '43');
assert.ok(Math.abs(bigger.grams - 14.025511788793093) < 1e-12);
assert.equal(bigger.sign, 'add');

const cmTarget = reach('415', 'g', '73.152', 'cm', 'D2', '109.22');
assert.ok(Math.abs(cmTarget.addIn - 43) < 1e-9, 'a centimetre distance is converted to inches');

// ---- Validation messages are the page's own wording.
assert.equal(failure(() => read('', 'g', '28.8', 'in')), "Enter the club's total weight.");
assert.equal(failure(() => read('heavy', 'g', '28.8', 'in')), 'Enter the total weight as a number, such as 415.');
assert.equal(failure(() => read('50', 'g', '28.8', 'in')), 'Enter a total weight of 100 to 1,000 g (3.5 to 35.3 oz).');
assert.equal(failure(() => read('1001', 'g', '28.8', 'in')), 'Enter a total weight of 100 to 1,000 g (3.5 to 35.3 oz).');
assert.equal(failure(() => read('-415', 'g', '28.8', 'in')), 'The total weight must be more than 0 g.');
assert.equal(failure(() => read('415', 'g', '', 'in')), 'Enter the balance point from the butt.');
assert.equal(failure(() => read('415', 'g', 'many', 'in')), 'Enter the balance point as a number, such as 28.8.');
assert.equal(failure(() => read('415', 'g', '14', 'in')),
  'The balance point must be more than 14 in (35.56 cm) from the butt.');
assert.equal(failure(() => read('415', 'g', '50', 'in')), 'Enter a balance point of at most 48 in (121.92 cm).');
assert.equal(failure(() => read('415', 'g', '35.56', 'cm')),
  'The balance point must be more than 14 in (35.56 cm) from the butt.', '14 in in centimetres is refused too');
assert.equal(failure(() => read('415', 'g', '30', 'in')), null);
assert.equal(failure(() => read('1000', 'g', '48', 'in')), null, 'the stated maxima are accepted');
assert.equal(failure(() => reach('415', 'g', '28.8', 'in', '', '43')), 'Enter a target swingweight, such as D2.');
assert.equal(failure(() => reach('415', 'g', '28.8', 'in', 'Z9', '43')),
  'Enter the target as a letter A to F and a digit 0 to 9, such as D2.');
assert.equal(failure(() => reach('415', 'g', '28.8', 'in', 'D10', '43')),
  'Enter the target as a letter A to F and a digit 0 to 9, such as D2.');
assert.equal(failure(() => reach('415', 'g', '28.8', 'in', 'D2', '')), 'Enter where the weight will be added.');
assert.equal(failure(() => reach('415', 'g', '28.8', 'in', 'D2', 'there')),
  'Enter the distance as a number, such as 43.');
assert.equal(failure(() => reach('415', 'g', '28.8', 'in', 'D2', '14')),
  'Choose a point at least 0.5 in (1.27 cm) from the 14 in fulcrum.');
assert.equal(failure(() => reach('415', 'g', '28.8', 'in', 'D2', '60')),
  'Enter a point 3 to 48 in (7.6 to 121.9 cm) from the butt.');

// ---- Random clubs: every in-chart label agrees with the moment, and the two
// unit systems describe the same club.
let seed = 20261204;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
let checked = 0;
for (let iteration = 0; iteration < 300; iteration += 1) {
  const grams = Number((300 + random() * 400).toFixed(1));
  const wanted = 150 + random() * 130;
  const inches = Number((14 + wanted * 28.349523125 / grams).toFixed(2));
  const label = 'random ' + grams + ' g at ' + inches + ' in';
  const one = read(String(grams), 'g', String(inches), 'in');
  const two = read(String(grams / 28.349523125), 'oz', String(inches * 2.54), 'cm');
  assert.ok(Math.abs(one.moment - two.moment) <= Math.abs(one.moment) * 1e-9 + 1e-9, label + ' units');
  assert.equal(one.state, two.state, label + ' state');
  assert.equal(one.label, two.label, label + ' label');
  assert.ok(Math.abs(one.moment - OZIN(grams, inches)) <= Math.abs(one.moment) * 1e-12 + 1e-12, label + ' moment');
  if (one.state === 'in') {
    checked += 1;
    const q = (one.moment - 161) / 1.75;
    const shown = C.LETTERS.indexOf(one.label[0]) * 10 + Number(one.label.slice(1));
    assert.ok(Math.abs(shown - q) <= 0.05 + 1e-9, label + ' label index');
    assert.match(one.nearest, /^[A-F][0-9]$/, label + ' nearest shape');
  }
}
assert.ok(checked > 200, 'most random clubs land on the chart');

// ---- Catalog record and its cases must agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, 2639, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Sports & Outdoors').length, 74,
  'Sports & Outdoors count');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Golf Swingweight Calculator');
assert.equal(record.category, 'Sports & Outdoors');
assert.equal(record.subcategory, 'Golf');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.ok(record.method.includes('browser'), 'method documents local execution');
assert.ok(record.method.includes('28.349523125'), 'method states the ounce');
assert.ok(record.method.includes('161.00'), 'method states the A0 anchor');
assert.ok(record.description.length > 80, 'description is descriptive');
assert.ok(record.sources.length >= 2, 'sources are cited');
for (const source of record.sources) {
  assert.ok(source.title.length > 20, 'a source names the document and the part used');
  assert.match(source.url, /^https:\/\//, 'every source has an absolute https URL');
}
assert.ok(record.sources.some((source) => source.url.includes('tutelman.com')), 'the balance-point method is cited');
assert.ok(record.sources.some((source) => source.url.includes('golfworks.com')), 'the 14-inch scale is cited');
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(record.testCases.length, 19, 'catalog case count');
assert.equal(kinds('golden'), 6, 'six golden cases');
assert.equal(kinds('boundary'), 6, 'six boundary cases');
assert.equal(kinds('validation'), 7, 'seven validation cases');
for (const testCase of record.testCases) {
  const input = testCase.input;
  const run = () => (input.target === undefined
    ? read(input.weight, input.weightUnit, input.balance, input.lengthUnit)
    : reach(input.weight, input.weightUnit, input.balance, input.lengthUnit, input.target, input.addAt));
  if (testCase.expectedError) {
    assert.equal(failure(run), testCase.expectedError, testCase.name);
    continue;
  }
  const value = run();
  if (testCase.expected.moment !== undefined) {
    assert.ok(Math.abs(value.moment - testCase.expected.moment) <= Math.abs(testCase.expected.moment) * 1e-9 + 1e-12,
      testCase.name + ' moment');
  }
  if (testCase.expected.grams !== undefined) {
    assert.ok(Math.abs(value.grams - testCase.expected.grams) <= Math.abs(testCase.expected.grams) * 1e-9 + 1e-12,
      testCase.name + ' grams');
    assert.equal(value.sign, testCase.expected.sign, testCase.name + ' direction');
    assert.equal(value.targetLabel, testCase.expected.target, testCase.name + ' target');
    assert.equal(value.targetMoment, testCase.expected.targetMoment, testCase.name + ' target moment');
    continue;
  }
  assert.equal(value.label, testCase.expected.label, testCase.name + ' label');
  assert.equal(value.nearest, testCase.expected.nearest, testCase.name + ' nearest');
  assert.equal(value.state, testCase.expected.state, testCase.name + ' state');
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
for (const key of [record.slug, record.name].concat(record.aliases)) {
  assert.deepEqual(Array.from(keyOwners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
for (const tag of ['golf', 'swingweight', 'club-building', 'lorythmic']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 8, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label for="weight">/.test(html), 'the weight field has a visible label');
assert.ok(/<label for="balance">/.test(html), 'the balance field has a visible label');
assert.ok(/<label for="target">/.test(html) && /<label for="add-at"/.test(html), 'target fields have labels');
assert.ok(/role="radiogroup"/.test(html) && /aria-labelledby="mode-label"/.test(html), 'the mode is a labelled group');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:46px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/inputmode="decimal"/.test(html), 'a numeric keyboard is offered on touch');
assert.ok(/\[hidden\]\{display:none!important\}/.test(html), 'hidden panels stay hidden');
assert.ok(/<div id="target-fields" hidden>/.test(html), 'the target panel starts hidden');
assert.ok(/<form id="swingweight-form" novalidate>/.test(html), 'the form is a real form and does not native-validate');
assert.equal((html.match(/<option value="/g) || []).length, 4, 'two weight units and two length units');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('golf swingweight: 14-inch Lorythmic anchors, target arithmetic, 300 random clubs, 19 catalog cases and the page contract pass');
