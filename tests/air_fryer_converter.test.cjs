/* Oven to air fryer converter: core contract, an independent model over seeded
   configs, validation messages, catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'air-fryer-converter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* airfryer-core:start */';
const endMarker = '/* airfryer-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = AirFryerCore;', sandbox);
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
  direction: 'oven-to-airfryer', temp: 400, unit: 'F', time: 25
});
assert.deepEqual(plain(C.LIMITS), {
  minTempF: 150, maxOvenTempF: 550, maxAirTempF: 450,
  minTempC: 65, maxOvenTempC: 290, maxAirTempC: 230,
  minTime: 1, maxTime: 240
});
assert.equal(C.fmt(400), '400');
assert.equal(C.fmt(400.5), '400.5');
assert.equal(C.fmt(12.5), '12.5');
assert.equal(C.fmt(0), '0');
assert.equal(C.fmt(-0), '0');
assert.equal(C.fmt(1.005), '1.01');

// ---- Hand anchors straight from the published rule (25 to 30 F lower, 20% less time).
const def = run({});
assert.equal(def.direction, 'oven-to-airfryer');
assert.equal(def.directionLabel, 'Oven to air fryer');
assert.equal(def.big, 'Air fryer: 375°F for 20 min');
assert.equal(def.sub, 'From 400°F for 25 min: 25°F lower and 20% less time; range 370-375°F.');
assert.equal(def.warning, null);
assert.deepEqual(plain(def.result), { temperature: 375, rangeLow: 370, rangeHigh: 375, time: 20, turnAt: 10 });
assert.deepEqual(plain(def.rows), [
  ['Direction', 'Oven to air fryer', 'the oven recipe is the starting point'],
  ['Oven setting', '400°F for 25 min', 'what the recipe calls for'],
  ['Air fryer temperature', '370-375°F', '25-30°F below the oven setting'],
  ['Air fryer time', '20 min', '20% less than the oven time'],
  ['Turn or shake', 'about 10 min', 'halfway through the air fryer time']
]);
assert.equal(run({ temp: 400, unit: 'F', direction: 'oven-to-airfryer', time: 25 }).big, def.big, 'explicit defaults agree');

const f350 = run({ temp: 350, time: 30 });
assert.equal(f350.big, 'Air fryer: 325°F for 24 min');
assert.equal(f350.sub, 'From 350°F for 30 min: 25°F lower and 20% less time; range 320-325°F.');
assert.deepEqual(plain(f350.result), { temperature: 325, rangeLow: 320, rangeHigh: 325, time: 24, turnAt: 12 });

const f425 = run({ temp: 425, time: 12 });
assert.equal(f425.big, 'Air fryer: 400°F for 10 min');
assert.equal(f425.result.time, 10, '9.6 minutes rounds to 10');

const c200 = run({ temp: 200, unit: 'C', time: 25 });
assert.equal(c200.big, 'Air fryer: 185°C for 20 min');
assert.equal(c200.sub, 'From 200°C for 25 min: about 14°C lower and 20% less time; range 180-185°C.');
assert.deepEqual(plain(c200.result), { temperature: 185, rangeLow: 180, rangeHigh: 185, time: 20, turnAt: 10 });
assert.ok(c200.rows[2][2].includes('14-17°C (25-30°F)'));

const back = run({ direction: 'airfryer-to-oven', temp: 400, time: 20 });
assert.equal(back.big, 'Oven: 425°F for 25 min');
assert.equal(back.sub, 'From 400°F for 20 min: 25°F higher and 25% more time; range 425-430°F.');
assert.equal(back.warning, null);
assert.deepEqual(plain(back.result), { temperature: 425, rangeLow: 425, rangeHigh: 430, time: 25, turnAt: null });
assert.deepEqual(plain(back.rows), [
  ['Direction', 'Air fryer to oven', 'the air fryer recipe is the starting point'],
  ['Air fryer setting', '400°F for 20 min', 'what the recipe calls for'],
  ['Oven temperature', '425-430°F', '25-30°F above the air fryer setting'],
  ['Oven time', '25 min', '25% more than the air fryer time']
]);

