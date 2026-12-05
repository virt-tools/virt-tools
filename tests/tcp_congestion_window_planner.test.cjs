/* Regression checks for the TCP Congestion Window Planner: catalog cases, an
   independent per-ACK implementation over random inputs, trajectory invariants
   and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'tcp-congestion-window-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* tcp-cwnd-core:start */');
const end = html.indexOf('/* tcp-cwnd-core:end */');
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + '/* tcp-cwnd-core:end */'.length);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = TCPCwndCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.listed, true, 'the new tool is listed');
assert.equal(record.category, 'Networking', 'filed under Networking');
assert.equal(record.subcategory, 'Planning', 'planning subcategory');
assert.equal(record.risk, 'low', 'low risk');
assert.equal(record.maturity, 'draft', 'draft maturity');
assert.equal(record.reviewedAt, null, 'not yet reviewed');
assert.ok(Array.isArray(record.sources) && record.sources.length === 3, 'three sources recorded');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 40, 'source title is specific');
}

const run = (input) => C.plan(input);
const failure = (input) => {
  try {
    C.plan(input);
  } catch (error) {
    return error.message;
  }
  return null;
};

const kinds = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of record.testCases) {
  kinds[testCase.kind] = (kinds[testCase.kind] || 0) + 1;
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, `${testCase.name}: exact refusal`);
    continue;
  }
  const result = run(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    assert.deepEqual(result[key], expected, `${testCase.name}: ${key}`);
  }
  assert.equal(result.statusLabel, C.LABELS[result.verdict], `${testCase.name}: label`);
  assert.ok(result.warnings.every((warning) => typeof warning === 'string' && warning.length > 20), `${testCase.name}: clean warnings`);
}
assert.equal(kinds.golden, 8, 'eight golden cases');
assert.equal(kinds.boundary, 8, 'eight boundary cases');
assert.equal(kinds.validation, 18, 'eighteen validation cases');
assert.equal(record.testCases.length, 34, 'thirty-four catalog cases');

// ---- Independent implementation: bytes, one ACK at a time, byte credit for CA. ----
function reference(input) {
  const mss = Number(input.mss ?? 1460);
  const iw = Number(input.initialCwnd ?? 10);
  const initialThreshold = Number(input.ssthresh ?? 40);
  const rtt = Number(input.rttMs ?? 40);
  const rounds = Number(input.rounds ?? 12);
  const lossRound = Number(input.lossRound ?? 0);
  const lossType = input.lossType ?? 'fast';

  let cwnd = iw * mss;
  let threshold = initialThreshold * mss;
  const rows = [];
  let sent = 0;
  let peak = 0;
  let reached = null;
  let preLoss = null;
  let lossThreshold = null;
  let lossWindow = null;

  for (let r = 1; r <= rounds; r++) {
    if (reached === null && cwnd >= initialThreshold * mss && (lossRound === 0 || r <= lossRound)) reached = r - 1;
    const phase = cwnd < threshold ? 'slow-start' : 'congestion-avoidance';
    peak = Math.max(peak, cwnd);
    rows.push({ round: r, phase, segments: cwnd / mss, bytes: cwnd, time: (r - 1) * rtt, loss: false });
    sent += cwnd;

    if (lossRound > 0 && r === lossRound) {
      preLoss = cwnd;
      lossThreshold = Math.max(Math.floor(cwnd / mss / 2), 2) * mss;
      lossWindow = lossType === 'fast' ? lossThreshold : mss;
      rows[rows.length - 1].loss = true;
      threshold = lossThreshold;
      cwnd = lossWindow;
      continue;
    }

    const acks = cwnd / mss;
    if (cwnd < threshold) {
      for (let a = 0; a < acks; a++) {
        cwnd = Math.min(cwnd + mss, threshold);
        if (cwnd >= threshold) break;
      }
    } else {
      let credit = 0;
      for (let a = 0; a < acks; a++) {
        credit += mss;
        if (credit >= cwnd) {
          credit -= cwnd;
          cwnd += mss;
        }
      }
    }
  }

  let recovery = null;
  if (preLoss !== null) {
    for (const row of rows) {
      if (row.round > lossRound && row.segments * mss >= preLoss) {
        recovery = row.round - lossRound;
        break;
      }
    }
  }

  let verdict;
  if (preLoss !== null && reached === null) verdict = 'loss-first';
  else if (reached === 0) verdict = 'above';
  else if (reached !== null) verdict = 'reached';
  else verdict = 'short';

  return {
    peakCwnd: peak / mss,
    endCwnd: cwnd / mss,
    totalBytes: sent,
    reachedRounds: reached,
    msToSsthresh: reached === null ? null : reached * rtt,
    verdict,
    lossApplied: preLoss !== null,
    lossSsthresh: lossThreshold === null ? null : lossThreshold / mss,
    lossCwnd: lossWindow === null ? null : lossWindow / mss,
    recoveryRounds: recovery,
    recoveryMs: recovery === null ? null : recovery * rtt,
    slowStartRounds: rows.filter((row) => row.phase === 'slow-start').length,
    congestionAvoidanceRounds: rows.filter((row) => row.phase === 'congestion-avoidance').length
  };
}

