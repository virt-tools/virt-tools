/* Equation of time: Astronomical Almanac low-precision anchors, the published
   extremes and zero dates, an independent NOAA fractional-year model, the
   apparent-time wrap, a seeded year sweep, catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'equation-of-time-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* eot-core:start */';
const endMarker = '/* eot-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|fetch\s*\(/.test(core), 'the core stays free of DOM and network access');
const C = vm.runInThisContext('(function () {\n' + core + '\nreturn EquationOfTimeCore;\n})()');

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (date, time) => plain(C.calculate(date, time));
const failure = (date, time) => {
  try { run(date, time); } catch (error) { return error.message; }
  return null;
};
const close = (actual, expected, label, tolerance = 1e-9) => {
  assert.ok(Math.abs(actual - expected) <= tolerance, label + ': ' + actual + ' vs ' + expected);
};

// ---- Constants, defaults and calendar helpers.
assert.equal(C.MIN_YEAR, 1950);
assert.equal(C.MAX_YEAR, 2050);
assert.equal(C.DEFAULT_DATE, '2026-02-11');
assert.equal(C.DEFAULT_TIME, '12:00');
assert.equal(C.isLeapYear(2024), true);
assert.equal(C.isLeapYear(2000), true, 'a 400-year leap rule');
assert.equal(C.isLeapYear(1900), false, 'a century that is not a leap year');
assert.equal(C.isLeapYear(2026), false);
assert.equal(C.daysInYear(2024), 366);
assert.equal(C.daysInYear(2026), 365);
assert.equal(C.daysInMonth(2024, 2), 29);
assert.equal(C.daysInMonth(2026, 2), 28);
assert.equal(C.dayOfYear(2026, 2, 11), 42);
assert.equal(C.dayOfYear(2024, 2, 29), 60);
assert.equal(C.dayOfYear(2026, 12, 31), 365);

// ---- Julian day anchors, with the half day at midnight exactly representable.
assert.equal(C.julianDay(2000, 1, 1, 12), 2451545.0, 'J2000.0 epoch');
assert.equal(C.julianDay(2000, 1, 1, 0), 2451544.5);
assert.equal(C.julianDay(2026, 2, 11, 0), 2461082.5);
assert.equal(C.julianDay(2026, 2, 11, 12), 2461083.0);
assert.equal(C.julianDay(2024, 2, 29, 12), 2460370.0);
assert.equal(C.julianDay(1950, 1, 1, 12), 2433283.0);
assert.equal(C.julianDay(2050, 12, 31, 12), 2470172.0);
assert.equal(C.julianDay(2024, 3, 1, 12) - C.julianDay(2024, 2, 29, 12), 1, 'leap day precedes 1 March');

// ---- The published extremes and the default day (11 February 2026).
const slow = run('2026-02-11', '12:00');
assert.equal(slow.eotMinutes, -14.22);
assert.equal(slow.eotMinutesText, '-14.22 min');
assert.equal(slow.eotText, '-14 min 13 s');
assert.equal(slow.eotSeconds, -853);
assert.equal(slow.relation, 'behind');
assert.equal(slow.relationText, 'behind mean solar time');
assert.equal(slow.apparentTimeText, '11:45:47');
assert.equal(slow.apparentDayOffset, 0);
assert.equal(slow.apparentDayText, '');
assert.equal(slow.changePerDay, 0, 'the extremum day has no daily change');
assert.equal(slow.changeSeconds, 0);
assert.equal(slow.tendency, 'steady');
assert.equal(slow.dayOfYear, 42);
assert.equal(slow.daysInYear, 365);
assert.equal(slow.meanTimeText, '12:00');
assert.equal(slow.summary, 'On 11 February 2026, apparent solar time runs 14 min 13 s behind mean solar time, so a sundial reads slow. At mean 12:00 the sundial reads 11:45:47.');

const fast = run('2026-11-03', '12:00');
assert.equal(fast.eotMinutes, 16.43);
assert.equal(fast.eotMinutesText, '+16.43 min');
assert.equal(fast.eotText, '+16 min 26 s');
assert.equal(fast.eotSeconds, 986);
assert.equal(fast.relation, 'ahead');
assert.equal(fast.apparentTimeText, '12:16:26');
assert.equal(fast.changeSeconds, 0);
assert.ok(Math.abs(fast.eotMinutes - 16.55) <= 0.25, 'fastest day near the published 16 min 33 s');
assert.ok(Math.abs(slow.eotMinutes + 14.1) <= 0.25, 'slowest day near the published 14 min 6 s');

