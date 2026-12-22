/* Cargo hold ventilation planner: core contract, published dew-point
   anchors, an independent model over seeded configs, validation messages,
   catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'cargo-hold-ventilation-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* chvp-core:start */';
const endMarker = '/* chvp-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = CargoHoldVentCore;', sandbox);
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
  rule: 'dew', holdTemp: 20, holdRh: 70, outsideTemp: 17, outsideRh: 80, cargoTemp: 20, seaTemp: 18
});
assert.deepEqual(plain(C.RULES), { dew: 'Dew point rule', three: 'Three-degree rule' });
assert.equal(C.MAGNUS_A, 17.625);
assert.equal(C.MAGNUS_B, 243.04);
assert.equal(C.MAGNUS_C, 6.1094);
assert.equal(C.fmt2(0.84), '0.84');
assert.equal(C.fmt2(3), '3');
assert.equal(C.fmt2(14.36), '14.36');
assert.equal(C.fmt2(-13.24), '-13.24');
assert.equal(C.fmt2(2.625), '2.63', 'half-away rounding');
assert.equal(C.fmt2(-2.625), '-2.63', 'negative half-away rounding');
assert.equal(C.fmt2(0), '0');
assert.equal(C.fmt2(-0), '0');
assert.equal(C.fmt2(100), '100');

// ---- Published dew-point anchors.
// Britannia's ventilation guide works 20 C at 70 % RH to 14.36 C and 17 C at
// 80 % RH to 13.52 C; those are the default readings of the page.
const def = run({});
assert.equal(def.big, 'Ventilate');
assert.equal(def.sub, 'Dew point rule: outside air dew point 13.52 \u00b0C is 0.84 \u00b0C below the hold air dew point 14.36 \u00b0C, so ventilate. The three-degree rule also says ventilate.');
assert.equal(def.note, 'Follow the ventilation rule named in the charterparty and log the readings every watch. Sea water temperature is a guide to steelwork temperature, not a measured hull temperature.');
assert.equal(def.warning, null);
assert.deepEqual(plain(def.rows), [
  ['Hold air dew point', '14.36 \u00b0C', 'from 20 \u00b0C at 70 % RH'],
  ['Outside air dew point', '13.52 \u00b0C', 'from 17 \u00b0C at 80 % RH'],
  ['Dew point margin', '0.84 \u00b0C', 'outside air is 0.84 \u00b0C drier than the hold air'],
  ['Three-degree margin', '3 \u00b0C', 'outside air is 3 \u00b0C below the cargo, at least 3 \u00b0C'],
  ['Structure margin', '3.64 \u00b0C', 'sea water is 3.64 \u00b0C above the hold dew point']
]);
assert.deepEqual(plain(def.result), {
  rule: 'dew', holdTemp: 20, holdRh: 70, outsideTemp: 17, outsideRh: 80, cargoTemp: 20, seaTemp: 18,
  holdDewPoint: 14.36, outsideDewPoint: 13.52, dewPointMargin: 0.84, threeDegreeMargin: 3,
  structureMargin: 3.64, dewPointVentilate: true, threeDegreeVentilate: true, ventilate: true,
  agree: true, shipSweatRisk: false
});
assert.equal(C.fmt2(C.dewPoint(20, 70)), '14.36', 'hold dew point at 20 C and 70 % RH');
assert.equal(C.fmt2(C.dewPoint(17, 80)), '13.52', 'outside dew point at 17 C and 80 % RH');

// Standard psychrometric values from the same Magnus form.
assert.equal(C.fmt2(C.dewPoint(25, 90)), '23.24');
assert.equal(C.fmt2(C.dewPoint(30, 50)), '18.45');
assert.equal(C.fmt2(C.dewPoint(5, 70)), '-0.02');
assert.equal(C.fmt2(C.dewPoint(0, 80)), '-3.04');
for (const t of [-40, -10, 0, 17, 20, 50]) {
  assert.ok(Math.abs(C.dewPoint(t, 100) - t) < 1e-9, 'saturated air has dew point equal to air temperature at ' + t);
  const below = C.dewPoint(t, 50);
  assert.ok(below < t, 'unsaturated air has a dew point below air temperature at ' + t);
  assert.ok(C.dewPoint(t, 70) > below, 'dew point rises with relative humidity at ' + t);
}
assert.ok(C.dewPoint(21, 70) > C.dewPoint(20, 70), 'dew point rises with temperature at fixed humidity');

