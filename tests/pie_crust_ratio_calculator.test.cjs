/* Pie crust ratio calculator: the flour/dough/pan scaling, the tin geometry,
   the catalog cases, the invariants over a grid of batches, uniqueness and
   the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'pie-crust-ratio-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* crust-core:start */';
const endMarker = '/* crust-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = PieCrustCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const plan = (input) => C.plan(input);
const failure = (input) => {
  try {
    C.plan(input);
  } catch (error) {
    return error.message;
  }
  return 'no error';
};
const close = (actual, expected, label, slack) => {
  assert.equal(typeof actual, 'number', label + ' is a number');
  const tolerance = slack === undefined ? 1e-9 * Math.max(1, Math.abs(expected)) : slack;
  assert.ok(Math.abs(actual - expected) <= tolerance, label + ': ' + actual + ' != ' + expected);
};
const plain = (value) => JSON.parse(JSON.stringify(value));

// ---- Defaults and limits are what the page advertises.
assert.deepEqual(plain(C.DEFAULTS), {
  fatPercent: 66.7, waterPercent: 33.3, saltPercent: 1,
  thicknessMm: 3, panTop: 9, panBottom: 8, panDepth: 1.5, crusts: 1
});
assert.deepEqual(plain(C.LIMITS), {
  flourMin: 20, flourMax: 5000,
  doughMin: 50, doughMax: 12000,
  fatMin: 20, fatMax: 100,
  waterMin: 5, waterMax: 60,
  saltMin: 0, saltMax: 4,
  thicknessMin: 1, thicknessMax: 8,
  topMin: 4, topMax: 20,
  bottomMin: 2, bottomMax: 20,
  depthMin: 0.5, depthMax: 4
});
assert.equal(C.DENSITY, 1.15);

// ---- Flour first is exact: the three percentages of the flour weight.
const flour = plan({ basis: 'flour', flourGrams: 300 });
close(flour.flourGrams, 300, 'flour');
close(flour.fatGrams, 200.1, 'fat');
close(flour.waterGrams, 99.9, 'water');
close(flour.saltGrams, 3, 'salt');
close(flour.doughGrams, 603, 'total dough is the sum');
assert.equal(flour.basis, 'flour');
assert.equal(flour.areaCm2, null, 'no tin area without a tin');

// ---- Dough first inverts the same relation.
const dough = plan({ basis: 'dough', doughGrams: 603 });
close(dough.flourGrams, 300, 'dough inverts to flour');
close(dough.fatGrams, 200.1, 'dough inverts to fat');
close(dough.doughGrams, 603, 'the target weight is kept');

// ---- String values straight from a form control behave like numbers.
const strings = plan({ basis: 'Flour', flourGrams: ' 300 ', fatPercent: '66.7', waterPercent: '33.3', saltPercent: '1' });
close(strings.doughGrams, 603, 'form strings parse');
assert.equal(strings.basis, 'flour');

// ---- The tin geometry, checked against a fine numerical integration.
const top = 9, bottom = 8, depth = 1.5;
const rt = top * 2.54 / 2, rb = bottom * 2.54 / 2, h = depth * 2.54;
const slant = Math.sqrt((rt - rb) ** 2 + h * h);
const wall = Math.PI * (rb + rt) * slant;
let numericWall = 0;
const slices = 4000;
for (let i = 0; i < slices; i += 1) {
  const t = (i + 0.5) / slices;
  const radius = rb + (rt - rb) * t;
  numericWall += 2 * Math.PI * radius * (slant / slices);
}
close(wall, numericWall, 'the wall formula matches the swept surface', 1e-6);
const baseArea = Math.PI * rb * rb;
const lidArea = Math.PI * rt * rt;
const single = plan({ basis: 'pan', panTop: top, panBottom: bottom, panDepth: depth, crusts: 1, thicknessMm: 3 });
close(single.areaCm2, baseArea + wall, 'single crust is the base plus the wall', 1e-6);
close(single.panDoughGrams, single.areaCm2 * 0.3 * C.DENSITY, 'dough is area times 3 mm times density', 1e-6);
const double = plan({ basis: 'pan', panTop: top, panBottom: bottom, panDepth: depth, crusts: 2, thicknessMm: 3 });
close(double.areaCm2, baseArea + wall + lidArea, 'a double crust adds the lid', 1e-6);
close(double.panDoughGrams - single.panDoughGrams, lidArea * 0.3 * C.DENSITY, 'the lid is the only difference', 1e-6);
close(double.flourGrams * 2.01, double.doughGrams, 'the flour split holds in pan mode');
assert.equal(single.crusts, 1);
assert.equal(double.crusts, 2);
close(single.pan.slantCm, slant, 'the reported slant height');

