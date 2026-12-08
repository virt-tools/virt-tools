/* Groundwater gradient and flow direction: an independent cross-product model,
   a seeded sweep, rotation and translation invariance, catalog replay, and the
   page's offline contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'groundwater-gradient-flow-direction';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* groundwater-gradient-core:start */';
const endMarker = '/* groundwater-gradient-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|fetch\(|localStorage|navigator\./.test(core), 'the core stays free of DOM and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = GroundwaterGradientCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.solve(input));
const failure = (input) => {
  try { C.solve(input); } catch (error) { return error.message; }
  return null;
};

function number(raw) {
  let text = String(raw).trim().replace(/\s+/g, '');
  if (text.includes(',') && !text.includes('.')) text = text.replace(',', '.');
  return Number(text);
}

// ---- An independent model: the plane through three points is found from the
// cross product of two edge vectors, never from the page's Cramer solution.
function oracle(input) {
  const wells = [1, 2, 3].map((index) => ({
    x: number(input['w' + index + 'x']),
    y: number(input['w' + index + 'y']),
    h: number(input['w' + index + 'h'])
  }));
  const p1 = wells[0];
  const p2 = wells[1];
  const p3 = wells[2];
  const u = { x: p2.x - p1.x, y: p2.y - p1.y, h: p2.h - p1.h };
  const v = { x: p3.x - p1.x, y: p3.y - p1.y, h: p3.h - p1.h };
  const A = u.y * v.h - u.h * v.y;
  const B = u.h * v.x - u.x * v.h;
  const Cc = u.x * v.y - u.y * v.x;
  const a = -A / Cc;
  const b = -B / Cc;
  const gradient = Math.hypot(a, b);
  const flow = gradient < 1e-12 ? null : (Math.atan2(-a, -b) * 180 / Math.PI + 360) % 360;
  const up = gradient < 1e-12 ? null : (Math.atan2(a, b) * 180 / Math.PI + 360) % 360;
  const sides = [
    Math.hypot(p1.x - p2.x, p1.y - p2.y),
    Math.hypot(p2.x - p3.x, p2.y - p3.y),
    Math.hypot(p3.x - p1.x, p3.y - p1.y)
  ];
  const heads = wells.map((well) => well.h);
  const area = Math.abs(Cc) / 2;
  return {
    gradient,
    flow,
    up,
    headRange: Math.max(...heads) - Math.min(...heads),
    area,
    longest: Math.max(...sides),
    shortest: Math.min(...sides)
  };
}

const EXAMPLE = {
  units: 'imperial',
  w1x: '190', w1y: '163', w1h: '90.24',
  w2x: '138', w2y: '153', w2h: '90.27',
  w3x: '217', w3y: '43', w3h: '90.01'
};

// ---- The published EPA worked example, pinned to its stated result.
const sample = run(EXAMPLE);
assert.equal(sample.headline, 'Gradient 0.001938 ft/ft \u00b7 flow 152.1\u00b0 SSE', 'the EPA headline');
assert.equal(sample.gradient, 0.001938, 'the EPA gradient');
assert.equal(Math.round(sample.gradient * 100000) / 100000, 0.00194, 'the EPA result rounded to its published 0.00194 ft/ft');
assert.equal(sample.flowAzimuth, 152.1, 'the EPA bearing');
assert.equal(Math.round(sample.flowAzimuth), 152, 'the EPA result rounded to its published 152 degrees');
assert.equal(sample.flowCompass, 'SSE', 'the compass point');
assert.equal(sample.upAzimuth, 332.1, 'the up-gradient bearing is the opposite');
assert.equal(sample.upCompass, 'NNW', 'the up-gradient compass point');
assert.equal(sample.headRange, 0.26, 'the EPA head range');
assert.equal(sample.area, 3255, 'the EPA triangle area');
assert.equal(sample.longest, 135.429, 'the EPA longest side');
assert.equal(sample.shortest, 52.9528, 'the EPA shortest side');
assert.deepEqual(sample.notes, [], 'a well-conditioned plane needs no warning');

