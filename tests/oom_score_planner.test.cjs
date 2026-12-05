/* Regression checks for the OOM Score Planner: catalog cases, an independent
   page-based implementation over random inputs, ranking properties and the
   page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'oom-score-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* oom-core:start */');
const end = html.indexOf('/* oom-core:end */');
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + '/* oom-core:end */'.length);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = OOMScoreCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.listed, true, 'the new tool is listed');
assert.equal(record.category, 'System', 'filed under System');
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

// ---- Independent implementation, in whole 4 KiB pages with integer arithmetic. ----
const PAGE_MIB = 1 / 256;
const halfUp = (numerator, denominator) => Math.floor((2 * numerator + denominator) / (2 * denominator));

function reference(input) {
  const allowed = Number(input.allowedMib);
  const totalPages = allowed / PAGE_MIB;
  const score = (countedMib, adj) => {
    const pages = countedMib / PAGE_MIB;
    const badness = Math.min(1000, halfUp(pages * 1000, totalPages));
    if (adj === -1000) return { badness, points: 0, disabled: true };
    return { badness, points: Math.max(1, Math.min(2000, badness + adj)), disabled: false };
  };
  const a = score(Number(input.aRssMib) + Number(input.aSwapMib), Number(input.aAdj));
  const b = score(Number(input.bRssMib) + Number(input.bSwapMib), Number(input.bAdj));
  let verdict;
  if (a.disabled && b.disabled) verdict = 'protected';
  else if (a.points > b.points) verdict = 'a-first';
  else if (b.points > a.points) verdict = 'b-first';
  else verdict = 'tie';
  let below = null;
  let disables = false;
  if (!b.disabled) {
    if (b.points <= 1) {
      below = -1000;
      disables = true;
    } else {
      const raw = b.points - 1 - a.badness;
      if (raw > 1000) below = null;
      else if (raw < -1000) { below = -1000; disables = true; }
      else below = raw;
    }
  }
  return {
    allowedMib: allowed,
    aCountedMib: Number(input.aRssMib) + Number(input.aSwapMib),
    aBadness: a.badness,
    aScore: a.points,
    aDisabled: a.disabled,
    bCountedMib: Number(input.bRssMib) + Number(input.bSwapMib),
    bBadness: b.badness,
    bScore: b.points,
    bDisabled: b.disabled,
    gap: Math.abs(a.points - b.points),
    aAdjBelow: below,
    aBelowDisables: disables,
    verdict
  };
}

let seed = 20261205;
const random = () => {
  seed = (seed * 48271) % 2147483647;
  return seed / 2147483647;
};
const randomInt = (min, max) => min + Math.floor(random() * (max - min + 1));

const ALLOWED = [128, 256, 512, 1024, 2048, 4096, 8192, 16384, 32768, 65536, 131072, 1048576];
let randomCases = 0;
for (let round = 0; round < 300; round++) {
  const allowed = ALLOWED[randomInt(0, ALLOWED.length - 1)];
  const aRss = random() < 0.15 ? 0 : randomInt(0, allowed * 2);
  const bRss = random() < 0.15 ? 0 : randomInt(0, allowed * 2);
  const input = {
    allowedMib: String(allowed),
    aRssMib: String(aRss),
    aSwapMib: String(random() < 0.3 ? 0 : randomInt(0, allowed)),
    aAdj: String(randomInt(-1000, 1000)),
    bRssMib: String(bRss),
    bSwapMib: String(random() < 0.3 ? 0 : randomInt(0, allowed)),
    bAdj: String(randomInt(-1000, 1000))
  };
  const actual = run(input);
  const expected = reference(input);
  for (const [key, value] of Object.entries(expected)) {
    assert.deepEqual(actual[key], value, `${JSON.stringify(input)}: ${key}`);
  }
  assert.equal(actual.aAdj, Number(input.aAdj), `${JSON.stringify(input)}: aAdj echo`);
  assert.equal(actual.bAdj, Number(input.bAdj), `${JSON.stringify(input)}: bAdj echo`);
  assert.equal(actual.statusLabel, C.LABELS[expected.verdict], `${JSON.stringify(input)}: label`);
  assert.ok(Array.isArray(actual.warnings) && actual.warnings.every((warning) => typeof warning === 'string'), `${JSON.stringify(input)}: warnings`);
  randomCases++;
}
assert.equal(randomCases, 300);

