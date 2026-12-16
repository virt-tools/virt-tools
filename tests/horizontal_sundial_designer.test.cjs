/* Horizontal sundial designer: the hour line from the geometry of the style
   and the Sun, the shadow and daylight arithmetic, parse refusals, catalog
   replay and the page contract. The oracle shares no page code. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'horizontal-sundial-designer';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* sundial-core:start */';
const endMarker = '/* sundial-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = SundialCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (lat, height, radius, first, last, step) => plain(C.calculate(lat, height, radius, first, last, step));
const failure = (...args) => {
  try { run(...args); } catch (error) { return error.message; }
  return null;
};
const close = (actual, expected, tolerance, label) => {
  assert.ok(Math.abs(actual - expected) <= tolerance, label + ': ' + actual + ' vs ' + expected);
};
const D = Math.PI / 180;

// ---- Independent oracle. The style lies along the Earth's axis: the unit
// vector (0, cos phi, sin phi) in (east, north, up) coordinates. The shadow line
// is where the plane holding that line and the Sun cuts the horizontal plate,
// so the hour line is a cross product, not the tangent formula the page uses.
function fold(angle) {
  let value = angle;
  while (value <= -90) value += 180;
  while (value > 90) value -= 180;
  return value;
}
function geometryLine(lat, hour) {
  const phi = lat * D;
  const H = 15 * (hour - 12) * D;
  const dec = 0;
  const style = [0, Math.cos(phi), Math.sin(phi)];
  const sun = [
    -Math.cos(dec) * Math.sin(H),
    Math.sin(dec) * Math.cos(phi) - Math.cos(dec) * Math.sin(phi) * Math.cos(H),
    Math.sin(dec) * Math.sin(phi) + Math.cos(dec) * Math.cos(phi) * Math.cos(H)
  ];
  const normal = [
    style[1] * sun[2] - style[2] * sun[1],
    style[2] * sun[0] - style[0] * sun[2],
    style[0] * sun[1] - style[1] * sun[0]
  ];
  return fold(Math.atan2(normal[1], -normal[0]) / D);
}
function oracleAngle(lat, hour) {
  const folded = geometryLine(lat, hour);
  const cosH = Math.cos(15 * (hour - 12) * D);
  if (cosH < 0) return folded < 0 ? folded + 180 : folded - 180;
  return folded;
}

// ---- Published worked examples: NASS "Calculating Dial Lines - 1" at 52
// degrees and the Nebraska teaching note at 30 degrees.
close(C.lineAngle(52, 13), 11.922699, 1e-5, 'NASS 52 N at 13:00');
close(C.lineAngle(52, 14), 24.463552, 1e-5, 'NASS 52 N at 14:00');
close(C.lineAngle(52, 15), 38.2, 0.05, 'NASS 52 N at 15:00');
close(C.lineAngle(30, 11), -7.63, 0.01, '30 N at 11:00');