// ---- Axis-aligned planes, exactly computable.
const east = run({ units: 'metric', w1x: '0', w1y: '0', w1h: '10', w2x: '100', w2y: '0', w2h: '11', w3x: '0', w3y: '100', w3h: '10' });
assert.equal(east.gradient, 0.01, 'a 1 m rise over 100 m east is a 1% gradient');
assert.equal(east.flowAzimuth, 270, 'water runs west');
assert.equal(east.upAzimuth, 90, 'the up-gradient bearing is east');
const north = run({ units: 'metric', w1x: '0', w1y: '0', w1h: '10', w2x: '100', w2y: '0', w2h: '10', w3x: '0', w3y: '100', w3h: '12' });
assert.equal(north.gradient, 0.02, 'a 2 m rise over 100 m north is a 2% gradient');
assert.equal(north.flowAzimuth, 180, 'water runs south');
const diagonal = run({ units: 'metric', w1x: '0', w1y: '0', w1h: '10', w2x: '100', w2y: '0', w2h: '10.3', w3x: '0', w3y: '100', w3h: '10.4' });
assert.equal(diagonal.gradient, 0.005, 'the 3-4-5 plane has a 0.5% gradient');
assert.equal(diagonal.flowAzimuth, 216.9, 'the 3-4-5 plane drains to the south-west');
assert.equal(diagonal.flowCompass, 'SW', 'the 3-4-5 compass point');

// ---- A level plane keeps no direction, and a steep plane warns.
const flat = run({ units: 'metric', w1x: '0', w1y: '0', w1h: '10', w2x: '100', w2y: '0', w2h: '10', w3x: '0', w3y: '100', w3h: '10' });
assert.equal(flat.gradient, 0, 'a level plane has no gradient');
assert.equal(flat.flowAzimuth, null, 'a level plane has no flow bearing');
assert.equal(flat.flowCompass, null, 'a level plane has no compass point');
assert.equal(flat.headline, 'Gradient 0 m/m \u00b7 flow direction undefined', 'the level headline');
assert.ok(flat.notes[0].includes('no flow direction is defined'), 'the level note');
const steep = run({ units: 'metric', w1x: '0', w1y: '0', w1h: '10', w2x: '100', w2y: '0', w2h: '14', w3x: '0', w3y: '100', w3h: '14' });
assert.equal(steep.gradient, 0.05657, 'the steep plane');
assert.ok(steep.notes.some((note) => note.includes('above 5%')), 'a steep gradient is flagged');

// ---- Decimal commas, negative coordinates and the input limits.
const commas = run({ units: 'metric', w1x: '0,5', w1y: '0', w1h: '10,25', w2x: '100,5', w2y: '0', w2h: '11,25', w3x: '0,5', w3y: '100', w3h: '10,25' });
assert.equal(commas.gradient, 0.01, 'decimal commas parse');
assert.equal(commas.wells[0].x, 0.5, 'the parsed easting');
const limits = run({ units: 'metric', w1x: '-1000000', w1y: '0', w1h: '0', w2x: '1000000', w2y: '0', w2h: '1', w3x: '0', w3y: '1000000', w3h: '0' });
assert.equal(limits.headRange, 1, 'the limit heads are read');
assert.equal(limits.longest, 2000000, 'the full-span triangle is read');
assert.equal(limits.flowAzimuth, 315, 'a corner rise drains to the north-west');

