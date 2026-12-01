/* Regression checks for the Julian and Gregorian date converter: the two
   labels of a calendar day, the weekday, the Julian Day Number and the offset
   between the reckonings. The model is re-derived here with Howard Hinnant's
   days-from-civil algorithm for the Gregorian side and a cumulative day count
   from 1 January 1 for the Julian side, neither of which is the integer
   formula the page uses, and the page's own catalog cases are replayed. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'julian-gregorian-date-converter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* jgc-core:start */');
const end = html.indexOf('/* jgc-core:end */');
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = JulianGregorianCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.solve(input));
const failure = (input) => {
  try {
    C.solve(input);
  } catch (error) {
    return error.message;
  }
  return null;
};

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const LENGTHS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

// ---- Independent arithmetic: Hinnant's era-based civil calendar.
const floorDiv = (a, b) => Math.floor(a / b);

function daysFromCivilG(year, month, day) {
  const y = month <= 2 ? year - 1 : year;
  const era = floorDiv(y, 400);
  const yoe = y - era * 400;
  const doy = floorDiv(153 * (month + (month > 2 ? -3 : 9)) + 2, 5) + day - 1;
  const doe = yoe * 365 + floorDiv(yoe, 4) - floorDiv(yoe, 100) + doy;
  return era * 146097 + doe - 719468;
}

function civilFromDaysG(days) {
  const z = days + 719468;
  const era = floorDiv(z, 146097);
  const doe = z - era * 146097;
  const yoe = floorDiv(doe - floorDiv(doe, 1460) + floorDiv(doe, 36524) - floorDiv(doe, 146096), 365);
  let year = yoe + era * 400;
  const doy = doe - (365 * yoe + floorDiv(yoe, 4) - floorDiv(yoe, 100));
  const mp = floorDiv(5 * doy + 2, 153);
  const day = doy - floorDiv(153 * mp + 2, 5) + 1;
  const month = mp + (mp < 10 ? 3 : -9);
  year += month <= 2 ? 1 : 0;
  return { year, month, day };
}

const JDN_EPOCH = 2440588;

function jdnGregorian(year, month, day) {
  return daysFromCivilG(year, month, day) + JDN_EPOCH;
}

function julianDoy(year, month, day) {
  const leap = year % 4 === 0;
  let doy = day;
  for (let index = 1; index < month; index += 1) {
    doy += index === 2 && leap ? 29 : LENGTHS[index - 1];
  }
  return doy;
}

function jdnJulian(year, month, day) {
  return 1721424 + 365 * (year - 1) + floorDiv(year - 1, 4) + julianDoy(year, month, day) - 1;
}

function julianFromJdn(jdn) {
  let year = Math.max(1, Math.floor((jdn - 1721424) / 365.25) + 1);
  while (jdnJulian(year, 1, 1) > jdn) year -= 1;
  while (jdnJulian(year + 1, 1, 1) <= jdn) year += 1;
  let left = jdn - jdnJulian(year, 1, 1);
  const leap = year % 4 === 0;
  let month = 1;
  for (;;) {
    const length = month === 2 && leap ? 29 : LENGTHS[month - 1];
    if (left < length) break;
    left -= length;
    month += 1;
  }
  return { year, month, day: left + 1 };
}

function gregorianFromJdn(jdn) {
  return civilFromDaysG(jdn - JDN_EPOCH);
}

function label(date) {
  return date.day + ' ' + MONTHS[date.month - 1] + ' ' + date.year;
}

function oracle(calendar, year, month, day) {
  const jdn = calendar === 'gregorian' ? jdnGregorian(year, month, day) : jdnJulian(year, month, day);
  const gregorian = gregorianFromJdn(jdn);
  const julian = julianFromJdn(jdn);
  const gregorianLeap = (gregorian.year % 4 === 0 && gregorian.year % 100 !== 0) || gregorian.year % 400 === 0;
  return {
    jdn,
    gregorianText: label(gregorian),
    julianText: label(julian),
    weekday: WEEKDAYS[(jdn + 1) % 7],
    offsetDays: jdnJulian(gregorian.year, gregorian.month, gregorian.day) - jdn,
    gregorianDoy: jdn - jdnGregorian(gregorian.year, 1, 1) + 1,
    julianDoy: jdn - jdnJulian(julian.year, 1, 1) + 1,
    leapGregorian: gregorianLeap,
    leapJulian: julian.year % 4 === 0
  };
}

