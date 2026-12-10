/* borehole log drafter: an independent geometry oracle, the page's own cases,
   the catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'borehole-log-drafter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* log-core:start */';
const endMarker = '/* log-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn BoreholeLogCore;\n})()',
  { filename: 'log-core.js' });
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const TOP = 72;
const BODY = 360;
const LEFT = 70;
const SYM = 128;
const RIGHT = 536;

// ---- Independent oracle: the drawing is a linear depth map. The generator
// builds stacks in hundredths of a unit, then checks that every layer box lands
// at the depth it claims, that thicknesses sum to the bottom depth, that the
// tick step is the smallest published choice within the eight-interval budget,
// and that the bottom depth is always labelled.
function makeRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
const random = makeRandom(20261202);
const STEPS = [0.01, 0.02, 0.05, 0.1, 0.25, 0.5, 1, 2, 2.5, 5, 10, 20, 50, 100, 200];
let stacks = 0;
let boxes = 0;
for (let round = 0; round < 300; round += 1) {
  const count = 1 + Math.floor(random() * 8);
  const unitHundredths = random() < 0.15 ? 1 : 10;
  let cursor = 0;
  const lines = [];
  for (let i = 0; i < count; i += 1) {
    const thickness = 1 + Math.floor(random() * 500);
    const bottom = cursor + thickness;
    lines.push((cursor / 100) + ', ' + (bottom / 100) + ', L' + i + ', Layer ' + i + ' of the generated hole with sandy clay and gravel');
    cursor = bottom;
  }
  const total = cursor / 100;
  const water = random() < 0.4 ? String(Math.round(random() * cursor) / 100) : '';
  const model = C.build({ units: random() < 0.2 ? 'ft' : 'm', water: water, layers: lines.join('\n') });
  assert.equal(model.layers.length, count, 'layer count round-trips');
  assert.ok(Math.abs(model.totalDepth - total) < 1e-9, 'bottom depth round-trips');
  const thicknessSum = model.layers.reduce((sum, layer) => sum + (layer.to - layer.from), 0);
  assert.ok(Math.abs(thicknessSum - total) < 1e-6, 'thicknesses sum to the bottom depth');

  const step = model.tickStep;
  assert.ok(STEPS.includes(step), 'tick step is a published choice');
  assert.ok(total / step <= 8 + 1e-9, 'the step stays within eight intervals');
  assert.ok(STEPS.indexOf(step) === 0 || total / STEPS[STEPS.indexOf(step) - 1] > 8,
    'no smaller step would have fitted');
  assert.equal(model.ticks[0], 0, 'the axis starts at zero');
  assert.equal(C.formatDepth(model.ticks[model.ticks.length - 1]), C.formatDepth(total),
    'the bottom depth is labelled');
  for (let i = 1; i < model.ticks.length; i += 1) {
    assert.ok(model.ticks[i] > model.ticks[i - 1], 'ticks increase');
  }

  const svg = C.svgText(model);
  const rects = [...svg.matchAll(/class="layer" data-from="([\d.]+)" data-to="([\d.]+)" x="70" y="([\d.]+)" width="466" height="([\d.]+)"/g)];
  assert.equal(rects.length, count, 'one box per layer');
  rects.forEach((match, index) => {
    const layer = model.layers[index];
    const y = Number(match[3]);
    const height = Number(match[4]);
    const expectedY = TOP + (layer.from / total) * BODY;
    const expectedH = ((layer.to - layer.from) / total) * BODY;
    assert.ok(Math.abs(y - expectedY) < 0.02, 'box top matches the depth scale');
    assert.ok(Math.abs(height - expectedH) < 0.02 || height === 0.6, 'box height matches the thickness');
    if (height >= 9) assert.ok(svg.includes('>' + layer.symbol + '<'), 'symbol is drawn');
    boxes += 1;
  });
  assert.ok(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 560 500"'),
    'the drawing is a standalone 560 by 500 SVG');
  assert.ok(svg.includes('role="img"') && svg.includes('<title>'), 'the drawing is labelled for assistive use');
  assert.equal(svg.split('<svg').length - 1, 1, 'exactly one SVG root');
  assert.equal(svg.split('</svg>').length - 1, 1, 'the SVG is closed once');
  if (model.water !== null) {
    assert.ok(svg.includes('stroke-dasharray="6 4"'), 'water is drawn as a dashed line');
    assert.ok(svg.includes('WL ' + C.formatDepth(model.water) + ' ' + model.units), 'water is labelled');
  } else {
    assert.ok(!svg.includes('stroke-dasharray'), 'no water marker without a water level');
  }
  stacks += 1;
}

