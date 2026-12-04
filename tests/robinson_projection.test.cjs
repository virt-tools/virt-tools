/* Robinson projection: the published table and its two scales, the table
   wiring checked at every 5-degree node, the Jacobian measured by finite
   differences, round trips in both directions, catalog replay and the page's
   offline contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'robinson-projection';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* robinson-core:start */';
const endMarker = '/* robinson-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = RobinsonCore;', sandbox);
const C = sandbox.module.exports;
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');

const DEG = Math.PI / 180;
const R = 6371.0088;
const XS = [1.0000, 0.9986, 0.9954, 0.9900, 0.9822, 0.9730, 0.9600, 0.9427, 0.9216,
  0.8962, 0.8679, 0.8350, 0.7986, 0.7597, 0.7186, 0.6732, 0.6213, 0.5722, 0.5322];
const YS = [0.0000, 0.0620, 0.1240, 0.1860, 0.2480, 0.3100, 0.3720, 0.4340, 0.4958,
  0.5571, 0.6176, 0.6769, 0.7346, 0.7903, 0.8435, 0.8936, 0.9394, 0.9761, 1.0000];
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

let seed = 20261204;
const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const sample = (low, high) => low + (high - low) * rand();

// ---- The published shape: the equator spans 2.666 R either way, the pole is a
// line 1.419 R either side of the centre, and the map is 5.3326 R by 2.7046 R.
const equatorEdge = run(at(0, 180));
assert.ok(Math.abs(equatorEdge.easting - 0.8487 * Math.PI * R) < 1e-6, 'the antimeridian sits at 0.8487 pi R');
assert.ok(Math.abs(equatorEdge.northing) < 1e-9, 'the equator has no northing');
const pole = run(at(90, 0));
assert.ok(Math.abs(pole.northing - 1.3523 * R) < 1e-6, 'the pole sits at 1.3523 R');
assert.ok(Math.abs(pole.parallelLength - 2 * 0.8487 * Math.PI * R * 0.5322) < 1e-6, 'the pole is a line, not a point');
assert.ok(Math.abs(equatorEdge.mapWidth - 2 * 0.8487 * Math.PI * R) < 1e-6, 'the map width is 5.3326 R');
assert.ok(Math.abs(equatorEdge.mapHeight - 2 * 1.3523 * R) < 1e-6, 'the map height is 2.7046 R');
assert.ok(Math.abs(equatorEdge.mapWidth / equatorEdge.mapHeight - 1.9716) < 1e-3, 'the aspect ratio is Robinson\'s 1.972');

// ---- The table is wired in exactly: at every tabulated latitude x and y are
// the published entries times the published scale factors.
let worstNode = 0;
for (let k = 0; k <= 18; k += 1) {
  const north = run({ latitude: String(5 * k), longitude: '90', lon0: '0', radius: '1' });
  const south = run({ latitude: String(-5 * k), longitude: '90', lon0: '0', radius: '1' });
  worstNode = Math.max(worstNode,
    Math.abs(north.easting - 0.8487 * XS[k] * Math.PI / 2),
    Math.abs(north.northing - 1.3523 * YS[k]),
    Math.abs(south.easting - 0.8487 * XS[k] * Math.PI / 2),
    Math.abs(south.northing + 1.3523 * YS[k]));
}
assert.ok(worstNode < 1e-12, 'every tabulated latitude reproduces the published entry: ' + worstNode.toExponential(2));

