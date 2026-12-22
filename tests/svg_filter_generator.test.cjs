/* SVG filter generator: core contract, an independent markup model, validation,
   catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'svg-filter-generator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* svgfilter-core:start */';
const endMarker = '/* svgfilter-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = SvgFilterCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.build(input));
const failure = (input) => {
  try { C.build(input); } catch (error) { return error.message; }
  return null;
};
const fieldOf = (input) => {
  try { C.build(input); } catch (error) { return error.field; }
  return null;
};

// ---- Exported contract.
assert.deepEqual(plain(C.DEFAULTS), {
  type: 'drop-shadow', id: 'f', dx: 4, dy: 6, blur: 4, spread: 2, color: '#0f172a', opacity: 0.45, margin: 20
});
assert.deepEqual(plain(C.LIMITS), { maxIdLength: 64, maxBlur: 100, maxOffset: 200, maxSpread: 50, maxMargin: 100 });
assert.equal(C.fmt(4), '4');
assert.equal(C.fmt(4.5), '4.5');
assert.equal(C.fmt(0.25), '0.25');
assert.equal(C.fmt(0.455), '0.46');
assert.equal(C.fmt(-0), '0');
assert.equal(C.fmt(100), '100');
assert.equal(C.fmt(-200), '-200');

// ---- Hand anchors straight from the SVG 1.1 filter chain.
const def = run({});
assert.equal(def.type, 'drop-shadow');
assert.equal(def.typeLabel, 'Drop shadow');
assert.equal(def.big, 'Drop shadow: dx 4, dy 6, blur 4');
assert.equal(def.sub, '5 primitives; region 140% x 140% (margin 20%).');
assert.equal(def.primitives, 5);
assert.deepEqual(plain(def.region), { x: '-20%', y: '-20%', width: '140%', height: '140%' });
assert.equal(def.warning, null);
assert.equal(def.markup, [
  '<filter id="f" x="-20%" y="-20%" width="140%" height="140%" color-interpolation-filters="sRGB">',
  '  <feGaussianBlur in="SourceAlpha" stdDeviation="4" result="blur"/>',
  '  <feOffset in="blur" dx="4" dy="6" result="offset"/>',
  '  <feFlood flood-color="#0f172a" flood-opacity="0.45" result="color"/>',
  '  <feComposite in="color" in2="offset" operator="in" result="shadow"/>',
  '  <feMerge>',
  '    <feMergeNode in="shadow"/>',
  '    <feMergeNode in="SourceGraphic"/>',
  '  </feMerge>',
  '</filter>'
].join('\n'));
assert.deepEqual(plain(def.rows), [
  ['Effect', 'Drop shadow', 'drop-shadow'],
  ['Filter id', 'f', 'apply it with filter="url(#f)"'],
  ['Filter region', 'x -20%, y -20%, 140% x 140%', 'percentages of the object bounding box'],
  ['Offset', 'X 4 px, Y 6 px', 'feOffset dx and dy'],
  ['Blur', 'stdDeviation 4 px', 'feGaussianBlur stdDeviation'],
  ['Color', '#0f172a', 'feFlood flood-color'],
  ['Opacity', '0.45', 'feFlood flood-opacity'],
  ['Primitives', '5', 'top-level filter primitives in the chain']
]);
assert.equal(run({ type: 'drop-shadow' }).markup, def.markup, '{} and explicit defaults agree');

const sharp = run({ type: 'outline', spread: 2, blur: 0, color: '#f59e0b', opacity: 0.8 });
assert.equal(sharp.big, 'Outline: 2 px spread, sharp edge');
assert.equal(sharp.sub, '4 primitives; region 140% x 140% (margin 20%).');
assert.ok(sharp.markup.includes('<feMorphology in="SourceAlpha" operator="dilate" radius="2" result="dilated"/>'));
assert.ok(!sharp.markup.includes('feGaussianBlur'), 'no blur primitive at 0 px');
assert.ok(sharp.markup.includes('<feComposite in="color" in2="dilated" operator="in" result="outline"/>'));

