/* Go module version selection: semantic-version ordering, the MVS fixpoint over
   a pasted go mod graph, superseded and pruned edges, validation, the published
   worked example, catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'go-module-version-selector';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* go-mvs-core:start */';
const endMarker = '/* go-mvs-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|fetch\s*\(/.test(core), 'the core stays free of DOM and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = GoMvsCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (main, graph) => plain(C.calculate({ main, graph }));
const failure = (main, graph) => {
  try { C.calculate({ main, graph }); } catch (error) { return error.message; }
  return null;
};
const fieldOf = (main, graph) => {
  try { C.calculate({ main, graph }); } catch (error) { return error.field; }
  return null;
};
const lines = (...rows) => rows.join('\n');

// ---- Exported contract.
assert.deepEqual(plain(C.LIMITS), { lines: 2000, modules: 500, shown: 60 });
assert.equal(C.GO_DIRECTIVE, 'go');
assert.equal(C.isPath('example.com/a/v2'), true);
assert.equal(C.isPath('example.com'), true);
assert.equal(C.isPath('example.com//a'), false);
assert.equal(C.isPath('/a'), false);
assert.equal(C.isPath('example.com/a b'), false);
assert.equal(C.isPath('example.com/app@v1.0.0'), false);
assert.deepEqual(plain(C.parseVersion('v1.2')), { major: 1, minor: 2, patch: 0, pre: null });
assert.deepEqual(plain(C.parseVersion('v2.0.0+incompatible')), { major: 2, minor: 0, patch: 0, pre: null });
assert.deepEqual(plain(C.parseVersion('v0.0.0-20240101000000-abcdef123456')),
  { major: 0, minor: 0, patch: 0, pre: ['20240101000000-abcdef123456'] });
assert.equal(C.parseVersion('1.2.3'), null, 'the v prefix is required');
assert.equal(C.parseVersion('v1.2.3-'), null, 'an empty pre-release is invalid');
assert.equal(C.parseVersion('v1.2.3-a..b'), null, 'an empty identifier is invalid');
assert.deepEqual(plain(C.parseVersion('v1.2.3+20240101')), { major: 1, minor: 2, patch: 3, pre: null },
  'build metadata is dropped from the comparison key');
assert.deepEqual(plain(C.parseVersion('v1.2.3-rc.1+build.5')).pre, ['rc', '1'], 'pre-release and build metadata are split');

// ---- Semantic-version precedence, the chain the specification lists.
const chain = ['v1.0.0-alpha', 'v1.0.0-alpha.1', 'v1.0.0-alpha.beta', 'v1.0.0-beta',
  'v1.0.0-beta.2', 'v1.0.0-beta.11', 'v1.0.0-rc.1', 'v1.0.0'];
for (let i = 1; i < chain.length; i += 1) {
  assert.equal(C.compareVersions(chain[i - 1], chain[i]), -1, chain[i - 1] + ' < ' + chain[i]);
  assert.equal(C.compareVersions(chain[i], chain[i - 1]), 1, chain[i] + ' > ' + chain[i - 1]);
}
assert.equal(C.compareVersions('v1.0.0', 'v1.0.0'), 0);
assert.equal(C.compareVersions('v1.2', 'v1.2.0'), 0, 'a missing patch reads as zero');
assert.equal(C.compareVersions('v2.0.0', 'v2.0.0+incompatible'), 0, 'build metadata is ignored');
assert.equal(C.compareVersions('v1.10.0', 'v1.9.0'), 1, 'minor versions compare as numbers');
assert.equal(C.compareVersions('v0.0.0-20240101000000-abcdef123456', 'v0.0.0-20231201000000-abcdef123456'), 1);
assert.equal(C.compareVersions('nonsense', 'v1.0.0'), null);

