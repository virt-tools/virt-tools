/* Model aircraft wing loading: the trapezoid arithmetic against an independent
   model, the lift-equation stall speed, the formatter, the parser's refusals,
   the catalog cases and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'model-aircraft-wing-loading-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* model-wing-loading-core:start */';
const endMarker = '/* model-wing-loading-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = ModelWingLoadingCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const failure = (input) => {
  try {
    C.calculate(input);
  } catch (error) {
    return error.message;
  }
  return 'no error';
};
const close = (actual, expected, label) => {
  assert.ok(Math.abs(actual - expected) < 5e-3, label + ': ' + actual + ' vs ' + expected);
};
const base = () => ({ span: '48', root: '8', tip: '6', weight: '32', cl: '1' });

// ---- The arithmetic, restated from the trapezoid planform and the lift equation.
const RHO = 0.002377;
const SQIN = 144;
const round2 = (value) => Math.round((value + Number.EPSILON) * 100) / 100;
const model = (span, rootChord, tipChord, weight, cl) => {
  const areaIn = (rootChord + tipChord) * span / 2;
  const areaFt = areaIn / SQIN;
  const loading = weight / areaFt;
  const fps = Math.sqrt(2 * (weight / 16) / (RHO * areaFt * cl));
  return {
    areaSqIn: areaIn,
    areaSqFt: areaFt,
    meanChord: areaIn / span,
    aspectRatio: span * span / areaIn,
    wingLoading: loading,
    stallFps: fps,
    stallMph: fps * 3600 / 5280
  };
};

let seed = 20261130;
const next = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
for (let step = 0; step < 300; step += 1) {
  const span = Math.round((6 + next() * 394) * 10) / 10;
  const rootChord = Math.round((0.5 + next() * 59.5) * 100) / 100;
  const tipChord = Math.round((0.25 + next() * 59.75) * 100) / 100;
  const weight = Math.round((0.5 + next() * 999.5) * 100) / 100;
  const cl = Math.round((0.5 + next() * 1.5) * 100) / 100;
  const result = C.calculate({
    span: String(span), root: String(rootChord), tip: String(tipChord),
    weight: String(weight), cl: String(cl)
  });
  const want = model(span, rootChord, tipChord, weight, cl);
  for (const key of ['areaSqIn', 'areaSqFt', 'meanChord', 'aspectRatio', 'wingLoading', 'stallFps', 'stallMph']) {
    close(result[key], round2(want[key]), 'model ' + key + ' at case ' + step);
  }
  assert.equal(result.span, round2(span), 'span echoed at case ' + step);
  assert.equal(result.rows.length, 8, 'eight figures at case ' + step);
}

// ---- The defaults on the page.
const defaults = C.calculate(base());
assert.equal(defaults.span, 48);
assert.equal(defaults.areaSqIn, 336);
assert.equal(defaults.areaSqFt, 2.33);
assert.equal(defaults.meanChord, 7);
assert.equal(defaults.aspectRatio, 6.86);
assert.equal(defaults.wingLoading, 13.71);
assert.equal(defaults.stallFps, 26.86);
assert.equal(defaults.stallMph, 18.31);
assert.equal(defaults.headline, '13.71 oz/ft\u00B2');
assert.equal(defaults.areaSummary,
  '336 in\u00B2 of wing area (2.33 ft\u00B2) across a 48 in span, with a mean chord of 7 in and an aspect ratio of 6.86.');
assert.equal(defaults.loadingSummary, '32 oz ready to fly on 2.33 ft\u00B2 is 13.71 oz/ft\u00B2 of wing loading.');
assert.equal(defaults.stallSummary,
  'At a lift coefficient of 1 the wing reaches its stalling angle at about 18.31 mph (26.86 ft/s) in 1 g level flight at sea level.');
