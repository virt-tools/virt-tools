/* Incident rate: the 200,000-hour base, the DART and days-away subsets, the
   severity rate, the benchmark comparison, a seeded sweep and the catalog replay. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'incident-rate-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* incident-rate-core:start */';
const endMarker = '/* incident-rate-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const I = vm.runInThisContext('(function(){\n' + core + '\nreturn Incident;\n})', { filename: 'incident-core.js' })();
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const round = (value, places) => Math.round(value * Math.pow(10, places)) / Math.pow(10, places);
const close = (actual, expected, label, tolerance = 5e-6) => {
  assert.ok(Number.isFinite(actual), label + ': not finite');
  assert.ok(Math.abs(actual - expected) <= tolerance,
    label + ': expected ' + expected + ', got ' + actual);
};

// ---- Independent oracle. The page multiplies the count by 200,000 and divides by the
// hours; this one derives the rate from the full-time-equivalent headcount instead:
// one FTE is 2,000 hours, the base is 100 FTE, so rate = cases * 100 / FTE.
const oracle = (recordable, dart, dayAway, daysAway, hours, benchmark) => {
  const fte = hours / 2000;
  const rate = (cases) => (fte > 0 ? round(cases * 100 / fte, 2) : 0);
  const trirRaw = fte > 0 ? recordable * 100 / fte : 0;
  let status;
  if (benchmark === null || benchmark === undefined || benchmark === '') {
    status = recordable === 0 ? 'No recordable cases' : 'No benchmark set';
  } else {
    status = trirRaw <= Number(benchmark) + 1e-9 ? 'At or below benchmark' : 'Above benchmark';
  }
  return {
    recordable, dart, dayAway, daysAway,
    hours: round(hours, 2),
    trir: rate(recordable),
    dartRate: rate(dart),
    dayAwayRate: rate(dayAway),
    severityRate: rate(daysAway),
    fte: round(fte, 1),
    casesPerFte: round(recordable / fte, 3),
    hoursPerCase: recordable > 0 ? round(hours / recordable, 1) : 0,
    hasCases: recordable > 0,
    dartShare: recordable > 0 ? round(dart / recordable * 100, 1) : 0,
    daysPerCase: dayAway > 0 ? round(daysAway / dayAway, 1) : 0,
    benchmark: benchmark === null || benchmark === undefined || benchmark === ''
      ? null : round(Number(benchmark), 2),
    status
  };
};

const plan = (values) => I.plan(values);

// ---- The published identities, checked before the sweep.
const base = plan({ recordable: 4, dart: 2, dayAway: 1, daysAway: 7, hours: 200000, benchmark: '' });
assert.equal(base.trir, 4, 'four cases in exactly 200,000 hours is a rate of four');
assert.equal(base.dartRate, 2);
assert.equal(base.dayAwayRate, 1);
assert.equal(base.severityRate, 7);
assert.equal(base.fte, 100);
assert.equal(plan({ recordable: 6, dart: 4, dayAway: 2, daysAway: 20, hours: 240000, benchmark: '' }).trir, 5);
assert.equal(plan({ recordable: 1, dart: 0, dayAway: 0, daysAway: 0, hours: 20000, benchmark: '' }).trir, 10);
assert.equal(plan({ recordable: 0, dart: 0, dayAway: 0, daysAway: 0, hours: 100000, benchmark: '' }).status,
  'No recordable cases');
assert.equal(plan({ recordable: 7, dart: 3, dayAway: 2, daysAway: 10, hours: 240000, benchmark: 5.83 }).status,
  'Above benchmark', 'the benchmark is compared with the unrounded rate');
assert.equal(plan({ recordable: 6, dart: 4, dayAway: 2, daysAway: 20, hours: 240000, benchmark: 5 }).status,
  'At or below benchmark');

