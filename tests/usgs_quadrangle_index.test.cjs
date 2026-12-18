/* USGS quadrangle index: the standard sheet grid, corner formatting, the
 * catalog cases and the page contract.
 *
 * The expected values come from an independent implementation in this file:
 * it works in arc-seconds, rounds there, and derives the ground size from the
 * mean-radius circumference. It never calls the page's helpers.
 */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'usgs-quadrangle-index';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* quad-index-core:start */';
const endMarker = '/* quad-index-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = QuadIndexCore;', sandbox);
const C = sandbox.module.exports;

const run = (input) => C.analyze(input);
const failure = (input) => {
  try {
    run(input);
    return null;
  } catch (error) {
    return error.message;
  }
};

// ---- Independent oracle, in arc-seconds.
const EARTH_RADIUS_KM = 6371.0088;
const KM_PER_DEGREE = 2 * Math.PI * EARTH_RADIUS_KM / 360;
const SERIES = [
  ['24k', 0.125, 0.125], ['62k', 0.25, 0.25], ['100k', 0.5, 1], ['250k', 1, 2]
];
const cellStart = (value, spanDegrees) => {
  const arcSeconds = Math.round(value * 3600 * 1e6) / 1e6;
  const spanSeconds = spanDegrees * 3600;
  const low = Math.floor(arcSeconds / spanSeconds) * spanSeconds;
  return low / 3600;
};
const oracleCells = (latitude, longitude) => {
  const cells = {};
  for (const [key, latSpan, lonSpan] of SERIES) {
    let south = cellStart(latitude, latSpan);
    let west = cellStart(longitude, lonSpan);
    if (south + latSpan > 90 + 1e-9) south = 90 - latSpan;
    if (west + lonSpan > 180 + 1e-9) west = 180 - lonSpan;
    const middle = south + latSpan / 2;
    cells[key] = {
      south,
      north: south + latSpan,
      west,
      east: west + lonSpan,
      heightKm: latSpan * KM_PER_DEGREE,
      widthKm: lonSpan * KM_PER_DEGREE * Math.max(0, Math.cos(middle * Math.PI / 180))
    };
  }
  return cells;
};
const close = (actual, expected, label, tolerance = 1e-9) => {
  assert.ok(Math.abs(actual - expected) <= tolerance,
    label + ': expected ' + expected + ', got ' + actual);
};

// ---- Cities: every cell, the position inside it and the grid coordinates.
const CITIES = [
  ['Seattle', 47.6205, -122.3493, 20.56, 96.4, 5, 0],
  ['Sydney', -33.8688, 151.2093, 67.44, 4.96, 1, 1],
  ['Greenwich', 0, 0, 0, 0, 0, 0],
  ['Reykjavik', 64.1466, -21.9426, 45.92, 17.28, 0, 1],
  ['Quito', -0.1807, -78.4678, 25.76, 55.44, 4, 2],
  ['Honolulu', 21.3069, -157.8583, 13.36, 45.52, 1, 2],
  ['Cape Town', -33.9249, 18.4241, 39.28, 60.08, 3, 0],
  ['Suva', -18.1416, 179.9999, 99.92, 86.72, 7, 2],
  ['North pole edge', 89.99, 179.99, 92, 92, 7, 3],
  ['South pole edge', -89.99, -179.99, 8, 8, 0, 0]
];
for (const [name, lat, lon, eastPct, northPct, column, row] of CITIES) {
  const result = run({ latitude: String(lat), longitude: String(lon) });
  const cells = oracleCells(lat, lon);
  for (let seriesIndex = 0; seriesIndex < SERIES.length; seriesIndex += 1) {
    const [key, latSpan, lonSpan] = SERIES[seriesIndex];
    const cell = cells[key];
    const row = result.rows[seriesIndex];
    close(row.south, cell.south, name + ' ' + key + ' south');
    close(row.west, cell.west, name + ' ' + key + ' west');
    close(row.north, cell.north, name + ' ' + key + ' north');
    close(row.east, cell.east, name + ' ' + key + ' east');
    assert.equal(row.north - row.south, latSpan, name + ' ' + key + ' latitude span');
    assert.equal(row.east - row.west, lonSpan, name + ' ' + key + ' longitude span');
    assert.ok(row.south <= lat + 1e-12 && lat <= row.north + 1e-12, name + ' ' + key + ' contains the latitude');
    assert.ok(row.west <= lon + 1e-12 && lon <= row.east + 1e-12, name + ' ' + key + ' contains the longitude');
  }
  close(result.eastPercent, eastPct, name + ' east percent', 1e-6);
  close(result.northPercent, northPct, name + ' north percent', 1e-6);
  assert.equal(result.column, column, name + ' column');
  assert.equal(result.rowInSheet, row, name + ' row');
  assert.equal(result.columns, 8, name + ' eight columns');
  assert.equal(result.rowsInSheet, 4, name + ' four rows');
  assert.equal(result.column >= 0 && result.column < 8, true, name + ' column in range');
  assert.equal(result.rowInSheet >= 0 && result.rowInSheet < 4, true, name + ' row in range');
}

