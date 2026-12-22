/* activated sludge F/M & SRT calculator: the published course equations, an
   independent model over random valid basins, the refusal messages, every
   catalog case and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'activated-sludge-fm-srt-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* sludge-core:start */';
const endMarker = '/* sludge-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn ActivatedSludgeCore;\n})')();

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.calculate(input));
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};
const fieldOf = (input) => {
  try { run(input); } catch (error) { return error.field == null ? null : error.field; }
  return null;
};
const base = C.DEFAULTS;
const spec = (over) => Object.assign({}, base, over);

// ---------- Independent model of the published equations.
const FT3_M3 = 0.028316846592;
const MG_M3 = 3785.411784;
function independent(s) {
  const Q = Number(s.flow);
  const So = Number(s.influentBod);
  const V = Number(s.volume);
  const X = Number(s.mlss);
  const vol = Number(s.volatile);
  const Qw = Number(s.wasteFlow);
  const Xw = Number(s.wasteConc);
  const Xe = Number(s.effluentTss);
  const mlvss = X * vol / 100;
  const bodLoad = Q * So / 1000;
  const tssMass = V * X / 1000;
  const mlvssMass = V * mlvss / 1000;
  const fm = bodLoad / mlvssMass;
  const volumetricLoad = bodLoad / V;
  const hrt = 24 * V / Q;
  const wasteSolids = Qw * Xw / 1000;
  const effSolids = Q * Xe / 1000;
  const srt = tssMass / (wasteSolids + effSolids);
  let required = null;
  if (String(s.targetSrt == null ? '' : s.targetSrt).trim() !== '') {
    const target = Number(s.targetSrt);
    const raw = (tssMass / target - effSolids) * 1000 / Xw;
    required = raw > 0 ? raw : 0;
  }
  return { mlvss, bodLoad, tssMass, mlvssMass, fm, volumetricLoad, hrt, wasteSolids, effSolids, srt, required };
}
const halfUp = (v, p) => {
  const f = Math.pow(10, p);
  return Math.floor(v * f + 0.5 + 1e-9) / f;
};
const near = (actual, expected, tol, label) => {
  assert.ok(Math.abs(actual - expected) <= tol, label + ': ' + actual + ' vs ' + expected);
};

// ---------- Published anchors from the course (SI).
// Example 5: Q 20,000 m3/d, So 140 mg/L, V 5,600 m3, MLSS 2,100, 75% volatile
// -> F:M 0.32 kg BOD/day/kg MLVSS (0.317 at three decimals) and HRT 6.7 h.
const ex5 = run({ flow: '20000', influentBod: '140', volume: '5600', mlss: '2100', volatile: '75', wasteFlow: '100', wasteConc: '7000', effluentTss: '15', targetSrt: '' });
assert.equal(halfUp(ex5.fm, 2), 0.32, 'Example 5 F/M rounds to 0.32');
assert.equal(ex5.fm, 0.317, 'Example 5 F/M at three decimals');
assert.equal(ex5.hrt, 6.72, 'Example 5 HRT rounds to 6.7 h');
assert.equal(ex5.volumetricLoad, 0.5, 'Example 4 volumetric loading 0.5 kg BOD/m3/day');
// Example 4: the same 20,000 m3/d and 140 mg/L at 0.5 kg/m3/day needs 5,600 m3.
assert.equal(ex5.bodLoad, 2800, 'Example 4 BOD load 2,800 kg/d');

// Example 6: 3.5 MGD, 170,275 ft3, BOD 175, MLSS 2,000, 75% volatile, Xw 7,000,
// Xe 20, 12-day SRT -> F:M 0.321 and Qw 0.0203 MGD (the page's target row).
const ex6 = run({
  flow: String(3.5 * MG_M3), influentBod: '175', volume: String(170275 * FT3_M3),
  mlss: '2000', volatile: '75', wasteFlow: String(0.0203 * MG_M3), wasteConc: '7000',
  effluentTss: '20', targetSrt: '12'
});
assert.equal(ex6.fm, 0.321, 'Example 6 F:M 0.321 lb BOD/day/lb MLVSS');
near(ex6.requiredWaste / MG_M3, 0.0203, 0.0001, 'Example 6 waste flow 0.0203 MGD');
assert.equal(ex6.srt, 12.01, 'Example 6 SRT is 12 days at the stated waste flow');
assert.equal(ex6.requiredWaste, 76.9, 'Example 6 waste flow in m3/d');
assert.equal(ex6.comparison, 'above', 'the entered 0.0203 MGD sits a hair above the target need');

