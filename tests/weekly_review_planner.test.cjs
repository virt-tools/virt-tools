/* Weekly review planner: an independent week-range oracle, a full date sweep,
   catalog replay, summary wording and the page's offline contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'weekly-review-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* weekly-review-core:start */';
const endMarker = '/* weekly-review-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = WeeklyReviewCore;', sandbox);
const C = sandbox.module.exports;

const DAY = 86400000;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.buildReview(input));
const failure = (input) => {
  try { C.buildReview(input); } catch (error) { return error.message; }
  return null;
};

// ---- An independent oracle: millisecond timestamps and the platform's own
// UTC calendar, written without reusing any of the page's helpers.
function oracleMs(iso) {
  const [year, month, day] = iso.split('-').map(Number);
  return Date.UTC(year, month - 1, day);
}
function oracleIso(ms) {
  const date = new Date(ms);
  const pad = (value, width) => String(value).padStart(width, '0');
  return `${pad(date.getUTCFullYear(), 4)}-${pad(date.getUTCMonth() + 1, 2)}-${pad(date.getUTCDate(), 2)}`;
}
function oracleLong(iso) {
  const [year, month, day] = iso.split('-').map(Number);
  return `${day} ${MONTHS[month - 1]} ${year}`;
}
function oracleWeekLabel(startIso, endIso) {
  const [sy, sm, sd] = startIso.split('-').map(Number);
  const [ey, em, ed] = endIso.split('-').map(Number);
  if (sy === ey && sm === em) return `${sd}\u2013${ed} ${MONTHS[em - 1]} ${ey}`;
  if (sy === ey) return `${sd} ${MONTHS[sm - 1]} \u2013 ${ed} ${MONTHS[em - 1]} ${ey}`;
  return `${sd} ${MONTHS[sm - 1]} ${sy} \u2013 ${ed} ${MONTHS[em - 1]} ${ey}`;
}

// ---- Constants and helpers agree with the documented window.
assert.equal(C.MIN_YEAR, 1900);
assert.equal(C.MAX_YEAR, 2200);
assert.equal(C.MAX_PRIORITIES, 3);
assert.equal(C.MONTHS.length, 12);
assert.equal(C.WEEKDAYS.length, 7);
assert.equal(C.isLeapYear(2000), true);
assert.equal(C.isLeapYear(2100), false);
assert.equal(C.isLeapYear(2024), true);
assert.equal(C.daysInMonth(2024, 2), 29);
assert.equal(C.daysInMonth(2100, 2), 28);
assert.equal(C.daysInMonth(2026, 4), 30);

// ---- Every day in the supported window dates a seven-day week that ends on it.
const first = oracleMs('1900-01-01');
const last = oracleMs('2200-12-31');
let days = 0;
for (let ms = first; ms <= last; ms += DAY) {
  const endIso = oracleIso(ms);
  const week = C.weekRange(endIso);
  const startMs = ms - 6 * DAY;
  assert.equal(week.weekStartIso, oracleIso(startMs), 'start for ' + endIso);
  assert.equal(week.weekEndIso, endIso);
  assert.equal(week.weekStartLong, oracleLong(oracleIso(startMs)));
  assert.equal(week.weekEndLong, oracleLong(endIso));
  assert.equal(week.endWeekday, WEEKDAYS[new Date(ms).getUTCDay()], 'weekday for ' + endIso);
  assert.equal(week.startWeekday, WEEKDAYS[new Date(startMs).getUTCDay()]);
  assert.equal(week.weekLabel, oracleWeekLabel(oracleIso(startMs), endIso), 'label for ' + endIso);
  assert.equal(week.days, 7);
  days += 1;
}
assert.equal(days, 109938);

// ---- Lines are trimmed, blanks dropped, and bars split at the last bar.
assert.deepEqual(plain(C.parseLines(' one \n\n two \r\n ')), ['one', 'two']);
assert.deepEqual(plain(C.parseDatedLines('Task\r\n  Other | 2026-12-10 \r\n')), plain([
  { label: 'Task', date: null, line: 1 },
  { label: 'Other', date: C.parseIsoDate('2026-12-10'), line: 2 }
]));
assert.deepEqual(plain(C.parseDatedLines('Q1 | Q2 planning | 2026-12-20')), plain([
  { label: 'Q1 | Q2 planning', date: C.parseIsoDate('2026-12-20'), line: 1 }
]));

// ---- Catalog replay: every case in the shipped record must agree.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.listed, true);
assert.equal(record.category, 'Personal Productivity');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.ok(record.testCases.length >= 20, 'enough catalog cases');
const kinds = new Set(record.testCases.map((item) => item.kind));
assert.ok(kinds.has('golden') && kinds.has('boundary') && kinds.has('validation'));

for (const item of record.testCases) {
  if (item.expectedError) {
    assert.equal(failure(item.input), item.expectedError, item.name);
  } else {
    const actual = run(item.input);
    assert.deepEqual(Object.keys(actual).sort(), [
      'commitmentCount', 'dueCount', 'dueThisWeek', 'endWeekday', 'extraPriorityCount',
      'longestStalled', 'longestStalledDays', 'notes', 'overdue', 'overdueCount',
      'priorities', 'priorityCount', 'stalled', 'stalledCount', 'summary', 'upcoming',
      'upcomingCount', 'weekEndIso', 'weekEndLong', 'weekLabel', 'weekStartIso',
      'weekStartLong', 'winCount'
    ], item.name);
    for (const [key, value] of Object.entries(item.expected)) {
      assert.deepEqual(actual[key], value, item.name + ': ' + key);
    }
  }
}