let seed = 20261205;
const random = () => {
  seed = (seed * 48271) % 2147483647;
  return seed / 2147483647;
};
const randomInt = (min, max) => min + Math.floor(random() * (max - min + 1));
const MSS = [536, 576, 1200, 1460, 2190, 8960, 9000];

let randomCases = 0;
for (let round = 0; round < 300; round++) {
  const rounds = randomInt(1, 40);
  const input = {
    mss: String(MSS[randomInt(0, MSS.length - 1)]),
    initialCwnd: String(randomInt(1, 100)),
    ssthresh: String(randomInt(2, 300)),
    rttMs: String(randomInt(1, 10000)),
    rounds: String(rounds),
    lossRound: random() < 0.35 ? '0' : String(randomInt(1, rounds)),
    lossType: random() < 0.5 ? 'fast' : 'timeout'
  };
  const actual = run(input);
  const expected = reference(input);
  for (const [key, value] of Object.entries(expected)) {
    assert.deepEqual(actual[key], value, `${JSON.stringify(input)}: ${key}`);
  }
  assert.equal(actual.mss, Number(input.mss), `${JSON.stringify(input)}: MSS echo`);
  assert.equal(actual.rounds, Number(input.rounds), `${JSON.stringify(input)}: rounds echo`);
  assert.equal(actual.statusLabel, C.LABELS[expected.verdict], `${JSON.stringify(input)}: label`);
  assert.equal(actual.rows.length, Number(input.rounds), `${JSON.stringify(input)}: one row per round trip`);

  let total = 0;
  let peak = 0;
  actual.rows.forEach((row, index) => {
    assert.equal(row.round, index + 1, `${JSON.stringify(input)}: row order`);
    assert.equal(row.dataBytes, row.cwndSegments * actual.mss, `${JSON.stringify(input)}: round data`);
    assert.equal(row.timeMs, index * actual.rttMs, `${JSON.stringify(input)}: round time`);
    total += row.dataBytes;
    assert.equal(row.cumulativeBytes, total, `${JSON.stringify(input)}: cumulative data`);
    peak = Math.max(peak, row.cwndSegments);
    if (index < actual.rows.length - 1 && !row.loss) {
      assert.ok(actual.rows[index + 1].cwndSegments >= row.cwndSegments, `${JSON.stringify(input)}: cwnd only shrinks at a loss`);
    }
    if (row.loss) {
      assert.equal(row.cwndSegments, actual.preLossCwnd, `${JSON.stringify(input)}: loss row window`);
      assert.equal(actual.lossSsthresh, Math.max(Math.floor(row.cwndSegments / 2), 2), `${JSON.stringify(input)}: halved threshold`);
      const expectedWindow = actual.lossType === 'fast' ? actual.lossSsthresh : 1;
      assert.equal(actual.lossCwnd, expectedWindow, `${JSON.stringify(input)}: window after loss`);
      if (index + 1 < actual.rows.length) {
        assert.equal(actual.rows[index + 1].cwndSegments, actual.lossCwnd, `${JSON.stringify(input)}: next round uses the loss window`);
      }
    }
  });
  assert.equal(actual.totalBytes, total, `${JSON.stringify(input)}: total equals the rows`);
  assert.equal(actual.peakCwnd, peak, `${JSON.stringify(input)}: peak equals the rows`);
  assert.equal(actual.slowStartRounds + actual.congestionAvoidanceRounds, actual.rounds, `${JSON.stringify(input)}: phase counts`);
  randomCases++;
}
assert.equal(randomCases, 300);

// ---- Properties: defaults, echoes, thresholds and recovery ----
assert.deepEqual(run({}), run({ mss: 1460, initialCwnd: 10, ssthresh: 40, rttMs: 40, rounds: 12, lossRound: 0, lossType: 'fast' }), 'empty input takes the documented defaults');
assert.deepEqual(
  run({ mss: 1460, initialCwnd: 10, ssthresh: 40, rttMs: 40, rounds: 12, lossRound: 3, lossType: 'fast' }),
  run({ mss: '1460', initialCwnd: '10', ssthresh: '40', rttMs: '40', rounds: '12', lossRound: '3', lossType: 'fast' }),
  'integer numbers equal their strings'
);
assert.equal(failure({ mss: ' 1460 ' }), null, 'spaces are trimmed');

