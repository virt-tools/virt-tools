/* Cheese press pressure: the pressure-to-force-to-weight chain against an
   independent Decimal oracle, the lever balance, unit conversions, taring,
   validation messages, the catalog record and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'cheese-press-pressure-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* press-core:start */';
const endMarker = '/* press-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = PressCore;', sandbox);
const C = sandbox.module.exports;

const failure = (fn) => {
  try { fn(); } catch (error) { return error.message; }
  return null;
};
const close = (got, expected, label) =>
  assert.ok(Math.abs(got - expected) <= 1e-6, label + ': got ' + got + ', expected ' + expected);
const run = (input) => C.plan(input);
const base = Object.assign({}, C.DEFAULTS);
const withInput = (patch) => Object.assign({}, base, patch);

// ---- Constants and limits.
assert.equal(C.PSI_TO_PA, 6894.757293168361, 'psi to pascal');
assert.equal(C.CM_PER_IN, 2.54, 'centimetres per inch');
assert.equal(C.LB_PER_KG, 2.2046226218487757, 'pounds per kilogram');
assert.equal(C.G0, 9.80665, 'standard gravity');
assert.equal(C.LIMITS.diameterCm.join(','), '2,60');
assert.equal(C.LIMITS.pressurePsi.join(','), '0.1,50');
assert.equal(C.LIMITS.armCm.join(','), '5,200');
assert.equal(C.LIMITS.tareKg.join(','), '0,200');
assert.deepEqual(Array.from(C.PRESS_TYPES), ['lever', 'direct']);
assert.deepEqual(Array.from(C.DIAMETER_UNITS), ['cm', 'in']);
assert.deepEqual(Array.from(C.PRESSURE_UNITS), ['psi', 'kpa']);

// ---- The defaults are legal and are the page's own starting state.
const defaults = run(null);
close(defaults.diameterCm, 20, 'default diameter');
close(defaults.areaCm2, Math.PI * 100, 'default follower area');
close(defaults.forceN, 5 * 6894.757293168361 * Math.PI * 0.01, 'default force');
close(defaults.weightKg, 36.812637106, 'default hanging weight');
assert.equal(defaults.warnings.length, 0, 'the defaults trip no warning');

// ---- Pinned from an independent Decimal model of the same chain.
const pinned = [
  ['the page defaults', {}, 314.159265359, 110.437911318, 36.812637106, 3],
  ['a 15 cm mould at 10 psi, direct', { diameter: '15', pressure: '10', pressType: 'direct' }, 176.714586764, 124.242650233, 124.242650233, 1],
  ['8 inches on a 3:1 lever at 7 psi', { diameter: '8', diameterUnit: 'in', pressure: '7', armCheese: '20', armWeight: '60' }, 324.292786622, 159.600275219, 53.20009174, 3],
  ['35 kPa on a 22 cm mould, direct', { pressure: '35', pressureUnit: 'kpa', diameter: '22', pressType: 'direct' }, 380.132711084, 135.669621002, 135.669621002, 1],
  ['10 kg of the press s own force', { tare: '10' }, 314.159265359, 110.437911318, 33.479303773, 3],
  ['20 psi on 25 cm with a 4:1 lever', { diameter: '25', pressure: '20', armCheese: '20', armWeight: '80' }, 490.873852123, 690.236945737, 172.559236434, 4],
  ['a 30 cm mould at 3 psi, direct', { diameter: '30', pressure: '3', pressType: 'direct' }, 706.858347058, 149.091180279, 149.091180279, 1],
];
for (const [label, patch, area, kgf, kg, ma] of pinned) {
  const result = run(withInput(patch));
  close(result.areaCm2, area, label + ' area');
  close(result.forceKgf, kgf, label + ' force in kgf');
  close(result.weightKg, kg, label + ' hanging weight');
  close(result.mechAdvantage, ma, label + ' lever advantage');
}

