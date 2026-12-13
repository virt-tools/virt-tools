/* Dutch oven briquette planner: the MDC camp-oven rules, the published
   examples, a formula sweep over every diameter and temperature step, batch
   planning, refusal messages, catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'dutch-oven-briquette-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* dutch-oven-core:start */';
const endMarker = '/* dutch-oven-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn DutchOvenCore;\n})')();

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const plain = (value) => JSON.parse(JSON.stringify(value));
const plan = (input) => plain(C.plan(input));
const failure = (input) => {
  try { plan(input); } catch (error) { return error.message; }
  return null;
};
const base = (diameter, temperature, minutes) => ({ diameter, temperature, minutes });

// ---------- The page's example.
const exampleMatch = html.match(/var EXAMPLE = (\{[^}]*\})/);
assert.ok(exampleMatch, 'the page ships an example');
const EXAMPLE = vm.runInNewContext('(' + exampleMatch[1] + ')');
assert.equal(EXAMPLE.diameter, '12', 'example diameter');
assert.equal(EXAMPLE.temperature, '350', 'example temperature');
assert.equal(EXAMPLE.minutes, '60', 'example time');
const sample = plan(EXAMPLE);
assert.equal(sample.total, 26, 'example total');
assert.equal(sample.onLid, 17, 'example lid');
assert.equal(sample.underneath, 9, 'example underneath');
assert.equal(sample.batches, 2, 'example batches');
assert.equal(sample.briquettes, 52, 'example briquettes to pack');

// ---------- Examples published on the MDC page (rules 2, 3, 5 and recipes).
const PUBLISHED = [
  { diameter: 10, temperature: 325, total: 20, lid: 13, under: 7, note: 'rule 3, 10-inch at 325' },
  { diameter: 12, temperature: 325, total: 24, lid: 16, under: 8, note: 'rule 3 and the cake recipe, 12-inch at 325' },
  { diameter: 10, temperature: 350, total: 22, lid: 14, under: 8, note: 'zucchini bake, 10-inch at 350' },
  { diameter: 10, temperature: 375, total: 24, lid: 16, under: 8, note: 'rule 5 biscuits, add four to the 325 count' },
  { diameter: 12, temperature: 250, total: 18, lid: 12, under: 6, note: 'rule 5 chili, remove six from the 325 count' },
];
for (const row of PUBLISHED){
  const report = plan(base(row.diameter, row.temperature, ''));
  assert.equal(report.total, row.total, row.note + ': total');
  assert.equal(report.onLid, row.lid, row.note + ': lid');
  assert.equal(report.underneath, row.under, row.note + ': underneath');
  assert.equal(report.onLid + report.underneath, report.total, row.note + ': split sums');
  assert.equal(report.onLid, Math.floor(report.total * 2 / 3), row.note + ': two-thirds split');
}

// ---------- The formula holds across every supported diameter and step.
let sweep = 0;
for (let diameter = C.MIN_DIAMETER; diameter <= C.MAX_DIAMETER; diameter += 1){
  for (let temperature = C.MIN_TEMPERATURE; temperature <= C.MAX_TEMPERATURE; temperature += C.TEMPERATURE_STEP){
    const report = plan(base(diameter, temperature, ''));
    const steps = (temperature - C.BASE_TEMPERATURE) / C.TEMPERATURE_STEP;
    assert.equal(report.total, diameter * 2 + steps * 2, diameter + 'in at ' + temperature + ': total');
    assert.equal(report.onLid, Math.floor(report.total * 2 / 3), diameter + 'in at ' + temperature + ': lid');
    assert.equal(report.underneath, report.total - report.onLid, diameter + 'in at ' + temperature + ': underneath');
    assert.ok(report.onLid > report.underneath, diameter + 'in at ' + temperature + ': the lid is heavier');
    assert.ok(report.underneath >= 3, diameter + 'in at ' + temperature + ': a usable bottom ring');
    assert.equal(report.total % 2, 0, diameter + 'in at ' + temperature + ': an even count');
    assert.equal(report.batches, 1, diameter + 'in at ' + temperature + ': one batch when no time is given');
    assert.equal(report.briquettes, report.total, diameter + 'in at ' + temperature + ': one batch to pack');
    sweep += 1;
  }
}
assert.equal(sweep, 9 * 10, 'every diameter and temperature step');

