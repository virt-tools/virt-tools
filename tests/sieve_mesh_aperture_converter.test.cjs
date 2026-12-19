/* Sieve and mesh aperture conversion: the published 32-row table, the exact
   and bracketed lookups, the unit paths, validation messages, the catalog
   record and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'sieve-mesh-aperture-converter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* sieve-mesh-core:start */';
const endMarker = '/* sieve-mesh-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = SieveMeshCore;', sandbox);
const C = sandbox.module.exports;

const failure = (fn) => {
  try { fn(); } catch (error) { return error.message; }
  return null;
};
const close = (got, expected, label) =>
  assert.ok(got !== null && expected !== null && Math.abs(got - expected) <= 1e-9,
    label + ': got ' + got + ', expected ' + expected);
const run = (input) => C.lookup(input);

// ---- The published table: 32 rows, 8 mm down to 37 um, strictly descending.
assert.equal(C.rows.length, 32, 'the table has 32 rows');
assert.equal(C.mmPerIn, 25.4, 'the inch is exactly 25.4 mm');
close(C.rows[0].mm, 8, 'top opening');
assert.equal(C.rows[0].tyler, '2.5');
assert.equal(C.rows[0].us, null, 'the 8 mm cloth has no US sieve number');
assert.equal(C.rows[C.rows.length - 1].us, 'No. 400');
close(C.rows[C.rows.length - 1].mm, 0.037, 'bottom opening');
for (let i = 1; i < C.rows.length; i++) {
  assert.ok(C.rows[i].mm < C.rows[i - 1].mm, 'openings descend at row ' + i);
  assert.equal(C.rows[i].um, Math.round(C.rows[i].mm * 1000), 'um matches mm at row ' + i);
}
const tylerLabels = C.rows.map((row) => row.tyler);
assert.equal(new Set(tylerLabels).size, C.rows.length, 'Tyler numbers are unique');
const usLabels = C.rows.map((row) => row.us).filter((label) => label !== null);
assert.equal(new Set(usLabels).size, usLabels.length, 'US designations are unique');
assert.equal(usLabels.length, 30, 'two rows are Tyler-only');

// ---- Anchors from the published table.
const anchors = { '4': 4.76, '8': 2.38, '10': 2, '20': 0.841, '100': 0.149, '200': 0.074, '400': 0.037 };
for (const [number, mm] of Object.entries(anchors)) {
  close(run({ mode: 'number', series: 'us', number }).mm, mm, 'US No. ' + number);
}
close(run({ mode: 'number', series: 'us', number: '3\u00bd' }).mm, 5.66, 'US No. 3\u00bd');
assert.equal(run({ mode: 'number', series: 'us', number: '3.5' }).us, 'No. 3\u00bd', '3.5 reads as No. 3\u00bd');
assert.equal(run({ mode: 'number', series: 'us', number: 'No. 200 mesh' }).us, 'No. 200', 'No. and mesh are ignored');
assert.equal(run({ mode: 'number', series: 'tyler', number: '9' }).us, 'No. 10', 'Tyler 9 is US No. 10');
assert.equal(run({ mode: 'number', series: 'tyler', number: '48' }).us, 'No. 50', 'Tyler 48 is US No. 50');
assert.equal(run({ mode: 'number', series: 'tyler', number: '150' }).us, 'No. 140', 'Tyler 150 is US No. 140');

// ---- Defaults: US No. 200.
const defaults = run(null);
assert.equal(defaults.mode, 'number');
assert.equal(defaults.series, 'us');
assert.equal(defaults.number, '200');
assert.equal(defaults.headline, 'No. 200 sieve');
assert.equal(defaults.exact, true);
close(defaults.mm, 0.074, 'default opening');
assert.equal(defaults.um, 74);
close(defaults.inch, 0.002913, 'default inches');
assert.equal(defaults.enteredMm, null);
assert.equal(defaults.coarserMm, null);
assert.equal(defaults.us, 'No. 200');
assert.equal(defaults.tyler, '200');

// ---- Every inch value is derived from the millimetre value, never the source inch column.
for (const row of C.rows) {
  close(row.inch, Math.round((row.mm / 25.4) * 1e6) / 1e6, 'inch of ' + row.tyler);
}

