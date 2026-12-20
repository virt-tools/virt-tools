/* Regression checks for the Fold Panel Calculator: the catalog cases, the panel
   algebra re-derived from the fold definitions, guide positions, fraction
   formatting, the refusals and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'fold-panel-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* foldpanel-core:start */');
const end = html.indexOf('/* foldpanel-core:end */');
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + '/* foldpanel-core:end */'.length);
assert.ok(!/document\.|window\.|fetch\(|localStorage|XMLHttpRequest/.test(core),
  'the core stays free of DOM, storage and network access');

const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = FoldPanelCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Fold Panel Calculator');
assert.equal(record.category, 'Design', 'category');
assert.equal(record.subcategory, 'Planning', 'subcategory');
assert.equal(record.risk, 'low', 'risk');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.legacyCategory, null);
assert.equal(new Set(record.tags).size, record.tags.length, 'duplicate tags');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'duplicate aliases');
assert.ok(record.method.length > 1000, 'method documents the model and its limits');
for (const phrase of ['allowance per nest', 'Tri-fold', 'Z-fold', 'Gate fold', 'Roll fold',
  '1/16 in', '3.6875', '3.625', '3.9375', '15.8125', 'nearest 64th', '5 mm']) {
  assert.ok(record.method.includes(phrase), 'method names ' + phrase);
}
assert.ok(!/bearer|feedback/i.test(JSON.stringify(record)), 'no feedback identifiers');
assert.equal(record.sources.length, 3, 'three cited sources');
assert.deepEqual(record.sources.map((source) => source.url), [
  'https://smartpress.com/support/product-resources/brochure-folding-ideas',
  'https://philprint.com/prepress-desk-math-folding-panels/',
  'https://www.printingpartners.net/folding-calculator/'
]);
for (const source of record.sources) {
  assert.ok(source.title.length > 80, 'each source title says what it supports');
}
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'golden').length, 12);
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'validation').length, 11);

// ---- Uniqueness: one record, one page, and nothing else claims the capability.
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1);
assert.equal(catalog.tools.filter((tool) => tool.name === record.name).length, 1);
const rivals = catalog.tools.filter((tool) => /tuck allowance|fold panel|fold guide|tri-fold panel/i.test(
  [tool.slug, tool.name, tool.description, (tool.tags || []).join(' '), (tool.aliases || []).join(' ')].join(' ')));
assert.deepEqual(rivals.map((tool) => tool.slug), [slug], 'only the new record sizes fold panels');
assert.equal(fs.readdirSync(path.join(root, 'frontend/tools')).filter((name) => name === slug).length, 1);

