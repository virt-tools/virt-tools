/* Regression checks for the CSS Spring Easing Generator: the catalog cases, the
   damped harmonic oscillator model, the CSS linear() stop list, the refusals and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'spring-easing-generator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* spring-easing-core:start */');
const endMarker = '/* spring-easing-core:end */';
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|fetch\(|localStorage|XMLHttpRequest/.test(core),
  'the core stays free of DOM, storage and network access');

const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = SpringEasingCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'CSS Spring Easing Generator');
assert.equal(record.category, 'Design', 'category');
assert.equal(record.subcategory, 'Generation', 'subcategory');
assert.equal(record.risk, 'low', 'risk');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.legacyCategory, null);
assert.equal(new Set(record.tags).size, record.tags.length, 'duplicate tags');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'duplicate aliases');
assert.ok(record.method.length > 1500, 'method documents the model and its limits');
for (const phrase of ['damped harmonic oscillator', '\u03b6 = c / (2\u221a(k\u00b7m))', 'settle time', '0.001',
  '0.4%', '128 stops', 'below 0.10', '10 s', 'pinned to 0', 'the last to 1', 'linear()']) {
  assert.ok(record.method.includes(phrase), 'method names ' + phrase);
}
assert.ok(record.guidance && record.guidance.length > 200 && record.guidance.length < 520,
  'the guidance is written out and stays short');
assert.ok(!/bearer|feedback/i.test(JSON.stringify(record)), 'no feedback identifiers');
assert.equal(record.sources.length, 3);
assert.ok(record.sources.some((source) => source.url === 'https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Values/easing-function/linear'),
  'the MDN linear() reference is cited');
assert.ok(record.sources.some((source) => source.url === 'https://www.w3.org/TR/css-easing-2/'),
  'CSS Easing Functions Level 2 is cited');
assert.ok(record.sources.some((source) => source.url === 'https://en.wikipedia.org/wiki/Damping'),
  'the damping reference is cited');
assert.ok(record.sources.every((source) => source.title.length > 40 && /^https:\/\//.test(source.url)),
  'every source carries a title and an https URL');
assert.equal(record.testCases.length, 53, 'catalog case count');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'golden').length, 18);
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'boundary').length, 12);
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'validation').length, 23);

// ---- Uniqueness: one record, one page, and nothing else claims a spring easing generator.
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1);
assert.equal(catalog.tools.filter((tool) => tool.name === record.name).length, 1);
const rivals = catalog.tools.filter((tool) => /spring[\s-]*eas|spring easing|easing generator|linear\(\) timing/i.test(
  [tool.slug, tool.name, tool.description, (tool.aliases || []).join(' ')].join(' ')));
assert.deepEqual(rivals.map((tool) => tool.slug), [slug], 'only the new record generates a spring easing');

