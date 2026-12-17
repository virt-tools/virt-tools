/* Regression checks for the Average Time of Day Calculator: the input grammar,
   the circular mean and its concentration, the degenerate evenly-spread case,
   the arithmetic comparison, the wrapping range, every catalog case and the
   page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'average-time-of-day-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* average-time-core:start */';
const endMarker = '/* average-time-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = AverageTimeCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Average Time of Day Calculator');
assert.equal(record.category, 'Time');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
for (const tag of ['time', 'average', 'statistics', 'circular-mean', 'clock', 'midnight', 'planning', 'analysis-validation']) {
  assert.ok(record.tags.includes(tag), `tag ${tag}`);
}
assert.ok(record.aliases.length >= 6, 'aliases cover the search spellings');
assert.ok(record.method.length > 1200, 'method records the rules and the limits');
assert.equal(record.sources.length, 1, 'one circular-mean source');
assert.match(record.sources[0].url, /^https:\/\/en\.wikipedia\.org\/wiki\/Circular_mean$/, 'source URL');
assert.ok(record.sources[0].title.includes('Circular mean'), 'source title names the reference');

assert.equal(catalog.tools.length, 3026, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2764, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Time').length, 78, 'Time count');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');

for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const others = [tool.slug, tool.name, ...(tool.aliases || [])].map((value) => value.toLowerCase());
  for (const value of [record.slug, record.name, ...record.aliases]) {
    assert.ok(!others.includes(value.toLowerCase()), `"${value}" collides with ${tool.slug}`);
  }
}

const codes = (list) => list.map((item) => item.code).sort().join(',');
const meanOf = (text) => C.average({ times: text }).meanLabel;

// ---- Every published catalog case replays through the shipped core.
const kinds = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of record.testCases) {
  kinds[testCase.kind] = (kinds[testCase.kind] || 0) + 1;
  const expected = testCase.expected;
  const result = C.average(testCase.input);
  const label = testCase.name;
  assert.equal(result.ok, expected.ok, `${label}: ok`);
  if (!expected.ok) {
    assert.equal(codes(result.errors), expected.errorCodes, `${label}: error codes`);
    continue;
  }
  assert.equal(result.defined ? result.meanLabel : '', expected.mean, `${label}: mean`);
  assert.equal(result.arithmeticLabel, expected.arithmetic, `${label}: arithmetic mean`);
  assert.equal(result.count, expected.count, `${label}: count`);
  assert.equal(result.spanSeconds, expected.spanSeconds, `${label}: span`);
  assert.ok(Math.abs(result.concentration - expected.concentration) <= 0.0006,
    `${label}: concentration ${result.concentration} vs ${expected.concentration}`);
  assert.equal(codes(result.notes), expected.notes, `${label}: note codes`);
}
assert.deepEqual(kinds, { golden: 5, boundary: 4, validation: 8 }, 'case mix');
assert.equal(record.testCases.length, 17, 'every authored case ships');

// ---- The grammar, read from the page's own rules.
assert.equal(C.parseOne('09:30').seconds, 9 * 3600 + 30 * 60, 'plain 24-hour time');
assert.equal(C.parseOne('9:30').seconds, 9 * 3600 + 30 * 60, 'a single-digit hour is accepted');
assert.equal(C.parseOne(' 9 : 30 ').ok, false, 'parseOne takes an already trimmed line');
assert.equal(C.parseOne('9:30:15').seconds, 9 * 3600 + 30 * 60 + 15, 'seconds are kept');
assert.equal(C.parseOne('9:30 pm').seconds, 21 * 3600 + 30 * 60, 'pm adds twelve hours');
assert.equal(C.parseOne('9:30pm').seconds, 21 * 3600 + 30 * 60, 'the suffix may be attached');
assert.equal(C.parseOne('9:30 p.m.').seconds, 21 * 3600 + 30 * 60, 'dotted suffixes are accepted');
assert.equal(C.parseOne('12:00 am').seconds, 0, 'midnight in 12-hour form is zero');
assert.equal(C.parseOne('12:00 pm').seconds, 12 * 3600, 'noon in 12-hour form is twelve');
assert.equal(C.parseOne('12:30 am').seconds, 30 * 60, 'twelve-thirty am is after midnight');
assert.equal(C.parseOne('23:59:59').seconds, 86399, 'the last second of the day');
assert.equal(C.parseOne('0:30 am').ok, false, 'an am time cannot use hour zero');
assert.equal(C.parseOne('13:00 pm').ok, false, 'an am/pm time stops at twelve');
assert.equal(C.parseOne('24:00').ok, false, 'the day ends at 24:00');
assert.equal(C.parseOne('9:60').ok, false, 'minutes stop at 59');
assert.equal(C.parseOne('9:30:60').ok, false, 'seconds stop at 59');
assert.equal(C.parseOne('0930').ok, false, 'a bare four-digit time is refused');
assert.equal(C.parseOne('9.30').ok, false, 'a dot is not a time separator');
assert.equal(C.parseOne('9:30 x').ok, false, 'a trailing word is refused');
assert.equal(C.parseOne('9:3').ok, false, 'two-digit minutes are required');

