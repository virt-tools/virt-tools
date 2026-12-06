/* Sharpening angle calculator: the four measurement modes, unit handling, the
   lift guide, the catalog cases and the page's offline, no-storage contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'sharpening-angle-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* sharpening-angle-core:start */';
const endMarker = '/* sharpening-angle-core:end */';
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
vm.runInContext(core + '\nmodule.exports = SharpeningAngleCore;', sandbox);
const C = sandbox.module.exports;

const RAD = Math.PI / 180;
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
assert.deepEqual(Object.keys(C).sort(), ['DEFAULTS', 'GUIDE_ANGLES', 'MAX_ANGLE', 'MAX_IN', 'MAX_MM',
  'MIN_ANGLE', 'MIN_IN', 'MIN_MM', 'MM_PER_IN', 'calculate']);
assert.equal(C.MM_PER_IN, 25.4);
assert.equal(C.MIN_MM, 0.5);
assert.equal(C.MAX_MM, 300);
assert.equal(C.MIN_IN, 0.02);
assert.equal(C.MAX_IN, 12);
assert.equal(C.MIN_ANGLE, 1);
assert.equal(C.MAX_ANGLE, 45);
assert.deepEqual(plain(C.GUIDE_ANGLES), [10, 15, 17, 20, 22.5, 25, 30]);
assert.deepEqual(plain(C.DEFAULTS), { mode: 'angle', units: 'mm', height: 40, lift: 12.5, angle: 20,
  thickness: 2.5, bevel: 4, wedge: 10, distance: 30 });

// ---- Defaults: a 40 mm blade with 12.5 mm under the spine.
const base = run({});
assert.equal(base.mode, 'angle');
assert.equal(base.units, 'mm');
close(base.perSideDeg, 18.21, 'default angle');
close(base.includedDeg, 36.42, 'default included');
close(base.heightMm, 40, 'default height mm');
close(base.heightIn, 1.575, 'default height in');
close(base.liftMm, 12.5, 'default lift mm');
close(base.liftIn, 0.492, 'default lift in');
close(base.ratio, 0.3125, 'default ratio');
assert.equal(base.guide.length, 7, 'seven guide angles');
assert.equal(base.stockMm, null);
assert.equal(base.bevelMm, null);
assert.equal(base.wedgeMm, null);
assert.equal(base.distanceMm, null);
assert.deepEqual(base.guide[0], { angle: 10, liftMm: 6.946, liftIn: 0.273, lift: 6.946 });
assert.deepEqual(base.guide[6], { angle: 30, liftMm: 20, liftIn: 0.787, lift: 20 });
assert.equal(run({}).perSideDeg, base.perSideDeg, 'an empty input falls back to DEFAULTS');

// ---- Angle from a measured lift, across both units.
const chef = run({ mode: 'angle', units: 'mm', height: '50', lift: '13' });
close(chef.perSideDeg, 15.07, 'chef angle');
close(chef.includedDeg, 30.14, 'chef included');
const inches = run({ mode: 'angle', units: 'in', height: '1.5', lift: '0.25' });
close(inches.perSideDeg, 9.59, 'inch angle');
close(inches.heightMm, 38.1, 'inch height converted');
close(inches.liftMm, 6.35, 'inch lift converted');

// ---- The angle is a ratio, so the unit must not change it.
const metric = run({ mode: 'angle', units: 'mm', height: '25.4', lift: '6.35' });
const imperial = run({ mode: 'angle', units: 'in', height: '1', lift: '0.25' });
close(imperial.perSideDeg, metric.perSideDeg, 'unit invariance');
close(imperial.includedDeg, metric.includedDeg, 'unit invariant included angle');

// ---- Lift for a target angle, and the round trip back to the angle.
for (const height of [40, 300]) {
  for (let angle = 2; angle <= 44; angle += 2) {
    const lift = run({ mode: 'lift', units: 'mm', height: String(height), angle: String(angle) });
    close(lift.liftMm, roundTo(height * Math.sin(angle * RAD), 3), 'lift ' + height + '/' + angle);
    close(lift.perSideDeg, angle, 'target angle ' + angle);
    const back = run({ mode: 'angle', units: 'mm', height: String(height), lift: String(lift.liftMm) });
    close(back.perSideDeg, angle, 'round trip ' + height + '/' + angle);
  }
}
const twenty = run({ mode: 'lift', units: 'in', height: '2', angle: '20' });
close(twenty.liftIn, 0.684, 'inch lift');
close(twenty.liftMm, 17.375, 'inch lift in mm');
close(twenty.perSideDeg, 20, 'inch target angle');
assert.equal(twenty.guide.length, 7);
assert.equal(twenty.guide[3].lift, 0.684, 'the guide follows the chosen unit');

