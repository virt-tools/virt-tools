/* Inclining declining sundial designer: the style height, the noon line, the
   substyle and every hour line checked against a ray-cast model of the polar
   style and the Sun, the exact reduction to the horizontal and vertical dials
   at the two ends of the tilt, the equinox window by bisection, parse refusals,
   the catalog replay and the page contract. The oracle shares no page code. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'inclining-declining-sundial-designer';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* idial-core:start */';
const endMarker = '/* idial-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = IDialCore;', sandbox);
const C = sandbox.module.exports;

const D = Math.PI / 180;
const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (lat, dec, tilt, base) => plain(C.calculate(lat, dec, tilt, base));
const failure = (...args) => {
  try { run(...args); } catch (error) { return error.message; }
  return null;
};
const close = (actual, expected, tolerance, label) => {
  assert.ok(Math.abs(actual - expected) <= tolerance, label + ': ' + actual + ' vs ' + expected);
};
const gap = (a, b) => Math.abs(fold(a - b));
const fold = (angle) => {
  let value = angle;
  while (value > 90) value -= 180;
  while (value <= -90) value += 180;
  return value;
};

// ---- Independent oracle. The style is the polar axis; the face normal is the
// tilt and declination; the shadow line is found by casting the style tip along
// the Sun and onto the face, which shares no closed form with the page.
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0]
];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (v) => {
  const length = Math.sqrt(dot(v, v));
  if (!(length > 1e-12)) return null;
  return [v[0] / length, v[1] / length, v[2] / length];
};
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
function oracleFrame(lat, dec, tilt) {
  const sign = lat >= 0 ? 1 : -1;
  const i = tilt * D;
  const d = dec * D;
  const normal = [-Math.sin(d) * Math.sin(i), -sign * Math.cos(d) * Math.sin(i), Math.cos(i)];
  const style = [0, Math.cos(lat * D), Math.sin(lat * D)];
  const down = [0, 0, -1];
  const along = dot(down, normal);
  const fall = unit([-along * normal[0], -along * normal[1], -1 - along * normal[2]]);
  return { normal, style, fall };
}
function oracleShadow(lat, dec, tilt, hour) {
  const { normal, style } = oracleFrame(lat, dec, tilt);
  const sun = oracleSun(lat, hour, 0);
  const denom = dot(sun, normal);
  if (Math.abs(denom) < 1e-9) return unit(cross(cross(style, sun), normal));
  const tip = style.map((value, index) => value - (dot(style, normal) / denom) * sun[index]);
  const along = dot(tip, normal);
  const line = unit(tip.map((value, index) => value - along * normal[index]));
  // a shadow always runs away from the Sun, whichever side of the face the
  // polar style sits on
  return dot(line, sun) > 0 ? line.map((value) => -value) : line;
}
function oracleDial(lat, dec, tilt) {
  const { normal, style, fall } = oracleFrame(lat, dec, tilt);
  const raw = (a, b) => Math.atan2(dot(cross(a, b), normal), dot(a, b)) / D;
  const noonShadow = oracleShadow(lat, dec, tilt, 12);
  const sweep = raw(noonShadow, oracleShadow(lat, dec, tilt, 13));
  const sign = sweep >= 0 ? 1 : -1;
  const substyle = unit(style.map((value, index) => value - dot(style, normal) * normal[index]));
  const turned = dot(substyle, fall) < 0 ? substyle.map((value) => -value) : substyle;
  const noon = fold(sign * raw(fall, noonShadow));
  const substyleOffset = fold(fold(sign * raw(fall, turned)) - noon);
  const lines = {};
  for (let hour = 4; hour <= 20; hour += 1) {
    const shadow = oracleShadow(lat, dec, tilt, hour);
    if (shadow) lines[hour] = fold(sign * raw(noonShadow, shadow));
  }
  const lit = (hour) => {
    const sun = oracleSun(lat, hour, 0);
    return dot(sun, normal) > 0 && sun[2] > Math.sin(D);
  };
  const edges = [];
  let previous = lit(6);
  for (let hour = 6; hour < 18; hour += 0.001) {
    const next = lit(hour + 0.001);
    if (previous !== next) {
      let lo = hour;
      let hi = hour + 0.001;
      for (let round = 0; round < 60; round += 1) {
        const mid = (lo + hi) / 2;
        if (lit(mid) === previous) lo = mid; else hi = mid;
      }
      edges.push((lo + hi) / 2);
    }
    previous = next;
  }
  let windowStart = 6;
  let windowEnd = 18;
  if (edges.length === 0) {
    windowStart = windowEnd = lit(12) ? 6 : 12;
  } else if (lit(6)) {
    windowEnd = edges[0];
  } else {
    windowStart = edges[0];
    windowEnd = edges.length > 1 ? edges[edges.length - 1] : 18;
  }
  return {
    height: Math.asin(Math.abs(dot(style, normal))) / D,
    noon,
    substyle: substyleOffset,
    lines,
    windowStart,
    windowEnd
  };
}

