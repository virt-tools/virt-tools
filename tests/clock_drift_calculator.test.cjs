/* Clock drift and accuracy: the ppm relationship against an independent
   day-based model, unit handling, sign and trim, a 300-case sweep, refusal
   wording, catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'clock-drift-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* clock-drift-core:start */';
const endMarker = '/* clock-drift-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = ClockDriftCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => C.analyse(input);
const fail = (input) => {
  try { C.analyse(input); } catch (error) { return error.message; }
  return null;
};

// ---- Independent model: seconds per day first, then ppm from that.
const UNIT_SECONDS = { s: 1, min: 60, h: 3600, d: 86400, wk: 604800 };
const DAYS_PER_YEAR = 365;
const oracle = (input) => {
  let perDay;
  let ratePpm;
  if (input.mode === 'ppm') {
    ratePpm = Number(input.ppm);
    perDay = ratePpm * (86400 / 1e6);
  } else {
    const seconds = Number(input.elapsed) * UNIT_SECONDS[input.elapsedUnit];
    const elapsedDays = seconds / 86400;
    perDay = Number(input.error) / elapsedDays;
    ratePpm = perDay / 0.0864;
  }
  return {
    ppm: ratePpm,
    day: perDay,
    week: perDay * 7,
    month: perDay * 30,
    year: perDay * DAYS_PER_YEAR,
    one: ratePpm === 0 ? Infinity : 1e6 / Math.abs(ratePpm)
  };
};
const near = (actual, expected, label) => {
  const tolerance = Math.abs(expected) * 1e-9 + 1e-12;
  assert.ok(Math.abs(actual - expected) <= tolerance,
    label + ': expected ' + expected + ', got ' + actual);
};

// ---- Constants and units.
assert.equal(C.SECONDS_PER_DAY, 86400);
assert.equal(C.SECONDS_PER_WEEK, 604800);
assert.equal(C.SECONDS_PER_YEAR, 31536000);
assert.equal(C.MONTH_DAYS, 30);
assert.equal(C.MAX_PPM, 100000);
assert.equal(C.MIN_ELAPSED_SECONDS, 1);
assert.equal(C.MAX_ELAPSED_SECONDS, 3153600000);
assert.equal(C.MAX_ERROR_SECONDS, 315360000);
assert.deepEqual(plain(C.ELAPSED_UNITS.map((unit) => [unit.id, unit.seconds])), [
  ['s', 1], ['min', 60], ['h', 3600], ['d', 86400], ['wk', 604800]
]);
assert.equal(C.unitOf(' WK ').id, 'd', 'an unknown unit falls back to days');
assert.equal(C.unitOf('min').seconds, 60);
assert.equal(C.num(1.65895061728395), '1.66');
assert.equal(C.num(0.1433333333), '0.143');
assert.equal(C.num(0), '0');
assert.equal(C.num(3153600), '3153600');
assert.equal(C.signed(0.1433), '+0.143');
assert.equal(C.signed(-0.25), '-0.250');
assert.equal(C.signed(0), '0');
assert.equal(C.timeText(602790.6976744187), '6.98 days');
assert.equal(C.timeText(50000), '13.89 hours');
assert.equal(C.timeText(10), '10 seconds');
assert.equal(C.timeText(Infinity), 'never');
assert.equal(C.trimTextFor(2.5), 'slow the clock by 2.5 ppm');
assert.equal(C.trimTextFor(-2.5), 'speed the clock up by 2.5 ppm');
assert.equal(C.trimTextFor(0), 'none: the rate is already exact');

