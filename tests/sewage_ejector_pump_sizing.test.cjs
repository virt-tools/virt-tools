/* Sewage ejector pump sizing: parsing and validation, the fixture-unit and code
   minimum rules, basin and cycling arithmetic, Hazen-Williams head, catalog
   replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'sewage-ejector-pump-sizing';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* ejector-core:start */';
const endMarker = '/* ejector-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = EjectorCore;', sandbox);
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
const base = { wc: '1', lavatory: '1', tub: '1', sink: '0', pipe: '2', diameter: '24', depth: '24',
  travel: '10', lift: '8', run: '40', fittings: '15' };
const spec = (over) => Object.assign({}, base, over);
const GAL_PER_CUIN = 1 / 231;

// ---- Exported contract and the published constants.
assert.equal(C.HAZEN_C, 150);
assert.equal(C.GAL_PER_CUIN, GAL_PER_CUIN, '231 cubic inches to the US gallon');
assert.equal(C.PSI_PER_FT, 0.433);
assert.equal(C.VELOCITY_FACTOR, 0.4087);
assert.equal(C.MAX_STARTS, 12);
assert.deepEqual(plain(C.PIPE), {
  '2': { id: 2.067, min: 21, label: '2 in' },
  '2.5': { id: 2.469, min: 30, label: '2 1/2 in' },
  '3': { id: 3.068, min: 46, label: '3 in' }
});
assert.deepEqual(plain(C.PIPE)['2'].min, 21, 'Table 712.4.2 for a 2 in discharge');
assert.deepEqual(plain(C.PIPE)['2.5'].min, 30, 'Table 712.4.2 for a 2 1/2 in discharge');
assert.deepEqual(plain(C.PIPE)['3'].min, 46, 'Table 712.4.2 for a 3 in discharge');
assert.deepEqual(plain(C.FIXTURES).map((f) => [f.key, f.dfu]),
  [['wc', 4], ['lavatory', 1], ['tub', 2], ['sink', 2]], 'drainage fixture units');
assert.equal(C.parseNumber(' 12.5 ', 'value'), 12.5);
assert.equal(C.parseNumber('12,5', 'value'), 12.5);
assert.equal(C.round(0.05, 1), 0.1, 'rounding is half up');
assert.equal(C.show(47, 1), '47');
assert.equal(C.show(19.6, 1), '19.6');
assert.equal(C.group(1200), '1,200');

// ---- The worked example: 7 DFU on a 2 in discharge in a 24 by 24 in basin.
const sized = run(base);
assert.equal(sized.big, '21 gpm');
assert.equal(sized.dfuText, '7 DFU', '1 x 4 + 1 x 1 + 1 x 2');
assert.equal(sized.inflowText, '3.5 gpm', 'two fixture units per gallon per minute');
assert.equal(sized.codeMinText, '21 gpm');
assert.equal(sized.capacityText, '21 gpm');
assert.equal(sized.velocityText, '2.0 ft/s', 'the table minimum is the scouring velocity');
assert.equal(sized.basinText, '47 gal');
assert.equal(sized.drawdownText, '19.6 gal');
assert.equal(sized.refillText, '5.6 min');
assert.equal(sized.startsText, '10.7');
assert.equal(sized.runtimeText, '67 s');
assert.equal(sized.frictionText, '0.44 ft');
assert.equal(sized.tdhText, '8.44 ft');
assert.equal(sized.psiText, '3.7 psi');
assert.equal(sized.solidsText, '2 in');
assert.equal(sized.warning, null);
assert.equal(sized.rows.length, 14);
assert.deepEqual(sized.rows.map((row) => row[0]), [
  'Drainage load', 'Inflow equivalent', 'Code minimum, 2 in discharge',
  'Pump capacity to specify', 'Flow velocity', 'Basin volume', 'Drawdown volume',
  'Refill time', 'Starts per hour', 'Pump run time', 'Friction loss',
  'Total dynamic head', 'Discharge pressure', 'Solids to pass'
]);
assert.ok(Math.abs(sized.tdh - (8 + 0.44)) < 0.01, 'head is lift plus friction');
assert.ok(Math.abs(sized.basinVolume - Math.PI / 4 * 576 * 24 * GAL_PER_CUIN) < 1e-9);
assert.ok(Math.abs(sized.drawdown - Math.PI / 4 * 576 * 10 * GAL_PER_CUIN) < 1e-9);
assert.ok(Math.abs(sized.starts - 60 * 3.5 / 19.6) < 0.3, 'starts follow the refill time');
assert.match(sized.sub, /^at 8\.44 ft of total dynamic head \(3\.7 psi\) for a 7 DFU drainage load$/);