// ---- Seeded sweep: the page and the independent cross-product model agree.
let seed = 20261208;
function random() {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
}
let compared = 0;
for (let trial = 0; trial < 300; trial += 1) {
  const a = (random() - 0.5) * 0.04;
  const b = (random() - 0.5) * 0.04;
  const c = 40 + random() * 40;
  const wells = [];
  for (let index = 0; index < 3; index += 1) {
    wells.push({
      x: Number(((random() - 0.5) * 1000).toFixed(3)),
      y: Number(((random() - 0.5) * 1000).toFixed(3))
    });
  }
  const det = (wells[0].x - wells[2].x) * (wells[1].y - wells[2].y)
    - (wells[1].x - wells[2].x) * (wells[0].y - wells[2].y);
  if (Math.abs(det) < 100) continue;
  const input = { units: 'metric' };
  for (let index = 0; index < 3; index += 1) {
    input['w' + (index + 1) + 'x'] = String(wells[index].x);
    input['w' + (index + 1) + 'y'] = String(wells[index].y);
    input['w' + (index + 1) + 'h'] = (a * wells[index].x + b * wells[index].y + c).toFixed(6);
  }
  const result = run(input);
  const model = oracle(input);
  assert.equal(result.gradient, C.sig(model.gradient, 4), 'gradient in trial ' + trial);
  assert.equal(result.gradientPercent, C.sig(model.gradient * 100, 4), 'percent in trial ' + trial);
  assert.equal(result.flowAzimuth, Math.round(model.flow * 10) / 10, 'flow bearing in trial ' + trial);
  assert.equal(result.upAzimuth, Math.round(model.up * 10) / 10, 'up-gradient bearing in trial ' + trial);
  assert.equal(result.flowCompass, C.compass(model.flow), 'flow compass in trial ' + trial);
  assert.equal(result.upCompass, C.compass(model.up), 'up-gradient compass in trial ' + trial);
  assert.equal(result.headRange, C.sig(model.headRange, 4), 'head range in trial ' + trial);
  assert.equal(result.area, C.sig(model.area, 6), 'area in trial ' + trial);
  assert.equal(result.longest, C.sig(model.longest, 6), 'longest side in trial ' + trial);
  assert.equal(result.shortest, C.sig(model.shortest, 6), 'shortest side in trial ' + trial);
  compared += 1;
}
assert.ok(compared > 280, 'the sweep compared enough triangles');

// ---- Translation and rotation invariance.
const translated = { ...EXAMPLE, w1x: String(190 + 100000), w1y: String(163 - 50000), w2x: String(138 + 100000), w2y: String(153 - 50000), w3x: String(217 + 100000), w3y: String(43 - 50000) };
const moved = run(translated);
assert.equal(moved.gradient, sample.gradient, 'translation keeps the gradient');
assert.equal(moved.flowAzimuth, sample.flowAzimuth, 'translation keeps the bearing');
const theta = 37 * Math.PI / 180;
const rotated = { ...EXAMPLE };
for (const index of [1, 2, 3]) {
  const x = Number(EXAMPLE['w' + index + 'x']);
  const y = Number(EXAMPLE['w' + index + 'y']);
  rotated['w' + index + 'x'] = (x * Math.cos(theta) - y * Math.sin(theta)).toFixed(6);
  rotated['w' + index + 'y'] = (x * Math.sin(theta) + y * Math.cos(theta)).toFixed(6);
}
const turned = run(rotated);
const expectedTurn = (sample.flowAzimuth - 37 + 360) % 360;
assert.ok(Math.abs(turned.flowAzimuth - expectedTurn) < 0.2, 'a 37 degree coordinate rotation turns the bearing by 37 degrees');
const turnedModel = oracle(rotated);
assert.equal(turned.flowAzimuth, Math.round(turnedModel.flow * 10) / 10, 'the rotated page matches the independent model');

// ---- Unit consistency: the gradient is dimensionless and the bearing is unchanged.
const metricExample = {
  units: 'metric',
  w1x: '57.912', w1y: '49.6824', w1h: '27.5052',
  w2x: '42.0624', w2y: '46.6344', w2h: '27.5143',
  w3x: '66.1416', w3y: '13.1064', w3h: '27.435'
};
const metric = run(metricExample);
assert.ok(Math.abs(metric.gradient - sample.gradient) < 1e-4, 'the converted example keeps the gradient');
assert.ok(Math.abs(metric.flowAzimuth - sample.flowAzimuth) < 0.3, 'the converted example keeps the bearing');
assert.equal(metric.unitShort, 'm', 'the metric unit label');
assert.equal(sample.unitShort, 'ft', 'the imperial unit label');

