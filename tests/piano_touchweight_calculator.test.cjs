/* Piano touchweight: balance weight and friction weight from the two readings,
   the published medium pairings, both band edges, the target arithmetic, the
   refusals, every catalog case and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'piano-touchweight-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* piano-touch-core:start */');
const end = html.indexOf('/* piano-touch-core:end */');
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + '/* piano-touch-core:end */'.length);
assert.ok(!/document\.|window\.|localStorage|fetch\(|XMLHttpRequest/.test(core), 'the core stays free of DOM and network access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn PianoTouchCore;\n})', { filename: 'piano-touch-core.js' })();

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');

const base = { down: '50', up: '26', targetBalance: '38', targetFriction: '12' };
const run = (overrides) => C.calculate(Object.assign({}, base, overrides || {}));
const failure = (overrides) => {
  try { run(overrides); } catch (error) { return error.message; }
  return 'no error';
};
const near = (actual, expected, tolerance, label) => {
  assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)),
    (label || 'value') + ': ' + actual + ' is not within ' + tolerance + ' of ' + expected);
};

// ---- The reference pairing: 50 g down and 26 g up is a medium 38 g balance
// weight and 12 g friction weight, which is what Stanwood's articles state.
const def = run();
near(def.balanceWeight, 38, 1e-15, 'balance weight');
near(def.frictionWeight, 12, 1e-15, 'friction weight');
near(def.targetDown, 50, 1e-15, 'target down weight');
near(def.targetUp, 26, 1e-15, 'target up weight');
assert.equal(def.frontWeightChange, 0, 'the reference needs no front weight change');
assert.equal(def.balanceBand, 'medium');
assert.equal(def.frictionBand, 'medium');

// ---- Published pairings: the bass end reads 50 g down against 20 g up (15 g
// of friction), the treble 46 g against 24 g (11 g), both on a 35 g balance.
const bass = run({ up: '20' });
near(bass.balanceWeight, 35, 1e-15, 'bass balance weight');
near(bass.frictionWeight, 15, 1e-15, 'bass friction weight');
assert.equal(bass.frictionBand, 'high');
const treble = run({ down: '46', up: '24' });
near(treble.balanceWeight, 35, 1e-15, 'treble balance weight');
near(treble.frictionWeight, 11, 1e-15, 'treble friction weight');
assert.equal(treble.frictionBand, 'medium');

// ---- The balance weight is the mean and the friction the half-difference for
// a sweep of readings, checked against the definition rather than the page.
for (const [d, u] of [[40, 18], [56, 20], [62, 30], [51.5, 24.5], [46, 32], [44.2, 21.9]]) {
  const out = run({ down: String(d), up: String(u) });
  near(out.balanceWeight, (d + u) / 2, 1e-15, 'mean of ' + d + ' and ' + u);
  near(out.frictionWeight, (d - u) / 2, 1e-15, 'half-difference of ' + d + ' and ' + u);
  near(out.balanceWeight + out.frictionWeight, d, 1e-15, 'down weight reconstructs');
  near(out.balanceWeight - out.frictionWeight, u, 1e-15, 'up weight reconstructs');
}

// ---- Band edges: 33 and 43 g are inside the balance band, 10 and 14 g inside
// the friction band; one tenth outside each edge is not.
assert.equal(run({ down: '40', up: '26' }).balanceBand, 'medium', '33 g is medium');
assert.equal(run({ down: '50', up: '36' }).balanceBand, 'medium', '43 g is medium');
assert.equal(run({ down: '40', up: '25.8' }).balanceBand, 'low', '32.9 g is low');
assert.equal(run({ down: '50', up: '36.2' }).balanceBand, 'high', '43.1 g is high');
assert.equal(run({ down: '48', up: '28' }).frictionBand, 'medium', '10 g is medium');
assert.equal(run({ down: '52', up: '24' }).frictionBand, 'medium', '14 g is medium');
assert.equal(run({ down: '52.2', up: '24' }).frictionBand, 'high', '14.1 g is high');
assert.equal(run({ down: '48', up: '28.2' }).frictionBand, 'low', '9.9 g is low');
assert.equal(run({ down: '200', up: '0' }).balanceBand, 'high', 'the 200 g guard admits its edge');

// ---- Target arithmetic: the front weight change moves the balance weight and
// the target readings come back out of the same two numbers.
const light = run({ down: '52', up: '24', targetBalance: '36', targetFriction: '10' });
near(light.frontWeightChange, -2, 1e-15, 'front weight change');
near(light.targetDown, 46, 1e-15, 'target down');
near(light.targetUp, 26, 1e-15, 'target up');
near(light.balanceWeight, 38, 1e-15, 'measured balance weight');
const heavy = run({ down: '62', up: '30' });
near(heavy.frontWeightChange, -8, 1e-15, 'heavy key front weight change');
near(heavy.targetDown, 50, 1e-15, 'heavy key target down');
assert.equal(heavy.balanceBand, 'high');

