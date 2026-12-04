/* Payday calendar planner: an independent day-scanning oracle over a random
   sweep, the golden and boundary cases, the catalog replay and the page
   contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'payday-calendar-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* payday-core:start */');
const end = html.indexOf('/* payday-core:end */');
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + '/* payday-core:end */'.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn PaydayCore;\n})', { filename: 'payday-core.js' })();

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.calculate(input));
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};

// ---- Independent implementation: scan every day from the floor, decide
// whether the calendar makes it a payday, then apply the weekend rule. This
// shares no arithmetic with the page's index-based generator.
const DAY = 86400000;
const OVF = 'The schedule runs past 2200-12-31; choose an earlier start or fewer paydays.';
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const PER_YEAR = { weekly: '52 or 53', biweekly: '26 or 27', 'semimonthly-1-16': '24', 'semimonthly-15-last': '24', 'monthly-last': '12' };
const INTERVAL = { weekly: 'Every 7 days', biweekly: 'Every 14 days', 'semimonthly-1-16': 'Twice a month', 'semimonthly-15-last': 'Twice a month', 'monthly-last': 'Once a month' };
const ms = (iso) => {
  const parts = iso.split('-').map(Number);
  return Date.UTC(parts[0], parts[1] - 1, parts[2]);
};
const isoOf = (value) => {
  const date = new Date(value);
  const pad = (n) => String(n).padStart(2, '0');
  return date.getUTCFullYear() + '-' + pad(date.getUTCMonth() + 1) + '-' + pad(date.getUTCDate());
};
const weekdayOf = (value) => WD[new Date(value).getUTCDay()];
const longOf = (value) => {
  const date = new Date(value);
  return WD[date.getUTCDay()] + ', ' + date.getUTCDate() + ' ' + SHORT[date.getUTCMonth()] + ' ' + date.getUTCFullYear();
};
const lastDayOf = (year, month) => new Date(Date.UTC(year, month, 0)).getUTCDate();
const oracle = (input) => {
  const startMs = ms(input.start);
  const todayMs = ms(input.today);
  const count = Number(input.count);
  const cycle = input.cycle;
  const weekend = input.weekend;
  const step = cycle === 'weekly' ? 7 : (cycle === 'biweekly' ? 14 : 0);
  const rows = [];
  let cursor = Math.max(startMs, todayMs);
  let guard = 0;
  while (rows.length < count) {
    guard += 1;
    if (guard > 40000) throw new Error('scan too long');
    const date = new Date(cursor);
    const year = date.getUTCFullYear();
    if (year > 2200) throw new Error(OVF);
    const day = date.getUTCDate();
    const month = date.getUTCMonth() + 1;
    const last = lastDayOf(year, month);
    let payday = false;
    if (cycle === 'weekly' || cycle === 'biweekly') {
      payday = cursor >= startMs && ((cursor - startMs) / DAY) % step === 0;
    } else if (cycle === 'semimonthly-1-16') {
      payday = day === 1 || day === 16;
    } else if (cycle === 'semimonthly-15-last') {
      payday = day === 15 || day === last;
    } else if (cycle === 'monthly-last') {
      payday = day === last;
    } else {
      throw new Error('bad cycle');
    }
    if (payday) {
      let paid = cursor;
      let moved = false;
      const index = date.getUTCDay();
      if (weekend !== 'keep' && (index === 0 || index === 6)) {
        moved = true;
        if (weekend === 'before') paid = cursor + (index === 6 ? -DAY : -2 * DAY);
        else paid = cursor + (index === 6 ? 2 * DAY : DAY);
      }
      if (paid >= todayMs) {
        rows.push({
          scheduled: isoOf(cursor),
          paid: isoOf(paid),
          weekday: weekdayOf(paid),
          moved,
          gap: rows.length === 0 ? null : (paid - ms(rows[rows.length - 1].paid)) / DAY,
        });
      }
      cursor += (step || 1) * DAY;
    } else if (step) {
      if (cursor < startMs) cursor = startMs;
      else {
        const delta = Math.round((cursor - startMs) / DAY);
        cursor += (step - (delta % step)) * DAY;
      }
    } else {
      cursor += DAY;
    }
  }
  const nextPaid = ms(rows[0].paid);
  const nextScheduled = ms(rows[0].scheduled);
  const daysUntil = (nextPaid - todayMs) / DAY;
  const until = daysUntil === 0 ? 'today' : (daysUntil === 1 ? 'in 1 day' : 'in ' + daysUntil + ' days');
  return {
    rows,
    movedCount: rows.filter((row) => row.moved).length,
    perYear: PER_YEAR[cycle],
    next: {
      scheduled: rows[0].scheduled,
      paid: rows[0].paid,
      weekday: rows[0].weekday,
      daysUntil,
    },
    texts: {
      next: longOf(nextPaid),
      nextScheduled: longOf(nextScheduled),
      until,
      interval: INTERVAL[cycle],
      perYear: PER_YEAR[cycle] + ' a year',
    },
  };
};

