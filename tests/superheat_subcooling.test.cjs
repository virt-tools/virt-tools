/* Superheat and subcooling: the four-reading arithmetic against the published
   fixed-orifice target formula, the reading bands, the catalog replay and the
   page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'superheat-subcooling-check';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* superheat-core:start */';
const endMarker = '/* superheat-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const S = vm.runInThisContext('(function(){\n' + core + '\nreturn Superheat;\n})', { filename: 'superheat-core.js' })();
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const close = (actual, expected, label, tolerance = 1e-9) => {
  assert.ok(Number.isFinite(actual), label + ': not finite');
  assert.ok(Math.abs(actual - expected) <= tolerance,
    label + ': expected ' + expected + ', got ' + actual);
};

// ---- Independent oracle: the published definitions and the fixed-orifice
// target formula, worked without the page's band or range constants.
const oracle = (suction, satSuction, liquid, satLiquid, wetBulb, dryBulb) => {
  const superheat = suction - satSuction;
  const subcooling = satLiquid - liquid;
  const target = ((3 * wetBulb) - 80 - dryBulb) / 2;
  return { superheat, subcooling, target, deviation: superheat - target, lift: satLiquid - satSuction };
};
const input = (suction, satSuction, liquid, satLiquid, wetBulb, dryBulb) => ({
  suctionLineF: suction, satSuctionF: satSuction, liquidLineF: liquid,
  satLiquidF: satLiquid, wetBulbF: wetBulb, dryBulbF: dryBulb
});

function makeRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
const random = makeRandom(20261202);
for (let index = 0; index < 300; index += 1) {
  const suction = -20 + random() * 180;
  const satSuction = -20 + random() * 160;
  const liquid = -20 + random() * 180;
  const satLiquid = -20 + random() * 160;
  const wetBulb = 32 + random() * 58;
  const dryBulb = -20 + random() * 150;
  const result = S.analyze(input(suction, satSuction, liquid, satLiquid, wetBulb, dryBulb));
  const expected = oracle(suction, satSuction, liquid, satLiquid, wetBulb, dryBulb);
  close(result.superheatF, expected.superheat, 'superheat', 1e-9);
  close(result.subcoolingF, expected.subcooling, 'subcooling', 1e-9);
  close(result.targetF, expected.target, 'target superheat', 1e-12);
  close(result.deviationF, expected.deviation, 'deviation', 1e-12);
  close(result.liftF, expected.lift, 'saturation lift', 1e-9);
  // The deviation always splits the two readings exactly.
  close(result.deviationF, result.superheatF - result.targetF, 'deviation is superheat minus target', 1e-9);
  // Shifting both members of a pair together leaves its reading unchanged.
  if (suction <= 140 && satSuction <= 130 && liquid <= 140 && satLiquid <= 130) {
    const shifted = S.analyze(input(suction + 10, satSuction + 10, liquid + 10, satLiquid + 10,
      wetBulb, dryBulb));
    close(shifted.superheatF, expected.superheat, 'superheat is a difference, not a level', 1e-9);
    close(shifted.subcoolingF, expected.subcooling, 'subcooling is a difference, not a level', 1e-9);
    close(shifted.liftF, expected.lift, 'the lift is unchanged by a common shift', 1e-9);
  }
}

// ---- The published field formula, checked against the source example.
const published = S.analyze(input(50, 40, 107, 118, 64, 96));
close(published.targetF, (3 * 64 - 80 - 96) / 2, 'the source example gives 8 F of target superheat', 1e-12);
close(published.targetF, 8, '64 F wet bulb with 96 F outdoors gives an 8 F target', 1e-12);
// A colder indoor wet bulb lowers the target, a hotter outdoor dry bulb lowers it.
assert.ok(S.analyze(input(50, 40, 107, 118, 58, 96)).targetF < published.targetF, 'a lower wet bulb lowers the target');
assert.ok(S.analyze(input(50, 40, 107, 118, 64, 106)).targetF < published.targetF, 'a hotter outdoor lowers the target');

// ---- Bands: 3 F inclusive at target, 8 F inclusive slightly off, past that well off.
assert.equal(S.bandFor(0, 10), 'At target');
assert.equal(S.bandFor(3, 10), 'At target');
assert.equal(S.bandFor(-3, 10), 'At target');
assert.equal(S.bandFor(3.0001, 10), 'Slightly off');
assert.equal(S.bandFor(8, 10), 'Slightly off');
assert.equal(S.bandFor(-8, 10), 'Slightly off');
assert.equal(S.bandFor(8.0001, 10), 'Well off');
assert.equal(S.bandFor(0, 4.999), 'Chart floor');
assert.equal(S.bandFor(0, 5), 'At target');
assert.equal(S.bandFor(40, -20), 'Chart floor');
assert.equal(published.band, 'At target');
assert.equal(S.analyze(input(52, 40, 105, 118, 67, 84)).band, 'Slightly off');
assert.equal(S.analyze(input(34, 40, 96, 108, 64, 90)).band, 'Well off');

