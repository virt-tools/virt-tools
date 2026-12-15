/* Mass haul diagram: an independent average-end-area and trapezoid oracle, the
   invariants over a generated sweep, the balance and overhaul arithmetic, the
   refusals, the catalog cases, the uniqueness guards and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'mass-haul-diagram-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const startMarker = '/* mass-haul-core:start */';
const endMarker = '/* mass-haul-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { Math, Number, String, Object, JSON, RegExp, Array, Error, isFinite, module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = MassHaulCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const solve = (input) => plain(C.solve(input));
const failure = (fn, input) => {
  try { fn(input); } catch (error) { return error.message; }
  return null;
};
const pick = (object, dotted) => dotted.split('.').reduce((value, key) => (value == null ? value : value[key]), object);
const near = (actual, expected, tolerance, label) =>
  assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)),
    `${label}: ${actual} vs ${expected}`);
const DEFAULT_ROWS = C.DEFAULTS.rows;
const caseInput = (units, rows, freeHaul, rate) => ({ units, rows, freeHaul, rate });

// ---- Exported contract.
assert.deepEqual(Object.keys(C).sort(),
  ['DEFAULTS', 'ERRORS', 'LIMITS', 'UNITS', 'formatHaul', 'formatNumber', 'formatStation',
    'formatVolume', 'parseRows', 'parseStation', 'round', 'solve']);
assert.deepEqual(plain(C.DEFAULTS.units), 'metric');
assert.deepEqual(plain(C.DEFAULTS.freeHaul), '100');
assert.equal(C.LIMITS.maxRows, 200);
assert.equal(C.LIMITS.maxArea, 1000000);
assert.equal(C.LIMITS.maxFreeHaul, 100000);

// ---- Independent arithmetic: average end area in, cumulative ordinates out.
// This oracle uses only the parsed rows and the unit table, never C.solve.
function oracleTables() {
  return {
    metric: { base: 1000, factor: 1 },
    imperial: { base: 100, factor: 1 / 27 }
  };
}
function parseStation(text, base) {
  if (text.indexOf('+') > -1) {
    const [a, b] = text.split('+');
    return Number(a) * base + Number(b);
  }
  return Number(text);
}
function ordinatesFrom(units, rowsText) {
  const table = oracleTables()[units];
  const rows = rowsText.split('\n').filter((line) => line.trim() && !line.trim().startsWith('#'))
    .map((line) => line.split(',').map((part) => part.trim()));
  const parsed = rows.map(([station, cut, fill]) => ({
    station: parseStation(station, table.base), cut: Number(cut), fill: Number(fill)
  }));
  const out = [{ station: parsed[0].station, cut: 0, fill: 0, net: 0, ordinate: 0 }];
  let cutTotal = 0;
  let fillTotal = 0;
  for (let i = 0; i < parsed.length - 1; i += 1) {
    const length = parsed[i + 1].station - parsed[i].station;
    const cut = length * (parsed[i].cut + parsed[i + 1].cut) / 2 * table.factor;
    const fill = length * (parsed[i].fill + parsed[i + 1].fill) / 2 * table.factor;
    cutTotal += cut;
    fillTotal += fill;
    out.push({
      station: parsed[i + 1].station, cut: parsed[i + 1].cut, fill: parsed[i + 1].fill,
      net: cut - fill, ordinate: out[out.length - 1].ordinate + cut - fill
    });
  }
  return { stations: out, cutTotal, fillTotal };
}
function checkAgainstOracle(units, rowsText, label) {
  const expected = ordinatesFrom(units, rowsText);
  const result = solve(caseInput(units, rowsText, '100', ''));
  near(result.totalCut, expected.cutTotal, 1e-12, 'cut total ' + label);
  near(result.totalFill, expected.fillTotal, 1e-12, 'fill total ' + label);
  assert.equal(result.rows.length, expected.stations.length, 'row count ' + label);
  expected.stations.forEach((row, index) => {
    const actual = result.rows[index];
    near(actual.station, row.station, 1e-12, `station ${index} ${label}`);
    near(actual.net, row.net, 1e-12, `net ${index} ${label}`);
    near(actual.ordinate, row.ordinate, 1e-12, `ordinate ${index} ${label}`);
  });
  near(result.net, expected.cutTotal - expected.fillTotal, 1e-12, 'net ' + label);
}
checkAgainstOracle('metric', DEFAULT_ROWS, 'default');
checkAgainstOracle('imperial', '0+00, 0, 0\n1+00, 40, 0\n2+00, 20, 0\n3+00, 0, 40\n4+00, 0, 40', 'imperial');
checkAgainstOracle('metric', '0, 0, 0\n250, 12, 3\n500, 0, 20\n900, 8, 0', 'plain stations');

