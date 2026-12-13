/* Roman date converter: the Kalends/Nones/Ides table, the inclusive count, the
   doubled sixth day before the March Kalends, both directions, the catalog
   replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'roman-date-converter';
const pagePath = path.join(root, 'frontend/tools', slug, 'index.html');
const html = fs.readFileSync(pagePath, 'utf8');
const startMarker = '/* roman-calendar-core:start */';
const endMarker = '/* roman-calendar-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = RomanCalendarCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const iso = (year, month, day) =>
  String(year).padStart(4, '0') + '-' + String(month).padStart(2, '0') + '-' + String(day).padStart(2, '0');
const failure = (options) => {
  try { plain(C.compute(options)); } catch (error) { return error.message; }
  return null;
};
const g2r = (date) => plain(C.fromGregorian(date));
const r2g = (year, month, point, count) => plain(C.fromRoman(year, month, point, count));
const roman = (year, month, day) => plain(C.romanFromJulian(year, month, day));

// ---- Vocabulary and the fixed points of the month.
assert.equal(C.MIN_YEAR, 1);
assert.equal(C.MAX_YEAR, 3000);
assert.deepEqual(plain(C.MONTH_NAMES), ['Ianuarius', 'Februarius', 'Martius', 'Aprilis', 'Maius', 'Iunius',
  'Iulius', 'Augustus', 'September', 'October', 'November', 'December']);
assert.deepEqual(plain(C.MONTH_ACCOUNTS), ['Ianuarias', 'Februarias', 'Martias', 'Apriles', 'Maias', 'Iunias',
  'Iulias', 'Augustas', 'Septembres', 'Octobres', 'Novembres', 'Decembres']);
assert.deepEqual(plain(C.MONTH_ABLATIVES), ['Ianuariis', 'Februariis', 'Martiis', 'Aprilibus', 'Maiis', 'Iuniis',
  'Iuliis', 'Augustis', 'Septembribus', 'Octobribus', 'Novembribus', 'Decembribus']);
