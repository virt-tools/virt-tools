/* Sauna heater sizing: replay the catalog cases against the published rule,
   check the arithmetic independently, exercise both unit systems and the
   refusals, and pin the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'sauna-heater-size-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* sauna-core:start */');
const end = html.indexOf('/* sauna-core:end */');
assert.ok(start > -1 && end > start, 'core markers missing');
const coreText = html.slice(start, html.indexOf('*/', end) + 2);
vm.runInThisContext(coreText + '\n;globalThis.__saunaCore = SaunaCore;');
const S = globalThis.__saunaCore;

const input = (over) => Object.assign(
  { len: '2.0', wid: '1.8', hgt: '2.1', glass: '1.4', unit: 'm', wall: 'panel' }, over || {});
const run = (over) => S.compute(input(over));
const failure = (over) => {
  try { run(over); return null; } catch (error) { return error.message; }
};
const near = (actual, expected, label, tolerance) => {
  const slack = (tolerance || 1e-6) * Math.abs(expected) + 1e-9;
  assert.ok(Math.abs(actual - expected) <= slack, `${label}: ${actual} != ${expected}`);
};

// ---- Constants from the published rule: 1 kW per m3, +1.2 m3 per m2 of
// uninsulated glass or stone, x1.5 for bare log walls.
assert.equal(S.POWER_PER_M3, 1, 'one kilowatt per cubic metre');
assert.equal(S.GLASS_FACTOR, 1.2, 'glass and stone allowance');
assert.equal(S.LOG_FACTOR, 1.5, 'bare log walls');
assert.equal(S.MAX_VOLUME_M3, 80, 'room volume cap');
assert.equal(S.FT, 0.3048, 'feet');
assert.equal(S.FT2, 0.09290304, 'square feet');
assert.deepEqual(S.DEFAULTS, { len: '2.0', wid: '1.8', hgt: '2.1', glass: '1.4', unit: 'm', wall: 'panel' });
assert.equal(S.PRESETS.length, 4, 'four presets');
assert.deepEqual(S.PRESETS.map((preset) => preset.name),
  ['Compact', 'Family', 'Glass front', 'Log cabin'], 'preset names');

// ---- The rule applied by hand to the shipped defaults.
const shipped = run({});
near(shipped.volumeM3, 2.0 * 1.8 * 2.1, 'room volume');
near(shipped.glassM3, 1.4 * 1.2, 'glass allowance');
near(shipped.effectiveM3, 2.0 * 1.8 * 2.1 + 1.4 * 1.2, 'equivalent volume');
near(shipped.minKw, shipped.effectiveM3, 'power equals the equivalent volume');
assert.equal(shipped.volumeText, '7.6 m\u00b3');
assert.equal(shipped.glassAllowanceText, '+1.7 m\u00b3');
assert.equal(shipped.effectiveText, '9.2 m\u00b3');
assert.equal(shipped.powerText, '9.2 kW');
assert.equal(shipped.labelText, 'not applied');
assert.equal(shipped.headline,
  'A 2 \u00d7 1.8 \u00d7 2.1 m room with 1.4 m\u00b2 of glass and stone behaves like a 9.2 m\u00b3 room, ' +
  'so it needs at least 9.2 kW.');
assert.deepEqual(shipped.warnings, [], 'no warning for a normal room');

// The log factor multiplies the air volume but not the glass allowance.
const log = run({ len: '2.4', wid: '2.0', hgt: '2.2', glass: '1.5', wall: 'log' });
near(log.effectiveM3, 2.4 * 2.0 * 2.2 * 1.5 + 1.5 * 1.2, 'log equivalent volume');
assert.equal(log.labelText, '\u00d7 1.5');
assert.equal(log.minKw, 17.64);

// ---- The same room expressed in feet must agree with the metric answer.
const metric = run({ len: '1.8288', wid: '1.524', hgt: '2.1336', glass: '1.3935456' });
const imperial = run({ len: '6', wid: '5', hgt: '7', glass: '15', unit: 'ft' });
near(imperial.volumeM3, metric.volumeM3, 'feet and metres agree on volume', 1e-9);
near(imperial.effectiveM3, metric.effectiveM3, 'feet and metres agree on the answer', 1e-9);
assert.equal(imperial.headline,
  'A 6 \u00d7 5 \u00d7 7 ft room with 15 ft\u00b2 of glass and stone behaves like a 269 ft\u00b3 room, ' +
  'so it needs at least 7.6 kW.');
