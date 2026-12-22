/* AASHTO M 145 soil classifier: published worked examples, the table rules,
   exact group index and rounding, an independent BigInt model over a seeded
   sweep, refusals, catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'aashto-m145-soil-classifier';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* aashto-m145-core:start */';
const endMarker = '/* aashto-m145-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|fetch\s*\(/.test(core), 'the core stays free of DOM and network access');
const C = vm.runInThisContext('(function () {\n' + core + '\nreturn AashtoM145Core;\n})')();

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'slug appears once');

const failure = (fn) => {
  try { fn(); } catch (error) { return error.message; }
  return null;
};
const compute = (input) => C.compute(input);
const outcome = (fn) => {
  try { return { ok: true, value: fn() }; } catch (error) { return { ok: false, error: error.message }; }
};

// ---- Catalog totals pinned by every suite.
assert.equal(catalog.tools.length, 3153, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2891, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Civil & Geotechnical Engineering').length, 81,
  'Civil & Geotechnical Engineering count');

// ---- Defaults and helpers.
assert.deepEqual(C.DEFAULTS, { p10: '95', p40: '78', p200: '55', ll: '40', pi: '25' });
assert.equal(C.parseTenths('95', 'req', 'range', 100), 950);
assert.equal(C.parseTenths('35.5', 'req', 'range', 100), 355);
assert.equal(C.parseTenths('0', 'req', 'range', 100), 0);
assert.equal(failure(() => C.parseTenths('', 'required!', 'range', 100)), 'required!');
assert.equal(failure(() => C.parseTenths('35.55', 'req', 'range', 100)), 'range');
assert.equal(failure(() => C.parseTenths('101', 'req', 'range', 100)), 'range');
assert.equal(C.roundTenths(0), 0);
assert.equal(C.roundTenths(354), 35);
assert.equal(C.roundTenths(355), 36);
assert.equal(C.roundTenths(404), 40);
assert.equal(C.roundTenths(405), 41);
assert.equal(C.roundTenths(105), 11);

// ---- Published worked examples and the default A-6 recipe.
const def = compute(C.DEFAULTS);
assert.deepEqual(def, {
  group: 'A-6', label: 'A-6(10)', groupIndex: 10, giRule: 'full',
  general: 'Silt-clay', material: 'Clayey soils',
  p10: 95, p40: 78, p200: 55, ll: 40, pi: 25, nonplastic: false, rounded: false
});
const published = [
  [{ p10: '100', p40: '92', p200: '80', ll: '90', pi: '50' }, 'A-7-5(46)', 'AASHTO 6.4.2 (46.25 rounds to 46)'],
  [{ p10: '100', p40: '85', p200: '60', ll: '25', pi: '1' }, 'A-4(0)', 'AASHTO 6.4.3 (negative reported as zero)'],
  [{ p10: '75', p40: '60', p200: '30', ll: '50', pi: '30' }, 'A-2-7(3)', 'AASHTO 6.4.4 (PI term only)'],
  [{ p10: '100', p40: '80', p200: '58', ll: '30', pi: '10' }, 'A-4(3)', 'Iowa example 3'],
  [{ p10: '100', p40: '96', p200: '95', ll: '60', pi: '40' }, 'A-7-6(42)', 'Iowa example 4']
];
for (const [input, label, source] of published) {
  assert.equal(compute(input).label, label, source);
}

