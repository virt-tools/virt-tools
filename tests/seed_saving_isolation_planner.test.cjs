/* Seed saving isolation planner: an independent transcription of the
   Seed Savers Exchange / Organic Seed Alliance seed-saving table, checked
   against the page core, the catalog replay and the page's offline contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'seed-saving-isolation-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* seed-saving-isolation-planner-core:start */';
const endMarker = '/* seed-saving-isolation-planner-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|fetch\(|localStorage|navigator\./.test(core), 'the core stays free of DOM and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = SeedSavingCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.calculate(input));
const failure = (input) => {
  try { C.calculate(input); } catch (error) { return error.message; }
  return null;
};
const roundHalfUp = (value, places) => {
  const factor = 10 ** places;
  const out = Math.floor(Math.abs(value) * factor + 0.5 + 1e-9) / factor;
  return out === 0 ? 0 : out * (value < 0 ? -1 : 1);
};
const group = (text) => {
  const parts = String(text).split('.');
  const whole = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return parts.length > 1 ? whole + '.' + parts[1] : whole;
};
const numText = (value, places) => {
  let text = roundHalfUp(value, places).toFixed(places);
  if (places > 0) text = text.replace(/\.?0+$/, '');
  return group(text);
};
const M_PER_FT = 0.3048;

// ---- Independent transcription of the SARE-hosted Organic Seed Alliance
// Seed Saving Guide table: life cycle, primary pollination method, isolation
// range in feet, and population sizes for viable seed, variety maintenance
// and genetic preservation.
const TABLE = [
  ['arugula', 'Arugula', 'Eruca sativa', 'annual', 'insect', 800, 2640, 5, 20, 50, 80],
  ['bean', 'Bean (common)', 'Phaseolus vulgaris', 'annual', 'self or insect', 10, 20, 1, 5, 10, 20],
  ['beet', 'Beet', 'Beta vulgaris', 'biennial', 'wind', 800, 5280, 5, 20, 50, 80],
  ['broccoli', 'Broccoli', 'Brassica oleracea', 'biennial', 'insect', 800, 2640, 5, 20, 50, 80],
  ['cabbage', 'Cabbage', 'Brassica oleracea', 'biennial', 'insect', 800, 2640, 5, 20, 50, 80],
  ['carrot', 'Carrot', 'Daucus carota', 'biennial', 'insect', 800, 2640, 5, 20, 50, 80],
  ['cauliflower', 'Cauliflower', 'Brassica oleracea', 'biennial', 'insect', 800, 2640, 5, 20, 50, 80],
  ['chives', 'Chives', 'Allium schoenoprasum', 'perennial', 'insect', 800, 2640, 5, 20, 50, 80],
  ['cilantro', 'Cilantro', 'Coriandrum sativum', 'annual', 'insect', 800, 2640, 5, 20, 50, 80],
  ['corn', 'Corn (maize)', 'Zea mays', 'annual', 'wind', 800, 2640, 10, 50, 120, 200],
  ['cowpea', 'Cowpea', 'Vigna unguiculata', 'annual', 'self', 10, 20, 1, 10, 25, 50],
  ['cucumber', 'Cucumber', 'Cucumis sativus', 'annual', 'insect', 800, 2640, 1, 5, 10, 25],
  ['dill', 'Dill', 'Anethum graveolens', 'annual', 'insect', 800, 2640, 5, 20, 50, 80],
  ['eggplant', 'Eggplant', 'Solanum melongena', 'annual', 'self or insect', 300, 1600, 1, 5, 20, 50],
  ['fava-bean', 'Fava bean', 'Vicia faba', 'annual', 'self or insect', 160, 500, 1, 10, 25, 50],
  ['kale', 'Kale', 'Brassica oleracea', 'biennial', 'insect', 800, 2640, 5, 20, 50, 80],
  ['leek', 'Leek', 'Allium ampeloprasum', 'biennial', 'insect', 800, 2640, 5, 20, 50, 80],
  ['lettuce', 'Lettuce', 'Lactuca sativa', 'annual', 'self', 10, 20, 1, 5, 10, 20],
  ['lima-bean', 'Lima bean', 'Phaseolus lunatus', 'annual', 'self or insect', 160, 500, 1, 10, 25, 50],
  ['melon', 'Melon', 'Cucumis melo', 'annual', 'insect', 800, 2640, 1, 5, 10, 25],
  ['okra', 'Okra', 'Abelmoschus esculentus', 'annual', 'self or insect', 500, 1600, 1, 5, 10, 25],
  ['onion', 'Onion', 'Allium cepa', 'biennial', 'insect', 800, 2640, 5, 20, 50, 80],
  ['parsley', 'Parsley', 'Petroselinum crispum', 'biennial', 'insect', 800, 2640, 5, 20, 50, 80],
  ['pea', 'Pea', 'Pisum sativum', 'annual', 'self', 10, 20, 1, 5, 10, 20],
  ['pepper', 'Pepper', 'Capsicum spp.', 'annual', 'self or insect', 300, 1600, 1, 5, 20, 50],
  ['pumpkin', 'Pumpkin', 'Cucurbita spp.', 'annual', 'insect', 800, 2640, 1, 5, 10, 25],
  ['radish', 'Radish', 'Raphanus sativus', 'annual', 'insect', 800, 2640, 5, 20, 50, 80],
  ['spinach', 'Spinach', 'Spinacia oleracea', 'annual', 'wind', 800, 5280, 10, 20, 50, 80],
  ['squash', 'Squash', 'Cucurbita spp.', 'annual', 'insect', 800, 2640, 1, 5, 10, 25],
  ['sunflower', 'Sunflower', 'Helianthus annuus', 'annual', 'insect', 800, 2640, 5, 20, 50, 80],
  ['swiss-chard', 'Swiss chard', 'Beta vulgaris', 'biennial', 'wind', 800, 5280, 5, 20, 50, 80],
  ['tomatillo', 'Tomatillo', 'Physalis philadelphica', 'annual', 'insect', 800, 2640, 5, 20, 50, 80],
  ['tomato', 'Tomato', 'Solanum lycopersicum', 'annual', 'self or insect', 10, 50, 1, 5, 10, 20],
  ['turnip', 'Turnip', 'Brassica rapa', 'biennial', 'insect', 800, 2640, 5, 20, 50, 80],
  ['watermelon', 'Watermelon', 'Citrullus lanatus', 'annual', 'insect', 800, 2640, 1, 5, 10, 25]
].map(([id, name, species, life, poll, isoMin, isoMax, viableMin, maintMin, maintMax, geneticMin]) => ({
  id, name, species, life, poll, isoMin, isoMax, viableMin, maintMin, maintMax, geneticMin
}));
assert.equal(TABLE.length, 35, '35 crops transcribed');

