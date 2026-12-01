/* Regression checks for the metal hardness conversion core, its catalog cases
   and the page's offline, no-storage contract. The expected values below are
   read from the published ASTM E140 steel conversion table (as reproduced by
   Engineers Edge) and were re-derived by hand for the interpolated cases, so
   the checks do not simply replay the page's own arithmetic. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'metal-hardness-converter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* metal-hardness-core:start */');
const end = html.indexOf('/* metal-hardness-core:end */');
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + '/* metal-hardness-core:end */'.length);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = MetalHardnessCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.solve(input));
const failure = (input) => {
  try {
    C.solve(input);
  } catch (error) {
    return error.message;
  }
  return null;
};

// ---- The table: 67 steel rows from 0 to 70 HRC, ascending.
assert.equal(C.ROWS.length, 67, '67 tabulated rows');
assert.deepEqual(plain(C.ROWS[0]), [0, 81, 153, 160], 'soft end of the table');
assert.deepEqual(plain(C.ROWS[C.ROWS.length - 1]), [70, null, null, 1076], 'hard end of the table');
assert.deepEqual(plain(C.SCALES.hrc), { name: 'Rockwell C', symbol: 'HRC', index: 0, digits: 1 });
assert.deepEqual(plain(C.ORDER), ['hrc', 'hbw', 'hv']);

// Every lookup series is strictly increasing, so interpolation has one answer.
for (const key of ['hrc', 'hbw', 'hv']) {
  const points = C.series(key);
  assert.ok(points.length > 60, key + ' has enough points');
  for (let index = 1; index < points.length; index += 1) {
    assert.ok(points[index].at > points[index - 1].at, key + ' is strictly increasing at ' + index);
  }
}

// ---- Exact rows, quoted from the published table.
const exact = [
  ['55', 55, 120, 560, 595],
  ['20', 20, 97, 222, 238],
  ['10', 10, 91, 190, 196],
  ['65', 65, null, 739, 832],
  ['70', 70, null, null, 1076],
  ['0', 0, 81, 153, 160]
];
for (const [value, hrc, hrb, hbw, hv] of exact) {
  const result = run({ value, scale: 'hrc' });
  assert.equal(result.hrc, hrc, value + ' HRC');
  assert.equal(result.hrb, hrb, value + ' HRB');
  assert.equal(result.hbw, hbw, value + ' HBW');
  assert.equal(result.hv, hv, value + ' HV');
  assert.equal(result.exact, true, value + ' is an exact row');
  assert.equal(result.interpolated, false, value + ' is not interpolated');
  assert.equal(result.low.hv, hv, value + ' shows the row used');
  assert.equal(result.high.hv, hv, value + ' shows the row used once');
}

// ---- Interpolation, worked by hand from the bracketing rows.
// 400 HV lies between 392 HV (40 HRC, 371 HBW, 112 HRB) and 402 HV
// (41 HRC, 381 HBW, 112 HRB), at 8/10 of the way: 40.8 HRC, 379 HBW.
const midHv = run({ value: '400', scale: 'hv' });
assert.equal(midHv.hrc, 40.8);
assert.equal(midHv.hbw, 379);
assert.equal(midHv.hrb, 112);
assert.equal(midHv.interpolated, true);
assert.deepEqual(midHv.low, { hrc: 40, hrb: 112, hbw: 371, hv: 392 });
assert.deepEqual(midHv.high, { hrc: 41, hrb: 112, hbw: 381, hv: 402 });

// 30.5 HRC is halfway between 30 (286 HBW, 302 HV, 105 HRB) and
// 31 (294 HBW, 310 HV, 106 HRB).
const midHrc = run({ value: '30.5', scale: 'hrc' });
assert.equal(midHrc.hbw, 290);
assert.equal(midHrc.hv, 306);
assert.equal(midHrc.hrb, 105.5);

// 300 HBW lies between 294 (31 HRC, 310 HV) and 301 (32 HRC, 318 HV),
// six sevenths of the way.
const midHb = run({ value: '300', scale: 'hbw' });
assert.equal(midHb.hrc, 31.9);
assert.equal(midHb.hv, 317);
assert.equal(midHb.hrb, 106.9);

// 600 HV lies between 595 HV (55 HRC, 560 HBW, 120 HRB) and 613 HV
// (56 HRC, 577 HBW, no HRB), so HRB is withheld rather than carried over.
const hardHv = run({ value: '600', scale: 'hv' });
assert.equal(hardHv.hrc, 55.3);
assert.equal(hardHv.hbw, 565);
assert.equal(hardHv.hrb, null);

// ---- Every row survives a round trip through Vickers and back.
for (const row of C.ROWS) {
  const forward = run({ value: String(row[0]), scale: 'hrc' });
  assert.equal(forward.hv, row[3], 'row ' + row[0] + ' HV');
  const back = run({ value: String(row[3]), scale: 'hv' });
  assert.equal(back.hrc, row[0], 'row ' + row[0] + ' round trip');
}

