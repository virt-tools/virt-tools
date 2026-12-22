/* Drill bit size converter: an independent model of the ANSI B94.11M and
   BS 328 size sets checked against published spot values, every forward and
   reverse lookup, the catalog replay and the page's offline contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'drill-bit-size-converter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* drill-bit-size-converter-core:start */';
const endMarker = '/* drill-bit-size-converter-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|fetch\(|localStorage|navigator\./.test(core), 'the core stays free of DOM and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = DrillBitCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.calculate(input));
const failure = (input) => {
  try { C.calculate(input); } catch (error) { return error.message; }
  return null;
};
// Independent half-up rounding to the displayed precision.
function roundHalfUp(value, places) {
  const factor = 10 ** places;
  const sign = value < 0 ? -1 : 1;
  const out = Math.floor(Math.abs(value) * factor + 0.5 + 1e-9) / factor * sign;
  return out === 0 ? 0 : out;
}
const fmt = (value, places) => roundHalfUp(value, places).toFixed(places);
const MM = 25.4;

// ---- Independent construction of the four published sets.
function gcd(a, b) { while (b) { const t = a % b; a = b; b = t; } return a; }
function fracLabel(n) {
  const g = gcd(n, 64), num = n / g, den = 64 / g;
  if (den === 1) return num + ' in';
  if (num > den) {
    const whole = Math.floor(num / den), rest = num % den;
    return rest ? whole + ' ' + rest + '/' + den + ' in' : whole + ' in';
  }
  return num + '/' + den + ' in';
}
// BS 328 metric sizes as integer hundredths of a millimetre (230 sizes).
const METRIC_H = [];
for (let n = 2; n <= 9; n += 1) for (const off of [0, 2, 5, 8]) METRIC_H.push(n * 10 + off);
for (let n = 10; n <= 29; n += 1) for (const off of [0, 5]) METRIC_H.push(n * 10 + off);
for (let n = 30; n <= 139; n += 1) METRIC_H.push(n * 10);
for (let n = 14; n <= 24; n += 1) for (const off of [0, 25, 50, 75]) METRIC_H.push(n * 100 + off);
METRIC_H.push(2500);
assert.equal(METRIC_H.length, 227, 'BS 328 defines 227 metric sizes from 0.20 to 25.00 mm');
assert.equal(new Set(METRIC_H).size, 227, 'metric sizes are unique');
for (let i = 1; i < METRIC_H.length; i += 1) assert.ok(METRIC_H[i] > METRIC_H[i - 1], 'metric sizes ascend');

// ---- Published spot values (ANSI B94.11M tables as printed by Wikipedia's
// drill bit sizes article and cross-checked on the drill and tap size chart).
const PUBLISHED_NUM = [
  [1, 2280], [4, 2090], [11, 1910], [16, 1770], [21, 1590], [30, 1285],
  [42, 935], [60, 400], [69, 292], [80, 135], [89, 91], [97, 59], [104, 31]
];
const PUBLISHED_LETTER = [
  ['A', 2340], ['E', 2500], ['H', 2660], ['L', 2900], ['N', 3020], ['T', 3580], ['Z', 4130]
];
for (const [n, units] of PUBLISHED_NUM) {
  const got = run({mode: 'number', value: '#' + n});
  assert.equal(got.designation, '#' + n, 'number drill #' + n);
  assert.ok(Math.abs(got.inch - units / 10000) < 1e-12, 'number drill #' + n + ' inch');
  assert.equal(fmt(got.inch, 4), (units / 10000).toFixed(4), 'number drill #' + n + ' printed inch');
}
for (const [ch, units] of PUBLISHED_LETTER) {
  const got = run({mode: 'letter', value: 'Letter ' + ch});
  assert.equal(got.designation, 'Letter ' + ch, 'letter drill ' + ch);
  assert.ok(Math.abs(got.inch - units / 10000) < 1e-12, 'letter drill ' + ch + ' inch');
}
// Printed millimetre equivalents from the published conversion table.
const PRINTED_MM = [['#1', 5.791], ['#16', 4.496], ['#30', 3.264], ['#60', 1.016], ['#69', 0.742], ['#80', 0.343], ['#104', 0.079]];
for (const [label, mm] of PRINTED_MM) {
  const input = label[0] === '#' ? {mode: 'number', value: label} : null;
  const got = run(input);
  assert.equal(fmt(got.mm, 3), mm.toFixed(3), 'printed mm for ' + label);
}
for (const [ch, mm] of [['A', 5.944], ['E', 6.350], ['L', 7.366], ['Z', 10.490]]) {
  const got = run({mode: 'letter', value: ch});
  assert.equal(fmt(got.mm, 3), mm.toFixed(3), 'printed mm for letter ' + ch);
}

