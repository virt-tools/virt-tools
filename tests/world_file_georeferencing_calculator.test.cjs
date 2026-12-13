/* World file georeferencing: an independent corner-based model, pinned hand-worked
   results, catalog replay, refusals and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'world-file-georeferencing-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* world-file-georeferencing-core:start */';
const endMarker = '/* world-file-georeferencing-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|fetch\(|localStorage|navigator\./.test(core), 'the core stays free of DOM and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = WorldFileCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.solve(input));
const failure = (input) => {
  try { C.solve(input); } catch (error) { return error.message; }
  return null;
};

// ---- An independent model. The page multiplies the affine matrix by the pixel
// vector; this model shifts to the GDAL corner convention first and then walks
// from the corner with the geotransform coefficients, so an algebra slip in one
// form does not cancel in the other.
function oracle(input) {
  const num = (key, fallback) => {
    const value = input[key] === undefined ? fallback : String(input[key]).trim();
    return Number(value);
  };
  const a = num('a'), d = num('d'), b = num('b'), e = num('e'), c = num('c'), f = num('f');
  const gt = [c - a / 2 - b / 2, a, b, f - d / 2 - e / 2, d, e];
  const det = gt[1] * gt[5] - gt[2] * gt[4];
  let col, row, x, y;
  if ((input.mode || 'pixel') === 'pixel') {
    col = num('col');
    row = num('row');
    x = gt[0] + (col + 0.5) * gt[1] + (row + 0.5) * gt[2];
    y = gt[3] + (col + 0.5) * gt[4] + (row + 0.5) * gt[5];
  } else {
    x = num('x');
    y = num('y');
    const dx = x - gt[0];
    const dy = y - gt[3];
    col = (gt[5] * dx - gt[2] * dy) / det - 0.5;
    row = (gt[1] * dy - gt[4] * dx) / det - 0.5;
  }
  return { x, y, col, row, width: Math.hypot(a, d), height: Math.hypot(b, e), area: Math.abs(det), gt };
}

// ---- Hand-worked results from the GDAL sample file (A 60, D 0, B 0, E -60,
// C 440750, F 3751290), checked by hand against the equations on the page.
const GDAL = { a: '60', d: '0', b: '0', e: '-60', c: '440750', f: '3751290' };
const first = run({ ...GDAL, col: '0', row: '0' });
assert.equal(first.head, 'X 440750 \u00b7 Y 3751290', 'first pixel centre');
assert.equal(first.sub, 'Pixel centre 0, 0', 'first pixel subline');
assert.deepEqual(first.gt, [440720, 60, 0, 3751320, 0, -60], 'the corner-based geotransform');
const tenth = run({ ...GDAL, col: '10', row: '20' });
assert.equal(tenth.x, 441350, 'ten columns east');
assert.equal(tenth.y, 3750090, 'twenty rows south');
const back = run({ ...GDAL, mode: 'map', x: '441350', y: '3750090' });
assert.equal(back.col, 10, 'map X back to a column');
assert.equal(back.row, 20, 'map Y back to a row');
const corner = run({ ...GDAL, col: '-0.5', row: '-0.5' });
assert.equal(corner.x, 440720, 'the raster corner is -0.5, -0.5 in pixel space');
assert.equal(corner.y, 3751320, 'the raster corner keeps the corner Y');
const turned = run({ a: '0', d: '5', b: '5', e: '0', c: '0', f: '0', col: '10', row: '10' });
assert.equal(turned.x, 50, 'a quarter turn maps the column step onto Y');
assert.equal(turned.y, 50, 'a quarter turn maps the row step onto X');
assert.equal(turned.rotation, 90, 'the column axis is a quarter turn from east');

// ---- The default page example renders the GDAL row ten, twenty.
assert.equal(first.width, 60, 'north-up pixel width');
assert.equal(first.height, 60, 'north-up pixel height');
assert.equal(first.area, 3600, 'north-up pixel area');
assert.equal(first.rotation, 0, 'a north-up file has no grid rotation');

// ---- Rotation and skew keep their identities.
const ROT = { a: '49.5', d: '10.2', b: '10.2', e: '-49.5', c: '440750.25', f: '3751290.75' };
const skew = run({ ...ROT, col: '3.5', row: '7.25' });
assert.equal(skew.x, 440997.45, 'rotated X');
assert.equal(skew.y, 3750967.575, 'rotated Y');
const close = (actual, expected, label) => assert.ok(Math.abs(actual - expected) <= 1e-6 * Math.max(1, Math.abs(expected)),
  label + ': ' + actual + ' vs ' + expected);
close(skew.width, 50.539984, 'rotated pixel width is the length of (A, D)');
close(skew.height, 50.539984, 'rotated pixel height is the length of (B, E)');
close(skew.area, 2554.29, 'rotated pixel area');
close(skew.rotation, 11.643431, 'rotated grid angle');
const skewBack = run({ ...ROT, mode: 'map', x: '441000', y: '3750000' });
close(skewBack.col, -0.314383, 'rotated reverse column');
close(skewBack.row, 26.010976, 'rotated reverse row');

