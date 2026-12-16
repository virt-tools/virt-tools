/* Pump NPSH available and margin: the suction head equation, the margin rule, a seeded sweep
   against an SI oracle built from the unit definitions, and the catalog replay. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'pump-npsh-available-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* pump-npsh-core:start */';
const endMarker = '/* pump-npsh-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn PumpNpsh;\n})', { filename: 'pump-npsh-core.js' })();
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

// ---- Independent oracle. The page carries its own rounded factors; this one derives every
// conversion from the definitions of the pound, the inch, the foot and the standard atmosphere,
// works in pascals, kilograms per cubic metre and metres, and rounds like the page only at the end.
const M_PER_FT = 0.3048;
const N_PER_LBF = 4.4482216152605;
const M2_PER_IN2 = 0.00064516;
const PA_PER_PSI = N_PER_LBF / M2_PER_IN2;
const KG_PER_LB = 0.45359237;
const M3_PER_FT3 = 0.028316846592;
const KG_M3_PER_LB_FT3 = KG_PER_LB / M3_PER_FT3;
const ATM_PA = 101325;
const G0 = 9.80665;
const THIN_M = 0.5;

const round6 = (value) => {
  const out = Number(value.toPrecision(6));
  return out === 0 ? 0 : out;
};

const oracle = (input) => {
  const metric = input.units === 'metric';
  const length = metric ? 1 : M_PER_FT;
  const pressure = metric ? 1000 : PA_PER_PSI;
  const densityFactor = metric ? 1 : KG_M3_PER_LB_FT3;
  const density = Number(input.density) * densityFactor;
  const vapourPa = Number(input.vapour) * pressure;
  let surfacePa = Number(input.surface) * pressure + (input.basis === 'gauge' ? ATM_PA : 0);
  const staticM = Number(input.staticHead) * length;
  const frictionM = Number(input.friction) * length;
  const npshRm = input.npshr === '' ? null : Number(input.npshr) * length;
  const head = (surfacePa - vapourPa) / (density * G0);
  const npsh = head + staticM - frictionM;
  const margin = npshRm === null ? null : npsh - npshRm;
  const ratio = npshRm === null ? null : npsh / npshRm;
  let status;
  if (!(npsh > 0)) status = 'flashing';
  else if (margin === null) status = 'unrated';
  else if (margin <= 0) status = 'short';
  else if (margin < THIN_M) status = 'thin';
  else status = 'ok';
  return {
    units: input.units,
    basis: input.basis,
    density: round6(Number(input.density)),
    vapour: round6(Number(input.vapour)),
    surface: round6(Number(input.surface)),
    staticHead: round6(Number(input.staticHead)),
    friction: round6(Number(input.friction)),
    npshr: input.npshr === '' ? null : round6(Number(input.npshr)),
    surfaceAbs: round6(surfacePa / pressure),
    npshM: round6(npsh),
    npshFt: round6(npsh / M_PER_FT),
    pressureHeadM: round6(head),
    pressureHeadFt: round6(head / M_PER_FT),
    staticM: round6(staticM),
    staticFt: round6(staticM / M_PER_FT),
    frictionM: round6(frictionM),
    frictionFt: round6(frictionM / M_PER_FT),
    maxLiftM: round6(head - frictionM),
    maxLiftFt: round6((head - frictionM) / M_PER_FT),
    npshRM: npshRm === null ? null : round6(npshRm),
    npshRFt: npshRm === null ? null : round6(npshRm / M_PER_FT),
    marginM: margin === null ? null : round6(margin),
    marginFt: margin === null ? null : round6(margin / M_PER_FT),
    ratio: ratio === null ? null : round6(ratio),
    status,
    warnings: vapourPa >= surfacePa ? ['vapourOverSurface'] : []
  };
};

const close = (got, want, label) => {
  if (want === null) {
    assert.equal(got, null, label);
    return;
  }
  if (typeof want === 'number') {
    const scale = Math.max(Math.abs(want), 1e-9);
    assert.ok(Math.abs(got - want) <= scale * 2e-5, label + ': ' + got + ' vs ' + want);
    return;
  }
  if (Array.isArray(want)) {
    assert.deepStrictEqual(Array.from(got), want, label);
    return;
  }
  assert.equal(got, want, label);
};

