/* Regression checks for the JMESPath Query Evaluator: the catalog cases, the
   jmespath.test compliance suite, the engine semantics, the refusals and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'jmespath-query-evaluator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* jmespath-core:start */');
const end = html.indexOf('/* jmespath-core:end */');
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + '/* jmespath-core:end */'.length);
assert.ok(!/document\.|window\.|fetch\(|localStorage|XMLHttpRequest/.test(core),
  'the core stays free of DOM, storage and network access');

const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = JmespathCore;', sandbox);
const C = sandbox.module.exports;
function canonical(value) { return JSON.stringify(value === undefined ? null : value); }

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'JMESPath Query Evaluator');
assert.equal(record.category, 'Developer', 'category');
assert.equal(record.subcategory, 'Analysis & validation', 'subcategory');
assert.equal(record.risk, 'low', 'risk');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.legacyCategory, null);
assert.equal(new Set(record.tags).size, record.tags.length, 'duplicate tags');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'duplicate aliases');
assert.ok(record.method.length > 1500, 'method documents the model and its limits');
for (const phrase of ['own JMESPath engine', '892 cases', 'Python slice semantics', 'Unicode code point',
  'compact JSON', '200000 characters', 'first 20000 characters', 'jq or JSONPath']) {
  assert.ok(record.method.includes(phrase), 'method names ' + phrase);
}
assert.ok(record.guidance && record.guidance.length > 200 && record.guidance.length < 520,
  'the guidance is written out and stays short');
assert.ok(!/bearer|feedback/i.test(JSON.stringify(record)), 'no feedback identifiers');
assert.equal(record.sources.length, 2);
assert.ok(record.sources.some((source) => source.url === 'https://jmespath.org/specification.html'),
  'the JMESPath specification is cited');
assert.ok(record.sources.some((source) => source.url === 'https://github.com/jmespath/jmespath.test'),
  'the compliance suite is cited');
assert.ok(record.sources.every((source) => source.title.length > 40 && /^https:\/\//.test(source.url)),
  'every source carries a title and a URL');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'golden').length, 26);
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'boundary').length, 28);
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'validation').length, 27);

// ---- Uniqueness: one record, one page, and nothing else claims JMESPath.
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1);
assert.equal(catalog.tools.filter((tool) => tool.name === record.name).length, 1);
const rivals = catalog.tools.filter((tool) => /jmespath/i.test(
  [tool.slug, tool.name, tool.description, (tool.tags || []).join(' '), (tool.aliases || []).join(' ')].join(' ')));
assert.deepEqual(rivals.map((tool) => tool.slug), [slug], 'only the new record evaluates JMESPath');
for (const tag of ['jmespath']) {
  const owners = catalog.tools.filter((tool) => (tool.tags || []).includes(tag));
  assert.deepEqual(owners.map((tool) => tool.slug), [slug], tag + ' belongs to this tool alone');
}
assert.equal(C.FUNCTIONS.length, 26, '26 built-in functions');

