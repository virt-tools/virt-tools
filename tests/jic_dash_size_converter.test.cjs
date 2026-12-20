/* JIC dash size converter: an independent sixteenths-of-an-inch model checked
   against the printed Parker 4300 table, the reverse directions, the catalog
   replay and the page's offline contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'jic-dash-size-converter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* jic-dash-size-converter-core:start */';
const endMarker = '/* jic-dash-size-converter-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|fetch\(|localStorage|navigator\./.test(core), 'the core stays free of DOM and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = JicDashCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.calculate(input));
const failure = (input) => {
  try { C.calculate(input); } catch (error) { return error.message; }
  return null;
};

// ---- The published table, transcribed from Parker Catalog 4300 page B8
// (Triple-Lok 37° Flared Tube Ends) and cross-checked against the Brennan
// quick reference for the hose ID row. Millimetres are not taken from the
// page: they are recomputed here as exact sixteenths of 25.4 mm.
const CHART = [
  [2, 1, 8, '5/16-24', 5, 16, 24, '3.18', '7.94'],
  [3, 3, 16, '3/8-24', 3, 8, 24, '4.76', '9.53'],
  [4, 1, 4, '7/16-20', 7, 16, 20, '6.35', '11.11'],
  [5, 5, 16, '1/2-20', 1, 2, 20, '7.94', '12.70'],
  [6, 3, 8, '9/16-18', 9, 16, 18, '9.53', '14.29'],
  [8, 1, 2, '3/4-16', 3, 4, 16, '12.70', '19.05'],
  [10, 5, 8, '7/8-14', 7, 8, 14, '15.88', '22.23'],
  [12, 3, 4, '1-1/16-12', 17, 16, 12, '19.05', '26.99'],
  [14, 7, 8, '1-3/16-12', 19, 16, 12, '22.23', '30.16'],
  [16, 1, 1, '1-5/16-12', 21, 16, 12, '25.40', '33.34'],
  [20, 5, 4, '1-5/8-12', 13, 8, 12, '31.75', '41.28'],
  [24, 3, 2, '1-7/8-12', 15, 8, 12, '38.10', '47.63'],
  [32, 2, 1, '2-1/2-12', 5, 2, 12, '50.80', '63.50']
];
const sizeOf = (row) => row[1] / row[2];
const labelOf = (row) => {
  const whole = Math.floor(row[1] / row[2]);
  const rest = row[1] % row[2];
  if (!rest) return String(whole);
  const fraction = rest + '/' + row[2];
  return whole ? whole + ' ' + fraction : fraction;
};
const majorOf = (row) => row[4] / row[5];
const mmOf = (inches) => inches * 25.4;

// ---- Every row of the page agrees with the printed chart.
assert.equal(C.sizes.length, CHART.length, 'thirteen dash sizes');
for (let i = 0; i < CHART.length; i += 1) {
  const row = CHART[i];
  const got = plain(C.sizes[i]);
  assert.equal(got.dash, row[0], 'dash ' + row[0]);
  assert.equal(got.dashLabel, '-' + row[0], 'dash label ' + row[0]);
  assert.ok(Math.abs(got.sizeIn - sizeOf(row)) < 1e-12, 'size fraction ' + row[0]);
  assert.ok(Math.abs(got.sizeIn - row[0] / 16) < 1e-12, 'dash is sixteenths of an inch at ' + row[0]);
  assert.ok(Math.abs(got.sizeMm - mmOf(sizeOf(row))) < 1e-9, 'size mm ' + row[0]);
  assert.equal(got.thread, row[3], 'thread ' + row[0]);
  assert.ok(Math.abs(got.majorIn - majorOf(row)) < 1e-12, 'thread major ' + row[0]);
  assert.ok(Math.abs(got.majorMm - mmOf(majorOf(row))) < 1e-3, 'thread major mm ' + row[0]);
  assert.equal(got.tpi, row[6], 'tpi ' + row[0]);
  assert.ok(Math.abs(got.pitchMm - 25.4 / row[6]) < 1e-3, 'pitch mm ' + row[0]);
  assert.equal(got.threadClass, row[6] >= 14 ? 'UNF' : 'UN', 'thread series ' + row[0]);
  // the two-decimal millimetre columns as the chart prints them
  assert.equal(C.fmt(got.sizeMm, 2), row[7], 'printed tube OD mm ' + row[0]);
  assert.equal(C.fmt(got.majorMm, 2), row[8], 'printed thread major mm ' + row[0]);
}
for (let i = 1; i < CHART.length; i += 1) {
  assert.ok(CHART[i][0] > CHART[i - 1][0], 'dash sizes ascend');
  assert.ok(sizeOf(CHART[i]) > sizeOf(CHART[i - 1]), 'sizes ascend');
  assert.ok(mmOf(sizeOf(CHART[i])) - mmOf(sizeOf(CHART[i - 1])) > 1.5, 'each step is over a millimetre');
}
assert.equal(new Set(CHART.map((row) => row[3])).size, CHART.length, 'every JIC thread is unique');

