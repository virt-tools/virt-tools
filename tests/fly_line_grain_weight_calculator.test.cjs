/* Fly line grain weight calculator: the AFFTA table, the 30 ft conversion,
   the window match and its tie rule, the rod comparison, the seeded sweep, the
   refusals, the catalog cases and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'fly-line-grain-weight-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* flg-core:start */';
const endMarker = '/* flg-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = FlyLineGrainCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const near = (actual, expected, label, tolerance) => {
  const limit = tolerance === undefined ? 1e-9 : tolerance;
  const scale = Math.max(1, Math.abs(expected));
  assert.ok(Math.abs(actual - expected) <= limit * scale,
    label + ': ' + actual + ' is not within ' + limit + ' of ' + expected);
};
const solve = (input) => plain(C.describe(input));
const failure = (input) => {
  try { C.describe(input); } catch (error) { return error.message; }
  return null;
};
const base = { weight: '152', headLength: '30', rod: '5' };

// ---- The constants and the exported surface.
near(C.GRAM_PER_GRAIN, 0.06479891, 'a grain in grams', 1e-12);
assert.equal(C.REFERENCE_FT, 30);
assert.equal(C.MIN_WEIGHT, 20);
assert.equal(C.MAX_WEIGHT, 2000);
assert.equal(C.MIN_HEAD_FT, 1);
assert.equal(C.MAX_HEAD_FT, 120);
assert.equal(C.CLASSES.length, 15);
assert.deepEqual(plain(Object.keys(C)).sort(), [
  'CLASSES', 'GRAM_PER_GRAIN', 'MAX_HEAD_FT', 'MAX_WEIGHT', 'MESSAGES', 'MIN_HEAD_FT',
  'MIN_WEIGHT', 'REFERENCE_FT', 'classFor', 'describe', 'equivalentWeight', 'grainsPerFoot',
  'gramsFor', 'isNumber', 'match', 'round'
]);

// ---- The published AFFTA table, verbatim.
const AFFTA = [
  [1, 54, 60, 66], [2, 74, 80, 86], [3, 94, 100, 106], [4, 114, 120, 126],
  [5, 134, 140, 146], [6, 152, 160, 168], [7, 177, 185, 193], [8, 202, 210, 218],
  [9, 230, 240, 250], [10, 270, 280, 290], [11, 318, 330, 342], [12, 368, 380, 392],
  [13, 435, 450, 465], [14, 485, 500, 515], [15, 535, 550, 565]
];
assert.deepEqual(plain(C.CLASSES), AFFTA.map(([size, low, target, high]) => ({ size, low, target, high })));
for (const [size, low, target, high] of AFFTA) {
  assert.equal(target, (low + high) / 2, 'the target is the middle of the window: weight ' + size);
  assert.ok(high > target && target > low, 'a window brackets its target');
  assert.equal(C.classFor(size).target, target, 'classFor weight ' + size);
}
assert.equal(C.classFor(0), null);
assert.equal(C.classFor(16), null);
for (let index = 1; index < AFFTA.length; index += 1) {
  assert.ok(AFFTA[index][1] > AFFTA[index - 1][3], 'the windows are ordered and never overlap');
}

// ---- Grains, grams and the 30 ft basis.
near(C.gramsFor(140), 140 * 0.06479891, '140 grains in grams', 1e-12);
near(C.gramsFor(7000), 453.59237, 'a pound of grains is a pound', 1e-12);
near(C.equivalentWeight(152, 30), 152, '30 ft is the reference length', 1e-12);
near(C.equivalentWeight(152, 25), 152 * 30 / 25, 'a short head scales up', 1e-12);
near(C.equivalentWeight(210, 15), 420, 'a 15 ft head of 210 grains is 420 over 30 ft', 1e-12);
near(C.equivalentWeight(2000, 120), 500, 'a long head scales down', 1e-12);
near(C.grainsPerFoot(152, 30), 152 / 30, 'grains per foot', 1e-12);
near(C.grainsPerFoot(152, 19), 8, '19 ft of a 152 grain head', 1e-12);
for (const [weight, head] of [[152, 30], [140, 12.5], [210, 15], [565, 120], [20, 1]]) {
  near(C.equivalentWeight(weight, head), C.grainsPerFoot(weight, head) * 30,
    'the 30 ft figure is the per-foot average times 30', 1e-12);
}

