/* Single-stub matching: both solutions checked against an independent
   transmission-line network model, the published 25 - j50 and 33.9 + j17.6
   worked examples, the pure-reactance refusal, a seeded sweep, catalog replay
   and the page's offline contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'single-stub-matching-designer';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* stub-core:start */';
const endMarker = '/* stub-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|fetch\(|localStorage|navigator\./.test(core),
  'the core stays free of DOM and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = StubCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const close = (actual, expected, label, tolerance = 1e-9) => {
  assert.ok(Number.isFinite(actual), label + ': not finite');
  assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)),
    label + ': expected ' + expected + ', got ' + actual);
};

// ---- An independent network model: Zin from the tangent form of a line, the
// stub admittance added in parallel, then the VSWR, with no normalized
// quadratics and no arctangent branch anywhere.
const cadd = (a, b) => ({ re: a.re + b.re, im: a.im + b.im });
const csub = (a, b) => ({ re: a.re - b.re, im: a.im - b.im });
const cmul = (a, b) => ({ re: a.re * b.re - a.im * b.im, im: a.re * b.im + a.im * b.re });
const cdiv = (a, b) => {
  const d = b.re * b.re + b.im * b.im;
  return { re: (a.re * b.re + a.im * b.im) / d, im: (a.im * b.re - a.re * b.im) / d };
};
const cabs = (a) => Math.hypot(a.re, a.im);
const complex = (re, im) => ({ re, im });
const J = complex(0, 1);

function network(z0, load, distanceLambda, lengthLambda, termination) {
  const t = Math.tan(2 * Math.PI * distanceLambda);
  const zin = cmul(complex(z0, 0), cdiv(cadd(load, cmul(J, cmul(complex(z0, 0), complex(t, 0)))),
    cadd(complex(z0, 0), cmul(J, cmul(load, complex(t, 0))))));
  const yline = cdiv(complex(1, 0), zin);
  const angle = 2 * Math.PI * lengthLambda;
  const ystub = termination === 'short'
    ? complex(0, -(Math.cos(angle) / Math.sin(angle)) / z0)
    : complex(0, Math.tan(angle) / z0);
  const yin = cadd(yline, ystub);
  const total = cdiv(complex(1, 0), yin);
  const gamma = cdiv(csub(total, complex(z0, 0)), cadd(total, complex(z0, 0)));
  const magnitude = cabs(gamma);
  return { vswr: (1 + magnitude) / (1 - magnitude), conductance: yin.re * z0, susceptance: yin.im * z0 };
}

