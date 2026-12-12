/* Dot gain (TVI): an independent mixture-reflectance model solved by bisection,
   the Murray-Davies invariants, the refusals, the catalog cases, the uniqueness
   guards and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'dot-gain-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const startMarker = '/* dotgain-core:start */';
const endMarker = '/* dotgain-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { Math, Number, String, Object, JSON, RegExp, Array, Error, isFinite, module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = DotGainCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.calculate(input));
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};
const pick = (object, dotted) => dotted.split('.').reduce((value, key) => (value == null ? value : value[key]), object);
const near = (actual, expected, tolerance, label) =>
  assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)),
    `${label}: ${actual} vs ${expected}`);
const input = (tint, dt, ds, dp) => ({
  tint: String(tint), tintDensity: String(dt), solidDensity: String(ds), paperDensity: String(dp)
});
const reflectance = (d) => Math.pow(10, -d);

// ---- Exported contract.
assert.deepEqual(Object.keys(C).sort(),
  ['DEFAULTS', 'ERRORS', 'LIMITS', 'apparentDotArea', 'calculate', 'formatDensity', 'formatFixed',
    'formatNumber', 'formatPercent', 'formatPoints', 'round']);
assert.deepEqual(plain(C.DEFAULTS),
  { tint: '50', tintDensity: '0.47', solidDensity: '1.40', paperDensity: '0.05' });
assert.deepEqual(plain(C.LIMITS), { tintMin: 1, tintMax: 99, densityMax: 4, paperMax: 2 });

// ---- An independent model: the patch reflectance is a mixture of paper and
// solid, R = (1 - a) Rp + a Rs. Recover a by bisection on that mixture instead
// of using the closed form the page ships.
function mixtureArea(dt, ds, dp) {
  const rp = reflectance(dp);
  const rs = reflectance(ds);
  const target = reflectance(dt);
  const f = (a) => (1 - a) * rp + a * rs - target;
  let low = 0;
  let high = 1.5;
  assert.ok(f(low) >= 0, 'the paper is the lightest end');
  assert.ok(f(high) <= 0, 'the solid is the darkest end');
  for (let i = 0; i < 200; i += 1) {
    const mid = (low + high) / 2;
    if (f(mid) > 0) low = mid; else high = mid;
  }
  return ((low + high) / 2) * 100;
}

let sweep = 0;
for (const dp of [0, 0.03, 0.05, 0.12]) {
  for (const ds of [0.9, 1.2, 1.4, 1.8, 2.4, 4]) {
    for (const fraction of [0.05, 0.2, 0.4, 0.6, 0.8, 0.95]) {
      const dt = dp + fraction * (ds - dp);
      const actual = run(input(50, dt, ds, dp));
      const model = mixtureArea(dt, ds, dp);
      const where = `dt=${dt} ds=${ds} dp=${dp}`;
      near(actual.dotAreaPercent, model, 1e-6, 'apparent dot area ' + where);
      near(actual.tvi, model - 50, 1e-6, 'tonal value increase ' + where);
      // The mixture identity the closed form was solved from.
      const a = actual.dotAreaPercent / 100;
      near((1 - a) * reflectance(dp) + a * reflectance(ds), reflectance(dt), 1e-11, 'mixture ' + where);
      near(actual.tintAbovePaper, dt - dp, 1e-11, 'tint above paper ' + where);
      near(actual.solidAbovePaper, ds - dp, 1e-11, 'solid above paper ' + where);
      assert.ok(actual.dotAreaPercent > 0 && actual.dotAreaPercent < 100,
        'the area sits between paper and solid ' + where);
      sweep += 1;
    }
  }
}
assert.equal(sweep, 144, 'the sweep is broad: ' + sweep);

// ---- Monotonicity: a denser tint patch is a larger dot, and a denser solid
// makes the same tint patch a smaller apparent area. The paper density cancels
// because it appears in every term.
for (const ds of [1.2, 1.4, 1.8]) {
  let previous = -1;
  for (let step = 1; step <= 40; step += 1) {
    const dt = 0.05 + (ds - 0.05) * (step / 41);
    const area = run(input(50, dt, ds, 0.05)).dotAreaPercent;
    assert.ok(area > previous, 'the area grows with the tint density');
    previous = area;
  }
}
const light = run(input(50, 0.4, 1.2, 0.05)).dotAreaPercent;
const dense = run(input(50, 0.4, 2.4, 0.05)).dotAreaPercent;
assert.ok(dense < light, 'a denser solid makes the same tint a smaller apparent area');
for (const dp of [0, 0.04, 0.09]) {
  const base = run(input(40, 0.35, 1.3, dp)).dotAreaPercent;
  const shifted = run(input(40, 0.35 + 0.2, 1.3 + 0.2, dp + 0.2)).dotAreaPercent;
  near(shifted, base, 1e-9, 'adding the same density to all three readings cancels ' + dp);
}