// ---- The page's crop table matches the independent transcription exactly.
const crops = plain(C.crops);
assert.equal(crops.length, TABLE.length, 'the page ships the same number of crops');
for (let i = 0; i < TABLE.length; i += 1) {
  const want = TABLE[i];
  const got = crops[i];
  for (const key of Object.keys(want)) {
    assert.deepEqual(got[key], want[key], 'crop ' + want.id + ' field ' + key);
  }
}
assert.equal(new Set(crops.map((crop) => crop.id)).size, crops.length, 'crop ids are unique');
for (let i = 1; i < crops.length; i += 1) assert.ok(crops[i].id > crops[i - 1].id, 'crops are alphabetical by id');
assert.equal(crops.find((crop) => crop.id === 'tomato').isoMin, 10, 'tomato isolation starts at 10 ft');
assert.equal(crops.find((crop) => crop.id === 'corn').maintMax, 120, 'corn maintenance tops out at 120 plants');
assert.equal(crops.find((crop) => crop.id === 'carrot').life, 'biennial', 'carrot is a biennial');
assert.equal(crops.find((crop) => crop.id === 'lettuce').poll, 'self', 'lettuce is self-pollinated');
assert.equal(crops.find((crop) => crop.id === 'spinach').isoMax, 5280, 'spinach needs up to 1 mile');

