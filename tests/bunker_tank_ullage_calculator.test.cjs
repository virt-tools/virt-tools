/* bunker tank ullage calculator: an independent volume oracle, the page's
   catalog cases, the geometry invariants, and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'bunker-tank-ullage-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* bunker-ullage-core:start */';
const endMarker = '/* bunker-ullage-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn BunkerUllageCore;\n})()',
  { filename: 'bunker-ullage-core.js' });
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const near = (actual, expected, label, eps = 1e-9) => {
  assert.ok(Math.abs(actual - expected) <= eps * Math.max(1, Math.abs(expected)),
    `${label}: expected ${expected}, got ${actual}`);
};
const r6 = (value) => Math.round(value * 1e6) / 1e6;
const TO_M = { m: 1, cm: 0.01, in: 0.0254 };
const BARREL_M3 = 0.158987294928;

// ---- Independent oracle. It converts to metres itself, uses the segment area
// written as r^2 * (theta - sin(theta) cos(theta)) rather than the page's
// acos/sqrt arrangement, and derives mass and barrels from the volume.
function oracle(input) {
  const f = TO_M[input.units];
  const depth = input.shape === 'hcyl' ? input.diameter : input.depth;
  const liquid = input.mode === 'sounding' ? input.level : depth - input.level;
  const D = depth * f;
  let full;
  let volume;
  if (input.shape === 'rect') {
    full = input.length * f * input.breadth * f * D;
    volume = input.length * f * input.breadth * f * liquid * f;
  } else if (input.shape === 'vcyl') {
    const crossSection = Math.PI * (input.diameter * f / 2) ** 2;
    full = crossSection * D;
    volume = crossSection * liquid * f;
  } else {
    full = Math.PI * D * D / 4 * input.length * f;
    const r = D / 2;
    const h = liquid * f;
    let fraction;
    if (h <= 0) fraction = 0;
    else if (h >= D) fraction = 1;
    else {
      const theta = Math.acos((r - h) / r);
      fraction = (r * r * (theta - Math.sin(theta) * Math.cos(theta))) / (Math.PI * r * r);
    }
    volume = full * fraction;
  }
  return {
    liquidDepth: r6(liquid),
    fullVolumeM3: r6(full),
    volumeM3: r6(volume),
    litres: r6(volume * 1000),
    barrels: r6(volume / BARREL_M3),
    massTonnes: r6(volume * input.density / 1000),
    fillPercent: r6(volume / full * 100),
    headspaceM3: r6(full - volume),
    headspacePercent: r6(100 - volume / full * 100)
  };
}

function makeRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
const random = makeRandom(20261202);
const units = ['m', 'cm', 'in'];
const RANGE = {
  m: { span: [0.3, 60], depth: [0.1, 30] },
  cm: { span: [30, 6000], depth: [10, 3000] },
  in: { span: [12, 2400], depth: [4, 1200] }
};
const round = (value, places) => Math.round(value * 10 ** places) / 10 ** places;
const pick = (range, places) => round(range[0] + random() * (range[1] - range[0]), places);

