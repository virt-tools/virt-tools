/* Regression checks for the DST gap and ambiguity checker.
 * The pinned instants come from the IANA time-zone database; the same cases
 * were cross-checked against Python's zoneinfo on the host before being
 * written into the catalog record.
 */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'dst-gap-ambiguity-checker';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* dst-gap-core:start */';
const endMarker = '/* dst-gap-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'gap core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = DstGapCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
const failure = (fn) => {
  try { fn(); } catch (error) { return error.message; }
  return null;
};
const wallOf = (iso, zone) => plain(C.wallFields(Date.parse(iso), zone));

// ---- 1. The catalog record is present, listed and conservative.
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'DST Gap & Ambiguity Checker');
assert.equal(record.category, 'Time');
assert.equal(record.subcategory, 'Analysis & validation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.ok(record.description.length > 80, 'description is too thin');
assert.ok(record.method.includes('Intl.DateTimeFormat'), 'method names the offset source');
assert.ok(record.method.includes('every six hours'), 'method states the sampling window');
assert.ok(record.tags.includes('dst') && record.tags.includes('ambiguous-time'), 'tags name the domain');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are unique');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are unique');
assert.ok(record.sources.length >= 2, 'at least two references are cited');
for (const source of record.sources) {
  assert.ok(source.title && /^https:\/\//.test(source.url), 'source has a title and an https URL');
}

// ---- 2. Every documented case replays through the core.
assert.ok(record.testCases.length >= 25, 'the record documents a useful number of cases');
let goldens = 0;
let refusals = 0;
for (const testCase of record.testCases) {
  if (testCase.expectedError) {
    assert.equal(failure(() => C.check(testCase.input)), testCase.expectedError, 'message for ' + testCase.name);
    refusals += 1;
    continue;
  }
  const result = plain(C.check(testCase.input));
  assert.deepEqual(Object.keys(result).sort(), Object.keys(testCase.expected).sort(),
    'result fields for ' + testCase.name);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    assert.deepEqual(result[key], expected, testCase.name + ' / ' + key);
  }
  goldens += 1;
}
assert.ok(goldens >= 15 && refusals >= 5, 'golden and refusal cases are both present');

// ---- 3. Known transitions resolve exactly, from the tz database.
const nyGap = C.check({ zone: 'America/New_York', date: '2026-03-08', time: '02:30' });
assert.equal(nyGap.status, 'nonexistent');
assert.equal(nyGap.gapStartText, 'Sun 8 Mar 2026, 02:00');
assert.equal(nyGap.gapEndText, 'Sun 8 Mar 2026, 03:00');
assert.equal(nyGap.gapShiftText, '1 hour');
assert.equal(nyGap.gapBeforeOffset, 'UTC-05:00');
assert.equal(nyGap.gapAfterOffset, 'UTC-04:00');
assert.equal(nyGap.gapTransitionUtc, '2026-03-08T07:00:00.000Z');

const nyFold = C.check({ zone: 'America/New_York', date: '2026-11-01', time: '01:30' });
assert.equal(nyFold.status, 'ambiguous');
assert.equal(nyFold.firstUtc, '2026-11-01T05:30:00.000Z');
assert.equal(nyFold.secondUtc, '2026-11-01T06:30:00.000Z');
assert.equal(nyFold.firstOffset, 'UTC-04:00');
assert.equal(nyFold.secondOffset, 'UTC-05:00');
assert.equal(nyFold.secondOffsetSeconds - nyFold.firstOffsetSeconds, -3600);

const lhGap = C.check({ zone: 'Australia/Lord_Howe', date: '2026-10-04', time: '02:15' });
assert.equal(lhGap.status, 'nonexistent');
assert.equal(lhGap.gapShiftText, '30 minutes');
assert.equal(lhGap.gapTransitionUtc, '2026-10-03T15:30:00.000Z');

const monrovia = C.check({ zone: 'Africa/Monrovia', date: '1971-06-15', time: '12:00' });
assert.equal(monrovia.status, 'unique');
assert.equal(monrovia.firstUtc, '1971-06-15T12:44:30.000Z');
assert.equal(monrovia.firstOffset, 'UTC-00:44:30');
assert.equal(monrovia.firstOffsetSeconds, -2670);

// ---- 4. Every occurrence really carries the requested wall clock.
const pinned = [
  ['America/New_York', '2026-11-01', '01:30'],
  ['Europe/Berlin', '2026-10-25', '02:30'],
  ['Australia/Lord_Howe', '2026-04-05', '01:45'],
  ['Australia/Sydney', '2026-04-05', '02:30'],
  ['America/St_Johns', '2026-11-01', '01:30'],
  ['Asia/Kolkata', '2026-01-15', '09:00'],
  ['Africa/Monrovia', '1971-06-15', '12:00']
];
for (const [zone, date, time] of pinned) {
  const result = C.check({ zone, date, time });
  assert.ok(result.occurrenceCount >= 1, zone + ' should resolve');
  const wanted = { y: Number(date.slice(0, 4)), mo: Number(date.slice(5, 7)), d: Number(date.slice(8, 10)),
    h: Number(time.slice(0, 2)), mi: Number(time.slice(3, 5)), s: 0 };
  for (const iso of [result.firstUtc, result.secondUtc].filter(Boolean)) {
    assert.deepEqual(wallOf(iso, zone), wanted, zone + ' occurrence reads back as the wall time');
  }
}

