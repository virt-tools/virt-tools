/* Regression checks for the Plant Hardiness Zone Finder: the catalog cases,
   the 26 USDA half-zones, the boundary rule, refusals and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'plant-hardiness-zone-finder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* zone-core:start */';
const endMarker = '/* zone-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = ZoneCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Plant Hardiness Zone Finder');
assert.equal(record.category, 'Environment');
assert.equal(record.subcategory, 'Reference');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
for (const tag of ['environment', 'hardiness', 'usda', 'plant-zone', 'garden', 'climate', 'reference']) {
  assert.ok(record.tags.includes(tag), `tag ${tag}`);
}
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are unique');
assert.ok(new Set(record.aliases.map((alias) => alias.toLowerCase())).size >= 8,
  'aliases cover distinct spellings');
assert.ok(record.aliases.length >= 12, 'aliases cover the search spellings');
assert.ok(record.method.length > 900, 'method records the table and the rule');
assert.ok(record.guidance.length > 100 && record.guidance.length < 500, 'guidance stays a banner');
assert.equal(record.sources.length, 2, 'two sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'every source has an https URL');
  assert.ok(source.title.length > 60, 'the source titles describe what they support');
}
assert.equal(record.sources[0].url, 'https://planthardiness.ars.usda.gov/');
assert.match(record.sources[1].url, /usda-unveils-updated-plant-hardiness-zone-map$/);

assert.equal(catalog.tools.length, 2894, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2633, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Environment').length, 73, 'Environment count');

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
    C.find(input);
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
  const result = C.find(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    const actual = result[key];
    if (typeof expected === 'number') {
      close(actual, expected, `${testCase.name}: ${key}`);
    } else {
      assert.equal(actual, expected, `${testCase.name}: ${key}`);
    }
  }
}
assert.equal(kinds.golden, 10, 'ten golden cases');
assert.equal(kinds.boundary, 8, 'eight boundary cases');
assert.equal(kinds.validation, 7, 'seven validation cases');
assert.equal(record.testCases.length, 25, 'twenty-five catalog cases');

// ---- USDA half-zones, transcribed independently here.
const zoneTable = [
  ['1a', -60, -55], ['1b', -55, -50], ['2a', -50, -45], ['2b', -45, -40],
  ['3a', -40, -35], ['3b', -35, -30], ['4a', -30, -25], ['4b', -25, -20],
  ['5a', -20, -15], ['5b', -15, -10], ['6a', -10, -5], ['6b', -5, 0],
  ['7a', 0, 5], ['7b', 5, 10], ['8a', 10, 15], ['8b', 15, 20],
  ['9a', 20, 25], ['9b', 25, 30], ['10a', 30, 35], ['10b', 35, 40],
  ['11a', 40, 45], ['11b', 45, 50], ['12a', 50, 55], ['12b', 55, 60],
  ['13a', 60, 65], ['13b', 65, 70]
];
assert.equal(C.ZONES.length, zoneTable.length, 'twenty-six half-zones');
for (let index = 0; index < zoneTable.length; index += 1) {
  assert.equal(C.ZONES[index].id, zoneTable[index][0], `zone ${index} label`);
  assert.equal(C.ZONES[index].minF, zoneTable[index][1], `zone ${index} floor`);
  assert.equal(C.ZONES[index].maxF, zoneTable[index][2], `zone ${index} ceiling`);
  assert.equal(C.ZONES[index].maxF - C.ZONES[index].minF, 5, `zone ${index} is five degrees`);
}
assert.equal(C.F_MIN, -60, 'map floor');
assert.equal(C.F_MAX, 70, 'map top');

// ---- Both units agree, including the exact freezing pair.
close(C.toC(-40), -40, 'minus forty is the same in both scales');
close(C.toC(5), -15, 'five Fahrenheit is minus fifteen Celsius');
close(C.toC(70), 21.1111111, 'map top in Celsius', 1e-6);
close(C.toF(-15), 5, 'minus fifteen Celsius is five Fahrenheit');
close(C.toF(0), 32, 'zero Celsius is freezing');

// ---- The half-zone rule: lower bound reached, upper bound not.
const at8 = C.find({ value: '8', unit: 'F' });
assert.equal(at8.zone, '7b');
assert.equal(at8.minF, 5);
assert.equal(at8.maxF, 10);
assert.equal(at8.aboveFloorF, 3);
assert.equal(at8.belowCeilingF, 2);
assert.equal(at8.colder, '7a');
assert.equal(at8.warmer, '8a');
assert.equal(at8.nearBoundary, false);
close(at8.inputC, -13.33, 'eight Fahrenheit in Celsius', 1e-6);

