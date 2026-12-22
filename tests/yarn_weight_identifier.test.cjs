/* Yarn weight & WPI identifier: the classifier against an independent model of
   the Craft Yarn Council's nine-category table, a sweep over every half step of
   the input range, the refusals, the catalog cases and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'yarn-weight-identifier';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const startMarker = '/* yarnweight-core:start */';
const endMarker = '/* yarnweight-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { Math, Number, String, Object, JSON, Array, Error, RegExp, isFinite, parseInt, module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = YarnWeightCore;', sandbox);
const C = sandbox.module.exports;
const plain = (value) => JSON.parse(JSON.stringify(value));

// ---------- Exported contract.
assert.deepEqual(plain(Object.keys(C).sort()),
  ['CATEGORIES', 'DEFAULTS', 'ERRORS', 'LIMITS', 'MODES', 'classify', 'joinNames', 'parseValue']);
assert.deepEqual(plain(C.DEFAULTS), { mode: 'wpi', value: 10 });
assert.deepEqual(plain(C.LIMITS), { min: 0.5, max: 60, decimals: 1 });
assert.deepEqual(plain(C.MODES.wpi), { label: 'Wraps per inch (WPI)', unit: 'WPI', range: 'wraps per inch' });
assert.deepEqual(plain(C.MODES.knit), { label: 'Knitting gauge (sts per 4 in / 10 cm)', unit: 'sts per 4 in', range: 'sts per 4 in / 10 cm' });
assert.deepEqual(plain(C.MODES.crochet), { label: 'Crochet gauge (sc per 4 in / 10 cm)', unit: 'sc per 4 in', range: 'sc per 4 in / 10 cm' });
assert.equal(C.parseValue('10'), 10);
assert.equal(C.parseValue('4.5'), 4.5);
assert.equal(C.parseValue(12.5), 12.5);
assert.equal(C.parseValue('0.5'), 0.5);
assert.equal(C.parseValue('60'), 60);
assert.throws(() => C.parseValue(''), new RegExp(C.ERRORS.empty));
assert.throws(() => C.parseValue('   '), new RegExp(C.ERRORS.empty));
assert.throws(() => C.parseValue(null), new RegExp(C.ERRORS.empty));
assert.throws(() => C.parseValue('4.55'), new RegExp(C.ERRORS.decimals));
assert.throws(() => C.parseValue('100'), new RegExp(C.ERRORS.value));
assert.throws(() => C.parseValue('61'), new RegExp(C.ERRORS.value));
assert.equal(C.joinNames([{ number: 4, name: 'Medium' }]), '#4 Medium');
assert.equal(C.joinNames([{ number: 2, name: 'Fine' }, { number: 3, name: 'Light' }]), '#2 Fine or #3 Light');
assert.equal(C.joinNames([{ number: 2, name: 'Fine' }, { number: 3, name: 'Light' }, { number: 4, name: 'Medium' }]),
  '#2 Fine, #3 Light or #4 Medium');

