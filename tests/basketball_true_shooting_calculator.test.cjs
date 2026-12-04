/* Regression checks for the basketball true shooting calculator: every catalog
   case is replayed against the page core, true shooting percentage, points per
   shot and the shooting percentages are recomputed from the raw counts by a
   second route, the hand-worked lines are pinned, monotonic behaviour is
   asserted, and the page's offline and accessible contract is checked. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'basketball-true-shooting-calculator';
const file = path.join(root, 'frontend/tools', slug, 'index.html');
const html = fs.readFileSync(file, 'utf8');
const start = html.indexOf('/* shooting-core:start */');
const end = html.indexOf('/* shooting-core:end */');
assert.ok(start > -1 && end > start, 'shooting core markers missing');
const core = html.slice(start, html.indexOf('*/', end) + 2);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = ShootingCore;', sandbox);
const S = sandbox.module.exports;

const design = (input) => S.design(input);
const failure = (input) => {
  try {
    design(input);
  } catch (error) {
    return error.message;
  }
  return null;
};

function base(overrides) {
  return Object.assign(
    { fgm: '10', fga: '18', tpm: '3', ftm: '6', fta: '7' },
    overrides || {}
  );
}

const catalog = JSON.parse(
  fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8')
);
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog entry missing');
assert.equal(entry.listed, true);
assert.equal(entry.category, 'Sports & Outdoors');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.ok(entry.tags.includes('basketball'));
assert.ok(entry.tags.includes('true-shooting'));
assert.ok(entry.sources.length >= 1, 'a published formula needs a source');
assert.ok(/^https:\/\//.test(entry.sources[0].url), 'source needs an https url');

// --- every catalog case, replayed against the page core --------------------
const seen = new Set();
for (const testCase of entry.testCases) {
  assert.ok(!seen.has(testCase.name), 'duplicate case name ' + testCase.name);
  seen.add(testCase.name);
  if (testCase.expectedError) {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
  } else {
    const result = design(testCase.input);
    for (const key of Object.keys(testCase.expected)) {
      assert.deepEqual(result[key], testCase.expected[key],
        testCase.name + ': ' + key);
    }
  }
}
assert.ok(entry.testCases.length >= 23, 'catalog case count dropped');

// --- second route: recompute from the raw counts, never reading a value the
// page returned. -----------------------------------------------------------
function strictlyWhole(raw) {
  const text = String(raw).trim();
  if (!/^\d{1,3}$/.test(text)) return null;
  return Number(text);
}

function independent(input) {
  const fgm = strictlyWhole(input.fgm);
  const fga = strictlyWhole(input.fga);
  const tpm = strictlyWhole(input.tpm);
  const ftm = strictlyWhole(input.ftm);
  const fta = strictlyWhole(input.fta);
  if ([fgm, fga, tpm, ftm, fta].some(function (value) { return value === null; })) {
    return null;
  }
  if (fgm > fga || tpm > fgm || ftm > fta || fga < 1) return null;
  const points = 2 * (fgm - tpm) + 3 * tpm + ftm;
  const attempts = fga + 0.44 * fta;
  return {
    fgm,
    fga,
    points,
    attempts,
    tsPct: (100 * points) / (2 * attempts),
    pps: points / fga,
    fgPct: (100 * fgm) / fga,
    ftPct: fta === 0 ? null : (100 * ftm) / fta,
  };
}

for (const testCase of entry.testCases) {
  if (testCase.expectedError) continue;
  const expected = independent(testCase.input);
  assert.ok(expected, 'independent route rejected ' + testCase.name);
  const result = design(testCase.input);
  assert.equal(result.points, expected.points, testCase.name + ': points');
  assert.equal(result.fgm, expected.fgm, testCase.name + ': makes');
  assert.equal(result.fga, expected.fga, testCase.name + ': attempts');
  assert.ok(Math.abs(expected.tsPct - result.tsPct) <= 0.051, testCase.name + ': ts%');
  assert.ok(Math.abs(expected.pps - result.pps) <= 0.00051, testCase.name + ': pps');
  assert.ok(Math.abs(expected.fgPct - result.fgPct) <= 0.051, testCase.name + ': fg%');
  if (expected.ftPct === null) {
    assert.equal(result.ftPct, null, testCase.name + ': ft% should be unavailable');
  } else {
    assert.ok(Math.abs(expected.ftPct - result.ftPct) <= 0.051, testCase.name + ': ft%');
  }
}

// --- hand-worked examples, written down before the code was trusted --------
const line = design(base());
assert.equal(line.twoMakes, 7);            // 10 makes - 3 threes
assert.equal(line.twoPoints, 14);          // 7 x 2
assert.equal(line.threePoints, 9);         // 3 x 3
assert.equal(line.freeThrowPoints, 6);
assert.equal(line.points, 29);
assert.equal(line.attempts, 21.08);        // 18 + 0.44 x 7
assert.equal(line.tsPct, 68.8);            // 2900 / 42.16
assert.equal(line.pps, 1.611);             // 29 / 18
assert.equal(line.fgPct, 55.6);            // 1000 / 18
assert.equal(line.ftPct, 85.7);            // 600 / 7

const freeThrows = design(base({ fgm: '5', fga: '12', tpm: '1', ftm: '12', fta: '14' }));
assert.equal(freeThrows.points, 23);       // 8 + 3 + 12
assert.equal(freeThrows.attempts, 18.16);  // 12 + 6.16
assert.equal(freeThrows.tsPct, 63.3);
assert.equal(freeThrows.pps, 1.917);

// True shooting can pass 100 percent when every attempt is a three or a free throw.
const perfect = design(base({ fgm: '2', fga: '2', tpm: '1', ftm: '2', fta: '2' }));
assert.equal(perfect.points, 7);           // 2 + 3 + 2
assert.equal(perfect.tsPct, 121.5);        // 700 / 5.76
assert.equal(perfect.pps, 3.5);

// No free throws leaves the free-throw percentage unavailable, not zero.
const noLine = design(base({ fgm: '8', fga: '15', tpm: '4', ftm: '0', fta: '0' }));
assert.equal(noLine.ftPct, null);
assert.equal(noLine.tsPct, 66.7);          // 2000 / 30

// Monotonicity: one more make raises true shooting and points per shot; one
// more miss lowers field-goal percentage and points per shot.
const anchor = design(base({ fgm: '6', fga: '14', tpm: '2', ftm: '3', fta: '10' }));
for (const delta of [1, 2]) {
  const extraMake = design(base({ fgm: String(6 + delta), fga: '14', tpm: '2', ftm: '3', fta: '10' }));
  const extraMiss = design(base({ fgm: '6', fga: String(14 + delta), tpm: '2', ftm: '3', fta: '10' }));
  const extraFreeThrow = design(base({ fgm: '6', fga: '14', tpm: '2', ftm: String(3 + delta), fta: '10' }));
  assert.ok(extraMake.tsPct > anchor.tsPct, 'a make must raise true shooting');
  assert.ok(extraMake.pps > anchor.pps, 'a make must raise points per shot');
  assert.ok(extraMiss.fgPct < anchor.fgPct, 'a miss must lower field-goal percentage');
  assert.ok(extraMiss.pps < anchor.pps, 'a miss must lower points per shot');
  assert.ok(extraFreeThrow.tsPct > anchor.tsPct, 'a free throw must raise true shooting');
}

// --- validation and input handling ----------------------------------------
const message = (overrides) => failure(base(overrides));
assert.equal(message({ fgm: '19' }), 'Made field goals cannot exceed field goal attempts.');
assert.equal(message({ tpm: '11' }), 'Made three-pointers cannot exceed made field goals.');
assert.equal(message({ ftm: '8' }), 'Made free throws cannot exceed free throw attempts.');
assert.equal(message({ fgm: '' }), 'Made field goals must be a whole number from 0 to 150.');
assert.equal(message({ fgm: '151' }), 'Made field goals must be a whole number from 0 to 150.');
assert.equal(message({ fga: '0' }), 'Field goal attempts must be a whole number from 1 to 200.');
assert.equal(message({ fga: '201' }), 'Field goal attempts must be a whole number from 1 to 200.');
assert.equal(message({ tpm: '1.5' }), 'Made three-pointers must be a whole number from 0 to 150.');
assert.equal(message({ tpm: '1e1' }), 'Made three-pointers must be a whole number from 0 to 150.');
assert.equal(message({ fta: '-1' }), 'Free throw attempts must be a whole number from 0 to 200.');
assert.equal(message({ fta: null }), 'Free throw attempts must be a whole number from 0 to 200.');
// Leading zeros and surrounding whitespace are accepted and normalised.
assert.equal(design(base({ fgm: '010', fga: '018', tpm: '003', ftm: '006', fta: '007' })).tsPct, 68.8);
assert.equal(design(base({ fgm: ' 10 ', fga: ' 18 ', tpm: ' 3 ', ftm: ' 6 ', fta: ' 7 ' })).points, 29);

// --- page contract --------------------------------------------------------
assert.ok(html.includes('<form id="shooting-form"'), 'form missing');
assert.ok(html.includes('novalidate'), 'form should validate in script');
assert.ok(/aria-live="polite"/.test(html), 'results need a live region');
assert.ok(/role="alert"/.test(html), 'error needs an alert role');
assert.ok(/inputmode="numeric"/.test(html), 'numeric inputs need a numeric keyboard');
assert.ok(html.includes('/assets/app.js'), 'shared app script missing');
assert.ok(html.includes('/assets/theme-init.js'), 'theme init missing');
assert.ok(!/https?:\/\//.test(html), 'page must not reference external origins');
assert.ok(!/\son\w+=/i.test(html), 'inline event handlers are blocked by the CSP');
assert.ok(!/\beval\s*\(/.test(html), 'eval is blocked by the CSP');
assert.equal((html.match(/<label for="/g) || []).length, 5, 'every field needs a label');
assert.equal((html.match(/aria-describedby="/g) || []).length, 5, 'every field needs a hint');

console.log('basketball true shooting calculator: ' + entry.testCases.length
  + ' catalog cases, second-route recomputation, hand checks and page contract pass');
