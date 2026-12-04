/* Sewing pattern grading: an independent distribution model, a seeded sweep,
   catalog replay, and the page's offline contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'sewing-pattern-grading-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* sewing-pattern-grading-core:start */';
const endMarker = '/* sewing-pattern-grading-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|fetch\(|localStorage|navigator\./.test(core), 'the core stays free of DOM and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = SewingPatternGradingCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.solve(input));
const failure = (input) => {
  try { C.solve(input); } catch (error) { return error.message; }
  return null;
};

const LIMITS = {
  metric: { measMin: 20, measMax: 250, lengthMin: 10, lengthMax: 200, changeMax: 40, lengthChangeMax: 30, length: 'cm' },
  imperial: { measMin: 8, measMax: 100, lengthMin: 4, lengthMax: 80, changeMax: 16, lengthChangeMax: 12, length: 'in' }
};
const DEFAULTS = {
  bustPattern: 96, bustTarget: 104, waistPattern: 78, waistTarget: 84,
  hipPattern: 102, hipTarget: 110, lengthPattern: 60, lengthTarget: 62, edges: 4, slashes: 2
};

// ---- Independent model: a change shared equally by the edges or slashes.
function oracle(input) {
  const units = input.units || 'metric';
  const lim = LIMITS[units];
  const pick = (key) => Number(input[key] == null ? DEFAULTS[key] : input[key]);
  const edges = pick('edges');
  const slashes = pick('slashes');
  const row = (patternKey, targetKey) => {
    const pattern = pick(patternKey);
    const target = pick(targetKey);
    return { pattern, target, delta: target - pattern, perEdge: (target - pattern) / edges };
  };
  const rows = [row('bustPattern', 'bustTarget'), row('waistPattern', 'waistTarget'), row('hipPattern', 'hipTarget')];
  const lengthDelta = pick('lengthTarget') - pick('lengthPattern');
  const positive = rows.some((item) => item.delta > 0);
  const negative = rows.some((item) => item.delta < 0);
  const direction = positive && negative ? 'add or remove' : negative ? 'remove' : 'add';
  const magnitude = (value) => String(Math.round(Math.abs(value) * 100) / 100);
  return {
    edges,
    slashes,
    lengthUnit: lim.length,
    perEdge: rows.map((item) => item.perEdge),
    deltas: rows.map((item) => item.delta),
    lengthPerSlash: lengthDelta / slashes,
    lengthDelta,
    headline: magnitude(rows[0].perEdge) + ' / ' + magnitude(rows[1].perEdge) + ' / ' +
      magnitude(rows[2].perEdge) + ' ' + lim.length,
    subline: 'Bust / waist / hip: ' + direction + ' at each of ' + edges + ' edges \u00b7 bust ' +
      rows[0].pattern + ' \u2192 ' + rows[0].target + ' ' + lim.length
  };
}

const near = (actual, expected, message, tolerance = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), message + ' (' + actual + ' vs ' + expected + ')');

// ---- The default example, pinned by hand: four edges, so a quarter of the whole change.
const base = run({});
assert.equal(base.headline, '2 / 1.5 / 2 cm', 'the default per-edge figures');
assert.equal(base.subline, 'Bust / waist / hip: add at each of 4 edges \u00b7 bust 96 \u2192 104 cm', 'the default context line');
assert.equal(base.bustPerEdge, 2, 'an 8 cm bust change over four edges is 2 cm each');
assert.equal(base.waistPerEdge, 1.5, 'a 6 cm waist change over four edges is 1.5 cm each');
assert.equal(base.hipPerEdge, 2, 'an 8 cm hip change over four edges is 2 cm each');
assert.equal(base.lengthPerSlash, 1, 'a 2 cm length change over two slashes is 1 cm at each');
assert.equal(base.lengthUnit, 'cm', 'metric length unit');
assert.equal(base.edges, 4, 'the default edge count');
assert.equal(base.slashes, 2, 'the default slash count');
assert.equal(base.rows.length, 3, 'three circumference rows');
assert.equal(base.rows[0].label, 'Bust', 'the first row is the bust');
assert.equal(base.length.delta, 2, 'the back length change');

// ---- The rule itself: the sum of the edge moves returns the whole change.
const sum = base.rows.reduce((total, row) => total + row.perEdge * base.edges, 0);
near(sum, base.rows.reduce((total, row) => total + row.delta, 0), 'edge moves add back up to the circumference change');
assert.ok(base.bustPerEdge < 8 / 2, 'a quarter of the change, not half of it');

