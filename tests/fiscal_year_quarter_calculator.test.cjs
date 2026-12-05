/* Fiscal year and quarter calculator: catalog replay, an independent calendar
   reference, leap years, refusals and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'fiscal-year-quarter-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* fiscal-core:start */';
const endMarker = '/* fiscal-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = FiscalCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.run(input));
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};

// ---- Exported contract.
assert.equal(C.LIMITS.yearMin, 1900);
assert.equal(C.LIMITS.yearMax, 2200);
assert.equal(C.LIMITS.startDayMax, 28);
assert.equal(C.MONTH_NAMES.length, 12);
assert.equal(C.MONTH_NAMES[9], 'October');
assert.equal(typeof C.MESSAGES.dayRange, 'string');
assert.deepEqual(plain(Object.keys(C)).sort(), ['LIMITS', 'MESSAGES', 'MONTH_NAMES', 'parseDate', 'run']);

const base = { startMonth: '10', startDay: '1', date: '2026-11-30', naming: 'end' };

// ---- Hand-worked default: a 1 October year puts 30 November in Q1, day 61 of
// 92, and the year runs 365 days to 30 September 2027.
const standard = run(base);
assert.equal(standard.startMonth, 10);
assert.equal(standard.startDay, 1);
assert.equal(standard.date, '2026-11-30');
assert.equal(standard.naming, 'end');
assert.equal(standard.fiscalYear, 2026);
assert.equal(standard.fiscalYearLabel, 2027);
assert.equal(standard.quarter, 1);
assert.equal(standard.quarterStart, '2026-10-01');
assert.equal(standard.quarterEnd, '2026-12-31');
assert.equal(standard.quarterDays, 92);
assert.equal(standard.dayOfQuarter, 61);
assert.equal(standard.daysLeftInQuarter, 31);
assert.equal(standard.fiscalStart, '2026-10-01');
assert.equal(standard.fiscalEnd, '2027-09-30');
assert.equal(standard.fiscalDays, 365);
assert.equal(standard.dayOfFiscalYear, 61);
assert.equal(standard.daysLeftInFiscalYear, 304);
assert.equal(standard.calendarYear, false);
assert.deepEqual(standard.quarters.map((row) => [row.n, row.start, row.end, row.days]), [
  [1, '2026-10-01', '2026-12-31', 92],
  [2, '2027-01-01', '2027-03-31', 90],
  [3, '2027-04-01', '2027-06-30', 91],
  [4, '2027-07-01', '2027-09-30', 92]
]);

// ---- The same period labels differently under the two naming conventions.
const namedByStart = run(Object.assign({}, base, { naming: 'start' }));
assert.equal(namedByStart.fiscalYear, 2026);
assert.equal(namedByStart.fiscalYearLabel, 2026);
assert.equal(namedByStart.naming, 'start');
assert.equal(namedByStart.quarter, 1, 'naming does not move the quarter');

// ---- A date before the start day belongs to the year that opened last year.
const ukLastDay = run({ startMonth: '4', startDay: '6', date: '2026-04-05', naming: 'end' });
assert.equal(ukLastDay.fiscalYear, 2025);
assert.equal(ukLastDay.fiscalYearLabel, 2026);
assert.equal(ukLastDay.quarter, 4);
assert.equal(ukLastDay.quarterStart, '2026-01-06');
assert.equal(ukLastDay.quarterEnd, '2026-04-05');
assert.equal(ukLastDay.quarterDays, 90);
assert.equal(ukLastDay.daysLeftInQuarter, 0);
assert.equal(ukLastDay.fiscalDays, 365);

