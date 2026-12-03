/* Regression checks for the milling scallop height core, page contract and catalog cases. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'frontend/tools/scallop-height-stepover-calculator/index.html'), 'utf8');
const start = html.indexOf('/* scallop-height-core:start */');
const end = html.indexOf('/* scallop-height-core:end */');
assert.ok(start > -1 && end > start, 'scallop height core markers missing');
const core = html.slice(start, end + '/* scallop-height-core:end */'.length);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = ScallopCore;', sandbox);
const C = sandbox.module.exports;

// The core stays free of DOM access so it can be replayed head-less.
assert.doesNotMatch(core, /document\.|window\.|localStorage/, 'the core must not touch the DOM');

const run = (input) => C.build(input);
const rejected = (input, pattern) => assert.throws(() => run(input), pattern);

// The page sample: a 6 mm ball nose at a 0.6 mm stepover (10 % of the diameter).
const sample = run({});
assert.equal(sample.units, 'mm');
assert.equal(sample.mode, 'stepover');
assert.equal(sample.kind, 'ball');
assert.equal(sample.diameter, 6);
assert.equal(sample.cornerRadius, 3);
assert.equal(sample.flatWidth, 0);
assert.equal(sample.stepover, 0.6);
assert.equal(sample.stepoverPercent, 10);
assert.equal(sample.cuspHeight, 0.015);
assert.equal(sample.cuspMicro, 15.04);
assert.equal(sample.rows.length, 9);

// Published pairs: a 10 mm ball at 1 mm reads 0.0251 mm, a 6 mm ball at 0.6 mm
// reads 0.015 mm, and at the same stepover a 12 mm ball halves that to 0.0301 mm.
assert.equal(run({ diameter: '10', corner: '5', stepover: '1' }).cuspHeight, 0.0251);
assert.equal(run({ diameter: '12', corner: '6', stepover: '1.2' }).cuspHeight, 0.0301);
assert.equal(run({ diameter: '6', corner: '3', stepover: '1.2' }).cuspHeight, 0.0606);

// Inverting 0.01 mm on a 6 mm ball returns the 0.4895 mm stepover.
const inverse = run({ mode: 'target', diameter: '6', corner: '3', target: '0.01' });
assert.equal(inverse.stepover, 0.4895);
assert.equal(inverse.cuspHeight, 0.01);
assert.equal(inverse.stepoverPercent, 8.2);

// A bull nose only leaves a cusp once the stepover passes its flat bottom.
const flat = run({ diameter: '12', corner: '1', stepover: '8' });
assert.equal(flat.kind, 'bull');
assert.equal(flat.flatWidth, 10);
assert.equal(flat.cuspHeight, 0);
assert.equal(flat.cuspMicro, 0);
const beyond = run({ diameter: '12', corner: '1', stepover: '11' });
assert.equal(beyond.cuspHeight, 0.134);
assert.equal(beyond.cuspMicro, 133.97);
rejected({ diameter: '12', corner: '1', stepover: '12' }, /^Error: A stepover of 12 mm is not smaller than the 12 mm tool diameter/);

// A square-end cutter has no cusp on a flat floor and cannot take a target.
const square = run({ units: 'in', diameter: '1', corner: '0', stepover: '0.5' });
assert.equal(square.kind, 'square');
assert.equal(square.flatWidth, 1);
assert.equal(square.cuspHeight, 0);
rejected({ corner: '0', mode: 'target', target: '0.01' }, /^Error: A square-end cutter has no corner radius/);

// Inches keep their own precision and are not converted.
const inch = run({ units: 'in', diameter: '0.5', corner: '0.25', stepover: '0.02' });
assert.equal(inch.units, 'in');
assert.equal(inch.cuspHeight, 0.0002);
assert.equal(inch.cuspMicro, 200.08);
const inchTarget = run({ units: 'in', mode: 'target', diameter: '0.25', corner: '0.125', target: '0.0005' });
assert.equal(inchTarget.stepover, 0.02234);
assert.equal(inchTarget.cuspMicro, 500);

// Decimal commas are accepted in every length.
const comma = run({ diameter: '6,35', corner: '3,175', stepover: '0,5' });
assert.equal(comma.diameter, 6.35);
assert.equal(comma.cornerRadius, 3.175);
assert.equal(comma.stepover, 0.5);
assert.equal(comma.cuspHeight, 0.0099);

// Boundaries: the widest stepover below the diameter, the smallest tool, half the
// diameter as a stepover, and a corner radius of exactly half the tool.
assert.equal(run({ diameter: '12', corner: '1', stepover: '11.99' }).cuspHeight, 0.9001);
assert.equal(run({ diameter: '0.1', corner: '0.05', stepover: '0.099' }).cuspHeight, 0.0429);
assert.equal(run({ diameter: '200', corner: '100', stepover: '100' }).cuspHeight, 13.3975);
assert.equal(run({ diameter: '20', corner: '10', stepover: '1' }).kind, 'ball');

