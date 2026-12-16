/* Kubernetes HPA replica calculator: the ratio arithmetic, an exact rational
   oracle over a swept grid of counts and metrics, the tolerance and the limits,
   the refusals, the catalog replay, the citation and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'kubernetes-hpa-replica-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* hpa-replica-core:start */';
const endMarker = '/* hpa-replica-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn HpaReplicaCore;\n})')();

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const BASE = {
  replicas: '6',
  unit: 'percent',
  current: '80',
  target: '60',
  tolerance: '10',
  min: '2',
  max: '10'
};

const run = (over) => C.calculate(Object.assign({}, BASE, over));
const failure = (over) => {
  try {
    C.calculate(Object.assign({}, BASE, over));
  } catch (error) {
    return error.message;
  }
  return null;
};
const close = (actual, expected, what) => {
  assert.ok(Math.abs(actual - expected) <= 1e-9 * Math.max(1, Math.abs(expected)),
    `${what}: ${actual} vs ${expected}`);
};
// Catalog expectations are published rounded to six decimals.
const approx = (actual, expected, what) => {
  assert.ok(Math.abs(actual - expected) <= 1e-6 * Math.max(1, Math.abs(expected)),
    `${what}: ${actual} vs ${expected}`);
};

// ---------- The page's working example, worked by hand.
// 6 replicas x (80 / 60) = 8 exactly; the average after scaling is 80 x 6 / 8 = 60.
const example = run({});
close(example.ratio, 80 / 60, 'ratio');
assert.equal(example.request, 8, 'request');
assert.equal(example.desired, 8, 'desired');
assert.equal(example.withinTolerance, false, 'outside the tolerance');
assert.equal(example.clamped, null, 'not clamped');
assert.equal(example.action, 'scale up', 'action');
close(example.predicted, 60, 'average after scaling');
assert.equal(example.headline, '8 replicas', 'headline');
assert.match(example.summary, /^6 ready replicas at 80% average against a 60% target is a ratio of \u00d71\.33, so the request is 8 replicas, and the count becomes 8 replicas\.$/);
close(example.bandLow, 54, 'band low');
close(example.bandHigh, 66, 'band high');
assert.equal(example.headroom, 2, 'headroom');
assert.equal(example.sweep.length, 9, 'sweep rows');
assert.deepEqual(example.sweep.map((row) => row.factor), [0.25, 0.5, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 2]);

// ---------- An independent oracle in exact rational arithmetic.
// Every decimal becomes a BigInt numerator over a power of ten, so the ratio,
// the ceiling and the tolerance comparison are exact rather than floating point.
function rational(raw) {
  const match = /^(-?)(\d*)(?:\.(\d+))?$/.exec(String(raw).trim());
  if (!match) throw new Error('not a decimal: ' + raw);
  const fraction = match[3] || '';
  const numerator = BigInt((match[2] || '0') + fraction) * (match[1] === '-' ? -1n : 1n);
  return [numerator, 10n ** BigInt(fraction.length)];
}
function oracle(input) {
  const replicas = BigInt(input.replicas);
  const [cn, cd] = rational(input.current);
  const [tn, td] = rational(input.target);
  const [tolerances, toleranceDen] = rational(input.tolerance);
  const ratioNum = cn * td;
  const ratioDen = cd * tn;
  const gap = ratioNum >= ratioDen ? ratioNum - ratioDen : ratioDen - ratioNum;
  // |ratio - 1| <= tolerance / 100
  const within = gap * 100n * toleranceDen <= tolerances * ratioDen;
  const product = replicas * ratioNum;
  const request = product <= 0n ? 0n : (product + ratioDen - 1n) / ratioDen;
  const min = BigInt(input.min);
  const max = BigInt(input.max);
  let desired = within ? replicas : request;
  let clamped = null;
  if (!within) {
    if (desired > max) { desired = max; clamped = 'max'; }
    else if (desired < min) { desired = min; clamped = 'min'; }
  }
  return {
    within,
    request: Number(request),
    desired: Number(desired),
    clamped,
    predicted: Number(desired) > 0 ? (Number(cn) / Number(cd)) * Number(replicas) / Number(desired) : 0
  };
}

