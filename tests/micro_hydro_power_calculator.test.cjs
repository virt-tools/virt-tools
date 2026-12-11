/* Micro-hydro power: the P = rho g Q H formula, the USBR imperial
   cross-check, unit equivalence, scaling laws, parsing, the catalog replay
   and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'micro-hydro-power-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* micro-hydro-core:start */';
const endMarker = '/* micro-hydro-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(core),
  'the core stays free of DOM, storage and network access');
const M = vm.runInThisContext('(function(){\n' + core + '\nreturn MicroHydro;\n})', { filename: 'micro-hydro-core.js' })();
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const G = 9.80665;
const close = (actual, expected, label, tolerance = 1e-9) => {
  assert.ok(Number.isFinite(actual), label + ': not finite');
  const allowed = Math.max(tolerance, Math.abs(expected) * 1e-9);
  assert.ok(Math.abs(actual - expected) <= allowed,
    label + ': expected ' + expected + ', got ' + actual);
};

// ---- The formula, written out independently of the page core: hydraulic
// power 1000 x g x Q x H watts, electric power times the efficiency, annual
// energy times 8760 hours times the fraction of the year at design flow.
const h = 12, q = 0.25, eff = 62, cf = 45, v = 2.2;
const out = M.compute(h, q, eff, cf, v);
close(out.hydraulicKw, 1000 * G * q * h / 1000, 'hydraulic power');
close(out.electricKw, 1000 * G * q * h / 1000 * eff / 100, 'electric power');
close(out.annualKwh, 1000 * G * q * h / 1000 * eff / 100 * 8760 * cf / 100, 'annual energy');
close(out.penstockMm, Math.sqrt(4 * q / (Math.PI * v)) * 1000, 'penstock diameter');
close(out.penstockIn, Math.sqrt(4 * q / (Math.PI * v)) * 1000 / 25.4, 'penstock inches');

// ---- USBR pamphlet cross-check: THP = Q x H / 8.8 for Q in cfs and H in ft,
// converted to kW, agrees with the page's hydraulic power to about 0.2%.
const imperial = M.compute(100 * 0.3048, 500 * 0.0000630901964, 70, 40, 1.8);
const cfs = 500 * 0.0000630901964 / 0.028316846592;
const usbrHp = cfs * 100 / 8.8;
const pageHp = imperial.hydraulicKw / 0.7456998715822702;
assert.ok(Math.abs(pageHp - usbrHp) / usbrHp < 0.002,
  'USBR THP cross-check: page ' + pageHp + ' hp, USBR ' + usbrHp + ' hp');

// ---- Unit equivalence: 100 ft is 30.48 m, 500 US gpm is 0.0315450982 m3/s,
// 10 cfs is 0.28316846592 m3/s, and L/s is 0.001 m3/s.
close(M.headToMetres('100', 'ft'), 30.48, 'feet to metres');
close(M.flowToCubicMetres('500', 'US gpm'), 0.0315450982, 'US gpm to m3/s');
close(M.flowToCubicMetres('10', 'cfs'), 0.28316846592, 'cfs to m3/s');
close(M.flowToCubicMetres('100', 'L/s'), 0.1, 'litres per second to m3/s');
const feet = M.evaluate({ head: '100', headUnit: 'ft', flow: '100', flowUnit: 'L/s',
  efficiency: '60', capacityFactor: '50', velocity: '2' });
const metres = M.evaluate({ head: '30.48', headUnit: 'm', flow: '0.1', flowUnit: 'm3/s',
  efficiency: '60', capacityFactor: '50', velocity: '2' });
close(feet.electricKw, metres.electricKw, 'the same physical plant in both unit systems', 1e-12);
close(feet.penstockMm, metres.penstockMm, 'the same penstock in both unit systems', 1e-12);

