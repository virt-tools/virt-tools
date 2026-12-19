/* DNS SOA serial planner: the dated YYYYMMDDnn arithmetic re-derived independently,
   the same-day, day-change and counter branches, the 99-change ceiling, the 32-bit
   ceiling, RFC 1982 ordering, a seeded sweep, validation messages, golden catalog
   cases and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'dns-soa-serial-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* dns-soa-core:start */';
const endMarker = '/* dns-soa-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = SoaSerialCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.plan(input));
const failure = (input) => {
  try { C.plan(input); } catch (error) { return error.message; }
  return null;
};
const base = (overrides) => Object.assign({ serial: '2026121701', date: '2026-12-17', change: '' }, overrides || {});

// ---- Constants: RFC 1912's dated form inside an unsigned 32-bit field.
assert.equal(C.MAX_SERIAL, 4294967295);
assert.equal(C.MAX_CHANGE, 99);
assert.equal(C.MAX_STEP, 2147483648);
assert.equal(C.MIN_YEAR, 1970);
assert.equal(C.MAX_YEAR, 4294);

// ---- Independent re-derivation of the dated value and of RFC 1982 ordering.
const datedValue = (year, month, day, change) => year * 1000000 + month * 10000 + day * 100 + change;
const serialDelta = (from, to) => {
  const span = 4294967296;
  return ((to - from + 2147483648) % span + span) % span - 2147483648;
};
const greater = (from, to) => {
  const delta = serialDelta(from, to);
  return delta > 0 && delta < 2147483648;
};
assert.equal(serialDelta(2026121701, 2026121702), 1);
assert.equal(greater(2026121701, 2026121702), true);
assert.equal(greater(2026121702, 2026121701), false);
assert.equal(serialDelta(4294967295, 0), 1, 'the space wraps at 2^32');

// ---- Date and serial parsing.
assert.deepEqual(plain(C.parseDate('2026-12-17')), { year: 2026, month: 12, day: 17, iso: '2026-12-17' });
assert.equal(C.parseDate('2024-02-29').day, 29, '2024 is a leap year');
assert.equal(C.parseSerial('2026121701'), 2026121701);
assert.equal(C.parseSerial(' 2026121701 '), 2026121701, 'padding is trimmed');
assert.equal(C.parseSerial(''), null);
assert.equal(C.parseSerial(null), null);
assert.equal(C.parseSerial('0000'), 0);

// ---- Classification of the published serial.
assert.deepEqual(plain(C.decode(null)), { scheme: 'none', date: null, change: null });
assert.deepEqual(plain(C.decode(2026121701)), { scheme: 'dated', date: '2026-12-17', change: 1 });
assert.deepEqual(plain(C.decode(2026121799)), { scheme: 'dated', date: '2026-12-17', change: 99 });
assert.deepEqual(plain(C.decode(12345)), { scheme: 'counter', date: null, change: null });
assert.equal(C.decode(2026130101).scheme, 'counter', 'month 13 is not a date');
assert.equal(C.decode(2026023001).scheme, 'counter', 'February 30 is not a date');
assert.equal(C.decode(4294123101).scheme, 'dated', 'the year 4294 still fits');

// ---- Anchors: the same-day branch increments the change number.
const sameDay = run(base());
assert.equal(sameDay.next, 2026121702);
assert.equal(sameDay.nextText, '2026121702');
assert.equal(sameDay.change, 2);
assert.equal(sameDay.step, 1);
assert.equal(sameDay.days, null);
assert.equal(sameDay.scheme, 'dated');
assert.equal(sameDay.previousDate, '2026-12-17');
assert.equal(sameDay.previousChange, 1);
assert.ok(sameDay.note.includes('97 changes remain'));

// ---- Anchors: a later date restarts the change number at 01.
const later = run(base({ date: '2026-12-19' }));
assert.equal(later.next, 2026121901);
assert.equal(later.change, 1);
assert.equal(later.step, 200);
assert.equal(later.days, 2);
assert.equal(later.next, datedValue(2026, 12, 19, 1));

// ---- Anchors: the counter branch, the empty serial and an explicit change number.
const counter = run(base({ serial: '1000000' }));
assert.equal(counter.next, 2026121701);
assert.equal(counter.scheme, 'counter');
assert.equal(counter.step, 2026121701 - 1000000);
assert.ok(counter.note.includes('plain counter'));
const fresh = run(base({ serial: '' }));
assert.equal(fresh.next, 2026121701);
assert.equal(fresh.scheme, 'none');
assert.equal(fresh.step, null);
assert.equal(fresh.previousDate, null);
const explicit = run(base({ serial: '2026121705', change: '9' }));
assert.equal(explicit.next, 2026121709);
assert.equal(explicit.change, 9);
assert.equal(explicit.step, 4);

// ---- The 99-change ceiling and the day after it.
assert.equal(run(base({ serial: '2026121798' })).next, 2026121799);
assert.equal(run(base({ serial: '2026121798' })).change, 99);
assert.equal(failure(base({ serial: '2026121799' })),
  '99 is the last change on 2026-12-17 (2026121799); use the next day so the serial keeps rising.');
