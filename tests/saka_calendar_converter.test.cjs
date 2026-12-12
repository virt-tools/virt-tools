/* Saka calendar converter: the published month table, leap rule, golden cases
   from an independent oracle, round trips, validation messages, catalog replay
   and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'saka-calendar-converter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* saka-core:start */';
const endMarker = '/* saka-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = SakaCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const g2s = (iso) => plain(C.solve({ direction: 'g2s', date: iso }));
const s2g = (year, month, day) =>
  plain(C.solve({ direction: 's2g', year: String(year), month: String(month), day: String(day) }));
const failure = (input) => {
  try {
    C.solve(input);
  } catch (error) {
    return error.message;
  }
  return null;
};

// ---- Calendar structure: twelve solar months with the published lengths.
assert.deepEqual(Array.from(C.MONTHS), ['Chaitra', 'Vaisakha', 'Jyaishtha', 'Ashadha',
  'Sravana', 'Bhadra', 'Asvina', 'Kartika', 'Agrahayana', 'Pausha', 'Magha', 'Phalguna']);
assert.equal(C.MONTHS.length, 12);
assert.deepEqual(Array.from(C.GREGORIAN_MONTHS).slice(0, 3), ['January', 'February', 'March']);
assert.deepEqual(plain(C.LIMITS.minJdn), C.jdn(79, 3, 22));
assert.deepEqual(plain(C.LIMITS.maxJdn), C.jdn(9999, 12, 31));
assert.equal(C.LIMITS.minYear, 1);
assert.equal(C.LIMITS.maxYear, 9921);
assert.equal(C.isLeap(2028), true);
assert.equal(C.isLeap(2026), false);
assert.equal(C.isLeap(1900), false);
assert.equal(C.isLeap(2000), true);

// Every month after Chaitra starts on the published fixed Gregorian date, for a
// common year and for a leap year; Chaitra moves by the leap day alone.
const COMMON = [[4, 21], [5, 22], [6, 22], [7, 23], [8, 23], [9, 23],
  [10, 23], [11, 22], [12, 22], [1, 21], [2, 20]];
const LEAP = [[4, 21], [5, 22], [6, 22], [7, 23], [8, 23], [9, 23],
  [10, 23], [11, 22], [12, 22], [1, 21], [2, 20]];
for (let month = 2; month <= 12; month += 1) {
  const commonYear = month <= 10 ? 2026 : 2027;
  const leapYear = month <= 10 ? 2028 : 2029;
  const common = g2s(C.isoText({ year: commonYear, month: COMMON[month - 2][0], day: COMMON[month - 2][1] }));
  const leap = g2s(C.isoText({ year: leapYear, month: LEAP[month - 2][0], day: LEAP[month - 2][1] }));
  assert.deepEqual([common.sakaMonth, common.sakaDay], [month, 1], 'common year month ' + month);
  assert.deepEqual([leap.sakaMonth, leap.sakaDay], [month, 1], 'leap year month ' + month);
}
assert.equal(g2s('2026-03-22').sakaText, '1 Chaitra 1948 Saka');
assert.equal(g2s('2028-03-21').sakaText, '1 Chaitra 1950 Saka');

// ---- The era and the adoption of the calendar.
const adopted = g2s('1957-03-22');
assert.equal(adopted.sakaYear, 1879);
assert.equal(adopted.sakaMonth, 1);
assert.equal(adopted.sakaDay, 1);
assert.equal(adopted.sakaDoy, 1);
const defaultCase = g2s('2026-12-05');
assert.equal(defaultCase.sakaText, '14 Agrahayana 1948 Saka');
assert.equal(defaultCase.sakaDoy, 259);
assert.equal(defaultCase.sakaYearDays, 365);
assert.equal(defaultCase.chaitraDays, 30);
assert.equal(defaultCase.weekday, 'Saturday');
assert.equal(defaultCase.newYearIso, '2026-03-22');
assert.equal(defaultCase.headline, '14 Agrahayana 1948 Saka');
assert.equal(g2s('1957-03-22').headline, '1 Chaitra 1879 Saka');
assert.equal(s2g(1948, 1, 1).headline, '22 March 2026');

