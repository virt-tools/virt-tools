/* Slug test conductivity: Hvorslev's basic time lag, solved for k from two readings, from T0 or
   a predicted recovery, a seeded sweep against an SI shape-factor oracle, and the catalog replay. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'slug-test-conductivity-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* slug-test-core:start */';
const endMarker = '/* slug-test-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn SlugTest;\n})', { filename: 'slug-test-core.js' })();
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

// ---- Independent oracle. The page evaluates the closed slender form in the entered unit; this
// one works in metres through Hvorslev's shape factor, k = A / (F T0) with A = pi rc^2 and
// F = 2 pi L / ln(L / R), and checks the closed form against it.
const LEN_PER_M = { mm: 0.001, cm: 0.01, m: 1, ft: 0.3048 };
const K_PER_MS = { ms: 1, cms: 100, mday: 86400, fday: 86400 / 0.3048 };

const oracle = (input) => {
  const toM = LEN_PER_M[input.lengthUnit];
  const rc = Number(input.casing) * toM;
  const rw = Number(input.bore) * toM;
  const len = Number(input.screen) * toM;
  const aspect = len / rw;
  const F = (2 * Math.PI * len) / Math.log(aspect);
  const A = Math.PI * rc * rc;
  const mode = input.mode;
  let h0 = null;
  let h1 = null;
  let elapsed = null;
  let kInput = null;
  let kUnit = null;
  let t0;
  if (mode === 'fit') {
    h0 = Number(input.h0);
    h1 = Number(input.h1);
    elapsed = Number(input.elapsed);
    t0 = elapsed / Math.log(h0 / h1);
  } else if (mode === 'lag') {
    t0 = Number(input.t0);
  } else {
    kUnit = input.kUnit;
    kInput = Number(input.k);
    t0 = A / (F * (kInput / K_PER_MS[kUnit]));
    h0 = Number(input.h0);
    elapsed = Number(input.elapsed);
  }
  const kMs = A / (F * t0);
  const closed = ((rc * rc) * Math.log(aspect)) / (2 * len * t0);
  assert.ok(Math.abs(kMs - closed) <= Math.abs(kMs) * 1e-9, 'shape factor and closed form agree');
  let head = null;
  let ratio = null;
  if (h0 !== null && elapsed !== null) {
    head = h0 * Math.exp(-elapsed / t0);
    ratio = head / h0;
  } else if (h1 !== null) {
    ratio = h1 / h0;
  }
  return {
    mode,
    lengthUnit: input.lengthUnit,
    casingRadius: Number(input.casing),
    boreholeRadius: Number(input.bore),
    screenLength: Number(input.screen),
    aspectRatio: aspect,
    shapeFactor: F,
    t0,
    t0Min: t0 / 60,
    kMs,
    kMDay: kMs * 86400,
    kCmS: kMs * 100,
    kFtDay: (kMs * 86400) / 0.3048,
    headRatio: ratio,
    recovery: ratio === null ? null : (1 - ratio) * 100,
    timeTo90: t0 * Math.LN10,
    headAtTime: head,
    h0: mode === 'lag' ? null : Number(input.h0),
    h1: mode === 'fit' ? Number(input.h1) : null,
    elapsed: mode === 'lag' ? null : Number(input.elapsed),
    kInput: mode === 'predict' ? kInput : null,
    kUnit,
    caution: aspect < 8 ? 'stout' : 'slender'
  };
};

const close = (got, want, label, tolerance) => {
  if (typeof want === 'number') {
    const scale = Math.max(Math.abs(want), 1e-30);
    assert.ok(Math.abs(got - want) <= scale * (tolerance || 2e-5), label + ': ' + got + ' vs ' + want);
  } else {
    assert.deepStrictEqual(got, want, label);
  }
};

const base = {
  mode: 'fit', lengthUnit: 'm', casing: '0.05', bore: '0.1', screen: '3',
  h0: '0.8', h1: '0.2943', elapsed: '120', t0: '134', k: '4.7e-6', kUnit: 'ms'
};
const run = (over) => C.compute({ ...base, ...over });

