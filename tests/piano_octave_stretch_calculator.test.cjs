/* Regression checks for the piano octave stretch calculator: partials taken from
   the stiff-string dispersion relation rather than the page's B coefficient,
   octave widths solved from those partials, catalog replay and the page's
   accessible, offline contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const slug = 'piano-octave-stretch-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* piano-stretch-core:start */';
const endMarker = '/* piano-stretch-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'stretch core markers missing');
const core = html.slice(start, end + endMarker.length);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = PianoStretchCore;', sandbox);
const C = sandbox.module.exports;
const defaults = { length: '500', diameter: '0.9', tension: '967', match: '4:2' };
const closeTo = (actual, expected, label, epsilon = 1e-9) => assert.ok(
  Math.abs(actual - expected) <= epsilon * Math.max(1, Math.abs(expected)),
  `${label}: ${actual} vs ${expected}`);

const E = 200e9;
const RHO = 7850;
const L2 = Math.LN2;
const cents = (ratio) => 1200 * Math.log(ratio) / L2;
// Independent model: the stiff-string wave equation gives
// omega^2 = (T k^2 + E I k^4) / mu for k = n pi / L, so every partial is
// computed without ever forming the page's B coefficient.
function dispersion(input) {
  const value = { ...defaults, ...(input || {}) };
  const length = Number(value.length);
  const diameter = Number(value.diameter);
  const tension = Number(value.tension);
  const L = length / 1000;
  const d = diameter / 1000;
  const area = Math.PI * d * d / 4;
  const mu = RHO * area;
  const inertia = Math.PI * Math.pow(d, 4) / 64;
  const partial = (n) => {
    const k = n * Math.PI / L;
    return Math.sqrt((tension * k * k + E * inertia * Math.pow(k, 4)) / mu) / (2 * Math.PI);
  };
  const ideal = Math.sqrt(tension / mu) / (2 * L);
  // B recovered from the partial ratio, not from the closed form.
  const b = (Math.pow(partial(2) / (2 * ideal), 2) - 1) / 4;
  const partials = [];
  for (let n = 1; n <= 8; n += 1) {
    partials.push({ n, frequency: partial(n), cents: cents(partial(n) / (n * ideal)) });
  }
  const octaves = [[2, 1], [4, 2], [6, 3]].map(([lo, up]) => {
    // up * fu * r(up) = lo * ideal * r(lo) with r(n) = partial(n) / (n * ideal),
    // so the upper fundamental is ideal * partial(lo) / partial(up).
    const frequency = ideal * partial(lo) / partial(up);
    return { id: `${lo}:${up}`, lowerPartial: lo, upperPartial: up, frequency, cents: cents(frequency / (2 * ideal)) };
  });
  return {
    frequency: partial(1),
    idealFrequency: ideal,
    linearDensity: mu,
    waveSpeed: Math.sqrt(tension / mu),
    inharmonicity: b,
    partials,
    octaves,
    octave21Cents: octaves[0].cents,
    octave42Cents: octaves[1].cents,
    octave63Cents: octaves[2].cents,
  };
}

const calculate = (input) => C.analyze({ ...defaults, ...(input || {}) });
const failure = (input) => {
  try { calculate(input); } catch (error) { return error.message; }
  return null;
};
function checkExpected(result, expected, label) {
  for (const [key, value] of Object.entries(expected)) {
    if (typeof value === 'number') closeTo(result[key], value, `${label} ${key}`);
    else assert.equal(result[key], value, `${label} ${key}`);
  }
}

