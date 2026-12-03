/* Wet felting shrinkage: an independent layout model, a seeded sweep, catalog
   replay, and the page's offline contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'wet-felting-shrinkage-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* wet-felting-shrinkage-core:start */';
const endMarker = '/* wet-felting-shrinkage-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|fetch\(|localStorage|navigator\./.test(core), 'the core stays free of DOM and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = WetFeltingShrinkageCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.solve(input));
const failure = (input) => {
  try { C.solve(input); } catch (error) { return error.message; }
  return null;
};

// ---- Independent model: parses the same strings and divides by (1 - rate).
const LIMITS = {
  metric: { finishedMin: 0.5, finishedMax: 500, sampleMin: 1, sampleMax: 500, afterMin: 0.1, step: 0.5, length: 'cm' },
  imperial: { finishedMin: 0.25, finishedMax: 200, sampleMin: 0.5, sampleMax: 200, afterMin: 0.05, step: 0.25, length: 'in' }
};
function oracle(input) {
  const units = input.units || 'metric';
  const lim = LIMITS[units];
  const mode = input.mode || 'sample';
  const pick = (key, fallback) => Number(input[key] == null ? fallback : input[key]);
  const fw = pick('finishedWidth', 30);
  const fl = pick('finishedLength', 40);
  let sw;
  let sl;
  if (mode === 'percent') {
    sw = pick('shrinkWidth', 30);
    sl = pick('shrinkLength', 30);
  } else {
    sw = (pick('sampleBeforeWidth', 20) - pick('sampleAfterWidth', 14)) / pick('sampleBeforeWidth', 20) * 100;
    sl = (pick('sampleBeforeLength', 20) - pick('sampleAfterLength', 14)) / pick('sampleBeforeLength', 20) * 100;
  }
  const lw = fw / (1 - sw / 100);
  const ll = fl / (1 - sl / 100);
  const ceilStep = (value) => Math.ceil(value / lim.step - 1e-9) * lim.step;
  return {
    lw,
    ll,
    cw: ceilStep(lw),
    cl: ceilStep(ll),
    mw: 1 / (1 - sw / 100),
    ml: 1 / (1 - sl / 100),
    area: lw * ll,
    finished: fw * fl,
    mult: lw * ll / (fw * fl),
    sw,
    sl
  };
}

const near = (actual, expected, message, tolerance = 1e-6) =>
  assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), message + ' (' + actual + ' vs ' + expected + ')');

// ---- The default example, pinned by hand.
const base = run({});
assert.equal(base.headline, 'Layout 43 \u00d7 57.5 cm', 'the default headline');
assert.equal(base.subline, '30% \u00d7 30% shrink \u00b7 layout is 2.04\u00d7 the finished area', 'the default subline');
assert.equal(base.shrinkWidth, 30, 'the sample rate from 20 cm to 14 cm');
near(base.layoutWidthExact, 300 / 7, 'the exact layout width is 30 / 0.7');
near(base.layoutLengthExact, 400 / 7, 'the exact layout length is 40 / 0.7');
assert.equal(base.layoutWidth, 43, 'the cut width rounds up to the half centimetre');
assert.equal(base.layoutLength, 57.5, 'the cut length rounds up to the half centimetre');
near(base.areaMultiplier, 100 / 49, 'thirty percent per axis is 2.0408 times the area');
assert.equal(base.finishedArea, 1200, 'the finished area');
near(base.layoutArea, 2448.9795918367345, 'the layout area uses the exact sides', 1e-12);
assert.equal(base.lengthUnit, 'cm', 'metric length unit');
assert.equal(base.areaUnit, 'cm\u00b2', 'metric area unit');

// ---- The inverse rule: adding the percentage is not the same as dividing.
const added = 30 * 1.3;
const divided = 30 / 0.7;
assert.ok(added < divided, 'multiplying by 1.3 is short of the true 30% layout');
near(base.layoutWidthExact / added, divided / added, 'the page follows the division, not the multiplier');
assert.ok(Math.abs(base.layoutWidthExact - divided) < 1e-9, 'the layout width is the divided size');
assert.ok(Math.abs(added - base.layoutWidthExact) > 3, 'the shortcut is more than three centimetres short');

