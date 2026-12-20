/* Regression checks for the rug tufting yarn calculator core. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'frontend/tools/rug-tufting-yarn-calculator/index.html'), 'utf8');
const startMarker = '/* rug-tufting-core:start */';
const endMarker = '/* rug-tufting-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'Rug tufting core markers missing');
const sandbox = {module: {}};
vm.createContext(sandbox);
vm.runInContext(html.slice(start, end + endMarker.length) + '\nmodule.exports = RugTuftingCore;', sandbox);
const C = sandbox.module.exports;
const close = (actual, expected, label) => assert.ok(Math.abs(actual - expected) <= Math.max(1e-9, Math.abs(expected) * 1e-10), `${label || 'value'}: ${actual} != ${expected}`);
// Reported metres and centimetres are rounded to two decimals, so allow half a unit in the last place.
const shown = (actual, expected, label) => assert.ok(Math.abs(actual - expected) <= 0.0051, `${label || 'value'}: ${actual} != ${expected}`);
const failure = (fn) => { try { fn(); } catch (error) { return error.message; } return null; };
const floorTo = (value) => Math.floor(value + 1e-9);

// ---- The documented default frame: 80 x 150 cm, 12 mm pile, 3.2 x 4 mm spacing.
const standard = C.solve({});
assert.equal(standard.columns, 250);
assert.equal(standard.rows, 375);
assert.equal(standard.tufts, 93750);
assert.equal(standard.yarnPerTuft, 34);
assert.equal(standard.neatMeters, 3187.5);
assert.equal(standard.wasteMeters, 318.75);
assert.equal(standard.totalMeters, 3506.25);
assert.equal(standard.cones, 18);
assert.equal(standard.coverageWidth, 80);
assert.equal(standard.coverageLength, 150);
assert.equal(standard.trimmed, false);
assert.equal(standard.areaSquareMetres, 1.2);
assert.equal(standard.tuftsPerCm2, 7.81);
assert.equal(standard.metersPerSquareMetre, 2921.9);

// ---- A spacing that does not divide the frame is trimmed to the last whole stitch.
const odd = C.solve({width: '83', length: '151', pile: '10', across: '3.2', rowGap: '4', waste: '10', cone: '200'});
assert.equal(odd.columns, 259);
assert.equal(odd.rows, 377);
assert.equal(odd.coverageWidth, 82.88);
assert.equal(odd.coverageLength, 150.8);
assert.equal(odd.trimmed, true);

// ---- Validation refuses every malformed field by name.
assert.match(failure(() => C.solve({width: ''})), /^Rug width must be a number from 10 to 500 cm\.$/);
assert.match(failure(() => C.solve({width: '9'})), /^Rug width/);
assert.match(failure(() => C.solve({width: '501'})), /^Rug width/);
assert.match(failure(() => C.solve({width: '3,2'})), /^Rug width/);
assert.match(failure(() => C.solve({width: '-80'})), /^Rug width/);
assert.match(failure(() => C.solve({length: '1e2'})), /^Rug length/);
assert.match(failure(() => C.solve({length: '1001'})), /^Rug length/);
assert.match(failure(() => C.solve({pile: '1'})), /^Pile height must be a number from 2 to 50 mm\.$/);
assert.match(failure(() => C.solve({pile: '51'})), /^Pile height/);
assert.match(failure(() => C.solve({across: '0.5'})), /^Stitch spacing across/);
assert.match(failure(() => C.solve({across: '21'})), /^Stitch spacing across/);
assert.match(failure(() => C.solve({across: '3.125'})), /^Stitch spacing across/);
assert.match(failure(() => C.solve({rowGap: '0'})), /^Row spacing/);
assert.match(failure(() => C.solve({rowGap: '21'})), /^Row spacing/);
assert.match(failure(() => C.solve({waste: '51'})), /^Waste allowance must be a number from 0 to 50 percent\.$/);
assert.match(failure(() => C.solve({waste: '1e1'})), /^Waste allowance/);
assert.match(failure(() => C.solve({cone: '0'})), /^Yarn per cone must be a number from 1 to 1000 metres\.$/);
assert.match(failure(() => C.solve({cone: '1001'})), /^Yarn per cone/);
assert.equal(C.readNumber(' 007 ', C.FIELDS.rowGap), 7, 'surrounding spaces are ignored');

// ---- Independent enumeration: rebuild every figure from the grid and pile alone.
let enumerated = 0;
for (const width of [10, 80, 200, 500]) {
  for (const length of [10, 150, 1000]) {
    for (const across of [1, 3.2, 20]) {
      for (const rowGap of [1, 4, 20]) {
        for (const pile of [2, 12, 50]) {
          for (const waste of [0, 10, 50]) {
            const result = C.solve({
              width: String(width), length: String(length), pile: String(pile),
              across: String(across), rowGap: String(rowGap), waste: String(waste), cone: '200'
            });
            const columns = floorTo(width * 10 / across);
            const rows = floorTo(length * 10 / rowGap);
            const tufts = columns * rows;
            const perTuft = 2 * pile + C.BACKING_ALLOWANCE;
            const neat = tufts * perTuft / 1000;
            const total = neat * (1 + waste / 100);
            assert.equal(result.columns, columns);
            assert.equal(result.rows, rows);
            assert.equal(result.tufts, tufts);
            close(result.yarnPerTuft, perTuft);
            shown(result.neatMeters, neat, 'neat length');
            shown(result.wasteMeters, total - neat, 'waste length');
            shown(result.totalMeters, total, 'total length');
            assert.equal(result.cones, Math.ceil(total / 200 - 1e-9));
            shown(result.coverageWidth, columns * across / 10);
            shown(result.coverageLength, rows * rowGap / 10);
            assert.equal(result.trimmed,
              Math.abs(columns * across / 10 - width) > 0.005 || Math.abs(rows * rowGap / 10 - length) > 0.005);
            shown(result.tuftsPerCm2, tufts / (width * length), 'density');
            enumerated += 1;
          }
        }
      }
    }
  }
}
assert.equal(enumerated, 972, `enumerated ${enumerated} configurations`);