// ---- The published worked example: A 1.2, B 1.2, C 1.4, D 1.2.
const worked = run('example.com/app', lines(
  'example.com/app example.com/a@v1.2.0',
  'example.com/app example.com/b@v1.2.0',
  'example.com/a@v1.2.0 example.com/c@v1.3.0',
  'example.com/b@v1.2.0 example.com/c@v1.4.0',
  'example.com/c@v1.3.0 example.com/d@v1.2.0',
  'example.com/c@v1.4.0 example.com/d@v1.2.0'
));
assert.equal(worked.big, '5 modules');
assert.deepEqual(worked.modules, [
  ['example.com/a', 'v1.2.0'],
  ['example.com/b', 'v1.2.0'],
  ['example.com/c', 'v1.4.0'],
  ['example.com/d', 'v1.2.0']
]);
assert.equal(worked.edgeCount, 6);
assert.equal(worked.upgrades, 1, 'C 1.3 is raised to C 1.4');
assert.equal(worked.superseded, 1, 'C 1.3 stays in the graph as a superseded version');
assert.equal(worked.warning, null);

// ---- The default graph on the page.
const sample = run('example.com/app', lines(
  'example.com/app example.com/lib@v1.2.0',
  'example.com/app example.com/tool@v1.0.0',
  'example.com/app go@1.21',
  'example.com/lib@v1.2.0 example.com/util@v1.0.0',
  'example.com/tool@v1.0.0 example.com/util@v1.1.0'
));
assert.equal(sample.big, '4 modules');
assert.equal(sample.sub, '4 requirement edges, 1 version raised by minimal version selection, 1 superseded version also in the graph');
assert.deepEqual(sample.rows, [
  ['example.com/app', 'main'],
  ['example.com/lib', 'v1.2.0'],
  ['example.com/tool', 'v1.0.0'],
  ['example.com/util', 'v1.1.0']
]);
assert.equal(sample.edgeCount, 4, 'the go directive is not an edge');
assert.equal(sample.upgrades, 1);
assert.equal(sample.superseded, 1, 'util@v1.0.0 lost to v1.1.0');
assert.equal(sample.warning, null);

// ---- Ordering decides the build list, not the order of the lines.
const reordered = run('example.com/app', lines(
  'example.com/tool@v1.0.0 example.com/util@v1.1.0',
  'example.com/lib@v1.2.0 example.com/util@v1.0.0',
  'example.com/app example.com/tool@v1.0.0',
  'example.com/app example.com/lib@v1.2.0'
));
assert.deepEqual(reordered.modules, sample.modules, 'line order does not change the build list');
const duplicated = run('example.com/app', lines(
  'example.com/app example.com/lib@v1.2.0',
  'example.com/app example.com/lib@v1.2.0',
  'example.com/lib@v1.2.0 example.com/util@v1.0.0'
));
assert.equal(duplicated.edgeCount, 2, 'a repeated line is one edge');

// A release candidate yields to the release, a later pseudo-version wins, and
// v1.2 and v1.2.0 are the same requirement.
assert.deepEqual(run('example.com/app', lines(
  'example.com/app example.com/x@v1.0.0-rc.1',
  'example.com/app example.com/y@v0.1.0',
  'example.com/y@v0.1.0 example.com/x@v1.0.0'
)).modules, [['example.com/x', 'v1.0.0'], ['example.com/y', 'v0.1.0']]);
const spelling = run('example.com/app', lines(
  'example.com/app example.com/x@v1.2',
  'example.com/app example.com/y@v1.0.0',
  'example.com/y@v1.0.0 example.com/x@v1.2.0'
));
assert.deepEqual(spelling.modules, [['example.com/x', 'v1.2'], ['example.com/y', 'v1.0.0']]);
assert.equal(spelling.upgrades, 0, 'equal versions do not raise anything');

// ---- A superseded version's requirement still counts, as it does in Go's graph.
const supersededEdge = run('example.com/app', lines(
  'example.com/app example.com/x@v1.0.0',
  'example.com/app example.com/x@v2.0.0+incompatible',
  'example.com/x@v1.0.0 example.com/z@v1.9.9',
  'example.com/x@v2.0.0+incompatible example.com/z@v1.0.0'
));
assert.deepEqual(supersededEdge.modules, [['example.com/x', 'v2.0.0+incompatible'], ['example.com/z', 'v1.9.9']],
  'the requirement of the superseded x@v1.0.0 is part of the graph');
assert.equal(supersededEdge.superseded, 2, 'x@v1.0.0 and z@v1.0.0 both lost');
assert.equal(supersededEdge.upgrades, 2);

// ---- A requirement from a version nothing requires is not in the graph.
const stranded = run('example.com/app', lines(
  'example.com/app example.com/x@v1.0.0',
  'example.com/orphan@v1.0.0 example.com/z@v9.9.9'
));
assert.deepEqual(stranded.modules, [['example.com/x', 'v1.0.0']], 'an unreachable line adds no module');
assert.equal(stranded.upgrades, 0);

