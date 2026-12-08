/* Regression checks for the GitHub Actions matrix core and its catalog cases. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'github-actions-matrix-expander';
const html = fs.readFileSync(path.join(root, `frontend/tools/${slug}/index.html`), 'utf8');
const startMarker = '/* gha-matrix-core:start */';
const endMarker = '/* gha-matrix-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'matrix core markers missing');
const core = html.slice(start, end + endMarker.length);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = GhaMatrixCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
assert.equal(catalog.tools.length, 2816, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2555, 'public tools');
const matches = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(matches.length, 1, 'catalog slug must exist exactly once');
const entry = matches[0];

const run = (text) => C.expand({ text });
const plain = (value) => JSON.parse(JSON.stringify(value));
const docsFruit = `fruit: [apple, pear]
animal: [cat, dog]
include:
  - color: green
  - color: pink
    animal: cat
  - fruit: apple
    shape: circle
  - fruit: banana
  - fruit: banana
    animal: cat`;

// --- The two published examples, value for value. ---
const fruit = run(docsFruit);
assert.deepEqual(plain(fruit.jobs), [
  { fruit: 'apple', animal: 'cat', color: 'pink', shape: 'circle' },
  { fruit: 'apple', animal: 'dog', color: 'green', shape: 'circle' },
  { fruit: 'pear', animal: 'cat', color: 'pink' },
  { fruit: 'pear', animal: 'dog', color: 'green' },
  { fruit: 'banana' },
  { fruit: 'banana', animal: 'cat' }
]);
assert.deepEqual(plain(fruit.columns), ['fruit', 'animal', 'color', 'shape']);
assert.equal(fruit.stats.total, 6);
assert.equal(fruit.stats.base, 4);
assert.equal(fruit.stats.standalone, 2);
assert.equal(fruit.warnings.length, 0, 'the documented example needs no warning');
assert.deepEqual(plain(fruit.effects.map((effect) => [effect.index, effect.matched, effect.added])),
  [[1, 4, false], [2, 2, false], [3, 2, false], [4, 0, true], [5, 0, true]]);

const docsExclude = `os: [macos-latest, windows-latest]
version: [12, 14, 16]
environment: [staging, production]
exclude:
  - os: macos-latest
    version: 12
    environment: production
  - os: windows-latest
    version: 16`;
const excluded = run(docsExclude);
assert.equal(excluded.stats.total, 9, '12 combinations minus 3');
assert.equal(excluded.stats.base, 12);
assert.equal(excluded.stats.removed, 3);
assert.equal(excluded.stats.standalone, 0);
assert.equal(excluded.jobs.some((job) => job.os === 'macos-latest' && job.version === 12 && job.environment === 'production'), false);
assert.equal(excluded.jobs.some((job) => job.os === 'windows-latest' && job.version === 16), false);

// --- Ordering: the first key varies slowest, the last fastest. ---
const ordered = run('version: [10, 12]\nos: [ubuntu-latest, windows-latest]');
assert.deepEqual(plain(ordered.jobs), [
  { version: 10, os: 'ubuntu-latest' },
  { version: 10, os: 'windows-latest' },
  { version: 12, os: 'ubuntu-latest' },
  { version: 12, os: 'windows-latest' }
]);

// --- Include only ever merges into original combinations. ---
const added = run('fruit: [apple]\ninclude:\n  - fruit: banana\n  - fruit: banana\n    animal: cat\n  - fruit: banana\n    size: xl');
assert.equal(added.stats.total, 4, 'the base job plus three standalone jobs');
assert.deepEqual(plain(added.jobs), [
  { fruit: 'apple' },
  { fruit: 'banana' },
  { fruit: 'banana', animal: 'cat' },
  { fruit: 'banana', size: 'xl' }
]);
assert.equal(added.stats.standalone, 3);

// --- exclude runs first; include can add a removed combination back. ---
const addBack = run('os: [linux, windows]\nnode: [18, 20]\nexclude:\n  - os: windows\ninclude:\n  - os: windows\n    node: 20');
assert.equal(addBack.stats.removed, 2);
assert.equal(addBack.stats.standalone, 1);
assert.equal(addBack.stats.total, 3);
assert.deepEqual(plain(addBack.jobs[2]), { os: 'windows', node: 20 });