// ---------- Unit anchors and invariants.
const d = run(base);
assert.equal(d.fm, 0.317, 'default F/M');
assert.equal(d.fmText, '0.317', 'default F/M text');
assert.equal(d.volumetricLoad, 0.5, 'default volumetric loading');
assert.equal(d.hrt, 6.72, 'default HRT');
assert.equal(d.srt, 11.76, 'default SRT');
assert.equal(d.bodLoad, 2800, 'default BOD load');
assert.equal(d.tssMass, 11760, 'default MLSS inventory');
assert.equal(d.mlvssMass, 8820, 'default MLVSS inventory');
assert.equal(d.mlvss, 1575, 'default MLVSS concentration');
assert.equal(d.wasteSolids, 700, 'default waste solids');
assert.equal(d.effSolids, 300, 'default effluent solids');
assert.equal(d.requiredWaste, 97.1, 'default waste flow for a 12-day SRT');
assert.equal(d.comparison, 'below', 'default entered waste flow is above the 12-day need');
assert.equal(d.diff, 2.9, 'default difference');
assert.equal(d.rows.length, 10, 'default rows include the target row');
assert.equal(d.rows[0][1], '2,800 kg/d', 'rows group thousands and drop trailing zeros');
assert.equal(d.rows[4][1], '0.500 kg/m\u00b3\u00b7d', 'volumetric load keeps three decimals');
assert.equal(d.rows[8][1], '11.76 days', 'SRT row');
assert.equal(d.rows[9][0], 'Waste flow for the 12-day target SRT', 'target row label');
assert.equal(d.rows[9][1], '97.1 m\u00b3/d', 'target row value');
assert.equal(d.sub, '2,800 kg BOD/d over 8,820 kg MLVSS in the aeration tank; SRT 11.76 days against a 12-day target.', 'default sub');
assert.equal(d.noteCount, 1, 'one target note on the default');
assert.ok(/needs 97\.1 m\u00b3\/d of waste flow, 2\.9 m\u00b3\/d below the entered 100 m\u00b3\/d/.test(d.notes[0]), 'target note names the needed flow');

// A blank target drops the target row and every target field.
const noTarget = run(spec({ targetSrt: '' }));
assert.equal(noTarget.requiredWaste, null, 'blank target leaves the required waste flow null');
assert.equal(noTarget.comparison, null, 'blank target leaves the comparison null');
assert.equal(noTarget.diff, null, 'blank target leaves the difference null');
assert.equal(noTarget.rows.length, 9, 'blank target drops the target row');
assert.equal(noTarget.sub, '2,800 kg BOD/d over 8,820 kg MLVSS in the aeration tank; SRT 11.76 days.', 'blank target sub ends cleanly');
assert.equal(noTarget.noteCount, 0, 'the clean default has no notes without a target');

// Doubling the flow, volume and waste flow together leaves F/M, SRT and HRT.
const doubled = run({ flow: '40000', influentBod: '140', volume: '11200', mlss: '2100', volatile: '75', wasteFlow: '200', wasteConc: '7000', effluentTss: '15', targetSrt: '12' });
assert.equal(doubled.fm, d.fm, 'F/M is scale-invariant when Q, V and Qw move together');
assert.equal(doubled.srt, d.srt, 'SRT is scale-invariant when Q, V and Qw move together');
assert.equal(doubled.hrt, d.hrt, 'HRT is scale-invariant when Q and V double together');
assert.equal(doubled.bodLoad, 5600, 'the BOD load doubles');

// Halving the volatile fraction doubles MLVSS? No: it halves MLVSS and raises F/M.
const halfVol = run(spec({ volatile: '37.5' }));
assert.equal(halfVol.mlvss, 787.5, '37.5% of 2,100 mg/L');
assert.equal(halfVol.fm, 0.635, 'halving the volatile fraction doubles F/M');
assert.equal(halfVol.srt, 11.76, 'F/M changes but SRT (MLSS basis) does not');

