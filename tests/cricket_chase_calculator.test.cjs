/* Regression checks for the cricket chase calculator core. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'frontend/tools/cricket-chase-calculator/index.html'), 'utf8');
const startMarker = '/* cricket-chase-core:start */';
const endMarker = '/* cricket-chase-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'Cricket chase core markers missing');
const sandbox = {module: {}};
vm.createContext(sandbox);
vm.runInContext(html.slice(start, end + endMarker.length) + '\nmodule.exports = CricketChaseCore;', sandbox);
const C = sandbox.module.exports;
const close = (actual, expected, label) => assert.ok(Math.abs(actual - expected) <= Math.max(1e-12, Math.abs(expected) * 1e-11), `${label || 'value'}: ${actual} != ${expected}`);
const failure = (fn) => { try { fn(); } catch (error) { return error.message; } return null; };

// ---- The documented default chase: 165 to win, 82 for 4 at 12.4 of 20.
const standard = C.solve({});
assert.equal(standard.target, 165);
assert.equal(standard.scored, 82);
assert.equal(standard.ballsBowled, 76);
assert.equal(standard.quotaBalls, 120);
assert.equal(standard.ballsRemaining, 44);
assert.equal(standard.reached, false);
assert.equal(standard.runsRequired, 83);
close(standard.requiredRate, 83 * 6 / 44, 'required rate');
close(standard.currentRate, 82 * 6 / 76, 'current rate');
close(standard.gap, 83 * 6 / 44 - 82 * 6 / 76, 'run-rate gap');
close(standard.projectedTotal, 82 * 120 / 76, 'projected total');
close(standard.ballsPerRun, 44 / 83, 'balls per run');
assert.equal(standard.maxAvailable, 264);
assert.equal(standard.impossible, false);
assert.equal(C.formatRate(standard.requiredRate), '11.32');
assert.equal(C.formatRate(standard.currentRate), '6.47');
assert.equal(C.formatOvers(76), '12.4');
assert.equal(C.formatOvers(120), '20');
assert.equal(C.formatOvers(1), '0.1');
assert.equal(C.formatRate(null), '-');

// ---- States that have no rate to report.
const done = C.solve({target: '150', scored: '151', overs: '18', quota: '20'});
assert.equal(done.reached, true);
assert.equal(done.surplus, 1);
assert.equal(done.runsRequired, 0);
assert.equal(done.requiredRate, null);
assert.equal(done.gap, null);
assert.equal(done.ballsPerRun, null);
close(done.currentRate, 151 * 6 / 108);

const expired = C.solve({target: '200', scored: '150', overs: '50', quota: '50'});
assert.equal(expired.ballsRemaining, 0);
assert.equal(expired.requiredRate, null);
assert.equal(expired.ballsPerRun, null);
assert.equal(expired.impossible, true);
assert.equal(expired.maxAvailable, 0);

const fresh = C.solve({target: '200', scored: '0', overs: '0', quota: '50'});
assert.equal(fresh.ballsBowled, 0);
assert.equal(fresh.currentRate, null);
assert.equal(fresh.gap, null);
assert.equal(fresh.projectedTotal, null);
close(fresh.requiredRate, 4);
close(fresh.ballsPerRun, 1.5);

// ---- Validation refuses every malformed field by name.
assert.match(failure(() => C.solve({target: ''})), /^Target must be a whole number from 1 to 1000\.$/);
assert.match(failure(() => C.solve({scored: '82.5'})), /^Runs scored/);
assert.match(failure(() => C.solve({scored: '-1'})), /^Runs scored/);
assert.match(failure(() => C.solve({scored: ' 1e2'})), /^Runs scored/);
assert.match(failure(() => C.solve({overs: '12.6'})), /^Overs bowled must be written/);
assert.match(failure(() => C.solve({overs: ''})), /^Overs bowled must be written/);
assert.match(failure(() => C.solve({overs: '12.1', quota: '12'})), /^Overs bowled cannot exceed the scheduled quota of 12 overs\.$/);
assert.match(failure(() => C.solve({quota: '0'})), /^Overs per innings/);
assert.match(failure(() => C.solve({quota: '20.5'})), /^Overs per innings/);
assert.match(failure(() => C.solve({target: '0'})), /^Target/);
assert.equal(C.readOvers('20', 20), 120, 'the full quota in overs alone is accepted');
assert.equal(C.readOvers('20.0', 20), 120, 'a zero ball over the quota is accepted');
assert.equal(C.readWhole(' 007 ', {min: 1, max: 1000, message: 'x'}), 7);