const base = calculate({});
assert.equal(base.match, '4:2');
assert.equal(base.stretchCents, base.octave42Cents);
assert.equal(base.noteName, 'A4');
assert.equal(base.noteMidi, 69);
assert.equal(base.partials.length, 8);
assert.equal(base.octaves.length, 3);
assert.deepEqual(Array.from(base.octaves, (entry) => entry.id), ['2:1', '4:2', '6:3']);
assert.ok(base.octaves[0].selected === false && base.octaves[1].selected === true);
assert.equal(base.stretchNoteName, 'A5');
assert.ok(base.frequency > base.idealFrequency, 'a stiff string sounds above its ideal fundamental');
// The three octave types must widen in order for any positive B.
assert.ok(base.octave21Cents < base.octave42Cents && base.octave42Cents < base.octave63Cents);
// Partial offsets rise with the partial number and start at 600 log2(1 + B).
closeTo(base.partial1Cents, 600 * Math.log(1 + base.inharmonicity) / L2, 'partial 1 offset');
for (let index = 1; index < base.partials.length; index += 1) {
  assert.ok(base.partials[index].cents > base.partials[index - 1].cents, 'partial offsets must rise');
  closeTo(base.partials[index].frequency, (index + 1) * base.idealFrequency *
    Math.sqrt(1 + base.inharmonicity * (index + 1) ** 2), `partial ${index + 1}`);
}
// A selected match moves only the headline, never the tables.
for (const match of ['2:1', '4:2', '6:3']) {
  const chosen = calculate({ ...defaults, match });
  const table = base.octaves.find((entry) => entry.id === match);
  closeTo(chosen.stretchCents, table.cents, `${match} headline`);
  closeTo(chosen.stretchFrequency, table.frequency, `${match} frequency`);
  assert.equal(chosen.octaves.filter((entry) => entry.selected).length, 1);
}

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const matches = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(matches.length, 1, 'catalog slug must exist exactly once');
const entry = matches[0];
assert.equal(entry.name, 'Piano Octave Stretch Calculator');
assert.equal(entry.category, 'Music');
assert.equal(entry.subcategory, 'Estimation & calculation');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.reviewedAt, null);
assert.equal(entry.listed, true);
assert.equal(entry.legacyCategory, null);
assert.equal(new Set(entry.tags).size, entry.tags.length, 'duplicate tags');
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'duplicate aliases');
assert.ok(entry.method.length > 1000, 'method must document arithmetic, ranges and limits');
assert.equal(entry.sources.length, 1, 'the stiff-string model carries its Wikipedia source');
assert.match(entry.sources[0].url, /^https:\/\/en\.wikipedia\.org\/wiki\/Inharmonicity$/);
assert.ok(entry.sources[0].title.length > 40, 'source title must say what the page states');
const kinds = Object.fromEntries(['golden', 'boundary', 'validation'].map((kind) =>
  [kind, entry.testCases.filter((testCase) => testCase.kind === kind).length]));
assert.deepEqual(kinds, { golden: 8, boundary: 5, validation: 10 });
for (const testCase of entry.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure({ ...defaults, ...testCase.input }), testCase.expectedError, testCase.name);
  } else {
    const input = { ...defaults, ...testCase.input };
    const result = calculate(input);
    checkExpected(result, testCase.expected, testCase.name);
    const reference = dispersion(input);
    for (const key of ['frequency', 'idealFrequency', 'linearDensity', 'waveSpeed', 'inharmonicity',
      'octave21Cents', 'octave42Cents', 'octave63Cents']) {
      closeTo(result[key], reference[key], `${testCase.name} oracle ${key}`, 1e-8);
    }
    for (let n = 1; n <= 8; n += 1) {
      closeTo(result.partials[n - 1].frequency, reference.partials[n - 1].frequency,
        `${testCase.name} oracle partial ${n}`, 1e-8);
      closeTo(result.partials[n - 1].cents, reference.partials[n - 1].cents,
        `${testCase.name} oracle partial ${n} cents`, 1e-6);
    }
  }
}