// ---- The shipped default: 4.3 seconds over 30 days.
const def = run(C.DEFAULTS);
const defOracle = oracle(C.DEFAULTS);
assert.equal(def.mode, 'measured');
near(def.ppm, 1.65895061728395, 'default ppm');
near(def.secondsPerDay, 0.143333333333333, 'default per day');
near(def.secondsPerWeek, 1.00333333333333, 'default per week');
near(def.secondsPerMonth, 4.3, 'default per month');
near(def.secondsPerYear, 52.3166666666667, 'default per year');
near(def.secondsToOneSecond, 602790.697674419, 'default time to one second');
near(def.ppm, defOracle.ppm, 'default against the day-based oracle');
assert.equal(def.direction, 'fast');
assert.equal(def.bigText, '+1.66 ppm fast');
assert.equal(def.ppmText, '1.66 ppm');
assert.equal(def.subText, '4.3 s gained over 30 days, about 0.143 s per day.');
assert.equal(def.oneText, '6.98 days');
assert.equal(def.trimText, 'slow the clock by 1.66 ppm');
assert.equal(def.explanation.length, 6);
assert.ok(def.explanation[0].includes('2,592,000'));
assert.ok(def.explanation[1].includes('0.0001 per cent'));
assert.ok(def.explanation[4].includes('602,791'));

// ---- The example is a week's drift.
const example = run(C.EXAMPLE);
near(example.ppm, 2.81084656084656, 'example ppm');
near(example.secondsPerWeek, 1.7, 'example per week');
assert.equal(example.bigText, '+2.81 ppm fast');
assert.equal(example.subText, '1.7 s gained over 7 days, about 0.243 s per day.');

// ---- Rated accuracy mode.
const rated = run({ mode: 'ppm', ppm: '20' });
near(rated.ppm, 20, 'rated ppm');
near(rated.secondsPerDay, 1.728, 'rated per day');
near(rated.secondsPerYear, 630.72, 'rated per year');
near(rated.secondsToOneSecond, 50000, 'rated time to one second');
assert.equal(rated.bigText, '+20 ppm fast');
assert.equal(rated.subText, 'Rated at 20 ppm, so the clock runs fast by about 1.73 s per day.');
assert.equal(rated.trimText, 'slow the clock by 20 ppm');

// ---- A slow clock: the sign survives and the trim reverses.
const slow = run({ mode: 'measured', error: '-2.5', elapsed: '10', elapsedUnit: 'd' });
near(slow.ppm, -2.89351851851852, 'slow ppm');
near(slow.secondsPerDay, -0.25, 'slow per day');
near(slow.secondsPerYear, -91.25, 'slow per year');
near(slow.secondsToOneSecond, 345600, 'slow time to one second');
assert.equal(slow.direction, 'slow');
assert.equal(slow.bigText, '-2.89 ppm slow');
assert.equal(slow.subText, '2.5 s lost over 10 days, about 0.250 s per day.');
assert.equal(slow.trimText, 'speed the clock up by 2.89 ppm');

// ---- Every elapsed unit reaches the same rate for the same span.
const week = run({ mode: 'measured', error: '3.5', elapsed: '2', elapsedUnit: 'wk' });
const days = run({ mode: 'measured', error: '3.5', elapsed: '14', elapsedUnit: 'd' });
const hours = run({ mode: 'measured', error: '3.5', elapsed: '336', elapsedUnit: 'h' });
const minutes = run({ mode: 'measured', error: '3.5', elapsed: '20160', elapsedUnit: 'min' });
const seconds = run({ mode: 'measured', error: '3.5', elapsed: '1209600', elapsedUnit: 's' });
for (const other of [days, hours, minutes, seconds]) {
  near(week.ppm, other.ppm, 'unit equivalence');
}

// ---- Boundaries: zero, the rate limit, the longest span and the largest error.
const zero = run({ mode: 'measured', error: '0', elapsed: '30', elapsedUnit: 'd' });
assert.equal(zero.ppm, 0);
assert.equal(zero.secondsPerDay, 0);
assert.equal(zero.secondsToOneSecond, Infinity);
assert.equal(zero.bigText, 'no drift');
assert.equal(zero.oneText, 'never');
assert.equal(zero.subText, 'No measurable drift over 30 days.');
assert.equal(zero.trimText, 'none: the rate is already exact');
assert.ok(zero.explanation[4].includes('never drift'));

const limit = run({ mode: 'ppm', ppm: '100000' });
near(limit.secondsPerDay, 8640, 'rate limit per day');
near(limit.secondsToOneSecond, 10, 'rate limit time to one second');
const overLimit = fail({ mode: 'ppm', ppm: '100001' });
assert.equal(overLimit, 'The accuracy must be within 100000 ppm (10 per cent); 100001 is outside that range.');
const negativeLimit = run({ mode: 'ppm', ppm: '-100000' });
near(negativeLimit.secondsPerYear, -3153600, 'negative limit per year');

