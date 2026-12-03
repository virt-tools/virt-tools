/* Kubernetes label selectors: the documented operator truth table as an
   independent oracle, the parser's own cases, the catalog replay and the
   page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'kubernetes-label-selector-matcher';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* label-selector-core:start */';
const endMarker = '/* label-selector-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const K = vm.runInThisContext('(function(){\n' + core + '\nreturn KubernetesLabelSelectorCore;\n})()',
  { filename: 'label-selector-core.js' });
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

// ---- Parsing: the documented forms, whitespace tolerance and normalisation.
const req = (key, operator, values) => ({ key, operator, values });
assert.deepEqual(K.parseSelector('app in (web, api),tier!=frontend,partition,!debug').requirements, [
  req('app', 'in', ['web', 'api']),
  req('tier', 'notEquals', ['frontend']),
  req('partition', 'exists', []),
  req('debug', 'doesNotExist', []),
]);
assert.deepEqual(K.parseSelector('example.com/team==platform').requirements,
  [req('example.com/team', 'equals', ['platform'])]);
assert.deepEqual(K.parseSelector(' env = prod ').requirements, [req('env', 'equals', ['prod'])]);
assert.deepEqual(K.parseSelector('env=').requirements, [req('env', 'equals', [''])]);
assert.deepEqual(K.parseSelector('release notin (canary, beta)').requirements,
  [req('release', 'notIn', ['canary', 'beta'])]);
assert.equal(K.parseSelector('   ').empty, true);
assert.equal(K.parseSelector('   ').requirements.length, 0);
assert.equal(K.parseSelector('app=web').empty, false);
const parsed = K.parseSelector('app in (web, api),tier!=frontend,partition,!debug').requirements;
assert.deepEqual(parsed.map(K.requirementText),
  ['app in (web, api)', 'tier!=frontend', 'partition', '!debug']);
assert.equal(K.requirementText(req('env', 'equals', [''])), 'env=');
assert.ok(K.parseSelector('a=b,a=b').warnings.length === 1, 'a repeated requirement is reported');

// ---- The oracle is the truth table straight from the labels documentation:
// =/== need the key with that value, != also matches an absent key, in needs
// the key with one of the values, notin also matches an absent key, a bare key
// needs presence and !key needs absence.
function oracle(requirement, labels) {
  const present = Object.prototype.hasOwnProperty.call(labels, requirement.key);
  const value = present ? labels[requirement.key] : null;
  const values = requirement.values;
  switch (requirement.operator) {
    case 'equals': return present && value === values[0];
    case 'notEquals': return !present || value !== values[0];
    case 'in': return present && values.indexOf(value) >= 0;
    case 'notIn': return !present || values.indexOf(value) < 0;
    case 'exists': return present;
    case 'doesNotExist': return !present;
    default: throw new Error('unexpected operator ' + requirement.operator);
  }
}

const FORMS = [
  ['app=web', req('app', 'equals', ['web'])],
  ['tier!=frontend', req('tier', 'notEquals', ['frontend'])],
  ['env=', req('env', 'equals', [''])],
  ['env in (prod, qa)', req('env', 'in', ['prod', 'qa'])],
  ['tier notin (frontend, backend)', req('tier', 'notIn', ['frontend', 'backend'])],
  ['partition', req('partition', 'exists', [])],
  ['!partition', req('partition', 'doesNotExist', [])],
  ['example.com/team=platform', req('example.com/team', 'equals', ['platform'])],
];

function makeRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

const random = makeRandom(20261202);
const KEYS = ['app', 'tier', 'env', 'partition', 'example.com/team', 'release'];
const VALUES = ['', 'web', 'api', 'frontend', 'backend', 'prod', 'qa', 'cache', 'platform'];
let checks = 0;
for (let round = 0; round < 400; round += 1) {
  const labels = {};
  for (const key of KEYS) {
    if (random() < 0.6) labels[key] = VALUES[Math.floor(random() * VALUES.length)];
  }
  for (const [, requirement] of FORMS) {
    assert.equal(K.matches(requirement, labels), oracle(requirement, labels),
      'requirement ' + K.requirementText(requirement) + ' against ' + JSON.stringify(labels));
    checks += 1;
  }
}

