/* Kubernetes taint and toleration checker: the documented matching rules, the
   multiple-taint filter, the page markup and the catalog record's 24 cases. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'kubernetes-taint-toleration-checker';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* kubernetes-toleration-core:start */';
const endMarker = '/* kubernetes-toleration-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { Math, Number, String, Object, JSON, RegExp, Error, Array, module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = KubernetesTolerationCore;', sandbox);
const C = sandbox.module.exports;

const failure = (payload) => {
  try { C.evaluate(payload); } catch (error) { return error.message; }
  return null;
};
const taints = (text) => ({ taints: text, tolerations: '[]' });
const pair = (taintsText, tolerationsJson) => ({ taints: taintsText, tolerations: tolerationsJson });
const tol = (over) => Object.assign({ key: 'a', operator: 'Exists', value: '', effect: 'NoSchedule', tolerationSeconds: null }, over);
const taint = (over) => Object.assign({ key: 'a', value: '', effect: 'NoSchedule' }, over);

// ---- Constants.
assert.equal(JSON.stringify(C.EFFECTS), JSON.stringify(['NoSchedule', 'PreferNoSchedule', 'NoExecute']));
assert.equal(JSON.stringify(C.OPERATORS), JSON.stringify(['Equal', 'Exists']));

// ---- The matching rule, one condition at a time.
assert.equal(C.tolerates(tol({ operator: 'Equal', value: '1' }), taint({ value: '1' })), true);
assert.equal(C.tolerates(tol({ operator: 'Equal', value: '2' }), taint({ value: '1' })), false);
assert.equal(C.tolerates(tol({ operator: 'Equal', value: '' }), taint({ value: '' })), true);
assert.equal(C.tolerates(tol({ operator: 'Equal', value: '' }), taint({ value: '1' })), false);
assert.equal(C.tolerates(tol({ operator: 'Equal', value: '1' }), taint({})), false);
assert.equal(C.tolerates(tol({ operator: 'Exists' }), taint({ value: 'anything' })), true);
assert.equal(C.tolerates(tol({ key: 'b' }), taint({})), false);
assert.equal(C.tolerates(tol({ effect: 'NoExecute' }), taint({ effect: 'NoSchedule' })), false);
assert.equal(C.tolerates(tol({ effect: '' }), taint({ effect: 'NoExecute' })), true);
assert.equal(C.tolerates(tol({ key: '', effect: 'NoSchedule' }), taint({ key: 'b', effect: 'NoSchedule' })), true);
assert.equal(C.tolerates(tol({ key: '', effect: 'NoSchedule' }), taint({ key: 'b', effect: 'NoExecute' })), false);
assert.equal(C.tolerates(tol({ key: '', effect: '' }), taint({ key: 'b', value: '2', effect: 'NoExecute' })), true);

// ---- Taint parsing.
assert.deepEqual(JSON.parse(JSON.stringify(C.parseTaints('a=1:NoSchedule'))), [{ key: 'a', value: '1', effect: 'NoSchedule' }]);
assert.deepEqual(JSON.parse(JSON.stringify(C.parseTaints('a:PreferNoSchedule'))), [{ key: 'a', value: '', effect: 'PreferNoSchedule' }]);
assert.deepEqual(JSON.parse(JSON.stringify(C.parseTaints('a=:NoExecute'))), [{ key: 'a', value: '', effect: 'NoExecute' }]);
assert.deepEqual(JSON.parse(JSON.stringify(C.parseTaints('')), null), []);
assert.deepEqual(JSON.parse(JSON.stringify(C.parseTaints('# comment\n\nnode.kubernetes.io/disk-pressure:NoSchedule'))),
  [{ key: 'node.kubernetes.io/disk-pressure', value: '', effect: 'NoSchedule' }]);
assert.deepEqual(JSON.parse(JSON.stringify(C.parseTaints('example.com/team=blue:NoSchedule'))),
  [{ key: 'example.com/team', value: 'blue', effect: 'NoSchedule' }]);

// ---- Taint refusals.
assert.equal(failure(taints('dedicated=gpu')),
  'Taint line 1 must end with :NoSchedule, :PreferNoSchedule or :NoExecute; got "dedicated=gpu".');
assert.equal(failure(taints('a=1:NoExecuteX')),
  'Taint line 1 has unknown effect "NoExecuteX"; use NoSchedule, PreferNoSchedule or NoExecute.');
assert.equal(failure(taints(':NoSchedule')),
  'Taint line 1 has no key; use a label-style key such as dedicated=gpu:NoSchedule.');
