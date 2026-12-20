/* Tablecloth size: the fixture comes from a separate Python model of the drop
   rule (table plus the drop twice, the vendor chart lookup and the floor
   comparison), plus the published chart rows and the page and catalog
   contracts. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'tablecloth-size-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* tcloak-core:start */';
const endMarker = '/* tcloak-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = TableclothCore;', sandbox);
const C = sandbox.module.exports;

const fixture = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/tablecloth_size_vectors.json'), 'utf8'));
const SCALARS = ['mode', 'shape', 'height', 'tableWidth', 'tableLength', 'tableDiameter',
  'clothWidth', 'clothLength', 'clothDiameter', 'dropWidth', 'dropLength', 'dropMin',
  'floorStatus', 'floorClearance', 'floorPuddle', 'tableLabel', 'clothLabel', 'metricLabel'];
const near = (actual, expected, label, tolerance) => {
  const tol = tolerance === undefined ? 1e-9 : tolerance;
  assert.ok(Number.isFinite(actual), label + ': ' + actual + ' is not a finite number');
  assert.ok(Math.abs(actual - expected) <= tol * Math.max(1, Math.abs(expected)),
    label + ': ' + actual + ' is not within ' + tol + ' of ' + expected);
};
const run = (input) => C.analyze(input);
const failure = (input) => {
  try { C.analyze(input); } catch (error) { return error.message; }
  return null;
};
const matchKey = (matches) => matches
  .map((entry) => [entry.label, entry.minDrop, entry.dropWidth, entry.dropLength, entry.status, entry.uniform].join(':'))
  .join('|');
const compare = (actual, expected, label) => {
  assert.deepEqual(Object.keys(actual).sort(), SCALARS.concat(['matches']).sort(), label + ' fields');
  for (const key of SCALARS) {
    if (expected[key] === null) {
      assert.equal(actual[key], null, label + ' ' + key);
    } else if (typeof expected[key] === 'number') {
      near(actual[key], expected[key], label + ' ' + key);
    } else {
      assert.equal(actual[key], expected[key], label + ' ' + key);
    }
  }
  assert.equal(matchKey(actual.matches), matchKey(expected.matches), label + ' chart matches');
};

// ---- The constants the page turns on.
assert.equal(JSON.stringify(C.LIMITS),
  JSON.stringify({ table: [12, 120], cloth: [12, 240], drop: [1, 48], height: [18, 42] }));
assert.equal(C.ROUND_SIZES.length, 13, 'thirteen round chart sizes');
assert.equal(C.RECT_SIZES.length, 23, 'twenty-three rectangular chart sizes');
for (const size of C.ROUND_SIZES) assert.ok(size >= 48 && size <= 132, 'round size inside the chart');
for (const size of C.RECT_SIZES) {
  assert.equal(size.length, 2, 'a rectangular size is width and length');
  assert.ok(size[0] <= size[1], 'rectangular sizes are stored short side first');
}

// ---- Rounding is two decimals, half away from zero, and the formatter trims.
assert.equal(C.round2(15), 15);
assert.equal(C.round2(14.994), 14.99);
assert.equal(C.round2(14.995), 15);
assert.equal(C.round2(152.40000000000002), 152.4);
assert.equal(C.fmt(60), '60');
assert.equal(C.fmt(62.5), '62.5');
assert.equal(C.fmt(152.4), '152.4');

// ---- The floor comparison: within half an inch of the height reads floor.
assert.equal(C.floorState(30, 30).status, 'floor');
assert.equal(C.floorState(29.6, 30).status, 'floor');
assert.equal(C.floorState(29, 30).status, 'above');
assert.equal(C.floorState(29, 30).clearance, 1);
assert.equal(C.floorState(48, 30).status, 'puddle');
assert.equal(C.floorState(48, 30).puddle, 18);
assert.equal(C.floorState(15, 42).clearance, 27);

// ---- The published chart rows, recomputed from the drop rule alone.
const CHART_ROUND = [[24, 48, 54, 84], [30, 54, 60, 90], [36, 60, 66, 96], [42, 66, 72, 102],
  [48, 72, 78, 108], [60, 84, 90, 120], [72, 96, 102, 132]];
