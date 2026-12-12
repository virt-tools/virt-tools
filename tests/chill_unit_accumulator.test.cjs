/* Chill units: replay every catalog case through the page's own parsers and core,
   cross-check the Richardson/Utah arithmetic against an independent recomputation, and
   pin the page and catalog contracts. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'chill-unit-accumulator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* chillcore-core:start */';
const endMarker = '/* chillcore-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = ChillUnitCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record present');

const run = (input) => C.analyze(input);

const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};

// ---- Catalog cases: golden values, boundaries and refusals.
assert.ok(record.testCases.length >= 20, 'at least 20 catalog cases');
const kinds = new Set(record.testCases.map((c) => c.kind));
for (const kind of ['golden', 'boundary', 'validation']) assert.ok(kinds.has(kind), 'has ' + kind + ' cases');
let golden = 0;
for (const testCase of record.testCases) {
  const label = testCase.name;
  if (testCase.kind === 'validation') {
    const message = failure(testCase.input);
    assert.ok(message, label + ' is refused');
    assert.ok(message.includes(testCase.expectedError), label + ': got "' + message + '"');
    continue;
  }
  const result = run(testCase.input);
  const expected = testCase.expected;
  assert.equal(result.total, expected.total, label + ' season total');
  assert.equal(result.minimum, expected.minimum, label + ' seasonal minimum');
  assert.equal(result.minimumDay, expected.minimumDay, label + ' minimum day');
  assert.equal(result.sinceInception, expected.sinceInception, label + ' units since the minimum');
  assert.equal(result.daysSinceInception, expected.daysSinceInception, label + ' days after the minimum');
  assert.equal(result.rate === null ? null : C.round(result.rate, 1), expected.rate, label + ' rate');
  assert.equal(C.round(result.meanPerDay, 1), expected.meanPerDay, label + ' mean per day');
  assert.equal(result.negativeDays, expected.negativeDays, label + ' subtracting days');
  assert.equal(result.bestDay, expected.bestDay, label + ' strongest day');
  assert.equal(result.worstDay, expected.worstDay, label + ' weakest day');
  assert.equal(result.daily.length, expected.dailyUnits.length, label + ' daily rows');
  expected.dailyUnits.forEach((units, index) => {
    assert.equal(result.daily[index].units, units, label + ' day ' + (index + 1) + ' units');
  });
  if (expected.target) {
    assert.ok(result.target, label + ' target block');
    assert.equal(result.target.reached, expected.target.reached, label + ' target reached');
    assert.equal(result.target.remaining, expected.target.remaining, label + ' target remaining');
    assert.equal(result.target.daysNeeded, expected.target.daysNeeded, label + ' target days');
  } else {
    assert.equal(result.target, null, label + ' no target block');
  }
  if (testCase.kind === 'golden') golden++;
}
assert.ok(golden >= 8, 'at least eight golden cases');

// ---- Independent recomputation from the model definitions, not the page's branches.
const LADDER = [[1.4, 0], [2.5, 0.5], [9.2, 1], [12.5, 0.5], [16, 0], [18, -0.5], [Infinity, -1]];
const weigh = (c) => {
  for (const [edge, units] of LADDER) if (c < edge || (edge === 18 && c === 18)) return units;
  return -1;
};
const celsius = (value, unit) => (unit === 'c' ? value : ((value - 32) * 5) / 9);
const hoursOf = (high, low) => {
  const out = [];
  const step = (high - low) / 12;
  for (let i = 0; i < 12; i++) out.push(high - step * i);
  for (let i = 0; i < 12; i++) out.push(low + step * i);
  return out;
};
const dayOf = (high, low, unit) => hoursOf(celsius(high, unit), celsius(low, unit)).reduce((sum, t) => sum + weigh(t), 0);
const checkModel = (days, unit, target) => {
  const rows = days.split('\n').filter((line) => line.trim()).map((line) => line.split(',').map(Number));
  const result = run({ days, unit, target: target === undefined ? '' : String(target) });
  const daily = rows.map(([high, low]) => dayOf(high, low, unit));
  assert.equal(result.daily.length, daily.length, 'one row per day');
  daily.forEach((units, index) => {
    assert.equal(result.daily[index].units, units, 'day ' + (index + 1) + ' recomputed');
    assert.equal(units * 2, Math.round(units * 2), 'each daily total is a multiple of half a unit');
    assert.ok(units >= -24 && units <= 24, 'a day lies between -24 and 24 units');
  });
  const total = daily.reduce((sum, value) => sum + value, 0);
  assert.equal(result.total, total, 'the season total is the sum of the days');
  let running = 0;
  let minimum = 0;
  let minimumDay = 0;
  daily.forEach((units, index) => {
    running += units;
    assert.equal(result.daily[index].cumulative, running, 'running total on day ' + (index + 1));
    if (running < minimum) { minimum = running; minimumDay = index + 1; }
  });
  assert.equal(result.minimum, minimum, 'the seasonal minimum is the lowest running total');
  assert.equal(result.minimumDay, minimumDay, 'the first day the minimum was reached');
  const daysAfter = daily.length - minimumDay;
  assert.equal(result.daysSinceInception, daysAfter, 'days after the minimum');
  assert.equal(result.sinceInception, total - minimum, 'units since the minimum');
  assert.equal(result.rate, daysAfter > 0 ? (total - minimum) / daysAfter : null, 'rate after the minimum');
  assert.equal(result.negativeDays, daily.filter((value) => value < 0).length, 'subtracting days');
  if (target !== undefined) {
    const reached = total - minimum >= target;
    assert.equal(result.target.reached, reached, 'the requirement is compared with the units since the minimum');
    assert.equal(result.target.remaining, Math.max(0, target - (total - minimum)), 'remaining units');
    const rate = daysAfter > 0 ? (total - minimum) / daysAfter : null;
    const expectedDays = reached ? 0 : (rate !== null && rate > 0 ? Math.ceil((target - (total - minimum)) / rate) : null);
    assert.equal(result.target.daysNeeded, expectedDays, 'projected days');
  }
  return result;
};
checkModel('6, 6', 'c');
checkModel('20, 20\n6, 6', 'c');
checkModel('10, 0', 'c');
checkModel('6, 6\n20, 20\n20, 20\n6, 6', 'c');
checkModel('12, 3\n11, 1\n9, 0\n4, -6\n2, -8\n18, 6', 'c', 120);
checkModel('50, 32\n54, 41\n61, 43', 'f', 60);
checkModel('-4, -9\n0, -3\n7, 2', 'c', 40);

