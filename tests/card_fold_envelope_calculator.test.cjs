/* Regression checks for the card fold and envelope planner: the panel
   arithmetic, the published envelope table, the fit rule in both orientations
   and the page's offline, no-storage contract. Envelope dims are transcribed
   here independently of the page so a typo in either copy fails the suite, and
   the fit rule is re-derived by normalising both rectangles instead of trying
   the two orientations one after the other. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'card-fold-envelope-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* cfe-core:start */');
const end = html.indexOf('/* cfe-core:end */');
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + '/* cfe-core:end */'.length);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = CardFoldEnvelopeCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.solve(input));
const failure = (input) => {
  try {
    C.solve(input);
  } catch (error) {
    return error.message;
  }
  return null;
};

// ---- The published table, transcribed a second time from the source.
const PUBLISHED = [
  ['ISO', 'C7', 81, 114], ['ISO', 'C7/C6', 81, 162], ['ISO', 'DL', 110, 220],
  ['ISO', 'C6', 114, 162], ['ISO', 'C6/C5', 114, 229], ['ISO', 'B6', 125, 176],
  ['ISO', 'C5', 162, 229], ['ISO', 'B5', 176, 250], ['ISO', 'C4', 229, 324],
  ['ISO', 'B4', 250, 353], ['ISO', 'C3', 324, 458],
  ['US', 'No. 6\u00be', 92.1, 165], ['US', 'No. 7\u00be', 98.4, 191], ['US', 'No. 9', 98.4, 225],
  ['US', 'No. 10', 105, 241], ['US', 'A2', 111, 146], ['US', 'No. 11', 114, 264],
  ['US', 'A6', 121, 165], ['US', 'No. 12', 121, 279], ['US', 'No. 14', 127, 292],
  ['US', 'A7', 133, 184], ['US', 'A8', 140, 206], ['US', 'A9', 146, 222], ['US', 'A10', 152, 241]
];
assert.equal(C.ENVELOPES.length, PUBLISHED.length, 'every published size is listed');
for (const [group, code, w, h] of PUBLISHED) {
  const entry = C.ENVELOPES.find((item) => item.group === group && item.code === code);
  assert.ok(entry, 'envelope missing: ' + code);
  assert.equal(entry.w, w, code + ' width');
  assert.equal(entry.h, h, code + ' height');
}
assert.equal(Object.keys(C.FOLDS).length, 5, 'five fold layouts');

// ---- Panels: each fold divides the longer edge, a quarter fold halves both.
const panel = (input) => run(input);
const a4 = (fold, margin) => ({ sheetW: '210', sheetH: '297', unit: 'mm', fold, margin: margin || '3' });
assert.deepEqual([panel(a4('half')).panelW, panel(a4('half')).panelH], [210, 148.5]);
assert.deepEqual([panel(a4('tri')).panelW, panel(a4('tri')).panelH], [210, 99]);
assert.deepEqual([panel(a4('quarter')).panelW, panel(a4('quarter')).panelH], [105, 148.5]);
assert.deepEqual([panel(a4('accordion')).panelW, panel(a4('accordion')).panelH], [210, 74.25]);
assert.deepEqual([panel(a4('none')).panelW, panel(a4('none')).panelH], [210, 297]);
assert.equal(panel(a4('quarter')).panels, 4);
assert.equal(panel(a4('tri')).panels, 3);

// ---- Fold lines sit at whole multiples of the panel, from the top-left corner.
assert.deepEqual(panel(a4('half')).foldLines, ['across at 148.5 mm from the top edge']);
assert.deepEqual(panel(a4('tri')).foldLines, [
  'across at 99 mm from the top edge',
  'across at 198 mm from the top edge'
]);
assert.deepEqual(panel(a4('quarter')).foldLines, [
  'along at 105 mm from the left edge',
  'across at 148.5 mm from the top edge'
]);
assert.deepEqual(panel(a4('none')).foldLines, []);

