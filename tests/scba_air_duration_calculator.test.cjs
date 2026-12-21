/* Regression checks for the SCBA Air Duration Calculator: the input grammar,
   the free-air and duration arithmetic in both unit systems, the reserve and
   warning thresholds, every catalog case and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'scba-air-duration-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* scba-air-core:start */';
const endMarker = '/* scba-air-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = ScbaAirCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'SCBA Air Duration Calculator');
assert.equal(record.category, 'Safety & Emergency');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
for (const tag of ['safety', 'firefighting', 'scba', 'breathing-air', 'air-management', 'duration', 'cylinder']) {
  assert.ok(record.tags.includes(tag), `tag ${tag}`);
}
assert.ok(record.aliases.length >= 8, 'aliases cover the search spellings');
assert.ok(record.method.length > 1200, 'method records the rules and the limits');
assert.equal(record.sources.length, 1, 'one duration source');
assert.match(record.sources[0].url, /^https:\/\/breatheair\.com\//, 'source URL');
assert.ok(/water capacity/.test(record.sources[0].title), 'source title names the method');

assert.equal(catalog.tools.length, 3139, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2877, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Safety & Emergency').length, 62, 'Safety count');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');

for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const others = [tool.slug, tool.name, ...(tool.aliases || [])].map((value) => value.toLowerCase());
  for (const value of [record.slug, record.name, ...record.aliases]) {
    assert.ok(!others.includes(value.toLowerCase()), `"${value}" collides with ${tool.slug}`);
  }
}

const codes = (list) => list.map((item) => item.code).sort().join(',');
const run = (overrides) => C.compute(Object.assign({
  units: 'metric', capacity: '6.8', rated: '300', start: '300', reserve: '50', rate: '40',
}, overrides));

// ---- Every published catalog case replays through the shipped core.
const kinds = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of record.testCases) {
  kinds[testCase.kind] = (kinds[testCase.kind] || 0) + 1;
  const expected = testCase.expected;
  const result = C.compute(testCase.input);
  const label = testCase.name;
  assert.equal(result.ok, expected.ok, `${label}: ok`);
  if (!expected.ok) {
    assert.equal(codes(result.errors), expected.errorCodes, `${label}: error codes`);
    continue;
  }
  assert.equal(result.freeAirLabel, expected.freeAir, `${label}: free air`);
  assert.equal(result.usableAirLabel, expected.usableAir, `${label}: usable air`);
  assert.equal(result.minutesToAlarmLabel, expected.minutesToAlarm, `${label}: minutes to alarm`);
  assert.equal(result.totalMinutesLabel, expected.totalMinutes, `${label}: total minutes`);
  assert.equal(result.reserveMinutesLabel, expected.reserveMinutes, `${label}: reserve minutes`);
  assert.equal(codes(result.notes), expected.notes, `${label}: note codes`);
}
assert.deepEqual(kinds, { golden: 5, boundary: 4, validation: 8 }, 'case mix');
assert.equal(record.testCases.length, 17, 'every authored case ships');

// ---- The input grammar.
assert.equal(C.parseNumber('capacity', '6,8', 'Cylinder water capacity').value, 6.8, 'a decimal comma is accepted');
assert.equal(C.parseNumber('capacity', ' 6.8 ', 'Cylinder water capacity').value, 6.8, 'surrounding spaces are trimmed');
assert.equal(C.parseNumber('capacity', '+7', 'Cylinder water capacity').value, 7, 'a leading plus is accepted');
assert.equal(C.parseNumber('capacity', '.5', 'Cylinder water capacity').value, 0.5, 'a bare leading decimal point is accepted');
assert.equal(C.parseNumber('capacity', '6.', 'Cylinder water capacity').value, 6, 'a trailing decimal point is accepted');
assert.equal(C.parseNumber('capacity', 7, 'Cylinder water capacity').value, 7, 'a number from a sweep is accepted');
assert.equal(C.parseNumber('capacity', '1e3', 'Cylinder water capacity').error.code, 'capacity-not-numeric', 'exponent notation is refused');
assert.equal(C.parseNumber('start', '300 bar', 'Start pressure').error.code, 'start-not-numeric', 'units in the box are refused');
assert.equal(C.parseNumber('start', '', 'Start pressure').error.code, 'start-blank', 'an empty box is refused');
assert.equal(C.parseNumber('rate', '  ', 'Breathing rate').error.code, 'rate-blank', 'whitespace only is blank');
assert.match(C.parseNumber('rate', 'fast', 'Breathing rate').error.message, /^Breathing rate must be a plain number/, 'the label is used');

