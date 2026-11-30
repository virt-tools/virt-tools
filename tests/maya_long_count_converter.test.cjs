/* Maya Long Count converter: an independent proleptic-Gregorian day counter,
   cycle tables built day by day, published anchors, a sampled sweep, catalog
   replay and the page's offline contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'maya-long-count-converter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* maya-calendar-core:start */';
const endMarker = '/* maya-calendar-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = MayaCalendarCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.compute(input));
const failure = (input) => {
  try { C.compute(input); } catch (error) { return error.message; }
  return null;
};

// ---- Independent oracle: days counted from 1 January of year 1 with the
// Dershowitz-Reingold fixed-day algorithm, not the page's Julian-day form.
const DAY_NAMES = ['Imix', 'Ik\'', 'Ak\'bal', 'K\'an', 'Chikchan', 'Kimi', 'Manik\'',
  'Lamat', 'Muluk', 'Ok', 'Chuwen', 'Eb', 'Ben', 'Ix', 'Men', 'Kib', 'Kaban',
  'Etz\'nab', 'Kawak', 'Ajaw'];
const HAAB_MONTHS = ['Pop', 'Wo\'', 'Sip', 'Sotz\'', 'Sek', 'Xul', 'Yaxk\'in', 'Mol',
  'Ch\'en', 'Yax', 'Sak', 'Keh', 'Mak', 'K\'ank\'in', 'Muwan', 'Pax', 'K\'ayab',
  'Kumk\'u', 'Wayeb'];
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const GREGORIAN_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];
const isLeap = (year) => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
const monthLength = (year, month) => month === 2 ? (isLeap(year) ? 29 : 28)
  : [31, 0, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];

function fixedFromGregorian(year, month, day) {
  const prior = year - 1;
  return 365 * prior + Math.floor(prior / 4) - Math.floor(prior / 100) + Math.floor(prior / 400)
    + Math.floor((367 * month - 362) / 12)
    + (month <= 2 ? 0 : (isLeap(year) ? -1 : -2))
    + day;
}

function gregorianFromFixed(fixed) {
  let year = Math.floor((fixed - 1) / 365.2425) + 1;
  while (fixed >= fixedFromGregorian(year + 1, 1, 1)) year += 1;
  while (fixed < fixedFromGregorian(year, 1, 1)) year -= 1;
  let remaining = fixed - fixedFromGregorian(year, 1, 1) + 1;
  for (let month = 1; month <= 12; month += 1) {
    const length = monthLength(year, month);
    if (remaining <= length) return { year, month, day: remaining };
    remaining -= length;
  }
  throw new Error('date did not resolve');
}

const iso = (date) => String(date.year).padStart(4, '0') + '-'
  + String(date.month).padStart(2, '0') + '-' + String(date.day).padStart(2, '0');
const longDate = (date) => date.day + ' ' + GREGORIAN_MONTHS[date.month - 1] + ' ' + date.year;

// The 260-day cycle built one day at a time from the published anchor 4 Ajaw.
const TZOLKIN_CYCLE = [];
{
  let number = 4;
  let name = 19;
  for (let i = 0; i < 260; i += 1) {
    TZOLKIN_CYCLE.push(number + ' ' + DAY_NAMES[name]);
    number = number === 13 ? 1 : number + 1;
    name = (name + 1) % 20;
  }
}
assert.equal(new Set(TZOLKIN_CYCLE).size, 260);

// The 365-day haab' cycle built one day at a time from the published anchor 8 Kumk'u.
const HAAB_CYCLE = [];
{
  let month = 17;
  let day = 8;
  for (let i = 0; i < 365; i += 1) {
    HAAB_CYCLE.push(day + ' ' + HAAB_MONTHS[month]);
    const length = month === 18 ? 5 : 20;
    day += 1;
    if (day >= length) { day = 0; month = (month + 1) % 19; }
  }
}
assert.equal(new Set(HAAB_CYCLE).size, 365);

