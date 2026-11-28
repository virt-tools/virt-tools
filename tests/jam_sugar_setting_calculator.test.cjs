/* Jam sugar & setting calculator: pin the sugar mass balance against an
   independent model, replay the catalog cases, and check the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'jam-sugar-setting-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* jam-core:start */');
const end = html.indexOf('/* jam-core:end */');
assert.ok(start > -1 && end > start, 'core markers missing');
const coreText = html.slice(start, html.indexOf('*/', end) + 2);
vm.runInThisContext(coreText + '\n;globalThis.__jamCore = JamCore;');
const J = globalThis.__jamCore;

// ---- Independent model: sugar in the finished jam is B * (W + S), so
// S = W (B - s) / (1 - B); checking forwards gives (W s + S) / (W + S).
const sugarFor = (fruit, fruitPct, targetPct) => fruit * (targetPct - fruitPct) / (100 - targetPct);
const solidsOf = (fruit, fruitPct, sugar) => (fruit * fruitPct / 100 + sugar) / (fruit + sugar) * 100;
const run = (input) => J.calculate(input);
const failure = (input) => {
  try { run(input); return null; } catch (error) { return error.message; }
};

// ---- The default batch: 1 kg at 8% sugar to 65% is 1,629 g of sugar.
const base = run({ mode: 'plan', fruit: '1000', fruitSugar: '8', target: '65', boil: '100' });
assert.ok(Math.abs(base.addedSugar - sugarFor(1000, 8, 65)) < 0.05, 'sugar follows the mass balance');
assert.equal(base.addedText, '1,629 g');
assert.equal(base.primaryText, '1,629 g');
assert.equal(base.batchText, '2,629 g');
assert.equal(base.solidsText, '65.0%');
assert.equal(base.ratioText, '1.63 : 1');
assert.equal(base.equation, '1,000 g fruit at 8% sugar + 1,629 g sugar = 65.0% of 2,629 g');
assert.equal(base.verdict, 'planned');
assert.equal(base.secondaryText, '1.63 : 1 sugar to fruit · 2,629 g batch');

// ---- The set point is the local boiling point plus the 8 °F (4.5 °C) offset.
assert.ok(Math.abs(base.setPointC - 104.5) < 1e-9, 'sea-level set point');
assert.equal(base.setPointText, '104.5 °C');
assert.equal(base.setPointFText, '220.1 °F');
const altitude = run({ mode: 'plan', fruit: '2000', fruitSugar: '8', target: '65', boil: '96.5' });
assert.ok(Math.abs(altitude.setPointC - 101) < 1e-9, 'set point follows the boiling point');
assert.equal(altitude.setPointText, '101.0 °C');
assert.ok(Math.abs(altitude.setPointF - (101 * 9 / 5 + 32)) < 1e-9, 'Fahrenheit conversion');
assert.equal(altitude.addedText, '3,257 g');

// ---- Planning and checking are the same balance in both directions.
for (const fruit of [10, 37, 250, 1000, 2750, 12000, 50000]) {
  for (const fruitPct of [0, 4.5, 8, 13, 21.75, 30]) {
    for (const targetPct of [55, 60, 63.5, 65, 68, 70, 74.25, 75]) {
      if (targetPct <= fruitPct) continue;
      const planned = run({ mode: 'plan', fruit: String(fruit), fruitSugar: String(fruitPct), target: String(targetPct), boil: '100' });
      assert.ok(Math.abs(planned.addedSugar - sugarFor(fruit, fruitPct, targetPct)) < 0.06,
        `planned sugar ${fruit} g at ${fruitPct}% to ${targetPct}%`);
      assert.ok(Math.abs(planned.solids - targetPct) < 1e-9, `planned batch lands on the target ${fruit} g ${fruitPct}% ${targetPct}%`);
      const checked = run({ mode: 'check', fruit: String(fruit), fruitSugar: String(fruitPct), added: String(planned.addedSugar), boil: '100' });
      // The sugar is displayed to 0.1 g, which is coarse only for a 10 g batch.
      assert.ok(Math.abs(checked.solids - targetPct) < 0.15, `round trip ${fruit} g ${fruitPct}% ${targetPct}%`);
      assert.ok(Math.abs(checked.solids - solidsOf(fruit, fruitPct, planned.addedSugar)) < 0.005, 'checked solids follow the definition');
      assert.equal(checked.mode, 'check');
    }
  }
}

// ---- The gel bands follow the published limits: <63, 63-65, 65-68, 68-70, >70.
const band = (added) => run({ mode: 'check', fruit: '1000', fruitSugar: '8', added: String(added), boil: '100' });
assert.equal(band(1000).verdict, 'below');    // 54.0%
assert.equal(band(1486).verdict, 'below');    // 62.99%
assert.equal(band(1487).verdict, 'weak');     // 63.01%
assert.equal(band(1628).verdict, 'weak');     // 64.97%
assert.equal(band(1629).verdict, 'optimum');  // 65.00%
assert.equal(band(1875).verdict, 'optimum');  // 68.00%
assert.equal(band(1876).verdict, 'firm');     // 68.01%
assert.equal(band(2066).verdict, 'firm');     // 69.99%
assert.equal(band(2067).verdict, 'hard');     // 70.01%
assert.equal(band(2500).verdict, 'hard');     // 73.7%
assert.equal(band(0).solidsText, '8.0%');

