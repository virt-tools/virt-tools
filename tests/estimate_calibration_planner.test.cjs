/* Estimate calibration planner: the median and percentile factors, the corrected
   estimate and its range against an independent oracle, the parse contract, the
   catalog replay and the page contract. The oracle shares no page code. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'estimate-calibration-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* estimate-calibration-core:start */';
const endMarker = '/* estimate-calibration-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = EstimateCalibrationCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.calculate(input));
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};
const close = (actual, expected, tolerance, label) => {
  assert.ok(Math.abs(actual - expected) <= tolerance, label + ': ' + actual + ' vs ' + expected);
};

// ---- Independent oracle: parse the same way, read the ratios with the R-7
// interpolation written from the definition, and rebuild the factors.
function oracle(input) {
  const tasks = [];
  for (const raw of String(input.history).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const parts = /[,;\t]/.test(line) ? line.split(/[,;\t]+/) : line.split(/\s+/);
    const kept = parts.filter((part) => part.trim() !== '');
    const estimate = Number(kept[0]);
    const actual = Number(kept[1]);
    tasks.push({ estimate, actual, ratio: actual / estimate });
  }
  const sorted = tasks.map((task) => task.ratio).sort((left, right) => left - right);
  const share = (fraction) => {
    const count = sorted.length;
    if (count === 1) return sorted[0];
    const position = (count - 1) * fraction;
    const low = Math.min(count - 1, Math.floor(position + 1e-9));
    const high = Math.min(count - 1, low + 1);
    return sorted[low] + (position - low) * (sorted[high] - sorted[low]);
  };
  const estimate = Number(input.estimate);
  const median = share(0.5);
  const p80 = share(0.8);
  const p90 = share(0.9);
  return {
    count: tasks.length,
    lowest: sorted[0],
    highest: sorted[sorted.length - 1],
    medianRatio: median,
    meanRatio: sorted.reduce((sum, value) => sum + value, 0) / sorted.length,
    aggregateRatio: tasks.reduce((sum, task) => sum + task.actual, 0) /
      tasks.reduce((sum, task) => sum + task.estimate, 0),
    at80Ratio: p80,
    at90Ratio: p90,
    estimate,
    corrected: estimate * median,
    at80: estimate * p80,
    at90: estimate * p90
  };
}

const SHIPPED = {
  history: '2, 3\n4, 5\n1, 2\n8, 12\n3, 4\n6, 5\n5, 9',
  estimate: '8'
};
const mix = (overrides) => Object.assign({}, SHIPPED, overrides || {});

// ---- The shipped example, with the arithmetic followed by hand.
const shipped = run(mix());
assert.equal(shipped.count, 7, 'seven past tasks');
// Ratios: 1.5, 1.25, 2, 1.5, 1.3333, 0.8333, 1.8 -> sorted 0.8333, 1.25, 1.3333, 1.5, 1.5, 1.8, 2
assert.equal(shipped.headline, '1.5\u00d7 your estimates', 'the median ratio is the headline');
assert.equal(shipped.medianRatio, 1.5, 'the fourth of seven ratios is the median');
close(shipped.at80Ratio, 1.5 + 0.8 * 0.3, 1e-12, 'four fifths of the way from 1.5 to 1.8');
close(shipped.at90Ratio, 1.8 + 0.4 * 0.2, 1e-12, 'nine tenths of the way from 1.8 to 2');
close(shipped.meanRatio, 10.216666666666667 / 7, 1e-12, 'the mean of the seven ratios');
close(shipped.aggregateRatio, 40 / 29, 1e-12, '40 actual hours over 29 estimated');
assert.equal(shipped.corrected, 12, '8 h at the median factor');
close(shipped.at80, 13.920000000000002, 1e-9, '8 h at the eightieth percentile');
close(shipped.at90, 15.040000000000001, 1e-9, '8 h at the ninetieth percentile');
assert.deepEqual(shipped.ratios.map((value) => Math.round(value * 1e6) / 1e6),
  [0.833333, 1.25, 1.333333, 1.5, 1.5, 1.8, 2], 'the ratios are sorted');
assert.equal(shipped.advisories.length, 0, 'the shipped example raises nothing');
assert.equal(shipped.summary,
  'Across 7 past tasks the median ran 1.5 \u00d7 its estimate, so 8 h is more likely 12 h; '
  + 'eight in ten came in at or under 1.74 \u00d7 (13.9 h) and nine in ten at or under 1.88 \u00d7 (15 h).',
  'the shipped summary says what each figure is');
assert.deepEqual(shipped.tasks.map((task) => task.ratio), [2, 1.8, 1.5, 1.5, 1.3333333333333333, 1.25, 0.8333333333333334],
  'the table lists the widest overshoot first');

