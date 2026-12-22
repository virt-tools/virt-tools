/* Interruption cost: the page's arithmetic against a saturation model, the
   identities that tie the day, the loss and the focus that remains together,
   a seeded sweep, catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'interruption-cost-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* icc-core:start */';
const endMarker = '/* icc-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|fetch\s*\(/.test(core), 'the core stays free of DOM and network access');
const C = vm.runInThisContext('(function () {\n' + core + '\nreturn ICCCore;\n})')();

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const failure = (fn) => {
  try { fn(); } catch (error) { return error.message; }
  return null;
};
const close = (actual, expected, label, tolerance = 1e-9) => {
  const span = Math.max(1, Math.abs(expected));
  assert.ok(Math.abs(actual - expected) <= tolerance * span, label + ': ' + actual + ' vs ' + expected);
};

// ---- The independent model: the loss saturates the day, expressed as the fraction left.
const FIELDS = ['events', 'costPer', 'workMinutes', 'demandMinutes', 'lostMinutes',
  'effectiveMinutes', 'efficiencyPct', 'lostPerWeekHours'];
function model(input) {
  const hours = Number(input.hours);
  const perHour = Number(input.perHour);
  const cost = Number(input.length) + Number(input.refocus);
  const days = Number(input.days);
  const work = hours * 60;
  const demand = hours * perHour * cost;
  const leftFraction = Math.max(0, Math.min(1, 1 - demand / work));
  const effective = work * leftFraction;
  const lost = work - effective;
  return {
    events: hours * perHour,
    costPer: cost,
    workMinutes: work,
    demandMinutes: demand,
    lostMinutes: lost,
    effectiveMinutes: effective,
    efficiencyPct: leftFraction * 100,
    lostPerWeekHours: (lost * days) / 60,
    capped: demand > work + 1e-9
  };
}
const solve = (input) => C.solve(input);

// ---- Exported contract and the shipped defaults.
assert.deepEqual(Array.from(C.LIMITS.hours), [0.5, 16]);
assert.deepEqual(Array.from(C.LIMITS.perHour), [0, 20]);
assert.deepEqual(Array.from(C.LIMITS.length), [0, 120]);
assert.deepEqual(Array.from(C.LIMITS.refocus), [0, 120]);
assert.deepEqual(Array.from(C.LIMITS.days), [1, 7]);
for (const key of ['hours', 'perHour', 'length', 'refocus', 'days']) {
  assert.ok(new RegExp('id="' + key + '"[^>]*value="' + C.DEFAULTS[key] + '"').test(html),
    'the markup default matches DEFAULTS: ' + key);
}
assert.equal(C.FIELDS.days.integer, true, 'work days are whole numbers');
assert.equal(C.FIELDS.hours.message, 'Scheduled hours must be a number from 0.5 to 16.');
assert.equal(C.FIELDS.perHour.message, 'Interruptions per hour must be a number from 0 to 20.');
assert.equal(C.FIELDS.length.message, 'Interruption length must be a number from 0 to 120 minutes.');
assert.equal(C.FIELDS.refocus.message, 'Refocus time must be a number from 0 to 120 minutes.');
assert.equal(C.FIELDS.days.message, 'Work days per week must be a whole number from 1 to 7.');

// ---- Parsing: both range ends accepted, everything else refused with its own message.
for (const [key, limits] of Object.entries(C.LIMITS)) {
  const spec = C.FIELDS[key];
  assert.equal(C.readNumber(String(limits[0]), spec), limits[0], key + ' low end');
  assert.equal(C.readNumber(String(limits[1]), spec), limits[1], key + ' high end');
  for (const bad of ['', ' ', 'abc', '0x10', '1e3', '-1', '1.2.3', '5,6']) {
    assert.equal(failure(() => C.readNumber(bad, spec)), spec.message, key + ' refuses ' + JSON.stringify(bad));
  }
}
assert.equal(C.readNumber(' 12.5 ', C.FIELDS.hours), 12.5, 'whitespace is trimmed');
assert.equal(C.readNumber('.5', C.FIELDS.hours), 0.5, 'a leading dot is accepted');
assert.equal(failure(() => C.readNumber('8', C.FIELDS.days)), 'Work days per week must be a whole number from 1 to 7.');
assert.equal(failure(() => C.readNumber('2.5', C.FIELDS.days)), 'Work days per week must be a whole number from 1 to 7.');
assert.equal(failure(() => C.readNumber('8.5', C.FIELDS.hours)), null, 'fractional hours are allowed');

// ---- The worked example, checked line by line against the independent model.
const sample = { hours: '8', perHour: '2', length: '5', refocus: '10', days: '5' };
const result = solve(sample);
const reference = model(sample);
for (const key of FIELDS) close(result[key], reference[key], key);
assert.equal(result.capped, false);
close(result.events, 16, 'sixteen interruptions');
close(result.costPer, 15, 'fifteen minutes each');
close(result.lostMinutes, 240, 'four hours lost');
close(result.effectiveMinutes, 240, 'four hours left');
close(result.efficiencyPct, 50, 'half the day');
close(result.lostPerWeekHours, 20, 'twenty hours a week');

// ---- Refocus time alone, and interruption time alone.
const lengthOnly = solve({ hours: '8', perHour: '1', length: '10', refocus: '0', days: '5' });
close(lengthOnly.lostMinutes, 80, 'length only');
const refocusOnly = solve({ hours: '8', perHour: '1', length: '0', refocus: '10', days: '5' });
close(refocusOnly.lostMinutes, 80, 'refocus only');
assert.equal(lengthOnly.lostMinutes, refocusOnly.lostMinutes, 'both halves of one event cost the same');

