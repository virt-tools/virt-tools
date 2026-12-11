/* Antipode finder: the sign-flip and 180-degree wrap checked against an
   independent reference over a full latitude/longitude grid, double
   application, parsing forms, DMS rounding, the catalog cases and counts. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'antipode-finder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* antipode-core:start */';
const endMarker = '/* antipode-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = AntipodeCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.compute(input));
const failure = (input) => {
  try { C.compute(input); } catch (error) { return error.message; }
  return null;
};

// ---- The model: a sphere of the IUGG mean radius, half a circumference away.
assert.equal(C.EARTH_RADIUS_KM, 6371.0088);
assert.equal(C.KM_PER_MILE, 1.609344);
assert.ok(Math.abs(C.DISTANCE_KM - Math.PI * 6371.0088) < 1e-9, 'distance is pi times the radius');
assert.equal(C.DISTANCE_KM.toFixed(2), '20015.11');
assert.equal((C.DISTANCE_KM / C.KM_PER_MILE).toFixed(2), '12436.82');

// ---- An independent antipode: negate the latitude, add 180 and wrap.
const referenceLon = (lon) => {
  let value = lon + 180;
  while (value > 180) value -= 360;
  while (value <= -180) value += 360;
  return Math.round(value * 1e10) / 1e10;
};
const referenceLat = (lat) => (lat === 0 ? 0 : -lat);

// ---- Wrap values, including both ends of the range.
const WRAPS = [[0, 180], [180, 0], [-180, 0], [90, -90], [-90, 90],
  [179.9, -0.1], [-179.9, 0.1], [10, -170], [-10, 170], [105.994, -74.006]];
for (const [input, expected] of WRAPS) {
  assert.equal(C.wrapLongitude(input), expected, 'wrap ' + input);
}

// ---- A full grid: every half degree of latitude, every five degrees of longitude.
let grid = 0;
for (let latTenths = -900; latTenths <= 900; latTenths += 5) {
  const lat = latTenths / 10;
  for (let lon = -180; lon <= 180; lon += 5) {
    const got = run({ lat: String(lat), lon: String(lon) });
    assert.equal(got.lat, referenceLat(lat), 'latitude ' + lat + ',' + lon);
    assert.equal(got.lon, referenceLon(lon), 'longitude ' + lat + ',' + lon);
    assert.equal(got.distanceKm, 20015.11, 'distance ' + lat + ',' + lon);
    assert.equal(got.distanceMiles, 12436.82, 'miles ' + lat + ',' + lon);
    const back = run({ lat: String(got.lat), lon: String(got.lon) });
    assert.equal(back.lat, lat === 0 ? 0 : lat, 'double latitude ' + lat + ',' + lon);
    assert.equal(back.lon, Math.abs(lon) === 180 ? 180 : lon,
      'double longitude ' + lat + ',' + lon);
    grid += 1;
  }
}
assert.equal(grid, 361 * 73, 'the whole graticule was swept');

// ---- Decimal inputs with fractions survive a double application.
let seed = 20261209;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
for (let trial = 0; trial < 2000; trial += 1) {
  const lat = ((random() * 180) - 90).toFixed(6);
  const lon = ((random() * 360) - 180).toFixed(6);
  const got = run({ lat, lon });
  const back = run({ lat: String(got.lat), lon: String(got.lon) });
  assert.ok(Math.abs(back.lat - Number(lat)) < 1e-9, 'random latitude ' + lat);
  assert.ok(Math.abs(back.lon - Number(lon)) < 1e-9, 'random longitude ' + lon);
  assert.ok(Math.abs(got.lat + Number(lat)) < 1e-9, 'negative latitude ' + lat);
}

// ---- Parsing: signs, hemisphere letters, degree signs and decimal commas.
const newYork = run({ lat: '40.7128', lon: '-74.0060' });
for (const [lat, lon] of [
  ['40.7128 N', '74.0060 W'], ['40.7128n', '74.0060w'], ['40.7128\u00b0 N', '74.0060\u00b0 W'],
  ['40,7128 N', '74,0060 W'], ['40.7128\u00b0N', '-74.0060']
]) {
  assert.deepEqual(run({ lat, lon }), newYork, 'parse form ' + lat + ' / ' + lon);
}
assert.deepEqual(run({ lat: '40.7128', lon: '\u221274.0060' }), newYork,
  'a unicode minus is read as a sign');
assert.deepEqual(run({ lat: ' 40.7128 ', lon: ' -74.0060 ' }), newYork, 'surrounding spaces are ignored');

