/* 5G NR ARFCN conversion: the 3GPP global raster in both directions, the
   segment boundaries, validation messages, the catalog record and the page
   contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'nr-arfcn-converter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* nr-arfcn-core:start */';
const endMarker = '/* nr-arfcn-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = NrArfcnCore;', sandbox);
const C = sandbox.module.exports;

const failure = (fn) => {
  try { fn(); } catch (error) { return error.message; }
  return null;
};
const close = (got, expected, label) =>
  assert.ok(got !== null && expected !== null && Math.abs(got - expected) <= 1e-6,
    label + ': got ' + got + ', expected ' + expected);
const run = (input) => C.convert(input);

// ---- Constants: the three raster segments of table 5.4.2.1-1.
assert.equal(C.SEGMENTS.length, 3, 'three global raster segments');
assert.deepEqual(Array.from(C.SEGMENTS, (s) => s.stepKhz), [5, 15, 60], 'raster steps');
assert.deepEqual(Array.from(C.SEGMENTS, (s) => s.fRefOffsMhz), [0, 3000, 24250.08], 'F_REF-Offs');
assert.deepEqual(Array.from(C.SEGMENTS, (s) => s.nRefOffs), [0, 600000, 2016667], 'N_REF-Offs');
assert.deepEqual(Array.from(C.SEGMENTS, (s) => s.first), [0, 600000, 2016667], 'first channel');
assert.deepEqual(Array.from(C.SEGMENTS, (s) => s.last), [599999, 2016666, 3279165], 'last channel');
assert.equal(C.MAX_ARFCN, 3279165, 'top of the global raster');
assert.equal(C.MAX_MHZ, 99999.96, 'frequency at the top of the raster');
assert.equal(C.SPEED_OF_LIGHT, 299792458, 'speed of light');

// ---- Defaults: ARFCN 428000 is the published 2140 MHz example.
const defaults = run(null);
assert.equal(defaults.mode, 'arfcn');
assert.equal(defaults.arfcn, 428000);
close(defaults.frequencyMhz, 2140, 'default frequency');
assert.equal(defaults.stepKhz, 5);
assert.equal(defaults.fRefOffsMhz, 0);
assert.equal(defaults.nRefOffs, 0);
assert.equal(defaults.fr, 'FR1');
assert.equal(defaults.onRaster, true);
close(defaults.wavelengthMm, 140.1, 'default wavelength');

// ---- A 15 kHz channel in the 3.5 GHz band.
const mid = run({ mode: 'arfcn', value: '632628' });
close(mid.frequencyMhz, 3489.42, '3.5 GHz channel');
assert.equal(mid.stepKhz, 15);
assert.equal(mid.fRefOffsMhz, 3000);
assert.equal(mid.nRefOffs, 600000);
assert.equal(mid.fr, 'FR1');

// ---- A 60 kHz channel in FR2.
const fr2 = run({ mode: 'arfcn', value: '2079166' });
close(fr2.frequencyMhz, 28000.02, '28 GHz channel');
assert.equal(fr2.stepKhz, 60);
assert.equal(fr2.fr, 'FR2-1');
close(fr2.wavelengthMm, 10.7, 'millimetre wave wavelength');

// ---- Reverse direction: nearest channel, signed offset in kHz, exact hits.
const reverse = run({ mode: 'frequency', value: '3500', unit: 'mhz' });
assert.equal(reverse.arfcn, 633333);
close(reverse.frequencyMhz, 3499.995, 'nearest channel frequency');
close(reverse.diffKhz, -5, 'offset below the entry');
assert.equal(reverse.onRaster, false);
const exact = run({ mode: 'frequency', value: '2140', unit: 'mhz' });
assert.equal(exact.arfcn, 428000);
assert.equal(exact.onRaster, true);
close(exact.diffKhz, 0, 'exact hit');
const ghz = run({ mode: 'frequency', value: '3.5', unit: 'ghz' });
assert.equal(ghz.arfcn, reverse.arfcn, 'GHz and MHz entries agree');
close(ghz.frequencyMhz, reverse.frequencyMhz, 'GHz and MHz frequency agree');

// ---- Segment boundaries, including the 0.09 MHz gap above 24249.99 MHz.
assert.equal(run({ mode: 'arfcn', value: '0' }).frequencyMhz, 0);
assert.equal(run({ mode: 'arfcn', value: '0' }).wavelengthMm, null);
close(run({ mode: 'arfcn', value: '599999' }).frequencyMhz, 2999.995, 'top of 5 kHz segment');
close(run({ mode: 'arfcn', value: '600000' }).frequencyMhz, 3000, 'bottom of 15 kHz segment');
close(run({ mode: 'arfcn', value: '2016666' }).frequencyMhz, 24249.99, 'top of 15 kHz segment');
close(run({ mode: 'arfcn', value: '2016667' }).frequencyMhz, 24250.08, 'bottom of 60 kHz segment');
close(run({ mode: 'arfcn', value: '3279165' }).frequencyMhz, 99999.96, 'top of raster');
const gap = run({ mode: 'frequency', value: '24250', unit: 'mhz' });
assert.equal(gap.arfcn, 2016666, '24250 MHz falls in the gap and rounds down');
close(gap.diffKhz, -10, 'gap offset');
assert.equal(run({ mode: 'frequency', value: '3000', unit: 'mhz' }).arfcn, 600000, '3000 MHz is the 15 kHz segment');
assert.equal(run({ mode: 'frequency', value: '99999.96', unit: 'mhz' }).arfcn, 3279165, 'top frequency');
const sub = run({ mode: 'frequency', value: '100.0004', unit: 'mhz' });
assert.equal(sub.arfcn, 20000, 'sub-step offset rounds to the nearest channel');
close(sub.diffKhz, -0.4, 'sub-step offset in kHz');
assert.equal(run({ mode: 'frequency', value: '24250.08', unit: 'mhz' }).onRaster, true, '24250.08 MHz is on the raster');

