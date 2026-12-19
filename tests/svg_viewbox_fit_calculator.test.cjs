/* SVG viewBox fit calculator: an independent content-first model, the recorded
Chromium matrices, the meet/slice invariants, the refusals, the catalog cases,
the uniqueness guards and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'svg-viewbox-fit-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const startMarker = '/* viewbox-fit-core:start */';
const endMarker = '/* viewbox-fit-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { Math, Number, String, Object, JSON, RegExp, Array, Error, isFinite, module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = SvgViewBoxFit;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.fit(input.viewBox, input.width, input.height, input.par));
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};
const pick = (object, dotted) => dotted.split('.').reduce((value, key) => (value == null ? value : value[key]), object);
const near = (actual, expected, tolerance, label) =>
  assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)),
    `${label}: ${actual} vs ${expected}`);

// ---- Exported contract.
assert.deepEqual(Object.keys(C).sort(),
  ['DEFAULTS', 'MAX_VIEWPORT', 'fit', 'num', 'parsePreserveAspectRatio', 'parseViewBox', 'parseViewport']);
assert.deepEqual(plain(C.DEFAULTS), { viewBox: '0 0 24 24', width: '64', height: '40', par: 'xMidYMid meet' });
assert.equal(C.MAX_VIEWPORT, 1000000);

// ---- An independent model. The page starts from the scale and adds the alignment
// offset to the translate; this model builds the fitted content box first and
// derives the translate from where its corner landed, so a shared mistake in
// either derivation shows up as a disagreement.
const fractionX = { xMin: 0, xMid: 0.5, xMax: 1 };
const fractionY = { YMin: 0, YMid: 0.5, YMax: 1 };
function contentModel(viewBoxText, vpw, vph, par) {
  const [vx, vy, vw, vh] = viewBoxText.replace(/,/g, ' ').split(/\s+/).filter(Boolean).map(Number);
  const tokens = par.split(/\s+/);
  if (tokens[0] === 'defer') tokens.shift();
  const align = tokens[0];
  const meetOrSlice = tokens.length > 1 ? tokens[1] : 'meet';
  let sx; let sy; let cw; let ch; let left; let top;
  if (align === 'none') {
    sx = vpw / vw; sy = vph / vh; cw = vpw; ch = vph; left = 0; top = 0;
  } else {
    sx = sy = meetOrSlice === 'slice' ? Math.max(vpw / vw, vph / vh) : Math.min(vpw / vw, vph / vh);
    cw = vw * sx; ch = vh * sy;
    left = (vpw - cw) * fractionX['x' + align.slice(1, 4)];
    top = (vph - ch) * fractionY[align.slice(4)];
  }
  const visibleW = Math.max(0, Math.min(left + cw, vpw) - Math.max(left, 0));
  const visibleH = Math.max(0, Math.min(top + ch, vph) - Math.max(top, 0));
  return {
    sx, sy, tx: left - vx * sx, ty: top - vy * sy,
    cw, ch, left, top, right: vpw - left - cw, bottom: vph - top - ch,
    visibleFraction: (visibleW * visibleH) / (cw * ch),
    fillFraction: (visibleW * visibleH) / (vpw * vph),
  };
}

const aligns = ['none', 'xMinYMin', 'xMidYMin', 'xMaxYMin', 'xMinYMid', 'xMidYMid', 'xMaxYMid',
  'xMinYMax', 'xMidYMax', 'xMaxYMax'];
