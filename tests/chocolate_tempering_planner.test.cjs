/* Chocolate tempering planner: catalog replay, seeding mass balance over 400
   seeded batches, a seed-to-batch round trip, the published temperature
   curves, formatting, refusals, name/alias uniqueness and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'chocolate-tempering-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* chocolate-tempering-core:start */';
const endMarker = '/* chocolate-tempering-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = ChocolateTemperingCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.solve(input));
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};
const near = (actual, expected, tolerance, label) => {
  assert.ok(Math.abs(actual - expected) <= tolerance,
    label + ': ' + actual + ' vs ' + expected);
};

// ---- Exported contract.
assert.equal(C.GRAMS_PER_OUNCE, 28.349523125);
assert.equal(C.MIN_PERCENT, 5);
assert.equal(C.MAX_PERCENT, 50);
assert.equal(C.MAX_GRAMS, 20000);
assert.deepEqual(plain(C.TYPES), {
  dark: { label: 'Dark', melt: [50, 55], cool: [27, 28], work: [29, 30] },
  milk: { label: 'Milk', melt: [48, 50], cool: [26, 27], work: [28, 29] },
  white: { label: 'White', melt: [40, 42], cool: [25, 26], work: [27, 28] }
});
assert.deepEqual(plain(Object.keys(C)).sort(),
  ['GRAMS_PER_OUNCE', 'MAX_GRAMS', 'MAX_PERCENT', 'MESSAGES', 'MIN_PERCENT', 'TYPES',
    'formatCelsius', 'formatFahrenheit', 'formatPercent', 'formatWeight', 'parseNumber',
    'round', 'solve', 'toGrams', 'trim', 'typeFor']);

// ---- Formatting and unit conversion.
assert.equal(C.formatWeight(375, 'g'), '375 g');
assert.equal(C.formatWeight(113.4, 'g'), '113.4 g');
assert.equal(C.formatWeight(453.6, 'oz'), '16 oz');
assert.equal(C.formatWeight(28.349523125, 'oz'), '1 oz');
assert.equal(C.formatPercent(25), '25%');
assert.equal(C.formatPercent(12.5), '12.5%');
assert.equal(C.formatCelsius([50, 55]), '50\u201355 \u00b0C');
assert.equal(C.formatFahrenheit([27, 28]), '81\u201382 \u00b0F');
assert.equal(C.formatFahrenheit([50, 55]), '122\u2013131 \u00b0F');
assert.equal(C.toGrams(16, 'oz'), 453.59237);
assert.equal(C.toGrams(500, 'g'), 500);

// ---- A published curve drives every plan.
for (const type of ['dark', 'milk', 'white']) {
  const plan = run({ type, basis: 'batch', unit: 'g', amount: '500', ratio: '25' });
  const curve = C.TYPES[type];
  assert.deepEqual(plan.temperatures, { melt: plain(curve.melt), cool: plain(curve.cool), work: plain(curve.work) });
  assert.deepEqual(Object.keys(plan.temperatures), ['melt', 'cool', 'work']);
}

// ---- 400 seeded batches: seed + melt is the batch, seed share is the ratio.
let seed = 20261204;
const random = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};
const types = ['dark', 'milk', 'white'];
for (let trial = 0; trial < 400; trial += 1) {
  const type = types[Math.floor(random() * types.length)];
  const ratio = Math.round((5 + random() * 45) * 100) / 100;
  const basis = trial % 2 === 0 ? 'batch' : 'seed';
  const ceiling = basis === 'batch' ? 19950 : 20000 * ratio / 100 - 1;
  const floor = basis === 'batch' ? 50 : 20;
  const amount = String(Math.round((floor + random() * (ceiling - floor)) * 10) / 10);
  const input = { type, basis, unit: 'g', amount, ratio: String(ratio) };
  const result = run(input);
  const label = trial + ' ' + JSON.stringify(input);

  assert.ok(result.seedGrams > 0, 'seed is positive ' + label);
  assert.ok(result.meltGrams > 0, 'the melted portion is positive ' + label);
  near(result.seedGrams + result.meltGrams, result.batchGrams, 1e-9, 'parts fill the batch ' + label);
  near(result.seedGrams * 100 / result.batchGrams, ratio,
    basis === 'batch' ? 0.12 : 0.35, 'the seed share holds ' + label);
  if (basis === 'batch') near(result.batchGrams, Number(amount), 1e-9, 'the batch is kept ' + label);
  if (basis === 'seed') near(result.seedGrams, Number(amount), 1e-9, 'the seed on hand is kept ' + label);
  assert.ok(result.batchGrams <= C.MAX_GRAMS, 'the batch stays under the cap ' + label);

  // Feeding the seed back in must rebuild the same batch; the 0.1 g seed
  // rounding is amplified by 100/ratio.
  const back = run({ type, basis: 'seed', unit: 'g', amount: String(result.seedGrams), ratio: String(ratio) });
  near(back.batchGrams, result.batchGrams, 0.06 * 100 / ratio + 0.15, 'round trip batch ' + label);
}