// ---- The page's own behaviour: wrapping, clipping, text export, units and
// the header of an unnamed hole.
const example = C.build({ holeId: 'BH-04', units: 'm', water: '3.2', layers: C.EXAMPLE });
assert.equal(C.summary(example), '5 layers from 0 to 12 m; water at 3.2 m.');
assert.equal(C.summary(C.build({ units: 'm', layers: '0, 1, CL, Clay' })), '1 layer from 0 to 1 m.');
assert.ok(C.layerText(example).includes('0.6-3.2 m  CL  Firm brown lean clay, moist, low plasticity'));
assert.ok(C.layerText(example).endsWith('Water level: 3.2 m'));
assert.ok(C.svgText(example).includes('Depth scale in m'));
assert.ok(C.svgText(C.build({ units: 'ft', layers: '0, 10, CL, Clay' })).includes('Depth scale in ft'));

const thin = C.build({ units: 'm', water: '',
  layers: '0, 9.4, CL, Firm clay\n9.4, 10, SP, '
    + 'Sandy clay with gravel and occasional cobbles, oxidised, '.repeat(2).trim() });
const thinSvg = C.svgText(thin);
assert.equal(thin.layers[1].description.length > 70, true, 'the description is longer than one line');
assert.ok(thinSvg.includes('...'), 'a clipped description ends with an ellipsis');
assert.ok(!thinSvg.includes(thin.layers[1].description), 'the full description does not fit the thin box');

const multi = C.build({ units: 'm', water: '',
  layers: '0, 4, CL, Firm brown lean clay with fine sand partings and rare iron staining' });
const multiSvg = C.svgText(multi);
assert.ok(multiSvg.includes('Firm brown lean clay with fine sand partings and rare iron staining'.slice(0, 20)),
  'a tall layer draws its description');
assert.ok((multiSvg.match(/font-size="11"/g) || []).length >= 2, 'the description is drawn at body size');

const quoted = C.build({ holeId: 'BH<7>', units: 'm', water: '', layers: '0, 1, CL, Clay & silt <fine>' });
const quotedSvg = C.svgText(quoted);
assert.ok(quotedSvg.includes('BH&lt;7&gt;'), 'the hole id is escaped');
assert.ok(quotedSvg.includes('Clay &amp; silt &lt;fine&gt;'), 'the description is escaped');
assert.ok(!quotedSvg.includes('<fine>'), 'no raw markup reaches the drawing');

// ---- Refusals: the exact messages the page prints.
const refusals = [
  ['', /at least one layer/],
  ['0, 1, CL, Clay\n1.5, 2, SP, Sand', /the layer above ends at 1; layers must stack without gaps or overlaps/],
  ['1, 2, CL, Clay', /line 1 starts at 1; a log must start at 0/],
  ['0, 0, CL, Clay', /bottom depth must be deeper than top depth/],
  ['0, 1, CL', /needs four: top, bottom, symbol, description/],
  ['0, 1, CL, ', /has no description/],
  ['0, 1, , Clay', /has no symbol/],
  ['0, 1, CLAYANDSILT, Clay', /symbols are limited to 10 characters/],
  ['0, 1, C#, Clay', /symbols may use letters, digits, spaces/],
  ['0, 1.5m, CL, Clay', /must be a plain number without a unit suffix/],
  ['0, -1, CL, Clay', /must be a plain number/],
  ['0, 1001, CL, Clay', /beyond the 1000 unit limit/]
];
for (const [text, pattern] of refusals) {
  assert.throws(() => C.parseLayers(text), pattern, 'refusal: ' + JSON.stringify(text));
}
assert.throws(() => C.build({ units: 'm', water: '13', layers: '0, 12, CL, Clay' }),
  /the water level \(13 m\) is deeper than the bottom of the log \(12 m\)/);