// ---- The summary is written from the same values it reports.
const sample = run({
  weekEnding: '2026-12-13',
  wins: 'Shipped the pricing page\nCleared the support backlog',
  commitments: 'Pricing copy | 2026-12-10\nBoard deck | 2026-12-13\nHire a designer',
  stalled: 'Vendor comparison | 2026-11-28',
  priorities: 'Finish the Q1 plan\nReview the hiring brief\nBook the offsite\nExtra',
  notes: 'Budget sign-off is still open.'
});
assert.equal(sample.commitmentCount, 3);
assert.equal(sample.overdueCount, 1);
assert.equal(sample.dueCount, 1);
assert.equal(sample.upcomingCount, 0);
assert.equal(sample.priorityCount, 3);
assert.equal(sample.extraPriorityCount, 1);
assert.match(sample.summary, /^Weekly review: 7\u201313 December 2026/);
assert.match(sample.summary, /Wins \(2\)/);
assert.match(sample.summary, /Open commitments \(3\)/);
assert.match(sample.summary, /Pricing copy \| due 10 December 2026 \(overdue by 3 days\)/);
assert.match(sample.summary, /Board deck \| due 13 December 2026 \(due on the week ending\)/);
assert.match(sample.summary, /Vendor comparison \| last touched 28 November 2026 \(15 days before the week ending\)/);
assert.match(sample.summary, /Next week's priorities \(3\)/);
assert.match(sample.summary, /\(1 extra line was not used\.\)/);
assert.match(sample.summary, /Notes and risks\nBudget sign-off is still open\./);
assert.doesNotMatch(sample.summary, /\n4\./);

// ---- Priorities keep their order and only the first three survive.
const ordered = run({
  weekEnding: '2026-12-13', wins: '', commitments: '', stalled: '',
  priorities: 'Alpha\nBeta\nGamma\nDelta', notes: ''
});
assert.deepEqual(ordered.priorities, ['Alpha', 'Beta', 'Gamma']);
assert.equal(ordered.extraPriorityCount, 1);

// ---- Classification boundaries: -1 day, 0 days, +1 day.
for (const [date, status, key] of [['2026-12-12', 'overdue', 'overdueCount'],
  ['2026-12-13', 'due', 'dueCount'], ['2026-12-14', 'upcoming', 'upcomingCount']]) {
  const result = run({ weekEnding: '2026-12-13', wins: '', commitments: 'Task | ' + date, stalled: '', priorities: '', notes: '' });
  assert.equal(result[key], 1, date + ' should be ' + status);
  const other = ['overdueCount', 'dueCount', 'upcomingCount'].filter((name) => name !== key);
  for (const name of other) assert.equal(result[name], 0, date + ' should not be ' + name);
}

// ---- A date without a bar is a commitment with no due date, never an error.
const undated = run({ weekEnding: '2026-12-13', wins: '', commitments: 'No date here', stalled: '', priorities: '', notes: '' });
assert.equal(undated.commitmentCount, 1);
assert.equal(undated.overdueCount + undated.dueCount + undated.upcomingCount, 0);
assert.equal(undated.overdue[0], undefined);

// ---- Longest stalled ignores undated items and ties keep the first.
const longest = run({
  weekEnding: '2026-12-13', wins: '', commitments: '', stalled:
    'Undated\nOlder | 2026-11-20\nSlower | 2026-11-10\nTie | 2026-11-10', priorities: '', notes: ''
});
assert.equal(longest.longestStalled, 'Slower');
assert.equal(longest.longestStalledDays, 33);

// ---- Whitespace-only input is empty, and a lone bar is refused.
assert.equal(run({ weekEnding: '2026-12-13', wins: ' \n\t ', commitments: '\n', stalled: '', priorities: '', notes: ' ' }).winCount, 0);
assert.equal(failure({ weekEnding: '2026-12-13', wins: '', commitments: '|', stalled: '', priorities: '', notes: '' }),
  'Commitments line 1: add a label before the "|".');

// ---- Objects are accepted for the week ending and numbers are rejected.
assert.equal(C.weekRange({ year: 2026, month: 12, day: 13 }).weekStartIso, '2026-12-07');
assert.equal(failure({ weekEnding: { year: 2026, month: 2, day: 30 }, wins: '', commitments: '', stalled: '', priorities: '', notes: '' }),
  'Enter a real calendar day for that month.');

// ---- The page keeps its offline contract: shared header, no remote assets.
assert.match(html, /<div id="site-header"><\/div>/);
assert.match(html, /<script src="\/assets\/app\.js"><\/script>/);
assert.doesNotMatch(html, /https?:\/\/(?!www\.w3\.org)/);
assert.doesNotMatch(core, /fetch\(|XMLHttpRequest|localStorage|sessionStorage/);

console.log('weekly review planner: all assertions passed (' + days + ' dated days)');