// ---- Formatting: four decimals, DMS with carry, hemispheres omitted at zero.
assert.equal(newYork.headline, '40.7128\u00b0 S, 105.9940\u00b0 E');
assert.equal(newYork.dms, '40\u00b042\u203246\u2033 S, 105\u00b059\u203238\u2033 E');
assert.equal(newYork.point, '40.7128\u00b0 N, 74.0060\u00b0 W');
assert.equal(newYork.hemisphere, 'Southern Hemisphere, Eastern Hemisphere');
assert.equal(run({ lat: '0', lon: '0' }).headline, '0.0000\u00b0, 180.0000\u00b0');
assert.equal(run({ lat: '0', lon: '0' }).dms, '0\u00b000\u203200\u2033, 180\u00b000\u203200\u2033');
assert.equal(run({ lat: '0.999999', lon: '0' }).dms.split(', ')[0], '1\u00b000\u203200\u2033 S',
  'a rounded minute carries into the degree');
assert.equal(run({ lat: '-0.0001', lon: '0' }).latText, '0.0001\u00b0 N');
assert.equal(run({ lat: '90', lon: '0' }).latText, '90.0000\u00b0 S');
assert.equal(run({ lat: '90', lon: '0' }).lonText, '180.0000\u00b0');
assert.equal(run({ lat: '-90', lon: '123' }).lonText, '57.0000\u00b0 W');

// ---- Validation messages are the page's own wording.
assert.equal(failure({}), 'Enter a latitude.');
assert.equal(failure({ lat: '0' }), 'Enter a longitude.');
assert.equal(failure({ lat: 'north', lon: '0' }), C.MESSAGES.badLat);
assert.equal(failure({ lat: '0', lon: 'east' }), C.MESSAGES.badLon);
assert.equal(failure({ lat: '40 E', lon: '0' }), C.MESSAGES.latHemisphere);
assert.equal(failure({ lat: '0', lon: '40 N' }), C.MESSAGES.lonHemisphere);
assert.equal(failure({ lat: '-40 S', lon: '0' }), C.MESSAGES.bothSigns);
assert.equal(failure({ lat: '0', lon: '+40 W' }), C.MESSAGES.bothSigns);
assert.equal(failure({ lat: '90.0001', lon: '0' }), C.MESSAGES.latRange);
assert.equal(failure({ lat: '0', lon: '180.0001' }), C.MESSAGES.lonRange);
assert.equal(failure({ lat: '1e2', lon: '0' }), C.MESSAGES.badLat);
assert.equal(failure({ lat: '40.7.1', lon: '0' }), C.MESSAGES.badLat);
assert.equal(failure({ lat: '40 N', lon: '-74.0' }), null, 'a signed longitude is allowed');
assert.equal(failure({ lat: '+40 N', lon: '0' }), C.MESSAGES.bothSigns, 'a plus and a letter conflict');

// ---- The page contract.
assert.ok(html.includes('<h1>Antipode Finder</h1>'), 'page heading');
assert.ok(html.includes('id="antipode-form"'), 'form');
assert.ok(html.includes('aria-live="polite"'), 'live result region');
assert.ok(html.includes('6,371.0088 km'), 'the note names the radius');
assert.ok(html.includes('nothing is sent or stored'), 'the note documents local execution');
assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML/.test(html), 'no HTML string sinks');

// ---- Catalog record, its cases and the counts.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
assert.equal(catalog.tools.length, 2883, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2622, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Geography').length, 72, 'Geography count');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Antipode Finder');
assert.equal(record.category, 'Geography');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.ok(record.method.includes('180'), 'method states the longitude shift');
assert.ok(record.method.includes('6,371.0088'), 'method states the radius');
assert.ok(record.method.includes('browser'), 'method documents local execution');
assert.ok(record.guidance.length > 80, 'guidance explains when to use it');
assert.ok(record.description.length > 80, 'description is descriptive');
assert.equal(record.sources.length, 1, 'one source is cited');
assert.match(record.sources[0].url, /^https:\/\/en\.wikipedia\.org\/wiki\/Earth_radius$/, 'the Earth radius article is cited');
assert.ok(record.sources[0].title.length > 40, 'the source names the document and the value used');
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(record.testCases.length, 18, 'catalog case count');
assert.equal(kinds('golden'), 6, 'six golden cases');
assert.equal(kinds('boundary'), 4, 'four boundary cases');
assert.equal(kinds('validation'), 8, 'eight validation cases');
for (const testCase of record.testCases) {
  if (testCase.expectedError) {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  assert.deepEqual(run(testCase.input), testCase.expected, testCase.name);
}

// ---- The new record's keys must not collide with any other record's.
const keyOwners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!keyOwners.has(folded)) keyOwners.set(folded, new Set());
    keyOwners.get(folded).add(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases)) {
  assert.deepEqual(Array.from(keyOwners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');

console.log('antipode finder: ' + grid + ' graticule points, 2000 random round trips, 18 catalog cases passed');