const longest = run({ mode: 'measured', error: '1', elapsed: '3153600000', elapsedUnit: 's' });
near(longest.ppm, 0.000317097919837646, 'longest span ppm');
near(longest.secondsPerDay, 0.0000273972602739726, 'longest span per day');
near(longest.secondsToOneSecond, 3153600000, 'longest span time to one second');
assert.equal(longest.oneText, '100 years');

const largest = run({ mode: 'measured', error: '315360000', elapsed: '3153600000', elapsedUnit: 's' });
near(largest.ppm, 100000, 'largest error ppm');
near(largest.secondsPerDay, 8640, 'largest error per day');

// ---- Refusals are specific, never clamped.
assert.equal(fail({ mode: 'measured', error: '', elapsed: '30', elapsedUnit: 'd' }), 'Enter the error in seconds.');
assert.equal(fail({ mode: 'measured', error: 'abc', elapsed: '30', elapsedUnit: 'd' }),
  'Enter the error in seconds as a number; "abc" is not one.');
assert.equal(fail({ mode: 'measured', error: '4,3', elapsed: '30', elapsedUnit: 'd' }),
  'Enter the error in seconds as a number; "4,3" is not one.');
assert.equal(fail({ mode: 'measured', error: '1', elapsed: '', elapsedUnit: 'd' }), 'Enter the elapsed time.');
assert.equal(fail({ mode: 'measured', error: '1', elapsed: '0', elapsedUnit: 'd' }),
  'The elapsed time must be from 1 second to 100 years; 0 days is outside that range.');
assert.equal(fail({ mode: 'measured', error: '1', elapsed: '4000000000', elapsedUnit: 's' }),
  'The elapsed time must be from 1 second to 100 years; 4000000000 seconds is outside that range.');
assert.equal(fail({ mode: 'measured', error: '400000000', elapsed: '30', elapsedUnit: 'd' }),
  'The error must be between -315360000 and 315360000 seconds; 400000000 is outside that range.');
assert.equal(fail({ mode: 'ppm', ppm: '' }), 'Enter the accuracy in ppm.');
assert.equal(fail({ mode: 'ppm', ppm: 'fast' }),
  'Enter the accuracy in ppm as a number; "fast" is not one.');
assert.equal(fail({ mode: 'bogus' }),
  'Choose whether you measured the drift or know the accuracy in ppm.');
assert.equal(fail({ mode: 'measured', error: '1e5', elapsed: '1', elapsedUnit: 's' }),
  'Enter the error in seconds as a number; "1e5" is not one.');

// ---- A 300-case sweep against the independent model.
let seed = 20261204;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const pick = (min, max) => min + random() * (max - min);
const unitIds = C.ELAPSED_UNITS.map((unit) => unit.id);
for (let index = 0; index < 300; index += 1) {
  const usePpm = index % 5 === 0;
  const unit = unitIds[Math.floor(random() * unitIds.length)];
  const elapsedValue = pick(1, 900);
  const elapsedSeconds = elapsedValue * UNIT_SECONDS[unit];
  const input = usePpm
    ? { mode: 'ppm', ppm: String((random() < 0.5 ? -1 : 1) * pick(0.01, 5000)) }
    : {
      mode: 'measured',
      error: String((random() < 0.5 ? -1 : 1) * pick(0.000001, 0.05) * elapsedSeconds),
      elapsed: String(elapsedValue),
      elapsedUnit: unit
    };
  const actual = run(input);
  const expected = oracle(input);
  near(actual.ppm, expected.ppm, 'sweep ppm ' + index);
  near(actual.secondsPerDay, expected.day, 'sweep per day ' + index);
  near(actual.secondsPerWeek, expected.week, 'sweep per week ' + index);
  near(actual.secondsPerMonth, expected.month, 'sweep per month ' + index);
  near(actual.secondsPerYear, expected.year, 'sweep per year ' + index);
  near(actual.secondsToOneSecond, expected.one, 'sweep time to one second ' + index);
  near(actual.secondsPerDay / 0.0864, actual.ppm, 'sweep ppm identity ' + index);
  near(actual.secondsToOneSecond * Math.abs(actual.secondsPerDay) / 86400, 1, 'sweep one-second identity ' + index);
  assert.equal(actual.direction, actual.ppm > 0 ? 'fast' : 'slow', 'sweep direction ' + index);
}

