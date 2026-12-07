/* Tankless water heater sizing: parsing and validation, the flow-through energy
   balance, the rating round-up, the capacity table, catalog replay and the page
   contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'tankless-water-heater-sizing';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* tankless-core:start */';
const endMarker = '/* tankless-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = TanklessCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (spec) => plain(C.calculate(spec));
const failure = (spec) => {
  try { C.calculate(spec); } catch (error) { return error.message; }
  return null;
};
const fieldOf = (spec) => {
  try { C.calculate(spec); } catch (error) { return error.field; }
  return null;
};
const DEG = '\u00b0F';
const base = { flow: '3.5', inlet: '50', outlet: '120', efficiency: '95' };

// ---- Exported contract.
assert.equal(C.LB_PER_GALLON, 8.33);
assert.equal(C.BTU_PER_KWH, 3412.142);
assert.equal(C.BTUH_PER_GPM_F, 499.8, '8.33 lb/gal x 60 min/h x 1 BTU/lb.F');
assert.deepEqual(plain(C.RISES), [40, 50, 60, 70, 80]);
assert.equal(C.RESIDENTIAL_MAX, 199000);
assert.deepEqual(Object.keys(plain(C.LIMITS)), ['flow', 'inlet', 'outlet', 'efficiency']);
assert.equal(C.parseNumber(' 12.5 ', 'value'), 12.5);
assert.equal(C.parseNumber('12,5', 'value'), 12.5);
assert.equal(C.parseNumber('1e2', 'value'), 100);
assert.equal(C.round(128895.789, 3), 128895.789);
assert.equal(C.round(0.05, 1), 0.1, 'rounding is half up');
assert.equal(C.show(3.5, 2), '3.5');
assert.equal(C.show(50, 2), '50');
assert.equal(C.group(122451), '122,451');
assert.equal(C.group(129000), '129,000');
assert.equal(C.group(999), '999');

// ---- The published relation and the rating round-up.
const sized = run(base);
assert.equal(sized.big, '129,000 BTU/h');
assert.equal(sized.riseText, '70 ' + DEG);
assert.equal(sized.deliveredText, '122,451 BTU/h', '499.8 x 3.5 x 70');
assert.equal(sized.grossText, '128,896 BTU/h', 'delivered over 0.95');
assert.equal(sized.kwText, '35.9 kW');
assert.equal(sized.capacity40, '6.1 gpm');
assert.equal(sized.capacity50, '4.9 gpm');
assert.equal(sized.capacity60, '4.1 gpm');
assert.equal(sized.capacity70, '3.5 gpm');
assert.equal(sized.capacity80, '3.1 gpm');
assert.equal(sized.warning, null);
assert.equal(sized.rows.length, 10);
assert.deepEqual(sized.rows.map((row) => row[0]), [
  'Temperature rise', 'Heat delivered to the water', 'Gross input required', 'Efficiency',
  'Electric equivalent', 'Capacity at 40 ' + DEG + ' rise', 'Capacity at 50 ' + DEG + ' rise',
  'Capacity at 60 ' + DEG + ' rise', 'Capacity at 70 ' + DEG + ' rise', 'Capacity at 80 ' + DEG + ' rise'
]);
assert.ok(Math.abs(sized.delivered - 499.8 * 3.5 * 70) < 1e-9);
assert.equal(sized.rating, 129000);
assert.ok(sized.rating >= sized.gross && sized.rating - sized.gross < 1000, 'the rating rounds up to 1,000');
assert.ok(Number(sized.capacity70.replace(' gpm', '')) >= 3.5, 'the quoted capacity covers the design flow');

const exact = run({ flow: '2', inlet: '40', outlet: '120', efficiency: '100' });
assert.equal(exact.deliveredText, '79,968 BTU/h');
assert.equal(exact.grossText, '79,968 BTU/h', 'full efficiency adds nothing to the input');
assert.equal(exact.big, '80,000 BTU/h');

const nonCondensing = run({ flow: '3', inlet: '45', outlet: '115', efficiency: '82' });
assert.ok(/^[\d,]+ BTU\/h$/.test(nonCondensing.grossText), 'the gross input is grouped BTU/h');
assert.equal(nonCondensing.efficiencyText, '82%');
assert.equal(nonCondensing.big, '128,000 BTU/h');
assert.ok(nonCondensing.gross > nonCondensing.delivered, 'a lossy heater draws more than it delivers');

