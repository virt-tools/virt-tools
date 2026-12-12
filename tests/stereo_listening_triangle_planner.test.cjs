/* Stereo listening triangle: the fixture is produced by a separate Python
   reference from the geometry (the speakers sit symmetrically, half the
   included angle gives the tangent of the half-separation over the listening
   distance), plus the identities that follow from it and the page and catalog
   contracts. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'stereo-listening-triangle-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* stereocore:start */';
const endMarker = '/* stereocore:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = StereoCore;', sandbox);
const C = sandbox.module.exports;

const fixture = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/stereo_listening_triangle_vectors.json'), 'utf8'));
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
assert.equal(JSON.stringify(C.LIMITS), JSON.stringify({ distance: [0.1, 100], angle: [5, 120], width: [0.1, 100] }));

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
assert.equal(fixture.cases.filter((item) => item.kind === 'validation').length, 17, 'seventeen validation cases');

// ---- Identities: the listener-to-speaker distance is the hypotenuse of the
// half-separation triangle, the toe-in is half the included angle, each mode
// inverts the other, and the room clearance splits the leftover width evenly.
for (const angle of [5, 30, 45, 60, 75, 90, 120]) {
  for (const distance of [0.1, 0.8, 2, 2.5, 10, 100]) {
    for (const width of [null, 4, 40]) {
      const out = run({ mode: 'distance', value: String(distance), angle: String(angle), width: width === null ? '' : String(width) });
      near(out.earDistance, Math.hypot(out.listeningDistance, out.separation / 2), 'hypotenuse identity');
      near(out.toeIn, angle / 2, 'toe-in is half the angle');
      near(out.separation, 2 * out.listeningDistance * Math.tan(angle * Math.PI / 360), 'tangent identity');
      near(out.ratio, out.separation / out.listeningDistance, 'ratio identity');
      assert.ok(out.earDistance >= out.listeningDistance - 1e-9, 'the ear path is never shorter than the distance');
      if (out.separation >= 0.1 - 1e-9 && out.separation <= 100 + 1e-9) {
        const back = run({ mode: 'separation', value: String(out.separation), angle: String(angle), width: '' });
        near(back.listeningDistance, out.listeningDistance, 'separation mode inverts distance mode');
      }
      if (width === null) {
        assert.equal(out.width, null, 'no width means no clearance');
        assert.equal(out.clearance, null, 'no clearance without a width');
        assert.equal(out.fits, null, 'no fit verdict without a width');
      } else {
        near(out.clearance, (width - out.separation) / 2, 'clearance splits the leftover width');
        assert.equal(out.fits, out.clearance >= -1e-9, 'fit follows the clearance');
      }
    }
  }
}

// ---- At 60 degrees the triangle is equilateral, at 90 degrees the ratio is
// exactly two, and a pair as wide as the room leaves no clearance but still
// fits.
const equilateral = run({ mode: 'distance', value: '2', angle: '60', width: '' });
near(equilateral.earDistance, equilateral.separation, '60 degrees is equilateral');
const right = run({ mode: 'distance', value: '1', angle: '90', width: '' });
near(right.separation, 2, '90 degrees doubles the distance');
const flush = run({ mode: 'distance', value: '2', angle: '60', width: String(2 * 2 * Math.tan(Math.PI / 6)) });
near(flush.clearance, 0, 'an exact-width room leaves no clearance', 1e-9);
assert.equal(flush.fits, true, 'an exact-width room still fits');
const narrow = run({ mode: 'distance', value: '0.1', angle: '60', width: '0.1' });
assert.equal(narrow.fits, false, 'a narrower room does not fit');
assert.ok(narrow.clearance < 0, 'and the clearance is negative');

// ---- The page contract: labelled fields, live result, no network.
assert.match(html, /<label class="f" for="mode">/, 'the mode has a label');
assert.match(html, /<label class="f" for="value" id="value-label">/, 'the value field has a label');
assert.match(html, /<label class="f" for="angle">/, 'the angle has a label');
assert.match(html, /<label class="f" for="width">/, 'the room width has a label');
assert.match(html, /<label class="f" for="unit">/, 'the unit has a label');
assert.match(html, /id="tri-out"[^>]*aria-live="polite"/, 'the result is announced');
assert.match(html, /role="alert"/, 'the error is announced');
assert.match(html, /id="reset"/, 'there is a reset');
assert.match(html, /inputmode="decimal"/, 'the fields ask for a decimal keyboard');
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|https?:\/\//.test(html.replace(/href="\/assets\//g, '')),
  'the page makes no request and stores nothing');

// ---- The catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'the catalog lists the tool');
assert.equal(record.name, 'Stereo Listening Triangle Planner');
assert.equal(record.category, 'Audio');
assert.equal(record.subcategory, 'Planning');
assert.equal(record.icon, '🔺');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.tags.includes('stereo') && record.tags.includes('toe-in'), 'tags name the job');
assert.ok(record.aliases.includes('Stereo Triangle Planner'), 'aliases cover the search spelling');
assert.ok(record.aliases.length >= 6, 'aliases cover the search spellings');
assert.ok(record.method.length > 1000, 'method records the relation and the limits');
assert.ok(record.method.includes('tan'), 'method states the tangent relation');
assert.equal(record.sources.length, 2, 'two sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 60, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url.includes('genelec.com')), 'Genelec is cited');
assert.ok(record.sources.some((source) => source.url.includes('itu.int')), 'ITU-R BS.775 is cited');
assert.ok(!/\bbearer\b/i.test(JSON.stringify(record)), 'no feedback identifiers');

assert.equal(catalog.tools.length, 2900, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2638, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Audio').length, 73, 'Audio count');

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
assert.equal(failure({ mode: 'distance', value: '0', angle: '60', width: '' }),
  'The listening distance must be between 0.1 and 100.');
assert.equal(failure({ mode: 'distance', value: '2', angle: '121', width: '' }),
  'The angle between the speakers must be between 5 and 120 degrees.');
console.log('stereo listening triangle planner: ok');
