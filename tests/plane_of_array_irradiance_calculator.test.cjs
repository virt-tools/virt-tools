/* Plane-of-array irradiance: replay every catalog case through the page's own
   core, re-derive the sun and panel geometry as vectors in an east/north/up
   frame, and pin the page and catalog contracts. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'plane-of-array-irradiance-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* poacore:start */';
const endMarker = '/* poacore:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = { module: {}, Date: Date };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = PoaCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record present');

const D2R = Math.PI / 180;
const norm = (value) => (value === 0 ? 0 : value);

const base = {
  latitude: '40', longitude: '0', tzOffset: '0', date: '2026-06-21', time: '12:00',
  tilt: '35', azimuth: '180', ghi: '950', dni: '850', albedo: '0.2',
};
const run = (over) => C.analyze(Object.assign({}, base, over));
const failure = (over) => {
  try { run(over); } catch (error) { return error.message; }
  return null;
};

// ---- Catalog cases: golden values, boundaries and refusals.
assert.ok(record.testCases.length >= 20, 'at least 20 catalog cases');
const kinds = new Set(record.testCases.map((c) => c.kind));
for (const kind of ['golden', 'boundary', 'validation']) assert.ok(kinds.has(kind), 'has ' + kind + ' cases');
const numbers = ['elevation', 'sunAzimuth', 'aoi', 'dhi', 'beam', 'sky', 'ground', 'total', 'gainPct', 'bestTilt', 'bestTotal'];
for (const item of record.testCases) {
  if (item.kind === 'validation') {
    assert.equal(failure(item.input), item.expectedError, '[' + item.name + '] expected a refusal');
    continue;
  }
  const result = run(item.input);
  const expected = item.expected;
  const label = '[' + item.name + ']';
  for (const key of numbers) {
    assert.equal(norm(C.round(result[key], 2)), norm(expected[key]), label + ' ' + key);
  }
  assert.equal(result.belowHorizon, expected.belowHorizon, label + ' below the horizon flag');
  assert.equal(result.behind, expected.behind, label + ' sun-behind flag');
}

// ---- The sun and the panel as unit vectors: the incidence angle follows from
// their dot product, not from the page's spherical expression.
const combos = [
  ['40', '0', '0', '2026-06-21', '12:00', '35', '180'],
  ['55', '10', '1', '2026-12-21', '12:00', '60', '180'],
  ['40', '0', '0', '2026-03-20', '09:00', '90', '90'],
  ['-33.9', '151.2', '10', '2026-06-21', '12:00', '30', '0'],
  ['40', '0', '0', '2026-06-21', '19:00', '30', '90'],
  ['0', '0', '0', '2026-03-20', '10:00', '10', '180'],
];
for (const [lat, lon, tz, date, time, tilt, azimuth] of combos) {
  const result = run({ latitude: lat, longitude: lon, tzOffset: tz, date, time, tilt, azimuth });
  const elevation = result.elevation * D2R;
  const sunAzimuth = result.sunAzimuth * D2R;
  const panel = result.tilt * D2R;
  const panelAzimuth = result.panelAzimuth * D2R;
  const sun = [
    Math.cos(elevation) * Math.sin(sunAzimuth),
    Math.cos(elevation) * Math.cos(sunAzimuth),
    Math.sin(elevation),
  ];
  const normal = [
    Math.sin(panel) * Math.sin(panelAzimuth),
    Math.sin(panel) * Math.cos(panelAzimuth),
    Math.cos(panel),
  ];
  const dot = sun[0] * normal[0] + sun[1] * normal[1] + sun[2] * normal[2];
  assert.ok(Math.abs(dot - result.cosAoi) < 1e-12, lat + 'N ' + tilt + ' degrees: the dot product is the cosine of incidence');
  assert.ok(Math.abs(result.beam - result.dni * Math.max(dot, 0)) < 1e-9, lat + 'N: beam is DNI times the positive cosine');
  assert.ok(Math.abs(result.total - (result.beam + result.sky + result.ground)) < 1e-9, 'the parts add to the total');
}

