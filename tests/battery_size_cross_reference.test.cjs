/* Battery size cross-reference: the IEC 60086 system letters and voltages, the
   retained size codes, the dimension codes, modifiers and parallel suffixes,
   the published size table, the reverse measurement lookup, refusals, the
   catalog record and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'battery-size-cross-reference';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* battery-size-core:start */';
const endMarker = '/* battery-size-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = BatterySizeCore;', sandbox);
const C = sandbox.module.exports;

const failure = (fn) => {
  try { fn(); } catch (error) { return error.message; }
  return null;
};
const run = (input) => C.calculate(input);
const decode = (designation) => run({ direction: 'designation', designation });
const measured = (diameter, height, tolerance) => run({ direction: 'measure', diameter, height, tolerance });

// ---- Every published type decodes from each of its designations.
const TYPES = [
  ['AAAA', '8.3 × 42.5 mm', '1.5 V'],
  ['AAA', '10.5 × 44.5 mm', '1.5 V'],
  ['AA', '14.5 × 50.5 mm', '1.5 V'],
  ['C', '26.2 × 50.0 mm', '1.5 V'],
  ['D', '34.2 × 61.5 mm', '1.5 V'],
  ['N', '12.0 × 30.2 mm', '1.5 V'],
  ['9V (PP3)', '26.5 × 17.5 × 48.5 mm', '9 V'],
  ['4.5 V lantern (3LR12)', '62 × 22 × 67 mm', '4.5 V'],
  ['CR123A', '17.0 × 34.5 mm', '3 V'],
  ['CR2', '15.6 × 27.0 mm', '3 V'],
  ['A23', '10.3 × 28.5 mm', '12 V'],
  ['A27', '8.0 × 28.2 mm', '12 V'],
  ['4LR44 / PX28A', '13.0 × 25.2 mm', '6 V (alkaline) or 6.2 V (silver oxide)'],
  ['CR2032', '20.0 × 3.2 mm', '3 V'],
  ['CR2025', '20.0 × 2.5 mm', '3 V'],
  ['CR2016', '20.0 × 1.6 mm', '3 V'],
  ['CR2450', '24.5 × 5.0 mm', '3 V'],
  ['CR2477', '24.5 × 7.7 mm', '3 V'],
  ['CR1632', '16.0 × 3.2 mm', '3 V'],
  ['CR1220', '12.5 × 2.0 mm', '3 V'],
  ['LR44 / SR44', '11.6 × 5.4 mm', '1.5 V (alkaline) or 1.55 V (silver oxide)'],
  ['LR41 / SR41', '7.9 × 3.6 mm', '1.5 V (alkaline) or 1.55 V (silver oxide)'],
  ['LR43 / SR43', '11.6 × 4.2 mm', '1.5 V (alkaline) or 1.55 V (silver oxide)'],
  ['LR54 / SR54', '11.6 × 3.1 mm', '1.5 V (alkaline) or 1.55 V (silver oxide)'],
  ['LR626 / SR626', '6.8 × 2.6 mm', '1.5 V (alkaline) or 1.55 V (silver oxide)'],
  ['LR621 / SR621', '6.8 × 2.1 mm', '1.5 V (alkaline) or 1.55 V (silver oxide)'],
  ['LR726 / SR726', '7.9 × 2.6 mm', '1.5 V (alkaline) or 1.55 V (silver oxide)'],
  ['LR721 / SR721', '7.9 × 2.1 mm', '1.5 V (alkaline) or 1.55 V (silver oxide)']
];
const table = C.list();
assert.equal(table.length, TYPES.length, 'published types');
TYPES.forEach(([name, size, volts], index) => {
  assert.equal(table[index].name, name, 'type order ' + name);
  assert.equal(table[index].size, size, 'published size ' + name);
  assert.equal(table[index].volts, volts, 'published voltage ' + name);
});

// Every IEC designation in the table resolves to the same row, and no code throws.
const catalogTypes = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8')).tools;
const rows = table.map((row, index) => ({ ...row, name: TYPES[index][0] }));
const seenCodes = new Set();
core.match(/iec: \[([^\]]+)\]/g).forEach((match) => {
  match.slice(6, -1).split(',').map((code) => code.trim().replace(/"/g, '')).forEach((code) => {
    if (code) seenCodes.add(code);
  });
});
assert.ok(seenCodes.size > 60, 'the table names more than sixty designations');
seenCodes.forEach((code) => {
  const result = decode(code);
  assert.ok(result.headline.indexOf(result.commonName) > -1 || result.headline === code, 'decoded ' + code);
  assert.ok(result.sizeText.length > 0, 'size for ' + code);
});
assert.ok(rows.length === 28, 'twenty-eight published types');

