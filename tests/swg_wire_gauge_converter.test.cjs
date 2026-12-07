/* SWG wire gauge conversion: the published size table, the nearest-size and
   nearest-AWG rules, validation messages, the catalog record and the page
   contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'swg-wire-gauge-converter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* swg-wire-core:start */';
const endMarker = '/* swg-wire-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = SwgWireCore;', sandbox);
const C = sandbox.module.exports;

const failure = (fn) => {
  try { fn(); } catch (error) { return error.message; }
  return null;
};
const close = (got, expected, label) =>
  assert.ok(got !== null && expected !== null && Math.abs(got - expected) <= 1e-6,
    label + ': got ' + got + ', expected ' + expected);
const run = (input) => C.calculate(input);

// ---- The published table: 57 sizes from 7/0 to 50, monotonic.
assert.equal(C.sizes.length, 57, 'the table has 57 SWG sizes');
assert.equal(C.sizes[0].gauge, '7/0');
close(C.sizes[0].mm, 12.7, '7/0 diameter');
assert.equal(C.sizes[C.sizes.length - 1].gauge, '50');
close(C.sizes[C.sizes.length - 1].mm, 0.0254, '50 diameter');
assert.equal(C.mmPerIn, 25.4, 'the inch is exactly 25.4 mm');
for (let i = 1; i < C.sizes.length; i++) {
  assert.ok(C.sizes[i].mm < C.sizes[i - 1].mm, 'sizes descend at ' + C.sizes[i].gauge);
}
const labels = C.sizes.map((size) => size.gauge);
for (const missing of ['1/0', '51']) assert.ok(!labels.includes(missing), missing + ' is not an SWG size');
for (const present of ['0', '1', '2/0', '6/0', '16', '49', '50']) assert.ok(labels.includes(present), present + ' is an SWG size');

// ---- Defaults: SWG 16.
const defaults = run(null);
assert.equal(defaults.mode, 'swg');
assert.equal(defaults.gauge, '16');
assert.equal(defaults.headline, 'SWG 16');
close(defaults.diameterMm, 1.6256, 'default diameter');
close(defaults.diameterIn, 0.064, 'default inches');
close(defaults.areaMm2, 2.075474, 'default area');
assert.equal(defaults.enteredMm, null);
assert.equal(defaults.offsetMm, 0);
assert.equal(defaults.exact, true);
assert.equal(defaults.awgLabel, '14');
assert.equal(defaults.awgNumber, 14);
close(defaults.awgMm, 1.627727, 'AWG 14 diameter');
close(defaults.awgDiffMm, 0.002127, 'SWG 16 sits 0.002 mm under AWG 14');

// ---- Named sizes across the table, including both ends.
const ten = run({ mode: 'swg', gauge: '10' });
close(ten.diameterMm, 3.2512, 'SWG 10');
assert.equal(ten.awgLabel, '8');
close(ten.awgMm, 3.263643, 'AWG 8 diameter');
const zero = run({ mode: 'swg', gauge: '0' });
close(zero.diameterMm, 8.2296, 'SWG 0');
assert.equal(zero.awgLabel, '1/0');
const top = run({ mode: 'swg', gauge: '7/0' });
close(top.diameterMm, 12.7, 'SWG 7/0');
close(top.areaMm2, 126.676870, 'SWG 7/0 area');
assert.equal(top.awgLabel, '4/0');
close(top.awgDiffMm, -1.016, 'AWG 4/0 is 1.016 mm thinner');
const bottom = run({ mode: 'swg', gauge: '50' });
close(bottom.diameterMm, 0.0254, 'SWG 50');
assert.equal(bottom.awgLabel, '40', 'nothing below AWG 40 is offered');
close(bottom.awgDiffMm, 0.054471, 'AWG 40 is much thicker');
assert.equal(run({ mode: 'swg', gauge: 16 }).gauge, '16', 'a numeric gauge is accepted');
assert.equal(run({ mode: 'swg', gauge: ' 7/0 ' }).gauge, '7/0', 'surrounding space is trimmed');