// ---- Refusals, pinned by exact message.
const refusals = [
  [{ units: 'yards', w1x: '0', w1y: '0', w1h: '10', w2x: '100', w2y: '0', w2h: '11', w3x: '0', w3y: '100', w3h: '12' }, C.MESSAGES.units],
  [{ units: 'metric', w1x: '', w1y: '0', w1h: '10', w2x: '100', w2y: '0', w2h: '11', w3x: '0', w3y: '100', w3h: '12' }, C.MESSAGES.blank.replace('{n}', '1').replace('{field}', 'X')],
  [{ units: 'metric', w1x: '0', w1y: '0', w1h: '10', w2x: '100', w2y: '0', w2h: '', w3x: '0', w3y: '100', w3h: '12' }, C.MESSAGES.blank.replace('{n}', '2').replace('{field}', 'head')],
  [{ units: 'metric', w1x: 'east', w1y: '0', w1h: '10', w2x: '100', w2y: '0', w2h: '11', w3x: '0', w3y: '100', w3h: '12' }, C.MESSAGES.number.replace('{n}', '1').replace('{field}', 'X')],
  [{ units: 'metric', w1x: '0', w1y: '0', w1h: '10', w2x: '100', w2y: '0', w2h: '11', w3x: '0', w3y: 'north', w3h: '12' }, C.MESSAGES.number.replace('{n}', '3').replace('{field}', 'Y')],
  [{ units: 'metric', w1x: '10000001', w1y: '0', w1h: '10', w2x: '100', w2y: '0', w2h: '11', w3x: '0', w3y: '100', w3h: '12' }, C.MESSAGES.coordRange.replace('{n}', '1').replace('{field}', 'X').replace('{min}', '-10,000,000').replace('{max}', '10,000,000').replace('{unit}', 'm')],
  [{ units: 'metric', w1x: '0', w1y: '0', w1h: '20001', w2x: '100', w2y: '0', w2h: '11', w3x: '0', w3y: '100', w3h: '12' }, C.MESSAGES.headRange.replace('{n}', '1').replace('{min}', '-1,000').replace('{max}', '20,000').replace('{unit}', 'm')],
  [{ units: 'metric', w1x: '0', w1y: '0', w1h: '10', w2x: '0', w2y: '0', w2h: '11', w3x: '0', w3y: '100', w3h: '12' }, C.MESSAGES.duplicate.replace('{a}', '1').replace('{b}', '2')],
  [{ units: 'metric', w1x: '0', w1y: '0', w1h: '10', w2x: '100', w2y: '0', w2h: '11', w3x: '200', w3y: '0', w3h: '12' }, C.MESSAGES.collinear]
];
for (const [input, message] of refusals) {
  assert.equal(failure(input), message, JSON.stringify(input));
}
assert.equal(failure({ units: 'metric', w1x: '1e3', w1y: '0', w1h: '10', w2x: '100', w2y: '0', w2h: '11', w3x: '0', w3y: '100', w3h: '12' }),
  'Well 1 X must be a number.', 'exponent notation is refused');

