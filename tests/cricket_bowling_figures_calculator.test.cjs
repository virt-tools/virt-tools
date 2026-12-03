/* Regression checks for the cricket bowling figures core. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(
  path.join(root, 'frontend/tools/cricket-bowling-figures-calculator/index.html'),
  'utf8'
);
const start = html.indexOf('/* cricket-bowling-core:start */');
const end = html.indexOf('/* cricket-bowling-core:end */');
assert.ok(start > -1 && end > start, 'cricket bowling core markers missing');
const core = html.slice(start, end + '/* cricket-bowling-core:end */'.length);

const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = CricketBowlingCore;', sandbox);
const C = sandbox.module.exports;

const near = (actual, expected, label, eps = 1e-12) => {
  assert.ok(Math.abs(actual - expected) <= eps, `${label}: expected ${expected}, got ${actual}`);
};
const base = { overs: '8.4', maidens: 2, runs: 34, wickets: 3 };
const build = (overrides = {}) => C.calculate({ ...base, ...overrides });
const rejects = (overrides, message) => {
  assert.throws(
    () => C.calculate({ ...base, ...overrides }),
    (error) => error.message === message,
    `expected rejection: ${message}`
  );
};

// Independent reference: split the notation itself, count balls, then divide.
function reference(input) {
  const text = String(input.overs).trim();
  const whole = Number(text.split('.')[0]);
  const ballsPart = text.includes('.') ? Number(text.split('.')[1]) : 0;
  const balls = whole * 6 + ballsPart;
  return {
    balls,
    completedOvers: Math.floor(balls / 6),
    leftoverBalls: balls % 6,
    economy: input.runs / (balls / 6),
    average: input.wickets > 0 ? input.runs / input.wickets : null,
    strikeRate: input.wickets > 0 ? balls / input.wickets : null,
    figures: whole + (ballsPart > 0 ? '.' + ballsPart : '') + '-' +
      input.maidens + '-' + input.runs + '-' + input.wickets
  };
}

// The default analysis is 8.4 overs (52 balls), 2 maidens, 34 runs, 3 wickets.
const a = build();
const ref = reference(base);
assert.equal(a.balls, 52);
assert.equal(a.completedOvers, 8);
assert.equal(a.leftoverBalls, 4);
assert.equal(a.figures, '8.4-2-34-3');
near(a.economy, ref.economy, 'default economy');
near(a.economy, 34 * 6 / 52, 'default economy fraction');
near(a.economy, 3.923076923076923, 'default economy decimal');
near(a.average, 34 / 3, 'default average');
near(a.strikeRate, 52 / 3, 'default strike rate');
assert.equal(a.maidens, 2);
assert.equal(a.runs, 34);
assert.equal(a.wickets, 3);

// A decimal in the overs field is balls, not tenths of an over: 8.4 must not
// be treated as 8.4 overs (50.4 balls).
assert.equal(a.balls, 8 * 6 + 4);
assert.notEqual(a.balls, Math.round(8.4 * 6));

// The published economy examples: 31 runs in 10.2 overs is exactly 3.00, and
// 51 runs in 16.1 overs is 3.15 (both pages state this).
const tenTwo = build({ overs: '10.2', maidens: 1, runs: 31, wickets: 1 });
assert.equal(tenTwo.balls, 62);
assert.equal(tenTwo.economy, 3);
assert.equal(tenTwo.average, 31);
assert.equal(tenTwo.strikeRate, 62);
const sixteenOne = build({ overs: '16.1', maidens: 0, runs: 51, wickets: 2 });
assert.equal(sixteenOne.balls, 97);
near(sixteenOne.economy, 3.154639175257732, 'combined economy');
near(sixteenOne.economy, 51 * 6 / 97, 'combined economy fraction');
assert.equal(sixteenOne.average, 25.5);
assert.equal(sixteenOne.strikeRate, 48.5);

// The published average example: 80 balls, 60 runs, 2 wickets is an average of
// 30 and a strike rate of 40.
const eighty = build({ overs: '13.2', maidens: 3, runs: 60, wickets: 2 });
assert.equal(eighty.balls, 80);
assert.equal(eighty.economy, 4.5);
assert.equal(eighty.average, 30);
assert.equal(eighty.strikeRate, 40);