const soft = run({ type: 'outline', spread: 3, blur: 2 });
assert.equal(soft.primitives, 5);
assert.ok(soft.markup.includes('<feGaussianBlur in="dilated" stdDeviation="2" result="softened"/>'));
assert.ok(soft.markup.includes('<feComposite in="color" in2="softened" operator="in" result="outline"/>'));
assert.equal(soft.big, 'Outline: 3 px spread, blur 2');

const bl = run({ type: 'blur', blur: 6 });
assert.equal(bl.primitives, 1);
assert.equal(bl.big, 'Blur: 6 px stdDeviation');
assert.equal(bl.sub, '1 primitive; region 140% x 140% (margin 20%).');
assert.equal(bl.markup, [
  '<filter id="f" x="-20%" y="-20%" width="140%" height="140%" color-interpolation-filters="sRGB">',
  '  <feGaussianBlur in="SourceGraphic" stdDeviation="6"/>',
  '</filter>'
].join('\n'));

// Zero blur and zero offset drop the primitive and rewire the next input.
const noBlur = run({ blur: 0, dx: 3, dy: 3 });
assert.ok(!noBlur.markup.includes('feGaussianBlur'));
assert.ok(noBlur.markup.includes('<feOffset in="SourceAlpha" dx="3" dy="3" result="offset"/>'));
assert.equal(noBlur.primitives, 4);
const noOffset = run({ dx: 0, dy: 0, blur: 6 });
assert.ok(!noOffset.markup.includes('feOffset'));
assert.ok(noOffset.markup.includes('<feComposite in="color" in2="blur" operator="in" result="shadow"/>'));
const bare = run({ dx: 0, dy: 0, blur: 0 });
assert.ok(bare.markup.includes('<feComposite in="color" in2="SourceAlpha" operator="in" result="shadow"/>'));
assert.equal(bare.primitives, 3);

// Region arithmetic and the short hex expansion.
const zeroMargin = run({ margin: 0 });
assert.deepEqual(plain(zeroMargin.region), { x: '0%', y: '0%', width: '100%', height: '100%' });
assert.match(zeroMargin.warning, /clipped/);
assert.ok(zeroMargin.markup.startsWith('<filter id="f" x="0%" y="0%" width="100%" height="100%"'));
const maxMargin = run({ margin: 100 });
assert.deepEqual(plain(maxMargin.region), { x: '-100%', y: '-100%', width: '300%', height: '300%' });
const hexCase = run({ id: '  badge_1  ', color: '#ABC' });
assert.equal(hexCase.id, 'badge_1');
assert.ok(hexCase.markup.includes('flood-color="#aabbcc"'));
assert.equal(run({ color: '#0F172A' }).markup.match(/flood-color="([^"]+)"/)[1], '#0f172a');

