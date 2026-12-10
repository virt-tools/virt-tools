/* Meringue ratio calculator: the sugar ratio checked against exact integer
   arithmetic, the published ratio and heat ranges, golden catalog cases, a seeded
   sweep, validation messages and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'meringue-ratio-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* meringue-ratio-core:start */';
const endMarker = '/* meringue-ratio-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = MeringueCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.formulate(input));
const failure = (input) => {
  try { C.formulate(input); } catch (error) { return error.message; }
  return null;
};
const base = (overrides) => Object.assign({ whites: '120', method: 'swiss', ratio: '1.5' }, overrides || {});

// ---- Constants and the method table.
assert.equal(C.WHITE_GRAMS, 35);
assert.deepEqual(plain(C.METHODS.map((item) => [item.id, item.preset])), [
  ['french', 2], ['swiss', 1.5], ['italian', 2]
]);
assert.deepEqual(plain(C.METHODS.map((item) => [item.id, item.heatLowC, item.heatHighC])), [
  ['french', null, null], ['swiss', 71, 82], ['italian', 116, 121]
]);
assert.deepEqual(plain(C.METHODS.map((item) => [item.id, item.heatLowF, item.heatHighF])), [
  ['french', null, null], ['swiss', 160, 180], ['italian', 240, 250]
]);
assert.deepEqual(plain(C.DEFAULTS), { whites: '120', method: 'swiss', ratio: '1.5' });
assert.equal(C.METHODS.filter((item) => item.id === 'french')[0].step, 'Whip the whites to soft peaks, then add the sugar gradually.');

// ---- Exact integer oracle: whites and ratio are held to thousandths, so the
// sugar is (whites_milli * ratio_milli) / 1e6 with no floating rounding.
const milli = (value) => BigInt(Math.round(Number(value) * 1000));
function oracleSugar(whites, ratio) {
  const product = milli(whites) * milli(ratio);
  return Number(product) / 1e6;
}
for (const [whites, ratio] of [
  ['120', '1.5'], ['200', '2'], ['100', '2'], ['100', '0.6'], ['50', '1'],
  ['250', '1.75'], ['10', '0.5'], ['2000', '2.5'], ['113', '1.531'], ['77.5', '1.25']
]) {
  const result = run(base({ whites, ratio }));
  const expected = oracleSugar(whites, ratio);
  assert.ok(Math.abs(result.sugar - expected) <= Math.abs(expected) * 1e-12 + 1e-12,
    whites + ' g at ' + ratio + ' : 1 gives ' + expected + ' g sugar');
  assert.ok(Math.abs(result.mass - (result.whites + result.sugar)) <= 1e-12, 'mass is whites plus sugar');
  assert.ok(Math.abs(result.sugarPerWhite - 35 * result.ratio) <= 1e-12, 'sugar per white is 35 x ratio');
  assert.ok(Math.abs(result.whitesCount - result.whites / 35) <= 1e-12, 'count is weight over 35 g');
}

// ---- Published ratios: soft French 0.6:1, crisp French 2:1, Swiss 1.5:1, Italian 2:1.
assert.equal(run(base({ whites: '100', method: 'french', ratio: '0.6' })).sugar, 60);
assert.equal(run(base({ whites: '100', method: 'french', ratio: '2' })).sugar, 200);
assert.equal(run(base({ whites: '120', method: 'swiss', ratio: '1.5' })).sugar, 180);
assert.equal(run(base({ whites: '200', method: 'italian', ratio: '2' })).sugar, 400);

// ---- The heat step travels with the method.
const french = run(base({ method: 'french', ratio: '2' }));
assert.equal(french.methodLabel, 'French');
assert.equal(french.heatLowC, null);
assert.ok(french.step.includes('soft peaks'));
const swiss = run(base({ method: 'swiss' }));
assert.equal(swiss.methodLabel, 'Swiss');
assert.equal(swiss.heatLowF, 160);
assert.equal(swiss.heatHighF, 180);
assert.ok(swiss.step.includes('71-82 C'));
const italian = run(base({ method: 'italian', ratio: '2' }));
assert.equal(italian.methodLabel, 'Italian');
assert.equal(italian.heatLowF, 240);
assert.equal(italian.heatHighF, 250);
assert.ok(italian.step.includes('116-121 C'));