// No wickets: the economy still exists, the average and strike rate do not.
const noneOut = build({ overs: '4', maidens: 0, runs: 20, wickets: 0 });
assert.equal(noneOut.balls, 24);
assert.equal(noneOut.economy, 5);
assert.equal(noneOut.average, null);
assert.equal(noneOut.strikeRate, null);
assert.equal(noneOut.figures, '4-0-20-0');

// Boundaries: one ball, five balls, whole overs, the 100-over maximum.
const oneBall = build({ overs: '0.1', maidens: 0, runs: 6, wickets: 1 });
assert.equal(oneBall.balls, 1);
assert.equal(oneBall.economy, 36);
assert.equal(oneBall.average, 6);
assert.equal(oneBall.strikeRate, 1);
assert.equal(oneBall.completedOvers, 0);
const fiveBalls = build({ overs: '0.5', maidens: 0, runs: 0, wickets: 0 });
assert.equal(fiveBalls.balls, 5);
assert.equal(fiveBalls.economy, 0);
assert.equal(fiveBalls.leftoverBalls, 5);
const wholeOvers = build({ overs: '8', maidens: 1, runs: 20, wickets: 2 });
assert.equal(wholeOvers.balls, 48);
assert.equal(wholeOvers.figures, '8-1-20-2');
assert.equal(wholeOvers.economy, 2.5);
const max = build({ overs: '100', maidens: 0, runs: 1000, wickets: 10 });
assert.equal(max.balls, 600);
assert.equal(max.completedOvers, 100);
assert.equal(max.economy, 10);
assert.equal(max.average, 100);
assert.equal(max.strikeRate, 60);
const maxMinusOne = build({ overs: '99.5', maidens: 0, runs: 999, wickets: 1 });
assert.equal(maxMinusOne.balls, 599);
near(maxMinusOne.economy, 999 * 6 / 599, 'max minus one economy');

// Form strings normalise, including surrounding spaces and a numeric overs value.
const fromForm = C.calculate({ overs: ' 8.4 ', maidens: '2', runs: '34', wickets: '3' });
near(fromForm.economy, a.economy, 'form economy');
assert.equal(fromForm.figures, a.figures);

// Rejections: blanks, notation, ranges and cross-field checks.
rejects({ overs: '' }, 'Overs is required.');
rejects({ overs: '   ' }, 'Overs is required.');
rejects({ overs: '8.6' }, 'Overs must be written as whole overs and 0 to 5 balls, like 8.4.');
rejects({ overs: '8.45' }, 'Overs must be written as whole overs and 0 to 5 balls, like 8.4.');
rejects({ overs: '8.4.1' }, 'Overs must be written as whole overs and 0 to 5 balls, like 8.4.');
rejects({ overs: '-8.4' }, 'Overs must be written as whole overs and 0 to 5 balls, like 8.4.');
rejects({ overs: 'eight' }, 'Overs must be written as whole overs and 0 to 5 balls, like 8.4.');
rejects({ overs: '0.0' }, 'Overs must be at least 0.1, one ball.');
rejects({ overs: '0' }, 'Overs must be at least 0.1, one ball.');
rejects({ overs: '100.1' }, 'Overs cannot be more than 100.');
rejects({ overs: '101' }, 'Overs cannot be more than 100.');
rejects({ maidens: '' }, 'Maidens is required.');
rejects({ maidens: '-1' }, 'Maidens must be a whole number from 0 to 600.');
rejects({ maidens: '2.5' }, 'Maidens must be a whole number from 0 to 600.');
rejects({ maidens: '9' }, 'Maidens cannot exceed the completed overs.');
rejects({ maidens: '9', overs: '8' }, 'Maidens cannot exceed the completed overs.');
rejects({ runs: '' }, 'Runs conceded is required.');
rejects({ runs: '1001' }, 'Runs conceded must be a whole number from 0 to 1000.');
rejects({ runs: '-5' }, 'Runs conceded must be a whole number from 0 to 1000.');
rejects({ runs: '3.4' }, 'Runs conceded must be a whole number from 0 to 1000.');
rejects({ wickets: '11' }, 'Wickets must be a whole number from 0 to 10.');
rejects({ wickets: '-1' }, 'Wickets must be a whole number from 0 to 10.');
rejects({ wickets: 'x' }, 'Wickets must be a whole number from 0 to 10.');