// ---- Hand-computed fixture: one hump of cut then fill, 400 m long, balanced.
// Volumes 2,000 + 2,000 cut and 2,000 + 2,000 fill give ordinates 0, 2,000,
// 4,000, 2,000, 0; the haul area is 100*(0+2000)/2 + 100*(2000+4000)/2 +
// 100*(4000+2000)/2 + 100*(2000+0)/2 = 800,000 m3.m over 4,000 m3.
const hump = solve(caseInput('metric', '0+000, 0, 0\n0+100, 40, 0\n0+200, 0, 0\n0+300, 0, 40\n0+400, 0, 0', '100', '2'));
assert.deepEqual(hump.rows.map((row) => row.ordinate), [0, 2000, 4000, 2000, 0]);
assert.equal(hump.rows.length, 5);
assert.equal(hump.totalCut, 4000);
assert.equal(hump.totalFill, 4000);
assert.equal(hump.net, 0);
assert.equal(hump.status, 'balanced');
assert.equal(hump.balancePoints.length, 0, 'a hump that closes at both ends has no interior balance point');
assert.equal(hump.sections.length, 1);
near(hump.sections[0].volume, 4000, 1e-12, 'hump volume');
near(hump.sections[0].haul, 800000, 1e-12, 'hump haul');
near(hump.sections[0].averageHaul, 200, 1e-12, 'hump average');
near(hump.overhaul, 400000, 1e-12, 'hump overhaul at a 100 m free haul');
near(hump.overhaulBig, 400, 1e-12, 'hump overhaul in m3.km');
assert.equal(hump.cost, 800);
near(hump.averageHaul, 200, 1e-12, 'project average');

// ---- The default tabulation: two humps, one interior balance point at 400 m.
const standard = solve(caseInput('metric', DEFAULT_ROWS, '100', '2'));
assert.deepEqual(standard.balancePoints, [400]);
assert.equal(standard.sections.length, 2);
near(standard.sections[0].averageHaul, 200, 1e-12, 'first section average');
near(standard.sections[1].averageHaul, 100, 1e-12, 'second section average');
near(standard.averageHaul, 180, 1e-12, 'project average haul');
near(standard.overhaul, 400000, 1e-12, 'overhaul stops at the free haul');
assert.equal(standard.cost, 800);

// ---- Invariants over a generated sweep of tabulations.
let seed = 20261212;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
let sweep = 0;
for (let round = 0; round < 60; round += 1) {
  const count = 2 + Math.floor(random() * 7);
  let station = Math.floor(random() * 200);
  const lines = [`${station}, 0, 0`];
  for (let i = 1; i < count; i += 1) {
    station += 20 + Math.floor(random() * 180);
    const cut = Math.floor(random() * 60);
    const fill = Math.floor(random() * 60);
    lines.push(`${station}, ${cut}, ${fill}`);
  }
  const freeHaul = Math.floor(random() * 250);
  const rate = random() < 0.5 ? '' : String((Math.floor(random() * 40) / 10).toFixed(1));
  const input = caseInput('metric', lines.join('\n'), String(freeHaul), rate);
  const result = solve(input);
  const expected = ordinatesFrom('metric', input.rows);
  near(result.totalCut, expected.cutTotal, 1e-12, 'sweep cut ' + round);
  near(result.totalFill, expected.fillTotal, 1e-12, 'sweep fill ' + round);
  near(result.net, expected.cutTotal - expected.fillTotal, 1e-12, 'sweep net ' + round);
  result.rows.forEach((row, index) => {
    near(row.ordinate, expected.stations[index].ordinate, 1e-12, 'sweep ordinate ' + round);
  });
  // Sections tile the centreline without gaps or overlaps; a stretch that
  // carries no volume at all (an interval of zero cut and zero fill) is
  // dropped, so the first and last section may sit inside the tabulation.
  if (result.sections.length > 0) {
    assert.ok(result.sections[0].from >= result.rows[0].station - 1e-9, 'sections start inside ' + round);
    assert.ok(result.sections[result.sections.length - 1].to
      <= result.rows[result.rows.length - 1].station + 1e-9, 'sections end inside ' + round);
    for (let i = 1; i < result.sections.length; i += 1) {
      near(result.sections[i].from, result.sections[i - 1].to, 1e-12, 'sections join ' + round);
    }
    // Every section reconciles its own three numbers and the free-haul rule.
    let moved = 0;
    let haul = 0;
    let overhaul = 0;
    for (const section of result.sections) {
      assert.ok(section.volume > 0, 'positive section volume ' + round);
      near(section.averageHaul * section.volume, section.haul, 1e-12, 'average x volume ' + round);
      assert.ok(section.overhaulDistance >= 0, 'non-negative overhaul distance ' + round);
      near(section.overhaulDistance, Math.max(0, section.averageHaul - freeHaul), 1e-12, 'overhaul distance ' + round);
      near(section.overhaul, section.volume * section.overhaulDistance, 1e-12, 'overhaul ' + round);
      near(section.overhaul, Math.max(0, section.haul - freeHaul * section.volume), 1e-9, 'overhaul as area less free haul ' + round);
      moved += section.volume;
      haul += section.haul;
      overhaul += section.overhaul;
    }
    near(result.totalMoved, moved, 1e-9, 'moved total ' + round);
    near(result.totalHaul, haul, 1e-9, 'haul total ' + round);
    near(result.overhaul, overhaul, 1e-9, 'overhaul total ' + round);
    near(result.averageHaul * result.totalMoved, result.totalHaul, 1e-9, 'project average ' + round);
  } else {
    assert.equal(result.totalMoved, 0, 'no sections means nothing moved ' + round);
  }
  if (result.hasRate) near(result.cost, Math.round(result.overhaulBig * result.rate * 100) / 100, 1e-12, 'cost ' + round);
  else assert.equal(result.cost, null, 'no rate means no cost ' + round);
  sweep += 1;
}
assert.equal(sweep, 60, 'the sweep covers sixty tabulations');

