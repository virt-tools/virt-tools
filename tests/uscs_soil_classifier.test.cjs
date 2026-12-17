/* USCS soil classification: an independent ASTM D2487 model, a seeded sweep,
   catalog replay, and the page's offline contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'uscs-soil-classifier';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* uscs-soil-classifier-core:start */';
const endMarker = '/* uscs-soil-classifier-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|fetch\(|localStorage|navigator\./.test(core), 'the core stays free of DOM and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = UscsSoilClassifierCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.classify(input));
const failure = (input) => {
  try { C.classify(input); } catch (error) { return error.message; }
  return null;
};

// ---- An independent model, written from the ASTM D2487 Table 1 criteria as
// rules rather than as a branch tree, and never calling the page's core.
const A = (ll) => 0.73 * (ll - 20);
const near = (left, right) => Math.abs(left - right) < 1e-9;

function model(input) {
  const gravel = Number(input.gravel);
  const sand = Number(input.sand);
  const fines = Number(input.fines);
  const hasLimits = input.ll !== undefined && String(input.ll) !== '';
  const hasSizes = input.cu !== undefined && String(input.cu) !== '';
  const ll = hasLimits ? Number(input.ll) : null;
  const pl = hasLimits ? Number(input.pl) : null;
  const cu = hasSizes ? Number(input.cu) : null;
  const cc = hasSizes ? Number(input.cc) : null;
  const pi = hasLimits ? Math.round((ll - pl) * 1e9) / 1e9 : null;
  const above = hasLimits ? pi >= A(ll) - 1e-9 : null;
  const finesClass = (() => {
    if (!hasLimits) return null;
    if (!above || pi < 4 - 1e-9) return 'M';
    return pi <= 7 + 1e-9 ? 'CM' : 'C';
  })();

  if (fines >= 50) {
    let symbol;
    let name;
    if (above && pi >= 4) {
      if (pi <= 7) { symbol = 'CL-ML'; name = 'Silty clay'; }
      else if (ll < 50) { symbol = 'CL'; name = 'Lean clay'; }
      else { symbol = 'CH'; name = 'Fat clay'; }
    } else if (ll < 50) { symbol = 'ML'; name = 'Silt'; }
    else { symbol = 'MH'; name = 'Elastic silt'; }
    return {
      symbol, name, division: 'fine', coarse: null, gravelShare: null,
      finesClass: symbol, grading: null, dual: false,
      pi: Math.round(pi * 10) / 10, aLine: Math.round(A(ll) * 10) / 10,
      aboveA: above, cu: null, cc: null, wellGraded: null
    };
  }

  const share = (gravel / (gravel + sand)) * 100;
  const isGravel = share > 50;
  const prefix = isGravel ? 'G' : 'S';
  const base = isGravel ? 'gravel' : 'sand';
  const well = hasSizes ? cu >= (isGravel ? 4 : 6) && cc >= 1 && cc <= 3 : null;
  const out = {
    division: 'coarse', coarse: isGravel ? 'gravel' : 'sand',
    gravelShare: Math.round(share * 10) / 10, grading: well === null ? null : (well ? 'well' : 'poor'),
    dual: false, pi: pi === null ? null : Math.round(pi * 10) / 10,
    aLine: hasLimits ? Math.round(A(ll) * 10) / 10 : null, aboveA: above,
    cu: cu === null ? null : Math.round(cu * 100) / 100,
    cc: cc === null ? null : Math.round(cc * 100) / 100,
    wellGraded: well
  };
  if (fines < 5) {
    out.symbol = prefix + (well ? 'W' : 'P');
    out.name = (well ? 'Well-graded ' : 'Poorly graded ') + base;
    out.finesClass = null;
    return out;
  }
  if (finesClass === 'CM') {
    out.symbol = isGravel ? 'GC-GM' : 'SC-SM';
    out.name = isGravel ? 'Clayey-silty gravel' : 'Clayey-silty sand';
    out.finesClass = 'CL-ML';
    out.dual = true;
    return out;
  }
  if (fines <= 12) {
    out.symbol = prefix + (well ? 'W' : 'P') + '-' + prefix + finesClass;
    out.name = (well ? 'Well-graded ' : 'Poorly graded ') + base
      + (finesClass === 'C' ? ' with clay' : ' with silt');
    out.finesClass = finesClass;
    out.dual = true;
    return out;
  }
  out.symbol = prefix + finesClass;
  out.name = (finesClass === 'C' ? 'Clayey ' : 'Silty ') + base;
  out.finesClass = finesClass;
  return out;
}