// ---- A single task is one point.
const single = run({ history: '4, 6', estimate: '10' });
assert.equal(single.count, 1);
assert.equal(single.medianRatio, 1.5);
assert.equal(single.at80Ratio, 1.5, 'one ratio returns itself at every percentile');
assert.equal(single.at90Ratio, 1.5);
assert.equal(single.corrected, 15);
assert.equal(single.advisories.length, 1, 'one task is one advisory');
assert.match(single.advisories[0], /^One past task is a single point/, 'the single-point advisory');

// ---- Sweep sixty histories through the oracle.
let seed = 20261215;
function next(limit) {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed % limit;
}
const HOURS = ['0.1', '0.5', '1', '2', '3.5', '5', '8', '13', '40', '120', '900', '2500', '10000'];
const SIZES = [1, 2, 3, 4, 5, 6, 8, 10, 12];
let swept = 0;
for (let index = 0; index < 60; index += 1) {
  const size = SIZES[next(SIZES.length)];
  const lines = [];
  for (let task = 0; task < size; task += 1) {
    lines.push(HOURS[next(HOURS.length)] + ', ' + HOURS[next(HOURS.length)]);
  }
  const input = { history: lines.join('\n'), estimate: HOURS[next(HOURS.length)] };
  const actual = run(input);
  const expected = oracle(input);
  assert.equal(actual.count, expected.count, 'sweep ' + index + ' count');
  close(actual.medianRatio, expected.medianRatio, 1e-9 * Math.max(1, expected.medianRatio), 'sweep ' + index + ' median');
  close(actual.meanRatio, expected.meanRatio, 1e-9 * Math.max(1, expected.meanRatio), 'sweep ' + index + ' mean');
  close(actual.aggregateRatio, expected.aggregateRatio, 1e-9 * Math.max(1, expected.aggregateRatio), 'sweep ' + index + ' aggregate');
  close(actual.at80Ratio, expected.at80Ratio, 1e-9 * Math.max(1, expected.at80Ratio), 'sweep ' + index + ' p80');
  close(actual.at90Ratio, expected.at90Ratio, 1e-9 * Math.max(1, expected.at90Ratio), 'sweep ' + index + ' p90');
  close(actual.corrected, expected.corrected, 1e-9 * Math.max(1, expected.corrected), 'sweep ' + index + ' corrected');
  close(actual.at80, expected.at80, 1e-9 * Math.max(1, expected.at80), 'sweep ' + index + ' at80');
  close(actual.at90, expected.at90, 1e-9 * Math.max(1, expected.at90), 'sweep ' + index + ' at90');
  assert.ok(actual.medianRatio >= actual.lowestRatio - 1e-12, 'the median is at or above the lowest ratio');
  assert.ok(actual.medianRatio <= actual.highestRatio + 1e-12, 'the median is at or below the highest ratio');
  assert.ok(actual.at80Ratio >= actual.medianRatio - 1e-12, 'the eightieth percentile is at or above the median');
  assert.ok(actual.at90Ratio >= actual.at80Ratio - 1e-12, 'the ninetieth percentile is at or above the eightieth');
  assert.ok(actual.aggregateRatio >= actual.lowestRatio - 1e-12, 'the whole-history ratio stays inside the range');
  assert.ok(actual.aggregateRatio <= actual.highestRatio + 1e-12, 'the whole-history ratio stays inside the range');
  assert.equal(actual.tasks.length, actual.count, 'every task reaches the table');
  for (const task of actual.tasks) assert.ok(task.ratio > 0, 'every ratio is positive');
  assert.ok(actual.headline.endsWith('\u00d7 your estimates'), 'the headline is the factor');
  swept += 1;
}
assert.equal(swept, 60, 'the sweep ran');

// ---- Monotonic behaviour and the boundaries.
const optimistic = run({ history: '2, 5\n4, 9\n8, 18\n3, 4\n2, 9\n5, 6', estimate: '6' });
assert.ok(optimistic.medianRatio > shipped.medianRatio, 'a slower history raises the factor');
assert.ok(optimistic.corrected > 6, 'a slower history corrects the estimate up');
assert.equal(optimistic.advisories.length, 1, 'an optimistic history is one advisory');
assert.match(optimistic.advisories[0], /^The median task ran 2\.25 \u00d7 its estimate/, 'the optimistic advisory gives the factor');

const padded = run({ history: '8, 5\n4, 3\n10, 7\n6, 5', estimate: '16' });
assert.ok(padded.medianRatio < 1, 'a padded history gives a factor below one');
assert.match(padded.advisories.join(' '), /pads the estimates/, 'the padded advisory');

