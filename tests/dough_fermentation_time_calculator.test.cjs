/* Dough fermentation time calculator: the Q10 time scaling, unit handling,
   refusal messages, the warning set, catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'dough-fermentation-time-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* dough-fermentation-core:start */';
const endMarker = '/* dough-fermentation-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = DoughFermentationCore;', sandbox);
const C = sandbox.module.exports;

const text = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => text(C.adjust(input));
const failure = (input) => {
  try { C.adjust(input); } catch (error) { return error.message; }
  return null;
};
const base = { minutes: 240, reference: 24, target: 18, q10: 2.5, unit: 'c' };
const withInput = (patch) => Object.assign({}, base, patch);

// ---- Exported contract.
assert.equal(Array.from(C.LIMITS.minutes).join(','), '10,4320');
assert.equal(Array.from(C.LIMITS.celsius).join(','), '5,40');
assert.equal(Array.from(C.LIMITS.q10).join(','), '1.5,3.5');
assert.equal(C.DEFAULT_Q10, 2.5);
assert.equal(Array.from(C.LADDER.c).join(','), '16,20,24,28,32');
assert.equal(Array.from(C.LADDER.f).join(','), '60,65,70,75,80');
assert.ok(Object.keys(C.MESSAGES).length >= 6, 'the warnings are exported');

// ---- The Q10 rule: time scales as Q10 ** ((Tref - Ttarget) / 10).
const defaultCase = run(base);
assert.equal(defaultCase.timeLabel, '6 h 56 min');
assert.equal(defaultCase.ratioText, '1.733');
assert.equal(defaultCase.paceText, '-42.3 %');
assert.equal(defaultCase.predicted.toFixed(3), '415.887');
assert.equal(defaultCase.warnings.length, 0, 'the default example warns about nothing');
assert.equal(defaultCase.ladder.length, 5);
assert.equal(defaultCase.ladder[0].temp, 16);
assert.equal(defaultCase.ladder[4].temp, 32);
assert.equal(defaultCase.ladder.map((row) => row.label).join(' | '),
  '8 h 20 min | 5 h 46 min | 4 h 00 min | 2 h 46 min | 1 h 55 min');
for (let index = 1; index < defaultCase.ladder.length; index += 1) {
  assert.ok(defaultCase.ladder[index].minutes < defaultCase.ladder[index - 1].minutes,
    'the ladder shortens as the dough warms');
}

// Rate and time are reciprocal, and no step leaves the multiplier unchanged.
for (const q of [1.5, 2, 2.5, 3, 3.5]) {
  for (const target of [5, 15, 22, 30, 40]) {
    const result = run(withInput({ q10: q, target }));
    assert.ok(Math.abs(result.ratio * result.speed - 1) < 1e-12, 'ratio and speed are reciprocal');
  }
}
assert.equal(run(withInput({ target: 24 })).ratioText, '1');
assert.equal(run(withInput({ target: 24 })).pacePercent, 0);

// A 10 °C step moves the time by exactly Q10.
const step = run(withInput({ reference: 20, target: 30, q10: 2.5 }));
assert.ok(Math.abs(step.ratio - 0.4) < 1e-12, '10 °C warmer is a 1/Q10 time');
const back = run(withInput({ reference: 30, target: 20, q10: 2.5 }));
assert.ok(Math.abs(back.ratio - 2.5) < 1e-12, '10 °C cooler is a Q10 time');

// ---- Formatting and parsing.
assert.equal(C.timeLabel(4), '4 min');
assert.equal(C.timeLabel(0.4), '<1 min');
assert.equal(C.timeLabel(59.6), '1 h 00 min');
assert.equal(C.timeLabel(6232), '103 h 52 min');
assert.equal(run(withInput({ q10: '2,5', reference: '24,0' })).timeLabel, '6 h 56 min', 'decimal commas are accepted');
assert.equal(run(withInput({ minutes: ' 240 ' })).timeLabel, '6 h 56 min', 'outer spaces are trimmed');

// ---- Fahrenheit is converted before the rule is applied and shown back.
const fahrenheit = run(withInput({ unit: 'f', reference: 75, target: 65 }));
assert.equal(fahrenheit.unit, 'f');
assert.equal(fahrenheit.symbol, '°F');
assert.equal(fahrenheit.timeLabel, '6 h 39 min');
assert.equal(fahrenheit.ladder.map((row) => row.temp).join(','), '60,65,70,75,80');
assert.ok(Math.abs(fahrenheit.referenceC - 23.88888888888889) < 1e-12);
assert.ok(Math.abs(fahrenheit.targetC - 18.333333333333332) < 1e-12);
assert.equal(failure(withInput({ unit: 'f', reference: 75, target: 40 })), 'Target dough temperature must be between 41 and 104 °F.');
assert.equal(failure(withInput({ unit: 'f', reference: 105 })), 'Reference dough temperature must be between 41 and 104 °F.');
assert.equal(run(withInput({ unit: 'celsius' })).timeLabel, defaultCase.timeLabel, 'the unit name is accepted');

