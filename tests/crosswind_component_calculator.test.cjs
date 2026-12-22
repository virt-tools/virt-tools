/* Regression checks for the Crosswind Component Calculator: the catalog cases, the
   component identity, the reciprocal runway, the limit warnings, the refusals and the
   page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'crosswind-component-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* crosswind-core:start */');
const end = html.indexOf('/* crosswind-core:end */');
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + '/* crosswind-core:end */'.length);
assert.ok(!/document\.|window\.|fetch\(|localStorage|XMLHttpRequest/.test(core),
  'the core stays free of DOM, storage and network access');

const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = CrosswindCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Crosswind Component Calculator');
assert.equal(record.category, 'Geography', 'category');
assert.equal(record.subcategory, 'Navigation', 'subcategory');
assert.equal(record.risk, 'low', 'risk');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.legacyCategory, null);
assert.equal(new Set(record.tags).size, record.tags.length, 'duplicate tags');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'duplicate aliases');
assert.ok(record.method.length > 1500, 'method documents the model and its limits');
for (const phrase of ['n x 10 degrees', 'cosine', 'sine', 'reciprocal runway',
  'unrounded component against the limit', 'within 20 per cent', '0.1 knot', 'gust']) {
  assert.ok(record.method.includes(phrase), 'method names ' + phrase);
}
assert.ok(record.guidance && record.guidance.length > 100, 'the guidance is written out');
assert.ok(/AFM\/POH/.test(record.guidance), 'the guidance points at the aircraft manual');
assert.ok(!/bearer|feedback/i.test(JSON.stringify(record)), 'no feedback identifiers');
assert.equal(record.sources.length, 3);
assert.ok(record.sources.some((source) => source.url ===
  'https://www.faa.gov/sites/faa.gov/files/regulations_policies/handbooks_manuals/aviation/phak/13_phak_ch11.pdf'),
  'the PHAK component chart is cited');
assert.ok(record.sources.some((source) => source.url ===
  'https://www.faa.gov/sites/faa.gov/files/regulations_policies/handbooks_manuals/aviation/airplane_handbook/10_afh_ch9.pdf'),
  'the Airplane Flying Handbook crosswind chart is cited');
assert.ok(record.sources.some((source) => source.url ===
  'https://wiki.ivao.aero/en/home/training/documentation/Crosswind_and_Headwind_calculation'),
  'the sine and cosine formula is cited');
assert.ok(record.sources.every((source) => source.title.length > 40 && /^https:\/\//.test(source.url)),
  'every source carries a title and a URL');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'golden').length, 8);
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'boundary').length, 5);
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'validation').length, 12);

// ---- Uniqueness: one record, one page, and nothing else claims a crosswind component.
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1);
assert.equal(catalog.tools.filter((tool) => tool.name === record.name).length, 1);
const rivals = catalog.tools.filter((tool) => /crosswind/i.test(
  [tool.slug, tool.name, tool.description, (tool.tags || []).join(' '), (tool.aliases || []).join(' ')].join(' ')));
assert.deepEqual(rivals.map((tool) => tool.slug), [slug], 'only the new record splits a crosswind');
for (const tag of ['crosswind', 'wind-components', 'runway-wind']) {
  const owners = catalog.tools.filter((tool) => (tool.tags || []).includes(tag));
  assert.deepEqual(owners.map((tool) => tool.slug), [slug], tag + ' belongs to this tool alone');
}

