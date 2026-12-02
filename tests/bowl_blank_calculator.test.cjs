/* bowl blank calculator: an independent sizing oracle, the page's catalog
   cases, the round-trip between the two directions, and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'bowl-blank-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* bowl-blank-core:start */';
const endMarker = '/* bowl-blank-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn BowlBlankCore;\n})()',
  { filename: 'bowl-blank-core.js' });
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const near = (actual, expected, label, eps = 1e-6) => {
  assert.ok(Math.abs(actual - expected) <= eps * Math.max(1, Math.abs(expected)),
    `${label}: expected ${expected}, got ${actual}`);
};
const r6 = (value) => Math.round(value * 1e6) / 1e6;

// ---- Independent oracle. The page adds allowances; the oracle repeats that
// addition directly from the inputs and then checks every relation the page
// claims: the blank is the finished size plus the stock, the rim opening is the
// finished diameter less twice the wall, the square blank is as wide as the
// blank diameter, and each direction undoes the other.
function makeRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
const random = makeRandom(20261202);
const units = ['in', 'cm', 'mm'];
const RANGES = {
  in: { diameter: [1, 60], height: [0.5, 24], wall: [0.05, 2], sanding: [0, 1], recess: [0, 8], parting: [0, 4], blankThickness: [0.5, 24] },
  cm: { diameter: [2.5, 150], height: [1.2, 60], wall: [0.1, 5], sanding: [0, 2.5], recess: [0, 20], parting: [0, 10], blankThickness: [1.2, 60] },
  mm: { diameter: [25, 1500], height: [12, 600], wall: [1, 50], sanding: [0, 25], recess: [0, 200], parting: [0, 100], blankThickness: [12, 600] }
};
const pick = (range, round) => {
  const value = range[0] + random() * (range[1] - range[0]);
  return round === 2 ? Math.round(value * 100) / 100 : Math.round(value * 10) / 10;
};
let sized = 0;
let fitted = 0;
for (let round = 0; round < 300; round += 1) {
  const unit = units[Math.floor(random() * units.length)];
  const range = RANGES[unit];
  const wall = pick(range.wall, 2);
  const sanding = pick(range.sanding, 2);
  const recess = pick(range.recess, 2);
  const parting = pick(range.parting, 2);
  const stock = 2 * (wall + sanding);
  if (random() < 0.5) {
    const diameter = pick([Math.max(range.diameter[0], 2 * wall + 0.1), range.diameter[1] - stock], 2);
    const height = pick([range.height[0], Math.max(range.height[0], range.blankThickness[1] - recess - parting)], 2);
    const model = C.plan({
      mode: 'blank', units: unit, diameter: String(diameter), height: String(height),
      wall: String(wall), sanding: String(sanding), recess: String(recess), parting: String(parting)
    });
    near(model.blankDiameter, r6(diameter + stock), 'blank diameter ' + unit, 1e-6);
    near(model.blankThickness, r6(height + recess + parting), 'blank thickness ' + unit, 1e-6);
    near(model.rimOpening, r6(diameter - 2 * wall), 'rim opening ' + unit, 1e-6);
    near(model.stockDiameter, r6(stock), 'stock across ' + unit, 1e-6);
    near(model.stockThickness, r6(recess + parting), 'stock thick ' + unit, 1e-6);
    assert.equal(model.squareSide, model.blankDiameter, 'the square blank matches the blank diameter');
    assert.equal(model.cornerWastePercent, 21.46, 'the corner waste is the square-to-circle difference');
    assert.ok(model.blankDiameter > model.finishedDiameter, 'a blank is larger than the bowl');
    assert.ok(model.rimOpening > 0, 'a sized bowl keeps a rim opening');
    assert.equal(model.finishedDiameter, r6(diameter), 'the finished diameter is echoed');
    assert.equal(model.finishedHeight, r6(height), 'the finished height is echoed');
    sized += 1;
  } else {
    const blankDiameter = pick([Math.max(range.diameter[0], stock * 2 + 1), range.diameter[1]], 2);
    const blankThickness = pick([Math.max(range.blankThickness[0], recess + parting + 0.2), range.blankThickness[1]], 2);
    const model = C.plan({
      mode: 'finished', units: unit, blankDiameter: String(blankDiameter), blankThickness: String(blankThickness),
      wall: String(wall), sanding: String(sanding), recess: String(recess), parting: String(parting)
    });
    near(model.finishedDiameter, r6(blankDiameter - stock), 'largest diameter ' + unit, 1e-6);
    near(model.finishedHeight, r6(blankThickness - recess - parting), 'largest height ' + unit, 1e-6);
    near(model.rimOpening, r6(blankDiameter - stock - 2 * wall), 'rim opening ' + unit, 1e-6);
    assert.equal(model.squareSide, r6(blankDiameter), 'the square blank matches the blank diameter');
    assert.ok(model.stockDiameter > 0 && model.stockThickness > 0, 'allowances are positive');
    assert.ok(model.rimOpening > 0, 'a fitted blank keeps a rim opening');
    fitted += 1;
  }
}

// ---- The two directions undo each other when the allowances are unchanged.
for (const [unit, diameter, height] of [['in', '10', '3'], ['cm', '30', '12'], ['mm', '260', '90']]) {
  const forward = C.plan({
    mode: 'blank', units: unit, diameter, height,
    wall: unit === 'in' ? '0.375' : '1', sanding: unit === 'in' ? '0.125' : '0.3',
    recess: unit === 'in' ? '0.25' : '0.6', parting: unit === 'in' ? '0.25' : '0.6'
  });
  const back = C.plan({
    mode: 'finished', units: unit,
    blankDiameter: String(forward.blankDiameter), blankThickness: String(forward.blankThickness),
    wall: unit === 'in' ? '0.375' : '1', sanding: unit === 'in' ? '0.125' : '0.3',
    recess: unit === 'in' ? '0.25' : '0.6', parting: unit === 'in' ? '0.25' : '0.6'
  });
  near(back.finishedDiameter, forward.finishedDiameter, 'round trip diameter ' + unit, 1e-6);
  near(back.finishedHeight, forward.finishedHeight, 'round trip height ' + unit, 1e-6);
}

