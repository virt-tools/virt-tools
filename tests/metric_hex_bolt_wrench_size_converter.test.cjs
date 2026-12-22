/* Metric hex bolt & wrench size converter: the ISO 4017 table, both lookup
   directions, the DIN 933 differences, parsing and validation, catalog replay
   and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'metric-hex-bolt-wrench-size-converter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* hexbolt-core:start */';
const endMarker = '/* hexbolt-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = HexBoltCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (spec) => plain(C.calculate(spec));
const failure = (spec) => {
  try { C.calculate(spec); } catch (error) { return error.message; }
  return null;
};
const fieldOf = (spec) => {
  try { C.calculate(spec); } catch (error) { return error.field; }
  return null;
};

// ---- Exported contract.
assert.deepEqual(plain(C.MODES), ['thread', 'wrench']);
assert.equal(C.MATCH_TOL, 0.0005);
assert.equal(C.WRENCH_MIN, 3.2);
assert.equal(C.WRENCH_MAX, 95);
assert.equal(C.show(16, 2), '16');
assert.equal(C.show(3.2, 2), '3.2');
assert.equal(C.show(17.77, 2), '17.77');
assert.equal(C.show(1, 3), '1');
assert.equal(C.show(45.2, 2), '45.2');
assert.equal(C.show(0.35, 3), '0.35');
assert.equal(C.threadLabel(1.6), 'M1.6');
assert.equal(C.round(0.05, 1), 0.1, 'rounding is half up');

// ---- The published ISO 4017 table, checked against the cited tables.
const sizes = plain(C.SIZES);
assert.equal(sizes.length, 30, '30 coarse-thread sizes M1.6 to M64');
assert.equal(new Set(sizes.map((size) => size.d)).size, 30, 'designations are unique');
assert.equal(new Set(sizes.map((size) => size.s)).size, 30, 'widths across flats are unique');
assert.equal(sizes[0].d, 'M1.6');
assert.equal(sizes[sizes.length - 1].d, 'M64');
for (let i = 1; i < sizes.length; i += 1) {
  assert.ok(sizes[i].mm > sizes[i - 1].mm, 'sizes ascend by diameter: ' + sizes[i].d);
  assert.ok(sizes[i].s > sizes[i - 1].s, 'widths across flats ascend: ' + sizes[i].d);
}
const table = Object.fromEntries(sizes.map((size) => [size.d, size]));
// Anchors read from ISO 4017:2022 Tables 1-4 and the two independent charts.
assert.deepEqual(
  [table['M3'].s, table['M3'].k, table['M3'].e, table['M3'].p],
  [5.5, 2, 6.01, 0.5], 'M3 row'
);
assert.deepEqual(
  [table['M10'].s, table['M10'].k, table['M10'].e, table['M10'].p],
  [16, 6.4, 17.77, 1.5], 'M10 row (ISO, not the DIN 17 mm)'
);
assert.deepEqual(
  [table['M12'].s, table['M12'].k, table['M12'].e, table['M12'].p],
  [18, 7.5, 20.03, 1.75], 'M12 row'
);
assert.deepEqual(
  [table['M14'].s, table['M14'].k, table['M14'].e, table['M14'].p],
  [21, 8.8, 23.36, 2], 'M14 row'
);
assert.deepEqual(
  [table['M22'].s, table['M22'].k, table['M22'].e, table['M22'].p],
  [34, 14, 37.72, 2.5], 'M22 row (ISO 34, DIN 32)'
);
assert.deepEqual(
  [table['M30'].s, table['M30'].k, table['M30'].e, table['M30'].p],
  [46, 18.7, 50.85, 3.5], 'M30 row'
);
assert.deepEqual(
  [table['M36'].s, table['M36'].k, table['M36'].e, table['M36'].p],
  [55, 22.5, 60.79, 4], 'M36 row, grade B corners'
);
assert.deepEqual(
  [table['M52'].s, table['M52'].k, table['M52'].e, table['M52'].p],
  [80, 33, 88.25, 5], 'M52 row, grade B corners'
);
assert.deepEqual(
  [table['M64'].s, table['M64'].k, table['M64'].e, table['M64'].p],
  [95, 40, 104.86, 6], 'M64 row'
);
for (const designation of ['M3.5', 'M7']) {
  assert.ok(table[designation], 'non-preferred size present: ' + designation);
}
// DIN 933 differs at four sizes only.
const legacy = sizes.filter((size) => size.din !== null);
assert.deepEqual(legacy.map((size) => [size.d, size.din]), [['M10', 17], ['M12', 19], ['M14', 22], ['M22', 32]]);
for (const size of sizes) {
  assert.ok(size.p > 0 && size.k > 0 && size.e > size.s, 'plausible head dimensions: ' + size.d);
}