// ---- An independent markup model and a seeded sweep.
function mFmt(value) {
  const rounded = Math.round(value * 100) / 100;
  let out = rounded.toFixed(2);
  if (out.includes('.')) out = out.replace(/0+$/, '').replace(/\.$/, '');
  return out === '-0' ? '0' : out;
}
function model(cfg) {
  const c = { type: 'drop-shadow', id: 'f', dx: 4, dy: 6, blur: 4, spread: 2, color: '#0f172a', opacity: 0.45, margin: 20 };
  Object.assign(c, cfg);
  const type = String(c.type).trim().toLowerCase();
  const id = String(c.id).trim();
  const margin = Number(c.margin);
  const blur = Number(c.blur);
  const pad = (n) => ' '.repeat(n);
  const attr = (pairs) => pairs.map(([k, v]) => ' ' + k + '="' + v + '"').join('');
  const rx = margin === 0 ? '0%' : '-' + mFmt(margin) + '%';
  const width = mFmt(100 + 2 * margin) + '%';
  const filterAttrs = attr([['id', id], ['x', rx], ['y', rx], ['width', width], ['height', width],
    ['color-interpolation-filters', 'sRGB']]);
  const body = [];
  let big;
  if (type === 'drop-shadow') {
    const dx = Number(c.dx);
    const dy = Number(c.dy);
    const color = c.color.length === 4
      ? '#' + c.color[1] + c.color[1] + c.color[2] + c.color[2] + c.color[3] + c.color[3]
      : c.color;
    const opacity = mFmt(Number(c.opacity));
    let input = 'SourceAlpha';
    if (blur > 0) {
      body.push('  <feGaussianBlur in="SourceAlpha" stdDeviation="' + mFmt(blur) + '" result="blur"/>');
      input = 'blur';
    }
    if (dx !== 0 || dy !== 0) {
      body.push('  <feOffset in="' + input + '" dx="' + mFmt(dx) + '" dy="' + mFmt(dy) + '" result="offset"/>');
      input = 'offset';
    }
    body.push('  <feFlood flood-color="' + color.toLowerCase() + '" flood-opacity="' + opacity + '" result="color"/>');
    body.push('  <feComposite in="color" in2="' + input + '" operator="in" result="shadow"/>');
    body.push('  <feMerge>', '    <feMergeNode in="shadow"/>', '    <feMergeNode in="SourceGraphic"/>', '  </feMerge>');
    big = 'Drop shadow: dx ' + mFmt(dx) + ', dy ' + mFmt(dy) + ', blur ' + mFmt(blur);
  } else if (type === 'outline') {
    const spread = Number(c.spread);
    const color = c.color.length === 4
      ? '#' + c.color[1] + c.color[1] + c.color[2] + c.color[2] + c.color[3] + c.color[3]
      : c.color;
    const opacity = mFmt(Number(c.opacity));
    body.push('  <feMorphology in="SourceAlpha" operator="dilate" radius="' + mFmt(spread) + '" result="dilated"/>');
    let edge = 'dilated';
    if (blur > 0) {
      body.push('  <feGaussianBlur in="dilated" stdDeviation="' + mFmt(blur) + '" result="softened"/>');
      edge = 'softened';
    }
    body.push('  <feFlood flood-color="' + color.toLowerCase() + '" flood-opacity="' + opacity + '" result="color"/>');
    body.push('  <feComposite in="color" in2="' + edge + '" operator="in" result="outline"/>');
    body.push('  <feMerge>', '    <feMergeNode in="outline"/>', '    <feMergeNode in="SourceGraphic"/>', '  </feMerge>');
    big = 'Outline: ' + mFmt(spread) + ' px spread, ' + (blur > 0 ? 'blur ' + mFmt(blur) : 'sharp edge');
  } else {
    body.push('  <feGaussianBlur in="SourceGraphic" stdDeviation="' + mFmt(blur) + '"/>');
    big = 'Blur: ' + mFmt(blur) + ' px stdDeviation';
  }
  const lines = ['<filter' + filterAttrs + '>'].concat(body, ['</filter>']);
  const count = body.filter((line) => /^  <(?!\/|feMergeNode)/.test(line)).length;
  return {
    big,
    sub: count + (count === 1 ? ' primitive' : ' primitives') + '; region ' + width + ' x ' + width + ' (margin ' + mFmt(margin) + '%).',
    markup: lines.join('\n'),
    primitives: count,
    region: { x: rx, y: rx, width, height: width },
    warning: margin === 0 ? 'warn' : null
  };
}

function assertWellFormed(markup) {
  const tagRe = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[a-zA-Z0-9-]+="[^"]*")*)\s*(\/?)>/y;
  const stack = [];
  let index = 0;
  while (index < markup.length) {
    if (/\s/.test(markup[index])) { index += 1; continue; }
    tagRe.lastIndex = index;
    const m = tagRe.exec(markup);
    assert.ok(m, 'markup parses at ' + index + ': ' + JSON.stringify(markup.slice(index, index + 30)));
    const closing = m[1] === '/';
    const name = m[2];
    const selfClosing = m[4] === '/';
    if (closing) {
      assert.equal(stack.pop(), name, 'closing tag matches: ' + name);
    } else {
      if (!selfClosing) stack.push(name);
    }
    index = tagRe.lastIndex;
  }
  assert.deepEqual(stack, [], 'every tag closes');
}

