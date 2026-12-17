/* gift wrap calculator: an independent geometry oracle, a random sweep over both
   units, the page's catalog cases, the refusal messages and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'gift-wrap-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* gift-wrap-core:start */';
const endMarker = '/* gift-wrap-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
assert.ok(!/[^\x00-\x7F]/.test(coreSource), 'the core stays ASCII');
const C = vm.runInThisContext('(function(){\n' + coreSource + '\nreturn GiftWrapCore;\n})()',
  { filename: 'gift-wrap-core.js' });
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const near = (actual, expected, label, eps = 1e-9) => {
  assert.ok(Math.abs(actual - expected) <= eps * Math.max(1, Math.abs(expected)),
    `${label}: expected ${expected}, got ${actual}`);
};
const r6 = (value) => Math.round(value * 1e6) / 1e6;

// ---- Independent geometry oracle. The sheet is one rectangle: the band goes
// right around the box (bottom + side + top + side), and the length carries a
// flap of one height over each end face. Written as a perimeter plus slack so
// it does not repeat the page's factorised expression.
function oracle(length, width, height, fold) {
  const short = Math.min(length, width);
  const long = Math.max(length, width);
  const band = 2 * short + 2 * height + 2 * fold;      // perimeter across the box + seam
  const along = long + height + height + 2 * fold;    // body + two end flaps + slack
  return { band, along, area: band * along };
}

function makeRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
const random = makeRandom(20261214);
const RANGES = {
  in: { dim: [0.5, 1000], fold: [0, 12] },
  cm: { dim: [1, 1000], fold: [0, 30.48] }
};
const pick = (range, step) => {
  const value = range[0] + random() * (range[1] - range[0]);
  return Math.max(range[0], Math.round(value / step) * step);
};
let swept = 0;
for (let i = 0; i < 400; i += 1) {
  const units = random() < 0.5 ? 'in' : 'cm';
  const range = RANGES[units];
  const step = units === 'in' ? 0.5 : 1;
  const length = pick(range.dim, step);
  const width = pick(range.dim, step);
  const height = pick(range.dim, step);
  const fold = pick(range.fold, units === 'in' ? 0.25 : 0.5);
  const gifts = 1 + Math.floor(random() * 12);
  const model = C.plan({
    units, length: String(length), width: String(width), height: String(height),
    fold: String(fold), gifts: String(gifts)
  });
  assert.ok(model.ok, 'the sweep stays inside the limits: ' + JSON.stringify(model.errors));
  const expected = oracle(length, width, height, fold);
  near(model.sheetWidth, r6(expected.band), `band ${units} ${length}x${width}x${height} fold ${fold}`);
  near(model.sheetLength, r6(expected.along), `length ${units} ${length}x${width}x${height} fold ${fold}`);
  near(model.areaEach, r6(expected.area), `area ${units} ${length}x${width}x${height} fold ${fold}`);
  near(model.areaTotal, r6(expected.area * gifts), 'total area');
  // The sheet has to be big enough to cover the box and no bigger than the rule allows.
  const surface = 2 * (length * width + length * height + width * height);
  assert.ok(model.sheetWidth > 2 * Math.min(length, width), 'the band is more than the top face');
  assert.ok(model.sheetWidth >= 2 * (Math.min(length, width) + height), 'the band clears the cross-section');
  assert.ok(model.sheetLength >= Math.max(length, width) + 2 * height, 'the length carries both end flaps');
  const ratio = model.areaEach / surface;
  assert.ok(Number.isFinite(ratio) && ratio > 1, 'the sheet is larger than the box surface: ' + ratio);
  assert.ok(model.sheetWidth <= 2 * (Math.min(length, width) + height) + 2 * RANGES[units].fold[1] + 1e-9,
    'the band never exceeds the rule with the cap folded in');
  swept += 1;
}

// ---- Swapping length and width cannot change the sheet.
for (const [units, length, width, height, fold] of [['in', '12', '8', '4', '1'], ['cm', '30', '20', '10', '2'],
  ['in', '7', '19', '3', '0.5']]) {
  const a = C.plan({ units, length, width, height, fold });
  const b = C.plan({ units, length: width, width: length, height, fold });
  assert.equal(a.sheetWidth, b.sheetWidth, 'band is orientation independent');
  assert.equal(a.sheetLength, b.sheetLength, 'length is orientation independent');
}

// ---- Roll planning: the smaller sheet side has to fit the roll, the cut length
// is the other side, and the whole batch is that cut length times the gift count.
for (const roll of ['30', '26', '22', '40', '100']) {
  const model = C.plan({ length: '12', width: '8', height: '4', fold: '1', gifts: '4', roll });
  const sheet = { band: 26, along: 22 };
  const fits = roll >= sheet.band || roll >= sheet.along;
  assert.equal(model.rollAlong !== null, fits, 'roll fit at ' + roll + ' in');
  if (fits) {
    const cut = roll >= sheet.band ? sheet.along : sheet.band;
    const used = roll >= sheet.band ? sheet.band : sheet.along;
    assert.equal(model.rollAlong, cut, 'cut length at roll ' + roll);
    assert.equal(model.rollUsed, used, 'used width at roll ' + roll);
    assert.equal(model.rollTotal, cut * 4, 'batch length at roll ' + roll);
    near(model.waste, (roll - used) / roll * 100, 'trim waste at roll ' + roll);
    assert.ok(model.rollUsed <= Number(roll), 'the cut never exceeds the roll width');
  } else {
    assert.ok(model.notes.some((note) => note.code === 'roll-too-narrow'), 'a narrow roll is reported');
  }
}

