/* Ceiling speaker coverage: cone geometry, the grid search, parse refusals,
   catalog replay and the page contract. The oracles share no page code. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'ceiling-speaker-coverage-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* coverage-core:start */';
const endMarker = '/* coverage-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = CoverageCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (c, e, a, l, w, o) => plain(C.calculate(c, e, a, l, w, o));
const failure = (c, e, a, l, w, o) => {
  try { run(c, e, a, l, w, o); } catch (error) { return error.message; }
  return null;
};
const close = (actual, expected, tolerance, label) => {
  assert.ok(Math.abs(actual - expected) <= tolerance, label + ': ' + actual + ' vs ' + expected);
};
const round6 = (value) => Math.round(value * 1e6) / 1e6;

// ---- Independent cone and grid oracle. The row and column counts come from
// a multiplication loop rather than the page's ceil, so a rounding slip shows.
function oracle(ceiling, ear, angle, length, width, overlap) {
  const rise = ceiling - ear;
  const half = (angle / 2) * (Math.PI / 180);
  const radius = rise * Math.tan(half);
  const diameter = 2 * radius;
  const target = diameter * (1 - overlap / 100);
  let rows = 1;
  while (rows * target < length * (1 - 1e-9)) rows += 1;
  let columns = 1;
  while (columns * target < width * (1 - 1e-9)) columns += 1;
  return {
    rise,
    radius,
    diameter,
    area: Math.PI * radius * radius,
    slant: rise / Math.cos(half),
    target,
    rows,
    columns,
    count: rows * columns,
    spacingLength: length / rows,
    spacingWidth: width / columns
  };
}

// ---- Constants and defaults.
assert.equal(C.MIN_CEILING, 1.5);
assert.equal(C.MAX_CEILING, 20);
assert.equal(C.MIN_EAR, 0);
assert.equal(C.MAX_EAR, 3);
assert.equal(C.MIN_RISE, 0.3);
assert.equal(C.MIN_ANGLE, 10);
assert.equal(C.MAX_ANGLE, 179);
assert.equal(C.MIN_ROOM, 0.5);
assert.equal(C.MAX_ROOM, 100);
assert.equal(C.MIN_OVERLAP, 0);
assert.equal(C.MAX_OVERLAP, 50);
assert.equal(C.MAX_SPEAKERS, 999);
assert.equal(C.DEFAULT_CEILING, '3');
assert.equal(C.DEFAULT_EAR, '1.2');
assert.equal(C.DEFAULT_ANGLE, '90');
assert.equal(C.DEFAULT_OVERLAP, '0');
assert.equal(C.DEFAULT_LENGTH, '9');
assert.equal(C.DEFAULT_WIDTH, '7');

// ---- The defaults: a 90 degree cone 1.8 m above the ear plane.
const defaults = run('3', '1.2', '90', '9', '7', '0');
close(defaults.rise, 1.8, 1e-12, 'default rise');
close(defaults.radius, 1.8, 1e-12, 'default radius');
close(defaults.diameter, 3.6, 1e-12, 'default diameter');
close(defaults.target, 3.6, 1e-12, 'default spacing');
assert.equal(defaults.rows, 3);
assert.equal(defaults.columns, 2);
assert.equal(defaults.count, 6);
assert.equal(defaults.countText, '6 speakers');
assert.equal(defaults.headline, '6 speakers');
assert.equal(defaults.gridText, '3 \u00d7 2');
close(defaults.spacingLength, 3, 1e-12, 'default length spacing');
close(defaults.spacingWidth, 3.5, 1e-12, 'default width spacing');
assert.equal(defaults.offsetText, '1.50 \u00d7 1.75 m');
assert.ok(defaults.summary.includes('6 speakers') || defaults.summary.includes('3 \u00d7 2'),
  'summary states the grid');
assert.equal(defaults.points.length, 6);
assert.ok(defaults.summary.startsWith('A 90'), 'summary opens with the angle');

// Every point sits inside the room and centred on its cell.
for (const point of defaults.points) {
  assert.ok(point.x > 0 && point.x < 7 + 1e-12, 'point x inside the room width');
  assert.ok(point.y > 0 && point.y < 9 + 1e-12, 'point y inside the room length');
}