// --- Added values can be overwritten by a later include. ---
const overwritten = run('os: [linux]\ninclude:\n  - color: green\n  - color: pink\n    os: linux');
assert.deepEqual(plain(overwritten.jobs[0]), { os: 'linux', color: 'pink' });

// --- A quoted value is a different YAML type from a number. ---
const typed = run('node: [18]\ninclude:\n  - node: "18"');
assert.equal(typed.stats.total, 2, 'the quoted value cannot merge');
assert.equal(typed.stats.standalone, 1);
assert.ok(typed.warnings.some((line) => line.includes('different YAML type')), 'type mismatch must warn');

// --- Identical standalone includes produce duplicate jobs, and say so. ---
const duplicated = run('fruit: [apple]\ninclude:\n  - fruit: banana\n  - fruit: banana');
assert.equal(duplicated.stats.total, 3);
assert.ok(duplicated.warnings.some((line) => line.includes('duplicate job')), 'duplicates must warn');

// --- The 256-job GitHub limit warns but still expands. ---
const many = run(`os: [${Array.from({ length: 17 }, (_, i) => `os${i}`).join(', ')}]\nnode: [${Array.from({ length: 16 }, (_, i) => i + 1).join(', ')}]`);
assert.equal(many.stats.total, 272);
assert.ok(many.warnings.some((line) => line.includes('at most 256')), 'the job limit must warn');
const atLimit = run(`os: [${Array.from({ length: 16 }, (_, i) => `os${i}`).join(', ')}]\nnode: [${Array.from({ length: 16 }, (_, i) => i + 1).join(', ')}]`);
assert.equal(atLimit.stats.total, 256);
assert.equal(atLimit.warnings.length, 0, 'exactly 256 jobs is allowed without a warning');

// --- YAML block lists, quoted scalars, comments and duplicates. ---
const block = run("os:\n  - linux\n  - mac  # trailing comment\nnode:\n  - '18'\n  - 20");
assert.deepEqual(plain(block.jobs), [
  { os: 'linux', node: '18' },
  { os: 'linux', node: 20 },
  { os: 'mac', node: '18' },
  { os: 'mac', node: 20 }
]);
assert.throws(() => run('os: [linux]\nos: [mac]'), /duplicate key "os"/);

// --- JSON input and a strategy wrapper are accepted. ---
const jsonText = JSON.stringify({ os: ['a', 'b'], node: [1, 2], include: [{ os: 'a', extra: 'x' }] });
assert.deepEqual(plain(run(jsonText).jobs), plain(run('os: [a, b]\nnode: [1, 2]\ninclude:\n  - os: a\n    extra: x').jobs));
const wrapped = run('strategy:\n  matrix:\n    os: [linux, mac]');
assert.equal(wrapped.stats.total, 2);

