/* multipart form-data builder: replays every catalog case against the page core,
   recomputes the wire body and its UTF-8 length independently, and checks the
   boundary rules, the quoted-string escaping, the size limits, the warnings and
   the offline page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'multipart-form-data-builder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* multipart-core:start */';
const endMarker = '/* multipart-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|navigator\.|fetch\(|XMLHttpRequest|WebSocket|sendBeacon|localStorage|sessionStorage/.test(core),
  'the core stays free of DOM, storage and network access');

const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = MultipartCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
assert.equal(catalog.tools.length, 2596, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2335, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Developer').length, 61, 'Developer count');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(record.name, 'Multipart Form-Data Body Builder');
assert.equal(record.category, 'Developer');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.sources.length, 2);
assert.equal(record.sources[0].url, 'https://www.rfc-editor.org/rfc/rfc7578.html');
assert.equal(record.sources[1].url, 'https://www.rfc-editor.org/rfc/rfc2046.html');
assert.ok(record.testCases.length >= 20, 'at least 20 catalog cases');
assert.ok(record.method.includes('Content-Length') && record.method.includes('CRLF'),
  'the method states the byte count and the line endings');

// ---- Replay every catalog case against the page core.
const buildOf = (input) => C.build({ boundary: input.boundary, fields: input.fields });

for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.throws(() => buildOf(testCase.input),
      new RegExp(testCase.expectedError.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
      `${testCase.name} is refused`);
    continue;
  }
  const result = buildOf(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (key === 'warningCount') {
      assert.equal(result.warnings.length, expected, `${testCase.name}: warning count`);
    } else if (Array.isArray(expected)) {
      assert.deepEqual(Array.from(result[key]), expected, `${testCase.name}: ${key}`);
    } else {
      assert.deepEqual(result[key], expected, `${testCase.name}: ${key}`);
    }
  }
}

// ---- Independent recomputation of the wire body from the catalog inputs.
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') continue;
  const delim = '--' + testCase.input.boundary;
  const result = buildOf(testCase.input);
  assert.ok(result.body.startsWith(delim + '\r\n'), `${testCase.name}: first delimiter`);
  assert.ok(result.body.endsWith(delim + '--\r\n'), `${testCase.name}: closing delimiter`);
  const delimiters = result.body.split('\r\n' + delim).length - 1;
  assert.equal(delimiters, result.fieldCount, `${testCase.name}: one CRLF delimiter per part, the close included`);
  assert.equal(result.contentLength, Buffer.byteLength(result.body, 'utf8'), `${testCase.name}: UTF-8 length`);
  const dispositions = result.body.split('Content-Disposition: form-data; name="').length - 1;
  assert.equal(dispositions, result.fieldCount, `${testCase.name}: one disposition header per part`);
  assert.ok(!/[^\r]\n/.test(result.body) && !/\r[^\n]/.test(result.body), `${testCase.name}: every line break is CRLF`);
}

// ---- Independent UTF-8 byte counting.
for (const text of ['', 'a', 'hello', '\r\n', 'é', 'héllo', '😀', 'a😀b', 'ß', '\u00a0', '日本語', 'x'.repeat(97)]) {
  assert.equal(C.utf8Length(text), Buffer.byteLength(text, 'utf8'), `utf8 length of ${JSON.stringify(text)}`);
}

// ---- Quoted-string escaping.
assert.equal(C.quoteName('plain'), 'plain');
assert.equal(C.quoteName('a"b'), 'a\\"b');
assert.equal(C.quoteName('c\\d'), 'c\\\\d');
assert.equal(C.quoteName('q\\"z'), 'q\\\\\\"z');
const escaped = C.build({ boundary: 'B', fields: 'a"b=1' });
assert.ok(escaped.body.includes('name="a\\"b"'), 'a quote in a name is backslash-escaped');