// ---- The pressure chain, recomputed from its parts.
const sample = run(withInput({ diameter: '23', pressure: '12', armCheese: '30', armWeight: '90', tare: '4' }));
const areaM2 = Math.PI * (0.23 / 2) * (0.23 / 2);
close(sample.areaCm2, areaM2 * 10000, 'circle area from the radius');
close(sample.forceN, 12 * 6894.757293168361 * areaM2, 'force is pressure times area');
close(sample.forceKgf, sample.forceN / 9.80665, 'kilogram-force');
close(sample.forceLbf, sample.forceKgf * 2.2046226218487757, 'pounds-force');
close(sample.pressureKpa, 12 * 6.894757293168361, 'psi to kPa');
close(sample.areaIn2, sample.areaCm2 / (2.54 * 2.54), 'square inches');
close(sample.weightKg, (sample.forceKgf - 4) * 30 / 90, 'lever weight after the tare');
close(sample.weightLb, sample.weightKg * 2.2046226218487757, 'pounds of hanging weight');

// ---- The lever balance: C x D1 = W x D2 round-trips through the hanging weight.
for (const [d1, d2] of [[10, 40], [25, 75], [50, 50], [30, 90], [200, 5]]) {
  const result = run(withInput({ armCheese: String(d1), armWeight: String(d2) }));
  close(result.weightKg * d2, result.forceToAddKg * d1, 'moments balance about the pivot at ' + d1 + '/' + d2);
}

// ---- Units round-trip: the same physical setup is the same plan.
const inCm = run(withInput({ diameter: '20' }));
const inIn = run(withInput({ diameter: '7.874015748', diameterUnit: 'in' }));
close(inIn.diameterCm, 20, '20 cm is 7.874 in');
close(inIn.weightKg, inCm.weightKg, 'a diameter in inches gives the same weight');
const psiPlan = run(withInput({ pressure: '10', pressureUnit: 'psi' }));
const kpaPlan = run(withInput({ pressure: String(10 * 6.894757293168361), pressureUnit: 'kpa' }));
close(kpaPlan.pressurePsi, 10, 'kPa converts back to psi');
close(kpaPlan.weightKg, psiPlan.weightKg, 'the same pressure in kPa gives the same weight');

// ---- Directions the model must obey.
assert.ok(run(withInput({ diameter: '30' })).forceKgf > defaults.forceKgf, 'a wider mould carries more force');
assert.ok(run(withInput({ pressure: '8' })).weightKg > defaults.weightKg, 'more pressure needs more weight');
assert.ok(run(withInput({ armWeight: '150' })).weightKg < defaults.weightKg, 'a longer weight arm needs less weight');
assert.ok(run(withInput({ armCheese: '50' })).weightKg > defaults.weightKg, 'a longer follower arm needs more weight');
assert.ok(run(withInput({ tare: '6' })).weightKg < defaults.weightKg, 'the press s own force reduces the hanging weight');
assert.ok(run(withInput({ pressType: 'direct' })).weightKg > defaults.weightKg, 'a direct press needs the whole force');

// ---- Boundaries the model still accepts.
const atFloor = run(withInput({ diameter: '2', pressure: '0.1', pressType: 'direct' }));
close(atFloor.areaCm2, Math.PI, 'the 2 cm floor has an area of one pi cm squared');
const atCeiling = run(withInput({ diameter: '60', pressure: '50', pressType: 'direct' }));
close(atCeiling.pressurePsi, 50, 'the 50 psi ceiling');
assert.ok(atCeiling.warnings.length === 1 && /30 psi/.test(atCeiling.warnings[0]), 'the 50 psi ceiling warns');
const longLever = run(withInput({ armCheese: '5', armWeight: '200' }));
close(longLever.mechAdvantage, 40, 'the 40:1 lever');
const shortLever = run(withInput({ armCheese: '20', armWeight: '10' }));
close(shortLever.mechAdvantage, 0.5, 'the 0.5:1 lever');
assert.ok(shortLever.weightKg > shortLever.forceToAddKg, 'a below-one lever needs more weight than direct');
assert.ok(/closer to the pivot than the follower/.test(shortLever.warnings.join(' ')), 'the below-one lever warns');
const covered = run(withInput({ tare: '150' }));
assert.equal(covered.weightKg, 0, 'a press that already exceeds the target hangs nothing');
assert.equal(covered.forceToAddKg, 0, 'nothing left to add');
assert.ok(/hang no extra weight/.test(covered.warnings.join(' ')), 'the covered case warns');
const nearly = run(withInput({ tare: '110' }));
close(nearly.weightKg, 0.145970439, 'a nearly covered press still needs its remainder');
assert.equal(nearly.warnings.length, 0, 'a nearly covered press is not a warning');
assert.equal(run(withInput({ pressType: 'direct', armCheese: '4', armWeight: '1' })).warnings.length, 0,
  'the arms are ignored when the weight sits on the follower');

