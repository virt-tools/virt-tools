/* Hydroponic nutrient mixing: the salt balance for a fresh mix, a top-up and
   a dilution, the ppm meter scales, refusals, the catalog replay and the page
   contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'hydroponic-nutrient-mix-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* hydro-mix-core:start */';
const endMarker = '/* hydro-mix-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(core),
  'the core stays free of DOM, storage and network access');
const H = vm.runInThisContext('(function(){\n' + core + '\nreturn HydroMix;\n})', { filename: 'hydro-mix-core.js' })();
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const mix = (input) => H.evaluate(input);
const refuses = (input, message) => assert.throws(() => mix(input),
  (error) => error.message === message, 'refuses ' + JSON.stringify(input));

// ---- The default batch: 20 L at 1.6 mS/cm from 0.3 water and 2.4 stock.
// Stock = 20 x (1.6 - 0.3) / (2.4 - 0.3) = 26 / 2.1 = 12.381 L, water 7.619 L,
// and the mixed EC is (12.381 x 2.4 + 7.619 x 0.3) / 20 = 1.600.
const base = mix({ volume: '20', unit: 'L', targetEc: '1.6', sourceEc: '0.3', stockEc: '2.4' });
assert.equal(base.mode, 'mix', 'mix mode');
assert.equal(base.stock, 12.381, 'stock volume');
assert.equal(base.water, 7.619, 'source water volume');
assert.equal(base.stock + base.water, base.finalVolume, 'parts add up to the final volume');
assert.equal(base.finalVolume, 20, 'final volume is the mix volume');
assert.equal(base.stockShare, 62, 'stock share');
assert.equal(base.waterShare, 38, 'water share');
assert.equal(base.p500, 800, '1.6 mS/cm on the 500 scale');
assert.equal(base.p700, 1120, '1.6 mS/cm on the 700 scale');
assert.equal(base.microSiemens, 1600, 'microsiemens');
assert.match(base.working, /^Stock = 20\.00 x \(1\.60 - 0\.30\) \/ \(2\.40 - 0\.30\) = 26\.000 \/ 2\.10 = 12\.381 L/,
  'the working shows the substitution');
assert.match(base.working, /Check: \(12\.381 x 2\.40 \+ 7\.619 x 0\.30\) \/ 20\.000 = 32\.000 \/ 20\.000 = 1\.600 mS\/cm\.$/,
  'the working checks the mixed EC');

// ---- Units change the label only: the ratios are unit-independent.
const gallons = mix({ volume: '20', unit: 'gal', targetEc: '1.6', sourceEc: '0.3', stockEc: '2.4' });
assert.equal(gallons.unit, 'gal', 'gallon unit');
assert.equal(gallons.stock, base.stock, 'same stock figure in gallons');
assert.equal(gallons.water, base.water, 'same water figure in gallons');
assert.match(gallons.working, /12\.381 gal/, 'the working names the chosen unit');

// ---- Top-up: 8 L at 1.0 mS/cm filled to 20 L at 1.6.
// Stock = (1.6 x 20 - 1.0 x 8 - 0.3 x 12) / 2.1 = 20.4 / 2.1 = 9.714 L.
const topUp = mix({ volume: '20', unit: 'L', targetEc: '1.6', sourceEc: '0.3', stockEc: '2.4', currentVolume: '8', currentEc: '1.0' });
assert.equal(topUp.mode, 'mix', 'top-up is a mix');
assert.equal(topUp.stock, 9.714, 'top-up stock');
assert.equal(topUp.water, 2.286, 'top-up water');
assert.equal(topUp.stock + topUp.water, 12, 'only the 12 L of free room is filled');
assert.equal(topUp.finalVolume, 20, 'top-up final volume');
assert.equal(topUp.currentEc, 1, 'the current EC is reported');
assert.match(topUp.working, /^Stock = \(1\.60 x 20\.00 - 1\.00 x 8\.00 - 0\.30 x 12\.00\) \/ \(2\.40 - 0\.30\)/,
  'the top-up working carries all three parts');