let sweep = 0;
for (const viewBox of ['0 0 24 24', '-1 -1 20 10', '0 0 100 50', '10 20 30 40', '0 0 0.5 0.5', '-5 2.5 12.5 7.5']) {
  for (const [vpw, vph] of [[64, 40], [100, 100], [300, 300], [100, 200], [3000, 2001], [1, 1]]) {
    for (const align of aligns) {
      for (const meetOrSlice of align === 'none' ? [''] : ['meet', 'slice']) {
        const par = (align + (meetOrSlice ? ' ' + meetOrSlice : '')).trim();
        const actual = run({ viewBox, width: String(vpw), height: String(vph), par });
        const model = contentModel(viewBox, vpw, vph, par);
        const where = `${viewBox} in ${vpw}x${vph} ${par}`;
        near(actual.sx, model.sx, 1e-12, 'scale x ' + where);
        near(actual.sy, model.sy, 1e-12, 'scale y ' + where);
        near(actual.tx, model.tx, 1e-12, 'translate x ' + where);
        near(actual.ty, model.ty, 1e-12, 'translate y ' + where);
        near(actual.content.w, model.cw, 1e-12, 'content width ' + where);
        near(actual.content.h, model.ch, 1e-12, 'content height ' + where);
        near(actual.content.x, model.left, 1e-12, 'content x ' + where);
        near(actual.content.y, model.top, 1e-12, 'content y ' + where);
        near(actual.edges.left, model.left, 1e-12, 'left edge ' + where);
        near(actual.edges.top, model.top, 1e-12, 'top edge ' + where);
        near(actual.edges.right, model.right, 1e-12, 'right edge ' + where);
        near(actual.edges.bottom, model.bottom, 1e-12, 'bottom edge ' + where);
        near(actual.visibleFraction, model.visibleFraction, 1e-12, 'visible share ' + where);
        near(actual.fillFraction, model.fillFraction, 1e-12, 'filled share ' + where);
        // The matrix is a translate and a scale, so the content rectangle is
        // exactly the viewBox mapped through it.
        near(actual.matrix[0], actual.sx, 1e-12, 'matrix a ' + where);
        near(actual.matrix[3], actual.sy, 1e-12, 'matrix d ' + where);
        near(actual.matrix[4], actual.tx, 1e-12, 'matrix e ' + where);
        near(actual.matrix[5], actual.ty, 1e-12, 'matrix f ' + where);
        assert.equal(actual.matrix[1], 0, 'matrix b stays zero ' + where);
        assert.equal(actual.matrix[2], 0, 'matrix c stays zero ' + where);
        sweep += 1;
      }
    }
  }
}
assert.equal(sweep, 6 * 6 * (9 * 2 + 1), 'sweep size');

// ---- Meet fits and slice covers, whatever the alignment, and the alignment only
// decides where the spare space sits.
for (const viewBox of ['0 0 24 24', '-1 -1 20 10', '0 0 16 9']) {
  for (const [vpw, vph] of [[64, 40], [40, 64], [100, 100], [1000, 200]]) {
    for (const align of aligns.filter((value) => value !== 'none')) {
      const meet = run({ viewBox, width: String(vpw), height: String(vph), par: align + ' meet' });
      for (const edge of ['left', 'right', 'top', 'bottom']) {
        assert.ok(meet.edges[edge] > -1e-9, `meet never crops the ${edge} (${viewBox} ${align})`);
      }
      near(meet.visibleFraction, 1, 1e-12, 'a meet shows the whole viewBox');
      const slice = run({ viewBox, width: String(vpw), height: String(vph), par: align + ' slice' });
      for (const edge of ['left', 'right', 'top', 'bottom']) {
        assert.ok(slice.edges[edge] < 1e-9, `slice never leaves a bar at the ${edge} (${viewBox} ${align})`);
      }
      near(slice.fillFraction, 1, 1e-12, 'a slice fills the whole viewport');
      // Spare space adds up: the bars on one axis are exactly what is left over.
      near(meet.content.w + meet.edges.left + meet.edges.right, vpw, 1e-9, 'meet width adds up');
      near(meet.content.h + meet.edges.top + meet.edges.bottom, vph, 1e-9, 'meet height adds up');
      near(slice.content.w + slice.edges.left + slice.edges.right, vpw, 1e-9, 'slice width adds up');
      near(slice.content.h + slice.edges.top + slice.edges.bottom, vph, 1e-9, 'slice height adds up');
    }
  }
}

