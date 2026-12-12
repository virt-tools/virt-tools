/* Regression checks for the shellac cut core and page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const slug = 'shellac-cut-calculator';
const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* shellac-cut-core:start */');
const end = html.indexOf('/* shellac-cut-core:end */');
assert.ok(start > -1 && end > start, 'shellac core markers missing');
const core = html.slice(start, end + '/* shellac-cut-core:end */'.length);

// The core must stay free of DOM access.
assert.ok(!/document\.|window\.|localStorage|fetch\(/.test(core), 'the core stays free of DOM and network access');

const C = vm.runInThisContext('(function(){\n' + core + '\nreturn ShellacCutCore;\n})')();
const near = (actual, expected, label) => {
  assert.ok(Math.abs(actual - expected) <= 1e-9, `${label}: expected ${expected}, got ${actual}`);
};

// ---- Exact constants and the published definition.
near(C.LB_G, 453.59237, 'one pound in grams');
near(C.GAL_ML, 3785.411784, 'one US gallon in millilitres');
near(C.OZ_G, 28.349523125, 'one ounce in grams');
near(C.gramsPerLitre(1), 119.82642731689664, 'a one-pound cut is about 120 g/L');
assert.equal(C.round(C.gramsPerLitre(1), 2), 119.83);

// ---- Catalog record and its cases.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(catalog.tools.length, 2906, 'catalog total');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2644, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Crafts & Hobbies').length, 74, 'Crafts & Hobbies count');
assert.equal(record.name, 'Shellac Cut Calculator');
assert.equal(record.category, 'Crafts & Hobbies');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.sources.length, 2, 'two citations');
for (const source of record.sources) {
  assert.ok(/^https:\/\//.test(source.url), 'citation URL is absolute');
}
assert.ok(/Shellac/.test(record.sources[0].title), 'first citation names the material');
assert.ok(/Pound Cut/.test(record.sources[1].title), 'second citation names the chart');
assert.equal(record.testCases.length, 20, '20 catalog cases');
assert.equal(record.testCases.filter((entry) => entry.kind === 'golden').length, 8, '8 golden cases');
assert.equal(record.testCases.filter((entry) => entry.kind === 'boundary').length, 4, '4 boundary cases');
assert.equal(record.testCases.filter((entry) => entry.kind === 'validation').length, 8, '8 validation cases');

let replayed = 0;
for (const testCase of record.testCases) {
  if (testCase.expected.error) {
    assert.throws(() => C.calculate(testCase.input),
      (error) => error.message === testCase.expected.error, 'refusal: ' + testCase.name);
    replayed += 1;
    continue;
  }
  const result = C.calculate(testCase.input);
  for (const key of Object.keys(testCase.expected)) {
    assert.equal(result[key], testCase.expected[key], testCase.name + ': ' + key);
  }
  replayed += 1;
}
assert.equal(replayed, 20, 'every catalog case replayed');

// ---- The published chart: dry ounces of flake per volume, every cell.
const FL_OZ_ML = 29.5735295625;
const chart = {
  1.5: [24, 12, 6, 3, 1.5],
  2: [32, 16, 8, 4, 2],
  2.5: [40, 20, 10, 5, 2.5],
  3: [48, 24, 12, 6, 3]
};
const volumes = [128, 64, 32, 16, 8].map((floz) => floz * FL_OZ_ML);
let chartCells = 0;
for (const cut of Object.keys(chart)) {
  chart[cut].forEach((ounces, index) => {
    const result = C.calculate({ mode: 'mix', cut: String(cut), ml: volumes[index] });
    assert.equal(result.flakesOunces, ounces, `chart ${cut} lb cut at ${volumes[index]} mL`);
    chartCells += 1;
  });
}
assert.equal(chartCells, 20, 'every chart cell checked');

// ---- Mix: one pound of flake in one gallon of alcohol is one pound.
const gallon = C.calculate({ mode: 'mix', cut: '1', ml: 3785.411784 });
near(gallon.flakesGrams, 453.6, 'a one-pound cut in a gallon weighs one pound');
assert.equal(gallon.flakesOunces, 16);

const close = (actual, expected, label) => {
  assert.ok(Math.abs(actual - expected) <= 0.11, `${label}: expected about ${expected}, got ${actual}`);
};

// Doubling the flake doubles the cut at the same volume.
const half = C.calculate({ mode: 'mix', cut: '0.5', ml: 400 });
const whole = C.calculate({ mode: 'mix', cut: '1', ml: 400 });
close(whole.flakesGrams, 2 * half.flakesGrams, 'flake weight is linear in the cut');

// ---- Thin: the flakes are unchanged, and the batch ends on the target cut.
const thinned = C.calculate({ mode: 'thin', currentCut: '3', targetCut: '1.5', currentMl: 473.176473 });
near(thinned.addMl, thinned.currentMl, 'halving the cut doubles the batch');
const thinAgain = C.calculate({ mode: 'mix', cut: '1.5', ml: thinned.totalMl });
close(thinAgain.flakesGrams, thinned.flakesGrams, 'thinning keeps the flake weight');
const mixedBatch = C.calculate({ mode: 'mix', cut: '3', ml: 473.176473 });
close(thinned.flakesGrams, mixedBatch.flakesGrams, 'the original batch holds the same flake');

// ---- Blend: symmetric, and bounded by the two cuts.
const forward = C.calculate({ mode: 'blend', cutA: '3', mlA: 946.352946, cutB: '1', mlB: 946.352946 });
const backward = C.calculate({ mode: 'blend', cutA: '1', mlA: 946.352946, cutB: '3', mlB: 946.352946 });
assert.equal(forward.cut, backward.cut, 'blending is symmetric');
near(forward.flakesGrams, backward.flakesGrams, 'blending is symmetric in flake weight');
near(forward.cut, 2, 'equal volumes of a three and a one give a two');
const lightBlend = C.calculate({ mode: 'blend', cutA: '1.25', mlA: 100, cutB: '1.75', mlB: 300 });
assert.ok(lightBlend.cut > 1.25 && lightBlend.cut < 1.75, 'a blend sits between its cuts');
near(lightBlend.totalMl, 400, 'blend volume adds up');

// ---- Range edges.
assert.equal(C.calculate({ mode: 'mix', cut: '0.1', ml: 100 }).cut, 0.1);
assert.equal(C.calculate({ mode: 'mix', cut: '5', ml: 100 }).cut, 5);
assert.equal(C.calculate({ mode: 'mix', cut: '2', ml: 1 }).ml, 1);
assert.equal(C.calculate({ mode: 'mix', cut: '2', ml: 50000 }).ml, 50000);
assert.throws(() => C.calculate({ mode: 'mix', cut: '0.09', ml: 100 }), /0\.1 to 5\.0/);
assert.throws(() => C.calculate({ mode: 'mix', cut: '5.01', ml: 100 }), /0\.1 to 5\.0/);
assert.throws(() => C.calculate({ mode: 'mix', cut: '2', ml: 0.9 }), /1 mL to 50 L/);
assert.throws(() => C.calculate({ mode: 'mix', cut: '2', ml: 50000.1 }), /1 mL to 50 L/);
assert.throws(() => C.calculate({ mode: 'mix', cut: '1.234', ml: 100 }), /at most two decimals/);
assert.throws(() => C.calculate({ mode: 'mix', cut: '2' }), /Alcohol volume is required\./);

// ---- Page contract.
assert.ok(/<div id="site-header"><\/div>/.test(html), 'shared header mount point');
assert.ok(/<h1>Shellac Cut Calculator<\/h1>/.test(html), 'page heading');
assert.ok(/<main>/.test(html), 'main landmark');
assert.ok(html.includes('/assets/style.css'), 'shared stylesheet');
assert.ok(html.includes('/assets/app.js'), 'shared script');
assert.ok(!/https?:\/\/(?!www\.w3\.org\/2000\/svg)/.test(html), 'page markup is offline');
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'no inline handlers');
assert.ok(/\[hidden\]\{display:none !important\}/.test(html), 'hidden fields stay hidden');

const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'element ids are unique');
for (const id of ['in-cut', 'in-ml', 'in-current-cut', 'in-current-ml', 'in-target-cut', 'in-cut-a', 'in-ml-a', 'in-cut-b', 'in-ml-b', 'unit']) {
  assert.ok(new RegExp(`<label\\b[^>]*\\bfor="${id}"`).test(html), `label for ${id}`);
}
for (const node of ['in-cut', 'in-ml', 'in-current-cut', 'in-current-ml', 'in-target-cut', 'in-cut-a', 'in-ml-a', 'in-cut-b', 'in-ml-b']) {
  assert.ok(new RegExp(`id="${node}"[^>]*type="text"`).test(html), `${node} is a text input`);
}
assert.ok(/aria-live="polite"/.test(html), 'result is announced');
assert.ok(/role="alert"/.test(html), 'refusals are announced');
assert.ok(/<\/html>\s*$/.test(html), 'document closes cleanly');

console.log(`shellac-cut-calculator: ${replayed} catalog cases, ${chartCells} chart cells, core and page contract OK`);
