/* Hiring funnel planner: the backwards ceiling chain, the forward expected-hire
   product, an exact integer oracle over a swept set of funnels, the refusals, the
   catalog cases and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'hiring-funnel-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* hfp-core:start */';
const endMarker = '/* hfp-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = HiringFunnelCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const near = (actual, expected, label, tolerance) => {
  const limit = tolerance === undefined ? 1e-12 : tolerance;
  const scale = Math.max(1, Math.abs(expected));
  assert.ok(Math.abs(actual - expected) <= limit * scale,
    label + ': ' + actual + ' is not within ' + limit + ' of ' + expected);
};
const solve = (input) => plain(C.describe(input));
const failure = (input) => {
  try { C.describe(input); } catch (error) { return error.message; }
  return null;
};
const base = { hires: '3', screen: '25', phone: '40', onsite: '33', offer: '80',
  interviews: '4', minutes: '45', perWeek: '40' };

// ---- An independent model in exact integer arithmetic. A percentage of p is
// carried as p millionths, so every stage ceiling is an integer division.
const MICRO = 1000000;
const micro = (percent) => Math.round(percent * MICRO);
const ceilDiv = (top, bottom) => Math.ceil(top / bottom);
const oracle = (input) => {
  const hires = Number(input.hires);
  const p = micro(Number(input.screen));
  const q = micro(Number(input.phone));
  const r = micro(Number(input.onsite));
  const s = micro(Number(input.offer));
  const scale = 100 * MICRO;
  const offers = ceilDiv(hires * scale, s);
  const onsites = ceilDiv(offers * scale, r);
  const phones = ceilDiv(onsites * scale, q);
  const applications = ceilDiv(phones * scale, p);
  const conversion = (p / MICRO / 100) * (q / MICRO / 100) * (r / MICRO / 100) * (s / MICRO / 100);
  const perWeek = input.perWeek === undefined || input.perWeek === '' ? null : Number(input.perWeek);
  return {
    applications,
    phones,
    onsites,
    offers,
    interviews: onsites * Number(input.interviews),
    interviewerHours: onsites * Number(input.interviews) * Number(input.minutes) / 60,
    applicationsPerHire: applications / hires,
    expectedHires: applications * conversion,
    weeks: perWeek === null ? null : applications / perWeek
  };
};
const compare = (actual, expected, label) => {
  assert.equal(actual.applications, expected.applications, label + ' applications');
  assert.equal(actual.phones, expected.phones, label + ' phones');
  assert.equal(actual.onsites, expected.onsites, label + ' onsites');
  assert.equal(actual.offers, expected.offers, label + ' offers');
  assert.equal(actual.interviews, expected.interviews, label + ' interviews');
  near(actual.interviewerHours, expected.interviewerHours, label + ' hours', 1e-9);
  near(actual.applicationsPerHire, expected.applicationsPerHire, label + ' per hire', 1e-12);
  near(actual.expectedHires, expected.expectedHires, label + ' expected', 1e-9);
  assert.equal(actual.weeks, expected.weeks, label + ' weeks');
};

// ---- Constants and the exported surface.
assert.equal(C.MIN_HIRES, 1);
assert.equal(C.MAX_HIRES, 10000);
assert.equal(C.MIN_RATE, 0);
assert.equal(C.MAX_RATE, 100);
assert.equal(C.MIN_INTERVIEWS, 1);
assert.equal(C.MAX_INTERVIEWS, 20);
assert.equal(C.MIN_MINUTES, 5);
assert.equal(C.MAX_MINUTES, 480);
assert.equal(C.MIN_PER_WEEK, 1);
assert.equal(C.MAX_PER_WEEK, 10000);
assert.deepEqual(plain(C.STAGES).map((stage) => stage.key), ['screen', 'phone', 'onsite', 'offer']);
assert.deepEqual(plain(C.STAGES).map((stage) => stage.label),
  ['Applications', 'Phone screens', 'On-site candidates', 'Offers']);
