/* Regression checks for the 360 Video Resolution Planner: the catalog cases,
   invariant sweeps on the equirectangular density model, the verdict bands,
   the refusal edges and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = '360-video-resolution-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* equirect-resolution-core:start */';
const endMarker = '/* equirect-resolution-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = EquirectResolutionCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, '360 Video Resolution Planner');
assert.equal(record.category, 'Video');
assert.equal(record.subcategory, 'Planning');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
for (const tag of ['video', '360', 'vr', 'equirectangular', 'pixels-per-degree', 'headset']) {
  assert.ok(record.tags.includes(tag), `tag ${tag}`);
}
assert.ok(record.aliases.length >= 8, 'aliases cover the search spellings');
assert.ok(record.method.length > 900, 'method records the arithmetic');
assert.equal(record.sources.length, 2, 'two sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'every source has an https URL');
  assert.match(source.title, /Equirectangular|360-degree/, 'the source names the reference');
}
assert.match(record.sources[0].url, /Equirectangular_projection/, 'the first source documents the projection');
assert.match(record.sources[1].url, /360-degree_video/, 'the second source documents the format');

assert.equal(catalog.tools.length, 2903, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2641, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Video').length, 72, 'Video count');

// The slug, name and aliases must not be shared with another record.
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const others = [tool.slug, tool.name, ...(tool.aliases || [])].map((value) => value.toLowerCase());
  for (const value of [record.slug, record.name, ...record.aliases]) {
    assert.ok(!others.includes(value.toLowerCase()), `"${value}" collides with ${tool.slug}`);
  }
}

const plan = (overrides = {}) => C.calculate({
  width: '5760', height: '2880', viewWidth: '1832', hfov: '110', ...overrides
});
const failure = (overrides) => {
  try {
    plan(overrides);
  } catch (error) {
    return error.message;
  }
  return null;
};

// The default comparison: 5.7K at 16 px/degree against a 16.65 px/degree view.
const standard = plan();
assert.equal(standard.sourcePpd, 16);
assert.equal(standard.headsetPpd, 16.6545);
assert.equal(standard.viewPixels, 1760);
assert.equal(standard.requiredWidth, 5996);
assert.equal(standard.requiredHeight, 2998);
assert.equal(standard.shortfallWidth, 236);
assert.equal(standard.shortfallHeight, 118);
assert.equal(standard.ratio, 0.9607);
assert.equal(standard.verdict, 'match');
assert.equal(standard.arcminutesPerPixel, 3.75);

const cases = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of record.testCases) {
  cases[testCase.kind] += 1;
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expected.error, `${testCase.name}: refusal text`);
    continue;
  }
  const result = C.calculate(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    const actual = result[key];
    if (typeof expected === 'number') {
      assert.ok(Math.abs(actual - expected) <= 1e-9 * Math.max(1, Math.abs(expected)),
        `${testCase.name}: ${key} expected ${expected}, got ${actual}`);
    } else {
      assert.equal(actual, expected, `${testCase.name}: ${key}`);
    }
  }
}
assert.equal(cases.golden, 8, 'eight golden cases');
assert.equal(cases.boundary, 6, 'six boundary cases');
assert.equal(cases.validation, 14, 'fourteen validation cases');
assert.equal(record.testCases.length, 28, 'twenty-eight catalog cases');