// ---- none is the only alignment that scales the axes separately.
for (const [vpw, vph] of [[64, 40], [100, 300], [7, 7]]) {
  const stretched = run({ viewBox: '0 0 100 50', width: String(vpw), height: String(vph), par: 'none' });
  near(stretched.sx, vpw / 100, 1e-12, 'none scale x');
  near(stretched.sy, vph / 50, 1e-12, 'none scale y');
  assert.equal(stretched.uniform, false, 'none is not uniform');
  for (const edge of ['left', 'right', 'top', 'bottom']) near(stretched.edges[edge], 0, 1e-12, 'none leaves no gap at the ' + edge);
  near(stretched.visibleFraction, 1, 1e-12, 'none shows everything');
  near(stretched.fillFraction, 1, 1e-12, 'none fills the viewport');
  // The slice keyword is ignored when the alignment is none, exactly as the spec says.
  assert.equal(run({ viewBox: '0 0 100 50', width: String(vpw), height: String(vph), par: 'none slice' }).meetOrSlice,
    'none', 'none ignores slice');
}

// ---- The recorded Chromium matrices. Each case is an svg with the given width,
// height, viewBox and preserveAspectRatio; the matrix is what the browser gave a
// group inside it, so this is the rendering engine's own answer rather than a
// second reading of the spec.
const fixture = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/svg_viewbox_fit_matrix.json'), 'utf8'));
assert.ok(fixture.cases.length >= 78, 'the fixture covers a broad sweep');
const alignsSeen = new Set(fixture.cases.map((testCase) => testCase.preserveAspectRatio.split(' ')[0]));
assert.equal(alignsSeen.size, 10, 'every alignment keyword is recorded');
for (const testCase of fixture.cases) {
  const actual = run({
    viewBox: testCase.viewBox,
    width: String(testCase.viewport[0]),
    height: String(testCase.viewport[1]),
    par: testCase.preserveAspectRatio,
  });
  const where = `${testCase.viewBox} in ${testCase.viewport.join('x')} ${testCase.preserveAspectRatio}`;
  testCase.matrix.forEach((value, index) => {
    // Chromium keeps the CTM in single precision, so the bound is relative.
    assert.ok(Math.abs(actual.matrix[index] - value) <= 1e-5 * Math.max(1, Math.abs(value)),
      `matrix[${index}] ${where}: ${actual.matrix[index]} vs ${value}`);
  });
  near(actual.sx, testCase.scale[0], 1e-5, 'fixture scale x ' + where);
  near(actual.sy, testCase.scale[1], 1e-5, 'fixture scale y ' + where);
  for (const [index, key] of ['x', 'y', 'w', 'h'].entries()) {
    near(actual.content[key], testCase.content[index], 1e-5, `fixture content ${key} ${where}`);
  }
}

// ---- Refusals name the field to fix.
const base = { viewBox: '0 0 24 24', width: '64', height: '40', par: 'xMidYMid meet' };
const refusal = (patch, message, field) => {
  const input = Object.assign({}, base, patch);
  assert.equal(failure(input), message, 'refused: ' + message);
  try { run(input); } catch (error) { assert.equal(error.field, field, 'the error names the field'); }
};
refusal({ viewBox: '' }, 'Enter a viewBox, for example 0 0 24 24.', 'viewbox');
refusal({ viewBox: '0 0 24' },
  'The viewBox needs four numbers - min-x, min-y, width and height - separated by spaces or commas; this one has 3 numbers.', 'viewbox');
refusal({ viewBox: '0 0 24 24 24' },
  'The viewBox needs four numbers - min-x, min-y, width and height - separated by spaces or commas; this one has 5 numbers.', 'viewbox');
refusal({ viewBox: '0 0 wide 24' }, 'The viewBox has "wide", which is not a number.', 'viewbox');
refusal({ viewBox: '0 0 24 NaN' }, 'The viewBox has "NaN", which is not a number.', 'viewbox');
refusal({ viewBox: '0 0 -24 24' },
  'The viewBox width or height is negative; SVG treats a negative width or height as an invalid viewBox and ignores the attribute.', 'viewbox');
refusal({ viewBox: '0 0 24 -1' },
  'The viewBox width or height is negative; SVG treats a negative width or height as an invalid viewBox and ignores the attribute.', 'viewbox');
