/* Porous absorber thickness: parsing and validation, the quarter-wavelength
   relation, air-gap handling, unit conversion, catalog replay and page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'porous-absorber-thickness-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* absorber-core:start */';
const endMarker = '/* absorber-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = AbsorberCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog entry missing');
assert.equal(catalog.tools.length, 2790, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2529, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Audio').length, 69, 'Audio count');
assert.equal(entry.testCases.length, 20, 'the full case set is recorded');

const close = (actual, expected, message, tolerance) => {
  const limit = tolerance == null ? 1e-9 : tolerance;
  assert.ok(Number.isFinite(actual), message + ': not a finite number');
  assert.ok(Math.abs(actual - expected) < limit, message + ': ' + actual + ' vs ' + expected);
};
const base = { freq: '500', thickness: '100', gap: '0', unit: 'mm' };

// ---- Exported contract.
assert.equal(C.SPEED_OF_SOUND, 343);
assert.deepEqual(JSON.parse(JSON.stringify(C.FREQ_LIMITS)), { min: 20, max: 1000 });
assert.deepEqual(JSON.parse(JSON.stringify(C.THICKNESS_LIMITS)), { min: 10, max: 600 });
assert.deepEqual(JSON.parse(JSON.stringify(C.GAP_LIMITS)), { min: 0, max: 600 });
assert.equal(C.MM_PER_INCH, 25.4);
assert.equal(C.parseNumber(' 12.5 ', 'value'), 12.5);
assert.equal(C.parseNumber('12,5', 'value'), 12.5);
assert.equal(C.parseNumber('1e2', 'value'), 100);
assert.equal(C.round(171.45, 1), 171.5, 'rounding is half up');
assert.equal(C.show(10.6, 1), '10.6');
assert.equal(C.show(10, 1), '10');
assert.equal(C.group(4288), '4,288');
assert.equal(C.length(100, 'mm'), '100 mm');
assert.equal(C.length(25.4, 'in'), '1 in');
assert.equal(C.length(343, 'in'), '13.5 in');
assert.equal(C.hertz(857.5), '858 Hz');
assert.equal(C.hertz(62.5), '62.5 Hz');
assert.equal(C.hertz(1000), '1,000 Hz');

// ---- The quarter-wavelength relation and the published examples.
const defaultCase = C.calculate(base);
assert.equal(defaultCase.big, '172 mm');
assert.equal(defaultCase.requiredText, '172 mm');
assert.equal(defaultCase.effectiveText, '100 mm');
assert.equal(defaultCase.shortfallText, '72 mm');
assert.equal(defaultCase.peakText, '858 Hz');
assert.equal(defaultCase.rows.length, 7);
assert.deepEqual(JSON.parse(JSON.stringify(defaultCase.rows.map((row) => row[0]))), [
  'Quarter-wave depth needed', 'Wavelength at 500 Hz', 'Panel thickness',
  'Air gap behind the panel', 'Effective depth (panel + gap)',
  'Peak absorption of this build', 'Extra depth for the target'
]);
close(defaultCase.requiredMm, 343 * 1000 / (4 * 500), 'a 500 Hz quarter wavelength is 171.5 mm', 0.06);
close(defaultCase.peakHz, 343 / (4 * 0.1), 'a 100 mm layer peaks near 858 Hz', 0.06);
close(defaultCase.wavelengthM, 343 / 500, 'the 500 Hz wavelength is 0.686 m', 0.0006);
assert.equal(defaultCase.warning, null);
assert.equal(defaultCase.note, null);

const bass = C.calculate({ freq: '125', thickness: '100', gap: '0' });
assert.equal(bass.big, '686 mm', '125 Hz needs 686 mm at a quarter wavelength');
assert.ok(/far above the 125 Hz target/.test(bass.warning), 'a thin panel far from its peak warns');
assert.equal(bass.note, null);

const gapped = C.calculate({ freq: '63', thickness: '200', gap: '100' });
assert.equal(gapped.effectiveMm, 300, 'the gap adds to the effective depth');
assert.ok(/gap counts toward the effective depth/.test(gapped.note));
assert.equal(gapped.big, '1,361 mm');

const exact = C.calculate({ freq: '250', thickness: '243', gap: '100' });
assert.equal(exact.shortfallMm, 0);
assert.equal(exact.spareMm, 0);
assert.equal(exact.shortfallText, 'none, exactly at the quarter-wave depth');
assert.ok(/already reaches the quarter-wave depth/.test(exact.note));

// ---- Deeper builds peak lower; higher targets need less depth.
let previousPeak = Infinity;
for (const thickness of ['10', '50', '100', '200', '400', '600']) {
  const result = C.calculate({ freq: '100', thickness, gap: '0' });
  assert.ok(result.peakHz < previousPeak, 'the peak falls as the build deepens at ' + thickness);
  close(result.peakHz, 343 / (4 * result.effectiveMm / 1000), 'peak follows c / 4d', 0.06);
  previousPeak = result.peakHz;
}
let previousDepth = Infinity;
for (const freq of [20, 31.5, 63, 125, 250, 500, 1000]) {
  const result = C.calculate({ freq: String(freq), thickness: '100', gap: '0' });
  assert.ok(result.requiredMm < previousDepth, 'the required depth falls as frequency rises at ' + freq);
  close(result.requiredMm, 343 * 1000 / (4 * freq), 'depth follows c / 4f', 0.06);
  previousDepth = result.requiredMm;
}

// ---- Millimetres and inches describe the same physical depth.
for (const mm of ['10', '25.4', '101.6', '152.4', '300', '600']) {
  const metric = C.calculate({ freq: '250', thickness: mm, gap: '0', unit: 'mm' });
  const imperial = C.calculate({ freq: '250', thickness: String(Number(mm) / 25.4), gap: '0', unit: 'in' });
  close(imperial.effectiveMm, metric.effectiveMm, 'thickness converts at ' + mm, 0.06);
  close(imperial.peakHz, metric.peakHz, 'the peak is unit independent at ' + mm, 0.06);
  assert.match(imperial.big, / in$/, 'inches are labelled');
}

// ---- Seeded trials against the quarter-wavelength oracle.
const seeded = (() => {
  let state = 202612010310;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
})();
for (let trial = 0; trial < 200; trial += 1) {
  const freq = 20 + seeded() * 980;
  const thickness = 10 + seeded() * 590;
  const gap = seeded() * 600;
  const result = C.calculate({
    freq: String(freq), thickness: String(thickness), gap: String(gap), unit: 'mm'
  });
  close(result.requiredMm, 343 * 1000 / (4 * freq), 'trial ' + trial + ': quarter-wave depth', 0.06);
  close(result.wavelengthM, 343 / freq, 'trial ' + trial + ': wavelength', 0.0011);
  close(result.effectiveMm, thickness + gap, 'trial ' + trial + ': effective depth', 0.06);
  close(result.peakHz, 343 / (4 * (thickness + gap) / 1000), 'trial ' + trial + ': build peak', 0.06);
  close(result.shortfallMm, Math.max(0, 343 * 1000 / (4 * freq) - (thickness + gap)),
    'trial ' + trial + ': shortfall', 0.11);
  close(result.spareMm, Math.max(0, (thickness + gap) - 343 * 1000 / (4 * freq)),
    'trial ' + trial + ': spare depth', 0.11);
  assert.ok(result.shortfallMm === 0 || result.spareMm === 0, 'trial ' + trial + ': one side is zero');
  assert.equal(result.rows.length, 7, 'trial ' + trial + ': seven result rows');
  assert.match(result.big, / (mm|in)$/, 'trial ' + trial + ': a depth is shown');
}

// ---- Refusals.
const refusal = (spec) => {
  try { C.calculate(spec); } catch (error) { return { message: error.message, field: error.field }; }
  return null;
};
assert.equal(refusal({ freq: '', thickness: '100', gap: '0' }).message, 'Enter a number for the target frequency.');
assert.equal(refusal({ freq: 'low', thickness: '100', gap: '0' }).field, 'freq');
assert.equal(refusal({ freq: '10', thickness: '100', gap: '0' }).message, 'The target frequency must be between 20 and 1,000 Hz.');
assert.equal(refusal({ freq: '1001', thickness: '100', gap: '0' }).field, 'freq');
assert.equal(refusal({ freq: '500', thickness: '9', gap: '0' }).field, 'thickness');
assert.equal(refusal({ freq: '500', thickness: '100', gap: '-1' }).message, 'The air gap must be between 0 and 600 mm (0 to 24 inches).');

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
assert.equal(entry.category, 'Audio');
assert.equal(entry.subcategory, 'Estimation & calculation');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.reviewedAt, null);
assert.equal(entry.listed, true);
assert.equal(entry.sources.length, 2, 'two published sources');
assert.ok(entry.sources.every((source) => /^https:\/\//.test(source.url)), 'sources are https');
assert.ok(entry.sources.some((source) => source.url.includes('commercial-acoustics.com')), 'the quarter-wavelength rule is cited');
assert.ok(entry.sources.some((source) => source.url.includes('en.wikipedia.org/wiki/Bass_trap')), 'the porous bass trap depth is cited');
assert.ok(entry.method.length > 900, 'method explains the equations and assumptions');
assert.ok(entry.tags.includes('bass-trap') && entry.tags.includes('quarter-wavelength'));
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
    if (key === 'warn') assert.equal(result.warning !== null, value, label + ': warning state');
    else if (key === 'note') assert.equal(result.note !== null, value, label + ': note state');
    else assert.equal(result[key], value, label + ': ' + key);
  }
  assert.equal(result.rows.length, 7, label + ': seven result rows');
}