const EPOCH_DAYS = 1137142; // days from 1 January 1 to 0.0.0.0.0
function oracle(year, month, day) {
  const fixed = fixedFromGregorian(year, month, day);
  const days = fixed + EPOCH_DAYS;
  let rest = days;
  const parts = [];
  for (const size of [144000, 7200, 360, 20, 1]) {
    parts.push(Math.floor(rest / size));
    rest %= size;
  }
  const tzolkin = TZOLKIN_CYCLE[days % 260];
  const haab = HAAB_CYCLE[days % 365];
  const round = days % 18980;
  return {
    gregorianIso: iso({ year, month, day }),
    gregorianLong: longDate({ year, month, day }),
    longCount: parts.join('.'),
    daysSinceEpoch: days,
    daysSinceEpochText: String(days).replace(/\B(?=(\d{3})+(?!\d))/g, ','),
    tzolkin,
    haab,
    calendarRound: tzolkin + ' ' + haab,
    calendarRoundPosition: round + 1,
    daysToNextRound: 18980 - round,
    weekday: WEEKDAYS[(fixed - 1) % 7]
  };
}

// ---- The page and the oracle agree over a full two-century sweep and a sample
// of the whole 1-9999 window.
function compare(year, month, day) {
  const expected = oracle(year, month, day);
  const result = run({ direction: 'g2m', date: expected.gregorianIso });
  for (const key of Object.keys(expected)) {
    assert.equal(result[key], expected[key], key + ' at ' + expected.gregorianIso);
  }
  const back = run({ direction: 'm2g', longCount: expected.longCount });
  assert.equal(back.gregorianIso, expected.gregorianIso, 'round trip at ' + expected.gregorianIso);
  assert.equal(back.longCount, expected.longCount);
  assert.equal(back.calendarRound, expected.calendarRound);
  return expected;
}

let swept = 0;
for (let fixed = fixedFromGregorian(1900, 1, 1); fixed <= fixedFromGregorian(2100, 12, 31); fixed += 1) {
  const date = gregorianFromFixed(fixed);
  compare(date.year, date.month, date.day);
  swept += 1;
}
assert.equal(swept, 73414);

let sampled = 0;
for (let fixed = 1; fixed <= fixedFromGregorian(9999, 12, 31); fixed += 173) {
  const date = gregorianFromFixed(fixed);
  compare(date.year, date.month, date.day);
  sampled += 1;
}
// The window edges are checked explicitly.
compare(1, 1, 1);
compare(9999, 12, 31);
compare(2012, 12, 20);
compare(2012, 12, 21);
compare(2012, 12, 22);

// Every 365-day run holds exactly five Wayeb days.
let wayeb = 0;
for (let fixed = fixedFromGregorian(2027, 1, 1); fixed < fixedFromGregorian(2028, 1, 1); fixed += 1) {
  const date = gregorianFromFixed(fixed);
  if (run({ direction: 'g2m', date: iso(date) }).haabMonth === 'Wayeb') wayeb += 1;
}
assert.equal(wayeb, 5);

// ---- Published anchors.
assert.equal(C.EPOCH_JDN, 584283);
assert.equal(C.gregorianToJdn(-3113, 8, 11), 584283, '0.0.0.0.0 is 11 August 3114 BCE');
assert.equal(C.MIN_YEAR, 1);
assert.equal(C.MAX_YEAR, 9999);
assert.equal(C.gregorianToJdn(1, 1, 1), 1721426);
assert.equal(C.gregorianToJdn(9999, 12, 31), 5373484);
{
  const r = run({ direction: 'g2m', date: '2012-12-21' });
  assert.equal(r.longCount, '13.0.0.0.0');
  assert.equal(r.tzolkin, '4 Ajaw');
  assert.equal(r.haab, '3 K\'ank\'in');
  assert.equal(r.weekday, 'Friday');
  assert.equal(r.daysSinceEpoch, 1872000);
  assert.equal(r.direction, 'g2m');
}
{
  // Wikipedia's calendar infobox computes this row for 4 October 2026.
  const r = run({ direction: 'g2m', date: '2026-10-04' });
  assert.equal(r.longCount, '13.0.13.17.15');
  assert.equal(r.tzolkin, '8 Men');
  assert.equal(r.haab, '8 Yax');
  assert.equal(r.weekday, 'Sunday');
}
{
  const r = run({ direction: 'g2m', date: '2026-11-30' });
  assert.equal(r.longCount, '13.0.14.2.12');
  assert.equal(r.tzolkin, '13 Eb');
  assert.equal(r.haab, '5 Mak');
  assert.equal(r.daysSinceEpoch, 1877092);
  assert.equal(r.calendarRoundPosition, 17053);
  assert.equal(r.daysToNextRound, 1928);
  assert.equal(r.weekday, 'Monday');
}
// Long Count input accepts the same form the page prints.
assert.equal(run({ direction: 'm2g', longCount: '13.0.14.2.12' }).gregorianIso, '2026-11-30');
assert.equal(run({ direction: 'm2g', longCount: '7.17.18.13.3' }).gregorianIso, '0001-01-01');
assert.equal(run({ direction: 'm2g', longCount: '33.5.3.6.1' }).gregorianIso, '9999-12-31');
// An object with the five parts is accepted too.
assert.equal(run({ direction: 'm2g', longCount: { baktun: 13, katun: 0, tun: 14, winal: 2, kin: 12 } }).gregorianIso, '2026-11-30');

