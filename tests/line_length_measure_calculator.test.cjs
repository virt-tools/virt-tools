/* Line length: the fixture is produced by a separate reference from the
   definition (advance width x count over the column), the identities that
   follow from the wrap, the Butterick guidance band, and the page and
   catalog contracts. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'line-length-measure-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* linelength-core:start */';
const endMarker = '/* linelength-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = LineLengthCore;', sandbox);
const C = sandbox.module.exports;

const fixture = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/line_length_measure_vectors.json'), 'utf8'));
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
const MONO = { default: 0.5, ' ': 0.5 };
const sample = 'The quick brown fox jumps over the lazy dog and keeps running through the field.';

// ---- Constants the page turns on.
assert.equal(JSON.stringify(C.LIMITS), JSON.stringify({ fontSize: [10, 72], container: [200, 2400], target: [30, 120] }));
assert.equal(JSON.stringify(C.BAND), JSON.stringify([45, 90]));

// ---- Advances are em units, with the default filling every missing glyph.
near(C.widthEm('abc', MONO), 1.5, 'three monospace characters');
near(C.widthEm('W', { default: 0.5, W: 1 }), 1, 'the override wins');
near(C.widthEm('Wx', { default: 0.5, W: 1 }), 1.5, 'default fills the gap');

// ---- The default: 16 px monospace in a 680 px column.
const r = C.analyze({ text: sample, advances: MONO, fontSize: '16', container: '680', target: '66' });
near(r.averageAdvance, 8, 'average advance');
assert.equal(r.charsPerLine, 85, '85 characters per line');
assert.equal(r.textLength, 80);
assert.equal(r.lines, 1);
assert.equal(r.firstLine, 80, 'the 80-character sample fits');
assert.equal(r.longestLine, 80);
assert.equal(r.shortestLine, 80);
near(r.targetWidth, 528, 'target width');
near(r.targetSize, 12.423529411764706, 'target font size');
near(r.alphabets, 680 / 208, 'alphabets');
assert.equal(r.band, 'within');
assert.equal(r.overflow, false);

// ---- Identities that hold for every case.
for (const testCase of fixture.cases) {
  if (!testCase.expected) continue;
  const value = C.analyze(testCase.input);
  const text = testCase.input.text.replace(/\s+/g, ' ').trim();
  near(value.averageAdvance, C.widthEm(text, testCase.input.advances) * value.fontSize / text.length, 'average identity in ' + testCase.name);
  assert.equal(value.charsPerLine, Math.floor(value.container / value.averageAdvance), 'characters identity in ' + testCase.name);
  near(value.targetWidth, value.target * value.averageAdvance, 'target width identity in ' + testCase.name);
  near(value.targetSize, value.fontSize * value.targetWidth / value.container, 'target size identity in ' + testCase.name);
  near(value.alphabets, value.container / (C.widthEm('abcdefghijklmnopqrstuvwxyz', testCase.input.advances) * value.fontSize), 'alphabet identity in ' + testCase.name);
  assert.ok(value.lines >= 1 && value.firstLine >= 1, 'at least one line in ' + testCase.name);
  assert.ok(value.shortestLine <= value.firstLine && value.firstLine <= value.longestLine, 'line order in ' + testCase.name);
  if (value.lines === 1) assert.equal(value.firstLine, value.textLength, 'one line holds the whole sample in ' + testCase.name);
}

