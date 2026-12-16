/* French Republican calendar converter: the observed year starts, the reformed
   leap-year rule, round trips, validation messages, catalog replay and the page
   contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'french-republican-calendar-converter';
const pagePath = path.join(root, 'frontend/tools', slug, 'index.html');
const html = fs.readFileSync(pagePath, 'utf8');
const startMarker = '/* french-republican-calendar-core:start */';
const endMarker = '/* french-republican-calendar-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = FrenchRepublicanCalendarCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const iso = (year, month, day) =>
  String(year).padStart(4, '0') + '-' + String(month).padStart(2, '0') + '-' + String(day).padStart(2, '0');
const failure = (options) => {
  try { plain(C.compute(options)); } catch (error) { return error.message; }
  return null;
};
const g2r = (date) => plain(C.fromGregorian(date));
const r2g = (year, month, day) => plain(C.fromRepublican(year, month, day));

// ---- Constants and the fixed vocabulary.
assert.equal(C.OBSERVED_YEARS, 14);
assert.equal(C.MIN_REPUBLICAN_YEAR, 1);
assert.equal(C.MAX_REPUBLICAN_YEAR, 409);
assert.equal(C.COMPLEMENTARY_MONTH, 13);
assert.equal(C.MONTH_NAMES.length, 12);
assert.deepEqual(plain(C.MONTH_NAMES), ['Vend\u00e9miaire', 'Brumaire', 'Frimaire', 'Niv\u00f4se',
  'Pluvi\u00f4se', 'Vent\u00f4se', 'Germinal', 'Flor\u00e9al', 'Prairial', 'Messidor', 'Thermidor', 'Fructidor']);
assert.deepEqual(plain(C.DECADE_DAYS), ['primidi', 'duodi', 'tridi', 'quartidi', 'quintidi',
  'sextidi', 'septidi', 'octidi', 'nonidi', 'd\u00e9cadi']);
assert.deepEqual(plain(C.COMPLEMENTARY_NAMES), ['La F\u00eate de la Vertu', 'La F\u00eate du G\u00e9nie',
  'La F\u00eate du Travail', 'La F\u00eate de l\'Opinion', 'La F\u00eate des R\u00e9compenses',
  'La F\u00eate de la R\u00e9volution']);

// ---- The observed year starts, An I to An XIV.
assert.deepEqual(plain(C.YEAR_STARTS), ['1792-09-22', '1793-09-22', '1794-09-22', '1795-09-23',
  '1796-09-22', '1797-09-22', '1798-09-22', '1799-09-23', '1800-09-23', '1801-09-23',
  '1802-09-23', '1803-09-24', '1804-09-23', '1805-09-23']);
for (let year = 1; year <= C.OBSERVED_YEARS; year += 1) {
  const result = g2r(C.YEAR_STARTS[year - 1]);
  assert.equal(result.republicanText, '1 Vend\u00e9miaire An ' + year, 'year start ' + year);
  assert.equal(result.dayOfYear, 1, 'first day of the year ' + year);
  assert.equal(result.yearStartIso, C.YEAR_STARTS[year - 1], 'year start echo ' + year);
  assert.equal(result.decadeDay, 'primidi');
  assert.equal(result.decadeNumber, 1);
}

// ---- The sextile years: observed III, VII and XI, then the four-year rule.
for (const year of [3, 7, 11]) assert.equal(C.isSextile(year), true, 'observed sextile ' + year);
for (const year of [1, 2, 4, 5, 6, 8, 12, 13, 14, 15]) assert.equal(C.isSextile(year), false, 'common year ' + year);
assert.equal(C.isSextile(16), true, 'the rule resumes at year 16');
assert.equal(C.isSextile(20), true);
assert.equal(C.isSextile(100), false, 'a century year that is not divisible by 400 is common');
assert.equal(C.isSextile(200), false);
assert.equal(C.isSextile(300), false);
assert.equal(C.isSextile(400), true, 'a century year divisible by 400 is sextile');
assert.equal(C.isSextile(4000), false, 'year 4000 is ordinary');
assert.equal(C.yearLength(3), 366);
assert.equal(C.yearLength(14), 365);
assert.equal(C.yearLength(15), 365);
assert.equal(C.yearLength(16), 366);
assert.equal(C.monthLength(1, 235), 30);
assert.equal(C.monthLength(13, 235), 5);
assert.equal(C.monthLength(13, 3), 6);