// ---- Catalog totals and the Design count.
assert.equal(catalog.tools.length, 3113, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, 2851, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Design').length, 81, 'Design count');

const close = (actual, expected, message, tolerance) => {
  const limit = tolerance === undefined ? 5e-4 : tolerance;
  assert.ok(Number.isFinite(actual), `${message}: not a finite number`);
  assert.ok(Math.abs(actual - expected) < limit, `${message}: ${actual} vs ${expected}`);
};

for (const testCase of record.testCases) {
  const label = testCase.name;
  if (testCase.expected.error) {
    assert.throws(
      () => C.calculate(testCase.input),
      (error) => {
        assert.equal(error.message, testCase.expected.error, `${label}: wrong refusal`);
        return true;
      },
      `${label}: expected a refusal`
    );
    continue;
  }
  const result = C.calculate(testCase.input);
  const want = testCase.expected;
  assert.equal(result.style, want.style, `${label}: style`);
  assert.equal(result.unit, want.unit, `${label}: unit`);
  assert.equal(result.panels.length, want.widths.length, `${label}: panel count`);
  result.panels.forEach((panel, index) => {
    close(panel.width, want.widths[index], `${label}: panel ${index + 1} width`);
    close(panel.guideInside, want.guidesIn[index], `${label}: panel ${index + 1} inside guide`);
    close(panel.guideOutside, want.guidesOut[index], `${label}: panel ${index + 1} outside guide`);
    assert.equal(panel.tuck, want.tucks[index], `${label}: panel ${index + 1} tuck flag`);
  });
  close(result.foldedWidth, want.folded, `${label}: folded width`);
  close(result.total, want.total, `${label}: total`);
  assert.equal(result.warnings.length, want.warnings, `${label}: advisories`);
}

// ---- The panel algebra, re-derived from the fold definitions.
const build = (style, width, allowance) => {
  if (style === 'half') return [width / 2, width / 2];
  if (style === 'tri') {
    const outer = (width + allowance) / 3;
    return [outer, outer, outer - allowance];
  }
  if (style === 'zfold') return [width / 3, width / 3, width / 3];
  if (style === 'gate') return [width / 4 - allowance / 2, width / 2 + allowance, width / 4 - allowance / 2];
  if (style === 'double') {
    return [width / 4 + allowance / 2, width / 4 - allowance / 2,
      width / 4 - allowance / 2, width / 4 + allowance / 2];
  }
  const outer = (width + 3 * allowance) / 4;
  return [outer, outer, outer - allowance, outer - 2 * allowance];
};
assert.deepEqual(Object.keys(C.STYLES).sort(), ['double', 'gate', 'half', 'roll', 'tri', 'zfold'], 'six fold styles');

for (const style of Object.keys(C.STYLES)){
  for (const allowance of [0, 0.0625, 0.125, 0.25]){
    for (const width of [8.5, 11, 14, 17, 25.5]){
      const panel = build(style, width, allowance);
      const narrowest = Math.min(...panel);
      assert.ok(narrowest >= C.LIMITS.in.minPanel, `${style} panel survives at ${width}/${allowance}`);
      const result = C.calculate({ style, unit: 'in', width: String(width), allowance: String(allowance) });
      const label = `${style} ${width} in at ${allowance} in`;
      close(result.total, width, `${label}: panels add up to the sheet`);
      result.panels.forEach((item, index) => {
        close(item.width, panel[index], `${label}: panel ${index + 1} width`, 1e-3);
      });
      close(result.panels.reduce((sum, item) => sum + item.width, 0), width,
        `${label}: the printed widths still add up`, 2e-3);
      close(result.foldedWidth, Math.max(...panel), `${label}: folded width is the widest panel`);
      assert.equal(result.creases, panel.length - 1, `${label}: one crease per fold`);
      // Guides: the inside page counts up from panel 1, the outside page counts down from it.
      close(result.panels[0].guideInside, panel[0], `${label}: the first inside guide`);
      close(result.panels[panel.length - 1].guideInside, width, `${label}: the inside run closes on the sheet`);
      close(result.panels[0].guideOutside, width, `${label}: the outside run starts at the sheet`);
      close(result.panels[panel.length - 1].guideOutside, panel[panel.length - 1], `${label}: the last outside guide`);
      for (let index = 1; index < panel.length; index += 1){
        close(result.panels[index].guideInside - result.panels[index - 1].guideInside, panel[index],
          `${label}: inside guides step by the panel width`);
        close(result.panels[index - 1].guideOutside - result.panels[index].guideOutside, panel[index - 1],
          `${label}: outside guides step by the panel width`);
      }
      // The nest is exactly one allowance deep, and only where panels nest.
      const widest = Math.max(...panel);
      if (style === 'tri' || style === 'double'){
        close(widest - narrowest, allowance, `${label}: the nest is one allowance deep`);
      }
      if (style === 'roll'){
        close(widest - narrowest, 2 * allowance, `${label}: the roll fold nests twice`);
      }
      if (style === 'gate'){
        close(panel[1], width / 2 + allowance, `${label}: the centre gains a whole allowance`);
        close(narrowest, width / 4 - allowance / 2, `${label}: each flap loses half an allowance`);
      }
      const narrowFlag = narrowest < C.NARROW.in ? 1 : 0;
      if (style === 'half' || style === 'zfold'){
        assert.equal(result.warnings.length, (allowance > 0 ? 1 : 0) + narrowFlag,
          `${label}: equal panels only warn about the allowance`);
      } else if (allowance === 0){
        assert.equal(result.warnings.length, 1 + narrowFlag, `${label}: a missing allowance is named`);
      } else if (allowance >= C.THIN.in){
        assert.equal(result.warnings.length, narrowFlag, `${label}: nothing to warn about`);
      }
    }
  }
}

// ---- Published panel sets, independent of the catalog cases.
const pluck = (panels, key) => Array.from({ length: panels.length }, (_, index) => panels[index][key]);
const published = (style, unit, width, allowance) => pluck(
  C.calculate({ style, unit, width, allowance }).panels, 'width');
assert.deepEqual(published('tri', 'in', '11', '0.0625'), [3.6875, 3.6875, 3.625], 'letter tri-fold');
assert.deepEqual(published('tri', 'mm', '297', '3'), [100, 100, 97], 'A4 tri-fold');
assert.deepEqual(published('tri', 'in', '14', '0.0625'), [4.6875, 4.6875, 4.625], 'legal tri-fold');
assert.deepEqual(published('roll', 'in', '15.8125', '0.0625'), [4, 4, 3.9375, 3.875], 'four-panel roll fold');
assert.deepEqual(published('double', 'in', '11', '0.0625'), [2.7813, 2.7188, 2.7188, 2.7813], 'double parallel');
assert.deepEqual(published('gate', 'in', '11', '0.0625'), [2.7188, 5.5625, 2.7188], 'gate fold');

// ---- The inside and outside guides of the published tri-fold, both pages.
const letter = C.calculate({ style: 'tri', unit: 'in', width: '11', allowance: '0.0625' });
assert.deepEqual(pluck(letter.panels, 'guideInside'), [3.6875, 7.375, 11], 'inside guides');
assert.deepEqual(pluck(letter.panels, 'guideOutside'), [11, 7.3125, 3.625], 'outside guides');
assert.equal(letter.foldedFraction.text, '3 11/16', 'the folded width in sixteenths');
assert.equal(letter.allowanceFraction.text, '1/16', 'the allowance in sixteenths');
assert.equal(letter.panels[2].fraction.text, '3 5/8', 'the tucked panel in eighths');

// ---- Fraction formatting against a brute-force nearest 64th.
const parseFraction = (textValue) => {
  const clean = String(textValue).replace('\u2248', '').trim();
  const mixed = /^(\d+) (\d+)\/(\d+)$/.exec(clean);
  if (mixed) return Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3]);
  const part = /^(\d+)\/(\d+)$/.exec(clean);
  if (part) return Number(part[1]) / Number(part[2]);
  return Number(clean);
};
const gcd = (a, b) => (b ? gcd(b, a % b) : a);
let seed = 20261215;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
for (let probe = 0; probe < 400; probe += 1){
  const value = Math.round((1 + random() * 30) * 10000) / 10000;
  const got = C.fraction(value);
  let bestError = Infinity;
  for (let sixtyFourths = 0; sixtyFourths <= 64 * 32; sixtyFourths += 1){
    bestError = Math.min(bestError, Math.abs(value - sixtyFourths / 64));
  }
  const chosen = parseFraction(got.text);
  const error = Math.abs(value - chosen);
  assert.ok(error <= bestError + 1e-9, `${value}: ${got.text} is not the nearest 64th`);
  assert.ok(error < 1 / 128 + 1e-9, `${value}: ${got.text} is off by more than half a 64th`);
  assert.equal(got.approx, error > 1e-9, `${value}: the approximate flag matches the error`);
  const parts = /(\d+)\/(\d+)$/.exec(got.text);
  if (parts){
    assert.equal(gcd(Number(parts[1]), Number(parts[2])), 1, `${value}: ${got.text} is reduced`);
  }
}

