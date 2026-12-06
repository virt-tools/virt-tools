/* Contour interval planner: the spacing model, the legibility floor, the standard
   interval table, the catalog cases and the page's offline, no-storage contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'contour-interval-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* contour-interval-core:start */';
const endMarker = '/* contour-interval-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/\bdocument\.(getElementById|querySelector|createElement|addEventListener)/.test(core),
  'the core stays free of DOM access');
assert.ok(!/\bwindow\./.test(core), 'the core stays free of window access');
assert.ok(!/\bfetch\(|localStorage|sessionStorage/.test(core), 'the core has no network or storage calls');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = ContourIntervalCore;', sandbox);
const C = sandbox.module.exports;

const roundTo = (value, places) => Math.round(value * Math.pow(10, places)) / Math.pow(10, places);
const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.calculate(input));
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};
const close = (actual, expected, where) => {
  const decimals = (String(expected).split('.')[1] || '').length;
  const tolerance = 0.5 * Math.pow(10, -decimals) + 1e-9;
  assert.ok(typeof actual === 'number' && Math.abs(actual - expected) <= tolerance,
    where + ': ' + actual + ' != ' + expected);
};

// ---- Exported surface.
assert.deepEqual(Object.keys(C).sort(), ['DEFAULTS', 'INDEX_EVERY', 'INTERVAL_MAX', 'INTERVAL_MIN',
  'MM_PER_IN', 'RELIEF_MAX', 'RELIEF_MIN', 'SCALE_MAX', 'SCALE_MIN', 'SLOPE_MAX', 'SLOPE_MIN',
  'SPACING_MAX', 'SPACING_MIN', 'STANDARD_INTERVALS', 'calculate']);
assert.equal(C.SCALE_MIN, 100);
assert.equal(C.SCALE_MAX, 1000000);
assert.equal(C.INTERVAL_MIN, 0.1);
assert.equal(C.INTERVAL_MAX, 1000);
assert.equal(C.SLOPE_MIN, 0.5);
assert.equal(C.SLOPE_MAX, 200);
assert.equal(C.RELIEF_MIN, 1);
assert.equal(C.RELIEF_MAX, 9000);
assert.equal(C.SPACING_MIN, 0.1);
assert.equal(C.SPACING_MAX, 5);
assert.equal(C.INDEX_EVERY, 5);
assert.equal(C.MM_PER_IN, 25.4);
assert.deepEqual(plain(C.STANDARD_INTERVALS), [0.5, 1, 2, 5, 10, 20, 25, 50, 100, 200, 500]);
assert.deepEqual(plain(C.DEFAULTS), { scale: 24000, interval: 10, slope: 20, relief: 300, minSpacing: 0.5 });

// ---- Defaults: 1:24,000, 10 m contours, 20% grade.
const base = run({});
assert.equal(base.scale, 24000);
assert.equal(base.interval, 10);
assert.equal(base.slopeGrade, 20);
close(base.slopeDeg, 11.3, 'default slope degrees');
close(base.spacingMm, 2.08, 'default spacing mm');
close(base.spacingIn, 0.082, 'default spacing in');
close(base.groundSpacingM, 50, 'default ground spacing');
assert.equal(base.legible, true);
close(base.requiredIntervalM, 2.4, 'default required interval');
assert.equal(base.smallestLegibleIntervalM, 5);
assert.equal(base.contourCount, 31);
close(base.indexIntervalM, 50, 'default index interval');
assert.equal(base.table.length, 11, 'eleven standard intervals');
assert.deepEqual(base.table[0], { interval: 0.5, spacingMm: 0.1, spacingIn: 0.004, legible: false });
assert.deepEqual(base.table[10], { interval: 500, spacingMm: 104.17, spacingIn: 4.101, legible: true });
assert.equal(run({}).spacingMm, base.spacingMm, 'an empty input falls back to DEFAULTS');

// ---- Spacing scales with the interval, the scale and the slope.
const doubled = run({ interval: '20' });
close(doubled.spacingMm, 4.17, 'twice the interval is twice the spacing');
const halved = run({ scale: '48000' });
close(halved.spacingMm, base.spacingMm / 2, 'twice the scale halves the spacing');
const steeper = run({ slope: '40' });
close(steeper.spacingMm, base.spacingMm / 2, 'twice the grade halves the spacing');
const doubledRelief = run({ relief: '600' });
assert.equal(doubledRelief.contourCount, 61, 'twice the relief adds ten contours');
const justUnder = run({ relief: '299' });
assert.equal(justUnder.contourCount, 30, 'a relief just under a multiple drops one contour');

