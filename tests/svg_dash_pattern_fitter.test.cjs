/* SVG dash pattern fitter: an independent ratio model, the closure invariant over
a broad sweep, the rounded-pair seam, the refusals, the catalog cases, the
uniqueness guards and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'svg-dash-pattern-fitter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const startMarker = '/* dashfit-core:start */';
const endMarker = '/* dashfit-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { Math, Number, String, Object, JSON, RegExp, Array, Error, isFinite, module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = DashFitCore;', sandbox);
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
const count = (length, repeats, share) => ({ mode: 'repeats', length: String(length), repeats: String(repeats), share: String(share) });
const pair = (length, dash, gap) => ({ mode: 'dashgap', length: String(length), dash: String(dash), gap: String(gap) });

// ---- Exported contract.
assert.deepEqual(Object.keys(C).sort(),
  ['DEFAULTS', 'ERRORS', 'LIMITS', 'calculate', 'formatFixed', 'formatLength', 'formatSigned', 'round3', 'trim']);
assert.deepEqual(plain(C.DEFAULTS),
  { mode: 'repeats', length: '628.32', repeats: '12', share: '50', dash: '26.18', gap: '26.18' });
assert.deepEqual(plain(C.LIMITS),
  { lengthMin: 0.01, lengthMax: 1000000, repeatsMax: 10000, dashMin: 0.001, dashMax: 1000000,
    gapMin: 0.001, gapMax: 1000000, shareMin: 1, shareMax: 99 });

// ---- An independent model. The page divides the length into periods and scales
// the requested pair; this model works from the dash-to-gap ratio instead, so a
// shared mistake in either derivation shows up as a disagreement.
function ratioModel(length, n, dashShare) {
  const period = length / n;
  const r = dashShare / 100;
  return { period, dash: period * r, gap: period * (1 - r) };
}

let sweep = 0;
for (const length of [1, 10, 50, 100.5, 314.159, 628.32, 1000, 1000000]) {
  for (const n of [1, 2, 3, 5, 8, 12, 60, 144, 10000]) {
    for (const share of [1, 10, 25, 33, 50, 60, 66, 75, 90, 99]) {
      const actual = run(count(length, n, share));
      const model = ratioModel(length, n, share);
      const where = `L=${length} N=${n} share=${share}`;
      near(actual.period, model.period, 1e-9, 'period ' + where);
      near(actual.dash, model.dash, 1e-9, 'dash ' + where);
      near(actual.gap, model.gap, 1e-9, 'gap ' + where);
      near(actual.dash + actual.gap, actual.period, 1e-9, 'dash + gap is the period ' + where);
      near(actual.share, share, 1e-9, 'share round trip ' + where);
      assert.equal(actual.repeats, n);
      // The printed pair repeats N times, and the seam is exactly what is left
      // over: printedTotal + seam = length, so nothing is silently dropped.
      near(actual.printedTotal + actual.seam, length, 1e-9, 'printed total plus seam ' + where);
      near(actual.printedPeriod, actual.printedDash + actual.printedGap, 1e-9, 'printed period ' + where);
      assert.ok(Math.abs(actual.printedDash - actual.dash) <= 5e-4 + 1e-12, 'dash is rounded to 3 dp ' + where);
      assert.ok(Math.abs(actual.printedGap - actual.gap) <= 5e-4 + 1e-12, 'gap is rounded to 3 dp ' + where);
      const parsed = actual.dasharray.split(' ').map(Number);
      assert.equal(parsed.length, 2, 'the dasharray holds two values ' + where);
      near(parsed[0], actual.printedDash, 1e-12, 'dasharray dash ' + where);
      near(parsed[1], actual.printedGap, 1e-12, 'dasharray gap ' + where);
      assert.equal(actual.css, 'stroke-dasharray: ' + actual.dasharray + ';');
      assert.ok(actual.dash > 0 && actual.gap > 0, 'both lengths stay positive ' + where);
      sweep += 1;
    }
  }
}
assert.equal(sweep, 720, 'the sweep is broad: ' + sweep);

// ---- Dash-count mode always closes the geometry itself: the exact repeat count
// it reports is the count the user asked for, and the period divides the path.
assert.equal(run(count(628.32, 12, 50)).exactRepeats, 12);
assert.equal(run(count(628.32, 12, 50)).scale, 1);
assert.equal(run(count(628.32, 12, 50)).stretchPercent, 0);
near(run(count(628.32, 12, 50)).period * 12, 628.32, 1e-9, 'twelve periods fill the path');

