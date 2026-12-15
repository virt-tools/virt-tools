/* Survey sample size: the published z table, the proportion formula, the finite
   population correction, the design effect, a seeded sweep and the catalog replay. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'survey-sample-size-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* survey-sample-core:start */';
const endMarker = '/* survey-sample-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const S = vm.runInThisContext('(function(){\n' + core + '\nreturn Sample;\n})', { filename: 'survey-core.js' })();
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const round = (value, places) => Math.round(value * Math.pow(10, places)) / Math.pow(10, places);
const close = (actual, expected, label, tolerance = 5e-6) => {
  assert.ok(Number.isFinite(actual), label + ': not finite');
  assert.ok(Math.abs(actual - expected) <= tolerance,
    label + ': expected ' + expected + ', got ' + actual);
};

// ---- The z multiplier against the published standard normal quantiles.
const PUBLISHED = { 80: 1.281551565545, 90: 1.644853626951, 95: 1.959963984540,
  98: 2.326347874041, 99: 2.575829303549 };
for (const [level, z] of Object.entries(PUBLISHED)) {
  close(S.zFor(Number(level)), z, 'z at ' + level + '%', 1e-6);
}
// The approximation must stay inside its documented bound across the whole range.
close(S.inverseNormal(0.5), 0, 'median sits at zero', 1e-12);
close(S.inverseNormal(0.975), 1.959963984540, 'upper tail', 1e-6);
close(S.inverseNormal(0.025), -1.959963984540, 'lower tail', 1e-6);

// ---- The textbook anchors before the sweep.
const plan = (values) => S.plan(values);
const at = (values) => plan(Object.assign({ confidence: '95', margin: '5', proportion: '50',
  population: '', designEffect: '', completion: '' }, values));
assert.equal(at({}).completed, 385, '95% / 5 points / 50% is the classic 384.16, rounded up');
assert.equal(at({ margin: '3' }).completed, 1068, '95% / 3 points is the classic 1067.1, rounded up');
assert.equal(at({ confidence: '99' }).completed, 664, '99% / 5 points is the classic 663.5, rounded up');
assert.equal(at({ confidence: '90' }).completed, 271, '90% / 5 points is the classic 270.6, rounded up');
assert.equal(at({ population: '300', confidence: '80', margin: '10' }).completed, 37,
  'the published example: 300 employees at 80% and 10 points needs 37');
assert.equal(at({ population: '500000', margin: '5' }).completed, 384,
  'the published example: a population of 500,000 at 95% and 5 points needs 384');
assert.equal(at({}).raw, 385, 'no population means no correction');
assert.equal(at({ population: '10000' }).base, 385, 'the base sample is reported before the correction');
assert.equal(at({ population: '10000' }).completed, 370, 'the correction trims 385 to 370');
assert.equal(at({ designEffect: '2' }).completed, 769, 'a design effect of two doubles the base sample');
assert.equal(at({ population: '10000', completion: '40' }).invitations, 925,
  '370 responses at a 40% completion rate needs 925 invitations');

