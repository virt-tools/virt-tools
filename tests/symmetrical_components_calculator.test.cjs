/* Regression checks for the symmetrical-components core and its catalog cases. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'symmetrical-components-calculator';
const html = fs.readFileSync(path.join(root, `frontend/tools/${slug}/index.html`), 'utf8');
const start = html.indexOf('/* symmetrical-components-core:start */');
const end = html.indexOf('/* symmetrical-components-core:end */');
assert.ok(start > -1 && end > start, 'symmetrical-components core markers missing');
const core = html.slice(start, end + '/* symmetrical-components-core:end */'.length);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = SymmetricalComponentsCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const matches = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(matches.length, 1, 'catalog slug must exist exactly once');
const entry = matches[0];

const run = (input) => C.build({ ...C.DEFAULTS, ...input });
const failure = (input) => {
  try {
    run(input);
  } catch (error) {
    return error.message;
  }
  return null;
};
const near = (actual, expected, label, eps = 1e-9) => {
  assert.ok(
    Math.abs(actual - expected) <= eps * Math.max(1, Math.abs(expected)),
    `${label}: expected ${expected}, got ${actual}`
  );
};

// --- Independent reference: solve the phase-to-sequence matrix, not the closed forms. ---
const A = { re: -0.5, im: Math.sqrt(3) / 2 };
const A2 = { re: -0.5, im: -Math.sqrt(3) / 2 };
const cmul = (p, q) => ({ re: p.re * q.re - p.im * q.im, im: p.re * q.im + p.im * q.re });
const cadd = (p, q) => ({ re: p.re + q.re, im: p.im + q.im });
const csub = (p, q) => ({ re: p.re - q.re, im: p.im - q.im });
const cscale = (p, k) => ({ re: p.re * k, im: p.im * k });
const cdiv = (p, q) => {
  const d = q.re * q.re + q.im * q.im;
  return { re: (p.re * q.re + p.im * q.im) / d, im: (p.im * q.re - p.re * q.im) / d };
};
const cabs = (p) => Math.hypot(p.re, p.im);
function solve3(M, b) {
  const n = 3;
  const W = M.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    for (let r = col + 1; r < n; r += 1) {
      if (cabs(W[r][col]) > cabs(W[pivot][col])) pivot = r;
    }
    [W[col], W[pivot]] = [W[pivot], W[col]];
    for (let r = col + 1; r < n; r += 1) {
      const f = cdiv(W[r][col], W[col][col]);
      for (let c = col; c <= n; c += 1) W[r][c] = csub(W[r][c], cmul(f, W[col][c]));
    }
  }
  const x = [{ re: 0, im: 0 }, { re: 0, im: 0 }, { re: 0, im: 0 }];
  for (let i = n - 1; i >= 0; i -= 1) {
    let s = W[i][n];
    for (let c = i + 1; c < n; c += 1) s = csub(s, cmul(W[i][c], x[c]));
    x[i] = cdiv(s, W[i][i]);
  }
  return x;
}
const ONE = { re: 1, im: 0 };
// Q maps sequences to phases (Va = S0 + S1 + S2, Vb = S0 + a^2 S1 + a S2, Vc = S0 + a S1 + a^2 S2),
// and its inverse is a third of the forward matrix, so solving Q s = z yields [S0, S1, S2].
const M_FORWARD = [
  [ONE, ONE, ONE],
  [ONE, A2, A],
  [ONE, A, A2],
];
const M_INVERSE = [
  [ONE, ONE, ONE],
  [ONE, A2, A],
  [ONE, A, A2],
];
const phasor = (m, deg) => {
  const r = (deg * Math.PI) / 180;
  return { re: m * Math.cos(r), im: m * Math.sin(r) };
};
const oracle = (mode, m, d) => {
  const z = [0, 1, 2].map((i) => phasor(m[i], d[i]));
  if (mode === 'p2s') {
    const s = solve3(M_FORWARD, z);
    return { seq: s, out: s };
  }
  const out = M_INVERSE.map((row) => cadd(cadd(cmul(row[0], z[0]), cmul(row[1], z[1])), cmul(row[2], z[2])));
  return { seq: z, out };
};

