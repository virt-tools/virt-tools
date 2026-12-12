/* Theis well drawdown: the well function on both branches, the Cooper-Jacob
   gate, the published USGS W(u) table, independent quadrature values, every
   catalog case, the refusals and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'theis-drawdown-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* theis-core:start */');
const end = html.indexOf('/* theis-core:end */');
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + '/* theis-core:end */'.length);
assert.ok(!/document\.|window\.|localStorage|fetch\(|XMLHttpRequest/.test(core), 'the core stays free of DOM and network access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn TheisCore;\n})', { filename: 'theis-core.js' })();

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');

const base = { q: '500', t: '1000', s: '0.0001', r: '50', time: '1440' };
const run = (overrides) => C.calculate(Object.assign({}, base, overrides || {}));
const failure = (overrides) => {
  try { run(overrides); } catch (error) { return error.message; }
  return 'no error';
};
const near = (actual, expected, tolerance, label) => {
  assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)),
    (label || 'value') + ': ' + actual + ' is not within ' + tolerance + ' of ' + expected);
};

// ---- Default: 500 m3/day from a 1,000 m2/day aquifer, S = 1e-4, 50 m, one day.
const def = run();
near(def.u, 0.0000625, 1e-15, 'u');
near(def.wU, 9.103190835343836, 1e-14, 'W(u)');
near(def.drawdownM, 0.36220445483845287, 1e-14, 'drawdown');
near(def.cooperJacobM, 0.36227563772130034, 1e-14, 'Cooper-Jacob estimate');
near(def.deltaSPerLogCycle, 0.091616949859928465, 1e-15, 'slope per log cycle');
near(def.radiusOfInfluenceM, 4743.416490252569, 1e-15, 'radius of influence');
near(def.days, 1, 1e-15, 'days');
assert.equal(def.jacobApplies, true, 'u is below the Jacob limit');

// ---- The well function against the published W(u) table in USGS WSP 2220
// (Basic Ground-Water Hydrology, p. 35), printed there to two decimals.
const published = [[0.1, 1.82], [1, 0.219], [0.01, 4.04], [0.001, 6.33],
  [0.0001, 8.63], [0.00001, 10.94], [0.000001, 13.24], [0.0000001, 15.54], [0.00000001, 17.84]];
for (const [u, w] of published) {
  assert.ok(Math.abs(C.wellFunction(u) - w) <= 0.005, 'published W(' + u + ') = ' + w);
}

// ---- Continued-fraction branch (u > 1) against independent composite Simpson
// quadrature of E1(x) = integral of exp(-t)/t from x to infinity.
const quadrature = [
  [1.5, 0.1000195824066088],
  [2, 0.04890051070804835],
  [3, 0.01304838109419362],
  [5, 0.001148295591274912],
  [10, 4.156968929684528e-06],
  [20, 9.8355252906473e-11]
];
for (const [u, w] of quadrature) {
  near(C.wellFunction(u), w, 2e-12, 'quadrature W(' + u + ')');
}

// ---- The two branches meet at u = 1 without a step.
near(C.wellFunction(1), 0.21938393439552029, 1e-14, 'W(1)');
const left = C.wellFunction(1 - 1e-9);
const right = C.wellFunction(1 + 1e-9);
assert.ok(Math.abs(left - right) < 5e-9, 'the series and the continued fraction agree at u = 1');
assert.ok(C.wellFunction(1e-10) > C.wellFunction(1e-9), 'W decreases as u grows');
assert.ok(C.wellFunction(0.5) > C.wellFunction(0.6), 'W decreases in the series branch');
assert.equal(C.wellFunction(800), 0, 'W underflows above u = 700');

// ---- Cooper-Jacob gate at u = 0.05 exactly, and just above it.
const limit = run({ q: '500', t: '10', s: '0.125', r: '4' });
near(limit.u, 0.05, 1e-15, 'u at the limit');
assert.equal(limit.jacobApplies, true, 'u = 0.05 keeps the straight-line estimate');
near(limit.cooperJacobM, 9.630338794419906, 1e-14, 'Cooper-Jacob at the limit');
const above = run({ q: '500', t: '10', s: '0.1255', r: '4' });
near(above.u, 0.0502, 1e-15, 'u just above the limit');
assert.equal(above.jacobApplies, false, 'u above 0.05 drops the straight-line estimate');
assert.equal(above.cooperJacobM, null, 'no Cooper-Jacob value above the limit');

// ---- Branch switch at u = 1 and the underflow at large u.
const one = run({ q: '500', t: '4', s: '0.25', r: '8' });
near(one.u, 1, 1e-15, 'u = 1');
near(one.wU, 0.21938393439552029, 1e-14, 'W(1) from the page');
near(one.drawdownM, 2.1822523496246955, 1e-14, 'drawdown at u = 1');
const far = run({ q: '500', t: '100', s: '0.1', r: '10000' });
near(far.u, 25000, 1e-12, 'large u');
assert.equal(far.wU, 0, 'W underflows to zero in the far field');
assert.equal(far.drawdownM, 0, 'no drawdown is reported where W underflows');

// ---- Jacob onset time, radius of influence and the slope formula.
near(def.jacobFromMinutes, (50 * 50 * 0.0001 / (0.2 * 1000)) * 1440, 1e-14, 'Jacob onset time');
near(def.radiusOfInfluenceM, Math.sqrt(2.25 * 1000 * 1 / 0.0001), 1e-15, 'radius of influence formula');
near(def.deltaSPerLogCycle, Math.LN10 * 500 / (4 * Math.PI * 1000), 1e-15, 'slope formula');