// ---- Published anchors, checked before the sweep.
const oneLag = run({ h0: '1', h1: String(Math.exp(-1)), elapsed: '90' });
assert.ok(Math.abs(oneLag.t0 - 90) < 1e-3, 'a reading one time lag after the slug returns T0 as the elapsed time');
assert.ok(Math.abs(oneLag.recovery - 63.2121) < 1e-3, 'one time lag leaves 37% of the head, so 63.2% has recovered');
assert.ok(Math.abs(oneLag.timeTo90 - 90 * Math.LN10) < 1e-2, '90% recovery takes ln(10) time lags');
const published = run({ casing: '0.025', screen: '1.5' });
assert.ok(Math.abs(published.kMs - 4.70153e-6) < 1e-11, 'rc 25 mm, R 100 mm, L 1.5 m, 63% in 120 s gives 4.70e-6 m/s');
assert.ok(Math.abs(published.kMDay - 0.406212) < 1e-6, 'which is the published 0.406 m/day');
const closedForm = (0.025 * 0.025 * Math.log(1.5 / 0.1)) / (2 * 1.5 * published.t0);
assert.ok(Math.abs(published.kMs - closedForm) < closedForm * 1e-4, 'the EPA form k = rc^2 ln(L/R) / (2 L T0)');
assert.equal(run({}).headAtTime, 0.2943, 'the fitted model reproduces the head that was entered');
assert.equal(run({}).caution, 'slender', 'a screen of 30 radii is slender');
assert.equal(run({ screen: '0.5' }).caution, 'stout', 'a screen of 5 radii is flagged');
assert.equal(run({ screen: '0.64', bore: '0.08' }).caution, 'slender', 'exactly eight radii is still slender');
const perDay = run({ mode: 'lag', t0: '120' });
assert.equal(perDay.kMs, 1.18097e-5, 'T0 120 s in the default geometry is 1.18e-5 m/s');
assert.ok(Math.abs(perDay.kMDay - perDay.kMs * 86400) < perDay.kMDay * 2e-5, 'm/day is the m/s value times 86400');
assert.ok(Math.abs(perDay.kCmS - perDay.kMs * 100) < perDay.kCmS * 2e-5, 'cm/s is the m/s value times 100');
assert.ok(Math.abs(perDay.kFtDay - (perDay.kMDay / 0.3048)) < perDay.kFtDay * 2e-5, 'ft/day divides the m/day value by 0.3048');
assert.ok(Math.abs(run({ mode: 'lag', t0: '240' }).kMs - perDay.kMs / 2) < perDay.kMs * 1e-5, 'k is inverse in T0');
const smallBore = run({ mode: 'lag', t0: '120', casing: '0.02' });
const wideBore = run({ mode: 'lag', t0: '120', casing: '0.04' });
assert.ok(Math.abs(wideBore.kMs - 4 * smallBore.kMs) < smallBore.kMs * 2e-4, 'k is square in the casing radius at a fixed screen');

// The same physical well in four units is one conductivity.
const metric = { casing: '0.05', bore: '0.1', screen: '3', h0: '0.8', h1: '0.2943' };
const sameWell = [
  { lengthUnit: 'm', ...metric },
  { lengthUnit: 'cm', casing: '5', bore: '10', screen: '300', h0: '80', h1: '29.43' },
  { lengthUnit: 'mm', casing: '50', bore: '100', screen: '3000', h0: '800', h1: '294.3' },
  { lengthUnit: 'ft', casing: '0.164042', bore: '0.328084', screen: '9.84252', h0: '2.62467', h1: '0.965551' }
];
const reference = run(sameWell[0]).kMs;
for (const variant of sameWell.slice(1)) {
  const got = run(variant).kMs;
  assert.ok(Math.abs(got - reference) <= reference * 2e-4, 'one well in ' + variant.lengthUnit + ' gives the same k: ' + got + ' vs ' + reference);
}

// Predicting from a fitted k returns the reading it came from.
const fitted = run({ mode: 'fit', casing: '0.04', bore: '0.08', screen: '1.2', h0: '0.6', h1: '0.22', elapsed: '75' });
const predicted = run({ mode: 'predict', casing: '0.04', bore: '0.08', screen: '1.2', h0: '0.6', elapsed: '75', k: String(fitted.kMs), kUnit: 'ms' });
assert.ok(Math.abs(predicted.headAtTime - 0.22) < 1e-4, 'the prediction inverts the fit');
assert.ok(Math.abs(predicted.recovery - fitted.recovery) < 1e-3, 'and reports the same recovery');