// ---- Forward lookups: dash, bare number, prefixed label.
for (const row of CHART) {
  for (const value of ['-' + row[0], String(row[0]), 'AN -' + row[0]]) {
    const got = run({ mode: 'dash', value });
    assert.equal(got.dash, row[0], 'dash lookup ' + value);
    assert.equal(got.thread, row[3], 'thread lookup ' + value);
    assert.equal(got.size, labelOf(row), 'size label ' + value);
  }
}

// ---- Reverse lookups: a size in inches, a size in millimetres and the thread
// all come back to the row they came from.
for (const row of CHART) {
  const byInches = run({ mode: 'size', value: String(sizeOf(row)), unit: 'in' });
  assert.equal(byInches.dash, row[0], 'inch size ' + row[0]);
  assert.equal(byInches.exact, true, 'exact inch size ' + row[0]);
  assert.equal(byInches.offsetMm, 0, 'no offset ' + row[0]);
  const byMm = run({ mode: 'size', value: C.fmt(mmOf(sizeOf(row)), 2), unit: 'mm' });
  assert.equal(byMm.dash, row[0], 'mm size ' + row[0]);
  assert.equal(byMm.exact, true, 'exact mm size ' + row[0]);
  assert.ok(Math.abs(byMm.offsetMm) <= 0.005, 'two-decimal chart mm stays exact at ' + row[0]);
  const byThread = run({ mode: 'thread', value: row[3] });
  assert.equal(byThread.dash, row[0], 'thread lookup ' + row[3]);
}

// ---- A seeded sweep of measurements against the same nearest-row model.
function model(mm, tolerance) {
  let best = null;
  for (const row of CHART) {
    const candidate = mmOf(sizeOf(row));
    if (best === null || Math.abs(candidate - mm) < Math.abs(best.mm - mm)) {
      best = { dash: row[0], mm: candidate };
    }
  }
  const diff = best.mm - mm;
  const offsetMm = Math.round(diff * 1000 + (diff < 0 ? -1e-9 : 1e-9)) / 1000;
  return {
    dash: best.dash,
    offsetMm,
    exact: Math.abs(offsetMm) <= tolerance
  };
}
function makeRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
const random = makeRandom(20261218);
let compared = 0;
for (let i = 0; i < 240; i += 1) {
  const mm = Math.round((2.5 + random() * 49) * 100) / 100;
  const got = run({ mode: 'size', value: String(mm), unit: 'mm' });
  const want = model(mm, 0.02);
  assert.equal(got.dash, want.dash, 'nearest dash for ' + mm + ' mm');
  assert.equal(got.offsetMm, want.offsetMm, 'offset for ' + mm + ' mm');
  assert.equal(got.exact, want.exact, 'exactness for ' + mm + ' mm');
  compared += 1;
}
// and the same sweep in inches, where the tolerance is 0.001 in
for (let i = 0; i < 120; i += 1) {
  const inches = Math.round((0.12 + random() * 1.9) * 1000) / 1000;
  const got = run({ mode: 'size', value: String(inches), unit: 'in' });
  const want = model(inches * 25.4, 0.026);
  assert.equal(got.dash, want.dash, 'nearest dash for ' + inches + ' in');
  assert.equal(got.exact, want.exact, 'exactness for ' + inches + ' in');
  compared += 1;
}

// ---- The neighbour columns.
const smallest = run({ mode: 'dash', value: '-2' });
assert.equal(smallest.smaller, null, 'nothing below -2');
assert.equal(smallest.larger.dash, 3, 'the next size after -2 is -3');
const largest = run({ mode: 'dash', value: '-32' });
assert.equal(largest.larger, null, 'nothing above -32');
assert.equal(largest.smaller.dash, 24, 'the size below -32 is -24');

// ---- Threads that are not JIC: the closest row is named instead.
assert.equal(failure({ mode: 'thread', value: '5/8-18' }),
  'No dash size has a 5/8-18 thread; the closest JIC 37\u00b0 thread is 9/16-18 at -6.');
assert.equal(failure({ mode: 'thread', value: '9/16-20' }),
  'No dash size has a 9/16-20 thread; the closest JIC 37\u00b0 thread is 9/16-18 at -6.');

// ---- Validation: each refusal names the problem.
const M = C.messages;
assert.equal(failure({ mode: 'dash', value: '' }), M.dash, 'empty dash');
assert.equal(failure({ mode: 'dash', value: 'abc' }), M.dashForm, 'words');
assert.equal(failure({ mode: 'dash', value: '0' }), M.dashForm, 'zero');
assert.equal(failure({ mode: 'dash', value: '-1' }),
  'There is no -1 dash size in this table; it starts at -2 (1/8 in).', 'below the table');
assert.equal(failure({ mode: 'dash', value: '-7' }),
  'There is no -7 dash size; the table skips from -6 to -8.', 'gap');