// ---- Invariant sweep: every frame size, view size and whole-degree field of
//      view must satisfy the projection identities and the rounded-up match.
let plans = 0;
let seed = 0x360;
const random = () => {
  seed = (1664525 * seed + 1013904223) >>> 0;
  return seed / 0x100000000;
};
for (let i = 0; i < 500; i += 1) {
  const width = 512 + Math.floor(random() * (32768 - 512 + 1));
  const height = 256 + Math.floor(random() * (16384 - 256 + 1));
  const viewWidth = 256 + Math.floor(random() * (8192 - 256 + 1));
  const hfov = 30 + Math.floor(random() * 151);
  const result = plan({ width: String(width), height: String(height), viewWidth: String(viewWidth), hfov: String(hfov) });
  const hp = width / 360;
  const vp = height / 180;
  const source = Math.min(hp, vp);
  const headset = viewWidth / hfov;
  assert.ok(Math.abs(result.horizontalPpd - hp) <= 1e-4, 'horizontal density');
  assert.ok(Math.abs(result.verticalPpd - vp) <= 1e-4, 'vertical density');
  assert.ok(Math.abs(result.sourcePpd - source) <= 1e-4, 'lower density wins');
  assert.ok(Math.abs(result.headsetPpd - headset) <= 1e-4, 'headset density');
  assert.ok(Math.abs(result.ratio - source / headset) <= 1e-4, 'ratio');
  assert.ok(Math.abs(result.sourcePpd * 360 - Math.min(width, 2 * height)) <= 0.02, 'width check at the limiting axis');
  assert.ok(Math.abs(result.sourcePpd * 180 - Math.min(width / 2, height)) <= 0.02, 'height check at the limiting axis');
  assert.ok(result.requiredWidth * 1 / 360 >= headset - 1e-12, 'required width reaches the density');
  assert.ok((result.requiredWidth - 1) / 360 < headset + 1e-12, 'required width is the smallest whole pixel');
  assert.ok(result.requiredHeight / 180 >= headset - 1e-12, 'required height reaches the density');
  assert.ok((result.requiredHeight - 1) / 180 < headset + 1e-12, 'required height is the smallest whole pixel');
  assert.equal(result.shortfallWidth, Math.max(0, result.requiredWidth - width), 'width shortfall');
  assert.equal(result.shortfallHeight, Math.max(0, result.requiredHeight - height), 'height shortfall');
  assert.ok(Math.abs(result.viewPixels - width * hfov / 360) <= 1e-3, 'pixels across the view');
  assert.ok(Math.abs(result.arcminutesPerPixel * width - 21600) <= 0.00006 * width + 1e-6, 'arcminute size');
  assert.ok(Math.abs(result.megapixels - width * height / 1000000) <= 1e-4, 'megapixels');
  assert.equal(result.verdict, source / headset >= 1.05 ? 'above' : source / headset >= 0.95 ? 'match' : 'below');
  plans += 1;
}
assert.equal(plans, 500, 'sweep coverage');

// Verdict bands are inclusive at 95% and 105%.
assert.equal(plan({ width: '5760', height: '2880', viewWidth: '1600', hfov: '95' }).ratio, 0.95);
assert.equal(plan({ width: '5760', height: '2880', viewWidth: '1600', hfov: '95' }).verdict, 'match');
assert.equal(plan({ width: '5760', height: '2880', viewWidth: '1601', hfov: '95' }).verdict, 'below');
assert.equal(plan({ width: '5760', height: '2880', viewWidth: '1448', hfov: '95' }).verdict, 'match');
assert.equal(plan({ width: '5760', height: '2880', viewWidth: '1447', hfov: '95' }).verdict, 'above');

// Extra refusals beyond the catalog cases.
const extra = [
  [{ width: '5760', height: '2880', viewWidth: '1832', hfov: '110.5.2' }, 'Horizontal field of view must be a number from 30 to 180.'],
  [{ width: '512', height: '256', viewWidth: '256', hfov: '30.0' }, null],
  [{ width: ' 5760 ', height: ' 2880 ', viewWidth: ' 1832 ', hfov: ' 110 ' }, null]
];
for (const [input, message] of extra) {
  assert.equal(failure(input), message, `extra refusal: ${JSON.stringify(input)}`);
}

// A tall narrow frame is height-limited, a wide short one is width-limited.
const tall = plan({ width: '512', height: '16384' });
assert.equal(tall.sourcePpd, tall.horizontalPpd);
assert.ok(tall.verticalPpd > tall.horizontalPpd);
const wide = plan({ width: '32768', height: '256' });
assert.equal(wide.sourcePpd, wide.verticalPpd);
assert.ok(wide.horizontalPpd > wide.verticalPpd);

// ---- Page contract.
for (const id of ['in-width', 'in-height', 'in-view', 'in-fov', 'ppd-form', 'out', 'err']) {
  assert.ok(html.includes(`id="${id}"`), `field ${id}`);
}
for (const id of ['in-width', 'in-height', 'in-view', 'in-fov']) {
  assert.ok(html.includes(`<label class="f" for="${id}">`), `label for ${id}`);
}
assert.match(html, /aria-live="polite"/, 'the result region announces changes');
assert.match(html, /role="alert"/, 'the error region is announced');
assert.match(html, /<div id="site-header"><\/div>/, 'the shared header mount is present');
assert.ok(!/https?:\/\//.test(html.slice(html.indexOf('<body>'))), 'the page body has no external URLs');
assert.ok(!/\.back\b/.test(html), 'the page adds no back link');
assert.ok(!/src="\/assets\/(?!app|theme-init)/.test(html), 'the page loads only the shared scripts');
assert.ok(html.includes('360°'), 'the page note states the longitude span');
assert.ok(html.includes('180°'), 'the page note states the latitude span');
assert.ok(html.includes('95%'), 'the page note states the match band');

console.log(`${slug}: ${record.testCases.length} catalog cases, ${plans} invariant plans, refusals and page contract ok`);