// ---- 300 seeded batches against the SI oracle.
let seed = 0x2f9a31c7;
const random = () => {
  seed ^= seed << 13; seed >>>= 0;
  seed ^= seed >>> 17;
  seed ^= seed << 5; seed >>>= 0;
  return seed / 4294967296;
};
const pick = (list) => list[Math.floor(random() * list.length)];
const UNITS = ['m', 'cm', 'mm', 'ft'];
const KUNITS = ['ms', 'cms', 'mday', 'fday'];
const FIELDS = ['mode', 'lengthUnit', 'casingRadius', 'boreholeRadius', 'screenLength', 'aspectRatio',
  'shapeFactor', 't0', 't0Min', 'kMs', 'kMDay', 'kCmS', 'kFtDay', 'headRatio', 'recovery', 'timeTo90',
  'headAtTime', 'h0', 'h1', 'elapsed', 'kInput', 'kUnit', 'caution'];
let batches = 0;
for (let n = 0; n < 300; n += 1) {
  const unit = pick(UNITS);
  const toM = LEN_PER_M[unit];
  const rcM = 0.01 + random() * 0.29;
  const rwM = rcM * (1.2 + random() * 2.0);
  const lenM = rwM * (8 + random() * 40);
  const h0M = 0.1 + random() * 1.9;
  const lagS = 10 + random() * 900;
  const elapsedS = 5 + random() * 4 * lagS;
  const kMsGiven = Math.pow(10, -8 + random() * 4);
  const mode = pick(['fit', 'lag', 'predict']);
  const round = (metres) => String(Number((metres / toM).toPrecision(12)));
  const input = {
    mode,
    lengthUnit: unit,
    casing: round(rcM),
    bore: round(rwM),
    screen: round(lenM),
    h0: round(h0M),
    h1: round(h0M * Math.exp(-elapsedS / lagS)),
    elapsed: String(Number(elapsedS.toPrecision(12))),
    t0: String(Number(lagS.toPrecision(12))),
    k: String(Number((kMsGiven * K_PER_MS[pick(KUNITS)]).toPrecision(12))),
    kUnit: 'ms'
  };
  input.kUnit = pick(KUNITS);
  input.k = String(Number((kMsGiven * K_PER_MS[input.kUnit]).toPrecision(12)));
  const got = C.compute(input);
  const want = oracle(input);
  for (const field of FIELDS) close(got[field], want[field], 'batch ' + n + ' ' + field + ' ' + JSON.stringify(input), 5e-5);
  // The defining identities hold whatever the geometry.
  assert.ok(Math.abs((got.kMs * 86400) - got.kMDay) <= Math.abs(got.kMDay) * 2e-5, 'batch ' + n + ': m/day');
  assert.ok(Math.abs(got.timeTo90 - got.t0 * Math.LN10) <= got.timeTo90 * 2e-5, 'batch ' + n + ': 90% recovery');
  assert.ok(got.kMs > 0 && got.t0 > 0, 'batch ' + n + ': a physical result stays positive');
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
  // The stored goldens are the page's rounded output; the arithmetic behind them is the oracle's.
  const want = oracle(testCase.input);
  for (const field of ['kMs', 't0', 'kMDay', 'kFtDay', 'shapeFactor', 'headAtTime']) {
    if (want[field] === null) continue;
    close(result[field], want[field], testCase.name + ' oracle ' + field, 5e-5);
  }
}
assert.ok(cases >= 30, 'the catalog carries at least thirty cases');

