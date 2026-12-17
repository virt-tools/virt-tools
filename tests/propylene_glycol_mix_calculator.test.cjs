/* Propylene glycol mix: the published freeze and burst table, a seeded sweep,
   the top-up equation against a drain-and-refill simulation, catalog replay and
   the page's offline contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'propylene-glycol-mix-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* propylene-glycol-mix-core:start */';
const endMarker = '/* propylene-glycol-mix-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|fetch\(|localStorage|navigator\./.test(core),
  'the core stays free of DOM and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = PropyleneGlycolMixCore;', sandbox);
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

// ---- Independent model: the same published rows, a closed-form interpolation
// and a closed-form inversion, written without the page's bisection or loops.
const ROWS = [20, 10, 0, -10, -20, -30, -40, -50, -60];
const FREEZE = [18.8, 30.4, 37.7, 44.0, 48.2, 52.4, 56.5, 59.7, 62.8];
const BURST = [12.6, 20.9, 25.1, 29.3, 31.4, 34.6, 36.6, 36.6, 36.6];
const series = (mode) => (mode === 'burst' ? BURST : FREEZE);

const oracleRequired = (tempF, mode) => {
  const rows = series(mode);
  if (tempF >= ROWS[0]) return rows[0];
  if (tempF <= ROWS[ROWS.length - 1]) return rows[rows.length - 1];
  for (let i = 0; i < ROWS.length - 1; i += 1) {
    if (tempF <= ROWS[i] && tempF >= ROWS[i + 1]) {
      const share = (ROWS[i] - tempF) / (ROWS[i] - ROWS[i + 1]);
      return rows[i] + share * (rows[i + 1] - rows[i]);
    }
  }
  return rows[rows.length - 1];
};

const oracleLimit = (conc, mode) => {
  const rows = series(mode);
  const coldest = ROWS[ROWS.length - 1];
  if (conc >= rows[rows.length - 1] - 1e-9) return coldest;
  if (conc < rows[0] - 1e-9) return ROWS[0];
  for (let i = 0; i < rows.length - 1; i += 1) {
    if (conc >= rows[i] - 1e-9 && conc <= rows[i + 1] + 1e-9) {
      if (rows[i + 1] === rows[i]) return ROWS[i + 1];
      const share = (conc - rows[i]) / (rows[i + 1] - rows[i]);
      return ROWS[i] + share * (ROWS[i + 1] - ROWS[i]);
    }
  }
  return coldest;
};

const roundUp = (value) => Math.ceil(value * 10 - 1e-9) / 10;

// ---- The table itself: every row is returned exactly and between rows the
// interpolation is linear and monotone in both directions.
for (const mode of ['freeze', 'burst']) {
  const rows = series(mode);
  for (let i = 0; i < ROWS.length; i += 1) {
    close(C.requirement(ROWS[i], mode), rows[i], mode + ' row ' + ROWS[i]);
  }
  assert.equal(C.requirement(30, mode), rows[0], mode + ' clamps above the table');
  assert.equal(C.requirement(-70, mode), rows[rows.length - 1], mode + ' clamps below the table');
  let previous = -Infinity;
  for (let temp = 20; temp >= -60; temp -= 0.25) {
    const value = C.requirement(temp, mode);
    assert.ok(value >= previous - 1e-12, mode + ' requirement is monotone at ' + temp);
    previous = value;
  }
}

// ---- A sweep of temperatures and concentrations against the closed-form model.
for (const mode of ['freeze', 'burst']) {
  for (let temp = 19.5; temp >= -59.5; temp -= 0.5) {
    close(C.requirement(temp, mode), oracleRequired(temp, mode), mode + ' requirement at ' + temp, 1e-9);
  }
  for (let conc = 12.6; conc <= 63; conc += 0.37) {
    const page = C.protection(conc, mode);
    const expected = oracleLimit(conc, mode);
    close(page.tempF, expected, mode + ' protection at ' + conc.toFixed(2), 1e-6);
    if (expected !== ROWS[0] && expected !== ROWS[ROWS.length - 1]) {
      assert.equal(page.edge, null, mode + ' interior concentration has no edge flag');
    }
  }
  // The inverse really is the inverse: feeding a limit back gives the mix.
  const ceiling = mode === 'burst' ? 35.5 : 60;
  for (let conc = 19.5; conc <= ceiling; conc += 1.5) {
    const limit = C.protection(conc, mode).tempF;
    close(C.requirement(limit, mode), conc, mode + ' limit round trip at ' + conc, 1e-6);
  }
}

// ---- The published top-up example: 120 gallons at 30 percent raised to 50.
close(C.topUp(120, 30, 50), 34.285714285714285, 'the published 34.3 gallon example', 1e-12);
assert.equal(C.topUp(120, 50, 50), 0, 'a mix at the target needs nothing');
assert.equal(C.topUp(120, 55, 50), 0, 'a stronger mix is not diluted');
// A drain and refill of that volume reproduces the target concentration.
for (const [volume, current, target] of [[120, 30, 50], [80, 0, 40.9], [1000, 20, 43.4], [45.5, 12.5, 63]]) {
  const drained = C.topUp(volume, current, target);
  const after = ((volume - drained) * current / 100 + drained) / volume * 100;
  close(after, target, 'drain and refill reaches ' + target + '% at ' + volume + ' units', 1e-9);
}

