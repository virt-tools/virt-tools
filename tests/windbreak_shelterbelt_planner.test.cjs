/* Windbreak and shelterbelt planner: the protected strip, the tree count and
   the belt spacing against an independent oracle, the intervals published in
   NRCS Conservation Practice Standard 380, the parse contract, the catalog
   replay and the page contract. The oracle shares no page code. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'windbreak-shelterbelt-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* windbreak-core:start */';
const endMarker = '/* windbreak-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = WindbreakCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.calculate(input));
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};
const close = (actual, expected, tolerance, label) => {
  assert.ok(Math.abs(actual - expected) <= tolerance, label + ': ' + actual + ' vs ' + expected);
};

// ---- The intervals the standard allows, in multiples of the design height.
const PUBLISHED = {
  'crops-tolerant': [15, '10\u201315H'],
  'crops-sensitive': [8, '6\u20138H'],
  snow: [20, 'up to 20H'],
  air: [10, '10H or less'],
  shelter: [5, '5H or less']
};
assert.equal(C.PURPOSES.length, 5, 'five purposes');
assert.equal(C.LEEWARD, 10, 'the leeward zone is 10H');
assert.equal(C.WINDWARD, 2, 'the windward zone is 2H');
for (const purpose of C.PURPOSES) {
  const published = PUBLISHED[purpose.key];
  assert.ok(published, 'published purpose: ' + purpose.key);
  assert.equal(purpose.intervalH, published[0], purpose.key + ' interval');
  assert.equal(purpose.range, published[1], purpose.key + ' interval wording');
  assert.ok(purpose.density.length > 10, purpose.key + ' carries the density note');
}

// ---- Independent oracle: the trees from the length and the in-row spacing,
// the gaps from the rows and the between-row spacing, the zone from 10H + 2H,
// and the belts from the depth divided by the purpose's interval.
function oracle(input) {
  const height = Number(input.height);
  const length = Number(input.length);
  const rows = Number(input.rows);
  const within = Number(input.within);
  const between = Number(input.between);
  const rawDepth = String(input.depth === undefined ? '' : input.depth).trim();
  const depth = rawDepth === '' ? 0 : Number(rawDepth);
  const interval = PUBLISHED[input.purpose][0] * height;
  const treesPerRow = Math.floor(length / within + 1e-9) + 1;
  const beltWidth = rows > 1 ? (rows - 1) * between : 0;
  const beltArea = length * beltWidth;
  const leeward = 10 * height;
  const windward = 2 * height;
  const shelteredWidth = leeward + windward;
  const shelteredArea = length * shelteredWidth;
  const belts = depth > 0 ? Math.max(1, Math.ceil(depth / interval - 1e-9)) : 0;
  return {
    height, length, rows, within, between, depth, interval,
    treesPerRow,
    trees: treesPerRow * rows,
    beltWidth,
    beltArea,
    beltShare: beltArea / shelteredArea * 100,
    leeward,
    windward,
    shelteredWidth,
    shelteredArea,
    belts,
    beltSpacing: belts ? depth / belts : 0
  };
}

const BASE = {
  height: '12', length: '400', rows: '3', within: '3', between: '5',
  depth: '300', purpose: 'crops-tolerant'
};
const mix = (overrides) => Object.assign({}, BASE, overrides || {});

// ---- The shipped example and the hand-checked arithmetic.
const shipped = run(mix());
assert.equal(shipped.headline, '5.8 ha sheltered by 402 trees', 'shipped headline');
assert.equal(shipped.treesPerRow, 134, 'a tree every 3 m on 400 m, plus one at the end');
assert.equal(shipped.trees, 402, 'three rows of 134');
assert.equal(shipped.leeward, 120, 'ten heights downwind');
assert.equal(shipped.windward, 24, 'two heights upwind');
assert.equal(shipped.shelteredWidth, 144, 'the sheltered strip is 12H');
close(shipped.shelteredArea, 57600, 1e-9, 'shipped sheltered area');
assert.equal(shipped.beltWidth, 10, 'two gaps of 5 m');
close(shipped.beltArea, 4000, 1e-9, 'shipped belt ground');
close(shipped.beltShare, 4000 / 57600 * 100, 1e-9, 'shipped belt share');
assert.equal(shipped.interval, 180, '15H for tolerant crops');
assert.equal(shipped.belts, 2, '300 m field, 180 m strips');
assert.equal(shipped.beltSpacing, 150, 'two belts 150 m apart');
assert.equal(shipped.advisories.length, 0, 'the shipped example raises nothing');
assert.match(shipped.summary, /^3 rows of 134 trees shelter 5\.8 ha \(14\.2 acres\) downwind, and the gaps between the rows take 4000 m², 6\.9 % of that ground\. The 300 m field needs 2 belts about 150 m apart, no further than the 180 m this purpose allows\.$/,
  'the shipped summary says what each figure is');

