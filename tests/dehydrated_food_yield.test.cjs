/* Regression checks for the dehydrated food yield calculator: the shipped catalog cases,
   an exact rational dry-matter model over a generated sweep, the mass-balance identities,
   unit invariance, the sweep table, the refusals, the formatters and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'dehydrated-food-yield-calculator';
const pagePath = path.join(root, 'frontend/tools', slug, 'index.html');
const html = fs.readFileSync(pagePath, 'utf8');
const startMark = '/* dehydrate-core:start */';
const endMark = '/* dehydrate-core:end */';
const start = html.indexOf(startMark);
const end = html.indexOf(endMark);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMark.length);
assert.ok(!/document\.|window\.|localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = DehydrateCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.category, 'Food');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.deepEqual(record.sources, [], 'a bespoke mass balance carries no citation');
assert.ok(record.method.length > 400 && record.method.length < 2200, 'method is a full explanation');
assert.ok(record.guidance.length > 80 && record.guidance.length < 500, 'guidance fits the banner');
assert.ok(record.testCases.filter((one) => one.kind === 'golden').length >= 5);
assert.ok(record.testCases.filter((one) => one.kind === 'boundary').length >= 3);
assert.ok(record.testCases.filter((one) => one.kind === 'validation').length >= 8);
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'one record for the slug');
assert.equal(catalog.tools.filter((tool) => tool.name === record.name).length, 1, 'one record for the name');

// No other record claims the name, an alias or a distinctive tag.
for (const other of catalog.tools) {
  if (other.slug === slug) continue;
  assert.notEqual(other.name.toLowerCase(), record.name.toLowerCase(), 'name is unique: ' + other.slug);
  const aliases = (other.aliases || []).map((value) => value.toLowerCase());
  for (const alias of record.aliases) {
    assert.ok(!aliases.includes(alias.toLowerCase()), 'alias is unique: ' + alias + ' in ' + other.slug);
  }
  for (const tag of ['dehydrating', 'drying', 'preservation']) {
    assert.ok(!(other.tags || []).includes(tag), tag + ' tag is unique: ' + other.slug);
  }
}

const failure = (input) => {
  try {
    C.compute(input);
  } catch (error) {
    return error.message;
  }
  return null;
};

// ---- Library surface.
assert.deepEqual(Array.from(C.FIELDS), ['mass', 'fresh', 'target', 'unit']);
assert.deepEqual(Array.from(C.BOUNDS.mass), [1, 100000]);
assert.deepEqual(Array.from(C.BOUNDS.fresh), [1, 99]);
assert.deepEqual(Array.from(C.BOUNDS.target), [0, 99]);
assert.deepEqual(Array.from(C.SWEEP), [5, 10, 15, 20, 25]);
assert.equal(C.GRAMS.oz, 28.349523125);
assert.equal(C.GRAMS.lb, 453.59237);

