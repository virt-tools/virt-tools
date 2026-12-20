/* Surround speaker layout: circle geometry, the room bounds, parse refusals,
   catalog replay and the page contract. The oracles share no page code. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'surround-speaker-layout-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* layout-core:start */';
const endMarker = '/* layout-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = LayoutCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (w, l, d, r, layout, s, rear) => plain(C.calculate(w, l, d, r, layout, s, rear));
const failure = (w, l, d, r, layout, s, rear) => {
  try { run(w, l, d, r, layout, s, rear); } catch (error) { return error.message; }
  return null;
};
const close = (actual, expected, tolerance, label) => {
  assert.ok(Math.abs(actual - expected) <= tolerance, label + ': ' + actual + ' vs ' + expected);
};
const toRad = (degrees) => degrees * Math.PI / 180;

// ---- Independent circle oracle: polar placement measured from the screen wall.
function oracle(width, length, distance, radius, layout, surround, rear) {
  const defs = [
    ['L', -C.FRONT_AZIMUTH, 'front'],
    ['C', 0, 'front'],
    ['R', C.FRONT_AZIMUTH, 'front'],
    ['Ls', -surround, 'surround'],
    ['Rs', surround, 'surround']
  ];
  if (layout === '7.1') defs.push(['Lrs', -rear, 'rear'], ['Rrs', rear, 'rear']);
  const speakers = defs.map(([key, azimuth]) => {
    const x = radius * Math.sin(toRad(azimuth));
    const y = distance - radius * Math.cos(toRad(azimuth));
    const inside = Math.abs(x) <= width / 2 + 1e-9 && y >= -1e-9 && y <= length + 1e-9;
    return { key, azimuth, x, y, inside };
  });
  const outside = speakers.filter((speaker) => !speaker.inside).length;
  const maxX = speakers.reduce((max, speaker) => Math.max(max, Math.abs(speaker.x)), 0);
  const maxY = speakers.reduce((max, speaker) => Math.max(max, speaker.y), 0);
  return {
    count: speakers.length,
    insideCount: speakers.length - outside,
    outsideCount: outside,
    minWidth: 2 * maxX,
    minDepth: maxY,
    speakers
  };
}

// ---- Default five-speaker ring: 6 m by 6.2 m room, seat 3 m in, 3 m circle.
const five = run('6', '6.2', '3', '3', '5.1', '110', '145');
const fiveOracle = oracle(6, 6.2, 3, 3, '5.1', 110, 145);
assert.equal(five.count, 5, 'five speakers');
assert.equal(five.insideCount, 5, 'all inside');
assert.equal(five.outsideCount, 0, 'none outside');
assert.equal(five.headline, 'All 5 speakers fit', 'headline');
assert.match(five.summary, /^5\.1 on a 3\.00 m circle/, 'summary names the layout and circle');
assert.match(five.summary, /front pair spans 3\.00 m/, 'summary names the front span');
assert.match(five.summary, /surround pair 5\.64 m/, 'summary names the surround span');
assert.deepEqual(five.warnings, [], 'the default plan raises no warning');
close(five.minWidth, 5.638155724715451, 1e-12, 'minimum width');
close(five.minDepth, 4.026060429977006, 1e-12, 'minimum depth');
close(five.speakers[0].x, -1.5, 1e-12, 'left speaker x');
close(five.speakers[0].y, 0.401923788646684, 1e-12, 'left speaker y');
close(five.speakers[1].y, 0, 1e-12, 'centre sits on the screen wall');
close(five.speakers[4].x, 2.8190778623577253, 1e-12, 'right surround x');
close(five.speakers[4].y, 4.026060429977006, 1e-12, 'right surround y');
for (let index = 0; index < five.speakers.length; index += 1) {
  const speaker = five.speakers[index];
  const expected = fiveOracle.speakers[index];
  assert.equal(speaker.key, expected.key, 'speaker order ' + index);
  close(speaker.x, expected.x, 1e-12, expected.key + ' x');
  close(speaker.y, expected.y, 1e-12, expected.key + ' y');
  close(speaker.azimuth, expected.azimuth, 1e-12, expected.key + ' azimuth');
  // Every listener-level speaker is exactly one radius from the seat.
  const reach = Math.hypot(speaker.x, speaker.y - 3);
  close(reach, 3, 1e-12, expected.key + ' distance from the seat');
}
// The pairs mirror one another about the centre line.
for (const [left, right] of [[0, 2], [3, 4]]) {
  close(five.speakers[left].x, -five.speakers[right].x, 1e-12, 'pair mirror x');
  close(five.speakers[left].y, five.speakers[right].y, 1e-12, 'pair mirror y');
}
assert.equal(five.speakers[0].statusText, 'inside', 'inside status text');
assert.equal(five.speakers[0].offsetText, '1.50 m left', 'offset text');
assert.equal(five.speakers[1].offsetText, 'centre line', 'centre offset text');
assert.equal(five.speakers[4].azimuthText, '110\u00b0 right', 'azimuth text');
assert.equal(five.speakers[2].azimuthText, '30\u00b0 right', 'front azimuth text');
assert.equal(C.formatAzimuth(-30), '30\u00b0 left', 'left azimuth text');
assert.equal(C.formatAzimuth(0), '0\u00b0 centre', 'centre azimuth text');

