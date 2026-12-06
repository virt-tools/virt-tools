/* Mead must calculator: honey-to-gravity arithmetic, the target-ABV reverse
   direction, metric and US units, formatting, validation messages, catalog
   replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'mead-must-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* mead-must-core:start */';
const endMarker = '/* mead-must-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = MeadMustCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const honeyPlan = (volume, volumeUnit, honey, massUnit) => plain(C.planFromHoney(volume, volumeUnit, honey, massUnit));
const abvPlan = (volume, volumeUnit, abv) => plain(C.planForAbv(volume, volumeUnit, abv));
const close = (actual, want, relative = 1e-12) =>
  assert.ok(Math.abs(actual - want) <= Math.abs(want) * relative + 1e-12, actual + ' vs ' + want);
const failure = (fn) => {
  try { fn(); } catch (error) { return error.message; }
  return null;
};
const honeyFailure = (volume, volumeUnit, honey, massUnit) =>
  failure(() => C.planFromHoney(volume, volumeUnit, honey, massUnit));
const abvFailure = (volume, volumeUnit, abv) =>
  failure(() => C.planForAbv(volume, volumeUnit, abv));

// ---- Exported contract.
assert.equal(C.POINTS_PER_LB_GAL, 35);
assert.equal(C.ABV_FACTOR, 131.25);
assert.equal(C.KG_PER_LB, 0.45359237);
assert.equal(C.MIN_VOLUME_L, 0.1);
assert.equal(C.MAX_VOLUME_L, 10000);
assert.equal(C.MIN_ABV, 0.5);
assert.equal(C.MAX_ABV, 20);
assert.equal(C.MAX_HONEY_KG, 1000);
assert.equal(C.MAX_OG, 1.2);
assert.equal(C.DEFAULT_VOLUME, '5');
assert.equal(C.DEFAULT_VOLUME_UNIT, 'gal');
assert.equal(C.DEFAULT_HONEY, '15');
assert.equal(C.DEFAULT_MASS_UNIT, 'lb');
assert.equal(C.DEFAULT_ABV, '12');
assert.deepEqual(plain(C.MODES), ['from-honey', 'target-abv']);

// ---- Formatting: trailing zeros trimmed, thousands grouped.
assert.equal(C.format(0, 2), '0');
assert.equal(C.format(3, 2), '3');
assert.equal(C.format(6.8, 2), '6.8');
assert.equal(C.format(1234.5678, 2), '1,234.57');
assert.equal(C.format(10000, 3), '10,000');
assert.equal(C.ogText(1.07), '1.070');
assert.equal(C.ogText(1.105), '1.105');

// ---- Golden conversions: 35 points per pound per gallon.
const golden = [
  ['5', 'gal', '15', 'lb', { og: 1.105, points: 105, abv: 13.78125, honeyLb: 15, lbPerGal: 3 }],
  ['5', 'gal', '10', 'lb', { og: 1.07, points: 70, abv: 9.1875, honeyLb: 10, lbPerGal: 2 }],
  ['1', 'gal', '1', 'lb', { og: 1.035, points: 35, abv: 4.59375, honeyLb: 1, lbPerGal: 1 }],
  ['20', 'l', '6', 'kg', { og: 1.087626746746203, points: 87.62674674620298, abv: 11.501010510439153, honeyLb: 13.227735731092654, lbPerGal: 2.5036213356057995 }],
  ['10', 'l', '1', 'kg', { og: 1.0292089155820676, points: 29.208915582067657, abv: 3.833670170146375, honeyLb: 2.2046226218487757, lbPerGal: 0.834540445201933 }]
];
for (const [volume, volumeUnit, honey, massUnit, want] of golden) {
  const result = honeyPlan(volume, volumeUnit, honey, massUnit);
  for (const [key, value] of Object.entries(want)) close(key === 'lbPerGal' ? result.poundsPerGallon : result[key], value, 1e-12);
  assert.equal(result.ogText, result.og.toFixed(3), 'gravity is shown to three decimals');
}
const classic = honeyPlan('5', 'gal', '15', 'lb');
assert.equal(classic.bigText, 'OG 1.105');
assert.equal(classic.subText, '5 gal must from 15 lb: OG 1.105, 13.8% ABV');
assert.equal(classic.summaryText, classic.subText);
assert.equal(classic.pointsText, '105');
assert.equal(classic.poundsPerGallonText, '3 lb/gal');
assert.equal(classic.honeyText, '15 lb (6.8 kg)');
assert.equal(classic.volumeText, '5 gal');
assert.equal(classic.volumeAltText, '18.927 L');
assert.equal(classic.abvText, '13.8%');
const metric = honeyPlan('20', 'l', '6', 'kg');
assert.equal(metric.volumeText, '20 L');
assert.equal(metric.volumeAltText, '5.283 gal');
assert.equal(metric.honeyText, '13.23 lb (6 kg)');
const small = honeyPlan('10', 'l', '1', 'kg');
assert.equal(small.honeyText, '2.2 lb (1 kg)');

