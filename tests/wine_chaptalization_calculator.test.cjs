/* Wine chaptalization calculator: the sugar-to-alcohol mass balance, the
   Brix/specific-gravity polynomial, the published 1,600 g/L worked example,
   target and unit handling, validation messages, catalog replay and the page
   contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'wine-chaptalization-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* wine-chaptalization-core:start */';
const endMarker = '/* wine-chaptalization-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = WineChaptalizationCore;', sandbox);
const C = sandbox.module.exports;

const DEC = '\u00b0';
const plan = (...args) => JSON.parse(JSON.stringify(C.plan(...args)));
const failure = (fn) => {
  try { fn(); } catch (error) { return error.message; }
  return null;
};
const planFailure = (...args) => failure(() => C.plan(...args));
const close = (actual, want, relative = 1e-12) =>
  assert.ok(Math.abs(actual - want) <= Math.abs(want) * relative + 1e-12, actual + ' vs ' + want);

// ---- Exported contract.
assert.equal(C.SUGAR_PER_ABV, 16.83);
assert.equal(C.SUGAR_G_PER_L, 1600);
assert.equal(C.L_PER_GAL, 3.785411784);
assert.equal(C.KG_PER_LB, 0.45359237);
assert.equal(C.MIN_VOLUME_L, 0.5);
assert.equal(C.MAX_VOLUME_L, 10000);
assert.equal(C.MIN_ABV, 4);
assert.equal(C.MAX_ABV, 20);
assert.equal(C.MIN_BRIX, 0);
assert.equal(C.MAX_BRIX, 40);
assert.equal(C.MIN_SG, 1);
assert.equal(C.MAX_SG, 1.179);
assert.equal(C.MIN_GPL, 0);
assert.equal(C.MAX_GPL, 471);
assert.equal(C.DEFAULT_VOLUME, '20');
assert.equal(C.DEFAULT_VOLUME_UNIT, 'l');
assert.equal(C.DEFAULT_SUGAR, '18');
assert.equal(C.DEFAULT_SUGAR_UNIT, 'brix');
assert.equal(C.DEFAULT_ABV, '12');
assert.deepEqual(JSON.parse(JSON.stringify(C.SUGAR_UNITS)), ['brix', 'sg', 'gpl']);

// ---- Formatting: trailing zeros trimmed, thousands grouped.
assert.equal(C.format(0, 2), '0');
assert.equal(C.format(3, 2), '3');
assert.equal(C.format(9.86, 1), '9.9');
assert.equal(C.format(1234.5678, 2), '1,234.57');
assert.equal(C.format(10000, 3), '10,000');
assert.equal(C.sgText(1.07), '1.070');

// ---- The Brix / specific gravity relation (NBS polynomial and its inverse).
assert.equal(C.brixToSg(0), 1, 'a sugar-free must is water');
close(C.brixToSg(20), 1.0829699913707542, 1e-12);
close(C.sgToBrix(1.083), 20.00674214805497, 1e-12);
close(C.sgToBrix(1.04), 9.9932, 5e-5);
assert.equal(C.sgToBrix(1), 0, 'the polynomial never returns a negative Brix');
for (let brix = 0.5; brix <= 40; brix += 0.5) {
  close(C.sgToBrix(C.brixToSg(brix)), brix, 1e-7);
}

// ---- Golden plans against hand-checked constants.
const first = plan('20', 'l', '18', 'brix', '12');
close(first.sugarG, 197.2165043787183, 1e-9);
close(first.sugarGpl, 193.34385744432427, 1e-9);
close(first.targetGpl, 201.96, 1e-12);
close(first.currentAbv, 11.48804857066692, 1e-9);
close(first.finalLitres, 20.1232603152367, 1e-9);
close(first.addedPerLitre, 9.860825218935915, 1e-9);
assert.equal(first.needed, true);
assert.equal(first.sugarGText, '197 g');
assert.equal(first.sugarText, '197 g (0.43 lb)');
assert.equal(first.bigText, '197 g');
assert.equal(first.subText, 'for 20 L of must at 18 ' + DEC + 'Brix to reach 12% ABV');
assert.equal(first.summaryText,
  'Add 197 g of sugar to 20 L of must at 18 ' + DEC + 'Brix to reach 12% ABV; final volume 20.12 L.');
