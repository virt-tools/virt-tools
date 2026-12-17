/* Wine sulfite: the sulfite equilibrium against an independent closed form,
   the published Enartis table, the metabisulfite yield against molar masses, a
   seeded sweep, catalog replay and the page's offline contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'wine-sulfite-dosing-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* wine-sulfite-core:start */';
const endMarker = '/* wine-sulfite-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|fetch\(|localStorage|navigator\./.test(core),
  'the core stays free of DOM and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = WineSulfiteCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const plain = (value) => JSON.parse(JSON.stringify(value));
const close = (actual, expected, label, tolerance = 1e-9) => {
  assert.ok(Number.isFinite(actual), label + ': not finite');
  assert.ok(Math.abs(actual - expected) <= tolerance,
    label + ': expected ' + expected + ', got ' + actual);
};
const round = (value, places) => {
  const scale = 10 ** places;
  const rounded = Math.round(value * scale) / scale;
  return rounded === 0 ? 0 : rounded;
};
// A printed value must sit within half of its last digit of the real number;
// comparing two independently rounded copies of a value that lands exactly on
// a tie can be a whole step apart. The catalog goldens pin the exact figures.
const closePrinted = (actual, raw, places, label) =>
  close(actual, raw, label, 0.5 * 10 ** -places + 1e-9);

// ---- Independent model: the same equilibrium written as a ratio of
// concentrations (10^-pH / (10^-pKa + 10^-pH)) instead of the page's factor.
const PKA = 1.81;
const oracleShare = (pH) => (10 ** -pH) / (10 ** -PKA + 10 ** -pH);
const oracleNeeded = (target, pH) => target / oracleShare(pH);

// The equilibrium is exact and reciprocal.
for (let pH = 2.8; pH <= 4.2001; pH += 0.01) {
  close(C.share(pH), oracleShare(pH), 'share at pH ' + pH.toFixed(2), 1e-12);
  for (const target of [0.1, 0.5, 0.8, 1.5, 2]) {
    close(C.freeNeeded(target, pH), oracleNeeded(target, pH), 'free needed at pH ' + pH.toFixed(2), 1e-9);
  }
}
assert.ok(Math.abs(C.share(3.5) - 0.02) < 1e-4, 'pH 3.5 is 2.0% molecular to the published rounding');
assert.ok(Math.abs(C.freeNeeded(0.8, 3.5) - 40) < 0.05, 'the published 0.8 / 0.02 = 40 mg/L row');

// The share falls and the requirement rises with pH, monotonically.
let previousShare = Infinity;
let previousFree = 0;
for (let pH = 2.8; pH <= 4.2001; pH += 0.005) {
  const share = C.share(pH);
  const free = C.freeNeeded(0.8, pH);
  assert.ok(share < previousShare, 'the molecular share falls at pH ' + pH.toFixed(3));
  assert.ok(free > previousFree, 'the free SO2 needed rises at pH ' + pH.toFixed(3));
  previousShare = share;
  previousFree = free;
}

// ---- The published Enartis table: shares at the half-tenth rows and the free
// SO2 needed for 0.8 mg/L at the tenth rows, both read off the chart.
const PUBLISHED_SHARE = [
  [3.0, 6.1], [3.05, 5.3], [3.1, 4.9], [3.15, 4.3], [3.2, 3.9], [3.25, 3.4], [3.3, 3.1],
  [3.35, 2.7], [3.4, 2.5], [3.45, 2.2], [3.5, 2.0], [3.55, 1.8], [3.6, 1.6], [3.65, 1.4],
  [3.7, 1.3], [3.75, 1.1], [3.8, 1.0], [3.85, 0.9], [3.9, 0.8], [3.95, 0.7], [4.0, 0.7],
];
for (const [pH, percent] of PUBLISHED_SHARE) {
  close(round(C.share(pH) * 100, 2), percent, 'published share at ' + pH, 0.2);
}
const PUBLISHED_FREE = [
  [3.0, 13], [3.1, 16], [3.2, 21], [3.3, 26], [3.4, 32], [3.5, 40], [3.6, 50],
  [3.7, 63], [3.8, 79], [3.9, 99], [4.0, 125],
];
for (const [pH, ppm] of PUBLISHED_FREE) {
  close(round(C.freeNeeded(0.8, pH), 1), ppm, 'published free SO2 at ' + pH, Math.max(1, ppm * 0.05));
}

// ---- The salt yield: metabisulfite releases two SO2 units per K2S2O5 unit.
const molarYield = (2 * 64.066) / 222.326;
close(C.YIELD, molarYield, 'the 57.6% yield matches the molar masses', 1e-3);
close(C.dose(30.31578947368421, 19, 1), 1, 'WineMaker Magazine: 1 g in 19 L adds 30.3 mg/L', 1e-9);
close(C.dose(35, 1500, 1.3), 118.49, 'Vinlab binding example', 0.01);