// ---- Input parsing.
assert.equal(C.parseMeasure('11', 'value'), 11);
assert.equal(C.parseMeasure('11.5', 'value'), 11.5);
assert.equal(C.parseMeasure('11,5', 'value'), 11.5);
assert.equal(C.parseMeasure('3 11/16', 'value'), 3.6875);
assert.equal(C.parseMeasure('5/8', 'value'), 0.625);
assert.equal(C.parseMeasure(' 4 1/2 ', 'value'), 4.5);
for (const bad of ['', ' ', '11x', 'x', '3 1/0', '1/0', '-1', '1e3', '1.2.3']){
  assert.throws(() => C.parseMeasure(bad, 'value'), /must be a number or a fraction|Enter the value\./,
    `refuses ${JSON.stringify(bad)}`);
}

// ---- Defaults are the page's own starting point and the published example.
const baseline = C.calculate({});
assert.equal(baseline.style, 'tri');
assert.equal(baseline.unit, 'in');
assert.equal(baseline.sheetWidth, 11);
assert.equal(baseline.allowance, 0.0625);
assert.deepEqual(pluck(baseline.panels, 'width'), [3.6875, 3.6875, 3.625]);
assert.equal(baseline.warnings.length, 0, 'the default has nothing to warn about');
const millimetres = C.calculate({ unit: 'mm' });
assert.equal(millimetres.sheetWidth, 297, 'the millimetre default is A4');
assert.equal(millimetres.allowance, 3);
assert.deepEqual(pluck(millimetres.panels, 'width'), [100, 100, 97]);
assert.equal(millimetres.panels[0].fraction, null, 'no fractions in millimetres');