// ---- A flat panel must collect exactly the global horizontal irradiance,
// whatever the sun is doing, and the tilt sweep's first row must say so.
for (const over of [{}, { time: '17:30' }, { latitude: '55', date: '2026-12-21' }, { ghi: '120', dni: '60' }]) {
  const result = run(Object.assign({ tilt: '0' }, over));
  assert.ok(Math.abs(result.total - result.ghi) < 1e-9, 'flat panel collects the GHI');
  assert.equal(result.sweep[0].total, result.total, 'the sweep starts at the flat panel');
}

// ---- The diffuse and ground terms follow from the tilt alone.
for (const tilt of [0, 30, 60, 90]) {
  const result = run({ tilt: String(tilt) });
  const panel = tilt * D2R;
  assert.ok(Math.abs(result.sky - result.dhi * (1 + Math.cos(panel)) / 2) < 1e-9, 'sky diffuse view factor');
  assert.ok(Math.abs(result.ground - result.ghi * result.albedo * (1 - Math.cos(panel)) / 2) < 1e-9, 'ground view factor');
}
const noGround = run({ albedo: '0' });
const fullGround = run({ albedo: '1' });
const halfGround = run({ albedo: '0.5' });
assert.ok(Math.abs(noGround.ground) < 1e-12, 'albedo zero drops the ground term');
assert.ok(Math.abs(halfGround.ground - fullGround.ground / 2) < 1e-9, 'the ground term is linear in albedo');
assert.ok(Math.abs(halfGround.total - noGround.total - fullGround.ground / 2) < 1e-9, 'only the ground term moves with albedo');

// ---- The declination tracks the solstices, and the sun sits due north at
// solar noon in the southern hemisphere.
assert.ok(Math.abs(run({ date: '2026-06-21' }).declination - 23.44) < 0.05, 'June solstice declination');
assert.ok(Math.abs(run({ date: '2026-12-21' }).declination + 23.44) < 0.05, 'December solstice declination');
const south = run({ latitude: '-33.9', longitude: '151.2', tzOffset: '10', tilt: '30', azimuth: '0' });
assert.ok(Math.min(south.sunAzimuth, 360 - south.sunAzimuth) < 2, 'the noon sun stands due north south of the equator');
const north = run({ latitude: '40' });
assert.ok(Math.abs(north.sunAzimuth - 180) < 2, 'the noon sun stands due south north of the equator');
// The highest sun of the day stands 90 minus the distance between latitude and declination.
let peak = -Infinity;
for (let minutes = 10 * 60; minutes <= 14 * 60; minutes += 1) {
  const hh = String(Math.floor(minutes / 60)).padStart(2, '0');
  const mm = String(minutes % 60).padStart(2, '0');
  peak = Math.max(peak, run({ time: hh + ':' + mm }).elevation);
}
assert.ok(Math.abs(peak - (90 - Math.abs(40 - north.declination))) < 0.05, 'noon elevation identity');

// ---- Below the horizon the beam is zero and only diffuse light is modelled.
const night = run({ date: '2026-12-21', latitude: '55', longitude: '10', tzOffset: '1', time: '03:00', tilt: '30' });
assert.equal(night.belowHorizon, true, 'the night flag');
assert.equal(night.beam, 0, 'no beam at night');
assert.ok(night.dhi === night.ghi, 'the diffuse part is the whole GHI at night');

// ---- Azimuth wraps: 360 is due north, the same as 0.
const wrapped = run({ azimuth: '360', tilt: '40' });
const zeroed = run({ azimuth: '0', tilt: '40' });
assert.equal(C.round(wrapped.total, 9), C.round(zeroed.total, 9), '360 and 0 are the same azimuth');
assert.equal(wrapped.panelAzimuth, 0, 'the stored azimuth wraps to zero');