// ---- The independent fixture: every golden, boundary and validation case.
const byKind = (kind) => fixture.cases.filter((testCase) => testCase.kind === kind).length;
assert.equal(fixture.cases.length, 25, 'catalog cases');
assert.equal(byKind('golden'), 5);
assert.equal(byKind('boundary'), 5);
assert.equal(byKind('validation'), 15);
for (const testCase of fixture.cases) {
  if (testCase.expectedError) {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const value = C.analyze(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (typeof expected === 'number') near(value[key], expected, testCase.name + '.' + key);
    else assert.equal(value[key], expected, testCase.name + '.' + key);
  }
}

// ---- Parsing: surrounding spaces are accepted, anything else is refused.
near(C.analyze({ text: '  ' + sample + '  ', advances: MONO, fontSize: ' 16 ', container: ' 680 ', target: ' 66 ' }).averageAdvance, 8, 'trimmed values');
assert.match(failure({ text: 'x', advances: MONO, fontSize: '1e1', container: '680', target: '66' }), /positive number/);
assert.match(failure({ text: 'x', advances: MONO, fontSize: '-16', container: '680', target: '66' }), /positive number/);
assert.match(failure({ text: 'x', advances: { default: 0.5, ' ': -1 }, fontSize: '16', container: '680', target: '66' }), /positive numbers/);
assert.equal(failure({ text: 'x'.repeat(5001), advances: MONO, fontSize: '16', container: '680', target: '66' }), 'Sample text must be 5000 characters or fewer.');

// ---- A word wider than the column is reported, not silently clamped.
const overflow = C.analyze({ text: 'through', advances: MONO, fontSize: '72', container: '200', target: '30' });
assert.equal(overflow.overflow, true);
assert.equal(overflow.lines, 1);

// ---- Catalog contract.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const matches = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(matches.length, 1, 'slug must exist exactly once');
const entry = matches[0];
assert.equal(entry.name, 'Line Length & Measure Calculator');
assert.equal(entry.category, 'Design');
assert.equal(entry.subcategory, 'Estimation & calculation');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.reviewedAt, null);
assert.equal(entry.listed, true);
assert.equal(entry.legacyCategory, null);
assert.equal(new Set(entry.tags).size, entry.tags.length, 'duplicate tags');
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'duplicate aliases');
assert.ok(entry.tags.includes('line-length') && entry.tags.includes('characters-per-line'), 'tags name the subject');
assert.ok(entry.method.length > 800, 'method documents the model, the limits and the caveats');
assert.equal(entry.sources.length, 1);
assert.equal(entry.sources[0].url, 'https://practicaltypography.com/line-length.html');
assert.deepEqual(entry.testCases, fixture.cases, 'the catalog cases are the fixture cases');

// ---- Page contract: shared shell, accessible controls, no runtime foreign APIs.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|WebSocket/.test(html), 'network or storage API found');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'remote script');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'remote stylesheet');
assert.ok(!/on(?:click|input|change|submit)=/i.test(html), 'inline handler');
assert.ok(!/\beval\s*\(|new\s+Function\b/.test(html), 'unsafe script evaluation');
assert.ok(html.includes('<form id="measure-form" novalidate>'), 'form missing');
assert.ok(html.includes('type="submit"'), 'submit missing');
assert.ok(html.includes('role="alert"'), 'error announcement missing');
assert.ok(html.includes('aria-live="polite" aria-atomic="true"'), 'result region missing');
assert.ok(html.includes('/assets/app.js') && html.includes('/assets/style.css'), 'shared shell assets missing');
assert.ok(html.includes('<textarea id="sample"'), 'sample textarea missing');
assert.ok(html.includes('min-height:44px'), 'controls must stay at a 44 px touch target');
assert.ok(/@media \(max-width:360px\)/.test(html), 'small-screen rule missing');
for (const id of ['font', 'size', 'weight', 'width', 'target', 'sample']) {
  assert.ok(html.includes('for="' + id + '"'), 'missing label for ' + id);
  assert.ok(html.includes('id="' + id + '"'), 'missing control ' + id);
}
for (const id of ['measure-form', 'measure-err', 'measure-out', 'reset', 'submit']) {
  assert.ok(html.includes('id="' + id + '"'), 'missing id ' + id);
}

const publicCount = catalog.tools.filter((tool) => tool.listed).length;
assert.equal(catalog.tools.length, 2841, 'catalog total');
assert.equal(publicCount, 2580, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Design').length, 71, 'Design count');

console.log('line-length: ' + fixture.cases.length + ' catalog cases, the reference fixture, the wrap identities and page contracts passed');