// ---- Thread size -> wrench.
const defaultCase = run({ mode: 'thread', value: 'M10' });
assert.equal(defaultCase.big, '16 mm');
assert.equal(defaultCase.sub, 'M10 hex head, ISO 4017 / ISO 4014 - 16 mm across flats');
assert.equal(defaultCase.match, 'iso');
assert.equal(defaultCase.thread, 'M10');
assert.equal(defaultCase.wrench, 16);
assert.equal(defaultCase.warning, 'Older DIN 933 M10 heads are 17 mm across flats; ISO 4017 M10 heads use 16 mm.');
assert.deepEqual(defaultCase.rows, [
  ['Wrench / width across flats, s', '16 mm'],
  ['Head height, k (nominal)', '6.4 mm'],
  ['Width across corners, e (min)', '17.77 mm'],
  ['Coarse pitch, P', '1.5 mm'],
  ['Old DIN 933 wrench size', '17 mm']
]);
const m6 = run({ mode: 'thread', value: 'M6' });
assert.equal(m6.big, '10 mm');
assert.equal(m6.warning, null, 'no DIN note where the two standards agree');
assert.equal(m6.rows.length, 4);
assert.deepEqual(m6.rows[0], ['Wrench / width across flats, s', '10 mm']);
assert.deepEqual(m6.rows[3], ['Coarse pitch, P', '1 mm']);
const m12 = run({ mode: 'thread', value: 'M12' });
assert.equal(m12.big, '18 mm');
assert.match(m12.warning, /DIN 933 M12 heads are 19 mm/);
const m22 = run({ mode: 'thread', value: 'M22' });
assert.equal(m22.big, '34 mm');
assert.match(m22.warning, /DIN 933 M22 heads are 32 mm/);
assert.equal(run({ mode: 'thread', value: 'M1.6' }).big, '3.2 mm');
assert.equal(run({ mode: 'thread', value: 'M64' }).big, '95 mm');
const m36 = run({ mode: 'thread', value: 'M36' });
assert.deepEqual(m36.rows[1], ['Head height, k (nominal)', '22.5 mm']);
assert.deepEqual(m36.rows[2], ['Width across corners, e (min)', '60.79 mm']);

