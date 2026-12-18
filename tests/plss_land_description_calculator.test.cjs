/* Regression checks for the PLSS Land Description Calculator: the catalog cases,
   the right-to-left reading order, the nominal arithmetic across every small
   combination, the refusals and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'plss-land-description-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* plss-core:start */');
const end = html.indexOf('/* plss-core:end */');
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + '/* plss-core:end */'.length);
assert.ok(!/document\.|window\.|fetch\(|localStorage|XMLHttpRequest/.test(core),
  'the core stays free of DOM, storage and network access');

const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = PlssCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'PLSS Land Description Calculator');
assert.equal(record.category, 'Geography', 'category');
assert.equal(record.subcategory, 'Coordinates', 'subcategory');
assert.equal(record.risk, 'low', 'risk');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.legacyCategory, null);
assert.equal(new Set(record.tags).size, record.tags.length, 'duplicate tags');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'duplicate aliases');
assert.ok(record.method.length > 1500, 'method documents the model and its limits');
for (const phrase of ['right to left', '640 acres', '320 acres', '160 acres', '40 acres', '10 acres',
  '5,280 ft', 'west line', 'north line', 'nominal aliquot arithmetic', 'government lots', 'plat or deed']) {
  assert.ok(record.method.includes(phrase), 'method names ' + phrase);
}
assert.ok(!/bearer|feedback/i.test(JSON.stringify(record)), 'no feedback identifiers');
assert.equal(record.sources.length, 2, 'two cited sources');
assert.deepEqual(record.sources.map((source) => source.url), [
  'https://en.wikipedia.org/wiki/Public_Land_Survey_System',
  'https://www.blm.gov/programs/lands-and-realty/cadastral-survey'
]);
for (const source of record.sources) {
  assert.ok(source.title.length > 120, 'each source title says what it supports');
}
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'golden').length, 11);
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'validation').length, 11);

// ---- Uniqueness: one record, one page, and nothing else claims the capability.
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1);
assert.equal(catalog.tools.filter((tool) => tool.name === record.name).length, 1);
const rivals = catalog.tools.filter((tool) => /plss|township|aliquot part|land description|legal description/i.test(
  [tool.slug, tool.name, tool.description, (tool.tags || []).join(' '), (tool.aliases || []).join(' ')].join(' ')));
assert.deepEqual(rivals.map((tool) => tool.slug), [slug], 'only the new record reads aliquot land descriptions');
assert.equal(fs.readdirSync(path.join(root, 'frontend/tools')).filter((name) => name === slug).length, 1);

