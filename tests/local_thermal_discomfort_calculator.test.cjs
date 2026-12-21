/* Regression checks for the local thermal discomfort calculator core. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'local-thermal-discomfort-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools/' + slug + '/index.html'), 'utf8');
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'the catalog carries the tool');

const startMarker = '/* ltdcore:start */';
const endMarker = '/* ltdcore:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'local discomfort core markers missing');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(html.slice(start, end + endMarker.length) + '\nmodule.exports = LocalDiscomfortCore;', sandbox);
const C = sandbox.module.exports;

const run = (input) => C.calculate(input);
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};
const base = (overrides) => Object.assign({}, C.DEFAULTS, overrides || {});

// ---- Independent reference model: the published ISO 7730:2005 clause 6
// equations, written separately from the page core so transcription slips show.
const refPD = (mode, x) => {
  if (mode === 'vertical') return 100 / (1 + Math.exp(5.76 - 0.856 * x));
  if (mode === 'floor') return 100 - 94 * Math.exp(-1.387 + 0.118 * x - 0.0025 * x * x);
  if (mode === 'warm-ceiling') return 100 / (1 + Math.exp(2.84 - 0.174 * x)) - 5.5;
  if (mode === 'cool-wall') return 100 / (1 + Math.exp(6.61 - 0.345 * x));
  if (mode === 'cool-ceiling') return 100 / (1 + Math.exp(9.93 - 0.50 * x));
  return 100 / (1 + Math.exp(3.72 - 0.052 * x)) - 3.5;
};
const refDraught = (ta, v, tu) => {
  const vu = Math.max(v, 0.05);
  const base = (34 - ta) * Math.exp(0.62 * Math.log(vu - 0.05));
  return Math.min(base * (0.37 * vu * tu + 3.14), 100);
};

// ---- Catalog cases: golden values, boundaries and refusals.
assert.equal(record.testCases.length, 41, 'catalog case count');
const kindCounts = record.testCases.reduce((acc, testCase) => {
  acc[testCase.kind] = (acc[testCase.kind] || 0) + 1;
  return acc;
}, {});
assert.equal(kindCounts.golden, 11, 'eleven golden cases');
assert.equal(kindCounts.boundary, 10, 'ten boundary cases');
assert.equal(kindCounts.validation, 20, 'twenty validation cases');
for (const testCase of record.testCases) {
  const label = testCase.name;
  if (testCase.kind === 'validation') {
    const message = failure(testCase.input);
    assert.equal(message, testCase.expectedError, label + ' refusal message');
    continue;
  }
  const result = run(testCase.input);
  const expected = testCase.expected;
  for (const field of ['metric', 'value', 'category', 'ashraeMet', 'noteCount']) {
    assert.equal(result[field], expected[field], label + ' ' + field);
  }
  assert.equal(result.rows.length >= 3, true, label + ' derived rows');
  assert.equal(result.notes.length, result.noteCount, label + ' notes length');
  assert.equal(result.sub, result.isoPhrase + ' · ' + result.sub.split(' · ')[1], label + ' sub joins the class and the ASHRAE verdict');
}

// ---- Published anchors: ISO 7730:2005 clause 6 equations and Annex A limits.
// Vertical, Equation (7): the logistic midpoint is 5.76 / 0.856 °C at PD 50 %.
const midDt = 5.76 / 0.856;
assert.ok(Math.abs(refPD('vertical', midDt) - 50) < 1e-9, 'Equation (7) midpoint');
assert.ok(Math.abs(run(base({ mode: 'vertical', head: '24', ankle: String(24 - midDt) })).rawValue - 50) < 0.01, 'the page returns 50 % PD at the logistic midpoint');
const dt2 = run(base({ mode: 'vertical', head: '24', ankle: '22' }));
assert.ok(dt2.rawValue < 3, '2 °C predicts under the category A PD limit of 3 %');
assert.equal(dt2.category, 'B', '2 °C is outside category A because the difference is not below 2 °C');
const dt3 = run(base({ mode: 'vertical', head: '24', ankle: '21' }));
assert.ok(dt3.rawValue > 3 && dt3.rawValue < 5, '3 °C predicts between 3 % and 5 %');
assert.equal(dt3.ashraeMet, true, '3 °C is at the inclusive ASHRAE 55 limit');
assert.equal(dt3.category, 'C', '3 °C misses category B (strictly below 3 °C)');
const dt4 = run(base({ mode: 'vertical', head: '24', ankle: '20' }));
assert.ok(dt4.rawValue > 5 && dt4.rawValue < 10, '4 °C predicts between 5 % and 10 %');
assert.equal(dt4.category, null, '4 °C misses category C (strictly below 4 °C)');