// A laundry-only basin carries no water closets, so no 2 in solids requirement.
assert.equal(run(spec({ wc: '0', lavatory: '0', tub: '0', sink: '2' })).solidsText, '1/2 in');

// ---- The code minimum and the inflow both bound the capacity.
assert.equal(run(spec({ pipe: '2.5' })).capacityText, '30 gpm');
assert.equal(run(spec({ pipe: '3' })).capacityText, '46 gpm');
const overloaded = run(spec({ wc: '12' }));
assert.equal(overloaded.dfuText, '51 DFU');
assert.equal(overloaded.inflowText, '25.5 gpm', 'more than the 21 gpm table minimum');
assert.equal(overloaded.capacityText, '25.5 gpm', 'the larger of the two governs');
assert.equal(overloaded.runtimeText, 'never');
assert.match(overloaded.warning, /never shut off/);

// ---- Short cycling is flagged, a wide float travel avoids it.
assert.match(sized.warning || '', /^$/, 'the base case is quiet');
const shortCycle = run(spec({ diameter: '12', depth: '12', travel: '4' }));
assert.match(shortCycle.warning, /short-cycles/);
const wide = run(spec({ depth: '24', travel: '22' }));
assert.equal(wide.warning, null);
assert.ok(wide.starts < sized.starts, 'a wider drawdown cuts the starts');

// ---- Velocity at every table minimum is the scouring velocity, and the
// Hazen-Williams head grows with the run and the flow.
for (const [size, pipe] of Object.entries(plain(C.PIPE))) {
  const result = run(spec({ pipe: size }));
  const velocity = C.VELOCITY_FACTOR * pipe.min / (pipe.id * pipe.id);
  assert.ok(Math.abs(velocity - 2) < 0.02, 'table minimum is about 2 ft/s at ' + size + ' in');
  assert.equal(result.velocityText, '2.0 ft/s');
}
let previous = 0;
for (const length of [0, 10, 50, 150, 300]) {
  const result = run(spec({ run: String(length) }));
  assert.ok(result.tdh >= previous, 'head never falls as the run grows');
  previous = result.tdh;
}