const units = ['percent', 'millicores', 'rps'];
const ranges = [['1', '2', '10'], ['3', '3', '3'], ['1', '1', '50'], ['12', '2', '12']];
let swept = 0;
for (let replicas = 1; replicas <= 24; replicas += 1) {
  for (const current of ['0', '1', '17', '42', '60', '63', '66', '90', '120', '240', '999']) {
    for (const tolerance of ['0', '5', '10', '25', '100']) {
      const [min, lo, hi] = ranges[swept % ranges.length];
      const input = {
        replicas: String(replicas),
        unit: units[swept % units.length],
        current,
        target: '60',
        tolerance,
        min: lo,
        max: hi
      };
      const page = C.calculate(input);
      const ref = oracle(input);
      assert.equal(page.request, ref.request, 'oracle request ' + JSON.stringify(input));
      assert.equal(page.desired, ref.desired, 'oracle desired ' + JSON.stringify(input));
      assert.equal(page.withinTolerance, ref.within, 'oracle tolerance ' + JSON.stringify(input));
      assert.equal(page.clamped, ref.clamped, 'oracle clamp ' + JSON.stringify(input));
      if (!ref.within) {
        assert.ok(page.desired >= Number(lo) && page.desired <= Number(hi), 'bounds hold ' + JSON.stringify(input));
      } else {
        assert.equal(page.desired, replicas, 'a held count keeps its replicas');
      }
      assert.equal(page.action, page.desired > replicas ? 'scale up' : page.desired < replicas ? 'scale down' : 'hold', 'action follows the count');
      close(page.predicted, current === '0' ? 0 : Number(current) * replicas / page.desired, 'predicted average');
      close(page.predicted, ref.predicted, 'oracle predicted average');
      swept += 1;
      assert.ok(min === undefined || true);
    }
  }
}
assert.equal(swept, 24 * 11 * 5, 'every swept combination ran');

// ---------- The tolerance band holds the count, and only inside the band.
assert.equal(run({ current: '66' }).withinTolerance, true, 'the upper edge of a ten percent band holds');
assert.equal(run({ current: '66' }).desired, 6, 'the edge holds the count');
assert.equal(run({ current: '54' }).withinTolerance, true, 'the lower edge holds');
assert.equal(run({ current: '67' }).withinTolerance, false, 'just above the edge scales');
assert.equal(run({ current: '67' }).request, 7, 'just above the edge requests seven');
assert.equal(run({ current: '53' }).request, 6, 'just below the edge requests six');
assert.equal(run({ tolerance: '0', current: '60' }).withinTolerance, true, 'zero tolerance still holds an exact ratio');
assert.equal(run({ tolerance: '0', current: '60.5' }).withinTolerance, false, 'zero tolerance moves on any deviation');
assert.equal(run({ tolerance: '100', current: '0' }).withinTolerance, true, 'a full tolerance holds at zero load');
assert.equal(run({ tolerance: '25', current: '45' }).withinTolerance, true, 'a quarter tolerance holds at three quarters');

// ---------- The limits clamp the request in both directions.
const capped = run({ replicas: '4', current: '150', unit: 'millicores', target: '50', max: '5' });
assert.equal(capped.request, 12, 'the request ignores the cap');
assert.equal(capped.desired, 5, 'the cap wins');
assert.equal(capped.clamped, 'max', 'clamped at the maximum');
close(capped.predicted, 120, 'a capped count settles above target');
const floored = run({ replicas: '2', current: '0' });
assert.equal(floored.request, 0, 'no load asks for nothing');
assert.equal(floored.desired, 2, 'the floor keeps two running');
assert.equal(floored.clamped, 'min', 'clamped at the minimum');
assert.equal(floored.action, 'hold', 'a floor equal to the count holds');
const halved = run({ replicas: '10', current: '30' });
assert.equal(halved.desired, 5, 'half the load halves the count');
assert.equal(halved.action, 'scale down', 'scale down');
close(halved.predicted, 60, 'halving restores the target');
const single = run({ replicas: '3', current: '100', unit: 'rps', target: '200', min: '1' });
assert.equal(single.desired, 2, 'a third of the target request two');
assert.equal(single.action, 'scale down', 'a decrease is a scale down');

