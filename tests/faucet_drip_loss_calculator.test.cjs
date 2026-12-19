/* Faucet drip loss: an independent volume oracle, a 3,200-point sweep with
   invariants, the catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'faucet-drip-loss-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* drip-core:start */';
const endMarker = '/* drip-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn DripCore;\n})', { filename: 'drip-core.js' })();

// ---- Independent oracle. It counts millilitres per day first, then converts
// with millilitres per US gallon (3,785.411784) rather than the page's litres
// per gallon, and formats every string with its own helpers.
const ML_PER_DAY_PER_DRIP = 1440;          // one drip a minute for a day
const ML_PER_US_GALLON = 3785.411784;     // 3.785411784 L x 1,000 mL
const roundHalfUp = (value, places) => {
  const p = Math.pow(10, places);
  return Math.floor(value * p + 0.5) / p;
};
const fixed = (value, places) => Number(value).toFixed(places);
const showText = (value, places) => {
  let text = fixed(value, places);
  if (text.includes('.')) text = text.replace(/0+$/, '').replace(/\.$/, '');
  return text === '-0' ? '0' : text;
};
const grouped = (value) => fixed(value, 0).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const amountText = (value) => {
  if (value >= 1000) return grouped(roundHalfUp(value, 0));
  if (value >= 100) return showText(roundHalfUp(value, 1), 1);
  if (value >= 1) return showText(roundHalfUp(value, 2), 2);
  return showText(roundHalfUp(value, 3), 3);
};
const moneyText = (value) => value >= 1000
  ? '$' + grouped(roundHalfUp(value, 0))
  : '$' + fixed(roundHalfUp(value, 2), 2);

const oracle = (drips, drop, faucets, price) => {
  const millilitresPerDay = drips * ML_PER_DAY_PER_DRIP * drop * faucets;
  const dailyLitres = millilitresPerDay / 1000;
  const dailyGallons = millilitresPerDay / ML_PER_US_GALLON;
  const yearLitres = dailyLitres * 365;
  const monthLitres = dailyLitres * 30;
  const yearGallons = dailyGallons * 365;
  const monthGallons = dailyGallons * 30;
  const cost = yearGallons / 1000 * price;
  return {
    dailyLitres, dailyGallons, monthLitres, monthGallons, yearLitres, yearGallons, cost,
    big: amountText(yearGallons) + ' US gal a year',
    sub: amountText(dailyLitres) + ' L a day at ' + showText(roundHalfUp(drips, 2), 2) + ' ' +
      (drips === 1 ? 'drip' : 'drips') + ' a minute of ' + showText(roundHalfUp(drop, 3), 3) + ' mL across ' +
      showText(roundHalfUp(faucets, 0), 0) + (faucets === 1 ? ' faucet' : ' faucets') + '.',
    dailyText: amountText(dailyLitres) + ' L (' + amountText(dailyGallons) + ' US gal)',
    monthText: amountText(monthLitres) + ' L (' + amountText(monthGallons) + ' US gal)',
    yearText: amountText(yearLitres) + ' L (' + amountText(yearGallons) + ' US gal)',
    dripsPerDayText: grouped(roundHalfUp(drips * 1440 * faucets, 0)),
    dripsPerYearText: grouped(roundHalfUp(drips * 1440 * faucets * 365, 0)),
    costText: moneyText(cost),
  };
};

const near = (a, b, scale, label) => {
  assert.ok(Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(scale)), label + ': ' + a + ' vs ' + b);
};

let seed = 20261214;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};

// ---- Random sweep: values, formatted text and the scaling invariants.
let trials = 0;
for (let i = 0; i < 3200; i += 1) {
  const drips = roundHalfUp(random() * 300, 2);
  const drop = 0.05 + random() * 0.95;
  const faucets = 1 + Math.floor(random() * 20);
  const price = random() * 100;
  const result = C.calculate({ drips: String(drips), drop: String(drop), faucets: String(faucets), price: String(price) });
  const expect = oracle(drips, drop, faucets, price);

  near(result.dailyLitres, expect.dailyLitres, expect.dailyLitres, 'daily litres at trial ' + i);
  near(result.dailyGallons, expect.dailyGallons, expect.dailyGallons, 'daily gallons at trial ' + i);
  near(result.monthLitres, expect.monthLitres, expect.monthLitres, 'month litres at trial ' + i);
  near(result.monthGallons, expect.monthGallons, expect.monthGallons, 'month gallons at trial ' + i);
  near(result.yearLitres, expect.yearLitres, expect.yearLitres, 'year litres at trial ' + i);
  near(result.yearGallons, expect.yearGallons, expect.yearGallons, 'year gallons at trial ' + i);
  near(result.cost, expect.cost, expect.cost, 'cost at trial ' + i);

  // Structural invariants that do not depend on the oracle.
  near(result.yearLitres, result.dailyLitres * 365, result.yearLitres, 'year is 365 days at trial ' + i);
  near(result.monthLitres, result.dailyLitres * 30, result.monthLitres, 'month is 30 days at trial ' + i);
  near(result.yearGallons, result.dailyGallons * 365, result.yearGallons, 'year gallons at trial ' + i);
  near(result.cost, result.yearGallons / 1000 * price, Math.max(1, result.cost), 'cost follows the price at trial ' + i);
  near(result.yearLitres / result.yearGallons, 3.785411784, 3.785411784, 'litres per gallon at trial ' + i);

  assert.equal(result.big, expect.big, 'headline at trial ' + i);
  assert.equal(result.sub, expect.sub, 'subline at trial ' + i);
  assert.equal(result.dailyText, expect.dailyText, 'daily text at trial ' + i);
  assert.equal(result.monthText, expect.monthText, 'month text at trial ' + i);
  assert.equal(result.yearText, expect.yearText, 'year text at trial ' + i);
  assert.equal(result.dripsPerDayText, expect.dripsPerDayText, 'drips per day text at trial ' + i);
  assert.equal(result.dripsPerYearText, expect.dripsPerYearText, 'drips per year text at trial ' + i);
  assert.equal(result.costText, expect.costText, 'cost text at trial ' + i);
  assert.deepEqual(result.rows, [
    ['Water per day', expect.dailyText],
    ['Drips per day', expect.dripsPerDayText],
    ['Water per month (30 days)', expect.monthText],
    ['Water per year', expect.yearText],
    ['Drips per year', expect.dripsPerYearText],
    ['Water and sewer cost per year', expect.costText],
  ], 'row order at trial ' + i);

  // Twice the drips must waste twice the water at the same drop and price.
  const doubled = C.calculate({ drips: String(drips * 2), drop: String(drop), faucets: String(faucets), price: String(price) });
  near(doubled.yearLitres, 2 * result.yearLitres, 2 * result.yearLitres, 'doubling drips at trial ' + i);
  near(doubled.cost, 2 * result.cost, Math.max(1, 2 * result.cost), 'doubling cost at trial ' + i);
  assert.ok(doubled.yearGallons >= result.yearGallons, 'more drips waste more at trial ' + i);

  trials += 1;
}
assert.equal(trials, 3200, 'the random sweep ran');

