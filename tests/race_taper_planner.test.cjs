/* Race taper: replay every catalog case through the page's own parsers and core,
   cross-check the exponential and step models against an independent recomputation,
   and pin the page and catalog contracts. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'race-taper-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* taperplan-core:start */';
const endMarker = '/* taperplan-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = TaperCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record present');

const run = (input) => C.analyze({
  unit: input.unit,
  volume: C.parseNumber(input.volume, 'peak weekly volume'),
  weeks: Number(input.weeks),
  reductionPct: C.parseNumber(input.reduction, 'volume reduction'),
  shape: input.shape,
  longSharePct: C.parseNumber(input.long, 'long-session share'),
});

const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};

// ---- Catalog cases: golden values, boundaries and refusals.
assert.ok(record.testCases.length >= 18, 'at least 18 catalog cases');
const kinds = new Set(record.testCases.map((c) => c.kind));
for (const kind of ['golden', 'boundary', 'validation']) assert.ok(kinds.has(kind), 'has ' + kind + ' cases');
let golden = 0;
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    const message = failure(testCase.input);
    assert.ok(message, testCase.name + ' is refused');
    assert.ok(message.includes(testCase.expectedError), testCase.name + ': got "' + message + '"');
    continue;
  }
  const result = run(testCase.input);
  const expected = testCase.expected;
  const places = result.places;
  const label = testCase.name;
  assert.equal(C.round(result.raceWeekVolume, places), expected.raceVolume, label + ' race volume');
  assert.equal(C.round(result.raceWeekPct, 1), expected.racePct, label + ' race share');
  assert.equal(C.round(result.firstWeekVolume, places), expected.firstVolume, label + ' first week');
  assert.equal(C.round(result.firstWeekVolume / result.volume * 100, 1), expected.firstPct, label + ' first share');
  assert.equal(C.round(result.totalReductionPct, 1), expected.totalCut, label + ' total cut');
  assert.equal(C.round(result.raceWeekLong, places), expected.raceLong, label + ' race long session');
  if (expected.factor === null) {
    assert.equal(result.weeklyFactor, null, label + ' has no factor');
    assert.equal(C.round(result.cutPerWeek, places), expected.cutPerWeek, label + ' step cut');
  } else {
    assert.equal(C.round(result.weeklyFactor, 3), expected.factor, label + ' factor');
    assert.equal(result.cutPerWeek, null, label + ' has no step cut');
  }
  assert.equal(result.rows.length, expected.rows.length, label + ' row count');
  result.rows.forEach((row, i) => {
    const want = expected.rows[i];
    assert.equal(row.label, want.label, label + ' row ' + i + ' label');
    assert.equal(C.round(row.volume, places), want.volume, label + ' row ' + i + ' volume');
    assert.equal(C.round(row.pctOfPeak, 1), want.pct, label + ' row ' + i + ' share');
    assert.equal(C.round(row.longSession, places), want.long, label + ' row ' + i + ' long session');
  });
  assert.deepEqual(Array.from(result.warnings), expected.warnings, label + ' warnings');
  if (testCase.kind === 'golden') golden++;
}
assert.ok(golden >= 8, 'at least eight golden cases');

// ---- Independent recomputation: the same model from its definition, not the page's loop.
const checkModel = (input) => {
  const result = run(input);
  const V = Number(input.volume);
  const T = Number(input.weeks);
  const R = Number(input.reduction) / 100;
  const L = Number(input.long) / 100;
  const keep = 1 - R;
  let previous = V;
  result.rows.slice(1).forEach((row, index) => {
    const j = index + 1;
    const want = input.shape === 'exponential'
      ? V * Math.exp(Math.log(keep) * (j / T))
      : V - V * R * (j / T);
    assert.ok(Math.abs(row.volume - want) < 1e-9, input.shape + ' week ' + j + ' volume');
    assert.ok(row.volume <= previous + 1e-12, input.shape + ' week ' + j + ' is not larger than the week before');
    assert.ok(Math.abs(row.pctOfPeak - row.volume / V * 100) < 1e-9, input.shape + ' week ' + j + ' share');
    assert.ok(Math.abs(row.longSession - row.volume * L) < 1e-9, input.shape + ' week ' + j + ' long session');
    previous = row.volume;
  });
  assert.ok(Math.abs(result.rows[result.rows.length - 1].volume - V * keep) < 1e-9, 'race week is the chosen cut');
  assert.ok(Math.abs(result.totalReductionPct - Number(input.reduction)) < 1e-9, 'total cut is the requested cut');
  if (input.shape === 'exponential') {
    const factor = result.weeklyFactor;
    assert.ok(Math.abs(Math.pow(factor, T) - keep) < 1e-12, 'the weekly factor compounds to the cut');
    for (let i = 2; i < result.rows.length; i++) {
      const ratio = result.rows[i].volume / result.rows[i - 1].volume;
      assert.ok(Math.abs(ratio - factor) < 1e-9, 'each exponential week multiplies by the same factor');
    }
  } else {
    const cut = result.cutPerWeek;
    assert.ok(Math.abs(cut - V * R / T) < 1e-12, 'the step cut is the same each week');
    for (let i = 2; i < result.rows.length; i++) {
      const drop = result.rows[i - 1].volume - result.rows[i].volume;
      assert.ok(Math.abs(drop - cut) < 1e-9, 'each step week removes the same volume');
    }
  }
  return result;
};
checkModel({ unit: 'km', volume: '100', weeks: '2', reduction: '50', shape: 'exponential', long: '30' });
checkModel({ unit: 'mi', volume: '45', weeks: '3', reduction: '55', shape: 'exponential', long: '35' });
checkModel({ unit: 'h', volume: '11', weeks: '4', reduction: '45', shape: 'exponential', long: '25' });
checkModel({ unit: 'km', volume: '75', weeks: '4', reduction: '50', shape: 'step', long: '30' });
checkModel({ unit: 'km', volume: '60', weeks: '1', reduction: '60', shape: 'step', long: '40' });

