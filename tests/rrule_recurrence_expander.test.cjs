/* Regression checks for the RRULE recurrence core, its catalog cases and the
   page's offline contract. The golden lists in the first block are transcribed
   from the worked examples in RFC 5545 section 3.8.5.3, so the page has to
   agree with the standard rather than with itself. The second block compares
   the page against a day-by-day membership oracle written from the rule parts
   instead of from the page's period generator. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'rrule-recurrence-expander';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* rrule-core:start */');
const end = html.indexOf('/* rrule-core:end */');
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + '/* rrule-core:end */'.length);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = RruleCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.solve(Object.assign({ exdate: '', show: 12 }, input)));
const dates = (input) => run(input).occurrences;
const failure = (input) => {
  try {
    C.solve(Object.assign({ exdate: '', show: 12 }, input));
  } catch (error) {
    return error.message;
  }
  return null;
};

// ---- RFC 5545 section 3.8.5.3, example by example.
// "Every other week on Tuesday and Thursday, for 8 occurrences"
assert.deepEqual(dates({ date: '1997-09-02', time: '09:00', rrule: 'FREQ=WEEKLY;INTERVAL=2;COUNT=8;WKST=SU;BYDAY=TU,TH', show: 8 }), [
  '1997-09-02T09:00', '1997-09-04T09:00', '1997-09-16T09:00', '1997-09-18T09:00',
  '1997-09-30T09:00', '1997-10-02T09:00', '1997-10-14T09:00', '1997-10-16T09:00'
]);
// "Monthly on the first and last day of the month for 10 occurrences"
assert.deepEqual(dates({ date: '1997-09-30', time: '09:00', rrule: 'FREQ=MONTHLY;COUNT=10;BYMONTHDAY=1,-1', show: 10 }), [
  '1997-09-30T09:00', '1997-10-01T09:00', '1997-10-31T09:00', '1997-11-01T09:00', '1997-11-30T09:00',
  '1997-12-01T09:00', '1997-12-31T09:00', '1998-01-01T09:00', '1998-01-31T09:00', '1998-02-01T09:00'
]);
// "Monthly on the 2nd and 15th of the month for 10 occurrences"
assert.deepEqual(dates({ date: '1997-09-02', time: '09:00', rrule: 'FREQ=MONTHLY;COUNT=10;BYMONTHDAY=2,15', show: 10 }), [
  '1997-09-02T09:00', '1997-09-15T09:00', '1997-10-02T09:00', '1997-10-15T09:00', '1997-11-02T09:00',
  '1997-11-15T09:00', '1997-12-02T09:00', '1997-12-15T09:00', '1998-01-02T09:00', '1998-01-15T09:00'
]);
// "Yearly in June and July for 10 occurrences"
assert.deepEqual(dates({ date: '1997-06-10', time: '09:00', rrule: 'FREQ=YEARLY;COUNT=10;BYMONTH=6,7', show: 10 }), [
  '1997-06-10T09:00', '1997-07-10T09:00', '1998-06-10T09:00', '1998-07-10T09:00', '1999-06-10T09:00',
  '1999-07-10T09:00', '2000-06-10T09:00', '2000-07-10T09:00', '2001-06-10T09:00', '2001-07-10T09:00'
]);
// "Every other year on January, February, and March for 10 occurrences"
assert.deepEqual(dates({ date: '1997-03-10', time: '09:00', rrule: 'FREQ=YEARLY;INTERVAL=2;COUNT=10;BYMONTH=1,2,3', show: 10 }), [
  '1997-03-10T09:00', '1999-01-10T09:00', '1999-02-10T09:00', '1999-03-10T09:00', '2001-01-10T09:00',
  '2001-02-10T09:00', '2001-03-10T09:00', '2003-01-10T09:00', '2003-02-10T09:00', '2003-03-10T09:00'
]);
// "Every 20th Monday of the year, forever"
assert.deepEqual(dates({ date: '1997-05-19', time: '09:00', rrule: 'FREQ=YEARLY;BYDAY=20MO', show: 3 }), [
  '1997-05-19T09:00', '1998-05-18T09:00', '1999-05-17T09:00'
]);
// "Every Thursday in March, forever"
assert.deepEqual(dates({ date: '1997-03-13', time: '09:00', rrule: 'FREQ=YEARLY;BYMONTH=3;BYDAY=TH', show: 6 }), [
  '1997-03-13T09:00', '1997-03-20T09:00', '1997-03-27T09:00', '1998-03-05T09:00', '1998-03-12T09:00', '1998-03-19T09:00'
]);
// "The first Saturday that follows the first Sunday of the month"
assert.deepEqual(dates({ date: '1997-09-13', time: '09:00', rrule: 'FREQ=MONTHLY;BYDAY=SA;BYMONTHDAY=7,8,9,10,11,12,13', show: 6 }), [
  '1997-09-13T09:00', '1997-10-11T09:00', '1997-11-08T09:00', '1997-12-13T09:00', '1998-01-10T09:00', '1998-02-07T09:00'
]);
// "Every 4 years, the first Tuesday after a Monday in November"
assert.deepEqual(dates({ date: '1996-11-05', time: '09:00', rrule: 'FREQ=YEARLY;INTERVAL=4;BYMONTH=11;BYDAY=TU;BYMONTHDAY=2,3,4,5,6,7,8', show: 4 }), [
  '1996-11-05T09:00', '2000-11-07T09:00', '2004-11-02T09:00', '2008-11-04T09:00'
]);
// "The third instance into the month of one of Tuesday, Wednesday, or Thursday"
assert.deepEqual(dates({ date: '1997-09-04', time: '09:00', rrule: 'FREQ=MONTHLY;COUNT=3;BYDAY=TU,WE,TH;BYSETPOS=3', show: 3 }), [
  '1997-09-04T09:00', '1997-10-07T09:00', '1997-11-06T09:00'
]);
// "The second-to-last weekday of the month"
assert.deepEqual(dates({ date: '1997-09-29', time: '09:00', rrule: 'FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-2', show: 5 }), [
  '1997-09-29T09:00', '1997-10-30T09:00', '1997-11-27T09:00', '1997-12-30T09:00', '1998-01-29T09:00'
]);
// "An example where the days generated makes a difference because of WKST"
assert.deepEqual(dates({ date: '1997-08-05', time: '09:00', rrule: 'FREQ=WEEKLY;INTERVAL=2;COUNT=4;BYDAY=TU,SU;WKST=MO', show: 4 }), [
  '1997-08-05T09:00', '1997-08-10T09:00', '1997-08-19T09:00', '1997-08-24T09:00'
]);
assert.deepEqual(dates({ date: '1997-08-05', time: '09:00', rrule: 'FREQ=WEEKLY;INTERVAL=2;COUNT=4;BYDAY=TU,SU;WKST=SU', show: 4 }), [
  '1997-08-05T09:00', '1997-08-17T09:00', '1997-08-19T09:00', '1997-08-31T09:00'
]);
// "An example where an invalid date (i.e., February 30) is ignored"
assert.deepEqual(dates({ date: '2007-01-15', time: '09:00', rrule: 'FREQ=MONTHLY;BYMONTHDAY=15,30;COUNT=5', show: 5 }), [
  '2007-01-15T09:00', '2007-01-30T09:00', '2007-02-15T09:00', '2007-03-15T09:00', '2007-03-30T09:00'
]);
// "Every Friday the 13th, forever", with the DTSTART excluded by EXDATE
const friday13 = run({ date: '1997-09-02', time: '09:00', rrule: 'FREQ=MONTHLY;BYDAY=FR;BYMONTHDAY=13', exdate: '1997-09-02', show: 3 });
assert.deepEqual(friday13.occurrences, ['1998-02-13T09:00', '1998-03-13T09:00', '1998-11-13T09:00']);
assert.deepEqual(friday13.excluded, ['1997-09-02T09:00']);

