/* Regression checks for the sleep regularity index calculator core. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'sleep-regularity-index-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools/' + slug + '/index.html'), 'utf8');
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'the catalog carries the tool');

const startMarker = '/* sricore:start */';
const endMarker = '/* sricore:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'sleep regularity core markers missing');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(html.slice(start, end + endMarker.length) + '\nmodule.exports = SleepRegularityCore;', sandbox);
const C = sandbox.module.exports;

const run = (input) => C.calculate(input);
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};
const halfUp = (value, places) => {
  const factor = Math.pow(10, places);
  const sign = value < 0 ? -1 : 1;
  return sign * Math.floor(Math.abs(value) * factor + 0.5 + 1e-9) / factor;
};
const nights = (...rows) => ({ nights: rows.map(([bed, wake]) => ({ bed, wake })) });

// ---- Independent minute-set model, written from the published definitions.
const reference = (rows) => {
  const asleep = rows.map((row) => {
    const [bh, bm] = row.bed.split(':').map(Number);
    const [wh, wm] = row.wake.split(':').map(Number);
    const from = bh * 60 + bm;
    const to = wh * 60 + wm;
    const length = ((to - from) % 1440 + 1440) % 1440;
    const set = new Set();
    for (let k = 0; k < length; k++) set.add((from + k) % 1440);
    return set;
  });
  let agree = 0;
  for (let i = 0; i + 1 < asleep.length; i++) {
    for (let m = 0; m < 1440; m++) {
      if (asleep[i].has(m) === asleep[i + 1].has(m)) agree++;
    }
  }
  const comparisons = 1440 * (asleep.length - 1);
  const durs = rows.map((row) => {
    const [bh, bm] = row.bed.split(':').map(Number);
    const [wh, wm] = row.wake.split(':').map(Number);
    return (((wh * 60 + wm) - (bh * 60 + bm)) % 1440 + 1440) % 1440;
  });
  return {
    agree,
    comparisons,
    sri: -100 + 200 * agree / comparisons,
    sriRounded: halfUp(-100 + 200 * agree / comparisons, 1),
    agreementPct: halfUp(agree / comparisons * 100, 1),
    count: rows.length,
    pairsCount: rows.length - 1,
    average: halfUp(durs.reduce((a, b) => a + b, 0) / durs.length, 0),
    shortest: Math.min(...durs),
    longest: Math.max(...durs),
    notes: durs.filter((d) => d > 720).length,
  };
};
const compareToReference = (input, label) => {
  const result = run(input);
  const ref = reference(input.nights);
  assert.equal(result.agree, ref.agree, label + ' agreeing minutes');
  assert.equal(result.comparisons, ref.comparisons, label + ' compared minutes');
  assert.equal(result.sri, ref.sriRounded, label + ' SRI');
  assert.equal(result.agreementPct, ref.agreementPct, label + ' agreement');
  assert.equal(result.count, ref.count, label + ' count');
  assert.equal(result.pairsCount, ref.pairsCount, label + ' pairs');
  assert.equal(result.averageDurationMinutes, ref.average, label + ' average duration');
  assert.equal(result.shortestDurationMinutes, ref.shortest, label + ' shortest night');
  assert.equal(result.longestDurationMinutes, ref.longest, label + ' longest night');
  assert.equal(result.noteCount, ref.notes, label + ' note count');
  assert.equal(result.nights.length, ref.count, label + ' night rows');
  assert.equal(result.pairs.length, ref.pairsCount, label + ' pair rows');
  let pairAgree = 0;
  result.pairs.forEach((pair, index) => {
    pairAgree += pair.agree;
    assert.equal(pair.from, index + 1, label + ' pair from');
    assert.equal(pair.to, index + 2, label + ' pair to');
    assert.equal(pair.pct, halfUp(pair.agree / 1440 * 100, 1), label + ' pair ' + (index + 1) + ' percent');
  });
  assert.equal(pairAgree, result.agree, label + ' pair agreements sum to the total');
  return result;
};

// ---- Catalog cases: golden values, boundaries and refusals.
assert.equal(record.testCases.length, 27, 'catalog case count');
const kinds = new Set(record.testCases.map((c) => c.kind));
for (const kind of ['golden', 'boundary', 'validation']) assert.ok(kinds.has(kind), 'has ' + kind + ' cases');
let goldenCount = 0;
let validationCount = 0;
for (const testCase of record.testCases) {
  const label = testCase.name;
  if (testCase.kind === 'validation') {
    validationCount++;
    const message = failure(testCase.input);
    assert.ok(message, label + ' is refused');
    assert.ok(message.includes(testCase.expectedError), label + ': got "' + message + '"');
    continue;
  }
  if (testCase.kind === 'golden') goldenCount++;
  const result = run(testCase.input);
  const expected = testCase.expected;
  for (const field of ['sri', 'agreementPct', 'agree', 'comparisons', 'count', 'pairsCount',
    'averageDurationMinutes', 'shortestDurationMinutes', 'longestDurationMinutes', 'noteCount']) {
    assert.equal(result[field], expected[field], label + ' ' + field);
  }
  const ref = reference(testCase.input.nights);
  assert.equal(result.sri, ref.sriRounded, label + ' matches the independent model');
  assert.equal(result.agree, ref.agree, label + ' agrees with the independent minutes');
}
assert.equal(goldenCount, 10, 'ten golden cases');
assert.equal(validationCount, 10, 'ten validation cases');