// ---- Default dial: London, 51.5 degrees north, a 60 mm style on a 250 mm plate.
const base = run('51.5', '60', '250', '6', '18', 'hours');
assert.equal(base.count, 13, 'thirteen hour lines');
assert.equal(base.headline, '13 hour lines on a 51.5\u00b0 style', 'headline');
assert.match(base.summary, /^At 51\.5\u00b0 north the style rises 51\.5\u00b0 from the plate\./, 'summary opens with the latitude and style');
assert.match(base.summary, /noon line points north/, 'summary names the noon direction');
assert.match(base.summary, /13:00 line sits 11\.8\u00b0 right/, 'summary quotes the 1 pm line');
assert.match(base.summary, /midwinter noon shadow measures 223 mm/, 'summary quotes the noon shadow');
assert.match(base.summary, /midwinter daylight runs 08:12 to 15:48/, 'summary quotes the daylight window');
close(base.styleAngle, 51.5, 1e-12, 'style angle');
close(base.noonShadow, 222.988732927, 1e-9, 'winter noon shadow');
close(base.gnomonFoot, 47.7261550001, 1e-9, 'gnomon foot');
close(base.noonAltitude, 15.06, 1e-12, 'noon altitude');
close(base.daylightStart, 8.20196031071, 1e-9, 'sunrise');
close(base.daylightEnd, 15.7980396893, 1e-9, 'sunset');
close(base.daylightHours, 7.59607937858816, 1e-9, 'daylight hours');
assert.equal(base.daylightHoursText, '7 h 36 min', 'daylight duration text');
assert.equal(base.outsideDaylight, 6, 'six lines outside the winter sun');
assert.equal(base.minGapText, '11.8\u00b0', 'tightest gap text');
assert.equal(base.firstAngle, -90, '6 am squares the noon line');
assert.equal(base.lastAngle, 90, '6 pm squares the noon line');
assert.equal(base.noonDirection, 'north', 'northern noon line points north');
assert.equal(base.gnomonFootText, '47.7 mm', 'gnomon foot text');
assert.equal(base.lines.length, 13, 'thirteen table rows');
assert.equal(base.lines[0].hourText, '06:00', 'first row label');
assert.equal(base.lines[7].hourText, '13:00', 'the 1 pm row is seventh');
assert.equal(base.lines[7].angleText, '11.8\u00b0 right', 'the 1 pm row angle');
assert.equal(base.lines[6].angleText, 'on the noon line', 'the noon row');
assert.equal(base.lines[7].endText, '51.3 / 244.7 mm', 'the 1 pm line meets the plate');
assert.equal(base.lines[0].daylightText, 'no', '6 am is not in the midwinter sun');
assert.equal(base.lines[9].daylightText, 'yes', '3 pm is in the midwinter sun');
assert.equal(base.warnings.length, 1, 'only the daylight warning fires');
assert.match(base.warnings[0], /midwinter Sun is above the horizon only from 08:12 to 15:48/,
  'the daylight warning names the window');
assert.match(base.warnings[0], /the 6 lines outside that window cast no shadow in winter/,
  'the daylight warning counts the lines');

// Every line starts at the root and meets the plate exactly one radius out.
for (const item of base.lines) {
  close(Math.hypot(item.x, item.y), 250, 1e-9, item.hourText + ' reaches the plate edge');
  close(item.hourAngle, 15 * (item.hour - 12), 1e-12, item.hourText + ' hour angle');
  close(item.angle, oracleAngle(51.5, item.hour), 1e-9, item.hourText + ' matches the geometry');
}
// Morning and afternoon lines mirror one another about the noon line.
for (let hour = 7; hour <= 11; hour += 1) {
  const before = run('51.5', '60', '150', String(hour), '18', 'hours').lines[0];
  const after = run('51.5', '60', '150', '6', String(24 - hour), 'hours').lines.slice(-1)[0];
  close(before.angle, -after.angle, 1e-9, hour + ' and ' + (24 - hour) + ' mirror');
  close(before.x, -after.x, 1e-9, hour + ' and ' + (24 - hour) + ' mirror in x');
  close(before.y, after.y, 1e-9, hour + ' and ' + (24 - hour) + ' share y');
}

// ---- The southern hemisphere mirrors the dial and points its noon line south.
const south = run('-33.9', '50', '120', '6', '18', 'hours');
assert.equal(south.noonDirection, 'south', 'southern noon line points south');
assert.match(south.summary, /^At 33\.9\u00b0 south/, 'southern summary names the hemisphere');
assert.equal(south.headline, '13 hour lines on a 33.9\u00b0 style', 'southern headline');
close(south.declination, 23.44, 1e-12, 'southern midwinter declination');
close(south.noonAltitude, 32.66, 1e-12, 'southern noon altitude');
close(south.noonShadow, 78.0027349301, 1e-9, 'southern noon shadow');
close(south.daylightStart, 7.12923486009, 1e-9, 'southern sunrise');
assert.equal(south.lines[7].angleText, '8.5\u00b0 left', 'the southern 1 pm line reads left of noon');
assert.equal(south.firstAngle, 90, 'the southern 6 am line squares the other way');