// ---- Commas are accepted as decimal separators, as on the other pages.
close(run(withInput({ diameter: '22,5' })).areaCm2, run(withInput({ diameter: '22.5' })).areaCm2, 'comma decimal');
assert.equal(run(withInput({ tare: '' })).tareKg, 0, 'a blank press force means nothing measured');
assert.equal(run(withInput({ tare: '0' })).weightKg, defaults.weightKg, 'a zero press force changes nothing');

// ---- Validation messages, exactly as the page shows them.
assert.equal(failure(() => run(withInput({ diameter: '' }))), 'Enter the mould diameter.');
assert.equal(failure(() => run(withInput({ diameter: 'wide' }))), 'Mould diameter must be a number.');
assert.equal(failure(() => run(withInput({ diameter: '1' }))), 'Enter a mould diameter from 2 to 60 cm (0.8 to 24 in).');
assert.equal(failure(() => run(withInput({ diameter: '61' }))), 'Enter a mould diameter from 2 to 60 cm (0.8 to 24 in).');
assert.equal(failure(() => run(withInput({ diameter: '0.5', diameterUnit: 'in' }))), 'Enter a mould diameter from 2 to 60 cm (0.8 to 24 in).');
assert.equal(failure(() => run(withInput({ pressure: '' }))), 'Enter the target pressure.');
assert.equal(failure(() => run(withInput({ pressure: '0' }))), 'Enter a target pressure from 0.1 to 50 psi (0.7 to 345 kPa).');
assert.equal(failure(() => run(withInput({ pressure: '60' }))), 'Enter a target pressure from 0.1 to 50 psi (0.7 to 345 kPa).');
assert.equal(failure(() => run(withInput({ pressure: 'high' }))), 'Target pressure must be a number.');
assert.equal(failure(() => run(withInput({ pressType: 'screw' }))), 'Choose the press type from the list.');
assert.equal(failure(() => run(withInput({ armCheese: '' }))), 'Enter the pivot-to-follower arm.');
assert.equal(failure(() => run(withInput({ armCheese: '4' }))), 'Enter an arm from 5 to 200 cm.');
assert.equal(failure(() => run(withInput({ armWeight: '201' }))), 'Enter an arm from 5 to 200 cm.');
assert.equal(failure(() => run(withInput({ armWeight: '' }))), 'Enter the pivot-to-weight arm.');
assert.equal(failure(() => run(withInput({ tare: '300' }))), "Enter the press's own force from 0 to 200 kg.");
assert.equal(failure(() => run(withInput({ tare: 'lots' }))), "Press's own force must be a number.");
assert.equal(failure(() => run(withInput({ diameterUnit: 'ft' }))), 'Choose the diameter unit from the list.');
assert.equal(failure(() => run(withInput({ pressureUnit: 'bar' }))), 'Choose the pressure unit from the list.');

// ---- Catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(record.name, 'Cheese Press Pressure Calculator');
assert.equal(record.category, 'Food');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.deepEqual(record.tags, ['food', 'cheese', 'cheesemaking', 'cheese-press', 'pressing', 'psi', 'lever', 'estimation-calculation']);
assert.ok(record.aliases.includes('Cheese Press PSI Calculator'), 'the psi alias is present');
assert.ok(record.aliases.includes('Dutch Press Weight Calculator'), 'the lever alias is present');
assert.equal(record.sources.length, 1, 'one source');
assert.ok(record.sources[0].url.startsWith('https://cheesemaking.com/'), 'cites the Dutch press article');
assert.ok(record.method.includes('C \u00d7 D1 = W \u00d7 D2'), 'method states the lever balance');
assert.ok(record.method.includes('6894.757293168361'), 'method states the psi conversion');
assert.ok(record.method.includes('9.80665'), 'method states standard gravity');
assert.ok(record.description.length > 80 && record.description.endsWith('browser.'),
  'the description says the page runs locally');
