/* First-reflection points: the fixture is produced by an independent Python
   oracle that minimises the folded path |S-P| + |P-E| over each surface
   (Fermat), never by the mirror-image closed form the page uses, plus the
   reflection-law, scaling and unit identities and the page and catalog
   contracts. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'first-reflection-point-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* frpcore:start */';
const endMarker = '/* frpcore:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = FrpCore;', sandbox);
const C = sandbox.module.exports;

const fixture = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/first_reflection_point_vectors.json'), 'utf8'));
const near = (actual, expected, label, tolerance) => {
  const tol = tolerance === undefined ? 1e-6 : tolerance;
  assert.ok(Number.isFinite(actual), label + ': ' + actual + ' is not a finite number');
  assert.ok(Math.abs(actual - expected) <= tol * Math.max(1, Math.abs(expected)),
    label + ': ' + actual + ' is not within ' + tol + ' of ' + expected);
};
const run = (input) => C.plan(input);
const failure = (input) => {
  try { C.plan(input); } catch (error) { return error.message; }
  return null;
};

// Field tolerances follow the rounding the core applies: 4 decimals for
// lengths in the chosen unit, 3 for milliseconds, 2 for degrees.
const tolerance = { x: 2e-4, span: 2e-4, path: 2e-4, excess: 2e-4, directPath: 2e-4,
  delayMs: 2e-3, angle: 2e-2, earliestDelayMs: 2e-3, width: 2e-4, height: 2e-4 };

const compare = (actual, expected, label) => {
  const keys = Object.keys(expected);
  assert.deepEqual(Object.keys(actual).sort(), keys.slice().sort(), label + ' fields');
  for (const key of keys) {
    const value = expected[key];
    if (typeof value === 'number') {
      near(actual[key], value, label + ' ' + key, tolerance[key] || 1e-6);
    } else if (value && typeof value === 'object') {
      compare(actual[key], value, label + ' ' + key);
    } else {
      assert.equal(actual[key], value, label + ' ' + key);
    }
  }
};

// ---- The limits the page turns on.
assert.equal(JSON.stringify(C.LIMITS), JSON.stringify({ width: [1, 100], height: [1, 30], place: [0.01, 100] }));
assert.equal(C.SPEED_OF_SOUND, 343, 'the speed of sound is 343 m/s at 20 degrees Celsius');

// ---- The fixture: golden, boundary and validation cases from the oracle.
for (const item of fixture.cases) {
  if (item.expectedError) {
    assert.equal(failure(item.input), item.expectedError, '[' + item.name + '] expected "' + item.expectedError + '"');
  } else {
    compare(run(item.input), item.expected, '[' + item.name + ']');
  }
}
assert.equal(fixture.cases.filter((item) => item.kind === 'golden').length, 8, 'eight golden cases');
assert.equal(fixture.cases.filter((item) => item.kind === 'boundary').length, 8, 'eight boundary cases');
assert.equal(fixture.cases.filter((item) => item.kind === 'validation').length, 14, 'fourteen validation cases');