// ---- The cap: the loss never exceeds the day and never turns negative.
const overwhelmed = solve({ hours: '8', perHour: '20', length: '2', refocus: '4', days: '5' });
assert.equal(overwhelmed.capped, true, 'a demand beyond the day is capped');
close(overwhelmed.effectiveMinutes, 0, 'no focus left');
close(overwhelmed.lostMinutes, 480, 'the whole day is lost');
assert.ok(overwhelmed.demandMinutes > overwhelmed.workMinutes, 'the demand is still reported');
const exact = solve({ hours: '1', perHour: '1', length: '30', refocus: '30', days: '5' });
assert.equal(exact.capped, false, 'a demand that exactly fills the day is not a cap');
close(exact.effectiveMinutes, 0, 'exactly nothing left');
close(exact.efficiencyPct, 0, 'zero efficiency');

// ---- A seeded sweep over the whole input space.
let seed = 20261218;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const between = (low, high) => low + random() * (high - low);
let checked = 0;
for (let trial = 0; trial < 500; trial += 1) {
  const input = {
    hours: String(between(0.5, 16)),
    perHour: String(between(0, 20)),
    length: String(between(0, 120)),
    refocus: String(between(0, 120)),
    days: String(1 + Math.floor(random() * 7))
  };
  const actual = solve(input);
  const expected = model(input);
  for (const key of FIELDS) close(actual[key], expected[key], 'trial ' + trial + ' ' + key, 1e-12);
  close(actual.lostMinutes + actual.effectiveMinutes, actual.workMinutes, 'trial ' + trial + ' day parts');
  assert.ok(actual.effectiveMinutes >= 0 && actual.effectiveMinutes <= actual.workMinutes,
    'trial ' + trial + ' focus stays inside the day');
  assert.ok(actual.efficiencyPct >= 0 && actual.efficiencyPct <= 100, 'trial ' + trial + ' efficiency is a percentage');
  assert.ok(actual.lostPerWeekHours >= 0, 'trial ' + trial + ' weekly loss is non-negative');
  assert.equal(actual.capped, expected.capped, 'trial ' + trial + ' cap flag');
  checked += 1;
}

// ---- More interruptions never leave more focus: monotonic in the rate.
let previous = Infinity;
for (let rate = 0; rate <= 20; rate += 0.5) {
  const data = solve({ hours: '8', perHour: String(rate), length: '5', refocus: '10', days: '5' });
  assert.ok(data.effectiveMinutes <= previous + 1e-9, 'focus is non-increasing at ' + rate + '/h');
  previous = data.effectiveMinutes;
}

// ---- Catalog replay.
let replayed = 0;
const counts = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of record.testCases) {
  counts[testCase.kind] = (counts[testCase.kind] || 0) + 1;
  const expected = testCase.expected;
  if (expected.ok === false) {
    assert.equal(failure(() => solve(testCase.input)), expected.error, testCase.name);
  } else {
    const actual = solve(testCase.input);
    for (const key of FIELDS) {
      const tolerance = 1e-3 + 1e-6 * Math.abs(expected[key]);
      assert.ok(Math.abs(actual[key] - expected[key]) <= tolerance,
        testCase.name + ': ' + key + ' ' + actual[key] + ' vs ' + expected[key]);
    }
    assert.equal(actual.capped, expected.capped, testCase.name + ': cap flag');
  }
  replayed += 1;
}
assert.equal(replayed, record.testCases.length);
assert.ok(counts.golden >= 5 && counts.boundary >= 12 && counts.validation >= 4, JSON.stringify(counts));

// ---- Counts the release ships.
assert.equal(catalog.tools.length, 3158, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2896, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Personal Productivity').length, 83,
  'Personal Productivity count');

// ---- Page contract: controls, labels, live region, layout and offline behaviour.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 8, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing id: ' + id);
for (const id of ['hours', 'perHour', 'length', 'refocus', 'days']) {
  assert.ok(new RegExp('<label[^>]*\\bfor="' + id + '"').test(html), 'control has a label: ' + id);
  assert.ok(new RegExp('id="' + id + '"[^>]*aria-describedby="' + id + '-hint"').test(html),
    'control points at its hint: ' + id);
}
assert.ok(/id="status"[^>]*role="status"[^>]*aria-live="polite"/.test(html), 'the status line is a live region');
assert.ok(/<form id="icc-form" novalidate/.test(html), 'the form validates itself');
assert.ok(/type="submit"/.test(html) && /addEventListener\("submit"/.test(html), 'the form submits by button or Enter');
assert.ok(/addEventListener\("input"/.test(html), 'the fields re-render as they are typed');
assert.ok(/getElementById\("reset"\)/.test(html), 'a reset restores the defaults');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/max-width:520px/.test(html) && /max-width:760px/.test(html), 'the grid collapses on narrow screens');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(/role="status"[^>]*aria-live/.test(html) && /class="status err"|\.status\.err/.test(html),
  'refusals stay in the live region');

assert.equal(record.category, 'Personal Productivity');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.ok(Array.isArray(record.sources), 'sources is an array');
assert.equal(record.sources.length, 0, 'bespoke arithmetic carries no invented citation');
assert.ok(/interruptions per day/i.test(record.method) || /Interruptions per day/i.test(record.method),
  'the method names the per-day count');
assert.ok(/capped/i.test(record.method), 'the method documents the cap');

console.log('interruption cost: ' + checked + ' seeded trials, ' + replayed +
  ' catalog cases, the cap and the page contract pass');