assert.throws(() => C.build({ units: 'm', water: '1', layers: '0, 12, CL, Clay\n12, 13, SP, Sand\n13, 14, SP, Sand\n14, 15, SP, Sand\n15, 16, SP, Sand\n16, 17, SP, Sand\n17, 18, SP, Sand\n18, 19, SP, Sand\n19, 20, SP, Sand\n20, 21, SP, Sand\n21, 22, SP, Sand\n22, 23, SP, Sand\n23, 24, SP, Sand\n24, 25, SP, Sand\n25, 26, SP, Sand\n26, 27, SP, Sand\n27, 28, SP, Sand\n28, 29, SP, Sand\n29, 30, SP, Sand\n30, 31, SP, Sand\n31, 32, SP, Sand\n32, 33, SP, Sand\n33, 34, SP, Sand\n34, 35, SP, Sand\n35, 36, SP, Sand\n36, 37, SP, Sand\n37, 38, SP, Sand\n38, 39, SP, Sand\n39, 40, SP, Sand\n40, 41, SP, Sand\n41, 42, SP, Sand\n42, 43, SP, Sand\n43, 44, SP, Sand\n44, 45, SP, Sand\n45, 46, SP, Sand\n46, 47, SP, Sand\n47, 48, SP, Sand\n48, 49, SP, Sand\n49, 50, SP, Sand\n50, 51, SP, Sand\n51, 52, SP, Sand' }),
  /a log holds at most 40 layers/);

// ---- Catalog record, counts and uniqueness.
assert.equal(record.name, 'Borehole Log Drafter');
assert.equal(record.category, 'Civil & Geotechnical Engineering');
assert.equal(record.subcategory, 'Generation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.icon, '\u{1FAA8}');
assert.deepEqual(record.sources, [], 'a bespoke drawing cites no standard');
assert.ok(record.guidance.length > 80 && record.guidance.length < 500, 'guidance stays a banner');
assert.ok(record.method.length > 900, 'the method explains the drawing and its limits');
assert.ok(/no horizontal scale/.test(record.method) && /does not classify/.test(record.method),
  'the method states what the page does not do');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
for (const alias of ['Borehole Log Drafter', 'borehole log drafter', 'lithology log drafter']) {
  assert.ok(record.aliases.includes(alias), 'alias present: ' + alias);
}
assert.equal(catalog.tools.length, 2856, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2595, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Civil & Geotechnical Engineering').length, 71,
  'Civil & Geotechnical count');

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

// ---- Replay every catalog test case through the same core.
function resolve(model, field) {
  switch (field) {
    case 'layerCount': return model.layers.length;
    case 'totalDepth': return model.totalDepth;
    case 'waterDepth': return model.water;
    case 'tickStep': return model.tickStep;
    case 'tickCount': return model.ticks.length;
    case 'lastTick': return model.ticks[model.ticks.length - 1];
    case 'firstSymbol': return model.layers[0].symbol;
    case 'lastSymbol': return model.layers[model.layers.length - 1].symbol;
    case 'units': return model.units;
    case 'holeId': return model.holeId;
    case 'description': return model.layers[0].description;
    default: throw new Error('unmapped expected field ' + field);
  }
}
let replayed = 0;
let caseCount = 0;
for (const testCase of record.testCases) {
  caseCount += 1;
  if (testCase.kind === 'validation') {
    assert.throws(() => C.build(testCase.input),
      (error) => error.message === testCase.expectedError, testCase.name);
    replayed += 1;
    continue;
  }
  const model = C.build(testCase.input);
  for (const [field, expected] of Object.entries(testCase.expected)) {
    assert.deepEqual(resolve(model, field), expected, testCase.name + ' / ' + field);
    replayed += 1;
  }
}
assert.ok(caseCount >= 20, 'the catalog carries twenty cases');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\(["']([^"']+)["']\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 8, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
assert.ok(html.includes('<label for="layers"'), 'the layer box is labelled');
assert.ok(html.includes('aria-describedby="layers-hint"'), 'the layer box explains itself');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main\b/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/@media\(max-width:720px\)/.test(html), 'the layout collapses on narrow screens');
assert.ok(/overflow-x:auto/.test(html), 'wide tables scroll instead of overflowing');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import|<link[^>]+href="(?!\/assets\/style\.css)/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(!/\son[a-z]+="/i.test(html), 'no inline event handlers');

console.log('borehole log drafter: ' + stacks + ' generated stacks and ' + boxes
  + ' boxes placed, ' + replayed + ' catalog fields across ' + caseCount
  + ' cases replayed; page contract passes');
