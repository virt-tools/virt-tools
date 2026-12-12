/* FIP calculator: replays every catalog case, re-derives the weighted component and the
   rate independently of the page core, and pins the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'fip-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* fip-core:start */';
const endMarker = '/* fip-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|navigator\.|fetch\(|localStorage|XMLHttpRequest/.test(core),
  'the core stays free of DOM, storage and network access');

const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = FipCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(catalog.tools.length, 2906, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2644, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Sports & Outdoors').length, 74,
  'Sports & Outdoors count');
assert.equal(entry.category, 'Sports & Outdoors', 'category');
assert.equal(entry.subcategory, 'Estimation & calculation', 'subcategory');
assert.equal(entry.risk, 'low', 'risk');
assert.equal(entry.maturity, 'draft', 'maturity');
assert.equal(entry.listed, true, 'listed');
assert.equal(entry.reviewedAt, null, 'not reviewed yet');
assert.equal(entry.testCases.length, 27, `expected 27 cases, found ${entry.testCases.length}`);
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'golden').length, 10, 'goldens pinned');
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'boundary').length, 5, 'boundaries pinned');
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'validation').length, 12, 'refusals pinned');
assert.ok(entry.sources.some((source) => /library\.fangraphs\.com\/pitching\/fip\/$/.test(source.url || '')),
  'the FanGraphs FIP definition is cited');
assert.ok(/FIP/.test(entry.description) && /pitching/i.test(entry.description), 'description names the statistic');
assert.ok(typeof entry.method === 'string' && /13 x home runs/.test(entry.method), 'method is a plain string');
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

const close = (actual, expected, label, tolerance = 0.005) => {
  assert.equal(typeof actual, 'number', `${label}: not a number`);
  assert.ok(Math.abs(actual - expected) <= tolerance,
    `${label}: expected ${expected}, got ${actual}`);
};

// ---- Catalog cases: every golden, boundary and refusal replayed through the page core.
for (const testCase of entry.testCases) {
  const label = testCase.name;
  if (testCase.expected.error) {
    assert.throws(() => C.run(testCase.input), (error) => error.message === testCase.expected.error, label);
    continue;
  }
  const result = C.run(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (key === 'error') continue;
    if (typeof expected === 'number') {
      close(result[key], expected, `${label} / ${key}`);
    } else {
      assert.equal(result[key], expected, `${label} / ${key}`);
    }
  }
}

// ---- Independent model: outs from baseball notation, the weighted numerator, and the
//      rate as 3 * component / outs. Nothing here reads the page's own rounded fields.
const outsFor = (value) => {
  const parts = String(value).split('.');
  return Number(parts[0]) * 3 + (parts[1] ? Number(parts[1]) : 0);
};

const rows = [
  { innings: '6.2', homers: 1, walks: 1, hitByPitch: 0, strikeouts: 7, constant: '3.10' },
  { innings: '200', homers: 20, walks: 50, hitByPitch: 5, strikeouts: 220, constant: '3.10' },
  { innings: '0.1', homers: 1, walks: 0, hitByPitch: 0, strikeouts: 0, constant: '3.10' },
  { innings: '60.1', homers: 5, walks: 20, hitByPitch: 2, strikeouts: 70, constant: '3.15' },
  { innings: '45.2', homers: 8, walks: 15, hitByPitch: 3, strikeouts: 40, constant: '3.20' },
  { innings: '7', homers: 0, walks: 2, hitByPitch: 1, strikeouts: 9, constant: '3.10' },
  { innings: '999', homers: 40, walks: 120, hitByPitch: 12, strikeouts: 900, constant: '3.40' },
  { innings: '12.2', homers: 3, walks: 9, hitByPitch: 1, strikeouts: 30, constant: '0' }
];

