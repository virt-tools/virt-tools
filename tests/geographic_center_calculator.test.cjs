/* Regression checks for the Geographic Center Calculator: the catalog cases,
   the two-point great-circle midpoint derived independently, distances against
   the spherical law of cosines, rotation and duplicate invariants, the weight
   limit, refusals, coordinate formatting and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'geographic-center-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* gc-core:start */';
const endMarker = '/* gc-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = GeographicCenterCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Geographic Center Calculator');
assert.equal(record.category, 'Geography');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.tags.includes('centroid') && record.tags.includes('midpoint'), 'tags name the method');
assert.ok(record.aliases.length >= 8, 'aliases cover the search spellings');
assert.ok(record.method.length > 1200, 'method records the arithmetic');
assert.ok(typeof record.guidance === 'string' && record.guidance.length > 60, 'guidance states the limits');
assert.equal(record.sources.length, 2, 'two references are cited');
assert.match(record.sources[0].url, /^https:\/\/geomidpoint\.com\/calculation\.html$/, 'the midpoint method is cited');
assert.match(record.sources[1].url, /^https:\/\/en\.wikipedia\.org\/wiki\/Earth_radius$/, 'the mean radius is cited');

assert.equal(catalog.tools.length, 2741, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2480, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Geography').length, 66, 'Geography count');

// The slug, name and aliases must not be shared with another record.
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const others = [tool.slug, tool.name, ...(tool.aliases || [])].map((value) => value.toLowerCase());
  for (const value of [record.name, ...record.aliases]) {
    assert.ok(!others.includes(value.toLowerCase()), `"${value}" collides with ${tool.slug}`);
  }
}

const failure = (input) => {
  try {
    C.calculate(input);
  } catch (error) {
    return error.message;
  }
  return null;
};

const kinds = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of record.testCases) {
  kinds[testCase.kind] = (kinds[testCase.kind] || 0) + 1;
  if (testCase.kind === 'validation') {
    const message = failure(testCase.input);
    assert.ok(message, `${testCase.name}: expected a refusal`);
    assert.ok(message.includes(testCase.expectedError),
      `${testCase.name}: "${message}" does not mention "${testCase.expectedError}"`);
    continue;
  }
  const result = C.calculate(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    assert.equal(result[key], expected, `${testCase.name}: ${key}`);
  }
  assert.equal(result.rows.length, 8, `${testCase.name}: eight result rows`);
}
assert.equal(kinds.golden, 6, 'six golden cases');
assert.equal(kinds.boundary, 4, 'four boundary cases');
assert.equal(kinds.validation, 10, 'ten validation cases');
assert.equal(record.testCases.length, 20, 'twenty catalog cases');

const R = C.EARTH_RADIUS_KM;
const rad = (degrees) => degrees * Math.PI / 180;
const haversine = (lat1, lon1, lat2, lon2) => {
  const a = Math.sin(rad(lat2 - lat1) / 2) ** 2 +
    Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lon2 - lon1) / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
};
const lawOfCosines = (lat1, lon1, lat2, lon2) => {
  const c = Math.sin(rad(lat1)) * Math.sin(rad(lat2)) +
    Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.cos(rad(lon2 - lon1));
  return R * Math.acos(Math.max(-1, Math.min(1, c)));
};
// An independent two-point derivation: the midpoint formula in spherical
// trigonometry, not the three-dimensional vector sum the page uses.
const greatCircleMidpoint = (lat1, lon1, lat2, lon2) => {
  const bx = Math.cos(rad(lat2)) * Math.cos(rad(lon2 - lon1));
  const by = Math.cos(rad(lat2)) * Math.sin(rad(lon2 - lon1));
  const lat = Math.atan2(Math.sin(rad(lat1)) + Math.sin(rad(lat2)),
    Math.hypot(Math.cos(rad(lat1)) + bx, by)) * 180 / Math.PI;
  let lon = lon1 + Math.atan2(by, Math.cos(rad(lat1)) + bx) * 180 / Math.PI;
  if (lon > 180) lon -= 360;
  if (lon <= -180) lon += 360;
  return { lat, lon };
};

// ---- Published example: New York, Los Angeles, Chicago ----
// GeoMidpoint-style worked example published at orbit2x.com/midpoint-calculator:
// 40.4126, -93.9591 with distances 1,682.22 / 2,254.77 / 554.31 km.
const cities = C.calculate({ points: '40.7128, -74.0060\n34.0522, -118.2438\n41.8781, -87.6298' });
assert.ok(Math.abs(cities.lat - 40.4126) <= 0.0001, 'published latitude');
assert.ok(Math.abs(cities.lon - -93.9591) <= 0.0001, 'published longitude');
const published = [1682.22, 2254.77, 554.31];
published.forEach((expected, index) => {
  assert.ok(Math.abs(cities.points[index].distanceKm - expected) <= 0.01,
    `published distance ${index + 1}: ${cities.points[index].distanceKm} vs ${expected}`);
});
assert.equal(cities.farthest, 2, 'Los Angeles is the farthest');
assert.ok(Math.abs(cities.points[0].bearing - 82.35) <= 0.05, 'New York bearing from the centre');