assert.equal(failure(taints('Example.COM/a=1:NoSchedule')),
  'Taint line 1 key prefix "Example.COM" is not a DNS subdomain: lowercase letters, digits, "-" and "." only.');
assert.equal(failure(taints('a=b/c:NoSchedule')),
  'Taint line 1 value "b/c" must be empty or 1 to 63 characters of letters, digits, "-", "_" or ".", starting and ending with a letter or digit.');
assert.equal(failure(taints('a=1:NoSchedule\na=1:NoSchedule')),
  'Taint line 2 repeats the taint "a=1:NoSchedule"; list each taint once.');
assert.equal(failure(taints('a=1:NoSchedule\na=2:NoExecute')),
  null, 'different effects on the same key are allowed');

// ---- Toleration parsing and its defaults.
assert.deepEqual(JSON.parse(JSON.stringify(C.parseTolerations(''))), []);
const parsed = JSON.parse(JSON.stringify(C.parseTolerations('[{"key":"a"}]')));
assert.equal(parsed[0].operator, 'Equal');
assert.equal(parsed[0].effect, '');
assert.equal(parsed[0].value, '');
assert.equal(parsed[0].tolerationSeconds, null);
const timed = JSON.parse(JSON.stringify(C.parseTolerations('[{"key":"a","operator":"Exists","effect":"NoExecute","tolerationSeconds":300}]')));
assert.equal(timed[0].tolerationSeconds, 300);
const catchAll = JSON.parse(JSON.stringify(C.parseTolerations('[{"operator":"Exists"}]')));
assert.equal(catchAll[0].key, '');
assert.equal(catchAll[0].effect, '');

// ---- Toleration refusals.
assert.equal(failure(pair('a=1:NoSchedule', '[{]')),
  'The tolerations must be a JSON array of objects, and this text could not be parsed as JSON.');
assert.equal(failure(pair('a=1:NoSchedule', '{}')),
  'The tolerations must be a JSON array such as [{"key":"dedicated","operator":"Exists","effect":"NoSchedule"}]; got an object.');
assert.equal(failure(pair('a=1:NoSchedule', 'null')),
  'The tolerations must be a JSON array such as [{"key":"dedicated","operator":"Exists","effect":"NoSchedule"}]; got null.');
assert.equal(failure(pair('a=1:NoSchedule', '[{"key":"a","operator":"Gt","value":"2"}]')),
  'Toleration 1 operator must be "Equal" or "Exists"; got "Gt".');
assert.equal(failure(pair('a=1:NoSchedule', '[{"key":"a","operator":"Exists","value":"1"}]')),
  'Toleration 1 uses operator "Exists", so it cannot carry value "1".');
assert.equal(failure(pair('a=1:NoSchedule', '[{"operator":"Equal","value":"1"}]')),
  'Toleration 1 has an empty key, which only works with operator "Exists".');
assert.equal(failure(pair('a=1:NoSchedule', '[{"key":"a","effect":"noschedule"}]')),
  'Toleration 1 effect must be empty (all effects), NoSchedule, PreferNoSchedule or NoExecute; got "noschedule".');
assert.equal(failure(pair('a=1:NoSchedule', '[{"key":"a","tolerationsecond":10}]')),
  'Toleration 1 has unknown field "tolerationsecond"; allowed fields are key, operator, value, effect and tolerationSeconds.');
assert.equal(failure(pair('a=1:NoExecute', '[{"key":"a","operator":"Exists","effect":"NoExecute","tolerationSeconds":1.5}]')),
  'Toleration 1 tolerationSeconds must be a non-negative whole number.');
assert.equal(failure(pair('a=1:NoSchedule', '[{"key":"a","operator":"Exists","effect":"NoSchedule","tolerationSeconds":10}]')),
  'Toleration 1 sets tolerationSeconds but its effect is "NoSchedule"; tolerationSeconds only applies to effect "NoExecute".');
assert.equal(failure(pair('a=1:NoSchedule', '["a"]')),
  'Toleration 1 must be a JSON object; got "a".');

// ---- The default pair: NoSchedule tolerated, NoExecute not.
const dflt = C.evaluate(C.DEFAULTS);
assert.equal(dflt.status, 'blocked');
assert.equal(dflt.verdict, 'Not schedulable');
assert.deepEqual(JSON.parse(JSON.stringify(dflt.counts)),
  { taints: 2, tolerations: 1, tolerated: 1, blocking: 0, soft: 0, evicting: 1, unused: 0 });
