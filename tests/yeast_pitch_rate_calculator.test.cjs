/* Yeast pitch rate calculator: the ASBC Plato conversion checked against an exact
   BigInt polynomial, the published 180-billion example, golden catalog cases, pack
   arithmetic, a seeded sweep, validation messages and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'yeast-pitch-rate-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* yeast-pitch-rate-core:start */';
const endMarker = '/* yeast-pitch-rate-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = YeastPitchRateCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.pitch(input));
const failure = (input) => {
  try { C.pitch(input); } catch (error) { return error.message; }
  return null;
};
const base = (overrides) => Object.assign({
  volume: '20', volumeUnit: 'litres', gravity: '1.048', gravityUnit: 'sg',
  style: 'ale', pack: 'liquid', packs: '1', viability: '100'
}, overrides || {});

// ---- Constants and the two option tables.
assert.equal(C.LITRES_PER_GALLON, 3.785411784);
assert.deepEqual(plain(C.RATES.map((item) => [item.id, item.rate])), [
  ['ale', 0.75], ['high-gravity-ale', 1], ['lager', 1.5]
]);
assert.deepEqual(plain(C.PACKS.map((item) => [item.id, item.cells])), [
  ['liquid', 100], ['dry', 200]
]);
assert.deepEqual(plain(C.DEFAULTS), {
  volume: '20', volumeUnit: 'litres', gravity: '1.048', gravityUnit: 'sg',
  style: 'ale', pack: 'liquid', packs: '1', viability: '100'
});

// ---- Degrees Plato: ASBC polynomial, verified by exact integer arithmetic.
// P = -616.868 + 1111.14*S - 630.272*S^2 + 135.997*S^3, evaluated as
// 1000*P = (-616868*1e18 + 1111140*n*1e12 - 630272*n^2*1e6 + 135997*n^3) / 1e18
// with the specific gravity held as an integer n of 1e-6 units.
const scale = 1000000n;
const big = (value) => BigInt(Math.round(Number(value) * 1e6));
function oraclePlato(sg) {
  const n = big(sg);
  const numerator = -616868n * 10n ** 18n + 1111140n * n * 10n ** 12n
    - 630272n * n * n * 10n ** 6n + 135997n * n * n * n;
  return Number(numerator) / 1e18 / 1000;
}
for (const sg of ['1.005', '1.010', '1.040', '1.048', '1.050', '1.060', '1.080', '1.100', '1.150']) {
  const expected = oraclePlato(sg);
  assert.ok(Math.abs(C.platoFromSg(Number(sg)) - expected) <= Math.abs(expected) * 1e-12 + 1e-12,
    sg + ' SG -> Plato');
}
assert.ok(Math.abs(C.platoFromSg(1.048) - 11.9120807562241) < 1e-9, '1.048 SG is 11.91 P');
assert.ok(Math.abs(C.platoFromSg(1.050) - 12.3876468) < 1e-6, '1.050 SG is 12.39 P');
assert.ok(Math.abs(C.platoFromSg(1) + 0.003) < 1e-9, 'the ASBC fit reads -0.003 P at 1.000 SG');

// ---- The published worked example: 0.75 M cells/mL/P x 20,000 mL x 12 P = 180 billion.
const published = run(base({ gravity: '12', gravityUnit: 'plato' }));
assert.equal(published.cellsNeededBillion, 180);
assert.equal(published.cellsPerMlMillion, 9);
assert.equal(published.packsNeeded, 2);
assert.equal(published.shortfallBillion, 80);

// ---- Pack arithmetic and the balance identity.
const onePack = run(base());
assert.ok(Math.abs(onePack.cellsNeededBillion - 0.75 * 20 * C.platoFromSg(1.048)) < 1e-9);
assert.equal(onePack.cellsAvailableBillion, 100);
assert.equal(onePack.packsNeeded, 2);
assert.ok(Math.abs(onePack.shortfallBillion - (onePack.cellsNeededBillion - 100)) < 1e-9);
assert.equal(onePack.surplusBillion, 0);
const dry = run(base({ pack: 'dry' }));
assert.equal(dry.cellsAvailableBillion, 200);
assert.equal(dry.packsNeeded, 1);
assert.ok(Math.abs(dry.surplusBillion - (200 - dry.cellsNeededBillion)) < 1e-9);
assert.equal(dry.shortfallBillion, 0);
const viable = run(base({ packs: '2', viability: '70' }));
assert.equal(viable.cellsAvailableBillion, 140);
assert.equal(viable.packsNeeded, 3);
assert.ok(Math.abs(viable.shortfallBillion - (viable.cellsNeededBillion - 140)) < 1e-9);