// ---- Wrench -> thread size.
const m8 = run({ mode: 'wrench', value: '13' });
assert.equal(m8.big, 'M8');
assert.equal(m8.sub, 'ISO 4017 / ISO 4014 hex head - 13 mm across flats');
assert.equal(m8.match, 'iso');
assert.equal(m8.warning, null);
assert.deepEqual(m8.rows, [
  ['Thread size', 'M8'],
  ['Coarse pitch, P', '1.25 mm'],
  ['Head height, k (nominal)', '5.3 mm'],
  ['Width across corners, e (min)', '14.38 mm']
]);
const fromWrench10 = run({ mode: 'wrench', value: '16.0' });
assert.equal(fromWrench10.big, 'M10');
assert.equal(fromWrench10.rows.length, 5, 'the DIN row is added where DIN differed');
assert.match(fromWrench10.warning, /DIN 933 M10 heads are 17 mm/);
const din10 = run({ mode: 'wrench', value: '17' });
assert.equal(din10.big, 'DIN 933 M10');
assert.equal(din10.sub, 'withdrawn DIN 933 head - ISO 4017 M10 uses 16 mm');
assert.equal(din10.match, 'din');
assert.equal(din10.thread, 'M10');
assert.equal(din10.warning, '17 mm was the old DIN 933 M10 head; ISO 4017 and current DIN EN ISO 4017 M10 heads take a 16 mm wrench.');
assert.deepEqual(din10.rows, [
  ['DIN 933 thread size', 'M10'],
  ['DIN 933 width across flats', '17 mm'],
  ['ISO 4017 width across flats', '16 mm'],
  ['Head height, k (nominal)', '6.4 mm'],
  ['Coarse pitch, P', '1.5 mm']
]);
const nearest = run({ mode: 'wrench', value: '20' });
assert.equal(nearest.big, 'No exact match');
assert.equal(nearest.sub, 'no ISO 4017 hex head has 20 mm across flats');
assert.equal(nearest.match, 'nearest');
assert.equal(nearest.thread, null);
assert.equal(nearest.warning, null);
assert.deepEqual(nearest.rows, [
  ['Next ISO wrench size above', '21 mm (M14)'],
  ['Next ISO wrench size below', '18 mm (M12)'],
  ['Nearest ISO thread sizes', 'M12 (18 mm) and M14 (21 mm)']
]);
assert.equal(run({ mode: 'wrench', value: '3.2' }).big, 'M1.6');
assert.equal(run({ mode: 'wrench', value: '95' }).big, 'M64');
assert.equal(run({ mode: 'wrench', value: '34' }).big, 'M22');

// ---- Every table row round-trips in both directions, and every DIN width
// resolves to the DIN head rather than an ISO one.
for (const size of sizes) {
  const forward = run({ mode: 'thread', value: size.d });
  assert.equal(forward.thread, size.d, 'thread round trip: ' + size.d);
  assert.equal(forward.wrench, size.s, 'reported wrench: ' + size.d);
  assert.equal(forward.big, C.show(size.s, 2) + ' mm');
  const reverse = run({ mode: 'wrench', value: String(size.s) });
  assert.equal(reverse.match, 'iso', 'ISO reverse match: ' + size.d);
  assert.equal(reverse.thread, size.d, 'wrench round trip: ' + size.s);
  assert.equal(reverse.rows[0][1], size.d);
  if (size.din !== null) {
    const legacyResult = run({ mode: 'wrench', value: String(size.din) });
    assert.equal(legacyResult.match, 'din', 'legacy width resolves to DIN: ' + size.din);
    assert.equal(legacyResult.thread, size.d);
    assert.deepEqual(legacyResult.rows[1], ['DIN 933 width across flats', C.show(size.din, 2) + ' mm']);
  }
}
for (const value of ['17', '19', '22', '32']) {
  assert.equal(run({ mode: 'wrench', value }).match, 'din', 'DIN-only width ' + value);
}

// ---- Parsing accepts the spellings people type.
for (const spelling of ['M10', 'm10', ' M10 ', '10', '10.0', 'M 10', '010']) {
  assert.equal(run({ mode: 'thread', value: spelling }).thread, 'M10', 'accepts: ' + JSON.stringify(spelling));
}
assert.equal(run({ mode: 'thread', value: 'm1.6' }).thread, 'M1.6');
assert.equal(run({ mode: 'thread', value: '3.50' }).thread, 'M3.5');
assert.equal(run({ mode: 'wrench', value: ' 16 ' }).big, 'M10');
assert.equal(run({ mode: 'wrench', value: '16,0' }).big, 'M10', 'comma decimal');
assert.equal(run({ mode: 'wrench', value: '6.0' }).big, 'M3.5');