// ---- Each interpolation midpoint is the mean of its two rows.
for (let index = 1; index < C.ROWS.length; index += 1) {
  const low = C.ROWS[index - 1];
  const high = C.ROWS[index];
  const middle = (low[0] + high[0]) / 2;
  if (!Number.isInteger(middle)) continue;
  const result = run({ value: String(middle), scale: 'hrc' });
  const expected = (low[3] + high[3]) / 2;
  assert.ok(Math.abs(result.hv - expected) <= 0.5, 'HV midpoint at ' + middle);
  if (low[2] !== null && high[2] !== null) {
    const expectedHb = (low[2] + high[2]) / 2;
    assert.ok(Math.abs(result.hbw - expectedHb) <= 0.5, 'HBW midpoint at ' + middle);
  }
}

// ---- Refusals, pinned by the page's own wording.
const refusals = [
  [{ value: '', scale: 'hrc' }, 'Enter a hardness value.'],
  [{ value: 'abc', scale: 'hrc' }, 'The hardness value must be a number, such as 55 or 400.'],
  [{ value: '55,5', scale: 'hrc' }, 'The hardness value must be a number, such as 55 or 400.'],
  [{ value: '71', scale: 'hrc' }, 'Rockwell C is tabulated from 0 to 70 HRC; enter a value in that range.'],
  [{ value: '-5', scale: 'hrc' }, 'Rockwell C is tabulated from 0 to 70 HRC; enter a value in that range.'],
  [{ value: '150', scale: 'hv' }, 'Vickers is tabulated from 160 to 1076 HV; enter a value in that range.'],
  [{ value: '740', scale: 'hbw' }, 'Brinell is tabulated from 153 to 739 HBW; enter a value in that range.']
];
for (const [input, message] of refusals) {
  assert.equal(failure(input), message, JSON.stringify(input));
}

// ---- Catalog replay: every case in the shipped record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(entry.category, 'Converters');
assert.equal(entry.subcategory, 'Conversion');
assert.equal(entry.risk, 'moderate');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.listed, true);
assert.ok(entry.method.length > 900, 'the method explains the table and limits');
assert.equal(entry.sources.length, 2, 'two sources');
assert.deepEqual(entry.sources.map((source) => source.url), [
  'https://www.engineersedge.com/hardness_conversion.htm',
  'https://en.wikipedia.org/wiki/Rockwell_scale'
], 'the conversion table and the scale definitions');
assert.equal(entry.testCases.length, 21, 'all catalog cases shipped');
const kinds = (kind) => entry.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(kinds('golden'), 8);
assert.equal(kinds('boundary'), 6);
assert.equal(kinds('validation'), 7);
for (const testCase of entry.testCases) {
  if (testCase.expected.expectedError) {
    assert.equal(failure(testCase.input), testCase.expected.expectedError, testCase.name);
    continue;
  }
  const result = run(testCase.input);
  for (const [key, value] of Object.entries(testCase.expected)) {
    assert.deepEqual(result[key], value, testCase.name + ' ' + key);
  }
}

// ---- Uniqueness: no other record claims this slug, name, alias or capability.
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
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const haystack = [tool.slug, tool.name, tool.description, (tool.aliases || []).join(' '), (tool.tags || []).join(' ')]
    .join(' ').toLowerCase();
  assert.ok(!/rockwell|brinell|vickers|hbw|hrc/.test(haystack),
    'no duplicate hardness capability: ' + tool.slug);
}

// ---- The page stays self-contained, offline, labelled and keyboard accessible.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'page must not use the network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'page must not load remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'page must not load remote styles');
assert.ok(!/https?:\/\/(?!www\.w3\.org\/)/.test(html), 'page must not link off-site');
assert.ok(html.includes('<form id="mh-form"'), 'form missing');
assert.ok(html.includes('id="mh-value"') && html.includes('id="mh-scale"'), 'inputs missing');
assert.ok(html.includes('id="mh-rows"') && html.includes('id="mh-notes"'), 'result blocks missing');
assert.ok(html.includes('aria-live="polite"'), 'results are announced');
assert.ok(html.includes('role="alert"'), 'errors are announced');
assert.ok(html.includes('inputmode="decimal"'), 'the value field asks for a decimal keyboard');
assert.ok(!/<input[^>]+type="number"/.test(html), 'a text field keeps full control of validation');
assert.ok(html.indexOf('id="mh-out"') < html.indexOf('id="mh-rows"'), 'the output block wraps the table');
assert.ok(!/Math\.random|Date\.now|performance\.now/.test(core), 'the core is deterministic');

console.log('metal hardness converter: all checks passed');
