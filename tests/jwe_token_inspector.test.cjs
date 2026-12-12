/* JWE token inspector: the RFC 7516 five-segment layout, base64url without
   padding, the RFC 7518 algorithm tables (content encryption key, IV and tag
   sizes, AES Key Wrap growth), the registered header parameters the page
   audits (epk, p2s, p2c, zip, crit), an independently modelled sweep over
   every algorithm pair, the catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'jwe-token-inspector';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* jwe-core:start */';
const endMarker = '/* jwe-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn JweCore;\n})', { filename: 'jwe-core.js' })();
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (token) => plain(C.inspect(token));
const failure = (token) => {
  try { run(token); } catch (error) { return error.message; }
  return null;
};

// ---- An independent builder: base64url of a header object plus filler bytes
// of the given lengths, joined with full stops as RFC 7516 section 3.1 says.
const b64u = (bytes) => Buffer.from(bytes).toString('base64url');
const filler = (length, seed) => Array.from({ length }, (_, i) => (i * seed + seed + 3) & 0xff);
const build = ({ header, keyLen, ivLen, ctLen, tagLen }) => [
  b64u(Buffer.from(JSON.stringify(header), 'utf8')),
  keyLen ? b64u(filler(keyLen, 7)) : '',
  b64u(filler(ivLen, 3)),
  b64u(filler(ctLen, 13)),
  b64u(filler(tagLen, 5)),
].join('.');

// Independent tables transcribed from RFC 7518: section 5.2.3-5.2.5 give the
// CBC-HMAC content encryption key sizes, their 128-bit IV and the 16, 24 and 32
// byte tags; section 5.3 gives the 96-bit IV and 128-bit tag for GCM.
const ENC = {
  'A128GCM': { cek: 16, iv: 12, tag: 16, cbc: false },
  'A192GCM': { cek: 24, iv: 12, tag: 16, cbc: false },
  'A256GCM': { cek: 32, iv: 12, tag: 16, cbc: false },
  'A128CBC-HS256': { cek: 32, iv: 16, tag: 16, cbc: true },
  'A192CBC-HS384': { cek: 48, iv: 16, tag: 24, cbc: true },
  'A256CBC-HS512': { cek: 64, iv: 16, tag: 32, cbc: true },
};
// Section 4: direct (4.5, 4.6), AES Key Wrap grows the CEK by 8 octets
// (RFC 3394), AES-GCM key wrap stores its tag in the header (4.7), RSA carries a
// modulus-sized ciphertext (4.2, 4.3) and PBES2 wraps with its KDF (4.8).
const ALG = {
  'RSA1_5': 'rsa', 'RSA-OAEP': 'rsa', 'RSA-OAEP-256': 'rsa', 'RSA-OAEP-384': 'rsa', 'RSA-OAEP-512': 'rsa',
  'A128KW': 'kw', 'A192KW': 'kw', 'A256KW': 'kw',
  'A128GCMKW': 'gcmkw', 'A192GCMKW': 'gcmkw', 'A256GCMKW': 'gcmkw',
  'dir': 'direct',
  'ECDH-ES': 'direct', 'ECDH-ES+A128KW': 'kw', 'ECDH-ES+A192KW': 'kw', 'ECDH-ES+A256KW': 'kw',
  'PBES2-HS256+A128KW': 'kw', 'PBES2-HS384+A192KW': 'kw', 'PBES2-HS512+A256KW': 'kw',
};
const expectedKeyBytes = (alg, enc) => {
  const family = ALG[alg];
  if (family === 'direct') return 0;
  if (family === 'kw') return ENC[enc].cek + 8;
  if (family === 'gcmkw') return ENC[enc].cek;
  return 256; // RSA, any modulus-sized ciphertext
};