// ---- A zero friction target is allowed and puts both readings on the balance.
const frictionless = run({ targetFriction: '0', targetBalance: '40' });
near(frictionless.targetDown, 40, 1e-15, 'no-friction target down');
near(frictionless.targetUp, 40, 1e-15, 'no-friction target up');
assert.equal(frictionless.frontWeightChange, 2, 'the target still moves the front weight');

// ---- Numeric input forms.
assert.equal(run({ down: ' 50 ' }).downWeight, 50);
assert.equal(run({ down: '+50' }).downWeight, 50);
assert.equal(run({ down: '5e1' }).downWeight, 50);
assert.equal(run({ up: '26.' }).upWeight, 26);
assert.equal(run({ down: '47.5' }).downWeight, 47.5);

// ---- Refusals name the field and the message matches the catalog.
assert.equal(failure({ down: '' }), 'Down weight is empty; enter the grams that just make the key sink.');
assert.equal(failure({ down: 'fifty' }), 'Down weight must be a number such as 50 or 47.5, not "fifty".');
assert.equal(failure({ down: '0' }), 'Down weight must be greater than zero.');
assert.equal(failure({ down: '250' }), 'Down weight must be at most 200 g; a heavier reading is not a piano touchweight.');
assert.equal(failure({ up: '' }), 'Up weight is empty; enter 0 or the grams the key still lifts.');
assert.equal(failure({ up: 'many' }), 'Up weight must be a number such as 26 or 21.5, not "many".');
assert.equal(failure({ up: '-5' }), 'Up weight cannot be negative.');
assert.equal(failure({ up: '250' }), 'Up weight must be at most 200 g; a heavier reading is not a piano touchweight.');
assert.equal(failure({ up: '50' }), 'Down weight must be greater than up weight; check whether the two readings are swapped.');
assert.equal(failure({ targetBalance: '' }), 'Target balance weight is empty; enter a positive number of grams.');
assert.equal(failure({ targetBalance: 'abc' }), 'Target balance weight must be a number such as 38, not "abc".');
assert.equal(failure({ targetBalance: '0' }), 'Target balance weight must be greater than zero.');
assert.equal(failure({ targetBalance: '250' }), 'Target balance weight must be at most 200 g.');
assert.equal(failure({ targetFriction: '' }), 'Target friction weight is empty; enter zero or a positive number of grams.');
assert.equal(failure({ targetFriction: 'x' }), 'Target friction weight must be a number such as 12, not "x".');
assert.equal(failure({ targetFriction: '-1' }), 'Target friction weight cannot be negative.');
assert.equal(failure({ targetFriction: '38' }), 'Target friction weight must be smaller than the target balance weight, otherwise the target up weight would be negative.');

// ---- The refusal marks the field it came from.
try { run({ up: '' }); } catch (error) { assert.equal(error.field, 'up'); }
try { run({ targetFriction: '99' }); } catch (error) { assert.equal(error.field, 'target-friction'); }

// ---- Catalog record: counts, metadata, uniqueness and every case.
assert.equal(catalog.tools.length, 2905, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2643, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Music').length, 73, 'Music count');
assert.equal(record.category, 'Music');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.method.length > 600, 'method documents the model and limits');
assert.ok(record.method.includes('(D + U) / 2') && record.method.includes('(D - U) / 2'), 'method states both formulas');
assert.equal(record.sources.length, 2, 'two published sources');
assert.ok(/^http:\/\/stanwoodpiano\.com\/PTJ-2023-10-Snap-Part2\.pdf$/.test(record.sources[0].url), 'first source is the 2023 PTJ article');
assert.ok(/^http:\/\/stanwoodpiano\.com\/EuroPianoJournal-2023-1-SNAP\.pdf$/.test(record.sources[1].url), 'second source is the Euro Piano Journal article');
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
assert.deepEqual(kinds, { golden: 10, boundary: 8, validation: 18 });

for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expected.error, testCase.name);
    continue;
  }
  const actual = C.calculate(testCase.input);
  for (const [key, want] of Object.entries(testCase.expected)) {
    if (typeof want === 'number') {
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
assert.ok(html.includes('aria-describedby="measure-hint"'), 'the measurement point is described');
assert.ok((html.match(/<label for=/g) || []).length >= 4, 'every input has a label');
assert.ok(/@media \(max-width:640px\)/.test(html), 'the grid collapses on small screens');

console.log('piano touchweight calculator: ok');
