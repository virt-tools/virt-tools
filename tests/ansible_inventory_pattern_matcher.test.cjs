/* Ansible inventory patterns: the ansible CLI oracle recorded from ansible-core
   2.22.1, the parser and set-algebra rules, the catalog replay and the page
   contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'ansible-inventory-pattern-matcher';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* ansible-pattern-core:start */';
const endMarker = '/* ansible-pattern-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const A = vm.runInThisContext('(function(){\n' + core + '\nreturn AnsiblePatternCore;\n})()',
  { filename: 'ansible-pattern-core.js' });
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const CORE = '# Edge fleet, staged by role.\n'
  + 'stray\n\n[webservers]\ncobweb ansible_host=10.0.0.11\nwebbing\nweber\n\n'
  + '[dbservers]\ndb1\ndb2\n\n[staging]\nwebbing\ndb1\n\n[atlanta]\ncobweb\ndb2\n\n'
  + '[prod:children]\nwebservers\ndbservers\n\n[prod:vars]\nansible_user=deploy\n';

const run = (pattern, inventory) => A.resolve(inventory === undefined ? CORE : inventory, pattern);

// ---- The recorded ansible CLI oracle: 149 patterns over three inventories,
// including the order ansible prints the hosts in. A pattern with a single
// subscript past the last host makes Ansible raise before it prints a list, so
// an empty oracle over a refused pattern is replayed as the refusal it is.
const fixture = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/ansible_inventory_patterns.json'), 'utf8'));
let replayed = 0;
let refused = 0;
for (const testCase of fixture.cases) {
  const inventory = fixture.inventories[testCase.inventory];
  assert.ok(inventory, 'fixture inventory exists: ' + testCase.inventory);
  let result;
  try {
    result = run(testCase.pattern, inventory);
  } catch (error) {
    assert.equal(testCase.hosts.length, 0, 'only an empty oracle may be refused: ' + testCase.pattern);
    assert.ok(/out of range/.test(error.message), 'the refusal explains itself: ' + error.message);
    refused += 1;
    continue;
  }
  assert.equal(result.runOrder, testCase.hosts.join(' '),
    testCase.inventory + ' ' + JSON.stringify(testCase.pattern));
  assert.equal(result.hostCount, testCase.hosts.length, 'count for ' + testCase.pattern);
  replayed += 1;
}
assert.ok(replayed >= 140, 'the fixture replays the whole ansible sweep, got ' + replayed);
assert.ok(refused >= 2, 'the out-of-range subscript cases are covered: ' + refused);

// ---- Parsing: children, the built-in groups, variables and comments.
const parsed = A.parseInventory(CORE);
assert.equal(parsed.hosts.join(' '), 'stray cobweb webbing weber db1 db2', 'hosts keep file order');
assert.equal(parsed.ungrouped.join(' '), 'stray', 'a host outside a section is ungrouped');
assert.equal(A.members(parsed, 'prod', []).join(' '), 'cobweb webbing weber db1 db2',
  'a children section reaches the child groups');
assert.equal(A.members(parsed, 'all', []).join(' '), 'stray webbing db1 cobweb db2 weber',
  'all reaches the top-level groups in Ansible reconciliation order');
assert.equal(A.parseInventory('[all]\nglobal1\n[edge]\nedge1\n').ungrouped.join(' '), 'global1',
  'a host listed under [all] is ungrouped, as Ansible reconciles it');
const withGroups = A.parseInventory('[a]\nx\n[b]\nx\n[c]\ny\n');
assert.equal(A.members(withGroups, 'a', []).join(' '), 'x', 'a host can sit in several groups');
assert.equal(withGroups.hosts.join(' '), 'x y', 'a host is listed once however often it appears');
assert.equal(A.parseInventory('[a]\nx\n[b]\nx\n').ungrouped.length, 0, 'a host in a group is not ungrouped');
assert.equal(A.parseInventory('# comment\n; comment\n[a]\nx # inline\ny\n').hosts.join(' '), 'x y',
  'comment lines are skipped and an inline comment is a host variable');