// ---- Counts, UNTIL and the reading of a rule.
assert.equal(run({ date: '1997-09-02', time: '09:00', rrule: 'FREQ=DAILY;COUNT=10', show: 10 }).summary, 'Every day, 10 times.');
assert.equal(run({ date: '1997-09-05', time: '09:00', rrule: 'FREQ=MONTHLY;COUNT=10;BYDAY=1FR', show: 10 }).summary,
  'Every month on the first Friday, 10 times.');
assert.equal(run({ date: '1997-09-07', time: '09:00', rrule: 'FREQ=MONTHLY;INTERVAL=2;COUNT=10;BYDAY=1SU,-1SU', show: 10 }).summary,
  'Every 2 months on the first Sunday and last Sunday, 10 times.');
assert.equal(run({ date: '1997-09-02', time: '09:00', rrule: 'FREQ=DAILY;UNTIL=19971224T000000Z', show: 5 }).summary,
  'Every day, until 24 December 1997.');
assert.equal(run({ date: '2026-11-27', time: '17:00', rrule: 'FREQ=YEARLY;BYMONTH=11;BYDAY=-1FR;COUNT=4', show: 4 }).summary,
  'Every year on the last Friday of November, 4 times.');
// UNTIL is inclusive to the second and bounds the set before EXDATE.
const until = run({ date: '1997-09-02', time: '09:00', rrule: 'FREQ=DAILY;UNTIL=19970905T090000Z', show: 10 });
assert.deepEqual(until.occurrences, ['1997-09-02T09:00', '1997-09-03T09:00', '1997-09-04T09:00', '1997-09-05T09:00']);
// COUNT still counts the excluded occurrence.
const counted = run({ date: '2026-01-05', time: '08:30', rrule: 'FREQ=DAILY;COUNT=5', exdate: '2026-01-06', show: 5 });
assert.deepEqual(counted.occurrences, ['2026-01-05T08:30', '2026-01-07T08:30', '2026-01-08T08:30', '2026-01-09T08:30']);
assert.deepEqual(counted.excluded, ['2026-01-06T08:30']);
// EXDATE may name an exact time or a whole day.
assert.equal(run({ date: '2026-01-05', time: '08:30', rrule: 'FREQ=DAILY;COUNT=3', exdate: '2026-01-06T09:00', show: 3 }).occurrences.length, 3);
assert.equal(run({ date: '2026-01-05', time: '08:30', rrule: 'FREQ=DAILY;COUNT=3', exdate: '2026-01-06T08:30', show: 3 }).occurrences.length, 2);
// A pasted property line is accepted.
assert.deepEqual(dates({ date: '1997-09-02', time: '09:00', rrule: 'RRULE:FREQ=DAILY;COUNT=3', show: 3 }),
  ['1997-09-02T09:00', '1997-09-03T09:00', '1997-09-04T09:00']);