// --- Documented anchors. ---
// Default: 100, 95 and 105 at 0, -120 and 120 degrees.
const defaults = run({});
assert.equal(defaults.mode, 'p2s');
near(defaults.s0Mag, Math.sqrt(100 / 12), 'default zero sequence magnitude', 1e-12);
near(defaults.s0Ang, 90, 'default zero sequence angle', 1e-12);
near(defaults.s1Mag, 100, 'default positive sequence magnitude', 1e-12);
near(defaults.s1Ang, 0, 'default positive sequence angle', 1e-12);
near(defaults.s2Mag, Math.sqrt(100 / 12), 'default negative sequence magnitude', 1e-12);
near(defaults.s2Ang, -90, 'default negative sequence angle', 1e-12);
near(defaults.residual, 3 * Math.sqrt(100 / 12), 'default residual', 1e-12);
near(defaults.unbalancePct, 100 * Math.sqrt(100 / 12) / 100, 'default unbalance', 1e-12);
assert.equal(defaults.balanced, false);
assert.equal(defaults.warningCount, 0, 'the default set is below the 5% warning level');
assert.ok(defaults.rebuildError < 1e-9, 'default round trip must close');
assert.match(defaults.summary, /Phases 100 ∠ 0°, 95 ∠ -120° and 105 ∠ 120° resolve to zero sequence 2\.887 ∠ 90°, positive sequence 100 ∠ 0° and negative sequence 2\.887 ∠ -90°\./);
assert.ok(defaults.explanation.length >= 6, 'method lines missing');
assert.ok(defaults.explanation.some((line) => line.includes('S0 = (Sa + Sb + Sc) / 3')));
assert.ok(defaults.explanation.some((line) => line.includes('S1 = (Sa + a Sb + a² Sc) / 3 = 100 ∠ 0°')));
assert.ok(defaults.explanation.some((line) => line.includes('Residual: 3 × |S0| = 8.66')));
assert.ok(defaults.explanation.some((line) => line.includes('return the entered phasors')));

// MIT chapter 4, equations 46-51: Va = V, Vb = Vc = 0 gives V0 = V1 = V2 = V / 3.
const onePhase = run({ m1: '100', a1: '0', m2: '0', a2: '0', m3: '0', a3: '0' });
near(onePhase.s0Mag, 100 / 3, 'MIT one-phase V0', 1e-12);
near(onePhase.s1Mag, 100 / 3, 'MIT one-phase V1', 1e-12);
near(onePhase.s2Mag, 100 / 3, 'MIT one-phase V2', 1e-12);
[onePhase.s0Ang, onePhase.s1Ang, onePhase.s2Ang].forEach((deg, i) => near(deg, 0, `MIT one-phase angle ${i}`, 1e-12));
near(onePhase.residual, 100, 'MIT one-phase residual', 1e-12);
assert.equal(onePhase.warningCount, 1, 'a 100% unbalance must warn');
assert.match(onePhase.warnings[0], /100% of the positive sequence/);

// MIT chapter 4, line-to-line fault: i0B = 0, i1B = -j3.33, i2B = +j3.33 gives |ia| = 0 and |ib| = |ic| = 5.77.
const lineLine = run({ mode: 's2p', m1: '0', a1: '0', m2: '3.33', a2: '-90', m3: '3.33', a3: '90' });
near(lineLine.o0Mag, 0, 'line-line ia', 1e-12);
near(lineLine.o1Mag, 3.33 * Math.sqrt(3), 'line-line |ib|', 1e-9);
near(lineLine.o2Mag, 3.33 * Math.sqrt(3), 'line-line |ic|', 1e-9);
near(Math.cos(lineLine.o1Ang * Math.PI / 180), -1, 'line-line ib opposes ia', 1e-9);
near(Math.cos(lineLine.o2Ang * Math.PI / 180), 1, 'line-line ic is in phase with ia', 1e-9);
assert.equal(lineLine.unbalancePct, 100);

// Balanced set: only the positive sequence, and the summary says so.
const balanced = run({ m1: '100', a1: '0', m2: '100', a2: '-120', m3: '100', a3: '120' });
assert.equal(balanced.balanced, true);
assert.equal(balanced.s0Mag, 0);
assert.equal(balanced.s2Mag, 0);
near(balanced.s1Mag, 100, 'balanced positive sequence', 1e-12);
assert.equal(balanced.residual, 0);
assert.equal(balanced.warningCount, 0);
assert.ok(balanced.summary.includes('The set is balanced: only the positive sequence is present.'));