assert.ok(/"ansible_user=deploy"|ansible_user/.test(CORE) && parsed.warnings.length === 0,
  'a vars section is ignored without a warning');
assert.ok(A.parseInventory('top\n[a]\nx\n').ungrouped.join(' ') === 'top', 'a host before any section is ungrouped');

// ---- The documented processing order: separators, then &, then !.
assert.equal(run('prod:&staging').runOrder, 'webbing db1');
assert.equal(run('&staging:prod').runOrder, 'webbing db1', 'intersections are applied after the plain terms');
assert.equal(run('!db1:&staging:prod').runOrder, 'webbing', 'exclusions are applied last');
assert.equal(run('&staging').runOrder, 'webbing db1', 'a pattern of only modifiers starts from all');
assert.equal(run('!atlanta').runOrder, 'stray webbing db1 weber', 'an exclusion alone starts from all');
assert.equal(run('prod:prod').runOrder, run('prod').runOrder, 'a repeated term changes nothing');
assert.equal(run('weber:cobweb').runOrder, 'weber cobweb', 'a plain term keeps its own order');

// ---- A comma disables the colon separator, as in ansible.
assert.equal(run('webservers,weber:!staging').runOrder, 'cobweb webbing weber',
  'with a comma present the colon is not a separator');
assert.ok(run('webservers,weber:!staging').firstWarning.indexOf('weber:!staging') > -1,
  'the unsplit term is reported');
assert.equal(run('webservers,weber').runOrder, 'cobweb webbing weber', 'a comma list is a union');

// ---- Subscripts are inclusive at both ends and counted from zero.
assert.equal(run('webservers[0]').runOrder, 'cobweb');
assert.equal(run('webservers[-1]').runOrder, 'weber');
assert.equal(run('webservers[0:2]').runOrder, 'cobweb webbing weber', 'the end index is included');
assert.equal(run('webservers[1:]').runOrder, 'webbing weber', 'an omitted end runs to the last host');
assert.equal(run('prod[0:3]').runOrder, 'cobweb webbing weber db1', 'a slice spans the whole group');
assert.equal(run('webservers[2:1]').runOrder, '', 'a start after the end is an empty slice');
assert.equal(run('webservers[0:9]').runOrder, 'cobweb webbing weber', 'a slice past the end is clamped');
assert.equal(run('webservers[0-1]').runOrder, 'cobweb webbing', 'the removed [x-y] form still slices');
assert.ok(run('webservers[0-1]').firstWarning.indexOf('[start:end]') > -1, 'the legacy form is flagged');
assert.throws(() => run('webservers[9]'), (error) =>
  /subscripts \[9\]/.test(error.message) && /3 hosts/.test(error.message),
'Ansible refuses a whole pattern whose single index is out of range');

// ---- Wildcards, regular expressions and the anchored match.
assert.equal(run('web*').runOrder, 'cobweb webbing weber', 'a wildcard matches the group first');
assert.equal(run('?eb*').runOrder, 'cobweb webbing weber');
assert.equal(run('[wg]eb*').runOrder, 'cobweb webbing weber', 'a character class is a shell glob');
assert.equal(run('~^(web|db)').runOrder, 'cobweb webbing weber db1 db2');
assert.equal(run('~eb').runOrder, '', 'a regex matches from the start of the name, not anywhere');
assert.equal(run('~.*eb').runOrder, 'cobweb webbing weber', 'a regex can start with .* to search');
assert.equal(run('Webservers').runOrder, '', 'names are case sensitive');
assert.ok(run('nosuchgroup').firstWarning.indexOf('nosuchgroup') > -1, 'an unmatched name is reported');
assert.equal(run('nosuchgroup').hostCount, 0);
assert.ok(run('prod:&staging:!db1:!webbing').warnings.indexOf('No host is left, so the play would have nothing to run.') > -1,
  'an empty result is explained');

