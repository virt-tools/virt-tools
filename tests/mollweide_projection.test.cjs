/* Mollweide projection: the published formulas re-derived, the equal-area
   property measured from a numeric Jacobian, the scale factors measured by
   finite differences, round trips in both directions, catalog replay and the
   page's offline contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'mollweide-projection';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* mollweide-core:start */';
const endMarker = '/* mollweide-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = MollweideCore;', sandbox);
const C = sandbox.module.exports;
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');

const DEG = Math.PI / 180;
const SQ2 = Math.SQRT2;
const K = 2 * SQ2 / Math.PI;
const R = 6371.0088;
const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.forward(input));
const back = (input) => plain(C.inverse(input));
const fail = (input) => {
  try { C.forward(input); } catch (error) { return error.message; }
  return null;
};
const backFail = (input) => {
  try { C.inverse(input); } catch (error) { return error.message; }
  return null;
};
const base = { lon0: '0', radius: String(R) };
const at = (latitude, longitude, extra) => Object.assign({}, base, extra || {}, {
  latitude: String(latitude), longitude: String(longitude)
});

let seed = 20261202;
const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const sample = (low, high) => low + (high - low) * rand();

// ---- The published form: the equator spans 2 sqrt2 R either way, the poles sit
// at sqrt2 R, and the ellipse encloses the sphere's own 4 pi R^2.
const equatorEdge = run(at(0, 180));
assert.ok(Math.abs(equatorEdge.easting - 2 * SQ2 * R) < 1e-6, 'the antimeridian sits at 2 sqrt2 R');
assert.ok(Math.abs(equatorEdge.northing) < 1e-9, 'the equator has no northing');
const equatorCentre = run(at(0, 0));
assert.ok(Math.abs(equatorCentre.scaleParallel - K) < 1e-12, 'the equator scale is 2 sqrt2 / pi');
assert.ok(Math.abs(equatorCentre.scaleMeridian - Math.PI / (2 * SQ2)) < 1e-12, 'the equator meridian scale is pi / (2 sqrt2)');
assert.ok(Math.abs(equatorCentre.width - 4 * SQ2 * R) < 1e-6, 'the full equator width is 4 sqrt2 R');
const nearPole = run(at(89.9999, 0));
assert.ok(nearPole.northing < SQ2 * R && SQ2 * R - nearPole.northing < 1e-3, 'the pole is the top of the ellipse');
const ellipseArea = Math.PI * (2 * SQ2 * R) * (SQ2 * R);
assert.ok(Math.abs(ellipseArea / (4 * Math.PI * R * R) - 1) < 1e-12, 'the ellipse area is 4 pi R squared');

// ---- Equal area: the numeric Jacobian of the map divided by R^2 cos(phi) is 1
// everywhere, including away from the central meridian where the map is skewed.
let worstArea = 0;
let worstK = 0;
let worstH = 0;
for (let i = 0; i < 240; i += 1) {
  const lat = sample(-88, 88);
  const lon = sample(-179.9, 179.9);
  const lon0 = sample(-180, 180);
  const radius = sample(100, 20000);
  const step = 1e-5;
  const f = (la, lo) => run({
    latitude: String(la), longitude: String(lo), lon0: String(lon0), radius: String(radius)
  });
  const p = f(lat, lon);
  const latUp = f(lat + step, lon);
  const latDown = f(lat - step, lon);
  const lonUp = f(lat, lon + step);
  const lonDown = f(lat, lon - step);
  const xPhi = (latUp.easting - latDown.easting) / (2 * step * DEG);
  const yPhi = (latUp.northing - latDown.northing) / (2 * step * DEG);
  const xLam = (lonUp.easting - lonDown.easting) / (2 * step * DEG);
  const yLam = (lonUp.northing - lonDown.northing) / (2 * step * DEG);
  const determinant = Math.abs(xPhi * yLam - xLam * yPhi);
  worstArea = Math.max(worstArea, Math.abs(determinant / (radius * radius * Math.cos(lat * DEG)) - 1));
  // The reported scales are the same derivatives measured per unit of ground arc.
  worstK = Math.max(worstK, Math.abs(Math.abs(xLam) / (radius * Math.cos(lat * DEG)) - p.scaleParallel));
  worstH = Math.max(worstH, Math.abs(Math.hypot(xPhi, yPhi) / radius - p.scaleMeridian));
  assert.equal(p.areaScale, 1, 'the area scale is reported as exactly 1');
}
assert.ok(worstArea < 2e-6, 'the numeric Jacobian is equal-area everywhere: ' + worstArea.toExponential(2));
assert.ok(worstK < 1e-6, 'the parallel scale matches the measured derivative: ' + worstK.toExponential(2));
assert.ok(worstH < 1e-6, 'the meridian scale matches the measured derivative: ' + worstH.toExponential(2));

