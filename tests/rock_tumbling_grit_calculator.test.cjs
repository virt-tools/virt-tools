/* Regression checks for the rock tumbling grit core: the catalog cases, an
   independent recomputation over a grid of loads and the page's offline
   contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'rock-tumbling-grit-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* rock-tumble-core:start */');
const end = html.indexOf('/* rock-tumble-core:end */');
assert.ok(start > -1 && end > start, 'rock tumbling core markers missing');
const core = html.slice(start, end);
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn RockTumbleCore;\n})')();

function run(input) {
  return C.plan(input);
}

function failure(input) {
  try {
    run(input);
  } catch (error) {
    return error.message;
  }
  return null;
}

const round1 = (value) => Math.round(value * 10) / 10;
const round2 = (value) => Math.round(value * 100) / 100;

// ---- Documented surface.
assert.equal(C.RATE.rotary, 2);
assert.equal(C.RATE.vibratory, 0.5);
assert.equal(C.DAYS_PER_RUN, 7);
assert.equal(C.WEIGHT_MIN, 0.25);
assert.equal(C.WEIGHT_MAX, 15);
assert.equal(C.COARSE_MIN, 1);
assert.equal(C.COARSE_MAX, 4);
assert.deepEqual(Object.keys(C.GRITS).sort(), ['coarse', 'fine', 'medium', 'polish']);
assert.match(C.GRITS.coarse, /60\/90/);
assert.match(C.GRITS.medium, /150\/220/);
assert.match(C.GRITS.fine, /500/);
assert.match(C.GRITS.polish, /aluminium oxide/i);
assert.equal(C.round1(0.75), 0.8);
assert.equal(C.round1(2.25), 2.3);
assert.equal(C.round1(4), 4);

// ---- The default plan, stage by stage.
const base = run({ weightLb: '2', tumbler: 'rotary', coarseRuns: '1' });
assert.equal(base.stageCount, 4);
assert.deepEqual(Array.from(base.stages, (row) => row.charge), [4, 4, 4, 4]);
assert.deepEqual(Array.from(base.stages, (row) => row.days), [7, 7, 7, 7]);
assert.equal(base.stages[0].grit, C.GRITS.coarse);
assert.equal(base.stages[1].grit, C.GRITS.medium);
assert.equal(base.stages[2].grit, C.GRITS.fine);
assert.equal(base.stages[3].grit, C.GRITS.polish);
assert.equal(base.perStage, 4);
assert.equal(base.totalTbsp, 16);
assert.equal(base.totalLb, 1);
assert.equal(base.totalDays, 28);
assert.equal(base.warnings.length, 1, 'a single coarse run is flagged');
assert.match(base.warnings[0], /coarse run/i);

// ---- Repeated coarse runs repeat the coarse stage only.
const repeated = run({ weightLb: '2', tumbler: 'rotary', coarseRuns: '3' });
assert.equal(repeated.stageCount, 6);
assert.equal(repeated.stages.filter((row) => row.grit === C.GRITS.coarse).length, 3);
assert.equal(repeated.stages[3].grit, C.GRITS.medium);
assert.equal(repeated.totalDays, 42);
assert.equal(repeated.totalTbsp, 24);
assert.deepEqual(Array.from(repeated.warnings), []);

// ---- A vibratory bowl has no coarse stage and no day estimate.
const vib = run({ weightLb: '2', tumbler: 'vibratory', coarseRuns: '1' });
assert.equal(vib.stageCount, 3);
assert.equal(vib.stages.some((row) => row.grit === C.GRITS.coarse), false);
assert.equal(vib.stages[0].grit, C.GRITS.medium);
assert.equal(vib.totalDays, null);
assert.equal(vib.coarseRuns, null);
assert.equal(vib.perStage, 1);
assert.equal(vib.stages.every((row) => row.days === null), true);
assert.match(vib.warnings.join(' '), /vibratory bowl cannot shape rough/i);

// ---- Refusals carry their exact message.
assert.equal(C.MESSAGES.weightEmpty, 'Enter the weight of rock in the barrel.');
assert.equal(C.MESSAGES.weightFormat, 'Rock weight must be a number of pounds, such as 2 or 1.5.');
assert.equal(C.MESSAGES.weightRange, 'Rock weight must be between 0.25 and 15 pounds.');
assert.equal(C.MESSAGES.coarseFormat, 'Coarse runs must be a whole number from 1 to 4.');
assert.equal(failure({ weightLb: '', tumbler: 'rotary', coarseRuns: '1' }), C.MESSAGES.weightEmpty);
assert.equal(failure({ weightLb: '1,5', tumbler: 'rotary', coarseRuns: '1' }), C.MESSAGES.weightFormat);
assert.equal(failure({ weightLb: '0.24', tumbler: 'rotary', coarseRuns: '1' }), C.MESSAGES.weightRange);
assert.equal(failure({ weightLb: '15.01', tumbler: 'rotary', coarseRuns: '1' }), C.MESSAGES.weightRange);
assert.equal(failure({ weightLb: '2', tumbler: 'rotary', coarseRuns: '' }), C.MESSAGES.coarseFormat);
assert.equal(failure({ weightLb: '2', tumbler: 'rotary', coarseRuns: '-1' }), C.MESSAGES.coarseFormat);
assert.equal(failure({ weightLb: '2', tumbler: 'vibratory', coarseRuns: 'nope' }), null, 'vibratory ignores coarse runs');
assert.equal(failure({ weightLb: ' 3 lbs ', tumbler: 'rotary', coarseRuns: '1' }), null, 'lb suffix accepted');

