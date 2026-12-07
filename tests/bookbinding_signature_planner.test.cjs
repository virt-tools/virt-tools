/* Regression checks for the bookbinding signature core, its catalog cases and
   the page's offline, no-storage contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'bookbinding-signature-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* bookbinding-signature-core:start */');
const end = html.indexOf('/* bookbinding-signature-core:end */');
assert.ok(start > -1 && end > start, 'bookbinding signature core markers missing');
const core = html.slice(start, end + '/* bookbinding-signature-core:end */'.length);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = BookbindingSignatureCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const plan = (options) => plain(C.plan(options));
const failure = (options) => {
  try {
    plan(options);
  } catch (error) {
    return error.message;
  }
  return null;
};

const base = { unit: 'mm', pages: 160, pagesPerSignature: 16, caliper: 0.1, spineLength: 210, stations: 5, inset: 15 };

// ---- Units and field contract.
assert.deepEqual(Object.keys(plain(C.UNITS)).sort(), ['in', 'mm']);
assert.deepEqual(plain(C.FIELDS), ['pages', 'pagesPerSignature', 'caliper', 'spineLength', 'stations', 'inset']);
assert.deepEqual(Object.keys(plain(C.WHOLE_FIELDS)).sort(), ['pages', 'pagesPerSignature', 'stations']);
for (const unit of ['mm', 'in']) {
  const spec = plain(C.UNITS)[unit];
  assert.equal(spec.label, unit);
  assert.equal(spec.other, unit === 'mm' ? 'in' : 'mm');
  for (const key of ['caliper', 'spineLength', 'inset']) {
    const range = spec.bounds[key];
    assert.ok(Array.isArray(range) && range.length === 2, unit + ' ' + key + ' bounds');
    assert.ok(range[0] < range[1], unit + ' ' + key + ' bounds ordered');
    assert.ok(range[0] > 0, unit + ' ' + key + ' lower bound is positive');
  }
  for (const key of Object.keys(plain(C.WHOLE_FIELDS))) {
    assert.ok(!spec.bounds[key], unit + ' ' + key + ' must not depend on the unit');
  }
}
assert.ok(Math.abs(plain(C.UNITS).in.otherFactor - 25.4) < 1e-12, 'inches convert back to millimetres');

// ---- The documented construction, checked by hand on the default block.
const a5 = plan(base);
assert.equal(a5.signatures, 10);
assert.equal(a5.sheetsPerSignature, 8);   // 16 pages / 2 pages per sheet
assert.equal(a5.sheetsNeeded, 80);        // 160 pages / 2
assert.equal(a5.sheetsUsed, 80);
assert.equal(a5.blankPages, 0);
assert.equal(a5.blockThickness, 8);       // 80 * 0.1 mm
assert.equal(a5.signatureThickness, 0.8); // 8 * 0.1 mm
assert.equal(a5.spacing, 45);             // (210 - 2 * 15) / 4
assert.deepEqual(a5.positions, [15, 60, 105, 150, 195]);
assert.equal(a5.lastInset, 15);
assert.equal(a5.precision, 2);
assert.equal(a5.blockThicknessOther, 0.315); // 8 mm in inches

// ---- One signature is short, so the missing leaves become blanks to add.
const short = plan(Object.assign({}, base, { pages: 150 }));
assert.equal(short.sheetsNeeded, 75);
assert.equal(short.signatures, 10);   // ceil(75 / 8)
assert.equal(short.sheetsUsed, 80);
assert.equal(short.blankPages, 10);   // 2 * 80 - 150

// ---- Odd page counts round up to whole sheets.
const odd = plan(Object.assign({}, base, { pages: 7 }));
assert.equal(odd.sheetsNeeded, 4);    // ceil(7 / 2)
assert.equal(odd.signatures, 1);
assert.equal(odd.sheetsUsed, 8);
assert.equal(odd.blankPages, 9);      // 16 printed page slots - 7 pages