assert.equal(first.volumeText, '20 L');
assert.equal(first.volumeAltText, '5.283 gal');
assert.equal(first.sugarGplText, '193.3 g/L');
assert.equal(first.targetGplText, '202 g/L');
assert.equal(first.currentAbvText, '11.5%');

const litres = plan('100', 'l', '18', 'brix', '12.5');
close(litres.sugarG, 1960.94832, 1e-8);
close(litres.finalLitres, 101.225593, 1e-8);
assert.equal(litres.bigText, '1.96 kg');

const gallons = plan('5', 'gal', '12', 'brix', '12');
close(gallons.volumeLitres, 18.92705892, 1e-12);
close(gallons.sugarGpl, 125.80460029322502, 1e-9);
close(gallons.sugarG, 1649.6211694386775, 1e-9);
close(gallons.finalLitres, 19.958072150899174, 1e-9);
assert.equal(gallons.sugarText, '1.65 kg (3.64 lb)');
assert.equal(gallons.subText, 'for 5 gal of must at 12 ' + DEC + 'Brix to reach 12% ABV');

const grams = plan('100', 'l', '200', 'gpl', '12.5');
close(grams.sugarGpl, 200, 1e-12);
close(grams.sugarG, 1194.5668795538334, 1e-9);
close(grams.finalLitres, 100.74660429972114, 1e-9);
assert.equal(grams.sugarText, '1.19 kg (2.63 lb)');

const above = plan('20', 'l', '22', 'brix', '12');
assert.equal(above.needed, false);
assert.equal(above.sugarG, 0);
assert.equal(above.finalLitres, 20);
assert.equal(above.bigText, 'No sugar needed');
assert.equal(above.subText,
  '20 L of must at 22 ' + DEC + 'Brix already carries 14.3% potential, above the 12% target');
close(above.currentAbv, 14.273678841326303, 1e-9);

// ---- The published worked example from the cited winemaking reference:
// 12 litres of must raised from 83 g/L to 242 g/L of sugar needs 2,248 g and
// becomes 13.4 litres, at 1,600 g of sugar per extra litre.
const published = C.sugarAddition(12, 83, 242);
close(published.sugarG, 2248.011782032401, 1e-12);
close(published.finalLitres, 13.40500736377025, 1e-12);
close(published.finalGpl, 242, 1e-12);
close(12 + published.sugarG / 1600, published.finalLitres, 1e-15);
assert.equal(C.sugarAddition(12, 242, 242).sugarG, 0, 'a must at the target needs nothing');
assert.equal(C.sugarAddition(12, 250, 242).sugarG, 0, 'a must above the target is never diluted');

// ---- Round trips: after the addition the must is exactly at the target.
const seeded = (() => {
  let state = 20261211;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
})();
let roundTrips = 0;
for (let index = 0; index < 300; index += 1) {
  const litresValue = 0.5 + seeded() * 9999.5;
  const targetGpl = 16.83 * (4 + seeded() * 16);
  const currentGpl = targetGpl * seeded() * 0.9;
  const step = C.sugarAddition(litresValue, currentGpl, targetGpl);
  close(step.finalGpl, targetGpl, 1e-10);
  close(step.finalLitres, litresValue + step.sugarG / 1600, 1e-12);
  close(litresValue * currentGpl + step.sugarG, step.finalLitres * targetGpl, 1e-9 * litresValue);
  assert.ok(step.sugarG >= 0);
  roundTrips += 1;
}
assert.equal(roundTrips, 300);

// ---- Boundaries: the limits are inclusive, one step past is not.
assert.equal(planFailure('0.49', 'l', '18', 'brix', '12'),
  'Enter a must volume between 0.5 and 10,000 litres.');
assert.equal(plan('0.5', 'l', '18', 'brix', '12').volumeText, '0.5 L');
assert.equal(planFailure('10000.1', 'l', '18', 'brix', '12'),
  'Enter a must volume between 0.5 and 10,000 litres.');