// ---- Edge counts change the distribution, never the total.
const eight = run({ edges: '8' });
assert.equal(eight.headline, '1 / 0.75 / 1 cm', 'eight edges halve the per-edge figure');
assert.equal(eight.bustPerEdge * 8, 8, 'the eight edge moves still total the change');
const six = run({ edges: '6', bustTarget: '102', waistTarget: '81', hipTarget: '108', lengthTarget: '63', slashes: '3' });
assert.equal(six.headline, '1 / 0.5 / 1 cm', 'six edges give sixths of the change');
assert.equal(six.lengthPerSlash, 1, 'three slashes split a 3 cm length change');
assert.equal(six.edgesLabel, 'centre-back seam plus two side seams', 'the six-edge label');
const twelve = run({ edges: '12', bustPattern: '84', bustTarget: '96', waistPattern: '72', waistTarget: '78', hipPattern: '96', hipTarget: '108' });
assert.equal(twelve.headline, '1 / 0.5 / 1 cm', 'twelve edges give twelfths');
assert.equal(twelve.slashes, 2, 'the default slashes are kept');

// ---- Reducing and mixed directions keep the signs in the rows, not the headline.
const down = run({ bustPattern: '104', bustTarget: '96', waistPattern: '84', waistTarget: '78', hipPattern: '110', hipTarget: '102' });
assert.equal(down.headline, '2 / 1.5 / 2 cm', 'a reduction shows the same magnitudes');
assert.ok(down.subline.includes('remove at each of 4 edges'), 'the subline says remove');
assert.equal(down.bustPerEdge, -2, 'and the row carries the negative sign');
const mixed = run({ waistPattern: '84', waistTarget: '78', hipTarget: '102' });
assert.ok(mixed.subline.includes('add or remove'), 'a mixed grade says add or remove');
assert.equal(mixed.headline, '2 / 1.5 / 0 cm', 'an unchanged hip is zero');
assert.equal(mixed.hipPerEdge, 0, 'zero hip change');

// ---- Imperial runs in inches and rounds the same way.
const inches = run({ units: 'imperial', bustPattern: '38', bustTarget: '40', waistPattern: '42', waistTarget: '44', hipPattern: '44', hipTarget: '47', lengthPattern: '23', lengthTarget: '24', slashes: '4' });
assert.equal(inches.headline, '0.5 / 0.5 / 0.75 in', 'the imperial per-edge figures');
assert.equal(inches.lengthUnit, 'in', 'imperial length unit');
assert.equal(inches.lengthPerSlash, 0.25, 'a one inch change over four slashes');

// ---- Repeating thirds are shown to two decimals without losing the exact value.
const thirds = run({ edges: '6', bustPattern: '90', bustTarget: '100', waistPattern: '90', waistTarget: '100', hipPattern: '90', hipTarget: '100' });
assert.equal(thirds.headline, '1.67 / 1.67 / 1.67 cm', 'the headline rounds to two decimals');
near(thirds.bustPerEdge, 10 / 6, 'the exact value is kept behind the display');

// ---- Seeded sweep: the page and the independent model must agree.
let seed = 20261204;
function random() {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
}
const round2 = (value) => Math.round(value * 100) / 100;
let compared = 0;
for (let trial = 0; trial < 400; trial += 1) {
  const units = trial % 2 === 0 ? 'metric' : 'imperial';
  const lim = LIMITS[units];
  const edges = [4, 6, 8, 12][trial % 4];
  const slashes = 1 + (trial % 4);
  const input = { units, edges: String(edges), slashes: String(slashes) };
  for (const [patternKey, targetKey] of [['bustPattern', 'bustTarget'], ['waistPattern', 'waistTarget'], ['hipPattern', 'hipTarget']]) {
    const pattern = round2(lim.measMin + random() * (lim.measMax - lim.measMin));
    const shift = round2((random() - 0.5) * 2 * Math.min(lim.changeMax, 30));
    let target = round2(pattern + shift);
    target = Math.min(lim.measMax, Math.max(lim.measMin, target));
    input[patternKey] = String(pattern);
    input[targetKey] = String(target);
  }
  const lengthPattern = round2(lim.lengthMin + random() * (lim.lengthMax - lim.lengthMin));
  const lengthShift = round2((random() - 0.5) * 2 * Math.min(lim.lengthChangeMax, 20));
  const lengthTarget = Math.min(lim.lengthMax, Math.max(lim.lengthMin, round2(lengthPattern + lengthShift)));
  input.lengthPattern = String(lengthPattern);
  input.lengthTarget = String(lengthTarget);
  const result = run(input);
  const model = oracle(input);
  near(result.bustPerEdge, model.perEdge[0], 'bust per edge in trial ' + trial);
  near(result.waistPerEdge, model.perEdge[1], 'waist per edge in trial ' + trial);
  near(result.hipPerEdge, model.perEdge[2], 'hip per edge in trial ' + trial);
  near(result.lengthPerSlash, model.lengthPerSlash, 'length per slash in trial ' + trial);
  assert.equal(result.headline, model.headline, 'headline in trial ' + trial);
  assert.equal(result.subline, model.subline, 'subline in trial ' + trial);
  assert.equal(result.edges, edges, 'edges in trial ' + trial);
  assert.equal(result.lengthUnit, lim.length, 'unit in trial ' + trial);
  assert.ok(Math.abs(result.bustPerEdge * edges - result.bustDelta) < 1e-9, 'bust moves total the change in trial ' + trial);
  assert.ok(Math.abs(result.hipPerEdge * edges - result.hipDelta) < 1e-9, 'hip moves total the change in trial ' + trial);
  assert.ok(Math.abs(result.lengthPerSlash * slashes - result.lengthDelta) < 1e-9, 'slash moves total the change in trial ' + trial);
  compared += 1;
}
assert.equal(compared, 400, 'the sweep compared every trial');