assert.deepEqual(plain(C.STAGES).map((stage) => stage.name),
  ['Application screen', 'Phone screen', 'On-site interview', 'Offer']);
assert.deepEqual(plain(Object.keys(C)).sort(), [
  'MAX_HIRES', 'MAX_INTERVIEWS', 'MAX_MINUTES', 'MAX_PER_WEEK', 'MAX_RATE', 'MESSAGES',
  'MIN_HIRES', 'MIN_INTERVIEWS', 'MIN_MINUTES', 'MIN_PER_WEEK', 'MIN_RATE', 'STAGES',
  'describe', 'isNumber', 'neededFor', 'rateOf', 'round'
]);
assert.equal(C.neededFor(1, 100), 1);
assert.equal(C.neededFor(3, 25), 12);
assert.equal(C.neededFor(1, 0.1), 1000, 'a tenth of a percent needs a thousand');
assert.equal(C.neededFor(7, 70), 10, 'an exact quotient is not pushed up by a float edge');
assert.equal(C.neededFor(9, 60), 15, 'nine at sixty percent is fifteen');
assert.equal(C.rateOf(25), 0.25);
assert.equal(failure({ ...base, hires: 'x' }), C.MESSAGES.badHires);

// ---- The defaults: 3 hires at 25 / 40 / 33 / 80 percent.
const defaults = solve(base);
assert.equal(defaults.applications, 132);
assert.equal(defaults.phones, 33);
assert.equal(defaults.onsites, 13);
assert.equal(defaults.offers, 4);
assert.equal(defaults.hires, 3);
assert.equal(defaults.applicationsPerHire, 44);
assert.equal(defaults.interviews, 52);
assert.equal(defaults.interviewerHours, 39);
near(defaults.expectedHires, 3.4848, 'the expected hires');
near(defaults.exactApplications, 3 / (0.25 * 0.4 * 0.33 * 0.8), 'the exact average', 1e-12);
assert.ok(defaults.exactApplications < defaults.applications, 'the plan covers the average');
assert.equal(defaults.weeks, 3.3);
assert.equal(defaults.weakest.key, 'screen');
assert.equal(defaults.weakest.name, 'Application screen');
assert.equal(defaults.weakest.rate, 25);
assert.deepEqual(defaults.stages.map((stage) => stage.people), [132, 33, 13, 4]);
assert.deepEqual(defaults.stages.map((stage) => stage.rate), [25, 40, 33, 80]);

// ---- A halving funnel gives back exactly the target: the ceilings never bite.
const halving = solve({ hires: '1', screen: '50', phone: '50', onsite: '50', offer: '50',
  interviews: '4', minutes: '45', perWeek: '' });
assert.deepEqual([halving.applications, halving.phones, halving.onsites, halving.offers], [16, 8, 4, 2]);
assert.equal(halving.expectedHires, 1);
assert.equal(halving.weeks, null);

// ---- Every stage passes: the plan is the target, the interviews are the hire run.
const open = solve({ hires: '10', screen: '100', phone: '100', onsite: '100', offer: '100',
  interviews: '1', minutes: '60', perWeek: '10' });
assert.equal(open.applications, 10);
assert.equal(open.interviews, 10);
assert.equal(open.interviewerHours, 10);
assert.equal(open.applicationsPerHire, 1);
assert.equal(open.weeks, 1);