// ---- Ground sizes follow the cosine of the middle latitude.
close(run({ latitude: '0', longitude: '0' }).widthKm, 13.899, 'equator width');
close(run({ latitude: '60', longitude: '0' }).widthKm, 6.937, '60 degrees width', 1e-3);
assert.ok(run({ latitude: '0', longitude: '0' }).widthKm > run({ latitude: '60', longitude: '0' }).widthKm,
  'a quadrangle narrows towards the pole');
for (const result of [run({ latitude: '0', longitude: '0' }), run({ latitude: '45', longitude: '45' }),
  run({ latitude: '-60', longitude: '120' })]) {
  close(result.heightKm, 13.899, 'quadrangle height');
}

// ---- A seeded sweep: 240 deterministic points, all four series.
let seed = 20261217;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
for (let index = 0; index < 240; index += 1) {
  const lat = Math.round((random() * 180 - 90) * 1e6) / 1e6;
  const lon = Math.round((random() * 360 - 180) * 1e6) / 1e6;
  const result = run({ latitude: String(lat), longitude: String(lon) });
  const cells = oracleCells(lat, lon);
  close(result.south, cells['24k'].south, 'sweep ' + index + ' south');
  close(result.west, cells['24k'].west, 'sweep ' + index + ' west');
  close(result.sheet100South, cells['100k'].south, 'sweep ' + index + ' 100k south');
  close(result.sheet100West, cells['100k'].west, 'sweep ' + index + ' 100k west');
  close(result.sheet250South, cells['250k'].south, 'sweep ' + index + ' 250k south');
  close(result.sheet250West, cells['250k'].west, 'sweep ' + index + ' 250k west');
  assert.ok(result.column >= 0 && result.column < 8, 'sweep ' + index + ' column');
  assert.ok(result.rowInSheet >= 0 && result.rowInSheet < 4, 'sweep ' + index + ' row');
  assert.ok(result.eastPercent >= 0 && result.eastPercent < 100, 'sweep ' + index + ' east percent');
  assert.ok(result.northPercent >= 0 && result.northPercent < 100, 'sweep ' + index + ' north percent');
}

// ---- Input forms that name the same place.
const FORMS = [
  ['47.6205 N', '122.3493 W'],
  ['47 37.23 N', '122 20.958 W'],
  ['47°37′14″N', '122°20′57″W'],
  ['N47.6205', 'W122.3493'],
  ['47,6205', '122,3493 W'],
  ['+47.6205', '-122.3493'],
  ['47 37 14 N', '122 20 57 W'],
  ['47.6205N', '122.3493W']
];
for (const [lat, lon] of FORMS) {
  const result = run({ latitude: lat, longitude: lon });
  close(result.latitude, 47.6205, 'form latitude ' + lat, 1e-3);
  close(result.longitude, -122.3493, 'form longitude ' + lon, 1e-3);
  assert.equal(result.south, 47.5, 'form cell ' + lat);
}
close(run({ latitude: 'S33 52 8', longitude: 'E151 12 33' }).latitude, -33.8689, 'southern DMS form', 1e-4);
assert.equal(run({ latitude: '0', longitude: '180' }).west, -180, '180 east wraps to 180 west');
assert.equal(run({ latitude: '0', longitude: '180 W' }).west, -180, '180 west stays put');

// ---- Corner text, including carries and hemisphere letters.
assert.equal(C.formatDms(47.5, 'latitude'), '47°30′00″N');
assert.equal(C.formatDms(-122.375, 'longitude'), '122°22′30″W');
assert.equal(C.formatDms(0, 'latitude'), '0°00′00″N');
assert.equal(C.formatDms(0, 'longitude'), '0°00′00″E');
assert.equal(C.formatDms(90, 'latitude'), '90°00′00″N');
assert.equal(C.formatDms(-90, 'latitude'), '90°00′00″S');
assert.equal(C.formatDms(180, 'longitude'), '180°00′00″E');
assert.equal(C.formatDms(-180, 'longitude'), '180°00′00″W');
assert.equal(C.formatDms(47.99999999, 'latitude'), '48°00′00″N', 'seconds carry into degrees');
assert.equal(C.formatDms(-0.0001, 'longitude'), '0°00′00″W');