let checked = 0;
let segments = 0;
for (let roundIndex = 0; roundIndex < 300; roundIndex += 1) {
  const unit = units[Math.floor(random() * units.length)];
  const range = RANGE[unit];
  const shape = ['rect', 'vcyl', 'hcyl'][Math.floor(random() * 3)];
  const mode = random() < 0.5 ? 'sounding' : 'ullage';
  const input = { shape, mode, units: unit, density: round(700 + random() * 300, 1) };
  let depth;
  if (shape === 'rect') {
    input.length = pick(range.span, 2);
    input.breadth = pick(range.span, 2);
    depth = pick(range.depth, 2);
    input.depth = depth;
  } else if (shape === 'vcyl') {
    input.diameter = pick(range.span, 2);
    depth = pick(range.depth, 2);
    input.depth = depth;
  } else {
    input.diameter = pick(range.span, 2);
    input.length = pick(range.span, 2);
    depth = input.diameter;
  }
  const level = mode === 'sounding'
    ? pick([depth * 0.02, depth], 2)
    : pick([0, depth * 0.98], 2);
  input.level = level;
  const model = C.plan(input);
  const expected = oracle(input);
  for (const field of Object.keys(expected)) {
    if (field === 'fillPercent' || field === 'headspacePercent') {
      near(model[field], expected[field], field + ' ' + shape + ' ' + unit, 1e-7);
    } else {
      near(model[field], expected[field], field + ' ' + shape + ' ' + unit, 1e-9);
    }
  }
  near(model.barrels * BARREL_M3, model.volumeM3, 'barrels back to cubic metres', 1e-6);
  near(model.massTonnes, model.volumeM3 * input.density / 1000, 'mass from volume', 2e-6);
  near(model.headspaceM3, model.fullVolumeM3 - model.volumeM3, 'headspace plus liquid', 2e-6);
  near(model.fillPercent + model.headspacePercent, 100, 'fill and ullage add up', 1e-5);
  assert.ok(model.volumeM3 <= model.fullVolumeM3 + 1e-6, 'liquid never exceeds the tank');
  assert.ok(model.volumeM3 >= 0, 'volume is not negative');
  assert.ok(model.fillPercent > 0 && model.fillPercent <= 100, 'a measured tank is filled');
  if (shape === 'hcyl') segments += 1;
  checked += 1;
}

// ---- Horizontal cylinder geometry: half depth is half volume, the deepest
// fifth holds more than the shallowest fifth, and the segment is symmetric.
{
  const half = C.plan({ shape: 'hcyl', mode: 'sounding', units: 'm', diameter: '2', length: '10', level: '1', density: '900' });
  near(half.fillPercent, 50, 'half depth is half volume', 1e-9);
  const shallow = C.plan({ shape: 'hcyl', mode: 'sounding', units: 'm', diameter: '2', length: '10', level: '0.2', density: '900' });
  const deep = C.plan({ shape: 'hcyl', mode: 'sounding', units: 'm', diameter: '2', length: '10', level: '1.8', density: '900' });
  const mirrored = C.plan({ shape: 'hcyl', mode: 'ullage', units: 'm', diameter: '2', length: '10', level: '0.2', density: '900' });
  assert.ok(deep.fillPercent > 50 && shallow.fillPercent < 50, 'the segment bends around half depth');
  near(deep.fillPercent + shallow.fillPercent, 100, 'the segment mirrors about half depth', 1e-6);
  near(deep.volumeM3, mirrored.volumeM3, 'ullage mirrors the sounding', 1e-9);
  assert.ok(shallow.fillPercent > 4 && shallow.fillPercent < 6.5,
    'a sounding at a tenth of the depth fills only about a twentieth of the volume');
}

// ---- The same physical tank reads the same in metres, centimetres and inches.
for (const shape of ['rect', 'vcyl', 'hcyl']) {
  const base = { shape, mode: 'sounding', units: 'm', density: '950' };
  if (shape === 'rect') { base.length = '12'; base.breadth = '8'; base.depth = '6'; }
  else if (shape === 'vcyl') { base.diameter = '3'; base.depth = '4'; }
  else { base.diameter = '2.4'; base.length = '8'; }
  const depth = shape === 'hcyl' ? 2.4 : Number(base.depth);
  base.level = String(depth / 2);
  const metres = C.plan(base);
  const cm = { ...base, units: 'cm', level: String(depth / 2 * 100) };
  ['length', 'breadth', 'diameter', 'depth'].forEach((key) => {
    if (base[key] != null) cm[key] = String(Number(base[key]) * 100);
  });
  const inches = { ...base, units: 'in', level: String(depth / 2 / 0.0254) };
  ['length', 'breadth', 'diameter', 'depth'].forEach((key) => {
    if (base[key] != null) inches[key] = String(Number(base[key]) / 0.0254);
  });
  const inCm = C.plan(cm);
  const inIn = C.plan(inches);
  near(inCm.volumeM3, metres.volumeM3, 'centimetres match metres ' + shape, 1e-6);
  near(inIn.volumeM3, metres.volumeM3, 'inches match metres ' + shape, 1e-6);
  near(inCm.massTonnes, metres.massTonnes, 'centimetres match the mass ' + shape, 1e-6);
}