// ---- A seeded sweep over loads, impedances, frequencies and both terminations.
let seed = 20261218;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const loads = [
  [25, -50], [100, 0], [25, 0], [10, 0], [200, 150], [10, -25], [75, 40], [5, 5],
  [300, -300], [1, 0], [500, 0], [50, 0], [12.5, 30], [0.5, 0], [2, -400], [400, 20],
];
let checked = 0;
for (let index = 0; index < 60; index += 1) {
  const [baseR, baseX] = loads[index % loads.length];
  const resistance = index < loads.length ? baseR : (baseR * (0.2 + random() * 4));
  const reactance = index < loads.length ? baseX : (baseX * (0.2 + random() * 4) + (random() - 0.5) * 40);
  const z0 = [50, 75, 300, 12.5][index % 4];
  const frequency = [1, 100, 1000, 2400, 5800][index % 5];
  const velocity = [0.66, 1, 0.88, 0.7][index % 4];
  const termination = index % 2 === 0 ? 'short' : 'open';
  if (resistance <= 0) continue;
  const input = {
    impedance: String(z0), resistance: String(resistance), reactance: String(reactance),
    frequency: String(frequency), velocity: String(velocity), stub: termination,
  };
  const result = C.solve(input);
  assert.ok(result.solutions.length >= 1 && result.solutions.length <= 2, 'one or two solutions');
  for (const solution of result.solutions) {
    assert.ok(solution.distanceLambda >= 0 && solution.distanceLambda < 0.5 + 1e-12,
      'the stub sits inside the first half wavelength: ' + solution.distanceLambda);
    assert.ok(solution.lengthLambda >= 0 && solution.lengthLambda <= 0.5 + 1e-12,
      'the stub is at most a half wavelength: ' + solution.lengthLambda);
    const modelled = network(z0, complex(resistance, reactance), solution.distanceLambda, solution.lengthLambda, termination);
    assert.ok(Math.abs(modelled.conductance - 1) < 1e-9,
      'the loaded line presents a conductance of 1 at ' + solution.distanceLambda);
    assert.ok(Math.abs(modelled.vswr - 1) < 1e-6,
      'the network matches: VSWR ' + modelled.vswr + ' for ' + resistance + (reactance < 0 ? '' : '+') + reactance
      + 'j on ' + z0 + ' with a ' + termination + ' stub');
    close(solution.vswr, 1, 'the page reports a matched VSWR', 1e-6);
    checked += 1;
  }
  // The wavelength only scales the millimetre columns.
  const millimetres = C.wavelengthMm(frequency, velocity);
  close(result.solutions[0].distanceMm, result.solutions[0].distanceLambda * millimetres, 'distance in mm', 1e-12);
  close(result.solutions[0].lengthMm, result.solutions[0].lengthLambda * millimetres, 'length in mm', 1e-12);
  close(result.solutions[0].distanceDeg, result.solutions[0].distanceLambda * 360, 'distance in degrees', 1e-12);
}
assert.ok(checked >= 80, 'the sweep solved most cases, got ' + checked);

// ---- The published worked examples.
const wsu = C.solve({ impedance: '50', resistance: '25', reactance: '-50', frequency: '1000', velocity: '1', stub: 'short' });
close(wsu.conductance, 0.4, 'yL = 0.4 + j0.8 is the published admittance', 1e-12);
close(wsu.susceptance, 0.8, 'yL susceptance is 0.8', 1e-12);
close(wsu.admittanceMs.g, 8, 'yL is 8 mS', 1e-12);
close(wsu.admittanceMs.b, 16, 'yL is 16 mS of susceptance', 1e-12);
const wsuByDistance = wsu.solutions.slice().sort((one, two) => one.distanceLambda - two.distanceLambda);
assert.ok(Math.abs(wsuByDistance[0].distanceLambda - 0.062) < 0.002, 'WSU design 1 sits at 0.062 lambda');
assert.ok(Math.abs(wsuByDistance[0].lengthLambda - 0.089) < 0.002, 'WSU design 1 uses 0.089 lambda of stub');
assert.ok(Math.abs(wsuByDistance[0].lineSusceptance - 1.6) < 0.02, 'the line presents 1 + j1.6 at design 1');
assert.ok(Math.abs(wsuByDistance[1].distanceLambda - 0.206) < 0.002, 'WSU design 2 sits at 0.206 lambda');
assert.ok(Math.abs(wsuByDistance[1].lengthLambda - 0.411) < 0.002, 'WSU design 2 uses 0.411 lambda of stub');
assert.ok(Math.abs(wsuByDistance[1].lineSusceptance + 1.6) < 0.02, 'the line presents 1 - j1.6 at design 2');

const libre = C.solve({ impedance: '50', resistance: '33.9', reactance: '17.6', frequency: '1000', velocity: '1', stub: 'open' });
const libreByDistance = libre.solutions.slice().sort((one, two) => one.distanceLambda - two.distanceLambda);
assert.ok(Math.abs(libreByDistance[0].distanceLambda - 0.020) < 0.001, 'the LibreTexts line is 0.020 lambda');
assert.ok(Math.abs(libreByDistance[0].lengthLambda - 0.084) < 0.001, 'the open stub is 0.084 lambda');
assert.ok(Math.abs(libreByDistance[0].lineSusceptance + 0.58) < 0.005, 'the line presents 1 - j0.58');
close(libreByDistance[0].lineSusceptance / 50 * 1000, -11.6,
  'the line presents -11.6 mS of susceptance where the stub sits', 3e-3);