// The Saka year is Gregorian minus 78 from Chaitra 1 and minus 79 before it.
assert.equal(g2s('2026-03-21').sakaYear, 1947);
assert.equal(g2s('2026-03-22').sakaYear, 1948);
assert.equal(g2s('2026-01-01').sakaYear, 1947);
assert.equal(g2s('2026-12-31').sakaYear, 1948);

// ---- Golden values computed by an independent Python oracle (datetime
// arithmetic over the published table, not this page's day-count code).
const ORACLE = [
  ['0245-04-16', 167, 1, 26, 26],
  ['9032-02-07', 8953, 11, 18, 323],
  ['5229-02-07', 5150, 11, 18, 324],
  ['9098-10-15', 9020, 7, 23, 208],
  ['5907-09-04', 5829, 6, 13, 167],
  ['0630-10-10', 552, 7, 18, 203],
  ['9070-03-13', 8991, 12, 22, 357],
  ['8962-12-17', 8884, 9, 26, 271],
  ['0166-07-19', 88, 4, 28, 120],
  ['6123-10-28', 6045, 8, 6, 221],
  ['2822-07-19', 2744, 4, 28, 120],
  ['0802-06-28', 724, 4, 7, 99],
  ['5803-01-18', 5724, 10, 28, 303],
  ['4168-09-20', 4090, 6, 29, 184],
  ['6559-06-05', 6481, 3, 15, 76],
  ['4578-03-18', 4499, 12, 27, 362],
  ['6150-03-30', 6072, 1, 9, 9],
  ['1501-12-17', 1423, 9, 26, 271],
  ['4055-08-08', 3977, 5, 17, 140],
  ['2325-08-12', 2247, 5, 21, 144],
  ['7339-06-23', 7261, 4, 2, 94],
  ['7037-05-23', 6959, 3, 2, 63],
  ['4974-02-02', 4895, 11, 13, 318],
  ['5482-11-11', 5404, 8, 20, 235]
];
for (const [iso, year, month, day, doy] of ORACLE) {
  const result = g2s(iso);
  assert.deepEqual([result.sakaYear, result.sakaMonth, result.sakaDay, result.sakaDoy],
    [year, month, day, doy], 'oracle row ' + iso);
  assert.equal(s2g(year, month, day).gregorianIso, iso, 'reverse oracle row ' + iso);
}

// ---- Round trips: every day of a 76-year window, plus the two ends of the range.
let days = 0;
for (let value = C.jdn(1960, 1, 1); value <= C.jdn(2035, 12, 31); value += 1) {
  const date = C.fromJdn(value);
  const saka = C.sakaFromJdn(value);
  assert.equal(C.jdnFromSaka(saka.year, saka.month, saka.day), value, 'day count round trip');
  assert.ok(saka.day >= 1 && saka.day <= C.monthDays(saka.year, saka.month), 'day inside its month');
  assert.ok(saka.dayOfYear >= 1 && saka.dayOfYear <= C.yearDays(saka.year), 'day inside its year');
  assert.equal(C.jdn(date.year, date.month, date.day), value, 'gregorian round trip');
  days += 1;
}
assert.ok(days > 27000, 'the window was walked');
assert.equal(g2s('0079-03-22').sakaText, '1 Chaitra 1 Saka');
assert.equal(g2s('9999-12-31').sakaText, '10 Pausha 9921 Saka');
assert.equal(s2g(1, 1, 1).gregorianIso, '0079-03-22');
assert.equal(s2g(9921, 10, 10).gregorianIso, '9999-12-31');

