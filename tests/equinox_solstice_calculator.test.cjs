/* Equinox and solstice times: Meeus's mean-event polynomials and 24 periodic
   terms, Delta T, the published U.S. Naval Observatory table for 2016-2036,
   season labels, validation messages, catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'equinox-solstice-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* seasons-core:start */';
const endMarker = '/* seasons-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = SeasonsCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const events = (year) => Array.from(C.compute({ year }).events, (event) => plain(event));
const utcList = (year) => events(year).map((event) => event.utcText);
const failure = (fn) => {
  try { fn(); } catch (error) { return error.message; }
  return null;
};
const fail = (year) => failure(() => C.compute({ year }));

// ---- The published tables behind the algorithm.
assert.equal(C.MIN_YEAR, 1900);
assert.equal(C.MAX_YEAR, 2100);
assert.equal(C.PERIODIC_TERMS.length, 24, 'Meeus lists 24 periodic terms');
assert.equal(C.MEAN_TERMS.length, 4, 'one mean polynomial per event');
assert.deepEqual(plain(C.MEAN_TERMS[0]), [2451623.80984, 365242.37404, 0.05169, -0.00411, -0.00057]);
assert.deepEqual(plain(C.MEAN_TERMS[1]), [2451716.56767, 365241.62603, 0.00325, 0.00888, -0.00030]);
assert.deepEqual(plain(C.MEAN_TERMS[2]), [2451810.21715, 365242.01767, -0.11575, 0.00337, 0.00078]);
assert.deepEqual(plain(C.MEAN_TERMS[3]), [2451900.05952, 365242.74049, -0.06223, -0.00823, 0.00032]);
assert.deepEqual(plain(C.PERIODIC_TERMS[0]), [485, 324.96, 1934.136]);
assert.deepEqual(plain(C.PERIODIC_TERMS[23]), [8, 15.45, 16859.074]);
assert.deepEqual(Array.from(C.EVENTS, (event) => event.id), ['march', 'june', 'september', 'december']);
assert.deepEqual(Array.from(C.EVENTS, (event) => event.north), ['Spring', 'Summer', 'Autumn', 'Winter']);
assert.deepEqual(Array.from(C.EVENTS, (event) => event.south), ['Autumn', 'Winter', 'Spring', 'Summer']);

// ---- Delta T is the Espenak-Meeus value for the year.
assert.ok(Math.abs(C.deltaTSeconds(1900) + 2.79) < 0.01, 'Delta T in 1900');
assert.ok(Math.abs(C.deltaTSeconds(2000) - 63.86) < 0.01, 'Delta T in 2000');
assert.ok(C.deltaTSeconds(2026) > 70 && C.deltaTSeconds(2026) < 80, 'Delta T in the 2020s');
assert.ok(C.deltaTSeconds(2100) > 190 && C.deltaTSeconds(2100) < 215, 'Delta T in 2100');
assert.ok(C.deltaTSeconds(2100) > C.deltaTSeconds(2000), 'Delta T grows across the range');

// ---- The formula is re-derived here, independent of the page core.
const DEG = Math.PI / 180;
const meanJde = (index, year) => {
  const term = [
    [2451623.80984, 365242.37404, 0.05169, -0.00411, -0.00057],
    [2451716.56767, 365241.62603, 0.00325, 0.00888, -0.00030],
    [2451810.21715, 365242.01767, -0.11575, 0.00337, 0.00078],
    [2451900.05952, 365242.74049, -0.06223, -0.00823, 0.00032]
  ][index];
  const y = (year - 2000) / 1000;
  return ((term[4] * y + term[3]) * y + term[2]) * y * y + term[1] * y + term[0];
};
const periodic = [
  [485, 324.96, 1934.136], [203, 337.23, 32964.467], [199, 342.08, 20.186],
  [182, 27.85, 445267.112], [156, 73.14, 45036.886], [136, 171.52, 22518.443],
  [77, 222.54, 65928.934], [74, 296.72, 3034.906], [70, 243.58, 9037.513],
  [58, 119.81, 33718.147], [52, 297.17, 150.678], [50, 21.02, 2281.226],
  [45, 247.54, 29929.562], [44, 325.15, 31555.956], [29, 60.93, 4443.417],
  [18, 155.12, 67555.328], [17, 288.79, 4562.452], [16, 198.04, 62894.029],
  [14, 199.76, 31436.921], [12, 95.39, 14577.848], [12, 287.11, 31931.756],
  [12, 320.81, 34777.259], [9, 227.73, 1222.114], [8, 15.45, 16859.074]
];
const jdeOf = (index, year) => {
  const base = meanJde(index, year);
  const t = (base - 2451545.0) / 36525;
  const w = (35999.373 * t - 2.47) * DEG;
  const scale = 1 + 0.0334 * Math.cos(w) + 0.0007 * Math.cos(2 * w);
  const sum = periodic.reduce((total, term) => total
    + term[0] * Math.cos((term[1] + term[2] * t) * DEG), 0);
  return base + 0.00001 * sum / scale;
};
const utcOf = (index, year) => {
  const jd = jdeOf(index, year) - C.deltaTSeconds(year + index * 0.25) / 86400;
  const stamp = new Date(Math.round((jd - 2440587.5) * 1440) * 60000);
  const pad = (value, width) => String(value).padStart(width, '0');
  return pad(stamp.getUTCFullYear(), 4) + '-' + pad(stamp.getUTCMonth() + 1, 2)
    + '-' + pad(stamp.getUTCDate(), 2) + ' ' + pad(stamp.getUTCHours(), 2)
    + ':' + pad(stamp.getUTCMinutes(), 2) + ' UTC';
};
const ROUNDED = [];
let seed = 20261208;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
for (let index = 0; index < 600; index += 1) {
  const year = 1900 + Math.floor(random() * 201);
  const position = Math.floor(random() * 4);
  assert.equal(utcList(year)[position], utcOf(position, year), 'year ' + year + ' event ' + position);
  ROUNDED.push(year);
}
assert.equal(ROUNDED.length, 600);

