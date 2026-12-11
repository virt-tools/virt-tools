/* VBT load-velocity profile: the least-squares fit against an independent
   implementation, the published velocity thresholds, catalog replay and the
   page's offline contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'vbt-load-velocity-profile';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* vbt-core:start */';
const endMarker = '/* vbt-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = VbtCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.analyse(input));
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};
const near = (got, want, tol, label) => assert.ok(Math.abs(got - want) <= tol,
  `${label}: ${got} != ${want} (tol ${tol})`);

// ---- Constants, defaults and the published reference thresholds.
assert.equal(C.PRESETS.bench.threshold, 0.17);
assert.equal(C.PRESETS.squat.threshold, 0.32);
assert.equal(C.PRESETS.custom.threshold, null);
assert.deepEqual(plain(C.DEFAULTS), {
  unit: 'kg', preset: 'bench', threshold: '0.17',
  loads: ['60', '80', '100', ''], velocities: ['0.71', '0.49', '0.30', ''],
});
assert.equal(C.MIN_LOAD, 0.1);
assert.equal(C.MAX_LOAD, 1000);
assert.equal(C.MIN_VELOCITY, 0.05);
assert.equal(C.MAX_VELOCITY, 4);
assert.equal(C.MIN_THRESHOLD, 0.05);
assert.equal(C.MAX_THRESHOLD, 2);
assert.deepEqual(plain(C.LADDER), [1.2, 1, 0.8, 0.6, 0.4]);

// ---- An exactly linear profile is recovered exactly.
const exact = run({
  preset: 'custom', threshold: '0.2',
  loads: ['40', '70', '100', '130'], velocities: ['1.08', '0.84', '0.60', '0.36'],
});
near(exact.intercept, 1.4, 1e-12, 'exact intercept');
near(exact.slope, -0.008, 1e-12, 'exact slope');
near(exact.r2, 1, 1e-12, 'exact r2');
near(exact.estimate, 150, 1e-9, 'exact estimate');

// ---- Independent least-squares implementation (unnormalised normal equations).
function referenceFit(points) {
  const n = points.length;
  const sx = points.reduce((total, [x]) => total + x, 0);
  const sy = points.reduce((total, [, y]) => total + y, 0);
  const sxx = points.reduce((total, [x]) => total + x * x, 0);
  const sxy = points.reduce((total, [x, y]) => total + x * y, 0);
  const slope = (n * sxy - sx * sy) / (n * sxx - sx * sx);
  const intercept = (sy - slope * sx) / n;
  const meanY = sy / n;
  const ssRes = points.reduce((total, [x, y]) => total + (y - (intercept + slope * x)) ** 2, 0);
  const ssTot = points.reduce((total, [, y]) => total + (y - meanY) ** 2, 0);
  return { intercept, slope, r2: 1 - ssRes / ssTot };
}

// A small deterministic generator keeps the sweep reproducible.
let seed = 20261206;
function next() {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
}
let sweep = 0;
for (let caseIndex = 0; caseIndex < 40; caseIndex += 1) {
  const count = 2 + Math.floor(next() * 3);
  const intercept = 1.3 + next() * 0.5;
  const slope = -(0.004 + next() * 0.012);
  // Keep every generated velocity inside the page's accepted band.
  const ceiling = (intercept - 0.45) / (-slope);
  const minLoad = Math.max(10, Math.floor(ceiling * (0.2 + next() * 0.1)));
  const maxLoad = Math.floor(ceiling * 0.92);
  const loads = [];
  const velocities = [];
  const points = [];
  for (let i = 0; i < count; i += 1) {
    const load = Math.round(minLoad + (maxLoad - minLoad) * i / (count - 1));
    const velocity = Math.max(0.2, intercept + slope * load + (next() - 0.5) * 0.03);
    const rounded = velocity.toFixed(4);
    loads.push(String(load));
    velocities.push(rounded);
    points.push([load, Number(rounded)]);
  }
  const threshold = 0.12 + next() * 0.2;
  const result = run({
    preset: 'custom', threshold: threshold.toFixed(2),
    loads: loads.concat(''), velocities: velocities.concat(''),
  });
  const reference = referenceFit(points);
  near(result.intercept, reference.intercept, 1e-6, 'sweep intercept');
  near(result.slope, reference.slope, 1e-6, 'sweep slope');
  near(result.r2, reference.r2, 1e-6, 'sweep r2');
  const expected = (Number(threshold.toFixed(2)) - reference.intercept) / reference.slope;
  near(result.estimate, expected, 1e-5, 'sweep estimate');
  // The report is self-consistent: the fitted line reaches the threshold there.
  near(reference.intercept + reference.slope * result.estimate, Number(threshold.toFixed(2)), 1e-6, 'sweep round trip');
  // Every ladder row sits on the line and is a positive load below the intercept.
  for (const row of result.ladder) {
    assert.ok(row.load > 0, 'ladder load must be positive');
    assert.ok(row.velocity < result.intercept, 'ladder velocity must sit below the zero-load velocity');
    near(reference.intercept + reference.slope * row.load, row.velocity, 1e-6, 'ladder on the line');
  }
  sweep += 1;
}
assert.equal(sweep, 40);

