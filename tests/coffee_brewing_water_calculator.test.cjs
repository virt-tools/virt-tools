/* Coffee brewing water calculator: the published remineralisation rates, the
   concentrate method, the starting-water difference, catalog replay and the
   page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'coffee-brewing-water-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* coffee-water-core:start */';
const endMarker = '/* coffee-water-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn CoffeeWater;\n})')();

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.select(input));
const failure = (input) => {
  try { C.select(input); } catch (error) { return error.message; }
  return null;
};
const near = (a, b, tolerance, label) => assert.ok(Math.abs(a - b) <= tolerance,
  label + ': ' + a + ' vs ' + b);

// ---------- The published constants.
assert.equal(C.EPSOM_MW, 246.366, 'Epsom salt is the heptahydrate');
assert.equal(C.BICARB_MW, 84.007, 'sodium bicarbonate is anhydrous');
assert.equal(C.HARDNESS_DIVISOR, 100000, 'hardness counts CaCO3 with two charges');
assert.equal(C.ALKALINITY_DIVISOR, 50000, 'alkalinity counts CaCO3 with one charge');
assert.equal(C.L_PER_GAL, 3.785411784, 'US gallon');
near(C.EPSOM_MW / 100000 * 100, 0.246366, 1e-12, 'the published 0.246 g per 100 mg/L');
near(C.BICARB_MW / 50000 * 100, 0.168014, 1e-12, 'the published 0.168 g per 100 mg/L');
// The two 1000 mg/L concentrates from the same recipe.
near(2.45 / (C.EPSOM_MW / 100000), 994.455, 0.001, '2.45 g of Epsom salt is about 1000 mg/L');
near(1.68 / (C.BICARB_MW / 50000), 999.917, 0.001, '1.68 g of baking soda is about 1000 mg/L');

// ---------- The dose model, recomputed from the constants.
function model(input) {
  const litres = Number(input.volume) * (input.units === 'gal' ? C.L_PER_GAL : 1);
  const addedGh = Number(input.gh) - Number(input.startGh || 0);
  const addedKh = Number(input.kh) - Number(input.startKh || 0);
  return {
    litres,
    addedGh,
    addedKh,
    epsomG: addedGh * C.EPSOM_MW / 100000 * litres,
    bicarbG: addedKh * C.BICARB_MW / 50000 * litres,
    epsomMgPerL: addedGh * C.EPSOM_MW / 100,
    bicarbMgPerL: addedKh * C.BICARB_MW / 50,
    stockMl: addedGh * litres,
    bufferMl: addedKh * litres
  };
}
const sweep = [];
for (const units of ['L', 'gal']) {
  for (const volume of ['0.05', '0.25', '1', '5', '18.9', '75']) {
    for (const gh of ['0', '17', '68', '85', '120', '500']) {
      for (const kh of ['0', '40', '80']) {
        for (const startValue of ['0', '25']) {
          sweep.push({units, volume, gh, kh, startGh: startValue, startKh: startValue});
        }
      }
    }
  }
}
assert.equal(sweep.length, 432, 'the sweep covers units, sizes and the band edges');
let refusals = 0;
for (const input of sweep) {
  const expected = model(input);
  const where = JSON.stringify(input) + ': ';
  if (expected.addedGh < 0 || expected.addedKh < 0) {
    assert.match(String(failure(input)), /cannot lower it, so start from softer water\.$/, where + 'a start above the target is refused');
    refusals += 1;
    continue;
  }
  const result = run(input);
  near(result.litres, expected.litres, 6e-4, where + 'the batch in litres');
  near(result.epsomG, expected.epsomG, 6e-4, where + 'the Epsom weight');
  near(result.bicarbG, expected.bicarbG, 6e-4, where + 'the bicarbonate weight');
  near(result.epsomMgPerL, expected.epsomMgPerL, 0.06, where + 'the Epsom concentration');
  near(result.bicarbMgPerL, expected.bicarbMgPerL, 0.06, where + 'the bicarbonate concentration');
  near(result.stockMl, expected.stockMl, 0.06, where + 'the hardness concentrate volume');
  near(result.bufferMl, expected.bufferMl, 0.06, where + 'the buffer concentrate volume');
  near(result.epsomGPerL, expected.epsomG / expected.litres, 6e-4, where + 'grams per litre follow the same rate');
  near(result.bicarbGPerL, expected.bicarbG / expected.litres, 6e-4, where + 'bicarbonate per litre');
  assert.ok(result.stockMl >= 0 && result.bufferMl >= 0, where + 'no negative concentrate');
  // The concentrate column is the difference in mg/L: one mL per litre per mg/L.
  near(result.stockMlPerL, expected.addedGh, 0.06, where + 'hardness stock per litre');
  near(result.bufferMlPerL, expected.addedKh, 0.06, where + 'buffer stock per litre');
}
assert.ok(refusals >= 60, 'the sweep exercises the start-above-target refusals');