// ---- A negative superheat or subcooling is a reading, not an error.
const wet = S.analyze(input(34, 40, 96, 108, 64, 90));
assert.ok(wet.superheatF < 0, 'a wet suction line reads negative superheat');
assert.equal(wet.subcoolingF, 12);
const undercharged = S.analyze(input(-20, -20, 160, 140, 32, 130));
assert.equal(undercharged.subcoolingF, -20, 'a liquid line above saturation reads negative subcooling');

// ---- Boundaries of the accepted ranges.
assert.equal(S.analyze(input(-20, -20, -20, -20, 32, -20)).superheatF, 0);
assert.equal(S.analyze(input(160, 140, 160, 140, 90, 130)).liftF, 0);
assert.throws(() => S.analyze(input(160.1, 40, 107, 118, 64, 96)),
  /Enter a suction line temperature between -20 and 160 F\./);
assert.throws(() => S.analyze(input(50, -20.1, 107, 118, 64, 96)),
  /Enter a saturated suction temperature between -20 and 140 F\./);
assert.throws(() => S.analyze(input(50, 40, 161, 118, 64, 96)),
  /Enter a liquid line temperature between -20 and 160 F\./);
assert.throws(() => S.analyze(input(50, 40, 107, 140.5, 64, 96)),
  /Enter a saturated liquid temperature between -20 and 140 F\./);
assert.throws(() => S.analyze(input(50, 40, 107, 118, 31.9, 96)),
  /Enter an indoor wet-bulb temperature between 32 and 90 F\./);
assert.throws(() => S.analyze(input(50, 40, 107, 118, 64, 130.5)),
  /Enter an outdoor dry-bulb temperature between -20 and 130 F\./);
assert.throws(() => S.analyze(input(50, 40, 107, 118, 64, 'warm')),
  /Enter an outdoor dry-bulb temperature between -20 and 130 F\./);
assert.throws(() => S.analyze(input('', 40, 107, 118, 64, 96)),
  /Enter a suction line temperature between -20 and 160 F\./);

// ---- Catalog metadata.
assert.equal(record.name, 'Superheat and Subcooling Check', 'name');
assert.equal(record.category, 'Home Systems', 'Home Systems category');
assert.equal(record.subcategory, 'Analysis & validation', 'analysis subcategory');
assert.equal(record.risk, 'moderate', 'risk is moderate: a wrong reading can mislead a charge');
assert.equal(record.maturity, 'draft', 'maturity is draft like the other new pages');
assert.equal(record.reviewedAt, null, 'not yet reviewed');
assert.ok(record.description.length > 100, 'description states the inputs and outputs');
for (const word of ['superheat', 'subcooling', 'wet bulb']) {
  assert.ok(record.description.includes(word), 'description mentions ' + word);
}
assert.equal(record.sources.length, 3, 'three sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 80, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url.includes('acservicetech.com/target-superheat')),
  'the target superheat formula source');
assert.ok(record.sources.some((source) => source.url.includes('what-should-my-superheat-be')),
  'the superheat range source');
assert.ok(record.sources.some((source) => source.url.includes('what-should-my-subcooling-be')),
  'the subcooling range source');
assert.ok(/\(3 x indoor wet bulb - 80 - outdoor dry bulb\) \/ 2/.test(record.method),
  'method states the target formula');
assert.ok(/10 to 12 F/.test(record.method), 'method states the typical subcooling range');
assert.ok(record.method.length > 600, 'the method explains the formulas and limits');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
for (const alias of ['Superheat Calculator', 'Subcooling Calculator', 'Target Superheat Calculator']) {
  assert.ok(record.aliases.includes(alias), 'alias present: ' + alias);
}
assert.equal(catalog.tools.length, 2793, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2532, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Home Systems').length, 69, 'Home Systems count');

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
let replayed = 0;
let cases = 0;
for (const testCase of record.testCases) {
  cases += 1;
  const values = testCase.input;
  const run = () => S.analyze(values);
  if (testCase.kind === 'validation') {
    assert.throws(run, (error) => error.message === testCase.expectedError, testCase.name);
    replayed += 1;
    continue;
  }
  const result = run();
  for (const [field, expected] of Object.entries(testCase.expected)) {
    if (field === 'band') {
      assert.equal(result.band, expected, testCase.name + ' band');
    } else {
      close(result[field], expected, testCase.name + ' ' + field, 5e-6);
    }
    replayed += 1;
  }
}
assert.ok(cases >= 12, 'the catalog carries at least twelve cases');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 12, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
for (const id of ['suction', 'satsuction', 'liquid', 'satliquid', 'wetbulb', 'drybulb']) {
  assert.ok(html.includes('<label for="' + id + '"'), 'control is labelled: ' + id);
}
assert.ok(/aria-describedby="wetbulb-hint"/.test(html), 'the wet-bulb field explains its unit');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/@media \(max-width:460px\)/.test(html), 'the layout collapses on narrow screens');
assert.ok(/overflow-wrap:anywhere/.test(html), 'long values wrap');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import|<link[^>]+href="(?!\/assets\/style\.css)/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(!/\son[a-z]+="/i.test(html), 'no inline event handlers');

console.log('superheat and subcooling: the published target formula over 300 seeded readings, '
  + 'the reading bands and ' + replayed + ' catalog fields across ' + cases + ' cases replayed; page contract passes');