const above = run({ flow: '5', inlet: '50', outlet: '140', efficiency: '80' });
assert.equal(above.big, '282,000 BTU/h');
assert.ok(/199,000 BTU\/h ceiling/.test(above.warning), 'a rating above the residential ceiling is flagged');

// ---- A wider rise always lowers the quoted capacity, and a bigger flow never
// lowers the rating.
let previousCapacity = Infinity;
for (const step of C.RISES) {
  const value = above.capacity[C.RISES.indexOf(step)].gpm;
  assert.ok(value < previousCapacity, 'capacity falls as the rise grows');
  previousCapacity = value;
}
let previousRating = 0;
for (const flow of [0.1, 0.5, 1, 2.5, 5, 10, 25, 50]) {
  const result = run({ flow: String(flow), inlet: '50', outlet: '120', efficiency: '95' });
  assert.ok(result.rating >= previousRating, 'the rating is monotonic in flow at ' + flow);
  previousRating = result.rating;
}

// ---- Seeded trials against an independent metric-path oracle: litres per
// minute, 1 kg per litre, 4.186 kJ per kg per K, then J/s to BTU/h.
const seeded = (() => {
  let state = 202612010139;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
})();
for (let trial = 0; trial < 200; trial += 1) {
  const flow = 0.2 + seeded() * 9.8;
  const inlet = 32 + seeded() * 40;
  const outlet = 90.5 + seeded() * 100;
  const efficiency = 70 + seeded() * 30;
  const result = run({ flow: String(flow), inlet: String(inlet), outlet: String(outlet), efficiency: String(efficiency) });
  const litresPerMinute = flow * 3.785411784;
  const riseCelsius = (outlet - inlet) / 1.8;
  const kw = (litresPerMinute / 60) * 1 * 4.186 * riseCelsius;
  const metricBtu = kw * 3412.142;
  const delta = Math.abs(metricBtu - result.delivered) / metricBtu;
  assert.ok(delta < 0.01, 'the imperial and metric paths agree within one percent: ' + delta);
  assert.ok(result.rating >= result.gross, 'the rating covers the required input');
  assert.ok(result.rating - result.gross < 1000 + 1e-6, 'the rating is the next whole 1,000');
  const design = result.capacity[C.RISES.indexOf(40)].gpm;
  assert.ok(design > 0, 'capacity is positive');
  const atDesignRise = result.rating * (efficiency / 100) / (C.BTUH_PER_GPM_F * result.rise);
  assert.ok(atDesignRise >= flow - 1e-9, 'the unit holds at least the design flow at the design rise');
  assert.equal(result.rise, outlet - inlet);
}

// ---- Validation and the field names an operator sees marked.
assert.equal(failure(base), null);
assert.equal(failure({ flow: '3,5', inlet: '50', outlet: '120', efficiency: '95' }), null, 'a decimal comma is accepted');
assert.equal(failure({ flow: '', inlet: '50', outlet: '120', efficiency: '95' }), 'Enter a number for the flow rate.');
assert.equal(failure({ flow: 'abc', inlet: '50', outlet: '120', efficiency: '95' }), 'Enter a number for the flow rate.');
assert.equal(failure({ flow: '0', inlet: '50', outlet: '120', efficiency: '95' }), 'The flow rate must be between 0.1 and 50 gpm.');
assert.equal(failure({ flow: '51', inlet: '50', outlet: '120', efficiency: '95' }), 'The flow rate must be between 0.1 and 50 gpm.');
assert.equal(failure({ flow: '2', inlet: '31', outlet: '120', efficiency: '95' }), 'The inlet temperature must be between 32 and 120 degrees F.');
assert.equal(failure({ flow: '2', inlet: '50', outlet: '89', efficiency: '95' }), 'The hot water temperature must be between 90 and 212 degrees F.');
assert.equal(failure({ flow: '2', inlet: '120', outlet: '120', efficiency: '95' }), 'The hot water temperature must be above the inlet temperature.');
assert.equal(failure({ flow: '2', inlet: '50', outlet: '120', efficiency: '49' }), 'The efficiency must be between 50 and 100 percent.');
assert.equal(fieldOf({ flow: '0', inlet: '50', outlet: '120', efficiency: '95' }), 'flow');
assert.equal(fieldOf({ flow: '2', inlet: '31', outlet: '120', efficiency: '95' }), 'inlet');
assert.equal(fieldOf({ flow: '2', inlet: '120', outlet: '120', efficiency: '95' }), 'outlet');
assert.equal(fieldOf({ flow: '2', inlet: '50', outlet: '120', efficiency: '49' }), 'efficiency');

