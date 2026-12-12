/* NPS and DN pipe sizes: the ASME B36.10M outside-diameter table, the ISO 6708
   DN pairing, nearest-size matching, the catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'nps-dn-pipe-size-converter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* nps-dn-core:start */';
const endMarker = '/* nps-dn-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = NpsDnCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.calculate(input));
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};
const close = (got, expected, label) =>
  assert.ok(typeof got === 'number' && Math.abs(got - expected) <= 1e-6,
    label + ': got ' + got + ', expected ' + expected);
const byNps = (label) => C.sizes.find((size) => size.nps === label);

// ---- The published table: 32 sizes, NPS 1/8 to 48, outside diameters rising.
assert.equal(C.sizes.length, 32, 'the table carries 32 sizes');
assert.equal(C.mmPerIn, 25.4, 'the inch is exactly 25.4 mm');
assert.equal(C.sizes[0].nps, '1/8');
assert.equal(C.sizes[0].dn, 6);
close(C.sizes[0].odIn, 0.405, 'NPS 1/8 outside diameter');
close(C.sizes[0].odMm, 10.287, 'NPS 1/8 outside diameter in mm');
assert.equal(C.sizes[C.sizes.length - 1].nps, '48');
assert.equal(C.sizes[C.sizes.length - 1].dn, 1200);
close(C.sizes[C.sizes.length - 1].odMm, 1219.2, 'NPS 48 outside diameter');
for (let i = 1; i < C.sizes.length; i++) {
  assert.ok(C.sizes[i].dn > C.sizes[i - 1].dn, 'DN rises at ' + C.sizes[i].nps);
  assert.ok(C.sizes[i].odMm > C.sizes[i - 1].odMm, 'outside diameter rises at ' + C.sizes[i].nps);
  close(C.sizes[i].odMm, C.sizes[i].odIn * 25.4, 'millimetres follow the inch at ' + C.sizes[i].nps);
}
// Spot checks against both published charts.
const chart = [['1/2', 15, 0.84], ['1', 25, 1.315], ['2', 50, 2.375], ['3', 80, 3.5],
  ['4', 100, 4.5], ['6', 150, 6.625], ['8', 200, 8.625], ['10', 250, 10.75],
  ['12', 300, 12.75], ['14', 350, 14], ['24', 600, 24], ['40', 1000, 40]];
for (const [label, dn, odIn] of chart) {
  const size = byNps(label);
  assert.ok(size, 'size present: ' + label);
  run({ mode: 'nps', value: label });
  assert.equal(size.dn, dn, 'DN for NPS ' + label);
  close(size.odIn, odIn, 'outside diameter for NPS ' + label);
}
// The nominal name is not the outside diameter below NPS 14, and is from 14 up.
for (const size of C.sizes) {
  if (size.nominalIn < 14) assert.ok(size.odIn > size.nominalIn, 'OD exceeds the name at ' + size.nps);
  else close(size.odIn, size.nominalIn, 'OD equals the name at ' + size.nps);
}

// ---- Defaults: NPS 2.
const defaults = run(null);
assert.equal(defaults.mode, 'nps');
assert.equal(defaults.nps, '2');
assert.equal(defaults.dn, 50);
close(defaults.odIn, 2.375, 'default outside diameter');
close(defaults.odMm, 60.325, 'default outside diameter in mm');
assert.equal(defaults.headline, 'NPS 2 \u00b7 DN 50');
assert.equal(defaults.npsEqualsOd, false);
close(defaults.odMinusNominalIn, 0.375, 'name gap');
close(defaults.odMinusNominalMm, 9.525, 'name gap in mm');
assert.equal(defaults.enteredMm, null);
assert.equal(defaults.offsetMm, null);
assert.equal(defaults.exact, true);
assert.deepEqual(defaults.smaller, { nps: '1 1/2', dn: 40, odMm: 48.26 });
assert.deepEqual(defaults.larger, { nps: '2 1/2', dn: 65, odMm: 73.025 });

// ---- NPS parsing: mixed numbers, hyphens, decimals and the NPS prefix agree.
for (const text of ['1 1/2', '1-1/2', '1.5', '3/2', 'NPS 1 1/2']) {
  const out = run({ mode: 'nps', value: text });
  assert.equal(out.nps, '1 1/2', 'parsed: ' + text);
  assert.equal(out.dn, 40);
  close(out.odMm, 48.26, 'outside diameter for ' + text);
}

