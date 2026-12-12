/* Regression checks for the polymeter alignment calculator: every catalog case is
   replayed against the page core, the shared cycle is independently rebuilt by
   searching the sixteenth-note grid for the first elapsed time that both bar
   lengths divide, the bar and second conversions are checked from the raw meter
   and tempo, the 3/4-and-4/4 example from the cited reference is pinned, and the
   page's offline and accessible contract is verified. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'polymeter-alignment-calculator';
const file = path.join(root, 'frontend/tools', slug, 'index.html');
const html = fs.readFileSync(file, 'utf8');
const start = html.indexOf('/* polymeter-core:start */');
const end = html.indexOf('/* polymeter-core:end */');
assert.ok(start > -1 && end > start, 'polymeter core markers missing');
const core = html.slice(start, html.indexOf('*/', end) + 2);
const sandbox = { module: {}, String, Math, RegExp, Number, Error, isFinite, Object };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = PolyCore;', sandbox);
const C = sandbox.module.exports;

const solve = (input) => C.solve(input);
const failure = (input) => {
  try {
    solve(input);
  } catch (error) {
    return error.message;
  }
  return null;
};

const catalog = JSON.parse(
  fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8')
);
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog entry missing');
assert.equal(entry.listed, true);
assert.equal(entry.category, 'Music');
assert.equal(entry.subcategory, 'Estimation & calculation');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.ok(entry.tags.includes('polymeter'));
assert.ok(entry.tags.includes('time-signature'));
assert.ok(entry.tags.includes('least-common-multiple'));
assert.ok(entry.sources.length >= 3, 'three references are expected');
for (const source of entry.sources) {
  assert.ok(/^https?:\/\//.test(source.url), 'source needs an http(s) url');
  assert.ok(source.title.length > 40, 'source needs a descriptive title');
}
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1,
  'the slug may appear exactly once');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Music').length,
  73, 'Music count');
assert.equal(catalog.tools.length, 2905, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2643, 'public tools');

// --- every catalog case, replayed against the page core --------------------
const seen = new Set();
const kinds = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of entry.testCases) {
  assert.ok(!seen.has(testCase.name), 'duplicate case name ' + testCase.name);
  seen.add(testCase.name);
  kinds[testCase.kind] += 1;
  if (testCase.expectedError) {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
  } else {
    const result = solve(testCase.input);
    for (const key of Object.keys(testCase.expected)) {
      assert.deepEqual(result[key], testCase.expected[key], testCase.name + ': ' + key);
    }
  }
}
assert.ok(entry.testCases.length >= 32, 'catalog case count dropped');
assert.ok(kinds.golden >= 10 && kinds.boundary >= 8 && kinds.validation >= 14,
  'case mix drifted');

// --- second route: search the grid for the first shared elapsed time -------
const close = (actual, expected, message, tolerance) => {
  const limit = tolerance === undefined ? 1e-12 : tolerance;
  assert.ok(Math.abs(actual - expected) <= Math.abs(expected) * limit + 1e-12,
    message + ' (got ' + actual + ', want ' + expected + ')');
};

const barLength = (beats, unit) => (Number(beats) * 4) / Number(unit);

function bruteCycle(a, b) {
  // Sixteenth-note grid: the first t (at least one full bar) that both bars divide.
  for (let steps = Math.ceil(a * 16 - 1e-9); steps <= 16 * 1024; steps += 1) {
    const t = steps / 16;
    const barsA = t / a;
    const barsB = t / b;
    if (Math.abs(barsA - Math.round(barsA)) < 1e-9 && Math.abs(barsB - Math.round(barsB)) < 1e-9) {
      return t;
    }
  }
  throw new Error('no cycle found for ' + a + ' and ' + b);
}

for (const testCase of entry.testCases) {
  if (testCase.expectedError) continue;
  const beatsA = Number(testCase.input.beatsA === undefined ? 7 : testCase.input.beatsA);
  const unitA = Number(testCase.input.unitA === undefined ? 8 : testCase.input.unitA);
  const beatsB = Number(testCase.input.beatsB === undefined ? 3 : testCase.input.beatsB);
  const unitB = Number(testCase.input.unitB === undefined ? 4 : testCase.input.unitB);
  const bpm = Number(testCase.input.bpm === undefined ? 120 : testCase.input.bpm);
  const a = barLength(beatsA, unitA);
  const b = barLength(beatsB, unitB);
  const cycle = bruteCycle(a, b);
  const got = solve(testCase.input);
  close(got.barAQuarters, a, testCase.name + ': bar A');
  close(got.barBQuarters, b, testCase.name + ': bar B');
  close(got.cycleQuarters, cycle, testCase.name + ': cycle');
  close(got.barsA, cycle / a, testCase.name + ': bars A');
  close(got.barsB, cycle / b, testCase.name + ': bars B');
  close(got.cycleSeconds, cycle * 60 / bpm, testCase.name + ': cycle seconds');
  close(got.barASeconds, a * 60 / bpm, testCase.name + ': bar A seconds');
  close(got.barBSeconds, b * 60 / bpm, testCase.name + ': bar B seconds');
  close(got.realignPerMinute, 60 / (cycle * 60 / bpm), testCase.name + ': realignments');
  // The cycle is an exact multiple of both bars: whole numbers of each.
  close(got.barsA * a, cycle, testCase.name + ': cycle rebuilt from bars A');
  close(got.barsB * b, cycle, testCase.name + ': cycle rebuilt from bars B');
}