// ---- Reverse direction: target alcohol to honey.
const target = abvPlan('5', 'gal', '12');
close(target.abv, 12, 1e-12);
close(target.points, 91.42857142857142, 1e-12);
close(target.honeyLb, 13.06122448979592, 1e-12);
close(target.honeyKg, 5.924471771428573, 1e-12);
assert.equal(target.bigText, '13.06 lb');
assert.equal(target.subText, '12% ABV target for 5 gal: 13.06 lb, OG 1.091');
assert.equal(target.abvText, '12%');
const metricTarget = abvPlan('20', 'l', '18');
assert.equal(metricTarget.bigText, '9.39 kg');
assert.equal(metricTarget.subText, '18% ABV target for 20 L: 9.39 kg, OG 1.137');
close(metricTarget.honeyKg, 9.390479201977206, 1e-12);
const light = abvPlan('1', 'gal', '5');
close(light.honeyLb, 1.08843537414966, 1e-12);
close(light.og, 1.0380952380952382, 1e-12);

// ---- Boundaries: the ceilings are inclusive, one step past is not.
assert.equal(honeyFailure('5', 'gal', '28.58', 'lb'),
  'That much honey would start the must above 1.200; reduce the honey or increase the batch volume.');
const edge = honeyPlan('5', 'gal', '28.5714', 'lb');
assert.ok(edge.og <= C.MAX_OG + 1e-6, 'a 1.200 must is accepted');
assert.equal(edge.ogText, '1.200');
assert.equal(honeyFailure('0.09', 'l', '0.01', 'kg'), 'Enter a batch volume between 0.1 and 10,000 litres.');
assert.equal(honeyFailure('10000.1', 'l', '1', 'kg'), 'Enter a batch volume between 0.1 and 10,000 litres.');
assert.equal(honeyPlan('0.1', 'l', '0.01', 'kg').volumeText, '0.1 L');
assert.equal(honeyPlan('10000', 'l', '1000', 'kg').volumeText, '10,000 L');
assert.equal(honeyFailure('5', 'gal', '1000.1', 'kg'),
  'That is above 1,000 kg of honey, the most this planner covers.');
assert.equal(abvFailure('5', 'gal', '0.49'), 'Enter a target between 0.5% and 20% alcohol by volume.');
assert.equal(abvFailure('5', 'gal', '20.01'), 'Enter a target between 0.5% and 20% alcohol by volume.');
close(abvPlan('5', 'gal', '20').abv, 20, 1e-12);
close(abvPlan('5', 'gal', '0.5').abv, 0.5, 1e-12);
assert.equal(abvFailure('10000', 'l', '20'), 'That batch would need more than 1,000 kg of honey; split it into smaller batches.');

// ---- Unit identities.
close(C.L_PER_GAL, 3.785411784, 1e-15);
const oneGallon = honeyPlan('1', 'gal', '0.45359237', 'kg');
close(oneGallon.litres, 3.785411784, 1e-12);
const oneLitre = honeyPlan('1', 'l', '0.1', 'kg');
assert.equal(oneLitre.volumeAltText, '0.264 gal');
close(honeyPlan('1', 'L', '1', 'LB').honeyLb, 1, 1e-12);
assert.equal(honeyPlan('1', 'GAL', '1', 'lb').poundsPerGallon, 1, 'volume units are case-insensitive');

// ---- Seeded round trips across the whole working range.
const seeded = (() => {
  let state = 20261130;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
})();
let roundTrips = 0;
for (let index = 0; index < 300; index += 1) {
  const litres = 0.1 + seeded() * 9999.9;
  const kg = Math.min(999, Math.max(0.01, litres * (0.015 + seeded() * 0.4)));
  const result = C.planFromHoney(String(litres), 'l', String(kg), 'kg');
  const expectedPoints = 35 * (kg / C.KG_PER_LB) / (litres / C.L_PER_GAL);
  close(result.points, expectedPoints, 1e-10);
  close(result.og, 1 + expectedPoints / 1000, 1e-10);
  close(result.abv, expectedPoints / 1000 * 131.25, 1e-10);
  const back = C.planForAbv(String(litres), 'l', String(result.abv));
  close(back.abv, result.abv, 1e-9);
  close(back.honeyKg, kg, 1e-9);
  roundTrips += 1;
}
assert.equal(roundTrips, 300);