// ---- The published closed-form inverse turns the map back into the globe
// without reusing the page's own iteration, so the two directions agree.
let worstClosed = 0;
for (let i = 0; i < 200; i += 1) {
  const lat = sample(-85, 85);
  const lon = sample(-179, 179);
  const lon0 = sample(-90, 90);
  const radius = sample(1, 10000);
  const p = run({ latitude: String(lat), longitude: String(lon), lon0: String(lon0), radius: String(radius) });
  const theta = Math.asin(p.northing / (SQ2 * radius));
  const lam = Math.PI * p.easting / (2 * radius * SQ2 * Math.cos(theta));
  const phi = Math.asin(Math.max(-1, Math.min(1, (2 * theta + Math.sin(2 * theta)) / Math.PI)));
  worstClosed = Math.max(worstClosed, Math.abs(phi / DEG - lat));
  const deltaLon = ((lon - lon0 + 540) % 360) - 180;
  worstClosed = Math.max(worstClosed, Math.abs(lam / DEG - deltaLon));
  const backResult = back({
    easting: String(p.easting), northing: String(p.northing), lon0: String(lon0), radius: String(radius)
  });
  assert.ok(Math.abs(backResult.latitude - lat) < 1e-9, 'latitude round trip ' + lat + ', ' + lon);
  const expectedLon = ((lon0 + deltaLon + 540) % 360) - 180;
  assert.ok(Math.abs(((backResult.longitude - expectedLon + 540) % 360) - 180) < 1e-9, 'longitude round trip ' + lon);
}
assert.ok(worstClosed < 1e-9, 'the closed-form inverse reproduces the input: ' + worstClosed.toExponential(2));

// ---- Structure of the map: symmetry, a straight central meridian, horizontal
// parallels, and the standard parallels where the parallel scale is exactly 1.
const north = run(at(35, 0));
const south = run(at(-35, 0));
const east = run(at(20, 70));
const west = run(at(20, -70));
assert.ok(Math.abs(north.northing + south.northing) < 1e-9, 'the map is symmetric north to south');
assert.ok(Math.abs(east.easting + west.easting) < 1e-9, 'the map is symmetric east to west');
assert.ok(north.easting === 0, 'the central meridian is the vertical axis');
const rowEast = run(at(20, 0));
assert.ok(Math.abs(rowEast.northing - east.northing) < 1e-9, 'a parallel is a horizontal line');
assert.equal(rowEast.band, 'compressed');
const standard = 40.73666218975135;
const standardResult = run(at(standard, 0));
assert.ok(Math.abs(standardResult.scaleParallel - 1) < 1e-12, 'the standard parallel is at true scale');
assert.ok(Math.abs(standardResult.scaleMeridian - 1) < 1e-12, 'the meridian scale is 1 there too');
assert.equal(standardResult.band, 'parallel');
const southern = run(at(-standard, 0));
assert.ok(Math.abs(southern.scaleParallel - 1) < 1e-12, 'the southern standard parallel matches the northern one');
assert.ok(run(at(0, 0)).scaleParallel < 1, 'the equator is compressed east to west');
assert.ok(run(at(70, 0)).scaleParallel > 1, 'high latitudes are stretched east to west');
// The equal-area promise in words: the share south of a parallel is (1 + sin phi)/2.
const share = run(at(30, 0));
assert.ok(Math.abs(share.shareSouth - 75) < 1e-12, 'thirty north covers three quarters of the globe to its south');
assert.ok(run(at(-89.9999, 0)).shareSouth < 1e-9, 'the southern tip lies at the end of the share');
assert.ok(Math.abs(run(at(89.9999, 0)).shareSouth - 100) < 1e-6, 'the northern tip is the whole globe');

// ---- Refusals, pinned by their exact wording.
assert.equal(fail(at('', 0)), 'Enter the latitude.');
assert.equal(fail(at('north', 0)), 'Latitude must be a number.');
assert.equal(fail(at(90, 0)), 'A pole is a single point at the tip of the ellipse, so its scale is undefined; use a latitude inside 90 degrees.');
assert.equal(fail(at(-90, 0)), 'A pole is a single point at the tip of the ellipse, so its scale is undefined; use a latitude inside 90 degrees.');
assert.equal(fail(at(91, 0)), 'Latitude must be between -90 and 90 degrees.');
assert.equal(fail(at(10, 181)), 'Point longitude must be between -180 and 180 degrees.');
assert.equal(fail(at(10, 0, { lon0: '-180.5' })), 'Central meridian must be between -180 and 180 degrees.');
assert.equal(fail(at(10, 0, { radius: '0.5' })), 'Sphere radius must be between 1 and 1,000,000 kilometres.');
assert.equal(fail(at(10, 0, { radius: 'earth' })), 'Sphere radius must be a number.');
assert.equal(fail(at(10, 0, { radius: '' })), 'Enter the sphere radius.');
assert.equal(backFail({ easting: '0', northing: '10000', lon0: '0', radius: String(R) }),
  'This northing lies outside the ellipse, which runs from -9010 to +9010 km.');
