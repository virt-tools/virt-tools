/* Regression checks for the Pi/T matching network core: its closed forms are
   verified against an independent complex-network model of the parts it
   returns, its catalog cases are replayed, and the page's offline, no-storage
   contract is asserted. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'pi-t-matching-network-designer';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* pi-t-network-core:start */');
const end = html.indexOf('/* pi-t-network-core:end */');
assert.ok(start > -1 && end > start, 'network core markers missing');
const core = html.slice(start, end + '/* pi-t-network-core:end */'.length);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = PiTNetworkCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const analyze = (input) => plain(C.analyze(input));

// ---------------------------------------------------------------- ranges
assert.equal(C.MIN_RESISTANCE, 0.5);
assert.equal(C.MAX_RESISTANCE, 10000);
assert.equal(C.MAX_RATIO, 1000);
assert.equal(C.MIN_FREQUENCY, 0.01);
assert.equal(C.MAX_FREQUENCY, 40000);
assert.equal(C.MIN_Q, 0.1);
assert.equal(C.MAX_Q, 200);
assert.equal(C.VSWR_LIMIT, 2);

// ------------------------------------------- independent network oracle
// The page returns reactances and part values; this model builds the low-pass
// network as series impedances and shunt admittances from those part values
// and evaluates it with a small complex type, so it never repeats a closed form.
const cx = (re, im) => ({ re, im });
const cadd = (a, b) => cx(a.re + b.re, a.im + b.im);
const cmul = (a, b) => cx(a.re * b.re - a.im * b.im, a.re * b.im + a.im * b.re);
const cinv = (a) => {
  const d = a.re * a.re + a.im * a.im;
  return cx(a.re / d, -a.im / d);
};
const cdiv = (a, b) => cmul(a, cinv(b));
const cabs = (a) => Math.sqrt(a.re * a.re + a.im * a.im);

function elementImpedance(kind, value, omega) {
  // A shunt element is a capacitor in the low-pass form, a series element an inductor.
  if (kind === 'shunt') return cx(0, -1 / (omega * value));
  return cx(0, omega * value);
}

function inputImpedance(result, frequencyHz) {
  const omega = 2 * Math.PI * frequencyHz;
  const source = elementImpedance(result.sourceKind, result.lowPassSource, omega);
  const middle = elementImpedance(result.middleKind, result.lowPassMiddle, omega);
  const loadEnd = elementImpedance(result.loadKind, result.lowPassLoad, omega);
  const loadOhms = cx(result.loadResistance, 0);
  const load = result.loadKind === 'shunt' ? cinv(cadd(cinv(loadOhms), cinv(loadEnd))) : cadd(loadOhms, loadEnd);
  if (result.sourceKind === 'shunt') return cinv(cadd(cinv(source), cinv(cadd(middle, load))));
  return cadd(source, cinv(cadd(cinv(middle), cinv(load))));
}

function vswr(result, frequencyHz) {
  const z = inputImpedance(result, frequencyHz);
  const source = cx(result.sourceResistance, 0);
  const gamma = cabs(cdiv(cadd(z, cx(-source.re, 0)), cadd(z, source)));
  return (1 + gamma) / (1 - gamma);
}

// The published virtual-resistance example: 50 ohm to 500 ohm with Q = 10.
// Steer, Fundamentals of Microwave and RF Design, 10.6: Rv = 500 / 101 = 4.95,
// the low-side section runs at sqrt(50 / 4.95 - 1) = 3.017, so its shunt
// reactance is 50 / 3.017 = 16.6 and the two series parts add to 64.4.
const worked = analyze({ source: '50', load: '500', frequency: '14', q: '10', topology: 'pi' });
assert.ok(Math.abs(worked.virtualResistanceOhms - 4.9505) < 1e-3, 'Rv is Rhigh / (Q^2 + 1)');
assert.ok(Math.abs(worked.reactanceSourceOhms - 16.575) < 2e-2, 'low-side shunt reactance');
assert.ok(Math.abs(worked.reactanceMiddleOhms - 64.439) < 2e-2, 'series reactances add');
assert.ok(Math.abs(worked.reactanceLoadOhms - 50) < 1e-6, 'high-side shunt reactance is Rhigh / Q');
assert.ok(Math.abs(worked.qHigh - 10) < 1e-9 && Math.abs(worked.qLow - 3.0166) < 1e-3, 'section Qs');

