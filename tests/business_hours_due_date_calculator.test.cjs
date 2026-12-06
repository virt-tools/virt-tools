/* Business hours due date: catalog replay, an independent minute-scan
   reference over 300 seeded starts and budgets, invariant checks, formatting,
   refusals, name/alias uniqueness and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'business-hours-due-date-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* business-hours-core:start */';
const endMarker = '/* business-hours-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|new Date/.test(core), 'the core stays free of DOM access and wall-clock time');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = BusinessHoursCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.solve(input));
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};

// ---- An independent reference: walk forward minute by minute and stop when
// the requested working minutes have been spent. Nothing here reuses the
// page's per-day clipping.
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MINUTE = 60000;
const DAY = 86400000;

function toEpoch(text) {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(text);
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]),
    Number(match[4]), Number(match[5]));
}

function stampOf(epoch) {
  const date = new Date(epoch);
  return date.getUTCFullYear() + '-' + String(date.getUTCMonth() + 1).padStart(2, '0') + '-' +
    String(date.getUTCDate()).padStart(2, '0') + 'T' +
    String(date.getUTCHours()).padStart(2, '0') + ':' + String(date.getUTCMinutes()).padStart(2, '0');
}

function minutesOf(text) {
  const value = String(text).trim();
  if (value.includes(':')) {
    const [hours, mins] = value.split(':');
    return Number(hours) * 60 + Number(mins);
  }
  return Math.round(Number(value) * 60);
}

function reference(input) {
  const from = toEpoch(input.start);
  const need = minutesOf(input.hours);
  const open = C.parseDateTime('2000-01-01T' + input.dayStart.slice(0, 5), 'bad').minutes;
  const close = C.parseDateTime('2000-01-01T' + input.dayEnd.slice(0, 5), 'bad').minutes;
  const picked = new Set(input.days.map((name) => WEEKDAYS.indexOf(name)));
  const holidays = new Set(input.holidays.split(/[\n,;]+/).map((value) => value.trim()).filter(Boolean));
  const limit = from + 3700 * DAY;
  let counted = 0;
  const credit = [];
  let due = null;
  for (let stamp = from; stamp < limit; stamp += MINUTE) {
    const minute = Math.floor((stamp % DAY) / MINUTE);
    if (minute < open || minute >= close) continue;
    const days = Math.floor(stamp / DAY);
    const weekday = ((days + 3) % 7 + 7) % 7;
    if (!picked.has(weekday)) continue;
    const civil = C.fromDays(days);
    const key = civil.year + '-' + String(civil.month).padStart(2, '0') + '-' +
      String(civil.day).padStart(2, '0');
    if (holidays.has(key)) continue;
    counted += 1;
    if (credit.length && credit[credit.length - 1].date === key) credit[credit.length - 1].minutes += 1;
    else credit.push({ date: key, weekday: WEEKDAYS[weekday], minutes: 1 });
    if (counted === need) { due = stamp + MINUTE; break; }
  }
  return { due, credit };
}

// ---- Exported contract.
assert.equal(C.MAX_DAYS, 3700);
assert.equal(C.MAX_MINUTES, 3700 * 1440);
assert.deepEqual(plain(Object.keys(C)).sort(),
  ['MAX_DAYS', 'MAX_MINUTES', 'MESSAGES', 'WEEKDAYS', 'daysInMonth', 'formatDay', 'formatDuration',
    'formatHours', 'formatMoment', 'formatSpan', 'fromDays', 'isLeap', 'parseDateTime', 'parseDuration',
    'solve', 'toDays', 'toHours', 'weekdayIndex']);
assert.equal(C.isLeap(2028), true);
assert.equal(C.isLeap(2100), false);
assert.equal(C.isLeap(2000), true);
assert.equal(C.daysInMonth(2028, 2), 29);
assert.equal(C.daysInMonth(2026, 4), 30);
assert.equal(C.weekdayIndex(C.toDays(2026, 12, 7)), 0); // a Monday
assert.deepEqual(plain(C.fromDays(C.toDays(2028, 2, 29))), { year: 2028, month: 2, day: 29 });