const single = run(mix({ rows: '1', depth: '' }));
assert.equal(single.trees, 134, 'a single row is one row of trees');
assert.equal(single.beltWidth, 0, 'one row has no between-row gaps');
assert.equal(single.beltArea, 0, 'one row takes no ground between rows');
assert.equal(single.beltShare, 0, 'one row has no belt share');
assert.match(single.summary, /a single row takes no ground between rows/, 'the single row is said in words');
assert.match(single.summary, /No field depth is given/, 'a blank depth says so');
assert.equal(single.advisories.length, 1, 'a single row is one row of the standard table');
assert.match(single.advisories[0], /^One row is the minimum the standard allows/, 'the single-row advisory');
assert.equal(single.belts, 0, 'no depth, no belts');

// ---- Sweep sixty designs through the oracle.
let seed = 20261215;
function next(limit) {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed % limit;
}
const HEIGHTS = ['1', '3', '5', '8', '12', '18', '25', '40'];
const LENGTHS = ['10', '25', '80', '400', '900', '2500', '5000'];
const ROW_COUNTS = ['1', '2', '3', '4', '6', '8'];
const WITHINS = ['0.5', '1', '2', '3', '4.5', '7.3', '12', '15'];
const BETWEEN = ['1', '3', '5', '6.1', '7.6', '10', '20', '30'];
const DEPTHS = ['', '0', '5', '50', '120', '300', '1000', '20000'];
const PURPOSES = Object.keys(PUBLISHED);
let swept = 0;
for (let index = 0; index < 60; index += 1) {
  const input = {
    height: HEIGHTS[next(HEIGHTS.length)],
    length: LENGTHS[next(LENGTHS.length)],
    rows: ROW_COUNTS[next(ROW_COUNTS.length)],
    within: WITHINS[next(WITHINS.length)],
    between: BETWEEN[next(BETWEEN.length)],
    depth: DEPTHS[next(DEPTHS.length)],
    purpose: PURPOSES[next(PURPOSES.length)]
  };
  if (Number(input.length) < Number(input.within)) input.within = input.length;
  const actual = run(input);
  const expected = oracle(input);
  close(actual.shelteredArea, expected.shelteredArea, 1e-9, 'sweep ' + index + ' area');
  close(actual.shelteredWidth, expected.shelteredWidth, 1e-9, 'sweep ' + index + ' width');
  close(actual.leeward, expected.leeward, 1e-9, 'sweep ' + index + ' leeward');
  close(actual.windward, expected.windward, 1e-9, 'sweep ' + index + ' windward');
  assert.equal(actual.treesPerRow, expected.treesPerRow, 'sweep ' + index + ' trees per row');
  assert.equal(actual.trees, expected.trees, 'sweep ' + index + ' trees');
  close(actual.beltWidth, expected.beltWidth, 1e-9, 'sweep ' + index + ' belt width');
  close(actual.beltArea, expected.beltArea, 1e-9, 'sweep ' + index + ' belt area');
  assert.equal(actual.belts, expected.belts, 'sweep ' + index + ' belts');
  close(actual.beltSpacing, expected.beltSpacing, 1e-9, 'sweep ' + index + ' belt spacing');
  close(actual.interval, expected.interval, 1e-9, 'sweep ' + index + ' interval');
  assert.ok(actual.trees >= 2, 'a belt has a tree at each end');
  assert.equal(actual.trees, actual.rows * actual.treesPerRow, 'every row carries its trees');
  assert.ok(actual.shelteredArea >= actual.shelteredWidth * actual.length - 1e-9,
    'the sheltered area covers the whole length');
  if (actual.rows === 1) assert.equal(actual.beltArea, 0, 'one row takes no ground');
  else assert.ok(actual.beltWidth > 0 && actual.beltArea > 0, 'more than one row takes ground');
  if (actual.belts > 0) {
    assert.ok(actual.beltSpacing <= actual.interval + 1e-9, 'belts are no further apart than the interval');
    assert.ok(actual.beltSpacing > actual.interval / 2, 'the belt count is the fewest that covers the depth');
  }
  swept += 1;
}
assert.equal(swept, 60, 'the sweep ran');