const libreShort = C.solve({ impedance: '50', resistance: '33.9', reactance: '17.6', frequency: '1000', velocity: '1', stub: 'short' });
const libreShortByDistance = libreShort.solutions.slice().sort((one, two) => one.distanceLambda - two.distanceLambda);
assert.ok(Math.abs(libreShortByDistance[0].lengthLambda - 0.334) < 0.001,
  'the shorted alternative is 0.334 lambda, which is why the reference chooses the open stub');

// An open and a short stub at the same distance differ by a quarter wavelength.
assert.ok(Math.abs(Math.abs(libreByDistance[0].lengthLambda - libreShortByDistance[0].lengthLambda) - 0.25) < 1e-9,
  'the two terminations are a quarter wave apart');

// A 2:1 resistive load lands on the familiar d = l = 0.152 lambda.
const twoToOne = C.solve({ impedance: '50', resistance: '100', reactance: '0', frequency: '1000', velocity: '1', stub: 'short' });
assert.ok(Math.abs(twoToOne.solutions[0].distanceLambda - 0.15204) < 1e-4, 'a 2:1 load matches at 0.152 lambda');
assert.ok(Math.abs(twoToOne.solutions[0].lengthLambda - twoToOne.solutions[0].distanceLambda) < 1e-12,
  'a 2:1 real load needs the same length as its distance');

// A matched load collapses the two crossings into one.
const matched = C.solve({ impedance: '50', resistance: '50', reactance: '0', frequency: '1000', velocity: '1', stub: 'short' });
assert.equal(matched.solutions.length, 1, 'a matched load has one solution');
close(matched.solutions[0].distanceLambda, 0, 'the stub sits at the load', 1e-12);
close(matched.solutions[0].lengthLambda, 0.25, 'a short stub adds nothing at a quarter wave', 1e-12);
close(matched.loadVswr, 1, 'a matched load has a VSWR of one', 1e-12);
const matchedOpen = C.solve({ impedance: '50', resistance: '50', reactance: '0', frequency: '1000', velocity: '1', stub: 'open' });
close(matchedOpen.solutions[0].lengthLambda, 0, 'an open stub adds nothing at zero length', 1e-12);

// The reflection coefficient feeds the chart, so check it against the load:
// for z = 0.5 - j1, Gamma = (-0.5 - j1)/(1.5 - j1) = 0.25/3.25 - j2/3.25.
const capacitive = C.solve({ impedance: '50', resistance: '25', reactance: '-50', frequency: '1000', velocity: '1', stub: 'short' });
close(capacitive.gamma.re, 0.25 / 3.25, 'the load reflection real part', 1e-12);
close(capacitive.gamma.im, -2 / 3.25, 'the load reflection imaginary part', 1e-12);
const loadGamma = Math.hypot(0.25 / 3.25, 2 / 3.25);
close(capacitive.loadVswr, (1 + loadGamma) / (1 - loadGamma), 'the load VSWR', 1e-12);