// The target solve inverts the SRT balance exactly.
const solved = run({ flow: '10000', influentBod: '200', volume: '4000', mlss: '3000', volatile: '75', wasteFlow: '81.25', wasteConc: '8000', effluentTss: '15', targetSrt: '15' });
assert.equal(solved.srt, 15, 'the solved waste flow gives the target SRT');
assert.equal(solved.requiredWaste, 81.3, 'the required waste flow rounds half up at one tenth');
assert.equal(solved.comparison, 'match', '81.25 m3/d matches an entered 81.25 m3/d');
assert.equal(solved.diff, 0, 'a match has no difference');

// Effluent solids alone can satisfy a long target: the required flow is zero.
const noneNeeded = run(spec({ wasteFlow: '5', effluentTss: '20', targetSrt: '40' }));
assert.equal(noneNeeded.requiredWaste, 0, 'no waste flow is needed for a 40-day target');
assert.equal(noneNeeded.comparison, 'none', 'the comparison is none');
assert.equal(noneNeeded.diff, null, 'no difference when nothing is needed');
assert.equal(noneNeeded.noteCount, 1, 'one note explains the zero');
assert.ok(/no wasting is needed/.test(noneNeeded.notes[0]), 'the note says no wasting is needed');

// ---------- Notes and warnings.
const noWaste = run({ flow: '8000', influentBod: '180', volume: '3000', mlss: '2500', volatile: '75', wasteFlow: '0', wasteConc: '8000', effluentTss: '12', targetSrt: '' });
assert.equal(noWaste.srt, 78.13, 'the 78-day SRT with no wasting');
assert.equal(noWaste.notes.length, 2, 'no-waste and long-SRT notes');
assert.ok(noWaste.notes.includes(C.NO_WASTE_NOTE), 'the no-waste note');
assert.ok(noWaste.notes.includes(C.LONG_SRT_NOTE), 'the long-SRT note');
const shortSrt = run({ flow: '10000', influentBod: '200', volume: '4000', mlss: '3000', volatile: '75', wasteFlow: '900', wasteConc: '8000', effluentTss: '15', targetSrt: '' });
assert.equal(shortSrt.srt, 1.63, 'the 1.63-day SRT');
assert.deepEqual(shortSrt.notes, [C.SHORT_SRT_NOTE], 'short-SRT note only');
const highFm = run({ flow: '20000', influentBod: '600', volume: '2000', mlss: '1000', volatile: '75', wasteFlow: '20', wasteConc: '6000', effluentTss: '15', targetSrt: '' });
assert.equal(highFm.fm, 8, 'the high F/M of 8');
assert.deepEqual(highFm.notes, [C.F_M_NOTE], 'high-F/M note only');
const lowVol = run(spec({ volatile: '45', targetSrt: '' }));
assert.deepEqual(lowVol.notes, [C.VOLATILE_NOTE], 'low volatile fraction note only');
const zeroBod = run(spec({ influentBod: '0', targetSrt: '' }));
assert.equal(zeroBod.fm, 0, 'zero BOD gives a zero F/M');
assert.equal(zeroBod.volumetricLoad, 0, 'zero BOD gives zero volumetric loading');
assert.deepEqual(zeroBod.notes, [C.F_M_NOTE], 'zero F/M is flagged');
const noWaste39 = run(spec({ wasteFlow: '0', targetSrt: '' }));
assert.equal(noWaste39.srt, 39.2, 'no waste on the default basin is 39.2 days');
assert.deepEqual(noWaste39.notes, [C.NO_WASTE_NOTE], '39.2 days stays under the long-SRT warning');

// A target beyond the inflow is flagged.
const tooMuch = run({ flow: '1000', influentBod: '100', volume: '1000', mlss: '4000', volatile: '75', wasteFlow: '50', wasteConc: '3000', effluentTss: '10', targetSrt: '1' });
assert.equal(tooMuch.requiredWaste, 1330, 'the 1-day target needs 1,330 m3/d');
assert.equal(tooMuch.comparison, 'above', 'the need is above the entered 50 m3/d');
assert.equal(tooMuch.notes.length, 2, 'target difference and over-inflow notes');
assert.ok(/exceeds the flow to aeration/.test(tooMuch.notes[1]), 'the over-inflow warning');

