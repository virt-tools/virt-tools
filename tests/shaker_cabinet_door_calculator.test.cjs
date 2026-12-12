/* Shaker cabinet door calculator: replays every catalog case, re-derives the door, rail and
   panel sizes from the opening independently of the page core, and pins the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'shaker-cabinet-door-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* door-core:start */';
const endMarker = '/* door-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|navigator\.|fetch\(|localStorage|XMLHttpRequest/.test(core),
  'the core stays free of DOM, storage and network access');

const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = DoorCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(catalog.tools.length, 2909, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2647, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Crafts & Hobbies').length, 74,
  'Crafts & Hobbies count');
assert.equal(entry.category, 'Crafts & Hobbies', 'category');
assert.equal(entry.subcategory, 'Planning', 'subcategory');
assert.equal(entry.risk, 'low', 'risk');
assert.equal(entry.maturity, 'draft', 'maturity');
assert.equal(entry.listed, true, 'listed');
assert.equal(entry.reviewedAt, null, 'not reviewed yet');
assert.equal(entry.testCases.length, 15, `expected 15 cases, found ${entry.testCases.length}`);
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'golden').length, 5, 'goldens pinned');
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'boundary').length, 3, 'boundaries pinned');
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'validation').length, 7, 'refusals pinned');
assert.equal(entry.sources.length, 0, 'the cut-list arithmetic is bespoke, so nothing is cited');
assert.ok(/shaker/i.test(entry.description) && /panel/i.test(entry.description), 'description names the door type');
assert.ok(typeof entry.method === 'string' && /groove depth/.test(entry.method), 'method is a plain string');
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'aliases are internally unique');
assert.equal(new Set(entry.tags).size, entry.tags.length, 'tags are internally unique');

// ---- No other record claims this slug, name or alias.
for (const other of catalog.tools) {
  if (other.slug === slug) continue;
  assert.notEqual(other.name.toLowerCase(), entry.name.toLowerCase(), `name claimed by ${other.slug}`);
  for (const alias of other.aliases || []) {
    assert.ok(!entry.aliases.map((value) => value.toLowerCase()).includes(alias.toLowerCase()),
      `alias ${alias} claimed by ${other.slug}`);
  }
}

const close = (actual, expected, label, tolerance = 0.05) => {
  assert.equal(typeof actual, 'number', `${label}: not a number`);
  assert.ok(Math.abs(actual - expected) <= tolerance,
    `${label}: expected ${expected}, got ${actual}`);
};

// ---- Catalog cases: every golden, boundary and refusal replayed through the page core.
for (const testCase of entry.testCases) {
  const label = testCase.name;
  if (testCase.expected.error) {
    assert.throws(() => C.run(testCase.input), (error) => error.message === testCase.expected.error, label);
    continue;
  }
  const result = C.run(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (typeof expected === 'number') {
      close(result[key], expected, `${label} / ${key}`);
    } else {
      assert.equal(result[key], expected, `${label} / ${key}`);
    }
  }
}

// ---- Independent model: door size from the opening, rails as the stile span plus tenons,
//      panel as the groove floors less the expansion gap. Nothing reads the page's own fields.
const base = {
  openingWidth: '600', openingHeight: '720', fit: 'overlay', doors: '1',
  overlay: '13', reveal: '2', centreGap: '3', stile: '60', rail: '60',
  groove: '8', tenon: '8', expansion: '3'
};
const rows = [
  { openingWidth: 610, openingHeight: 730, fit: 'overlay', doors: '1', overlay: 12, stile: 57, rail: 64, groove: 7, tenon: 6, expansion: 2.5 },
  { openingWidth: 900, openingHeight: 700, fit: 'overlay', doors: '2', overlay: 16, centreGap: 3, stile: 70, rail: 90, groove: 9, tenon: 9, expansion: 4 },
  { openingWidth: 450, openingHeight: 600, fit: 'inset', doors: '1', reveal: 2.5, stile: 45, rail: 55, groove: 6, tenon: 5, expansion: 1.5 },
  { openingWidth: 760, openingHeight: 1400, fit: 'inset', doors: '2', reveal: 3, stile: 80, rail: 110, groove: 10, tenon: 7, expansion: 5 },
  { openingWidth: 300, openingHeight: 300, fit: 'overlay', doors: '1', overlay: 0, stile: 30, rail: 30, groove: 4, tenon: 0, expansion: 0.5 },
  { openingWidth: 1200, openingHeight: 2100, fit: 'overlay', doors: '2', overlay: 18, centreGap: 4.5, stile: 100, rail: 130, groove: 12, tenon: 10, expansion: 6 }
];