// Every design, fixed and swept, must be matched by the parts it reports.
const designs = [
  ['pi', 50, 200, 14, 5], ['pi', 50, 500, 14, 10], ['pi', 50, 12.5, 144.5, 8], ['pi', 200, 50, 7, 3],
  ['pi', 50, 50, 14, 2], ['pi', 75, 300, 1.8, 4], ['pi', 10, 600, 28, 12], ['pi', 600, 10, 3.5, 12],
  ['tee', 50, 200, 14, 5], ['tee', 50, 500, 14, 10], ['tee', 75, 300, 3.5, 4], ['tee', 10, 50, 50, 6],
  ['tee', 50, 50, 3, 1], ['tee', 300, 12.5, 432, 6], ['tee', 12.5, 300, 1.8, 9], ['tee', 50, 200, 145, 40]
];
let checkedEdges = 0;
for (const [topology, rs, rl, mhz, q] of designs) {
  const result = analyze({ source: String(rs), load: String(rl), frequency: String(mhz), q: String(q), topology });
  const f0 = mhz * 1e6;
  const z = inputImpedance(result, f0);
  // The reported parts carry six significant figures, so the rebuilt network is
  // matched to about 1e-6 relative rather than exactly.
  const mismatch = Math.abs(z.re - rs) / rs;
  assert.ok(mismatch < 2e-5, `${topology} ${rs}->${rl} @${mhz}: Zin ${z.re} is not ${rs}`);
  assert.ok(Math.abs(z.im) <= rs * 5e-4, `${topology} ${rs}->${rl} @${mhz}: reactance left ${z.im}`);
  assert.ok(Math.abs(vswr(result, f0) - 1) < 1e-4, `${topology} ${rs}->${rl} @${mhz}: VSWR at f0 is not 1`);
  // The band edges the page reports must sit on VSWR 2, and the band contains f0.
  if (result.matchBandLowMHz !== null) {
    assert.ok(Math.abs(vswr(result, result.matchBandLowMHz * 1e6) - 2) < 0.01, 'low band edge is not VSWR 2');
    assert.ok(result.matchBandLowMHz < mhz, 'low edge is below f0');
    checkedEdges += 1;
  }
  if (result.matchBandHighMHz !== null) {
    assert.ok(Math.abs(vswr(result, result.matchBandHighMHz * 1e6) - 2) < 0.01, 'high band edge is not VSWR 2');
    assert.ok(result.matchBandHighMHz > mhz, 'high edge is above f0');
    checkedEdges += 1;
  }
  // A shunt part of a Pi sits at the ports, a series part of a T does too.
  assert.equal(result.sourceKind, topology === 'pi' ? 'shunt' : 'series');
  assert.equal(result.loadKind, result.sourceKind);
  assert.equal(result.middleKind, topology === 'pi' ? 'series' : 'shunt');
  // Reactances and parts must agree: L = X / omega, C = 1 / (omega X).
  const omega = 2 * Math.PI * f0;
  const expectPart = (kind, reactance, value) => {
    const want = kind === 'shunt' ? 1 / (omega * reactance) : reactance / omega;
    assert.ok(Math.abs(value - want) / want < 1e-5, `part value off: ${kind} ${value} vs ${want}`);
  };
  expectPart(result.sourceKind, result.reactanceSourceOhms, result.lowPassSource);
  expectPart(result.middleKind, result.reactanceMiddleOhms, result.lowPassMiddle);
  expectPart(result.loadKind, result.reactanceLoadOhms, result.lowPassLoad);
  // The high-pass form swaps every element.
  const hp = (kind, reactance, value) => {
    const want = kind === 'shunt' ? reactance / omega : 1 / (omega * reactance);
    assert.ok(Math.abs(value - want) / want < 1e-5, 'high-pass part off');
  };
  hp(result.sourceKind, result.reactanceSourceOhms, result.highPassSource);
  hp(result.middleKind, result.reactanceMiddleOhms, result.highPassMiddle);
  hp(result.loadKind, result.reactanceLoadOhms, result.highPassLoad);
}
// 32 edges across the sixteen designs, minus the equal-port T whose flat low
// end never reaches VSWR 2 (a Pi or T between equal resistances is transparent
// at DC, so only its upper crossing exists).
assert.equal(checkedEdges, 31, 'band edges found across the swept designs');

