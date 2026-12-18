/* Regression checks for the weekly time budget calculator: the shipped catalog cases, an
   independent integer reconstruction of the minute arithmetic, the invariants of the week,
   the refusals, and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'weekly-time-budget-calculator';
const pagePath = path.join(root, 'frontend/tools', slug, 'index.html');
const html = fs.readFileSync(pagePath, 'utf8');
const startMark = '/* time-budget-core:start */';
const endMark = '/* time-budget-core:end */';
const start = html.indexOf(startMark);
const end = html.indexOf(endMark);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMark.length);
assert.ok(!/document\.|window\.|localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = TimeBudgetCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.category, 'Personal Productivity');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(catalog.tools.length, 3055, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2793, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Personal Productivity').length, 79,
  'Personal Productivity count');
assert.deepEqual(record.sources, [], 'the week is a definition, so nothing is cited');
assert.ok(record.method.length > 1200 && record.method.length < 2600, 'method is a full explanation');
assert.ok(record.guidance.length > 80 && record.guidance.length < 400, 'guidance fits the notice');
assert.ok(record.testCases.filter((one) => one.kind === 'golden').length >= 6);
assert.ok(record.testCases.filter((one) => one.kind === 'boundary').length >= 3);
assert.ok(record.testCases.filter((one) => one.kind === 'validation').length >= 9);
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'one record for the slug');
assert.equal(catalog.tools.filter((tool) => tool.name === record.name).length, 1, 'one record for the name');

// No other record claims the name, an alias or this tool's new tags.
for (const other of catalog.tools) {
  if (other.slug === slug) continue;
  assert.notEqual(other.name.toLowerCase(), record.name.toLowerCase(), 'name is unique: ' + other.slug);
  const aliases = (other.aliases || []).map((value) => value.toLowerCase());
  for (const alias of record.aliases) {
    assert.ok(!aliases.includes(alias.toLowerCase()), 'alias is unique: ' + alias + ' in ' + other.slug);
  }
  for (const tag of ['time-budget', '168-hours', 'week-hours', 'time-allocation']) {
    assert.ok(!(other.tags || []).includes(tag), tag + ' tag is unique: ' + other.slug);
  }
}

// ---- The shipped catalog cases, replayed against the core.
let replayed = 0;
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.throws(() => C.compute(testCase.input), (error) => {
      assert.equal(error.message, testCase.expectedError, testCase.name);
      return true;
    }, 'case should be refused: ' + testCase.name);
    continue;
  }
  const result = C.compute(testCase.input);
  for (const [key, value] of Object.entries(testCase.expected)) {
    if (key === 'rowMinutes') {
      for (const [field, minutes] of Object.entries(value)) {
        const row = result.rows.find((one) => one.key === field);
        assert.equal(row.minutes, minutes, testCase.name + ': row ' + field);
      }
      continue;
    }
    assert.equal(result[key], value, testCase.name + ': ' + key);
  }
  replayed += 1;
}
assert.ok(replayed >= 10, 'golden and boundary cases replayed: ' + replayed);

// ---- An independent reconstruction of the minute arithmetic, in integers only.
// A row is at most two decimals, so hundredths of an hour map to minutes as (h * 6 + 5) / 10
// rounded down: 0.01 h is one minute, 0.25 h is fifteen, 1.00 h is sixty.
function minutesFromHundredths(hundredths) {
  return Math.floor((hundredths * 6 + 5) / 10);
}
function oracle(input) {
  let total = 0;
  const rowMinutes = {};
  for (const key of C.FIELDS) {
    const raw = String(input[key] === undefined || input[key] === null ? '' : input[key]).trim();
    let minutes = 0;
    if (raw !== '') {
      const [whole, fraction = ''] = raw.split('.');
      const hundredths = Number(whole) * 100 + Number((fraction + '00').slice(0, 2));
      let tail = fraction.slice(2);
      tail = tail.replace(/0+$/, '');
      if (tail !== '') throw new Error('more than two decimals: ' + raw);
      minutes = minutesFromHundredths(hundredths);
    }
    rowMinutes[key] = minutes;
    total += minutes;
  }
  const remaining = 10080 - total;
  const roundHalfUp = (numerator, denominator) => Math.floor((2 * numerator + denominator) / (2 * denominator));
  const tenthsText = (value) => {
    const sign = value < 0 ? '-' : '';
    const abs = Math.abs(value);
    return sign + (abs % 10 === 0 ? String(abs / 10) : Math.floor(abs / 10) + '.' + (abs % 10));
  };
  return {
    totalMinutes: total,
    remainingMinutes: remaining,
    totalHours: tenthsText(roundHalfUp(total, 6)),
    remainingHours: tenthsText(roundHalfUp(Math.abs(remaining), 6)),
    freePerDayHours: tenthsText(roundHalfUp(remaining, 42)),
    committedPct: roundHalfUp(total * 25, 252) / 10,
    over: remaining < 0,
    rowMinutes
  };
}