// ---- Dilution: 10 L at 2.0 down to 1.6 with 0.3 water.
// Water = 10 x (2.0 - 1.6) / (1.6 - 0.3) = 4 / 1.3 = 3.077 L, final 13.077 L.
const dilute = mix({ volume: '20', unit: 'L', targetEc: '1.6', sourceEc: '0.3', stockEc: '2.4', currentVolume: '10', currentEc: '2.0' });
assert.equal(dilute.mode, 'dilute', 'dilution mode');
assert.equal(dilute.stock, 0, 'no stock in a dilution');
assert.equal(dilute.water, 3.077, 'dilution water');
assert.equal(dilute.finalVolume, 13.077, 'dilution final volume');
assert.equal(dilute.waterShare, 100, 'the whole dilution is source water');
assert.match(dilute.working, /^Water = 10\.000 x \(2\.00 - 1\.60\) \/ \(1\.60 - 0\.30\) = 4\.000 \/ 1\.30 = 3\.077 L/,
  'the dilution working shows the substitution');
assert.match(dilute.working, /1\.600 mS\/cm\.$/, 'the dilution checks back to the target');

// ---- Boundary: already at the target, pure water, and a one-litre batch.
const ready = mix({ volume: '20', unit: 'L', targetEc: '1.6', sourceEc: '0.3', stockEc: '2.4', currentVolume: '20', currentEc: '1.6' });
assert.equal(ready.stock, 0, 'nothing to add when already on target');
assert.equal(ready.water, 0, 'no water either');
const pure = mix({ volume: '20', unit: 'L', targetEc: '1.6', sourceEc: '0', stockEc: '2.0' });
assert.equal(pure.stock, 16, 'zero-EC water gives 16 L of 2.0 stock');
assert.equal(pure.water, 4, 'and 4 L of water');
const small = mix({ volume: '1', unit: 'L', targetEc: '0.8', sourceEc: '0.3', stockEc: '2.0' });
assert.equal(small.stock, 0.294, 'small batch stock to three decimals');
assert.equal(small.water, 0.706, 'small batch water to three decimals');
assert.equal(small.p500, 400, '0.8 mS/cm on the 500 scale');
assert.equal(small.p700, 560, '0.8 mS/cm on the 700 scale');

// ---- Refusals name the rule that failed.
refuses({ volume: '', targetEc: '1.6', sourceEc: '0.3', stockEc: '2.4' }, H.messages.volumeBlank);
refuses({ volume: '20', targetEc: '', sourceEc: '0.3', stockEc: '2.4' }, H.messages.targetBlank);
refuses({ volume: '20', targetEc: '1.6', sourceEc: '', stockEc: '2.4' }, H.messages.sourceBlank);
refuses({ volume: '20', targetEc: '1.6', sourceEc: '0.3', stockEc: '' }, H.messages.stockBlank);
refuses({ volume: '20', targetEc: '1.6', sourceEc: '0.3', stockEc: '2.4', currentVolume: '8' }, H.messages.currentBlank);
refuses({ volume: '20', targetEc: '1,6', sourceEc: '0.3', stockEc: '2.4' }, H.messages.number);
refuses({ volume: '-5', targetEc: '1.6', sourceEc: '0.3', stockEc: '2.4' }, H.messages.number);
refuses({ volume: '0', targetEc: '1.6', sourceEc: '0.3', stockEc: '2.4' }, H.messages.zeroVolume);
refuses({ volume: '20', targetEc: '1.6', sourceEc: '1.6', stockEc: '2.4' }, H.messages.targetAboveSource);
refuses({ volume: '20', targetEc: '1.6', sourceEc: '0.3', stockEc: '1.6' }, H.messages.stockAboveTarget);
refuses({ volume: '20', targetEc: '1.6', sourceEc: '0.3', stockEc: '2.4', currentVolume: '30', currentEc: '1.0' },
  H.messages.volumeAboveCurrent);