// ---- The circular mean, from its definition: unit vectors averaged.
assert.equal(meanOf('23:50\n00:10'), '00:00', 'twenty minutes either side of midnight average to midnight');
assert.equal(meanOf('10:00'), '10:00', 'one time is its own mean');
assert.equal(meanOf('09:00\n09:00\n09:00'), '09:00', 'repeated times average to themselves');
assert.equal(meanOf('10:00\n10:00\n10:00\n10:30'), '10:07:30', 'a weighted-by-count shift lands on the quarter minute');
assert.equal(meanOf('11:00\n13:00'), '12:00', 'two times an hour apart either side average to the hour');
assert.equal(meanOf('23:00\n01:00\n02:00'), '00:40:32', 'an evening cluster crosses midnight');
assert.equal(C.average({ times: '09:00\n09:00' }).concentration, 1, 'identical times give concentration one');
assert.ok(C.average({ times: '08:00\n09:00\n10:00' }).concentration < 1, 'spread times give less than one');
assert.ok(C.average({ times: '08:00\n09:00\n10:00' }).concentration > 0.9, 'a tight cluster stays concentrated');

// Rotating every time rotates the mean: the circle has no starting point.
for (const shift of [-7200, 1800, 5400]) {
  const base = C.average({ times: '23:40\n00:20\n01:10' }).meanSeconds;
  const shifted = C.average({ times: ['23:40', '00:20', '01:10']
    .map((value) => C.formatClock(C.parseOne(value).seconds + shift, true)).join('\n') }).meanSeconds;
  const expected = ((base + shift) % 86400 + 86400) % 86400;
  assert.ok(Math.abs(shifted - expected) < 1, `rotation by ${shift}s moves the mean by the same amount`);
}

// ---- The degenerate case: no direction, so no mean.
for (const text of ['00:00\n12:00', '00:00\n06:00\n12:00\n18:00', '03:00\n15:00']) {
  const result = C.average({ times: text });
  assert.equal(result.ok, true, `${text}: still a valid list`);
  assert.equal(result.defined, false, `${text}: no circular mean`);
  assert.equal(result.meanLabel, null, `${text}: no mean label`);
  assert.equal(codes(result.notes), 'no-circular-mean', `${text}: the refusal is explained`);
  assert.ok(result.concentration < 0.000001, `${text}: the vectors cancel`);
}

// ---- The arithmetic mean is reported, and the wrap is called out.
const wrapped = C.average({ times: '23:59\n00:01' });
assert.equal(wrapped.arithmeticLabel, '12:00', 'the plain average of the two numbers is noon');
assert.equal(codes(wrapped.notes), 'midnight-wrap', 'the wrap is labelled');
assert.equal(codes(C.average({ times: '10:00\n10:01' }).notes), '', 'a small legitimate gap raises no note');
assert.equal(codes(C.average({ times: '10:00\n10:00\n18:00' }).notes), 'nonlinear-drift',
  'a wide cluster that stays inside one day is not called a midnight wrap');
assert.equal(C.average({ times: '11:30 pm\n12:15 am' }).arithmeticLabel, '11:52:30',
  'the arithmetic mean keeps seconds once an entry has them');