// ---- 5. Formatting and constants.
assert.equal(C.DEFAULT_ZONE, 'America/New_York');
assert.equal(C.MIN_YEAR, 1900);
assert.equal(C.MAX_YEAR, 2100);
assert.equal(C.SAMPLE_STEP_MS, 6 * 3600000);
assert.equal(C.WINDOW_MS, 36 * 3600000);
assert.deepEqual(plain(C.MONTHS), ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']);
assert.deepEqual(plain(C.WEEKDAYS), ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);
assert.deepEqual(
  [-2670, -9000, -18000, 0, 3600, 19800, 45900].map((seconds) => C.formatOffset(seconds)),
  ['UTC-00:44:30', 'UTC-02:30', 'UTC-05:00', 'UTC+00:00', 'UTC+01:00', 'UTC+05:30', 'UTC+12:45']
);
assert.equal(C.formatOffset(3661), 'UTC+01:01:01');
assert.deepEqual(
  [1800, 3600, 5400, 86400].map((seconds) => C.formatShift(seconds)),
  ['30 minutes', '1 hour', '1 hour 30 minutes', '24 hours']
);
assert.equal(C.formatClock({ h: 2, mi: 5 }), '02:05');
assert.equal(C.formatDateTime({ y: 2026, mo: 3, d: 8, h: 2, mi: 0 }), 'Sun 8 Mar 2026, 02:00');
assert.equal(C.formatDateTime({ y: 2026, mo: 11, d: 1, h: 1, mi: 30 }), 'Sun 1 Nov 2026, 01:30');

// ---- 6. Input validation names the field and the range.
assert.deepEqual(plain(C.ERRORS), {
  zone: 'Choose a time zone, such as America/New_York.',
  dateFormat: 'Enter a date as YYYY-MM-DD.',
  dateRange: 'Enter a year between 1900 and 2100.',
  dateInvalid: 'That date does not exist: check the day and month.',
  timeFormat: 'Enter a time as HH:MM on a 24-hour clock.',
  timeRange: 'Enter an hour from 00 to 23 and minutes from 00 to 59.'
});
const invalid = [
  [{ zone: '', date: '2026-12-07', time: '09:00' }, C.ERRORS.zone],
  [{ zone: 'Mars/Base', date: '2026-12-07', time: '09:00' }, C.ERRORS.zone],
  [{ zone: ' UTC ', date: '2026-12-07', time: '09:00' }, null],
  [{ zone: 'UTC', date: '', time: '09:00' }, C.ERRORS.dateFormat],
  [{ zone: 'UTC', date: '2026-12', time: '09:00' }, C.ERRORS.dateFormat],
  [{ zone: 'UTC', date: '1899-12-31', time: '09:00' }, C.ERRORS.dateRange],
  [{ zone: 'UTC', date: '2101-01-01', time: '09:00' }, C.ERRORS.dateRange],
  [{ zone: 'UTC', date: '2026-02-30', time: '09:00' }, C.ERRORS.dateInvalid],
  [{ zone: 'UTC', date: '2026-13-01', time: '09:00' }, C.ERRORS.dateInvalid],
  [{ zone: 'UTC', date: '2026-12-07', time: '9' }, C.ERRORS.timeFormat],
  [{ zone: 'UTC', date: '2026-12-07', time: '09:0' }, C.ERRORS.timeFormat],
  [{ zone: 'UTC', date: '2026-12-07', time: '24:00' }, C.ERRORS.timeRange],
  [{ zone: 'UTC', date: '2026-12-07', time: '09:60' }, C.ERRORS.timeRange],
  [{ zone: 'UTC', date: '2026-12-07', time: '-1:00' }, C.ERRORS.timeFormat]
];
for (const [input, message] of invalid) {
  if (message === null) {
    assert.equal(failure(() => C.check(input)), null, 'a padded zone is accepted');
    continue;
  }
  assert.equal(failure(() => C.check(input)), message, JSON.stringify(input));
}
assert.equal(C.validZone('America/New_York'), true);
assert.equal(C.validZone('UTC'), true);
assert.equal(C.validZone(' Europe/Paris '), true);
assert.equal(C.validZone('Mars/Base'), false);
assert.equal(C.validZone(''), false);
assert.equal(C.validZone(null), false);

// ---- 7. Invariants: any instant's own wall clock resolves back to that instant.
const zones = [
  'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles',
  'America/St_Johns', 'America/Santiago', 'America/Sao_Paulo',
  'Europe/London', 'Europe/Berlin', 'Europe/Athens', 'Europe/Lisbon',
  'Africa/Casablanca', 'Africa/Johannesburg', 'Asia/Kolkata', 'Asia/Tokyo',
  'Australia/Sydney', 'Australia/Lord_Howe', 'Pacific/Auckland', 'Pacific/Chatham'
];
let seed = 20261207;
function next() {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
}
let unique = 0;
let ambiguous = 0;
let nonexistent = 0;
for (let round = 0; round < 300; round += 1) {
  const zone = zones[Math.floor(next() * zones.length)];
  const instant = Date.UTC(2026, 0, 1) + Math.floor(next() * 365 * 1440) * 60000;
  const wall = C.wallFields(instant, zone);
  const date = wall.y + '-' + String(wall.mo).padStart(2, '0') + '-' + String(wall.d).padStart(2, '0');
  const time = String(wall.h).padStart(2, '0') + ':' + String(wall.mi).padStart(2, '0');
  const result = C.check({ zone, date, time });
  assert.ok(result.status !== 'nonexistent', zone + ' instant must exist: ' + date + ' ' + time);
  assert.equal(result.occurrenceCount, result.status === 'ambiguous' ? 2 : 1);
  assert.ok([result.firstUtc, result.secondUtc].includes(new Date(instant).toISOString()),
    'the instant that produced the wall clock is one of its resolutions');
  const wanted = { y: wall.y, mo: wall.mo, d: wall.d, h: wall.h, mi: wall.mi, s: 0 };
  assert.deepEqual(wallOf(result.firstUtc, zone), wanted, 'first occurrence wall clock');
  if (result.occurrenceCount === 2) {
    assert.deepEqual(wallOf(result.secondUtc, zone), wanted, 'second occurrence wall clock');
    assert.ok(result.secondOffsetSeconds < result.firstOffsetSeconds, 'the clock goes back between the two');
    assert.ok(Date.parse(result.secondUtc) > Date.parse(result.firstUtc), 'the occurrences are ordered');
    ambiguous += 1;
  } else {
    unique += 1;
  }
}

// Targeted transition interiors: the repeated and skipped stretches themselves.
const transitions = [
  ['America/New_York', '2026-03-08', '02:15', 'nonexistent'],
  ['America/New_York', '2026-11-01', '01:15', 'ambiguous'],
  ['Europe/Berlin', '2026-03-29', '02:15', 'nonexistent'],
  ['Europe/Berlin', '2026-10-25', '02:15', 'ambiguous'],
  ['Australia/Sydney', '2026-10-04', '02:15', 'nonexistent'],
  ['Australia/Sydney', '2026-04-05', '02:15', 'ambiguous'],
  ['Australia/Lord_Howe', '2026-10-04', '02:15', 'nonexistent'],
  ['Australia/Lord_Howe', '2026-04-05', '01:45', 'ambiguous'],
  ['Pacific/Chatham', '2026-09-27', '02:45', 'nonexistent'],
  ['America/Santiago', '2026-09-06', '00:30', 'nonexistent']
];
for (const [zone, date, time, status] of transitions) {
  const result = C.check({ zone, date, time });
  assert.equal(result.status, status, zone + ' ' + date + ' ' + time);
  if (status === 'nonexistent') {
    assert.ok(result.gapSeconds > 0 && result.gapShiftText, 'a skipped time reports the gap');
    assert.ok(result.gapStartText && result.gapEndText && result.gapTransitionUtc, 'gap text is complete');
    assert.ok(Number.isFinite(Date.parse(result.gapTransitionUtc)), 'the change instant parses');
    assert.ok(result.firstUtc === null && result.secondUtc === null, 'a skipped time has no instant');
    nonexistent += 1;
  } else {
    assert.ok(result.secondOffsetSeconds < result.firstOffsetSeconds, 'the repeated interval has two offsets');
    ambiguous += 1;
  }
}
assert.ok(unique >= 250 && ambiguous >= 4 && nonexistent >= 6,
  'the sweep covers all three outcomes, got ' + unique + '/' + ambiguous + '/' + nonexistent);

// ---- 8. Page contract: shared shell, no external loading, unique ids, labelled fields.
assert.ok(html.includes('<h1>DST Gap &amp; Ambiguity Checker</h1>'), 'the heading names the tool');
assert.ok(html.includes('/assets/app.js'), 'the shared shell runs on the page');
assert.ok(!/https?:\/\//.test(html), 'the page loads and links nothing from another origin');
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'the page markup carries no inline handlers');
assert.ok(html.includes('aria-live="polite"'), 'the result is announced');
assert.ok(html.includes('id="verdict"') && html.includes('id="explain"'), 'the result has a verdict and an explanation');
assert.ok(html.includes('id="facts"') && html.includes('id="facts-body"'), 'the resolution table is wired');
for (const field of ['zone', 'custom', 'date', 'time']) {
  assert.ok(html.includes('for="' + field + '"') && html.includes('id="' + field + '"'), 'field ' + field + ' is labelled');
}
const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'ids are unique');
assert.ok(!/type="datetime-local"/.test(html), 'the zone and wall time stay separate inputs');

console.log('DST gap and ambiguity: all checks passed, ' + goldens + ' golden, ' + refusals + ' refusal, '
  + unique + ' unique, ' + ambiguous + ' ambiguous, ' + nonexistent + ' nonexistent in the sweep');
