/* mustache template renderer: catalog fixtures, the official spec suites and page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const slug = 'mustache-template-renderer';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* mustache-core:start */';
const endMarker = '/* mustache-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const sandbox = {module: {}};
vm.createContext(sandbox);
vm.runInContext(html.slice(start, end + endMarker.length) + '\nmodule.exports = MustacheCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const records = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(records.length, 1, 'catalog must contain exactly one Mustache template renderer');
const record = records[0];
assert.equal(record.name, 'Mustache Template Renderer');
assert.equal(record.category, 'Developer');
assert.equal(record.subcategory, 'Generation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.legacyCategory, null);
assert.equal(new Set(record.tags).size, record.tags.length);
assert.equal(new Set(record.aliases).size, record.aliases.length);
assert.ok(record.method.length > 1200, 'method documents the grammar, lookup, limits and the spec replay');
assert.equal(record.sources.length, 2);
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\/(mustache\.github\.io\/mustache\.5\.html|github\.com\/mustache\/spec)$/);
}
assert.equal(record.testCases.length, 43);
assert.equal(record.testCases.filter((t) => t.kind === 'golden').length, 21);
assert.equal(record.testCases.filter((t) => t.kind === 'boundary').length, 9);
assert.equal(record.testCases.filter((t) => t.kind === 'validation').length, 13);
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2893, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Developer').length, 84, 'Developer count');

function failure(input) {
  try { C.render(input); } catch (error) { return error.message; }
  return null;
}

// Every catalog case replays against the page core.
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const result = C.render(testCase.input);
  const expected = testCase.expected;
  for (const key of ['output', 'characters', 'lines']) {
    assert.equal(result[key], expected[key], `${testCase.name}: ${key}`);
  }
  if (expected.partials !== undefined) assert.deepEqual(Array.from(result.partials), expected.partials, testCase.name + ': partials');
  if (expected.tags !== undefined) assert.deepEqual(Object.assign({}, result.tags), expected.tags, testCase.name + ': tags');
  assert.equal(result.truncated, false, testCase.name + ': not truncated');
}

// The official mustache/spec core suites are the oracle: 136 cases across six files.
const fixture = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/mustache_spec.json'), 'utf8'));
const suites = {comments: 12, delimiters: 14, interpolation: 42, inverted: 22, partials: 12, sections: 34};
let replayed = 0;
for (const [file, tests] of Object.entries(fixture.files)) {
  assert.equal(tests.length, suites[file], `${file} case count`);
  for (const test of tests) {
    const result = C.render({
      template: test.template,
      data: JSON.stringify(test.data),
      partials: JSON.stringify(test.partials || {})
    });
    assert.equal(result.output, test.expected, `${file} / ${test.name}`);
    replayed += 1;
  }
}
assert.equal(replayed, 136, 'every spec case replayed');

// Independent invariants: escaping, lookup precedence, standalone whitespace and partial rules.
assert.equal(C.render({template: '{{v}}', data: '{"v": "& < > \\" \' /"}', partials: ''}).output, '&amp; &lt; &gt; &quot; &#39; /');
assert.equal(C.render({template: '{{{v}}} {{&v}}', data: '{"v": "<i>&</i>"}', partials: ''}).output, '<i>&</i> <i>&</i>');
assert.equal(C.render({template: '{{a.b}}', data: '{"a.b": "c"}', partials: ''}).output, '', 'dotted names are never single keys');
assert.equal(C.render({template: '{{a.b}}', data: '{"a.b": "c", "a": {"b": "d"}}', partials: ''}).output, 'd', 'dotted lookup beats a literal dotted key');
assert.equal(C.render({template: '{{#a}}{{b}}{{/a}}', data: '{"a": {"b": "inner"}}', partials: ''}).output, 'inner');
assert.equal(C.render({template: '{{#a}}{{b}}{{/a}}', data: '{"a": {}, "b": "outer"}', partials: ''}).output, 'outer', 'missing part falls back for a single name');
assert.equal(C.render({template: '{{#a}}{{b.c}}{{/a}}', data: '{"a": {"b": {}}, "b": {"c": "ERROR"}}', partials: ''}).output, '', 'retained parts do not fall back');
assert.equal(C.render({template: '{{#items}}{{@index}}{{name}}{{/items}}', data: '{"items": [{"name": "a"}]}', partials: ''}).output, 'a', 'an unknown name renders empty');
assert.equal(C.render({template: '  {{#b}}\nX\n  {{/b}}\n', data: '{"b": true}', partials: ''}).output, 'X\n', 'indented standalone block tags are removed');
assert.equal(C.render({template: 'a\n  {{! note }}\nb', data: '{}', partials: ''}).output, 'a\nb', 'standalone comment lines vanish');
assert.equal(C.render({template: 'a {{! note }}\nb', data: '{}', partials: ''}).output, 'a \nb', 'inline comments keep the line');
assert.equal(C.render({template: '{{>row}}', data: '{"x": 1}', partials: '{"row": "{{x}}"}'}).output, '1');
assert.equal(C.render({template: 'a{{>missing}}b', data: '{}', partials: ''}).output, 'ab', 'a missing partial renders nothing');
assert.equal(C.render({template: '{{>inc}}|{{value}}', data: '{"value": "v"}', partials: '{"inc": "{{= | | =}}|value|"}'}).output, 'v|v', 'a delimiter change in a partial does not leak to its parent');
assert.equal(C.render({template: '{{>p}}', data: '{}', partials: '{"p": "a\\nb\\n"}'}).output, 'a\nb\n');
assert.equal(C.render({template: '{{#o}}{{.}}{{/o}}', data: '{"o": {"k": 1}}', partials: ''}).output, '{&quot;k&quot;:1}', 'an object value interpolates as escaped JSON');
assert.equal(C.render({template: '{{#n}}{{.}}{{/n}}', data: '{"n": false}', partials: ''}).output, '', 'false sections do not render');

