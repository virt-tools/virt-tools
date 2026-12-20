/* Vertical declining sundial designer: the style height, the substyle and every
   hour line checked against a plane-intersection model of the polar style and
   the Sun, the equinox window by bisection, parse refusals, the catalog replay
   and the page contract. The oracle shares no page code. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'vertical-declining-sundial-designer';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* vdial-core:start */';
const endMarker = '/* vdial-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = VDialCore;', sandbox);
const C = sandbox.module.exports;

const D = Math.PI / 180;
const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (lat, dec, base) => plain(C.calculate(lat, dec, base));
const failure = (...args) => {
  try { run(...args); } catch (error) { return error.message; }
  return null;
};
const close = (actual, expected, tolerance, label) => {
  assert.ok(Math.abs(actual - expected) <= tolerance, label + ': ' + actual + ' vs ' + expected);
};
const fold = (angle) => {
  let value = angle;
  while (value > 90) value -= 180;
  while (value <= -90) value += 180;
  return value;
};

// ---- Independent oracle. The style is the polar axis, the wall normal is the
// declination away from the equator-facing direction, and the shadow line is
// where the plane through the style and the Sun cuts the wall: no asin/atan2
// closed form from the page appears here.
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0]
];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function wallFrame(lat, dec) {
  const sign = lat >= 0 ? 1 : -1;
  const normal = [-Math.sin(dec * D), -sign * Math.cos(dec * D), 0];
  const style = [0, sign * Math.cos(lat * D), sign * Math.sin(lat * D)];
  const up = [0, 0, 1];
  const right = cross(up, normal);
  return { sign, normal, style, up, right };
}
function oracleStyle(lat, dec) {
  const { sign, normal, style, right, up } = wallFrame(lat, dec);
  const pn = dot(style, normal);
  const q = [style[0] - pn * normal[0], style[1] - pn * normal[1], style[2] - pn * normal[2]];
  return {
    height: Math.asin(Math.abs(pn)) / D,
    substyle: sign * Math.atan2(-dot(q, right), dot(q, up)) / D
  };
}
function oracleSun(lat, hour, declinationSun) {
  const phi = lat * D;
  const delta = declinationSun * D;
  const h = 15 * (hour - 12) * D;
  return [
    -Math.cos(delta) * Math.sin(h),
    Math.cos(phi) * Math.sin(delta) - Math.sin(phi) * Math.cos(delta) * Math.cos(h),
    Math.sin(phi) * Math.sin(delta) + Math.cos(phi) * Math.cos(delta) * Math.cos(h)
  ];
}
function oracleFace(lat, dec, hour, declinationSun) {
  const sun = oracleSun(lat, hour, declinationSun);
  const facing = dot(sun, wallFrame(lat, dec).normal);
  return { sun, facing, up: sun[2] > Math.sin(D) };
}
function oracleLine(lat, dec, hour) {
  const { normal, style, right, up } = wallFrame(lat, dec);
  const sun = oracleSun(lat, hour, 0);
  const line = cross(cross(style, sun), normal);
  const oriented = dot(line, up) > 0 ? line.map((value) => -value) : line;
  const angle = Math.atan2(dot(oriented, right), -dot(oriented, up)) / D;
  const { sign } = wallFrame(lat, dec);
  return fold(sign * angle);
}
function oracleEverLit(lat, dec, hour) {
  for (let step = 0; step <= 468; step += 1) {
    const face = oracleFace(lat, dec, hour, -23.44 + step * 0.1);
    if (face.up && face.facing > 0) return true;
  }
  return false;
}
function oracleWindowStart(lat, dec) {
  const sign = lat >= 0 ? 1 : -1;
  const f = (h) => Math.sin(dec * D) * Math.sin(h * D)
    + sign * Math.cos(dec * D) * Math.sin(lat * D) * Math.cos(h * D);
  let lo = -180;
  let hi = 0;
  for (let step = 0; step < 200; step += 1) {
    const mid = (lo + hi) / 2;
    if (f(mid) > 0) hi = mid; else lo = mid;
  }
  return 12 + (lo + hi) / 2 / 15;
}

