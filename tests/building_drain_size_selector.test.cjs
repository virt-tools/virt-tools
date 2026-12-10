/* Regression checks for the Building Drain Size Selector: the catalog cases,
   the IPC Table 710.1(1) capacities, the water closet minimum, refusals and
   the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'building-drain-size-selector';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* drain-core:start */';
const endMarker = '/* drain-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = DrainCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Building Drain Size Selector');
assert.equal(record.category, 'Home Systems');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
for (const tag of ['home-systems', 'plumbing', 'drainage', 'sanitary-drainage', 'building-drain',
  'dfu', 'fixture-units', 'drain-sizing', 'pipe-sizing', 'estimation-calculation']) {
  assert.ok(record.tags.includes(tag), `tag ${tag}`);
}
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are unique');
assert.ok(new Set(record.aliases.map((alias) => alias.toLowerCase())).size >= 8,
  'the aliases cover distinct spellings');
assert.ok(record.aliases.length >= 12, 'aliases cover the search spellings');
assert.ok(record.method.length > 900, 'method records the arithmetic');
assert.ok(record.guidance.length > 100 && record.guidance.length < 500, 'guidance stays a banner');
assert.equal(record.sources.length, 2, 'two sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'every source has an https URL');
  assert.ok(source.title.length > 60, 'the source titles describe what they support');
}
assert.match(record.sources[0].url, /\.pdf$/, 'the code-table source is a document');

assert.equal(catalog.tools.length, 2854, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2593, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Home Systems').length, 71, 'Home Systems count');

// The slug, name and aliases must not be shared with another record.
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const others = [tool.slug, tool.name, ...(tool.aliases || [])].map((value) => value.toLowerCase());
  for (const value of [record.slug, record.name, ...record.aliases]) {
    assert.ok(!others.includes(value.toLowerCase()), `"${value}" collides with ${tool.slug}`);
  }
}

const close = (actual, expected, label, tolerance = 1e-9) => {
  assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)),
    `${label}: expected ${expected}, got ${actual}`);
};

function failure(input) {
  try {
    C.select(input);
  } catch (error) {
    return error.message;
  }
  return null;
}

// ---- The catalog cases replay through the shipped core.
const kinds = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of record.testCases) {
  kinds[testCase.kind] += 1;
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, `${testCase.name}: refusal text`);
    continue;
  }
  const result = C.select(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    const actual = result[key];
    if (typeof expected === 'number') {
      close(actual, expected, `${testCase.name}: ${key}`);
    } else {
      assert.equal(actual, expected, `${testCase.name}: ${key}`);
    }
  }
}
assert.equal(kinds.golden, 14, 'fourteen golden cases');
assert.equal(kinds.boundary, 8, 'eight boundary cases');
assert.equal(kinds.validation, 12, 'twelve validation cases');
assert.equal(record.testCases.length, 34, 'thirty-four catalog cases');

// ---- IPC Table 710.1(1), transcribed independently here.
const capacityTable = [
  [1.25, [null, null, 1, 1]],
  [1.5, [null, null, 3, 3]],
  [2, [null, null, 21, 26]],
  [2.5, [null, null, 24, 31]],
  [3, [null, 36, 42, 50]],
  [4, [null, 180, 216, 250]],
  [5, [null, 390, 480, 575]],
  [6, [null, 700, 840, 1000]],
  [8, [1400, 1600, 1920, 2300]],
  [10, [2500, 2900, 3500, 4200]],
  [12, [3900, 4600, 5600, 6700]],
  [15, [7000, 8300, 10000, 12000]],
];
assert.equal(C.ROWS.length, capacityTable.length, 'twelve pipe sizes');
for (let index = 0; index < capacityTable.length; index += 1) {
  assert.equal(C.ROWS[index].diameter, capacityTable[index][0], `row ${index} diameter`);
  assert.deepEqual(Array.from(C.ROWS[index].caps), capacityTable[index][1], `row ${index} caps`);
  if (index > 0) assert.ok(C.ROWS[index].diameter > C.ROWS[index - 1].diameter, 'rows ascend');
}
assert.deepEqual(Array.from(C.SLOPES, (slope) => slope.id), ['1/16', '1/8', '1/4', '1/2'], 'four slopes');
assert.equal(C.SLOPES[0].inch, 0.0625, 'sixteenth rise');
assert.equal(C.SLOPES[3].inch, 0.5, 'half inch rise');
close(C.SLOPES[1].percent, 1.0416667, 'eighth percent', 1e-6);
assert.equal(C.WC_MINIMUM, 3, 'water closet minimum');
assert.equal(C.MAX_LOAD, 12000, 'table maximum');

// ---- Size names read as pipe trade sizes.
assert.equal(C.diameterLabel(1.25), '1-1/4 in');
assert.equal(C.diameterLabel(1.5), '1-1/2 in');
assert.equal(C.diameterLabel(2.5), '2-1/2 in');
assert.equal(C.diameterLabel(4), '4 in');
assert.equal(C.diameterLabel(15), '15 in');
assert.equal(C.formatDFU(12000), '12,000');
assert.equal(C.formatDFU(1380), '1,380');
assert.equal(C.formatDFU(0.5), '0.5');