// ---- Published-form checks written as anchors.
assert.equal(C.DAY_MINUTES, 1440, 'minute epochs in a day');
assert.equal(C.LIMITS.minNights, 2, 'minimum nights');
assert.equal(C.LIMITS.maxNights, 31, 'maximum nights');
const regular = compareToReference(nights(...Array.from({ length: 7 }, () => ['23:00', '07:00'])), 'regular week');
assert.equal(regular.sri, 100, 'identical nights score 100');
assert.equal(regular.agreementPct, 100, 'identical nights agree completely');
assert.equal(regular.averageDurationText, '8 h', 'eight-hour average');
assert.equal(regular.averageDurationMinutes, 480, 'average duration in minutes');
const opposite = compareToReference(nights(['00:00', '12:00'], ['12:00', '00:00']), 'opposite windows');
assert.equal(opposite.sri, -100, 'complementary windows score -100');
assert.equal(opposite.agree, 0, 'no minute agrees');
const shift = compareToReference(nights(['23:00', '07:00'], ['00:00', '08:00']), 'one-hour shift');
assert.equal(shift.agree, 1320, 'one-hour shift leaves 120 disagreeing minutes');
assert.equal(shift.sri, 83.3, 'one-hour shift SRI');
const defaultWeek = compareToReference(C.DEFAULTS, 'default week');
assert.equal(defaultWeek.sri, 87.8, 'default week SRI');
assert.equal(defaultWeek.agree, 8115, 'default week agreeing minutes');
assert.equal(defaultWeek.comparisons, 8640, 'default week comparisons');
assert.equal(defaultWeek.averageDurationText, '7 h 47 min', 'default week average duration');
assert.equal(defaultWeek.nights[0].bedText, '23:00', 'first default bedtime');
assert.equal(defaultWeek.nights[0].midpointText, '03:00', 'first default midpoint');
assert.equal(defaultWeek.nights[6].wakeText, '07:30', 'last default wake time');
const longNight = compareToReference(nights(['20:00', '10:30'], ['21:00', '10:00']), 'long nights');
assert.equal(longNight.noteCount, 2, 'both long nights caution');
assert.ok(/Night 1 runs 14 h 30 min/.test(longNight.notes[0]), 'the long-night note names the duration');
const maxSeries = compareToReference(nights(...Array.from({ length: 31 }, () => ['23:00', '07:00'])), 'maximum series');
assert.equal(maxSeries.pairsCount, 30, 'thirty consecutive pairs');
assert.equal(maxSeries.comparisons, 43200, 'forty-three thousand two hundred comparisons');
assert.equal(maxSeries.sri, 100, 'a steady month scores 100');
const minSeries = compareToReference(nights(['09:00', '17:00'], ['10:00', '18:00']), 'daytime sleep');
assert.equal(minSeries.nights[0].durationText, '8 h', 'a daytime episode is eight hours');

// ---- Seeded sweep against the independent model.
let seed = 20261220;
const next = () => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x80000000;
};
for (let trial = 0; trial < 60; trial++) {
  const count = 2 + Math.floor(next() * 7);
  const rows = [];
  for (let i = 0; i < count; i++) {
    const bed = Math.floor(next() * 1440);
    const length = 180 + Math.floor(next() * 540);
    const wake = (bed + length) % 1440;
    const clock = (m) => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
    rows.push([clock(bed), clock(wake)]);
  }
  compareToReference(nights(...rows), 'seeded trial ' + trial);
}

// ---- Parsing and formatting helpers.
assert.equal(C.clockText(0), '00:00');
assert.equal(C.clockText(1439), '23:59');
assert.equal(C.clockText(1440), '00:00');
assert.equal(C.clockText(-1), '23:59');
assert.equal(C.clockText(90.5), '01:31');
assert.equal(C.durationText(0), '0 min');
assert.equal(C.durationText(59), '59 min');
assert.equal(C.durationText(60), '1 h');
assert.equal(C.durationText(95), '1 h 35 min');
assert.equal(C.durationText(480), '8 h');
assert.equal(C.parseClock(' 7:05 ', 'night 1 bedtime'), 425);
assert.equal(C.parseClock('23:59', 'night 2 wake time'), 1439);
assert.equal(C.roundHalfAway(1, 2), 1, 'half rounds up');
assert.equal(C.roundHalfAway(-1, 2), -1, 'half rounds away from zero');
assert.equal(C.roundHalfAway(-1, 3), 0, 'below half rounds to zero');
assert.equal(C.roundHalfAway(2, 3), 1, 'above half rounds up');
assert.equal(C.roundHalfAway(-3, 2), -2, 'negative half away');
assert.equal(C.DEFAULTS.nights.length, 7, 'the default example is a week');
assert.deepEqual({ ...C.DEFAULTS.nights[0] }, { bed: '23:00', wake: '07:00' });

