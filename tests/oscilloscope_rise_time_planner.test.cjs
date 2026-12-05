/* Oscilloscope rise time and bandwidth planner: the two cited rise-time
   relations, an independently written oracle over a random sweep, the catalog
   replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'oscilloscope-rise-time-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* scope-rise-core:start */');
const end = html.indexOf('/* scope-rise-core:end */');
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + '/* scope-rise-core:end */'.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn ScopeRiseCore;\n})', { filename: 'scope-core.js' })();

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.calculate(input));
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};

// ---- An independent implementation of the two published relations:
// tr_scope = K / BW, tr_meas = sqrt(tr_sig^2 + tr_scope^2), f_knee = 0.5 / tr_sig,
// and the accuracy multipliers of the scope's response.
const RISE = { ps: 1e-12, ns: 1e-9, us: 1e-6, ms: 1e-3 };
const BW = { MHz: 1e6, GHz: 1e9 };
const K = { gaussian: 0.35, flat: 0.40 };
const FACTORS = { gaussian: [1.0, 1.3, 1.9], flat: [1.0, 1.2, 1.4] };
const reference = (input) => {
  const tr = Number(input.rise.replace(',', '.')) * RISE[input.riseUnit || 'ps'];
  const bw = Number(input.bandwidth.replace(',', '.')) * BW[input.bandwidthUnit || 'MHz'];
  const response = input.response || 'gaussian';
  const scope = K[response] / bw;
  const measured = Math.sqrt((tr * tr) + (scope * scope));
  const [f20, f10, f3] = FACTORS[response];
  const knee = 0.5 / tr;
  return {
    scope, measured, error: (measured / tr) - 1, knee,
    required: [f20 * knee, f10 * knee, f3 * knee],
    verdict: (measured / tr) - 1 <= 0.05 ? 'adequate' : ((measured / tr) - 1 <= 0.2 ? 'marginal' : 'too slow'),
  };
};
const close = (actual, expected, label) => {
  const tolerance = Math.abs(expected) * 1e-9 + 1e-18;
  assert.ok(Math.abs(actual - expected) <= tolerance, label + ': ' + actual + ' vs ' + expected);
};

// ---- Published anchors, one per row of the cited tables.
// Keysight: a 500 ps edge on a 500 MHz Gaussian scope shows about 800 ps,
// and a 2 GHz scope is the 1.9 x fknee choice for 3 percent accuracy.
const keysight = run({ rise: '500', riseUnit: 'ps', bandwidth: '500', bandwidthUnit: 'MHz', response: 'gaussian' });
assert.equal(keysight.texts.scope, '700 ps', '0.35 / 500 MHz is 700 ps');
assert.equal(keysight.texts.measured, '860 ps', 'the root sum of squares is about 860 ps');
assert.equal(keysight.verdict, 'too slow', 'a 72 percent error is beyond 20 percent');
const wide = run({ rise: '500', riseUnit: 'ps', bandwidth: '2', bandwidthUnit: 'GHz', response: 'gaussian' });
assert.equal(wide.texts.p3, '1.9 GHz', 'the 3 percent row is 1.9 x the 1 GHz knee on a Gaussian scope');
assert.equal(wide.verdict, 'marginal', 'a 2 GHz scope sits between 5 and 20 percent');
assert.equal(run({ rise: '500', riseUnit: 'ps', bandwidth: '5', bandwidthUnit: 'GHz', response: 'gaussian' }).verdict, 'adequate',
  'a scope well beyond the 3 percent row lands inside the adequate band');
const flat = run({ rise: '100', riseUnit: 'ps', bandwidth: '8', bandwidthUnit: 'GHz', response: 'flat' });
assert.equal(flat.texts.scope, '50 ps', '0.40 / 8 GHz is 50 ps');
assert.equal(flat.texts.p3, '7 GHz', 'the flat 3 percent row is 1.4 x the 5 GHz knee');
assert.equal(flat.texts.p10, '6 GHz', 'the flat 10 percent row is 1.2 x the 5 GHz knee');
assert.equal(flat.texts.p20, '5 GHz', 'the flat 20 percent row is 1.0 x the 5 GHz knee');