// ---- The year table lands on the almanac dates: fastest about 3 November,
// slowest about 11 February, zeros near 15 April, 13 June, 1 September and 25 December.
const rows = Array.from(slow.highlights, (row) => plain(row));
assert.equal(rows.length, 6, 'two extremes and four zero crossings');
const labels = rows.map((row) => row.label);
assert.equal(labels.filter((label) => label === 'Fastest day').length, 1);
assert.equal(labels.filter((label) => label === 'Slowest day').length, 1);
assert.equal(labels.filter((label) => label === 'Turns ahead').length, 2);
assert.equal(labels.filter((label) => label === 'Turns behind').length, 2);
for (let i = 1; i < rows.length; i += 1) assert.ok(rows[i - 1].date < rows[i].date, 'rows are chronological');
const dayOf = (date) => Number(date.slice(8, 10));
const fastestRow = rows.find((row) => row.label === 'Fastest day');
const slowestRow = rows.find((row) => row.label === 'Slowest day');
assert.equal(fastestRow.date.slice(0, 7), '2026-11');
assert.ok(dayOf(fastestRow.date) >= 1 && dayOf(fastestRow.date) <= 5, 'fastest near 3 November');
assert.equal(slowestRow.date.slice(0, 7), '2026-02');
assert.ok(dayOf(slowestRow.date) >= 9 && dayOf(slowestRow.date) <= 13, 'slowest near 11 February');
const crossings = rows.filter((row) => row.label !== 'Fastest day' && row.label !== 'Slowest day').map((row) => row.date);
assert.ok(crossings[0] >= '2026-04-13' && crossings[0] <= '2026-04-17', 'first zero near 15 April');
assert.ok(crossings[1] >= '2026-06-11' && crossings[1] <= '2026-06-15', 'second zero near 13 June');
assert.ok(crossings[2] >= '2026-08-31' && crossings[2] <= '2026-09-03', 'third zero near 1 September');
assert.ok(crossings[3] >= '2026-12-23' && crossings[3] <= '2026-12-27', 'fourth zero near 25 December');
assert.equal(rows[0].valueText, '-14.22 min');
assert.equal(fastestRow.valueText, '+16.43 min');
for (const row of rows) {
  const dayResult = run(row.date, '12:00');
  assert.equal(dayResult.eotMinutes, row.eotMinutes, 'table value matches the day at noon: ' + row.date);
  assert.equal(dayResult.eotMinutesText, row.valueText);
}

// ---- A leap year still yields six rows and a 29 February entry.
const leap = run('2024-02-29', '12:00');
assert.equal(leap.dayOfYear, 60);
assert.equal(leap.daysInYear, 366);
assert.equal(leap.eotMinutes, -12.44);
assert.equal(leap.eotText, '-12 min 26 s');
assert.equal(leap.apparentTimeText, '11:47:34');
assert.equal(leap.highlights.length, 6);
assert.ok(leap.highlights.some((row) => row.date.slice(0, 7) === '2024-02'), 'leap year table finds February');

// ---- Zero crossings, midnight wrap, optional time and normalisation.
const turnAhead = run('2026-04-16', '12:00');
assert.equal(turnAhead.eotMinutes, 0.17);
assert.equal(turnAhead.eotText, '+10 s');
assert.equal(turnAhead.eotSeconds, 10);
assert.equal(turnAhead.relation, 'ahead');
assert.equal(turnAhead.apparentTimeText, '12:00:10');
assert.equal(turnAhead.changePerDay, 0.23);
assert.equal(turnAhead.changePerDayText, '+0.23 min/day');
assert.equal(turnAhead.changeSeconds, 14);
assert.equal(turnAhead.tendency, 'gaining');
assert.equal(turnAhead.summary, 'On 16 April 2026, apparent solar time runs 10 s ahead of mean solar time, so a sundial reads fast. At mean 12:00 the sundial reads 12:00:10. The equation is gaining 14 s a day.');

