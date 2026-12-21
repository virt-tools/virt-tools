/* Regression checks for the PMV thermal comfort calculator core. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'pmv-thermal-comfort-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools/' + slug + '/index.html'), 'utf8');
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'the catalog carries the tool');

const startMarker = '/* pmvcore:start */';
const endMarker = '/* pmvcore:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'thermal comfort core markers missing');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(html.slice(start, end + endMarker.length) + '\nmodule.exports = ThermalComfortCore;', sandbox);
const C = sandbox.module.exports;

const run = (input) => C.calculate(input);
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};
const halfUp = (value, places) => {
  const factor = Math.pow(10, places);
  const sign = value < 0 ? -1 : 1;
  const rounded = sign * Math.floor(Math.abs(value) * factor + 0.5 + 1e-12) / factor;
  return rounded === 0 ? 0 : rounded;
};
const form = (temp, radiant, speed, rh, met, clo) => ({ temp: String(temp), radiant: String(radiant), speed: String(speed), rh: String(rh), met: String(met), clo: String(clo) });

// ---- Independent reference model: the published ISO 7730 / ASHRAE 55 equations,
// but with a bisection solver for the clothing surface temperature instead of the
// standard program's averaging iteration, so the two solvers are genuinely separate.
const reference = ({ temp, radiant, speed, rh, met, clo }) => {
  const ta = Number(temp), tr = Number(radiant), vel = Number(speed), rhs = Number(rh), mets = Number(met), clos = Number(clo);
  const pa = rhs * 10 * Math.exp(16.6536 - 4030.183 / (ta + 235));
  const icl = 0.155 * clos;
  const M = mets * 58.15;
  const fcl = icl < 0.078 ? 1 + 1.29 * icl : 1.05 + 0.645 * icl;
  const hcf = 12.1 * Math.sqrt(vel);
  const tas = ta + 273, trs = tr + 273;
  // Residual of the clothing heat balance at t_cl, with h_c = max(natural, forced).
  const residual = (tcl) => {
    const hcn = 2.38 * Math.pow(Math.abs(tcl - ta), 0.25);
    const hc = Math.max(hcf, hcn);
    const rhsTerm = 3.96e-8 * fcl * (Math.pow(tcl + 273, 4) - Math.pow(trs, 4)) + fcl * hc * (tcl - ta);
    return 35.7 - 0.028 * M - icl * rhsTerm - tcl;
  };
  // Bracket: clothing surface is between air temperature and skin temperature.
  let lo = Math.min(ta, 35.7 - 0.028 * M) - 10;
  let hi = Math.max(ta, 35.7 - 0.028 * M) + 10;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    const value = residual(mid);
    if (value > 0) lo = mid; else hi = mid;
  }
  const tcl = (lo + hi) / 2;
  const hcn = 2.38 * Math.pow(Math.abs(tcl - ta), 0.25);
  const hc = Math.max(hcf, hcn);
  const hl1 = 3.05 * 0.001 * (5733 - 6.99 * M - pa);
  const hl2 = M > 58.15 ? 0.42 * (M - 58.15) : 0;
  const hl3 = 1.7e-5 * M * (5867 - pa);
  const hl4 = 0.0014 * M * (34 - ta);
  const hl5 = 3.96e-8 * fcl * (Math.pow(tcl + 273, 4) - Math.pow(trs, 4));
  const hl6 = fcl * hc * (tcl - ta);
  const L = M - hl1 - hl2 - hl3 - hl4 - hl5 - hl6;
  const pmv = (0.303 * Math.exp(-0.036 * M) + 0.028) * L;
  const ppd = 100 - 95 * Math.exp(-0.03353 * Math.pow(pmv, 4) - 0.2179 * Math.pow(pmv, 2));
  return { pa, fcl, hc, tcl, load: L, pmv, ppd };
};

