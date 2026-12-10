/* Decimal time converter: the exact 125/108 and 108/125 relations checked with
   integer BigInt arithmetic, the published ten-hour table replayed, a full-day
   sweep of the clock panel, the reverse panel, validation messages, the catalog
   cases and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'decimal-time-converter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* decimal-time-core:start */';
const endMarker = '/* decimal-time-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = DecimalTimeCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.compute(input));
const failure = (input) => {
  try { C.compute(input); } catch (error) { return error.message; }
  return null;
};
const pad = (value, width) => String(value).padStart(width, '0');

// ---- The definition: ten hours of a hundred minutes of a hundred seconds.
assert.equal(C.DAY_SI_MS, 86400000);
assert.equal(C.DAY_DECIMAL_MS, 100000000);
assert.equal(C.DECIMAL_SECONDS_PER_DAY, 100000);
assert.equal(C.DECIMAL_HOURS_PER_DAY, 10);
assert.equal(C.DECIMAL_MINUTES_PER_HOUR, 100);
assert.equal(C.DECIMAL_SECONDS_PER_MINUTE, 100);
assert.equal(C.SI_SECONDS_PER_DECIMAL_SECOND, 0.864);
assert.equal(86400 / 100000, 0.864, 'the decimal second falls out of the two day lengths');

// ---- An independent conversion in exact integer arithmetic (round half up).
const decimalMsFromSi = (siMs) => Number((BigInt(siMs) * 125n + 54n) / 108n);
const siMsFromDecimal = (decimalMs) =>
  Number((BigInt(decimalMs) * 216n + 125n) / 250n); // * 108/125, rounded half up
const decimalString = (decimalMs) => {
  const hours = Math.floor(decimalMs / 10000000);
  const rest = decimalMs - hours * 10000000;
  const minutes = Math.floor(rest / 100000);
  const secondMs = rest - minutes * 100000;
  const seconds = Math.floor(secondMs / 1000);
  const millis = secondMs - seconds * 1000;
  return hours + 'h ' + pad(minutes, 2) + 'm ' + pad(seconds, 2)
    + (millis ? '.' + String(pad(millis, 3)).replace(/0+$/, '') : '') + 's';
};
const clockString = (siMs) => {
  const total = Math.round(siMs);
  const millis = total % 1000;
  return pad(Math.floor(total / 3600000), 2) + ':' + pad(Math.floor(total / 60000) % 60, 2)
    + ':' + pad(Math.floor(total / 1000) % 60, 2)
    + (millis ? '.' + String(pad(millis, 3)).replace(/0+$/, '') : '');
};

// ---- The published ten-hour table, row by row (0:00 is 00:00, 1:00 is 02:24 ...).
const PUBLISHED = [
  ['0:00', '00:00:00'], ['1:00', '02:24:00'], ['2:00', '04:48:00'], ['3:00', '07:12:00'],
  ['4:00', '09:36:00'], ['5:00', '12:00:00'], ['6:00', '14:24:00'], ['7:00', '16:48:00'],
  ['8:00', '19:12:00'], ['9:00', '21:36:00']
];
const marks = Array.from(C.hourMarks(), (row) => plain(row));
assert.equal(marks.length, 10);
marks.forEach((row, index) => {
  assert.equal(row.decimal, PUBLISHED[index][0], 'decimal hour label ' + index);
  assert.equal(row.clock, PUBLISHED[index][1], 'clock time of decimal hour ' + index);
  assert.equal(row.fraction, index * 10, 'fraction of the day ' + index);
  const converted = run({ decimal: PUBLISHED[index][0] + ':00' });
  assert.equal(converted.clockText, PUBLISHED[index][1], 'reverse panel row ' + index);
  assert.equal(converted.dayFraction, index * 10, 'reverse day fraction ' + index);
});
// Each published row is 2.4 SI hours further along the day.
for (let index = 1; index < PUBLISHED.length; index += 1) {
  assert.equal(marks[index].fraction - marks[index - 1].fraction, 10);
  assert.equal(run({ decimal: PUBLISHED[index][0] + ':00' }).siSeconds
    - run({ decimal: PUBLISHED[index - 1][0] + ':00' }).siSeconds, 8640);
}