// Doubling the volume doubles the need; a lager needs twice an ale; a dry sachet is two pouches.
const doubled = run(base({ volume: '40' }));
assert.ok(Math.abs(doubled.cellsNeededBillion - 2 * onePack.cellsNeededBillion) < 1e-9);
const lager = run(base({ style: 'lager' }));
assert.ok(Math.abs(lager.cellsNeededBillion - 2 * onePack.cellsNeededBillion) < 1e-9);
const high = run(base({ style: 'high-gravity-ale' }));
assert.ok(Math.abs(high.cellsNeededBillion - (onePack.cellsNeededBillion / 0.75) * 1) < 1e-9);

// ---- Gallons use the exact litre definition.
const gallon = run(base({ volume: '1', volumeUnit: 'gallons' }));
assert.ok(Math.abs(gallon.volumeLitres - 3.785411784) < 1e-12);
assert.ok(Math.abs(gallon.cellsNeededBillion - onePack.cellsNeededBillion / 20 * 3.785411784) < 1e-9);
const fiveAndQuarter = run(base({ volume: '5.25', volumeUnit: 'gallons' }));
assert.ok(Math.abs(fiveAndQuarter.volumeLitres - 19.873411866) < 1e-9);
assert.ok(Math.abs(fiveAndQuarter.cellsNeededBillion - 177.5502652871192) < 1e-8);

// ---- Range edges are inclusive.
assert.equal(run(base({ volume: '0.5' })).volumeLitres, 0.5);
assert.equal(run(base({ volume: '2000' })).volumeLitres, 2000);
assert.equal(run(base({ volume: '528', volumeUnit: 'gallons' })).volume, 528);
assert.equal(run(base({ gravity: '1.005' })).gravityUnit, 'sg');
assert.equal(run(base({ gravity: '1.150' })).gravityUnit, 'sg');
assert.equal(run(base({ gravity: '35', gravityUnit: 'plato' })).plato, 35);
assert.equal(run(base({ packs: '50' })).packs, 50);
assert.equal(run(base({ viability: '10' })).viability, 10);

// ---- Formatting: one decimal for billions, two for Plato and rates, thousands grouped.
assert.equal(C.formatBillion(178.68121134336), '178.7');
assert.equal(C.formatBillion(100), '100');
assert.equal(C.formatBillion(17.55026528711922), '17.6');
assert.equal(C.formatBillion(105000), '105,000');
assert.equal(C.formatBillion(0.968113), '1');
assert.equal(C.formatPlato(11.9120807562241), '11.91');
assert.equal(C.formatPlato(12), '12');
assert.equal(C.formatPlato(35), '35');
assert.equal(C.formatRate(0.75), '0.75');
assert.equal(C.formatRate(1.5), '1.5');
assert.equal(C.formatRate(9), '9');
assert.equal(C.formatRate(8.934060567168), '8.93');