// Deterministic pseudo-random sweep over lengths, wires, tensions and matches.
let seed = 20261210;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const MATCHES = ['2:1', '4:2', '6:3'];
let sweeps = 0;
let refused = 0;
for (let index = 0; index < 500; index += 1) {
  const input = {
    length: (20 + random() * 2980).toFixed(1),
    diameter: (0.05 + random() * 7.95).toFixed(3),
    tension: (10 + random() * 4990).toFixed(1),
    match: MATCHES[index % 3],
  };
  let result;
  try {
    result = calculate(input);
  } catch (error) {
    refused += 1;
    assert.ok(
      /must be a number from|sound at .* Hz, outside the 15 to 10,000 Hz range|inharmonicity coefficient above 0\.2/.test(error.message),
      `unexpected sweep error for ${JSON.stringify(input)}: ${error.message}`);
    continue;
  }
  const reference = dispersion(input);
  for (const key of ['frequency', 'idealFrequency', 'linearDensity', 'waveSpeed', 'inharmonicity',
    'octave21Cents', 'octave42Cents', 'octave63Cents']) {
    closeTo(result[key], reference[key], `${JSON.stringify(input)} ${key}`, 1e-8);
  }
  assert.ok(result.octave21Cents <= result.octave42Cents && result.octave42Cents <= result.octave63Cents);
  if (result.match === '6:3') closeTo(result.stretchCents, result.octave63Cents, 'sweep 6:3 headline');
  if (result.match === '2:1') closeTo(result.stretchCents, result.octave21Cents, 'sweep 2:1 headline');
  sweeps += 1;
}

// Exact parsing and the documented bounds.
assert.equal(failure({ length: ' 0500.0 ', diameter: ' 00.90 ', tension: ' 0967 ' }), null);
assert.equal(failure({ length: '1000', diameter: '0.9', tension: '5000' }), null);
assert.equal(failure({ ...defaults, length: '29.9' }), 'Speaking length must be a number from 30 to 3,000 mm.');
assert.equal(failure({ length: '30', diameter: '1.5', tension: '4400' }), null);
assert.equal(failure({ ...defaults, diameter: '8.1' }), 'Core diameter must be a number from 0.05 to 8 mm.');
assert.equal(failure({ ...defaults, tension: '5000.1' }), 'Tension must be a number from 10 to 5,000 N.');
assert.equal(failure({ ...defaults, tension: '-1' }), 'Tension must be a number from 10 to 5,000 N.');
assert.equal(failure({ ...defaults, diameter: '9' }), 'Core diameter must be a number from 0.05 to 8 mm.');
assert.equal(failure({ ...defaults, match: '5:3' }), 'Choose an octave match of 2:1, 4:2 or 6:3.');
// The page never reports a string the model cannot describe.
assert.equal(failure({ ...defaults, length: '40', diameter: '2', tension: '1000' }),
  'These string data give an inharmonicity coefficient above 0.2, where the stiff-string model stops describing a real string.');

// The page stays self-contained, labelled, keyboard-operable and offline.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'no network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'no remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'no remote styles');
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'no inline event handlers');
assert.ok(html.includes('<form id="stretch-form"'), 'form missing');
assert.ok(html.includes('aria-live="polite"'), 'result region must be announced');
assert.ok(html.includes('role="alert"'), 'error region must be announced');
assert.ok(html.includes('/assets/app.js'), 'shared script missing');
assert.ok(html.includes('/assets/style.css'), 'shared stylesheet missing');
assert.ok(html.includes('type="submit"'), 'submit button missing');
assert.ok(html.includes('type="button" id="reset"'), 'reset button missing');
assert.ok(html.includes('color:var(--on-accent,#fff)'), 'primary button needs the on-accent token');
for (const id of ['length', 'diameter', 'tension', 'match']) {
  assert.ok(html.includes(`id="${id}"`), `control ${id} missing`);
  assert.ok(html.includes(`for="${id}"`), `label ${id} missing`);
}
const ids = Array.from(html.matchAll(/\sid="([^"]+)"/g), (match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'duplicate HTML id');
for (const match of html.matchAll(/getElementById\("([^"]+)"\)/g)) {
  assert.ok(ids.includes(match[1]), `script references missing id ${match[1]}`);
}
assert.ok(html.includes('min-height:44px'), 'controls need 44 px tap targets');
assert.ok(html.includes('@media (max-width:400px)'), 'mobile layout must adapt');
console.log(`Piano stretch: ${entry.testCases.length} catalog cases, ${sweeps} sweeps (${refused} refused at the limits) passed`);