let seed = 0x51f1e2d3;
function rnd() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296;
}
const r2 = (v) => Math.round(v * 100) / 100;
const r1 = (v) => Math.round(v * 10) / 10;
const types = ['drop-shadow', 'outline', 'blur'];
const ids = ['f', 'shadow', 'badge_1', 'glow-2', 'A_1-b'];
let sweep = 0;
for (let t = 0; t < 300; t += 1) {
  const type = types[Math.floor(rnd() * 3)];
  const cfg = {
    type,
    id: ids[Math.floor(rnd() * ids.length)],
    dx: rnd() < 0.25 ? 0 : r1(rnd() * 400 - 200),
    dy: rnd() < 0.25 ? 0 : r1(rnd() * 400 - 200),
    blur: rnd() < 0.2 && type !== 'blur' ? 0 : r2(type === 'blur' ? 0.1 + rnd() * 99.9 : rnd() * 100),
    spread: r1(0.5 + rnd() * 49.5),
    color: '#' + Math.floor(rnd() * 0xffffff).toString(16).padStart(6, '0'),
    opacity: r2(rnd()),
    margin: rnd() < 0.2 ? 0 : r1(rnd() * 100)
  };
  if (rnd() < 0.2) cfg.color = '#' + cfg.color.slice(1, 4);
  const got = run(cfg);
  const want = model(cfg);
  assert.equal(got.big, want.big, 'big for ' + JSON.stringify(cfg));
  assert.equal(got.sub, want.sub, 'sub for ' + JSON.stringify(cfg));
  assert.equal(got.markup, want.markup, 'markup for ' + JSON.stringify(cfg));
  assert.equal(got.primitives, want.primitives, 'primitives for ' + JSON.stringify(cfg));
  assert.equal(JSON.stringify(got.region), JSON.stringify(want.region), 'region for ' + JSON.stringify(cfg));
  assert.equal(got.warning === null, want.warning === null, 'warning for ' + JSON.stringify(cfg));
  assertWellFormed(got.markup);
  sweep += 1;
}
assert.equal(sweep, 300, '300 seeded configs');

// ---- Validation and the messages an operator sees.
const refusals = [
  [{ type: 'glow' }, 'type', 'Effect must be drop-shadow, outline or blur; got "glow".'],
  [{ type: '' }, 'type', 'Effect must be drop-shadow, outline or blur; got "".'],
  [{ id: '' }, 'id', 'Filter id is empty; enter a short id such as f.'],
  [{ id: '   ' }, 'id', 'Filter id is empty; enter a short id such as f.'],
  [{ id: '9bad id' }, 'id', 'Filter id "9bad id" may contain only letters, digits, underscores and hyphens, and must start with a letter or underscore.'],
  [{ id: 'has.dot' }, 'id', 'Filter id "has.dot" may contain only letters, digits, underscores and hyphens, and must start with a letter or underscore.'],
  [{ id: 'a'.repeat(65) }, 'id', 'Filter id is 65 characters; keep it to 64 or fewer.'],
  [{ color: 'red' }, 'color', 'Color "red" is not a hex value; use #rgb or #rrggbb such as #0f172a.'],
  [{ color: '' }, 'color', 'Color "" is not a hex value; use #rgb or #rrggbb such as #0f172a.'],
  [{ color: '#12345' }, 'color', 'Color "#12345" is not a hex value; use #rgb or #rrggbb such as #0f172a.'],
  [{ blur: 'abc' }, 'blur', 'Blur must be a number; "abc" is not.'],
  [{ blur: '' }, 'blur', 'Blur is empty; enter a number.'],
  [{ blur: 101 }, 'blur', 'Blur must be between 0 and 100 px.'],
  [{ blur: -1 }, 'blur', 'Blur must be between 0 and 100 px.'],
  [{ type: 'blur', blur: 0 }, 'blur', 'Blur must be above 0 px in Blur mode.'],
  [{ type: 'outline', spread: 0 }, 'spread', 'Outline radius must be greater than 0 and at most 50 px.'],
  [{ type: 'outline', spread: -2 }, 'spread', 'Outline radius must be greater than 0 and at most 50 px.'],
  [{ type: 'outline', spread: 50.5 }, 'spread', 'Outline radius must be greater than 0 and at most 50 px.'],
  [{ type: 'outline', spread: '' }, 'spread', 'Outline radius is empty; enter a number.'],
  [{ opacity: 1.5 }, 'opacity', 'Opacity must be between 0 and 1.'],
  [{ opacity: -0.1 }, 'opacity', 'Opacity must be between 0 and 1.'],
  [{ opacity: 'x' }, 'opacity', 'Opacity must be a number; "x" is not.'],
  [{ margin: -1 }, 'margin', 'Region margin must be between 0 and 100%.'],
  [{ margin: 100.5 }, 'margin', 'Region margin must be between 0 and 100%.'],
  [{ dx: '' }, 'dx', 'Offset X is empty; enter a number.'],
  [{ dx: 201 }, 'dx', 'Offset X must be between -200 and 200 px.'],
  [{ dy: -201 }, 'dy', 'Offset Y must be between -200 and 200 px.'],
  [{ dy: 'ten' }, 'dy', 'Offset Y must be a number; "ten" is not.']
];
for (const [input, field, message] of refusals) {
  assert.equal(failure(input), message, 'message for ' + JSON.stringify(input));
  assert.equal(fieldOf(input), field, 'field for ' + JSON.stringify(input));
}
assert.equal(C.build({ dx: '0', dy: '0' }).markup.includes('feOffset'), false, 'string zero offsets are numbers');
assert.equal(C.build({ blur: '4.5' }).markup.includes('stdDeviation="4.5"'), true, 'numeric string blur is accepted');

