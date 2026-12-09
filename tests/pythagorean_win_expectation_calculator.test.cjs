/* Pythagorean win expectation calculator: replays every catalog case, re-derives the
   exponent and ratio from a second algebraic form, and pins the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'pythagorean-win-expectation-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* pyth-core:start */';
const endMarker = '/* pyth-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|navigator\.|fetch\(|localStorage|XMLHttpRequest/.test(core),
  'the core stays free of DOM, storage and network access');

const C = vm.runInThisContext('(function(){\n' + core + '\nreturn PythagCore;\n})')();

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(catalog.tools.length, 2835, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2574, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Sports & Outdoors').length, 70,
  'Sports & Outdoors count');
assert.equal(entry.category, 'Sports & Outdoors', 'category');
assert.equal(entry.subcategory, 'Estimation & calculation', 'subcategory');
assert.equal(entry.risk, 'low', 'risk');
assert.equal(entry.maturity, 'draft', 'maturity');
assert.equal(entry.listed, true, 'listed');
assert.equal(entry.reviewedAt, null, 'not reviewed yet');
assert.equal(entry.testCases.length, 25, `expected 25 cases, found ${entry.testCases.length}`);
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'golden').length, 6, 'goldens pinned');
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'boundary').length, 8, 'boundaries pinned');
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'validation').length, 11, 'refusals pinned');
assert.ok(entry.sources.some((source) => /\/wiki\/Pythagorean_expectation$/.test(source.url || '')),
  'the Pythagorean expectation reference is cited');
assert.ok(entry.sources.some((source) => /Pythagenpat/.test(source.title || '')),
  'the cited title names the Pythagenpat exponent');
assert.ok(/Pythagorean/.test(entry.description) && /Pythagenpat/.test(entry.description),
  'description names the model and the exponent');
assert.ok(typeof entry.method === 'string' && /0\.287/.test(entry.method), 'method is a plain string');
assert.ok(typeof entry.guidance === 'string' && entry.guidance.length <= 520, 'guidance stays short');
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'aliases are internally unique');
assert.equal(new Set(entry.tags).size, entry.tags.length, 'tags are internally unique');

// ---- No other record claims this slug, name or alias.
for (const other of catalog.tools) {
  if (other.slug === slug) continue;
  assert.notEqual(other.name.toLowerCase(), entry.name.toLowerCase(), `name claimed by ${other.slug}`);
  assert.notEqual(other.slug, slug, 'slug is unique');
  for (const alias of other.aliases || []) {
    assert.ok(!entry.aliases.map((value) => value.toLowerCase()).includes(alias.toLowerCase()),
      `alias ${alias} claimed by ${other.slug}`);
  }
}

const toleranceFor = (key) => {
  if (key === 'winRatio') return 1e-6;
  if (key === 'winPercent') return 1e-3;
  if (key === 'exponent') return 1e-4;
  return 0.011;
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
      assert.equal(typeof result[key], 'number', `${label} / ${key}: not a number`);
      const tolerance = toleranceFor(key);
      assert.ok(Math.abs(result[key] - expected) <= tolerance,
        `${label} / ${key}: expected ${expected}, got ${result[key]}`);
    } else {
      assert.equal(result[key], expected, `${label} / ${key}`);
    }
  }
}

// ---- A second, algebraically different model: power form with a log-derived exponent.
function oracle(input) {
  const scored = Number(input.scored);
  const allowed = Number(input.allowed);
  const games = Number(input.games);
  const exponent = input.model === 'pythagenpat'
    ? Math.exp(0.287 * Math.log((scored + allowed) / games))
    : Number(input.exponent);
  const powerScored = Math.pow(scored, exponent);
  const powerAllowed = Math.pow(allowed, exponent);
  const ratio = allowed === 0 ? 1 : powerScored / (powerScored + powerAllowed);
  return { exponent, ratio, wins: ratio * games };
}

