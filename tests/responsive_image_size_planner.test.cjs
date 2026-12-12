/* Regression checks for the responsive image size planner: every candidate
   width, the srcset and sizes strings and the HTML snippet are recomputed in an
   independent model from the entered display widths, then compared with the page
   core, the published catalog cases and a deterministic sweep. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const slug = 'responsive-image-size-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* responsive-sizes-core:start */';
const endMarker = '/* responsive-sizes-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'responsive sizes core markers missing');
const core = html.slice(start, end + endMarker.length);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = ResponsiveSizesCore;', sandbox);
const C = sandbox.module.exports;

const calculate = (input) => C.parse(input || {});
const failure = (input) => {
  try { calculate(input); } catch (error) { return error.message; }
  return null;
};

// Independent model: the widths are multiplied out from the decimal strings,
// the candidate list is deduplicated and sorted, and every string is assembled
// from the spec's own shape rather than from the page's helpers.
const DEFAULT_INPUT = {
  ratioW: '3', ratioH: '2', fallbackWidth: '1200',
  max1: '639', width1: '360', max2: '1023', width2: '720', max3: '', width3: '',
  base: 'photo', format: 'jpg', dprs: ['1', '2']
};
function group(number) {
  return String(number).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}
function reference(input) {
  const merged = { ...DEFAULT_INPUT, ...(input || {}) };
  const whole = (text) => (/^\d+$/.test(String(text).trim()) ? Number(String(text).trim()) : null);
  const ratioW = Number(merged.ratioW);
  const ratioH = Number(merged.ratioH);
  const points = [];
  const slots = [[merged.max1, merged.width1], [merged.max2, merged.width2], [merged.max3, merged.width3]];
  for (const [maxRaw, widthRaw] of slots) {
    const maxBlank = String(maxRaw ?? '').trim() === '';
    const widthBlank = String(widthRaw ?? '').trim() === '';
    if (maxBlank && widthBlank) continue;
    points.push({ max: whole(maxRaw), width: whole(widthRaw) });
  }
  const dprs = [...new Set(merged.dprs.map(Number))].sort((a, b) => a - b);
  const displays = [...points.map((point) => point.width), whole(merged.fallbackWidth)];
  const byPx = new Map();
  for (const display of displays) {
    for (const dpr of dprs) {
      const px = display * dpr;
      if (!byPx.has(px)) byPx.set(px, { px, height: Math.round(px * ratioH / ratioW), from: [] });
      const origin = group(display) + ' px at ' + dpr + '\u00d7';
      if (!byPx.get(px).from.includes(origin)) byPx.get(px).from.push(origin);
    }
  }
  const candidates = [...byPx.values()].sort((a, b) => a.px - b.px)
    .map((item) => ({ ...item, file: merged.base + '-' + item.px + '.' + merged.format }));
  const srcset = candidates.map((item) => item.file + ' ' + item.px + 'w').join(', ');
  const sizes = [...points.map((point) => '(max-width: ' + point.max + 'px) ' + point.width + 'px'),
    whole(merged.fallbackWidth) + 'px'].join(', ');
  let source = candidates[0];
  for (const item of candidates) if (item.px <= whole(merged.fallbackWidth)) source = item;
  const snippet = '<img\n  src="' + source.file + '"\n  srcset="' + srcset + '"\n  sizes="' + sizes
    + '"\n  width="' + source.px + '" height="' + source.height + '"\n  alt="">';
  return {
    widths: candidates.map((item) => item.px),
    heights: candidates.map((item) => item.height),
    files: candidates.map((item) => item.file),
    srcset,
    sizesAttribute: sizes,
    snippet,
    srcPx: source.px,
    srcHeight: source.height,
    largestPx: candidates[candidates.length - 1].px,
    largestHeight: candidates[candidates.length - 1].height,
    fileCount: candidates.length,
    headline: candidates.length === 1
      ? group(candidates[0].px) + ' px'
      : group(candidates[0].px) + ' \u2013 ' + group(candidates[candidates.length - 1].px) + ' px',
    warnings: points.filter((point) => point.width > point.max).length
  };
}
function compare(result, oracle, label) {
  assert.equal(result.srcset, oracle.srcset, `${label} srcset`);
  assert.equal(result.sizesAttribute, oracle.sizesAttribute, `${label} sizes`);
  assert.equal(result.snippet, oracle.snippet, `${label} snippet`);
  assert.equal(result.srcPx, oracle.srcPx, `${label} src width`);
  assert.equal(result.srcHeight, oracle.srcHeight, `${label} src height`);
  assert.equal(result.largestPx, oracle.largestPx, `${label} largest width`);
  assert.equal(result.largestHeight, oracle.largestHeight, `${label} largest height`);
  assert.equal(result.fileCount, oracle.fileCount, `${label} file count`);
  assert.equal(result.headline, oracle.headline, `${label} headline`);
  assert.deepEqual(Array.from(result.widths), oracle.widths, `${label} widths`);
  assert.deepEqual(Array.from(result.candidates, (item) => item.height), oracle.heights, `${label} heights`);
  assert.deepEqual(Array.from(result.candidates, (item) => item.file), oracle.files, `${label} files`);
}

