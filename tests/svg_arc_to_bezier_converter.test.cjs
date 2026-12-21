/* Regression checks for the SVG Arc to Bezier Converter: the catalog cases, the
   SVG 1.1 Appendix F.6.5 endpoint-to-center conversion, the cubic approximation,
   the degenerate cases, the refusals and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'svg-arc-to-bezier-converter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* svg-arc-to-bezier-core:start */');
const endMarker = '/* svg-arc-to-bezier-core:end */';
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|fetch\(|localStorage|XMLHttpRequest/.test(core),
  'the core stays free of DOM, storage and network access');

const sandbox = { Math, Number, String, Object, JSON, RegExp, Array, Error, isFinite, module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = SvgArcToBezierCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');

const plain = (value) => JSON.parse(JSON.stringify(value));
const near = (actual, expected, tolerance, label) =>
  assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)),
    `${label}: ${actual} vs ${expected}`);
const absNear = (actual, expected, tolerance, label) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} vs ${expected}`);
const failure = (input) => {
  try { C.convert(input); } catch (error) { return error; }
  return null;
};

// ---- Exported contract.
assert.deepEqual(Object.keys(C).sort(),
  ['DEFAULTS', 'LIMITS', 'MAX_COORDINATE', 'MAX_ROTATION', 'convert', 'format', 'round3']);
assert.deepEqual(plain(C.DEFAULTS),
  { x1: 0, y1: 0, x2: 100, y2: 0, rx: 50, ry: 50, rotate: 0, largeArc: 0, sweep: 1 });
assert.equal(C.MAX_COORDINATE, 10000);
assert.equal(C.MAX_ROTATION, 360);
assert.equal(Object.keys(C.LIMITS).length, 7);

// ---- The formatter rounds half up to thousandths and strips trailing zeros.
assert.equal(C.format(0), '0');
assert.equal(C.format(-0), '0');
assert.equal(C.format(50), '50');
assert.equal(C.format(10000), '10000');
assert.equal(C.format(-27.614), '-27.614');
assert.equal(C.format(27.6144), '27.614');
assert.equal(C.format(27.6145), '27.615');
assert.equal(C.format(0.0004), '0');
assert.equal(C.format(-0.0004), '0');
assert.equal(C.format(1 / 3), '0.333');
assert.equal(C.format(0.5), '0.5');
assert.equal(C.format(-150), '-150');
assert.equal(C.round3(50), 50);
assert.equal(C.round3(1.0005), 1.001);

// ---- Catalog record.
assert.equal(record.name, 'SVG Arc to B\u00e9zier Converter');
assert.equal(record.category, 'Design', 'category');
assert.equal(record.subcategory, 'Conversion', 'subcategory');
assert.equal(record.risk, 'low', 'risk');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.legacyCategory, null);
assert.ok(record.icon && record.icon.length > 0, 'an icon is set');
assert.equal(new Set(record.tags).size, record.tags.length, 'duplicate tags');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'duplicate aliases');
assert.ok(record.added.startsWith('2026-12-20'), 'added on release day');
assert.ok(record.method.length > 1500, 'method documents the model and its limits');
for (const phrase of ['Appendix F.6.5', 'F.6.6', 'endpoint', 'atan2', 'large-arc', 'sweep',
  '90 degrees', '4/3', '0.027%', 'zero radius', 'three decimals', 'four']) {
  assert.ok(record.method.includes(phrase), 'method names ' + phrase);
}
assert.ok(record.guidance && record.guidance.length > 80 && record.guidance.length < 420,
  'the guidance is written out and stays short');
assert.ok(!/bearer|feedback/i.test(JSON.stringify(record)), 'no feedback identifiers');
assert.equal(record.sources.length, 3);
assert.ok(record.sources.some((source) => source.url === 'https://www.w3.org/TR/SVG11/implnote.html'),
  'the SVG 1.1 implementation notes are cited');
assert.ok(record.sources.some((source) => source.url === 'https://www.w3.org/TR/SVG2/paths.html'),
  'SVG 2 Paths is cited');
assert.ok(record.sources.some((source) => source.url === 'https://developer.mozilla.org/en-US/docs/Web/SVG/Reference/Attribute/d'),
  'the MDN d attribute reference is cited');
assert.ok(record.sources.every((source) => source.title.length > 45 && /^https:\/\//.test(source.url)),
  'every source carries a specific title and an https URL');
assert.equal(record.testCases.length, 33, 'catalog case count');
assert.equal(record.testCases.filter((item) => item.kind === 'golden').length, 12);
assert.equal(record.testCases.filter((item) => item.kind === 'boundary').length, 7);
assert.equal(record.testCases.filter((item) => item.kind === 'validation').length, 14);
assert.ok(record.testCases.every((item) => item.expected && typeof item.expected === 'object'));

// ---- Uniqueness: one record, one page, and nothing else claims an arc-to-curve converter.
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1);
assert.equal(catalog.tools.filter((tool) => tool.name === record.name).length, 1);
const rivals = catalog.tools.filter((tool) => /svg arc|elliptical arc|arc-to-bezier|arc to bezier|center parameterization/i
  .test([tool.slug, tool.name, tool.description, (tool.aliases || []).join(' ')].join(' ')));
assert.deepEqual(rivals.map((tool) => tool.slug), [slug], 'only the new record converts an SVG arc');
const others = catalog.tools.filter((tool) => tool.slug !== slug);
const aliasOwners = new Map();
for (const tool of others) for (const alias of (tool.aliases || [])) aliasOwners.set(alias.toLowerCase(), tool.slug);
for (const alias of record.aliases) assert.ok(!aliasOwners.has(alias.toLowerCase()), 'alias reused: ' + alias);
const tagSets = new Set(others.map((tool) => (tool.tags || []).slice().sort().join('|')));
assert.ok(!tagSets.has(record.tags.slice().sort().join('|')), 'the tag set is reused');
const conversions = JSON.parse(fs.readFileSync(path.join(root, 'data/generated-conversion-tools.json'), 'utf8'));
assert.ok(JSON.stringify(conversions).indexOf(slug) === -1, 'not a conversion redirect');
const workbenches = JSON.parse(fs.readFileSync(path.join(root, 'data/formula-workbenches.json'), 'utf8'));
assert.ok(JSON.stringify(workbenches).indexOf(slug) === -1, 'not a formula workbench');

// ---- Counts the release ships.
assert.equal(catalog.tools.length, 3127, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, 2865, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Design').length, 82, 'Design count');

// ---- Path helpers: parse the generated d back into cubic segments and sample them.
function parsePath(d) {
  const tokens = d.match(/[MLC]|-?\d+(?:\.\d+)?/g);
  assert.equal(tokens[0], 'M', 'path starts with M');
  const startPoint = [Number(tokens[1]), Number(tokens[2])];
  const segments = [];
  let i = 3;
  let current = startPoint;
  while (i < tokens.length) {
    assert.equal(tokens[i], 'C', 'only C segments follow M');
    const n = tokens.slice(i + 1, i + 7).map(Number);
    assert.equal(n.length, 6, 'six numbers per cubic');
    assert.ok(n.every(Number.isFinite), 'finite control points');
    segments.push({ p0: current, c1: [n[0], n[1]], c2: [n[2], n[3]], p1: [n[4], n[5]] });
    current = [n[4], n[5]];
    i += 7;
  }
  return { startPoint, segments, endPoint: current };
}
function cubicAt(seg, t) {
  const mt = 1 - t;
  const x = mt ** 3 * seg.p0[0] + 3 * mt * mt * t * seg.c1[0] + 3 * mt * t * t * seg.c2[0] + t ** 3 * seg.p1[0];
  const y = mt ** 3 * seg.p0[1] + 3 * mt * mt * t * seg.c1[1] + 3 * mt * t * t * seg.c2[1] + t ** 3 * seg.p1[1];
  return [x, y];
}
function pathAt(segments, u) {
  const f = Math.min(Math.max(u, 0), 1) * segments.length;
  let index = Math.floor(f);
  if (index >= segments.length) index = segments.length - 1;
  return cubicAt(segments[index], f - index);
}
function radialError(segments, result, rotateDeg) {
  const phi = rotateDeg * Math.PI / 180;
  const cphi = Math.cos(phi), sphi = Math.sin(phi);
  let worst = 0;
  for (const seg of segments) {
    for (let k = 0; k <= 40; k++) {
      const [x, y] = cubicAt(seg, k / 40);
      const lx = cphi * (x - result.cx) + sphi * (y - result.cy);
      const ly = -sphi * (x - result.cx) + cphi * (y - result.cy);
      const r = Math.hypot(lx / result.rx, ly / result.ry);
      worst = Math.max(worst, Math.abs(r - 1));
    }
  }
  return worst;
}
function ellipsePoint(result, rotateDeg, angleRad) {
  const phi = rotateDeg * Math.PI / 180;
  const cphi = Math.cos(phi), sphi = Math.sin(phi);
  const ct = Math.cos(angleRad), st = Math.sin(angleRad);
  return [
    result.cx + result.rx * ct * cphi - result.ry * st * sphi,
    result.cy + result.rx * ct * sphi + result.ry * st * cphi,
  ];
}
function inputNumbers(input) {
  return {
    x1: Number(input.x1), y1: Number(input.y1), x2: Number(input.x2), y2: Number(input.y2),
    rotate: Number(input.rotate),
  };
}

// ---- Every catalog case replays against the page core, then the path geometry is checked.
let fieldsChecked = 0;
for (const testCase of record.testCases) {
  const label = testCase.name;
  const want = testCase.expected;
  const input = testCase.input || {};
  if (want.expectedError) {
    assert.throws(() => C.convert(input), (error) => {
      assert.equal(error.message, want.expectedError, `${label}: wrong refusal`);
      assert.equal(error.field, want.expectedField, `${label}: wrong field`);
      assert.equal(error.code, want.expectedCode, `${label}: wrong code`);
      return true;
    }, `${label}: expected a refusal`);
    continue;
  }
  const result = C.convert(input);
  for (const [key, expected] of Object.entries(want)) {
    const actual = result[key];
    if (typeof expected === 'number' && typeof actual === 'number') {
      near(actual, expected, 1e-9, `${label}: ${key}`);
    } else {
      assert.equal(actual, expected, `${label}: ${key}`);
    }
    fieldsChecked += 1;
  }
  const nums = inputNumbers(input);
  if (result.kind === 'line') {
    assert.match(result.d, /^M [^ ]+ [^ ]+ L [^ ]+ [^ ]+$/, `${label}: line path syntax`);
    const line = result.d.match(/-?\d+(?:\.\d+)?/g).map(Number);
    absNear(line[0], nums.x1, 0.0011, `${label}: line starts at x1`);
    absNear(line[1], nums.y1, 0.0011, `${label}: line starts at y1`);
    absNear(line[2], nums.x2, 0.0011, `${label}: line ends at x2`);
    absNear(line[3], nums.y2, 0.0011, `${label}: line ends at y2`);
    assert.equal(result.segments, 0, `${label}: line has no cubics`);
    continue;
  }
  const parsed = parsePath(result.d);
  absNear(parsed.startPoint[0], nums.x1, 0.0011, `${label}: path starts at x1`);
  absNear(parsed.startPoint[1], nums.y1, 0.0011, `${label}: path starts at y1`);
  absNear(parsed.endPoint[0], nums.x2, 0.0011, `${label}: path ends at x2`);
  absNear(parsed.endPoint[1], nums.y2, 0.0011, `${label}: path ends at y2`);
  assert.equal(parsed.segments.length, result.segments, `${label}: segment count matches the path`);
  assert.ok(result.segments >= 1 && result.segments <= 4, `${label}: at most four segments`);
  for (let s = 1; s < parsed.segments.length; s++) {
    absNear(parsed.segments[s].p0[0], parsed.segments[s - 1].p1[0], 0.002, `${label}: continuous x`);
    absNear(parsed.segments[s].p0[1], parsed.segments[s - 1].p1[1], 0.002, `${label}: continuous y`);
  }
  const radial = radialError(parsed.segments, result, nums.rotate);
  assert.ok(radial <= 5e-4, `${label}: radial error ${radial}`);
  const R = Math.max(result.rx, result.ry);
  const sweepRad = result.sweepAngle * Math.PI / 180;
  const startRad = result.startAngle * Math.PI / 180;
  const mid = pathAt(parsed.segments, 0.5);
  const exactMid = ellipsePoint(result, nums.rotate, startRad + sweepRad / 2);
  assert.ok(Math.hypot(mid[0] - exactMid[0], mid[1] - exactMid[1]) <= 0.002 * R + 0.01,
    `${label}: the middle of the path sits at the middle of the sweep`);
}

// ---- Defaults agree with the markup and the documented starting result.
const baseline = C.convert({});
assert.equal(baseline.headline, '2 cubic segments, 180\u00b0 sweep');
assert.equal(baseline.sub, 'center (50, 0), radii 50 \u00d7 50, clockwise');
assert.equal(baseline.d, 'M 0 0 C 0 -27.614 22.386 -50 50 -50 C 77.614 -50 100 -27.614 100 0');
assert.equal(baseline.segments, 2);
assert.equal(baseline.sweepAngle, 180);
assert.match(html, /id="x1"[^>]*value="0"/);
assert.match(html, /id="y1"[^>]*value="0"/);
assert.match(html, /id="x2"[^>]*value="100"/);
assert.match(html, /id="y2"[^>]*value="0"/);
assert.match(html, /id="rx"[^>]*value="50"/);
assert.match(html, /id="ry"[^>]*value="50"/);
assert.match(html, /id="rotate"[^>]*value="0"/);
assert.match(html, /<option value="0" selected>0<\/option>/);
assert.match(html, /<option value="1" selected>1<\/option>/);

// ---- Anchors: the quarter circle constant and a semicircle.
const quarter = C.convert({ x1: '0', y1: '0', x2: '100', y2: '100', rx: '100', ry: '100', rotate: '0', largeArc: '0', sweep: '1' });
assert.equal(quarter.d, 'M 0 0 C 55.228 0 100 44.772 100 100');
assert.equal(quarter.segments, 1);
assert.equal(quarter.cx, 0);
assert.equal(quarter.cy, 100);
assert.equal(quarter.startAngle, 270);
assert.equal(quarter.endAngle, 0);
assert.equal(quarter.sweepAngle, 90);
const kappa = 100 * 4 / 3 * Math.tan(Math.PI / 8);
absNear(55.228, kappa, 0.001, 'the quarter-circle control point is 4/3 tan(pi/8) r');
const semi = C.convert({});
assert.equal(semi.cx, 50);
assert.equal(semi.cy, 0);
assert.equal(semi.startAngle, 180);
assert.equal(semi.endAngle, 0);
assert.equal(semi.sweepAngle, 180);
assert.equal(semi.rx, 50);
assert.equal(semi.ry, 50);

// ---- Flags, numeric inputs and equivalent spellings.
const numeric = C.convert({ x1: 0, y1: 0, x2: 100, y2: 100, rx: 100, ry: 100, rotate: 0, largeArc: 0, sweep: 1 });
assert.deepEqual(plain(numeric), plain(quarter));
const boolFlags = C.convert({ x1: 0, y1: 0, x2: 100, y2: 0, rx: 50, ry: 50, rotate: 0, largeArc: false, sweep: true });
assert.deepEqual(plain(boolFlags), plain(semi));
const negativeRadii = C.convert({ x1: '0', y1: '0', x2: '100', y2: '0', rx: '-50', ry: '-50', rotate: '0', largeArc: '0', sweep: '1' });
assert.deepEqual(plain(negativeRadii), plain(semi));
const scaled = C.convert({ x1: '0', y1: '0', x2: '100', y2: '0', rx: '20', ry: '20', rotate: '0', largeArc: '0', sweep: '0' });
assert.equal(scaled.rx, 50, 'radii too small for the chord are scaled up per F.6.6');
assert.equal(scaled.ry, 50);
assert.equal(scaled.sweepAngle, -180);
assert.equal(scaled.segments, 2);
const zeroX = C.convert({ x1: '0', y1: '0', x2: '100', y2: '40', rx: '0', ry: '30', rotate: '0', largeArc: '0', sweep: '1' });
assert.equal(zeroX.kind, 'line');
assert.equal(zeroX.segments, 0);
assert.equal(zeroX.cx, null);
assert.equal(zeroX.d, 'M 0 0 L 100 40');
assert.equal(zeroX.headline, 'Straight line (zero radius)');
const zeroY = C.convert({ x1: '5', y1: '-10', x2: '105', y2: '30', rx: '30', ry: '0', rotate: '40', largeArc: '1', sweep: '0' });
assert.equal(zeroY.kind, 'line');
assert.equal(zeroY.d, 'M 5 -10 L 105 30');
const rotationZero = C.convert({ x1: '0', y1: '0', x2: '100', y2: '0', rx: '60', ry: '30', rotate: '0', largeArc: '0', sweep: '1' });
const rotationFull = C.convert({ x1: '0', y1: '0', x2: '100', y2: '0', rx: '60', ry: '30', rotate: '360', largeArc: '0', sweep: '1' });
for (const key of ['kind', 'rx', 'ry', 'cx', 'cy', 'startAngle', 'endAngle', 'sweepAngle', 'segments', 'headline']) {
  if (typeof rotationZero[key] === 'number') near(rotationFull[key], rotationZero[key], 1e-9, 'rotation 360 equals 0: ' + key);
  else assert.equal(rotationFull[key], rotationZero[key], 'rotation 360 equals 0: ' + key);
}
for (const key of ['x1', 'y1', 'x2', 'y2', 'rx', 'ry']) {
  const empty = failure({ [key]: '' });
  assert.ok(empty, 'empty ' + key + ' is refused');
  assert.equal(empty.code, 'empty-' + key);
}

// ---- Seeded sweep: geometry invariants over 240 random arcs.
let seed = 20261220;
function rnd() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967295;
}
let swept = 0;
for (let k = 0; k < 240; k++) {
  const x1 = Math.round((rnd() * 600 - 300) * 100) / 100;
  const y1 = Math.round((rnd() * 600 - 300) * 100) / 100;
  const x2 = Math.round((rnd() * 600 - 300) * 100) / 100;
  const y2 = Math.round((rnd() * 600 - 300) * 100) / 100;
  if (x1 === x2 && y1 === y2) continue;
  const rx = Math.round((rnd() * 295 + 5) * 100) / 100;
  const ry = Math.round((rnd() * 295 + 5) * 100) / 100;
  const rotate = Math.round((rnd() * 360 - 180) * 100) / 100;
  const largeArc = rnd() < 0.5 ? 0 : 1;
  const sweep = rnd() < 0.5 ? 0 : 1;
  const input = { x1, y1, x2, y2, rx, ry, rotate, largeArc, sweep };
  const result = C.convert(input);
  assert.equal(result.kind, 'arc');
  assert.ok(result.segments >= 1 && result.segments <= 4, 'segments stay within one to four');
  const parsed = parsePath(result.d);
  assert.equal(parsed.segments.length, result.segments, 'path holds every segment');
  absNear(parsed.startPoint[0], x1, 0.01, 'start x');
  absNear(parsed.startPoint[1], y1, 0.01, 'start y');
  absNear(parsed.endPoint[0], x2, 0.01, 'end x');
  absNear(parsed.endPoint[1], y2, 0.01, 'end y');
  const radial = radialError(parsed.segments, result, rotate);
  assert.ok(radial <= 7e-4, `seeded radial error ${radial} for ${JSON.stringify(input)}`);
  assert.ok(sweep === 1 ? result.sweepAngle > 0 : result.sweepAngle < 0, 'sweep sign follows the flag');
  if (largeArc === 1) assert.ok(Math.abs(result.sweepAngle) >= 180 - 0.01, 'large-arc spans at least 180 degrees');
  else assert.ok(Math.abs(result.sweepAngle) <= 180 + 0.01, 'small-arc spans at most 180 degrees');
  const R = Math.max(result.rx, result.ry);
  const mid = pathAt(parsed.segments, 0.5);
  const exactMid = ellipsePoint(result, rotate, (result.startAngle + result.sweepAngle / 2) * Math.PI / 180);
  assert.ok(Math.hypot(mid[0] - exactMid[0], mid[1] - exactMid[1]) <= 0.002 * R + 0.01,
    'the middle of the path sits at the middle of the sweep');
  swept += 1;
}
assert.ok(swept >= 235, 'the seeded sweep covers almost every draw');

// ---- Refusals beyond the catalog cases.
const coincident = failure({ x1: '10', y1: '10', x2: '10', y2: '10', rx: '50', ry: '50', rotate: '0', largeArc: '0', sweep: '1' });
assert.equal(coincident.message, 'Start and end points are the same, so the arc has zero length.');
assert.equal(coincident.code, 'coincident');
assert.equal(coincident.field, 'x2');
const badFlag = failure({ x1: '0', y1: '0', x2: '100', y2: '0', rx: '50', ry: '50', rotate: '0', largeArc: '2', sweep: '1' });
assert.equal(badFlag.message, 'Large-arc flag must be 0 or 1.');
const emptyFlag = failure({ x1: '0', y1: '0', x2: '100', y2: '0', rx: '50', ry: '50', rotate: '0', largeArc: '', sweep: '1' });
assert.equal(emptyFlag.message, 'Enter the large-arc flag value.');
const exponent = failure({ x1: '1e2', y1: '0', x2: '100', y2: '0', rx: '50', ry: '50', rotate: '0', largeArc: '0', sweep: '1' });
assert.equal(exponent.message, 'Start x must be a number.');
const comma = failure({ x1: '0', y1: '0', x2: '100', y2: '0', rx: '1,5', ry: '50', rotate: '0', largeArc: '0', sweep: '1' });
assert.equal(comma.message, 'X radius must be a number.');

// ---- Page contract: one h1, labelled controls, a live result and no remote assets.
assert.equal((html.match(/<h1>/g) || []).length, 1, 'one h1');
assert.equal((html.match(/<div class="tool-header">/g) || []).length, 1, 'one tool header');
assert.ok(!/class="back"/.test(html), 'the shell injects the breadcrumb, so the page adds no back link');
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\(["']([^"']+)["']\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 12, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
for (const id of ['x1', 'y1', 'x2', 'y2', 'rx', 'ry', 'rotate', 'largeArc', 'sweep']) {
  assert.ok(html.includes(`id="${id}"`), `control ${id} exists`);
  assert.ok(new RegExp(`<label[^>]*for="${id}"`).test(html), `label for ${id}`);
}
assert.ok(/id="out"[^>]*aria-live="polite"/.test(html), 'the result is announced');
assert.ok(/id="err" role="alert"/.test(html), 'the error is an alert');
assert.ok(/id="preview-svg"/.test(html) && /id="preview-note"/.test(html), 'the preview exists');
assert.ok(html.includes('"path-out"'), 'the path output node is created');
assert.ok(/min-height:44px/.test(html), 'controls keep a 44 px touch target');
assert.ok(/focus-visible/.test(html) && /:focus,/.test(html), 'keyboard focus is visible');
assert.ok(/overflow-wrap:anywhere/.test(html), 'long values wrap instead of clipping');
assert.ok(html.includes('[hidden]{display:none!important}'), 'hidden still hides a grid panel');
assert.ok(html.includes('<script src="/assets/app.js"></script>'), 'the shared shell loads');
assert.ok(html.includes('/assets/style.css') && html.includes('/assets/theme-init.js'), 'shared assets are linked');
assert.ok(/<main\b/.test(html), 'main landmark');
assert.ok(!/onclick=|oninput=|onchange=/.test(html), 'no inline event handlers');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs in the page');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
for (const match of html.matchAll(/<button\b[^>]*>/g)) {
  assert.ok(/\btype="(?:button|submit)"/.test(match[0]), 'every button names its type');
}

// ---- Generated metadata.
assert.ok(fs.existsSync(path.join(root, 'frontend/assets/tool-meta', slug + '.json')), 'tool metadata generated');
const meta = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-meta', slug + '.json'), 'utf8'));
assert.equal(meta.slug, slug);
assert.equal(meta.category, 'Design');
assert.equal(meta.testCaseCount, 33, 'the metadata carries every catalog case');
assert.equal(meta.guidance, record.guidance, 'the metadata mirrors the record guidance');
assert.ok(meta.related.length >= 3, 'related tools are generated for the neighbourhood');
assert.equal(meta.sources.length, 3, 'the metadata carries all three sources');

console.log(`svg-arc-to-bezier-converter: ${record.testCases.length} catalog cases, ${fieldsChecked} fields, `
  + `${swept} seeded arcs, the quarter-circle and semicircle anchors pass`);