// ---- The page's sets agree with the independent construction.
const sizes = plain(C.sizes);
const groups = plain(C.groups);
assert.equal(sizes.length, 64 + 104 + 26 + 227, '421 standard drills');
assert.equal(groups.length, 419, 'two diameters are shared by two designations');
const counts = {};
for (const size of sizes) counts[size.system] = (counts[size.system] || 0) + 1;
assert.equal(counts.fraction, 64, '64 fractional sizes');
assert.equal(counts.number, 104, '104 number sizes');
assert.equal(counts.letter, 26, '26 letter sizes');
assert.equal(counts.metric, 227, '227 metric sizes');
for (let i = 1; i < sizes.length; i += 1) assert.ok(sizes[i].mm >= sizes[i - 1].mm - 1e-12, 'sizes ascend');
for (const size of sizes) {
  if (size.system !== 'metric') {
    assert.ok(Math.abs(size.mm - size.inch * MM) < 1e-9, 'inch to mm conversion at ' + size.label);
  }
}
const metricSet = sizes.filter((s) => s.system === 'metric').map((s) => Math.round(s.mm * 100));
assert.equal(metricSet.join(','), METRIC_H.join(','), 'metric set matches the BS 328 definition');
for (const h of [20, 22, 25, 28, 98, 105, 295, 300, 1390, 1425, 2500]) {
  assert.ok(metricSet.includes(h), 'metric member ' + h);
}
for (const h of [21, 23, 99, 102, 296, 305, 1395, 1410]) {
  assert.ok(!metricSet.includes(h), 'not a metric member ' + h);
}
// The only exact ties between sets.
const tied = groups.filter((g) => g.labels.length > 1).map((g) => g.labels.slice().sort().join(' = '));
assert.deepEqual(tied.sort(), ['1/2 in = 12.70 mm', '1/4 in = Letter E'], 'only two exact ties');

// ---- Every fractional size, number drill, letter drill and metric size
// looks up by its own designation and returns its exact diameter.
for (let n = 1; n <= 64; n += 1) {
  const label = fracLabel(n);
  for (const value of [label, String(n / 64)]) {
    if (value.includes('.') && Math.abs(Number(value) * 64 - n) > 1e-9) continue;
    const got = run({mode: 'fraction', value});
    assert.equal(got.designation, label, 'fraction lookup ' + value);
    assert.equal(got.inch, roundHalfUp(n / 64, 4), 'fraction inch ' + value);
    assert.equal(got.mm, roundHalfUp((n / 64) * MM, 3), 'fraction mm ' + value);
  }
}
for (let n = 1; n <= 104; n += 1) {
  const got = run({mode: 'number', value: '#' + n});
  assert.equal(got.designation, '#' + n, 'number ' + n);
  assert.equal(got.system, 'number', 'number system');
  assert.equal(got.systemName, 'Number gauge', 'number system name');
  assert.equal(got.exact, true, 'number exact');
  assert.equal(run({mode: 'number', value: 'No. ' + n}).designation, '#' + n, 'number with No. ' + n);
}
for (let i = 0; i < 26; i += 1) {
  const ch = String.fromCharCode(65 + i);
  const got = run({mode: 'letter', value: 'Letter ' + ch});
  assert.equal(got.designation, 'Letter ' + ch, 'letter ' + ch);
  assert.equal(run({mode: 'letter', value: ch.toLowerCase()}).designation, 'Letter ' + ch, 'lower case letter ' + ch);
}
for (const h of METRIC_H) {
  const label = (h / 100).toFixed(2) + ' mm';
  const got = run({mode: 'metric', value: (h / 100).toFixed(2)});
  assert.equal(got.designation, label, 'metric ' + label);
  assert.equal(got.system, 'metric', 'metric system');
  assert.equal(got.mm, h / 100, 'metric mm ' + label);
  assert.equal(got.inch, roundHalfUp((h / 100) / MM, 4), 'metric inch ' + label);
  assert.equal(run({mode: 'metric', value: (h / 100).toFixed(2) + ' mm'}).designation, label, 'metric with unit ' + label);
}