// ---- Range edges are inclusive.
assert.equal(run(base({ whites: '10', ratio: '0.5' })).sugar, 5);
assert.equal(run(base({ whites: '2000', ratio: '2.5' })).sugar, 5000);
assert.equal(run(base({ whites: '120', ratio: '0.5' })).ratio, 0.5);
assert.equal(run(base({ whites: '120', ratio: '2.5' })).ratio, 2.5);

// ---- Formatting: grams to one decimal, ratio to two, count to one, grouped thousands.
assert.equal(C.formatGrams(180), '180');
assert.equal(C.formatGrams(52.5), '52.5');
assert.equal(C.formatGrams(437.5), '437.5');
assert.equal(C.formatGrams(5000), '5,000');
assert.equal(C.formatGrams(3.04), '3');
assert.equal(C.formatRatio(1.5), '1.5');
assert.equal(C.formatRatio(2), '2');
assert.equal(C.formatRatio(1.75), '1.75');
assert.equal(C.formatCount(120 / 35), '3.4');
assert.equal(C.formatCount(160), '160');

// ---- Validation: every refusal names its own field and range.
assert.equal(failure(base({ whites: '' })), 'Enter the weight of the egg whites.');
assert.equal(failure(base({ whites: '   ' })), 'Enter the weight of the egg whites.');
assert.equal(failure(base({ whites: null })), 'Enter the weight of the egg whites.');
assert.equal(failure(base({ whites: '120 g' })), 'Enter the egg white weight as a number, such as 120.');
assert.equal(failure(base({ whites: '1e2' })), 'Enter the egg white weight as a number, such as 120.');
assert.equal(failure(base({ whites: '9.9' })), 'Egg white weight must be from 10 to 2,000 grams.');
assert.equal(failure(base({ whites: '2001' })), 'Egg white weight must be from 10 to 2,000 grams.');
assert.equal(failure(base({ ratio: '' })), 'Enter the sugar to egg white ratio.');
assert.equal(failure(base({ ratio: '1:2' })), 'Enter the ratio as a number, such as 2 or 1.5.');
assert.equal(failure(base({ ratio: '0.4' })), 'The sugar to egg white ratio must be from 0.5 to 2.5.');
assert.equal(failure(base({ ratio: '2.6' })), 'The sugar to egg white ratio must be from 0.5 to 2.5.');
assert.equal(failure(base({ method: 'baked' })), 'Choose French, Swiss or Italian meringue.');

// ---- Numeric input and padded decimals survive.
assert.equal(run(base({ whites: 120, ratio: 1.5 })).sugar, 180);
assert.equal(run(base({ whites: ' 120.00 ', ratio: ' 2 ' })).sugar, 240);
assert.equal(run(base({ whites: '120.5' })).sugar, 180.75);

// ---- A seeded sweep against the integer oracle, with monotonicity.
let seed = 20261209;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const methods = ['french', 'swiss', 'italian'];
for (let iteration = 0; iteration < 300; iteration += 1) {
  const whites = Number((10 + random() * 880).toFixed(3));
  const ratio = Number((0.5 + random() * 1.8).toFixed(3));
  const method = methods[iteration % methods.length];
  const input = base({ whites: String(whites), ratio: String(ratio), method });
  const result = run(input);
  const expected = oracleSugar(whites, ratio);
  const label = 'sweep ' + iteration + ' ' + whites + ' g at ' + ratio + ' : 1';
  assert.ok(Math.abs(result.sugar - expected) <= Math.abs(expected) * 1e-12 + 1e-12, label + ' sugar');
  assert.ok(Math.abs(result.mass - expected - whites) <= Math.abs(expected) * 1e-12 + 1e-12, label + ' mass');
  assert.ok(Math.abs(result.sugarPerWhite - 35 * ratio) <= 1e-12, label + ' sugar per white');
  assert.equal(result.method, method, label + ' method');
  assert.ok(C.formatGrams(result.sugar).length > 0, label + ' display');
  const doubled = run(base({ whites: String(Number((whites * 2).toFixed(3))), ratio: String(ratio), method }));
  assert.ok(Math.abs(doubled.sugar - 2 * result.sugar) <= Math.abs(result.sugar) * 2e-9 + 1e-9, label + ' doubles');
  const richer = run(base({ whites: String(whites), ratio: String(Number((ratio + 0.1).toFixed(3))), method }));
  assert.ok(richer.sugar > result.sugar, label + ' ratio raises sugar');
}

