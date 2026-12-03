/* Loudspeaker SPL and power: sensitivity + 10 log10(P) - 20 log10(r) checked
   against an independently written oracle, textbook anchors, catalogue replay
   and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'loudspeaker-spl-power-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* spl-core:start */';
const endMarker = '/* spl-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn SplCore;\n})', { filename: 'spl-core.js' })();

// ---- Independent oracle. Levels go through log10 and exp rather than the
// page's log/LN10 pair, rounding uses Math.round instead of floor(x + 0.5), and
// every string is rebuilt by its own helpers, so a shared slip would surface.
const clean = (value) => (Object.is(value, -0) ? 0 : value);
const oneDecimal = (value) => clean(Math.round(clean(value) * 10) / 10).toFixed(1);
const group = (text) => {
  const negative = text.startsWith('-');
  const body = negative ? text.slice(1) : text;
  const [whole, fraction] = body.split('.');
  const joined = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return (negative ? '-' : '') + joined + (fraction ? '.' + fraction : '');
};
const placesFor = (value) => (Math.abs(value) < 10 ? 2 : Math.abs(value) < 100 ? 1 : 0);
const quantity = (value, places) => {
  let text = clean(value).toFixed(places);
  if (text.includes('.')) text = text.replace(/0+$/, '').replace(/\.$/, '');
  return group(text);
};
const signed = (value) => {
  const text = oneDecimal(value);
  return Number(text) > 0 ? '+' + text + ' dB' : text + ' dB';
};
const level = (value, unit) => oneDecimal(value) + ' dB ' + unit;

const oracle = (sensitivity, power, distance, target) => {
  const gain = 10 * Math.log10(power);
  const loss = 20 * Math.log10(distance);
  const term = -loss;
  const atOne = sensitivity + gain;
  const atListener = atOne - loss;
  const needed = Math.exp(Math.log(10) * ((target + loss - sensitivity) / 10));
  const headroom = atListener - target;
  const watts = quantity(power, placesFor(power)) + ' W';
  const metres = quantity(distance, 2) + ' m';
  const ptext = quantity(needed, placesFor(needed)) + ' W';
  const targetText = oneDecimal(target) + ' dB SPL';
  const short = needed > power;
  return {
    gain, loss, term, atOne, atListener, needed, headroom,
    big: level(atListener, 'SPL'),
    sub: quantity(sensitivity, 1) + ' dB at 1 W/1 m, ' + signed(gain) + ' from ' + watts + ', ' +
      signed(term) + ' from the distance to ' + metres,
    atOneMetreText: level(atOne, 'SPL'),
    distanceTermText: signed(term),
    powerText: ptext,
    headroomText: signed(headroom),
    warning: short || distance > 10,
    warningText: short
      ? 'The target of ' + targetText + ' needs ' + ptext + ' at ' + metres +
        ', more than the ' + watts + ' on tap: the seat falls ' + oneDecimal(target - atListener) + ' dB short of it.'
      : null,
  };
};

const near = (a, b, scale, label) => {
  assert.ok(Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(scale)), label + ': ' + a + ' vs ' + b);
};

// ---- Textbook anchors.
const unity = C.calculate({ sensitivity: '90', power: '1', distance: '1', target: '80' });
near(unity.atListener, 90, 90, 'one watt at one metre is the sensitivity');
assert.equal(unity.big, '90.0 dB SPL');

const doubled = C.calculate({ sensitivity: '90', power: '1', distance: '2', target: '80' });
near(doubled.distanceLoss, 6.020599913279624, 6, 'doubling the distance costs 6.02 dB');
assert.equal(doubled.distanceTermText, '-6.0 dB');

const tenfold = C.calculate({ sensitivity: '90', power: '10', distance: '1', target: '95' });
near(tenfold.amplifierGain, 10, 10, 'ten times the power adds 10 dB');
assert.equal(tenfold.atOneMetreText, '100.0 dB SPL');

const hundredfold = C.calculate({ sensitivity: '90', power: '100', distance: '1', target: '105' });
near(hundredfold.amplifierGain, 20, 20, 'a hundred times the power adds 20 dB');
assert.equal(hundredfold.atOneMetreText, '110.0 dB SPL');