// ---- Hand goldens: A4 folds land on the published suitable-envelope rows.
const half = panel(a4('half'));
assert.equal(half.headline, '210 \u00d7 148.5 mm card');
assert.equal(half.iso.code, 'C5');
assert.equal(half.iso.spare, 6.8);
assert.equal(half.us, null);
const tri = panel(a4('tri'));
assert.equal(tri.iso.code, 'DL', 'a third of A4 goes in DL');
assert.equal(tri.us.code, 'No. 10');
const quarter = panel(a4('quarter'));
assert.equal(quarter.iso.code, 'C6');
assert.equal(quarter.us.code, 'A6');
assert.equal(quarter.cardInW, 4.13);
assert.equal(quarter.cardInH, 5.85);
const flat = panel(a4('none'));
assert.equal(flat.iso.code, 'C4', 'A4 itself goes in C4');
assert.equal(flat.us, null);
assert.equal(panel({ sheetW: '300', sheetH: '300', unit: 'mm', fold: 'none', margin: '3' }).iso.code, 'C3');

// ---- Letter paper: folded once per US convention it needs a card size, and
// folded into thirds it is the No. 10 job.
const letterTri = panel({ sheetW: '8.5', sheetH: '11', unit: 'in', fold: 'tri', margin: '0.125' });
assert.equal(letterTri.sheetMmW, 215.9);
assert.equal(letterTri.cardW, 215.9);
assert.equal(letterTri.cardH, 93.13);
assert.equal(letterTri.us.code, 'No. 10', 'a letter folded in thirds is a No. 10 job');
assert.equal(letterTri.iso.code, 'C6/C5');
assert.equal(letterTri.clearance, 3.18);

// ---- The fit rule, re-derived by normalising both rectangles.
const normal = (w, h) => (w <= h ? [w, h] : [h, w]);
const independentlyFits = (envelope, cardW, cardH, clearance) => {
  const [a, b] = normal(cardW, cardH);
  const [A, B] = normal(envelope.w, envelope.h);
  return a + 2 * clearance <= A + 1e-9 && b + 2 * clearance <= B + 1e-9;
};
const choose = (cardW, cardH, clearance, group) => {
  const options = C.ENVELOPES
    .filter((item) => item.group === group && independentlyFits(item, cardW, cardH, clearance))
    .sort((left, right) => (left.w * left.h) - (right.w * right.h) || left.code.localeCompare(right.code));
  return options.length ? options[0].code : null;
};
const cards = [
  [100, 150], [210, 99], [105, 148.5], [90, 90], [120, 180], [215.9, 139.7],
  [74.25, 210], [160, 226], [80, 111], [297, 140], [140, 140]
];
for (const [cardW, cardH] of cards) {
  for (const clearance of [0, 1, 3, 5, 8]) {
    const rows = C.ENVELOPES.map((item) => ({
      item,
      fits: C.fits(item, cardW, cardH, clearance)
    }));
    for (const row of rows) {
      assert.equal(row.fits, independentlyFits(row.item, cardW, cardH, clearance),
        'fit disagreement for ' + row.item.code + ' at ' + cardW + 'x' + cardH + ' margin ' + clearance);
    }
    const groupFits = (group) => rows.filter((row) => row.fits && row.item.group === group).map((row) => row.item);
    const iso = C.smallest(groupFits('ISO'));
    const us = C.smallest(groupFits('US'));
    assert.equal(iso ? iso.code : null, choose(cardW, cardH, clearance, 'ISO'), 'ISO pick ' + cardW + 'x' + cardH);
    assert.equal(us ? us.code : null, choose(cardW, cardH, clearance, 'US'), 'US pick ' + cardW + 'x' + cardH);
  }
}

