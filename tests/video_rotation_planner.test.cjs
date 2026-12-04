/* Video rotation: an independent geometry model, an exhaustive rotation x mirror
   sweep, catalog replay, and the page's offline contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'video-rotation-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* video-rotation-core:start */';
const endMarker = '/* video-rotation-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|fetch\(|localStorage|navigator\./.test(core), 'the core stays free of DOM and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = VideoRotationCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.solve(input));
const failure = (input) => {
  try { C.solve(input); } catch (error) { return error.message; }
  return null;
};

const DEFAULTS = { width: '1920', height: '1080', rotation: '90', mirror: 'none' };
const MIRRORS = ['none', 'horizontal', 'vertical', 'both'];
const ROTATIONS = [0, 90, 180, 270];
const LABELS = {
  none: 'None',
  horizontal: 'Horizontal (left to right)',
  vertical: 'Vertical (top to bottom)',
  both: 'Both directions'
};

// ---- Independent model: transpose the frame, reduce the sides, then chain the filters.
function gcd(a, b) {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y) { const t = x % y; x = y; y = t; }
  return x || 1;
}
function oracle(input) {
  const pick = (key) => String(input[key] == null ? DEFAULTS[key] : input[key]);
  const width = Number(pick('width'));
  const height = Number(pick('height'));
  const rotation = Number(pick('rotation'));
  const mirror = pick('mirror');
  const quarter = rotation === 90 || rotation === 270;
  const displayWidth = quarter ? height : width;
  const displayHeight = quarter ? width : height;
  const divisor = gcd(displayWidth, displayHeight);
  const aspect = (displayWidth / divisor) + ':' + (displayHeight / divisor);
  const orientation = displayWidth > displayHeight ? 'landscape'
    : displayWidth < displayHeight ? 'portrait' : 'square';
  const filters = [];
  if (rotation === 90) filters.push('transpose=1');
  if (rotation === 180) filters.push('hflip', 'vflip');
  if (rotation === 270) filters.push('transpose=2');
  if (mirror === 'horizontal' || mirror === 'both') filters.push('hflip');
  if (mirror === 'vertical' || mirror === 'both') filters.push('vflip');
  const odd = [];
  if (displayWidth % 2) odd.push('Width is odd (' + displayWidth + ' px); pad to ' + (displayWidth + 1) + ' px before encoding');
  if (displayHeight % 2) odd.push('Height is odd (' + displayHeight + ' px); pad to ' + (displayHeight + 1) + ' px before encoding');
  return {
    width, height, rotation, mirror,
    mirrorLabel: LABELS[mirror],
    swapped: quarter,
    displayWidth, displayHeight, aspect, orientation,
    pixels: width * height,
    evenOk: odd.length === 0,
    evenCheck: odd.length ? odd.join('; ') + '.' : 'Both sides even \u2014 accepted by common encoders.',
    filter: filters.length ? filters.join(',') : 'none',
    headline: displayWidth + ' \u00d7 ' + displayHeight,
    subline: aspect + ' ' + orientation
  };
}
const near = (actual, expected, message, tolerance = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), message + ' (' + actual + ' vs ' + expected + ')');

// ---- The default example, pinned by hand: a 16:9 camera clip shown portrait.
const base = run({});
assert.equal(base.headline, '1080 \u00d7 1920', 'a 90 degree turn swaps the sides');
assert.equal(base.subline, '9:16 portrait', 'the default aspect and orientation');
assert.equal(base.displayWidth, 1080, 'displayed width is the stored height');
assert.equal(base.displayHeight, 1920, 'displayed height is the stored width');
assert.equal(base.pixels, 2073600, '1920 x 1080 pixels are kept');
assert.equal(base.filter, 'transpose=1', '90 degrees clockwise is transpose=1');
assert.equal(base.mirrorLabel, 'None', 'the default mirror label');
assert.equal(base.rotation, 90, 'the default rotation');
assert.equal(base.mirror, 'none', 'the default mirror');
assert.equal(base.swapped, true, 'a quarter turn swaps the axes');
assert.equal(base.evenOk, true, 'both displayed sides are even');

// ---- No rotation and the other quarter turns.
const upright = run({ rotation: '0' });
assert.equal(upright.headline, '1920 \u00d7 1080', 'no rotation keeps the frame');
assert.equal(upright.subline, '16:9 landscape', 'landscape 16:9');
assert.equal(upright.filter, 'none', 'no filter needed without a turn or mirror');
const half = run({ rotation: '180' });
assert.equal(half.headline, '1920 \u00d7 1080', 'a half turn keeps the dimensions');
assert.equal(half.filter, 'hflip,vflip', 'a half turn is both flips');
const threeQuarter = run({ rotation: '270', width: '3840', height: '2160' });
assert.equal(threeQuarter.headline, '2160 \u00d7 3840', '270 degrees also swaps the sides');
assert.equal(threeQuarter.filter, 'transpose=2', '270 degrees clockwise is transpose=2');
assert.equal(threeQuarter.subline, '9:16 portrait', 'UHD turned portrait');