// ---- Pinned cases worth reading before the sweep.
const example = run({ gravel: '52', sand: '40', fines: '8', ll: '28', pl: '20', cu: '18.4', cc: '1.35' });
assert.equal(example.symbol, 'GW-GC', 'the example is a well-graded gravel with clay');
assert.equal(example.name, 'Well-graded gravel with clay');
assert.equal(example.finesClass, 'C', 'PI 8 sits above the A-line');
assert.equal(example.pi, 8);
assert.equal(example.aLine, 5.8);
assert.equal(example.gravelShare, 56.5);
assert.equal(example.dual, true, '8% fines take a dual symbol');
assert.deepEqual(C.MESSAGES.sum.replace('{sum}', '96'), 'Gravel, sand and fines must add up to 100%; they add up to 96%.');
assert.equal(run({ gravel: '50', sand: '50', fines: '0', cu: '6', cc: '2' }).coarse, 'sand', 'an even split belongs to sand');
assert.equal(run({ gravel: '51', sand: '49', fines: '0', cu: '6', cc: '2' }).coarse, 'gravel', 'one point over half belongs to gravel');
assert.equal(run({ gravel: '60', sand: '38', fines: '2', cu: '4', cc: '2' }).symbol, 'GW', 'Cu 4 is the gravel threshold');
assert.equal(run({ gravel: '20', sand: '76', fines: '4', cu: '6', cc: '2' }).symbol, 'SW', 'Cu 6 is the sand threshold');
assert.equal(run({ gravel: '20', sand: '76', fines: '4', cu: '10', cc: '3' }).symbol, 'SW', 'Cc 3 is inside the window');
assert.equal(run({ gravel: '20', sand: '76', fines: '4', cu: '10', cc: '3.01' }).symbol, 'SP', 'Cc above 3 falls out of it');
assert.equal(run({ gravel: '55', sand: '35', fines: '10', ll: '25', pl: '18', cu: '12', cc: '1.4' }).symbol, 'GC-GM', 'fines in CL-ML take GC-GM');
assert.equal(run({ gravel: '50', sand: '35', fines: '15', ll: '45', pl: '30' }).symbol, 'GM', 'fines below the A-line are silty');
assert.equal(run({ gravel: '50', sand: '35', fines: '15', ll: '35', pl: '18' }).symbol, 'GC', 'fines above the A-line are clayey');
assert.equal(run({ gravel: '0', sand: '50', fines: '50', ll: '50', pl: '25' }).symbol, 'CH', 'LL 50 is the high group');
assert.equal(run({ gravel: '10', sand: '30', fines: '60', ll: '25', pl: '21' }).symbol, 'CL-ML', 'PI 4 above the A-line is CL-ML');
assert.equal(run({ gravel: '10', sand: '30', fines: '60', ll: '30', pl: '26' }).symbol, 'ML', 'PI 4 below the A-line is silt');
assert.equal(run({ gravel: '10', sand: '30', fines: '60', ll: '28', pl: '21' }).symbol, 'CL-ML', 'PI 7 stays in CL-ML');
assert.equal(run({ gravel: '10', sand: '30', fines: '60', ll: '40', pl: '20' }).symbol, 'CL', 'PI 20 is a lean clay');