// ---- Hand anchors, written out from the model.
const anchor = run({ unit: 'km', volume: '100', weeks: '2', reduction: '50', shape: 'exponential', long: '30' });
// sqrt(0.5) = 0.70710678, so week one is 70.71 km and race week is 50 km.
assert.ok(Math.abs(anchor.rows[1].volume - 100 * Math.sqrt(0.5)) < 1e-9, '70.71 km in week one');
assert.equal(C.round(anchor.rows[1].volume, 1), 70.7);
assert.equal(C.round(anchor.rows[2].volume, 1), 50);
assert.equal(C.round(anchor.rows[2].longSession, 1), 15);
const stepAnchor = run({ unit: 'km', volume: '300', weeks: '4', reduction: '60', shape: 'step', long: '30' });
assert.deepEqual(Array.from(stepAnchor.rows.slice(1), (row) => C.round(row.volume, 1)), [255, 210, 165, 120]);
assert.equal(C.round(stepAnchor.cutPerWeek, 1), 45);

// ---- Formatting and warnings.
assert.equal(C.trim(70.710678, 1), '70.7');
assert.equal(C.trim(40, 1), '40');
assert.equal(C.trim(4.8, 2), '4.8');
assert.equal(C.trim(1.26, 2), '1.26');
assert.equal(C.warningsFor(50).length, 0);
assert.equal(C.warningsFor(41).length, 0);
assert.equal(C.warningsFor(60).length, 0);
assert.equal(C.warningsFor(40).length, 1);
assert.equal(C.warningsFor(61).length, 1);
assert.ok(/41-60% volume cut/.test(C.warningsFor(30)[0]), 'the warning names the published band');

// ---- Page contract: the form, the readable outputs and the controls.
const ids = ['volume', 'unit', 'taperweeks', 'reduction', 'shape', 'longshare', 'err', 'out',
  'race-vol', 'race-unit', 'race-alt', 'peak-stat', 'first-stat', 'change-stat', 'cut-stat', 'long-stat',
  'weeklist', 'warnings', 'foot', 'copy', 'copy-status', 'example'];
for (const id of ids) assert.ok(html.includes('id="' + id + '"'), 'element ' + id);
for (const id of ['volume', 'unit', 'taperweeks', 'reduction', 'shape', 'longshare']) {
  assert.ok(html.includes('for="' + id + '"'), 'label for ' + id);
  assert.ok(html.includes('aria-describedby="' + id + '-hint"'), 'hint for ' + id);
}
assert.ok(/<form id="taper-form" novalidate>/.test(html), 'the form is present');
assert.equal((html.match(/<script\b/g) || []).length, 3, 'theme-init, app.js and the tool script');
assert.ok(html.includes('role="alert"'), 'the error box announces itself');
assert.ok(html.includes('id="out" hidden aria-live="polite"'), 'the result panel is a live region');
assert.ok(!/https?:\/\//.test(html.slice(html.indexOf('<body>'))), 'no network references in the body');
assert.ok(!/localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(html), 'no storage or network calls');
for (const value of ['km', 'mi', 'h']) assert.ok(html.includes('value="' + value + '"'), 'unit option ' + value);
for (const value of ['1', '2', '3', '4']) assert.ok(new RegExp('id="taperweeks"[\\s\\S]*?value="' + value + '"').test(html), 'taper option ' + value);
assert.ok(/value="exponential" selected/.test(html), 'the exponential shape is the default');
assert.ok(/id="volume" value="80"/.test(html), 'the page opens on its core defaults');

// ---- Catalog record.
assert.equal(record.name, 'Race Taper Planner');
assert.equal(record.category, 'Health');
assert.equal(record.subcategory, 'Planning');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.deepEqual(record.sources.map((s) => s.url),
  ['https://pubmed.ncbi.nlm.nih.gov/17762369/', 'https://pubmed.ncbi.nlm.nih.gov/12840640/']);
assert.ok(/41-60/.test(record.sources[0].title), 'the first source names the band');
assert.ok(/4 to more than 28 days/.test(record.sources[1].title), 'the second source names the duration');
assert.ok(/\(1 - R\/100\)\^\(j\/T\)/.test(record.method), 'the method states the exponential model');
assert.ok(/\(R\/100\)\(j\/T\)/.test(record.method), 'the method states the step model');
assert.ok(/not coaching or medical advice/.test(record.method), 'the method states its limits');
assert.ok(record.method.length > 1500, 'the method explains the model and its limits');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
const others = new Set();
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  for (const value of [tool.slug, tool.name.toLowerCase(), ...(tool.aliases || []).map((a) => a.toLowerCase())]) others.add(value);
}
for (const alias of record.aliases) {
  assert.ok(!others.has(alias.toLowerCase()), 'alias does not collide: ' + alias);
}

const publicCount = catalog.tools.filter((tool) => tool.listed).length;
assert.equal(catalog.tools.length, 2856, 'catalog records');
assert.equal(publicCount, 2595, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Health').length, 57, 'Health count');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');

console.log('race taper: ' + record.testCases.length + ' catalog cases, both taper models, parser and page contracts passed');
