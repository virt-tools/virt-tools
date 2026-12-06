/* Regression checks for the Terrain Line-of-Sight Checker: the catalog cases, an
   independently arranged sight-line oracle over the accepted domain, the refusal
   edges and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'terrain-line-of-sight-checker';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* terrain-los-core:start */';
const endMarker = '/* terrain-los-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = TerrainLOS;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Terrain Line-of-Sight Checker');
assert.equal(record.category, 'Geography');
assert.equal(record.subcategory, 'Analysis & validation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
for (const tag of ['geography', 'terrain', 'line-of-sight', 'visibility', 'elevation', 'horizon', 'profile']) {
  assert.ok(record.tags.includes(tag), `tag ${tag}`);
}
assert.ok(record.aliases.length >= 6, 'aliases cover the search spellings');
assert.ok(record.method.length > 1200, 'method records the arithmetic');
assert.ok(typeof record.guidance === 'string' && record.guidance.length > 60 && record.guidance.length < 500,
  'guidance states the limits and stays a banner');
assert.equal(record.sources.length, 2, 'two sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'every source has an https URL');
  assert.match(source.title, /Wikipedia/, 'the source names the reference');
}
assert.match(record.sources[0].title, /Line-of-sight propagation/, 'the first source documents line of sight');
assert.match(record.sources[1].title, /Atmospheric refraction/, 'the second source documents refraction');

assert.equal(catalog.tools.length, 2768, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2507, 'public tools');
assert.equal(
  catalog.tools.filter((tool) => tool.category === 'Geography').length,
  67,
  'Geography count'
);

// The slug, name and aliases must not be shared with another record.
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const others = [tool.slug, tool.name, ...(tool.aliases || []), ...(tool.tags || [])]
    .map((value) => value.toLowerCase());
  for (const value of [record.slug, record.name, ...record.aliases]) {
    assert.ok(!others.includes(value.toLowerCase()), `"${value}" collides with ${tool.slug}`);
  }
}

const close = (actual, expected, label, tolerance = 1e-9) => {
  assert.ok(Number.isFinite(actual), `${label}: not finite (${actual})`);
  assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)),
    `${label}: ${actual} != ${expected}`);
};

const failure = (input) => {
  try {
    C.check(input);
  } catch (error) {
    return error.message;
  }
  return null;
};

const kinds = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of record.testCases) {
  kinds[testCase.kind] = (kinds[testCase.kind] || 0) + 1;
  if (testCase.kind === 'validation') {
    const message = failure(testCase.input);
    assert.ok(message, `${testCase.name}: expected a refusal`);
    assert.equal(message, testCase.expected.expectedError, `${testCase.name}: refusal text`);
    assert.ok(message.endsWith('.'), `${testCase.name}: the refusal is a full sentence`);
    continue;
  }
  const result = C.check(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (typeof expected === 'boolean') {
      assert.equal(result[key], expected, `${testCase.name}: ${key}`);
      continue;
    }
    close(result[key], expected, `${testCase.name}: ${key}`, 1e-6);
  }
  assert.equal(result.visible, result.clearanceM >= -1e-9, `${testCase.name}: visible follows the clearance`);
}
assert.equal(kinds.golden, 8, 'eight golden cases');
assert.equal(kinds.boundary, 6, 'six boundary cases');
assert.equal(kinds.validation, 12, 'twelve validation cases');
assert.equal(record.testCases.length, 26, 'twenty-six catalog cases');

// ---- Independent oracle. The sight line is assembled from interpolation weights
//      instead of a slope, the ground is corrected by expanding the curvature
//      correction separately, and the extra heights are found by bisection rather
//      than by solving the line equation.
const RADIUS = 6371000;
const K = 0.13;

function parseProfile(text) {
  return text.split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && line[0] !== '#')
    .map((line) => line.split(/[\s,;]+/).map(Number))
    .map(([km, elevation]) => ({ metres: km * 1000, elevation }));
}

function oracle(input) {
  const points = parseProfile(input.profile);
  const curvature = input.curvature !== false;
  const drop = (d) => (curvature ? (RADIUS - K * RADIUS) * d * d / (2 * RADIUS * RADIUS) : 0);
  const total = points[points.length - 1].metres;
  const eye = points[0].elevation + Number(input.observerHeight);
  const ground = points[points.length - 1].elevation;
  const top = ground + Number(input.targetHeight) - drop(total);
  let worst = null;
  let horizon = -Infinity;
  for (let i = 1; i < points.length - 1; i += 1) {
    const weight = points[i].metres / total;
    const line = eye * (1 - weight) + top * weight;
    const clearance = line - (points[i].elevation - drop(points[i].metres));
    if (!worst || clearance < worst.clearance) {
      worst = { clearance, at: points[i].metres, sight: line };
    }
    horizon = Math.max(horizon, Math.atan2(points[i].elevation - drop(points[i].metres) - eye, points[i].metres) * 180 / Math.PI);
  }
  const visible = worst ? worst.clearance >= 0 : true;
  if (!worst) horizon = Math.atan2(top - eye, total) * 180 / Math.PI;
  return {
    total,
    eye,
    top,
    ground,
    worst,
    visible,
    horizon,
    targetAngle: Math.atan2(top - eye, total) * 180 / Math.PI,
    drop: drop(total),
    points
  };
}

const clears = (input, extra, which) => {
  const probe = Object.assign({}, input, which === 'target'
    ? { targetHeight: String(Number(input.targetHeight) + extra) }
    : { observerHeight: String(Number(input.observerHeight) + extra) });
  return oracle(probe).visible;
};