refusal({ viewBox: '0 0 24 0' }, 'The viewBox width or height is zero, which disables rendering of the element.', 'viewbox');
refusal({ width: '' }, 'Enter the viewport width in pixels.', 'vpw');
refusal({ height: '  ' }, 'Enter the viewport height in pixels.', 'vph');
refusal({ width: 'wide' }, 'The viewport width must be a number in pixels.', 'vpw');
refusal({ height: '0' }, 'The viewport height must be greater than zero.', 'vph');
refusal({ width: '-10' }, 'The viewport width must be greater than zero.', 'vpw');
refusal({ width: '1000001' },
  'The viewport width is above 1,000,000 px; use the size the element is actually rendered at.', 'vpw');
refusal({ par: 'xMid' }, '"xMid" is not an alignment keyword; use none or xMin, xMid or xMax combined with YMin, YMid or YMax, as in xMidYMid.', 'par');
refusal({ par: 'middle' }, '"middle" is not an alignment keyword; use none or xMin, xMid or xMax combined with YMin, YMid or YMax, as in xMidYMid.', 'par');
refusal({ par: 'xMidYMid meets' }, '"meets" follows the alignment keyword, but the second keyword is meet or slice.', 'par');
refusal({ par: 'xMidYMid meet extra' },
  'The preserveAspectRatio value "xMidYMid meet extra" has more than two keywords; use an alignment keyword and optionally meet or slice.', 'par');
refusal({ par: 'defer' }, 'The preserveAspectRatio value has "defer" but no alignment keyword after it.', 'par');

// ---- Parsers and formatting.
assert.deepEqual(plain(C.parseViewBox('0,0,24,24')), { x: 0, y: 0, w: 24, h: 24 });
assert.deepEqual(plain(C.parseViewBox(' -1.5  2 10 2.5 ')), { x: -1.5, y: 2, w: 10, h: 2.5 });
assert.deepEqual(plain(C.parsePreserveAspectRatio('')), { align: 'xMidYMid', meetOrSlice: 'meet', deferred: false });
assert.deepEqual(plain(C.parsePreserveAspectRatio('xMaxYMin')), { align: 'xMaxYMin', meetOrSlice: 'meet', deferred: false });
assert.deepEqual(plain(C.parsePreserveAspectRatio('defer xMinYMax slice')),
  { align: 'xMinYMax', meetOrSlice: 'slice', deferred: true });
assert.equal(C.num(12), '12');
assert.equal(C.num(1.6666666666), '1.666667');
assert.equal(C.num(-150), '-150');
assert.equal(C.num(0), '0');
assert.equal(C.num(-0), '0');
assert.equal(C.num(0.5), '0.5');
assert.equal(C.num(1 / 3), '0.333333');

// ---- The transform string is the matrix in SVG syntax.
const shown = run({ viewBox: '0 0 24 24', width: '64', height: '40', par: 'xMidYMid meet' });
assert.equal(shown.transform, 'translate(12 0) scale(1.666667 1.666667)');
assert.equal(shown.cssDecl, 'object-fit: contain; object-position: center center;');
assert.equal(shown.bgDecl, 'background-size: contain; background-position: center center;');

// ---- Catalog cases.
assert.equal(record.testCases.length, 26, 'the record ships twenty-six cases');
const counts = { golden: 0, boundary: 0, validation: 0 };
let checked = 0;
for (const testCase of record.testCases) {
  counts[testCase.kind] += 1;
  const message = failure(testCase.input);
  if (testCase.expected && testCase.expected.expectedError) {
    assert.equal(message, testCase.expected.expectedError, testCase.name);
    try { run(testCase.input); } catch (error) { assert.equal(error.field, testCase.expected.expectedField, testCase.name); }
    continue;
  }
  assert.equal(message, null, testCase.name + ' should compute: ' + message);
  const result = run(testCase.input);
  for (const [target, expected] of Object.entries(testCase.expected)) {
    const actual = pick(result, target);
    if (typeof expected === 'number' && typeof actual === 'number') {
      assert.ok(Math.abs(actual - expected) <= 1e-9 * Math.max(1, Math.abs(expected)),
        `${testCase.name}: ${target} ${actual} vs ${expected}`);
    } else {
      assert.equal(actual, expected, `${testCase.name}: ${target}`);
    }
    checked += 1;
  }
}
assert.deepEqual(counts, { golden: 11, boundary: 4, validation: 11 }, 'case mix');
assert.ok(checked >= 120, 'the cases replay many fields: ' + checked);

