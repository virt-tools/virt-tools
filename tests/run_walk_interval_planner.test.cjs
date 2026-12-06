/* Run-walk planner: the weighted-average pace model, boundary splits, refusal
   wording, catalog replay and the page's offline contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'run-walk-interval-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* run-walk-core:start */';
const endMarker = '/* run-walk-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = RunWalkCore;', sandbox);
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
const paceText = (seconds) => {
  const minutes = Math.floor(seconds / 60);
  return minutes + ':' + String(seconds % 60).padStart(2, '0');
};

// ---- The weighted-average identity: the two segment times must add up to the
// goal pace exactly, and the run share must satisfy share*R + (1-share)*W = G.
const def = run({ goal: '7:00', run: '5:30', walk: '10:30', unit: 'km' });
assert.equal(def.share, 0.7);
assert.equal(def.runPercentText, '70.0%');
assert.equal(def.runTimeText, '3:51');
assert.equal(def.walkTimeText, '3:09');
assert.equal(def.cycleTimeText, '7:00');
assert.equal(def.runSeconds + def.walkSeconds, 420, 'segments reconstruct the goal');
assert.equal(def.runDistanceText, '700 m');
assert.equal(def.walkDistanceText, '300 m');
assert.equal(def.warnings.length, 0);
assert.equal(def.statusKind, 'ok');
assert.ok(def.summary.includes('70.0%') && def.summary.includes('3:51'), 'summary carries the split');
assert.ok(def.explanation.some((line) => line.includes('(10:30 - 7:00) / (10:30 - 5:30)')), 'explanation shows the share arithmetic');
assert.ok(def.explanation.some((line) => line.includes('300 m at 10:30/km')), 'explanation shows the walk segment');
assert.equal(run({ goal: '6:00', run: '5:00', walk: '10:00', unit: 'km' }).runDistanceText, '800 m');
assert.equal(run({ goal: '10:00', run: '8:00', walk: '14:00', unit: 'mi' }).runDistanceText, '0.667 mi');

// ---- Independent sweep: for 250 seeded triples, the reported segment times
// must recombine to the goal pace within one second and match the exact share.
let seed = 20261202;
const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
let checked = 0;
while (checked < 250) {
  const runSec = 240 + Math.floor(rand() * 660);            // 4:00 to 14:59
  const gap = 60 + Math.floor(rand() * 540);                 // walk 1 to 9 min slower
  const walkSec = Math.min(1800, runSec + gap);
  const goalSec = runSec + 1 + Math.floor(rand() * (walkSec - runSec - 1));
  if (!(goalSec > runSec && goalSec < walkSec && goalSec <= 1800)) continue;
  const input = { goal: paceText(goalSec), run: paceText(runSec), walk: paceText(walkSec), unit: 'km' };
  const result = run(input);
  const exactShare = (walkSec - goalSec) / (walkSec - runSec);
  assert.ok(result.share > 0 && result.share < 1, 'share stays inside the interval: ' + JSON.stringify(input));
  assert.ok(Math.abs(result.share - exactShare) < 1e-4, 'share is the exact weighted average');
  assert.ok(Math.abs(result.runSeconds - exactShare * runSec) <= 1, 'run seconds match the share');
  assert.ok(Math.abs(result.walkSeconds - (1 - exactShare) * walkSec) <= 1, 'walk seconds match the share');
  assert.ok(Math.abs(result.runSeconds + result.walkSeconds - goalSec) <= 1, 'segments reconstruct the goal');
  assert.equal(result.runTimeText, paceText(result.runSeconds), 'run text is the run seconds');
  assert.equal(result.walkTimeText, paceText(result.walkSeconds), 'walk text is the walk seconds');
  const runMetres = parseInt(result.runDistanceText, 10);
  const walkMetres = parseInt(result.walkDistanceText, 10);
  assert.equal(runMetres + walkMetres, 1000, 'metric distances fill one kilometre');
  assert.ok(Math.abs(runMetres - exactShare * 1000) <= 1, 'run metres match the share');
  assert.match(result.runPercentText, /^\d{1,3}\.\d%$/, 'share shows one decimal');
  checked += 1;
}