// ---- Rule verdicts and margins.
const three = run({ rule: 'three' });
assert.equal(three.big, 'Ventilate');
assert.equal(three.sub, 'Three-degree rule: outside air 17 \u00b0C is 3 \u00b0C below the 20 \u00b0C cargo, at least 3 \u00b0C cooler, so ventilate. The dew point rule also says ventilate.');
assert.equal(three.result.ventilate, true);

const sweat = run({ holdTemp: 25, holdRh: 90, outsideTemp: 24, outsideRh: 90, cargoTemp: 25, seaTemp: 10 });
assert.equal(sweat.big, 'Ventilate');
assert.equal(sweat.result.dewPointVentilate, true);
assert.equal(sweat.result.threeDegreeVentilate, false);
assert.equal(sweat.result.agree, false);
assert.equal(sweat.result.shipSweatRisk, true);
assert.equal(sweat.warning, 'Hold air dew point 23.24 \u00b0C is above the sea water temperature 10 \u00b0C, so hold structure can fall below it: ship sweat risk.');
assert.equal(sweat.sub.includes('The three-degree rule says do not ventilate; follow the rule named in the charterparty.'), true);
const sweatThree = run({ rule: 'three', holdTemp: 25, holdRh: 90, outsideTemp: 24, outsideRh: 90, cargoTemp: 25, seaTemp: 10 });
assert.equal(sweatThree.big, 'Do not ventilate');
assert.equal(sweatThree.sub.includes('The dew point rule says ventilate; follow the rule named in the charterparty.'), true);

const closed = run({ holdTemp: 12, holdRh: 80, outsideTemp: 22, outsideRh: 85, cargoTemp: 13, seaTemp: 10 });
assert.equal(closed.big, 'Do not ventilate');
assert.equal(closed.result.dewPointMargin, -10.7);
assert.equal(closed.result.threeDegreeMargin, -9);
assert.equal(closed.rows[2][1], '-10.7 \u00b0C');
assert.equal(closed.rows[3][1], '-9 \u00b0C');

// Equal dew points do not ventilate; exactly 3 C does; 2.99 C does not.
const equal = run({ holdTemp: 20, holdRh: 70, outsideTemp: 20, outsideRh: 70 });
assert.equal(equal.big, 'Do not ventilate');
assert.equal(equal.result.dewPointMargin, 0);
assert.equal(equal.rows[2][2], 'no drying margin');
const justThree = run({ rule: 'three', cargoTemp: 20, outsideTemp: 17 });
assert.equal(justThree.result.threeDegreeMargin, 3);
assert.equal(justThree.result.threeDegreeVentilate, true);
const underThree = run({ rule: 'three', cargoTemp: 20, outsideTemp: 17.01 });
assert.equal(underThree.result.threeDegreeMargin, 2.99);
assert.equal(underThree.result.threeDegreeVentilate, false);
assert.equal(underThree.big, 'Do not ventilate');

// Structure margin at zero and just below.
const seaEqual = run({ seaTemp: 14.36 });
assert.equal(seaEqual.result.structureMargin, 0);
assert.equal(seaEqual.result.shipSweatRisk, false);
assert.equal(seaEqual.warning, null);
const seaBelow = run({ seaTemp: 14.35 });
assert.equal(seaBelow.result.structureMargin, -0.01);
assert.equal(seaBelow.result.shipSweatRisk, true);
assert.match(seaBelow.warning, /ship sweat risk\.$/);
assert.equal(run({ holdTemp: 50, holdRh: 100, outsideTemp: 50, outsideRh: 100, cargoTemp: 50, seaTemp: 45 }).warning,
  'Hold air dew point 50 \u00b0C is above the sea water temperature 45 \u00b0C, so hold structure can fall below it: ship sweat risk.');
