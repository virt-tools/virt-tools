/* Hammock hang geometry: replay the catalog fixtures, pin the right-triangle
   arithmetic with an independent oracle, and check the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'hammock-hang-geometry-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* hammock-hang-core:start */');
const end = html.indexOf('/* hammock-hang-core:end */');
assert.ok(start > -1 && end > start, 'core markers missing');
const coreText = html.slice(start, html.indexOf('*/', end) + 2);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreText + '\nmodule.exports = HammockCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const matches = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(matches.length, 1, 'slug must exist exactly once');
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
const entry = matches[0];
assert.equal(entry.name, 'Hammock Hang Geometry Calculator');
assert.equal(entry.category, 'Sports & Outdoors');
assert.equal(entry.subcategory, 'Estimation & calculation');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.reviewedAt, null);
assert.equal(entry.listed, true);
assert.equal(entry.legacyCategory, null);
assert.equal(new Set(entry.tags).size, entry.tags.length, 'duplicate tags');
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'duplicate aliases');
assert.ok(entry.method.length > 1000, 'method must document the geometry and limits');
assert.equal(entry.sources.length, 2);
for (const source of entry.sources) {
  assert.ok(source.title && source.url, 'every source needs a title and URL');
  assert.match(source.url, /^https:\/\//);
}
assert.equal(entry.testCases.length, 20, 'catalog case count');
assert.equal(entry.testCases.filter((t) => t.kind === 'golden').length, 8);
assert.equal(entry.testCases.filter((t) => t.kind === 'boundary').length, 5);
assert.equal(entry.testCases.filter((t) => t.kind === 'validation').length, 7);

function attempt(run) {
  try { return run(); } catch (error) { return error.message; }
}

for (const testCase of entry.testCases) {
  if (testCase.kind === 'validation') {
    assert.ok(testCase.expectedError, testCase.name + ' needs an expectedError');
    assert.equal(attempt(() => C.analyse(testCase.input)), testCase.expectedError, testCase.name);
    continue;
  }
  const result = C.analyse(testCase.input);
  for (const [field, expected] of Object.entries(testCase.expected)) {
    assert.equal(result[field], expected, testCase.name + ' ' + field);
  }
}

// Independent oracle: rebuild every number from the right triangles.
const roundTo = (value, decimals) => {
  const scale = Math.pow(10, decimals);
  return Math.round(value * scale) / scale;
};
function oracle(input) {
  const metric = input.units !== 'imperial';
  const unit = metric ? 'm' : 'ft';
  const forceUnit = metric ? 'kg' : 'lb';
  const length = Number(input.length);
  const distance = Number(input.distance);
  const angle = Number(input.angle);
  const endHeight = Number(input.endHeight);
  const load = Number(input.load);
  const radians = angle * Math.PI / 180;
  const ridgeline = roundTo(length * 0.83, 4);
  const span = roundTo((distance - ridgeline) / 2, 4);
  const rise = roundTo(span * Math.tan(radians), 4);
  const strap = roundTo(span / Math.cos(radians), 4);
  const anchor = roundTo(endHeight + rise, 4);
  const tension = roundTo(load / (2 * Math.sin(radians)), 4);
  const pull = roundTo(load / (2 * Math.tan(radians)), 4);
  return {
    ridgeline, ridgelineText: ridgeline.toFixed(2) + ' ' + unit,
    spanPerSide: span, spanText: span.toFixed(2) + ' ' + unit,
    anchorRise: rise, anchorRiseText: rise.toFixed(2) + ' ' + unit,
    strapLength: strap, strapText: strap.toFixed(2) + ' ' + unit,
    anchorHeight: anchor, anchorHeightText: anchor.toFixed(2) + ' ' + unit,
    tension, tensionText: tension.toFixed(metric ? 1 : 0) + ' ' + forceUnit,
    horizontalPull: pull, horizontalText: pull.toFixed(metric ? 1 : 0) + ' ' + forceUnit,
    tensionRatio: roundTo(1 / (2 * Math.sin(radians)), 3),
  };
}

let checked = 0;
const grid = [
  ['metric', '2', '2.5', '0.2', '30'],
  ['metric', '2.4', '3.4', '0.6', '55'],
  ['metric', '3', '3.8', '0.9', '60'],
  ['metric', '3.35', '4.6', '1', '82'],
  ['metric', '4', '6.5', '1.4', '110'],
  ['metric', '5', '9', '2.5', '200'],
  ['imperial', '6', '8', '0.5', '60'],
  ['imperial', '9', '12', '2', '120'],
  ['imperial', '11', '15', '4', '180'],
  ['imperial', '12', '19', '5', '220'],
  ['imperial', '16', '40', '8', '440'],
];
for (const [units, length, distance, endHeight, load] of grid) {
  for (const angle of ['10', '20', '25', '30', '35', '45', '60']) {
    const input = { units, length, distance, angle, endHeight, load };
    const expected = oracle(input);
    const result = C.analyse(input);
    for (const [field, value] of Object.entries(expected)) {
      assert.equal(result[field], value, `${units} ${length}/${distance}/${angle} ${field}`);
    }
    checked += 1;
  }
}

// Literal anchors and invariants that do not depend on the page's constants.
const atThirty = C.analyse({ units: 'metric', length: '3.35', distance: '4.6', angle: '30', endHeight: '1', load: '82' });
assert.equal(atThirty.tension, 82, 'at 30 degrees each strap carries the full body weight');
assert.equal(atThirty.horizontalPull, 71.0141, 'at 30 degrees the side pull is 0.866 of the load');
assert.equal(atThirty.ridgeline, 2.7805, '83% of 3.35 m');
assert.equal(C.analyse({ units: 'imperial', length: '11', distance: '15', angle: '45', endHeight: '4', load: '200' }).horizontalPull, 100,
  'at 45 degrees the side pull is half the load');
const doubled = C.analyse({ units: 'metric', length: '3.35', distance: '4.6', angle: '30', endHeight: '1', load: '164' });
assert.equal(doubled.tension, 164, 'tension scales with the load');
assert.equal(doubled.horizontalPull, 142.0282, 'side pull scales with the load');
assert.ok(C.analyse({ units: 'metric', length: '3.35', distance: '4.6', angle: '20', endHeight: '1', load: '82' }).tension >
  C.analyse({ units: 'metric', length: '3.35', distance: '4.6', angle: '45', endHeight: '1', load: '82' }).tension,
  'a shallower hang loads the straps harder');
assert.equal(C.ridgelineRatio, 0.83);
assert.equal(C.systems.metric.lengthMin, 2);
assert.equal(C.systems.imperial.distanceMax, 65);

// Warnings: the angle band, close trees and far trees.
const warningsFor = (input) => C.analyse(input).warnings.join(' ');
assert.equal(C.analyse({}).warnings.length, 0);
assert.match(warningsFor({ units: 'metric', length: '3.35', distance: '4.6', angle: '20', endHeight: '1', load: '82' }), /below 25/);
assert.match(warningsFor({ units: 'metric', length: '3.35', distance: '4.6', angle: '40', endHeight: '1', load: '82' }), /Above 35/);
assert.match(warningsFor({ units: 'metric', length: '3.35', distance: '3.38', angle: '30', endHeight: '1', load: '82' }), /trees are close/);
assert.match(warningsFor({ units: 'metric', length: '2', distance: '20', angle: '30', endHeight: '1', load: '82' }), /far apart/);

// Defaults and tolerant number forms.
assert.equal(C.analyse({}).units, 'metric');
assert.equal(C.analyse({}).anchorHeightText, '1.53 m');
assert.equal(C.analyse({ units: 'metric', length: '+3.35', distance: '04.6', angle: '+30', endHeight: '1', load: '82' }).anchorHeight, 1.5252);
assert.equal(attempt(() => C.analyse({ units: 'metric', length: '3.35', distance: '4.6', angle: '30', endHeight: '', load: '82' })),
  'Gathered-end height is required.');
assert.equal(attempt(() => C.analyse({ units: 'imperial', length: '11', distance: '15', angle: '30', endHeight: '4', load: '500' })),
  'Occupant weight must be a number from 60 to 440 lb.');

// Page contract: shared shell, accessible controls, no foreign or unsafe APIs.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|WebSocket|navigator\.sendBeacon/.test(html), 'network or storage API found');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'remote script');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'remote stylesheet');
assert.ok(!/on(?:click|input|change|submit|keydown)=/i.test(html), 'inline handler');
assert.ok(!/\beval\s*\(|new\s+Function\b/.test(html), 'unsafe script evaluation');
for (const id of ['units', 'length', 'distance', 'angle', 'end-height', 'load']) {
  assert.ok(html.includes(`for="${id}"`), 'label missing for ' + id);
}
assert.ok(html.includes('<form id="hang-form" novalidate>'), 'form missing');
assert.ok(html.includes('type="submit"'), 'submit missing');
assert.ok(html.includes('id="reset"'), 'reset missing');
assert.ok(html.includes('role="alert"'), 'error announcement missing');
assert.ok(html.includes('role="status" aria-live="polite"'), 'result announcement missing');
assert.ok(html.includes('min-height:44px'), 'tap targets');
assert.ok(html.includes('/assets/app.js') && html.includes('/assets/style.css'), 'shared shell assets missing');
assert.ok(html.includes('<option value="metric" selected>'), 'default unit system');
assert.ok(html.includes('id="u-angle"') && html.includes('id="u-load"'), 'unit captions missing');
const ids = new Set([...html.matchAll(/id="([a-z0-9-]+)"/g)].map((match) => match[1]));
for (const match of html.matchAll(/getElementById\("([a-z0-9-]+)"\)/g)) assert.ok(ids.has(match[1]), 'script references missing id ' + match[1]);

console.log(`${slug}: 20 catalog cases, ${checked} oracle comparisons, right-triangle geometry and page contract passed`);