// ---- Catalog replay: every case in the shipped record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(entry.name, 'Groundwater Gradient & Flow Direction Calculator', 'name');
assert.equal(entry.category, 'Civil & Geotechnical Engineering', 'category');
assert.equal(entry.subcategory, 'Analysis & validation', 'subcategory');
assert.equal(entry.risk, 'low', 'risk');
assert.equal(entry.maturity, 'draft', 'maturity');
assert.equal(entry.listed, true, 'listed');
assert.ok(entry.method.length > 900, 'the method explains the plane fit and its assumptions');
assert.equal(entry.sources.length, 4, 'four sources');
assert.deepEqual(entry.sources.map((source) => source.url), [
  'https://www3.epa.gov/ceampubl/learn2model/part-two/onsite/gradient3.html',
  'https://www3.epa.gov/ceampubl/learn2model/part-two/onsite/i2d_onsite.html',
  'https://pubs.usgs.gov/wsp/2220_2004/report.pdf',
  'https://rconnect.usgs.gov/gw_direction_tool/'
], 'the sources are the plane fit, its worked example, the head-gradient definition and the assumptions');
assert.equal(entry.testCases.length, 25, 'all catalog cases shipped');
const kinds = (kind) => entry.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(kinds('golden'), 10, 'golden cases');
assert.equal(kinds('boundary'), 5, 'boundary cases');
assert.equal(kinds('validation'), 10, 'validation cases');
for (const testCase of entry.testCases) {
  if (testCase.expected.expectedError) {
    assert.equal(failure(testCase.input), testCase.expected.expectedError, testCase.name);
    continue;
  }
  const result = run(testCase.input);
  for (const [key, value] of Object.entries(testCase.expected)) {
    assert.deepEqual(result[key], value, testCase.name + ' ' + key);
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
for (const tag of ['civil-&-geotechnical-engineering', 'analysis-validation', 'groundwater', 'hydraulic-gradient', 'flow-direction']) {
  assert.ok(entry.tags.includes(tag), 'new tag present: ' + tag);
}
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const haystack = [tool.slug, tool.name, tool.description, (tool.aliases || []).join(' ')]
    .join(' ').toLowerCase();
  assert.ok(!/three-point groundwater|groundwater gradient|groundwater flow direction|water table gradient/.test(haystack),
    'no duplicate capability: ' + tool.slug);
}

// ---- The page stays self-contained, offline and keyboard accessible.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'page must not use the network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'page must not load remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'page must not load remote styles');
assert.ok(!/https?:\/\//.test(html), 'page must not link off-site');
assert.ok(html.includes('<form id="well-form"'), 'form missing');
assert.ok(html.includes('<div id="site-header"></div>'), 'shared header hook missing');
assert.ok(html.includes('aria-live="polite"'), 'result region must be announced');
assert.ok(html.includes('role="alert"'), 'error region must be announced');
assert.ok(html.includes('aria-labelledby="well-chart-title"'), 'the chart names itself for assistive technology');
assert.ok(/<title id="well-chart-title">/.test(html), 'the chart title is built with the drawing');
for (const id of ['units', 'w1x', 'w1y', 'w1h', 'w2x', 'w2y', 'w2h', 'w3x', 'w3y', 'w3h']) {
  assert.ok(html.includes('id="' + id + '"'), 'control ' + id + ' missing');
  assert.ok(new RegExp('<label[^>]+for="' + id + '"').test(html), 'label for ' + id + ' missing');
}
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'page must not use inline event handlers');
assert.ok(!/type="hidden"/i.test(html), 'no hidden inputs');
assert.equal((html.match(/<button /g) || []).length, 2, 'one action and one copy button');
assert.ok(!/autocomplete="on"/.test(html), 'inputs are not autocompleted');
const ids = Array.from(html.matchAll(/\sid="([^"]+)"/g), (match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'no duplicate ids');
for (const [id, value] of [['w1x', '190'], ['w1y', '163'], ['w1h', '90.24'], ['w2x', '138'], ['w2y', '153'], ['w2h', '90.27'], ['w3x', '217'], ['w3y', '43'], ['w3h', '90.01']]) {
  assert.ok(new RegExp('<input id="' + id + '"[^>]*value="' + value + '"').test(html), 'the default ' + id + ' is the EPA example');
}
assert.ok(html.includes('<option value="metric">Metres (m)</option>'), 'metric option');
assert.ok(html.includes('<option value="imperial">Feet (ft)</option>'), 'imperial option');
assert.ok(html.includes('The result assumes the three heads lie on one plane'), 'the page states its assumptions');

console.log('groundwater gradient: ' + entry.testCases.length + ' catalog cases, '
  + compared + ' triangles compared with an independent cross-product model, '
  + refusals.length + ' refusals and the offline contract pass');