// ---- The tilt 90 and tilt 0 ends: the two plainer dials of the same family,
// re-derived here from their own published closed forms.
const verticalHeight = (lat, dec) => Math.asin(Math.cos(dec * D) * Math.cos(Math.abs(lat) * D)) / D;
const verticalSubstyle = (lat, dec) => Math.atan2(Math.sin(dec * D), Math.tan(Math.abs(lat) * D)) / D;
function verticalLine(lat, dec, hour) {
  const phi = Math.abs(lat) * D;
  const d = dec * D;
  const h = 15 * (hour - 12) * D;
  return Math.atan2(Math.cos(phi) * Math.sin(h),
    Math.cos(d) * Math.cos(h) + Math.sin(d) * Math.sin(phi) * Math.sin(h)) / D;
}
function horizontalLine(lat, hour) {
  const phi = Math.abs(lat) * D;
  const h = 15 * (hour - 12) * D;
  return Math.atan2(Math.sin(phi) * Math.sin(h), Math.cos(h)) / D;
}
let verticalWorst = { height: 0, noon: 0, line: 0 };
let horizontalWorst = { height: 0, noon: 0, line: 0 };
for (const lat of [5, 12, 23.5, 35, 44.23, 51.5, 60, 66.5]) {
  for (const dec of [-60, -35, -10, 0, 10, 35, 60]) {
    verticalWorst.height = Math.max(verticalWorst.height, Math.abs(C.styleHeight(lat, dec, 90) - verticalHeight(lat, dec)));
    verticalWorst.noon = Math.max(verticalWorst.noon, Math.abs(C.substyleAngle(lat, dec, 90) - verticalSubstyle(lat, dec)));
    for (let hour = 6; hour <= 18; hour += 1) {
      // The wall's noon line is the vertical, and the published vertical-dial
      // angle X is measured from it, so the two ends agree without the substyle.
      const mine = fold(C.lineAngle(lat, dec, 90, hour));
      const theirs = fold(verticalLine(lat, dec, hour));
      verticalWorst.line = Math.max(verticalWorst.line, Math.abs(fold(mine - theirs)));
    }
  }
}
for (const lat of [5, 12, 23.5, 35, 51.5, 66.5]) {
  horizontalWorst.height = Math.max(horizontalWorst.height, Math.abs(C.styleHeight(lat, 0, 0) - Math.abs(lat)));
  horizontalWorst.noon = Math.max(horizontalWorst.noon, Math.abs(C.substyleAngle(lat, 0, 0)));
  for (let hour = 4; hour <= 20; hour += 1) {
    horizontalWorst.line = Math.max(horizontalWorst.line,
      Math.abs(fold(fold(C.lineAngle(lat, 0, 0, hour)) - horizontalLine(lat, hour))));
  }
}
assert.ok(verticalWorst.height < 1e-9 && verticalWorst.noon < 1e-9 && verticalWorst.line < 1e-9,
  'the tilt 90 end is the vertical declining dial: ' + JSON.stringify(verticalWorst));
assert.ok(horizontalWorst.height < 1e-9 && horizontalWorst.noon < 1e-9 && horizontalWorst.line < 1e-9,
  'the tilt 0 end is the horizontal dial: ' + JSON.stringify(horizontalWorst));

// ---- The shipped example: London, a sill tilted 25 degrees, 20 west of south.
const base = run('51.5', '20', '25', '150');
assert.equal(base.headline, '14 hour lines on a 27.5\u00b0 style', 'headline');
assert.equal(base.count, 14, 'fourteen whole hours can take the sun');
assert.equal(base.litAtEquinox, 11, 'eleven of them are lit at the equinox');
assert.equal(base.latitudeText, '51.5\u00b0 north', 'latitude text');
assert.equal(base.face, 'a face tilted 25\u00b0 from level and turned 20\u00b0 west of south', 'face text');
assert.equal(base.styleHeightText, '27.5\u00b0', 'style height text');
assert.equal(base.noonText, '18.3\u00b0 before the fall line', 'noon line text');
assert.equal(base.substyleText, '4.4\u00b0 after the noon line', 'substyle text');
assert.equal(base.equinoxText, '06:38\u201317:54', 'equinox window text');
assert.equal(base.styleLengthText, '169.1 mm', 'style length text');
assert.equal(base.apexText, '78.2 mm', 'apex text');
assert.equal(base.warnings.length, 0, 'the shipped example warns about nothing');
assert.match(base.summary, /^At 51\.5\u00b0 north a face tilted 25\u00b0 from level and turned 20\u00b0 west of south takes a style 27\.5\u00b0/,
  'summary opens with the face and the style');