// ---- Grind bevel: half the stock over the bevel width.
const scandi = run({ mode: 'grind', units: 'mm', thickness: '3', bevel: '12' });
close(scandi.perSideDeg, 7.13, 'scandi bevel');
close(scandi.includedDeg, 14.25, 'scandi included');
close(scandi.stockMm, 3, 'scandi stock');
close(scandi.bevelMm, 12, 'scandi bevel width');
assert.equal(scandi.liftMm, null, 'no lift without a blade height');
assert.equal(scandi.ratio, null, 'no lift ratio without a blade height');
assert.equal(scandi.guide.length, 0, 'no guide without a blade height');
for (const thickness of [0.5, 1.2, 2.5, 4, 8]) {
  for (let angle = 2; angle <= 44; angle += 3) {
    const bevel = (thickness / 2) / Math.tan(angle * RAD);
    if (bevel < 0.5) continue;
    const result = run({ mode: 'grind', units: 'mm', thickness: String(thickness), bevel: String(roundTo(bevel, 4)) });
    close(result.perSideDeg, angle, 'grind round trip ' + thickness + '/' + angle);
  }
}
const flat = run({ mode: 'grind', units: 'in', thickness: '0.1', bevel: '0.5' });
close(flat.stockMm, 2.54, 'inch stock');
close(flat.bevelMm, 12.7, 'inch bevel');
close(flat.perSideDeg, 5.71, 'inch grind angle');

// ---- A wedge under the spine is a tangent.
const wedge = run({ mode: 'wedge', units: 'mm', wedge: '10', distance: '30' });
close(wedge.perSideDeg, 18.43, 'wedge angle');
close(wedge.includedDeg, 36.87, 'wedge included');
close(wedge.wedgeMm, 10, 'wedge thickness');
close(wedge.distanceMm, 30, 'wedge distance');
assert.equal(wedge.liftMm, null);
for (const distance of [10, 30, 120, 300]) {
  for (let angle = 2; angle <= 44; angle += 4) {
    const thickness = distance * Math.tan(angle * RAD);
    if (thickness < 0.5) continue;
    const result = run({ mode: 'wedge', units: 'mm', wedge: String(roundTo(thickness, 4)), distance: String(distance) });
    close(result.perSideDeg, angle, 'wedge round trip ' + distance + '/' + angle);
  }
}

// ---- Every measurement is validated against its own unit range.
assert.equal(failure({ mode: 'angle', units: 'mm', height: '', lift: '12.5' }), 'Enter the blade height.');
assert.equal(failure({ mode: 'angle', units: 'mm', height: '40', lift: '' }), 'Enter the spine lift.');
assert.equal(failure({ mode: 'angle', units: 'mm', height: 'forty', lift: '12.5' }),
  'Blade height must be a number from 0.5 to 300 mm.');
assert.equal(failure({ mode: 'angle', units: 'mm', height: '0.4', lift: '0.2' }),
  'Blade height must be a number from 0.5 to 300 mm.');
assert.equal(failure({ mode: 'angle', units: 'mm', height: '301', lift: '12.5' }),
  'Blade height must be a number from 0.5 to 300 mm.');
assert.equal(failure({ mode: 'angle', units: 'in', height: '40', lift: '12.5' }),
  'Blade height must be a number from 0.02 to 12 in.');
assert.equal(failure({ mode: 'angle', units: 'mm', height: '40', lift: '-3' }),
  'Spine lift must be a number from 0.5 to 300 mm.');
assert.equal(failure({ mode: 'angle', units: 'mm', height: '40', lift: '40' }),
  'The spine lift must be less than the blade height.');
assert.equal(failure({ mode: 'lift', units: 'mm', height: '40', angle: '' }), 'Enter the angle per side.');
assert.equal(failure({ mode: 'lift', units: 'mm', height: '40', angle: '0' }),
  'The angle per side must be a number from 1 to 45 degrees.');
assert.equal(failure({ mode: 'lift', units: 'mm', height: '40', angle: '45.5' }),
  'The angle per side must be a number from 1 to 45 degrees.');
assert.equal(failure({ mode: 'grind', units: 'mm', thickness: '', bevel: '4' }), 'Enter the blade stock thickness.');
assert.equal(failure({ mode: 'grind', units: 'mm', thickness: '2.5', bevel: '' }), 'Enter the bevel width.');
assert.equal(failure({ mode: 'grind', units: 'mm', thickness: '20', bevel: '5' }),
  'That stock thickness and bevel width give over 45 degrees per side; check both measurements.');
assert.equal(failure({ mode: 'wedge', units: 'mm', wedge: '', distance: '30' }), 'Enter the wedge thickness.');
assert.equal(failure({ mode: 'wedge', units: 'mm', wedge: '10', distance: '' }), 'Enter the distance from the edge.');
assert.equal(failure({ mode: 'wedge', units: 'mm', wedge: '30', distance: '10' }),
  'That wedge at that distance gives over 45 degrees per side; move it further from the edge.');
assert.equal(failure({ mode: 'steep', units: 'mm', height: '40', lift: '12.5' }),
  'Choose a measurement mode: spine lift to angle, angle to spine lift, stock and bevel, or a wedge under the spine.');