// Floor, Equation (8): the parabola bottoms out at 23.6 °C and the curve reads
// just over 10 % at both edges of the 19 to 29 °C range.
const fMin = 0.118 / (2 * 0.0025);
assert.ok(Math.abs(fMin - 23.6) < 1e-12, 'Equation (8) vertex');
const floorMin = run(base({ mode: 'floor', floor: String(fMin) }));
assert.ok(Math.abs(floorMin.rawValue - (100 - 94 * Math.exp(-1.387 + 0.118 * fMin - 0.0025 * fMin * fMin))) < 1e-9, 'the page follows Equation (8)');
assert.ok(floorMin.rawValue < 6, 'the floor curve bottoms below 6 %');
assert.equal(floorMin.category, 'AB');
const floor19 = run(base({ mode: 'floor', floor: '19' }));
const floor29 = run(base({ mode: 'floor', floor: '29' }));
assert.ok(floor19.rawValue > 10 && floor19.rawValue < 11, '19 °C predicts just over 10 %');
assert.ok(floor29.rawValue > 12 && floor29.rawValue < 13, '29 °C predicts just over 12 %');
assert.equal(floor19.ashraeMet, true, '19 °C is inside the inclusive ASHRAE range');
assert.equal(floor29.ashraeMet, true, '29 °C is inside the inclusive ASHRAE range');
assert.equal(floor19.category, 'C', 'PD above 10 % drops the edge of the range to category C');
assert.equal(floor19.noteCount, 1, 'the discrepancy is explained');

// Radiant asymmetry, Equations (9) to (12): each ASHRAE/ISO A-B limit lands near 5 %.
const ceil5 = refPD('warm-ceiling', 5);
assert.ok(ceil5 > 5 && ceil5 < 7, 'warm ceiling 5 °C predicts just over 5 %');
const ceil4 = refPD('warm-ceiling', 4);
assert.ok(ceil4 < 5, 'warm ceiling 4 °C predicts under 5 %');
assert.ok(Math.abs(refPD('cool-wall', 10) - 4.07) < 0.05, 'cool wall 10 °C predicts about 4.1 %');
assert.ok(Math.abs(refPD('cool-ceiling', 14) - 5.08) < 0.05, 'cool ceiling 14 °C predicts about 5.1 %');
assert.ok(Math.abs(refPD('warm-wall', 23) - 3.92) < 0.05, 'warm wall 23 °C predicts about 3.9 %');
assert.ok(refPD('warm-wall', 5) < 0, 'warm wall 5 °C returns a negative PD before clamping');
const clamped = run(base({ mode: 'radiant', type: 'warm-wall', asym: '5' }));
assert.equal(clamped.rawValue, 0, 'the negative warm-wall PD is shown as zero');
assert.equal(clamped.value, 0, 'the displayed value is zero');
assert.equal(clamped.noteCount, 1, 'the clamp is explained');
assert.equal(clamped.category, 'AB');
const radiant4 = run(base({ mode: 'radiant', asym: '4' }));
assert.ok(radiant4.rawValue < 5, 'warm ceiling 4 °C is under the PD 5 % line');
assert.equal(radiant4.category, 'AB');
const radiant45 = run(base({ mode: 'radiant', asym: '4.5' }));
assert.ok(radiant45.rawValue >= 5 && radiant45.rawValue < 10, 'warm ceiling 4.5 °C lands between 5 % and 10 %');
assert.equal(radiant45.category, 'C', 'inside the A-B asymmetry limit but over the PD line it meets only C');
assert.equal(radiant45.noteCount, 1, 'the PD line note fires');