// A 100.1 m3/d waste flow versus a 99.9 m3/d need: rounding decides the match.
const roundMatch = run({ flow: '10000', influentBod: '200', volume: '4000', mlss: '3000', volatile: '75', wasteFlow: '81.3', wasteConc: '8000', effluentTss: '15', targetSrt: '15' });
assert.equal(roundMatch.comparison, 'match', '81.3 vs 81.25 rounds to a match');
assert.equal(roundMatch.notes[0], 'The entered waste flow matches the 15-day target SRT.', 'the match note');
const tinyBelow = run({ flow: '10000', influentBod: '200', volume: '4000', mlss: '3000', volatile: '75', wasteFlow: '81.4', wasteConc: '8000', effluentTss: '15', targetSrt: '15' });
assert.equal(tinyBelow.comparison, 'below', '81.4 vs 81.25 is below the entered flow');
assert.equal(tinyBelow.diff, 0.1, 'the difference is one tenth');

// ---------- Limits and refusal messages.
assert.equal(failure(spec({ flow: '' })), 'Enter a number for the flow to aeration.');
assert.equal(fieldOf(spec({ flow: '' })), 'flow');
assert.equal(failure(spec({ flow: 'abc' })), 'Enter a number for the flow to aeration.');
assert.equal(failure(spec({ flow: '0' })), 'The flow to aeration must be between 0.1 and 1,000,000 m\u00b3/d.');
assert.equal(failure(spec({ flow: '1000000.1' })), 'The flow to aeration must be between 0.1 and 1,000,000 m\u00b3/d.');
assert.equal(run(spec({ flow: '0.1', volume: '1', mlss: '1', volatile: '1', influentBod: '0', wasteFlow: '0', wasteConc: '100', effluentTss: '1', targetSrt: '' })).srt, 10, 'the smallest valid inputs work');
assert.equal(failure(spec({ influentBod: '-1' })), 'The influent BOD must be between 0 and 5,000 mg/L.');
assert.equal(failure(spec({ volume: '0' })), 'The aeration tank volume must be between 1 and 200,000 m\u00b3.');
assert.equal(failure(spec({ mlss: '0' })), 'The MLSS must be between 1 and 20,000 mg/L.');
assert.equal(failure(spec({ volatile: '0' })), 'The volatile fraction of MLSS must be between 1 and 100%.');
assert.equal(failure(spec({ volatile: '100.1' })), 'The volatile fraction of MLSS must be between 1 and 100%.');
assert.equal(failure(spec({ wasteFlow: '-1' })), 'The waste activated sludge flow must be between 0 and 1,000,000 m\u00b3/d.');
assert.equal(failure(spec({ wasteFlow: '20001' })), 'The waste activated sludge flow cannot exceed the flow to aeration.');
assert.equal(fieldOf(spec({ wasteFlow: '20001' })), 'wasteFlow');
assert.equal(failure(spec({ wasteConc: '99' })), 'The waste sludge concentration must be between 100 and 50,000 mg/L.');
assert.equal(failure(spec({ wasteConc: '50001' })), 'The waste sludge concentration must be between 100 and 50,000 mg/L.');
assert.equal(failure(spec({ effluentTss: '5000.1' })), 'The effluent TSS must be between 0 and 5,000 mg/L.');
assert.equal(failure(spec({ targetSrt: '0.4' })), 'The target SRT must be between 0.5 and 100 days.');
assert.equal(failure(spec({ targetSrt: '100.1' })), 'The target SRT must be between 0.5 and 100 days.');
assert.equal(failure(spec({ targetSrt: 'abc' })), 'Enter a number for the target SRT.');
assert.equal(failure(spec({ wasteConc: '500', effluentTss: '500', targetSrt: '12' })), 'The waste sludge concentration must be above the effluent TSS to solve for a waste flow.');
assert.equal(fieldOf(spec({ wasteConc: '500', effluentTss: '500', targetSrt: '12' })), 'wasteConc');
assert.equal(failure(spec({ wasteFlow: '0', effluentTss: '0', targetSrt: '' })), 'With no waste flow and no effluent TSS, no solids leave the aeration system, so the SRT is undefined.');
assert.equal(fieldOf(spec({ wasteFlow: '0', effluentTss: '0', targetSrt: '' })), 'effluentTss');
assert.equal(run(spec({ wasteConc: '500', effluentTss: '500', targetSrt: '' })).srt, 1.17, 'equal waste and effluent solids are fine without a target');
assert.equal(run(spec({ influentBod: ' 140 ', wasteFlow: ' 100 ' })).fm, 0.317, 'whitespace around numbers is accepted');
assert.equal(run(spec({ flow: '1,5', volume: '10', wasteFlow: '1', targetSrt: '' })).hrt, 160, 'a comma decimal separator is accepted');

