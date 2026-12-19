/* Regression checks for the Kubernetes RBAC Rule Evaluator: the rule grammar,
   the match over apiGroups, resources, subresources, verbs and resourceNames,
   the URL rules with their suffix glob, the binding scope, every catalog case
   and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'kubernetes-rbac-rule-evaluator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* kubernetes-rbac-core:start */';
const endMarker = '/* kubernetes-rbac-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = KubernetesRbacCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Kubernetes RBAC Rule Evaluator');
assert.equal(record.category, 'Security');
assert.equal(record.subcategory, 'Analysis & validation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
for (const tag of ['security', 'kubernetes', 'k8s', 'rbac', 'authorization', 'access-control', 'kubectl', 'analysis-validation']) {
  assert.ok(record.tags.includes(tag), `tag ${tag}`);
}
assert.ok(record.aliases.length >= 6, 'aliases cover the search spellings');
assert.ok(record.method.length > 1200, 'method records the rules and the limits');
assert.equal(record.sources.length, 1, 'one Kubernetes documentation source');
assert.match(record.sources[0].url, /^https:\/\/kubernetes\.io\/docs\/reference\/access-authn-authz\/rbac\/$/);
assert.ok(record.sources[0].title.includes('resourceNames'), 'the source title names the part used');

assert.equal(catalog.tools.length, 3087, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2825, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Security').length, 80, 'Security count');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');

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
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');

// ---- Every published catalog case replays through the shipped core.
const kinds = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of record.testCases) {
  kinds[testCase.kind] = (kinds[testCase.kind] || 0) + 1;
  const expected = testCase.expected;
  const result = C.evaluate(testCase.input);
  const label = testCase.name;
  assert.equal(result.ok, expected.ok, `${label}: ok`);
  if (!result.ok) {
    assert.equal(result.errors.map((error) => error.code).sort().join(','), expected.codes, `${label}: error codes`);
    continue;
  }
  assert.equal(result.verdict, expected.verdict, `${label}: verdict`);
  assert.equal(result.allowed, expected.allowed, `${label}: allowed`);
  assert.equal(result.matchedRule, expected.matchedRule, `${label}: deciding rule`);
  assert.equal(result.reason, expected.reason, `${label}: reason`);
  assert.equal(result.notes.map((note) => note.code).sort().join(','), expected.notes, `${label}: note codes`);
}
assert.deepEqual(kinds, { golden: 24, boundary: 8, validation: 19 }, 'case mix');
assert.equal(record.testCases.length, 51, 'every authored case ships');

// ---- The rules the sample role does not exercise, read from the RBAC page.
const PODS = JSON.stringify([{ apiGroups: [''], resources: ['pods'], verbs: ['get', 'list', 'watch'] }]);
const base = { binding: 'rolebinding', kind: 'resource', verb: 'get', apiGroup: '', resource: 'pods', name: '', scope: 'namespaced', url: '' };
const run = (overrides) => C.evaluate(Object.assign({}, base, { rules: PODS }, overrides));

assert.equal(C.evaluate(C.DEFAULT_REQUEST ? Object.assign({ rules: C.DEFAULT_RULES }, C.DEFAULT_REQUEST) : {}).allowed, true,
  'the shipped default evaluates to allowed');
assert.equal(run({ verb: 'patch' }).reason, 'no-match', 'a verb the rule lacks is refused');
assert.equal(run({ verb: 'list' }).matchedRule, 1, 'list is one of the granted verbs');
assert.equal(run({ apiGroup: 'apps', resource: 'deployments' }).rules[0].reason, 'api-group',
  'a core rule does not cover the apps group');
assert.equal(run({ resource: 'pods/status' }).rules[0].reason, 'resource',
  'a rule for pods does not cover its status subresource');
assert.equal(run({ resource: 'pods/status' }).rules[0].why.includes('"pods/status"'), true,
  'the refusal names the requested pair');
assert.equal(run({ verb: 'watch' }).allowed, true, 'watch is granted by the read rule');