// ---- Properties: deeper pile always costs more yarn, coarser spacing always less.
let previous = 0;
for (const pile of [2, 4, 8, 12, 20, 35, 50]) {
  const result = C.solve({pile: String(pile)});
  assert.ok(result.totalMeters > previous, 'total yarn must rise with pile height');
  previous = result.totalMeters;
}
let previousDensity = Infinity;
for (const across of [1, 1.6, 2, 3.2, 5, 10, 20]) {
  const result = C.solve({across: String(across)});
  assert.ok(result.tuftsPerCm2 < previousDensity, 'density must fall as spacing widens');
  assert.ok(result.totalMeters > 0 && result.cones >= 1);
  previousDensity = result.tuftsPerCm2;
}
for (const waste of [0, 5, 10, 25, 50]) {
  const result = C.solve({waste: String(waste)});
  shown(result.totalMeters, result.neatMeters * (1 + waste / 100), 'waste scales the total');
}

// ---- Replay every canonical catalog case.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const records = catalog.tools.filter((tool) => tool.slug === 'rug-tufting-yarn-calculator');
assert.equal(records.length, 1, 'catalog must contain exactly one rug tufting calculator');
const record = records[0];
assert.equal(record.name, 'Rug Tufting Yarn Calculator');
assert.equal(record.category, 'Crafts & Hobbies');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.deepEqual(record.sources, [], 'bespoke arithmetic carries no citation');
assert.ok(record.aliases.includes('Tufting Yarn Calculator'));
assert.ok(record.testCases.length >= 24, 'catalog carries golden, boundary and validation checks');
const counts = {};
for (const testCase of record.testCases) {
  counts[testCase.kind] = (counts[testCase.kind] || 0) + 1;
  const expected = testCase.expected;
  if (expected.ok === false) {
    assert.equal(failure(() => C.solve(testCase.input)), expected.error, testCase.name);
    continue;
  }
  const actual = C.solve(testCase.input);
  for (const [key, value] of Object.entries(expected)) {
    if (key === 'ok') continue;
    if (value === null) {
      assert.equal(actual[key], null, `${testCase.name}: ${key}`);
      continue;
    }
    if (typeof value === 'boolean') {
      assert.equal(actual[key], value, `${testCase.name}: ${key}`);
      continue;
    }
    assert.ok(Math.abs(actual[key] - value) <= 1e-3 + 1e-6 * Math.abs(value), `${testCase.name}: ${key} ${actual[key]} vs ${value}`);
  }
}
assert.ok(counts.golden >= 5 && counts.boundary >= 12 && counts.validation >= 12, JSON.stringify(counts));

// ---- Nothing else in the catalog shares this identity.
const normalise = (value) => value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const mine = new Set([normalise(record.slug), normalise(record.name), ...record.aliases.map(normalise)]);
for (const other of catalog.tools) {
  if (other.slug === record.slug) continue;
  const theirs = [normalise(other.slug), normalise(other.name), ...other.aliases.map(normalise)];
  for (const name of theirs) assert.ok(!mine.has(name), `duplicate identity: ${name}`);
}

// ---- Counts the release ships.
assert.equal(catalog.tools.length, 3100, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2838, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Crafts & Hobbies').length, 80,
  'Crafts & Hobbies count');

// ---- Page contract: labels, live region, layout and offline behaviour.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 8, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing id: ' + id);
for (const id of ['width', 'length', 'pile', 'across', 'rowGap', 'waste', 'cone']) {
  assert.ok(new RegExp('<label[^>]*\\bfor="' + id + '"').test(html), 'control has a label: ' + id);
  assert.ok(new RegExp('id="' + id + '"[^>]*aria-describedby="' + id + '-hint"').test(html),
    'control points at its hint: ' + id);
}
assert.ok(/id="status"[^>]*role="status"[^>]*aria-live="polite"/.test(html), 'the status line is a live region');
assert.ok(/<title>[^<]+<\/title>/.test(html), 'the page has a title');
assert.ok(/name="description" content="[^"]{80,}"/.test(html), 'the page has a description');
assert.ok(/@media\(max-width:560px\)/.test(html), 'the grid collapses on narrow screens');
assert.ok(/min-height:44px/.test(html), 'controls keep a 44 px target');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page stays ASCII');
assert.ok(!/https?:\/\//.test(html), 'the page fetches nothing');
assert.ok(!/localStorage|sessionStorage|document\.cookie|fetch\(|XMLHttpRequest/.test(html),
  'the page stores and sends nothing');

console.log(`rug-tufting-yarn-calculator: all checks passed (${record.testCases.length} catalog cases and ${enumerated} independently checked configurations)`);
