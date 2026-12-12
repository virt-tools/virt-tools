/* Process capability calculator: the moving-range and sample-sigma estimates
   checked against independent formulas, the normal-tail reject rates against a
   second error-function implementation, golden catalog cases, a seeded sweep,
   validation messages and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'process-capability-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* process-capability-core:start */';
const endMarker = '/* process-capability-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = CapCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.compute(input));
const failure = (input) => {
  try { C.compute(input); } catch (error) { return error.message; }
  return null;
};
const base = (overrides) => Object.assign({ lsl: '9.94', usl: '10.06', values: '10.01 9.99 10.00' }, overrides || {});
const closeTo = (actual, expected, tolerance, label) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, label + ': ' + actual + ' vs ' + expected);

// ---- Constants.
assert.equal(C.D2, 1.128);
assert.equal(C.MAX_VALUES, 5000);
assert.ok(C.DEFAULTS.values.split(/[\s,]+/).filter(Boolean).length === 20, 'the default has twenty readings');

// ---- A second, independent normal tail: Numerical Recipes erfc, whose
// fractional error stays below 1.2e-7, so the page's erf and this one must agree.
function erfc(x) {
  const z = Math.abs(x);
  const t = 1 / (1 + 0.5 * z);
  const ans = t * Math.exp(-z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 +
    t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 +
    t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))));
  return x >= 0 ? ans : 2 - ans;
}
const cdf = (z) => 0.5 * erfc(-z / Math.SQRT2);

// ---- Independent capability arithmetic (Welford mean/variance, explicit ranges).
function reference(values, lsl, usl) {
  const n = values.length;
  let mean = 0;
  let m2 = 0;
  for (let i = 0; i < n; i += 1) {
    const delta = values[i] - mean;
    mean += delta / (i + 1);
    m2 += delta * (values[i] - mean);
  }
  const overall = Math.sqrt(m2 / (n - 1));
  let ranges = 0;
  for (let i = 1; i < n; i += 1) ranges += Math.abs(values[i] - values[i - 1]);
  const mrBar = ranges / (n - 1);
  const within = mrBar / 1.128;
  const idx = (sigma) => {
    const cp = (lsl !== null && usl !== null) ? (usl - lsl) / (6 * sigma) : null;
    const cpu = usl !== null ? (usl - mean) / (3 * sigma) : null;
    const cpl = lsl !== null ? (mean - lsl) / (3 * sigma) : null;
    const sides = [cpu, cpl].filter((value) => value !== null);
    return { cp, cpu, cpl, cpk: Math.min(...sides) };
  };
  const ppm = (sigma) => {
    let rate = 0;
    if (lsl !== null) rate += cdf((lsl - mean) / sigma);
    if (usl !== null) rate += 1 - cdf((usl - mean) / sigma);
    return rate * 1e6;
  };
  const w = idx(within);
  const o = idx(overall);
  return {
    n, mean, mrBar, sigmaWithin: within, sigmaOverall: overall,
    cp: w.cp, cpu: w.cpu, cpl: w.cpl, cpk: w.cpk,
    pp: o.cp, ppu: o.cpu, ppl: o.cpl, ppk: o.cpk,
    ppmWithin: ppm(within), ppmOverall: ppm(overall)
  };
}

// ---- Anchors worked by hand.
const anchor = run(base({ values: '10.00 10.02 9.98 10.01 9.99', lsl: '9.95', usl: '10.05' }));
closeTo(anchor.mean, 10, 1e-12, 'mean');
closeTo(anchor.mrBar, 0.0275, 1e-12, 'average moving range');
closeTo(anchor.sigmaWithin, 0.0275 / 1.128, 1e-12, 'within sigma');
closeTo(anchor.sigmaOverall, Math.sqrt(0.001 / 4), 1e-12, 'overall sigma');
closeTo(anchor.cp, 0.1 / (6 * 0.0275 / 1.128), 1e-12, 'Cp');
closeTo(anchor.cpk, 0.05 / (3 * 0.0275 / 1.128), 1e-12, 'Cpk');
closeTo(anchor.pp, 0.1 / (6 * Math.sqrt(0.00025)), 1e-12, 'Pp');
assert.ok(anchor.cp < anchor.pp, 'the within sigma can exceed the overall sigma on this set');

// The moving range of a monotone ramp is constant, so the within sigma is exact.
const ramp = run({ lsl: '0', usl: '5', values: '0 1 2 3 4' });
closeTo(ramp.sigmaWithin, 1 / 1.128, 1e-12, 'ramp within sigma');
closeTo(ramp.mean, 2, 1e-12, 'ramp mean');
closeTo(ramp.cpk, 2 / (3 / 1.128), 1e-12, 'ramp Cpk');

// A centered set makes Cpk equal Cp, and shifting the mean lowers Cpk only.
const centered = run(base({ values: '10.00 10.02 9.98 10.01 9.99', lsl: '9.90', usl: '10.10' }));
closeTo(centered.cpk, centered.cp, 1e-12, 'centered Cpk equals Cp');
const shifted = run(base({ values: '10.03 10.05 10.01 10.04 10.02', lsl: '9.90', usl: '10.10' }));
assert.ok(shifted.cpk < shifted.cp, 'a shifted mean lowers Cpk');