// ---- Known percentage, per axis, zero and imperial.
const metric = run({ mode: 'percent', finishedWidth: '30', finishedLength: '30', shrinkWidth: '30', shrinkLength: '30' });
assert.equal(metric.headline, 'Layout 43 \u00d7 43 cm');
const asym = run({ mode: 'percent', finishedWidth: '25', finishedLength: '50', shrinkWidth: '20', shrinkLength: '40' });
assert.equal(asym.headline, 'Layout 31.5 \u00d7 83.5 cm');
near(asym.multiplierWidth, 1.25, 'twenty percent width multiplier');
near(asym.multiplierLength, 5 / 3, 'forty percent length multiplier');
near(asym.areaMultiplier, 25 / 12, 'per-axis area multiplier');
const none = run({ mode: 'percent', finishedWidth: '40', finishedLength: '60', shrinkWidth: '0', shrinkLength: '0' });
assert.equal(none.headline, 'Layout 40 \u00d7 60 cm');
assert.equal(none.subline, '0% \u00d7 0% shrink \u00b7 layout is 1\u00d7 the finished area');
const inches = run({ units: 'imperial', mode: 'percent', finishedWidth: '12', finishedLength: '16', shrinkWidth: '30', shrinkLength: '30' });
assert.equal(inches.headline, 'Layout 17.25 \u00d7 23 in');
assert.equal(inches.lengthUnit, 'in');
assert.equal(inches.areaUnit, 'in\u00b2');
near(inches.layoutWidthExact, 12 / 0.7, 'the imperial layout width');
const half = run({ mode: 'percent', finishedWidth: '200', finishedLength: '300', shrinkWidth: '50', shrinkLength: '50' });
assert.equal(half.headline, 'Layout 400 \u00d7 600 cm');
near(half.areaMultiplier, 4, 'fifty percent per axis is four times the area');

// ---- Sample mode derives each axis separately.
const sample = run({ mode: 'sample', finishedWidth: '20', finishedLength: '30', sampleBeforeWidth: '20', sampleBeforeLength: '25', sampleAfterWidth: '16', sampleAfterLength: '15' });
assert.equal(sample.shrinkWidth, 20, 'twenty percent from the width sample');
assert.equal(sample.shrinkLength, 40, 'forty percent from the length sample');
assert.equal(sample.headline, 'Layout 25 \u00d7 50 cm');

// ---- Seeded sweep: the page and the independent model must agree.
let seed = 20261203;
function random() {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
}
const round2 = (value) => Math.round(value * 100) / 100;
let compared = 0;
for (let trial = 0; trial < 400; trial += 1) {
  const units = trial % 2 === 0 ? 'metric' : 'imperial';
  const lim = LIMITS[units];
  const mode = trial % 4 < 2 ? 'percent' : 'sample';
  const fw = round2(lim.finishedMin + random() * (lim.finishedMax - lim.finishedMin));
  const fl = round2(lim.finishedMin + random() * (lim.finishedMax - lim.finishedMin));
  const rateW = Math.round(random() * 70 * 100) / 100;
  const rateL = Math.round(random() * 70 * 100) / 100;
  const input = { units, mode, finishedWidth: String(fw), finishedLength: String(fl) };
  if (mode === 'percent') {
    input.shrinkWidth = String(rateW);
    input.shrinkLength = String(rateL);
  } else {
    const beforeW = round2(lim.sampleMin + random() * (lim.sampleMax - lim.sampleMin));
    const beforeL = round2(lim.sampleMin + random() * (lim.sampleMax - lim.sampleMin));
    const afterW = round2(beforeW * (1 - rateW / 100));
    const afterL = round2(beforeL * (1 - rateL / 100));
    input.sampleBeforeWidth = String(beforeW);
    input.sampleBeforeLength = String(beforeL);
    input.sampleAfterWidth = String(Math.max(afterW, lim.afterMin));
    input.sampleAfterLength = String(Math.max(afterL, lim.afterMin));
  }
  const result = run(input);
  const model = oracle(input);
  near(result.layoutWidthExact, model.lw, 'layout width in trial ' + trial);
  near(result.layoutLengthExact, model.ll, 'layout length in trial ' + trial);
  near(result.layoutWidth, model.cw, 'cut width in trial ' + trial);
  near(result.layoutLength, model.cl, 'cut length in trial ' + trial);
  near(result.multiplierWidth, model.mw, 'width multiplier in trial ' + trial);
  near(result.multiplierLength, model.ml, 'length multiplier in trial ' + trial);
  near(result.areaMultiplier, model.mult, 'area multiplier in trial ' + trial);
  near(result.shrinkWidth, model.sw, 'width rate in trial ' + trial);
  near(result.layoutArea, model.area, 'layout area in trial ' + trial);
  assert.ok(result.layoutWidth >= result.layoutWidthExact - 1e-9, 'cut width never below exact in trial ' + trial);
  assert.ok(result.layoutWidth - result.layoutWidthExact < lim.step + 1e-9, 'cut width within one step in trial ' + trial);
  assert.ok(result.layoutLength >= result.layoutLengthExact - 1e-9, 'cut length never below exact in trial ' + trial);
  assert.ok(result.layoutLength - result.layoutLengthExact < lim.step + 1e-9, 'cut length within one step in trial ' + trial);
  compared += 1;
}
assert.ok(compared === 400, 'the sweep compared every trial');

