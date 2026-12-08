/* Mixing valve: the hot/cold split from a sensible heat balance, checked against
   an independently written oracle and a round-trip blend, plus catalog replay and
   the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'water-mixing-temperature-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* mix-core:start */';
const endMarker = '/* mix-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn MixCore;\n})', { filename: 'mix-core.js' })();

// ---- Independent oracle. It derives the split by solving the blend equation
// for the hot flow in a different order (cold flow first, hot flow as the
// remainder) and formats every string with its own helpers, so a shared mistake
// in the page's ordering or padding would show up as a mismatch.
const CP_PER_GALLON_F = 8.33 * 60; // one Btu raises one pound 1 F, 8.33 lb per gallon
const roundHalfUp = (value, places) => {
  const p = Math.pow(10, places);
  return Math.floor(value * p + 0.5) / p;
};
const trim = (value, places) => {
  let text = Number(value).toFixed(places);
  if (text.includes('.')) text = text.replace(/0+$/, '').replace(/\.$/, '');
  return text === '-0' ? '0' : text;
};
const comma = (value) => Number(value).toFixed(0).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const deg = (value) => trim(roundHalfUp(value, 1), 1) + ' \u00b0F';
const oracle = (hot, cold, mixed, flow) => {
  // Cold flow first: q_c = flow * (T_h - T_m) / (T_h - T_c), hot is the rest.
  const coldFlow = flow * (hot - mixed) / (hot - cold);
  const hotFlow = flow - coldFlow;
  return {
    share: hotFlow / flow,
    hotFlow,
    coldFlow,
    ratio: coldFlow / hotFlow,
    perGallon: flow / hotFlow,
    heat: CP_PER_GALLON_F * flow * (mixed - cold),
    big: Number(roundHalfUp((hotFlow / flow) * 100, 1)).toFixed(1) + '% hot',
    hotFlowText: trim(roundHalfUp(hotFlow, 2), 2) + ' gpm',
    coldFlowText: trim(roundHalfUp(coldFlow, 2), 2) + ' gpm',
    ratioText: trim(roundHalfUp(coldFlow / hotFlow, 2), 2) + ' : 1',
    perGallonText: trim(roundHalfUp(flow / hotFlow, 2), 2) + ' gal',
    heatText: comma(roundHalfUp(CP_PER_GALLON_F * flow * (mixed - cold), 0)) + ' BTU/h',
    warning: mixed > 118,
  };
};

const near = (a, b, scale, label) => {
  assert.ok(Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(scale)), label + ': ' + a + ' vs ' + b);
};

let seed = 20261201;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};

// ---- Random sweep: invariants, the round-trip blend and the formatted strings.
let trials = 0;
let warnings = 0;
for (let i = 0; i < 3200; i += 1) {
  const hot = Math.floor(90 + random() * 123);            // 90 .. 212
  const cold = Math.floor(32 + random() * 89);            // 32 .. 120
  if (hot - cold < 2) continue;
  const mixed = cold + 1 + random() * (hot - cold - 2);   // strictly between
  const flow = 0.1 + random() * 49.9;
  const result = C.calculate({ hot: String(hot), cold: String(cold), mixed: String(mixed), flow: String(flow) });
  const expect = oracle(hot, cold, mixed, flow);

  near(result.hotFlow + result.coldFlow, flow, flow, 'flows add up at trial ' + i);
  near(result.hotFlow, expect.hotFlow, flow, 'hot flow at trial ' + i);
  near(result.coldFlow, expect.coldFlow, flow, 'cold flow at trial ' + i);
  // The two computed streams must blend back to the requested temperature.
  near((result.hotFlow * hot + result.coldFlow * cold) / flow, mixed, hot, 'round-trip blend at trial ' + i);
  // The heat the hot stream gives up must equal the heat the cold stream gains.
  near(result.hotFlow * (hot - mixed), result.coldFlow * (mixed - cold), flow * hot, 'energy balance at trial ' + i);
  near(result.heat, expect.heat, expect.heat, 'heat above cold at trial ' + i);
  near(result.ratio, expect.ratio, Math.max(1, expect.ratio), 'ratio at trial ' + i);
  near(result.perGallon, expect.perGallon, Math.max(1, expect.perGallon), 'hot per gallon at trial ' + i);
  assert.equal(result.big, expect.big, 'big text at trial ' + i);
  assert.equal(result.hotFlowText, expect.hotFlowText, 'hot flow text at trial ' + i);
  assert.equal(result.coldFlowText, expect.coldFlowText, 'cold flow text at trial ' + i);
  assert.equal(result.ratioText, expect.ratioText, 'ratio text at trial ' + i);
  assert.equal(result.perGallonText, expect.perGallonText, 'hot per gallon text at trial ' + i);
  assert.equal(result.heatText, expect.heatText, 'heat text at trial ' + i);
  assert.equal(Boolean(result.warning), expect.warning, 'warning flag at trial ' + i);
  if (result.warning) {
    warnings += 1;
    assert.ok(result.warning.includes(deg(mixed)), 'the warning names the outlet temperature');
    assert.ok(result.warning.includes('118'), 'the warning names the cap');
  } else {
    assert.equal(result.warningText, '', 'no warning text when the outlet is cool enough');
  }
  trials += 1;
}
assert.ok(trials > 3000, 'the random sweep ran: ' + trials);
assert.ok(warnings > 0, 'the sweep reached scalding outlets');