// ---------- Named values.
const sca = run({units: 'L', volume: '5', gh: '68', kh: '40', startGh: '0', startKh: '0'});
assert.equal(sca.epsomG, 0.838, '5 L at 68 mg/L takes 0.838 g of Epsom salt');
assert.equal(sca.bicarbG, 0.336, '5 L at 40 mg/L takes 0.336 g of baking soda');
assert.equal(sca.epsomMgPerL, 167.5, 'the Epsom concentration');
assert.equal(sca.bicarbMgPerL, 67.2, 'the bicarbonate concentration');
assert.equal(sca.stockMl, 340, 'the hardness concentrate');
assert.equal(sca.bufferMl, 200, 'the buffer concentrate');
assert.equal(sca.volumeText, '5 L', 'the batch label');
assert.ok(sca.notes.some((note) => /1000 mg\/L concentrates/.test(note)), 'the concentrate note');

const hard = run({units: 'L', volume: '5', gh: '86', kh: '41', startGh: '0', startKh: '0'});
assert.ok(hard.notes.some((note) => /outside the SCA band of 17 to 85/.test(note)), 'the band warning');
assert.ok(hard.notes.some((note) => /above the SCA target of about 40/.test(note)), 'the alkalinity warning');

const band = run({units: 'L', volume: '5', gh: '17', kh: '40', startGh: '0', startKh: '0'});
assert.ok(!band.notes.some((note) => /outside the SCA band/.test(note)), 'the bottom edge is inside the band');

const startWater = run({units: 'L', volume: '10', gh: '100', kh: '50', startGh: '25', startKh: '10'});
assert.equal(startWater.addedGh, 75, 'only the difference is added');
assert.equal(startWater.addedKh, 40, 'alkalinity difference');
assert.equal(startWater.epsomG, 1.848, 'the Epsom weight for the difference');
assert.ok(startWater.notes.some((note) => /Only the difference is added/.test(note)), 'the starting-water note');

const gallon = run({units: 'gal', volume: '1', gh: '68', kh: '40', startGh: '0', startKh: '0'});
assert.equal(gallon.litres, 3.785, 'a US gallon in litres');
assert.equal(gallon.epsomG, 0.634, 'a gallon takes 0.634 g of Epsom salt');
assert.equal(gallon.volumeText, '1 US gal', 'the gallon label');

const tiny = run({units: 'L', volume: '0.05', gh: '68', kh: '40', startGh: '0', startKh: '0'});
assert.ok(tiny.notes.some((note) => /hard to weigh on a kitchen scale/.test(note)), 'the small-dose note');

const nothing = run({units: 'L', volume: '5', gh: '0', kh: '0', startGh: '0', startKh: '0'});
assert.equal(nothing.epsomG, 0, 'no hardness to add');
assert.ok(nothing.notes.some((note) => /already matches both targets/.test(note)), 'the empty-plan note');

// ---------- Refusals.
assert.equal(failure({units: 'L', volume: '', gh: '68', kh: '40'}), 'Enter the batch volume.');
assert.equal(failure({units: 'qt', volume: '5', gh: '68', kh: '40'}),
  'Choose litres or US gallons for the batch volume.');
assert.equal(failure({units: 'L', volume: 'five', gh: '68', kh: '40'}),
  'The batch volume must be a number, such as 5.');
assert.equal(failure({units: 'L', volume: '0', gh: '68', kh: '40'}),
  'The batch volume must be between 0.05 and 1,000 L (0.01 and 264 US gal); 0 L is outside that range.');
