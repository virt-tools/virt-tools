/* Panorama shot planning: the fixture is produced by a separate Decimal
   reference from the definition (the pan between frames is the view less the
   overlap, the remaining span divided by that pan and rounded up to whole
   frames, plus the first frame), plus the identities that follow from it and
   the page and catalog contracts. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'panorama-shot-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* panoramacore:start */';
const endMarker = '/* panoramacore:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = PanoramaCore;', sandbox);
const C = sandbox.module.exports;

const fixture = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/panorama_shot_vectors.json'), 'utf8'));
const near = (actual, expected, label, tolerance) => {
  const tol = tolerance === undefined ? 1e-9 : tolerance;
  assert.ok(Number.isFinite(actual), label + ': ' + actual + ' is not a finite number');
  assert.ok(Math.abs(actual - expected) <= tol * Math.max(1, Math.abs(expected)),
    label + ': ' + actual + ' is not within ' + tol + ' of ' + expected);
};
const run = (input) => C.plan(input);
const failure = (input) => {
  try { C.plan(input); } catch (error) { return error.message; }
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
assert.equal(JSON.stringify(C.LIMITS), JSON.stringify({ view: [1, 180], overlap: [0, 90], span: [1, 360] }));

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

// ---- Identities: the pan plus the overlap is one view, the coverage is the
// first frame plus one pan for every later frame, and it never falls short.
for (const view of [1, 15, 40, 60, 110, 180]) {
  for (const overlap of [0, 10, 30, 50, 90]) {
    for (const span of [1, 60, 120, 180, 360]) {
      const out = run({ view: String(view), overlap: String(overlap), span: String(span) });
      near(out.step + out.overlapDeg, view, 'pan plus overlap is the view');
      near(out.overlapDeg, view * overlap / 100, 'overlap identity');
      assert.ok(out.shots >= 1 && out.shots === Math.round(out.shots), 'frames are a whole number');
      near(out.coverage, out.view + (out.shots - 1) * out.step, 'coverage identity');
      assert.ok(out.coverage >= out.span - 1e-9, 'the plan covers the span');
      assert.ok(out.extra >= 0, 'the overshoot is never negative');
      near(out.extra, out.coverage - out.span, 'overshoot identity');
      if (out.shots > 1) {
        assert.ok(out.coverage - out.step < out.span + 1e-9,
          'one frame fewer would fall short');
      }
    }
  }
}

// ---- A span no wider than one frame is one frame, and an exact fit asks for
// no overshoot; a fractional quotient still rounds up.
const single = run({ view: '60', overlap: '30', span: '60' });
assert.equal(single.shots, 1, 'one frame covers its own span');
assert.equal(single.extra, 0, 'no overshoot for a single frame');
const wide = run({ view: '60', overlap: '30', span: '61' });
assert.equal(wide.shots, 2, 'a span just past the view takes a second frame');
assert.ok(wide.extra > 0, 'and the second frame overshoots');
const exact = run({ view: '50', overlap: '30', span: '120' });
assert.equal(exact.shots, 3, 'exact fit takes three frames');
near(exact.extra, 0, 'exact fit leaves no overshoot');
const roundUp = run({ view: '60', overlap: '30', span: '180' });
assert.equal(roundUp.shots, 4, 'a fractional plan rounds up to four frames');
near(roundUp.coverage, 186, 'four frames cover 186 degrees');
near(roundUp.extra, 6, 'six degrees past the end');

// ---- The page contract: three labelled fields, live result, no network.
assert.match(html, /<label class="f" for="view">/, 'the view has a label');
assert.match(html, /<label class="f" for="overlap">/, 'the overlap has a label');
assert.match(html, /<label class="f" for="span">/, 'the span has a label');
assert.match(html, /id="pano-out"[^>]*aria-live="polite"/, 'the result is announced');
assert.match(html, /role="alert"/, 'the error is announced');
assert.match(html, /id="reset"/, 'there is a reset');
assert.match(html, /inputmode="decimal"/, 'the fields ask for a decimal keyboard');
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|https?:\/\//.test(html.replace(/href="\/assets\//g, '')),
  'the page makes no request and stores nothing');

// ---- The catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'the catalog lists the tool');
assert.equal(record.name, 'Panorama Shot Planner');
assert.equal(record.category, 'Image');
assert.equal(record.subcategory, 'Planning');
assert.equal(record.icon, '🏞️');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.tags.includes('panorama') && record.tags.includes('stitching'), 'tags name the job');
assert.ok(record.aliases.includes('Panorama Planner'), 'aliases cover the search spelling');
assert.ok(record.aliases.length >= 6, 'aliases cover the search spellings');
assert.ok(record.method.length > 1000, 'method records the relation and the limits');
assert.ok(record.method.includes('pan between frames'), 'method states the pan arithmetic');
assert.equal(record.sources.length, 2, 'two sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 80, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url.includes('nikonusa.com')), 'Nikon is cited');
assert.ok(record.sources.some((source) => source.url.includes('adobe.com')), 'Adobe is cited');
assert.ok(!/\bbearer\b/i.test(JSON.stringify(record)), 'no feedback identifiers');

assert.equal(catalog.tools.length, 2758, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2497, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Image').length, 68, 'Image count');

// ---- Every catalog case replays through the same core the page uses.
for (const item of record.testCases) {
  if (item.expectedError) {
    assert.equal(failure(item.input), item.expectedError, '[' + item.name + '] expected "' + item.expectedError + '"');
  } else {
    compare(run(item.input), item.expected, '[' + item.name + ']');
  }
}
assert.ok(record.testCases.length >= 30, 'the catalog carries the golden, boundary and validation cases');

// ---- The page refuses the ends of the range by name rather than planning
// with them.
assert.equal(failure({ view: '0', overlap: '30', span: '180' }),
  'The view per frame must be between 1 and 180 degrees.');
assert.equal(failure({ view: '60', overlap: '91', span: '180' }),
  'The overlap must be between 0 and 90%.');
console.log('panorama shot planner: ok');