// ---- Published closed forms, re-derived here rather than read from the page:
// sin SH = cos d cos phi, tan SD = sin d / tan phi and
// tan X = cos phi tan h / (cos d + sin d sin phi tan h).
const published = (lat, dec, hour) => {
  const phi = Math.abs(lat) * D;
  const d = dec * D;
  const h = 15 * (hour - 12) * D;
  return {
    height: Math.asin(Math.cos(d) * Math.cos(phi)) / D,
    substyle: Math.atan2(Math.sin(d), Math.tan(phi)) / D,
    line: fold(Math.atan2(Math.cos(phi) * Math.sin(h),
      Math.cos(d) * Math.cos(h) + Math.sin(d) * Math.sin(phi) * Math.sin(h)) / D)
  };
};

// ---- Anchors: London's direct south dial, the published 44.23 N / 42.2 W
// figure, and the co-latitude identity.
close(C.styleHeight(51.5, 0), 38.5, 1e-12, 'a direct south dial stands at the co-latitude');
close(C.styleHeight(44.23, 42.2), 32.0608879196, 1e-9, 'Sabanski style height');
close(C.styleHeight(51.5, 40), 28.4814, 5e-5, 'London 40 west style height');
close(C.substyleAngle(44.23, 42.2), 34.6065372688, 1e-9, 'Sabanski substyle');
close(C.substyleAngle(51.5, 40), 27.0805, 5e-5, 'London 40 west substyle');
close(C.substyleAngle(51.5, 0), 0, 1e-12, 'a direct dial has no substyle offset');
close(C.lineAngle(51.5, 0, 15), 31.9029, 5e-5, 'the direct dial 3 pm line');
close(C.lineAngle(51.5, 0, 9), -31.9029, 5e-5, 'the direct dial 9 am line');
close(C.lineAngle(44.23, 42.2, 15), 30.6468, 5e-5, 'Sabanski 3 pm line');

// ---- The shipped example: London, 51.5 north, a wall 35 degrees west of south.
const base = run('51.5', '35', '150');
assert.equal(base.headline, '12 hour lines on a 30.7\u00b0 style', 'headline');
assert.equal(base.count, 12, 'twelve usable hour lines');
assert.equal(base.litAtEquinox, 10, 'ten lines lit at the equinox');
assert.equal(base.wallSide, '35\u00b0 west of south', 'the wall is 35 degrees west of south');
assert.equal(base.latitudeText, '51.5\u00b0 north', 'latitude text');
assert.equal(base.styleHeightText, '30.7\u00b0', 'style height text');
assert.equal(base.substyleText, '24.5\u00b0 after noon', 'substyle text');
assert.equal(base.styleLengthText, '174.4 mm', 'style length text');
assert.equal(base.apexText, '88.9 mm', 'apex text');
assert.equal(base.equinoxText, '08:47\u201318:00', 'equinox window text');
assert.equal(base.warnings.length, 0, 'the shipped example warns about nothing');
assert.match(base.summary, /^At 51\.5\u00b0 north a wall facing 35\u00b0 west of south takes a style 30\.7\u00b0/,
  'summary opens with the site and the style');