// ---- The leap rule: Chaitra takes the leap day when Gregorian (year + 78) is leap,
// and the new year moves one day earlier in exactly those years.
let leapYears = 0;
for (let year = 1; year <= 3000; year += 1) {
  const expectedLeap = C.isLeap(year + 78);
  assert.equal(C.chaitraDays(year), expectedLeap ? 31 : 30, 'Chaitra length for ' + year);
  assert.equal(C.yearDays(year), expectedLeap ? 366 : 365, 'year length for ' + year);
  const gap = C.newYearJdn(year + 1) - C.newYearJdn(year);
  assert.equal(gap, C.yearDays(year), 'new year spacing for ' + year);
  const firstDay = C.fromJdn(C.newYearJdn(year));
  assert.deepEqual([firstDay.month, firstDay.day], [3, expectedLeap ? 21 : 22], 'new year date for ' + year);
  if (expectedLeap) leapYears += 1;
}
assert.ok(leapYears > 700, 'the century rule keeps leap years rare');
assert.equal(C.yearDays(1950), 366);
assert.equal(C.yearDays(1949), 365);
assert.equal(C.yearDays(1900 - 78), 365);

// ---- Validation messages are the page's own wording.
assert.equal(failure({ direction: 'g2s', date: '' }), 'Enter a Gregorian date.');
assert.equal(failure({ direction: 'g2s', date: '   ' }), 'Enter a Gregorian date.');
assert.equal(failure({ direction: 'g2s' }), 'Enter a Gregorian date.');
assert.equal(failure({ direction: 'g2s', date: '2026-02-30' }), 'Enter a valid Gregorian date as year, month and day.');
assert.equal(failure({ direction: 'g2s', date: '2026-13-01' }), 'Enter a valid Gregorian date as year, month and day.');
assert.equal(failure({ direction: 'g2s', date: '5 December 2026' }), 'Enter a valid Gregorian date as year, month and day.');
assert.equal(failure({ direction: 'g2s', date: '0079-03-21' }),
  'The Saka calendar is converted from 22 March 79 to 31 December 9999; that date is outside the range.');
assert.equal(failure({ direction: 'sideways', date: '2026-12-05' }),
  'Choose whether the date you have is Gregorian or Saka.');
assert.equal(failure({ direction: 's2g', year: '', month: '1', day: '1' }), 'Enter a Saka year.');
assert.equal(failure({ direction: 's2g', year: 'nineteen', month: '1', day: '1' }),
  'The Saka year must be a whole number, such as 1948.');
assert.equal(failure({ direction: 's2g', year: '0', month: '1', day: '1' }),
  'The Saka year must be from 1 to 9,921, the span that falls inside AD 79 to 9999.');
assert.equal(failure({ direction: 's2g', year: '9922', month: '1', day: '1' }),
  'The Saka year must be from 1 to 9,921, the span that falls inside AD 79 to 9999.');
assert.equal(failure({ direction: 's2g', year: '1948', month: '13', day: '1' }),
  'Choose a Saka month from the list.');
assert.equal(failure({ direction: 's2g', year: '1948', month: '1', day: '' }), 'Enter the day of the Saka month.');
assert.equal(failure({ direction: 's2g', year: '1948', month: '1', day: 'x' }),
  'The day of the month must be a whole number, such as 1.');
assert.equal(failure({ direction: 's2g', year: '1948', month: '1', day: '31' }),
  'Chaitra 1948 Saka has 30 days; enter a day from 1 to 30.');
assert.equal(failure({ direction: 's2g', year: '1950', month: '1', day: '32' }),
  'Chaitra 1950 Saka has 31 days; enter a day from 1 to 31.');
assert.equal(failure({ direction: 's2g', year: '1948', month: '2', day: '32' }),
  'Vaisakha 1948 Saka has 31 days; enter a day from 1 to 31.');