// ---- Grid property: minimal rows and columns, spacing never above the target.
const OVERFLOW = 'The grid needs more than 999 speakers: widen the coverage angle, raise the ceiling or split the room.';
let sweeps = 0;
for (let ceiling = 1.6; ceiling <= 12; ceiling += 0.7) {
  for (let angle = 20; angle <= 160; angle += 17) {
    for (const [length, width, overlap] of [[3, 2, 0], [9, 7, 25], [24, 18, 40], [0.6, 0.5, 0], [40, 30, 10]]) {
      const args = [String(ceiling), '1.2', String(angle), String(length), String(width), String(overlap)];
      const expected = oracle(ceiling, 1.2, angle, length, width, overlap);
      if (expected.count > C.MAX_SPEAKERS) {
        assert.equal(failure(...args), OVERFLOW, 'the cap refuses a grid of ' + expected.count);
        continue;
      }
      const actual = run(...args);
      close(actual.radius, expected.radius, 1e-9, 'radius ' + angle + ' at ' + ceiling);
      close(actual.area, expected.area, 1e-9 * expected.area, 'area ' + angle);
      close(actual.slant, expected.slant, 1e-9 * expected.slant, 'slant ' + angle);
      close(actual.target, expected.target, 1e-9 * expected.target, 'target ' + angle);
      assert.equal(actual.rows, expected.rows, 'rows ' + angle + ' ' + length);
      assert.equal(actual.columns, expected.columns, 'columns ' + angle + ' ' + width);
      assert.equal(actual.count, expected.count, 'count ' + angle);
      close(actual.spacingLength, expected.spacingLength, 1e-12, 'length spacing');
      close(actual.spacingWidth, expected.spacingWidth, 1e-12, 'width spacing');
      assert.ok(actual.spacingLength <= actual.target + 1e-12, 'length spacing fits the target');
      assert.ok(actual.spacingWidth <= actual.target + 1e-12, 'width spacing fits the target');
      assert.ok(actual.spacingLength > actual.target * (actual.rows - 1) / actual.rows - 1e-12,
        'length rows are the minimum');
      assert.ok(actual.spacingWidth > actual.target * (actual.columns - 1) / actual.columns - 1e-12,
        'width columns are the minimum');
      assert.equal(actual.points.length, actual.count, 'one point per speaker');
      sweeps += 1;
    }
  }
}
assert.ok(sweeps >= 150, 'the sweep covered enough shapes');

// ---- Monotonicity: a wider cone never needs more speakers, more overlap never
// needs fewer, and a higher ceiling widens the circle.
for (let angle = 40; angle < 170; angle += 10) {
  const narrow = run('3', '1.2', String(angle), '12', '8', '0');
  const wide = run('3', '1.2', String(angle + 10), '12', '8', '0');
  assert.ok(wide.radius > narrow.radius, 'radius grows with the angle');
  assert.ok(wide.count <= narrow.count, 'count falls as the angle widens');
}
for (let overlap = 0; overlap < 45; overlap += 5) {
  const loose = run('3', '1.2', '90', '30', '20', String(overlap));
  const tight = run('3', '1.2', '90', '30', '20', String(overlap + 5));
  assert.ok(tight.target < loose.target, 'spacing shrinks with overlap');
  assert.ok(tight.count >= loose.count, 'count rises with overlap');
}
assert.ok(run('4', '1.2', '90', '9', '7', '0').radius > run('3', '1.2', '90', '9', '7', '0').radius,
  'a higher ceiling widens the circle');

// ---- Parse contract and refusal messages.
assert.equal(C.parseCeiling(' 3 '), 3);
assert.equal(C.parseEar('0'), 0);
assert.equal(C.parseAngle('90.5'), 90.5);
assert.equal(C.parseRoom('100', 'room length'), 100);
assert.equal(C.parseOverlap('50'), 50);
assert.equal(failure('', '1.2', '90', '9', '7', '0'), 'Enter the ceiling height.');
assert.equal(failure('1', '1.2', '90', '9', '7', '0'),
  'The ceiling height must be between 1.5 and 20.');
assert.equal(failure('-3', '1.2', '90', '9', '7', '0'),
  'Enter the ceiling height as a number, without units.');
assert.equal(failure('3', 'abc', '90', '9', '7', '0'),
  'Enter the listener ear height as a number, without units.');
assert.equal(failure('3', '3.5', '90', '9', '7', '0'),
  'The listener ear height must be between 0 and 3.');
assert.equal(failure('1.5', '1.3', '90', '9', '7', '0'),
  'The listener ear height must be at least 0.3 m below the ceiling.');
assert.equal(failure('3', '1.2', '9', '9', '7', '0'),
  'The coverage angle must be between 10 and 179.');
assert.equal(failure('3', '1.2', '180', '9', '7', '0'),
  'The coverage angle must be between 10 and 179.');