// ---- Catalog cases: golden values, boundaries and refusals.
assert.equal(record.testCases.length, 28, 'catalog case count');
const kinds = new Set(record.testCases.map((entry) => entry.kind));
for (const kind of ['golden', 'boundary', 'validation']) assert.ok(kinds.has(kind), 'has ' + kind + ' cases');
let goldenCount = 0;
let boundaryCount = 0;
let validationCount = 0;
for (const testCase of record.testCases) {
  const label = testCase.name;
  if (testCase.kind === 'validation') {
    validationCount++;
    const message = failure(testCase.input);
    assert.ok(message, label + ' is refused');
    assert.ok(message.includes(testCase.expectedError), label + ': got "' + message + '"');
    continue;
  }
  if (testCase.kind === 'golden') goldenCount++; else boundaryCount++;
  const result = run(testCase.input);
  const expected = testCase.expected;
  for (const field of ['pmv', 'ppd', 'sensation', 'comfortable', 'tcl', 'noteCount']) {
    assert.equal(result[field], expected[field], label + ' ' + field);
  }
  const ref = reference(testCase.input);
  // The standard program stops its averaging iteration at 0.00015 in units of 100 K,
  // so an independently solved clothing temperature can differ in the third decimal;
  // the unrounded values are compared within that solver tolerance (a 5,000-case scan
  // of the two solvers peaked at 0.005 PMV, 0.011 K and 0.07 W/m2).
  assert.ok(Math.abs(result.pmvRaw - ref.pmv) <= 6e-3, label + ' pmv matches the independent solver: ' + result.pmvRaw + ' vs ' + ref.pmv);
  assert.ok(Math.abs(result.ppdRaw - ref.ppd) <= 0.3, label + ' ppd matches the independent solver');
  assert.ok(Math.abs(result.tcl - ref.tcl) <= 0.02, label + ' clothing temperature matches the independent solver');
  assert.ok(Math.abs(result.load - ref.load) <= 0.08, label + ' thermal load');
  assert.ok(Math.abs(result.pa - ref.pa) <= 0.5, label + ' vapour pressure');
  assert.ok(Math.abs(result.fcl - ref.fcl) <= 0.011, label + ' clothing area factor');
  assert.ok(Math.abs(result.hc - ref.hc) <= 0.06, label + ' convection coefficient');
  assert.equal(result.comfortable, result.pmvRaw > -0.5 && result.pmvRaw < 0.5, label + ' comfort criterion');
  if (Math.abs(Math.abs(ref.pmv) - 0.5) > 0.01) {
    assert.equal(result.comfortable, ref.pmv > -0.5 && ref.pmv < 0.5, label + ' comfort matches the independent solver');
  }
  assert.equal(result.notes.length, result.noteCount, label + ' notes length');
  assert.equal(result.rows.length, 6, label + ' six derived rows');
}
assert.equal(goldenCount, 10, 'ten golden cases');
assert.equal(boundaryCount, 8, 'eight boundary cases');
assert.equal(validationCount, 10, 'ten validation cases');

// ---- Published anchors: ANSI/ASHRAE 55-2013 Normative Appendix B example table.
// Run, air temperature, RH, radiant temperature, air speed 20 fpm (0.10 m/s),
// met 1.1, clothing 1.0 or 0.5, printed PMV -0.5 or +0.5 and PPD 10 %.
const ashraeRows = [
  [19.6, 86, 19.6, 1.0, -0.5],
  [23.9, 66, 23.9, 1.0, 0.5],
  [25.7, 15, 25.7, 1.0, 0.5],
  [21.2, 20, 21.2, 1.0, -0.5],
  [23.6, 67, 23.6, 0.5, -0.5],
  [26.8, 56, 26.8, 0.5, 0.5],
  [27.9, 13, 27.9, 0.5, 0.5],
  [24.7, 16, 24.7, 0.5, -0.5],
];
for (const [ta, rh, tr, clo, printed] of ashraeRows) {
  const result = run(form(ta, tr, 0.1, rh, 1.1, clo));
  // The appendix prints PMV to one decimal at the 0.5 boundary, so the table itself
  // rounds by up to 0.05; compare the unrounded value at that precision.
  assert.ok(Math.abs(result.pmvRaw - printed) <= 0.05, 'ASHRAE 55 appendix B row ' + ta + ' PMV ' + result.pmvRaw + ' vs ' + printed);
  assert.ok(Math.abs(result.ppdRaw - 10) <= 0.85, 'ASHRAE 55 appendix B row ' + ta + ' PPD ' + result.ppdRaw);
}

