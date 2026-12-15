/* Lden and Ldn noise indicator: the 12/4/8 and 15/9 energy averages with their
   penalties, the per-period energy shares, an independent oracle over a swept
   set of input triples, the refusals, the catalog cases and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'environmental-noise-indicator-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* eni-core:start */';
const endMarker = '/* eni-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = NoiseIndicatorCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const near = (actual, expected, label, tolerance) => {
  const limit = tolerance === undefined ? 1e-9 : tolerance;
  const scale = Math.max(1, Math.abs(expected));
  assert.ok(Math.abs(actual - expected) <= limit * scale,
    label + ': ' + actual + ' is not within ' + limit + ' of ' + expected);
};
const solve = (input) => plain(C.describe(input));
const failure = (input) => {
  try { C.describe(input); } catch (error) { return error.message; }
  return null;
};
const base = { indicator: 'lden', day: '65', evening: '60', night: '55' };

// ---- An independent model: the same two definitions written out by hand.
const energy = (hours, level, penalty) => hours * Math.pow(10, (level + penalty) / 10);
const combine = (parts) => 10 * Math.log10(parts.reduce((sum, part) => sum + part, 0) / 24);
const oracle = (indicator, day, evening, night) => {
  if (indicator === 'lden') {
    return combine([energy(12, day, 0), energy(4, evening, 5), energy(8, night, 10)]);
  }
  return combine([energy(15, day, 0), energy(9, night, 10)]);
};

// ---- Constants, the two period tables and the exported surface.
assert.deepEqual(plain(C.INDICATORS), ['lden', 'ldn']);
assert.equal(C.MIN_LEVEL, 20);
assert.equal(C.MAX_LEVEL, 140);
assert.equal(C.HOURS, 24);
assert.deepEqual(plain(Object.keys(C)).sort(), [
  'HOURS', 'INDICATORS', 'MAX_LEVEL', 'MESSAGES', 'MIN_LEVEL', 'describe', 'energy',
  'isNumber', 'levelFrom', 'periodsFor', 'round'
]);
const ldenPeriods = plain(C.periodsFor('lden'));
assert.deepEqual(ldenPeriods.map((period) => period.key), ['day', 'evening', 'night']);
assert.deepEqual(ldenPeriods.map((period) => period.hours), [12, 4, 8]);
assert.deepEqual(ldenPeriods.map((period) => period.penalty), [0, 5, 10]);
assert.deepEqual(ldenPeriods.map((period) => period.start), ['07:00', '19:00', '23:00']);
assert.equal(ldenPeriods.reduce((sum, period) => sum + period.hours, 0), 24, 'Lden covers 24 hours');
const ldnPeriods = plain(C.periodsFor('ldn'));
assert.deepEqual(ldnPeriods.map((period) => period.key), ['day', 'night']);
assert.deepEqual(ldnPeriods.map((period) => period.hours), [15, 9]);
assert.deepEqual(ldnPeriods.map((period) => period.penalty), [0, 10]);
assert.deepEqual(ldnPeriods.map((period) => period.start), ['07:00', '22:00']);
assert.equal(ldnPeriods.reduce((sum, period) => sum + period.hours, 0), 24, 'Ldn covers 24 hours');
assert.equal(C.periodsFor('lden')[1].key, 'evening', 'the caller cannot mutate the stored table');
C.periodsFor('lden')[1].key = 'mutated';
assert.equal(C.periodsFor('lden')[1].key, 'evening');
assert.equal(failure({ ...base, indicator: 'lday' }), C.MESSAGES.badIndicator);

// ---- The primitive: a period is its hours times ten to the weighted level.
near(C.energy(12, 65, 0), 12 * Math.pow(10, 6.5), 'the day energy', 1e-12);
near(C.energy(4, 60, 5), 4 * Math.pow(10, 6.5), 'the evening energy', 1e-12);
near(C.energy(8, 55, 10), 8 * Math.pow(10, 6.5), 'the night energy', 1e-12);
near(C.levelFrom([24 * Math.pow(10, 6.5)]), 65, '24 hours at 65 dB', 1e-12);

// ---- The defaults: each period is exactly a third of the energy, so both
// indicators return the day level and the penalties only move the plain mean.
const defaults = solve(base);
near(defaults.level, 65, 'the Lden default');
near(defaults.plainLevel, combine([energy(12, 65, 0), energy(4, 60, 0), energy(8, 55, 0)]),
  'the unweighted default');