// ---- The electrochemical systems and their per-cell voltages.
const SYSTEMS = [
  ['LR6', '1.5 V', 'Alkaline, zinc–manganese dioxide', '1'],
  ['CR2032', '3 V', 'Lithium–manganese dioxide', '1'],
  ['SR44', '1.55 V', 'Silver oxide', '1'],
  ['FR03', '1.5 V', 'Lithium–iron disulfide', '1'],
  ['ER14250', '3.6 V', 'Lithium–thionyl chloride', '1'],
  ['BR2032', '3 V', 'Lithium–carbon monofluoride', '1'],
  ['HR03', '1.2 V', 'Nickel–metal hydride', '1'],
  ['KR6', '1.2 V', 'Nickel–cadmium', '1'],
  ['ZR14', '1.5 V', 'Zinc–nickel oxyhydroxide', '1']
];
SYSTEMS.forEach(([code, volts, system, cells]) => {
  const result = decode(code);
  assert.equal(result.voltage, volts, 'system voltage ' + code);
  assert.equal(result.system, system, 'system name ' + code);
  assert.equal(result.cells, cells, 'cell count ' + code);
});
const mercury = decode('MR14');
assert.equal(mercury.voltage, '1.35 V', 'mercury system voltage');
assert.ok(mercury.warnings.some((warning) => warning.indexOf('withdrawn from the current standard') > -1), 'withdrawn warning');
assert.equal(failure(() => decode('PR70')), 'The retained size code 70 is not one of the codes this page decodes (R1, R03, R6, R14 and R20).');

// ---- Cells in series multiply the voltage.
assert.equal(decode('6LR61').voltage, '9 V');
assert.equal(decode('6LR61').perCellVoltage, '1.5 V');
assert.equal(decode('6LR61').cells, '6');
assert.equal(decode('3LR12').voltage, '4.5 V');
assert.equal(decode('8LR932').voltage, '12 V');
assert.equal(decode('8LR932').cells, '8');
assert.equal(decode('4LR44').voltage, '6 V');
assert.equal(decode('2CR2032').voltage, '6 V');
const parallel = decode('2CR2032-2');
assert.equal(parallel.voltage, '6 V', 'parallel strings keep the voltage');
assert.equal(parallel.parallel, '2');
assert.ok(parallel.warnings.some((warning) => warning.indexOf('2 parallel strings') > -1), 'parallel warning');

// ---- The retained size codes.
const RETAINED = [
  ['R1', 'N', '12.0 × 30.2 mm'],
  ['R03', 'AAA', '10.5 × 44.5 mm'],
  ['R6', 'AA', '14.5 × 50.5 mm'],
  ['R14', 'C', '26.2 × 50.0 mm'],
  ['R20', 'D', '34.2 × 61.5 mm'],
  ['LR20', 'D', '34.2 × 61.5 mm'],
  ['LR1', 'N', '12.0 × 30.2 mm']
];
RETAINED.forEach(([code, name, size]) => {
  const result = decode(code);
  assert.equal(result.sizeText, size, 'retained size ' + code);
  assert.equal(result.commonName, name, 'retained name ' + code);
  assert.match(result.sizeBasis, /^retained code /, 'retained basis ' + code);
});

// ---- The dimension codes carry the diameter and the height in tenths.
const DIMENSIONS = [
  ['CR2032', '20.0', '3.2'],
  ['CR2025', '20.0', '2.5'],
  ['CR2450', '24.5', '5.0'],
  ['CR2430', '24.5', '3.0'],
  ['CR2477', '24.5', '7.7'],
  ['CR1632', '16.0', '3.2'],
  ['CR1220', '12.5', '2.0'],
  ['CR17345', '17.0', '34.5'],
  ['CR11108', '11.6', '10.8']
];
DIMENSIONS.forEach(([code, diameter, height]) => {
  const result = decode(code);
  assert.equal(result.diameterMm, diameter, 'diameter ' + code);
  assert.equal(result.heightMm, height, 'height ' + code);
  assert.equal(result.sizeText, diameter + ' × ' + height + ' mm', 'size text ' + code);
});
assert.match(decode('CR2430').sizeBasis, /maximum diameter of 24\.5 mm/, 'maximum diameter basis');
assert.match(decode('CR17345').sizeBasis, /truncated diameter/, 'truncated diameter basis');
assert.equal(decode('LR8D425').diameterMm, '8.3', 'modifier adds 0.3 mm');
assert.equal(decode('LR8D425').heightMm, '42.5', 'modifier height');
assert.match(decode('LR8D425').sizeBasis, /modifier D adds 0\.3 mm/, 'modifier basis');
assert.equal(decode('SR1116SW').sizeText, '11.6 × 1.6 mm', 'trailing variant letters');