for (const row of rows) {
  const outs = outsFor(row.innings);
  const component = 13 * row.homers + 3 * (row.walks + row.hitByPitch) - 2 * row.strikeouts;
  const expectedFip = (3 * component) / outs + Number(row.constant);
  const result = C.run({ ...row, era: '' });
  assert.equal(result.outs, outs, `outs for ${row.innings}`);
  assert.equal(result.component, component, `component for ${row.innings}`);
  close(result.fip, Math.round((expectedFip + 1e-9) * 100) / 100,
    `independent FIP for ${row.innings}`, 1e-9);
  // The reported rate must reconstruct the numerator from the outs count, within the
  // half-cent the displayed FIP can be off (0.005 runs per 3 outs).
  close((result.fip - Number(row.constant)) * outs / 3, component, `component identity for ${row.innings}`,
    0.005 * outs / 3 + 0.01);
}

// ---- Monotonicity: a home run raises FIP, a strikeout lowers it, a walk raises it.
const base = { innings: '100', homers: 10, walks: 30, hitByPitch: 2, strikeouts: 90, constant: '3.10', era: '' };
const fipOf = (over) => C.run({ ...base, ...over }).fip;
assert.ok(fipOf({ homers: 11 }) > fipOf({}) && fipOf({ homers: 9 }) < fipOf({}), 'home runs raise FIP');
assert.ok(fipOf({ strikeouts: 120 }) < fipOf({}) && fipOf({ strikeouts: 60 }) > fipOf({}), 'strikeouts lower FIP');
assert.ok(fipOf({ walks: 40 }) > fipOf({}), 'walks raise FIP');
assert.ok(fipOf({ hitByPitch: 5 }) > fipOf({}), 'hit batters raise FIP');
close(fipOf({ constant: '4.10' }) - fipOf({}), 1, 'the constant shifts FIP by its own value', 0.011);

// ---- The three-way rounding case the catalog pins: 3.025 must display 3.03.
assert.equal(C.run({ innings: '200', homers: 20, walks: 50, hitByPitch: 5, strikeouts: 220, constant: '3.10', era: '' }).fip, 3.03);
// A negative component must not be rounded toward zero.
assert.ok(C.run({ innings: '200', homers: 20, walks: 50, hitByPitch: 5, strikeouts: 220, constant: '3.10', era: '' }).component < 0);

// ---- Innings notation is parsed as thirds, not as a decimal fraction.
close(C.run({ innings: '6.2', homers: 0, walks: 0, hitByPitch: 0, strikeouts: 0, constant: '0', era: '' }).inningsPitched,
  20 / 3, '6.2 innings is 20 outs');
assert.equal(C.run({ innings: '6.0', homers: 0, walks: 0, hitByPitch: 0, strikeouts: 0, constant: '0', era: '' }).outs, 18);

// ---- ERA comparison: null when blank, signed and rounded when present.
const noEra = C.run({ ...base, era: '' });
assert.equal(noEra.era, null, 'no ERA means no comparison');
assert.equal(noEra.eraDifference, null, 'no difference without an ERA');
const withEra = C.run({ ...base, era: '2.70' });
close(withEra.eraDifference, withEra.fip - 2.7, 'FIP minus ERA');

// ---- Empty and padded entries follow the same path as the form.
assert.equal(C.run({ ...base, innings: ' 100 ', constant: ' 3.10 ' }).fip, C.run(base).fip);
assert.throws(() => C.run({ ...base, innings: '' }), /Innings pitched must be a whole number/);

// ---- Page contract: labelled fields, one action, a live result region, no back link.
const fields = ['in-innings', 'in-homers', 'in-walks', 'in-hbp', 'in-strikeouts', 'in-constant', 'in-era'];
for (const id of fields) {
  assert.ok(html.includes(`id="${id}"`), `missing input ${id}`);
  assert.ok(new RegExp(`<label class="f" for="${id}"`).test(html), `missing label for ${id}`);
}
assert.ok(/<button class="primary" type="submit">Calculate<\/button>/.test(html), 'submit button');
assert.ok(/id="out" aria-live="polite"/.test(html), 'result region is announced');
assert.ok(/id="err" role="alert"/.test(html), 'errors are announced');
assert.ok(!/All tools|Back to all tools/.test(html), 'the shell owns the back link');
assert.ok(/13 × HR/.test(html), 'the page states the formula');
assert.ok(!/<script[^>]+src="https?:/.test(html), 'no third-party scripts');

console.log(`fip-calculator: ${entry.testCases.length} catalog cases, ${rows.length} independent rows, contract pinned`);