// ---- Boundary: three millimetres of clearance is exactly enough for a
// 210 x 99 card in a No. 10 (241 - 6 = 235, 105 - 6 = 99); 3.1 mm drops it and
// the next North American size, No. 11, takes over.
assert.equal(panel(a4('tri', '3')).us.code, 'No. 10');
assert.equal(panel(a4('tri', '3.1')).us.code, 'No. 11');
assert.equal(panel(a4('tri', '3.1')).us.spare, 7.5);
assert.equal(panel(a4('tri', '3.1')).iso.code, 'DL');
// The largest accepted sheet is 2,000 mm and it fits no listed envelope.
const largest = panel({ sheetW: '2000', sheetH: '2000', unit: 'mm', fold: 'none', margin: '0' });
assert.equal(largest.cardW, 2000);
assert.equal(largest.iso, null);
assert.equal(largest.us, null);
assert.equal(failure({ sheetW: '2000.1', sheetH: '2000', unit: 'mm', fold: 'none', margin: '0' }),
  'The sheet width must be at most 2,000 mm (78.74 in).');
// The largest accepted clearance is 50 mm: C4 no longer holds A4, C3 does.
assert.equal(panel(a4('none', '50')).iso.code, 'C3');
assert.equal(failure({ sheetW: '210', sheetH: '297', unit: 'mm', fold: 'none', margin: '50.1' }),
  'The clearance must be at most 50 mm (1.97 in).');

// ---- More clearance never picks a smaller envelope, and the same card in
// inches and millimetres picks the same one.
let previousArea = 0;
for (const clearance of [0, 1, 2, 3, 4, 5, 6, 8, 10, 15]) {
  const picked = panel(a4('half', String(clearance))).iso;
  const area = picked ? picked.w * picked.h : Infinity;
  assert.ok(area >= previousArea, 'clearance ' + clearance + ' picked a smaller envelope');
  previousArea = area;
}
const metric = panel({ sheetW: '210', sheetH: '297', unit: 'mm', fold: 'tri', margin: '3' });
const imperial = panel({ sheetW: '8.267716535', sheetH: '11.692913386', unit: 'in', fold: 'tri', margin: '0.118110236' });
assert.equal(imperial.iso.code, metric.iso.code, 'units agree on the ISO pick');
assert.equal(imperial.us.code, metric.us.code, 'units agree on the US pick');

// ---- Refusals, pinned by the page's own wording.
const refusals = [
  [{ sheetW: '', sheetH: '297', unit: 'mm', fold: 'half', margin: '3' }, 'Enter the sheet width.'],
  [{ sheetW: 'wide', sheetH: '297', unit: 'mm', fold: 'half', margin: '3' }, 'The sheet width must be a number, such as 210 or 8.5.'],
  [{ sheetW: '21,0', sheetH: '297', unit: 'mm', fold: 'half', margin: '3' }, 'The sheet width must be a number, such as 210 or 8.5.'],
  [{ sheetW: '210', sheetH: '', unit: 'mm', fold: 'half', margin: '3' }, 'Enter the sheet height.'],
  [{ sheetW: '210', sheetH: 'long', unit: 'mm', fold: 'half', margin: '3' }, 'The sheet height must be a number, such as 297 or 11.'],
  [{ sheetW: '210', sheetH: '0', unit: 'mm', fold: 'half', margin: '3' }, 'The sheet height must be greater than 0.'],
  [{ sheetW: '0', sheetH: '297', unit: 'mm', fold: 'half', margin: '3' }, 'The sheet width must be greater than 0.'],
  [{ sheetW: '2100', sheetH: '297', unit: 'mm', fold: 'half', margin: '3' }, 'The sheet width must be at most 2,000 mm (78.74 in).'],
  [{ sheetW: '210', sheetH: '297', unit: 'mm', fold: 'z', margin: '3' }, 'Choose a fold from the list.'],
  [{ sheetW: '210', sheetH: '297', unit: 'cm', fold: 'half', margin: '3' }, 'Choose a sheet unit from the list.'],
  [{ sheetW: '210', sheetH: '297', unit: 'mm', fold: 'half', margin: '' }, 'Enter the clearance, or 0 for a card that fits the envelope exactly.'],
  [{ sheetW: '210', sheetH: '297', unit: 'mm', fold: 'half', margin: 'none' }, 'The clearance must be a number, such as 3 or 0.125.'],
  [{ sheetW: '210', sheetH: '297', unit: 'mm', fold: 'half', margin: '-1' }, 'The clearance cannot be negative.']
];
for (const [input, message] of refusals) {
  assert.equal(failure(input), message, JSON.stringify(input));
}

