/* Hive winter stores: the fixture is produced by a separate Decimal reference
   from the definition (stores = capped frames x honey per full frame, compared
   with the target, the shortfall divided by the frame weight and rounded up to
   the next half frame), plus the identities that follow from it and the page
   and catalog contracts. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'beehive-winter-stores-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* hivestores-core:start */';
const endMarker = '/* hivestores-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = HiveStoresCore;', sandbox);
const C = sandbox.module.exports;

const fixture = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/beehive_winter_stores_vectors.json'), 'utf8'));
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
const compare = (actual, expected, label) => {
  for (const key of Object.keys(expected)) {
    if (typeof expected[key] === 'number') {
      near(actual[key], expected[key], label + ' ' + key);
    } else {
      assert.equal(actual[key], expected[key], label + ' ' + key);
    }
  }
  assert.deepEqual(Object.keys(actual).sort(), Object.keys(expected).sort(), label + ' fields');
};

// ---- The limits the page turns on.
assert.equal(JSON.stringify(C.LIMITS), JSON.stringify({ frames: [0, 500], perFrame: [0.05, 25], target: [0.5, 500] }));

// ---- Half-frame rounding: up covers the gap, spare is the nearest half.
assert.equal(C.roundUpHalf(0), 0);
assert.equal(C.roundUpHalf(2), 2);
assert.equal(C.roundUpHalf(2.01), 2.5);
assert.equal(C.roundUpHalf(2.5), 2.5);
assert.equal(C.roundUpHalf(0.2), 0.5);
assert.equal(C.roundHalf(1.24), 1);
assert.equal(C.roundHalf(1.25), 1.5);
assert.equal(C.roundHalf(1.26), 1.5);

// ---- The fixture: golden, boundary and validation cases from the reference.
for (const item of fixture.cases) {
  if (item.expectedError) {
    assert.equal(failure(item.input), item.expectedError, '[' + item.name + '] expected "' + item.expectedError + '"');
  } else {
    compare(run(item.input), item.expected, '[' + item.name + ']');
  }
}
assert.equal(fixture.cases.filter((item) => item.kind === 'golden').length, 12, 'twelve golden cases');
assert.equal(fixture.cases.filter((item) => item.kind === 'boundary').length, 6, 'six boundary cases');
assert.equal(fixture.cases.filter((item) => item.kind === 'validation').length, 16, 'sixteen validation cases');

// ---- Identities: the stores are frames x weight, the gap is closed by the
// frames to add, and a surplus is worth the frames reported spare.
for (const frames of [0, 0.5, 2, 5.5, 9, 20]) {
  for (const perFrame of [0.05, 1.2, 2.3, 3, 25]) {
    for (const target of [0.5, 12, 27, 60, 500]) {
      const out = run({ frames: String(frames), perFrame: String(perFrame), target: String(target) });
      near(out.stores, frames * perFrame, 'stores identity');
      near(out.difference, out.stores - target, 'difference identity');
      assert.equal(out.enough, out.shortfall === 0, 'the verdict follows the shortfall');
      assert.ok(out.shortfall >= 0 && out.surplus >= 0, 'shortfall and surplus are never negative');
      near(out.shortfall - out.surplus, -out.difference, 'the two sides of the gap');
      if (!out.enough) {
        assert.ok(out.framesToAdd * perFrame >= out.shortfall - 1e-9,
          'the frames to add cover the shortfall');
        assert.ok((out.framesToAdd - 0.5) * perFrame < out.shortfall + 1e-9,
          'and no more than half a frame beyond it');
        assert.equal(out.framesToAdd * 2, Math.round(out.framesToAdd * 2), 'frames to add land on a half frame');
      }
      if (out.surplus > 0) {
        assert.ok(Math.abs(out.framesSpare - out.surplus / perFrame) <= 0.25 + 1e-9,
          'the spare frames are the nearest half frame');
      }
      near(out.percent, out.stores / target * 100, 'percent identity');
    }
  }
}