const runaway = run({ history: '2, 2\n2, 2\n2, 2\n2, 2\n2, 20', estimate: '6' });
assert.equal(runaway.medianRatio, 1, 'the median ignores the runaway task');
assert.ok(runaway.meanRatio > 2, 'the mean is pulled up by the runaway task');
assert.equal(runaway.summary,
  'Across 5 past tasks the median task took exactly what it was estimated at, so 6 h stands for the median; '
  + 'eight in ten came in at or under 2.8 \u00d7 (16.8 h) and nine in ten at or under 6.4 \u00d7 (38.4 h). '
  + 'The mean is 2.8 \u00d7, well above the median, so one long task is pulling the average up.',
  'the runaway task moves the mean and says so');
assert.match(runaway.advisories.join(' '), /slowest tenth runs at 6\.4 \u00d7 the estimate/, 'the tail advisory');

const tail = run({ history: '2, 3\n3, 9\n4, 4\n5, 5', estimate: '12' });
assert.ok(tail.at90Ratio > tail.medianRatio * 2, 'a wide tail clears twice the median');
assert.match(tail.advisories.join(' '), /more than twice the median/, 'the tail advisory says why');

const flat = run({ history: '10, 12\n10, 12\n10, 12\n10, 12', estimate: '25' });
assert.equal(flat.medianRatio, 1.2);
assert.equal(flat.at80Ratio, 1.2, 'an identical history clamps every percentile');
assert.equal(flat.at90Ratio, 1.2);
assert.match(flat.advisories.join(' '), /^Only 4 past tasks.*Every task ran at exactly 1\.2 \u00d7/, 'both advisories in order');

const landing = run({ history: '6, 6\n3, 6\n2, 6\n1.5, 6\n1.2, 6\n1, 6', estimate: '3' });
assert.equal(landing.medianRatio, 3.5, 'the median of six ratios is between the third and the fourth');
assert.equal(landing.at80Ratio, 5, 'the eightieth percentile of six ratios lands on the fifth');
assert.equal(landing.at90Ratio, 5.5, 'the ninetieth percentile interpolates to 5.5');

const lowest = run({ history: '0.1, 0.1\n0.1, 0.2\n0.2, 0.1', estimate: '0.1' });
assert.equal(lowest.estimate, 0.1);
assert.equal(lowest.at90, 0.18000000000000002, 'the smallest hours still correct');

const top = run({ history: '6, 9\n4, 5', estimate: '10000' });
assert.equal(top.corrected, 13750, 'the largest hours correct too');
assert.equal(top.at90, 14750);

// ---- Formatting and parse helpers.
assert.equal(C.fixed1(12.34), '12.3');
assert.equal(C.fixed2(1.5), '1.5');
assert.equal(C.fixed2(1.0), '1');
assert.equal(C.formatHours(8), '8');
assert.equal(C.formatHours(13.92), '13.9');
assert.equal(C.formatHours(0.16), '0.16');
assert.equal(C.formatHours(1200), '1200');
assert.equal(C.formatRatio(1.5), '1.5');
assert.equal(C.formatRatio(0.833333), '0.83');
assert.equal(C.formatRatio(5000.00005), '5000');
assert.equal(C.quantile([1, 2], 0.5), 1.5);
assert.equal(C.quantile([5], 0.9), 5);
assert.equal(C.quantile([1, 2, 3, 4], 0.5), 2.5);
assert.equal(C.parseHours('2.5', 'new estimate'), 2.5);
assert.equal(C.parseHistory('2,3\n\n4\t5\n6; 9').length, 3, 'commas, tabs, semicolons and blank lines');

// ---- Refusals, each by name.
assert.equal(failure(mix({ history: '' })),
  'Enter at least one past task, one per line, as estimate then actual in hours.');
assert.equal(failure(mix({ history: '  \n\n ' })),
  'Enter at least one past task, one per line, as estimate then actual in hours.');
assert.equal(failure(mix({ history: '4, 5\n7' })),
  'Line 2: enter the estimate and the actual time, separated by a comma.');
assert.equal(failure(mix({ history: '4, 5\n7, 8, 9' })),
  'Line 2: enter the estimate and the actual time, separated by a comma.');
assert.equal(failure(mix({ history: '4, 5\n7, soon' })),
  'Line 2: the estimate and the actual time must both be numbers, in hours.');
assert.equal(failure(mix({ history: '0.05, 5' })),
  'Line 1: the estimate must be between 0.1 and 10000 h.');
assert.equal(failure(mix({ history: '12000, 5' })),
  'Line 1: the estimate must be between 0.1 and 10000 h.');