// ---- The sweep repeats the calculation at six tilts and marks the best one.
const sweep = run({}).sweep;
assert.equal(sweep.map((entry) => entry.tilt).join(','), '0,15,30,45,60,75', 'the sweep tilts');
assert.equal(sweep.length, 6, 'six sweep rows');
const best = sweep.reduce((top, entry) => (entry.total > top.total ? entry : top), sweep[0]);
assert.equal(run({}).bestTilt, best.tilt, 'the best tilt is the largest sweep total');
for (const entry of sweep) {
  const alone = run({ tilt: String(entry.tilt) });
  assert.ok(Math.abs(alone.total - entry.total) < 1e-9, 'the sweep row matches the single-tilt result');
}

// ---- Every refusal names its field, grouped thousands are read, and a DNI
// that exceeds the global figure is refused with the numbers.
assert.equal(failure({ latitude: '' }), 'Enter a latitude.');
assert.equal(failure({ latitude: 'north' }), "'north' is not a valid latitude. Enter a number such as 51.5.");
assert.equal(failure({ tzOffset: '' }), 'Enter a UTC offset.');
assert.equal(failure({ longitude: '181' }), 'Enter a longitude between -180 and 180 degrees.');
assert.equal(failure({ albedo: '-0.1' }), 'Enter a ground albedo between 0 and 1.');
assert.equal(failure({ ghi: '800', dni: '900' }),
  'DNI \u00d7 cos(zenith) is 863 W/m\u00b2, more than the GHI of 800 W/m\u00b2. Lower the DNI or raise the GHI.');
assert.equal(C.parseNumber('1,200', 'direct normal irradiance', '850'), 1200, 'grouped thousands are read');
assert.equal(C.parseNumber('-33.9', 'latitude', '51.5'), -33.9, 'a southern latitude is a negative number');
assert.equal(C.dayOfYear(2026, 12, 31), 365, '2026 is not a leap year');
assert.equal(C.dayOfYear(2028, 12, 31), 366, '2028 is a leap year');
assert.equal(failure({ date: '2026-06-31' }), "'2026-06-31' is not a real date. Enter it as YYYY-MM-DD.");

// ---- The page contract: ten labelled controls, a live result, no network.
const labels = ['lat', 'lon', 'tz', 'date', 'time', 'tilt', 'azimuth', 'ghi', 'dni', 'albedo'];
for (const id of labels) {
  assert.match(html, new RegExp('<label class="f" for="' + id + '">'), 'the ' + id + ' field has a label');
}
assert.match(html, /<input type="date" id="date"/, 'the date uses a date picker');
assert.match(html, /<input type="time" id="time"/, 'the time uses a time picker');
assert.match(html, /id="poa-out"[^>]*aria-live="polite"/, 'the result is announced');
assert.match(html, /role="alert"/, 'the error is announced');
assert.match(html, /id="reset"/, 'there is a reset');
assert.match(html, /inputmode="decimal"/, 'the fields ask for a decimal keyboard');
assert.match(html, /<h1>Plane-of-Array Solar Irradiance Calculator<\/h1>/, 'the page names the tool');
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage/.test(html), 'the page makes no request and stores nothing');

// ---- The catalog record.
assert.equal(record.name, 'Plane-of-Array Solar Irradiance Calculator');
assert.equal(record.category, 'Environment');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.icon, '\u2600\uFE0F');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.tags.includes('irradiance') && record.tags.includes('photovoltaic'), 'tags name the job');
assert.ok(record.aliases.includes('POA Irradiance Calculator'), 'aliases cover the search spelling');
assert.ok(record.aliases.length >= 6, 'aliases cover the search spellings');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
assert.ok(record.method.length > 900, 'method records the relation and the limits');
assert.ok(record.method.includes('angle of incidence') && record.method.includes('isotropic'),
  'method states the incidence angle and the diffuse model');
assert.equal(record.sources.length, 4, 'four sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 80, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url.includes('pvpmc.sandia.gov')), 'the PVPMC transposition pages are cited');
assert.ok(record.sources.some((source) => source.url.includes('gml.noaa.gov')), 'the solar position model is cited');
assert.ok(!/\bbearer\b/i.test(JSON.stringify(record)), 'no feedback identifiers');

assert.equal(catalog.tools.length, 2871, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2610, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Environment').length, 72, 'Environment count');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');

console.log('plane-of-array irradiance calculator: ok');
