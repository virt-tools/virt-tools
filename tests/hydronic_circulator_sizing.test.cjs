/* Hydronic circulator sizing: the fixture comes from a separate Python oracle
   built on the Hazen-Williams inch-gallon head-loss form and the 500 Btu/h per
   gpm-degree flow identity. The suite replays it, cross-checks the loss against
   the NFPA psi-per-foot arrangement, proves the flow and system-curve
   identities, and pins the page and catalog contracts. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'hydronic-circulator-sizing';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* circcore:start */';
const endMarker = '/* circcore:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = CirculatorCore;', sandbox);
const C = sandbox.module.exports;

const fixture = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/hydronic_circulator_sizing_vectors.json'), 'utf8'));
const near = (actual, expected, label, tolerance) => {
  const tol = tolerance === undefined ? 1e-9 : tolerance;
  assert.ok(Number.isFinite(actual), label + ': ' + actual + ' is not a finite number');
  assert.ok(Math.abs(actual - expected) <= tol * Math.max(1, Math.abs(expected)),
    label + ': ' + actual + ' is not within ' + tol + ' of ' + expected);
};
const run = (input) => C.size(input);
const failure = (input) => {
  try { C.size(input); } catch (error) { return error.message; }
  return null;
};
const compare = (actual, expected, label) => {
  for (const key of Object.keys(expected)) {
    if (typeof expected[key] === 'number') {
      near(actual[key], expected[key], label + ' ' + key);
    } else if (expected[key] !== null && typeof expected[key] === 'object') {
      compare(actual[key], expected[key], label + ' ' + key);
    } else {
      assert.equal(actual[key], expected[key], label + ' ' + key);
    }
  }
  assert.deepEqual(Object.keys(actual).sort(), Object.keys(expected).sort(), label + ' fields');
};

// ---- The published bores and roughness coefficients the page offers.
assert.equal(JSON.stringify(Object.keys(C.MATERIALS)), JSON.stringify(['copper', 'pex', 'steel']));
assert.equal(C.MATERIALS.copper.c, 130);
assert.equal(C.MATERIALS.pex.c, 140);
assert.equal(C.MATERIALS.steel.c, 120);
assert.equal(JSON.stringify(C.MATERIALS.copper.sizes.map((s) => s.id)), JSON.stringify([0.545, 0.785, 1.025, 1.265, 1.505, 1.985]));
assert.equal(JSON.stringify(C.MATERIALS.pex.sizes.map((s) => s.id)), JSON.stringify([0.475, 0.671, 0.862, 1.054]));
assert.equal(JSON.stringify(C.MATERIALS.steel.sizes.map((s) => s.id)), JSON.stringify([0.622, 0.824, 1.049, 1.38, 1.61, 2.067]));
assert.equal(JSON.stringify(C.SHARES), JSON.stringify([0.5, 0.75, 1, 1.25]));
assert.equal(JSON.stringify(C.LIMITS), JSON.stringify({ load: [1000, 2000000], drop: [5, 60], id: [0.25, 6], length: [1, 1000] }));

// ---- The fixture: golden, boundary and validation cases from the reference.
for (const item of fixture.cases) {
  if (item.expectedError) {
    assert.equal(failure(item.input), item.expectedError, '[' + item.name + '] expected "' + item.expectedError + '"');
  } else {
    compare(run(item.input), item.expected, '[' + item.name + ']');
  }
}
assert.equal(fixture.cases.filter((item) => item.kind === 'golden').length, 12, 'twelve golden cases');
assert.equal(fixture.cases.filter((item) => item.kind === 'boundary').length, 6, 'six boundary cases');
assert.equal(fixture.cases.filter((item) => item.kind === 'validation').length, 18, 'eighteen validation cases');

// ---- Identities: the flow is the load over 500 times the drop, the velocity
// is 0.4087 q / d^2, the head per 100 ft carries the 1.852 exponent, the loop
// head scales it by the equivalent length, and the curve bends with the flow.
const headForm = (flow, d, c) => 0.2083 * Math.pow(100 / c, 1.852) * Math.pow(flow, 1.852) / Math.pow(d, 4.8655);
const psiForm = (flow, d, c) => (4.52 * Math.pow(flow, 1.852) / (Math.pow(c, 1.852) * Math.pow(d, 4.8704))) / 0.433 * 100;
for (const material of ['copper', 'pex', 'steel']) {
  const spec = C.MATERIALS[material];
  for (const size of spec.sizes.map((s) => s.key)) {
    for (const [load, drop, length] of [[24000, 20, 100], [120000, 15, 240], [600000, 30, 400], [8000, 40, 60]]) {
      const out = run({ load: String(load), drop: String(drop), material, size, length: String(length) });
      const d = spec.sizes.find((s) => s.key === size).id;
      near(out.diameter, d, 'bore follows the nominal size');
      near(out.flow, load / (500 * drop), 'flow is load over 500 drop');
      near(out.velocity, 0.4087 * out.flow / (d * d), 'velocity is 0.4087 q over d squared');
      near(out.headPer100, headForm(out.flow, d, spec.c), 'friction follows the inch-gallon form');
      near(out.headPer100, psiForm(out.flow, d, spec.c), 'the NFPA psi-per-foot form agrees', 0.02);
      near(out.headFt, out.headPer100 * length / 100, 'loop head scales with the equivalent length');
      near(out.headPsi, out.headFt * 0.433, 'psi is feet times 0.433');
      assert.equal(out.curve.length, 4, 'four curve points');
      for (const point of out.curve) {
        near(point.flow, out.flow * point.share, 'curve flow scales with the share');
        near(point.head, out.headFt * Math.pow(point.share, 1.852), 'curve head bends with the 1.852 power');
      }
      const expected = out.headFt <= 12 ? 'low' : (out.headFt <= 25 ? 'medium' : 'high');
      assert.equal(out.pumpClass, expected, 'pump class follows the head thresholds');
      assert.equal(out.flags.airSeparation, out.velocity < 2, 'slow flow is flagged');
      assert.equal(out.flags.noisy, out.velocity > 4, 'fast flow is flagged');
      assert.equal(out.flags.highFriction, out.headPer100 > 4, 'high friction is flagged');
      assert.equal(out.flags.longHead, out.headFt > 35, 'a long head is flagged');
    }
  }
}

