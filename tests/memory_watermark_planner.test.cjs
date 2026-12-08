/* Memory watermarks: the kernel's per-zone derivation reimplemented as an
   oracle over 300 seeded readings, the documented scale-factor relation, the
   catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'memory-watermark-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* watermarks-core:start */';
const endMarker = '/* watermarks-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const W = vm.runInThisContext('(function(){\n' + core + '\nreturn WATERMARKS;\n})', { filename: 'watermarks-core.js' })();
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const close = (actual, expected, label, tolerance = 1e-9) => {
  assert.ok(Number.isFinite(actual), label + ': not finite');
  assert.ok(Math.abs(actual - expected) <= tolerance,
    label + ': expected ' + expected + ', got ' + actual);
};
const input = (lowmem, zone, minFree, scale) => ({ lowmem, zone, minFree, scale });

// ---- Independent oracle. Written from the kernel's own steps: pages first,
// the minimum split in proportion to managed pages, then the larger of a
// quarter-minimum floor and the scale term repeated four times.
const PAGE_KIB = 4;
const PAGES_PER_MIB = 1024 / PAGE_KIB;
const oracle = (lowmemMib, zoneMib, minFreeKib, scale) => {
  const minFreePages = Math.floor(minFreeKib / PAGE_KIB);
  const lowmemPages = lowmemMib * PAGES_PER_MIB;
  const zonePages = zoneMib * PAGES_PER_MIB;
  const zoneMin = Math.floor(minFreePages * zonePages / lowmemPages);
  const quarter = Math.floor(zoneMin / 4);
  const scaled = Math.floor(zonePages * scale / 10000);
  const gap = quarter > scaled ? quarter : scaled;
  const low = zoneMin + gap;
  const high = low + gap;
  const promo = high + gap;
  return { zoneMin, quarter, scaled, gap, low, high, promo, zonePages };
};
const mib = (pages) => Math.round(pages / PAGES_PER_MIB * 100) / 100;

function makeRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

// ---- The oracle over 300 seeded readings, in both a single-zone and a split
// shape, with values inside every accepted range.
const random = makeRandom(20261202);
let checked = 0;
for (let i = 0; i < 300; i += 1) {
  const lowmem = 64 + Math.floor(random() * 20000);
  const zone = 1 + Math.floor(random() * lowmem);
  const minFree = 1 + Math.floor(random() * 40000);
  const scale = 1 + Math.floor(random() * 3000);
  const result = W.analyze(input(lowmem, zone, minFree, scale));
  const expect = oracle(lowmem, zone, minFree, scale);
  close(result.zoneMinPages, expect.zoneMin, 'reading ' + i + ' zone min');
  close(result.floorGapPages, expect.quarter, 'reading ' + i + ' quarter floor');
  close(result.scaleGapPages, expect.scaled, 'reading ' + i + ' scale term');
  close(result.gapPages, expect.gap, 'reading ' + i + ' gap');
  close(result.lowPages, expect.low, 'reading ' + i + ' low');
  close(result.highPages, expect.high, 'reading ' + i + ' high');
  close(result.promoPages, expect.promo, 'reading ' + i + ' promo');
  close(result.zoneMinMib, mib(expect.zoneMin), 'reading ' + i + ' min MiB', 1e-9);
  close(result.highMib, mib(expect.high), 'reading ' + i + ' high MiB', 1e-9);
  close(result.highSharePercent, Math.round(expect.high / expect.zonePages * 1000) / 10,
    'reading ' + i + ' share', 1e-9);
  checked += 1;
}