// ---- 300 seeded batches against an independently arranged oracle.
let seed = 0x5517a3c1;
const random = () => {
  seed ^= seed << 13; seed >>>= 0;
  seed ^= seed >>> 17;
  seed ^= seed << 5; seed >>>= 0;
  return seed / 4294967296;
};
const pick = (min, max, places) => round(min + random() * (max - min), places);
let batches = 0;
const oracle = (confidence, margin, proportion, population, design, completion) => {
  const z = S.zFor(confidence);            // z itself is checked against the table above
  const e = margin / 100;
  const p = proportion / 100;
  // A different arrangement of the same formula: scale by (z/e) first, then by p(1-p).
  const n0 = Math.pow(z / e, 2) * p * (1 - p);
  const base = n0 * design;
  let n = base;
  let factor = null;
  if (population !== null) {
    n = base / (1 + (base - 1) / population);
    factor = (population - n) / (population - 1);
  }
  const completed = Math.ceil(n - 1e-9);
  const se = Math.sqrt(p * (1 - p) / completed * design * (factor === null ? 1 : factor)) * 100;
  return {
    z: round(z, 4),
    raw: Math.ceil(n0 - 1e-9),
    n0: round(n0, 2),
    base: Math.ceil(base - 1e-9),
    baseExact: round(base, 2),
    exact: round(n, 2),
    completed,
    achieved: round(z * se, 2),
    standardError: round(se, 2),
    factor: factor === null ? null : round(factor, 4),
    share: population === null ? null : round(completed / population * 100, 1),
    invitations: completion === null ? null : Math.ceil(completed / (completion / 100) - 1e-9),
    n0Only: n0
  };
};
for (let i = 0; i < 300; i += 1) {
  const confidence = String(S.LEVELS[Math.floor(random() * S.LEVELS.length)]);
  const margin = pick(0.5, 15, 1);
  const proportion = pick(5, 95, 1);
  const population = i % 3 === 0 ? null : Math.round(pick(50, 2000000, 0));
  const design = i % 4 === 0 ? 1 : pick(1, 3, 1);
  const completion = i % 5 === 0 ? null : pick(20, 100, 0);
  const got = plan({
    confidence,
    margin: String(margin),
    proportion: String(proportion),
    population: population === null ? '' : String(population),
    designEffect: String(design),
    completion: completion === null ? '' : String(completion)
  });
  const want = oracle(Number(confidence), margin, proportion, population, design, completion);
  for (const key of ['z', 'n0', 'baseExact', 'exact', 'achieved', 'standardError', 'share']) {
    if (want[key] === null) assert.equal(got[key], null, 'batch ' + i + ' ' + key);
    else close(got[key], want[key], 'batch ' + i + ' ' + key, 5e-3 * (1 + Math.abs(want[key])));
  }
  for (const key of ['raw', 'base', 'completed', 'invitations']) {
    if (want[key] === null) assert.equal(got[key], null, 'batch ' + i + ' ' + key);
    else assert.equal(got[key], want[key], 'batch ' + i + ' ' + key);
  }
  if (want.factor === null) assert.equal(got.factor, null, 'batch ' + i + ' factor');
  else close(got.factor, want.factor, 'batch ' + i + ' factor', 1e-3);

  // The finite population correction must invert: n (N - 1) / (N - n) == base.
  if (population !== null) {
    const recovered = got.exact * (population - 1) / (population - got.exact);
    close(recovered, got.baseExact, 'batch ' + i + ' correction inverts', 1e-2 * (1 + got.baseExact));
  }
  // The reported margin must come back from the reported sample.
  const seBack = Math.sqrt((got.proportion / 100) * (1 - got.proportion / 100) / got.completed
    * got.designEffect * (got.factor === null ? 1 : got.factor)) * 100;
  close(got.standardError, round(seBack, 2), 'batch ' + i + ' standard error reproduces', 5e-3);
  assert.ok(got.achieved <= got.margin + 0.011,
    'batch ' + i + ': rounding up never quotes a worse margin than asked');
  batches += 1;
}

// ---- Catalog replay: every field of every case, including the refusals.
let cases = 0;
let replayed = 0;
for (const testCase of record.testCases) {
  cases += 1;
  const run = () => plan(testCase.input);
  if (testCase.kind === 'validation') {
    assert.throws(run, (error) => error.message === testCase.expectedError, testCase.name);
    replayed += 1;
    continue;
  }
  const result = run();
  for (const [fieldName, expected] of Object.entries(testCase.expected)) {
    if (expected === null || typeof expected === 'string' || typeof expected === 'boolean') {
      assert.equal(result[fieldName], expected, testCase.name + ' ' + fieldName);
    } else if (Number.isInteger(expected)) {
      assert.equal(result[fieldName], expected, testCase.name + ' ' + fieldName);
    } else {
      close(result[fieldName], expected, testCase.name + ' ' + fieldName);
    }
    replayed += 1;
  }
}
assert.ok(cases >= 20, 'the catalog carries at least twenty cases');