// ---- Station and number formatting.
assert.equal(C.formatStation(0, 'metric'), '0+000');
assert.equal(C.formatStation(1500, 'metric'), '1+500');
assert.equal(C.formatStation(12345.5, 'metric'), '12+345.5');
assert.equal(C.formatStation(400, 'imperial'), '4+00');
assert.equal(C.formatStation(1050, 'imperial'), '10+50');
assert.equal(C.formatNumber(1234567.5, 1), '1,234,567.5');
assert.equal(C.formatNumber(0, 0), '0');

// ---- Refusals are the page's user-facing messages.
assert.equal(failure(C.solve, caseInput('metric', '', '0', '')), C.ERRORS.empty);
assert.equal(failure(C.solve, caseInput('metric', '0+000, 0, 0', '0', '')), C.ERRORS.empty);
assert.equal(failure(C.solve, caseInput('metric', '0+000, 0\n0+100, 1, 0', '0', '')), C.ERRORS.shape.replace('{n}', '1'));
assert.equal(failure(C.solve, caseInput('metric', '0+000, 0, 0\nabc, 1, 0', '0', '')), C.ERRORS.station.replace('{n}', '2'));
assert.equal(failure(C.solve, caseInput('metric', '0+000, 0, 0\n1+1000, 1, 0', '0', '')), C.ERRORS.minor.replace('{n}', '2').replace('{base}', '1000'));
assert.equal(failure(C.solve, caseInput('metric', '0+100, 0, 0\n0+100, 1, 0', '0', '')),
  C.ERRORS.order.replace('{n}', '2').replace('{station}', '100').replace('{m}', '1').replace('{other}', '100'));
assert.equal(failure(C.solve, caseInput('metric', '0+000, 0, 0\n0+100, 1000001, 0', '0', '')),
  C.ERRORS.cut.replace('{n}', '2').replace('{area}', 'm\u00b2'));
assert.equal(failure(C.solve, caseInput('metric', DEFAULT_ROWS, '-1', '')), C.ERRORS.freeHaul.replace('{length}', 'm'));
assert.equal(failure(C.solve, caseInput('metric', DEFAULT_ROWS, '100', 'abc')), C.ERRORS.rate.replace('{rateUnit}', 'm\u00b3\u00b7km'));
assert.equal(failure(C.solve, caseInput('imperial', '0+00, 0, 0\n0+100, 1, 0', '0', '')), C.ERRORS.minor.replace('{n}', '2').replace('{base}', '100'));
assert.equal(failure(C.solve, caseInput('metric', Array.from({ length: 201 }, (_, i) => `${i * 10}, 1, 0`).join('\n'), '0', '')),
  C.ERRORS.tooMany.replace('{n}', '201'));
// A 200-row tabulation is accepted.
const big = Array.from({ length: 200 }, (_, i) => `${i * 10}, 1, 0`).join('\n');
assert.equal(solve(caseInput('metric', big, '0', '')).rows.length, 200, 'two hundred rows are accepted');