// ---- Identities that hold for any room: every surface point lies on its own
// plane between the speaker and the listener, the folded path is the direct
// path plus the excess, and the angle to the normal is the same before and
// after the bounce.
const PLANES = { left: 0, right: 1, floor: 0, ceiling: 1 };
const surfaces = ['left', 'right', 'floor', 'ceiling'];
const rooms = [
  { unit: 'm', width: '4', height: '2.6', sx: '0.9', sy: '0.7', sz: '1.1', lx: '3', ly: '2', lz: '1.2' },
  { unit: 'm', width: '5.5', height: '3.1', sx: '1.8', sy: '0.4', sz: '0.8', lx: '4.4', ly: '4.9', lz: '1.45' },
  { unit: 'm', width: '2.4', height: '2.3', sx: '0.2', sy: '1.9', sz: '1.7', lx: '1.9', ly: '0.3', lz: '0.9' },
  { unit: 'ft', width: '16', height: '9', sx: '2', sy: '7.5', sz: '3.4', lx: '13', ly: '8.4', lz: '4.1' }
];
for (const room of rooms) {
  const out = run(room);
  const factor = room.unit === 'ft' ? 0.3048 : 1;
  const S = [out.speaker.x * factor, out.speaker.y * factor, out.speaker.z * factor];
  const E = [out.listener.x * factor, out.listener.y * factor, out.listener.z * factor];
  const W = out.width * factor;
  const H = out.height * factor;
  for (const key of surfaces) {
    const item = out[key];
    const P = (key === 'left' || key === 'right')
      ? [item.x * factor, key === 'left' ? 0 : W, item.span * factor]
      : [item.x * factor, item.span * factor, key === 'floor' ? 0 : H];
    const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const norm = (a) => Math.sqrt(dot(a, a));
    const unit = (a) => { const n = norm(a); return [a[0] / n, a[1] / n, a[2] / n]; };
    const normal = key === 'left' ? [0, 1, 0] : key === 'right' ? [0, -1, 0] : key === 'floor' ? [0, 0, 1] : [0, 0, -1];
    const back = unit(sub(S, P));
    const forward = unit(sub(E, P));
    near(Math.abs(dot(back, normal)), Math.abs(dot(forward, normal)), key + ' angle in equals angle out', 5e-4);
    const folded = norm(sub(S, P)) + norm(sub(E, P));
    near(item.path * factor, folded, key + ' reflected path is the folded path', 5e-4);
    near(item.excess * factor, folded - norm(sub(S, E)), key + ' excess is folded minus direct', 5e-4);
    near(item.delayMs, item.excess * factor / 343 * 1000, key + ' delay divides the excess by 343 m/s', 5e-4);
    assert.ok(item.excess >= -1e-9, key + ' excess is never negative');
    assert.ok(item.x >= Math.min(out.speaker.x, out.listener.x) - 1e-6, key + ' point sits behind the speaker');
    assert.ok(item.x <= Math.max(out.speaker.x, out.listener.x) + 1e-6, key + ' point sits in front of the listener');
    if (key === 'left' || key === 'right') {
      assert.ok(item.span > 0 && item.span < out.height, key + ' point sits between floor and ceiling');
    } else {
      assert.ok(item.span > 0 && item.span < out.width, key + ' point sits between the side walls');
    }
  }
  const delays = surfaces.map((key) => out[key].excess);
  const winner = surfaces[delays.indexOf(Math.min(...delays))];
  assert.equal(out.earliest, winner, 'the earliest surface is the shortest excess');
  near(out.earliestDelayMs, out[out.earliest].delayMs, 'the headline delay is the earliest one', 1e-9);
}

// ---- Mirroring the room left to right swaps the two side walls: the new
// left point is the old right point and the delays trade places.
const straight = run({ unit: 'm', width: '4.3', height: '2.75', sx: '0.8', sy: '1.1', sz: '1.05', lx: '3.1', ly: '2.6', lz: '1.25' });
const mirrored = run({ unit: 'm', width: '4.3', height: '2.75', sx: '0.8', sy: '3.2', sz: '1.05', lx: '3.1', ly: '1.7', lz: '1.25' });
near(mirrored.left.x, straight.right.x, 'the mirrored left point is the old right point', 1e-6);
near(mirrored.right.x, straight.left.x, 'the mirrored right point is the old left point', 1e-6);
near(mirrored.left.delayMs, straight.right.delayMs, 'the mirrored left delay is the old right delay', 1e-6);
near(mirrored.floor.delayMs, straight.floor.delayMs, 'the mirrored floor delay is unchanged', 1e-6);

