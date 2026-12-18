/* Mushroom substrate: the moisture mass balance, the spawn and bag plan, the
   harvest at a biological efficiency, the bands, the catalog replay and the page
   contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'mushroom-substrate-spawn-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* mushroom-substrate-core:start */';
const endMarker = '/* mushroom-substrate-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const M = vm.runInThisContext('(function(){\n' + core + '\nreturn Mushroom;\n})', { filename: 'mushroom-core.js' })();
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const close = (actual, expected, label, tolerance = 5e-6) => {
  assert.ok(Number.isFinite(actual), label + ': not finite');
  assert.ok(Math.abs(actual - expected) <= tolerance,
    label + ': expected ' + expected + ', got ' + actual);
};
const round = (value, places) => Math.round(value * Math.pow(10, places)) / Math.pow(10, places);

// ---- Independent oracle: moisture as a share of the wet substrate, written from
// the definition (wet = dry / (1 - m)) instead of the page's water = dry * m / (1 - m).
const moistureBand = (m) => {
  if (m < 50) return 'Below growth range';
  if (m < 60) return 'Dry side';
  if (m <= 75) return 'In range';
  if (m < 78) return 'Wet side';
  return 'Anaerobic risk';
};
const spawnBand = (rate) => (rate < 5 ? 'Low' : (rate <= 20 ? 'In range' : 'High'));
const oracle = (dry, unit, moisture, spawnRate, bag, be) => {
  const m = moisture / 100;
  const wet = dry / (1 - m);
  const water = wet - dry;
  const spawn = wet * spawnRate / 100;
  const bags = Math.max(1, Math.ceil(round(wet / bag, 9)));
  const harvest = dry * be / 100;
  return {
    dryWeight: round(dry, 2),
    unit,
    waterWeight: round(water, 2),
    wetWeight: round(wet, 2),
    soakRatio: round(water / dry, 3),
    spawnWeight: round(spawn, 2),
    spawnBand: spawnBand(spawnRate),
    moistureBand: moistureBand(moisture),
    moisturePct: round(moisture, 1),
    bagSize: round(bag, 2),
    blocks: bags,
    spawnPerBlock: round(spawn / bags, 2),
    harvestWeight: round(harvest, 2),
    harvestPerBlock: round(harvest / bags, 2),
    dryShare: round(100 - moisture, 1),
  };
};
const input = (dry, unit, moisture, spawnRate, bag, be) => ({
  dryWeight: dry, unit, moisturePct: moisture, spawnPct: spawnRate, bagSize: bag, bePct: be,
});

// The published soaking ratio: 65 percent moisture is 1.857 kg of water per kg dry.
close(M.plan(input(1, 'kg', 65, 10, 2, 100)).soakRatio, 1.857, '65 percent soak ratio');
// The published rule of thumb: about 100 kg of dry straw becomes about 300 kg wet,
// which is a two-thirds water share.
close(M.plan(input(100, 'kg', 66.67, 10, 10, 100)).wetWeight, 300.03, '300 kg wet from 100 kg dry');
// A 5 lb block at 65 percent carries 3.25 lb of water, so 1.75 lb of it is dry:
// a 2 lb harvest from a 1.75 lb dry charge is a 114 percent biological efficiency.
close(M.plan(input(1.75, 'lb', 65, 10, 5, 114)).harvestWeight, 2.0, '2 lb harvest from 1.75 lb dry');

// ---- Seeded sweep against the oracle.
function makeRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
const random = makeRandom(20261215);
for (let index = 0; index < 300; index += 1) {
  const dry = 0.2 + random() * 400;
  const unit = random() < 0.5 ? 'kg' : 'lb';
  const moisture = 31 + random() * 53;
  const spawnRate = 1 + random() * 30;
  const bag = 0.5 + random() * 20;
  const be = 5 + random() * 250;
  const result = M.plan(input(dry, unit, moisture, spawnRate, bag, be));
  const expected = oracle(dry, unit, moisture, spawnRate, bag, be);
  for (const [key, value] of Object.entries(expected)) {
    if (typeof value === 'string') {
      assert.equal(result[key], value, 'sweep ' + index + ' ' + key);
    } else {
      close(result[key], value, 'sweep ' + index + ' ' + key);
    }
  }
  assert.ok(result.blocks >= 1, 'sweep ' + index + ': at least one bag');
  close(result.wetWeight - result.dryWeight, result.waterWeight, 'sweep ' + index + ' water identity', 0.02);
}

// ---- Band edges are inclusive where the sources make them inclusive.
assert.equal(M.moistureBand(49.9), 'Below growth range', 'under 50 is below the growth range');
assert.equal(M.moistureBand(50), 'Dry side', '50 starts the dry side');
assert.equal(M.moistureBand(59.9), 'Dry side');
assert.equal(M.moistureBand(60), 'In range');
assert.equal(M.moistureBand(65), 'In range', '65 is the target the guides quote');
assert.equal(M.moistureBand(75), 'In range', '75 closes the in-range band');
assert.equal(M.moistureBand(75.1), 'Wet side');
assert.equal(M.moistureBand(78), 'Anaerobic risk', '78 is where the substrate turns anaerobic');
assert.equal(M.spawnBand(4.9), 'Low');
assert.equal(M.spawnBand(5), 'In range', '5 percent is the grower guide floor');
assert.equal(M.spawnBand(20), 'In range', '20 percent closes the range');
assert.equal(M.spawnBand(20.1), 'High');

