/* Regression checks for the HTTP Structured Field core: every catalog vector,
   independent RFC 9651 examples, byte-level oracles from node's own base64 and
   UTF-8 decoders, round-trip idempotence, and the page's offline contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'http-structured-field-parser';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* structured-field-core:start */';
const endMarker = '/* structured-field-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'structured field core markers missing');
const core = html.slice(start, end + endMarker.length);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = StructuredFieldCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const parse = (value, type) => plain(C.parse(value, type));
const failure = (value, type) => {
  try { C.parse(value, type); } catch (error) { return error.message; }
  return null;
};

// ---- RFC 9651 examples, transcribed from the document, not from the page.
{
  const list = parse('sugar, tea, rum', 'list');
  assert.equal(list.canonical, 'sugar, tea, rum');
  assert.deepEqual(list.types, ['token']);
  assert.equal(list.items, 3);

  const lists = parse('("foo" "bar"), ("baz"), ("bat" "one"), ()', 'list');
  assert.equal(lists.count, 4, 'four members in the section 3.1.1 example');
  assert.equal(lists.items, 5, 'two plus one plus two plus none');
  assert.equal(lists.canonical, '("foo" "bar"), ("baz"), ("bat" "one"), ()');

  const params = parse('abc;a=1;b=2; cde_456, (ghi;jk=4 l);q="9";r=w', 'list');
  assert.equal(params.canonical, 'abc;a=1;b=2;cde_456, (ghi;jk=4 l);q="9";r=w',
    'the section 3.1.2 example keeps cde_456 as a third parameter and drops the space after each semicolon');
  assert.equal(params.params, 6, 'a, b and cde_456, then jk, then q and r');

  const booleans = parse('a=?0, b, c; foo=bar', 'dictionary');
  assert.equal(booleans.canonical, 'a=?0, b, c;foo=bar', 'true members and parameters stay bare');
  assert.equal(booleans.rows[1].value, '?1', 'the model still holds Boolean true for b');

  const mixed = parse('rating=1.5, feelings=(joy sadness)', 'dictionary');
  assert.equal(mixed.canonical, 'rating=1.5, feelings=(joy sadness)');
  assert.deepEqual(mixed.types, ['decimal', 'inner list', 'token']);

  const nested = parse('a=(1 2), b=3, c=4;aa=bb, d=(5 6);valid', 'dictionary');
  assert.equal(nested.canonical, 'a=(1 2), b=3, c=4;aa=bb, d=(5 6);valid');
  assert.equal(nested.items, 6);
  assert.equal(nested.rows[0].kids.length, 2, 'the inner list exposes its two items');

  const item = parse('42', 'item');
  assert.equal(item.canonical, '42');
  assert.equal(item.count, 1);
  assert.equal(item.rows[0].type, 'integer');
}

// ---- Byte-level oracles that do not reuse the core's own encoders.
{
  const binary = parse(':aGVsbG8=:', 'item');
  const bytes = binary.rows ? null : null;
  void bytes;
  const decoded = C.parseValue(':aGVsbG8=:', 'item').value;
  assert.equal(Buffer.from(decoded.v).toString('utf8'), 'hello', 'base64 decodes to hello');
  assert.equal(decoded.v.length, 5);

  const unpadded = C.parseValue(':aGVsbG8:', 'item').value;
  assert.equal(Buffer.from(unpadded.v).toString('utf8'), 'hello', 'padding is synthesized');
  assert.equal(parse(':aGVsbG8:', 'item').canonical, ':aGVsbG8=:', 'serialization re-pads');

  const display = parse('%"f%c3%bcr"', 'item');
  assert.equal(display.rows[0].text, 'f\u00fcr', 'percent-escaped UTF-8 decodes to f\u00fcr');
  assert.equal(Buffer.from([0x66, 0xc3, 0xbc, 0x72]).toString('utf8'), display.rows[0].text,
    'node decodes the same byte string');
  assert.equal(display.canonical, '%"f%c3%bcr"', 'escapes serialize back in lowercase hex');
  assert.equal(parse('%"f%c3%bcr"', 'item').bytes, 11);

  const date = parse('@1659578233', 'item');
  assert.equal(date.canonical, '@1659578233');
  assert.equal(new Date(Number(1659578233) * 1000).toISOString(), '2022-08-04T01:57:13.000Z',
    'the published date vector is 2022-08-04T01:57:13Z');

  const escaped = parse('"foo \\"bar\\""', 'item');
  assert.equal(escaped.rows[0].value, '"foo \\"bar\\""', 'a quote stays escaped in the canonical form');
  const unescaped = C.parseValue('"foo \\"bar\\""', 'item').value;
  assert.equal(unescaped.v, 'foo "bar"', 'the string value holds the unescaped quote');
}

