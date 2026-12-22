/* Inverse distance weighting: an independent weight-and-weighted-mean oracle,
   the catalog cases, invariants over a generated sweep, the refusals, the
   uniqueness guards and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'idw-interpolation-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const startMarker = '/* idw-core:start */';
const endMarker = '/* idw-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { Math, Number, String, Object, JSON, RegExp, Array, Error, isFinite, module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = IdwCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const solve = (input) => plain(C.solve(input));
const failure = (fn, input) => {
  try { fn(input); } catch (error) { return error.message; }
  return null;
};
const near = (actual, expected, tolerance, label) =>
  assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(Math.abs(expected), 1e-12),
    `${label}: ${actual} vs ${expected}`);
const sum = (values) => values.reduce((total, value) => total + value, 0);

// ---- Exported contract.
assert.deepEqual(Object.keys(C).sort(),
  ['DEFAULTS', 'ERRORS', 'LIMITS', 'UNITS', 'formatDistance', 'formatNumber', 'formatPlain', 'formatWeight',
    'parseSamples', 'round', 'sig', 'solve']);
assert.deepEqual(plain(C.DEFAULTS.units), 'm');
assert.equal(C.LIMITS.maxSamples, 500);
assert.equal(C.LIMITS.maxPower, 6);
assert.deepEqual(plain(Object.keys(C.UNITS).sort()), ['ft', 'km', 'm', 'mi']);

// ---- Independent oracle: weights from distances, then the weighted mean.
function oracle(input) {
  const power = Number(input.power === undefined || input.power === '' ? 2 : input.power);
  const radius = String(input.radius === undefined ? '' : input.radius).trim() === '' ? 0 : Number(input.radius);
  const qx = Number(input.qx);
  const qy = Number(input.qy);
  const rows = String(input.samples).split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => line.split(',').map((part) => Number(part.trim())));
  const distances = rows.map(([x, y]) => Math.hypot(x - qx, y - qy));
  const coincident = distances.map((d, i) => (d <= 1e-9 ? i : -1)).filter((i) => i >= 0);
  if (coincident.length) {
    const values = new Set(coincident.map((i) => rows[i][2]));
    if (values.size > 1) throw new Error('coincident');
    return { exact: true, value: rows[coincident[0]][2], used: coincident.length,
      weightSum: 1, nearest: 0, farthest: 0 };
  }
  const chosen = distances.map((d, i) => (radius > 0 && d > radius ? -1 : i)).filter((i) => i >= 0);
  if (!chosen.length) throw new Error('none');
  const weights = chosen.map((i) => 1 / distances[i] ** power);
  const total = sum(weights);
  const values = chosen.map((i) => rows[i][2]);
  const value = sum(weights.map((w, k) => w * values[k])) / total;
  const shares = weights.map((w) => w / total);
  return {
    exact: false, value, used: chosen.length, weightSum: total,
    nearest: Math.min(...chosen.map((i) => distances[i])),
    farthest: Math.max(...chosen.map((i) => distances[i])),
    weights, shares, values, chosen, distances, power
  };
}

// ---- Catalog cases replay.
let checked = 0;
for (const item of record.testCases) {
  if (item.expectedError) {
    assert.equal(failure(C.solve, item.input), item.expectedError, 'refusal: ' + item.name);
    continue;
  }
  const result = solve(item.input);
  const reference = oracle(item.input);
  near(result.value, reference.value, 1e-6, 'value ' + item.name);
  assert.equal(result.usedCount, reference.used, 'used count ' + item.name);
  assert.equal(result.exact, reference.exact, 'exact flag ' + item.name);
  near(result.weightSum, reference.weightSum, 1e-5, 'weight total ' + item.name);
  for (const [key, want] of Object.entries(item.expected)) {
    if (typeof want === 'number') near(result[key], want, 1e-9, item.name + ' ' + key);
    else assert.equal(result[key], want, item.name + ' ' + key);
    checked += 1;
  }
  assert.equal(result.used.length, result.usedCount, 'one row per contributing sample');
  const shares = result.used.map((row) => row.share);
  near(sum(shares), 1, 1e-5, 'shares sum to one ' + item.name);
  for (const row of result.used) {
    if (!result.exact) near(row.weight, 1 / row.distance ** (item.input.power ? Number(item.input.power) : 2), 1e-5,
      'weight is 1/d^p ' + item.name);
    assert.ok(row.value >= result.minValue - 1e-9 && row.value <= result.maxValue + 1e-9, 'value range ' + item.name);
  }
  assert.ok(result.value >= result.minValue - 1e-9 && result.value <= result.maxValue + 1e-9,
    'the estimate stays inside the sample values ' + item.name);
}
assert.ok(checked >= 60, 'the catalog cases assert many fields: ' + checked);