// ---- Boundaries, pinned by exact values.
const widest = run({ bustPattern: '20', bustTarget: '60', waistPattern: '20', waistTarget: '60', hipPattern: '20', hipTarget: '60', lengthPattern: '10', lengthTarget: '40', slashes: '1' });
assert.equal(widest.headline, '10 / 10 / 10 cm', 'a 40 cm change over four edges');
assert.equal(widest.lengthPerSlash, 30, 'a 30 cm length change on one slash is accepted');
const top = run({ bustPattern: '250', bustTarget: '210', waistPattern: '250', waistTarget: '210', hipPattern: '250', hipTarget: '210' });
assert.equal(top.headline, '10 / 10 / 10 cm', 'the largest measurement grades down by 40 cm');
const narrow = run({ bustPattern: '20', bustTarget: '21', waistPattern: '20', waistTarget: '21', hipPattern: '20', hipTarget: '21', lengthPattern: '10', lengthTarget: '11', slashes: '2' });
assert.equal(narrow.headline, '0.25 / 0.25 / 0.25 cm', 'a one centimetre change over four edges');
const smallImperial = run({ units: 'imperial', bustPattern: '8', bustTarget: '9', waistPattern: '8', waistTarget: '9', hipPattern: '8', hipTarget: '9', lengthPattern: '4', lengthTarget: '5', slashes: '1' });
assert.equal(smallImperial.headline, '0.25 / 0.25 / 0.25 in', 'the smallest imperial measurement');
const oneSlash = run({ slashes: '1' });
assert.equal(oneSlash.lengthPerSlash, 2, 'one slash takes the whole length change');
const fourSlashes = run({ slashes: '4' });
assert.equal(fourSlashes.lengthPerSlash, 0.5, 'four slashes quarter the length change');
assert.equal(fourSlashes.length.slashes, 4, 'the slash count is returned');

// ---- Monotonicity: a bigger target never shrinks the per-edge move.
let previous = -Infinity;
for (let target = 96; target <= 116; target += 1) {
  const result = run({ bustTarget: String(target) });
  assert.ok(result.bustPerEdge > previous, 'per-edge bust grows with the target at ' + target);
  previous = result.bustPerEdge;
}

// ---- Refusals, pinned by exact message.
const refusals = [
  [{ bustPattern: '' }, 'Pattern bust is required.'],
  [{ bustTarget: 'abc' }, 'Target bust must be a number from 20 to 250 cm.'],
  [{ bustTarget: '19' }, 'Target bust must be a number from 20 to 250 cm.'],
  [{ waistTarget: '251' }, 'Target waist must be a number from 20 to 250 cm.'],
  [{ lengthPattern: '9' }, 'Pattern back length must be a number from 10 to 200 cm.'],
  [{ lengthTarget: '201' }, 'Target back length must be a number from 10 to 200 cm.'],
  [{ bustTarget: '61', bustPattern: '20' }, 'The bust change must be 40 cm or less.'],
  [{ waistTarget: '130' }, 'The waist change must be 40 cm or less.'],
  [{ lengthTarget: '41', lengthPattern: '10' }, 'The back length change must be 30 cm or less.'],
  [{ bustPattern: '96', bustTarget: '96', waistPattern: '78', waistTarget: '78', hipPattern: '102', hipTarget: '102', lengthPattern: '60', lengthTarget: '60' }, 'Nothing to grade: every target matches its pattern measurement.'],
  [{ edges: '5' }, 'Edges must be 4, 6, 8 or 12.'],
  [{ slashes: '0' }, 'Slash lines must be 1, 2, 3 or 4.'],
  [{ units: 'nautical' }, 'Units must be metric or imperial.']
];
for (const [input, message] of refusals) {
  assert.equal(failure(input), message, JSON.stringify(input));
}
assert.equal(failure({ units: 'imperial', bustTarget: '104' }),
  'Target bust must be a number from 8 to 100 in.', 'the imperial refusal reads in inches');