// ---- The page's catalog record and its cases.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(entry.category, 'Time');
assert.equal(entry.listed, true);
assert.equal(entry.risk, 'low');
assert.ok(entry.sources.length >= 2, 'sources');
assert.equal(entry.sources.length, new Set(entry.sources.map((source) => source.url)).size, 'unique sources');
for (const source of entry.sources) {
  assert.match(source.url, /^https:\/\//, 'source url');
  assert.ok(source.title.length > 20, 'source title');
}
assert.ok(entry.testCases.length >= 25, 'test case count');

let replayed = 0;
for (const testCase of entry.testCases) {
  const input = testCase.input;
  if (testCase.expected.error) {
    assert.equal(failure(input), testCase.expected.error, testCase.name);
    replayed += 1;
    continue;
  }
  const got = run(input);
  for (const [key, value] of Object.entries(testCase.expected)) {
    if (key === 'warning') {
      assert.equal(Boolean(got.warning), value, testCase.name + ' warning');
      continue;
    }
    assert.equal(got[key], value, testCase.name + ' ' + key);
  }
  const want = oracle(input.calendar, Number(input.year), Number(input.month), Number(input.day));
  for (const key of ['jdn', 'gregorianText', 'julianText', 'weekday', 'offsetDays', 'gregorianDoy', 'julianDoy']) {
    assert.equal(want[key], got[key], testCase.name + ' oracle ' + key);
  }
  replayed += 1;
}
assert.equal(replayed, entry.testCases.length, 'every catalog case replayed');

// ---- Grid: the page and the independent model agree on every date of
// several representative years, every day of every month.
const years = [1, 2, 4, 100, 200, 300, 400, 1500, 1582, 1700, 1752, 1800, 1900, 1917, 2000, 2026, 2100, 2400];
let checked = 0;
for (const year of years) {
  for (let month = 1; month <= 12; month += 1) {
    for (const calendar of ['gregorian', 'julian']) {
      const length = C.daysInMonth(year, month, calendar);
      for (let day = 1; day <= length; day += 1) {
        // Julian year 1 January needs the Gregorian label inside AD 1.
        if (year === 1 && month === 1 && day < 3) continue;
        const got = run({ calendar, year: String(year), month: String(month), day: String(day) });
        const want = oracle(calendar, year, month, day);
        assert.equal(got.jdn, want.jdn, calendar + ' ' + year + '-' + month + '-' + day + ' jdn');
        assert.equal(got.gregorian.text, want.gregorianText);
        assert.equal(got.julian.text, want.julianText);
        assert.equal(got.weekday, want.weekday);
        assert.equal(got.offsetDays, want.offsetDays);
        assert.equal(got.gregorian.ordinal, want.gregorianDoy);
        assert.equal(got.julian.ordinal, want.julianDoy);
        assert.equal(got.leapGregorian, want.leapGregorian);
        assert.equal(got.leapJulian, want.leapJulian);
        // Both labels describe the same day, so each converts back to the
        // same Julian Day Number through the page's own inverse.
        assert.equal(C.jdnFrom(got.gregorian.year, got.gregorian.month, got.gregorian.day, 'gregorian'), got.jdn, 'gregorian round trip');
        assert.equal(C.jdnFrom(got.julian.year, got.julian.month, got.julian.day, 'julian'), got.jdn, 'julian round trip');
        checked += 1;
      }
    }
  }
}
assert.ok(checked > 12000, 'grid size ' + checked);

// ---- Consecutive days advance the Julian Day Number by exactly one, and the
// weekday by one position, across month, year and reform boundaries.
const walks = ['1-1-1', '4-2-28', '1582-10-3', '1900-2-28', '1999-12-31', '9999-12-30'];
for (const walk of walks) {
  const [year, month, day] = walk.split('-').map(Number);
  const first = run({ calendar: 'gregorian', year: String(year), month: String(month), day: String(day) });
  for (let step = 1; step <= 40; step += 1) {
    const next = C.dateFromJdn(first.jdn + step, 'gregorian');
    if (next.year > 9999) continue;
    const result = run({ calendar: 'gregorian', year: String(next.year), month: String(next.month), day: String(next.day) });
    assert.equal(result.jdn, first.jdn + step, walk + ' +' + step);
    assert.equal((result.weekdayIndex - first.weekdayIndex + 7) % 7, step % 7, walk + ' weekday +' + step);
    assert.ok(result.offsetDays >= first.offsetDays, walk + ' offset monotonic');
  }
}

// ---- Offset steps: the Gregorian label is 10, 11, 12, 13 and 14 days ahead
// of the Julian one from the listed dates, and the calendars agree in the
// third century.
const steps = [
  [1582, 10, 15, 10], [1700, 2, 28, 10], [1700, 3, 1, 11],
  [1800, 2, 28, 11], [1800, 3, 1, 12], [1900, 2, 28, 12],
  [1900, 3, 1, 13], [2100, 2, 28, 13], [2100, 3, 1, 14],
  [200, 3, 1, 0], [300, 2, 28, 0], [300, 3, 1, 1], [1, 1, 1, -2]
];
for (const [year, month, day, want] of steps) {
  const got = run({ calendar: 'gregorian', year: String(year), month: String(month), day: String(day) });
  assert.equal(got.offsetDays, want, year + '-' + month + '-' + day + ' offset');
}

// ---- Leap rules: the Julian calendar accepts 1900 and 2100 as leap years,
// the Gregorian calendar does not, and 2000 is leap in both.
const leapChecks = [
  ['julian', 1900, 2, 29, null], ['gregorian', 1900, 2, 29, 'February 1900 has 28 days'],
  ['julian', 2100, 2, 29, null], ['gregorian', 2100, 2, 29, 'February 2100 has 28 days'],
  ['gregorian', 2000, 2, 29, null], ['gregorian', 1, 2, 29, 'February 1 has 28 days'],
  ['gregorian', 4, 2, 29, null]
];
for (const [calendar, year, month, day, wantError] of leapChecks) {
  const message = failure({ calendar, year: String(year), month: String(month), day: String(day) });
  if (wantError) {
    assert.ok(message && message.startsWith(wantError), calendar + ' ' + year + ': ' + message);
  } else {
    assert.equal(message, null, calendar + ' ' + year + ' should accept the leap day');
  }
}

// ---- The 1582 reform gap is flagged, and only for the ten skipped days.
assert.equal(failure({ calendar: 'gregorian', year: '1582', month: '10', day: '4' }), null);
assert.equal(Boolean(run({ calendar: 'gregorian', year: '1582', month: '10', day: '4' }).warning), false);
for (let day = 5; day <= 14; day += 1) {
  const got = run({ calendar: 'gregorian', year: '1582', month: '10', day: String(day) });
  assert.ok(got.warning && /1582/.test(got.warning), 'gap warning on 1582-10-' + day);
}
assert.equal(Boolean(run({ calendar: 'gregorian', year: '1582', month: '10', day: '15' }).warning), false);
assert.equal(Boolean(run({ calendar: 'julian', year: '1582', month: '10', day: '10' }).warning), false);

// ---- Range ends: a Julian date whose Gregorian label leaves AD 1-9999 is
// refused, while the edge dates that stay inside are accepted.
assert.match(failure({ calendar: 'julian', year: '1', month: '1', day: '1' }), /outside the supported range/);
assert.match(failure({ calendar: 'julian', year: '9999', month: '12', day: '31' }), /outside the supported range/);
assert.equal(failure({ calendar: 'julian', year: '1', month: '1', day: '3' }), null);
assert.equal(failure({ calendar: 'gregorian', year: '1', month: '1', day: '1' }), null);
assert.equal(failure({ calendar: 'gregorian', year: '9999', month: '12', day: '31' }), null);

// ---- Input handling: whitespace is trimmed, and only decimal digits pass.
assert.equal(run({ calendar: 'gregorian', year: ' 1917 ', month: ' 11 ', day: ' 7 ' }).jdn, 2421540);
for (const bad of ['1917.0', '1e3', '+1917', '19 17', '1,917', '0x779']) {
  assert.ok(failure({ calendar: 'gregorian', year: bad, month: '11', day: '7' }), 'refuses ' + bad);
}

// ---- The page contract: offline, self-contained, accessible, theme-aware.
assert.ok(/<h1[^>]*>/.test(html), 'heading');
assert.ok(html.includes('name="viewport"'), 'viewport');
assert.ok(html.includes('/assets/style.css'), 'shared stylesheet');
assert.ok(html.includes('/assets/app.js'), 'shared app script');
assert.ok(!/https?:\/\//.test(html.replace(/<!--[\s\S]*?-->/g, '')), 'no absolute URLs');
assert.ok(!/\bfetch\s*\(|XMLHttpRequest|sendBeacon/.test(core), 'no network calls');
assert.ok(!/\beval\s*\(|new Function/.test(html), 'no eval');
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'no inline handlers');
assert.ok(!/type="file"/.test(html), 'no uploads');
assert.ok(!/localStorage|sessionStorage|indexedDB/.test(html), 'no storage');
for (const id of ['jgc-calendar', 'jgc-year', 'jgc-month', 'jgc-day', 'jgc-out', 'jgc-facts', 'jgc-headline']) {
  assert.ok(html.includes('id="' + id + '"'), 'missing #' + id);
}
for (const id of ['jgc-calendar', 'jgc-year', 'jgc-month', 'jgc-day']) {
  assert.ok(html.includes('for="' + id + '"'), 'label for #' + id);
}
assert.equal((html.match(/<label\b/g) || []).length, 4, 'four labelled controls');
assert.ok(/aria-live="polite"/.test(html), 'live region');
assert.ok(/@media \(max-width:560px\)/.test(html), 'mobile breakpoint');

// Headline and subline are built from the converted label and the offset.
const shown = run({ calendar: 'julian', year: '1917', month: '10', day: '25' });
assert.equal(shown.headline, '7 November 1917');
assert.equal(shown.convertedCalendar, 'gregorian');
assert.match(shown.subline, /^Wednesday; the Julian date runs 13 days behind/);
assert.equal(run({ calendar: 'gregorian', year: '1', month: '1', day: '1' }).subline.split(';')[1].trim(),
  'the Julian date runs 2 days ahead of the Gregorian one at this date.');

// The default values on the page reproduce the documented example.
assert.ok(/id="jgc-year"[^>]*value="1917"/.test(html));
assert.ok(/id="jgc-day"[^>]*value="7"/.test(html));
assert.ok(/<option value="11" selected>November<\/option>/.test(html));

console.log('julian-gregorian-date-converter: ' + replayed + ' catalog cases and ' + checked
  + ' grid conversions match the independent model');