// The reverse solve must land exactly on the amplifier it names.
const reverse = C.calculate({ sensitivity: '89', power: '100', distance: '3', target: '95' });
const back = C.calculate({ sensitivity: '89', power: String(reverse.powerNeeded), distance: '3', target: '95' });
near(back.atListener, 95, 95, 'the power it asks for reaches the target');
near(reverse.headroom, reverse.atListener - 95, 1, 'headroom is the gap to the target');

// Half-distance is +6 dB, and a seat inside the 1 m reference gains level.
const half = C.calculate({ sensitivity: '86', power: '50', distance: '0.5', target: '95' });
near(half.distanceTerm, 6.020599913279624, 6, 'halving the distance adds 6.02 dB');
assert.equal(half.distanceTermText, '+6.0 dB');

// ---- Random sweep against the oracle, with the warning flags counted.
let seed = 20261201;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};

let trials = 0;
let shortfalls = 0;
let farSeats = 0;
for (let i = 0; i < 3200; i += 1) {
  const sensitivity = 60 + random() * 60;
  const power = Math.exp(Math.log(0.01) + random() * (Math.log(100000) - Math.log(0.01)));
  const distance = 0.25 + random() * 99.75;
  const target = 40 + random() * 100;
  const result = C.calculate({
    sensitivity: String(sensitivity), power: String(power),
    distance: String(distance), target: String(target),
  });
  const expect = oracle(sensitivity, power, distance, target);

  near(result.amplifierGain, expect.gain, Math.abs(expect.gain), 'amplifier gain at trial ' + i);
  near(result.distanceLoss, expect.loss, Math.abs(expect.loss), 'distance loss at trial ' + i);
  near(result.atOneMetre, expect.atOne, Math.abs(expect.atOne), '1 m level at trial ' + i);
  near(result.atListener, expect.atListener, Math.abs(expect.atListener), 'listener level at trial ' + i);
  near(result.powerNeeded, expect.needed, expect.needed, 'power needed at trial ' + i);
  near(result.headroom, expect.headroom, 1, 'headroom at trial ' + i);
  assert.equal(result.big, expect.big, 'headline at trial ' + i);
  assert.equal(result.sub, expect.sub, 'summary at trial ' + i);
  assert.equal(result.atOneMetreText, expect.atOneMetreText, '1 m text at trial ' + i);
  assert.equal(result.distanceTermText, expect.distanceTermText, 'distance text at trial ' + i);
  assert.equal(result.powerText, expect.powerText, 'power text at trial ' + i);
  assert.equal(result.headroomText, expect.headroomText, 'headroom text at trial ' + i);
  assert.equal(Boolean(result.warning), expect.warning, 'warning flag at trial ' + i);
  if (result.powerNeeded > power) shortfalls += 1;
  if (distance > 10) farSeats += 1;
  trials += 1;
}
assert.ok(trials > 3000, 'the random sweep ran: ' + trials);
assert.ok(shortfalls > 100, 'the sweep reached targets the amplifier cannot serve: ' + shortfalls);
assert.ok(farSeats > 100, 'the sweep reached seats beyond 10 m: ' + farSeats);

// Both warnings can apply at once and the page names the shortfall.
const both = C.calculate({ sensitivity: '82', power: '20', distance: '20', target: '110' });
assert.ok(both.powerNeeded > 20 && both.warning.includes('falls') && both.warning.includes('Beyond 10 m'),
  'both warnings are carried: ' + both.warning);
assert.ok(/^[+-]?\d/.test(both.headroomText), 'headroom is signed');

