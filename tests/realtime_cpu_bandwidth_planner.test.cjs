/* Real-time CPU bandwidth: integer parsing, the period/runtime share, demand
   checks against the budget, catalog replay and page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'realtime-cpu-bandwidth-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* rtbudget-core:start */';
const endMarker = '/* rtbudget-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = RtBudgetCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog entry missing');
assert.equal(catalog.tools.length, 2906, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2644, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'System').length, 73, 'System count');
assert.equal(entry.testCases.length, 20, 'the full case set is recorded');

const base = { period: '1000000', runtime: '950000', tasks: '3', perTask: '250000' };

// ---- Exported contract.
assert.deepEqual(JSON.parse(JSON.stringify(C.LIMITS)),
  { period: { min: 1, max: 2000000000 }, tasks: { min: 1, max: 10000 }, perTask: { min: 1, max: 2000000000 } });
assert.equal(C.parseInteger(' 1,000,000 ', 'x'), 1000000);
assert.equal(C.parseInteger('+42', 'x'), 42);
assert.equal(C.parseInteger('-1', 'x'), -1);
assert.equal(C.round(31666.5, 0), 31667, 'rounding is half up');
assert.equal(C.group(316666), '316,666');
assert.equal(C.group(-250000), '-250,000');
assert.equal(C.micros(950000), '950,000 \u00b5s');
assert.equal(C.seconds(1000000), '1 s');
assert.equal(C.seconds(50000), '0.05 s');
assert.equal(C.seconds(2000000000), '2,000 s');
assert.equal(C.percent(0.95), '95.0%');
assert.equal(C.percent(1), '100.0%');
assert.equal(C.percent(1 / 6), '16.7%');
assert.equal(C.plural(1, 'task'), '1 task');
assert.equal(C.plural(3, 'task'), '3 tasks');

// ---- The default planning case.
const defaults = C.calculate(base);
assert.equal(defaults.big, '200,000 \u00b5s spare');
assert.equal(defaults.share, 0.95);
assert.equal(defaults.headroom, 200000);
assert.equal(defaults.demand, 750000);
assert.equal(defaults.perTaskBudget, 316666);
assert.equal(defaults.throttled, false);
assert.equal(defaults.unlimited, false);
assert.equal(defaults.warning, null);
assert.match(defaults.note, /goes back to SCHED_OTHER/);
assert.equal(defaults.rows.length, 8);
assert.deepEqual(JSON.parse(JSON.stringify(defaults.rows.map((row) => row[0]))), [
  'RT bandwidth of this budget', 'RT time per period', 'Kept for non-RT tasks',
  'Demand from 3 RT tasks', 'Headroom before throttling', 'Budget each task could use',
  'Runtime to set for this demand', 'Scheduling period'
]);
assert.equal(defaults.rows[0][1], '95.0%');
assert.equal(defaults.rows[1][1], '950,000 \u00b5s (0.95 s)');
assert.equal(defaults.rows[2][1], '50,000 \u00b5s (5.0%)');
assert.equal(defaults.rows[6][1], '750,000 \u00b5s');
assert.match(defaults.sub, /3 tasks at 250,000 \u00b5s fit inside the 950,000 \u00b5s runtime/);

// ---- Throttling, exact fit and the two unthrottled shapes.
const throttled = C.calculate({ ...base, runtime: '500000', perTask: '200000' });
assert.equal(throttled.big, '100,000 \u00b5s short');
assert.equal(throttled.throttled, true);
assert.match(throttled.warning, /raise the runtime to 600,000 \u00b5s/);
assert.equal(throttled.rows[4][1], '100,000 \u00b5s short');

const exact = C.calculate({ ...base, tasks: '1', perTask: '950000' });
assert.equal(exact.big, '0 \u00b5s spare');
assert.equal(exact.headroom, 0);
assert.match(exact.sub, /1 task at 950,000 \u00b5s fits inside/);

const unlimited = C.calculate({ ...base, runtime: '-1', tasks: '2', perTask: '400000' });
assert.equal(unlimited.big, 'No limit');
assert.equal(unlimited.unlimited, true);
assert.equal(unlimited.share, 1);
assert.equal(unlimited.rows[0][1], 'no limit');
assert.equal(unlimited.rows[2][1], '0 \u00b5s (0.0%)');
assert.match(unlimited.warning, /removes the throttle|drops the 5% margin/);

