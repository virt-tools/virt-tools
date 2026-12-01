/* Regression checks for the mired shift core, the published gel anchors, the
   colour temperature table and the catalog test cases. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'mired-shift-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* mired-shift-core:start */';
const endMarker = '/* mired-shift-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'mired shift core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|fetch\s*\(/.test(core), 'the core stays free of DOM and storage');

const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = MiredShiftCore;', sandbox);
const C = sandbox.module.exports;

const near = (actual, expected, label, eps = 1e-6) => {
  assert.ok(
    Math.abs(actual - expected) <= eps * Math.max(1, Math.abs(expected)),
    `${label}: expected ${expected}, got ${actual}`
  );
};
const plan = (input) => C.plan(input);
const mired = (kelvin) => 1000000 / kelvin;
const kelvinOf = (miredValue) => 1000000 / miredValue;

// ---- The definition: mired = 1,000,000 / kelvin, and the shift a filter needs
// is the target's mired value minus the light's. Computed here independently of
// the page's own arithmetic for the same inputs.
const daylight = plan({ light: '5600', target: '3200' });
near(daylight.lightMired, mired(5600), 'light mired');
near(daylight.targetMired, mired(3200), 'target mired');
near(daylight.shiftMired, mired(3200) - mired(5600), 'daylight to tungsten shift');
near(daylight.shiftMired, 133.928571, 'daylight to tungsten shift value');
assert.equal(daylight.direction, 'warming');
assert.equal(daylight.filterMired, null, 'no filter entered');
near(daylight.resultingK, 5600, 'no filter leaves the light alone');
near(daylight.residualMired, daylight.shiftMired, 'nothing applied leaves the full shift');
assert.equal(
  daylight.summary,
  'A warming (amber) filter of about +134 mired brings the 5600 K light down to the 3200 K white balance.'
);

const tungsten = plan({ light: '3200', target: '5600' });
near(tungsten.shiftMired, mired(5600) - mired(3200), 'tungsten to daylight shift');
assert.equal(tungsten.direction, 'cooling');
assert.equal(
  tungsten.summary,
  'A cooling (blue) filter of about -134 mired raises the 3200 K light up to the 5600 K white balance.'
);

const matched = plan({ light: '3200', target: '3200' });
near(matched.shiftMired, 0, 'matched temperatures');
assert.equal(matched.direction, 'none');
assert.equal(matched.summary, 'The light already matches the white balance: no color correction is needed.');

// ---- Published anchors. A full CTO gel is quoted at +167 mired: it takes
// 5500 K daylight to about 2900 K and 3200 K tungsten to about 2100 K. A half
// CTB at -68 mired is quoted at 3200 K to 4100 K. Tolerances cover the rounding
// in those published statements.
const ctoDaylight = plan({ light: '5500', target: '3200', filter: '167' });
assert.equal(ctoDaylight.filterMired, 167);
assert.ok(Math.abs(ctoDaylight.resultingK - 2900) / 2900 < 0.02, 'full CTO on 5500 K lands near 2900 K');
const ctoTungsten = plan({ light: '3200', target: '3200', filter: '167' });
assert.ok(Math.abs(ctoTungsten.resultingK - 2100) / 2100 < 0.02, 'full CTO on 3200 K lands near 2100 K');
const halfBlue = plan({ light: '3200', target: '5600', filter: '-68' });
assert.ok(Math.abs(halfBlue.resultingK - 4100) / 4100 < 0.005, 'half CTB on 3200 K lands near 4100 K');
near(halfBlue.resultingK, kelvinOf(mired(3200) - 68), 'half CTB arithmetic');

// Wikipedia's worked example: daylight film at 5700 K under 3200 K tungsten
// needs about -137 mired, a CTB filter.
const wikipedia = plan({ light: '3200', target: '5700' });
assert.ok(Math.abs(wikipedia.shiftMired + 137) < 0.1, '5700 K vs 3200 K is about -137 mired');