// ---- Leap days are carried by the calendar.
const leap = run({ startMonth: '2', startDay: '1', date: '2024-02-29', naming: 'end' });
assert.equal(leap.quarterDays, 90);
assert.equal(leap.dayOfQuarter, 29);
assert.equal(leap.fiscalDays, 366);
const centuryLeap = run({ startMonth: '2', startDay: '1', date: '2000-02-01', naming: 'end' });
assert.equal(centuryLeap.fiscalDays, 366, '2000 is a leap year');
const centuryCommon = run({ startMonth: '2', startDay: '1', date: '1900-02-01', naming: 'end' });
assert.equal(centuryCommon.fiscalDays, 365, '1900 is not a leap year');
const fourHundred = failure({ startMonth: '1', startDay: '1', date: '2400-01-01', naming: 'end' });
assert.equal(fourHundred, 'Date must be between 1900-01-01 and 2200-12-31.', '2400 is out of range');

// ---- Quarters are three-month blocks that tile the fiscal year exactly.
const tiled = run({ startMonth: '5', startDay: '28', date: '2025-07-01', naming: 'end' });
assert.equal(tiled.quarters.reduce((sum, row) => sum + row.days, 0), tiled.fiscalDays);
assert.equal(tiled.quarters[3].end, '2026-05-27');
assert.equal(tiled.quarters[3].days, 89);
assert.equal(tiled.quarter, 1);
assert.equal(tiled.dayOfQuarter, 35);

// ---- An independent reference: boundaries built with Date.UTC month overflow
// and quarters closed one day before the next boundary.
const DAY = 86400000;
const iso = (date) => date.toISOString().slice(0, 10);
const utc = (year, month, day) => Date.UTC(year, month - 1, day);
function reference({ startMonth, startDay, date, naming }) {
  const [year, month, day] = date.split('-').map(Number);
  let fiscalYear = year;
  if (utc(year, month, day) < utc(year, startMonth, startDay)) fiscalYear -= 1;
  const edges = [0, 3, 6, 9, 12].map((offset) => Date.UTC(fiscalYear, startMonth - 1 + offset, startDay));
  const quarters = [];
  for (let index = 0; index < 4; index += 1) {
    const startMs = edges[index];
    const endMs = edges[index + 1] - DAY;
    quarters.push({ n: index + 1, start: iso(new Date(startMs)), end: iso(new Date(endMs)),
      days: Math.round((endMs - startMs) / DAY) + 1 });
  }
  const at = utc(year, month, day);
  let quarter = null;
  quarters.forEach((row) => {
    const rowStart = utc.apply(null, row.start.split('-').map(Number));
    const rowEnd = utc.apply(null, row.end.split('-').map(Number));
    if (at >= rowStart && at <= rowEnd) quarter = Object.assign({ rowStart, rowEnd }, row);
  });
  assert.ok(quarter, 'the reference places every date: ' + date);
  return {
    fiscalYear,
    fiscalYearLabel: naming === 'end' ? fiscalYear + 1 : fiscalYear,
    quarter: quarter.n,
    quarterStart: quarter.start,
    quarterEnd: quarter.end,
    quarterDays: quarter.days,
    dayOfQuarter: Math.round((at - quarter.rowStart) / DAY) + 1,
    daysLeftInQuarter: Math.round((quarter.rowEnd - at) / DAY),
    fiscalStart: iso(new Date(edges[0])),
    fiscalEnd: iso(new Date(edges[4] - DAY)),
    fiscalDays: Math.round((edges[4] - DAY - edges[0]) / DAY) + 1,
    dayOfFiscalYear: Math.round((at - edges[0]) / DAY) + 1,
    daysLeftInFiscalYear: Math.round((edges[4] - DAY - at) / DAY),
    calendarYear: Number(startMonth) === 1 && Number(startDay) === 1,
    quarters
  };
}

