/* Mars time: the NASA GISS Mars24 worked examples, the Wikipedia MSD example,
   the published equations and offsets, the Wikipedia alternate MSD formula as
   an independent model, longitude periodicity, a seeded sweep, catalog replay
   and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'mars-time-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* mars-time-core:start */';
const endMarker = '/* mars-time-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|fetch\s*\(/.test(core), 'the core stays free of DOM and network access');
const C = vm.runInThisContext('(function () {\n' + core + '\nreturn MarsTimeCore;\n})()');

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (date, time, lon) => plain(C.calculate(date, time, lon));
const failure = (date, time, lon) => {
  try { run(date, time, lon); } catch (error) { return error.message; }
  return null;
};
const pad2 = (value) => (value < 10 ? '0' : '') + value;
const circularHourDiff = (a, b) => {
  const diff = Math.abs(a - b) % 24;
  return Math.min(diff, 24 - diff);
};
const circularDegreeDiff = (a, b) => {
  const diff = Math.abs(a - b) % 360;
  return Math.min(diff, 360 - diff);
};

// ---- Constants, defaults and calendar helpers.
assert.equal(C.MIN_YEAR, 1972);
assert.equal(C.MAX_YEAR, 2100);
assert.equal(C.DEFAULT_DATE, '2000-01-06');
assert.equal(C.DEFAULT_TIME, '00:00:00');
assert.equal(C.DEFAULT_LONGITUDE, '0');
assert.equal(C.isLeapYear(2024), true);
assert.equal(C.isLeapYear(2000), true, 'a 400-year leap rule');
assert.equal(C.isLeapYear(2100), false, 'a century that is not a leap year');
assert.equal(C.isLeapYear(1972), true);
assert.equal(C.daysInMonth(2024, 2), 29);
assert.equal(C.daysInMonth(2100, 2), 28);
assert.equal(C.julianDay(2000, 1, 1, 12), 2451545.0, 'J2000.0 epoch');
assert.equal(C.julianDay(2000, 1, 6, 0), 2451549.5, 'the Mars24 benchmark midnight');
assert.equal(C.julianDay(2004, 1, 3, 13 + 46 / 60 + 31 / 3600), 2453008.0739699076);
assert.equal(C.julianDay(1972, 1, 1, 0), 2441317.5);

// ---- NASA Mars24 worked example 1: 2000-01-06 00:00:00 UTC, 0W.
const benchmark = run('2000-01-06', '00:00:00', '0');
assert.equal(benchmark.date, '2000-01-06');
assert.equal(benchmark.time, '00:00:00');
assert.equal(benchmark.utcText, '2000-01-06 00:00:00');
assert.equal(benchmark.longDate, '6 January 2000');
assert.equal(benchmark.longitude, 0);
assert.equal(benchmark.longitudeText, '0');
assert.equal(benchmark.unixSeconds, 947116800);
assert.equal(benchmark.julianDateTT, 2451549.50074);
assert.equal(benchmark.ttMinusUtcSeconds, 64.184);
assert.equal(benchmark.ttMinusUtcText, '64.184 s');
assert.equal(benchmark.msd, 44795.99976);
assert.equal(benchmark.msdText, '44795.99976');
assert.equal(benchmark.mstHours, 23.99425);
assert.equal(benchmark.mstText, '23:59:39', 'published MST 23:59:39');
assert.equal(benchmark.lmstHours, 23.99425);
assert.equal(benchmark.lmstText, '23:59:39', 'published LMST 23:59:39');
assert.equal(benchmark.ltstHours, 23.6484);
assert.equal(benchmark.ltstText, '23:38:54', 'published LTST 23:38:54');
assert.equal(benchmark.eotDegrees, -5.1877);
assert.equal(benchmark.eotDegreesText, '-5.1877\u00b0');
assert.equal(benchmark.eotClockText, '-00:20:45', 'published EOT -5.18774 deg = -00:20:45');
assert.equal(benchmark.lsDegrees, 277.19);
assert.equal(benchmark.lsText, '277.19\u00b0');
assert.equal(benchmark.season, 'northern winter');
assert.equal(benchmark.subsolarLongitude, 174.73);
assert.equal(benchmark.subsolarText, '174.73\u00b0');
assert.equal(benchmark.summary,
  'At 6 January 2000 00:00:00 UTC, the Mars Sol Date is 44795.99976. At 0\u00b0W the local true solar time is 23:38:54, the Sun is overhead at 174.73\u00b0W, and the season is northern winter (Ls 277.19\u00b0).');
