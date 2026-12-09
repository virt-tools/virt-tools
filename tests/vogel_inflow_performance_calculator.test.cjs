/* Well inflow performance: Vogel IPR from one stabilized test point. Covers
   the default well, the closed-form identities, unit equivalence, the
   near-shut-in warning, every refusal, the catalog cases and the page
   contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'vogel-inflow-performance-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* vogelinflow-core:start */';
const endMarker = '/* vogelinflow-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = {};
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nthis.C = VogelInflowCore;', sandbox);
const C = sandbox.C;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const PSI_PER_BAR = C.PSI_PER_BAR;
const BBL_PER_M3 = C.BBL_PER_M3;
const base = { unit: 'oilfield', pr: '2500', q: '800', pwf: '2100', target: '1500' };
const run = (overrides) => C.calculate(Object.assign({}, base, overrides || {}));
const failure = (overrides) => {
  try {
    run(overrides);
  } catch (error) {
    return error.message;
  }
  return 'no error';
};
const near = (actual, expected, tolerance, label) => {
  assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)),
    (label || 'value') + ': ' + actual + ' is not within ' + tolerance + ' of ' + expected);
};
const shape = (x) => 1 - 0.2 * x - 0.8 * x * x;

// ---- Default: 2,500 psi reservoir, 800 bbl/d at 2,100 psi, target 1,500 psi.
const def = run();
near(def.qmax, 2990.43062200957, 1e-12, 'maximum rate');
near(def.pi, 2, 1e-12, 'productivity index');
near(def.shareTest, 26.752, 1e-12, 'test share');
near(def.rateTarget, 1770.334928229665, 1e-12, 'target rate');
near(def.shareTarget, 59.2, 1e-12, 'target share');
near(def.drawdownTest, 400, 1e-12, 'test drawdown');
near(def.drawdownTarget, 1000, 1e-12, 'target drawdown');
near(def.rate75, 1196.172248803828, 1e-12, 'curve at 0.75');
near(def.rate50, 2093.301435406699, 1e-12, 'curve at 0.50');
near(def.rate25, 2691.387559808612, 1e-12, 'curve at 0.25');
assert.equal(def.qmaxText, '2,990.4 bbl/d');
assert.equal(def.piText, '2.00 bbl/d/psi');
assert.equal(def.rateTargetText, '1,770.3 bbl/d');
assert.equal(def.shareTestText, '26.8%');
assert.equal(def.shareTargetText, '59.2%');
assert.equal(def.drawdownTestText, '400.0 psi');
assert.equal(def.drawdownTargetText, '1,000.0 psi');
assert.equal(def.headline, def.qmaxText);
assert.equal(def.subline, '2,500.0 psi reservoir \u00b7 800.0 bbl/d at 2,100.0 psi');
assert.equal(def.warning, '');

// ---- Metric: 200 bar reservoir, 150 m3/d at 160 bar, target 100 bar.
const metric = run({ unit: 'metric', pr: '200', q: '150', pwf: '160', target: '100' });
near(metric.qmax, 457.317073170732, 1e-12, 'metric maximum rate');
near(metric.pi, 3.75, 1e-12, 'metric productivity index');
near(metric.shareTarget, 70, 1e-12, 'metric target share');
assert.equal(metric.qmaxText, '457.3 m\u00b3/d');
assert.equal(metric.piText, '3.75 m\u00b3/d/bar');
assert.equal(metric.drawdownTestText, '40.0 bar');
assert.equal(metric.subline, '200.0 bar reservoir \u00b7 150.0 m\u00b3/d at 160.0 bar');

// ---- The shape of the curve: f(0) = 1, f(0.25) = 0.9, f(0.5) = 0.7,
// ---- f(0.75) = 0.4 and f(1) = 0, then monotone across a fine grid.
near(C.share(0), 1, 1e-15, 'f(0)');
near(C.share(0.25), 0.9, 1e-15, 'f(0.25)');
near(C.share(0.5), 0.7, 1e-15, 'f(0.5)');
near(C.share(0.75), 0.4, 1e-15, 'f(0.75)');
near(C.share(1), 0, 1e-15, 'f(1)');
for (let i = 0; i < 100; i += 1) {
  const x1 = i / 100;
  const x2 = (i + 1) / 100;
  assert.ok(C.share(x1) > C.share(x2), 'f decreases at ' + x1);
}