// ---- A major-version suffix that disagrees with the version is flagged.
const major = run('example.com/app', 'example.com/app example.com/foo/v2@v1.4.0');
assert.match(major.warning, /^example\.com\/foo\/v2 is selected at v1\.4\.0, but a path ending in \/v2 must be released as v2 or later/);
assert.equal(run('example.com/app', 'example.com/app example.com/foo/v2@v2.3.0').warning, null);
assert.equal(run('example.com/app', 'example.com/app example.com/foo/v1@v1.3.0').warning, null,
  'a /v1 path carries no suffix rule');

// ---- Limits: the line count, the module count and the row cap.
const manyLines = Array.from({ length: 2001 }, () => 'example.com/app example.com/m@v1.0.0').join('\n');
assert.equal(failure('example.com/app', manyLines), 'The pasted graph has 2001 lines; keep it under 2,000.');
assert.equal(fieldOf('example.com/app', manyLines), 'graph');
const manyModules = ['example.com/app'].concat(Array.from({ length: 501 }, (unused, i) => 'example.com/m' + i + '@v1.0.0'));
const wideGraph = manyModules.slice(1).map((m) => 'example.com/app ' + m).join('\n');
assert.equal(failure('example.com/app', wideGraph), 'The graph selects 502 modules; keep it under 500.');
const capGraph = Array.from({ length: 61 }, (unused, i) => 'example.com/app example.com/m' + i + '@v1.0.0').join('\n');
const capped = run('example.com/app', capGraph);
assert.equal(capped.moduleCount, 62);
assert.equal(capped.rows.length, 61, 'the main module plus 60');
assert.match(capped.sub, /; showing the first 60 of 61$/);

// ---- Validation messages name the field and, for a line, its number.
assert.equal(failure('', 'example.com/app example.com/a@v1.0.0'), 'Enter the main module path.');
assert.equal(failure('example.com/app@v1.0.0', 'example.com/app example.com/a@v1.0.0'),
  'The main module path is not a module path: use letters, digits, dots, dashes and slashes.');
assert.equal(failure('example.com/a b', 'example.com/app example.com/a@v1.0.0'),
  'The main module path is not a module path: use letters, digits, dots, dashes and slashes.');
assert.equal(failure('example.com/app', '   '), 'Paste the output of go mod graph.');
assert.equal(failure('example.com/app', 'example.com/app'), 'Line 1 needs a module and one of its requirements.');
assert.equal(failure('example.com/app', 'example.com/app example.com/a@v1.0.0 extra'),
  'Line 1 has more than two fields.');
assert.equal(failure('example.com/app', 'example.com/app example.com/a'),
  'Line 1 must name the requirement as path@version.');
assert.equal(failure('example.com/app', 'example.com/app example.com/a@1.0.0'),
  'Line 1 has a version that is not a semantic version: 1.0.0.');
assert.equal(failure('example.com/app', 'example.com/app example.com/a@v1.0.0-\n'),
  'Line 1 has a version that is not a semantic version: v1.0.0-.');
assert.equal(failure('example.com/app', 'example.com/app example.com/a@v1.0.0\nother.example/b example.com/c@v1.0.0'),
  'Line 2 must name the module as path@version; only the main module goes without one.');
assert.equal(failure('example.com/app', 'example.com/app example.com/a@v1.0.0\n/bad@v1.0.0 example.com/c@v1.0.0'),
  'Line 2 has a module path that is not valid: /bad.');
assert.equal(failure('example.com/app', 'example.com/app /a@v1.0.0'),
  'Line 1 has a requirement path that is not valid: /a.');
assert.equal(failure('example.com/app', 'example.com/other@v1.0.0 example.com/a@v1.0.0'),
  'No requirement line starts from example.com/app: check the main module path, or paste the full graph.');
assert.equal(fieldOf('example.com/other', 'example.com/other@v1.0.0 example.com/a@v1.0.0'), 'main');