// ---- The rule table, direct boundaries.
const direct = [
  [50, 30, 15, null, 6, 'A-1-a'],
  [51, 30, 15, null, 6, 'A-1-b'],
  [100, 50, 10, null, 0, 'A-1-b'],
  [100, 51, 10, null, 0, 'A-3'],
  [100, 51, 10, 30, 1, 'A-2-4'],
  [100, 51, 30, 41, 10, 'A-2-5'],
  [100, 51, 30, 40, 11, 'A-2-6'],
  [100, 51, 30, 41, 11, 'A-2-7'],
  [100, 60, 36, 40, 10, 'A-4'],
  [100, 60, 36, 41, 10, 'A-5'],
  [100, 60, 36, 40, 11, 'A-6'],
  [100, 60, 36, 41, 11, 'A-7-5'],
  [100, 60, 36, 41, 12, 'A-7-6']
];
for (const [p10, p40, p200, ll, pi, symbol] of direct) {
  assert.equal(C.classify(p10, p40, p200, ll, pi), symbol, `classify ${p10}/${p40}/${p200} LL ${ll} PI ${pi}`);
}
assert.equal(failure(() => C.classify(100, 60, 36, null, 5)), C.MESSAGES.llNeeded, 'missing LL falls through');
assert.equal(C.groupIndex('zero', 50, 30, 8), 0);
assert.equal(C.groupIndex('plastic', 30, 50, 30), 3);
assert.equal(C.groupIndex('full', 55, 40, 25), 10);
assert.equal(C.groupIndex('full', 80, 90, 50), 46);
assert.equal(C.groupIndex('full', 60, 25, 1), 0);
assert.equal(C.groupIndex('full', 58, 30, 10), 3);
assert.equal(C.groupIndex('full', 70, 50, 20), 14);
assert.equal(C.groupIndex('full', 70, 50, 21), 15);
assert.equal(C.groupIndex('full', 36, 48, 16), 2, '1.5 rounds half away from zero');

// ---- Refusals with their exact messages.
const M = C.MESSAGES;
const refusals = [
  [{}, M.p10Required],
  [{ p10: 'abc', p40: '70', p200: '55', ll: '40', pi: '25' }, M.p10Range],
  [{ p10: '95', p40: '101', p200: '55', ll: '40', pi: '25' }, M.p40Range],
  [{ p10: '95', p40: '78', p200: '-5', ll: '40', pi: '25' }, M.p200Range],
  [{ p10: '95.12', p40: '78', p200: '55', ll: '40', pi: '25' }, M.p10Range],
  [{ p10: '95', p40: '78', p200: '55', ll: '40', pi: '' }, M.piRequired],
  [{ p10: '95', p40: '78', p200: '55', ll: '40', pi: '25.25' }, M.piRange],
  [{ p10: '95', p40: '78', p200: '55', ll: 'soil', pi: '25' }, M.llRange],
  [{ p10: '95', p40: '78', p200: '55', ll: '1500', pi: '25' }, M.llRange],
  [{ p10: '40', p40: '60', p200: '20', ll: '30', pi: '8' }, M.monotonic],
  [{ p10: '100', p40: '35.4', p200: '35.5', ll: '30', pi: '8' }, M.monotonic],
  [{ p10: '80', p40: '70', p200: '60', ll: '30', pi: '35' }, M.piAboveLl],
  [{ p10: '80', p40: '70', p200: '20', ll: '', pi: '15' }, M.llNeeded],
  [{ p10: '100', p40: '90', p200: '40', ll: '', pi: '0' }, M.llNeeded]
];
for (const [input, message] of refusals) {
  assert.equal(failure(() => compute(input)), message, JSON.stringify(input));
}