// Every catalog case replays.
assert.ok(Array.isArray(record.testCases) && record.testCases.length >= 30, 'the record carries its cases');
for (const testCase of record.testCases) {
  const label = 'case ' + JSON.stringify(testCase.name);
  if (testCase.expectedError) {
    assert.equal(failure(testCase.input), testCase.expectedError, label);
    continue;
  }
  const result = plan(testCase.input);
  for (const key of Object.keys(testCase.expected)) {
    const expected = testCase.expected[key];
    const actual = result[key];
    if (typeof expected === 'number') close(actual, expected, label + ' ' + key, 1e-3);
    else assert.equal(actual, expected, label + ' ' + key);
  }
}
const kinds = new Set(record.testCases.map((testCase) => testCase.kind));
for (const kind of ['golden', 'boundary', 'validation']) assert.ok(kinds.has(kind), 'case kind ' + kind);

// ---- Invariants over a grid: the ratio holds, scaling is linear, geometry grows.
for (const fat of [20, 45, 66.7, 100]) {
  for (const water of [5, 20, 33.3, 60]) {
    for (const salt of [0, 1, 4]) {
      const factor = 1 + fat / 100 + water / 100 + salt / 100;
      for (const grams of [50, 300, 2500]) {
        const result = plan({ basis: 'flour', flourGrams: grams, fatPercent: fat, waterPercent: water, saltPercent: salt });
        const label = [grams, fat, water, salt].join('/');
        close(result.doughGrams, grams * factor, label + ' dough factor');
        close(result.fatGrams, grams * fat / 100, label + ' fat');
        close(result.waterGrams, grams * water / 100, label + ' water');
        close(result.saltGrams, grams * salt / 100, label + ' salt');
        close(result.fatGrams + result.waterGrams + result.saltGrams + result.flourGrams, result.doughGrams, label + ' parts add up');
        const twice = plan({ basis: 'flour', flourGrams: grams * 2, fatPercent: fat, waterPercent: water, saltPercent: salt });
        close(twice.doughGrams, result.doughGrams * 2, label + ' doubling the flour doubles the dough');
      }
    }
  }
}

// Round trip: the dough a flour batch makes rebuilds the same ingredients.
for (const fat of [25, 50, 66.7, 90]) {
  for (const water of [10, 25, 33.3, 50]) {
    const first = plan({ basis: 'flour', flourGrams: 250, fatPercent: fat, waterPercent: water, saltPercent: 1.5 });
    const again = plan({ basis: 'dough', doughGrams: first.doughGrams, fatPercent: fat, waterPercent: water, saltPercent: 1.5 });
    close(again.flourGrams, first.flourGrams, 'flour round trip');
    close(again.fatGrams, first.fatGrams, 'fat round trip');
    close(again.doughGrams, first.doughGrams, 'dough round trip');
  }
}

// Pan scaling: a wider or deeper tin needs more dough, and a thicker sheet weighs more.
for (const thickness of [1, 3, 8]) {
  let previous = 0;
  for (const topDiameter of [4, 6, 9, 12, 20]) {
    const result = plan({ basis: 'pan', panTop: topDiameter, panBottom: Math.max(2, topDiameter - 2),
      panDepth: 1.5, crusts: 2, thicknessMm: thickness });
    assert.ok(result.areaCm2 > previous, 'wider tins have more area at ' + topDiameter);
    previous = result.areaCm2;
    close(result.panDoughGrams, result.areaCm2 * (thickness / 10) * C.DENSITY, 'thickness scales the weight', 1e-6);
    close(result.flourGrams * 2.01, result.doughGrams, 'pan dough keeps the default ratio', 1e-6);
  }
}
const shallow = plan({ basis: 'pan', panTop: 9, panBottom: 8, panDepth: 0.5, crusts: 1, thicknessMm: 3 });
const deep = plan({ basis: 'pan', panTop: 9, panBottom: 8, panDepth: 4, crusts: 1, thicknessMm: 3 });
assert.ok(deep.doughGrams > shallow.doughGrams, 'a deeper tin needs more dough');

// ---- Refusals.
assert.equal(failure({ basis: 'flour', flourGrams: '' }), 'Flour must be between 20 and 5000 grams.');
assert.equal(failure({ basis: 'flour' }), 'Flour must be between 20 and 5000 grams.');
assert.equal(failure({ basis: 'dough', doughGrams: 49 }), 'Dough must be between 50 and 12000 grams.');
assert.equal(failure({ basis: 'flour', flourGrams: 300, fatPercent: 19 }), 'Fat must be between 20 and 100 percent of the flour weight.');
assert.equal(failure({ basis: 'flour', flourGrams: 300, waterPercent: 61 }), 'Water must be between 5 and 60 percent of the flour weight.');
assert.equal(failure({ basis: 'flour', flourGrams: 300, saltPercent: 4.5 }), 'Salt must be between 0 and 4 percent of the flour weight.');
assert.equal(failure({ basis: 'pan', panTop: 9, panBottom: 9, panDepth: 1.5, crusts: 2, thicknessMm: 0.9 }),
  'Rolled thickness must be between 1 and 8 millimetres.');
