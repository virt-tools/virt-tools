/* OSHA recordkeeping deadlines: the seven calendar days to record, the eight and twenty-four
   hour calls, the annual-summary window, the March 2 submission and five-year retention,
   a seeded sweep against an independently arranged oracle, and the catalog replay. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'osha-recordkeeping-deadline-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* recordkeeping-deadline-core:start */';
const endMarker = '/* recordkeeping-deadline-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const R = vm.runInThisContext('(function(){\n' + core + '\nreturn Recordkeeping;\n})', { filename: 'recordkeeping-core.js' })();
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const HOURS = { recordable: 0, hospitalization: 24, fatality: 8 };
const pad = (value) => String(value).padStart(2, '0');
const iso = (date) => date.getUTCFullYear() + '-' + pad(date.getUTCMonth() + 1) + '-' + pad(date.getUTCDate());
const clock = (date) => pad(date.getUTCHours()) + ':' + pad(date.getUTCMinutes());

// ---- Independent oracle. The page adds milliseconds (7 x 86400000, hours x 3600000); this
// one walks the calendar: setUTCDate(+1) seven times for the log, setUTCHours(+8/+24) for the
// call, so a month or DST-length day cannot hide behind the same arithmetic.
const oracle = (input) => {
  const [year, month, day] = input.incidentDate.split('-').map(Number);
  const [hh, mm] = input.incidentTime.split(':').map(Number);
  const incident = new Date(Date.UTC(year, month - 1, day, hh, mm));
  let learned;
  if (input.learnedDate) {
    const [ly, lm, ld] = input.learnedDate.split('-').map(Number);
    learned = new Date(Date.UTC(ly, lm - 1, ld));
  } else {
    learned = new Date(Date.UTC(year, month - 1, day));
  }
  const hours = HOURS[input.caseType];
  let report = null;
  if (hours > 0) {
    report = new Date(incident.getTime());
    report.setUTCHours(report.getUTCHours() + hours);
  }
  const logged = new Date(learned.getTime());
  for (let step = 0; step < 7; step += 1) logged.setUTCDate(logged.getUTCDate() + 1);
  const caseYear = incident.getUTCFullYear();
  return {
    incidentDate: iso(incident),
    incidentTime: clock(incident),
    learnedDate: iso(learned),
    caseType: input.caseType,
    reportHours: hours,
    reportDue: report === null ? null : iso(report) + ' ' + clock(report),
    reportDay: report === null ? null : iso(report),
    reportTime: report === null ? null : clock(report),
    logDue: iso(logged),
    coveredYear: caseYear,
    postingStart: (caseYear + 1) + '-02-01',
    postingEnd: (caseYear + 1) + '-04-30',
    submissionDue: (caseYear + 1) + '-03-02',
    retainUntil: (caseYear + 5) + '-12-31',
    reportingRequired: hours > 0
  };
};

const plan = (values) => R.plan(values);
const FIELDS = ['incidentDate', 'incidentTime', 'learnedDate', 'caseType', 'reportHours', 'reportDue',
  'reportDay', 'reportTime', 'logDue', 'coveredYear', 'postingStart', 'postingEnd', 'submissionDue',
  'retainUntil', 'reportingRequired'];

// ---- The published anchors, checked before the sweep.
const base = { incidentDate: '2026-03-04', incidentTime: '14:30', learnedDate: '2026-03-04', caseType: 'hospitalization' };
assert.equal(plan(base).reportDue, '2026-03-05 14:30', 'twenty-four hours after 4 March 14:30 is 5 March 14:30');
assert.equal(plan(base).logDue, '2026-03-11', 'seven calendar days after 4 March is 11 March');
assert.equal(plan({ ...base, caseType: 'fatality' }).reportDue, '2026-03-04 22:30', 'a death at 14:30 reports by 22:30');
assert.equal(plan({ ...base, caseType: 'recordable' }).reportDue, null, 'a plain recordable case carries no call');
assert.equal(plan({ ...base, caseType: 'recordable' }).reportingRequired, false);
assert.equal(plan({ ...base, learnedDate: '' }).logDue, '2026-03-11', 'a blank learned date uses the incident date');
assert.equal(plan({ ...base, incidentDate: '2026-12-31', incidentTime: '22:00', learnedDate: '2026-12-31', caseType: 'fatality' }).reportDue,
  '2027-01-01 06:00', 'the eight-hour clock crosses the year boundary');
