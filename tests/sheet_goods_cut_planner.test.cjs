/* Sheet goods cut planning: the row-by-row packer re-derived independently, the
   kerf and trim arithmetic, the catalog cases, validation messages, and the page
   contract for the sheet goods cut planner. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'sheet-goods-cut-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* nest-core:start */';
const endMarker = '/* nest-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = NestCore;', sandbox);
const C = sandbox.module.exports;

const near = (got, want, message) => {
  assert.ok(Math.abs(got - want) < 1e-9, message + ' (' + got + ' vs ' + want + ')');
};
const failure = (input) => {
  try { C.calculate(input); } catch (error) { return error.message; }
  return null;
};
const placementsOf = (result) => result.sheets.map((sheet) => sheet.placements
  .map((piece) => [piece.x, piece.y, piece.width, piece.length]));
// The page core runs in a separate VM realm, so its arrays carry a different
// Array.prototype; compare the numbers rather than the prototypes.
const sameLayout = (got, want, message) => {
  assert.equal(got.length, want.length, message + ': sheet count');
  for (let sheet = 0; sheet < got.length; sheet += 1) {
    assert.equal(got[sheet].length, want[sheet].length, message + ': pieces on sheet ' + (sheet + 1));
    for (let piece = 0; piece < got[sheet].length; piece += 1) {
      for (let field = 0; field < 4; field += 1) {
        assert.ok(Object.is(got[sheet][piece][field], want[sheet][piece][field]),
          message + ': sheet ' + (sheet + 1) + ' piece ' + (piece + 1) + ' field ' + field);
      }
    }
  }
};

// ---- The documented defaults and limits.
assert.equal(C.DEFAULTS.sheetWidth, 1220);
assert.equal(C.DEFAULTS.sheetLength, 2440);
assert.equal(C.DEFAULTS.kerf, 3);
assert.equal(C.DEFAULTS.margin, 0);
assert.equal(C.DEFAULTS.rotation, 'free');
assert.equal(C.DEFAULTS.parts.length, 2, 'the page opens with an example part list');

// ---- An independent implementation of the documented row packer.
function reference(input) {
  const sheetWidth = input.sheetWidth === undefined ? 1220 : Number(input.sheetWidth);
  const sheetLength = input.sheetLength === undefined ? 2440 : Number(input.sheetLength);
  const kerf = input.kerf === undefined ? 3 : Number(input.kerf);
  const margin = input.margin === undefined ? 0 : Number(input.margin);
  const free = (input.rotation || 'free') === 'free';
  const usableWidth = sheetWidth - 2 * margin;
  const usableLength = sheetLength - 2 * margin;
  let items = [];
  input.parts.forEach((part, index) => {
    const qty = part.qty === undefined ? 1 : Number(part.qty);
    const label = part.label || 'Part ' + (index + 1);
    let width = Number(part.width);
    let length = Number(part.length);
    if (width > usableWidth && free && length <= usableWidth) {
      [width, length] = [length, width];
    }
    for (let copy = 0; copy < qty; copy += 1) items.push({ label, width, length, order: items.length });
  });
  items.sort((a, b) => {
    if (b.length !== a.length) return b.length - a.length;
    if (b.width !== a.width) return b.width - a.width;
    if (a.label < b.label) return -1;
    if (a.label > b.label) return 1;
    return a.order - b.order;
  });
  const sheets = [];
  let sheet = null;
  let shelf = null;
  const startSheet = () => { sheet = { placements: [] }; sheets.push(sheet); shelf = null; };
  startSheet();
  items.forEach((item) => {
    let placed = false;
    if (shelf) {
      const gap = shelf.count ? kerf : 0;
      if (item.length <= shelf.height && shelf.x + gap + item.width <= usableWidth) {
        sheet.placements.push([shelf.x + gap, shelf.y, item.width, item.length]);
        shelf.x += gap + item.width;
        shelf.count += 1;
        placed = true;
      } else if (free && item.width <= shelf.height && shelf.x + gap + item.length <= usableWidth) {
        sheet.placements.push([shelf.x + gap, shelf.y, item.length, item.width]);
        shelf.x += gap + item.length;
        shelf.count += 1;
        placed = true;
      }
    }
    if (placed) return;
    let y = shelf ? shelf.y + shelf.height + kerf : 0;
    let w = item.width;
    let h = item.length;
    if (y + h > usableLength && free && y + w <= usableLength && h <= usableWidth) {
      [w, h] = [h, w];
    }
    if (y + h > usableLength) {
      startSheet();
      y = 0;
      w = item.width;
      h = item.length;
      if (y + h > usableLength && free && h <= usableWidth && w <= usableLength) [w, h] = [h, w];
    }
    sheet.placements.push([0, y, w, h]);
    shelf = { y, height: h, x: w, count: 1 };
  });
  return { sheets, usableWidth, usableLength };
}

