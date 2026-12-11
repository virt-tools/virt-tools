/* Leaching fraction: parsing and validation, the FAO 29 leaching requirement
   and applied-depth relations, unit handling, catalog replay and page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'leaching-fraction-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* leaching-core:start */';
const endMarker = '/* leaching-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = LeachingCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog entry missing');
assert.equal(catalog.tools.length, 2880, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2619, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Environment').length, 72, 'Environment count');
assert.equal(entry.testCases.length, 20, 'the full case set is recorded');

const close = (actual, expected, message) => {
  assert.ok(Number.isFinite(actual), message + ': not a finite number');
  assert.ok(Math.abs(actual - expected) < 1e-9, message + ': ' + actual + ' vs ' + expected);
};
const base = { ecw: '1.2', ece: '2.5', et: '800' };

// ---- Exported contract.
assert.deepEqual(JSON.parse(JSON.stringify(C.ECW_LIMITS)), { min: 0.05, max: 10 });
assert.deepEqual(JSON.parse(JSON.stringify(C.ECE_LIMITS)), { min: 0.2, max: 30 });
assert.deepEqual(JSON.parse(JSON.stringify(C.ET_LIMITS)), { min: 1, max: 3048 });
assert.equal(C.MM_PER_INCH, 25.4);
assert.equal(C.parseNumber(' 12.5 ', 'value'), 12.5);
assert.equal(C.parseNumber('12,5', 'value'), 12.5);
assert.equal(C.parseNumber('1e2', 'value'), 100);
assert.equal(C.round(0.10619469, 3), 0.106, 'rounding is half up');
assert.equal(C.show(10.6, 1), '10.6');
assert.equal(C.show(10, 1), '10');
assert.equal(C.group(3048), '3,048');
assert.equal(C.depth(800, 'mm'), '800 mm');
assert.equal(C.depth(25.4, 'in'), '1 in');
assert.equal(C.depth(53.98, 'in'), '2.1 in');

// ---- The published FAO 29 example and its applied-depth relation.
const fao = C.calculate(base);
assert.equal(fao.big, '10.6%');
assert.equal(fao.fractionText, '0.106', '1.2 / (5 x 2.5 - 1.2) = 0.106');
assert.equal(fao.etText, '800 mm');
assert.equal(fao.appliedText, '895 mm', '800 / (1 - 0.106) = 895');
assert.equal(fao.leachedText, '95 mm');
assert.equal(fao.extraText, '11.9%');
assert.equal(fao.ratioText, '1.12');
assert.equal(fao.ecwText, '1.2 dS/m');
assert.equal(fao.eceText, '2.5 dS/m');
assert.equal(fao.rows.length, 8);
assert.deepEqual(JSON.parse(JSON.stringify(fao.rows.map((row) => row[0]))), [
  'Leaching fraction', 'Crop water use', 'Applied water needed',
  'Water passing below the root zone', 'Applied water above crop use',
  'Applied water per unit of crop use', 'Irrigation water salinity', 'Target root-zone salinity'
]);
close(fao.fraction, 1.2 / (5 * 2.5 - 1.2), 'the fraction is ECw over (5 ECe - ECw)');
close(fao.applied, 800 / (1 - fao.fraction), 'applied water follows ET / (1 - LR)');
close(fao.leached, fao.applied - 800, 'the leached depth is applied minus crop use');
assert.equal(fao.warning, null);
assert.equal(fao.note, null, 'a tenth is not below the note threshold');
assert.ok(/Below 10 percent/.test(C.calculate({ ecw: '0.5', ece: '4', et: '600' }).note), 'a small fraction is noted, not warned');

const full = C.calculate({ ecw: '1.2', ece: '1.7', et: '800' });
assert.equal(full.big, '16.4%');
assert.equal(full.appliedText, '957 mm');
assert.equal(full.leachedText, '157 mm');

const tight = C.calculate({ ecw: '4', ece: '4.2', et: '300' });
assert.ok(/More than a fifth/.test(tight.warning), 'a large fraction warns about drainage');
assert.equal(tight.note, null);

// ---- A larger root-zone target lowers the fraction; a larger water salinity
// raises it; applied water always covers crop use; the fraction stays below 25%.
let previous = Infinity;
for (const ece of [1, 2, 4, 8, 16, 30]) {
  const result = C.calculate({ ecw: '0.8', ece: String(ece), et: '600' });
  assert.ok(result.fraction < previous, 'the fraction falls as ECe rises at ' + ece);
  assert.ok(result.fraction > 0 && result.fraction < 0.25, 'the fraction stays in (0, 0.25)');
  assert.ok(result.applied >= 600, 'applied water covers crop use');
  previous = result.fraction;
}
previous = 0;
for (const ecw of [0.05, 0.2, 0.5, 1, 2, 5, 9.9]) {
  const result = C.calculate({ ecw: String(ecw), ece: '30', et: '600' });
  assert.ok(result.fraction > previous, 'the fraction rises with ECw at ' + ecw);
  previous = result.fraction;
}

// ---- Millimetres and inches describe the same water balance.
for (const mm of ['25.4', '100', '250', '800', '1200', '3048']) {
  const metric = C.calculate({ ecw: '1.2', ece: '2.5', et: mm, unit: 'mm' });
  const imperial = C.calculate({ ecw: '1.2', ece: '2.5', et: String(Number(mm) / 25.4), unit: 'in' });
  close(imperial.et, metric.et, 'ET converts to the same depth at ' + mm);
  close(imperial.applied, metric.applied, 'applied depth is unit independent at ' + mm);
  assert.match(imperial.appliedText, / in$/, 'inches are labelled');
}

// ---- Seeded trials against a water-balance oracle: recover ECe from the
// fraction, and check that the leached share of applied water is that fraction.
const seeded = (() => {
  let state = 202612010217;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
})();
for (let trial = 0; trial < 200; trial += 1) {
  const ecw = 0.05 + seeded() * 9.95;
  const ece = ecw + 0.01 + seeded() * (30 - ecw - 0.01);
  const et = 1 + seeded() * 3047;
  const result = C.calculate({ ecw: String(ecw), ece: String(ece), et: String(et) });
  close(result.fraction, ecw / (5 * ece - ecw), 'trial ' + trial + ': fraction');
  close((ecw / result.fraction + ecw) / 5, ece, 'trial ' + trial + ': ECe recovered from the fraction');
  close(result.applied, et / (1 - result.fraction), 'trial ' + trial + ': applied depth');
  close(result.leached / result.applied, result.fraction, 'trial ' + trial + ': leached share');
  close(result.applied - result.leached, result.et, 'trial ' + trial + ': water balance closes');
  assert.ok(result.et >= 1 && result.et <= 3048, 'trial ' + trial + ': crop use stays in range');
}

// ---- Refusals.
const refusal = (spec) => {
  try { C.calculate(spec); } catch (error) { return { message: error.message, field: error.field }; }
  return null;
};
assert.equal(refusal({ ecw: '', ece: '2.5', et: '800' }).message, 'Enter a number for the irrigation water salinity.');
assert.equal(refusal({ ecw: 'abc', ece: '2.5', et: '800' }).field, 'ecw');
assert.equal(refusal({ ecw: '0', ece: '2.5', et: '800' }).message, 'The irrigation water salinity must be between 0.05 and 10 dS/m.');
assert.equal(refusal({ ecw: '1.2', ece: '0.1', et: '800' }).field, 'ece');
assert.equal(refusal({ ecw: '1.2', ece: '2.5', et: '0' }).field, 'et');
assert.equal(refusal({ ecw: '2', ece: '2', et: '800' }).message, 'The root-zone salinity target must be above the irrigation water salinity.');

// ---- Catalog record, uniqueness and every canonical case.
const others = catalog.tools.filter((tool) => tool.slug !== slug);
const folded = new Set();
for (const tool of others) {
  folded.add(tool.slug);
  folded.add(tool.name.toLowerCase());
  for (const alias of tool.aliases || []) folded.add(alias.toLowerCase());
}
assert.ok(!folded.has(entry.slug), 'slug collides');
assert.ok(!folded.has(entry.name.toLowerCase()), 'name collides');
for (const alias of entry.aliases) assert.ok(!folded.has(alias.toLowerCase()), 'alias collides: ' + alias);
assert.equal(entry.category, 'Environment');
assert.equal(entry.subcategory, 'Estimation & calculation');
assert.equal(entry.risk, 'moderate');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.reviewedAt, null);
assert.equal(entry.listed, true);
assert.equal(entry.sources.length, 2, 'two published sources');
assert.ok(entry.sources.every((source) => /^https:\/\//.test(source.url)), 'sources are https');
assert.ok(entry.sources.some((source) => source.url.includes('fao.org/4/t0234e')), 'FAO 29 is cited');
assert.ok(entry.method.length > 900, 'method explains the equations and assumptions');
assert.ok(entry.tags.includes('salinity') && entry.tags.includes('irrigation'));
assert.ok(!/https?:\/\//.test(entry.description), 'no links in the description');

for (const testCase of entry.testCases) {
  const label = testCase.name;
  if (testCase.kind === 'validation') {
    const caught = refusal(testCase.input);
    assert.ok(caught, label + ': expected a refusal');
    assert.equal(caught.message, testCase.expected.expectedError, label + ': wrong message');
    assert.equal(caught.field, testCase.expected.expectedField, label + ': wrong field');
    continue;
  }
  const result = C.calculate(testCase.input);
  for (const [key, value] of Object.entries(testCase.expected)) {
    assert.equal(result[key], value, label + ': ' + key);
  }
  assert.equal(result.rows.length, 8, label + ': eight result rows');
}

// ---- Page contract.
assert.match(html, /<html lang="en">/);
assert.match(html, /name="viewport"/);
assert.match(html, /href="\/assets\/style\.css"/);
assert.match(html, /<script src="\/assets\/app\.js"><\/script>/);
assert.match(html, /<div id="site-header"><\/div>/);
assert.match(html, /<h1>Leaching Fraction Calculator<\/h1>/);
assert.equal((html.match(/<h1>/g) || []).length, 1);
assert.ok(!/\beval\s*\(/.test(html), 'eval is not allowed');
assert.ok(!/new\s+Function\s*\(/.test(html), 'new Function is not allowed');
assert.ok(!/\.innerHTML\s*=/.test(html), 'innerHTML is not allowed');
assert.ok(!/XMLHttpRequest|fetch\(|sendBeacon|WebSocket/.test(html), 'no network calls');
assert.ok(!/onclick=|onsubmit=|oninput=/.test(html), 'no inline event handler attributes');
const pageUrls = (html.match(/https?:\/\/[^\s"'<>]+/g) || []).filter((url) => !url.includes('www.w3.org'));
assert.deepEqual(pageUrls, [], 'page markup is offline');
for (const id of ['ecw', 'ece', 'et', 'et-unit']) {
  assert.ok(html.includes('for="' + id + '"') && html.includes('id="' + id + '"'), 'control ' + id);
}
for (const id of ['err', 'big', 'sub', 'rows', 'warn', 'note', 'et-unit-label']) {
  assert.ok(html.includes('id="' + id + '"'), 'container ' + id);
}
assert.equal((html.match(/<option value="/g) || []).length, 2, 'millimetres and inches');
assert.ok(html.includes('value="mm"') && html.includes('value="in"'));
assert.match(html, /role="alert"/);
assert.match(html, /aria-live="polite"/);
assert.ok(!/<button(?![^>]*\btype=)/.test(html), 'every button declares a type');
assert.ok(!/\bsrc="\/(?!assets\/)/.test(html), 'only shared assets are loaded');
const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'no duplicate ids');

console.log(slug + ': ' + entry.testCases.length + ' catalog cases replayed');