// ---- Half hours, the arctic dial and the equatorial degeneracy.
const halves = run('40.7', '80', '200', '6', '18', 'half-hours');
assert.equal(halves.count, 25, 'twenty-five half-hour lines');
close(halves.minGap, 4.90683332259, 1e-9, 'half-hour tightest gap');
assert.equal(halves.lines[13].hourText, '12:30', 'the half-hour after noon');
const arctic = run('65', '100', '400', '7', '17', 'hours');
assert.equal(arctic.headline, '11 hour lines on a 65\u00b0 style', 'arctic headline');
assert.ok(arctic.warnings.some((text) => /midwinter noon shadow is 3671\.9 mm long/.test(text)),
  'the arctic noon shadow runs past the plate');
assert.ok(arctic.warnings.some((text) => /give the plate at least 3671\.9 mm of radius/.test(text)),
  'the warning states the radius the dial needs');
const equator = run('0', '60', '150', '6', '18', 'hours');
assert.equal(equator.gnomonFoot, null, 'the equatorial gnomon has no finite foot');
assert.equal(equator.gnomonFootText, '\u2014', 'the equatorial foot is dashed out');
assert.ok(equator.warnings.some((text) => /within 5\u00b0 of the equator/.test(text)),
  'the equatorial collapse is reported');
for (const item of equator.lines) {
  assert.equal(item.angle, 0, 'equatorial hour lines collapse onto noon');
}

// ---- The reported tightest gap sits next to noon and grows outward.
for (const lat of [-60, -33.9, -12, 12, 40.7, 51.5, 66.5]) {
  const dial = run(String(lat), '60', '150', '5', '19', 'hours');
  close(dial.minGap, Math.abs(dial.lines[8].angle - dial.lines[7].angle), 1e-9,
    lat + ' tightest gap is the noon hour');
  for (let index = 9; index < dial.lines.length; index += 1) {
    const earlier = Math.abs(dial.lines[index - 1].angle - dial.lines[index - 2].angle);
    const later = Math.abs(dial.lines[index].angle - dial.lines[index - 1].angle);
    assert.ok(later > earlier - 1e-9, lat + ' gaps widen away from noon at ' + dial.lines[index].hourText);
  }
}

// ---- Every shape in the sweep matches the geometry, and the flags follow the
// daylight window the page reports.
let checked = 0;
let shapes = 0;
for (const lat of [-66.5, -45, -23.44, -5, 5, 23.44, 35, 51.5, 60, 66.5]) {
  for (const span of [['6', '18'], ['4', '20'], ['7', '17', 'half-hours'], ['8', '16']]) {
    const dial = run(String(lat), '60', '150', span[0], span[1], span[2] || 'hours');
    for (const item of dial.lines) {
      close(item.angle, oracleAngle(lat, item.hour), 1e-9, lat + ' ' + item.hourText + ' angle');
      close(Math.hypot(item.x, item.y), 150, 1e-9, lat + ' ' + item.hourText + ' radius');
      const inSun = item.hour >= dial.daylightStart - 1e-9 && item.hour <= dial.daylightEnd + 1e-9;
      assert.equal(item.inDaylight, inSun, lat + ' ' + item.hourText + ' daylight flag');
      checked += 1;
    }
    assert.equal(dial.count, dial.lines.length, lat + ' count matches rows');
    close(dial.daylightHours, dial.daylightEnd - dial.daylightStart, 1e-9, lat + ' daylight span');
    shapes += 1;
  }
}
assert.ok(shapes >= 40 && checked > 400, 'the sweep covered the latitudes');

