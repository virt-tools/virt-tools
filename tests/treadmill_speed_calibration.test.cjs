/* Treadmill speed calibration: belt kinematics, an independently written
   oracle over a random sweep, the catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'treadmill-speed-calibration';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* treadmill-calibration-core:start */');
const end = html.indexOf('/* treadmill-calibration-core:end */');
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + '/* treadmill-calibration-core:end */'.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn TreadmillCalibrationCore;\n})', { filename: 'treadmill-calibration-core.js' })();

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.calculate(input));
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};

// ---- Independent implementation. Millimetres per second instead of metres
// per second, and a minutes-based console conversion, so the arithmetic path
// differs from the page's while the answers must agree.
const reference = (input) => {
  const num = (value, fallback) => Number(String(value === undefined ? fallback : value).replace(',', '.'));
  const units = input.units === undefined ? 'metric' : input.units;
  const imperial = units === 'imperial';
  const belt = num(input.belt, imperial ? '120' : '300');
  const revs = num(input.revs, imperial ? '50' : '60');
  const seconds = num(input.seconds, '60');
  const consoleSpeed = num(input.speed, imperial ? '6' : '10');
  const consoleDistance = num(input.distance, imperial ? '3' : '5');
  const beltMm = imperial ? belt * 25.4 : belt * 10;
  const distanceMm = beltMm * revs;
  const mmPerSecond = distanceMm / seconds;
  const kmh = mmPerSecond * 0.0036;
  const mph = (mmPerSecond * 60) / 26822.4;
  const consoleKmh = imperial ? consoleSpeed * 1.609344 : consoleSpeed;
  return {
    beltMm,
    distanceMm,
    kmh,
    mph,
    consoleKmh,
    consoleDistance,
    errorPct: (kmh / consoleKmh - 1) * 100,
    factor: kmh / consoleKmh,
    corrected: consoleDistance * (kmh / consoleKmh),
  };
};
const close = (actual, expected, label) => {
  const tolerance = Math.abs(expected) * 1e-9 + 1e-9;
  assert.ok(Math.abs(actual - expected) <= tolerance, label + ': ' + actual + ' vs ' + expected);
};

// ---- Worked anchors, checked by hand from the definition.
const defaults = run({});
assert.equal(defaults.beltLengthM, 3, '300 cm belt is 3 m');
assert.equal(defaults.beltDistanceM, 180, '60 revolutions travel 180 m');
close(defaults.speedKmh, 10.8, '180 m in 60 s is 10.8 km/h');
close(defaults.speedMph, 6.710808876163207, '10.8 km/h in mph');
close(defaults.errorPct, 8, 'a 10 km/h console reads 8% low');
close(defaults.factor, 1.08, 'distance factor');
close(defaults.correctedDistance, 5.4, '5 km logged becomes 5.4 km');
assert.equal(defaults.texts.error, '+8 %');
assert.equal(defaults.texts.factor, '1.08x');
assert.equal(defaults.texts.beltDistance, '180 m');
assert.equal(defaults.verdict, 'slow');
const imperial = run({ units: 'imperial' });
close(imperial.beltLengthM, 3.048, '120 in belt is 3.048 m');
close(imperial.beltDistanceM, 152.4, '50 revolutions travel 152.4 m');
close(imperial.speedMph, 5.681818181818182, 'imperial true speed');
close(imperial.errorPct, -5.303030303030308, 'imperial console error');
assert.equal(imperial.verdict, 'slow');
const matched = run({ belt: '250', revs: '72', seconds: '60', speed: '10.8' });
assert.equal(matched.errorPct, 0, 'a matched console leaves no error');
assert.equal(matched.factor, 1, 'a matched console has a unit factor');
assert.equal(matched.verdict, 'ok');

// ---- A doubling of revolutions doubles the belt distance and the true speed.
const single = run({ belt: '300', revs: '30', seconds: '60', speed: '10' });
const double = run({ belt: '300', revs: '60', seconds: '60', speed: '10' });
close(double.beltDistanceM, single.beltDistanceM * 2, 'distance doubles with revolutions');
close(double.speedKmh, single.speedKmh * 2, 'speed doubles with revolutions');
// The same belt distance in half the time doubles the speed.
const quick = run({ belt: '300', revs: '60', seconds: '30', speed: '10' });
close(quick.speedKmh, double.speedKmh * 2, 'halving the time doubles the speed');
// Swapping belt length and revolutions keeps the surface distance.
const swapped = run({ belt: '600', revs: '30', seconds: '60', speed: '10' });
close(swapped.beltDistanceM, double.beltDistanceM, 'belt length and revolutions trade off');
// The factor and the corrected distance always follow the speeds.
for (const result of [defaults, imperial, matched, quick, swapped]) {
  close(result.factor, result.speedKmh / result.consoleKmh, 'factor is true / console');
  close(result.correctedDistance, result.consoleDistance * result.factor, 'corrected distance uses the factor');
  close(result.errorPct, (result.factor - 1) * 100, 'error follows the factor');
  assert.ok(result.correctedDistance >= 0, 'a console distance cannot be negative');
}
// Verdict bands: under 1% ok, up to 3% watch, beyond that slow. With a 3 m
// belt over a minute, each extra revolution adds 0.18 km/h, so 56, 57 and 58
// passes at a 10 km/h console sit at about 0.8%, 2.6% and 4.4%.
const verdictFor = (revs) => run({ belt: '300', revs: String(revs), seconds: '60', speed: '10' }).verdict;
assert.equal(verdictFor(56), 'ok', 'just under one percent is ok');
assert.equal(verdictFor(57), 'watch', 'a couple of percent is watch');
assert.equal(verdictFor(58), 'slow', 'more than three percent is slow');

