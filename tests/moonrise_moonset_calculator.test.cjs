/* Moonrise and moonset calculator: check the lunar model against published
   almanac events, replay the catalog cases, exercise every day state, and pin
   the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'moonrise-moonset-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* moonrise-core:start */');
const end = html.indexOf('/* moonrise-core:end */');
assert.ok(start > -1 && end > start, 'core markers missing');
const coreText = html.slice(start, html.indexOf('*/', end) + 2);
vm.runInThisContext(coreText + '\n;globalThis.__moonCore = MoonriseCore;');
const M = globalThis.__moonCore;

const DEFAULTS = { lat: '40.7128', lon: '-74.0060', offset: '-5' };
const input = (over) => Object.assign({ date: '2026-11-28' }, DEFAULTS, over || {});
const run = (over) => M.compute(input(over));
const failure = (over) => {
  try { run(over); return null; } catch (error) { return error.message; }
};
const minutes = (text) => {
  const [hours, mins] = text.split(':').map(Number);
  return hours * 60 + mins;
};
const near = (actual, expected, label, tolerance) => {
  const slack = (tolerance || 1e-9) * Math.abs(expected) + 1e-12;
  assert.ok(Math.abs(actual - expected) <= slack, `${label}: ${actual} != ${expected}`);
};

assert.equal(M.HORIZON, 0.125, 'the disc centre threshold');
assert.deepEqual(M.DEFAULTS, DEFAULTS, 'shipped defaults');
assert.equal(M.MIN_YEAR, 1900, 'earliest year');
assert.equal(M.MAX_YEAR, 2100, 'latest year');
assert.equal(M.PRESETS.length, 4, 'four presets');
assert.deepEqual(M.PRESETS.map((preset) => preset.name), ['New York', 'London', 'Sydney', 'Troms\u00f8'],
  'preset names');

// ---- Julian Day anchors, computed from the calendar rule rather than the tool.
near(M.julianDay(2000, 1, 1), 2451544.5, 'J2000 epoch', 0);
near(M.julianDay(1970, 1, 1), 2440587.5, 'Unix epoch', 0);
near(M.julianDay(2026, 1, 1), 2461041.5, '2026 new year', 0);
near(M.julianDay(2028, 2, 29), M.julianDay(2028, 3, 1) - 1, 'leap day is one day long', 0);
near(M.julianDay(1900, 1, 1), 2415020.5, '1900 new year', 0);

// ---- Independent reference: moonrise, moonset and azimuths published by the
// MET Norway Sunrise API v3.0 for these dates and places, plus its high-moon
// elevations. The service returns UTC instants; the local clock times below
// add the offset that was requested. The tool must land within two minutes and
// one degree, which the truncated series can manage.
const ALMANAC = [
  { name: 'London', lat: '51.5074', lon: '-0.1278', date: '2026-11-28', offset: '0',
    rise: '20:11', riseAz: 56.02, set: '11:43', setAz: 306.89 },
  { name: 'London', lat: '51.5074', lon: '-0.1278', date: '2026-12-12', offset: '0',
    rise: '10:43', riseAz: 128.59, set: '18:50', setAz: 233.58 },
  { name: 'Sydney', lat: '-33.8688', lon: '151.2093', date: '2026-12-05', offset: '11',
    rise: '02:45', riseAz: 105.76, set: '16:29', setAz: 250.71 },
  { name: 'Quito', lat: '-0.1807', lon: '-78.4678', date: '2026-06-01', offset: '-5',
    rise: '19:29', riseAz: 117.93, set: '07:04', setAz: 242.03 },
  { name: 'Longyearbyen', lat: '78.2232', lon: '15.6469', date: '2026-10-22', offset: '1',
    rise: '16:31', riseAz: 115.01, set: null, setAz: null },
  { name: 'Alert', lat: '82.5018', lon: '-62.3481', date: '2026-01-08', offset: '-4',
    rise: null, riseAz: null, set: '10:55', setAz: 274.7 },
  { name: 'Longyearbyen', lat: '78.2232', lon: '15.6469', date: '2026-01-01', offset: '1',
    rise: null, riseAz: null, set: null, setAz: null },
];