// ---- Hand anchors written out from the definitions.
assert.equal(C.dayUnits(6, 6), 24);
assert.equal(C.dayUnits(18, 18), -12);
assert.equal(C.dayUnits(18.1, 18.1), -24);
assert.equal(C.dayUnits(9.2, 9.2), 12);
assert.equal(C.dayUnits(1.4, 1.4), 12);
assert.equal(C.dayUnits(1.39, 1.39), 0);
assert.equal(C.dayUnits(10, 0), 19.5);
assert.equal(C.dayUnits(-5, -20), 0);
assert.equal(C.toCelsius(32, 'f'), 0);
assert.equal(C.toCelsius(68, 'f'), 20);
assert.ok(Math.abs(C.toCelsius(50, 'f') - 10) < 1e-12);
const celsiusAnchors = run({ days: '10, 0', unit: 'c', target: '' });
const fahrenheitAnchors = run({ days: '50, 32', unit: 'f', target: '' });
assert.equal(celsiusAnchors.total, fahrenheitAnchors.total, 'the unit choice only converts the input');
assert.equal(celsiusAnchors.daily[0].units, 19.5, 'the mild day from the model table');
// Switching units in the textarea must not move the season total, even when a value sits on a band edge.
const sample = html.match(/<textarea id="days"[^>]*>([\s\S]*?)<\/textarea>/)[1];
const inCelsius = run({ days: sample, unit: 'c', target: '' });
const inFahrenheit = run({ days: C.convertSeriesText(sample, 'c', 'f'), unit: 'f', target: '' });
assert.equal(inCelsius.total, 286, 'the sample season in Celsius');
assert.equal(inFahrenheit.total, inCelsius.total, 'the converted sample keeps the same total');
inCelsius.daily.forEach((row, index) => {
  assert.equal(inFahrenheit.daily[index].units, row.units, 'day ' + (index + 1) + ' survives the unit switch');
});

// ---- Hourly synthesis and weights.
const hours = C.hourly(10, 0);
assert.equal(hours.length, 24, '24 hourly values');
assert.equal(hours[0], 10, 'the high starts the day');
assert.equal(hours[12], 0, 'the low sits twelve hours later');
assert.ok(Math.abs(hours[23] - (10 - 10 / 12)) < 1e-12, 'the last hour is one step below the high');
assert.equal(C.weight(6), 1);
assert.equal(C.weight(2.5), 1);
assert.equal(C.weight(2.4), 0.5);
assert.equal(C.weight(9.1), 1);
assert.equal(C.weight(9.2), 0.5);
assert.equal(C.weight(12.5), 0);
assert.equal(C.weight(16), -0.5);
assert.equal(C.weight(18), -0.5);
assert.equal(C.weight(18.01), -1);
assert.equal(C.weight(-12), 0);