// ---- Independent recomputation over a grid of loads and schedules.
const weights = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3, 3.75, 4, 5, 6, 7.5, 8, 10, 12.5, 15];
const plans = [{ tumbler: 'vibratory', coarse: 1, rate: 0.5 }];
for (let coarse = 1; coarse <= 4; coarse += 1) plans.push({ tumbler: 'rotary', coarse, rate: 2 });
let rows = 0;
for (const weight of weights) {
  for (const plan of plans) {
    const result = run({ weightLb: String(weight), tumbler: plan.tumbler, coarseRuns: String(plan.coarse) });
    const count = plan.tumbler === 'rotary' ? 3 + plan.coarse : 3;
    const per = weight * plan.rate;
    const total = per * count;
    const label = plan.tumbler + ' ' + weight + ' lb x' + plan.coarse;
    assert.equal(result.stageCount, count, label + ' stage count');
    assert.equal(result.perStage, round1(per), label + ' per stage');
    assert.equal(result.totalTbsp, round1(total), label + ' total tablespoons');
    assert.equal(result.totalOz, round1(total), label + ' total ounces');
    assert.equal(result.totalLb, round2(total / 16), label + ' total pounds');
    assert.equal(result.totalDays, plan.tumbler === 'rotary' ? 7 * count : null, label + ' days');
    const summed = result.stages.reduce((sum, row) => sum + row.charge, 0);
    assert.ok(Math.abs(summed - result.totalTbsp) <= 0.05 * count + 1e-9, label + ' charges sum to the total');
    assert.equal(result.stages.filter((row) => row.grit === C.GRITS.coarse).length,
      plan.tumbler === 'rotary' ? plan.coarse : 0, label + ' coarse stages');
    rows += 1;
  }
}

// ---- The catalog record and its cases.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(catalog.tools.length, 3117, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2855, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Crafts & Hobbies').length, 80,
  'Crafts & Hobbies count');
assert.equal(entry.category, 'Crafts & Hobbies');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.listed, true);
assert.ok(entry.sources.length >= 2, 'expected at least two sources');
for (const source of entry.sources) assert.match(source.url, /^https:\/\/rocktumbler\.com\//);
assert.ok(entry.testCases.length >= 18, 'expected at least eighteen catalog cases');
const kinds = new Set(entry.testCases.map((testCase) => testCase.kind));
for (const kind of ['golden', 'boundary', 'validation']) assert.ok(kinds.has(kind), 'missing ' + kind + ' case');

for (const testCase of entry.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
  } else {
    const result = run(testCase.input);
    for (const [key, value] of Object.entries(testCase.expected)) {
      if (typeof value === 'number') {
        assert.ok(Math.abs(result[key] - value) < 1e-9, testCase.name + ' ' + key + ': ' + result[key] + ' vs ' + value);
      } else {
        assert.equal(result[key], value, testCase.name + ' ' + key + ': ' + result[key]);
      }
      assert.ok(key in testCase.expected, testCase.name + ' is missing ' + key);
    }
    for (const key of ['tumbler', 'weightLb', 'perStage', 'stageCount', 'totalTbsp', 'totalOz', 'totalLb', 'totalDays', 'coarseRuns']) {
      assert.ok(key in testCase.expected, testCase.name + ' is missing ' + key);
    }
  }
}

// ---- The page stays self-contained and offline.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'page must not use the network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'page must not load remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'page must not load remote styles');
assert.ok(html.includes('<form id="tumble-form"'), 'page form missing');
assert.ok(html.includes('aria-live="polite"'), 'result region must be announced');
assert.ok(html.includes('role="alert"'), 'error region must be announced');
for (const id of ['weight', 'tumbler', 'coarse', 'err', 'out', 'warn', 'rows']) {
  assert.ok(html.includes('id="' + id + '"'), 'control ' + id + ' missing');
}
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'page must not use inline event handlers');
assert.ok(html.includes('RockTumbleCore.plan'), 'page must plan through the core');

console.log('rock tumbling grit calculator: ' + entry.testCases.length + ' catalog cases, '
  + rows + ' grid plans and the invariants passed');