// ---- Additivity: a zero shift changes nothing, and two half filters equal the
// full filter within a mired or two.
const zero = plan({ light: '5600', target: '3200', filter: '0' });
assert.equal(zero.filterMired, 0);
near(zero.resultingK, 5600, 'zero shift');
const halves = plan({ light: '5600', target: '3200', filter: String(2 * 68) });
near(halves.resultingK, 1e6 / (mired(5600) + 136), 'two half shifts');

// ---- The table is the definition, generated rather than transcribed.
const table = plan({ light: '5600', target: '3200' }).tableRows;
assert.equal(table.length, C.TABLE_K.length);
assert.equal(table.length, 20);
assert.equal(table[0].kelvin, 1000);
near(table[0].mired, 1000, 'first table row');
assert.equal(table[table.length - 1].kelvin, 20000);
near(table[table.length - 1].mired, 50, 'last table row');

// ---- Rejections.
const rejects = (input, pattern, label) =>
  assert.throws(() => plan(input), pattern, label);
rejects({ light: '', target: '3200' }, /Light color temperature is required\./);
rejects({ light: '   ', target: '3200' }, /Light color temperature is required\./);
rejects({ light: '5600K', target: '3200' }, /Light color temperature must be a number\./);
rejects({ light: '999', target: '3200' }, /Light color temperature must be from 1000 to 40000 K\./);
rejects({ light: '5600', target: '40001' }, /White balance color temperature must be from 1000 to 40000 K\./);
rejects({ light: '5600', target: '' }, /White balance color temperature is required\./);
rejects({ light: '5600', target: '3200', filter: 'abc' }, /Filter shift must be a number of mireds\./);
rejects({ light: '5600', target: '3200', filter: '501' }, /Filter shift must be from -500 to 500 mireds\./);
rejects({ light: '5600', target: '3200', filter: '-501' }, /Filter shift must be from -500 to 500 mireds\./);
rejects({ light: '40000', target: '3200', filter: '-500' }, /would push a 40000 K light past the end of the color temperature scale\./);
assert.throws(() => C.plan(), /Light color temperature is required\./);

// ---- The page contract.
assert.match(html, /<h1>Mired Shift Calculator<\/h1>/);
assert.match(html, /id="in-light"/);
assert.match(html, /id="in-target"/);
assert.match(html, /id="in-filter"/);
assert.match(html, /<label class="f" for="in-light">Light color temperature<\/label>/);
assert.match(html, /Everything runs locally in your browser/);
assert.ok(!/https?:\/\//.test(html.replace(/<meta name="description"[^>]*>/, '')), 'no external resources on the page');

// ---- Replay every canonical catalog test case against the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog entry present');
assert.equal(record.category, 'Video');
assert.equal(record.risk, 'low');
assert.equal(record.listed, true);
assert.equal(record.sources.length, 3, 'three published sources');
assert.ok(record.method && record.method.length > 400, 'method explains the arithmetic');
assert.ok(record.description.endsWith('Runs locally in your browser.'));
assert.ok(record.testCases.length >= 20, 'catalog has the full test case set');
assert.equal(catalog.tools.length, 2632, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2371, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Video').length, 61, 'Video count');
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.throws(
      () => plan(testCase.input),
      new RegExp(testCase.expected.error.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
      testCase.name
    );
    continue;
  }
  const result = plan(testCase.input);
  for (const [key, value] of Object.entries(testCase.expected)) {
    if (key === 'tableRowCount') assert.equal(result.tableRows.length, value, testCase.name);
    else if (key === 'tableFirstKelvin') assert.equal(result.tableRows[0].kelvin, value, testCase.name);
    else if (key === 'tableFirstMired') near(result.tableRows[0].mired, value, testCase.name);
    else if (key === 'tableLastKelvin') assert.equal(result.tableRows[result.tableRows.length - 1].kelvin, value, testCase.name);
    else if (key === 'tableLastMired') near(result.tableRows[result.tableRows.length - 1].mired, value, testCase.name);
    else if (value === null) assert.equal(result[key], null, testCase.name + ' ' + key);
    else if (typeof value === 'number') near(result[key], value, testCase.name + ' ' + key);
    else assert.equal(result[key], value, testCase.name + ' ' + key);
  }
}

console.log('mired-shift-calculator: all checks passed (' + record.testCases.length + ' catalog cases)');