// ---- Refusals.
const REFUSALS = [
  [{ latitude: '', longitude: '0' }, 'Enter a latitude.'],
  [{ latitude: '0', longitude: '' }, 'Enter a longitude.'],
  [{ latitude: 'north', longitude: '0' }, 'Enter a latitude such as 47.6205 or 47°37′14″N.'],
  [{ latitude: '0', longitude: 'east' }, 'Enter a longitude such as 122.3493 W or 122°20′57″W.'],
  [{ latitude: '91', longitude: '0' }, 'Latitude must be between -90 and 90 degrees.'],
  [{ latitude: '-90.0001', longitude: '0' }, 'Latitude must be between -90 and 90 degrees.'],
  [{ latitude: '0', longitude: '181' }, 'Longitude must be between -180 and 180 degrees.'],
  [{ latitude: '47 75', longitude: '0' }, 'Minutes must be a number below 60.'],
  [{ latitude: '0', longitude: '122 20 70 W' }, 'Seconds must be a number below 60.'],
  [{ latitude: '47 E', longitude: '0' }, 'Latitude uses N or S, not E or W.'],
  [{ latitude: '0', longitude: '40 N' }, 'Longitude uses E or W, not N or S.'],
  [{ latitude: '-47 30 S', longitude: '0' }, 'Use a sign or a hemisphere letter, not both.'],
  [{ latitude: '1e2', longitude: '0' }, 'Enter a latitude such as 47.6205 or 47°37′14″N.'],
  [{ latitude: '47 30 -14', longitude: '0' }, 'Enter a latitude such as 47.6205 or 47°37′14″N.'],
  [{ latitude: '47.5.1', longitude: '0' }, 'Enter a latitude such as 47.6205 or 47°37′14″N.'],
  [{ latitude: '47 N E', longitude: '0' }, 'Use N or S once.']
];
for (const [input, message] of REFUSALS) {
  assert.equal(failure(input), message, 'refusal: ' + JSON.stringify(input));
}

// ---- Catalog record, its cases and the counts.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'the catalog carries the tool');
assert.equal(record.name, 'USGS Quadrangle Index');
assert.equal(record.category, 'Geography');
assert.equal(record.subcategory, 'Coordinates');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.ok(typeof record.method === 'string' && record.method.length > 900, 'the method is a long string');
assert.ok(record.method.includes('7.5-minute'), 'the method names the 7.5-minute series');
assert.ok(record.method.includes('1:250,000'), 'the method names the 1:250,000 sheet');
assert.ok(record.method.includes('browser'), 'the method documents local execution');
assert.ok(record.guidance.length > 80, 'guidance explains when to use it');
assert.equal(record.sources.length, 2, 'two sources');
assert.match(record.sources[0].url, /^https:\/\/pubs\.usgs\.gov\/gip\/usgsmaps\/usgsmaps\.html$/);
assert.match(record.sources[1].url, /^https:\/\/pubs\.usgs\.gov\/fs\/2002\/0015\/report\.pdf$/);
assert.equal(record.testCases.length, 24, 'catalog case count');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'golden').length, 7, 'seven golden cases');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'boundary').length, 6, 'six boundary cases');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'validation').length, 11, 'eleven validation cases');

const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
assert.equal(catalog.tools.length, 3053, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2791, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Geography').length, 79, 'Geography count');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');

for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const names = [tool.slug, tool.name, ...(tool.aliases || [])].map((value) => value.toLowerCase());
  for (const value of [record.slug, record.name, ...record.aliases]) {
    assert.ok(!names.includes(value.toLowerCase()), '"' + value + '" collides with ' + tool.slug);
  }
  const tagOverlap = (tool.tags || []).filter((tag) => (record.tags || []).includes(tag));
  assert.ok(tagOverlap.length < record.tags.length, 'every tag is not borrowed from ' + tool.slug);
}

// ---- Every published catalog case replays through the shipped core.
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expected.error, testCase.name);
    continue;
  }
  const result = run(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    assert.deepEqual(result[key], expected, testCase.name + ': ' + key);
  }
}

// ---- The page contract.
assert.match(html, /<title>USGS Quadrangle Index — Virtual Tools<\/title>/);
assert.match(html, /<h1>USGS Quadrangle Index<\/h1>/);
assert.match(html, /<form id="quad-form" novalidate>/);
assert.match(html, /<input type="text" id="latitude"/);
assert.match(html, /<input type="text" id="longitude"/);
assert.match(html, /<button type="submit" class="primary">Find the sheet<\/button>/);
assert.match(html, /id="reset"/);
assert.match(html, /<div class="out" id="out" aria-live="polite"><\/div>/);
assert.match(html, /role="alert" aria-live="polite"/);
assert.match(html, /<table id="sheets">/);
assert.match(html, /<div class="sheet-grid" id="grid" role="img"><\/div>/);
assert.ok(html.includes('nothing is uploaded, stored or fetched'), 'the note documents local execution');
assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML/.test(html), 'no HTML string sinks');
assert.ok(!/https?:\/\//.test(html), 'the page links nowhere and loads nothing from another origin');
assert.ok(!/\son[a-z]+=/.test(html), 'no inline event handler attributes');

console.log('usgs quadrangle index: all checks passed');