assert.equal(run({ holdTemp: 45, holdRh: 100, outsideTemp: 45, outsideRh: 100, cargoTemp: 45, seaTemp: 45 }).warning, null);

// Range edges, trimming and numeric strings.
const cold = run({ holdTemp: -40, holdRh: 100, outsideTemp: 50, outsideRh: 100, cargoTemp: -40, seaTemp: -2 });
assert.equal(cold.result.holdDewPoint, -40);
assert.equal(cold.result.outsideDewPoint, 50);
assert.equal(cold.result.dewPointMargin, -90);
assert.equal(cold.result.threeDegreeMargin, -90);
assert.equal(cold.result.structureMargin, 38);
assert.equal(cold.big, 'Do not ventilate');
const dry = run({ holdTemp: 20, holdRh: 1 });
assert.equal(dry.result.holdDewPoint, -37.99);
assert.equal(dry.result.dewPointMargin, -51.51);
assert.equal(dry.big, 'Do not ventilate');
assert.equal(dry.result.threeDegreeVentilate, true);
const trimmed = run({ rule: ' THREE ', holdTemp: '20', holdRh: '70', outsideTemp: '17', outsideRh: '80', cargoTemp: '20', seaTemp: '18' });
assert.equal(trimmed.big, three.big);
assert.equal(trimmed.sub, three.sub);
assert.equal(trimmed.rows[0][1], '14.36 \u00b0C');