// ---------- The published table, hard coded from the Craft Yarn Council page.
const TABLE = {
  wpi: [[30, 60], [14, 30], [12, 18], [11, 15], [9, 12], [6, 9], [5, 6], [3, 4], [0, 2]],
  knit: [[33, 40], [27, 32], [23, 26], [21, 24], [16, 20], [12, 15], [7, 11], [5, 6], [0, 4]],
  crochet: [[32, 42], [21, 32], [16, 20], [12, 17], [11, 14], [8, 11], [7, 9], [4, 6], [0, 3]]
};
const NAMES = ['Lace', 'Super Fine', 'Fine', 'Light', 'Medium', 'Bulky', 'Super Bulky', 'Jumbo', 'Giant'];
const EXAMPLES = [
  'Lace, #10 crochet thread (2 ply)',
  'Sock, Fingering, Baby (3-4 ply)',
  'Sport, Baby (5 ply)',
  'DK, Light Worsted (8 ply)',
  'Worsted, Afghan, Aran, Fine Rug (10 ply)',
  'Chunky, Craft, Regular Rug (12 ply)',
  'Bulky (14 ply)',
  'Jumbo, Roving (16 ply)',
  'Giant, Core, Tubing, Roving (16+ ply)'
];
const UNITS = { wpi: 'WPI', knit: 'sts per 4 in', crochet: 'sc per 4 in' };
const RANGE_TEXT = [
  { wpi: '30-40+ wraps per inch', knit: '33-40 sts per 4 in / 10 cm', crochet: '32-42 dc per 4 in / 10 cm' },
  { wpi: '14-30 wraps per inch', knit: '27-32 sts per 4 in / 10 cm', crochet: '21-32 sc per 4 in / 10 cm' },
  { wpi: '12-18 wraps per inch', knit: '23-26 sts per 4 in / 10 cm', crochet: '16-20 sc per 4 in / 10 cm' },
  { wpi: '11-15 wraps per inch', knit: '21-24 sts per 4 in / 10 cm', crochet: '12-17 sc per 4 in / 10 cm' },
  { wpi: '9-12 wraps per inch', knit: '16-20 sts per 4 in / 10 cm', crochet: '11-14 sc per 4 in / 10 cm' },
  { wpi: '6-9 wraps per inch', knit: '12-15 sts per 4 in / 10 cm', crochet: '8-11 sc per 4 in / 10 cm' },
  { wpi: '5-6 wraps per inch', knit: '7-11 sts per 4 in / 10 cm', crochet: '7-9 sc per 4 in / 10 cm' },
  { wpi: '3-4 wraps per inch', knit: '5-6 sts per 4 in / 10 cm', crochet: '4-6 sc per 4 in / 10 cm' },
  { wpi: '2 or fewer wraps per inch', knit: '4 or fewer sts per 4 in / 10 cm', crochet: '3 or fewer sc per 4 in / 10 cm' }
];
const NEEDLES = [
  '1.5-2.25 mm (US 000 to 1)',
  '2.25-3.25 mm (US 1 to 3)',
  '3.25-3.75 mm (US 3 to 5)',
  '3.75-4.5 mm (US 5 to 7)',
  '4.5-5.5 mm (US 7 to 9)',
  '5.5-8.0 mm (US 9 to 11)',
  '8.0-12.75 mm (US 11 to 17)',
  '12-15 mm (US 17 to 19)',
  '15 mm and larger (US 19 and larger, hand and arms)'
];
const HOOKS = [
  'Steel 1.6-1.4 mm or regular 2.25 mm (US steel 6, 7, 8 or B-1)',
  '2.25-3.25 mm (US B-1 to E-4)',
  '3.5-4.5 mm (US E-4 to 7)',
  '4.5-5.5 mm (US 7 to I-9)',
  '5.5-6.5 mm (US I-9 to K-10 1/2)',
  '6.5-9 mm (US K-10 1/2 to M-13)',
  '9-15 mm (US M-13 to Q)',
  '15-16 mm (US P/Q)',
  '19 mm and larger (US S and larger, hand)'
];

assert.equal(C.CATEGORIES.length, 9, 'nine rows');
assert.deepEqual(plain(C.CATEGORIES.map((cat) => cat.number)), [0, 1, 2, 3, 4, 5, 6, 7, 8]);
assert.deepEqual(plain(C.CATEGORIES.map((cat) => cat.name)), NAMES);
assert.deepEqual(plain(C.CATEGORIES.map((cat) => cat.examples)), EXAMPLES);
for (const mode of ['wpi', 'knit', 'crochet']){
  assert.deepEqual(plain(C.CATEGORIES.map((cat) => [cat[mode].min, cat[mode].max])), TABLE[mode], mode + ' bands');
  assert.deepEqual(plain(C.CATEGORIES.map((cat) => cat[mode].text)), RANGE_TEXT.map((row) => row[mode]), mode + ' text');
}
assert.deepEqual(plain(C.CATEGORIES.map((cat) => cat.needles)), NEEDLES);
assert.deepEqual(plain(C.CATEGORIES.map((cat) => cat.hooks)), HOOKS);
// Bands overlap on purpose: every gap and every overlap is real in the source.
assert.ok(TABLE.wpi[1][1] === 30 && TABLE.wpi[0][0] === 30, 'Lace and Super Fine meet at 30 WPI');
assert.ok(TABLE.wpi[4][0] === 9 && TABLE.wpi[5][1] === 9, 'Medium and Bulky meet at 9 WPI');
assert.ok(TABLE.knit[2][1] === 26 && TABLE.knit[1][0] === 27, 'knit gauge is integer-bounded');