// ---- Doubling every length doubles the paths and the delays, and a room
// entered in feet is the same physical room.
const metres = run({ unit: 'm', width: '4', height: '2.6', sx: '0.9', sy: '0.7', sz: '1.1', lx: '3', ly: '2', lz: '1.2' });
const doubled = run({ unit: 'm', width: '8', height: '5.2', sx: '1.8', sy: '1.4', sz: '2.2', lx: '6', ly: '4', lz: '2.4' });
const feet = run({ unit: 'ft', width: '13.1234', height: '8.5302', sx: '2.9528', sy: '2.2966', sz: '3.6089', lx: '9.8425', ly: '6.5617', lz: '3.9370' });
for (const key of surfaces) {
  near(doubled[key].x, 2 * metres[key].x, key + ' point scales with the room', 2e-4);
  near(doubled[key].delayMs, 2 * metres[key].delayMs, key + ' delay scales with the room', 2e-3);
  near(feet[key].delayMs, metres[key].delayMs, key + ' feet and metres agree on the delay', 5e-3);
  near(feet[key].x * 0.3048, metres[key].x, key + ' feet and metres agree on the point', 2e-4);
}

// ---- The page contract: labelled fields, live result, no network.
assert.match(html, /<label class="f" for="width">/, 'the width has a label');
assert.match(html, /<label class="f" for="height">/, 'the height has a label');
assert.match(html, /<label class="f" for="sx">/, 'the speaker position has a label');
assert.match(html, /<label class="f" for="sy">/, 'the speaker lateral position has a label');
assert.match(html, /<label class="f" for="sz">/, 'the tweeter height has a label');
assert.match(html, /<label class="f" for="lx">/, 'the listener position has a label');
assert.match(html, /<label class="f" for="ly">/, 'the listener lateral position has a label');
assert.match(html, /<label class="f" for="lz">/, 'the ear height has a label');
assert.match(html, /<label class="f" for="unit">/, 'the unit has a label');
assert.match(html, /id="frp-out"[^>]*aria-live="polite"/, 'the result is announced');
assert.match(html, /role="alert"/, 'the error is announced');
assert.match(html, /id="reset-button"/, 'there is a reset');
assert.match(html, /inputmode="decimal"/, 'the fields ask for a decimal keyboard');
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|https?:\/\//.test(
  html.replace(/href="\/assets\//g, '').replace(/http:\/\/www\.w3\.org\/2000\/svg/g, '')),
  'the page makes no request and stores nothing');

// ---- The catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'the catalog lists the tool');
assert.equal(record.name, 'First-Reflection Point Calculator');
assert.equal(record.category, 'Audio');
assert.equal(record.subcategory, 'Planning');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.tags.includes('first reflection') || record.tags.includes('first-reflection'), 'tags name the job');
assert.ok(record.aliases.includes('First Reflection Calculator'), 'aliases cover the search spelling');
assert.ok(record.aliases.length >= 5, 'aliases cover the search spellings');
assert.ok(record.method.length > 1000, 'method records the relation and the limits');
assert.ok(/mirror/i.test(record.method), 'method states the mirror-image construction');
assert.equal(record.sources.length, 2, 'two sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 60, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url.includes('realtraps.com')), 'the mirror method is cited');
assert.ok(record.sources.some((source) => source.url.includes('wikipedia.org')), 'the law of reflection is cited');
assert.ok(!/\bbearer\b/i.test(JSON.stringify(record)), 'no feedback identifiers');

assert.equal(catalog.tools.length, 3112, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2850, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Audio').length, 82, 'Audio count');

// ---- Every catalog case replays through the same core the page uses.
for (const item of record.testCases) {
  if (item.expectedError) {
    assert.equal(failure(item.input), item.expectedError, '[' + item.name + '] expected "' + item.expectedError + '"');
  } else {
    compare(run(item.input), item.expected, '[' + item.name + ']');
  }
}
assert.ok(record.testCases.length >= 30, 'the catalog carries the golden, boundary and validation cases');
assert.equal(record.testCases.filter((item) => item.kind === 'golden').length, 8, 'eight golden cases in the catalog');
assert.equal(record.testCases.filter((item) => item.kind === 'validation').length, 14, 'fourteen validation cases in the catalog');