// ---------- Random sweep against the independent model.
let state = 20261222;
const rnd = () => {
  state = (state * 1103515245 + 12345) & 0x7fffffff;
  return state / 0x80000000;
};
const rint = (n) => Math.floor(rnd() * n);
let randomCases = 0;
let withNotes = 0;
for (let round = 0; round < 400; round += 1) {
  const Q = 50 + rint(200000);
  const So = rint(600);
  const V = 200 + rint(40000);
  const X = 500 + rint(8000);
  const vol = 40 + rint(60);
  const Qw = Math.min(Q, rint(Math.max(1, Math.floor(Q / 2))));
  const Xw = 2000 + rint(16000);
  const Xe = 1 + rint(60);
  const target = rnd() < 0.25 ? '' : String((5 + rint(300)) / 10);
  const input = {
    flow: String(Q), influentBod: String(So), volume: String(V), mlss: String(X), volatile: String(vol),
    wasteFlow: String(Qw), wasteConc: String(Xw), effluentTss: String(Xe), targetSrt: target
  };
  if (target !== '' && Number(target) <= 0) continue;
  if (Number(Xw) <= Number(Xe)) continue;
  const out = run(input);
  const model = independent(input);
  near(out.fm, model.fm, 0.0005 + 1e-9, 'random ' + round + ': F/M');
  near(out.volumetricLoad, model.volumetricLoad, 0.0005 + 1e-9, 'random ' + round + ': volumetric load');
  near(out.hrt, model.hrt, 0.005 + 1e-9, 'random ' + round + ': HRT');
  near(out.srt, model.srt, 0.005 + 1e-9, 'random ' + round + ': SRT');
  near(out.bodLoad, model.bodLoad, 0.05 + 1e-9, 'random ' + round + ': BOD load');
  near(out.tssMass, model.tssMass, 0.05 + 1e-9, 'random ' + round + ': MLSS inventory');
  near(out.mlvssMass, model.mlvssMass, 0.05 + 1e-9, 'random ' + round + ': MLVSS inventory');
  near(out.mlvss, model.mlvss, 0.05 + 1e-9, 'random ' + round + ': MLVSS concentration');
  near(out.wasteSolids, model.wasteSolids, 0.05 + 1e-9, 'random ' + round + ': waste solids');
  near(out.effSolids, model.effSolids, 0.05 + 1e-9, 'random ' + round + ': effluent solids');
  if (target === '') {
    assert.equal(out.requiredWaste, null, 'random ' + round + ': no target row');
  } else {
    near(out.requiredWaste, model.required, 0.05 + 1e-9, 'random ' + round + ': required waste flow');
  }
  // notes derived independently
  const expected = [];
  if (Qw === 0) expected.push(C.NO_WASTE_NOTE);
  if (model.srt < 2) expected.push(C.SHORT_SRT_NOTE);
  else if (model.srt > 40) expected.push(C.LONG_SRT_NOTE);
  if (model.fm < 0.02 || model.fm > 0.6) expected.push(C.F_M_NOTE);
  if (vol < 50 || vol > 90) expected.push(C.VOLATILE_NOTE);
  if (target !== '') {
    const reqShown = halfUp(model.required, 1);
    const enteredShown = halfUp(Qw, 1);
    const rawNeed = (model.tssMass / Number(target) - model.effSolids) * 1000 / Xw;
    if (rawNeed <= 0) expected.push('none');
    else if (Math.abs(reqShown - enteredShown) < 1e-9) expected.push('match');
    else expected.push(reqShown < enteredShown ? 'below' : 'above');
    if (model.required > Q) expected.push('overflow');
  }
  const hasNone = out.notes.some((n) => /no wasting is needed/.test(n));
  const hasMatch = out.notes.some((n) => /matches the .* target SRT/.test(n));
  const hasDiff = out.notes.some((n) => /target SRT needs/.test(n));
  const hasOver = out.notes.some((n) => /exceeds the flow to aeration/.test(n));
  assert.equal(expected.includes('none'), hasNone, 'random ' + round + ': none note');
  assert.equal(expected.includes('match'), hasMatch, 'random ' + round + ': match note');
  assert.equal(expected.includes('below') || expected.includes('above'), hasDiff, 'random ' + round + ': difference note');
  assert.equal(expected.includes('overflow'), hasOver, 'random ' + round + ': over-inflow note');
  if (out.notes.length) withNotes += 1;
  // row count: nine base rows plus the target row
  assert.equal(out.rows.length, target === '' ? 9 : 10, 'random ' + round + ': row count');
  // the reported SRT is the tank inventory over the outgoing solids
  near(out.srt, model.tssMass / (out.wasteSolids + out.effSolids), 0.02, 'random ' + round + ': SRT definition');
  randomCases += 1;
}
assert.equal(randomCases, 400, 'the random sweep ran 400 cases');
assert.ok(withNotes > 150, 'the sweep covered many warning paths');