// ---- Refusals the page must keep.
for (const [input, pattern] of [
  [{ ...base, mode: 'recovery' }, /Choose a mode/],
  [{ ...base, lengthUnit: 'in' }, /Choose a length unit/],
  [{ ...base, casing: '0' }, /Enter the casing radius as a number above zero/],
  [{ ...base, casing: '10.5' }, /no more than 10 m/],
  [{ ...base, casing: '0.1', bore: '0.05' }, /must be larger than the casing radius/],
  [{ ...base, bore: '21' }, /no more than 20 m/],
  [{ ...base, screen: '600' }, /screened length must be no more than 500 m/],
  [{ ...base, h0: '0' }, /Enter the initial head change as a number above zero/],
  [{ ...base, h0: '120' }, /no more than 100 m/],
  [{ ...base, h1: '0.8' }, /must be smaller than the initial change/],
  [{ ...base, h1: '0.9' }, /must be smaller than the initial change/],
  [{ ...base, elapsed: '0' }, /elapsed time in seconds as a number above zero/],
  [{ ...base, elapsed: '2000000' }, /no more than 1,000,000 seconds/],
  [{ ...base, mode: 'lag', t0: '' }, /Enter the basic time lag in seconds as a number above zero/],
  [{ ...base, mode: 'lag', t0: '1e8' }, /no more than 10,000,000 seconds/],
  [{ ...base, mode: 'predict', k: '2' }, /between 1e-12 and 1/],
  [{ ...base, mode: 'predict', k: '-1' }, /Enter the hydraulic conductivity as a number above zero/],
  [{ ...base, mode: 'predict', kUnit: 'gpd' }, /Choose a conductivity unit/]
]) {
  assert.throws(() => C.compute(input), pattern, JSON.stringify(input));
}
// Fields a mode does not use are not validated.
assert.ok(C.compute({ ...base, mode: 'lag', t0: '60', h0: '', h1: 'abc', elapsed: '-' }).kMs > 0);
assert.ok(C.compute({ ...base, mode: 'fit', k: 'nonsense', kUnit: 'zz' }).kMs > 0);

// ---- Page contract: shared assets, labelled controls, modes in step, no network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 20, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
for (const id of ['mode', 'length-unit', 'casing', 'bore', 'screen', 'h0', 'h1', 'elapsed', 't0', 'k', 'k-unit']) {
  assert.ok(html.includes('<label for="' + id + '"'), 'control is labelled: ' + id);
  assert.ok(html.includes('aria-describedby="' + id + '-hint"'), 'control has a hint: ' + id);
}
const defaults = C.DEFAULTS;
const modeValue = html.match(/<option value="([a-z]+)" selected>/);
assert.ok(modeValue, 'the default mode is the selected option');
assert.equal(modeValue[1], defaults.mode, 'the default mode matches the core');
for (const [attribute, key] of [
  ['<input type="text" inputmode="decimal" id="casing"', 'casing'],
  ['<input type="text" inputmode="decimal" id="bore"', 'bore'],
  ['<input type="text" inputmode="decimal" id="screen"', 'screen'],
  ['<input type="text" inputmode="decimal" id="h0"', 'h0'],
  ['<input type="text" inputmode="decimal" id="h1"', 'h1'],
  ['<input type="text" inputmode="decimal" id="elapsed"', 'elapsed'],
  ['<input type="text" inputmode="decimal" id="t0"', 't0'],
  ['<input type="text" inputmode="decimal" id="k"', 'k']
]) {
  const match = html.match(new RegExp(attribute.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ' value="([^"]*)"'));
  assert.ok(match, 'control carries a default: ' + attribute);
  assert.equal(match[1], defaults[key], 'markup default matches the core: ' + key);
}
assert.ok(/\[hidden\]\{display:none!important\}/.test(html), 'the mode panels hide against the grid rules');
assert.ok(/h1Wrap\.hidden = mode !== "fit"/.test(html), 'the reading fields only show when fitting');
assert.ok(/t0Wrap\.hidden = mode !== "lag"/.test(html), 'the time lag field only shows in its mode');
assert.ok(/kWrap\.hidden = mode !== "predict"/.test(html), 'the conductivity field only shows when predicting');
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
assert.ok(/homogeneous, isotropic/.test(html), 'the method names the aquifer it assumes');
assert.ok(/skin/.test(html) && /pumping-test/.test(html), 'the page says what it is not');
assert.ok(/gravel pack/.test(html), 'the intake radius excludes the gravel pack');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import|<link[^>]+href="(?!\/assets\/style.css)/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(!/\son[a-z]+="/i.test(html), 'no inline event handlers');
assert.equal(record.sources.length, 3, 'the record cites the three fetched references');
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url) && source.title.length > 40),
  'every source carries a specific title and an https URL');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.category, 'Civil & Geotechnical Engineering');

console.log('slug test: ' + batches + ' seeded batches against the shape-factor oracle, the 37% time-lag '
  + 'definition, the published 4.70e-6 m/s case, the unit equivalences, the fit/predict inversion, '
  + replayed + ' catalog fields across ' + cases + ' cases replayed; page contract passes');