// ---- Published spot values and independent range formatting.
function cropOf(id) { return TABLE.find((crop) => crop.id === id); }
function isoRange(crop) { return numText(crop.isoMin, 0) + '–' + numText(crop.isoMax, 0) + ' ft'; }
function isoRangeMetric(crop) {
  return numText(roundHalfUp(crop.isoMin * M_PER_FT, 2), 2) + '–' +
    numText(roundHalfUp(crop.isoMax * M_PER_FT, 2), 2) + ' m';
}
const spot = [
  ['tomato', '10–50 ft', '3.05–15.24 m', 'Annual', 'Self or insect'],
  ['corn', '800–2,640 ft', '243.84–804.67 m', 'Annual', 'Wind-pollinated'],
  ['carrot', '800–2,640 ft', '243.84–804.67 m', 'Biennial', 'Insect-pollinated'],
  ['spinach', '800–5,280 ft', '243.84–1,609.34 m', 'Annual', 'Wind-pollinated'],
  ['pepper', '300–1,600 ft', '91.44–487.68 m', 'Annual', 'Self or insect'],
  ['beet', '800–5,280 ft', '243.84–1,609.34 m', 'Biennial', 'Wind-pollinated'],
  ['lettuce', '10–20 ft', '3.05–6.1 m', 'Annual', 'Self-pollinated'],
  ['chives', '800–2,640 ft', '243.84–804.67 m', 'Perennial', 'Insect-pollinated'],
  ['okra', '500–1,600 ft', '152.4–487.68 m', 'Annual', 'Self or insect'],
  ['fava-bean', '160–500 ft', '48.77–152.4 m', 'Annual', 'Self or insect']
];
for (const [id, range, metric, life, poll] of spot) {
  const crop = cropOf(id);
  const got = run({crop: id, distance: String(crop.isoMin), unit: 'ft', plants: String(crop.maintMin)});
  assert.equal(got.isoRange, range, id + ' isolation range');
  assert.equal(got.isoRangeMetric, metric, id + ' metric range');
  assert.equal(got.lifeLabel, life, id + ' life label');
  assert.equal(got.pollinationLabel, poll, id + ' pollination label');
  assert.equal(got.isoRange, isoRange(crop), id + ' range agrees with the model');
  assert.equal(got.isoRangeMetric, isoRangeMetric(crop), id + ' metric range agrees with the model');
}