// ---- Golden anchors, each one a common payroll shape.
const fortnight = run({ start: '2026-12-04', cycle: 'biweekly', count: '6', weekend: 'keep', today: '2026-12-02' });
assert.equal(fortnight.texts.next, 'Fri, 4 Dec 2026');
assert.equal(fortnight.texts.until, 'in 2 days');
assert.equal(fortnight.texts.perYear, '26 or 27 a year');
assert.equal(fortnight.rows.length, 6);
assert.equal(fortnight.rows[1].gap, 14);
assert.equal(fortnight.rows[5].paid, '2027-02-12');
assert.equal(fortnight.movedCount, 0);

const carried = run({ start: '2026-11-20', cycle: 'biweekly', count: '3', weekend: 'keep', today: '2026-12-02' });
assert.equal(carried.rows[0].paid, '2026-12-04', 'a past anchor keeps its phase');

const weekly = run({ start: '2026-12-03', cycle: 'weekly', count: '4', weekend: 'keep', today: '2026-12-02' });
assert.equal(weekly.texts.until, 'in 1 day');
assert.equal(weekly.texts.perYear, '52 or 53 a year');
assert.deepEqual(weekly.rows.map((row) => row.weekday), ['Thu', 'Thu', 'Thu', 'Thu']);

const saturday = run({ start: '2026-12-05', cycle: 'biweekly', count: '4', weekend: 'before', today: '2026-12-02' });
assert.equal(saturday.rows[0].scheduled, '2026-12-05');
assert.equal(saturday.rows[0].paid, '2026-12-04');
assert.equal(saturday.texts.nextScheduled, 'Sat, 5 Dec 2026');
assert.equal(saturday.movedCount, 4);
assert.equal(saturday.texts.until, 'in 2 days');

const firstAndSixteenth = run({ start: '2026-12-02', cycle: 'semimonthly-1-16', count: '4', weekend: 'keep', today: '2026-12-02' });
assert.equal(firstAndSixteenth.rows[0].paid, '2026-12-16');
assert.equal(firstAndSixteenth.rows[0].weekday, 'Wed');
assert.equal(firstAndSixteenth.rows[1].gap, 16);
assert.equal(firstAndSixteenth.texts.perYear, '24 a year');

const fifteenthAndLast = run({ start: '2026-12-02', cycle: 'semimonthly-15-last', count: '4', weekend: 'keep', today: '2026-12-02' });
assert.equal(fifteenthAndLast.rows[0].paid, '2026-12-15');
assert.equal(fifteenthAndLast.rows[1].paid, '2026-12-31');
assert.equal(fifteenthAndLast.rows[1].gap, 16);

const monthEnd = run({ start: '2026-12-02', cycle: 'monthly-last', count: '3', weekend: 'keep', today: '2026-12-02' });
assert.equal(monthEnd.rows[0].paid, '2026-12-31');
assert.deepEqual(monthEnd.rows.map((row) => row.gap), [null, 31, 28]);
assert.equal(monthEnd.texts.perYear, '12 a year');

const sundayToFriday = run({ start: '2027-01-01', cycle: 'monthly-last', count: '3', weekend: 'before', today: '2027-01-01' });
assert.equal(sundayToFriday.rows[0].scheduled, '2027-01-31');
assert.equal(sundayToFriday.rows[0].paid, '2027-01-29');
assert.equal(sundayToFriday.next.daysUntil, 28);
assert.equal(sundayToFriday.movedCount, 2);
assert.equal(sundayToFriday.rows[2].gap, 33);

const leapMonth = run({ start: '2024-02-01', cycle: 'monthly-last', count: '2', weekend: 'keep', today: '2024-02-01' });
assert.deepEqual(leapMonth.rows.map((row) => row.paid), ['2024-02-29', '2024-03-31']);

const leapHalf = run({ start: '2024-02-01', cycle: 'semimonthly-15-last', count: '2', weekend: 'keep', today: '2024-02-01' });
assert.deepEqual(leapHalf.rows.map((row) => row.paid), ['2024-02-15', '2024-02-29']);