// ---- Boundaries and refusals by name.
const message = (input) => {
  try { C.solve(input); } catch (error) { return error.message; }
  return null;
};
const base = { impedance: '50', resistance: '25', reactance: '-50', frequency: '1000', velocity: '1', stub: 'short' };
assert.ok(C.solve(Object.assign({}, base, { impedance: '0.1' })).solutions.length >= 1, 'the smallest line impedance is accepted');
assert.ok(C.solve(Object.assign({}, base, { impedance: '10000' })).solutions.length >= 1, 'the largest line impedance is accepted');
assert.ok(C.solve(Object.assign({}, base, { reactance: '1000000' })).solutions.length >= 1, 'the largest reactance is accepted');
assert.ok(C.solve(Object.assign({}, base, { reactance: '-1000000' })).solutions.length >= 1, 'the smallest reactance is accepted');
assert.ok(C.solve(Object.assign({}, base, { frequency: '0.001' })).wavelengthMm > 2.9e8, 'the lowest frequency is accepted');
assert.ok(C.solve(Object.assign({}, base, { velocity: '0.1' })).wavelengthMm < 300, 'the smallest velocity factor is accepted');
assert.equal(message(Object.assign({}, base, { resistance: '0' })), C.MESSAGES.reactive, 'a purely reactive load is refused');
assert.equal(message(Object.assign({}, base, { impedance: '' })), C.MESSAGES.impedance, 'a blank line impedance is refused');
assert.equal(message(Object.assign({}, base, { impedance: '0' })), C.MESSAGES.impedance, 'a zero line impedance is refused');
assert.equal(message(Object.assign({}, base, { impedance: '20000' })), C.MESSAGES.impedance, 'an oversized line impedance is refused');
assert.equal(message(Object.assign({}, base, { resistance: '2000000' })), C.MESSAGES.resistance, 'an oversized resistance is refused');
assert.equal(message(Object.assign({}, base, { reactance: 'fifty' })), C.MESSAGES.reactance, 'a word in the reactance is refused');
assert.equal(message(Object.assign({}, base, { reactance: '2000000' })), C.MESSAGES.reactance, 'an oversized reactance is refused');
assert.equal(message(Object.assign({}, base, { frequency: '0' })), C.MESSAGES.frequency, 'a zero frequency is refused');
assert.equal(message(Object.assign({}, base, { frequency: '1 GHz' })), C.MESSAGES.frequency, 'a unit inside the frequency is refused');
assert.equal(message(Object.assign({}, base, { velocity: '0.05' })), C.MESSAGES.velocity, 'a velocity factor below 0.1 is refused');
assert.equal(message(Object.assign({}, base, { velocity: '1.5' })), C.MESSAGES.velocity, 'a velocity factor above one is refused');
assert.equal(message(Object.assign({}, base, { stub: 'both' })), C.MESSAGES.termination, 'an unknown termination is refused');

// ---- Catalog replay.
let replayed = 0;
let cases = 0;
for (const testCase of record.testCases) {
  cases += 1;
  const run = () => C.solve(testCase.input);
  if (testCase.kind === 'validation') {
    assert.throws(run, (error) => error.message === testCase.expectedError, testCase.name);
    continue;
  }
  const result = run();
  for (const [field, expected] of Object.entries(testCase.expected)) {
    let actual;
    if (field === 'solutionCount') actual = result.solutions.length;
    else if (field === 'wavelengthMm') actual = result.wavelengthMm;
    else actual = result.solutions[0][field];
    close(actual, expected, testCase.name + ' ' + field, 1e-12);
    replayed += 1;
  }
  if (testCase.expectedAlternative) {
    assert.equal(result.solutions.length, 2, testCase.name + ': the second solution exists');
    close(result.solutions[1].distanceLambda, testCase.expectedAlternative.distanceLambda,
      testCase.name + ' alternative distance', 1e-12);
    close(result.solutions[1].lengthLambda, testCase.expectedAlternative.lengthLambda,
      testCase.name + ' alternative length', 1e-12);
    replayed += 2;
  }
}
assert.ok(cases >= 20, 'the catalog carries at least twenty cases');
assert.ok(replayed >= 70, 'the golden cases publish their fields');