// ---- Cross-references: ANSI codes, trade names and equivalents.
assert.equal(decode('CR2032').ansi, '5004LC');
assert.equal(decode('AA').ansi, '15A (alkaline), 15D (carbon–zinc)');
assert.equal(decode('LR6').commonName, 'AA');
assert.equal(decode('CR2032').equivalents.length, 0, 'no equivalents for a single-code type');
assert.equal(decode('LR44').equivalents.join(', '), 'SR44, LR1154, SR1154', 'LR44 equivalents');
assert.equal(decode('AG13').headline, 'LR44 / SR44');
assert.equal(decode('AG13').matchedFrom, 'AG13');
assert.equal(decode('357').headline, 'LR44 / SR44');
assert.equal(decode('PX28A').headline, '4LR44 / PX28A');
assert.equal(decode('PP3').headline, '9V (PP3)');
assert.equal(decode('PP3').voltage, '9 V');
assert.equal(decode('mn1500').headline, 'AA', 'case does not matter');
assert.equal(decode(' cr 2032 ').headline, 'CR2032 · CR2032', 'spaces do not matter');
assert.equal(decode('9 V').voltage, '9 V', 'spaces inside the code do not matter');
assert.ok(decode('LR44').warnings.some((warning) => warning.indexOf('more than one chemistry') > -1), 'chemistry warning');
assert.equal(decode('LR44').volts, undefined);

// ---- The reverse direction.
let result = measured('11.6', '5.4', '0.8');
assert.equal(result.summary, '1 type fits within 0.8 mm');
assert.equal(result.matches.length, 1);
assert.equal(result.matches[0].name, 'LR44 / SR44');
assert.equal(result.matches[0].delta, 'exact');
assert.equal(result.warnings.length, 0);

result = measured('14.5', '50.5', '');
assert.equal(result.matches[0].name, 'AA', 'empty allowance falls back to 0.8 mm');
assert.equal(result.matches[0].delta, 'exact');

result = measured('20.4', '3.2', '0.8');
assert.equal(result.summary, '2 types fit within 0.8 mm');
assert.equal(result.matches[0].name, 'CR2032');
assert.equal(result.matches[0].delta, '±0.4 mm');
assert.equal(result.matches[1].name, 'CR2025');

result = measured('10', '10', '0.5');
assert.equal(result.summary, 'No type within 0.5 mm');
assert.equal(result.matches.length, 3);
assert.ok(result.warnings[0].indexOf('No listed type matches both measurements within 0.5 mm') === 0, 'no-match warning');
assert.equal(result.matches[0].name, 'LR44 / SR44');
assert.equal(result.matches[0].delta, '±4.6 mm');

result = measured('26.5', '48.5', '1.5');
assert.ok(!result.matches.some((match) => match.name === '9V (PP3)'), 'rectangular packs are not matched');

// ---- Refusals.
assert.equal(failure(() => decode('')), 'Enter a battery designation or a common name.');
assert.equal(failure(() => decode('   ')), 'Enter a battery designation or a common name.');
assert.equal(failure(() => decode('LR')),
  'Add the size code: a designation such as LR6 or CR2032 needs digits after the shape letter.');
assert.equal(failure(() => decode('XYZ123')),
  'That is not an IEC 60086 designation or a known common name. A designation runs an optional cell count, an optional chemistry letter, a shape letter (R, P, F or S) and a size code, such as LR6 or CR2032.');
assert.equal(failure(() => decode('9Q6')),
  'That is not an IEC 60086 designation or a known common name. A designation runs an optional cell count, an optional chemistry letter, a shape letter (R, P, F or S) and a size code, such as LR6 or CR2032.');
assert.equal(failure(() => decode('CR927')),
  'A three-digit size code is not decoded here: the page decodes two-digit retained codes and four- or five-digit dimension codes, such as 2032 or 17345.');
assert.equal(failure(() => decode('CR123456')),
  'This page decodes four- or five-digit dimension codes, such as 2032 or 17345.');
assert.equal(failure(() => decode('R25')),
  'The retained size code 25 is not one of the codes this page decodes (R1, R03, R6, R14 and R20).');
assert.equal(failure(() => decode('4LR25-2')),
  'The retained size code 25 is not one of the codes this page decodes (R1, R03, R6, R14 and R20).');
assert.equal(failure(() => decode('0LR6')),
  'A battery has at least one cell, so the leading count cannot be zero.');