// ---- Rounding never leaves the colony short: a gap of one tenth of a frame
// still asks for half a frame, and an exact fit asks for none.
const tenth = run({ frames: '5', perFrame: '3', target: '15.3' });
near(tenth.shortfall, 0.3, 'tenth of a frame short');
assert.equal(tenth.framesToAdd, 0.5, 'a small gap still rounds up to half a frame');
const exact = run({ frames: '4', perFrame: '2.3', target: '9.2' });
assert.equal(exact.enough, true, 'an exact fit is enough');
assert.equal(exact.framesToAdd, 0, 'nothing to add');
assert.equal(exact.surplus, 0, 'nothing spare');

// ---- A zero frame count against a target is the whole target to fill.
const empty = run({ frames: '0', perFrame: '3', target: '27' });
assert.equal(empty.stores, 0, 'no capped frames, no stores');
near(empty.shortfall, 27, 'the whole target is short');
assert.equal(empty.framesToAdd, 9, 'nine full frames close a 27 kg gap at 3 kg');
assert.equal(empty.percent, 0, 'no share of the target');

// ---- The page contract: three labelled fields, a unit select, no network.
assert.match(html, /<label class="f" for="frames">/, 'the frame count has a label');
assert.match(html, /<label class="f" for="per-frame">/, 'the frame weight has a label');
assert.match(html, /<label class="f" for="target">/, 'the target has a label');
assert.match(html, /<label class="f" for="unit">/, 'the unit has a label');
assert.match(html, /id="stores-out"[^>]*aria-live="polite"/, 'the result is announced');
assert.match(html, /role="alert"/, 'the error is announced');
assert.match(html, /<option value="kg" selected>/, 'kilograms are the default');
assert.match(html, /<option value="lb">/, 'pounds are offered');
assert.match(html, /id="reset"/, 'there is a reset');
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|https?:\/\//.test(html.replace(/href="\/assets\//g, '')),
  'the page makes no request and stores nothing');

// ---- The catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'the catalog lists the tool');
assert.equal(record.name, 'Beehive Winter Stores Calculator');
assert.equal(record.category, 'Home & Garden');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.icon, '🐝');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.tags.includes('beekeeping') && record.tags.includes('winter-stores'), 'tags name the job');
assert.ok(record.aliases.includes('Hive Winter Stores Calculator'), 'aliases cover the search spelling');
assert.ok(record.aliases.length >= 6, 'aliases cover the search spellings');
assert.ok(record.method.length > 1000, 'method records the relation and the limits');
assert.ok(record.method.includes('half frame'), 'method states the half-frame rounding');
assert.equal(record.sources.length, 3, 'three sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 80, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url.includes('cals.cornell.edu')), 'Cornell is cited');
assert.ok(record.sources.some((source) => source.url.includes('nationalbeeunit.com')), 'the UK National Bee Unit is cited');
assert.ok(record.sources.some((source) => source.url.includes('extension.msstate.edu')), 'Mississippi State Extension is cited');
assert.ok(!/\bbearer\b/i.test(JSON.stringify(record)), 'no feedback identifiers');

assert.equal(catalog.tools.length, 2895, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2634, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Home & Garden').length, 73, 'Home & Garden count');

// ---- Every catalog case replays through the same core the page uses.
for (const item of record.testCases) {
  if (item.expectedError) {
    assert.equal(failure(item.input), item.expectedError, '[' + item.name + '] expected "' + item.expectedError + '"');
  } else {
    compare(run(item.input), item.expected, '[' + item.name + ']');
  }
}
assert.ok(record.testCases.length >= 30, 'the catalog carries the golden, boundary and validation cases');

// ---- The page never divides by a zero target: the limit refuses it first.
assert.equal(failure({ frames: '6', perFrame: '3', target: '0' }),
  'The winter target must be between 0.5 and 500.');
console.log('beehive winter stores: ok');
