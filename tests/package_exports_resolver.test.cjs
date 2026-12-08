/* Regression checks for the package.json Exports Resolver: the subpath map,
   patterns, condition order, fallback arrays, target validation, the mode
   conditions, the refusals and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'package-exports-resolver';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* package-exports-core:start */';
const endMarker = '/* package-exports-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = PackageExportsCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'package.json Exports Resolver');
assert.equal(record.category, 'Developer');
assert.equal(record.subcategory, 'Analysis & validation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
for (const tag of ['developer', 'node', 'package.json', 'exports', 'subpath', 'conditional-exports', 'esm', 'commonjs', 'resolution', 'analysis-validation']) {
  assert.ok(record.tags.includes(tag), `tag ${tag}`);
}
assert.ok(record.aliases.length >= 8, 'aliases cover the search spellings');
assert.ok(record.method.length > 700, 'method records the rules and the limits');
assert.equal(record.sources.length, 1, 'one Node.js documentation source');
assert.match(record.sources[0].url, /^https:\/\/nodejs\.org\/api\/packages\.html$/, 'source URL');
assert.ok(record.sources[0].title.includes('package entry points'), 'source title names the section');

assert.equal(catalog.tools.length, 2814, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2553, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Developer').length, 70, 'Developer count');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');

for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const others = [tool.slug, tool.name, ...(tool.aliases || [])].map((value) => value.toLowerCase());
  for (const value of [record.slug, record.name, ...record.aliases]) {
    assert.ok(!others.includes(value.toLowerCase()), `"${value}" collides with ${tool.slug}`);
  }
}

// ---- Every published catalog case replays through the shipped core.
const kinds = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of record.testCases) {
  kinds[testCase.kind] = (kinds[testCase.kind] || 0) + 1;
  const expected = testCase.expected;
  const result = C.resolve(testCase.input);
  const label = testCase.name;
  assert.equal(result.status, expected.status, `${label}: status`);
  assert.equal(result.target || null, expected.target || null, `${label}: target`);
  if (Object.prototype.hasOwnProperty.call(expected, 'matchedKey')) {
    assert.equal(result.matchedKey, expected.matchedKey, `${label}: matched key`);
  }
  if (Object.prototype.hasOwnProperty.call(expected, 'match')) {
    assert.equal(result.match, expected.match, `${label}: match kind`);
  }
  if (Object.prototype.hasOwnProperty.call(expected, 'capture')) {
    assert.equal(result.capture, expected.capture, `${label}: capture`);
  }
  assert.equal((result.warnings || []).join(','), expected.warnings || '', `${label}: warnings`);
}
assert.deepEqual(kinds, { golden: 8, boundary: 6, validation: 10 }, 'case mix');

// ---- Mode conditions are composed the way Node composes them.
assert.equal(JSON.stringify(C.activeConditions('import', '')), JSON.stringify(['node', 'import']));
assert.equal(JSON.stringify(C.activeConditions('require', 'browser')), JSON.stringify(['node', 'require', 'browser']));
assert.equal(JSON.stringify(C.activeConditions('custom', 'browser, development')), JSON.stringify(['browser', 'development']));
assert.equal(JSON.stringify(C.parseConditions(' import , ,import,node ')), JSON.stringify(['import', 'node']),
  'conditions are trimmed and deduplicated');

// ---- Rules that the sample manifest does not exercise.
const run = (manifest, subpath, mode, conditions) => C.resolve({
  packageJson: typeof manifest === 'string' ? manifest : JSON.stringify(manifest),
  subpath, mode, conditions
});
assert.equal(run({ name: 'p', exports: { './x': { 'import': './n.js' } } }, './x', 'custom', 'browser').status,
  'not-exported', 'no listed condition and no default');