// ---- Unit equivalence: the same physical belt reads the same in both systems.
const metricBelt = run({ belt: '304.8', revs: '50', seconds: '60', speed: '9.656064' });
const imperialBelt = run({ units: 'imperial', belt: '120', revs: '50', seconds: '60', speed: '6' });
close(metricBelt.beltDistanceM, imperialBelt.beltDistanceM, '304.8 cm is 120 in');
close(metricBelt.speedKmh, imperialBelt.speedKmh, 'the same belt has the same true speed');
close(metricBelt.errorPct, imperialBelt.errorPct, 'the same console error in either unit');
close(metricBelt.factor, imperialBelt.factor, 'the same factor in either unit');

// ---- Refusals.
assert.equal(failure({ belt: '' }), 'Enter the belt length in cm.');
assert.equal(failure({ belt: '   ' }), 'Enter the belt length in cm.');
assert.equal(failure({ belt: '49.9' }), 'Belt length must be a number from 50 to 1000 cm.');
assert.equal(failure({ belt: '1000.1' }), 'Belt length must be a number from 50 to 1000 cm.');
assert.equal(failure({ belt: '3e2' }), 'Belt length must be a number from 50 to 1000 cm.');
assert.equal(failure({ belt: '30 cm' }), 'Belt length must be a number from 50 to 1000 cm.');
assert.equal(failure({ revs: '' }), 'Enter the number of belt revolutions counted.');
assert.equal(failure({ revs: '0' }), 'Revolutions must be a whole number from 1 to 1000.');
assert.equal(failure({ revs: '1001' }), 'Revolutions must be a whole number from 1 to 1000.');
assert.equal(failure({ revs: '60.5' }), 'Revolutions must be a whole number from 1 to 1000.');
assert.equal(failure({ revs: '1e2' }), 'Revolutions must be a whole number from 1 to 1000.');
assert.equal(failure({ revs: '-5' }), 'Revolutions must be a whole number from 1 to 1000.');
assert.equal(failure({ seconds: '' }), 'Enter the measured time in seconds.');
assert.equal(failure({ seconds: '0' }), 'Measured time must be a number from 1 to 3600 seconds.');
assert.equal(failure({ seconds: '3601' }), 'Measured time must be a number from 1 to 3600 seconds.');
assert.equal(failure({ speed: '' }), 'Enter the console speed in km/h.');
assert.equal(failure({ speed: '0' }), 'Console speed must be a number from 0.1 to 30 km/h.');
assert.equal(failure({ speed: '30.1' }), 'Console speed must be a number from 0.1 to 30 km/h.');
assert.equal(failure({ distance: '' }), 'Enter the console distance in km.');
assert.equal(failure({ distance: '1000.1' }), 'Console distance must be a number from 0 to 1000 km.');
assert.equal(failure({ units: 'yards' }), 'Choose metric or imperial units.');
assert.equal(failure({ units: 'imperial', belt: '19.9' }), 'Belt length must be a number from 20 to 400 in.');
assert.equal(failure({ units: 'imperial', belt: '401' }), 'Belt length must be a number from 20 to 400 in.');
assert.equal(failure({ units: 'imperial', speed: '20.1' }), 'Console speed must be a number from 0.1 to 20 mph.');
assert.equal(failure({ units: 'imperial', distance: '1000.1' }), 'Console distance must be a number from 0 to 1000 mi.');
assert.ok(failure({ belt: '50', revs: '1', seconds: '1', speed: '0.1', distance: '0' }) === null,
  'every metric floor is accepted together');
assert.ok(failure({ belt: '1000', revs: '1000', seconds: '3600', speed: '30', distance: '1000' }) === null,
  'every metric ceiling is accepted together');
assert.ok(failure({ units: 'imperial', belt: '20', revs: '1', seconds: '1', speed: '0.1', distance: '0' }) === null,
  'every imperial floor is accepted together');
