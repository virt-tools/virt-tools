/* Latitude band area calculator: parsing and validation, the WGS84 band
   integral, an independent numerical integration, the graticule cell, catalog
   replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'latitude-band-area-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* band-area-core:start */';
const endMarker = '/* band-area-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = BandAreaCore;', sandbox);
const C = sandbox.module.exports;

const run = (spec) => JSON.parse(JSON.stringify(C.calculate(spec)));
const failure = (spec) => {
  try { C.calculate(spec); } catch (error) { return error.message; }
  return null;
};
const fieldOf = (spec) => {
  try { C.calculate(spec); } catch (error) { return error.field; }
  return null;
};

// An independent oracle: Simpson's rule over the ellipsoid surface element
// cos(phi) / (1 - e^2 sin^2 phi)^2, which never touches the page's closed form.
const AXIS = 6378137;
const FLAT = 1 / 298.257223563;
const ECC2 = FLAT * (2 - FLAT);
function simpsonSquareMetres(fromDeg, toDeg, intervals) {
  const steps = intervals || 20000;
  const lo = fromDeg * Math.PI / 180;
  const hi = toDeg * Math.PI / 180;
  const h = (hi - lo) / steps;
  const g = (phi) => {
    const s = Math.sin(phi);
    return Math.cos(phi) / Math.pow(1 - ECC2 * s * s, 2);
  };
  let total = g(lo) + g(hi);
  for (let i = 1; i < steps; i += 1) total += (i % 2 ? 4 : 2) * g(lo + i * h);
  return 2 * Math.PI * AXIS * AXIS * (1 - ECC2) * total * h / 3;
}
const ORACLE_TOTAL = simpsonSquareMetres(-90, 90, 200000);
const km = (squareMetres) => squareMetres / 1e6;
const grouping = (value, decimals) => new Intl.NumberFormat('en-US', {
  minimumFractionDigits: decimals, maximumFractionDigits: decimals
}).format(value);
const shareDecimals = (share) => {
  if (share === 0) return 4;
  if (share < 0.01) return 7;
  if (share > 99.99 && share < 100) return 6;
  return 4;
};

// ---- Exported contract.
assert.ok(Math.abs(C.TOTAL - ORACLE_TOTAL) / ORACLE_TOTAL < 1e-12, 'the page total is the ellipsoid area');
assert.ok(Math.abs(km(C.TOTAL) - 510065621.724) < 0.01, 'the WGS84 ellipsoid totals 510,065,621.724 km2');
assert.equal(C.latitude(0), '0\u00b0');
assert.equal(C.latitude(45), '45\u00b0 N');
assert.equal(C.latitude(-23.4366), '23.4366\u00b0 S');
assert.equal(C.latitude(89.5), '89.5\u00b0 N');
assert.equal(C.trim(360, 4), '360');
assert.equal(C.trim(0.01, 4), '0.01');
assert.equal(C.format(93528690.3634, 2), '93,528,690.36');
assert.equal(C.format(123.0846, 2), '123.08');
assert.equal(C.format(510065621.724, 2), '510,065,621.72');

// ---- Closed-form anchors on the mid-latitude band.
const base = run({ from: '30', to: '60' });
assert.equal(base.big, '93,528,690.36 km\u00b2');
assert.equal(base.milesText, '36,111,629 mi\u00b2');
assert.equal(base.shareText, '18.3366%');
assert.equal(base.cellText, '8,762.27 km\u00b2');
assert.equal(base.widthText, '30\u00b0');
assert.equal(base.bandText, '30\u00b0 N to 60\u00b0 N');
assert.equal(base.midText, '45\u00b0 N');
assert.equal(base.rows, undefined, 'the core returns data, the page renders rows');
assert.equal(C.summary(base).split('\n')[0], 'Latitude band surface area');
assert.equal(C.summary(base).split('\n')[1], 'Band: 30\u00b0 N to 60\u00b0 N (360\u00b0 of longitude)');
assert.equal(C.summary(base).split('\n')[3], 'Share of the WGS84 surface: 18.3366%');

// ---- A hemisphere is exactly half the ellipsoid.
const north = run({ from: '0', to: '90' });
assert.equal(north.shareText, '50.0000%');
assert.ok(Math.abs(north.areaM2 * 2 - C.TOTAL) / C.TOTAL < 1e-12, 'the northern hemisphere halves the total');
const whole = run({ from: '-90', to: '90' });
assert.equal(whole.big, '510,065,621.72 km\u00b2');
assert.equal(whole.shareText, '100.0000%');
assert.ok(Math.abs(whole.areaKm2 - 510065621.724) < 0.01, 'the whole band is the published area');

// ---- Bands that mirror across the equator have the same area.
const mirrors = [[-30, 0], [-90, -60], [-45, -10], [-89.5, -60.25]];
for (const [from, to] of mirrors) {
  const lower = run({ from: String(from), to: String(to) });
  const upper = run({ from: String(-to), to: String(-from) });
  assert.ok(Math.abs(lower.areaM2 - upper.areaM2) / lower.areaM2 < 1e-12, 'mirrored bands match: ' + from + '..' + to);
}

