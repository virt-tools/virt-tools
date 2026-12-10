/* JWKS key set inspector: the RFC 7517 section 5 envelope, the per-kty
   required members from RFC 7518 and RFC 8037, the RFC 7638 canonical
   thumbprint, the catalog cases, an independent thumbprint model and the
   page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'jwks-key-set-inspector';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* jwks-core:start */';
const endMarker = '/* jwks-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn JwksCore;\n})', { filename: 'jwks-core.js' })();
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (jwks) => plain(C.inspect(jwks));
const failure = (jwks) => {
  try { run(jwks); } catch (error) { return error.message; }
  return null;
};

// ---- The catalog cases replay exactly.
assert.equal(record.testCases.length, 33, 'catalog cases');
const kinds = new Set();
for (const testCase of record.testCases) {
  kinds.add(testCase.kind);
  const jwks = testCase.input.jwks;
  if (testCase.expectedError) {
    assert.equal(failure(jwks), testCase.expectedError, testCase.name);
    continue;
  }
  const result = run(jwks);
  assert.equal(result.headline, testCase.expected.headline, testCase.name + ' headline');
  assert.equal(result.subline, testCase.expected.subline, testCase.name + ' subline');
  assert.equal(result.counts.warnings, testCase.expected.warnings, testCase.name + ' warnings');
  assert.equal(result.counts.errors, testCase.expected.errors, testCase.name + ' errors');
  assert.deepEqual(result.keys.map((key) => key.thumbprint), testCase.expected.thumbprints, testCase.name + ' thumbprints');
  const counted = result.keys.reduce((total, key) => total + key.findings.filter((item) => item.level === 'warn').length, 0)
    + result.checks.filter((item) => item.level === 'warn').length;
  assert.equal(result.counts.warnings, counted, testCase.name + ' warning count matches the rendered checks');
}
assert.deepEqual([...kinds].sort(), ['boundary', 'golden', 'validation'], 'all three case kinds');

// ---- An independent thumbprint model: lexicographic member order, no
// whitespace, SHA-256 over UTF-8, base64url encoded (RFC 7638 section 3).
const encoded = (bytes) => Buffer.from(bytes).toString('base64url');
const thumbOf = (key) => {
  const names = { RSA: ['e', 'kty', 'n'], EC: ['crv', 'kty', 'x', 'y'], OKP: ['crv', 'kty', 'x'], oct: ['k', 'kty'] }[key.kty];
  const canonical = '{' + names.slice().sort().map((name) => JSON.stringify(name) + ':' + JSON.stringify(key[name])).join(',') + '}';
  return encoded(crypto.createHash('sha256').update(canonical, 'utf8').digest());
};
const randomBytes = (length, seed) => {
  const out = Buffer.alloc(length);
  let state = seed >>> 0;
  for (let index = 0; index < length; index += 1) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    out[index] = (state >>> 24) & 0xff;
  }
  return out;
};
const curves = { 'P-256': 32, 'P-384': 48, 'P-521': 66, Ed25519: 32, Ed448: 57, X25519: 32, X448: 56 };
let randomKeys = 0;
for (let seed = 1; seed <= 200; seed += 1) {
  const pick = seed % 4;
  let key;
  if (pick === 0) {
    key = { kty: 'RSA', n: encoded(randomBytes(128 + (seed % 128), seed)), e: 'AQAB' };
  } else if (pick === 1) {
    const crv = ['P-256', 'P-384', 'P-521'][seed % 3];
    key = { kty: 'EC', crv, x: encoded(randomBytes(curves[crv], seed)), y: encoded(randomBytes(curves[crv], seed + 7)) };
  } else if (pick === 2) {
    const crv = ['Ed25519', 'Ed448', 'X25519', 'X448'][seed % 4];
    key = { kty: 'OKP', crv, x: encoded(randomBytes(curves[crv], seed)) };
  } else {
    key = { kty: 'oct', k: encoded(randomBytes(16 + (seed % 48), seed)) };
  }
  assert.equal(C.thumbprint(key), thumbOf(key), 'thumbprint for random key ' + seed);
  randomKeys += 1;
}
assert.equal(randomKeys, 200, 'random keys checked');