// ---- Unit equivalence and formatting.
const ps = run({ rise: '500', riseUnit: 'ps', bandwidth: '500', bandwidthUnit: 'MHz' });
const ns = run({ rise: '0.5', riseUnit: 'ns', bandwidth: '0.5', bandwidthUnit: 'GHz' });
assert.deepEqual(ns.texts, ps.texts, 'ps and ns describe the same edge');
assert.equal(run({ rise: '10', riseUnit: 'ns', bandwidth: '100', bandwidthUnit: 'MHz' }).texts.scope, '3.5 ns');
assert.equal(run({ rise: '1000', riseUnit: 'ms', bandwidth: '1', bandwidthUnit: 'MHz' }).texts.signal, '1 s');
assert.equal(run({ rise: '1000', riseUnit: 'ms', bandwidth: '1', bandwidthUnit: 'MHz' }).texts.knee, '500 mHz');
assert.equal(run({ rise: '500', riseUnit: 'ps', bandwidth: '1000', bandwidthUnit: 'GHz' }).texts.scope, '350 fs');
assert.equal(run({ rise: '999', riseUnit: 'ps', bandwidth: '1', bandwidthUnit: 'GHz' }).texts.signal, '0.999 ns');
assert.equal(run({ rise: '1', riseUnit: 'ms', bandwidth: '1', bandwidthUnit: 'MHz' }).texts.error, '< 0.001%');
assert.equal(run({ rise: '1', riseUnit: 'ps', bandwidth: '1', bandwidthUnit: 'GHz' }).texts.error, '34900%');
assert.equal(run({ rise: '50', riseUnit: 'us', bandwidth: '1', bandwidthUnit: 'MHz' }).texts.error, '0.00245%');
assert.equal(C.formatTime(1e-12), '1 ps');
assert.equal(C.formatTime(1.5e-3), '1.5 ms');
assert.equal(C.formatFrequency(1e3), '1 kHz');
assert.equal(C.formatFrequency(5e11), '500 GHz');
assert.equal(C.formatPercent(0.004), '0.004%');

// ---- Refusals.
assert.equal(failure({ rise: '', bandwidth: '500' }), 'Enter the signal rise time.');
assert.equal(failure({ rise: '  ', bandwidth: '500' }), 'Enter the signal rise time.');
assert.equal(failure({ rise: '500', bandwidth: '' }), 'Enter the oscilloscope bandwidth.');
assert.equal(failure({ rise: '0', bandwidth: '500' }), 'Signal rise time must be a number greater than 0 and at most 1 s.');
assert.equal(failure({ rise: '-1', bandwidth: '500' }), 'Signal rise time must be a number greater than 0 and at most 1 s.');
assert.equal(failure({ rise: 'abc', bandwidth: '500' }), 'Signal rise time must be a number greater than 0 and at most 1 s.');
assert.equal(failure({ rise: '2e3', bandwidth: '500' }), 'Signal rise time must be a number greater than 0 and at most 1 s.');
assert.equal(failure({ rise: '2000', riseUnit: 'ms', bandwidth: '500' }), 'Signal rise time must be a number greater than 0 and at most 1 s.');
assert.equal(failure({ rise: '500', bandwidth: '0' }), 'Oscilloscope bandwidth must be a number greater than 0 and at most 1 THz.');
assert.equal(failure({ rise: '500', bandwidth: '-2' }), 'Oscilloscope bandwidth must be a number greater than 0 and at most 1 THz.');
assert.equal(failure({ rise: '500', bandwidth: '1e3' }), 'Oscilloscope bandwidth must be a number greater than 0 and at most 1 THz.');
assert.equal(failure({ rise: '500', bandwidth: '2000', bandwidthUnit: 'GHz' }), 'Oscilloscope bandwidth must be a number greater than 0 and at most 1 THz.');
assert.equal(failure({ rise: '500', bandwidth: '500', riseUnit: 'weeks' }), 'Choose a rise-time unit from ps, ns, us or ms.');
assert.equal(failure({ rise: '500', bandwidth: '500', bandwidthUnit: 'kHz' }), 'Choose a bandwidth unit from MHz or GHz.');
assert.equal(failure({ rise: '500', bandwidth: '500', response: 'bessel' }), 'Choose a Gaussian or a maximally flat response.');
assert.ok(failure({ rise: '500', bandwidth: '1000', bandwidthUnit: 'GHz' }) === null, 'the 1 THz ceiling is accepted');