const back375 = run({ direction: 'airfryer-to-oven', temp: 375, time: 16 });
assert.equal(back375.big, 'Oven: 400°F for 20 min');
assert.equal(back375.result.time, 20);

const backC = run({ direction: 'airfryer-to-oven', temp: 180, unit: 'C', time: 20 });
assert.equal(backC.big, 'Oven: 195°C for 25 min');
assert.equal(backC.sub, 'From 180°C for 20 min: about 14°C higher and 25% more time.');
assert.equal(backC.rows[2][1], '195°C', 'a collapsed Celsius range shows one setting');

// Warning threshold: above 450 F warns, exactly 450 F does not.
const hot = run({ temp: 500, time: 30 });
assert.equal(hot.big, 'Air fryer: 475°F for 24 min');
assert.match(hot.warning, /475°F is above the 450°F \(232°C\) maximum/);
assert.equal(run({ temp: 475, time: 10 }).warning, null);
assert.equal(run({ temp: 475, time: 10 }).big, 'Air fryer: 450°F for 8 min');
const hotC = run({ temp: 290, unit: 'C', time: 30 });
assert.equal(hotC.big, 'Air fryer: 275°C for 24 min');
assert.match(hotC.warning, /275°C is above the 450°F \(232°C\) maximum/);
assert.equal(run({ temp: 550, time: 10 }).warning !== null, true);
assert.equal(run({ temp: 450, time: 20 }).warning, null);

// Boundaries and rounding floors.
const minTime = run({ temp: 400, time: 1 });
assert.equal(minTime.big, 'Air fryer: 375°F for 1 min');
assert.equal(minTime.result.time, 1);
assert.equal(minTime.result.turnAt, 1);
assert.equal(run({ temp: 150, time: 240 }).result.time, 192);
assert.equal(run({ temp: 150, time: 240 }).result.turnAt, 96);
assert.equal(run({ direction: 'airfryer-to-oven', temp: 150, time: 1 }).result.time, 1);
assert.equal(run({ direction: 'airfryer-to-oven', temp: 450, time: 10 }).result.time, 13);
assert.equal(run({ temp: 400.5, time: 12.5 }).big, 'Air fryer: 375°F for 10 min');
assert.equal(run({ temp: 400.5, time: 12.5 }).sub.startsWith('From 400.5°F for 12.5 min:'), true);

// Case and whitespace in the two string enums.
const trimmed = run({ direction: ' Oven-To-Airfryer ', unit: ' c ', temp: '200', time: '25' });
assert.equal(trimmed.big, c200.big);
assert.equal(trimmed.sub, c200.sub);