// ---- Two-point centres match the independent spherical midpoint ----
const pairs = [
  [0, 0, 0, 90], [10, 20, 30, 40], [-33.9, 18.4, -33.8, 151.2],
  [60, 10, 60, 20], [80, -170, 80, 170], [-10, -179, 10, 179],
  [45, 0, 45, 180], [0, 0, 0, 1]
];
for (const [lat1, lon1, lat2, lon2] of pairs) {
  const result = C.calculate({ points: `${lat1}, ${lon1}\n${lat2}, ${lon2}` });
  const expected = greatCircleMidpoint(lat1, lon1, lat2, lon2);
  assert.ok(Math.abs(result.lat - expected.lat) <= 1e-6, `${lat1},${lon1}-${lat2},${lon2}: latitude`);
  const delta = Math.abs(((result.lon - expected.lon + 540) % 360) - 180);
  assert.ok(delta <= 1e-6, `${lat1},${lon1}-${lat2},${lon2}: longitude ${result.lon} vs ${expected.lon}`);
}

// ---- Distances match the spherical law of cosines across a seeded sweep ----
let seed = 20261129;
const random = () => {
  seed |= 0; seed = seed + 0x6D2B79F5 | 0;
  let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
  t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
  return ((t ^ t >>> 14) >>> 0) / 4294967296;
};
for (let round = 0; round < 40; round += 1) {
  const count = 2 + Math.floor(random() * 7);
  const lines = [];
  const points = [];
  for (let i = 0; i < count; i += 1) {
    const lat = Math.round((random() * 170 - 85) * 1e6) / 1e6;
    const lon = Math.round((random() * 360 - 180) * 1e6) / 1e6;
    lines.push(`${lat}, ${lon}`);
    points.push([lat, lon]);
  }
  const result = C.calculate({ points: lines.join('\n') });
  let max = 0;
  points.forEach(([lat, lon], index) => {
    const expected = lawOfCosines(result.lat, result.lon, lat, lon);
    assert.ok(Math.abs(result.points[index].distanceKm - expected) <= 0.002,
      `round ${round} point ${index}: ${result.points[index].distanceKm} vs ${expected}`);
    max = Math.max(max, expected);
  });
  assert.ok(Math.abs(result.radiusKm - max) <= 0.002, `round ${round}: radius is the maximum distance`);
  assert.ok(Math.abs(result.diameterKm - result.radiusKm * 2) <= 0.002, `round ${round}: diameter is twice the radius`);
}

// ---- Invariants: rotation, duplication and weights ----
const base = '10, -20\n30, 40\n-15, 100\n55, 170';
const baseResult = C.calculate({ points: base });
for (const shift of [-180, -90, 35, 120, 180]) {
  const rotated = base.split('\n').map((line) => {
    const parts = line.split(',').map((value) => Number(value.trim()));
    let lon = parts[1] + shift;
    if (lon > 180) lon -= 360;
    if (lon < -180) lon += 360;
    return `${parts[0]}, ${lon}`;
  }).join('\n');
  const result = C.calculate({ points: rotated });
  assert.ok(Math.abs(result.lat - baseResult.lat) <= 1e-6, `rotation ${shift}: latitude`);
  const delta = Math.abs(((result.lon - baseResult.lon - shift + 540) % 360) - 180);
  assert.ok(delta <= 1e-6, `rotation ${shift}: longitude ${result.lon} vs ${baseResult.lon}+${shift}`);
  assert.ok(Math.abs(result.radiusKm - baseResult.radiusKm) <= 0.002, `rotation ${shift}: radius`);
}
const doubled = C.calculate({ points: base + '\n10, -20\n30, 40\n-15, 100\n55, 170' });
assert.ok(Math.abs(doubled.lat - baseResult.lat) <= 1e-6 && Math.abs(doubled.lon - baseResult.lon) <= 1e-6,
  'duplicating every point leaves the centre unchanged');
const weighted = C.calculate({ points: '0, 0, 2\n0, 90, 1' });
const duplicated = C.calculate({ points: '0, 0\n0, 0\n0, 90' });
assert.ok(Math.abs(weighted.lat - duplicated.lat) <= 1e-6 && Math.abs(weighted.lon - duplicated.lon) <= 1e-6,
  'a weight of 2 matches a duplicated point');