// ---- Seven-speaker ring adds the rear pair at the chosen azimuth.
const seven = run('6', '6.2', '3', '3', '7.1', '90', '145');
assert.equal(seven.count, 7, 'seven speakers');
assert.equal(seven.headline, 'All 7 speakers fit', 'seven headline');
close(seven.speakers[5].azimuth, -145, 1e-12, 'left rear azimuth');
close(seven.speakers[5].x, -1.720729309, 1e-9, 'left rear x');
close(seven.speakers[5].y, 5.457456132866975, 1e-12, 'left rear y');
close(seven.minDepth, 5.457456132866975, 1e-12, 'seven minimum depth');
close(seven.minWidth, 6, 1e-12, 'seven minimum width is set by the side pair');
assert.match(seven.summary, /the side pair 6\.00 m/, 'seven summary names the side pair');
for (const speaker of seven.speakers) {
  close(Math.hypot(speaker.x, speaker.y - 3), 3, 1e-12, speaker.key + ' stays on the ring');
}

// ---- The reported minimum room is exactly the room that just holds the ring.
const shapes = [];
for (const width of [4, 6, 9]) {
  for (const radius of [1.5, 2, 3]) {
    for (const surround of [90, 110, 120, 150]) {
      shapes.push([width, 8, 3, radius, '5.1', surround, 145]);
    }
  }
}
shapes.push([6, 7, 3.4, 3.2, '7.1', 95, 140], [5, 6, 2.5, 2.2, '7.1', 80, 155]);
let sweeps = 0;
for (const args of shapes) {
  const result = run(...args.map(String));
  const expect = oracle(...args);
  close(result.minWidth, expect.minWidth, 1e-12, 'sweep minimum width');
  close(result.minDepth, expect.minDepth, 1e-12, 'sweep minimum depth');
  assert.equal(result.count, expect.count, 'sweep count');
  assert.equal(result.insideCount, expect.insideCount, 'sweep inside count');
  const exactWidth = run(String(result.minWidth), String(result.minDepth), ...args.slice(2).map(String));
  assert.equal(exactWidth.outsideCount, 0, 'the exact minimum box holds the ring');
  const shortWidth = run(String(result.minWidth - 0.001), String(result.minDepth), ...args.slice(2).map(String));
  assert.ok(shortWidth.outsideCount >= 2, 'a millimetre less width pushes a pair out');
  const exactDepth = run(String(result.minWidth), String(result.minDepth), ...args.slice(2).map(String));
  assert.equal(exactDepth.outsideCount, 0, 'the exact minimum depth holds the ring');
  const shortDepth = run(String(result.minWidth), String(result.minDepth - 0.001), ...args.slice(2).map(String));
  assert.ok(shortDepth.outsideCount >= 2, 'a millimetre less depth pushes a pair out');
  sweeps += 1;
}
assert.ok(sweeps >= 38, 'the sweep covered every shape');