// ---- An independent model over a seeded sweep.
function mFmt(value) {
  const rounded = Math.round(value * 100 + (value >= 0 ? 1e-9 : -1e-9)) / 100;
  let out = (Object.is(rounded, -0) ? 0 : rounded).toFixed(2);
  if (out.includes('.')) out = out.replace(/0+$/, '').replace(/\.$/, '');
  return out === '-0' ? '0' : out;
}
function round5(value) { return Math.round(value / 5) * 5; }
function model(cfg) {
  const c = { direction: 'oven-to-airfryer', temp: 400, unit: 'F', time: 25 };
  Object.assign(c, cfg);
  const direction = String(c.direction).trim().toLowerCase();
  const unit = String(c.unit).trim().toUpperCase();
  const temp = Number(c.temp);
  const time = Number(c.time);
  const ovenToAir = direction === 'oven-to-airfryer';
  const tempF = unit === 'C' ? temp * 9 / 5 + 32 : temp;
  const step = ovenToAir ? -1 : 1;
  const recF = round5(tempF + 25 * step);
  const secondF = round5(tempF + 30 * step);
  const rec = unit === 'C' ? round5((recF - 32) * 5 / 9) : recF;
  const second = unit === 'C' ? round5((secondF - 32) * 5 / 9) : secondF;
  const low = Math.min(rec, second);
  const high = Math.max(rec, second);
  const timeOut = Math.max(1, Math.round(ovenToAir ? time * 0.8 : time * 1.25));
  const turnAt = ovenToAir ? Math.max(1, Math.round(timeOut / 2)) : null;
  const u = unit === 'C' ? '°C' : '°F';
  const rangeText = low === high ? mFmt(rec) + u : mFmt(low) + '-' + mFmt(high) + u;
  const rangePart = low === high ? '' : '; range ' + mFmt(low) + '-' + mFmt(high) + u;
  const big = (ovenToAir ? 'Air fryer: ' : 'Oven: ') + mFmt(rec) + u + ' for ' + mFmt(timeOut) + ' min';
  const shift = unit === 'F'
    ? (ovenToAir ? '25°F lower' : '25°F higher')
    : (ovenToAir ? 'about 14°C lower' : 'about 14°C higher');
  const sub = 'From ' + mFmt(temp) + u + ' for ' + mFmt(time) + ' min: ' + shift + ' and ' +
    (ovenToAir ? '20% less time' : '25% more time') + rangePart + '.';
  const rows = [];
  rows.push(['Direction', ovenToAir ? 'Oven to air fryer' : 'Air fryer to oven',
    ovenToAir ? 'the oven recipe is the starting point' : 'the air fryer recipe is the starting point']);
  if (ovenToAir) {
    rows.push(['Oven setting', mFmt(temp) + u + ' for ' + mFmt(time) + ' min', 'what the recipe calls for']);
    rows.push(['Air fryer temperature', rangeText,
      unit === 'F' ? '25-30°F below the oven setting' : '14-17°C (25-30°F) below the oven setting, rounded to 5°C']);
    rows.push(['Air fryer time', mFmt(timeOut) + ' min', '20% less than the oven time']);
    rows.push(['Turn or shake', 'about ' + mFmt(turnAt) + ' min', 'halfway through the air fryer time']);
  } else {
    rows.push(['Air fryer setting', mFmt(temp) + u + ' for ' + mFmt(time) + ' min', 'what the recipe calls for']);
    rows.push(['Oven temperature', rangeText,
      unit === 'F' ? '25-30°F above the air fryer setting' : '14-17°C (25-30°F) above the air fryer setting, rounded to 5°C']);
    rows.push(['Oven time', mFmt(timeOut) + ' min', '25% more than the air fryer time']);
  }
  const warning = ovenToAir && recF > 450
    ? 'The converted air fryer setting of ' + mFmt(rec) + u +
      ' is above the 450°F (232°C) maximum of most air fryers. Check your model\'s maximum or pick a different cooking method.'
    : null;
  return { big, sub, rows, warning, result: { temperature: rec, rangeLow: low, rangeHigh: high, time: timeOut, turnAt } };
}

let seed = 0xa1f7e3c9;
function rnd() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296;
}
const r1 = (v) => Math.round(v * 10) / 10;
let sweep = 0;
for (let i = 0; i < 300; i += 1) {
  const direction = rnd() < 0.5 ? 'oven-to-airfryer' : 'airfryer-to-oven';
  const unit = rnd() < 0.5 ? 'F' : 'C';
  const ovenToAir = direction === 'oven-to-airfryer';
  let temp;
  if (unit === 'F') temp = r1(ovenToAir ? 150 + rnd() * 400 : 150 + rnd() * 300);
  else temp = r1(ovenToAir ? 65 + rnd() * 225 : 65 + rnd() * 165);
  const time = r1(1 + rnd() * 239);
  const cfg = { direction, unit, temp, time };
  const got = run(cfg);
  const want = model(cfg);
  assert.equal(got.big, want.big, 'big for ' + JSON.stringify(cfg));
  assert.equal(got.sub, want.sub, 'sub for ' + JSON.stringify(cfg));
  assert.deepEqual(plain(got.rows), want.rows, 'rows for ' + JSON.stringify(cfg));
  assert.equal(got.warning, want.warning, 'warning for ' + JSON.stringify(cfg));
  assert.deepEqual(plain(got.result), want.result, 'result for ' + JSON.stringify(cfg));
  sweep += 1;
}
assert.equal(sweep, 300, '300 seeded configs');

