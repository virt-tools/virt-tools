/* Regression checks for the Fire Hydrant Flow Test Calculator: the input
   grammar, the pitot discharge and 20 psi projection, the class boundaries,
   every catalog case and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'fire-hydrant-flow-test-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* hydrant-flow-core:start */';
const endMarker = '/* hydrant-flow-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = HydrantFlowCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Fire Hydrant Flow Test Calculator');
assert.equal(record.category, 'Safety & Emergency');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
for (const tag of ['safety', 'firefighting', 'hydrant', 'flow-test', 'fire-flow', 'water-supply', 'nfpa-291']) {
  assert.ok(record.tags.includes(tag), `tag ${tag}`);
}
assert.ok(record.aliases.length >= 8, 'aliases cover the search spellings');
assert.ok(record.method.length > 1200, 'method records the rules and the limits');
assert.equal(record.sources.length, 2, 'both published sources ship');
assert.match(record.sources[0].url, /^https:\/\/temeculaca\.gov\//, 'the worked-example source');
assert.match(record.sources[0].title, /29\.84/, 'the first source names the constant it supplies');
assert.match(record.sources[1].url, /^https:\/\/open-exam-prep\.com\//, 'the coefficient source');
assert.match(record.sources[1].title, /0\.90\/0\.80\/0\.70/, 'the second source names the coefficients');

assert.equal(catalog.tools.length, 3025, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2763, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Safety & Emergency').length, 61, 'Safety count');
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
  diameter: '2.5', coefficient: '0.9', pitot: '23', staticPressure: '98', residualPressure: '86',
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
  assert.equal(result.flowLabel, expected.flow, `${label}: discharge`);
  assert.equal(result.flow20Label, expected.flow20, `${label}: flow at 20 psi`);
  assert.equal(result.dropLabel, expected.drop, `${label}: pressure drop`);
  assert.equal(result.hydrantClass, expected.hydrantClass, `${label}: class`);
  assert.equal(codes(result.notes), expected.notes, `${label}: note codes`);
}
assert.deepEqual(kinds, { golden: 5, boundary: 4, validation: 8 }, 'case mix');
assert.equal(record.testCases.length, 17, 'every authored case ships');

// ---- The input grammar.
assert.equal(C.parseNumber('diameter', '2,5', 'Outlet diameter').value, 2.5, 'a decimal comma is accepted');
assert.equal(C.parseNumber('diameter', ' 2.5 ', 'Outlet diameter').value, 2.5, 'surrounding spaces are trimmed');
assert.equal(C.parseNumber('pitot', '+9', 'Pitot pressure').value, 9, 'a leading plus is accepted');
assert.equal(C.parseNumber('pitot', '.5', 'Pitot pressure').value, 0.5, 'a bare leading decimal point is accepted');
assert.equal(C.parseNumber('pitot', 7, 'Pitot pressure').value, 7, 'a number from a sweep is accepted');
assert.equal(C.parseNumber('pitot', '2e1', 'Pitot pressure').error.code, 'pitot-not-numeric', 'exponent notation is refused');
assert.equal(C.parseNumber('pitot', '23 psi', 'Pitot pressure').error.code, 'pitot-not-numeric', 'units in the box are refused');
assert.equal(C.parseNumber('residualPressure', '', 'Residual pressure').error.code, 'residualPressure-blank', 'an empty box is refused');
assert.match(C.parseNumber('staticPressure', 'high', 'Static pressure').error.message, /^Static pressure must be a plain number/, 'the label is used');
assert.equal(C.parseCoefficient('0.9').value, 0.9, 'the common coefficient is accepted');
assert.equal(C.parseCoefficient(0.95).value, 0.95, 'the flow-tube coefficient is accepted');
assert.equal(C.parseCoefficient('0.80').value, 0.8, 'a trailing zero does not change the value');
assert.equal(C.parseCoefficient('0.85').error.code, 'coefficient-unknown', 'a coefficient off the list is refused');

// ---- The arithmetic, straight from the published method.
const def = run({});
const rawFlow = C.PITOT_CONSTANT * 0.9 * 2.5 * 2.5 * Math.sqrt(23);
assert.ok(Math.abs(def.flow - rawFlow) < 1e-9, 'the pitot equation');
const rawFlow20 = rawFlow * Math.pow((98 - 20) / (98 - 86), C.HAZEN_EXPONENT);
assert.ok(Math.abs(def.flow20 - rawFlow20) < 1e-9, 'the projection to 20 psi');
assert.ok(Math.abs(def.dropPercent - 12 / 98 * 100) < 1e-9, 'the drop is static minus residual over static');
assert.ok(Math.abs(C.PITOT_CONSTANT - 29.84) < 1e-12, 'the 2022 pitot constant');
assert.ok(Math.abs(C.HAZEN_EXPONENT - 1 / 1.852) < 1e-3, 'the exponent is the Hazen-Williams flow exponent');
assert.equal(C.TARGET_RESIDUAL, 20, 'the marking pressure');
assert.ok(Math.abs(C.LITRES_PER_GALLON - 3.785411784) < 1e-12, 'the litre per gallon constant');
assert.equal(def.flowLabel, '805', 'the worked example discharges 805 gpm');
assert.equal(def.flow20Label, '2,212', 'and rates 2,212 gpm at 20 psi');
assert.equal(def.litresLabel, '3,047', 'the discharge in litres per minute');
assert.equal(def.litres20Label, '8,373', 'the projected flow in litres per minute');
assert.equal(def.dropLabel, '12.2', 'the pressure drop as a percentage');
assert.equal(def.hydrantClass, 'AA', 'the worked example is Class AA');
assert.equal(def.classColor, 'Light blue', 'Class AA is light blue');
assert.equal(def.summary, 'c 0.90, 2.50 in outlet, pitot 23.0 psi, static 98.0 psi, residual 86.0 psi.',
  'the summary spells out the readings');

// ---- Doubling the pitot pressure raises the discharge by root two, not by two.
const doubled = run({ pitot: '92' });
assert.ok(Math.abs(doubled.flow / def.flow - 2) < 1e-12, 'four times the pitot pressure doubles the flow');
assert.ok(Math.abs(doubled.flow20 - def.flow20 * 2) < 1e-9, 'and doubles the projected flow');

// ---- The class boundaries sit at 1,500, 1,000 and 500 gpm.
assert.equal(C.classify(1500).code, 'AA', '1,500 gpm is Class AA');
assert.equal(C.classify(1499.99).code, 'A', 'just below 1,500 is Class A');
assert.equal(C.classify(1000).code, 'A', '1,000 gpm is Class A');
assert.equal(C.classify(999.99).code, 'B', 'just below 1,000 is Class B');
assert.equal(C.classify(500).code, 'B', '500 gpm is Class B');
assert.equal(C.classify(499.99).code, 'C', 'just below 500 is Class C');
assert.deepEqual([C.classify(1600).color, C.classify(1100).color, C.classify(700).color, C.classify(200).color],
  ['Light blue', 'Green', 'Orange', 'Red'], 'the marking colours follow the class');

// ---- Rounding is half up and whole gallons are grouped.
assert.equal(C.roundTo(2211.5, 0), 2212, 'a half rounds up');
assert.equal(C.fixed(805, 0), '805', 'a whole number keeps no decimals');
assert.equal(C.group('805'), '805', 'four-digit figures stay ungrouped');
assert.equal(C.group('2212'), '2,212', 'a thousands separator is added');
assert.equal(C.group('146360'), '146,360', 'and every three digits after that');
assert.equal(run({}).flowLabel, '805', 'the shipped example reads 805 gpm');

// ---- Warnings sit on the right side of their thresholds.
assert.equal(codes(run({ pitot: '10' }).notes), '', 'a pitot of exactly 10 psi is not flagged');
assert.equal(codes(run({ pitot: '9.9' }).notes), 'low-pitot', 'a pitot under 10 psi is flagged');
assert.match(run({ pitot: '5' }).notes[0].message, /approximate/, 'the low-pitot note says so');
assert.equal(codes(run({ staticPressure: '120', residualPressure: '107.9' }).notes), '',
  'a drop above 10% is not flagged');
assert.equal(codes(run({ staticPressure: '120', residualPressure: '108.1' }).notes), 'small-drop',
  'a drop under 10% is flagged');
assert.match(run({ staticPressure: '120', residualPressure: '117' }).notes[0].message, /indicative only/,
  'the small-drop note says the figure is indicative');

// ---- Refusals name the failing field and stack when several fail.
const stacked = run({ diameter: '', pitot: 'x' });
assert.equal(stacked.ok, false, 'two bad fields refuse the calculation');
assert.equal(codes(stacked.errors), 'diameter-blank,pitot-not-numeric', 'both fields are reported');
assert.equal(run({ diameter: '13' }).errors[0].code, 'diameter-out-of-range', 'a wide outlet is refused');
assert.equal(run({ pitot: '201' }).errors[0].code, 'pitot-out-of-range', 'a high pitot is refused');
assert.equal(run({ staticPressure: '21', residualPressure: '20.9' }).ok, true, 'a small drop is accepted');
assert.equal(run({ staticPressure: '20', residualPressure: '15' }).errors[0].code, 'static-not-above-target',
  'a static of 20 psi cannot be projected to 20 psi');
assert.equal(run({ staticPressure: '0', residualPressure: '0' }).errors[0].code, 'static-out-of-range',
  'a zero static is refused');
assert.equal(run({ residualPressure: '0' }).errors[0].code, 'residual-not-positive',
  'a zero residual is refused');
assert.equal(run({ residualPressure: '120' }).errors[0].code, 'residual-not-below-static',
  'a residual above static is refused');
assert.equal(run({ coefficient: '0.85' }).errors[0].code, 'coefficient-unknown',
  'a coefficient off the list is refused');

// ---- Boundaries are inclusive and the defaults are legal.
assert.equal(run({ diameter: '1' }).ok, true, '1 in is inside the limit');
assert.equal(run({ diameter: '12', coefficient: '0.95', pitot: '200', staticPressure: '300', residualPressure: '250' }).ok,
  true, 'the ceilings are inclusive');
assert.equal(run(C.DEFAULT_INPUT).ok, true, 'the page defaults compute');
assert.equal(run(C.DEFAULT_INPUT).flow20Label, '2,212', 'and print the worked example');
assert.deepEqual(run({}), run({}), 'the same readings always give the same result');

// ---- Page contract.
assert.match(html, /<title>Fire Hydrant Flow Test Calculator — Virtual Tools<\/title>/);
assert.match(html, /<h1>Fire Hydrant Flow Test Calculator<\/h1>/);
assert.match(html, /<input id="diameter"[^>]*inputmode="decimal"[^>]*value="2.5"/);
assert.match(html, /<select id="coefficient">/);
assert.match(html, /<option value="0.9" selected>/);
assert.match(html, /<input id="pitot"[^>]*inputmode="decimal"/);
assert.match(html, /<input id="static-pressure"[^>]*inputmode="decimal"/);
assert.match(html, /<input id="residual-pressure"[^>]*inputmode="decimal"/);
assert.match(html, /<button type="submit" class="primary" id="submit">Calculate<\/button>/);
assert.match(html, /<button type="button" id="reset">Reset<\/button>/);
assert.match(html, /<div class="out" id="hydrant-out" aria-live="polite"/);
assert.match(html, /id="method"/);
assert.match(html, /href="\/tools\/fire-pump-calculator\/"/, 'the page points at the pump tool');
assert.match(html, /diameterEl\.value = core\.DEFAULT_INPUT\.diameter;/, 'the boxes are seeded with the example');
assert.match(html, /<script src="\/assets\/app\.js"><\/script>/, 'the shared shell script is loaded');
assert.ok(!/All tools/.test(html), 'the shell owns the back link');

console.log('fire hydrant flow test: 17 catalog cases and the page contract pass');