assert.match(base.summary, /substyle 24\.5\u00b0 after noon/, 'summary quotes the substyle');
assert.match(base.summary, /lit from 08:47 to 18:00/, 'summary quotes the equinox window');
assert.equal(base.lines[0].hourText, '08:00', 'the first listed line is 8 am');
assert.equal(base.lines[0].litText, 'no', 'the 8 am line is in the wall shadow at the equinox');
assert.equal(base.lines[1].angleText, '59.3\u00b0 before noon', 'the 9 am line');
assert.equal(base.lines[4].angleText, 'on the noon line', 'the noon line');
assert.equal(base.lines[7].hourText, '15:00', 'the 3 pm row');
assert.equal(base.lines[7].angleText, '26.1\u00b0 after noon', 'the 3 pm line');
assert.equal(base.lines[7].fromSubstyleText, '1.6\u00b0', 'the 3 pm line against the substyle');
assert.equal(base.lines[11].hourText, '19:00', 'the last listed line is 7 pm');
close(base.styleHeight, 30.6594427544, 1e-9, 'style height');
close(base.substyle, 24.5245250709, 1e-9, 'substyle');
close(base.styleLength, 174.37532555, 1e-7, 'style length');
close(base.apex, 88.91993119, 1e-7, 'apex height');
close(base.equinoxStart, 8.7879549, 1e-4, 'window start');
close(base.equinoxEnd, 18, 1e-12, 'window end is sunset');

// A west-declining wall keeps the sun later and loses it earlier than a direct
// south wall; an east-declining wall is the mirror image.
const direct = run('51.5', '0', '150');
const east = run('51.5', '-35', '150');
assert.ok(base.equinoxStart > direct.equinoxStart, 'a west wall loses the morning sun');
assert.ok(east.equinoxEnd < direct.equinoxEnd, 'an east wall loses the afternoon sun');
close(direct.equinoxStart, 6, 1e-12, 'a direct dial starts at sunrise');
close(direct.equinoxEnd, 18, 1e-12, 'a direct dial ends at sunset');
close(east.equinoxStart, 6, 1e-12, 'an east dial starts at sunrise');
close(base.substyle, -east.substyle, 1e-9, 'east and west substyles mirror');
close(base.styleHeight, east.styleHeight, 1e-9, 'the declination magnitude sets the style height');
assert.equal(east.substyleText, '24.5\u00b0 before noon', 'an east wall puts the substyle before noon');
assert.match(east.summary, /wall facing 35\u00b0 east of south/, 'the east wall is named');
assert.equal(direct.substyleText, 'on the noon line', 'the direct dial substyle is the noon line');
assert.equal(direct.headline, '11 hour lines on a 38.5\u00b0 style', 'direct dial headline');

// ---- The southern hemisphere mirrors the numbers and names the other wall.
const south = run('-33.87', '30', '150');
const north = run('33.87', '30', '150');
assert.equal(south.wallSide, '30\u00b0 west of north', 'a southern wall faces north');
assert.equal(south.latitudeText, '33.9\u00b0 south', 'southern latitude text');
assert.match(south.summary, /^At 33\.9\u00b0 south a wall facing 30\u00b0 west of north/, 'southern summary');
close(south.styleHeight, north.styleHeight, 1e-12, 'the mirrored dial keeps the style height');
close(south.substyle, north.substyle, 1e-12, 'the mirrored dial keeps the substyle');
for (let index = 0; index < south.lines.length; index += 1) {
  close(south.lines[index].angle, north.lines[index].angle, 1e-12, 'mirrored line ' + south.lines[index].hourText);
}
assert.equal(south.sign, -1, 'the drawing flips towards the afternoon side in the south');
assert.equal(north.sign, 1, 'the drawing uses the right side in the north');

// ---- A direct dial's hour lines mirror about noon and grow apart outwards.
for (let hour = 7; hour <= 11; hour += 1) {
  close(basic(hour), -basic(24 - hour), 1e-9, hour + ' and ' + (24 - hour) + ' mirror');
}
function basic(hour) { return C.lineAngle(51.5, 0, hour); }
for (let hour = 13; hour <= 17; hour += 1) {
  assert.ok(Math.abs(C.lineAngle(51.5, 0, hour) - C.lineAngle(51.5, 0, hour - 1))
    > Math.abs(C.lineAngle(51.5, 0, hour - 1) - C.lineAngle(51.5, 0, hour - 2)) - 1e-9,
    'the direct dial lines widen away from noon at ' + hour);
}

