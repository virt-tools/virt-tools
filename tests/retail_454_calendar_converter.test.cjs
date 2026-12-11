/* Retail 4-5-4 calendar converter: catalog replay, an independent week-walk
   reference over every year, date placement, refusals and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'retail-454-calendar-converter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* retail-core:start */';
const endMarker = '/* retail-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = RetailCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.run(input));
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};

const DAY = 86400000;
const iso = (count) => new Date(count * DAY).toISOString().slice(0, 10);
const day = (text) => Date.UTC(Number(text.slice(0, 4)), Number(text.slice(5, 7)) - 1, Number(text.slice(8, 10))) / DAY;
const weekday = (count) => new Date(count * DAY).getUTCDay();

// ---- Exported contract.
assert.deepEqual(plain(Object.keys(C)).sort(),
  ['LIMITS', 'MESSAGES', 'MONTH_NAMES', 'PERIOD_NAMES', 'parseDate', 'parseYear', 'run', 'yearInfo']);
assert.equal(C.LIMITS.yearMin, 1900);
assert.equal(C.LIMITS.yearMax, 2200);
assert.equal(C.MONTH_NAMES.length, 12);
assert.equal(C.PERIOD_NAMES.length, 12);
assert.deepEqual(plain(C.PERIOD_NAMES).slice(0, 3), ['February', 'March', 'April']);
assert.deepEqual(plain(C.PERIOD_NAMES).slice(-2), ['December', 'January']);

// ---- An independent reference: walk Saturdays and weeks instead of offsets.
function nearestSaturday(year) {
  let best = null;
  for (let delta = -6; delta <= 6; delta += 1) {
    const candidate = Math.floor(Date.UTC(year, 0, 31) / DAY) + delta;
    if (weekday(candidate) !== 6) continue;
    if (best === null || Math.abs(delta) < Math.abs(best.delta)) best = { at: candidate, delta };
  }
  return best.at;
}
function refYear(year) {
  const first = nearestSaturday(year) + 1;
  const last = nearestSaturday(year + 1);
  const weeks = (last - first + 1) / 7;
  const periods = [];
  for (let week = 1; week <= weeks; week += 1) {
    const quarter = week <= 52 ? Math.ceil(week / 13) : 4;
    const within = week - 13 * (quarter - 1);
    const slot = within <= 4 ? 1 : within <= 9 ? 2 : 3;
    const n = 3 * (quarter - 1) + slot;
    const at = first + 7 * (week - 1);
    const row = periods[n - 1];
    if (!row) periods[n - 1] = { n, q: quarter, weeks: 1, start: iso(at), end: iso(at + 6) };
    else {
      row.weeks += 1;
      row.end = iso(at + 6);
    }
  }
  return { start: first, end: last, weeks, periods };
}
function refPlace(text) {
  const at = day(text);
  let year = Number(text.slice(0, 4));
  while (at < refYear(year).start) year -= 1;
  while (at > refYear(year).end) year += 1;
  const info = refYear(year);
  const week = Math.floor((at - info.start) / 7) + 1;
  const quarter = week <= 52 ? Math.ceil(week / 13) : 4;
  const within = week - 13 * (quarter - 1);
  const n = 3 * (quarter - 1) + (within <= 4 ? 1 : within <= 9 ? 2 : 3);
  const period = info.periods[n - 1];
  return {
    fiscalYear: year,
    fiscalStart: iso(info.start),
    fiscalEnd: iso(info.end),
    fiscalWeeks: info.weeks,
    week,
    quarter,
    weekInQuarter: within,
    period: n,
    weekStart: iso(info.start + 7 * (week - 1)),
    weekEnd: iso(info.start + 7 * (week - 1) + 6),
    periodStart: period.start,
    periodEnd: period.end,
    periodWeeks: period.weeks,
    dayOfPeriod: at - day(period.start) + 1,
    daysLeftInPeriod: day(period.end) - at,
    dayOfYear: at - info.start + 1,
    daysLeftInYear: info.end - at
  };
}