// ---- Random plans: the page core must match the reference packer exactly.
let seed = 20261208;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const whole = (low, high) => low + Math.floor(random() * (high - low + 1));
let randomPlans = 0;
for (let run = 0; run < 40; run += 1) {
  const sheetWidth = whole(600, 2800);
  const sheetLength = whole(600, 3000);
  const kerf = whole(0, 6);
  const margin = whole(0, 40);
  const free = random() < 0.6;
  const parts = [];
  const rows = whole(1, 6);
  const usableWidth = sheetWidth - 2 * margin;
  const usableLength = sheetLength - 2 * margin;
  for (let row = 0; row < rows; row += 1) {
    parts.push({ label: 'P' + String.fromCharCode(65 + row), qty: whole(1, 5),
      width: whole(50, Math.min(700, usableWidth)), length: whole(50, Math.min(900, usableLength)) });
  }
  const input = { sheetWidth, sheetLength, kerf, margin, rotation: free ? 'free' : 'grain', parts };
  let result;
  try {
    result = C.calculate(input);
  } catch (error) {
    assert.ok(/does not fit|no usable sheet area/.test(error.message), 'unexpected failure: ' + error.message);
    continue;
  }
  const want = reference(input);
  sameLayout(placementsOf(result), want.sheets.map((sheet) => sheet.placements), 'plan ' + run);
  assert.equal(result.sheetCount, want.sheets.length, 'sheet count ' + run);
  assert.equal(result.usableWidth, want.usableWidth, 'usable width ' + run);
  assert.equal(result.usableLength, want.usableLength, 'usable length ' + run);
  randomPlans += 1;

  // Geometry: inside the usable area, no overlaps, kerf honoured between rows.
  for (const sheet of result.sheets) {
    const placed = sheet.placements;
    for (const piece of placed) {
      assert.ok(piece.x >= -1e-9, 'piece starts outside the sheet');
      assert.ok(piece.y >= -1e-9, 'piece starts above the sheet');
      assert.ok(piece.x + piece.width <= result.usableWidth + 1e-9, 'piece runs past the usable width');
      assert.ok(piece.y + piece.length <= result.usableLength + 1e-9, 'piece runs past the usable length');
    }
    for (let a = 0; a < placed.length; a += 1) {
      for (let b = a + 1; b < placed.length; b += 1) {
        const overlapX = Math.min(placed[a].x + placed[a].width, placed[b].x + placed[b].width) - Math.max(placed[a].x, placed[b].x);
        const overlapY = Math.min(placed[a].y + placed[a].length, placed[b].y + placed[b].length) - Math.max(placed[a].y, placed[b].y);
        assert.ok(!(overlapX > 1e-9 && overlapY > 1e-9), 'pieces overlap');
      }
    }
    const rowsUsed = new Set(placed.map((piece) => piece.y));
    const ordered = Array.from(rowsUsed).sort((a, b) => a - b);
    for (let index = 1; index < ordered.length; index += 1) {
      const above = placed.filter((piece) => piece.y === ordered[index - 1]);
      const depth = Math.max(...above.map((piece) => piece.length));
      assert.ok(ordered[index] >= ordered[index - 1] + depth + result.kerf - 1e-9, 'rows are one kerf apart');
    }
  }
  near(result.yieldPercent, result.partAreaM2 / result.sheetAreaM2 * 100, 'yield follows the areas');
}
assert.equal(randomPlans, 40, 'every random plan was compared');