// ---- Every year: months sum to the year length and the starts tile.
for (let year = 1; year <= C.MAX_REPUBLICAN_YEAR; year += 1) {
  const length = C.yearLength(year);
  assert.ok(length === 365 || length === 366, 'year length ' + year);
  assert.equal(length, 365 + (C.isSextile(year) ? 1 : 0), 'length follows the sextile flag ' + year);
  let total = 0;
  for (let month = 1; month <= 13; month += 1) total += C.monthLength(month, year);
  assert.equal(total, length, 'months sum to the year length: ' + year);
  assert.equal(C.yearStartFixed(year + 1) - C.yearStartFixed(year), length, 'consecutive starts ' + year);
  for (const month of [1, 6, 12, 13]) {
    for (const day of [1, C.monthLength(month, year)]) {
      const fixed = C.republicanToFixed(year, month, day);
      assert.deepEqual(plain(C.fixedToRepublican(fixed)), { year, month, day },
        'round trip ' + year + '/' + month + '/' + day);
      assert.equal(C.gregorianToFixed.apply(null, [C.fixedToGregorian(fixed).year,
        C.fixedToGregorian(fixed).month, C.fixedToGregorian(fixed).day]), fixed, 'civil echo ' + year);
    }
  }
}

// ---- Roman numerals for the years in range.
assert.equal(C.romanNumeral(1), 'I');
assert.equal(C.romanNumeral(4), 'IV');
assert.equal(C.romanNumeral(9), 'IX');
assert.equal(C.romanNumeral(14), 'XIV');
assert.equal(C.romanNumeral(49), 'XLIX');
assert.equal(C.romanNumeral(235), 'CCXXXV');
assert.equal(C.romanNumeral(409), 'CDIX');
assert.equal(C.romanNumeral(0), '');

// ---- Known Republican dates.
const epoch = g2r('1792-09-22');
assert.equal(epoch.republicanText, '1 Vend\u00e9miaire An 1');
assert.equal(epoch.romanYear, 'I');
assert.equal(epoch.weekday, 'Saturday');
assert.equal(epoch.sextile, false);
assert.equal(epoch.yearLength, 365);
assert.equal(epoch.decadeText, 'D\u00e9cade 1, primidi');

const thermidor = g2r('1794-07-27');
assert.equal(thermidor.republicanText, '9 Thermidor An 2');
assert.equal(thermidor.republicanMonth, 'Thermidor');
assert.equal(thermidor.republicanMonthNumber, 11);
assert.equal(thermidor.dayOfYear, 309);
assert.equal(thermidor.decadeDay, 'nonidi');
assert.equal(thermidor.weekday, 'Sunday');

const brumaire = g2r('1799-11-09');
assert.equal(brumaire.republicanText, '18 Brumaire An 8');
assert.equal(brumaire.romanYear, 'VIII');
assert.equal(brumaire.dayOfYear, 48);
assert.equal(brumaire.yearStartIso, '1799-09-23');

const frimaire = g2r('1804-12-02');
assert.equal(frimaire.republicanText, '11 Frimaire An 13');
assert.equal(frimaire.romanYear, 'XIII');
assert.equal(frimaire.dayOfYear, 71);

const todayStart = g2r('2026-09-22');
assert.equal(todayStart.republicanText, '1 Vend\u00e9miaire An 235');
assert.equal(todayStart.weekday, 'Tuesday');
assert.equal(todayStart.yearStartIso, '2026-09-22');

const modern = g2r('2026-10-20');
assert.equal(modern.republicanText, '29 Vend\u00e9miaire An 235');
assert.equal(modern.romanYear, 'CCXXXV');
assert.equal(modern.decadeNumber, 3);
assert.equal(modern.decadeDay, 'nonidi');
assert.equal(modern.weekday, 'Tuesday');
assert.equal(modern.republicanYearText, '235 (CCXXXV), common year, 365 days');

