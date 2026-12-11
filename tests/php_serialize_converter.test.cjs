/* PHP serialize converter: replay every catalog case, pin the grammar's
   byte-length rule against Buffer.byteLength, and round-trip generated JSON
   through an independent reference encoder. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'php-serialize-converter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* phpserialize-core:start */';
const endMarker = '/* phpserialize-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = { TextEncoder, TextDecoder, BigInt };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nthis.C = PhpSerializeCore;', sandbox);
const C = sandbox.C;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const matches = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(matches.length, 1, 'slug must exist exactly once');
const record = matches[0];
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');

// ---- Catalog record contract.
assert.equal(record.name, 'PHP Serialize Converter');
assert.equal(record.category, 'Encoding');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.legacyCategory, null);
assert.equal(new Set(record.tags).size, record.tags.length, 'duplicate tags');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'duplicate aliases');
assert.ok(record.method.length > 600, 'method must document the grammar and limits');
assert.ok(Array.isArray(record.sources) && record.sources.length >= 1, 'has sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source URL is absolute https');
}
assert.equal(record.testCases.length, 44, 'catalog case count');
assert.equal(record.testCases.filter((t) => t.kind === 'golden').length, 22);
assert.equal(record.testCases.filter((t) => t.kind === 'boundary').length, 5);
assert.equal(record.testCases.filter((t) => t.kind === 'validation').length, 17);

// ---- Catalog totals and the category this tool joins.
assert.equal(catalog.tools.length, 2890, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2629, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Encoding').length, 72, 'Encoding count');

function failure(input) {
  try { C.run(input); } catch (error) { return error.message; }
  return null;
}

for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const result = C.run(testCase.input);
  for (const [field, expected] of Object.entries(testCase.expected)) {
    assert.deepEqual(result[field], expected, testCase.name + ' ' + field);
  }
}

// ---- The page's sample textarea and the core defaults agree.
const sampleStart = html.indexOf('<textarea id="input"');
const sample = html.slice(html.indexOf('>', sampleStart) + 1, html.indexOf('</textarea>', sampleStart));
assert.equal(sample, C.DEFAULT_PHP, 'sample textarea is DEFAULT_PHP');
const decoded = C.run({ mode: 'decode', input: sample });
assert.equal(decoded.output, C.DEFAULT_JSON, 'default sample decodes to DEFAULT_JSON');
assert.equal(C.run({ mode: 'encode', input: C.DEFAULT_JSON }).output, C.DEFAULT_PHP,
  'DEFAULT_JSON re-encodes to DEFAULT_PHP');

// ---- Byte lengths are measured in UTF-8 bytes, not characters.
for (const text of ['\u00e9', 'h\u00e9llo', '\u65e5\u672c\u8a9e', '\ud83d\ude00', 'a\u0000b', 'na\u00efve caf\u00e9']) {
  const encoded = C.run({ mode: 'encode', input: JSON.stringify(text) });
  assert.equal(encoded.output, 's:' + Buffer.byteLength(text, 'utf8') + ':"' + text + '";', 'byte length ' + text);
  assert.equal(C.run({ mode: 'decode', input: encoded.output }).output, JSON.stringify(text), 'unicode round trip');
}