assert.ok(imperial.volumeText.endsWith('ft\u00b3'), 'cubic feet on the card');

// ---- Warnings at both ends of the range.
assert.equal(run({ len: '8', wid: '5', hgt: '2', glass: '0' }).warnings.length, 1,
  'a very large room warns about commercial heaters');
assert.ok(run({ len: '8', wid: '5', hgt: '2', glass: '0' }).warnings[0].includes('30 kW'),
  'the commercial warning names the rating');
assert.equal(run({ len: '0.9', wid: '0.9', hgt: '1.2', glass: '0' }).warnings.length, 1,
  'a very small room warns about the model minimum');
assert.equal(run({ len: '1.2', wid: '1.2', hgt: '2.0', glass: '0.5' }).warnings.length, 0,
  '3.5 m3 is past the small-room warning');

// ---- The sensitivity table: sorted, includes the entered area exactly once,
// and every row follows the same rule.
const table = run({});
assert.deepEqual(S.compute(input({ glass: '0' })).scenarios.map((row) => row.glassM2),
  [0, 1, 2, 4, 6], 'the default spread by glass area');
assert.equal(table.scenarios.filter((row) => row.current).length, 1, 'one row marked as the room');
const marked = table.scenarios.find((row) => row.current);
assert.equal(marked.glassM2, 1.4, 'the marked row is the entered glass area');
assert.equal(marked.volumeText, '9.2 m\u00b3');
near(marked.glassM2 * S.GLASS_FACTOR + 7.56, 9.24, 'table rows follow the rule');
const sortedAreas = table.scenarios.map((row) => row.glassM2);
assert.deepEqual(sortedAreas, sortedAreas.slice().sort((a, b) => a - b), 'table is ordered');
const feetTable = S.compute(input({ len: '6', wid: '5', hgt: '7', glass: '15', unit: 'ft' })).scenarios;
const feetAreas = [0, 10, 15, 25, 50, 75]
  .map((area) => Math.round(area * S.FT2 * 1000) / 1000)
  .sort((left, right) => left - right);
assert.deepEqual(feetTable.map((row) => row.glassM2), feetAreas, 'feet table uses square-foot steps');

// ---- Refusals, one per failure path.
assert.equal(failure({ len: '' }), 'Enter the room length.');
assert.equal(failure({ wid: ' ' }), 'Enter the room width.');
assert.equal(failure({ hgt: '' }), 'Enter the ceiling height.');
assert.equal(failure({ glass: '' }), 'Enter the glass and stone area, or 0.');
assert.equal(failure({ len: 'two' }), 'Enter the length as a number, such as 2.0 or 6.5.');
assert.equal(failure({ wid: '1.2.3' }), 'Enter the width as a number, such as 1.8 or 6.');
assert.equal(failure({ hgt: '0' }), 'Enter a ceiling height between 1.2 and 4 m (4 and 13 ft).');
assert.equal(failure({ len: '0.8' }), 'Enter a length between 0.9 and 8 m (3 and 26 ft).');
assert.equal(failure({ hgt: '4.5' }), 'Enter a ceiling height between 1.2 and 4 m (4 and 13 ft).');
assert.equal(failure({ glass: '-1' }), 'Enter a glass and stone area of 0 or more.');
assert.equal(failure({ len: '1', wid: '1', hgt: '2', glass: '10.1' }),
  "The glass and stone area cannot exceed the room's total surface area of 10 m\u00b2.");
assert.equal(failure({ unit: 'yd' }), 'Choose metres or feet.');
assert.equal(failure({ wall: 'brick' }), 'Choose insulated panel walls or bare log walls.');
assert.equal(failure({ len: '8', wid: '5', hgt: '2.01', glass: '0' }),
  'This calculator covers hot rooms up to 80 m\u00b3 (2,800 ft\u00b3).');

