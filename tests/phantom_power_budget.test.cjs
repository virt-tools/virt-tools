/* Phantom power budget: the fixture comes from a separate Python oracle solved in
   exact rational arithmetic from the P48 feed of 6.81 kOhm per leg (3405 Ohm in
   parallel) plus the out-and-back cable resistance. The suite replays it, checks
   the published worked figures from the ESP phantom power note, proves the
   linearity and cable identities, pins the page contract and the catalog record,
   and keeps the catalog totals and the Audio count honest. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'phantom-power-budget';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* phantcore:start */';
const endMarker = '/* phantcore:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = PhantomCore;', sandbox);
const C = sandbox.module.exports;

const fixture = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/phantom_power_budget_vectors.json'), 'utf8'));
const near = (actual, expected, label, tolerance) => {
  const tol = tolerance === undefined ? 1e-9 : tolerance;
  assert.ok(Number.isFinite(actual), label + ': ' + actual + ' is not a finite number');
  assert.ok(Math.abs(actual - expected) <= tol * Math.max(1, Math.abs(expected)),
    label + ': ' + actual + ' is not within ' + tol + ' of ' + expected);
};
const run = (input) => C.estimate(input);
const failure = (input) => {
  try { C.estimate(input); } catch (error) { return error.message; }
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

// ---- The P48 constants the page models and the ranges it accepts.
assert.equal(C.FEED_EACH, 6810, 'each leg feeds through 6.81 kOhm');
assert.equal(C.RATED_MA, 10, 'the standard allows 10 mA per microphone');
assert.equal(JSON.stringify(C.SWEEP), JSON.stringify([1, 2, 4, 6, 8, 10]));
assert.equal(JSON.stringify(C.LIMITS), JSON.stringify({
  supply: [40, 52], current: [0.2, 14], length: [1, 500], resistance: [1, 60], minVoltage: [1, 47],
}));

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

// ---- The published worked figures from the ESP note: 14 mA short circuit,
// 11 mA into a 10 V load, and 14 V at 10 mA on a 48 V supply.
const base = (current) => run({ supply: '48', current: String(current), length: '1', resistance: '1', minVoltage: '10' });
near(base(4).shortCurrentMa, 14.0969162996, 'the short-circuit current is the supply over 3405 ohm');
near(base(11.16).voltage, 10, 'a 10 V load can draw about 11 mA', 0.003);
near(base(10).voltage, 13.95, 'a 10 mA microphone sees about 14 V', 0.001);
near(base(10).powerMw, base(10).voltage * 10, 'power is volts times amps');

// ---- Identities: the feed is the parallel pair, the cable counts twice, the
// voltage falls linearly with current, and the power is V times I.
const feed = 6810 / 2;
for (const [supply, current, length, resistance, minVoltage] of [
  [48, 4, 25, 8.5, 10], [44, 2, 120, 13, 9], [52, 6, 200, 20, 30], [48, 8, 60, 30, 10],
]) {
  const out = run({ supply: String(supply), current: String(current), length: String(length), resistance: String(resistance), minVoltage: String(minVoltage) });
  near(out.feedOhms, feed, 'the feed is 6.81 kOhm per leg in parallel');
  near(out.cableOhms, 2 * length * resistance / 100, 'the cable resistance counts out and back');
  near(out.loopOhms, feed + out.cableOhms, 'the loop is the feed plus the cable');
  near(out.voltage, supply - current / 1000 * out.loopOhms, 'voltage is the supply less the loop drop');
  near(out.feedDrop + out.cableDrop, supply - out.voltage, 'the two drops account for the whole loss');
  near(out.powerMw, out.voltage * current, 'power is volts times milliamps');
  near(out.loopCurrentMa, supply / out.loopOhms * 1000, 'the loop current ceiling is the supply over the loop');
  near(out.maxLengthM, Math.max(0, (supply - minVoltage - current / 1000 * feed) / (2 * current / 1000 * resistance / 100)),
    'the longest cable solves the same expression for length');
  assert.equal(out.flags.overCurrent, current > 10, 'more than 10 mA is flagged');
  assert.equal(out.flags.lowVoltage, out.voltage < minVoltage, 'a voltage below the minimum is flagged');
  assert.equal(out.flags.cableDrop, out.cableDrop > 1, 'more than a volt in the cable is flagged');
  assert.equal(out.sweep.length, 6, 'six current rows');
  for (const row of out.sweep) {
    near(row.voltage, Math.max(0, supply - row.currentMa / 1000 * out.loopOhms), 'a row follows the same loop');
    near(row.powerMw, row.voltage * row.currentMa, 'a row power is volts times milliamps');
  }
}

// ---- Doubling the current doubles both drops and costs twice the volts.
const four = run({ supply: '48', current: '4', length: '100', resistance: '13', minVoltage: '10' });
const eight = run({ supply: '48', current: '8', length: '100', resistance: '13', minVoltage: '10' });
near(eight.feedDrop, four.feedDrop * 2, 'the feed drop doubles');
near(eight.cableDrop, four.cableDrop * 2, 'the cable drop doubles');
near(four.voltage - eight.voltage, four.feedDrop + four.cableDrop, 'the extra loss is the doubled drop');
assert.ok(eight.voltage < four.voltage, 'a heavier draw leaves fewer volts');

// ---- The reported longest cable is the crossover: at that length the
// microphone lands on its minimum, and a metre more falls short.
const cross = run({ supply: '48', current: '4', length: '10', resistance: '60', minVoltage: '34' });
assert.ok(cross.maxLengthM > 0, 'this case has a finite length');
const atLimit = run({ supply: '48', current: '4', length: String(cross.maxLengthM), resistance: '60', minVoltage: '34' });
near(atLimit.voltage, 34, 'at the reported length the voltage is the minimum', 1e-6);
assert.equal(atLimit.flags.lowVoltage, false, 'the crossover is not flagged');
const past = run({ supply: '48', current: '4', length: String(cross.maxLengthM + 1), resistance: '60', minVoltage: '34' });
assert.ok(past.flags.lowVoltage, 'one metre more falls below the minimum');

// ---- A loop that cannot pass the current reports no volts at all.
const starved = run({ supply: '48', current: '14', length: '500', resistance: '60', minVoltage: '10' });
assert.equal(starved.flags.starved, true, 'the loop is flagged starved');
assert.equal(starved.voltage, 0, 'no voltage reaches the microphone');
assert.equal(starved.powerMw, 0, 'no power is delivered');
assert.ok(starved.loopCurrentMa < 14, 'the loop ceiling is below the draw');

// ---- The page contract: labelled fields, live result, no request, no storage.
assert.match(html, /<label class="f" for="supply">/, 'the supply has a label');
assert.match(html, /<label class="f" for="current">/, 'the current has a label');
assert.match(html, /<label class="f" for="length">/, 'the cable length has a label');
assert.match(html, /<label class="f" for="resistance">/, 'the resistance has a label');
assert.match(html, /<label class="f" for="minvoltage">/, 'the minimum voltage has a label');
assert.match(html, /id="pp-out"[^>]*aria-live="polite"/, 'the result is announced');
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
assert.equal(record.name, 'Phantom Power Budget');
assert.equal(record.category, 'Audio');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.icon, '🔌');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.tags.includes('phantom-power') && record.tags.includes('p48'), 'tags name the job');
assert.ok(record.aliases.includes('P48 Power Budget'), 'aliases cover the search spelling');
assert.ok(record.aliases.length >= 6, 'aliases cover the search spellings');
assert.ok(record.method.length > 1500, 'method records the relations and the limits');
assert.ok(record.method.includes('3405') && record.method.includes('6.81') && record.method.includes('10 mA'),
  'method states the feed resistance and the rated current');
