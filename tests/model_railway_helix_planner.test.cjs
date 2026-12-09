/* Model railway helix planner: catalog replay, an independent spiral reference,
   the clearance and steep-grade warnings, refusals and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'model-railway-helix-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* helix-core:start */';
const endMarker = '/* helix-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = HelixCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.run(input));
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};
const near = (actual, expected, label, tolerance) => {
  const limit = tolerance === undefined ? 0.006 : tolerance;
  assert.ok(Math.abs(actual - expected) < limit, label + ': ' + actual + ' vs ' + expected);
};

// ---- An independent reference written straight from the geometry: a circle
// of radius R, a climb of g percent of the circumference per turn, whole turns
// rounded up, and the inclined length of the track.
function reference({ mode, unit, radius, rise, grade, turns }) {
  const factor = { mm: 1, cm: 10, in: 25.4 }[unit];
  const R = Number(radius) * factor;
  const H = Number(rise) * factor;
  const circle = 2 * Math.PI * R;
  let g;
  let climb;
  let laps;
  if (mode === 'grade') {
    laps = Number(turns);
    climb = H / laps;
    g = 100 * climb / circle;
  } else {
    g = Number(grade);
    climb = circle * g / 100;
    laps = H / climb;
  }
  const whole = Math.max(1, mode === 'grade' ? laps : Math.ceil(laps - 1e-9));
  const perTurn = Math.hypot(circle, climb);
  return {
    circle, climb, gradePct: g, exact: laps, whole, perTurn,
    total: whole * perTurn, achieved: whole * climb,
    straight: 100 * H / g, angle: Math.atan(g / 100) * 180 / Math.PI
  };
}

// ---- Exported contract.
assert.equal(C.LIMITS.radiusMax, 100000);
assert.equal(C.LIMITS.gradeMax, 25);
assert.deepEqual(plain(C.UNITS), { mm: 1, cm: 10, 'in': 25.4 });
assert.equal(typeof C.MESSAGES.steep, 'string');
assert.deepEqual(plain(Object.keys(C)).sort(), ['LIMITS', 'MESSAGES', 'UNITS', 'parseNumber', 'roundTo', 'run']);

const base = { mode: 'turns', unit: 'mm', radius: '600', rise: '400', grade: '2.5', clearance: '' };

// ---- Hand-worked default: 2 pi x 600 = 3,769.9 mm a turn, 2.5% of that is
// 94.2 mm, so 400 mm needs 4.2441 turns and five whole turns gain 471.2 mm.
const standard = run(base);
assert.equal(standard.mode, 'turns');
assert.equal(standard.radiusMm, 600);
assert.equal(standard.circumferenceMm, 3769.9);
assert.equal(standard.climbPerTurnMm, 94.2);
assert.equal(standard.turnsExact, 4.2441);
assert.equal(standard.turnsWhole, 5);
assert.equal(standard.trackPerTurnMm, 3771.1);
assert.equal(standard.trackTotalMm, 18855.4);
assert.equal(standard.achievedRiseMm, 471.2);
assert.equal(standard.surplusMm, 71.2);
assert.equal(standard.gradePct, 2.5);
assert.equal(standard.angleDeg, 1.43);
assert.equal(standard.straightRunMm, 16000);
assert.equal(standard.footprintDiameterMm, 1200);
assert.equal(standard.clearanceMm, null);
assert.deepEqual(standard.warnings, []);

// ---- Four turns for the same climb raise the grade to 2.65%.
const fourTurns = run({ mode: 'grade', unit: 'mm', radius: '600', rise: '400', turns: '4', clearance: '' });
assert.equal(fourTurns.gradePct, 2.65);
assert.equal(fourTurns.climbPerTurnMm, 100);
assert.equal(fourTurns.turnsWhole, 4);
assert.equal(fourTurns.trackTotalMm, 15084.9);
assert.equal(fourTurns.surplusMm, 0);
assert.deepEqual(fourTurns.warnings, []);

// ---- Units: the same 24 in radius is 609.6 mm, and the lengths convert back.
const inches = run({ mode: 'turns', unit: 'in', radius: '24', rise: '16', grade: '2.5', clearance: '' });
assert.equal(inches.radiusMm, 609.6);
assert.equal(inches.riseMm, 406.4);
assert.equal(inches.radius, 24);
assert.equal(inches.rise, 16);
assert.equal(inches.footprintDiameterMm, 1219.2);
assert.equal(inches.turnsWhole, 5);
const centimetres = run({ mode: 'turns', unit: 'cm', radius: '60', rise: '40', grade: '3', clearance: '' });
assert.equal(centimetres.radiusMm, 600);
assert.equal(centimetres.climbPerTurnMm, 113.1);
assert.equal(centimetres.turnsWhole, 4);