// ---- The two exact ties name each other.
const quarter = run({mode: 'fraction', value: '1/4'});
assert.deepEqual(quarter.equivalents, ['Letter E'], '1/4 in is Letter E');
assert.deepEqual(run({mode: 'letter', value: 'E'}).equivalents, ['1/4 in'], 'Letter E is 1/4 in');
const half = run({mode: 'fraction', value: '1/2'});
assert.deepEqual(half.equivalents, ['12.70 mm'], '1/2 in is 12.70 mm');
assert.deepEqual(run({mode: 'metric', value: '12.70'}).equivalents, ['1/2 in'], '12.70 mm is 1/2 in');

// ---- Ordering around a looked-up size.
const sixteen = run({mode: 'number', value: '#16'});
assert.equal(sixteen.below.label, '4.40 mm', 'the standard below #16');
assert.equal(sixteen.above.label, '4.50 mm', 'the standard above #16');
assert.equal(sixteen.below.diffMm, -0.096, 'below diff');
assert.equal(sixteen.above.diffMm, 0.004, 'above diff');
assert.equal(sixteen.closest.length, 5, 'five nearby sizes');
assert.equal(sixteen.closest[0].label, '4.50 mm', 'closest neighbour first');
for (let i = 1; i < sixteen.closest.length; i += 1) {
  assert.ok(Math.abs(sixteen.closest[i].mm - sixteen.mm) >= Math.abs(sixteen.closest[i - 1].mm - sixteen.mm), 'closest sorted by distance');
  assert.notEqual(sixteen.closest[i].label, sixteen.designation, 'the looked-up drill is not repeated');
}
const smallest = run({mode: 'number', value: '#104'});
assert.equal(smallest.below, null, 'nothing below #104');
assert.equal(smallest.above.label, '#103', 'the next size above #104 is #103');
assert.equal(smallest.mm, 0.079, '#104 rounds to 0.079 mm');

// ---- Independent nearest-drill model built from the page's published groups.
function modelHole(mm) {
  let best = groups[0], dist = Math.abs(best.mm - mm);
  for (let i = 1; i < groups.length; i += 1) {
    const d = Math.abs(groups[i].mm - mm);
    if (d < dist - 1e-12) { best = groups[i]; dist = d; }
  }
  const exact = Math.abs(best.mm - mm) <= 0.0005 + 1e-9;
  const ref = exact ? best.mm : mm;
  let below = null, above = null;
  const others = [];
  for (const g of groups) {
    if (g.mm < ref - 1e-9) below = g;
    if (g.mm > ref + 1e-9 && above === null) above = g;
    if (g !== best) others.push(g);
  }
  others.sort((a, b) => {
    const da = Math.abs(a.mm - ref), db = Math.abs(b.mm - ref);
    if (da !== db) return da - db;
    return a.mm - b.mm;
  });
  return {best, exact, below, above, closest: others.slice(0, 5), ref};
}
function checkHoleAgainstModel(input, mm) {
  const got = run(input);
  const want = modelHole(mm);
  assert.equal(got.headline, want.best.label, 'nearest drill for ' + JSON.stringify(input));
  assert.equal(got.mm, roundHalfUp(want.best.mm, 3), 'nearest mm for ' + JSON.stringify(input));
  assert.equal(got.exact, want.exact, 'exactness for ' + JSON.stringify(input));
  if (!want.exact) assert.equal(got.offsetMm, roundHalfUp(want.best.mm - mm, 3), 'offset for ' + JSON.stringify(input));
  else assert.equal(got.offsetMm, 0, 'exact offset for ' + JSON.stringify(input));
  assert.equal(got.below ? got.below.label : null, want.below ? want.below.label : null, 'below for ' + JSON.stringify(input));
  assert.equal(got.above ? got.above.label : null, want.above ? want.above.label : null, 'above for ' + JSON.stringify(input));
  assert.equal(got.closest.length, Math.min(5, groups.length - 1), 'closest count for ' + JSON.stringify(input));
  for (let i = 0; i < want.closest.length; i += 1) {
    assert.equal(got.closest[i].label, want.closest[i].label, 'closest ' + i + ' for ' + JSON.stringify(input));
    assert.equal(got.closest[i].diffMm, roundHalfUp(want.closest[i].mm - want.ref, 3), 'closest diff ' + i);
  }
  // Every closest row carries its system and both units.
  for (const row of got.closest) {
    assert.ok(row.system && row.label && row.inch > 0 && row.mm > 0, 'closest row fields');
  }
}
// Every standard drill can be hit by a hole at its own diameter.
for (const g of groups) {
  const value = g.mm.toFixed(4);
  checkHoleAgainstModel({mode: 'hole', value, unit: 'mm'}, Number(value));
  assert.equal(run({mode: 'hole', value, unit: 'mm'}).exact, true, 'standard drill ' + g.label + ' reads exact');
}
// A seeded sweep of arbitrary holes in both units.
function makeRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
const random = makeRandom(20261219);
let swept = 0;
for (let i = 0; i < 180; i += 1) {
  const mm = Math.round((0.1 + random() * 25.2) * 1000) / 1000;
  checkHoleAgainstModel({mode: 'hole', value: String(mm), unit: 'mm'}, mm);
  swept += 1;
}
for (let i = 0; i < 90; i += 1) {
  const inches = Math.round((0.004 + random() * 0.996) * 10000) / 10000;
  checkHoleAgainstModel({mode: 'hole', value: String(inches), unit: 'in'}, inches * MM);
  swept += 1;
}
// A fraction and a mixed-looking fraction in the inch hole field.
const inchHole = run({mode: 'hole', value: '3/16', unit: 'in'});
assert.equal(inchHole.designation, '3/16 in', 'fraction hole');
assert.equal(inchHole.exact, true, 'fraction hole is exact');
const decimalHole = run({mode: 'hole', value: '0.187', unit: 'in'});
assert.equal(decimalHole.designation, '3/16 in', '0.187 in is nearest 3/16');
assert.equal(decimalHole.exact, false, '0.187 in is not exact');
assert.equal(decimalHole.offsetMm, 0.013, '0.187 in offset');
assert.equal(decimalHole.above.label, '3/16 in', '3/16 is above 0.187 in');
assert.equal(decimalHole.below.label, '4.70 mm', '4.70 mm is below 0.187 in');
// A tie between two drills goes to the smaller diameter.
let tieFound = false;
for (let i = 1; i < groups.length; i += 1) {
  const a = groups[i - 1].mm, b = groups[i].mm;
  if (b - a >= 0.05 && Math.abs(((a + b) / 2) * 10000 - Math.round(((a + b) / 2) * 10000)) < 1e-7) {
    const mid = ((a + b) / 2).toFixed(4);
    const got = run({mode: 'hole', value: mid, unit: 'mm'});
    if (got.exact) continue;
    assert.equal(got.headline, groups[i - 1].label, 'a tie goes to the smaller drill');
    tieFound = true;
    break;
  }
}
assert.ok(tieFound, 'found an exact midpoint to pin the tie rule');

