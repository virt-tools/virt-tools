/* Regression checks for the SVG to PNG Converter: the catalog cases, the size
   and unit arithmetic, the output identities, refusals and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'svg-to-png-converter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* svg-png-core:start */';
const endMarker = '/* svg-png-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = SvgPngCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'SVG to PNG Converter');
assert.equal(record.category, 'Image');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
for (const tag of ['image', 'svg', 'png', 'raster', 'vector', 'bitmap', 'transparency', 'conversion']) {
  assert.ok(record.tags.includes(tag), `tag ${tag}`);
}
assert.ok(record.aliases.length >= 12, 'aliases cover the search spellings');
assert.ok(record.method.length > 900, 'method records the arithmetic');
assert.equal(record.sources.length, 3, 'three sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'every source has an https URL');
  assert.ok(source.title.length > 50, 'the source titles describe what they support');
}
assert.match(record.sources[0].url, /viewBox$/, 'the first source is the viewBox reference');

assert.equal(catalog.tools.length, 2872, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2611, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Image').length, 72, 'Image count');

// The slug, name and aliases must not be shared with another record.
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const others = [tool.slug, tool.name, ...(tool.aliases || [])].map((value) => value.toLowerCase());
  for (const value of [record.slug, record.name, ...record.aliases]) {
    assert.ok(!others.includes(value.toLowerCase()), `"${value}" collides with ${tool.slug}`);
  }
}

const close = (actual, expected, label, tolerance = 1e-9) => {
  assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)),
    `${label}: expected ${expected}, got ${actual}`);
};

function outcome(markup, width) {
  const parsed = C.parseSvg(markup);
  const spec = C.plan(parsed, width);
  return Object.assign({}, parsed, spec);
}
function failure(markup, width) {
  try {
    outcome(markup, width);
  } catch (error) {
    return error.message;
  }
  return null;
}

// ---- The catalog cases replay through the shipped core.
const cases = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of record.testCases) {
  cases[testCase.kind] += 1;
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input.markup, testCase.input.width), testCase.expectedError,
      `${testCase.name}: refusal text`);
    continue;
  }
  const result = outcome(testCase.input.markup, testCase.input.width);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    const actual = result[key];
    if (typeof expected === 'number') {
      close(actual, expected, `${testCase.name}: ${key}`);
    } else {
      assert.equal(actual, expected, `${testCase.name}: ${key}`);
    }
  }
}
assert.equal(cases.golden, 8, 'eight golden cases');
assert.equal(cases.boundary, 8, 'eight boundary cases');
assert.equal(cases.validation, 12, 'twelve validation cases');
assert.equal(record.testCases.length, 28, 'twenty-eight catalog cases');

// ---- Absolute units follow the CSS reference pixel, independently tabulated here.
const unitTable = [
  ['10', 10], ['10px', 10], [' 10 ', 10], ['+10', 10], ['.5', 0.5], ['10.25px', 10.25],
  ['10PX', 10], ['1in', 96], ['72pt', 96], ['6pc', 96], ['2.54cm', 96], ['25.4mm', 96],
  ['101.6Q', 96], ['0.5in', 48], ['1pt', 96 / 72], ['1Q', 96 / 101.6],
];
for (const [raw, expected] of unitTable) {
  close(C.parseLength(raw), expected, `parseLength(${JSON.stringify(raw)})`);
}
for (const raw of ['', null, undefined, '10%', '2em', '3ex', '1rem', 'auto', '0', '-5', '1e2',
  '10 feet', 'px', 'nan', 'Infinity']) {
  assert.equal(C.parseLength(raw), null, `parseLength(${JSON.stringify(raw)}) is not a size`);
}
assert.equal(C.PIXELS_PER_INCH, 96, 'the reference inch is 96 px');
assert.equal(C.MAX_SIDE, 8192, 'side limit');
assert.equal(C.MAX_PIXELS, 16777216, 'area limit');

// ---- viewBox parsing: four finite numbers, a positive width and height.
const boxes = [
  ['0 0 100 50', { x: 0, y: 0, width: 100, height: 50 }],
  ['0,0,100,50', { x: 0, y: 0, width: 100, height: 50 }],
  [' 0 0 100 50 ', { x: 0, y: 0, width: 100, height: 50 }],
  ['-50 -25 100 50', { x: -50, y: -25, width: 100, height: 50 }],
  ['0 0 10.5 5.25', { x: 0, y: 0, width: 10.5, height: 5.25 }],
];
for (const [raw, expected] of boxes) {
  const parsed = C.parseViewBox(raw);
  assert.ok(parsed, `viewBox ${raw} parses`);
  for (const key of ['x', 'y', 'width', 'height']) {
    close(parsed[key], expected[key], `viewBox ${raw} ${key}`);
  }
}
for (const raw of ['', null, '0 0 100', '0 0 0 50', '0 0 100 0', 'a b c d', '0 0 100 50 5', '-1 -1']) {
  assert.equal(C.parseViewBox(raw), null, `viewBox ${JSON.stringify(raw)} is refused`);
}