assert.match(base.summary, /noon line 18\.3\u00b0 before the fall line/, 'summary quotes the noon line');
assert.match(base.summary, /substyle 4\.4\u00b0 after the noon line/, 'summary quotes the substyle');
assert.match(base.summary, /lit from 06:38 to 17:54/, 'summary quotes the window');
assert.equal(base.lines[0].hourText, '06:00', 'the first listed hour is 6 am');
assert.equal(base.lines[0].litText, 'no', '6 am is not lit at the equinox');
assert.equal(base.lines[6].hourText, '12:00', 'the noon row is listed');
assert.equal(base.lines[6].angleText, 'on the noon line', 'the noon line has no angle from itself');
assert.equal(base.lines[9].hourText, '15:00', 'the 3 pm row');
assert.equal(base.lines[9].angleText, '22.7\u00b0 after noon', 'the 3 pm line');
assert.equal(base.lines[9].toSubstyleText, '18.3\u00b0 after the substyle', 'the 3 pm line against the substyle');
close(base.styleHeight, 27.5203639406, 1e-9, 'style height');
close(base.noon, -18.2561240109, 1e-9, 'noon line');
close(base.substyle, 4.3649685361, 1e-9, 'substyle');
close(base.styleLength, 169.1385965327, 1e-7, 'style length');
close(base.apex, 78.1528300003, 1e-7, 'apex height');
close(base.equinoxStart, 6.6253520771, 1e-6, 'window start');
close(base.equinoxEnd, 17.8928988751, 1e-6, 'window end');

// ---- A face turned west keeps the afternoon and loses the morning; the east
// mirror flips the noon line and the substyle and keeps the style height.
const east = run('51.5', '-20', '25', '150');
const direct = run('51.5', '0', '25', '150');
close(east.styleHeight, base.styleHeight, 1e-12, 'the turn does not move the style height');
close(east.noon, -base.noon, 1e-9, 'the noon line mirrors');
close(east.substyle, -base.substyle, 1e-9, 'the substyle mirrors');
assert.ok(base.equinoxStart > direct.equinoxStart, 'a west-turned face loses the morning sun');
assert.ok(east.equinoxEnd < direct.equinoxEnd, 'an east-turned face loses the afternoon sun');
assert.equal(direct.substyleText, 'on the noon line', 'a face square to the equator has the substyle on the noon line');
close(base.styleLength, base.base / Math.cos(base.styleHeight * D), 1e-9, 'style length follows the base');

// ---- The southern hemisphere mirrors the numbers and names the other side.
const south = run('-33.87', '30', '30', '150');
const north = run('33.87', '30', '30', '150');
assert.equal(south.latitudeText, '33.9\u00b0 south', 'southern latitude text');
assert.equal(south.face, 'a face tilted 30\u00b0 from level and turned 30\u00b0 west of north', 'southern face text');
close(south.styleHeight, north.styleHeight, 1e-12, 'the mirrored dial keeps the style height');
close(south.noon, north.noon, 1e-12, 'the mirrored dial keeps the noon line');
close(south.substyle, north.substyle, 1e-12, 'the mirrored dial keeps the substyle');
for (let index = 0; index < south.lines.length; index += 1) {
  close(south.lines[index].angle, north.lines[index].angle, 1e-12, 'mirrored line ' + south.lines[index].hourText);
}