// ---- The window match, including its edges and the gap tie rule.
const at = (value) => C.match(value);
assert.equal(at(140).entry.size, 5);
assert.equal(at(140).position, 'inside');
assert.equal(at(134).position, 'inside', 'the floor is inside');
assert.equal(at(146).position, 'inside', 'the ceiling is inside');
assert.equal(at(133.999).entry.size, 5);
assert.equal(at(133.999).position, 'below');
assert.equal(at(146.001).entry.size, 5);
assert.equal(at(146.001).position, 'above');
assert.equal(at(147).entry.size, 5, '147 is nearer the 140 target than the 160 one');
assert.equal(at(147).position, 'above');
assert.equal(at(150).entry.size, 5, '150 is an exact tie between the two targets and goes to the lighter size');
assert.equal(at(151).entry.size, 6, '151 is nearer the 160 target');
assert.equal(at(151).position, 'below');
assert.equal(at(170).entry.size, 6, '170 is nearer 160 than 185');
assert.equal(at(170).position, 'above');
assert.equal(at(176).entry.size, 7, '176 is nearer 185 than 160');
assert.equal(at(420).entry.size, 13, '420 is nearer 450 than 380');
assert.equal(at(600).entry.size, 15, 'past the top window the heaviest size is nearest');
assert.equal(at(20).entry.size, 1, 'below the table the lightest size is nearest');
// An exact tie between two targets goes to the lighter size.
const tie = (60 + 80) / 2;
assert.equal(at(tie).entry.size, 1, 'the midpoint of two targets is a tie for the lighter size');

// ---- The default answer.
const result = solve(base);
assert.equal(result.weight, 152);
assert.equal(result.headLength, 30);
near(result.equivalent, 152, 'equivalent', 1e-12);
near(result.grams, 152 * 0.06479891, 'grams', 1e-12);
near(result.perFoot, 152 / 30, 'per foot', 1e-12);
assert.equal(result.classSize, 6);
assert.equal(result.classLow, 152);
assert.equal(result.classTarget, 160);
assert.equal(result.classHigh, 168);
assert.equal(result.position, 'inside');
near(result.deviation, -8, 'deviation from the target', 1e-12);
near(result.deviationPercent, -5, 'deviation per cent', 1e-12);
assert.equal(result.rows.length, 15);
assert.equal(result.rows.filter((row) => row.current).length, 1, 'one current row');
assert.equal(result.rows.find((row) => row.current).size, 6, 'the matched row is marked');
assert.equal(result.rows[0].size, 1);
assert.equal(result.rows[14].size, 15);
near(result.rows[4].grams, 140 * 0.06479891, 'the table shows the target in grams', 1e-12);
assert.equal(result.rod.size, 5);
assert.equal(result.rod.position, 'above');
near(result.rod.delta, 6, 'six grains over the 5-weight ceiling', 1e-12);
assert.equal(result.rod.sizes, 1, 'one size heavy');

// ---- The rod comparison in each direction.
const trueToRod = solve({ ...base, weight: '140' });
assert.equal(trueToRod.rod.position, 'inside');
assert.equal(trueToRod.rod.sizes, 0);
assert.equal(trueToRod.rod.delta, 0);
const light = solve({ ...base, weight: '118' });
assert.equal(light.classSize, 4);
assert.equal(light.rod.position, 'below');
near(light.rod.delta, 118 - 134, 'under the 5-weight floor', 1e-12);
assert.equal(light.rod.sizes, -1, 'one size light');
const heavy = solve({ ...base, weight: '176' });
assert.equal(heavy.classSize, 7);
assert.equal(heavy.rod.position, 'above');
near(heavy.rod.delta, 176 - 146, 'over the 5-weight ceiling', 1e-12);
assert.equal(heavy.rod.sizes, 2, 'two sizes heavy');
const edge = solve({ ...base, weight: '152', rod: '6' });
assert.equal(edge.rod.position, 'inside', 'the 6-weight floor belongs to the 6-weight rod');
assert.equal(edge.rod.sizes, 0);
const noRod = solve({ ...base, rod: '' });
assert.equal(noRod.rod, null, 'no rod means no comparison');
assert.equal(noRod.classSize, 6);

// ---- A whole-size line: the next size up and down from every window edge.
for (const [size, low, , high] of AFFTA) {
  if (size === 15) continue;
  const above = C.match(high + 0.5);
  assert.ok(above.entry.size === size || above.entry.size === size + 1, 'the gap above weight ' + size);
  const below = C.match(low - 0.5);
  assert.ok(below.entry.size === size || below.entry.size === size - 1, 'the gap below weight ' + size);
}