// ---- Seeded trials against an independent metric Hazen-Williams oracle.
const seeded = (() => {
  let state = 202612172102;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
})();
const GPM_M3S = 6.30901964e-5;
const FT = 0.3048;
const IN = 0.0254;
const GAL = 0.003785411784;
for (let trial = 0; trial < 200; trial += 1) {
  const wc = Math.floor(seeded() * 5);
  const lav = Math.floor(seeded() * 5);
  const tub = Math.floor(seeded() * 5);
  const sink = Math.floor(seeded() * 5);
  if (wc + lav + tub + sink === 0) continue;
  const pipeKey = ['2', '2.5', '3'][Math.floor(seeded() * 3)];
  const pipe = plain(C.PIPE)[pipeKey];
  const diameter = 12 + seeded() * 48;
  const depth = 12 + seeded() * 48;
  const maxTravel = Math.min(36, depth - 2) - 1e-6;
  const travel = 4 + seeded() * (maxTravel - 4);
  const lift = seeded() * 25;
  const runFt = seeded() * 300;
  const fittings = seeded() * 300;
  const result = run({
    wc: String(wc), lavatory: String(lav), tub: String(tub), sink: String(sink), pipe: pipeKey,
    diameter: String(diameter), depth: String(depth), travel: String(travel),
    lift: String(lift), run: String(runFt), fittings: String(fittings)
  });
  const dfu = wc * 4 + lav * 1 + tub * 2 + sink * 2;
  const inflow = dfu / 2;
  const capacity = Math.max(pipe.min, inflow);
  const d = pipe.id * IN;
  const lengthM = (runFt + fittings) * FT;
  const q = capacity * GPM_M3S;
  const headM = 10.67 * lengthM * Math.pow(q, 1.852) / (Math.pow(150, 1.852) * Math.pow(d, 4.87));
  const frictionFt = headM / FT;
  const relative = result.friction === 0 ? Math.abs(frictionFt) : Math.abs(result.friction - frictionFt) / result.friction;
  assert.ok(relative < 0.025, 'metric and imperial Hazen-Williams agree within 2.5 percent: ' + relative);
  assert.ok(Math.abs(result.tdh - (lift + result.friction)) < 1e-9, 'head is lift plus friction');
  assert.ok(result.tdh >= lift - 1e-9, 'head never falls below the lift');
  assert.equal(result.dfu, dfu);
  assert.ok(Math.abs(result.inflow - inflow) < 1e-9);
  assert.ok(Math.abs(result.capacity - capacity) < 1e-9, 'the larger of the code minimum and the inflow');
  const velocity = 4 * q / (Math.PI * d * d) / FT;
  assert.ok(Math.abs(result.velocity - velocity) / velocity < 0.001, 'velocity from the bore area');
  const basin = Math.PI / 4 * Math.pow(diameter * IN, 2) * depth * IN / GAL;
  assert.ok(Math.abs(result.basinVolume - basin) / basin < 1e-6, 'basin is a cylinder in gallons');
  const drawdown = Math.PI / 4 * Math.pow(diameter * IN, 2) * travel * IN / GAL;
  assert.ok(Math.abs(result.drawdown - drawdown) / drawdown < 1e-6, 'drawdown between the floats');
  assert.ok(Math.abs(result.starts - inflow * 60 / result.drawdown) < 1e-6, 'starts per hour');
  if (capacity > inflow) {
    assert.ok(Math.abs(result.runSeconds - result.drawdown / (capacity - inflow) * 60) < 1e-6, 'run time at the net rate');
  } else {
    assert.equal(result.runtimeText, 'never');
  }
}

// ---- Validation and the field names an operator sees marked.
assert.equal(failure(base), null);
assert.equal(failure({ wc: '', lavatory: '1', tub: '1', sink: '0', pipe: '2', diameter: '24', depth: '24', travel: '10', lift: '8', run: '40', fittings: '15' }),
  'Enter a whole number of water closets.');
assert.equal(fieldOf(spec({ wc: '1.5' })), 'wc');
assert.equal(failure(spec({ wc: '21' })), 'The water closet count must be between 0 and 20.');
assert.equal(failure(spec({ lavatory: '-1' })), 'The lavatory count must be between 0 and 20.');
assert.equal(failure(spec({ tub: '21' })), 'The bathtub and shower count must be between 0 and 20.');
assert.equal(failure(spec({ sink: '21' })), 'The sink and laundry tub count must be between 0 and 20.');
assert.equal(failure(spec({ wc: '0', lavatory: '0', tub: '0', sink: '0' })),
  'Add at least one fixture draining to the basin.');
assert.equal(fieldOf(spec({ pipe: '4' })), 'pipe');
assert.equal(failure(spec({ pipe: '4' })), 'Choose a discharge pipe size of 2, 2 1/2 or 3 inches.');
assert.equal(failure(spec({ diameter: '8' })), 'The basin diameter must be between 12 and 60 inches.');
assert.equal(failure(spec({ depth: '6' })), 'The basin depth must be between 12 and 60 inches.');
assert.equal(failure(spec({ travel: '2' })), 'The float travel must be between 4 and 36 inches.');
assert.equal(failure(spec({ depth: '24', travel: '30' })),
  'The float travel must be at least 2 inches less than the basin depth.');
