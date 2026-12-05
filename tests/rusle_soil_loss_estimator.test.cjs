/* RUSLE soil loss: the LS factor and the five-factor product checked against an
   independently written oracle, a published chart anchor, catalogue replay and
   the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'rusle-soil-loss-estimator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* rusle-core:start */';
const endMarker = '/* rusle-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn RusleCore;\n})', { filename: 'rusle-core.js' })();

// ---- Independent oracle: the sine comes straight from the gradient, the length
// factor goes through exp/log, the exponent through 1/(1 + 1/beta), and every
// string is formatted by its own helpers, so a shared slip in the page's route
// would surface as a mismatch.
const roundHalfUp = (value, places) => {
  const p = Math.pow(10, places);
  return Math.floor(value * p + 0.5) / p;
};
const trimZeros = (text) => (text.includes('.') ? text.replace(/0+$/, '').replace(/\.$/, '') : text);
const format = (value, places) => {
  const text = trimZeros(Number(value).toFixed(places));
  const negative = text.startsWith('-');
  const body = negative ? text.slice(1) : text;
  const [whole, fraction] = body.split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return (negative ? '-' : '') + grouped + (fraction ? '.' + fraction : '');
};
const placesFor = (value) => (Math.abs(value) < 10 ? 2 : Math.abs(value) < 100 ? 1 : 0);
const T_PER_HA = 0.90718474 / 0.40468564224;

const oracle = (r, k, length, slope, c, p, area) => {
  const s = slope / 100;
  const sin = s / Math.sqrt(1 + s * s);
  const steep = 65.41 * sin * sin + 4.56 * sin + 0.065;
  const beta = (sin / 0.0896) / (3 * Math.pow(sin, 0.8) + 0.56);
  const m = 1 / (1 + 1 / beta);
  const ls = Math.exp(m * Math.log(length / 72.6)) * steep;
  const potential = r * k * ls;
  const loss = potential * c * p;
  const metric = loss * T_PER_HA;
  const total = loss * area;
  return {
    sin, steep, m, ls, potential, loss, metric, total,
    big: format(loss, placesFor(loss)) + ' tons/acre/yr',
    lsText: format(ls, 2),
    metricText: format(metric, placesFor(metric)) + ' t/ha/yr',
    potentialText: format(potential, placesFor(potential)) + ' tons/acre/yr',
    reductionText: roundHalfUp((1 - c * p) * 100, 1).toFixed(1) + '%',
    totalText: format(total, placesFor(total)) + ' tons/yr',
    warning: slope > 20,
  };
};

const near = (a, b, scale, label) => {
  assert.ok(Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(scale)), label + ': ' + a + ' vs ' + b);
};

// ---- Published anchors. The handbook's slope-effect chart reads LS 2.4 for a
// 300 ft length at 10 percent, and the unit plot (72.6 ft, 9 percent) is LS 1.
const chart = C.calculate({ r: '100', k: '0.3', length: '300', slope: '10', c: '1', p: '1', area: '1' });
assert.ok(chart.ls > 2.3 && chart.ls < 2.5, 'the 300 ft 10 percent chart value: ' + chart.ls);
const unitPlot = C.calculate({ r: '100', k: '0.3', length: '72.6', slope: '9', c: '1', p: '1', area: '1' });
assert.ok(Math.abs(unitPlot.ls - 1) < 0.02, 'the unit plot reads LS 1: ' + unitPlot.ls);

// ---- The five-factor product and the steepness factor behave as the model says.
const base = { r: '250', k: '0.32', length: '150', slope: '8', c: '0.15', p: '0.6', area: '5' };
const baseResult = C.calculate(base);
near(baseResult.loss, baseResult.potential * 0.15 * 0.6, baseResult.loss, 'cover and practice multiply the potential');
near(baseResult.potential, 250 * 0.32 * baseResult.ls, baseResult.potential, 'potential is R x K x LS');
near(baseResult.metric, baseResult.loss * T_PER_HA, baseResult.metric, 'metric conversion');
near(baseResult.total, baseResult.loss * 5, baseResult.total, 'field total is the rate times the area');
near(baseResult.reduction, 100 * (1 - 0.09), 100, 'reduction is 100 x (1 - C x P)');
const longer = C.calculate(Object.assign({}, base, { length: '300' }));
assert.ok(longer.ls > baseResult.ls, 'a longer run raises LS');
const steeper = C.calculate(Object.assign({}, base, { slope: '16' }));
assert.ok(steeper.ls > baseResult.ls, 'a steeper gradient raises LS');
const bare = C.calculate(Object.assign({}, base, { c: '1', p: '1' }));
near(bare.loss, bare.potential, bare.potential, 'C = P = 1 leaves the bare-soil potential');
near(bare.reduction, 0, 1, 'C = P = 1 cuts nothing');
assert.equal(bare.reductionText, '0.0%');
assert.equal(bare.warning, null);

// ---- Random sweep against the oracle, plus the model's own invariants.
let seed = 20261201;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};