// ---- The legibility floor moves up to the next standard interval.
const tight = run({ scale: '50000', interval: '10', slope: '100', relief: '800' });
close(tight.spacingMm, 0.2, 'a 1:50,000 100% sheet prints 0.2 mm');
assert.equal(tight.legible, false);
close(tight.requiredIntervalM, 25, 'a 0.5 mm floor needs 25 m');
assert.equal(tight.smallestLegibleIntervalM, 25, 'the standard interval that clears the floor');
const floor = run({ minSpacing: '2' });
assert.equal(floor.legible, true, '2.08 mm clears a 2 mm floor');
assert.equal(floor.smallestLegibleIntervalM, 10, 'a 2 mm floor needs the 10 m interval itself');
const exact = run({ scale: '5000', interval: '0.5', slope: '20', relief: '10', minSpacing: '0.5' });
assert.equal(exact.legible, true, 'spacing exactly at the floor is legible');
assert.equal(exact.smallestLegibleIntervalM, 0.5, 'the floor interval itself qualifies');
const none = run({ scale: '1000000', interval: '100', slope: '200', relief: '9000', minSpacing: '5' });
assert.equal(none.legible, false);
assert.equal(none.smallestLegibleIntervalM, null, 'no standard interval clears a 5 mm floor at 1:1,000,000 on a 200% grade');

// ---- A comma decimal is accepted, as elsewhere on the site.
const comma = run({ slope: '12,5' });
close(comma.slopeGrade, 12.5, 'comma decimal grade');
close(comma.spacingMm, 3.33, 'comma decimal spacing');

// ---- Independent vectors, computed from the same trigonometry.
const VECTORS = [
  { scale: '24000', interval: '10', slope: '20', relief: '300', spacing: 2.08, ground: 50, contours: 31 },
  { scale: '50000', interval: '20', slope: '10', relief: '500', spacing: 4, ground: 200, contours: 26 },
  { scale: '10000', interval: '5', slope: '40', relief: '150', spacing: 1.25, ground: 12.5, contours: 31 },
  { scale: '250000', interval: '100', slope: '5', relief: '1200', spacing: 8, ground: 2000, contours: 13 },
  { scale: '500', interval: '1', slope: '100', relief: '10', spacing: 2, ground: 1, contours: 11 },
  { scale: '100000', interval: '50', slope: '25', relief: '450', spacing: 2, ground: 200, contours: 10 },
];
for (const vector of VECTORS) {
  const result = run({ scale: vector.scale, interval: vector.interval, slope: vector.slope, relief: vector.relief });
  close(result.spacingMm, vector.spacing, 'vector spacing ' + vector.scale);
  close(result.groundSpacingM, vector.ground, 'vector ground ' + vector.scale);
  assert.equal(result.contourCount, vector.contours, 'vector contours ' + vector.scale);
}

// ---- Every setting is validated against its own range.
assert.equal(failure({ scale: '' }), 'Enter the map scale.');
assert.equal(failure({ scale: '1:24000' }), 'Map scale must be a number from 100 to 1,000,000 (1:N).');
assert.equal(failure({ scale: '99' }), 'Map scale must be a number from 100 to 1,000,000 (1:N).');
assert.equal(failure({ scale: '1000001' }), 'Map scale must be a number from 100 to 1,000,000 (1:N).');
assert.equal(failure({ interval: '' }), 'Enter the contour interval.');
assert.equal(failure({ interval: '0' }), 'Contour interval must be a number from 0.1 to 1,000 m.');
assert.equal(failure({ interval: '1001' }), 'Contour interval must be a number from 0.1 to 1,000 m.');
assert.equal(failure({ slope: '' }), 'Enter the steepest slope as a percent grade.');
assert.equal(failure({ slope: '0' }), 'Steepest slope must be a percent grade from 0.5 to 200.');
assert.equal(failure({ slope: '201' }), 'Steepest slope must be a percent grade from 0.5 to 200.');
assert.equal(failure({ slope: '-5' }), 'Steepest slope must be a percent grade from 0.5 to 200.');
assert.equal(failure({ relief: '' }), 'Enter the relief shown on the sheet.');
assert.equal(failure({ relief: '0' }), 'Relief must be a number from 1 to 9,000 m.');
assert.equal(failure({ relief: '9001' }), 'Relief must be a number from 1 to 9,000 m.');
assert.equal(failure({ minSpacing: '' }), 'Enter the smallest legible spacing.');
assert.equal(failure({ minSpacing: '0' }), 'Smallest legible spacing must be a number from 0.1 to 5 mm.');
assert.equal(failure({ minSpacing: '6' }), 'Smallest legible spacing must be a number from 0.1 to 5 mm.');
assert.equal(failure({ scale: 'abc' }), 'Map scale must be a number from 100 to 1,000,000 (1:N).');

