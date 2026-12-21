/* WIP & cycle time calculator: Little's law in both directions, the WIP limit
   that holds a target, the flow efficiency, the seeded round trips through the
   inverses, the limits, the refusals, the catalog cases and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'wip-cycle-time-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* wcc-core:start */';
const endMarker = '/* wcc-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = WipCycleCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const near = (actual, expected, label, tolerance) => {
  const limit = tolerance === undefined ? 1e-9 : tolerance;
  const scale = Math.max(1, Math.abs(expected));
  assert.ok(Math.abs(actual - expected) <= limit * scale,
    label + ': ' + actual + ' is not within ' + limit + ' of ' + expected);
};
const solve = (input) => plain(C.describe(input));
const failure = (input) => {
  try { C.describe(input); } catch (error) { return error.message; }
  return null;
};
const base = { mode: 'cycle', wip: '12', throughput: '8', cycle: '10', touch: '20' };

// ---- Constants and the exported surface.
assert.deepEqual(plain(C.MODES), ['cycle', 'limit', 'rate']);
assert.equal(C.MIN_WIP, 0.1);
assert.equal(C.MAX_WIP, 5000);
assert.equal(C.MIN_THROUGHPUT, 0.01);
assert.equal(C.MAX_THROUGHPUT, 5000);
assert.equal(C.MIN_CYCLE_DAYS, 0.1);
assert.equal(C.MAX_CYCLE_DAYS, 3650);
assert.equal(C.MAX_TOUCH_HOURS, 1000);
assert.equal(C.TABLE_ROWS, 12);
assert.equal(C.HOURS_PER_DAY, 24);
assert.equal(C.DAYS_PER_WEEK, 7);
assert.deepEqual(plain(Object.keys(C)).sort(), [
  'DAYS_PER_WEEK', 'HOURS_PER_DAY', 'MAX_CYCLE_DAYS', 'MAX_THROUGHPUT', 'MAX_TOUCH_HOURS',
  'MAX_WIP', 'MESSAGES', 'MIN_CYCLE_DAYS', 'MIN_THROUGHPUT', 'MIN_WIP', 'MODES', 'TABLE_ROWS',
  'buildRows', 'daysForWip', 'describe', 'flowEfficiency', 'isNumber', 'limitFor', 'round',
  'throughputFor', 'wipFor'
]);

// ---- The law itself: L = lambda W, in both directions.
near(C.daysForWip(12, 8), 10.5, 'the default cycle time');
near(C.daysForWip(5, 1680), 7 * 5 / 1680, 'five items at 1,680 a week');
near(C.wipFor(8, 10), 80 / 7, 'the WIP a ten-day target needs');
near(C.throughputFor(20, 5), 28, 'the throughput of twenty items in five days');
for (const [wip, throughput] of [[1, 7], [3.5, 2], [12, 8], [250, 0.5], [5000, 4999]]) {
  const days = C.daysForWip(wip, throughput);
  near(C.wipFor(throughput, days), wip, 'WIP round trip at ' + wip + '/' + throughput, 1e-12);
  near(C.throughputFor(wip, days), throughput, 'throughput round trip', 1e-12);
  near(throughput * (days / 7), wip, 'L = lambda W', 1e-12);
}

// ---- Doubling WIP doubles the cycle time; doubling throughput halves it.
const reference = C.daysForWip(12, 8);
near(C.daysForWip(24, 8), 2 * reference, 'twice the WIP is twice the cycle time', 1e-12);
near(C.daysForWip(12, 16), reference / 2, 'twice the throughput is half the cycle time', 1e-12);
near(C.daysForWip(1, 8), 7 / 8, 'each item in progress is worth 7 / lambda days', 1e-12);

// ---- The limit is the largest whole WIP whose cycle time stays at or under
// the target, and one more item always misses it.
near(C.limitFor(8, 10), 11, 'the floor of 80 / 7');
near(C.limitFor(7, 10), 10, 'an exact target is not rounded down again');
near(C.limitFor(12, 5), 8, 'the floor of 60 / 7');
for (const [throughput, target] of [[8, 10], [12, 5], [1, 3650], [5000, 0.1], [0.01, 3650]]) {
  const limit = C.limitFor(throughput, target);
  assert.ok(limit >= 1, 'a covered target keeps at least one item');
  assert.ok(C.daysForWip(limit, throughput) <= target + 1e-9,
    'the limit meets the target: ' + limit + ' at ' + throughput);
  assert.ok(C.daysForWip(limit + 1, throughput) > target - 1e-9,
    'one more item misses it: ' + limit + ' at ' + throughput);
}

