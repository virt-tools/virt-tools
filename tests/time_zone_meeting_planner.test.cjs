/* Time zone meeting planner: a fixed-offset model of every listed city, a
   seeded sweep across DST-free dates, the recorded daylight-saving facts, the
   catalog replay and the page's offline contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'time-zone-meeting-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* time-zone-meeting-planner-core:start */';
const endMarker = '/* time-zone-meeting-planner-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|fetch\(|localStorage|navigator\./.test(core), 'the core stays free of DOM and network access');
const sandbox = { module: {}, Intl };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = TimeZoneMeetingPlannerCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.plan(input));
const failure = (input) => {
  try { C.plan(input); } catch (error) { return error.message; }
  return null;
};

// ---- An independent fixed-offset model. Each city's offset in minutes is
// taken from published IANA rules for a winter and a summer date; only dates
// in January, February, July and December are compared with it.
const OFFSETS = {
  sf: [-480, -420], den: [-420, -360], chi: [-360, -300], nyc: [-300, -240],
  sao: [-180, -180], lon: [0, 60], ber: [60, 120], lag: [60, 60],
  dub: [240, 240], mum: [330, 330], sin: [480, 480], sha: [480, 480],
  tok: [540, 540], syd: [660, 600], akl: [780, 720], utc: [0, 0]
};
const pad = (n) => (n < 10 ? '0' + n : String(n));
const clock = (hour, minute) => pad(hour) + ':' + pad(minute);

function offsetFor(id, month) {
  return OFFSETS[id][month === 7 ? 1 : 0];
}

function model(input) {
  const [year, month, day] = input.date.split('-').map(Number);
  const zones = [];
  for (const id of input.zones) if (!zones.includes(id)) zones.push(id);
  const start = Number(input.start);
  const end = Number(input.end);
  const rows = [];
  const windows = [];
  for (let hour = 0; hour < 24; hour += 1) {
    const cells = [];
    let all = true;
    for (const id of zones) {
      const minutes = (hour * 60 + offsetFor(id, month) + 2880) % 1440;
      const localHour = Math.floor(minutes / 60);
      const localMinute = minutes % 60;
      const dayShift = Math.floor((hour * 60 + offsetFor(id, month)) / 1440);
      const inHours = minutes >= start * 60 && minutes < end * 60;
      if (!inHours) all = false;
      cells.push({ time: clock(localHour, localMinute), inHours, dayShift });
    }
    rows.push({ hour, label: clock(hour, 0), cells, all });
    if (all) {
      const last = windows[windows.length - 1];
      if (last && last.to === hour) last.to = hour + 1;
      else windows.push({ from: hour, to: hour + 1 });
    }
  }
  return {
    rows,
    overlapHours: rows.filter((row) => row.all).length,
    windows: windows.map((window) => clock(window.from, 0) + '\u2013' + clock(window.to, 0) + ' UTC'),
    zones,
    year
  };
}

// ---- Every listed city keeps its expected offset and day marker. The page
// accepts six cities per plan, so each city is checked on its own.
assert.deepEqual(plain(C.ZONES).map((zone) => zone.id), Object.keys(OFFSETS), 'the core lists all sixteen cities');
const cityCount = Object.keys(OFFSETS).length;
for (let index = 0; index < cityCount; index += 1) {
  const id = Object.keys(OFFSETS)[index];
  const input = { date: '2026-01-15', start: '9', end: '17', zones: [id] };
  const result = run(input);
  const expected = model(input);
  for (let hour = 0; hour < 24; hour += 1) {
    const cell = result.rows[hour].cells[0];
    const want = expected.rows[hour].cells[0];
    assert.equal(cell.time, want.time, 'winter cell ' + id + ' ' + hour);
    assert.equal(cell.inHours, want.inHours, 'winter in-hours ' + id + ' ' + hour);
    assert.equal(cell.dayShift, want.dayShift, 'winter day shift ' + id + ' ' + hour);
  }
}