assert.equal(dflt.rows.length, 2);
assert.equal(dflt.rows[0].tolerated, true);
assert.equal(dflt.rows[0].tolerationIndex, 0);
assert.equal(dflt.rows[0].tolerationLabel, '#1 dedicated =gpu NoSchedule');
assert.equal(dflt.rows[1].tolerationLabel, 'none');
assert.equal(dflt.rows[0].tolerated, true);
assert.equal(dflt.rows[1].tolerated, false);
assert.match(dflt.summary, /^The scheduler would reject this node: 1 NoExecute taint is not tolerated/);
assert.match(dflt.summary, /would also be evicted/);

// ---- Every row is consistent with the counts and the declared tolerations.
const mixed = C.evaluate(pair(
  'a=1:NoSchedule\nb=2:NoExecute\nc=3:PreferNoSchedule',
  '[{"key":"a","operator":"Exists","effect":"NoSchedule"},{"key":"b","operator":"Exists","effect":"NoExecute"}]'));
assert.equal(mixed.status, 'discouraged');
assert.equal(mixed.counts.tolerated, 2);
assert.equal(mixed.counts.soft, 1);
assert.equal(mixed.counts.blocking, 0);
assert.equal(mixed.counts.evicting, 0);
for (const row of mixed.rows) {
  if (row.tolerated) {
    assert.ok(row.tolerationIndex >= 0 && row.tolerationIndex < mixed.tolerations.length, 'row points at a toleration');
    assert.equal(C.tolerates(mixed.tolerations[row.tolerationIndex], row.taint), true, 'the named toleration matches');
  } else {
    assert.equal(row.tolerationLabel, 'none');
  }
}
assert.match(mixed.summary, /^Every hard taint is tolerated/);

// ---- Empty lists, and the soft/hard split.
assert.equal(C.evaluate(pair('', '')).status, 'schedulable');
assert.match(C.evaluate(pair('', '')).summary, /carries no taints/);
const soft = C.evaluate(pair('spot=true:PreferNoSchedule', '[]'));
assert.equal(soft.status, 'discouraged');
assert.equal(soft.verdict, 'Schedulable, but only as a fallback');
assert.equal(C.evaluate(pair('a=1:NoSchedule', '[]')).status, 'blocked');

// ---- Warnings name the tolerations that do nothing and the broad ones.
const unused = C.evaluate(pair('a=1:NoSchedule', '[{"key":"b","operator":"Exists","effect":"NoSchedule"}]'));
assert.equal(unused.counts.unused, 1);
assert.equal(unused.rows[0].tolerated, false);
assert.equal(unused.warnings.filter((line) => /matches none of the taints/.test(line)).length, 1);
assert.ok(unused.warnings.some((line) => /Toleration 1 .* matches none/.test(line)));
const broad = C.evaluate(pair('a=1:NoSchedule\nb=2:NoExecute', '[{"operator":"Exists"}]'));
assert.equal(broad.counts.tolerated, 2);
assert.ok(broad.warnings.some((line) => /tolerates every taint/.test(line)));
const forever = C.evaluate(pair('a=1:NoExecute', '[{"key":"a","operator":"Exists","effect":"NoExecute"}]'));
assert.ok(forever.warnings.some((line) => /no tolerationSeconds/.test(line)));
assert.match(forever.rows[0].note, /stays bound while this taint remains/);
const windowed = C.evaluate(pair('a=1:NoExecute', '[{"key":"a","operator":"Exists","effect":"NoExecute","tolerationSeconds":600}]'));
assert.match(windowed.rows[0].note, /stays for 600 s/);
assert.equal(windowed.warnings.filter((line) => /no tolerationSeconds/.test(line)).length, 0);
const emptyEffect = C.evaluate(pair('a=1:NoExecute', '[{"key":"a","operator":"Exists"}]'));
assert.equal(emptyEffect.status, 'schedulable');
assert.ok(emptyEffect.warnings.some((line) => /matches every effect on the key "a"/.test(line)));

// ---- Determinism and input immutability.
const pristine = pair('a=1:NoSchedule', '[{"key":"a","operator":"Exists","effect":"NoSchedule"}]');
const snapshot = JSON.stringify(pristine);
assert.equal(C.evaluate(pristine).status, 'schedulable');
assert.equal(JSON.stringify(pristine), snapshot, 'input is not mutated');
assert.equal(C.evaluate(pristine).status, C.evaluate(pristine).status, 'deterministic');