// ---- Daylight boundaries move the right way: a longer day further from the equator.
const winter = (lat) => run(String(lat), '60', '150', '6', '18', 'hours').daylightHours;
assert.ok(winter(10) > winter(30) && winter(30) > winter(60), 'midwinter days shorten towards the pole');
close(winter(10), winter(-10), 1e-9, 'the two hemispheres mirror');

// ---- Parse contract and refusal messages.
assert.equal(C.parseLatitude(' 51.5 '), 51.5);
assert.equal(C.parseLatitude('-33.9'), -33.9);
assert.equal(C.parseLatitude('0'), 0);
assert.equal(C.parseHeight('5'), 5);
assert.equal(C.parseRadius('5000'), 5000);
assert.equal(C.parseFirst('0'), 0);
assert.equal(C.parseLast('24'), 24);
assert.equal(C.parseStep('half-hours'), 'half-hours');
assert.equal(C.fixed1(11.84327), '11.8');
assert.equal(C.fixed2(4.02606), '4.03');
assert.equal(C.formatMm(222.988732927), '223 mm');
assert.equal(C.formatMm(47.726155), '47.7 mm');
assert.equal(C.formatHour(8.20196), '08:12');
assert.equal(C.formatHour(15.79804), '15:48');
assert.equal(C.formatHour(0), '00:00');
assert.equal(C.formatDuration(7.596078689), '7 h 36 min');
assert.equal(C.formatAngle(0), 'on the noon line');
assert.equal(C.formatAngle(0.04), 'on the noon line');
assert.equal(C.formatAngle(-33.9), '33.9\u00b0 left');
assert.equal(failure('', '60', '150', '6', '18', 'hours'), 'Enter the latitude.');
assert.equal(failure('51,5', '60', '150', '6', '18', 'hours'),
  'Enter the latitude as a number of degrees, without units.');
assert.equal(failure('70', '60', '150', '6', '18', 'hours'),
  'The latitude must be between -66.5 and 66.5.');
assert.equal(failure('-80', '60', '150', '6', '18', 'hours'),
  'The latitude must be between -66.5 and 66.5.');
assert.equal(failure('51.5', '', '150', '6', '18', 'hours'), 'Enter the style height.');
assert.equal(failure('51.5', '60mm', '150', '6', '18', 'hours'),
  'Enter the style height as a number, in mm.');
assert.equal(failure('51.5', '4', '150', '6', '18', 'hours'),
  'The style height must be between 5 and 2000 mm.');
assert.equal(failure('51.5', '60', '9', '6', '18', 'hours'),
  'The dial plate radius must be between 10 and 5000 mm.');
assert.equal(failure('51.5', '60', '6000', '6', '18', 'hours'),
  'The dial plate radius must be between 10 and 5000 mm.');
assert.equal(failure('51.5', '60', '150', '12', '18', 'hours'),
  'The first hour must be before noon.');
assert.equal(failure('51.5', '60', '150', '6', '12', 'hours'),
  'The last hour must be after noon.');
assert.equal(failure('51.5', '60', '150', '25', '26', 'hours'),
  'The first hour must be between 0 and 24 hours.');
assert.equal(failure('51.5', '60', '150', '6', '25', 'hours'),
  'The last hour must be between 0 and 24 hours.');
assert.equal(failure('51.5', '60', '150', '6', '18', 'quarters'),
  'Choose whole hours or half hours.');