assert.ok(Math.abs(benchmark.msd - 44796.0) <= 0.001, 'mean midnight at the prime meridian within a sol-second range');
assert.ok(Math.abs(benchmark.ltstHours * 3600 - 23 * 3600 - 38 * 60 - 54) < 2, 'LTST seconds agree with the displayed clock');
assert.ok(Math.abs(benchmark.eotDegrees - -5.18774) < 1e-4, 'published EOT -5.18774 deg');

// ---- NASA Mars24 worked example 2: Spirit landing target, 2004-01-03 13:46:31 UTC at 184.702W.
const spirit = run('2004-01-03', '13:46:31', '184.702');
assert.equal(spirit.unixSeconds, 1073137591);
assert.equal(spirit.julianDateTT, 2453008.07471);
assert.equal(spirit.ttMinusUtcSeconds, 64.184);
assert.equal(spirit.msd, 46215.54856);
assert.equal(spirit.msdText, '46215.54856');
assert.equal(spirit.mstHours, 13.16537);
assert.equal(spirit.mstText, '13:09:55', 'published MST 13:09:55');
assert.equal(spirit.lmstHours, 0.8519);
assert.equal(spirit.lmstText, '00:51:07', 'published LMST 00:51:07');
assert.equal(spirit.ltstHours, 0.0002);
assert.equal(spirit.ltstText, '00:00:01', 'nearest-second rounding of the published midnight LTST');
assert.ok(circularHourDiff(spirit.ltstHours, 0) * 3600 <= 1.5, 'LTST lands within a second of local true midnight');
assert.equal(spirit.eotDegrees, -12.7755);
assert.equal(spirit.eotDegreesText, '-12.7755\u00b0');
assert.equal(spirit.eotClockText, '-00:51:06', 'published EOT -12.77553 deg = -00:51:06');
assert.ok(Math.abs(spirit.eotDegrees - -12.77553) < 1e-4);
assert.equal(spirit.lsDegrees, 327.32);
assert.equal(spirit.lsText, '327.32\u00b0');
assert.equal(spirit.season, 'northern winter');
assert.equal(spirit.subsolarLongitude, 4.71);
assert.equal(spirit.subsolarText, '4.71\u00b0');
assert.ok(Math.abs(spirit.lsDegrees - 327.32416) < 0.01, 'published Ls 327.32416 deg');
assert.ok(Math.abs(spirit.subsolarLongitude - 4.705) < 0.01, 'published subsolar longitude 4.705 deg');

// ---- Wikipedia "Timekeeping on Mars" example: 1 October 2026 14:43:06 UTC.
const wiki = run('2026-10-01', '14:43:06', '0');
assert.equal(wiki.julianDateTT, 2461315.11406, 'published JD TT 2461315.11406');
assert.equal(wiki.msd, 54300.32722, 'published MSD 54300.32722');
assert.equal(wiki.mstText, '07:51:12', 'published MTC 07:51:12');
assert.equal(wiki.ttMinusUtcSeconds, 69.184);
assert.equal(wiki.lsDegrees, 0.63);
assert.equal(wiki.season, 'northern spring');

// ---- Longitude is a pure hour offset: 15 degrees is one hour, and 360 wraps to 0.
for (const [lonText, shift] of [['90', 6], ['180', 12], ['270', 18]]) {
  const shifted = run('2000-01-06', '00:00:00', lonText);
  assert.equal(shifted.msd, benchmark.msd, 'MSD does not depend on longitude at 15 degree steps');
  assert.equal(shifted.mstText, benchmark.mstText, 'MST does not depend on longitude');
  assert.equal(shifted.eotDegrees, benchmark.eotDegrees, 'EOT does not depend on longitude');
  assert.equal(shifted.lsDegrees, benchmark.lsDegrees, 'Ls does not depend on longitude');
  assert.equal(shifted.subsolarLongitude, benchmark.subsolarLongitude, 'subsolar longitude does not depend on longitude');
  assert.ok(circularHourDiff(shifted.lmstHours, 23.99425 - shift) < 1e-4, lonText + 'W shifts LMST by ' + shift + ' hours');
  assert.ok(circularHourDiff(shifted.ltstHours, 23.6484 - shift) < 1e-4, lonText + 'W shifts LTST by ' + shift + ' hours');
}
const wrap360 = run('2000-01-06', '00:00:00', '360');
assert.equal(wrap360.longitude, 360);
assert.equal(wrap360.longitudeText, '360');
assert.equal(wrap360.lmstText, benchmark.lmstText, '360W is the same meridian as 0W');
assert.equal(wrap360.ltstText, benchmark.ltstText);
const paddedLon = run('2000-01-06', '00:00:00', ' 180.0000 ');
assert.equal(paddedLon.longitude, 180);
assert.equal(paddedLon.longitudeText, '180');
assert.equal(paddedLon.lmstText, '11:59:39');