// ---- The catalog record and every case in it.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(catalog.tools.length, 2670, 'catalog records');
assert.equal(record.name, 'Kubernetes Taint & Toleration Checker');
assert.equal(record.category, 'Developer');
assert.equal(record.subcategory, 'Analysis & validation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.equal(record.legacyCategory, null);
assert.ok(record.description.length >= 80 && record.description.length <= 300, 'description length');
assert.equal(record.testCases.length, 24, 'catalog case count');
assert.equal(record.sources.length, 2, 'two primary references');
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url) && source.title.length > 20), 'source shape');
assert.ok(record.method.length > 400, 'method explains the rules');
assert.ok(record.tags.includes('kubernetes') && record.tags.includes('tolerations'), 'tags');
assert.ok(record.guidance.length > 40, 'guidance');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Developer').length, 64, 'Developer count');

const others = catalog.tools.filter((tool) => tool.slug !== slug);
const takenSlugs = new Set(others.map((tool) => tool.slug));
const takenNames = new Set(others.map((tool) => tool.name.toLowerCase()));
const takenAliases = new Set();
for (const tool of others) for (const alias of tool.aliases || []) takenAliases.add(alias.toLowerCase());
assert.ok(!takenSlugs.has(slug), 'slug collides with another tool');
assert.ok(!takenNames.has(record.name.toLowerCase()), 'name collides with another tool');
for (const alias of record.aliases) {
  const key = alias.toLowerCase();
  assert.ok(!takenAliases.has(key), 'alias collides with another alias: ' + alias);
  assert.ok(!takenNames.has(key), 'alias repeats another tool name: ' + alias);
}
assert.ok(record.aliases.includes(record.name), 'the page title is listed as an alias');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'alias duplicates');

let goldens = 0;
let refusals = 0;
for (const testCase of record.testCases) {
  assert.ok(testCase.name && testCase.input && testCase.expected, 'malformed case');
  if (testCase.kind === 'golden') {
    const result = C.evaluate(testCase.input);
    for (const field of ['status', 'tolerated', 'blocking', 'soft', 'evicting']) {
      const actual = field === 'status' ? result.status : result.counts[field];
      assert.equal(actual, testCase.expected[field], testCase.name + ': ' + field);
    }
    goldens += 1;
  } else {
    assert.equal(testCase.kind, 'validation');
    assert.equal(failure(testCase.input), testCase.expected.error, testCase.name);
    refusals += 1;
  }
}
assert.equal(goldens, 14, 'golden cases');
assert.equal(refusals, 10, 'refusal cases');

// ---- Page contract.
assert.match(html, /<title>Kubernetes Taint &amp; Toleration Checker/);
assert.match(html, /<meta name="description" content="Check whether a pod can land on a tainted Kubernetes node/);
assert.match(html, /<html lang="en">/);
assert.match(html, /name="viewport"/);
assert.ok(html.includes('/assets/style.css'));
assert.ok(html.includes('/assets/theme-init.js'));
assert.ok(html.includes('/assets/tools.js'));
assert.ok(html.includes('/assets/app.js'));
for (const id of ['in-taints', 'in-tolerations', 'calculate', 'example', 'reset',
  'out-taints', 'out-tolerated', 'out-blocking', 'out-soft', 'out-evicting', 'out-unused']) {
  assert.ok(html.includes('id="' + id + '"'), 'element ' + id);
}
for (const id of ['in-taints', 'in-tolerations']) {
  assert.ok(html.includes('for="' + id + '"'), 'label for ' + id);
  assert.ok(new RegExp('<textarea id="' + id + '"').test(html), 'textarea ' + id);
}
assert.ok(html.includes('role="status" aria-live="polite"'), 'live status');
assert.ok(html.includes('role="alert"'), 'error alert');
assert.ok((html.match(/<button\b[^>]*>/g) || []).every((tag) => /type="(button|submit)"/.test(tag)), 'button types');
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'no inline handlers');
assert.ok(!/eval\(|new Function\(/.test(html), 'no eval');
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'no network or storage');
assert.ok(!/https?:\/\//.test(html.replace(/<script\b[\s\S]*?<\/script>/gi, '')), 'no off-site references in markup');
assert.equal((html.match(/<script(?![^>]*\bsrc=)/g) || []).length, 1, 'one inline script');
assert.ok(html.includes('<h1>Kubernetes Taint &amp; Toleration Checker</h1>'));
assert.ok(html.includes('<h3>How this is evaluated</h3>'));
assert.ok(html.includes('Nothing is saved'), 'storage disclosure');
assert.ok(html.includes('never contacts a cluster'), 'network disclosure');

console.log('kubernetes taint & toleration checker: ' + goldens + ' goldens, ' + refusals +
  ' refusals, page and catalog contract ok');