// ---- The catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(record.name, 'SVG Filter Generator');
assert.equal(record.category, 'Design');
assert.equal(record.subcategory, 'Generation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.method.length > 900, 'method paragraph describes the model');
assert.match(record.method, /objectBoundingBox/);
assert.match(record.method, /color-interpolation-filters/);
assert.match(record.method, /linearRGB/);
assert.match(record.method, /feMorphology/);
assert.match(record.method, /SourceAlpha/);
assert.equal(record.sources.length, 3);
for (const source of record.sources) {
  assert.ok(/^https:\/\//.test(source.url), 'source URL is https');
  assert.ok(source.title.length > 80, 'source title is specific');
}
assert.ok(record.sources.some((source) => /SVG 1\.1/.test(source.title) && /w3\.org\/TR\/SVG11\/filters\.html/.test(source.url)), 'the SVG 1.1 filters chapter is cited');
assert.ok(record.sources.some((source) => /MDN/.test(source.title) && /\/Web\/SVG\/Reference\/Element\/filter$/.test(source.url)), 'the MDN filter page is cited');
assert.ok(record.sources.some((source) => /Filter Effects Module Level 1/.test(source.title) && /w3\.org\/TR\/filter-effects-1/.test(source.url)), 'the Filter Effects spec is cited');
assert.equal(record.testCases.length, 33);
assert.equal(record.testCases.filter((test) => test.kind === 'golden').length, 10);
assert.equal(record.testCases.filter((test) => test.kind === 'boundary').length, 8);
assert.equal(record.testCases.filter((test) => test.kind === 'validation').length, 15);
assert.equal(record.testCases.filter((test) => 'expectedError' in test.expected).length, 15);
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are unique');
for (const tag of record.tags) assert.equal(tag, tag.toLowerCase(), 'tags are lowercase');
for (const tag of ['design', 'svg', 'svg-filter', 'drop-shadow', 'filter-effects', 'generation']) {
  assert.ok(record.tags.includes(tag), 'tag present: ' + tag);
}

// ---- Catalog-wide uniqueness and the growth pins.
const keyOwners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!keyOwners.has(folded)) keyOwners.set(folded, new Set());
    keyOwners.get(folded).add(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases)) {
  assert.deepEqual(Array.from(keyOwners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(catalog.tools.length, 3153, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2891, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Design').length, 84, 'Design count');

// ---- Replay every catalog case.
const KEYS = ['big', 'sub', 'markup', 'primitives', 'region', 'warning', 'rows'];
let replayed = 0;
for (const testCase of record.testCases) {
  if ('expectedError' in testCase.expected) {
    assert.equal(failure(testCase.input), testCase.expected.expectedError, testCase.name);
    assert.equal(fieldOf(testCase.input), testCase.expected.expectedField, testCase.name + ': field');
    replayed += 1;
    continue;
  }
  const result = run(testCase.input);
  for (const [key, want] of Object.entries(testCase.expected)) {
    assert.ok(KEYS.includes(key), 'known expected key: ' + key);
    if (key === 'rows' || key === 'region') {
      assert.equal(JSON.stringify(result[key]), JSON.stringify(want), testCase.name + ': ' + key);
      continue;
    }
    assert.equal(result[key], want, testCase.name + ': ' + key);
  }
  assertWellFormed(result.markup);
  replayed += 1;
}
assert.equal(replayed, record.testCases.length);

// ---- Page contract: shared assets, labelled controls, defaults, no storage or network.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
assert.equal(markupIds.size, [...html.matchAll(/\sid="([^"]+)"/g)].length, 'no duplicate ids');
const requestedIds = [...html.matchAll(/getElementById\(["']([^"']+)["']\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 15, 'the page looks up its controls and result panels');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
for (const id of ['sfg-form', 'in-type', 'in-id', 'in-dx', 'in-dy', 'in-blur', 'in-spread', 'in-color', 'in-opacity',
  'in-margin', 'field-dx', 'field-dy', 'field-blur', 'field-spread', 'field-color', 'field-opacity', 'field-margin',
  'run', 'reset', 'status', 'error', 'verdict', 'summary', 'warning', 'preview', 'preview-defs', 'preview-sample',
  'rows', 'copy', 'markup-out']) {
  assert.ok(markupIds.has(id), 'element exists: ' + id);
}
assert.ok(/<label for="in-type">Effect<\/label>/.test(html), 'the effect select has a visible label');
assert.ok(/<option value="drop-shadow" selected>Drop shadow<\/option>/.test(html), 'the default option is selected');
assert.ok(/id="in-id" value="f"/.test(html), 'default id matches the core');
assert.ok(/id="in-dx" value="4"/.test(html), 'default dx matches the core');
assert.ok(/id="in-dy" value="6"/.test(html), 'default dy matches the core');
assert.ok(/id="in-blur" value="4"/.test(html), 'default blur matches the core');
assert.ok(/id="in-spread" value="2"/.test(html), 'default spread matches the core');
assert.ok(/id="in-color" value="#0f172a"/.test(html), 'default color matches the core');
assert.ok(/id="in-opacity" value="0.45"/.test(html), 'default opacity matches the core');
assert.ok(/id="in-margin" value="20"/.test(html), 'default margin matches the core');
assert.ok(/id="field-spread" hidden/.test(html), 'spread starts hidden for a drop shadow');
assert.ok(/<form id="sfg-form" novalidate>/.test(html), 'the control sits in a form');
assert.ok(/<button id="run" class="primary" type="submit">Generate filter<\/button>/.test(html), 'a submit button generates');
assert.ok(/aria-describedby="id-help"/.test(html), 'the id field explains its syntax');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/role="img"/.test(html), 'the preview has an image role');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/setAttribute\(["']aria-invalid["']/.test(html), 'invalid input is marked');
assert.ok(/addEventListener\(["']submit["']/.test(html), 'the form submit is handled');
assert.ok(/addEventListener\(["']input["']/.test(html), 'edits clear the error state');
assert.ok(/addEventListener\(["']change["']/.test(html), 'the effect switch reruns the filter');
assert.ok(!/innerHTML/.test(html), 'no markup is assembled from values');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\/(?!www\.w3\.org\/2000\/svg)/.test(html), 'no external URLs beyond the SVG namespace');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/class="back"|&larr;/.test(html), 'the shell owns the back link');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(/createElementNS\(SVG_NS,'filter'\)/.test(html), 'the preview filter is built through the DOM');
assert.ok(/'sfg-preview-filter'/.test(html), 'the preview uses its own filter id');
assert.ok(/color-interpolation-filters/.test(record.method) && /color-interpolation-filters="sRGB"/.test(html), 'sRGB is set on the filter');

console.log('svg filter generator: 300 seeded configs, 33 catalog cases and the page contract pass');
