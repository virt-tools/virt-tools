/* jsonlogic rule evaluator: catalog fixtures, the official test list and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const slug = 'jsonlogic-rule-evaluator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* jsonlogic-core:start */';
const endMarker = '/* jsonlogic-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const sandbox = {module: {}};
vm.createContext(sandbox);
vm.runInContext(html.slice(start, end + endMarker.length) + '\nmodule.exports = JsonLogicCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const records = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(records.length, 1, 'catalog must contain exactly one JsonLogic rule evaluator');
const record = records[0];
assert.equal(record.name, 'JsonLogic Rule Evaluator');
assert.equal(record.category, 'Developer');
assert.equal(record.subcategory, 'Analysis & validation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.legacyCategory, null);
assert.equal(new Set(record.tags).size, record.tags.length);
assert.equal(new Set(record.aliases).size, record.aliases.length);
assert.ok(record.method.length > 1200, 'method documents the grammar, semantics, limits and the spec replay');
assert.equal(record.sources.length, 3);
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\/(jsonlogic\.com\/(operations\.html|truthy\.html)|github\.com\/jwadhams\/json-logic-js)$/);
  assert.ok(source.title.length > 40, 'source title is specific');
}
assert.equal(record.testCases.length, 67);
assert.equal(record.testCases.filter((t) => t.kind === 'golden').length, 44);
assert.equal(record.testCases.filter((t) => t.kind === 'boundary').length, 13);
assert.equal(record.testCases.filter((t) => t.kind === 'validation').length, 10);
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2872, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Developer').length, 83, 'Developer count');

function failure(input) {
  try { C.evaluate(input); } catch (error) { return error.message; }
  return null;
}

// Every catalog case replays against the page core.
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const report = C.evaluate(testCase.input);
  const expected = testCase.expected;
  for (const key of ['type', 'headline', 'truthy', 'topOperator', 'sub', 'json']) {
    assert.equal(report[key], expected[key], `${testCase.name}: ${key}`);
  }
  assert.deepEqual(Array.from(report.variables), expected.variables, testCase.name + ': variables');
  assert.equal(report.truncated, false, testCase.name + ': not truncated');
}

// The official jsonlogic.com test list is the oracle: 278 cases in 302 entries.
const fixture = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/jsonlogic_spec.json'), 'utf8'));
assert.equal(fixture.length, 302, 'fixture entries');
assert.equal(fixture.filter((entry) => typeof entry === 'string').length, 24, 'comment lines');
const cases = fixture.filter((entry) => typeof entry !== 'string');
assert.equal(cases.length, 278, 'official cases');

function same(a, b) {
  if (typeof a === 'number' && typeof b === 'number') {
    if (Number.isNaN(a) && Number.isNaN(b)) return true;
    return a === b;
  }
  if (a === b) return true;
  if (a === null || b === null || a === undefined || b === undefined) return false;
  if (typeof a !== typeof b) return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!same(a[i], b[i])) return false;
    return true;
  }
  if (typeof a === 'object') {
    if (Array.isArray(b)) return false;
    const keys = Object.keys(a);
    if (keys.length !== Object.keys(b).length) return false;
    for (const key of keys) {
      if (!Object.prototype.hasOwnProperty.call(b, key)) return false;
      if (!same(a[key], b[key])) return false;
    }
    return true;
  }
  return false;
}
let replayed = 0;
for (const [rule, data, expected] of cases) {
  const actual = C.apply(rule, data);
  assert.ok(same(actual, expected), 'official case ' + JSON.stringify(rule) + ' over ' + JSON.stringify(data)
    + ' expected ' + JSON.stringify(expected) + ' got ' + JSON.stringify(actual));
  replayed += 1;
}
assert.equal(replayed, 278, 'every official case replayed');