// Limits and refusals that do not belong in the catalog.
assert.equal(failure({template: 'a'.repeat(100001), data: '{}'}), 'The template is over 100000 characters; paste a shorter one.');
assert.equal(failure({template: '{{a}}', data: '"' + 'a'.repeat(200001) + '"'}), 'The data is over 200000 characters; paste smaller data.');
assert.equal(failure({template: '{{>r}}', data: '{}', partials: JSON.stringify({r: 'x'.repeat(100001)})}), 'The partials are over 100000 characters in total.');
assert.equal(failure({template: '{{>loop}}', data: '{}', partials: '{"loop": "{{>loop}}"}'}), 'The partials nest more than 64 levels deep.');
assert.equal(failure({template: '{{#a}}{{#b}}{{/a}}{{/b}}', data: '{}'}), 'The closing tag {{/a}} does not match the open section {{#b}}.');
assert.equal(failure({template: '{{=a b}}', data: '{}'}), 'The set-delimiter tag at position 0 must name two non-empty delimiters without =.');
assert.equal(failure({template: 'x{{#}}y', data: '{}'}), 'A tag has no name at position 1.');
assert.equal(C.render({template: '{{a}}', data: '{}', partials: ''}).partials.length, 0);
assert.equal(C.render({template: '{{a}}', data: '{}', partials: '   '}).output, '', 'blank partials mean none');

// Output cap: a short template over a list can cross 100000 characters.
const bigItems = Array.from({length: 20000}, (_, i) => i);
const capped = C.render({template: '{{#list}}aaaaaaaaaa{{/list}}', data: JSON.stringify({list: bigItems}), partials: ''});
assert.equal(capped.characters, 100000);
assert.equal(capped.truncated, true);
assert.equal(capped.output.length, 100000);

// Page contract: shared shell, keyboard-submittable form, accessible output and no foreign runtime.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|WebSocket/.test(html));
assert.ok(!/<script[^>]+src="https?:/i.test(html));
assert.ok(!/<link[^>]+href="https?:/i.test(html));
assert.ok(!/on(?:click|input|change|submit|keydown)=/i.test(html));
assert.ok(!/\beval\s*\(|new\s+Function\b|innerHTML/.test(html));
assert.ok(html.includes('<form id="mu-form" novalidate>'));
assert.ok(html.includes('type="submit"'));
assert.ok(html.includes('role="status" aria-live="polite"'));
assert.ok(html.includes('role="alert" aria-live="polite"'));
assert.ok(html.includes('id="out"'));
assert.ok(html.includes('/assets/app.js') && html.includes('/assets/style.css'));
for (const id of ['template', 'data', 'partials', 'example', 'reset', 'err', 'out']) {
  assert.ok(html.includes('id="' + id + '"'), 'missing id ' + id);
}
for (const id of ['template', 'data', 'partials', 'example']) {
  assert.ok(html.includes('for="' + id + '"'), 'missing label ' + id);
}

// The textareas and the replayable core defaults must agree.
function textareaValue(id) {
  const at = html.indexOf('<textarea id="' + id + '"');
  assert.ok(at > -1, 'textarea present: ' + id);
  const open = html.indexOf('>', at) + 1;
  return html.slice(open, html.indexOf('</textarea>', open));
}
assert.equal(textareaValue('template'), C.DEFAULTS.template);
assert.equal(textareaValue('data'), C.DEFAULTS.data);
assert.equal(textareaValue('partials'), C.DEFAULTS.partials);
const defaults = C.render({});
assert.equal(defaults.output, 'Hello Ada,\n\n- Cable: 4.5 x 2\n- Adapter: 12 x 1\n\nTotal: 21 EUR');
assert.equal(defaults.lines, 6);
assert.equal(defaults.characters, 61);
assert.equal(C.render(C.EXAMPLES.escaping).output, 'Escaped:   &lt;b&gt;Q&amp;A&lt;/b&gt;\nRaw:       <b>Q&A</b>\nAmpersand: <b>Q&A</b>');
assert.equal(C.render(C.EXAMPLES.partials).output, 'Order A-1024\n- Cable x 2\n- Adapter x 1\n');
assert.equal(C.render(C.EXAMPLES.delimiters).output, 'Hello Ada!\n[a][b]');
console.log('mustache-template-renderer: 43 catalog cases, ' + replayed + ' spec cases across six suites, limits and page contract passed');