// ---- Generated sweep: weights, shares, bounds and the radius filter.
let seed = 20261212;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
let sweep = 0;
for (let round = 0; round < 80; round += 1) {
  const count = 1 + Math.floor(rnd() * 9);
  const lines = [];
  for (let i = 0; i < count; i += 1) {
    const x = Math.round((rnd() - 0.5) * 200) * 5;
    const y = Math.round((rnd() - 0.5) * 200) * 5;
    const value = Math.round(rnd() * 10000) / 100;
    lines.push(`${x}, ${y}, ${value}`);
  }
  const input = {
    units: ['m', 'ft', 'km', 'mi'][round % 4],
    samples: lines.join('\n'),
    qx: String(Math.round((rnd() - 0.5) * 200) * 5 + 0.5),
    qy: String(Math.round((rnd() - 0.5) * 200) * 5 + 0.5),
    power: String([1, 1.5, 2, 3, 4][round % 5]),
    radius: round % 3 === 0 ? '' : String(100 + Math.round(rnd() * 700))
  };
  const reference = (() => {
    try { return oracle(input); } catch (error) { return { none: error.message }; }
  })();
  if (reference.none) {
    assert.equal(failure(C.solve, input), C.ERRORS.none, 'sweep radius that reaches nothing ' + round);
    continue;
  }
  const result = solve(input);
  near(result.value, reference.value, 1e-6, 'sweep value ' + round);
  assert.equal(result.usedCount, reference.used, 'sweep used count ' + round);
  near(sum(result.used.map((row) => row.share)), 1, 1e-5, 'sweep shares ' + round);
  near(result.nearest, reference.nearest, 1e-6, 'sweep nearest ' + round);
  near(result.farthest, reference.farthest, 1e-6, 'sweep farthest ' + round);
  assert.ok(result.value >= reference.values.reduce((a, b) => Math.min(a, b)) - 1e-9, 'sweep lower bound ' + round);
  assert.ok(result.value <= reference.values.reduce((a, b) => Math.max(a, b)) + 1e-9, 'sweep upper bound ' + round);
  assert.ok(result.effective >= 1 - 1e-6 && result.effective <= result.usedCount + 1e-6, 'effective count ' + round);
  if (result.hasRadius) {
    for (const row of result.used) assert.ok(row.distance <= result.radius + 1e-6, 'radius keeps only near samples ' + round);
  }
  assert.ok(result.headline === C.formatNumber(result.value, 4), 'headline is the formatted estimate ' + round);
  sweep += 1;
}

// ---- The power orders the answer toward the nearest sample.
const pair = (power) => solve({ units: 'm', samples: '100, 0, 10\n400, 0, 20', qx: '0', qy: '0', power, radius: '' });
const low = pair('1');
const high = pair('4');
assert.ok(high.value < low.value && high.value > 10 && low.value < 20, 'a higher power moves the estimate toward the nearest sample');
assert.ok(high.effective < low.effective, 'a higher power reduces the effective sample count');

// ---- An exact hit returns the sample and never averages two values.
const hit = solve({ units: 'm', samples: '0, 0, 7\n500, 500, 9', qx: '500', qy: '500', power: '2', radius: '' });
assert.equal(hit.value, 9);
assert.equal(hit.exact, true);
assert.equal(hit.usedCount, 1);
assert.match(hit.notes.join(' '), /exactly on a sample/);
assert.equal(failure(C.solve, { units: 'm', samples: '0, 0, 7\n0, 0, 9', qx: '0', qy: '0', power: '2', radius: '' }),
  C.ERRORS.coincident);