// ---------- Independent classifier written from the table above.
function joinModel(nums){
  const parts = nums.map((n) => '#' + n + ' ' + NAMES[n]);
  if (parts.length === 1) return parts[0];
  if (parts.length === 2) return parts[0] + ' or ' + parts[1];
  return parts.slice(0, -1).join(', ') + ' or ' + parts[parts.length - 1];
}
function modelClassify(mode, value){
  const bands = TABLE[mode];
  const numbers = [];
  for (let i = 0; i < bands.length; i += 1){
    if (value >= bands[i][0] && value <= bands[i][1]) numbers.push(i);
  }
  let cards = numbers.slice();
  let between = null;
  let aboveTop = false;
  let headline;
  let sub;
  let note;
  if (numbers.length === 1){
    headline = '#' + numbers[0] + ' ' + NAMES[numbers[0]];
    sub = value + ' ' + UNITS[mode] + ' falls inside ' + RANGE_TEXT[numbers[0]][mode] + '.';
    note = 'Published ranges are guidelines only; your tension and a gauge swatch decide the fabric.';
  } else if (numbers.length > 1){
    headline = joinModel(numbers);
    sub = value + ' ' + UNITS[mode] + ' fits ' + numbers.length + ' published category ranges - the ranges overlap.';
    note = 'Ranges overlap, so check the gauge on the yarn band to choose between them.';
  } else {
    let above = null;
    let below = null;
    for (let i = 0; i < bands.length; i += 1){
      if (bands[i][0] > value && (above === null || bands[i][0] < bands[above][0])) above = i;
      if (bands[i][1] < value && (below === null || bands[i][1] > bands[below][1])) below = i;
    }
    if (above === null){
      aboveTop = true;
      cards = [0];
      headline = '#0 Lace';
      sub = 'Finer than the published #0 Lace range (' + RANGE_TEXT[0][mode] + ') - #0 Lace is the finest category.';
      note = "A gauge beyond the chart's #0 Lace range is still worked as #0 Lace.";
    } else {
      between = { lower: above, lowerName: NAMES[above], higher: below, higherName: NAMES[below], use: above, useName: NAMES[above] };
      cards = [above, below];
      headline = '#' + above + ' ' + NAMES[above] + ' +';
      sub = 'Between #' + above + ' ' + NAMES[above] + ' and #' + below + ' ' + NAMES[below] + ' - use the #' + above + ' symbol with +.';
      note = "The Craft Yarn Council marks an in-between yarn with a + beside the lower number's symbol.";
    }
  }
  return {
    mode, value, valueText: String(value), unit: UNITS[mode], numbers, cards,
    headline, sub, note, between, aboveTop, overlaps: numbers.length > 1
  };
}
function sameAsModel(got, want, label){
  const fields = ['mode', 'value', 'valueText', 'unit', 'numbers', 'cards', 'headline', 'sub', 'note', 'between', 'aboveTop', 'overlaps'];
  const projected = {};
  for (const field of fields) projected[field] = got[field];
  assert.deepEqual(plain(projected), plain(want), label);
}

// ---------- Sweep every half step of the accepted range in all three modes.
let swept = 0;
for (const mode of ['wpi', 'knit', 'crochet']){
  for (let step = 1; step <= 120; step += 1){
    const value = step / 2;
    const got = C.classify({ mode, value });
    const want = modelClassify(mode, value);
    sameAsModel(got, want, mode + ' ' + value);
    assert.equal(got.value, value, 'value parsed');
    swept += 1;
  }
}
assert.equal(swept, 360, 'three modes over 0.5 to 60');

// The overlap and gap points the standard is known for.
assert.deepEqual(plain(C.classify({ mode: 'wpi', value: 12 }).numbers), [2, 3, 4]);
assert.deepEqual(plain(C.classify({ mode: 'wpi', value: 2.5 }).numbers), []);
assert.equal(C.classify({ mode: 'wpi', value: 2.5 }).headline, '#7 Jumbo +');
assert.equal(C.classify({ mode: 'knit', value: 6.5 }).headline, '#6 Super Bulky +');
assert.equal(C.classify({ mode: 'knit', value: 26.5 }).headline, '#1 Super Fine +');
assert.equal(C.classify({ mode: 'knit', value: 45 }).aboveTop, true);
assert.equal(C.classify({ mode: 'crochet', value: 42.5 }).aboveTop, true);
assert.equal(C.classify({ mode: 'wpi', value: 41 }).headline, '#0 Lace');
assert.equal(C.classify({ mode: 'WPI', value: '12' }).mode, 'wpi');