// ---- Duration parsing.
assert.equal(C.parseDuration('6'), 360);
assert.equal(C.parseDuration('6.5'), 390);
assert.equal(C.parseDuration('.75'), 45);
assert.equal(C.parseDuration('6:30'), 390);
assert.equal(C.parseDuration('0:01'), 1);
assert.equal(C.parseDuration(' 12 '), 720);

// ---- Formatting.
assert.equal(C.formatDuration(0), '0 min');
assert.equal(C.formatDuration(1), '1 min');
assert.equal(C.formatDuration(60), '1 h');
assert.equal(C.formatDuration(150), '2 h 30 min');
assert.equal(C.formatHours(30), '0.5 h');
assert.equal(C.formatHours(390), '6.5 h');
assert.equal(C.formatDay('2026-12-07'), 'Mon 7 Dec 2026');
assert.equal(C.formatMoment('2026-12-07T15:00'), 'Mon 7 Dec 2026 15:00');
assert.equal(C.formatSpan(1), '1 calendar day');
assert.equal(C.formatSpan(3), '3 calendar days');

// ---- 300 seeded starts and budgets against the minute-by-minute reference.
let seed = 20261207;
const random = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};
let checked = 0;
for (let trial = 0; trial < 300; trial += 1) {
  const base = Date.UTC(2026, 0, 1) + Math.floor(random() * 3000) * DAY;
  const from = base + Math.floor(random() * 1440) * MINUTE;
  const open = Math.floor(random() * 1380);
  const close = open + 1 + Math.floor(random() * (1440 - open - 1));
  const days = WEEKDAYS.filter(() => random() < 0.6);
  if (days.length === 0) days.push('Mon');
  // Keep the budget inside eight weeks of the chosen weekdays' capacity, so
  // every seeded case has a due time well inside the 3,700-day search.
  const capacity = days.length * (close - open) * 8;
  const need = 1 + Math.floor(random() * Math.max(1, Math.min(60 * 24 * 3, capacity)));
  const holidayStamp = base + Math.floor(random() * 25) * DAY;
  const input = {
    start: stampOf(from),
    hours: Math.floor(need / 60) + ':' + String(need % 60).padStart(2, '0'),
    dayStart: String(Math.floor(open / 60)).padStart(2, '0') + ':' + String(open % 60).padStart(2, '0'),
    dayEnd: String(Math.floor(close / 60)).padStart(2, '0') + ':' + String(close % 60).padStart(2, '0'),
    days,
    holidays: random() < 0.4 ? stampOf(holidayStamp).slice(0, 10) : ''
  };
  const result = run(input);
  const expected = reference(input);
  assert.ok(expected.due !== null, 'reference found a due time');
  assert.equal(result.dueText, C.formatMoment(stampOf(expected.due)), 'seeded due ' + trial + ' ' + JSON.stringify(input));
  assert.equal(result.requestMinutes, need);
  assert.equal(result.workingDays, expected.credit.length, 'seeded days ' + trial);
  assert.deepEqual(result.breakdown, expected.credit, 'seeded breakdown ' + trial);
  checked += 1;
}
assert.equal(checked, 300);