// ---- Random sweep against the independent oracle.
let seed = 20261202;
const next = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const riseUnits = ['ps', 'ns', 'us', 'ms'];
const bandwidthUnits = ['MHz', 'GHz'];
let swept = 0;
for (let i = 0; i < 600; i += 1) {
  const bandwidthUnit = bandwidthUnits[Math.floor(next() * bandwidthUnits.length)];
  const input = {
    rise: (0.5 + next() * 900).toFixed(3),
    riseUnit: riseUnits[Math.floor(next() * riseUnits.length)],
    bandwidth: (0.2 + next() * (bandwidthUnit === 'GHz' ? 900 : 900000)).toFixed(3),
    bandwidthUnit,
    response: next() < 0.5 ? 'gaussian' : 'flat',
  };
  const expected = reference(input);
  const actual = run(input);
  close(actual.scopeRiseSeconds, expected.scope, 'scope rise ' + JSON.stringify(input));
  close(actual.measuredSeconds, expected.measured, 'measured rise ' + JSON.stringify(input));
  close(actual.errorRatio, expected.error, 'error ratio ' + JSON.stringify(input));
  close(actual.kneeHz, expected.knee, 'knee ' + JSON.stringify(input));
  close(actual.requiredHz.p20, expected.required[0], 'p20 ' + JSON.stringify(input));
  close(actual.requiredHz.p10, expected.required[1], 'p10 ' + JSON.stringify(input));
  close(actual.requiredHz.p3, expected.required[2], 'p3 ' + JSON.stringify(input));
  assert.equal(actual.verdict, expected.verdict, 'verdict ' + JSON.stringify(input));
  swept += 1;
}
assert.equal(swept, 600);

// ---- Catalog record and its cases agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Oscilloscope Rise Time & Bandwidth Planner');
assert.equal(record.category, 'Communications Engineering');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.ok(/0\.35/.test(record.method) && /0\.40/.test(record.method), 'method names both response constants');
assert.ok(/root sum of squares/.test(record.method), 'method names the combination rule');
assert.ok(/browser/.test(record.method), 'method documents local execution');
assert.equal(record.sources.length, 2, 'two sources are cited');
assert.ok(record.sources.every((source) => /^https:\/\/(www\.keysight\.com|download\.tek\.com)\//.test(source.url)),
  'sources are the two vendor notes');
assert.ok(record.sources.some((source) => /5989-5733/.test(source.title)), 'Keysight note named');
assert.ok(record.sources.some((source) => /55W-19248-2/.test(source.title)), 'Tektronix brief named');

const kinds = (kind) => record.testCases.filter((one) => one.kind === kind).length;
assert.equal(record.testCases.length, 28, 'catalog case count');
assert.equal(kinds('golden'), 10, 'ten golden cases');
assert.equal(kinds('boundary'), 8, 'eight boundary cases');
assert.equal(kinds('validation'), 10, 'ten validation cases');

const aliases = {
  headline: (result) => result.texts.measured,
  scopeText: (result) => result.texts.scope,
  signalText: (result) => result.texts.signal,
  errorText: (result) => result.texts.error,
  kneeText: (result) => result.texts.knee,
  p20Text: (result) => result.texts.p20,
  p10Text: (result) => result.texts.p10,
  p3Text: (result) => result.texts.p3,
};
let checked = 0;
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    checked += 1;
    continue;
  }
  const actual = run(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    const got = aliases[key] ? aliases[key](actual) : actual[key];
    assert.equal(got, expected, testCase.name + ' ' + key);
    checked += 1;
  }
}

// Slug, name and aliases are unique across every record.
const owners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!owners.has(folded)) owners.set(folded, new Set());
    owners.get(folded).add(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases)) {
  assert.deepEqual(Array.from(owners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
for (const tag of ['communications-engineering', 'rf', 'oscilloscope', 'rise-time', 'bandwidth', 'test-equipment']) {
  assert.ok(record.tags.includes(tag), 'tag present: ' + tag);
}
assert.equal(catalog.tools.length, 2727, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2466, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Communications Engineering').length, 66, 'Communications Engineering count');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 8, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label for="in-rise">/.test(html), 'the rise-time field has a label');
assert.ok(/<label for="in-bw">/.test(html), 'the bandwidth field has a label');
assert.ok(/<select id="in-rise-unit"/.test(html) && /<select id="in-bw-unit"/.test(html), 'both unit selects exist');
assert.ok(/<option value="ps" selected>/.test(html), 'the rise-time default is picoseconds');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.equal((html.match(/<form/g) || []).length, 1, 'one form');
assert.equal((html.match(/<h1>/g) || []).length, 1, 'one heading');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('oscilloscope rise time planner: ' + swept + ' swept cases, ' + checked + ' catalog assertions');