// ---- An independent model over a seeded sweep.
function mRound2(value) {
  const scaled = value * 100;
  const r = Math.floor(scaled + (scaled >= 0 ? 1e-9 : -1e-9) + 0.5) / 100;
  return Object.is(r, -0) ? 0 : r;
}
function mFmt(value) {
  const rounded = mRound2(value);
  let out = (Object.is(rounded, -0) ? 0 : rounded).toFixed(2);
  if (out.includes('.')) out = out.replace(/0+$/, '').replace(/\.$/, '');
  return out === '-0' ? '0' : out;
}
const DEG = '\u00b0C';
function mDew(t, rh) {
  const g = Math.log(rh / 100) + 17.625 * t / (243.04 + t);
  return 243.04 * g / (17.625 - g);
}
function model(cfg) {
  const c = { rule: 'dew', holdTemp: 20, holdRh: 70, outsideTemp: 17, outsideRh: 80, cargoTemp: 20, seaTemp: 18 };
  Object.assign(c, cfg);
  const rule = String(c.rule).trim().toLowerCase();
  const holdTemp = Number(c.holdTemp), holdRh = Number(c.holdRh);
  const outsideTemp = Number(c.outsideTemp), outsideRh = Number(c.outsideRh);
  const cargoTemp = Number(c.cargoTemp), seaTemp = Number(c.seaTemp);
  const holdDew = mRound2(mDew(holdTemp, holdRh));
  const outDew = mRound2(mDew(outsideTemp, outsideRh));
  const dewMargin = mRound2(holdDew - outDew);
  const dewVent = dewMargin > 0;
  const threeMargin = mRound2(cargoTemp - outsideTemp);
  const threeVent = threeMargin >= 3;
  const struct = mRound2(seaTemp - holdDew);
  const sweat = struct < 0;
  const vent = rule === 'dew' ? dewVent : threeVent;
  const agree = dewVent === threeVent;
  let primary;
  if (rule === 'dew') {
    if (dewMargin > 0) primary = 'Dew point rule: outside air dew point ' + mFmt(outDew) + ' ' + DEG + ' is ' + mFmt(dewMargin) + ' ' + DEG + ' below the hold air dew point ' + mFmt(holdDew) + ' ' + DEG + ', so ventilate.';
    else if (dewMargin < 0) primary = 'Dew point rule: outside air dew point ' + mFmt(outDew) + ' ' + DEG + ' is ' + mFmt(-dewMargin) + ' ' + DEG + ' above the hold air dew point ' + mFmt(holdDew) + ' ' + DEG + ', so do not ventilate.';
    else primary = 'Dew point rule: outside and hold air dew points are both ' + mFmt(holdDew) + ' ' + DEG + ', so do not ventilate.';
  } else if (threeMargin >= 0) {
    primary = 'Three-degree rule: outside air ' + mFmt(outsideTemp) + ' ' + DEG + ' is ' + mFmt(threeMargin) + ' ' + DEG + ' below the ' + mFmt(cargoTemp) + ' ' + DEG + ' cargo, ' + (threeVent ? 'at least 3 ' + DEG + ' cooler' : 'less than 3 ' + DEG + ' cooler') + ', so ' + (threeVent ? 'ventilate.' : 'do not ventilate.');
  } else {
    primary = 'Three-degree rule: outside air ' + mFmt(outsideTemp) + ' ' + DEG + ' is ' + mFmt(-threeMargin) + ' ' + DEG + ' above the ' + mFmt(cargoTemp) + ' ' + DEG + ' cargo, so do not ventilate.';
  }
  const otherLabel = rule === 'dew' ? 'three-degree rule' : 'dew point rule';
  const otherVent = rule === 'dew' ? threeVent : dewVent;
  const other = agree
    ? 'The ' + otherLabel + ' also says ' + (vent ? 'ventilate' : 'do not ventilate') + '.'
    : 'The ' + otherLabel + ' says ' + (otherVent ? 'ventilate' : 'do not ventilate') + '; follow the rule named in the charterparty.';
  const sub = primary + ' ' + other;
  let warning = null;
  if (sweat) warning = 'Hold air dew point ' + mFmt(holdDew) + ' ' + DEG + ' is above the sea water temperature ' + mFmt(seaTemp) + ' ' + DEG + ', so hold structure can fall below it: ship sweat risk.';
  let dr;
  if (dewMargin > 0) dr = 'outside air is ' + mFmt(dewMargin) + ' ' + DEG + ' drier than the hold air';
  else if (dewMargin < 0) dr = 'outside air is ' + mFmt(-dewMargin) + ' ' + DEG + ' wetter than the hold air';
  else dr = 'no drying margin';
  let tr;
  if (threeMargin >= 3) tr = 'outside air is ' + mFmt(threeMargin) + ' ' + DEG + ' below the cargo, at least 3 ' + DEG;
  else if (threeMargin >= 0) tr = 'outside air is ' + mFmt(threeMargin) + ' ' + DEG + ' below the cargo, less than 3 ' + DEG;
  else tr = 'outside air is ' + mFmt(-threeMargin) + ' ' + DEG + ' above the cargo';
  const sr = struct >= 0
    ? 'sea water is ' + mFmt(struct) + ' ' + DEG + ' above the hold dew point'
    : 'sea water is ' + mFmt(-struct) + ' ' + DEG + ' below the hold dew point';
  const rows = [
    ['Hold air dew point', mFmt(holdDew) + ' ' + DEG, 'from ' + mFmt(holdTemp) + ' ' + DEG + ' at ' + mFmt(holdRh) + ' % RH'],
    ['Outside air dew point', mFmt(outDew) + ' ' + DEG, 'from ' + mFmt(outsideTemp) + ' ' + DEG + ' at ' + mFmt(outsideRh) + ' % RH'],
    ['Dew point margin', mFmt(dewMargin) + ' ' + DEG, dr],
    ['Three-degree margin', mFmt(threeMargin) + ' ' + DEG, tr],
    ['Structure margin', mFmt(struct) + ' ' + DEG, sr]
  ];
  return {
    big: vent ? 'Ventilate' : 'Do not ventilate', sub, warning, rows,
    result: {
      rule, holdTemp, holdRh, outsideTemp, outsideRh, cargoTemp, seaTemp,
      holdDewPoint: holdDew, outsideDewPoint: outDew, dewPointMargin: dewMargin,
      threeDegreeMargin: threeMargin, structureMargin: struct,
      dewPointVentilate: dewVent, threeDegreeVentilate: threeVent,
      ventilate: vent, agree, shipSweatRisk: sweat
    }
  };
}