// ---- End to end: random one-to-three requirement selectors must agree with
// the oracle's AND over the same parsed requirements.
let composed = 0;
for (let round = 0; round < 120; round += 1) {
  const count = 1 + Math.floor(random() * 3);
  const picked = [];
  while (picked.length < count) {
    const index = Math.floor(random() * FORMS.length);
    if (picked.indexOf(index) < 0) picked.push(index);
  }
  const selectorText = picked.map((index) => FORMS[index][0]).join(',');
  const requirements = picked.map((index) => FORMS[index][1]);
  const lines = [];
  for (let index = 0; index < 5; index += 1) {
    const labels = {};
    for (const key of KEYS) {
      if (random() < 0.55) labels[key] = VALUES[Math.floor(random() * VALUES.length)];
    }
    lines.push('c' + index + ': ' + Object.keys(labels).map((key) => key + '=' + labels[key]).join(','));
    lines[lines.length - 1] = lines[lines.length - 1].replace(/: $/, ':');
    const expected = requirements.every((requirement) => oracle(requirement, labels));
    const parsedResult = K.evaluate(selectorText, lines[lines.length - 1]);
    const candidate = parsedResult.candidates[parsedResult.candidates.length - 1];
    assert.equal(candidate.matches, expected, 'composed selector ' + selectorText);
    assert.equal(candidate.failures.length,
      requirements.filter((requirement) => !oracle(requirement, labels)).length,
      'failure count for ' + selectorText);
    composed += 1;
  }
}

// ---- The failure explanation names the value that rejected the candidate.
const rejected = K.evaluate('tier in (fe, be)', 'a: tier=backend').candidates[0];
assert.equal(rejected.matches, false);
assert.ok(rejected.failures[0].reason.indexOf('backend') > -1, 'the failing value is named');
assert.deepEqual(rejected.failures[0].requirement, req('tier', 'in', ['fe', 'be']));
const absentKey = K.evaluate('tier=fe', 'a: app=web').candidates[0];
assert.ok(/absent/.test(absentKey.failures[0].reason), 'an absent key is explained');

// ---- Catalog record, counts and uniqueness.
assert.equal(record.category, 'Developer');
assert.equal(record.subcategory, 'Analysis & validation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.sources.length, 2);
for (const source of record.sources) {
  assert.ok(/^https:\/\/kubernetes\.io\//.test(source.url), 'source is on kubernetes.io');
  assert.ok(source.title.indexOf('Kubernetes') > -1, 'source title names Kubernetes');
}
assert.ok(record.method.length > 900, 'the method explains the grammar and limits');
assert.ok(/no OR operator/.test(record.method), 'the method rules out OR');
assert.ok(/absent/.test(record.method), 'the method states the absent-key rule');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
for (const alias of ['Kubernetes Label Selector Matcher', 'Label Selector Matcher', 'Kubernetes Selector Evaluator']) {
  assert.ok(record.aliases.includes(alias), 'alias present: ' + alias);
}
assert.equal(catalog.tools.length, 2684, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2423, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Developer').length, 64, 'Developer count');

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
let replayed = 0;
let cases = 0;
for (const testCase of record.testCases) {
  cases += 1;
  const run = () => K.evaluate(testCase.input.selector, testCase.input.candidates);
  if (testCase.kind === 'validation') {
    assert.throws(run, (error) => error.message === testCase.expectedError, testCase.name);
    replayed += 1;
    continue;
  }
  const result = run();
  for (const [field, expected] of Object.entries(testCase.expected)) {
    assert.equal(result[field], expected, testCase.name + ' ' + field);
    replayed += 1;
  }
}
assert.ok(cases >= 20, 'the catalog carries twenty cases');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\(["']([^"']+)["']\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 8, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
for (const id of ['selector', 'candidates']) {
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

console.log('kubernetes label selectors: ' + checks + ' operator comparisons over 400 label sets, '
  + composed + ' composed selector evaluations, ' + replayed + ' catalog fields across ' + cases
  + ' cases replayed; page contract passes');
