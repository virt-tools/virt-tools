/* Sextant sight reduction: catalog replay, an independent vector reference,
   correction behaviour, refusals and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'sextant-sight-reduction-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* sight-core:start */';
const endMarker = '/* sight-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = SightCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.run(input));
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};
const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;
const roundTo = (value, digits) => {
  const factor = Math.pow(10, digits);
  return Math.floor(value * factor + 0.5) / factor;
};
const clamp = (value) => Math.max(-1, Math.min(1, value));
const angleText = (value, axes) => {
  const total = Math.round(Math.abs(value) * 600);
  const whole = Math.floor(total / 600);
  const minutes = (total - whole * 600) / 10;
  let text = whole + ' ' + minutes.toFixed(1);
  if (axes === 'NS') text += value < 0 ? ' S' : ' N';
  if (axes === 'EW') text += value < 0 ? ' W' : ' E';
  return text;
};
const base = {
  hs: '45 10.0', limb: 'lower', ie: '0', eye: '3',
  gha: '45', dec: '12 00.0 N', lat: '38 30.0 N', lon: '71 30.0 W'
};

// ---- Exported contract.
assert.deepEqual(plain(Object.keys(C)).sort(),
  ['LIMITS', 'MESSAGES', 'parseAngle', 'parseArcminutes', 'parseEye', 'refractionArcminutes', 'run']);
assert.deepEqual(plain(C.LIMITS), { lat: 90, lon: 180, gha: 360, hs: 90, eye: 50, ie: 30 });

// ---- Angle parsing: decimal degrees, degrees and minutes, hemispheres, signs.
const latitude = { label: 'Latitude', min: -90, max: 90, hemi: 'NS', hemiLabel: 'N or S' };
assert.equal(C.parseAngle('38.5', latitude), 38.5);
assert.equal(C.parseAngle('38 30.0 N', latitude), 38.5);
assert.equal(C.parseAngle('38°30.0′N', latitude), 38.5);
assert.equal(C.parseAngle('N38 30', latitude), 38.5);
assert.equal(C.parseAngle('-38 30', latitude), -38.5);
assert.equal(C.parseAngle('S 38 30', latitude), -38.5);
assert.equal(C.parseAngle('+0.5', latitude), 0.5);
assert.equal(C.parseAngle('-0 30', latitude), -0.5);
assert.equal(C.parseAngle(' 0 ', latitude), 0);
assert.equal(C.refractionArcminutes(0), 0);
assert.ok(C.refractionArcminutes(0.5) > C.refractionArcminutes(5), 'refraction falls with altitude');
assert.ok(C.refractionArcminutes(5) > C.refractionArcminutes(45), 'refraction keeps falling');
assert.equal(C.parseEye('0'), 0);
assert.equal(C.parseEye('50'), 50);
assert.equal(C.parseArcminutes('-30'), -30);

// ---- Refusals name the field and the reason.
assert.equal(failure({ ...base, lat: '' }), 'Latitude is empty; enter degrees, or degrees and minutes.');
assert.equal(failure({ ...base, hs: '' }), 'Sextant altitude is empty; enter degrees, or degrees and minutes.');
assert.equal(failure({ ...base, gha: '45 N' }), 'GHA must be a plain angle without a hemisphere letter, not "45 N".');
assert.equal(failure({ ...base, hs: '45 75' }), 'Sextant altitude minutes must be below 60, not 75.');
assert.equal(failure({ ...base, lat: '95 N' }), 'Latitude must be between -90 and 90 degrees.');
assert.equal(failure({ ...base, lon: '200 E' }), 'Longitude must be between -180 and 180 degrees.');
assert.equal(failure({ ...base, lat: '38 E' }), 'Latitude must end in N or S, not "E".');
assert.equal(failure({ ...base, dec: '-12 N' }), 'Declination has a minus sign and a hemisphere letter that disagree.');
assert.equal(failure({ ...base, lon: '71 30 20 W' }), 'Longitude must be written as degrees or degrees and minutes, not "71 30 20 W".');
assert.equal(failure({ ...base, lat: '38,5' }), 'Latitude must be written as degrees or degrees and minutes, not "38,5".');
assert.equal(failure({ ...base, ie: '' }), 'Index error is empty; enter arcminutes, or 0.');
assert.equal(failure({ ...base, ie: '40' }), 'Index error must be between -30 and 30 arcminutes.');
assert.equal(failure({ ...base, eye: '' }), 'Height of eye is empty; enter metres.');
assert.equal(failure({ ...base, eye: '60' }), 'Height of eye must be between 0 and 50 metres.');
assert.equal(failure({ ...base, limb: 'middle' }), 'Choose lower limb, upper limb or centre.');