// ---- Dash-and-gap mode: the ratio survives the rescaling, the period divides the
// path, and the unrounded repeat count is the length over the requested period.
const pairs = [
  [628.32, 30, 30], [376.99, 16, 8], [1000, 40, 10], [100, 6, 4], [50, 1, 1],
  [1000000, 1000, 250], [89, 40, 20], [600, 25, 25], [9.99, 0.001, 0.002]
];
let pairSweep = 0;
for (const [length, dashIn, gapIn] of pairs) {
  const actual = run(pair(length, dashIn, gapIn));
  const requested = dashIn + gapIn;
  const where = `L=${length} d=${dashIn} g=${gapIn}`;
  near(actual.exactRepeats, length / requested, 1e-9, 'exact repeats ' + where);
  assert.ok(Math.abs(actual.repeats - Math.round(length / requested)) <= 1, 'whole repeats are the rounded count ' + where);
  near(actual.period * actual.repeats, length, 1e-9, 'the fitted period divides the path ' + where);
  near(actual.dash / actual.gap, dashIn / gapIn, 1e-9, 'the dash-to-gap ratio survives ' + where);
  near(actual.scale, actual.period / requested, 1e-9, 'the scale is period over requested period ' + where);
  near(actual.stretchPercent, (actual.period / requested - 1) * 100, 1e-9, 'the stretch is the period change ' + where);
  near(actual.printedTotal + actual.seam, length, 1e-9, 'printed total plus seam ' + where);
  assert.ok(actual.repeats >= 1 && actual.repeats <= 10000, 'the count stays in range ' + where);
  pairSweep += 1;
}
assert.equal(pairSweep, 9);

// A larger requested period fits fewer dashes, and the rounding never invents one.
for (const length of [100, 628.32, 1000]) {
  let previous = Infinity;
  for (const requested of [4, 5, 8, 10, 16, 20, 32, 50, 100]) {
    const actual = run(pair(length, requested / 2, requested / 2));
    assert.ok(actual.repeats <= previous, 'a longer period fits no more dashes: ' + length + ' ' + requested);
    previous = actual.repeats;
  }
}
const stretched = run(pair(89, 40, 20));
assert.ok(stretched.stretchPercent > 40, 'nearly two repeats are stretched into one: ' + stretched.stretchPercent);
const exactFit = run(pair(600, 25, 25));
assert.equal(exactFit.stretchPercent, 0, 'an exact fit is not rescaled');
assert.equal(exactFit.scale, 1);

// ---- Rounding is visible: a pair that does not divide the path reports the seam,
// and the default example closes exactly.
const defaultCase = run({});
near(defaultCase.period, 52.36, 1e-12, 'the default period');
assert.equal(defaultCase.dasharray, '26.18 26.18');
assert.equal(defaultCase.seam, 0);
assert.equal(defaultCase.seamPercent, 0);
const uneven = run(count(314.159, 8, 60));
assert.equal(uneven.dasharray, '23.562 15.708');
near(uneven.seam, -0.001, 1e-12, 'the rounded pair repeats a thousandth past the path');
assert.equal(run(pair(628.32, 30, 30)).dasharray, '31.416 31.416');
assert.equal(run(count(0.01, 1, 50)).dasharray, '0.005 0.005');
const comma = run({ mode: 'repeats', length: '628,32', repeats: '12', share: '50' });
near(comma.period, defaultCase.period, 0, 'decimal commas are accepted');

// ---- Refusals are the page's user-facing messages.
assert.equal(failure(count('', 12, 50)), C.ERRORS.lengthMissing);
for (const bad of ['abc', '0', '-5', '5e2', '1000001', '12px']) {
  assert.equal(failure(count(bad, 12, 50)), C.ERRORS.length, 'refused length ' + bad);
}
assert.equal(failure(count(628.32, '', 50)), C.ERRORS.repeatsMissing);
for (const bad of ['0', '0.5', '12.5', '10001', 'x']) {
  assert.equal(failure(count(628.32, bad, 50)), C.ERRORS.repeats, 'refused dash count ' + bad);
}
assert.equal(failure(count(628.32, 12, '')), C.ERRORS.shareMissing);
for (const bad of ['0', '100', '101', '0.5', 'abc']) {
  assert.equal(failure(count(628.32, 12, bad)), C.ERRORS.share, 'refused share ' + bad);
}
assert.equal(failure(pair(628.32, '', 30)), C.ERRORS.dashMissing);
for (const bad of ['0', '-1', '1000001', '1e2']) {
  assert.equal(failure(pair(628.32, bad, 30)), C.ERRORS.dash, 'refused dash ' + bad);
}
assert.equal(failure(pair(628.32, 30, '')), C.ERRORS.gapMissing);
for (const bad of ['0', '-1', '1000001', '1e2']) {
  assert.equal(failure(pair(628.32, 30, bad)), C.ERRORS.gap, 'refused gap ' + bad);
}
assert.equal(failure(pair(50, 30, 30)), C.ERRORS.period);
assert.equal(failure(pair(50, 50, 1)), C.ERRORS.period);
assert.equal(failure(pair(1000000, 10, 10)), C.ERRORS.tooMany);
assert.equal(failure(pair(1000000, 0.001, 0.001)), C.ERRORS.tooMany);
assert.equal(failure({ mode: 'nonsense', length: '100' }), 'Choose whether to fit by dash count or by dash and gap.');