// ---- Validation and the messages an operator sees.
const refusals = [
  [{ direction: 'oven' }, 'direction', 'Direction must be oven-to-airfryer or airfryer-to-oven; got "oven".'],
  [{ direction: '' }, 'direction', 'Direction must be oven-to-airfryer or airfryer-to-oven; got "".'],
  [{ direction: 'oven-to-fridge' }, 'direction', 'Direction must be oven-to-airfryer or airfryer-to-oven; got "oven-to-fridge".'],
  [{ unit: 'K' }, 'unit', 'Unit must be F or C; got "K".'],
  [{ unit: '' }, 'unit', 'Unit must be F or C; got "".'],
  [{ unit: 'kelvin' }, 'unit', 'Unit must be F or C; got "kelvin".'],
  [{ temp: '' }, 'temp', 'Temperature is empty; enter a number.'],
  [{ temp: '   ' }, 'temp', 'Temperature is empty; enter a number.'],
  [{ temp: 'abc' }, 'temp', 'Temperature must be a number; "abc" is not.'],
  [{ temp: '4,00' }, 'temp', 'Temperature must be a number; "4,00" is not.'],
  [{ temp: 149 }, 'temp', 'Oven temperature must be between 150 and 550°F.'],
  [{ temp: 551 }, 'temp', 'Oven temperature must be between 150 and 550°F.'],
  [{ temp: 64, unit: 'C' }, 'temp', 'Oven temperature must be between 65 and 290°C.'],
  [{ temp: 291, unit: 'C' }, 'temp', 'Oven temperature must be between 65 and 290°C.'],
  [{ direction: 'airfryer-to-oven', temp: 451 }, 'temp', 'Air fryer temperature must be between 150 and 450°F.'],
  [{ direction: 'airfryer-to-oven', temp: 149 }, 'temp', 'Air fryer temperature must be between 150 and 450°F.'],
  [{ direction: 'airfryer-to-oven', temp: 231, unit: 'C' }, 'temp', 'Air fryer temperature must be between 65 and 230°C.'],
  [{ direction: 'airfryer-to-oven', temp: 64, unit: 'C' }, 'temp', 'Air fryer temperature must be between 65 and 230°C.'],
  [{ time: '' }, 'time', 'Cooking time is empty; enter a number.'],
  [{ time: 'x' }, 'time', 'Cooking time must be a number; "x" is not.'],
  [{ time: '1,5' }, 'time', 'Cooking time must be a number; "1,5" is not.'],
  [{ time: 0 }, 'time', 'Cooking time must be between 1 and 240 minutes.'],
  [{ time: 241 }, 'time', 'Cooking time must be between 1 and 240 minutes.'],
  [{ time: -5 }, 'time', 'Cooking time must be between 1 and 240 minutes.']
];
for (const [input, field, message] of refusals) {
  assert.equal(failure(input), message, 'message for ' + JSON.stringify(input));
  assert.equal(fieldOf(input), field, 'field for ' + JSON.stringify(input));
}
assert.equal(failure({ temp: Infinity }), 'Temperature must be a finite number.');
assert.equal(failure({ time: Number.NaN }), 'Cooking time must be a finite number.');
assert.equal(run({ temp: '400', time: '25' }).big, def.big, 'numeric strings are accepted');
assert.equal(run({ temp: 400, unit: 'f', direction: 'OVEN-TO-AIRFRYER', time: 25 }).big, def.big, 'enum case is ignored');