// ---- Kerf, trim and yield arithmetic on checked examples.
const eight = C.calculate({ sheetWidth: 1220, sheetLength: 2440, kerf: 0, margin: 0, rotation: 'free',
  parts: [{ label: 'Shelf', qty: 8, width: 610, length: 610 }] });
assert.equal(eight.sheetCount, 1);
assert.equal(eight.partCount, 8);
near(eight.partAreaM2, 8 * 0.61 * 0.61, 'part area of eight squares');
near(eight.yieldPercent, 100, 'a sheet filled exactly is 100 percent used');
sameLayout([placementsOf(eight)[0]], [[
  [0, 0, 610, 610], [610, 0, 610, 610],
  [0, 610, 610, 610], [610, 610, 610, 610],
  [0, 1220, 610, 610], [610, 1220, 610, 610],
  [0, 1830, 610, 610], [610, 1830, 610, 610]
]], 'eight squares');

const kerfed = C.calculate({ sheetWidth: 1220, sheetLength: 2440, kerf: 3, margin: 0, rotation: 'free',
  parts: [{ label: 'Shelf', qty: 8, width: 610, length: 610 }] });
assert.equal(kerfed.sheetCount, 3, '3 mm of kerf allows only one 610 mm part per row and three rows');
assert.equal(kerfed.sheets[0].placements.length, 3);

const trimmed = C.calculate({ sheetWidth: 1220, sheetLength: 2440, kerf: 3, margin: 10, rotation: 'grain',
  parts: [{ label: 'Door', qty: 1, width: 1200, length: 2420 }] });
near(trimmed.usableWidth, 1200, 'trim narrows the usable width');
near(trimmed.usableLength, 2420, 'trim shortens the usable length');
near(trimmed.trimAreaM2, (1220 * 2440 - 1200 * 2420) / 1e6, 'trim area');
near(trimmed.wasteAreaM2, trimmed.trimAreaM2, 'a full sheet part leaves only trim');
near(trimmed.yieldPercent, 2904 / 2976.8 * 100, 'yield counts the whole sheet');

// ---- Grain locking keeps the entered orientation.
assert.equal(failure({ sheetWidth: 1220, sheetLength: 2440, kerf: 3, margin: 0, rotation: 'grain',
  parts: [{ label: 'Rail', qty: 4, width: 2000, length: 100 }] }),
'Rail (2,000 x 100 mm) does not fit on the usable sheet (1,220 x 2,440 mm).');
const turned = C.calculate({ sheetWidth: 1220, sheetLength: 2440, kerf: 3, margin: 0, rotation: 'free',
  parts: [{ label: 'Rail', qty: 4, width: 2000, length: 100 }] });
sameLayout([placementsOf(turned)[0]], [[[0, 0, 100, 2000], [103, 0, 100, 2000], [206, 0, 100, 2000], [309, 0, 100, 2000]]], 'turned rails');

// ---- Validation wording comes from the page itself.
assert.equal(failure({ sheetWidth: '', parts: [{ width: 600, length: 400 }] }), 'Sheet width is required.');
assert.equal(failure({ sheetWidth: 'wide', parts: [{ width: 600, length: 400 }] }),
  'Sheet width must be a number from 50 to 6,000 millimetres.');
assert.equal(failure({ sheetWidth: 1220, sheetLength: 2440, kerf: 25, parts: [{ width: 600, length: 400 }] }),
  'Blade kerf must be a number from 0 to 20 millimetres.');
assert.equal(failure({ sheetWidth: 400, sheetLength: 2440, kerf: 3, margin: 250, parts: [{ width: 300, length: 400 }] }),
  'The edge trim leaves no usable sheet area.');
assert.equal(failure({ sheetWidth: 1220, sheetLength: 2440, kerf: 3, parts: [] }), 'Add at least one part.');
assert.equal(failure({ sheetWidth: 1220, sheetLength: 2440, kerf: 3,
  parts: [{ qty: 2.5, width: 600, length: 400 }] }),
'Part 1 quantity must be a whole number from 1 to 200 pieces.');
assert.equal(failure({ sheetWidth: 1220, sheetLength: 2440, kerf: 3,
  parts: Array.from({ length: 25 }, () => ({ width: 100, length: 100 })) }),
'Plan at most 24 part rows at a time.');
assert.equal(failure({ sheetWidth: 1220, sheetLength: 2440, kerf: 3,
  parts: [{ qty: 201, width: 100, length: 100 }] }),
'Part 1 quantity must be a whole number from 1 to 200 pieces.');
assert.equal(failure({ sheetWidth: 1220, sheetLength: 2440, kerf: 3, rotation: 'sideways',
  parts: [{ width: 600, length: 400 }] }), 'Part orientation must be free or grain.');