// ---- The catalog record replays exactly.
assert.equal(catalog.tools.length, 2859, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2598, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Time').length, 71, 'Time count');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug is unique');
assert.equal(entry.category, 'Time');
assert.equal(entry.subcategory, 'Estimation & calculation');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.reviewedAt, null);
assert.equal(entry.listed, true);
assert.equal(entry.sources.length, 0, 'elementary arithmetic needs no citation');
assert.ok(entry.description.length > 60 && entry.description.length < 400);
assert.ok(entry.method.includes('1,000,000') && entry.method.includes('100,000 ppm'));
assert.ok(entry.aliases.length >= 10);
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'aliases are internally unique');
assert.equal(new Set(entry.tags).size, entry.tags.length, 'tags are internally unique');
for (const tag of ['time', 'clock', 'ppm', 'drift', 'accuracy']) {
  assert.ok(entry.tags.includes(tag), 'new tag present: ' + tag);
}
const kinds = (kind) => entry.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(entry.testCases.length, 19, 'catalog case count');
assert.equal(kinds('golden'), 6, 'six golden cases');
assert.equal(kinds('boundary'), 6, 'six boundary cases');
assert.equal(kinds('validation'), 7, 'seven validation cases');
for (const testCase of entry.testCases) {
  if (testCase.expectedError) {
    assert.equal(fail(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const value = run(testCase.input);
  const expected = testCase.expected;
  near(value.ppm, expected.ppm, testCase.name + ' ppm');
  near(value.secondsPerDay, expected.secondsPerDay, testCase.name + ' per day');
  near(value.secondsPerYear, expected.secondsPerYear, testCase.name + ' per year');
  if (expected.secondsToOneSecond === null) {
    assert.equal(value.secondsToOneSecond, Infinity, testCase.name + ' never drifts');
  } else {
    near(value.secondsToOneSecond, expected.secondsToOneSecond, testCase.name + ' time to one second');
  }
  assert.equal(value.direction, expected.direction, testCase.name + ' direction');
  if (expected.bigText !== undefined) assert.equal(value.bigText, expected.bigText, testCase.name + ' heading');
  if (expected.trimText !== undefined) assert.equal(value.trimText, expected.trimText, testCase.name + ' trim');
}

// The new record's slug, name and aliases must not collide with any other record.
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

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/\$\('([^']+)'\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 8, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label for="in-error">/.test(html), 'the error field has a visible label');
assert.ok(/<label for="in-elapsed">/.test(html), 'the elapsed field has a visible label');
assert.ok(/<label for="in-unit">/.test(html), 'the unit field has a visible label');
assert.ok(/<label for="in-ppm">/.test(html), 'the rated accuracy field has a visible label');
assert.ok(/<fieldset class="sources">/.test(html) && /<legend>Rate information<\/legend>/.test(html), 'the mode is a labelled group');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html) && /\/assets\/tools\.js/.test(html), 'shared scripts');
assert.ok(/<main class="tool-container">/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.equal((html.match(/<h1[\s>]/g) || []).length, 1, 'one page heading');
assert.ok(/min-height:46px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.equal((html.match(/inputmode="decimal"/g) || []).length, 3, 'a numeric keyboard is offered on touch');
assert.ok(/\[hidden\]\{display:none!important\}/.test(html), 'hidden panels stay hidden');
assert.ok(/<div class="fields" id="ppm-panel" hidden>/.test(html), 'the rated accuracy panel starts hidden');
assert.ok(/<form id="drift-form" novalidate>/.test(html), 'the form is a real form and does not native-validate');
assert.ok(/<select id="in-unit" name="elapsedUnit"><\/select>/.test(html), 'the unit list is built from the core');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(!/http-equiv="Content-Security-Policy"/.test(html), 'CSP is injected at build, not hand-written');

console.log('clock drift: ppm and unit arithmetic, 300 random clocks, 19 catalog cases and the page contract pass');
