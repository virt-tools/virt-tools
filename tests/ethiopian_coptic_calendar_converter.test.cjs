/* Ethiopian and Coptic calendar converter: the fixed-epoch arithmetic, month
   lengths, refusal wording, catalog replay, an independent 200-date sweep and
   the page's offline contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'ethiopian-coptic-calendar-converter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* eth-core:start */';
const endMarker = '/* eth-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = EthCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.build(input));
const fail = (input) => {
  try { C.build(input); } catch (error) { return error.message; }
  return null;
};
const full = (overrides) => Object.assign({}, C.DEFAULTS, overrides);

// ---- Independent arithmetic: a different day count and a loop over years.
const jdnFromUTC = (year, month, day) => Math.floor(Date.UTC(year, month - 1, day) / 86400000) + 2440588;
const isLeap = (year) => ((year % 4) + 4) % 4 === 3;
const ETH_MONTHS = ['Mäskäräm', 'Ṭəqəmt', 'Ḫədar', 'Taḫśaś', 'Ṭərr', 'Yäkatit', 'Mägabit', 'Miyazya', 'Gənbot', 'Säne', 'Ḥamle', 'Nähase', 'Ṗagʷəmen'];
const COP_MONTHS = ['Thout', 'Paopi', 'Hathor', 'Koiak', 'Tobi', 'Meshir', 'Paremhat', 'Parmouti', 'Pashons', 'Paoni', 'Epip', 'Mesori', 'Pi Kogi Enavot'];
const GREG_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const EPOCH = { ethiopian: 1724221, coptic: 1825030 };
const MONTHS = { ethiopian: ETH_MONTHS, coptic: COP_MONTHS };
const ERA = { ethiopian: 'EC', coptic: 'AM' };
const fixedFromJdn = (jdn, key) => {
  let n = jdn - EPOCH[key];
  let year = 1;
  for (;;) {
    const length = isLeap(year) ? 366 : 365;
    if (n < length) break;
    n -= length;
    year += 1;
  }
  const month = Math.floor(n / 30) + 1;
  const day = (n % 30) + 1;
  return { year, month, day, name: MONTHS[key][month - 1], leap: isLeap(year), yearLength: isLeap(year) ? 366 : 365, dayOfYear: 30 * (month - 1) + day };
};
const jdnFromFixed = (key, year, month, day) => {
  let n = EPOCH[key];
  for (let y = 1; y < year; y += 1) n += isLeap(y) ? 366 : 365;
  return n + 30 * (month - 1) + (day - 1);
};
const fixedText = (date, key) => date.day + ' ' + date.name + ' ' + date.year + ' ' + ERA[key];

// ---- The shipped default: 3 December 2026.
const def = run(C.DEFAULTS);
assert.equal(def.jdn, 2461378);
assert.equal(def.weekday, 'Thursday');
assert.equal(def.gregText, '3 December 2026');
assert.equal(def.gregISO, '2026-12-03');
assert.equal(def.ethText, '24 Ḫədar 2019 EC');
assert.equal(def.copText, '24 Hathor 1743 AM');
assert.equal(def.bigText, '24 Ḫədar 2019 EC');
assert.equal(def.otherText, '24 Hathor 1743 AM');
assert.equal(def.ethYear, 2019);
assert.equal(def.ethMonth, 3);
assert.equal(def.ethDay, 24);
assert.equal(def.ethMonthName, 'Ḫədar');
assert.equal(def.ethLeap, true);
assert.equal(def.ethYearLength, 366);
assert.equal(def.ethDayOfYear, 84);
assert.equal(def.copYear, 1743);
assert.equal(def.copLeap, true);
assert.equal(def.copDayOfYear, 84);
assert.equal(def.ethNewYear, '11 September 2026');
assert.equal(def.copNewYear, '11 September 2026');
assert.equal(def.summary, 'Thursday, 3 December 2026 is 24 Ḫədar 2019 EC and 24 Hathor 1743 AM.');
assert.ok(def.explanation.length === 5);
assert.ok(def.explanation[1].includes('100,809 days'));

// ---- The example is the Ethiopian and Coptic New Year in 2023.
const example = run(C.EXAMPLE);
assert.equal(example.jdn, 2460200);
assert.equal(example.bigText, '1 Mäskäräm 2016 EC');
assert.equal(example.otherText, '1 Thout 1740 AM');
assert.equal(example.weekday, 'Tuesday');
assert.equal(example.ethYearLength, 365);
assert.equal(example.copYearLength, 365);
assert.equal(example.ethNewYear, '12 September 2023');