// ---- Seasons from Ls, and every quadrant reached by a real date.
assert.equal(C.seasonFor(0), 'northern spring');
assert.equal(C.seasonFor(89.99), 'northern spring');
assert.equal(C.seasonFor(90), 'northern summer');
assert.equal(C.seasonFor(179.99), 'northern summer');
assert.equal(C.seasonFor(180), 'northern autumn');
assert.equal(C.seasonFor(269.99), 'northern autumn');
assert.equal(C.seasonFor(270), 'northern winter');
assert.equal(C.seasonFor(359.99), 'northern winter');
const summer = run('2025-11-01', '12:00:00', '0');
assert.equal(summer.lsDegrees, 164.59);
assert.equal(summer.season, 'northern summer');
const autumn = run('2024-02-29', '12:00:00', '0');
assert.equal(autumn.lsDegrees, 208.09);
assert.equal(autumn.season, 'northern autumn');
assert.equal(autumn.date, '2024-02-29');
assert.equal(autumn.msd, 53380.50113);
assert.equal(autumn.eotDegreesText, '+9.2522\u00b0');
assert.equal(autumn.eotClockText, '+00:37:01');
assert.equal(run('2026-12-21', '00:58:00', '0').season, 'northern spring');

// ---- Leap-second table steps and TT - UTC.
assert.equal(C.offsetAt(63072000), 10, '1972-01-01 offset');
assert.equal(C.offsetAt(63071999), 10, 'pre-1972 lookups clamp to the first row');
assert.equal(C.offsetAt(78796799), 10, 'one second before 1972-07-01');
assert.equal(C.offsetAt(78796800), 11, '1972-07-01 offset');
assert.equal(C.offsetAt(1483228799), 36, 'one second before 2017-01-01');
assert.equal(C.offsetAt(1483228800), 37, '2017-01-01 offset');
assert.equal(C.offsetAt(4133980799), 37, 'no leap second is assumed after 2016');
assert.equal(C.ttMinusUtcSeconds(63072000), 42.184);
assert.equal(C.ttMinusUtcSeconds(1483228799), 68.184);
assert.equal(C.ttMinusUtcSeconds(1483228800), 69.184);
const beforeLeap = run('2016-12-31', '23:59:59', '0');
const afterLeap = run('2017-01-01', '00:00:00', '0');
assert.equal(beforeLeap.ttMinusUtcSeconds, 68.184);
assert.equal(afterLeap.ttMinusUtcSeconds, 69.184);
assert.equal(beforeLeap.msd, 50834.98065);
assert.equal(afterLeap.msd, 50834.98067);
assert.equal(run('1972-01-01', '00:00:00', '0').ttMinusUtcSeconds, 42.184);
assert.equal(run('2000-01-01', '00:00:00', '0').ttMinusUtcSeconds, 64.184);
assert.equal(run('1998-12-31', '23:59:59', '0').ttMinusUtcSeconds, 63.184);
assert.equal(run('1999-01-01', '00:00:00', '0').ttMinusUtcSeconds, 64.184);

// ---- Rounding and clock helpers.
assert.equal(C.roundTo(4.7050009, 2), 4.71);
assert.equal(C.roundTo(-5.1877459, 4), -5.1877);
assert.equal(C.roundTo(0.000004, 5), 0);
assert.equal(C.roundTo(2.5, 0), 3);
assert.equal(C.timeText(23.99425), '23:59:39');
assert.equal(C.timeText(0.8519), '00:51:07');
assert.equal(C.timeText(0.0002), '00:00:01');
assert.equal(C.timeText(23.9999999), '00:00:00', 'a rounded 24th hour wraps to midnight');
assert.equal(C.signedClock(-1245.06), '-00:20:45');
assert.equal(C.signedClock(-3066.13), '-00:51:06');
assert.equal(C.signedClock(2221.2), '+00:37:01');
assert.equal(C.signedClock(0), '00:00:00');
assert.equal(C.signedClock(-0.4), '00:00:00');

