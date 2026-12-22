/* MMWR week calculator: catalog replay, an independent day-count reference
   over every year and every day, published CDC week-log anchors, refusals and
   the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'mmwr-week-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* mmwr-core:start */';
const endMarker = '/* mmwr-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = MMWRCore;', sandbox);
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
const yearOf = (count) => new Date(count * DAY).getUTCFullYear();
const daysInYear = (count, year) => {
  let total = 0;
  for (let offset = 0; offset < 7; offset += 1) if (yearOf(count + offset) === year) total += 1;
  return total;
};

// ---- Exported contract.
assert.deepEqual(plain(Object.keys(C)).sort(),
  ['LIMITS', 'MESSAGES', 'MONTH_NAMES', 'WEEKDAY_NAMES', 'parseDate', 'parseWeek', 'parseYear', 'run', 'yearInfo']);
assert.equal(C.LIMITS.yearMin, 1900);
assert.equal(C.LIMITS.yearMax, 2200);
assert.equal(C.LIMITS.weekMin, 1);
assert.equal(C.LIMITS.weekMax, 53);
assert.equal(C.MONTH_NAMES.length, 12);
assert.equal(C.WEEKDAY_NAMES.length, 7);
assert.equal(C.WEEKDAY_NAMES[0], 'Sunday');
assert.equal(C.WEEKDAY_NAMES[6], 'Saturday');

// ---- An independent reference built from the written rule: weeks are Sunday
// to Saturday and week 1 is the first week with at least four days in the year.
function refYearStart(year) {
  let sunday = day(year + '-01-01');
  sunday -= weekday(sunday);
  for (;;) {
    if (daysInYear(sunday, year) >= 4) return sunday;
    sunday += 7;
  }
}
function refYear(year) {
  const first = refYearStart(year);
  const next = refYearStart(year + 1);
  return { year, weeks: (next - first) / 7, start: first, end: next - 1 };
}
function refPlace(text) {
  const at = day(text);
  const sunday = at - weekday(at);
  let year = Number(text.slice(0, 4));
  while (refYear(year).start > sunday) year -= 1;
  while (refYear(year).end < sunday + 6) year += 1;
  const info = refYear(year);
  return {
    mmwrYear: year,
    week: (sunday - info.start) / 7 + 1,
    weeksInYear: info.weeks,
    date: iso(at),
    weekday: weekday(at) + 1,
    weekdayName: C.WEEKDAY_NAMES[weekday(at)],
    weekStart: iso(sunday),
    weekEnd: iso(sunday + 6),
    yearStart: iso(info.start),
    yearEnd: iso(info.end),
    dayOfYear: at - info.start + 1,
    daysLeftInYear: info.end - at
  };
}

// ---- Published CDC MMWR week log (2025-2026) anchors.
const anchors = [
  ['2024-12-29', 2025, 1, '2024-12-29', '2025-01-04', 53],
  ['2025-12-28', 2025, 53, '2025-12-28', '2026-01-03', 53],
  ['2026-01-03', 2025, 53, '2025-12-28', '2026-01-03', 53],
  ['2026-01-04', 2026, 1, '2026-01-04', '2026-01-10', 52],
  ['2026-12-20', 2026, 51, '2026-12-20', '2026-12-26', 52],
  ['2026-12-21', 2026, 51, '2026-12-20', '2026-12-26', 52],
  ['2026-12-26', 2026, 51, '2026-12-20', '2026-12-26', 52],
  ['2026-12-27', 2026, 52, '2026-12-27', '2027-01-02', 52]
];
for (const [date, year, week, weekStart, weekEnd, weeks] of anchors) {
  const got = run({ mode: 'date', date });
  assert.equal(got.mmwrYear, year, 'log year for ' + date);
  assert.equal(got.week, week, 'log week for ' + date);
  assert.equal(got.weekStart, weekStart, 'log week start for ' + date);
  assert.equal(got.weekEnd, weekEnd, 'log week end for ' + date);
  assert.equal(got.weeksInYear, weeks, 'log weeks in year for ' + date);
}
// The 2024-2025 log: 2024 week 1 began 31 December 2023 and 2023 week 1 on 1 January 2023.
assert.equal(run({ mode: 'date', date: '2024-01-01' }).weekStart, '2023-12-31');
assert.equal(run({ mode: 'date', date: '2024-01-01' }).week, 1);
assert.equal(run({ mode: 'date', date: '2023-01-01' }).weekStart, '2023-01-01');
assert.equal(run({ mode: 'date', date: '2023-01-01' }).week, 1);
// 2020 and 2025 are the two 53-week years the published tables call out in this range.
assert.equal(run({ mode: 'date', date: '2021-01-02' }).mmwrYear, 2020);
assert.equal(run({ mode: 'date', date: '2021-01-02' }).week, 53);
assert.equal(run({ mode: 'date', date: '2026-01-03' }).week, 53);

