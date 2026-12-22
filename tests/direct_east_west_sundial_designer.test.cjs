/* Direct east and west sundial designer: the parallel hour lines and their
   spacing from the substyle checked against a 3D shadow-plane model of the
   polar style and the Sun, the Savoie table and the Sabanski spacing, the lit
   hour list against a dense declination scan, parse refusals, the catalog
   replay and the page contract. The oracle shares no page code. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'direct-east-west-sundial-designer';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* ewdial-core:start */';
const endMarker = '/* ewdial-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = EWDialCore;', sandbox);
const C = sandbox.module.exports;

const D = Math.PI / 180;
const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (lat, face, gh) => plain(C.calculate(lat, face, gh));
const failure = (...args) => {
  try { run(...args); } catch (error) { return error.message; }
  return null;
};
const close = (actual, expected, tolerance, label) => {
  assert.ok(Math.abs(actual - expected) <= tolerance, label + ': ' + actual + ' vs ' + expected);
};

// ---- Independent oracle. The style is the polar axis carried GH in front of a
// vertical wall, the wall normal points east or west, and the shadow line is
// where the plane through the whole style and the Sun cuts the wall: every
// offset is re-derived from that intersection, with no page formula reused.
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0]
];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a) => Math.sqrt(dot(a, a));
function oracleSun(lat, hour, dec) {
  const phi = lat * D;
  const delta = dec * D;
  const h = 15 * (hour - 12) * D;
  return [
    -Math.cos(delta) * Math.sin(h),
    Math.cos(phi) * Math.sin(delta) - Math.sin(phi) * Math.cos(delta) * Math.cos(h),
    Math.sin(phi) * Math.sin(delta) + Math.cos(phi) * Math.cos(delta) * Math.cos(h)
  ];
}
function oracleFrame(lat, face) {
  const phi = lat * D;
  const side = face === 'east' ? 1 : -1;
  return {
    normal: [side, 0, 0],
    style: [0, Math.cos(phi), Math.sin(phi)],
    perp: [0, Math.sin(phi), -Math.cos(phi)],
    right: face === 'east' ? [0, 1, 0] : [0, -1, 0],
    up: [0, 0, 1]
  };
}
function oracleOffset(lat, face, gh, hour, dec) {
  const frame = oracleFrame(lat, face);
  const sun = oracleSun(lat, hour, dec);
  const facing = dot(sun, frame.normal);
  assert.ok(facing > 0, 'the shadow needs the Sun in front of the wall');
  const q0 = [frame.normal[0] * gh, frame.normal[1] * gh, frame.normal[2] * gh];
  const t = dot(q0, frame.normal) / facing;
  const q = [q0[0] - t * sun[0], q0[1] - t * sun[1], q0[2] - t * sun[2]];
  close(dot(q, frame.normal), 0, 1e-9, 'the shadow falls on the wall');
  const line = cross(cross(frame.style, sun), frame.normal);
  const unit = line.map((value) => value / norm(line));
  close(norm(cross(unit, frame.style)), 0, 1e-9, 'the shadow line runs parallel to the style');
  return dot(q, frame.perp);
}
function oracleEverLit(lat, face, hour) {
  let best = -1;
  for (let step = 0; step <= 2344; step += 1) {
    const sun = oracleSun(lat, hour, -23.44 + step * 0.02);
    if (sun[2] > best) best = sun[2];
  }
  return best > Math.sin(D);
}
function oracleEquinoxLit(lat, face, hour) {
  const sun = oracleSun(lat, hour, 0);
  const facing = face === 'east' ? sun[0] > 0 : sun[0] < 0;
  return sun[2] > Math.sin(D) && facing;
}
function oracleSide(lat, face, offsetValue) {
  const frame = oracleFrame(lat, face);
  if (Math.abs(offsetValue) < 0.05) return 'on the substyle';
  const side = offsetValue >= 0 ? 1 : -1;
  const dx = side * dot(frame.perp, frame.right);
  const dy = side * dot(frame.perp, frame.up);
  if (Math.abs(dx) < 0.15) return dy < 0 ? 'below the substyle' : 'above the substyle';
  if (dx > 0) return dy < 0 ? 'down-right of the substyle' : 'up-right of the substyle';
  return dy < 0 ? 'down-left of the substyle' : 'up-left of the substyle';
}

