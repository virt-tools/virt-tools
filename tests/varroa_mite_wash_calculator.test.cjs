/* Varroa mite wash: the fixture is produced by a separate Python model of the
   published arithmetic (mites / bees * 100, the Wilson score 95% interval and
   the per-phase action levels), plus the identities that follow from it and the
   page and catalog contracts. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'varroa-mite-wash-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* varroawash-core:start */';
const endMarker = '/* varroawash-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = VarroaWashCore;', sandbox);
const C = sandbox.module.exports;

const fixture = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/varroa_mite_wash_vectors.json'), 'utf8'));
const SCALARS = ['bees', 'mites', 'phase', 'phaseLabel', 'per100', 'per300', 'lowPer100',
  'highPer100', 'marginPoints', 'threshold', 'status', 'mitesToThreshold', 'lowSample'];
const near = (actual, expected, label, tolerance) => {
  const tol = tolerance === undefined ? 1e-9 : tolerance;
  assert.ok(Number.isFinite(actual), label + ': ' + actual + ' is not a finite number');
  assert.ok(Math.abs(actual - expected) <= tol * Math.max(1, Math.abs(expected)),
    label + ': ' + actual + ' is not within ' + tol + ' of ' + expected);
};
const run = (input) => C.analyze(input);
const failure = (input) => {
  try { C.analyze(input); } catch (error) { return error.message; }
  return null;
};
const phaseKey = (out) => out.phases.map((entry) => entry.id + ':' + entry.status).join('|');
const compare = (actual, expected, label) => {
  assert.deepEqual(Object.keys(actual).sort(), SCALARS.concat(['phases']).sort(), label + ' fields');
  for (const key of SCALARS) {
    if (typeof expected[key] === 'number') {
      near(actual[key], expected[key], label + ' ' + key);
    } else {
      assert.equal(actual[key], expected[key], label + ' ' + key);
    }
  }
  assert.equal(phaseKey(actual), expected.phasesJoined, label + ' phase ledger');
};

// ---- The limits the page turns on.
assert.equal(JSON.stringify(C.LIMITS), JSON.stringify({ bees: [50, 1000], mites: [0, 1000] }));
assert.equal(C.PHASES.length, 4, 'four colony phases');
assert.equal(C.PHASES.map((entry) => entry.threshold).join(','), '1,1,2,2', 'the published phase levels');

// ---- Rounding lands on two decimals, half away from zero.
assert.equal(C.round2(4), 4);
assert.equal(C.round2(4.004), 4);
assert.equal(C.round2(4.005), 4.01);
assert.equal(C.round2(6.8649), 6.86);
assert.equal(C.round2(0), 0);

// ---- Wilson bounds: inside the unit interval, on either side of the reading,
// and wider on a smaller sample.
for (const total of [50, 120, 300, 640, 1000]) {
  for (let count = 0; count <= total; count += Math.max(1, Math.round(total / 40))) {
    const interval = C.wilson(count, total);
    const p = count / total;
    assert.ok(interval.low >= 0 && interval.high <= 1, 'bounds stay inside 0 to 1');
    assert.ok(interval.low <= p + 1e-12 && interval.high >= p - 1e-12, 'the reading sits inside its interval');
    assert.ok(interval.high >= interval.low, 'the interval is not inverted');
  }
}
const zeroAt300 = C.wilson(0, 300);
near(zeroAt300.low, 0, 'a zero count starts at zero');
near(zeroAt300.high, 0.0126, 'a zero count still allows a small true level', 5e-3);
const sixAt300 = C.wilson(6, 300);
const sixAt50 = C.wilson(1, 50);
assert.ok(sixAt50.high - sixAt50.low > sixAt300.high - sixAt300.low,
  'a smaller sample gives a wider interval at the same rate');

// ---- The fixture: golden, boundary and validation cases from the reference.
for (const item of fixture.cases) {
  if (item.expectedError) {
    assert.equal(failure(item.input), item.expectedError, '[' + item.name + '] expected "' + item.expectedError + '"');
  } else {
    compare(run(item.input), item.expected, '[' + item.name + ']');
  }
}
assert.equal(fixture.cases.filter((item) => item.kind === 'golden').length, 12, 'twelve golden cases');
assert.equal(fixture.cases.filter((item) => item.kind === 'boundary').length, 8, 'eight boundary cases');
assert.equal(fixture.cases.filter((item) => item.kind === 'validation').length, 11, 'eleven validation cases');

