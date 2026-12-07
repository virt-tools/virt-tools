/* Tonnes per centimetre immersion: replays every catalog case, re-derives TPC and sinkage from
   the waterplane independently of the page core, checks the published textbook example, and
   pins the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'tpc-immersion-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* tpc-core:start */';
const endMarker = '/* tpc-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|navigator\.|fetch\(|localStorage|XMLHttpRequest/.test(core),
  'the core stays free of DOM, storage and network access');

const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = TpcCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(catalog.tools.length, 2792, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2531, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Oil, Gas & Marine Engineering').length, 68,
  'Oil, Gas & Marine Engineering count');
assert.equal(entry.category, 'Oil, Gas & Marine Engineering', 'category');
assert.equal(entry.subcategory, 'Estimation & calculation', 'subcategory');
assert.equal(entry.risk, 'moderate', 'risk');
assert.equal(entry.maturity, 'draft', 'maturity');
assert.equal(entry.listed, true, 'listed');
assert.equal(entry.reviewedAt, null, 'not reviewed yet');
assert.equal(entry.testCases.length, 17, `expected 17 cases, found ${entry.testCases.length}`);
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'golden').length, 5, 'goldens pinned');
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'boundary').length, 3, 'boundaries pinned');
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'validation').length, 9, 'refusals pinned');
assert.equal(entry.sources.length, 2, 'the formula is cited');
for (const source of entry.sources) {
  assert.ok(/^https:\/\//.test(source.url), `source url is https: ${source.url}`);
  assert.ok(source.title.length > 40, 'source titles are specific');
}
assert.ok(/tonnes per centimetre immersion/i.test(entry.description), 'description names TPC');
assert.ok(/waterline length/i.test(entry.description), 'description names the waterline inputs');
assert.ok(typeof entry.method === 'string' && /waterplane area/.test(entry.method), 'method is a plain string');
assert.ok(/parallel sinkage/.test(entry.method), 'method names the sinkage model');
assert.ok(typeof entry.guidance === 'string' && /hydrostatic tables/.test(entry.guidance), 'guidance defers to the tables');
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'aliases are internally unique');
assert.equal(new Set(entry.tags).size, entry.tags.length, 'tags are internally unique');

// ---- No other record claims this slug, name or alias.
for (const other of catalog.tools) {
  if (other.slug === slug) continue;
  assert.notEqual(other.name.toLowerCase(), entry.name.toLowerCase(), `name claimed by ${other.slug}`);
  for (const alias of other.aliases || []) {
    assert.ok(!entry.aliases.map((value) => value.toLowerCase()).includes(alias.toLowerCase()),
      `alias ${alias} claimed by ${other.slug}`);
  }
}

const close = (actual, expected, label, tolerance = 0.05) => {
  assert.equal(typeof actual, 'number', `${label}: not a number`);
  assert.ok(Math.abs(actual - expected) <= tolerance,
    `${label}: expected ${expected}, got ${actual}`);
};

// ---- Catalog cases: every golden, boundary and refusal replayed through the page core.
for (const testCase of entry.testCases) {
  const label = testCase.name;
  if (testCase.expectedError) {
    assert.throws(() => C.run(testCase.input), (error) => error.message === testCase.expectedError, label);
    continue;
  }
  const result = C.run(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (typeof expected === 'number') {
      close(result[key], expected, `${label} / ${key}`, 0.011);
    } else {
      assert.equal(result[key], expected, `${label} / ${key}`);
    }
  }
}

// ---- Independent model: waterplane area from the three dimensions, TPC from area and density,
//      sinkage from weight over TPC. Nothing reads the page's own result fields.
const base = { length: '180', beam: '30', cw: '0.85', density: '1.025', draft: '12', weight: '500' };
const hulls = [
  { length: 95, beam: 16, cw: 0.74, density: 1.025, draft: 6.2, weight: 420 },
  { length: 225, beam: 32.2, cw: 0.87, density: 1.025, draft: 13.9, weight: 12500 },
  { length: 40, beam: 9.5, cw: 0.68, density: 1.0, draft: 2.4, weight: 85.5 },
  { length: 300, beam: 50, cw: 0.92, density: 1.03, draft: 21.5, weight: 42000 },
  { length: 12.5, beam: 4.2, cw: 0.61, density: 1.025, draft: 0.9, weight: 3.25 },
  { length: 160, beam: 27, cw: 0.81, density: 0.998, draft: 10.1, weight: 6800 }
];
const r2 = (value) => Math.round((value + 1e-9) * 100) / 100;

