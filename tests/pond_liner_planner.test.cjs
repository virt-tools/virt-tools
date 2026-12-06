/* Regression checks for the Pond Liner & Pump Planner: the catalog cases, the
   liner/volume/pump identities, refusals and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'pond-liner-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* pond-liner-core:start */';
const endMarker = '/* pond-liner-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = PondLinerCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Pond Liner & Pump Planner');
assert.equal(record.category, 'Home & Garden');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
for (const tag of ['home-&-garden', 'pond', 'liner', 'water-garden', 'pump', 'volume']) {
  assert.ok(record.tags.includes(tag), `tag ${tag}`);
}
assert.ok(record.aliases.length >= 12, 'aliases cover the search spellings');
assert.ok(record.method.length > 900, 'method records the arithmetic');
assert.equal(record.sources.length, 3, 'three sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'every source has an https URL');
  assert.ok(source.title.length > 60, 'the source titles describe what they support');
}
assert.match(record.sources[0].url, /SRAC|103%20Calculating|103 .*Calculating|103%20CalculatingAreaVolume/i,
  'the first source is SRAC 103');

assert.equal(catalog.tools.length, 2773, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2512, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Home & Garden').length, 68, 'Home & Garden count');

// The slug, name and aliases must not be shared with another record.
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const others = [tool.slug, tool.name, ...(tool.aliases || [])].map((value) => value.toLowerCase());
  for (const value of [record.slug, record.name, ...record.aliases]) {
    assert.ok(!others.includes(value.toLowerCase()), `"${value}" collides with ${tool.slug}`);
  }
}

const baseInput = { length: '10', width: '8', maxDepth: '3', avgDepth: '2', overlap: '1', turnover: '2' };
const build = (overrides = {}) => C.calculate({ ...baseInput, ...overrides });
const failure = (overrides) => {
  try {
    build(overrides);
  } catch (error) {
    return error.message;
  }
  return null;
};
const close = (actual, expected, label, tolerance = 1e-9) => {
  assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)),
    `${label}: expected ${expected}, got ${actual}`);
};

const base = build();
assert.equal(base.linerLength, 18);
assert.equal(base.linerWidth, 16);
assert.equal(base.buyLength, 18);
assert.equal(base.buyWidth, 16);
assert.equal(base.linerArea, 288);
assert.equal(base.cubicFeet, 160);
close(base.gallons, 160 * 1728 / 231, 'default gallons');
close(base.litres, 160 * 28.316846592, 'default litres');
close(base.pumpGph, 160 * 1728 / 231 / 2, 'default pump');
assert.equal(base.flatBottom, false);

const cases = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of record.testCases) {
  cases[testCase.kind] += 1;
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, `${testCase.name}: refusal text`);
    continue;
  }
  const result = C.calculate(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    const actual = result[key];
    if (typeof expected === 'number') {
      assert.ok(Math.abs(actual - expected) <= 1e-9 * Math.max(1, Math.abs(expected)),
        `${testCase.name}: ${key} expected ${expected}, got ${actual}`);
    } else {
      assert.equal(actual, expected, `${testCase.name}: ${key}`);
    }
  }
}
assert.equal(cases.golden, 9, 'nine golden cases');
assert.equal(cases.boundary, 7, 'seven boundary cases');
assert.equal(cases.validation, 17, 'seventeen validation cases');
assert.equal(record.testCases.length, 33, 'thirty-three catalog cases');