// ---- Monotonic behaviour and the boundaries.
const taller = run(mix({ height: '18' }));
assert.ok(taller.shelteredArea > shipped.shelteredArea, 'taller trees shelter more ground');
assert.ok(taller.interval > shipped.interval, 'taller trees space the belts further apart');
assert.equal(taller.belts, 2, 'a 300 m field still needs two belts at 270 m strips');
const longer = run(mix({ length: '800' }));
assert.ok(longer.trees > shipped.trees, 'a longer belt takes more trees');
const moreRows = run(mix({ rows: '5' }));
assert.ok(moreRows.trees > shipped.trees && moreRows.beltArea > shipped.beltArea, 'more rows take more trees and more ground');
const widerRows = run(mix({ between: '8' }));
assert.ok(widerRows.beltWidth > shipped.beltWidth, 'wider gaps take more ground');
const deeper = run(mix({ depth: '1000' }));
assert.ok(deeper.belts > shipped.belts, 'a deeper field needs more belts');
const tighter = run(mix({ purpose: 'crops-sensitive' }));
assert.ok(tighter.interval < shipped.interval && tighter.belts >= shipped.belts, 'a low tolerance crop needs the shorter interval');

const exact = run(mix({ height: '10', depth: '50', purpose: 'shelter' }));
assert.equal(exact.interval, 50, 'five heights');
assert.equal(exact.belts, 1, 'a field exactly one strip deep needs one belt');
assert.match(exact.summary, /is no deeper than one protected strip of 50 m, so one belt covers it\.$/, 'one belt is said in words');

const over = run(mix({ height: '10', depth: '51', purpose: 'shelter' }));
assert.equal(over.belts, 2, 'a metre over the strip needs a second belt');
assert.equal(over.beltSpacing, 25.5, 'two belts share the depth');

const singleTree = run(mix({ length: '10', within: '10', rows: '1', between: '1', depth: '' }));
assert.equal(singleTree.treesPerRow, 2, 'a tree at each end');

const topOfTable = run(mix({ within: '7.3', between: '7.6', depth: '' }));
assert.equal(topOfTable.advisories.length, 0, 'the top of the spacing table is inside the table');
const looseSpacing = run(mix({ within: '12', between: '20', depth: '' }));
assert.equal(looseSpacing.advisories.length, 2, 'spacing outside the table raises both advisories');
assert.match(looseSpacing.advisories[0], /0\.9 to 7\.3 m/, 'the in-row advisory gives the table range');
assert.match(looseSpacing.advisories[1], /3\.0 to 7\.6 m/, 'the between-row advisory gives the table range');

// ---- Formatting and parse helpers.
assert.equal(C.fixed1(6.944), '6.9');
assert.equal(C.fixed2(0.576), '0.58');
assert.equal(C.formatArea(57600), '5.8 ha');
assert.equal(C.formatArea(4000), '4000 m\u00b2');
assert.equal(C.formatArea(9.44), '9.4 m\u00b2');
assert.equal(C.formatAcres(57600), '14.2 acres');
assert.equal(C.formatAcres(120), '', 'small areas carry no acre figure');
assert.equal(C.formatLen(120), '120');
assert.equal(C.formatLen(12.5), '12.5');
assert.equal(C.formatLen(4.25), '4.25');
assert.equal(C.formatCount(402), '402');
assert.equal(C.parseSetting('20', 'design height', 1, 40, 'm'), 20);
assert.equal(C.parseDepth(''), 0);
assert.equal(C.parseDepth(' 300 '), 300);

// ---- Refusals, each by name.
assert.equal(failure(mix({ height: '' })), 'Enter the design height.');
assert.equal(failure(mix({ height: '0' })), 'The design height must be between 1 and 40 m.');
assert.equal(failure(mix({ height: '41' })), 'The design height must be between 1 and 40 m.');
assert.equal(failure(mix({ height: 'tall' })), 'Enter the design height as a number, in m.');
assert.equal(failure(mix({ length: '9' })), 'The belt length must be between 10 and 5000 m.');
assert.equal(failure(mix({ length: '6000' })), 'The belt length must be between 10 and 5000 m.');
assert.equal(failure(mix({ rows: '0' })), 'The row count must be between 1 and 8 rows.');
assert.equal(failure(mix({ rows: '9' })), 'The row count must be between 1 and 8 rows.');
assert.equal(failure(mix({ rows: '2.5' })), 'The row count must be a whole number of rows.');
assert.equal(failure(mix({ within: '0.4' })), 'The in-row spacing must be between 0.5 and 15 m.');
assert.equal(failure(mix({ within: '16' })), 'The in-row spacing must be between 0.5 and 15 m.');
assert.equal(failure(mix({ between: '0.5' })), 'The between-row spacing must be between 1 and 30 m.');
assert.equal(failure(mix({ between: '31' })), 'The between-row spacing must be between 1 and 30 m.');
assert.equal(failure(mix({ depth: '20001' })), 'The field depth must be between 0 and 20000 m, or left blank.');
assert.equal(failure(mix({ depth: 'far' })), 'Enter the field depth as a number, in m, or leave it blank.');
assert.equal(failure(mix({ purpose: 'lawn' })), 'Choose what the belt is for.');
assert.equal(failure(mix({ purpose: '' })), 'Choose what the belt is for.');
assert.equal(failure(mix({ length: '10', within: '15' })), 'The belt must be at least as long as the spacing between plants.');