// ---- The default sight and its correction chain.
const sample = run(base);
assert.equal(sample.limb, 'lower');
assert.equal(sample.sdMin, 16);
assert.equal(sample.dipMin, roundTo(-1.76 * Math.sqrt(3), 2));
assert.ok(sample.hoMin > sample.haMin, 'the lower limb adds semidiameter');
assert.equal(run({ ...base, limb: 'center' }).sdMin, 0);
assert.equal(run({ ...base, limb: 'upper' }).sdMin, -16);
assert.equal(run({ ...base, ie: '2' }).hoMin, roundTo(run(base).hoMin + 2, 1), 'index error adds arcminutes');
assert.equal(run({ ...base, eye: '0' }).dipMin, 0);

// ---- Geometry: a body on the meridian is due south or north.
const meridian = run({ ...base, gha: '0 30.0', lon: '0 30.0 W', dec: '0', lat: '45 00.0 N', hs: '44 51.1' });
assert.equal(meridian.hcMin, 2700);
assert.equal(meridian.azimuthDeg, 180);
assert.equal(meridian.lhaDeg, 0);
const south = run({ ...base, gha: '30 00.0', lon: '30 00.0 W', dec: '0', lat: '15 00.0 S', hs: '15 00.0' });
assert.equal(south.azimuthDeg, 0);
assert.equal(south.hcMin, 4500);
const horizon = run({ ...base, hs: '0', ie: '0', eye: '0', limb: 'center', gha: '90', dec: '0', lat: '0', lon: '0' });
assert.equal(horizon.hcMin, 0);
assert.equal(horizon.azimuthDeg, 270);
assert.equal(horizon.interceptNm, 0);
const overhead = run({ ...base, hs: '89 30', limb: 'lower', ie: '0', eye: '2', gha: '0', dec: '45 00.0 N', lat: '45 00.0 N', lon: '0' });
assert.equal(overhead.hcMin, 5400);
assert.equal(overhead.azimuthDeg, null);
assert.equal(overhead.zenith, true);
assert.equal(overhead.lopLat, null);
const polar = run({ ...base, lat: '90 00.0 N', lon: '0', gha: '120', dec: '23 00.0 N' });
assert.equal(polar.polar, true);
assert.equal(polar.lopLat, null);
assert.equal(polar.azimuthDeg !== null, true, 'the pole still has an almanac azimuth');

// ---- Invariants over a structured sweep.
for (let lat = -80; lat <= 80; lat += 10) {
  const latText = angleText(lat, 'NS');
  for (let lha = 0; lha < 360; lha += 15) {
    const gha = (lha + 180) % 360;
    const sight = run({ ...base, lat: latText, lon: '180 00.0', gha: String(gha), dec: '10 00.0 N', hs: '30' });
    assert.ok(sight.azimuthDeg >= 0 && sight.azimuthDeg < 360, 'azimuth in range');
    assert.equal(sight.interceptNm, roundTo(sight.hoMin - sight.hcMin, 1), 'intercept is Ho - Hc');
    assert.equal(sight.direction, sight.interceptNm >= 0 ? 'toward' : 'away');
    // Mirror symmetry: LHA and 360 - LHA give the same altitude.
    const mirrorGha = (360 - lha + 180) % 360;
    const mirror = run({ ...base, lat: latText, lon: '180 00.0', gha: String(mirrorGha), dec: '10 00.0 N', hs: '30' });
    assert.ok(Math.abs(sight.hcMin - mirror.hcMin) <= 0.1, 'mirrored hour angles agree');
    assert.ok(Math.abs(((sight.azimuthDeg - (360 - mirror.azimuthDeg)) % 360 + 540) % 360 - 180) <= 0.2,
      'mirrored azimuths are reflections');
  }
}