// ---- Identities: the rate is the counts divided, the per-300 figure is three
// times the per-100 one, and the verdict follows the interval rather than the
// point reading.
for (const bees of [50, 137, 300, 620, 1000]) {
  for (const mites of [0, 1, 3, 7, 19, 44, 130]) {
    if (mites > bees) continue;
    for (const phase of ['dormant', 'increase', 'peak', 'decrease']) {
      const out = run({ bees: String(bees), mites: String(mites), phase: phase });
      near(out.per100, mites / bees * 100, 'rate identity', 1e-2);
      assert.ok(Math.abs(out.per300 - out.per100 * 3) <= 0.02, 'per-300 identity');
      assert.ok(out.lowPer100 <= out.per100 + 0.01 && out.highPer100 >= out.per100 - 0.01,
        'the reading sits inside the reported interval');
      assert.ok(out.lowPer100 >= 0 && out.highPer100 <= 100, 'percent bounds stay inside 0 to 100');
      near(out.marginPoints, (out.highPer100 - out.lowPer100) / 2, 'margin identity', 2e-2);
      assert.equal(out.mitesToThreshold,
        Math.ceil(out.threshold / 100 * bees - 1e-9), 'the mites needed for the level');
      if (out.highPer100 < out.threshold - 1e-6) {
        assert.equal(out.status, 'below', 'an interval under the level reads below');
      } else if (out.lowPer100 > out.threshold + 1e-6) {
        assert.equal(out.status, 'above', 'an interval over the level reads above');
      }
      assert.equal(out.lowSample, bees < 300, 'the small-sample flag follows the guide');
    }
  }
}

// ---- The three verdicts are all reachable, and the uncertain one is real: six
// mites in 300 bees spans the 2% level.
assert.equal(run({ bees: '300', mites: '0', phase: 'peak' }).status, 'below');
assert.equal(run({ bees: '300', mites: '30', phase: 'peak' }).status, 'above');
assert.equal(run({ bees: '300', mites: '6', phase: 'peak' }).status, 'uncertain');
assert.equal(run({ bees: '300', mites: '3', phase: 'increase' }).status, 'uncertain');
// Phase matters: the same wash is above 1% but only uncertain at 2%.
const sameWash = {
  dormant: run({ bees: '300', mites: '9', phase: 'dormant' }).status,
  peak: run({ bees: '300', mites: '9', phase: 'peak' }).status
};
assert.equal(sameWash.dormant, 'above', 'nine mites in 300 bees clears 1%');
assert.equal(sameWash.peak, 'uncertain', 'and straddles 2%');

// ---- A wash with more mites than bees is refused by name, not divided.
assert.equal(failure({ bees: '120', mites: '121', phase: 'peak' }),
  'The mite count cannot be higher than the bee count (120).');

// ---- The page contract: labelled fields, an announced result, no network.
assert.match(html, /<label class="f" for="bees">/, 'the bee count has a label');
assert.match(html, /<label class="f" for="mites">/, 'the mite count has a label');
assert.match(html, /<label class="f" for="phase">/, 'the phase has a label');
assert.match(html, /<option value="peak" selected>/, 'peak population is the default phase');
assert.equal((html.match(/<option /g) || []).length, 4, 'four phases are offered');
assert.equal((html.match(/ selected>/g) || []).length, 1, 'exactly one option is selected');
assert.match(html, /id="wash-out"[^>]*aria-live="polite"/, 'the result is announced');
assert.match(html, /role="alert"/, 'the error is announced');
assert.match(html, /id="reset"/, 'there is a reset');
assert.match(html, /novalidate/, 'the form is validated by the page');
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|https?:\/\//.test(html.replace(/href="\/assets\//g, '')),
  'the page makes no request and stores nothing');
const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'every element id is unique');

// ---- The catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'the catalog lists the tool');
assert.equal(record.name, 'Varroa Mite Wash Calculator');
assert.equal(record.category, 'Home & Garden');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.icon, '🐝');
assert.equal(record.risk, 'moderate');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.tags.includes('beekeeping') && record.tags.includes('varroa'), 'tags name the job');
assert.ok(record.aliases.includes('Varroa Mite Count Calculator'), 'aliases cover the search spelling');
assert.ok(record.aliases.length >= 6, 'aliases cover the search spellings');
assert.ok(record.method.length > 1000, 'method records the relation and the limits');
assert.ok(record.method.includes('Wilson'), 'method names the interval');
assert.ok(record.guidance.length > 80 && record.guidance.length < 500, 'guidance stays a banner');
assert.equal(record.sources.length, 4, 'four sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 60, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url.includes('honeybeehealthcoalition.org')), 'the Honey Bee Health Coalition guide is cited');
assert.ok(record.sources.some((source) => source.url.includes('nationalbeeunit.com')), 'the UK National Bee Unit is cited');
assert.ok(record.sources.some((source) => source.url.includes('varroa.org.au')), 'the Australian program is cited');
assert.ok(!/\bbearer\b/i.test(JSON.stringify(record)), 'no feedback identifiers');

assert.equal(catalog.tools.length, 3078, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2816, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Home & Garden').length, 79, 'Home & Garden count');

// ---- Every catalog case replays through the same core the page uses.
for (const item of record.testCases) {
  if (item.expectedError) {
    assert.equal(failure(item.input), item.expectedError, '[' + item.name + '] expected "' + item.expectedError + '"');
  } else {
    compare(run(item.input), item.expected, '[' + item.name + ']');
  }
}
assert.ok(record.testCases.length >= 30, 'the catalog carries the golden, boundary and validation cases');

console.log('varroa mite wash: ok');