// ---- The published fiscal 2026 layout: 1 February 2026 to 30 January 2027.
const fy26 = plain(C.yearInfo(2026));
assert.equal(fy26.fiscalStart, '2026-02-01');
assert.equal(fy26.fiscalEnd, '2027-01-30');
assert.equal(fy26.fiscalWeeks, 52);
assert.equal(fy26.periods.length, 12);
assert.deepEqual(fy26.periods.map((row) => [row.n, row.q, row.name, row.weeks, row.start, row.end]), [
  [1, 1, 'February', 4, '2026-02-01', '2026-02-28'],
  [2, 1, 'March', 5, '2026-03-01', '2026-04-04'],
  [3, 1, 'April', 4, '2026-04-05', '2026-05-02'],
  [4, 2, 'May', 4, '2026-05-03', '2026-05-30'],
  [5, 2, 'June', 5, '2026-05-31', '2026-07-04'],
  [6, 2, 'July', 4, '2026-07-05', '2026-08-01'],
  [7, 3, 'August', 4, '2026-08-02', '2026-08-29'],
  [8, 3, 'September', 5, '2026-08-30', '2026-10-03'],
  [9, 3, 'October', 4, '2026-10-04', '2026-10-31'],
  [10, 4, 'November', 4, '2026-11-01', '2026-11-28'],
  [11, 4, 'December', 5, '2026-11-29', '2027-01-02'],
  [12, 4, 'January', 4, '2027-01-03', '2027-01-30']
]);

// ---- Hand-worked placement inside the holiday period.
const holiday = run({ mode: 'date', date: '2026-12-10' });
assert.equal(holiday.fiscalYear, 2026);
assert.equal(holiday.week, 45);
assert.equal(holiday.quarter, 4);
assert.equal(holiday.weekInQuarter, 6);
assert.equal(holiday.period, 11);
assert.equal(holiday.periodStart, '2026-11-29');
assert.equal(holiday.periodEnd, '2027-01-02');
assert.equal(holiday.periodWeeks, 5);
assert.equal(holiday.dayOfPeriod, 12);
assert.equal(holiday.daysLeftInPeriod, 23);
assert.equal(holiday.weekStart, '2026-12-06');
assert.equal(holiday.weekEnd, '2026-12-12');
assert.equal(holiday.quarterStart, '2026-11-01');
assert.equal(holiday.quarterEnd, '2027-01-30');
assert.equal(holiday.dayOfYear, 313);
assert.equal(holiday.daysLeftInYear, 51);

// ---- January dates resolve to the previous fiscal year before the new start.
const january = run({ mode: 'date', date: '2026-01-31' });
assert.equal(january.fiscalYear, 2025);
assert.equal(january.week, 52);
assert.equal(january.quarter, 4);
assert.equal(january.period, 12);
assert.equal(january.daysLeftInYear, 0);
assert.equal(january.daysLeftInPeriod, 0);
assert.equal(run({ mode: 'date', date: '2026-02-01' }).fiscalYear, 2026, 'the first day flips the year');

// ---- The 53-week year: a fourteenth week in the fourth quarter and a
// five-week last period.
const fy23 = plain(C.yearInfo(2023));
assert.equal(fy23.fiscalWeeks, 53);
assert.equal(fy23.fiscalStart, '2023-01-29');
assert.equal(fy23.fiscalEnd, '2024-02-03');
assert.deepEqual(fy23.periods.map((row) => row.weeks), [4, 5, 4, 4, 5, 4, 4, 5, 4, 4, 5, 5]);
const lastWeek = run({ mode: 'date', date: '2024-02-03' });
assert.equal(lastWeek.fiscalYear, 2023);
assert.equal(lastWeek.week, 53);
assert.equal(lastWeek.quarter, 4);
assert.equal(lastWeek.weekInQuarter, 14);
assert.equal(lastWeek.period, 12);
assert.equal(lastWeek.dayOfPeriod, 35);
assert.equal(lastWeek.daysLeftInYear, 0);
assert.equal(run({ mode: 'date', date: '2023-12-31' }).periodStart, '2023-12-31');
assert.equal(run({ mode: 'date', date: '2023-12-31' }).periodWeeks, 5);