// Equal terminations are legal: the Pi becomes a band-pass style match, not a refusal.
const equal = analyze({ source: '50', load: '50', frequency: '14', q: '2', topology: 'pi' });
assert.equal(equal.minimumQ, 0);
assert.ok(Math.abs(equal.virtualResistanceOhms - 10) < 1e-9, 'Rv for equal terminations is R / (Q^2 + 1)');
assert.ok(equal.matchBandwidthMHz > 0, 'an equal-resistance Pi has a finite band');

// A T network with equal ports at a low Q has no upper crossing inside the sweep.
const flat = analyze({ source: '50', load: '50', frequency: '14', q: '0.1', topology: 'tee' });
assert.equal(flat.matchBandLowMHz, null);
assert.equal(flat.matchBandwidthMHz, null);
assert.ok(flat.matchBandHighMHz > 14, 'the T still leaves its flat region above f0');

// Higher Q must narrow the band in both topologies.
for (const topology of ['pi', 'tee']) {
  const low = analyze({ source: '50', load: '200', frequency: '14', q: '3', topology });
  const high = analyze({ source: '50', load: '200', frequency: '14', q: '12', topology });
  assert.ok(high.matchBandwidthMHz < low.matchBandwidthMHz, `${topology}: higher Q narrows the band`);
}

// Just above the minimum Q the third element is small: the low-side section Q
// collapses toward zero while the high-side shunt stays at Rhigh / Q.
const nearMin = analyze({ source: '50', load: '200', frequency: '14', q: '1.7325', topology: 'pi' });
assert.ok(nearMin.virtualResistanceOhms < 50 && nearMin.virtualResistanceOhms > 49.9, 'Rv approaches the low termination');
assert.ok(nearMin.qLow < 0.1 * nearMin.qHigh, 'the low-side section Q collapses');
assert.ok(Math.abs(nearMin.reactanceLoadOhms - 200 / 1.7325) < 1e-3, 'high-side shunt stays Rhigh / Q');

// Validation: each refusal names the field and the limit.
const base = { source: '50', load: '200', frequency: '14', q: '5', topology: 'pi' };
const withField = (patch) => Object.assign({}, base, patch);
assert.throws(() => C.analyze(withField({ source: '' })), /Enter the source resistance in ohms, for example 50\./);
for (const bad of ['abc', '50,5', '5e1']) {
  assert.throws(() => C.analyze(withField({ source: bad })), /source resistance must be a number of ohms such as 50 or 75/, bad);
}
for (const bad of ['0.4', '0', '12000']) {
  assert.throws(() => C.analyze(withField({ source: bad })), /source resistance must be between 0.5 and 10,000/, bad);
}
assert.throws(() => C.analyze(withField({ load: '' })), /Enter the load resistance in ohms, for example 200\./);
assert.throws(() => C.analyze(withField({ load: '0.49' })), /load resistance must be between 0.5 and 10,000/);
assert.throws(() => C.analyze(withField({ frequency: '' })), /Enter the frequency in MHz, for example 14\./);
assert.throws(() => C.analyze(withField({ frequency: '50000' })), /frequency must be between 0.01 and 40,000 MHz/);
assert.throws(() => C.analyze(withField({ q: '' })), /Enter the loaded Q, for example 5\./);
assert.throws(() => C.analyze(withField({ q: '0.05' })), /loaded Q must be between 0.1 and 200/);
assert.throws(() => C.analyze(withField({ q: '250' })), /loaded Q must be between 0.1 and 200/);
assert.throws(() => C.analyze(withField({ q: '1.7' })), /below the 1\.732 minimum for a 4 : 1 ratio/);
assert.throws(() => C.analyze(withField({ q: '1.732' })), /below the 1\.732 minimum|at or below the 1\.732 minimum/);
assert.throws(() => C.analyze(withField({ topology: 'zeta' })), /Choose the Pi or the T topology\./);
assert.throws(() => C.analyze(withField({ source: '0.5', load: '1000' })), /too extreme for a three-element match/);
// The largest legal ratio still designs, at the Q its minimum demands.
const wide = analyze({ source: '0.5', load: '500', frequency: '10', q: '32', topology: 'pi' });
assert.ok(Math.abs(wide.ratio - 1000) < 1e-9);
assert.ok(Math.abs(inputImpedance(wide, 10e6).re - 0.5) < 1e-5, '1000 : 1 still matches');