// ---- Warnings cover both ends of the band, the reference, the factor and long runs.
const cold = run(withInput({ minutes: 480, reference: 18, target: 6 }));
assert.equal(cold.warnings.length, 2, 'cold retard: cold and past a day');
assert.ok(/Below 15 °C/.test(cold.warnings[0]));
assert.ok(/past 24 hours/.test(cold.warnings[1]));
const warm = run(withInput({ target: 34 }));
assert.equal(warm.warnings.length, 1);
assert.ok(/Above 32 °C/.test(warm.warnings[0]));
const coolReference = run(withInput({ reference: 14, target: 20 }));
assert.ok(coolReference.warnings.some((warning) => /reference temperature is outside/.test(warning)));
const wide = run(withInput({ reference: 40, target: 20 }));
assert.ok(wide.warnings.some((warning) => /wider than 15 °C/.test(warning)));
const narrow = run(withInput({ q10: 1.5 }));
assert.equal(narrow.warnings.length, 1);
assert.ok(/outside 2 to 3/.test(narrow.warnings[0]));
const tripling = run(withInput({ q10: 3 }));
assert.equal(tripling.warnings.length, 0, 'a factor of 3 is inside the reference range');

// ---- Refusals name the field and use the entered unit.
assert.equal(failure({}), 'Enter the reference time in minutes.');
assert.equal(failure(withInput({ minutes: '' })), 'Enter the reference time in minutes.');
assert.equal(failure(withInput({ minutes: 'soon' })), 'Reference time must be a number in minutes.');
assert.equal(failure(withInput({ minutes: 9 })), 'Reference time must be between 10 and 4320 minutes.');
assert.equal(failure(withInput({ minutes: 4321 })), 'Reference time must be between 10 and 4320 minutes.');
assert.equal(failure(withInput({ reference: '' })), 'Enter the reference dough temperature.');
assert.equal(failure(withInput({ target: 'abc' })), 'Target dough temperature must be a number in °C.');
assert.equal(failure(withInput({ target: 41 })), 'Target dough temperature must be between 5 and 40 °C.');
assert.equal(failure(withInput({ target: '1e1' })), 'Target dough temperature must be a number in °C.', 'exponent notation is refused');
assert.equal(failure(withInput({ q10: '' })), 'Enter the Q10 factor.');
assert.equal(failure(withInput({ q10: 4 })), 'Q10 factor must be between 1.5 and 3.5.');
assert.equal(failure(withInput({ q10: 1 })), 'Q10 factor must be between 1.5 and 3.5.');
assert.equal(failure(withInput({ unit: 'kelvin' })), 'Choose Celsius or Fahrenheit.');

// ---- The catalog record matches the page and every catalog case replays.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const records = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(records.length, 1, 'exactly one catalog record');
const record = records[0];
assert.equal(record.name, 'Dough Fermentation Time Calculator');
assert.equal(record.category, 'Food');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.ok(Array.isArray(record.sources) && record.sources.length === 2, 'two sources');
for (const source of record.sources) {
  assert.ok(source.title && source.title.length > 40, 'source title is specific');
  assert.ok(/^https:\/\//.test(source.url), 'source URL is https');
}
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
assert.equal(catalog.tools.length, 2845, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2584, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Food').length, 70, 'Food count');

const pick = (result, key) => {
  switch (key) {
    case 'timeLabel': return result.timeLabel;
    case 'ratioText': return result.ratioText;
    case 'paceText': return result.paceText;
    case 'warnings': return result.warnings.length;
    case 'ladderText': return result.ladder.map((row) => row.temp + ':' + row.label).join(' | ');
    default: throw new Error('unknown expected key: ' + key);
  }
};
let replayed = 0;
for (const testCase of record.testCases) {
  const input = testCase.input;
  if (testCase.kind === 'validation' || testCase.expected.error) {
    assert.equal(failure(input), testCase.expected.error, testCase.name);
    replayed += 1;
    continue;
  }
  const result = C.adjust(input);
  for (const [key, want] of Object.entries(testCase.expected)) {
    assert.equal(pick(result, key), want, testCase.name + ': ' + key);
  }
  replayed += 1;
}
assert.equal(replayed, record.testCases.length);
assert.equal(record.testCases.length, 16, 'sixteen catalog cases');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'golden').length, 8);
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'boundary').length, 4);
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'validation').length, 4);

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 8, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
for (const id of ['ref-minutes', 'ref-temp', 'target-temp', 'q10', 'unit']) {
  assert.ok(new RegExp('<label[^>]*for="' + id + '"').test(html), 'control has a visible label: ' + id);
}
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls and buttons keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/<input type="text" id="ref-minutes"/.test(html), 'the reference time is a text field');
assert.ok(/<select id="unit"/.test(html), 'the unit is a select');
assert.ok(/<option value="c" selected>/.test(html), 'Celsius is the default');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage\s*[.\[]|sessionStorage\s*[.\[]|indexedDB\s*[.\[]|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');

console.log('dough fermentation time calculator: Q10 scaling, unit conversion, ' +
  record.testCases.length + ' catalog cases, warnings and the page contract pass');