// ---- Catalog replay: every case in the shipped record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(entry.category, 'Crafts & Hobbies', 'category');
assert.equal(entry.subcategory, 'Estimation & calculation', 'subcategory');
assert.equal(entry.risk, 'low', 'risk');
assert.equal(entry.maturity, 'draft', 'maturity');
assert.equal(entry.listed, true, 'listed');
assert.ok(entry.method.length > 900, 'the method explains the arithmetic and its limits');
assert.equal(entry.sources.length, 2, 'two sources');
assert.deepEqual(entry.sources.map((source) => source.url), [
  'https://blog.cashmerette.com/2026/03/grading-roslindale-jumpsuit.html',
  'https://sewingwithease.com/sewing-patterns/how-to-grade-sewing-patterns-between-sizes'
], 'the sources are the quarter-per-piece rule and the grade-rule table');
assert.ok(entry.testCases.length >= 24, 'the catalog ships the full case set');
const kinds = (kind) => entry.testCases.filter((testCase) => testCase.kind === kind).length;
assert.ok(kinds('golden') >= 7, 'golden cases');
assert.ok(kinds('boundary') >= 5, 'boundary cases');
assert.ok(kinds('validation') >= 9, 'validation cases');
for (const testCase of entry.testCases) {
  if (testCase.expected.expectedError) {
    assert.equal(failure(testCase.input), testCase.expected.expectedError, testCase.name);
    continue;
  }
  const result = run(testCase.input);
  for (const [key, value] of Object.entries(testCase.expected)) {
    if (typeof value === 'number') {
      near(result[key], value, testCase.name + ' ' + key, 1e-9);
    } else {
      assert.deepEqual(result[key], value, testCase.name + ' ' + key);
    }
  }
}

// ---- Uniqueness: no other record claims this slug, name, alias or capability.
const keyOwners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!keyOwners.has(folded)) keyOwners.set(folded, new Set());
    keyOwners.get(folded).add(tool.slug);
  }
}
for (const key of [entry.slug, entry.name].concat(entry.aliases)) {
  assert.deepEqual(Array.from(keyOwners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'aliases are internally unique');
assert.equal(new Set(entry.tags).size, entry.tags.length, 'tags are internally unique');
for (const tag of ['crafts-&-hobbies', 'estimation-calculation', 'sewing', 'pattern-grading']) {
  assert.ok(entry.tags.includes(tag), 'new tag present: ' + tag);
}
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const haystack = [tool.slug, tool.name, tool.description, (tool.aliases || []).join(' '), tool.method || '']
    .join(' ').toLowerCase();
  assert.ok(!/pattern grading|grade rule|grade a pattern|size interpolation/.test(haystack),
    'no duplicate capability: ' + tool.slug);
}

// ---- The page stays self-contained, offline and keyboard accessible.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'page must not use the network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'page must not load remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'page must not load remote styles');
assert.ok(!/https?:\/\//.test(html), 'page must not link off-site');
assert.ok(html.includes('<form id="grade-form"'), 'form missing');
assert.ok(html.includes('<div id="site-header"></div>'), 'shared header hook missing');
assert.ok(html.includes('aria-live="polite"'), 'result region must be announced');
assert.ok(html.includes('role="alert"'), 'error region must be announced');
for (const id of ['units', 'edges', 'bust-pattern', 'bust-target', 'waist-pattern', 'waist-target',
  'hip-pattern', 'hip-target', 'length-pattern', 'length-target', 'slashes']) {
  assert.ok(html.includes('id="' + id + '"'), 'control ' + id + ' missing');
  assert.ok(new RegExp('<label[^>]+for="' + id + '"').test(html), 'label for ' + id + ' missing');
}
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'page must not use inline event handlers');
assert.ok(!/type="hidden"/i.test(html), 'no hidden inputs');
assert.equal((html.match(/<button /g) || []).length, 2, 'one action and one copy button');
assert.ok(!/autocomplete="on"/.test(html), 'inputs are not autocompleted');
const ids = Array.from(html.matchAll(/\sid="([^"]+)"/g), (match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'no duplicate ids');

console.log('sewing pattern grading: ' + entry.testCases.length + ' catalog cases, '
  + compared + ' grades compared with an independent model, '
  + refusals.length + ' refusals and the offline contract pass');