// ---- Independent structure checks: counts, types and ASCII output.
{
  const parsed = parse('a=1, b=(2 3);x, c="four"', 'dictionary');
  assert.equal(parsed.count, 3);
  assert.equal(parsed.items, 4, 'one integer, two inner items and one string');
  assert.equal(parsed.params, 1);
  assert.equal(parsed.bytes, parsed.canonical.length, 'the byte count is the canonical length');
  assert.ok(/^[\x20-\x7e]*$/.test(parsed.canonical), 'canonical output is printable ASCII');
  assert.deepEqual(parsed.types, ['integer', 'inner list', 'string']);
  assert.equal(parsed.rows[1].key, 'b');
  assert.equal(parsed.rows[1].value, '(2 3)');
  assert.equal(parsed.rows[1].params, ';x');
  assert.equal(parsed.rows[2].value, '"four"');
  assert.equal(parsed.rows[2].type, 'string');
  assert.equal(parse('', 'dictionary').count, 0, 'an empty value is an empty dictionary');
  assert.equal(parse('   ', 'list').count, 0, 'spaces are dropped before the empty list');
  assert.equal(parse('1;a', 'item').rows[0].params, ';a');
  assert.equal(parse('1;a', 'item').types.length, 1, 'parameters do not add a type');
}
{
  // Idempotence on a mixed value with every scalar type.
  const value = 'a=1, b=1.5, c="s", d=tok, e=:aGVsbG8=:, f=?0, g=@0, h=%"x", i=(1 2);p';
  const once = parse(value, 'dictionary').canonical;
  const twice = parse(once, 'dictionary').canonical;
  assert.equal(twice, once, 'the canonical form is a fixed point');
  assert.equal(parse(value, 'dictionary').count, 9);
}
{
  // A line break is refused because field lines must be combined by the caller.
  assert.match(failure('a=1\nb=2', 'dictionary'), /line break/);
  assert.match(failure('a=1\r\nb=2', 'dictionary'), /line break/);
  assert.equal(failure('a=1', 'map'), 'Choose a field type: dictionary, list or item.');
}