// ---- The smallest listed size wins, and the slope column decides.
const quarter = C.select({ load: '20', slope: '1/4', waterCloset: false });
assert.equal(quarter.diameter, 2, 'two inch for 20 DFU at a quarter');
assert.equal(quarter.capacity, 21, 'two inch capacity');
close(quarter.headroom, 1, 'two inch spare capacity');
assert.equal(quarter.smallerDiameter, 1.5, 'next smaller size');
assert.equal(quarter.smallerCapacity, 3, 'next smaller capacity');
assert.equal(quarter.forcedByMinimum, false, 'load sets the size');

const flat = C.select({ load: '20', slope: '1/16', waterCloset: false });
assert.equal(flat.diameter, 8, 'a sixteenth starts at eight inch');
assert.equal(flat.smallerDiameter, null, 'nothing smaller is listed');
assert.equal(flat.headroom, 1380, 'eight inch headroom at a sixteenth');

const steep = C.select({ load: '20', slope: '1/2', waterCloset: false });
assert.equal(steep.diameter, 2, 'two inch still the smallest at a half');
assert.equal(steep.capacity, 26, 'two inch capacity at a half');

// ---- The water closet minimum skips the small rows and is reported.
const wcQuarter = C.select({ load: '20', slope: '1/4', waterCloset: true });
assert.equal(wcQuarter.diameter, 3, 'three inch minimum with a water closet');
assert.equal(wcQuarter.forcedByMinimum, true, 'the minimum sets this size');
assert.equal(wcQuarter.smallerDiameter, null, 'no smaller row is allowed');

const wcEighth = C.select({ load: '36', slope: '1/8', waterCloset: true });
assert.equal(wcEighth.diameter, 3, 'three inch carries 36 DFU at an eighth');
assert.equal(wcEighth.forcedByMinimum, false, 'the load needs the three inch here');

const over = C.select({ load: '36.5', slope: '1/8', waterCloset: true });
assert.equal(over.diameter, 4, 'half a unit over needs four inch');
assert.equal(over.forcedByMinimum, false, 'the load sets the four inch');

// ---- The same load is shown at every slope.
const bySlope = C.select({ load: '42', slope: '1/8', waterCloset: true });
assert.deepEqual(Array.from(bySlope.bySlope, (row) => row.id), ['1/16', '1/8', '1/4', '1/2'], 'slope order');
assert.deepEqual(Array.from(bySlope.bySlope, (row) => row.diameter), [8, 4, 3, 3], 'size by slope');
assert.deepEqual(Array.from(bySlope.bySlope, (row) => row.capacity), [1400, 180, 42, 50], 'capacity by slope');

// ---- Refusals carry the page's own wording.
assert.equal(failure({ load: '', slope: '1/4' }), 'Enter the drainage load as a number of fixture units.');
assert.equal(failure({ load: '0', slope: '1/4' }), 'Enter a drainage load above 0 fixture units.');
assert.equal(failure({ load: '12001', slope: '1/4' }), 'The table stops at 12,000 fixture units.');
assert.equal(failure({ load: '42', slope: '1/3' }),
  'Choose a slope of 1/16, 1/8, 1/4 or 1/2 inch per foot.');
assert.equal(failure({ load: '42', slope: '1/4', waterCloset: 'maybe' }),
  'Choose whether the drain serves a water closet.');
assert.equal(failure({ load: '7000.5', slope: '1/16' }),
  'A load of 7,000.5 DFU is above the 7,000 DFU the table allows at 1/16 inch per foot.');
assert.equal(failure({ load: '8600', slope: '1/8' }),
  'A load of 8,600 DFU is above the 8,300 DFU the table allows at 1/8 inch per foot.');
assert.equal(failure({ load: '10001', slope: '1/4' }),
  'A load of 10,001 DFU is above the 10,000 DFU the table allows at 1/4 inch per foot.');

// ---- Page contract: the form, labels and local-only resources.
for (const id of ['load', 'slope', 'slope-read', 'wc', 'drain-err', 'drain-out', 'submit', 'reset']) {
  assert.ok(html.includes(`id="${id}"`), `page has #${id}`);
}
const ids = Array.from(html.matchAll(/\sid="([^"]+)"/g), (match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'every id is unique');
assert.ok(html.includes('id="drain-form" novalidate'), 'form is marked novalidate');
assert.ok(html.includes('role="alert"'), 'errors are announced');
assert.ok(html.includes('aria-live="polite"'), 'results are announced');
assert.ok(html.includes('inputmode="decimal"'), 'decimal keyboard for the load');
assert.ok(html.includes('<meta name="description"'), 'page has a meta description');
assert.ok(html.includes('Table 710.1(1)') && html.includes('Table 709.1') && html.includes('Table 704.1'),
  'the note names the tables it follows');
assert.ok(html.includes('type="checkbox" id="wc" checked'), 'the water closet box starts checked');
assert.ok(!/https?:\/\//.test(html.replace(/<script[\s\S]*?<\/script>/g, '')), 'no external URLs in the page');
assert.ok(!/\son[a-z]+\s*=/i.test(html.replace(/<script[\s\S]*?<\/script>/g, '')), 'no inline event handlers');
assert.ok(!html.includes('localStorage') && !html.includes('sessionStorage'), 'no storage');
console.log('building-drain-size-selector: all checks passed');
