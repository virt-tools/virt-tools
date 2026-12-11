/* Regression checks for the Milling Chip Thinning Calculator: catalog cases,
   an independent trigonometric model over random inputs, number notation, the
   page contract and catalog integrity. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'milling-chip-thinning-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* mct-core:start */';
const endMarker = '/* mct-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = MillingChipCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Milling Chip Thinning Calculator');
assert.equal(record.category, 'Mechanical & Structural Engineering');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'moderate');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.tags.includes('chip-thinning') && record.tags.includes('effective-diameter'));
assert.ok(record.method.length > 900, 'method records the arithmetic');
assert.ok(Array.isArray(record.sources) && record.sources.length >= 1, 'a source is recorded');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 60, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url.includes('sandvik.coromant.com')), 'Sandvik source');

const run = (input) => C.calculate(input);
const failure = (input) => {
  try {
    C.calculate(input);
  } catch (error) {
    return error.message;
  }
  return null;
};

const kinds = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of record.testCases) {
  kinds[testCase.kind] = (kinds[testCase.kind] || 0) + 1;
  if (testCase.kind === 'validation') {
    const message = failure(testCase.input);
    assert.ok(message, `${testCase.name}: expected a refusal`);
    assert.ok(
      message.includes(testCase.expectedError),
      `${testCase.name}: "${message}" does not mention "${testCase.expectedError}"`
    );
    continue;
  }
  const result = run(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    assert.equal(result[key], expected, `${testCase.name}: ${key}`);
  }
  assert.ok(result.feedPerTooth > 0 && result.spindleSpeed > 0 && result.tableFeed > 0, `${testCase.name}: positive output`);
}
assert.equal(kinds.golden, 8, 'eight golden cases');
assert.equal(kinds.boundary, 4, 'four boundary cases');
assert.equal(kinds.validation, 12, 'twelve validation cases');
assert.equal(record.testCases.length, 24, 'twenty-four catalog cases');

// ---- Independent model: the engagement angle as a trig relation, not the
// square-root form the page uses. ----
const DEG = 180 / Math.PI;
const r = (value, places) => Math.round(value * Math.pow(10, places)) / Math.pow(10, places);

function reference(input) {
  const mode = input.mode == null ? 'side' : String(input.mode);
  const num = (raw, fallback) => Number(String(raw == null ? fallback : raw).replace(',', '.'));
  const D = num(input.diameter, 10);
  const chip = num(input.chip, 0.05);
  const teeth = Math.round(num(input.flutes, 4));
  const vc = num(input.speed, 150);
  const ap = num(input.depth, 0.5);
  const ae = num(input.stepover, 1);
  const ball = mode !== 'side';
  const effective = ball && ap < D / 2 ? D * Math.sin(Math.acos(1 - 2 * ap / D)) : D;
  const axial = ball ? D / effective : 1;
  let radial = 1;
  let angle = null;
  if (mode !== 'ball-center') {
    const ratio = ae / (ball ? effective : D);
    if (ratio < 0.5) {
      angle = Math.acos(1 - 2 * ratio);
      radial = 1 / Math.sin(angle);
    } else {
      angle = Math.PI / 2;
      radial = 1;
    }
  }
  const total = axial * radial;
  const rpm = 1000 * vc / (Math.PI * effective);
  return {
    mode,
    effectiveDiameter: r(effective, 4),
    diameterRatio: r(100 * effective / D, 2),
    engagementAngle: angle == null ? null : r(angle * DEG, 2),
    radialFactor: r(radial, 4),
    axialFactor: r(axial, 4),
    totalFactor: r(total, 4),
    feedPerTooth: r(chip * total, 5),
    chipWithoutCompensation: r(chip / total, 5),
    spindleSpeed: Math.round(rpm),
    tableFeed: r(chip * total * teeth * rpm, 1)
  };
}

let seed = 20261211;
const random = () => {
  seed = (seed * 48271) % 2147483647;
  return seed / 2147483647;
};
const round3 = (value) => Math.round(value * 1000) / 1000;
const round4 = (value) => Math.round(value * 10000) / 10000;

let randomCases = 0;
for (let round = 0; round < 200; round++) {
  const mode = ['side', 'ball-center', 'ball-side'][Math.floor(random() * 3)];
  const diameter = round3(0.5 + random() * 40);
  const chip = round4(0.002 + random() * 0.2);
  const flutes = 1 + Math.floor(random() * 8);
  const speed = Math.round((20 + random() * 300) * 10) / 10;
  const depth = round3(0.05 + random() * (diameter / 2 - 0.05));
  const effective = diameter * Math.sin(Math.acos(1 - 2 * depth / diameter));
  const limit = Math.min(diameter, effective) / 2;
  const stepover = round3(0.05 + random() * (limit - 0.05));
  const input = {
    mode,
    diameter: String(diameter),
    chip: String(chip),
    flutes: String(flutes),
    speed: String(speed),
    depth: String(depth),
    stepover: String(stepover)
  };
  const actual = run(input);
  const expected = reference(input);
  for (const key of Object.keys(expected)) {
    assert.equal(actual[key], expected[key], `${JSON.stringify(input)} ${key}`);
  }
  randomCases++;
}
assert.equal(randomCases, 200);

