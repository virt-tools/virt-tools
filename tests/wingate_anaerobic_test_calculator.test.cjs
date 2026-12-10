/* Regression checks for the Wingate anaerobic test page: an independently
   written power model, catalog replay, physical invariants, and the page's
   offline contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'wingate-anaerobic-test-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* wingate-core:start */');
const end = html.indexOf('/* wingate-core:end */');
assert.ok(start > -1 && end > start, 'wingate core markers missing');
const core = html.slice(start, end + '/* wingate-core:end */'.length);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = WingateCore;', sandbox);
const C = sandbox.module.exports;

const G = 9.80665;
const DIST = 6;
const INT = 5;
const LB = 0.45359237;
const close = (actual, expected, tolerance, label) => assert.ok(
  Math.abs(actual - expected) <= tolerance,
  `${label}: ${actual} vs ${expected} (tolerance ${tolerance})`
);

/* Independent reference written from the protocol: force = load mass x g,
   work per revolution = force x 6 m, interval power = revolutions x work / 5 s. */
function reference(mass, unit, pct, bins) {
  const kg = unit === 'imperial' ? mass * LB : mass;
  const load = kg * pct / 100;
  const workRev = load * G * DIST;
  const powers = bins.map((revs) => (revs * workRev) / INT);
  const totalRevs = bins.reduce((sum, revs) => sum + revs, 0);
  const peak = Math.max.apply(null, powers);
  const low = Math.min.apply(null, powers);
  const totalWork = totalRevs * workRev;
  return {
    massKg: kg,
    loadKg: load,
    workPerRevJ: workRev,
    powers,
    totalRevs,
    totalWorkJ: totalWork,
    peakW: peak,
    meanW: totalWork / 30,
    minW: low,
    fatiguePct: ((peak - low) / peak) * 100,
    peakRel: peak / kg,
    meanRel: (totalWork / 30) / kg
  };
}

function analyze(mass, unit, pct, bins) {
  return C.analyze({
    units: unit,
    mass: String(mass),
    loadPct: String(pct),
    bins: bins.map(String)
  });
}

assert.equal(C.G, 9.80665);
assert.equal(C.METRES_PER_REV, 6);
assert.equal(C.INTERVAL_SECONDS, 5);
assert.equal(C.INTERVALS, 6);
assert.equal(C.DURATION, 30);
assert.equal(C.KG_PER_LB, LB);
assert.equal(C.LOAD_PCT_MIN, 2);
assert.equal(C.LOAD_PCT_MAX, 15);
assert.equal(C.REV_MAX, 60);
assert.equal(C.MASS_LIMITS.metric.min, 30);
assert.equal(C.MASS_LIMITS.metric.max, 250);
assert.equal(C.MASS_LIMITS.imperial.min, 66);
assert.equal(C.MASS_LIMITS.imperial.max, 551);
assert.deepEqual(Array.from(C.LABELS),
  ['0-5 s', '5-10 s', '10-15 s', '15-20 s', '20-25 s', '25-30 s']);
assert.equal(C.unitKey('imperial'), 'imperial');
assert.equal(C.unitKey('stone'), 'metric');

// Default 75 kg test at 7.5%: every headline follows the reference.
const defaults = [15, 13, 11, 10, 9, 8];
const base = analyze(75, 'metric', 7.5, defaults);
const ref = reference(75, 'metric', 7.5, defaults);
close(base.massKg, 75, 1e-9, 'default mass');
close(base.loadKg, 5.625, 1e-9, 'default load');
close(base.loadPct, 7.5, 1e-9, 'default load percent');
close(base.workPerRevJ, ref.workPerRevJ, 1e-6, 'default work per revolution');
for (let i = 0; i < 6; i += 1) {
  close(base.binRevs[i], defaults[i], 1e-9, 'default revolutions ' + i);
  close(base.binPowerW[i], ref.powers[i], 5e-3, 'default interval power ' + i);
}
close(base.peakW, ref.peakW, 5e-3, 'default peak');
close(base.meanW, ref.meanW, 5e-3, 'default mean');
close(base.minW, ref.minW, 5e-3, 'default minimum');
close(base.totalWorkJ, ref.totalWorkJ, 5e-2, 'default total work');
close(base.fatiguePct, ref.fatiguePct, 5e-3, 'default fatigue index');
close(base.peakRelativeWkg, ref.peakRel, 1e-5, 'default peak W/kg');
close(base.meanRelativeWkg, ref.meanRel, 1e-5, 'default mean W/kg');