// ---- Advisories fire on the conditions they describe.
assert.ok(C.calculate({ style: 'half', width: '11', allowance: '0.0625' }).warnings
  .some((text) => /no nested panel/.test(text)), 'a half fold is told the allowance does nothing');
assert.ok(C.calculate({ style: 'tri', width: '11', allowance: '0' }).warnings
  .some((text) => /buckles at the crease/.test(text)), 'a missing allowance is named');
assert.ok(C.calculate({ style: 'gate', width: '11', allowance: '0' }).warnings
  .some((text) => /meet edge to edge/.test(text)), 'a bare gate fold is named');
assert.ok(C.calculate({ style: 'tri', width: '11', allowance: '0.02' }).warnings
  .some((text) => /thinner than most paper/.test(text)), 'a thin allowance is named');
assert.equal(C.calculate({ style: 'tri', width: '11', allowance: '0.0625' }).warnings.length, 0,
  'the common case is not flagged');
const narrow = C.calculate({ style: 'roll', width: '4', allowance: '0.0625' });
assert.ok(narrow.warnings.some((text) => /tight for artwork/.test(text)), 'a narrow panel is flagged');
assert.ok(!C.calculate({ style: 'roll', width: '16', allowance: '0.0625' }).warnings
  .some((text) => /tight for artwork/.test(text)), 'a normal roll fold is not flagged');

// ---- Page contract: one h1, labelled controls, a live result and no remote assets.
assert.equal((html.match(/<h1>/g) || []).length, 1, 'one h1');
for (const id of ['fold-style', 'unit', 'sheet-width', 'allowance']) {
  assert.ok(html.includes(`id="${id}"`), `input ${id} exists`);
  assert.ok(new RegExp(`<label for="${id}">`).test(html), `label for ${id}`);
}
assert.ok(/id="fold-out"[^>]*aria-live="polite"/.test(html), 'the result is announced');
assert.ok(/id="fold-err" role="alert"/.test(html), 'the error is an alert');
assert.ok(html.includes('min-height:46px'), 'controls keep a 44 px touch target');
assert.ok(html.includes('[hidden]{display:none !important}'), 'the empty table stays hidden on small screens');
assert.ok(!/https?:\/\/(?!www\.w3\.org\/2000\/svg)/.test(html), 'no remote assets or links in the page');
assert.ok(html.includes('<script src="/assets/app.js"></script>'), 'the shared shell loads');
assert.ok(!/onclick=/.test(html), 'no inline event handlers');
assert.ok(!/class="back"|Back to all tools/.test(html), 'the shell owns the back link');
assert.ok(html.includes('<meta name="description"'), 'the page is described');
assert.ok(/<table class="ref" id="panel-table" hidden>/.test(html), 'the panel table starts empty');