// ---- Independent reference encoder: Buffer.byteLength instead of TextEncoder,
// manual recursion instead of the core's emitters.
function refKey(key) {
  if (/^-?(?:0|[1-9]\d*)$/.test(key) && key !== '-0') {
    const n = Number(key);
    if (Number.isSafeInteger(n)) return 'i:' + key + ';';
  }
  return 's:' + Buffer.byteLength(key, 'utf8') + ':"' + key + '";';
}
function refEncode(value) {
  if (value === null) return 'N;';
  if (typeof value === 'boolean') return value ? 'b:1;' : 'b:0;';
  if (typeof value === 'number') {
    if (Number.isInteger(value) && Math.abs(value) <= 9007199254740991) return 'i:' + value + ';';
    let text = String(value);
    if (!/[.eE]/.test(text)) text += '.0';
    return 'd:' + text.replace('e', 'E') + ';';
  }
  if (typeof value === 'string') return 's:' + Buffer.byteLength(value, 'utf8') + ':"' + value + '";';
  if (Array.isArray(value)) {
    return 'a:' + value.length + ':{' + value.map((item, index) => 'i:' + index + ';' + refEncode(item)).join('') + '}';
  }
  const keys = Object.keys(value);
  if (Object.prototype.hasOwnProperty.call(value, '@class')) {
    const props = Object.keys(value.properties);
    return 'O:' + Buffer.byteLength(value['@class'], 'utf8') + ':"' + value['@class'] + '":' + props.length + ':{'
      + props.map((name) => 's:' + Buffer.byteLength(name, 'utf8') + ':"' + name + '";' + refEncode(value.properties[name])).join('') + '}';
  }
  return 'a:' + keys.length + ':{' + keys.map((name) => refKey(name) + refEncode(value[name])).join('') + '}';
}

// A deterministic value generator: strings with non-ASCII and control bytes,
// integers, floats, booleans, null, nested lists and maps.
function corpus() {
  const strings = ['', 'plain', '\u00e9', 'h\u00e9llo', '\u65e5\u672c\u8a9e', 'line\nbreak', 'nul\u0000byte', 'quote"inside', 'back\\slash'];
  const values = [null, true, false, 0, 1, -1, 42, -7, 9007199254740991, 1.5, -0.25, 1e21];
  const list = [];
  for (let i = 0; i < 40; i += 1) {
    const item = {
      name: strings[i % strings.length],
      count: values[i % values.length],
      flag: i % 2 === 0,
      tags: [strings[(i + 1) % strings.length], values[(i + 3) % values.length]],
      nested: { k: strings[(i + 2) % strings.length], v: i / 8 }
    };
    list.push(item);
  }
  return list;
}

for (const value of corpus()) {
  const json = JSON.stringify(value);
  const encoded = C.run({ mode: 'encode', input: json });
  assert.equal(encoded.output, refEncode(value), 'reference encoder agrees for ' + json.slice(0, 80));
  const back = C.run({ mode: 'decode', input: encoded.output });
  assert.deepEqual(JSON.parse(back.output), value, 'round trip for ' + json.slice(0, 80));
}

// ---- Object encoding follows the @class convention and preserves NUL-mangled names.
const mangled = 'O:7:"Session":1:{s:13:"\u0000Session\u0000user";s:5:"Alice";}';
const mangledOut = C.run({ mode: 'decode', input: mangled });
assert.equal(mangledOut.kind, 'object');
assert.deepEqual(JSON.parse(mangledOut.output), { '@class': 'Session', properties: { '\u0000Session\u0000user': 'Alice' } });
assert.equal(C.run({ mode: 'encode', input: mangledOut.output }).output, mangled, 'mangled name round trip');

// ---- Error offsets are byte offsets, not character offsets.
const prefix = 's:6:"h\u00e9llo";';
assert.equal(failure({ mode: 'decode', input: prefix + 'x' }), 'Trailing data after the value at byte ' + Buffer.byteLength(prefix, 'utf8') + '.');

// ---- The page contract.
assert.ok(/<h1>PHP Serialize Converter<\/h1>/.test(html), 'heading');
assert.ok(/<form id="codec-form" novalidate>/.test(html), 'form');
for (const id of ['input', 'input-label', 'input-help', 'error', 'convert', 'reset', 'empty', 'result',
  'headline', 'summary', 'output', 'output-label', 'copy', 'reverse', 'copy-status', 'decode-mode', 'encode-mode']) {
  assert.ok(html.includes('id="' + id + '"'), 'element id: ' + id);
}
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(!/https?:\/\//.test(html), 'no off-site links or requests');
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'no inline event handlers');

console.log('php-serialize-converter: ' + record.testCases.length + ' catalog cases and reference checks passed');
