/* Consolidation time rate: the published Tv anchors, the series solution and
   its inverse, unit conversions, a sweep of invariants, the refusals, the
   catalog cases and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'consolidation-time-rate-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* consolidation-rate-core:start */';
const endMarker = '/* consolidation-rate-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = ConsolidationRateCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const base = { cv: 2, cvUnit: 'm2yr', thickness: 4, thicknessUnit: 'm',
  drainage: 'double', time: 1, timeUnit: 'years', target: 50 };
const run = (overrides) => C.calculate(Object.assign({}, base, overrides || {}));
const close = (a, b, tolerance, message) => assert.ok(Math.abs(a - b) <= tolerance,
  (message || '') + ' expected ' + b + ' got ' + a);
const failure = (overrides) => {
  try {
    run(overrides);
  } catch (error) {
    return error.message;
  }
  return 'no error';
};

// ---- Published anchors: Tv 0.197 at 50%, 0.848 at 90%, and 50.41% at Tv 0.2
//      (USACE EM 1110-1-1904 Table 3-10, Case 1: uniform initial pressure).
close(C.timeFactorFor(0.5), 0.1968, 0.0002, 'Tv50');
close(C.timeFactorFor(0.9), 0.8481, 0.0002, 'Tv90');
close(C.degreeAt(0.2) * 100, 50.41, 0.01, 'U at Tv 0.2');
close(C.degreeAt(0.1) * 100, 35.68, 0.01, 'U at Tv 0.1');
close(C.degreeAt(1) * 100, 93.13, 0.01, 'U at Tv 1');
assert.equal(C.degreeAt(0), 0);
assert.equal(C.degreeAt(-1), 0);
assert.ok(C.degreeAt(10) > 0.9999, 'consolidation essentially complete at Tv 10');

// ---- The default: a 4 m layer drained both faces, cv 2 m2/yr, one year.
const dflt = run();
assert.equal(dflt.headline, '50% in 144 days');
assert.equal(dflt.summary, 'Tv 0.5 at a 2 m drainage path; 76.4% complete after 1 year.');
assert.equal(dflt.hdr, 2);
assert.equal(dflt.tv, 0.5);
assert.equal(dflt.degree, 76.4);
assert.equal(dflt.targetTv, 0.196731);
assert.equal(dflt.targetYears, 0.393461);
assert.equal(dflt.targetDays, 143.71);
assert.equal(dflt.t50Years, 0.393461);
assert.equal(dflt.t90Years, 1.696171);
assert.equal(dflt.warnings.length, 0);
assert.equal(dflt.rows.length, 10);
assert.equal(JSON.stringify(Array.from(dflt.rows, (row) => row.degree)),
  JSON.stringify([10, 20, 30, 40, 50, 60, 70, 80, 90, 95]));

// ---- One-way drainage doubles the path and takes four times as long.
const single = run({ drainage: 'single' });
assert.equal(single.hdr, 4);
assert.equal(single.tv, 0.125);
assert.equal(single.degree, 39.89);
close(single.t50Years, 4 * dflt.t50Years, 1e-5, 'single drainage t50');
assert.match(single.warnings[0], /One-way drainage doubles the drainage path/);
assert.match(single.headline, /^50% in 1\.57 years$/);

// ---- Unit conversions land on the same physics.
const cm = run({ cv: 2 / 3155.76, cvUnit: 'cm2s' });
close(cm.tv, 0.5, 1e-9, 'cm2/s converts to m2/year');
close(cm.t50Years, dflt.t50Years, 1e-6, 'cm2/s time');
const imperial = run({ thickness: 4 / 0.3048, thicknessUnit: 'ft' });
close(imperial.tv, 0.5, 1e-9, 'feet convert to metres');
const dayTyped = run({ time: 365.25, timeUnit: 'days' });
close(dayTyped.tv, 0.5, 1e-9, 'days convert to years');
assert.equal(dayTyped.degree, dflt.degree);

// ---- The inverse time factor really reaches the requested degree.
for (const target of [5, 10, 30, 50, 60, 70, 80, 90, 95, 99.9]) {
  const result = run({ target });
  const reached = run({ time: result.targetYears, target });
  close(reached.degree, target, 0.01, 'target ' + target);
  close(result.targetTv, C.timeFactorFor(target / 100), 1e-5, 'target Tv ' + target);
}

// ---- Invariants across coefficients, thicknesses, drainage and times.
let checked = 0;
for (const cv of [0.01, 0.1, 1, 2, 10, 100, 1000, 10000]) {
  for (const thickness of [0.05, 0.5, 4, 50, 200]) {
    for (const drainage of ['double', 'single']) {
      for (const time of [0, 1, 10, 100, 1000]) {
        const result = C.calculate({ cv, cvUnit: 'm2yr', thickness, thicknessUnit: 'm',
          drainage, time, timeUnit: 'years', target: 50 });
        const hdr = drainage === 'double' ? thickness / 2 : thickness;
        close(result.tv, cv * time / (hdr * hdr), 1e-6, 'time factor');
        close(result.degree, C.degreeAt(cv * time / (hdr * hdr)) * 100, 0.01, 'degree');
        assert.ok(result.degree >= 0 && result.degree <= 100, 'degree is a percentage');
        assert.ok(result.targetYears >= 0 && Number.isFinite(result.targetYears),
          'target time is finite and non-negative');
        assert.ok(result.t90Years >= result.t50Years, 't90 is not before t50');
        assert.ok(result.rows.every((row, index) => index === 0 || row.years >= result.rows[index - 1].years),
          'table times increase');
        assert.ok(result.rows.every((row) => row.tv >= 0 && row.years >= 0), 'table values are non-negative');
        checked += 1;
      }
    }
  }
}

