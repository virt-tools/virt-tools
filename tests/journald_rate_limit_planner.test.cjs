/* journald rate-limit planner: replays every catalog case from an independent
   Python reference, then checks the step table, the burst arithmetic, the
   recommended-burst round trip and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'journald-rate-limit-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* jrl-core:start */';
const endMarker = '/* jrl-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|navigator\.|fetch\(|localStorage|XMLHttpRequest/.test(core),
  'the core stays free of DOM, storage and network access');

const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = JournaldRateLimitCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(catalog.tools.length, 2875, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2614, 'public tools');
assert.equal(entry.category, 'System', 'category');
assert.equal(entry.subcategory, 'Planning', 'subcategory');
assert.equal(entry.risk, 'low', 'risk');
assert.equal(entry.maturity, 'draft', 'maturity');
assert.equal(entry.listed, true, 'listed');
assert.equal(entry.icon, '\u{1F6A6}', 'icon');
assert.equal(catalog.tools.filter((tool) => tool.category === 'System').length, 72, 'System count');
assert.equal(entry.sources.length, 2, 'two sources');
assert.ok(entry.sources.every((source) => /freedesktop\.org\/software\/systemd\/man/.test(source.url || '')), 'systemd manual sources');
assert.ok(entry.method && entry.method.length > 800, 'method explains the model');
assert.ok(entry.guidance && /override/.test(entry.guidance), 'guidance names the unit override');

const fixture = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/journald_rate_limit_planner_vectors.json'), 'utf8'));
assert.equal(entry.testCases.length, fixture.cases.length, 'catalog cases match the fixture');
assert.equal(fixture.cases.filter((c) => c.kind === 'golden').length, 12, 'twelve golden cases');
assert.equal(fixture.cases.filter((c) => c.kind === 'boundary').length, 18, 'eighteen boundary cases');
assert.equal(fixture.cases.filter((c) => c.kind === 'validation').length, 21, 'twenty-one validation cases');

const near = (actual, expected, label, tolerance) => {
  const tol = tolerance === undefined ? 1e-9 : tolerance;
  assert.ok(Number.isFinite(actual), label + ': ' + actual + ' is not a finite number');
  assert.ok(Math.abs(actual - expected) <= tol * Math.max(1, Math.abs(expected)),
    label + ': ' + actual + ' is not within ' + tol + ' of ' + expected);
};

for (const item of fixture.cases) {
  const label = '[' + item.name + ']';
  if (item.expectedError) {
    assert.throws(() => C.calculate(item.input), (error) => error.message === item.expectedError,
      label + ' expected "' + item.expectedError + '"');
    continue;
  }
  const result = C.calculate(item.input);
  for (const key of Object.keys(item.expected)) {
    if (item.expected[key] === null) {
      assert.equal(result[key], null, label + ' ' + key + ' should be null');
    } else {
      near(result[key], item.expected[key], label + ' ' + key, 1e-9);
    }
  }
}

// ---- The published free-space step table.
assert.equal(C.multiplierFor(1), 1, '1 MB is x1');
assert.equal(C.multiplierFor(1.0001), 2, 'just above 1 MB is x2');
assert.equal(C.multiplierFor(16), 2, '16 MB is x2');
assert.equal(C.multiplierFor(16.0001), 3, 'just above 16 MB is x3');
assert.equal(C.multiplierFor(256), 3, '256 MB is x3');
assert.equal(C.multiplierFor(256.0001), 4, 'just above 256 MB is x4');
assert.equal(C.multiplierFor(4096), 4, '4 GB is x4');
assert.equal(C.multiplierFor(4096.0001), 5, 'just above 4 GB is x5');
assert.equal(C.multiplierFor(65536), 5, '64 GB is x5');
assert.equal(C.multiplierFor(65536.0001), 6, 'just above 64 GB is x6');
assert.equal(C.multiplierFor(1048576), 6, '1 TB is x6');
assert.equal(C.multiplierFor(10485760), 6, 'above 1 TB stays x6');