// ---- Catalog totals and the Geography count.
assert.equal(catalog.tools.length, 3048, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, 2786, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Geography').length, 79, 'Geography count');

// ---- The catalog cases.
const keys = ['acres', 'widthFt', 'depthFt', 'sqft', 'x0', 'y0', 'section', 'township', 'range', 'meridian', 'canonical'];
for (const testCase of record.testCases) {
  const label = testCase.name;
  const text = testCase.input.description;
  if (testCase.expected.error) {
    assert.throws(
      () => C.analyze(text),
      (error) => {
        assert.equal(error.message, testCase.expected.error, `${label}: wrong refusal`);
        return true;
      },
      `${label}: expected a refusal`
    );
    continue;
  }
  const result = C.analyze(text);
  for (const key of keys) {
    if (testCase.expected[key] !== undefined) {
      assert.deepEqual(result[key], testCase.expected[key], `${label}: ${key}`);
    }
  }
}

// ---- Reading order: the last part written is the largest, so the mirror image
//      has the same acreage in a different corner.
const forward = C.analyze('SW1/4 NE1/4 of Sec 14');
const mirrored = C.analyze('NE1/4 SW1/4 of Sec 14');
assert.equal(forward.acres, 40, 'the southwest quarter of the northeast quarter is 40 acres');
assert.equal(mirrored.acres, 40, 'the northeast quarter of the southwest quarter is 40 acres too');
assert.notDeepEqual([forward.x0, forward.y0], [mirrored.x0, mirrored.y0], 'the two sit in different corners');
assert.deepEqual([forward.x0, forward.y0], [2640, 1320], 'northeast quarter, southwest part');
assert.deepEqual([mirrored.x0, mirrored.y0], [1320, 2640], 'southwest quarter, northeast part');
assert.equal(forward.x1, forward.x0 + forward.widthFt, 'the east edge follows from the west edge');
assert.equal(forward.y1, forward.y0 + forward.depthFt, 'the south edge follows from the north edge');

// ---- Nominal arithmetic across every combination of one to three parts.
const pool = ['N1/2', 'S1/2', 'E1/2', 'W1/2', 'NE1/4', 'NW1/4', 'SE1/4', 'SW1/4'];
const divisor = (token) => (token.length === 5 ? 4 : 2);
let checked = 0;
for (const first of pool) {
  for (const second of [''].concat(pool)) {
    for (const third of [''].concat(pool)) {
      const parts = [first, second, third].filter(Boolean);
      const text = parts.join(' ') + ' Sec 7';
      const result = C.analyze(text);
      const label = `${text}`;
      const factor = parts.reduce((total, token) => total * divisor(token), 1);
      assert.equal(result.depth, parts.length, `${label}: every part is counted`);
      assert.equal(result.acres, 640 / factor, `${label}: nominal acreage`);
      assert.equal(result.sqft, result.widthFt * result.depthFt, `${label}: area is width times depth`);
      assert.equal(result.acres, result.sqft / 43560, `${label}: acreage from square feet`);
      assert.ok(Number.isInteger(result.widthFt) && Number.isInteger(result.depthFt), `${label}: whole feet`);
      assert.ok(Number.isInteger(result.x0) && Number.isInteger(result.y0), `${label}: whole offsets`);
      assert.ok(result.x0 >= 0 && result.x0 + result.widthFt <= 5280, `${label}: inside the section east to west`);
      assert.ok(result.y0 >= 0 && result.y0 + result.depthFt <= 5280, `${label}: inside the section north to south`);
      // Each row is a rectangle inside the one before it, so areas only shrink.
      for (let index = 1; index < result.rows.length; index += 1) {
        assert.ok(result.rows[index].sqft < result.rows[index - 1].sqft, `${label}: every part is smaller`);
      }
      checked += 1;
    }
  }
}
assert.equal(checked, 648, 'every combination ran');

// ---- The page's own starting point reads as the first goldens do.
const baseline = html.match(/<input class="desc" id="desc"[^>]*value="([^"]+)"/)[1];
const started = C.analyze(baseline);
assert.equal(started.acres, 40, 'the example is 40 acres');
assert.equal(started.canonical, 'SW1/4 NE1/4, Section 14, T3N R2E');
assert.equal(C.formatNumber(started.sqft, 0), '1,742,400', 'square feet are grouped');
assert.equal(C.formatNumber(started.hectares, 2), '16.19', 'hectares are rounded to two places');
assert.equal(C.formatNumber(started.widthFt * 0.3048, 1), '402.3', 'metres are rounded to one place');

// ---- Refusals that the catalog cases do not already cover.
assert.throws(() => C.analyze(null), /Enter a land description/, 'a null input is refused');
assert.throws(() => C.analyze('NE1/4 NE1/4 NE1/4 NE1/4 NE1/4'), /Four aliquot parts/, 'five parts are refused without a section');
assert.throws(() => C.analyze('NE1/4 1/3 Sec 1'), /is not an aliquot part/, 'a stray fraction is named');
assert.throws(() => C.analyze('NE1/4 Sec 1 Sec 2'), /A township has 36 sections|[A-Za-z].*is not an aliquot part/, 'two sections are not silently accepted');
const repeated = C.analyze('NE1/4 NE1/4 Sec 4');
assert.equal(repeated.acres, 40, 'a repeated quarter nests rather than doubling');
assert.equal(repeated.widthFt, 1320, 'a repeated quarter halves twice');

// ---- Page contract: one h1, a labelled control, a live result and no remote assets.
assert.equal((html.match(/<h1>/g) || []).length, 1, 'one h1');
assert.ok(html.includes('id="desc"'), 'the description control exists');
assert.ok(/<label for="desc">/.test(html), 'the control is labelled');
assert.ok(/id="desc-out"[^>]*aria-live="polite"/.test(html), 'the result is announced');
assert.ok(/id="desc-err" role="alert"/.test(html), 'the error is an alert');
assert.ok(html.includes('min-height:46px'), 'controls keep a 44 px touch target');
assert.ok(html.includes('[hidden]{display:none !important}'), 'the empty table stays hidden on small screens');
assert.ok(!/https?:\/\/(?!www\.w3\.org\/2000\/svg)/.test(html), 'no remote assets or links in the page');
assert.ok(html.includes('<script src="/assets/app.js"></script>'), 'the shared shell loads');
assert.ok(html.includes('<script src="/assets/theme-init.js"></script>'), 'the theme is applied before paint');
assert.ok(!/onclick=|oninput=|onsubmit=/.test(html), 'no inline event handlers');
assert.ok(!/class="back"|Back to all tools/.test(html), 'the shell owns the back link');
assert.ok(html.includes('<meta name="description"'), 'the page is described');
assert.ok(/<table class="ref" id="desc-table" hidden>/.test(html), 'the part table starts empty');
assert.ok(/<button type="submit" class="primary"/.test(html), 'the submit button declares its type');
assert.ok(!/localStorage|sessionStorage|fetch\(/.test(html), 'the page stores and fetches nothing');