// ---- Complementary days.
const fifth = g2r('1793-09-21');
assert.equal(fifth.republicanText, 'Jour compl\u00e9mentaire 5 An 1');
assert.equal(fifth.republicanMonthNumber, 13);
assert.equal(fifth.complementaryName, 'La F\u00eate des R\u00e9compenses');
assert.equal(fifth.decadeNumber, 0);
assert.equal(fifth.decadeText, 'No d\u00e9cade \u2014 complementary day');
assert.equal(fifth.dayOfYear, 365);

const sixth = g2r('1795-09-22');
assert.equal(sixth.republicanText, 'Jour compl\u00e9mentaire 6 An 3');
assert.equal(sixth.complementaryName, 'La F\u00eate de la R\u00e9volution');
assert.equal(sixth.sextile, true);
assert.equal(sixth.yearLength, 366);
assert.equal(sixth.dayOfYear, 366);

const last = g2r('2200-12-31');
assert.equal(last.republicanText, '10 Niv\u00f4se An 409');
assert.equal(last.romanYear, 'CDIX');
assert.equal(last.dayOfYear, 100);

// ---- Both directions agree.
assert.equal(r2g(1, 1, 1).gregorianIso, '1792-09-22');
assert.equal(r2g(2, 11, 9).gregorianIso, '1794-07-27', '9 Thermidor An II');
assert.equal(r2g(8, 2, 18).gregorianIso, '1799-11-09', '18 Brumaire An VIII');
assert.equal(r2g(13, 3, 11).gregorianIso, '1804-12-02', '11 Frimaire An XIII');
assert.equal(r2g(235, 1, 29).gregorianIso, '2026-10-20');
assert.equal(r2g(3, 13, 6).gregorianIso, '1795-09-22');
assert.equal(r2g(235, 'Vend\u00e9miaire', 29).gregorianIso, '2026-10-20', 'month names parse');
assert.equal(r2g(235, 'vendemiaire', 29).gregorianIso, '2026-10-20', 'month names ignore accents and case');
assert.equal(r2g(235, 'Complementary days', 1).republicanText, 'Jour compl\u00e9mentaire 1 An 235');

// ---- Full round trips over the historical years, a modern year and random dates.
for (const year of [1792, 1793, 1794, 1795, 1796, 1797, 1798, 1799, 1800, 1801, 1802, 1803, 1804, 1805, 2026, 2027, 2200]) {
  const days = C.isLeapYear(year) ? 366 : 365;
  const offset = year === 1792 ? C.gregorianToFixed(1792, 9, 22) - C.gregorianToFixed(1792, 1, 1) : 0;
  for (let index = offset; index < days; index += 1) {
    const fixed = C.gregorianToFixed(year, 1, 1) + index;
    const date = C.fixedToGregorian(fixed);
    const text = iso(date.year, date.month, date.day);
    const result = g2r(text);
    assert.equal(result.gregorianIso, text, 'echo ' + text);
    const back = r2g(result.republicanYear, result.republicanMonthNumber, result.republicanDay);
    assert.equal(back.gregorianIso, text, 'round trip ' + text);
    assert.equal(result.weekday, C.weekdayName(fixed), 'weekday ' + text);
  }
}
let seed = 17920922;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
for (let index = 0; index < 2000; index += 1) {
  const fixed = C.gregorianToFixed(1792, 9, 22) + Math.floor(random() * (C.gregorianToFixed(2200, 12, 31) - C.gregorianToFixed(1792, 9, 22) + 1));
  const date = C.fixedToGregorian(fixed);
  const text = iso(date.year, date.month, date.day);
  const result = g2r(text);
  const back = r2g(result.republicanYear, result.republicanMonthNumber, result.republicanDay);
  assert.equal(back.gregorianIso, text, 'random round trip ' + text);
  assert.ok(result.republicanDay >= 1, 'a day of the month ' + text);
  assert.ok(result.republicanDay <= result.monthLength, 'the day fits its month ' + text);
  assert.ok(result.dayOfYear >= 1 && result.dayOfYear <= result.yearLength, 'day of year in range ' + text);
}