// ---- Warnings: a 5% grade is steep, and a climb under the clearance collides.
const steep = run(Object.assign({}, base, { grade: '5' }));
assert.match(steep.warnings.join(' '), /^A 5% grade is steep for most model railways/);
const tight = run(Object.assign({}, base, { clearance: '120' }));
assert.equal(tight.warnings.length, 1);
assert.match(tight.warnings[0], /Each turn climbs 94\.2 mm, which is less than the 120 mm clearance you entered/);
const roomy = run(Object.assign({}, base, { clearance: '90' }));
assert.deepEqual(roomy.warnings, [], '90 mm of clearance is less than the 94.2 mm climb');
const underTurn = run({ mode: 'turns', unit: 'mm', radius: '100000', rise: '100000', grade: '25', clearance: '' });
assert.equal(underTurn.turnsWhole, 1);
assert.equal(underTurn.warnings.length, 2, 'steep and under one turn');
assert.match(underTurn.warnings.join(' '), /One turn already climbs more than the height you need/);

// ---- Seeded sweep against the reference in both directions and all units.
let seed = 20261130;
const random = () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296;
};
const units = ['mm', 'cm', 'in'];
let swept = 0;
for (let trial = 0; trial < 150; trial += 1) {
  const unit = units[trial % 3];
  const factor = { mm: 1, cm: 10, in: 25.4 }[unit];
  const radiusMm = 40 + random() * 2400;
  const riseMm = 5 + random() * 1200;
  const gradePct = 0.2 + random() * 7;
  const turns = 0.5 + random() * 20;
  const radius = (radiusMm / factor).toFixed(2);
  const rise = (riseMm / factor).toFixed(2);
  const mode = trial % 2 === 0 ? 'turns' : 'grade';
  const input = { mode, unit, radius, rise, clearance: '' };
  if (mode === 'turns') input.grade = gradePct.toFixed(2);
  else input.turns = turns.toFixed(2);
  const expected = reference(input);
  const result = run(input);
  near(result.climbPerTurnMm, expected.climb, 'sweep climb, trial ' + trial, 0.06);
  near(result.gradePct, expected.gradePct, 'sweep grade, trial ' + trial, 0.006);
  near(result.turnsExact, expected.exact, 'sweep exact turns, trial ' + trial, 0.0006);
  assert.equal(result.turnsWhole, Math.round(expected.whole * 100) / 100, 'sweep whole turns, trial ' + trial);
  near(result.trackPerTurnMm, expected.perTurn, 'sweep per turn, trial ' + trial, 0.06);
  near(result.trackTotalMm, expected.total, 'sweep total, trial ' + trial, 0.12);
  near(result.achievedRiseMm, expected.achieved, 'sweep achieved, trial ' + trial, 0.06);
  near(result.straightRunMm, expected.straight, 'sweep straight run, trial ' + trial, 0.12);
  near(result.angleDeg, expected.angle, 'sweep angle, trial ' + trial, 0.006);
  near(result.footprintDiameterMm, 2 * Number(radius) * factor, 'sweep footprint, trial ' + trial, 0.2);
  assert.ok(result.trackTotalMm >= result.achievedRiseMm, 'the track is longer than the climb, trial ' + trial);
  assert.ok(result.trackTotalMm >= result.circumferenceMm, 'the track exceeds one flat turn, trial ' + trial);
  assert.ok(result.trackPerTurnMm >= result.circumferenceMm, 'the incline lengthens the turn, trial ' + trial);
  assert.ok(result.surplusMm >= 0, 'whole turns never fall short, trial ' + trial);
  if (mode === 'turns') {
    assert.ok(result.achievedRiseMm >= Number(rise), 'the whole turns reach the height, trial ' + trial);
    assert.ok(result.surplusMm < result.climbPerTurnMm + 0.06, 'and by less than one more turn, trial ' + trial);
  }
  swept += 1;
}
assert.equal(swept, 150);

// ---- Refusals stay specific.
assert.equal(failure(Object.assign({}, base, { radius: '' })), 'Radius is empty; enter a number in mm.');
assert.equal(failure(Object.assign({}, base, { radius: '1,200' })),
  'Radius contains a thousands separator; write 1000, not 1,000.');
assert.equal(failure(Object.assign({}, base, { grade: '2e1' })), 'Grade uses an exponent; write a plain decimal number such as 1.2.');
assert.equal(failure(Object.assign({}, base, { rise: '-400' })), 'Height to climb cannot be negative.');
assert.equal(failure(Object.assign({}, base, { radius: '6.0.0' })), 'Radius has more than one decimal point.');
assert.equal(failure(Object.assign({}, base, { radius: 'wide' })), 'Radius must be a plain decimal number, not "wide".');
assert.equal(failure(Object.assign({}, base, { radius: '9' })), 'Radius must be between 10 and 100000 mm.');
assert.equal(failure(Object.assign({}, base, { radius: '100001' })), 'Radius must be between 10 and 100000 mm.');
assert.equal(failure(Object.assign({}, base, { rise: '0' })), 'Height to climb must be between 1 and 100000 mm.');
assert.equal(failure(Object.assign({}, base, { grade: '0' })), 'Grade must be between 0.1 and 25 %.');
assert.equal(failure(Object.assign({}, base, { grade: '26' })), 'Grade must be between 0.1 and 25 %.');
assert.equal(failure(Object.assign({}, base, { mode: 'grade', turns: '0.1' })),
  'Turns available must be between 0.25 and 500 turns.');
