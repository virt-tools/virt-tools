/* HTTP Message Signature Base Builder: the RFC 9421 worked examples, the
   canonicalization rules, the refusals, the catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'http-message-signature-builder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* msig-core:start */';
const endMarker = '/* msig-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = MsigCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const build = (message, components, extra) => plain(C.build(Object.assign({ message, components, scheme: 'https' }, extra || {})));
const base = (message, components, extra) => build(message, components, extra).base;
const refusal = (message, components, extra) => {
  try { C.build(Object.assign({ message, components, scheme: 'https' }, extra || {})); } catch (error) { return error.message; }
  return null;
};

// ---- The two messages RFC 9421 Appendix B.2 builds every test case from.
const REQUEST = [
  'POST /foo?param=Value&Pet=dog HTTP/1.1',
  'Host: example.com',
  'Date: Tue, 20 Apr 2021 02:07:55 GMT',
  'Content-Type: application/json',
  'Content-Digest: sha-512=:WZDPaVn/7XgHaAy8pmojAkGWoRx2UFChF41A2svX+TaPm+AbwAgBWnrIiYllu7BNNyealdVLvRwEmTHWXvJwew==:',
  'Content-Length: 18',
  '',
  '{"hello": "world"}'
].join('\n');

const RESPONSE = [
  'HTTP/1.1 200 OK',
  'Date: Tue, 20 Apr 2021 02:07:56 GMT',
  'Content-Type: application/json',
  'Content-Digest: sha-512=:mEWXIS7MaLRuGgxOBdODa3xqM1XdEvxoYhvlCFJ41QJgJc4GTsPp29l5oGX69wWdXymyU0rjJuahq4l5aGgfLQ==:',
  'Content-Length: 23',
  '',
  '{"message": "good dog"}'
].join('\n');

// ---- B.2.1: an empty covered component set still carries the parameters line.
assert.equal(
  base(REQUEST, 'sig-b21=();created=1618884473;keyid="test-key-rsa-pss";nonce="b3k2pp5k7z-50gnwp.yemd"'),
  '"@signature-params": ();created=1618884473;keyid="test-key-rsa-pss";nonce="b3k2pp5k7z-50gnwp.yemd"'
);

// ---- B.2.2: authority, a dictionary field and one named query parameter.
assert.equal(
  base(REQUEST, 'sig-b22=("@authority" "content-digest" "@query-param";name="Pet");created=1618884473;keyid="test-key-rsa-pss";tag="header-example"'),
  [
    '"@authority": example.com',
    '"content-digest": sha-512=:WZDPaVn/7XgHaAy8pmojAkGWoRx2UFChF41A2svX+TaPm+AbwAgBWnrIiYllu7BNNyealdVLvRwEmTHWXvJwew==:',
    '"@query-param";name="Pet": dog',
    '"@signature-params": ("@authority" "content-digest" "@query-param";name="Pet");created=1618884473;keyid="test-key-rsa-pss";tag="header-example"'
  ].join('\n')
);

// ---- B.2.3: full coverage of the request.
assert.equal(
  base(REQUEST, 'sig-b23=("date" "@method" "@path" "@query" "@authority" "content-type" "content-digest" "content-length");created=1618884473;keyid="test-key-rsa-pss"'),
  [
    '"date": Tue, 20 Apr 2021 02:07:55 GMT',
    '"@method": POST',
    '"@path": /foo',
    '"@query": ?param=Value&Pet=dog',
    '"@authority": example.com',
    '"content-type": application/json',
    '"content-digest": sha-512=:WZDPaVn/7XgHaAy8pmojAkGWoRx2UFChF41A2svX+TaPm+AbwAgBWnrIiYllu7BNNyealdVLvRwEmTHWXvJwew==:',
    '"content-length": 18',
    '"@signature-params": ("date" "@method" "@path" "@query" "@authority" "content-type" "content-digest" "content-length");created=1618884473;keyid="test-key-rsa-pss"'
  ].join('\n')
);