// ---- Scaling laws: power is linear in head, flow and efficiency, energy is
// linear in the time at design flow, and the diameter follows sqrt(Q / v).
const base = M.compute(10, 0.1, 60, 50, 2);
const doubledHead = M.compute(20, 0.1, 60, 50, 2);
const doubledFlow = M.compute(10, 0.2, 60, 50, 2);
const halfEff = M.compute(10, 0.1, 30, 50, 2);
const doubledCf = M.compute(10, 0.1, 60, 100, 2);
const doubledVelocity = M.compute(10, 0.1, 60, 50, 4);
close(doubledHead.electricKw, 2 * base.electricKw, 'power doubles with head');
close(doubledFlow.electricKw, 2 * base.electricKw, 'power doubles with flow');
close(halfEff.electricKw, base.electricKw / 2, 'half the efficiency halves the power');
close(doubledCf.annualKwh, 2 * base.annualKwh, 'energy doubles with the time at design flow');
close(doubledFlow.penstockMm, base.penstockMm * Math.SQRT2, 'diameter follows sqrt of the flow', 1e-12);
close(doubledVelocity.penstockMm, base.penstockMm / Math.SQRT2, 'diameter falls with the square root of velocity', 1e-12);
close(base.annualKwh, base.electricKw * 8760 * 0.5, 'annual energy relation');
assert.ok(base.penstockIn > 0 && base.penstockIn < base.penstockMm, 'inches are smaller than millimetres');

// ---- Monotonicity: more head, flow or efficiency always means more power,
// and the penstock diameter grows with flow but falls with velocity.
let previous = -1;
for (let step = 0; step <= 10; step += 1) {
  const swept = M.compute(0.5 + step, 0.01 + step * 0.02, 10 + step * 8, 1 + step * 9, 0.5 + step * 0.5);
  assert.ok(swept.electricKw >= previous, 'power grows across the sweep');
  previous = swept.electricKw;
}
assert.ok(M.compute(10, 0.1, 60, 50, 2).penstockMm > M.compute(10, 0.05, 60, 50, 2).penstockMm,
  'more flow needs a wider penstock');
assert.ok(M.compute(10, 0.1, 60, 50, 4).penstockMm < M.compute(10, 0.1, 60, 50, 2).penstockMm,
  'a faster penstock can be narrower');

// ---- Seeded sweep: finite, non-negative outputs inside their expected
// bounds, and no NaN at the edges of the accepted ranges.
function makeRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
const random = makeRandom(20261211);
let swept = 0;
for (let index = 0; index < 400; index += 1) {
  const head = 0.5 + random() * 499.5;
  const flow = 0.001 + random() * 19.999;
  const efficiency = 10 + random() * 85;
  const capacity = 1 + random() * 99;
  const velocity = 0.5 + random() * 5.5;
  const result = M.compute(head, flow, efficiency, capacity, velocity);
  for (const [label, value] of Object.entries(result)) {
    assert.ok(Number.isFinite(value), 'sweep ' + label + ' is finite');
    assert.ok(value > 0, 'sweep ' + label + ' is positive');
  }
  close(result.electricKw, result.hydraulicKw * efficiency / 100, 'sweep efficiency relation');
  close(result.penstockMm, Math.sqrt(4 * flow / (Math.PI * velocity)) * 1000, 'sweep diameter');
  swept += 1;
}

// ---- Parsing: numbers and plain decimal strings are accepted, blanks, words,
// signed values and exponent notation are refused.
assert.equal(M.parseNumber(12.5, 'bad'), 12.5, 'a number is accepted');
assert.equal(M.parseNumber(' 12.5 ', 'bad'), 12.5, 'whitespace is trimmed');
assert.equal(M.parseNumber('0.001', 'bad'), 0.001, 'a small decimal string is accepted');
const refuses = (value) => assert.throws(() => M.parseNumber(value, 'bad'),
  (error) => error.message === 'bad', 'refuses ' + JSON.stringify(value));