// ---- Boundary rules.
assert.equal(C.boundaryIssue('b'.repeat(70)), null);
assert.throws(() => buildOf({ boundary: 'b'.repeat(71), fields: 'a=1' }), /at most 70 characters/);
assert.throws(() => buildOf({ boundary: 'has#hash', fields: 'a=1' }), /may contain only letters/);
assert.throws(() => buildOf({ boundary: 'tab\there', fields: 'a=1' }), /may contain only letters/);
assert.throws(() => buildOf({ boundary: 'end ', fields: 'a=1' }), /must not end with a space/);
assert.throws(() => buildOf({ boundary: '  ', fields: 'a=1' }), /must not end with a space/);
assert.throws(() => buildOf({ boundary: '', fields: 'a=1' }), /Enter the boundary string/);
assert.throws(() => buildOf({ boundary: 'ab', fields: 'note=x--ab--y' }), /boundary appears inside field 1/);
assert.throws(() => buildOf({ boundary: 'ab', fields: 'name--ab=x' }), /boundary appears inside field 1/);

// ---- Field and body limits.
const many = (n) => Array.from({ length: n }, (_, i) => `f${i}=${i}`).join('\n');
assert.equal(C.parseFields(many(200)).length, 200);
assert.throws(() => C.parseFields(many(201)), /at most 200 fields; got 201/);
assert.equal(C.parseFields('a=' + 'y'.repeat(65536))[0].value.length, 65536);
assert.throws(() => C.parseFields('a=' + 'y'.repeat(65537)), /longer than 65,536 characters/);
const heavy = Array.from({ length: 20 }, (_, i) => `f${i}=${'z'.repeat(60000)}`).join('\n');
assert.throws(() => buildOf({ boundary: 'B', fields: heavy }), /larger than the 1 MiB limit/);
const huge = 'a=' + 'y'.repeat(3000000);
assert.throws(() => C.parseFields(huge), /larger than 2 MiB/);

// ---- Warnings.
const dup = C.build({ boundary: 'B', fields: 'tag=one\ntag=two' });
assert.equal(dup.warnings.length, 1);
assert.ok(dup.warnings[0].includes('"tag" appears 2 times'));
const ascii = C.build({ boundary: 'B', fields: 'grüße=1' });
assert.ok(ascii.warnings.some((w) => w.includes('non-ASCII')), 'a non-ASCII name is warned about');
const spaced = C.build({ boundary: 'B', fields: ' a =1' });
assert.ok(spaced.warnings.some((w) => w.includes('leading or trailing spaces')), 'a padded name is warned about');
const clean = C.build({ boundary: 'B', fields: 'a=1\nb=2' });
assert.equal(clean.warnings.length, 0);
assert.equal(clean.largestPartBytes, Math.max(...clean.parts.map((part) => part.bytes)));

// ---- curl line.
const plain = C.build({ boundary: 'B', fields: 'a=1' });
assert.ok(plain.curl.startsWith('curl -X POST -H '), 'curl starts with the method and header');
assert.ok(plain.curl.includes("'Content-Type: multipart/form-data; boundary=B'"), 'the header is single-quoted');
assert.ok(plain.curl.includes('--data-binary @body.bin'), 'the body is posted as bytes');
assert.equal(C.shellQuote("a'b"), "'a'\\''b'");
assert.ok(C.build({ boundary: "a'b", fields: 'a=1' }).curl.includes("boundary=a'\\''b"), 'a quote in the boundary is shell-escaped');

// ---- Offline page contract.
assert.ok(html.includes('<div id="site-header"></div>'), 'shared header placeholder');
assert.ok(html.includes('/assets/app.js'), 'shared app script');
assert.ok(html.includes('/assets/style.css'), 'shared stylesheet');
assert.ok(html.includes('name="viewport"'), 'viewport meta');
assert.ok(/<label class="f" for="in-boundary">/.test(html) && /<label class="f" for="in-fields">/.test(html),
  'both controls have labels');
assert.ok(html.includes('aria-live="polite"'), 'the result is announced');
assert.ok(html.includes('type="submit"') && html.includes('type="button"'), 'explicit button types');
assert.ok(!/fetch\(|XMLHttpRequest|WebSocket|sendBeacon|localStorage|sessionStorage|indexedDB/.test(html),
  'no network or storage APIs in the page');
const inlineScripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>/g)];
assert.ok(inlineScripts.length === 1, 'exactly one inline script');
const lastScript = html.lastIndexOf('<script');
assert.ok(html.indexOf('<script', lastScript + 1) === -1, 'the inline script is last');

console.log(`multipart form-data builder: ${record.testCases.length} catalog cases, body, lengths and limits OK`);