// ---- The chart the page draws: eleven rows at the tenth pH values.
const rows = C.chart(0.8);
assert.equal(rows.length, 11, 'eleven chart rows');
assert.equal(rows[0].pH, 3, 'the chart starts at pH 3.0');
assert.equal(rows[10].pH, 4, 'the chart ends at pH 4.0');
for (const row of rows) {
  close(row.share, round(C.share(row.pH) * 100, 2), 'chart share at ' + row.pH, 1e-12);
  close(row.free, round(C.freeNeeded(0.8, row.pH), 1), 'chart free at ' + row.pH, 1e-12);
}

// ---- A seeded sweep of whole solutions against the independent model.
function makeRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
const random = makeRandom(20261217);
let checked = 0;
for (let index = 0; index < 400; index += 1) {
  const unit = random() < 0.5 ? 'L' : 'gal';
  const pH = Number((2.8 + random() * 1.4).toFixed(2));
  const target = Number((0.1 + random() * 1.9).toFixed(2));
  const current = Number((random() * 120).toFixed(2));
  const binding = ['0', '30', '120'][Math.floor(random() * 3)];
  const factor = { 0: 1, 30: 1.3, 120: 2.2 }[binding];
  const litres = unit === 'L' ? 1 + random() * 4000 : 1 + random() * 1000;
  const result = C.solve({
    volume: litres.toFixed(3),
    volumeUnit: unit,
    ph: pH.toFixed(2),
    current: current.toFixed(2),
    target: target.toFixed(2),
    binding,
  });
  const share = oracleShare(pH);
  const neededRaw = target * (1 / share);
  const addRaw = Math.max(0, neededRaw - current);
  closePrinted(result.share, share * 100, 2, 'share');
  closePrinted(result.needed, neededRaw, 1, 'free SO2 needed');
  closePrinted(result.molecularNow, current * share, 3, 'molecular now');
  assert.equal(result.factor, factor, 'binding factor');
  assert.equal(result.need, addRaw > 1e-9, 'need flag');
  if (result.need) {
    closePrinted(result.add, addRaw, 1, 'free SO2 to add');
    const dose = addRaw * (unit === 'gal' ? Number(litres.toFixed(3)) * 3.785411784 : Number(litres.toFixed(3)))
      * factor / 1000 / 0.576;
    closePrinted(result.dose, dose, 2, 'dose');
    // The dose really delivers the shortfall at the chosen factor, within the
    // half-centigram the printed grams can hide at this batch size.
    const delivered = result.dose * 1000 * 0.576 / result.litres / factor;
    close(delivered, addRaw, 'the dose delivers the shortfall', 0.0051 * 1000 * 0.576 / result.litres / factor + 1e-6);
    assert.ok(result.dose > 0, 'a positive dose');
  } else {
    assert.equal(result.add, 0, 'no addition above the target');
    assert.equal(result.dose, 0, 'no dose above the target');
  }
  checked += 1;
}
assert.equal(checked, 400, 'the sweep ran');

// ---- Boundaries, unit handling and refusals.
const base = { volume: '23', volumeUnit: 'L', ph: '3.5', current: '10', target: '0.8', binding: '0' };
const message = (input) => {
  try { C.solve(input); } catch (error) { return error.message; }
  return null;
};
assert.equal(C.solve({ ...base, ph: '2.8' }).pH, 2.8, 'the lowest pH is accepted');
assert.equal(C.solve({ ...base, ph: '4.2' }).pH, 4.2, 'the highest pH is accepted');
assert.equal(C.solve({ ...base, volume: '1' }).volume, 1, 'the smallest volume is accepted');
assert.equal(C.solve({ ...base, volume: '100000' }).volume, 100000, 'the largest volume is accepted');
assert.equal(C.solve({ ...base, current: '200' }).current, 200, 'the highest free SO2 is accepted');
assert.equal(C.solve({ ...base, target: '0.1' }).target, 0.1, 'the lowest target is accepted');
assert.equal(C.solve({ ...base, target: '2' }).target, 2, 'the highest target is accepted');
close(C.solve({ ...base, volume: '5', volumeUnit: 'gal' }).litres, 18.927, 'gallons convert to litres', 1e-9);
assert.equal(C.solve({ ...base, binding: '' }).factor, 1, 'a blank binding allowance means none');
assert.equal(message({ ...base, volume: '', ph: '', current: '', target: '' }), C.MESSAGES.empty,
  'an empty form is refused by name');