// ---- Every result satisfies the identities the page text states.
const cases = [
  base,
  { unit: 'mm', pages: 150, pagesPerSignature: 16, caliper: 0.1, spineLength: 210, stations: 5, inset: 15 },
  { unit: 'mm', pages: 64, pagesPerSignature: 8, caliper: 0.12, spineLength: 200, stations: 3, inset: 10 },
  { unit: 'mm', pages: 100, pagesPerSignature: 4, caliper: 0.2, spineLength: 240, stations: 7, inset: 12 },
  { unit: 'mm', pages: 100, pagesPerSignature: 6, caliper: 0.1, spineLength: 210, stations: 5, inset: 15 },
  { unit: 'mm', pages: 4, pagesPerSignature: 4, caliper: 0.6, spineLength: 50, stations: 3, inset: 5 },
  { unit: 'mm', pages: 2000, pagesPerSignature: 64, caliper: 0.02, spineLength: 500, stations: 9, inset: 5 },
  { unit: 'mm', pages: 999, pagesPerSignature: 16, caliper: 0.1, spineLength: 210, stations: 5, inset: 15 },
  { unit: 'mm', pages: 128, pagesPerSignature: 16, caliper: 0.09, spineLength: 210, stations: 7, inset: 7.5 },
  { unit: 'in', pages: 200, pagesPerSignature: 16, caliper: 0.004, spineLength: 9.5, stations: 3, inset: 0.5 },
  { unit: 'in', pages: 160, pagesPerSignature: 16, caliper: 0.0039, spineLength: 8.27, stations: 5, inset: 0.59 },
  { unit: 'in', pages: 12, pagesPerSignature: 4, caliper: 0.005, spineLength: 11, stations: 5, inset: 0.75 }
];
const EPS = 1e-9;
for (const options of cases) {
  const r = plan(options);
  const pages = Number(options.pages);
  const per = Number(options.pagesPerSignature);
  const caliper = Number(options.caliper);
  const spine = Number(options.spineLength);
  const inset = Number(options.inset);
  const tolerance = Math.pow(10, -r.precision) / 2 + 1e-9;
  assert.equal(r.sheetsNeeded, Math.ceil(pages / 2), 'sheets needed');
  assert.equal(r.sheetsPerSignature, per / 2, 'sheets per signature');
  assert.equal(r.signatures, Math.ceil(r.sheetsNeeded / r.sheetsPerSignature), 'signatures');
  assert.equal(r.sheetsUsed, r.signatures * r.sheetsPerSignature, 'sheets used');
  assert.equal(r.blankPages, r.sheetsUsed * 2 - pages, 'blank pages');
  assert.ok(r.blankPages >= 0, 'blanks cannot be negative');
  assert.ok(r.blankPages < 2 * r.sheetsPerSignature, 'blanks stay inside the last signature');
  assert.ok(Math.abs(r.blockThickness - r.sheetsUsed * caliper) <= tolerance, 'block thickness');
  assert.ok(Math.abs(r.signatureThickness - r.sheetsPerSignature * caliper) <= tolerance, 'signature thickness');
  assert.equal(r.positions.length, r.stations, 'one position per station');
  assert.ok(Math.abs(r.positions[0] - inset) <= tolerance, 'first station at the head inset');
  assert.ok(Math.abs(r.positions[r.positions.length - 1] - (spine - inset)) <= tolerance, 'last station at the tail inset');
  for (let i = 1; i < r.positions.length; i += 1) {
    assert.ok(r.positions[i] > r.positions[i - 1], 'stations increase down the spine');
    assert.ok(Math.abs(r.positions[i] - r.positions[i - 1] - (r.positions[1] - r.positions[0])) <= 2 * tolerance + 1e-6, 'even spacing');
  }
  assert.ok(Math.abs(r.spacing * (r.stations - 1) - (spine - 2 * inset)) <= tolerance * (r.stations - 1) + 1e-9, 'spacing covers the gap');
  assert.ok(Math.abs(r.lastInset - inset) <= 2 * tolerance + 1e-6, 'the two end insets agree');
  assert.ok(Math.abs((spine - r.positions[r.positions.length - 1]) - r.lastInset) <= 2 * tolerance + 1e-6, 'lastInset is measured from the tail');
}