// ---- Published anchors: ISO 7730:2005 Annex D example output (Table D.1).
// The printed 0.50 at 23.5 C / 40 % / 0.1 m/s / 1.2 met / 1.0 clo row is the standard's
// own erratum (the equations give 0.36), so that row is left out.
const isoRows = [
  [22.0, 22.0, 60, 0.1, 1.2, 0.5, -0.75],
  [27.0, 27.0, 60, 0.1, 1.2, 0.5, 0.77],
  [27.0, 27.0, 60, 0.3, 1.2, 0.5, 0.44],
  [23.5, 25.5, 60, 0.1, 1.2, 0.5, -0.01],
  [23.5, 25.5, 60, 0.3, 1.2, 0.5, -0.55],
  [19.0, 19.0, 40, 0.1, 1.2, 1.0, -0.60],
  [23.5, 23.5, 40, 0.3, 1.2, 1.0, 0.12],
  [23.0, 21.0, 40, 0.1, 1.2, 1.0, 0.05],
  [23.0, 21.0, 40, 0.3, 1.2, 1.0, -0.16],
  [22.0, 22.0, 60, 0.1, 1.6, 0.5, 0.05],
  [27.0, 27.0, 60, 0.1, 1.6, 0.5, 1.17],
  [27.0, 27.0, 60, 0.3, 1.6, 0.5, 0.95],
];
for (const [ta, tr, rh, speed, met, clo, printed] of isoRows) {
  const r = reference(form(ta, tr, speed, rh, met, clo));
  assert.ok(Math.abs(r.pmv - printed) <= 0.012, 'ISO 7730 Annex D row ' + ta + '/' + tr + '/' + speed + ': ' + r.pmv + ' vs ' + printed);
}
const isoDefault = run(form(22, 22, 0.1, 60, 1.2, 0.5));
assert.equal(isoDefault.pmv, -0.75, 'the first ISO 7730 example row rounds to -0.75');
assert.equal(isoDefault.ppd, 17.0, 'the first ISO 7730 example row has 17 % PPD');
assert.equal(isoDefault.sensation, 'Slightly cool', 'the first ISO 7730 example row is slightly cool');
assert.equal(isoDefault.comfortable, false, 'PMV -0.75 is outside the comfort zone');

// ---- Seeded sweep against the independent solver.
let seed = 20261220;
const next = () => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x80000000;
};
for (let trial = 0; trial < 80; trial++) {
  const ta = 10 + Math.round(next() * 200) / 10;
  const tr = 10 + Math.round(next() * 300) / 10;
  const speed = Math.round(next() * 100) / 100;
  let rh = Math.round(next() * 100);
  const met = 0.8 + Math.round(next() * 320) / 100;
  const clo = Math.round(next() * 200) / 100;
  while (rh * 10 * Math.exp(16.6536 - 4030.183 / (ta + 235)) > 2700) rh -= 5;
  const input = form(ta, tr, speed, rh, met, clo);
  const result = run(input);
  const ref = reference(input);
  assert.ok(Math.abs(result.pmvRaw - ref.pmv) <= 6e-3, 'trial ' + trial + ' pmv ' + result.pmvRaw + ' vs ' + ref.pmv);
  assert.ok(Math.abs(result.ppdRaw - ref.ppd) <= 0.3, 'trial ' + trial + ' ppd');
  assert.ok(Math.abs(result.tcl - ref.tcl) <= 0.02, 'trial ' + trial + ' tcl');
  assert.ok(Math.abs(result.load - ref.load) <= 0.08, 'trial ' + trial + ' load');
  assert.ok(Math.abs(result.hc - Math.max(12.1 * Math.sqrt(speed), 2.38 * Math.pow(Math.abs(result.tcl - ta), 0.25))) <= 0.06, 'trial ' + trial + ' hc');
  assert.equal(result.comfortable, result.pmvRaw > -0.5 && result.pmvRaw < 0.5, 'trial ' + trial + ' comfort');
  const notes = (speed > 0.2 ? 1 : 0) + (result.pmvRaw > 2 || result.pmvRaw < -2 ? 1 : 0) + (met < 1.0 || met > 2.0 || clo > 1.5 ? 1 : 0);
  assert.equal(result.noteCount, notes, 'trial ' + trial + ' notes');
}