// ---- Catalog: one public low-risk record with sources and documented cases.
const rawCatalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = rawCatalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record');
assert.equal(record.name, 'Sauna Heater Size Calculator');
assert.equal(record.category, 'Home Systems');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.ok(record.description.length > 150, 'a descriptive summary');
assert.ok(typeof record.method === 'string' && record.method.length > 500, 'a method note');
assert.ok(record.sources.length >= 2, 'at least two sources');
for (const source of record.sources) {
  assert.ok(source.title.length > 20, 'source title');
  assert.match(source.url, /^https:\/\//);
}
assert.ok(record.sources.some((source) => /Harvia/.test(source.title)), 'the sizing-rule source');
assert.ok(record.sources.some((source) => /brochure/.test(source.title)), 'the printed rule source');
assert.ok(record.testCases.length >= 25, 'documented cases');
assert.equal(record.testCases.filter((testCase) => testCase.expectedError).length, 14, 'fourteen refusals');
assert.equal(rawCatalog.tools.filter((tool) => tool.slug === slug).length, 1, 'slug unique');

const aliases = record.aliases.map((alias) => alias.toLowerCase());
assert.equal(new Set(aliases).size, 3, 'three searchable alias phrases');
for (const tool of rawCatalog.tools) {
  if (tool.slug === slug) continue;
  assert.notEqual(tool.name.toLowerCase(), record.name.toLowerCase(), `name clash with ${tool.slug}`);
  const otherAliases = (tool.aliases || []).map((alias) => alias.toLowerCase());
  for (const alias of aliases) {
    assert.ok(!otherAliases.includes(alias), `alias ${alias} clashes with ${tool.slug}`);
  }
  assert.ok(!(tool.tags || []).includes('sauna'), `tag clash with ${tool.slug}`);
}

let replayed = 0;
for (const testCase of record.testCases) {
  if (testCase.expectedError) {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    replayed += 1;
    continue;
  }
  const result = S.compute(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    near(result[key], expected, `${testCase.name}: ${key}`);
  }
  replayed += 1;
}
assert.equal(replayed, record.testCases.length, 'every catalog case replayed');

// ---- Page contract: shared assets, labelled controls, explicit button types,
// no network references and no markup sinks.
assert.equal((html.match(/<h1\b/g) || []).length, 1, 'one page heading');
assert.ok(html.includes('/assets/style.css'), 'shared stylesheet');
assert.ok(html.includes('/assets/app.js'), 'shared shell');
assert.ok(html.includes('<div id="site-header"></div>'), 'shared header mount');
assert.ok(!/https?:\/\//.test(html), 'no network references on the page');
assert.ok(!/innerHTML|outerHTML|document\.write/.test(html), 'no markup sinks');
for (const id of ['in-len', 'in-wid', 'in-hgt', 'in-glass', 'in-unit', 'in-wall', 'out', 'err', 'rows', 'presets']) {
  assert.ok(html.includes(`id="${id}"`), `control ${id}`);
}
for (const match of html.match(/<(?:input|select)\b[^>]*>/g) || []) {
  const id = (match.match(/id="([^"]+)"/) || [])[1];
  assert.ok(id && html.includes(`for="${id}"`), `label for ${id}`);
}
for (const match of html.match(/<button\b[^>]*>/g) || []) {
  assert.ok(/type="(?:button|submit|reset)"/.test(match), `button type: ${match}`);
}
assert.ok(/id="in-len"[^>]*inputmode="decimal"/.test(html), 'numeric keyboard on mobile');
assert.ok(html.includes('els.form.addEventListener("submit"'), 'the form submits to a recalculation');
assert.ok(html.includes('addEventListener("change", render)'), 'every control recalculates as it changes');
assert.ok(html.includes('aria-live="polite"'), 'results announce themselves');
assert.ok(html.includes('textContent'), 'results are written as text, not markup');
assert.ok(html.includes('convertField'), 'switching units converts the entered values');

console.log(slug + ': rule arithmetic, both unit systems, ' + table.scenarios.length +
  ' table rows, ' + replayed + ' catalog cases, 14 refusals and page contract OK');