// The independent warning model: two algorithm fields, then the three segment
// sizes, the CBC block rule, the ECDH epk, the PBES2 salt and count, zip and crit.
function modelWarnings(header, sizes) {
  let warnings = 0;
  const alg = typeof header.alg === 'string' ? header.alg : null;
  const enc = typeof header.enc === 'string' ? header.enc : null;
  const knownAlg = alg !== null && ALG[alg] !== undefined;
  const knownEnc = enc !== null && ENC[enc] !== undefined;
  if (!knownAlg) warnings += 1;
  if (!knownEnc) warnings += 1;
  if (ALG[alg] === 'gcmkw') {
    for (const [name, size] of [['iv', 12], ['tag', 16]]) {
      if (typeof header[name] !== 'string' || Buffer.from(header[name], 'base64url').length !== size) warnings += 1;
    }
  }
  if (knownAlg && knownEnc) {
    const family = ALG[alg];
    if (family === 'rsa' ? sizes[1] === 0 : sizes[1] !== expectedKeyBytes(alg, enc)) warnings += 1;
    if (sizes[2] !== ENC[enc].iv) warnings += 1;
    if (sizes[4] !== ENC[enc].tag) warnings += 1;
    if (ENC[enc].cbc && sizes[3] % 16 !== 0) warnings += 1;
  }
  if (knownAlg && alg.indexOf('ECDH-ES') === 0 && (!header.epk || typeof header.epk !== 'object')) warnings += 1;
  if (knownAlg && alg.indexOf('PBES2-') === 0) {
    const salt = typeof header.p2s === 'string' ? Buffer.from(header.p2s, 'base64url').length : 0;
    if (salt < 8) warnings += 1;
    if (typeof header.p2c !== 'number' || header.p2c < 1 || Math.floor(header.p2c) !== header.p2c) warnings += 1;
  }
  if (Object.prototype.hasOwnProperty.call(header, 'zip') && header.zip !== 'DEF') warnings += 1;
  if (Object.prototype.hasOwnProperty.call(header, 'crit')) warnings += 1;
  return warnings;
}

// ---- The shipped example is a valid AES GCM token with no size warnings.
const example = C.example();
assert.equal(example.split('.').length, 5, 'example has five segments');
const exampleResult = run(example);
assert.deepEqual(exampleResult.segments.map((one) => one.bytes), [62, 256, 12, 96, 16], 'example segment sizes');
assert.equal(exampleResult.headline, 'RSA-OAEP / A256GCM', 'example headline');
assert.equal(exampleResult.warnings, 0, 'example has no warnings');
assert.equal(exampleResult.alg, 'RSA-OAEP', 'example alg');
assert.equal(exampleResult.enc, 'A256GCM', 'example enc');
assert.equal(exampleResult.kid, '2026-01', 'example kid');
assert.ok(exampleResult.headerText.indexOf('"enc": "A256GCM"') > -1, 'header text is pretty-printed JSON');
assert.equal(example, C.example(), 'the example is deterministic');

// ---- The sweep: every algorithm the page knows against every enc it knows,
// with the correct wrapped-key, IV and tag sizes and then with each one changed.
const algs = Object.keys(ALG).concat(['HS256']);
const encs = Object.keys(ENC);
const epk = { kty: 'EC', crv: 'P-256', x: 'f83OJ3D2xF1Bg8vub9tLe1gHMzV76e8Tus9uPHvRVEU', y: 'x_FEzRu9m36HLN_tue659LNpXW6pCyStikYjKIWI5a0' };
const salt = b64u(filler(16, 9));
let swept = 0;
for (const alg of algs) {
  for (const enc of encs) {
    const header = { alg, enc };
    if (alg.indexOf('ECDH-ES') === 0) header.epk = epk;
    if (alg.indexOf('PBES2-') === 0) { header.p2s = salt; header.p2c = 310000; }
    if (ALG[alg] === 'gcmkw') {
      header.iv = b64u(filler(12, 9));
      header.tag = b64u(filler(16, 7));
    }
    const keyLen = expectedKeyBytes(alg, enc);
    const variants = [
      { keyLen, ivLen: ENC[enc].iv, ctLen: 64, tagLen: ENC[enc].tag },
      { keyLen: Math.max(0, keyLen - 1), ivLen: ENC[enc].iv, ctLen: ENC[enc].cbc ? 64 : 33, tagLen: ENC[enc].tag },
      { keyLen, ivLen: ENC[enc].iv + 4, ctLen: 64, tagLen: Math.max(1, ENC[enc].tag - 8) },
    ];
    for (const variant of variants) {
      const token = build({ header, ...variant });
      const sizes = token.split('.').map((segment) => Buffer.from(segment, 'base64url').length);
      const warnings = modelWarnings(header, sizes);
      const result = run(token);
      assert.equal(result.totalBytes, token.length, alg + '/' + enc + ' total length');
      assert.deepEqual(result.segments.map((one) => one.bytes), sizes, alg + '/' + enc + ' segment sizes');
      assert.equal(result.warnings, warnings, alg + '/' + enc + ' warning count');
      assert.equal(result.headline, alg === 'HS256' ? 'HS256 / ' + enc : alg + ' / ' + enc, alg + '/' + enc + ' headline');
      for (const item of result.checks) {
        assert.ok(['ok', 'warn', 'info'].includes(item.level), 'known check level');
        assert.equal(typeof item.text, 'string', 'check text is a string');
        assert.ok(item.text.length > 10, 'check text is descriptive');
      }
      assert.equal(result.checks.filter((item) => item.level === 'warn').length, warnings, 'warn badges match the count');
      swept += 1;
    }
  }
}
assert.equal(swept, 20 * 6 * 3, 'every algorithm and encryption pair was swept');