// ---- A seeded sweep across DST-free months, random hours and city sets.
function makeRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
const random = makeRandom(20261218);
const ids = Object.keys(OFFSETS);
const months = [1, 2, 7, 12];
let compared = 0;
for (let iteration = 0; iteration < 300; iteration += 1) {
  const month = months[Math.floor(random() * months.length)];
  const day = 1 + Math.floor(random() * 28);
  const startHour = Math.floor(random() * 22);
  const endHour = startHour + 1 + Math.floor(random() * (23 - startHour));
  const count = 1 + Math.floor(random() * 6);
  const zones = [];
  while (zones.length < count) {
    const id = ids[Math.floor(random() * ids.length)];
    if (!zones.includes(id)) zones.push(id);
  }
  const input = {
    date: '2026-' + pad(month) + '-' + pad(day),
    start: String(startHour),
    end: String(endHour),
    zones
  };
  const result = run(input);
  const expected = model(input);
  assert.equal(result.overlapHours, expected.overlapHours, 'overlap ' + JSON.stringify(input));
  assert.deepEqual(result.windows.map((window) => window.label), expected.windows, 'windows ' + JSON.stringify(input));
  for (let hour = 0; hour < 24; hour += 1) {
    assert.deepEqual(
      result.rows[hour].cells.map((cell) => [cell.time, cell.inHours, cell.dayShift]),
      expected.rows[hour].cells.map((cell) => [cell.time, cell.inHours, cell.dayShift]),
      'row ' + hour + ' ' + JSON.stringify(input)
    );
  }
  compared += 1;
}

// ---- Daylight-saving facts, read from the browser's IANA data.
const spring = run({ date: '2026-03-08', start: '0', end: '23', zones: ['nyc'] });
assert.equal(spring.rows[6].cells[0].time, '01:00', 'New York 06:00Z is 01:00');
assert.equal(spring.rows[7].cells[0].time, '03:00', 'New York skips 02:00 when it springs forward');
assert.equal(spring.rows[8].cells[0].time, '04:00', 'New York 08:00Z is 04:00');
assert.deepEqual(spring.daylightShifts, ['New York'], 'the spring change is reported');
const autumn = run({ date: '2026-11-01', start: '0', end: '23', zones: ['nyc'] });
assert.equal(autumn.rows[5].cells[0].time, '01:00', 'New York repeats 01:00 at 05:00Z');
assert.equal(autumn.rows[6].cells[0].time, '01:00', 'New York repeats 01:00 at 06:00Z');
assert.equal(autumn.rows[7].cells[0].time, '02:00', 'New York 07:00Z is 02:00');
assert.deepEqual(autumn.daylightShifts, ['New York'], 'the autumn change is reported');
const london = run({ date: '2026-03-29', start: '0', end: '23', zones: ['lon'] });
assert.equal(london.rows[0].cells[0].time, '00:00', 'London is still on GMT at midnight');
assert.equal(london.rows[1].cells[0].time, '02:00', 'London jumps from 01:00 to 02:00 at 01:00Z');
assert.deepEqual(london.daylightShifts, ['London']);
const quietDay = run({ date: '2026-06-15', start: '9', end: '17', zones: ['nyc', 'lon', 'tok'] });
assert.deepEqual(quietDay.daylightShifts, [], 'a date with no change reports no shift');

// ---- Validation: each refusal names the problem.
const M = C.MESSAGES;
assert.equal(failure({ date: '', start: '9', end: '17', zones: ['nyc'] }), M.date, 'empty date');
assert.equal(failure({ date: '2026-02-30', start: '9', end: '17', zones: ['nyc'] }), M.date, 'impossible date');
assert.equal(failure({ date: '1969-12-31', start: '9', end: '17', zones: ['nyc'] }), M.date, 'before 1970');
assert.equal(failure({ date: '2101-01-01', start: '9', end: '17', zones: ['nyc'] }), M.date, 'after 2100');
assert.equal(failure({ date: '18-12-2026', start: '9', end: '17', zones: ['nyc'] }), M.date, 'day-first date');
assert.equal(failure({ date: '2026-01-15', start: '17', end: '9', zones: ['nyc'] }), M.hours, 'end before start');
assert.equal(failure({ date: '2026-01-15', start: '9', end: '9', zones: ['nyc'] }), M.hours, 'empty working day');
assert.equal(failure({ date: '2026-01-15', start: '9', end: '24', zones: ['nyc'] }), M.hours, 'hour 24');
assert.equal(failure({ date: '2026-01-15', start: '-1', end: '17', zones: ['nyc'] }), M.hours, 'negative hour');
assert.equal(failure({ date: '2026-01-15', start: '9', end: '17', zones: [] }), M.cities, 'no cities');
assert.equal(failure({ date: '2026-01-15', start: '9', end: '17', zones: ['sf', 'nyc', 'lon', 'ber', 'tok', 'syd', 'mum'] }), M.cities, 'seven cities');
assert.equal(failure({ date: '2026-01-15', start: '9', end: '17', zones: ['nyc', 'atlantis'] }), M.unknown, 'unknown city');
const repeated = run({ date: '2026-12-18', start: '9', end: '17', zones: ['nyc', 'nyc', 'lon'] });
assert.equal(repeated.zones.length, 2, 'a repeated city counts once');