assert.equal(failure(Object.assign({}, base, { mode: 'grade', turns: '501' })),
  'Turns available must be between 0.25 and 500 turns.');
assert.equal(failure(Object.assign({}, base, { clearance: '0' })),
  'Minimum clearance must be between 1 and 100000 mm.');
assert.equal(failure(Object.assign({}, base, { unit: 'ft' })), 'Choose millimetres, centimetres or inches.');
assert.equal(failure(Object.assign({}, base, { mode: 'pitch' })), 'Choose whether to work out the turns or the grade.');

// ---- Limits are inclusive and the mode and unit defaults hold.
assert.equal(run({ mode: 'turns', unit: 'mm', radius: '10', rise: '1', grade: '0.1' }).turnsWhole, 16);
assert.equal(run({ mode: 'turns', unit: 'mm', radius: '100000', rise: '100000', grade: '25' }).turnsWhole, 1);
assert.equal(run({ mode: 'grade', unit: 'mm', radius: '600', rise: '400', turns: '0.25' }).gradePct, 42.44);
assert.equal(run({ mode: 'grade', unit: 'mm', radius: '600', rise: '400', turns: '500' }).turnsWhole, 500);
assert.equal(run({ radius: '600', rise: '400', grade: '2.5' }).mode, 'turns', 'the mode defaults to turns');
assert.equal(run({ radius: '600', rise: '400', grade: '2.5' }).unit, 'mm', 'the unit defaults to millimetres');
assert.equal(run({ mode: 'turns', unit: 'mm', radius: '600', rise: '400', grade: '2.5', clearance: '1' }).clearanceMm, 1,
  'the clearance bound is inclusive');

// ---- Catalog replay.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');
assert.equal(record.name, 'Model Railway Helix Planner');
assert.equal(record.category, 'Crafts & Hobbies');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.deepEqual(record.sources, [], 'helix geometry, so no citation is invented');
assert.equal(record.testCases.length, 23, '23 catalog cases');
assert.equal(record.testCases.filter((entry) => entry.kind === 'golden').length, 6);
assert.equal(record.testCases.filter((entry) => entry.kind === 'boundary').length, 5);
assert.equal(record.testCases.filter((entry) => entry.kind === 'validation').length, 12);

for (const testCase of record.testCases) {
  const input = Object.assign({}, testCase.input);
  if (testCase.expectedError) {
    assert.equal(failure(input), testCase.expectedError, 'refusal: ' + testCase.name);
    continue;
  }
  const result = run(input);
  for (const key of Object.keys(testCase.expected)) {
    if (key === 'mode' || key === 'unit') {
      assert.equal(result[key], testCase.expected[key], testCase.name + ' ' + key);
      continue;
    }
    near(result[key], testCase.expected[key], testCase.name + ' ' + key, key === 'turnsWhole' ? 0.006 : 0.06);
  }
}

// ---- The catalog is the single place a slug, name or alias may live.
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

// ---- Catalog totals and the category this tool joins.
assert.equal(catalog.tools.length, 2834, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2573, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Crafts & Hobbies').length, 71, 'Crafts & Hobbies count');

// ---- Page contract.
assert.ok(/<h1>Model Railway Helix Planner<\/h1>/.test(html), 'heading');
assert.ok(/<form id="helix-form" novalidate>/.test(html), 'form');
for (const id of ['mode', 'unit', 'radius', 'rise', 'grade', 'turns', 'clearance', 'turns-field',
  'radius-label', 'rise-label', 'clearance-label', 'err', 'run', 'status', 'out', 'headline', 'stats', 'notes', 'warn']) {
  assert.ok(html.includes('id="' + id + '"'), 'element id: ' + id);
}
for (const label of ['Work out', 'Units for lengths', 'Radius to the track centreline (mm)',
  'Height to climb (mm)', 'Grade (%)', 'Turns available', 'Minimum clearance per turn (mm, optional)']) {
  assert.ok(html.includes('>' + label + '</label>'), 'label: ' + label);
}
for (const option of ['Turns from the grade', 'Grade from the turns', 'Millimetres', 'Centimetres', 'Inches']) {
  assert.ok(html.includes('>' + option + '</option>'), 'option: ' + option);
}
assert.ok(/<button type="submit" id="run">Work out the helix<\/button>/.test(html), 'submit button');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/\[hidden\]\{display:none !important\}/.test(html), 'hidden panels stay hidden');
assert.ok(/rounded up to a whole number of turns/.test(html), 'the method note states the whole-turn rounding');
assert.ok(/square root of \(2&pi;R\)&sup2;/.test(html), 'the method note states the inclined length');
assert.ok(/10 to 100,000 mm/.test(html), 'the radius range is stated');
assert.ok(/Nothing here models the transition/.test(html), 'the method note lists what is excluded');
assert.ok(!/https?:\/\//.test(html), 'no off-site links or requests');
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'no inline event handlers');