// ---------- Rounding: the ceiling is exact, so a product a hair under a whole number stays.
assert.equal(C.ceilRatio(8, 1n, 1n), 8, 'a whole product stays whole');
assert.equal(C.ceilRatio(3, 5n, 2n), 8, 'a real fraction rounds up');
assert.equal(C.ceilRatio(0, 5n, 2n), 0, 'zero stays zero');
assert.equal(C.ceilRatio(9, 100n, 90n), 10, 'nine at 100 against 90 requests ten, not eleven');
assert.equal(C.ceilRatio(3, 1n, 3n), 1, 'a third rounds up to one');
assert.equal(C.ceilRatio(10, 999n, 1000n), 10, 'a hair under ten stays ten');

// ---------- The sweep repeats the decision across the metric's range.
for (const row of example.sweep) {
  close(row.average, 60 * row.factor, 'sweep average at ' + row.factor);
  const step = C.decide(6, BigInt(Math.round(row.factor * 100)), 100n, 10n, 1n, 2, 10);
  assert.equal(row.request, step.request, 'sweep request at ' + row.factor);
  assert.equal(row.desired, step.desired, 'sweep desired at ' + row.factor);
  assert.equal(row.action, step.action, 'sweep action at ' + row.factor);
}
assert.deepEqual(example.sweep.map((row) => row.desired), [2, 3, 5, 6, 6, 6, 8, 9, 10], 'the ladder of decisions');

// ---------- Advisories fire where the prose says they do.
assert.ok(run({ current: '63' }).advisories.some((line) => line.includes('inside the 10 percent tolerance')), 'tolerance advisory');
assert.ok(capped.advisories.some((line) => line.includes('capped by the maximum')), 'cap advisory');
assert.ok(floored.advisories.some((line) => line.includes('asks for no replicas at all')), 'zero-load advisory');
assert.ok(run({ tolerance: '0', current: '90' }).advisories.some((line) => line.includes('rescales on the smallest deviation')), 'zero-tolerance advisory');
assert.ok(run({ replicas: '20', max: '10' }).advisories.some((line) => line.includes('is above the maximum of 10')), 'count above the maximum advisory');
assert.ok(run({ replicas: '1', min: '4' }).advisories.some((line) => line.includes('is below the minimum of 4')), 'count below the minimum advisory');
assert.ok(run({ replicas: '3', current: '200', max: '20' }).advisories.some((line) => line.includes('at least double the target')), 'doubling advisory');
assert.ok(run({ replicas: '3', min: '5', max: '6', current: '200' }).advisories.some((line) => line.includes('leaves one step of movement')), 'narrow-range advisory');
assert.ok(!run({}).advisories.some((line) => line.includes('capped by the maximum')), 'no cap advisory when nothing is capped');
assert.ok(!run({}).advisories.some((line) => line.includes('rescales on the smallest deviation')), 'no tolerance advisory at ten percent');

// ---------- Formatting helpers.
assert.equal(C.formatNumber(80), '80');
assert.equal(C.formatNumber(63.5), '63.5');
assert.equal(C.formatNumber(0.001), '0.001');
assert.equal(C.formatNumber(0), '0');
assert.equal(C.formatValue(80, 'percent'), '80%');
assert.equal(C.formatValue(150, 'millicores'), '150m');
assert.equal(C.formatValue(40, 'rps'), '40/s');
assert.equal(C.formatRatio(4 / 3), '\u00d71.33');
assert.equal(C.formatRatio(1), '\u00d71');
assert.equal(C.plural(1, 'replica', 'replicas'), '1 replica');
assert.equal(C.plural(8, 'replica', 'replicas'), '8 replicas');