// ---- Refusals keep the whole pattern from being misread.
assert.throws(() => run('   '), /Enter a host pattern/);
assert.throws(() => run('webservers : dbservers'), /contains a space/);
assert.throws(() => A.resolve('   ', 'all'), /defines no hosts/);
assert.throws(() => A.resolve('[a]\nx\n[b:children]\na\n[a:children]\nb\n', 'all'), /cycle|child of/);
assert.equal(A.resolve('[a]\nx\n', 'x[0][1]').hostCount, 0, 'a chained subscript resolves the outer one only');
const unparsed = A.resolve('[a]\nx\n', 'x[:1]');
assert.equal(unparsed.hostCount, 0, 'a slice without a start index is not a subscript');
assert.ok(/literal name/.test(unparsed.firstWarning), 'the unparsed subscript is reported');
assert.throws(() => A.resolve('[a:bogus]\nx\n', 'all'), /section kind/);
assert.throws(() => A.resolve('[a]\nx\n[c]\ny\n[p:children]\na\n[q:children]\na\n', 'all'), /already a child of/);

// ---- Catalog record, counts and uniqueness.
assert.equal(record.category, 'Developer');
assert.equal(record.subcategory, 'Analysis & validation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.sources.length, 2);
for (const source of record.sources) {
  assert.ok(/^https:\/\/docs\.ansible\.com\/projects\/ansible\/latest\//.test(source.url), 'source is Ansible documentation');
  assert.ok(source.title.indexOf('Ansible') > -1, 'source title names Ansible');
}
assert.ok(record.method.length > 900, 'the method explains the grammar and limits');
assert.ok(/reconciliation|reconcile/.test(record.method), 'the method states how all is ordered');
assert.ok(/comma/i.test(record.method), 'the method states the comma rule');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
for (const alias of ['Ansible Pattern Matcher', 'Ansible Host Pattern Tester', 'Ansible Inventory Selector']) {
  assert.ok(record.aliases.includes(alias), 'alias present: ' + alias);
}
assert.equal(catalog.tools.length, 3162, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2900, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Developer').length, 84, 'Developer count');

const owners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!owners.has(folded)) owners.set(folded, new Set());
    owners.get(folded).add(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases)) {
  assert.deepEqual(Array.from(owners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}

// ---- Replay every catalog test case.
let fields = 0;
let cases = 0;
for (const testCase of record.testCases) {
  cases += 1;
  const invoke = () => A.resolve(testCase.input.inventory, testCase.input.pattern);
  if (testCase.kind === 'validation') {
    assert.throws(invoke, (error) => error.message === testCase.expected.expectedError, testCase.name);
    fields += 1;
    continue;
  }
  const result = invoke();
  for (const [field, expected] of Object.entries(testCase.expected)) {
    assert.equal(result[field], expected, testCase.name + ' ' + field);
    fields += 1;
  }
}
assert.ok(cases >= 20, 'the catalog carries twenty cases');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\(["']([^"']+)["']\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 8, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
for (const id of ['inventory', 'pattern']) {
  assert.ok(html.includes('<label for="' + id + '"'), 'control is labelled: ' + id);
  assert.ok(html.includes('aria-describedby="' + id + '-hint"'), 'field explains itself: ' + id);
}
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main\b/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/@media\(max-width:720px\)/.test(html), 'the layout collapses on narrow screens');
assert.ok(/overflow-x:auto/.test(html), 'wide tables scroll instead of overflowing');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import|<link[^>]+href="(?!\/assets\/style\.css)/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(!/\son[a-z]+="/i.test(html), 'no inline event handlers');

// The shipped example must resolve cleanly, without a warning.
const shipped = A.resolve(A.DEFAULTS.inventory, A.DEFAULTS.pattern);
assert.equal(shipped.runOrder, 'webbing', 'the page example resolves to one host');
assert.equal(shipped.warnings.length, 0, 'the shipped example raises no warning: ' + shipped.warnings.join(' | '));

console.log('ansible inventory patterns: ' + replayed + ' CLI oracle cases replayed, ' + fields
  + ' catalog fields across ' + cases + ' cases; page contract passes');