// Draught, Equation (6): zero at the 0.05 m/s floor, monotone in speed and
// turbulence, and a bisection solve of DR = 20 % agrees with the page.
assert.ok(Math.abs(refDraught(24, 0.1, 40) - 7.21) < 0.02, 'the default draught rate follows Equation (6)');
assert.equal(run(base({ speed: '0.05' })).rawValue, 0, 'zero at the 0.05 m/s floor');
assert.ok(run(base({ speed: '0.2' })).rawValue > run(base({ speed: '0.1' })).rawValue, 'rises with air speed');
assert.ok(run(base({ turb: '60' })).rawValue > run(base({ turb: '10' })).rawValue, 'rises with turbulence');
assert.ok(run(base({ air: '20' })).rawValue > run(base({ air: '26' })).rawValue, 'falls as the air warms');
const solveSpeed = (ta, tu, target) => {
  let lo = 0.05;
  let hi = 0.4999;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    if (refDraught(ta, mid, tu) > target) hi = mid; else lo = mid;
  }
  return (lo + hi) / 2;
};
for (const [ta, tu, target] of [[20, 40, 20], [24, 40, 20], [26, 10, 10], [22, 60, 30]]) {
  const v = solveSpeed(ta, tu, target);
  const result = run(base({ air: String(ta), speed: v.toFixed(4), turb: String(tu) }));
  assert.ok(Math.abs(result.rawValue - target) < 0.1, 'bisection at ' + ta + ' °C / ' + tu + ' % gives ' + target + ' % (got ' + result.rawValue + ')');
}

// ---- Seeded sweep against the separately written equations.
let seed = 20261221;
const next = () => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x80000000;
};
const round1 = (v) => C.roundHalfAway(v, 1);
for (let trial = 0; trial < 40; trial++) {
  const ta = Math.round((20 + next() * 6) * 10) / 10;
  const v = Math.round(next() * 498) / 1000;
  const tu = Math.round((10 + next() * 50) * 10) / 10;
  const d = run(base({ mode: 'draught', air: String(ta), speed: String(v), turb: String(tu) }));
  const want = refDraught(ta, v, tu);
  assert.ok(Math.abs(d.rawValue - want) < 1e-9, 'draught trial ' + trial);
  assert.equal(d.value, round1(want), 'draught rounding trial ' + trial);
  assert.equal(d.category, want < 10 ? 'A' : want < 20 ? 'B' : want < 30 ? 'C' : null, 'draught class trial ' + trial);
  assert.equal(d.ashraeMet, want < 20, 'draught ASHRAE trial ' + trial);

  const ankle = Math.round(next() * 420) / 10;
  const dt = Math.round(next() * 79) / 10;
  const vres = run(base({ mode: 'vertical', head: String(Math.round((ankle + dt) * 10) / 10), ankle: String(ankle) }));
  const wv = refPD('vertical', dt);
  assert.ok(Math.abs(vres.rawValue - wv) < 1e-9, 'vertical trial ' + trial);
  assert.equal(vres.value, round1(wv), 'vertical rounding trial ' + trial);
  assert.equal(vres.category, (dt < 2 && wv < 3) ? 'A' : (dt < 3 && wv < 5) ? 'B' : (dt < 4 && wv < 10) ? 'C' : null, 'vertical class trial ' + trial);
  assert.equal(vres.ashraeMet, dt <= 3, 'vertical ASHRAE trial ' + trial);

  const ft = Math.round(next() * 500) / 10;
  const fres = run(base({ mode: 'floor', floor: String(ft) }));
  const wf = refPD('floor', ft);
  assert.ok(Math.abs(fres.rawValue - wf) < 1e-9, 'floor trial ' + trial);
  assert.equal(fres.value, round1(wf), 'floor rounding trial ' + trial);
  const inAb = ft >= 19 && ft <= 29;
  const inC = ft >= 17 && ft <= 31;
  assert.equal(fres.category, (inAb && wf < 10) ? 'AB' : (inC && wf < 15) ? 'C' : null, 'floor class trial ' + trial);
  assert.equal(fres.ashraeMet, inAb, 'floor ASHRAE trial ' + trial);

  const types = [['warm-ceiling', 23, 5, 7], ['cool-wall', 15, 10, 13], ['cool-ceiling', 15, 14, 18], ['warm-wall', 35, 23, 35]];
  const [type, validity, ab, cl] = types[trial % 4];
  const asym = Math.round((next() * (validity - 0.01)) * 100) / 100;
  const rres = run(base({ mode: 'radiant', type: type, asym: String(asym) }));
  const wr = Math.max(0, refPD(type, asym));
  assert.ok(Math.abs(rres.rawValue - wr) < 1e-9, 'radiant trial ' + trial);
  assert.equal(rres.value, round1(wr), 'radiant rounding trial ' + trial);
  assert.equal(rres.category, (asym < ab && wr < 5) ? 'AB' : (asym < cl && wr < 10) ? 'C' : null, 'radiant class trial ' + trial);
  assert.equal(rres.ashraeMet, asym < ab, 'radiant ASHRAE trial ' + trial);
}