assert.deepEqual(plain(C.WEEKDAYS), ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']);
assert.deepEqual(plain(C.POINTS), ['kalends', 'nones', 'ides']);
assert.equal(C.POINT_ON.kalends, 'Kalendis');
assert.equal(C.POINT_ACC.kalends, 'Kalendas');
assert.equal(C.POINT_ABBR.ides, 'Id.');
for (const month of [3, 5, 7, 10]) {
  assert.equal(C.nonesDay(month), 7, 'Nones on the seventh in ' + month);
  assert.equal(C.idesDay(month), 15, 'Ides on the fifteenth in ' + month);
}
for (const month of [1, 2, 4, 6, 8, 9, 11, 12]) {
  assert.equal(C.nonesDay(month), 5, 'Nones on the fifth in ' + month);
  assert.equal(C.idesDay(month), 13, 'Ides on the thirteenth in ' + month);
}

// ---- The Julian leap rule and month lengths.
for (const year of [4, 8, 100, 400, 1000, 1200, 1600, 1900, 2000, 2028, 2100, 2400]) assert.equal(C.isLeapYear(year), true, 'Julian leap ' + year);
for (const year of [1, 2, 3, 5, 99, 101, 1001, 1582, 1901, 2025, 2026, 2027, 2029, 2101]) assert.equal(C.isLeapYear(year), false, 'Julian common ' + year);
assert.equal(C.daysInMonth(2026, 2), 28);
assert.equal(C.daysInMonth(2028, 2), 29);
assert.equal(C.daysInMonth(1900, 2), 29, '1900 is a Julian leap year');
assert.equal(C.daysInMonth(2100, 2), 29, '2100 is a Julian leap year');
assert.equal(C.daysInMonth(2026, 1), 31);
assert.equal(C.daysInMonth(2026, 4), 30);

// ---- Julian day numbers: the published anchors.
assert.equal(C.gregorianToJulianDayNumber(2026, 12, 13), 2461388, 'the Wikipedia infobox Julian day');
assert.equal(C.julianToJulianDayNumber(2026, 11, 30), 2461388, 'the same day in the Julian calendar');
assert.equal(C.gregorianToJulianDayNumber(1582, 10, 15), 2299161, 'the Gregorian reform day');
assert.equal(C.julianToJulianDayNumber(1582, 10, 5), 2299161, 'ten days behind in 1582');
assert.equal(C.julianToJulianDayNumber(2026, 12, 30), C.julianToJulianDayNumber(2026, 12, 13) + 17, 'days add up');

// ---- The table of days: a 31-day month (March, Nones 7, Ides 15).
const march = {
  1: ['kalends', 1, 'Kalendis Martiis'],
  2: ['nones', 6, 'Ante diem VI Nonas Martias'],
  3: ['nones', 5, 'Ante diem V Nonas Martias'],
  4: ['nones', 4, 'Ante diem IV Nonas Martias'],
  5: ['nones', 3, 'Ante diem III Nonas Martias'],
  6: ['nones', 2, 'Pridie Nonas Martias'],
  7: ['nones', 1, 'Nonis Martiis'],
  8: ['ides', 8, 'Ante diem VIII Idus Martias'],
  9: ['ides', 7, 'Ante diem VII Idus Martias'],
  12: ['ides', 4, 'Ante diem IV Idus Martias'],
  13: ['ides', 3, 'Ante diem III Idus Martias'],
  14: ['ides', 2, 'Pridie Idus Martias'],
  15: ['ides', 1, 'Idibus Martiis'],
  16: ['kalends', 17, 'Ante diem XVII Kalendas Apriles'],
  17: ['kalends', 16, 'Ante diem XVI Kalendas Apriles'],
  31: ['kalends', 2, 'Pridie Kalendas Apriles']
};
for (const [day, [point, count, text]] of Object.entries(march)) {
  const result = roman(2026, 3, Number(day));
  assert.equal(result.point, point, 'March ' + day + ' point');
  assert.equal(result.count, count, 'March ' + day + ' count');
  assert.equal(result.text, text, 'March ' + day + ' text');
}
// A 30-day month (April, Nones 5, Ides 13).
const april = {
  1: ['kalends', 1, 'Kalendis Aprilibus'],
  2: ['nones', 4, 'Ante diem IV Nonas Apriles'],
  4: ['nones', 2, 'Pridie Nonas Apriles'],
  5: ['nones', 1, 'Nonis Aprilibus'],
  6: ['ides', 8, 'Ante diem VIII Idus Apriles'],
  13: ['ides', 1, 'Idibus Aprilibus'],
  14: ['kalends', 18, 'Ante diem XVIII Kalendas Maias'],
  30: ['kalends', 2, 'Pridie Kalendas Maias']
};
for (const [day, [point, count, text]] of Object.entries(april)) {
  const result = roman(2026, 4, Number(day));
  assert.equal(result.point, point, 'April ' + day + ' point');
  assert.equal(result.count, count, 'April ' + day + ' count');
  assert.equal(result.text, text, 'April ' + day + ' text');
}
// January, whose Kalends start the year after the December Ides.
assert.equal(roman(2026, 1, 2).text, 'Ante diem IV Nonas Ianuarias');
assert.equal(roman(2026, 1, 14).text, 'Ante diem XIX Kalendas Februarias');
assert.equal(roman(2026, 12, 31).text, 'Pridie Kalendas Ianuarias');
assert.equal(roman(2026, 12, 31).pointYear, 2027, 'the January Kalends belong to the next year');

// ---- The count runs over the whole month for every month of a common year.
for (let month = 1; month <= 12; month += 1) {
  const length = C.daysInMonth(2026, month);
  const nones = C.nonesDay(month);
  const ides = C.idesDay(month);
  for (let day = 1; day <= length; day += 1) {
    const result = roman(2026, month, day);
    if (day === 1) assert.equal(result.point, 'kalends', 'first day ' + month);
    else if (day <= nones) assert.equal(result.point, 'nones', 'before the Nones ' + month + '/' + day);
    else if (day <= ides) assert.equal(result.point, 'ides', 'before the Ides ' + month + '/' + day);
    else assert.equal(result.point, 'kalends', 'after the Ides ' + month + '/' + day);
    assert.ok(result.count >= 1, 'a count ' + month + '/' + day);
    assert.ok(result.count <= C.maxCount(result.pointYear, result.pointMonth, result.point),
      'the count fits the point ' + month + '/' + day);
    assert.ok(/^[A-Z]/.test(result.text), 'the phrase opens with a capital ' + month + '/' + day);
    assert.ok(!/[^A-Za-z0-9 .]/.test(result.text.replace('bis ', '')), 'the phrase is plain words ' + month + '/' + day);
  }
}

// ---- February and the doubled sixth day before the March Kalends.
assert.equal(roman(2026, 2, 23).text, 'Ante diem VII Kalendas Martias', 'Terminalia');
assert.equal(roman(2026, 2, 24).text, 'Ante diem VI Kalendas Martias');
assert.equal(roman(2026, 2, 27).text, 'Ante diem III Kalendas Martias');
assert.equal(roman(2026, 2, 28).text, 'Pridie Kalendas Martias');
const leapFirst = roman(2028, 2, 24);
assert.equal(leapFirst.text, 'Ante diem VI Kalendas Martias');
assert.equal(leapFirst.doubled, true);
assert.equal(leapFirst.doubledSecond, false);
const leapSecond = roman(2028, 2, 25);
assert.equal(leapSecond.text, 'Ante diem bis sextum Kalendas Martias');
assert.equal(leapSecond.abbrev, 'a.d. bis VI Kal. Mar.');
assert.equal(leapSecond.doubled, true);
assert.equal(leapSecond.doubledSecond, true);
assert.equal(roman(2028, 2, 26).text, 'Ante diem V Kalendas Martias', 'the count resumes after the doubled day');
assert.equal(roman(2028, 2, 29).text, 'Pridie Kalendas Martias');
assert.equal(roman(2028, 2, 23).pointYear, 2028);
assert.equal(C.maxCount(2028, 3, 'kalends'), 17, 'the March Kalends reach back to 13 February in a leap year');
assert.equal(C.maxCount(2026, 3, 'kalends'), 16, 'and to 14 February in a common year');

// ---- The anchors the published conversion uses.
const today = g2r('2026-12-13');
assert.equal(today.julianIso, '2026-11-30', 'the Julian date of 13 December 2026');
assert.equal(today.julianLong, '30 November 2026');
assert.equal(today.romanText, 'Pridie Kalendas Decembres', 'the infobox Roman date');
assert.equal(today.romanAbbrev, 'prid. Kal. Dec.');
assert.equal(today.romanPoint, 'kalends');
assert.equal(today.romanPointName, 'Kalends');
assert.equal(today.romanPointMonth, 12);
assert.equal(today.romanCount, 2);
assert.equal(today.weekday, 'Sunday');

const ides = g2r('2026-03-15');
assert.equal(ides.julianIso, '2026-03-02', 'the Julian date of 15 March 2026');
assert.equal(ides.romanText, 'Ante diem VI Nonas Martias');
assert.equal(ides.romanCount, 6);

const reform = g2r('1582-10-15');
assert.equal(reform.julianIso, '1582-10-05', 'the day after the Gregorian reform');
assert.equal(reform.romanText, 'Ante diem III Nonas Octobres');
assert.equal(reform.weekday, 'Friday');

const first = g2r('0001-01-01');
assert.equal(first.julianIso, '0001-01-03', 'the Julian calendar is two days behind in year 1');
assert.equal(first.romanText, 'Ante diem III Nonas Ianuarias');

const last = g2r('3000-12-31');
assert.equal(last.julianIso, '3000-12-10');
assert.equal(last.romanText, 'Ante diem IV Idus Decembres');
assert.equal(last.weekday, 'Wednesday');

// ---- The Roman date read back.
assert.equal(r2g(2026, 3, 'ides', 1).julianIso, '2026-03-15', 'the Ides of March');
assert.equal(r2g(2026, 3, 'ides', 1).gregorianIso, '2026-03-28', 'its Gregorian date');
assert.equal(r2g(2026, 3, 'ides', 1).romanText, 'Idibus Martiis');
assert.equal(r2g(2026, 1, 'kalends', 2).julianIso, '2025-12-31', 'pridie Kalendas Ianuarias');
assert.equal(r2g(2026, 1, 'kalends', 2).romanText, 'Pridie Kalendas Ianuarias');
assert.equal(r2g(2026, 12, 'kalends', 2).julianIso, '2026-11-30', 'the anchor read back');
assert.equal(r2g(2026, 12, 'kalends', 2).gregorianIso, '2026-12-13');
assert.equal(r2g(2026, 3, 'nones', 6).julianIso, '2026-03-02');
assert.equal(r2g(2026, 4, 'kalends', 17).julianIso, '2026-03-16', 'the first day of the count after the March Ides');
assert.equal(r2g(2028, 3, 'kalends', 6).julianIso, '2028-02-24', 'the first of the doubled day');
assert.equal(r2g(2028, 3, 'kalends', 6).doubled, true);
assert.equal(r2g(2028, 3, 'kalends', 7).julianIso, '2028-02-23', 'Terminalia read back');
assert.equal(r2g(2026, 3, 'kalends', 16).julianIso, '2026-02-14');
assert.equal(r2g(2026, 1, 'nones', 1).julianIso, '2026-01-05');
assert.equal(r2g(2026, 1, 'ides', 1).julianIso, '2026-01-13');
assert.equal(r2g(2026, 2, 'ides', 4).julianIso, '2026-02-10');
assert.equal(r2g(2026, 3, 'ides', 1).romanPointName, 'Ides');
assert.equal(r2g(2026, 3, 'ides', 1).romanCountLabel, 'On the Ides itself');
assert.equal(r2g(2026, 3, 'ides', 2).romanCountLabel, 'Pridie (the day before): 2 of 8 before the Ides of March');
assert.equal(r2g(2026, 3, 'ides', 3).romanCountLabel, '3 of 8 before the Ides of March');
assert.equal(r2g(2026, 3, 'kalends', 16).romanCountLabel, '16 of 16 before the Kalends of March (the first day of the count)');
assert.equal(r2g(2026, 3, 'kalends', 3).romanCountLabel, '3 of 16 before the Kalends of March');

// Names are accepted as well as numbers.
assert.equal(r2g(2026, 'march', 'ides', 1).julianIso, '2026-03-15', 'English month names parse');
assert.equal(r2g(2026, 'Martius', 'Ides', 1).julianIso, '2026-03-15', 'Latin month names parse');
assert.equal(r2g(2026, '3', 'kalends', '1').julianIso, '2026-03-01', 'numeric strings parse');
assert.equal(C.parseMonth === undefined, true, 'the parser stays private');

// ---- Round trips: every day of every month of the sample years.
let doubledDays = 0;
for (const year of [1, 4, 100, 400, 1000, 1582, 1900, 2000, 2026, 2028, 2100, 2400, 2999]) {
  for (let month = 1; month <= 12; month += 1) {
    const length = C.daysInMonth(year, month);
    for (let day = 1; day <= length; day += 1) {
      const jdn = C.julianToJulianDayNumber(year, month, day);
      const julian = C.julianDayNumberToJulian(jdn);
      assert.deepEqual(plain(julian), { year, month, day }, 'the Julian date survives the day number');
      const result = roman(year, month, day);
      const back = plain(C.julianFromRoman(result.pointYear, result.pointMonth, result.point, result.count));
      if (month === 2 && day === 25 && C.isLeapYear(year)) {
        doubledDays += 1;
        assert.equal(back.day, 24, 'the second half of the doubled day counts back to the first');
        continue;
      }
      assert.deepEqual(back, { year, month, day }, 'round trip ' + iso(year, month, day) + ' (' + result.text + ')');
      const gregorian = C.julianDayNumberToGregorian(jdn);
      assert.equal(C.gregorianToJulianDayNumber(gregorian.year, gregorian.month, gregorian.day), jdn,
        'the Gregorian day number agrees ' + iso(year, month, day));
    }
  }
}
assert.equal(doubledDays, 9, 'nine sample leap years carry a doubled day');

// ---- Random Gregorian dates both ways.
let seed = 20261213;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const firstJdn = C.gregorianToJulianDayNumber(1, 1, 1);
const lastJdn = C.gregorianToJulianDayNumber(3000, 12, 31);
for (let index = 0; index < 2000; index += 1) {
  const jdn = firstJdn + Math.floor(random() * (lastJdn - firstJdn + 1));
  const date = C.julianDayNumberToGregorian(jdn);
  const text = iso(date.year, date.month, date.day);
  const result = g2r(text);
  assert.equal(result.gregorianIso, text, 'echo ' + text);
  assert.equal(result.julianIso, iso(result.julianYear, result.julianMonth, result.julianDay), 'Julian echo ' + text);
  const back = r2g(result.romanPointYear, result.romanPointMonth, result.romanPoint, result.romanCount);
  if (result.doubledSecond) continue;
  assert.equal(back.gregorianIso, text, 'random round trip ' + text);
  assert.equal(back.weekday, result.weekday, 'the weekday matches ' + text);
}

// ---- Validation messages.
assert.equal(failure({ direction: 'g2r', date: '' }), 'Enter a Gregorian date.');
assert.equal(failure({ direction: 'g2r', date: '2026-3-20' }), 'Enter the date as YYYY-MM-DD.');
assert.equal(failure({ direction: 'g2r', date: '2026-13-01' }), 'Enter a month from 01 to 12.');
assert.equal(failure({ direction: 'g2r', date: '2026-02-30' }), 'Enter a real calendar day for that month.');
assert.equal(failure({ direction: 'g2r', date: '3001-01-01' }), 'Enter a date from 1 January 1 to 31 December 3000.');
assert.equal(failure({ direction: 'g2r', date: '0000-12-31' }), 'Enter a date from 1 January 1 to 31 December 3000.');
assert.equal(failure({ direction: 'r2g', year: '', month: 1, point: 'kalends', count: 1 }),
  'Enter a Julian year, such as 2026.');
assert.equal(failure({ direction: 'r2g', year: 'An 2026', month: 1, point: 'kalends', count: 1 }),
  'Enter the Julian year as a whole number, such as 2026.');
assert.equal(failure({ direction: 'r2g', year: 0, month: 1, point: 'kalends', count: 1 }),
  'Enter a Julian year from 1 to 3000.');
assert.equal(failure({ direction: 'r2g', year: 3001, month: 1, point: 'kalends', count: 1 }),
  'Enter a Julian year from 1 to 3000.');
assert.equal(failure({ direction: 'r2g', year: 2026, month: 13, point: 'kalends', count: 1 }),
  'Choose a Roman month.');
assert.equal(failure({ direction: 'r2g', year: 2026, month: 1, point: 'feriae', count: 1 }),
  'Choose the day the count runs to: the Kalends, the Nones or the Ides.');
assert.equal(failure({ direction: 'r2g', year: 2026, month: 1, point: 'kalends', count: '' }),
  'Enter the day count, such as 3.');
assert.equal(failure({ direction: 'r2g', year: 2026, month: 1, point: 'kalends', count: 'third' }),
  'Enter the day count as a whole number.');
assert.equal(failure({ direction: 'r2g', year: 2026, month: 1, point: 'kalends', count: 20 }),
  'Enter a count from 1 to 19 before the Kalends of January.');
assert.equal(failure({ direction: 'r2g', year: 2026, month: 1, point: 'nones', count: 5 }),
  'Enter a count from 1 to 4 before the Nones of January.');
assert.equal(failure({ direction: 'r2g', year: 2026, month: 2, point: 'ides', count: 9 }),
  'Enter a count from 1 to 8 before the Ides of February.');
assert.equal(failure({ direction: 'r2g', year: 2026, month: 3, point: 'ides', count: 0 }),
  'Enter a count from 1 to 8 before the Ides of March.');

// ---- Catalog record and its cases must agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
assert.equal(catalog.tools.length, 2946, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2684, 'public tools');
assert.ok(catalog.tools.some((tool) => tool.slug === slug), 'the new record is present');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.equal(record.name, 'Roman Date Converter');
assert.equal(record.category, 'Time');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.ok(record.method.includes('inclusive'), 'method states the inclusive count');
assert.ok(record.method.includes('Julian'), 'method names the Julian calendar');
assert.ok(record.method.includes('48 hours'), 'method states the doubled day');
assert.ok(record.method.includes('browser'), 'method documents local execution');
assert.ok(record.description.length > 80, 'description is descriptive');
assert.ok(record.sources.length >= 2, 'sources are cited');
for (const source of record.sources) {
  assert.ok(source.title.length > 20, 'a source names the document and the part used');
  assert.match(source.url, /^https:\/\//, 'every URL is absolute https');
}
assert.ok(record.sources.some((source) => source.url.includes('wikipedia.org/wiki/Roman_calendar')),
  'the day table is cited');
assert.ok(record.sources.some((source) => source.url.includes('penelope.uchicago.edu')),
  'the inclusive-counting reference is cited');
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(record.testCases.length, 22, 'catalog case count');
assert.equal(kinds('golden'), 6, 'six golden cases');
assert.equal(kinds('boundary'), 5, 'five boundary cases');
assert.equal(kinds('validation'), 11, 'eleven validation cases');
for (const testCase of record.testCases) {
  if (testCase.expected && testCase.expected.error) {
    assert.equal(failure(testCase.input), testCase.expected.error, testCase.name);
    continue;
  }
  const result = plain(C.compute(testCase.input));
  for (const [key, expected] of Object.entries(testCase.expected)) {
    assert.deepEqual(result[key], expected, testCase.name + ' ' + key);
  }
}

// The new record's slug, name, aliases and tags must not collide with another record.
const keyOwners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!keyOwners.has(folded)) keyOwners.set(folded, new Set());
    keyOwners.get(folded).add(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases)) {
  assert.deepEqual(Array.from(keyOwners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
for (const tag of ['time', 'calendar', 'roman-calendar', 'calendar-conversion']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
const timeCount = catalog.tools.filter((tool) => tool.category === 'Time').length;
assert.equal(timeCount, 74, 'Time count');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 8, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label for="greg-date">/.test(html), 'the civil date field has a visible label');
for (const id of ['jul-year', 'jul-month', 'roman-point', 'roman-count']) {
  assert.ok(new RegExp('<label for="' + id + '">').test(html), 'the Roman field has a visible label: ' + id);
}
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/inputmode="numeric"/.test(html), 'a numeric keyboard is offered on touch');
assert.ok(/<form id="roman-form" novalidate>/.test(html), 'the form is a real form and does not native-validate');
assert.ok(/type="radio" name="direction" value="g2r"/.test(html) && /value="r2g"/.test(html), 'both directions are offered');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/[^\x00-\x7f]/.test(html), 'the page source stays ASCII');

console.log('roman date converter: the day table, ' + (13 * 12) + ' years of daily round trips, 2000 random dates, 22 catalog cases and the page contract pass');