// ---- Every crop: each boundary of both models, in feet and in metres.
for (const crop of TABLE) {
  const base = {crop: crop.id, distance: String(crop.isoMin), unit: 'ft', plants: String(crop.maintMin)};
  const atMin = run(base);
  assert.equal(atMin.distanceStatus, 'within', crop.id + ' at the isolation minimum');
  assert.equal(atMin.populationStatus, 'maintenance', crop.id + ' at the maintenance minimum');
  assert.equal(atMin.plantsToGenetic, crop.geneticMin - crop.maintMin, crop.id + ' plants to genetic at maintenance min');

  const atMax = run({crop: crop.id, distance: String(crop.isoMax), unit: 'ft', plants: String(crop.geneticMin)});
  assert.equal(atMax.distanceStatus, 'meets', crop.id + ' at the isolation maximum');
  assert.equal(atMax.populationStatus, 'genetic', crop.id + ' at the genetic target');
  assert.equal(atMax.plantsToGenetic, 0, crop.id + ' no plants to genetic at the target');
  assert.equal(atMax.distanceGap, 0, crop.id + ' no gap at the maximum');

  const below = run({crop: crop.id, distance: String(roundHalfUp(crop.isoMin - 0.01, 2)), unit: 'ft', plants: String(Math.max(1, crop.maintMin - 1))});
  assert.equal(below.distanceStatus, 'below', crop.id + ' just under the minimum');
  assert.equal(below.distanceGap, 0.01, crop.id + ' gap just under the minimum');
  assert.equal(below.populationStatus, 'below', crop.id + ' one plant under the maintenance minimum');
  assert.equal(below.plantsToGenetic, crop.geneticMin - Math.max(1, crop.maintMin - 1), crop.id + ' plants to genetic when below');

  const over = run({crop: crop.id, distance: String(crop.isoMax + 0.01), unit: 'ft', plants: String(crop.geneticMin + 3)});
  assert.equal(over.distanceStatus, 'meets', crop.id + ' just over the maximum');
  assert.equal(over.populationStatus, 'genetic', crop.id + ' above the genetic target');
  assert.equal(over.plantsToGenetic, 0, crop.id + ' no plants to genetic above the target');

  // Metres at the exact converted boundaries.
  const minM = (crop.isoMin * M_PER_FT).toFixed(6);
  const inM = run({crop: crop.id, distance: minM, unit: 'm', plants: String(crop.maintMin)});
  assert.equal(inM.distanceFt, crop.isoMin, crop.id + ' metres convert to the minimum in feet');
  assert.equal(inM.distanceStatus, 'within', crop.id + ' metres at the minimum');
  const maxM = (crop.isoMax * M_PER_FT).toFixed(6);
  const maxInM = run({crop: crop.id, distance: maxM, unit: 'm', plants: String(crop.geneticMin)});
  assert.equal(maxInM.distanceFt, crop.isoMax, crop.id + ' metres convert to the maximum in feet');
  assert.equal(maxInM.distanceStatus, 'meets', crop.id + ' metres at the maximum');

  // Population statuses around both population edges.
  const maintMax = run({crop: crop.id, distance: '0', unit: 'ft', plants: String(crop.maintMax)});
  assert.equal(maintMax.populationStatus, 'maintenance', crop.id + ' at the maintenance maximum');
  if (crop.maintMax + 1 < crop.geneticMin) {
    const above = run({crop: crop.id, distance: '0', unit: 'ft', plants: String(crop.maintMax + 1)});
    assert.equal(above.populationStatus, 'above', crop.id + ' just above maintenance');
    assert.equal(above.plantsToGenetic, crop.geneticMin - crop.maintMax - 1, crop.id + ' plants to genetic just above maintenance');
  }
  const justBelowGenetic = run({crop: crop.id, distance: '0', unit: 'ft', plants: String(crop.geneticMin - 1)});
  assert.ok(justBelowGenetic.populationStatus === 'above' || justBelowGenetic.populationStatus === 'maintenance', crop.id + ' one below genetic is not yet genetic');
  assert.equal(justBelowGenetic.plantsToGenetic, 1, crop.id + ' one plant short of genetic');
}

// ---- Seeded sweep against an independent status model.
function makeRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
const random = makeRandom(20261219);
let swept = 0;
for (let i = 0; i < 420; i += 1) {
  const crop = TABLE[Math.floor(random() * TABLE.length)];
  const cents = Math.floor(random() * 600001);
  const distance = cents / 100;
  const plants = 1 + Math.floor(random() * 260);
  const got = run({crop: crop.id, distance: distance.toFixed(2), unit: 'ft', plants: String(plants)});
  let wantStatus, wantGap = 0;
  if (distance < crop.isoMin - 1e-9) {
    wantStatus = 'below';
    wantGap = roundHalfUp(crop.isoMin - distance, 2);
  } else if (distance < crop.isoMax - 1e-9) {
    wantStatus = 'within';
  } else {
    wantStatus = 'meets';
  }
  let wantPop;
  if (plants < crop.maintMin) wantPop = 'below';
  else if (plants < crop.geneticMin) wantPop = plants > crop.maintMax ? 'above' : 'maintenance';
  else wantPop = 'genetic';
  assert.equal(got.distanceStatus, wantStatus, 'sweep distance status ' + crop.id + ' ' + distance);
  assert.equal(got.distanceGap, wantGap, 'sweep distance gap ' + crop.id + ' ' + distance);
  assert.equal(got.populationStatus, wantPop, 'sweep population status ' + crop.id + ' ' + plants);
  assert.equal(got.plantsToGenetic, Math.max(0, crop.geneticMin - plants), 'sweep plants to genetic ' + crop.id + ' ' + plants);
  assert.equal(got.distanceFt, distance, 'sweep distance in feet ' + distance);
  swept += 1;
}
assert.equal(swept, 420, 'sweep ran every trial');