// ---- A shut-in test fixes qmax at the test rate, and 70/40 percent tests
// ---- follow from the published shape.
const shutin = run({ pwf: '0' });
near(shutin.qmax, 800, 1e-12, 'shut-in maximum rate');
near(shutin.shareTest, 100, 1e-12, 'shut-in share');
const half = run({ pr: '3000', q: '700', pwf: '1500', target: '1800' });
near(half.qmax, 1000, 1e-12, 'half drawdown maximum rate');
near(half.shareTest, 70, 1e-12, 'half drawdown share');
const threeQuarter = run({ pr: '3000', q: '1000', pwf: '2250', target: '900' });
near(threeQuarter.qmax, 2500, 1e-12, 'three-quarter maximum rate');
near(threeQuarter.shareTest, 40, 1e-12, 'three-quarter share');

// ---- Identities across pressures, rates, targets and both unit systems.
for (const unit of ['oilfield', 'metric']) {
  const pressures = unit === 'metric' ? [0.7, 7, 120, 1500, 2000] : [10, 120, 1500, 3000, 30000];
  const rmax = unit === 'metric' ? 300000 : 1800000;
  for (const pr of pressures) {
    for (const q of [0.5, 25, 800, rmax]) {
      for (const frac of [0, 0.2, 0.5, 0.84, 0.95, 0.98]) {
        const pwf = pr * frac;
        for (const tfrac of [0, 0.25, 0.6, 1]) {
          const res = C.calculate({ unit, pr: String(pr), q: String(q), pwf: String(pwf), target: String(pr * tfrac) });
          near(res.qmax * shape(frac), q, 1e-9, 'qmax recovers the test rate');
          near(res.rateTarget, res.qmax * shape(tfrac), 1e-9, 'target from the curve');
          near(res.shareTarget, 100 * shape(tfrac), 1e-9, 'target share from the curve');
          near(res.pi, q / (pr - pwf), 1e-9, 'productivity index');
          near(res.drawdownTest, pr - pwf, 1e-9, 'test drawdown');
          near(res.drawdownTarget, pr - pr * tfrac, 1e-9, 'target drawdown');
          near(res.rate75 + res.rate25, res.qmax * 1.3, 1e-9, 'symmetric curve points');
          assert.ok(res.rateTarget >= 0, 'rates are not negative');
          assert.ok(res.qmax >= q, 'the maximum rate is at least the test rate');
          assert.equal(res.headline, res.qmaxText);
        }
      }
    }
  }
}

// ---- The same physical well in both unit systems.
const inPsi = run({ pr: String(200 * PSI_PER_BAR), q: String(150 * BBL_PER_M3), pwf: String(160 * PSI_PER_BAR), target: String(100 * PSI_PER_BAR) });
near(inPsi.qmax / BBL_PER_M3, metric.qmax, 1e-9, 'maximum rate across units');
near(inPsi.rateTarget / BBL_PER_M3, metric.rateTarget, 1e-9, 'target rate across units');
near(inPsi.pi / BBL_PER_M3 * PSI_PER_BAR, metric.pi, 1e-9, 'productivity index across units');

// ---- The near-shut-in warning starts above 90 percent.
assert.equal(run({ pr: '3000', pwf: '2700' }).warning, '');
assert.match(run({ pr: '3000', pwf: '2701' }).warning, /within 10% of shut-in/);
assert.equal(run({ pr: '2500', pwf: '2000' }).warning, '');
assert.ok(run({ pr: '2500', pwf: '2450' }).warning.length > 0);

// ---- Numbers are typed, not inherited: commas are refused.
assert.ok(Number.isNaN(C.parseNum('2,500')));
assert.equal(C.parseNum(' 2100 '), 2100);
assert.equal(C.parseNum('1.'), 1);
assert.ok(Number.isNaN(C.parseNum('')));

// ---- Refusals name the field and the limit.
assert.equal(failure({ pr: '' }),
  'Enter the reservoir pressure, the test rate and both flowing pressures as numbers.');
assert.equal(failure({ q: 'abc' }),
  'Enter the reservoir pressure, the test rate and both flowing pressures as numbers.');
assert.equal(failure({ target: '' }),
  'Enter the reservoir pressure, the test rate and both flowing pressures as numbers.');