// ---- Flow efficiency is active hours over the whole cycle time.
near(C.flowEfficiency(20, 10.5), 20 / 252, 'the default efficiency', 1e-12);
near(C.flowEfficiency(168, 7), 1, 'a fully active week is 100 per cent', 1e-12);
near(C.flowEfficiency(0, 10), 0, 'no active time is zero', 1e-12);

// ---- The article's worked examples, replayed in its own units.
const store = solve({ ...base, wip: '5', throughput: '1680', touch: '' });
near(store.cycleDays, 7 * 5 / 1680, 'the store: half an hour in days', 1e-12);
near(store.cycleDays * 24, 0.5, 'half an hour', 1e-12);
const counter = solve({ ...base, wip: '2', throughput: '1680', touch: '' });
near(counter.cycleDays * 24, 0.2, 'the counter: a fifth of an hour', 1e-12);
const response = solve({ ...base, wip: '10', throughput: '350', touch: '' });
near(response.cycleDays, 0.2, 'ten jobs at fifty a day', 1e-12);

// ---- The default answer.
const result = solve(base);
assert.equal(result.mode, 'cycle');
assert.equal(result.wip, 12);
assert.equal(result.throughput, 8);
near(result.cycleDays, 10.5, 'cycle time', 1e-12);
near(result.cycleWeeks, 1.5, 'cycle time in weeks', 1e-12);
near(result.throughputPerDay, 8 / 7, 'throughput per day', 1e-12);
near(result.daysPerItem, 0.875, 'days per extra item', 1e-12);
near(result.flowEfficiency, 20 / 252, 'flow efficiency', 1e-12);
assert.equal(result.limit, null);
assert.equal(result.targetDays, null);
assert.equal(result.touchHours, 20);
assert.equal(result.rows.length, 12);
assert.equal(result.rows[0].wip, 1);
near(result.rows[0].cycleDays, 7 / 8, 'one item in progress', 1e-12);
assert.equal(result.rows[11].current, true, 'the twelfth row is the current WIP');
for (let index = 1; index < result.rows.length; index += 1) {
  near(result.rows[index].cycleDays, result.rows[index - 1].cycleDays + 7 / 8,
    'each extra item adds the same days', 1e-12);
  if (result.rows[index].wip !== 12) assert.equal(result.rows[index].current, false);
}

// ---- A fractional WIP marks the nearest row but keeps its own cycle time.
const fractional = solve({ ...base, wip: '3.5', throughput: '2' });
near(fractional.cycleDays, 12.25, 'a fractional average', 1e-12);
assert.equal(fractional.rows.filter((row) => row.current).length, 1, 'one current row');
assert.equal(fractional.rows.find((row) => row.current).wip, 4, 'the nearest whole row');

// ---- A WIP past the table marks no row.
const beyond = solve({ ...base, wip: '40', throughput: '6' });
assert.equal(beyond.rows.filter((row) => row.current).length, 0, 'no row past twelve');

// ---- The limit mode reports the flow at the limit, not the target.
const limited = solve({ mode: 'limit', wip: '12', throughput: '8', cycle: '10', touch: '' });
assert.equal(limited.mode, 'limit');
assert.equal(limited.limit, 11);
assert.equal(limited.wip, null);
near(limited.targetDays, 10, 'the target is kept', 1e-12);
near(limited.cycleDays, 77 / 8, 'the cycle time at the limit', 1e-12);
near(limited.cycleWeeks, 11 / 8, 'in weeks', 1e-12);
assert.ok(limited.cycleDays <= limited.targetDays, 'the limit meets the target');
const exact = solve({ mode: 'limit', wip: '12', throughput: '7', cycle: '10', touch: '' });
assert.equal(exact.limit, 10, 'an exact target keeps its own WIP');
near(exact.cycleDays, 10, 'and exactly the target cycle time', 1e-12);
assert.equal(limited.rows.find((row) => row.current).wip, 11, 'the limit row is marked');

// ---- The rate mode returns the throughput the other two imply.
const rate = solve({ mode: 'rate', wip: '20', throughput: '8', cycle: '5', touch: '' });
assert.equal(rate.mode, 'rate');
near(rate.throughput, 28, 'throughput', 1e-12);
near(rate.throughputPerDay, 4, 'per day', 1e-12);
near(rate.cycleDays, 5, 'the cycle time is the one given', 1e-12);
near(rate.wip, 20, 'the WIP is the one given', 1e-12);
assert.equal(rate.rows.length, 12);

