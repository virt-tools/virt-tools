/* Font metric override calculator: the fixture is produced by an independent Fraction
   model built from the published definitions (unitsPerEm is the em, size-adjust is the
   ratio of the two average character widths, and the metric overrides are the target
   ratios divided by the size adjustment because size-adjust scales the metrics too), the
   identities that follow from those definitions, the parsing contract, and the page and
   catalogue contracts. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'font-metric-override-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* fontmetric-core:start */';
const endMarker = '/* fontmetric-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = FontMetricCore;', sandbox);
const C = sandbox.module.exports;

const fixture = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/font_metric_vectors.json'), 'utf8'));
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
const base = (overrides) => Object.assign({
  targetFamily: 'Web Font',
  targetUnitsPerEm: '2048',
  targetAscent: '1900',
  targetDescent: '-500',
  targetLineGap: '0',
  targetAvgWidth: '1024',
  fallbackFamily: 'Fallback Font',
  fallbackUnitsPerEm: '2048',
  fallbackAscent: '1854',
  fallbackDescent: '-434',
  fallbackLineGap: '67',
  fallbackAvgWidth: '900'
}, overrides || {});

// ---- The constants the page turns on.
assert.equal(C.LIMITS.unitsPerEm[0], 16, 'unitsPerEm floor');
assert.equal(C.LIMITS.unitsPerEm[1], 16384, 'unitsPerEm ceiling, the OpenType head range');
assert.equal(C.LIMITS.fontUnit[0], -32768, 'FWORD floor');
assert.equal(C.LIMITS.fontUnit[1], 32767, 'FWORD ceiling');
assert.equal(C.SAMPLE_PX, 16, 'the line box is reported at 16 px type');

// ---- Parsing contract.
assert.equal(C.parseName('  Inter  ', 'Font family'), 'Inter', 'the name is trimmed');
assert.equal(C.parseName("O'Neill Sans", 'Font family'), "O'Neill Sans", 'an apostrophe is allowed');
assert.match(failure(base({ targetFamily: 'Web;color:red' })), /Font family may use/);
assert.equal(C.parseUnitsPerEm(' 2048 ', 'Units per em'), 2048, 'a padded value is trimmed');
assert.match(failure(base({ targetUnitsPerEm: '2048.5' })), /^Units per em must be a whole number\.$/);
assert.equal(C.parseUnitsPerEm(' 16 ', 'Units per em'), 16, 'a padded floor is accepted');
assert.equal(C.parseFontUnit('', 'Line gap', false), null, 'a blank optional value is absent');
assert.match(failure(base({ targetAscent: '' })), /^Ascent is required\.$/);
assert.match(failure(base({ targetAscent: '1e3' })), /^Ascent must be a whole number of font units\.$/);
assert.equal(C.parseFontUnit(' -500 ', 'Descent', true), -500, 'a padded descender keeps its sign');

