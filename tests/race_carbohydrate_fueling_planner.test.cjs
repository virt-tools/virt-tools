/* Race carbohydrate fueling planner: the serving-cadence model, tier
   boundaries, refusal wording, catalog replay and the page's offline contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'race-carbohydrate-fueling-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* fuel-core:start */';
const endMarker = '/* fuel-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = FuelCore;', sandbox);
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

// ---- The shipped default: 3 h at 60 g/h with 22 g gels from 15 minutes.
const def = run({ duration: '180', rate: '60', serving: '22', first: '15' });
assert.equal(def.servings, 8);
assert.equal(def.targetTotal, 180);
assert.equal(def.plannedTotal, 176);
assert.equal(def.deliveredRate, 58.7);
assert.equal(def.interval, 22);
assert.equal(def.hours, 3);
assert.equal(def.firstElapsed, '15:00');
assert.equal(def.lastElapsed, '2:49:00');
assert.equal(def.schedule.length, 8);
assert.equal(def.schedule[1], '37:00');
assert.equal(def.schedule[7], '2:49:00');
assert.equal(def.warnings.length, 0);
assert.equal(def.statusKind, 'ok');
assert.ok(def.summary.includes('8 servings of 22 g'), 'summary carries the serving count');
assert.ok(def.summary.includes('2:49:00'), 'summary carries the last time');
assert.ok(def.explanation.some((line) => line.includes('60 \u00d7 180 \u00f7 60 = 180')), 'explanation shows the total');
assert.ok(def.explanation.some((line) => line.includes('60 \u00d7 22 \u00f7 60 = 22.0')), 'explanation shows the cadence');

// ---- Independent sweep: 200 seeded plans, recomputed from the raw inputs.
let seed = 20261202;
const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
let checked = 0;
while (checked < 200) {
  const duration = 30 + Math.floor(rand() * 1411);           // 30 to 1440 minutes
  const rate = 10 + Math.floor(rand() * 111);                // 10 to 120 g/h
  const serving = 5 + Math.floor(rand() * 96);               // 5 to 100 g
  const first = Math.floor(rand() * Math.min(61, duration));
  const input = { duration: String(duration), rate: String(rate), serving: String(serving), first: String(first) };
  const result = run(input);
  const interval = 60 * serving / rate;
  const expectedServings = Math.floor((duration - first) / interval - 1e-9) + 1;
  assert.equal(result.servings, expectedServings, 'serving count is the cadence fit: ' + JSON.stringify(input));
  assert.ok(Math.abs(result.interval - interval) < 1e-3, 'interval is the raw cadence');
  assert.equal(result.plannedTotal, expectedServings * serving, 'planned total is whole servings');
  assert.ok(Math.abs(result.deliveredRate - (expectedServings * serving) / (duration / 60)) < 0.06,
    'delivered rate is the planned total per hour');
  assert.ok(Math.abs(result.targetTotal - rate * duration / 60) < 0.06, 'target total is rate times hours');
  assert.equal(result.schedule.length, expectedServings, 'one time per serving');
  assert.equal(result.firstElapsed, result.schedule[0], 'first time is the first serving');
  assert.equal(result.lastElapsed, result.schedule[result.schedule.length - 1], 'last time is the last serving');
  assert.ok(result.schedule[result.schedule.length - 1].length > 0, 'last time renders');
  assert.equal(result.statusKind, result.warnings.length ? 'warning' : 'ok', 'status follows the warnings');
  if (duration <= 60) {
    assert.ok(result.warnings.some((line) => line.includes('60 minutes or less')), 'short event is flagged');
  } else {
    const band = duration <= 150 ? [30, 60] : [60, 90];
    assert.deepEqual(result.range, band, 'band follows the duration');
    if (rate < band[0] || rate > band[1]) {
      assert.ok(result.warnings.some((line) => line.includes('published')), 'outside the band is flagged');
    }
  }
  checked += 1;
}

// ---- Tier boundaries and the cadence-fit arithmetic around them.
assert.equal(run({ duration: '150', rate: '60', serving: '30', first: '15' }).range[1], 60, '150 minutes is still the first band');
assert.equal(run({ duration: '151', rate: '60', serving: '30', first: '15' }).range[0], 60, '151 minutes moves to the second band');
assert.equal(run({ duration: '61', rate: '30', serving: '22', first: '15' }).range[0], 30, '61 minutes is inside the first band');
assert.equal(run({ duration: '60', rate: '30', serving: '22', first: '15' }).range, null, '60 minutes has no band');
assert.equal(run({ duration: '1440', rate: '120', serving: '5', first: '0' }).servings, 576, 'the 24-hour limit is usable');
assert.equal(run({ duration: '30', rate: '120', serving: '5', first: '25' }).servings, 2, 'servings stop before the finish');
assert.equal(run({ duration: '180', rate: '90', serving: '30', first: '0' }).servings, 9, 'a serving every 20 minutes from the gun, none at the finish');
assert.equal(run({ duration: '180', rate: '90', serving: '30', first: '0' }).deliveredRate, 90, 'the clean cadence lands on target');
assert.equal(fail({ duration: '30', rate: '60', serving: '22', first: '30' }),
  'The first serving must come before the finish; 30 minutes is not before a 30-minute event.');