assert.equal(plan('10000', 'l', '18', 'brix', '12').volumeText, '10,000 L');
assert.equal(planFailure('20', 'l', '40.1', 'brix', '12'),
  'Enter a sugar reading between 0 and 40 degrees Brix.');
close(plan('20', 'l', '40', 'brix', '12').sugarGpl, 471.4952093667149, 1e-9);
assert.equal(planFailure('20', 'l', '1.1791', 'sg', '12'),
  'Enter a specific gravity between 1.000 and 1.179.');
close(plan('20', 'l', '1.179', 'sg', '20').sugarGpl, 471.95, 1e-3);
assert.equal(planFailure('20', 'l', '471.1', 'gpl', '12'),
  'Enter a sugar concentration between 0 and 471 g/L.');
close(plan('20', 'l', '471', 'gpl', '20').sugarGpl, 471, 1e-12);
assert.equal(planFailure('20', 'l', '18', 'brix', '3.9'),
  'Enter a target between 4% and 20% alcohol by volume.');
assert.equal(planFailure('20', 'l', '18', 'brix', '20.1'),
  'Enter a target between 4% and 20% alcohol by volume.');
close(plan('20', 'l', '18', 'brix', '4').sugarG, 0, 1e-12);
close(plan('20', 'l', '0', 'brix', '12').sugarG, 4622.700352, 1e-9);

// ---- Units are case-insensitive and convertible both ways.
assert.equal(plan('1', 'GAL', '18', 'BRIX', '12').volumeAltText, '3.785 L');
assert.equal(plan('1', 'L', '18', 'BRIX', '12').volumeAltText, '0.264 gal');
close(plan('1', 'gal', '18', 'brix', '12').volumeLitres, 3.785411784, 1e-12);
assert.equal(plan('3.785411784', 'l', '18', 'brix', '12').volumeAltText, '1 gal');
assert.equal(plan('20', 'l', '1.083', 'sg', '12').sugarLabel, 'SG 1.083');
assert.equal(plan('20', 'l', '200', 'gpl', '12').sugarLabel, '200 g/L');

// ---- Validation.
assert.equal(planFailure('', 'l', '18', 'brix', '12'), 'Enter the must volume.');
assert.equal(planFailure('   ', 'l', '18', 'brix', '12'), 'Enter the must volume.');
assert.equal(planFailure('twenty', 'l', '18', 'brix', '12'),
  'Enter the must volume as a number, such as 20 or 5.3.');
assert.equal(planFailure('1e2', 'l', '18', 'brix', '12'),
  'Enter the must volume as a number, such as 20 or 5.3.');
assert.equal(planFailure('0', 'l', '18', 'brix', '12'), 'Enter a must volume above zero.');
assert.equal(planFailure('-5', 'l', '18', 'brix', '12'), 'Enter a must volume above zero.');
assert.equal(planFailure('20', 'oz', '18', 'brix', '12'), 'Pick the volume unit.');
assert.equal(planFailure('20', 'l', '', 'brix', '12'), 'Enter the sugar reading.');
assert.equal(planFailure('20', 'l', 'ripe', 'brix', '12'),
  'Enter the sugar reading as a number, such as 21, 1.090 or 210.');
assert.equal(planFailure('20', 'l', '-1', 'brix', '12'),
  'Enter a sugar reading between 0 and 40 degrees Brix.');
assert.equal(planFailure('20', 'l', '0.995', 'sg', '12'),
  'Enter a specific gravity between 1.000 and 1.179.');
assert.equal(planFailure('20', 'l', '18', 'plato', '12'), 'Pick the sugar unit.');
assert.equal(planFailure('20', 'l', '18', 'brix', ''), 'Enter the target alcohol.');
assert.equal(planFailure('20', 'l', '18', 'brix', 'dry'),
  'Enter the target alcohol as a number, such as 12 or 13.5.');
assert.equal(plan(' 20 ', 'l', ' 18 ', 'brix', ' 12 ').volumeText, '20 L', 'surrounding spaces are trimmed');
assert.equal(plan('1,000', 'l', '18', 'brix', '12').volumeText, '1,000 L', 'grouped thousands are accepted');
assert.equal(plan('.5', 'l', '18', 'brix', '12').volumeText, '0.5 L', 'a leading decimal point is accepted');