let seed = 20261130;
const random = () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296;
};
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
let swept = 0;
for (let trial = 0; trial < 400; trial += 1) {
  const startMonth = 1 + Math.floor(random() * 12);
  const startDay = 1 + Math.floor(random() * 28);
  const year = 1950 + Math.floor(random() * 250);
  const month = 1 + Math.floor(random() * 12);
  const leapDay = month === 2 && ((year % 4 === 0 && year % 100 !== 0) || year % 400 === 0) ? 29 : MONTH_DAYS[month - 1];
  const day = 1 + Math.floor(random() * leapDay);
  const date = year + '-' + String(month).padStart(2, '0') + '-' + String(day).padStart(2, '0');
  const naming = trial % 2 ? 'start' : 'end';
  const input = { startMonth: String(startMonth), startDay: String(startDay), date, naming };
  const expected = reference(input);
  const result = run(input);
  for (const key of Object.keys(expected)) {
    assert.deepEqual(result[key], expected[key], 'sweep ' + key + ' at ' + date + ' start ' + startMonth + '/' + startDay);
  }
  assert.equal(result.fiscalDays === 365 || result.fiscalDays === 366, true, 'a fiscal year is 365 or 366 days');
  assert.equal(result.dayOfQuarter + result.daysLeftInQuarter, result.quarterDays, 'quarter position sums');
  assert.equal(result.dayOfFiscalYear + result.daysLeftInFiscalYear, result.fiscalDays, 'year position sums');
  assert.ok(result.quarterDays >= 89 && result.quarterDays <= 92, 'quarter lengths stay near a quarter of a year');
  assert.equal(result.quarters.filter((row) => row.days > 0).length, 4, 'four non-empty quarters');
  swept += 1;
}
assert.equal(swept, 400);

// ---- Bounds are inclusive and the naming default holds.
assert.equal(run({ startMonth: '1', startDay: '1', date: '1900-01-01' }).fiscalYear, 1900);
assert.equal(run({ startMonth: '1', startDay: '1', date: '2200-12-31' }).quarter, 4);
assert.equal(run({ startMonth: '12', startDay: '28', date: '2200-12-28' }).dayOfQuarter, 1, '28 December is accepted');
assert.equal(run({ startMonth: '5', startDay: '1', date: '2026-05-01' }).dayOfQuarter, 1, 'day 1 is accepted');
assert.equal(run(base).naming, 'end', 'the naming defaults to the year it ends');
assert.equal(run({ startMonth: '1', startDay: '1', date: '2026-01-01' }).calendarYear, true);

// ---- Refusals stay specific.
assert.equal(failure(Object.assign({}, base, { startMonth: '' })), 'Choose the month the fiscal year starts in.');
assert.equal(failure(Object.assign({}, base, { startMonth: '0' })), 'Choose the month the fiscal year starts in.');
assert.equal(failure(Object.assign({}, base, { startMonth: '13' })), 'Choose the month the fiscal year starts in.');
assert.equal(failure(Object.assign({}, base, { startMonth: 'October' })), 'Choose the month the fiscal year starts in.');
assert.equal(failure(Object.assign({}, base, { startDay: '' })), 'Start day is empty; enter a whole number from 1 to 28.');
assert.equal(failure(Object.assign({}, base, { startDay: '29' })),
  'Start day must be between 1 and 28 so every quarter boundary is a real date in every month.');
assert.equal(failure(Object.assign({}, base, { startDay: '0' })),
  'Start day must be between 1 and 28 so every quarter boundary is a real date in every month.');
assert.equal(failure(Object.assign({}, base, { startDay: '2.5' })), 'Start day must be a whole number from 1 to 28, not "2.5".');
assert.equal(failure(Object.assign({}, base, { date: '' })), 'Date is empty; enter it as YYYY-MM-DD.');
assert.equal(failure(Object.assign({}, base, { date: '30/11/2026' })), 'Date must be written as YYYY-MM-DD, not "30/11/2026".');
assert.equal(failure(Object.assign({}, base, { date: '2026-2-03' })), 'Date must be written as YYYY-MM-DD, not "2026-2-03".');
assert.equal(failure(Object.assign({}, base, { date: '2026-02-30' })), '2026-02-30 is not a real date: February 2026 has 28 days.');
assert.equal(failure(Object.assign({}, base, { date: '2024-02-30' })), '2024-02-30 is not a real date: February 2024 has 29 days.');
assert.equal(failure(Object.assign({}, base, { date: '1899-12-31' })), 'Date must be between 1900-01-01 and 2200-12-31.');
assert.equal(failure(Object.assign({}, base, { date: '2201-01-01' })), 'Date must be between 1900-01-01 and 2200-12-31.');
assert.equal(failure(Object.assign({}, base, { date: '2026-13-01' })), 'Date month must be 01 to 12, not "2026-13-01".');
assert.equal(failure(Object.assign({}, base, { naming: 'middle' })),
  'Choose whether the fiscal year is named after the year it starts or the year it ends.');