// ---- Properties: monotonicity, the floor, the adjustment that ranks below ----
const base = { allowedMib: '16384', aRssMib: '4096', aSwapMib: '0', aAdj: '0', bRssMib: '6144', bSwapMib: '0', bAdj: '0' };
assert.deepEqual(run({}), run(base), 'empty input takes the documented defaults');
assert.deepEqual(
  run({ allowedMib: 16384, aRssMib: 4096, aSwapMib: 0, aAdj: 0, bRssMib: 6144, bSwapMib: 0, bAdj: 0 }),
  run(base),
  'integer numbers equal their strings'
);
assert.equal(failure({ ...base, aAdj: ' 250 ' }), null, 'spaces are trimmed');
assert.equal(failure({ ...base, aAdj: '\u2212500' }), null, 'a unicode minus is read as a sign');

let previous = -1;
for (const mib of [0, 1, 256, 1024, 4096, 8192, 16384]) {
  const badness = run({ ...base, aRssMib: String(mib), aSwapMib: '0' }).aBadness;
  assert.ok(badness >= previous, `badness rises with memory at ${mib}`);
  previous = badness;
}
assert.equal(run({ ...base, aRssMib: '16384', aSwapMib: '0' }).aBadness, 1000, 'memory at the limit is full badness');
assert.equal(run({ ...base, aRssMib: '32768', aSwapMib: '0' }).aBadness, 1000, 'above the limit stays capped');
assert.equal(run({ ...base, aRssMib: '0', aSwapMib: '0', aAdj: '-1000' }).aScore, 0, '-1000 disables selection');
assert.equal(run({ ...base, aRssMib: '0', aSwapMib: '0', aAdj: '-999' }).aScore, 1, 'a killable task floors at 1');
assert.equal(run({ ...base, aRssMib: '16384', aSwapMib: '16384', aAdj: '1000' }).aScore, 2000, 'the top of the range is 2000');

for (let round = 0; round < 40; round++) {
  const input = {
    allowedMib: String(ALLOWED[randomInt(0, ALLOWED.length - 1)]),
    aRssMib: String(randomInt(0, 65536)),
    aSwapMib: '0',
    aAdj: String(randomInt(-1000, 0)),
    bRssMib: String(randomInt(0, 65536)),
    bSwapMib: '0',
    bAdj: '0'
  };
  const plan = run(input);
  if (plan.aAdjBelow === null) continue;
  const lowered = run({ ...input, aAdj: String(plan.aAdjBelow) });
  assert.ok(lowered.aScore < plan.bScore, `${JSON.stringify(input)}: the suggested adjustment ranks below B`);
  if (!plan.aBelowDisables && plan.aAdjBelow < 1000) {
    const oneHigher = run({ ...input, aAdj: String(plan.aAdjBelow + 1) });
    assert.ok(oneHigher.aScore >= plan.bScore, `${JSON.stringify(input)}: one point higher no longer ranks below B`);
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
assert.equal((html.match(/<input\b/g) || []).length, 7, 'seven number fields');
assert.equal((html.match(/<select\b/g) || []).length, 0, 'no select elements');
for (const id of ['allowed', 'a-rss', 'a-swap', 'a-adj', 'b-rss', 'b-swap', 'b-adj']) {
  assert.ok(html.includes(`<label for="${id}">`), `label for ${id}`);
  assert.ok(html.includes(`id="${id}" type="number"`), `number input ${id}`);
}
for (const [id, value] of [['allowed', '16384'], ['a-rss', '4096'], ['a-swap', '0'], ['a-adj', '0'], ['b-rss', '6144'], ['b-swap', '0'], ['b-adj', '0']]) {
  assert.ok(html.includes(`id="${id}" type="number"`) && html.includes(`value="${value}"`), `default for ${id}`);
}
assert.ok(/role="status" aria-live="polite"/.test(html), 'live status region');
assert.ok(/id="plan"/.test(html) && /<button type="submit"/.test(html), 'submit button');
assert.ok(html.includes('memory.max') && html.includes('cgroup'), 'page names the cgroup limit');
assert.ok(html.includes('OOMScoreAdjust=') && html.includes('--oom-score-adj'), 'page names the systemd and Docker settings');
assert.ok(html.includes('oom_score_adj') && html.includes('/proc/&lt;pid&gt;/oom_score'), 'page names the proc files');
assert.ok(html.includes('not modelled') && html.includes('rounded'), 'page states the rounding and model limits');
assert.ok(!/←\s*(?:All tools|Back to all tools)/.test(html), 'no page-level back link');

console.log(`${slug}: ${record.testCases.length} catalog cases, ${randomCases} random plans match the page-based model, ranking properties and page contract green`);
