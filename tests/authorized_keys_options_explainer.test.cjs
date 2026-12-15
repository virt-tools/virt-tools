/* Regression checks for the authorized_keys Options Explainer: the option
   grammar, the capability matrix restrict and the positive forms produce, the
   value checks, the validation refusals, every catalog case and the page
   contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'authorized-keys-options-explainer';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* authorized-keys-core:start */';
const endMarker = '/* authorized-keys-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = AuthorizedKeysCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'authorized_keys Options Explainer');
assert.equal(record.category, 'Security');
assert.equal(record.subcategory, 'Analysis & validation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
for (const tag of ['security', 'ssh', 'openssh', 'authorized-keys', 'access-control', 'configuration', 'audit', 'analysis-validation']) {
  assert.ok(record.tags.includes(tag), `tag ${tag}`);
}
assert.ok(record.aliases.length >= 6, 'aliases cover the search spellings');
assert.ok(record.method.length > 1200, 'method records the rules and the limits');
assert.equal(record.sources.length, 1, 'one OpenSSH manual source');
assert.match(record.sources[0].url, /^https:\/\/man\.openbsd\.org\/sshd\.8$/, 'source URL');
assert.ok(record.sources[0].title.includes('AUTHORIZED_KEYS'), 'source title names the manual section');

assert.equal(catalog.tools.length, 2999, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2737, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Security').length, 77, 'Security count');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');

for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const others = [tool.slug, tool.name, ...(tool.aliases || [])].map((value) => value.toLowerCase());
  for (const value of [record.slug, record.name, ...record.aliases]) {
    assert.ok(!others.includes(value.toLowerCase()), `"${value}" collides with ${tool.slug}`);
  }
}

const B = 'AAAAC3NzaC1lZDI1NTE5AAAAIAABAgMEBQYHCAkKCwwNDg8QERITFBUWFxgZGhscHR4f';
const line = (options) => (options ? options + ' ' : '') + 'ssh-ed25519 ' + B + ' ops@example';
const flags = (result) => ['pty', 'userRc', 'portForwarding', 'agentForwarding', 'x11Forwarding']
  .filter((flag) => result.flags && result.flags[flag]).join(',');

// ---- Every published catalog case replays through the shipped core.
const kinds = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of record.testCases) {
  kinds[testCase.kind] = (kinds[testCase.kind] || 0) + 1;
  const expected = testCase.expected;
  const result = C.explain(testCase.input);
  const label = testCase.name;
  assert.equal(result.ok, expected.ok, `${label}: ok`);
  assert.equal(result.errors.map((error) => error.code).sort().join(','), expected.codes, `${label}: error codes`);
  assert.equal(result.notes.map((note) => note.code).sort().join(','), expected.notes, `${label}: note codes`);
  assert.equal(flags(result), expected.allowed, `${label}: allowed capabilities`);
  assert.equal(result.key ? result.key.type : '', expected.keyType, `${label}: key type`);
}
assert.deepEqual(kinds, { golden: 16, boundary: 8, validation: 16 }, 'case mix');
assert.equal(record.testCases.length, 40, 'every authored case ships');

// ---- The rules the sample line does not exercise, read from sshd(8).
assert.equal(flags(C.explain({ line: line('restrict') })), '', 'restrict blocks all five capabilities');
assert.equal(flags(C.explain({ line: line('restrict,pty') })), 'pty', 'pty re-enables the terminal only');
assert.equal(flags(C.explain({ line: line('restrict,pty,user-rc,port-forwarding,agent-forwarding,x11-forwarding') })),
  'pty,userRc,portForwarding,agentForwarding,x11Forwarding', 'each positive form restores its own capability');
assert.equal(flags(C.explain({ line: line('no-port-forwarding,no-agent-forwarding') })),
  'pty,userRc,x11Forwarding', 'a no-* option blocks only its own capability');
assert.equal(flags(C.explain({ line: line('restrict,no-pty,pty') })), 'pty', 'options apply left to right');
assert.equal(flags(C.explain({ line: line('pty,no-pty') })), 'userRc,portForwarding,agentForwarding,x11Forwarding',
  'a later no-pty wins over an earlier pty');
assert.equal(C.explain({ line: line('restrict,permitopen="db.internal:5432"') }).notes[0].code, 'permitopen-blocked',
  'permitopen does not re-enable forwarding');
assert.equal(C.explain({ line: line('command="/bin/true"') }).notes.map((note) => note.code).join(','), 'command-allows-forwarding',
  'a forced command does not prohibit forwarding');
assert.equal(C.explain({ line: line('cert-authority,principals="alice"') }).notes.map((note) => note.code).join(','), 'cert-authority',
  'principals is accepted on a CA line');
assert.equal(C.explain({ line: line('principals="alice"') }).notes.map((note) => note.code).join(','), 'principals-ignored',
  'principals without cert-authority is called out');
assert.equal(C.explain({ line: line('no-touch-required') }).notes[0].code, 'fido-option-on-plain-key',
  'FIDO options are noted on a plain key');
assert.equal(C.explain({ line: line('no-touch-required sk-ssh-ed25519@openssh.com ' + B) }).notes.length, 0,
  'FIDO options are quiet on a security-key type');