for (const station of ALMANAC) {
  const result = M.compute({ lat: station.lat, lon: station.lon, date: station.date, offset: station.offset });
  const label = `${station.name} ${station.date}`;
  if (station.rise) {
    assert.ok(Math.abs(minutes(result.riseText) - minutes(station.rise)) <= 2,
      `${label}: rise ${result.riseText} vs ${station.rise}`);
    near(result.rise.azimuth, station.riseAz, `${label}: rise azimuth`, 0.02);
  } else {
    assert.equal(result.rise, null, `${label}: no moonrise expected`);
  }
  if (station.set) {
    assert.ok(Math.abs(minutes(result.setText) - minutes(station.set)) <= 2,
      `${label}: set ${result.setText} vs ${station.set}`);
    near(result.set.azimuth, station.setAz, `${label}: set azimuth`, 0.02);
  } else {
    assert.equal(result.set, null, `${label}: no moonset expected`);
  }
}

// A high-Moon elevation from the same service checks the altitude itself,
// not just the crossing times: London, 2026-11-28 at 03:22 UTC, 61.51 degrees.
const highJd = M.julianDay(2026, 11, 28) + (3 * 60 + 22) / 1440;
near(M.horizontal(highJd, 51.5074, -0.1278).altitude, 61.51, 'London high Moon altitude', 0.01);

// The threshold is where the events are found: the altitude at each reported
// rise and set equals the 0.125 degree horizon.
for (const station of ALMANAC) {
  const result = M.compute({ lat: station.lat, lon: station.lon, date: station.date, offset: station.offset });
  const startJd = M.julianDay(Number(station.date.slice(0, 4)), Number(station.date.slice(5, 7)),
    Number(station.date.slice(8, 10))) - Number(station.offset) / 24;
  for (const event of [result.rise, result.set]) {
    if (!event) continue;
    near(M.horizontal(startJd + event.minutes / 1440, Number(station.lat), Number(station.lon)).altitude,
      M.HORIZON, `${station.name} ${station.date}: crossing altitude`, 0.01);
  }
}

// ---- All six day states are reachable and described in words.
const stateOf = (over) => run(over).state;
assert.equal(stateOf({ lat: '51.5074', lon: '-0.1278', date: '2026-11-28', offset: '0' }), 'wrap');
assert.equal(stateOf({ lat: '51.5074', lon: '-0.1278', date: '2026-12-12', offset: '0' }), 'both');
assert.equal(stateOf({ lat: '51.5074', lon: '-0.1278', date: '2026-12-01', offset: '0' }), 'no-rise');
assert.equal(stateOf({ lat: '78.2232', lon: '15.6469', date: '2026-10-22', offset: '1' }), 'no-set');
assert.equal(stateOf({ lat: '78.2232', lon: '15.6469', date: '2026-01-01', offset: '1' }), 'up-all-day');
assert.equal(stateOf({ lat: '69.6492', lon: '18.9553', date: '2026-12-10', offset: '1' }), 'down-all-day');

const both = run({ lat: '51.5074', lon: '-0.1278', date: '2026-12-12', offset: '0' });
assert.equal(both.headline, 'The Moon rises at 10:44 in the southeast and sets at 18:50 in the southwest.');
const wrap = run({ lat: '51.5074', lon: '-0.1278', date: '2026-11-28', offset: '0' });
assert.equal(wrap.headline,
  'The Moon sets at 11:44 in the northwest, rises again at 20:10 in the northeast and is still up at midnight.');
const noRise = run({ lat: '51.5074', lon: '-0.1278', date: '2026-12-01', offset: '0' });
assert.equal(noRise.riseText, '\u2014');
assert.equal(noRise.headline,
  'The Moon is already above the horizon at midnight and sets at 12:39; it does not rise again before midnight.');
const noSet = run({ lat: '78.2232', lon: '15.6469', date: '2026-10-22', offset: '1' });
assert.equal(noSet.headline,
  'The Moon rises at 16:32 and is still up at midnight; it does not set during this day.');
const upAllDay = run({ lat: '78.2232', lon: '15.6469', date: '2026-01-01', offset: '1' });
assert.equal(upAllDay.headline,
  'The Moon stays above the horizon for the whole day, so it neither rises nor sets.');
const downAllDay = run({ lat: '69.6492', lon: '18.9553', date: '2026-12-10', offset: '1' });
assert.equal(downAllDay.headline,
  'The Moon stays below the horizon for the whole day, so it neither rises nor sets.');
assert.equal(upAllDay.riseAzText, '\u2014');
assert.equal(downAllDay.setAzText, '\u2014');

// ---- Seven-day table: consecutive local dates, first row is the chosen day,
// and every row agrees with a fresh calculation for that day.
const week = run({ lat: '51.5074', lon: '-0.1278', date: '2026-11-28', offset: '0' });
assert.equal(week.days.length, 7, 'seven rows');
assert.deepEqual(week.days.map((row) => row.date),
  ['2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'],
  'consecutive dates');
