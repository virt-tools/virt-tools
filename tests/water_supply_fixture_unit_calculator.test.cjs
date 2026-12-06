/* Regression checks for the Water Supply Fixture Unit Calculator: the catalog
   cases, the fixture loads and demand table, the row rule, refusals and the
   page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'water-supply-fixture-unit-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* wsfu-core:start */';
const endMarker = '/* wsfu-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = WsfuCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Water Supply Fixture Unit Calculator');
assert.equal(record.category, 'Home Systems');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
for (const tag of ['home-systems', 'plumbing', 'wsfu', 'fixture-units', 'water-supply',
  'water-demand', 'hunter-curve', 'peak-demand', 'estimation-calculation']) {
  assert.ok(record.tags.includes(tag), `tag ${tag}`);
}
assert.ok(record.aliases.length >= 12, 'aliases cover the search spellings');
assert.ok(record.method.length > 900, 'method records the arithmetic');
assert.equal(record.sources.length, 2, 'two sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'every source has an https URL');
  assert.ok(source.title.length > 60, 'the source titles describe what they support');
}
assert.match(record.sources[0].url, /\.pdf$/, 'the code-table source is a document');

assert.equal(catalog.tools.length, 2763, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2502, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Home Systems').length, 68, 'Home Systems count');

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
    C.estimate(input);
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
  const result = C.estimate(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    const actual = result[key];
    if (typeof expected === 'number') {
      close(actual, expected, `${testCase.name}: ${key}`);
    } else {
      assert.equal(actual, expected, `${testCase.name}: ${key}`);
    }
  }
}
assert.equal(kinds.golden, 8, 'eight golden cases');
assert.equal(kinds.boundary, 8, 'eight boundary cases');
assert.equal(kinds.validation, 12, 'twelve validation cases');
assert.equal(record.testCases.length, 28, 'twenty-eight catalog cases');

// ---- Fixture loads are the IPC Table E103.3(2) total column, tabulated here.
const loadTable = {
  bathroomGroup: 3.6, wcTank: 2.2, wcValve: 6.0, lavatory: 0.7, bathtub: 1.4,
  shower: 1.4, kitchen: 1.4, dishwasher: 1.4, laundry: 1.4, laundryTrays: 1.4,
  serviceSink: 3.0, drinkingFountain: 0.25,
};
assert.equal(C.FIXTURES.length, Object.keys(loadTable).length, 'twelve fixture types');
for (const fixture of C.FIXTURES) {
  assert.equal(fixture.wsfu, loadTable[fixture.id], `${fixture.id} fixture load`);
  assert.ok(fixture.label.length > 3, `${fixture.id} has a label`);
}
assert.equal(new Set(C.FIXTURES.map((fixture) => fixture.id)).size, C.FIXTURES.length, 'unique fixture ids');

// ---- The demand table keeps its printed rungs and never decreases.
assert.equal(C.CURVES.tank[0][0], 1, 'tank table starts at 1 wsfu');
assert.equal(C.CURVES.tank[0][1], 3.0, 'tank table first demand');
assert.equal(C.CURVES.valve[0][0], 5, 'valve table starts at 5 wsfu');
assert.equal(C.CURVES.valve[0][1], 15.0, 'valve table first demand');
assert.equal(C.CURVES.tank[C.CURVES.tank.length - 1][0], 5000, 'tank table ends at 5,000');
assert.equal(C.CURVES.tank[C.CURVES.tank.length - 1][1], 593.0, 'tank table last demand');
assert.equal(C.CURVES.valve[C.CURVES.valve.length - 1][0], 5000, 'valve table ends at 5,000');
assert.equal(C.CURVES.valve[C.CURVES.valve.length - 1][1], 593.0, 'valve table last demand');
for (const system of ['tank', 'valve']) {
  const rows = C.CURVES[system];
  for (let index = 0; index < rows.length; index += 1) {
    const [wsfu, gpm] = rows[index];
    assert.ok(Number.isInteger(wsfu) && wsfu > 0, `${system} row ${index} load`);
    assert.ok(gpm > 0, `${system} row ${index} demand`);
    assert.ok(gpm <= 593, `${system} row ${index} stays inside the table`);
    if (index > 0) assert.ok(wsfu > rows[index - 1][0], `${system} rows ascend`);
  }
}
const spot = (system, wsfu) => C.CURVES[system].find((row) => row[0] === wsfu)[1];
for (const [wsfu, gpm] of [[1, 3.0], [5, 9.4], [10, 14.6], [20, 19.6], [50, 29.1],
  [100, 43.5], [500, 124.0], [1000, 208.0], [2500, 380.0], [5000, 593.0]]) {
  close(spot('tank', wsfu), gpm, `tank ${wsfu} wsfu`);
}
for (const [wsfu, gpm] of [[5, 15.0], [10, 27.0], [50, 50.0], [100, 67.5],
  [500, 143.0], [1000, 208.0], [5000, 593.0]]) {
  close(spot('valve', wsfu), gpm, `valve ${wsfu} wsfu`);
}
assert.equal(spot('tank', 1000), spot('valve', 1000), 'the columns converge at 1,000 wsfu');