const base = {
  units: 'metric', density: '998.2', vapour: '2.34', surface: '101.325',
  basis: 'absolute', staticHead: '2', friction: '1.2', npshr: '4'
};
const run = (over) => C.compute({ ...base, ...over });

// ---- Published anchors, checked before the sweep.
// Water at 20 C under a standard atmosphere: (101.325 - 2.34) kPa over 998.2 kg/m3 and g is 10.1 m.
const water = run({ staticHead: '0', friction: '0', npshr: '' });
assert.ok(Math.abs(water.pressureHeadM - 10.11) < 0.02,
  'water at 20 C supports 10.1 m of suction head, not ' + water.pressureHeadM);
assert.ok(Math.abs(water.maxLiftM - 10.11) < 0.02, 'the theoretical lift equals the pressure head when the loss is zero');
// The 0.5 m margin convention: at the boundary the duty is still adequate, below it thin.
assert.equal(run({ staticHead: '-4.42' }).status, 'thin', 'a margin under 0.5 m is thin');
assert.equal(run({ staticHead: '-4.4115' }).status, 'ok', 'a margin over 0.5 m is adequate');
assert.equal(run({ staticHead: '-5.2' }).status, 'short', 'a negative margin is short');
assert.equal(run({ staticHead: '-9.5' }).status, 'flashing', 'a lift that takes NPSHa below zero is flashing');
assert.equal(run({ npshr: '' }).status, 'unrated', 'no NPSHr means no verdict');
assert.equal(run({ npshr: '' }).marginM, null);
assert.equal(run({ npshr: '' }).ratio, null);
// A gauge reading and the equivalent absolute reading are the same duty.
assert.ok(Math.abs(run({ basis: 'gauge', surface: '0' }).surfaceAbs - 101.325) < 1e-9, 'a gauge zero is one atmosphere');
assert.equal(run({ basis: 'gauge', surface: '0' }).npshM, run({}).npshM, 'gauge and absolute agree at one atmosphere');
assert.equal(run({ basis: 'gauge', surface: '200' }).surfaceAbs, 301.325, 'a gauge reading adds 101.325 kPa');
// Density scales the pressure head directly, so the head halves when the density doubles.
const light = run({ density: '499.1', npshr: '' });
const heavy = run({ density: '998.2', npshr: '' });
assert.ok(Math.abs(light.pressureHeadM / heavy.pressureHeadM - 2) < 1e-5, 'the pressure head is inversely proportional to density');
// Water at 100 C: 101.4 kPa of vapour pressure is above the atmosphere, so the head is negative.
const boiling = run({ vapour: '101.4', staticHead: '0', friction: '0' });
assert.ok(boiling.pressureHeadM < 0, 'a vapour pressure above the surface pressure gives a negative head');
assert.deepStrictEqual(Array.from(boiling.warnings), ['vapourOverSurface'], 'and it is flagged');
assert.equal(boiling.status, 'flashing');
// The same duty in both unit systems reports the same head.
const metricDuty = run({});
const usDuty = run({
  units: 'us', density: '62.32', vapour: '0.339', surface: '14.696',
  staticHead: '6.562', friction: '3.937', npshr: '13.12'
});
assert.ok(Math.abs(metricDuty.npshM - usDuty.npshM) < 2e-3, 'the unit systems describe one physical duty');
assert.ok(Math.abs(usDuty.npshFt - usDuty.npshM / M_PER_FT) < 1e-3, 'feet and metres are the same head');
// The feet column is a unit conversion, never a copy of the metre figure.
assert.ok(Math.abs(metricDuty.npshFt - metricDuty.npshM * 3.2808398950131235) < 1e-3,
  'the feet row is the metre head converted, not repeated: ' + metricDuty.npshFt);
assert.ok(Math.abs(water.maxLiftFt - water.maxLiftM * 3.2808398950131235) < 1e-3, 'the lift row converts too');