assert.equal(failure({ pr: '9' }), 'Keep the reservoir pressure between 10 and 30,000 psi.');
assert.equal(failure({ pr: '30001' }), 'Keep the reservoir pressure between 10 and 30,000 psi.');
assert.equal(failure({ unit: 'metric', pr: '0.5', pwf: '0.1', target: '0' }),
  'Keep the reservoir pressure between 0.7 and 2,000 bar.');
assert.equal(failure({ q: '0' }), 'Keep the test rate between 0.1 and 2,000,000 bbl/d.');
assert.equal(failure({ q: '-5' }), 'Keep the test rate between 0.1 and 2,000,000 bbl/d.');
assert.equal(failure({ q: '2500000' }), 'Keep the test rate between 0.1 and 2,000,000 bbl/d.');
assert.equal(failure({ unit: 'metric', pr: '200', q: '0.01', pwf: '160' }),
  'Keep the test rate between 0.02 and 320,000 m\u00b3/d.');
assert.equal(failure({ pwf: '-1' }), 'The test flowing pressure cannot be negative.');
assert.equal(failure({ pwf: '2500' }), 'The test flowing pressure must be below the reservoir pressure.');
assert.equal(failure({ pwf: '3000' }), 'The test flowing pressure must be below the reservoir pressure.');
assert.equal(failure({ pwf: '2475' }),
  'Keep the test flowing pressure at least 1% of the reservoir pressure below shut-in; a smaller drawdown cannot define the curve.');
assert.equal(failure({ target: '-1' }), 'The target flowing pressure cannot be negative.');
assert.equal(failure({ target: '2600' }),
  'The target flowing pressure must be at or below the reservoir pressure.');
assert.equal(failure({ unit: 'metric', pr: '100', pwf: '60', target: '120' }),
  'The target flowing pressure must be at or below the reservoir pressure.');

// ---- Catalog record: counts, metadata and case mix.
assert.equal(catalog.tools.length, 2848, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2587, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Oil, Gas & Marine Engineering').length, 70,
  'Oil, Gas & Marine Engineering count');
assert.equal(record.category, 'Oil, Gas & Marine Engineering');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'moderate');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.method.length > 600, 'method documents the model and its limits');
assert.ok(record.guidance.length > 200, 'guidance says what the result does not decide');
assert.equal(record.sources.length, 1, 'one published source');
assert.ok(record.sources[0].title.length > 30, 'source title is descriptive');
assert.match(record.sources[0].url, /^https:\/\/pmc\.ncbi\.nlm\.nih\.gov\/articles\/PMC10328846\/$/);
assert.equal(record.tags.length, new Set(record.tags).size, 'tags are internally unique');
assert.equal(record.aliases.length, new Set(record.aliases).size, 'aliases are internally unique');
assert.ok(record.tags.includes('inflow-performance'));
assert.ok(record.aliases.includes('Vogel IPR Calculator'));

const kinds = record.testCases.reduce((acc, item) => {
  acc[item.kind] = (acc[item.kind] || 0) + 1;
  return acc;
}, {});
assert.deepEqual(kinds, { golden: 9, boundary: 9, validation: 13 });

for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const actual = C.calculate(testCase.input);
  for (const [key, want] of Object.entries(testCase.expected)) {
    if (typeof want === 'number') {
      near(actual[key], want, 1e-9, testCase.name + ' ' + key);
    } else {
      assert.equal(actual[key], want, testCase.name + ' ' + key);
    }
  }
}

// ---- The page keeps its single inline script, ARIA output and unit hooks.
assert.ok(html.includes('id="out" aria-live="polite"'), 'result region is announced');
assert.ok(html.includes('role="alert" aria-live="polite"'), 'error region is announced');
assert.ok(html.includes('role="status" aria-live="polite"'), 'warning region is announced');
assert.equal((html.match(/<script(?![^>]*src=)/g) || []).length, 1, 'one inline script');
assert.ok(html.includes('data-unit="pressure"'), 'pressure labels follow the unit select');
assert.ok(html.includes('data-unit="rate"'), 'rate labels follow the unit select');
assert.ok(html.includes('color:var(--on-accent,#fff)'), 'primary button uses the on-accent token');
assert.ok(!/https?:\/\//.test(html), 'no external request from the page');
assert.ok(!/<a [^>]*href="\/tools\//.test(html), 'no hand-written tool links');

console.log('vogel inflow performance calculator: ok');