// ---- B.2.4: a response uses @status and its own fields.
assert.equal(
  base(RESPONSE, 'sig-b24=("@status" "content-type" "content-digest" "content-length");created=1618884473;keyid="test-key-ecc-p256"'),
  [
    '"@status": 200',
    '"content-type": application/json',
    '"content-digest": sha-512=:mEWXIS7MaLRuGgxOBdODa3xqM1XdEvxoYhvlCFJ41QJgJc4GTsPp29l5oGX69wWdXymyU0rjJuahq4l5aGgfLQ==:',
    '"content-length": 23',
    '"@signature-params": ("@status" "content-type" "content-digest" "content-length");created=1618884473;keyid="test-key-ecc-p256"'
  ].join('\n')
);

// ---- B.2.5 and B.2.6: the same message under two more algorithms.
assert.equal(
  base(REQUEST, 'sig-b25=("date" "@authority" "content-type");created=1618884473;keyid="test-shared-secret"'),
  [
    '"date": Tue, 20 Apr 2021 02:07:55 GMT',
    '"@authority": example.com',
    '"content-type": application/json',
    '"@signature-params": ("date" "@authority" "content-type");created=1618884473;keyid="test-shared-secret"'
  ].join('\n')
);
assert.equal(
  base(REQUEST, 'sig-b26=("date" "@method" "@path" "@authority" "content-type" "content-length");created=1618884473;keyid="test-key-ed25519"'),
  [
    '"date": Tue, 20 Apr 2021 02:07:55 GMT',
    '"@method": POST',
    '"@path": /foo',
    '"@authority": example.com',
    '"content-type": application/json',
    '"content-length": 18',
    '"@signature-params": ("date" "@method" "@path" "@authority" "content-type" "content-length");created=1618884473;keyid="test-key-ed25519"'
  ].join('\n')
);

// ---- Section 2.4: a response that covers request components through ;req.
const RELATED = [
  'POST /foo?param=Value&Pet=dog HTTP/1.1',
  'Host: example.com',
  'Date: Tue, 20 Apr 2021 02:07:55 GMT',
  'Content-Digest: sha-512=:WZDPaVn/7XgHaAy8pmojAkGWoRx2UFChF41A2svX+TaPm+AbwAgBWnrIiYllu7BNNyealdVLvRwEmTHWXvJwew==:',
  'Content-Type: application/json',
  'Content-Length: 18'
].join('\n');
const BUSY = [
  'HTTP/1.1 503 Service Unavailable',
  'Date: Tue, 20 Apr 2021 02:07:56 GMT',
  'Content-Type: application/json',
  'Content-Length: 62',
  'Content-Digest: sha-512=:0Y6iCBzGg5rZtoXS95Ijz03mslf6KAMCloESHObfwnHJDbkkWWQz6PhhU9kxsTbARtY2PTBOzq24uJFpHsMuAg==:'
].join('\n');
assert.equal(
  base(BUSY, 'reqres=("@status" "content-digest" "content-type" "@authority";req "@method";req "@path";req "content-digest";req);created=1618884479;keyid="test-key-ecc-p256"', { request: RELATED }),
  [
    '"@status": 503',
    '"content-digest": sha-512=:0Y6iCBzGg5rZtoXS95Ijz03mslf6KAMCloESHObfwnHJDbkkWWQz6PhhU9kxsTbARtY2PTBOzq24uJFpHsMuAg==:',
    '"content-type": application/json',
    '"@authority";req: example.com',
    '"@method";req: POST',
    '"@path";req: /foo',
    '"content-digest";req: sha-512=:WZDPaVn/7XgHaAy8pmojAkGWoRx2UFChF41A2svX+TaPm+AbwAgBWnrIiYllu7BNNyealdVLvRwEmTHWXvJwew==:',
    '"@signature-params": ("@status" "content-digest" "content-type" "@authority";req "@method";req "@path";req "content-digest";req);created=1618884479;keyid="test-key-ecc-p256"'
  ].join('\n')
);