// ---- Balance warnings sit at the documented threshold ----
const halfDegreeOff = C.calculate({ points: '0, 0\n0.5, 179.5' });
assert.equal(halfDegreeOff.warningCount, 1, '0.5 degrees from antipodal is warned about');
assert.ok(halfDegreeOff.warnings[0].includes('sensitive'), 'the warning explains the sensitivity');
const oneDegreeOff = C.calculate({ points: '0, 0\n1, 179' });
assert.equal(oneDegreeOff.warningCount, 0, '1 degree from antipodal is not warned about');

// ---- Limits, parsing and refusals beyond the catalog cases ----
const line = '10, 20';
assert.equal(C.calculate({ points: Array(500).fill(line).join('\n') }).count, 500, '500 points are accepted');
assert.match(failure({ points: Array(501).fill(line).join('\n') }), /no more than 500/);
assert.match(failure({ points: '90.1, 0' }), /between -90 and 90/);
assert.match(failure({ points: '0, 180.1' }), /between -180 and 180/);
assert.match(failure({ points: '0, 0, 0' }), /greater than 0/);
assert.match(failure({ points: '0, 0, 1000001' }), /at most 1,000,000/);
assert.match(failure({ points: '40.7N, 74.0W' }), /decimal degrees/);
assert.match(failure({ points: '51\u00b030\u203226\u2033N, 0\u00b007\u203240\u2033W' }), /decimal degrees/);
assert.match(failure({ points: '0, 0\n0, 120\n0, -120' }), /no single centre/);
assert.match(failure({ points: '40.7, -74.0, 1, 2' }), /optionally a weight/);
assert.match(failure({ points: '40.7, -74.0, abc' }), /greater than 0/);
assert.match(failure({ points: 'NaN, 0' }), /must be numbers/);
assert.equal(C.calculate({ points: '1e-1, 2e1' }).count, 1, 'scientific notation is accepted');
assert.equal(C.calculate({ points: '1e-1, 2e1' }).lon, 20, 'scientific notation keeps its value');
assert.equal(C.calculate({ points: ' 10 , 20 \n 30\t40 ' }).count, 2, 'commas, semicolons and tabs separate values');
assert.equal(C.calculate({ points: '0, 180\n0, -180' }).lon, 180, 'both dateline spellings are accepted');
assert.equal(C.calculate({ points: '0, 180\n0, -180' }).radiusKm, 0, 'the dateline spellings coincide');

// ---- Coordinate formatting ----
assert.equal(C.coordinate(40.412598, 'lat'), '40.412598\u00b0 N');
assert.equal(C.coordinate(-93.959123, 'lon'), '93.959123\u00b0 W');
assert.equal(C.coordinate(180, 'lon'), '180.000000\u00b0 E');
assert.equal(C.coordinate(0, 'lat'), '0.000000\u00b0 N');
assert.equal(C.dms(40.412598, 'lat'), '40\u00b024\u203245\u2033\u00a0N');
assert.equal(C.dms(-93.959123, 'lon'), '93\u00b057\u203233\u2033\u00a0W');
assert.equal(C.dms(-59.20382, 'lat'), '59\u00b012\u203214\u2033\u00a0S');
assert.equal(C.dms(84.859823, 'lon'), '84\u00b051\u203235\u2033\u00a0E');
assert.equal(C.dms(18.434949, 'lon'), '18\u00b026\u203206\u2033\u00a0E');
assert.equal(C.dms(12.9999999, 'lat'), '13\u00b000\u203200\u2033\u00a0N', 'seconds carry into minutes and degrees');
assert.equal(C.dms(-0.5, 'lon'), '0\u00b030\u203200\u2033\u00a0W');

// ---- Page contract ----
assert.match(html, /<label class="f" for="gc-points">/);
assert.match(html, /<textarea class="num" id="gc-points"/);
assert.match(html, /aria-describedby="gc-hint"/);
assert.match(html, /aria-live="polite"/);
assert.match(html, /role="img"/);
assert.match(html, /min-height:46px/);
assert.match(html, /@media \(max-width:560px\)/);
assert.match(html, /Find centre/);
assert.ok(!/on(?:click|input|change|submit)\s*=/.test(html), 'no inline event handlers');
assert.ok(!/<script[^>]+src=["'][^"']*(?:cdn|googleapis|unpkg)/i.test(html), 'no CDN script');
const inline = html.slice(html.indexOf(startMarker));
assert.ok(!/fetch\(|XMLHttpRequest/.test(inline), 'the page script makes no network calls');

console.log('geographic center calculator: 20 catalog cases, 6 golden, 4 boundary, 10 refusals, '
  + 'published three-city example, two-point midpoint, law-of-cosines sweep, rotation and weight invariants, formatting and page contract pass');