// ---- Seeded trials against an independent selection model.
const VERSION_POOL = ['v0.1.0', 'v1.0.0', 'v1.2.0', 'v1.10.0', 'v2.0.0+incompatible', 'v1.0.0-rc.1'];
const tuple = (text) => {
  const match = /^v(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(text);
  if (!match) return null;
  const pre = match[4] ? match[4].split('.').map((id) => (/^\d+$/.test(id) ? [0, Number(id), ''] : [1, 0, id])) : [];
  return [Number(match[1]), Number(match[2] || 0), Number(match[3] || 0), pre];
};
const tupleCompare = (a, b) => {
  for (let i = 0; i < 3; i += 1) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  const left = a[3];
  const right = b[3];
  if (!left.length && !right.length) return 0;
  if (!left.length) return 1;
  if (!right.length) return -1;
  for (let i = 0; i < Math.min(left.length, right.length); i += 1) {
    const x = left[i];
    const y = right[i];
    if (x[0] !== y[0]) return x[0] < y[0] ? -1 : 1;
    if (x[0] === 0) { if (x[1] !== y[1]) return x[1] < y[1] ? -1 : 1; continue; }
    if (x[2] !== y[2]) return x[2] < y[2] ? -1 : 1;
  }
  if (left.length !== right.length) return left.length < right.length ? -1 : 1;
  return 0;
};
// Two passes: close the graph over requirement edges alone (no selection), then
// take the highest requirement each reachable node makes for every module path.
const closure = (main, edges) => {
  const nodes = new Set([main]);
  const queue = [main];
  while (queue.length) {
    const node = queue.shift();
    for (const requirement of edges.get(node) || []) {
      const key = requirement.path + '@' + requirement.version;
      if (!nodes.has(key)) {
        nodes.add(key);
        queue.push(key);
      }
    }
  }
  return nodes;
};
const oracle = (main, edges) => {
  const nodes = closure(main, edges);
  const selected = new Map([[main, null]]);
  for (const node of nodes) {
    for (const requirement of edges.get(node) || []) {
      const current = selected.get(requirement.path);
      if (current === undefined || tupleCompare(tuple(requirement.version), tuple(current)) > 0) {
        selected.set(requirement.path, requirement.version);
      }
    }
  }
  return selected;
};
let state = 202612172044;
const seeded = () => {
  state = (state * 1664525 + 1013904223) % 4294967296;
  return state / 4294967296;
};
const pick = (list) => list[Math.floor(seeded() * list.length)];
for (let trial = 0; trial < 300; trial += 1) {
  const names = ['example.com/a', 'example.com/b', 'example.com/c', 'example.com/d', 'example.com/e'];
  const edges = new Map();
  const rows = [];
  const edgeCount = 1 + Math.floor(seeded() * 10);
  for (let i = 0; i < edgeCount; i += 1) {
    const from = pick(names);
    const fromVersion = pick(VERSION_POOL);
    const to = pick(names);
    const line = from + '@' + fromVersion + ' ' + to + '@' + pick(VERSION_POOL);
    rows.push(line);
    if (!edges.has(from + '@' + fromVersion)) edges.set(from + '@' + fromVersion, []);
    edges.get(from + '@' + fromVersion).push({ path: to, version: line.split(' ')[1].split('@')[1] });
  }
  const rootLines = 1 + Math.floor(seeded() * 3);
  for (let i = 0; i < rootLines; i += 1) {
    const to = pick(names);
    const line = 'example.com/app ' + to + '@' + pick(VERSION_POOL);
    rows.push(line);
    if (!edges.has('example.com/app')) edges.set('example.com/app', []);
    edges.get('example.com/app').push({ path: to, version: line.split(' ')[1].split('@')[1] });
  }
  const graph = rows.join('\n');
  const result = run('example.com/app', graph);
  const want = oracle('example.com/app', edges);
  assert.equal(result.moduleCount, want.size, 'module count on trial ' + trial);
  const got = new Map(result.modules);
  for (const [modulePath, version] of want) {
    if (modulePath === 'example.com/app') continue;
    assert.ok(got.has(modulePath), 'missing module ' + modulePath + ' on trial ' + trial);
    assert.equal(tupleCompare(tuple(got.get(modulePath)), tuple(version)), 0,
      modulePath + ' on trial ' + trial + ': ' + got.get(modulePath) + ' vs ' + version);
  }
  // Maximality: nothing a selected version requires is above the build list.
  for (const [modulePath, version] of want) {
    for (const requirement of edges.get(modulePath + '@' + version) || []) {
      const chosen = got.get(requirement.path);
      assert.ok(tupleCompare(tuple(chosen), tuple(requirement.version)) >= 0,
        'build list below a requirement on trial ' + trial);
    }
  }
}

// ---- Catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(record.category, 'Developer');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.sources.length, 3);
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url)));
assert.ok(record.sources.some((source) => /Minimal version selection/.test(source.title)), 'MVS is cited');
assert.ok(record.sources.some((source) => /go mod graph/.test(source.title)), 'the graph format is cited');
assert.ok(record.sources.some((source) => /semver/.test(source.title)), 'version ordering is cited');
assert.equal(record.testCases.length, 18);
assert.equal(record.testCases.filter((test) => test.kind === 'golden').length, 6);
assert.equal(record.testCases.filter((test) => test.kind === 'boundary').length, 4);
assert.equal(record.testCases.filter((test) => test.kind === 'validation').length, 8);
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are unique');
for (const tag of record.tags) assert.equal(tag, tag.toLowerCase(), 'tags are lowercase');
for (const tag of ['developer', 'go-modules', 'minimal-version-selection', 'build-list', 'semantic-version']) {
  assert.ok(record.tags.includes(tag), 'tag present: ' + tag);
}
assert.ok(!/[\u0000-\u001f]/.test(record.method), 'the method is one plain string');