// ---- Numeric strings behave like numbers.
assert.deepEqual(C.calculate({ cv: '2', cvUnit: 'm2yr', thickness: '4', thicknessUnit: 'm',
  drainage: 'double', time: '1', timeUnit: 'years', target: '50' }), dflt);

// ---- Refusals beyond the catalog cases.
assert.equal(C.MIN_CV, 0.01);
assert.equal(C.MAX_CV, 10000);
assert.equal(C.MAX_THICKNESS, 200);
assert.equal(C.MAX_TIME, 5000);
assert.equal(C.MAX_TARGET, 99.9);
assert.equal(failure({ cv: 'two' }), 'Enter the coefficient of consolidation as a number.');
assert.equal(failure({ cvUnit: 'furlongs' }), 'Choose one of the listed coefficient of consolidation units.');
assert.equal(failure({ timeUnit: 'months' }), 'Choose years or days for the elapsed time.');
assert.equal(failure({ thickness: 'deep' }), 'Enter the layer thickness as a number.');
assert.equal(failure({ target: 'half' }), 'Enter the target degree as a percentage.');

// ---- Catalog record: counts, cases and metadata.
assert.equal(catalog.tools.length, 2854, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2593, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Civil & Geotechnical Engineering').length, 71,
  'Civil & Geotechnical Engineering count');
assert.equal(record.category, 'Civil & Geotechnical Engineering');
assert.equal(record.risk, 'moderate');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.ok(record.method.length > 600);
assert.equal(record.sources.length, 2);
assert.equal(record.sources[0].url, 'https://www.pdhlibrary.com/sites/default/files/EM%201110-1-1904%20-%20Settlement%20Analysis%20.pdf');
assert.equal(record.sources[1].url, 'https://en.wikipedia.org/wiki/Consolidation_(soil)');
assert.ok(record.tags.length === new Set(record.tags).size, 'tags are internally unique');
assert.ok(record.testCases.length === 28, 'twenty-eight catalog cases');

const kinds = record.testCases.reduce((acc, item) => {
  acc[item.kind] = (acc[item.kind] || 0) + 1;
  return acc;
}, {});
assert.deepEqual(kinds, { golden: 10, boundary: 6, validation: 12 });

for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const actual = C.calculate(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    assert.equal(JSON.stringify(actual[key]), JSON.stringify(expected), testCase.name + ': ' + key);
  }
}

// ---- Uniqueness across the catalog.
assert.equal(catalog.tools.filter((tool) => tool.name.toLowerCase() === record.name.toLowerCase()).length, 1);
for (const alias of record.aliases) {
  assert.equal(catalog.tools.filter((tool) =>
    (tool.aliases || []).some((item) => item.toLowerCase() === alias.toLowerCase())).length,
  1, 'alias is unique: ' + alias);
}
assert.equal(catalog.tools.filter((tool) => tool.slug === record.slug).length, 1, 'slug is unique');

// ---- Page contract.
assert.match(html, /<html lang="en">/);
assert.match(html, /<meta name="viewport"/);
assert.match(html, /<link rel="stylesheet" href="\/assets\/style.css">/);
assert.match(html, /<script src="\/assets\/app.js"><\/script>/);
assert.match(html, /<div id="site-header"><\/div>/);
assert.match(html, /<h1>Consolidation Time Rate Calculator<\/h1>/);
assert.match(html, /<form id="rate-form" novalidate>/);
assert.equal((html.match(/<h1/g) || []).length, 1, 'one page heading');
assert.equal((html.match(/<label for="/g) || []).length, 5, 'each number input and drainage select is labelled');
assert.equal((html.match(/aria-label="/g) || []).length, 4, 'the unit selects and example group carry an accessible name');
assert.equal((html.match(/<input/g) || []).length, 4, 'four number inputs');
assert.equal((html.match(/<select/g) || []).length, 4, 'four unit and drainage selects');
assert.equal((html.match(/<button type="submit">/g) || []).length, 1);
assert.equal((html.match(/data-example="/g) || []).length, 3);
assert.ok(!/\bfetch\(|XMLHttpRequest|import\s*\(|\beval\(|new Function|localStorage|sessionStorage/.test(html),
  'no network calls, no eval, no storage');
assert.ok(!/<iframe|<img|<canvas/.test(html), 'no embedded media');
assert.ok(!/https?:\/\/(?!www\.w3\.org)/.test(html), 'no external reference in the page');
assert.match(html, /nothing is stored and nothing is sent/i, 'the privacy note stays on the page');
assert.match(html, /min-height:46px/, 'controls keep a touch-sized target');
assert.match(html, /\.field \.pair select\{flex:0 0 auto;width:auto/, 'unit selects keep their own width');
assert.equal((html.match(/\/\* consolidation-rate-core:start \*\//g) || []).length, 1);
assert.equal((html.match(/\/\* consolidation-rate-core:end \*\//g) || []).length, 1);

// Every id the script reaches for exists in the markup.
const ids = ['rate-form', 'cv', 'cv-unit', 'thickness', 'thickness-unit', 'drainage',
  'time', 'time-unit', 'target', 'err', 'out'];
for (const id of ids) {
  assert.ok(html.includes('id="' + id + '"'), 'missing id ' + id);
}

console.log('consolidation time rate calculator OK: ' + checked + ' sweep cases, ' +
  record.testCases.length + ' catalog cases, the Tv anchors, unit conversions, inverse target times, ' +
  'refusals, uniqueness and page contract OK');