// An unsynchronised DTSTART is kept and flagged, as the page documents, and COUNT still counts it.
const unsynced = run({ date: '1997-09-02', time: '09:00', rrule: 'FREQ=MONTHLY;BYMONTHDAY=1', show: 3 });
assert.deepEqual(unsynced.occurrences, ['1997-09-02T09:00', '1997-10-01T09:00', '1997-11-01T09:00']);
assert.ok(unsynced.warnings.some((line) => line.includes('DTSTART does not match the rule')));
assert.equal(unsynced.startOnly, true, 'an unsynchronised DTSTART is marked in the list');
assert.equal(run({ date: '1997-09-02', time: '09:00', rrule: 'FREQ=WEEKLY;COUNT=3', show: 3 }).startOnly, false);
assert.equal(run({ date: '1997-09-02', time: '09:00', rrule: 'FREQ=MONTHLY;COUNT=4;BYDAY=-1FR', show: 12 }).occurrences.length, 4);
// A non-standard part is ignored with a warning, not refused.
const extension = run({ date: '2026-01-05', time: '08:30', rrule: 'FREQ=DAILY;COUNT=2;X-FOO=bar', show: 2 });
assert.deepEqual(extension.warnings, ['Ignored the non-standard part X-FOO.']);
// A rule that can never match shows DTSTART and says so.
const never = run({ date: '2026-01-05', time: '08:30', rrule: 'FREQ=MONTHLY;BYMONTHDAY=30;BYMONTH=2', show: 5 });
assert.deepEqual(never.occurrences, ['2026-01-05T08:30']);
assert.ok(never.warnings.some((line) => line.includes('produced no dates after the first one')));