// ---- Unit conversion and parsing variants.
const metres = run({crop: 'tomato', distance: '7.62', unit: 'm', plants: '10'});
assert.equal(metres.unit, 'm', 'metre entry unit');
assert.equal(metres.distanceText, '7.62 m', 'metre display');
assert.equal(metres.distanceAltText, '25 ft', 'metre to feet display');
assert.equal(metres.distanceFt, 25, '7.62 m is 25 ft');
assert.equal(metres.distanceStatus, 'within', '7.62 m is inside the tomato range');
const feet = run({crop: 'tomato', distance: '25 ft', unit: 'm', plants: '10'});
assert.equal(feet.unit, 'ft', 'a typed ft suffix wins over the select');
assert.equal(feet.distanceText, '25 ft', 'typed ft suffix display');
assert.equal(feet.distanceAltText, '7.62 m', 'typed ft suffix alternate display');
const typedMetres = run({crop: 'carrot', distance: '244 m', unit: 'ft', plants: '20'});
assert.equal(typedMetres.unit, 'm', 'a typed m suffix wins over the select');
assert.equal(typedMetres.distanceFt, 800.52, '244 m in feet');
assert.equal(typedMetres.distanceStatus, 'within', '244 m is inside the carrot range');
const commas = run({crop: 'pepper', distance: '1,600', unit: 'ft', plants: '50'});
assert.equal(commas.distanceFt, 1600, 'thousands commas are accepted');
assert.equal(commas.distanceStatus, 'meets', '1,600 ft meets the pepper range');
const zero = run({crop: 'tomato', distance: '0', unit: 'ft', plants: '20'});
assert.equal(zero.distanceFt, 0, 'zero distance is accepted');
assert.equal(zero.distanceStatus, 'below', 'zero is below the minimum');
assert.equal(zero.distanceGap, 10, 'a zero tomato distance is 10 ft short');
const max = run({crop: 'tomato', distance: '52800', unit: 'ft', plants: '20'});
assert.equal(max.distanceFt, 52800, 'the 10 mile cap is accepted');
assert.equal(max.distanceStatus, 'meets', 'the cap meets every range');
assert.equal(max.distanceText, '52,800 ft', 'the cap groups thousands');
assert.equal(max.distanceAltText, '16,093.44 m', 'the cap in metres');

// ---- Exact wording at the edges and grammar of the notes.
const short = run({crop: 'tomato', distance: '9.99', unit: 'ft', plants: '4'});
assert.equal(short.distanceStatus, 'below', 'just under tomato minimum');
assert.equal(short.distanceGap, 0.01, 'tomato gap just under minimum');
assert.equal(short.distanceNote,
  '0.01 ft short of the 10–50 ft (3.05–15.24 m) range. Move the varieties farther apart or isolate flowers with bags or cages and hand-pollinate.',
  'below note');
assert.equal(short.populationNote,
  'Below the 5–10 variety-maintenance range; at or above the 1-plant minimum for viable seed. The genetic preservation target is 20+ plants.',
  'below note with viable seed met');
assert.equal(short.lifeNote, 'Annual: flowers and seed form in one growing season.', 'annual life note');
const oneMore = run({crop: 'tomato', distance: '50', unit: 'ft', plants: '19'});
assert.equal(oneMore.distanceStatus, 'meets', 'at the top of the tomato range');
assert.equal(oneMore.distanceNote, 'At or above the top of the 10–50 ft (3.05–15.24 m) range.', 'meets note');
assert.equal(oneMore.populationStatus, 'above', '19 tomato plants are above maintenance');
assert.equal(oneMore.populationNote,
  'Above the 5–10 variety-maintenance range; 1 more plant reaches the genetic preservation target of 20+ plants.',
  'singular plant grammar');
const inside = run({crop: 'tomato', distance: '25', unit: 'ft', plants: '10'});
assert.equal(inside.populationNote,
  'Meets the 5–10 variety-maintenance range; 10 more plants reach the genetic preservation target of 20+ plants.',
  'maintenance note');