// ---- Catalog cases replay through the core.
for (const testCase of record.testCases) {
  if (testCase.expectedError !== undefined) {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const result = JSON.parse(JSON.stringify(C.compute(testCase.input)));
  for (const [key, value] of Object.entries(testCase.expected)) {
    assert.equal(result[key], value, testCase.name + ': ' + key);
  }
}

// ---- Exact dry-matter model in rationals, independent of the page's floats.
const FRACTION_GRAMS = {
  g: [1n, 1n],
  oz: [28349523125n, 1000000000n],
  lb: [45359237n, 100000n]
};
const mul = (a, b) => [a[0] * b[0], a[1] * b[1]];
const div = (a, b) => [a[0] * b[1], a[1] * b[0]];
const sub = (a, b) => [a[0] * b[1] - b[0] * a[1], a[1] * b[1]];
const dec = (text) => {
  const [whole, frac = ''] = String(text).split('.');
  return [BigInt((whole || '0') + frac), 10n ** BigInt(frac.length)];
};
const roundRational = (value, places) => {
  const scale = 10n ** BigInt(places);
  const numerator = value[0] * scale;
  let whole = numerator / value[1];
  const remainder = numerator % value[1];
  if (remainder * 2n >= value[1]) whole += 1n;
  return Number(whole) / Number(scale);
};
const model = (input) => {
  const factor = FRACTION_GRAMS[input.unit];
  const grams = mul(dec(input.mass), factor);
  const hundred = [100n, 1n];
  const fresh = dec(input.fresh);
  const target = dec(input.target);
  const dryMatter = mul(grams, div(sub(hundred, fresh), hundred));
  const driedGrams = div(dryMatter, div(sub(hundred, target), hundred));
  return {
    dried: div(driedGrams, factor),
    waterRemoved: div(sub(grams, driedGrams), factor),
    dryMatter: div(dryMatter, factor),
    ratio: div(grams, driedGrams),
    driedPercent: mul(div(driedGrams, grams), hundred),
    waterLeft: div(div(mul(driedGrams, target), hundred), factor)
  };
};
const PLACES = { g: 1, oz: 2, lb: 3 };
const checkAgainstModel = (input) => {
  const want = model(input);
  const got = C.compute(input);
  const places = PLACES[input.unit];
  const half = 0.5 * 10 ** -places + 1e-9;
  const checks = [
    ['dried', want.dried, places],
    ['waterRemoved', want.waterRemoved, places],
    ['dryMatter', want.dryMatter, places],
    ['waterLeft', want.waterLeft, places],
    ['ratio', want.ratio, 2],
    ['driedPercent', want.driedPercent, 1]
  ];
  for (const [key, rational, digits] of checks) {
    const expected = roundRational(rational, digits);
    assert.ok(Math.abs(got[key] - expected) <= half,
      key + ' for ' + JSON.stringify(input) + ': ' + got[key] + ' vs ' + expected);
  }
};

let seed = 20261214;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const UNITS = ['g', 'oz', 'lb'];
let swept = 0;
while (swept < 120) {
  const unit = UNITS[swept % 3];
  const grams = 1.2 + rnd() * 80000;
  const mass = grams / C.GRAMS[unit];
  const fresh = Math.round((1.1 + rnd() * 97.8) * 100) / 100;
  const target = Math.round(rnd() * (fresh - 0.11) * 100) / 100;
  const input = { mass: String(Number(mass.toPrecision(8))), fresh: String(fresh), target: String(target), unit };
  checkAgainstModel(input);
  swept += 1;
}

// ---- Mass balance: what left the batch is what the water lost.
for (const input of [
  { mass: '500', fresh: '90', target: '10', unit: 'g' },
  { mass: '12.5', fresh: '85', target: '7', unit: 'oz' },
  { mass: '2.25', fresh: '78', target: '11', unit: 'lb' },
  { mass: '99999', fresh: '95', target: '3', unit: 'g' }
]) {
  const result = C.compute(input);
  const half = 0.5 * 10 ** -PLACES[input.unit];
  assert.ok(Math.abs(result.dried + result.waterRemoved - result.mass) <= half, 'dried plus water removed is the fresh weight');
  assert.ok(Math.abs(result.dryMatter + result.waterLeft - result.dried) <= half, 'dried weight is dry matter plus water left');
}

// ---- Drying less, or from drier food, leaves more weight.
const wetter = C.compute({ mass: '1000', fresh: '85', target: '20', unit: 'g' });
const drier = C.compute({ mass: '1000', fresh: '85', target: '5', unit: 'g' });
assert.ok(drier.dried < wetter.dried, 'a lower finished moisture leaves less weight');
assert.ok(drier.ratio > wetter.ratio, 'a lower finished moisture raises the ratio');
const fromDry = C.compute({ mass: '1000', fresh: '50', target: '10', unit: 'g' });
assert.ok(fromDry.dried > wetter.dried, 'drier fresh food loses less water');

// ---- Doubling the batch doubles the dried weight and keeps the ratio.
const single = C.compute({ mass: '750', fresh: '82', target: '9', unit: 'g' });
const doubled = C.compute({ mass: '1500', fresh: '82', target: '9', unit: 'g' });
assert.ok(Math.abs(doubled.dried - 2 * single.dried) <= 0.11, 'the yield scales with the batch (within one rounding step)');
assert.equal(doubled.ratio, single.ratio, 'the ratio does not depend on the batch size');

// ---- The same physical batch reads the same in grammes and ounces.
const inG = C.compute({ mass: '453.59237', fresh: '88', target: '9', unit: 'g' });
const inOz = C.compute({ mass: '16', fresh: '88', target: '9', unit: 'oz' });
assert.ok(Math.abs(inG.dried - inOz.dried * 28.349523125) <= 0.1, 'unit invariance of the dried weight');
assert.equal(inG.ratio, inOz.ratio, 'unit invariance of the ratio');
assert.equal(inG.driedPercent, inOz.driedPercent, 'unit invariance of the dried share');

// ---- The sweep table repeats the calculation at each finished moisture.
const sweep = C.compute({ mass: '800', fresh: '80', target: '15', unit: 'g' });
assert.deepEqual(Array.from(sweep.rows.map((row) => row.moisture)), [5, 10, 15, 20, 25]);
const current = sweep.rows.filter((row) => row.current);
assert.equal(current.length, 1, 'exactly one sweep row is the entered target');
assert.equal(current[0].moisture, 15, 'the entered target marks its own row');
for (const row of sweep.rows) {
  const same = C.compute({ mass: '800', fresh: '80', target: String(row.moisture), unit: 'g' });
  assert.equal(row.dried, same.dried, 'sweep row agrees with the calculation: ' + row.moisture);
  assert.equal(row.ratio, same.ratio, 'sweep ratio agrees: ' + row.moisture);
  assert.ok(row.dried < sweep.mass, 'a sweep row is lighter than the fresh weight');
}
const narrow = C.compute({ mass: '800', fresh: '20', target: '10', unit: 'g' });
assert.deepEqual(Array.from(narrow.rows.map((row) => row.moisture)), [5, 10, 15], 'rows at or above the fresh moisture are dropped');
assert.ok(narrow.rows.some((row) => row.current), 'the entered target is still marked');
const none = C.compute({ mass: '500', fresh: '4', target: '2', unit: 'g' });
assert.equal(none.rows.length, 0, 'no sweep rows survive a very dry fresh food');

// ---- The bone-dry warning starts below three percent.
assert.equal(C.compute({ mass: '500', fresh: '90', target: '3', unit: 'g' }).warning, null);
assert.ok(C.compute({ mass: '500', fresh: '90', target: '2.9', unit: 'g' }).warning);

// ---- Refusals.
assert.equal(failure({ mass: '', fresh: '90', target: '10', unit: 'g' }), 'Enter the fresh weight.');
assert.equal(failure({ mass: '500', fresh: '  ', target: '10', unit: 'g' }), 'Enter the fresh moisture.');
assert.equal(failure({ mass: '500', fresh: '90', target: '', unit: 'g' }), 'Enter the finished moisture.');
assert.equal(failure({ mass: 'abc', fresh: '90', target: '10', unit: 'g' }),
  'The fresh weight must be a number, such as 500 or 1.5.');
assert.equal(failure({ mass: '500,5', fresh: '90', target: '10', unit: 'g' }),
  'The fresh weight must be a number, such as 500 or 1.5.');
assert.equal(failure({ mass: '-500', fresh: '90', target: '10', unit: 'g' }),
  'The fresh weight must be a number, such as 500 or 1.5.');
assert.equal(failure({ mass: '0', fresh: '90', target: '10', unit: 'g' }),
  'The fresh weight must be a positive number, such as 500 or 1.5.');
assert.equal(failure({ mass: '0.5', fresh: '90', target: '10', unit: 'g' }),
  'The fresh weight must be between 1 and 100000 grammes.');
assert.equal(failure({ mass: '100001', fresh: '90', target: '10', unit: 'g' }),
  'The fresh weight must be between 1 and 100000 grammes.');
assert.equal(failure({ mass: '500', fresh: '0', target: '10', unit: 'g' }),
  'The fresh moisture must be between 1 and 99 percent.');
assert.equal(failure({ mass: '500', fresh: '100', target: '10', unit: 'g' }),
  'The fresh moisture must be between 1 and 99 percent.');
assert.equal(failure({ mass: '500', fresh: '90', target: '100', unit: 'g' }),
  'The finished moisture must be between 0 and 99 percent.');
assert.equal(failure({ mass: '500', fresh: '90', target: '90', unit: 'g' }),
  'The finished moisture must be below the fresh moisture: drying only removes water, so the dried food cannot be a larger share of water than it started.');
assert.equal(failure({ mass: '500', fresh: '90', target: '95', unit: 'g' }),
  'The finished moisture must be below the fresh moisture: drying only removes water, so the dried food cannot be a larger share of water than it started.');
assert.equal(failure({ mass: '3527.5', fresh: '50', target: '10', unit: 'oz' }),
  'The fresh weight must be between 0.035274 and 3527.4 ounces.');
assert.equal(failure({ mass: '221', fresh: '50', target: '10', unit: 'lb' }),
  'The fresh weight must be between 0.00220462 and 220.462 pounds.');
assert.ok(failure({ mass: '3527.3', fresh: '50', target: '10', unit: 'oz' }) === null,
  'the top of the ounce range is accepted');
assert.ok(failure({ mass: '220.4', fresh: '50', target: '10', unit: 'lb' }) === null,
  'the top of the pound range is accepted');

// The error names the field that has to be fixed.
try {
  C.compute({ mass: '500', fresh: '90', target: '95', unit: 'g' });
  assert.fail('the cross-field refusal did not throw');
} catch (error) {
  assert.equal(error.field, 'target', 'the refusal names the finished-moisture field');
}

// ---- Formatting helpers.
assert.equal(C.massText(55.6, 'g'), '55.6 g');
assert.equal(C.massText(1959.61, 'oz'), '1,959.61 oz');
assert.equal(C.massText(0.065, 'lb'), '0.065 lb');
assert.equal(C.ratioText(9), '9.00 : 1');
assert.equal(C.ratioText(1.015), '1.015 : 1');
assert.equal(C.percentText(11.1), '11.1%');
assert.equal(C.percentText(0.04), '<0.1%');
assert.equal(C.plain(500, 'g'), '500 g');
assert.equal(C.plain(0.75, 'lb'), '0.75 lb');

// ---- Page contract.
assert.ok(/<main>/.test(html), 'the page keeps the shared main element');
assert.ok(html.includes('[hidden]{display:none!important}'), 'hidden sections stay hidden under the shared table rules');
const inline = html.match(/<script(?![^>]*\bsrc=)[^>]*>/g) || [];
assert.equal(inline.length, 1, 'exactly one inline script');
const markup = html.replace(/<script[\s\S]*?<\/script>/g, '');
assert.ok(!/<\w+[^>]*\son[a-z]+\s*=/i.test(markup), 'no inline event handlers');
assert.ok(!/\b(?:fetch|XMLHttpRequest|localStorage|sessionStorage)\b/.test(markup), 'no network or storage calls');
assert.ok(!/https?:\/\//.test(markup), 'the page loads nothing off-site');
for (const id of ['unit', 'mass', 'fresh', 'target', 'dry-form', 'out', 'facts', 'err', 'sweep-body', 'sweep-title']) {
  assert.ok(html.includes('id="' + id + '"'), 'control ' + id + ' is present');
}
for (const id of ['unit', 'mass', 'fresh', 'target']) {
  assert.ok(new RegExp('<label[^>]*\\bfor="' + id + '"').test(html), 'label for ' + id);
}
const ids = (html.match(/\bid="[^"]+"/g) || []).map((value) => value.slice(4, -1));
assert.equal(new Set(ids).size, ids.length, 'every id is unique');
assert.ok(html.includes('aria-live="polite"'), 'the result region announces changes');
assert.ok(/dry matter/i.test(html), 'the page states the model it uses');
assert.ok(/gives a drying time/i.test(html), 'the page says it gives no drying time');

// The shipped defaults match the core's own table and the markup's selected options.
const defaults = C.DEFAULTS;
for (const key of ['mass', 'fresh', 'target']) {
  assert.ok(new RegExp('id="' + key + '"[^>]*value="' + defaults[key].replace('.', '\\.') + '"').test(html),
    'the markup prefills ' + key + ' with the core default');
}
assert.equal((html.match(/<option[^>]*\bselected\b/g) || []).length, 1, 'exactly one option is selected');
assert.ok(/<option value="g" selected>/.test(html), 'grammes is the default unit');

// The generated set carries the page and the record.
assert.ok(fs.existsSync(path.join(root, 'frontend/assets/tool-meta', slug + '.json')), 'generated meta exists');
assert.equal(catalog.tools.length, 3120, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2858, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Food').length, 79, 'Food count');

console.log('dehydrated-food-yield: ' + record.testCases.length + ' catalog cases, ' + swept +
  ' exact-model cases, mass balance, sweep, unit and refusal checks passed');