// ---- The epoch day counts and the Wikipedia conversion anchor.
assert.equal(C.g2jdn(2000, 1, 1), 2451545);
assert.equal(C.g2jdn(2026, 11, 9), 2461354);
const anchor = run(full({ gregorian: '2026-11-09' }));
assert.equal(anchor.ethText, '30 Ṭəqəmt 2019 EC');
assert.equal(anchor.copText, '30 Paopi 1743 AM');
const anchorCop = run(full({ gregorian: '2026-11-10' }));
assert.equal(anchorCop.copText, '1 Hathor 1743 AM');
assert.equal(C.toFixed('ethiopian', 1, 1, 1), 1724221);
assert.equal(C.toFixed('coptic', 1, 1, 1), 1825030);
assert.equal(C.fromFixed(1724221, 'ethiopian').year, 1);

// ---- Boundary: the sixth epagomenal day of the 2015 leap year.
const pagume6 = run(full({ gregorian: '2023-09-11' }));
assert.equal(pagume6.bigText, '6 Ṗagʷəmen 2015 EC');
assert.equal(pagume6.otherText, '6 Pi Kogi Enavot 1739 AM');
assert.equal(pagume6.ethYearLength, 366);
assert.equal(pagume6.ethLeap, true);
assert.equal(pagume6.weekday, 'Monday');
const pagume5 = run(full({ gregorian: '2023-09-10' }));
assert.equal(pagume5.ethText, '5 Ṗagʷəmen 2015 EC');
assert.equal(pagume5.ethDayOfYear, 365);
assert.equal(pagume5.ethYearLength, 366);
const direct = run(full({ source: 'ethiopian', ethiopianYear: '2015', ethiopianMonth: '13', ethiopianDay: '6' }));
assert.equal(direct.jdn, pagume6.jdn);

// ---- Supported window edges and the New Year after a leap year.
const min = run(full({ gregorian: '1600-01-01' }));
assert.equal(min.bigText, '25 Taḫśaś 1592 EC');
assert.equal(min.otherText, '25 Koiak 1316 AM');
assert.equal(min.weekday, 'Saturday');
assert.equal(min.jdn, 2305448);
const max = run(full({ gregorian: '2400-12-31' }));
assert.equal(max.bigText, '19 Taḫśaś 2393 EC');
assert.equal(max.copText, '19 Koiak 2117 AM');
assert.equal(max.weekday, 'Sunday');
assert.equal(max.ethNewYear, '14 September 2400');
assert.equal(run(full({ gregorian: '2024-09-11' })).ethText, '1 Mäskäräm 2017 EC');
// 2016 is common: its Gregorian span includes 29 February 2024, not an extra Ethiopian day.
assert.equal(run(full({ gregorian: '2023-09-12' })).ethYearLength, 365);

// ---- Leap rule: year mod 4 == 3, with no century exception.
for (const year of [3, 7, 2015, 2019, 2023, 2399]) assert.equal(C.isLeap('ethiopian', year), true, 'leap ' + year);
for (const year of [1, 2, 4, 2000, 2016, 2020, 2400]) assert.equal(C.isLeap('coptic', year), false, 'common ' + year);

// ---- Month lengths: 30 days, and the thirteenth month 5 or 6.
assert.equal(fixedFromJdn(C.toFixed('ethiopian', 2018, 13, 1), 'ethiopian').dayOfYear, 361);
assert.equal(fixedFromJdn(C.toFixed('ethiopian', 2015, 13, 6), 'ethiopian').dayOfYear, 366);
assert.equal(fixedFromJdn(C.toFixed('coptic', 1743, 13, 6), 'coptic').dayOfYear, 366);