// ---- Invariants over the same kind of input.
for (let trial = 0; trial < 60; trial += 1) {
  const base = Date.UTC(2027, 0, 1) + Math.floor(random() * 900) * DAY;
  const from = base + Math.floor(random() * 1440) * MINUTE;
  const need = 1 + Math.floor(random() * 60 * 24 * 90);
  const input = {
    start: stampOf(from),
    hours: Math.floor(need / 60) + ':' + String(need % 60).padStart(2, '0'),
    dayStart: '08:00',
    dayEnd: '18:30',
    days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
    holidays: ''
  };
  const result = run(input);
  assert.equal(result.requestMinutes, need, 'the whole budget is spent');
  assert.equal(result.breakdown.reduce((sum, entry) => sum + entry.minutes, 0), need, 'the parts fill the budget');
  assert.equal(result.waitMinutes, result.outsideMinutes + need, 'wall time = working time + waiting');
  assert.equal(result.workingDays, result.breakdown.length, 'one row per touched day');
  assert.equal(result.dailyMinutes, 630);
  assert.equal(result.calendarDays, result.breakdown.length >= 1
    ? (C.toDays(...result.due.date.split('-').map(Number)) - C.toDays(...input.start.slice(0, 10).split('-').map(Number))) + 1
    : result.calendarDays, 'calendar span matches the due date');
  for (const entry of result.breakdown) {
    assert.ok(entry.minutes > 0 && entry.minutes <= result.dailyMinutes, 'each day stays inside the window');
    assert.equal(C.formatDay(entry.date).slice(0, 3), entry.weekday, 'the weekday matches the date');
  }
  const dates = result.breakdown.map((entry) => entry.date);
  assert.deepEqual(dates, [...dates].sort(), 'days are listed in order');
  const dueStamp = toEpoch(result.due.date + 'T' + String(result.due.hour).padStart(2, '0') + ':' + String(result.due.minute).padStart(2, '0'));
  assert.ok(dueStamp > from, 'the due time is after the start');
  assert.equal(result.dueAtWindowClose, result.due.minutes === 18 * 60 + 30, 'window-close flag matches the time');
}

// ---- Catalog replay of the published cases.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');
assert.equal(record.name, 'Business Hours Due Date Calculator');
assert.equal(record.category, 'Time');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.sources.length, 0, 'bespoke scheduling carries no citation');
assert.equal(record.testCases.length, 32, '32 catalog cases');
assert.equal(record.testCases.filter((entry) => entry.kind === 'golden').length, 8);
assert.equal(record.testCases.filter((entry) => entry.kind === 'boundary').length, 8);
assert.equal(record.testCases.filter((entry) => entry.kind === 'validation').length, 16);

for (const testCase of record.testCases) {
  const input = {
    start: testCase.input.start,
    hours: testCase.input.hours,
    dayStart: testCase.input.dayStart,
    dayEnd: testCase.input.dayEnd,
    days: testCase.input.days,
    holidays: testCase.input.holidays
  };
  if (testCase.expected.error) {
    assert.equal(failure(input), testCase.expected.error, 'refusal: ' + testCase.name);
    continue;
  }
  const result = run(input);
  const expected = testCase.expected;
  for (const key of ['requestMinutes', 'dueText', 'due', 'dueAtWindowClose', 'calendarDays',
    'workingDays', 'waitMinutes', 'outsideMinutes', 'dailyMinutes']) {
    assert.deepEqual(result[key], expected[key], testCase.name + ' ' + key);
  }
  assert.deepEqual(result.breakdown, expected.breakdown, testCase.name + ' breakdown');
}

// ---- A slug, name or alias lives in one place.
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
assert.ok(!catalog.tools.some((tool) => tool.slug === 'business-hours'), 'no separate business-hours tool');
assert.ok(!catalog.tools.some((tool) => tool.slug === 'due-date-calculator'), 'no separate due-date tool');