// ---- Validation: every refusal names its own field and range.
assert.equal(failure(base({ volume: '' })), 'Enter the wort volume.');
assert.equal(failure(base({ volume: '   ' })), 'Enter the wort volume.');
assert.equal(failure(base({ volume: null })), 'Enter the wort volume.');
assert.equal(failure(base({ volume: 'twenty' })), 'Enter the wort volume as a number, such as 20.');
assert.equal(failure(base({ volume: '1e2' })), 'Enter the wort volume as a number, such as 20.');
assert.equal(failure(base({ volume: '0.1' })), 'Wort volume must be from 0.5 to 2,000 litres.');
assert.equal(failure(base({ volume: '2001' })), 'Wort volume must be from 0.5 to 2,000 litres.');
assert.equal(failure(base({ volume: '0.1', volumeUnit: 'gallons' })), 'Wort volume must be from 0.13 to 528 US gallons.');
assert.equal(failure(base({ volume: '600', volumeUnit: 'gallons' })), 'Wort volume must be from 0.13 to 528 US gallons.');
assert.equal(failure(base({ gravity: '' })), 'Enter the original gravity.');
assert.equal(failure(base({ gravity: '1.048 SG' })), 'Enter the original gravity as specific gravity, such as 1.048.');
assert.equal(failure(base({ gravity: '1.004' })), 'Original gravity must be from 1.005 to 1.150 SG.');
assert.equal(failure(base({ gravity: '1.200' })), 'Original gravity must be from 1.005 to 1.150 SG.');
assert.equal(failure(base({ gravity: '0.9', gravityUnit: 'plato' })), 'Original gravity must be from 1 to 35 \u00b0Plato.');
assert.equal(failure(base({ gravity: '40', gravityUnit: 'plato' })), 'Original gravity must be from 1 to 35 \u00b0Plato.');
assert.equal(failure(base({ packs: '' })), 'Enter how many packs you have.');
assert.equal(failure(base({ packs: '1.5' })), 'Enter the number of packs as a whole number, such as 1.');
assert.equal(failure(base({ packs: '0' })), 'Packs must be from 1 to 50.');
assert.equal(failure(base({ packs: '51' })), 'Packs must be from 1 to 50.');
assert.equal(failure(base({ viability: '5' })), 'Viability must be from 10 to 100 percent.');
assert.equal(failure(base({ viability: '101' })), 'Viability must be from 10 to 100 percent.');
assert.equal(failure(base({ style: 'sour' })), 'Choose ale, high-gravity ale or lager as the pitch rate.');
assert.equal(failure(base({ pack: 'keg' })), 'Choose a liquid pouch or a dry sachet.');
assert.equal(failure(base({ volumeUnit: 'pints' })), 'Choose litres or US gallons for the volume.');
assert.equal(failure(base({ gravityUnit: 'brix' })), 'Choose specific gravity or degrees Plato for the gravity.');

// ---- Numeric input from a sweep is accepted directly.
assert.equal(run(base({ volume: 20 })).volumeLitres, 20);
assert.equal(run(base({ gravity: 12, gravityUnit: 'plato' })).cellsNeededBillion, 180);
assert.equal(run(base({ packs: 1, viability: 100 })).packs, 1);
assert.equal(run(base({ gravity: 1.048 })).plato, C.platoFromSg(1.048));

// ---- Whitespace and four decimals survive.
assert.equal(run(base({ volume: ' 20.0000 ' })).volumeLitres, 20);
assert.equal(run(base({ gravity: '1.0480' })).packsNeeded, 2);

// ---- A seeded sweep against the independent oracle.
let seed = 20261130;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const styles = ['ale', 'high-gravity-ale', 'lager'];
const packs = ['liquid', 'dry'];
for (let iteration = 0; iteration < 240; iteration += 1) {
  const volume = Number((0.5 + random() * 1999.5).toFixed(3));
  const sg = Number((1.005 + random() * 0.145).toFixed(4));
  const style = styles[iteration % styles.length];
  const pack = packs[(iteration + 1) % packs.length];
  const packCount = 1 + (iteration % 50);
  const viability = 10 + Math.floor(random() * 90);
  const input = base({
    volume: String(volume), gravity: String(sg), style, pack,
    packs: String(packCount), viability: String(viability)
  });
  const result = run(input);
  const rate = { ale: 0.75, 'high-gravity-ale': 1, lager: 1.5 }[style];
  const perPack = { liquid: 100, dry: 200 }[pack] * viability / 100;
  const expectedNeed = rate * volume * oraclePlato(sg);
  const expectedAvailable = perPack * packCount;
  const label = 'sweep ' + iteration + ' ' + volume + ' L ' + sg + ' SG ' + style;
  assert.ok(Math.abs(result.cellsNeededBillion - expectedNeed) <= Math.abs(expectedNeed) * 1e-12,
    label + ' cells needed');
  assert.ok(Math.abs(result.cellsAvailableBillion - expectedAvailable) <= Math.abs(expectedAvailable) * 1e-12,
    label + ' cells available');
  assert.equal(result.packsNeeded, Math.max(1, Math.ceil((expectedNeed - 1e-9) / perPack)), label + ' packs');
  assert.ok(Math.abs(result.cellsAvailableBillion - result.cellsNeededBillion
    - (result.surplusBillion - result.shortfallBillion)) <= Math.abs(expectedNeed) * 1e-12 + 1e-12,
    label + ' balance');
  assert.match(C.formatBillion(result.cellsNeededBillion), /^[\d,]+(?:\.\d)?$/, label + ' display');
  assert.match(C.formatPlato(result.plato), /^[\d,]+(?:\.\d{1,2})?$/, label + ' plato display');
}

