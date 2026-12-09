/* Regression checks for the CODEOWNERS ownership resolver core.
 * Expectations follow the GitHub Docs "About code owners" syntax rules and examples:
 * the last matching pattern wins; a trailing slash covers a directory and its
 * subdirectories; docs/* does not match further nested files; ! negation, [ ] ranges
 * and backslash escaping are unsupported.
 */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const pagePath = path.join(root, 'frontend/tools/codeowners-ownership-resolver/index.html');
const html = fs.readFileSync(pagePath, 'utf8');
const startMarker = '/* codeowners-core:start */';
const endMarker = '/* codeowners-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'codeowners core markers missing');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(html.slice(start, end + endMarker.length) + '\nmodule.exports = CodeownersCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === 'codeowners-ownership-resolver');
assert.ok(record, 'catalog record present');

function run(file, paths) {
  return C.evaluate({ file, paths });
}

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

function verdicts(result) {
  return plain(result.results.map((item) => ({
    path: item.path,
    owners: item.owners,
    ruleLine: item.rule ? item.rule.line : null,
    isDir: item.isDir
  })));
}

function textarea(id) {
  const open = html.indexOf('<textarea id="' + id + '"');
  assert.ok(open > 0, 'textarea ' + id + ' missing');
  const body = html.indexOf('>', open) + 1;
  return html.slice(body, html.indexOf('</textarea>', body));
}