// ---- Catalog replay.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');
assert.equal(record.name, 'Fiscal Year & Quarter Calculator');
assert.equal(record.category, 'Time');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.deepEqual(record.sources, [], 'calendar bookkeeping, so no citation is invented');
assert.equal(record.testCases.length, 23, '23 catalog cases');
assert.equal(record.testCases.filter((entry) => entry.kind === 'golden').length, 7);
assert.equal(record.testCases.filter((entry) => entry.kind === 'boundary').length, 5);
assert.equal(record.testCases.filter((entry) => entry.kind === 'validation').length, 11);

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

// ---- The catalog is the single place a slug, name or alias may live.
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
for (const tag of ['fiscal-calendar', 'fiscal-quarter', 'accounting-period']) {
  assert.ok(record.tags.includes(tag), 'the record carries ' + tag);
  const owners = catalog.tools.filter((tool) => tool.slug !== slug && (tool.tags || []).includes(tag));
  assert.equal(owners.length, 0, tag + ' is unique to this tool');
}

// ---- Catalog totals and the category this tool joins.
assert.equal(catalog.tools.length, 2736, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2475, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Time').length, 66, 'Time count');

// ---- Page contract.
assert.ok(/<h1>Fiscal Year &amp; Quarter Calculator<\/h1>/.test(html), 'heading');
assert.ok(/<form id="fiscal-form" novalidate>/.test(html), 'form');
for (const id of ['start-month', 'start-day', 'date', 'naming', 'err', 'run', 'status', 'out',
  'headline', 'stats', 'notes', 'quarters', 'method']) {
  assert.ok(html.includes('id="' + id + '"'), 'element id: ' + id);
}
for (const label of ['Fiscal year starts in', 'Start day', 'Date to place', 'Name the fiscal year after']) {
  assert.ok(html.includes('>' + label + '</label>'), 'label: ' + label);
}
for (const option of ['January', 'October', 'December', 'The year it ends', 'The year it starts']) {
  assert.ok(html.includes('>' + option + '</option>'), 'option: ' + option);
}
assert.ok(/<option value="10" selected>October<\/option>/.test(html), 'the month defaults to October');
assert.ok(/<input id="start-day"[^>]*value="1"/.test(html), 'the start day defaults to 1');
assert.ok(/<input id="date" type="date" min="1900-01-01" max="2200-12-31"/.test(html), 'the date input is bounded');
assert.ok(/<button type="submit" id="run">Find the fiscal quarter<\/button>/.test(html), 'submit button');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/aria-describedby="day-hint"/.test(html), 'the start day is described');
assert.ok(/\[hidden\]\{display:none !important\}/.test(html), 'hidden panels stay hidden');
assert.ok(/limited to 1 to 28/.test(html), 'the method note states the day bound');
assert.ok(/UTC midnight/.test(html), 'the method note states the day counting');
assert.ok(/366 days/.test(html), 'the method note states the leap year');
assert.ok(/4-4-5 or thirteen-period/.test(html), 'the method note lists the excluded conventions');
assert.ok(!/https?:\/\//.test(html), 'no off-site links or requests');
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'no inline event handlers');
assert.equal((html.match(/<script>/g) || []).length, 1, 'a single inline script block');
assert.equal((html.match(/<script[^>]*src=/g) || []).length, 2, 'the theme and shell scripts only');