assert.equal(run(base({ serial: '2026121799', date: '2026-12-18' })).next, 2026121801);
assert.equal(run(base({ serial: '2026121799', date: '2026-12-18' })).step, 2);

// ---- The 32-bit ceiling: 4294-12-31 with change 99 is the largest dated serial.
assert.equal(C.parseDate('4294-12-31').year, 4294);
assert.equal(run(base({ serial: '', date: '4294-12-31', change: '99' })).next, 4294123199);
assert.ok(4294123199 <= C.MAX_SERIAL);
assert.equal(datedValue(4294, 12, 31, 99), 4294123199);
assert.match(failure(base({ date: '4295-01-01' })), /stay inside 32 bits from 1970 through 4294/);
assert.match(failure(base({ date: '1969-12-31' })), /stay inside 32 bits from 1970 through 4294/);

// ---- Refusals that protect the ordering secondaries rely on.
assert.equal(failure(base({ date: '2026-12-16' })),
  'The change date 2026-12-16 is earlier than 2026-12-17, the date inside the current serial; the new serial would be lower and secondaries would ignore it.');
assert.equal(failure(base({ change: '1' })),
  'Change 01 is not higher than 01, already used on 2026-12-17.');
assert.match(failure(base({ serial: '4294967295' })), /would not be higher than the current serial 4294967295/);
assert.match(failure(base({ serial: '4300000000' })), /unsigned 32-bit numbers, so the maximum is 4294967295/);
assert.equal(failure(base({ date: '4294-12-31' })),
  'The jump of 2268001400 is half the 32-bit serial space or more, so RFC 1982 reads the new serial as lower, not higher.');
assert.equal(4294123101 - 2026121701, 2268001400, 'the refused step is the plain difference');
assert.equal(serialDelta(2026121701, 4294123101), -2026965896, 'RFC 1982 wraps that step below zero');
assert.equal(greater(2026121701, 4294123101), false, 'so the new serial reads as lower');

// ---- Validation: every refusal names its own field and range.
assert.equal(failure(base({ serial: 'abc' })), 'Enter the current SOA serial as a whole number from 0 to 4294967295, or leave it blank.');
assert.equal(failure(base({ serial: '1.5' })), 'Enter the current SOA serial as a whole number from 0 to 4294967295, or leave it blank.');
assert.equal(failure(base({ serial: '-5' })), 'Enter the current SOA serial as a whole number from 0 to 4294967295, or leave it blank.');
assert.equal(failure(base({ serial: '2026121701 ' + '0' })), 'Enter the current SOA serial as a whole number from 0 to 4294967295, or leave it blank.');
assert.equal(failure(base({ date: '' })), 'Enter the change date as YYYY-MM-DD, such as 2026-12-17.');
assert.equal(failure(base({ date: '2026-1-5' })), 'Enter the change date as YYYY-MM-DD, such as 2026-12-17.');
assert.equal(failure(base({ date: '2026-13-01' })), 'Enter the change date as a real calendar date; month 13 does not exist.');
assert.equal(failure(base({ date: '2026-02-30' })), 'Enter the change date as a real calendar date; 2026-02-30 does not exist.');
assert.equal(failure(base({ date: '2026-02-29' })), 'Enter the change date as a real calendar date; 2026-02-29 does not exist.');
assert.equal(failure(base({ change: '0' })), 'The change number runs from 1 to 99 for a single day.');
assert.equal(failure(base({ change: '100' })), 'The change number runs from 1 to 99 for a single day.');
assert.equal(failure(base({ change: '5x' })), 'Enter the change number as a whole number from 1 to 99, or leave it blank to take the next free one.');
assert.equal(failure(base({ change: '-1' })), 'Enter the change number as a whole number from 1 to 99, or leave it blank to take the next free one.');

// ---- Numeric input and padded text are accepted the same way.
assert.equal(run(base({ serial: 2026121701, change: 7 })).next, 2026121707);
assert.equal(run(base({ serial: ' 2026121701 ', change: ' 3 ' })).next, 2026121703);