assert.equal(record.testCases.length, 34, 'the catalog carries every case');
assert.equal(record.testCases.filter((item) => item.kind === 'golden').length, 8, 'eight golden cases');
assert.equal(record.testCases.filter((item) => item.kind === 'boundary').length, 8, 'eight boundary cases');
assert.equal(record.testCases.filter((item) => item.kind === 'validation').length, 18, 'eighteen validation cases');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug is unique');
assert.equal(catalog.tools.filter((tool) => tool.name === record.name).length, 1, 'the name is unique');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Food').length, 70, 'Food count');
assert.equal(catalog.tools.length, 2828, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2567, 'public tools');

// ---- Replay every case stored in the record.
for (const item of record.testCases) {
  if (item.kind === 'validation') {
    assert.equal(failure(() => run(item.input)), item.expected.error, 'replay ' + item.name);
    continue;
  }
  const got = run(item.input);
  for (const field of ['areaCm2', 'areaIn2', 'pressurePsi', 'pressureKpa', 'forceN', 'forceKgf',
    'forceLbf', 'mechAdvantage', 'forceToAddKg', 'weightKg', 'weightLb']) {
    if (item.expected[field] !== undefined) close(got[field], item.expected[field], 'replay ' + item.name + ' ' + field);
  }
}

// ---- Page contract.
assert.ok(html.includes('<div id="site-header"></div>'), 'the shared header mount is present');
assert.ok(html.includes('/assets/app.js'), 'the shared shell script is loaded');
assert.ok(html.includes('/assets/style.css'), 'the shared stylesheet is loaded');
assert.ok(!/https?:\/\//.test(html), 'the page makes no third-party request');
assert.ok(!html.includes('\u0000'), 'no NUL bytes');
assert.ok(!/\bfetch\(|XMLHttpRequest|\beval\(/.test(html), 'no network or eval');
assert.ok(html.includes('<h1>Cheese Press Pressure Calculator</h1>'), 'the page heading');
assert.ok(html.includes('C &times; D1 = W &times; D2'), 'the note states the lever balance');
assert.ok(html.includes('Nothing is uploaded'), 'the note stays local');
const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'ids are unique');
for (const control of ['diameter', 'pressure', 'press-type', 'arm-cheese', 'arm-weight', 'tare']) {
  assert.ok(new RegExp('<label\\b[^>]*\\bfor="' + control + '"').test(html), 'label for ' + control);
}
for (const control of ['diameter', 'diameter-unit', 'pressure', 'pressure-unit', 'press-type',
  'arm-cheese', 'arm-weight', 'tare']) {
  assert.ok(ids.includes(control), 'control id ' + control);
}
assert.ok(/<select id="diameter-unit" aria-label="Diameter unit">/.test(html), 'the diameter unit select is named');
assert.ok(/<select id="pressure-unit" aria-label="Pressure unit">/.test(html), 'the pressure unit select is named');
for (const id of ['press-form', 'err', 'out', 'facts', 'warnings', 'arm-cheese-field', 'arm-weight-field']) {
  assert.ok(ids.includes(id), 'element id ' + id);
}
for (const selected of ['value="cm" selected', 'value="psi" selected', 'value="lever" selected',
  'id="diameter" type="text" inputmode="decimal" autocomplete="off" value="20"']) {
  assert.ok(html.includes(selected), 'the page starts from its defaults: ' + selected);
}
assert.ok(html.includes('aria-live="polite"'), 'the result is announced');
assert.ok(html.includes('inputmode="decimal"'), 'numeric keyboards on phones');
assert.ok(!/<script[^>]+src="https?:/.test(html), 'no external script');

console.log('cheese press pressure calculator: all checks passed');