// ---- Summaries quote the volume, the barrel figure and the mass.
assert.equal(C.summary(C.plan({ shape: 'rect', mode: 'sounding', units: 'm', length: '12',
  breadth: '8', depth: '6', level: '4.2', density: '950' })),
  '4.2 m of liquid in the rectangular tank gives 403.2 m3 (70% full), 2536.1 bbl and 383.04 t at 950 kg/m3.');

// ---- Catalog record, counts and uniqueness.
assert.equal(record.name, 'Bunker Tank Ullage Calculator');
assert.equal(record.category, 'Oil, Gas & Marine Engineering');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.deepEqual(record.sources, [], 'tank geometry cites no standard');
assert.ok(record.guidance.length > 80 && record.guidance.length < 500, 'guidance stays a banner');
assert.ok(record.method.length > 900, 'the method explains the arithmetic and its limits');
assert.ok(/certified/.test(record.guidance) && /does not model/.test(record.method),
  'the record states what the page does not do');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
for (const alias of ['Bunker Tank Ullage Calculator', 'tank sounding calculator', 'marine tank gauging calculator']) {
  assert.ok(record.aliases.includes(alias), 'alias present: ' + alias);
}
assert.equal(catalog.tools.length, 2899, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2637, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Oil, Gas & Marine Engineering').length, 72,
  'Oil, Gas & Marine Engineering count');

const owners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!owners.has(folded)) owners.set(folded, new Set());
    owners.get(folded).add(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases)) {
  assert.deepEqual(Array.from(owners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}

// ---- Replay every catalog case through the same core.
// At fixed depth, doubling the diameter quadruples both volumes.
const cylinder = {shape: 'vcyl', units: 'm', mode: 'sounding', depth: '4', level: '2.5', density: '900'};
for (const diameter of [3, 6]) {
  const result = C.plan({...cylinder, diameter: String(diameter)});
  near(result.fullVolumeM3, r6(Math.PI * diameter ** 2), 'vertical cylinder capacity');
  near(result.volumeM3, r6(0.625 * Math.PI * diameter ** 2), 'vertical cylinder contents');
}

function replay(input) {
  return C.plan(input);
}
let replayed = 0;
let caseCount = 0;
for (const testCase of record.testCases) {
  caseCount += 1;
  if (testCase.kind === 'validation') {
    assert.throws(() => replay(testCase.input),
      (error) => error.message === testCase.expectedError, testCase.name);
    replayed += 1;
    continue;
  }
  const model = replay(testCase.input);
  for (const [field, expected] of Object.entries(testCase.expected)) {
    near(model[field], expected, testCase.name + ' / ' + field, 1e-9);
    replayed += 1;
  }
}
assert.ok(caseCount >= 20, 'the catalog carries twenty cases');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\(["']([^"']+)["']\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 10, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
for (const id of ['shape', 'mode', 'units', 'length', 'breadth', 'diameter', 'depth', 'level', 'density']) {
  assert.ok(html.includes('<label for="' + id + '"'), 'control is labelled: ' + id);
}
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main\b/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/@media\(max-width:720px\)/.test(html), 'the layout collapses on narrow screens');
assert.ok(/overflow-wrap:anywhere/.test(html), 'long results wrap instead of overflowing');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import|<link[^>]+href="(?!\/assets\/style\.css)/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(!/\son[a-z]+="/i.test(html), 'no inline event handlers');

console.log('bunker tank ullage calculator: ' + checked + ' random tanks checked ('
  + segments + ' horizontal cylinders), ' + replayed + ' catalog fields across ' + caseCount
  + ' cases replayed; page contract passes');