// ---- Catalog metadata and the page contract.
assert.equal(record.name, 'Single-Stub Matching Designer', 'name');
assert.equal(record.category, 'Communications Engineering', 'category');
assert.equal(record.subcategory, 'Estimation & calculation', 'subcategory');
assert.equal(record.risk, 'low', 'risk: transmission-line arithmetic over the user\'s own numbers');
assert.equal(record.maturity, 'draft', 'maturity is draft');
assert.equal(record.reviewedAt, null, 'not yet reviewed');
assert.equal(record.listed, true, 'listed');
assert.ok(record.description.length > 100, 'description states the input and output');
assert.equal(record.sources.length, 2, 'two sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 80, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url.includes('3.23%3A_Single-Stub_Matching')), 'the LibreTexts source');
assert.ok(record.sources.some((source) => source.url === 'https://eecs.wsu.edu/~shira/ee331/examples/example10.pdf'),
  'the worked-example source');
assert.ok(/b\^2 \+ g\^2 - g/.test(record.method), 'method states the quadratic');
assert.ok(/cot\(2 pi l \/ lambda\)/.test(record.method), 'method states the short stub susceptance');
assert.ok(/tan\(2 pi l \/ lambda\)/.test(record.method), 'method states the open stub susceptance');
assert.ok(/299,792,458/.test(record.method), 'method states the speed of light');
assert.ok(/0\.0898/.test(record.method) && /0\.411/.test(record.method), 'method states the 25 - j50 anchor');
assert.ok(/0\.334/.test(record.method), 'method states the 33.9 + j17.6 anchor');
assert.ok(/purely reactive load/.test(record.method), 'method states the reactive refusal');
assert.ok(record.method.length > 800, 'the method explains the arithmetic and its limits');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
for (const alias of ['Shunt Stub Matching Calculator', 'Single Stub Tuner Designer', 'Smith Chart Stub Matching']) {
  assert.ok(record.aliases.includes(alias), 'alias present: ' + alias);
}
for (const tag of ['stub', 'transmission-line', 'impedance-matching', 'smith-chart']) {
  assert.ok(record.tags.includes(tag), 'tag present: ' + tag);
}
assert.equal(catalog.tools.length, 3087, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2825, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Communications Engineering').length, 80,
  'Communications Engineering count');

// ---- The slug, name and aliases are unique across every record.
const owners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!owners.has(folded)) owners.set(folded, new Set());
    owners.get(folded).add(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases)) {
  assert.deepEqual(Array.from(owners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.ok(!/stub/i.test(catalog.tools.filter((tool) => tool.slug !== slug).map((tool) => tool.slug).join(' ')),
  'no other tool carries the stub slug');
assert.ok(!/smith chart/i.test(catalog.tools.filter((tool) => tool.slug !== slug).map((tool) => tool.name).join(' ')),
  'no other tool is a Smith chart');

const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 10, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
for (const id of ['impedance', 'resistance', 'reactance', 'frequency', 'velocity', 'stub']) {
  assert.ok(html.includes('<label for="' + id + '"'), 'control is labelled: ' + id);
}
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/aria-describedby="stub-hint"/.test(html), 'the inputs share a hint');
assert.ok(/role="img" aria-labelledby="stub-chart-title"/.test(html), 'the chart is labelled');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/@media \(max-width:600px\)/.test(html), 'the layout collapses on narrow screens');
assert.ok(/overflow-wrap:anywhere/.test(html), 'long values wrap');
assert.ok(/document\.createElementNS/.test(html), 'the chart is drawn with namespaced elements');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
// The only absolute URL is the SVG namespace identifier, which is never fetched.
assert.equal((html.match(/https?:\/\//g) || []).length, (html.match(/http:\/\/www\.w3\.org\/2000\/svg/g) || []).length,
  'the document references no remote URL beyond the SVG namespace');
assert.ok(!/<img\b|<iframe\b|@import|<link[^>]+href="(?!\/assets\/style\.css)/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(!/\son[a-z]+="/i.test(html), 'no inline event handlers');

console.log('single stub: both solutions against a network model over ' + checked
  + ' solutions, the 0.062/0.089 and 0.206/0.411 and 0.020/0.084/0.334 published anchors, '
  + replayed + ' catalog fields across ' + cases + ' cases replayed; page contract passes');