// ---- Independent reference: vectors and a rotation for the plotted point.
function reference(input) {
  const hs = C.parseAngle(input.hs, { label: 'Sextant altitude', min: 0, max: 90 });
  const ie = C.parseArcminutes(input.ie);
  const eye = C.parseEye(input.eye);
  const gha = C.parseAngle(input.gha, { label: 'GHA', min: 0, max: 360 });
  const dec = C.parseAngle(input.dec, { label: 'Declination', min: -90, max: 90, hemi: 'NS' });
  const lat = C.parseAngle(input.lat, { label: 'Latitude', min: -90, max: 90, hemi: 'NS' });
  const lon = C.parseAngle(input.lon, { label: 'Longitude', min: -180, max: 180, hemi: 'EW' });
  const limb = input.limb;
  const dip = -1.76 * Math.sqrt(eye);
  const apparent = hs + ie / 60 + dip / 60;
  const refraction = apparent > 0
    ? 1.02 / Math.tan((apparent + 10.3 / (apparent + 5.11)) * RAD)
    : 0;
  const semi = limb === 'lower' ? 16 : (limb === 'upper' ? -16 : 0);
  const ho = apparent - refraction / 60 + semi / 60;
  const lha = ((gha + lon) % 360 + 360) % 360;
  const body = [
    Math.cos(dec * RAD) * Math.cos(gha * RAD),
    -Math.cos(dec * RAD) * Math.sin(gha * RAD),
    Math.sin(dec * RAD)
  ];
  const lo = lon * RAD;
  const east = -Math.sin(lo) * body[0] + Math.cos(lo) * body[1];
  const north = -Math.sin(lat * RAD) * Math.cos(lo) * body[0]
    - Math.sin(lat * RAD) * Math.sin(lo) * body[1]
    + Math.cos(lat * RAD) * body[2];
  const upVec = [
    Math.cos(lat * RAD) * Math.cos(lo),
    Math.cos(lat * RAD) * Math.sin(lo),
    Math.sin(lat * RAD)
  ];
  const up = upVec[0] * body[0] + upVec[1] * body[1] + upVec[2] * body[2];
  const altitude = Math.asin(clamp(up)) * DEG;
  const zenith = Math.hypot(east, north) < 1e-11;
  let az = null;
  if (!zenith) az = ((Math.atan2(east, north) * DEG) % 360 + 360) % 360;
  const hoMin = roundTo(ho * 60, 1);
  const hcMin = roundTo(altitude * 60, 1);
  const intercept = roundTo(hoMin - hcMin, 1);
  let azDeg = az === null ? null : roundTo(az, 1);
  if (azDeg === 360) azDeg = 0;
  let lhaDeg = roundTo(lha, 3);
  if (lhaDeg === 360) lhaDeg = 0;
  let lopLat = null;
  let lopLon = null;
  if (az !== null && Math.abs(lat) < 90 - 1e-9) {
    const d = intercept / 60;
    const la = lat * RAD;
    const azr = az * RAD;
    const obs = [Math.cos(la) * Math.cos(lo), Math.cos(la) * Math.sin(lo), Math.sin(la)];
    const unitNorth = [-Math.sin(la) * Math.cos(lo), -Math.sin(la) * Math.sin(lo), Math.cos(la)];
    const unitEast = [-Math.sin(lo), Math.cos(lo), 0];
    const point = [0, 1, 2].map((i) => obs[i] * Math.cos(d * RAD)
      + (Math.cos(azr) * unitNorth[i] + Math.sin(azr) * unitEast[i]) * Math.sin(d * RAD));
    lopLat = roundTo(Math.asin(clamp(point[2])) * DEG, 4);
    lopLon = roundTo(((Math.atan2(point[1], point[0]) * DEG + 540) % 360) - 180, 4);
    if (lopLat === 0) lopLat = 0;
    if (lopLon === 0) lopLon = 0;
  }
  return { hoMin, hcMin, azimuthDeg: azDeg, interceptNm: intercept, lhaDeg, lopLat, lopLon, zenith };
}

// Deterministic pseudo-random cases on a tenth-of-a-minute grid.
let seed = 20261211;
const next = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const pick = (min, max, step) => min + Math.round((max - min) * next() / step) * step;
for (let index = 0; index < 300; index += 1) {
  const input = {
    hs: angleText(pick(5, 85, 0.1)),
    limb: ['lower', 'upper', 'center'][index % 3],
    ie: pick(-5, 5, 0.1).toFixed(1),
    eye: pick(0, 20, 0.1).toFixed(1),
    gha: angleText(pick(0, 359, 0.1)),
    dec: angleText(pick(-23, 23, 0.1), 'NS'),
    lat: angleText(pick(-80, 80, 0.1), 'NS'),
    lon: angleText(pick(-179, 179, 0.1), 'EW')
  };
  const result = run(input);
  const expected = reference(input);
  for (const key of ['hoMin', 'hcMin', 'azimuthDeg', 'interceptNm', 'lhaDeg', 'lopLat', 'lopLon', 'zenith']) {
    assert.equal(result[key], expected[key], 'case ' + index + ' ' + key + ' ' + JSON.stringify(input));
  }
}