// ---- Catalog totals and the Developer count.
assert.equal(catalog.tools.length, 3113, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, 2851, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Developer').length, 82, 'Developer count');

// ---- Every catalog case replays against the page core.
for (const testCase of record.testCases) {
  const label = testCase.name;
  const want = testCase.expected;
  const input = testCase.input || {};
  if (want.error) {
    assert.throws(() => C.query(input.json, input.expression), (error) => {
      assert.equal(error.message, want.error, `${label}: wrong refusal`);
      assert.equal(error.code, want.code, `${label}: wrong error code`);
      return true;
    }, `${label}: expected a refusal`);
    continue;
  }
  const result = C.query(input.json, input.expression);
  assert.equal(result.resultType, want.resultType, `${label}: result type`);
  assert.equal(result.headline, want.headline, `${label}: headline`);
  assert.equal(result.sub, want.sub, `${label}: description`);
  assert.equal(result.json, want.json, `${label}: JSON output`);
}

// ---- The official jmespath.test compliance suite replays cleanly.
const compliance = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/jmespath_compliance.json'), 'utf8'));
assert.equal(compliance.groups.length, 225, 'compliance groups');
let complianceCases = 0;
for (const group of compliance.groups) {
  for (const testCase of group.cases) {
    complianceCases++;
    const document = JSON.parse(JSON.stringify(group.given));
    if (testCase.error) {
      assert.throws(() => C.search(document, testCase.expression), (error) => {
        assert.equal(error.code, testCase.error, `compliance error class for ${JSON.stringify(testCase.expression)}`);
        return true;
      }, `compliance case should be refused: ${JSON.stringify(testCase.expression)}`);
      continue;
    }
    const actual = C.search(document, testCase.expression);
    assert.equal(canonical(actual), canonical(testCase.result),
      `compliance result for ${JSON.stringify(testCase.expression)}`);
  }
}
assert.equal(complianceCases, 892, 'compliance cases');

// ---- The shipped sample evaluates cleanly and the markup starts from the core defaults.
const baseline = C.query();
assert.equal(baseline.resultType, 'array');
assert.equal(baseline.headline, '3 items');
assert.equal(baseline.sub, 'the expression returns an array of 3 items');
assert.deepEqual(JSON.parse(baseline.json).map((row) => row.name), ['ada', 'grace', 'margaret']);
assert.match(html, /<textarea id="json"[^>]*><\/textarea>/, 'the textarea is filled from the core defaults');
assert.ok(C.DEFAULTS.json.includes('"users"'), 'the default document is the users sample');
assert.equal(C.EXAMPLES.sorted.expression, 'users[?active].name | sort(@)');
for (const key of Object.keys(C.EXAMPLES)) {
  const report = C.query(C.EXAMPLES[key].json, C.EXAMPLES[key].expression);
  assert.ok(report.headline.length > 0, 'example ' + key + ' evaluates');
}
assert.equal(C.query(C.EXAMPLES.tags.json, C.EXAMPLES.tags.expression).json, '6');
assert.equal(C.query(C.EXAMPLES.joined.json, C.EXAMPLES.joined.expression).json, '"ada, grace, margaret"');

// ---- Slices follow Python semantics on arrays and refuse a zero step.
const numbers = { n: [0, 1, 2, 3, 4, 5] };
assert.equal(canonical(C.search(numbers, 'n[::-1]')), '[5,4,3,2,1,0]');
assert.equal(canonical(C.search(numbers, 'n[1:4:2]')), '[1,3]');
assert.equal(canonical(C.search(numbers, 'n[-2:]')), '[4,5]');
assert.equal(canonical(C.search(numbers, 'n[:2]')), '[0,1]');
assert.equal(canonical(C.search(numbers, 'n[10:20]')), '[]');
assert.equal(canonical(C.search(numbers, 'n[-100:100]')), '[0,1,2,3,4,5]');
assert.equal(canonical(C.search(numbers, 'n[10:0:-1]')), '[5,4,3,2,1]');
assert.throws(() => C.search(numbers, 'n[::0]'), (error) => error.code === 'invalid-value');
assert.throws(() => C.search({}, 'n[::0]'), (error) => error.code === 'invalid-value');
assert.equal(C.search(numbers, 'n[6]'), null, 'an index at the length returns null');
assert.equal(C.search(numbers, 'n[-7]'), null, 'a negative index past the start returns null');
assert.equal(C.search('text', 'text[0]'), null, 'strings are not indexable');

// ---- Projections, filters and truthiness.
assert.equal(canonical(C.search({ rows: [{ v: 1 }, {}, { v: 3 }] }, 'rows[*].v')), '[1,3]');
assert.equal(canonical(C.search({ rows: [{ v: 0 }, { v: null }] }, 'rows[?v].v')), '[0]',
  'zero is truthy in a filter');
assert.equal(C.search({ v: 0 }, '!v'), false, '!0 is false');
assert.equal(C.search({ v: '' }, '!v'), true, 'the empty string is false');
assert.equal(C.search({ v: 0, f: 'x' }, 'v || f'), 0, 'zero wins an or');
assert.equal(C.search({ v: 0, f: 'x' }, 'v && f'), 'x', 'zero is truthy for and');
assert.equal(canonical(C.search({ list: [] }, 'list[?@]')), '[]');
assert.equal(canonical(C.search({ a: { b: 1, c: 2 } }, 'a.*')), '[1,2]');
assert.equal(C.search({ a: 1 }, 'a.*'), null, 'hash wildcard on a scalar returns null');
assert.equal(C.search({ a: [1, 2] }, 'a[*]').length, 2);
assert.equal(C.search({ a: { b: 1 } }, 'a[*]'), null, 'list wildcard on an object returns null');
assert.equal(C.search({ a: 1 }, 'a[*]'), null, 'list wildcard on a scalar returns null');
assert.equal(C.search({ a: null }, 'a.[b, c]'), null, 'multiselect list on null is null');
assert.equal(C.search({ a: null }, 'a.{b: b}'), null, 'multiselect hash on null is null');
assert.equal(C.search({ a: 2 }, 'a == `2`'), true);
assert.equal(C.search({ a: 2 }, 'a == `2.0`'), true);
assert.equal(C.search({ a: 0 }, 'a == `false`'), false, 'zero is not false');
assert.equal(C.search({ a: 1 }, 'a == `true`'), false, 'one is not true');
assert.equal(C.search({ a: 'b', b: 1 }, 'a < b'), null, 'mixed-type ordering returns null');
assert.equal(C.search({ a: 'a', b: 'b' }, 'a < b'), true, 'strings order by code point');
assert.equal(C.search({ a: [1, 2], b: [1, 2] }, 'a == b'), true, 'arrays compare deeply');
assert.equal(canonical(C.search({ a: [{ v: 1 }] }, 'a[*].v | [0]')), '1');
assert.equal(canonical(C.search({ a: [{ v: [1, 2] }, { v: [3, 4] }] }, 'a[*].v | [0]')), '[1,2]',
  'a pipe ends the projection before the index');

// ---- Unicode is measured and ordered by code point.
assert.equal(C.search({}, "length('✓✓')"), 2);
assert.equal(C.search({}, "reverse('✓a')"), 'a✓');
assert.equal(canonical(C.search({}, 'sort(`["b", "A", "a", "B"]`)')), '["A","B","a","b"]');

// ---- All 26 built-in functions answer through the expression language.
const functionCases = [
  ['abs(`-3`)', '3'],
  ['avg(`[1, 2, 3]`)', '2'],
  ['ceil(`1.2`)', '2'],
  ["contains('abc', 'b')", 'true'],
  ["ends_with('abc', 'bc')", 'true'],
  ['floor(`1.8`)', '1'],
  ["join('-', `[\"a\", \"b\"]`)", '"a-b"'],
  ['keys(`{"a": 1, "b": 2}`)', '["a","b"]'],
  ["length('abc')", '3'],
  ['map(&a, `[{"a": 1}, {"b": 2}]`)', '[1,null]'],
  ['max(`[1, 3, 2]`)', '3'],
  ['max_by(`[{"a": 2}, {"a": 1}]`, &a).a', '2'],
  ['merge(`{"a": 1}`, `{"b": 2}`)', '{"a":1,"b":2}'],
  ['min(`[1, 3, 2]`)', '1'],
  ['min_by(`[{"a": 2}, {"a": 1}]`, &a).a', '1'],
  ["not_null(`null`, 'x')", '"x"'],
  ["reverse('abc')", '"cba"'],
  ['sort(`[3, 1, 2]`)', '[1,2,3]'],
  ['sort_by(`[{"a": 2}, {"a": 1}]`, &a)[0].a', '1'],
  ["starts_with('abc', 'ab')", 'true'],
  ['sum(`[1, 2]`)', '3'],
  ['to_array(`1`)', '[1]'],
  ["to_number('4')", '4'],
  ['to_string(`[1, 2]`)', '"[1,2]"'],
  ['type(`null`)', '"null"'],
  ['values(`{"a": 1}`)', '[1]']
];
assert.equal(functionCases.length, 26, 'one case per built-in function');
for (const [expression, expected] of functionCases) {
  assert.equal(canonical(C.search({}, expression)), expected, 'function: ' + expression);
}
assert.equal(C.search({}, 'type(`[]`)'), 'array');
assert.equal(C.search({}, 'type(`{}`)'), 'object');
assert.equal(C.search({}, 'type(`true`)'), 'boolean');
assert.equal(C.search({}, 'type(`1`)'), 'number');
assert.equal(C.search({}, 'type(`"s"`)'), 'string');
assert.equal(C.search({}, 'to_number(`null`)'), null);
assert.equal(C.search({}, "to_number('1e3')"), 1000);
assert.equal(C.search({}, "to_number(' 42 ')"), 42);
assert.equal(C.search({}, 'to_string(`1.5`)'), '1.5');

// ---- Refusals carry a stable error code.
const errorCases = [
  ['', 'empty-expression'],
  ['   ', 'empty-expression'],
  ['nope()', 'unknown-function'],
  ['abs()', 'invalid-arity'],
  ['abs(`1`, `2`)', 'invalid-arity'],
  ['not_null()', 'invalid-arity'],
  ["abs('x')", 'invalid-type'],
  ['max(`[1, "a"]`)', 'invalid-type'],
  ['length(`5`)', 'invalid-type'],
  ['sort_by(`[{"a": true}]`, &a)', 'invalid-type'],
  ['sort_by(`[{"a": 1}, {"a": "x"}]`, &a)', 'invalid-type'],
  ['foo.', 'syntax'],
  ['.foo', 'syntax'],
  ['foo..bar', 'syntax'],
  ['`abc', 'syntax'],
  ['"abc', 'syntax'],
  ['`not json`', 'syntax'],
  ['@``', 'syntax'],
  ['"abs"(`1`)', 'syntax'],
  ['users[?active', 'syntax'],
  ['a b', 'syntax'],
  ['foo[8:2:0]', 'invalid-value']
];
for (const [expression, code] of errorCases) {
  assert.throws(() => C.search({}, expression), (error) => error.code === code,
    'error code for ' + JSON.stringify(expression));
}
assert.throws(() => C.search({}, "abs('x')"), /abs\(\) expects a number, but received a string\./);
assert.throws(() => C.search({}, 'abs()'), /abs\(\) takes 1 argument, but 0 were given\./);
assert.throws(() => C.search({}, 'nope()'), (error) => error.message === 'Unknown function: nope().');
assert.throws(() => C.search({}, 'foo.'), /syntax error at position 4/);
assert.throws(() => C.search({}, '`abc'), /unclosed quote or backtick at position 0/);

// ---- Documents, expressions and results have documented limits.
assert.throws(() => C.query('', 'a'), (error) => error.code === 'empty-json'
  && error.message === 'Paste a JSON document first.');
assert.throws(() => C.query('{}', ''), (error) => error.code === 'empty-expression'
  && error.message === 'Enter a JMESPath expression.');
assert.throws(() => C.query('{"a": }', 'a'), (error) => error.code === 'invalid-json'
  && error.message === 'The document is not valid JSON.');
assert.throws(() => C.query('{"a": 1,}', 'a'), (error) => error.code === 'invalid-json');
const tooBig = '{"t":"' + 'x'.repeat(200000) + '"}';
assert.ok(tooBig.length > 200000);
assert.throws(() => C.query(tooBig, 't'), (error) => error.code === 'json-too-large'
  && error.message === 'The document is over 200000 characters; paste a smaller one.');
const exactly = '{"t":"' + 'x'.repeat(200000 - 8) + '"}';
assert.equal(exactly.length, 200000, 'the document limit is inclusive');
assert.equal(C.query(exactly, 'length(t)').json, '199992');
assert.throws(() => C.query('{}', 'a'.repeat(401)), (error) => error.code === 'expression-too-long'
  && error.message === 'The expression is over 400 characters.');
assert.equal(C.query('{}', 'a'.repeat(400).slice(0, 400)).json, 'null', 'a 400-character expression parses');
const longText = JSON.stringify({ text: 'y'.repeat(21000) });
const clipped = C.query(longText, 'text');
assert.equal(clipped.truncated, true);
assert.equal(clipped.json.length, 20000);
assert.equal(clipped.headline.length, 120, 'the headline shortens a long scalar');
assert.equal(clipped.sub, 'the expression returns a string of 21000 characters');
assert.equal(C.query('{"a": 1}', 'a').headline, '1');
assert.equal(C.query('{"a": "x"}', 'a').headline, '"x"');
assert.equal(C.query('{"a": true}', 'a').headline, 'true');
assert.equal(C.query('{"a": null}', 'a').headline, 'null');
assert.equal(C.query('{"a": null}', 'a').sub, 'the expression returns null');
assert.equal(C.query('{"a": [1]}', 'a[*]').headline, '1 item');
assert.equal(C.query('{"a": [1]}', 'a[*]').sub, 'the expression returns an array of 1 item');
assert.equal(C.query('{"a": {"b": 1}}', 'a').headline, '1 key');
assert.equal(C.query('{"a": {"b": 1}}', 'a').sub, 'the expression returns an object with 1 key');
assert.equal(C.query('{"a": "✓✓"}', 'a').sub, 'the expression returns a string of 2 characters');
assert.equal(C.query('{"a": 2}', 'a').sub, 'the expression returns a number');
assert.equal(C.query('{"a": false}', 'a').sub, 'the expression returns a boolean');

// ---- Page contract: one h1, labelled controls, a live result and no remote assets.
assert.equal((html.match(/<h1>/g) || []).length, 1, 'one h1');
for (const id of ['example', 'json', 'expression']) {
  assert.ok(html.includes(`id="${id}"`), `input ${id} exists`);
  assert.ok(new RegExp(`<label for="${id}">`).test(html), `label for ${id}`);
}
assert.equal((html.match(/<option value=/g) || []).length, 4, 'four examples');
assert.ok(/id="out"[^>]*aria-live="polite"/.test(html), 'the result is announced');
assert.ok(/id="err" role="alert"/.test(html), 'the error is an alert');
assert.ok(html.includes('min-height:44px'), 'controls keep a 44 px touch target');
assert.ok(!/https?:\/\/(?!www\.w3\.org\/2000\/svg)/.test(html), 'no remote assets or links in the page');
assert.ok(html.includes('<script src="/assets/app.js"></script>'), 'the shared shell loads');
assert.ok(!/onclick=/.test(html), 'no inline event handlers');
assert.equal((html.match(/<div class="tool-header">/g) || []).length, 1, 'one tool header');
assert.ok(!/class="back"/.test(html), 'the shell injects the breadcrumb, so the page adds no back link');
assert.ok(fs.existsSync(path.join(root, 'frontend/assets/tool-meta', slug + '.json')), 'tool metadata generated');
const meta = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-meta', slug + '.json'), 'utf8'));
assert.equal(meta.slug, slug);
assert.equal(meta.category, 'Developer');
assert.equal(meta.testCaseCount, 81, 'the metadata carries every catalog case');
assert.equal(meta.guidance, record.guidance, 'the metadata mirrors the record guidance');
assert.ok(meta.related.length >= 3, 'related tools are generated for the neighbourhood');