// ---- Boundaries.
assert.equal(run({ start: '2026-12-04', cycle: 'biweekly', count: '1', weekend: 'keep', today: '2026-12-02' }).rows.length, 1);
assert.equal(run({ start: '2026-12-04', cycle: 'weekly', count: '24', weekend: 'keep', today: '2026-12-02' }).rows.length, 24);
const earliest = run({ start: '1900-01-01', cycle: 'weekly', count: '2', weekend: 'keep', today: '1900-01-01' });
assert.equal(earliest.rows[0].weekday, 'Mon');
assert.equal(earliest.texts.until, 'today');
const latest = run({ start: '2200-12-31', cycle: 'monthly-last', count: '1', weekend: 'keep', today: '2200-12-31' });
assert.equal(latest.texts.next, 'Wed, 31 Dec 2200');
assert.equal(latest.next.daysUntil, 0);
const todayPayday = run({ start: '2026-12-02', cycle: 'biweekly', count: '1', weekend: 'keep', today: '2026-12-02' });
assert.equal(todayPayday.next.daysUntil, 0);
assert.equal(todayPayday.texts.until, 'today');
const mondayRule = run({ start: '2027-01-01', cycle: 'monthly-last', count: '2', weekend: 'after', today: '2027-01-01' });
assert.equal(mondayRule.rows[0].paid, '2027-02-01');
assert.equal(mondayRule.next.daysUntil, 31);
assert.equal(mondayRule.movedCount, 2);

// ---- Refusals.
assert.equal(failure({ start: '', cycle: 'weekly', count: '2', weekend: 'keep', today: '2026-12-02' }), 'Enter the date to start from, as YYYY-MM-DD.');
assert.equal(failure({ start: '  ', cycle: 'weekly', count: '2', weekend: 'keep', today: '2026-12-02' }), 'Enter the date to start from, as YYYY-MM-DD.');
assert.equal(failure({ start: '12/02/2026', cycle: 'weekly', count: '2', weekend: 'keep', today: '2026-12-02' }), 'Date must be written as YYYY-MM-DD, not "12/02/2026".');
assert.equal(failure({ start: '1899-12-31', cycle: 'weekly', count: '2', weekend: 'keep', today: '2026-12-02' }), 'Date must be between 1900-01-01 and 2200-12-31.');
assert.equal(failure({ start: '2026-02-30', cycle: 'weekly', count: '2', weekend: 'keep', today: '2026-12-02' }), '"2026-02-30" is not a real date: February 2026 has 28 days.');
assert.equal(failure({ start: '2026-13-01', cycle: 'weekly', count: '2', weekend: 'keep', today: '2026-12-02' }), 'Date month must be 01 to 12, not "2026-13-01".');
assert.equal(failure({ start: '2026-12-02', cycle: 'weekly', count: '', weekend: 'keep', today: '2026-12-02' }), 'Enter how many paydays to list.');
assert.equal(failure({ start: '2026-12-02', cycle: 'weekly', count: 'ten', weekend: 'keep', today: '2026-12-02' }), 'Number of paydays must be a whole number from 1 to 24, not "ten".');
assert.equal(failure({ start: '2026-12-02', cycle: 'weekly', count: '0', weekend: 'keep', today: '2026-12-02' }), 'Number of paydays must be between 1 and 24.');
assert.equal(failure({ start: '2026-12-02', cycle: 'weekly', count: '25', weekend: 'keep', today: '2026-12-02' }), 'Number of paydays must be between 1 and 24.');
assert.equal(failure({ start: '2026-12-02', cycle: 'fortnightly', count: '2', weekend: 'keep', today: '2026-12-02' }), 'Choose a pay cycle.');
assert.equal(failure({ start: '2026-12-02', cycle: 'weekly', count: '2', weekend: 'shift', today: '2026-12-02' }), 'Choose what happens when a payday falls on a weekend.');
assert.equal(failure({ start: '2200-12-31', cycle: 'monthly-last', count: '2', weekend: 'keep', today: '2200-12-31' }), OVF);
assert.ok(failure({ start: '2200-12-31', cycle: 'monthly-last', count: '1', weekend: 'keep', today: '2200-12-31' }) === null, 'the last day of 2200 is accepted');