// ---- Catalog replay.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');
assert.equal(record.name, 'Sextant Sight Reduction Calculator');
assert.equal(record.category, 'Geography');
assert.equal(record.subcategory, 'Navigation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.sources.length, 3, 'three cited sources');
assert.ok(record.sources.every((item) => /^https:\/\//.test(item.url)), 'absolute sources');
assert.equal(record.testCases.length, 28, '28 catalog cases');
assert.equal(record.testCases.filter((entry) => entry.kind === 'golden').length, 7);
assert.equal(record.testCases.filter((entry) => entry.kind === 'boundary').length, 6);
assert.equal(record.testCases.filter((entry) => entry.kind === 'validation').length, 15);

for (const testCase of record.testCases) {
  const input = Object.assign({}, testCase.input);
  if (testCase.expectedError) {
    assert.equal(failure(input), testCase.expectedError, 'refusal: ' + testCase.name);
    continue;
  }
  const result = run(input);
  for (const key of Object.keys(testCase.expected)) {
    assert.equal(result[key], testCase.expected[key], testCase.name + ' ' + key);
  }
}

// ---- A slug, name or alias belongs to one tool only.
const names = new Map();
for (const tool of catalog.tools) {
  for (const value of [tool.name, ...(tool.aliases || [])]) {
    const key = value.toLowerCase();
    if (!names.has(key)) names.set(key, new Set());
    names.get(key).add(tool.slug);
  }
}
for (const value of [record.name, ...record.aliases]) {
  const owners = names.get(value.toLowerCase());
  assert.equal(owners.size, 1, 'name or alias belongs to one tool: ' + value);
  assert.ok(owners.has(slug), 'name or alias belongs to this tool: ' + value);
}
for (const tag of ['celestial-navigation', 'sextant', 'sight-reduction', 'intercept-method']) {
  assert.ok(record.tags.includes(tag), 'the record carries ' + tag);
  const owners = catalog.tools.filter((tool) => tool.slug !== slug && (tool.tags || []).includes(tag));
  assert.equal(owners.length, 0, tag + ' is unique to this tool');
}
assert.equal(record.description.indexOf('Reduce a sextant sight'), 0, 'description opens with the capability');
assert.ok(record.method.length > 800, 'the method explains the arithmetic');

// ---- Catalog totals and the category this tool joins.
assert.equal(catalog.tools.length, 2907, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2645, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Geography').length, 72, 'Geography count');

// ---- Page contract.
assert.ok(/<h1>Sextant Sight Reduction Calculator<\/h1>/.test(html), 'heading');
assert.ok(/<form id="sight-form" novalidate>/.test(html), 'form');
for (const id of ['hs', 'limb', 'ie', 'eye', 'gha', 'dec', 'lat', 'lon',
  'angle-hint', 'err', 'run', 'status', 'out', 'headline', 'stats', 'notes', 'method']) {
  assert.ok(html.includes('id="' + id + '"'), 'control or output: ' + id);
}
for (const label of ['Sextant altitude Hs', 'Limb sighted', 'Index error', 'Height of eye',
  'GHA', 'Declination', 'DR latitude', 'DR longitude']) {
  assert.ok(html.includes('>' + label), 'label: ' + label);
}
assert.ok(/<option value="lower" selected>/.test(html), 'lower limb is the default');
assert.ok(/<select id="limb">/.test(html), 'limb selector');
assert.ok(html.includes('aria-describedby="angle-hint"'), 'angle hint is described');
assert.ok(/role="alert" aria-live="polite"/.test(html), 'the error line is announced');
assert.ok(/aria-live="polite" aria-atomic="true"/.test(html), 'the result panel is announced');
assert.ok(/@media \(max-width:640px\)/.test(html), 'mobile layout query');
assert.ok(/<script src="\/assets\/app.js"><\/script>/.test(html), 'shared shell script');
assert.ok(!/https?:\/\//.test(html.replace(/<script[\s\S]*?<\/script>/g, '')), 'no external URLs in the page');
assert.ok(/Sextant Sight Reduction Calculator &mdash; Virtual Tools/.test(html), 'title');
assert.equal((html.match(/<h1>/g) || []).length, 1, 'one heading');
assert.ok(html.includes('1.76'), 'the dip coefficient is stated');
assert.ok(html.includes('16.0'), 'the semidiameter is stated');
assert.ok(html.includes('sin Hc'), 'the altitude formula is stated');
assert.ok(!/localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(html), 'no storage or network calls');