// ---- Catalog replay: every case in the shipped record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(entry.category, 'Time', 'category');
assert.equal(entry.subcategory, 'Planning', 'subcategory');
assert.equal(entry.risk, 'low', 'risk');
assert.equal(entry.maturity, 'draft', 'maturity');
assert.equal(entry.listed, true, 'listed');
assert.ok(entry.method.length > 1200, 'the method explains the grid');
assert.equal(entry.sources.length, 1, 'one source');
assert.equal(entry.sources[0].url, 'https://www.iana.org/time-zones', 'the source is the IANA database');
assert.equal(entry.testCases.length, 34, 'all catalog cases shipped');
const kinds = (kind) => entry.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(kinds('golden'), 10, 'golden cases');
assert.equal(kinds('boundary'), 10, 'boundary cases');
assert.equal(kinds('daylight'), 5, 'daylight cases');
assert.equal(kinds('validation'), 9, 'validation cases');
for (const testCase of entry.testCases) {
  if (testCase.expected.expectedError !== undefined) {
    assert.ok(failure(testCase.input), testCase.name + ' must be refused');
    continue;
  }
  const result = run(testCase.input);
  for (const [key, value] of Object.entries(testCase.expected)) {
    const actual = key === 'windows' ? result.windows.map((window) => window.label) : result[key];
    assert.deepEqual(actual, value, testCase.name + ' ' + key);
  }
  if (testCase.kind !== 'daylight') {
    const expected = model(testCase.input);
    assert.equal(result.overlapHours, expected.overlapHours, testCase.name + ' overlap against the model');
    assert.deepEqual(result.windows.map((window) => window.label), expected.windows, testCase.name + ' windows against the model');
  }
}

// ---- Uniqueness: no other record claims this slug, name or alias.
const keyOwners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!keyOwners.has(folded)) keyOwners.set(folded, new Set());
    keyOwners.get(folded).add(tool.slug);
  }
}
for (const key of [entry.slug, entry.name].concat(entry.aliases)) {
  assert.deepEqual(Array.from(keyOwners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'aliases are internally unique');
assert.equal(new Set(entry.tags).size, entry.tags.length, 'tags are internally unique');
for (const tag of ['time', 'time-zone', 'meeting', 'scheduling', 'overlap', 'working-hours']) {
  assert.ok(entry.tags.includes(tag), 'new tag present: ' + tag);
}
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const haystack = [tool.slug, tool.name, tool.description, (tool.aliases || []).join(' ')]
    .join(' ').toLowerCase();
  assert.ok(!/time zone meeting|meeting planner|time zone overlap|working hours overlap|cross time zone/.test(haystack),
    'no duplicate capability: ' + tool.slug);
}

// ---- The page stays self-contained, offline, keyboard accessible and mobile safe.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'page must not use the network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'page must not load remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'page must not load remote styles');
assert.ok(!/https?:\/\/(?!www\.w3\.org\/)/.test(html), 'page must not link off-site');
assert.ok(html.includes('<form id="mtg-form"'), 'form missing');
assert.ok(html.includes('<div id="site-header"></div>'), 'shared header hook missing');
assert.ok(html.includes('aria-live="polite"'), 'result region must be announced');
assert.ok(html.includes('role="alert"'), 'error region must be announced');
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'page must not use inline event handlers');
assert.ok(!/type="hidden"/i.test(html), 'no hidden inputs');
assert.equal((html.match(/<button /g) || []).length, 3, 'one action, one example and one clear button');
assert.ok(!/autocomplete="on"/.test(html), 'inputs are not autocompleted');
for (const id of ['mtg-date', 'mtg-start', 'mtg-end']) {
  assert.ok(html.includes('id="' + id + '"'), 'control ' + id + ' missing');
  assert.ok(new RegExp('<label[^>]+for="' + id + '"').test(html), 'label for ' + id + ' missing');
}
assert.ok(html.includes('<fieldset>') && html.includes('<legend>'), 'the city choice is a fieldset with a legend');
assert.ok(html.includes('sr-only'), 'every cell carries a spoken in/out label');
assert.ok(html.includes('role="region"'), 'the table is a labelled scroll region');
assert.ok(html.includes('<caption'), 'the table has a caption');
const htmlIds = Array.from(html.matchAll(/\sid="([^"]+)"/g), (match) => match[1]);
assert.equal(new Set(htmlIds).size, htmlIds.length, 'no duplicate ids');

console.log('time zone meeting planner: ' + entry.testCases.length + ' catalog cases, '
  + compared + ' sweeps compared with a fixed-offset model, 12 refusals and the offline contract pass');