// ---- The watermarks are ordered, and the gap never falls below a quarter of
// the min or below the scale term.
for (let i = 0; i < 60; i += 1) {
  const result = W.analyze(input(4096, 1 + Math.floor(random() * 4096), 1 + Math.floor(random() * 9999),
    1 + Math.floor(random() * 3000)));
  assert.ok(result.zoneMinPages >= 0, 'min is not negative');
  assert.ok(result.lowPages >= result.zoneMinPages, 'low sits above min');
  assert.ok(result.highPages >= result.lowPages, 'high sits above low');
  assert.ok(result.promoPages >= result.highPages, 'promo sits above high');
  assert.ok(result.gapPages >= Math.floor(result.zoneMinPages / 4), 'the quarter floor holds');
  assert.ok(result.gapPages >= result.scaleGapPages, 'the scale term holds');
}

// ---- Documented relations: scale 10 is 0.1 % of the zone, the gap grows with
// the scale factor and with the min watermark, and a proportional split keeps
// the per-zone min in step with the zone size.
const base = W.analyze(input(16384, 16384, 16384, 10));
close(base.scaleGapPages, Math.floor(base.zonePages * 10 / 10000), 'scale 10 is one part in 10,000');
close(base.scaleGapPages / base.zonePages * 100, 0.1, 'scale 10 is 0.1 % of the zone', 1e-3);
assert.ok(W.analyze(input(16384, 16384, 16384, 11)).gapPages > base.gapPages, 'a higher scale widens the gap');
assert.ok(W.analyze(input(16384, 16384, 32768, 10)).zoneMinPages > base.zoneMinPages, 'a higher min raises the min');
assert.ok(W.analyze(input(16384, 8192, 16384, 10)).zoneMinPages < base.zoneMinPages, 'half the zone takes half the min');
close(W.analyze(input(16384, 8192, 16384, 10)).zoneMinPages * 2, base.zoneMinPages,
  'the split is proportional to managed pages', 1);
// The floor wins for a small zone at a tiny scale, the scale term for a large one.
assert.equal(W.analyze(input(8192, 1024, 32768, 1)).bound, 'floor', 'floor binds on a small zone');
assert.equal(W.analyze(input(8192, 8192, 8192, 3000)).bound, 'scale', 'scale binds on a big zone');
assert.equal(W.analyze(input(1024, 1024, 16768, 40)).bound, 'tie', 'equal terms report a tie');

// ---- The default page render, and the example the button loads.
const defaults = W.analyze(input(16384, 16384, 16384, 10));
assert.equal(defaults.zoneMinPages, 4096);
assert.equal(defaults.gapPages, 4194);
assert.equal(defaults.highPages, 12484);
assert.equal(defaults.highMib, 48.77);
const example = W.analyze(input(32768, 30000, 32768, 10));
assert.equal(example.zoneMinPages, 7500);
assert.equal(example.highMib, 89.3);

// ---- Accepted edges and refusals.
assert.ok(Number.isFinite(W.analyze(input(64, 64, 1, 1)).gapPages));
assert.ok(Number.isFinite(W.analyze(input(16777216, 16777216, 4194304, 3000)).promoPages));
assert.ok(Number.isFinite(W.analyze(input(2048, 1, 4096, 10)).zoneMinPages));
const lowmemMessage = /Enter the lowmem size/;
assert.throws(() => W.analyze(input(63, 63, 16384, 10)), /Enter the lowmem size from 64 to 16,777,216 MiB\.$/);
assert.throws(() => W.analyze(input('', 8192, 16384, 10)), lowmemMessage);
assert.throws(() => W.analyze(input('lots', 8192, 16384, 10)), lowmemMessage);
assert.throws(() => W.analyze(input(8192, 16384, 16384, 10)), /The zone cannot be larger than the lowmem total\.$/);
assert.throws(() => W.analyze(input(8192, 0, 16384, 10)), /Enter the zone size from 1 MiB/);
assert.throws(() => W.analyze(input(8192, 8192, 0, 10)), /Enter vm\.min_free_kbytes from 1 to 4,194,304\.$/);
assert.throws(() => W.analyze(input(8192, 8192, 16384, 0)), /Enter a watermark scale factor from 1 to 3000/);
assert.throws(() => W.analyze(input(8192, 8192, 16384, 3001)), /Enter a watermark scale factor from 1 to 3000/);
assert.throws(() => W.analyze(input(8192, 8192, 16384, 'ten')), /whole number, such as 10/);