// ---- Refusals: exact wording, including the Pagume and window messages.
assert.equal(fail(full({ gregorian: '' })), 'Enter a Gregorian date.');
assert.equal(fail(full({ gregorian: '12/03/2026' })), 'Enter the Gregorian date as YYYY-MM-DD; "12/03/2026" is not one.');
assert.equal(fail(full({ gregorian: '2023-02-29' })), '2023-02-29 is not a date in the Gregorian calendar.');
assert.equal(fail(full({ gregorian: '1599-12-31' })), 'The Gregorian year must be from 1600 to 2400; 1599 is outside that range.');
assert.equal(fail(full({ gregorian: '2401-01-01' })), 'The Gregorian year must be from 1600 to 2400; 2401 is outside that range.');
assert.equal(fail(full({ source: 'ethiopian', ethiopianYear: '', ethiopianMonth: '1', ethiopianDay: '1' })), 'Enter the Ethiopian year.');
assert.equal(fail(full({ source: 'ethiopian', ethiopianYear: '17x', ethiopianMonth: '1', ethiopianDay: '1' })), 'Enter the Ethiopian year as a whole number; "17x" is not one.');
assert.equal(fail(full({ source: 'ethiopian', ethiopianYear: '2018', ethiopianMonth: '14', ethiopianDay: '1' })), 'The Ethiopian month must be from 1 to 13; 14 is outside that range.');
assert.equal(fail(full({ source: 'ethiopian', ethiopianYear: '2018', ethiopianMonth: '13', ethiopianDay: '6' })), 'Ṗagʷəmen has five days in 2018 EC; enter a day from 1 to 5.');
assert.equal(fail(full({ source: 'coptic', copticYear: '1743', copticMonth: '13', copticDay: '7' })), 'Pi Kogi Enavot has six days in 1743 AM; enter a day from 1 to 6.');
assert.equal(fail(full({ source: 'coptic', copticYear: '1743', copticMonth: '1', copticDay: '31' })), 'The Coptic day must be from 1 to 30; 31 is outside that range.');
assert.equal(fail(full({ source: 'ethiopian', ethiopianYear: '1', ethiopianMonth: '1', ethiopianDay: '1' })), 'The date must fall between 1 January 1600 and 31 December 2400 in the Gregorian calendar.');

// ---- Catalog replay: every published case reproduces exactly.
assert.equal(entry.testCases.length, 20, 'twenty catalog cases');
assert.equal(entry.testCases.filter((c) => c.kind === 'golden').length, 6);
assert.equal(entry.testCases.filter((c) => c.kind === 'boundary').length, 6);
assert.equal(entry.testCases.filter((c) => c.kind === 'validation').length, 8);
for (const testCase of entry.testCases) {
  if (testCase.expectedError) {
    assert.equal(fail(full(testCase.input)), testCase.expectedError, testCase.name);
    continue;
  }
  const actual = run(full(testCase.input));
  for (const [key, expected] of Object.entries(testCase.expected)) {
    assert.deepEqual(actual[key], expected, testCase.name + ': ' + key);
  }
}