// ---- Catalog cases.
assert.equal(record.testCases.length, 20, 'the record ships twenty cases');
let counts = { golden: 0, boundary: 0, validation: 0 };
let checked = 0;
for (const testCase of record.testCases) {
  counts[testCase.kind] += 1;
  const message = failure(C.solve, testCase.input);
  if (testCase.expectedError) {
    assert.equal(message, testCase.expectedError, testCase.name);
    continue;
  }
  assert.equal(message, null, testCase.name + ' should compute: ' + message);
  const result = C.solve(testCase.input);
  for (const [target, expected] of Object.entries(testCase.expected)) {
    const actual = pick(result, target);
    if (typeof expected === 'number' && typeof actual === 'number') {
      assert.ok(Math.abs(actual - expected) <= 1e-9 * Math.max(1, Math.abs(expected)),
        `${testCase.name}: ${target} ${actual} vs ${expected}`);
    } else {
      assert.equal(actual, expected, `${testCase.name}: ${target}`);
    }
    checked += 1;
  }
}
assert.deepEqual(counts, { golden: 6, boundary: 7, validation: 7 }, 'case mix');
assert.ok(checked >= 60, 'the cases replay many fields: ' + checked);

// ---- Counts the release ships.
assert.equal(catalog.tools.length, 2998, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2736, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Civil & Geotechnical Engineering').length, 75,
  'Civil & Geotechnical Engineering count');

// ---- Uniqueness: no other record shares the slug, name, alias or tag set.
const others = catalog.tools.filter((tool) => tool.slug !== slug);
assert.ok(!others.some((tool) => tool.slug === slug));
assert.ok(!others.some((tool) => tool.name.toLowerCase() === record.name.toLowerCase()));
const aliases = new Set(others.flatMap((tool) => (tool.aliases || []).map((alias) => alias.toLowerCase())));
for (const alias of record.aliases) assert.ok(!aliases.has(alias.toLowerCase()), 'alias reused: ' + alias);
const names = new Set(others.map((tool) => tool.name.toLowerCase()));
for (const alias of record.aliases) assert.ok(!names.has(alias.toLowerCase()), 'alias equals a tool name: ' + alias);
const tagSets = new Set(others.map((tool) => (tool.tags || []).slice().sort().join('|')));
assert.ok(!tagSets.has(record.tags.slice().sort().join('|')), 'the tag set is reused');
const conversions = JSON.parse(fs.readFileSync(path.join(root, 'data/generated-conversion-tools.json'), 'utf8'));
assert.ok(JSON.stringify(conversions).indexOf(slug) === -1, 'not a conversion redirect');
const workbenches = JSON.parse(fs.readFileSync(path.join(root, 'data/formula-workbenches.json'), 'utf8'));
assert.ok(JSON.stringify(workbenches).indexOf(slug) === -1, 'not a formula workbench');
for (const concept of ['mass haul', 'mass diagram', 'overhaul', 'free haul', 'haul distance']) {
  const clash = others.filter((tool) => (tool.slug + ' ' + tool.name + ' ' + (tool.aliases || []).join(' '))
    .toLowerCase().indexOf(concept) > -1);
  assert.ok(clash.length === 0, 'concept already present: ' + concept + ' -> ' + clash.map((t) => t.slug));
}

// ---- The record is complete and conservative.
assert.equal(record.category, 'Civil & Geotechnical Engineering');
assert.equal(record.subcategory, 'Planning');
assert.equal(record.listed, true);
assert.equal(record.risk, 'moderate');
assert.equal(record.maturity, 'draft');
assert.ok(record.method && record.method.length > 900, 'the method is documented');
assert.ok(record.method.indexOf('balance point') > -1, 'the method defines the balance point');
assert.ok(record.method.indexOf('free-haul') > -1, 'the method defines the free haul');
assert.ok(record.sources.length >= 2 && record.sources.every((source) => /^https:\/\//.test(source.url)),
  'the sources are cited with absolute https URLs');
assert.ok(!('testCaseCount' in record), 'testCaseCount belongs to tool-meta');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\(['"]([^'"]+)['"]\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 5, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
for (const field of ['units', 'rows', 'free-haul', 'rate']) {
  assert.ok(new RegExp(`<label[^>]*for="${field}"`).test(html), 'labelled control: ' + field);
  assert.ok(new RegExp(`id="${field}"`).test(html), 'present control: ' + field);
}
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main\b/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/overflow-wrap:anywhere/.test(html), 'long values wrap instead of clipping');
assert.ok(/max-width:none/.test(html), 'the shared 720 px input cap is lifted');
assert.ok(!/class="back"/.test(html), 'the shell injects the breadcrumb, so no page back link');
assert.ok(/<canvas\b/.test(html) && /role="img"/.test(html), 'the diagram is a labelled canvas');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('mass haul diagram: ' + record.testCases.length + ' catalog cases (' + checked + ' fields), '
  + sweep + ' sweep points, ' + catalog.tools.length + ' records');