// ---- The arithmetic, straight from the published method.
const metric = run({});
assert.ok(Math.abs(metric.freeAir - 6.8 * 300) < 1e-9, 'metric free air is water capacity x bar');
assert.ok(Math.abs(metric.reserveAir - 6.8 * 50) < 1e-9, 'the reserve volume uses the same product');
assert.ok(Math.abs(metric.usableAir - (6.8 * 300 - 6.8 * 50)) < 1e-9, 'usable air is the difference');
assert.ok(Math.abs(metric.minutesToAlarm - (6.8 * 250 / 40)) < 1e-9, 'minutes are usable air / rate');
assert.ok(Math.abs(metric.totalMinutes - (6.8 * 300 / 40)) < 1e-9, 'total minutes are free air / rate');
assert.ok(Math.abs(metric.reserveMinutes - (6.8 * 50 / 40)) < 1e-9, 'reserve minutes are reserve air / rate');
const imperial = run({ units: 'imperial', capacity: '45', rated: '4500', start: '4500', reserve: '1500', rate: '1.4' });
assert.ok(Math.abs(imperial.freeAir - 45) < 1e-9, 'a full imperial cylinder holds its rated free air');
assert.ok(Math.abs(imperial.reserveAir - 45 * 1500 / 4500) < 1e-9, 'the reserve scales with pressure ratio');
assert.ok(Math.abs(imperial.usableAir - (45 - 15)) < 1e-9, 'usable air subtracts the reserve');
assert.ok(Math.abs(imperial.minutesToAlarm - 30 / 1.4) < 1e-9, 'imperial minutes are usable air / rate');

// ---- The same physical cylinder gives the same time in either unit system.
const asCuFt = 6.8 * 300 / C.LITRES_PER_CUFT;
const asPsi = 300 * C.PSI_PER_BAR;
const converted = C.compute({
  units: 'imperial',
  capacity: String(asCuFt),
  rated: String(asPsi),
  start: String(asPsi),
  reserve: String(50 * C.PSI_PER_BAR),
  rate: String(40 / C.LITRES_PER_CUFT),
});
assert.ok(Math.abs(converted.minutesToAlarm - metric.minutesToAlarm) < 1e-9,
  'the converted inputs give the same working time');
assert.equal(converted.minutesToAlarmLabel, metric.minutesToAlarmLabel, 'and the same printed minutes');
assert.ok(Math.abs(C.LITRES_PER_CUFT - 28.316846592) < 1e-12, 'the litre per cubic foot constant');
assert.ok(Math.abs(C.PSI_PER_BAR - 14.503773773) < 1e-12, 'the psi per bar constant');

// ---- Rounding is half up and one decimal is always shown.
assert.equal(C.roundTo(42.45, 1), 42.5, 'a half rounds up');
assert.equal(C.roundTo(14.24999, 1), 14.2, 'below a half rounds down');
assert.equal(C.fixed(0, 1), '0.0', 'one decimal is always shown');
assert.equal(run({}).minutesToAlarmLabel, '42.5', 'the shipped example reads 42.5 minutes');
assert.equal(run({}).totalMinutesLabel, '51.0', 'the shipped example reads 51.0 minutes to empty');
assert.equal(run({}).reserveMinutesLabel, '8.5', 'the shipped example keeps 8.5 minutes in reserve');

// ---- Warnings sit on the right side of their thresholds.
assert.equal(codes(run({ rate: '113.33' }).notes), '', 'just over 15 minutes is not flagged');
assert.equal(codes(run({ rate: '113.34' }).notes), 'short-duration', 'just under 15 minutes is flagged');
assert.match(run({ rate: '120' }).notes[0].message, /way out/, 'the short note points at the exit');
assert.equal(codes(run({ start: '240' }).notes), '', 'exactly 80% of the rating is not flagged');
assert.equal(codes(run({ start: '239' }).notes), 'low-start', 'below 80% of the rating is flagged');
assert.equal(codes(run({ start: '239', rate: '113.34' }).notes), 'low-start,short-duration', 'both warnings stack');