// ------------------------------------------------------- page contract
assert.ok(!/https?:\/\//.test(html), 'page references an external URL');
assert.ok(!/localStorage|sessionStorage|indexedDB|fetch\(|XMLHttpRequest|WebSocket/.test(html), 'page uses storage or network APIs');
assert.ok(!/\son[a-z]+\s*=/i.test(html.replace(/<script[\s\S]*?<\/script>/g, '')), 'page uses inline event handlers');
assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(html), 'page injects markup strings');
assert.ok(!/\beval\(|new Function/.test(html), 'page evaluates strings');
assert.ok(!/<h2[^>]*>\s*Sources/i.test(html), 'page does not hardcode a sources panel');
assert.ok(/<form id="design-form"/.test(html), 'page has a form');
assert.ok(/type="submit"/.test(html), 'page has a submit button');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/<option value="pi" selected>/.test(html), 'Pi is the default topology');
assert.ok(/<option value="tee">/.test(html), 'the T topology can be chosen');
for (const control of ['source', 'load', 'frequency', 'q', 'topology']) {
  assert.ok(new RegExp(`<label class="f" for="${control}">`).test(html), `${control} is labelled`);
}
assert.ok(/min-height:44px/.test(html), 'controls keep a 44 px target');
assert.ok(/button:focus,\.actions button:focus-visible|button:focus\b/.test(html), 'buttons carry a focus ring');
// The markup defaults must open the page on a working design.
const defaults = analyze({ source: '50', load: '200', frequency: '14', q: '5', topology: 'pi' });
assert.ok(defaults.lowPassMiddle > 0 && defaults.matchBandwidthMHz > 0, 'default state designs a network');

// ---------------------------------------------- catalog record + replay
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const matches = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(matches.length, 1, 'the slug appears exactly once');
const record = matches[0];
assert.equal(record.name, 'Pi and T Matching Network Designer');
assert.equal(record.category, 'Communications Engineering');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.ok(record.method.includes('browser'), 'method documents local execution');
assert.ok(record.sources.length >= 1 && record.sources.every((source) => /^https?:\/\//.test(source.url || '')), 'sources carry http(s) urls');
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(record.testCases.length, 25, 'catalog case count');
assert.equal(kinds('golden'), 10, 'ten golden cases');
assert.equal(kinds('boundary'), 6, 'six boundary cases');
assert.equal(kinds('validation'), 9, 'nine validation cases');

const close = (actual, expected, label) => {
  const tolerance = Math.max(Math.abs(expected) * 1e-4, 1e-14);
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} vs ${expected}`);
};
let numbers = 0;
for (const testCase of record.testCases) {
  const { input, expected } = testCase;
  if (expected.error) {
    assert.throws(
      () => C.analyze(input),
      new RegExp(expected.error.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
      testCase.name
    );
    continue;
  }
  const result = analyze(input);
  for (const [key, value] of Object.entries(expected)) {
    if (value === null) {
      assert.equal(result[key], null, `${testCase.name} ${key}`);
    } else if (typeof value === 'number') {
      close(result[key], value, `${testCase.name} ${key}`);
      numbers += 1;
    } else {
      assert.equal(result[key], value, `${testCase.name} ${key}`);
    }
  }
}

console.log('pi-t-matching-network-designer: all checks passed ('
  + record.testCases.length + ' catalog cases, ' + designs.length + ' oracle designs, '
  + numbers + ' numeric assertions)');