// ---- Diameter direction: exact hits, nearest size, ties.
const exactMm = run({ mode: 'diameter', diameter: '1.6256', unit: 'mm' });
assert.equal(exactMm.gauge, '16');
assert.equal(exactMm.exact, true);
close(exactMm.offsetMm, 0, 'exact millimetre entry');
close(exactMm.enteredMm, 1.6256, 'entered millimetres');
const exactIn = run({ mode: 'diameter', diameter: '0.064', unit: 'in' });
assert.equal(exactIn.gauge, '16');
assert.equal(exactIn.exact, true);
close(exactIn.enteredMm, 1.6256, 'inches converted to millimetres');
const near = run({ mode: 'diameter', diameter: '1.63', unit: 'mm' });
assert.equal(near.gauge, '16');
assert.equal(near.exact, false);
close(near.offsetMm, 0.0044, 'offset from the nearest size');
const tie = run({ mode: 'diameter', diameter: '0.06', unit: 'in' });
assert.equal(tie.gauge, '16', 'a tie takes the larger diameter');
close(tie.offsetMm, 0.1016, 'tie offset');
const mid = run({ mode: 'diameter', diameter: '1.27', unit: 'mm' });
assert.equal(mid.gauge, '18');
assert.equal(mid.awgLabel, '16');
const big = run({ mode: 'diameter', diameter: '12.7', unit: 'mm' });
assert.equal(big.gauge, '7/0');
assert.equal(big.exact, true);
const small = run({ mode: 'diameter', diameter: '0.025', unit: 'mm' });
assert.equal(small.gauge, '50');
assert.equal(small.exact, false);
close(small.offsetMm, 0.0004, 'smallest accepted diameter rounds up');

// ---- Validation messages.
assert.equal(failure(() => run({ mode: 'swg', gauge: '' })), 'Enter an SWG size.');
assert.equal(failure(() => run({ mode: 'swg', gauge: '   ' })), 'Enter an SWG size.');
assert.equal(failure(() => run({ mode: 'swg', gauge: '1/0' })), 'Enter an SWG size: 7/0 to 2/0, 0, or 1 to 50.');
assert.equal(failure(() => run({ mode: 'swg', gauge: '51' })), 'Enter an SWG size: 7/0 to 2/0, 0, or 1 to 50.');
assert.equal(failure(() => run({ mode: 'swg', gauge: 7.5 })), 'SWG must be a whole gauge number, 7/0 to 50.');
assert.equal(failure(() => run({ mode: 'swg', gauge: NaN })), 'SWG must be a whole gauge number, 7/0 to 50.');
assert.equal(failure(() => run({ mode: 'diameter', diameter: '', unit: 'mm' })), 'Enter a diameter.');
assert.equal(failure(() => run({ mode: 'diameter', diameter: 'abc', unit: 'mm' })), 'Diameter must be a number.');
assert.equal(failure(() => run({ mode: 'diameter', diameter: '0', unit: 'mm' })),
  'Enter a diameter from 0.025 to 12.7 mm.');
assert.equal(failure(() => run({ mode: 'diameter', diameter: '20', unit: 'mm' })),
  'Enter a diameter from 0.025 to 12.7 mm.');
assert.equal(failure(() => run({ mode: 'diameter', diameter: '0.6', unit: 'in' })),
  'Enter a diameter from 0.025 to 12.7 mm.');
assert.equal(failure(() => run({ mode: 'diameter', diameter: '0.1', unit: 'cm' })),
  'Choose millimetres or inches.');
assert.equal(failure(() => run({ mode: 'guess', gauge: '16' })),
  'Choose SWG to diameter or diameter to the nearest SWG.');