assert.match(defaults.noteSummary, /^That is a typical sport-model loading/);
assert.deepEqual(plain(defaults.rows.map((row) => row.label)), [
  'Wingspan', 'Wing area', 'Wing area', 'Mean chord', 'Aspect ratio',
  'Wing loading', 'Stall speed, 1 g', 'Stall speed, 1 g'
]);
assert.deepEqual(plain(defaults.rows.map((row) => row.value)), [
  '48 in', '336 in\u00B2', '2.33 ft\u00B2', '7 in', '6.86', '13.71 oz/ft\u00B2', '18.31 mph', '26.86 ft/s'
]);

// ---- A rectangular wing has the aspect ratio of span over chord.
const rectangular = C.calculate({ span: '60', root: '10', tip: '10', weight: '48', cl: '1.1' });
assert.equal(rectangular.areaSqIn, 600);
assert.equal(rectangular.aspectRatio, 6);
assert.equal(rectangular.meanChord, 10);
assert.equal(rectangular.wingLoading, 11.52);
assert.equal(rectangular.stallMph, 16);
assert.match(rectangular.noteSummary, /^That is a light loading/);

// ---- A heavier loading raises the stall speed.
const racer = C.calculate({ span: '24', root: '5', tip: '4', weight: '20', cl: '0.8' });
assert.equal(racer.wingLoading, 26.67);
assert.equal(racer.stallMph, 28.55);
assert.match(racer.noteSummary, /^That is a fast, heavily loaded wing/);
assert.ok(racer.stallMph > defaults.stallMph, 'the racer stalls faster than the trainer');

// ---- The lift coefficient scales the stall speed by its square root.
const clMin = C.calculate({ span: '48', root: '8', tip: '6', weight: '32', cl: '0.5' });
const clMax = C.calculate({ span: '48', root: '8', tip: '6', weight: '32', cl: '2' });
assert.equal(clMin.stallMph, 25.89);
assert.equal(clMax.stallMph, 12.95);
close(clMin.stallFps / clMax.stallFps, Math.sqrt(2 / 0.5), 'the ratio follows the square root of the lift coefficient');

// ---- Decimal commas are accepted and echoed as numbers.
const comma = C.calculate({ span: '52,5', root: '7,5', tip: '5', weight: '36,5', cl: '1' });
assert.equal(comma.span, 52.5);
assert.equal(comma.root, 7.5);
assert.equal(comma.weight, 36.5);
assert.equal(comma.areaSqIn, 328.13);
assert.equal(comma.wingLoading, 16.02);

// ---- Rounding and the two-decimal formatter.
assert.equal(C.round2(2.818067), 2.82);
assert.equal(C.fix(2.3365), '2.34');
assert.equal(C.fix(56.4), '56.40');
assert.equal(C.trim(48), '48');
assert.equal(C.trim(52.5), '52.5');

// ---- Refusals.
assert.equal(failure({}), 'Enter the wingspan, such as 48.');
assert.equal(failure(Object.assign(base(), { span: '' })), 'Enter the wingspan, such as 48.');
assert.equal(failure(Object.assign(base(), { span: 'forty eight' })),
  'Enter the wingspan as a number, such as 48.');
assert.equal(failure(Object.assign(base(), { span: '5' })), 'Wingspan must be between 6 and 400 inches.');
assert.equal(failure(Object.assign(base(), { span: '401' })), 'Wingspan must be between 6 and 400 inches.');
assert.equal(failure(Object.assign(base(), { root: '0.4' })), 'Root chord must be between 0.5 and 60 inches.');
assert.equal(failure(Object.assign(base(), { tip: '0.2' })), 'Tip chord must be between 0.25 and 60 inches.');
assert.equal(failure(Object.assign(base(), { weight: '1001' })),
  'Flying weight must be between 0.5 and 1000 ounces.');
assert.equal(failure(Object.assign(base(), { cl: '0.4' })), 'Lift coefficient must be between 0.5 and 2.');
assert.equal(failure(Object.assign(base(), { cl: '2.1' })), 'Lift coefficient must be between 0.5 and 2.');
assert.equal(failure(Object.assign(base(), { cl: '' })), 'Enter the lift coefficient, such as 1.');

