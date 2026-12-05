/* Baffle step: the 115 / W width fit and its wavelength over 300 seeded
   readings, the mounting shelves, the catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'baffle-step-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* baffle-core:start */';
const endMarker = '/* baffle-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const B = vm.runInThisContext('(function(){\n' + core + '\nreturn BAFFLE;\n})', { filename: 'baffle-core.js' })();
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const close = (actual, expected, label, tolerance = 1e-9) => {
  assert.ok(Number.isFinite(actual), label + ': not finite');
  assert.ok(Math.abs(actual - expected) <= tolerance,
    label + ': expected ' + expected + ', got ' + actual);
};

// ---- Independent oracle: the published width fit, written without the page's
// constants or mounting table.
const FIT = 115;            // Hz * m
const SOUND = 343;          // m/s at 20 C
const oracleF3 = (widthM) => FIT / widthM;
const oracleWave = (widthM) => SOUND / oracleF3(widthM);
const SHELF = { free: 6, room: 3, wall: 1, soffit: 0 };
const input = (width, unit, mounting) => ({ width, unit, mounting });

function makeRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
const random = makeRandom(20261202);
const keys = Object.keys(SHELF);
for (let index = 0; index < 300; index += 1) {
  const unit = random() < 0.5 ? 'cm' : 'in';
  const width = unit === 'cm' ? 5 + random() * 195 : 2 + random() * 77;
  const mounting = keys[index % keys.length];
  const result = B.analyze(input(width, unit, mounting));
  const widthM = unit === 'cm' ? width / 100 : width * 2.54 / 100;
  close(result.f3Hz, oracleF3(widthM), 'step frequency', 1e-9);
  close(result.wavelengthM, oracleWave(widthM), 'wavelength at f3', 1e-9);
  close(result.widthM, widthM, 'width in metres', 1e-12);
  assert.equal(result.fullStepDb, 6, 'the full step is 6 dB');
  assert.equal(result.typicalDb, SHELF[mounting], 'typical loss for ' + mounting);
  assert.equal(result.compensationDb, SHELF[mounting], 'compensation matches the mounting');
  assert.equal(result.mounting, mounting, 'mounting key is echoed');
  assert.ok(result.f3Hz > 0, 'frequency stays positive');
}
// A wider baffle always steps lower, and the fit puts the step at about 3 W.
const wide = B.analyze(input(60, 'cm', 'room'));
const narrow = B.analyze(input(20, 'cm', 'room'));
assert.ok(narrow.f3Hz > wide.f3Hz, 'a narrower baffle steps higher');
close(narrow.wavelengthM / narrow.widthM, SOUND / FIT, 'wavelength is about 2.98 widths', 1e-12);
// The two units describe the same physical width.
close(B.analyze(input(12, 'in', 'wall')).f3Hz, B.analyze(input(30.48, 'cm', 'wall')).f3Hz,
  'inches and centimetres agree', 1e-6);

// ---- The published rule against its own worked values.
close(B.analyze(input(30, 'cm', 'room')).f3Hz, 383.333333, 'Elliott worked value: 300 mm at 383 Hz', 1e-6);
close(B.analyze(input(100, 'cm', 'free')).f3Hz, 115, 'Murphy fit: a one-metre baffle at 115 Hz', 1e-9);
// Olson's 24-inch sphere was about 190 Hz in the source; the fit lands a little under.
assert.ok(Math.abs(B.analyze(input(24, 'in', 'free')).f3Hz - 190) < 2, 'Olson 24-inch sphere near 190 Hz');
close(B.stepFrequency(0.5), 230, 'half a metre gives 230 Hz', 1e-9);

// ---- Accepted range edges and refusals.
assert.ok(Number.isFinite(B.analyze(input(5, 'cm', 'free')).f3Hz));
assert.ok(Number.isFinite(B.analyze(input(200, 'cm', 'room')).f3Hz));
assert.ok(Number.isFinite(B.analyze(input(2, 'in', 'wall')).f3Hz));
assert.ok(Number.isFinite(B.analyze(input(79, 'in', 'soffit')).f3Hz));
const widthMessage = /Enter a baffle width between 5 and 200 cm \(2 and 79 in\)\./;
assert.throws(() => B.analyze(input(4.9, 'cm', 'room')), widthMessage);
assert.throws(() => B.analyze(input(200.1, 'cm', 'room')), widthMessage);
assert.throws(() => B.analyze(input(1, 'in', 'room')), widthMessage);
assert.throws(() => B.analyze(input(80, 'in', 'room')), widthMessage);
assert.throws(() => B.analyze(input('', 'cm', 'room')), widthMessage);
assert.throws(() => B.analyze(input('wide', 'cm', 'room')), widthMessage);
assert.throws(() => B.analyze(input(30, 'cm', 'ceiling')), /Choose a mounting position from the list\./);
assert.throws(() => B.stepFrequency(0), widthMessage);

// ---- Catalog metadata.
assert.equal(record.name, 'Baffle Step Calculator', 'name');
assert.equal(record.category, 'Audio', 'Audio category');
assert.equal(record.subcategory, 'Estimation & calculation', 'calculation subcategory');
assert.equal(record.risk, 'low', 'risk is low: hobby acoustics only');
assert.equal(record.maturity, 'draft', 'maturity is draft like the other new pages');
assert.equal(record.reviewedAt, null, 'not yet reviewed');
assert.ok(record.description.length > 100, 'description states the inputs and outputs');
for (const word of ['baffle', 'step frequency', '6 dB', 'compensation']) {
  assert.ok(record.description.includes(word), 'description mentions ' + word);
}
assert.equal(record.sources.length, 3, 'three sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 80, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url.includes('sound-au.com/bafflestep.htm')),
  'the Rod Elliott baffle step source');
assert.ok(record.sources.some((source) => source.url.includes('trueaudio.com/st_diff1.htm')),
  'the Murphy diffraction loss source');
assert.ok(record.sources.some((source) => source.url.includes('tolvan.com/edge/help.htm')),
  'the Edge help source');
assert.ok(/f3 = 115 \/ W/.test(record.method), 'method states the width fit');
assert.ok(/6 dB/.test(record.method), 'method states the step');
assert.ok(record.method.length > 600, 'the method explains the formulas and limits');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
for (const alias of ['BSC Calculator', 'Baffle Step Frequency Calculator']) {
  assert.ok(record.aliases.includes(alias), 'alias present: ' + alias);
}
assert.equal(catalog.tools.length, 2731, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2470, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Audio').length, 66, 'Audio count');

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
  const run = () => B.analyze(values);
  if (testCase.kind === 'validation') {
    assert.throws(run, (error) => error.message === testCase.expectedError, testCase.name);
    replayed += 1;
    continue;
  }
  const result = run();
  for (const [field, expected] of Object.entries(testCase.expected)) {
    close(result[field], expected, testCase.name + ' ' + field, 5e-6);
    replayed += 1;
  }
}
assert.ok(cases >= 12, 'the catalog carries at least twelve cases');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 10, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
for (const id of ['width', 'unit', 'mounting']) {
  assert.ok(html.includes('<label for="' + id + '"'), 'control is labelled: ' + id);
}
assert.ok(/aria-describedby="mounting-hint"/.test(html), 'the mounting field explains the choice');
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

console.log('baffle step: the 115 / W fit and wavelength over 300 seeded readings, the mounting shelves and '
  + replayed + ' catalog fields across ' + cases + ' cases replayed; page contract passes');