// ---- The catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(record.name, 'Wine Chaptalization Calculator');
assert.equal(record.category, 'Food');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.method.length > 900, 'method paragraph describes the model and its limits');
assert.equal(record.sources.length, 3);
for (const source of record.sources) {
  assert.ok(source.title.length > 40, 'source title is specific');
  assert.ok(/^https?:\/\/[^\s]+$/.test(source.url), 'source url is absolute: ' + source.url);
}
assert.ok(record.sources.some((source) => /16\.83/.test(source.title)), 'the conversion ratio is cited');
assert.ok(record.sources.some((source) => /1,600 g/.test(source.title)), 'the volume factor is cited');
assert.equal(record.testCases.length, 43);
assert.equal(record.testCases.filter((test) => test.kind === 'golden').length, 12);
assert.equal(record.testCases.filter((test) => test.kind === 'boundary').length, 12);
assert.equal(record.testCases.filter((test) => test.kind === 'validation').length, 19);
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are unique');
for (const tag of record.tags) assert.equal(tag, tag.toLowerCase(), 'tags are lowercase');
for (const tag of ['food', 'winemaking', 'wine', 'chaptalization', 'sugar', 'brix']) {
  assert.ok(record.tags.includes(tag), 'tag present: ' + tag);
}
for (const alias of ['Chaptalization Calculator', 'Wine Sugar Addition Calculator', 'Must Enrichment Calculator']) {
  assert.ok(record.aliases.includes(alias), 'alias present: ' + alias);
}

// ---- Catalog-wide uniqueness and the growth pins.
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
assert.equal(catalog.tools.length, 2904, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2642, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Food').length, 73, 'Food count');

// ---- Replay every catalog case.
const pick = (result, key) => {
  switch (key) {
    case 'sugarG': return result.sugarG;
    case 'sugarGpl': return result.sugarGpl;
    case 'targetGpl': return result.targetGpl;
    case 'currentAbv': return result.currentAbv;
    case 'finalL': return result.finalLitres;
    case 'addedPerL': return result.addedPerLitre;
    default: throw new Error('unknown expected key: ' + key);
  }
};
let replayed = 0;
for (const testCase of record.testCases) {
  const input = testCase.input;
  const call = () => C.plan(input.volume, input.volumeUnit, input.sugar, input.sugarUnit, input.target);
  if (testCase.kind === 'validation' || (testCase.expected && 'expectedError' in testCase.expected)) {
    assert.equal(failure(call), testCase.expected.expectedError, testCase.name);
    replayed += 1;
    continue;
  }
  const result = call();
  for (const [key, want] of Object.entries(testCase.expected)) {
    const actual = pick(result, key);
    assert.ok(Math.abs(actual - want) <= Math.abs(want) * 2e-5 + 1e-9,
      testCase.name + ': ' + key + ' got ' + actual + ' want ' + want);
  }
  replayed += 1;
}
assert.equal(replayed, record.testCases.length);

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 10, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
for (const id of ['volume', 'sugar', 'target']) {
  assert.ok(new RegExp('<label for="' + id + '"').test(html), 'control has a visible label: ' + id);
}
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/role="status"/.test(html), 'copy feedback is announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:46px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/inputmode="decimal"/.test(html), 'a numeric keyboard is offered on touch');
const options = [...html.matchAll(/<option value="([a-z]+)"/g)].map((match) => match[1]);
assert.equal(options.length, 5, 'two volume units and three sugar units');
for (const value of ['l', 'gal', 'brix', 'sg', 'gpl']) {
  assert.equal(options.filter((option) => option === value).length, 1, 'one option: ' + value);
}
assert.ok(/<option value="l" selected>/.test(html) && /<option value="brix" selected>/.test(html),
  'the defaults are marked selected');
assert.ok(/<th|<table/.test(html) === false, 'no table needs a scroll container');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('wine chaptalization calculator: 4 golden plans, the published 1,600 g/L example, 300 mass-balance round trips, 43 catalog cases and the page contract pass');