// Independent invariants: truthiness, equality, paths, loops and short-circuiting.
for (const value of [false, null, 0, '', []]) assert.equal(C.truthy(value), false, 'falsy ' + JSON.stringify(value));
for (const value of [true, 1, -1, '0', 'a', {}, [0], [1, 2]]) assert.equal(C.truthy(value), true, 'truthy ' + JSON.stringify(value));
assert.equal(C.apply({'==': [1, '1']}, {}), true, 'loose equality coerces');
assert.equal(C.apply({'===': [1, '1']}, {}), false, 'strict equality does not coerce');
assert.equal(C.apply({'==': [[], 0]}, {}), true, 'an empty array equals zero with coercion');
assert.equal(C.apply({'==': [{}, {}]}, {}), false, 'distinct objects are never equal');
assert.equal(C.apply({'if': [true, 'ok', {'nope': [1]}]}, {}), 'ok', 'an unselected branch is not evaluated');
assert.equal(C.apply({'if': [false, {'nope': [1]}, 'no']}, {}), 'no', 'a false branch is not evaluated');
assert.equal(C.apply({'and': [false, {'nope': [1]}]}, {}), false, 'and short-circuits on a falsy operand');
assert.equal(C.apply({'or': [1, {'nope': [1]}]}, {}), 1, 'or short-circuits on a truthy operand');
assert.equal(C.apply({'if': [false, 'a']}, {}), null, 'if without an else returns null');
assert.equal(C.apply({'if': []}, {}), null, 'if with no arguments returns null');
assert.equal(C.apply({'and': []}, {}), undefined, 'and with no arguments is undefined');
assert.equal(C.apply({'or': []}, {}), undefined, 'or with no arguments is undefined');
assert.equal(C.apply({'var': ['a', 'fallback']}, {'a': 0}), 0, 'a present zero is not replaced by the fallback');
assert.equal(C.apply({'var': 'a.b'}, {'a': {'b': null}}), null, 'a present null is returned');
assert.equal(C.apply({'var': 'a.b'}, {'a': 'text'}), null, 'a path through a scalar is missing');
assert.equal(C.apply({'var': ['__proto__', 'blocked']}, {}), 'blocked', 'prototype paths are treated as missing');
assert.equal(C.apply({'var': ['constructor', 'blocked']}, {}), 'blocked', 'constructor paths are treated as missing');
assert.equal(C.apply({'var': 'items.length'}, {'items': [1, 2, 3]}), 3, 'array length is readable through the path');
assert.equal(C.apply({'missing': ['a', 'b', 'c']}, {'a': null, 'b': 0, 'c': ''}).length, 2, 'null and empty string are missing, zero is not');
assert.ok(same(C.apply({'missing_some': [1, ['a', 'b']]}, {'a': ''}), ['a', 'b']), 'missing_some returns both keys when neither is usable');
assert.ok(same(C.apply({'missing_some': [1, ['a', 'b']]}, {'a': 0}), []), 'missing_some passes on a present zero');
assert.ok(same(C.apply({'map': [{'var': 'list'}, {'var': ''}]}, {'list': [1, 2]}), [1, 2]), 'map projects each member');
assert.ok(same(C.apply({'filter': [{'var': 'list'}, {'var': ''}]}, {'list': [0, 1, '', 2]}), [1, 2]), 'filter keeps truthy members');
assert.ok(same(C.apply({'filter': [{'var': 'list'}, {'var': ''}]}, {'list': 'abc'}), []), 'filter over a non-array is empty');
assert.equal(C.apply({'reduce': [{'var': 'list'}, {'+': [{'var': 'accumulator'}, {'var': 'current'}]}, 0]}, {'list': [1, 2, 3]}), 6, 'reduce sums from its seed');
assert.ok(Number.isNaN(C.apply({'reduce': [{'var': 'list'}, {'+': [{'var': 'accumulator'}, {'var': 'current'}]}]}, {'list': [1]})), 'an omitted reduce seed starts at null, which parseFloat turns into NaN');
assert.equal(C.apply({'reduce': [{'var': 'list'}, {'var': 'accumulator'}]}, {'list': []}), null, 'an empty reduce returns its seed');
assert.equal(C.apply({'in': ['1', [1]]}, {}), false, 'in over an array is strict');
assert.equal(C.apply({'in': [1, [1]]}, {}), true, 'in over an array matches the same value');
assert.equal(C.apply({'in': ['', '']}, {}), false, 'in over an empty string is false');
assert.equal(C.apply({'in': [1, 5]}, {}), false, 'in over a number is false');
assert.equal(C.apply({'substr': ['jsonlogic', 4]}, {}), 'logic', 'substr without a length runs to the end');
assert.equal(C.apply({'substr': ['jsonlogic', 4, -3]}, {}), 'lo', 'substr with a negative end trims the tail');
assert.equal(C.apply({'cat': [null, undefined, 'a', [1, 2]]}, {}), 'a1,2', 'cat skips null and joins arrays with commas');
assert.ok(same(C.apply({'merge': [[1], [2, 3], 4]}, {}), [1, 2, 3, 4]), 'merge concatenates one level');
assert.ok(same(C.apply({'merge': []}, {}), []), 'merge with no arguments is an empty array');
assert.equal(C.apply({'*': ['3', '4']}, {}), 12, 'product multiplies numeric strings');
assert.equal(C.apply({'*': '7'}, {}), '7', 'a one-argument product returns its argument unparsed');
assert.equal(C.apply({'+': []}, {}), 0, 'sum with no arguments is zero');
assert.ok(Number.isNaN(C.apply({'*': ['x', 2]}, {})), 'a non-numeric product is NaN');
assert.equal(C.apply({'min': []}, {}), Infinity, 'min with no arguments is Infinity');
assert.equal(C.apply({'max': []}, {}), -Infinity, 'max with no arguments is -Infinity');
assert.equal(C.apply({'<': [1, 2, 3]}, {}), true, 'three-argument less-than is a range');
assert.equal(C.apply({'<': [2, 1, 3]}, {}), false, 'three-argument less-than fails below the lower bound');
assert.equal(C.apply({'<=': [1, 2, 2]}, {}), true, 'three-argument less-or-equal accepts equality');
assert.equal(C.apply({'log': ['value']}, {}), 'value', 'log returns its argument');
assert.ok(same(C.apply({'a': 1, 'b': 2}, {}), {'a': 1, 'b': 2}), 'a multi-key object is literal data');
assert.ok(same(C.apply([{'+': [1, 2]}, 'x'], {}), [3, 'x']), 'a list rule is evaluated element by element');
assert.equal(failure({rule: '{"foo":[1]}', data: '{}'}), 'Unrecognized operation foo');
assert.equal(failure({rule: '{"math.pow":[2,3]}', data: '{}'}), 'Unrecognized operation math.pow (failed at math)');
assert.equal(failure({rule: '{"*":[]}', data: '{}'}), 'The * rule needs at least one argument.');
assert.equal(failure({rule: '{"missing_some":[1]}', data: '{}'}), 'missing_some needs a list of keys as its second argument.');
assert.equal(failure({rule: '{"missing_some":[1,null]}', data: '{}'}), 'missing_some needs a list of keys as its second argument.');