let seed = 0x5eed1234;
function rnd() {
  seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
  return seed / 4294967296;
}
const one = (v) => {
  const r = Math.round(v * 10) / 10;
  return Object.is(r, -0) ? 0 : r;
};
let sweep = 0;
while (sweep < 300) {
  const cfg = {
    rule: rnd() < 0.5 ? 'dew' : 'three',
    holdTemp: one(-40 + rnd() * 90),
    holdRh: one(1 + rnd() * 99),
    outsideTemp: one(-40 + rnd() * 90),
    outsideRh: one(1 + rnd() * 99),
    cargoTemp: one(-40 + rnd() * 90),
    seaTemp: one(-2 + rnd() * 47)
  };
  const got = run(cfg);
  const want = model(cfg);
  assert.equal(got.big, want.big, 'big for ' + JSON.stringify(cfg));
  assert.equal(got.sub, want.sub, 'sub for ' + JSON.stringify(cfg));
  assert.equal(got.note, 'Follow the ventilation rule named in the charterparty and log the readings every watch. Sea water temperature is a guide to steelwork temperature, not a measured hull temperature.');
  assert.equal(got.warning, want.warning, 'warning for ' + JSON.stringify(cfg));
  assert.deepEqual(plain(got.rows), want.rows, 'rows for ' + JSON.stringify(cfg));
  assert.deepEqual(plain(got.result), want.result, 'result for ' + JSON.stringify(cfg));
  sweep += 1;
}
assert.equal(sweep, 300, '300 seeded configs');

// ---- Validation and the messages an operator sees.
const refusals = [
  [{ rule: 'wet' }, 'rule', 'Rule must be dew or three; got "wet".'],
  [{ rule: '' }, 'rule', 'Rule must be dew or three; got "".'],
  [{ rule: 1 }, 'rule', 'Rule must be dew or three; got "1".'],
  [{ holdTemp: '' }, 'holdTemp', 'Hold air temperature is empty; enter a number.'],
  [{ holdTemp: '   ' }, 'holdTemp', 'Hold air temperature is empty; enter a number.'],
  [{ holdTemp: 'x' }, 'holdTemp', 'Hold air temperature must be a number; "x" is not.'],
  [{ holdTemp: '20,5' }, 'holdTemp', 'Hold air temperature must be a number; "20,5" is not.'],
  [{ holdTemp: 51 }, 'holdTemp', 'Hold air temperature must be between -40 and 50 \u00b0C.'],
  [{ holdTemp: -41 }, 'holdTemp', 'Hold air temperature must be between -40 and 50 \u00b0C.'],
  [{ holdRh: 0 }, 'holdRh', 'Hold relative humidity must be between 1 and 100 %.'],
  [{ holdRh: 101 }, 'holdRh', 'Hold relative humidity must be between 1 and 100 %.'],
  [{ outsideTemp: '' }, 'outsideTemp', 'Outside air temperature is empty; enter a number.'],
  [{ outsideTemp: 60 }, 'outsideTemp', 'Outside air temperature must be between -40 and 50 \u00b0C.'],
  [{ outsideRh: 0 }, 'outsideRh', 'Outside relative humidity must be between 1 and 100 %.'],
  [{ outsideRh: 'x' }, 'outsideRh', 'Outside relative humidity must be a number; "x" is not.'],
  [{ cargoTemp: 'warm' }, 'cargoTemp', 'Cargo temperature must be a number; "warm" is not.'],
  [{ cargoTemp: -50 }, 'cargoTemp', 'Cargo temperature must be between -40 and 50 \u00b0C.'],
  [{ seaTemp: '' }, 'seaTemp', 'Sea water temperature is empty; enter a number.'],
  [{ seaTemp: -3 }, 'seaTemp', 'Sea water temperature must be between -2 and 45 \u00b0C.'],
  [{ seaTemp: 46 }, 'seaTemp', 'Sea water temperature must be between -2 and 45 \u00b0C.']
];
for (const [input, field, message] of refusals) {
  assert.equal(failure(input), message, 'message for ' + JSON.stringify(input));
  assert.equal(fieldOf(input), field, 'field for ' + JSON.stringify(input));
}
for (const [key, label] of [['holdTemp', 'Hold air temperature'], ['holdRh', 'Hold relative humidity'],
  ['outsideTemp', 'Outside air temperature'], ['outsideRh', 'Outside relative humidity'],
  ['cargoTemp', 'Cargo temperature'], ['seaTemp', 'Sea water temperature']]) {
  assert.equal(failure({ [key]: Infinity }), label + ' must be a finite number.', key + ' infinity');
  assert.equal(failure({ [key]: Number.NaN }), label + ' must be a finite number.', key + ' NaN');
}
assert.equal(run({ holdTemp: '20', holdRh: '70' }).big, def.big, 'numeric strings are accepted');
assert.equal(run({ rule: ' DEW ' }).sub, def.sub, 'rule case and whitespace are ignored');