// ---------- Refusals.
assert.throws(() => C.classify({ mode: 'socks', value: 10 }), new RegExp(C.ERRORS.mode));
assert.throws(() => C.classify({ mode: '', value: 10 }), new RegExp(C.ERRORS.mode));
assert.throws(() => C.classify({ value: '' }), new RegExp(C.ERRORS.empty));
assert.throws(() => C.classify({ value: '  ' }), new RegExp(C.ERRORS.empty));
for (const bad of ['abc', '0', '0.4', '60.5', '61', '100', '-3', '1e2', '.5', '5.', '12 wraps']){
  assert.throws(() => C.classify({ value: bad }), new RegExp(C.ERRORS.value), bad);
}
for (const bad of ['4.55', '12.345', '1.234']){
  assert.throws(() => C.classify({ value: bad }), new RegExp(C.ERRORS.decimals), bad);
}
assert.throws(() => C.classify({ value: 12.345 }), new RegExp(C.ERRORS.decimals));

// ---------- Catalog cases replay exactly, and agree with the model.
const kinds = {};
let checked = 0;
for (const testCase of record.testCases){
  kinds[testCase.kind] = (kinds[testCase.kind] || 0) + 1;
  let message = null;
  let result = null;
  try {
    result = C.classify(testCase.input);
  } catch (error){
    message = error.message;
  }
  if (testCase.expectedError){
    assert.equal(message, testCase.expectedError, testCase.name);
    continue;
  }
  assert.equal(message, null, testCase.name + ' should compute: ' + message);
  for (const [target, expected] of Object.entries(testCase.expected)){
    assert.deepEqual(plain(result[target]), plain(expected), `${testCase.name}: ${target}`);
    checked += 1;
  }
  const mode = testCase.input.mode === undefined ? 'wpi' : String(testCase.input.mode).toLowerCase();
  const value = Number(testCase.input.value === undefined ? 10 : testCase.input.value);
  sameAsModel(result, modelClassify(mode, value), testCase.name + ' model');
}
assert.deepEqual(kinds, { golden: 12, boundary: 16, validation: 18 }, 'case mix');
assert.equal(record.testCases.length, 46, 'every authored case ships');
assert.ok(checked >= 220, 'the cases replay many fields: ' + checked);