// ---- Published spacing: X = GH tan(15 degrees x (T - 6)) from the substyle,
// which is the same as -GH cot H for the Sun's hour angle H = 15 (T - 12).
const published = (gh, hour) => gh * Math.tan((hour - 6) * 15 * D);
for (const gh of [5, 60, 500]) {
  for (const hour of [4, 5, 6, 7, 8, 9, 10, 11, 13, 14, 15, 16, 17, 18, 19, 20]) {
    close(C.spacing(gh, hour), published(gh, hour), 1e-9, 'published spacing ' + hour);
    close(C.spacing(gh, hour), -gh / Math.tan(15 * (hour - 12) * D), 1e-9,
      'hour angle form ' + hour);
    close(C.hourOffset('east', gh, hour), published(gh, hour), 1e-9, 'east offset ' + hour);
    close(C.hourOffset('west', gh, hour), -published(gh, hour), 1e-9, 'west offset ' + hour);
  }
  // Sabanski: the 9 am and 3 pm lines sit exactly the gnomon height from the substyle.
  close(C.spacing(gh, 9), gh, 1e-9, 'the 9 am line sits at the gnomon height');
  close(C.spacing(gh, 15), -gh, 1e-9, 'the 3 pm line sits at the gnomon height');
  close(C.hourOffset('east', gh, 9), gh, 1e-9, 'the 9 am line is one gnomon height out');
  close(C.hourOffset('west', gh, 15), gh, 1e-9, 'the 3 pm line is one gnomon height out');
  // The hour lines sit symmetrically about the 6 o'clock substyle.
  for (const hour of [7, 8, 9, 10, 11]) {
    close(C.spacing(gh, hour), -C.spacing(gh, 12 - hour), 1e-9, 'symmetry about 6 ' + hour);
  }
  // East and west of the same wall are mirror images: hour T on one face and
  // 24 - T on the other sit the same signed distance from the substyle.
  for (const hour of [4, 5, 9, 11]) {
    close(C.spacing(gh, 24 - hour), -C.spacing(gh, hour), 1e-9, 'east-west mirror ' + hour);
    close(C.hourOffset('west', gh, 24 - hour), C.hourOffset('east', gh, hour), 1e-9,
      'the faces mirror at ' + hour);
  }
}
// The shadow line does not move with the Sun's declination: the polar style
// keeps every hour line fixed through the year.
for (const lat of [-51.5, 0, 51.5, 70]) {
  for (const face of ['east', 'west']) {
    const hours = face === 'east' ? [1, 4, 7, 9, 11] : [13, 15, 17, 19, 23];
    for (const hour of hours) {
      const baseOffset = oracleOffset(lat, face, 60, hour, 0);
      for (const dec of [-23.44, -15, -5, 8, 20, 23.44]) {
        close(oracleOffset(lat, face, 60, hour, dec), baseOffset, 1e-9,
          'declination independence ' + lat + '/' + face + '/' + hour);
      }
    }
  }
}

// ---- Savoie, Sundials (2009), Table 7.4: latitude 48 degrees, the style 8 cm
// from the plate. Distances of the 5 to 11 h lines from the substyle, in cm.
const savoie = run('48', 'east', '80');
const table = { 5: 2.1, 6: 0.0, 7: 2.1, 8: 4.6, 9: 8.0, 10: 13.9, 11: 29.9 };
assert.equal(savoie.lines.length, 7, 'seven lines at 48 degrees north');
assert.equal(savoie.lines[0].hour, 5, 'the 4 h line is never lit at 48 degrees');
for (const item of savoie.lines) {
  assert.ok(item.hour in table, 'Table 7.4 has no row for ' + item.hourText);
  close(item.distance / 10, table[item.hour], 0.05, 'Savoie Table 7.4 ' + item.hourText);
}
assert.equal(savoie.lines[2].hour, 7, '7 h sits beside 5 h');
close(savoie.lines[2].offset, -savoie.lines[0].offset, 1e-9, '7 h and 5 h mirror across the style');

