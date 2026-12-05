/* Swim stroke efficiency: the published SWOLF definition, the stroke-rate and
   distance-per-stroke identities, the speed gate, catalog replay and the page's
   offline contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'swim-stroke-efficiency-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* swim-stroke-efficiency-core:start */';
const endMarker = '/* swim-stroke-efficiency-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = SwimStrokeEfficiencyCore;', sandbox);
const C = sandbox.module.exports;
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.build(input));
const fail = (input) => {
  try { C.build(input); } catch (error) { return error.message; }
  return null;
};

// ---- The published definition and the default headline: 30 seconds plus
// 15 strokes is a SWOLF of 45, exactly as Garmin's swim terminology states.
const base = { pool: '25m', time: '0:30', strokes: '15' };
const def = run(base);
assert.equal(def.swolf, 45, 'the published example scores 45');
assert.equal(def.swolfText, '45.0');
assert.equal(def.strokeRate, 30);
assert.equal(def.distancePerStroke, 1.6667);
assert.equal(def.speed, 0.8333);
assert.equal(def.pace100, 120);
assert.equal(def.warnings.length, 0);
assert.ok(def.summary.includes('45.0'), 'the summary carries the score');
assert.ok(def.summary.includes('2:00.0'), 'the summary carries the pace');
assert.ok(def.explanation.some((line) => line.includes('30 s + 15')), 'the explanation shows the sum');
assert.equal(def.statusKind, 'ok');

// ---- Independent recomputation over seeded geometries: the page's rounded
// figures agree with direct arithmetic on the raw inputs, and the speed is
// exactly stroke rate times distance per stroke.
let seed = 20261202;
const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const sample = (low, high) => low + (high - low) * rand();
const pools = { '25m': 25, '25yd': 25, '50m': 50, '50yd': 50 };
let checked = 0;
while (checked < 250) {
  const pool = Object.keys(pools)[Math.floor(rand() * 4)];
  const length = pools[pool];
  const seconds = Math.round(sample(6, 500) * 100) / 100;
  const strokes = 4 + Math.floor(rand() * 97);
  const speedExact = length / seconds;
  if (speedExact < 0.1 || speedExact > 3) continue;
  const result = run({ pool, time: String(seconds), strokes: String(strokes) });
  assert.ok(Math.abs(result.swolf - (seconds + strokes)) < 1e-9, 'SWOLF is time plus strokes');
  assert.ok(Math.abs(result.strokeRate - (60 * strokes / seconds)) < 5e-5, 'stroke rate');
  assert.ok(Math.abs(result.distancePerStroke - (length / strokes)) < 5e-5, 'distance per stroke');
  assert.ok(Math.abs(result.speed - speedExact) < 5e-5, 'speed');
  assert.ok(Math.abs(result.pace100 - (100 / speedExact)) < 5e-3, 'pace per 100');
  assert.ok(Math.abs(result.speed - (result.strokeRate / 60) * result.distancePerStroke) < 3e-2,
    'speed equals stroke rate times distance per stroke, within the displayed rounding');
  checked += 1;
}

// ---- Boundaries and the warning rules.
const four = run({ pool: '25m', time: '0:30', strokes: '4' });
assert.equal(four.strokeRate, 8);
assert.equal(four.warnings.length, 2, 'a very long stroke and a very low rate both warn');
const hundred = run({ pool: '25m', time: '0:30', strokes: '100' });
assert.equal(hundred.distancePerStroke, 0.25, 'a quarter-metre stroke is accepted without a distance warning');
assert.equal(hundred.warnings.length, 1, 'only the high stroke rate warns');
assert.equal(run({ pool: '25m', time: '8.4', strokes: '4' }).speed, 2.9762, 'the fast speed boundary is accepted');
assert.equal(run({ pool: '25m', time: '4:10', strokes: '100' }).speed, 0.1, 'the slow speed boundary is accepted');
assert.equal(run({ pool: '50m', time: '0:16.7', strokes: '100' }).speed, 2.994, 'the 50 m fast boundary is accepted');
assert.equal(run({ pool: '50m', time: '8:20', strokes: '4' }).speed, 0.1, 'the 50 m slow boundary is accepted');
assert.equal(fail({ pool: '25m', time: '0:05', strokes: '15' }),
  'Those entries give a speed of 5.00 m/s, outside the 0.1 to 3.0 m/s this page accepts; check the length time and the pool length.');
assert.equal(fail({ pool: '25m', time: '5:00', strokes: '15' }),
  'Those entries give a speed of 0.08 m/s, outside the 0.1 to 3.0 m/s this page accepts; check the length time and the pool length.');
assert.equal(fail({ pool: '25m', time: '0:30', strokes: '3' }),
  'Stroke count must be between 4 and 100 strokes per length.');
assert.equal(fail({ pool: '25m', time: '0:30', strokes: '101' }),
  'Stroke count must be between 4 and 100 strokes per length.');

// ---- Refusals, pinned by their exact wording.
assert.equal(fail({ pool: '25m', time: '', strokes: '15' }),
  'Enter the length time as seconds or minutes:seconds (for example 0:30).');