// ---- A seeded sweep: the conversion round-trips and the match is the nearest.
let seed = 20261213;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
let checked = 0;
let attempts = 0;
while (checked < 300 && attempts < 20000) {
  attempts += 1;
  const equivalent = 20 + random() * 1980;
  const head = 1 + random() * 119;
  const weight = equivalent * head / 30;
  if (weight < 20 || weight > 2000) continue;
  const answer = solve({ weight: String(weight), headLength: String(head), rod: '' });
  near(answer.equivalent, equivalent, 'the 30 ft figure recovers', 1e-9);
  near(answer.perFoot * 30, answer.equivalent, 'per foot times thirty', 1e-9);
  near(answer.grams, answer.equivalent * 0.06479891, 'grams from grains', 1e-9);
  const entry = C.classFor(answer.classSize);
  near(answer.deviation, answer.equivalent - entry.target, 'deviation from the matched target', 1e-9);
  if (answer.position === 'inside') {
    assert.ok(answer.equivalent >= entry.low - 1e-9 && answer.equivalent <= entry.high + 1e-9,
      'an inside match sits in its window');
  } else {
    assert.ok(answer.equivalent < entry.low || answer.equivalent > entry.high,
      'an outside match sits outside its window');
    for (const other of C.CLASSES) {
      assert.ok(Math.abs(answer.equivalent - entry.target) <= Math.abs(answer.equivalent - other.target) + 1e-9,
        'the match is the nearest target at ' + answer.equivalent);
    }
  }
  assert.equal(answer.rows.filter((row) => row.current).length, 1, 'one current row per answer');
  checked += 1;
}
assert.equal(checked, 300, '300 seeded measurements inside the covered range');
assert.ok(attempts >= checked, 'the sweep terminates');

// ---- The limits themselves are accepted.
assert.equal(solve({ ...base, weight: '20', headLength: '30' }).weight, 20);
assert.equal(solve({ ...base, weight: '2000', headLength: '30' }).weight, 2000);
assert.equal(solve({ ...base, headLength: '1', weight: '60' }).headLength, 1);
assert.equal(solve({ ...base, headLength: '120', weight: '2000' }).headLength, 120);
assert.equal(solve({ ...base, weight: '2000', headLength: '120' }).equivalent, 500);
assert.equal(solve({ ...base, weight: '20', headLength: '1' }).equivalent, 600);

// ---- A number is accepted as a number, so a Node sweep can pass it directly.
near(solve({ ...base, weight: 152.00000000000003 }).equivalent, 152, 'numeric weight', 1e-9);
assert.equal(solve({ ...base, rod: 5 }).rod.size, 5, 'numeric rod');

// ---- Refusals.
assert.equal(failure({ ...base, weight: '' }), 'Enter the measured line weight in grains.');
assert.equal(failure({ ...base, weight: 'heavy' }),
  'Write the line weight in grains as a number, for example 152.');
assert.equal(failure({ ...base, weight: '1,52' }),
  'Write the line weight in grains as a number, for example 152.');
assert.equal(failure({ ...base, weight: '-5' }),
  'Write the line weight in grains as a number, for example 152.');
assert.equal(failure({ ...base, weight: '19' }),
  'The line weight must be between 20 and 2,000 grains.');
assert.equal(failure({ ...base, weight: '2001' }),
  'The line weight must be between 20 and 2,000 grains.');
assert.equal(failure({ ...base, headLength: '' }), 'Enter the length of line you weighed.');
assert.equal(failure({ ...base, headLength: '30in' }),
  'Write the head length in feet, for example 30.');
assert.equal(failure({ ...base, headLength: '0.5' }),
  'The head length must be between 1 and 120 feet.');
assert.equal(failure({ ...base, headLength: '121' }),
  'The head length must be between 1 and 120 feet.');
assert.equal(failure({ ...base, rod: 'five' }), 'Choose the rod line weight from the list.');
assert.equal(failure({ ...base, rod: '0' }), 'Choose the rod line weight from the list.');
assert.equal(failure({ ...base, rod: '16' }), 'Choose the rod line weight from the list.');
assert.equal(failure({ ...base, rod: '5.5' }), 'Choose the rod line weight from the list.');
assert.equal(failure({ ...base, weight: '2000', headLength: '1' }),
  'That works out to more than 2,000 grains over 30 ft. Check the line weight and the head length.');
assert.equal(failure({ ...base, weight: '20', headLength: '120' }),
  'That works out to less than 20 grains over 30 ft. Check the line weight and the head length.');