// Refusals carry the messages the page shows.
rejected({ diameter: '' }, /^Error: Tool diameter is required\.$/);
rejected({ diameter: '  ' }, /^Error: Tool diameter is required\.$/);
rejected({ diameter: 'abc' }, /^Error: Tool diameter must be a number between 0\.1 and 200 mm\.$/);
rejected({ diameter: '1e1' }, /^Error: Tool diameter must be a number between 0\.1 and 200 mm\.$/);
rejected({ diameter: '0.05' }, /^Error: Tool diameter must be between 0\.1 and 200 mm\.$/);
rejected({ diameter: '201' }, /^Error: Tool diameter must be between 0\.1 and 200 mm\.$/);
rejected({ corner: '3.5' }, /^Error: Corner radius cannot be larger than half the tool diameter \(3 mm\)\.$/);
rejected({ corner: '-1' }, /^Error: Corner radius must be between 0 and 200 mm\.$/);
rejected({ stepover: '0' }, /^Error: Stepover must be greater than zero\.$/);
rejected({ stepover: '6' }, /^Error: A stepover of 6 mm is not smaller than the 6 mm tool diameter/);
rejected({ stepover: '6.5' }, /^Error: A stepover of 6\.5 mm is not smaller/);
rejected({ mode: 'target', target: '0' }, /^Error: Target cusp height must be greater than zero\.$/);
rejected({ mode: 'target', target: '3' }, /^Error: A target cusp of 3 mm is not possible with this cutter: at a full-diameter stepover it leaves 3 mm\.$/);
rejected({ units: 'in', diameter: '9' }, /^Error: Tool diameter must be between 0\.004 and 8 in\.$/);
rejected({ units: 'in', diameter: '0.4', corner: '0.5' }, /^Error: Corner radius cannot be larger than half the tool diameter \(0\.2 in\)\.$/);

// Rounded display values only: a fine cusp keeps its micrometre figure.
const fine = run({ diameter: '1', corner: '0.5', stepover: '0.05' });
assert.equal(fine.cuspHeight, 0.0006);
assert.equal(fine.cuspMicro, 0.63);

// The guide table rises with the stepover and starts at 1 percent.
assert.deepEqual(Array.from(sample.rows, (row) => row.percent), [1, 2, 5, 10, 15, 20, 30, 40, 50]);
let previous = -1;
for (const row of sample.rows) {
  assert.ok(row.cusp >= previous, `cusp must not fall at ${row.percent} %`);
  previous = row.cusp;
  assert.ok(Math.abs(row.stepover - sample.diameter * row.percent / 100) < 1e-9);
}

// Independent model: the surface left by two passes is the lower of the two tool
// profiles, so maximise it numerically instead of re-evaluating the closed form.
function profile(x, radius, flat) {
  const a = Math.abs(x);
  const edge = flat / 2;
  if (a <= edge) return 0;
  const d = a - edge;
  if (d > radius) return Infinity;
  return radius - Math.sqrt(Math.max(0, radius * radius - d * d));
}
function residual(x, radius, flat, step) {
  return Math.min(profile(x, radius, flat), profile(step - x, radius, flat));
}
function numericCusp(radius, flat, step) {
  if (radius <= 0 || step <= flat) return 0;
  const phi = (Math.sqrt(5) - 1) / 2;
  let lo = 0;
  let hi = step / 2;
  let c = hi - phi * (hi - lo);
  let d = lo + phi * (hi - lo);
  let fc = residual(c, radius, flat, step);
  let fd = residual(d, radius, flat, step);
  for (let i = 0; i < 300; i += 1) {
    if (fc > fd) { hi = d; d = c; fd = fc; c = hi - phi * (hi - lo); fc = residual(c, radius, flat, step); }
    else { lo = c; c = d; fc = fd; d = lo + phi * (hi - lo); fd = residual(d, radius, flat, step); }
  }
  return Math.max(fc, fd, residual((lo + hi) / 2, radius, flat, step));
}

let seed = 20261130;
const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
let compared = 0;
for (let i = 0; i < 600; i += 1) {
  const diameter = 0.2 + rand() * 19.8;
  const corner = rand() * diameter / 2;
  const step = diameter * (0.01 + rand() * 0.98);
  const flatWidth = diameter - 2 * corner;
  const expected = numericCusp(corner, flatWidth, step);
  const actual = C.cuspOf(corner, flatWidth, step);
  assert.ok(Math.abs(actual - expected) < 1e-8, `envelope mismatch at ${diameter}/${corner}/${step}: ${actual} vs ${expected}`);
  compared += 1;
}
assert.equal(compared, 600);