assert.equal(fail({ pool: '25m', time: 'half', strokes: '15' }),
  'Enter the length time as seconds (30) or minutes:seconds (0:30); "half" is not a time.');
assert.equal(fail({ pool: '25m', time: '0:60', strokes: '15' }),
  'The seconds in the length time must be below 60; "0:60" is not a valid time.');
assert.equal(fail({ pool: '25m', time: '0:04', strokes: '15' }),
  'The length time must be between 5 seconds and 10:00; "0:04" is outside that range.');
assert.equal(fail({ pool: '25m', time: '10:01', strokes: '15' }),
  'The length time must be between 5 seconds and 10:00; "10:01" is outside that range.');
assert.equal(fail({ pool: '25m', time: '0:30', strokes: '' }),
  'Enter the stroke count for the length.');
assert.equal(fail({ pool: '25m', time: '0:30', strokes: '15.5' }),
  'Stroke count must be a whole number.');
assert.equal(fail({ pool: '33m', time: '0:30', strokes: '15' }),
  'Choose a pool length of 25 m, 25 yd, 50 m or 50 yd.');

// ---- Catalog replay: every recorded case, within the recorded precision.
const kinds = (kind) => entry.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(entry.testCases.length, 24, 'the record carries the full case table');
assert.equal(kinds('golden'), 6);
assert.equal(kinds('boundary'), 6);
assert.equal(kinds('validation'), 12);
for (const testCase of entry.testCases) {
  if (testCase.expected.error) {
    assert.equal(fail(testCase.input), testCase.expected.error, testCase.name);
    continue;
  }
  const result = run(testCase.input);
  for (const [key, value] of Object.entries(testCase.expected)) {
    if (key === 'warnings') {
      assert.equal(result.warnings.length, value, testCase.name + ' warnings');
    } else if (typeof value === 'number') {
      assert.ok(Math.abs(result[key] - value) < 1e-6, testCase.name + ' ' + key + ': ' + result[key] + ' vs ' + value);
    } else {
      assert.equal(result[key], value, testCase.name + ' ' + key);
    }
  }
}

// ---- Uniqueness: no other record claims this slug, name or alias, and no
// other tool already offers a swimming SWOLF or stroke-efficiency score.
const keyOwners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!keyOwners.has(folded)) keyOwners.set(folded, new Set());
    keyOwners.get(folded).add(tool.slug);
  }
}
for (const key of [entry.slug, entry.name].concat(entry.aliases)) {
  assert.deepEqual(Array.from(keyOwners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'aliases are internally unique');
assert.equal(new Set(entry.tags).size, entry.tags.length, 'tags are internally unique');
for (const tag of ['health', 'fitness', 'swimming', 'swolf', 'stroke-rate', 'distance-per-stroke']) {
  assert.ok(entry.tags.includes(tag), 'new tag present: ' + tag);
}
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const haystack = [tool.slug, tool.name, tool.description, (tool.aliases || []).join(' '), (tool.tags || []).join(' ')]
    .join(' ').toLowerCase();
  assert.ok(!/swolf|swim golf|swim stroke efficiency/.test(haystack), 'no duplicate: ' + tool.slug);
}
assert.equal(entry.category, 'Health');
assert.equal(entry.subcategory, 'Estimation & calculation');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.sources.length, 1);
assert.match(entry.sources[0].url, /^https:\/\/www8\.garmin\.com\//);
assert.match(entry.sources[0].title, /Swim Terminology/);

// ---- Page contract: self-contained, offline, keyboard accessible.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'page must not use the network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'page must not load remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'page must not load remote styles');
assert.ok(!/<[a-z][^>]*\son[a-z]+\s*=/i.test(html), 'page must not use inline event handlers');
assert.ok(html.includes('<div id="site-header"></div>'), 'shared header hook missing');
assert.ok(html.includes('<form id="swim-form"'), 'swim form missing');
assert.ok(html.includes('aria-live="polite"'), 'result region must be announced');
assert.ok(html.includes('role="alert"'), 'error region must be announced');
for (const id of ['in-pool', 'in-time', 'in-strokes']) {
  assert.ok(html.includes('id="' + id + '"'), 'control ' + id + ' missing');
  assert.ok(html.includes('for="' + id + '"'), 'label for ' + id + ' missing');
}
assert.equal((html.match(/<button /g) || []).length, 3, 'one submit and two actions');
assert.ok(!/autocomplete="on"/.test(html), 'inputs are not autocompleted');
const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>/g)];
assert.equal(scripts.length, 1, 'one inline script');
const lastScript = html.lastIndexOf('<script');
const lastInline = html.lastIndexOf('<script>');
assert.ok(lastInline > -1 && html.slice(lastScript, lastInline + 8) === '<script>', 'the inline core is the last script, as the CSP hash expects');
assert.ok(!html.includes('http://') && !html.includes('https://'), 'no absolute URLs in the page source');
assert.ok(!/unsafe-eval/.test(html), 'no eval permission requested');

assert.equal(catalog.tools.length, 2741, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2480, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Health').length, 52, 'Health count');

console.log('swim stroke efficiency: ' + entry.testCases.length + ' catalog cases, ' + checked + ' seeded geometries, warnings and page contract pass');