// ---- Year mode lists the same periods and leaves date fields empty.
const listed = run({ mode: 'year', year: '2026' });
assert.equal(listed.mode, 'year');
assert.equal(listed.fiscalYear, 2026);
assert.equal(listed.fiscalWeeks, 52);
assert.equal(listed.periods.length, 12);
assert.equal(listed.week, null);
assert.equal(listed.date, null);
assert.deepEqual(listed.periods, plain(fy26.periods));

// ---- Every fiscal year 1900 to 2200: the years tile, periods tile, and both
// models agree.
for (let year = 1900; year <= 2200; year += 1) {
  const info = C.yearInfo(year);
  const ref = refYear(year);
  assert.equal(info.fiscalStart, iso(ref.start), 'start ' + year);
  assert.equal(info.fiscalEnd, iso(ref.end), 'end ' + year);
  assert.equal(info.fiscalWeeks, ref.weeks, 'weeks ' + year);
  const shape = (rows) => rows.map((row) => [row.n, row.q, row.weeks, row.start, row.end]);
  assert.deepEqual(plain(info.periods).map((row) => [row.n, row.q, row.weeks, row.start, row.end]),
    shape(ref.periods), 'periods ' + year);
  assert.ok(ref.weeks === 52 || ref.weeks === 53, 'a retail year has 52 or 53 weeks: ' + year);
  assert.equal(ref.start, day(info.fiscalStart), 'start day ' + year);
  assert.equal(weekday(ref.start), 0, 'the year starts on a Sunday: ' + year);
  assert.equal(weekday(ref.end), 6, 'the year ends on a Saturday: ' + year);
  assert.equal(info.periods.reduce((sum, row) => sum + row.weeks, 0), ref.weeks, 'periods sum: ' + year);
  for (const row of info.periods) {
    assert.equal(weekday(day(row.start)), 0, 'period starts Sunday: ' + year + ' P' + row.n);
    assert.equal(weekday(day(row.end)), 6, 'period ends Saturday: ' + year + ' P' + row.n);
    assert.equal(day(row.end) - day(row.start) + 1, row.weeks * 7, 'period length: ' + year + ' P' + row.n);
  }
  const quarterWeeks = [1, 2, 3, 4].map((q) => info.periods.filter((row) => row.q === q)
    .reduce((sum, row) => sum + row.weeks, 0));
  assert.deepEqual(quarterWeeks, ref.weeks === 53 ? [13, 13, 13, 14] : [13, 13, 13, 13], 'quarter weeks: ' + year);
  if (year < 2200) {
    assert.equal(day(C.yearInfo(year + 1).fiscalStart), day(info.fiscalEnd) + 1, 'the years tile: ' + year);
  }
  assert.equal(info.periods[0].name, 'February', 'the first period is February: ' + year);
  assert.equal(info.periods[11].name, 'January', 'the last period is January: ' + year);
}

// The NRF list of recent 53-week years is a subset of this rule's result.
const longYears = [];
for (let year = 2000; year <= 2030; year += 1) if (C.yearInfo(year).fiscalWeeks === 53) longYears.push(year);
for (const year of [2006, 2012, 2017, 2023]) {
  assert.ok(longYears.includes(year), '53-week year: ' + year);
}
assert.equal(longYears.length, 6, 'six long years from 2000 to 2030');