assert.equal(week.days[0].riseText, week.riseText);
assert.equal(week.days[0].setText, week.setText);
for (let index = 0; index < week.days.length; index += 1) {
  const row = week.days[index];
  const day = run({ lat: '51.5074', lon: '-0.1278', date: row.date, offset: '0' });
  assert.equal(row.riseText, day.riseText, `row ${index} rise`);
  assert.equal(row.setText, day.setText, `row ${index} set`);
}
assert.equal(week.days[0].label, 'Sat 28 Nov', 'first weekday label');
assert.equal(week.days[1].label, 'Sun 29 Nov', 'second weekday label');

// The local date, not the UTC instant, labels each row: Sydney at UTC+11 would
// otherwise start its table on the previous day.
const sydneyWeek = run({ lat: '-33.8688', lon: '151.2093', date: '2026-12-05', offset: '11' });
assert.equal(sydneyWeek.days[0].label, 'Sat 5 Dec', 'southern-hemisphere local date label');
assert.equal(sydneyWeek.days[0].date, '2026-12-05');
const kiritimatiWeek = run({ lat: '1.8721', lon: '-157.4278', date: '2026-01-15', offset: '14' });
assert.equal(kiritimatiWeek.days[0].label, 'Thu 15 Jan', 'UTC+14 local date label');

// ---- Input handling: signs and suffixes, comma decimals, month lengths.
assert.equal(run({ lat: '33.87 S', lon: '151.21 E', offset: '10', date: '2026-07-04' }).lat, -33.87);
assert.equal(run({ lat: '33.87 S', lon: '151.21 E', offset: '10', date: '2026-07-04' }).lon, 151.21);
assert.equal(run({ lat: '48,8566', lon: '2,3522', offset: '1', date: '2028-02-29' }).lat, 48.8566);
assert.equal(run({ lat: '0', lon: '0', offset: '0', date: '2028-02-29' }).date, '2028-02-29');
assert.equal(run({ lat: '0', lon: '0', offset: '0', date: '2100-12-31' }).date, '2100-12-31');
assert.equal(run({ lat: '90', lon: '180', offset: '0', date: '2026-01-01' }).lon, 180);
assert.equal(run({ lat: '-90', lon: '-180', offset: '-12', date: '2026-01-01' }).offsetText, 'UTC-12:00');
assert.equal(run({ lat: '0', lon: '0', offset: '0', date: '2026-01-01' }).offsetText, 'UTC+00:00');
assert.equal(run({ lat: '0', lon: '0', offset: '-9.5', date: '2026-01-01' }).offsetText, 'UTC-09:30');
assert.equal(run({ lat: '0', lon: '0', offset: '5.75', date: '2026-01-01' }).offsetText, 'UTC+05:45');
assert.match(run({ lat: '0', lon: '0', offset: '0', date: '2026-01-01' }).riseAzText, /^\d{1,3}\u00b0 (N|NE|E|SE|S|SW|W|NW)$/);

// ---- Refusals, matching the catalogue cases one by one.
assert.equal(failure({ lat: '' }), 'Enter the latitude in degrees.');
assert.equal(failure({ lat: 'N' }), 'Enter the latitude as degrees, such as 51.5074 or 33.87 S.');
assert.equal(failure({ lat: '95' }), 'Enter a latitude between -90 and 90 degrees.');
assert.equal(failure({ lat: '-33 S' }), 'Give the latitude as degrees north or south, not both a minus sign and a S.');
assert.equal(failure({ lon: '' }), 'Enter the longitude in degrees.');
assert.equal(failure({ lon: '181' }), 'Enter a longitude between -180 and 180 degrees.');
assert.equal(failure({ lon: '-0.1 W' }), 'Give the longitude as degrees east or west, not both a minus sign and a W.');
assert.equal(failure({ date: '' }), 'Choose the local date to cover.');
assert.equal(failure({ date: '2026-02-30' }), 'Choose a real date in YYYY-MM-DD form.');
assert.equal(failure({ date: '2026-13-01' }), 'Choose a real date in YYYY-MM-DD form.');
assert.equal(failure({ date: '1899-12-31' }), 'Choose a date between 1900 and 2100.');
assert.equal(failure({ date: '2101-01-01' }), 'Choose a date between 1900 and 2100.');
assert.equal(failure({ offset: '' }), 'Enter the UTC offset in hours.');
assert.equal(failure({ offset: '15' }), 'Enter a UTC offset between -12 and 14 hours.');
assert.equal(failure({ offset: 'noon' }), 'Enter the UTC offset in hours, such as -5, 0 or 5.5.');