assert.equal(run({ name: 'p', exports: { './x': './a/' } }, './x', 'import', '').warnings.join(','), 'target_slash');
assert.equal(run({ name: 'p', exports: { './x': './a/' } }, './x', 'import', '').target, './a/');
assert.equal(run({ name: 'p', exports: { './x': './node_modules/a.js' } }, './x', 'import', '').status, 'invalid-target');
assert.equal(run({ name: 'p', exports: { './x': './a/../b.js' } }, './x', 'import', '').status, 'invalid-target');
assert.equal(run({ name: 'p', exports: [] }, './x', 'import', '').status, 'not-exported', 'empty array blocks');
assert.equal(run({ name: 'p', exports: {} }, '.', 'import', '').status, 'not-exported', 'empty object exports nothing');
assert.equal(run({ name: 'p', exports: { './x': ['./one.js', { 'import': './two.js' }] } }, './x', 'import', '').target,
  './one.js', 'a string fallback wins before an object entry');
assert.equal(run({ name: 'p', exports: { '.': './m.js', './*': './*' } }, '.', 'import', '').target, './m.js',
  'the root exact key wins');
assert.equal(run({ name: 'p', exports: { './*': './src/*' } }, './deep/path.js', 'import', '').target,
  './src/deep/path.js', 'a wildcard captures across slashes');
assert.equal(run({ name: 'p', exports: { './a/*/b': './x/*.js' } }, './a/1/b', 'import', '').target,
  './x/1.js', 'a pattern can sit between fixed segments');
assert.equal(run({ name: 'p', exports: { './a/*/b/*': './x.js' } }, './a/1/b/2', 'import', '').warnings.join(','),
  'multi_star', 'a key with two stars never matches');
assert.equal(run({ name: 'p', exports: { './f/': './lib/' } }, './f/x.js', 'import', '').status,
  'not-exported', 'folder mappings were removed');
assert.equal(run('[]', '.', 'import', '').status, 'bad-json', 'a JSON array is not a manifest');
assert.equal(run('{"name": "p",}', '.', 'import', '').status, 'bad-json', 'broken JSON is refused');
assert.equal(run({ name: 'p', exports: { './x': './x.js' } }, '#internal', 'import', '').status, 'bad-subpath');
assert.equal(run({ name: 'p', exports: { './x': './x.js' } }, '', 'import', '').status, 'bad-subpath');
assert.ok(C.resolve({ packageJson: '{}', subpath: '.', mode: 'import', conditions: '' }).detail.includes('main'),
  'the missing exports refusal explains the main fallback');

// ---- Page contract.
assert.match(html, /<title>package\.json Exports Resolver — Virtual Tools<\/title>/);
assert.match(html, /<h1>package\.json Exports Resolver<\/h1>/);
assert.match(html, /<textarea id="pkg"[^>]*aria-describedby="pkg-hint"/);
assert.match(html, /<input type="text" id="subpath"/);
assert.match(html, /<select id="mode"[^>]*aria-describedby="mode-hint"/);
assert.match(html, /<option value="import" selected>Node ESM \(import\)<\/option>/);
assert.match(html, /<option value="require">Node CommonJS \(require\)<\/option>/);
assert.match(html, /<option value="custom">Custom conditions<\/option>/);
assert.match(html, /<input type="text" id="extra"/);
assert.match(html, /<button type="submit" class="primary" id="submit">Resolve<\/button>/);
assert.match(html, /<div class="out" id="exports-out" aria-live="polite"/);
assert.match(html, /<div class="err" id="exports-err" role="alert"/);
assert.match(html, /<label for="pkg">package\.json<\/label>/);
assert.match(html, /<label for="mode">Resolution mode<\/label>/);
assert.ok(!/https?:\/\//.test(html.replace(/https:\/\/nodejs\.org\/api\/packages\.html/g, '')),
  'the page loads nothing from another origin');
assert.ok(!/\son[a-z]+=/.test(html), 'no inline event handler attributes');
const method = html.match(/<p class="note" id="method">([\s\S]*?)<\/p>/);
assert.ok(method && method[1].length > 600, 'the method note explains the model and its limits');
assert.ok(method[1].includes('does not read the filesystem'), 'the method note states the filesystem limit');

console.log(`package-exports-resolver: ${record.testCases.length} catalog cases and the page contract pass`);
