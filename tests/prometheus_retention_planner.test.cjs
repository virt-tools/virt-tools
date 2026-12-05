/* Regression checks for the Prometheus Retention Planner: catalog cases, an
   independent BigInt implementation over random plans, retention invariants and
   the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'prometheus-retention-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* prom-retention-core:start */');
const end = html.indexOf('/* prom-retention-core:end */');
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + '/* prom-retention-core:end */'.length);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = PromRetentionCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.listed, true, 'the new tool is listed');
assert.equal(record.category, 'IT & Networking', 'filed under IT & Networking');
assert.equal(record.subcategory, 'Storage', 'storage subcategory');
assert.equal(record.risk, 'low', 'low risk');
assert.equal(record.maturity, 'draft', 'draft maturity');
assert.equal(record.reviewedAt, null, 'not yet reviewed');
assert.ok(Array.isArray(record.sources) && record.sources.length === 2, 'two sources recorded');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 40, 'source title is specific');
}
assert.equal(record.aliases.length, 14, 'fourteen aliases');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are unique');
const taken = new Set();
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  taken.add(tool.slug);
  taken.add(tool.name.toLowerCase());
  for (const alias of tool.aliases || []) taken.add(alias.toLowerCase());
  for (const tag of tool.tags || []) taken.add(tag.toLowerCase());
}
for (const alias of record.aliases) {
  assert.ok(!taken.has(alias.toLowerCase()), `alias collides with another tool: ${alias}`);
}
assert.ok(!taken.has(record.name.toLowerCase()), 'name collides with another tool');
assert.ok(record.method.length > 800, 'method explains the model');

const run = (input) => C.plan(input);
const failure = (input) => {
  try {
    C.plan(input);
  } catch (error) {
    return error.message;
  }
  return null;
};

const kinds = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of record.testCases) {
  kinds[testCase.kind] += 1;
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, `${testCase.name}: exact refusal`);
    continue;
  }
  const result = run(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    assert.equal(result[key], expected, `${testCase.name}: ${key}`);
  }
  assert.equal(result.statusLabel, C.LABELS[result.verdict], `${testCase.name}: label`);
  assert.ok(result.warnings.every((warning) => typeof warning === 'string' && warning.length > 20), `${testCase.name}: clean warnings`);
  assert.equal(result.table.length, 5, `${testCase.name}: five retention options`);
}
assert.equal(kinds.golden, 8, 'eight golden cases');
assert.equal(kinds.boundary, 8, 'eight boundary cases');
assert.equal(kinds.validation, 18, 'eighteen validation cases');
assert.equal(record.testCases.length, 34, 'thirty-four catalog cases');

// ---- Independent implementation in BigInt: scrape-by-scrape sampling. ----
function reference(series, interval, days, budgetGiB) {
  const perDay = BigInt(series) * BigInt(Math.floor(86400 / interval));
  const retained = perDay * BigInt(days);
  const block = BigInt(series) * BigInt(Math.floor(7200 / interval));
  const low = retained;
  const high = retained * 2n;
  const budget = BigInt(budgetGiB) * 1073741824n;
  const cap = (budget * 85n) / 100n;
  let maxDays = perDay === 0n ? 0n : cap / (perDay * 2n);
  while (maxDays > 0n && (perDay * 2n) * maxDays > cap) maxDays -= 1n;
  while ((perDay * 2n) * (maxDays + 1n) <= cap) maxDays += 1n;
  if (maxDays > 3650n) maxDays = 3650n;
  const floor = 402653184n;
  const effective = high > floor ? high : floor;
  const verdict = effective > budget ? 'over' : (effective * 100n > budget * 85n ? 'tight' : 'fits');
  const recommended = (high * 100n + 84n) / 85n;
  return {
    samplesPerDay: perDay,
    retainedSamples: retained,
    blockSamples: block,
    diskLowBytes: low,
    diskHighBytes: high,
    blockLowBytes: block,
    blockHighBytes: block * 2n,
    recommendedBytes: recommended,
    maxRetentionDays: maxDays,
    verdict
  };
}

const INT_KEYS = ['samplesPerDay', 'retainedSamples', 'blockSamples', 'diskLowBytes', 'diskHighBytes', 'blockLowBytes', 'blockHighBytes', 'recommendedBytes', 'maxRetentionDays'];

function check(series, interval, days, budget, label) {
  const got = run({ series, intervalSeconds: interval, retentionDays: days, budgetGiB: budget });
  const want = reference(series, interval, days, budget);
  for (const key of INT_KEYS) {
    assert.equal(BigInt(got[key]), want[key], `${label}: ${key}`);
  }
  assert.equal(got.verdict, want.verdict, `${label}: verdict`);
  assert.ok(Math.abs(got.samplesPerSecond - series / interval) < 1e-9 * Math.max(1, series / interval), `${label}: ingest rate`);
  assert.equal(got.table[0].samples, got.samplesPerDay * 7, `${label}: seven-day row`);
  assert.equal(got.table[4].samples, got.samplesPerDay * 365, `${label}: yearly row`);
  for (let i = 1; i < got.table.length; i += 1) {
    assert.ok(got.table[i].samples > got.table[i - 1].samples, `${label}: table grows`);
    assert.equal(got.table[i].highBytes, got.table[i].samples * 2, `${label}: row bytes`);
  }
  assert.ok(got.diskHighBytes >= got.walFloorBytes || got.warnings.some((w) => w.includes('write-ahead log floor')), `${label}: WAL floor explained`);
  assert.ok(got.diskHighBytes === got.diskLowBytes * 2, `${label}: byte range`);
  return got;
}

check(500000, 15, 15, 200, 'check defaults');
check(1, 3600, 1, 1, 'check WAL floor');
check(10000000, 1, 3650, 1000000, 'check maximum');

// ---- 300 random plans against the BigInt reference. ----
const intervals = [1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 30, 60, 120, 300, 600, 900, 1800, 3600];
let seed = 20261205;
function random() {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
}
for (let i = 0; i < 300; i += 1) {
  const series = 1 + Math.floor(random() * 10000000);
  const interval = intervals[Math.floor(random() * intervals.length)];
  const days = 1 + Math.floor(random() * 3650);
  const budget = 1 + Math.floor(random() * 1000);
  check(series, interval, days, budget, `random ${i}`);
}

// ---- Page contract. ----
assert.ok(html.includes('<form id="plan-form" novalidate>'), 'form present');
for (const id of ['series', 'interval', 'retention', 'budget', 'plan', 'reset', 'error', 'result', 'verdict', 'headline', 'summary', 'rows', 'option-rows', 'warnings', 'advice']) {
  assert.ok(html.includes(`id="${id}"`), `element ${id} present`);
}
assert.ok(!/https?:\/\//.test(html.replace(/<meta name="description"[^>]*>/, '')), 'no external resource URLs');
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'no inline event handlers');
assert.ok(html.includes('<caption>Disk estimate at other retention periods'), 'options table captioned');
assert.ok(html.includes('aria-live="polite"'), 'live region present');
assert.ok(html.includes('Write-ahead log floor'), 'WAL row labelled');
assert.ok(html.includes('15 days'), 'note states the default retention');
assert.ok(html.includes('80\u201385%'), 'note states the buffer guidance');
assert.ok(!html.includes('localStorage'), 'nothing is stored');

console.log(`prometheus-retention-planner: ${record.testCases.length} catalog cases, 303 reference plans and the page contract pass`);