// ---- Section 2.1: whitespace, obsolete folding and repeated fields.
const CANON = [
  'GET /path HTTP/1.1',
  'Host: www.example.com',
  'X-OWS-Header:   Leading and trailing whitespace.',
  'X-Obs-Fold-Header: Obsolete',
  '    line folding.',
  'Cache-Control: max-age=60',
  'Cache-Control:    must-revalidate',
  'Example-Dict:  a=1,    b=2;x=1;y=2,   c=(a   b   c)'
].join('\n');
assert.equal(
  base(CANON, '("@method" "x-ows-header" "x-obs-fold-header" "cache-control" "example-dict")'),
  [
    '"@method": GET',
    '"x-ows-header": Leading and trailing whitespace.',
    '"x-obs-fold-header": Obsolete line folding.',
    '"cache-control": max-age=60, must-revalidate',
    '"example-dict": a=1,    b=2;x=1;y=2,   c=(a   b   c)',
    '"@signature-params": ("@method" "x-ows-header" "x-obs-fold-header" "cache-control" "example-dict")'
  ].join('\n')
);

// ---- Section 2.1.1 and 2.1.2: strict reserialization and one dictionary member.
const DICT = ['POST / HTTP/1.1', 'Host: example.com', 'Example-Dict:  a=1,    b=2;x=1;y=2,   c=(a   b   c), d'].join('\n');
assert.equal(
  base(DICT, '("example-dict";sf "example-dict";key="a" "example-dict";key="d" "example-dict";key="b" "example-dict";key="c")'),
  [
    '"example-dict";sf: a=1, b=2;x=1;y=2, c=(a b c), d',
    '"example-dict";key="a": 1',
    '"example-dict";key="d": ?1',
    '"example-dict";key="b": 2;x=1;y=2',
    '"example-dict";key="c": (a b c)',
    '"@signature-params": ("example-dict";sf "example-dict";key="a" "example-dict";key="d" "example-dict";key="b" "example-dict";key="c")'
  ].join('\n')
);

// ---- Section 2.1.3: byte-sequence wrapping separates two instances from one.
const BINARY = ['POST / HTTP/1.1', 'Host: example.com', 'Example-Header: value, with, lots', 'Example-Header: of, commas'].join('\n');
assert.equal(
  base(BINARY, '("example-header";bs)'),
  '"example-header";bs: :dmFsdWUsIHdpdGgsIGxvdHM=:, :b2YsIGNvbW1hcw==:\n"@signature-params": ("example-header";bs)'
);
assert.equal(
  base(['POST / HTTP/1.1', 'Host: example.com', 'Example-Header: value, with, lots, of, commas'].join('\n'), '("example-header";bs)'),
  '"example-header";bs: :dmFsdWUsIHdpdGgsIGxvdHMsIG9mLCBjb21tYXM=:\n"@signature-params": ("example-header";bs)'
);

// ---- Section 2.2.8: named query parameters are decoded and re-encoded.
const PARAMS = 'GET /parameters?var=this%20is%20a%20big%0Amultiline%20value&bar=with+plus+whitespace&fa%C3%A7ade%22%3A%20=something HTTP/1.1\nHost: www.example.com';
assert.equal(
  base(PARAMS, '("@query-param";name="var" "@query-param";name="bar" "@query-param";name="fa%C3%A7ade%22%3A%20")'),
  [
    '"@query-param";name="var": this%20is%20a%20big%0Amultiline%20value',
    '"@query-param";name="bar": with%20plus%20whitespace',
    '"@query-param";name="fa%C3%A7ade%22%3A%20": something',
    '"@signature-params": ("@query-param";name="var" "@query-param";name="bar" "@query-param";name="fa%C3%A7ade%22%3A%20")'
  ].join('\n')
);

// ---- An independent reader: pull the control data straight out of the message
// with a different code path and compare every derived line it can check.
function readIndependent(message) {
  const lines = message.split('\n');
  const first = lines[0];
  const requestLine = /^([A-Z]+) (\S+) HTTP\/1\.1$/.exec(first);
  const statusLine = /^HTTP\/1\.1 ([0-9]{3}) /.exec(first);
  const headers = {};
  for (const line of lines.slice(1)) {
    if (line === '') break;
    const at = line.indexOf(':');
    const name = line.slice(0, at).trim().toLowerCase();
    const value = line.slice(at + 1).trim();
    headers[name] = headers[name] === undefined ? value : headers[name] + ', ' + value;
  }
  const target = requestLine ? requestLine[2] : null;
  const q = target === null ? -1 : target.indexOf('?');
  const path = target === null ? null : (q < 0 ? target : target.slice(0, q)) || '/';
  return {
    method: requestLine && requestLine[1],
    status: statusLine && statusLine[1],
    path,
    query: target !== null && q >= 0 ? target.slice(q) : null,
    host: headers.host,
    date: headers.date
  };
}