// ---- 300 seeded batches against the FTE-derived oracle.
let seed = 0x5eed1a2b;
const random = () => {
  seed ^= seed << 13; seed >>>= 0;
  seed ^= seed >>> 17;
  seed ^= seed << 5; seed >>>= 0;
  return seed / 4294967296;
};
const pick = (max) => Math.floor(random() * (max + 1));
let batches = 0;
for (let n = 0; n < 300; n += 1) {
  const recordable = pick(40);
  const dart = pick(recordable);
  const dayAway = pick(dart);
  const daysAway = dayAway === 0 ? 0 : dayAway + pick(dayAway * 29 + 5);
  const hours = 1000 + pick(2999000);
  const bench = n % 3 === 0 ? null : round(1 + random() * 9, 2);
  const got = plan({ recordable, dart, dayAway, daysAway, hours, benchmark: bench === null ? '' : bench });
  const want = oracle(recordable, dart, dayAway, daysAway, hours, bench);
  for (const key of ['trir', 'dartRate', 'dayAwayRate', 'severityRate', 'fte', 'casesPerFte',
    'hoursPerCase', 'dartShare', 'daysPerCase']) {
    close(got[key], want[key], 'batch ' + n + ' ' + key, 5e-3);
  }
  if (want.benchmark === null) assert.equal(got.benchmark, null, 'batch ' + n + ' benchmark');
  else close(got.benchmark, want.benchmark, 'batch ' + n + ' benchmark', 5e-3);
  assert.equal(got.status, want.status, 'batch ' + n + ' status');
  // The rate must scale back to the count it was built from.
  const backToCases = got.trir * hours / 200000;
  assert.ok(Math.abs(backToCases - recordable) <= 0.005 * hours / 200000 + 1e-9,
    'batch ' + n + ': rate does not scale back to the recordable count');
  batches += 1;
}

// ---- Catalog replay: every field of every case, including the refusals.
let cases = 0;
let replayed = 0;
for (const testCase of record.testCases) {
  cases += 1;
  const run = () => plan(testCase.input);
  if (testCase.kind === 'validation') {
    assert.throws(run, (error) => error.message === testCase.expectedError, testCase.name);
    replayed += 1;
    continue;
  }
  const result = run();
  for (const [fieldName, expected] of Object.entries(testCase.expected)) {
    if (expected === null || typeof expected === 'string' || typeof expected === 'boolean') {
      assert.equal(result[fieldName], expected, testCase.name + ' ' + fieldName);
    } else {
      close(result[fieldName], expected, testCase.name + ' ' + fieldName);
    }
    replayed += 1;
  }
}
assert.ok(cases >= 24, 'the catalog carries at least twenty-four cases');

// ---- Relational refusals the page must keep.
const good = { recordable: 6, dart: 4, dayAway: 2, daysAway: 20, hours: 240000, benchmark: '' };
assert.throws(() => plan({ ...good, dart: 7 }), /DART cases cannot exceed recordable cases/);
assert.throws(() => plan({ ...good, dayAway: 5 }), /Days-away cases cannot exceed DART cases/);
assert.throws(() => plan({ ...good, daysAway: 1 }), /Days away cannot be fewer/);
assert.throws(() => plan({ ...good, hours: 0 }), /Enter the hours worked/);
assert.throws(() => plan({ ...good, recordable: 2.5 }), /whole number/);
assert.throws(() => plan({ ...good, benchmark: 2000 }), /benchmark TRIR between 0.01 and 1000/);

// ---- Page contract: shared assets, labelled controls, defaults in step, no network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 18, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
for (const id of ['recordable', 'dart', 'day-away', 'days', 'hours', 'benchmark']) {
  assert.ok(html.includes('<label for="' + id + '"'), 'control is labelled: ' + id);
  assert.ok(html.includes('aria-describedby="' + id + '-hint"'), 'control has a hint: ' + id);
}
// The first render reads the HTML inputs, so the markup defaults must match the core.
for (const [key, id] of [['recordable', 'recordable'], ['dart', 'dart'], ['dayAway', 'day-away'],
  ['daysAway', 'days'], ['hours', 'hours']]) {
  const match = html.match(new RegExp('<input type="number" id="' + id + '" value="([^"]*)"'));
  assert.ok(match, 'input carries a value: ' + id);
  assert.equal(Number(match[1]), I.DEFAULTS[key], 'markup default matches the core for ' + key);
}
assert.ok(/<input type="number" id="benchmark" value=""/.test(html), 'the benchmark starts blank');
assert.ok(/repeat\(3,minmax\(0,1fr\)\)/.test(html), 'six fields sit in a 3x2 grid at desktop width');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/@media \(max-width:460px\)/.test(html), 'the layout collapses on narrow screens');
assert.ok(/overflow-wrap:anywhere/.test(html), 'long values wrap');
assert.ok(/name="vt:guidance"/.test(html), 'the page carries its own guidance');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import|<link[^>]+href="(?!\/assets\/style\.css)/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(!/\son[a-z]+="/i.test(html), 'no inline event handlers');

console.log('incident rate: ' + batches + ' seeded batches against the FTE-derived oracle, the '
  + '200,000-hour base, the DART and days-away subset refusals and ' + replayed + ' catalog fields across '
  + cases + ' cases replayed; page contract passes');