// ---- A number inside the series but not in the table gets a bracket and no opening.
const odd = run({ mode: 'number', series: 'us', number: '34' });
assert.equal(odd.exact, false);
assert.equal(odd.mm, null);
assert.equal(odd.headline, '34 is not a standard sieve');
assert.equal(odd.coarserUs, 'No. 30');
close(odd.coarserMm, 0.595, 'coarser neighbour');
assert.equal(odd.finerUs, 'No. 35');
close(odd.finerMm, 0.5, 'finer neighbour');
assert.equal(run({ mode: 'number', series: 'tyler', number: '47' }).coarserTyler, '42');
assert.equal(run({ mode: 'number', series: 'tyler', number: '47' }).finerTyler, '48');

// ---- Aperture direction: exact hits and brackets, in all three units.
const exactAperture = run({ mode: 'aperture', aperture: '0.25', unit: 'mm' });
assert.equal(exactAperture.exact, true);
assert.equal(exactAperture.us, 'No. 60');
close(exactAperture.enteredMm, 0.25, 'entered millimetres');
const inInches = run({ mode: 'aperture', aperture: '0.0098', unit: 'in' });
assert.equal(inInches.exact, false, '0.0098 in is 0.2489 mm, below the 0.25 mm sieve');
assert.equal(inInches.coarserUs, 'No. 60');
assert.equal(inInches.finerUs, 'No. 70');
const inMicrons = run({ mode: 'aperture', aperture: '150', unit: 'um' });
assert.equal(inMicrons.exact, false);
close(inMicrons.enteredMm, 0.15, 'micrometres to millimetres');
assert.equal(inMicrons.finerUs, 'No. 100');
assert.equal(inMicrons.coarserUs, 'No. 80');
const topAperture = run({ mode: 'aperture', aperture: '8', unit: 'mm' });
assert.equal(topAperture.exact, true);
assert.equal(topAperture.us, null, 'the top row is Tyler-only');
assert.equal(topAperture.tyler, '2.5');
const bottomAperture = run({ mode: 'aperture', aperture: '37', unit: 'um' });
assert.equal(bottomAperture.exact, true);
assert.equal(bottomAperture.us, 'No. 400');

// ---- Brackets are maximal: nothing standard lies between the pair, for a sweep of openings.
for (let um = 38; um <= 7999; um += 7) {
  const mm = um / 1000;
  const result = run({ mode: 'aperture', aperture: mm, unit: 'mm' });
  if (result.exact) {
    close(result.mm, mm, 'exact hit at ' + um + ' um');
    continue;
  }
  assert.ok(result.finerMm <= mm && result.coarserMm >= mm, 'the pair brackets ' + um + ' um');
  for (const row of C.rows) {
    if (row.mm <= mm && row.mm > result.finerMm + 1e-12) assert.fail('a finer sieve was skipped at ' + um + ' um');
    if (row.mm >= mm && row.mm < result.coarserMm - 1e-12) assert.fail('a coarser sieve was skipped at ' + um + ' um');
  }
}

// ---- Validation: every published message, plus the mode and series guards.
assert.equal(failure(() => run({ mode: 'number', series: 'us', number: '' })), 'Enter a sieve or mesh number.');
assert.equal(failure(() => run({ mode: 'number', series: 'us', number: 'abc' })), 'Enter a sieve or mesh number, such as 200 or 3\u00bd.');
assert.equal(failure(() => run({ mode: 'number', series: 'us', number: '0' })), 'Sieve and mesh numbers are positive.');
assert.equal(failure(() => run({ mode: 'number', series: 'us', number: '-4' })), 'Enter a sieve or mesh number, such as 200 or 3\u00bd.');
assert.equal(failure(() => run({ mode: 'number', series: 'us', number: '500' })), 'US sieve numbers run from No. 3\u00bd to No. 400.');
assert.equal(failure(() => run({ mode: 'number', series: 'us', number: '2' })), 'US sieve numbers run from No. 3\u00bd to No. 400.');
assert.equal(failure(() => run({ mode: 'number', series: 'tyler', number: '1' })), 'Tyler mesh numbers run from 2.5 to 400.');
assert.equal(failure(() => run({ mode: 'number', series: 'tyler', number: '500' })), 'Tyler mesh numbers run from 2.5 to 400.');
assert.equal(failure(() => run({ mode: 'aperture', aperture: '0.01', unit: 'mm' })), 'The table covers openings from 0.037 to 8 mm (37 \u00b5m to 8,000 \u00b5m).');
assert.equal(failure(() => run({ mode: 'aperture', aperture: '10', unit: 'mm' })), 'The table covers openings from 0.037 to 8 mm (37 \u00b5m to 8,000 \u00b5m).');
assert.equal(failure(() => run({ mode: 'aperture', aperture: '1', unit: 'ft' })), 'Choose millimetres, micrometres or inches.');
assert.equal(failure(() => run({ mode: 'aperture', aperture: '0', unit: 'mm' })), 'Opening must be greater than zero.');
assert.equal(failure(() => run({ mode: 'aperture', aperture: 'wide', unit: 'mm' })), 'Opening must be a number.');
assert.equal(failure(() => run({ mode: 'number', series: 'iso', number: '200' })), 'Choose the US sieve or the Tyler series.');
assert.equal(failure(() => run({ mode: 'bogus' })), 'Choose a sieve number or an opening.');
assert.equal(failure(() => C.parseNumber('')), 'Enter a sieve or mesh number.');
assert.equal(failure(() => C.parseNumber('\u00bd')), null, 'a bare half is a positive number');
close(C.parseNumber('\u00bd'), 0.5, 'a bare half parses');