// ---- Boundaries, pinned by exact values.
const zero = run({ mode: 'percent', finishedWidth: '7.1', finishedLength: '7.1', shrinkWidth: '0', shrinkLength: '0' });
assert.equal(zero.layoutWidth, 7.5, 'a cut size rounds up to the next half centimetre');
const quarter = run({ units: 'imperial', mode: 'percent', finishedWidth: '10', finishedLength: '10', shrinkWidth: '33', shrinkLength: '33' });
assert.equal(quarter.layoutWidth, 15, 'an imperial cut size rounds up to the next quarter inch');
assert.equal(quarter.headline, 'Layout 15 \u00d7 15 in');
const max = run({ mode: 'percent', finishedWidth: '100', finishedLength: '100', shrinkWidth: '70', shrinkLength: '70' });
assert.equal(max.layoutWidth, 333.5, 'seventy percent is accepted and rounded up');
near(max.areaMultiplier, 100 / 9, 'seventy percent per axis is 11.11 times the area');
const smallest = run({ mode: 'percent', finishedWidth: '0.5', finishedLength: '0.5', shrinkWidth: '0', shrinkLength: '0' });
assert.equal(smallest.headline, 'Layout 0.5 \u00d7 0.5 cm');
const same = run({ mode: 'sample', finishedWidth: '10', finishedLength: '10', sampleBeforeWidth: '20', sampleBeforeLength: '20', sampleAfterWidth: '20', sampleAfterLength: '20' });
assert.equal(same.shrinkWidth, 0, 'a sample that did not shrink reads zero');

// ---- Refusals, pinned by exact message.
const refusals = [
  [{ finishedWidth: '' }, 'Finished width is required.'],
  [{ finishedWidth: '0.4' }, 'Finished width must be a number from 0.5 to 500 cm.'],
  [{ finishedLength: '501' }, 'Finished length must be a number from 0.5 to 500 cm.'],
  [{ mode: 'percent', shrinkWidth: '-1' }, 'Shrinkage width must be a number from 0 to 70 percent.'],
  [{ mode: 'percent', shrinkLength: '71' }, 'Shrinkage length must be a number from 0 to 70 percent.'],
  [{ sampleBeforeWidth: '' }, 'Layout sample width is required.'],
  [{ sampleAfterWidth: '0' }, 'Felted sample width must be a number from 0.1 to 500 cm.'],
  [{ sampleAfterWidth: '21' }, 'The felted sample width cannot be larger than the layout width.'],
  [{ sampleBeforeWidth: '500', sampleAfterWidth: '0.1' }, 'The felted sample width shrank 99.98%; this tool accepts up to 70%.'],
  [{ units: 'nautical' }, 'Units must be metric or imperial.'],
  [{ mode: 'guess' }, 'Shrinkage source must be a sample or a percentage.']
];
for (const [input, message] of refusals) {
  assert.equal(failure(input), message, JSON.stringify(input));
}
assert.equal(failure({ units: 'imperial', sampleAfterWidth: '0' }),
  'Felted sample width must be a number from 0.05 to 200 in.', 'the imperial sample refusal reads in inches');