// ---- Catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'the catalog record exists');
assert.equal(record.name, 'SWG Wire Gauge Converter');
assert.equal(record.category, 'Converters');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
for (const tag of ['swg', 'standard-wire-gauge', 'british-wire-gauge', 'wire-gauge', 'awg', 'conversion']) {
  assert.ok(record.tags.includes(tag), 'tag ' + tag);
}
assert.ok(record.aliases.length >= 8, 'aliases cover the search spellings');
assert.ok(record.aliases.includes(record.name), 'the page title is an alias');
assert.ok(record.method.length > 900, 'method records the table, the rules and the limits');
assert.equal(record.sources.length, 2, 'the gauge table and the AWG relation are cited');
assert.match(record.sources[0].url, /^https:\/\/en\.wikipedia\.org\/wiki\/Standard_wire_gauge$/, 'SWG table cited');
assert.match(record.sources[1].url, /^https:\/\/en\.wikipedia\.org\/wiki\/American_wire_gauge$/, 'AWG relation cited');
assert.equal(record.testCases.length, 25, 'catalog cases');

assert.equal(catalog.tools.length, 2797, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2536, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Converters').length, 69, 'Converters count');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');

for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const others = [tool.slug, tool.name, ...(tool.aliases || [])].map((value) => value.toLowerCase());
  for (const value of [record.slug, record.name, ...record.aliases]) {
    assert.ok(!others.includes(value.toLowerCase()), '"' + value + '" collides with ' + tool.slug);
  }
}

// ---- Every published catalog case replays through the shipped core.
const kinds = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of record.testCases) {
  kinds[testCase.kind] = (kinds[testCase.kind] || 0) + 1;
  const expected = testCase.expected;
  if (testCase.kind === 'validation') {
    assert.equal(failure(() => run(testCase.input)), expected.error, testCase.name);
    continue;
  }
  const result = run(testCase.input);
  assert.equal(result.gauge, expected.gauge, testCase.name + ': gauge');
  close(result.diameterMm, expected.diameterMm, testCase.name + ': diameter');
  close(result.diameterIn, expected.diameterIn, testCase.name + ': inches');
  close(result.areaMm2, expected.areaMm2, testCase.name + ': area');
  if (expected.enteredMm === null) assert.equal(result.enteredMm, null, testCase.name + ': entered');
  else close(result.enteredMm, expected.enteredMm, testCase.name + ': entered');
  close(result.offsetMm, expected.offsetMm, testCase.name + ': offset');
  assert.equal(result.exact, expected.exact, testCase.name + ': exact');
  assert.equal(result.awgLabel, expected.awgLabel, testCase.name + ': AWG label');
  close(result.awgMm, expected.awgMm, testCase.name + ': AWG diameter');
  close(result.awgDiffMm, expected.awgDiffMm, testCase.name + ': AWG difference');
}
assert.deepEqual(kinds, { golden: 6, boundary: 8, validation: 11 }, 'case mix');

// ---- Page contract.
assert.match(html, /<title>SWG Wire Gauge Converter &mdash; Virtual Tools<\/title>/);
assert.match(html, /<h1>SWG Wire Gauge Converter<\/h1>/);
assert.match(html, /<form id="swg-form" novalidate>/);
assert.match(html, /<select id="mode">/);
assert.match(html, /<select id="gauge"><\/select>/);
assert.match(html, /<input id="diameter" type="text" inputmode="decimal"/);
assert.match(html, /<select id="unit" aria-label="Diameter unit">/);
assert.match(html, /<button type="submit">Convert<\/button>/);
assert.match(html, /<button type="button" class="secondary" id="reset">Reset<\/button>/);
assert.match(html, /<div class="out" id="out" aria-live="polite" aria-atomic="true">/);
assert.match(html, /<dl class="facts" id="facts"><\/dl>/);
assert.match(html, /role="alert" aria-live="polite"/);
assert.ok(!/https?:\/\//.test(html), 'the page loads nothing from another origin and links nowhere');
assert.ok(!/\son[a-z]+=/.test(html), 'no inline event handler attributes');
