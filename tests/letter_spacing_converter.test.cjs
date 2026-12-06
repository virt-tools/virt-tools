/* Letter-spacing converter: the fixture is produced by an exact Fraction reference
   from the published definitions (em = font size, 1 pt = 4/3 px from the CSS absolute
   lengths, design-app tracking = 1/1000 em), the identities that follow from one em
   value, the parsing contract, and the page and catalogue contracts. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'letter-spacing-converter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* letterspacing-core:start */';
const endMarker = '/* letterspacing-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = LetterSpacingCore;', sandbox);
const C = sandbox.module.exports;

const fixture = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/letter_spacing_vectors.json'), 'utf8'));
const near = (actual, expected, label, relative) => {
  const rel = relative === undefined ? 1e-9 : relative;
  assert.ok(Number.isFinite(actual), label + ': ' + actual + ' is not a finite number');
  assert.ok(Math.abs(actual - expected) <= rel * Math.max(1, Math.abs(expected)),
    label + ': ' + actual + ' is not within ' + rel + ' of ' + expected);
};
const failure = (input) => {
  try { C.analyze(input); } catch (error) { return error.message; }
  return null;
};

// ---- Constants the page turns on.
assert.equal(JSON.stringify(C.UNITS), JSON.stringify(['em', 'px', 'pct', 'per-mille', 'pt']));
assert.equal(JSON.stringify(C.LIMITS), JSON.stringify({ fontSize: [4, 300], em: [-0.5, 2], text: 200 }));
near(C.PX_PER_PT, 4 / 3, 'a point is four thirds of a CSS pixel');

// ---- Unit to em: the four conversions the page offers.
near(C.toEm(0.02, 'em', 16), 0.02, 'em stands');
near(C.toEm(0.32, 'px', 16), 0.02, 'px divides by the font size');
near(C.toEm(2, 'pct', 16), 0.02, 'percent divides by 100');
near(C.toEm(20, 'per-mille', 16), 0.02, 'tracking units divide by 1000');
near(C.toEm(1, 'pt', 12), (4 / 3) / 12, 'a point is 4/3 px, divided by the type size');
assert.match(failure({ fontSize: '16', spacing: '1', unit: 'rem', text: '' }), /Unit must be/);

// ---- The default: 0.02 em on 16 px type with the sample sentence.
const r = C.analyze({ fontSize: '16', spacing: '0.02', unit: 'em', text: 'The quick brown fox jumps over the lazy dog.' });
near(r.em, 0.02, 'em');
near(r.px, 0.32, 'px');
near(r.pct, 2, 'percent');
near(r.perMille, 20, 'design-app tracking units');
near(r.pt, 0.24, 'points');
assert.equal(r.characters, 44, 'the sample sentence');
near(r.addedWidth, 14.08, 'added width');
assert.equal(r.previewSize, 16, 'preview runs at the type size');
near(r.previewPx, 0.32, 'preview spacing');

// ---- A headline is previewed at 36 px with the spacing scaled to match, and the
// reported spacing stays the one the type actually has.
const big = C.analyze({ fontSize: '72', spacing: '0.1', unit: 'em', text: 'Big' });
assert.equal(big.previewSize, 36, 'the preview is capped');
near(big.px, 7.2, 'real px at 72 px type');
near(big.previewPx, 3.6, 'preview px at 36 px');

// ---- Identities: every unit follows from one em value, and the added width is the
// spacing over each character.
for (const testCase of fixture.cases) {
  if (testCase.expectedError) continue;
  const value = C.analyze(testCase.input);
  near(value.em * value.fontSize, value.px, 'px from em in ' + testCase.name);
  near(value.em * 100, value.pct, 'percent from em in ' + testCase.name);
  near(value.em * 1000, value.perMille, 'tracking units from em in ' + testCase.name);
  near(value.px * 0.75, value.pt, 'points from px in ' + testCase.name);
  near(value.px * value.characters, value.addedWidth, 'added width in ' + testCase.name);
  assert.ok(value.em >= -0.5 && value.em <= 2, 'range held in ' + testCase.name);
}