// ---- Refusals name the field and the table ends or nearest sizes.
assert.equal(failure({ mode: 'thread', value: 'abc' }), 'Enter a thread size such as M10.');
assert.equal(fieldOf({ mode: 'thread', value: 'abc' }), 'value');
assert.equal(failure({ mode: 'thread', value: '' }), 'Enter a thread size such as M10.');
assert.equal(failure({ mode: 'thread', value: 'M9' }), 'M9 is not an ISO 4017 size. Nearest sizes: M8 and M10.');
assert.equal(failure({ mode: 'thread', value: 'M13' }), 'M13 is not an ISO 4017 size. Nearest sizes: M12 and M14.');
assert.equal(failure({ mode: 'thread', value: 'M0.8' }), 'M0.8 is below the table, which starts at M1.6.');
assert.equal(failure({ mode: 'thread', value: 'M65' }), 'M65 is above the table, which ends at M64.');
assert.equal(failure({ mode: 'thread', value: 'M10x1.25' }), 'Enter a coarse-thread size such as M10; fine pitches are not listed.');
assert.equal(failure({ mode: 'thread', value: 'M10-6g' }), 'Enter a thread size such as M10.');
assert.equal(failure({ mode: 'wrench', value: '' }), 'Enter a wrench size in millimetres, such as 16.');
assert.equal(failure({ mode: 'wrench', value: 'abc' }), 'Enter a wrench size in millimetres, such as 16.');
assert.equal(fieldOf({ mode: 'wrench', value: 'abc' }), 'value');
for (const outside of ['3', '3.19', '-5', '95.1', '100']) {
  assert.equal(failure({ mode: 'wrench', value: outside }), 'Enter a wrench size between 3.2 and 95 mm.', 'refuses ' + outside);
}
assert.equal(failure({ mode: 'diameter', value: '10' }), 'Choose thread size or wrench size.');
assert.equal(fieldOf({ mode: 'diameter', value: '10' }), 'mode');

// ---- Seeded trials: every wrench value returns the ISO match, the DIN match
// or a nearest pair that actually brackets the value.
const seeded = (() => {
  let state = 202612201915;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
})();
for (let trial = 0; trial < 250; trial += 1) {
  const value = Math.round((3.2 + seeded() * (95 - 3.2)) * 100) / 100;
  const result = run({ mode: 'wrench', value: String(value) });
  const iso = sizes.find((size) => Math.abs(size.s - value) < 0.0005);
  const legacyRow = sizes.find((size) => size.din !== null && Math.abs(size.din - value) < 0.0005);
  if (iso) {
    assert.equal(result.match, 'iso');
    assert.equal(result.thread, iso.d);
    assert.equal(result.wrench, iso.s);
  } else if (legacyRow) {
    assert.equal(result.match, 'din');
    assert.equal(result.thread, legacyRow.d);
  } else {
    const below = sizes.filter((size) => size.s < value - 0.0005).sort((a, b) => b.s - a.s)[0];
    const above = sizes.filter((size) => size.s > value + 0.0005).sort((a, b) => a.s - b.s)[0];
    assert.equal(result.match, 'nearest');
    assert.ok(below && above, 'in-range value has both neighbours: ' + value);
    assert.equal(result.rows[0][1], C.show(above.s, 2) + ' mm (' + above.d + ')');
    assert.equal(result.rows[1][1], C.show(below.s, 2) + ' mm (' + below.d + ')');
    assert.ok(below.s < value && value < above.s);
  }
}
for (let trial = 0; trial < 120; trial += 1) {
  const size = sizes[Math.floor(seeded() * sizes.length)];
  const spacing = seeded() < 0.5 ? ' ' : '';
  const text = (seeded() < 0.5 ? 'm' : 'M') + spacing + size.d.slice(1);
  const result = run({ mode: 'thread', value: text });
  assert.equal(result.thread, size.d, 'seeded thread parse: ' + JSON.stringify(text));
  assert.equal(result.wrench, size.s);
  assert.equal(result.rows.length, size.din === null ? 4 : 5);
  assert.equal(result.warning === null, size.din === null);
}