// ---- Refusals the catalog cases cover are restated so the messages cannot drift.
const base = { length: '12', width: '8', height: '4', fold: '1' };
const rejects = (input, pattern) => assert.throws(() => {
  const model = C.plan({ ...base, ...input });
  if (!model.ok) throw new Error(model.errors[0].message);
}, pattern);
rejects({ length: '' }, /Box length is required\./);
rejects({ length: '12 in' }, /Box length must be a plain number/);
rejects({ height: '0' }, /Box height must be greater than zero\./);
rejects({ width: '1001' }, /Keep each box dimension at or below 1000 in\./);
rejects({ fold: '-1' }, /Fold allowance must be zero or more\./);
rejects({ fold: '13' }, /Fold allowance looks too large; use a value below 12 in\./);
rejects({ gifts: '2.5' }, /Gifts to wrap must be a whole number from 1 to 1000\./);
rejects({ gifts: '0' }, /Gifts to wrap must be a whole number from 1 to 1000\./);
rejects({ roll: '0' }, /Roll width must be greater than zero, or left blank\./);
rejects({ units: 'ft' }, /Units must be inches or centimetres\./);
assert.ok(C.plan({ ...base, fold: '12' }).ok, 'the cap itself is accepted');
assert.ok(C.plan({ length: '12', width: '8', height: '4' }).ok, 'the fold field may be left out');
assert.equal(C.plan({ ...base, fold: '' }).fold, 0, 'a blank fold is zero');
assert.equal(C.plan({ ...base, gifts: '' }).gifts, 1, 'a blank gift count is one');
assert.equal(C.plan({ ...base, roll: '' }).roll, null, 'a blank roll width means no roll plan');

// ---- Catalog record, counts and uniqueness.
assert.equal(record.name, 'Gift Wrap Calculator');
assert.equal(record.category, 'Crafts & Hobbies');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.sources.length, 2, 'the rule of thumb cites both worked calculators');
for (const source of record.sources) {
  assert.ok(/^https:\/\//.test(source.url), 'a source is absolute https: ' + source.url);
  assert.ok(/2 x \(width \+ height\)|2\(W \+ H\)/.test(source.title), 'the source title names the formula');
}
assert.ok(record.guidance.length > 80 && record.guidance.length < 500, 'guidance stays a banner');
assert.ok(record.method.length > 900, 'the method explains the geometry and its limits');
assert.ok(/double the other footprint side/.test(record.method), 'the method records the disagreement');
assert.ok(/does not nest sheets/.test(record.method), 'the method states what is not modelled');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
for (const alias of ['Wrapping Paper Calculator', 'wrapping paper size calculator']) {
  assert.ok(record.aliases.includes(alias), 'alias present: ' + alias);
}
assert.equal(catalog.tools.length, 3030, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2768, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Crafts & Hobbies').length, 78,
  'Crafts & Hobbies count');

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

// ---- Replay every catalog test case through the same core.
function resolve(model, field) {
  switch (field) {
    case 'sheetWidth': return model.sheetWidth;
    case 'sheetLength': return model.sheetLength;
    case 'areaEach': return model.areaEach;
    case 'areaTotal': return model.areaTotal;
    case 'rollAlong': return model.rollAlong;
    case 'rollTotal': return model.rollTotal;
    case 'wastePercent': return C.roundTo(model.waste, 2);
    default: throw new Error('unmapped expected field ' + field);
  }
}
let replayed = 0;
let caseCount = 0;
const kinds = new Set();
for (const testCase of record.testCases) {
  caseCount += 1;
  kinds.add(testCase.kind);
  if (testCase.kind === 'validation') {
    assert.throws(() => {
      const model = C.plan(testCase.input);
      if (!model.ok) throw new Error(model.errors[0].message);
    }, (error) => error.message === testCase.expectedError, testCase.name);
    replayed += 1;
    continue;
  }
  const model = C.plan(testCase.input);
  assert.ok(model.ok, testCase.name + ' computes');
  for (const [field, expected] of Object.entries(testCase.expected)) {
    assert.equal(resolve(model, field), expected, testCase.name + ' / ' + field);
    replayed += 1;
  }
}
assert.ok(caseCount >= 18, 'the catalog carries eighteen or more cases');
assert.deepEqual(Array.from(kinds).sort(), ['boundary', 'golden', 'validation'], 'all three case kinds');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\(["']([^"']+)["']\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 10, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
for (const id of ['units', 'gifts', 'length', 'width', 'height', 'fold', 'roll']) {
  assert.ok(html.includes('<label for="' + id + '"'), 'control is labelled: ' + id);
}
assert.ok(/role="alert"|class="errs"/.test(html), 'errors are announced');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main\b/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/@media \(max-width:360px\)/.test(html), 'the layout collapses on narrow screens');
assert.ok(/overflow-wrap:anywhere/.test(html), 'long results wrap instead of overflowing');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import|<link[^>]+href="(?!\/assets\/style\.css)/.test(html), 'no foreign assets');
assert.ok(!/\son[a-z]+="/i.test(html), 'no inline event handlers');

console.log('gift wrap calculator: ' + swept + ' swept boxes checked against the geometry oracle, '
  + replayed + ' catalog fields across ' + caseCount + ' cases replayed; page contract passes');