// ---- Date sweep against the reference model.
let seed = 20261210;
const random = () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296;
};
const firstAllowed = day('1900-01-01');
const lastAllowed = day('2200-12-31');
let swept = 0;
for (let trial = 0; trial < 600; trial += 1) {
  const at = firstAllowed + Math.floor(random() * (lastAllowed - firstAllowed + 1));
  const date = iso(at);
  const result = run({ mode: 'date', date });
  const expected = refPlace(date);
  for (const key of Object.keys(expected)) {
    assert.deepEqual(result[key], expected[key], key + ' at ' + date);
  }
  assert.equal(result.dayOfPeriod + result.daysLeftInPeriod, result.periodWeeks * 7, 'period position sums at ' + date);
  assert.equal(result.dayOfYear + result.daysLeftInYear, result.fiscalWeeks * 7, 'year position sums at ' + date);
  assert.equal(result.weekInQuarter === 14 ? result.period === 12 && result.quarter === 4 : true, true, 'only the extra week sits in the fourth quarter at ' + date);
  swept += 1;
}

// Every month start and year start is placed without a gap.
for (let year = 1900; year <= 2200; year += 1) {
  for (let month = 1; month <= 12; month += 1) {
    const date = year + '-' + String(month).padStart(2, '0') + '-01';
    const placed = run({ mode: 'date', date });
    assert.ok(placed.fiscalStart <= date && date <= placed.fiscalEnd, 'the year contains ' + date);
    assert.equal(placed.period, refPlace(date).period, 'period at ' + date);
  }
}

// ---- Bounds and refusals.
assert.equal(run({ mode: 'date', date: '1900-01-01' }).fiscalYear, 1899, '1 January 1900 sits in the retail year that opened in 1899');
assert.equal(failure({ mode: 'date', date: '1899-12-31' }), 'Date must be between 1900-01-01 and 2200-12-31.');
assert.equal(run({ mode: 'date', date: '2200-12-31' }).fiscalYear, 2200);
assert.equal(failure({ mode: 'date', date: '' }), 'Date is empty; enter it as YYYY-MM-DD.');
assert.equal(failure({ mode: 'date', date: '30/11/2026' }), 'Date must be written as YYYY-MM-DD, not "30/11/2026".');
assert.equal(failure({ mode: 'date', date: '2026-2-03' }), 'Date must be written as YYYY-MM-DD, not "2026-2-03".');
assert.equal(failure({ mode: 'date', date: '2026-02-30' }), '2026-02-30 is not a real date: February 2026 has 28 days.');
assert.equal(failure({ mode: 'date', date: '2024-02-30' }), '2024-02-30 is not a real date: February 2024 has 29 days.');
assert.equal(failure({ mode: 'date', date: '2026-13-01' }), 'Date month must be 01 to 12, not "2026-13-01".');
assert.equal(failure({ mode: 'year', year: '' }), 'Fiscal year is empty; enter a whole number from 1900 to 2200.');
assert.equal(failure({ mode: 'year', year: '2026a' }), 'Fiscal year must be a whole number from 1900 to 2200, not "2026a".');
assert.equal(failure({ mode: 'year', year: '2026.5' }), 'Fiscal year must be a whole number from 1900 to 2200, not "2026.5".');
assert.equal(failure({ mode: 'year', year: '1899' }), 'Fiscal year must be between 1900 and 2200.');
assert.equal(failure({ mode: 'year', year: '2201' }), 'Fiscal year must be between 1900 and 2200.');
assert.equal(failure({ mode: 'year', year: '0' }), 'Fiscal year must be between 1900 and 2200.');
assert.equal(failure({ mode: 'quarter', date: '2026-12-10' }), 'Choose whether you have a calendar date or a retail fiscal year.');
assert.equal(run({ date: '2026-12-10' }).mode, 'date', 'the mode defaults to a date');