// ---- Endpoints, approached from inside the ordering rule.
const atPaper = run(input(30, 0.0500001, 1.4, 0.05)).dotAreaPercent;
assert.ok(atPaper > 0 && atPaper < 0.01, 'a tint a hair above the paper is almost no ink: ' + atPaper);
const justAbove = run(input(50, 1.39, 1.4001, 0.05)).dotAreaPercent;
assert.ok(justAbove > 99, 'a solid a hair above the tint is nearly solid: ' + justAbove);
const nearSolid = run(input(90, 1.3999, 1.4, 0.05)).dotAreaPercent;
assert.ok(nearSolid > 99.99 && nearSolid < 100, 'a tint just under the solid is nearly solid');
const defaultCase = run({});
near(defaultCase.dotAreaPercent, 64.8791034672, 1e-9, 'the defaults are the documented example');
near(defaultCase.tvi, 14.8791034672, 1e-9, 'the default gain');
const comma = run({ tint: '50', tintDensity: '0,47', solidDensity: '1,40', paperDensity: '0,05' });
near(comma.dotAreaPercent, defaultCase.dotAreaPercent, 0, 'decimal commas are accepted');

// ---- Refusals are the page's user-facing messages.
assert.equal(failure(input('', 0.47, 1.4, 0.05)), C.ERRORS.tintMissing);
assert.equal(failure(input(0, 0.47, 1.4, 0.05)), C.ERRORS.tint);
assert.equal(failure(input(100, 0.47, 1.4, 0.05)), C.ERRORS.tint);
for (const bad of ['abc', '-5', '5e1', '50%', '101']) {
  assert.equal(failure(input(bad, 0.47, 1.4, 0.05)), C.ERRORS.tint, 'refused tint ' + bad);
}
assert.equal(failure({ tint: '50', tintDensity: '', solidDensity: '1.4', paperDensity: '0.05' }),
  C.ERRORS.tintDensityMissing);
assert.equal(failure({ tint: '50', tintDensity: '0.47', solidDensity: '', paperDensity: '0.05' }),
  C.ERRORS.solidDensityMissing);
assert.equal(failure({ tint: '50', tintDensity: '0.47', solidDensity: '1.4', paperDensity: '' }),
  C.ERRORS.paperDensityMissing);
for (const bad of ['abc', '-0.1', '4.5', '1e0']) {
  assert.equal(failure({ tint: '50', tintDensity: bad, solidDensity: '1.4', paperDensity: '0.05' }),
    C.ERRORS.tintDensity, 'refused tint density ' + bad);
}
for (const bad of ['-1', '4.1', '0']) {
  assert.equal(failure({ tint: '50', tintDensity: '0.47', solidDensity: bad, paperDensity: '0.05' }),
    C.ERRORS.solidDensity, 'refused solid density ' + bad);
}
for (const bad of ['-0.1', '2.5']) {
  assert.equal(failure({ tint: '50', tintDensity: '0.47', solidDensity: '1.4', paperDensity: bad }),
    C.ERRORS.paperDensity, 'refused paper density ' + bad);
}
// Ordering: paper < tint < solid.
assert.equal(failure(input(50, 0.05, 1.4, 0.05)), C.ERRORS.order);
assert.equal(failure(input(50, 0.04, 1.4, 0.05)), C.ERRORS.order);
assert.equal(failure(input(50, 1.4, 1.4, 0.05)), C.ERRORS.order);
assert.equal(failure(input(50, 1.5, 1.4, 0.05)), C.ERRORS.order);
assert.equal(failure(input(50, 0.47, 0.4, 0.05)), C.ERRORS.order);

// ---- Number formatting.
assert.equal(C.formatPercent(64.8791034672), '64.88%');
assert.equal(C.formatPercent(0.959672507), '0.96%');
assert.equal(C.formatPercent(100), '100.00%');
assert.equal(C.formatDensity(1.4), '1.40');
assert.equal(C.formatDensity(0.47), '0.47');
assert.equal(C.formatDensity(0), '0.00');
assert.equal(C.formatPoints(14.8791034672), '+14.88 points');
assert.equal(C.formatPoints(-14.1877756242), '-14.19 points');
assert.equal(C.formatPoints(1), '+1.00 points');
assert.equal(C.formatPoints(-1), '-1.00 points');
assert.equal(C.formatPoints(0), '0.00 points');
assert.equal(C.formatPoints(0.001), '0.00 points');
assert.equal(C.formatNumber(1234.5, 6), '1,234.5');