// ---- Published U.S. Naval Observatory times, 2016-2036, in UT.
// (The USNO and Wikipedia tables round a handful of values differently by one
// minute, so each comparison allows 90 seconds and requires the same date.)
const PUBLISHED = {
  2016: ['03-20 04:31', '06-20 22:35', '09-22 14:21', '12-21 10:45'],
  2017: ['03-20 10:29', '06-21 04:25', '09-22 20:02', '12-21 16:29'],
  2018: ['03-20 16:15', '06-21 10:07', '09-23 01:54', '12-21 22:22'],
  2019: ['03-20 21:58', '06-21 15:54', '09-23 07:50', '12-22 04:19'],
  2020: ['03-20 03:50', '06-20 21:43', '09-22 13:31', '12-21 10:03'],
  2021: ['03-20 09:37', '06-21 03:32', '09-22 19:21', '12-21 15:59'],
  2022: ['03-20 15:33', '06-21 09:14', '09-23 01:04', '12-21 21:48'],
  2023: ['03-20 21:25', '06-21 14:58', '09-23 06:50', '12-22 03:28'],
  2024: ['03-20 03:07', '06-20 20:51', '09-22 12:44', '12-21 09:20'],
  2025: ['03-20 09:01', '06-21 02:42', '09-22 18:19', '12-21 15:03'],
  2026: ['03-20 14:46', '06-21 08:24', '09-23 00:05', '12-21 20:50'],
  2027: ['03-20 20:25', '06-21 14:11', '09-23 06:02', '12-22 02:43'],
  2028: ['03-20 02:17', '06-20 20:02', '09-22 11:45', '12-21 08:20'],
  2029: ['03-20 08:01', '06-21 01:48', '09-22 17:37', '12-21 14:14'],
  2030: ['03-20 13:51', '06-21 07:31', '09-22 23:27', '12-21 20:09'],
  2031: ['03-20 19:41', '06-21 13:17', '09-23 05:15', '12-22 01:56'],
  2032: ['03-20 01:23', '06-20 19:09', '09-22 11:11', '12-21 07:57'],
  2033: ['03-20 07:23', '06-21 01:01', '09-22 16:52', '12-21 13:45'],
  2034: ['03-20 13:18', '06-21 06:45', '09-22 22:41', '12-21 19:35'],
  2035: ['03-20 19:03', '06-21 12:33', '09-23 04:39', '12-22 01:31'],
  2036: ['03-20 01:02', '06-20 18:31', '09-22 10:23', '12-21 07:12']
};
let compared = 0;
for (const [year, row] of Object.entries(PUBLISHED)) {
  const got = events(Number(year));
  row.forEach((text, index) => {
    const datePart = text.split(' ')[0];
    const timePart = text.split(' ')[1];
    const month = Number(datePart.split('-')[0]);
    const day = Number(datePart.split('-')[1]);
    const hour = Number(timePart.split(':')[0]);
    const minute = Number(timePart.split(':')[1]);
    const want = Date.UTC(Number(year), month - 1, day, hour, minute);
    const delta = got[index].epochMs - want;
    assert.ok(Math.abs(delta) <= 90000, year + ' event ' + index + ' is within 90 s of the published time');
    assert.equal(new Date(got[index].epochMs).getUTCDate(), day, year + ' event ' + index + ' falls on the published day');
    compared += 1;
  });
}
assert.equal(compared, 84, 'every published row was compared');