const fullPeriod = C.calculate({ ...base, runtime: '1000000', tasks: '2', perTask: '300000' });
assert.equal(fullPeriod.unlimited, false);
assert.equal(fullPeriod.share, 1);
assert.match(fullPeriod.warning, /whole period is reserved/);

const over = C.calculate({ ...base, runtime: '1000000', tasks: '8', perTask: '200000' });
assert.equal(over.overPeriod, true);
assert.equal(over.big, '1,600,000 \u00b5s');
assert.equal(over.rows[6][1], 'more than one period');
assert.match(over.warning, /split the work across CPUs/);

// ---- Seeded trials against an independent account of the budget.
const seeded = (() => {
  let state = 202612010455;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
})();
for (let trial = 0; trial < 200; trial += 1) {
  const period = 1 + Math.floor(seeded() * 2000000);
  const rawRuntime = seeded() < 0.1 ? -1 : Math.floor(seeded() * (period + 1));
  const tasks = 1 + Math.floor(seeded() * 20);
  const perTask = 1 + Math.floor(seeded() * 3000000);
  const result = C.calculate({
    period: String(period), runtime: String(rawRuntime), tasks: String(tasks), perTask: String(perTask)
  });
  const runtime = rawRuntime === -1 ? period : rawRuntime;
  const demand = tasks * perTask;
  assert.equal(result.runtime, runtime, 'trial ' + trial + ': runtime');
  assert.equal(result.demand, demand, 'trial ' + trial + ': demand is tasks times per-task runtime');
  assert.equal(result.headroom, runtime - demand, 'trial ' + trial + ': headroom');
  assert.equal(result.share, Math.round((runtime / period) * 1e6) / 1e6, 'trial ' + trial + ': bandwidth share');
  assert.equal(result.perTaskBudget, Math.floor(runtime / tasks), 'trial ' + trial + ': per-task share');
  assert.ok(result.perTaskBudget * tasks <= runtime, 'trial ' + trial + ': the even split fits the budget');
  assert.equal(result.overPeriod, demand > period, 'trial ' + trial + ': period check');
  assert.equal(result.throttled, rawRuntime !== -1 && demand > runtime, 'trial ' + trial + ': throttle state');
  if (!result.overPeriod) {
    assert.equal(result.big.endsWith(' short'), result.headroom < 0, 'trial ' + trial + ': spare and short are exclusive');
  }
  assert.equal(result.rows.length, 8, 'trial ' + trial + ': eight result rows');
  assert.match(result.big, /(\u00b5s|No limit)/, 'trial ' + trial + ': a microsecond figure or the no-limit state is shown');
  assert.match(result.rows[0][1], /^(no limit|\d+\.\d%)$/, 'trial ' + trial + ': the share is formatted to one decimal');
  assert.equal(result.note !== null, !result.unlimited && !result.overPeriod && result.headroom >= 0,
    'trial ' + trial + ': the note explains a fitting budget');
  if (result.headroom < 0) assert.equal(result.note, null, 'trial ' + trial + ': no note when nothing is spare');
}

// ---- Refusals name the field and the accepted range.
const refusal = (spec) => {
  try { C.calculate(spec); } catch (error) { return { message: error.message, field: error.field }; }
  return null;
};
assert.equal(refusal({ ...base, period: '1.5' }).message,
  'Enter a whole number of microseconds for the scheduling period.');
assert.equal(refusal({ ...base, period: '1.5' }).field, 'period');
assert.equal(refusal({ ...base, period: '0' }).message,
  'The scheduling period must be between 1 and 2,000,000,000 microseconds.');
assert.equal(refusal({ ...base, runtime: '1000001' }).message,
  'RT runtime must be -1 or between 0 and the scheduling period.');
assert.equal(refusal({ ...base, runtime: '1000001' }).field, 'runtime');
assert.equal(refusal({ ...base, runtime: '-2' }).message,
  'RT runtime must be -1 or between 0 and the scheduling period.');
assert.equal(refusal({ ...base, tasks: '0' }).message,
  'The RT task count must be between 1 and 10,000.');
assert.equal(refusal({ ...base, perTask: '0' }).message,
  "Each task's runtime must be between 1 and 2,000,000,000 microseconds.");
assert.equal(refusal({ ...base, perTask: '0' }).field, 'perTask');
assert.equal(refusal({ ...base, tasks: 'three' }).message, 'Enter a whole number of RT tasks.');