assert.equal(failure(spec({ lift: '26' })), 'The static lift must be between 0 and 25 ft.');
assert.equal(failure(spec({ run: '301' })), 'The pipe run must be between 0 and 300 ft.');
assert.equal(failure(spec({ run: 'abc' })), 'Enter a number for the pipe run.');
assert.equal(failure(spec({ fittings: '' })), 'Enter a number for the fittings equivalent length.');
assert.equal(fieldOf(spec({ fittings: 'abc' })), 'fittings');

// ---- The catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(record.name, 'Sewage Ejector Pump Sizing');
assert.equal(record.category, 'Home Systems');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.method.length > 700, 'method paragraph describes the model');
assert.equal(record.sources.length, 3);
for (const source of record.sources) {
  assert.ok(/^https:\/\//.test(source.url), 'source URL is https');
  assert.ok(source.title.length > 60, 'source title is specific');
}
assert.ok(record.sources.some((source) => /Table 712\.4\.2/.test(source.title)), 'the capacity table is cited');
assert.ok(record.sources.some((source) => /fixture unit/.test(source.title)), 'the fixture-unit table is cited');
assert.ok(record.sources.some((source) => /Hazen-Williams/.test(source.title)), 'the head-loss formula is cited');
assert.equal(record.testCases.length, 24);
assert.equal(record.testCases.filter((test) => test.kind === 'golden').length, 7);
assert.equal(record.testCases.filter((test) => test.kind === 'boundary').length, 6);
assert.equal(record.testCases.filter((test) => test.kind === 'validation').length, 11);
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are unique');
for (const tag of record.tags) assert.equal(tag, tag.toLowerCase(), 'tags are lowercase');
for (const tag of ['home-systems', 'plumbing', 'sewage-ejector', 'basin']) {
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
assert.equal(catalog.tools.length, 3109, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2847, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Home Systems').length, 79, 'Home Systems count');

// ---- Replay every catalog case.
const KEYS = ['big', 'dfuText', 'inflowText', 'codeMinText', 'capacityText', 'velocityText', 'basinText',
  'drawdownText', 'refillText', 'startsText', 'runtimeText', 'frictionText', 'tdhText', 'psiText',
  'solidsText', 'warning'];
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
assert.ok(requestedIds.length >= 4, 'the page looks up its result panels');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
assert.ok(/var ids = \["wc", "lav", "tub", "sink", "pipe", "dia", "depth", "travel", "lift", "run", "fittings"\]/.test(html),
  'the control ids are listed once');
for (const key of ['wc', 'lav', 'tub', 'sink', 'pipe', 'dia', 'depth', 'travel', 'lift', 'run', 'fittings']) {
  assert.ok(markupIds.has('in-' + key), 'the control exists: in-' + key);
}
for (const id of ['in-wc', 'in-lav', 'in-tub', 'in-sink', 'in-pipe', 'in-dia', 'in-depth', 'in-travel',
  'in-lift', 'in-run', 'in-fittings']) {
  assert.ok(new RegExp('<label for="' + id + '"').test(html), 'control has a visible label: ' + id);
}
assert.ok(/<select id="in-pipe"/.test(html), 'the discharge size is a labelled select');
assert.ok(/<option value="2" selected>2 in<\/option>/.test(html), 'a 2 in discharge is the default');
assert.ok(/<option value="2.5">2 1\/2 in<\/option>/.test(html), 'a 2 1/2 in discharge is offered');
assert.ok(/<option value="3">3 in<\/option>/.test(html), 'a 3 in discharge is offered');
assert.ok(/aria-describedby="help"/.test(html), 'the inputs explain their ranges');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/setAttribute\("aria-invalid"/.test(html), 'invalid input is marked');
assert.ok(/<p class="warn" id="warn" hidden>/.test(html), 'the warning starts hidden');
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

console.log('sewage ejector pump sizing: 200 seeded trials, 24 catalog cases and the page contract pass');