// Defaults.
const defaults = calculate();
compare(defaults, reference({}), 'defaults');
assert.deepEqual(Array.from(defaults.widths), [360, 720, 1200, 1440, 2400]);
assert.equal(defaults.headline, '360 \u2013 2,400 px');
assert.equal(defaults.sizesAttribute, '(max-width: 639px) 360px, (max-width: 1023px) 720px, 1200px');
assert.equal(defaults.srcPx, 1200);
assert.equal(defaults.srcHeight, 800);
assert.equal(defaults.warnings.length, 0);
assert.equal(defaults.rows.find((row) => row.id === 'files').text, '5');
assert.equal(defaults.candidates.find((item) => item.px === 720).from, '360 px at 2\u00d7 \u00b7 720 px at 1\u00d7');
assert.equal(C.DEFAULTS.base, 'photo');
assert.equal(C.MAX_EXPORT, 8192);

// One candidate prints a single width, not a range.
const single = calculate({ max1: '', width1: '', max2: '', width2: '', max3: '', width3: '', fallbackWidth: '800', dprs: ['2'] });
assert.equal(single.headline, '1,600 px');
assert.equal(single.fileCount, 1);
assert.equal(single.snippet.split('\n')[1], '  src="photo-1600.jpg"');

// Warnings.
assert.equal(calculate({ max1: '639', width1: '720', max2: '', width2: '', max3: '', width3: '' }).warnings[0],
  'Breakpoint 1 shows a 720 px image on a 639 px viewport, so it would overflow; the display width should not exceed the viewport.');
assert.equal(calculate({ max1: '480', width1: '480', max2: '', width2: '', max3: '', width3: '', fallbackWidth: '480' }).warnings.length, 0,
  'a display width equal to its viewport does not warn');
assert.equal(calculate({ max1: '639', width1: '720', max2: '1023', width2: '600', max3: '', width3: '', fallbackWidth: '1200' }).warnings[1],
  'The display width drops from 720 px to 600 px as the viewport grows; check the breakpoint order.');
assert.equal(calculate({ max1: '', width1: '', max2: '', width2: '', max3: '', width3: '', fallbackWidth: '3000', dprs: ['3'] }).warnings[0],
  'The largest export, 9,000 px wide, is above the 8,192 px limit that many browsers and encoders handle reliably.');
assert.equal(calculate({ max1: '', width1: '', max2: '', width2: '', max3: '', width3: '', fallbackWidth: '2730', dprs: ['3'] }).warnings.length, 0,
  '8,190 px is inside the limit');