// ---- Duplicate locations are counted separately and noted.
const duplicate = solve({ units: 'm', samples: '0, 0, 10\n0, 0, 10\n1000, 0, 20', qx: '500', qy: '0', power: '2', radius: '' });
assert.equal(duplicate.usedCount, 3);
assert.match(duplicate.notes.join(' '), /share a location/);

// ---- Every refusal has a stable message.
for (const key of ['empty', 'shape', 'coord', 'value', 'tooMany', 'query', 'power', 'radius', 'none', 'coincident', 'units']) {
  assert.equal(typeof C.ERRORS[key], 'string', 'error text: ' + key);
  assert.ok(C.ERRORS[key].length > 10, 'error text is a sentence: ' + key);
}
const many = Array.from({ length: 501 }, (_, i) => `${i}, 0, 1`).join('\n');
assert.match(failure(C.solve, { units: 'm', samples: many, qx: '1', qy: '1', power: '2', radius: '' }), /at most 500/);
assert.equal(failure(C.solve, { units: 'm', samples: '0, 0, 1', qx: 'x', qy: '0', power: '2', radius: '' }), C.ERRORS.query);
assert.equal(failure(C.solve, { units: 'm', samples: '0, 0, 1', qx: '0', qy: '0', power: '7', radius: '' }), C.ERRORS.power);
assert.equal(failure(C.solve, { units: 'm', samples: '0, 0, 1', qx: '0', qy: '0', power: '2', radius: '1e9' }), C.ERRORS.radius);

// ---- Uniqueness: no other record claims the slug, the name or an alias.
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  assert.notEqual(tool.name.toLowerCase(), record.name.toLowerCase(), 'the name is unique');
  for (const alias of record.aliases) {
    assert.ok(!(tool.aliases || []).map((a) => a.toLowerCase()).includes(alias.toLowerCase()),
      'alias is unique: ' + alias);
  }
}
assert.ok(fs.existsSync(path.join(root, 'frontend/tools', slug, 'index.html')), 'the page exists');
assert.ok(!fs.existsSync(path.join(root, 'frontend/tools', 'inverse-distance-weighting')), 'no second page for the same capability');

// ---- Catalog record.
assert.equal(record.category, 'Geography');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.listed, true);
assert.equal(record.risk, 'moderate');
assert.equal(record.maturity, 'draft');
assert.ok(record.method && record.method.length > 1200, 'the method is documented');
assert.ok(record.method.indexOf('1 / d^p') > -1, 'the method states the weight');
assert.ok(record.method.indexOf('flat grid') > -1, 'the method states the planar model');
assert.ok(record.sources.length >= 2 && record.sources.every((source) => /^https:\/\//.test(source.url)),
  'the sources are cited with absolute https URLs');
assert.ok(record.testCases.length >= 15, 'the record carries golden, boundary and validation cases');
for (const kind of ['golden', 'boundary', 'validation']) {
  assert.ok(record.testCases.some((item) => item.kind === kind), 'a case of kind ' + kind);
}
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'one record for the slug');
assert.equal(catalog.tools.length, 3163, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2901, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Geography').length, 80, 'Geography count');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\(['"]([^'"]+)['"]\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 8, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
for (const field of ['samples', 'qx', 'qy', 'power', 'radius', 'units']) {
  assert.ok(new RegExp(`<label[^>]*for="${field}"`).test(html), 'labelled control: ' + field);
  assert.ok(new RegExp(`id="${field}"`).test(html), 'present control: ' + field);
}
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main\b/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/overflow-wrap:anywhere/.test(html), 'long values wrap instead of clipping');
assert.ok(/max-width:none/.test(html), 'the shared 720 px input cap is lifted');
assert.ok(!/class="back"/.test(html), 'the shell injects the breadcrumb, so no page back link');
assert.ok(/<canvas\b/.test(html) && /role="img"/.test(html), 'the diagram is a labelled canvas');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('idw interpolation: ' + record.testCases.length + ' catalog cases (' + checked + ' fields), '
  + sweep + ' sweep points, ' + catalog.tools.length + ' records');