// ---- Seeded sweep: 200 Gregorian dates remade from the UTC day count and a year loop.
let seed = 20261203;
const random = () => {
  seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = (lo, hi) => Math.floor(lo + random() * (hi - lo + 1));
const base = Date.UTC(1600, 0, 1);
for (let index = 0; index < 200; index += 1) {
  const date = new Date(base + pick(0, 292193) * 86400000);
  const year = date.getUTCFullYear(), month = date.getUTCMonth() + 1, day = date.getUTCDate();
  const iso = year + '-' + String(month).padStart(2, '0') + '-' + String(day).padStart(2, '0');
  const actual = run(full({ gregorian: iso }));
  const jdn = jdnFromUTC(year, month, day);
  const weekdayIndex = (date.getUTCDay() + 6) % 7;
  assert.equal(actual.jdn, jdn, 'sweep JDN ' + iso);
  assert.equal(actual.gregText, day + ' ' + GREG_MONTHS[month - 1] + ' ' + year, 'sweep Gregorian ' + iso);
  assert.equal(actual.weekday, WEEKDAYS[weekdayIndex], 'sweep weekday ' + iso);
  for (const key of ['ethiopian', 'coptic']) {
    const expected = fixedFromJdn(jdn, key);
    const prefix = key === 'ethiopian' ? 'eth' : 'cop';
    assert.equal(actual[prefix + 'Year'], expected.year, 'sweep ' + key + ' year ' + iso);
    assert.equal(actual[prefix + 'Month'], expected.month, 'sweep ' + key + ' month ' + iso);
    assert.equal(actual[prefix + 'Day'], expected.day, 'sweep ' + key + ' day ' + iso);
    assert.equal(actual[prefix + 'MonthName'], expected.name, 'sweep ' + key + ' name ' + iso);
    assert.equal(actual[prefix + 'Leap'], expected.leap, 'sweep ' + key + ' leap ' + iso);
    assert.equal(actual[prefix + 'YearLength'], expected.yearLength, 'sweep ' + key + ' length ' + iso);
    assert.equal(actual[prefix + 'DayOfYear'], expected.dayOfYear, 'sweep ' + key + ' dayOfYear ' + iso);
    assert.equal(actual[prefix + 'NewYear'], (() => {
      const n = jdnFromFixed(key, expected.year, 1, 1);
      const d = new Date(n * 86400000 - 2440588 * 86400000);
      return d.getUTCDate() + ' ' + GREG_MONTHS[d.getUTCMonth()] + ' ' + d.getUTCFullYear();
    })(), 'sweep ' + key + ' new year ' + iso);
  }
  assert.equal(actual.bigText, fixedText(fixedFromJdn(jdn, 'ethiopian'), 'ethiopian'), 'sweep big ' + iso);
  assert.equal(actual.otherText, fixedText(fixedFromJdn(jdn, 'coptic'), 'coptic'), 'sweep other ' + iso);
}

// ---- The other direction: 100 Ethiopian and 100 Coptic days remade by the loop.
for (let index = 0; index < 200; index += 1) {
  const key = index % 2 === 0 ? 'ethiopian' : 'coptic';
  const year = pick(1600, 2400);
  const month = pick(1, 13);
  const day = pick(1, month === 13 ? (isLeap(year) ? 6 : 5) : 30);
  const jdn = jdnFromFixed(key, year, month, day);
  if (jdn < 2305448 || jdn > 2598007) continue;
  const prefix = key === 'ethiopian' ? 'ethiopian' : 'coptic';
  const actual = run(full({
    source: key,
    [prefix + 'Year']: String(year),
    [prefix + 'Month']: String(month),
    [prefix + 'Day']: String(day),
  }));
  assert.equal(actual.jdn, jdn, 'reverse ' + key + ' ' + year + '-' + month + '-' + day);
  assert.equal(actual.bigText, fixedText({ year, month, day, name: MONTHS[key][month - 1] }, key), 'reverse big ' + key);
  const back = new Date(jdn * 86400000 - 2440588 * 86400000);
  assert.equal(actual.gregISO, back.getUTCFullYear() + '-' + String(back.getUTCMonth() + 1).padStart(2, '0') + '-' + String(back.getUTCDate()).padStart(2, '0'), 'reverse Gregorian ' + key);
}

// ---- Core round-trip across the supported window.
for (let jdn = 2305448; jdn <= 2598007; jdn += 977) {
  for (const key of ['ethiopian', 'coptic']) {
    const date = C.fromFixed(jdn, key);
    assert.equal(C.toFixed(key, date.year, date.month, date.day), jdn, 'round trip ' + key + ' ' + jdn);
  }
}

// ---- Catalog and page contract.
assert.equal(catalog.tools.length, 2793, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2532, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Time').length, 68, 'Time count');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug is unique');
assert.equal(entry.category, 'Time');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.sources.length, 2);
assert.ok(entry.sources.some((source) => source.url === 'https://en.wikipedia.org/wiki/Ethiopian_calendar'));
assert.ok(entry.sources.some((source) => source.url === 'https://en.wikipedia.org/wiki/Coptic_calendar'));
assert.ok(entry.description.length > 60 && entry.description.length < 400);
assert.ok(entry.method.includes('1724221') && entry.method.includes('1825030'));
assert.ok(entry.aliases.length >= 10);
for (const alias of entry.aliases) {
  assert.equal(catalog.tools.filter((tool) => tool.slug !== slug && (tool.aliases || []).includes(alias)).length, 0, 'alias reused: ' + alias);
}
assert.ok(!/<(?:script|link)[^>]+(?:src|href)="https?:/i.test(html), 'no external assets');
assert.ok(!/\bfetch\(|XMLHttpRequest|localStorage|sessionStorage/.test(html), 'no network or storage calls');
assert.ok(html.includes('id="cal-form"'));
assert.ok(html.includes('id="in-greg"'));
assert.ok(html.includes('aria-live="polite"'));
assert.ok(html.includes('role="alert"'));
assert.equal((html.match(/<h1[\s>]/g) || []).length, 1, 'one page heading');
assert.ok(html.includes('name="viewport"'));
assert.ok(html.includes('/assets/style.css'));
assert.ok(!/http-equiv="Content-Security-Policy"/.test(html), 'CSP is injected at build, not hand-written');

console.log('Ethiopian & Coptic calendar: 200-date sweep, 200 reverse dates and ' + entry.testCases.length + ' catalog cases pass');
