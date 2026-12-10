/* Regression checks for the Broadcast Safe Area Planner: the catalog cases,
   the EBU R 95 percentile geometry derived independently, nesting and
   symmetry over a sweep of frame sizes, refusals, and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'broadcast-safe-area-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* bsa-core:start */';
const endMarker = '/* bsa-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = SafeAreaCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Broadcast Safe Area Planner');
assert.equal(record.category, 'Video');
assert.equal(record.subcategory, 'Planning');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.tags.includes('safe-area') && record.tags.includes('ebu-r95'), 'tags name the domain');
assert.ok(record.aliases.length >= 8, 'aliases cover the search spellings');
assert.ok(record.method.length > 1200, 'method records the arithmetic');
assert.ok(typeof record.guidance === 'string' && record.guidance.length > 60, 'guidance states the limits');
assert.equal(record.sources.length, 1, 'one standard is cited');
assert.match(record.sources[0].url, /^https:\/\/tech\.ebu\.ch\/.*r095\.pdf$/, 'the R95 PDF is cited');
assert.ok(record.sources[0].title.includes('3.5%') && record.sources[0].title.includes('16.25%'),
  'the source title names the margins');

assert.equal(catalog.tools.length, 2868, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2607, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Video').length, 71, 'Video count');

// The slug, name and aliases must not be shared with another record.
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const others = [tool.slug, tool.name, ...(tool.aliases || []), ...(tool.tags || [])].map((value) => value.toLowerCase());
  for (const value of [record.name, ...record.aliases]) {
    assert.ok(!others.includes(value.toLowerCase()), `"${value}" collides with ${tool.slug}`);
  }
}

const failure = (input) => {
  try {
    C.calculate(input);
  } catch (error) {
    return error.message;
  }
  return null;
};

const kinds = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of record.testCases) {
  kinds[testCase.kind] = (kinds[testCase.kind] || 0) + 1;
  if (testCase.kind === 'validation') {
    const message = failure(testCase.input);
    assert.ok(message, `${testCase.name}: expected a refusal`);
    assert.ok(message.includes(testCase.expectedError),
      `${testCase.name}: "${message}" does not mention "${testCase.expectedError}"`);
    continue;
  }
  const result = C.calculate(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    assert.equal(result[key], expected, `${testCase.name}: ${key}`);
  }
  assert.equal(result.rows.length, 8, `${testCase.name}: eight result rows`);
}
assert.equal(kinds.golden, 7, 'seven golden cases');
assert.equal(kinds.boundary, 4, 'four boundary cases');
assert.equal(kinds.validation, 10, 'ten validation cases');
assert.equal(record.testCases.length, 21, 'twenty-one catalog cases');

// ---- EBU R 95's own pixel and line values, transcribed from the PDF ----
const r95 = [
  { w: 1280, h: 720, ax: 45, ay: 25, aw: 1190, ah: 670, gx: 64, gy: 36, gw: 1152, gh: 648, cx: 208, cw: 864 },
  { w: 1920, h: 1080, ax: 67, ay: 38, aw: 1786, ah: 1004, gx: 96, gy: 54, gw: 1728, gh: 972, cx: 312, cw: 1296 },
  { w: 3840, h: 2160, ax: 134, ay: 76, aw: 3572, ah: 2008, gx: 192, gy: 108, gw: 3456, gh: 1944, cx: 624, cw: 2592 },
  { w: 7680, h: 4320, ax: 269, ay: 151, aw: 7142, ah: 4018, gx: 384, gy: 216, gw: 6912, gh: 3888, cx: 1248, cw: 5184 },
];
for (const row of r95) {
  const result = C.calculate({ width: String(row.w), height: String(row.h) });
  assert.deepEqual(
    [result.actionInsetX, result.actionInsetY, result.actionWidth, result.actionHeight],
    [row.ax, row.ay, row.aw, row.ah], `${row.w}: action table`);
  assert.deepEqual(
    [result.graphicsInsetX, result.graphicsInsetY, result.graphicsWidth, result.graphicsHeight],
    [row.gx, row.gy, row.gw, row.gh], `${row.w}: graphics table`);
  assert.deepEqual([result.captionInsetX, result.captionWidth], [row.cx, row.cw], `${row.w}: caption table`);
  assert.equal(result.sixteenNine, true, `${row.w}: recognised as 16:9`);
  assert.equal(result.warnings.length, 0, `${row.w}: no warning`);
}