// ---- Refusals, pinned by the page's own wording.
assert.equal(failure({ date: '1997-09-02', time: '09:00', rrule: '' }), C.MESSAGES.emptyRule);
assert.equal(failure({ date: '1997-09-02', time: '09:00', rrule: 'FREQ=HOURLY;INTERVAL=3' }), C.MESSAGES.subDaily);
assert.equal(failure({ date: '1997-09-02', time: '09:00', rrule: 'FREQ=WEEKLY;BYMONTHDAY=5' }), C.MESSAGES.monthDayWeekly);
assert.equal(failure({ date: '1997-09-02', time: '09:00', rrule: 'FREQ=WEEKLY;BYDAY=2MO' }), C.MESSAGES.ordinalFreq);
assert.equal(failure({ date: '1997-09-02', time: '09:00', rrule: 'FREQ=DAILY;COUNT=3;UNTIL=19971224T000000Z' }), C.MESSAGES.countAndUntil);
assert.equal(failure({ date: '1997-09-02', time: '09:00', rrule: 'FREQ=YEARLY;BYWEEKNO=20;BYDAY=MO' }),
  'The BYWEEKNO part is not expanded here: the page reads whole-day rules only.');
assert.equal(failure({ date: '1997-09-02', time: '09:00', rrule: 'FREQ=DAILY;FOO=1' }),
  '"FOO" is not a rule part. Use FREQ, INTERVAL, COUNT, UNTIL, BYDAY, BYMONTHDAY, BYMONTH, BYSETPOS or WKST.');
assert.equal(failure({ date: '1997-09-02', time: '09:00', rrule: 'FREQ=DAILY;FREQ=WEEKLY' }), 'The FREQ part appears twice.');
assert.equal(failure({ date: '1997-09-02', time: '09:00', rrule: 'FREQ=DAILY;UNTIL=19971224' }), C.MESSAGES.untilShape);
assert.equal(failure({ date: '1997-09-02', time: '09:00', rrule: 'FREQ=DAILY;INTERVAL=0' }), C.MESSAGES.badInterval);
assert.equal(failure({ date: '1997-09-02', time: '09:00', rrule: 'FREQ=DAILY', exdate: 'next tuesday' }), C.MESSAGES.badExdate);
assert.equal(failure({ date: '1997-09-02', time: '09:00', rrule: 'FREQ=DAILY', show: 0 }), C.MESSAGES.showRange);
assert.equal(failure({ date: '1997-9-2', time: '09:00', rrule: 'FREQ=DAILY' }), C.MESSAGES.startShape);
assert.equal(failure({ date: '1997-02-30', time: '09:00', rrule: 'FREQ=DAILY' }), C.MESSAGES.startDate);
assert.equal(failure({ date: '1899-12-31', time: '09:00', rrule: 'FREQ=DAILY' }), C.MESSAGES.startYear);
assert.equal(failure({ date: '1997-09-02', time: '24:00', rrule: 'FREQ=DAILY' }), C.MESSAGES.startTime);

// ---- Independent oracle: decide each calendar day from the rule parts.
const MONTH_LENGTHS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const isLeap = (year) => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
const monthLength = (year, month) => (month === 2 && isLeap(year) ? 29 : MONTH_LENGTHS[month - 1]);
const dayNo = (year, month, day) => Math.floor(Date.UTC(year, month - 1, day) / 86400000);
const split = (number) => {
  const date = new Date(number * 86400000);
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate(), weekday: date.getUTCDay() };
};
const weekdayOf = (number) => ((number + 4) % 7 + 7) % 7;