assert.equal(message({ ...base, volume: '0' }), C.MESSAGES.volume, 'a zero volume is refused');
assert.equal(message({ ...base, volume: '100001' }), C.MESSAGES.volume, 'a volume above the range is refused');
assert.equal(message({ ...base, volume: '0.26', volumeUnit: 'gal' }), C.MESSAGES.volume,
  'the gallon minimum is enforced in litres');
assert.equal(message({ ...base, ph: '2.7' }), C.MESSAGES.ph, 'a pH below the model is refused');
assert.equal(message({ ...base, ph: '4.3' }), C.MESSAGES.ph, 'a pH above the model is refused');
assert.equal(message({ ...base, current: '201' }), C.MESSAGES.current, 'a free SO2 above 200 is refused');
assert.equal(message({ ...base, current: '-1' }), C.MESSAGES.current, 'a negative free SO2 is refused');
assert.equal(message({ ...base, target: '0.05' }), C.MESSAGES.target, 'a target below 0.1 is refused');
assert.equal(message({ ...base, target: '2.1' }), C.MESSAGES.target, 'a target above 2 is refused');
assert.equal(message({ ...base, binding: '45' }), C.MESSAGES.binding, 'an unknown allowance is refused');
assert.equal(message({ ...base, volume: '2e3' }), C.MESSAGES.volume, 'exponent notation is refused');
assert.equal(message({ ...base, ph: '3.567' }), C.MESSAGES.ph, 'a three-decimal pH is refused');

// ---- Catalog replay.
let replayed = 0;
let cases = 0;
for (const testCase of record.testCases) {
  cases += 1;
  const run = () => C.solve(testCase.input);
  if (testCase.kind === 'validation') {
    assert.throws(run, (error) => error.message === testCase.expectedError, testCase.name);
    continue;
  }
  const result = plain(run());
  for (const [field, expected] of Object.entries(testCase.expected)) {
    if (typeof expected === 'number') {
      close(result[field], expected, testCase.name + ' ' + field, 1e-6);
    } else {
      assert.equal(result[field], expected, testCase.name + ' ' + field);
    }
    replayed += 1;
  }
}
assert.ok(cases >= 14, 'the catalog carries at least fourteen cases');
assert.ok(replayed >= 90, 'the golden cases publish their fields');

// ---- Catalog metadata and the page contract.
assert.equal(record.name, 'Wine Sulfite & Molecular SO2 Calculator', 'name');
assert.equal(record.category, 'Food', 'category');
assert.equal(record.subcategory, 'Estimation & calculation', 'subcategory');
assert.equal(record.risk, 'moderate', 'risk: a sulfite dose changes the wine but is not life-safety');
assert.equal(record.maturity, 'draft', 'maturity is draft');
assert.equal(record.reviewedAt, null, 'not yet reviewed');
assert.ok(record.description.length > 100, 'description states the input and output');
assert.equal(record.sources.length, 3, 'three sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 80, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url.includes('enartis.com') && source.url.endsWith('.pdf')),
  'the equilibrium table source');
assert.ok(record.sources.some((source) => source.url.includes('vinlab.com')),
  'the metabisulfite and binding source');
assert.ok(record.sources.some((source) => source.url.includes('winemakermag.com')),
  'the 57.6% anchor source');
assert.ok(/1\.81/.test(record.method), 'method states the pKa');
assert.ok(/57\.6 percent/.test(record.method), 'method states the salt yield');
assert.ok(/40 mg\/L/.test(record.method), 'method states the published worked row');
assert.ok(/1\.3/.test(record.method) && /2\.2/.test(record.method), 'method states the binding factors');
assert.ok(record.method.length > 800, 'the method explains the equilibrium, the dose and the limits');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
for (const alias of ['Molecular SO2 Calculator', 'Free SO2 Calculator', 'Sulfite Addition Calculator']) {
  assert.ok(record.aliases.includes(alias), 'alias present: ' + alias);
}
assert.equal(catalog.tools.length, 3038, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2776, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Food').length, 78, 'Food count');

// ---- The slug, name and aliases are unique across every record.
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

const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 8, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
for (const id of ['volume', 'volume-unit', 'ph', 'current', 'target', 'binding']) {
  assert.ok(html.includes('<label for="' + id + '"'), 'control is labelled: ' + id);
}
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/@media \(max-width:600px\)/.test(html), 'the layout collapses on narrow screens');
assert.ok(/overflow-wrap:anywhere/.test(html), 'long values wrap');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import|<link[^>]+href="(?!\/assets\/style\.css)/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(!/\son[a-z]+="/i.test(html), 'no inline event handlers');

console.log('wine sulfite: the equilibrium against a closed form over 141 pH points, the 21-row '
  + 'published share table and its 11-row free SO2 column, the 57.6% yield against the molar masses, '
  + '400 seeded solutions, ' + replayed + ' catalog fields across ' + cases + ' cases replayed; '
  + 'page contract passes');