const genetic = run({crop: 'tomato', distance: '25', unit: 'ft', plants: '20'});
assert.equal(genetic.populationStatus, 'genetic', '20 tomato plants are genetic preservation');
assert.equal(genetic.populationNote, 'Meets the genetic preservation target of 20+ plants.', 'genetic note');
const biennial = run({crop: 'carrot', distance: '800', unit: 'ft', plants: '20'});
assert.equal(biennial.lifeNote, 'Biennial: the plant flowers and sets seed in its second season, so it must survive overwinter first.', 'biennial life note');
const tiny = run({crop: 'arugula', distance: '800', unit: 'ft', plants: '1'});
assert.equal(tiny.populationStatus, 'below', 'one arugula plant is below maintenance');
assert.equal(tiny.populationNote,
  'Below the 5-plant minimum for viable seed. The variety-maintenance range is 20–50 plants and the genetic preservation target is 80+ plants.',
  'below viable note');
const peren = run({crop: 'chives', distance: '800', unit: 'ft', plants: '20'});
assert.equal(peren.lifeNote, 'Perennial: the same plants can flower and set seed again in later years.', 'perennial life note');

// ---- Refusals.
const M = C.messages;
assert.equal(failure({crop: '', distance: '25', unit: 'ft', plants: '10'}), M.crop, 'empty crop');
assert.equal(failure({crop: 'banana', distance: '25', unit: 'ft', plants: '10'}), M.crop, 'unknown crop');
assert.equal(failure({crop: 'tomato', distance: '', unit: 'ft', plants: '10'}), M.distance, 'empty distance');
assert.equal(failure({crop: 'tomato', distance: 'wide', unit: 'ft', plants: '10'}), M.distanceForm, 'words as distance');
assert.equal(failure({crop: 'tomato', distance: '-5', unit: 'ft', plants: '10'}), M.distanceForm, 'negative distance');
assert.equal(failure({crop: 'tomato', distance: '1e3', unit: 'ft', plants: '10'}), M.distanceForm, 'exponent as distance');
assert.equal(failure({crop: 'tomato', distance: '52801', unit: 'ft', plants: '10'}), M.distanceRange, 'over the 10 mile cap');
assert.equal(failure({crop: 'tomato', distance: '16093.5', unit: 'm', plants: '10'}), M.distanceRange, 'over the cap in metres');
assert.equal(failure({crop: 'tomato', distance: '25', unit: 'yd', plants: '10'}), M.unit, 'unknown unit');
assert.equal(failure({crop: 'tomato', distance: '25', unit: 'ft', plants: ''}), M.plants, 'empty plants');
assert.equal(failure({crop: 'tomato', distance: '25', unit: 'ft', plants: '2.5'}), M.plantsWhole, 'fractional plants');
assert.equal(failure({crop: 'tomato', distance: '25', unit: 'ft', plants: 'ten'}), M.plantsWhole, 'words as plants');
assert.equal(failure({crop: 'tomato', distance: '25', unit: 'ft', plants: '0'}), M.plantsRange, 'zero plants');
assert.equal(failure({crop: 'tomato', distance: '25', unit: 'ft', plants: '100001'}), M.plantsRange, 'plants over the cap');