// ---- Every case recorded in the catalog must agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'HTTP Structured Field Parser');
assert.equal(record.category, 'Security');
assert.equal(record.subcategory, 'Analysis & validation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.equal(record.legacyCategory, null);
assert.equal(record.icon, '\u{1F9FE}');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are unique');
assert.ok(record.tags.includes('structured-field'));
assert.ok(record.tags.includes('rfc-9651'));
assert.ok(record.aliases.includes('Structured Field Parser'));
assert.ok(record.aliases.includes('SFV Parser'));
assert.ok(record.method.length > 1200, 'the method documents the model and its limits');
for (const phrase of ['RFC 9651', 'canonical form', 'display strings', 'last value wins', 'line break']) {
  assert.ok(record.method.includes(phrase), 'method states ' + phrase);
}
assert.equal(record.sources.length, 3, 'sources are cited');
for (const source of record.sources) assert.match(source.url, /^https:\/\//);
assert.ok(record.sources.some((source) => source.title.includes('RFC 9651')));
assert.ok(record.sources.some((source) => source.title.includes('IANA')));
assert.ok(record.sources.some((source) => source.title.includes('structured-field-tests')));
assert.equal(catalog.tools.length, 2871, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2610, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Security').length, 71, 'Security count');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'one record');
assert.equal(catalog.tools.filter((tool) => tool.name === record.name).length, 1, 'one name');
assert.equal(catalog.tools.filter((tool) => (tool.tags || []).includes('structured-field')).length, 1,
  'one structured-field tag');
assert.equal(catalog.tools.filter((tool) => (tool.aliases || []).includes('SFV Parser')).length, 1,
  'one SFV alias');
const meta = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-meta', slug + '.json'), 'utf8'));
assert.equal(meta.slug, slug, 'generated meta names the tool');

function near(actual, expected, where) {
  assert.ok(Math.abs(actual - expected) <= 1e-9, `${where}: ${actual} != ${expected}`);
}
function compare(actual, expected, where) {
  if (Array.isArray(expected)) {
    assert.ok(Array.isArray(actual), where + ': not an array');
    assert.equal(actual.length, expected.length, where + ': length');
    expected.forEach((item, index) => compare(actual[index], item, where + '[' + index + ']'));
    return;
  }
  if (expected && typeof expected === 'object') {
    assert.ok(actual && typeof actual === 'object', where + ': not an object');
    for (const key of Object.keys(expected)) compare(actual[key], expected[key], where + '.' + key);
    return;
  }
  if (typeof expected === 'number') { near(actual, expected, where); return; }
  assert.deepEqual(actual, expected, where);
}

assert.equal(record.testCases.length, 41, 'catalog case count');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'golden').length, 12);
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'boundary').length, 9);
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'validation').length, 20);
for (const testCase of record.testCases) {
  const { type, value } = testCase.input;
  if (testCase.kind === 'validation') {
    assert.equal(failure(value, type), testCase.expected.error, testCase.name);
    continue;
  }
  compare(parse(value, type), testCase.expected, testCase.name);
  const once = parse(value, type).canonical;
  assert.equal(parse(once, type).canonical, once, testCase.name + ': canonical form is stable');
}

// ---- Page contract: accessible, offline and free of inline handlers.
assert.ok(html.includes('<title>HTTP Structured Field Parser — Virtual Tools</title>'));
assert.ok(/<h1>HTTP Structured Field Parser<\/h1>/.test(html));
assert.ok(html.includes('/assets/theme-init.js'), 'the theme is applied before paint');
assert.ok(html.includes('/assets/style.css'), 'the shared stylesheet is used');
assert.ok(html.includes('/assets/app.js'), 'the shared header is loaded');
assert.ok(html.includes('@media(max-width:380px)'), 'the layout reflows for phones');
assert.ok(html.includes('min-height:44px'), 'controls keep a 44 px target');
assert.ok(/<form id="sf-form" novalidate>/.test(html));
for (const id of ['field-type', 'value']) {
  assert.ok(html.includes('for="' + id + '"'), `label for ${id}`);
  assert.ok(html.includes('id="' + id + '"'), `control ${id}`);
}
assert.ok(/<button class="primary" type="submit">/.test(html), 'the parse button submits');
assert.ok(/<button type="button" id="reset">/.test(html), 'reset is a plain button');
assert.ok(/id="error" class="error" role="alert"/.test(html), 'the error line is live');
assert.ok(/aria-live="polite"/.test(html), 'the result block is announced');
assert.ok(/id="results" class="results" aria-label="Parsed field" hidden/.test(html), 'results start hidden');
assert.ok(!/\son(click|change|input|submit|load)=/.test(html), 'no inline event handlers');
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|navigator\.sendBeacon/.test(html),
  'the page makes no network or storage calls');
assert.ok(!/<script[^>]+src="https?:/.test(html), 'no third-party scripts');
assert.ok(html.includes('textContent'), 'user text is written with textContent');
assert.ok(!/innerHTML/.test(html), 'no HTML string sinks');
assert.ok(html.includes('RFC 9651') && html.includes('canonical'), 'the page names the standard and the canonical form');
assert.ok(html.includes('nothing is uploaded or stored'), 'the page states its privacy contract');

console.log(slug + ': ' + record.testCases.length + ' catalog cases, the RFC 9651 examples, ' +
  'base64 and UTF-8 oracles, canonical idempotence and the page contract pass');