// Report details.
const report = C.evaluate({});
assert.equal(report.type, 'string');
assert.equal(report.headline, '"25%"');
assert.equal(report.json, '"25%"');
assert.equal(report.truthy, true);
assert.equal(report.topOperator, 'if');
assert.deepEqual(Array.from(report.variables), ['tier', 'years']);
assert.equal(report.sub, 'The rule returns a string of 3 characters. Truthy in JsonLogic: true. Top-level operator: if. Reads: tier, years.');
assert.equal(C.evaluate({rule: '{"var":""}', data: '{}'}).sub.includes('Reads: (entire data).'), true, 'the whole-data var is named in the report');
assert.equal(C.evaluate({rule: '{"var":"a"}', data: '{}'}).topOperator, 'var');
assert.equal(C.evaluate({rule: '{"a":1,"b":2}', data: '{}'}).topOperator, null);
assert.equal(C.evaluate({rule: '{"a":1,"b":2}', data: '{}'}).sub.includes('No top-level operator: the rule is a literal value.'), true);
assert.equal(C.evaluate({rule: '{"or":[]}', data: '{}'}).sub.includes('no value (undefined)'), true, 'undefined is described as no value');
assert.equal(C.evaluate({rule: '{"if":[[],"yes","no"]}', data: '{}'}).headline, '"no"');