// ---- Catalog totals and the Geography count.
assert.equal(catalog.tools.length, 3144, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, 2882, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Geography').length, 80, 'Geography count');

const close = (actual, expected, message) => {
  assert.ok(Number.isFinite(actual), `${message}: not a finite number`);
  assert.ok(Math.abs(actual - expected) < 1e-9, `${message}: ${actual} vs ${expected}`);
};
const NUMBER_KEYS = ['angle', 'headwind', 'tailwind', 'crosswind', 'gust', 'gustHeadwind',
  'gustCrosswind', 'runwayHeading', 'crossLimitShare', 'reciprocalRunway',
  'reciprocalTailwind', 'reciprocalCrosswind'];
const STRING_KEYS = ['windSide', 'crosswindSide', 'gustCrosswindSide', 'reciprocalCrosswindSide'];
const BOOLEAN_KEYS = ['exceedsCross', 'exceedsTail', 'nearCross'];

for (const testCase of record.testCases) {
  const label = testCase.name;
  const want = testCase.expected;
  if (want.error) {
    assert.throws(() => C.compute(testCase.input), (error) => {
      assert.equal(error.message, want.error, `${label}: wrong refusal`);
      return true;
    }, `${label}: expected a refusal`);
    continue;
  }
  const result = C.compute(testCase.input);
  for (const key of NUMBER_KEYS) {
    if (want[key] === undefined) continue;
    close(result[key], want[key], `${label}: ${key}`);
  }
  for (const key of STRING_KEYS) {
    if (want[key] === undefined) continue;
    assert.equal(result[key], want[key], `${label}: ${key}`);
  }
  for (const key of BOOLEAN_KEYS) {
    if (want[key] === undefined) continue;
    assert.equal(result[key], want[key], `${label}: ${key}`);
  }
  if (want.warning) {
    assert.ok(result.warnings.join(' ').includes(want.warning), `${label}: warning text`);
  } else {
    assert.equal(result.warnings.length, 0, `${label}: nothing to warn about`);
  }
}

// ---- Defaults are the page's own starting point and the published sample problem.
const baseline = C.compute({});
assert.equal(baseline.runway, 17);
assert.equal(baseline.runwayHeading, 170);
assert.equal(baseline.angle, 30);
assert.equal(baseline.headwind, 21.7);
assert.equal(baseline.crosswind, 12.5);
assert.equal(baseline.crosswindSide, 'left');
assert.equal(baseline.reciprocalRunway, 35);
assert.equal(baseline.warnings.length, 0);

// ---- The component identity holds for every case: hw^2 + xw^2 = wind speed^2.
for (const testCase of record.testCases) {
  if (testCase.expected.error) continue;
  const input = Object.assign({}, C.DEFAULTS, testCase.input);
  const speed = Number(String(input.windSpeed).replace(',', '.'));
  const result = C.compute(testCase.input);
  const along = result.headwind > 0 ? result.headwind : -result.tailwind;
  const magnitude = Math.sqrt(along * along + result.crosswind * result.crosswind);
  assert.ok(Math.abs(magnitude - speed) <= 0.08,
    testCase.name + ': components add to the wind: ' + magnitude + ' vs ' + speed);
  assert.ok(result.angle >= 0 && result.angle <= 180, testCase.name + ': the angle stays within half a turn');
}

// ---- The reciprocal runway mirrors the crosswind and swaps the along-component.
for (const testCase of record.testCases) {
  if (testCase.expected.error) continue;
  const result = C.compute(testCase.input);
  close(result.reciprocal.headwind, result.tailwind, testCase.name + ': reciprocal headwind');
  close(result.reciprocal.tailwind, result.headwind, testCase.name + ': reciprocal tailwind');
  close(result.reciprocal.crosswind, result.crosswind, testCase.name + ': reciprocal crosswind');
  if (result.crosswind > 0) {
    assert.notEqual(result.reciprocal.crosswindSide, result.crosswindSide,
      testCase.name + ': the reciprocal crosswind blows from the other side');
  }
}

// ---- The runway number is its magnetic heading in ten-degree steps.
for (const runway of [1, 9, 17, 22, 27, 36]) {
  const result = C.compute({ runway: String(runway) });
  assert.equal(result.runwayHeading, runway * 10, 'runway ' + runway);
}
assert.equal(C.compute({ runway: '17L' }).runwayHeading, 170, 'a letter suffix is tolerated');
assert.equal(C.compute({ runway: '17R' }).runwayHeading, 170, 'a right suffix is tolerated');
assert.equal(C.compute({ runway: '4' }).runwayHeading, 40, 'a single digit runway reads correctly');

// ---- Limits are judged on the unrounded component, before display rounding.
const roundedEdge = C.compute({ runway: '9', windDir: '180', windSpeed: '7.99', crossLimit: '8' });
assert.equal(roundedEdge.crosswind, 8, 'the display rounds to the limit');
assert.equal(roundedEdge.exceedsCross, false, 'a 7.99 knot component does not exceed an 8 knot limit');
const gustEdge = C.compute({ runway: '9', windDir: '180', windSpeed: '6', gust: '12', crossLimit: '10' });
assert.equal(gustEdge.exceedsCross, false);
assert.equal(gustEdge.gustExceedsCross, true, 'the gust is flagged on its own');
assert.ok(gustEdge.warnings.join(' ').includes('gust gives 12.0 knots'), 'the gust warning names the figure');

// ---- Numeric inputs are accepted exactly like strings.
const numeric = C.compute({ runway: 22, windDir: 240, windSpeed: 12, gust: 22, crossLimit: 15 });
assert.equal(numeric.headwind, 11.3);
assert.equal(numeric.crosswind, 4.1);
assert.equal(numeric.gustCrosswind, 7.5);
assert.equal(numeric.crossLimitShare, 27);

// ---- Decimal commas are read the way the site's other pages read them.
const comma = C.compute({ runway: '9', windDir: '135', windSpeed: '10,5' });
assert.equal(comma.headwind, 7.4);
assert.equal(comma.crosswind, 7.4);

// ---- Page contract: one h1, labelled controls, a live result and no remote assets.
assert.equal((html.match(/<h1>/g) || []).length, 1, 'one h1');
for (const id of ['runway', 'windDir', 'windSpeed', 'gust', 'crossLimit', 'tailLimit']) {
  assert.ok(html.includes(`id="${id}"`), `input ${id} exists`);
  assert.ok(new RegExp(`<label for="${id}">`).test(html), `label for ${id}`);
}
assert.ok(/id="out"[^>]*aria-live="polite"/.test(html), 'the result is announced');
assert.ok(/id="err" role="alert"/.test(html), 'the error is an alert');
assert.ok(html.includes('min-height:44px'), 'controls keep a 44 px touch target');
assert.ok(!/https?:\/\/(?!www\.w3\.org\/2000\/svg)/.test(html), 'no remote assets or links in the page');
assert.ok(html.includes('<script src="/assets/app.js"></script>'), 'the shared shell loads');
assert.ok(!/onclick=/.test(html), 'no inline event handlers');
assert.equal((html.match(/<div class="tool-header">/g) || []).length, 1, 'one tool header');
assert.ok(!/class="back"/.test(html), 'the shell injects the breadcrumb, so the page adds no back link');
assert.ok(fs.existsSync(path.join(root, 'frontend/assets/tool-meta', slug + '.json')), 'tool metadata generated');