// ---- The catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(record.name, 'Cargo Hold Ventilation Planner');
assert.equal(record.category, 'Oil, Gas & Marine Engineering');
assert.equal(record.subcategory, 'Planning');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.method.length > 900, 'method paragraph describes the model');
assert.match(record.method, /17\.625/);
assert.match(record.method, /243\.04/);
assert.match(record.method, /6\.1094/);
assert.match(record.method, /14\.36/);
assert.match(record.method, /13\.52/);
assert.match(record.method, /0\.84/);
assert.match(record.method, /three-degree/i);
assert.match(record.method, /1 to 100 %/);
assert.match(record.method, /no storage, uploads or network/);
assert.match(record.guidance, /charterparty/);
assert.equal(record.sources.length, 3);
for (const source of record.sources) {
  assert.ok(/^https:\/\//.test(source.url), 'source URL is https');
  assert.ok(source.title.length > 80, 'source title is specific');
}
assert.ok(record.sources.some((source) => /Britannia P&I/.test(source.title) && /britanniapandi\.com\/en_gb\/guidance\/loss-prevention-insight-essential-guide-to-understanding-cargo-ventilation/.test(source.url)),
  'the Britannia ventilation guide is cited');
assert.ok(record.sources.some((source) => /Steamship Mutual/.test(source.title) && /steamshipmutual\.com\/publications\/articles\/problem-sweat/.test(source.url)),
  'the Steamship Mutual sweat article is cited');
assert.ok(record.sources.some((source) => /Alduchov and Eskridge/.test(source.title) && /journals\.ametsoc\.org\/view\/journals\/apme\/35\/4\//.test(source.url)),
  'the Alduchov and Eskridge paper is cited');
assert.equal(record.testCases.length, 38);
assert.equal(record.testCases.filter((test) => test.kind === 'golden').length, 10);
assert.equal(record.testCases.filter((test) => test.kind === 'boundary').length, 10);
assert.equal(record.testCases.filter((test) => test.kind === 'validation').length, 18);
assert.equal(record.testCases.filter((test) => 'expectedError' in test.expected).length, 18);
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are unique');
for (const tag of record.tags) assert.equal(tag, tag.toLowerCase(), 'tags are lowercase');
for (const tag of ['oil-gas-marine-engineering', 'estimation-calculation', 'marine', 'shipping', 'cargo-hold', 'ventilation', 'dew-point']) {
  assert.ok(record.tags.includes(tag), 'tag present: ' + tag);
}
assert.deepEqual(plain(record.aliases), [
  'Cargo Ventilation Calculator',
  'Hold Ventilation Calculator',
  'Cargo Sweat Calculator',
  'Ship Sweat Calculator',
  'Dew Point Ventilation Calculator',
  'Three Degree Rule Calculator',
  'Three-Degree Rule Calculator',
  'Cargo Hold Dew Point Calculator',
  'Ventilation Rule Calculator'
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
assert.equal(catalog.tools.length, 3156, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2894, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Oil, Gas & Marine Engineering').length, 80, 'Oil, Gas & Marine Engineering count');

// ---- Replay every catalog case.
const KEYS = ['big', 'sub', 'note', 'warning', 'rows', 'result'];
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
assert.ok(requestedIds.length >= 16, 'the page looks up its controls and result panels');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
for (const id of ['site-header', 'chvp-form', 'in-rule', 'in-hold-temp', 'in-hold-rh', 'in-out-temp',
  'in-out-rh', 'in-cargo-temp', 'in-sea-temp', 'run', 'reset', 'status', 'error', 'verdict', 'summary',
  'note', 'warning', 'rows']) {
  assert.ok(markupIds.has(id), 'element exists: ' + id);
}
assert.equal([...html.matchAll(/<h1\b/g)].length, 1, 'one page heading');
assert.ok(/<label for="in-rule">Governing ventilation rule<\/label>/.test(html), 'the rule select has a visible label');
assert.ok(/<label for="in-hold-temp">Hold air temperature \(&deg;C\)<\/label>/.test(html), 'the hold temperature field has a visible label');
assert.ok(/<label for="in-hold-rh">Hold relative humidity \(%\)<\/label>/.test(html), 'the hold humidity field has a visible label');
assert.ok(/<label for="in-out-temp">Outside air temperature \(&deg;C\)<\/label>/.test(html), 'the outside temperature field has a visible label');
assert.ok(/<label for="in-out-rh">Outside relative humidity \(%\)<\/label>/.test(html), 'the outside humidity field has a visible label');
assert.ok(/<label for="in-cargo-temp">Cargo temperature at loading \(&deg;C\)<\/label>/.test(html), 'the cargo temperature field has a visible label');
assert.ok(/<label for="in-sea-temp">Sea water temperature \(&deg;C\)<\/label>/.test(html), 'the sea temperature field has a visible label');
assert.ok(/<option value="dew" selected>Dew point rule<\/option>/.test(html), 'the default rule is selected');
assert.ok(/id="in-hold-temp" value="20"/.test(html), 'default hold temperature matches the core');
assert.ok(/id="in-hold-rh" value="70"/.test(html), 'default hold humidity matches the core');
assert.ok(/id="in-out-temp" value="17"/.test(html), 'default outside temperature matches the core');
assert.ok(/id="in-out-rh" value="80"/.test(html), 'default outside humidity matches the core');
assert.ok(/id="in-cargo-temp" value="20"/.test(html), 'default cargo temperature matches the core');
assert.ok(/id="in-sea-temp" value="18"/.test(html), 'default sea temperature matches the core');
assert.ok(/<form id="chvp-form" novalidate>/.test(html), 'the controls sit in a form');
assert.ok(/<button id="run" class="primary" type="submit">Calculate<\/button>/.test(html), 'a submit button calculates');
assert.ok(/<button id="reset" class="ghost" type="button">Defaults<\/button>/.test(html), 'a reset button restores defaults');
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
assert.ok(/addEventListener\(["']change["']/.test(html), 'the rule switch reruns the calculation');
assert.ok(/\.forEach\(function\(el\)/.test(html), 'every reading field clears the error state');
assert.ok(!/innerHTML/.test(html), 'no markup is assembled from values');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/class="back"|&larr;/.test(html), 'the shell owns the back link');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(/data-label/.test(html), 'the stacked mobile table uses data labels');
assert.ok(/Britannia's ventilation guide/.test(html) && /Alduchov and Eskridge/.test(html), 'the page explains the method and worked example');
assert.ok(/charterparty/.test(html), 'the page states that the charterparty rule governs');