assert.equal(plan({ ...base, incidentDate: '2026-12-31', learnedDate: '2027-01-02' }).coveredYear, 2026,
  'a case learned in January keeps the December case year');
assert.equal(plan({ ...base, incidentDate: '2026-12-31', learnedDate: '2027-01-02' }).logDue, '2027-01-09');
assert.equal(plan({ ...base, incidentDate: '2024-02-24', learnedDate: '2024-02-25' }).logDue, '2024-03-03',
  'seven days from 25 February 2024 crosses the leap day');
assert.equal(plan({ ...base, caseType: 'fatality' }).retainUntil, '2031-12-31', 'five years after the 2026 case year');
assert.equal(plan({ ...base, caseType: 'fatality' }).submissionDue, '2027-03-02');
assert.equal(plan({ ...base, caseType: 'fatality' }).postingStart, '2027-02-01');
assert.equal(plan({ ...base, caseType: 'fatality' }).postingEnd, '2027-04-30');
assert.equal(plan({ ...base, incidentTime: '9:05', caseType: 'fatality' }).incidentTime, '09:05',
  'a single-digit hour is zero-padded');

// ---- 300 seeded batches against the calendar-walking oracle.
let seed = 0x0f5a2026;
const random = () => {
  seed ^= seed << 13; seed >>>= 0;
  seed ^= seed >>> 17;
  seed ^= seed << 5; seed >>>= 0;
  return seed / 4294967296;
};
const pick = (max) => Math.floor(random() * (max + 1));
const TYPES = ['recordable', 'hospitalization', 'fatality'];
const daysIn = (year, month) => new Date(Date.UTC(year, month, 0)).getUTCDate();
let batches = 0;
for (let n = 0; n < 300; n += 1) {
  const year = 2000 + pick(99);
  const month = 1 + pick(11);
  const day = 1 + pick(daysIn(year, month) - 1);
  const time = pad(pick(23)) + ':' + pad(pick(59));
  const incidentDate = year + '-' + pad(month) + '-' + pad(day);
  const offset = pick(40);
  const learned = new Date(Date.UTC(year, month - 1, day));
  learned.setUTCDate(learned.getUTCDate() + offset);
  const learnedDate = n % 11 === 0 ? '' : iso(learned);
  const caseType = TYPES[pick(2)];
  const input = { incidentDate, incidentTime: time, learnedDate, caseType };
  const got = plan(input);
  const want = oracle(input);
  for (const field of FIELDS) {
    assert.deepStrictEqual(got[field], want[field], 'batch ' + n + ' ' + field + ' for ' + JSON.stringify(input));
  }
  // The log deadline is always exactly a week after the day the case was learned.
  const learnedStamp = Date.parse(got.learnedDate + 'T00:00:00Z');
  const logStamp = Date.parse(got.logDue + 'T00:00:00Z');
  assert.equal(logStamp - learnedStamp, 7 * 86400000, 'batch ' + n + ': log deadline is seven calendar days later');
  // The call deadline is exactly 8 or 24 hours after the incident, and absent for a recordable case.
  if (got.reportHours === 0) {
    assert.equal(got.reportDue, null, 'batch ' + n + ': recordable case has no call');
  } else {
    const incidentStamp = Date.parse(got.incidentDate + 'T' + got.incidentTime + ':00Z');
    assert.equal(Date.parse(got.reportDue.replace(' ', 'T') + ':00Z') - incidentStamp, got.reportHours * 3600000,
      'batch ' + n + ': call is exactly ' + got.reportHours + ' hours after the incident');
  }
  assert.ok(Date.parse(got.submissionDue) > Date.parse(got.postingStart) - 1, 'batch ' + n + ': submission inside the summary year');
  assert.equal(got.retainUntil, (got.coveredYear + 5) + '-12-31', 'batch ' + n + ': retention date');
  batches += 1;
}