// ---- Hand-worked placement.
const placed = run({ mode: 'date', date: '2026-12-21' });
assert.equal(placed.mmwrYear, 2026);
assert.equal(placed.week, 51);
assert.equal(placed.weekday, 2);
assert.equal(placed.weekdayName, 'Monday');
assert.equal(placed.weekStart, '2026-12-20');
assert.equal(placed.weekEnd, '2026-12-26');
assert.equal(placed.weeksInYear, 52);
assert.equal(placed.yearStart, '2026-01-04');
assert.equal(placed.yearEnd, '2027-01-02');
assert.equal(placed.dayOfYear, 352);
assert.equal(placed.daysLeftInYear, 12);

// ---- Every year 1900 to 2200: the years tile, both models agree and each
// has 52 or 53 weeks.
for (let year = 1900; year <= 2200; year += 1) {
  const info = plain(C.yearInfo(year));
  const ref = refYear(year);
  assert.equal(info.mmwrYear, year, 'label ' + year);
  assert.equal(info.yearStart, iso(ref.start), 'year start ' + year);
  assert.equal(info.yearEnd, iso(ref.end), 'year end ' + year);
  assert.equal(info.weeks, ref.weeks, 'weeks ' + year);
  assert.ok(ref.weeks === 52 || ref.weeks === 53, '52 or 53 weeks: ' + year);
  assert.equal(weekday(ref.start), 0, 'the MMWR year starts on a Sunday: ' + year);
  assert.equal(weekday(ref.end), 6, 'the MMWR year ends on a Saturday: ' + year);
  assert.equal(daysInYear(ref.start, year) >= 4, true, 'week 1 has at least four days: ' + year);
  assert.ok(daysInYear(ref.start - 7, year) < 4, 'the previous week has fewer than four days: ' + year);
  if (year < 2200) {
    assert.equal(refYear(year + 1).start, ref.end + 1, 'the years tile: ' + year);
  }
}

// ---- Every allowed date: the Wednesday-shortcut core matches the rule-based
// reference on every field.
const firstAllowed = day('1900-01-01');
const lastAllowed = day('2200-12-31');
let sweptDays = 0;
for (let at = firstAllowed; at <= lastAllowed; at += 1) {
  const date = iso(at);
  const got = run({ mode: 'date', date });
  const expected = refPlace(date);
  for (const key of Object.keys(expected)) {
    assert.equal(got[key], expected[key], key + ' at ' + date);
  }
  assert.equal(got.dayOfYear + got.daysLeftInYear, got.weeksInYear * 7, 'the year position sums at ' + date);
  assert.equal(got.dayOfYear >= 1 && got.dayOfYear <= got.weeksInYear * 7, true, 'day of year in range at ' + date);
  assert.equal(day(got.weekStart) <= at && at <= day(got.weekEnd), true, 'the week contains the date at ' + date);
  sweptDays += 1;
}

// ---- Every week of every allowed year, and the week past the end refused.
let sweptWeeks = 0;
for (let year = 1900; year <= 2200; year += 1) {
  const info = refYear(year);
  for (let week = 1; week <= info.weeks; week += 1) {
    const got = run({ mode: 'week', year: String(year), week: String(week) });
    const ws = info.start + 7 * (week - 1);
    assert.equal(got.mmwrYear, year, 'week year ' + year + ' W' + week);
    assert.equal(got.week, week, 'week number ' + year + ' W' + week);
    assert.equal(got.weeksInYear, info.weeks, 'weeks in year ' + year + ' W' + week);
    assert.equal(got.weekStart, iso(ws), 'week start ' + year + ' W' + week);
    assert.equal(got.weekEnd, iso(ws + 6), 'week end ' + year + ' W' + week);
    assert.equal(got.yearStart, iso(info.start), 'year start ' + year + ' W' + week);
    assert.equal(got.yearEnd, iso(info.end), 'year end ' + year + ' W' + week);
    assert.equal(got.date, null, 'no date in week mode ' + year + ' W' + week);
    assert.equal(got.weekday, null, 'no weekday in week mode ' + year + ' W' + week);
    assert.equal(got.weekdayName, null, 'no weekday name in week mode ' + year + ' W' + week);
    assert.equal(got.dayOfYear, null, 'no day of year in week mode ' + year + ' W' + week);
    assert.equal(got.daysLeftInYear, null, 'no days left in week mode ' + year + ' W' + week);
    // The week's Sunday falls back in the matching date mode.
    const back = refPlace(iso(ws));
    assert.equal(back.mmwrYear, year, 'the week start maps back to the year ' + year + ' W' + week);
    assert.equal(back.week, week, 'the week start maps back to the week ' + year + ' W' + week);
    sweptWeeks += 1;
  }
  if (info.weeks === 52) {
    assert.equal(failure({ mode: 'week', year: String(year), week: '53' }),
      'MMWR week 53 does not exist in MMWR year ' + year + ', which has 52 weeks.', 'week 53 refused in ' + year);
  } else {
    assert.equal(run({ mode: 'week', year: String(year), week: '53' }).week, 53, 'week 53 exists in ' + year);
  }
}