// --- Cases whose expectations were computed by an independent Python model. ---
const oracleCases = [
  { matrix: { exclude: [{ k1: '20', k2: 'linux' }], include: [{ k1: '20' }, { extra1: 'arm', k0: '20' }, { k0: '20', k1: '20' }], k0: ['20'], k1: ['20'], k2: ['20', false, 'linux'] },
    jobs: [{ extra1: 'arm', k0: '20', k1: '20', k2: '20' }, { extra1: 'arm', k0: '20', k1: '20', k2: false }], base: 3, removed: 1, standalone: 0 },
  { matrix: { exclude: [{ k1: 3 }], include: [{ extra1: 'x86', k0: '18', k1: 'mac' }], k0: ['18'], k1: [3, 'mac', false] },
    jobs: [{ extra1: 'x86', k0: '18', k1: 'mac' }, { k0: '18', k1: false }], base: 3, removed: 1, standalone: 0 },
  { matrix: { exclude: [{ k1: '20' }], include: [{ k1: false }], k0: ['20', true, 'win'], k1: ['20', 'win', false] },
    jobs: [{ k0: '20', k1: 'win' }, { k0: '20', k1: false }, { k0: true, k1: 'win' }, { k0: true, k1: false }, { k0: 'win', k1: 'win' }, { k0: 'win', k1: false }], base: 9, removed: 3, standalone: 0 },
  { matrix: { exclude: [{ k0: 2 }], include: [{ k0: 2 }], k0: [2] },
    jobs: [{ k0: 2 }], base: 1, removed: 1, standalone: 1 },
  { matrix: { exclude: [{ k2: 'arm' }], include: [{ k0: false, k2: 'linux' }], k0: [false], k1: [0, true, 4], k2: ['linux', 'arm'] },
    jobs: [{ k0: false, k1: 0, k2: 'linux' }, { k0: false, k1: true, k2: 'linux' }, { k0: false, k1: 4, k2: 'linux' }], base: 6, removed: 3, standalone: 0 },
  { matrix: { exclude: [{ k0: 'mac', k1: 0 }], include: [{ k0: 'mac' }, { extra2: 'arm', k1: 0 }], k0: [true, 'mac'], k1: [0] },
    jobs: [{ extra2: 'arm', k0: true, k1: 0 }, { k0: 'mac' }], base: 2, removed: 1, standalone: 1 },
  { matrix: { exclude: [{ k0: 'x86' }], include: [{ k0: 'x86' }], k0: ['18', 'x86'] },
    jobs: [{ k0: '18' }, { k0: 'x86' }], base: 2, removed: 1, standalone: 1 }
];
for (const [index, item] of oracleCases.entries()) {
  const result = run(JSON.stringify(item.matrix));
  assert.deepEqual(plain(result.jobs), item.jobs, `oracle case ${index + 1} jobs`);
  assert.equal(result.stats.base, item.base, `oracle case ${index + 1} base`);
  assert.equal(result.stats.removed, item.removed, `oracle case ${index + 1} removed`);
  assert.equal(result.stats.standalone, item.standalone, `oracle case ${index + 1} standalone`);
}

// --- Every catalog case is exercised through the same entry point. ---
assert.ok(Array.isArray(entry.testCases) && entry.testCases.length > 0, 'catalog cases missing');
const kinds = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of entry.testCases) {
  assert.ok(testCase.kind in kinds, `unknown case kind ${testCase.kind}`);
  kinds[testCase.kind]++;
  if (testCase.expectedError !== undefined) {
    assert.throws(() => run(testCase.input.text), (error) => error.message === testCase.expectedError,
      `[${testCase.name}] expected the error ${JSON.stringify(testCase.expectedError)}`);
    continue;
  }
  const result = run(testCase.input.text);
  const expected = testCase.expected;
  if ('jobs' in expected) assert.equal(result.stats.total, expected.jobs, `[${testCase.name}] jobs`);
  if ('base' in expected) assert.equal(result.stats.base, expected.base, `[${testCase.name}] base`);
  if ('removed' in expected) assert.equal(result.stats.removed, expected.removed, `[${testCase.name}] removed`);
  if ('standalone' in expected) assert.equal(result.stats.standalone, expected.standalone, `[${testCase.name}] standalone`);
  if ('columns' in expected) assert.deepEqual(plain(result.columns), expected.columns, `[${testCase.name}] columns`);
  if ('first' in expected) assert.deepEqual(plain(Array.from(Object.entries(result.jobs[0])).sort()), Object.entries(expected.first).sort(), `[${testCase.name}] first job`);
  if ('last' in expected) assert.deepEqual(plain(Array.from(Object.entries(result.jobs.at(-1))).sort()), Object.entries(expected.last).sort(), `[${testCase.name}] last job`);
  if ('warningCount' in expected) assert.equal(result.warnings.length, expected.warningCount, `[${testCase.name}] warnings`);
}
assert.ok(kinds.golden >= 6 && kinds.boundary >= 6 && kinds.validation >= 4, 'case mix is too thin');