assert.equal(record.sources.length, 3, 'the standard, the worked figures and the minimum voltage are cited');
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url)), 'sources are absolute https URLs');
assert.ok(record.sources.some((source) => /wikipedia\.org\/wiki\/Phantom_power/.test(source.url)), 'the standard is cited');
assert.ok(record.sources.some((source) => /sound-au\.com\/articles\/p-48\.htm/.test(source.url)),
  'the worked figures are cited');
assert.ok(record.sources.some((source) => /schoeps\.de\//.test(source.url)), 'the per-microphone minimum is cited');
assert.ok(!/\bbearer\b/i.test(JSON.stringify(record)), 'no feedback identifiers');

assert.equal(catalog.tools.length, 2911, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2649, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Audio').length, 73, 'Audio count');

// ---- Every catalog case replays through the same core the page uses.
for (const item of record.testCases) {
  if (item.expectedError) {
    assert.equal(failure(item.input), item.expectedError, '[' + item.name + '] expected "' + item.expectedError + '"');
  } else {
    compare(run(item.input), item.expected, '[' + item.name + ']');
  }
}
assert.equal(record.testCases.length, 36, 'the catalog carries the golden, boundary and validation cases');

// ---- The page refuses the ends of the range by name rather than guessing.
assert.equal(failure({ supply: '53', current: '4', length: '25', resistance: '8.5', minVoltage: '10' }),
  'The supply voltage must be between 40 and 52 V.');
assert.equal(failure({ supply: '45', current: '4', length: '25', resistance: '8.5', minVoltage: '45' }),
  'The minimum voltage must be below the supply voltage.');
console.log('phantom power budget: ok');
