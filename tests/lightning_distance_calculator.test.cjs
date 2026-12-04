/* Lightning distance: the published flash-to-bang rule, the mile-to-kilometre
   conversion, the warning boundaries, catalog replay and the page's offline
   contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'lightning-distance-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* lightning-distance-core:start */';
const endMarker = '/* lightning-distance-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = LightningDistanceCore;', sandbox);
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

// ---- The published rule: 5 seconds per mile, 15 seconds for 3 miles, and the
// two-unit display of the shipped default.
const def = run({ seconds: '15' });
assert.equal(def.miles, 3);
assert.equal(def.km, 4.828);
assert.equal(def.milesText, '3.00 mi');
assert.equal(def.kmText, '4.83 km');
assert.equal(def.warnings.length, 0);
assert.equal(def.statusKind, 'ok');
assert.ok(def.summary.includes('3.00 mi') && def.summary.includes('4.83 km'), 'summary carries both units');
assert.ok(def.explanation.some((line) => line.includes('15 s ÷ 5')), 'explanation shows the division');
assert.ok(def.explanation.some((line) => line.includes('1.609344')), 'explanation shows the conversion');
assert.equal(run({ seconds: '5' }).milesText, '1.00 mi', '5 seconds is one mile');
assert.equal(run({ seconds: '50' }).milesText, '10.00 mi', '50 seconds is ten miles');

// ---- Independent recomputation over seeded geometries with exact half-up
// rounding at the two displayed decimals.
const round2 = (value) => Math.floor(value * 100 + 0.5) / 100;
let seed = 20261202;
const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
let checked = 0;
while (checked < 250) {
  const tenths = Math.floor(rand() * 601);
  const seconds = tenths / 10;
  const exactMiles = seconds / 5;
  const exactKm = exactMiles * 1.609344;
  const result = run({ seconds: String(seconds) });
  assert.ok(Math.abs(result.miles - exactMiles) < 5e-5, 'miles within half a hundredth');
  assert.ok(Math.abs(result.km - exactKm) < 5e-5, 'kilometres within half a hundredth');
  assert.equal(parseFloat(result.milesText), round2(exactMiles), 'miles text rounds half up: ' + seconds);
  assert.equal(parseFloat(result.kmText), round2(exactKm), 'kilometres text rounds half up: ' + seconds);
  assert.match(result.milesText, /^\d+\.\d{2} mi$/, 'miles show two decimals');
  assert.match(result.kmText, /^\d+\.\d{2} km$/, 'kilometres show two decimals');
  assert.equal(Math.abs(result.km - result.miles * 1.609344) < 5e-5, true, 'the conversion is a single factor');
  checked += 1;
}

// ---- Boundaries and the warning rules.
assert.equal(run({ seconds: '0' }).warnings.length, 1, 'a same-instant flash warns');
assert.equal(run({ seconds: '0' }).statusKind, 'warning');
assert.equal(run({ seconds: '0.1' }).warnings.length, 1, 'a tenth of a second warns');
assert.equal(run({ seconds: '4.9' }).warnings.length, 1, 'the last sub-mile count warns');
assert.equal(run({ seconds: '5' }).warnings.length, 0, 'exactly a mile does not warn');
assert.equal(run({ seconds: '50' }).warnings.length, 0, 'the ten-mile count does not warn');
assert.equal(run({ seconds: '50.1' }).warnings.length, 1, 'a count past ten miles warns');
assert.equal(run({ seconds: '60' }).warnings.length, 1, 'the maximum count warns');
assert.equal(run({ seconds: '60' }).milesText, '12.00 mi');
assert.equal(run({ seconds: '60' }).kmText, '19.31 km');
assert.ok(run({ seconds: '0' }).summary.startsWith('The strike was about 0.00 mi'), 'zero stays readable');

// ---- Refusals, pinned by their exact wording.
assert.equal(fail({ seconds: '' }), 'Enter the seconds between the flash and the thunder.');
assert.equal(fail({ seconds: '   ' }), 'Enter the seconds between the flash and the thunder.');
assert.equal(fail({ seconds: 'abc' }),
  'Enter the seconds between the flash and the thunder as a number such as 5 or 12.5; "abc" is not a number.');
assert.equal(fail({ seconds: '1e1' }),
  'Enter the seconds between the flash and the thunder as a number such as 5 or 12.5; "1e1" is not a number.');
assert.equal(fail({ seconds: '1.55' }),
  'Enter the seconds between the flash and the thunder with at most one decimal.');
assert.equal(fail({ seconds: '-1' }),
  'The seconds between the flash and the thunder must be from 0 to 60; -1 is outside that range.');
assert.equal(fail({ seconds: '61' }),
  'The seconds between the flash and the thunder must be from 0 to 60; 61 is outside that range.');
assert.equal(fail({ seconds: '60.5' }),
  'The seconds between the flash and the thunder must be from 0 to 60; 60.5 is outside that range.');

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
// other tool already turns a flash-to-bang count into a distance.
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
for (const tag of ['safety', 'lightning', 'thunder', 'flash-to-bang', 'distance']) {
  assert.ok(entry.tags.includes(tag), 'new tag present: ' + tag);
}
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const haystack = [tool.slug, tool.name, (tool.aliases || []).join(' ')].join(' ').toLowerCase();
  assert.ok(!/flash[- ]to[- ]bang|lightning distance|thunder distance|lightning strike distance/.test(haystack),
    'no duplicate tool: ' + tool.slug);
}
assert.equal(entry.category, 'Safety & Emergency');
assert.equal(entry.subcategory, 'Estimation & calculation');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.sources.length, 2);
assert.match(entry.sources[0].url, /^https:\/\/www\.weather\.gov\/safety\/lightning-science-thunder$/);
assert.match(entry.sources[1].url, /^https:\/\/www\.weather\.gov\/safety\/lightning-safety$/);

// ---- Page contract: self-contained, offline, keyboard accessible.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'page must not use the network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'page must not load remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'page must not load remote styles');
assert.ok(!/<[a-z][^>]*\son[a-z]+\s*=/i.test(html), 'page must not use inline event handlers');
assert.ok(html.includes('<div id="site-header"></div>'), 'shared header hook missing');
assert.ok(html.includes('<form id="lightning-form"'), 'lightning form missing');
assert.ok(html.includes('aria-live="polite"'), 'result region must be announced');
assert.ok(html.includes('role="alert"'), 'error region must be announced');
for (const id of ['in-seconds']) {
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

assert.equal(catalog.tools.length, 2701, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2440, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Safety & Emergency').length, 55, 'Safety & Emergency count');

console.log('lightning distance: ' + entry.testCases.length + ' catalog cases, ' + checked + ' seeded geometries, warnings and page contract pass');