assert.equal(failure('51.5', '60', '150', '6', '18', ''), 'Choose whole hours or half hours.');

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
assert.ok(record.method.includes('tan \u03b8 = sin \u03c6\u00b7tan H'), 'method states the hour line relation');
assert.ok(record.method.includes('atan2(sin \u03c6\u00b7sin H, cos H)'), 'method states the evaluation');
assert.ok(record.method.includes('h/tan|\u03c6|'), 'method states the gnomon foot');
assert.ok(record.method.includes('cos H\u2080 = \u2212tan \u03c6\u00b7tan \u03b4'), 'method states the daylight limit');
assert.ok(record.method.includes('browser'), 'method documents local execution');
assert.equal(record.sources.length, 2, 'two cited references');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'every source has an https URL');
  assert.ok(source.title.length > 60, 'the source title names the reference');
}
assert.match(record.sources[0].url, /sundials\.org/, 'the first source is the NASS dial-line page');
assert.match(record.sources[1].url, /Sunrise_equation/, 'the second source is the sunrise equation');
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(record.testCases.length, 25, 'catalog case count');
assert.equal(kinds('golden'), 7, 'seven golden cases');
assert.equal(kinds('boundary'), 7, 'seven boundary cases');
assert.equal(kinds('validation'), 11, 'eleven validation cases');

let replayed = 0;
for (const testCase of record.testCases) {
  const input = testCase.input;
  const args = [input.latitude, input.height, input.radius, input.first, input.last, input.step];
  if (testCase.kind === 'validation') {
    assert.equal(failure(...args), testCase.expectedError, testCase.name);
    continue;
  }
  const actual = run(...args);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (expected === null) {
      assert.equal(actual[key], null, testCase.name + ' ' + key);
      continue;
    }
    if (typeof expected === 'string') {
      assert.equal(actual[key], expected, testCase.name + ' ' + key);
      continue;
    }
    const exact = ['count', 'outsideDaylight'].includes(key);
    const tolerance = exact ? 0 : 1e-8 * Math.max(1, Math.abs(expected));
    close(actual[key], expected, tolerance, testCase.name + ' ' + key);
    replayed += 1;
  }
  assert.equal(actual.headline, actual.count + (actual.count === 1 ? ' hour line' : ' hour lines')
    + ' on a ' + actual.styleAngleText + ' style', testCase.name + ' headline');
  assert.equal(actual.lines.length, actual.count, testCase.name + ' rows');
}
assert.ok(replayed > 100, 'the replay checked the numeric fields');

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
for (const tag of ['time', 'sundial', 'gnomon', 'hour-lines', 'generation']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
assert.equal(catalog.tools.length, 3018, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2756, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Time').length, 77, 'Time records');

// ---- Page contract: shared assets, labelled controls, no storage or network.
assert.ok(/<html lang="en">/.test(html), 'the page declares its language');
assert.ok(/name="viewport"/.test(html), 'the page is mobile-sized');
assert.ok(/\/assets\/style\.css/.test(html), 'the shared stylesheet is used');
assert.ok(/\/assets\/app\.js/.test(html), 'the shared header script is used');
assert.equal((html.match(/<h1/g) || []).length, 1, 'one page heading');
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 9, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
for (const field of ['latitude', 'height', 'radius', 'first', 'last', 'step']) {
  assert.ok(new RegExp('<label for="' + field + '">').test(html), 'the ' + field + ' field has a label');
}
assert.ok(/value="51\.5"/.test(html) && /value="60"/.test(html) && /value="250"/.test(html),
  'defaults are in the markup');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/<caption>/.test(html) && /<th scope="col">/.test(html), 'the table is described');
assert.ok(/<th scope="row">/.test(html) || /scope = "row"|\.scope = "row"/.test(html), 'the rows are headed');
assert.ok(/role="img"/.test(html), 'the plate is described as an image');
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|https?:\/\//.test(html.replace(/http:\/\/www\.w3\.org\/2000\/svg/g, '')),
  'no network, storage or external URL');
assert.ok(!/<script[^>]+src="(?!\/assets\/)/.test(html), 'scripts are local');
assert.ok(!/on(click|input|change|submit)=/.test(html), 'no inline event handlers');
assert.ok(!/innerHTML|outerHTML|document\.write|eval\(|new Function/.test(html), 'no HTML sinks or eval');

console.log('horizontal sundial: ' + replayed + ' catalog fields, ' + checked + ' swept lines, ' + shapes + ' dials');