for (const [message, components] of [
  [REQUEST, '("@method" "@authority" "@path" "@query" "date" "content-length")'],
  [RESPONSE, '("@status" "content-type" "content-length")'],
  ['GET /a/b?x=1&y=2 HTTP/1.1\nHost: Example.ORG:8443\nDate: Fri, 01 Jan 2021 00:00:00 GMT', '("@method" "@authority" "@path" "@query" "date")'],
  ['PUT /only HTTP/1.1\nHost: h.example\nDate: D', '("@method" "@path" "@query" "@authority" "date")']
]) {
  const out = build(message, components);
  const ref = readIndependent(message);
  const values = {};
  for (const line of out.base.split('\n')) {
    const m = /^("[^"]+"): (.*)$/.exec(line);
    if (!m || m[1] === '"@signature-params"') continue;
    values[m[1]] = m[2];
  }
  if (ref.method && '"@method"' in values) assert.equal(values['"@method"'], ref.method, 'method agrees');
  if (ref.status && '"@status"' in values) assert.equal(values['"@status"'], ref.status, 'status agrees');
  if (ref.path && '"@path"' in values) assert.equal(values['"@path"'], ref.path, 'path agrees');
  if ('"@query"' in values) assert.equal(values['"@query"'], ref.query === null ? '?' : ref.query, 'query agrees');
  if (ref.host && '"@authority"' in values) assert.equal(values['"@authority"'], ref.host.toLowerCase(), 'authority agrees');
  if (ref.date && '"date"' in values) assert.equal(values['"date"'], ref.date, 'date agrees');
  assert.deepEqual(Object.keys(values).length, out.covered.length, 'one line per component');
}

// ---- Structure: the parameters line is last and identifiers are quoted strings.
const struct = build(REQUEST, '("date" "@method" "@query-param";name="Pet");created=1618884473;keyid="k"');
const lines = struct.base.split('\n');
assert.equal(lines.length, struct.covered.length + 1, 'one line per component plus the parameters line');
assert.ok(lines[lines.length - 1].startsWith('"@signature-params": ('), 'the parameters line is last');
assert.ok(!/\n$/.test(struct.base), 'the base has no trailing newline');
for (const line of lines) {
  const m = /^("(?:[^"\\]|\\.)+"(?:;[a-z]+(?:=(?:"(?:[^"\\]|\\.)*"|[^;]+))?)*): /.exec(line);
  assert.ok(m, 'a line starts with a quoted component identifier and a colon-space: ' + line);
  JSON.parse(m[1].replace(/;[a-z]+(?:=.*)?$/, ''));
}
assert.equal(struct.signatureInput, 'sig=("date" "@method" "@query-param";name="Pet");created=1618884473;keyid="k"', 'a bare list is labelled sig in the field value');
assert.equal(struct.label, 'sig', 'an unlabelled list gets the default label');
assert.equal(build(REQUEST, 'sig-b23=("@method");created=1').signatureInput, 'sig-b23=("@method");created=1', 'a supplied label is kept');

// ---- Boundary cases that a plausible implementation gets wrong.
assert.equal(base('GET https://Example.COM:443 HTTP/1.1\nHost: Example.COM', '("@path" "@query" "@authority" "@target-uri" "@scheme" "@request-target")'),
  [
    '"@path": /',
    '"@query": ?',
    '"@authority": example.com',
    '"@target-uri": https://example.com/',
    '"@scheme": https',
    '"@request-target": https://Example.COM:443',
    '"@signature-params": ("@path" "@query" "@authority" "@target-uri" "@scheme" "@request-target")'
  ].join('\n'), 'an absolute-form target with an empty path normalizes to /');
assert.equal(base('GET /p HTTP/1.1\nHost: example.com', '("@query")'), '"@query": ?\n"@signature-params": ("@query")');
assert.equal(base('GET /p?a&b=&c=1 HTTP/1.1\nHost: example.com', '("@query-param";name="a" "@query-param";name="b")'),
  '"@query-param";name="a": \n"@query-param";name="b": \n"@signature-params": ("@query-param";name="a" "@query-param";name="b")',
  'a parameter with no value keeps its empty component value');