// ---- A whole-day sweep of the clock panel against the exact integer relation.
let swept = 0;
for (let second = 0; second < 86400; second += 1) {
  const siMs = second * 1000;
  const decimalMs = decimalMsFromSi(siMs);
  const got = run({ clock: clockString(siMs) });
  assert.equal(got.decimalText, decimalString(decimalMs), 'sweep ' + second + ' decimal text');
  assert.equal(got.decimalSeconds, decimalMs / 1000, 'sweep ' + second + ' decimal seconds');
  assert.equal(got.clockText, clockString(siMs), 'sweep ' + second + ' echoed clock');
  assert.ok(Math.abs(got.dayFraction - siMs / 864000) <= 0.0001, 'sweep ' + second + ' fraction');
  assert.ok(Math.abs(got.decimalHours - decimalMs / 10000000) <= 1e-6, 'sweep ' + second + ' decimal hours');
  swept += 1;
}
assert.equal(swept, 86400, 'every second of the day was converted');

// ---- Round trips: clock -> decimal -> clock within a millisecond, decimal -> clock -> decimal exactly.
let seed = 20261209;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
let roundTrips = 0;
for (let trial = 0; trial < 3000; trial += 1) {
  const siMs = Math.floor(random() * 86400) * 1000;
  const decimalMs = Math.round(run({ clock: clockString(siMs) }).decimalSeconds * 1000);
  const back = siMsFromDecimal(decimalMs);
  assert.ok(Math.abs(back - siMs) <= 1, 'clock round trip ' + siMs + ' -> ' + back);
  roundTrips += 1;
}
for (let hours = 0; hours < 10; hours += 1) {
  for (let minutes = 0; minutes < 100; minutes += 7) {
    for (let seconds = 0; seconds < 100; seconds += 11) {
      const decimalMs = ((hours * 100 + minutes) * 100 + seconds) * 1000;
      assert.equal(BigInt(decimalMs) * 108n % 125n, 0n, 'a whole decimal second lands on a whole SI millisecond');
      const converted = run({ decimal: hours + ':' + pad(minutes, 2) + ':' + pad(seconds, 2) });
      assert.equal(converted.clockText, clockString(siMsFromDecimal(decimalMs)));
      assert.equal(converted.decimalText, hours + ':' + pad(minutes, 2) + ':' + pad(seconds, 2));
      assert.equal(converted.siSeconds, siMsFromDecimal(decimalMs) / 1000);
      roundTrips += 1;
    }
  }
}
assert.ok(roundTrips > 3000, 'round trips were exercised');

// ---- Golden values, including the boundary strings.
assert.deepEqual(run({ clock: '12:00:00' }), {
  mode: 'clock', decimalText: '5h 00m 00s', clockText: '12:00:00',
  decimalHours: 5, decimalSeconds: 50000, siSeconds: 43200, dayFraction: 50
});
assert.deepEqual(run({ decimal: '5:00:00' }), {
  mode: 'decimal', decimalText: '5:00:00', clockText: '12:00:00',
  decimalHours: 5, decimalSeconds: 50000, siSeconds: 43200, dayFraction: 50
});
assert.deepEqual(run({ clock: '13:30:00' }), {
  mode: 'clock', decimalText: '5h 62m 50s', clockText: '13:30:00',
  decimalHours: 5.625, decimalSeconds: 56250, siSeconds: 48600, dayFraction: 56.25
});
assert.equal(run({ clock: '13:30' }).decimalText, '5h 62m 50s', 'seconds are optional');
assert.equal(run({ clock: '13:30:00.5' }).decimalText, '5h 62m 50.579s', 'a fraction on the seconds is honoured');
assert.equal(run({ decimal: '5:62:50' }).clockText, '13:30:00');
assert.equal(run({ clock: '23:59:59' }).decimalText, '9h 99m 98.843s');
assert.equal(run({ decimal: '9:99:99' }).clockText, '23:59:59.136');
assert.equal(run({ decimal: '0:00:01' }).clockText, '00:00:00.864');
assert.equal(run({ clock: '00:00:01' }).decimalText, '0h 00m 01.157s');