// ---- The shipped example: London, 51.5 north, an east-facing wall, 60 mm gnomon.
const base = run('51.5', 'east', '60');
assert.equal(base.headline, '8 hour lines on a 60 mm gnomon', 'headline');
assert.equal(base.count, 8, 'eight morning hour lines');
assert.equal(base.litAtEquinox, 5, 'five lines lit at the equinox');
assert.equal(base.latitudeText, '51.5\u00b0 north', 'latitude text');
assert.equal(base.face, 'east', 'the face');
assert.equal(base.substyle, 6, 'the substyle is the 6 am line');
assert.equal(base.substyleText, '06:00', 'substyle text');
assert.equal(base.tilt, 51.5, 'line tilt is the latitude');
assert.equal(base.tiltText, '51.5\u00b0 towards the north', 'tilt text');
assert.equal(base.firstHourText, '04:00', 'first listed line');
assert.equal(base.lastHourText, '11:00', 'last listed line');
assert.equal(base.spanText, '258.6 mm', 'span text');
assert.equal(base.farthestText, '223.9 mm', 'farthest text');
assert.equal(base.warnings.length, 0, 'the shipped example warns about nothing');
close(base.span, 258.564064606, 1e-7, 'span across the hour lines');
close(base.farthest, 223.923048454, 1e-7, 'farthest from the substyle');
assert.match(base.summary,
  /^At 51\.5\u00b0 north an east-facing wall takes 8 morning hour lines, from 04:00 to 11:00, on a gnomon 60 mm out from the face: the 06:00 line runs under the style, the lines rise at 51\.5\u00b0 towards the north, and the 11:00 line lies 223\.9 mm from the substyle\.$/,
  'the summary states the whole layout');
assert.equal(base.lines[0].hourText, '04:00', 'the first listed row');
assert.equal(base.lines[0].distanceText, '34.6 mm', 'the 4 am distance');
assert.equal(base.lines[0].side, 'up-left of the substyle', 'the 4 am side');
assert.equal(base.lines[0].litText, 'no', 'the 4 am line is out at the equinox');
assert.equal(base.lines[0].hourAngle, -120, 'the 4 am hour angle');
assert.equal(base.lines[2].hourText, '06:00', 'the substyle row');
assert.equal(base.lines[2].distanceText, '0 mm', 'the substyle sits at zero');
assert.equal(base.lines[2].side, 'on the substyle', 'the substyle side');
assert.equal(base.lines[4].hourText, '08:00', 'the 8 am row');
assert.equal(base.lines[4].side, 'down-right of the substyle', 'the 8 am side');
assert.equal(base.lines[5].hourText, '09:00', 'the 9 am row');
assert.equal(base.lines[5].distanceText, '60 mm', 'the 9 am line is one gnomon height out');
assert.equal(base.lines[5].litText, 'yes', 'the 9 am line is lit at the equinox');
assert.equal(base.lines[7].hourText, '11:00', 'the 11 am row');
assert.equal(base.lines[7].distanceText, '223.9 mm', 'the 11 am distance');
assert.equal(base.lines[7].litText, 'yes', 'the 11 am line is lit at the equinox');

// ---- The west-facing wall at the same site takes the afternoon hours.
const west = run('51.5', 'west', '60');
assert.equal(west.headline, '8 hour lines on a 60 mm gnomon', 'west headline');
assert.equal(west.count, 8, 'eight afternoon hour lines');
assert.equal(west.litAtEquinox, 5, 'five afternoon lines lit at the equinox');
assert.equal(west.substyle, 18, 'the substyle is the 6 pm line');
assert.equal(west.substyleText, '18:00', 'west substyle text');
assert.equal(west.tiltText, '51.5\u00b0 towards the north', 'the west wall lines also tilt north');
assert.equal(west.firstHourText, '13:00', 'first west row');
assert.equal(west.lastHourText, '20:00', 'last west row');
assert.equal(west.lines[0].side, 'down-left of the substyle', 'the 1 pm side');
assert.equal(west.lines[0].distanceText, '223.9 mm', 'the 1 pm distance');
assert.equal(west.lines[0].litText, 'yes', 'the 1 pm line is lit at the equinox');
assert.equal(west.lines[5].hourText, '18:00', 'the 6 pm substyle row');
assert.equal(west.lines[5].side, 'on the substyle', 'the west substyle side');
assert.equal(west.lines[5].litText, 'no', 'the 6 pm line is out at the equinox');
assert.equal(west.lines[7].hourText, '20:00', 'the 8 pm row');
assert.equal(west.lines[7].side, 'up-right of the substyle', 'the 8 pm side');
close(west.span, base.span, 1e-9, 'east and west span the same distance');
close(west.farthest, base.farthest, 1e-9, 'east and west reach as far');
assert.match(west.summary,
  /^At 51\.5\u00b0 north a west-facing wall takes 8 afternoon hour lines, from 13:00 to 20:00/,
  'the west summary');