// ---- The catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(record.name, 'Oven to Air Fryer Converter');
assert.equal(record.category, 'Food');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.method.length > 900, 'method paragraph describes the model');
assert.match(record.method, /25 to 30/);
assert.match(record.method, /0\.8/);
assert.match(record.method, /1\.25/);
assert.match(record.method, /150 to 550/);
assert.match(record.method, /450°F/);
assert.equal(record.sources.length, 3);
for (const source of record.sources) {
  assert.ok(/^https:\/\//.test(source.url), 'source URL is https');
  assert.ok(source.title.length > 80, 'source title is specific');
}
assert.ok(record.sources.some((source) => /Illinois Extension/.test(source.title) && /extension\.illinois\.edu/.test(source.url)), 'the Illinois Extension guide is cited');
assert.ok(record.sources.some((source) => /Ninja/.test(source.title) && /support\.ninjakitchen\.com/.test(source.url)), 'the Ninja support FAQ is cited');
assert.ok(record.sources.some((source) => /Idaho Extension/.test(source.title) && /content-hub\.uidaho\.edu/.test(source.url)), 'the Idaho Extension guide is cited');
assert.equal(record.testCases.length, 38);
assert.equal(record.testCases.filter((test) => test.kind === 'golden').length, 10);
assert.equal(record.testCases.filter((test) => test.kind === 'boundary').length, 10);
assert.equal(record.testCases.filter((test) => test.kind === 'validation').length, 18);
assert.equal(record.testCases.filter((test) => 'expectedError' in test.expected).length, 18);
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are unique');
for (const tag of record.tags) assert.equal(tag, tag.toLowerCase(), 'tags are lowercase');
for (const tag of ['food', 'air-fryer', 'oven', 'conversion', 'cooking', 'temperature', 'time']) {
  assert.ok(record.tags.includes(tag), 'tag present: ' + tag);
}
assert.deepEqual(record.aliases, [
  'Air Fryer Conversion Calculator',
  'Oven to Air Fryer Temperature Converter',
  'Oven to Air Fryer Time Converter',
  'Air Fryer to Oven Converter',
  'Air Fryer Recipe Converter',
  'Air Fryer Temperature Chart'
]);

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
assert.equal(catalog.tools.length, 3165, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2903, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Food').length, 80, 'Food count');

// ---- Replay every catalog case.
const KEYS = ['big', 'sub', 'rows', 'warning', 'result'];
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
    if (key === 'rows' || key === 'result') {
      assert.equal(JSON.stringify(result[key]), JSON.stringify(want), testCase.name + ': ' + key);
      continue;
    }
    assert.equal(result[key], want, testCase.name + ': ' + key);
  }
  replayed += 1;
}
assert.equal(replayed, record.testCases.length);

// ---- Page contract: shared assets, labelled controls, defaults, no storage or network.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
assert.equal(markupIds.size, [...html.matchAll(/\sid="([^"]+)"/g)].length, 'no duplicate ids');
const requestedIds = [...html.matchAll(/getElementById\(["']([^"']+)["']\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 14, 'the page looks up its controls and result panels');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
for (const id of ['site-header', 'afc-form', 'in-direction', 'in-unit', 'in-temp', 'in-time', 'temp-label',
  'range-help', 'run', 'reset', 'status', 'error', 'verdict', 'summary', 'warning', 'rows']) {
  assert.ok(markupIds.has(id), 'element exists: ' + id);
}
assert.equal([...html.matchAll(/<h1\b/g)].length, 1, 'one page heading');
assert.ok(/<label for="in-direction">Direction<\/label>/.test(html), 'the direction select has a visible label');
assert.ok(/<label for="in-unit">Temperature unit<\/label>/.test(html), 'the unit select has a visible label');
assert.ok(/<label for="in-temp" id="temp-label">Oven temperature<\/label>/.test(html), 'the temperature field has a visible label');
assert.ok(/<label for="in-time">Cooking time \(min\)<\/label>/.test(html), 'the time field has a visible label');
assert.ok(/<option value="oven-to-airfryer" selected>Oven to air fryer<\/option>/.test(html), 'the default direction is selected');
assert.ok(/<option value="F" selected>Fahrenheit \(&deg;F\)<\/option>/.test(html), 'the default unit is selected');
assert.ok(/id="in-temp" value="400"/.test(html), 'default temperature matches the core');
assert.ok(/id="in-time" value="25"/.test(html), 'default time matches the core');
assert.ok(/<form id="afc-form" novalidate>/.test(html), 'the controls sit in a form');
assert.ok(/<button id="run" class="primary" type="submit">Convert<\/button>/.test(html), 'a submit button converts');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main/.test(html), 'main landmark');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/setAttribute\(["']aria-invalid["']/.test(html), 'invalid input is marked');
assert.ok(/addEventListener\(["']submit["']/.test(html), 'the form submit is handled');
assert.ok(/addEventListener\(["']input["']/.test(html), 'edits clear the error state');
assert.ok(/addEventListener\(["']change["']/.test(html), 'the direction and unit switches rerun the conversion');
assert.ok(!/innerHTML/.test(html), 'no markup is assembled from values');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/class="back"|&larr;/.test(html), 'the shell owns the back link');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(/data-label/.test(html), 'the stacked mobile table uses data labels');