// Imperial input describes the same physical test as its metric equivalent.
const metricTest = analyze(74.84274105, 'metric', 7.5, defaults);
const imperialTest = analyze(165, 'imperial', 7.5, defaults);
close(imperialTest.massKg, metricTest.massKg, 1e-6, 'pound mass agrees');
close(imperialTest.peakW, metricTest.peakW, 1e-2, 'peak agrees across units');
close(imperialTest.meanW, metricTest.meanW, 1e-2, 'mean agrees across units');
close(imperialTest.loadKg, metricTest.loadKg, 1e-6, 'load agrees across units');

// Power is linear in revolutions and the load: doubling the revolutions doubles
// every interval power, and doubling the load percent doubles the power at a
// fixed body mass.
for (const [mass, pct, bins] of [
  [50, 5, [10, 8, 6, 5, 4, 3]],
  [95, 10, [22, 19, 16, 14, 12, 10]],
  [140, 7.5, [12, 12, 12, 12, 12, 12]]
]) {
  const one = analyze(mass, 'metric', pct, bins);
  const doubled = analyze(mass, 'metric', pct, bins.map((r) => r * 2));
  close(doubled.peakW, one.peakW * 2, 5e-3, 'peak scales with revolutions');
  close(doubled.meanW, one.meanW * 2, 5e-3, 'mean scales with revolutions');
  if (pct * 2 <= C.LOAD_PCT_MAX) {
    const heavier = analyze(mass, 'metric', pct * 2, bins);
    close(heavier.peakW, one.peakW * 2, 5e-3, 'peak scales with load');
    close(heavier.fatiguePct, one.fatiguePct, 5e-3, 'fatigue index is load-independent');
  }
}

// The six interval powers average to the mean power: sum(bins) / 6 = mean,
// because mean is the total work over six 5 s intervals.
for (const [mass, pct, bins] of [
  [60, 7.5, [18, 15, 12, 10, 8, 6]],
  [80, 9.8, [14, 13, 12, 11, 10, 9]],
  [120, 3, [9, 9, 8, 8, 7, 7]]
]) {
  const r = analyze(mass, 'metric', pct, bins);
  const average = r.binPowerW.reduce((a, b) => a + b, 0) / 6;
  close(average, r.meanW, 3e-3, 'interval powers average to the mean');
  assert.equal(r.peakW, Math.max.apply(null, r.binPowerW), 'peak is the best interval');
  assert.equal(r.minW, Math.min.apply(null, r.binPowerW), 'minimum is the worst interval');
  const total = r.binRevs.reduce((a, b) => a + b, 0);
  assert.equal(r.totalRevs, total, 'total revolutions are the sum of the intervals');
}

// Flat pacing has no fatigue; a zero interval gives a fatigue index of 100.
const flat = analyze(80, 'metric', 7.5, [12, 12, 12, 12, 12, 12]);
close(flat.fatiguePct, 0, 1e-9, 'flat pacing has no fatigue');
close(flat.peakW, flat.meanW, 1e-6, 'flat peak equals mean');
close(flat.minW, flat.meanW, 1e-6, 'flat minimum equals mean');
const tail = analyze(70, 'metric', 7.5, [18, 14, 10, 6, 3, 0]);
close(tail.fatiguePct, 100, 1e-6, 'a zero interval is a 100% fatigue index');
close(tail.minW, 0, 1e-9, 'a zero interval has no power');

// Sweep: every in-range case returns the reference values or is refused only
// for a reason the reference can predict.
let swept = 0;
for (let mass = 30; mass <= 250; mass += 10) {
  for (let pct = 2; pct <= 15; pct += 1) {
    const bins = [mass % 20, (mass + 3) % 15, (mass + 5) % 12, 7, 5, 3];
    if (bins.every((b) => b === 0)) continue;
    const r = analyze(mass, 'metric', pct, bins);
    const expected = reference(mass, 'metric', pct, bins);
    close(r.peakW, expected.peakW, 5e-3, `sweep peak at ${mass} kg ${pct}%`);
    close(r.meanW, expected.meanW, 5e-3, `sweep mean at ${mass} kg ${pct}%`);
    close(r.fatiguePct, expected.fatiguePct, 5e-3, `sweep fatigue at ${mass} kg ${pct}%`);
    close(r.peakRelativeWkg * mass, r.peakW, 5e-3, 'sweep relative power');
    swept += 1;
  }
}
assert.ok(swept >= 300, 'the sweep covered the range');

// Formatting helpers.
assert.equal(C.fmtPower(992.923), '993 W');
assert.equal(C.fmtRelative(13.23897), '13.24 W/kg');
assert.equal(C.fmtWork(base), '21.84 kJ');
assert.equal(C.fmtFatigue(base), '46.7 %');
assert.equal(C.fmtLoad(base), '5.63 kg');
assert.equal(C.fmtMass(base), '75.0 kg \u00b7 165.3 lb');

