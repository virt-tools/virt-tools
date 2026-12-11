/* Regression checks for the corner-to-corner crochet planner: grid-simulated
   diagonal row counts, whole-block rounding, catalog replay and the page's
   accessible, offline contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const slug = 'c2c-crochet-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* c2c-crochet-core:start */';
const endMarker = '/* c2c-crochet-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'c2c core markers missing');
const core = html.slice(start, end + endMarker.length);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = C2CCrochetCore;', sandbox);
const C = sandbox.module.exports;
const defaults = { width: '100', height: '130', unit: 'cm', blockWidth: '2.5', blockHeight: '2.5' };
const closeTo = (actual, expected, label, epsilon = 1e-9) => assert.ok(
  Math.abs(actual - expected) <= epsilon, `${label}: ${actual} vs ${expected}`);
function roundHalfUp(value, places) {
  const scale = 10 ** places;
  return Math.floor(value * scale + 0.5 + 1e-9) / scale;
}
// Independent row counts: walk a W x H grid and count the cells on each
// anti-diagonal (i + j === k) without using the page's min() closed form.
function gridRows(across, down) {
  // Each cell contributes to exactly one diagonal. Count it once, even on
  // the maximum 2,000 by 2,000 grid, instead of rescanning for every row.
  const counts = Array(across + down - 1).fill(0);
  for (let i = 0; i < across; i += 1) {
    for (let j = 0; j < down; j += 1) counts[i + j] += 1;
  }
  return counts;
}
function oracle(input) {
  const value = { ...defaults, ...(input || {}) };
  const unit = value.unit;
  const width = Number(value.width);
  const height = Number(value.height);
  const blockWidth = Number(value.blockWidth);
  const blockHeight = Number(value.blockHeight);
  const across = Math.max(1, roundHalfUp(width / blockWidth, 0));
  const down = Math.max(1, roundHalfUp(height / blockHeight, 0));
  const counts = gridRows(across, down);
  const shortSide = Math.min(across, down);
  const longSide = Math.max(across, down);
  return {
    across,
    down,
    totalBlocks: counts.reduce((sum, count) => sum + count, 0),
    diagonalRows: counts.length,
    increaseRows: shortSide - 1,
    straightRows: longSide - shortSide + 1,
    decreaseRows: shortSide - 1,
    longestRow: shortSide,
    finishedWidth: roundHalfUp(across * blockWidth, 4),
    finishedHeight: roundHalfUp(down * blockHeight, 4),
    diagonal: roundHalfUp(Math.sqrt((across * blockWidth) ** 2 + (down * blockHeight) ** 2), 4),
    unit,
    counts,
  };
}
const calculate = (input) => C.plan(input);
const failure = (input) => {
  try { calculate(input); } catch (error) { return error.message; }
  return null;
};
function checkExpected(result, expected, label) {
  for (const [key, value] of Object.entries(expected)) {
    if (key === 'counts') continue;
    if (typeof value === 'number') closeTo(result[key], value, `${label} ${key}`, 1e-8);
    else assert.equal(result[key], value, `${label} ${key}`);
  }
}
const base = calculate({});
assert.equal(base.across, 40);
assert.equal(base.down, 52);
assert.equal(base.totalBlocks, 2080);
assert.equal(base.diagonalRows, 91);
assert.equal(base.increaseRows, 39);
assert.equal(base.straightRows, 13);
assert.equal(base.decreaseRows, 39);
assert.equal(base.finishedWidth, 100);
assert.equal(base.finishedHeight, 130);
assert.equal(base.diagonal, 164.0122);
assert.equal(base.phases.length, 3);
assert.equal(base.phases[0].label, 'Rows 1–39');
assert.equal(base.phases[1].label, 'Rows 40–52');
assert.equal(base.phases[2].label, 'Rows 53–91');
assert.ok(base.plan.includes('2080 blocks in total'));
assert.ok(base.plan.includes('Finished size: 100 × 130 cm'));
assert.equal(base.plan.split('\n').length, 6);
// A square blanket has exactly one longest diagonal row and no straight run.
const square = calculate({ width: '120', height: '120', blockWidth: '3', blockHeight: '3' });
assert.equal(square.straightRows, 1);
assert.equal(square.phases[1].label, 'Row 40');
assert.equal(square.totalBlocks, 1600);
// A one-block-wide strip has no increase or decrease rows.
const strip = calculate({ width: '2', height: '10' });
assert.equal(strip.increaseRows, 0);
assert.equal(strip.phases.length, 1);
assert.equal(strip.phases[0].label, 'Rows 1–4');
assert.equal(strip.totalBlocks, 4);
// A single block is its own plan and reads in the singular.
const single = calculate({ width: '2.5', height: '2.5' });
assert.equal(single.totalBlocks, 1);
assert.ok(single.plan.startsWith('Corner-to-corner plan: 1 block across × 1 block down, 1 block in total.'));
assert.equal(single.phases[0].label, 'Row 1');
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const matches = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(matches.length, 1, 'catalog slug must exist exactly once');
const entry = matches[0];
assert.equal(entry.name, 'Corner-to-Corner Crochet Planner');
assert.equal(entry.category, 'Crafts & Hobbies');
assert.equal(entry.subcategory, 'Estimation & calculation');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.reviewedAt, null);
assert.equal(entry.listed, true);
assert.equal(entry.legacyCategory, null);
assert.equal(entry.icon, '🧶');
assert.equal(new Set(entry.tags).size, entry.tags.length, 'duplicate tags');
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'duplicate aliases');
assert.ok(entry.method.length > 1000, 'method must document arithmetic, ranges and limits');
assert.equal(entry.sources.length, 0, 'bespoke arithmetic carries no citation');
const kinds = Object.fromEntries(['golden', 'boundary', 'validation'].map((kind) =>
  [kind, entry.testCases.filter((testCase) => testCase.kind === kind).length]));