// ---- Notation, defaults and the two thinning terms. ----
const base = { mode: 'side', diameter: '10', stepover: '1', chip: '0.05', flutes: '4', speed: '150' };
assert.deepEqual(run({}), run(base), 'empty input takes the documented defaults');
assert.deepEqual(run({ diameter: 10, stepover: 1, chip: 0.05, flutes: 4, speed: 150 }), run(base), 'integers equal their strings');
assert.equal(run({ ...base, chip: '0,05' }).feedPerTooth, run(base).feedPerTooth, 'decimal comma');
assert.equal(run({ ...base, diameter: '1e1' }).effectiveDiameter, 10, 'exponent notation');
assert.equal(run({ ...base, flutes: ' 4 ' }).feedPerTooth, run(base).feedPerTooth, 'spaces are trimmed');
assert.ok(failure({ ...base, chip: '\u22120.05' }).includes('between 0.001 and 0.5'), 'unicode minus is read as a sign');
assert.equal(run({ ...base, chip: '0.0500' }).feedPerTooth, run(base).feedPerTooth, 'trailing zeros are accepted');
assert.equal(run({ ...base, stepover: '5' }).totalFactor, 1, 'half the diameter needs no compensation');
assert.equal(run({ ...base, stepover: '4.999' }).radialFactor, 1, 'just below half still reads as engaged');
assert.equal(run({ ...base, stepover: '0.1' }).totalFactor, 5.0252, 'one percent engagement is the published 5.03 factor');
assert.equal(run({ ...base, stepover: '2.5' }).totalFactor, 1.1547, 'a quarter-diameter stepover is 1.1547');
assert.equal(run({ ...base, stepover: '1' }).engagementAngle, 36.87, 'the engagement angle is arccos(1 - 2 ae / D)');
assert.equal(run({ mode: 'ball-center', depth: '5' }).axialFactor, 1, 'the ball radius is the full diameter');
assert.equal(run({ mode: 'ball-center', depth: '0.5' }).diameterRatio, 43.59, 'a shallow ball cut engages 43.59 percent');
assert.equal(run({ mode: 'ball-center' }).radialFactor, 1, 'a centred ball cut has no radial term');
assert.equal(run(base).axialFactor, 1, 'a square-shoulder side cut has no axial term');
assert.ok(Array.isArray(run(base).guideRows) && run(base).guideRows.length === 11, 'the side guide lists eleven engagements');
assert.ok(run({ mode: 'ball-side', depth: '0.5', stepover: '0.3' }).guideRows.length === 8, 'the ball guide lists eight depths');
assert.equal(run({ ...base, stepover: '0.1' }).warnings.length, 2, 'a very light cut warns twice');
assert.ok(run({ ...base, stepover: '5' }).warnings.some((text) => text.includes('no thinning compensation')), 'half engagement warns');
assert.equal(run(base).warnings.length, 0, 'the default cut carries no warning');
assert.ok(run({ mode: 'ball-center', depth: '7' }).warnings.some((text) => text.includes('ball radius')), 'a deep ball cut warns');
assert.equal(run(base).headline, '0.08333 mm/tooth', 'the headline is the compensated feed');

// ---- Page contract. ----
assert.ok(html.includes('<html lang="en">'));
assert.equal((html.match(/<script/g) || []).length, 3, 'one inline script plus theme-init and app.js');
assert.equal((html.match(/<script(?![^>]*\bsrc=)/g) || []).length, 1, 'exactly one inline script');
assert.ok(!/(?:src|href)="https?:\/\//.test(html), 'no external assets');
for (const forbidden of ['fetch(', 'XMLHttpRequest', 'localStorage', 'sessionStorage', 'WebSocket', 'indexedDB', 'navigator.sendBeacon']) {
  assert.ok(!html.includes(forbidden), `offline page does not use ${forbidden}`);
}
assert.equal((html.match(/<input\b/g) || []).length, 6, 'six numeric fields');
assert.equal((html.match(/<select\b/g) || []).length, 1, 'one cut selector');
assert.equal((html.match(/<option\b/g) || []).length, 3, 'three cut options');
for (const id of ['mode', 'diameter', 'stepover', 'depth', 'chip', 'flutes', 'speed']) {
  assert.ok(html.includes(`<label for="${id}">`), `label for ${id}`);
  assert.ok(html.includes(`id="${id}"`), `control ${id}`);
}
assert.ok(/id="mct-out" aria-live="polite"/.test(html), 'live result region');
assert.ok(/id="mct-warn" role="status"/.test(html), 'live warning region');
assert.ok(/<button type="submit">Work out the feed<\/button>/.test(html), 'submit button');
assert.ok(html.includes('chip thinning') && html.includes('D<sub>cap</sub>'), 'notes carry the two terms');
assert.ok(html.includes('arccos(1') && html.includes('half the diameter'), 'notes state the geometry');
assert.ok(!/←\s*(?:All tools|Back to all tools)/.test(html), 'no page-level back link');

// ---- Catalog integrity and duplicate-name guard. ----
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
assert.equal(catalog.tools.length, 2888, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2627, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Mechanical & Structural Engineering').length, 73,
  'Mechanical & Structural Engineering count');
const names = new Map();
for (const tool of catalog.tools) {
  if (tool.slug === record.slug) continue;
  for (const value of [tool.slug, tool.name, ...(tool.aliases || [])]) {
    names.set(String(value).toLowerCase(), tool.slug);
  }
}
for (const value of [record.slug, record.name, ...record.aliases]) {
  assert.equal(names.get(String(value).toLowerCase()), undefined, `duplicate name or alias: ${value}`);
}
assert.ok(fs.existsSync(path.join(root, 'frontend/tools', record.slug, 'index.html')));

console.log(`${slug}: ${record.testCases.length} catalog cases, ${randomCases} random cuts match the independent trigonometric model, notation and page contract green`);