// ---- Helpers, defaults and every refusal sentence.
assert.equal(C.roundHalfAway(0.125, 2), 0.13, 'half rounds up');
assert.equal(C.roundHalfAway(-0.125, 2), -0.13, 'negative half rounds away from zero');
assert.equal(C.roundHalfAway(-0.0049, 2), 0, 'rounded zero is positive zero');
assert.ok(Object.is(C.roundHalfAway(-0.0049, 2), 0), 'no negative zero escapes the rounding helper');
assert.equal(C.trimFixed(2, 2), '2', 'whole numbers lose the decimals');
assert.equal(C.trimFixed(2.5, 2), '2.5', 'trailing zeros are trimmed');
assert.equal(C.trimFixed(2.505, 2), '2.51', 'trimmed values round half away from zero');
assert.equal(C.parseNumber(' 24,5 ', 'x', 'air'), 24.5, 'a comma decimal is accepted');
assert.equal(C.parseNumber('2e1', 'x', 'air'), 20, 'exponent notation is accepted');
assert.ok(Object.is(C.parseNumber('0', 'x', 'speed'), 0), 'zero is not negative zero');
assert.deepEqual({ ...C.DEFAULTS }, { mode: 'draught', air: '24', speed: '0.1', turb: '40', head: '24', ankle: '21.5', floor: '23', type: 'warm-ceiling', asym: '3' });
assert.deepEqual({ ...C.LIMITS.air }, { min: 20, max: 26, message: 'The local air temperature must be between 20 and 26 °C.' });
assert.equal(C.SPEED_FLOOR, 0.05);
assert.equal(C.SPEED_LIMIT, 0.5);
assert.equal(C.VERTICAL_LIMIT, 8);
assert.equal(Object.keys(C.RADIANT).length, 4);
assert.equal(C.RADIANT['warm-ceiling'].validity, 23);
assert.equal(C.RADIANT['warm-wall'].c, 35);