// ---------- Refusals name the input and the range.
const refusals = [
  [{ replicas: '' }, 'Enter the current replicas.'],
  [{ replicas: 'six' }, 'The current replicas must be a whole number.'],
  [{ replicas: '2.5' }, 'The current replicas must be a whole number.'],
  [{ replicas: '0' }, 'The current replicas must be between 1 and 10000 replicas.'],
  [{ replicas: '10001' }, 'The current replicas must be between 1 and 10000 replicas.'],
  [{ unit: 'cores' }, 'Choose a metric unit from the list.'],
  [{ unit: '' }, 'Choose a metric unit from the list.'],
  [{ current: '' }, 'Enter the current average.'],
  [{ current: 'eighty' }, 'The current average must be a number.'],
  [{ current: '-1' }, 'The current average must be between 0 and 1000000000.'],
  [{ current: '1000000001' }, 'The current average must be between 0 and 1000000000.'],
  [{ target: '' }, 'Enter the target average.'],
  [{ target: 'sixty' }, 'The target average must be a number.'],
  [{ target: '0' }, 'The target average must be between 0.001 and 1000000000.'],
  [{ target: '2000000000' }, 'The target average must be between 0.001 and 1000000000.'],
  [{ tolerance: '' }, 'Enter the tolerance.'],
  [{ tolerance: 'ten' }, 'The tolerance must be a number, in percent.'],
  [{ tolerance: '-1' }, 'The tolerance must be between 0 and 100 percent.'],
  [{ tolerance: '101' }, 'The tolerance must be between 0 and 100 percent.'],
  [{ min: '' }, 'Enter the minimum replicas.'],
  [{ min: '0' }, 'The minimum replicas must be between 1 and 10000 replicas.'],
  [{ max: '' }, 'Enter the maximum replicas.'],
  [{ max: '10001' }, 'The maximum replicas must be between 1 and 10000 replicas.'],
  [{ min: '9', max: '3' }, 'The minimum replicas must not exceed the maximum replicas.']
];
for (const [over, message] of refusals) {
  assert.equal(failure(over), message, JSON.stringify(over));
}

// ---------- Every catalog case replays with its published expectation.
let golden = 0;
let boundary = 0;
let validation = 0;
for (const testCase of record.testCases) {
  if (testCase.expectedError) {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    validation += 1;
    continue;
  }
  const result = C.calculate(Object.assign({}, testCase.input));
  for (const [key, value] of Object.entries(testCase.expected)) {
    if (typeof value === 'number') {
      approx(result[key], value, `${testCase.name} / ${key}`);
    } else {
      assert.equal(result[key], value, `${testCase.name} / ${key}`);
    }
  }
  const ref = oracle(testCase.input);
  assert.equal(result.request, ref.request, `${testCase.name} / oracle request`);
  assert.equal(result.desired, ref.desired, `${testCase.name} / oracle desired`);
  assert.equal(result.sweep.length, 9, `${testCase.name} / sweep rows`);
  if (testCase.kind === 'golden') golden += 1;
  else boundary += 1;
}
assert.equal(golden, 6, 'golden cases');
assert.equal(boundary, 6, 'boundary cases');
assert.equal(validation, 21, 'validation cases');
assert.equal(record.testCases.length, 33, 'catalog case count');

// ---------- The catalog record itself.
assert.equal(record.name, 'Kubernetes HPA Replica Calculator');
assert.equal(record.category, 'Developer');
assert.equal(record.subcategory, 'Planning');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.ok(record.description.length > 80, 'description explains the tool');
assert.ok(record.method.includes('rounded up'), 'the method states the rounding');
assert.ok(record.method.includes('tolerance of 1.0'), 'the method states the tolerance');
assert.ok(record.tags.includes('autoscaling') && record.tags.includes('replicas'), 'tags');
assert.ok(record.aliases.includes('Horizontal Pod Autoscaler Calculator'), 'aliases');
assert.equal(record.sources.length, 1, 'one citation');
assert.equal(record.sources[0].url, 'https://kubernetes.io/docs/tasks/run-application/horizontal-pod-autoscale/');
assert.match(record.sources[0].title, /Horizontal Pod Autoscaling/);

// ---------- The page contract.
assert.match(html, /<h1>Kubernetes HPA Replica Calculator<\/h1>/);
assert.ok(html.includes('novalidate'), 'the form is novalidate');
for (const id of ['replicas', 'unit', 'current', 'target', 'tolerance', 'min', 'max']) {
  assert.ok(new RegExp(`<label[^>]*for="${id}"`).test(html), `${id} is labelled`);
}
assert.ok(html.includes('aria-live="polite"'), 'results are announced');
assert.ok(html.includes('role="alert"'), 'the error line is an alert');
assert.ok(!/https?:\/\/(?!www\.w3\.org\/2000\/svg)/.test(html), 'no off-site URLs in the page');
assert.ok(/<th scope="col">Action<\/th>/.test(html), 'the sweep table names the action');
assert.ok(html.includes('attr(data-label)') && /dataset\.label = label/.test(html), 'the stacked table carries its data labels');

// Growth pins for this cycle.
assert.equal(catalog.tools.length, 3022, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2760, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Developer').length, 78, 'Developer count');

console.log(`${slug}: ${swept} oracle sweeps, ${record.testCases.length} catalog cases, refusals and page contract ok`);