assert.equal(failure({ units: 'imperial', finishedWidth: '0.2' }),
  'Finished width must be a number from 0.25 to 200 in.', 'the imperial finished refusal reads in inches');

// ---- Catalog replay: every case in the shipped record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(entry.category, 'Crafts & Hobbies', 'category');
assert.equal(entry.subcategory, 'Estimation & calculation', 'subcategory');
assert.equal(entry.risk, 'low', 'risk');
assert.equal(entry.maturity, 'draft', 'maturity');
assert.equal(entry.listed, true, 'listed');
assert.ok(entry.method.length > 900, 'the method explains the arithmetic');
assert.equal(entry.sources.length, 2, 'two sources');
assert.deepEqual(entry.sources.map((source) => source.url), [
  'https://abcrafty.com/ultimate-guide-to-wet-felting',
  'https://fabulousfibres.com/wool-shrinkage-calculator/'
], 'the sources are the formula and range, and the per-dimension chart');
assert.equal(entry.testCases.length, 24, 'all catalog cases shipped');
const kinds = (kind) => entry.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(kinds('golden'), 7, 'golden cases');
assert.equal(kinds('boundary'), 6, 'boundary cases');
assert.equal(kinds('validation'), 11, 'validation cases');
for (const testCase of entry.testCases) {
  if (testCase.expected.expectedError) {
    assert.equal(failure(testCase.input), testCase.expected.expectedError, testCase.name);
    continue;
  }
  const result = run(testCase.input);
  for (const [key, value] of Object.entries(testCase.expected)) {
    if (typeof value === 'number') {
      near(result[key], value, testCase.name + ' ' + key, 1e-9);
    } else {
      assert.deepEqual(result[key], value, testCase.name + ' ' + key);
    }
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
for (const tag of ['crafts-&-hobbies', 'estimation-calculation', 'wet-felting', 'shrinkage']) {
  assert.ok(entry.tags.includes(tag), 'new tag present: ' + tag);
}
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const haystack = [tool.slug, tool.name, tool.description, (tool.aliases || []).join(' '), tool.method || '']
    .join(' ').toLowerCase();
  assert.ok(!/wet felting|felt shrinkage|felting template|resist size|wool layout/.test(haystack),
    'no duplicate capability: ' + tool.slug);
}

// ---- The page stays self-contained, offline and keyboard accessible.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'page must not use the network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'page must not load remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'page must not load remote styles');
assert.ok(!/https?:\/\//.test(html), 'page must not link off-site');
assert.ok(html.includes('<form id="shrink-form"'), 'form missing');
assert.ok(html.includes('<div id="site-header"></div>'), 'shared header hook missing');
assert.ok(html.includes('aria-live="polite"'), 'result region must be announced');
assert.ok(html.includes('role="alert"'), 'error region must be announced');
assert.ok(html.includes('[hidden]{display:none!important}'), 'the hidden rule must beat the grid display rule');
for (const id of ['units', 'mode', 'finished-width', 'finished-length', 'before-width', 'before-length', 'after-width', 'after-length', 'shrink-width', 'shrink-length']) {
  assert.ok(html.includes('id="' + id + '"'), 'control ' + id + ' missing');
  assert.ok(new RegExp('<label[^>]+for="' + id + '"').test(html), 'label for ' + id + ' missing');
}
assert.ok(html.includes('id="sample-fields"'), 'sample group missing');
assert.ok(html.includes('id="percent-fields" hidden'), 'percent group starts hidden');
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'page must not use inline event handlers');
assert.ok(!/type="hidden"/i.test(html), 'no hidden inputs');
assert.equal((html.match(/<button /g) || []).length, 2, 'one action and one copy button');
assert.ok(!/autocomplete="on"/.test(html), 'inputs are not autocompleted');
const ids = Array.from(html.matchAll(/\sid="([^"]+)"/g), (match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'no duplicate ids');

console.log('wet felting shrinkage: ' + entry.testCases.length + ' catalog cases, '
  + compared + ' layouts compared with an independent model, '
  + refusals.length + ' refusals and the offline contract pass');
