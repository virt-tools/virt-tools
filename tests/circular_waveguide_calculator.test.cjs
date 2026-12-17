/* Regression checks for the Circular Waveguide Calculator: the catalog cases,
   the Bessel-root identities, the single-mode band, the refusals and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'circular-waveguide-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* circular-guide-core:start */');
const end = html.indexOf('/* circular-guide-core:end */');
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + '/* circular-guide-core:end */'.length);
assert.ok(!/document\.|window\.|fetch\(|localStorage|XMLHttpRequest/.test(core),
  'the core stays free of DOM, storage and network access');

const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = CircularGuideCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Circular Waveguide Calculator');
assert.equal(record.category, 'Communications Engineering', 'category');
assert.equal(record.subcategory, 'Estimation & calculation', 'subcategory');
assert.equal(record.risk, 'low', 'risk');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.legacyCategory, null);
assert.equal(new Set(record.tags).size, record.tags.length, 'duplicate tags');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'duplicate aliases');
assert.ok(record.method.length > 1500, 'method documents the model and its limits');
for (const phrase of ['fc = \u03c7 c / (2\u03c0 a \u221a\u03b5r)', '2.40483', 'degenerate', '1.306',
  'evanescent', '376.730', 'perfectly conducting']) {
  assert.ok(record.method.includes(phrase), 'method names ' + phrase);
}
assert.ok(!/bearer|feedback/i.test(JSON.stringify(record)), 'no feedback identifiers');
assert.equal(record.sources.length, 2);
assert.match(record.sources[0].url, /^https:\/\/rfcafe\.com\/references\/electrical\/circular-waveguide-modes\.htm$/);
assert.match(record.sources[1].url, /^https:\/\/uspas\.fnal\.gov\/materials\/18ODU\//);
assert.ok(record.sources.some((source) => /p'nm table/.test(source.title)), 'the TE root table is cited');
assert.ok(record.sources.some((source) => /x'11 = 1\.84118/.test(source.title)), 'the cutoff formula is cited');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'golden').length, 13);
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'validation').length, 13);

// ---- Uniqueness: one record, one page, and no other record claims the capability.
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1);
assert.equal(catalog.tools.filter((tool) => tool.name === record.name).length, 1);
const rivals = catalog.tools.filter((tool) => /circular.*waveguide|round waveguide/i.test(
  [tool.slug, tool.name, tool.description, (tool.tags || []).join(' '), (tool.aliases || []).join(' ')].join(' ')));
assert.deepEqual(rivals.map((tool) => tool.slug), [slug], 'only the new record sizes a round guide');
const names = new Map();
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  for (const value of [tool.slug, tool.name, ...(tool.aliases || [])]) {
    names.set(String(value).toLowerCase(), tool.slug);
  }
}
for (const value of [record.slug, record.name, ...record.aliases]) {
  assert.equal(names.get(String(value).toLowerCase()), undefined, `duplicate name or alias: ${value}`);
}

// ---- Catalog totals and the Communications Engineering count.
assert.equal(catalog.tools.length, 3024, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, 2762, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Communications Engineering').length, 78,
  'Communications Engineering count');
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(pageDirs, 2762, 'one page per listed tool');

const close = (actual, expected, message) => {
  assert.ok(actual === null ? expected === null : Number.isFinite(actual), `${message}: ${actual}`);
  assert.ok(Math.abs(actual - expected) < 1e-6, `${message}: ${actual} vs ${expected}`);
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
  close(result.fcTE11GHz, want.fcTE11GHz, `${label}: TE11 cutoff`);
  close(result.fcTM01GHz, want.fcTM01GHz, `${label}: TM01 cutoff`);
  close(result.lambdaGMm, want.lambdaGMm, `${label}: guide wavelength`);
  close(result.phaseVelocityC, want.phaseVelocityC, `${label}: phase velocity`);
  close(result.groupVelocityC, want.groupVelocityC, `${label}: group velocity`);
  close(result.teImpedanceOhm, want.teImpedanceOhm, `${label}: TE impedance`);
  close(result.tmImpedanceOhm, want.tmImpedanceOhm, `${label}: TM impedance`);
  assert.equal(result.status, want.status, `${label}: status`);
}

// ---- The model's own identities.
const base = C.calculate({ diameter: '19.05', er: '1', freq: '10' });
assert.equal(base.cutoffs.length, 8, 'eight modes listed');
assert.equal(base.cutoffs.map((cut) => cut.mode).join(','),
  'TE11,TM01,TE21,TE01,TM11,TM21,TE12,TM02');
assert.equal(base.cutoffs[3].fcGHz, base.cutoffs[4].fcGHz, 'TE01 and TM11 are degenerate');
close(base.bandRatio, 2.404825557695773 / 1.8411837813406593, 'band ratio is the root ratio');
for (const cut of base.cutoffs) {
  assert.ok(Number.isFinite(cut.fcGHz), `${cut.mode}: cutoff is finite`);
  assert.ok(cut.fcGHz >= base.fcTE11GHz, `${cut.mode}: no mode cuts off below TE11`);
}
close(base.cutoffs[2].fcGHz / base.fcTE11GHz, 1.65884414102977, 'TE21 sits 1.659x the dominant cutoff');
close(base.cutoffs[5].fcGHz / base.fcTE11GHz, 2.78930455171682, 'TM21 sits 2.789x the dominant cutoff');
close(base.phaseVelocityC * base.groupVelocityC, 1, 'vp times vg is c squared');
close(base.lambdaGMm / base.lambda0Mm, base.phaseVelocityC, 'guide wavelength scales with vp');
close(base.teImpedanceOhm, 376.730313668 * base.phaseVelocityC, 'TE impedance scales with vp');
close(base.teImpedanceOhm * base.tmImpedanceOhm, 376.730313668 ** 2, 'TE and TM impedances multiply to eta squared');
assert.ok(base.lambdaGMm > base.lambda0Mm, 'the guide wavelength exceeds the free-space wavelength');

// Doubling the diameter halves every cutoff; quadrupling epsilon halves them too.
const wide = C.calculate({ diameter: '38.1', er: '1', freq: '10' });
close(wide.fcTE11GHz, base.fcTE11GHz / 2, 'doubling the diameter halves the cutoff');
const dense = C.calculate({ diameter: '19.05', er: '4', freq: '10' });
close(dense.fcTE11GHz, base.fcTE11GHz / 2, 'a permittivity of 4 halves the cutoff');

// ---- Status boundaries and warnings.
const atCutoff = C.calculate({ diameter: '19.05', er: '1', freq: String(base.fcTE11GHz) });
assert.equal(atCutoff.status, 'below', 'exactly at cutoff is still evanescent');
assert.equal(atCutoff.lambdaGMm, null);
assert.equal(atCutoff.phaseVelocityC, null);
assert.equal(atCutoff.teImpedanceOhm, null);
assert.ok(atCutoff.warnings.some((text) => /below its TE11 cutoff/.test(text)), 'below-cutoff warning');
const justAbove = C.calculate({ diameter: '19.05', er: '1', freq: String(base.fcTE11GHz * 1.01) });
assert.equal(justAbove.status, 'single');
assert.ok(justAbove.warnings.some((text) => /above the TE11 cutoff/.test(text)), 'near-cutoff warning');
const between = C.calculate({ diameter: '19.05', er: '1', freq: '11' });
assert.equal(between.status, 'single');
assert.equal(between.warnings.length, 0, 'mid-band has nothing to warn about');
const over = C.calculate({ diameter: '19.05', er: '1', freq: '13' });
assert.equal(over.status, 'multi');
assert.ok(over.warnings.some((text) => /above the TM01 cutoff/.test(text)), 'overmoded warning');
const exactlyNext = C.calculate({ diameter: '19.05', er: '1', freq: String(base.fcTM01GHz) });
assert.equal(exactlyNext.status, 'single', 'the TM01 cutoff itself is still single-mode');

// ---- Numeric inputs are accepted exactly like strings.
const numeric = C.calculate({ diameter: 19.05, er: 1, freq: 10 });
close(numeric.fcTE11GHz, base.fcTE11GHz, 'numeric inputs');
assert.equal(C.DEFAULTS.diameter, 19.05);
assert.equal(C.DEFAULTS.er, 1);
assert.equal(C.DEFAULTS.freq, 10);
assert.equal(C.LIMITS.diameter.join(','), '1,2000,mm');
assert.equal(C.LIMITS.freq.join(','), '0.001,1000,GHz');

// ---- Page contract: one h1, labelled controls, a live result and no remote assets.
assert.equal((html.match(/<h1>/g) || []).length, 1, 'one h1');
for (const id of ['diameter', 'er', 'freq']) {
  assert.ok(html.includes(`id="${id}"`), `input ${id} exists`);
  assert.ok(new RegExp(`<label for="${id}">`).test(html), `label for ${id}`);
}
assert.ok(/id="summary"[^>]*aria-live="polite"/.test(html), 'the summary is announced');
assert.ok(/id="error" role="alert"/.test(html), 'the error is an alert');
assert.ok(html.includes('min-height:44px'), 'controls keep a 44 px touch target');
assert.ok(!/https?:\/\//.test(html), 'no remote assets or links in the page');
assert.ok(html.includes('<script src="/assets/app.js"></script>'), 'the shared shell loads');
assert.ok(!/onclick=/.test(html), 'no inline event handlers');
assert.equal((html.match(/id="/g) || []).length, new Set(html.match(/id="([^"]+)"/g)).size, 'no duplicate ids');

console.log('circular waveguide calculator: all assertions passed');