// ---- Refusals the page must keep, and the blanks it must accept.
const good = { confidence: '95', margin: '5', proportion: '50', population: '',
  designEffect: '', completion: '' };
assert.throws(() => plan({ ...good, confidence: '85' }), /confidence level of 80, 90, 95, 98 or 99/);
assert.throws(() => plan({ ...good, margin: '0' }), /margin of error from 0.1 to 20/);
assert.throws(() => plan({ ...good, proportion: '100' }), /above 0 and below 100/);
assert.throws(() => plan({ ...good, population: '1.5' }), /whole number from 2 to 2000000000/);
assert.throws(() => plan({ ...good, designEffect: '0.9' }), /design effect from 1 to 5/);
assert.throws(() => plan({ ...good, completion: '101' }), /completion rate from 1 to 100/);
assert.equal(plan({ ...good, population: '', designEffect: '', completion: '' }).completed, 385,
  'blank optional fields mean no correction');
assert.equal(plan({ ...good, designEffect: '1' }).completed, 385, 'a design effect of one is neutral');
assert.equal(plan({ ...good, completion: '100' }).invitations, 385, 'full completion needs no extra invitations');

// ---- Page contract: shared assets, labelled controls, defaults in step, no network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 18, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
for (const id of ['confidence', 'margin', 'proportion', 'population', 'design-effect', 'completion']) {
  assert.ok(html.includes('<label for="' + id + '"'), 'control is labelled: ' + id);
  assert.ok(html.includes('aria-describedby="' + id + '-hint"'), 'control has a hint: ' + id);
}
// The first render reads the markup, so the defaults must match the core.
for (const [key, id] of [['margin', 'margin'], ['proportion', 'proportion']]) {
  const match = html.match(new RegExp('<input type="number" id="' + id + '" value="([^"]*)"'));
  assert.ok(match, 'input carries a value: ' + id);
  assert.equal(Number(match[1]), Number(S.DEFAULTS[key]), 'markup default matches the core for ' + key);
}
assert.ok(/<option value="95" selected>/.test(html), 'the confidence level starts at 95%');
assert.equal(Number(S.DEFAULTS.confidence), 95, 'the core default level is 95');
assert.ok(/<input type="number" id="population" value=""/.test(html), 'the population starts blank');
assert.ok(/<input type="number" id="design-effect" value=""/.test(html), 'the design effect starts blank');
assert.ok(/<input type="number" id="completion" value=""/.test(html), 'the completion rate starts blank');
assert.ok(/repeat\(3,minmax\(0,1fr\)\)/.test(html), 'six fields sit in a 3x2 grid at desktop width');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/@media \(max-width:460px\)/.test(html), 'the layout collapses on narrow screens');
assert.ok(/overflow-wrap:anywhere/.test(html), 'long values wrap');
assert.ok(/name="vt:guidance"/.test(html), 'the page carries its own guidance');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import|<link[^>]+href="(?!\/assets\/style\.css)/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(!/\son[a-z]+="/i.test(html), 'no inline event handlers');

// ---- Catalog metadata: the record is listed, low risk, and cites what it uses.
assert.equal(record.category, 'Data', 'category');
assert.equal(record.subcategory, 'Estimation & calculation', 'subcategory');
assert.equal(record.listed, true, 'the record ships listed');
assert.equal(record.risk, 'low', 'risk');
assert.ok(record.sources.length >= 1, 'the model cites a source');
for (const source of record.sources) {
  assert.ok(/^https:\/\//.test(source.url), 'sources use https');
  assert.ok(source.title.length > 20, 'source titles are specific');
}
assert.ok(catalog.tools.filter((tool) => tool.category === 'Data').length >= 78,
  'Data keeps growing');

console.log('survey sample size: ' + batches + ' seeded batches against the independently arranged '
  + 'oracle, the published z table, the finite population correction and the design effect, '
  + replayed + ' catalog fields across ' + cases + ' cases replayed; page contract passes');