// ---- DN input matches the ISO 6708 pairings.
for (const [dn, label, odMm] of [[6, '1/8', 10.287], [15, '1/2', 21.336], [65, '2 1/2', 73.025],
  [90, '3 1/2', 101.6], [300, '12', 323.85], [1200, '48', 1219.2]]) {
  const out = run({ mode: 'dn', value: String(dn) });
  assert.equal(out.nps, label, 'DN ' + dn + ' maps to NPS ' + label);
  close(out.odMm, odMm, 'DN ' + dn + ' outside diameter');
}
assert.equal(run({ mode: 'dn', value: 'DN 50' }).nps, '2', 'a DN prefix is accepted');
assert.equal(run({ mode: 'dn', value: 100 }).nps, '4', 'a numeric DN is accepted');

// ---- Outside-diameter input: exact matches, nearest match and signed offsets.
const exactIn = run({ mode: 'od', value: '2.375', unit: 'in' });
assert.equal(exactIn.nps, '2');
close(exactIn.enteredMm, 60.325, 'inch input converted');
close(exactIn.offsetMm, 0, 'exact inch offset');
assert.equal(exactIn.exact, true);
const under = run({ mode: 'od', value: '60', unit: 'mm' });
assert.equal(under.nps, '2');
close(under.offsetMm, 0.325, 'signed offset is size minus entered');
assert.equal(under.exact, false);
const between = run({ mode: 'od', value: '200', unit: 'mm' });
assert.equal(between.nps, '8', '200 mm is closer to NPS 8 than NPS 6');
close(between.offsetMm, 19.075, '200 mm offset');
assert.equal(run({ mode: 'od', value: '60.3' }).nps, '2', 'millimetres are the default unit');
for (const size of C.sizes) {
  const back = run({ mode: 'od', value: String(size.odMm), unit: 'mm' });
  assert.equal(back.nps, size.nps, 'outside diameter reads back at ' + size.nps);
  assert.equal(back.exact, true, 'read-back is exact at ' + size.nps);
  const viaInch = run({ mode: 'od', value: String(size.odIn), unit: 'in' });
  assert.equal(viaInch.nps, size.nps, 'inch outside diameter reads back at ' + size.nps);
}

// ---- Neighbours and the ends of the table.
assert.equal(byNps('1/8').index, 0);
assert.equal(run({ mode: 'nps', value: '1/8' }).smaller, null);
assert.equal(run({ mode: 'nps', value: '48' }).larger, null);
assert.deepEqual(run({ mode: 'nps', value: '1/4' }).smaller, { nps: '1/8', dn: 6, odMm: 10.287 });
assert.deepEqual(run({ mode: 'nps', value: '1/4' }).larger, { nps: '3/8', dn: 10, odMm: 17.145 });
assert.equal(run({ mode: 'nps', value: '14' }).npsEqualsOd, true);
assert.equal(run({ mode: 'nps', value: '12' }).npsEqualsOd, false);
close(run({ mode: 'nps', value: '12' }).odMinusNominalIn, 0.75, 'NPS 12 name gap');
close(run({ mode: 'nps', value: '3 1/2' }).odIn, 4, 'NPS 3 1/2 outside diameter');

// ---- Validation.
assert.equal(failure({ mode: 'nps', value: '7' }), 'NPS 7 is not a listed size; this table covers NPS 1/8 to 48.');
assert.equal(failure({ mode: 'nps', value: '0' }), 'NPS must be a positive number, from 1/8 to 48.');
assert.equal(failure({ mode: 'nps', value: 'two' }), 'Enter the NPS size as a number, such as 2, 2.5 or 2 1/2.');
assert.equal(failure({ mode: 'nps', value: '2 1/0' }), 'Enter the NPS size as a number, such as 2, 2.5 or 2 1/2.');
assert.equal(failure({ mode: 'dn', value: '' }), 'Enter a DN size such as 50.');
assert.equal(failure({ mode: 'dn', value: '55' }), 'DN 55 is not a nominal size; the nearest is DN 50.');
assert.equal(failure({ mode: 'dn', value: '7.5' }), 'DN is a whole number, such as 50.');
assert.equal(failure({ mode: 'dn', value: 'abc' }), 'DN is a whole number, such as 50.');
assert.equal(failure({ mode: 'od', value: '', unit: 'mm' }), 'Enter an outside diameter.');
assert.equal(failure({ mode: 'od', value: 'abc', unit: 'mm' }), 'Outside diameter must be a number.');
assert.equal(failure({ mode: 'od', value: '6', unit: 'cm' }), 'Choose millimetres or inches.');
assert.equal(failure({ mode: 'od', value: '5', unit: 'mm' }), 'Enter an outside diameter from 10.287 to 1219.2 mm (NPS 1/8 to 48).');
assert.equal(failure({ mode: 'od', value: '1220', unit: 'mm' }), 'Enter an outside diameter from 10.287 to 1219.2 mm (NPS 1/8 to 48).');
assert.equal(failure({ mode: 'guess', value: '2' }), 'Choose NPS, DN or outside diameter.');
// The 0.01 mm inside each end of the range still resolves.
assert.equal(run({ mode: 'od', value: '10.29', unit: 'mm' }).nps, '1/8');
assert.equal(run({ mode: 'od', value: '1219.19', unit: 'mm' }).nps, '48');