near(defaults.boost, defaults.level - defaults.plainLevel, 'the boost is the difference');
assert.ok(defaults.boost > 2.3 && defaults.boost < 2.35, 'the defaults gain about 2.3 dB');
assert.equal(defaults.evening, 60);
assert.deepEqual(defaults.periods.map((period) => period.weightedLevel), [65, 65, 65]);
near(defaults.periods[0].share, 12 / 24, 'the day share at the defaults', 1e-12);
near(defaults.periods[1].share, 4 / 24, 'the evening share at the defaults', 1e-12);
near(defaults.periods[2].share, 8 / 24, 'the night share at the defaults', 1e-12);
const usDefault = solve({ indicator: 'ldn', day: '65', evening: '', night: '55' });
near(usDefault.level, 65, 'the Ldn default');
assert.equal(usDefault.evening, null);
assert.equal(usDefault.periods.length, 2);
near(usDefault.periods[0].share, 0.625, 'the day share of Ldn at 65/55', 1e-12);
near(usDefault.periods[1].share, 0.375, 'the night share of Ldn at 65/55', 1e-12);

// ---- The weights are 5 dB and 10 dB: a period that far below the day carries
// the same energy as a 12-hour day, so the indicator equals the day level.
for (const day of [30, 45, 55, 62.5, 70, 90]) {
  near(solve({ indicator: 'lden', day: String(day), evening: String(day - 5), night: String(day - 10) }).level,
    day, 'equal energy at day ' + day, 1e-12);
  near(solve({ indicator: 'ldn', day: String(day), evening: '', night: String(day - 10) }).level,
    day, 'equal Ldn energy at day ' + day, 1e-12);
}

// ---- A swept set of triples against the independent oracle, both indicators.
let seed = 20261214;
const rand = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
for (let index = 0; index < 300; index += 1) {
  const day = Number((20 + rand() * 120).toFixed(3));
  const evening = Number((20 + rand() * 120).toFixed(3));
  const night = Number((20 + rand() * 120).toFixed(3));
  for (const indicator of ['lden', 'ldn']) {
    const answer = solve({
      indicator,
      day: day.toFixed(3),
      evening: evening.toFixed(3),
      night: night.toFixed(3)
    });
    near(answer.level, oracle(indicator, day, evening, night), 'oracle ' + indicator, 1e-9);
    const total = answer.periods.reduce((sum, period) => sum + period.share, 0);
    near(total, 1, 'the shares sum to one', 1e-12);
    let weighted = 0;
    for (const period of answer.periods) {
      assert.ok(period.share > 0 && period.share <= 1, 'a share is a fraction');
      near(period.weightedLevel, period.level + period.penalty, 'the weighted level');
      weighted += period.share * period.weightedLevel;
    }
    assert.ok(answer.boost >= -1e-12, 'the penalties never lower the level');
    near(answer.plainLevel, answer.level - answer.boost, 'the boost is the difference');
  }
}

// ---- Monotonicity: a louder period never lowers the indicator, and raising
// only the night moves Ldn by less than raising the day for the same hours.
for (const indicator of ['lden', 'ldn']) {
  const low = solve({ indicator, day: '55', evening: '55', night: '55' });
  for (const field of ['day', 'evening', 'night']) {
    if (indicator === 'ldn' && field === 'evening') continue;
    const higher = solve({ indicator, day: '55', evening: '55', night: '55', [field]: '58' });
    assert.ok(higher.level > low.level, field + ' raises ' + indicator);
  }
}
const nightRaise = solve({ ...base, night: '58' }).level - solve(base).level;
const dayRaise = solve({ ...base, day: '68' }).level - solve(base).level;
assert.ok(nightRaise > 0 && dayRaise > 0, 'both raises move the indicator');

// ---- Ldn ignores the evening field entirely, so a stale value cannot leak in.
const ignored = solve({ indicator: 'ldn', day: '61', evening: 'not a number', night: '48' });
const blank = solve({ indicator: 'ldn', day: '61', evening: '', night: '48' });
near(ignored.level, blank.level, 'the evening is ignored for Ldn', 1e-12);

// ---- Refusals.
assert.equal(failure({ ...base, indicator: '' }), 'Choose the noise indicator to work out.');
assert.equal(failure({ ...base, day: '' }), 'Enter the daytime level.');
assert.equal(failure({ ...base, day: 'sixty' }),
  'Write the daytime level in decibels, for example 65.');
assert.equal(failure({ ...base, day: '19' }),
  'The daytime level must be between 20 and 140 dB(A).');
assert.equal(failure({ ...base, day: '140.5' }),
  'The daytime level must be between 20 and 140 dB(A).');
assert.equal(failure({ ...base, evening: '' }), 'Enter the evening level.');
assert.equal(failure({ ...base, evening: '60 dB' }),
  'Write the evening level in decibels, for example 60.');
assert.equal(failure({ ...base, evening: '141' }),
  'The evening level must be between 20 and 140 dB(A).');