// ---- Seeded sweep against the corner-based model.
let seed = 20261213;
function random() {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
}
const text = (value) => {
  const fixed = value.toFixed(4);
  return fixed === '-0.0000' ? '0' : fixed;
};
let compared = 0;
for (let trial = 0; trial < 420; trial += 1) {
  const scale = Math.pow(10, -3 + random() * 9);
  const base = {
    a: text((0.2 + random() * 1.8) * scale),
    d: text((random() - 0.5) * 1.2 * scale),
    b: text((random() - 0.5) * 1.2 * scale),
    e: text(-(0.2 + random() * 1.8) * scale),
    c: text((random() - 0.5) * 3e6),
    f: text((random() - 0.5) * 3e6)
  };
  const pixelMode = random() < 0.55;
  const input = pixelMode
    ? { ...base, mode: 'pixel', col: text((random() - 0.5) * 9000), row: text((random() - 0.5) * 9000) }
    : { ...base, mode: 'map', x: text(Number(base.c) + (random() - 0.5) * 3e5), y: text(Number(base.f) + (random() - 0.5) * 3e5) };
  const result = run(input);
  const model = oracle(input);
  const tolerance = (value) => 1e-6 * Math.max(1, Math.abs(value));
  for (const key of ['x', 'y', 'col', 'row']) {
    assert.ok(Math.abs(result[key] - model[key]) <= tolerance(model[key]),
      key + ' in trial ' + trial + ' ' + JSON.stringify(input));
  }
  for (const [index, key] of [[0, 'gt0'], [1, 'gt1'], [2, 'gt2'], [3, 'gt3'], [4, 'gt4'], [5, 'gt5']]) {
    assert.ok(Math.abs(result.gt[index] - model.gt[index]) <= tolerance(model.gt[index]),
      key + ' in trial ' + trial);
  }
  assert.ok(Math.abs(result.area - model.area) <= 1e-9 * Math.max(1, model.area), 'area in trial ' + trial);
  assert.ok(Number.isFinite(result.x) && Number.isFinite(result.y), 'finite answer in trial ' + trial);
  compared += 1;
}
assert.ok(compared > 400, 'the sweep compared enough cases');

// ---- Round trip: pixel to map and back through the page.
for (let trial = 0; trial < 60; trial += 1) {
  const scale = Math.pow(10, -2 + random() * 6);
  const base = {
    a: text((0.2 + random() * 1.8) * scale),
    d: text((random() - 0.5) * scale),
    b: text((random() - 0.5) * scale),
    e: text(-(0.2 + random() * 1.8) * scale),
    c: text((random() - 0.5) * 2e6),
    f: text((random() - 0.5) * 2e6)
  };
  const col = text((random() - 0.5) * 4000);
  const row = text((random() - 0.5) * 4000);
  const forward = run({ ...base, mode: 'pixel', col, row });
  const reverse = run({ ...base, mode: 'map', x: String(forward.x), y: String(forward.y) });
  assert.ok(Math.abs(reverse.col - Number(col)) < 1e-5, 'round trip column in trial ' + trial);
  assert.ok(Math.abs(reverse.row - Number(row)) < 1e-5, 'round trip row in trial ' + trial);
}

// ---- Refusals, pinned by exact message.
const refusals = [
  [{ a: '', d: '0', b: '0', e: '-60', c: '0', f: '0', col: '1', row: '1' }, 'Enter the pixel size A.'],
  [{ a: '60', d: '', b: '0', e: '-60', c: '0', f: '0', col: '1', row: '1' }, 'Enter the rotation D.'],
  [{ a: '60', d: '0', b: '0', e: '-60', c: '', f: '0', col: '1', row: '1' }, 'Enter the upper-left X (C).'],
  [{ a: '60', d: '0', b: '0', e: '-60', c: '0', f: ' ', col: '1', row: '1' }, 'Enter the upper-left Y (F).'],
  [{ a: '60', d: '0', b: '0', e: '-60', c: '0', f: '0', col: '', row: '1' }, 'Enter the pixel column.'],
  [{ a: '60', d: '0', b: '0', e: '-60', c: '0', f: '0', col: '1', row: '' }, 'Enter the pixel row.'],
  [{ a: '60x', d: '0', b: '0', e: '-60', c: '0', f: '0', col: '1', row: '1' },
    'The pixel size A must be a plain number, like 60 or -60.0.'],
  [{ a: '60', d: '0', b: '0', e: '-6e1', c: '0', f: '0', col: '1', row: '1' },
    'The pixel size E must be a plain number, like 60 or -60.0.'],
  [{ a: '1', d: '1', b: '1', e: '1', c: '0', f: '0', col: '1', row: '1' },
    'A \u00d7 E \u2212 B \u00d7 D is 0, so the file maps the whole raster onto a single point; check the pixel sizes and rotations.'],
  [{ a: '60', d: '0', b: '0', e: '-60', c: '0', f: '0', col: '1000000001', row: '1' },
    'The pixel column must be from -1000000000 to 1000000000.'],
  [{ mode: 'map', a: '60', d: '0', b: '0', e: '-60', c: '0', f: '0', x: '', y: '0' }, 'Enter the map X.'],
  [{ mode: 'map', a: '60', d: '0', b: '0', e: '-60', c: '0', f: '0', x: '0', y: 'north' },
    'The map Y must be a plain number, like 60 or -60.0.'],
  [{ mode: 'sideways', a: '60', d: '0', b: '0', e: '-60', c: '0', f: '0', x: '0', y: '0' },
    'Choose a direction: pixel to map, or map to pixel.']
];
for (const [input, message] of refusals) {
  assert.equal(failure(input), message, JSON.stringify(input));
}