// --- Validation errors are stable and specific. ---
assert.throws(() => run(''), /Paste the matrix block/);
assert.throws(() => run('  \n\t\n'), /Paste the matrix block/);
assert.throws(() => run('- linux\n- mac'), /must be a mapping/);
assert.throws(() => run('os: ubuntu-latest'), /must be a list of values/);
assert.throws(() => run('os: []'), /has no values/);
assert.throws(() => run('include:\n  - os: linux'), /at least one matrix key/);
assert.throws(() => run('os: [[linux]]'), /not a string, number or boolean/);
assert.throws(() => run('os: [linux]\ninclude: nope'), /include entry must be a list/);
assert.throws(() => run('os: [linux]\ninclude:\n  - nope'), /must be a mapping of scalar values/);
assert.throws(() => run('os: [linux\n'), /expected "," or "\]"/);
assert.ok(C.MAX_JOBS >= 1000, 'expansion cap must stay generous');

// --- Page contract. ---
for (const needle of [
  'id="in-matrix"', 'id="ghm-form"', 'id="btn-expand"', 'id="btn-reset"', 'id="status"',
  'id="summary"', 'id="stats"', 'id="warnings"', 'id="jobs-table"', 'id="include-effects"', 'id="btn-copy"'
]) assert.ok(html.includes(needle), `page is missing ${needle}`);
for (const match of html.matchAll(/getElementById\('([^']+)'\)/g)) {
  assert.ok(html.includes(`id="${match[1]}"`), `script references unknown id ${match[1]}`);
}
for (const match of html.matchAll(/<button\b[^>]*>/g)) {
  assert.ok(/\btype="(?:button|submit|reset)"/.test(match[0]), `button without an explicit type: ${match[0]}`);
}
assert.ok(html.includes('src="/assets/theme-init.js"'), 'theme bootstrap missing');
assert.ok(html.includes('href="/assets/style.css"'), 'shared stylesheet missing');
assert.ok(html.includes('src="/assets/tools.js"') && html.includes('src="/assets/app.js"'), 'shared scripts missing');
assert.ok(!/<script[^>]+src="https?:/.test(html), 'no external script may load');
assert.ok(!html.includes('fetch('), 'the page must not use the network');
assert.ok(html.includes('min-height:44px'), 'controls keep a 44 px target');
assert.ok(html.includes('aria-live="polite"'), 'results need a live region');

// --- Catalog record contract. ---
assert.equal(entry.name, 'GitHub Actions Matrix Expander');
assert.equal(entry.category, 'Developer');
assert.equal(entry.subcategory, 'Analysis & validation');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.reviewedAt, null);
assert.equal(entry.listed, true);
assert.equal(entry.sources.length, 2);
assert.ok(entry.sources.every((source) => /^https:\/\/docs\.github\.com\//.test(source.url)), 'sources must be the GitHub documentation');
assert.ok(entry.method.includes('include') && entry.method.includes('exclude') && entry.method.includes('cartesian'), 'method must describe the expansion rules');
assert.equal(new Set(entry.tags).size, entry.tags.length, 'duplicate tags');
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'duplicate aliases');
for (const value of [entry.slug, entry.name]) {
  const key = value.toLowerCase();
  const clash = catalog.tools.filter((tool) => tool.slug !== slug
    && (tool.slug.toLowerCase() === key || tool.name.toLowerCase() === key));
  assert.equal(clash.length, 0, `${value} clashes with ${clash.map((tool) => tool.slug).join(', ')}`);
}
const owners = new Map();
for (const tool of catalog.tools) {
  for (const alias of tool.aliases || []) {
    const key = alias.toLowerCase();
    if (!owners.has(key)) owners.set(key, new Set());
    owners.get(key).add(tool.slug);
  }
}
for (const alias of entry.aliases) {
  assert.deepEqual([...owners.get(alias.toLowerCase())], [slug], `alias ${alias} must belong only to ${slug}`);
}
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((item) => item.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs);

console.log(`matrix expander: ${entry.testCases.length} catalog cases (${kinds.golden} golden, ${kinds.boundary} boundary, ${kinds.validation} validation), ${oracleCases.length} model cases passed`);