assert.equal(failure({ ...base, weight: '20', headLength: '1' }), null, '600 grains over 30 ft is accepted');

// ---- The catalog record and its cases.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const matches = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(matches.length, 1, 'slug must exist exactly once');
const entry = matches[0];
assert.equal(entry.name, 'Fly Line Grain Weight Calculator');
assert.equal(entry.category, 'Sports & Outdoors');
assert.equal(entry.subcategory, 'Estimation & calculation');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.reviewedAt, null);
assert.equal(entry.listed, true);
assert.equal(entry.legacyCategory, null);
assert.equal(new Set(entry.tags).size, entry.tags.length, 'duplicate tags');
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'duplicate aliases');
assert.ok(entry.method.length > 700, 'method must document the model and its limits');
assert.ok(/first 30 ft/.test(entry.method), 'the method states the 30 ft basis');
assert.ok(/Spey|spey/.test(entry.method), 'the method states what the table excludes');
assert.equal(entry.sources.length, 3);
assert.ok(entry.sources.every((source) => /^https:\/\//.test(source.url)), 'https sources');
assert.ok(entry.sources.some((source) => /AFFTA/.test(source.title)), 'the standard is cited');
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'golden').length, 17);
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'validation').length, 16);

for (const testCase of entry.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const answer = solve(testCase.input);
  for (const [field, expected] of Object.entries(testCase.expected)) {
    if (field === 'rodSize' || field === 'rodPosition') {
      assert.equal(answer.rod[field.slice(3).toLowerCase()], expected, testCase.name + ' ' + field);
      continue;
    }
    if (field === 'rodDelta' || field === 'rodSizes') {
      near(answer.rod[field.slice(3).toLowerCase()], expected, testCase.name + ' ' + field);
      continue;
    }
    if (field === 'rowCount') {
      assert.equal(answer.rows.length, expected, testCase.name + ' rows');
      continue;
    }
    if (typeof expected === 'number') {
      near(answer[field], expected, testCase.name + ' ' + field);
    } else {
      assert.equal(answer[field], expected, testCase.name + ' ' + field);
    }
  }
}

// ---- Catalog totals and the Sports & Outdoors count.
assert.equal(catalog.tools.length, 3079, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2817, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Sports & Outdoors').length, 80,
  'Sports & Outdoors count');

// ---- The new name and aliases belong to no other tool.
const others = new Map();
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  for (const value of [tool.name, ...(tool.aliases || [])]) {
    others.set(value.toLowerCase(), tool.slug);
  }
}
for (const value of [entry.name, ...entry.aliases]) {
  assert.ok(!others.has(value.toLowerCase()), 'name or alias already used: ' + value);
}

// ---- The page contract.
assert.match(html, /<html lang="en">/, 'language');
assert.match(html, /name="viewport"/, 'viewport');
assert.match(html, /\/assets\/style\.css/, 'shared stylesheet');
assert.match(html, /<main>/, 'main landmark');
assert.match(html, /<h1>Fly Line Grain Weight Calculator<\/h1>/, 'page heading');
assert.match(html, /id="err" role="alert" aria-live="polite"/, 'live error region');
assert.match(html, /id="out" hidden aria-live="polite"/, 'live result region');
assert.ok(!/https?:\/\//.test(html), 'no third-party reference on the page');
assert.ok(!/eval\(|new Function/.test(html), 'no eval');
assert.match(html, /@media \(max-width:560px\)/, 'the layout stacks on a phone');
assert.match(html, /min-height:44px/, 'touch targets');
for (const id of ['in-weight', 'in-head', 'in-rod', 'run', 'fact-equivalent', 'fact-perfoot',
  'fact-window', 'fact-deviation', 'fact-rod', 'rows']) {
  assert.match(html, new RegExp('id="' + id + '"'), 'missing control ' + id);
}
assert.match(html, /<label for="in-weight">Measured weight<\/label>/, 'labelled weight');
assert.match(html, /<button type="submit" id="run">Calculate<\/button>/, 'submit button');
assert.match(html, /<caption>AFFTA single-hand line weights: weight of the first 30 ft, minus the level tip<\/caption>/,
  'table caption');
assert.match(html, /<option value="5" selected>5-weight rod<\/option>/, 'the rod defaults to a 5-weight');
assert.match(html, /<option value="">No rod: just rate the line<\/option>/, 'the rod is optional');

console.log('fly line grain weight calculator: ok');