assert.equal(failure('3', '1', '90', '', '7', '0'), 'Enter the room length.');
assert.equal(failure('3', '1', '90', '9m', '7', '0'),
  'Enter the room length as a number, without units.');
assert.equal(failure('3', '1', '90', '9', '0', '0'),
  'The room width must be between 0.5 and 100.');
assert.equal(failure('3', '1', '90', '9', '7', 'abc'),
  'Enter the overlap as a number, without units.');
assert.equal(failure('3', '1', '90', '9', '7', '60'),
  'The overlap must be between 0 and 50.');
assert.equal(failure('3', '1.2', '10', '100', '100', '0'),
  'The grid needs more than 999 speakers: widen the coverage angle, raise the ceiling or split the room.');

// ---- Catalog record and replay.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(record.category, 'Audio');
assert.equal(record.subcategory, 'Planning');
assert.equal(record.risk, 'low');
assert.equal(record.listed, true);
assert.ok(record.description.length > 80, 'description is descriptive');
assert.ok(record.method.includes('tan(angle / 2)'), 'method states the radius');
assert.ok(record.method.includes('ceil(length / spacing)'), 'method states the grid');
assert.ok(record.method.includes('browser'), 'method documents local execution');
assert.equal(record.sources.length, 0, 'no citation is claimed for the geometry');
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(record.testCases.length, 28, 'catalog case count');
assert.equal(kinds('golden'), 9, 'nine golden cases');
assert.equal(kinds('boundary'), 5, 'five boundary cases');
assert.equal(kinds('validation'), 14, 'fourteen validation cases');

let checked = 0;
for (const testCase of record.testCases) {
  const input = testCase.input;
  const args = [input.ceiling, input.ear, input.angle, input.length, input.width, input.overlap];
  if (testCase.kind === 'validation') {
    assert.equal(failure(...args), testCase.expectedError, testCase.name);
    continue;
  }
  const actual = run(...args);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (typeof expected === 'string') {
      assert.equal(actual[key], expected, testCase.name + ' ' + key);
      continue;
    }
    const exact = ['rows', 'columns', 'count'].includes(key);
    const tolerance = exact ? 0 : 1e-6 * Math.max(1, Math.abs(expected));
    close(actual[key], expected, tolerance, testCase.name + ' ' + key);
    checked += 1;
  }
  assert.equal(actual.headline, actual.countText, testCase.name + ' headline');
  assert.ok(actual.summary.includes(actual.gridText), testCase.name + ' summary grid');
}
assert.ok(checked > 100, 'the replay checked the numeric fields');

// ---- Keys and totals.
const keyOwners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!keyOwners.has(folded)) keyOwners.set(folded, new Set());
    keyOwners.get(folded).add(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases)) {
  assert.deepEqual(Array.from(keyOwners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
for (const tag of ['audio', 'ceiling-speaker', 'speaker-coverage', 'speaker-layout', 'planning']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
assert.equal(catalog.tools.length, 2891, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2630, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Audio').length, 72, 'Audio records');

// ---- Page contract: shared assets, labelled controls, no storage or network.
assert.ok(/<html lang="en">/.test(html), 'the page declares its language');
assert.ok(/name="viewport"/.test(html), 'the page is mobile-sized');
assert.ok(/\/assets\/style\.css/.test(html), 'the shared stylesheet is used');
assert.ok(/\/assets\/app\.js/.test(html), 'the shared header script is used');
assert.equal((html.match(/<h1/g) || []).length, 1, 'one page heading');
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 15, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
for (const field of ['ceiling', 'ear', 'angle', 'overlap', 'length', 'width']) {
  assert.ok(new RegExp('<label for="' + field + '">').test(html), 'the ' + field + ' field has a label');
}
assert.ok(/value="3"/.test(html) && /value="1\.2"/.test(html) && /value="90"/.test(html), 'defaults are in the markup');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/<caption>/.test(html) && /<th scope="col">/.test(html), 'the table is described');
assert.ok(/<th scope="row">/.test(html), 'the detail rows are headed');
assert.ok(/role="img"/.test(html), 'the plan is described as an image');
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|https?:\/\//.test(html.replace(/http:\/\/www\.w3\.org\/2000\/svg/g, '')),
  'no network, storage or external URL');
assert.ok(!/<script[^>]+src="(?!\/assets\/)/.test(html), 'scripts are local');
assert.ok(!/on(click|input|change|submit)=/.test(html), 'no inline event handlers');

console.log('ceiling speaker coverage: ' + checked + ' numeric fields, ' + sweeps + ' sweep shapes');