// ---- Optional seconds, padding and normalisation.
const noSeconds = run('2004-01-03', '13:46', '184.702');
assert.equal(noSeconds.time, '13:46:00');
assert.equal(noSeconds.utcText, '2004-01-03 13:46:00');
assert.equal(noSeconds.msd, 46215.54821);
assert.equal(noSeconds.mstText, '13:09:25');
assert.equal(noSeconds.ltstText, '23:59:31');
const singleHour = run('2004-01-03', '9:05:00', '184.702');
assert.equal(singleHour.time, '09:05:00');
assert.equal(singleHour.msd, 46215.35829);
assert.equal(singleHour.lmstText, '20:17:08');
const padded = run(' 2000-01-06 ', ' 0:00:00 ', ' 0 ');
assert.equal(padded.date, '2000-01-06');
assert.equal(padded.time, '00:00:00');
assert.equal(padded.longitudeText, '0');
assert.equal(padded.msd, benchmark.msd);
const fourDecimals = run('2088-07-04', '12:34:56', '123.4567');
assert.equal(fourDecimals.longitudeText, '123.4567');
assert.equal(fourDecimals.msd, 76253.71219);
assert.equal(fourDecimals.ltstText, '08:12:06');

// ---- Independent model: Wikipedia's alternate MSD formula in JD_UTC and TAI - UTC.
function wikiMsd(date, time, lon) {
  const result = run(date, time, lon);
  const jdut = C.julianDay(result.date.slice(0, 4) * 1, result.date.slice(5, 7) * 1, result.date.slice(8, 10) * 1,
    result.time.slice(0, 2) * 1 + result.time.slice(3, 5) / 60 + result.time.slice(6, 8) / 3600);
  const tai = C.offsetAt(result.unixSeconds);
  return (jdut + tai / 86400 - 2405522.0025054) / 1.0274912517;
}
for (const [date, time, lon] of [['2000-01-06', '00:00:00', '0'], ['2004-01-03', '13:46:31', '184.702'],
  ['2026-10-01', '14:43:06', '0'], ['2024-02-29', '12:00:00', '0'], ['2088-07-04', '12:34:56', '123.4567']]) {
  const result = run(date, time, lon);
  const alt = wikiMsd(date, time, lon);
  assert.ok(Math.abs(alt - result.msd) <= 2e-5, 'Wikipedia MSD formula agrees: ' + date + ' ' + alt + ' vs ' + result.msd);
}

