/* Alpha compositing: the W3C source-over worked examples, the premultiplied and
   straight-alpha round trip, associativity, the transparent and opaque edges,
   parsing, the catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'alpha-compositing-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* alpha-composite-core:start */';
const endMarker = '/* alpha-composite-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(core),
  'the core stays free of DOM, storage and network access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn AlphaComposite;\n})', { filename: 'alpha-composite-core.js' })();
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const close = (actual, expected, label, tolerance = 1e-9) => {
  assert.ok(Number.isFinite(actual), label + ': not finite');
  assert.ok(Math.abs(actual - expected) <= tolerance,
    label + ': expected ' + expected + ', got ' + actual);
};

// ---- The four worked examples in section 5.1.1 of the Compositing and
// Blending specification, in the order the specification states them.
const SPEC = [
  // Cs RGB(0,0,1) as 1 over Cb RGB(0,0,0) ab 0 -> co RGB(0,0,1), alpha 1
  { name: 'opaque blue over an empty backdrop', src: '#0000ff', sa: 1, bg: '#000000', ba: 0,
    co: [0, 0, 1], alpha: 1, hex: '#0000ff' },
  // Cs RGB(0,0,1) as 1 over Cb RGB(1,0,0) ab 1 -> co RGB(0,0,1), alpha 1
  { name: 'opaque blue over opaque red', src: '#0000ff', sa: 1, bg: '#ff0000', ba: 1,
    co: [0, 0, 1], alpha: 1, hex: '#0000ff' },
  // Cs RGB(0,0,1) as 0.5 over Cb RGB(1,0,0) ab 1 -> co RGB(0.5,0,0.5), alpha 1
  { name: 'half blue over opaque red', src: '#0000ff', sa: 0.5, bg: '#ff0000', ba: 1,
    co: [0.5, 0, 0.5], alpha: 1, hex: '#800080' },
  // Cs RGB(0,0,1) as 0.5 over Cb RGB(1,0,0) ab 0.5 -> co RGB(0.25,0,0.5), alpha 0.75
  { name: 'half blue over half red', src: '#0000ff', sa: 0.5, bg: '#ff0000', ba: 0.5,
    co: [0.25, 0, 0.5], alpha: 0.75, hex: '#5500aa' }
];
for (const example of SPEC) {
  const source = C.parseColor(example.src, true);
  const backdrop = C.parseColor(example.bg, false);
  const out = C.composite(source.rgb, example.sa, backdrop.rgb, example.ba);
  close(out.alpha, example.alpha, example.name + ' alpha');
  for (let i = 0; i < 3; i += 1) close(out.premultipliedComposite[i], example.co[i], example.name + ' co ' + i);
  for (let i = 0; i < 3; i += 1) close(out.rgb[i], example.co[i] / example.alpha, example.name + ' Co ' + i);
  assert.equal(out.hex, example.hex, example.name + ' hex');
  assert.deepEqual(out.rgb8, [0, 1, 2].map((i) => Math.round(example.co[i] / example.alpha * 255)),
    example.name + ' 8-bit channels');
}

// ---- Premultiplied source: cs = Cs x as, and un-premultiplying the composite
// returns the stored straight-alpha color at any composite alpha below 1.
const quarter = C.composite(C.parseColor('#3366cc', true).rgb, 0.25,
  C.parseColor('#ffffff', false).rgb, 0.5);
close(quarter.alpha, 0.625, 'mixed alpha');
close(quarter.premultiplied[0], 0.05, 'premultiplied red');
close(quarter.premultiplied[1], 0.1, 'premultiplied green');
close(quarter.premultiplied[2], 0.2, 'premultiplied blue');
assert.deepEqual(quarter.premultiplied8, [13, 26, 51], 'premultiplied 8-bit channels');
close(quarter.rgb[0], 0.68, 'straight red');
close(quarter.rgb[1], 0.76, 'straight green');
close(quarter.rgb[2], 0.92, 'straight blue');
assert.equal(quarter.hex, '#adc2eb', 'hex of the mixed pair');
assert.equal(quarter.alpha8, 159, 'alpha 8-bit');