assert.equal(failure(base({ mode: 'humidity' })), 'Choose a local discomfort index: draught, vertical difference, floor temperature or radiant asymmetry.');
assert.equal(failure(base({ mode: 'radiant', type: 'cold-floor' })), 'Choose a radiant asymmetry type: warm ceiling, cool wall, cool ceiling or warm wall.');
assert.equal(failure(base({ air: '' })), 'Enter a number for the local air temperature.');
assert.equal(failure(base({ air: 'breezy' })), 'Enter a number for the local air temperature.');
assert.equal(failure(base({ mode: 'vertical', head: '24', ankle: '24.5' })), 'The head air temperature must be at least the ankle air temperature: the ISO 7730 Equation (7) model applies when the temperature increases upwards.');
assert.equal(failure(base({ mode: 'vertical', head: '30', ankle: '22' })), 'The head-to-ankle air temperature difference must be below 8 °C, the limit of ISO 7730 Equation (7).');
assert.equal(failure(base({ air: '19.9' })), 'The local air temperature must be between 20 and 26 °C.');
assert.equal(failure(base({ air: '26.1' })), 'The local air temperature must be between 20 and 26 °C.');
assert.equal(failure(base({ speed: '0.5' })), "The mean air velocity must be below 0.5 m/s, the ISO 7730 draught model's limit.");
assert.equal(failure(base({ speed: '-0.1' })), 'The mean air velocity must be at least 0 m/s.');
assert.equal(failure(base({ turb: '9' })), 'The turbulence intensity must be between 10 and 60 %.');
assert.equal(failure(base({ turb: '61' })), 'The turbulence intensity must be between 10 and 60 %.');
assert.equal(failure(base({ mode: 'floor', floor: '-0.5' })), 'The floor surface temperature must be between 0 and 50 °C.');
assert.equal(failure(base({ mode: 'floor', floor: '' })), 'Enter a number for the floor surface temperature.');
assert.equal(failure(base({ mode: 'vertical', head: '51' })), 'The head air temperature must be between 0 and 50 °C.');
assert.equal(failure(base({ mode: 'vertical', ankle: '-0.1' })), 'The ankle air temperature must be between 0 and 50 °C.');
assert.equal(failure(base({ mode: 'radiant', asym: '-1' })), 'The radiant temperature asymmetry must be at least 0 °C.');
assert.equal(failure(base({ mode: 'radiant', asym: '23' })), 'For a warm ceiling the radiant temperature asymmetry must be below 23 °C, the ISO 7730 Equation (9) limit.');
assert.equal(failure(base({ mode: 'radiant', type: 'cool-wall', asym: '15' })), 'For a cool wall the radiant temperature asymmetry must be below 15 °C, the ISO 7730 Equation (10) limit.');
assert.equal(failure(base({ mode: 'radiant', type: 'cool-ceiling', asym: '15' })), 'For a cool ceiling the radiant temperature asymmetry must be below 15 °C, the ISO 7730 Equation (11) limit.');
assert.equal(failure(base({ mode: 'radiant', type: 'warm-wall', asym: '35' })), 'For a warm wall the radiant temperature asymmetry must be below 35 °C, the ISO 7730 Equation (12) limit.');
assert.equal(failure(base({ mode: 'radiant', type: 'warm-wall', asym: '34.99' })), null, 'just inside the warm wall limit is accepted');

// ---- Defaults and page-facing strings.
const defaultCase = run(C.DEFAULTS);
assert.equal(defaultCase.metric, 'DR');
assert.equal(defaultCase.value, 7.2);
assert.equal(defaultCase.valueText, '7.2 %');
assert.equal(defaultCase.heroLabel, 'Draught rate DR');
assert.equal(defaultCase.category, 'A');
assert.equal(defaultCase.ashraeMet, true);
assert.equal(defaultCase.sub, 'ISO 7730 category A · ASHRAE 55 draft criterion met (PD < 20 %)');
assert.equal(defaultCase.rows.length, 3);
assert.equal(defaultCase.rows[0][0], 'Mean air velocity used');
assert.equal(defaultCase.rows[0][1], '0.10 m/s');
assert.equal(defaultCase.rows[1][1], 'Category A (DR < 10 %)');
assert.equal(defaultCase.rows[2][1], 'Met (PD < 20 %)');
assert.equal(defaultCase.noteCount, 0);