// ---- 300 seeded batches against the SI oracle.
let seed = 0x9e3779b9;
const random = () => {
  seed ^= seed << 13; seed >>>= 0;
  seed ^= seed >>> 17;
  seed ^= seed << 5; seed >>>= 0;
  return seed / 4294967296;
};
const pick = (list) => list[Math.floor(random() * list.length)];
const roundTo = (value, places) => String(Math.round(value * 10 ** places) / 10 ** places);
const FIELDS = ['units', 'basis', 'density', 'vapour', 'surface', 'staticHead', 'friction', 'npshr',
  'surfaceAbs', 'npshM', 'npshFt', 'pressureHeadM', 'pressureHeadFt', 'staticM', 'staticFt',
  'frictionM', 'frictionFt', 'maxLiftM', 'maxLiftFt', 'npshRM', 'npshRFt', 'marginM', 'marginFt',
  'ratio', 'status', 'warnings'];
let batches = 0;
for (let n = 0; n < 300; n += 1) {
  const units = pick(['metric', 'us']);
  const metric = units === 'metric';
  const input = {
    units,
    density: metric ? roundTo(320 + random() * 1650, 2) : roundTo(20 + random() * 103, 2),
    vapour: metric ? roundTo(random() * 9000, 3) : roundTo(random() * 1300, 3),
    surface: metric ? roundTo(20 + random() * 480, 3) : roundTo(2.9 + random() * 69, 3),
    basis: pick(['absolute', 'gauge']),
    staticHead: metric ? roundTo(-60 + random() * 120, 3) : roundTo(-197 + random() * 394, 3),
    friction: metric ? roundTo(random() * 20, 3) : roundTo(random() * 66, 3),
    npshr: n % 7 === 0 ? '' : (metric ? roundTo(0.4 + random() * 30, 3) : roundTo(1.3 + random() * 98, 3))
  };
  const got = C.compute(input);
  const want = oracle(input);
  for (const field of FIELDS) close(got[field], want[field], 'batch ' + n + ' ' + field + ' ' + JSON.stringify(input));
  // The definition holds whatever the units: NPSHa is the pressure head plus the level less the loss.
  assert.ok(Math.abs(got.pressureHeadM + got.staticM - got.frictionM - got.npshM) < Math.max(Math.abs(got.npshM), 1) * 4e-5,
    'batch ' + n + ': NPSHa = head + z - hf');
  assert.ok(Math.abs(got.maxLiftM - (got.pressureHeadM - got.frictionM)) < Math.max(Math.abs(got.maxLiftM), 1) * 4e-5,
    'batch ' + n + ': the zero-NPSH lift is the head less the loss');
  if (got.npshr !== null) {
    assert.ok(Math.abs(got.npshM - got.npshRM - got.marginM) < Math.max(Math.abs(got.npshM), 1) * 1e-5,
      'batch ' + n + ': the margin is NPSHa less NPSHr');
    assert.ok(Math.abs(got.npshM / got.npshRM - got.ratio) < Math.max(Math.abs(got.ratio), 1) * 1e-5,
      'batch ' + n + ': the ratio is NPSHa over NPSHr');
  }
  assert.ok(Number.isFinite(got.npshM) && Number.isFinite(got.npshFt), 'batch ' + n + ': the head is finite');
  batches += 1;
}

// ---- Catalog replay: every field of every case, including the refusals.
let cases = 0;
let replayed = 0;
for (const testCase of record.testCases) {
  cases += 1;
  if (testCase.kind === 'validation') {
    assert.throws(() => C.compute(testCase.input), (error) => error.message === testCase.expectedError,
      testCase.name);
    replayed += 1;
    continue;
  }
  const result = C.compute(testCase.input);
  for (const [field, expected] of Object.entries(testCase.expected)) {
    assert.deepStrictEqual(result[field], expected, testCase.name + ' ' + field);
    replayed += 1;
  }
}
assert.ok(cases >= 40, 'the catalog carries at least forty cases');

