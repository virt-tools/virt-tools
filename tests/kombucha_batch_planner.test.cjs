/* Kombucha batch planner: the ratio and schedule model, band boundaries,
   refusal wording, catalog replay and the page's offline contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'kombucha-batch-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* kombucha-core:start */';
const endMarker = '/* kombucha-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = KombuchaCore;', sandbox);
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

// ---- Independent date arithmetic: days since the civil epoch (no Date).
const daysFromCivil = (y, m, d) => {
  const year = y - (m <= 2 ? 1 : 0);
  const era = Math.floor(year / 400);
  const yoe = year - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
};
const civilFromDays = (z) => {
  const shifted = z + 719468;
  const era = Math.floor(shifted / 146097);
  const doe = shifted - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const year = yoe + era * 400;
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const day = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const month = mp + (mp < 10 ? 3 : -9);
  return { year: year + (month <= 2 ? 1 : 0), month, day };
};
const iso = ({ year, month, day }) => year + '-' + String(month).padStart(2, '0') + '-' + String(day).padStart(2, '0');
const plusDays = (text, days) => {
  const [y, m, d] = text.split('-').map(Number);
  return iso(civilFromDays(daysFromCivil(y, m, d) + days));
};
const round2 = (value) => Math.round(value * 100) / 100;

// ---- The shipped default: 4 L at 8 g/L tea, 55 g/L sugar, 12% starter.
const def = run({ volume: '4', tea: '8', sugar: '55', starter: '12', days: '8', bottle: '500', start: '2026-12-02' });
assert.equal(def.waterL, 3.52);
assert.equal(def.teaG, 32);
assert.equal(def.sugarG, 220);
assert.equal(def.starterL, 0.48);
assert.equal(def.bottlingL, 3.52);
assert.equal(def.bottles, 7);
assert.equal(def.bottledL, 3.5);
assert.equal(def.leftoverL, 0.02);
assert.equal(def.bottleDate, '2026-12-10');
assert.equal(def.readyDate, '2026-12-13');
assert.equal(def.bottleLabel, '10 Dec 2026');
assert.equal(def.readyLabel, '13 Dec 2026');
assert.equal(def.warnings.length, 0);
assert.equal(def.statusKind, 'ok');
assert.ok(def.summary.includes('3.52 L of water'), 'summary carries the water');
assert.ok(def.summary.includes('7 \u00d7 500 ml'), 'summary carries the bottle count');
assert.ok(def.summary.includes('13 Dec 2026'), 'summary carries the ready date');
assert.ok(def.explanation.some((line) => line.includes('4 L \u2212 0.48 L = 3.52 L')), 'explanation shows the water');
assert.ok(def.explanation.some((line) => line.includes('55 \u00d7 4 = 220 g')), 'explanation shows the sugar');

// ---- The example button's batch is clean and fills fourteen bottles.
const example = run(Object.assign({}, C.EXAMPLE, { start: '2026-12-02' }));
assert.equal(example.bottles, 14);
assert.equal(example.bottlingL, 7.04);
assert.equal(example.leftoverL, 0.04);
assert.equal(example.warnings.length, 0);