// ---- Seeded sweep across the whole supported range.
let seed = 20261221;
const next = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
let worstAlt = 0;
let checked = 0;
for (let i = 0; i < 400; i += 1) {
  const year = 1972 + Math.floor(next() * 129);
  const month = 1 + Math.floor(next() * 12);
  const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const day = 1 + Math.floor(next() * maxDay);
  const hour = Math.floor(next() * 24);
  const minute = Math.floor(next() * 60);
  const second = Math.floor(next() * 60);
  const lon = Math.round(next() * 360 * 10000) / 10000;
  const date = year + '-' + pad2(month) + '-' + pad2(day);
  const time = pad2(hour) + ':' + pad2(minute) + ':' + pad2(second);
  const lonText = String(lon);
  const label = 'sweep ' + date + ' ' + time + ' ' + lonText;
  const result = run(date, time, lonText);

  assert.equal(result.date, date, label + ' date echoed');
  assert.equal(result.time, time, label + ' time echoed');
  assert.equal(result.longitudeText, lonText, label + ' longitude echoed');
  assert.match(result.msdText, /^\d+\.\d{5}$/, label + ' MSD text');
  assert.match(result.mstText, /^\d\d:\d\d:\d\d$/, label + ' MST clock');
  assert.match(result.lmstText, /^\d\d:\d\d:\d\d$/, label + ' LMST clock');
  assert.match(result.ltstText, /^\d\d:\d\d:\d\d$/, label + ' LTST clock');
  assert.match(result.eotDegreesText, /^[+-]?\d+\.\d{4}\u00b0$/, label + ' EOT degrees text');
  assert.match(result.eotClockText, /^[+-]?\d\d:\d\d:\d\d$/, label + ' EOT clock text');
  assert.match(result.lsText, /^\d+\.\d\d\u00b0$/, label + ' Ls text');
  assert.match(result.subsolarText, /^\d+\.\d\d\u00b0$/, label + ' subsolar text');
  assert.ok(result.mstHours >= 0 && result.mstHours < 24, label + ' MST range');
  assert.ok(result.lmstHours >= 0 && result.lmstHours < 24, label + ' LMST range');
  assert.ok(result.ltstHours >= 0 && result.ltstHours < 24, label + ' LTST range');
  assert.ok(result.lsDegrees >= 0 && result.lsDegrees < 360, label + ' Ls range');
  assert.ok(result.subsolarLongitude >= 0 && result.subsolarLongitude < 360, label + ' subsolar range');
  assert.ok(Math.abs(result.eotDegrees) <= 30, label + ' EOT bound');
  assert.equal(result.season, C.seasonFor(result.lsDegrees), label + ' season matches Ls');
  assert.ok(Math.abs(result.ttMinusUtcSeconds - (C.offsetAt(result.unixSeconds) + 32.184)) <= 1e-6, label + ' TT - UTC');

  // Internal consistency: MST is the fractional part of MSD; LMST and LTST shift with longitude and EOT.
  assert.ok(circularHourDiff(result.mstHours, (24 * result.msd) % 24) <= 2e-4, label + ' MST from MSD');
  assert.ok(circularHourDiff(result.lmstHours, result.mstHours - result.longitude / 15) <= 2e-4, label + ' LMST from MST');
  assert.ok(circularHourDiff(result.ltstHours, result.mstHours - result.longitude / 15 + result.eotDegrees / 15) <= 2e-4,
    label + ' LTST from LMST and EOT');
  assert.ok(circularDegreeDiff(result.subsolarLongitude, 15 * result.mstHours + result.eotDegrees + 180) <= 0.05,
    label + ' subsolar from MST and EOT');

  // Independent Wikipedia formula.
  const alt = wikiMsd(date, time, lonText);
  const diff = Math.abs(alt - result.msd);
  if (diff > worstAlt) worstAlt = diff;
  assert.ok(diff <= 2e-5, label + ' Wikipedia MSD formula: ' + diff);

  // Determinism, and a +15 degree longitude probe on sampled cases.
  assert.deepEqual(run(date, time, lonText), result, label + ' deterministic');
  if (i % 20 === 0 && lon <= 345) {
    const shifted = run(date, time, String(Math.round((lon + 15) * 10000) / 10000));
    assert.ok(circularHourDiff(shifted.lmstHours, result.lmstHours - 1) <= 3e-4, label + ' +15W shifts LMST one hour back');
    assert.ok(circularHourDiff(shifted.ltstHours, result.ltstHours - 1) <= 3e-4, label + ' +15W shifts LTST one hour back');
    assert.equal(shifted.eotDegrees, result.eotDegrees, label + ' EOT unchanged by longitude');
    checked += 1;
  }
}
assert.ok(worstAlt <= 2e-5, 'the Wikipedia MSD formula stayed aligned: ' + worstAlt);
assert.ok(checked >= 15, 'sampled longitude shifts ran');

// ---- One extra second advances MSD by the published sol length.
const oneSecond = run('2004-01-03', '13:46:32', '184.702');
assert.ok(Math.abs((oneSecond.msd - spirit.msd) - 1 / (86400 * 1.0274912517)) <= 2e-6,
  'a second advances MSD by 1 / (86400 * 1.0274912517)');

// ---- Every refusal names the field.
const refusals = [
  ['', '00:00:00', '0', 'Enter an Earth date.'],
  ['2000-1-6', '00:00:00', '0', 'Enter the date as YYYY-MM-DD, for example 2000-01-06.'],
  ['2000-02-30', '00:00:00', '0', 'That date does not exist: 2000-02-30.'],
  ['2100-02-29', '00:00:00', '0', 'That date does not exist: 2100-02-29.'],
  ['1971-12-31', '00:00:00', '0', 'The calculator covers Earth dates from 1972-01-01 to 2100-12-31.'],
  ['2101-01-01', '00:00:00', '0', 'The calculator covers Earth dates from 1972-01-01 to 2100-12-31.'],
  ['2000-01-06', '', '0', 'Enter the UTC time as HH:MM or HH:MM:SS, for example 13:46:31.'],
  ['2000-01-06', 'noon', '0', 'Enter the UTC time as HH:MM or HH:MM:SS, for example 13:46:31.'],
  ['2000-01-06', '25:00', '0', 'A 24-hour time runs from 00:00:00 to 23:59:59.'],
  ['2000-01-06', '12:60', '0', 'A 24-hour time runs from 00:00:00 to 23:59:59.'],
  ['2000-01-06', '12:00:60', '0', 'A 24-hour time runs from 00:00:00 to 23:59:59.'],
  ['2000-01-06', '00:00:00', '', 'Enter a Mars west longitude in degrees, or 0 for the prime meridian.'],
  ['2000-01-06', '00:00:00', 'abc', 'Enter the longitude as degrees west with up to four decimals, for example 184.702.'],
  ['2000-01-06', '00:00:00', '184.70205', 'Enter the longitude as degrees west with up to four decimals, for example 184.702.'],
  ['2000-01-06', '00:00:00', '-5', 'Mars west longitude runs from 0 to 360 degrees.'],
  ['2000-01-06', '00:00:00', '360.5', 'Mars west longitude runs from 0 to 360 degrees.'],
];
for (const [date, time, lon, message] of refusals) {
  assert.equal(failure(date, time, lon), message,
    'refusal for ' + JSON.stringify(date) + ' ' + JSON.stringify(time) + ' ' + JSON.stringify(lon));
}