// ---- 3.5% and 5% by hand over a sweep of rasters ----
const frames = [];
for (let w = 16; w <= 16384; w = w < 64 ? w + 7 : Math.round(w * 1.7)) frames.push(w);
for (const w of frames) {
  const h = Math.max(16, Math.round(w * 9 / 16));
  const result = C.calculate({ width: String(w), height: String(h) });
  const ax = Math.round(w * 35 / 1000);
  const ay = Math.round(h * 35 / 1000);
  const gx = Math.round(w * 50 / 1000);
  const gy = Math.round(h * 50 / 1000);
  assert.equal(result.actionInsetX, ax, `${w}: 3.5% horizontal inset`);
  assert.equal(result.actionInsetY, ay, `${w}: 3.5% vertical inset`);
  assert.equal(result.graphicsInsetX, gx, `${w}: 5% horizontal inset`);
  assert.equal(result.graphicsInsetY, gy, `${w}: 5% vertical inset`);
  assert.equal(result.action.x, result.actionInsetX, `${w}: action is inset from the left`);
  assert.equal(result.action.y, result.actionInsetY, `${w}: action is inset from the top`);
  assert.equal(result.action.x + result.action.width + result.actionInsetX, w, `${w}: action is centred`);
  assert.equal(result.action.y + result.action.height + result.actionInsetY, h, `${w}: action is centred vertically`);
  assert.ok(result.graphics.width > 0 && result.graphics.height > 0, `${w}: graphics box has area`);
  // The 3.5% action box is never smaller than the 5% graphics box, and contains it.
  assert.ok(result.action.width >= result.graphics.width, `${w}: action is at least as wide as graphics`);
  assert.ok(result.action.height >= result.graphics.height, `${w}: action is at least as tall as graphics`);
  assert.ok(result.graphics.x >= result.action.x && result.graphics.y >= result.action.y, `${w}: graphics nests inside action`);
  assert.ok(result.graphics.x + result.graphics.width <= result.action.x + result.action.width, `${w}: nested horizontally`);
  assert.ok(result.graphics.y + result.graphics.height <= result.action.y + result.action.height, `${w}: nested vertically`);
  // The caption-safe width is 67.5% of the frame, within one pixel of rounding.
  assert.ok(Math.abs(result.captionWidth / w - 0.675) <= 2 / w, `${w}: caption zone is 67.5% wide`);
  assert.equal(result.captionInsetX * 2 + result.captionWidth, w, `${w}: caption zone is centred`);
  assert.equal(result.captionShown, true, `${w}: caption shown by default`);
}

// ---- A non-16:9 frame is computed but called out ----
const vertical = C.calculate({ width: '1080', height: '1920', caption: false });
assert.equal(vertical.sixteenNine, false, 'vertical frames are not 16:9');
assert.equal(vertical.captionShown, false, 'the caption toggle is honoured');
assert.ok(vertical.warnings.length === 1 && vertical.warnings[0].includes('16:9'), 'the aspect warning explains itself');
assert.equal(C.calculate({ width: '1000', height: '1000' }).aspect, 1, 'a square frame has aspect 1');

// ---- Refusals beyond the catalog cases ----
assert.match(failure({ width: '  ', height: '1080' }), /width/);
assert.match(failure({ width: '1920', height: '  ' }), /height/);
assert.match(failure({ width: 'NaN', height: '1080' }), /16 to 16384/);
assert.match(failure({ width: '15', height: '1080' }), /16 to 16384/);
assert.match(failure({ width: '16385', height: '1080' }), /16 to 16384/);
assert.match(failure({ width: '1920', height: '1080', caption: 'yes' }), /caption-safe/);
assert.ok(C.calculate({ width: ' 1920 ', height: ' 1080 ' }).actionWidth === 1786, 'surrounding spaces are trimmed');

// ---- Page contract ----
assert.match(html, /<label class="f" for="bsa-width"/);
assert.match(html, /<label class="f" for="bsa-height"/);
assert.match(html, /<label class="f" for="bsa-preset"/);
assert.match(html, /<label for="bsa-caption">/);
assert.match(html, /aria-live="polite"/);
assert.match(html, /min-height:46px/);
assert.match(html, /@media \(max-width:560px\)/);
assert.match(html, /role="img"/);
assert.match(html, /Download SVG overlay/);
assert.ok(!/on(?:click|input|change|submit)\s*=/.test(html), 'no inline event handlers');
assert.ok(!/<script[^>]+src=["'][^"']*(?:cdn|googleapis|unpkg)/i.test(html), 'no CDN script');
const inline = html.slice(html.indexOf(startMarker));
assert.ok(!/fetch\(|XMLHttpRequest/.test(inline), 'the page script makes no network calls');

console.log('broadcast safe area planner: 21 catalog cases, 7 golden, 4 boundary, 10 refusals, '
  + 'R95 720/1080/2160/4320 tables, 3.5%/5% sweep, nesting, 67.5% caption width and page contract pass');