// ---- Catalog metadata.
assert.equal(record.name, 'Memory Watermark Planner', 'name');
assert.equal(record.category, 'System', 'System category');
assert.equal(record.subcategory, 'Planning', 'planning subcategory');
assert.equal(record.risk, 'low', 'risk is low: a model of documented kernel arithmetic');
assert.equal(record.maturity, 'draft', 'maturity is draft like the other new pages');
assert.equal(record.reviewedAt, null, 'not yet reviewed');
assert.ok(record.description.length > 120, 'description states the inputs and outputs');
for (const word of ['min, low, high and promo', 'watermark_scale_factor', 'kswapd']) {
  assert.ok(record.description.includes(word), 'description mentions ' + word);
}
assert.equal(record.sources.length, 2, 'two sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 100, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url.includes('docs.kernel.org/admin-guide/sysctl/vm.html')),
  'the sysctl vm documentation source');
assert.ok(record.sources.some((source) => source.url.includes('mm/page_alloc.c')),
  'the page allocator source');
assert.ok(/min_free_kbytes/.test(record.method) && /watermark_scale_factor/.test(record.method),
  'method names both knobs');
assert.ok(/10,000/.test(record.method), 'method states the scale denominator');
assert.ok(/PAGE_SHIFT - 10/.test(record.method), 'method states the page conversion');
assert.ok(record.method.length > 900, 'the method explains the formulas and limits');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
for (const alias of ['Kswapd Watermark Calculator', 'Zone Watermark Planner']) {
  assert.ok(record.aliases.includes(alias), 'alias present: ' + alias);
}
assert.equal(catalog.tools.length, 2806, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2545, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'System').length, 69, 'System count');

// ---- Slug, name, aliases and tags stay unique enough not to be a duplicate.
const owners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!owners.has(folded)) owners.set(folded, new Set());
    owners.get(folded).add(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases)) {
  assert.deepEqual(Array.from(owners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}

// ---- Replay every catalog test case.
let replayed = 0;
let cases = 0;
for (const testCase of record.testCases) {
  cases += 1;
  const run = () => W.analyze(testCase.input);
  if (testCase.kind === 'validation') {
    assert.throws(run, (error) => error.message === testCase.expectedError, testCase.name);
    replayed += 1;
    continue;
  }
  const result = run();
  for (const [field, expected] of Object.entries(testCase.expected)) {
    if (typeof expected === 'string') {
      assert.equal(result[field], expected, testCase.name + ' ' + field);
    } else {
      close(result[field], expected, testCase.name + ' ' + field, 5e-6);
    }
    replayed += 1;
  }
}
assert.ok(cases >= 18, 'the catalog carries at least eighteen cases');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 10, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
for (const id of ['lowmem', 'zone', 'minfree', 'scale']) {
  assert.ok(html.includes('<label for="' + id + '"'), 'control is labelled: ' + id);
}
for (const id of ['lowmem', 'zone', 'minfree', 'scale']) {
  assert.ok(html.includes('aria-describedby="' + id + '-hint"'), 'field explains itself: ' + id);
}
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/@media \(max-width:460px\)/.test(html), 'the layout collapses on narrow screens');
assert.ok(/overflow-wrap:anywhere/.test(html), 'long values wrap');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import|<link[^>]+href="(?!\/assets\/style\.css)/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(!/\son[a-z]+="/i.test(html), 'no inline event handlers');

console.log('memory watermarks: the per-zone derivation over ' + checked + ' seeded readings, the '
  + 'scale-factor relations and ' + replayed + ' catalog fields across ' + cases
  + ' cases replayed; page contract passes');