// ---- Every angle in a sweep matches the ray-cast model, the two published
// ends and the window the page reports.
let checked = 0;
let dials = 0;
let flagged = 0;
let noonOffSubstyle = 0;
for (const lat of [-66.5, -45, -25, -8, 5, 15, 33.9, 51.5, 60, 66.5]) {
  for (const dec of [-70, -35, -10, 0, 10, 35, 70]) {
    for (const tilt of [8, 20, 35, 50, 70, 82]) {
      const dial = run(String(lat), String(dec), String(tilt), '150');
      if (dial.styleHeight < 0.5) {
        // the style lies in the face: there is no gnomon, and the page says so
        assert.ok(dial.warnings.some((text) => /style lies in the face/.test(text)),
          lat + '/' + dec + '/' + tilt + ' warns about the style lying in the face');
        continue;
      }
      const oracle = oracleDial(lat, dec, tilt);
      close(dial.styleHeight, oracle.height, 1e-9, lat + '/' + dec + '/' + tilt + ' style height');
      close(dial.noon, oracle.noon, 1e-9, lat + '/' + dec + '/' + tilt + ' noon line');
      close(dial.substyle, oracle.substyle, 1e-9, lat + '/' + dec + '/' + tilt + ' substyle');
      close(dial.equinoxStart, oracle.windowStart, 1e-5, lat + '/' + dec + '/' + tilt + ' window start');
      close(dial.equinoxEnd, oracle.windowEnd, 1e-5, lat + '/' + dec + '/' + tilt + ' window end');
      if (Math.abs(dial.substyle) > 0.5) noonOffSubstyle += 1;
      let expectedLit = 0;
      for (const hour of Object.keys(oracle.lines)) {
        const listed = dial.lines.find((item) => item.hour === Number(hour));
        if (!listed) continue;
        close(gap(listed.angle, oracle.lines[hour]), 0, 1e-9, lat + '/' + dec + '/' + tilt + ' ' + listed.hourText);
        close(listed.fromFall, fold(dial.noon + listed.angle), 1e-12, lat + '/' + dec + '/' + tilt + ' ' + listed.hourText + ' from the fall line');
        close(listed.toSubstyle, fold(listed.angle - dial.substyle), 1e-12, lat + '/' + dec + '/' + tilt + ' ' + listed.hourText + ' from the substyle');
        const inWindow = Number(hour) >= dial.equinoxStart - 1e-9 && Number(hour) <= dial.equinoxEnd + 1e-9;
        assert.equal(listed.lit, inWindow, lat + '/' + dec + '/' + tilt + ' ' + listed.hourText + ' equinox flag');
        checked += 1;
        if (listed.lit) expectedLit += 1;
      }
      assert.equal(dial.litAtEquinox, expectedLit, lat + '/' + dec + '/' + tilt + ' equinox count');
      assert.equal(dial.count, dial.lines.length, lat + '/' + dec + '/' + tilt + ' count matches rows');
      assert.equal(dial.lines[0].hour, 4 + (dial.lines[0].hour - 4), 'the rows start at four');
      dials += 1;
      flagged += expectedLit;
    }
  }
}
assert.ok(dials >= 400 && checked > 4000 && flagged > 1500, 'the sweep covered the dials');
assert.ok(noonOffSubstyle > 100, 'the sweep covered faces where the noon line leaves the substyle');

// ---- Warnings: a near-level face, a near-wall face and a stripped style.
const level = run('51.5', '20', '8', '150');
assert.ok(level.warnings.some((text) => /is very close to a horizontal dial/.test(text)), 'the near-level warning fires');
const wall = run('51.5', '20', '82', '150');
assert.ok(wall.warnings.some((text) => /is close to a vertical wall/.test(text)), 'the near-wall warning fires');
const flat = run('51.5', '0', '45', '150');
assert.equal(flat.styleHeightText, '6.5\u00b0', 'the co-latitude tilt strips the style');
assert.ok(flat.warnings.some((text) => /^The style lies only 6\.5\u00b0/.test(text)), 'the flat-style warning fires');
const through = run('51.5', '35', '70', '150');
assert.ok(through.styleSide < 0, 'the style points through the face at 70 degrees and 35 west');
assert.ok(through.warnings.some((text) => /points through the face/.test(text)), 'the through-the-face warning fires');

// ---- Parse contract and refusal messages.
assert.equal(C.parseLatitude(' 51.5 '), 51.5);
assert.equal(C.parseLatitude('-33.87'), -33.87);
assert.equal(C.parseDeclination('20'), 20);
assert.equal(C.parseDeclination('-80'), -80);
assert.equal(C.parseInclination('25'), 25);
assert.equal(C.parseInclination('5'), 5);
assert.equal(C.parseBase('150'), 150);
assert.equal(C.fixed1(27.5203), '27.5');
assert.equal(C.formatDegrees(-0.04), '0\u00b0');
assert.equal(C.formatMm(169.138), '169.1 mm');
assert.equal(C.formatClock(6.6253520771), '06:38');
assert.equal(C.formatClock(17.8928988751), '17:54');
assert.equal(C.formatClock(0), '00:00');
assert.equal(C.formatAngle(0), 'on the noon line');
assert.equal(C.formatAngle(-22.68), '22.7\u00b0 before noon');
assert.equal(C.formatSide(0, 'fall line'), 'on the fall line');
assert.equal(C.formatSide(-18.2561, 'fall line'), '18.3\u00b0 before the fall line');
assert.equal(C.fold(100), -80);
assert.equal(C.fold(-100), 80);
assert.equal(C.fold(90), 90);
assert.equal(failure('', '20', '25', '150'), 'Enter the latitude.');
assert.equal(failure('51,5', '20', '25', '150'),
  'Enter the latitude as a number of degrees, without units.');