for (const [table, dining, half, floorLength] of CHART_ROUND) {
  for (const [cloth, drop] of [[dining, 12], [half, 15], [floorLength, 30]]) {
    assert.equal(cloth, table + 2 * drop, 'printed round row ' + table + ' at ' + drop);
    const out = run({ mode: 'size', shape: 'round', diameter: String(table), height: '30',
      drop: String(drop) });
    near(out.clothDiameter, cloth, 'the page lands on the printed round size');
    near(out.dropMin, drop, 'the page reads the printed round drop');
  }
}
const CHART_RECT = [[72, 54, 96, 60, 102, 90, 132], [96, 54, 120, 60, 126, 90, 156]];
for (const [length, w12, l12, w15, l15, w30, l30] of CHART_RECT) {
  for (const [width, clothLength, drop] of [[w12, l12, 12], [w15, l15, 15], [w30, l30, 30]]) {
    assert.equal(width, 30 + 2 * drop, 'printed rectangle row');
    assert.equal(clothLength, length + 2 * drop, 'printed rectangle row length');
    const out = run({ mode: 'size', shape: 'rect', length: String(length), width: '30',
      height: '30', drop: String(drop) });
    near(out.clothWidth, width, 'the page lands on the printed rectangle width');
    near(out.clothLength, clothLength, 'the page lands on the printed rectangle length');
  }
}

// ---- The fixture: golden, boundary and validation cases from the reference.
for (const item of fixture.cases) {
  if (item.expectedError) {
    assert.equal(failure(item.input), item.expectedError,
      '[' + item.name + '] expected "' + item.expectedError + '"');
  } else {
    compare(run(item.input), item.expected, '[' + item.name + ']');
  }
}
assert.equal(fixture.cases.filter((item) => item.kind === 'golden').length, 13, 'thirteen golden cases');
assert.equal(fixture.cases.filter((item) => item.kind === 'boundary').length, 12, 'twelve boundary cases');
assert.equal(fixture.cases.filter((item) => item.kind === 'validation').length, 15, 'fifteen validation cases');

// ---- Identities: the cloth is the table plus the drop twice, the drop is half
// the overhang, and the chart matches never give less than the wanted drop.
for (const shape of ['rect', 'round']) {
  for (const dim of [12, 24, 30, 36, 48, 60, 72]) {
    for (const drop of [1, 6, 8, 12, 15, 24, 30, 42]) {
      const input = shape === 'round'
        ? { mode: 'size', shape: shape, diameter: String(dim), height: '30', drop: String(drop) }
        : { mode: 'size', shape: shape, length: String(dim * 1.5), width: String(dim),
          height: '30', drop: String(drop) };
      const out = run(input);
      near(out.dropMin, drop, 'the drop is the one asked for');
      if (shape === 'round') {
        near(out.clothDiameter, dim + 2 * drop, 'the round cloth is the diameter plus twice the drop');
      } else {
        near(out.clothWidth, dim + 2 * drop, 'the cloth width is the table width plus twice the drop');
        near(out.clothLength, dim * 1.5 + 2 * drop, 'the cloth length follows the table length');
      }
      assert.ok(out.matches.length <= 3, 'at most three chart rows');
      for (const match of out.matches) {
        assert.ok(match.minDrop >= out.dropMin - 1e-9, 'a chart row never gives less than the wanted drop');
      }
      const area = (match) => (shape === 'round' ? match.diameter * match.diameter : match.width * match.length);
      for (let i = 1; i < out.matches.length; i += 1) {
        assert.ok(area(out.matches[i]) >= area(out.matches[i - 1]), 'chart rows climb in size');
      }
      const backwards = shape === 'round'
        ? { mode: 'drop', shape: shape, diameter: String(dim), height: '30',
          clothDiameter: String(out.clothDiameter) }
        : { mode: 'drop', shape: shape, length: String(dim * 1.5), width: String(dim),
          height: '30', clothWidth: String(out.clothWidth), clothLength: String(out.clothLength) };
      near(run(backwards).dropMin, drop, 'the cloth reads back as the drop it was cut for');
    }
  }
}