// ---- Edges: a fully transparent source keeps the backdrop exactly, an opaque
// source replaces it, and two transparent layers have no color at all.
const backdropOnly = C.composite(C.parseColor('#ff0000', true).rgb, 0,
  C.parseColor('#3366cc', false).rgb, 0.4);
assert.equal(backdropOnly.hex, '#3366cc', 'transparent source keeps the backdrop color');
close(backdropOnly.alpha, 0.4, 'transparent source keeps the backdrop alpha');
assert.equal(backdropOnly.alpha8, 102, 'backdrop alpha 8-bit');

const opaque = C.composite(C.parseColor('#123456', true).rgb, 1,
  C.parseColor('#abcdef', false).rgb, 0.5);
assert.equal(opaque.hex, '#123456', 'an opaque source replaces the backdrop');
close(opaque.alpha, 1, 'an opaque source makes the composite opaque');

const nothing = C.composite(C.parseColor('#ff0000', true).rgb, 0,
  C.parseColor('#00ff00', false).rgb, 0);
assert.equal(nothing.transparent, true, 'two transparent layers are transparent');
assert.equal(nothing.hex, null, 'a transparent composite has no hex color');
assert.equal(nothing.alpha, 0, 'a transparent composite has zero alpha');
assert.deepEqual(nothing.rgb, [0, 0, 0], 'no division by zero in the straight channels');

// ---- Rounding is half-up: mid grey at half alpha premultiplies to 64, and
// half white over black rounds 127.5 up to 128.
const grey = C.composite(C.parseColor('#808080', true).rgb, 0.5,
  C.parseColor('#000000', false).rgb, 1);
assert.deepEqual(grey.premultiplied8, [64, 64, 64], 'half of 128 rounds down');
assert.equal(grey.hex, '#404040', 'the composite keeps the premultiplied value');
const half = C.composite(C.parseColor('#ffffff', true).rgb, 0.5,
  C.parseColor('#000000', false).rgb, 1);
assert.deepEqual(half.rgb8, [128, 128, 128], '127.5 rounds half-up to 128');

// ---- Compositing is associative: (A over B) over C equals A over (B over C).
function over(a, b) {
  return C.composite(a.rgb.map((value) => value * 255), a.alpha, b.rgb.map((value) => value * 255), b.alpha);
}
const A = C.composite([255, 0, 0], 0.4, [0, 0, 0], 0);
const B = C.composite([0, 255, 0], 0.6, [0, 0, 0], 0);
const D = C.composite([0, 0, 255], 0.7, [0, 0, 0], 0);
const left = over(over(A, B), D);
const right = over(A, over(B, D));
close(left.alpha, right.alpha, 'associativity alpha', 1e-12);
for (let i = 0; i < 3; i += 1) close(left.premultipliedComposite[i], right.premultipliedComposite[i], 'associativity channel ' + i, 1e-12);

// ---- Monotonicity: raising the source alpha moves each channel from the
// backdrop toward the source, and the result alpha only grows.
let previousAlpha = -1;
for (let step = 0; step <= 10; step += 1) {
  const out = C.composite([255, 0, 0], step / 10, [0, 0, 255], 0.5);
  assert.ok(out.alpha >= previousAlpha, 'alpha grows with the source alpha');
  previousAlpha = out.alpha;
  const red = out.rgb[0], blue = out.rgb[2];
  assert.ok(red >= -1e-12 && blue >= -1e-12, 'straight channels stay non-negative');
  assert.ok(red <= 1 + 1e-12 && blue <= 1 + 1e-12, 'straight channels stay at most 1');
}
const first = C.composite([255, 0, 0], 0, [0, 0, 255], 0.5);
const last = C.composite([255, 0, 0], 1, [0, 0, 255], 0.5);
assert.ok(last.rgb[0] > first.rgb[0], 'more source alpha moves red up');
assert.ok(last.rgb[2] < first.rgb[2], 'more source alpha moves blue down');