// ---- The scales are the derivatives of the map: k along the parallel, h along
// the meridian, and their product with the north-south derivative for area.
let worstK = 0;
let worstH = 0;
let worstArea = 0;
for (let i = 0; i < 240; i += 1) {
  const lat = sample(-88, 88);
  const lon = sample(-179.5, 179.5);
  const lon0 = sample(-180, 180);
  const radius = sample(1, 20000);
  const step = 1e-5;
  const f = (la, lo) => run({
    latitude: String(la), longitude: String(lo), lon0: String(lon0), radius: String(radius)
  });
  const p = f(lat, lon);
  const up = f(lat + step, lon);
  const down = f(lat - step, lon);
  const east = f(lat, lon + step);
  const west = f(lat, lon - step);
  const xPhi = (up.easting - down.easting) / (2 * step * DEG);
  const yPhi = (up.northing - down.northing) / (2 * step * DEG);
  const xLam = (east.easting - west.easting) / (2 * step * DEG);
  const area = Math.abs(xLam * yPhi) / (radius * radius * Math.cos(lat * DEG));
  worstK = Math.max(worstK, Math.abs(Math.abs(xLam) / (radius * Math.cos(lat * DEG)) - p.scaleParallel) / p.scaleParallel);
  worstH = Math.max(worstH, Math.abs(Math.hypot(xPhi, yPhi) / radius - p.scaleMeridian) / p.scaleMeridian);
  worstArea = Math.max(worstArea, Math.abs(area - p.areaScale) / p.areaScale);
}
assert.ok(worstK < 1e-6, 'the parallel scale matches the measured derivative: ' + worstK.toExponential(2));
assert.ok(worstH < 1e-6, 'the meridian scale matches the measured derivative: ' + worstH.toExponential(2));
assert.ok(worstArea < 1e-6, 'the area scale matches the measured Jacobian: ' + worstArea.toExponential(2));

// ---- Structure: symmetric about both axes, horizontal parallels, a straight
// central meridian, and a northing that rises with latitude.
const north = run(at(35, 0));
const south = run(at(-35, 0));
const east = run(at(20, 70));
const west = run(at(20, -70));
assert.ok(Math.abs(north.northing + south.northing) < 1e-9, 'the map is symmetric north to south');
assert.ok(Math.abs(east.easting + west.easting) < 1e-9, 'the map is symmetric east to west');
assert.ok(north.easting === 0, 'the central meridian is the vertical axis');
assert.ok(Math.abs(run(at(20, 0)).northing - east.northing) < 1e-9, 'a parallel is a horizontal line');
let previous = -Infinity;
for (let latitude = -90; latitude <= 90; latitude += 2.5) {
  const northing = run(at(latitude, 0)).northing;
  assert.ok(northing > previous, 'the northing rises monotonically at ' + latitude);
  previous = northing;
}
// k is 1 near 37.8 degrees and the area scale is 1 near 43.2 degrees, so the
// projection is neither equal-area nor conformal at the equator.
assert.equal(run(at(37.8, 0)).band, 'near');
assert.ok(Math.abs(run(at(0, 0)).scaleParallel - 0.8487) < 1e-12, 'the equator is compressed east to west');
assert.ok(run(at(0, 0)).areaScale < 1, 'the equator understates area');
assert.ok(run(at(60, 0)).areaScale > 1, 'high latitudes overstate area');
assert.ok(run(at(60, 0)).scaleParallel > 1 && run(at(60, 0)).scaleMeridian < 1, 'the parallel stretches while the meridian shrinks');
// At the pole the parallel scale has no finite value but the meridian scale does.
assert.equal(pole.scaleParallel, null);
assert.equal(pole.areaScale, null);
assert.equal(pole.band, 'pole');
assert.ok(pole.scaleMeridian > 0.2 && pole.scaleMeridian < 0.35, 'the meridian scale at the pole is finite: ' + pole.scaleMeridian);

// ---- The inverse turns the map back into the globe in both directions.
let worstRound = 0;
for (let i = 0; i < 200; i += 1) {
  const lat = sample(-89.9, 89.9);
  const lon = sample(-179, 179);
  const lon0 = sample(-90, 90);
  const radius = sample(1, 10000);
  const p = run({ latitude: String(lat), longitude: String(lon), lon0: String(lon0), radius: String(radius) });
  const result = back({
    easting: String(p.easting), northing: String(p.northing), lon0: String(lon0), radius: String(radius)
  });
  worstRound = Math.max(worstRound, Math.abs(result.latitude - lat));
  worstRound = Math.max(worstRound, Math.abs(((result.longitude - lon + 540) % 360) - 180));
  const again = run({
    latitude: String(result.latitude), longitude: String(result.longitude), lon0: String(lon0), radius: String(radius)
  });
  assert.ok(Math.abs(again.easting - p.easting) < 1e-6, 'x round trip ' + lat + ', ' + lon);
  assert.ok(Math.abs(again.northing - p.northing) < 1e-6, 'y round trip ' + lat + ', ' + lon);
}
assert.ok(worstRound < 1e-9, 'the inverse reproduces the input: ' + worstRound.toExponential(2));
const southernBack = back({ easting: '0', northing: '-4000', lon0: '0', radius: String(R) });
assert.ok(southernBack.latitude < 0, 'a southern northing gives a southern latitude');
const shiftedBack = back({ easting: '500', northing: '0', lon0: '120', radius: String(R) });
assert.ok(Math.abs(shiftedBack.longitude - (120 + shiftedBack.deltaLongitude)) < 1e-9, 'the central meridian shifts the longitude');