// ---- Catalog cases.
assert.equal(record.testCases.length, 20, 'the record ships twenty cases');
let counts = { golden: 0, boundary: 0, validation: 0 };
let checked = 0;
for (const testCase of record.testCases) {
  counts[testCase.kind] += 1;
  const message = failure(testCase.input);
  if (testCase.expectedError) {
    assert.equal(message, testCase.expectedError, testCase.name);
    continue;
  }
  assert.equal(message, null, testCase.name + ' should compute: ' + message);
  const result = run(testCase.input);
  for (const [target, expected] of Object.entries(testCase.expected)) {
    const actual = pick(result, target);
    if (typeof expected === 'number' && typeof actual === 'number') {
      assert.ok(Math.abs(actual - expected) <= 1e-9 * Math.max(1, Math.abs(expected)),
        `${testCase.name}: ${target} ${actual} vs ${expected}`);
    } else {
      assert.equal(actual, expected, `${testCase.name}: ${target}`);
    }
    checked += 1;
  }
}
assert.deepEqual(counts, { golden: 6, boundary: 7, validation: 7 }, 'case mix');
assert.ok(checked >= 60, 'the cases replay many fields: ' + checked);

// ---- Counts the release ships.
assert.equal(catalog.tools.length, 2914, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2652, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Design').length, 74, 'Design count');

// ---- Uniqueness: no other record shares the slug, name, alias or tag set.
const others = catalog.tools.filter((tool) => tool.slug !== slug);
assert.ok(!others.some((tool) => tool.slug === slug));
assert.ok(!others.some((tool) => tool.name.toLowerCase() === record.name.toLowerCase()));
const aliases = new Set(others.flatMap((tool) => (tool.aliases || []).map((alias) => alias.toLowerCase())));
for (const alias of record.aliases) assert.ok(!aliases.has(alias.toLowerCase()), 'alias reused: ' + alias);
const tagSets = new Set(others.map((tool) => (tool.tags || []).slice().sort().join('|')));
assert.ok(!tagSets.has(record.tags.slice().sort().join('|')), 'the tag set is reused');
const conversions = JSON.parse(fs.readFileSync(path.join(root, 'data/generated-conversion-tools.json'), 'utf8'));
assert.ok(JSON.stringify(conversions).indexOf(slug) === -1, 'not a conversion redirect');
const workbenches = JSON.parse(fs.readFileSync(path.join(root, 'data/formula-workbenches.json'), 'utf8'));
assert.ok(JSON.stringify(workbenches).indexOf(slug) === -1, 'not a formula workbench');
for (const concept of ['dot gain', 'tone value increase', 'murray-davies', 'dot area', 'tvi calculator', 'densitometer']) {
  const clash = others.filter((tool) => (tool.slug + ' ' + tool.name + ' ' + (tool.aliases || []).join(' '))
    .toLowerCase().indexOf(concept) > -1);
  assert.ok(clash.length === 0, 'concept already present: ' + concept + ' -> ' + clash.map((t) => t.slug));
}

// ---- The record is complete and conservative.
assert.equal(record.category, 'Design');
assert.equal(record.subcategory, 'Analysis & validation');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.ok(record.method && record.method.length > 900, 'the method is documented');
assert.ok(record.method.indexOf('n = 1') > -1, 'the method states the Yule-Nielsen assumption');
assert.ok(record.sources.length >= 2 && record.sources.every((source) => /^https:\/\//.test(source.url)),
  'the sources are cited with absolute https URLs');
assert.ok(!('testCaseCount' in record), 'testCaseCount belongs to tool-meta');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\(['"]([^'"]+)['"]\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 5, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
for (const field of ['in-tint', 'in-tint-density', 'in-solid-density', 'in-paper-density']) {
  assert.ok(new RegExp(`<label[^>]*for="${field}"`).test(html), 'labelled control: ' + field);
  assert.ok(new RegExp(`id="${field}"`).test(html), 'present control: ' + field);
}
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main\b/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/overflow-wrap:anywhere/.test(html), 'long values wrap instead of clipping');
assert.ok(/max-width:none/.test(html), 'the shared 720 px input cap is lifted');
assert.ok(!/class="back"/.test(html), 'the shell injects the breadcrumb, so no page back link');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('dot gain (TVI): ' + record.testCases.length + ' catalog cases (' + checked + ' fields), '
  + sweep + ' sweep points, ' + catalog.tools.length + ' records');