// ---- Random sweep against the day-scanning oracle.
let seed = 20261202;
const next = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const pick = (list) => list[Math.floor(next() * list.length)];
const cycles = ['weekly', 'biweekly', 'semimonthly-1-16', 'semimonthly-15-last', 'monthly-last'];
const rules = ['keep', 'before', 'after'];
let swept = 0;
for (let index = 0; index < 600; index += 1) {
  const year = 1900 + Math.floor(next() * 296);
  const month = 1 + Math.floor(next() * 12);
  const day = 1 + Math.floor(next() * 28);
  const startMs = Date.UTC(year, month - 1, day);
  const todayMs = Math.min(Math.max(startMs + (Math.floor(next() * 1200) - 500) * DAY, Date.UTC(1900, 0, 4)), Date.UTC(2200, 11, 20));
  const input = {
    start: isoOf(startMs),
    cycle: pick(cycles),
    count: String(1 + Math.floor(next() * 24)),
    weekend: pick(rules),
    today: isoOf(todayMs),
  };
  const expected = oracle(input);
  const actual = run(input);
  assert.equal(actual.rows.length, expected.rows.length, 'row count ' + JSON.stringify(input));
  assert.deepEqual(actual.rows, expected.rows, 'rows ' + JSON.stringify(input));
  assert.equal(actual.next.paid, expected.next.paid, 'next paid ' + JSON.stringify(input));
  assert.equal(actual.next.scheduled, expected.next.scheduled, 'next scheduled ' + JSON.stringify(input));
  assert.equal(actual.next.daysUntil, expected.next.daysUntil, 'days until ' + JSON.stringify(input));
  assert.equal(actual.texts.next, expected.texts.next, 'next text ' + JSON.stringify(input));
  assert.equal(actual.texts.nextScheduled, expected.texts.nextScheduled, 'next scheduled text ' + JSON.stringify(input));
  assert.equal(actual.texts.until, expected.texts.until, 'until text ' + JSON.stringify(input));
  assert.equal(actual.texts.perYear, expected.texts.perYear, 'per-year text ' + JSON.stringify(input));
  assert.equal(actual.movedCount, expected.movedCount, 'moved count ' + JSON.stringify(input));
  swept += 1;
}
assert.equal(swept, 600);

// ---- Catalog record and its cases agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Payday Calendar Planner');
assert.equal(record.category, 'Time');
assert.equal(record.subcategory, 'Planning');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.ok(/1st and 16th/.test(record.method) && /last day/.test(record.method), 'method names the fixed-date cycles');
assert.ok(/Friday/.test(record.method) && /Monday/.test(record.method), 'method names the weekend rule');
assert.ok(/browser/.test(record.method), 'method documents local execution');
assert.equal(record.sources.length, 0, 'bespoke calendar arithmetic cites no source');

const kinds = (kind) => record.testCases.filter((one) => one.kind === kind).length;
assert.equal(record.testCases.length, 28, 'catalog case count');
assert.equal(kinds('golden'), 10, 'ten golden cases');
assert.equal(kinds('boundary'), 6, 'six boundary cases');
assert.equal(kinds('validation'), 12, 'twelve validation cases');

const aliases = {
  nextPaid: (result) => result.next.paid,
  nextScheduled: (result) => result.next.scheduled,
  nextWeekday: (result) => result.next.weekday,
  daysUntil: (result) => result.next.daysUntil,
  until: (result) => result.texts.until,
  perYear: (result) => result.perYear,
  movedCount: (result) => result.movedCount,
  rowCount: (result) => result.rows.length,
  secondGap: (result) => result.rows[1].gap,
  lastPaid: (result) => result.rows[result.rows.length - 1].paid,
};
let checked = 0;
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    checked += 1;
    continue;
  }
  const actual = run(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    const got = aliases[key] ? aliases[key](actual) : actual[key];
    assert.equal(got, expected, testCase.name + ' ' + key);
    checked += 1;
  }
}

// Slug, name and aliases are unique across every record.
const owners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!owners.has(folded)) owners.set(folded, new Set());
    owners.get(folded).add(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases)) {
  assert.deepEqual(Array.from(owners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
for (const tag of ['time', 'date-time', 'payroll', 'payday', 'pay-period', 'planning']) {
  assert.ok(record.tags.includes(tag), 'tag present: ' + tag);
}
assert.equal(catalog.tools.length, 2696, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2435, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Time').length, 65, 'Time count');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 8, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label for="start-date">/.test(html), 'the start date has a label');
assert.ok(/<label for="cycle">/.test(html), 'the cycle has a label');
assert.ok(/<label for="count">/.test(html), 'the count has a label');
assert.ok(/<label for="weekend">/.test(html), 'the weekend rule has a label');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.equal((html.match(/<form/g) || []).length, 1, 'one form');
assert.equal((html.match(/<h1>/g) || []).length, 1, 'one heading');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('payday calendar planner: ' + swept + ' swept cases, ' + checked + ' catalog assertions');