// ---- Halving the drop doubles the flow and raises the head by 2^1.852.
const drop20 = run({ load: '60000', drop: '20', material: 'copper', size: '3/4', length: '100' });
const drop10 = run({ load: '60000', drop: '10', material: 'copper', size: '3/4', length: '100' });
near(drop10.flow, drop20.flow * 2, 'halving the drop doubles the flow');
near(drop10.headFt, drop20.headFt * Math.pow(2, 1.852), 'twice the flow costs 2^1.852 the head', 1e-9);
near(drop10.velocity, drop20.velocity * 2, 'velocity doubles with the flow');

// ---- A larger bore carries the same flow slower and cheaper.
const small = run({ load: '48000', drop: '20', material: 'copper', size: '1/2', length: '120' });
const mid = run({ load: '48000', drop: '20', material: 'copper', size: '3/4', length: '120' });
const large = run({ load: '48000', drop: '20', material: 'copper', size: '1', length: '120' });
near(small.flow, mid.flow, 'the load fixes the flow, not the pipe');
assert.ok(small.velocity > mid.velocity && mid.velocity > large.velocity, 'a wider bore runs slower');
assert.ok(small.headFt > mid.headFt && mid.headFt > large.headFt, 'a wider bore costs less head');

// ---- A custom bore resolves like a nominal one.
const custom = run({ load: '48000', drop: '20', material: 'copper', size: 'custom', id: '0.785', length: '120' });
near(custom.headFt, mid.headFt, 'a 0.785 in custom bore matches 3/4 in copper');
assert.equal(custom.sizeKey, 'custom', 'the custom size is named as such');

// ---- The page contract: labelled fields, live result, no network.
assert.match(html, /<label class="f" for="load">/, 'the heat load has a label');
assert.match(html, /<label class="f" for="drop">/, 'the temperature drop has a label');
assert.match(html, /<label class="f" for="material">/, 'the material has a label');
assert.match(html, /<label class="f" for="size">/, 'the pipe size has a label');
assert.match(html, /<label class="f" for="id">/, 'the custom bore has a label');
assert.match(html, /<label class="f" for="length">/, 'the equivalent length has a label');
assert.match(html, /id="circ-out"[^>]*aria-live="polite"/, 'the result is announced');
assert.match(html, /role="alert"/, 'the error is announced');
assert.match(html, /id="reset"/, 'there is a reset');
assert.match(html, /inputmode="decimal"/, 'the fields ask for a decimal keyboard');
assert.match(html, /var\(--on-accent,#07111f\)/, 'the primary button uses the theme on-accent colour');
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|https?:\/\//.test(html.replace(/href="\/assets\//g, '')),
  'the page makes no request and stores nothing');

// ---- The catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'the catalog lists the tool');
assert.equal(record.name, 'Hydronic Circulator Sizing');
assert.equal(record.category, 'Home Systems');
assert.equal(record.subcategory, 'Planning');
assert.equal(record.icon, '🔄');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.tags.includes('hydronic') && record.tags.includes('circulator'), 'tags name the job');
assert.ok(record.aliases.includes('Circulator Pump Sizing'), 'aliases cover the search spelling');
assert.ok(record.aliases.length >= 6, 'aliases cover the search spellings');
assert.ok(record.method.length > 1500, 'method records the relations and the limits');
assert.ok(record.method.includes('0.2083') && record.method.includes('500') && record.method.includes('1.852'),
  'method states the flow and friction relations');
assert.equal(record.sources.length, 2, 'both friction references are cited');
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url)), 'sources are absolute https URLs');
assert.ok(record.sources.some((source) => /engineeringtoolbox\.com\/hazen-williams-water-d_797\.html/.test(source.url)),
  'the inch-gallon form is cited');
assert.ok(record.sources.some((source) => /wikipedia\.org\/wiki\/Hazen/.test(source.url)),
  'the psi-per-foot arrangement is cited');
assert.ok(!/\bbearer\b/i.test(JSON.stringify(record)), 'no feedback identifiers');

assert.equal(catalog.tools.length, 2893, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2632, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Home Systems').length, 73, 'Home Systems count');

// ---- Every catalog case replays through the same core the page uses.
for (const item of record.testCases) {
  if (item.expectedError) {
    assert.equal(failure(item.input), item.expectedError, '[' + item.name + '] expected "' + item.expectedError + '"');
  } else {
    compare(run(item.input), item.expected, '[' + item.name + ']');
  }
}
assert.equal(record.testCases.length, 36, 'the catalog carries the golden, boundary and validation cases');

// ---- The page refuses the ends of the range by name rather than sizing with them.
assert.equal(failure({ load: '48000', drop: '4', material: 'copper', size: '3/4', length: '100' }),
  'The temperature drop must be between 5 and 60 °F.');
assert.equal(failure({ load: '48000', drop: '20', material: 'pex', size: '2', length: '100' }),
  'Choose a nominal pipe size or a custom inside diameter.');
console.log('hydronic circulator sizing: ok');