// ---- Page contract.
assert.match(html, /<html lang="en">/);
assert.match(html, /name="viewport"/);
assert.match(html, /href="\/assets\/style\.css"/);
assert.match(html, /<script src="\/assets\/app\.js"><\/script>/);
assert.match(html, /<div id="site-header"><\/div>/);
assert.match(html, /<h1>Porous Absorber Thickness Calculator<\/h1>/);
assert.equal((html.match(/<h1>/g) || []).length, 1);
assert.ok(!/\beval\s*\(/.test(html), 'eval is not allowed');
assert.ok(!/new\s+Function\s*\(/.test(html), 'new Function is not allowed');
assert.ok(!/\.innerHTML\s*=/.test(html), 'innerHTML is not allowed');
assert.ok(!/XMLHttpRequest|fetch\(|sendBeacon|WebSocket/.test(html), 'no network calls');
assert.ok(!/onclick=|onsubmit=|oninput=/.test(html), 'no inline event handler attributes');
const pageUrls = (html.match(/https?:\/\/[^\s"'<>]+/g) || []).filter((url) => !url.includes('www.w3.org'));
assert.deepEqual(pageUrls, [], 'page markup is offline');
for (const id of ['freq', 'thickness', 'gap', 'unit']) {
  assert.ok(html.includes('for="' + id + '"') && html.includes('id="' + id + '"'), 'control ' + id);
}
for (const id of ['err', 'big', 'sub', 'rows', 'warn', 'note', 'thickness-unit-label', 'gap-unit-label']) {
  assert.ok(html.includes('id="' + id + '"'), 'container ' + id);
}
assert.equal((html.match(/<option value="/g) || []).length, 2, 'millimetres and inches');
assert.ok(html.includes('value="mm"') && html.includes('value="in"'));
assert.match(html, /role="alert"/);
assert.match(html, /aria-live="polite"/);
assert.ok(!/<button(?![^>]*\btype=)/.test(html), 'every button declares a type');
assert.ok(!/\bsrc="\/(?!assets\/)/.test(html), 'only shared assets are loaded');
assert.ok(html.includes('id="freq"') && html.includes('value="500"'), 'the page opens on a worked example');
const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'no duplicate ids');

console.log(slug + ': ' + entry.testCases.length + ' catalog cases replayed');