// ---- Seeded sweep: every output is finite and inside its range, and an
// opaque composite always reproduces the stored straight color.
function makeRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
const random = makeRandom(20261211);
let swept = 0;
for (let index = 0; index < 400; index += 1) {
  const src = [0, 1, 2].map(() => Math.floor(random() * 256));
  const bg = [0, 1, 2].map(() => Math.floor(random() * 256));
  const sa = random(), ba = random();
  const out = C.composite(src, sa, bg, ba);
  assert.ok(Number.isFinite(out.alpha) && out.alpha >= 0 && out.alpha <= 1, 'alpha stays in range');
  for (let i = 0; i < 3; i += 1) {
    close(out.premultiplied[i], src[i] / 255 * sa, 'sweep premultiplied ' + i, 1e-12);
    assert.ok(out.rgb[i] >= 0 && out.rgb[i] <= 1 + 1e-12, 'sweep straight channel in range');
    assert.ok(Number.isInteger(out.rgb8[i]) && out.rgb8[i] >= 0 && out.rgb8[i] <= 255, 'sweep 8-bit channel');
  }
  if (sa === 1) assert.deepEqual(out.rgb8, src, 'an opaque source round-trips the color');
  if (sa === 0 && ba > 0) assert.deepEqual(out.rgb8, bg, 'a transparent source round-trips the backdrop');
  swept += 1;
}

// ---- Parsing: #rgb, #rrggbb, optional hash, rgb() with 0-255 channels, and
// alpha percentages with an optional % sign.
assert.deepEqual(C.parseColor('#0aF', true).rgb, [0, 170, 255], 'three-digit hex expands');
assert.deepEqual(C.parseColor('3366cc', false).rgb, [51, 102, 204], 'the hash is optional');
assert.deepEqual(C.parseColor('#3366CC', true).rgb, [51, 102, 204], 'hex is case-insensitive');
assert.deepEqual(C.parseColor('rgb(12, 34, 56)', true).rgb, [12, 34, 56], 'rgb() parses');
assert.equal(C.parseColor('#3366CC', true).hex, '#3366cc', 'hex output is lowercase');
close(C.parseAlpha('50', true), 0.5, 'plain percent');
close(C.parseAlpha(' 12.5% ', false), 0.125, 'percent sign and whitespace');
close(C.parseAlpha('0', true), 0, 'zero percent');
close(C.parseAlpha('100', false), 1, 'one hundred percent');

const SRC_COLOR_BAD = 'Enter the source color as #rgb, #rrggbb or rgb(r, g, b).';
const BG_COLOR_BAD = 'Enter the backdrop color as #rgb, #rrggbb or rgb(r, g, b).';
const SRC_ALPHA_BAD = 'Enter the source alpha as a percentage from 0 to 100.';
const BG_ALPHA_BAD = 'Enter the backdrop alpha as a percentage from 0 to 100.';
const refusesColor = (value, isSource, message) => assert.throws(() => C.parseColor(value, isSource),
  (error) => error.message === message, 'refuses ' + JSON.stringify(value));
const refusesAlpha = (value, isSource, message) => assert.throws(() => C.parseAlpha(value, isSource),
  (error) => error.message === message, 'refuses ' + JSON.stringify(value));
refusesColor('#12345', true, SRC_COLOR_BAD);
refusesColor('#GGGGGG', true, SRC_COLOR_BAD);
refusesColor('', true, SRC_COLOR_BAD);
refusesColor('hsl(0, 0%, 0%)', false, BG_COLOR_BAD);
refusesColor('rgb(300, 0, 0)', false, BG_COLOR_BAD);
refusesColor('red', false, BG_COLOR_BAD);
refusesAlpha('101', true, SRC_ALPHA_BAD);
refusesAlpha('-5', false, BG_ALPHA_BAD);
refusesAlpha('half', false, BG_ALPHA_BAD);
refusesAlpha('', true, SRC_ALPHA_BAD);
refusesAlpha('5 0', true, SRC_ALPHA_BAD);