// ---- Bounds and refusals.
assert.equal(run({ mode: 'date', date: '1900-01-01' }).mmwrYear, 1900);
assert.equal(run({ mode: 'date', date: '1900-01-01' }).week, 1);
assert.equal(run({ mode: 'date', date: '1900-01-01' }).weekStart, '1899-12-31');
assert.equal(run({ mode: 'date', date: '1900-01-01' }).dayOfYear, 2);
assert.equal(run({ mode: 'date', date: '2200-12-31' }).mmwrYear, 2200);
assert.equal(run({ mode: 'date', date: '2200-12-31' }).week, 53);
assert.equal(run({ mode: 'date', date: '2200-12-31' }).weekEnd, '2201-01-03');
assert.equal(failure({ mode: 'date', date: '1899-12-31' }), 'Date must be between 1900-01-01 and 2200-12-31.');
assert.equal(failure({ mode: 'date', date: '2201-01-05' }), 'Date must be between 1900-01-01 and 2200-12-31.');
assert.equal(failure({ mode: 'date', date: '' }), 'Date is empty; enter it as YYYY-MM-DD.');
assert.equal(failure({ mode: 'date', date: '30/11/2026' }), 'Date must be written as YYYY-MM-DD, not "30/11/2026".');
assert.equal(failure({ mode: 'date', date: '2026-2-03' }), 'Date must be written as YYYY-MM-DD, not "2026-2-03".');
assert.equal(failure({ mode: 'date', date: '2026-02-30' }), '2026-02-30 is not a real date: February 2026 has 28 days.');
assert.equal(failure({ mode: 'date', date: '2024-02-30' }), '2024-02-30 is not a real date: February 2024 has 29 days.');
assert.equal(failure({ mode: 'date', date: '2026-13-01' }), 'Date month must be 01 to 12, not "2026-13-01".');
assert.equal(failure({ mode: 'week', year: '', week: '10' }), 'MMWR year is empty; enter a whole number from 1900 to 2200.');
assert.equal(failure({ mode: 'week', year: '2026a', week: '10' }), 'MMWR year must be a whole number from 1900 to 2200, not "2026a".');
assert.equal(failure({ mode: 'week', year: '2026.5', week: '10' }), 'MMWR year must be a whole number from 1900 to 2200, not "2026.5".');
assert.equal(failure({ mode: 'week', year: '1899', week: '10' }), 'MMWR year must be between 1900 and 2200.');
assert.equal(failure({ mode: 'week', year: '2201', week: '10' }), 'MMWR year must be between 1900 and 2200.');
assert.equal(failure({ mode: 'week', year: '2026', week: '' }), 'MMWR week is empty; enter a whole number from 1 to 53.');
assert.equal(failure({ mode: 'week', year: '2026', week: '5a' }), 'MMWR week must be a whole number from 1 to 53, not "5a".');
assert.equal(failure({ mode: 'week', year: '2026', week: '0' }), 'MMWR week must be between 1 and 53.');
assert.equal(failure({ mode: 'week', year: '2026', week: '54' }), 'MMWR week must be between 1 and 53.');
assert.equal(failure({ mode: 'quarter', date: '2026-12-21' }), 'Choose whether you have a calendar date or an MMWR year and week.');
assert.equal(run({ date: '2026-12-21' }).mode, 'date', 'the mode defaults to a date');
assert.equal(run({ mode: 'date', date: ' 2026-12-21 ' }).date, '2026-12-21', 'surrounding spaces are trimmed');