// ---- Specific messages, written from the rules rather than from the page.
const wrapping = {alg: 'A128GCMKW', enc: 'A128GCM', iv: b64u(filler(12, 9)), tag: b64u(filler(16, 7))};
for (const field of ['iv', 'tag']) {
  for (const malformed of [undefined, '!', b64u([1, 2])]) {
    const result = run(build({header: {...wrapping, [field]: malformed}, keyLen: 16, ivLen: 12, ctLen: 16, tagLen: 16}));
    assert.equal(result.warnings, 1, 'missing or malformed wrapping ' + field);
  }
}
const dirToken = build({ header: { alg: 'dir', enc: 'A256GCM' }, keyLen: 1, ivLen: 12, ctLen: 16, tagLen: 16 });
assert.ok(run(dirToken).checks.some((item) => item.level === 'warn' && /dir.*empty/.test(item.text)), 'dir with a non-empty key is flagged');
const shortIv = build({ header: { alg: 'dir', enc: 'A256GCM' }, keyLen: 0, ivLen: 8, ctLen: 16, tagLen: 16 });
assert.ok(run(shortIv).checks.some((item) => item.level === 'warn' && /96-bit/.test(item.text)), 'a short GCM IV is flagged as non-96-bit');
const shortTag = build({ header: { alg: 'A128KW', enc: 'A256GCM' }, keyLen: 40, ivLen: 12, ctLen: 16, tagLen: 12 });
assert.ok(run(shortTag).checks.some((item) => item.level === 'warn' && /128-bit/.test(item.text)), 'a short GCM tag is flagged');
const oddCbc = build({ header: { alg: 'A128KW', enc: 'A128CBC-HS256' }, keyLen: 40, ivLen: 16, ctLen: 20, tagLen: 16 });
assert.ok(run(oddCbc).checks.some((item) => item.level === 'warn' && /16-byte blocks/.test(item.text)), 'a CBC ciphertext that is not whole blocks is flagged');
const badZip = build({ header: { alg: 'A128KW', enc: 'A128GCM', zip: 'GZIP' }, keyLen: 24, ivLen: 12, ctLen: 16, tagLen: 16 });
assert.ok(run(badZip).checks.some((item) => item.level === 'warn' && /DEF/.test(item.text)), 'an unregistered zip value is flagged');
const shortSalt = build({ header: { alg: 'PBES2-HS256+A128KW', enc: 'A128GCM', p2s: b64u(filler(4, 9)), p2c: 0.5 }, keyLen: 24, ivLen: 12, ctLen: 16, tagLen: 16 });
const saltWarnings = run(shortSalt).checks.filter((item) => item.level === 'warn').map((item) => item.text);
assert.ok(saltWarnings.some((text) => /8 octets/.test(text)), 'a short p2s is flagged');
assert.ok(saltWarnings.some((text) => /p2c/.test(text)), 'a fractional p2c is flagged');
const noEpk = build({ header: { alg: 'ECDH-ES', enc: 'A128GCM' }, keyLen: 0, ivLen: 12, ctLen: 16, tagLen: 16 });
assert.ok(run(noEpk).checks.some((item) => item.text.indexOf('epk') > -1), 'a missing epk is flagged');