for (const hull of hulls) {
  const area = hull.cw * hull.length * hull.beam;
  const tpc = area * hull.density / 100;
  const sinkCm = hull.weight / tpc;
  const label = `independent ${hull.length}x${hull.beam} rho ${hull.density}`;
  const result = C.run({
    length: String(hull.length), beam: String(hull.beam), cw: String(hull.cw),
    density: String(hull.density), draft: String(hull.draft), weight: String(hull.weight)
  });
  close(result.areaM2, Math.round(area * 10) / 10, `${label} area`, 1e-9);
  close(result.tpc, r2(tpc), `${label} tpc`, 1e-9);
  close(result.tpi, r2(tpc * 2.54), `${label} tpi`, 1e-9);
  close(result.sinkCm, r2(sinkCm), `${label} sink`, 1e-9);
  close(result.newDraft, r2(hull.draft + sinkCm / 100), `${label} new draft`, 1e-9);
  close(result.weightPer10cm, Math.round(tpc * 100) / 10, `${label} per 10 cm`, 1e-9);
}

// ---- The published textbook example: 1,730 m2 of waterplane in seawater and 270 t.
const textbook = C.run({ length: '100', beam: '20', cw: '0.865', density: '1.025', draft: '6', weight: '270' });
close(textbook.areaM2, 1730, 'textbook waterplane area', 1e-9);
close(textbook.tpc, 17.73, 'textbook TPC', 1e-9);
close(textbook.sinkCm, 15.23, 'textbook sinkage', 1e-9);

// ---- Relations: TPC is linear in each waterplane dimension and in density; sinkage is linear
//      in weight and inversely proportional to TPC. Fresh water sinks the same weight further.
const of = (over) => C.run({ ...base, ...over });
close(of({ cw: '0.9' }).tpc / of({}).tpc, 0.9 / 0.85, 'TPC scales with the coefficient', 0.002);
close(of({ length: '200' }).tpc / of({}).tpc, 200 / 180, 'TPC scales with length', 0.002);
close(of({ beam: '40' }).tpc / of({}).tpc, 40 / 30, 'TPC scales with breadth', 0.002);
close(of({ density: '1.0' }).tpc / of({}).tpc, 1 / 1.025, 'TPC scales with density', 0.002);
close(of({ weight: '1000' }).sinkCm, 2 * of({}).sinkCm, 'sinkage doubles with the weight', 0.02);
close(of({ weight: '250' }).sinkCm, of({}).sinkCm / 2, 'sinkage halves with half the weight', 0.02);
assert.ok(of({ density: '1.0' }).sinkCm > of({}).sinkCm, 'fresh water sinks further');
close(of({ density: '1.0' }).sinkCm / of({}).sinkCm, 1.025, 'fresh-water sinkage ratio', 0.003);
close(of({}).newDraft, 12 + of({}).sinkCm / 100, 'new draft adds the sinkage', 0.011);
assert.equal(of({ weight: '0' }).sinkCm, 0, 'no weight means no sinkage');
assert.equal(of({ weight: '0' }).newDraft, 12, 'no weight leaves the draft where it was');
assert.equal(of({ weight: '0' }).notes.length, 4, 'the zero-weight note replaces the loading note');

// ---- Padded entries follow the same path as the form; decimal commas and words are refused.
assert.equal(of({ length: ' 180 ' }).tpc, of({}).tpc);
assert.equal(of({ cw: '0.8500' }).tpc, of({}).tpc);
assert.throws(() => of({ length: '' }), /Waterline length must be a number/);
assert.throws(() => of({ weight: '-1' }), /Weight loaded must be a number/);
assert.throws(() => of({ cw: '0,85' }), /Waterplane coefficient must be a number/);
assert.throws(() => of({ length: '60', beam: '12', cw: '0.8', draft: '2', weight: '100000' }),
  /more than 10 m/);

// ---- Page contract: labelled fields, one action, a live result region, no back link.
const fields = ['in-length', 'in-beam', 'in-cw', 'in-density', 'in-draft', 'in-weight'];
for (const id of fields) {
  assert.ok(html.includes(`id="${id}"`), `missing input ${id}`);
  assert.ok(new RegExp(`<label class="f" for="${id}"`).test(html), `missing label for ${id}`);
}
assert.ok(/<button class="primary" type="submit">Calculate<\/button>/.test(html), 'submit button');
assert.ok(/id="out" aria-live="polite"/.test(html), 'result region is announced');
assert.ok(/id="err" role="alert"/.test(html), 'errors are announced');
assert.ok(!/All tools|Back to all tools/.test(html), 'the shell owns the back link');
assert.ok(/hydrostatic tables/.test(html), 'the page defers to the hydrostatic tables');
assert.ok(/t\/cm/.test(html) && /waterplane coefficient/i.test(html), 'the page names TPC and the coefficient');
assert.ok(!/<script[^>]+src="https?:/.test(html), 'no third-party scripts');
assert.ok(!/onclick=/.test(html), 'no inline handlers');

console.log(`${slug}: ${entry.testCases.length} catalog cases, ${hulls.length} independent hulls, textbook example and contract pinned`);