assert.match(west.summary, /the 18:00 line runs under the style/, 'the west summary names the substyle');
for (const item of west.lines) {
  close(item.offset, C.hourOffset('east', 60, 24 - item.hour), 1e-9, 'west line mirrors east ' + item.hourText);
}

// ---- The southern hemisphere turns the layout the other way.
const sydney = run('-33.87', 'east', '100');
assert.equal(sydney.headline, '7 hour lines on a 100 mm gnomon', 'southern headline');
assert.equal(sydney.count, 7, 'seven southern morning lines');
assert.equal(sydney.latitudeText, '33.9\u00b0 south', 'southern latitude text');
assert.equal(sydney.tiltText, '33.9\u00b0 towards the south', 'southern tilt text');
assert.equal(sydney.firstHourText, '05:00', 'the southern summer reaches 5 am');
assert.equal(sydney.lines[0].side, 'up-right of the substyle', 'the 5 am side in the south');
assert.equal(sydney.lines[2].hourText, '07:00', 'the 7 am row in the south');
assert.equal(sydney.lines[2].side, 'down-left of the substyle', 'the 7 am side in the south');
assert.equal(sydney.lines[6].distanceText, '373.2 mm', 'the 11 am distance in the south');
assert.match(sydney.summary,
  /^At 33\.9\u00b0 south an east-facing wall takes 7 morning hour lines, from 05:00 to 11:00/,
  'the southern summary');
assert.match(sydney.summary, /the lines rise at 33\.9\u00b0 towards the south/, 'the southern summary tilt');
// A north-facing twin at the same latitude has the same distances and tilt text.
const twin = run('33.87', 'east', '100');
for (let index = 0; index < sydney.lines.length; index += 1) {
  close(sydney.lines[index].offset, twin.lines[index].offset, 1e-9, 'the distances do not see the hemisphere');
}

// ---- On the equator the hour lines lie level and only the later hours appear.
const equator = run('0', 'east', '50');
assert.equal(equator.latitudeText, '0\u00b0 on the equator', 'equator latitude text');
assert.equal(equator.tiltText, 'horizontal', 'equator tilt text');
assert.equal(equator.headline, '5 hour lines on a 50 mm gnomon', 'equator headline');
assert.equal(equator.count, 5, 'five lines at the equator');
assert.equal(equator.firstHourText, '07:00', 'the first equatorial row');
assert.equal(equator.lines[0].side, 'below the substyle', 'the equatorial side is straight down');
assert.equal(equator.lines[4].distanceText, '186.6 mm', 'the 11 am distance at the equator');
assert.equal(equator.spanText, '173.2 mm', 'the equatorial span');
assert.equal(equator.farthestText, '186.6 mm', 'the equatorial farthest');
assert.equal(equator.warnings.length, 1, 'the equator warning fires');
assert.match(equator.warnings[0], /^At the equator the hour lines lie parallel to the horizon/,
  'the equator warning reads plainly');
assert.match(equator.summary, /the lines run parallel to the horizon/, 'the equatorial summary');
assert.match(equator.summary, /At 0\u00b0 on the equator an east-facing wall takes 5 morning hour lines/,
  'the equatorial summary opens correctly');
const equatorWest = run('0', 'west', '50');
assert.equal(equatorWest.count, 5, 'five afternoon lines at the equator');
assert.equal(equatorWest.lines[0].hourText, '13:00', 'the first equatorial west row');
assert.equal(equatorWest.lines[0].side, 'below the substyle', 'the 1 pm line lies straight below the substyle');
assert.match(equatorWest.summary, /a west-facing wall takes 5 afternoon hour lines, from 13:00 to 17:00/,
  'the equatorial west summary');