// ---- Ordering, the year label and the exact 2026 values.
for (const year of [1900, 1901, 1999, 2000, 2024, 2026, 2027, 2099, 2100]) {
  const list = events(year);
  assert.equal(list.length, 4);
  for (let index = 1; index < list.length; index += 1) {
    assert.ok(list[index].epochMs > list[index - 1].epochMs, 'events run in order in ' + year);
  }
  assert.equal(list[0].utcText.slice(0, 4), String(year));
  assert.ok(list[0].month === 3 || list[0].month === 4, 'the March equinox is in March or April');
  assert.ok(list[2].month === 9, 'the September equinox is in September');
  assert.equal(list[1].seasonNorth, 'Summer');
  assert.equal(list[1].seasonSouth, 'Winter');
}
assert.deepEqual(utcList(2026), [
  '2026-03-20 14:46 UTC', '2026-06-21 08:25 UTC', '2026-09-23 00:05 UTC', '2026-12-21 20:50 UTC'
]);
const first = events(2026)[0];
assert.equal(first.label, 'March equinox');
assert.equal(first.dateText, '20 Mar 2026');
assert.equal(first.timeText, '14:46 UTC');
assert.equal(first.seasonNorth, 'Spring');
assert.equal(first.seasonSouth, 'Autumn');
assert.ok(Number.isInteger(first.epochMs));

// ---- Validation messages are the page's own wording.
assert.equal(fail(''), 'Enter a year.');
assert.equal(fail('   '), 'Enter a year.');
assert.equal(fail('26'), 'Enter the year as a four-digit number, such as 2026.');
assert.equal(fail('2026.5'), 'Enter the year as a four-digit number, such as 2026.');
assert.equal(fail('spring'), 'Enter the year as a four-digit number, such as 2026.');
assert.equal(fail('1800'), 'Enter a year from 1900 to 2100.');
assert.equal(fail('2101'), 'Enter a year from 1900 to 2100.');
assert.equal(fail(2026.5), 'Enter the year as a whole number, such as 2026.');
assert.equal(fail(1899), 'Enter a year from 1900 to 2100.');
assert.equal(fail(' 2026 '), null, 'spaces around a year are ignored');
assert.equal(fail(2026), null, 'a number is accepted');
assert.equal(fail('1900'), null, 'the earliest year is accepted');
assert.equal(fail('2100'), null, 'the latest year is accepted');
assert.equal(failure(() => C.compute({})), 'Enter a year.', 'a missing year is not silently defaulted');

// ---- Catalog record and its cases must agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
assert.equal(catalog.tools.length, 2892, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, 2631, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Time').length, 72, 'Time count');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Equinox & Solstice Calculator');
assert.equal(record.category, 'Time');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.ok(record.method.includes('browser'), 'method documents local execution');
assert.ok(record.method.includes('Meeus'), 'method names the algorithm');
assert.ok(record.method.includes('Delta T'), 'method explains the time-scale correction');
assert.ok(record.method.includes('2451623.80984'), 'method states the March equinox polynomial');
assert.ok(record.guidance.length > 80, 'guidance explains when to use it');
assert.ok(record.description.length > 80, 'description is descriptive');
assert.ok(record.sources.length >= 3, 'sources are cited');
for (const source of record.sources) {
  assert.ok(source.title.length > 20, 'a source names the document and the part used');
  assert.match(source.url, /^https:\/\//, 'every source has an absolute https URL');
}
assert.ok(record.sources.some((source) => source.url.includes('eclipse.gsfc.nasa.gov')), 'the Delta T polynomials are cited');
assert.ok(record.sources.some((source) => source.url.includes('aa.usno.navy.mil')), 'the published times are cited');
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(record.testCases.length, 16, 'catalog case count');
assert.equal(kinds('golden'), 5, 'five golden cases');
assert.equal(kinds('boundary'), 5, 'five boundary cases');
assert.equal(kinds('validation'), 6, 'six validation cases');
for (const testCase of record.testCases) {
  if (testCase.expectedError) {
    assert.equal(fail(testCase.input.year), testCase.expectedError, testCase.name);
    continue;
  }
  assert.deepEqual(utcList(testCase.input.year), testCase.expected.utc, testCase.name);
}

// The new record's slug, name and aliases must not collide with any other record.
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
for (const tag of ['astronomy', 'equinox', 'solstice', 'seasons']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');

// ---- Page contract: shared assets, labelled control, announcement.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 4, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label for="year">Year<\/label>/.test(html), 'the year input has a real label');
assert.ok(/<form id="seasons-form" novalidate>/.test(html), 'the form is a real form and does not native-validate');
assert.ok(/<div class="err" id="err" role="alert" aria-live="polite">/.test(html), 'errors are announced');
assert.ok(/aria-live="polite" aria-atomic="true"/.test(html), 'results are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'the input keeps a touch-sized target');
assert.ok(/min-height:44px/.test(html) && /focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/addEventListener\("input"/.test(html), 'the result follows typing');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('equinox & solstice: 84 published USNO times, 600 re-derived instants, 16 catalog cases and the page contract pass');