assert.ok(failure({ units: 'imperial', belt: '400', revs: '1000', seconds: '3600', speed: '20', distance: '1000' }) === null,
  'every imperial ceiling is accepted together');

// ---- Random sweep against the independent oracle.
let seed = 20261209;
const next = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const decimalText = (value) => value.toFixed(6).replace(/0+$/, '').replace(/\.$/, '');
let swept = 0;
for (let i = 0; i < 600; i += 1) {
  const imperialUnits = i % 3 === 0;
  const input = imperialUnits
    ? {
      units: 'imperial',
      belt: decimalText(20 + next() * 380),
      revs: String(1 + Math.floor(next() * 1000)),
      seconds: decimalText(1 + next() * 3599),
      speed: decimalText(0.1 + next() * 19.9),
      distance: decimalText(next() * 1000),
    }
    : {
      units: 'metric',
      belt: decimalText(50 + next() * 950),
      revs: String(1 + Math.floor(next() * 1000)),
      seconds: decimalText(1 + next() * 3599),
      speed: decimalText(0.1 + next() * 29.9),
      distance: decimalText(next() * 1000),
    };
  const expected = reference(input);
  const actual = run(input);
  const tag = ' ' + JSON.stringify(input);
  close(actual.beltLengthM * 1000, expected.beltMm, 'belt length' + tag);
  close(actual.beltDistanceM * 1000, expected.distanceMm, 'belt distance' + tag);
  close(actual.speedKmh, expected.kmh, 'true speed' + tag);
  close(actual.speedMph, expected.mph, 'true speed in mph' + tag);
  close(actual.consoleKmh, expected.consoleKmh, 'console speed' + tag);
  close(actual.errorPct, expected.errorPct, 'error' + tag);
  close(actual.factor, expected.factor, 'factor' + tag);
  close(actual.correctedDistance, expected.corrected, 'corrected distance' + tag);
  assert.ok(actual.speedKmh > 0, 'a positive belt speed' + tag);
  assert.ok(actual.factor > 0, 'a positive factor' + tag);
  assert.equal(actual.verdict === 'ok', Math.abs(expected.errorPct) <= 1, 'ok band' + tag);
  assert.equal(actual.verdict === 'watch', Math.abs(expected.errorPct) > 1 && Math.abs(expected.errorPct) <= 3, 'watch band' + tag);
  swept += 1;
}
assert.equal(swept, 600);

// ---- Catalog record and its cases agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Treadmill Speed Calibration Calculator');
assert.equal(record.category, 'Health');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.equal(record.sources.length, 0, 'no citation is claimed for bespoke kinematics');
assert.ok(/revolutions x belt length/.test(record.method), 'method names the belt distance');
assert.ok(/1\.609344/.test(record.method), 'method states the speed conversion');
assert.ok(/three significant digits/.test(record.method), 'method states the rounding');
assert.ok(/not a speedometer calibration certificate/.test(record.method), 'method states the limits');
assert.ok(/browser/.test(record.method), 'method documents local execution');

const kinds = (kind) => record.testCases.filter((one) => one.kind === kind).length;
assert.equal(record.testCases.length, 42, 'catalog case count');
assert.equal(kinds('golden'), 10, 'ten golden cases');
assert.equal(kinds('boundary'), 10, 'ten boundary cases');
assert.equal(kinds('validation'), 22, 'twenty-two validation cases');

const aliases = {
  beltDistanceText: (result) => result.texts.beltDistance,
  speedText: (result) => result.texts.speed,
  speedAltText: (result) => result.texts.speedAlt,
  consoleSpeedText: (result) => result.texts.consoleSpeed,
  errorText: (result) => result.texts.error,
  factorText: (result) => result.texts.factor,
  correctedText: (result) => result.texts.corrected,
};
let checked = 0;
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    checked += 1;
    continue;
  }
  const actual = run(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    const got = aliases[key] ? aliases[key](actual) : actual[key];
    assert.equal(got, expected, testCase.name + ' ' + key);
    checked += 1;
  }
}

// Slug, name and aliases are unique across every record.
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
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
for (const tag of ['health', 'fitness', 'treadmill', 'calibration']) {
  assert.ok(record.tags.includes(tag), 'tag present: ' + tag);
}
assert.equal(catalog.tools.length, 2893, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2632, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Health').length, 60, 'Health count');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 12, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
for (const id of ['in-units', 'in-belt', 'in-revs', 'in-seconds', 'in-speed', 'in-distance']) {
  assert.ok(new RegExp('<label for="' + id + '">').test(html), 'labelled control: ' + id);
}
assert.ok(/<form id="treadmill-form"/.test(html), 'one form');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.equal((html.match(/<form/g) || []).length, 1, 'one form');
assert.equal((html.match(/<h1>/g) || []).length, 1, 'one heading');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('treadmill speed calibration: ' + swept + ' swept cases, ' + checked + ' catalog assertions');