// ---- Warnings: the low-latitude and polar-circle thresholds.
assert.equal(run('4.9', 'east', '60').warnings.length, 1, '4.9 degrees warns');
assert.match(run('4.9', 'east', '60').warnings[0],
  /^At 4\.9\u00b0 from the equator the hour lines lie only 4\.9\u00b0 above the horizontal/,
  'the low-latitude warning quotes the latitude');
assert.equal(run('5', 'east', '60').warnings.length, 0, '5 degrees does not warn');
assert.equal(run('66.5', 'east', '60').warnings.length, 0, '66.5 degrees does not warn');
const arctic = run('70', 'east', '40');
assert.equal(arctic.warnings.length, 1, '70 degrees warns');
assert.match(arctic.warnings[0], /^Inside the polar circle the Sun can stay above the horizon all day in summer/,
  'the polar warning');
assert.equal(arctic.firstHourText, '01:00', 'the polar hour list reaches 1 am');
assert.equal(arctic.count, 11, 'eleven lines inside the polar circle');
assert.equal(run('66.6', 'east', '60').warnings.length, 1, '66.6 degrees warns');

// ---- Parse contract, formatters and refusal messages.
assert.equal(C.parseLatitude(' 51.5 '), 51.5);
assert.equal(C.parseLatitude('-33.9'), -33.9);
assert.equal(C.parseLatitude('85'), 85);
assert.equal(C.parseFace('east'), 'east');
assert.equal(C.parseFace(' WEST '), 'west');
assert.equal(C.parseGh('60'), 60);
assert.equal(C.parseGh('5'), 5);
assert.equal(C.fixed1(258.564), '258.6');
assert.equal(C.fixed1(-0.04), '0');
assert.equal(C.formatDegrees(51.5), '51.5\u00b0');
assert.equal(C.formatMm(60), '60 mm');
assert.equal(C.formatMm(34.64), '34.6 mm');
assert.equal(C.formatClock(4), '04:00');
assert.equal(C.formatClock(13), '13:00');
assert.equal(C.formatClock(18), '18:00');
close(C.hourOffset('east', 60, 6), 0, 1e-12, 'the substyle has no offset');
close(C.hourOffset('west', 60, 18), 0, 1e-12, 'the west substyle has no offset');
assert.equal(C.sideName(51.5, 'east', 60), 'down-right of the substyle');
assert.equal(C.sideName(51.5, 'east', -60), 'up-left of the substyle');
assert.equal(C.sideName(51.5, 'west', -60), 'up-right of the substyle');
assert.equal(C.sideName(51.5, 'west', 60), 'down-left of the substyle');
assert.equal(C.sideName(0, 'east', 60), 'below the substyle');
assert.equal(C.sideName(0, 'east', -60), 'above the substyle');
assert.equal(C.sideName(0, 'east', 0.02), 'on the substyle');
assert.equal(C.sideName(-33.87, 'east', 60), 'down-left of the substyle');
assert.equal(C.takesSun(51.5, 'east', 9, 0), true, 'the 9 am equinox sun is on the east wall');
assert.equal(C.takesSun(51.5, 'east', 15, 0), false, 'the 3 pm equinox sun is not on the east wall');
assert.equal(C.takesSun(51.5, 'west', 15, 0), true, 'the 3 pm equinox sun is on the west wall');
assert.equal(C.takesSun(51.5, 'east', 4, 0), false, 'the 4 am equinox sun is still below the horizon');
assert.equal(C.everLit(51.5, 'east', 4), true, 'the 4 am line is lit at the summer solstice');
assert.equal(C.everLit(51.5, 'east', 3), false, 'the 3 am line is never lit at London');
const LAT_MESSAGE = 'A direct east or west dial needs a latitude between -85\u00b0 and 85\u00b0: '
  + 'at the poles the wall cannot face east or west.';
const GH_MESSAGE = 'The gnomon height must be between 5 and 2000 mm.';
const FACE_MESSAGE = 'Choose whether the dial faces east or west.';
assert.equal(failure('', 'east', '60'), 'Enter the latitude.');
assert.equal(failure('51,5', 'east', '60'),
  'Enter the latitude as a number of degrees, without units.');