// ---- The arithmetic the model turns on.
const base = { interval: '30', burst: '10000', free: '4096', rate: '2000' };
const r = C.calculate(base);
assert.equal(r.multiplier, 4, '4 GB gives the x4 multiplier');
near(r.effectiveBurst, 40000, 'effective burst is the configured burst times the multiplier', 1e-12);
near(r.sustainable, 40000 / 30, 'sustainable rate is the effective burst over the interval', 1e-12);
near(r.sustainablePerMin, 40000 / 30 * 60, 'sustainable rate per minute', 1e-12);
near(r.demandPerInterval, 60000, 'demand is the rate times the interval', 1e-12);
near(r.droppedPerInterval, 20000, 'dropped per interval is demand minus the effective burst', 1e-12);
near(r.droppedPerMinute, 40000, 'dropped per minute', 1e-12);
near(r.dropShare, 20000 / 60000 * 100, 'drop share', 1e-12);
near(r.timeToExhaust, 20, 'the burst lasts 20 s at 2,000 msg/s', 1e-12);
near(r.headroom, 40000 / 30 / 2000, 'headroom is sustainable over the rate', 1e-12);
assert.equal(r.recommendedBurst, 15000, 'the Burst for no drops rounds up to 15,000');
assert.equal(r.overLimit, true, 'the default service is over the limit');
assert.ok(r.warning, 'a warning is shown when messages are dropped');

const quiet = C.calculate({ ...base, rate: '800' });
assert.equal(quiet.overLimit, false, 'a quiet service is within the limit');
assert.equal(quiet.droppedPerInterval, 0, 'no drops below the limit');
assert.equal(quiet.droppedPerMinute, 0, 'no drops per minute below the limit');
assert.equal(quiet.timeToExhaust, null, 'the burst never runs out below the limit');
assert.equal(quiet.dropShare, 0, 'no share dropped');
assert.ok(quiet.headroom > 1, 'headroom above one below the limit');

// More free space raises the multiplier, the effective burst and the headroom.
const bigger = C.calculate({ ...base, free: '65536' });
assert.equal(bigger.multiplier, 5, '64 GB gives x5');
assert.ok(bigger.effectiveBurst > r.effectiveBurst, 'more free space raises the effective burst');
assert.ok(bigger.droppedPerInterval < r.droppedPerInterval, 'more free space drops fewer messages');

// A bigger Burst raises the effective limit and lowers the drops.
const biggerBurst = C.calculate({ ...base, burst: '20000' });
assert.ok(biggerBurst.droppedPerInterval < r.droppedPerInterval, 'a bigger burst drops fewer messages');

// The recommended burst removes the drops at the same rate.
const fixed = C.calculate({ ...base, burst: String(r.recommendedBurst) });
assert.equal(fixed.droppedPerInterval, 0, 'the recommended burst covers the interval');
assert.equal(fixed.overLimit, false, 'the recommended burst is within the limit');

// A zero rate is a valid, idle service.
const idle = C.calculate({ ...base, rate: '0' });
assert.equal(idle.droppedPerInterval, 0, 'an idle service drops nothing');
assert.equal(idle.headroom, null, 'headroom is undefined without a rate');
assert.equal(idle.recommendedBurst, 1, 'an idle service needs the smallest burst');

// ---- Formatting and the page contract.
assert.equal(C.group(40000), '40,000');
assert.equal(C.rateText(1333.3333333333333), '1,333');
assert.equal(C.rateText(0.5), '0.5');
assert.equal(C.percent(33.33333333333333), '33.3%');
assert.equal(C.percent(0.001), '<0.01%');
assert.equal(C.burstTime(20), '20 s');
assert.equal(C.burstTime(0.0005), '<0.001 s');
assert.equal(C.burstTime(90.4), '1.5 min');
assert.equal(C.intervalText(30), '30 s');
assert.equal(C.intervalText(0.5), '0.5 s');
assert.equal(C.intervalText(3600), '1 h');

assert.ok(html.includes('<meta name="viewport" content="width=device-width,initial-scale=1">'), 'viewport meta');
assert.ok(html.includes('@media(max-width:560px)'), 'small-screen rule');
assert.ok(html.includes('min-height:44px'), '44 px controls');
assert.ok(!/https?:\/\//.test(html.slice(html.indexOf('<body')), 'no external URL in the page body'));

assert.equal(r.big, '1,333 msg/s', 'the headline is the sustainable rate');
assert.equal(r.rows.length, 10, 'ten result rows');
assert.ok(/x4|×4/.test(r.rows[0][1]), 'the first row shows the multiplier');

console.log(`journald rate-limit planner: ${fixture.cases.length} catalog cases, the step table, the burst arithmetic, the round trip and the page contract passed`);