const turnBehind = run('2026-06-13', '12:00');
assert.equal(turnBehind.eotMinutes, -0.12);
assert.equal(turnBehind.eotText, '-7 s');
assert.equal(turnBehind.eotSeconds, -7);
assert.equal(turnBehind.relation, 'behind');
assert.equal(turnBehind.apparentTimeText, '11:59:53');
assert.equal(turnBehind.changePerDay, -0.21);
assert.equal(turnBehind.changeSeconds, -13);
assert.equal(turnBehind.tendency, 'losing');

const midnight = run('2026-02-11', '00:00');
assert.equal(midnight.meanTimeText, '00:00');
assert.equal(midnight.apparentTimeText, '23:45:47');
assert.equal(midnight.apparentDayOffset, -1);
assert.equal(midnight.apparentDayText, 'previous day');
assert.ok(midnight.summary.endsWith('the sundial reads 23:45:47 (previous day). The equation is losing 1 s a day.'));

const late = run('2026-02-11', '23:59');
assert.equal(late.apparentTimeText, '23:44:47');
assert.equal(late.apparentDayOffset, 0);
assert.equal(late.apparentDayText, '');
assert.equal(late.changeSeconds, 1);

const blank = run('2026-01-01', '');
assert.equal(blank.meanTimeText, '12:00', 'a blank time falls back to noon');
assert.equal(blank.eotMinutes, -3.59);
assert.equal(blank.eotText, '-3 min 35 s');
assert.equal(blank.apparentTimeText, '11:56:25');
assert.equal(blank.changePerDay, -0.47);

const padded = run(' 2026-02-11 ', ' 9:30 ');
assert.equal(padded.date, '2026-02-11');
assert.equal(padded.meanTimeText, '09:30');
assert.equal(padded.eotMinutes, -14.22);
assert.equal(padded.apparentTimeText, '09:15:47');
const singleDigit = run('2026-02-11', '0:00');
assert.equal(singleDigit.meanTimeText, '00:00');
assert.equal(singleDigit.apparentDayOffset, -1);

const startRange = run('1950-01-01', '12:00');
assert.equal(startRange.eotMinutes, -3.51);
assert.equal(startRange.eotText, '-3 min 31 s');
assert.equal(startRange.apparentTimeText, '11:56:29');
const endRange = run('2050-12-31', '12:00');
assert.equal(endRange.eotMinutes, -3.03);
assert.equal(endRange.eotText, '-3 min 02 s');
assert.equal(endRange.apparentTimeText, '11:56:58');

// ---- Rounding helpers and text shapes.
assert.equal(C.round2(0.005), 0.01);
assert.equal(C.round2(-0.005), -0.01);
assert.equal(C.round2(16.425), 16.43);
assert.equal(C.round2(-14.221), -14.22);
assert.equal(C.round2(0.004), 0);
assert.equal(C.minuteText(-14.221), '-14.22 min');
assert.equal(C.minuteText(0), '0.00 min');
assert.equal(C.minuteText(0.004), '0.00 min');

// ---- An independent model: NOAA's fractional-year series (solareqns.PDF).
function noaaEqtime(year, month, day, hour) {
  const startMs = Date.UTC(year, 0, 1);
  const dayNumber = Math.round((Date.UTC(year, month - 1, day) - startMs) / 86400000) + 1;
  const days = (year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)) ? 366 : 365;
  const gamma = 2 * Math.PI / days * (dayNumber - 1 + (hour - 12) / 24);
  return 229.18 * (0.000075 + 0.001868 * Math.cos(gamma) - 0.032077 * Math.sin(gamma)
    - 0.014615 * Math.cos(2 * gamma) - 0.040849 * Math.sin(2 * gamma));
}