const wild = JSON.stringify([{ apiGroups: ['*'], resources: ['*'], verbs: ['*'] }]);
const wildOut = C.evaluate(Object.assign({}, base, { rules: wild, apiGroup: 'example.com', resource: 'widgets', verb: 'use' }));
assert.equal(wildOut.allowed, true, 'a wildcard rule grants a custom verb on a custom resource');
assert.equal(wildOut.notes.map((note) => note.code).join(','), 'wildcard', 'a wildcard grant is called out');
assert.equal(wildOut.rules[0].label, '* · */*', 'the rule is described as written');

const named = JSON.stringify([{ apiGroups: [''], resources: ['secrets'], resourceNames: ['app-key'], verbs: ['get', 'list', 'deletecollection'] }]);
assert.equal(C.evaluate(Object.assign({}, base, { rules: named, resource: 'secrets', name: 'app-key' })).allowed, true,
  'the named object is granted');
assert.equal(C.evaluate(Object.assign({}, base, { rules: named, resource: 'secrets', name: 'app-key' })).notes[0].code, 'resource-names',
  'the name limit is noted');
assert.equal(C.evaluate(Object.assign({}, base, { rules: named, resource: 'secrets' })).rules[0].reason, 'names-need-name',
  'a nameless request cannot match a named rule');
assert.equal(C.evaluate(Object.assign({}, base, { rules: named, resource: 'secrets', verb: 'list' })).rules[0].reason, 'names-selector',
  'a list needs the field selector that the name field stands for');
assert.equal(C.evaluate(Object.assign({}, base, { rules: named, resource: 'secrets', verb: 'deletecollection' })).rules[0].reason,
  'names-deletecollection', 'deletecollection is never restricted by name');

const urls = JSON.stringify([{ nonResourceURLs: ['/healthz', '/metrics/*'], verbs: ['get'] }]);
const urlAllowed = C.evaluate(Object.assign({}, base, { rules: urls, kind: 'nonresource', binding: 'clusterrolebinding', url: '/metrics/cpu' }));
assert.equal(urlAllowed.allowed, true, 'a suffix glob covers the subpath');
assert.equal(urlAllowed.request.kind, 'nonresource', 'the request kind is echoed');
assert.equal(C.evaluate(Object.assign({}, base, { rules: urls, kind: 'nonresource', binding: 'clusterrolebinding', url: '/metrics' })).allowed,
  false, 'the glob prefix alone is not the bare path');
assert.equal(C.evaluate(Object.assign({}, base, { rules: urls, kind: 'nonresource', binding: 'clusterrolebinding', url: '/metrics' }))
  .rules[0].reason, 'url', 'an uncovered URL is refused as a URL');
assert.equal(C.evaluate(Object.assign({}, base, { rules: urls, kind: 'nonresource', url: '/healthz' })).reason, 'binding-scope',
  'a RoleBinding grants no URL');
assert.equal(C.evaluate(Object.assign({}, base, { rules: urls, kind: 'nonresource', url: '/healthz' })).notes.map((note) => note.code).join(','),
  'url-rule-in-rolebinding', 'an inert URL rule under a RoleBinding is called out');
assert.equal(C.evaluate(Object.assign({}, base, { rules: PODS })).notes.length, 0, 'a plain grant carries no note');

const scopeOut = C.evaluate(Object.assign({}, base, { rules: PODS, scope: 'cluster' }));
assert.equal(scopeOut.reason, 'binding-scope', 'a cluster-scoped request needs a ClusterRoleBinding');
assert.equal(scopeOut.rules[0].reason, 'scope', 'every rule is reported as out of reach');
assert.equal(C.evaluate(Object.assign({}, base, { rules: PODS, scope: 'cluster', binding: 'clusterrolebinding' })).allowed, true,
  'the same rule works through a ClusterRoleBinding');