// ---- A seeded sweep: every inverse recovers its input, and the limit holds.
let seed = 20261213;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const between = (low, high) => low + (high - low) * random();
let checked = 0;
let attempts = 0;
while (checked < 300 && attempts < 20000) {
  attempts += 1;
  const wip = Math.round(between(0.1, 5000) * 1000) / 1000;
  const throughput = Math.round(between(0.01, 5000) * 1000) / 1000;
  const days = 7 * wip / throughput;
  if (days < 0.1 || days > 3650) continue;
  const forward = solve({ ...base, wip: String(wip), throughput: String(throughput), touch: '' });
  near(forward.cycleDays, days, 'cycle time ' + wip + '/' + throughput, 1e-12);
  const backward = solve({ mode: 'rate', wip: String(wip), throughput: '8',
    cycle: String(forward.cycleDays), touch: '' });
  near(backward.throughput, throughput, 'throughput recovered', 1e-9);
  const limitedWip = C.limitFor(throughput, forward.cycleDays);
  assert.equal(limitedWip, Math.floor(wip + 1e-9), 'the limit is the WIP rounded down');
  assert.ok(C.daysForWip(limitedWip, throughput) <= forward.cycleDays + 1e-9,
    'the limit meets the measured cycle time');
  if (wip <= 12) {
    const rows = forward.rows;
    assert.equal(rows[Math.round(wip) - 1].current, true, 'the row nearest the WIP');
  }
  checked += 1;
}
assert.equal(checked, 300, '300 seeded pairs inside the covered range');
assert.ok(attempts >= checked, 'the sweep terminates');

// ---- The limits themselves are accepted.
assert.equal(solve({ ...base, wip: '0.1', throughput: '5000', touch: '' }).wip, 0.1);
assert.equal(solve({ ...base, wip: '5000', throughput: '5000', touch: '' }).wip, 5000);
assert.equal(solve({ ...base, throughput: '5000', touch: '' }).throughput, 5000);
assert.equal(solve({ ...base, wip: '1', throughput: '0.01', touch: '' }).throughput, 0.01);
assert.equal(solve({ ...base, touch: '0' }).flowEfficiency, 0);
assert.equal(solve({ ...base, touch: '1000', wip: '5000', throughput: '500' }).flowEfficiency, 1000 / 1680);
assert.equal(failure({ ...base, mode: 'limit', throughput: '0.01', cycle: '3650' }) === null, true);

// ---- A number is accepted as a number, so a Node sweep can pass it directly.
near(solve({ ...base, wip: 12.000000000000002 }).wip, 12, 'numeric WIP', 1e-12);

// ---- Refusals.
assert.equal(failure({ ...base, mode: '' }), 'Choose which value to work out.');
assert.equal(failure({ ...base, mode: 'flow' }), 'Choose which value to work out.');
assert.equal(failure({ ...base, wip: '' }), 'Enter the work in progress.');
assert.equal(failure({ ...base, wip: 'twelve' }),
  'Write the work in progress as a number of items, for example 12.');
assert.equal(failure({ ...base, wip: '1,5' }),
  'Write the work in progress as a number of items, for example 12.');
assert.equal(failure({ ...base, wip: '0.05' }),
  'The work in progress must be between 0.1 and 5,000 items.');
assert.equal(failure({ ...base, wip: '5001' }),
  'The work in progress must be between 0.1 and 5,000 items.');
assert.equal(failure({ ...base, throughput: '' }), 'Enter the throughput.');
assert.equal(failure({ ...base, throughput: '8/wk' }),
  'Write the throughput as items finished per week, for example 8.');
assert.equal(failure({ ...base, throughput: '0.001' }),
  'The throughput must be between 0.01 and 5,000 items per week.');
assert.equal(failure({ ...base, throughput: '5001' }),
  'The throughput must be between 0.01 and 5,000 items per week.');
assert.equal(failure({ ...base, mode: 'limit', cycle: '' }), 'Enter the cycle time.');
assert.equal(failure({ ...base, mode: 'limit', cycle: '10d' }),
  'Write the cycle time in days, for example 10.');
assert.equal(failure({ ...base, mode: 'limit', cycle: '0.05' }),
  'The cycle time must be between 0.1 and 3,650 days.');
assert.equal(failure({ ...base, mode: 'limit', cycle: '3651' }),
  'The cycle time must be between 0.1 and 3,650 days.');
assert.equal(failure({ ...base, mode: 'limit', throughput: '1', cycle: '0.5' }),
  'A WIP limit below one item means the target cycle time is shorter than the interval between finished items at this throughput.');