// ---- A seeded sweep of whole solutions: the volume balance, the ceiling and
// the design margin all hold together.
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
  const unit = random() < 0.5 ? 'gal' : 'L';
  const celsius = random() < 0.5;
  const lowRaw = -55 + random() * 80;
  const low = Number((celsius ? (lowRaw - 32) * 5 / 9 : lowRaw).toFixed(2));
  const volume = unit === 'L' ? 2 + random() * 9000 : 0.5 + random() * 4000;
  const current = Number((random() * 63).toFixed(2));
  const mode = random() < 0.5 ? 'freeze' : 'burst';
  const result = C.solve({
    volume: volume.toFixed(3),
    volumeUnit: unit,
    low: low.toFixed(2),
    tempUnit: celsius ? 'C' : 'F',
    current: current.toFixed(2),
    mode,
  });
  const lowF = celsius ? low * 9 / 5 + 32 : low;
  const designF = lowF - 5;
  const required = roundUp(oracleRequired(designF, mode));
  close(result.required, required, 'required concentration', 1e-9);
  assert.equal(result.need, required > current + 1e-9, 'need flag');
  close(result.glycol + result.water, result.volume, 'the mix adds up to the system volume', 2e-3);
  if (result.need) {
    const simulated = C.topUp(Number(volume.toFixed(3)), current, required);
    close(result.add, Math.round(simulated * 1000) / 1000, 'concentrate to add', 1e-9);
    assert.ok(result.add >= 0, 'a positive addition');
  } else {
    assert.equal(result.add, 0, 'no addition when the mix is already strong enough');
  }
  close(result.designF, Math.round(designF * 10) / 10, 'design temperature', 1e-9);
  checked += 1;
}
assert.equal(checked, 400, 'the sweep ran');

// ---- Boundaries and refusals.
const base = { volume: '50', volumeUnit: 'gal', low: '0', tempUnit: 'F', current: '0', mode: 'freeze' };
const message = (input) => {
  try { C.solve(input); } catch (error) { return error.message; }
  return null;
};
assert.equal(C.solve({ ...base, low: '25' }).required, 18.8, 'the warmest row is accepted');
assert.equal(C.solve({ ...base, low: '-55' }).required, 62.8, 'the coldest row is accepted');
assert.equal(C.solve({ ...base, volume: '0.5' }).volume, 0.5, 'the smallest volume is accepted');
assert.equal(C.solve({ ...base, volume: '20000' }).volume, 20000, 'the largest volume is accepted');
assert.equal(C.solve({ ...base, volume: '20000', volumeUnit: 'L' }).volume, 20000, 'litres are parsed');
assert.equal(message({ ...base, volume: '', low: '', current: '' }),
  C.MESSAGES.empty, 'an empty form is refused by name');
assert.equal(message({ ...base, volume: '0' }), C.MESSAGES.volume, 'a zero volume is refused');
assert.equal(message({ ...base, volume: '20000.5' }), C.MESSAGES.volume, 'a volume above the range is refused');
assert.equal(message({ ...base, volume: '1.9', volumeUnit: 'L' }), C.MESSAGES.volume, 'the litre minimum is enforced');
assert.equal(message({ ...base, low: '25.1' }), C.MESSAGES.low, 'a warmer low is refused');
assert.equal(message({ ...base, low: '-55.1' }), C.MESSAGES.low, 'a colder low is refused');
assert.equal(message({ ...base, low: '0', tempUnit: 'C' }), C.MESSAGES.low, 'celsius is range checked after conversion');
assert.equal(message({ ...base, current: '64' }), C.MESSAGES.current, 'a concentration above 63 is refused');
assert.equal(message({ ...base, current: '-1' }), C.MESSAGES.current, 'a negative concentration is refused');
assert.equal(message({ ...base, mode: 'ice' }), C.MESSAGES.mode, 'an unknown mode is refused');
assert.equal(message({ ...base, volume: '1e3' }), C.MESSAGES.volume, 'exponent notation is refused');
assert.equal(C.solve({ ...base, low: '-20', tempUnit: 'C' }).lowF, -4, 'celsius converts to fahrenheit');
assert.equal(C.solve({ ...base, volume: '100', volumeUnit: 'L' }).volumeUnit, 'L', 'the unit is echoed');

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
assert.ok(replayed >= 60, 'the golden cases publish their fields');

// ---- Catalog metadata and the page contract.
assert.equal(record.name, 'Propylene Glycol Mix Calculator', 'name');
assert.equal(record.category, 'Home Systems', 'category');
assert.equal(record.subcategory, 'Planning', 'planning subcategory');
assert.equal(record.risk, 'moderate', 'risk: a wrong mix can burst a loop but is not life-safety');
assert.equal(record.maturity, 'draft', 'maturity is draft');
assert.equal(record.reviewedAt, null, 'not yet reviewed');
assert.ok(record.description.length > 100, 'description states the input and output');
assert.equal(record.sources.length, 2, 'two sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 80, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url.includes('chempoint.com/insights/dowfrost')),
  'the freeze and burst table source');
assert.ok(record.sources.some((source) => source.url.includes('raypak.com/tech-corner/anti-freeze')),
  'the top-up equation source');
assert.ok(/34\.3 gallons/.test(record.method), 'method states the published worked example');
assert.ok(/5 degrees F/.test(record.method), 'method states the margin');
assert.ok(record.method.length > 800, 'the method explains the table, the equation and the limits');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
for (const alias of ['Hydronic Antifreeze Calculator', 'Glycol Concentration Calculator', 'Glycol Dose Calculator']) {
  assert.ok(record.aliases.includes(alias), 'alias present: ' + alias);
}
assert.equal(catalog.tools.length, 3033, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2771, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Home Systems').length, 78, 'Home Systems count');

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
for (const id of ['volume', 'volume-unit', 'low', 'temp-unit', 'current', 'mode']) {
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

console.log('propylene glycol mix: the 9 published rows in both modes, a 160-point temperature and '
  + '138-point concentration sweep against the closed-form table, the published 34.3 gallon example, '
  + '400 seeded solutions, ' + replayed + ' catalog fields across ' + cases
  + ' cases replayed; page contract passes');