// ---- Refusals stay specific.
const base = { start: '2026-12-07T09:00', hours: '6', dayStart: '09:00',
  dayEnd: '17:00', days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'], holidays: '' };
assert.equal(failure({ ...base, start: '' }),
  'Enter a start date and time, for example 2026-12-07 09:00.');
assert.equal(failure({ ...base, start: '2026-12-32T09:00' }),
  'Enter a start date and time, for example 2026-12-07 09:00.');
assert.equal(failure({ ...base, start: '2026-02-30T09:00' }),
  'Enter a start date and time, for example 2026-12-07 09:00.');
assert.equal(failure({ ...base, hours: '' }),
  'Enter the working time to add as hours (6 or 6.5) or hours:minutes (6:30).');
assert.equal(failure({ ...base, hours: '-1' }),
  'Enter the working time to add as hours (6 or 6.5) or hours:minutes (6:30).');
assert.equal(failure({ ...base, hours: '6:60' }),
  'Enter the working time to add as hours (6 or 6.5) or hours:minutes (6:30).');
assert.equal(failure({ ...base, hours: '0' }), 'Add at least one minute of working time.');
assert.equal(failure({ ...base, hours: '0.001' }), 'Add at least one minute of working time.');
assert.equal(failure({ ...base, days: [] }), 'Pick at least one working day.');
assert.equal(failure({ ...base, days: ['Mon', 'Funday'] }), 'Name the working days Monday through Sunday.');
assert.equal(failure({ ...base, dayStart: '9am' }),
  'Enter the working day as two times in 24-hour form, for example 09:00 and 17:00.');
assert.equal(failure({ ...base, dayEnd: '24:00' }),
  'Enter the working day as two times in 24-hour form, for example 09:00 and 17:00.');
assert.equal(failure({ ...base, dayEnd: '09:00' }),
  'The working day has to end after it starts; an overnight shift needs two ranges.');
assert.equal(failure({ ...base, holidays: '25 December' }),
  'Each holiday has to be a real date in YYYY-MM-DD form, one per line.');
assert.equal(failure({ ...base, holidays: '2026-02-29' }),
  'Each holiday has to be a real date in YYYY-MM-DD form, one per line.');
assert.equal(failure({ ...base, hours: '90000' }),
  'That is more working time than fits in ten years.');
assert.equal(failure({ ...base, hours: '80000', dayEnd: '09:01' }),
  'No opening falls within ten years of the start; check the working days and holidays.');

// ---- Page contract.
assert.ok(/<h1>Business Hours Due Date Calculator<\/h1>/.test(html), 'heading');
assert.ok(/<form id="due-form" novalidate>/.test(html), 'form');
for (const id of ['in-start', 'in-hours', 'in-day-start', 'in-day-end', 'in-holidays', 'err', 'run',
  'copy', 'clear', 'status', 'out', 'headline', 'sub', 'rows', 'days', 'method']) {
  assert.ok(html.includes('id="' + id + '"'), 'element id: ' + id);
}
for (const label of ['Start', 'Working time to add', 'Working day starts', 'Working day ends', 'Holidays (optional)']) {
  assert.ok(html.includes('>' + label + '</label>'), 'label: ' + label);
}
for (let index = 0; index < 7; index += 1) {
  assert.ok(html.includes('id="wd-' + index + '"'), 'weekday checkbox ' + index);
  assert.ok(html.includes('<label for="wd-' + index + '">' + WEEKDAYS[index] + '</label>'),
    'weekday label ' + index);
}
assert.ok(/<button type="submit" id="run">Calculate due date<\/button>/.test(html), 'submit button');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/<th scope="col" class="num">Value<\/th>/.test(html), 'table header');
assert.ok(/nothing is sent or stored/.test(html), 'the note states local only');
assert.ok(!/https?:\/\//.test(html), 'no off-site links or requests');
assert.ok(!/<script[^>]+src="(?!\/assets\/)/.test(html), 'only local scripts');
assert.ok(!/\son(click|input|change|submit|keydown)=/.test(html), 'no inline event handlers');
assert.equal(html.match(/<script/g).length, 3, 'theme init, shared app and the tool script');
const ids = html.match(/\bid="[^"]+"/g).map((value) => value.slice(4, -1));
assert.equal(new Set(ids).size, ids.length, 'no duplicate ids');

console.log('business hours due date: all assertions passed');