// ---- Helpers, rounding and the sensation scale.
assert.equal(C.roundHalfAway(0.125, 2), 0.13, 'half rounds up');
assert.equal(C.roundHalfAway(-0.125, 2), -0.13, 'negative half rounds away from zero');
assert.equal(C.roundHalfAway(-0.0049, 2), 0, 'rounded zero is positive zero');
assert.ok(Object.is(C.roundHalfAway(-0.0049, 2), 0), 'no negative zero escapes the rounding helper');
assert.equal(C.roundHalfAway(2.5, 0), 3, 'half vote rounds up');
assert.equal(C.roundHalfAway(-2.5, 0), -3, 'negative half vote rounds away');
assert.equal(C.sensationWord(0), 'Neutral');
assert.equal(C.sensationWord(0.49), 'Neutral');
assert.equal(C.sensationWord(0.5), 'Slightly warm');
assert.equal(C.sensationWord(-0.5), 'Slightly cool');
assert.equal(C.sensationWord(-1.5), 'Cool');
assert.equal(C.sensationWord(2.5), 'Hot');
assert.equal(C.sensationWord(9), 'Hot');
assert.equal(C.sensationWord(-9), 'Cold');
assert.equal(C.saturationPressure(24), Math.exp(16.6536 - 4030.183 / 259), 'saturation pressure follows the standard expression');
assert.equal(C.PRESSURE_LIMIT, 2700);
assert.equal(C.SPEED_LIMIT, 0.2);
assert.equal(C.MET_W, 58.15);
assert.equal(C.CLO_M2KW, 0.155);
assert.equal(C.LIMITS.temp.min, 10);
assert.equal(C.LIMITS.temp.max, 30);
assert.equal(C.LIMITS.radiant.max, 40);
assert.equal(C.LIMITS.met.min, 0.8);
assert.equal(C.LIMITS.clo.max, 2);
assert.deepEqual({ ...C.DEFAULTS }, { temp: '24', radiant: '24', speed: '0.1', rh: '50', met: '1.2', clo: '0.5' });
assert.equal(C.parseNumber(' 24,5 ', 'x', 'temp'), 24.5, 'a comma decimal is accepted');
assert.equal(C.parseNumber('2e1', 'x', 'temp'), 20, 'exponent notation is accepted');
assert.equal(failure(form('', 24, 0.1, 50, 1.2, 0.5)), 'Enter a number for the air temperature.');
assert.equal(failure(form(24, 24, 0.1, 50, 1.2, 'n/a')), 'Enter a number for the clothing insulation.');
assert.ok(/above the 2,700 Pa limit of the model/.test(failure(form(30, 30, 0.1, 100, 1.2, 0.5))), 'the vapour pressure limit is named');
assert.ok(/4,243 Pa/.test(failure(form(30, 30, 0.1, 100, 1.2, 0.5))), 'the message shows the derived pressure');
const warnSpeed = run(form(24, 24, 0.3, 50, 1.2, 0.5));
assert.equal(warnSpeed.noteCount, 1, 'a speed above 0.20 m/s warns');
assert.ok(/elevated air speed/.test(warnSpeed.notes[0]), 'the speed note names the elevated air speed method');
const warnRange = run(form(30, 30, 0.1, 50, 3.5, 2.0));
assert.equal(warnRange.noteCount, 2, 'PMV outside +/-2 and an out-of-envelope met/clo combination both warn');
assert.ok(/outside the -2 to \+2 band/.test(warnRange.notes[0]), 'the PMV range note');
assert.ok(/outside that envelope/.test(warnRange.notes[1]), 'the ASHRAE envelope note');
const edge = run(form(24, 24, 0.2, 50, 1.0, 1.5));
assert.equal(edge.noteCount, 0, 'the applicability edge itself (0.2 m/s, 1.0 met, 1.5 clo) does not warn');
const justInside = run(form(23.9, 23.9, 0.1, 66, 1.1, 1.0));
assert.equal(justInside.comfortable, true, 'PMV +0.47 is inside the zone');
const justOutside = run(form(25.7, 25.7, 0.1, 15, 1.1, 1.0));
assert.equal(justOutside.comfortable, false, 'PMV +0.52 is outside the zone');
assert.equal(justOutside.sensation, 'Slightly warm', 'PMV +0.52 reads slightly warm');
assert.ok(/outside the ASHRAE 55 comfort zone/.test(justOutside.sub), 'the summary states the verdict');
const defaultCase = run(C.DEFAULTS);
assert.equal(defaultCase.pmv, -0.22, 'the default room is slightly cool');
assert.equal(defaultCase.ppd, 6.0, 'the default room has 6 % PPD');
assert.equal(defaultCase.sensation, 'Neutral', 'the default room reads neutral');
assert.equal(defaultCase.comfortable, true, 'the default room is inside the comfort zone');
assert.equal(defaultCase.rows[0][1], '69.8 W/m²', 'the metabolic rate row');
assert.equal(defaultCase.rows[1][1], '1,492 Pa', 'the vapour pressure row uses a thousands separator');
assert.equal(defaultCase.rows[5][1], '-4.09 W/m²', 'the thermal load row');

// ---- Page contracts.
const ids = ['pmv-form', 'in-temp', 'in-radiant', 'in-speed', 'in-rh', 'in-met', 'in-clo', 'err', 'out',
  'pmv-value', 'pmv-sub', 'rows', 'notes', 'help'];
