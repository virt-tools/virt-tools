/* Regression checks for the sshd_config Reviewer: the first-value rule, Match
   blocks, Include reporting, the reviewed directives, the validation refusals
   and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'sshd-config-reviewer';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* sshd-config-core:start */';
const endMarker = '/* sshd-config-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = SshdConfigCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'sshd_config Reviewer');
assert.equal(record.category, 'Security');
assert.equal(record.subcategory, 'Analysis & validation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
for (const tag of ['security', 'ssh', 'openssh', 'sshd-config', 'hardening', 'configuration', 'audit', 'analysis-validation', 'server', 'linux']) {
  assert.ok(record.tags.includes(tag), `tag ${tag}`);
}
assert.ok(record.aliases.length >= 8, 'aliases cover the search spellings');
assert.ok(record.method.length > 700, 'method records the rules and the limits');
assert.equal(record.sources.length, 1, 'one OpenSSH manual source');
assert.match(record.sources[0].url, /^https:\/\/man\.openbsd\.org\/sshd_config$/, 'source URL');
assert.ok(record.sources[0].title.includes('sshd_config(5)'), 'source title names the manual page');

assert.equal(catalog.tools.length, 2856, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2595, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Security').length, 71, 'Security count');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');

for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const others = [tool.slug, tool.name, ...(tool.aliases || [])].map((value) => value.toLowerCase());
  for (const value of [record.slug, record.name, ...record.aliases]) {
    assert.ok(!others.includes(value.toLowerCase()), `"${value}" collides with ${tool.slug}`);
  }
}

// ---- Every published catalog case replays through the shipped core.
const kinds = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of record.testCases) {
  kinds[testCase.kind] = (kinds[testCase.kind] || 0) + 1;
  const expected = testCase.expected;
  const result = C.review(testCase.input);
  const label = testCase.name;
  const dead = result.shadowed.filter((item) => !item.same).length;
  assert.equal(result.status, expected.status, `${label}: status`);
  assert.equal(result.findings.map((finding) => finding.code).sort().join(','), expected.codes, `${label}: codes`);
  assert.equal(result.findings.length, expected.findings, `${label}: finding count`);
  assert.equal(result.shadowed.length, expected.shadowed, `${label}: shadowed count`);
  assert.equal(dead, expected.dead, `${label}: dead overrides`);
  assert.equal(result.stats.matchLines, expected.conditional, `${label}: conditional lines`);
  assert.equal((result.includes || []).length, expected.includes, `${label}: include lines`);
}
assert.deepEqual(kinds, { golden: 8, boundary: 7, validation: 8 }, 'case mix');

// ---- Rules the sample config does not exercise.
const run = (config) => C.review({ config });
assert.equal(run('MaxAuthTries 3\nMaxAuthTries 9\n').effective.maxauthtries.value, '3', 'the first value wins');
assert.equal(run('PermitRootLogin PROHIBIT-PASSWORD\n').effective.permitrootlogin.compare, 'without-password',
  'prohibit-password and without-password are the same value');
assert.equal(run('ChallengeResponseAuthentication no\n').effective.kbdinteractiveauthentication.value, 'no',
  'the deprecated alias feeds the current keyword');
assert.equal(run('Match User a\n  X11Forwarding yes\nMaxAuthTries 2\n').stats.matchLines, 2,
  'directives after a Match line stay conditional');
assert.equal(run('Match User a\n  X11Forwarding yes\n').status, 'empty', 'a Match-only file has no global settings');
assert.equal(run('Include /etc/ssh/sshd_config.d/x.conf\n').includes.length, 1, 'Include lines are reported');
assert.equal(run('MaxAuthTries 4 # note\n').effective.maxauthtries.value, '4', 'an inline comment ends the value');
assert.equal(run('MaxAuthTries 4#note\n').findings[0].code, 'invalid-value', 'a hash inside a token stays in the value');
assert.equal(run('  PASSWORD AUTHENTICATION no\n').findings.length, 0, 'a split keyword is not a boolean directive');
assert.equal(C.legacyTokens('ciphers', 'aes128-ctr,+3des-cbc,arcfour256').join(','), '+3des-cbc,arcfour256',
  'prefixed algorithm names are still recognised');
assert.equal(C.legacyTokens('macs', 'hmac-sha2-512,hmac-sha2-256').length, 0, 'current MACs are not legacy');
assert.equal(run('PermitTunnel ethernet\n').findings[0].severity, 'medium');
assert.equal(run('PermitRootLogin yes\n').findings[0].severity, 'high');
assert.equal(run('PasswordAuthentication yes\n').findings[0].severity, 'medium');
assert.equal(run('X11Forwarding yes\n').findings[0].severity, 'low');
assert.equal(run('').status, 'empty');
assert.equal(run('# only a comment\n').status, 'empty');

// ---- Page contract.
assert.match(html, /<title>sshd_config Reviewer — Virtual Tools<\/title>/);
assert.match(html, /<h1>sshd_config Reviewer<\/h1>/);
assert.match(html, /<textarea id="config"[^>]*aria-describedby="config-hint"/);
assert.match(html, /<button type="submit" class="primary" id="submit">Review<\/button>/);
assert.match(html, /<button type="button" id="reset">Reset<\/button>/);
assert.match(html, /<div class="out" id="review-out" aria-live="polite"/);
assert.match(html, /<label for="config">sshd_config<\/label>/);
assert.match(html, /<p class="hint" id="config-hint">/);
assert.ok(!/https?:\/\//.test(html), 'the page loads nothing from another origin and links nowhere');
assert.ok(!/\son[a-z]+=/.test(html), 'no inline event handler attributes');
const method = html.match(/<p class="note" id="method">([\s\S]*?)<\/p>/);
assert.ok(method && method[1].length > 600, 'the method note explains the model and its limits');
assert.ok(method[1].includes('first'), 'the method note states the first-value rule');
assert.ok(method[1].includes('Match'), 'the method note states the Match limit');
assert.ok(method[1].includes('Include'), 'the method note states the Include limit');

console.log(`sshd-config-reviewer: ${record.testCases.length} catalog cases and the page contract pass`);