// ---- Catalog record, uniqueness and every canonical case.
const others = catalog.tools.filter((tool) => tool.slug !== slug);
const folded = new Set();
for (const tool of others) {
  folded.add(tool.slug);
  folded.add(tool.name.toLowerCase());
  for (const alias of tool.aliases || []) folded.add(alias.toLowerCase());
}
assert.ok(!folded.has(entry.slug), 'slug collides');
assert.ok(!folded.has(entry.name.toLowerCase()), 'name collides');
for (const alias of entry.aliases) assert.ok(!folded.has(alias.toLowerCase()), 'alias collides: ' + alias);
assert.equal(entry.category, 'System');
assert.equal(entry.subcategory, 'Planning');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.reviewedAt, null);
assert.equal(entry.listed, true);
assert.equal(entry.sources.length, 3, 'three published sources');
assert.ok(entry.sources.every((source) => /^https:\/\//.test(source.url)), 'sources are https');
assert.ok(entry.sources.some((source) => source.url.includes('sched-rt-group')), 'the RT bandwidth document is cited');
assert.ok(entry.sources.some((source) => source.url.includes('man7.org')), 'the scheduling policy priorities are cited');
assert.ok(entry.method.length > 1500, 'method explains the model, ranges and exclusions');
assert.ok(entry.tags.includes('real-time') && entry.tags.includes('throttle'));
assert.ok(!/https?:\/\//.test(entry.description), 'no links in the description');

for (const testCase of entry.testCases) {
  const label = testCase.name;
  if (testCase.kind === 'validation') {
    const caught = refusal(testCase.input);
    assert.ok(caught, label + ': expected a refusal');
    assert.equal(caught.message, testCase.expected.expectedError, label + ': wrong message');
    assert.equal(caught.field, testCase.expected.expectedField, label + ': wrong field');
    continue;
  }
  const result = C.calculate(testCase.input);
  for (const [key, value] of Object.entries(testCase.expected)) {
    if (key === 'warn') assert.equal(result.warning !== null, value, label + ': warning state');
    else if (key === 'note') assert.equal(result.note !== null, value, label + ': note state');
    else assert.equal(result[key], value, label + ': ' + key);
  }
  assert.equal(result.rows.length, 8, label + ': eight result rows');
}

// ---- Page contract.
assert.match(html, /<html lang="en">/);
assert.match(html, /name="viewport"/);
assert.match(html, /href="\/assets\/style\.css"/);
assert.match(html, /<script src="\/assets\/app\.js"><\/script>/);
assert.match(html, /<div id="site-header"><\/div>/);
assert.match(html, /<h1>Real-Time CPU Bandwidth Planner<\/h1>/);
assert.equal((html.match(/<h1>/g) || []).length, 1);
assert.ok(!/\beval\s*\(/.test(html), 'eval is not allowed');
assert.ok(!/new\s+Function\s*\(/.test(html), 'new Function is not allowed');
assert.ok(!/\.innerHTML\s*=/.test(html), 'innerHTML is not allowed');
assert.ok(!/XMLHttpRequest|fetch\(|sendBeacon|WebSocket/.test(html), 'no network calls');
assert.ok(!/onclick=|onsubmit=|oninput=/.test(html), 'no inline event handler attributes');
assert.ok(!/<script[^>]+src="https?:/.test(html), 'no remote scripts');
for (const id of ['period', 'runtime', 'tasks', 'perTask']) {
  assert.ok(html.includes('for="' + id + '"') && html.includes('id="' + id + '"'), 'control ' + id);
}
for (const id of ['err', 'big', 'sub', 'rows', 'warn', 'note']) {
  assert.ok(html.includes('id="' + id + '"'), 'container ' + id);
}
assert.match(html, /role="alert"/);
assert.match(html, /aria-live="polite"/);
assert.match(html, /aria-live="polite" aria-atomic="true"/);
assert.ok(html.includes('id="period"') && html.includes('value="1000000"'), 'the page opens on the documented defaults');
assert.ok(html.includes('id="runtime"') && html.includes('value="950000"'));
assert.ok(!/<button(?![^>]*\btype=)/.test(html), 'every button declares a type');
assert.ok(!/\bsrc="\/(?!assets\/)/.test(html), 'only shared assets are loaded');
const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'no duplicate ids');

console.log(slug + ': ' + entry.testCases.length + ' catalog cases replayed');