const parseRuleForOracle = (text) => {
  const rule = { freq: null, interval: 1, count: null, until: null, byDay: [], byMonthDay: [], byMonth: [], wkst: 1 };
  for (const part of text.split(';')) {
    const [name, value] = part.split('=');
    if (name === 'FREQ') rule.freq = value;
    if (name === 'INTERVAL') rule.interval = Number(value);
    if (name === 'COUNT') rule.count = Number(value);
    if (name === 'UNTIL') {
      const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z?$/.exec(value);
      rule.until = { day: dayNo(Number(m[1]), Number(m[2]), Number(m[3])), seconds: Number(m[4]) * 3600 + Number(m[5]) * 60 + Number(m[6]) };
    }
    if (name === 'BYDAY') {
      rule.byDay = value.split(',').map((token) => {
        const m = /^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/.exec(token);
        return { ordinal: m[1] === undefined ? null : Number(m[1]), weekday: CODES.indexOf(m[2]) };
      });
    }
    if (name === 'BYMONTHDAY') rule.byMonthDay = value.split(',').map(Number);
    if (name === 'BYMONTH') rule.byMonth = value.split(',').map(Number);
    if (name === 'WKST') rule.wkst = CODES.indexOf(value);
  }
  return rule;
};

const nthInMonth = (number, weekday, ordinal) => {
  const info = split(number);
  const length = monthLength(info.year, info.month);
  const matching = [];
  for (let day = 1; day <= length; day += 1) {
    if (weekdayOf(dayNo(info.year, info.month, day)) === weekday) matching.push(day);
  }
  return ordinal > 0 ? matching[ordinal - 1] : matching[matching.length + ordinal];
};

const matchesDay = (rule, startInfo, number) => {
  const info = split(number);
  if (rule.byMonth.length && !rule.byMonth.includes(info.month)) return false;
  if (rule.byMonthDay.length) {
    const length = monthLength(info.year, info.month);
    const wanted = rule.byMonthDay.some((value) => (value > 0 ? value : length + value + 1) === info.day);
    if (!wanted) return false;
  }
  if (rule.byDay.length) {
    const plain = rule.byDay.filter((entry) => entry.ordinal === null).map((entry) => entry.weekday);
    const numbered = rule.byDay.filter((entry) => entry.ordinal !== null);
    if (numbered.length && rule.freq === 'MONTHLY') {
      const hit = numbered.some((entry) => entry.weekday === info.weekday && nthInMonth(number, entry.weekday, entry.ordinal) === info.day);
      if (!hit) return false;
    } else if (numbered.length && rule.freq === 'YEARLY') {
      const withinMonth = rule.byMonth.length > 0;
      const hit = numbered.some((entry) => {
        if (entry.weekday !== info.weekday) return false;
        if (withinMonth) return nthInMonth(number, entry.weekday, entry.ordinal) === info.day;
        const first = dayNo(info.year, 1, 1);
        const index = Math.floor((number - first) / 7) - Math.floor((dayNo(info.year, 1, 1) + ((entry.weekday - weekdayOf(first) + 7) % 7) - first) / 7);
        return index === (entry.ordinal > 0 ? entry.ordinal - 1 : entry.ordinal);
      });
      if (!hit) return false;
    } else if (plain.length && !plain.includes(info.weekday)) {
      return false;
    }
  }
  return true;
};