assert.equal(failure('north', 'east', '60'),
  'Enter the latitude as a number of degrees, without units.');
assert.equal(failure('86', 'east', '60'), LAT_MESSAGE);
assert.equal(failure('-85.1', 'east', '60'), LAT_MESSAGE);
assert.equal(failure('90', 'east', '60'), LAT_MESSAGE);
assert.equal(failure('-90', 'east', '60'), LAT_MESSAGE);
assert.equal(failure('51.5', '', '60'), FACE_MESSAGE);
assert.equal(failure('51.5', 'north', '60'), FACE_MESSAGE);
assert.equal(failure('51.5', 'east', ''), 'Enter the gnomon height.');
assert.equal(failure('51.5', 'east', '60mm'), 'Enter the gnomon height as a number, in mm.');
assert.equal(failure('51.5', 'east', '4'), GH_MESSAGE);
assert.equal(failure('51.5', 'east', '2001'), GH_MESSAGE);
assert.equal(C.parseLatitude('85'), 85, 'the northern limit is accepted');
assert.equal(C.parseLatitude('-85'), -85, 'the southern limit is accepted');
assert.equal(C.parseGh('5'), 5, 'the shortest gnomon is accepted');
assert.equal(C.parseGh('2000'), 2000, 'the longest gnomon is accepted');

// ---- Sweep: every line on 90 dials against the plane model, the published
// spacing, the dense declination scan and the view-side convention.
let checked = 0;
let dials = 0;
let lit = 0;
let skipped = 0;
for (const lat of [-85, -66.6, -66.5, -45, -10, -4.9, 0, 4.9, 10, 23.5, 48, 51.5, 66.5, 66.6, 85]) {
  for (const face of ['east', 'west']) {
    for (const gh of [5, 60, 500]) {
      const dial = run(String(lat), face, String(gh));
      const startHour = face === 'east' ? 1 : 13;
      const endHour = face === 'east' ? 11 : 23;
      const expectedHours = [];
      for (let hour = startHour; hour <= endHour; hour += 1) {
        if (oracleEverLit(lat, face, hour)) expectedHours.push(hour);
      }
      assert.deepEqual(dial.lines.map((item) => item.hour), expectedHours,
        lat + '/' + face + '/' + gh + ' lit hours');
      assert.equal(dial.count, expectedHours.length, lat + '/' + face + '/' + gh + ' count');
      let litCount = 0;
      let minOffset = Infinity;
      let maxOffset = -Infinity;
      let farthest = 0;
      let farthestHour = null;
      for (const item of dial.lines) {
        const offsetValue = oracleOffset(lat, face, gh, item.hour, 0);
        close(item.offset, offsetValue, 1e-9, lat + '/' + face + '/' + gh + ' ' + item.hourText + ' offset');
        close(item.offset, (face === 'east' ? 1 : -1) * published(gh, item.hour), 1e-9,
          lat + '/' + face + '/' + gh + ' ' + item.hourText + ' published');
        assert.equal(item.side, oracleSide(lat, face, item.offset),
          lat + '/' + face + '/' + gh + ' ' + item.hourText + ' side');
        const equinoxLit = oracleEquinoxLit(lat, face, item.hour);
        assert.equal(item.lit, equinoxLit, lat + '/' + face + '/' + gh + ' ' + item.hourText + ' equinox');
        assert.equal(item.litText, equinoxLit ? 'yes' : 'no', 'equinox text');
        if (equinoxLit) litCount += 1;
        assert.equal(item.hourText, C.formatClock(item.hour), 'hour text');
        assert.equal(item.hourAngle, 15 * (item.hour - 12), 'hour angle');
        assert.equal(item.distanceText, C.formatMm(Math.abs(item.offset)), 'distance text');
        close(item.distance, Math.abs(item.offset), 1e-12, 'distance');
        if (item.offset < minOffset) minOffset = item.offset;
        if (item.offset > maxOffset) maxOffset = item.offset;
        if (item.distance > farthest) { farthest = item.distance; farthestHour = item.hour; }
        checked += 1;
      }
      assert.equal(dial.litAtEquinox, litCount, lat + '/' + face + '/' + gh + ' lit count');
      close(dial.span, maxOffset - minOffset, 1e-9, lat + '/' + face + '/' + gh + ' span');
      close(dial.farthest, farthest, 1e-9, lat + '/' + face + '/' + gh + ' farthest');
      assert.equal(dial.farthestHour, farthestHour, lat + '/' + face + '/' + gh + ' farthest hour');
      assert.equal(dial.substyle, face === 'east' ? 6 : 18, 'substyle hour');
      assert.equal(dial.tilt, Math.abs(lat), 'tilt is the latitude');
      assert.equal(dial.headline, dial.count + (dial.count === 1 ? ' hour line' : ' hour lines')
        + ' on a ' + C.formatMm(gh) + ' gnomon', 'headline');
      assert.equal(dial.lines.length, dial.count, 'row count matches count');
      for (const item of dial.lines) {
        close(item.offset, C.hourOffset(face === 'east' ? 'west' : 'east', gh, 24 - item.hour), 1e-9,
          'the opposite face mirrors ' + lat + '/' + face + '/' + item.hourText);
      }
      dials += 1;
      lit += litCount;
      skipped += (endHour - startHour + 1) - expectedHours.length;
    }
  }
}
assert.ok(dials === 90 && checked > 600 && lit > 400 && skipped > 30, 'the sweep covered the dials');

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
assert.ok(record.method.includes('tan'), 'method states the spacing law');
assert.ok(record.method.includes('substyle'), 'method names the substyle');
assert.ok(record.method.includes('browser'), 'method documents local execution');
assert.ok(record.guidance.length > 100, 'guidance is present');
assert.equal(record.sources.length, 3, 'three cited references');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'every source has an https URL');
  assert.ok(source.title.length > 60, 'the source title names the reference');
}
assert.match(record.sources[0].url, /mysundial\.ca\/tsp\/vertical_direct_east_west_sundial/, 'the first source is the Sundial Primer page');
assert.match(record.sources[1].url, /en\.wikipedia\.org\/wiki\/Sundial/, 'the second source is the Wikipedia article');
assert.match(record.sources[2].url, /Savoie/, 'the third source is Savoie');
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(record.testCases.length, 26, 'catalog case count');
assert.equal(kinds('golden'), 7, 'seven golden cases');
assert.equal(kinds('boundary'), 7, 'seven boundary cases');
assert.equal(kinds('validation'), 12, 'twelve validation cases');