// ---- Seeded sweep: the page and the independent model must agree.
let seed = 20261217;
function random() {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
}
const round1 = (value) => Math.round(value * 10) / 10;
let compared = 0;
for (let trial = 0; trial < 600; trial += 1) {
  const gravel = round1(random() * 100);
  const sand = round1(random() * (100 - gravel));
  const fines = round1(100 - gravel - sand);
  if (fines < 0) continue;
  const input = { gravel: String(gravel), sand: String(sand), fines: String(fines) };
  if (fines >= 5) {
    const ll = round1(15 + random() * 75);
    input.ll = String(ll);
    input.pl = String(round1(random() * ll));
  }
  if (fines <= 12 && input.ll === undefined) {
    input.cu = String(round1(1 + random() * 30));
    input.cc = String(round1(0.2 + random() * 5));
  } else if (fines <= 12) {
    input.cu = String(round1(1 + random() * 30));
    input.cc = String(round1(0.2 + random() * 5));
  }
  let result;
  try {
    result = run(input);
  } catch (error) {
    assert.fail('trial ' + trial + ' threw: ' + error.message + ' ' + JSON.stringify(input));
  }
  const want = model(input);
  for (const key of ['symbol', 'name', 'division', 'coarse', 'finesClass', 'dual', 'grading', 'wellGraded']) {
    assert.deepEqual(result[key], want[key], key + ' in trial ' + trial + ' ' + JSON.stringify(input));
  }
  for (const key of ['gravelShare', 'pi', 'aLine', 'cu', 'cc']) {
    if (want[key] === null) {
      assert.equal(result[key], null, key + ' in trial ' + trial);
    } else {
      assert.ok(near(result[key], want[key]), key + ' in trial ' + trial + ' ' + JSON.stringify(input)
        + ': ' + result[key] + ' vs ' + want[key]);
    }
  }
  compared += 1;
}
assert.ok(compared > 500, 'the sweep compared enough soils');

// ---- Boundaries the chart itself defines.
assert.equal(run({ gravel: '55', sand: '40', fines: '5', ll: '32', pl: '24', cu: '12', cc: '1.5' }).symbol, 'GW-GM', '5% fines is dual');
assert.equal(run({ gravel: '12', sand: '76', fines: '12', ll: '40', pl: '22', cu: '8', cc: '1.5' }).symbol, 'SW-SC', '12% fines is still dual');
assert.equal(run({ gravel: '12', sand: '75.9', fines: '12.1', ll: '40', pl: '22' }).symbol, 'SC', '12.1% fines is a single suffix');
assert.equal(run({ gravel: '0', sand: '50', fines: '50', ll: '32', pl: '26' }).division, 'fine', '50% fines is fine-grained');
assert.equal(run({ gravel: '0', sand: '50.1', fines: '49.9', ll: '32', pl: '26', cu: '9', cc: '2' }).division, 'coarse', '49.9% fines is coarse-grained');
assert.equal(run({ gravel: '5', sand: '45', fines: '50', ll: '25', pl: '25' }).name, 'Silt', 'a zero plasticity index is a silt');
assert.equal(run({ gravel: '40', sand: '55', fines: '5', ll: '60', pl: '40', cu: '12', cc: '1.5' }).symbol, 'SW-SM', '55% sand of the coarse fraction is sand');
assert.equal(run({ gravel: '58', sand: '38', fines: '4', cu: '1', cc: '1' }).symbol, 'GP', 'Cu 1 is poorly graded');
assert.equal(run({ gravel: '58', sand: '38', fines: '4', cu: '4', cc: '0.5' }).symbol, 'GP', 'Cc 0.5 is poorly graded');
assert.equal(run({ gravel: '58', sand: '38', fines: '4', cu: '4', cc: '1' }).symbol, 'GW', 'the low corner of the window is inside it');

// ---- Refusals, pinned by exact message.
const refusals = [
  [{ gravel: '', sand: '', fines: '' }, C.MESSAGES.empty],
  [{ gravel: '52', sand: '40', fines: '4', cu: '18.4', cc: '1.35' }, C.MESSAGES.sum.replace('{sum}', '96')],
  [{ gravel: '52', sand: '44', fines: '8', ll: '28', pl: '20', cu: '18.4', cc: '1.35' }, C.MESSAGES.sum.replace('{sum}', '104')],
  [{ gravel: '-1', sand: '60', fines: '41', ll: '30', pl: '20' }, C.MESSAGES.pct.replace('{field}', 'gravel')],
  [{ gravel: '0', sand: '0', fines: '101' }, C.MESSAGES.pct.replace('{field}', 'fines')],
  [{ gravel: '52', sand: '40', fines: '8', cu: '18.4', cc: '1.35' }, C.MESSAGES.limits.replace('{fines}', '8')],
  [{ gravel: '20', sand: '76', fines: '4' }, C.MESSAGES.coefficients.replace('{fines}', '4')],
  [{ gravel: '52', sand: '40', fines: '8', ll: '28', pl: '32', cu: '18.4', cc: '1.35' }, C.MESSAGES.plAbove],
  [{ gravel: '52', sand: '40', fines: '8', ll: 'abc', pl: '20', cu: '18.4', cc: '1.35' }, C.MESSAGES.ll],
  [{ gravel: '60', sand: '38', fines: '2', cu: '0', cc: '2' }, C.MESSAGES.cu],
  [{ gravel: '60', sand: '38', fines: '2', cu: '10', cc: '0' }, C.MESSAGES.cc],
  [{ gravel: '60', sand: '38', fines: '2', cu: '10' }, C.MESSAGES.coefficients.replace('{fines}', '2')]
];
for (const [input, message] of refusals) {
  assert.equal(failure(input), message, JSON.stringify(input));
}