// ---------- Catalog replay.
const KEYS = ['fm', 'fmText', 'volumetricLoad', 'hrt', 'srt', 'bodLoad', 'tssMass', 'mlvssMass', 'mlvss', 'wasteSolids', 'effSolids', 'requiredWaste', 'requiredWasteRaw', 'comparison', 'diff', 'sub', 'rows', 'notes', 'noteCount'];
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
    assert.equal(JSON.stringify(result[key]), JSON.stringify(want), testCase.name + ': ' + key);
  }
  replayed += 1;
}
assert.equal(replayed, record.testCases.length, 'every case replays');

// ---------- Catalog metadata.
assert.equal(record.name, 'Activated Sludge F/M & SRT Calculator');
assert.equal(record.category, 'Environment');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'moderate');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.added, '2026-12-22T14:52:00Z');
assert.ok(record.method.length > 900, 'method paragraph describes the model');
assert.match(record.method, /F\/M = \(So x Q\) \/ \(%Vol x X x V\)/);
assert.match(record.method, /SRT = \(V x X \/ 1000\) \/ \(Qw x Xw \/ 1000 \+ Q x Xe \/ 1000\)/);
assert.match(record.method, /Qw = \(V x X \/ SRT - Q x Xe\) \/ Xw/);
assert.match(record.method, /effluent flow is taken equal to the flow to aeration/);
assert.ok(record.guidance.length < 520, 'guidance stays short');
assert.match(record.guidance, /0\.04 to 0\.1 for extended aeration and 0\.2 to 0\.4/);
assert.equal(record.sources.length, 4, 'four citations');
for (const source of record.sources) {
  assert.ok(/^https:\/\//.test(source.url), 'source URL is https');
  assert.ok(source.title.length > 60, 'source title is specific');
}
assert.ok(record.sources.some((source) => /Bengtson/.test(source.title) && /Example/.test(source.title)), 'the course equations and examples are cited');
assert.ok(record.sources.some((source) => /Michigan EGLE/.test(source.title)), 'the process control manual is cited');
assert.ok(record.sources.some((source) => /TCEQ/.test(source.title)), 'the typical F/M ranges are cited');
assert.ok(record.sources.some((source) => /Maine DEP/.test(source.title)), 'the 12/14-day SRT targets are cited');
assert.equal(record.testCases.length, 44);
assert.equal(record.testCases.filter((test) => test.kind === 'golden').length, 10);
assert.equal(record.testCases.filter((test) => test.kind === 'boundary').length, 10);
assert.equal(record.testCases.filter((test) => test.kind === 'validation').length, 24);
assert.equal(record.testCases.filter((test) => 'expectedError' in test.expected).length, 24);
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are unique');
for (const tag of record.tags) assert.equal(tag, tag.toLowerCase(), 'tags are lowercase');
for (const tag of ['environment', 'wastewater', 'activated-sludge', 'fm-ratio', 'solids-retention-time', 'mlss']) {
  assert.ok(record.tags.includes(tag), 'tag present: ' + tag);
}

// ---------- Catalog-wide uniqueness and growth pins.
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
const capability = /activated sludge|food[- ]to[- ]microorganism|f\/m ratio|f:m ratio|solids retention time|sludge age|mlvss|waste activated sludge|\bmlss\b/i;
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const haystack = [tool.slug, tool.name, tool.description, tool.method || '', tool.guidance || '']
    .concat(tool.aliases || [], tool.tags || [], (tool.sources || []).map((source) => source.title))
    .join(' ');
  assert.ok(!capability.test(haystack), 'no duplicate capability: ' + tool.slug);
}
assert.equal(catalog.tools.length, 3157, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2895, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Environment').length, 84, 'Environment count');

// ---------- Page contract.
assert.ok(html.includes('/* sludge-core:start */') && html.includes('/* sludge-core:end */'), 'core markers');
assert.ok(/<form id="sludge-form" novalidate>/.test(html), 'the controls sit in a form');
assert.ok(/<button type="submit">Calculate process control<\/button>/.test(html), 'a submit button runs the calculation');
assert.ok(/<button type="button" class="secondary" id="reset">Reset example<\/button>/.test(html), 'the example can be reset');
assert.ok(/<meta name="vt:guidance"/.test(html), 'the page carries its own guidance');
assert.ok(html.includes('0.04 to 0.1 for extended aeration'), 'the guidance names the typical range');
assert.ok(html.includes('aria-live="polite"'), 'results are announced');
assert.ok(html.includes('role="alert"'), 'errors are announced');
assert.ok(html.includes('aria-describedby="help"'), 'the fields point at the help note');
assert.ok(html.includes('/assets/style.css') && html.includes('/assets/theme-init.js') && html.includes('/assets/app.js'), 'shared assets');
assert.ok(html.includes('<main>') && html.includes('<h1>'), 'landmark and heading');
assert.ok(html.includes('min-height:44px'), 'controls keep a touch-sized target');
assert.ok(html.includes('focus-visible'), 'keyboard focus is visible');
assert.ok(html.includes('setAttribute("aria-invalid"'), 'invalid input is marked');
assert.ok(html.includes('[hidden]{display:none!important}'), 'hidden panels are really removed');
assert.ok(html.includes('addEventListener("submit"'), 'the form submit is handled');
assert.ok(html.includes('addEventListener("input"') && html.includes('addEventListener("change"'), 'edits re-render');
assert.ok(html.includes('addEventListener("click"'), 'the reset button is wired');
assert.ok(/<label for="in-flow">Flow to aeration<\/label>/.test(html), 'the flow label is visible');
assert.ok(/<label for="in-targetSrt">Target SRT<\/label>/.test(html), 'the target label is visible');
assert.ok(html.includes('inputmode="decimal"'), 'numeric keyboard on mobile');
assert.ok(/\.grid\.three\{grid-template-columns:repeat\(3,minmax\(0,1fr\)\)\}/.test(html), 'three-column grid');
assert.ok(/@media\(max-width:640px\)/.test(html) && /@media\(max-width:360px\)/.test(html), 'mobile stacking queries');
assert.ok(html.includes('.tool-sources li,.tool-sources a{overflow-wrap:anywhere}'), 'source titles wrap');
assert.ok(!/innerHTML|outerHTML|document\.write/.test(html), 'labels are written as text, not markup');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html), 'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/class="back"|&larr;/.test(html), 'the shell owns the back link');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
assert.equal(markupIds.size, [...html.matchAll(/\sid="([^"]+)"/g)].length, 'no duplicate static ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
for (const id of requestedIds) {
  assert.ok(markupIds.has(id) || /^in-(flow|influentBod|volume|mlss|volatile|wasteFlow|wasteConc|effluentTss|targetSrt)$/.test(id), 'script looks up a missing element id: ' + id);
}
for (const id of ['sludge-form', 'err', 'out', 'fm-value', 'fm-sub', 'rows', 'notes', 'reset', 'help']) {
  assert.ok(markupIds.has(id), 'static element exists: ' + id);
}
for (const key of ['flow', 'influentBod', 'volume', 'mlss', 'volatile', 'wasteFlow', 'wasteConc', 'effluentTss', 'targetSrt']) {
  assert.ok(new RegExp('<label for="in-' + key + '">').test(html), 'the ' + key + ' field is labelled');
  assert.ok(new RegExp('id="in-' + key + '"').test(html), 'the ' + key + ' input exists');
}

console.log(`${slug}: 44 catalog cases, published Examples 4-6 anchors, 400 random cases against an independent model, limits and page contract ok`);