// ---- Catalog replay: every published case agrees with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record present');
assert.equal(record.testCases.length, 28, '28 catalog cases');
const kinds = record.testCases.reduce((acc, testCase) => {
  acc[testCase.kind] = (acc[testCase.kind] || 0) + 1;
  return acc;
}, {});
assert.deepEqual(kinds, { golden: 9, boundary: 6, validation: 13 }, 'case mix');
for (const testCase of record.testCases) {
  if (testCase.expectedError) {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const result = run(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (typeof expected === 'number') {
      close(result[key], expected, testCase.name + ' ' + key);
    } else {
      assert.deepEqual(result[key], expected, testCase.name + ' ' + key);
    }
  }
}

// ---- The record stays conservative and cited.
assert.equal(record.category, 'Converters');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.method.length > 800, 'the method documents the table and limits');
assert.ok(record.guidance.length > 20 && record.guidance.length < 500, 'guidance stays short');
assert.ok(record.sources.length >= 3, 'at least three references');
for (const source of record.sources) {
  assert.ok(source.title.length > 30, 'each source names the document used');
  if (source.url) assert.match(source.url, /^https:\/\//);
}
assert.equal(record.sources.filter((source) => source.url).length, 3, 'three fetched pages are cited');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Converters').length, 73, 'Converters count');
assert.equal(catalog.tools.length, 2908, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2646, 'public tools');

// New keys and tags do not shadow another record.
const keyOwners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!keyOwners.has(folded)) keyOwners.set(folded, new Set());
    keyOwners.get(folded).add(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases)) {
  assert.deepEqual(Array.from(keyOwners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
const tagOwners = new Map();
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  for (const tag of tool.tags || []) tagOwners.set(tag, (tagOwners.get(tag) || []).concat(tool.slug));
}
for (const tag of ['nps', 'dn', 'nominal-pipe-size', 'nominal-bore', 'pipe-size', 'outside-diameter', 'asme-b36-10', 'iso-6708', 'steel-pipe']) {
  assert.equal(tagOwners.get(tag), undefined, 'tag already claimed: ' + tag);
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
// The per-tool metadata is generated from the record.
const meta = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-meta', slug + '.json'), 'utf8'));
assert.equal(meta.slug, slug);
assert.equal(meta.category, 'Converters');
assert.equal(meta.testCaseCount, 28);
assert.equal(meta.sources.length, record.sources.length);
assert.equal(meta.method, record.method);
assert.ok(meta.related.length >= 3, 'related converters are listed');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 6, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label for="mode">/.test(html) && /<label for="value"/.test(html), 'controls have visible labels');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:46px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/inputmode="decimal"/.test(html), 'a numeric keyboard is offered on touch');
assert.ok(/\[hidden\]\{display:none!important\}/.test(html), 'the hidden mode field really hides');
assert.equal((html.match(/<option value="/g) || []).length, 5, 'three modes and two units in the pickers');
for (const mode of ['nps', 'dn', 'od']) assert.ok(html.includes('<option value="' + mode + '"'), 'mode present: ' + mode);
assert.ok(html.includes('ASME B36.10M') && html.includes('ISO 6708'), 'the note names both standards');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('NPS and DN pipe sizes: 32 published sizes, 28 catalog cases and the page contract pass');