// ---------- Counts the release ships.
assert.equal(catalog.tools.length, 3164, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2902, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Crafts & Hobbies').length, 81, 'Crafts & Hobbies count');

// ---------- Uniqueness.
const others = catalog.tools.filter((tool) => tool.slug !== slug);
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');
assert.ok(!others.some((tool) => tool.name.toLowerCase() === record.name.toLowerCase()), 'the name is new');
const aliases = new Set(others.flatMap((tool) => (tool.aliases || []).map((alias) => alias.toLowerCase())));
for (const alias of record.aliases) assert.ok(!aliases.has(alias.toLowerCase()), 'alias reused: ' + alias);
const tagSets = new Set(others.map((tool) => (tool.tags || []).slice().sort().join('|')));
assert.ok(!tagSets.has(record.tags.slice().sort().join('|')), 'the tag set is reused');
for (const tool of others){
  const blob = (tool.slug + ' ' + tool.name + ' ' + (tool.aliases || []).join(' ')).toLowerCase();
  assert.ok(!/(?<![a-z])(wraps? per inch|wpi)(?![a-z])/.test(blob), 'a WPI concept already exists: ' + tool.slug);
  assert.ok(!/(yarn weight (chart|calculator|identifier|classifier|system|category)|standard yarn weight|yarn thickness class)/.test(blob),
    'a yarn weight classifier already exists: ' + tool.slug);
}
const weightMentions = others.filter((tool) => /yarn weight/.test((tool.slug + ' ' + tool.name + ' ' + tool.description + ' ' + (tool.aliases || []).join(' ')).toLowerCase()));
assert.deepEqual(weightMentions.map((tool) => tool.slug).sort(), ['knitting-gauge-calculator'],
  'only the gauge page mentions yarn weight, and it estimates yarn needed instead of classifying it');
const conversions = JSON.parse(fs.readFileSync(path.join(root, 'data/generated-conversion-tools.json'), 'utf8'));
assert.ok(JSON.stringify(conversions).indexOf(slug) === -1, 'not a conversion redirect');
const workbenches = JSON.parse(fs.readFileSync(path.join(root, 'data/formula-workbenches.json'), 'utf8'));
assert.ok(JSON.stringify(workbenches).indexOf(slug) === -1, 'not a formula workbench');

// ---------- The record itself.
assert.equal(record.category, 'Crafts & Hobbies');
assert.equal(record.subcategory, 'Reference');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.ok(record.method.length > 1500, 'the method is documented');
for (const term of ['Craft Yarn Council', 'nine categories', '0 to 8', 'Lace', 'Giant', 'wraps-per-inch', 'double crochet', 'overlap', 'plus sign', '+', '0.5 to 60', 'one decimal', 'guidelines', 'swatch', 'browser']){
  assert.ok(record.method.indexOf(term) > -1, 'the method names ' + term);
}
assert.ok(record.description.length > 140 && record.description.length < 400, 'the description is a summary');
assert.ok(record.guidance && record.guidance.length > 20, 'the guidance is set');
assert.ok(record.sources.length >= 2, 'at least two sources');
for (const source of record.sources){
  assert.ok(/^https:\/\//.test(source.url), 'absolute https source: ' + source.url);
  assert.ok(source.title.length > 20, 'the source has a specific title');
}
assert.ok(record.sources.some((source) => source.url === 'https://www.craftyarncouncil.com/standards/yarn-weight-system'), 'the weight standard is cited');
assert.ok(!('testCaseCount' in record), 'testCaseCount belongs to tool-meta');
assert.equal(record.icon, '🧶');

// ---------- Page contract.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [
  ...html.matchAll(/getElementById\(['"]([^'"]+)['"]\)/g),
  ...html.matchAll(/\$\(['"]([^'"]+)['"]\)/g)
].map((match) => match[1]);
assert.ok(requestedIds.length >= 12, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
for (const field of ['yw-mode', 'yw-value']){
  assert.ok(new RegExp(`<label[^>]*for="${field}"`).test(html), 'labelled control: ' + field);
  assert.ok(new RegExp(`id="${field}"`).test(html), 'present control: ' + field);
}
for (const option of ['value="wpi" selected', 'value="knit"', 'value="crochet"']){
  assert.ok(html.includes(option), 'mode option: ' + option);
}
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/aria-live="polite" aria-atomic="true"/.test(html), 'the result panel is announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main\b/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/overflow-wrap:anywhere/.test(html), 'long values wrap instead of clipping');
assert.ok(/max-width:none/.test(html), 'the shared 720 px input cap is lifted');
assert.ok(/\[hidden\]\{display:none!important\}/.test(html), 'hidden panels stay hidden');
assert.ok(/\.field select\{cursor:pointer;min-height:44px/.test(html), 'selects meet the touch target');
assert.ok(!/class="back"/.test(html), 'the shell injects the breadcrumb');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs on the page');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(/type="submit"/.test(html) && /type="button"/.test(html), 'buttons declare their type');
assert.ok(/<p class="note" id="method">/.test(html), 'the method note is on the page');
assert.ok(/<details class="chart"/.test(html) && /<summary>/.test(html), 'the chart is a native disclosure');
assert.ok(/<div class="cards" id="yw-chart">/.test(html), 'the chart container exists');
assert.ok(/C\.classify\(/.test(html), 'the page hands the input to the core');
assert.ok(/function renderChart\(\)/.test(html) && /renderChart\(\);/.test(html), 'the chart is rendered from the core data');
assert.ok(/function buildCard\(number\)/.test(html), 'cards come from one builder');
assert.ok(/data-category/.test(html), 'cards carry their category number');
assert.ok(/els\.reset\.addEventListener\("click"/.test(html), 'reset restores the defaults');
assert.ok(/els\.value\.addEventListener\("input"/.test(html), 'typing recalculates');
assert.ok(/els\.form\.addEventListener\("submit"/.test(html), 'the form submits');
assert.ok(/inputmode="decimal"/.test(html), 'the value field asks for a decimal keypad');
assert.ok(/els\.value\.focus\(\)/.test(html), 'reset returns focus to the value');
assert.ok(/HINTS\.wpi/.test(html), 'the mode hint is supplied');
assert.ok(/var YarnWeightCore = \(function\(\)\{/.test(html), 'the core is a single closure');
assert.ok(/CATEGORIES: CATEGORIES/.test(core), 'the table is exported');
assert.ok(!/NaN|Infinity/.test(core), 'the core never emits a non-finite value');

console.log('yarn weight identifier: ' + record.testCases.length + ' catalog cases (' + checked + ' fields), '
  + swept + ' swept values, ' + catalog.tools.length + ' records, model table 9 x 3 bands ok');