refuses({ volume: '20', targetEc: '25', sourceEc: '0.3', stockEc: '2.4' }, H.messages.ecRange);
refuses({ volume: '20', targetEc: '1.6', sourceEc: '0.3', stockEc: '1.8', currentVolume: '19', currentEc: '1.0' },
  H.messages.noRoom);

// ---- Independent check over seeded reservoirs: the page's stock volume must
// be the root of the salt balance, found here by bisection on the free room
// rather than by the page's closed form, and the mix must reproduce the target.
let seed = 20261211;
const nextInt = (limit) => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed % limit;
};
const nextFloat = (limit) => (nextInt(100000) / 100000) * limit;
const close = (a, b, tolerance) => Math.abs(a - b) <= tolerance;
let walked = 0;
for (let index = 0; index < 400; index += 1) {
  const volume = 0.5 + nextFloat(199.5);
  const source = nextFloat(0.5);
  const stock = 1.2 + nextFloat(3.8);
  if (stock <= source + 0.4) continue;
  const target = source + 0.15 + nextFloat(stock - source - 0.3);
  const currentVolume = nextInt(2) === 0 ? 0 : nextFloat(volume * 0.95);
  const current = currentVolume > 0 ? nextFloat(stock) : 0;
  const input = {
    volume: volume.toFixed(3),
    unit: 'L',
    targetEc: target.toFixed(3),
    sourceEc: source.toFixed(3),
    stockEc: stock.toFixed(3),
    currentVolume: currentVolume.toFixed(3),
    currentEc: currentVolume > 0 ? current.toFixed(3) : ''
  };
  const v = parseFloat(input.volume);
  const c2 = parseFloat(input.targetEc);
  const cw = parseFloat(input.sourceEc);
  const cs = parseFloat(input.stockEc);
  const v1 = parseFloat(input.currentVolume);
  const c1 = currentVolume > 0 ? parseFloat(input.currentEc) : 0;
  const room = v - v1;
  const out = mix(input);
  const ecAt = (stockLitres) => {
    const waterLitres = room - stockLitres;
    return (c1 * v1 + cs * stockLitres + cw * waterLitres) / v;
  };
  if (c1 > c2) {
    assert.equal(out.mode, 'dilute', 'an over-strength reservoir dilutes');
    const water = out.water;
    assert.ok(close((c1 * v1 + cw * water) / (v1 + water), c2, 5e-4),
      'the dilution reproduces the target: ' + JSON.stringify(input));
  } else {
    assert.equal(out.mode, 'mix', 'otherwise it mixes');
    let low = 0;
    let high = room;
    if (ecAt(low) > c2) continue;
    for (let step = 0; step < 80; step += 1) {
      const mid = (low + high) / 2;
      if (ecAt(mid) < c2) low = mid; else high = mid;
    }
    assert.ok(close(out.stock, (low + high) / 2, 2e-3),
      'the bisected stock volume matches the page: ' + JSON.stringify(input) + ' page ' + out.stock
      + ' bisected ' + ((low + high) / 2));
    assert.ok(close(out.stock + out.water, room, 3e-3),
      'the parts fill exactly the free room: ' + JSON.stringify(input));
    assert.ok(close(ecAt(out.stock), c2, 2e-3), 'the mix reproduces the target: ' + JSON.stringify(input));
  }
  walked += 1;
}
assert.ok(walked > 150, 'enough seeded reservoirs were checked: ' + walked);