// ---- Catalog-wide uniqueness and the growth pins.
const keyOwners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!keyOwners.has(folded)) keyOwners.set(folded, new Set());
    keyOwners.get(folded).add(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases)) {
  assert.deepEqual(Array.from(keyOwners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(catalog.tools.length, 3137, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2875, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Developer').length, 83, 'Developer count');

// ---- Replay every catalog case.
const KEYS = ['big', 'sub', 'warning', 'moduleCount', 'edgeCount', 'upgrades', 'superseded', 'modules'];
let replayed = 0;
for (const testCase of record.testCases) {
  if ('expectedError' in testCase.expected) {
    assert.equal(failure(testCase.input.main, testCase.input.graph), testCase.expected.expectedError, testCase.name);
    assert.equal(fieldOf(testCase.input.main, testCase.input.graph), testCase.expected.expectedField, testCase.name + ': field');
    replayed += 1;
    continue;
  }
  const result = run(testCase.input.main, testCase.input.graph);
  for (const [key, want] of Object.entries(testCase.expected)) {
    assert.ok(KEYS.includes(key), 'known expected key: ' + key);
    if (Array.isArray(want)) {
      assert.deepEqual(result[key], want, testCase.name + ': ' + key);
    } else {
      assert.equal(result[key], want, testCase.name + ': ' + key);
    }
  }
  replayed += 1;
}
assert.equal(replayed, record.testCases.length);

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 4, 'the page looks up its result panels');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
for (const id of ['in-main', 'in-graph']) assert.ok(markupIds.has(id), 'the control exists: ' + id);
for (const id of ['in-main', 'in-graph']) {
  assert.ok(new RegExp('<label for="' + id + '"').test(html), 'control has a visible label: ' + id);
}
assert.ok(/<input type="text" id="in-main"/.test(html), 'the main module is a text field');
assert.ok(/<textarea id="in-graph"/.test(html), 'the graph is a textarea');
assert.ok(/aria-describedby="help"/.test(html), 'the inputs explain their limits');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/setAttribute\("aria-invalid"/.test(html), 'invalid input is marked');
assert.ok(/<p class="warn" id="warn" hidden>/.test(html), 'the warning starts hidden');
assert.ok(/\.warn\[hidden\]\{display:none\}/.test(html), 'a hidden warning is really removed');
assert.ok(/addEventListener\("input"/.test(html) && /addEventListener\("change"/.test(html), 'edits re-render');
assert.ok(/#rows \.row\{flex-wrap:nowrap\}/.test(html), 'a long module path wraps instead of pushing its version to a new line');
assert.ok(/key\.textContent = row\[0\]/.test(html), 'labels are written as text, not markup');
assert.ok(!/innerHTML/.test(html), 'no markup is assembled from values');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/class="back"|&larr;/.test(html), 'the shell owns the back link');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('go module version selector: 300 seeded trials, 18 catalog cases and the page contract pass');