// ---- The catalog record and its cases.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');
assert.equal(record.name, 'Model Aircraft Wing Loading Calculator');
assert.equal(record.category, 'Crafts & Hobbies');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.sources.length, 2);
assert.match(record.sources[0].url, /^https:\/\/www\.grc\.nasa\.gov\//);
assert.match(record.sources[1].url, /^https:\/\/www\.grc\.nasa\.gov\//);
assert.ok(record.method.length > 500, 'the method explains the arithmetic');
assert.ok(record.method.includes('336 in\u00B2') && record.method.includes('13.71 oz/ft\u00B2'),
  'the method states the default figures');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Crafts & Hobbies').length, 67, 'Crafts count');
assert.equal(catalog.tools.length, 2761, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2500, 'public tools');

const kinds = record.testCases.reduce((acc, item) => {
  acc[item.kind] = (acc[item.kind] || 0) + 1;
  return acc;
}, {});
assert.deepEqual(kinds, { golden: 8, boundary: 6, validation: 10 });

for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const actual = plain(C.calculate(testCase.input));
  for (const [key, value] of Object.entries(testCase.expected)) {
    assert.deepEqual(actual[key], value, testCase.name + ': ' + key);
  }
}

// ---- Uniqueness across the catalog: slug, name and aliases stay distinct.
assert.equal(catalog.tools.filter((tool) => tool.name.toLowerCase() === record.name.toLowerCase()).length, 1);
for (const alias of record.aliases) {
  assert.equal(catalog.tools.filter((tool) =>
    (tool.aliases || []).some((item) => item.toLowerCase() === alias.toLowerCase())).length,
  1, 'alias is unique: ' + alias);
}
for (const tag of record.tags) assert.ok(tag.length > 1);

// ---- Page contract: one self-contained page on the shared shell.
assert.match(html, /<html lang="en">/);
assert.match(html, /<meta name="viewport"/);
assert.match(html, /<link rel="stylesheet" href="\/assets\/style.css">/);
assert.match(html, /<script src="\/assets\/app.js"><\/script>/);
assert.match(html, /<div id="site-header"><\/div>/);
assert.match(html, /<h1>Model Aircraft Wing Loading Calculator<\/h1>/);
assert.match(html, /<form id="mw-form" novalidate>/);
assert.equal((html.match(/<h1/g) || []).length, 1, 'one page heading');
assert.equal((html.match(/<label for="/g) || []).length, 5, 'every control is labelled');
assert.equal((html.match(/<button type="submit">/g) || []).length, 1);
assert.match(html, /id="span"[^>]*value="48"/, 'the default span is in the markup');
assert.match(html, /id="root"[^>]*value="8"/, 'the default root chord is in the markup');
assert.match(html, /id="tip"[^>]*value="6"/, 'the default tip chord is in the markup');
assert.match(html, /id="weight"[^>]*value="32"/, 'the default weight is in the markup');
assert.match(html, /id="cl"[^>]*value="1"/, 'the default lift coefficient is in the markup');
assert.ok(!/\bfetch\(|XMLHttpRequest|import\s*\(/.test(html), 'no network calls');
assert.ok(!/<iframe|<img|<canvas/.test(html), 'no embedded media');
assert.ok(!/https?:\/\/(?!www\.w3\.org)/.test(html), 'no external reference in the page');
assert.match(html, /nothing is sent or stored/i, 'the privacy note stays on the page');
assert.match(html, /min-height:44px/, 'controls keep a touch-sized target');
assert.equal((html.match(/\/\* model-wing-loading-core:start \*\//g) || []).length, 1);

// Every id the script reaches for exists in the markup.
for (const id of html.match(/getElementById\("([^"]+)"\)/g) || []) {
  const name = id.slice(16, -2);
  assert.ok(html.includes('id="' + name + '"'), 'the page defines #' + name);
}

console.log('model-aircraft-wing-loading-calculator: 300 model cases, formatter, ' +
  record.testCases.length + ' catalog cases, refusals, uniqueness and page contract OK');