// ---- Catalog metadata.
assert.equal(record.name, 'Hydroponic Nutrient Mix & Top-Up Calculator', 'name');
assert.equal(record.category, 'Home & Garden', 'Home & Garden category');
assert.equal(record.subcategory, 'Estimation & calculation', 'estimation subcategory');
assert.equal(record.risk, 'low', 'risk is low: plant nutrition arithmetic with no consequential output');
assert.equal(record.maturity, 'draft', 'maturity is draft like the other new pages');
assert.equal(record.reviewedAt, null, 'not yet reviewed');
assert.equal(record.listed, true, 'listed');
assert.equal(record.icon, '\u{1F33F}', 'herb icon');
assert.ok(record.guidance && record.guidance.length > 200, 'guidance explains what EC does not measure');
assert.match(record.description, /target EC/, 'description names the target EC');
assert.match(record.description, /ppm meter scales/, 'description names the ppm scales');
assert.match(record.description, /browser/, 'description says it is client-side');
assert.equal(record.sources.length, 3, 'three sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 80, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url.includes('hannainst.com')), 'the EC/TDS conversion is cited');
assert.ok(record.sources.some((source) => source.url.includes('extension.okstate.edu')), 'the extension guide is cited');
assert.ok(record.sources.some((source) => source.url.includes('e-gro.org')), 'the reservoir management alert is cited');
assert.match(record.method, /salt balance/, 'method states the salt balance');
assert.match(record.method, /divided by \(stock EC minus source water EC\)/, 'method states the mixing formula');
assert.match(record.method, /dilution answer/, 'method states the dilution branch');
assert.match(record.method, /microsiemens per centimetre multiplied by 0\.5 or 0\.7/, 'method states the ppm scales');
assert.match(record.method, /does not look up nutrient ratios/, 'method states the limits');
assert.ok(record.method.length > 1400, 'the method explains the balance and its limits');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
for (const alias of ['Hydroponic Nutrient Calculator', 'Nutrient Solution Mixing Calculator', 'Hydroponic EC to PPM Calculator']) {
  assert.ok(record.aliases.includes(alias), 'alias present: ' + alias);
}
assert.equal(catalog.tools.length, 2903, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2641, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Home & Garden').length, 73, 'Home & Garden count');

// ---- Slug, name and aliases are unique across every record.
const owners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!owners.has(folded)) owners.set(folded, new Set());
    owners.get(folded).add(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases || [])) {
  assert.deepEqual(Array.from(owners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}

// ---- Replay every catalog test case against the core.
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(kinds('golden'), 4, 'four golden cases');
assert.equal(kinds('boundary'), 4, 'four boundary cases');
assert.equal(kinds('validation'), 12, 'twelve validation cases');
let replayed = 0;
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation' || testCase.expectedError) {
    let thrown = null;
    try {
      mix(testCase.input);
    } catch (error) {
      thrown = error.message;
    }
    assert.equal(thrown, testCase.expectedError, testCase.name + ' refusal message');
    replayed += 1;
    continue;
  }
  const result = mix(testCase.input);
  for (const key of Object.keys(testCase.expected)) {
    assert.equal(result[key], testCase.expected[key], testCase.name + ' ' + key);
  }
  assert.ok(result.working.endsWith('mS/cm.'), testCase.name + ' shows its working');
  replayed += 1;
}

// ---- Page contract: shared assets, labelled controls, live status, no
// storage, network or dynamic evaluation, ASCII source, no foreign assets.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 10, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
for (const field of ['volume', 'target-ec', 'source-ec', 'stock-ec', 'current-volume', 'current-ec']) {
  assert.ok(new RegExp('<label for="' + field + '">').test(html), 'the field has a label: ' + field);
}
assert.ok(/<select id="unit" aria-label="Volume unit"/.test(html), 'the unit select has an accessible name');
assert.ok(/<fieldset class="hm-topup">[\s\S]*<legend>/.test(html), 'the optional top-up block is a labelled fieldset');
assert.ok(/aria-describedby="volume-hint"/.test(html), 'the hints are associated');
assert.ok(/aria-live="polite"/.test(html), 'the summary is announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height: 48px/.test(html), 'the inputs are comfortable targets');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/@media \(max-width: 460px\)/.test(html), 'the layout collapses on narrow screens');
assert.ok(/overflow-wrap: anywhere/.test(html), 'long values wrap');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import|<link[^>]+href="(?!\/assets\/style\.css)/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(!/\son[a-z]+="/i.test(html), 'no inline event handlers');

console.log('hydroponic nutrient mix: ' + walked + ' walked reservoirs, ' + replayed
  + ' catalog cases replayed, page contract passes');