// Catalog replay: every published case must reproduce exactly.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const matches = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(matches.length, 1, 'catalog slug must exist exactly once');
const entry = matches[0];
assert.equal(entry.name, 'Responsive Image Size & srcset Planner');
assert.equal(entry.category, 'Design');
assert.equal(entry.subcategory, 'Planning');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.reviewedAt, null);
assert.equal(entry.listed, true);
assert.equal(entry.legacyCategory, null);
assert.equal(new Set(entry.tags).size, entry.tags.length, 'duplicate tags');
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'duplicate aliases');
assert.ok(entry.method.length > 900, 'method must document arithmetic, ranges and limits');
assert.equal(entry.sources.length, 2, 'both references must be cited');
for (const source of entry.sources) assert.match(source.url, /^https:\/\//);
assert.equal(entry.sources[0].url, 'https://html.spec.whatwg.org/multipage/images.html');
assert.ok(entry.sources[0].title.includes('srcset') && entry.sources[0].title.includes('sizes'),
  'the HTML Standard source must name srcset and sizes');
assert.equal(entry.sources[1].url, 'https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/img');
assert.equal(catalog.tools.length, 2912, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2650, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Design').length, 73, 'Design count');
const kinds = Object.fromEntries(['golden', 'boundary', 'validation'].map((kind) =>
  [kind, entry.testCases.filter((testCase) => testCase.kind === kind).length]));
assert.deepEqual(kinds, { golden: 5, boundary: 5, validation: 9 });

for (const testCase of entry.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const result = calculate(testCase.input);
  const expected = testCase.expected;
  for (const [key, value] of Object.entries(expected)) {
    if (key === 'warningCount') {
      assert.equal(result.warnings.length, value, `${testCase.name} warningCount`);
      continue;
    }
    if (key === 'widths') {
      assert.deepEqual(Array.from(result.widths), value, `${testCase.name} widths`);
      continue;
    }
    assert.equal(result[key], value, `${testCase.name} ${key}`);
  }
  compare(result, reference(testCase.input), testCase.name);
}

// Deterministic sweep: valid layouts across ratios, breakpoint counts and
// densities must agree with the independent model, and the widths must stay
// unique and sorted.
let state = 20261210;
const random = () => {
  state = (state * 1103515245 + 12345) % 2147483648;
  return state / 2147483648;
};
const ratios = [['1', '1'], ['3', '2'], ['16', '9'], ['4', '3'], ['1', '3'], ['4', '5'], ['2.4', '1']];
const densitySets = [['1'], ['2'], ['3'], ['1', '2'], ['2', '3'], ['1', '3'], ['1', '2', '3']];
const formats = ['jpg', 'png', 'webp', 'avif'];
let sweeps = 0;
for (let index = 0; index < 400; index += 1) {
  const ratio = ratios[Math.floor(random() * ratios.length)];
  const count = Math.floor(random() * 4);
  const input = {
    ratioW: ratio[0],
    ratioH: ratio[1],
    fallbackWidth: String(200 + Math.floor(random() * 3800)),
    base: 'photo',
    format: formats[Math.floor(random() * formats.length)],
    dprs: densitySets[Math.floor(random() * densitySets.length)],
    max1: '', width1: '', max2: '', width2: '', max3: '', width3: ''
  };
  let max = 200 + Math.floor(random() * 200);
  for (let row = 1; row <= count; row += 1) {
    const width = 120 + Math.floor(random() * 1800);
    input['max' + row] = String(max);
    input['width' + row] = String(Math.max(1, Math.min(width, max)));
    max += 120 + Math.floor(random() * 600);
  }
  const result = calculate(input);
  const oracle = reference(input);
  compare(result, oracle, `sweep ${index}`);
  assert.equal(result.warnings.filter((text) => text.includes('would overflow')).length, 0,
    `sweep ${index} clamped widths must not overflow`);
  for (let position = 1; position < result.widths.length; position += 1) {
    assert.ok(result.widths[position] > result.widths[position - 1], `sweep ${index} widths sorted`);
  }
  assert.equal(new Set(result.widths).size, result.widths.length, `sweep ${index} widths unique`);
  assert.ok(result.srcPx <= Math.max(...result.widths), `sweep ${index} src is a candidate`);
  sweeps += 1;
}

// The page stays self-contained, labelled, keyboard-operable and offline.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'no network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'no remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'no remote styles');
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'no inline event handlers');
assert.ok(html.includes('<form id="responsive-sizes-form"'), 'form missing');
assert.ok(html.includes('aria-live="polite"'), 'result region must be announced');
assert.ok(html.includes('role="alert"'), 'error region must be announced');
assert.ok(html.includes('/assets/app.js'), 'shared script missing');
assert.ok(html.includes('/assets/style.css'), 'shared stylesheet missing');
assert.ok(html.includes('type="submit"'), 'submit button missing');
assert.ok(/<button type="button"[^>]*id="reset"/.test(html), 'reset button missing');
assert.ok(html.includes('color:var(--on-accent,#0b1017)'), 'primary button needs the on-accent token');
for (const id of ['ratioW', 'ratioH', 'fallbackWidth', 'max1', 'width1', 'max2', 'width2', 'max3', 'width3', 'base', 'format', 'dpr1', 'dpr2', 'dpr3']) {
  assert.ok(html.includes(`id="${id}"`), `control ${id} missing`);
}
const labelled = Array.from(html.matchAll(/<input[^>]*id="([^"]+)"[^>]*>/g), (match) => match[1]);
assert.ok(labelled.length >= 13, 'all text inputs and checkboxes must be present');
for (const id of labelled) {
  const tagIndex = html.indexOf(`id="${id}"`);
  const openLabel = html.lastIndexOf('<label', tagIndex);
  const closeLabel = html.lastIndexOf('</label>', tagIndex);
  assert.ok(openLabel > closeLabel, `control ${id} needs a wrapping label`);
}
const ids = Array.from(html.matchAll(/\sid="([^"]+)"/g), (match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'duplicate HTML id');
for (const match of html.matchAll(/getElementById\("([^"]+)"\)/g)) {
  assert.ok(ids.includes(match[1]) || match[1] === 'dpr1' || match[1] === 'dpr2' || match[1] === 'dpr3',
    `script references missing id ${match[1]}`);
}
assert.ok(html.includes('min-height:44px'), 'controls need 44 px tap targets');
assert.ok(html.includes('@media (max-width:560px)'), 'mobile layout must adapt');
assert.ok(!html.includes('<div class="tool-header">'.concat('<a')), 'tool pages must not carry their own back link');
console.log(`Responsive image sizes: ${entry.testCases.length} catalog cases, ${sweeps} sweeps passed`);