// ---- Catalog replay.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');
assert.equal(record.name, 'MMWR Week Calculator');
assert.equal(record.category, 'Time');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.sources.length, 2, 'two cited sources');
assert.ok(record.sources.every((item) => /^https:\/\/ndc\.services\.cdc\.gov\//.test(item.url)), 'CDC sources');
assert.equal(record.testCases.length, 37, '37 catalog cases');
assert.equal(record.testCases.filter((entry) => entry.kind === 'golden').length, 10);
assert.equal(record.testCases.filter((entry) => entry.kind === 'boundary').length, 8);
assert.equal(record.testCases.filter((entry) => entry.kind === 'validation').length, 19);

for (const testCase of record.testCases) {
  const input = Object.assign({}, testCase.input);
  if (testCase.expectedError) {
    assert.equal(failure(input), testCase.expectedError, 'refusal: ' + testCase.name);
    continue;
  }
  const result = run(input);
  assert.deepEqual(Object.keys(testCase.expected).sort(), Object.keys(result).sort(), 'result shape: ' + testCase.name);
  for (const key of Object.keys(testCase.expected)) {
    assert.deepEqual(result[key], testCase.expected[key], testCase.name + ' ' + key);
  }
}

// ---- A slug, name or alias belongs to one tool only and the new tags are new.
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
for (const tag of ['mmwr', 'mmwr-week', 'epi-week', 'epidemiologic-week', 'cdc-calendar', 'week-numbering']) {
  assert.ok(record.tags.includes(tag), 'the record carries ' + tag);
  const owners = catalog.tools.filter((tool) => tool.slug !== slug && (tool.tags || []).includes(tag));
  assert.equal(owners.length, 0, tag + ' is unique to this tool');
}

// ---- Catalog totals and the category this tool joins.
assert.equal(catalog.tools.length, 3158, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2896, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Time').length, 84, 'Time count');

// ---- Page contract.
assert.ok(/<h1>MMWR Week Calculator<\/h1>/.test(html), 'heading');
assert.ok(/<form id="mmwr-form" novalidate>/.test(html), 'form');
for (const id of ['mode', 'date', 'date-field', 'year', 'year-field', 'week', 'week-field',
  'year-hint', 'week-hint', 'date-hint', 'err', 'run', 'status', 'out', 'headline', 'stats', 'notes', 'method']) {
  assert.ok(html.includes('id="' + id + '"'), 'element id: ' + id);
}
for (const label of ['You have', 'Date to place', 'MMWR year', 'MMWR week']) {
  assert.ok(html.includes('>' + label + '</label>'), 'label: ' + label);
}
for (const option of ['A calendar date', 'An MMWR year and week']) {
  assert.ok(html.includes('>' + option + '</option>'), 'option: ' + option);
}
assert.ok(/<option value="date" selected>A calendar date<\/option>/.test(html), 'the date mode is the default');
assert.ok(/<input id="date" type="date" min="1900-01-01" max="2200-12-31"/.test(html), 'the date input is bounded');
assert.ok(/<input id="year" type="text" inputmode="numeric"/.test(html), 'the year is a numeric text field');
assert.ok(/<input id="week" type="text" inputmode="numeric"/.test(html), 'the week is a numeric text field');
assert.ok(/<button type="submit" id="run">Find the MMWR week<\/button>/.test(html), 'submit button');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/aria-describedby="year-hint"/.test(html), 'the year is described');
assert.ok(/aria-describedby="week-hint"/.test(html), 'the week is described');
assert.ok(/\[hidden\]\{display:none !important\}/.test(html), 'hidden panels stay hidden');
assert.ok(/Sunday to Saturday/.test(html), 'the method note states the week boundaries');
assert.ok(/at least four days/.test(html), 'the method note states the four-day rule');
assert.ok(/52 or 53/.test(html), 'the method note explains the 52/53-week year');
assert.ok(/ISO 8601/.test(html), 'the method note names the ISO difference');
assert.ok(!/https?:\/\//.test(html), 'no off-site links or requests');
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'no inline event handlers');
assert.equal((html.match(/<script>/g) || []).length, 1, 'a single inline script block');
assert.equal((html.match(/<script[^>]*src=/g) || []).length, 2, 'the theme and shell scripts only');

console.log('mmwr week calculator: ok (' + sweptDays + ' dates and ' + sweptWeeks + ' weeks swept, 301 years checked)');