// ---- Catalog replay: every case in the shipped record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(entry.category, 'Crafts & Hobbies');
assert.equal(entry.subcategory, 'Planning');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.listed, true);
assert.ok(entry.method.length > 1200, 'the method explains the panels, table and limits');
assert.equal(entry.sources.length, 1, 'one source');
assert.deepEqual(entry.sources.map((source) => source.url), ['https://en.wikipedia.org/wiki/Envelope'], 'the size tables');
assert.equal(entry.testCases.length, 19, 'all catalog cases shipped');
const kinds = (kind) => entry.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(kinds('golden'), 6);
assert.equal(kinds('boundary'), 3);
assert.equal(kinds('validation'), 10);
for (const testCase of entry.testCases) {
  if (testCase.expected.expectedError) {
    assert.equal(failure(testCase.input), testCase.expected.expectedError, testCase.name);
    continue;
  }
  const result = run(testCase.input);
  for (const [key, value] of Object.entries(testCase.expected)) {
    assert.deepEqual(result[key], value, testCase.name + ' ' + key);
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
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const haystack = [tool.slug, tool.name, tool.description, (tool.aliases || []).join(' '), (tool.tags || []).join(' ')]
    .join(' ').toLowerCase();
  // "envelope" alone is a building-science term (the thermal envelope of a
  // house) and a pillow sham closure, so match the paper capability instead.
  assert.ok(!/envelope size|folded card|card fold|card and envelope|greeting card/.test(haystack),
    'no duplicate envelope or fold capability: ' + tool.slug);
}

// ---- The page stays self-contained, offline, labelled and keyboard accessible.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'page must not use the network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'page must not load remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'page must not load remote styles');
assert.ok(!/https?:\/\/(?!www\.w3\.org\/)/.test(html), 'page must not link off-site');
assert.ok(html.includes('<form id="cfe-form"'), 'form missing');
assert.ok(html.includes('id="cfe-sheet-w"') && html.includes('id="cfe-sheet-h"'), 'sheet inputs missing');
assert.ok(html.includes('id="cfe-unit"') && html.includes('id="cfe-fold"') && html.includes('id="cfe-margin"'), 'option inputs missing');
assert.ok(html.includes('id="cfe-envelopes"') && html.includes('id="cfe-notes"'), 'result blocks missing');
assert.ok(html.includes('aria-live="polite"'), 'results are announced');
assert.ok(html.includes('role="alert"'), 'errors are announced');
assert.ok(html.includes('inputmode="decimal"'), 'the inputs ask for a decimal keyboard');
assert.ok(!/<input[^>]+type="number"/.test(html), 'text fields keep full control of validation');
assert.ok(html.indexOf('id="cfe-out"') < html.indexOf('id="cfe-envelopes"'), 'the output block wraps the table');
assert.ok(!/Math\.random|Date\.now|performance\.now/.test(core), 'the core is deterministic');
for (const unit of ['mm', 'in']) {
  assert.ok(html.includes('value="' + unit + '"'), 'unit option missing: ' + unit);
}
for (const fold of ['half', 'tri', 'quarter', 'accordion', 'none']) {
  assert.ok(html.includes('value="' + fold + '"'), 'fold option missing: ' + fold);
}

console.log('card fold and envelope planner: all checks passed');