// ---- Mirrors are appended after the rotation, in that order.
assert.equal(run({ mirror: 'horizontal' }).filter, 'transpose=1,hflip', 'horizontal mirror after a quarter turn');
assert.equal(run({ mirror: 'vertical' }).filter, 'transpose=1,vflip', 'vertical mirror after a quarter turn');
assert.equal(run({ mirror: 'both' }).filter, 'transpose=1,hflip,vflip', 'both mirrors after a quarter turn');
assert.equal(run({ rotation: '0', mirror: 'horizontal' }).filter, 'hflip', 'a mirror alone needs no transpose');
assert.equal(run({ rotation: '270', mirror: 'horizontal' }).filter, 'transpose=2,hflip', 'mirror after 270 degrees');
assert.equal(run({ rotation: '180', mirror: 'both' }).filter, 'hflip,vflip,hflip,vflip', 'the chain is composed literally');

// ---- Pixel count and the aspect invariant survive every rotation and mirror.
for (const rotation of ROTATIONS) {
  for (const mirror of MIRRORS) {
    const result = run({ rotation: String(rotation), mirror, width: '1440', height: '1080' });
    assert.equal(result.pixels, 1440 * 1080, 'pixels unchanged at ' + rotation + '/' + mirror);
    assert.equal(result.displayWidth * result.displayHeight, 1440 * 1080, 'area unchanged at ' + rotation + '/' + mirror);
    assert.equal(result.orientation, rotation === 0 || rotation === 180 ? 'landscape' : 'portrait',
      'orientation at ' + rotation + '/' + mirror);
    assert.equal(result.mirrorLabel, LABELS[mirror], 'mirror label at ' + rotation + '/' + mirror);
  }
}

// ---- A half turn twice returns the stored frame; a quarter turn and its inverse differ.
const roundTrip = run({ rotation: '90', width: '853', height: '480' });
assert.equal(roundTrip.displayHeight, 853, 'an odd stored width becomes the displayed height');
assert.equal(roundTrip.aspect, '480:853', 'reduced aspect with no common divisor');
assert.equal(roundTrip.evenOk, false, 'the odd displayed height is flagged');
assert.equal(roundTrip.evenCheck, 'Height is odd (853 px); pad to 854 px before encoding.', 'the odd side names the next even pixel');
const bothOdd = run({ rotation: '0', width: '641', height: '481' });
assert.equal(bothOdd.evenCheck,
  'Width is odd (641 px); pad to 642 px before encoding; Height is odd (481 px); pad to 482 px before encoding.',
  'both odd sides are reported');
const tiny = run({ rotation: '0', width: '16', height: '16' });
assert.equal(tiny.headline, '16 \u00d7 16', 'the smallest frame');
assert.equal(tiny.subline, '1:1 square', 'a square frame');
assert.equal(tiny.pixels, 256, '16 x 16 pixels');
const huge = run({ width: '16384', height: '16384' });
assert.equal(huge.pixels, 268435456, 'the largest frame');
assert.equal(huge.subline, '1:1 square', 'the largest frame is square');
const thin = run({ width: '16384', height: '16' });
assert.equal(thin.headline, '16 \u00d7 16384', 'an extreme frame after a quarter turn');
assert.equal(thin.subline, '1:1024 portrait', 'the extreme aspect reduces to 1:1024');

// ---- Seeded sweep over sizes, rotations and mirrors against the independent model.
let seed = 20261204;
function random() {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
}
let compared = 0;
for (let trial = 0; trial < 320; trial += 1) {
  const rotation = ROTATIONS[trial % 4];
  const mirror = MIRRORS[(trial >> 2) % 4];
  const width = 16 + Math.floor(random() * 4000);
  const height = 16 + Math.floor(random() * 4000);
  const input = { width: String(width), height: String(height), rotation: String(rotation), mirror };
  const result = run(input);
  const model = oracle(input);
  assert.equal(result.displayWidth, model.displayWidth, 'display width in trial ' + trial);
  assert.equal(result.displayHeight, model.displayHeight, 'display height in trial ' + trial);
  assert.equal(result.aspect, model.aspect, 'aspect in trial ' + trial);
  assert.equal(result.orientation, model.orientation, 'orientation in trial ' + trial);
  assert.equal(result.filter, model.filter, 'filter in trial ' + trial);
  assert.equal(result.evenCheck, model.evenCheck, 'encoder check in trial ' + trial);
  assert.equal(result.headline, model.headline, 'headline in trial ' + trial);
  assert.equal(result.subline, model.subline, 'subline in trial ' + trial);
  near(result.pixels, model.pixels, 'pixels in trial ' + trial);
  compared += 1;
}
assert.equal(compared, 320, 'the sweep compared every trial');