// ---- Catalog record and its cases must agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
assert.equal(catalog.tools.length, 2873, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2612, 'public tools');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'slug must exist exactly once');
assert.equal(record.name, 'Yeast Pitch Rate Calculator');
assert.equal(record.category, 'Food');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.icon, '\u{1f37a}');
assert.equal(record.added, '2026-11-30T05:00:00Z');
assert.equal(record.reviewedAt, null);
assert.ok(record.method.includes('3.785411784'), 'method states the gallon');
assert.ok(record.method.includes('-616.868'), 'method states the ASBC polynomial');
assert.ok(record.method.includes('2,000'), 'method states the litre range');
assert.ok(record.method.includes('100 billion'), 'method states the pouch yield');
assert.ok(record.method.length > 1400, 'method documented');
assert.ok(record.description.length > 120, 'description is descriptive');
assert.equal(record.sources.length, 2, 'two verified citations');
assert.ok(record.sources.every((source) => source.url.startsWith('https://')), 'citations are https');
assert.ok(record.sources.some((source) => source.title.includes('0.75 million cells')), 'citation states the ale rate');
assert.ok(record.sources.some((source) => source.url.includes('mrmalty.com')), 'citation points at Mr Malty');
assert.equal(record.testCases.length, 20, 'catalog case count');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'golden').length, 12, 'twelve golden cases');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'validation').length, 8, 'eight validation cases');
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expected.error, testCase.name);
    continue;
  }
  const result = run(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (typeof expected === 'number') {
      assert.ok(Math.abs(result[key] - expected) <= Math.abs(expected) * 1e-12 + 1e-300,
        testCase.name + ' ' + key);
    } else {
      assert.deepEqual(result[key], expected, testCase.name + ' ' + key);
    }
  }
}

// The new record's slug, name and aliases must not collide with any other record.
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
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
for (const tag of ['brewing', 'beer', 'yeast', 'pitch-rate']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}

// ---- Page contract: shared shell, labelled controls, one action, live result.
for (const needle of [
  '/assets/theme-init.js', '/assets/style.css', '/assets/app.js',
  '<div id="site-header"></div>', '<h1>Yeast Pitch Rate Calculator</h1>',
  'id="pitch-form"', 'id="in-volume"', 'id="in-volume-unit"', 'id="in-gravity"',
  'id="in-gravity-unit"', 'id="in-style"', 'id="in-pack"', 'id="in-packs"',
  'id="in-viability"', 'id="err"', 'id="out"', 'id="reset"',
  'aria-live="polite"', 'inputmode="decimal"', 'novalidate'
]) {
  assert.ok(html.includes(needle), 'page contains ' + needle);
}
assert.equal((html.match(/<label class="f" for="/g) || []).length, 8, 'every control is labelled');
assert.equal((html.match(/<option value="/g) || []).length, 9, 'three rate options plus two units and two packs on each select');
assert.ok(!html.includes('<script src="http'), 'no third-party script');
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage/.test(html), 'no network or storage');
assert.ok(html.includes('min-height:44px'), 'controls stay touch sized');
assert.ok(html.includes('@media (max-width:640px)'), 'mobile layout query present');
assert.ok(!html.includes('← All tools'), 'the shell owns the back link');
console.log('yeast pitch rate calculator: all assertions passed');