const noLoss = run({});
assert.equal(noLoss.reachedRounds, 2, 'the defaults reach the threshold in two round trips');
assert.equal(noLoss.msToSsthresh, 80, 'two 40 ms round trips');
assert.equal(noLoss.rows[0].phase, 'slow-start', 'the first round is slow start');
assert.equal(noLoss.rows[2].phase, 'congestion-avoidance', 'the third round is congestion avoidance');
assert.equal(noLoss.peakCwnd, 49, 'peak window with the defaults');

const halved = run({ lossRound: 3 });
assert.equal(halved.lossSsthresh, 20, 'a 40-segment window halves to 20');
assert.equal(halved.lossCwnd, 20, 'fast recovery resumes at ssthresh');
assert.equal(halved.rows[3].cwndSegments, 20, 'the round after the loss sends 20 segments');

const timedOut = run({ lossRound: 4, lossType: 'timeout' });
assert.equal(timedOut.lossCwnd, 1, 'a timeout drops to the loss window of one segment');

for (const rounds of [1, 2, 3, 6, 12, 30, 60]) {
  const plan = run({ rounds });
  assert.ok(plan.peakCwnd >= run({ rounds: 1 }).peakCwnd, `peak does not fall as rounds grow at ${rounds}`);
  assert.ok(plan.reachedRounds === null || plan.reachedRounds <= rounds, `the threshold arrival is inside the run at ${rounds}`);
}

for (let round = 0; round < 40; round++) {
  const rounds = randomInt(1, 30);
  const input = {
    mss: String(MSS[randomInt(0, MSS.length - 1)]),
    initialCwnd: String(randomInt(1, 20)),
    ssthresh: String(randomInt(2, 60)),
    rttMs: String(randomInt(1, 500)),
    rounds: String(rounds),
    lossRound: String(randomInt(1, rounds)),
    lossType: random() < 0.5 ? 'fast' : 'timeout'
  };
  const plan = run(input);
  const preLoss = plan.preLossCwnd;
  assert.ok(plan.lossCwnd <= Math.max(plan.lossSsthresh, 1), `${JSON.stringify(input)}: the loss window never exceeds the halved threshold`);
  if (plan.recoveryRounds !== null) {
    assert.equal(plan.rows[plan.lossRound + plan.recoveryRounds - 1].cwndSegments >= preLoss, true, `${JSON.stringify(input)}: recovery row regains the window`);
    if (plan.recoveryRounds > 1) {
      assert.equal(plan.rows[plan.lossRound + plan.recoveryRounds - 2].cwndSegments < preLoss, true, `${JSON.stringify(input)}: the row before recovery is still below`);
    }
  }
}

// ---- Page contract ----
assert.ok(html.includes('<html lang="en">'));
assert.equal((html.match(/<script/g) || []).length, 3, 'one inline script plus theme-init and app.js');
assert.equal((html.match(/<script(?![^>]*\bsrc=)/g) || []).length, 1, 'exactly one inline script');
assert.ok(!/(?:src|href)="https?:\/\//.test(html), 'no external assets');
for (const forbidden of ['fetch(', 'XMLHttpRequest', 'localStorage', 'sessionStorage', 'WebSocket', 'indexedDB', 'navigator.sendBeacon']) {
  assert.ok(!html.includes(forbidden), `offline page does not use ${forbidden}`);
}
assert.equal((html.match(/<input\b/g) || []).length, 6, 'six number fields');
assert.equal((html.match(/<select\b/g) || []).length, 1, 'one loss-response select');
for (const id of ['mss', 'iw', 'ssthresh', 'rtt', 'rounds', 'loss-round', 'loss-type']) {
  assert.ok(html.includes(`<label for="${id}">`), `label for ${id}`);
}
for (const [id, value] of [['mss', '1460'], ['iw', '10'], ['ssthresh', '40'], ['rtt', '40'], ['rounds', '12'], ['loss-round', '0']]) {
  assert.ok(html.includes(`id="${id}" type="number"`) && html.includes(`value="${value}"`), `default for ${id}`);
}
assert.ok(/<button type="submit"/.test(html), 'submit button');
assert.ok(/role="status" aria-live="polite"/.test(html), 'live status region');
assert.ok(/role="alert" aria-live="polite"/.test(html), 'announced error region');
assert.ok(/<table class="traj"/.test(html) && /<caption>/.test(html), 'the trajectory table is captioned');
assert.ok(html.includes('scope="col"'), 'trajectory columns have scopes');
assert.ok(html.includes('RFC 5681') && html.includes('ssthresh') && html.includes('slow start'), 'the page names the model and its reference');
assert.ok(html.includes('unlimited') && html.includes('not modelled'), 'the page states the model limits');
assert.ok(!/←\s*(?:All tools|Back to all tools)/.test(html), 'no page-level back link');

console.log(`${slug}: ${record.testCases.length} catalog cases, ${randomCases} random plans match the per-ACK model, trajectory invariants and page contract green`);