// ---- Refusals, pinned by their exact wording.
assert.equal(fail(at('', 0)), 'Enter the latitude.');
assert.equal(fail(at('north', 0)), 'Latitude must be a number.');
assert.equal(fail(at(90.5, 0)), 'Latitude must be between -90 and 90 degrees.');
assert.equal(fail(at(-91, 0)), 'Latitude must be between -90 and 90 degrees.');
assert.equal(fail(at(10, 181)), 'Point longitude must be between -180 and 180 degrees.');
assert.equal(fail(at(10, 0, { lon0: '180.5' })), 'Central meridian must be between -180 and 180 degrees.');
assert.equal(fail(at(10, 0, { radius: '0.5' })), 'Sphere radius must be between 1 and 1,000,000 kilometres.');
assert.equal(fail(at(10, 0, { radius: 'earth' })), 'Sphere radius must be a number.');
assert.equal(fail(at(10, 0, { radius: '' })), 'Enter the sphere radius.');
assert.equal(backFail({ easting: '0', northing: '9000', lon0: '0', radius: String(R) }),
  'This northing lies outside the map, which runs from -8616 to +8616 km.');
assert.equal(backFail({ easting: '17000', northing: '0', lon0: '0', radius: String(R) }),
  'This easting lies outside the map at that northing.');
assert.equal(backFail({ easting: '', northing: '0', lon0: '0', radius: String(R) }), 'Enter the easting.');
assert.equal(backFail({ easting: '0', northing: '', lon0: '0', radius: String(R) }), 'Enter the northing.');
// A decimal comma, scientific notation and a leading plus are all read.
assert.ok(Math.abs(run(at('35,5', 0)).northing - run(at(35.5, 0)).northing) < 1e-12, 'a decimal comma is accepted');
assert.ok(Math.abs(run(at('3.55e1', 0)).northing - run(at(35.5, 0)).northing) < 1e-9, 'scientific notation is accepted');
assert.ok(Math.abs(run(at('+35.5', 0)).northing - run(at(35.5, 0)).northing) < 1e-12, 'a leading plus is accepted');

// ---- Catalog replay: every recorded case, within the recorded precision.
const kinds = (kind) => entry.testCases.filter((testCase) => testCase.kind === kind).length;
assert.ok(entry.testCases.length >= 30, 'the record carries a full case table');
assert.equal(kinds('golden'), 7);
assert.equal(kinds('boundary'), 7);
assert.equal(kinds('validation'), 22);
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
// tool already draws a Robinson world map.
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
for (const tag of ['geography', 'cartography', 'map-projection', 'robinson', 'pseudocylindrical']) {
  assert.ok(entry.tags.includes(tag), 'new tag present: ' + tag);
}
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const haystack = [tool.slug, tool.name, tool.description, (tool.aliases || []).join(' '), (tool.tags || []).join(' ')]
    .join(' ').toLowerCase();
  assert.ok(!/robinson/.test(haystack), 'no duplicate: ' + tool.slug);
}
assert.equal(entry.category, 'Geography', 'the record sits in the category the balance script chose');
assert.equal(entry.risk, 'low', 'the record keeps a conservative risk rating');
assert.equal(entry.listed, true, 'the record is listed');
assert.equal(entry.sources.length, 3, 'the record cites the table, the USGS manual and PROJ');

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

console.log('robinson projection: ' + entry.testCases.length + ' catalog cases, '
  + 'worst table node error ' + worstNode.toExponential(2)
  + ', worst k error ' + worstK.toExponential(2)
  + ', worst h error ' + worstH.toExponential(2)
  + ', worst area error ' + worstArea.toExponential(2)
  + ', worst round trip ' + worstRound.toExponential(2) + ' passes');