assert.equal(backFail({ easting: '20000', northing: '0', lon0: '0', radius: String(R) }),
  'This easting lies outside the ellipse at that northing.');
assert.equal(backFail({ easting: '0', northing: String(SQ2 * R), lon0: '0', radius: String(R) }),
  'The top and bottom of the ellipse are single points: every longitude meets there, so the point has no longitude.');
assert.equal(backFail({ easting: '', northing: '0', lon0: '0', radius: String(R) }), 'Enter the easting.');
// A decimal comma and scientific notation are both accepted.
assert.ok(Math.abs(run(at('35,5', 0)).northing - run(at(35.5, 0)).northing) < 1e-12, 'a decimal comma is accepted');
assert.ok(Math.abs(run(at('3.55e1', 0)).northing - run(at(35.5, 0)).northing) < 1e-9, 'scientific notation is accepted');

// ---- Catalog replay: every recorded case, within the recorded precision.
const kinds = (kind) => entry.testCases.filter((testCase) => testCase.kind === kind).length;
assert.ok(entry.testCases.length >= 24, 'the record carries a full case table');
assert.equal(kinds('golden'), 6);
assert.equal(kinds('boundary'), 6);
assert.equal(kinds('validation'), 12);
for (const testCase of entry.testCases) {
  if (testCase.expectedError) {
    const inverseCase = 'easting' in testCase.input;
    assert.equal(inverseCase ? backFail(testCase.input) : fail(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const inverseCase = 'easting' in testCase.input && !('latitude' in testCase.input);
  const result = inverseCase ? back(testCase.input) : run(testCase.input);
  for (const [key, value] of Object.entries(testCase.expected)) {
    if (typeof value === 'number') {
      assert.ok(Math.abs(result[key] - value) < 1e-6, testCase.name + ' ' + key + ': ' + result[key] + ' vs ' + value);
    } else {
      assert.equal(result[key], value, testCase.name + ' ' + key);
    }
  }
}

// ---- Uniqueness: no other record claims this slug, name or alias, and no other
// tool already draws a Mollweide or Babinet world map.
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
for (const tag of ['geography', 'cartography', 'map-projection', 'mollweide', 'equal-area', 'pseudocylindrical']) {
  assert.ok(entry.tags.includes(tag), 'new tag present: ' + tag);
}
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const haystack = [tool.slug, tool.name, tool.description, (tool.aliases || []).join(' '), (tool.tags || []).join(' ')]
    .join(' ').toLowerCase();
  assert.ok(!/mollweide|babinet|homalographic|homolographic/.test(haystack), 'no duplicate: ' + tool.slug);
}

// ---- Page contract: self-contained, offline, keyboard accessible.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'page must not use the network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'page must not load remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'page must not load remote styles');
assert.ok(!/<[a-z][^>]*\son[a-z]+\s*=/i.test(html), 'page must not use inline event handlers');
assert.ok(html.includes('<div id="site-header"></div>'), 'shared header hook missing');
assert.ok(html.includes('<form id="projection-form"'), 'projection form missing');
assert.ok(html.includes('aria-live="polite"'), 'result region must be announced');
assert.ok(html.includes('role="alert"'), 'error region must be announced');
assert.ok(html.includes('aria-pressed="true"'), 'mode tabs expose their state');
const controls = ['radius', 'lon0', 'point-a', 'point-b'];
for (const id of controls) {
  assert.ok(html.includes('id="' + id + '"'), 'control ' + id + ' missing');
  assert.ok(html.includes('for="' + id + '"'), 'label for ' + id + ' missing');
}
assert.equal((html.match(/<button /g) || []).length, 4, 'two mode tabs and two actions');
assert.ok(!/autocomplete="on"/.test(html), 'inputs are not autocompleted');
const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>/g)];
assert.equal(scripts.length, 1, 'one inline script');
const lastScript = html.lastIndexOf('<script');
const lastInline = html.lastIndexOf('<script>');
assert.ok(lastInline > -1 && html.slice(lastScript, lastInline + 8) === '<script>', 'the inline core is the last script, as the CSP hash expects');
assert.ok(!html.includes('http://') && !html.includes('https://'), 'no absolute URLs in the page source');
assert.ok(!/unsafe-eval/.test(html), 'no eval permission requested');

console.log('mollweide projection: ' + entry.testCases.length + ' catalog cases, '
  + 'worst area error ' + worstArea.toExponential(2)
  + ', worst k error ' + worstK.toExponential(2)
  + ', worst h error ' + worstH.toExponential(2)
  + ', closed-form inverse error ' + worstClosed.toExponential(2) + ' passes');
