/* Regression checks for the Halftone Screen Ruling Calculator: the catalog
   cases, invariant sweeps on the cell and tone model, the verdict bands, the
   refusal edges and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'halftone-screen-ruling-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* halftone-screen-core:start */';
const endMarker = '/* halftone-screen-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = HalftoneScreenCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Halftone Screen Ruling Calculator');
assert.equal(record.category, 'Design');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
for (const tag of ['design', 'print', 'halftone', 'screen-ruling', 'lpi', 'gray-levels']) {
  assert.ok(record.tags.includes(tag), `tag ${tag}`);
}
assert.ok(record.aliases.length >= 8, 'aliases cover the search spellings');
assert.ok(record.method.length > 900, 'method records the arithmetic');
assert.equal(record.sources.length, 3, 'three sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'every source has an https URL');
  assert.ok(source.title.length > 40, 'the source titles describe what they support');
}
assert.match(record.sources[0].url, /laserwriters\.html$/, 'the first source documents the gray-level formula');
assert.match(record.sources[1].url, /Lines_per_inch$/, 'the second source documents the image resolution rule');
assert.match(record.sources[2].url, /Halftone$/, 'the third source documents the screen ruling');

assert.equal(catalog.tools.length, 2859, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2598, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Design').length, 71, 'Design count');

// The slug, name and aliases must not be shared with another record.
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const others = [tool.slug, tool.name, ...(tool.aliases || [])].map((value) => value.toLowerCase());
  for (const value of [record.slug, record.name, ...record.aliases]) {
    assert.ok(!others.includes(value.toLowerCase()), `"${value}" collides with ${tool.slug}`);
  }
}

const plan = (overrides = {}) => C.calculate({ ruling: '150', device: '2400', ...overrides });
const failure = (overrides) => {
  try {
    plan(overrides);
  } catch (error) {
    return error.message;
  }
  return null;
};

// The default pairing: a 150 lpi screen on a 2,400 dpi device.
const standard = plan();
assert.equal(standard.spotsPerSide, 16);
assert.equal(standard.cellSide, 16);
assert.equal(standard.spots, 256);
assert.equal(standard.tones, 257);
assert.equal(standard.toneShortfall, 0);
assert.equal(standard.maxRuling, 150);
assert.equal(standard.requiredDevice, 2400);
assert.equal(standard.imagePpiMin, 225);
assert.equal(standard.imagePpiMax, 300);
assert.equal(standard.rulingPerCm, 59.06);
assert.equal(standard.verdict, 'full');

const cases = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of record.testCases) {
  cases[testCase.kind] += 1;
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, `${testCase.name}: refusal text`);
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

// ---- Invariant sweep: any ruling and device resolution must agree with the
//      whole-spot cell identities and the 256-tone crossing.
let plans = 0;
let seed = 0x48a1;
const random = () => {
  seed = (1664525 * seed + 1013904223) >>> 0;
  return seed / 0x100000000;
};
for (let i = 0; i < 500; i += 1) {
  const ruling = 20 + Math.floor(random() * 381);
  const floorDevice = Math.max(300, ruling);
  const device = floorDevice + Math.floor(random() * (9600 - floorDevice + 1));
  const result = plan({ ruling: String(ruling), device: String(device) });
  const ratio = device / ruling;
  const side = Math.floor(ratio);
  assert.ok(Math.abs(result.spotsPerSide - ratio) <= 1e-4 * Math.max(1, ratio), 'spots per cell side');
  assert.equal(result.cellSide, side, 'the whole-spot side');
  assert.equal(result.spots, side * side, 'spots in the cell');
  assert.equal(result.tones, side * side + 1, 'gray levels from blank to solid');
  assert.equal(result.toneShortfall, Math.max(0, 256 - result.tones), 'shortfall to 256');
  assert.equal(result.maxRuling, Math.floor(device / 16), 'finest ruling at 256 tones');
  assert.equal(result.requiredDevice, ruling * 16, 'resolution for 256 tones');
  assert.ok(Math.abs(result.imagePpiMin - ruling * 1.5) <= 0.0051, 'image resolution is 1.5x');
  assert.equal(result.imagePpiMax, ruling * 2, 'image resolution ceiling');
  assert.ok(Math.abs(result.rulingPerCm * 2.54 - ruling) <= 0.013, 'metric ruling');
  assert.equal(result.verdict,
    result.tones >= 256 ? 'full' : result.tones >= 128 ? 'near' : result.tones >= 64 ? 'stepped' : 'coarse');
  if (result.toneShortfall === 0) assert.equal(result.verdict, 'full');
  plans += 1;
}
assert.equal(plans, 500, 'sweep coverage');