let trials = 0;
let warnings = 0;
for (let i = 0; i < 3200; i += 1) {
  const r = 0.1 + random() * 1999.9;
  const k = 0.01 + random() * 0.89;
  const length = 15 + random() * 1985;
  const slope = 0.1 + random() * 99.9;
  const c = random();
  const p = random();
  const area = 0.01 + random() * 9999.99;
  const result = C.calculate({
    r: String(r), k: String(k), length: String(length), slope: String(slope),
    c: String(c), p: String(p), area: String(area),
  });
  const expect = oracle(r, k, length, slope, c, p, area);

  near(result.ls, expect.ls, expect.ls, 'LS at trial ' + i);
  near(result.loss, expect.loss, expect.loss, 'soil loss at trial ' + i);
  near(result.metric, expect.metric, expect.metric, 'metric loss at trial ' + i);
  near(result.total, expect.total, expect.total, 'field total at trial ' + i);
  near(result.potential, expect.potential, expect.potential, 'bare-soil potential at trial ' + i);
  near(result.exponent, expect.m, 1, 'length exponent at trial ' + i);
  // The page and the oracle must agree on the sine they derived from the gradient.
  near(result.sinTheta, expect.sin, 1, 'slope angle at trial ' + i);
  assert.equal(result.big, expect.big, 'headline at trial ' + i);
  assert.equal(result.lsText, expect.lsText, 'LS text at trial ' + i);
  assert.equal(result.metricText, expect.metricText, 'metric text at trial ' + i);
  assert.equal(result.potentialText, expect.potentialText, 'potential text at trial ' + i);
  assert.equal(result.reductionText, expect.reductionText, 'reduction text at trial ' + i);
  assert.equal(result.totalText, expect.totalText, 'field total text at trial ' + i);
  assert.equal(Boolean(result.warning), expect.warning, 'warning flag at trial ' + i);
  if (result.warning) warnings += 1;
  trials += 1;
}
assert.ok(trials > 3000, 'the random sweep ran: ' + trials);
assert.ok(warnings > 0, 'the sweep reached gradients over 20 percent');

// The exponent must rise with steepness and stay inside the model's range.
const flat = C.calculate(Object.assign({}, base, { slope: '1' }));
const steep = C.calculate(Object.assign({}, base, { slope: '45' }));
assert.ok(flat.exponent < steep.exponent, 'the length exponent rises with steepness');
assert.ok(flat.exponent > 0.1 && flat.exponent < 0.2, 'a 1 percent gradient sits near 0.19: ' + flat.exponent);
assert.ok(steep.exponent > 0.6 && steep.exponent < 0.75, 'a 45 percent gradient sits near 0.68: ' + steep.exponent);

// ---- Catalogue record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(record.name, 'RUSLE Soil Loss Estimator');
assert.equal(record.category, 'Environment');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'moderate');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.icon, '\u{1FAA8}');
assert.ok(record.description.length > 120, 'the description explains the tool');
assert.ok(record.method.length > 1500, 'method paragraph describes the behaviour');
for (const needle of ['A = R x K x LS x C x P', '65.41', '0.0896', '72.6', '2.2417', '20 percent',
  'sheet and rill', 'no storage, uploads or network']) {
  assert.ok(record.method.includes(needle), 'method names ' + needle);
}
assert.ok(record.guidance.length > 200 && record.guidance.includes('soil loss tolerance'), 'guidance points at T');
assert.equal(record.sources.length, 2);
for (const source of record.sources) {
  assert.ok(/^https:\/\//.test(source.url), 'source URL is https');
  assert.ok(source.title.length > 60, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url.includes('AH%5F537')), 'the handbook source is cited');
assert.ok(record.sources.some((source) => source.url.includes('RUSLE2_Science_Doc')), 'the RUSLE2 source is cited');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are unique');
for (const tag of record.tags) assert.equal(tag, tag.toLowerCase(), 'tags are lowercase');
for (const tag of ['environment', 'soil', 'erosion', 'agriculture', 'conservation', 'rusle']) {
  assert.ok(record.tags.includes(tag), 'tag present: ' + tag);
}
assert.equal(record.testCases.length, 25);
assert.equal(record.testCases.filter((test) => test.kind === 'estimate').length, 15);
assert.equal(record.testCases.filter((test) => test.kind === 'validation').length, 10);
assert.equal(new Set(record.testCases.map((test) => test.name)).size, record.testCases.length, 'case names are unique');

// ---- Catalogue-wide uniqueness and the growth pins.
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
const tagOwners = new Map();
for (const tool of catalog.tools) {
  for (const tag of tool.tags || []) {
    if (!tagOwners.has(tag)) tagOwners.set(tag, []);
    tagOwners.get(tag).push(tool.slug);
  }
}
assert.ok(!tagOwners.has('soil-loss'), 'no competing soil-loss tag');
assert.equal(catalog.tools.length, 2732, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2471, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Environment').length, 66, 'Environment count');

// ---- Replay every catalogue case.
let replayed = 0;
for (const testCase of record.testCases) {
  const input = testCase.input;
  if (testCase.kind === 'estimate') {
    const result = C.calculate(input);
    for (const [field, expected] of Object.entries(testCase.expected)) {
      if (field === 'warning') assert.equal(Boolean(result.warning), expected, testCase.name);
      else assert.equal(result[field], expected, testCase.name + ' - ' + field);
    }
    const oracleResult = oracle(Number(input.r), Number(input.k), Number(input.length), Number(input.slope),
      Number(input.c), Number(input.p), Number(input.area));
    assert.equal(result.lsText, oracleResult.lsText, testCase.name + ' - oracle LS');
    assert.equal(result.potentialText, oracleResult.potentialText, testCase.name + ' - oracle potential');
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
assert.ok(requestedIds.length >= 12, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
for (const id of ['in-r', 'in-k', 'in-length', 'in-slope', 'in-c', 'in-p', 'in-area']) {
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
assert.ok(/value="250"/.test(html) && /value="150"/.test(html) && /value="8"/.test(html), 'the example is prefilled');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/class="back"|&larr;/.test(html), 'the shell owns the back link');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('rusle: ' + trials + ' oracle-checked estimates, ' + replayed +
  ' catalog cases, the chart anchors and the page contract pass');