// ---- Parsing variants and validation refusals.
assert.equal(run({mode: 'fraction', value: '3/16"'}).designation, '3/16 in', 'inch quote');
assert.equal(run({mode: 'fraction', value: '3/16 in'}).designation, '3/16 in', 'inch word');
assert.equal(run({mode: 'fraction', value: '6/64'}).designation, '3/32 in', 'unreduced fraction');
assert.equal(run({mode: 'number', value: 'No. 16'}).designation, '#16', 'No. prefix');
assert.equal(run({mode: 'number', value: 'number 16'}).designation, '#16', 'number prefix');
assert.equal(run({mode: 'letter', value: 'Letter-L'}).designation, 'Letter L', 'letter prefix');
assert.equal(run({mode: 'metric', value: '5mm'}).designation, '5.00 mm', 'mm suffix');
const M = C.messages;
assert.equal(failure({mode: 'fraction', value: ''}), M.fraction, 'empty fraction');
assert.equal(failure({mode: 'fraction', value: 'abc'}), M.fractionForm, 'words as fraction');
assert.equal(failure({mode: 'fraction', value: '0'}), M.fractionForm, 'zero fraction');
assert.equal(failure({mode: 'fraction', value: '1/100'}),
  'That is smaller than 1/64 in, the smallest fractional drill.', 'fraction below the grid');
assert.equal(failure({mode: 'fraction', value: '0.3'}),
  '0.3 in is not a 1/64 in step; the nearest are 19/64 in and 5/16 in.', 'fraction off the grid');
assert.equal(failure({mode: 'fraction', value: '1 5/16'}),
  'That is larger than 1 in, the largest fractional drill.', 'fraction above the chart');
assert.equal(failure({mode: 'number', value: ''}), M.number, 'empty number');
assert.equal(failure({mode: 'number', value: 'abc'}), M.numberForm, 'words as number');
assert.equal(failure({mode: 'number', value: '0'}), M.numberRange, 'number zero');
assert.equal(failure({mode: 'number', value: '105'}), M.numberRange, 'number above 104');
assert.equal(failure({mode: 'letter', value: ''}), M.letter, 'empty letter');
assert.equal(failure({mode: 'letter', value: 'AB'}), M.letterForm, 'two letters');
assert.equal(failure({mode: 'letter', value: '12'}), M.letterForm, 'digits as letter');
assert.equal(failure({mode: 'metric', value: ''}), M.metric, 'empty metric');
assert.equal(failure({mode: 'metric', value: '5/2'}), M.metricForm, 'fraction as metric');
assert.equal(failure({mode: 'metric', value: '5.15'}),
  '5.15 mm is not a BS 328 standard drill; the nearest are 5.10 mm and 5.20 mm. Use Fit a hole size for any diameter.', 'non-standard metric');