// ---- The exact fixture: every golden, boundary and validation case.
const byKind = (kind) => fixture.cases.filter((testCase) => testCase.kind === kind).length;
assert.equal(fixture.cases.length, 32, 'catalog cases');
assert.equal(byKind('golden'), 18, 'golden cases');
assert.equal(byKind('boundary'), 5, 'boundary cases');
assert.equal(byKind('validation'), 9, 'validation cases');
for (const testCase of fixture.cases) {
  if (testCase.expectedError) {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const value = C.analyze(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (key === 'characters') assert.equal(value[key], expected, testCase.name + '.' + key);
    else near(value[key], expected, testCase.name + '.' + key);
  }
}

// ---- Parsing: surrounding spaces and a leading dot are accepted, exponents and a
// comma decimal are not.
near(C.analyze({ fontSize: ' 16 ', spacing: ' 0.02 ', unit: 'em', text: '' }).px, 0.32, 'trimmed values');
near(C.analyze({ fontSize: '16', spacing: '.5', unit: 'em', text: '' }).em, 0.5, 'leading dot');
near(C.analyze({ fontSize: '16', spacing: '-.25', unit: 'em', text: '' }).px, -4, 'negative leading dot');
near(C.analyze({ fontSize: '16', spacing: '0', unit: 'em', text: '' }).px, 0, 'zero is accepted');
assert.match(failure({ fontSize: '16', spacing: '+1', unit: 'em', text: '' }), /Spacing must be a number/);
assert.match(failure({ fontSize: '16', spacing: '1e1', unit: 'em', text: '' }), /Spacing must be a number/);
assert.match(failure({ fontSize: '16', spacing: '0,5', unit: 'em', text: '' }), /Spacing must be a number/);
assert.match(failure({ fontSize: '-16', spacing: '1', unit: 'em', text: '' }), /Font size must be a positive number/);
assert.equal(C.analyze({ fontSize: '16', spacing: '0.02', unit: 'em' }).characters, 0, 'a missing preview text is empty');

// ---- Catalog contract.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const matches = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(matches.length, 1, 'slug must exist exactly once');
const entry = matches[0];
assert.equal(entry.name, 'Letter-Spacing & Tracking Converter');
assert.equal(entry.category, 'Design');
assert.equal(entry.subcategory, 'Conversion');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.reviewedAt, null);
assert.equal(entry.listed, true);
assert.equal(entry.legacyCategory, null);
assert.equal(new Set(entry.tags).size, entry.tags.length, 'duplicate tags');
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'duplicate aliases');
assert.ok(entry.tags.includes('letter-spacing') && entry.tags.includes('tracking'), 'tags name the subject');
assert.ok(entry.method.length > 800, 'method documents the model, the units and the caveats');
assert.equal(entry.sources.length, 3);
assert.equal(entry.sources[1].url, 'https://www.w3.org/TR/css-values-3/#absolute-lengths');
assert.ok(/1\/1000 em/.test(entry.sources[2].title), 'the tracking unit is cited');
assert.deepEqual(entry.testCases, fixture.cases, 'the catalog cases are the fixture cases');

// ---- Page contract: shared shell, accessible controls, no runtime foreign APIs.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|WebSocket/.test(html), 'network or storage API found');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'remote script');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'remote stylesheet');
assert.ok(!/on(?:click|input|change|submit)=/i.test(html), 'inline handler');
assert.ok(!/\beval\s*\(|new\s+Function\b/.test(html), 'unsafe script evaluation');
assert.ok(html.includes('<form id="ls-form" novalidate>'), 'form missing');
assert.ok(html.includes('type="submit"'), 'submit missing');
assert.ok(html.includes('role="alert"'), 'error announcement missing');
assert.ok(html.includes('aria-live="polite" aria-atomic="true"'), 'result region missing');
assert.ok(html.includes('/assets/app.js') && html.includes('/assets/style.css'), 'shared shell assets missing');
assert.ok(html.includes('<option value="em" selected>'), 'em is the default unit');
assert.ok(html.includes('min-height:44px'), 'controls must stay at a 44 px touch target');
assert.ok(/@media \(max-width:360px\)/.test(html), 'small-screen rule missing');
assert.ok(html.includes('var(--on-accent,#fff)'), 'the primary button uses the on-accent token');
assert.ok(!/style="[^"]*width:\s*\d{3,}px/.test(html), 'fixed wide inline styles');
for (const id of ['font-size', 'spacing', 'unit', 'text']) {
  assert.ok(html.includes('for="' + id + '"'), 'missing label for ' + id);
  assert.ok(html.includes('id="' + id + '"'), 'missing control ' + id);
}
for (const id of ['ls-form', 'ls-err', 'ls-out', 'reset', 'submit', 'preview-on', 'sizes']) {
  assert.ok(html.includes('id="' + id + '"'), 'missing id ' + id);
}

const publicCount = catalog.tools.filter((tool) => tool.listed).length;
assert.equal(publicCount, 2509, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Design').length, 68, 'Design count');

console.log('letter-spacing: ' + fixture.cases.length + ' catalog cases, the Fraction fixture, the unit identities and page contracts passed');