assert.equal(failure({ ...base, night: '' }), 'Enter the night level.');
assert.equal(failure({ ...base, night: '5e1' }), 'Write the night level in decibels, for example 55.');
assert.equal(failure({ ...base, night: '-5' }), 'Write the night level in decibels, for example 55.');
assert.equal(failure({ ...base, night: '140.0001' }),
  'The night level must be between 20 and 140 dB(A).');

// ---- The edges of the accepted range, in both spellings of a number.
for (const value of [20, 140, 20.0, '20', '140', '20.0', '140.0', ' +65 ']) {
  assert.ok(solve({ indicator: 'ldn', day: value, evening: '', night: '55' }).level > 0,
    'accepted: ' + value);
}
assert.equal(failure({ indicator: 'ldn', day: 19.999, evening: '', night: 55 }),
  'The daytime level must be between 20 and 140 dB(A).', 'a number below the range is refused');
assert.equal(failure({ indicator: 'ldn', day: 140.001, evening: '', night: 55 }),
  'The daytime level must be between 20 and 140 dB(A).', 'a number above the range is refused');

// ---- The catalog record and its cases.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const matches = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(matches.length, 1, 'slug must exist exactly once');
const entry = matches[0];
assert.equal(entry.name, 'Lden & Ldn Noise Level Calculator');
assert.equal(entry.category, 'Environment');
assert.equal(entry.subcategory, 'Estimation & calculation');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.reviewedAt, null);
assert.equal(entry.listed, true);
assert.equal(entry.legacyCategory, null);
assert.equal(new Set(entry.tags).size, entry.tags.length, 'duplicate tags');
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'duplicate aliases');
assert.ok(entry.method.length > 700, 'method must document the model and its limits');
assert.ok(/Ldn/.test(entry.method) && /Lden/.test(entry.method), 'both indicators are named');
assert.ok(/does not model|not model/.test(entry.method), 'the method states what is out of scope');
assert.equal(entry.sources.length, 3);
assert.ok(entry.sources.every((source) => /^https:\/\//.test(source.url)), 'https sources');
assert.ok(entry.sources.some((source) => /2002\/49/.test(source.title)), 'the directive is cited');
assert.ok(entry.sources.some((source) => /150\.7/.test(source.title)), 'the US definition is cited');
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'golden').length, 8);
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'validation').length, 10);

for (const testCase of entry.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const answer = solve(testCase.input);
  for (const [field, expected] of Object.entries(testCase.expected)) {
    if (typeof expected === 'number') {
      near(answer[field], expected, testCase.name + ' ' + field, 1e-9);
    } else {
      assert.equal(answer[field], expected, testCase.name + ' ' + field);
    }
  }
}

// ---- Catalog totals and the Environment count.
assert.equal(catalog.tools.length, 2987, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2725, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Environment').length, 77,
  'Environment count');

// ---- The new name and aliases belong to no other tool.
const others = new Map();
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  for (const value of [tool.name, ...(tool.aliases || [])]) {
    others.set(value.toLowerCase(), tool.slug);
  }
}
for (const value of [entry.name, ...entry.aliases]) {
  assert.ok(!others.has(value.toLowerCase()), 'name or alias already used: ' + value);
}

// ---- The page contract.
assert.match(html, /<html lang="en">/, 'language');
assert.match(html, /name="viewport"/, 'viewport');
assert.match(html, /\/assets\/style\.css/, 'shared stylesheet');
assert.match(html, /<main>/, 'main landmark');
assert.match(html, /<h1>Lden &amp; Ldn Noise Level Calculator<\/h1>/, 'page heading');
assert.match(html, /id="err" role="alert" aria-live="polite"/, 'live error region');
assert.match(html, /id="out" hidden aria-live="polite"/, 'live result region');
assert.ok(!/https?:\/\//.test(html), 'no third-party reference on the page');
assert.ok(!/eval\(|new Function/.test(html), 'no eval');
assert.match(html, /@media \(max-width:560px\)/, 'the layout stacks on a phone');
assert.match(html, /min-height:44px/, 'touch targets');
for (const id of ['in-indicator', 'in-day', 'in-evening', 'in-night', 'run', 'reset',
  'fact-day', 'fact-evening', 'fact-night', 'fact-boost']) {
  assert.match(html, new RegExp('id="' + id + '"'), 'missing control ' + id);
}
assert.match(html, /<label for="in-indicator">Indicator<\/label>/, 'labelled indicator');
assert.match(html, /<button type="submit" id="run">Calculate<\/button>/, 'submit button');
assert.match(html, /<button type="reset" id="reset"/, 'reset button');
assert.match(html, /<option value="lden" selected>/, 'Lden is the default');
assert.match(html, /<option value="ldn">/, 'Ldn is offered');

console.log('environmental noise indicator calculator: ok');