// ---- Catalog replay: every field of every case, including the refusals.
let cases = 0;
let replayed = 0;
for (const testCase of record.testCases) {
  cases += 1;
  const run = () => plan(testCase.input);
  if (testCase.kind === 'validation') {
    assert.throws(run, (error) => error.message === testCase.expectedError, testCase.name);
    replayed += 1;
    continue;
  }
  const result = run();
  for (const [field, expected] of Object.entries(testCase.expected)) {
    assert.deepStrictEqual(result[field], expected, testCase.name + ' ' + field);
    replayed += 1;
  }
}
assert.ok(cases >= 18, 'the catalog carries at least eighteen cases');

// ---- Refusals the page must keep.
for (const [input, pattern] of [
  [{ incidentDate: '', incidentTime: '14:30', learnedDate: '', caseType: 'recordable' }, /Enter the incident date as YYYY-MM-DD/],
  [{ incidentDate: '2026-02-30', incidentTime: '14:30', learnedDate: '', caseType: 'recordable' }, /Enter the incident date as YYYY-MM-DD/],
  [{ incidentDate: '2101-01-01', incidentTime: '14:30', learnedDate: '', caseType: 'recordable' }, /between 2000-01-01 and 2100-12-31/],
  [{ incidentDate: '2026-03-04', incidentTime: '24:00', learnedDate: '', caseType: 'recordable' }, /HH:MM in 24-hour time/],
  [{ incidentDate: '2026-03-04', incidentTime: '', learnedDate: '', caseType: 'recordable' }, /HH:MM in 24-hour time/],
  [{ incidentDate: '2026-03-04', incidentTime: '14:30', learnedDate: '2026-03-03', caseType: 'recordable' }, /cannot be before the incident date/],
  [{ incidentDate: '2026-03-04', incidentTime: '14:30', learnedDate: '', caseType: 'death' }, /Choose a case type/],
  [{ incidentDate: '2026-03-04', incidentTime: '14:30', learnedDate: '', caseType: '' }, /Choose a case type/],
]) {
  assert.throws(() => plan(input), pattern, JSON.stringify(input));
}

// ---- Page contract: shared assets, labelled controls, defaults in step, no network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 12, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
for (const id of ['incident-date', 'incident-time', 'learned-date', 'case-type']) {
  assert.ok(html.includes('<label for="' + id + '"'), 'control is labelled: ' + id);
  assert.ok(html.includes('aria-describedby="' + id + '-hint"'), 'control has a hint: ' + id);
}
// The first render reads the HTML inputs, so the markup defaults must match the core.
const incidentValue = html.match(/<input type="date" id="incident-date" value="([^"]*)"/);
assert.ok(incidentValue, 'the incident date carries a default');
assert.equal(incidentValue[1], R.DEFAULTS.incidentDate, 'incident date default matches the core');
const timeValue = html.match(/<input type="time" id="incident-time" value="([^"]*)"/);
assert.ok(timeValue, 'the incident time carries a default');
assert.equal(timeValue[1], R.DEFAULTS.incidentTime, 'incident time default matches the core');
const learnedValue = html.match(/<input type="date" id="learned-date" value="([^"]*)"/);
assert.ok(learnedValue, 'the learned date carries a default');
assert.equal(learnedValue[1], R.DEFAULTS.learnedDate, 'learned date default matches the core');
assert.ok(new RegExp('<option value="' + R.DEFAULTS.caseType + '" selected>').test(html),
  'the default case type is the selected option');
assert.ok(/repeat\(2,minmax\(0,1fr\)\)/.test(html), 'four fields sit in a 2x2 grid at desktop width');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/@media \(max-width:460px\)/.test(html), 'the layout collapses on narrow screens');
assert.ok(/overflow-wrap:anywhere/.test(html), 'long values wrap');
assert.ok(/name="vt:guidance"/.test(html), 'the page carries its own guidance');
assert.ok(/aria-describedby/.test(html) && /novalidate/.test(html), 'the form validates on its own terms');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import|<link[^>]+href="(?!\/assets\/style\.css)/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(!/\son[a-z]+="/i.test(html), 'no inline event handlers');

console.log('osha recordkeeping deadlines: ' + batches + ' seeded batches against the calendar-walking oracle, '
  + 'the seven-day log clock, the eight and twenty-four hour calls, the summary window, submission and retention '
  + 'anchors, and ' + replayed + ' catalog fields across ' + cases + ' cases replayed; page contract passes');