// ---- Counts the release ships.
assert.equal(catalog.tools.length, 3077, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2815, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Design').length, 80, 'Design count');

// ---- Uniqueness: no other record shares the slug, name, alias or tag set.
const others = catalog.tools.filter((tool) => tool.slug !== slug);
assert.ok(!others.some((tool) => tool.name.toLowerCase() === record.name.toLowerCase()));
const aliases = new Set(others.flatMap((tool) => (tool.aliases || []).map((alias) => alias.toLowerCase())));
for (const alias of record.aliases) assert.ok(!aliases.has(alias.toLowerCase()), 'alias reused: ' + alias);
const tagSets = new Set(others.map((tool) => (tool.tags || []).slice().sort().join('|')));
assert.ok(!tagSets.has(record.tags.slice().sort().join('|')), 'the tag set is reused');
const conversions = JSON.parse(fs.readFileSync(path.join(root, 'data/generated-conversion-tools.json'), 'utf8'));
assert.ok(JSON.stringify(conversions).indexOf(slug) === -1, 'not a conversion redirect');
const workbenches = JSON.parse(fs.readFileSync(path.join(root, 'data/formula-workbenches.json'), 'utf8'));
assert.ok(JSON.stringify(workbenches).indexOf(slug) === -1, 'not a formula workbench');
for (const concept of ['viewbox', 'preserveaspectratio', 'letterbox', 'object-fit']) {
  const clash = others.filter((tool) => (tool.slug + ' ' + tool.name + ' ' + (tool.aliases || []).join(' '))
    .toLowerCase().indexOf(concept) > -1);
  assert.equal(clash.length, 0, 'concept already present: ' + concept + ' -> ' + clash.map((tool) => tool.slug));
}

// ---- The record is complete and conservative.
assert.equal(record.category, 'Design');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.ok(record.method && record.method.length > 900, 'the method is documented');
assert.ok(record.method.indexOf('preserveAspectRatio') > -1, 'the method names the attribute');
assert.ok(record.method.indexOf('Chromium') > -1, 'the method names the oracle');
assert.ok(record.sources.length >= 2 && record.sources.every((source) => /^https:\/\//.test(source.url)),
  'the sources are cited with absolute https URLs');
assert.ok(record.sources.some((source) => source.url === 'https://www.w3.org/TR/SVG2/coords.html'), 'the spec is cited');
assert.ok(!('testCaseCount' in record), 'testCaseCount belongs to tool-meta');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\(['"]([^'"]+)['"]\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 8, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
for (const field of ['viewbox', 'par', 'vpw', 'vph']) {
  assert.ok(new RegExp(`<label[^>]*for="${field}"`).test(html), 'labelled control: ' + field);
  assert.ok(new RegExp(`id="${field}"`).test(html), 'present control: ' + field);
}
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main\b/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/overflow-wrap:anywhere/.test(html), 'long values wrap instead of clipping');
assert.ok(!/class="back"/.test(html), 'the shell injects the breadcrumb, so no page back link');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs in the page');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(/<select id="par"/.test(html), 'the alignment is a select');
assert.ok(/id="preview"/.test(html) && /id="preview-content"/.test(html), 'the preview boxes exist');
assert.ok(/aspectRatio=/.test(html), 'the preview follows the viewport aspect ratio');

console.log(`svg-viewbox-fit-calculator: ${sweep} sweep cases, ${fixture.cases.length} recorded Chromium matrices, `
  + `${record.testCases.length} catalog cases, ${checked} fields replayed`);