// ---- Validation.
assert.equal(honeyFailure('', 'gal', '15', 'lb'), 'Enter a batch volume.');
assert.equal(honeyFailure('   ', 'gal', '15', 'lb'), 'Enter a batch volume.');
assert.equal(honeyFailure('0', 'gal', '15', 'lb'), 'Enter a batch volume above zero.');
assert.equal(honeyFailure('five', 'gal', '15', 'lb'), 'Enter the batch volume as a number, such as 5 or 18.9.');
assert.equal(honeyFailure('1e1', 'gal', '15', 'lb'), 'Enter the batch volume as a number, such as 5 or 18.9.');
assert.equal(honeyFailure('5', 'oz', '15', 'lb'), 'Pick the volume unit.');
assert.equal(honeyFailure('5', 'gal', '', 'lb'), 'Enter the honey weight.');
assert.equal(honeyFailure('5', 'gal', '-1', 'lb'), 'Enter a honey weight above zero.');
assert.equal(honeyFailure('5', 'gal', '1,5', 'lb'), 'Enter the honey weight as a number, such as 15 or 6.8.');
assert.equal(honeyFailure('5', 'gal', '15', 'oz'), 'Pick the honey unit.');
assert.equal(abvFailure('5', 'gal', ''), 'Enter a target alcohol percentage.');
assert.equal(abvFailure('5', 'gal', 'strong'), 'Enter the target alcohol as a number, such as 12 or 14.5.');
assert.equal(honeyPlan(' 5 ', 'gal', ' 15 ', 'lb').ogText, '1.105', 'surrounding spaces are trimmed');
assert.equal(honeyPlan('1,500', 'gal', '15', 'lb').volumeText, '1,500 gal', 'grouped thousands are accepted');
assert.equal(honeyPlan('.5', 'gal', '1', 'lb').volumeText, '0.5 gal', 'a leading decimal point is accepted');

// ---- The catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(record.name, 'Mead Must Calculator');
assert.equal(record.category, 'Food');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.method.length > 700, 'method paragraph describes the model');
assert.equal(record.sources.length, 2);
for (const source of record.sources) {
  assert.ok(source.title.length > 20, 'source title is specific');
  assert.ok(/^https:\/\//.test(source.url), 'source url is https: ' + source.url);
}
assert.equal(record.testCases.length, 22);
assert.equal(record.testCases.filter((test) => test.kind === 'golden').length, 8);
assert.equal(record.testCases.filter((test) => test.kind === 'boundary').length, 6);
assert.equal(record.testCases.filter((test) => test.kind === 'validation').length, 8);
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are unique');
for (const tag of record.tags) assert.equal(tag, tag.toLowerCase(), 'tags are lowercase');
for (const tag of ['food', 'brewing', 'mead', 'honey', 'original-gravity', 'abv']) {
  assert.ok(record.tags.includes(tag), 'tag present: ' + tag);
}
for (const alias of ['Mead Calculator', 'Honey Must Calculator', 'Mead Gravity Calculator']) {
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
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2515, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Food').length, 68, 'Food count');

// ---- Replay every catalog case.
const pick = (result, key) => {
  switch (key) {
    case 'og': return result.og;
    case 'points': return result.points;
    case 'abv': return result.abv;
    case 'honeyLb': return result.honeyLb;
    case 'honeyKg': return result.honeyKg;
    case 'lbPerGal': return result.poundsPerGallon;
    default: throw new Error('unknown expected key: ' + key);
  }
};
let replayed = 0;
for (const testCase of record.testCases) {
  const input = testCase.input;
  const call = () => (input.mode === 'target-abv'
    ? abvFailure(input.volume, input.volumeUnit, input.abv)
    : honeyFailure(input.volume, input.volumeUnit, input.honey, input.massUnit));
  if (testCase.kind === 'validation' || 'expectedError' in testCase.expected) {
    assert.equal(call(), testCase.expected.expectedError, testCase.name);
    replayed += 1;
    continue;
  }
  const result = input.mode === 'target-abv'
    ? C.planForAbv(input.volume, input.volumeUnit, input.abv)
    : C.planFromHoney(input.volume, input.volumeUnit, input.honey, input.massUnit);
  for (const [key, want] of Object.entries(testCase.expected)) {
    const actual = pick(result, key);
    assert.ok(Math.abs(actual - want) <= Math.abs(want) * 2e-5 + 1e-12,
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
for (const id of ['volume', 'amount', 'mode']) {
  assert.ok(new RegExp('<label for="' + id + '"').test(html), 'control has a visible label: ' + id);
}
assert.ok(/id="amount-label"/.test(html), 'the changing input has a distinct label id');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/role="status"/.test(html), 'copy feedback is announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:46px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/inputmode="decimal"/.test(html), 'a numeric keyboard is offered on touch');
assert.ok(/els\.amountUnit\.hidden = targetMode/.test(html), 'the honey unit hides in target mode');
const options = [...html.matchAll(/<option value="([a-z-]+)"/g)].map((match) => match[1]);
assert.equal(options.length, 6, 'two volume units, two mass units and two modes');
assert.equal(options.filter((id) => id === 'gal').length, 1);
assert.equal(options.filter((id) => id === 'l').length, 1);
assert.equal(options.filter((id) => id === 'lb').length, 1);
assert.equal(options.filter((id) => id === 'kg').length, 1);
assert.ok(/<option value="from-honey" selected>/.test(html) && /<option value="target-abv">/.test(html),
  'the default mode is marked selected');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('mead must calculator: 8 golden plans, 300 round trips, 22 catalog cases and the page contract pass');