// ---- Independent exact model in BigInt, table-driven and separate from the page.
const X = {
  p10Required: 'Passing No. 10 is required as a percentage from 0 to 100.',
  p10Range: 'Passing No. 10 must be a percentage from 0 to 100 with at most one decimal.',
  p40Required: 'Passing No. 40 is required as a percentage from 0 to 100.',
  p40Range: 'Passing No. 40 must be a percentage from 0 to 100 with at most one decimal.',
  p200Required: 'Passing No. 200 is required as a percentage from 0 to 100.',
  p200Range: 'Passing No. 200 must be a percentage from 0 to 100 with at most one decimal.',
  piRequired: 'Plasticity index is required; enter 0 when the soil is nonplastic (NP).',
  piRange: 'Plasticity index must be a percentage from 0 to 1000 with at most one decimal; enter 0 when the soil is nonplastic (NP).',
  llRange: 'Liquid limit must be a percentage from 0 to 1000 with at most one decimal, or left blank for an A-1 or A-3 soil.',
  piAboveLl: 'The plasticity index cannot be above the liquid limit.',
  monotonic: 'The percentage passing cannot rise as the sieve gets finer: No. 10 must be at least No. 40, and No. 40 at least No. 200.',
  llNeeded: 'Enter the liquid limit: these test results need it to choose between groups (only A-1 and A-3 soils classify without it).'
};
const META = {
  'A-1-a': ['Granular', 'Stone fragments, gravel and sand', 'zero'],
  'A-1-b': ['Granular', 'Stone fragments, gravel and sand', 'zero'],
  'A-3': ['Granular', 'Fine sand', 'zero'],
  'A-2-4': ['Granular', 'Silty or clayey gravel and sand', 'zero'],
  'A-2-5': ['Granular', 'Silty or clayey gravel and sand', 'zero'],
  'A-2-6': ['Granular', 'Silty or clayey gravel and sand', 'plastic'],
  'A-2-7': ['Granular', 'Silty or clayey gravel and sand', 'plastic'],
  'A-4': ['Silt-clay', 'Silty soils', 'full'],
  'A-5': ['Silt-clay', 'Silty soils', 'full'],
  'A-6': ['Silt-clay', 'Clayey soils', 'full'],
  'A-7-5': ['Silt-clay', 'Clayey soils', 'full'],
  'A-7-6': ['Silt-clay', 'Clayey soils', 'full']
};
function parseTenthsModel(raw, required, range, max) {
  const s = raw === null || raw === undefined ? '' : String(raw).trim();
  if (s === '') { if (required) return { err: required }; return { value: null }; }
  if (!/^[0-9]+(\.[0-9])?$/.test(s)) return { err: range };
  const parts = s.split('.');
  const t = BigInt(parts[0]) * 10n + BigInt(parts.length > 1 ? parts[1] : 0);
  if (t > BigInt(max) * 10n) return { err: range };
  return { value: t };
}
function model(input) {
  const o = input || {};
  let r = parseTenthsModel(o.p10, X.p10Required, X.p10Range, 100);
  if (r.err) return { ok: false, error: r.err };
  const p10t = r.value;
  r = parseTenthsModel(o.p40, X.p40Required, X.p40Range, 100);
  if (r.err) return { ok: false, error: r.err };
  const p40t = r.value;
  r = parseTenthsModel(o.p200, X.p200Required, X.p200Range, 100);
  if (r.err) return { ok: false, error: r.err };
  const p200t = r.value;
  r = parseTenthsModel(o.pi, X.piRequired, X.piRange, 1000);
  if (r.err) return { ok: false, error: r.err };
  const pit = r.value;
  r = parseTenthsModel(o.ll, null, X.llRange, 1000);
  if (r.err) return { ok: false, error: r.err };
  const llt = r.value;
  if (llt !== null && pit > llt) return { ok: false, error: X.piAboveLl };
  const p10 = Number((p10t + 5n) / 10n);
  const p40 = Number((p40t + 5n) / 10n);
  const p200 = Number((p200t + 5n) / 10n);
  const pi = Number((pit + 5n) / 10n);
  const ll = llt === null ? null : Number((llt + 5n) / 10n);
  if (p10 < p40 || p40 < p200) return { ok: false, error: X.monotonic };
  const P10 = BigInt(p10), P40 = BigInt(p40), P200 = BigInt(p200), PI = BigInt(pi);
  const LL = ll === null ? null : BigInt(ll);
  const table = [
    ['A-1-a', P200 <= 35n && P10 <= 50n && P40 <= 30n && P200 <= 15n && PI <= 6n],
    ['A-1-b', P200 <= 35n && P40 <= 50n && P200 <= 25n && PI <= 6n],
    ['A-3', P200 <= 35n && P40 >= 51n && P200 <= 10n && PI === 0n],
    ['A-2-4', P200 <= 35n && LL !== null && LL <= 40n && PI <= 10n],
    ['A-2-5', P200 <= 35n && LL !== null && LL >= 41n && PI <= 10n],
    ['A-2-6', P200 <= 35n && LL !== null && LL <= 40n && PI >= 11n],
    ['A-2-7', P200 <= 35n && LL !== null && LL >= 41n && PI >= 11n],
    ['A-4', P200 >= 36n && LL !== null && LL <= 40n && PI <= 10n],
    ['A-5', P200 >= 36n && LL !== null && LL >= 41n && PI <= 10n],
    ['A-6', P200 >= 36n && LL !== null && LL <= 40n && PI >= 11n],
    ['A-7-5', P200 >= 36n && LL !== null && LL >= 41n && PI >= 11n && PI <= LL - 30n],
    ['A-7-6', P200 >= 36n && LL !== null && LL >= 41n && PI >= 11n && PI > LL - 30n]
  ];
  let group = null;
  for (const [name, ok] of table) {
    if (ok) { group = name; break; }
  }
  if (group === null) return { ok: false, error: X.llNeeded };
  const [general, material, rule] = META[group];
  let gi = 0;
  if (rule !== 'zero') {
    const plastic = BigInt(p200 - 15) * BigInt(pi - 10) * 10n;
    let raw = plastic;
    if (rule === 'full') raw += BigInt(p200 - 35) * (200n + 5n * BigInt(ll - 40));
    if (raw > 0n) gi = Number((raw + 500n) / 1000n);
  }
  const rounded = (p10t % 10n !== 0n) || (p40t % 10n !== 0n) || (p200t % 10n !== 0n) ||
    (pit % 10n !== 0n) || (llt !== null && llt % 10n !== 0n);
  return {
    ok: true,
    value: {
      group, label: group + '(' + gi + ')', groupIndex: gi, giRule: rule,
      general, material, p10, p40, p200, ll, pi, nonplastic: pi === 0, rounded
    }
  };
}