// ---- Catalog replay: every case in the shipped record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(entry.category, 'Civil & Geotechnical Engineering', 'category');
assert.equal(entry.subcategory, 'Analysis & validation', 'subcategory');
assert.equal(entry.risk, 'low', 'risk');
assert.equal(entry.maturity, 'draft', 'maturity');
assert.equal(entry.listed, true, 'listed');
assert.ok(entry.method.length > 1200, 'the method explains the classification');
assert.equal(entry.sources.length, 3, 'three sources');
assert.deepEqual(entry.sources.map((source) => source.url), [
  'https://dot.ca.gov/-/media/dot-media/programs/maintenance/documents/office-of-concrete-pavement/pavement-foundations/uscs-a11y.pdf',
  'https://docs.penndot.pa.gov/Public/Bureaus/Bridge/BC-Stds/2010Ed/Initial/BC795M.pdf',
  'https://en.wikipedia.org/wiki/Unified_Soil_Classification_System'
], 'the sources are the chart, the master chart and the criteria table');
assert.equal(entry.testCases.length, 30, 'all catalog cases shipped');
const kinds = (kind) => entry.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(kinds('golden'), 11, 'golden cases');
assert.equal(kinds('boundary'), 10, 'boundary cases');
assert.equal(kinds('validation'), 9, 'validation cases');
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
for (const tag of ['civil-&-geotechnical-engineering', 'analysis-validation', 'uscs', 'astm-d2487']) {
  assert.ok(entry.tags.includes(tag), 'new tag present: ' + tag);
}
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const haystack = [tool.slug, tool.name, tool.description, (tool.aliases || []).join(' ')]
    .join(' ').toLowerCase();
  assert.ok(!/uscs|unified soil classification|group symbol|group index|aashto soil/.test(haystack),
    'no duplicate capability: ' + tool.slug);
}

// ---- The page stays self-contained, offline and keyboard accessible.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'page must not use the network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'page must not load remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'page must not load remote styles');
assert.ok(!/https?:\/\/(?!www\.w3\.org\/)/.test(html), 'page must not link off-site');
assert.ok(html.includes('<form id="uscs-form"'), 'form missing');
assert.ok(html.includes('<div id="site-header"></div>'), 'shared header hook missing');
assert.ok(html.includes('aria-live="polite"'), 'result region must be announced');
assert.ok(html.includes('role="alert"'), 'error region must be announced');
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'page must not use inline event handlers');
assert.ok(!/type="hidden"/i.test(html), 'no hidden inputs');
assert.equal((html.match(/<button /g) || []).length, 3, 'one action, one example and one clear button');
assert.ok(!/autocomplete="on"/.test(html), 'inputs are not autocompleted');
for (const id of ['gravel', 'sand', 'fines', 'll', 'pl', 'cu', 'cc']) {
  assert.ok(html.includes('id="' + id + '"'), 'control ' + id + ' missing');
  assert.ok(new RegExp('<label[^>]+for="' + id + '"').test(html), 'label for ' + id + ' missing');
}
const ids = Array.from(html.matchAll(/\sid="([^"]+)"/g), (match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'no duplicate ids');

console.log('uscs soil classifier: ' + entry.testCases.length + ' catalog cases, '
  + compared + ' soils compared with an independent model, '
  + refusals.length + ' refusals and the offline contract pass');