// ---- The same book measured both ways lands on the same physical thickness.
for (const book of [
  { pages: 160, pagesPerSignature: 16, caliper: 0.1, spineLength: 210, stations: 5, inset: 15 },
  { pages: 84, pagesPerSignature: 8, caliper: 0.12, spineLength: 148, stations: 3, inset: 8 }
]) {
  const metric = plan(Object.assign({ unit: 'mm' }, book));
  const imperial = plan({
    unit: 'in',
    pages: book.pages,
    pagesPerSignature: book.pagesPerSignature,
    caliper: book.caliper / 25.4,
    spineLength: book.spineLength / 25.4,
    stations: book.stations,
    inset: book.inset / 25.4
  });
  assert.equal(imperial.signatures, metric.signatures, 'signatures agree across units');
  assert.equal(imperial.sheetsUsed, metric.sheetsUsed, 'sheets agree across units');
  assert.equal(imperial.blankPages, metric.blankPages, 'blanks agree across units');
  assert.ok(Math.abs(imperial.blockThickness * 25.4 - metric.blockThickness) < 0.02, 'thickness agrees across units');
  for (let i = 0; i < metric.positions.length; i += 1) {
    assert.ok(Math.abs(imperial.positions[i] * 25.4 - metric.positions[i]) < 0.05, 'station ' + i + ' agrees across units');
  }
}

// ---- Whole-number fields accept padded integers and refuse fractions.
assert.equal(plan(Object.assign({}, base, { pages: '0160' })).pages, 160);
assert.equal(plan(Object.assign({}, base, { stations: '03' })).stations, 3);
for (const bad of ['1.5', '2e1', '-5', '+5', 'abc', '  ', 'NaN', 'Infinity', '0x10', '']) {
  assert.ok(failure(Object.assign({}, base, { pages: bad })), 'pages refuses ' + JSON.stringify(bad));
}

// ---- Errors name the failing field, its bounds or the broken rule.
assert.equal(failure({ unit: 'mm', pages: '', pagesPerSignature: 16, caliper: 0.1, spineLength: 210, stations: 5, inset: 15 }),
  'Page count must be a whole number from 4 to 2000.');
assert.equal(failure({ unit: 'mm' }), 'Page count must be a whole number from 4 to 2000.');
assert.equal(failure({}), 'Page count must be a whole number from 4 to 2000.');
assert.equal(failure(Object.assign({}, base, { unit: 'cm' })), 'Choose millimetres or inches.');
assert.equal(failure(Object.assign({}, base, { pagesPerSignature: 15 })),
  'Pages per signature must be even, because every sheet holds two pages.');
assert.equal(failure(Object.assign({}, base, { stations: 4 })),
  'Choose an odd number of sewing stations, so one sits in the middle of the spine.');
assert.equal(failure(Object.assign({}, base, { caliper: 0 })), 'Paper thickness must be a number from 0.02 to 0.6 mm.');
assert.equal(failure(Object.assign({}, base, { spineLength: 40 })), 'Spine length must be a number from 50 to 500 mm.');
assert.equal(failure(Object.assign({}, base, { spineLength: 50, inset: 30 })),
  'The end insets take 60 mm of a 50 mm spine; lower the inset or lengthen the spine.');
for (const [key, value, message] of [
  ['pages', 3, 'Page count must be a whole number from 4 to 2000.'],
  ['pages', 2001, 'Page count must be a whole number from 4 to 2000.'],
  ['pagesPerSignature', 2, 'Pages per signature must be a whole number from 4 to 64.'],
  ['pagesPerSignature', 66, 'Pages per signature must be a whole number from 4 to 64.'],
  ['stations', 2, 'Sewing stations must be a whole number from 3 to 9.'],
  ['stations', 10, 'Sewing stations must be a whole number from 3 to 9.'],
  ['caliper', 0.019, 'Paper thickness must be a number from 0.02 to 0.6 mm.'],
  ['spineLength', 500.5, 'Spine length must be a number from 50 to 500 mm.'],
  ['inset', 4.5, 'End inset must be a number from 5 to 60 mm.']
]) {
  assert.equal(failure(Object.assign({}, base, { [key]: value })), message, key + ' out of range');
}
// The inch bounds are the same physical limits.
assert.ok(failure({ unit: 'in', pages: 160, pagesPerSignature: 16, caliper: 0.03, spineLength: 8, stations: 5, inset: 0.5 }));
assert.ok(failure({ unit: 'in', pages: 160, pagesPerSignature: 16, caliper: 0.004, spineLength: 1.5, stations: 5, inset: 0.5 }));
assert.ok(failure({ unit: 'in', pages: 160, pagesPerSignature: 16, caliper: 0.004, spineLength: 8, stations: 5, inset: 3 }));