// ---- Seeded sweep: 500 valid reports and 200 raw inputs against the model.
let seed = 20261219;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const ri = (lo, hi) => lo + Math.floor(random() * (hi - lo + 1));
const fmt = (t) => (t % 10 === 0 ? String(t / 10) : Math.floor(t / 10) + '.' + (t % 10));
for (let trial = 0; trial < 500; trial += 1) {
  const p200t = ri(0, 1000);
  const p40t = ri(p200t, 1000);
  const p10t = ri(p40t, 1000);
  const blankLL = trial % 7 === 0;
  const llt = blankLL ? null : ri(0, 1200);
  const pit = blankLL ? ri(0, 600) : ri(0, Math.min(llt, 1000));
  const input = {
    p10: fmt(p10t), p40: fmt(p40t), p200: fmt(p200t),
    ll: blankLL ? '' : fmt(llt), pi: fmt(pit)
  };
  const actual = outcome(() => compute(input));
  const expected = model(input);
  assert.deepEqual(actual, expected, 'valid sweep trial ' + trial + ' ' + JSON.stringify(input));
}
const pool = ['', 'abc', '-5', '101', '12.34', '0', '35.5', '100', '1000', '1001'];
for (let trial = 0; trial < 200; trial += 1) {
  const pick = () => (random() < 0.72 ? fmt(ri(0, 1000)) : pool[ri(0, pool.length - 1)]);
  const input = { p10: pick(), p40: pick(), p200: pick(), ll: pick(), pi: pick() };
  const actual = outcome(() => compute(input));
  const expected = model(input);
  assert.deepEqual(actual, expected, 'raw sweep trial ' + trial + ' ' + JSON.stringify(input));
}

// ---- Catalog replay.
let replayed = 0;
for (const testCase of record.testCases) {
  if (testCase.expectedError) {
    assert.equal(failure(() => compute(testCase.input)), testCase.expectedError, testCase.name);
  } else {
    const result = compute(testCase.input);
    for (const [key, value] of Object.entries(testCase.expected)) {
      assert.deepEqual(result[key], value, testCase.name + ' ' + key);
    }
    const expectedModel = model(testCase.input);
    assert.equal(expectedModel.ok, true, 'model accepts ' + testCase.name);
    assert.deepEqual(expectedModel.value, result, 'model matches ' + testCase.name);
  }
  replayed += 1;
}
assert.equal(replayed, record.testCases.length);
assert.equal(record.testCases.length, 40);
assert.equal(record.testCases.filter((item) => item.kind === 'golden').length, 13, 'golden cases');
assert.equal(record.testCases.filter((item) => item.kind === 'boundary').length, 13, 'boundary cases');
assert.equal(record.testCases.filter((item) => item.kind === 'validation').length, 14, 'validation cases');
const resultKeys = Object.keys(compute(C.DEFAULTS)).sort();
assert.deepEqual(Object.keys(record.testCases[0].expected).sort(), resultKeys, 'catalog expected covers every result field');
assert.deepEqual(compute(record.testCases[0].input), record.testCases[0].expected, 'the first catalog case is the default');