const vertDefault = run(base({ mode: 'vertical' }));
assert.equal(vertDefault.heroLabel, 'Percentage dissatisfied PD');
assert.equal(vertDefault.valueText, '2.6 %');
assert.equal(vertDefault.rows[0][0], 'Head-to-ankle difference ΔT');
assert.equal(vertDefault.rows[0][1], '2.5 °C');
assert.equal(vertDefault.rows[1][1], 'Category B (ΔT < 3 °C, PD < 5 %)');
assert.equal(vertDefault.rows[2][1], 'Met');
assert.equal(vertDefault.sub, 'ISO 7730 category B · ASHRAE 55 limit met (ΔT ≤ 3 °C)');

const floorDefault = run(base({ mode: 'floor' }));
assert.equal(floorDefault.valueText, '5.6 %');
assert.equal(floorDefault.rows[0][1], 'Categories A and B (19 to 29 °C, PD < 10 %)');
assert.equal(floorDefault.rows[1][1], 'Met');
assert.equal(floorDefault.rows[2][1], '17 to 31 °C');

const radDefault = run(base({ mode: 'radiant' }));
assert.equal(radDefault.valueText, '3.5 %');
assert.equal(radDefault.rows[0][1], '3 °C');
assert.equal(radDefault.rows[1][1], 'Categories A and B (PD < 5 %)');
assert.equal(radDefault.rows[2][1], 'Δtpr < 5 °C — met');
assert.equal(radDefault.rows[3][1], 'Δtpr < 7 °C');
assert.equal(radDefault.sub, 'ISO 7730 categories A and B · ASHRAE 55 limit met (Δtpr < 5 °C)');

const coolWall12 = run(base({ mode: 'radiant', type: 'cool-wall', asym: '12' }));
assert.equal(coolWall12.rows[2][1], 'Δtpr < 10 °C — not met');
assert.equal(coolWall12.rows[3][1], 'Δtpr < 13 °C');
assert.equal(coolWall12.equation, '10');

// ---- Page contracts.
const ids = ['discomfort-form', 'in-mode', 'in-air', 'in-speed', 'in-turb', 'in-head', 'in-ankle', 'in-floor',
  'in-type', 'in-asym', 'group-draught', 'group-vertical', 'group-floor', 'group-radiant', 'err', 'out',
  'hero-label', 'value', 'sub', 'rows', 'notes', 'help'];