// ---- Validation messages.
assert.equal(failure(() => run({ mode: 'arfcn', value: '' })), 'Enter an NR-ARFCN.');
assert.equal(failure(() => run({ mode: 'arfcn', value: '428000.5' })), 'NR-ARFCN must be a whole number.');
assert.equal(failure(() => run({ mode: 'arfcn', value: '-1' })), 'NR-ARFCN must be a whole number.');
assert.equal(failure(() => run({ mode: 'arfcn', value: '3279166' })), 'Enter an NR-ARFCN from 0 to 3279165.');
assert.equal(failure(() => run({ mode: 'frequency', value: '' })), 'Enter a frequency.');
assert.equal(failure(() => run({ mode: 'frequency', value: 'abc' })), 'Frequency must be a number.');
assert.equal(failure(() => run({ mode: 'frequency', value: '100000', unit: 'mhz' })),
  'Enter a frequency from 0 to 99999.96 MHz.');
assert.equal(failure(() => run({ mode: 'frequency', value: '100', unit: 'ghz' })),
  'Enter a frequency from 0 to 99999.96 MHz.');
assert.equal(failure(() => run({ mode: 'frequency', value: '3500', unit: 'hz' })),
  'Choose MHz or GHz for the frequency.');
assert.equal(failure(() => run({ mode: 'guess', value: '1' })),
  'Choose ARFCN to frequency or frequency to ARFCN.');

// ---- Catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'the catalog record exists');
assert.equal(record.name, '5G NR ARFCN Converter');
assert.equal(record.category, 'Communications Engineering');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
for (const tag of ['communications', '5g', 'nr', 'arfcn', 'channel-number', 'frequency', 'cellular', 'raster']) {
  assert.ok(record.tags.includes(tag), 'tag ' + tag);
}
assert.ok(record.aliases.length >= 8, 'aliases cover the search spellings');
assert.ok(record.aliases.includes(record.name), 'the page title is an alias');
assert.ok(record.method.length > 900, 'method records the model, the ranges and the limits');
assert.equal(record.sources.length, 2, 'the specification and the worked example are cited');
assert.match(record.sources[0].url, /^https:\/\/etsi\.org\/deliver\/etsi_ts\/138100_138199\/138104\/.*\.pdf$/,
  'the 3GPP specification is cited');
assert.match(record.sources[1].url, /^https:\/\/www\.5g-tools\.com\/5g-nr-arfcn-calculator\/$/,
  'the worked example is cited');
assert.equal(record.testCases.length, 26, 'catalog cases');

assert.equal(catalog.tools.length, 2902, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2640, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Communications Engineering').length, 73,
  'Communications Engineering count');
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
  assert.equal(result.arfcn, expected.arfcn, testCase.name + ': ARFCN');
  close(result.frequencyMhz, expected.frequencyMhz, testCase.name + ': frequency');
  assert.equal(result.stepKhz, expected.stepKhz, testCase.name + ': raster step');
  close(result.fRefOffsMhz, expected.fRefOffsMhz, testCase.name + ': F_REF-Offs');
  assert.equal(result.nRefOffs, expected.nRefOffs, testCase.name + ': N_REF-Offs');
  close(result.diffKhz, expected.diffKhz, testCase.name + ': offset');
  assert.equal(result.onRaster, expected.onRaster, testCase.name + ': on raster');
  assert.equal(result.fr, expected.fr, testCase.name + ': frequency range');
  if (expected.wavelengthMm === null) assert.equal(result.wavelengthMm, null, testCase.name + ': wavelength');
  else close(result.wavelengthMm, expected.wavelengthMm, testCase.name + ': wavelength');
}
assert.deepEqual(kinds, { golden: 6, boundary: 10, validation: 10 }, 'case mix');

// ---- Page contract.
assert.match(html, /<title>5G NR ARFCN Converter &mdash; Virtual Tools<\/title>/);
assert.match(html, /<h1>5G NR ARFCN Converter<\/h1>/);
assert.match(html, /<form id="arfcn-form" novalidate>/);
assert.match(html, /<select id="mode">/);
assert.match(html, /<input id="value" type="text" inputmode="numeric"/);
assert.match(html, /<select id="unit" aria-label="Frequency unit" hidden>/);
assert.match(html, /<button type="submit">Convert<\/button>/);
assert.match(html, /<button type="button" class="secondary" id="reset">Reset<\/button>/);
assert.match(html, /<div class="out" id="out" aria-live="polite" aria-atomic="true">/);
assert.match(html, /<dl class="facts" id="facts">/);
assert.match(html, /role="alert" aria-live="polite"/);
assert.match(html, /class="segments"/);
assert.ok(!/https?:\/\//.test(html), 'the page loads nothing from another origin and links nowhere');
assert.ok(!/\son[a-z]+=/.test(html), 'no inline event handler attributes');