// ---- Page contract.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 8, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing id: ' + id);
for (const id of ['p10', 'p40', 'p200', 'll', 'pi']) {
  assert.ok(new RegExp('<label[^>]*\\bfor="' + id + '"').test(html), 'control has a label: ' + id);
  assert.ok(new RegExp('id="' + id + '"[^>]*value="').test(html), 'control has a default value: ' + id);
}
for (const [id, value] of [['p10', '95'], ['p40', '78'], ['p200', '55'], ['ll', '40'], ['pi', '25']]) {
  assert.ok(new RegExp('id="' + id + '"[^>]*value="' + value + '"').test(html), 'markup default matches DEFAULTS: ' + id);
}
assert.ok(/C\.DEFAULTS\[id\]/.test(html), 'the opening values come from the core defaults');
assert.ok(/<form id="aashto-form" novalidate/.test(html), 'the form validates itself');
assert.ok(/type="submit"/.test(html) && /addEventListener\("submit"/.test(html), 'the form submits by button or Enter');
assert.equal((html.match(/<button /g) || []).length, 3, 'one submit, one example and one clear button');
assert.ok(/getElementById\("aashto-example"\)/.test(html) && /getElementById\("aashto-clear"\)/.test(html), 'example and clear exist');
assert.ok(/role="alert"/.test(html) && /aria-live="polite"/.test(html), 'errors and results are announced');
assert.ok(/\.out\[hidden\]\{display:none\}/.test(html), 'the result panel really hides');
assert.ok(/ul\.notes\[hidden\]\{display:none\}/.test(html), 'the notes really hide');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/max-width:600px/.test(html), 'the layout collapses on narrow screens');
assert.ok(/color:var\(--on-accent,#fff\)/.test(html), 'the primary button uses the on-accent token');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'no inline event handlers');
assert.ok(!/type="hidden"/i.test(html), 'no hidden inputs');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

// ---- Catalog record and uniqueness.
assert.equal(record.category, 'Civil & Geotechnical Engineering');
assert.equal(record.subcategory, 'Analysis & validation');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.name, 'AASHTO M 145 Soil Classifier');
assert.equal(record.sources.length, 3, 'three published sources');
assert.deepEqual(record.sources.map((source) => source.url), [
  'https://storethinghiem.vn/uploads/files/AASHTO%20M%20145-91%20(2021).pdf',
  'https://www.in.gov/indot/engineering/files/geotech_design_manual_ch05-lab_testing.pdf',
  'https://user.engineering.uiowa.edu/~swan/courses/53030/notes/classify.pdf'
], 'the sources are the standard, a DOT manual and worked examples');
assert.ok(record.method.length > 1200, 'the method explains the classification');
assert.ok(/M 145/.test(record.method) && /group index/i.test(record.method), 'the method names the standard and the index');
assert.ok(/A-7-5/.test(record.method) && /A-7-6/.test(record.method), 'the method names the A-7 subgroups');
assert.ok((record.guidance || '').length < 600, 'guidance stays short enough for a banner');
for (const tag of ['civil-&-geotechnical-engineering', 'analysis-validation', 'aashto', 'm-145', 'group-index']) {
  assert.ok(record.tags.includes(tag), 'tag present: ' + tag);
}
for (const tag of record.tags) assert.equal(tag, tag.toLowerCase(), 'tags are lowercase');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');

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
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const haystack = [tool.slug, tool.name, tool.description, (tool.aliases || []).join(' ')]
    .join(' ').toLowerCase();
  assert.ok(!/aashto m ?145|highway soil classif/.test(haystack), 'no duplicate capability: ' + tool.slug);
}

console.log('aashto-m145: 700 seeded inputs, ' + replayed +
  ' catalog cases, the published examples, boundaries and the page contract pass');