// ---- Catalog replay: every case in the shipped record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(entry.category, 'Geography', 'category');
assert.equal(entry.subcategory, 'Coordinates', 'subcategory');
assert.equal(entry.risk, 'low', 'risk');
assert.equal(entry.maturity, 'draft', 'maturity');
assert.equal(entry.listed, true, 'listed');
assert.ok(entry.method.length > 900, 'the method explains the transform');
assert.equal(entry.sources.length, 2, 'two sources');
assert.deepEqual(entry.sources.map((source) => source.url), [
  'https://gdal.org/en/stable/drivers/raster/wld.html',
  'https://gdal.org/en/stable/tutorials/geotransforms_tut.html'
], 'the sources are the file format and the geotransform');
assert.equal(entry.testCases.length, 20, 'all catalog cases shipped');
const kinds = (kind) => entry.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(kinds('golden'), 5, 'golden cases');
assert.equal(kinds('boundary'), 5, 'boundary cases');
assert.equal(kinds('validation'), 10, 'validation cases');
for (const testCase of entry.testCases) {
  if (testCase.expected.expectedError) {
    assert.equal(failure(testCase.input), testCase.expected.expectedError, testCase.name);
    continue;
  }
  const result = run(testCase.input);
  for (const [key, value] of Object.entries(testCase.expected)) {
    if (key === 'head' || key === 'sub') {
      assert.equal(result[key], value, testCase.name + ' ' + key);
      continue;
    }
    assert.ok(Math.abs(result[key] - value) <= 1e-6 * Math.max(1, Math.abs(value)),
      testCase.name + ' ' + key + ': ' + result[key] + ' vs ' + value);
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
for (const tag of ['geography', 'coordinates', 'world-file', 'georeferencing', 'gdal']) {
  assert.ok(entry.tags.includes(tag), 'new tag present: ' + tag);
}
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const haystack = [tool.slug, tool.name, tool.description, (tool.aliases || []).join(' ')]
    .join(' ').toLowerCase();
  assert.ok(!/world file|georeferenc|geotransform|\btfw\b/.test(haystack),
    'no duplicate capability: ' + tool.slug);
}

// ---- The page stays self-contained, offline and keyboard accessible.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'page must not use the network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'page must not load remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'page must not load remote styles');
assert.ok(!/https?:\/\//.test(html), 'page must not link off-site');
assert.ok(html.includes('<form id="wf-form"'), 'form missing');
assert.ok(html.includes('<div id="site-header"></div>'), 'shared header hook missing');
assert.ok(html.includes('aria-live="polite"'), 'result region must be announced');
assert.ok(html.includes('role="alert"'), 'error region must be announced');
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'page must not use inline event handlers');
assert.ok(!/type="hidden"/i.test(html), 'no hidden inputs');
assert.ok(!/autocomplete="on"/.test(html), 'inputs are not autocompleted');
assert.equal((html.match(/<h1/g) || []).length, 1, 'one page heading');
assert.equal((html.match(/<button /g) || []).length, 2, 'one action and one copy button');
for (const id of ['in-a', 'in-d', 'in-b', 'in-e', 'in-c', 'in-f', 'in-col', 'in-row', 'in-x', 'in-y']) {
  assert.ok(html.includes('id="' + id + '"'), 'control ' + id + ' missing');
  assert.ok(new RegExp('<label[^>]+for="' + id + '"').test(html), 'label for ' + id + ' missing');
  assert.ok(new RegExp('id="' + id + '"[^>]*inputmode="decimal"').test(html), 'numeric keyboard for ' + id);
}
assert.ok(/min-height:44px/.test(html), 'controls are at least 44 px tall');
const ids = Array.from(html.matchAll(/\sid="([^"]+)"/g), (match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'no duplicate ids');

console.log('world file georeferencing: ' + entry.testCases.length + ' catalog cases, '
  + compared + ' samples compared with a corner-based model, '
  + refusals.length + ' refusals and the offline contract pass');