// ---- Inputs that cannot be a compact JWE are refused with the page wording.
const header = b64u(Buffer.from('{"alg":"dir","enc":"A128GCM"}', 'utf8'));
const goodIv = b64u(filler(12, 3));
const goodCt = b64u(filler(16, 13));
const goodTag = b64u(filler(16, 5));
assert.equal(failure(''), 'Paste a JWE compact serialization to inspect.');
assert.equal(failure(header + '.' + goodIv + '.' + goodTag), 'This looks like a JWS, which has three segments; a JWE has five.');
assert.equal(failure(header + '..' + goodIv + '.' + goodCt + '.' + goodTag + '.'), 'A JWE compact serialization has five dot-separated segments; this one has 6.');
assert.equal(failure(header + '..' + goodIv + '.' + goodCt + '.' + goodTag + '='), 'A compact JWE is base64url without padding; remove the equals signs.');
assert.equal(failure(header + '&..' + goodIv + '.' + goodCt + '.' + goodTag), 'The protected header is not base64url: only A-Z, a-z, 0-9, hyphen and underscore are allowed.');
assert.equal(failure(b64u(Buffer.from('not json', 'utf8')) + '..' + goodIv + '.' + goodCt + '.' + goodTag), 'The protected header does not decode to JSON.');
assert.equal(failure(b64u(Buffer.from('[1,2]', 'utf8')) + '..' + goodIv + '.' + goodCt + '.' + goodTag), 'The protected header must be a JSON object.');
assert.equal(failure('..' + goodIv + '.' + goodCt + '.' + goodTag), 'The protected header segment is empty.');
assert.equal(failure(header + '...' + goodCt + '.' + goodTag), 'The initialization vector segment is empty.');
assert.equal(failure(header + '..' + goodIv + '..' + goodTag), 'The ciphertext segment is empty.');
assert.equal(failure(header + '..' + goodIv + '.' + goodCt + '.'), 'The authentication tag segment is empty.');

// ---- Catalog replay: every recorded case against the shipped core.
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(kinds('golden'), 10, 'ten golden cases');
assert.equal(kinds('boundary'), 8, 'eight boundary cases');
assert.equal(kinds('validation'), 11, 'eleven validation cases');
let checked = 0;
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input.token), testCase.expectedError, testCase.name);
    checked += 1;
    continue;
  }
  const actual = run(testCase.input.token);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    const have = key === 'segmentBytes' ? actual.segments.map((one) => one.bytes)
      : key === 'totalChars' ? actual.totalBytes : actual[key];
    assert.deepEqual(have, expected, testCase.name + ' ' + key);
    checked += 1;
  }
}

// ---- Slug, name and aliases are unique across every record.
const owners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!owners.has(folded)) owners.set(folded, new Set());
    owners.get(folded).add(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases)) {
  assert.deepEqual(Array.from(owners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
for (const tag of ['security', 'jose', 'jwe', 'jwt', 'encryption']) {
  assert.ok(record.tags.includes(tag), 'tag present: ' + tag);
}
assert.equal(record.category, 'Security', 'Security category');
assert.equal(record.risk, 'low', 'risk stays low: the page decodes, it never decrypts');
assert.equal(record.maturity, 'draft', 'maturity is draft like the other new decoders');
assert.ok(record.sources.length >= 2, 'the RFC sources are cited');
assert.equal(catalog.tools.length, 2904, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2642, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Security').length, 73, 'Security count');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 4, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label for="token">/.test(html), 'the token field has a label');
assert.ok(/<textarea id="token"/.test(html), 'the token is pasted into a textarea');
assert.ok(/rows="4"/.test(html), 'the textarea starts at four rows');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/pre-wrap/.test(html), 'the header JSON wraps instead of clipping');
assert.ok(/word-break:break-all/.test(html), 'a pasted token wraps in the textarea');
assert.equal((html.match(/<textarea/g) || []).length, 1, 'one textarea');
assert.ok(/C\.example\(\)/.test(html), 'the page loads its example token');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('jwe token inspector: ' + Object.keys(ALG).length + ' key management algorithms, '
  + Object.keys(ENC).length + ' content encryptions, ' + swept + ' swept tokens, '
  + record.testCases.length + ' catalog cases, ' + checked + ' replayed fields and the page contract pass');