// Reversed phase order is pure negative sequence, with the ratios undefined.
const reversed = run({ m1: '100', a1: '0', m2: '100', a2: '120', m3: '100', a3: '-120' });
assert.equal(reversed.s1Mag, 0);
near(reversed.s2Mag, 100, 'reversed negative sequence', 1e-12);
assert.equal(reversed.unbalancePct, null);
assert.equal(reversed.zeroSharePct, null);
assert.equal(reversed.balanced, false);
assert.equal(reversed.warningCount, 1);
assert.match(reversed.warnings[0], /positive-sequence component is zero/);

// Single-phasing: 100 at 0 and 100 at 180 with c open gives 100 / sqrt(3) at -30 and +30.
const singlePhasing = run({ m1: '100', a1: '0', m2: '100', a2: '180', m3: '0', a3: '0' });
near(singlePhasing.s0Mag, 0, 'single-phasing zero sequence', 1e-12);
near(singlePhasing.s1Mag, 100 / Math.sqrt(3), 'single-phasing positive sequence', 1e-12);
near(singlePhasing.s1Ang, -30, 'single-phasing positive sequence angle', 1e-9);
near(singlePhasing.s2Mag, 100 / Math.sqrt(3), 'single-phasing negative sequence', 1e-12);
near(singlePhasing.s2Ang, 30, 'single-phasing negative sequence angle', 1e-9);
near(singlePhasing.unbalancePct, 100, 'single-phasing unbalance', 1e-9);

// Sequence-to-phase mode and the inverse transform lines.
const rebuilt = run({ mode: 's2p', m1: '10', a1: '0', m2: '100', a2: '0', m3: '5', a3: '0' });
near(rebuilt.o0Mag, 115, 's2p phase a magnitude', 1e-12);
near(rebuilt.o0Ang, 0, 's2p phase a angle', 1e-12);
near(rebuilt.o1Mag, Math.hypot(10 - 50 - 2.5, -100 * Math.sqrt(3) / 2 + 5 * Math.sqrt(3) / 2), 's2p phase b magnitude', 1e-12);
near(rebuilt.o1Ang, Math.atan2(-100 * Math.sqrt(3) / 2 + 5 * Math.sqrt(3) / 2, 10 - 50 - 2.5) * 180 / Math.PI, 's2p phase b angle', 1e-12);
near(rebuilt.o2Mag, rebuilt.o1Mag, 's2p phase c mirrors phase b', 1e-12);
near(rebuilt.o2Ang, -rebuilt.o1Ang, 's2p phase c angle mirrors phase b', 1e-12);
near(rebuilt.residual, 30, 's2p residual', 1e-12);
near(rebuilt.unbalancePct, 5, 's2p unbalance', 1e-12);
near(rebuilt.zeroSharePct, 10, 's2p zero share', 1e-12);
assert.ok(rebuilt.explanation.some((line) => line.includes('Phase a: Sa = S0 + S1 + S2 = 115 ∠ 0°')));
assert.ok(rebuilt.explanation.some((line) => line.includes('Phase b: Sb = S0 + a² S1 + a S2')));
assert.ok(rebuilt.explanation.some((line) => line.includes('applying S0 = (Sa + Sb + Sc) / 3')));
assert.ok(rebuilt.summary.startsWith('Zero, positive and negative sequences 10 ∠ 0°, 100 ∠ 0° and 5 ∠ 0° rebuild'));

// Zero sequence alone is three equal in-phase phasors; ratios are undefined.
const zeroOnly = run({ mode: 's2p', m1: '10', a1: '0', m2: '0', a2: '0', m3: '0', a3: '0' });
near(zeroOnly.o0Mag, 10, 'zero-only phase a', 1e-12);
near(zeroOnly.o1Mag, 10, 'zero-only phase b', 1e-12);
near(zeroOnly.o2Mag, 10, 'zero-only phase c', 1e-12);
near(zeroOnly.residual, 30, 'zero-only residual', 1e-12);
assert.equal(zeroOnly.unbalancePct, null);
assert.equal(zeroOnly.zeroSharePct, null);
assert.equal(zeroOnly.warningCount, 1);