// ---- A load between printed rows reads the next higher row.
const between = C.estimate({ system: 'tank', counts: { wcTank: 10, kitchen: 10, laundry: 10, drinkingFountain: 1 } });
close(between.totalWsfu, 50.25, 'load just above a rung');
assert.equal(between.rowWsfu, 60, 'next printed row is used');
close(between.fixtureDemandGpm, 32.0, 'next printed demand');
const belowFirst = C.estimate({ system: 'valve', counts: { lavatory: 2 } });
close(belowFirst.totalWsfu, 1.4, 'valve load below the first row');
assert.equal(belowFirst.rowWsfu, 5, 'the first printed valve row is used');

// ---- Continuous loads add in full and the identities hold.
const mixed = C.estimate({ system: 'tank', counts: { wcTank: 4, kitchen: 1 }, continuous: '2.5' });
close(mixed.totalWsfu, 10.2, 'summed fixture units');
close(mixed.fixtureDemandGpm, 15.4, 'table demand');
close(mixed.continuousGpm, 2.5, 'continuous load');
close(mixed.designGpm, mixed.fixtureDemandGpm + mixed.continuousGpm, 'design demand identity');
close(mixed.designLpm, mixed.designGpm * 3.785411784, 'litres per minute', 1e-3);
close(mixed.designLps, mixed.designGpm * 0.0630901964, 'litres per second', 1e-3);
assert.equal(mixed.fixtureCount, 5, 'fixture count');
assert.equal(mixed.bathroomOverlap, false, 'no bathroom group');

const group = C.estimate({ system: 'tank', counts: { bathroomGroup: 1, lavatory: 1 } });
assert.equal(group.bathroomOverlap, true, 'a bathroom group beside its parts is flagged');
const zero = C.estimate({ system: 'tank', counts: {}, continuous: '0' });
close(zero.designGpm, 0, 'no load');
assert.equal(zero.rowWsfu, 0, 'no row without a load');
const continuousOnly = C.estimate({ system: 'tank', counts: {}, continuous: '12' });
close(continuousOnly.designGpm, 12, 'continuous load alone');
assert.equal(continuousOnly.fixtureDemandGpm, 0, 'no fixture demand without fixtures');

// ---- Refusals carry the page's own wording.
assert.equal(failure({ system: 'gravity', counts: {}, continuous: '0' }), 'Choose flush tank or flushometer fixtures.');
assert.equal(failure({ system: 'tank', counts: { kitchen: '-1' }, continuous: '0' }), 'Fixture counts must be whole numbers.');
assert.equal(failure({ system: 'tank', counts: { kitchen: '1000' }, continuous: '0' }), 'A fixture count must be between 0 and 999.');
assert.equal(failure({ system: 'tank', counts: {}, continuous: '1e3' }), 'Enter the continuous load as a number of gallons per minute.');
assert.equal(failure({ system: 'tank', counts: {}, continuous: '5001' }), 'The continuous load must be between 0 and 5,000 gpm.');
assert.equal(failure({ system: 'valve', counts: { wcValve: 999 }, continuous: '0' }), 'The total load is above 5,000 fixture units, outside this table.');
assert.equal(failure({ system: 'tank', counts: { wcValve: 900 }, continuous: '0' }), 'The total load is above 5,000 fixture units, outside this table.');
assert.equal(C.MAX_COUNT, 999, 'count limit');
assert.equal(C.MAX_TOTAL, 5000, 'table limit');

// ---- Page contract: the form, labels and local-only resources.
for (const id of ['system', 'continuous', 'fixtures', 'wsfu-err', 'wsfu-out', 'submit', 'reset']) {
  assert.ok(html.includes(`id="${id}"`), `page has #${id}`);
}
assert.ok(html.includes('id="wsfu-form" novalidate'), 'form is marked novalidate');
assert.ok(html.includes('role="alert"'), 'errors are announced');
assert.ok(html.includes('aria-live="polite"'), 'results are announced');
assert.ok(html.includes('inputmode="decimal"'), 'decimal keyboard for the load');
assert.ok(html.includes('<meta name="description"'), 'page has a meta description');
assert.ok(html.includes('IPC Table E103.3(2)') && html.includes('Table E103.3(3)'), 'the note names both tables');
assert.ok(!/https?:\/\//.test(html.replace(/<script[\s\S]*?<\/script>/g, '')), 'no external URLs in the page');
assert.ok(!/onclick=|onchange=|oninput=/.test(html), 'no inline event handlers');
assert.ok(!html.includes('localStorage') && !html.includes('sessionStorage'), 'no storage');
console.log('water-supply-fixture-unit-calculator: all checks passed');