assert.equal(failure(mix({ history: '4, 0.05' })),
  'Line 1: the actual time must be between 0.1 and 10000 h.');
assert.equal(failure(mix({ history: '4, 10001' })),
  'Line 1: the actual time must be between 0.1 and 10000 h.');
assert.equal(failure(mix({ history: new Array(51).fill('2, 3').join('\n') })),
  'Keep the history to 50 tasks or fewer.');
assert.equal(failure(mix({ estimate: '' })), 'Enter the new estimate.');
assert.equal(failure(mix({ estimate: 'an afternoon' })), 'The new estimate must be a number, in hours.');
assert.equal(failure(mix({ estimate: '0.01' })), 'The new estimate must be between 0.1 and 10000 h.');
assert.equal(failure(mix({ estimate: '100000' })), 'The new estimate must be between 0.1 and 10000 h.');

// ---- Catalog record and replay.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(record.name, 'Estimate Calibration Planner');
assert.equal(record.category, 'Personal Productivity');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.icon, '\u{1F3AF}');
assert.ok(record.description.length > 120, 'the description says what the tool does');
assert.ok(record.guidance.length > 80 && record.guidance.length < 500, 'guidance stays a banner');
assert.ok(record.method.length > 900, 'the method explains the arithmetic and its limits');
for (const phrase of ['median', 'linear interpolation', 'ninetieth percentile', 'no network']) {
  assert.ok(record.method.includes(phrase), 'the method states: ' + phrase);
}
assert.equal(record.sources.length, 0, 'bespoke arithmetic carries no invented citation');
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(record.testCases.length, 28, 'catalog case count');
assert.equal(kinds('golden'), 7, 'seven golden cases');
assert.equal(kinds('boundary'), 7, 'seven boundary cases');
assert.equal(kinds('validation'), 14, 'fourteen validation cases');

let replayed = 0;
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const actual = run(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (typeof expected === 'string') {
      assert.equal(actual[key], expected, testCase.name + ' ' + key);
      continue;
    }
    close(actual[key], expected, 1e-9 * Math.max(1, Math.abs(expected)), testCase.name + ' ' + key);
    replayed += 1;
  }
  const expectedOracle = oracle(testCase.input);
  close(actual.medianRatio, expectedOracle.medianRatio, 1e-9, testCase.name + ' oracle median');
  close(actual.at80Ratio, expectedOracle.at80Ratio, 1e-9, testCase.name + ' oracle p80');
  close(actual.at90Ratio, expectedOracle.at90Ratio, 1e-9, testCase.name + ' oracle p90');
  close(actual.aggregateRatio, expectedOracle.aggregateRatio, 1e-9, testCase.name + ' oracle aggregate');
}
assert.ok(replayed >= 80, 'the replay checked the numeric fields');

// ---- Keys and totals.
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
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
for (const tag of ['personal-productivity', 'estimate-calibration', 'planning-fallacy', 'planning']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
assert.equal(catalog.tools.length, 3015, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2753, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Personal Productivity').length, 77,
  'Personal Productivity records');

// ---- Page contract: shared assets, labelled controls, no storage or network.
assert.ok(/<html lang="en">/.test(html), 'the page declares its language');
assert.ok(/name="viewport"/.test(html), 'the page is mobile-sized');
assert.ok(/name="description"/.test(html), 'the page has a description');
assert.ok(/\/assets\/style\.css/.test(html), 'the shared stylesheet is used');
assert.ok(/\/assets\/app\.js/.test(html), 'the shared header script is used');
assert.equal((html.match(/<h1/g) || []).length, 1, 'one page heading');
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 3, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
for (const field of ['history', 'estimate']) {
  assert.ok(new RegExp('<label for="' + field + '">').test(html), 'the ' + field + ' field has a label');
}
assert.ok(/value="8"/.test(html), 'the shipped estimate is in the markup');
assert.ok(/2, 3\n4, 5/.test(html), 'the shipped history is in the markup');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/<caption>/.test(html) && /<th scope="col">/.test(html), 'the table is described');
assert.ok(/\.scope = "row"/.test(html), 'the rows are headed');
assert.ok(/dataset\.label/.test(html), 'the stacked mobile table labels its cells');
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|https?:\/\//.test(html), 'no network, storage or external URL');
assert.ok(!/<script[^>]+src="(?!\/assets\/)/.test(html), 'scripts are local');
assert.ok(!/on(click|input|change|submit)=/.test(html), 'no inline event handlers');
assert.ok(!/innerHTML|outerHTML|document\.write|eval\(|new Function/.test(html), 'no HTML sinks or eval');

console.log('estimate calibration: ' + replayed + ' catalog fields, ' + swept + ' swept histories, '
  + record.testCases.length + ' cases');