// ---- Refusals, pinned by exact message.
const problems = [
  [{ direction: 'g2m', date: '' }, 'Enter a Gregorian date.'],
  [{ direction: 'g2m', date: '   ' }, 'Enter a Gregorian date.'],
  [{ direction: 'g2m', date: '30/11/2026' }, 'Enter the date as YYYY-MM-DD.'],
  [{ direction: 'g2m', date: '2026-2-3' }, 'Enter the date as YYYY-MM-DD.'],
  [{ direction: 'g2m', date: '2026-13-01' }, 'Enter a month from 01 to 12.'],
  [{ direction: 'g2m', date: '2026-02-29' }, 'Enter a real calendar day for that month.'],
  [{ direction: 'g2m', date: '2026-04-31' }, 'Enter a real calendar day for that month.'],
  [{ direction: 'g2m', date: '0000-01-01' }, 'Enter a year from 1 to 9999.'],
  [{ direction: 'm2g', longCount: '' }, 'Enter a Long Count, such as 13.0.14.2.12.'],
  [{ direction: 'm2g', longCount: '   ' }, 'Enter a Long Count, such as 13.0.14.2.12.'],
  [{ direction: 'm2g', longCount: '13.0.14.2' }, 'Enter the Long Count as five dot-separated numbers, such as 13.0.14.2.12.'],
  [{ direction: 'm2g', longCount: '13.0.14.2.12.1' }, 'Enter the Long Count as five dot-separated numbers, such as 13.0.14.2.12.'],
  [{ direction: 'm2g', longCount: '13.0.0.0.x' }, 'Enter the Long Count as five dot-separated numbers, such as 13.0.14.2.12.'],
  [{ direction: 'm2g', longCount: '13.0.0.0.20' }, 'The kin must be a whole number from 0 to 19.'],
  [{ direction: 'm2g', longCount: '13.0.20.0.0' }, 'The tun must be a whole number from 0 to 19.'],
  [{ direction: 'm2g', longCount: '13.0.0.20.0' }, 'The winal must be a whole number from 0 to 19.'],
  [{ direction: 'm2g', longCount: '13.20.0.0.0' }, 'The katun must be a whole number from 0 to 19.'],
  [{ direction: 'm2g', longCount: '100.0.0.0.0' }, 'The baktun must be a whole number from 0 to 99.'],
  [{ direction: 'm2g', longCount: '6.0.0.0.0' }, 'This Long Count falls outside the supported years 1 to 9999.'],
  [{ direction: 'm2g', longCount: '34.0.0.0.0' }, 'This Long Count falls outside the supported years 1 to 9999.']
];
for (const [input, message] of problems) {
  assert.equal(failure(input), message, JSON.stringify(input));
}
// 29 February is accepted in a leap year.
assert.equal(run({ direction: 'g2m', date: '2024-02-29' }).gregorianIso, '2024-02-29');