/* ---- 1. Replay every catalog case through the same core. ---- */
let replayed = 0;
for (const testCase of record.testCases) {
  const { file, paths } = testCase.input;
  if (testCase.expectedError) {
    assert.throws(() => run(file, paths),
      new RegExp(testCase.expectedError.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
      'expected error: ' + testCase.name);
  } else {
    const report = run(file, paths);
    assert.deepEqual(verdicts(report), testCase.expected.verdicts, testCase.name);
    if (testCase.warningContains) {
      assert.ok(report.warnings.some((warning) => warning.includes(testCase.warningContains)),
        'warning for ' + testCase.name + ': ' + testCase.warningContains);
    }
  }
  replayed += 1;
}
assert.equal(replayed, record.testCases.length);

/* ---- 2. The page defaults resolve as the GitHub documentation example implies. ---- */
const SAMPLE = textarea('file');
const SAMPLE_PATHS = textarea('paths');
const defaults = run(SAMPLE, SAMPLE_PATHS);
assert.deepEqual(verdicts(defaults), [
  { path: 'src/app.js', owners: ['@js-owner'], ruleLine: 5, isDir: false },
  { path: 'docs/getting-started.md', owners: ['docs@example.com'], ruleLine: 19, isDir: false },
  { path: 'docs/build-app/troubleshooting.md', owners: ['@global-owner1', '@global-owner2'], ruleLine: 2, isDir: false },
  { path: 'apps/web/index.ts', owners: ['@octocat'], ruleLine: 16, isDir: false },
  { path: 'build/logs/build.txt', owners: ['@doctocat'], ruleLine: 13, isDir: false },
  { path: 'scripts/logs/run.log', owners: ['@octocat'], ruleLine: 10, isDir: false },
  { path: 'README.md', owners: ['@global-owner1', '@global-owner2'], ruleLine: 2, isDir: false }
]);
assert.deepEqual(plain(defaults.warnings), []);
assert.deepEqual(plain(defaults.summary), { rules: 8, paths: 7, owned: 7, unowned: 0 });

/* ---- 3. Last-match order and the documented docs/* boundary. ---- */
let r = run('* @a\n*.js @b\nsrc/*.js @c\n', 'src/app.js\nlib/app.js\n');
assert.deepEqual(verdicts(r), [
  { path: 'src/app.js', owners: ['@c'], ruleLine: 3, isDir: false },
  { path: 'lib/app.js', owners: ['@b'], ruleLine: 2, isDir: false }
]);
r = run('docs/* @docs\n', 'docs/a.md\ndocs/x/y.md\n');
assert.deepEqual(verdicts(r), [
  { path: 'docs/a.md', owners: ['@docs'], ruleLine: 1, isDir: false },
  { path: 'docs/x/y.md', owners: [], ruleLine: null, isDir: false }
]);
r = run('docs/** @docs\n', 'docs/a.md\ndocs/x/y.md\n');
assert.deepEqual(verdicts(r), [
  { path: 'docs/a.md', owners: ['@docs'], ruleLine: 1, isDir: false },
  { path: 'docs/x/y.md', owners: ['@docs'], ruleLine: 1, isDir: false }
]);

/* ---- 4. Double-star forms: zero or more directories. ---- */
r = run('/a/**/b @x\n', 'a/b\na/x/b\na/x/y/b\na/b/c\n');
assert.deepEqual(verdicts(r), [
  { path: 'a/b', owners: ['@x'], ruleLine: 1, isDir: false },
  { path: 'a/x/b', owners: ['@x'], ruleLine: 1, isDir: false },
  { path: 'a/x/y/b', owners: ['@x'], ruleLine: 1, isDir: false },
  { path: 'a/b/c', owners: ['@x'], ruleLine: 1, isDir: false }
]);
r = run('**/logs @y\n', 'logs/a\n');
assert.deepEqual(verdicts(r), [{ path: 'logs/a', owners: ['@y'], ruleLine: 1, isDir: false }]);

/* ---- 5. Owner tokens: handles, teams, emails; invalid syntax skips the line. ---- */
r = run('* @org/team.name @user.name user+tag@example.co.uk\n', 'a.txt\n');
assert.deepEqual(verdicts(r), [{
  path: 'a.txt',
  owners: ['@org/team.name', '@user.name', 'user+tag@example.co.uk'],
  ruleLine: 1, isDir: false
}]);
r = run('* @\n*.js @ok\n', 'a.js\n');
assert.deepEqual(verdicts(r), [{ path: 'a.js', owners: ['@ok'], ruleLine: 2, isDir: false }]);
assert.ok(r.warnings.some((warning) => warning.includes('not an @user')));

/* ---- 6. A hash inside a pattern is not a comment; only a token-start hash is. ---- */
r = run('file#1.txt @docs\n', 'file#1.txt\nfile.txt\n');
assert.deepEqual(verdicts(r), [
  { path: 'file#1.txt', owners: ['@docs'], ruleLine: 1, isDir: false },
  { path: 'file.txt', owners: [], ruleLine: null, isDir: false }
]);

/* ---- 7. Path normalisation and refusals. ---- */
r = run('* @docs\n', '/a/b.txt\n./c.txt\nd//e.txt\n');
assert.deepEqual(verdicts(r), [
  { path: 'a/b.txt', owners: ['@docs'], ruleLine: 1, isDir: false },
  { path: 'c.txt', owners: ['@docs'], ruleLine: 1, isDir: false },
  { path: 'd/e.txt', owners: ['@docs'], ruleLine: 1, isDir: false }
]);
assert.ok(r.warnings.some((warning) => warning.includes('leading')));
assert.ok(r.warnings.some((warning) => warning.includes('repeated')));
assert.throws(() => run('* @docs\n', 'a/../b.txt\n'), /must not contain/);
assert.throws(() => run('', 'a.txt\n'), /No usable CODEOWNERS rules/);
assert.throws(() => run('* @docs\n', ''), /No usable paths/);

/* ---- 8. Limits. ---- */
assert.throws(() => run('* @docs\n', Array.from({ length: 1001 }, (_, index) => 'f' + index).join('\n')),
  /exceeds 1,000 lines/);
assert.throws(() => run('* ' + 'a'.repeat(410) + '\n', 'a.txt'), /exceeds 400 characters/);
assert.throws(() => run('* @docs\n', 'a'.repeat(410) + '\n'), /exceeds 400 characters/);
assert.throws(() => run('* @docs\n', 'a.txt\n'.repeat(20000)), /exceeds 65,536 characters/);

/* ---- 9. Determinism and no mutation of the input strings. ---- */
const file = SAMPLE;
const paths = SAMPLE_PATHS;
const first = run(file, paths);
const second = run(file, paths);
assert.deepEqual(plain(first.results), plain(second.results));
assert.equal(file, SAMPLE);
assert.equal(paths, SAMPLE_PATHS);

/* ---- 10. The record, page and catalog agree. ---- */
assert.equal(record.category, 'Developer');
assert.equal(record.subcategory, 'Analysis & validation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.method.length > 900, 'the method documents the model and its limits');
assert.ok(/docs\/\*/.test(record.method) && /not docs\/build-app/.test(record.method),
  'the method states the documented single-star boundary');
assert.ok(/does not open a repository/.test(record.method) && /contact GitHub/.test(record.method),
  'the method states what the page does not do');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
for (const alias of ['CODEOWNERS matcher', 'code owners checker', 'who owns this file']) {
  assert.ok(record.aliases.includes(alias), 'alias present: ' + alias);
}
assert.ok(record.sources.some((source) => source.url &&
  source.url === 'https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-code-owners'),
  'the GitHub documentation source is cited with its URL');
assert.ok(record.sources.every((source) => typeof source.title === 'string' && source.title.length > 20),
  'every source has a specific title');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'golden').length, 8);
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'boundary').length, 14);
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'validation').length, 9);

const owners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!owners.has(folded)) owners.set(folded, new Set());
    owners.get(folded).add(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases)) {
  assert.deepEqual(Array.from(owners.get(String(key).toLowerCase())), [record.slug],
    'catalog key is unique: ' + key);
}

assert.equal(catalog.tools.length, 2831, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2570, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Developer').length, 70,
  'Developer count');
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');

/* ---- 11. The page stays self-contained and accessible. ---- */
assert.ok(/<label for="file">/.test(html) && /<label for="paths">/.test(html), 'both fields are labelled');
assert.ok(/role="status"/.test(html) && /aria-live="polite"/.test(html), 'status is announced');
assert.ok(/<table>/.test(html) && /scope="col"/.test(html), 'results are a real table');
assert.ok(!/<(?:script|link|img)[^>]+(?:src|href)="https?:\/\//i.test(html), 'no external asset requests');
assert.ok(!/fetch\(|XMLHttpRequest|navigator\.sendBeacon/.test(html), 'no network calls in the page');

console.log('codeowners-ownership-resolver: ' + replayed + ' catalog cases and page checks passed');