assert.equal(failure({ basis: 'pan', panTop: 8, panBottom: 9, panDepth: 1.5, crusts: 1, thicknessMm: 3 }),
  'The bottom diameter cannot be larger than the top.');
assert.equal(failure({ basis: 'pan', panTop: 9, panBottom: 8, panDepth: 1.5, crusts: 3, thicknessMm: 3 }),
  'Choose one crust or two.');
assert.equal(failure({ basis: 'tin', flourGrams: 300 }), 'Choose how to start: flour, dough weight or pan size.');
assert.equal(failure({}), 'Flour must be between 20 and 5000 grams.');

// ---- Catalog shape: the tool is new, low risk, Food, and not a duplicate.
assert.equal(record.category, 'Food');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.match(record.added, /^2026-12-10T\d\d:\d\d:\d\dZ$/);
assert.equal(record.reviewedAt, null);
assert.equal(record.sources.length, 2, 'the two references are recorded');
for (const source of record.sources) {
  assert.ok(source.title && source.title.length > 20, 'a described source: ' + source.title);
  assert.match(source.url, /^https:\/\/en\.wikipedia\.org\/wiki\//, 'a fetched reference: ' + source.url);
}
assert.ok(record.method.length > 400, 'the method explains the arithmetic');
assert.ok(record.guidance.length > 80, 'the guidance tells the reader what to do');

const normalise = (value) => String(value).toLowerCase().replace(/[^a-z0-9]+/g, '');
const mine = [record.slug, record.name, ...record.aliases].map(normalise);
for (const other of catalog.tools) {
  if (other.slug === slug) continue;
  const theirs = [other.slug, other.name, ...(other.aliases || [])].map(normalise);
  for (const value of mine) {
    assert.ok(!theirs.includes(value), 'duplicate name or alias: ' + value + ' on ' + other.slug);
  }
  assert.ok(!/pie crust|pie dough|shortcrust|pastry dough|3-2-1/.test(JSON.stringify(other).toLowerCase()),
    'another pie crust tool exists: ' + other.slug);
}

// ---- The catalog keeps growing and stays balanced.
assert.equal(catalog.tools.length, 2904, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2642, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Food').length, 73, 'Food count');

// ---- Page contract.
assert.match(html, /<html lang="en">/);
assert.match(html, /<meta name="viewport"/);
assert.match(html, /<link rel="stylesheet" href="\/assets\/style.css">/);
assert.match(html, /<script src="\/assets\/app.js"><\/script>/);
assert.match(html, /<div id="site-header"><\/div>/);
assert.match(html, /<h1>Pie Crust Ratio Calculator<\/h1>/);
assert.match(html, /<form id="crust-form" novalidate>/);
assert.equal((html.match(/<h1/g) || []).length, 1, 'one page heading');
assert.equal((html.match(/<label\b/g) || []).length, 13, 'every control is labelled');
assert.equal((html.match(/<input\b/g) || []).length, 12, 'three basis radios and nine numbers');
assert.equal((html.match(/<select\b/g) || []).length, 1, 'one crust-count select');
assert.equal((html.match(/<button type="submit">/g) || []).length, 1);
assert.equal((html.match(/<button type="button"/g) || []).length, 1);
assert.ok(!/\bfetch\(|XMLHttpRequest|import\s*\(|\beval\(|new Function|localStorage|sessionStorage/.test(html),
  'no network calls, no eval, no storage');
assert.ok(!/<iframe|<img|<canvas|<link rel="(?!stylesheet)/.test(html), 'no embedded media');
assert.ok(!/https?:\/\/(?!www\.w3\.org)/.test(html), 'no external reference in the page');
assert.match(html, /nothing is stored and nothing is sent/i, 'the privacy note stays on the page');
assert.match(html, /min-height:46px/, 'controls keep a touch-sized target');
assert.match(html, /\.field\[hidden\]\{display:none\}/, 'the hidden basis fields really hide');
assert.match(html, /--on-accent/, 'the primary button uses the on-accent token');
assert.equal((html.match(/\/\* crust-core:start \*\//g) || []).length, 1);
assert.equal((html.match(/\/\* crust-core:end \*\//g) || []).length, 1);

const ids = ['crust-form', 'basis-flour', 'basis-dough', 'basis-pan', 'flour-field', 'dough-field',
  'crusts-field', 'pan-fields', 'flour', 'dough', 'crusts', 'pan-top', 'pan-bottom', 'pan-depth',
  'thickness', 'fat', 'water', 'salt', 'reset', 'err', 'out'];
for (const id of ids) {
  assert.ok(html.includes('id="' + id + '"'), 'missing id ' + id);
}

console.log('pie crust ratio calculator OK: ' + record.testCases.length +
  ' catalog cases, ' + (4 * 4 * 3 * 3) + ' flour grid batches, ' + (4 * 4) +
  ' round trips, pan scaling over 3 thicknesses and 5 tin sizes, refusals, uniqueness and page contract OK');