// ---- SHA-256 against node:crypto, and base64url round trips.
let digests = 0;
for (let length = 0; length <= 260; length += 1) {
  const bytes = randomBytes(length, 900 + length);
  assert.equal(Buffer.from(C.sha256(new Uint8Array(bytes))).toString('hex'), crypto.createHash('sha256').update(bytes).digest('hex'), 'sha256 length ' + length);
  digests += 1;
}
for (let length = 1; length <= 120; length += 1) {
  const bytes = randomBytes(length, 4000 + length);
  const text = C.encodeB64u(new Uint8Array(bytes));
  assert.equal(text, encoded(bytes), 'base64url encoding length ' + length);
  assert.deepEqual(C.decode(text).bytes, [...bytes], 'base64url round trip length ' + length);
}
assert.equal(digests, 261, 'digest lengths checked');
assert.equal(C.decode('AQAB').bytes.length, 3, 'e decodes to three bytes');

// ---- Modulus size is the bit length after leading zero octets.
const bitCases = [
  [Buffer.from([0x00, 0x80]), 8],
  [Buffer.from([0x7f]), 7],
  [Buffer.from([0x01, 0x00]), 9],
  [Buffer.from([0x00, 0x00, 0x08]), 4],
];
for (const [bytes, bits] of bitCases) {
  const json = JSON.stringify({ keys: [{ kty: 'RSA', n: encoded(bytes), e: 'AQAB' }] });
  const result = run(json);
  assert.ok(result.keys[0].findings.some((item) => item.text.includes('the modulus is ' + bits + ' bits')), 'modulus bits ' + bits);
}

// ---- Bounded input: 256 KiB is refused before parsing.
const huge = '{"keys":[{"kty":"RSA","n":"' + 'A'.repeat(262200) + '"}]}';
assert.equal(failure(huge), 'The key set is larger than 256 KiB; this page inspects bounded input.');
// 200 keys pass the bound and 201 are refused; each key is still inspected.
assert.ok(run('{"keys":[' + Array.from({ length: 200 }, () => '{"kty":"oct","k":"AQID"}').join(',') + ']}').counts.keys === 200);
assert.equal(failure('{"keys":[' + Array.from({ length: 201 }, () => '{}').join(',') + ']}'), 'The key set has 201 keys; this page inspects at most 200.');

// ---- The page contract.
assert.ok(html.includes('<title>JWKS Key Set Inspector &mdash; Virtual Tools</title>'), 'title');
assert.equal((html.match(/<h1>/g) || []).length, 1, 'one h1');
assert.ok(html.includes('<label for="jwks">JWK Set JSON</label>'), 'label is bound to the textarea');
assert.ok(html.includes('aria-live="polite"'), 'result is a live region');
assert.ok(html.includes('role="alert"'), 'errors are announced');
assert.ok(html.includes('min-height:44px'), 'controls keep a 44 px target');
assert.ok(!/https?:\/\//.test(html), 'no external URL in the page');
const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'ids are unique');
for (const id of ['inspect-form', 'jwks', 'err', 'out', 'example']) assert.ok(ids.includes(id), 'id present: ' + id);
const scripts = [...html.matchAll(/<script[^>]*src="([^"]+)"/g)].map((match) => match[1]);
for (const src of scripts) assert.ok(/^\/assets\//.test(src), 'script stays local: ' + src);
assert.ok(C.example().includes('"keys"'), 'the example is a key set');
const exampleResult = run(C.example());
assert.equal(exampleResult.counts.warnings, 0, 'the example has no warnings');
assert.equal(exampleResult.counts.errors, 0, 'the example has no errors');
assert.equal(exampleResult.keys.length, 3, 'the example has three keys');

// ---- Catalog identity and counts.
assert.equal(record.category, 'Security', 'category');
assert.equal(record.risk, 'low', 'risk');
assert.equal(record.listed, true, 'listed');
assert.ok(record.sources.length >= 3, 'sources are cited');
for (const source of record.sources) assert.ok(/^https:\/\//.test(source.url), 'source URL is https: ' + source.title);
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'one record for the slug');
for (const other of catalog.tools) {
  if (other.slug === slug) continue;
  assert.ok(!other.aliases.map((alias) => alias.toLowerCase()).includes(record.name.toLowerCase()), 'name is not another alias: ' + other.slug);
  assert.notEqual(other.name.toLowerCase(), record.name.toLowerCase(), 'name is unique: ' + other.slug);
}
assert.equal(catalog.tools.filter((tool) => tool.category === 'Security').length, 71, 'Security count');
assert.equal(catalog.tools.length, 2868, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2607, 'public tools');
assert.ok(fs.existsSync(path.join(root, 'frontend/assets/tool-meta', slug + '.json')), 'tool metadata exists');

console.log('jwks-key-set-inspector: all checks passed');