assert.equal(run({ duration: '180', rate: '120', serving: '5', first: '0' }).warnings.filter((line) => line.includes('more frequent')).length, 1, 'a 2.5-minute cadence warns');
assert.equal(run({ duration: '180', rate: '60', serving: '10', first: '0' }).warnings.filter((line) => line.includes('more frequent')).length, 0, 'exactly ten minutes does not warn');
assert.equal(run({ duration: '120', rate: '30', serving: '22', first: '15' }).warnings.length, 0, 'exactly ten percent over does not warn');
assert.equal(run({ duration: '61', rate: '30', serving: '22', first: '15' }).warnings.length, 1, 'more than ten percent over warns');

// ---- Refusals, pinned by their exact wording.
assert.equal(fail({ duration: '', rate: '60', serving: '22', first: '15' }),
  'Enter the planned duration in minutes.');
assert.equal(fail({ duration: '2h', rate: '60', serving: '22', first: '15' }),
  'Enter the planned duration as a whole number of minutes; "2h" is not a whole number.');
assert.equal(fail({ duration: '10', rate: '60', serving: '22', first: '15' }),
  'The planned duration must be from 30 to 1440 minutes; 10 is outside that range.');
assert.equal(fail({ duration: '1441', rate: '60', serving: '22', first: '15' }),
  'The planned duration must be from 30 to 1440 minutes; 1441 is outside that range.');
assert.equal(fail({ duration: '180', rate: '', serving: '22', first: '15' }),
  'Enter the carbohydrate target in grams per hour.');
assert.equal(fail({ duration: '180', rate: '9', serving: '22', first: '15' }),
  'The carbohydrate target must be from 10 to 120 g/h; 9 is outside that range.');
assert.equal(fail({ duration: '180', rate: '60', serving: '', first: '15' }),
  'Enter the carbohydrate in each serving in grams.');
assert.equal(fail({ duration: '180', rate: '60', serving: 'twenty', first: '15' }),
  'Enter the carbohydrate per serving as a whole number of grams; "twenty" is not a whole number.');
assert.equal(fail({ duration: '180', rate: '60', serving: '22', first: '61' }),
  'The first serving must be from 0 to 60 minutes; 61 is outside that range.');
assert.equal(fail({ duration: '30', rate: '60', serving: '22', first: '45' }),
  'The first serving must come before the finish; 45 minutes is not before a 30-minute event.');

// ---- Catalog replay: every recorded case, within the recorded precision.
const kinds = (kind) => entry.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(entry.testCases.length, 20, 'the record carries the full case table');
assert.equal(kinds('golden'), 6);
assert.equal(kinds('boundary'), 6);
assert.equal(kinds('validation'), 8);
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
// other tool turns a carbohydrate rate into a serving timetable.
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
for (const tag of ['health', 'nutrition', 'fueling', 'carbohydrate', 'race-day']) {
  assert.ok(entry.tags.includes(tag), 'new tag present: ' + tag);
}
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const haystack = [tool.slug, tool.name, (tool.aliases || []).join(' ')].join(' ').toLowerCase();
  assert.ok(!/fueling|race[- ]day|carbohydrate per hour/.test(haystack), 'no duplicate tool: ' + tool.slug);
}
assert.equal(entry.category, 'Health');
assert.equal(entry.subcategory, 'Planning');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.sources.length, 1);
assert.match(entry.sources[0].url, /^https:\/\/pmc\.ncbi\.nlm\.nih\.gov\/articles\/PMC11901785\/$/);
assert.match(entry.sources[0].title, /30.60 g\/h/);
assert.ok(typeof entry.method === 'string' && entry.method.length > 400, 'method explains the arithmetic');

// ---- Page contract: self-contained, offline, keyboard accessible.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'page must not use the network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'page must not load remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'page must not load remote styles');
assert.ok(!/<[a-z][^>]*\son[a-z]+\s*=/i.test(html), 'page must not use inline event handlers');
assert.ok(html.includes('<div id="site-header"></div>'), 'shared header hook missing');
assert.ok(html.includes('<form id="fuel-form"'), 'planner form missing');
assert.ok(html.includes('aria-live="polite"'), 'result region must be announced');
assert.ok(html.includes('role="alert"'), 'error region must be announced');
for (const id of ['in-duration', 'in-rate', 'in-serving', 'in-first']) {
  assert.ok(html.includes('id="' + id + '"'), 'control ' + id + ' missing');
  assert.ok(html.includes('for="' + id + '"'), 'label for ' + id + ' missing');
}
assert.equal((html.match(/<button /g) || []).length, 3, 'one submit and two actions');
assert.ok(!/autocomplete="on"/.test(html), 'inputs are not autocompleted');
const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>/g)];
assert.equal(scripts.length, 1, 'one inline script');
assert.equal(html.lastIndexOf('<script'), html.lastIndexOf('<script>'), 'the inline core is the last script, as the CSP hash expects');
assert.ok(!html.includes('http://') && !html.includes('https://'), 'no absolute URLs in the page source');
assert.ok(!/unsafe-eval/.test(html), 'no eval permission requested');
assert.match(html, /min-height:44px/, 'touch targets keep a 44 px floor');

assert.equal(catalog.tools.length, 2871, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2610, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Health').length, 58, 'Health count');

console.log('race carbohydrate fueling planner: ' + entry.testCases.length + ' catalog cases, ' + checked + ' seeded plans, refusals and page contract pass');