// ---- Longitude coverage is proportional, and does not change the cell.
const quarter = run({ from: '30', to: '60', span: '90' });
assert.ok(Math.abs(quarter.areaM2 * 4 - base.areaM2) < 1e-3, 'a quarter span is a quarter of the area');
assert.equal(quarter.cellText, base.cellText, 'the graticule cell ignores the longitude span');
assert.equal(run({ from: '-90', to: '90', span: '180' }).shareText, '50.0000%');
const nearlyAll = run({ from: '-90', to: '90', span: '359.9999' });
assert.equal(nearlyAll.shareText, '99.999972%', 'a span just short of the globe never reads as 100 percent');
const sliver = run({ from: '0', to: '1', span: '0.01' });
assert.equal(sliver.shareText, '0.0000241%', 'a tiny share keeps significant digits');

// ---- The graticule cell shrinks with latitude, and is not a projected square.
const cellAt = (latitude) => run({ from: String(latitude - 0.5), to: String(latitude + 0.5) }).cellKm2;
const equatorCell = cellAt(0);
assert.ok(equatorCell > 12300 && equatorCell < 12320, 'a one-degree cell at the equator is about 12,309 km2');
assert.ok(cellAt(45) < equatorCell && cellAt(60) < cellAt(45) && cellAt(89) < cellAt(60), 'the cell shrinks toward the poles');
const ratio = cellAt(45) / equatorCell;
assert.ok(ratio > 0.70 && ratio < 0.72, 'the cell at 45 degrees is close to cos(45) of the equatorial cell');

// ---- Seeded bands recomputed along the independent Simpson path.
const seeded = (() => {
  let state = 202611302355;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
})();
let checkedBands = 0;
for (let trial = 0; trial < 300; trial += 1) {
  const first = Math.round((seeded() * 180 - 90) * 10000) / 10000;
  const width = 0.01 + Math.round(seeded() * 1700000) / 10000;
  const second = Math.min(90, Math.round((first + width) * 10000) / 10000);
  if (!(first < second)) continue;
  const span = Math.round((0.01 + seeded() * 359.99) * 10000) / 10000;
  const result = run({ from: String(first), to: String(second), span: String(span) });
  const expectedM2 = simpsonSquareMetres(first, second, 20000) * span / 360;
  assert.ok(Math.abs(result.areaM2 - expectedM2) / expectedM2 < 1e-9, 'area matches Simpson at trial ' + trial);
  const expectedKm2 = km(expectedM2);
  assert.equal(result.big, grouping(expectedKm2, 2) + ' km\u00b2', 'area text at trial ' + trial);
  const share = expectedM2 / ORACLE_TOTAL * 100;
  assert.ok(Math.abs(result.share - share) < 1e-9, 'share matches at trial ' + trial);
  assert.equal(result.shareText, grouping(share, shareDecimals(share)) + '%', 'share text at trial ' + trial);
  assert.equal(result.milesText, grouping(expectedM2 / 2589988.110336, 0) + ' mi\u00b2', 'miles text at trial ' + trial);
  const mid = (first + second) / 2;
  const cell = km(simpsonSquareMetres(mid - 0.5, mid + 0.5, 5000) / 360);
  assert.ok(Math.abs(result.cellKm2 - cell) / cell < 1e-8, 'cell matches Simpson at trial ' + trial);
  assert.equal(result.cellText, grouping(cell, 2) + ' km\u00b2', 'cell text at trial ' + trial);
  assert.ok(result.areaM2 > 0 && result.share <= 100, 'the share stays inside the globe');
  checkedBands += 1;
}
assert.ok(checkedBands >= 290, 'the band sweep ran: ' + checkedBands);

// ---- Seeded spans: linear in longitude, cell independent.
let checkedSpans = 0;
for (let trial = 0; trial < 100; trial += 1) {
  const first = Math.round((seeded() * 160 - 80) * 100) / 100;
  const second = Math.min(90, Math.round((first + 1 + Math.round(seeded() * 5000) / 100) * 10000) / 10000);
  if (!(first < second)) continue;
  const span = Math.round((0.01 + seeded() * 359.99) * 100) / 100;
  const result = run({ from: String(first), to: String(second), span: String(span) });
  const full = run({ from: String(first), to: String(second) });
  assert.ok(Math.abs(result.areaM2 - full.areaM2 * span / 360) < 1e-6 * full.areaM2, 'span is linear at ' + trial);
  assert.equal(result.cellKm2, full.cellKm2, 'the cell is span independent at ' + trial);
  assert.equal(result.spanText, C.trim(span, 4) + '\u00b0');
  checkedSpans += 1;
}
assert.ok(checkedSpans >= 90, 'the span sweep ran: ' + checkedSpans);