assert.equal(failure({ direction: 's2g', year: '1948', month: '1', day: '30' }), null, 'the 30th of Chaitra is accepted');
assert.equal(failure({ direction: 's2g', year: '1950', month: '1', day: '31' }), null, 'the 31st of a leap Chaitra is accepted');
assert.equal(failure({ direction: 's2g', year: ' 1948 ', month: ' 1 ', day: ' 1 ' }), null, 'space is trimmed');
assert.equal(failure({ direction: 'g2s', date: '2026-3-5' }), null, 'a short month and day are accepted');

// ---- Catalog record and its cases must agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, 2645, 'public tools');
assert.equal(catalog.tools.length, 2907, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Time').length, 72, 'Time count');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Saka Calendar Converter');
assert.equal(record.category, 'Time');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.equal(record.legacyCategory, null);
assert.ok(record.description.length > 80, 'description is descriptive');
assert.ok(record.guidance.includes('Gazette of India'), 'guidance names the civil use');
assert.ok(record.guidance.includes('lunar'), 'guidance separates the solar months from lunar observances');
assert.ok(record.method.includes('78 years later'), 'method states the leap rule');
assert.ok(record.method.includes('browser'), 'method documents local execution');
assert.equal(record.sources.length, 2, 'both references are cited');
assert.ok(record.sources[0].url.startsWith('https://packolkata.imd.gov.in/panchang/sa/explanation'),
  'the primary citation is the Rashtriya Panchanga explanation');
assert.ok(record.sources[0].title.includes('1879'), 'the title names the adoption date');
assert.ok(record.sources[1].url.startsWith('https://en.wikipedia.org/wiki/Indian_national_calendar'));
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(record.testCases.length, 16, 'catalog case count');
assert.equal(kinds('golden'), 6, 'six golden cases');
assert.equal(kinds('boundary'), 5, 'five boundary cases');
assert.equal(kinds('validation'), 5, 'five validation cases');
for (const testCase of record.testCases) {
  const input = testCase.input;
  if (testCase.expectedError) {
    assert.equal(failure(input), testCase.expectedError, testCase.name);
    continue;
  }
  const result = plain(C.solve(input));
  for (const key of ['gregorianIso', 'gregorianText', 'sakaText', 'sakaYear', 'sakaMonth',
    'sakaMonthName', 'sakaDay', 'sakaDoy', 'sakaYearDays', 'chaitraDays', 'leap',
    'weekday', 'newYearIso']) {
    assert.deepEqual(result[key], testCase.expected[key], testCase.name + ' ' + key);
  }
}

// The new record's slug, name and aliases must not collide with any other record.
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
for (const tag of ['saka', 'shaka', 'indian-national-calendar', 'samvat']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
// No other record may claim the words this tool is found by.
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  for (const key of [tool.name].concat(tool.aliases || [])) {
    assert.ok(!/saka|shaka|samvat/i.test(key), 'a competing record claims the Saka name: ' + key);
  }
}

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 10, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
for (const id of ['date', 'year', 'month', 'day', 'direction']) {
  assert.ok(new RegExp('<label for="saka-' + id + '">').test(html), 'the ' + id + ' field has a visible label');
}
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/inputmode="numeric"/.test(html), 'a numeric keyboard is offered on touch');
assert.ok(/<form id="saka-form" novalidate>/.test(html), 'the form is a real form and does not native-validate');
assert.equal((html.match(/<input\b/g) || []).length, 3, 'three inputs: date, Saka year and day');
assert.equal((html.match(/<select\b/g) || []).length, 2, 'two selects: direction and Saka month');
assert.ok(/id="saka-g2s"/.test(html) && /id="saka-s2g-year"/.test(html), 'the two directions have their fields');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html.replace(/<title>[^<]*<\/title>/, '')), 'the page source stays ASCII');

console.log('saka calendar: published month table, 300-year leap rule, 27,000-day round trips, 24 oracle rows, 16 catalog cases and the page contract pass');