assert.equal(failure({ mode: 'dash', value: '-40' }), M.dashEnd, 'catalogue extension');
assert.equal(failure({ mode: 'dash', value: '-48' }),
  'There is no -48 dash size in this table; it ends at -32 (2 in).', 'above the table');
assert.equal(failure({ mode: 'size', value: '', unit: 'in' }), M.size, 'empty size');
assert.equal(failure({ mode: 'size', value: '3/8', unit: 'mm' }), M.mmFraction, 'fraction in mm');
assert.equal(failure({ mode: 'size', value: 'wide', unit: 'in' }), M.sizeForm, 'words as a size');
assert.equal(failure({ mode: 'size', value: '60', unit: 'mm' }), M.sizeRange, 'too large');
assert.equal(failure({ mode: 'size', value: '1', unit: 'mm' }), M.sizeRange, 'too small');
assert.equal(failure({ mode: 'size', value: '3/8', unit: 'cm' }), M.unit, 'unknown unit');
assert.equal(failure({ mode: 'thread', value: '' }), M.thread, 'empty thread');
assert.equal(failure({ mode: 'thread', value: 'junk' }), M.threadForm, 'words as a thread');
assert.equal(failure({ mode: 'guess', value: '-6' }), 'Choose dash size, size or thread.', 'unknown mode');

// ---- Catalog replay: every case in the shipped record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(entry.category, 'Converters', 'category');
assert.equal(entry.subcategory, 'Conversion', 'subcategory');
assert.equal(entry.risk, 'low', 'risk');
assert.equal(entry.maturity, 'draft', 'maturity');
assert.equal(entry.listed, true, 'listed');
assert.ok(entry.method.length > 1500, 'the method explains the table and the directions');
assert.equal(entry.sources.length, 3, 'three sources');
for (const source of entry.sources) {
  assert.ok(source.url && /^https:\/\//.test(source.url), 'every source is an absolute https URL');
}
assert.equal(entry.testCases.length, 32, 'all catalog cases shipped');
const kinds = (kind) => entry.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(kinds('golden'), 10, 'golden cases');
assert.equal(kinds('boundary'), 10, 'boundary cases');
assert.equal(kinds('validation'), 12, 'validation cases');
for (const testCase of entry.testCases) {
  if (testCase.expected.expectedError !== undefined) {
    assert.equal(failure(testCase.input), testCase.expected.expectedError, testCase.name);
    continue;
  }
  const result = run(testCase.input);
  for (const [key, value] of Object.entries(testCase.expected)) {
    assert.deepEqual(result[key], value, testCase.name + ' ' + key);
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
for (const tag of ['converters', 'dash-size', 'jic', 'hydraulic', 'thread']) {
  assert.ok(entry.tags.includes(tag), 'new tag present: ' + tag);
}
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const haystack = [tool.slug, tool.name, tool.description, (tool.aliases || []).join(' ')]
    .join(' ').toLowerCase();
  assert.ok(!/jic|dash size|dash-size|sae j514|hydraulic hose|flare fitting/.test(haystack),
    'no duplicate capability: ' + tool.slug);
}

// ---- Counts the release ships.
assert.equal(catalog.tools.length, 3111, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2849, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Converters').length, 80, 'Converters count');

// ---- The page stays self-contained, offline, keyboard accessible and mobile safe.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'page must not use the network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'page must not load remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'page must not load remote styles');
assert.ok(!/https?:\/\/(?!www\.w3\.org\/)/.test(html), 'page must not link off-site');
assert.ok(html.includes('<form id="jic-form"'), 'form missing');
assert.ok(html.includes('<div id="site-header"></div>'), 'shared header hook missing');
assert.ok(html.includes('aria-live="polite"'), 'result region must be announced');
assert.ok(html.includes('role="alert"'), 'error region must be announced');
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'page must not use inline event handlers');
assert.ok(!/type="hidden"/i.test(html), 'no hidden inputs');
assert.equal((html.match(/<button /g) || []).length, 2, 'one action and one reset button');
assert.ok(!/autocomplete="on"/.test(html), 'inputs are not autocompleted');
for (const id of ['mode', 'value']) {
  assert.ok(html.includes('id="' + id + '"'), 'control ' + id + ' missing');
  assert.ok(new RegExp('<label[^>]+for="' + id + '"').test(html), 'label for ' + id + ' missing');
}
assert.ok(/<select id="unit"[^>]*aria-label="/.test(html), 'the unit select carries an accessible name');
const htmlIds = Array.from(html.matchAll(/\sid="([^"]+)"/g), (match) => match[1]);
assert.equal(new Set(htmlIds).size, htmlIds.length, 'no duplicate ids');
assert.ok(html.includes('JIC 37&deg;'), 'the page names the flare angle');

console.log('jic dash size converter: ' + entry.testCases.length + ' catalog cases, '
  + CHART.length + ' published rows, ' + compared + ' size sweeps, 16 refusals and the offline contract pass');