// ---- Refusals the page must keep.
for (const [input, pattern] of [
  [{ ...base, units: 'imperial' }, /Choose metric or US customary units/],
  [{ ...base, units: '' }, /Choose metric or US customary units/],
  [{ ...base, basis: 'vacuum' }, /Choose the pressure basis/],
  [{ ...base, density: '' }, /Enter the liquid density as a number above zero/],
  [{ ...base, density: '250' }, /between 300 and 2,000 kg/],
  [{ ...base, density: '2100' }, /between 300 and 2,000 kg/],
  [{ ...base, vapour: '-1' }, /Vapour pressure must be between 0 and 10,000 kPa/],
  [{ ...base, vapour: '12000' }, /between 0 and 10,000 kPa/],
  [{ ...base, surface: '' }, /Enter the pressure at the liquid surface as a number/],
  [{ ...base, basis: 'gauge', surface: '-101.325' }, /absolute pressure at the surface must be above zero/],
  [{ ...base, staticHead: 'abc' }, /Enter the static suction head as a number/],
  [{ ...base, staticHead: '1001' }, /within/],
  [{ ...base, friction: '-0.5' }, /Suction friction loss must be between 0 and 1,000 m/],
  [{ ...base, friction: '1200' }, /between 0 and 1,000 m/],
  [{ ...base, npshr: '0' }, /Enter the NPSH required as a number above zero/],
  [{ ...base, npshr: '4m' }, /Enter the NPSH required as a number above zero/],
  [{ ...base, npshr: '1100' }, /no higher than 1,000 m/]
]) {
  assert.throws(() => C.compute(input), pattern, JSON.stringify(input));
}
// A US duty of 62 lb/ft3 is inside the metric range once converted: density is judged in SI.
assert.ok(C.compute({ ...base, units: 'us', density: '62.32', vapour: '0.339', surface: '14.696' }).npshM > 0);
// A blank NPSHr is not an error.
assert.equal(C.compute({ ...base, npshr: '   ' }).npshr, null);

// ---- Page contract: shared assets, labelled controls, units in step, no network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 20, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
for (const id of ['units', 'density', 'vapour', 'surface', 'basis', 'static-head', 'friction', 'npshr']) {
  assert.ok(html.includes('<label for="' + id + '"'), 'control is labelled: ' + id);
  assert.ok(html.includes('aria-describedby="' + id + '-hint"'), 'control has a hint: ' + id);
}
const defaults = C.DEFAULTS.metric;
for (const [id, key] of [['density', 'density'], ['vapour', 'vapour'], ['surface', 'surface'],
  ['static-head', 'staticHead'], ['friction', 'friction'], ['npshr', 'npshr']]) {
  const match = html.match(new RegExp('id="' + id + '" value="([^"]*)"'));
  assert.ok(match, 'control carries a default: ' + id);
  assert.equal(match[1], defaults[key], 'markup default matches the core: ' + id);
}
assert.ok(/<option value="metric" selected>/.test(html), 'metric is the selected unit system');
assert.ok(/<option value="absolute" selected>/.test(html), 'absolute is the selected pressure basis');
assert.ok(/\[hidden\]\{display:none!important\}/.test(html), 'the warning list hides against the panel rules');
assert.ok(/repeat\(2,minmax\(0,1fr\)\)/.test(html), 'the fields sit in two columns at desktop width');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/@media \(max-width:460px\)/.test(html), 'the layout collapses on narrow screens');
assert.ok(/overflow-wrap:anywhere/.test(html), 'long values wrap');
assert.ok(/name="vt:guidance"/.test(html), 'the page carries its own guidance');
assert.ok(/novalidate/.test(html), 'the form validates on its own terms');
assert.ok(/cavitation/.test(html) && /vapour pressure/.test(html), 'the page names the failure it predicts');
assert.ok(/dissolved gas/.test(html) && /suction-specific-speed/.test(html), 'the note names what it does not model');
assert.ok(/NPSHa = \(p/.test(html), 'the note states the equation');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import|<link[^>]+href="(?!\/assets\/style\.css)/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(!/\son[a-z]+="/i.test(html), 'no inline event handlers');
assert.equal(record.sources.length, 3, 'the record cites the three fetched references');
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url) && source.title.length > 40),
  'every source carries a specific title and an https URL');
assert.equal(record.category, 'Oil, Gas & Marine Engineering');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);

console.log('pump NPSH: ' + batches + ' seeded batches against the SI oracle, the 10.1 m water anchor, the '
  + '0.5 m margin boundaries, the flashing and unrated verdicts, the gauge/absolute and metric/US equivalences, '
  + replayed + ' catalog fields across ' + cases + ' cases replayed; page contract passes');