// ---- Refusals name the failing field and stack when several fail.
assert.equal(run({ capacity: '0.5' }).errors[0].code, 'capacity-out-of-range', 'a small capacity is refused');
assert.equal(run({ capacity: '19' }).errors[0].code, 'capacity-out-of-range', 'a large capacity is refused');
assert.equal(run({ rated: '99' }).errors[0].code, 'rated-out-of-range', 'a low rating is refused');
assert.equal(run({ rated: '351' }).errors[0].code, 'rated-out-of-range', 'a high rating is refused');
assert.equal(run({ start: '350' }).errors[0].code, 'start-above-rated', 'a start above the rating is refused');
assert.equal(run({ start: '0', reserve: '0' }).errors[0].code, 'start-not-positive', 'a zero start is refused');
assert.equal(run({ reserve: '-1' }).errors[0].code, 'reserve-negative', 'a negative reserve is refused');
assert.equal(run({ start: '150', reserve: '150' }).errors[0].code, 'reserve-not-below-start', 'a reserve at the start is refused');
assert.equal(run({ rate: '9.9' }).errors[0].code, 'rate-out-of-range', 'a slow rate is refused');
assert.equal(run({ rate: '120.1' }).errors[0].code, 'rate-out-of-range', 'a fast rate is refused');
assert.equal(run({ units: 'us' }).errors[0].code, 'units-unknown', 'an unknown unit system is refused');
assert.equal(run({ units: 'imperial', capacity: '45', rated: '4500', start: '4500', rate: '0.29' }).errors[0].code, 'rate-out-of-range', 'the imperial rate floor');
assert.equal(run({ units: 'imperial', capacity: '9', rated: '4500', start: '4500' }).errors[0].code, 'capacity-out-of-range', 'the imperial capacity floor');
assert.equal(run({ units: 'imperial', capacity: '45', rated: '5001', start: '3000' }).errors[0].code, 'rated-out-of-range', 'the imperial pressure ceiling');
const stacked = run({ capacity: '', rate: 'x' });
assert.equal(stacked.ok, false, 'two bad fields refuse the calculation');
assert.equal(codes(stacked.errors), 'capacity-blank,rate-not-numeric', 'both fields are reported');

// ---- Boundaries are inclusive.
assert.equal(run({ capacity: '1' }).ok, true, '1 L is inside the limit');
assert.equal(run({ capacity: '18' }).ok, true, '18 L is inside the limit');
assert.equal(run({ rated: '100', start: '100' }).ok, true, '100 bar is inside the limit');
assert.equal(run({ rated: '350' }).ok, true, '350 bar is inside the limit');
assert.equal(run({ rate: '10' }).ok, true, '10 L/min is inside the limit');
assert.equal(run({ rate: '120' }).ok, true, '120 L/min is inside the limit');
assert.equal(run({ units: 'imperial', capacity: '120', rated: '5000', start: '5000', reserve: '0', rate: '5' }).ok, true,
  'the imperial ceilings are inclusive');

// ---- Determinism and the shipped example.
assert.deepEqual(run({}), run({}), 'the same cylinder always gives the same result');
assert.equal(run({}).freeAirLabel, '2040', 'the shipped example holds 2,040 L');
assert.equal(run({}).usableAirLabel, '1700', 'the shipped example has 1,700 L usable');
assert.match(run({}).summary, /^6\.8 L cylinder at 300 bar, 40 L\/min, 50 bar reserve\.$/, 'the summary spells out the inputs');

// ---- Page contract.
assert.match(html, /<title>SCBA Air Duration Calculator — Virtual Tools<\/title>/);
assert.match(html, /<h1>SCBA Air Duration Calculator<\/h1>/);
assert.match(html, /<select id="units">/);
assert.match(html, /<input id="capacity"[^>]*inputmode="decimal"/);
assert.match(html, /<input id="rated"[^>]*inputmode="decimal"/);
assert.match(html, /<input id="start"[^>]*inputmode="decimal"/);
assert.match(html, /<input id="reserve"[^>]*inputmode="decimal"/);
assert.match(html, /<input id="rate"[^>]*inputmode="decimal"/);
assert.match(html, /<button type="submit" class="primary" id="submit">Calculate<\/button>/);
assert.match(html, /<button type="button" id="reset">Reset<\/button>/);
assert.match(html, /<div class="out" id="scba-out" aria-live="polite"/);
assert.match(html, /id="method"/);
assert.match(html, /href="\/tools\/standpipe-pressure-calculator\/"/, 'the page points at the hoseline tool');
assert.match(html, /capacityEl\.value = core\.DEFAULT_INPUT\.capacity;/, 'the box is seeded with the worked example');
assert.match(html, /<script src="\/assets\/app\.js"><\/script>/, 'the shared shell script is loaded');
assert.ok(!/All tools/.test(html), 'the shell owns the back link');

console.log('scba air duration: 17 catalog cases and the page contract pass');