// ---- Catalog replay of the published cases.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');
assert.equal(record.name, 'Chocolate Tempering Planner');
assert.equal(record.category, 'Food');
assert.equal(record.subcategory, 'Planning');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.sources.length, 2, 'the curve and the seeding ratio carry two citations');
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url)), 'both sources are https');
assert.equal(record.testCases.length, 34, '34 catalog cases');
assert.equal(record.testCases.filter((entry) => entry.kind === 'golden').length, 12);
assert.equal(record.testCases.filter((entry) => entry.kind === 'boundary').length, 8);
assert.equal(record.testCases.filter((entry) => entry.kind === 'validation').length, 14);

for (const testCase of record.testCases) {
  const input = testCase.input;
  if (testCase.expectedError) {
    assert.equal(failure(input), testCase.expectedError, 'refusal: ' + testCase.name);
    continue;
  }
  const result = run(input);
  const expected = testCase.expected;
  for (const key of ['batchGrams', 'seedGrams', 'meltGrams']) {
    near(result[key], expected[key], 1e-9, testCase.name + ' ' + key);
  }
  assert.equal(result.ratio, Number(input.ratio), testCase.name + ' ratio');
}

// ---- The catalog is the single place a slug, name or alias may live.
const names = new Map();
for (const tool of catalog.tools) {
  for (const value of [tool.name, ...(tool.aliases || [])]) {
    const key = value.toLowerCase();
    if (!names.has(key)) names.set(key, new Set());
    names.get(key).add(tool.slug);
  }
}
for (const value of [record.name, ...record.aliases]) {
  const owners = names.get(value.toLowerCase());
  assert.equal(owners.size, 1, 'name or alias belongs to one tool: ' + value);
  assert.ok(owners.has(slug), 'name or alias belongs to this tool: ' + value);
}
assert.equal(catalog.tools.filter((tool) => tool.name === record.name).length, 1,
  'the name appears once');

// ---- Refusals stay specific.
const base = { type: 'dark', basis: 'batch', unit: 'g', amount: '500', ratio: '25' };
assert.equal(failure({ ...base, type: 'ruby' }), 'Choose a chocolate type: dark, milk or white.');
assert.equal(failure({ ...base, basis: 'melt' }),
  'Pick what you are starting from: the batch weight or the seed you have.');
assert.equal(failure({ ...base, unit: 'lb' }), 'Choose grams or ounces as the weight unit.');
assert.equal(failure({ ...base, ratio: '' }), 'Enter the seed ratio.');
assert.equal(failure({ ...base, ratio: '4' }), 'The seed ratio must be between 5% and 50%.');
assert.equal(failure({ ...base, ratio: '51' }), 'The seed ratio must be between 5% and 50%.');
assert.equal(failure({ ...base, amount: '' }), 'Enter the batch weight.');
assert.equal(failure({ ...base, basis: 'seed', amount: '' }), 'Enter the seed weight you have.');
assert.equal(failure({ ...base, amount: '0' }), 'Enter a weight greater than zero.');
assert.equal(failure({ ...base, amount: '1,000' }),
  'Use digits only for the weight and the seed ratio.');
assert.equal(failure({ ...base, amount: '30000' }), 'That is more than 20 kg; split the batch.');
assert.equal(failure({ ...base, unit: 'oz', amount: '1000' }), 'That is more than 20 kg; split the batch.');
assert.equal(failure({ ...base, basis: 'seed', amount: '10000', ratio: '5' }),
  'That is more than 20 kg; split the batch.');

// ---- Page contract.
assert.ok(/<h1>Chocolate Tempering Planner<\/h1>/.test(html), 'heading');
assert.ok(/<form id="tempering-form" novalidate>/.test(html), 'form');
for (const id of ['in-type', 'in-unit', 'in-amount', 'amount-label', 'amount-hint',
  'in-ratio', 'ratio-hint', 'err', 'run', 'copy', 'clear', 'status', 'out', 'headline',
  'sub', 'rows', 'temp-rows', 'steps']) {
  assert.ok(html.includes('id="' + id + '"'), 'element id: ' + id);
}
for (const label of ['Chocolate type', 'Weight unit', 'Batch weight', 'Seed ratio']) {
  assert.ok(html.includes('>' + label + '</label>'), 'label: ' + label);
}
assert.ok(/<input type="radio" name="basis" id="m-batch" value="batch" checked>/.test(html), 'batch radio');
assert.ok(/<label for="m-seed">Seed on hand<\/label>/.test(html), 'seed label');
assert.ok(/<button type="submit" id="run">Plan the batch<\/button>/.test(html), 'submit button');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/<th scope="col" class="num">Celsius<\/th>/.test(html), 'temperature table header');
assert.ok(/nothing is sent or stored/.test(html), 'the note states local only');
assert.ok(!/https?:\/\//.test(html), 'no off-site links or requests');
assert.ok(!/<script[^>]+src="(?!\/assets\/)/.test(html), 'only local scripts');
assert.ok(!/\son(click|input|change|submit|keydown)=/.test(html), 'no inline event handlers');
assert.equal(html.match(/<script/g).length, 3, 'theme init, shared app and the tool script');
assert.ok(/min-height:44px/.test(html), '44px touch targets');
const ids = html.match(/\bid="[^"]+"/g).map((value) => value.slice(4, -1));
assert.equal(new Set(ids).size, ids.length, 'no duplicate ids');

console.log('chocolate tempering planner: all assertions passed');