// ---- Catalogue record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(record.name, 'Loudspeaker SPL & Power Planner');
assert.equal(record.category, 'Audio');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.icon, '\u{1F50A}');
assert.ok(record.description.length > 120, 'the description explains the tool');
assert.ok(record.method.length > 1500, 'method paragraph describes the behaviour');
for (const needle of ['10 log10(P)', '20 log10(r)', 'inverse distance law', '1 m', 'free field',
  '2.83 V', '0.25 to 100 m', 'no storage, uploads or network']) {
  assert.ok(record.method.includes(needle), 'method names ' + needle);
}
assert.ok(record.guidance.length > 200 && record.guidance.includes('headroom'), 'guidance points at headroom');
assert.equal(record.sources.length, 2);
for (const source of record.sources) {
  assert.ok(/^https:\/\//.test(source.url), 'source URL is https');
  assert.ok(source.title.length > 60, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url.includes('calculator-distance')), 'the distance law source is cited');
assert.ok(record.sources.some((source) => source.url.includes('calculator-efficiency')), 'the sensitivity source is cited');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are unique');
for (const tag of record.tags) assert.equal(tag, tag.toLowerCase(), 'tags are lowercase');
for (const tag of ['audio', 'loudspeaker', 'sensitivity', 'sound-pressure-level', 'amplifier', 'power']) {
  assert.ok(record.tags.includes(tag), 'tag present: ' + tag);
}
assert.equal(record.testCases.length, 25);
assert.equal(record.testCases.filter((test) => test.kind === 'estimate').length, 15);
assert.equal(record.testCases.filter((test) => test.kind === 'validation').length, 10);
assert.equal(new Set(record.testCases.map((test) => test.name)).size, record.testCases.length, 'case names are unique');

// ---- Catalogue-wide uniqueness and the growth pins.
const keyOwners = new Map();
const tagOwners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!keyOwners.has(folded)) keyOwners.set(folded, new Set());
    keyOwners.get(folded).add(tool.slug);
  }
  for (const tag of tool.tags || []) {
    if (!tagOwners.has(tag)) tagOwners.set(tag, []);
    tagOwners.get(tag).push(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases)) {
  assert.deepEqual(Array.from(keyOwners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.ok(!tagOwners.has('speaker-spl'), 'no competing speaker-spl tag');
assert.equal(catalog.tools.length, 2690, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2429, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Audio').length, 65, 'Audio count');

// ---- Replay every catalogue case.
let replayed = 0;
for (const testCase of record.testCases) {
  const input = testCase.input;
  if (testCase.kind === 'estimate') {
    const result = C.calculate(input);
    for (const [field, expected] of Object.entries(testCase.expected)) {
      if (field === 'warning') assert.equal(Boolean(result.warning), expected, testCase.name);
      else assert.equal(result[field], expected, testCase.name + ' - ' + field);
    }
    const expect = oracle(Number(input.sensitivity), Number(input.power), Number(input.distance), Number(input.target));
    assert.equal(result.big, expect.big, testCase.name + ' - oracle headline');
    assert.equal(result.powerText, expect.powerText, testCase.name + ' - oracle power');
    assert.equal(result.headroomText, expect.headroomText, testCase.name + ' - oracle headroom');
  } else if (testCase.kind === 'validation') {
    assert.throws(() => C.calculate(input), (error) => {
      assert.equal(error.message, testCase.expectedError, testCase.name);
      if (testCase.expectedField) assert.equal(error.field, testCase.expectedField, testCase.name + ' - field');
      return true;
    }, testCase.name);
  } else {
    throw new Error('unknown case kind: ' + testCase.kind);
  }
  replayed += 1;
}
assert.equal(replayed, record.testCases.length);

// The example in the markup is the first catalogue case.
for (const [id, value] of [['in-sensitivity', '89'], ['in-power', '100'], ['in-distance', '3'], ['in-target', '95']]) {
  assert.ok(new RegExp('id="' + id + '"[^>]*value="' + value + '"').test(html), 'example prefills ' + id);
}

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 8, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
for (const id of ['in-sensitivity', 'in-power', 'in-distance', 'in-target']) {
  assert.ok(new RegExp('<label[^>]*\\bfor="' + id + '"').test(html), 'control has an accessible name: ' + id);
}
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'the error line is an alert');
assert.ok(/aria-describedby="help"/.test(html), 'the inputs point at their help note');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/inputmode="decimal"/.test(html), 'numeric entry opens the number pad on mobile');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/class="back"|&larr;/.test(html), 'the shell owns the back link');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('spl: ' + trials + ' oracle-checked levels, ' + replayed +
  ' catalog cases, the textbook anchors and the page contract pass');