// ---- Behaviour: drawdown grows with rate and time, shrinks with distance.
const closer = run({ r: '25' });
const farther = run({ r: '100' });
assert.ok(closer.drawdownM > def.drawdownM && def.drawdownM > farther.drawdownM, 'drawdown falls with distance');
const longer = run({ time: '2880' });
assert.ok(longer.drawdownM > def.drawdownM, 'drawdown grows with time');
const faster = run({ q: '1000' });
near(faster.drawdownM, def.drawdownM * 2, 1e-13, 'drawdown scales with the pumping rate');
const thicker = run({ t: '2000' });
assert.ok(thicker.drawdownM < def.drawdownM, 'drawdown falls with transmissivity');

// ---- Numeric input forms.
assert.equal(run({ q: ' 500 ' }).q, 500);
assert.equal(run({ q: '+500' }).q, 500);
assert.equal(run({ s: '1e-4' }).s, 0.0001);
assert.equal(run({ time: '1440.' }).minutes, 1440);

// ---- Refusals name the field.
assert.equal(failure({ q: '' }), 'Pumping rate is empty; enter a positive number of cubic metres per day.');
assert.equal(failure({ q: 'five hundred' }), 'Pumping rate must be a number such as 500 or 2.5e2, not "five hundred".');
assert.equal(failure({ q: '0' }), 'Pumping rate must be greater than zero.');
assert.equal(failure({ q: '-500' }), 'Pumping rate must be greater than zero.');
assert.equal(failure({ t: 'abc' }), 'Transmissivity must be a number such as 1000 or 1e3, not "abc".');
assert.equal(failure({ t: '0' }), 'Transmissivity must be greater than zero.');
assert.equal(failure({ s: '0' }), 'Storativity must be greater than zero and at most 1.');
assert.equal(failure({ s: '1.5' }), 'Storativity must be greater than zero and at most 1.');
assert.equal(failure({ r: '0' }), 'Distance must be greater than zero.');
assert.equal(failure({ time: '' }), 'Pumping time is empty; enter a positive number of minutes.');
assert.equal(failure({ time: '-60' }), 'Pumping time must be greater than zero.');
assert.equal(failure({ q: '500', t: '1', s: '1', r: '100000', time: '1' }),
  'These values put u outside the range the well function can represent; check the units of time, transmissivity and storativity.');

// ---- Catalog record: counts, metadata, uniqueness and every case.
assert.equal(catalog.tools.length, 2910, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2648, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Civil & Geotechnical Engineering').length, 73,
  'Civil & Geotechnical Engineering count');
assert.equal(record.category, 'Civil & Geotechnical Engineering');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'moderate');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.method.length > 600, 'method documents the model and limits');
assert.ok(record.method.includes('continued fraction'), 'method documents how W(u) is evaluated');
assert.equal(record.sources.length, 2, 'two published sources');
assert.ok(/^https:\/\/pubs\.usgs\.gov\/wsp\/2220\/report\.pdf$/.test(record.sources[0].url), 'first source is USGS WSP 2220');
assert.ok(/^https:\/\/dlmf\.nist\.gov\//.test(record.sources[1].url), 'second source is the NIST DLMF');
for (const source of record.sources) assert.ok(source.title.length > 40, 'source titles are specific');
assert.equal(record.tags.length, new Set(record.tags).size, 'tags are internally unique');
assert.equal(record.aliases.length, new Set(record.aliases).size, 'aliases are internally unique');
const taken = new Set();
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  taken.add(tool.slug);
  taken.add(tool.name.toLowerCase());
  for (const alias of tool.aliases || []) taken.add(alias.toLowerCase());
}
for (const alias of record.aliases) assert.ok(!taken.has(alias.toLowerCase()), 'alias is free: ' + alias);
assert.ok(!taken.has(record.name.toLowerCase()), 'name is free');

const kinds = record.testCases.reduce((acc, item) => {
  acc[item.kind] = (acc[item.kind] || 0) + 1;
  return acc;
}, {});
assert.deepEqual(kinds, { golden: 12, boundary: 7, validation: 11 });

for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expected.error, testCase.name);
    continue;
  }
  const actual = C.calculate(testCase.input);
  for (const [key, want] of Object.entries(testCase.expected)) {
    if (want === null) {
      assert.equal(actual[key], null, testCase.name + ' ' + key);
    } else if (typeof want === 'number') {
      // Catalog expectations are published at six significant figures.
      const text = String(want);
      const decimals = text.includes('e-') ? Number(text.split('e-')[1]) : (text.split('.')[1] || '').length;
      const tolerance = 0.5 * Math.pow(10, -decimals) + 1e-9 * Math.abs(want);
      assert.ok(Math.abs(actual[key] - want) <= tolerance,
        testCase.name + ' ' + key + ': ' + actual[key] + ' != ' + want);
    } else {
      assert.equal(actual[key], want, testCase.name + ' ' + key);
    }
  }
}

// ---- Page contract.
assert.equal((html.match(/<script(?![^>]*src=)/g) || []).length, 1, 'one inline script');
assert.ok(html.includes('id="out" hidden aria-live="polite"'), 'result region is announced');
assert.ok(html.includes('role="alert" aria-live="polite"'), 'error region is announced');
assert.ok(!/https?:\/\//.test(html), 'the page makes no external request');
assert.ok(!/<a [^>]*href="\/tools\//.test(html), 'no hand-written tool links');
assert.ok(html.includes('min-height:44px'), 'actions meet the touch target size');
assert.ok(html.includes('aria-describedby="units-hint"'), 'units are described for each field');
assert.ok((html.match(/<label for=/g) || []).length >= 5, 'every input has a label');
assert.ok(/@media \(max-width:640px\)/.test(html), 'the grid collapses on small screens');

console.log('theis drawdown calculator: ok');