// ---- Catalog metadata.
assert.equal(record.name, 'Alpha Compositing Calculator', 'name');
assert.equal(record.category, 'Image', 'Image category');
assert.equal(record.subcategory, 'Estimation & calculation', 'estimation subcategory');
assert.equal(record.risk, 'low', 'risk stays low: the page only composites two colors');
assert.equal(record.maturity, 'draft', 'maturity is draft like the other new pages');
assert.equal(record.reviewedAt, null, 'not yet reviewed');
assert.equal(record.listed, true, 'listed');
assert.ok(/premultiplied/.test(record.description) && /alpha/.test(record.description), 'description names the outputs');
assert.equal(record.sources.length, 2, 'two sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 80, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url.includes('compositing-1')), 'compositing specification source');
assert.ok(record.sources.some((source) => source.url.includes('SVG11')), 'SVG simple alpha compositing source');
assert.ok(/as \+ ab x \(1 - as\)/.test(record.method), 'method states the alpha equation');
assert.ok(/Cs x as \+ Cb x ab x \(1 - as\)/.test(record.method), 'method states the premultiplied equation');
assert.ok(/Co/.test(record.method) && /divid/i.test(record.method), 'method explains un-premultiplication');
assert.ok(/half-up/.test(record.method) && /8 bits/.test(record.method), 'method states the rounding rule');
assert.ok(record.method.length > 900, 'the method explains the formulas and limits');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
for (const alias of ['Alpha Composite Calculator', 'Premultiplied Alpha Calculator']) {
  assert.ok(record.aliases.includes(alias), 'alias present: ' + alias);
}
assert.equal(catalog.tools.length, 2897, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2636, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Image').length, 73, 'Image count');

// ---- Slug, name and aliases are unique across every record.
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
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(kinds('golden'), 6, 'six golden cases');
assert.equal(kinds('boundary'), 4, 'four boundary cases');
assert.equal(kinds('validation'), 5, 'five validation cases');
let replayed = 0;
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    const input = testCase.input;
    let thrown = null;
    try {
      C.parseColor(input.source, true);
      C.parseColor(input.backdrop, false);
      C.parseAlpha(input.sourceAlpha, true);
      C.parseAlpha(input.backdropAlpha, false);
    } catch (error) {
      thrown = error.message;
    }
    assert.equal(thrown, testCase.expectedError, testCase.name + ' refusal message');
    replayed += 1;
    continue;
  }
  const out = C.composite(
    C.parseColor(testCase.input.source, true).rgb,
    C.parseAlpha(testCase.input.sourceAlpha, true),
    C.parseColor(testCase.input.backdrop, false).rgb,
    C.parseAlpha(testCase.input.backdropAlpha, false)
  );
  assert.equal(out.transparent, testCase.expected.transparent, testCase.name + ' transparency');
  assert.equal(out.hex, testCase.expected.hex, testCase.name + ' hex');
  close(out.alpha, testCase.expected.alpha, testCase.name + ' alpha', 1e-9);
  assert.equal(out.alpha8, testCase.expected.alpha8, testCase.name + ' alpha 8-bit');
  if (testCase.expected.rgb8) assert.deepEqual(out.rgb8, testCase.expected.rgb8, testCase.name + ' channels');
  if (testCase.expected.premultiplied8) assert.deepEqual(out.premultiplied8, testCase.expected.premultiplied8, testCase.name + ' premultiplied');
  replayed += 1;
}

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 12, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label for="src-color">/.test(html) && /<label for="bg-color">/.test(html), 'both colors have labels');
assert.ok(/<label class="ac-sub" for="src-alpha-num">/.test(html) && /<label class="ac-sub" for="bg-alpha-num">/.test(html),
  'both alpha inputs have labels');
assert.ok(/<input type="color" id="src-pick"/.test(html) && /<input type="color" id="bg-pick"/.test(html),
  'both colors have pickers');
assert.ok(/aria-label="Source color, hex or rgb"/.test(html) && /aria-label="Backdrop color, hex or rgb"/.test(html),
  'both text inputs are labelled');
assert.ok(/aria-label="Source alpha slider"/.test(html) && /aria-label="Backdrop alpha slider"/.test(html),
  'both sliders are labelled');
assert.ok(/aria-live="polite"/.test(html), 'the composite result is announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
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

console.log('alpha compositing calculator: ' + SPEC.length + ' specification examples, ' + swept
  + ' seeded pairs, associativity and monotonicity checks, ' + replayed
  + ' catalog cases replayed and the page contract pass');