// ---- The example values, field by field.
const r = C.analyze(base());
near(r.target.ascentRatio, 1900 / 2048, 'target ascent ratio');
near(r.target.descentRatio, 500 / 2048, 'target descent ratio, taken as a magnitude');
near(r.target.lineGapRatio, 0, 'target line gap ratio');
near(r.target.widthRatio, 1024 / 2048, 'target width ratio');
near(r.fallback.ascentRatio, 1854 / 2048, 'fallback ascent ratio');
near(r.fallback.lineGapRatio, 67 / 2048, 'fallback line gap ratio');
near(r.sizeAdjust, 1024 / 900, 'the size adjustment is the ratio of the average widths');
near(r.sizeAdjustPct, 1024 / 9, 'size-adjust as a percentage');
near(r.emBoxTarget, 2400 / 2048, 'the target line box is ascent + descent + line gap');
near(r.emBoxFallback, (1854 + 434 + 67) / 2048, 'the fallback line box as it renders today');
near(r.lineBoxPx, 2400 / 2048 * 16, 'the line box at 16 px');
assert.equal(r.widthsMatched, true, 'both widths were given');
assert.equal(r.warnings.length, 0, 'a close fallback needs no warning');
assert.match(r.css, /^@font-face \{/, 'the CSS starts with the at-rule');
assert.ok(r.css.includes('font-family: "Fallback Font";'), 'the fallback family');
assert.ok(r.css.includes('src: local("Fallback Font");'), 'the local source');
assert.ok(r.css.includes('size-adjust: ' + r.sizeAdjustPct.toFixed(2) + '%;'), 'size-adjust is printed to two decimals');
assert.ok(r.css.includes('ascent-override: ' + r.ascentOverridePct.toFixed(2) + '%;'), 'ascent-override');
assert.ok(r.css.includes('descent-override: ' + r.descentOverridePct.toFixed(2) + '%;'), 'descent-override');
assert.ok(r.css.includes('line-gap-override: ' + r.lineGapOverridePct.toFixed(2) + '%;'), 'line-gap-override');
assert.ok(r.css.includes('font-family: "Web Font", "Fallback Font", sans-serif;'), 'the stack');

// ---- No widths: the page says so instead of pretending to match the width.
const bare = C.analyze(base({ targetAvgWidth: '', fallbackAvgWidth: '' }));
assert.equal(bare.widthsMatched, false, 'widths are absent');
near(bare.sizeAdjust, 1, 'size-adjust stays at 100 %');
near(bare.ascentOverride, 1900 / 2048, 'the override is the target ratio unchanged');
assert.equal(bare.warnings.length, 1, 'one warning about the missing widths');
assert.match(bare.warnings[0], /size-adjust stays at 100 %/);
assert.equal(C.analyze(base({ targetAvgWidth: '0', fallbackAvgWidth: '0' })).widthsMatched, false, 'a zero width means absent');
assert.equal(C.analyze(base({ targetAvgWidth: '1024', fallbackAvgWidth: '' })).widthsMatched, false, 'one side is not enough');

// ---- Warnings that are not refusals.
assert.match(C.analyze(base({ targetAvgWidth: '1600', targetUnitsPerEm: '1000', fallbackUnitsPerEm: '1000', fallbackAvgWidth: '1000' })).warnings.join(' '), /differ in width by more than 20 %/);
assert.match(C.analyze(base({ targetUnitsPerEm: '1000', targetAscent: '400', targetDescent: '-200', targetLineGap: '0', targetAvgWidth: '500' })).warnings.join(' '), /less than 0\.7 em/);
assert.match(C.analyze(base({ targetUnitsPerEm: '1000', targetAscent: '800', targetDescent: '-200', targetLineGap: '900', targetAvgWidth: '500' })).warnings.join(' '), /more than 1\.5 em/);

// ---- The exact fixture: every golden, boundary and validation case.
const byKind = (kind) => fixture.cases.filter((testCase) => testCase.kind === kind).length;
assert.equal(fixture.cases.length, 32, 'catalog cases');
assert.equal(byKind('golden'), 10, 'golden cases');
assert.equal(byKind('boundary'), 8, 'boundary cases');
assert.equal(byKind('validation'), 14, 'validation cases');
for (const testCase of fixture.cases) {
  if (testCase.expectedError) {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const value = C.analyze(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    near(value[key], expected, testCase.name + '.' + key);
  }
}

// ---- Identities that hold for every accepted input: the overrides reproduce the
// target's line box whatever the size adjustment, and the scaled fallback width is the
// target width.
for (const testCase of fixture.cases) {
  if (testCase.expectedError) continue;
  const value = C.analyze(testCase.input);
  near(value.emBoxAdjusted, value.emBoxTarget, 'line box identity in ' + testCase.name);
  near(value.ascentOverride * value.sizeAdjust, value.target.ascentRatio, 'ascent identity in ' + testCase.name);
  near(value.descentOverride * value.sizeAdjust, value.target.descentRatio, 'descent identity in ' + testCase.name);
  if (value.widthsMatched) {
    near(value.fallback.widthRatio * value.sizeAdjust, value.target.widthRatio, 'width identity in ' + testCase.name);
  }
  assert.ok(value.sizeAdjust >= 0.4 && value.sizeAdjust <= 2.5, 'size adjustment range held in ' + testCase.name);
  assert.ok(value.emBoxAdjusted > 0.01, 'a positive line box in ' + testCase.name);
}

// ---- A deterministic sweep over 500 generated metric pairs: the identities hold, and
// a refusal always names a field rather than leaking an internal code.
let seed = 20261216;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const pick = (low, high) => low + Math.floor(random() * (high - low + 1));
let accepted = 0;
let refused = 0;
for (let index = 0; index < 500; index += 1) {
  const upem = pick(16, 16384);
  const targetUpem = pick(16, 16384);
  const input = base({
    targetUnitsPerEm: String(targetUpem),
    targetAscent: String(Math.round(targetUpem * (0.21 + random() * 1.6))),
    targetDescent: String(-Math.round(targetUpem * (0.02 + random() * 1.5))),
    targetLineGap: String(Math.round(targetUpem * random() * 0.9)),
    targetAvgWidth: random() < 0.25 ? '' : String(pick(100, 32767)),
    fallbackUnitsPerEm: String(upem),
    fallbackAscent: String(Math.round(upem * (0.21 + random() * 1.6))),
    fallbackDescent: String(-Math.round(upem * (0.02 + random() * 1.5))),
    fallbackLineGap: String(Math.round(upem * random() * 0.9)),
    fallbackAvgWidth: random() < 0.25 ? '' : String(pick(100, 32767))
  });
  let value;
  try {
    value = C.analyze(input);
  } catch (error) {
    refused += 1;
    assert.match(error.message, /(average widths|% of the units per em|is required|must be)/, 'refusal names the cause: ' + error.message);
    continue;
  }
  accepted += 1;
  near(value.emBoxAdjusted, value.emBoxTarget, 'sweep line box ' + index, 1e-12);
  if (value.widthsMatched) {
    near(value.fallback.widthRatio * value.sizeAdjust, value.target.widthRatio, 'sweep width ' + index, 1e-12);
  }
  assert.ok(value.ascentOverride > 0 && value.descentOverride > 0, 'positive overrides ' + index);
}
assert.ok(accepted > 300, 'most generated pairs are accepted: ' + accepted);
assert.ok(accepted + refused === 500, 'every generated pair is accounted for');

// ---- Every descriptor stays inside what CSS Fonts accepts as a percentage.
for (const testCase of fixture.cases) {
  if (testCase.expectedError) continue;
  const value = C.analyze(testCase.input);
  for (const key of ['ascentOverridePct', 'descentOverridePct', 'lineGapOverridePct', 'sizeAdjustPct']) {
    assert.ok(value[key] >= 0 && value[key] < 1000, key + ' is a plain percentage in ' + testCase.name);
  }
}

// ---- Catalog contract.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const matches = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(matches.length, 1, 'slug must exist exactly once');
const entry = matches[0];
assert.equal(entry.name, 'Font Metric Override Calculator');
assert.equal(entry.category, 'Design');
assert.equal(entry.subcategory, 'Typography');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.reviewedAt, null);
assert.equal(entry.listed, true);
assert.equal(entry.legacyCategory, null);
assert.equal(new Set(entry.tags).size, entry.tags.length, 'duplicate tags');
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'duplicate aliases');
assert.ok(entry.tags.includes('size-adjust') && entry.tags.includes('font-metrics'), 'tags name the subject');
assert.ok(entry.method.length > 900, 'method documents the model, the units and the caveats');
assert.equal(entry.sources.length, 4);
assert.equal(entry.sources[0].url, 'https://www.w3.org/TR/css-fonts-5/');
assert.equal(entry.sources[1].url, 'https://developer.mozilla.org/en-US/docs/Web/CSS/@font-face/size-adjust');
assert.ok(/unitsPerEm/.test(entry.sources[2].title), 'the em is cited');
assert.ok(/xAvgCharWidth/.test(entry.sources[3].title), 'the average width is cited');
assert.deepEqual(entry.testCases, fixture.cases, 'the catalog cases are the fixture cases');