// ---- The sweep: 300 seeded funnels against the exact oracle, plus invariants.
let seed = 20261214;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const between = (low, high) => low + (high - low) * random();
const grid = [0.1, 0.5, 1, 2.5, 5, 7.5, 10, 12.5, 20, 25, 30, 33, 33.3, 40, 50, 55, 60, 66.7, 75, 80, 90, 95, 99, 100];
let checked = 0;
while (checked < 300) {
  const input = {
    hires: String(1 + Math.floor(between(0, 200))),
    screen: String(grid[Math.floor(between(0, grid.length))]),
    phone: String(grid[Math.floor(between(0, grid.length))]),
    onsite: String(grid[Math.floor(between(0, grid.length))]),
    offer: String(grid[Math.floor(between(0, grid.length))]),
    interviews: String(1 + Math.floor(between(0, 20))),
    minutes: String(5 + Math.floor(between(0, 476))),
    perWeek: random() < 0.25 ? '' : String(1 + Math.floor(between(0, 500)))
  };
  const actual = solve(input);
  const expected = oracle(input);
  compare(actual, expected, 'sweep ' + JSON.stringify(input));
  assert.ok(actual.expectedHires >= actual.hires - 1e-9,
    'the rounded plan supplies the target: ' + actual.expectedHires + ' < ' + actual.hires);
  for (const count of [actual.applications, actual.phones, actual.onsites, actual.offers]) {
    assert.ok(Number.isInteger(count) && count >= 1, 'counts are whole people');
  }
  assert.ok(actual.applications >= actual.phones && actual.phones >= actual.onsites &&
    actual.onsites >= actual.offers && actual.offers >= actual.hires, 'the chain never grows downward');
  assert.ok(actual.weakest.rate <= actual.rates.screen && actual.weakest.rate <= actual.rates.phone &&
    actual.weakest.rate <= actual.rates.onsite && actual.weakest.rate <= actual.rates.offer,
  'the weakest stage holds the lowest rate');
  checked += 1;
}
assert.equal(checked, 300, '300 seeded funnels');

// ---- Monotonicity: more hires never need fewer applications, and a better
// rate at any stage never needs more.
const at = (input) => solve({ ...base, ...input }).applications;
const rises = [at({ hires: '1' }), at({ hires: '4' }), at({ hires: '40' }), at({ hires: '400' })];
assert.deepEqual(rises.slice().sort((a, b) => a - b), rises, 'hires push the applications up');
for (const field of ['screen', 'phone', 'onsite', 'offer']) {
  const low = at({ [field]: '10' });
  const high = at({ [field]: '60' });
  assert.ok(high <= low, field + ' pass rate lowers the applications');
}

// ---- The boundary values are accepted, one past them refused.
const wide = solve({ hires: '10000', screen: '0.1', phone: '100', onsite: '100', offer: '100',
  interviews: '20', minutes: '480', perWeek: '10000' });
assert.equal(wide.applications, 10000000);
assert.equal(wide.interviews, 200000);
assert.equal(wide.interviewerHours, 1600000);
assert.equal(solve({ ...base, hires: '1', screen: '0.1' }).hires, 1);
assert.equal(failure({ ...base, hires: '0' }), C.MESSAGES.hiresRange);
assert.equal(failure({ ...base, hires: '10001' }), C.MESSAGES.hiresRange);
assert.equal(failure({ ...base, screen: '0' }), C.MESSAGES.screenRange);
assert.equal(failure({ ...base, screen: '100.1' }), C.MESSAGES.screenRange);
assert.equal(failure({ ...base, phone: '-1' }), C.MESSAGES.badPhone);
assert.equal(failure({ ...base, onsite: 'many' }), C.MESSAGES.badOnsite);
assert.equal(failure({ ...base, offer: '' }), C.MESSAGES.emptyOffer);
assert.equal(failure({ ...base, interviews: '21' }), C.MESSAGES.interviewsRange);
assert.equal(failure({ ...base, minutes: '481' }), C.MESSAGES.minutesRange);
assert.equal(failure({ ...base, perWeek: '10001' }), C.MESSAGES.perWeekRange);
assert.equal(failure({ ...base, perWeek: '1,000' }), C.MESSAGES.badPerWeek);