// One-sided limits: Cp/Pp vanish and Cpk/Ppk keep the available side.
const uslOnly = run(base({ usl: '10.05', lsl: '', values: '10.00 10.02 9.98 10.01 9.99' }));
assert.equal(uslOnly.cp, null);
assert.equal(uslOnly.cpl, null);
assert.equal(uslOnly.pp, null);
assert.ok(Number.isFinite(uslOnly.cpk) && Number.isFinite(uslOnly.ppk));
const lslOnly = run(base({ lsl: '9.95', usl: '', values: '10.00 10.02 9.98 10.01 9.99' }));
assert.equal(lslOnly.cp, null);
assert.equal(lslOnly.cpu, null);
assert.ok(Number.isFinite(lslOnly.cpk) && Number.isFinite(lslOnly.ppk));

// A limit at the mean pins that side to zero, and half the normal curve falls below it.
const atMean = run(base({ lsl: '10', usl: '10.20', values: '10.00 10.02 9.98 10.01 9.99' }));
assert.equal(atMean.cpl, 0);
assert.equal(atMean.cpk, 0);
closeTo(atMean.ppmWithin, 500000, 0.01, 'half the distribution is below a limit at the mean');

// ---- Validation: every refusal names its rule.
assert.equal(failure(base({ values: '' })), 'Enter at least two measurements.');
assert.equal(failure(base({ values: '   \n , ' })), 'Enter at least two measurements.');
assert.equal(failure(base({ values: '10.00' })), 'Enter at least two measurements.');
assert.equal(failure(base({ values: '10.00 10.0x' })), 'Enter measurements as numbers separated by spaces, commas or new lines.');
assert.equal(failure(base({ values: '10.00 10,00.0.0' })), 'Enter measurements as numbers separated by spaces, commas or new lines.');
assert.equal(failure(base({ values: '10.00 1e10' })), 'Measurements must be from -1,000,000,000 to 1,000,000,000.');
assert.equal(failure(base({ values: '10.00 -1e-10' })), null, 'small negative values are fine');
assert.equal(failure(base({ lsl: '', usl: '' })), 'Enter a lower or an upper specification limit.');
assert.equal(failure(base({ lsl: 'nine' })), 'Enter the lower specification limit as a number, such as 9.94.');
assert.equal(failure(base({ usl: 'ten' })), 'Enter the upper specification limit as a number, such as 10.06.');
assert.equal(failure(base({ lsl: '10.06', usl: '10.06' })), 'The lower specification limit must be less than the upper limit.');
assert.equal(failure(base({ lsl: '10.07', usl: '10.06' })), 'The lower specification limit must be less than the upper limit.');
assert.equal(failure(base({ values: '5.00 5.00 5.00' })), 'All measurements are the same, so there is no variation to compare with the limits.');
assert.equal(failure(base({ values: '5 5 5 5', lsl: '4.9', usl: '5.1' })), 'All measurements are the same, so there is no variation to compare with the limits.');

// ---- Numeric input, padding, exponent notation and separators.
assert.equal(run(base({ values: '1e1 10.02 9.98' })).n, 3);
assert.equal(run(base({ values: ' 10.00 , 10.02\n9.98 ' })).n, 3);
assert.equal(run(base({ values: '10.00\t10.02\t9.98' })).n, 3);
closeTo(run(base({ lsl: 9.94, usl: 10.06, values: '10.00 10.02 9.98' })).mean, 10, 1e-12, 'numeric limits');
assert.equal(run(base({ values: '1 2 3 4 5', lsl: '0', usl: '6' })).n, 5);