// ---- The liner is the pond outline plus two walls of depth plus the edge on both sides.
const lengths = ['1', '2', '5', '10.5', '20', '100'];
const widths = ['1', '3', '8', '12.75', '50'];
const maxDepths = ['0.5', '1', '2.5', '6', '20'];
const overlaps = ['0', '0.5', '1', '10'];
const turnovers = ['0.5', '1', '2', '24'];
let grids = 0;
for (const length of lengths) {
  for (const width of widths) {
    for (const maxDepth of maxDepths) {
      for (const overlap of overlaps) {
        for (const turnover of turnovers) {
          const avgDepth = String(Math.round(Math.min(Number(maxDepth), Number(maxDepth) * 0.7) * 100) / 100);
          const result = build({ length, width, maxDepth, avgDepth, overlap, turnover });
          const L = Number(length);
          const W = Number(width);
          const D = Number(maxDepth);
          const A = Number(avgDepth);
          const O = Number(overlap);
          close(result.linerLength, L + 2 * D + 2 * O, 'liner length');
          close(result.linerWidth, W + 2 * D + 2 * O, 'liner width');
          assert.equal(result.buyLength, Math.ceil(result.linerLength), 'purchase length rounds up');
          assert.equal(result.buyWidth, Math.ceil(result.linerWidth), 'purchase width rounds up');
          close(result.linerArea, result.linerLength * result.linerWidth, 'liner area');
          close(result.cubicFeet, L * W * A, 'cubic feet');
          close(result.gallons, L * W * A * C.GALLONS_PER_CUBIC_FOOT, 'gallons');
          close(result.litres, L * W * A * 28.316846592, 'litres');
          close(result.pumpGph * result.turnover, result.gallons, 'turnover returns the volume');
          close(result.pumpLph, result.pumpGph * 3.785411784, 'pump litres per hour');
          close(result.bandLowGph, result.gallons / 2, 'band low is half an exchange');
          close(result.bandHighGph, result.gallons, 'band high is one exchange');
          assert.equal(result.flatBottom, avgDepth === maxDepth, 'flat-bottom flag');
          assert.ok(result.gallons > 0, 'positive volume');
          grids += 1;
        }
      }
    }
  }
}
assert.equal(grids, 2400, 'grid coverage');

// ---- The liner ignores the average depth and the volume ignores the depth extremes.
const linerA = build({ avgDepth: '0.1' });
const linerB = build({ avgDepth: '3' });
assert.equal(linerA.linerLength, linerB.linerLength, 'the liner does not use the average depth');
assert.equal(linerA.linerWidth, linerB.linerWidth, 'the liner does not use the average depth');
close(build({ avgDepth: '1' }).gallons * 2, build({ avgDepth: '2' }).gallons, 'volume doubles with average depth');
close(build({ turnover: '1' }).pumpGph, build({ turnover: '2' }).pumpGph * 2, 'flow halves with a longer turnover');
close(build({ maxDepth: '6' }).gallons, build({ maxDepth: '3' }).gallons, 'volume ignores the maximum depth');
close(build({ maxDepth: '6', avgDepth: '2' }).linerLength, 10 + 12 + 2, 'maximum depth drives the liner');

// ---- Monotone: a deeper average holds more water and a longer pond needs a longer sheet.
let previous = 0;
for (let step = 10; step <= 200; step += 1) {
  const avgDepth = String(step / 100);
  const result = build({ avgDepth, maxDepth: '20' });
  assert.ok(result.gallons >= previous, 'gallons are monotone in average depth');
  previous = result.gallons;
}
previous = 0;
for (let step = 1; step <= 200; step += 1) {
  const result = build({ length: String(step * 2) });
  assert.ok(result.linerLength >= previous, 'liner length is monotone in pond length');
  previous = result.linerLength;
}

// ---- Random values keep every identity.
let seed = 0x51ed270b;
const random = () => {
  seed = (1664525 * seed + 1013904223) >>> 0;
  return seed / 0x100000000;
};
const round2 = (value) => Math.round(value * 100) / 100;
for (let step = 0; step < 300; step += 1) {
  const maxDepth = round2(0.5 + random() * 19.5);
  const avgDepth = round2(0.1 + random() * (maxDepth - 0.1));
  const input = {
    length: String(round2(1 + random() * 499)),
    width: String(round2(1 + random() * 499)),
    maxDepth: String(maxDepth),
    avgDepth: String(avgDepth),
    overlap: String(round2(random() * 10)),
    turnover: String(round2(0.5 + random() * 23.5)),
  };
  const result = build(input);
  close(result.gallons, result.cubicFeet * C.GALLONS_PER_CUBIC_FOOT, 'random gallons');
  close(result.pumpGph * result.turnover, result.gallons, 'random turnover identity');
  assert.equal(result.buyLength, Math.ceil(result.linerLength), 'random purchase length');
  assert.ok(result.linerLength >= Number(input.length) + 2 * Number(input.maxDepth),
    'the liner always covers both walls');
}