// ---- Page contract: shared shell, accessible controls, no runtime foreign APIs.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|WebSocket/.test(html), 'network or storage API found');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'remote script');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'remote stylesheet');
assert.ok(!/on(?:click|input|change|submit)=/i.test(html), 'inline handler');
assert.ok(!/\beval\s*\(|new\s+Function\b/.test(html), 'unsafe script evaluation');
assert.ok(html.includes('<form id="fm-form" novalidate>'), 'form missing');
assert.ok(html.includes('type="submit"'), 'submit missing');
assert.ok(html.includes('role="alert"'), 'error announcement missing');
assert.ok(html.includes('aria-live="polite" aria-atomic="true"'), 'result region missing');
assert.ok(html.includes('/assets/app.js') && html.includes('/assets/style.css'), 'shared shell assets missing');
assert.ok(html.includes('min-height:44px'), 'controls must stay at a 44 px touch target');
assert.ok(/@media \(max-width:360px\)/.test(html), 'small-screen rule missing');
assert.ok(html.includes('var(--on-accent,#fff)'), 'the primary button uses the on-accent token');
assert.ok(!/style="[^"]*width:\s*\d{3,}px/.test(html), 'fixed wide inline styles');
for (const id of ['target-family', 'target-units-per-em', 'target-ascent', 'target-descent', 'target-line-gap', 'target-avg-width',
  'fallback-family', 'fallback-units-per-em', 'fallback-ascent', 'fallback-descent', 'fallback-line-gap', 'fallback-avg-width']) {
  assert.ok(html.includes('id="' + id + '"'), 'missing control ' + id);
  assert.ok(html.includes('for="' + id + '"'), 'missing label for ' + id);
}
for (const id of ['fm-form', 'fm-err', 'fm-out', 'reset', 'submit', 'metrics', 'box']) {
  assert.ok(html.includes('id="' + id + '"'), 'missing id ' + id);
}
// The page derives each control's id from its key, camelCase to kebab-case: prove every
// derived id exists, because a mismatch leaves a field null and the page cannot run.
for (const key of ['targetFamily', 'targetUnitsPerEm', 'targetAscent', 'targetDescent', 'targetLineGap',
  'targetAvgWidth', 'fallbackFamily', 'fallbackUnitsPerEm', 'fallbackAscent', 'fallbackDescent',
  'fallbackLineGap', 'fallbackAvgWidth']) {
  const derived = key.replace(/[A-Z]/g, (letter, index) => (index === 0 ? '' : '-') + letter.toLowerCase());
  assert.ok(html.includes('id="' + derived + '"'), 'the script derives a missing control id: ' + derived);
  assert.ok(html.includes('for="' + derived + '"'), 'the label does not point at ' + derived);
}

const publicCount = catalog.tools.filter((tool) => tool.listed).length;
assert.equal(publicCount, 2827, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Design').length, 80, 'Design count');

console.log('font-metric-override: ' + fixture.cases.length + ' catalog cases, ' + accepted + ' sweep pairs, the Fraction fixture, the line box and width identities and page contracts passed');