// Examples used by the select.
assert.equal(C.evaluate(C.EXAMPLES.grading).json, '[\n  "A",\n  "B",\n  "C"\n]');
assert.equal(C.evaluate(C.EXAMPLES.eligibility).headline, 'true');
assert.equal(C.evaluate(C.EXAMPLES.total).headline, '12');
const truth = C.evaluate(C.EXAMPLES.truthiness);
assert.equal(truth.headline, '0');
assert.equal(truth.truthy, false);
assert.equal(C.evaluate({rule: '{"var": "x"}', data: '{"x": 1}'}).headline, '1');

// Limits and refusals that do not belong in the catalog.
assert.equal(failure({rule: ' '.repeat(3), data: '{}'}), 'Paste a rule as JSON first.');
assert.equal(failure({rule: '{"var":"a"}'.padEnd(100001, ' '), data: '{}'}), 'The rule is over 100000 characters; paste a shorter one.');
assert.equal(failure({rule: '{"var":"a"}', data: '"' + 'a'.repeat(100000) + '"'}), 'The data is over 100000 characters; paste smaller data.');
let deep = true;
for (let i = 0; i < 101; i++) deep = {'!': deep};
assert.equal(failure({rule: JSON.stringify(deep), data: '{}'}), 'The rule nests more than 100 levels deep; flatten it.');
let shallow = true;
for (let i = 0; i < 99; i++) shallow = {'!': shallow};
assert.equal(C.evaluate({rule: JSON.stringify(shallow), data: '{}'}).type, 'boolean', '99 levels still evaluate');
const list = Array.from({length: 48000}, () => 1);
const heavyRule = '{"map":[{"var":"list"},{"+":[{"var":""},{"+":[1,1]}]}]}';
assert.equal(failure({rule: heavyRule, data: JSON.stringify({list})}), 'The rule evaluated more than 200000 steps; simplify it.');
assert.equal(C.evaluate({rule: '{"map":[{"var":"list"},{"+":[{"var":""},1]}]}', data: JSON.stringify({list: [1, 2, 3]})}).headline, '3 items');

// Output cap: a small rule over a long list can cross 20000 characters.
const capped = C.evaluate({rule: '{"map":[{"var":"list"},"abcdefghij"]}', data: JSON.stringify({list: Array.from({length: 3000}, (_, i) => i)})});
assert.equal(capped.truncated, true);
assert.equal(capped.json.length, 20000);
assert.equal(capped.type, 'array');
assert.equal(capped.headline, '3000 items');
assert.equal(C.evaluate({rule: '{"map":[{"var":"list"},"abcdefghij"]}', data: JSON.stringify({list: [1, 2]})}).truncated, false);

// Page contract: shared shell, keyboard-submittable form, accessible output and no foreign runtime.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|WebSocket/.test(html));
assert.ok(!/<script[^>]+src="https?:/i.test(html));
assert.ok(!/<link[^>]+href="https?:/i.test(html));
assert.ok(!/on(?:click|input|change|submit|keydown)=/i.test(html));
assert.ok(!/\beval\s*\(|new\s+Function\b|innerHTML/.test(html));
assert.ok(html.includes('<form id="jl-form" novalidate>'));
assert.ok(html.includes('type="submit"'));
assert.ok(html.includes('role="status" aria-live="polite"'));
assert.ok(html.includes('role="alert" aria-live="polite"'));
assert.ok(html.includes('id="out"'));
assert.ok(html.includes('/assets/app.js') && html.includes('/assets/style.css'));
for (const id of ['rule', 'data', 'example', 'reset', 'err', 'out']) {
  assert.ok(html.includes('id="' + id + '"'), 'missing id ' + id);
}
for (const id of ['rule', 'data', 'example']) {
  assert.ok(html.includes('for="' + id + '"'), 'missing label ' + id);
}

// The textareas and the replayable core defaults must agree.
function textareaValue(id) {
  const at = html.indexOf('<textarea id="' + id + '"');
  assert.ok(at > -1, 'textarea present: ' + id);
  const open = html.indexOf('>', at) + 1;
  return html.slice(open, html.indexOf('</textarea>', open));
}
assert.equal(textareaValue('rule'), C.DEFAULTS.rule);
assert.equal(textareaValue('data'), C.DEFAULTS.data);
console.log('jsonlogic-rule-evaluator: 67 catalog cases, ' + replayed + ' official cases, limits and page contract passed');