let seed = 20261216;
function rand() {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
}
let checked = 0;
for (let round = 0; round < 4000; round += 1) {
  const input = {};
  for (const key of C.FIELDS) {
    const pick = rand();
    if (pick < 0.15) { input[key] = ''; continue; }
    input[key] = (Math.floor(rand() * 16801) / 100).toFixed(2);
  }
  const expected = oracle(input);
  const result = C.compute(input);
  assert.equal(result.totalMinutes, expected.totalMinutes, 'total minutes: ' + JSON.stringify(input));
  assert.equal(result.remainingMinutes, expected.remainingMinutes, 'remaining minutes');
  assert.equal(result.totalHours, expected.totalHours, 'total hours');
  assert.equal(result.remainingHours, expected.remainingHours, 'remaining hours');
  assert.equal(result.freePerDayHours, expected.freePerDayHours, 'free hours a day');
  assert.equal(result.committedPct, expected.committedPct, 'committed percentage');
  assert.equal(result.over, expected.over, 'overspend flag');
  for (const key of C.FIELDS) {
    const row = result.rows.find((one) => one.key === key);
    assert.equal(row.minutes, expected.rowMinutes[key], 'row minutes: ' + key);
  }
  checked += 1;
}
assert.ok(checked >= 4000, 'the grid covers the accepted envelope: ' + checked);

// ---- The percentage rounding is exact for every possible total, with no dependence on the
// order a floating-point division happens to take.
const exactTenths = (numerator, denominator) => Math.floor((2 * numerator + denominator) / (2 * denominator));
let rounded = 0;
for (let total = 0; total <= 10080; total += 1) {
  assert.equal(C.sharePct(total), exactTenths(total * 25, 252) / 10, 'share of the week at ' + total + ' minutes');
  rounded += 1;
}
assert.equal(rounded, 10081, 'every minute of the week is covered');

// Row minutes come from integer hundredths of an hour, so no float can drift.
for (let hundredths = 0; hundredths <= 16800; hundredths += 1) {
  const hours = (hundredths / 100).toFixed(2);
  const result = C.compute({ sleep: hours });
  assert.equal(result.totalMinutes, Math.floor((hundredths * 6 + 5) / 10), 'minutes for ' + hours + ' h');
}

// ---- Invariants of the week itself.
const base = { sleep: '56', work: '40', commute: '5', chores: '7', meals: '7', exercise: '3', learning: '3', family: '8', other: '0' };
const week = C.compute(base);
assert.equal(C.WEEK_MINUTES, 10080, 'a week is 10,080 minutes');
assert.equal(C.FIELDS.length, 9, 'nine areas');
assert.equal(week.remainingMinutes + week.totalMinutes, 10080, 'committed plus unclaimed is the week');
assert.equal(week.totalMinutes, 7740, 'the defaults commit 129 hours');
assert.equal(week.remainingHours, '39', 'and leave 39');
assert.equal(week.committedPct, 76.8, 'which is 76.8 per cent of the week');
assert.equal(week.freePerDayHours, '5.6', 'or 5.6 hours a day');
assert.ok(!week.warning, 'a week that fits carries no warning');

// Every row's share is its minutes over the week, to one decimal place.
const shareSum = week.rows.reduce((sum, row) => sum + row.sharePct, 0);
assert.ok(Math.abs(shareSum - week.committedPct) <= 0.5, 'the shares add up to the committed share: ' + shareSum);