// ---- Independent sweep: 200 seeded batches, recomputed from the raw inputs.
let seed = 20261202;
const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
let checked = 0;
while (checked < 200) {
  const volume = 1 + Math.floor(rand() * 20);
  const tea = 2 + Math.floor(rand() * 14);
  const sugar = 30 + Math.floor(rand() * 71);
  const starter = 5 + Math.floor(rand() * 26);
  const days = 3 + Math.floor(rand() * 19);
  const bottle = 250 + Math.floor(rand() * 751);
  const startYear = 2020 + Math.floor(rand() * 11);
  const startMonth = 1 + Math.floor(rand() * 12);
  const startDay = 1 + Math.floor(rand() * 28);
  const startText = [startYear, String(startMonth).padStart(2, '0'), String(startDay).padStart(2, '0')].join('-');
  const input = {
    volume: String(volume), tea: String(tea), sugar: String(sugar), starter: String(starter),
    days: String(days), bottle: String(bottle), start: startText,
  };
  const result = run(input);
  const expectedStarter = round2(volume * starter / 100);
  const expectedWater = round2(volume - expectedStarter);
  const expectedBottles = Math.floor(round2(expectedWater * 1000) / bottle + 1e-9);
  const expectedBottled = round2(expectedBottles * bottle / 1000);
  const expectedLeftover = round2(expectedWater - expectedBottled);
  assert.equal(result.starterL, expectedStarter, 'starter is the share of the batch: ' + JSON.stringify(input));
  assert.equal(result.waterL, expectedWater, 'water is the batch less the starter: ' + JSON.stringify(input));
  assert.equal(result.teaG, tea * volume, 'tea is the rate times the volume: ' + JSON.stringify(input));
  assert.equal(result.sugarG, sugar * volume, 'sugar is the rate times the volume: ' + JSON.stringify(input));
  assert.equal(result.bottlingL, expectedWater, 'bottling volume equals the water: ' + JSON.stringify(input));
  assert.equal(result.bottles, expectedBottles, 'bottles are whole bottles: ' + JSON.stringify(input));
  assert.equal(result.bottledL, expectedBottled, 'bottled volume is the bottle count: ' + JSON.stringify(input));
  assert.equal(result.leftoverL, expectedLeftover, 'leftover is the difference: ' + JSON.stringify(input));
  assert.equal(result.bottleDate, plusDays(startText, days), 'bottle date is the brew date plus the ferment');
  assert.equal(result.readyDate, plusDays(startText, days + 3), 'ready date adds three days');
  assert.match(result.bottleLabel, /^\d{1,2} [A-Z][a-z]{2} \d{4}$/, 'bottle date renders');
  const sugarWarn = sugar < 40 || sugar > 80;
  const starterWarn = starter < 10 || starter > 25;
  const fillWarn = expectedBottles === 0 ? 1 : (expectedLeftover >= 0.2 ? 1 : 0);
  assert.equal(result.warnings.length, (sugarWarn ? 1 : 0) + (starterWarn ? 1 : 0) + fillWarn,
    'warnings follow the bands: ' + JSON.stringify(input));
  assert.equal(result.statusKind, result.warnings.length ? 'warning' : 'ok', 'status follows the warnings');
  assert.ok(Math.abs(result.sugarG / volume - sugar) < 1e-9, 'sugar per litre is exact');
  checked += 1;
}

// ---- Band boundaries and schedule arithmetic around them.
assert.equal(run({ volume: '4', tea: '8', sugar: '40', starter: '12', days: '8', bottle: '500', start: '2026-12-02' }).warnings.length, 0, '40 g/L is inside the band');
assert.equal(run({ volume: '4', tea: '8', sugar: '39', starter: '12', days: '8', bottle: '500', start: '2026-12-02' }).warnings.length, 1, '39 g/L warns');
assert.equal(run({ volume: '4', tea: '8', sugar: '80', starter: '12', days: '8', bottle: '500', start: '2026-12-02' }).warnings.length, 0, '80 g/L is inside the band');
assert.equal(run({ volume: '4', tea: '8', sugar: '81', starter: '12', days: '8', bottle: '500', start: '2026-12-02' }).warnings.length, 1, '81 g/L warns');
assert.equal(run({ volume: '4', tea: '8', sugar: '55', starter: '10', days: '8', bottle: '500', start: '2026-12-02' }).warnings.length, 0, '10% starter is inside the band');
assert.equal(run({ volume: '4', tea: '8', sugar: '55', starter: '25', days: '8', bottle: '500', start: '2026-12-02' }).warnings.length, 0, '25% starter is inside the band');
assert.equal(run({ volume: '4', tea: '8', sugar: '55', starter: '9', days: '8', bottle: '500', start: '2026-12-02' }).warnings.length, 1, '9% starter warns');
assert.ok(run({ volume: '4', tea: '8', sugar: '55', starter: '26', days: '8', bottle: '500', start: '2026-12-02' }).warnings.some((line) => line.includes('more than 25%')), '26% starter warns');
assert.equal(run({ volume: '1', tea: '2', sugar: '55', starter: '30', days: '3', bottle: '1000', start: '2026-06-15' }).bottles, 0, 'a 0.7 L bottling volume fits no 1 L bottle');
assert.ok(run({ volume: '1', tea: '2', sugar: '55', starter: '30', days: '3', bottle: '1000', start: '2026-06-15' }).warnings.some((line) => line.includes('smaller than one')), 'empty bottling volume is flagged');
assert.equal(run({ volume: '5', tea: '8', sugar: '55', starter: '20', days: '8', bottle: '500', start: '2026-09-10' }).leftoverL, 0, 'an exact fill leaves nothing');
assert.equal(run({ volume: '5', tea: '8', sugar: '55', starter: '20', days: '8', bottle: '500', start: '2026-09-10' }).warnings.length, 0, 'an exact fill does not warn');
assert.equal(run({ volume: '4', tea: '8', sugar: '55', starter: '12', days: '21', bottle: '500', start: '2026-02-01' }).bottleDate, '2026-02-22', 'a 21-day ferment lands in the same month');
assert.equal(run({ volume: '4', tea: '8', sugar: '55', starter: '12', days: '3', bottle: '500', start: '2026-12-31' }).bottleDate, '2027-01-03', 'the year rolls over');
assert.equal(run({ volume: '4', tea: '8', sugar: '55', starter: '12', days: '3', bottle: '500', start: '2028-02-28' }).bottleDate, '2028-03-02', 'a leap day is handled');