// ---- Zero is accepted and returns zeros, not an error.
const none = C.calculate({ drips: '0', drop: '0.25', faucets: '1', price: '10' });
assert.equal(none.big, '0 US gal a year');
assert.equal(none.costText, '$0.00');
assert.equal(none.dripsPerYearText, '0');
assert.equal(none.rows.length, 6);

// ---- Catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(record.name, 'Faucet Drip Water Loss Calculator');
assert.equal(record.category, 'Home Systems');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.method.length > 1500, 'method paragraph describes the behaviour');
for (const needle of ['1,440', '3.785411784', '15,140', '3,000', '0.05 to 1 mL', 'no storage, uploads or network']) {
  assert.ok(record.method.includes(needle), 'method names ' + needle);
}
assert.equal(record.sources.length, 2);
for (const source of record.sources) {
  assert.ok(/^https:\/\//.test(source.url), 'source URL is https');
  assert.ok(source.title.length > 60, 'source title is specific');
}
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are unique');
for (const tag of record.tags) assert.equal(tag, tag.toLowerCase(), 'tags are lowercase');
for (const tag of ['home-systems', 'plumbing', 'water-conservation', 'faucet-drip']) {
  assert.ok(record.tags.includes(tag), 'tag present: ' + tag);
}
assert.equal(record.testCases.length, 30);
assert.equal(record.testCases.filter((test) => test.kind === 'loss').length, 12);
assert.equal(record.testCases.filter((test) => test.kind === 'boundary').length, 8);
assert.equal(record.testCases.filter((test) => test.kind === 'validation').length, 10);
assert.equal(new Set(record.testCases.map((test) => test.name)).size, record.testCases.length, 'case names are unique');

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
assert.equal(catalog.tools.length, 3089, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2827, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Home Systems').length, 79, 'Home Systems count');

// ---- Replay every catalog case.
let replayed = 0;
for (const testCase of record.testCases) {
  const input = testCase.input;
  if (testCase.kind === 'loss' || testCase.kind === 'boundary') {
    const result = C.calculate(input);
    for (const [field, expected] of Object.entries(testCase.expected)) {
      assert.equal(result[field], expected, testCase.name + ' - ' + field);
    }
    const num = (value) => Number(String(value).replace(',', '.'));
    const oracleResult = oracle(num(input.drips), num(input.drop), num(input.faucets), num(input.price));
    assert.equal(result.big, oracleResult.big, testCase.name + ' - oracle headline');
    assert.equal(result.yearText, oracleResult.yearText, testCase.name + ' - oracle year');
    assert.equal(result.costText, oracleResult.costText, testCase.name + ' - oracle cost');
  } else if (testCase.kind === 'validation') {
    assert.throws(() => C.calculate(input), (error) => {
      assert.equal(error.message, testCase.expectedError, testCase.name);
      if (testCase.expectedField) assert.equal(error.field, testCase.expectedField, testCase.name + ' - field');
      return true;
    }, testCase.name);
  } else {
    throw new Error('unknown case kind: ' + testCase.kind);
  }
  replayed += 1;
}
assert.equal(replayed, record.testCases.length);

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 8, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
for (const id of ['in-drips', 'in-drop', 'in-faucets', 'in-price']) {
  assert.ok(new RegExp('<label[^>]*\\bfor="' + id + '"').test(html), 'control has an accessible name: ' + id);
}
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'the error line is an alert');
assert.ok(/aria-describedby="help"/.test(html), 'the inputs point at their help note');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/inputmode="decimal"/.test(html), 'numeric entry opens the number pad on mobile');
assert.ok(/value="10"/.test(html) && /value="0.25"/.test(html), 'the example leak is prefilled');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/class="back"|&larr;/.test(html), 'the shell owns the back link');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('faucet drip loss: ' + trials + ' oracle-checked leaks, ' + replayed + ' catalog cases and the page contract pass');