assert.equal(failure({ mode: 'angle', units: 'cm', height: '40', lift: '12.5' }),
  'Choose millimetres or inches.');
assert.equal(failure({ mode: 'angle', units: 'mm', height: '40', lift: '39.999' }),
  'That lift gives over 45 degrees per side; measure the blade height again or enter the angle you want.',
  'a lift near the blade height is refused as an unusable angle');

// ---- A comma decimal is accepted, as elsewhere on the site.
const comma = run({ mode: 'angle', units: 'mm', height: '40', lift: '12,5' });
close(comma.perSideDeg, 18.21, 'comma decimal');

// ---- Independent vectors, computed in Python from the same right triangles.
const VECTORS = [
  { mode: 'angle', units: 'mm', height: '40', lift: '12.5', perSide: 18.21, included: 36.42 },
  { mode: 'angle', units: 'mm', height: '50', lift: '13', perSide: 15.07, included: 30.14 },
  { mode: 'angle', units: 'mm', height: '210', lift: '60', perSide: 16.6, included: 33.2 },
  { mode: 'lift', units: 'mm', height: '40', angle: '20', perSide: 20, included: 40 },
  { mode: 'lift', units: 'mm', height: '300', angle: '45', perSide: 45, included: 90 },
  { mode: 'grind', units: 'mm', thickness: '2.5', bevel: '4', perSide: 17.35, included: 34.71 },
  { mode: 'grind', units: 'mm', thickness: '8', bevel: '4', perSide: 45, included: 90 },
  { mode: 'wedge', units: 'mm', wedge: '10', distance: '30', perSide: 18.43, included: 36.87 },
  { mode: 'wedge', units: 'in', wedge: '1', distance: '4', perSide: 14.04, included: 28.07 },
];
for (const vector of VECTORS) {
  const input = {};
  for (const key of ['mode', 'units', 'height', 'lift', 'angle', 'thickness', 'bevel', 'wedge', 'distance']) {
    if (vector[key] !== undefined) input[key] = vector[key];
  }
  const result = run(input);
  close(result.perSideDeg, vector.perSide, 'vector ' + vector.mode + ' per side');
  close(result.includedDeg, vector.included, 'vector ' + vector.mode + ' included');
}

// ---- The published catalog cases replay exactly.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');
assert.equal(record.name, 'Sharpening Angle Calculator');
assert.equal(record.category, 'Crafts & Hobbies');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.deepEqual(record.sources, [], 'bespoke trigonometry carries no citation');
assert.equal(record.testCases.length, 34, '34 catalog cases');
assert.equal(record.testCases.filter((entry) => entry.kind === 'golden').length, 9);
assert.equal(record.testCases.filter((entry) => entry.kind === 'boundary').length, 7);
assert.equal(record.testCases.filter((entry) => entry.kind === 'validation').length, 18);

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

// ---- A slug, name or alias lives in one place.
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
assert.equal(record.aliases.length, 12);
assert.ok(!catalog.tools.some((tool) => /(^|-)(sharp|hone|whet)/.test(tool.slug) && tool.slug !== slug),
  'no second sharpening tool');
assert.ok(!catalog.tools.some((tool) => tool.slug === 'knife-sharpening-angle-calculator'),
  'no older spelling of the slug');

// ---- Page contract.
assert.ok(/<h1>Sharpening Angle Calculator<\/h1>/.test(html), 'heading');
assert.ok(/<form id="angle-form" novalidate>/.test(html), 'form');
for (const id of ['angle-form', 'in-mode', 'in-units', 'in-height', 'in-lift', 'in-angle',
  'in-thickness', 'in-bevel', 'in-wedge', 'in-distance', 'err', 'out', 'reset', 'go']) {
  assert.ok(html.includes('id="' + id + '"'), 'element id: ' + id);
}
for (const label of ['What do you know?', 'Units', 'Blade height, spine to edge',
  'Spine lift above the stone', 'Angle per side', 'Blade stock thickness',
  'Bevel width, edge to shoulder', 'Wedge thickness', 'Wedge to edge distance']) {
  assert.ok(html.includes('>' + label + '</label>'), 'label: ' + label);
}
assert.ok(/<button type="submit" class="primary" id="go">Work out the angle<\/button>/.test(html), 'submit button');
assert.ok(/<button type="button" id="reset">Reset<\/button>/.test(html), 'reset button');
assert.ok(/<option value="angle">Spine lift &rarr; angle<\/option>/.test(html), 'the lift mode is the default');
assert.ok(/<option value="mm">Millimetres<\/option>/.test(html), 'millimetres are the default');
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
assert.ok(/Lift as a share of the blade/.test(html), 'the share row is rendered');
assert.ok(/<title>Sharpening Angle Calculator — Virtual Tools<\/title>/.test(html), 'document title');

console.log(`${slug}: ${record.testCases.length} catalog cases, ${VECTORS.length} independent vectors, ` +
  'mode round trips, refusals and page contract ok');