assert.equal(failure({mode: 'metric', value: '3.05'}),
  '3.05 mm is not a BS 328 standard drill; the nearest are 3.00 mm and 3.10 mm. Use Fit a hole size for any diameter.', 'non-standard metric mid range');
assert.equal(failure({mode: 'metric', value: '0.1'}), M.metricRange, 'metric below 0.20');
assert.equal(failure({mode: 'metric', value: '30'}), M.metricRange, 'metric above 25.00');
assert.equal(failure({mode: 'hole', value: '', unit: 'mm'}), M.hole, 'empty hole');
assert.equal(failure({mode: 'hole', value: '3/16', unit: 'mm'}), M.mmFraction, 'fraction in mm');
assert.equal(failure({mode: 'hole', value: 'wide', unit: 'in'}), M.holeForm, 'words as hole');
assert.equal(failure({mode: 'hole', value: '0.06', unit: 'mm'}), M.holeRange, 'hole below range');
assert.equal(failure({mode: 'hole', value: '25.5', unit: 'mm'}), M.holeRange, 'hole above range');
assert.equal(failure({mode: 'hole', value: '2', unit: 'in'}), M.holeRange, 'hole over 1 in');
assert.equal(failure({mode: 'hole', value: '5', unit: 'cm'}), M.unit, 'unknown unit');
assert.equal(failure({mode: 'guess', value: '5'}), M.mode, 'unknown mode');

// ---- Catalog replay: every case in the shipped record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(entry.name, 'Drill Bit Size Converter', 'name');
assert.equal(entry.category, 'Converters', 'category');
assert.equal(entry.subcategory, 'Conversion', 'subcategory');
assert.equal(entry.risk, 'low', 'risk');
assert.equal(entry.maturity, 'draft', 'maturity');
assert.equal(entry.listed, true, 'listed');
assert.ok(entry.method.length > 1500, 'the method explains the sets and the lookups');
assert.ok(entry.guidance.length > 100 && entry.guidance.length < 500, 'guidance stays concise');
assert.equal(entry.sources.length, 3, 'three sources');
for (const source of entry.sources) {
  assert.ok(source.title && source.url && /^https:\/\//.test(source.url), 'every source is an absolute https URL');
}
assert.equal(entry.testCases.length, 35, 'all catalog cases shipped');
const kinds = (kind) => entry.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(kinds('golden'), 10, 'golden cases');
assert.equal(kinds('boundary'), 12, 'boundary cases');
assert.equal(kinds('validation'), 13, 'validation cases');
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
for (const tag of ['converters', 'drill-bit', 'drill-size', 'number-drill', 'letter-drill', 'ansi-b94-11m', 'bs-328', 'conversion']) {
  assert.ok(entry.tags.includes(tag), 'new tag present: ' + tag);
}
const capability = /drill bit size|drill bit conversion|drill size chart|number drill|letter drill|drill diameter converter|drill bit chart/;
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const haystack = [tool.slug, tool.name, (tool.aliases || []).join(' ')].join(' ').toLowerCase();
  assert.ok(!capability.test(haystack), 'no duplicate drill size capability: ' + tool.slug);
}

// ---- Counts the release ships.
assert.equal(catalog.tools.length, 3154, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2892, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Converters').length, 83, 'Converters count');

// ---- The page stays self-contained, offline, keyboard accessible and mobile safe.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'page must not use the network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'page must not load remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'page must not load remote styles');
assert.ok(!/https?:\/\/(?!www\.w3\.org\/)/.test(html), 'page must not link off-site');
assert.ok(html.includes('<form id="drill-form"'), 'form missing');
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
assert.ok(html.includes('ANSI B94.11M') && html.includes('BS 328'), 'the note names the two standards');
assert.ok(!html.includes('\u0000'), 'no NUL bytes in the page');
assert.ok(!/NaN|Infinity/.test(html.replace(/isFinite/g, '')), 'no NaN or Infinity literals in the page');

console.log('drill bit size converter: ' + entry.testCases.length + ' catalog cases, '
  + sizes.length + ' standard drills in ' + groups.length + ' diameter groups, ' + swept + ' hole sweeps and the offline contract pass');