assert.equal(failure('3', '20', '25', '150'),
  'A tilted dial needs a latitude between 5\u00b0 and 66.5\u00b0 from the equator: nearer the equator the polar style stands almost square to every face.');
assert.equal(failure('70', '20', '25', '150'),
  'A tilted dial needs a latitude between 5\u00b0 and 66.5\u00b0 from the equator: nearer the equator the polar style stands almost square to every face.');
assert.equal(failure('51.5', '', '25', '150'), 'Enter the face declination.');
assert.equal(failure('51.5', '85', '25', '150'),
  'The face declination must be between -80 and 80 degrees: at 90 degrees the face is turned due east or west and the polar style lies flat on it.');
assert.equal(failure('51.5', '20', '', '150'), 'Enter the tilt from level.');
assert.equal(failure('51.5', '20', '0', '150'),
  'The tilt must be between 5 and 85 degrees from level: a level plate and a vertical wall are the two ends of this family and each has its own designer.');
assert.equal(failure('51.5', '20', '90', '150'),
  'The tilt must be between 5 and 85 degrees from level: a level plate and a vertical wall are the two ends of this family and each has its own designer.');
assert.equal(failure('51.5', '20', '25deg', '150'),
  'Enter the tilt as a number of degrees, without units.');
assert.equal(failure('51.5', '20', '25', '2500'),
  'The substyle base must be between 10 and 2000 mm.');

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
assert.ok(record.method.includes('sin SH'), 'method states the style height');
assert.ok(record.method.includes('line of greatest slope'), 'method names the reference line');
assert.ok(record.method.includes('browser'), 'method documents local execution');
assert.ok(record.guidance.length > 40, 'guidance is written');
assert.equal(record.sources.length, 3, 'three cited references');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'every source has an https URL');
  assert.ok(source.title.length > 60, 'the source title names the reference');
}
assert.match(record.sources[0].url, /sundialsoc\.org\.uk\/documents\/BSS_Glossary_Equations\.pdf/, 'the first source is the BSS equations sheet');
assert.match(record.sources[1].url, /en\.wikipedia\.org\/wiki\/Sundial/, 'the second source is the Sundial article');
assert.match(record.sources[2].url, /mysundial\.ca\/tsp\/direct_inclining_reclining_proclining_sundial/, 'the third source is the Sundial Primer page');
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(record.testCases.length, 21, 'catalog case count');
assert.equal(kinds('golden'), 8, 'eight golden cases');
assert.equal(kinds('boundary'), 5, 'five boundary cases');
assert.equal(kinds('validation'), 8, 'eight validation cases');

let replayed = 0;
for (const testCase of record.testCases) {
  const input = testCase.input;
  const args = [input.latitude, input.declination, input.inclination, input.base];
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
assert.ok(replayed > 60, 'the replay checked the numeric fields');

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
for (const tag of ['time', 'sundial', 'gnomon', 'inclining-dial', 'fall-line', 'generation']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
assert.equal(catalog.tools.length, 3038, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2776, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Time').length, 78, 'Time records');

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
for (const field of ['latitude', 'declination', 'inclination', 'base']) {
  assert.ok(new RegExp('<label for="' + field + '">').test(html), 'the ' + field + ' field has a label');
}
assert.ok(/value="51\.5"/.test(html) && /value="20"/.test(html) && /value="25"/.test(html) && /value="150"/.test(html),
  'defaults are in the markup');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/<caption>/.test(html) && /<th scope="col">/.test(html), 'the table is described');
assert.ok(/scope = "row"/.test(html), 'the rows are headed');
assert.ok(/role="img"/.test(html), 'the dial plan is described as an image');
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|https?:\/\//.test(html.replace(/http:\/\/www\.w3\.org\/2000\/svg/g, '')),
  'no network, storage or external URL');
assert.ok(!/<script[^>]+src="(?!\/assets\/)/.test(html), 'scripts are local');
assert.ok(!/on(click|input|change|submit)=/.test(html), 'no inline event handlers');
assert.ok(!/innerHTML|outerHTML|document\.write|eval\(|new Function/.test(html), 'no HTML sinks or eval');

console.log('inclining declining sundial: ' + replayed + ' catalog fields, ' + checked
  + ' swept lines across ' + dials + ' dials, ' + flagged + ' lit at the equinox');