// ---- Refusal edges and accepted spellings beyond the catalog cases.
const extra = [
  [{ length: ' 10 ' }, null],
  [{ length: '010' }, null],
  [{ length: '10.0' }, null],
  [{ length: '10.' }, 'The pond length must be from 1 to 500 ft, with at most two decimals.'],
  [{ length: '.5' }, 'The pond length must be from 1 to 500 ft, with at most two decimals.'],
  [{ length: '1e1' }, 'The pond length must be from 1 to 500 ft, with at most two decimals.'],
  [{ length: '-5' }, 'The pond length must be from 1 to 500 ft, with at most two decimals.'],
  [{ width: 'ten' }, 'The pond width must be from 1 to 500 ft, with at most two decimals.'],
  [{ maxDepth: '20' }, null],
  [{ maxDepth: '2', avgDepth: '2.5' }, 'The average depth cannot exceed the maximum depth.'],
  [{ maxDepth: '2', avgDepth: '20' }, 'The average depth cannot exceed the maximum depth.'],
  [{ overlap: '0' }, null],
  [{ turnover: '24' }, null],
  [{ turnover: '' }, 'Turnover time is required.'],
];
for (const [input, message] of extra) {
  assert.equal(failure(input), message, `extra refusal: ${JSON.stringify(input)}`);
}
assert.equal(build({ length: '010' }).length, 10, 'leading zeros are read as a number');
assert.equal(build({ length: '10.0' }).length, 10, 'a trailing zero is accepted');
assert.equal(build({ maxDepth: '20', avgDepth: '20' }).flatBottom, true, 'the maximum average is allowed');
assert.equal(build({ overlap: '0' }).linerLength, 16, 'no edge means no overlap');
assert.equal(failure({ maxDepth: '2', avgDepth: '2.01' }), 'The average depth cannot exceed the maximum depth.',
  'the average depth is checked before the range');

// ---- Page contract.
for (const id of ['in-length', 'in-width', 'in-maxdepth', 'in-avgdepth', 'in-overlap', 'in-turnover',
  'pond-form', 'out', 'err']) {
  assert.ok(html.includes(`id="${id}"`), `field ${id}`);
}
for (const id of ['in-length', 'in-width', 'in-maxdepth', 'in-avgdepth', 'in-overlap', 'in-turnover']) {
  assert.ok(html.includes(`<label class="f" for="${id}">`), `label for ${id}`);
}
assert.match(html, /aria-live="polite"/, 'the result region announces changes');
assert.match(html, /aria-atomic="true"/, 'the result region is announced as a whole');
assert.match(html, /role="alert"/, 'the error region is announced');
assert.match(html, /<div id="site-header"><\/div>/, 'the shared header mount is present');
assert.ok(!/https?:\/\//.test(html.slice(html.indexOf('<body>'))), 'the page body has no external URLs');
assert.ok(!/\.back\b/.test(html), 'the page adds no back link');
assert.ok(!/src="\/assets\/(?!app|theme-init)/.test(html), 'the page loads only the shared scripts');
assert.ok(html.includes('color:var(--on-accent,#fff)'), 'the primary button uses the theme on-accent token');
assert.ok(html.includes('does not design filtration'), 'the page states what it does not do');

console.log(`${slug}: ${record.testCases.length} catalog cases, ${grids} identity grids, `
  + 'monotonicity and random sweeps, refusals and page contract ok');