// ---- Catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'the catalog carries the tool');
assert.equal(record.name, 'Sieve & Mesh Aperture Converter');
assert.equal(record.category, 'Converters');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.ok(typeof record.method === 'string' && record.method.length > 400, 'the method is a plain string');
assert.ok(record.method.includes('32 rows'), 'the method states the table size');
assert.equal(record.sources.length, 2, 'two sources');
assert.match(record.sources[0].url, /^https:\/\/www\.azom\.com\/article\.aspx\?ArticleID=1417$/, 'the sieve table is cited');
assert.match(record.sources[1].url, /^https:\/\/en\.wikipedia\.org\/wiki\/Mesh_\(scale\)$/, 'the mesh series is cited');
assert.equal(record.testCases.length, 17, 'catalog cases');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'golden').length, 5, 'five golden cases');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'boundary').length, 5, 'five boundary cases');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'validation').length, 7, 'seven validation cases');

assert.equal(catalog.tools.length, 3080, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2818, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Converters').length, 79, 'Converters count');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');

for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const names = [tool.slug, tool.name, ...(tool.aliases || [])].map((value) => value.toLowerCase());
  for (const value of [record.slug, record.name, ...record.aliases]) {
    assert.ok(!names.includes(value.toLowerCase()), '"' + value + '" collides with ' + tool.slug);
  }
  const tagOverlap = (tool.tags || []).filter((tag) => (record.tags || []).includes(tag));
  assert.ok(tagOverlap.length < record.tags.length, 'every tag is not borrowed from ' + tool.slug);
}

// ---- Every published catalog case replays through the shipped core.
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(() => run(testCase.input)), testCase.expected.error, testCase.name);
    continue;
  }
  const result = run(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    assert.deepEqual(result[key], expected, testCase.name + ': ' + key);
  }
}

// ---- Page contract.
assert.match(html, /<title>Sieve &amp; Mesh Aperture Converter &mdash; Virtual Tools<\/title>/);
assert.match(html, /<h1>Sieve &amp; Mesh Aperture Converter<\/h1>/);
assert.match(html, /<form id="sieve-form" novalidate>/);
assert.match(html, /<select id="mode">/);
assert.match(html, /<select id="series">/);
assert.match(html, /<input id="number" type="text" inputmode="decimal"/);
assert.match(html, /<input id="aperture" type="text" inputmode="decimal"/);
assert.match(html, /<select id="unit" aria-label="Opening unit">/);
assert.match(html, /<button type="submit">Convert<\/button>/);
assert.match(html, /<button type="button" class="secondary" id="reset">Reset<\/button>/);
assert.match(html, /<div class="out" id="out" aria-live="polite" aria-atomic="true">/);
assert.match(html, /<dl class="facts" id="facts"><\/dl>/);
assert.match(html, /role="alert" aria-live="polite"/);
assert.ok(!/class="back"/.test(html), 'the shell injects the breadcrumb, not the page');
assert.ok(!/https?:\/\//.test(html), 'the page loads nothing from another origin and links nowhere');
assert.ok(!/\son[a-z]+=/.test(html), 'no inline event handler attributes');

console.log('sieve mesh aperture converter: all checks passed');