// ---- The default case.
const base = run({});
assert.equal(base.unit, 'kg');
assert.equal(base.preset, 'bench');
assert.equal(base.points, 3);
assert.equal(base.intercept, 1.32);
assert.equal(base.slope, -0.01025);
assert.equal(base.r2, 0.998219);
assert.equal(base.estimate, 112.195122);
assert.equal(base.estimateText, '112.2 kg');
assert.equal(base.headline, '112.2 kg at 0.17 m/s');
assert.equal(base.fitText, 'v = 1.32 \u2212 0.01025 \u00d7 load');
assert.equal(base.slopeText, '\u2212' + '0.01025 m/s per kg');
assert.equal(base.thresholdText, '0.17 m/s');
assert.equal(base.ladder.length, 5);
assert.deepEqual(base.ladder[0], { velocity: 1.2, load: 11.707317, label: 'Load at 1.20 m/s', text: '11.7 kg' });
assert.deepEqual(base.ladder[4], { velocity: 0.4, load: 89.756098, label: 'Load at 0.40 m/s', text: '89.8 kg' });

// ---- A ladder velocity at or above the zero-load velocity is dropped.
const shallow = run({ preset: 'custom', threshold: '0.5', loads: ['20', '40', ''], velocities: ['0.9', '0.7', ''] });
assert.ok(!shallow.ladder.some((row) => row.velocity >= shallow.intercept), 'ladder must stop below v0');
assert.equal(shallow.ladder.length, 4, 'a shallow line drops the fastest rung');
assert.deepEqual(plain(shallow.ladder.map((row) => row.velocity)), [1, 0.8, 0.6, 0.4]);

// ---- An edited threshold is reported as such, and the presets fill their own.
const edited = run({ threshold: '0.10' });
assert.equal(edited.estimate, 119.02439);
assert.ok(edited.subText.includes('instead of the bench press reference of 0.17 m/s'), edited.subText);
const twoPoint = run({ preset: 'custom', threshold: '0.25', loads: ['50', '100', ''], velocities: ['1.10', '0.60', ''] });
assert.ok(twoPoint.subText.includes('Two points fit a line exactly'), twoPoint.subText);

// ---- Numeric inputs and comma decimals are accepted.
assert.equal(run({ loads: [60, 80, 100], velocities: [0.71, 0.49, 0.30] }).estimate, 112.195122);
assert.equal(run({ loads: ['60,5', '80', '100', ''], velocities: ['0,71', '0.49', '0.30', ''] }).points, 3);

// ---- Catalog replay, including refusals.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
assert.equal(catalog.tools.length, 2892, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2631, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Health').length, 60, 'Health count');
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog entry missing');
assert.equal(entry.name, 'VBT Load\u2013Velocity Profile Calculator');
assert.equal(entry.category, 'Health');
assert.equal(entry.listed, true);
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.ok(entry.method.length > 400, 'method should explain the model');
assert.ok(entry.testCases.length >= 20, 'enough catalog cases');

let goldens = 0;
let refusals = 0;
for (const testCase of entry.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    refusals += 1;
    continue;
  }
  const result = run(testCase.input);
  for (const [key, value] of Object.entries(testCase.expected)) {
    if (Array.isArray(value)) {
      assert.deepEqual(result[key], value, testCase.name + ' ' + key);
    } else {
      assert.equal(result[key], value, testCase.name + ' ' + key);
    }
  }
  assert.ok(!Number.isNaN(result.estimate), testCase.name + ' produced NaN');
  goldens += 1;
}
assert.ok(goldens >= 8 && refusals >= 10, 'case mix');

// ---- Sources are specific and reachable-looking.
assert.ok(Array.isArray(entry.sources) && entry.sources.length === 3, 'sources missing');
for (const source of entry.sources) {
  assert.ok(source.title.length > 60, 'source title must be specific: ' + source.title);
  assert.ok(/^https:\/\//.test(source.url), 'source needs an https URL');
}
assert.ok(entry.sources.some((source) => source.url.includes('ijspp/16/8/article-p1074')));
assert.ok(entry.sources.some((source) => source.url.includes('PMC6226068')));

// ---- Uniqueness: no other record claims this slug, name or alias.
const others = catalog.tools
  .filter((tool) => tool.slug !== slug)
  .flatMap((tool) => [tool.slug, tool.name, ...(tool.aliases || [])].map((value) => value.toLowerCase()));
for (const value of [entry.name, ...entry.aliases]) {
  assert.ok(!others.includes(value.toLowerCase()), 'duplicate name or alias: ' + value);
}

// ---- The page stays self-contained, offline and keyboard accessible.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'page must not use the network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'page must not load remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'page must not load remote styles');
assert.ok(html.includes('<form id="vbt-form"'), 'page form missing');
assert.ok(html.includes('aria-live="polite"'), 'result region must be announced');
assert.ok(html.includes('role="alert"'), 'error region must be announced');
assert.ok(html.includes('<div id="site-header"></div>'), 'shared header hook missing');
const controls = ['unit', 'preset', 'threshold', 'load1', 'vel1', 'load2', 'vel2', 'load3', 'vel3', 'load4', 'vel4'];
for (const id of controls) {
  assert.ok(html.includes('id="' + id + '"'), 'control ' + id + ' missing');
  assert.ok(html.includes('for="' + id + '"'), 'label for ' + id + ' missing');
}
assert.ok(!/\son(?:click|change|input|submit|load|error|keydown|keyup|focus|blur|mouseover)\s*=/i.test(html), 'page must not use inline event handlers');
assert.ok(!/type="hidden"/i.test(html), 'no hidden inputs');
assert.equal((html.match(/<option value="/g) || []).length, 5, 'unit and preset options');

console.log('vbt load-velocity profile: ' + goldens + ' golden and ' + refusals + ' refusal cases, '
  + sweep + ' independent fit sweeps and the page contract pass');