let replayed = 0;
for (const testCase of record.testCases) {
  const input = testCase.input;
  const args = [input.latitude, input.face, input.gh];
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
    const exact = ['count', 'litAtEquinox', 'firstHour', 'lastHour'].includes(key);
    const tolerance = exact ? 0 : 1e-8 * Math.max(1, Math.abs(expected));
    close(actual[key], expected, tolerance, testCase.name + ' ' + key);
    replayed += 1;
  }
  assert.equal(actual.headline, actual.count + (actual.count === 1 ? ' hour line' : ' hour lines')
    + ' on a ' + C.formatMm(actual.gh) + ' gnomon', testCase.name + ' headline');
  assert.equal(actual.lines.length, actual.count, testCase.name + ' rows');
  assert.equal(actual.lines[0].hour, actual.firstHour, testCase.name + ' first row');
  assert.equal(actual.lines[actual.lines.length - 1].hour, actual.lastHour, testCase.name + ' last row');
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
for (const tag of ['time', 'sundial', 'gnomon', 'hour-lines', 'direct-east-west', 'generation']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
assert.equal(catalog.tools.length, 3144, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2882, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Time').length, 83, 'Time count');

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
for (const field of ['latitude', 'face', 'gh']) {
  assert.ok(new RegExp('<label for="' + field + '">').test(html), 'the ' + field + ' field has a label');
}
assert.ok(/value="51\.5"/.test(html) && /value="60"/.test(html), 'defaults are in the markup');
assert.ok(/<option value="east" selected>/.test(html), 'the east face is selected in the markup');
assert.ok(/<option value="west">/.test(html), 'the west face is offered');
assert.equal(requestedIds.filter((id) => id === 'face').length, 1, 'the face control is looked up once');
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

console.log('direct east-west sundial: ' + replayed + ' catalog fields, ' + checked
  + ' swept lines across ' + dials + ' dials, ' + lit + ' lit at the equinox, ' + skipped + ' hours skipped');