// ---- Limits and refusals.
assert.equal(failure({ mode: 'plan', fruit: '0', fruitSugar: '8', target: '65', boil: '100' }),
  'Enter a fruit weight between 10 g and 50,000 g.');
assert.equal(failure({ mode: 'plan', fruit: '50001', fruitSugar: '8', target: '65', boil: '100' }),
  'Enter a fruit weight between 10 g and 50,000 g.');
assert.equal(failure({ mode: 'plan', fruit: '1000', fruitSugar: '-1', target: '65', boil: '100' }),
  "Enter the fruit's own sugar between 0% and 30%.");
assert.equal(failure({ mode: 'plan', fruit: '1000', fruitSugar: '31', target: '65', boil: '100' }),
  "Enter the fruit's own sugar between 0% and 30%.");
assert.equal(failure({ mode: 'plan', fruit: '1000', fruitSugar: '8', target: '54.9', boil: '100' }),
  'Enter a target between 55% and 75% soluble solids.');
assert.equal(failure({ mode: 'plan', fruit: '1000', fruitSugar: '8', target: '80', boil: '100' }),
  'Enter a target between 55% and 75% soluble solids.');
assert.equal(failure({ mode: 'check', fruit: '1000', fruitSugar: '8', added: '-5', boil: '100' }),
  'Enter added sugar between 0 g and 150,000 g.');
assert.equal(failure({ mode: 'check', fruit: '1000', fruitSugar: '8', added: '150001', boil: '100' }),
  'Enter added sugar between 0 g and 150,000 g.');
assert.equal(run({ mode: 'check', fruit: '1000', fruitSugar: '8', added: '150000', boil: '100' }).mode, 'check');
assert.equal(failure({ mode: 'plan', fruit: '1000', fruitSugar: '8', target: '65', boil: '79' }),
  'Enter a water boiling point between 80 °C and 100 °C.');
assert.equal(failure({ mode: 'plan', fruit: '1000', fruitSugar: '8', target: '65', boil: '101' }),
  'Enter a water boiling point between 80 °C and 100 °C.');
assert.equal(failure({ mode: 'plan', fruit: '', fruitSugar: '8', target: '65', boil: '100' }),
  'Enter the weight of prepared fruit.');
assert.equal(failure({ mode: 'plan', fruit: '1e3', fruitSugar: '8', target: '65', boil: '100' }),
  'Enter a fruit weight between 10 g and 50,000 g.');
assert.equal(failure({ mode: 'plan', fruit: '1000', fruitSugar: '8.125', target: '65', boil: '100' }),
  "Enter the fruit's own sugar between 0% and 30%.");
assert.equal(failure({ mode: 'jam', fruit: '1000', fruitSugar: '8', target: '65', boil: '100' }),
  'Choose whether to plan a batch or check a recipe.');

// ---- Warnings: low boiling point, hard targets, weak recipes.
assert.ok(base.warnings.length === 0, 'the default batch needs no warning');
assert.ok(run({ mode: 'plan', fruit: '1000', fruitSugar: '8', target: '65', boil: '90' }).warnings.some((w) => w.includes('sea level')));
assert.ok(run({ mode: 'plan', fruit: '1000', fruitSugar: '8', target: '72', boil: '100' }).warnings.some((w) => w.includes('70%')));
assert.ok(band(1000).warnings.some((w) => w.includes('too little sugar')));
assert.ok(band(2500).warnings.some((w) => w.includes('crystallise')));

// ---- Every catalog case still matches the page.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record present');
assert.equal(record.category, 'Food');
assert.equal(record.listed, true);
for (const testCase of record.testCases) {
  if (testCase.expectedError) {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
  } else {
    const result = run(testCase.input);
    for (const [key, expected] of Object.entries(testCase.expected)) {
      if (typeof expected === 'number') {
        assert.ok(Math.abs(result[key] - expected) <= Math.abs(expected) * 1e-9 + 1e-9, `${testCase.name}: ${key}`);
      } else {
        assert.equal(result[key], expected, `${testCase.name}: ${key}`);
      }
    }
  }
}

// ---- Page contract: shared assets, labelled controls, explicit button types.
assert.equal((html.match(/<h1\b/g) || []).length, 1, 'one page heading');
assert.ok(html.includes('/assets/style.css'), 'shared stylesheet');
assert.ok(html.includes('/assets/app.js'), 'shared shell');
assert.ok(html.includes('<div id="site-header"></div>'), 'shared header mount');
assert.ok(!/https?:\/\//.test(html.replace(/<meta name="description"[^>]*>/, '')), 'no network references on the page');
for (const id of ['in-mode', 'in-fruit', 'in-sugar', 'in-target', 'in-added', 'in-boil', 'out', 'err', 'warn']) {
  assert.ok(html.includes(`id="${id}"`), `control ${id}`);
}
for (const match of html.match(/<button\b[^>]*>/g) || []) {
  assert.ok(/type="(?:button|submit|reset)"/.test(match), `button type: ${match}`);
}
for (const match of html.match(/<(?:input|select)\b[^>]*>/g) || []) {
  const id = (match.match(/id="([^"]+)"/) || [])[1];
  assert.ok(id && html.includes(`for="${id}"`), `label for ${id}`);
}
assert.ok(html.includes('els.mode.addEventListener("change", function(){ syncFields(); run(); })'),
  'the mode switch re-syncs which fields are visible');

console.log('jam-sugar-setting-calculator: model, round trips, bands, refusals, catalog cases and page contract OK');