// ---- Catalog totals and the Design count.
assert.equal(catalog.tools.length, 3153, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, 2891, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Design').length, 84, 'Design count');

const SUCCESS_KEYS = ['regime', 'dampingRatio', 'naturalHz', 'settleMs', 'overshootPct', 'stopCount',
  'maxError', 'maxErrorPct', 'headline', 'sub', 'css'];

// ---- Every catalog case replays against the page core.
for (const testCase of record.testCases) {
  const label = testCase.name;
  const want = testCase.expected;
  const input = testCase.input || {};
  if (want.error) {
    assert.throws(() => C.plan(input), (error) => {
      assert.equal(error.message, want.error, `${label}: wrong refusal`);
      assert.equal(error.code, want.code, `${label}: wrong error code`);
      return true;
    }, `${label}: expected a refusal`);
    continue;
  }
  const result = C.plan(input);
  for (const key of SUCCESS_KEYS) {
    assert.equal(result[key], want[key], `${label}: ${key}`);
  }
}

// ---- Defaults agree with the markup and the documented preset inputs.
assert.deepEqual({ ...C.DEFAULTS }, { stiffness: 200, damping: 18, mass: 1 });
const baseline = C.plan({});
assert.equal(baseline.headline, '24 stops, 0.39% max deviation');
assert.equal(baseline.sub, 'underdamped spring, damping ratio 0.636, settles in 730 ms with 7.49% overshoot');
assert.equal(baseline.regime, 'underdamped');
assert.equal(baseline.dampingRatio, 0.636);
assert.equal(baseline.naturalHz, 2.251);
assert.equal(baseline.settleMs, 730);
assert.equal(baseline.overshootPct, 7.49);
assert.equal(baseline.stopCount, 24);
assert.equal(baseline.css.startsWith('linear(0 0%, '), true);
assert.equal(baseline.css.endsWith(', 1 100%)'), true);
assert.match(html, /id="stiffness"[^>]*value="200"/);
assert.match(html, /id="damping"[^>]*value="18"/);
assert.match(html, /id="mass"[^>]*value="1"/);

// ---- Independently integrate the same initial-value problem with RK4.
function rk4(k, c, m, tmax, steps) {
  let y = -1, v = 0;
  const h = tmax / steps;
  for (let i = 0; i < steps; i++) {
    const k1y = v, k1v = -(c / m) * v - (k / m) * y;
    const k2y = v + 0.5 * h * k1v, k2v = -(c / m) * (v + 0.5 * h * k1v) - (k / m) * (y + 0.5 * h * k1y);
    const k3y = v + 0.5 * h * k2v, k3v = -(c / m) * (v + 0.5 * h * k2v) - (k / m) * (y + 0.5 * h * k2y);
    const k4y = v + h * k3v, k4v = -(c / m) * (v + h * k3v) - (k / m) * (y + h * k3y);
    y += h * (k1y + 2 * k2y + 2 * k3y + k4y) / 6;
    v += h * (k1v + 2 * k2v + 2 * k3v + k4v) / 6;
  }
  return 1 + y;
}
const rkCases = [
  [200, 18, 1], [180, 8, 1], [100, 20, 1], [100, 19.9, 1], [100, 20.1, 1],
  [120, 60, 1], [200, 100, 1], [10000, 100, 1], [1, 2, 1]
];
for (const [k, c, m] of rkCases) {
  const report = C.plan({ stiffness: k, damping: c, mass: m });
  const T = report.settleSeconds;
  for (let i = 1; i <= 20; i++) {
    const t = T * i / 20;
    const want = rk4(k, c, m, t, 3000);
    const got = C.displacementAt(k, c, m, t);
    assert.ok(Math.abs(got - want) < 1e-6,
      `RK4 mismatch k=${k} c=${c} m=${m} t=${t}: ${got} vs ${want}`);
  }
}

// ---- Closed-form identities and the regime boundaries.
for (const t of [0.05, 0.2, 0.5, 1.0]) {
  const expected = 1 - Math.exp(-10 * t) * (1 + 10 * t);
  assert.ok(Math.abs(C.displacementAt(100, 20, 1, t) - expected) < 1e-12, 'critical formula at ' + t);
}
assert.equal(C.plan({ stiffness: 100, damping: 20, mass: 1 }).regime, 'critical');
assert.equal(C.plan({ stiffness: 100, damping: 19.9, mass: 1 }).regime, 'underdamped');
assert.equal(C.plan({ stiffness: 100, damping: 20.1, mass: 1 }).regime, 'overdamped');
assert.equal(C.plan({ stiffness: 100, damping: 19.9, mass: 1 }).overshootPct, 0);
assert.equal(C.plan({ stiffness: 100, damping: 20.1, mass: 1 }).overshootPct, 0);
assert.equal(C.plan({ stiffness: 100, damping: 10, mass: 1 }).overshootPct, 16.3);
assert.equal(C.plan({ stiffness: 100, damping: 10, mass: 1 }).dampingRatio, 0.5);
assert.equal(C.plan({ stiffness: 100, damping: 10, mass: 1 }).naturalHz, 1.592);

// First peak of a 0.5-damped spring is about 1.163 of the travel, and a 0.1-damped spring about 1.729.
for (const [k, c, m, peak] of [[100, 10, 1, 1.16303], [100, 2, 1, 1.72923]]) {
  const report = C.plan({ stiffness: k, damping: c, mass: m });
  let max = 0;
  for (let i = 0; i <= 4000; i++) max = Math.max(max, C.displacementAt(k, c, m, report.settleSeconds * i / 4000));
  assert.ok(Math.abs(max - peak) < 0.0015, `first peak for k=${k}: ${max} vs ${peak}`);
}
for (const [k, c, m] of [[100, 20, 1], [120, 60, 1]]) {
  const report = C.plan({ stiffness: k, damping: c, mass: m });
  let max = 0;
  for (let i = 0; i <= 4000; i++) max = Math.max(max, C.displacementAt(k, c, m, report.settleSeconds * i / 4000));
  assert.ok(max <= 1 + 1e-12, 'no overshoot when the damping ratio is at least one');
}

// ---- The settle time is the last exit from the 0.1% band and stays inside it afterwards.
for (const [k, c, m] of [[200, 18, 1], [100, 20, 1], [120, 60, 1], [100, 2, 1]]) {
  const report = C.plan({ stiffness: k, damping: c, mass: m });
  const T = report.settleSeconds;
  for (let i = 0; i <= 60; i++) {
    const t = T * (1 + i / 30);
    assert.ok(Math.abs(C.displacementAt(k, c, m, t) - 1) <= 0.001 + 1e-9,
      `escaped the settle band after T for k=${k} at ${t}`);
  }
  let before = 0;
  for (let i = 0; i <= 100; i++) before = Math.max(before, Math.abs(C.displacementAt(k, c, m, T * 0.99 * i / 100) - 1));
  assert.ok(before > 0.001, 'the response is still outside the 0.1% band before the settle time');
}

// ---- CSS linear() output: syntax, ordering, exact endpoints and reconstruction error.
function parseCss(css) {
  assert.ok(css.startsWith('linear(') && css.endsWith(')'), 'linear() wrapper');
  const body = css.slice('linear('.length, -1);
  const stops = body.split(', ').map((part) => {
    const match = /^(-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?)%$/.exec(part);
    assert.ok(match, 'stop syntax: ' + part);
    assert.ok(!(match[1].split('.')[1] || '').length || match[1].split('.')[1].length <= 4, 'value decimals: ' + part);
    assert.ok(!(match[2].split('.')[1] || '').length || match[2].split('.')[1].length <= 2, 'percent decimals: ' + part);
    return { value: Number(match[1]), percent: Number(match[2]) };
  });
  return stops;
}
function evalStops(stops, percent) {
  if (percent <= stops[0].percent) return stops[0].value;
  for (let i = 1; i < stops.length; i++) {
    if (percent <= stops[i].percent) {
      const a = stops[i - 1], b = stops[i];
      return a.value + (b.value - a.value) * (percent - a.percent) / (b.percent - a.percent);
    }
  }
  return stops[stops.length - 1].value;
}
for (const testCase of record.testCases) {
  if (testCase.expected.error) continue;
  const result = C.plan(testCase.input || {});
  const stops = parseCss(result.css);
  assert.equal(stops.length, result.stopCount, testCase.name + ': stop count');
  assert.ok(stops.length <= C.MAX_STOPS, testCase.name + ': stop cap');
  assert.equal(stops[0].value, 0, testCase.name + ': starts at 0');
  assert.equal(stops[0].percent, 0, testCase.name + ': starts at 0%');
  assert.equal(stops[stops.length - 1].value, 1, testCase.name + ': ends at 1');
  assert.equal(stops[stops.length - 1].percent, 100, testCase.name + ': ends at 100%');
  for (let i = 1; i < stops.length; i++) {
    assert.ok(stops[i].percent > stops[i - 1].percent, testCase.name + ': percentages increase at ' + i);
  }
  const input = testCase.input || {};
  const k = Number(input.stiffness !== undefined ? input.stiffness : C.DEFAULTS.stiffness);
  const c = Number(input.damping !== undefined ? input.damping : C.DEFAULTS.damping);
  const m = Number(input.mass !== undefined ? input.mass : C.DEFAULTS.mass);
  const T = result.settleSeconds;
  let maxError = 0;
  for (let i = 0; i <= 2000; i++) {
    const percent = i / 20;
    const exact = C.displacementAt(k, c, m, T * percent / 100);
    const approx = evalStops(stops, percent);
    maxError = Math.max(maxError, Math.abs(exact - approx));
  }
  assert.ok(maxError <= 0.0045, testCase.name + ': reconstruction error ' + maxError);
  assert.ok(Math.abs(maxError - result.maxError) <= 0.0006,
    testCase.name + ': reported maxError ' + result.maxError + ' vs dense ' + maxError);
}

// ---- Refusals carry a stable error code and a useful message.
const errorCases = [
  [{ stiffness: '', damping: 18, mass: 1 }, 'empty-stiffness', 'Enter a stiffness value.'],
  [{ stiffness: 200, damping: '', mass: 1 }, 'empty-damping', 'Enter a damping value.'],
  [{ stiffness: 200, damping: 18, mass: '' }, 'empty-mass', 'Enter a mass value.'],
  [{ stiffness: 'x', damping: 18, mass: 1 }, 'invalid-stiffness', 'Stiffness must be a number.'],
  [{ stiffness: 200, damping: '1,8', mass: 1 }, 'invalid-damping', 'Damping must be a number.'],
  [{ stiffness: 200, damping: 18, mass: '1e3' }, 'invalid-mass', 'Mass must be a number.'],
  [{ stiffness: 0.5, damping: 18, mass: 1 }, 'range-stiffness', 'Stiffness must be between 1 and 10000 N/m.'],
  [{ stiffness: 200, damping: 0.05, mass: 1 }, 'range-damping', 'Damping must be between 0.1 and 1000 N\u00b7s/m.'],
  [{ stiffness: 200, damping: 18, mass: 101 }, 'range-mass', 'Mass must be between 0.01 and 100 kg.'],
  [{ stiffness: 100, damping: 1, mass: 1 }, 'too-oscillatory',
    'The damping ratio is 0.0500; at least 0.10 is needed to sample this spring into 128 CSS stops.'],
  [{ stiffness: 1, damping: 1, mass: 1 }, 'too-slow',
    'These values take longer than 10 s to settle; raise the stiffness or damping.']
];
for (const [input, code, message] of errorCases) {
  assert.throws(() => C.plan(input), (error) => {
    assert.equal(error.code, code);
    assert.equal(error.message, message);
    return true;
  }, 'refusal for ' + JSON.stringify(input));
}
// Just below the sampling floor still names the true ratio, and just above it works.
assert.throws(() => C.plan({ stiffness: 100, damping: 1.99, mass: 1 }), (error) =>
  error.code === 'too-oscillatory' && error.message.includes('0.0995;'));
assert.equal(C.plan({ stiffness: 100, damping: 2, mass: 1 }).regime, 'underdamped');

// ---- Page contract: one h1, labelled controls, a live result and no remote assets.
assert.equal((html.match(/<h1>/g) || []).length, 1, 'one h1');
for (const id of ['preset', 'stiffness', 'damping', 'mass']) {
  assert.ok(html.includes(`id="${id}"`), `control ${id} exists`);
  assert.ok(new RegExp(`<label[^>]*for="${id}"`).test(html), `label for ${id}`);
}
assert.equal((html.match(/<option value=/g) || []).length, 5, 'five presets');
assert.ok(/id="out"[^>]*aria-live="polite"/.test(html), 'the result is announced');
assert.ok(/id="err" role="alert"/.test(html), 'the error is an alert');
assert.ok(html.includes('min-height:44px'), 'controls keep a 44 px touch target');
assert.ok(!/https?:\/\/(?!www\.w3\.org\/2000\/svg)/.test(html), 'no remote assets or links in the page');
assert.ok(html.includes('<script src="/assets/app.js"></script>'), 'the shared shell loads');
assert.ok(!/onclick=/.test(html), 'no inline event handlers');
assert.equal((html.match(/<div class="tool-header">/g) || []).length, 1, 'one tool header');
assert.ok(!/class="back"/.test(html), 'the shell injects the breadcrumb, so the page adds no back link');
assert.ok(fs.existsSync(path.join(root, 'frontend/assets/tool-meta', slug + '.json')), 'tool metadata generated');
const meta = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-meta', slug + '.json'), 'utf8'));
assert.equal(meta.slug, slug);
assert.equal(meta.category, 'Design');
assert.equal(meta.testCaseCount, 53, 'the metadata carries every catalog case');
assert.equal(meta.guidance, record.guidance, 'the metadata mirrors the record guidance');
assert.ok(meta.related.length >= 3, 'related tools are generated for the neighbourhood');
assert.equal(meta.sources.length, 3, 'the metadata carries all three sources');

console.log('spring-easing-generator: 53 catalog cases, the RK4 reference, settle and CSS stop checks pass');