// ---- Seeded sweep across the whole supported range.
let seed = 20261220;
const next = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const pad2 = (value) => (value < 10 ? '0' : '') + value;
let worstNoaa = 0;
let checked = 0;
for (let i = 0; i < 500; i += 1) {
  const year = 1950 + Math.floor(next() * 101);
  const month = 1 + Math.floor(next() * 12);
  const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const day = 1 + Math.floor(next() * maxDay);
  const hour = Math.floor(next() * 24);
  const minute = Math.floor(next() * 60);
  const time = pad2(hour) + ':' + pad2(minute);
  const date = year + '-' + pad2(month) + '-' + pad2(day);
  const label = 'sweep ' + date + ' ' + time;
  const result = run(date, time);

  assert.equal(result.date, date, label + ' date echoed');
  assert.equal(result.dayOfYear, C.dayOfYear(year, month, day), label + ' day of year');
  assert.equal(result.daysInYear, C.daysInYear(year), label + ' year length');
  assert.ok(Number.isFinite(result.eotMinutes) && Math.abs(result.eotMinutes) <= 17, label + ' bound');
  assert.ok(Number.isFinite(result.changePerDay) && Math.abs(result.changePerDay) <= 0.6, label + ' slope bound');
  assert.ok(result.highlights.length === 6, label + ' six key dates');
  assert.match(result.eotMinutesText, /^[+-]?\d+\.\d\d min$/, label + ' minutes text');
  assert.match(result.eotText, /^(?:[+-]\d+ min \d\d s|[+-]\d+ s|0 s)$/, label + ' seconds text');
  assert.match(result.apparentTimeText, /^\d\d:\d\d:\d\d$/, label + ' apparent clock shape');
  assert.match(result.summary, /^On \d{1,2} [A-Z][a-z]+ \d{4}, /, label + ' summary opens with the long date');

  // The seconds text is derived from the rounded minutes value.
  assert.equal(result.eotSeconds, Math.round(result.eotMinutes * 60), label + ' seconds from rounded minutes');
  assert.ok(Math.abs(result.eotMinutes * 60 - result.eotSeconds) <= 0.5, label + ' rounding within half a second');
  const expectedRelation = result.eotSeconds > 0 ? 'ahead' : (result.eotSeconds < 0 ? 'behind' : 'even');
  assert.equal(result.relation, expectedRelation, label + ' relation sign');

  // apparent = mean + equation of time, wrapped past midnight.
  const meanSeconds = hour * 3600 + minute * 60;
  const totalSeconds = Math.round((hour * 60 + minute + result.eotMinutes) * 60);
  assert.equal(result.apparentDayOffset, Math.floor(totalSeconds / 86400), label + ' day offset');
  const wrapped = ((totalSeconds % 86400) + 86400) % 86400;
  const expectedClock = pad2(Math.floor(wrapped / 3600)) + ':' + pad2(Math.floor((wrapped % 3600) / 60)) + ':' + pad2(wrapped % 60);
  assert.equal(result.apparentTimeText, expectedClock, label + ' apparent clock');
  assert.ok(Math.abs(meanSeconds - totalSeconds) > 0, label + ' sanity');

  // NOAA's independent fractional-year series agrees within a minute.
  const noaa = noaaEqtime(year, month, day, hour + minute / 60);
  const diff = Math.abs(result.eotMinutes - noaa);
  if (diff > worstNoaa) worstNoaa = diff;
  assert.ok(diff <= 1.0, label + ' agrees with NOAA within 1 min: ' + diff + ' (ours ' + result.eotMinutes + ', NOAA ' + noaa + ')');

  // Determinism and highlight self-consistency.
  assert.deepEqual(run(date, time), result, label + ' deterministic');
  if (i % 25 === 0) {
    for (const row of result.highlights) {
      assert.equal(run(row.date, '12:00').eotMinutes, row.eotMinutes, label + ' highlight matches its day: ' + row.date);
    }
    checked += 1;
  }
}
assert.ok(worstNoaa < 1.0, 'the NOAA cross-check stayed inside a minute: ' + worstNoaa);
assert.ok(checked >= 15, 'sampled highlight checks ran');

// ---- Every refusal names the field.
const refusals = [
  ['', '12:00', 'Enter a date.'],
  ['2026-2-11', '12:00', 'Enter the date as YYYY-MM-DD, for example 2026-02-11.'],
  ['2026-02-30', '12:00', 'That date does not exist: 2026-02-30.'],
  ['2026-13-01', '12:00', 'That date does not exist: 2026-13-01.'],
  ['2026-02-29', '12:00', 'That date does not exist: 2026-02-29.'],
  ['1949-12-31', '12:00', 'The solar-position formula covers the years 1950 to 2050.'],
  ['2051-01-01', '12:00', 'The solar-position formula covers the years 1950 to 2050.'],
  ['2026-02-11', '24:00', 'A 24-hour time runs from 00:00 to 23:59.'],
  ['2026-02-11', '12:60', 'A 24-hour time runs from 00:00 to 23:59.'],
  ['2026-02-11', 'noon', 'Enter the mean solar time as HH:MM (24-hour), or leave it blank.'],
];
for (const [date, time, message] of refusals) {
  assert.equal(failure(date, time), message, 'refusal for ' + JSON.stringify(date) + ' ' + JSON.stringify(time));
}