// ---- The page must not reach the network, store data or inject markup.
assert.ok(!/https?:\/\//.test(html), 'page references an external URL');
assert.ok(!/localStorage|sessionStorage|indexedDB|fetch\(|XMLHttpRequest/.test(html), 'page uses storage or network APIs');
assert.ok(!/\son[a-z]+\s*=/i.test(html.replace(/<script[\s\S]*?<\/script>/g, '')), 'page uses inline event handlers');
assert.ok(!/innerHTML/.test(html), 'page injects markup strings');
assert.ok(!/\beval\(|new Function/.test(html), 'page evaluates strings');
assert.ok(/<form id="signature-form"/.test(html), 'page has a form');
assert.ok(/type="submit"/.test(html), 'page has a submit button');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/<h1>Bookbinding Signature Planner<\/h1>/.test(html), 'page heading');
for (const id of ['unit', 'pages', 'ppersig', 'caliper', 'spine', 'stations', 'inset']) {
  assert.ok(new RegExp('for="' + id + '"').test(html), 'label for ' + id);
  assert.ok(new RegExp('id="' + id + '"').test(html), 'control ' + id);
}
assert.ok(/name="viewport"/.test(html), 'viewport');
// Every element the page script looks up must exist in the markup.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 16, 'the page looks up its controls');
for (const id of requestedIds) {
  assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
}
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');

// ---- Reset must restore every field the core reads, under the core's own names.
const defaultsMatch = html.match(/var defaults = \{([^}]*)\}/);
assert.ok(defaultsMatch, 'the page declares defaults');
const defaultKeys = [...defaultsMatch[1].matchAll(/([A-Za-z]+)\s*:/g)]
  .map((match) => match[1])
  .filter((key) => key !== 'unit')
  .sort();
assert.deepEqual(defaultKeys, plain(C.FIELDS).slice().sort(), 'defaults cover every core field by its core name');

// ---- Catalog record and its cases must agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Bookbinding Signature Planner');
assert.equal(record.category, 'Crafts & Hobbies');
assert.equal(record.subcategory, 'Planning');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.ok(record.method.includes('browser'), 'method documents local execution');
assert.ok(record.description.length > 80, 'description is descriptive');
assert.deepEqual(record.sources, [], 'bespoke arithmetic carries no invented citation');
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(record.testCases.length, 28, 'catalog case count');
assert.equal(kinds('golden'), 10, 'ten golden cases');
assert.equal(kinds('boundary'), 4, 'four boundary cases');
assert.equal(kinds('validation'), 14, 'fourteen validation cases');
for (const testCase of record.testCases) {
  const { input, expected } = testCase;
  if (expected.error) {
    assert.equal(failure(input), expected.error, testCase.name);
    continue;
  }
  const result = plan(input);
  for (const [key, value] of Object.entries(expected)) {
    assert.equal(result[key], value, testCase.name + ' ' + key);
  }
}

// The new record's slug, name and aliases must not collide with any other record.
const keyOwners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!keyOwners.has(folded)) keyOwners.set(folded, new Set());
    keyOwners.get(folded).add(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases || [])) {
  const owners = keyOwners.get(String(key).toLowerCase());
  assert.deepEqual([...owners], [slug], 'catalog key is unique: ' + key);
}

// ---- The audit ledger carries exactly one pending row for the new page.
const ledger = JSON.parse(fs.readFileSync(path.join(root, 'data/individual-tool-audit.json'), 'utf8'));
const rows = ledger.tools.filter((row) => row.slug === slug);
assert.equal(rows.length, 1, 'one ledger row');
assert.equal(rows[0].status, 'pending');
assert.equal(ledger.total, ledger.tools.length, 'ledger total matches its rows');

console.log('bookbinding signature planner: all checks passed');