// Catalog replay: every case must reproduce its expected value or message.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const matches = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(matches.length, 1, 'slug appears exactly once');
const record = matches[0];
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
assert.equal(record.name, 'Wingate Anaerobic Test Calculator');
assert.equal(record.category, 'Health');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.added, '2026-12-10T11:00:00Z');
assert.equal(record.testCases.length, 21, 'catalog case count');
assert.ok(record.method.length > 900, 'method documents the model');
assert.equal(record.sources.length, 4, 'sources are listed');
assert.equal(record.sources.filter((source) => source.url).length, 3, 'three sources carry a URL');
for (const alias of record.aliases) {
  const clash = catalog.tools.filter((tool) => tool.slug !== slug)
    .some((tool) => tool.name === alias || (tool.aliases || []).includes(alias));
  assert.equal(clash, false, 'alias is unique: ' + alias);
}
for (const tag of record.tags) {
  assert.equal(typeof tag, 'string');
  assert.ok(tag.length > 0);
}

const NUMERIC_KEYS = ['massKg', 'loadPct', 'loadKg', 'workPerRevJ', 'totalRevs', 'totalWorkJ',
  'peakW', 'meanW', 'minW', 'fatiguePct', 'peakRelativeWkg', 'meanRelativeWkg'];
let goldens = 0;
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    try {
      C.analyze(testCase.input);
      assert.fail(testCase.name + ': expected a refusal');
    } catch (error) {
      assert.equal(error.message, testCase.expected.error, testCase.name);
    }
    continue;
  }
  goldens += 1;
  const result = C.analyze(testCase.input);
  for (const key of NUMERIC_KEYS) {
    close(result[key], testCase.expected[key], 5e-3, testCase.name + ' ' + key);
  }
  assert.deepEqual(Array.from(result.binRevs), testCase.expected.binRevs, testCase.name + ' revolutions');
  for (let i = 0; i < 6; i += 1) {
    close(result.binPowerW[i], testCase.expected.binPowerW[i], 5e-3, testCase.name + ' interval ' + i);
  }
  // And the independent reference agrees with the expected goldens.
  const units = testCase.input.units;
  const mass = Number(String(testCase.input.mass).replace(',', '.'));
  const pct = Number(String(testCase.input.loadPct).replace(',', '.'));
  const bins = testCase.input.bins.map(Number);
  const expected = reference(mass, units, pct, bins);
  close(result.peakW, expected.peakW, 5e-3, testCase.name + ' reference peak');
  close(result.meanW, expected.meanW, 5e-3, testCase.name + ' reference mean');
  close(result.fatiguePct, expected.fatiguePct, 5e-3, testCase.name + ' reference fatigue');
}
assert.equal(goldens, 10, 'golden case count');

// Page contract: shared chrome, labelled controls, default state, 44 px
// targets, no storage and no network.
assert.match(html, /<div id="site-header"><\/div>/);
assert.match(html, /<script src="\/assets\/app\.js"><\/script>/);
assert.match(html, /<link rel="stylesheet" href="\/assets\/style\.css">/);
assert.equal((html.match(/id="wingate-form"/g) || []).length, 1);
assert.ok(html.includes('aria-live="polite"'));
assert.ok(html.includes('role="alert"'));
for (const id of ['units', 'mass', 'loadPct', 'b0', 'b1', 'b2', 'b3', 'b4', 'b5', 'err', 'out', 'reset', 'mass-hint']) {
  assert.ok(html.includes('id="' + id + '"'), 'element present: ' + id);
}
assert.match(html, /id="mass"[^>]*value="75"/);
assert.match(html, /id="loadPct"[^>]*value="7\.5"/);
assert.match(html, /id="b0"[^>]*value="15"/);
assert.match(html, /<option value="metric" selected>/);
assert.match(html, /\.actions button\{[^}]*min-height:44px/);
assert.match(html, /\.field input,\.field select\{min-height:44px\}/);
assert.match(html, /<button type="submit">/);
const lookups = Array.from(html.matchAll(/getElementById\("([a-z0-9-]+)"\)/g)).map((m) => m[1]);
assert.ok(lookups.length >= 10, 'script looks up its controls');
for (const id of new Set(lookups)) {
  assert.ok(new RegExp('id="' + id + '"').test(html), 'getElementById target exists: ' + id);
}
assert.ok(!/localStorage|sessionStorage|indexedDB|document\.cookie/.test(html), 'page stores nothing');
assert.ok(!/fetch\(|XMLHttpRequest|navigator\.sendBeacon/.test(html), 'page makes no network request');