// ---- Catalog replay: every case in the shipped record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(entry.name, 'Seed Saving Isolation Planner', 'name');
assert.equal(entry.category, 'Home & Garden', 'category');
assert.equal(entry.subcategory, 'Planning', 'subcategory');
assert.equal(entry.risk, 'low', 'risk');
assert.equal(entry.maturity, 'draft', 'maturity');
assert.equal(entry.listed, true, 'listed');
assert.ok(entry.method.length > 1500, 'the method explains the table and the comparisons');
assert.ok(entry.guidance.length > 100 && entry.guidance.length < 500, 'guidance stays concise');
assert.equal(entry.sources.length, 3, 'three sources');
for (const source of entry.sources) {
  assert.ok(source.title && source.url && /^https:\/\//.test(source.url), 'every source is an absolute https URL');
}
assert.equal(entry.testCases.length, 32, 'all catalog cases shipped');
const kinds = (kind) => entry.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(kinds('golden'), 10, 'golden cases');
assert.equal(kinds('boundary'), 11, 'boundary cases');
assert.equal(kinds('validation'), 11, 'validation cases');
for (const testCase of entry.testCases) {
  if (testCase.expected.expectedError !== undefined) {
    assert.equal(failure(testCase.input), testCase.expected.expectedError, testCase.name);
    continue;
  }
  const result = run(testCase.input);
  for (const [key, value] of Object.entries(testCase.expected)) {
    assert.deepEqual(result[key], value, testCase.name + ' ' + key);
  }
}

// ---- Uniqueness: no other record claims this slug, name or alias.
const keyOwners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!keyOwners.has(folded)) keyOwners.set(folded, new Set());
    keyOwners.get(folded).add(tool.slug);
  }
}
for (const key of [entry.slug, entry.name].concat(entry.aliases)) {
  assert.deepEqual(Array.from(keyOwners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'aliases are internally unique');
assert.equal(new Set(entry.tags).size, entry.tags.length, 'tags are internally unique');
for (const tag of ['home-&-garden', 'planning', 'seed-saving', 'isolation-distance', 'population-size', 'pollination']) {
  assert.ok(entry.tags.includes(tag), 'new tag present: ' + tag);
}
const capability = /seed saving|seed-saving|save seed|isolation distance|population size for seed|seed isolation/;
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const haystack = [tool.slug, tool.name, (tool.aliases || []).join(' ')].join(' ').toLowerCase();
  assert.ok(!capability.test(haystack), 'no duplicate seed saving capability: ' + tool.slug);
}

// ---- Counts the release ships.
assert.equal(catalog.tools.length, 3094, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2832, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Home & Garden').length, 80, 'Home & Garden count');

// ---- The page stays self-contained, offline, keyboard accessible and mobile safe.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'page must not use the network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'page must not load remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'page must not load remote styles');
assert.ok(!/https?:\/\/(?!www\.w3\.org\/)/.test(html), 'page must not link off-site');
assert.ok(html.includes('<form id="seed-form"'), 'form missing');
assert.ok(html.includes('<div id="site-header"></div>'), 'shared header hook missing');
assert.ok(html.includes('aria-live="polite"'), 'result region must be announced');
assert.ok(html.includes('role="alert"'), 'error region must be announced');
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'page must not use inline event handlers');
assert.ok(!/type="hidden"/i.test(html), 'no hidden inputs');
assert.equal((html.match(/<button /g) || []).length, 2, 'one action and one reset button');
assert.ok(!/autocomplete="on"/.test(html), 'inputs are not autocompleted');
for (const id of ['crop', 'distance', 'plants']) {
  assert.ok(html.includes('id="' + id + '"'), 'control ' + id + ' missing');
  assert.ok(new RegExp('<label[^>]+for="' + id + '"').test(html), 'label for ' + id + ' missing');
}
assert.ok(/<select id="unit"[^>]*aria-label="/.test(html), 'the unit select carries an accessible name');
const htmlIds = Array.from(html.matchAll(/\sid="([^"]+)"/g), (match) => match[1]);
assert.equal(new Set(htmlIds).size, htmlIds.length, 'no duplicate ids');
assert.ok(html.includes('Organic Seed Alliance') && html.includes('SARE'), 'the note names the primary source');
assert.ok(html.includes('0.3048'), 'the note states the conversion factor');
assert.ok(!html.includes('\u0000'), 'no NUL bytes in the page');
assert.ok(!/NaN|Infinity/.test(html.replace(/isFinite/g, '')), 'no NaN or Infinity literals in the page');
const options = Array.from(html.matchAll(/<option value="([a-z-]+)"( selected)?>[^<]+<\/option>/g), (match) => match[1]);
const cropOptions = options.filter((value) => TABLE.some((crop) => crop.id === value));
assert.equal(cropOptions.length, TABLE.length, 'every crop has a select option');
assert.deepEqual(cropOptions, TABLE.map((crop) => crop.id), 'the select lists crops in table order');
assert.equal((html.match(/ selected>/g) || []).length, 2, 'only tomato and feet carry selected');

console.log('seed saving isolation planner: ' + entry.testCases.length + ' catalog cases, '
  + crops.length + ' crops, ' + swept + ' sweep trials and the offline contract pass');