// ---- Number formatting.
assert.equal(C.trim(26.18), '26.18');
assert.equal(C.trim(0.005), '0.005');
assert.equal(C.trim(100), '100');
assert.equal(C.trim(12.5), '12.5');
assert.equal(C.round3(15.7079166), 15.708);
assert.equal(C.formatFixed(1234.5, 3), '1,234.500');
assert.equal(C.formatFixed(0.001, 3), '0.001');
assert.equal(C.formatFixed(-0.0012, 3), '-0.001');
assert.equal(C.formatLength(52.36), '52.360 px');
assert.equal(C.formatSigned(4.72), '+4.720');
assert.equal(C.formatSigned(-1.8255208), '-1.826');
assert.equal(C.formatSigned(0.0001), '0.000');

// ---- Catalog cases.
assert.equal(record.testCases.length, 25, 'the record ships twenty-five cases');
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
assert.deepEqual(counts, { golden: 6, boundary: 6, validation: 13 }, 'case mix');
assert.ok(checked >= 90, 'the cases replay many fields: ' + checked);

// ---- Counts the release ships.
assert.equal(catalog.tools.length, 3082, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2820, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Design').length, 80, 'Design count');

// ---- Uniqueness: no other record shares the slug, name, alias or tag set.
const others = catalog.tools.filter((tool) => tool.slug !== slug);
assert.ok(!others.some((tool) => tool.name.toLowerCase() === record.name.toLowerCase()));
const aliases = new Set(others.flatMap((tool) => (tool.aliases || []).map((alias) => alias.toLowerCase())));
for (const alias of record.aliases) assert.ok(!aliases.has(alias.toLowerCase()), 'alias reused: ' + alias);
const tagSets = new Set(others.map((tool) => (tool.tags || []).slice().sort().join('|')));
assert.ok(!tagSets.has(record.tags.slice().sort().join('|')), 'the tag set is reused');
const conversions = JSON.parse(fs.readFileSync(path.join(root, 'data/generated-conversion-tools.json'), 'utf8'));
assert.ok(JSON.stringify(conversions).indexOf(slug) === -1, 'not a conversion redirect');
const workbenches = JSON.parse(fs.readFileSync(path.join(root, 'data/formula-workbenches.json'), 'utf8'));
assert.ok(JSON.stringify(workbenches).indexOf(slug) === -1, 'not a formula workbench');
for (const concept of ['dasharray', 'stroke-dash', 'dash pattern', 'dashoffset', 'dashed stroke']) {
  const clash = others.filter((tool) => (tool.slug + ' ' + tool.name + ' ' + (tool.aliases || []).join(' '))
    .toLowerCase().indexOf(concept) > -1);
  assert.ok(clash.length === 0, 'concept already present: ' + concept + ' -> ' + clash.map((t) => t.slug));
}

// ---- The record is complete and conservative.
assert.equal(record.category, 'Design');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.ok(record.method && record.method.length > 900, 'the method is documented');
assert.ok(record.method.indexOf('pathLength') > -1, 'the method names the pathLength alternative');
assert.ok(record.sources.length >= 2 && record.sources.every((source) => /^https:\/\//.test(source.url)),
  'the sources are cited with absolute https URLs');
assert.ok(!('testCaseCount' in record), 'testCaseCount belongs to tool-meta');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\(['"]([^'"]+)['"]\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 5, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
for (const field of ['in-length', 'in-repeats', 'in-share', 'in-dash', 'in-gap']) {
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
assert.ok(/\[hidden\]\{display:none!important\}/.test(html), 'hidden fields and panels stay hidden');
assert.ok(!/class="back"/.test(html), 'the shell injects the breadcrumb, so no page back link');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\/(?!www\.w3\.org\/2000\/svg)/.test(html), 'no external URLs besides the SVG namespace');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(/name="mode" value="repeats"/.test(html) && /name="mode" value="dashgap"/.test(html), 'both fit modes');
assert.ok(/createElementNS\(NS, "circle"\)/.test(html), 'the preview ring is built in the SVG namespace');

console.log('svg dash pattern fitter: ' + record.testCases.length + ' catalog cases (' + checked + ' fields), '
  + sweep + ' count sweep points, ' + pairSweep + ' pair cases, ' + catalog.tools.length + ' records');