for (const testCase of entry.testCases) {
  if (testCase.expected.error) continue;
  const expected = oracle(testCase.input);
  const result = C.run(testCase.input);
  assert.ok(Math.abs(result.exponent - expected.exponent) <= 5e-5,
    `${testCase.name}: exponent ${result.exponent} against ${expected.exponent}`);
  assert.ok(Math.abs(result.winRatio - expected.ratio) <= 1e-6,
    `${testCase.name}: ratio ${result.winRatio} against ${expected.ratio}`);
  assert.ok(Math.abs(result.expectedWins - expected.wins) <= 0.006,
    `${testCase.name}: wins ${result.expectedWins} against ${expected.wins}`);
  assert.ok(result.winRatio >= 0 && result.winRatio <= 1, `${testCase.name}: ratio outside 0..1`);
  assert.ok(Math.abs(result.expectedWins + result.expectedLosses - result.games) <= 1e-9,
    `${testCase.name}: expected wins and losses do not add to the schedule`);
  assert.ok(result.expectedWins >= 0 && result.expectedWins <= result.games,
    `${testCase.name}: wins outside the schedule`);
}

// ---- The published worked example: 897 scored, 697 allowed, original square exponent.
const yankees = oracle({ scored: '897', allowed: '697', games: '162', model: 'fixed', exponent: '2' });
assert.ok(Math.abs(yankees.ratio - 0.6235) <= 0.001, `Yankees ratio ${yankees.ratio}`);
assert.ok(Math.abs(yankees.wins - 101.0) <= 0.05, `Yankees wins ${yankees.wins}`);
const yankeesPage = C.run({ scored: '897', allowed: '697', games: '162', model: 'fixed', exponent: '2', actualWins: '' });
assert.equal(yankeesPage.winPercent, 62.353, 'published example rounds to .624');
assert.equal(yankeesPage.expectedWins, 101.01, 'published example gives 101 wins');

// ---- Signs and the equal-totals identity.
const zeroWins = C.run({ scored: '500', allowed: '600', games: '60', model: 'pythagenpat', exponent: '1.83', actualWins: '0' });
assert.ok(zeroWins.winDifference < 0, 'a winless record is below the expectation');
const perfect = C.run({ scored: '500', allowed: '400', games: '60', model: 'pythagenpat', exponent: '1.83', actualWins: '60' });
assert.ok(perfect.winDifference > 0, 'a perfect record is above the expectation');
const even = C.run({ scored: '400', allowed: '400', games: '60', model: 'fixed', exponent: '2', actualWins: '' });
assert.equal(even.winPercent, 50, 'equal totals give exactly 50 percent');
assert.equal(even.runDifferential, 0, 'equal totals have no differential');

// ---- A fixed exponent above the accepted range is refused, not clamped.
assert.throws(() => C.run({ scored: '700', allowed: '650', games: '162', model: 'fixed', exponent: '1.2345', actualWins: '' }),
  (error) => /at most three decimals/.test(error.message), 'four decimals refused');

// ---- Page contract.
for (const id of ['in-scored', 'in-allowed', 'in-games', 'in-model', 'in-exponent', 'in-actual']) {
  assert.ok(new RegExp(`<label[^>]*\\bfor="${id}"`).test(html), `no label for ${id}`);
}
const inlineScripts = html.match(/<script(?![^>]*\bsrc=)[^>]*>/g) || [];
assert.equal(inlineScripts.length, 1, 'exactly one inline script');
assert.ok(!/https?:\/\//.test(html), 'the page markup carries no off-site URL');
assert.ok(/\[hidden\]\{display:none!important\}/.test(html), 'hidden panels are really hidden');
assert.ok(/color:var\(--on-accent,#fff\)/.test(html), 'the primary button uses the on-accent token');
assert.ok(/window\.VT_PYTHAG_TEST\s*=\s*\{\s*core:\s*PythagCore\s*\}/.test(html), 'the page exposes its core for the suite');

console.log('pythagorean win expectation calculator: all checks passed');