// Decimal comma and leading plus are accepted; labels follow the direction.
const comma = run({ m1: '1,5', a1: '-0,5', m2: '2', a2: '120', m3: '3', a3: '240' });
assert.equal(failure({ m1: '1,5', a1: '-0,5' }), null);
assert.ok(comma.s1Mag > 0);
near(run({ m1: '10', a1: '+45', m2: '10', a2: '45', m3: '0', a3: '0' }).s0Ang, 45, 'leading plus angle', 1e-12);
assert.deepEqual(Array.from(C.INPUT_LABELS.p2s), ['Phase a', 'Phase b', 'Phase c']);
assert.deepEqual(Array.from(C.INPUT_LABELS.s2p), ['Zero sequence', 'Positive sequence', 'Negative sequence']);
assert.deepEqual(Array.from(C.OUTPUT_LABELS.p2s), ['Zero sequence', 'Positive sequence', 'Negative sequence']);
assert.deepEqual(Array.from(C.OUTPUT_LABELS.s2p), ['Phase a', 'Phase b', 'Phase c']);

// Refusals, including the field-named messages the catalog pins.
assert.equal(failure({ m1: '' }), 'Phase a magnitude is required.');
assert.equal(failure({ a2: '' }), 'Phase b angle is required.');
assert.equal(failure({ m2: 'two' }), 'Phase b magnitude must be a number.');
assert.equal(failure({ a3: '1.2345' }), 'Phase c angle must be a number.');
assert.equal(failure({ m3: '-1' }), 'Phase c magnitude must be a number.');
assert.equal(failure({ a1: '361' }), 'Phase a angle must be from -360 to 360 degrees.');
assert.equal(failure({ a1: '-361' }), 'Phase a angle must be from -360 to 360 degrees.');
assert.equal(failure({ mode: 's2p', m1: '' }), 'Zero sequence magnitude is required.');
assert.equal(failure({ mode: 's2p', m2: '1000001' }), 'Positive sequence magnitude must be from 0 to 1000000.');
assert.equal(failure({ mode: 's2p', a3: '-361' }), 'Negative sequence angle must be from -360 to 360 degrees.');
assert.equal(failure({ m1: '0', m2: '0', m3: '0' }), 'At least one magnitude must be greater than zero.');
assert.equal(failure({ mode: 's2p', m1: '0', m2: '0', m3: '0' }), 'At least one magnitude must be greater than zero.');
assert.equal(failure({ mode: 'xy' }), 'Direction must be phase-to-sequence or sequence-to-phase.');

// --- Sweep against the matrix oracle, both directions. ---
let seed = 20261222;
const rand = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const fmtMag = (v) => v.toFixed(6);
const fmtAng = (v) => v.toFixed(3);
let compared = 0;
for (let k = 0; k < 240; k += 1) {
  const m = [0, 1, 2].map(() => (rand() < 0.12 ? 0 : Number((rand() * 5000 + 0.001).toFixed(3))));
  if (m.every((v) => v === 0)) m[0] = 1;
  const d = [0, 1, 2].map(() => Number((rand() * 720 - 360).toFixed(2)));
  const want = oracle('p2s', m, d);
  const got = run({ m1: String(m[0]), a1: String(d[0]), m2: String(m[1]), a2: String(d[1]), m3: String(m[2]), a3: String(d[2]) });
  const scale = Math.max(...m, 1);
  const gotSeq = [
    { re: got.s0Mag * Math.cos(got.s0Ang * Math.PI / 180), im: got.s0Mag * Math.sin(got.s0Ang * Math.PI / 180) },
    { re: got.s1Mag * Math.cos(got.s1Ang * Math.PI / 180), im: got.s1Mag * Math.sin(got.s1Ang * Math.PI / 180) },
    { re: got.s2Mag * Math.cos(got.s2Ang * Math.PI / 180), im: got.s2Mag * Math.sin(got.s2Ang * Math.PI / 180) },
  ];
  for (let i = 0; i < 3; i += 1) {
    assert.ok(cabs(csub(gotSeq[i], want.seq[i])) <= 1e-7 * scale, `p2s sweep ${k} S${i} ${m}/${d}`);
  }
  assert.ok(got.rebuildError <= 1e-6 * scale, `p2s rebuild error ${k}: ${got.rebuildError}`);
  assert.ok(got.s1Mag > 0, `p2s sweep ${k} expects a positive sequence`);
  near(got.unbalancePct, 100 * got.s2Mag / got.s1Mag, `p2s unbalance ${k}`, 1e-9);
  near(got.zeroSharePct, 100 * got.s0Mag / got.s1Mag, `p2s zero share ${k}`, 1e-9);
  // Round trip: feed the sequences back and recover the phases.
  const back = run({
    mode: 's2p',
    m1: fmtMag(got.s0Mag), a1: fmtAng(got.s0Ang),
    m2: fmtMag(got.s1Mag), a2: fmtAng(got.s1Ang),
    m3: fmtMag(got.s2Mag), a3: fmtAng(got.s2Ang),
  });
  const phases = [0, 1, 2].map((i) => phasor(m[i], d[i]));
  const gotPhases = [
    { mag: back.o0Mag, ang: back.o0Ang },
    { mag: back.o1Mag, ang: back.o1Ang },
    { mag: back.o2Mag, ang: back.o2Ang },
  ];
  for (let i = 0; i < 3; i += 1) {
    const z = {
      re: gotPhases[i].mag * Math.cos(gotPhases[i].ang * Math.PI / 180),
      im: gotPhases[i].mag * Math.sin(gotPhases[i].ang * Math.PI / 180),
    };
    assert.ok(cabs(csub(z, phases[i])) <= 1e-3 * scale, `s2p round trip ${k} phase ${i}`);
  }
  compared += 1;
}
// Sequence-to-phase sweep directly against the inverse matrix.
for (let k = 0; k < 120; k += 1) {
  const m = [0, 1, 2].map(() => (rand() < 0.15 ? 0 : Number((rand() * 500 + 0.01).toFixed(2))));
  if (m.every((v) => v === 0)) m[0] = 2;
  const d = [0, 1, 2].map(() => Number((rand() * 360 - 180).toFixed(2)));
  const want = oracle('s2p', m, d);
  const got = run({ mode: 's2p', m1: String(m[0]), a1: String(d[0]), m2: String(m[1]), a2: String(d[1]), m3: String(m[2]), a3: String(d[2]) });
  const scale = Math.max(...m, 1);
  const gotOut = [0, 1, 2].map((i) => ({
    re: got[`o${i}Mag`] * Math.cos(got[`o${i}Ang`] * Math.PI / 180),
    im: got[`o${i}Mag`] * Math.sin(got[`o${i}Ang`] * Math.PI / 180),
  }));
  for (let i = 0; i < 3; i += 1) {
    assert.ok(cabs(csub(gotOut[i], want.out[i])) <= 1e-7 * scale, `s2p sweep ${k} phase ${i}`);
  }
  assert.ok(got.rebuildError <= 1e-6 * scale, `s2p rebuild error ${k}`);
  compared += 1;
}
assert.ok(compared >= 300, `sweep too small: ${compared}`);