// ---- The catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(record.name, 'Metric Hex Bolt & Wrench Size Converter');
assert.equal(record.category, 'Converters');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.method.length > 700, 'method paragraph describes the table and rules');
assert.match(record.method, /ISO 4017:2022/);
assert.match(record.method, /DIN 933 was withdrawn/);
assert.match(record.method, /17\.59 mm grade B against 17\.77 mm grade A/);
assert.equal(record.sources.length, 3);
for (const source of record.sources) {
  assert.ok(/^https:\/\//.test(source.url), 'source URL is https');
  assert.ok(source.title.length > 60, 'source title is specific');
}
assert.ok(record.sources.some((source) => /ISO 4017:2022 Tables 1-4/.test(source.title)), 'the standard tables are cited');
assert.ok(record.sources.some((source) => /DIN 933/.test(source.title)), 'the DIN differences are cited');
assert.equal(record.testCases.length, 30);
assert.equal(record.testCases.filter((test) => test.kind === 'golden').length, 11);
assert.equal(record.testCases.filter((test) => test.kind === 'boundary').length, 7);
assert.equal(record.testCases.filter((test) => test.kind === 'validation').length, 12);
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are unique');
for (const tag of record.tags) assert.equal(tag, tag.toLowerCase(), 'tags are lowercase');
for (const tag of ['converters', 'iso-4017', 'wrench-size', 'din-933', 'across-flats']) {
  assert.ok(record.tags.includes(tag), 'tag present: ' + tag);
}

// ---- Catalog-wide uniqueness and the growth pins.
const keyOwners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [], tool.tags || [])) {
    const folded = String(key).toLowerCase();
    if (!keyOwners.has(folded)) keyOwners.set(folded, new Set());
    keyOwners.get(folded).add(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases)) {
  assert.deepEqual(Array.from(keyOwners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(catalog.tools.length, 3151, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2889, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Converters').length, 83, 'Converters count');

// ---- Replay every catalog case.
const KEYS = ['big', 'sub', 'warning', 'match', 'thread', 'wrench', 'rows'];
let replayed = 0;
for (const testCase of record.testCases) {
  if ('expectedError' in testCase.expected) {
    assert.equal(failure(testCase.input), testCase.expected.expectedError, testCase.name);
    assert.equal(fieldOf(testCase.input), testCase.expected.expectedField, testCase.name + ': field');
    replayed += 1;
    continue;
  }
  const result = run(testCase.input);
  for (const [key, want] of Object.entries(testCase.expected)) {
    assert.ok(KEYS.includes(key), 'known expected key: ' + key);
    assert.equal(JSON.stringify(result[key]), JSON.stringify(want), testCase.name + ': ' + key);
  }
  replayed += 1;
}
assert.equal(replayed, record.testCases.length);

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 6, 'the page looks up its controls and result panels');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
for (const id of ['in-mode', 'in-value', 'size-label', 'value-hint', 'err', 'big', 'sub', 'rows', 'warn']) {
  assert.ok(markupIds.has(id), 'the element exists: ' + id);
}
assert.ok(/<label for="in-mode"/.test(html), 'the mode select has a visible label');
assert.ok(/<label for="in-value" id="size-label"/.test(html), 'the value input has a visible label');
assert.ok(/<select id="in-mode"/.test(html), 'the mode is a labelled select');
assert.ok(/<option value="thread" selected>Thread size<\/option>/.test(html), 'thread lookup is the default');
assert.ok(/<option value="wrench">Wrench size<\/option>/.test(html), 'wrench lookup is offered');
assert.ok(/<input type="text" id="in-value" inputmode="decimal" autocomplete="off" value="M10"/.test(html), 'the value input carries a worked default');
assert.ok(/aria-describedby="help/.test(html), 'the inputs explain their ranges');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/setAttribute\("aria-invalid"/.test(html), 'invalid input is marked');
assert.ok(/<p class="warn" id="warn" hidden>/.test(html), 'the warning starts hidden');
assert.ok(/\.warn\[hidden\]\{display:none\}/.test(html), 'a hidden warning is really removed');
assert.ok(/addEventListener\("input"/.test(html) && /addEventListener\("change"/.test(html), 'edits re-render');
assert.ok(/key\.textContent = row\[0\]/.test(html), 'labels are written as text, not markup');
assert.ok(/labelEl\.textContent = /.test(html), 'the mode switch relabels the value field');
assert.ok(!/innerHTML/.test(html), 'no markup is assembled from values');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/class="back"|&larr;/.test(html), 'the shell owns the back link');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('metric hex bolt wrench converter: 30 table rows, 30 catalog cases, 250 wrench trials and 120 thread parses pass');