// ---- Page contracts.
const ids = ['sri-form', 'nights', 'nights-hint', 'err', 'add-night', 'example', 'out', 'sri-value',
  'sri-alt', 'stat-nights', 'stat-pairs', 'stat-compared', 'stat-agree', 'stat-agreement', 'stat-avg',
  'stat-short', 'stat-long', 'nights-out', 'notes', 'foot'];
for (const id of ids) assert.ok(html.includes('id="' + id + '"'), 'element ' + id);
assert.ok(/<form id="sri-form" novalidate>/.test(html), 'the form is present');
assert.equal((html.match(/<script\b/g) || []).length, 3, 'theme-init, app.js and the tool script');
assert.ok(html.includes('role="alert"'), 'the error box announces itself');
assert.ok(html.includes('id="out" hidden aria-live="polite"'), 'the result panel is a live region');
assert.ok(/<button type="submit">Calculate SRI<\/button>/.test(html), 'submit button');
assert.ok(/<button type="button" class="ghost" id="add-night">Add night<\/button>/.test(html), 'add-night button');
assert.ok(/<button type="button" class="ghost" id="example">Load example<\/button>/.test(html), 'example button');
assert.ok(!/https?:\/\//.test(html.slice(html.indexOf('<body>'))), 'no network references in the body');
assert.ok(!/localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(html), 'no storage or network calls');
assert.ok(!/onclick\s*=/.test(html), 'no inline event handlers');
assert.ok(!/<table\b/.test(html), 'no table needs an overflow wrapper');
assert.ok(/min-height:44px/.test(html), 'controls keep a 44 px target');
assert.ok(/@media \(max-width:520px\)/.test(html), 'the narrow layout stacks each night');
assert.ok(/input\.type = "time"/.test(html), 'night rows use time controls');
assert.ok(/setAttribute\("aria-label", "Night " \+ \(i \+ 1\) \+ " bedtime"\)/.test(html), 'inputs are relabelled when rows move');
assert.ok(html.includes('The arithmetic follows the Sleep Regularity Index of Phillips and colleagues (2017)'), 'the page names the model');
assert.ok(html.includes('not a medical assessment'), 'the page states its limits');
const wiring = html.slice(end + endMarker.length);
assert.ok(!/function parseClock|function clockText|function durationText/.test(wiring), 'the wiring calls helpers through the core');
assert.ok(/SleepRegularityCore\.calculate\(collect\(\)\)/.test(wiring), 'the wiring computes through the core');

// ---- Catalog record.
assert.equal(record.name, 'Sleep Regularity Index Calculator');
assert.equal(record.category, 'Health');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.icon, '\u{1f6cc}');
assert.ok(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(record.added), 'added is UTC');
assert.ok(record.added <= '2026-12-21', 'added is not in the future');
assert.equal(record.sources.length, 1, 'one primary citation');
assert.ok(/pmc\.ncbi\.nlm\.nih\.gov\/articles\/PMC5468315/.test(record.sources[0].url), 'the citation is the open-access paper');
assert.ok(/Phillips/.test(record.sources[0].title) && /Sleep Regularity Index/.test(record.sources[0].title), 'the citation names the model');
assert.ok(/1,440 x \(N - 1\)/.test(record.method), 'the method states the comparison count');
assert.ok(/half away from zero/.test(record.method), 'the method states the rounding');
assert.ok(/0 \(chance\)/.test(record.method), 'the method states the scale');
assert.ok(/not a medical interpretation|any medical interpretation/.test(record.method), 'the method states its limits');
assert.ok(record.method.length > 1500, 'the method explains the model and its limits');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
const others = new Set();
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  for (const value of [tool.slug, tool.name.toLowerCase(), ...(tool.aliases || []).map((a) => a.toLowerCase())]) others.add(value);
}
for (const alias of record.aliases) {
  assert.ok(!others.has(alias.toLowerCase()), 'alias does not collide: ' + alias);
}
assert.equal(catalog.tools.length, 3165, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2903, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Health').length, 64, 'Health count');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');

console.log('sleep regularity index calculator: ' + record.testCases.length + ' catalog cases, ' + 60
  + ' seeded trials, the minute-set model, parser and page contracts passed');