// --- figures written down before the page was trusted ----------------------
// The cited reference states that a 3/4 and a 4/4 metre meet after 12 beats.
const classical = solve({ beatsA: '3', unitA: '4', beatsB: '4', unitB: '4', bpm: '120' });
assert.equal(classical.cycleQuarters, 12);
assert.equal(classical.barsA, 4);
assert.equal(classical.barsB, 3);
assert.equal(classical.cycleSeconds, 6);
assert.equal(classical.headline, '6 s');
assert.equal(classical.caption, '4 bars of 3/4 = 3 bars of 4/4 · 12 quarter notes at 120 BPM');

// 7/8 is 3.5 quarter notes and 3/4 is 3; 21 is their least common multiple.
const base = solve({});
assert.equal(base.cycleQuarters, 21);
assert.equal(base.barAQuarters, 3.5);
assert.equal(base.barASeconds, 1.75);
assert.equal(base.barBSeconds, 1.5);
assert.equal(base.barsA, 6);
assert.equal(base.barsB, 7);
assert.equal(base.headline, '10.5 s');
assert.equal(base.cycleQuartersText, '21');
assert.equal(base.realignText, '5.71');
assert.equal(base.notes.length, 0, 'the default raises no warning');

// 9/8 is 4.5 quarter notes and 12/8 is 6, so the cycle is 18, not 27.
const compound = solve({ beatsA: '9', unitA: '8', beatsB: '12', unitB: '8', bpm: '66' });
assert.equal(compound.cycleQuarters, 18);
assert.equal(compound.barsA, 4);
assert.equal(compound.barsB, 3);
close(compound.cycleSeconds, 18 * 60 / 66, 'compound cycle seconds');
assert.equal(compound.cycleQuartersText, '18');

// Equal bar lengths realign every bar and raise the warning.
const equal = solve({ beatsA: '6', unitA: '8', beatsB: '3', unitB: '4', bpm: '90' });
assert.equal(equal.cycleQuarters, 3);
assert.equal(equal.barsA, 1);
assert.equal(equal.barsB, 1);
assert.equal(equal.notes.length, 1);
assert.ok(/same bar length/.test(equal.notes[0]));

// A 1/16 bar is a quarter of a quarter note; four of them fill a 1/4 bar.
const tiny = solve({ beatsA: '1', unitA: '16', beatsB: '1', unitB: '4', bpm: '400' });
assert.equal(tiny.barAQuarters, 0.25);
assert.equal(tiny.barsA, 4);
assert.equal(tiny.barsB, 1);
assert.equal(tiny.showNumbers, true);
assert.equal(tiny.headline, '0.15 s');

// A long cycle drops the printed bar numbers but keeps the arithmetic.
const long = solve({ beatsA: '31', unitA: '16', beatsB: '32', unitB: '16', bpm: '20' });
assert.equal(long.cycleQuarters, 248);
assert.equal(long.barsA, 32);
assert.equal(long.barsB, 31);
assert.equal(long.showNumbers, false);
close(long.cycleSeconds, 744, 'long cycle seconds');
assert.equal(long.notes.length, 1);
assert.ok(/over two minutes/.test(long.notes[0]));

// --- gcd and lcm helpers --------------------------------------------------
assert.equal(C.gcd(21, 6), 3);
assert.equal(C.lcm(4, 6), 12);
assert.equal(C.lcm(9, 6), 18);
assert.equal(C.number(3.5), '3.5');
assert.equal(C.number(10.5, 3), '10.5');

// --- the page contract ----------------------------------------------------
assert.ok(/role="alert"/.test(html), 'error needs an alert role');
assert.ok(/inputmode="decimal"/.test(html), 'the tempo needs a decimal keyboard');
assert.ok(/inputmode="numeric"/.test(html), 'the meter fields need a numeric keyboard');
assert.ok(html.includes('/assets/app.js'), 'shared app script missing');
assert.ok(html.includes('/assets/theme-init.js'), 'theme init missing');
assert.ok(html.includes('id="results" class="results" aria-label="Polymeter alignment results" hidden'),
  'results must start hidden');
assert.ok(/id="timeline" class="timeline" hidden/.test(html), 'the bar map must start hidden');
assert.deepEqual(html.match(/https?:\/\/[^"'\s)<]+/g) || [], [], 'the page may not name an external URL');
assert.ok(!/(?:src|href)\s*=\s*["']https?:/i.test(html), 'page must not fetch from an external origin');
assert.ok(!/url\(\s*["']?https?:/i.test(html), 'no external stylesheet urls');
assert.ok(!/\son\w+=/i.test(html), 'inline event handlers are blocked by the CSP');
assert.ok(!/\beval\s*\(/.test(html), 'eval is blocked by the CSP');
assert.equal((html.match(/<label for="/g) || []).length, 5, 'every field needs a label');
assert.equal((html.match(/aria-describedby="/g) || []).length, 5, 'every field needs a hint');
assert.equal((html.match(/type="number"/g) || []).length, 3, 'three numeric fields expected');
assert.equal((html.match(/<select\b/g) || []).length, 2, 'two note-value selectors expected');
assert.ok(html.includes('id="reset"'), 'reset button missing');
assert.ok(html.includes('min-height:44px'), 'controls should keep a 44 px target');
for (const match of html.matchAll(/getElementById\("([\w-]+)"\)/g)) {
  assert.ok(html.includes('id="' + match[1] + '"'), 'missing element id: ' + match[1]);
}
for (const [id, value] of [['beats-a', 7], ['beats-b', 3], ['bpm', 120]]) {
  assert.ok(html.includes('id="' + id + '"') && html.includes('value="' + value + '"'),
    'the page should open at its default for ' + id);
}
assert.equal((html.match(/data-a="/g) || []).length, 3, 'three preset meters expected');
assert.equal((html.match(/data-b="/g) || []).length, 3, 'each preset needs a second meter');

console.log('polymeter alignment calculator: ' + entry.testCases.length
  + ' catalog cases, independent sixteenth-grid cycle search, bar and tempo conversions, warnings and page contract pass');