// ---- A number is accepted as a number, so a Node sweep can pass it directly.
assert.equal(solve({ ...base, hires: 3, screen: 25 }).applications, 132);
assert.equal(solve({ ...base, hires: '3.0' }).applications, 132);

// ---- The catalog record and its cases.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const matches = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(matches.length, 1, 'slug must exist exactly once');
const entry = matches[0];
assert.equal(entry.name, 'Hiring Funnel Planner');
assert.equal(entry.category, 'Personal Productivity');
assert.equal(entry.subcategory, 'Estimation & calculation');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.reviewedAt, null);
assert.equal(entry.listed, true);
assert.equal(entry.legacyCategory, null);
assert.equal(entry.sources.length, 0, 'bespoke arithmetic carries no citation');
assert.equal(new Set(entry.tags).size, entry.tags.length, 'duplicate tags');
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'duplicate aliases');
assert.ok(entry.method.length > 700, 'method must document the model and its limits');
assert.ok(/ceiling|ceil/.test(entry.method), 'the method names the rounding rule');
assert.ok(/planning assumption/.test(entry.method), 'the method states the independence assumption');
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'golden').length, 12);
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'validation').length, 15);

for (const testCase of entry.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const answer = solve(testCase.input);
  for (const [field, expected] of Object.entries(testCase.expected)) {
    if (field === 'weakest') {
      assert.equal(answer.weakest.key, expected, testCase.name + ' weakest');
      continue;
    }
    if (expected === null) {
      assert.equal(answer[field], null, testCase.name + ' ' + field);
      continue;
    }
    if (typeof expected === 'number') {
      near(answer[field], expected, testCase.name + ' ' + field, 1e-9);
    } else {
      assert.equal(answer[field], expected, testCase.name + ' ' + field);
    }
  }
}

// ---- Catalog totals and the Personal Productivity count.
assert.equal(catalog.tools.length, 3167, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2905, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Personal Productivity').length, 83,
  'Personal Productivity count');

// ---- The new name and aliases belong to no other tool.
const others = new Set();
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  for (const value of [tool.name, ...(tool.aliases || [])]) others.add(value.toLowerCase());
}
for (const value of [entry.name, ...entry.aliases]) {
  assert.ok(!others.has(value.toLowerCase()), 'name or alias already used: ' + value);
}

// ---- The page contract.
assert.match(html, /<html lang="en">/, 'language');
assert.match(html, /name="viewport"/, 'viewport');
assert.match(html, /\/assets\/style\.css/, 'shared stylesheet');
assert.match(html, /<main>/, 'main landmark');
assert.match(html, /<h1>Hiring Funnel Planner<\/h1>/, 'page heading');
assert.match(html, /id="err" role="alert" aria-live="polite"/, 'live error region');
assert.match(html, /id="out" hidden aria-live="polite"/, 'live result region');
assert.ok(!/https?:\/\//.test(html), 'no third-party reference on the page');
assert.ok(!/eval\(|new Function/.test(html), 'no eval');
assert.match(html, /@media \(max-width:560px\)/, 'the layout stacks on a phone');
assert.match(html, /min-height:44px/, 'touch targets');
for (const id of ['in-hires', 'in-screen', 'in-phone', 'in-onsite', 'in-offer', 'in-interviews',
  'in-minutes', 'in-week', 'run', 'reset', 'fact-per-hire', 'fact-expected', 'fact-interviews',
  'fact-hours', 'fact-weakest', 'rows']) {
  assert.match(html, new RegExp('id="' + id + '"'), 'missing control ' + id);
}
assert.match(html, /<button type="submit" id="run">Calculate<\/button>/, 'submit button');
assert.match(html, /<button type="button" id="reset" class="ghost">Reset<\/button>/, 'reset button');
assert.match(html, /<caption>People needed at each stage<\/caption>/, 'table caption');
assert.match(html, /<label for="in-hires">Hires needed<\/label>/, 'labelled hires');

console.log('hiring funnel planner: ok');