assert.equal(base('GET / HTTP/1.1\nHost: example.com\nX-Empty:', '("x-empty")'), '"x-empty": \n"@signature-params": ("x-empty")');
assert.equal(base('GET / HTTP/1.1\nHost: example.com\nCoNtEnT-TyPe: text/plain', '("content-type")'),
  '"content-type": text/plain\n"@signature-params": ("content-type")', 'field names are lowercased');
assert.equal(base('CONNECT www.example.com:80 HTTP/1.1\nHost: www.example.com', '("@request-target" "@authority")'),
  '"@request-target": www.example.com:80\n"@authority": www.example.com\n"@signature-params": ("@request-target" "@authority")',
  'an authority-form target is carried by @request-target');
assert.equal(base('GET / HTTP/1.1\nHost: example.com\nAccept: text/html, "x y";q=0.5', '("accept";sf)'),
  '"accept";sf: text/html, "x y";q=0.5\n"@signature-params": ("accept";sf)', 'a list field reserializes strictly');
assert.equal(base('GET / HTTP/1.1\nHost: example.com\nP: 1.500', '("p";sf)'),
  '"p";sf: 1.5\n"@signature-params": ("p";sf)', 'a decimal keeps one fractional digit');
assert.equal(base('GET / HTTP/1.1\nHost: example.com\nX-A: one\n  two', '("x-a")'),
  '"x-a": one two\n"@signature-params": ("x-a")', 'obsolete folding becomes one space');
assert.equal(base(RESPONSE, '()'), '"@signature-params": ()', 'an empty list builds a parameters line only');
assert.equal(base(BUSY, '("content-type")', { request: RELATED }), '"content-type": application/json\n"@signature-params": ("content-type")',
  'a response field is taken from the response, not the request');
assert.equal(base('GET /x?q=1 HTTP/1.1\nHost: example.com', '("@target-uri")', { scheme: 'http' }),
  '"@target-uri": http://example.com/x?q=1\n"@signature-params": ("@target-uri")', 'the scheme selector feeds @target-uri');

const warnings = build(REQUEST, '("@method")').warnings;
assert.ok(warnings.some((line) => /body after the blank line is ignored/.test(line)), 'a body is reported as uncovered');
assert.ok(warnings.some((line) => /does not compute or verify the signature bytes/.test(line)), 'the page says what it does not do');
assert.ok(build(REQUEST, '()').warnings.some((line) => /could be replayed/.test(line)), 'an empty list is called out');

// ---- Refusals.
assert.equal(refusal('GET / HTTP/1.1\nHost: example.com\nA: 1', '("a" "a")'), 'The component "a" is covered twice.');
assert.equal(refusal('GET / HTTP/1.1\nHost: example.com', '("x-none")'), 'The message has no x-none field.');
assert.equal(refusal('GET / HTTP/1.1\nHost: example.com', '("@signature-params")'), '@signature-params cannot be listed as a covered component.');
assert.equal(refusal('GET / HTTP/1.1\nHost: example.com\nA: 1', '("a";req)'), 'The req parameter only applies to a response signature.');
assert.equal(refusal('HTTP/1.1 200 OK\nA: 1', '("a";req)'), 'A component carries ;req, so paste the related request.');
assert.match(refusal('GET / HTTP/1.1\nHost: example.com\nA: 1', '("a";tr)'), /Trailer fields are not modelled/);
assert.equal(refusal('GET / HTTP/1.1\nHost: example.com\nA: 1', '("a";sf;bs)'), ';sf and ;bs cannot be combined.');
assert.match(refusal('GET / HTTP/1.1\nHost: example.com\nX-Name: caf\u00e9', '("x-name")'), /non-ASCII/);
assert.equal(refusal('GET / HTTP/1.1\nHost: example.com', '("@bogus")'), 'Unknown derived component @bogus.');
assert.equal(refusal('GET / HTTP/1.1\nHost: example.com', '("@status")'), '@status cannot be used on a request.');
assert.match(refusal('HTTP/1.1 200 OK\nA: 1', '("@method")'), /needs ;req/);
assert.equal(refusal('GET / HTTP/1.1\nHost: example.com\nD: a=1', '("d";key="b")'), 'The dictionary has no member named b.');
assert.match(refusal('hello world', '("a")'), /first line/);
assert.match(refusal('GET / HTTP/1.1\nHost: example.com', 'sig1=("@method"'), /not closed/);
assert.match(refusal('GET / HTTP/1.1\nHost: example.com', ''), /covered components first/);
assert.match(refusal('OPTIONS * HTTP/1.1\nHost: example.com', '("@path")'), /has no value/);
assert.match(refusal('GET / HTTP/1.1\nHost: example.com\nBad: (unclosed', '("bad";sf)'), /not a structured field/);
assert.equal(refusal('GET / HTTP/1.1\nHost: example.com', '("@method");created="x"'), 'The created parameter must be an integer.');