// ---- The root attributes are read, nested ones are not.
const nested = C.parseSvg('<svg viewBox="0 0 10 10"><rect width="999" height="999"/></svg>');
assert.equal(nested.intrinsicWidth, 10, 'a nested width is ignored');
assert.equal(nested.intrinsicHeight, 10, 'a nested height is ignored');
const stroked = C.parseSvg('<svg width="80" height="40" stroke-width="4"><rect width="80" height="40"/></svg>');
assert.equal(stroked.intrinsicWidth, 80, 'stroke-width is not read as width');

// ---- Height follows the ratio: height = round(width / aspect), pixels = w * h.
let grids = 0;
let skipped = 0;
for (let vw = 1; vw <= 12; vw += 1) {
  for (let vh = 1; vh <= 12; vh += 1) {
    const parsed = C.parseSvg(`<svg viewBox="0 0 ${vw} ${vh}"><rect width="${vw}" height="${vh}"/></svg>`);
    close(parsed.aspect, vw / vh, 'aspect follows the viewBox');
    for (let width = 1; width <= 64; width += 1) {
      const expectedHeight = Math.max(1, Math.round(width / (vw / vh)));
      if (expectedHeight > C.MAX_SIDE) {
        assert.match(failure(`<svg viewBox="0 0 ${vw} ${vh}"/>`, String(width)), /over the 8192 px limit/);
        skipped += 1;
        continue;
      }
      if (width * expectedHeight > C.MAX_PIXELS) {
        assert.match(failure(`<svg viewBox="0 0 ${vw} ${vh}"/>`, String(width)), /megapixels/);
        skipped += 1;
        continue;
      }
      const spec = C.plan(parsed, String(width));
      assert.equal(spec.height, expectedHeight, 'height rounds from the ratio');
      assert.equal(spec.pixels, width * spec.height, 'pixels is width times height');
      close(spec.megapixels, width * spec.height / 1e6, 'megapixels');
      grids += 1;
    }
  }
}
assert.equal(grids + skipped, 12 * 12 * 64, 'every grid point is either computed or refused');
assert.ok(grids > 8000, 'the grid computes nearly every point');

// ---- The chosen width is honoured exactly and the ratio is preserved within a pixel.
let previous = 0;
for (let width = 1; width <= 400; width += 1) {
  const parsed = C.parseSvg('<svg viewBox="0 0 160 90"><rect width="160" height="90"/></svg>');
  const spec = C.plan(parsed, String(width));
  assert.equal(spec.width, width, 'the requested width is kept');
  assert.ok(Math.abs(spec.width / spec.height - 160 / 90) <= 1 / spec.height + 1e-12, 'aspect preserved');
  assert.ok(spec.height >= previous, 'height is monotone in width');
  previous = spec.height;
}

// ---- Random documents keep the identities and the limits.
let seed = 0x2f6e2b1;
const random = () => {
  seed = (1664525 * seed + 1013904223) >>> 0;
  return seed / 0x100000000;
};
for (let step = 0; step < 300; step += 1) {
  const vw = Math.round((1 + random() * 3999) * 10) / 10;
  const vh = Math.round((1 + random() * 3999) * 10) / 10;
  const width = 1 + Math.floor(random() * 8192);
  const markup = `<svg viewBox="0 0 ${vw} ${vh}"><rect width="${vw}" height="${vh}"/></svg>`;
  const parsed = C.parseSvg(markup);
  close(parsed.aspect, vw / vh, 'random aspect');
  let spec;
  try {
    spec = C.plan(parsed, String(width));
  } catch (error) {
    assert.match(error.message, /over the 8192 px limit|megapixels/, 'only the limits refuse');
    continue;
  }
  assert.equal(spec.width, width, 'random width kept');
  assert.equal(spec.height, Math.max(1, Math.round(width / (vw / vh))), 'random height');
  assert.equal(spec.pixels, spec.width * spec.height, 'random pixels');
  assert.ok(spec.width <= C.MAX_SIDE && spec.height <= C.MAX_SIDE, 'random sides inside the limit');
  assert.ok(spec.pixels <= C.MAX_PIXELS, 'random area inside the limit');
}

// ---- Refusal edges and accepted spellings beyond the catalog cases.
assert.equal(failure('<svg></svg>', '100'),
  'The SVG has no viewBox and no absolute width and height, so there is no size to render at.',
  'an empty svg has no size');
