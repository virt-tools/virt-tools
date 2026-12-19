/* Regression checks for the ACSM Exercise Energy Cost Calculator: the input
   grammar, the two metabolic equations, unit conversion, rounding, the band
   warnings, every catalog case and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'acsm-exercise-energy-cost-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* acsm-energy-core:start */';
const endMarker = '/* acsm-energy-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = AcsmEnergyCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'ACSM Exercise Energy Cost Calculator');
assert.equal(record.category, 'Health');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
for (const tag of ['health', 'fitness', 'energy-expenditure', 'vo2', 'acsm', 'treadmill', 'walking', 'running', 'calories']) {
  assert.ok(record.tags.includes(tag), `tag ${tag}`);
}
assert.ok(record.aliases.length >= 8, 'aliases cover the search spellings');
assert.ok(record.method.length > 1200, 'method records the rules and the limits');
assert.equal(record.sources.length, 1, 'one metabolic-equation source');
assert.match(record.sources[0].url, /^https:\/\/www\.ideafit\.com\//, 'source URL');
assert.ok(record.sources[0].title.includes('ACSM'), 'source title names the standard');

assert.equal(catalog.tools.length, 3074, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2812, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Health').length, 63, 'Health count');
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
  mode: 'walk', units: 'metric', speed: '5.6', grade: '0', mass: '70', minutes: '30',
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
  assert.equal(result.vo2Label, expected.vo2, `${label}: VO2`);
  assert.equal(result.metsLabel, expected.mets, `${label}: METs`);
  assert.equal(result.kcalPerMinuteLabel, expected.kcalPerMin, `${label}: kcal per minute`);
  assert.equal(result.kcalTotal, expected.kcalTotal, `${label}: session kcal`);
  assert.equal(codes(result.notes), expected.notes, `${label}: note codes`);
}
assert.deepEqual(kinds, { golden: 5, boundary: 4, validation: 8 }, 'case mix');
assert.equal(record.testCases.length, 17, 'every authored case ships');

// ---- The input grammar.
assert.equal(C.parseNumber('speed', '5,6', 'Speed').value, 5.6, 'a decimal comma is accepted');
assert.equal(C.parseNumber('speed', ' 5.6 ', 'Speed').value, 5.6, 'surrounding spaces are trimmed');
assert.equal(C.parseNumber('speed', '+5', 'Speed').value, 5, 'a leading plus is accepted');
assert.equal(C.parseNumber('speed', '.5', 'Speed').value, 0.5, 'a bare leading decimal point is accepted');
assert.equal(C.parseNumber('speed', '5.', 'Speed').value, 5, 'a trailing decimal point is accepted');
assert.equal(C.parseNumber('speed', '1e3', 'Speed').error.code, 'speed-not-numeric', 'exponent notation is refused');
assert.equal(C.parseNumber('speed', '5 mph', 'Speed').error.code, 'speed-not-numeric', 'units in the box are refused');
assert.equal(C.parseNumber('speed', '', 'Speed').error.code, 'speed-blank', 'an empty box is refused');
assert.equal(C.parseNumber('grade', '  ', 'Grade').error.code, 'grade-blank', 'whitespace only is blank');
assert.match(C.parseNumber('speed', 'fast', 'Speed').error.message, /^Speed must be a plain number/, 'the label is used');

// ---- The two equations, straight from the published coefficients.
const flatWalk = run({ speed: '6.0', grade: '0' });
assert.ok(Math.abs(flatWalk.vo2 - (3.5 + 0.1 * 100)) < 1e-9, 'walking: 3.5 + 0.1 S');
const gradeWalk = run({ speed: '5.0', grade: '10' });
assert.ok(Math.abs(gradeWalk.vo2 - (3.5 + 0.1 * (5 * 1000 / 60) + 1.8 * (5 * 1000 / 60) * 0.1)) < 1e-9,
  'walking: the 1.8 S G vertical term');
const flatRun = run({ mode: 'run', speed: '10.0', grade: '0' });
assert.ok(Math.abs(flatRun.vo2 - (3.5 + 0.2 * (10 * 1000 / 60))) < 1e-9, 'running: 3.5 + 0.2 S');
const gradeRun = run({ mode: 'run', speed: '12.0', grade: '5' });
assert.ok(Math.abs(gradeRun.vo2 - (3.5 + 0.2 * 200 + 0.9 * 200 * 0.05)) < 1e-9,
  'running: the 0.9 S G vertical term');
assert.equal(flatRun.mets, flatRun.vo2 / 3.5, 'METs are gross VO2 over 3.5');
assert.ok(Math.abs(flatWalk.kcalPerMinute - flatWalk.vo2 * 70 / 1000 * 5) < 1e-9,
  'kcal per minute is VO2 x kg / 1000 x 5');

// ---- Unit conversion does not change the physiology.
const imperial = run({ mode: 'run', units: 'imperial', speed: '6', grade: '2', mass: '150', minutes: '40' });
const metric = run({ mode: 'run', units: 'metric', speed: '9.656064', grade: '2', mass: '68.0388555', minutes: '40' });
assert.ok(Math.abs(imperial.speedKmh - 9.656064) < 1e-9, 'mph converts at 1.609344');
assert.ok(Math.abs(imperial.massKg - 68.0388555) < 1e-9, 'lb converts at 0.45359237');
assert.ok(Math.abs(imperial.vo2 - metric.vo2) < 1e-9, 'the same session gives the same VO2 in either unit system');
assert.ok(Math.abs(imperial.kcalTotal - metric.kcalTotal) < 1e-9, 'and the same session calories');
assert.equal(C.compute({ mode: 'walk', units: 'imperial', speed: '3.5', grade: '0', mass: '154', minutes: '30' }).ok,
  true, 'imperial walking inside the band is accepted');

// ---- Rounding is half up and the session total starts from the unrounded rate.
assert.equal(C.roundTo(2.975, 1), 3, 'a half rounds up');
assert.equal(C.roundTo(12.8333, 1), 12.8, 'below a half rounds down');
assert.equal(C.fixed(3, 1), '3.0', 'one decimal is always shown');
assert.equal(run({}).kcalTotal, 135, 'the shipped example burns 135 kcal');
assert.equal(run({ minutes: '1' }).kcalTotal, 4, 'a short session keeps the whole-kcal total');

// ---- Validated-band warnings.
assert.equal(codes(run({ speed: '6.4' }).notes), '', 'the top of the walking band is not flagged');
assert.equal(codes(run({ speed: '6.5' }).notes), 'walk-above-band', 'above the band is flagged');
assert.match(run({ speed: '7.0' }).notes[0].message, /overestimate/, 'the note explains the direction');
assert.equal(codes(run({ mode: 'run', speed: '8.0' }).notes), '', 'running from 8 km/h carries no note');

// ---- Refusals name the failing field and stack when several fail.
assert.equal(run({ mode: 'walk', speed: '2.9' }).errors[0].code, 'speed-out-of-range', 'slow walk refused');
assert.match(run({ mode: 'walk', speed: '9' }).errors[0].message, /Choose running/, 'a fast walk points at running');
assert.match(run({ mode: 'run', speed: '7' }).errors[0].message, /Choose walking/, 'a slow run points at walking');
assert.equal(run({ grade: '15.1' }).errors[0].code, 'grade-out-of-range', 'grade above 15 refused');
assert.equal(run({ grade: '-0.5' }).errors[0].code, 'grade-out-of-range', 'a downhill grade is refused');
assert.equal(run({ mass: '24.9' }).errors[0].code, 'mass-out-of-range', 'a light mass is refused');
assert.equal(run({ mass: '300.1' }).errors[0].code, 'mass-out-of-range', 'a heavy mass is refused');
assert.equal(run({ minutes: '0' }).errors[0].code, 'minutes-out-of-range', 'a zero duration is refused');
assert.equal(run({ minutes: '601' }).errors[0].code, 'minutes-out-of-range', 'a very long duration is refused');
assert.equal(run({ units: 'us' }).errors[0].code, 'units-unknown', 'an unknown unit system is refused');
const stacked = run({ grade: 'x', mass: '' });
assert.equal(stacked.ok, false, 'two bad fields refuse the calculation');
assert.equal(codes(stacked.errors), 'grade-not-numeric,mass-blank', 'both fields are reported');

// ---- Boundaries are inclusive and the mode decides the band.
assert.equal(run({ speed: '3.0' }).ok, true, 'walking starts at 3 km/h');
assert.equal(run({ speed: '8.0' }).ok, true, 'walking ends at 8 km/h');
assert.equal(run({ mode: 'run', speed: '8.0' }).ok, true, 'running starts at 8 km/h');
assert.equal(run({ mode: 'run', speed: '25.0' }).ok, true, 'running ends at 25 km/h');
assert.equal(run({ mode: 'run', speed: '25.1' }).ok, false, 'running stops at 25 km/h');
assert.equal(run({ grade: '15' }).ok, true, 'a 15% grade is inside the limit');
assert.equal(run({ mass: '25' }).ok, true, '25 kg is inside the limit');
assert.equal(run({ minutes: '600' }).ok, true, '600 minutes is inside the limit');

// ---- Determinism and the shipped example.
assert.deepEqual(run({}), run({}), 'the same session always gives the same result');
assert.equal(run({}).vo2Label, '12.8', 'the shipped example reads 12.8 ml/kg/min');
assert.equal(run({}).metsLabel, '3.7', 'the shipped example reads 3.7 METs');
assert.equal(run({}).kcalPerMinuteLabel, '4.5', 'the shipped example reads 4.5 kcal/min');
assert.equal(run({}).speedMpmLabel, '93.3', 'the shipped example runs at 93.3 m/min');

// ---- Page contract.
assert.match(html, /<title>ACSM Exercise Energy Cost Calculator — Virtual Tools<\/title>/);
assert.match(html, /<h1>ACSM Exercise Energy Cost Calculator<\/h1>/);
assert.match(html, /<select id="mode">/);
assert.match(html, /<select id="units">/);
assert.match(html, /<input id="speed"[^>]*inputmode="decimal"/);
assert.match(html, /<input id="grade"[^>]*inputmode="decimal"/);
assert.match(html, /<input id="mass"[^>]*inputmode="decimal"/);
assert.match(html, /<input id="minutes"[^>]*inputmode="decimal"/);
assert.match(html, /<button type="submit" class="primary" id="submit">Calculate<\/button>/);
assert.match(html, /<button type="button" id="reset">Reset<\/button>/);
assert.match(html, /<div class="out" id="acsm-out" aria-live="polite"/);
assert.match(html, /id="method"/);
assert.match(html, /href="\/tools\/calorie-burn\/"/, 'the page points at the table-based estimate');
assert.match(html, /href="\/tools\/grade-adjusted-pace-calculator\/"/, 'the page points at the pace tool');
assert.match(html, /speedEl\.value = core\.DEFAULT_INPUT\.speed;/, 'the box is seeded with the worked example');
assert.match(html, /<script src="\/assets\/app\.js"><\/script>/, 'the shared shell script is loaded');

console.log('acsm energy cost: 17 catalog cases and the page contract pass');