assert.equal(failure({units: 'gal', volume: '264.2', gh: '68', kh: '40'}),
  'The batch volume must be between 0.01 and 264 US gal (0.05 and 1,000 L); 264.2 US gal is outside that range.');
assert.equal(failure({units: 'L', volume: '5', gh: '', kh: '40'}), 'Enter the target hardness.');
assert.equal(failure({units: 'L', volume: '5', gh: '68', kh: ''}), 'Enter the target alkalinity.');
assert.equal(failure({units: 'L', volume: '5', gh: '-5', kh: '40'}),
  'The target hardness must be a number, such as 68.');
assert.equal(failure({units: 'L', volume: '5', gh: '501', kh: '40'}),
  'The target hardness must be between 0 and 500 mg/L as CaCO3; 501 is outside that range.');
assert.equal(failure({units: 'L', volume: '5', gh: '68', kh: '0.5.1'}),
  'The target alkalinity must be a number, such as 40.');
assert.equal(failure({units: 'L', volume: '5', gh: '0', kh: '40', startGh: '25', startKh: '0'}),
  'The starting hardness of 25 mg/L is already above the 0 mg/L target; adding Epsom salt cannot lower it, so start from softer water.');
assert.equal(failure({units: 'L', volume: '5', gh: '68', kh: '40', startGh: '0', startKh: '50'}),
  'The starting alkalinity of 50 mg/L is already above the 40 mg/L target; adding baking soda cannot lower it, so start from softer water.');

// ---------- Catalog replay.
const counts = {golden: 0, boundary: 0, validation: 0};
for (const testCase of record.testCases) {
  counts[testCase.kind] += 1;
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expected.error, testCase.name + ': refusal text');
    continue;
  }
  const result = run(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    assert.equal(result[key], expected, testCase.name + ': ' + key);
  }
}
assert.ok(counts.golden >= 5, 'at least five golden cases');
assert.ok(counts.boundary >= 6, 'at least six boundary cases');
assert.ok(counts.validation >= 10, 'at least ten validation cases');

// ---------- Metadata and page contract.
assert.equal(record.name, 'Coffee Brewing Water Calculator', 'name');
assert.equal(record.category, 'Food', 'category');
assert.equal(record.listed, true, 'listed');
assert.equal(record.risk, 'low', 'risk');
assert.equal(record.maturity, 'draft', 'maturity');
assert.equal(record.reviewedAt, null, 'unreviewed');
assert.ok(record.sources.length >= 1 && record.sources.length <= 2, 'one or two citations');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\/www\.baristahustle\.com\//, 'the Barista Hustle pages are cited');
}
assert.ok(record.method.length > 600, 'method text');
assert.ok(record.guidance.length <= 500, 'guidance stays short enough to render above the form');
assert.ok(record.description.length > 150, 'description');
assert.equal(record.aliases.length, new Set(record.aliases.map((alias) => alias.toLowerCase())).size,
  'aliases are distinct');
for (const tag of ['food', 'coffee', 'water', 'brewing', 'alkalinity']) {
  assert.ok(record.tags.includes(tag), 'tag: ' + tag);
}
assert.equal(html.includes('id="water-form"'), true, 'the form has an id');
assert.equal(/<button(?![^>]*\btype=)/.test(html), false, 'every button carries a type');
const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'ids are unique');
assert.ok(!/https?:\/\/(?!www\.w3\.org\/2000\/svg)/.test(html), 'no off-site URLs in the page');
assert.ok(html.includes('novalidate'), 'the form is novalidate');
for (const field of ['volume', 'units', 'gh', 'kh', 'start-gh', 'start-kh']) {
  assert.ok(new RegExp('<label[^>]*for="' + field + '"').test(html), field + ' is labelled');
}
assert.ok(html.includes('aria-live="polite"'), 'results are announced');
assert.ok(html.includes('role="alert"'), 'errors are announced');
assert.ok(html.includes('min-height:44px'), 'the buttons keep a 44 px target');
assert.ok(html.includes('id="example"'), 'the example button exists');
assert.equal(html.includes('els.volume.value = "5";'), true, 'the example sets a 5 L batch');
assert.ok(!/fetch\(|XMLHttpRequest|form\.action/.test(html), 'the page never sends anything');

// Growth pins for this cycle.
assert.equal(catalog.tools.length, 2965, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2703, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Food').length, 75, 'Food count');