for (const row of rows) {
  const doors = Number(row.doors);
  const overlay = row.fit === 'overlay' ? row.overlay : 0;
  const reveal = row.fit === 'inset' ? row.reveal : 0;
  const gap = doors === 2 ? row.centreGap || 0 : 0;
  const doorHeight = row.fit === 'overlay' ? row.openingHeight + 2 * overlay : row.openingHeight - 2 * reveal;
  const doorWidth = row.fit === 'overlay'
    ? (doors === 2 ? (row.openingWidth + 2 * overlay - gap) / 2 : row.openingWidth + 2 * overlay)
    : (doors === 2 ? (row.openingWidth - 3 * reveal) / 2 : row.openingWidth - 2 * reveal);
  const railBetween = doorWidth - 2 * row.stile;
  const panelBetween = doorHeight - 2 * row.rail;
  const railCut = railBetween + 2 * row.tenon;
  const panelWidth = railBetween + 2 * (row.groove - row.expansion);
  const panelHeight = panelBetween + 2 * (row.groove - row.expansion);
  const label = `independent ${row.fit}/${row.doors} ${row.openingWidth}x${row.openingHeight}`;
  const result = C.run({ ...base, ...row });
  const r1 = (value) => Math.round(value * 10) / 10;
  close(result.doorWidth, r1(doorWidth), `${label} door width`, 1e-9);
  close(result.doorHeight, r1(doorHeight), `${label} door height`, 1e-9);
  close(result.stileLength, r1(doorHeight), `${label} stile length`, 1e-9);
  close(result.railBetween, r1(railBetween), `${label} rail between`, 1e-9);
  close(result.railCutLength, r1(railCut), `${label} rail cut`, 1e-9);
  close(result.panelWidth, r1(panelWidth), `${label} panel width`, 1e-9);
  close(result.panelHeight, r1(panelHeight), `${label} panel height`, 1e-9);
  close(result.panelArea, panelWidth * panelHeight / 1e6, `${label} panel area`, 0.0006);
  close(result.totalPanelArea, doors * panelWidth * panelHeight / 1e6, `${label} total panel area`, 0.0012);
}

// ---- Relations: overlay widens the door by twice its value, a pair halves the width, a tenon
//      lengthens each rail by twice its value, and one millimetre of groove adds two to the panel.
const of = (over) => C.run({ ...base, ...over });
close(of({ overlay: '16' }).doorWidth - of({}).doorWidth, 6, 'overlay adds twice per side', 0.011);
close(of({ fit: 'inset' }).doorWidth - of({}).doorWidth, -30, 'inset swap', 0.011);
close(of({ doors: '2', centreGap: '0' }).doorWidth * 2, of({}).doorWidth, 'pair halves the width', 0.011);
close(of({ tenon: '10', groove: '10' }).railCutLength - of({}).railCutLength, 4, 'each tenon adds twice', 0.011);
close(of({ groove: '9' }).panelWidth - of({}).panelWidth, 2, 'groove depth widens the panel twice', 0.011);
close(of({ expansion: '4' }).panelWidth - of({}).panelWidth, -2, 'expansion narrows the panel twice', 0.011);
assert.equal(of({ doors: '2' }).doorCount, 2, 'the pair reports both doors');
close(of({ doors: '2' }).totalPanelArea, 2 * of({ doors: '2' }).panelArea, 'pair panel area doubles', 0.0011);

// ---- Half millimetres survive the split; nothing collapses to a whole number.
assert.equal(of({ doors: '2' }).doorWidth, 311.5);
assert.equal(of({ doors: '2' }).railCutLength, 207.5);
assert.equal(of({ overlay: '12.5' }).doorWidth, 625);

// ---- Empty and padded entries follow the same path as the form.
assert.equal(of({ openingWidth: ' 610 ' }).doorWidth, of({ openingWidth: '610' }).doorWidth);
assert.throws(() => of({ openingWidth: '' }), /Opening width must be a number/);
assert.throws(() => of({ expansion: '8' }), /must stay smaller than the groove depth/);

// ---- Page contract: labelled fields, one action, a live result region, no back link.
const fields = ['in-opening-width', 'in-opening-height', 'in-fit', 'in-doors', 'in-overlay',
  'in-reveal', 'in-centre-gap', 'in-stile', 'in-rail', 'in-groove', 'in-tenon', 'in-expansion'];
for (const id of fields) {
  assert.ok(html.includes(`id="${id}"`), `missing input ${id}`);
  assert.ok(new RegExp(`<label class="f" for="${id}"`).test(html), `missing label for ${id}`);
}
assert.ok(/<button class="primary" type="submit">Calculate<\/button>/.test(html), 'submit button');
assert.ok(/id="out" aria-live="polite"/.test(html), 'result region is announced');
assert.ok(/id="err" role="alert"/.test(html), 'errors are announced');
assert.ok(/id="wrap-reveal" hidden/.test(html), 'the inset fields start hidden');
assert.ok(/id="wrap-gap" hidden/.test(html), 'the centre gap starts hidden for a single door');
assert.ok(!/All tools|Back to all tools/.test(html), 'the shell owns the back link');
assert.ok(/floating panel/.test(html) && /groove/.test(html), 'the page explains the panel and groove');
assert.ok(!/<script[^>]+src="https?:/.test(html), 'no third-party scripts');

console.log(`${slug}: ${entry.testCases.length} catalog cases, ${rows.length} independent rows, contract pinned`);