// ---- Boundary rules and the two short-segment warnings.
assert.equal(run({ goal: '5:31', run: '5:30', walk: '10:00', unit: 'km' }).warnings.length, 1, 'a four-metre walk warns');
assert.equal(run({ goal: '9:59', run: '5:00', walk: '10:00', unit: 'km' }).warnings.length, 1, 'a three-metre run warns');
assert.equal(run({ goal: '5:20', run: '5:00', walk: '11:40', unit: 'km' }).warnings.length, 0, 'exactly five percent does not warn');
assert.equal(run({ goal: '5:19', run: '5:00', walk: '11:40', unit: 'km' }).warnings.length, 1, 'a walk share under five percent warns');
assert.equal(run({ goal: '2:30', run: '2:00', walk: '3:00', unit: 'km' }).statusKind, 'ok', 'minimum paces are usable');
assert.equal(run({ goal: '27:30', run: '25:00', walk: '30:00', unit: 'mi' }).cycleTimeText, '27:30', 'maximum paces are usable');

// ---- Refusals, pinned by their exact wording.
assert.equal(fail({ goal: '', run: '5:30', walk: '10:30', unit: 'km' }),
  'Enter the goal average pace as minutes:seconds, for example 7:00.');
assert.equal(fail({ goal: '7.5', run: '5:30', walk: '10:30', unit: 'km' }),
  'Enter the goal average pace as minutes:seconds with two-digit seconds from 00 to 59; "7.5" is not a valid pace.');
assert.equal(fail({ goal: '1:30', run: '5:30', walk: '10:30', unit: 'km' }),
  'The goal average pace must be from 2:00 to 30:00; 1:30 is outside that range.');
assert.equal(fail({ goal: '7:00', run: '5:30', walk: '31:00', unit: 'km' }),
  'The walk pace must be from 2:00 to 30:00; 31:00 is outside that range.');
assert.equal(fail({ goal: '7:00', run: '10:00', walk: '9:00', unit: 'km' }),
  'The run pace must be faster than the walk pace; 10:00 is not faster than 9:00.');
assert.equal(fail({ goal: '5:00', run: '5:30', walk: '10:30', unit: 'km' }),
  'The goal average pace must be slower than the run pace and faster than the walk pace; 5:00 is not between 5:30 and 10:30.');
assert.equal(fail({ goal: '11:00', run: '5:30', walk: '10:30', unit: 'km' }),
  'The goal average pace must be slower than the run pace and faster than the walk pace; 11:00 is not between 5:30 and 10:30.');
assert.equal(fail({ goal: '7:00', run: '5:75', walk: '10:30', unit: 'km' }),
  'Enter the run pace as minutes:seconds with two-digit seconds from 00 to 59; "5:75" is not a valid pace.');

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
// other tool already blends a run and a walk pace into an average.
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
for (const tag of ['health', 'running', 'run-walk', 'pacing', 'interval']) {
  assert.ok(entry.tags.includes(tag), 'new tag present: ' + tag);
}
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const haystack = [tool.slug, tool.name, (tool.aliases || []).join(' ')].join(' ').toLowerCase();
  assert.ok(!/run[- /]?walk|walk break|galloway/.test(haystack), 'no duplicate tool: ' + tool.slug);
}
assert.equal(entry.category, 'Health');
assert.equal(entry.subcategory, 'Estimation & calculation');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.sources.length, 0);

// ---- Page contract: self-contained, offline, keyboard accessible.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'page must not use the network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'page must not load remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'page must not load remote styles');
assert.ok(!/<[a-z][^>]*\son[a-z]+\s*=/i.test(html), 'page must not use inline event handlers');
assert.ok(html.includes('<div id="site-header"></div>'), 'shared header hook missing');
assert.ok(html.includes('<form id="run-walk-form"'), 'planner form missing');
assert.ok(html.includes('aria-live="polite"'), 'result region must be announced');
assert.ok(html.includes('role="alert"'), 'error region must be announced');
for (const id of ['in-goal', 'in-run', 'in-walk', 'in-unit']) {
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

assert.equal(catalog.tools.length, 2764, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2503, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Health').length, 52, 'Health count');

console.log('run-walk interval planner: ' + entry.testCases.length + ' catalog cases, ' + checked + ' seeded triples, warnings and page contract pass');