// ---- Refusals carry their own messages.
const refusal = (values, message) => {
  assert.throws(() => M.plan(values), (error) => error.message === message, message);
};
refusal(input(5, 'kg', 29, 10, 2.5, 100), 'Enter a moisture content between 30 and 85 percent.');
refusal(input(5, 'kg', 86, 10, 2.5, 100), 'Enter a moisture content between 30 and 85 percent.');
refusal(input(5, 'kg', 65, 0.4, 2.5, 100), 'Enter a spawn rate between 0.5 and 40 percent of the wet substrate.');
refusal(input(0, 'kg', 65, 10, 2.5, 100), 'Enter a dry substrate weight of 0.1 to 5000 in the chosen unit.');
refusal(input(5001, 'kg', 65, 10, 2.5, 100), 'Enter a dry substrate weight of 0.1 to 5000 in the chosen unit.');
refusal(input(5, 'kg', 65, 10, 0.05, 100), 'Enter a bag size of 0.1 to 100 in the chosen unit.');
refusal(input(5, 'kg', 65, 10, 2.5, 301), 'Enter a biological efficiency between 1 and 300 percent.');
refusal(input(5, 'firkin', 65, 10, 2.5, 100), 'Choose kilograms or pounds.');
refusal(input('', 'kg', 65, 10, 2.5, 100), 'Enter a dry substrate weight of 0.1 to 5000 in the chosen unit.');
refusal(input('  ', 'kg', 65, 10, 2.5, 100), 'Enter a dry substrate weight of 0.1 to 5000 in the chosen unit.');
refusal(input('heavy', 'kg', 65, 10, 2.5, 100), 'Enter a dry substrate weight of 0.1 to 5000 in the chosen unit.');
// A numeric field is accepted as a number, not only as the string a form sends.
assert.equal(M.plan(input(5, 'KG', 65, 10, 2.5, 100)).unit, 'kg', 'the unit is case folded');

// ---- Totals and the category count.
assert.equal(catalog.tools.length, 3055, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2793, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Home & Garden').length, 77, 'Home & Garden count');

// ---- The record is unique and internally consistent.
const owners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!owners.has(folded)) owners.set(folded, []);
    owners.get(folded).push(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases)) {
  assert.deepEqual(Array.from(owners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(record.category, 'Home & Garden');
assert.equal(record.risk, 'low', 'the record ships low risk');
assert.equal(record.maturity, 'draft');
assert.ok(Array.isArray(record.sources) && record.sources.length >= 2, 'the record cites its sources');
for (const source of record.sources) {
  assert.ok(typeof source.title === 'string' && source.title.length > 20, 'source titles are specific');
  assert.ok(/^https:\/\//.test(source.url || ''), 'source urls are https');
}
assert.ok(!/mushroom|mycelium|spawn|biological efficiency/i.test(JSON.stringify(
  catalog.tools.filter((tool) => tool.slug !== slug).map((tool) => [tool.name, tool.slug]
    .concat(tool.aliases || []).concat(tool.tags || [])))), 'no other record names this capability');

// ---- Replay every catalog test case.
let replayed = 0;
let cases = 0;
for (const testCase of record.testCases) {
  cases += 1;
  const values = testCase.input;
  const run = () => M.plan(values);
  if (testCase.kind === 'validation') {
    assert.throws(run, (error) => error.message === testCase.expectedError, testCase.name);
    replayed += 1;
    continue;
  }
  const result = run();
  for (const [fieldName, expected] of Object.entries(testCase.expected)) {
    if (typeof expected === 'string') {
      assert.equal(result[fieldName], expected, testCase.name + ' ' + fieldName);
    } else {
      close(result[fieldName], expected, testCase.name + ' ' + fieldName);
    }
    replayed += 1;
  }
}
assert.ok(cases >= 15, 'the catalog carries at least fifteen cases');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 18, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
for (const id of ['dry', 'unit', 'moisture', 'spawn', 'bag', 'be']) {
  assert.ok(html.includes('<label for="' + id + '"'), 'control is labelled: ' + id);
}
assert.ok(/aria-describedby="dry-hint"/.test(html), 'the dry weight field explains what to weigh');
assert.ok(/<select id="unit"/.test(html), 'the weight unit is a select');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/@media \(max-width:460px\)/.test(html), 'the layout collapses on narrow screens');
assert.ok(/overflow-wrap:anywhere/.test(html), 'long values wrap');
assert.ok(/name="vt:guidance"/.test(html), 'the page carries its own guidance');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import|<link[^>]+href="(?!\/assets\/style\.css)/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(!/\son[a-z]+="/i.test(html), 'no inline event handlers');

console.log('mushroom substrate: 300 seeded batches against the moisture oracle, the 1.857 soak ratio, '
  + 'the 300 kg from 100 kg dry rule, the moisture and spawn bands and ' + replayed + ' catalog fields across '
  + cases + ' cases replayed; page contract passes');