// The inverse is exact and never asks for a stepover at or above the diameter.
let inverses = 0;
for (let i = 0; i < 300; i += 1) {
  const diameter = 0.2 + rand() * 19.8;
  const corner = 0.01 + rand() * (diameter / 2 - 0.01);
  const flatWidth = diameter - 2 * corner;
  const target = corner * (0.001 + rand() * 0.99);
  const step = C.stepFor(corner, flatWidth, target);
  assert.ok(step < diameter, 'stepover must stay below the diameter');
  assert.ok(Math.abs(C.cuspOf(corner, flatWidth, step) - target) < 1e-9 * Math.max(1, target));
  inverses += 1;
}
assert.equal(inverses, 300);

// Page contract: shared shell, labelled controls, live region, no inline handlers,
// no off-site requests and no duplicate ids.
assert.match(html, /<html lang="en">/);
assert.match(html, /name="viewport"/);
assert.match(html, /href="\/assets\/style\.css"/);
assert.match(html, /src="\/assets\/app\.js"/);
assert.match(html, /<div id="site-header"><\/div>/);
assert.match(html, /<main>/);
assert.match(html, /<h1>Scallop Height &amp; Stepover Calculator<\/h1>/);
assert.match(html, /aria-live="polite"/);
assert.match(html, /class="note" id="note"/);
assert.doesNotMatch(html, /\son[a-z]+\s*=/i);
assert.doesNotMatch(html, /https?:\/\/(?!www\.w3\.org)/);
assert.doesNotMatch(html, /\beval\(|new Function\(/);
for (const id of ['in-units', 'in-diameter', 'in-corner', 'in-stepover', 'in-target']) {
  assert.match(html, new RegExp(`<label for="${id}">`), `${id} label`);
  assert.match(html, new RegExp(`id="${id}"`), `${id} control`);
}
const ids = Array.from(html.matchAll(/\sid="([^"]+)"/g), (match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'duplicate ids in the page');
// The conditional fields are hidden by the attribute and the page restores display.
assert.match(html, /\.field\[hidden\] \{ display: none; \}/);

// Catalog record, totals and every stored case.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.length, 2679, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, 2418, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs, 'every listed tool record has a page');
const record = catalog.tools.find((tool) => tool.slug === 'scallop-height-stepover-calculator');
assert.ok(record, 'catalog record');
assert.equal(record.name, 'Scallop Height & Stepover Calculator');
assert.equal(record.category, 'Mechanical & Structural Engineering');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'moderate');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.equal(record.legacyCategory, null);
assert.ok(record.tags.includes('mechanical-&-structural-engineering'));
assert.ok(record.tags.includes('estimation-calculation'));
assert.ok(record.tags.includes('scallop-height'));
assert.ok(record.method.length > 800);
assert.ok(record.guidance.length < 500);
assert.equal(record.testCases.length, 26);
assert.equal(record.sources.length, 2);
for (const source of record.sources) {
  assert.ok(source.title.length > 30, 'source titles name the document and the part used');
  assert.match(source.url, /^https:\/\//);
}
assert.equal(catalog.tools.filter((tool) => tool.category === 'Mechanical & Structural Engineering').length, 64, 'Mechanical count');
assert.ok(fs.existsSync(path.join(root, 'frontend/tools', record.slug, 'index.html')));
assert.ok(fs.existsSync(path.join(root, 'frontend/assets/tool-meta', record.slug + '.json')));

// No other record claims this slug, name or alias.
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
// The tags stay specific enough not to shadow an existing record.
const tagOwners = new Map();
for (const tool of catalog.tools) {
  if (tool.slug === record.slug) continue;
  for (const tag of tool.tags || []) tagOwners.set(tag, (tagOwners.get(tag) || []).concat(tool.slug));
}
for (const tag of ['scallop-height', 'cusp-height', 'stepover', 'ball-nose', 'surface-finish']) {
  assert.equal(tagOwners.get(tag), undefined, `tag already claimed: ${tag}`);
}

const kindCounts = record.testCases.reduce((acc, testCase) => {
  acc[testCase.kind] = (acc[testCase.kind] || 0) + 1;
  return acc;
}, {});
assert.ok(kindCounts.golden >= 10, 'golden cases');
assert.ok(kindCounts.boundary >= 5, 'boundary cases');
assert.ok(kindCounts.validation >= 10, 'validation cases');

const fields = ['units', 'mode', 'stepover', 'stepoverPercent', 'cuspHeight', 'cuspMicro', 'flatWidth', 'cornerRadius', 'diameter', 'maxCusp', 'kind'];
for (const testCase of record.testCases) {
  if (testCase.expectedError) {
    assert.throws(() => run(testCase.input), (error) => {
      assert.equal(error.message, testCase.expectedError, testCase.name);
      return true;
    });
    continue;
  }
  const result = run(testCase.input);
  for (const field of fields) {
    assert.equal(result[field], testCase.expected[field], `${testCase.name}: ${field}`);
  }
}

console.log('scallop height calculator checks passed');