// At the resolution it names for 256 tones the cell is exactly 16 spots wide.
for (const ruling of [20, 60, 85, 100, 133, 150, 175, 200, 300, 400]) {
  const at = plan({ ruling: String(ruling), device: String(ruling * 16) });
  assert.equal(at.cellSide, 16, `${ruling} lpi needs a 16 spot cell`);
  assert.equal(at.tones, 257, `${ruling} lpi reaches 257 tones at 16x`);
  assert.ok(at.maxRuling >= ruling, `${ruling} lpi is not finer than the device allows`);
  const below = plan({ ruling: String(ruling), device: String(ruling * 16 - 1) });
  assert.equal(below.cellSide, 15, `${ruling} lpi drops to 15 spots one dpi short`);
  assert.equal(below.tones, 226, `${ruling} lpi loses tones one dpi short`);
}

// More device resolution never lowers the tone count at a fixed ruling.
for (const ruling of [20, 85, 150, 300, 400]) {
  let previous = 0;
  for (let device = Math.max(300, ruling); device <= 9600; device += 37) {
    const result = plan({ ruling: String(ruling), device: String(device) });
    assert.ok(result.tones >= previous, `tones stay monotonic at ${ruling} lpi / ${device} dpi`);
    previous = result.tones;
  }
}

// Verdict bands switch at 64, 128 and 256 tones.
assert.equal(plan({ ruling: '40', device: '300' }).tones, 50);
assert.equal(plan({ ruling: '40', device: '300' }).verdict, 'coarse');
assert.equal(plan({ ruling: '37', device: '300' }).tones, 65);
assert.equal(plan({ ruling: '37', device: '300' }).verdict, 'stepped');
assert.equal(plan({ ruling: '27', device: '300' }).tones, 122);
assert.equal(plan({ ruling: '27', device: '300' }).verdict, 'stepped');
assert.equal(plan({ ruling: '25', device: '300' }).tones, 145);
assert.equal(plan({ ruling: '25', device: '300' }).verdict, 'near');
assert.equal(plan({ ruling: '20', device: '320' }).tones, 257);
assert.equal(plan({ ruling: '20', device: '320' }).verdict, 'full');

// Extra refusals and accepted spellings beyond the catalog cases.
const extra = [
  [{ ruling: '150.0.0', device: '2400' }, 'Screen ruling must be a whole number from 20 to 400.'],
  [{ ruling: ' ', device: '2400' }, 'Screen ruling is required.'],
  [{ ruling: '150', device: ' 2400 ' }, null],
  [{ ruling: '0150', device: '2400' }, null]
];
for (const [input, message] of extra) {
  assert.equal(failure(input), message, `extra refusal: ${JSON.stringify(input)}`);
}
assert.equal(plan({ ruling: '0150', device: '2400' }).ruling, 150);

// ---- Page contract.
for (const id of ['in-ruling', 'in-device', 'halftone-form', 'out', 'err']) {
  assert.ok(html.includes(`id="${id}"`), `field ${id}`);
}
for (const id of ['in-ruling', 'in-device']) {
  assert.ok(html.includes(`<label class="f" for="${id}">`), `label for ${id}`);
}
assert.match(html, /aria-live="polite"/, 'the result region announces changes');
assert.match(html, /role="alert"/, 'the error region is announced');
assert.match(html, /<div id="site-header"><\/div>/, 'the shared header mount is present');
assert.ok(!/https?:\/\//.test(html.slice(html.indexOf('<body>'))), 'the page body has no external URLs');
assert.ok(!/\.back\b/.test(html), 'the page adds no back link');
assert.ok(!/src="\/assets\/(?!app|theme-init)/.test(html), 'the page loads only the shared scripts');
assert.ok(html.includes('16 × 16'), 'the page note states the 256-tone cell');
assert.ok(html.includes('1.5 to 2'), 'the page note states the image resolution rule');
assert.ok(html.includes('256'), 'the page note states the 8-bit tone target');

console.log(`${slug}: ${record.testCases.length} catalog cases, ${plans} invariant plans, refusals and page contract ok`);