assert.equal(failure(() => measured('', '5.4', '0.8')), 'Enter the diameter.');
assert.equal(failure(() => measured('11.6', '', '0.8')), 'Enter the height.');
assert.equal(failure(() => measured('abc', '5.4', '0.8')), 'Enter the diameter as a number, such as 11.6.');
assert.equal(failure(() => measured('0', '5.4', '0.8')), 'The measured diameter must be greater than zero.');
assert.equal(failure(() => measured('11.6', '0', '0.8')), 'The measured height must be greater than zero.');
assert.equal(failure(() => measured('300', '5.4', '0.8')),
  'That is larger than any household cell this page lists; enter millimetres up to 200.');
assert.equal(failure(() => measured('11.6', '5.4', 'abc')), 'Enter the allowance as a number, such as 0.8.');
assert.equal(failure(() => measured('11.6', '5.4', '0')), 'The allowance must be greater than zero.');
assert.equal(failure(() => measured('11.6', '5.4', '30')),
  'An allowance above 20 mm would match almost anything; enter a smaller one.');

// ---- The catalog record: shape, sources and executable cases.
const catalogPath = path.join(root, 'frontend/assets/tool-catalog.json');
const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record');
assert.equal(record.name, 'Battery Size Cross-Reference');
assert.equal(record.category, 'Converters');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.ok(record.description.length > 80 && record.description.length < 240, 'description length');
assert.equal(record.sources.length, 2);
record.sources.forEach((source) => {
  assert.match(source.url, /^https:\/\/en\.wikipedia\.org\/wiki\//);
  assert.ok(source.title.length > 40, 'source title names the reference');
});
assert.match(record.sources[0].url, /Battery_nomenclature$/);
assert.match(record.sources[1].url, /List_of_battery_sizes$/);
assert.ok(record.testCases.length >= 19, 'catalog cases');
assert.equal(record.testCases.length, 20);
assert.equal(record.method.length > 1500, true, 'method explains the model');

const compare = (expected, actual, label) => {
  Object.keys(expected).forEach((key) => {
    if (key === 'matchCount') assert.equal(actual.matches.length, expected.matchCount, label + ' match count');
    else if (key === 'firstMatch') assert.equal(actual.matches[0].name, expected.firstMatch, label + ' first match');
    else if (key === 'firstDelta') assert.equal(actual.matches[0].delta, expected.firstDelta, label + ' first delta');
    else if (key === 'warning') assert.ok(actual.warnings.some((warning) => warning.indexOf(expected.warning) === 0), label + ' warning');
    else assert.deepEqual(actual[key], expected[key], label + ' ' + key);
  });
};
record.testCases.forEach((testCase) => {
  if (testCase.expected && testCase.expected.error) {
    assert.equal(failure(() => run(testCase.input)), testCase.expected.error, testCase.name);
    return;
  }
  const outcome = run(testCase.input);
  compare(testCase.expected, outcome, testCase.name);
});

// ---- The catalog-wide pins and uniqueness.
assert.equal(catalog.tools.length, 3109, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2847, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Converters').length, 80, 'Converters count');
const others = catalog.tools.filter((tool) => tool.slug !== slug);
for (const tool of others) {
  const values = [tool.slug, tool.name, ...(tool.aliases || [])].map((value) => value.toLowerCase());
  for (const value of [record.slug, record.name, ...record.aliases]) {
    assert.ok(!values.includes(value.toLowerCase()), `"${value}" collides with ${tool.slug}`);
  }
}
assert.ok(record.aliases.length >= 12, 'aliases cover the trade names');
const toolMeta = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-meta', slug + '.json'), 'utf8'));
assert.equal(toolMeta.slug, slug);

// ---- The page contract.
assert.match(html, /<title>Battery Size Cross-Reference &mdash; Virtual Tools<\/title>/);
assert.match(html, /<h1>Battery Size Cross-Reference<\/h1>/);
assert.match(html, /id="site-header"/);
assert.match(html, /<script src="\/assets\/app\.js"><\/script>/);
assert.match(html, /id="direction"/);
assert.match(html, /id="designation"[^>]*value="CR2032"/);
assert.match(html, /id="diameter"[^>]*value="11\.6"/);
assert.match(html, /id="height"[^>]*value="5\.4"/);
assert.match(html, /id="tolerance"[^>]*value="0\.8"/);
assert.match(html, /id="battery-err" role="alert" aria-live="polite"/);
assert.match(html, /id="battery-out" aria-live="polite"/);
assert.match(html, /id="type-rows"/);
assert.match(html, /IEC 60086 builds a designation/);
assert.match(html, /data-i18n|Sources/);

console.log('battery size cross-reference tests passed');