assert.equal(C.explain({ line: line('RESTRICT,PTY') }).options.map((option) => option.name).join(','), 'restrict,pty',
  'keywords are case-insensitive');
assert.equal(C.explain({ line: line('command="echo a, b"') }).options.length, 1, 'a quoted comma stays in one option');
assert.equal(C.explain({ line: line('command="echo \\"hi\\""') }).options[0].value, 'echo "hi"', 'a backslash escapes a quote');
assert.equal(C.explain({ line: line('from="192.0.2.0/24,*.example.com"') }).options[0].value, '192.0.2.0/24,*.example.com',
  'from keeps its pattern list');
assert.equal(C.explain({ line: 'ssh-ed25519 ' + B }).key.comment, '', 'a missing comment is empty');
assert.equal(C.explain({ line: 'ssh-ed25519 ' + B + ' two word comment' }).key.comment, 'two word comment',
  'the comment may contain spaces');
assert.equal(C.explain({ line: 'ssh-ed25519 ' + B }).key.blobLength, B.length, 'the blob length is reported');

// ---- Limits and refusals stated by the manual or the page.
assert.equal(C.explain({}).errors[0].code, 'empty-line', 'missing input is refused');
assert.equal(C.explain({ line: '#comment' }).errors[0].code, 'comment-line', 'a comment line is not a key');
assert.equal(C.explain({ line: 'x'.repeat(8193) }).errors[0].code, 'line-too-long', 'the 8 KB line limit is enforced');
assert.equal(C.explain({ line: line('expiry-time="202701311230"') }).ok, true, '12-digit expiry is accepted');
assert.ok(C.explain({ line: line('expiry-time="202701311230"') }).options.length === 1, 'expiry keeps its value');
assert.equal(C.explain({ line: line('expiry-time="20271331123030"') }).errors[0].code, 'bad-expiry', 'month 13 is refused');
assert.equal(C.explain({ line: line('expiry-time="20270131236010"') }).errors[0].code, 'bad-expiry', 'minute 60 is refused');
assert.equal(C.explain({ line: line('permitopen="db.internal:0"') }).errors[0].code, 'bad-port-spec', 'port 0 is refused');
assert.equal(C.explain({ line: line('permitopen="db.internal:65535"') }).ok, true, 'port 65535 is accepted');
assert.equal(C.explain({ line: line('permitopen="db.internal"') }).errors[0].code, 'bad-port-spec', 'permitopen needs a port');
assert.equal(C.explain({ line: line('permitlisten="8080"') }).ok, true, 'permitlisten may omit the host');
assert.equal(C.explain({ line: line('environment="9BAD=1"') }).errors[0].code, 'bad-environment', 'an environment name cannot start with a digit');
assert.equal(C.explain({ line: line('tunnel="-1"') }).errors[0].code, 'bad-tunnel', 'a negative tunnel device is refused');
assert.equal(C.explain({ line: line('from="a,,b"') }).errors[0].code, 'bad-from', 'an empty from pattern is refused');
assert.equal(C.explain({ line: 'ecdsa-sha2-nistp521 ' + B }).ok, true, 'the ecdsa types sshd lists are accepted');
assert.equal(C.explain({ line: 'ssh-rsa ' + B }).ok, true, 'ssh-rsa is accepted');
assert.equal(C.explain({ line: 'sk-ecdsa-sha2-nistp256@openssh.com ' + B }).ok, true, 'the sk-ecdsa type is accepted');
assert.equal(C.explain({ line: 'ssh-dss ' + B }).errors[0].code, 'unsupported-key-type', 'ssh-dss is no longer listed');
assert.equal(C.explain({ line: line('restrict;pty') }).errors[0].code, 'unsupported-key-type',
  'a semicolon is not an options separator, so the field reads as a key type');
assert.equal(C.explain({ line: line('restrict=on') }).errors[0].code, 'unexpected-value', 'a flag takes no value');

// ---- Page contract.
assert.match(html, /<title>authorized_keys Options Explainer — Virtual Tools<\/title>/);
assert.match(html, /<h1>authorized_keys Options Explainer<\/h1>/);
assert.match(html, /<textarea id="line"[^>]*aria-describedby="line-hint"/);
assert.match(html, /<button type="submit" class="primary" id="submit">Explain<\/button>/);
assert.match(html, /<button type="button" id="reset">Reset<\/button>/);
assert.match(html, /<div class="out" id="explain-out" aria-live="polite"/);
assert.match(html, /<label for="line">authorized_keys line<\/label>/);
assert.match(html, /<p class="hint" id="line-hint">/);
assert.match(html, /<script src="\/assets\/app.js"><\/script>/);
assert.ok(!/https?:\/\//.test(html), 'the page loads nothing from another origin');
assert.ok(!/\son[a-z]+=/.test(html), 'no inline event handler attributes');
const method = html.match(/<p class="note" id="method">([\s\S]*?)<\/p>/);
assert.ok(method && method[1].length > 900, 'the method note explains the model and its limits');
assert.ok(method[1].includes('restrict'), 'the method note states the restrict rule');
assert.ok(method[1].includes('sshd -T'), 'the method note states what the page does not replace');

console.log(`authorized-keys-options-explainer: ${record.testCases.length} catalog cases and the page contract pass`);