assert.deepEqual(kinds, { golden: 8, boundary: 5, validation: 10 });
for (const testCase of entry.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
  } else {
    const result = calculate(testCase.input);
    checkExpected(result, testCase.expected, testCase.name);
    checkExpected(result, oracle(testCase.input), `${testCase.name} independent oracle`);
  }
}
// Deterministic pseudo-random sweep over sizes, blocks and units.
let seed = 20261210;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
let sweeps = 0;
for (let index = 0; index < 400; index += 1) {
  const input = {
    width: (random() * 999 + 1).toFixed(2),
    height: (random() * 999 + 1).toFixed(2),
    unit: index % 4 === 0 ? 'in' : 'cm',
    blockWidth: (random() * 29.5 + 0.5).toFixed(2),
    blockHeight: (random() * 29.5 + 0.5).toFixed(2),
  };
  let result;
  try { result = calculate(input); }
  catch (error) {
    assert.match(error.message, /narrower than one block/, `unexpected sweep error for ${JSON.stringify(input)}`);
    continue;
  }
  const reference = oracle(input);
  checkExpected(result, reference, JSON.stringify(input));
  assert.equal(result.increaseRows + result.straightRows + result.decreaseRows, result.diagonalRows);
  // Rebuild the per-row block counts from the phase labels and check the total.
  const counts = gridRows(result.across, result.down);
  assert.equal(counts.reduce((sum, count) => sum + count, 0), result.totalBlocks);
  assert.equal(Math.max(...counts), result.longestRow);
  assert.equal(counts[0], 1);
  assert.equal(counts[counts.length - 1], 1);
  sweeps += 1;
}
// Exact geometry and parsing bounds.
assert.equal(failure({ width: ' 0100.0 ', height: ' 0130.00 ', blockWidth: ' 002.50 ', blockHeight: ' 02.500 ' }), null);
assert.equal(calculate({ width: '1', height: '1', blockWidth: '0.5', blockHeight: '0.5' }).totalBlocks, 4);
assert.equal(calculate({ width: '1000', height: '1000', blockWidth: '0.5', blockHeight: '0.5' }).totalBlocks, 4000000);
assert.equal(failure({ width: '0' }), 'Finished width must be a number from 1 to 1000.');
assert.equal(failure({ height: 'abc' }), 'Finished height must be a number from 1 to 1000.');
assert.equal(failure({ blockWidth: '0.4' }), 'Block width must be a number from 0.5 to 30.');
assert.equal(failure({ blockHeight: '31' }), 'Block height must be a number from 0.5 to 30.');
assert.equal(failure({ unit: 'ft' }), 'Choose centimetres or inches.');
assert.equal(failure({ width: '1', blockWidth: '30' }), 'The finished width is narrower than one block.');
assert.equal(failure({ height: '1', blockHeight: '30' }), 'The finished height is narrower than one block.');
// The page stays self-contained, labelled, keyboard-operable and offline.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'no network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'no remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'no remote styles');
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'no inline event handlers');
assert.ok(html.includes('<form id="c2c-form"'), 'form missing');
assert.ok(html.includes('aria-live="polite"'), 'result region must be announced');
assert.ok(html.includes('role="alert"'), 'error region must be announced');
assert.ok(html.includes('/assets/app.js'), 'shared script missing');
assert.ok(html.includes('/assets/style.css'), 'shared stylesheet missing');
assert.ok(html.includes('type="submit"'), 'submit button missing');
assert.ok(html.includes('type="button" id="reset"'), 'reset button missing');
for (const id of ['width', 'height', 'unit', 'blockWidth', 'blockHeight']) {
  assert.ok(html.includes(`id="${id}"`), `control ${id} missing`);
  assert.ok(html.includes(`for="${id}"`), `label ${id} missing`);
}
const ids = Array.from(html.matchAll(/\sid="([^"]+)"/g), (match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'duplicate HTML id');
for (const match of html.matchAll(/getElementById\("([^"]+)"\)/g)) {
  assert.ok(ids.includes(match[1]), `script references missing id ${match[1]}`);
}
assert.ok(html.includes('min-height:44px'), 'controls need 44 px tap targets');
assert.ok(html.includes('@media(max-width:400px)'), 'mobile layout must adapt');
console.log(`C2C crochet: ${entry.testCases.length} catalog cases, ${sweeps} random grid sweeps and ${base.diagonalRows} default diagonal rows passed`);
