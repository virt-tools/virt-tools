/* Regression checks for the XPath Query Tester: the catalog cases, XPath 1.0 semantics
   on the parts the page implements, the XML reader, the refusals and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'xpath-query-tester';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* xpath-core:start */');
const end = html.indexOf('/* xpath-core:end */');
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + '/* xpath-core:end */'.length);
assert.ok(!/document\.|window\.|fetch\(|localStorage|XMLHttpRequest/.test(core),
  'the core stays free of DOM, storage and network access');

const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = XpathCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'XPath Query Tester');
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
for (const phrase of ['own XPath 1.0 evaluator', 'CDATA', 'namespace prefix is matched as written',
  'document order', 'implementation-defined', 'first 50 matches', 'refused by name']) {
  assert.ok(record.method.includes(phrase), 'method names ' + phrase);
}
assert.ok(record.guidance && record.guidance.length > 200 && record.guidance.length < 520,
  'the guidance is written out and stays short');
assert.ok(!/bearer|feedback/i.test(JSON.stringify(record)), 'no feedback identifiers');
assert.equal(record.sources.length, 2);
assert.ok(record.sources.some((source) => source.url === 'https://www.w3.org/TR/1999/REC-xpath-19991116/'),
  'the XPath 1.0 Recommendation is cited');
assert.ok(record.sources.some((source) => source.url === 'https://www.w3.org/TR/xml/'),
  'the XML 1.0 Recommendation is cited');
assert.ok(record.sources.every((source) => source.title.length > 40 && /^https:\/\//.test(source.url)),
  'every source carries a title and a URL');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'golden').length, 10);
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'boundary').length, 8);
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'validation').length, 9);

// ---- Uniqueness: one record, one page, and nothing else claims XPath.
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1);
assert.equal(catalog.tools.filter((tool) => tool.name === record.name).length, 1);
const rivals = catalog.tools.filter((tool) => /xpath/i.test(
  [tool.slug, tool.name, tool.description, (tool.tags || []).join(' '), (tool.aliases || []).join(' ')].join(' ')));
assert.deepEqual(rivals.map((tool) => tool.slug), [slug], 'only the new record runs an XPath query');
for (const tag of ['xpath']) {
  const owners = catalog.tools.filter((tool) => (tool.tags || []).includes(tag));
  assert.deepEqual(owners.map((tool) => tool.slug), [slug], tag + ' belongs to this tool alone');
}

