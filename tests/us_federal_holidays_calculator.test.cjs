/* US federal holidays calculator: the 11 legal public holidays of 5 U.S.C. 6103(a),
   the observed-date in-lieu-of rule, the calendar arithmetic, the published OPM
   schedules, every catalog case and the page contract. The reference model below
   is written with Date.UTC and calendar scanning so it does not share the page's
   400-year era arithmetic. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'us-federal-holidays-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* holidays-core:start */';
const endMarker = '/* holidays-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn FederalHolidaysCore;\n})')();

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const plain = (value) => JSON.parse(JSON.stringify(value));
const plan = (input) => plain(C.calculate(input));
const failure = (input) => {
  try { C.calculate(input); } catch (error) { return error.message; }
  return null;
};

// ---------- Independent reference model: Date.UTC weekdays and a month scan.
const NAMES = [
  "New Year's Day",
  'Birthday of Martin Luther King, Jr.',
  "Washington's Birthday",
  'Memorial Day',
  'Juneteenth National Independence Day',
  'Independence Day',
  'Labor Day',
  'Columbus Day',
  'Veterans Day',
  'Thanksgiving Day',
  'Christmas Day'
];
const iso = (y, m, d) => `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const wdOf = (y, m, d) => new Date(Date.UTC(y, m - 1, d)).getUTCDay();
function nth(y, m, target, n) {
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  let seen = 0;
  for (let d = 1; d <= last; d += 1) {
    if (wdOf(y, m, d) === target) {
      seen += 1;
      if (seen === n) return d;
    }
  }
  throw new Error('no nth weekday');
}
function lastWeekday(y, m, target) {
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  for (let d = last; d >= 1; d -= 1) if (wdOf(y, m, d) === target) return d;
  throw new Error('no last weekday');
}
function reference(year) {
  const legal = [
    iso(year, 1, 1),
    iso(year, 1, nth(year, 1, 1, 3)),
    iso(year, 2, nth(year, 2, 1, 3)),
    iso(year, 5, lastWeekday(year, 5, 1)),
    iso(year, 6, 19),
    iso(year, 7, 4),
    iso(year, 9, nth(year, 9, 1, 1)),
    iso(year, 10, nth(year, 10, 1, 2)),
    iso(year, 11, 11),
    iso(year, 11, nth(year, 11, 4, 4)),
    iso(year, 12, 25)
  ];
  const table = legal.map((text, index) => {
    const [y, m, d] = text.split('-').map(Number);
    let obs = text;
    const wd = wdOf(y, m, d);
    if (wd === 6) obs = new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
    if (wd === 0) obs = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
    return { name: NAMES[index], legalIso: text, observedIso: obs, shifted: obs !== text };
  });
  const shifted = table.filter((row) => row.shifted);
  const previousYearObserved = table[0].shifted && table[0].observedIso.slice(0, 4) !== String(year)
    ? table[0].observedIso : null;
  const nyNext = iso(year + 1, 1, 1);
  const nextNewYearObserved = wdOf(year + 1, 1, 1) === 6 ? iso(year, 12, 31) : null;
  const observations = table.map((row) => row.observedIso).sort();
  return {
    table,
    shiftedCount: shifted.length,
    shiftedNames: shifted.map((row) => row.name),
    previousYearObserved,
    nextNewYearObserved,
    inaugural: (year - 1965) % 4 === 0 && year >= 1969,
    noteCount: (previousYearObserved ? 1 : 0) + (nextNewYearObserved ? 1 : 0) + (((year - 1965) % 4 === 0) ? 1 : 0),
    earliest: observations[0],
    latest: observations[observations.length - 1],
    nyNext
  };
}

// ---------- Published OPM schedules (opm.gov Federal Holidays), legal -> observed.
const OPM = {
  2021: [['2021-01-01', '2021-01-01'], ['2021-01-18', '2021-01-18'], ['2021-02-15', '2021-02-15'], ['2021-05-31', '2021-05-31'], ['2021-06-19', '2021-06-18'], ['2021-07-04', '2021-07-05'], ['2021-09-06', '2021-09-06'], ['2021-10-11', '2021-10-11'], ['2021-11-11', '2021-11-11'], ['2021-11-25', '2021-11-25'], ['2021-12-25', '2021-12-24']],
  2022: [['2022-01-01', '2021-12-31'], ['2022-01-17', '2022-01-17'], ['2022-02-21', '2022-02-21'], ['2022-05-30', '2022-05-30'], ['2022-06-19', '2022-06-20'], ['2022-07-04', '2022-07-04'], ['2022-09-05', '2022-09-05'], ['2022-10-10', '2022-10-10'], ['2022-11-11', '2022-11-11'], ['2022-11-24', '2022-11-24'], ['2022-12-25', '2022-12-26']],
  2023: [['2023-01-01', '2023-01-02'], ['2023-01-16', '2023-01-16'], ['2023-02-20', '2023-02-20'], ['2023-05-29', '2023-05-29'], ['2023-06-19', '2023-06-19'], ['2023-07-04', '2023-07-04'], ['2023-09-04', '2023-09-04'], ['2023-10-09', '2023-10-09'], ['2023-11-11', '2023-11-10'], ['2023-11-23', '2023-11-23'], ['2023-12-25', '2023-12-25']],
  2024: [['2024-01-01', '2024-01-01'], ['2024-01-15', '2024-01-15'], ['2024-02-19', '2024-02-19'], ['2024-05-27', '2024-05-27'], ['2024-06-19', '2024-06-19'], ['2024-07-04', '2024-07-04'], ['2024-09-02', '2024-09-02'], ['2024-10-14', '2024-10-14'], ['2024-11-11', '2024-11-11'], ['2024-11-28', '2024-11-28'], ['2024-12-25', '2024-12-25']],
  2025: [['2025-01-01', '2025-01-01'], ['2025-01-20', '2025-01-20'], ['2025-02-17', '2025-02-17'], ['2025-05-26', '2025-05-26'], ['2025-06-19', '2025-06-19'], ['2025-07-04', '2025-07-04'], ['2025-09-01', '2025-09-01'], ['2025-10-13', '2025-10-13'], ['2025-11-11', '2025-11-11'], ['2025-11-27', '2025-11-27'], ['2025-12-25', '2025-12-25']],
  2026: [['2026-01-01', '2026-01-01'], ['2026-01-19', '2026-01-19'], ['2026-02-16', '2026-02-16'], ['2026-05-25', '2026-05-25'], ['2026-06-19', '2026-06-19'], ['2026-07-04', '2026-07-03'], ['2026-09-07', '2026-09-07'], ['2026-10-12', '2026-10-12'], ['2026-11-11', '2026-11-11'], ['2026-11-26', '2026-11-26'], ['2026-12-25', '2026-12-25']],
  2027: [['2027-01-01', '2027-01-01'], ['2027-01-18', '2027-01-18'], ['2027-02-15', '2027-02-15'], ['2027-05-31', '2027-05-31'], ['2027-06-19', '2027-06-18'], ['2027-07-04', '2027-07-05'], ['2027-09-06', '2027-09-06'], ['2027-10-11', '2027-10-11'], ['2027-11-11', '2027-11-11'], ['2027-11-25', '2027-11-25'], ['2027-12-25', '2027-12-24']],
  2028: [['2028-01-01', '2027-12-31'], ['2028-01-17', '2028-01-17'], ['2028-02-21', '2028-02-21'], ['2028-05-29', '2028-05-29'], ['2028-06-19', '2028-06-19'], ['2028-07-04', '2028-07-04'], ['2028-09-04', '2028-09-04'], ['2028-10-09', '2028-10-09'], ['2028-11-11', '2028-11-10'], ['2028-11-23', '2028-11-23'], ['2028-12-25', '2028-12-25']],
  2029: [['2029-01-01', '2029-01-01'], ['2029-01-15', '2029-01-15'], ['2029-02-19', '2029-02-19'], ['2029-05-28', '2029-05-28'], ['2029-06-19', '2029-06-19'], ['2029-07-04', '2029-07-04'], ['2029-09-03', '2029-09-03'], ['2029-10-08', '2029-10-08'], ['2029-11-11', '2029-11-12'], ['2029-11-22', '2029-11-22'], ['2029-12-25', '2029-12-25']],
  2030: [['2030-01-01', '2030-01-01'], ['2030-01-21', '2030-01-21'], ['2030-02-18', '2030-02-18'], ['2030-05-27', '2030-05-27'], ['2030-06-19', '2030-06-19'], ['2030-07-04', '2030-07-04'], ['2030-09-02', '2030-09-02'], ['2030-10-14', '2030-10-14'], ['2030-11-11', '2030-11-11'], ['2030-11-28', '2030-11-28'], ['2030-12-25', '2030-12-25']]
};
for (const [yearText, rows] of Object.entries(OPM)) {
  const got = plan({ year: yearText });
  assert.equal(got.table.length, 11, yearText + ': eleven holidays');
  rows.forEach(([legalIso, observedIso], index) => {
    assert.equal(got.table[index].legalIso, legalIso, yearText + ' legal ' + NAMES[index]);
    assert.equal(got.table[index].observedIso, observedIso, yearText + ' observed ' + NAMES[index]);
  });
  assert.equal(got.notes.some((n) => n.includes(yearText + ' falls on a Saturday')), false, 'the legal date is never a next-year note');
}

// ---------- Defaults, headline and the current year table.
const d0 = plan({});
assert.equal(d0.year, 2026, 'default year');
assert.equal(d0.count, 11, 'eleven legal public holidays');
assert.equal(d0.big, '11', 'headline number');
assert.equal(d0.bigLabel, 'Federal holidays in 2026', 'headline label');
assert.equal(d0.sub, 'Independence Day falls on a weekend and is observed on Friday, July 3.', 'sub line');
assert.equal(d0.shiftedCount, 1, 'one weekend adjustment');
assert.deepEqual(d0.shiftedNames, ['Independence Day'], 'the shifted holiday');
assert.equal(d0.table[5].observed, 'Fri, Jul 3', 'observed text');
assert.equal(d0.table[5].legal, 'Sat, Jul 4', 'legal text');
assert.equal(d0.table[5].detail, 'legal date Sat, Jul 4', 'shift detail');
assert.equal(d0.rows.length, 5, 'five summary rows');
assert.equal(d0.rows[0][1], '1', 'weekend adjustments row');
assert.equal(d0.rows[1][1], 'None', 'no previous-year observation');
assert.equal(d0.rows[2][0], 'Next New Year observed this year', 'next-year row label');
assert.equal(d0.rows[2][1], 'None', 'no next-year observation');
assert.equal(d0.rows[3][1], 'Thu, Jan 1', 'earliest observed text');
assert.equal(d0.rows[4][1], 'Fri, Dec 25', 'latest observed text');
assert.equal(d0.noteCount, 0, 'no notes in 2026');
assert.equal(d0.previousYearObserved, null, 'no previous-year observed day');
assert.equal(d0.nextNewYearObserved, null, 'no next-year New Year in-lieu-of day');
assert.equal(d0.inaugural, false, '2026 is not an inaugural year');

// ---------- The calendar boundary cases.
const y2028 = plan({ year: '2028' });
assert.equal(y2028.previousYearObserved, '2027-12-31', 'New Year 2028 observed on 31 December 2027');
assert.equal(y2028.table[0].observed, 'Fri, Dec 31', 'observed text without year');
assert.equal(y2028.table[0].detail, 'legal date Sat, Jan 1, observed in 2027', 'crossover detail');
assert.equal(y2028.rows[1][1], 'Dec 31, 2027', 'previous-year row');
assert.equal(y2028.rows[3][1], 'Fri, Dec 31, 2027', 'earliest observed leaves the year');
assert.equal(y2028.notes[0], "New Year's Day falls on a Saturday, so its in-lieu-of day is Friday, December 31, 2027, in the previous calendar year.", 'previous-year note');
assert.equal(y2028.table[10].observedIso, '2028-12-25', 'Christmas on a Monday');

const y2027 = plan({ year: '2027' });
assert.equal(y2027.nextNewYearObserved, '2027-12-31', 'New Year 2028 observed inside 2027');
assert.equal(y2027.table[0].observedIso, '2027-01-01', '2027 New Year is a Friday');
assert.equal(y2027.rows[2][1], 'Dec 31, 2027', 'next-year row');
assert.equal(y2027.notes[0], "New Year's Day 2028 falls on a Saturday, so Friday, December 31, 2027 is also observed in lieu of it.", 'next-year note');
assert.equal(y2027.shiftedCount, 3, 'three shifts in 2027');

const y2021 = plan({ year: '2021' });
assert.equal(y2021.inaugural, true, '2021 is an inaugural year');
assert.equal(y2021.notes[y2021.notes.length - 1], C.INAUGURATION_NOTE, 'the inauguration note');
assert.equal(y2021.table[4].observedIso, '2021-06-18', 'first Juneteenth observed on Friday 18 June 2021');
assert.equal(y2021.table[9].observedIso, '2021-11-25', 'Thanksgiving is a Thursday');
assert.equal(y2021.sub, '3 holidays fall on a weekend and move to an in-lieu-of weekday: Juneteenth National Independence Day, Independence Day and Christmas Day.', 'multi-shift sub line');

const y2025 = plan({ year: '2025' });
assert.equal(y2025.shiftedCount, 0, 'no weekend shifts in 2025');
assert.equal(y2025.sub, 'All 11 legal public holidays fall on weekdays, so each is observed on its legal date.', 'zero-shift sub line');
assert.equal(y2025.inaugural, true, '2025 is an inaugural year');
assert.equal(y2025.noteCount, 1, 'only the inauguration note');

const y2029 = plan({ year: '2029' });
assert.equal(y2029.table[8].legalIso, '2029-11-11', 'Veterans Day legal date');
assert.equal(y2029.table[8].observedIso, '2029-11-12', 'Veterans Day Sunday moves to Monday');
assert.equal(y2029.sub, 'Veterans Day falls on a weekend and is observed on Monday, November 12.', 'single shift sub line');

// ---------- Century and leap rules.
assert.equal(C.calculate({ year: '2100' }).table[2].legalIso, '2100-02-15', '2100 third Monday in February');
assert.equal(C.calculate({ year: '2200' }).table[2].legalIso, '2200-02-17', '2200 third Monday in February');
assert.equal(C.calculate({ year: '2096' }).table[2].legalIso, '2096-02-20', '2096 third Monday in February');
assert.equal(C.weekdayOf(C.daysFromCivil(1970, 0, 1)), 4, '1970-01-01 was a Thursday');
assert.equal(C.weekdayOf(C.daysFromCivil(2000, 1, 29)), 2, '2000-02-29 was a Tuesday');
assert.equal(C.weekdayOf(C.daysFromCivil(2100, 2, 1)), 1, '2100-03-01 was a Monday');
const roundTrip = C.civilFromDays(C.daysFromCivil(2200, 11, 25));
assert.equal(roundTrip.year + '-' + (roundTrip.month + 1) + '-' + roundTrip.day, '2200-12-25', 'date arithmetic round trip');

// ---------- Exhaustive sweep over every accepted year against the reference model.
let swept = 0;
for (let y = 2021; y <= 2200; y += 1) {
  const got = plan({ year: String(y) });
  const want = reference(y);
  assert.equal(got.count, 11, y + ': eleven holidays');
  assert.equal(got.table.length, 11, y + ': eleven table rows');
  got.table.forEach((row, index) => {
    assert.equal(row.name, want.table[index].name, y + ': name ' + index);
    assert.equal(row.legalIso, want.table[index].legalIso, y + ': legal ' + index);
    assert.equal(row.observedIso, want.table[index].observedIso, y + ': observed ' + index);
    assert.equal(row.shifted, want.table[index].shifted, y + ': shifted ' + index);
  });
  assert.equal(got.shiftedCount, want.shiftedCount, y + ': shift count');
  assert.deepEqual(got.shiftedNames, want.shiftedNames, y + ': shifted names');
  assert.equal(got.previousYearObserved, want.previousYearObserved, y + ': previous year');
  assert.equal(got.nextNewYearObserved, want.nextNewYearObserved, y + ': next year');
  assert.equal(got.inaugural, want.inaugural, y + ': inaugural');
  assert.equal(got.noteCount, want.noteCount, y + ': note count');
  assert.equal(got.earliestObserved, want.earliest, y + ': earliest');
  assert.equal(got.latestObserved, want.latest, y + ': latest');
  for (const row of got.table) {
    assert.equal(row.observedYear, Number(row.observedIso.slice(0, 4)), y + ': observed year field');
    if (row.shifted) assert.notEqual(row.observedIso, row.legalIso, y + ': shifted changes the date');
    else assert.equal(row.observedIso, row.legalIso, y + ': unshifted keeps the date');
    const wd = new Date(row.observedIso + 'T00:00:00Z').getUTCDay();
    assert.ok(wd >= 1 && wd <= 5, y + ': observed date is a weekday');
  }
  swept += 1;
}
assert.equal(swept, 180, 'every accepted year was swept');

// ---------- Validation.
for (const raw of ['', '   ', 'abcd', 'twenty', '2026.5', '-2026', '+2026', '26', '20266', '202', '2,026', '2026e0', '\uff12\uff10\uff12\uff16', '2026-01-01']) {
  assert.equal(failure({ year: raw }), 'Enter a four-digit year between 2021 and 2200.', 'shape refusal for ' + JSON.stringify(raw));
}
for (const raw of ['2020', '1965', '1969', '1971', '0000', '0001', '2201', '9999']) {
  assert.equal(failure({ year: raw }), 'The year must be between 2021 and 2200.', 'range refusal for ' + raw);
}
assert.equal(plan({ year: ' 2026 ' }).year, 2026, 'surrounding spaces are trimmed');
assert.equal(failure({ year: null }), null, 'null falls back to the default year');
assert.equal(plan({ year: null }).year, 2026, 'the default year is 2026');

// ---------- Catalog replay.
const kinds = { golden: 0, boundary: 0, validation: 0 };
let replayedFields = 0;
for (const testCase of record.testCases) {
  kinds[testCase.kind] += 1;
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name + ': refusal text');
    replayedFields += 1;
    continue;
  }
  const report = plan(testCase.input);
  assert.ok(testCase.expected, testCase.name + ': expected values present');
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (Array.isArray(expected)) assert.deepEqual(report[key], expected, testCase.name + ': ' + key);
    else assert.equal(report[key], expected, testCase.name + ': ' + key);
    replayedFields += 1;
  }
}
assert.ok(kinds.golden >= 8, 'at least eight golden cases');
assert.ok(kinds.boundary >= 8, 'at least eight boundary cases');
assert.ok(kinds.validation >= 12, 'at least twelve validation cases');
assert.equal(record.testCases.length, kinds.golden + kinds.boundary + kinds.validation, 'case kinds cover every case');
assert.ok(record.testCases.length >= 50, 'a broad case set');

// ---------- Page contract and catalog metadata.
assert.equal(record.category, 'Time', 'category');
assert.equal(record.subcategory, 'General', 'subcategory');
assert.equal(record.listed, true, 'listed');
assert.equal(record.risk, 'low', 'risk');
assert.equal(record.maturity, 'draft', 'maturity');
assert.equal(record.reviewedAt, null, 'unreviewed');
assert.equal(record.added, '2026-12-22T03:50:00Z', 'added date');
assert.equal(record.sources.length, 4, 'four citations');
assert.deepEqual(record.sources.map((source) => source.url), [
  'https://www.opm.gov/policy-data-oversight/pay-leave/federal-holidays/',
  'https://www.law.cornell.edu/uscode/text/5/6103',
  'https://www.opm.gov/policy-data-oversight/pay-leave/work-schedules/fact-sheets/Federal-Holidays-In-Lieu-Of-Determination',
  'https://www.archives.gov/federal-register/codification/executive-order/11582.html'
], 'source URLs');
for (const source of record.sources) assert.ok(source.title.length > 20, 'source title is specific');
assert.ok(/2021 to 2030 holiday schedules/.test(record.sources[0].title), 'the OPM citation names the schedules');
assert.ok(/subsection/.test(record.sources[1].title), 'the statute citation names its subsections');
assert.ok(/11582/.test(record.sources[3].title), 'the executive order citation names the order');
assert.ok(record.method.length > 900, 'method text');
assert.ok(/third Monday in January/.test(record.method), 'the method gives a Monday rule');
assert.ok(/moves one day back to Friday/.test(record.method), 'the method states the Saturday rule');
assert.ok(/no clock or time zone/.test(record.method), 'the method states the calendar basis');
assert.ok(record.description.length > 150, 'description');
assert.ok(record.guidance.length < 520, 'guidance stays short');
assert.equal(record.aliases.length, new Set(record.aliases.map((alias) => alias.toLowerCase())).size, 'aliases are distinct');
for (const tag of ['time', 'date-time', 'calendar', 'holidays', 'federal-holidays', 'us-holidays', 'observed-date', 'in-lieu-of', '5-usc-6103']) {
  assert.ok(record.tags.includes(tag), 'tag: ' + tag);
}
assert.ok(!record.aliases.some((alias) => /holiday calculator/i.test(alias) && alias === 'Holiday Calculator'), 'no generic alias');
assert.equal(html.includes('id="holiday-form"'), true, 'the form has an id');
assert.equal(/<button(?![^>]*\btype=)/.test(html), false, 'every button carries a type');
const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'ids are unique');
assert.ok(!/https?:\/\/(?!www\.w3\.org\/2000\/svg)/.test(html), 'no off-site URLs in the page');
assert.ok(html.includes('novalidate'), 'the form is novalidate');
assert.ok(/<label[^>]*for="in-year"/.test(html), 'the year field is labelled');
assert.ok(html.includes('id="in-year"'), 'the year input exists');
assert.ok(html.includes('aria-live="polite"'), 'results are announced');
assert.ok(html.includes('role="alert"'), 'errors are announced');
assert.ok(html.includes('min-height:44px'), 'the buttons keep a 44 px target');
assert.ok(html.includes('tool-sources li,.tool-sources a{overflow-wrap:anywhere}'), 'source titles wrap');
assert.ok(html.includes('[hidden]{display:none!important}'), 'the hidden output stays hidden');
assert.ok(!/form\.action|fetch\(|XMLHttpRequest|sendBeacon/.test(html), 'the page never sends anything');
assert.ok(!/innerHTML|outerHTML|document\.write/.test(html), 'the page builds no HTML strings');
assert.ok(!/\beval\(|new Function/.test(html), 'no dynamic code');
assert.ok(/FederalHolidaysCore\.calculate\(\{ year: input\.value \}\)/.test(html), 'the wiring calls the core');
assert.equal((html.match(/holidays-core:start/g) || []).length, 1, 'one core start marker');

// Growth pins for this cycle.
assert.equal(catalog.tools.length, 3155, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2893, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Time').length, 84, 'Time count');

console.log(`${slug}: ${record.testCases.length} catalog cases (${replayedFields} fields), ` +
  'reference model over all 180 years, OPM 2021-2030 anchors and page contract ok');