// ---- Catalog record and replay.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Equation of Time Calculator');
assert.equal(record.category, 'Time');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.equal(record.icon, '\u{1F570}\uFE0F');
assert.ok(record.description.length > 120, 'description is descriptive');
assert.ok(record.guidance.length > 200 && record.guidance.length < 520, 'guidance stays compact');
assert.ok(record.method.length > 1200, 'method documented');
for (const token of ['280.460', '0.9856474', '1.915', '23.439', '0.0057183', '1950']) {
  assert.ok(record.method.includes(token), 'method states ' + token);
}
assert.equal(record.sources.length, 4, 'four references');
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url)), 'sources carry https URLs');
assert.ok(record.sources.some((source) => /en\.wikipedia\.org\/wiki\/Equation_of_time/.test(source.url)), 'definition cited');
assert.ok(record.sources.some((source) => /en\.wikipedia\.org\/wiki\/Position_of_the_Sun/.test(source.url)), 'solar coordinates cited');
assert.ok(record.sources.some((source) => /gml\.noaa\.gov\/grad\/solcalc\/solareqns\.PDF/.test(source.url)), 'NOAA equations cited');
assert.ok(record.sources.some((source) => /gml\.noaa\.gov\/grad\/solcalc\/$/.test(source.url)), 'NOAA calculator cited');
assert.equal(record.testCases.length, 28, 'catalog case count');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'golden').length, 12, 'golden cases');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'boundary').length, 6, 'boundary cases');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'validation').length, 10, 'validation cases');
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input.date, testCase.input.time), testCase.expectedError, testCase.name);
    continue;
  }
  const result = run(testCase.input.date, testCase.input.time);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (typeof expected === 'number') {
      assert.ok(Math.abs(result[key] - expected) <= Math.abs(expected) * 1e-9 + 1e-300,
        testCase.name + ' ' + key + ': ' + result[key] + ' vs ' + expected);
    } else {
      assert.deepEqual(plain(result[key]), expected, testCase.name + ' ' + key);
    }
  }
}

// ---- The new record's slug, name and aliases must not collide with any other record.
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
for (const tag of ['time', 'sundial', 'solar-time', 'equation-of-time', 'astronomy']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const blob = [tool.slug, tool.name].concat(tool.aliases || []).join(' | ');
  assert.ok(!/equation[- ]of[- ]time|analemma|\beot\b/i.test(blob), 'no other tool claims the equation of time: ' + tool.slug);
}
assert.equal(catalog.tools.filter((tool) => tool.category === 'Time').length, 82, 'Time count');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 8, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
assert.equal(new Set(markupIds).size, markupIds.size, 'no duplicate ids');
for (const id of ['date', 'time']) {
  assert.ok(new RegExp('<label for="' + id + '">').test(html), 'the ' + id + ' field has a visible label');
}
assert.ok(/<input id="date" type="text" inputmode="numeric"[^>]*value="2026-02-11"/.test(html), 'date input prefilled with the default');
assert.ok(/<input id="time" type="text" inputmode="numeric"[^>]*value="12:00"/.test(html), 'time input prefilled with the default');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(html.includes('aria-labelledby="key-title"'), 'the table is labelled by its own title');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/var\(--on-accent/.test(html), 'accent text colour comes from the theme');
assert.ok(/inputmode="numeric"/.test(html), 'a numeric keyboard is offered on touch');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(/\son[a-z]+\s*=/i.test(html) === false, 'no inline event handlers');

console.log('equation of time calculator: published extremes and zero dates, NOAA cross-check within '
  + worstNoaa.toFixed(3) + ' min over 500 seeded cases, 28 catalog cases and the page contract pass');