// ---- Catalog record and replay.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(record.name, 'Windbreak & Shelterbelt Planner');
assert.equal(record.category, 'Environment');
assert.equal(record.subcategory, 'Planning');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.icon, '\u{1F333}');
assert.ok(record.description.length > 120, 'the description says what the tool does');
assert.ok(record.guidance.length > 80 && record.guidance.length < 500, 'guidance stays a banner');
assert.ok(record.method.length > 900, 'the method explains the arithmetic and its limits');
for (const phrase of ['10H', '2H', 'rounded down, plus one', '5H or less', 'no network']) {
  assert.ok(record.method.includes(phrase), 'the method states: ' + phrase);
}
assert.equal(record.sources.length, 2, 'two cited references');
assert.match(record.sources[0].url, /^https:\/\/www\.nrcs\.usda\.gov\//, 'the first source is the national standard');
assert.match(record.sources[1].url, /^https:\/\/efotg\.sc\.egov\.usda\.gov\//, 'the second source is the Indiana supplement');
for (const source of record.sources) {
  assert.ok(source.title.length > 60, 'the source title names the reference');
}
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(record.testCases.length, 25, 'catalog case count');
assert.equal(kinds('golden'), 7, 'seven golden cases');
assert.equal(kinds('boundary'), 7, 'seven boundary cases');
assert.equal(kinds('validation'), 11, 'eleven validation cases');

let replayed = 0;
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const actual = run(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (typeof expected === 'string') {
      assert.equal(actual[key], expected, testCase.name + ' ' + key);
      continue;
    }
    close(actual[key], expected, 1e-9 * Math.max(1, Math.abs(expected)), testCase.name + ' ' + key);
    replayed += 1;
  }
  const expectedOracle = oracle(testCase.input);
  close(actual.shelteredArea, expectedOracle.shelteredArea, 1e-9, testCase.name + ' oracle area');
  assert.equal(actual.trees, expectedOracle.trees, testCase.name + ' oracle trees');
  assert.equal(actual.belts, expectedOracle.belts, testCase.name + ' oracle belts');
  close(actual.beltSpacing, expectedOracle.beltSpacing, 1e-9, testCase.name + ' oracle spacing');
}
assert.ok(replayed >= 80, 'the replay checked the numeric fields');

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
for (const tag of ['environment', 'windbreak', 'shelterbelt', 'conservation-planning', 'planning']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
assert.equal(catalog.tools.length, 3128, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2866, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Environment').length, 82, 'Environment records');

// ---- Page contract: shared assets, labelled controls, no storage or network.
assert.ok(/<html lang="en">/.test(html), 'the page declares its language');
assert.ok(/name="viewport"/.test(html), 'the page is mobile-sized');
assert.ok(/name="description"/.test(html), 'the page has a description');
assert.ok(/\/assets\/style\.css/.test(html), 'the shared stylesheet is used');
assert.ok(/\/assets\/app\.js/.test(html), 'the shared header script is used');
assert.equal((html.match(/<h1/g) || []).length, 1, 'one page heading');
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 3, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
for (const field of ['height', 'length', 'rows', 'within', 'between', 'depth', 'purpose']) {
  assert.ok(new RegExp('<label for="' + field + '">').test(html), 'the ' + field + ' field has a label');
}
for (const value of ['12', '400', '3', '5', '300']) {
  assert.ok(new RegExp('value="' + value + '"').test(html), 'a default is in the markup: ' + value);
}
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/<caption>/.test(html) && /<th scope="col">/.test(html), 'the table is described');
assert.ok(/\.scope = "row"/.test(html), 'the rows are headed');
assert.ok(/dataset\.label/.test(html), 'the stacked mobile table labels its cells');
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|https?:\/\//.test(html), 'no network, storage or external URL');
assert.ok(!/<script[^>]+src="(?!\/assets\/)/.test(html), 'scripts are local');
assert.ok(!/on(click|input|change|submit)=/.test(html), 'no inline event handlers');
assert.ok(!/innerHTML|outerHTML|document\.write|eval\(|new Function/.test(html), 'no HTML sinks or eval');

console.log('windbreak: ' + replayed + ' catalog fields, ' + swept + ' swept designs, ' + C.PURPOSES.length + ' purposes');