for (const id of ids) assert.ok(html.includes('id="' + id + '"'), 'element ' + id);
assert.ok(/<form id="discomfort-form" novalidate>/.test(html), 'the form is present');
assert.equal((html.match(/<script\b/g) || []).length, 3, 'theme-init, app.js and the tool script');
assert.ok(html.includes('role="alert"'), 'the error box announces itself');
assert.ok(html.includes('id="out" aria-live="polite"'), 'the result panel is a live region');
assert.ok(/<button type="submit">Calculate<\/button>/.test(html), 'submit button');
assert.ok(/<option value="draught" selected>/.test(html), 'the default index is selected in the markup');
assert.ok(/<option value="warm-ceiling" selected>/.test(html), 'the default asymmetry type is selected in the markup');
assert.equal((html.match(/<option value=/g) || []).length, 8, 'four index options and four asymmetry options');
assert.ok(/id="group-vertical" hidden/.test(html) && /id="group-floor" hidden/.test(html) && /id="group-radiant" hidden/.test(html), 'only the draught group is open at load');
assert.ok(/\.grid\[hidden\]\{display:none!important\}/.test(html), 'hidden groups stay hidden against the grid display rule');
assert.ok(!/https?:\/\//.test(html.slice(html.indexOf('<body>'))), 'no network references in the body');
assert.ok(!/localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(html), 'no storage or network calls');
assert.ok(!/onclick\s*=/.test(html), 'no inline event handlers');
assert.ok(!/<table\b/.test(html), 'no table needs an overflow wrapper');
assert.ok(/min-height:44px/.test(html), 'controls keep a 44 px target');
assert.ok(/@media\(max-width:640px\)/.test(html) && /@media\(max-width:420px\)/.test(html), 'the grids stack on narrow screens');
assert.ok(/button:focus,\.actions button:focus-visible/.test(html), 'the button has a visible focus ring');
for (const need of ['0.62', '0.37', '3.14', '0.856', '5.76', '1.387', '0.118', '0.0025', '2.84', '0.174', '5.5', '6.61', '0.345', '9.93', '0.50', '3.72', '0.052', '3.5']) {
  assert.ok(html.includes(need), 'the core carries the published coefficient ' + need);
}
assert.ok(html.includes('ISO 7730:2005 clause 6'), 'the page names the standard and clause');
assert.ok(html.includes('ANSI/ASHRAE Standard 55-2013 section 5.3.4'), 'the page names the ASHRAE section');
assert.ok(html.includes('not a medical or safety assessment'), 'the page states its limits');
assert.ok(html.includes('Nothing is stored, uploaded or sent anywhere.'), 'the page states the privacy guarantee');
const wiring = html.slice(end + endMarker.length);
assert.ok(!/function calculate|function parseNumber|function floor\(|function vertical\(/.test(wiring), 'the wiring calls helpers through the core');
assert.ok(/LocalDiscomfortCore\.calculate\(collect\(\)\)/.test(wiring), 'the wiring computes through the core');
assert.ok(/aria-invalid/.test(wiring), 'the wiring marks the offending field');
assert.ok(/showGroups\(els\.mode\.value\)/.test(wiring), 'the wiring swaps the index groups');

// ---- Catalog record.
assert.equal(record.name, 'Local Thermal Discomfort Calculator');
assert.equal(record.category, 'Home Systems');
assert.equal(record.subcategory, 'Analysis & validation');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.ok(record.icon.length >= 1 && !/\s/.test(record.icon), 'the icon is a single glyph');
assert.ok(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(record.added), 'added is UTC');
assert.ok(record.added.slice(0, 10) <= '2026-12-21', 'added is not in the future');
assert.equal(record.sources.length, 3, 'three primary citations');
assert.ok(/ISO 7730:2005/.test(record.sources[0].title) && /Equation \(6\)/.test(record.sources[0].title), 'the ISO citation names the equations');
assert.ok(/ISO-7730-2005\.pdf$/.test(record.sources[0].url), 'the ISO citation is the fetched preview');
assert.ok(/ISO 7730:2005, IDT/.test(record.sources[1].title) && /Tables A\.1 to A\.4/.test(record.sources[1].title), 'the adoption text carries Annex A tables');
assert.ok(/dsty_b_en_iso_7730-2011\.pdf$/.test(record.sources[1].url), 'the Annex A citation is the fetched document');
assert.ok(/ASHRAE Standard 55-2013/.test(record.sources[2].title) && /5\.3\.4/.test(record.sources[2].title), 'the ASHRAE citation names section 5.3.4');
assert.ok(/ASHRAE-55-2013\.pdf$/.test(record.sources[2].url), 'the ASHRAE citation is the fetched document');
assert.ok(/0\.62/.test(record.method) && /0\.856/.test(record.method) && /1\.387/.test(record.method), 'the method states the equation coefficients');
assert.ok(/2\.84/.test(record.method) && /0\.052/.test(record.method), 'the method states the radiant asymmetry coefficients');
assert.ok(/half away from zero/.test(record.method), 'the method states the rounding');
assert.ok(/not a medical or safety assessment/.test(record.method), 'the method states its limits');
assert.ok(/Annex A category A/.test(record.method) && /category C/.test(record.method), 'the method states the category bands');
assert.ok(/0\.15 m\/s/.test(record.method), 'the method names the ASHRAE draft speed limit it does not evaluate');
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
assert.equal(catalog.tools.length, 3125, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2863, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Home Systems').length, 82, 'Home Systems count');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');

console.log('local thermal discomfort calculator: ' + record.testCases.length + ' catalog cases, 160 seeded trials, published anchors, 41 refusals and page contracts passed');