// ---- Parsing and unit conversion of the textarea.
const parsed = C.analyze({ days: ' 6,6 \n\n7 2\n-3, -8 ', unit: 'c', target: '' });
assert.equal(parsed.days, 3, 'blank lines are ignored and spaces separate values');
const converted = C.convertSeriesText('10, 0\n6, 6', 'c', 'f');
assert.equal(converted, '50, 32\n42.8, 42.8', 'the table converts to Fahrenheit');
assert.equal(C.convertSeriesText('10, 0\n?', 'c', 'f'), null, 'an unreadable row blocks the conversion');
assert.equal(C.formatNumber(0.04), '0', 'rounded zero is printed as zero');
assert.equal(C.formatNumber(-0.04), '0', 'a rounded negative zero prints as zero');
assert.equal(C.round(11.895833, 1), 11.9, 'rates round to one decimal');

// ---- Page contract: the form, the readable outputs and the controls.
const ids = ['chill-form', 'days', 'unit', 'target', 'error', 'results', 'summary', 'summary-sub', 'rows',
  'target-block', 'target-title', 'target-text', 'warn', 'table-body', 'reset'];
for (const id of ids) assert.ok(html.includes('id="' + id + '"'), 'element ' + id);
for (const id of ['days', 'unit', 'target']) {
  assert.ok(html.includes('for="' + id + '"'), 'label for ' + id);
  assert.ok(html.includes('aria-describedby="' + id + '-hint"'), 'hint for ' + id);
}
assert.ok(/<form id="chill-form" novalidate>/.test(html), 'the form is present');
assert.equal((html.match(/<script\b/g) || []).length, 3, 'theme-init, app.js and the tool script');
assert.ok(html.includes('role="alert"'), 'the error box announces itself');
assert.ok(html.includes('aria-live="polite"'), 'the summary is a live region');
assert.ok(/<select id="unit"/.test(html), 'the unit is a select');
assert.ok(html.includes('<option value="c" selected>°C</option>'), 'Celsius is the default unit');
assert.ok(html.includes('<option value="f">°F</option>'), 'Fahrenheit is offered');
assert.ok(/<input id="target" type="text" inputmode="decimal"/.test(html), 'the requirement is a decimal field');
assert.ok(/id="target" type="text" inputmode="decimal" autocomplete="off" value="800"/.test(html), 'the requirement defaults to 800');
assert.equal((html.match(/^[-\d.]+, [-\d.]+$/gm) || []).length >= 20, true, 'the sample season has at least twenty days');
assert.ok(!/https?:\/\//.test(html.slice(html.indexOf('<body>'))), 'no network references in the body');
assert.ok(!/localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(html), 'no storage or network calls');
assert.ok(html.includes('<script src="/assets/theme-init.js"></script>'), 'the theme loads before paint');
assert.ok(html.includes('<script src="/assets/app.js"></script>'), 'the shared header script is included');
assert.ok(/class="note"/.test(html), 'the limits are written out under the tool');

// ---- Catalog record.
assert.equal(record.name, 'Chill Unit Accumulator');
assert.equal(record.category, 'Environment');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.sources.length, 2, 'two published sources');
assert.deepEqual(record.sources.map((s) => s.url), [
  'https://journals.ashs.org/view/journals/hortsci/9/4/article-p331.xml',
  'https://fruitsandnuts.ucdavis.edu/about-chilling-hours-units-and-portions',
]);
assert.ok(/Richardson/.test(record.sources[0].title), 'the first source names the model authors');
assert.ok(/HortScience 9\(4\), 1974/.test(record.sources[0].title), 'the first source names the journal and year');
assert.ok(/Utah model|chilling/i.test(record.sources[1].title), 'the second source is the UC Davis chilling page');
assert.ok(/24 hourly temperatures/.test(record.method), 'the method describes the hourly synthesis');
assert.ok(/2\.5 to 9\.1/.test(record.method), 'the method states the full-unit band');
assert.ok(/autumn minimum/.test(record.method), 'the method states the inception rule');
assert.ok(/multiple of 0\.5/.test(record.method), 'the method states the granularity');
assert.ok(/no storage, uploads/.test(record.method), 'the method states the privacy position');
assert.ok(record.method.length > 1500, 'the method explains the model and its limits');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are unique');
assert.ok(record.tags.includes('chill-units'));
assert.ok(record.aliases.includes('Chill Hours Calculator'));
assert.equal(catalog.tools.length, 2908, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2646, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Environment').length, 73, 'Environment count');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'no rival record');
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  assert.notEqual(tool.name.toLowerCase(), record.name.toLowerCase(), 'duplicate name: ' + tool.slug);
  const aliases = new Set((tool.aliases || []).map((alias) => alias.trim().toLowerCase()));
  for (const alias of record.aliases) {
    assert.ok(!aliases.has(alias.trim().toLowerCase()), `alias ${alias} clashes with ${tool.slug}`);
  }
}
assert.ok(!catalog.tools.some((tool) => tool.slug !== slug && /chill.unit|chill.hour|utah.model/.test(
  tool.slug + ' ' + tool.name + ' ' + tool.aliases.join(' ') + ' ' + tool.tags.join(' '))),
  'no other chill-unit tool');