const extraNeeded = (input, which) => {
  const o = oracle(input);
  if (o.visible) return 0;
  let low = 0;
  let high = 1e6;
  for (let step = 0; step < 70; step += 1) {
    const mid = (low + high) / 2;
    if (clears(input, mid, which)) high = mid; else low = mid;
  }
  return high;
};

let plans = 0;
const profiles = [
  record.testCases[0].input.profile,
  record.testCases[2].input.profile,
  record.testCases[3].input.profile,
  record.testCases[6].input.profile
];
const observers = ['0', '1.7', '2.5', '12', '100'];
const targets = ['0', '1.7', '6', '40', '500'];
for (let p = 0; p < profiles.length; p += 1) {
  for (let o = 0; o < observers.length; o += 1) {
    for (let t = 0; t < targets.length; t += 1) {
      for (const curvature of [true, false]) {
        const input = {
          profile: profiles[p],
          observerHeight: observers[o],
          targetHeight: targets[t],
          curvature
        };
        const result = C.check(input);
        const expected = oracle(input);
        close(result.distanceM, expected.total, `sweep ${plans}: distance`, 1e-12);
        close(result.observerEyeM, expected.eye, `sweep ${plans}: eye`, 1e-12);
        close(result.targetTopM, expected.top, `sweep ${plans}: target top`, 1e-12);
        close(result.curvatureDropM, expected.drop, `sweep ${plans}: drop`, 1e-12);
        assert.equal(result.visible, expected.visible, `sweep ${plans}: visible`);
        close(result.clearanceM, expected.worst ? expected.worst.clearance : 0, `sweep ${plans}: clearance`, 1e-9);
        close(result.clearanceAtM, expected.worst ? expected.worst.at : expected.total, `sweep ${plans}: clearance point`, 1e-12);
        close(result.horizonAngleDeg, expected.horizon, `sweep ${plans}: horizon`, 1e-9);
        close(result.targetAngleDeg, expected.targetAngle, `sweep ${plans}: target angle`, 1e-9);
        close(result.requiredTargetHeightM, extraNeeded(input, 'target'), `sweep ${plans}: extra target`, 1e-6);
        close(result.requiredObserverHeightM, extraNeeded(input, 'observer'), `sweep ${plans}: extra eye`, 1e-6);
        if (result.visible) {
          close(result.requiredTargetHeightM, 0, `sweep ${plans}: clear target needs nothing`, 1e-9);
          close(result.requiredObserverHeightM, 0, `sweep ${plans}: clear eye needs nothing`, 1e-9);
        }
        plans += 1;
      }
    }
  }
}
assert.ok(plans >= 160, `sweep coverage (${plans} plans)`);

// ---- Refusals beyond the catalog cases. ----
const good = record.testCases[0].input;
const extra = [
  [Object.assign({}, good, { observerHeight: '-1' }), 'Your eye height must be from 0 to 100 m.'],
  [Object.assign({}, good, { targetHeight: '-0.1' }), 'Target height must be from 0 to 500 m.'],
  [Object.assign({}, good, { observerHeight: 'NaN' }), 'Your eye height must be a number.'],
  [Object.assign({}, good, { targetHeight: '' }), 'Target height is required.'],
  [Object.assign({}, good, { profile: '0, 10\n0, 20' }), 'Profile distances must increase: line 2 is not farther than line 1.'],
  [Object.assign({}, good, { profile: '0, 10\n-1, 20' }), 'Profile line 2 distance must be from 0 to 200 km.'],
  [Object.assign({}, good, { profile: '0, 10\n5, -501' }), 'Profile line 2 elevation must be from -500 to 9000 m.'],
  [Object.assign({}, good, { profile: '0, 10\nnorth, 20' }), 'Profile line 2 distance must be a number.'],
  [Object.assign({}, good, { profile: '0\n5, 20' }), 'Profile line 1 needs a distance and an elevation.']
];
for (const [input, message] of extra) {
  assert.equal(failure(input), message, `extra refusal: ${JSON.stringify(input).slice(0, 80)}`);
}

// ---- Page contract. ----
for (const id of ['in-profile', 'in-observer', 'in-target', 'in-curvature', 'los-form', 'go']) {
  assert.ok(html.includes(`id="${id}"`), `field ${id}`);
}
assert.match(html, /aria-live="polite"/, 'the result region announces changes');
assert.match(html, /role="alert"/, 'the error region is announced');
assert.match(html, /<label class="f" for="in-profile">/, 'the profile field is labelled');
const withoutNamespaces = html.replace(/http:\/\/www\.w3\.org\/2000\/svg/g, '');
assert.ok(!/https?:\/\//.test(withoutNamespaces.slice(withoutNamespaces.indexOf('<body>'))), 'the page body has no external URLs');
assert.ok(html.includes('line of sight') || html.includes('sight line'), 'the page note names the method');
assert.ok(html.includes('0.13'), 'the page note states the refraction coefficient');
assert.ok(html.includes('200 km'), 'the page note states the distance limit');
assert.ok(!/src="\/assets\/(?!app|theme-init)/.test(html), 'the page loads only the shared scripts');
assert.ok(html.includes('<div id="site-header"></div>'), 'the shared header mount is present');
assert.ok(!/\.back\b/.test(html), 'the page adds no back link');

console.log(`${slug}: ${record.testCases.length} catalog cases, ${plans} sweep plans, refusals and page contract ok`);