const oracle = (ruleText, startText, show) => {
  const rule = parseRuleForOracle(ruleText);
  const [dateText, timeText] = startText.split('T');
  const [year, month, day] = dateText.split('-').map(Number);
  const [hour, minute] = timeText.split(':').map(Number);
  const startNumber = dayNo(year, month, day);
  const startInfo = split(startNumber);
  const limit = rule.until ? null : startNumber + 366 * 40;
  const cap = rule.count === null ? show : Math.min(rule.count, show);
  const ruleDays = [];
  const aligned = (number) => {
    const info = split(number);
    if (rule.freq === 'DAILY') return (number - startNumber) % rule.interval === 0;
    if (rule.freq === 'WEEKLY') {
      const startWeek = startNumber - ((startInfo.weekday - rule.wkst + 7) % 7);
      const week = number - ((info.weekday - rule.wkst + 7) % 7);
      const difference = Math.round((week - startWeek) / 7);
      return difference >= 0 && difference % rule.interval === 0;
    }
    if (rule.freq === 'MONTHLY') {
      const difference = (info.year * 12 + info.month) - (startInfo.year * 12 + startInfo.month);
      return difference >= 0 && difference % rule.interval === 0;
    }
    const difference = info.year - startInfo.year;
    return difference >= 0 && difference % rule.interval === 0;
  };
  for (let number = startNumber; limit === null ? number <= dayNo(2300, 12, 31) : number <= limit; number += 1) {
    const info = split(number);
    if (!aligned(number)) continue;
    if (number > startNumber && rule.until) {
      const seconds = hour * 3600 + minute * 60;
      if (number > rule.until.day || (number === rule.until.day && seconds > rule.until.seconds)) break;
    }
    if (rule.freq === 'WEEKLY') {
      const wanted = rule.byDay.length ? rule.byDay.map((entry) => entry.weekday) : [startInfo.weekday];
      if (!wanted.includes(info.weekday)) continue;
    }
    if (!matchesDay(rule, startInfo, number)) continue;
    if (rule.freq === 'MONTHLY' || rule.freq === 'YEARLY') {
      if (!rule.byDay.length && !rule.byMonthDay.length) {
        if (info.day !== startInfo.day) continue;
      }
    }
    ruleDays.push(number);
    if (ruleDays.length >= cap + 1) break;
  }
  const ordered = ruleDays.includes(startNumber) ? ruleDays : [startNumber].concat(ruleDays);
  return ordered.slice(0, cap).map((number) => {
    const info = split(number);
    return `${String(info.year).padStart(4, '0')}-${String(info.month).padStart(2, '0')}-${String(info.day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  });
};

const oracleCases = [
  ['1997-09-02T09:00', 'FREQ=DAILY;COUNT=10', 10],
  ['1997-09-02T09:00', 'FREQ=DAILY;INTERVAL=10;COUNT=5', 10],
  ['1997-09-02T09:00', 'FREQ=WEEKLY;COUNT=10', 10],
  ['1997-09-02T09:00', 'FREQ=WEEKLY;INTERVAL=2;COUNT=8;WKST=SU;BYDAY=TU,TH', 8],
  ['1997-09-02T09:00', 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE,FR;WKST=MO', 12],
  ['1997-09-05T09:00', 'FREQ=MONTHLY;COUNT=10;BYDAY=1FR', 10],
  ['1997-09-07T09:00', 'FREQ=MONTHLY;INTERVAL=2;COUNT=10;BYDAY=1SU,-1SU', 10],
  ['1997-09-22T09:00', 'FREQ=MONTHLY;COUNT=6;BYDAY=-2MO', 6],
  ['1997-09-30T09:00', 'FREQ=MONTHLY;COUNT=10;BYMONTHDAY=1,-1', 10],
  ['1997-09-10T09:00', 'FREQ=MONTHLY;INTERVAL=18;COUNT=10;BYMONTHDAY=10,11,12,13,14,15', 10],
  ['1997-09-02T09:00', 'FREQ=MONTHLY;INTERVAL=2;BYDAY=TU', 9],
  ['1997-06-10T09:00', 'FREQ=YEARLY;COUNT=10;BYMONTH=6,7', 10],
  ['1997-03-10T09:00', 'FREQ=YEARLY;INTERVAL=2;COUNT=10;BYMONTH=1,2,3', 10],
  ['1997-05-19T09:00', 'FREQ=YEARLY;BYDAY=20MO', 3],
  ['1997-07-04T09:00', 'FREQ=YEARLY;BYMONTH=7;BYMONTHDAY=4', 3],
  ['1997-03-13T09:00', 'FREQ=YEARLY;BYMONTH=3;BYDAY=TH', 8],
  ['1997-09-13T09:00', 'FREQ=MONTHLY;BYDAY=SA;BYMONTHDAY=7,8,9,10,11,12,13', 8],
  ['1997-01-05T09:00', 'FREQ=MONTHLY;INTERVAL=3;BYDAY=1SU,-1SU', 8],
  ['1997-01-15T09:00', 'FREQ=YEARLY;INTERVAL=2;BYMONTH=1,7;BYMONTHDAY=15,-1', 8],
  ['1997-01-31T18:30', 'FREQ=MONTHLY;BYMONTHDAY=-1', 10],
  ['1997-02-28T09:00', 'FREQ=DAILY;BYMONTH=2;BYMONTHDAY=28', 4],
  ['1996-02-29T09:00', 'FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=29', 4],
  ['1997-01-01T09:00', 'FREQ=YEARLY;INTERVAL=3;BYMONTH=1;BYDAY=MO,TU,WE,TH,FR;BYMONTHDAY=1,2,3,4,5,6,7', 6]
];
for (const [startText, ruleText, show] of oracleCases) {
  const [date, time] = startText.split('T');
  const page = dates({ date, time, rrule: ruleText, show });
  const model = oracle(ruleText, startText, show);
  assert.deepEqual(page, model, 'oracle disagrees on ' + ruleText + ' from ' + startText);
}

// A small deterministic sweep over generated WEEKLY and MONTHLY rules.
let seed = 8675309;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
for (let index = 0; index < 40; index += 1) {
  const weekdayCount = 1 + Math.floor(random() * 3);
  const chosen = [];
  while (chosen.length < weekdayCount) {
    const code = CODES[Math.floor(random() * 7)];
    if (!chosen.includes(code)) chosen.push(code);
  }
  const interval = 1 + Math.floor(random() * 3);
  const freq = random() < 0.5 ? 'WEEKLY' : 'MONTHLY';
  const ruleText = freq === 'WEEKLY'
    ? `FREQ=WEEKLY;INTERVAL=${interval};COUNT=9;WKST=SU;BYDAY=${chosen.join(',')}`
    : `FREQ=MONTHLY;INTERVAL=${interval};COUNT=9;BYDAY=${chosen.map((code) => code).join(',')}`;
  const startText = `1997-0${1 + Math.floor(random() * 9)}-1${Math.floor(random() * 8)}T09:00`;
  const [date, time] = startText.split('T');
  const page = dates({ date, time, rrule: ruleText, show: 9 });
  const model = oracle(ruleText, startText, 9);
  assert.deepEqual(page, model, 'sweep disagrees on ' + ruleText + ' from ' + startText);
}

// ---- Catalog replay: every case in the shipped record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');
assert.equal(entry.name, 'RRULE Recurrence Expander');
assert.equal(entry.category, 'Time');
assert.equal(entry.subcategory, 'Planning');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.listed, true);
assert.ok(entry.method.length > 900, 'the method explains the grammar, the evaluation order and the limits');
assert.ok(entry.sources.length >= 2, 'the standard and its worked examples are cited');
for (const source of entry.sources) {
  assert.ok(/^https:\/\//.test(source.url), 'sources are https: ' + source.url);
}
assert.equal(entry.testCases.length, 10, 'all catalog cases shipped');
const kinds = (kind) => entry.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(kinds('golden'), 5);
assert.equal(kinds('boundary'), 2);
assert.equal(kinds('validation'), 3);
for (const testCase of entry.testCases) {
  if (testCase.expectedError) {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const result = run(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    assert.deepEqual(plain(result[key]), expected, testCase.name + ' ' + key);
  }
}

// ---- The page stays offline and self-contained.
assert.ok(!/<script[^>]+src="https?:/.test(html), 'no remote scripts');
assert.ok(!/<link[^>]+href="https?:/.test(html), 'no remote stylesheets');
assert.ok(!/\bfetch\s*\(|XMLHttpRequest|localStorage|sessionStorage/.test(html), 'no network or storage calls');
assert.ok(!/\son(?:click|change|input|submit)=/i.test(html), 'no inline event handlers');
assert.ok(html.includes('FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,TH;COUNT=8'), 'the page opens on a working example');
assert.ok(html.includes('aria-live="polite"'), 'the result region is announced');

console.log('rrule-recurrence-expander: all checks passed');