// ---- Summaries read the direction.
assert.equal(C.summary(C.plan({ mode: 'blank', units: 'in', diameter: '10', height: '3',
  wall: '0.375', sanding: '0.125', recess: '0.25', parting: '0.25' })),
  'A 10 in bowl 3 in high needs a blank of 11 by 3.5 in.');
assert.equal(C.summary(C.plan({ mode: 'finished', units: 'in', blankDiameter: '12', blankThickness: '4',
  wall: '0.375', sanding: '0.125', recess: '0.5', parting: '0.25' })),
  'The blank finishes to 11 in across and 3.25 in high.');

// ---- Refusals that the catalog cases cover are re-stated here so the
// messages cannot drift silently.
const base = { mode: 'blank', units: 'in', diameter: '10', height: '3',
  wall: '0.375', sanding: '0.125', recess: '0.25', parting: '0.25' };
const rejects = (input, pattern) => assert.throws(() => C.plan({ ...base, ...input }), pattern);
rejects({ diameter: '' }, /Finished diameter is required\./);
rejects({ diameter: '10 in' }, /Finished diameter must be a number\./);
rejects({ diameter: '0' }, /Finished diameter must be from 1 to 60 in\./);
rejects({ wall: '0' }, /Wall thickness must be from 0\.05 to 2 in\./);
rejects({ sanding: '1.5' }, /Sanding allowance must be from 0 to 1 in\./);
rejects({ recess: '9' }, /Recess depth must be from 0 to 8 in\./);
rejects({ parting: '5' }, /Parting allowance must be from 0 to 4 in\./);
rejects({ units: 'ft' }, /Unit must be in, cm or mm\./);
rejects({ mode: 'sideways' }, /Mode must be blank or finished\./);
rejects({ diameter: '2', wall: '1', sanding: '0' }, /leaves no rim opening/);
rejects({ diameter: '58', wall: '2', sanding: '1' }, /the blank would be 64 in across/);
assert.throws(() => C.plan(), /Wall thickness is required\./);

// ---- Catalog record, counts and uniqueness.
assert.equal(record.name, 'Bowl Blank Calculator');
assert.equal(record.category, 'Crafts & Hobbies');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.deepEqual(record.sources, [], 'bespoke allowances cite no standard');
assert.ok(record.guidance.length > 80 && record.guidance.length < 500, 'guidance stays a banner');
assert.ok(record.method.length > 900, 'the method explains the arithmetic and its limits');
assert.ok(/does not check grain/.test(record.guidance) && /not modelled/.test(record.method),
  'the record states what the page does not do');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
for (const alias of ['Bowl Blank Calculator', 'bowl blank calculator', 'woodturning blank calculator']) {
  assert.ok(record.aliases.includes(alias), 'alias present: ' + alias);
}
assert.equal(catalog.tools.length, 2664, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2403, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Crafts & Hobbies').length, 63,
  'Crafts & Hobbies count');

const owners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!owners.has(folded)) owners.set(folded, new Set());
    owners.get(folded).add(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases)) {
  assert.deepEqual(Array.from(owners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}

// ---- Replay every catalog test case through the same core.
function resolve(model, field) {
  switch (field) {
    case 'blankDiameter': return model.blankDiameter;
    case 'blankThickness': return model.blankThickness;
    case 'finishedDiameter': return model.finishedDiameter;
    case 'finishedHeight': return model.finishedHeight;
    case 'rimOpening': return model.rimOpening;
    case 'stockDiameter': return model.stockDiameter;
    case 'stockThickness': return model.stockThickness;
    case 'squareSide': return model.squareSide;
    case 'cornerWastePercent': return model.cornerWastePercent;
    default: throw new Error('unmapped expected field ' + field);
  }
}
let replayed = 0;
let caseCount = 0;
for (const testCase of record.testCases) {
  caseCount += 1;
  if (testCase.kind === 'validation') {
    assert.throws(() => C.plan(testCase.input),
      (error) => error.message === testCase.expectedError, testCase.name);
    replayed += 1;
    continue;
  }
  const model = C.plan(testCase.input);
  for (const [field, expected] of Object.entries(testCase.expected)) {
    assert.equal(resolve(model, field), expected, testCase.name + ' / ' + field);
    replayed += 1;
  }
}
assert.ok(caseCount >= 20, 'the catalog carries twenty cases');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\(["']([^"']+)["']\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 10, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
for (const id of ['mode', 'units', 'diameter', 'height', 'blank-diameter', 'blank-thickness', 'wall', 'sanding', 'recess', 'parting']) {
  assert.ok(html.includes('<label for="' + id + '"'), 'control is labelled: ' + id);
}
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main\b/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/@media\(max-width:720px\)/.test(html), 'the layout collapses on narrow screens');
assert.ok(/overflow-wrap:anywhere/.test(html), 'long results wrap instead of overflowing');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import|<link[^>]+href="(?!\/assets\/style\.css)/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(!/\son[a-z]+="/i.test(html), 'no inline event handlers');

console.log('bowl blank calculator: ' + sized + ' sized and ' + fitted + ' fitted blanks checked, '
  + replayed + ' catalog fields across ' + caseCount + ' cases replayed; page contract passes');