// ---- The gnomon triangle: the style leans SH off the face over a base.
for (const dec of [-75, -35, 0, 22, 60]) {
  const dial = run('51.5', String(dec), '120');
  close(dial.styleLength, dial.base / Math.cos(dial.styleHeight * D), 1e-9, 'style length at ' + dec);
  close(dial.apex, dial.base * Math.tan(dial.styleHeight * D), 1e-9, 'apex at ' + dec);
  assert.ok(dial.styleLength >= dial.base - 1e-9, 'the style is never shorter than its base');
}

// ---- Every angle in a sweep matches the plane model and the published form,
// and the flags follow the window the page reports.
let checked = 0;
let dials = 0;
let flagged = 0;
for (const lat of [-66.5, -45, -30, -10, 5, 10, 23.5, 35, 51.5, 60, 66.5]) {
  for (const dec of [-80, -60, -35, -10, 0, 10, 35, 60, 80]) {
    const dial = run(String(lat), String(dec), '150');
    const style = oracleStyle(lat, dec);
    close(dial.styleHeight, style.height, 1e-9, lat + '/' + dec + ' style height');
    close(dial.substyle, style.substyle, 1e-9, lat + '/' + dec + ' substyle');
    close(dial.styleHeight, published(lat, dec, 12).height, 1e-9, lat + '/' + dec + ' published height');
    close(dial.substyle, published(lat, dec, 12).substyle, 1e-9, lat + '/' + dec + ' published substyle');
    close(dial.equinoxStart, Math.max(6, oracleWindowStart(lat, dec)), 1e-6, lat + '/' + dec + ' window start');
    close(dial.equinoxEnd, Math.min(18, oracleWindowStart(lat, dec) + 12), 1e-6, lat + '/' + dec + ' window end');
    let expectedCount = 0;
    let expectedLit = 0;
    for (let hour = 4; hour <= 20; hour += 1) {
      if (!oracleEverLit(lat, dec, hour)) continue;
      expectedCount += 1;
      if (hour >= dial.equinoxStart - 1e-9 && hour <= dial.equinoxEnd + 1e-9) expectedLit += 1;
    }
    assert.equal(dial.count, expectedCount, lat + '/' + dec + ' usable hour count');
    assert.equal(dial.litAtEquinox, expectedLit, lat + '/' + dec + ' equinox count');
    for (const item of dial.lines) {
      close(item.angle, oracleLine(lat, dec, item.hour), 1e-9, lat + '/' + dec + ' ' + item.hourText + ' line');
      close(item.angle, published(lat, dec, item.hour).line, 1e-9, lat + '/' + dec + ' ' + item.hourText + ' published');
      close(item.fromSubstyle, fold(item.angle - dial.substyle), 1e-9, lat + '/' + dec + ' ' + item.hourText + ' from substyle');
      const inWindow = item.hour >= dial.equinoxStart - 1e-9 && item.hour <= dial.equinoxEnd + 1e-9;
      assert.equal(item.lit, inWindow, lat + '/' + dec + ' ' + item.hourText + ' equinox flag');
      checked += 1;
      flagged += item.lit ? 1 : 0;
    }
    assert.equal(dial.count, dial.lines.length, lat + '/' + dec + ' count matches rows');
    dials += 1;
  }
}
assert.ok(dials >= 90 && checked > 800 && flagged > 300, 'the sweep covered the dials');
// A noon line always falls on the dial and points straight down the page.
for (const lat of [-60, -20, 8, 40, 65]) {
  for (const dec of [-70, -25, 0, 25, 70]) {
    const dial = run(String(lat), String(dec), '150');
    const noon = dial.lines.find((item) => item.hour === 12);
    assert.ok(noon, 'the noon line is always listed at ' + lat + '/' + dec);
    close(noon.angle, 0, 1e-12, 'the noon line has no angle at ' + lat + '/' + dec);
  }
}

// ---- The gnomon dimensions scale with the base, not with the angles.
const small = run('51.5', '35', '10');
const large = run('51.5', '35', '2000');
close(large.styleLength / small.styleLength, 200, 1e-9, 'style length scales with the base');
close(large.apex / small.apex, 200, 1e-9, 'apex scales with the base');
assert.equal(small.styleHeightText, large.styleHeightText, 'the angles do not depend on the base');