// ---- Refusals, pinned by their exact wording.
assert.equal(fail({ volume: '', tea: '8', sugar: '55', starter: '12', days: '8', bottle: '500', start: '2026-12-02' }),
  'Enter the batch volume in litres.');
assert.equal(fail({ volume: 'four', tea: '8', sugar: '55', starter: '12', days: '8', bottle: '500', start: '2026-12-02' }),
  'Enter the batch volume as a whole number of litres; "four" is not a whole number.');
assert.equal(fail({ volume: '0', tea: '8', sugar: '55', starter: '12', days: '8', bottle: '500', start: '2026-12-02' }),
  'The batch volume must be from 1 to 20 litres; 0 is outside that range.');
assert.equal(fail({ volume: '21', tea: '8', sugar: '55', starter: '12', days: '8', bottle: '500', start: '2026-12-02' }),
  'The batch volume must be from 1 to 20 litres; 21 is outside that range.');
assert.equal(fail({ volume: '4', tea: '1', sugar: '55', starter: '12', days: '8', bottle: '500', start: '2026-12-02' }),
  'The tea rate must be from 2 to 15 g/L; 1 is outside that range.');
assert.equal(fail({ volume: '4', tea: '8', sugar: '101', starter: '12', days: '8', bottle: '500', start: '2026-12-02' }),
  'The sugar rate must be from 30 to 100 g/L; 101 is outside that range.');
assert.equal(fail({ volume: '4', tea: '8', sugar: '55', starter: '4', days: '8', bottle: '500', start: '2026-12-02' }),
  'The starter share must be from 5 to 30%; 4 is outside that range.');
assert.equal(fail({ volume: '4', tea: '8', sugar: '55', starter: '12', days: '2', bottle: '500', start: '2026-12-02' }),
  'The first fermentation must be from 3 to 21 days; 2 is outside that range.');
assert.equal(fail({ volume: '4', tea: '8', sugar: '55', starter: '12', days: '8', bottle: '200', start: '2026-12-02' }),
  'The bottle size must be from 250 to 1000 ml; 200 is outside that range.');
assert.equal(fail({ volume: '4', tea: '8', sugar: '55', starter: '12', days: '8', bottle: '500', start: '' }),
  'Enter the brew date.');
assert.equal(fail({ volume: '4', tea: '8', sugar: '55', starter: '12', days: '8', bottle: '500', start: '12/02/2026' }),
  'Enter the brew date as YYYY-MM-DD; "12/02/2026" is not that form.');
assert.equal(fail({ volume: '4', tea: '8', sugar: '55', starter: '12', days: '8', bottle: '500', start: '2026-02-30' }),
  'Enter a real calendar date; 2026-02-30 does not exist.');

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
      assert.equal(result[key], value, testCase.name + ' ' + key);
    } else {
      assert.equal(result[key], value, testCase.name + ' ' + key);
    }
  }
}

// ---- Uniqueness: no other record claims this slug, name or alias, and no
// other tool scales a kombucha batch.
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
for (const tag of ['food', 'fermentation', 'kombucha', 'brewing', 'tea']) {
  assert.ok(entry.tags.includes(tag), 'new tag present: ' + tag);
}
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const haystack = [tool.slug, tool.name, (tool.aliases || []).join(' ')].join(' ').toLowerCase();
  assert.ok(!/kombucha|scoby/.test(haystack), 'no duplicate tool: ' + tool.slug);
}
assert.equal(entry.category, 'Food');
assert.equal(entry.subcategory, 'Planning');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.listed, true);
assert.deepEqual(entry.sources, [], 'bespoke ratios carry no citation');
assert.ok(typeof entry.method === 'string' && entry.method.length > 400, 'method explains the arithmetic');

// ---- Page contract: self-contained, offline, keyboard accessible.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'page must not use the network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'page must not load remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'page must not load remote styles');
assert.ok(!/<[a-z][^>]*\son[a-z]+\s*=/i.test(html), 'page must not use inline event handlers');
assert.ok(html.includes('<div id="site-header"></div>'), 'shared header hook missing');
assert.ok(html.includes('<form id="kombucha-form"'), 'planner form missing');
assert.ok(html.includes('aria-live="polite"'), 'result region must be announced');
assert.ok(html.includes('role="alert"'), 'error region must be announced');
for (const id of ['in-volume', 'in-tea', 'in-sugar', 'in-starter', 'in-days', 'in-bottle', 'in-start']) {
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

assert.equal(catalog.tools.length, 2714, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2453, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Food').length, 65, 'Food count');

console.log('kombucha batch planner: ' + entry.testCases.length + ' catalog cases, ' + checked + ' seeded batches, refusals and page contract pass');