// ---- A seeded sweep against the independent re-derivation.
let seed = 20261209;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
for (let iteration = 0; iteration < 300; iteration += 1) {
  const n = 2 + Math.floor(random() * 30);
  const center = (random() - 0.5) * 200;
  const spread = 0.01 + random() * 5;
  const values = [];
  for (let i = 0; i < n; i += 1) values.push(Number((center + (random() - 0.5) * spread).toFixed(6)));
  const text = values.join(' ');
  const mode = iteration % 4;
  const lsl = mode === 1 ? null : Number((center - (1 + random() * 4) * spread).toFixed(6));
  const usl = mode === 2 ? null : Number((center + (1 + random() * 4) * spread).toFixed(6));
  const input = { lsl: lsl === null ? '' : String(lsl), usl: usl === null ? '' : String(usl), values: text };
  const label = 'sweep ' + iteration + ' n=' + n + ' mode=' + mode;
  const r = run(input);
  const expected = reference(values, lsl, usl);
  assert.equal(r.n, expected.n, label + ' n');
  closeTo(r.mean, expected.mean, 1e-9 * Math.max(1, Math.abs(expected.mean)), label + ' mean');
  closeTo(r.mrBar, expected.mrBar, 1e-9 * Math.max(1e-12, expected.mrBar), label + ' mrBar');
  closeTo(r.sigmaWithin, expected.sigmaWithin, 1e-9 * expected.sigmaWithin, label + ' within sigma');
  closeTo(r.sigmaOverall, expected.sigmaOverall, 1e-9 * expected.sigmaOverall, label + ' overall sigma');
  for (const key of ['cp', 'cpu', 'cpl', 'cpk', 'pp', 'ppu', 'ppl', 'ppk']) {
    if (expected[key] === null) {
      assert.equal(r[key], null, label + ' ' + key + ' is absent');
    } else {
      closeTo(r[key], expected[key], 1e-9 * Math.max(1, Math.abs(expected[key])), label + ' ' + key);
    }
  }
  closeTo(r.ppmWithin, expected.ppmWithin, Math.max(1e-3, expected.ppmWithin * 5e-3), label + ' within ppm');
  closeTo(r.ppmOverall, expected.ppmOverall, Math.max(1e-3, expected.ppmOverall * 5e-3), label + ' overall ppm');
  if (r.cp !== null) assert.ok(r.cpk <= r.cp + 1e-12, label + ' Cpk never exceeds Cp');
  if (r.pp !== null) assert.ok(r.ppk <= r.pp + 1e-12, label + ' Ppk never exceeds Pp');
  closeTo(r.sigmaWithin, r.mrBar / 1.128, 1e-12 * Math.max(1e-12, r.mrBar), label + ' moving range / d2');
}

// ---- The page contract.
assert.ok(html.includes('<h1>Process Capability Calculator</h1>'), 'heading');
assert.ok(html.includes('id="site-header"'), 'shared header mount');
assert.ok(html.includes('/assets/app.js'), 'shared app shell');
assert.ok(html.includes('id="in-lsl"') && html.includes('id="in-usl"') && html.includes('id="in-values"'), 'three inputs');
assert.ok(html.includes('<textarea') && html.includes('for="in-values"'), 'the measurements field is labelled');
assert.ok(html.includes('min-height:44px'), 'touch-sized controls');
assert.ok(html.includes('1.128'), 'page states the d2 constant');
assert.ok(html.includes('moving range'), 'page states the within-subgroup estimate');
assert.ok(html.includes('50 values'), 'page states the sample-size caveat');
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage/.test(html), 'no network or storage');
assert.ok(!/https?:\/\/(?!www\.w3\.org)/.test(html), 'no external resources');

// ---- Catalog record and its cases must agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
assert.equal(catalog.tools.length, 2904, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2642, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Mechanical & Structural Engineering').length, 73, 'Mechanical count');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'slug must exist exactly once');
assert.equal(record.name, 'Process Capability (Cp / Cpk / Pp / Ppk) Calculator');
assert.equal(record.category, 'Mechanical & Structural Engineering');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.ok(record.method.includes('1.128'), 'method states the d2 constant');
assert.ok(record.method.includes('n - 1'), 'method states the sample standard deviation');
assert.ok(record.method.includes('parts per million'), 'method states the reject rates');
assert.ok(record.method.includes('5,000'), 'method states the measurement cap');
assert.ok(record.method.length > 1200, 'method documented');
assert.ok(record.description.length > 120, 'description is descriptive');
assert.equal(record.sources.length, 2, 'two citations');
assert.ok(record.sources.every((source) => typeof source.title === 'string' && source.title.length > 80), 'citations are specific');
const handbook = record.sources.filter((source) => source.url && source.url.startsWith('https://www.itl.nist.gov/div898/handbook/'));
assert.equal(handbook.length, 2, 'both citations are NIST handbook pages');
assert.ok(handbook.some((source) => source.url.includes('pmc16')), 'the capability definition is cited');
assert.ok(handbook.some((source) => source.url.includes('pmc322')), 'the individuals chart is cited');
assert.equal(record.testCases.length, 18, 'catalog case count');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'golden').length, 6, 'six golden cases');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'boundary').length, 4, 'four boundary cases');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'validation').length, 8, 'eight validation cases');
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expected.error, testCase.name);
    continue;
  }
  const result = run(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (typeof expected === 'number') {
      const tolerance = Math.abs(expected) * 1e-3 + 5e-4;
      assert.ok(Math.abs(result[key] - expected) <= tolerance,
        testCase.name + ' ' + key + ': ' + result[key] + ' vs ' + expected);
    } else {
      assert.deepEqual(result[key], expected, testCase.name + ' ' + key);
    }
  }
}

// ---- The default example the page ships must be the one it renders.
const shipped = run({ lsl: C.DEFAULTS.lsl, usl: C.DEFAULTS.usl, values: C.DEFAULTS.values });
closeTo(shipped.mean, 10, 1e-12, 'default mean');
closeTo(shipped.cpk, 1.0206, 5e-4, 'default Cpk');
closeTo(shipped.ppk, 1.2329, 5e-4, 'default Ppk');

console.log('process capability calculator: all checks passed');