// ---- Validation messages.
assert.equal(failure({ direction: 'g2r', date: '' }), 'Enter a Gregorian date.');
assert.equal(failure({ direction: 'g2r', date: '2026-3-20' }), 'Enter the date as YYYY-MM-DD.');
assert.equal(failure({ direction: 'g2r', date: '2026-13-01' }), 'Enter a month from 01 to 12.');
assert.equal(failure({ direction: 'g2r', date: '2026-02-30' }), 'Enter a real calendar day for that month.');
assert.equal(failure({ direction: 'g2r', date: '1792-09-21' }), 'The Republican calendar began on 22 September 1792.');
assert.equal(failure({ direction: 'g2r', date: '1791-12-31' }), 'Enter a date from 22 September 1792 to 31 December 2200.');
assert.equal(failure({ direction: 'g2r', date: '2201-01-01' }), 'Enter a date from 22 September 1792 to 31 December 2200.');
assert.equal(failure({ direction: 'r2g', year: '', month: 1, day: 1 }), 'Enter a Republican year, such as 235.');
assert.equal(failure({ direction: 'r2g', year: 'An 235', month: 1, day: 1 }),
  'Enter the Republican year as a whole number, such as 235.');
assert.equal(failure({ direction: 'r2g', year: 0, month: 1, day: 1 }), 'Enter a Republican year from 1 to 409.');
assert.equal(failure({ direction: 'r2g', year: 410, month: 1, day: 1 }), 'Enter a Republican year from 1 to 409.');
assert.equal(failure({ direction: 'r2g', year: 235, month: 14, day: 1 }), 'Choose a Republican month.');
assert.equal(failure({ direction: 'r2g', year: 235, month: 1, day: 31 }),
  'Enter a day from 1 to 30 for Vend\u00e9miaire 235.');
assert.equal(failure({ direction: 'r2g', year: 235, month: 13, day: 6 }),
  'The sixth complementary day exists only in a sextile year.');
assert.equal(failure({ direction: 'r2g', year: 235, month: 13, day: 0 }),
  'Enter a complementary day from 1 to 5 for year 235.');
assert.equal(failure({ direction: 'r2g', year: 409, month: 13, day: 5 }),
  'That Republican date falls outside the years 1792 to 2200.');

// ---- Catalog record and its cases must agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
assert.equal(catalog.tools.length, 3018, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2756, 'public tools');
assert.ok(catalog.tools.some((tool) => tool.slug === slug), 'the new record is present');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.equal(record.name, 'French Republican Calendar Converter');
assert.equal(record.category, 'Time');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.ok(record.method.includes('browser') || record.method.includes('in your browser'), 'method documents local execution');
assert.ok(record.method.includes('equinox'), 'method states the historical rule');
assert.ok(record.method.includes('Romme'), 'method states the reformed rule');
assert.ok(record.description.length > 80, 'description is descriptive');
assert.ok(record.sources.length >= 2, 'sources are cited');
for (const source of record.sources) {
  assert.ok(source.title.length > 20, 'a source names the document and the part used');
  if (source.url) assert.match(source.url, /^https:\/\//, 'every URL is absolute https');
}
assert.ok(record.sources.some((source) => source.url.includes('wikipedia.org/wiki/French_Republican_calendar')),
  'the calendar rules are cited');
assert.ok(record.sources.some((source) => source.url.includes('wikisource.org')), 'the decree is cited');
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
for (const tag of ['time', 'calendar', 'calendar-conversion']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 6, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label for="greg-date">/.test(html), 'the civil date field has a visible label');
assert.ok(/<label for="rep-year">/.test(html) && /<label for="rep-month">/.test(html) && /<label for="rep-day">/.test(html),
  'the Republican fields have visible labels');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/inputmode="numeric"/.test(html), 'a numeric keyboard is offered on touch');
assert.ok(/<form id="republican-form" novalidate>/.test(html), 'the form is a real form and does not native-validate');
assert.ok(/type="radio" name="direction" value="g2r"/.test(html) && /value="r2g"/.test(html), 'both directions are offered');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/[^\x00-\x7f]/.test(html), 'the page source stays ASCII');

console.log('french republican calendar converter: 409 years of invariants, 17 full-year round trips, 2000 random dates, 22 catalog cases and the page contract pass');