// A maiden may use every completed over, but not a partial over.
const allMaidens = build({ overs: '8.4', maidens: 8, runs: 0, wickets: 0 });
assert.equal(allMaidens.maidens, 8);
assert.equal(allMaidens.economy, 0);

// A deterministic sweep against the independent reference model. Every
// analysis here is internally consistent, so the core must accept it.
let seed = 20261203;
const rnd = (n) => {
  seed = (seed * 48271) % 2147483647;
  return seed % n;
};
for (let i = 0; i < 400; i += 1) {
  const whole = rnd(101);
  const part = rnd(6);
  const balls = whole * 6 + part;
  if (balls < 1 || balls > C.MAX_OVERS * 6) continue;
  const wickets = rnd(11);
  const line = {
    overs: whole + (part > 0 ? '.' + part : ''),
    maidens: rnd(Math.floor(balls / 6) + 1),
    runs: rnd(1001),
    wickets
  };
  const got = C.calculate(line);
  const want = reference(line);
  assert.equal(got.balls, want.balls, `sweep ${i} balls`);
  assert.equal(got.completedOvers, want.completedOvers, `sweep ${i} completed overs`);
  assert.equal(got.leftoverBalls, want.leftoverBalls, `sweep ${i} leftover balls`);
  assert.equal(got.figures, want.figures, `sweep ${i} figures`);
  near(got.economy, want.economy, `sweep ${i} economy`, 1e-9);
  if (wickets > 0) {
    near(got.average, want.average, `sweep ${i} average`, 1e-12);
    near(got.strikeRate, want.strikeRate, `sweep ${i} strike rate`, 1e-12);
  } else {
    assert.equal(got.average, null, `sweep ${i} average undefined`);
    assert.equal(got.strikeRate, null, `sweep ${i} strike rate undefined`);
  }
  assert.ok(got.economy >= 0, `sweep ${i} economy is non-negative`);
  assert.ok(got.leftoverBalls >= 0 && got.leftoverBalls < 6, `sweep ${i} leftover range`);
}

// The catalog record must describe this page and its cases must hold.
const catalog = JSON.parse(
  fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8')
);
const records = catalog.tools.filter((tool) => tool.slug === 'cricket-bowling-figures-calculator');
assert.equal(records.length, 1, 'catalog must contain exactly one cricket bowling record');
const record = records[0];
assert.equal(record.name, 'Cricket Bowling Figures Calculator');
assert.equal(record.category, 'Sports & Outdoors');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.aliases.includes('Cricket Economy Rate Calculator'), 'catalog aliases must include the economy spelling');
assert.ok(record.sources.length >= 2, 'catalog must carry the published sources');
assert.equal(record.testCases.length, 20, 'catalog must carry twenty checks');

for (const test of record.testCases) {
  if (test.kind === 'validation') {
    assert.throws(
      () => C.calculate(test.input),
      (error) => error.message === test.expected.error,
      `catalog validation case: ${test.name}`
    );
    continue;
  }
  assert.ok(test.kind === 'golden' || test.kind === 'boundary', `catalog case kind: ${test.name}`);
  const got = C.calculate(test.input);
  for (const [key, expected] of Object.entries(test.expected)) {
    if (expected === null) {
      assert.equal(got[key], null, `catalog case ${test.name} ${key}`);
    } else if (typeof expected === 'number') {
      near(got[key], expected, `catalog case ${test.name} ${key}`, 1e-9);
    } else {
      assert.equal(got[key], expected, `catalog case ${test.name} ${key}`);
    }
  }
}

assert.equal(C.MAX_OVERS, 100, 'maximum overs is exposed');
assert.equal(C.MAX_WICKETS, 10, 'maximum wickets is exposed');

console.log('cricket bowling figures calculator: all assertions passed');
