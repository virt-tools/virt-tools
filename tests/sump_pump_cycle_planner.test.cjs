/* Sump pump cycling: the fixture comes from a separate Python reference that
   balances the steady-state flows (drawdown volume over the net removal rate
   for the run time, drawdown over the inflow for the refill), plus the
   identities that follow from that balance and the page and catalog
   contracts. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'sump-pump-cycle-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* sumpcore:start */';
const endMarker = '/* sumpcore:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = SumpCore;', sandbox);
const C = sandbox.module.exports;

const fixture = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/sump_pump_cycle_vectors.json'), 'utf8'));
const near = (actual, expected, label, tolerance) => {
  const tol = tolerance === undefined ? 1e-9 : tolerance;
  assert.ok(Number.isFinite(actual), label + ': ' + actual + ' is not a finite number');
  assert.ok(Math.abs(actual - expected) <= tol * Math.max(1, Math.abs(expected)),
    label + ': ' + actual + ' is not within ' + tol + ' of ' + expected);
};
const run = (input) => C.plan(input);
const failure = (input) => {
  try { C.plan(input); } catch (error) { return error.message; }
  return null;
};
const compare = (actual, expected, label) => {
  for (const key of Object.keys(expected)) {
    if (typeof expected[key] === 'number') {
      near(actual[key], expected[key], label + ' ' + key);
    } else {
      assert.equal(actual[key], expected[key], label + ' ' + key);
    }
  }
  assert.deepEqual(Object.keys(actual).sort(), Object.keys(expected).sort(), label + ' fields');
};

// ---- The limits and units the page turns on.
assert.equal(JSON.stringify(C.LIMITS), JSON.stringify({
  metric: { dim: [5, 500], travel: [1, 200], rate: [0, 10000] },
  us: { dim: [2, 200], travel: [0.5, 80], rate: [0, 20000] }
}));
assert.equal(C.UNITS.metric.volume, 'L');
assert.equal(C.UNITS.us.volume, 'gal');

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

// ---- Identities: the drawdown is the area times the travel, the run time is
// the drawdown over the net removal, the refill is the drawdown over the
// inflow, the cycle is their sum, and in steady state the duty cycle is the
// inflow over the pump rate.
for (const unit of ['metric', 'us']) {
  const divisor = unit === 'metric' ? 1000 : 231;
  const rateScale = unit === 'metric' ? 1 : 1 / 60;
  for (const [pump, inflow] of [[60, 10], [45, 30], [25.5, 25], [2000, 60], [900, 300], [1200, 0]]) {
    for (const [diameter, travel] of [[60, 20], [5, 1], [500, 200]]) {
      if (unit === 'us' && (diameter < 2 || diameter > 200)) continue;
      const out = run({ shape: 'circle', unit, diameter: String(diameter), travel: String(travel), inflow: String(inflow), pump: String(pump) });
      near(out.area, Math.PI * diameter * diameter / 4, 'circle area');
      near(out.volume, out.area * travel / divisor, 'drawdown volume');
      const net = (pump - inflow) * rateScale;
      assert.equal(out.canKeepUp, net > 1e-9, 'keep-up verdict follows the net rate');
      if (out.canKeepUp) {
        near(out.runMinutes, out.volume / net, 'run time is the drawdown over the net rate');
        if (inflow > 0) {
          near(out.refillMinutes, out.volume / (inflow * rateScale), 'refill time is the drawdown over the inflow');
          near(out.cycleMinutes, out.runMinutes + out.refillMinutes, 'cycle is run plus refill');
          near(out.cyclesPerHour, 60 / out.cycleMinutes, 'cycles per hour is 60 over the cycle');
          near(out.duty, out.runMinutes / out.cycleMinutes, 'duty is the run share');
          near(out.duty, inflow / pump, 'steady-state duty is the inflow over the pump rate');
          near(out.dailyRunHours, 24 * inflow / pump, 'daily run hours follow the duty');
        } else {
          assert.equal(out.refillMinutes, null, 'no inflow means no refill');
          assert.equal(out.cycleMinutes, null, 'no refill means no cycle');
          assert.equal(out.cyclesPerHour, 0, 'no inflow means no cycling');
          assert.equal(out.duty, 0, 'no inflow means no duty');
        }
      } else {
        assert.equal(out.runMinutes, null, 'a pump that cannot keep up has no run time');
        assert.equal(out.duty, 1, 'a basin that never empties is running all the time');
      }
    }
  }
}