// --- Catalog case replay. ---
assert.ok(Array.isArray(entry.testCases) && entry.testCases.length > 0, 'catalog cases missing');
let golden = 0;
let boundary = 0;
let validation = 0;
for (const testCase of entry.testCases) {
  if (testCase.kind === 'validation') {
    validation += 1;
    const message = failure(testCase.input);
    assert.ok(message !== null, `${testCase.name}: expected a refusal`);
    assert.equal(message, testCase.expectedError, `${testCase.name}: wrong message`);
    continue;
  }
  if (testCase.kind === 'golden') golden += 1;
  else if (testCase.kind === 'boundary') boundary += 1;
  else assert.fail(`${testCase.name}: unknown kind ${testCase.kind}`);
  const result = run(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    assert.equal(typeof result[key], 'number', `${testCase.name} ${key} is not numeric`);
    near(result[key], expected, `${testCase.name} ${key}`, 1e-6);
  }
}
assert.equal(golden, 11);
assert.equal(boundary, 8);
assert.equal(validation, 24);
assert.equal(entry.testCases.length, 43);

// --- Static offline, accessibility and DOM-wiring contract. ---
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|navigator\.clipboard/.test(html), 'no network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'no remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'no remote styles');
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'no inline event handlers');
assert.ok(!/\beval\(|new Function/.test(html), 'no dynamic code evaluation');
assert.ok(html.includes('<form id="sc-form"'), 'form missing');
assert.ok(html.includes('aria-live="polite"'), 'live result missing');
assert.ok(html.includes('role="status"'), 'status role missing');
assert.ok(html.includes('@media(max-width:560px)'), 'mobile breakpoint missing');
assert.ok(html.includes('@media(max-width:780px)'), 'tablet breakpoint missing');
assert.ok(html.includes('min-height:44px'), '44 px controls required');
assert.ok(html.includes('max-width:none'), 'inputs must escape the shared 720 px cap');
for (const id of ['in-mode', 'in-m1', 'in-a1', 'in-m2', 'in-a2', 'in-m3', 'in-a3']) {
  assert.ok(html.includes(`id="${id}"`), `control ${id} missing`);
  assert.ok(html.includes(`for="${id}"`), `label ${id} missing`);
}
for (const id of ['preset-unbalanced', 'preset-balanced', 'preset-sequences', 'calculate', 'reset']) {
  assert.ok(html.includes(`id="${id}"`), `button ${id} missing`);
}
const ids = Array.from(html.matchAll(/\sid="([^"]+)"/g), (match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'duplicate HTML id');
for (const match of html.matchAll(/getElementById\('([^']+)'\)/g)) {
  assert.ok(ids.includes(match[1]), `script references missing id ${match[1]}`);
}
assert.ok(html.includes('src="/assets/theme-init.js"'), 'theme bootstrap missing');
assert.ok(html.includes('href="/assets/style.css"'), 'shared stylesheet missing');
assert.ok(html.includes('src="/assets/tools.js"') && html.includes('src="/assets/app.js"'), 'shared scripts missing');
// The markup must open on the core defaults, not in a validation-error state.
assert.ok(html.includes('<option value="p2s" selected>'), 'phase-to-sequence must be the default');
assert.ok(html.includes('<option value="s2p">'), 'sequence-to-phase option missing');
assert.ok(html.includes('id="in-m1" type="number" min="0" max="1000000" step="any" value="100"'), 'm1 must default to 100');
assert.ok(html.includes('id="in-m2" type="number" min="0" max="1000000" step="any" value="95"'), 'm2 must default to 95');
assert.ok(html.includes('id="in-m3" type="number" min="0" max="1000000" step="any" value="105"'), 'm3 must default to 105');
assert.ok(html.includes('id="in-a1" type="number" min="-360" max="360" step="any" value="0"'), 'a1 must default to 0');
assert.ok(html.includes('id="in-a2" type="number" min="-360" max="360" step="any" value="-120"'), 'a2 must default to -120');
assert.ok(html.includes('id="in-a3" type="number" min="-360" max="360" step="any" value="120"'), 'a3 must default to 120');
assert.equal(C.DEFAULTS.mode, 'p2s');
assert.equal(C.DEFAULTS.m2, 95);
assert.equal(C.DEFAULTS.m3, 105);

// --- Catalog record contract. ---
assert.equal(entry.name, 'Symmetrical Components Calculator');
assert.equal(entry.category, 'Electrical & Energy');
assert.equal(entry.subcategory, 'Estimation & calculation');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.reviewedAt, null);
assert.equal(entry.listed, true);
assert.equal(entry.sources.length, 3);
assert.equal(entry.sources[0].url, 'https://en.wikipedia.org/wiki/Symmetrical_components');
assert.match(entry.sources[1].url, /^https:\/\/ocw\.mit\.edu\/courses\/6-061-introduction-to-electric-power-systems-spring-2011\/.*_MIT6_061S11_ch4\.pdf$/);
assert.match(entry.sources[2].url, /^https:\/\/web\.ecs\.baylor\.edu\/faculty\/lee\/ELC4340\/.*Chapter8_GSO5\.pdf$/);
assert.ok(entry.method.includes('S0 = (Sa + Sb + Sc) / 3') && entry.method.includes('0 to 1,000,000'));
assert.ok(entry.guidance.includes('does not calculate fault currents'));
assert.equal(new Set(entry.tags).size, entry.tags.length, 'duplicate tags');
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'duplicate aliases');
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((item) => item.isDirectory()).length;
assert.ok(pageDirs >= catalog.tools.filter((tool) => tool.listed !== false).length, 'every listed tool needs a page');
const allAliases = new Map();
for (const tool of catalog.tools) {
  for (const alias of tool.aliases || []) {
    const key = alias.toLowerCase();
    if (!allAliases.has(key)) allAliases.set(key, new Set());
    allAliases.get(key).add(tool.slug);
  }
}
for (const alias of entry.aliases) {
  const owners = allAliases.get(alias.toLowerCase());
  assert.deepEqual([...owners], [slug], `alias ${alias} must belong only to ${slug}`);
}
for (const value of [entry.slug, entry.name]) {
  const key = value.toLowerCase();
  const clash = catalog.tools.filter((tool) => tool.slug !== slug
    && (tool.slug.toLowerCase() === key || tool.name.toLowerCase() === key));
  assert.equal(clash.length, 0, `${value} clashes with ${clash.map((tool) => tool.slug).join(', ')}`);
}

console.log(`symmetrical components calculator: ${compared} sweep cases, ${golden} golden, ${boundary} boundary, ${validation} validation checks passed`);