// ---- Catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(record.name, 'Water Mixing Temperature Calculator');
assert.equal(record.category, 'Home Systems');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.method.length > 1500, 'method paragraph describes the behaviour');
for (const needle of ['T_mixed', 'f = (T_mixed - T_cold) / (T_hot - T_cold)', '8.33 x 60', '118',
  'Legionella', 'thermostatic', 'no storage, uploads or network']) {
  assert.ok(record.method.includes(needle), 'method names ' + needle);
}
assert.equal(record.sources.length, 2);
for (const source of record.sources) {
  assert.ok(/^https:\/\//.test(source.url), 'source URL is https');
  assert.ok(source.title.length > 60, 'source title is specific');
}
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are unique');
for (const tag of record.tags) assert.equal(tag, tag.toLowerCase(), 'tags are lowercase');
for (const tag of ['home-systems', 'plumbing', 'mixing-valve', 'water-temperature', 'hot-water']) {
  assert.ok(record.tags.includes(tag), 'tag present: ' + tag);
}
assert.equal(record.testCases.length, 19);
assert.equal(record.testCases.filter((test) => test.kind === 'mix').length, 11);
assert.equal(record.testCases.filter((test) => test.kind === 'validation').length, 8);
assert.equal(new Set(record.testCases.map((test) => test.name)).size, record.testCases.length, 'case names are unique');

// ---- Catalog-wide uniqueness and the growth pins.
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
assert.equal(catalog.tools.length, 2827, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2566, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Home Systems').length, 70, 'Home Systems count');

// ---- Replay every catalog case.
let replayed = 0;
for (const testCase of record.testCases) {
  const input = testCase.input;
  if (testCase.kind === 'mix') {
    const result = C.calculate(input);
    for (const [field, expected] of Object.entries(testCase.expected)) {
      if (field === 'warning') assert.equal(Boolean(result.warning), expected, testCase.name);
      else assert.equal(result[field], expected, testCase.name + ' - ' + field);
    }
    const oracleResult = oracle(Number(input.hot), Number(input.cold), Number(input.mixed), Number(input.flow));
    assert.equal(result.big, oracleResult.big, testCase.name + ' - oracle headline');
    assert.equal(result.heatText, oracleResult.heatText, testCase.name + ' - oracle heat');
  } else if (testCase.kind === 'validation') {
    assert.throws(() => C.calculate(input), (error) => {
      assert.equal(error.message, testCase.expectedError, testCase.name);
      if (testCase.expectedField) assert.equal(error.field, testCase.expectedField, testCase.name + ' - field');
      return true;
    }, testCase.name);
  } else {
    throw new Error('unknown case kind: ' + testCase.kind);
  }
  replayed += 1;
}
assert.equal(replayed, record.testCases.length);

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 9, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
for (const id of ['in-hot', 'in-cold', 'in-mixed', 'in-flow']) {
  assert.ok(new RegExp('<label[^>]*\\bfor="' + id + '"').test(html), 'control has an accessible name: ' + id);
}
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'the error line is an alert');
assert.ok(/aria-describedby="help"/.test(html), 'the inputs point at their help note');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/inputmode="decimal"/.test(html), 'numeric entry opens the number pad on mobile');
assert.ok(/value="140"/.test(html) && /value="1.5"/.test(html), 'the example supplies are prefilled');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/class="back"|&larr;/.test(html), 'the shell owns the back link');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('mixing valve: ' + trials + ' oracle-checked mixes, ' + replayed + ' catalog cases and the page contract pass');