// ---- Validation messages and the field they belong to.
assert.equal(failure({ from: '60', to: '30' }), 'The southern latitude must be below the northern latitude.');
assert.equal(failure({ from: '90', to: '90' }), 'The southern latitude must be below the northern latitude.');
assert.equal(failure({ from: '-91', to: '0' }), 'The southern latitude must be from -90 to 90 degrees.');
assert.equal(failure({ from: '0', to: '91' }), 'The northern latitude must be from -90 to 90 degrees.');
assert.equal(failure({ from: '0', to: '' }), 'Enter a number for the northern latitude.');
assert.equal(failure({ from: '', to: '30' }), 'Enter a number for the southern latitude.');
assert.equal(failure({ from: '0', to: '1e2' }), 'The northern latitude must be a decimal number with at most six decimals, for example 60.');
assert.equal(failure({ from: 'abc', to: '30' }), 'The southern latitude must be a decimal number with at most six decimals, for example 30.');
assert.equal(failure({ from: '0', to: '30', span: '0' }), 'The longitude span must be from 0.01 to 360 degrees.');
assert.equal(failure({ from: '0', to: '30', span: '400' }), 'The longitude span must be from 0.01 to 360 degrees.');
assert.equal(failure({ from: '0', to: '30', span: '' }), 'Enter a number for the longitude span.');
assert.equal(failure({ from: '0', to: '30', span: '-5' }), 'The longitude span must be from 0.01 to 360 degrees.');
assert.equal(failure({ from: '23,4366', to: '60' }), null, 'a decimal comma is accepted');
assert.equal(failure({}), null, 'the defaults are valid');
assert.equal(fieldOf({ from: '60', to: '30' }), 'from');
assert.equal(fieldOf({ from: '0', to: '91' }), 'to');
assert.equal(fieldOf({ from: '0', to: '30', span: '400' }), 'span');
assert.equal(fieldOf({ from: '0', to: '30', span: '' }), 'span');

// ---- The catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(record.name, 'Latitude Band Area Calculator');
assert.equal(record.category, 'Geography');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.method.length > 700, 'method paragraph describes the model');
assert.ok(/WGS84/.test(record.method) && /relief/.test(record.method), 'the method names the model and its exclusions');
assert.equal(record.sources.length, 2);
for (const source of record.sources) {
  assert.ok(/^https:\/\//.test(source.url), 'source URL is https');
  assert.ok(source.title.length > 60, 'source title is specific');
}
assert.ok(record.sources.some((source) => /spheroid/i.test(source.title)), 'the surface area formula is cited');
assert.ok(record.sources.some((source) => /earth ellipsoid/i.test(source.title)), 'the WGS84 flattening is cited');
assert.equal(record.testCases.length, 20);
assert.equal(record.testCases.filter((test) => test.kind === 'golden').length, 8);
assert.equal(record.testCases.filter((test) => test.kind === 'boundary').length, 6);
assert.equal(record.testCases.filter((test) => test.kind === 'validation').length, 6);
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are unique');
for (const tag of record.tags) assert.equal(tag, tag.toLowerCase(), 'tags are lowercase');
for (const tag of ['geography', 'graticule', 'surface-area', 'ellipsoid', 'wgs84']) {
  assert.ok(record.tags.includes(tag), 'tag present: ' + tag);
}

// ---- Catalog-wide uniqueness and the growth pins.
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
assert.equal(catalog.tools.length, 2768, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2507, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Geography').length, 67, 'Geography count');

// ---- Replay every catalog case.
const pick = (result, key) => {
  switch (key) {
    case 'big': return result.big;
    case 'milesText': return result.milesText;
    case 'shareText': return result.shareText;
    case 'cellText': return result.cellText;
    case 'widthText': return result.widthText;
    case 'spanText': return result.spanText;
    case 'bandText': return result.bandText;
    case 'midText': return result.midText;
    default: throw new Error('unknown expected key: ' + key);
  }
};
let replayed = 0;
for (const testCase of record.testCases) {
  if ('expectedError' in testCase.expected) {
    assert.equal(failure(testCase.input), testCase.expected.expectedError, testCase.name);
    replayed += 1;
    continue;
  }
  const result = C.calculate(testCase.input);
  for (const [key, want] of Object.entries(testCase.expected)) {
    assert.equal(pick(result, key), want, testCase.name + ': ' + key);
  }
  replayed += 1;
}
assert.equal(replayed, record.testCases.length);

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 9, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
for (const id of ['in-from', 'in-to', 'in-span']) {
  assert.ok(new RegExp('<label for="' + id + '"').test(html), 'control has a visible label: ' + id);
}
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/role="status"/.test(html), 'copy feedback is announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/setAttribute\("aria-invalid", "true"\)/.test(html), 'invalid input is marked');
assert.ok(/removeAttribute\("aria-invalid"\)/.test(html), 'the marker is cleared on the next run');
assert.ok(/addEventListener\("submit"/.test(html) && /preventDefault\(\)/.test(html), 'the form submits without a reload');
assert.ok(/els\.reset\.addEventListener\("click"/.test(html), 'reset restores the defaults');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/class="back"|&larr;/.test(html), 'the shell owns the back link');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('latitude band area: 300 Simpson-checked bands, 100 span trials, 20 catalog cases and the page contract pass');