// ---- Catalog replay.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');
assert.equal(record.name, 'Retail 4-5-4 Calendar Converter');
assert.equal(record.category, 'Time');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.sources.length, 2, 'two cited sources');
assert.ok(record.sources.every((item) => /^https:\/\//.test(item.url)), 'absolute sources');
assert.equal(record.testCases.length, 33, '33 catalog cases');
assert.equal(record.testCases.filter((entry) => entry.kind === 'golden').length, 10);
assert.equal(record.testCases.filter((entry) => entry.kind === 'boundary').length, 8);
assert.equal(record.testCases.filter((entry) => entry.kind === 'validation').length, 15);

for (const testCase of record.testCases) {
  const input = Object.assign({}, testCase.input);
  if (testCase.expectedError) {
    assert.equal(failure(input), testCase.expectedError, 'refusal: ' + testCase.name);
    continue;
  }
  const result = run(input);
  for (const key of Object.keys(testCase.expected)) {
    assert.deepEqual(result[key], testCase.expected[key], testCase.name + ' ' + key);
  }
}

// ---- A slug, name or alias belongs to one tool only.
const names = new Map();
for (const tool of catalog.tools) {
  for (const value of [tool.name, ...(tool.aliases || [])]) {
    const key = value.toLowerCase();
    if (!names.has(key)) names.set(key, new Set());
    names.get(key).add(tool.slug);
  }
}
for (const value of [record.name, ...record.aliases]) {
  const owners = names.get(value.toLowerCase());
  assert.equal(owners.size, 1, 'name or alias belongs to one tool: ' + value);
  assert.ok(owners.has(slug), 'name or alias belongs to this tool: ' + value);
}
for (const tag of ['retail-calendar', '454-calendar', 'fiscal-week', 'period-numbering']) {
  assert.ok(record.tags.includes(tag), 'the record carries ' + tag);
  const owners = catalog.tools.filter((tool) => tool.slug !== slug && (tool.tags || []).includes(tag));
  assert.equal(owners.length, 0, tag + ' is unique to this tool');
}

// ---- Catalog totals and the category this tool joins.
assert.equal(catalog.tools.length, 2893, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2632, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Time').length, 72, 'Time count');

// ---- Page contract.
assert.ok(/<h1>Retail 4-5-4 Calendar Converter<\/h1>/.test(html), 'heading');
assert.ok(/<form id="retail-form" novalidate>/.test(html), 'form');
for (const id of ['mode', 'date', 'date-field', 'year', 'year-field', 'year-hint', 'date-hint',
  'err', 'run', 'status', 'out', 'headline', 'stats', 'notes', 'periods', 'method']) {
  assert.ok(html.includes('id="' + id + '"'), 'element id: ' + id);
}
for (const label of ['You have', 'Date to place', 'Fiscal year']) {
  assert.ok(html.includes('>' + label + '</label>'), 'label: ' + label);
}
for (const option of ['A calendar date', 'A retail fiscal year']) {
  assert.ok(html.includes('>' + option + '</option>'), 'option: ' + option);
}
assert.ok(/<option value="date" selected>A calendar date<\/option>/.test(html), 'the date mode is the default');
assert.ok(/<input id="date" type="date" min="1900-01-01" max="2200-12-31"/.test(html), 'the date input is bounded');
assert.ok(/<input id="year" type="text" inputmode="numeric"/.test(html), 'the year is a numeric text field');
assert.ok(/<button type="submit" id="run">Find the retail period<\/button>/.test(html), 'submit button');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/aria-describedby="year-hint"/.test(html), 'the year is described');
assert.ok(/\[hidden\]\{display:none !important\}/.test(html), 'hidden panels stay hidden');
assert.ok(/Saturday nearest 31 January/.test(html), 'the method note states the year-end rule');
assert.ok(/4, 5 and 4 weeks/.test(html), 'the method note states the 4-5-4 layout');
assert.ok(/53-week/.test(html), 'the method note explains the extra week');
assert.ok(!/https?:\/\//.test(html), 'no off-site links or requests');
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'no inline event handlers');
assert.equal((html.match(/<script>/g) || []).length, 1, 'a single inline script block');
assert.equal((html.match(/<script[^>]*src=/g) || []).length, 2, 'the theme and shell scripts only');

console.log('retail 454 calendar converter: ok (' + swept + ' dates swept, 301 years tiled)');