for (const id of ids) assert.ok(html.includes('id="' + id + '"'), 'element ' + id);
assert.ok(/<form id="pmv-form" novalidate>/.test(html), 'the form is present');
assert.equal((html.match(/<script\b/g) || []).length, 3, 'theme-init, app.js and the tool script');
assert.ok(html.includes('role="alert"'), 'the error box announces itself');
assert.ok(html.includes('id="out" aria-live="polite"'), 'the result panel is a live region');
assert.ok(/<button type="submit">Calculate PMV<\/button>/.test(html), 'submit button');
assert.ok(!/https?:\/\//.test(html.slice(html.indexOf('<body>'))), 'no network references in the body');
assert.ok(!/localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(html), 'no storage or network calls');
assert.ok(!/onclick\s*=/.test(html), 'no inline event handlers');
assert.ok(!/<table\b/.test(html), 'no table needs an overflow wrapper');
assert.ok(/min-height:44px/.test(html), 'controls keep a 44 px target');
assert.ok(/@media\(max-width:760px\)/.test(html) && /@media\(max-width:360px\)/.test(html), 'the grid stacks on narrow screens');
assert.ok(/Math\.exp\(16\.6536 - 4030\.183/.test(html), 'the core uses the standard saturation expression');
assert.ok(/MAX_ITERATIONS = 150/.test(html), 'the iteration cap is the standard program cap');
assert.ok(/EPSILON = 0\.00015/.test(html), 'the stop criterion is the standard program value');
assert.ok(html.includes('ISO 7730:2005 (Annex D)'), 'the page names the standard');
assert.ok(html.includes('ANSI/ASHRAE Standard 55-2013 (Normative Appendix B)'), 'the page names the ASHRAE appendix');
assert.ok(html.includes('not a medical assessment'), 'the page states its limits');
const wiring = html.slice(end + endMarker.length);
assert.ok(!/function calculate|function parseNumber|function saturationPressure/.test(wiring), 'the wiring calls helpers through the core');
assert.ok(/ThermalComfortCore\.calculate\(collect\(\)\)/.test(wiring), 'the wiring computes through the core');
assert.ok(/aria-invalid/.test(wiring), 'the wiring marks the offending field');

// ---- Catalog record.
assert.equal(record.name, 'PMV Thermal Comfort Calculator');
assert.equal(record.category, 'Home Systems');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.ok(record.icon.length >= 1 && !/\s/.test(record.icon), 'the icon is a single glyph');
assert.ok(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(record.added), 'added is UTC');
assert.ok(record.added <= '2026-12-21', 'added is not in the future');
assert.equal(record.sources.length, 3, 'three primary citations');
assert.ok(/ASHRAE Standard 55-2013/.test(record.sources[0].title) && /Appendix B/.test(record.sources[0].title), 'the ASHRAE 55 appendix source');
assert.ok(/ASHRAE-55-2013\.pdf$/.test(record.sources[0].url), 'the ASHRAE 55 citation is the fetched document');
assert.ok(/Addendum d/.test(record.sources[1].title) && /5\.3\.2/.test(record.sources[1].title), 'the addendum carries the applicability limits');
assert.ok(/ISO 7730:2005/.test(record.sources[2].title) && /Equation \(1\)/.test(record.sources[2].title), 'the ISO citation names the equations');
assert.ok(/0\.03353/.test(record.method) && /0\.2179/.test(record.method), 'the method states the PPD coefficients');
assert.ok(/2,700 Pa/.test(record.method), 'the method states the vapour pressure limit');
assert.ok(/half away from zero/.test(record.method), 'the method states the rounding');
assert.ok(/not a medical or safety assessment/.test(record.method), 'the method states its limits');
assert.ok(record.method.length > 1500, 'the method explains the model and its limits');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
for (const tag of record.tags) assert.equal(tag, tag.toLowerCase(), 'tags are lowercase');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
const others = new Set();
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  for (const value of [tool.slug, tool.name.toLowerCase(), ...(tool.aliases || []).map((a) => a.toLowerCase())]) others.add(value);
}
for (const alias of record.aliases) {
  assert.ok(!others.has(alias.toLowerCase()), 'alias does not collide: ' + alias);
}
assert.equal(catalog.tools.length, 3121, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2859, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Home Systems').length, 81, 'Home Systems count');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');

console.log('pmv thermal comfort calculator: ' + record.testCases.length + ' catalog cases, 80 seeded trials, the bisection reference, published anchor tables and page contracts passed');