assert.equal(failure({ sheetWidth: 1220, sheetLength: 2440, kerf: 3,
  parts: [{ label: 'Blanks', width: '', length: '' }] }), 'Part 1 width is required.');

// ---- Catalog record and its cases must agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
assert.equal(catalog.tools.length, 2845, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, 2584, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Crafts & Hobbies').length, 72, 'Crafts count');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Sheet Goods Cut Planner');
assert.equal(record.category, 'Crafts & Hobbies');
assert.equal(record.subcategory, 'Planning');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.ok(record.description.length > 100, 'description is descriptive');
assert.ok(record.guidance.length > 100, 'guidance explains when to use it');
assert.ok(record.method.includes('kerf'), 'method explains the kerf');
assert.ok(record.method.includes('row'), 'method explains the row packing');
assert.ok(record.method.includes('browser'), 'method documents local execution');
assert.deepEqual(record.sources, [], 'bespoke packing carries no invented citation');
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(record.testCases.length, 16, 'catalog case count');
assert.equal(kinds('golden'), 5, 'five golden cases');
assert.equal(kinds('boundary'), 5, 'five boundary cases');
assert.equal(kinds('validation'), 6, 'six validation cases');
for (const testCase of record.testCases) {
  if (testCase.expectedError) {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const result = C.calculate(testCase.input);
  const expected = testCase.expected;
  assert.equal(result.sheetCount, expected.sheetCount, testCase.name + ': sheets');
  assert.equal(result.partCount, expected.partCount, testCase.name + ': pieces');
  if (expected.partAreaM2 !== undefined) near(result.partAreaM2, expected.partAreaM2, testCase.name + ': part area');
  if (expected.trimAreaM2 !== undefined) near(result.trimAreaM2, expected.trimAreaM2, testCase.name + ': trim area');
  if (expected.wasteAreaM2 !== undefined) near(result.wasteAreaM2, expected.wasteAreaM2, testCase.name + ': waste area');
  near(Number(result.yieldPercent.toFixed(3)), expected.yieldPercent, testCase.name + ': yield');
  if (expected.sheets) sameLayout(placementsOf(result), expected.sheets, testCase.name + ': layout');
}

// The new record's slug, name and aliases must not collide with any other record.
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
for (const tag of ['woodworking', 'plywood', 'cut-list', 'nesting']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');

// ---- Page contract: shared assets, labels, live results, touch targets.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 8, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
assert.ok(/<form id="cut-form" novalidate>/.test(html), 'the form is a real form and does not native-validate');
assert.ok(/<label for="sheet-width">Width<\/label>/.test(html), 'the sheet width has a real label');
assert.ok(/<label for="sheet-length">Length<\/label>/.test(html), 'the sheet length has a real label');
assert.ok(/<label for="kerf">Blade kerf<\/label>/.test(html), 'the kerf has a real label');
assert.ok(/<div class="err" id="err" role="alert" aria-live="polite">/.test(html), 'errors are announced');
assert.ok(/aria-live="polite" aria-atomic="true"/.test(html), 'results are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/addEventListener\("input", run\)/.test(html), 'the result follows typing');
assert.ok(/setAttribute\("aria-label"/.test(html), 'the part rows are labelled for screen readers');
assert.ok(/setAttribute\("role", "img"\)/.test(html), 'each layout diagram is described');
const urls = [...html.matchAll(/https?:\/\/[^\s"')]+/g)].map((match) => match[0]);
for (const url of urls) assert.equal(url, 'http://www.w3.org/2000/svg', 'only the SVG namespace is referenced');
assert.ok(!/<img\b|<iframe\b|@import|src="https?:/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('sheet goods cut planner: 40 re-derived plans, 16 catalog cases, kerf and trim arithmetic and the page contract pass');