const emptyOut = C.evaluate(Object.assign({}, base, { rules: '[]' }));
assert.equal(emptyOut.ok, true, 'an empty role is valid input');
assert.equal(emptyOut.verdict, 'denied', 'an empty role grants nothing');
assert.equal(emptyOut.reason, 'empty-role', 'the empty role is named');
assert.equal(emptyOut.rules.length, 0, 'no rule rows for an empty role');

const aggregated = C.evaluate(Object.assign({}, base, {
  rules: JSON.stringify({ kind: 'ClusterRole', aggregationRule: { clusterRoleSelectors: [] }, rules: [{ apiGroups: [''], resources: ['pods'], verbs: ['get'] }] })
}));
assert.equal(aggregated.allowed, true, 'an aggregated role evaluates the rules it carries');
assert.equal(aggregated.notes[0].code, 'aggregated', 'aggregation is called out');

assert.equal(C.evaluate(Object.assign({}, base, { rules: '[]', verb: '' })).errors[0].code, 'missing-verb', 'a missing verb is refused');
assert.equal(C.evaluate(Object.assign({}, base, { rules: '[]', resource: 'pods/log/extra' })).errors[0].code, 'bad-resource',
  'a resource with two slashes is refused');
assert.equal(C.evaluate(Object.assign({}, base, { rules: '[{"verbs":[]}]' })).errors[0].code, 'bad-verbs', 'an empty verbs array is refused');
const unknown = C.evaluate(Object.assign({}, base, { rules: '[{"apiGroups":[""],"resources":["pods"],"resourceName":["x"],"verbs":["get"]}]' }));
assert.equal(unknown.errors[0].code, 'unknown-field', 'a misspelled field is refused');
assert.ok(unknown.errors[0].message.includes('resourceName'), 'the refusal names the offending field');
assert.equal(C.evaluate(Object.assign({}, base, { rules: '[{"apiGroups":[""],"resources":["*/scale"],"verbs":["get"]}]' })).errors[0].code,
  'wildcard-subresource', 'a wildcard subresource entry is refused rather than guessed');

// ---- Page contract.
assert.match(html, /<title>Kubernetes RBAC Rule Evaluator &mdash; Virtual Tools<\/title>/);
assert.match(html, /<h1>Kubernetes RBAC Rule Evaluator<\/h1>/);
assert.match(html, /<textarea id="rules"[^>]*aria-describedby="rules-hint"/);
assert.match(html, /<button id="evaluate" class="primary" type="submit">Evaluate<\/button>/);
assert.match(html, /<button id="example" class="ghost" type="button">Load example<\/button>/);
assert.match(html, /<button id="reset" class="ghost" type="button">Reset<\/button>/);
assert.match(html, /<p id="status" class="status" role="status" aria-live="polite">/);
assert.match(html, /<label for="rules">Rules as JSON<\/label>/);
assert.match(html, /<p class="hint" id="rules-hint">/);
assert.match(html, /<select id="binding">/);
assert.match(html, /<select id="kind">/);
assert.match(html, /<div class="field url-only" hidden>/);
assert.match(html, /<script src="\/assets\/app.js"><\/script>/);
assert.ok(!/https?:\/\//.test(html), 'the page loads nothing from another origin');
assert.ok(!/\son[a-z]+=/.test(html), 'no inline event handler attributes');
assert.ok(/input,select\{min-height:44px\}/.test(html), 'every control keeps a 44 px touch target');
assert.ok(/\[hidden\]\{display:none!important\}/.test(html), 'a hidden field stays hidden');
const method = html.match(/<p class="note" id="method">([\s\S]*?)<\/p>/);
assert.ok(method && method[1].length > 900, 'the method note explains the model and its limits');
assert.ok(method[1].includes('resourceNames'), 'the method note states the name limit');
assert.ok(method[1].includes('kubectl auth can-i'), 'the method note states what the page does not replace');

console.log(`kubernetes-rbac-rule-evaluator: ${record.testCases.length} catalog cases and the page contract pass`);