// ---- Validation messages are the page's own wording.
assert.equal(failure({}), 'Enter a clock time or a decimal time.');
assert.equal(failure({ clock: '' }), 'Enter a clock time.');
assert.equal(failure({ clock: '   ' }), 'Enter a clock time.');
assert.equal(failure({ clock: 'half past two' }), 'Write the clock time as HH:MM or HH:MM:SS, such as 13:30.');
assert.equal(failure({ clock: '2400' }), 'Write the clock time as HH:MM or HH:MM:SS, such as 13:30.');
assert.equal(failure({ clock: '24:00' }), 'Clock hours run 00 to 23 and minutes and seconds 00 to 59.');
assert.equal(failure({ clock: '12:60:00' }), 'Clock hours run 00 to 23 and minutes and seconds 00 to 59.');
assert.equal(failure({ clock: '12:00:60' }), 'Clock hours run 00 to 23 and minutes and seconds 00 to 59.');
assert.equal(failure({ decimal: '' }), 'Enter a decimal time.');
assert.equal(failure({ decimal: '5.375' }), 'Write the decimal time as H:MM or H:MM:SS, such as 5:37:30.');
assert.equal(failure({ decimal: '10:00' }), 'Decimal hours run 0 to 9 and decimal minutes and seconds 00 to 99.');
assert.equal(failure({ decimal: '0:100' }), 'Write the decimal time as H:MM or H:MM:SS, such as 5:37:30.');
assert.equal(failure({ clock: ' 12:00 ' }), null, 'spaces around a clock time are ignored');
assert.equal(failure({ decimal: ' 5:00 ' }), null, 'spaces around a decimal time are ignored');

// ---- Catalog record, its cases and the counts.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
assert.equal(catalog.tools.length, 2857, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2596, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Time').length, 71, 'Time count');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Decimal Time Converter');
assert.equal(record.category, 'Time');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.ok(record.method.includes('100,000'), 'method states the decimal day length');
assert.ok(record.method.includes('0.864'), 'method states the decimal second');
assert.ok(record.method.includes('browser'), 'method documents local execution');
assert.ok(record.guidance.length > 80, 'guidance explains when to use it');
assert.ok(record.description.length > 80, 'description is descriptive');
assert.equal(record.sources.length, 1, 'one source is cited');
assert.match(record.sources[0].url, /^https:\/\/en\.wikipedia\.org\/wiki\/Decimal_time$/, 'the decimal time article is cited');
assert.ok(record.sources[0].title.length > 40, 'the source names the document and the parts used');
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(record.testCases.length, 18, 'catalog case count');
assert.equal(kinds('golden'), 6, 'six golden cases');
assert.equal(kinds('boundary'), 4, 'four boundary cases');
assert.equal(kinds('validation'), 8, 'eight validation cases');
for (const testCase of record.testCases) {
  if (testCase.expectedError) {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  assert.deepEqual(run(testCase.input), testCase.expected, testCase.name);
}

// ---- The new record's keys must not collide with any other record's.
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
for (const tag of ['decimal time', 'french revolution', 'metric time', 'clock']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');

// ---- Page contract: shared assets, labelled controls, announcements.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 10, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label for="in-clock">24-hour clock time<\/label>/.test(html), 'the clock input has a real label');
assert.ok(/<label for="in-decimal">Decimal time<\/label>/.test(html), 'the decimal input has a real label');
assert.ok(/<form id="clock-form" novalidate>/.test(html), 'the clock form does not native-validate');
assert.ok(/<form id="decimal-form" novalidate>/.test(html), 'the decimal form does not native-validate');
assert.ok(/<p class="err" id="err" role="alert" aria-live="polite">/.test(html), 'errors are announced');
assert.ok(/aria-live="polite" aria-atomic="true"/.test(html), 'results are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'the inputs keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/addEventListener\("input"/.test(html), 'an edit clears the message');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('decimal time: 10 published hour rows, 86,400 converted seconds, '
  + roundTrips + ' round trips, 18 catalog cases and the page contract pass');