// ---- The surround pair moves backwards as its azimuth grows.
let previous = -Infinity;
for (let surround = 60; surround <= 170; surround += 10) {
  const result = run('8', '9', '3', '3', '5.1', String(surround), '145');
  assert.ok(result.speakers[3].y > previous, 'surround y rises with the azimuth');
  previous = result.speakers[3].y;
}

// ---- Warnings name the condition.
const narrow = run('4.2', '5.6', '3', '3', '5.1', '110', '145');
assert.equal(narrow.headline, '3 of 5 speakers fit', 'narrow headline');
assert.equal(narrow.outsideCount, 2, 'the surround pair falls outside');
assert.match(narrow.warnings[0], /^Left surround and Right surround sit outside the room\./,
  'outside warning names the pair');
assert.match(narrow.warnings[0], /needs at least 5\.64 m of width and 4\.03 m of depth/,
  'outside warning states the room the ring needs');
const tightBand = run('6', '6.2', '3', '3', '5.1', '95', '145');
assert.ok(tightBand.warnings.some((text) => /100\u2013120\u00b0 band ITU-R BS\.775/.test(text)),
  'the 5.1 surround band is checked');
const sideBand = run('7', '8', '3', '3', '7.1', '115', '145');
assert.ok(sideBand.warnings.some((text) => /80\u2013110\u00b0 band/.test(text)),
  'the 7.1 side band is checked');
const rearBand = run('7', '8', '3', '3', '7.1', '90', '120');
assert.ok(rearBand.warnings.some((text) => /130\u2013155\u00b0 band/.test(text)),
  'the 7.1 rear band is checked');
const shallow = run('6', '3.5', '3', '3', '5.1', '110', '145');
assert.ok(shallow.warnings.some((text) => /no room behind it/.test(text)),
  'a seat at the back wall is reported');
const wallHugger = run(String(2 * 2.819077862 + 0.1), '6.2', '3', '3', '5.1', '110', '145');
assert.ok(wallHugger.warnings.some((text) => /0\.05 m from the nearest wall/.test(text)),
  'a surround almost touching the wall is reported');
const throughWall = run('7', '7.5', '2.8', '3', '7.1', '95', '150');
assert.equal(throughWall.outsideCount, 1, 'the centre is pushed behind the screen wall');
assert.equal(throughWall.speakers[1].inside, false, 'the centre is the speaker outside');

// ---- Parse contract and refusal messages.
assert.equal(C.parseWidth(' 6 '), 6);
assert.equal(C.parseLength('6.2'), 6.2);
assert.equal(C.parseDistance('0.3'), 0.3);
assert.equal(C.parseRadius('30'), 30);
assert.equal(C.parseSurround('45'), 45);
assert.equal(C.parseRear('180'), 180);
assert.equal(C.parseLayout('7.1'), '7.1');
assert.equal(C.fixed2(4.02606), '4.03');
assert.equal(C.formatMetres(5.6381557247), '5.64 m');
assert.equal(C.formatDegrees(109.96), '110\u00b0');
assert.equal(failure('', '6.2', '3', '3', '5.1', '110', '145'), 'Enter the room width.');
assert.equal(failure('6m', '6.2', '3', '3', '5.1', '110', '145'),
  'Enter the room width as a number, without units.');
assert.equal(failure('0.5', '6.2', '3', '3', '5.1', '110', '145'),
  'The room width must be between 1 and 60.');
assert.equal(failure('6', '61', '3', '3', '5.1', '110', '145'),
  'The room length must be between 1 and 60.');
assert.equal(failure('6', '6.2', '0.2', '3', '5.1', '110', '145'),
  'The seat distance must be between 0.3 and 30.');
assert.equal(failure('6', '6.2', '3', '31', '5.1', '110', '145'),
  'The speaker circle radius must be between 0.3 and 30.');
assert.equal(failure('6', '6.2', '3', '3', '9.1', '110', '145'),
  'Choose the 5.1 or the 7.1 layout.');
assert.equal(failure('6', '6.2', '3', '3', '5.1', '44', '145'),
  'The surround azimuth must be between 45 and 170.');