assert.equal(failure('<svg viewBox="0 0 10 10"/>', ' 800 '), null, 'whitespace around the width is fine');
assert.equal(failure('<svg viewBox="0 0 10 10"/>', '0800'), null, 'leading zeros are read as a number');
assert.equal(C.plan(C.parseSvg('<svg viewBox="0 0 10 10"/>'), '0800').width, 800, 'leading zeros keep the value');
assert.equal(failure('<svg viewBox="0 0 10 10"/>', '-1'),
  'The output width must be a whole number of pixels from 1 to 8192.', 'a negative width is refused');
assert.equal(failure('<svg viewBox="0 0 10 10"/>', '1e3'),
  'The output width must be a whole number of pixels from 1 to 8192.', 'an exponent width is refused');
assert.equal(failure('<svg viewBox="0 0 8192 2000"/>', ' 8192 '), null,
  'the maximum width is allowed when the area fits');
assert.equal(C.plan(C.parseSvg('<svg viewBox="0 0 8192 2000"/>'), '8192').pixels, 8192 * 2000,
  'the maximum width and side are allowed together');
assert.match(failure('<svg viewBox="0 0 10 10000"/>', '16'), /16000 px tall/);
assert.match(failure('<svg viewBox="0 0 1 1"/>', '4097'), /about 16\.8 megapixels/);
assert.equal(failure('<svg viewBox="0 0 1 1"/>', '4096'), null, 'sixteen mebipixels is the cap');
assert.equal(failure('<svg width="100%" height="100%" viewBox="0 0 10 10"/>', '10'), null,
  'percent sizes fall back to the viewBox');
assert.equal(failure('<svg width="10mm" height="10mm"/>', '100'), null,
  'millimetres are an absolute size');
close(C.parseSvg('<svg width="10mm" height="10mm"/>').intrinsicWidth, 96 / 2.54,
  'a millimetre width becomes reference pixels');
assert.equal(C.parseSvg('<svg viewBox="0 0 10 10"/>').hasViewBox, true, 'viewBox flag');
assert.equal(C.parseSvg('<svg width="10" height="10"/>').hasViewBox, false, 'no viewBox flag');
assert.equal(C.parseSvg('<svg width="20000" height="10000"/>').defaultWidth, 8192, 'default width capped');
assert.equal(C.parseSvg('<svg height="1" width="0.25"/>').defaultWidth, 1, 'default width floor');
assert.equal(failure('<svg viewBox="0 0 10 10"><script src="x.js"></script></svg>', '10'),
  'The SVG contains a <script> element; remove it before converting.', 'a script element is refused');
assert.equal(failure('<SVG viewBox="0 0 10 10"></SVG>', '10'),
  'The markup has no <svg> root element.', 'the root element is case-sensitive');

// ---- Page contract.
for (const id of ['svg-form', 'drop', 'in-file', 'in-markup', 'in-width', 'in-bg', 'color-field',
  'in-color', 'err', 'out', 'status']) {
  assert.ok(html.includes(`id="${id}"`), `field ${id}`);
}
for (const id of ['in-file', 'in-markup', 'in-width', 'in-bg', 'in-color']) {
  assert.ok(html.includes(`<label class="f" for="${id}">`), `label for ${id}`);
}
assert.match(html, /aria-live="polite"/, 'the status region announces changes');
assert.match(html, /role="alert"/, 'the error region is announced');
assert.match(html, /<div id="site-header"><\/div>/, 'the shared header mount is present');
const body = html.slice(html.indexOf('<body>'));
assert.ok(!/https?:\/\//.test(body.split('http://www.w3.org/2000/svg').join('')),
  'the page body has no external URLs beyond the SVG namespace');
assert.ok(html.includes('root.namespaceURI !== "http://www.w3.org/2000/svg"'),
  'the renderer adds the SVG namespace when the source omits it');
assert.ok(!/\.back\b/.test(html), 'the page adds no back link');
assert.ok(!/src="\/assets\/(?!app|theme-init)/.test(html), 'the page loads only the shared scripts');
assert.ok(!/(?:innerHTML|outerHTML)\s*=|insertAdjacentHTML|document\.write/.test(html),
  'the page never writes markup into the document');
assert.ok(html.includes('color:var(--on-accent,#fff)'), 'the primary button uses the theme on-accent token');
assert.ok(html.includes('cannot fetch external images'), 'the page states the image-loading restriction');
assert.ok(html.includes('refuses markup that still contains'), 'the page states the script refusal');
assert.ok(!/on(?:click|load|error|submit)="/.test(html), 'the page binds events in script, not attributes');

console.log(`${slug}: ${record.testCases.length} catalog cases, ${grids} identity grids, `
  + 'unit table, random sweep, refusals and page contract ok');