// ---- A cloth exactly the table size gives no drop at all, not a negative one.
const flush = run({ mode: 'drop', shape: 'rect', length: '72', width: '30', height: '30',
  clothWidth: '30', clothLength: '72' });
assert.equal(flush.dropMin, 0);
assert.equal(flush.floorStatus, 'above');

// ---- Turning the cloth across the table is allowed and the page picks the
// orientation with more drop.
const turned = run({ mode: 'drop', shape: 'rect', length: '96', width: '30', height: '30',
  clothWidth: '60', clothLength: '126' });
near(turned.dropWidth, 15, 'a 60 wide cloth on a 30 wide table drops 15');
near(turned.dropLength, 15, 'and 15 along');
const oblong = run({ mode: 'drop', shape: 'rect', length: '72', width: '30', height: '30',
  clothWidth: '60', clothLength: '120' });
near(oblong.dropWidth, 15, 'the narrow axis takes the smaller overhang');
near(oblong.dropLength, 24, 'the long axis takes the larger one');
near(oblong.dropMin, 15, 'the reported drop is the smaller of the two');
assert.equal(oblong.floorStatus, 'above');
assert.equal(oblong.floorClearance, 15);
assert.equal(oblong.matches.length, 0, 'checking a cloth lists no chart rows');

// ---- The page contract: labelled fields, an announced result, no network.
for (const id of ['mode', 'shape', 'length', 'width', 'diameter', 'height', 'drop',
  'cloth-length', 'cloth-width', 'cloth-diameter']) {
  assert.match(html, new RegExp('<label class="f" for="' + id + '">'), id + ' has a label');
}
assert.match(html, /id="cloth-out"[^>]*aria-live="polite"/, 'the result is announced');
assert.match(html, /role="alert"/, 'the error is announced');
assert.match(html, /id="reset"/, 'there is a reset');
assert.match(html, /novalidate/, 'the form is validated by the page');
assert.match(html, /<option value="30">30 in — floor length<\/option>/, 'floor length is offered');
assert.match(html, /<option value="custom">Custom…<\/option>/, 'a custom drop is offered');
assert.equal((html.match(/ selected>/g) || []).length, 3, 'one option per select is selected');
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|https?:\/\//.test(html.replace(/href="\/assets\//g, '')),
  'the page makes no request and stores nothing');
const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'every element id is unique');

// ---- The catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'the catalog lists the tool');
assert.equal(record.name, 'Tablecloth Size Calculator');
assert.equal(record.category, 'Home & Garden');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.tags.includes('tablecloth') && record.tags.includes('table-linen'), 'tags name the job');
assert.ok(record.aliases.includes('Tablecloth Drop Calculator'), 'aliases cover the search spelling');
assert.ok(record.aliases.length >= 6, 'aliases cover the search spellings');
assert.ok(record.method.length > 1000, 'method records the relation and the limits');
assert.ok(record.method.includes('twice the drop'), 'method names the rule');
assert.ok(record.guidance.length > 80 && record.guidance.length < 500, 'guidance stays a banner');
assert.equal(record.sources.length, 3, 'three sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 60, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url.includes('premiertablelinens.com')), 'the chart is cited');
assert.ok(!/\bbearer\b/i.test(JSON.stringify(record)), 'no feedback identifiers');

assert.equal(catalog.tools.length, 3104, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2842, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Home & Garden').length, 80, 'Home & Garden count');

// ---- Every catalog case replays through the same core the page uses.
for (const item of record.testCases) {
  if (item.expectedError) {
    assert.equal(failure(item.input), item.expectedError, '[' + item.name + '] expected "' + item.expectedError + '"');
  } else {
    compare(run(item.input), item.expected, '[' + item.name + ']');
  }
}
assert.ok(record.testCases.length >= 30, 'the catalog carries the golden, boundary and validation cases');

console.log('tablecloth size: ok');