// ---- The published catalog cases replay exactly.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');
assert.equal(record.name, 'Contour Interval Planner');
assert.equal(record.category, 'Geography');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.deepEqual(record.sources, [], 'bespoke cartographic trigonometry carries no citation');
assert.equal(record.testCases.length, 33, '33 catalog cases');
assert.equal(record.testCases.filter((entry) => entry.kind === 'golden').length, 9);
assert.equal(record.testCases.filter((entry) => entry.kind === 'boundary').length, 9);
assert.equal(record.testCases.filter((entry) => entry.kind === 'validation').length, 15);

for (const testCase of record.testCases) {
  const input = {};
  for (const key of Object.keys(testCase.input)) input[key] = testCase.input[key];
  if (testCase.expectedError) {
    assert.equal(failure(input), testCase.expectedError, 'refusal: ' + testCase.name);
    continue;
  }
  const result = run(input);
  for (const key of Object.keys(testCase.expected)) {
    const expected = testCase.expected[key];
    if (expected === null) {
      assert.equal(result[key], null, testCase.name + ' ' + key + ' is null');
    } else if (typeof expected === 'number') {
      close(result[key], expected, testCase.name + ' ' + key);
    } else {
      assert.equal(result[key], expected, testCase.name + ' ' + key);
    }
  }
}

// ---- One slug, one name, one alias.
const names = new Map();
for (const tool of catalog.tools) {
  for (const value of [tool.name, ...(tool.aliases || [])]) {
    const key = value.toLowerCase();
    if (!names.has(key)) names.set(key, new Set());
    names.get(key).add(tool.slug);
  }
}
for (const value of [record.name, ...record.aliases]) {
  const owners = names.get(value.toLowerCase());
  assert.equal(owners.size, 1, 'name or alias belongs to one tool: ' + value);
  assert.ok(owners.has(slug), 'name or alias belongs to this tool: ' + value);
}
assert.equal(record.aliases.length, 8);
assert.ok(!catalog.tools.some((tool) => /contour-interval/.test(tool.slug) && tool.slug !== slug),
  'no second contour interval tool');
assert.ok(!catalog.tools.some((tool) => tool.slug === 'contour-spacing-calculator'),
  'no older spelling of the slug');

// ---- Page contract.
assert.ok(/<h1>Contour Interval Planner<\/h1>/.test(html), 'heading');
assert.ok(/<form id="contour-form" novalidate>/.test(html), 'form');
for (const id of ['contour-form', 'in-scale', 'in-interval', 'in-slope', 'in-relief', 'in-mins',
  'err', 'out', 'reset', 'go']) {
  assert.ok(html.includes('id="' + id + '"'), 'element id: ' + id);
}
for (const label of ['Map scale, 1 : N', 'Contour interval', 'Steepest slope on the sheet',
  'Relief shown on the sheet', 'Smallest legible spacing']) {
  assert.ok(html.includes('>' + label + '</label>'), 'label: ' + label);
}
assert.ok(/<button type="submit" class="primary" id="go">Check the contour spacing<\/button>/.test(html), 'submit button');
assert.ok(/<button type="button" id="reset">Reset<\/button>/.test(html), 'reset button');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'the error line is announced');
assert.ok(/no storage, uploads or network access/.test(html), 'the note states local only');
assert.ok(!/https?:\/\//.test(html), 'no off-site links or requests');
assert.ok(!/<script[^>]+src="(?!\/assets\/)/.test(html), 'only local scripts');
assert.ok(!/\son(click|input|change|submit|keydown)=/.test(html), 'no inline event handlers');
assert.equal(html.match(/<script/g).length, 3, 'theme init, shared app and the tool script');
const ids = html.match(/\bid="[^"]+"/g).map((value) => value.slice(4, -1));
assert.equal(new Set(ids).size, ids.length, 'no duplicate ids');
for (const input of html.match(/<input\b[^>]*>/g)) {
  assert.ok(/aria-describedby="/.test(input), 'every input describes its unit');
}
assert.ok(/Smallest legible standard interval/.test(html), 'the legible interval row is rendered');
assert.ok(/<title>Contour Interval Planner — Virtual Tools<\/title>/.test(html), 'document title');

console.log(`${slug}: ${record.testCases.length} catalog cases, ${VECTORS.length} independent vectors, ` +
  'legibility floor, standard table, refusals and page contract ok');
