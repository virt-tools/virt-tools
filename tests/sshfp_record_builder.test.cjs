/* Regression checks for the SSHFP Record Builder: the RFC 4255/6594/7479
   published fingerprints, the SHA-1 and SHA-256 primitives, key-line parsing,
   owner-name and TTL refusals, the zone-line format and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'sshfp-record-builder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* sshfp-core:start */';
const endMarker = '/* sshfp-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
assert.ok(!/atob\(|Buffer|TextEncoder/.test(coreSource), 'the core carries its own base64 and hash code');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = SshfpCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'SSHFP Record Builder');
assert.equal(record.category, 'Networking');
assert.equal(record.subcategory, 'Generation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
for (const tag of ['networking', 'dns', 'dnssec', 'ssh', 'sshfp', 'host-key', 'fingerprint', 'sha256', 'generation']) {
  assert.ok(record.tags.includes(tag), `tag ${tag}`);
}
assert.ok(record.aliases.length >= 8, 'aliases cover the search spellings');
assert.ok(record.method.length > 900, 'method records the record layout and the digest input');
assert.equal(record.sources.length, 3, 'three RFC sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\/www\.rfc-editor\.org\/rfc\/rfc(4255|6594|7479)\.txt$/, 'source URL');
  assert.ok(source.title.length > 40, 'the source titles describe what they support');
}

assert.equal(catalog.tools.length, 2852, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2591, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Networking').length, 71, 'Networking count');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');

// The slug, name and aliases must not be shared with another record.
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const others = [tool.slug, tool.name, ...(tool.aliases || [])].map((value) => value.toLowerCase());
  for (const value of [record.slug, record.name, ...record.aliases]) {
    assert.ok(!others.includes(value.toLowerCase()), `"${value}" collides with ${tool.slug}`);
  }
}

// ---- SHA-1 and SHA-256 agree with node:crypto over every block boundary.
const toBytes = (text) => Array.from(Buffer.from(text, 'utf8'));
const hexOf = (bytes) => Buffer.from(bytes).toString('hex');
for (const length of [0, 1, 3, 55, 56, 57, 63, 64, 65, 119, 120, 128, 1000]) {
  const text = 'a'.repeat(length);
  const bytes = toBytes(text);
  assert.equal(hexOf(C.sha1(bytes)), crypto.createHash('sha1').update(text).digest('hex'), `sha1 length ${length}`);
  assert.equal(hexOf(C.sha256(bytes)), crypto.createHash('sha256').update(text).digest('hex'), `sha256 length ${length}`);
}
for (let round = 0; round < 40; round += 1) {
  const bytes = Array.from(crypto.randomBytes(round * 7 + 1));
  assert.equal(hexOf(C.sha1(bytes)), crypto.createHash('sha1').update(Buffer.from(bytes)).digest('hex'), 'random sha1');
  assert.equal(hexOf(C.sha256(bytes)), crypto.createHash('sha256').update(Buffer.from(bytes)).digest('hex'), 'random sha256');
}

// ---- Every published catalog case replays through the shipped core.
const kinds = { golden: 0, boundary: 0, validation: 0 };
const buildFailure = (input) => {
  try {
    C.build(input);
  } catch (error) {
    return error.message;
  }
  return null;
};
for (const testCase of record.testCases) {
  kinds[testCase.kind] += 1;
  if (testCase.kind === 'validation') {
    assert.equal(buildFailure(testCase.input), testCase.expectedError, `${testCase.name}: refusal text`);
    continue;
  }
  const result = C.build(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (key === 'records') {
      assert.equal(result.records.length, expected.length, `${testCase.name}: record count`);
      expected.forEach((want, index) => {
        for (const [field, value] of Object.entries(want)) {
          assert.equal(result.records[index][field], value, `${testCase.name}: record ${index} ${field}`);
        }
      });
    } else if (key === 'warnings') {
      assert.equal(result.warnings.length, expected, `${testCase.name}: warnings`);
    } else {
      const actual = Object.prototype.hasOwnProperty.call(result, key) ? result[key] : result.records[0][key];
      assert.equal(actual, expected, `${testCase.name}: ${key}`);
    }
  }
  for (const built of result.records) {
    assert.match(built.line, /^[a-z0-9.-]+\.( \d+)? IN SSHFP [1-4] [12] [0-9a-f]+$/, 'zone line shape');
    assert.match(built.fingerprint, built.fingerprintType === 2 ? /^[0-9a-f]{64}$/ : /^[0-9a-f]{40}$/, 'fingerprint length');
  }
}
assert.equal(kinds.golden, 8, 'eight golden cases');
assert.equal(kinds.boundary, 7, 'seven boundary cases');
assert.equal(kinds.validation, 12, 'twelve validation cases');
assert.equal(record.testCases.length, 27, 'twenty-seven catalog cases');

// ---- Published examples: the exact hex from RFC 6594 and RFC 7479.
const ed = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIGPKSUTyz1HwHReFVvD5obVsALAgJRNarH4TRpNePnAS';
const edBoth = C.build({ key: ed, host: 'ssh.example.com', ttl: '3600', fingerprints: ['sha1', 'sha256'] });
assert.equal(Array.from(edBoth.records, (item) => item.fingerprintType).join(','), '2,1', 'SHA-256 is listed first');
assert.equal(edBoth.records[0].fingerprint, 'a87f1b687ac0e57d2a081a2f282672334d90ed316d2b818ca9580ea384d92401');
assert.equal(edBoth.records[1].fingerprint, '06a2de9a2d0f034701d67917e49cfc45a03c2e61');

// ---- The digest is taken over the decoded key blob, not the base64 text.
const parsed = C.parsePublicKey(ed);
assert.equal(parsed.keyType, 'ssh-ed25519');
assert.equal(Buffer.from(parsed.blob).toString('base64'), ed.split(' ')[1]);

// ---- A known_hosts line is accepted; an IP owner name is not.
const known = C.build({ key: '[ssh.example.com]:2222 ' + ed, host: 'ssh.example.com', ttl: '', fingerprints: ['sha256'] });
assert.equal(known.keyType, 'ssh-ed25519');
assert.equal(known.host, 'ssh.example.com.');
assert.match(known.records[0].line, /^ssh\.example\.com\. IN SSHFP 4 2 /);

// ---- The TTL field is optional and bounded.
assert.match(C.build({ key: ed, host: 'a.example', ttl: '0', fingerprints: ['sha1'] }).records[0].line, /^a\.example\. 0 IN SSHFP 4 1 /);
assert.match(C.build({ key: ed, host: 'a.example', ttl: '2147483647', fingerprints: ['sha1'] }).records[0].line, / 2147483647 IN SSHFP 4 1 /);

// ---- The page contract: one form, an accessible key field and no network use.
assert.match(html, /<form id="sshfp-form" novalidate>/, 'form');
assert.match(html, /<textarea id="key"/, 'key textarea');
assert.match(html, /<label class="f" for="host">/, 'owner label');
assert.match(html, /role="group" aria-labelledby="fp-label"/, 'fingerprint group');
assert.match(html, /<button type="submit" class="primary"/, 'submit button');
assert.match(html, /aria-live="polite"/, 'live result region');
assert.ok(!/\bsrc="https?:/.test(html), 'no external script');
assert.ok(!/\bhref="https?:/.test(html), 'no external link');
assert.ok(!/fetch\(|XMLHttpRequest|WebSocket/.test(html), 'no network calls');