// ---- Catalog record and its cases must agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
assert.equal(catalog.tools.length, 2854, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2593, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Food').length, 71, 'Food count');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'slug must exist exactly once');
assert.equal(record.name, 'Meringue Ratio Calculator');
assert.equal(record.category, 'Food');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.icon, '\u{1f95a}');
assert.equal(record.added, '2026-12-09T19:25:00Z');
assert.equal(record.reviewedAt, null);
assert.ok(record.method.includes('0.6 : 1'), 'method states the low ratio');
assert.ok(record.method.includes('2 : 1'), 'method states the common ratio');
assert.ok(record.method.includes('71-82 C'), 'method states the Swiss heat');
assert.ok(record.method.includes('116-121 C'), 'method states the Italian syrup heat');
assert.ok(record.method.includes('2,000'), 'method states the weight range');
assert.ok(record.method.length > 1400, 'method documented');
assert.ok(record.description.length > 120, 'description is descriptive');
assert.equal(record.sources.length, 2, 'two verified citations');
assert.ok(record.sources.every((source) => source.url.startsWith('https://')), 'citations are https');
assert.ok(record.sources.some((source) => source.title.includes('0.6 : 1')), 'citation states the ratio range');
assert.ok(record.sources.some((source) => source.url.includes('cookbookmanager.com')), 'citation points at the ratio guide');
assert.ok(record.sources.some((source) => source.url.includes('kingarthurbaking.com')), 'citation points at King Arthur');
assert.equal(record.testCases.length, 19, 'catalog case count');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'golden').length, 6, 'six golden cases');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'boundary').length, 4, 'four boundary cases');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'validation').length, 9, 'nine validation cases');
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expected.error, testCase.name);
    continue;
  }
  const result = run(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (typeof expected === 'number') {
      assert.ok(Math.abs(result[key] - expected) <= Math.abs(expected) * 1e-12 + 1e-300,
        testCase.name + ' ' + key);
    } else {
      assert.deepEqual(result[key], expected, testCase.name + ' ' + key);
    }
  }
}

// The new record's slug, name and aliases must not collide with any other record.
const keyOwners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!keyOwners.has(folded)) keyOwners.set(folded, new Set());
    keyOwners.get(folded).add(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases)) {
  assert.deepEqual(Array.from(keyOwners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
for (const tag of ['baking', 'meringue', 'egg-white', 'ratio']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}

// ---- Page contract: shared shell, labelled controls, one action, live result.
for (const needle of [
  '/assets/theme-init.js', '/assets/style.css', '/assets/app.js',
  '<div id="site-header"></div>', '<h1>Meringue Ratio Calculator</h1>',
  'id="meringue-form"', 'id="in-whites"', 'id="in-method"', 'id="in-ratio"',
  'id="err"', 'id="out"', 'id="reset"',
  'aria-live="polite"', 'inputmode="decimal"', 'novalidate',
  'color:var(--on-accent,#fff)'
]) {
  assert.ok(html.includes(needle), 'page contains ' + needle);
}
assert.equal((html.match(/<label class="f" for="/g) || []).length, 3, 'every control is labelled');
assert.equal((html.match(/<option value="/g) || []).length, 3, 'one option per meringue method');
assert.ok(!html.includes('<script src="http'), 'no third-party script');
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage/.test(html), 'no network or storage');
assert.ok(html.includes('min-height:44px'), 'controls stay touch sized');
assert.ok(html.includes('@media (max-width:640px)'), 'mobile layout query present');
assert.ok(!html.includes('← All tools'), 'the shell owns the back link');
console.log('meringue ratio calculator: all assertions passed');