// An hour added to any row takes exactly an hour off what is unclaimed.
for (const key of C.FIELDS) {
  const bumped = { ...base };
  bumped[key] = String(Number(base[key]) + 1);
  const after = C.compute(bumped);
  assert.equal(after.remainingMinutes, week.remainingMinutes - 60, 'an hour is an hour: ' + key);
  assert.equal(after.remainingMinutes + after.totalMinutes, 10080, 'the week still balances: ' + key);
}

// The order of the rows does not change the sum, and the ranking is by size then by field order.
const shuffled = { other: '0', family: '8', learning: '3', exercise: '3', meals: '7', chores: '7', commute: '5', work: '40', sleep: '56' };
const swapped = C.compute(shuffled);
assert.equal(swapped.totalMinutes, week.totalMinutes, 'the same hours in a different order');
assert.equal(swapped.remainingMinutes, week.remainingMinutes, 'the same remainder');
assert.equal(swapped.largest.map((row) => row.key).join(','), 'sleep,work,family', 'three largest areas');
assert.equal(week.largest.map((row) => row.key).join(','), swapped.largest.map((row) => row.key).join(','), 'ranking is stable');
assert.equal(week.largest[0].minutes, 3360, 'sleep is 56 hours');

// An overspend is reported as such and never as a negative "unclaimed".
const tight = C.compute({ sleep: '56', work: '80', commute: '10', chores: '10', meals: '10', exercise: '10', learning: '10', family: '10', other: '0' });
assert.equal(tight.over, true, '196 hours do not fit in a week');
assert.equal(tight.overMinutes, 1680, '28 hours over');
assert.equal(tight.remainingHours, '28', 'reported as a magnitude');
assert.ok(/28 h more than a week holds/.test(tight.warning), 'the warning names the overspend');
assert.equal(C.compute({ sleep: '168' }).over, false, 'exactly 168 hours fits');

// No placeholder reaches the output, and every label is a real name.
assert.ok(!/undefined|NaN|null/.test(JSON.stringify(week)), 'no placeholder in the output');
for (const key of C.FIELDS) {
  assert.ok(C.LABELS[key] && C.LABELS[key].length > 2, 'label for ' + key);
  assert.equal(week.rows.find((row) => row.key === key).key, key, 'every area has a row');
}
assert.equal(new Set(Object.values(C.LABELS)).size, C.FIELDS.length, 'labels are distinct');

// ---- The page contract.
const markup = html.replace(/<script(?![^>]*\bsrc=)[^>]*>[\s\S]*?<\/script>/gi, '');
assert.ok(/<html lang="en">/.test(html), 'language declared');
assert.ok(/name="viewport"/.test(html), 'viewport declared');
assert.ok(/\/assets\/style.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init.js/.test(html), 'theme bootstrap');
assert.ok(/\/assets\/app.js/.test(html), 'shared header and search');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'main landmark and heading');
for (const key of C.FIELDS) {
  assert.ok(new RegExp('<label for="' + key + '">' + C.LABELS[key].replace(/&/g, '&amp;') + '</label>').test(html),
    'labelled input: ' + key);
  assert.ok(new RegExp('id="' + key + '" name="' + key + '" type="text" inputmode="decimal"').test(html),
    'decimal text input: ' + key);
  assert.ok(new RegExp(C.DEFAULTS[key] === '0' ? 'value="0"' : 'value="' + C.DEFAULTS[key] + '"').test(html),
    'default shown: ' + key);
}
assert.ok(/<form id="budget-form" novalidate>/.test(html), 'form is explicit about validation');
assert.ok(/<button type="submit" id="go">/.test(html), 'submit button has its type');
assert.ok(/<button type="button" class="secondary" id="reset">/.test(html), 'reset button has its type');
assert.ok(/id="err" role="alert" aria-live="polite"/.test(html), 'errors are announced');
assert.ok(/id="out" aria-live="polite" aria-atomic="true"/.test(html), 'the result is announced');
assert.ok(/input:focus-visible/.test(html) || /:focus-visible/.test(html), 'focus is visible');
assert.ok(!/https?:\/\/(?!virt\.tools)/.test(html.replace(/<meta name="description"[\s\S]*?>/, '')), 'no third-party asset');
assert.ok(!/\son[a-z]+=/.test(markup), 'no inline event handlers');
assert.ok(html.indexOf('window.VT_TIME_BUDGET_TEST') > -1, 'the page exposes its core for checks');
assert.ok(/prefers|theme-init/.test(html), 'theme handling stays shared');