// ---- Warnings: near the equator, a flat style and a nearly square one.
const equatorish = run('10', '60', '150');
assert.equal(equatorish.warnings.length, 1, 'the low-latitude warning fires');
assert.match(equatorish.warnings[0], /^At 10\u00b0 from the equator a vertical dial is close to an equatorial one/,
  'the low-latitude warning names the latitude');
assert.match(equatorish.warnings[0], /substyle lies 78\.5\u00b0/, 'the warning quotes the substyle');
const flat = run('51.5', '75', '150');
assert.ok(flat.warnings.some((text) => /^The style lies only 9\.3\u00b0 above the face/.test(text)),
  'the flat-style warning fires');
const square = run('6', '0', '150');
assert.equal(square.styleHeightText, '84\u00b0', 'the equatorial style stands at 84 degrees');
assert.ok(square.warnings.some((text) => /almost square to the wall/.test(text)),
  'the nearly square warning fires');
assert.ok(square.warnings.some((text) => /close to an equatorial one/.test(text)),
  'the low-latitude warning fires with it');

// ---- Parse contract and refusal messages.
assert.equal(C.parseLatitude(' 51.5 '), 51.5);
assert.equal(C.parseLatitude('-33.9'), -33.9);
assert.equal(C.parseDeclination('35'), 35);
assert.equal(C.parseDeclination('-80'), -80);
assert.equal(C.parseBase('150'), 150);
assert.equal(C.fixed1(30.6594), '30.7');
assert.equal(C.formatDegrees(-0.04), '0\u00b0');
assert.equal(C.formatMm(174.375), '174.4 mm');
assert.equal(C.formatClock(8.7789), '08:47');
assert.equal(C.formatClock(18), '18:00');
assert.equal(C.formatClock(0.5), '00:30');
assert.equal(C.formatAngle(0), 'on the noon line');
assert.equal(C.formatAngle(-24.52), '24.5\u00b0 before noon');
assert.equal(C.fold(100), -80);
assert.equal(C.fold(-100), 80);
assert.equal(C.fold(90), 90);
assert.equal(failure('', '35', '150'), 'Enter the latitude.');
assert.equal(failure('51,5', '35', '150'),
  'Enter the latitude as a number of degrees, without units.');
assert.equal(failure('3', '35', '150'),
  'A vertical dial needs a latitude between 5\u00b0 and 66.5\u00b0 from the equator: nearer the equator the style stands almost square to the wall and the substyle swings to the horizontal, which is an equatorial dial.');
assert.equal(failure('70', '35', '150'),
  'A vertical dial needs a latitude between 5\u00b0 and 66.5\u00b0 from the equator: nearer the equator the style stands almost square to the wall and the substyle swings to the horizontal, which is an equatorial dial.');
assert.equal(failure('51.5', '', '150'), 'Enter the wall declination.');
assert.equal(failure('51.5', '35w', '150'),
  'Enter the wall declination as a number of degrees, without units.');
assert.equal(failure('51.5', '85', '150'),
  'The wall declination must be between -80 and 80 degrees: at 90 degrees the wall faces due east or west and the polar style lies flat on it.');
assert.equal(failure('51.5', '35', ''), 'Enter the substyle base.');
assert.equal(failure('51.5', '35', '150mm'), 'Enter the substyle base as a number, in mm.');
assert.equal(failure('51.5', '35', '5'), 'The substyle base must be between 10 and 2000 mm.');
assert.equal(failure('51.5', '35', '2500'), 'The substyle base must be between 10 and 2000 mm.');