assert.equal(failure('6', '6.2', '3', '3', '5.1', '171', '145'),
  'The surround azimuth must be between 45 and 170.');
assert.equal(failure('6', '6.2', '3', '3', '7.1', '90', '89'),
  'The rear azimuth must be between 90 and 180.');
assert.equal(failure('6', '6.2', '3', '3', '7.1', '90', '181'),
  'The rear azimuth must be between 90 and 180.');
assert.equal(failure('6', '6.2', '3', '3', '5.1', '110', 'abc'), null,
  'the rear azimuth is not read for a 5.1 layout');

// ---- Catalog record and replay.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(record.category, 'Audio');
assert.equal(record.subcategory, 'Planning');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.ok(record.description.length > 80, 'description is descriptive');
assert.ok(record.method.includes('x = r\u00b7sin \u03b8'), 'method states the horizontal placement');
assert.ok(record.method.includes('y = d \u2212 r\u00b7cos \u03b8'), 'method states the depth placement');
assert.ok(record.method.includes('2\u00b7max|x|'), 'method states the required width');
assert.ok(record.method.includes('browser'), 'method documents local execution');
assert.equal(record.sources.length, 2, 'two cited references');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'every source has an https URL');
  assert.ok(source.title.length > 60, 'the source title names the reference');
}
assert.match(record.sources[0].url, /dolby\.com/, 'the first source is the Dolby installation guide');
assert.match(record.sources[1].url, /itu\.int/, 'the second source is ITU-R BS.775');
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(record.testCases.length, 25, 'catalog case count');
assert.equal(kinds('golden'), 7, 'seven golden cases');
assert.equal(kinds('boundary'), 7, 'seven boundary cases');
assert.equal(kinds('validation'), 11, 'eleven validation cases');

let checked = 0;
for (const testCase of record.testCases) {
  const input = testCase.input;
  const args = [input.width, input.length, input.distance, input.radius,
    input.layout, input.surround, input.rear];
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
    const exact = ['count', 'insideCount', 'outsideCount'].includes(key);
    const tolerance = exact ? 0 : 1e-8 * Math.max(1, Math.abs(expected));
    close(actual[key], expected, tolerance, testCase.name + ' ' + key);
    checked += 1;
  }
  assert.equal(actual.headline, actual.outsideCount
    ? actual.insideCount + ' of ' + actual.count + ' speakers fit'
    : 'All ' + actual.count + ' speakers fit', testCase.name + ' headline');
  assert.equal(actual.speakers.length, actual.count, testCase.name + ' speaker rows');
}
assert.ok(checked > 60, 'the replay checked the numeric fields');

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
for (const tag of ['audio', 'home-theater', 'surround-sound', 'speaker-layout', 'planning']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
assert.equal(catalog.tools.length, 3105, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2843, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Audio').length, 81, 'Audio records');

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
for (const field of ['width', 'length', 'distance', 'radius', 'layout', 'surround', 'rear']) {
  assert.ok(new RegExp('<label for="' + field + '">').test(html), 'the ' + field + ' field has a label');
}
assert.ok(/value="6"/.test(html) && /value="110"/.test(html) && /value="145"/.test(html),
  'defaults are in the markup');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/<caption>/.test(html) && /<th scope="col">/.test(html), 'the table is described');
assert.ok(/<th scope="row">/.test(html) || /scope = "row"|\.scope = "row"/.test(html), 'the rows are headed');
assert.ok(/role="img"/.test(html), 'the plan is described as an image');
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|https?:\/\//.test(html.replace(/http:\/\/www\.w3\.org\/2000\/svg/g, '')),
  'no network, storage or external URL');
assert.ok(!/<script[^>]+src="(?!\/assets\/)/.test(html), 'scripts are local');
assert.ok(!/on(click|input|change|submit)=/.test(html), 'no inline event handlers');
assert.ok(!/innerHTML|outerHTML|document\.write|eval\(|new Function/.test(html), 'no HTML sinks or eval');

console.log('surround speaker layout: ' + checked + ' numeric fields, ' + sweeps + ' sweep shapes');