// ---- Refusals, pinned by exact message.
const refusals = [
  [{ width: '' }, 'Stored width must be a whole number of pixels from 16 to 16384.'],
  [{ width: '1920x' }, 'Stored width must be a whole number of pixels from 16 to 16384.'],
  [{ width: '15' }, 'Stored width must be a whole number of pixels from 16 to 16384.'],
  [{ width: '19.5' }, 'Stored width must be a whole number of pixels from 16 to 16384.'],
  [{ width: '-1920' }, 'Stored width must be a whole number of pixels from 16 to 16384.'],
  [{ height: '' }, 'Stored height must be a whole number of pixels from 16 to 16384.'],
  [{ height: '16385' }, 'Stored height must be a whole number of pixels from 16 to 16384.'],
  [{ rotation: '45' }, 'Rotation must be 0, 90, 180 or 270 degrees.'],
  [{ rotation: 'ninety' }, 'Rotation must be 0, 90, 180 or 270 degrees.'],
  [{ mirror: 'diagonal' }, 'Mirror must be none, horizontal, vertical or both.']
];
for (const [input, message] of refusals) {
  assert.equal(failure(input), message, JSON.stringify(input));
}

// ---- Catalog replay: every case in the shipped record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(entry.category, 'Video', 'category');
assert.equal(entry.subcategory, 'Planning', 'subcategory');
assert.equal(entry.risk, 'low', 'risk');
assert.equal(entry.maturity, 'draft', 'maturity');
assert.equal(entry.listed, true, 'listed');
assert.ok(entry.method.length > 1200, 'the method explains the geometry and its limits');
assert.equal(entry.sources.length, 1, 'one source');
assert.equal(entry.sources[0].url, 'https://ffmpeg.org/ffmpeg-filters.html#transpose', 'the transpose filter reference');
assert.ok(entry.testCases.length >= 28, 'the catalog ships the full case set');
const kinds = (kind) => entry.testCases.filter((testCase) => testCase.kind === kind).length;
assert.ok(kinds('golden') >= 12, 'golden cases');
assert.ok(kinds('boundary') >= 6, 'boundary cases');
assert.ok(kinds('validation') >= 9, 'validation cases');
for (const testCase of entry.testCases) {
  if (testCase.expected.expectedError) {
    assert.equal(failure(testCase.input), testCase.expected.expectedError, testCase.name);
    continue;
  }
  const result = run(testCase.input);
  for (const [key, value] of Object.entries(testCase.expected)) {
    if (typeof value === 'number') {
      near(result[key], value, testCase.name + ' ' + key, 1e-9);
    } else {
      assert.deepEqual(result[key], value, testCase.name + ' ' + key);
    }
  }
}

// ---- Uniqueness: no other record claims this slug, name, alias or capability.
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
for (const tag of ['video', 'rotation', 'orientation', 'geometry', 'planning', 'ffmpeg']) {
  assert.ok(entry.tags.includes(tag), 'new tag present: ' + tag);
}
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const haystack = [tool.slug, tool.name, tool.description, (tool.aliases || []).join(' '), tool.method || '']
    .join(' ').toLowerCase();
  assert.ok(!/video rotation|rotate (a )?video|video orientation|display_rotation|transpose=/.test(haystack),
    'no duplicate capability: ' + tool.slug);
}

// ---- The page stays self-contained, offline and keyboard accessible.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'page must not use the network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'page must not load remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'page must not load remote styles');
assert.ok(!/https?:\/\//.test(html), 'page must not link off-site');
assert.ok(html.includes('<form id="rotation-form"'), 'form missing');
assert.ok(html.includes('<div id="site-header"></div>'), 'shared header hook missing');
assert.ok(html.includes('aria-live="polite"'), 'result region must be announced');
assert.ok(html.includes('role="alert"'), 'error region must be announced');
for (const id of ['frame-width', 'frame-height', 'rotation', 'mirror']) {
  assert.ok(html.includes('id="' + id + '"'), 'control ' + id + ' missing');
  assert.ok(new RegExp('<label[^>]+for="' + id + '"').test(html), 'label for ' + id + ' missing');
}
for (const value of ['value="0"', 'value="90"', 'value="180"', 'value="270"', 'value="none"', 'value="horizontal"', 'value="vertical"', 'value="both"']) {
  assert.ok(html.includes(value), 'option ' + value + ' missing');
}
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'page must not use inline event handlers');
assert.ok(!/type="hidden"/i.test(html), 'no hidden inputs');
assert.equal((html.match(/<button /g) || []).length, 2, 'one action and one copy button');
assert.ok(!/autocomplete="on"/.test(html), 'inputs are not autocompleted');
const ids = Array.from(html.matchAll(/\sid="([^"]+)"/g), (match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'no duplicate ids');

console.log('video rotation: ' + entry.testCases.length + ' catalog cases, '
  + compared + ' frames compared with an independent model, '
  + refusals.length + ' refusals and the offline contract pass');