// ---- Catalog replay.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(entry.name, 'Maya Long Count Converter');
assert.equal(entry.category, 'Time');
assert.equal(entry.subcategory, 'Conversion');
assert.equal(entry.listed, true);
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.reviewedAt, null);
assert.equal(entry.sources.length, 2, 'every converted rule is cited');
assert.equal(entry.sources[0].url, 'https://en.wikipedia.org/wiki/Mesoamerican_Long_Count_calendar');
assert.equal(entry.sources[1].url, 'https://en.wikipedia.org/wiki/Maya_calendar');
for (const source of entry.sources) {
  assert.ok(source.title && source.title.length > 20, 'source titles are specific');
  assert.ok(/^https:\/\//.test(source.url), 'sources are fetched over https');
}
assert.ok(entry.method && entry.method.length > 800, 'the method explains the rule');
assert.ok(entry.guidance && entry.guidance.length > 150, 'the guidance states the limits');
assert.ok(entry.guidance.length < 500, 'the guidance stays a banner');
assert.ok(entry.testCases.length >= 20, 'enough catalog cases');
const kinds = (kind) => entry.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(kinds('golden'), 9);
assert.equal(kinds('boundary'), 5);
assert.equal(kinds('validation'), 13);
for (const testCase of entry.testCases) {
  if (testCase.expectedError) {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const result = run(testCase.input);
  for (const [key, value] of Object.entries(testCase.expected)) {
    assert.deepEqual(result[key], value, testCase.name + ' ' + key);
  }
}

// ---- Uniqueness: no other record claims this slug, name or alias.
const keyOwners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!keyOwners.has(folded)) keyOwners.set(folded, new Set());
    keyOwners.get(folded).add(tool.slug);
  }
}
for (const key of [entry.slug, entry.name].concat(entry.aliases)) {
  assert.deepEqual(Array.from(keyOwners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'aliases are internally unique');
assert.equal(new Set(entry.tags).size, entry.tags.length, 'tags are internally unique');
for (const tag of ['time', 'calendar', 'maya', 'long-count', 'tzolkin', 'haab', 'conversion']) {
  assert.ok(entry.tags.includes(tag), 'new tag present: ' + tag);
}
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const haystack = [tool.slug, tool.name, tool.description, (tool.aliases || []).join(' '), (tool.tags || []).join(' ')]
    .join(' ').toLowerCase();
  assert.ok(!/maya|tzolk|haab|long count|b'ak'tun|baktun/.test(haystack), 'no duplicate: ' + tool.slug);
}

// ---- The page stays self-contained, offline and keyboard accessible.
const inline = html.match(/<script>([\s\S]*?)<\/script>/g) || [];
assert.ok(inline.length >= 1, 'inline tool script present');
const scriptBodies = inline.map((block) => block.replace(/^<script>/, '').replace(/<\/script>$/, ''));
new vm.Script(scriptBodies[scriptBodies.length - 1]);
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'page must not use the network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'page must not load remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'page must not load remote styles');
assert.ok(html.includes('<form id="maya-form"'), 'page form missing');
assert.ok(html.includes('aria-live="polite"'), 'result region must be announced');
assert.ok(html.includes('role="alert"'), 'error region must be announced');
assert.ok(html.includes('<div id="site-header"></div>'), 'shared header hook missing');
assert.ok(html.includes('type="date" min="0001-01-01" max="9999-12-31"'), 'the date input states the supported window');
for (const id of ['greg-date', 'maya-lc']) {
  assert.ok(html.includes('id="' + id + '"'), 'control ' + id + ' missing');
  assert.ok(new RegExp('<label[^>]*\\bfor="' + id + '"').test(html), 'label for ' + id + ' missing');
}
const ids = Array.from(html.matchAll(/\bid="([^"]+)"/g), (m) => m[1]);
assert.equal(new Set(ids).size, ids.length, 'no duplicate ids');
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'page must not use inline event handlers');
assert.ok(!/type="hidden"/i.test(html), 'no hidden inputs');
assert.ok((html.match(/<button /g) || []).length === 3, 'three buttons');
assert.ok(!/autocomplete="on"/.test(html), 'inputs are not autocompleted');
assert.ok(/name="direction" value="g2m" checked/.test(html), 'directions are labelled');

console.log('maya long count converter: ' + entry.testCases.length + ' catalog cases, '
  + swept + ' days swept 1900-2100, ' + sampled + ' sampled days, '
  + problems.length + ' refusals and 5 published anchors pass');