const celsius = C.find({ value: '-15', unit: 'C' });
assert.equal(celsius.zone, '7b', 'Celsius boundary lands on the same half-zone');
close(celsius.inputF, 5, 'Celsius entry converts to Fahrenheit');

assert.equal(C.find({ value: '-60', unit: 'F' }).colder, null, 'nothing colder than 1a');
assert.equal(C.find({ value: '70', unit: 'F' }).warmer, null, 'nothing warmer than 13b');
assert.equal(C.find({ value: '70', unit: 'F' }).zone, '13b', 'the map top closes 13b');
assert.equal(C.find({ value: '65', unit: 'F' }).zone, '13b', '65 starts 13b');
assert.equal(C.find({ value: '64.9', unit: 'F' }).zone, '13a', 'just below 65 is 13a');
assert.equal(C.find({ value: '-0.1', unit: 'F' }).zone, '6b', 'just below zero is 6b');
assert.equal(C.find({ value: '0', unit: 'F' }).zone, '7a', 'zero starts 7a');

// ---- Proximity to a boundary is flagged inside half a degree.
assert.equal(C.find({ value: '5.4', unit: 'F' }).nearBoundary, true, '0.4 above the floor');
assert.equal(C.find({ value: '5.6', unit: 'F' }).nearBoundary, false, '0.6 above the floor');
assert.equal(C.find({ value: '9.6', unit: 'F' }).nearBoundary, true, '0.4 below the ceiling');

// ---- Refusals carry the page's own wording.
assert.equal(failure({ value: '', unit: 'F' }),
  'Enter a temperature as a number, for example 8 or -12.5.');
assert.equal(failure({ value: '  ', unit: 'F' }),
  'Enter a temperature as a number, for example 8 or -12.5.');
assert.equal(failure({ value: 'warm', unit: 'F' }),
  'Enter a temperature as a number, for example 8 or -12.5.');
assert.equal(failure({ value: '5,5', unit: 'F' }),
  'Enter a temperature as a number, for example 8 or -12.5.');
assert.equal(failure({ value: '-60.1', unit: 'F' }),
  'The USDA map covers -60 to 70 °F (-51.1 to 21.1 °C).');
assert.equal(failure({ value: '70.1', unit: 'F' }),
  'The USDA map covers -60 to 70 °F (-51.1 to 21.1 °C).');
assert.equal(failure({ value: '5', unit: 'K' }), 'Choose Fahrenheit or Celsius.');

// ---- Page contract: the form, labels and local-only resources.
for (const id of ['temp', 'unit', 'temp-read', 'zone-err', 'zone-out', 'zone-table', 'submit', 'reset']) {
  assert.ok(html.includes(`id="${id}"`), `page has #${id}`);
}
const ids = Array.from(html.matchAll(/\sid="([^"]+)"/g), (match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'every id is unique');
assert.ok(html.includes('id="zone-form" novalidate'), 'form is marked novalidate');
assert.ok(html.includes('role="alert"'), 'errors are announced');
assert.ok(html.includes('aria-live="polite"'), 'results are announced');
assert.ok(html.includes('inputmode="decimal"'), 'decimal keyboard for the temperature');
assert.ok(html.includes('<meta name="description"'), 'page has a meta description');
assert.ok(html.includes('1991') && html.includes('USDA'), 'the note names the map and its period');
assert.ok(html.includes('<option value="F" selected>') && html.includes('<option value="C">'),
  'both temperature units are offered');
assert.ok(html.includes('min-height:44px'), 'controls reach 44 pixels');
assert.ok(!/https?:\/\//.test(html.replace(/<script[\s\S]*?<\/script>/g, '')), 'no external URLs in the page');
assert.ok(!/\son[a-z]+\s*=/i.test(html.replace(/<script[\s\S]*?<\/script>/g, '')), 'no inline event handlers');
assert.ok(!html.includes('localStorage') && !html.includes('sessionStorage'), 'no storage');
assert.ok(!html.includes('fetch(') && !html.includes('XMLHttpRequest'), 'no network calls');
console.log('plant-hardiness-zone-finder: all checks passed');