refuses('');
refuses('half');
refuses('-2');
refuses('1e3');
refuses('1,000');
refuses(NaN);
refuses(Infinity);

// ---- Catalog metadata.
assert.equal(record.name, 'Micro-Hydro Power Calculator', 'name');
assert.equal(record.category, 'Environment', 'Environment category');
assert.equal(record.subcategory, 'Estimation & calculation', 'estimation subcategory');
assert.equal(record.risk, 'moderate', 'risk is moderate: planning output, not equipment design');
assert.equal(record.maturity, 'draft', 'maturity is draft like the other new pages');
assert.equal(record.reviewedAt, null, 'not yet reviewed');
assert.equal(record.listed, true, 'listed');
assert.ok(/power/.test(record.description) && /penstock/.test(record.description), 'description names the outputs');
assert.equal(record.sources.length, 2, 'two sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 80, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url.includes('usbr.gov/power/edu/pamphlet.pdf')),
  'the USBR pamphlet is cited');
assert.ok(record.sources.some((source) => source.url.includes('Hydroelectricity')), 'the formula reference is cited');
assert.ok(/rho x g x Q x H/.test(record.method), 'method states the hydraulic formula');
assert.ok(/sqrt\(4Q/.test(record.method), 'method states the diameter formula');
assert.ok(/8760/.test(record.method) && /upper bound/.test(record.method), 'method states the energy relation and its bound');
assert.ok(/0\.3048/.test(record.method) && /0\.0000630901964/.test(record.method), 'method states the unit factors');
assert.ok(record.method.length > 1200, 'the method explains the formulas and limits');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
for (const alias of ['Micro Hydro Power Calculator', 'Penstock Diameter Calculator']) {
  assert.ok(record.aliases.includes(alias), 'alias present: ' + alias);
}
assert.equal(catalog.tools.length, 2889, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2628, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Environment').length, 73, 'Environment count');

// ---- Slug, name and aliases are unique across every record.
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

// ---- Replay every catalog test case.
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(kinds('golden'), 5, 'five golden cases');
assert.equal(kinds('boundary'), 4, 'four boundary cases');
assert.equal(kinds('validation'), 6, 'six validation cases');
let replayed = 0;
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    let thrown = null;
    try {
      M.evaluate(testCase.input);
    } catch (error) {
      thrown = error.message;
    }
    assert.equal(thrown, testCase.expectedError, testCase.name + ' refusal message');
    replayed += 1;
    continue;
  }
  const result = M.evaluate(testCase.input);
  for (const key of ['headM', 'flowM3s', 'hydraulicKw', 'electricKw', 'annualKwh', 'penstockMm', 'penstockIn']) {
    close(result[key], testCase.expected[key], testCase.name + ' ' + key, 1e-9);
  }
  replayed += 1;
}

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 10, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label for="head">/.test(html) && /<label for="flow">/.test(html), 'head and flow have labels');
assert.ok(/<label for="efficiency">/.test(html) && /<label for="capacity">/.test(html) && /<label for="velocity">/.test(html),
  'the three secondary inputs have labels');
assert.ok(/aria-label="Head unit"/.test(html) && /aria-label="Flow unit"/.test(html), 'both unit selects are labelled');
assert.ok(/aria-live="polite"/.test(html), 'the power result is announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height: 44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/\.mh-pair select \{ flex: 0 0 auto; width: auto;/.test(html), 'unit selects keep their own width in the flex row');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/@media \(max-width: 460px\)/.test(html), 'the layout collapses on narrow screens');
assert.ok(/overflow-wrap: anywhere/.test(html), 'long values wrap');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import|<link[^>]+href="(?!\/assets\/style\.css)/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(!/\son[a-z]+="/i.test(html), 'no inline event handlers');

console.log('micro-hydro calculator: ' + swept + ' seeded plants, USBR THP cross-check, unit equivalence, '
  + 'scaling laws and ' + replayed + ' catalog cases replayed, page contract passes');