// ---- Catalog record and replay.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.length, 3140, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, 2878, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Mars Time Calculator');
assert.equal(record.category, 'Time');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.equal(record.icon, '\u{1FA90}');
assert.ok(record.description.length > 120, 'description is descriptive');
assert.ok(record.guidance.length > 200 && record.guidance.length < 520, 'guidance stays compact');
assert.ok(record.method.length > 1200, 'method documented');
for (const token of ['19.3871', '0.52402073', '270.3871', '0.524038496', '1.0274912517', '44796', '0.0009626',
  '32.184', '2.861', '0.985626', '1972', '2100']) {
  assert.ok(record.method.includes(token), 'method states ' + token);
}
assert.equal(record.sources.length, 2, 'two references');
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url)), 'sources carry https URLs');
assert.ok(record.sources.some((source) => /www\.giss\.nasa\.gov\/tools\/mars24\/help\/algorithm\.html/.test(source.url)),
  'NASA Mars24 algorithm cited');
assert.ok(record.sources.some((source) => /en\.wikipedia\.org\/wiki\/Timekeeping_on_Mars/.test(source.url)),
  'Wikipedia timekeeping cited');
assert.equal(record.testCases.length, 30, 'catalog case count');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'golden').length, 10, 'golden cases');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'boundary').length, 6, 'boundary cases');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'validation').length, 14, 'validation cases');
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input.date, testCase.input.time, testCase.input.longitude),
      testCase.expectedError, testCase.name);
    continue;
  }
  const result = run(testCase.input.date, testCase.input.time, testCase.input.longitude);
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
for (const tag of ['time', 'mars', 'mars-time', 'msd', 'solar-time', 'astronomy']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const blob = [tool.slug, tool.name].concat(tool.aliases || []).join(' | ');
  assert.ok(!/mars[- ]time|mars sol|martian time|airy mean time|\bmsd\b|\blmst\b|\bltst\b|mars24/i.test(blob),
    'no other tool claims Mars time: ' + tool.slug);
}
assert.equal(catalog.tools.filter((tool) => tool.category === 'Time').length, 83, 'Time count');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 7, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
assert.equal(new Set(markupIds).size, markupIds.size, 'no duplicate ids');
for (const id of ['date', 'time', 'longitude']) {
  assert.ok(new RegExp('<label for="' + id + '">').test(html), 'the ' + id + ' field has a visible label');
}
assert.ok(/<input id="date" type="text" inputmode="numeric"[^>]*value="2000-01-06"/.test(html), 'date input prefilled with the default');
assert.ok(/<input id="time" type="text" inputmode="numeric"[^>]*value="00:00:00"/.test(html), 'time input prefilled with the default');
assert.ok(/<input id="longitude" type="text" inputmode="decimal"[^>]*value="0"/.test(html), 'longitude input prefilled with the default');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/var\(--on-accent/.test(html), 'accent text colour comes from the theme');
assert.ok(/inputmode="numeric"/.test(html) && /inputmode="decimal"/.test(html), 'numeric keyboards are offered on touch');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(/\son[a-z]+\s*=/i.test(html) === false, 'no inline event handlers');

console.log('mars time calculator: NASA Mars24 and Wikipedia worked examples, Wikipedia MSD cross-check within '
  + worstAlt.toExponential(2) + ' sol over 400 seeded cases, 30 catalog cases and the page contract pass');
