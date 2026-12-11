/* git refspec explainer: replays all 42 catalog cases against a core that was
   cross-checked with a separate Python model, then pins the resolution rules,
   the destination expansion and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'git-refspec-explainer';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* grs-core:start */';
const endMarker = '/* grs-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|navigator\.|fetch\(|localStorage|XMLHttpRequest/.test(core),
  'the core stays free of DOM, storage and network access');

const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = GitRefspecCore;', sandbox);
const C = sandbox.module.exports;
const plain = (value) => JSON.parse(JSON.stringify(value));

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(catalog.tools.length, 2891, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2630, 'public tools');
assert.equal(entry.category, 'Developer', 'category');
assert.equal(entry.subcategory, 'Git', 'subcategory');
assert.equal(entry.risk, 'low', 'risk');
assert.equal(entry.maturity, 'draft', 'maturity');
assert.equal(entry.listed, true, 'listed');
assert.equal(entry.icon, '\u{1F500}', 'icon');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Developer').length, 73, 'Developer count');
assert.equal(entry.sources.length, 2, 'two sources');
assert.ok(entry.sources.every((source) => /^https:\/\/git-scm\.com\/docs\/git-(fetch|push)$/.test(source.url || '')), 'git manual sources');
assert.ok(entry.method && entry.method.length > 800, 'method explains the model');
assert.ok(entry.guidance && /substitute/.test(entry.guidance), 'guidance says it is not a substitute for git');

const fixture = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/git_refspec_explainer_vectors.json'), 'utf8'));
assert.equal(entry.testCases.length, fixture.cases.length, 'catalog cases match the fixture');
assert.equal(fixture.cases.filter((c) => c.kind === 'golden').length, 14, 'fourteen golden cases');
assert.equal(fixture.cases.filter((c) => c.kind === 'boundary').length, 10, 'ten boundary cases');
assert.equal(fixture.cases.filter((c) => c.kind === 'validation').length, 20, 'twenty validation cases');

for (const item of fixture.cases) {
  const label = '[' + item.name + ']';
  if (item.expectedError) {
    assert.throws(() => C.analyze(item.input), (error) => error.message === item.expectedError,
      label + ' expected "' + item.expectedError + '"');
    continue;
  }
  const result = C.analyze(item.input);
  assert.equal(result.matchCount, item.expected.matchCount, label + ' matchCount');
  assert.equal(result.excludedCount, item.expected.excludedCount, label + ' excludedCount');
  assert.equal(result.summary, item.expected.summary, label + ' summary');
  assert.deepEqual(
    plain(result.entries.map((e) => ({ kind: e.kind, source: e.source, destination: e.destination, matches: e.matches }))),
    item.expected.entries, label + ' entries');
}

// ---- Short-name resolution: gitrevisions order puts refs/tags before refs/heads.
assert.equal(C.resolveRef('main', ['refs/heads/main', 'refs/tags/main']), 'refs/tags/main', 'a tag shadows a branch');
assert.equal(C.resolveRef('main', ['refs/heads/main']), 'refs/heads/main', 'a lone branch resolves');
assert.equal(C.resolveRef('origin/main', ['refs/remotes/origin/main']), 'refs/remotes/origin/main', 'a remote-tracking ref resolves');
assert.equal(C.resolveRef('main', []), 'main', 'an unknown name stays as written');

// ---- Wildcards match across slashes and map into the destination.
assert.equal(C.matchPattern('refs/heads/*', 'refs/heads/feature/login'), 'feature/login', 'slash is captured');
assert.equal(C.matchPattern('refs/heads/*', 'refs/tags/v1.0'), null, 'the namespace must match');

// ---- Destination expansion, confirmed against git 2.47.
const pushShort = C.analyze({ direction: 'push', refspecs: 'main:release', refs: 'refs/heads/main' });
assert.equal(pushShort.entries[0].matches[0].to, 'refs/heads/release', 'a short push destination takes the branch namespace');
const pushRemote = C.analyze({ direction: 'push', refspecs: 'master:satellite/master', refs: 'refs/heads/master\nrefs/remotes/satellite/master' });
assert.equal(pushRemote.entries[0].matches[0].to, 'refs/remotes/satellite/master', 'a destination that names a pasted ref expands to it');
const fetchShort = C.analyze({ direction: 'fetch', refspecs: 'main:foo', refs: 'refs/heads/main' });
assert.equal(fetchShort.entries[0].matches[0].to, 'refs/heads/foo', 'a short fetch destination becomes a local branch');

// ---- Ambiguity is refused only for a push source.
assert.throws(() => C.analyze({ direction: 'push', refspecs: 'main', refs: 'refs/heads/main\nrefs/tags/main' }),
  /matches more than one pasted ref/);
assert.equal(C.analyze({ direction: 'fetch', refspecs: 'main', refs: 'refs/heads/main\nrefs/tags/main' }).matchCount, 1,
  'fetch resolves the tag instead of failing');

// ---- The documented refname rules fire on the right inputs.
assert.equal(C.refnameProblem('refs/heads/main', 'source'), null);
assert.match(C.refnameProblem('refs//main', 'source'), /cannot start or end/);
assert.match(C.refnameProblem('refs/heads/x y', 'source'), /whitespace/);
assert.match(C.refnameProblem('refs/heads/x.', 'source'), /end with a dot/);
assert.match(C.refnameProblem('refs/heads/@{x', 'source'), /@\{/);
assert.equal(C.wildcardCount('refs/heads/a*/b*'), 2);

// ---- Page contract.
assert.ok(html.includes('<meta name="viewport" content="width=device-width,initial-scale=1">'), 'viewport meta');
assert.ok(html.includes('@media(max-width:560px)'), 'small-screen rule');
assert.ok(html.includes('min-height:44px'), '44 px controls');
assert.ok(html.includes('<label for="direction">'), 'direction label');
assert.ok(html.includes('<label for="specs">'), 'refspec label');
assert.ok(html.includes('<label for="refs"'), 'refs label');
assert.ok(html.includes('<button id="run" type="button">'), 'run button has a type');
assert.ok(html.includes('<button id="clear" class="secondary" type="button">'), 'clear button has a type');
assert.ok(!/https?:\/\//.test(html.slice(html.indexOf('<body')), 'no external URL in the page body'));

console.log(`git refspec explainer: ${fixture.cases.length} catalog cases, resolution order, destination expansion, ambiguity and the page contract passed`);