// ---- The catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(record.name, 'Tankless Water Heater Sizing');
assert.equal(record.category, 'Home Systems');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.method.length > 700, 'method paragraph describes the model');
assert.equal(record.sources.length, 2);
for (const source of record.sources) {
  assert.ok(/^https:\/\//.test(source.url), 'source URL is https');
  assert.ok(source.title.length > 60, 'source title is specific');
}
assert.ok(record.sources.some((source) => /British thermal unit/i.test(source.title)));
assert.ok(record.sources.some((source) => /Tankless water heating/i.test(source.title)));
assert.equal(record.testCases.length, 20);
assert.equal(record.testCases.filter((test) => test.kind === 'golden').length, 8);
assert.equal(record.testCases.filter((test) => test.kind === 'boundary').length, 6);
assert.equal(record.testCases.filter((test) => test.kind === 'validation').length, 6);
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are unique');
for (const tag of record.tags) assert.equal(tag, tag.toLowerCase(), 'tags are lowercase');
for (const tag of ['home-systems', 'water-heater', 'tankless', 'btu']) {
  assert.ok(record.tags.includes(tag), 'tag present: ' + tag);
}

// ---- Catalog-wide uniqueness and the growth pins.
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
assert.equal(catalog.tools.length, 2798, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2537, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Home Systems').length, 69, 'Home Systems count');

// ---- Replay every catalog case.
const KEYS = ['big', 'riseText', 'deliveredText', 'grossText', 'efficiencyText', 'kwText',
  'capacity40', 'capacity50', 'capacity60', 'capacity70', 'capacity80', 'warning'];
let replayed = 0;
for (const testCase of record.testCases) {
  if ('expectedError' in testCase.expected) {
    assert.equal(failure(testCase.input), testCase.expected.expectedError, testCase.name);
    assert.equal(fieldOf(testCase.input), testCase.expected.expectedField, testCase.name + ': field');
    replayed += 1;
    continue;
  }
  const result = run(testCase.input);
  for (const [key, want] of Object.entries(testCase.expected)) {
    assert.ok(KEYS.includes(key), 'known expected key: ' + key);
    assert.equal(result[key], want, testCase.name + ': ' + key);
  }
  replayed += 1;
}
assert.equal(replayed, record.testCases.length);

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 9, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
for (const id of ['in-flow', 'in-inlet', 'in-outlet', 'in-eff']) {
  assert.ok(new RegExp('<label for="' + id + '"').test(html), 'control has a visible label: ' + id);
}
assert.ok(/aria-describedby="help"/.test(html), 'the inputs explain their ranges');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/setAttribute\("aria-invalid"/.test(html), 'invalid input is marked');
assert.ok(/<input type="text" id="in-eff"[^>]*value="95"/.test(html), 'condensing efficiency is prefilled');
assert.ok(/<p class="warn" id="warn" hidden>/.test(html), 'the ceiling warning starts hidden');
assert.ok(/\.warn\[hidden\]\{display:none\}/.test(html), 'a hidden warning is really removed');
assert.ok(/addEventListener\("input"/.test(html) && /addEventListener\("change"/.test(html), 'edits re-render');
assert.ok(/textContent = row\[0\]|key\.textContent = row\[0\]/.test(html), 'labels are written as text, not markup');
assert.ok(!/innerHTML/.test(html), 'no markup is assembled from values');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/class="back"|&larr;/.test(html), 'the shell owns the back link');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('tankless water heater sizing: 200 seeded trials, 20 catalog cases and the page contract pass');