// ---------- Batches from the 30-minute burn rule.
for (let minutes = 1; minutes <= C.MAX_MINUTES; minutes += 1){
  const report = plan(base(12, 325, String(minutes)));
  assert.equal(report.batches, Math.ceil(minutes / C.BURN_MINUTES), minutes + ' minutes: batches');
  assert.equal(report.briquettes, report.total * report.batches, minutes + ' minutes: packed');
}
assert.equal(plan(base(12, 325, '1')).batches, 1, 'one minute is one batch');
assert.equal(plan(base(12, 325, '30')).batches, 1, 'thirty minutes is one batch');
assert.equal(plan(base(12, 325, '31')).batches, 2, 'thirty-one minutes starts a second batch');
assert.equal(plan(base(12, 325, '90')).batches, 3, 'ninety minutes is three batches');
assert.equal(plan(base(12, 325, '')).batches, 1, 'a blank time is one batch');
assert.equal(plan(base(12, 325, null)).batches, 1, 'a null time is one batch');
assert.equal(plan(base(12, 325, ' 60 ')).batches, 2, 'the time is trimmed');

// ---------- Refusals.
assert.equal(failure(base(7, 325, '')), 'Use a whole-inch oven diameter between 8 and 16 inches.');
assert.equal(failure(base(17, 325, '')), 'Use a whole-inch oven diameter between 8 and 16 inches.');
assert.equal(failure(base('12.5', 325, '')), 'Use a whole-inch oven diameter between 8 and 16 inches.');
assert.equal(failure(base('', 325, '')), "Enter the oven's diameter in inches.");
assert.equal(failure(base(12, 340, '')), 'Choose an oven temperature from 225\u00b0F to 450\u00b0F in 25\u00b0F steps.');
assert.equal(failure(base(12, 200, '')), 'Choose an oven temperature from 225\u00b0F to 450\u00b0F in 25\u00b0F steps.');
assert.equal(failure(base(12, '', '')), 'Choose an oven temperature.');
assert.equal(failure(base(12, 325, '0')), 'Enter a cooking time between 1 and 720 whole minutes, or leave it blank.');
assert.equal(failure(base(12, 325, '45.5')), 'Enter a cooking time between 1 and 720 whole minutes, or leave it blank.');
assert.equal(failure(base(12, 325, '721')), 'Enter a cooking time between 1 and 720 whole minutes, or leave it blank.');

// ---------- Catalog replay.
const cases = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of record.testCases){
  cases[testCase.kind] += 1;
  if (testCase.kind === 'validation'){
    assert.equal(failure(testCase.input), testCase.expected.error, testCase.name + ': refusal text');
    continue;
  }
  const report = plan(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)){
    assert.equal(report[key], expected, testCase.name + ': ' + key);
  }
}
assert.ok(cases.golden >= 8, 'at least eight golden cases');
assert.ok(cases.boundary >= 6, 'at least six boundary cases');
assert.ok(cases.validation >= 4, 'at least four validation cases');

// ---------- The record and the page.
assert.equal(record.category, 'Food', 'category');
assert.equal(record.listed, true, 'listed');
assert.equal(record.risk, 'low', 'risk');
assert.equal(record.maturity, 'draft', 'maturity');
assert.ok(record.sources.length >= 1, 'a cited source');
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url)), 'sources are https');
assert.ok(record.method && record.method.length > 400, 'method text');
assert.ok(record.description.length > 100, 'description');
assert.equal(record.aliases.length, new Set(record.aliases.map((alias) => alias.toLowerCase())).size, 'aliases are distinct');
assert.ok(record.aliases.includes('Dutch Oven Coal Calculator'), 'alias present');
for (const tag of ['food', 'camping', 'charcoal', 'planning']){
  assert.ok(record.tags.includes(tag), 'tag: ' + tag);
}

assert.equal(html.includes('id="dutch-oven-form"'), true, 'the form has an id');
assert.equal(/<button(?![^>]*\btype=)/.test(html), false, 'every button carries a type');
const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'ids are unique');
assert.ok(html.includes('[hidden]{display:none!important}'), 'hidden wins over the shared display rules');
assert.ok(!/https?:\/\/(?!www\.w3\.org\/2000\/svg)/.test(html), 'no off-site URLs in the page');
assert.ok(html.includes('novalidate'), 'the form is novalidate');
assert.ok(/<label[^>]*for="in-diameter"/.test(html), 'the diameter is labelled');
assert.ok(/<label[^>]*for="in-temperature"/.test(html), 'the temperature is labelled');
assert.ok(/<label[^>]*for="in-minutes"/.test(html), 'the time is labelled');
assert.ok(html.includes('aria-live="polite"'), 'results are announced');
assert.ok(html.includes('two-thirds on the lid'), 'the split is explained');

assert.equal(catalog.tools.length, 2940, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2678, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Food').length, 74, 'Food count');

console.log(`${slug}: ${record.testCases.length} catalog cases, ${PUBLISHED.length} published examples, ${sweep} diameter/temperature pairs, ${C.MAX_MINUTES} batch checks and the page contract ok`);