// ---- Catalog: one public low-risk record with sources and documented cases.
const rawCatalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = rawCatalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record');
assert.equal(record.name, 'Moonrise & Moonset Calculator');
assert.equal(record.category, 'Geography');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.ok(record.description.length > 100, 'a descriptive summary');
assert.ok(typeof record.method === 'string' && record.method.length > 500, 'a method note');
assert.ok(record.sources.length >= 2, 'at least two sources');
for (const source of record.sources) {
  assert.ok(source.title.length > 10, 'source title');
  if (source.url) assert.match(source.url, /^https:\/\//);
}
assert.ok(record.sources.some((source) => /Meeus/.test(source.title)), 'the lunar theory source');
assert.ok(record.sources.some((source) => /MET Norway/.test(source.title)), 'the cross-check source');
assert.ok(record.testCases.length >= 30, 'thirty documented cases');
assert.equal(record.testCases.filter((testCase) => testCase.expectedError).length, 12, 'twelve refusals');
assert.equal(rawCatalog.tools.filter((tool) => tool.slug === slug).length, 1, 'slug unique');

const aliases = record.aliases.map((alias) => alias.toLowerCase());
assert.equal(new Set(record.aliases).size, record.aliases.length, 'alias strings unique on the record');
assert.equal(new Set(aliases).size, 3, 'three searchable alias phrases');
for (const tool of rawCatalog.tools) {
  if (tool.slug === slug) continue;
  assert.notEqual(tool.name.toLowerCase(), record.name.toLowerCase(), `name clash with ${tool.slug}`);
  const otherAliases = (tool.aliases || []).map((alias) => alias.toLowerCase());
  for (const alias of aliases) {
    assert.ok(!otherAliases.includes(alias), `alias ${alias} clashes with ${tool.slug}`);
    assert.notEqual(tool.name.toLowerCase(), alias, `alias ${alias} repeats ${tool.slug}'s name`);
  }
  assert.ok(!(tool.tags || []).includes('moonrise'), `tag clash with ${tool.slug}`);
}

let replayed = 0;
for (const testCase of record.testCases) {
  if (testCase.expectedError) {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    replayed += 1;
    continue;
  }
  const result = M.compute(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (typeof expected === 'number') near(result[key], expected, `${testCase.name}: ${key}`, 1e-9);
    else assert.equal(result[key], expected, `${testCase.name}: ${key}`);
  }
  replayed += 1;
}
assert.equal(replayed, record.testCases.length, 'every catalog case replayed');

// ---- Page contract: shared assets, labelled controls, explicit button types,
// no network references and no markup sinks.
assert.equal((html.match(/<h1\b/g) || []).length, 1, 'one page heading');
assert.ok(html.includes('/assets/style.css'), 'shared stylesheet');
assert.ok(html.includes('/assets/app.js'), 'shared shell');
assert.ok(html.includes('<div id="site-header"></div>'), 'shared header mount');
assert.ok(!/https?:\/\//.test(html), 'no network references on the page');
assert.ok(!/innerHTML|outerHTML|document\.write/.test(html), 'no markup sinks');
for (const id of ['in-lat', 'in-lon', 'in-date', 'in-offset', 'out', 'err', 'days', 'presets']) {
  assert.ok(html.includes(`id="${id}"`), `control ${id}`);
}
for (const match of html.match(/<(?:input|select)\b[^>]*>/g) || []) {
  const id = (match.match(/id="([^"]+)"/) || [])[1];
  assert.ok(id && html.includes(`for="${id}"`), `label for ${id}`);
}
for (const match of html.match(/<button\b[^>]*>/g) || []) {
  assert.ok(/type="(?:button|submit|reset)"/.test(match), `button type: ${match}`);
}
assert.ok(/id="in-lat"[^>]*inputmode="decimal"/.test(html), 'numeric keyboard on mobile');
assert.ok(/<input type="date" id="in-date"/.test(html), 'native date picker');
assert.ok(html.includes('control.addEventListener("change", render)'), 'every control recalculates as it changes');
assert.ok(html.includes('els.form.addEventListener("submit"'), 'the form submits to a recalculation');
assert.ok(html.includes('aria-live="polite"'), 'results announce themselves');
assert.ok(html.includes('textContent'), 'results are written as text, not markup');

console.log(slug + ': ' + ALMANAC.length + ' almanac stations, high-Moon altitude, six day states, ' +
  replayed + ' catalog cases, week table, ' + 'refusals and page contract OK');