// ---- Catalog record and replay.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(record.category, 'Time');
assert.equal(record.subcategory, 'Generation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.ok(record.description.length > 80, 'description is descriptive');
assert.ok(record.method.includes('\u03c6'), 'method names the latitude');
assert.ok(record.method.includes('cos d'), 'method states the declination term');
assert.ok(record.method.includes('browser'), 'method documents local execution');
assert.equal(record.sources.length, 2, 'two cited references');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'every source has an https URL');
  assert.ok(source.title.length > 60, 'the source title names the reference');
}
assert.match(record.sources[0].url, /mysundial\.ca\/tsp\/vertical_declining_sundial/, 'the first source is the Sundial Primer page');
assert.match(record.sources[1].url, /Schema_for_vertical_declining_dials/, 'the second source is Waugh\'s schema');
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(record.testCases.length, 24, 'catalog case count');
assert.equal(kinds('golden'), 7, 'seven golden cases');
assert.equal(kinds('boundary'), 6, 'six boundary cases');
assert.equal(kinds('validation'), 11, 'eleven validation cases');

let replayed = 0;
for (const testCase of record.testCases) {
  const input = testCase.input;
  const args = [input.latitude, input.declination, input.base];
  if (testCase.kind === 'validation') {
    assert.equal(failure(...args), testCase.expectedError, testCase.name);
    continue;
  }
  const actual = run(...args);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (typeof expected === 'string') {
      assert.equal(actual[key], expected, testCase.name + ' ' + key);
      continue;
    }
    const exact = ['count', 'litAtEquinox'].includes(key);
    const tolerance = exact ? 0 : 1e-8 * Math.max(1, Math.abs(expected));
    close(actual[key], expected, tolerance, testCase.name + ' ' + key);
    replayed += 1;
  }
  assert.equal(actual.headline, actual.count + (actual.count === 1 ? ' hour line' : ' hour lines')
    + ' on a ' + actual.styleHeightText + ' style', testCase.name + ' headline');
  assert.equal(actual.lines.length, actual.count, testCase.name + ' rows');
}
assert.ok(replayed > 50, 'the replay checked the numeric fields');

// ---- Keys and totals.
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
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
for (const tag of ['time', 'sundial', 'gnomon', 'vertical-dial', 'generation']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
assert.equal(catalog.tools.length, 3111, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2849, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Time').length, 81, 'Time records');

// ---- Page contract: shared assets, labelled controls, no storage or network.
assert.ok(/<html lang="en">/.test(html), 'the page declares its language');
assert.ok(/name="viewport"/.test(html), 'the page is mobile-sized');
assert.ok(/\/assets\/style\.css/.test(html), 'the shared stylesheet is used');
assert.ok(/\/assets\/app\.js/.test(html), 'the shared header script is used');
assert.ok(/name="vt:guidance"/.test(html), 'the page carries its own guidance note');
assert.equal((html.match(/<h1/g) || []).length, 1, 'one page heading');
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 8, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
for (const field of ['latitude', 'declination', 'base']) {
  assert.ok(new RegExp('<label for="' + field + '">').test(html), 'the ' + field + ' field has a label');
}
assert.ok(/value="51\.5"/.test(html) && /value="35"/.test(html) && /value="150"/.test(html),
  'defaults are in the markup');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/<caption>/.test(html) && /<th scope="col">/.test(html), 'the table is described');
assert.ok(/<th scope="row">/.test(html) || /scope = "row"|\.scope = "row"/.test(html), 'the rows are headed');
assert.ok(/role="img"/.test(html), 'the dial plan is described as an image');
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|https?:\/\//.test(html.replace(/http:\/\/www\.w3\.org\/2000\/svg/g, '')),
  'no network, storage or external URL');
assert.ok(!/<script[^>]+src="(?!\/assets\/)/.test(html), 'scripts are local');
assert.ok(!/on(click|input|change|submit)=/.test(html), 'no inline event handlers');
assert.ok(!/innerHTML|outerHTML|document\.write|eval\(|new Function/.test(html), 'no HTML sinks or eval');

console.log('vertical declining sundial: ' + replayed + ' catalog fields, ' + checked
  + ' swept lines across ' + dials + ' dials, ' + flagged + ' lit at the equinox');