// ---- Catalog totals and the Developer count.
assert.equal(catalog.tools.length, 3051, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, 2789, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Developer').length, 79, 'Developer count');

// ---- Every catalog case replays against the page core.
for (const testCase of record.testCases) {
  const label = testCase.name;
  const want = testCase.expected;
  const input = testCase.input || {};
  if (want.error) {
    assert.throws(() => C.query(input.xml, input.expression), (error) => {
      assert.equal(error.message, want.error, `${label}: wrong refusal`);
      return true;
    }, `${label}: expected a refusal`);
    continue;
  }
  const result = C.query(input.xml, input.expression);
  assert.equal(result.resultType, want.resultType, `${label}: result type`);
  if (want.count === undefined) {
    assert.equal(result.value, want.value, `${label}: scalar value`);
    assert.equal(result.count, null, `${label}: a scalar has no count`);
    continue;
  }
  assert.equal(result.count, want.count, `${label}: count`);
  assert.deepEqual(Array.from(result.nodes, (node) => node.path), want.paths, `${label}: paths`);
  assert.deepEqual(Array.from(result.nodes, (node) => node.type), want.types, `${label}: node types`);
  assert.deepEqual(Array.from(result.nodes, (node) => node.value.replace(/\s+/g, ' ').trim()), want.values,
    `${label}: node values`);
}

// ---- The shipped sample parses and queries cleanly, and the markup starts from it.
const baseline = C.query();
assert.equal(baseline.count, 1, 'the default query selects one title');
assert.equal(baseline.nodes[0].path, '/library/book[2]/title');
assert.match(html, new RegExp(`<textarea id="xml"[^>]*></textarea>`), 'the textarea is filled from the core defaults');
assert.ok(C.DEFAULTS.xml.includes('<book id="b2"'), 'the default document is the library sample');

// ---- Predicate scope: a step predicate applies per context node, a filter applies to the set.
const grouped = '<r><g><b>1</b><b>2</b></g><g><b>3</b><b>4</b></g></r>';
assert.equal(C.query(grouped, '//b[1]').count, 2, '//b[1] is the first b of each g');
assert.equal(C.query(grouped, '(//b)[1]').count, 1, '(//b)[1] is the first b of the document');
assert.equal(C.query(grouped, '//b[last()]').count, 2, 'last() counts within each context');
assert.deepEqual(Array.from(C.query(grouped, '(//b)[1]/text()').nodes, (node) => node.value), ['1']);

// ---- Document order is independent of how the two sides of a union are written.
const forward = Array.from(C.query(null, '//tag[1] | //author[1]').nodes, (node) => node.path);
const backward = Array.from(C.query(null, '//author[1] | //tag[1]').nodes, (node) => node.path);
assert.deepEqual(forward, backward, 'a union is reported in document order either way');
assert.equal(new Set(forward).size, forward.length, 'a union does not repeat a node');
for (let index = 1; index < forward.length; index++) {
  assert.ok(forward[index - 1] !== forward[index], 'adjacent matches differ');
}

// ---- Node types and paths.
const ids = C.query(null, '//@id');
assert.equal(ids.count, 3);
assert.ok(ids.nodes.every((node) => node.type === 'attribute'), 'the attribute axis yields attribute nodes');
assert.deepEqual(Array.from(ids.nodes, (node) => node.path),
  ['/library/book[1]/@id', '/library/book[2]/@id', '/library/book[3]/@id']);
const textNodes = C.query(null, '//text()');
assert.ok(textNodes.nodes.every((node) => node.type === 'text' && /^\/.*\/text\(\)\[\d+\]$/.test(node.path)),
  'text nodes report their own index');
const elements = C.query(null, '//*');
assert.equal(elements.count, C.query(null, 'count(//*)').value * 1, '//* and count(//*) agree');
assert.equal(new Set(elements.nodes.map((node) => node.path)).size, elements.nodes.length, 'paths are unique');
assert.equal(elements.nodes[0].path, '/library', 'the root element has no index');

// ---- The XML reader: entities, character references, CDATA, doctype, declaration, comments.
const reader = C.query('<?xml version="1.0"?><!DOCTYPE r SYSTEM "x.dtd"><r a="1 &amp; 2"><t>x &lt; y &#65;&#x42;</t>' +
  '<c><![CDATA[a < b && c]]></c><!-- dropped --><n/></r>', '//r/@a');
assert.equal(C.query('<?xml version="1.0"?><r a="1 &amp; 2"/>', '//@a').nodes[0].value, '1 & 2');
assert.equal(reader.nodes[0].value, '1 & 2', 'entities decode in attribute values');
assert.equal(C.query('<r><t>x &lt; y &#65;&#x42;</t></r>', '//t/text()').nodes[0].value, 'x < y AB',
  'character references decode');
assert.equal(C.query('<r><c><![CDATA[a < b && c]]></c></r>', '//c/text()').nodes[0].value, 'a < b && c',
  'CDATA becomes text');
assert.equal(C.query('<r><!-- dropped --><n/></r>', 'count(//node())').value, '2',
  'comments are not part of the tree (the element and its text child)');
assert.throws(() => C.query('<r>&nope;</r>', '//r'), /entity reference is not supported/);
assert.equal(C.query('<r><a/><a/></r>', 'count(//a)').value, '2', 'self-closing elements parse');
assert.equal(C.query('<r><a/><a/></r>', '//a[2]/..').nodes[0].name, 'r', 'self-closing siblings index');

// ---- Conversions and arithmetic follow the specification.
assert.equal(C.query(null, 'string(//missing)').value, '');
assert.equal(C.query(null, 'boolean(//missing)').value, 'false');
assert.equal(C.query(null, 'boolean(//book)').value, 'true');
assert.equal(C.query(null, '1 div 4').value, '0.25');
assert.equal(C.query(null, '5 mod 2').value, '1');
assert.equal(C.query(null, 'round(-2.5)').value, '-2');
assert.equal(C.query(null, 'floor(2.9) + ceiling(0.2)').value, '3');
assert.equal(C.query(null, "substring('abcdef', 2, 3)").value, 'bcd');
assert.equal(C.query(null, "normalize-space('  a   b  ')").value, 'a b');
assert.equal(C.query(null, "translate('abc', 'b', 'B')").value, 'aBc');
assert.equal(C.query(null, "concat('a', 'b', 'c')").value, 'abc');
assert.equal(C.query(null, "string-length('abc')").value, '3');
assert.equal(C.query(null, 'number(//price[1])').value, '9.99');

// ---- Refusals name what is missing instead of guessing.
const refusals = [
  ['', 'Enter an XPath expression.'],
  ['following::x', 'The axis is not supported by this page. (following)'],
  ['reverse(//a)', 'The function is not supported by this page. (reverse)'],
  ['comment()', 'The node test is not supported by this page. (comment())']
];
for (const [expression, message] of refusals) {
  assert.throws(() => C.query(null, expression), (error) => error.message === message,
    'refusal for ' + JSON.stringify(expression));
}
assert.throws(() => C.query('', '//a'), /Paste an XML document first/);
assert.throws(() => C.query('<a><b></a>', '//a'), /closing tag does not match/);
assert.throws(() => C.query('<a/><b/>', '//a'), /more than one root element/);
assert.throws(() => C.query(null, '//' + 'a'.repeat(401)), /over 400 characters/);

// ---- Page contract: one h1, labelled controls, a live result and no remote assets.
assert.equal((html.match(/<h1>/g) || []).length, 1, 'one h1');
for (const id of ['xml', 'expression']) {
  assert.ok(html.includes(`id="${id}"`), `input ${id} exists`);
  assert.ok(new RegExp(`<label for="${id}">`).test(html), `label for ${id}`);
}
assert.ok(/id="out"[^>]*aria-live="polite"/.test(html), 'the result is announced');
assert.ok(/id="err" role="alert"/.test(html), 'the error is an alert');
assert.ok(html.includes('min-height:44px'), 'controls keep a 44 px touch target');
assert.ok(!/https?:\/\/(?!www\.w3\.org\/2000\/svg)/.test(html), 'no remote assets or links in the page');
assert.ok(html.includes('<script src="/assets/app.js"></script>'), 'the shared shell loads');
assert.ok(!/onclick=/.test(html), 'no inline event handlers');
assert.equal((html.match(/<div class="tool-header">/g) || []).length, 1, 'one tool header');
assert.ok(!/class="back"/.test(html), 'the shell injects the breadcrumb, so the page adds no back link');
assert.ok(fs.existsSync(path.join(root, 'frontend/assets/tool-meta', slug + '.json')), 'tool metadata generated');