assert.equal(failure({ ...base, wip: '5000', throughput: '0.01' }),
  'That works out to more than 3,650 days per item. Check the work in progress and the throughput.');
assert.equal(failure({ ...base, mode: 'rate', wip: '5000', cycle: '0.1' }),
  'That works out to more than 5,000 items per week. Check the work in progress and the cycle time.');
assert.equal(failure({ ...base, touch: '6h' }),
  'Write the active work per item in hours, for example 20.');
assert.equal(failure({ ...base, touch: '-2' }),
  'Write the active work per item in hours, for example 20.');
assert.equal(failure({ ...base, touch: '1001' }),
  'The active work per item must be between 0 and 1,000 hours.');
assert.equal(failure({ ...base, touch: '300' }),
  'The active work per item is longer than the whole cycle time. Check the active hours or the cycle time.');
assert.equal(failure({ ...base, mode: 'rate', wip: '' }), 'Enter the work in progress.');

// ---- The catalog record and its cases.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const matches = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(matches.length, 1, 'slug must exist exactly once');
const entry = matches[0];
assert.equal(entry.name, 'WIP & Cycle Time Calculator');
assert.equal(entry.category, 'Personal Productivity');
assert.equal(entry.subcategory, 'Estimation & calculation');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.reviewedAt, null);
assert.equal(entry.listed, true);
assert.equal(entry.legacyCategory, null);
assert.equal(new Set(entry.tags).size, entry.tags.length, 'duplicate tags');
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'duplicate aliases');
assert.ok(entry.method.length > 700, 'method must document the model and its limits');
assert.ok(/stationary|stable/.test(entry.method), 'the method states the steady-state assumption');
assert.equal(entry.sources.length, 3);
assert.ok(entry.sources.every((source) => /^https:\/\//.test(source.url)), 'https sources');
assert.ok(entry.sources.some((source) => /Little/.test(source.title)),
  'the law is cited by name');
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'golden').length, 16);
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'validation').length, 23);

for (const testCase of entry.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const answer = solve(testCase.input);
  for (const [field, expected] of Object.entries(testCase.expected)) {
    if (field === 'rowCount') {
      assert.equal(answer.rows.length, expected, testCase.name + ' rows');
      continue;
    }
    if (typeof expected === 'number') {
      near(answer[field], expected, testCase.name + ' ' + field, 1e-9);
    } else {
      assert.equal(answer[field], expected, testCase.name + ' ' + field);
    }
  }
}

// ---- Catalog totals and the Personal Productivity count.
assert.equal(catalog.tools.length, 3128, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2866, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Personal Productivity').length, 83,
  'Personal Productivity count');

// ---- The new name and aliases belong to no other tool.
const others = new Map();
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  for (const value of [tool.name, ...(tool.aliases || [])]) {
    others.set(value.toLowerCase(), tool.slug);
  }
}
for (const value of [entry.name, ...entry.aliases]) {
  assert.ok(!others.has(value.toLowerCase()), 'name or alias already used: ' + value);
}

// ---- The page contract.
assert.match(html, /<html lang="en">/, 'language');
assert.match(html, /name="viewport"/, 'viewport');
assert.match(html, /\/assets\/style\.css/, 'shared stylesheet');
assert.match(html, /<main>/, 'main landmark');
assert.match(html, /<h1>WIP &amp; Cycle Time Calculator<\/h1>/, 'page heading');
assert.match(html, /id="err" role="alert" aria-live="polite"/, 'live error region');
assert.match(html, /id="out" hidden aria-live="polite"/, 'live result region');
assert.ok(!/https?:\/\//.test(html), 'no third-party reference on the page');
assert.ok(!/eval\(|new Function/.test(html), 'no eval');
assert.match(html, /@media \(max-width:560px\)/, 'the layout stacks on a phone');
assert.match(html, /min-height:44px/, 'touch targets');
for (const id of ['in-mode', 'in-wip', 'in-throughput', 'in-cycle', 'in-touch', 'run',
  'fact-cycle', 'fact-limit', 'rows']) {
  assert.match(html, new RegExp('id="' + id + '"'), 'missing control ' + id);
}
assert.match(html, /<label for="in-cycle" id="cycle-label">Cycle time<\/label>/, 'labelled cycle time');
assert.match(html, /<button type="submit" id="run">Calculate<\/button>/, 'submit button');
assert.match(html, /<caption>Cycle time as work in progress changes at this throughput<\/caption>/,
  'table caption');

console.log('wip cycle time calculator: ok');