// ---- Independent enumeration: derive every figure from the ball counts alone.
let enumerated = 0;
for (const quota of [1, 20, 50]) {
  const quotaBalls = quota * 6;
  const ballCounts = new Set([0, 1, 5, 6, quotaBalls - 1, quotaBalls]);
  for (let b = 0; b <= quotaBalls; b += 7) ballCounts.add(b);
  for (const bowled of [...ballCounts].sort((x, y) => x - y)) {
    if (bowled < 0 || bowled > quotaBalls) continue;
    const oversText = C.formatOvers(bowled);
    for (const [target, scored] of [[1, 0], [165, 82], [300, 250], [1000, 999]]) {
      const result = C.solve({target: String(target), scored: String(scored), overs: oversText, quota: String(quota)});
      const left = quotaBalls - bowled;
      const reached = scored >= target;
      const need = reached ? 0 : target - scored;
      assert.equal(result.ballsBowled, bowled);
      assert.equal(result.ballsRemaining, left);
      assert.equal(result.quotaBalls, quotaBalls);
      assert.equal(result.reached, reached);
      assert.equal(result.runsRequired, need);
      assert.equal(result.maxAvailable, left * 6);
      assert.equal(result.impossible, !reached && need > left * 6);
      if (!reached && left > 0) {
        close(result.requiredRate, need * 6 / left, `required rate ${quota}/${bowled}`);
        close(result.ballsPerRun, left / need);
      } else {
        assert.equal(result.requiredRate, null);
        assert.equal(result.ballsPerRun, null);
      }
      if (bowled > 0) {
        close(result.currentRate, scored * 6 / bowled, 'current rate');
        close(result.projectedTotal, scored * quotaBalls / bowled, 'projected total');
        if (result.requiredRate !== null) close(result.gap, result.requiredRate - result.currentRate, 'gap');
        else assert.equal(result.gap, null);
      } else {
        assert.equal(result.currentRate, null);
        assert.equal(result.projectedTotal, null);
        assert.equal(result.gap, null);
      }
      enumerated += 1;
    }
  }
}
assert.ok(enumerated >= 250, `enumerated ${enumerated} configurations`);

// ---- Properties: the required rate falls as balls remain, and never goes negative.
let previous = Infinity;
for (let left = 1; left <= 120; left += 1) {
  const bowled = 120 - left;
  const result = C.solve({target: '180', scored: '60', overs: C.formatOvers(bowled), quota: '20'});
  assert.ok(result.requiredRate > 0);
  assert.ok(result.requiredRate <= previous + 1e-12, 'required rate must not rise as balls remain');
  assert.equal(result.maxAvailable, left * 6);
  previous = result.requiredRate;
}

// ---- Replay every canonical catalog case.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const records = catalog.tools.filter((tool) => tool.slug === 'cricket-chase-calculator');
assert.equal(records.length, 1, 'catalog must contain exactly one cricket chase calculator');
const record = records[0];
assert.equal(record.name, 'Cricket Chase Calculator');
assert.equal(record.category, 'Sports & Outdoors');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.deepEqual(record.sources, [], 'bespoke arithmetic carries no citation');
assert.ok(record.aliases.includes('Required Run Rate Calculator'));
assert.ok(record.testCases.length >= 24, 'catalog carries golden, boundary and validation checks');
const counts = {};
for (const testCase of record.testCases) {
  counts[testCase.kind] = (counts[testCase.kind] || 0) + 1;
  const expected = testCase.expected;
  if (expected.ok === false) {
    assert.equal(failure(() => C.solve(testCase.input)), expected.error, testCase.name);
    continue;
  }
  const actual = C.solve(testCase.input);
  for (const [key, value] of Object.entries(expected)) {
    if (key === 'ok') continue;
    if (value === null) {
      assert.equal(actual[key], null, `${testCase.name}: ${key}`);
      continue;
    }
    if (typeof value === 'boolean') {
      assert.equal(actual[key], value, `${testCase.name}: ${key}`);
      continue;
    }
    assert.ok(Math.abs(actual[key] - value) <= 1e-3 + 1e-6 * Math.abs(value), `${testCase.name}: ${key} ${actual[key]} vs ${value}`);
  }
}
assert.ok(counts.golden >= 5 && counts.boundary >= 12 && counts.validation >= 8, JSON.stringify(counts));

// ---- Nothing else in the catalog shares this identity.
const normalise = (value) => value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const mine = new Set([normalise(record.slug), normalise(record.name), ...record.aliases.map(normalise)]);
for (const other of catalog.tools) {
  if (other.slug === record.slug) continue;
  const theirs = [normalise(other.slug), normalise(other.name), ...other.aliases.map(normalise)];
  for (const name of theirs) assert.ok(!mine.has(name), `duplicate identity: ${name}`);
}

// ---- Counts the release ships.
assert.equal(catalog.tools.length, 3103, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2841, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Sports & Outdoors').length, 81,
  'Sports & Outdoors count');

// ---- Page contract: labels, live region, layout and offline behaviour.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 8, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing id: ' + id);
for (const id of ['target', 'scored', 'overs', 'quota']) {
  assert.ok(new RegExp('<label[^>]*\\bfor="' + id + '"').test(html), 'control has a label: ' + id);
  assert.ok(new RegExp('id="' + id + '"[^>]*aria-describedby="' + id + '-hint"').test(html),
    'control points at its hint: ' + id);
}
assert.ok(/id="status"[^>]*role="status"[^>]*aria-live="polite"/.test(html), 'the status line is a live region');
assert.ok(/<title>[^<]+<\/title>/.test(html), 'the page has a title');
assert.ok(/name="description" content="[^"]{80,}"/.test(html), 'the page has a description');
assert.ok(/@media\(max-width:560px\)/.test(html), 'the grid collapses on narrow screens');
assert.ok(/min-height:44px/.test(html), 'controls keep a 44 px target');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page stays ASCII');
assert.ok(!/https?:\/\//.test(html.replace(/<script src="\/assets\/[a-z-]+\.js"><\/script>/g, '')),
  'the page fetches nothing');
assert.ok(!/localStorage|sessionStorage|document\.cookie|fetch\(|XMLHttpRequest/.test(html),
  'the page stores and sends nothing');

console.log(`cricket-chase-calculator: all checks passed (${record.testCases.length} catalog cases and ${enumerated} independently checked configurations)`);