// ---- A seeded sweep: every accepted plan is the dated value of its own inputs and
// sits above the published serial under RFC 1982, with a step below half the space.
let seed = 20261217;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const isoOf = (dayOffset) => {
  const date = new Date(Date.UTC(2024, 0, 1) + dayOffset * 86400000);
  const month = date.getUTCMonth() + 1;
  const day = date.getUTCDate();
  return date.getUTCFullYear() + '-' + (month < 10 ? '0' : '') + month + '-' + (day < 10 ? '0' : '') + day;
};
let accepted = 0;
for (let iteration = 0; iteration < 300; iteration += 1) {
  const targetOffset = Math.floor(random() * 1460);
  const earlierOffset = Math.floor(random() * (targetOffset + 1));
  const targetDate = isoOf(targetOffset);
  const previousDate = isoOf(earlierOffset);
  const previousChange = 1 + Math.floor(random() * 98);
  const useDated = random() < 0.7;
  const serial = useDated
    ? String(datedValue(Number(previousDate.slice(0, 4)), Number(previousDate.slice(5, 7)), Number(previousDate.slice(8, 10)), previousChange))
    : String(1 + Math.floor(random() * 1000000));
  const label = 'sweep ' + iteration + ' serial ' + serial + ' on ' + targetDate;
  const input = { serial, date: targetDate, change: '' };
  let result;
  try {
    result = run(input);
  } catch (error) {
    // The only refusals this generator can reach are ordering ones; they must say why.
    assert.ok(/not higher|half the 32-bit|earlier than/.test(error.message), label + ': ' + error.message);
    continue;
  }
  const sameDay = useDated && previousDate === targetDate;
  const expectedChange = sameDay ? previousChange + 1 : 1;
  const expectedNext = datedValue(Number(targetDate.slice(0, 4)), Number(targetDate.slice(5, 7)), Number(targetDate.slice(8, 10)), expectedChange);
  assert.equal(result.next, expectedNext, label + ' next');
  assert.equal(result.change, expectedChange, label + ' change');
  assert.equal(result.nextText, String(expectedNext), label + ' text');
  assert.equal(result.step, expectedNext - Number(serial), label + ' step');
  assert.ok(result.next > Number(serial), label + ' is above the published serial');
  assert.ok(greater(Number(serial), result.next), label + ' RFC 1982 order');
  assert.ok(serialDelta(Number(serial), result.next) < C.MAX_STEP, label + ' step inside half the space');
  accepted += 1;
}
assert.ok(accepted > 250, 'the sweep mostly produces serials: ' + accepted);

// ---- The page contract.
assert.ok(html.includes('<h1>DNS SOA Serial Planner</h1>'), 'heading');
assert.ok(html.includes('id="site-header"'), 'shared header mount');
assert.ok(html.includes('/assets/app.js'), 'shared app shell');
assert.ok(html.includes('id="serial"') && html.includes('id="date"') && html.includes('id="change"'), 'three inputs');
assert.ok(html.includes('for="serial"') && html.includes('for="date"') && html.includes('for="change"'), 'every input has a label');
assert.ok(html.includes('min-height:44px'), 'touch-sized controls');
assert.ok(html.includes('YYYYMMDDnn'), 'page states the dated form');
assert.ok(html.includes('4294'), 'page states the 32-bit ceiling year');
assert.ok(html.includes('RFC 1982'), 'page names the ordering rule');
assert.ok(html.includes('id="err"') && html.includes('role="alert"'), 'errors are announced');
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage/.test(html), 'no network or storage');
assert.ok(!/https?:\/\//.test(html), 'no external resources');

// ---- Catalog record and its cases must agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
assert.equal(catalog.tools.length, 3091, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2829, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'IT & Networking').length, 81, 'IT & Networking count');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'slug must exist exactly once');
assert.equal(record.name, 'DNS SOA Serial Planner');
assert.equal(record.category, 'IT & Networking');
assert.equal(record.subcategory, 'Analysis & validation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.equal(record.icon, '\u{1f5d3}\ufe0f');
assert.ok(record.method.includes('YYYYMMDDnn'), 'method states the dated form');
assert.ok(record.method.includes('4294'), 'method states the ceiling year');
assert.ok(record.method.includes('RFC 1982'), 'method names the ordering rule');
assert.ok(record.method.includes('2^31'), 'method states the comparison limit');
assert.ok(record.method.length > 1200, 'method documented');
assert.ok(record.description.length > 120, 'description is descriptive');
assert.equal(record.sources.length, 3, 'three citations');
assert.ok(record.sources.every((source) => typeof source.title === 'string' && source.title.length > 20), 'citations are titled');
assert.ok(record.sources.every((source) => source.url && source.url.startsWith('https://www.rfc-editor.org/rfc/')), 'citations point at the RFC editor');
assert.ok(record.sources.some((source) => source.url.includes('rfc1912')), 'RFC 1912 cited');
assert.ok(record.sources.some((source) => source.url.includes('rfc1982')), 'RFC 1982 cited');
assert.ok(record.sources.some((source) => source.url.includes('rfc1035')), 'RFC 1035 cited');
assert.equal(record.testCases.length, 17, 'catalog case count');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'golden').length, 5, 'five golden cases');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'boundary').length, 5, 'five boundary cases');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'validation').length, 7, 'seven validation cases');
for (const testCase of record.testCases) {
  if (testCase.expected.error) {
    assert.equal(failure(testCase.input), testCase.expected.error, testCase.name);
    continue;
  }
  const result = run(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    // The catalog writes the serial as text; the core keeps both forms.
    const actual = key === 'next' ? result.nextText : result[key];
    assert.deepEqual(actual, expected, testCase.name + ' ' + key);
  }
}

console.log('dns soa serial planner: all checks passed');