// ---- A request with no Host header cannot derive an authority.
assert.match(refusal('GET / HTTP/1.1\nA: 1', '("@authority")'), /no Host header/);

// ---- The catalog record and its cases replay field by field.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record present');
assert.equal(record.name, 'HTTP Message Signature Base Builder');
assert.equal(record.category, 'Security');
assert.equal(record.subcategory, 'Generation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.ok(record.added >= '2026-12-11', 'added date');
assert.equal(record.sources.length, 2, 'two fetched citations');
assert.match(record.sources[0].url, /^https:\/\/www\.rfc-editor\.org\/rfc\/rfc9421/, 'citation URL: ' + record.sources[0].url);
assert.match(record.sources[1].url, /^https:\/\/www\.rfc-editor\.org\/rfc\/rfc8941/, 'citation URL: ' + record.sources[1].url);
for (const source of record.sources) assert.ok(source.title.length > 20, 'the citation has a title');
assert.ok(record.description.length > 80 && record.description.length < 260);
assert.ok(record.method.length > 1200, 'the method explains the rules');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
for (const tag of ['security', 'http', 'signature', 'rfc-9421', 'headers', 'signature-base']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
assert.ok(record.aliases.length >= 6);
assert.ok(Array.isArray(record.testCases) && record.testCases.length >= 30, 'test cases present');

function resolve(result, target) {
  let node = result;
  for (const part of target.split('.')) {
    node = Array.isArray(node) ? (part === 'length' ? node.length : node[Number(part)]) : node[part];
  }
  return node;
}

const counts = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of record.testCases) {
  counts[testCase.kind] = (counts[testCase.kind] || 0) + 1;
  const input = testCase.input;
  if (testCase.expectedError) {
    assert.equal(refusal(input.message, input.components, { scheme: input.scheme, request: input.request }), testCase.expectedError, testCase.name);
    continue;
  }
  const result = build(input.message, input.components, { scheme: input.scheme, request: input.request });
  for (const [target, expected] of Object.entries(testCase.expected)) {
    assert.deepEqual(resolve(result, target), expected, `${testCase.name}: ${target}`);
  }
}
assert.ok(counts.golden >= 5 && counts.boundary >= 12 && counts.validation >= 6, JSON.stringify(counts));

// ---- Counts the release ships.
assert.equal(catalog.tools.length, 2908, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2646, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Security').length, 73, 'Security count');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 10, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label[^>]*for="in-message"/.test(html) && /<textarea id="in-message"/.test(html), 'the message box is labelled');
assert.ok(/<label[^>]*for="in-components"/.test(html) && /<textarea id="in-components"/.test(html), 'the component box is labelled');
assert.ok(/<label[^>]*for="in-scheme"/.test(html) && /<select id="in-scheme"/.test(html), 'the scheme select is labelled');
assert.ok(/<label[^>]*for="in-request"/.test(html) && /<textarea id="in-request"/.test(html), 'the related request is labelled');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/overflow-wrap:anywhere/.test(html), 'long values wrap instead of clipping');
assert.ok(!/class="back"/.test(html), 'the shell injects the breadcrumb, so no page back link');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('http message signature builder: ' + record.testCases.length + ' catalog cases ('
  + counts.golden + ' golden, ' + counts.boundary + ' boundary, ' + counts.validation + ' validation), '
  + 'RFC 9421 Appendix B examples replayed, ' + lines.length + ' base lines in the structural check');