// ---- A rectangular basin is length times width, and the two unit systems
// scale the same geometry consistently.
const rect = run({ shape: 'rectangle', unit: 'metric', length: '50', width: '40', travel: '15', inflow: '5', pump: '40' });
near(rect.area, 2000, 'rectangle area');
near(rect.volume, 30, 'rectangle drawdown');
const metricSame = run({ shape: 'circle', unit: 'metric', diameter: '10', travel: '1', inflow: '1', pump: '3' });
const usSame = run({ shape: 'circle', unit: 'us', diameter: '10', travel: '1', inflow: '60', pump: '180' });
near(usSame.volume, metricSame.volume * 1000 / 231, 'an inch cubed is 1/231 of a gallon', 1e-9);

// ---- A pump that cannot outpace the inflow never empties, and a one-minute
// run is the boundary the page calls short cycling.
const flooded = run({ shape: 'circle', unit: 'metric', diameter: '60', travel: '20', inflow: '60', pump: '60' });
assert.equal(flooded.canKeepUp, false, 'equal rates do not empty the basin');
assert.equal(flooded.duty, 1, 'an unfillable basin runs continuously');
const justUnder = run({ shape: 'rectangle', unit: 'metric', length: '50', width: '40', travel: '15', inflow: '5', pump: '7.9' });
assert.ok(justUnder.runMinutes > 10, 'a pump barely above the inflow runs for a long time');
const justEnough = run({ shape: 'rectangle', unit: 'metric', length: '80', width: '60', travel: '10', inflow: '200', pump: '300' });
assert.ok(justEnough.runMinutes < 1, 'the 80 x 60 basin empties in under a minute');

// ---- The page contract: labelled fields, live result, no network.
assert.match(html, /<label class="f" for="shape">/, 'the shape has a label');
assert.match(html, /<label class="f" for="diameter">/, 'the diameter has a label');
assert.match(html, /<label class="f" for="length">/, 'the length has a label');
assert.match(html, /<label class="f" for="width">/, 'the width has a label');
assert.match(html, /<label class="f" for="travel">/, 'the float travel has a label');
assert.match(html, /<label class="f" for="inflow">/, 'the inflow has a label');
assert.match(html, /<label class="f" for="pump">/, 'the pump rate has a label');
assert.match(html, /<label class="f" for="unit">/, 'the unit has a label');
assert.match(html, /id="sump-out"[^>]*aria-live="polite"/, 'the result is announced');
assert.match(html, /role="alert"/, 'the error is announced');
assert.match(html, /id="reset"/, 'there is a reset');
assert.match(html, /inputmode="decimal"/, 'the fields ask for a decimal keyboard');
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|https?:\/\//.test(html.replace(/href="\/assets\//g, '')),
  'the page makes no request and stores nothing');

// ---- The catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'the catalog lists the tool');
assert.equal(record.name, 'Sump Pump Cycle Planner');
assert.equal(record.category, 'Home Systems');
assert.equal(record.subcategory, 'Planning');
assert.equal(record.icon, '🌀');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.tags.includes('sump-pump') && record.tags.includes('short-cycling'), 'tags name the job');
assert.ok(record.aliases.includes('Sump Pump Cycling Calculator'), 'aliases cover the search spelling');
assert.ok(record.aliases.length >= 6, 'aliases cover the search spellings');
assert.ok(record.method.length > 1500, 'method records the relations and the limits');
assert.ok(record.method.includes('231') && record.method.includes('24 times the duty cycle'), 'method states the conversions and the daily total');
assert.equal(record.sources.length, 0, 'bespoke arithmetic carries no invented citation');
assert.ok(!/\bbearer\b/i.test(JSON.stringify(record)), 'no feedback identifiers');

assert.equal(catalog.tools.length, 2756, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2495, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Home Systems').length, 67, 'Home Systems count');

// ---- Every catalog case replays through the same core the page uses.
for (const item of record.testCases) {
  if (item.expectedError) {
    assert.equal(failure(item.input), item.expectedError, '[' + item.name + '] expected "' + item.expectedError + '"');
  } else {
    compare(run(item.input), item.expected, '[' + item.name + ']');
  }
}
assert.equal(record.testCases.length, 36, 'the catalog carries the golden, boundary and validation cases');

// ---- The page refuses the ends of the range by name rather than planning
// with them.
assert.equal(failure({ shape: 'circle', unit: 'metric', diameter: '60', travel: '0', inflow: '10', pump: '60' }),
  'The float travel must be between 1 and 200 cm.');
assert.equal(failure({ shape: 'circle', unit: 'us', diameter: '18', travel: '8', inflow: '60', pump: '20001' }),
  'The pump discharge rate must be between 0 and 20000 gal/h.');
console.log('sump pump cycle planner: ok');