// ---- The range is the shortest arc that covers every time.
const spanning = C.average({ times: '23:40\n00:20' });
assert.equal(spanning.spanSeconds, 40 * 60, 'the arc crosses midnight');
assert.equal(C.formatClock(spanning.spanStartSeconds), '23:40', 'the arc starts at the earliest evening time');
assert.equal(C.formatClock(spanning.spanEndSeconds), '00:20', 'the arc ends after midnight');
assert.equal(spanning.meanSeconds, 0, 'the mean of the arc is midnight');
assert.equal(C.average({ times: '06:00\n07:00\n08:00' }).spanSeconds, 2 * 3600, 'a plain range is the first to last');
assert.equal(C.average({ times: '07:00' }).spanSeconds, 0, 'one time spans nothing');
assert.equal(C.average({ times: '00:00\n23:00' }).spanSeconds, 3600, 'the short way round is chosen');
assert.equal(C.formatSpan(0), '0 min', 'a zero span reads as minutes');
assert.equal(C.formatSpan(5400), '1 h 30 min', 'hours and minutes are both shown');
assert.equal(C.formatSpan(7200), '2 h', 'a whole number of hours drops the minutes');
assert.equal(C.formatSpan(300), '5 min', 'under an hour only minutes are shown');

// ---- Input handling: blanks, line numbers, the size limit, formatting.
assert.equal(C.average({ times: '\n\n09:00\n\n  \n' }).count, 1, 'blank lines are skipped');
assert.equal(C.average({ times: '09:00\r\n09:30' }).count, 2, 'carriage returns are tolerated');
assert.match(C.average({ times: '09:00\nnine\n10:00' }).errors[0].message, /^Line 2 /, 'the bad line is named');
assert.equal(C.average({ times: '9:00 am\n9:00 am' }).count, 2, 'duplicates are averaged as separate observations');
assert.equal(C.average({ times: 'x'.repeat(1) }).errors[0].code, 'time-not-parsed', 'nonsense is refused');
assert.equal(C.average({}).errors[0].code, 'no-times', 'missing input is refused');
assert.equal(C.average({ times: '' }).errors[0].code, 'no-times', 'an empty box is refused');
const many = Array.from({ length: C.MAX_TIMES + 1 }, (_, i) => C.formatClock(i * 7, true)).join('\n');
assert.equal(C.average({ times: many }).errors[0].code, 'too-many-times', 'the list size is capped');
assert.equal(C.average({ times: many.split('\n').slice(0, C.MAX_TIMES).join('\n') }).ok, true,
  'the cap itself is accepted');
assert.equal(C.formatClock(0), '00:00', 'midnight formats as zero');
assert.equal(C.formatClock(86399), '23:59:59', 'a second before midnight shows seconds');
assert.equal(C.formatClock(3661), '01:01:01', 'seconds appear when present');
assert.equal(C.formatClock(3661, true), '01:01:01', 'seconds can be forced');
assert.equal(C.average({ times: '08:00\n08:00:30' }).meanLabel, '08:00:15', 'the mean may land between seconds');

// ---- Determinism and the shipped example.
const first = C.average({ times: C.DEFAULT_TIMES });
const second = C.average({ times: C.DEFAULT_TIMES });
assert.deepEqual(first, second, 'the same list always gives the same result');
assert.equal(first.meanLabel, '00:10', 'the shipped example averages to ten past midnight');
assert.equal(first.arithmeticLabel, '08:10', 'the shipped example shows why the linear mean misleads');

// ---- Page contract.
assert.match(html, /<title>Average Time of Day Calculator — Virtual Tools<\/title>/);
assert.match(html, /<h1>Average Time of Day Calculator<\/h1>/);
assert.match(html, /<textarea id="times"[^>]*aria-describedby="times-hint"/);
assert.match(html, /<button type="submit" class="primary" id="submit">Calculate<\/button>/);
assert.match(html, /<button type="button" id="reset">Reset<\/button>/);
assert.match(html, /<div class="out" id="average-out" aria-live="polite"/);
assert.match(html, /id="method"/);
assert.match(html, /href="\/tools\/date-duration\/"/, 'the page says it is not a duration tool');
assert.match(html, /href="\/tools\/clock-drift-calculator\/"/, 'the page says it is not an accuracy tool');
assert.match(html, /inputEl\.value = core\.DEFAULT_TIMES;/, 'the box is seeded with the worked example');
assert.match(html, /<script src="\/assets\/app\.js"><\/script>/, 'the shared shell script is loaded');

console.log('average time of day: 17 catalog cases and the page contract pass');
