/* SSH host rule resolution: pattern matching, first-value-wins settings, the
   IdentityFile list, catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'ssh-host-rule-resolver';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* sshrules-core:start */';
const endMarker = '/* sshrules-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = SshRulesCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog entry missing');
assert.equal(catalog.tools.length, 2736, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2475, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Developer').length, 66, 'Developer count');
assert.equal(entry.testCases.length, 20, 'the full case set is recorded');

const SAMPLE = html.slice(html.indexOf('<textarea id="config"'), html.indexOf('</textarea>'))
  .replace(/^[^>]*>/, '').replace(/&amp;/g, '&');

// ---- Exported contract.
assert.deepEqual(JSON.parse(JSON.stringify(C.LIMITS)),
  { config: 65536, lines: 4000, host: 253, blocks: 256, directives: 2000 });
assert.equal(C.patternMatches('web1', 'web1'), true, 'a literal pattern matches itself');
assert.equal(C.patternMatches('web?', 'web1'), true, '? takes one character');
assert.equal(C.patternMatches('web?', 'web12'), false, '? takes exactly one character');
assert.equal(C.patternMatches('web?', 'web'), false, '? needs its character');
assert.equal(C.patternMatches('*', 'a.b.c'), true, '* crosses dots and slashes');
assert.equal(C.patternMatches('*.example.com', 'a.b.example.com'), true);
assert.equal(C.patternMatches('*.example.com', 'a.example.com'), true);
assert.equal(C.patternMatches('*.example.com', 'a.example.org'), false);
assert.equal(C.patternMatches('WEB1', 'web1'), false, 'patterns are case-sensitive');
assert.equal(C.patternMatches('[ab]', '[ab]'), true, 'brackets are literal');
assert.equal(C.patternMatches('[ab]', 'a'), false);
assert.equal(C.patternMatches('a.b', 'axb'), false, 'a dot is literal');
assert.equal(C.patternMatches('a+b', 'a+b'), true, 'regex metacharacters stay literal');
assert.equal(C.patternMatches('a+b', 'aab'), false);
assert.equal(C.expandTokens('%h.internal', 'h.example', 'h'), 'h.example.internal');
assert.equal(C.expandTokens('%n:%h', 'h.example', 'alias'), 'alias:h.example');
assert.equal(C.expandTokens('100%', 'h', 'h'), '100%');
assert.equal(C.expandTokens('%%h', 'h.example', 'h'), '%h');

const parsed = C.parseConfig('User u\nHost a\n  User b\nInclude other\nMatch host x\n  User c\nHost d\n  User e');
assert.equal(parsed.blocks.length, 3, 'global plus two Host blocks');
assert.equal(parsed.blocks[0].global, true, 'the first block holds the global directives');
assert.equal(parsed.blocks[0].line, 0);
assert.equal(parsed.blocks[1].line, 2);
assert.equal(parsed.blocks[2].line, 7);
assert.equal(parsed.blocks[1].directives.length, 1);
assert.equal(parsed.blocks[2].directives.length, 1, 'a directive inside Match is not attached to the previous Host');
assert.equal(parsed.directives, 3, 'Include and Match directives are not settings');
assert.equal(parsed.skipped.length, 2);
assert.deepEqual(JSON.parse(JSON.stringify(parsed.blocks[0].patterns)), [{ text: '*', negated: false }]);

const verdict = C.blockVerdict({ patterns: [{ text: '*.example.com', negated: false }, { text: 'db.example.com', negated: true }] }, 'db.example.com');
assert.equal(verdict.matched, false);
assert.equal(verdict.excludedBy, 'db.example.com');
const positive = C.blockVerdict({ patterns: [{ text: '*.example.com', negated: false }, { text: 'db.example.com', negated: true }] }, 'web.example.com');
assert.equal(positive.matched, true);
assert.equal(positive.pattern, '*.example.com');

// ---- Independently written matcher: consume the pattern piece by piece.
function refPatternMatches(pattern, host) {
  let rest = host;
  const parts = pattern.split('*');
  if (parts.length === 1) {
    if (pattern.length !== host.length) return false;
    for (let i = 0; i < pattern.length; i += 1) {
      if (pattern[i] === '?') continue;
      if (pattern[i] !== host[i]) return false;
    }
    return true;
  }
  const head = parts[0];
  if (host.slice(0, head.length).length !== head.length) return false;
  for (let i = 0; i < head.length; i += 1) {
    if (head[i] === '?') continue;
    if (head[i] !== host[i]) return false;
  }
  rest = host.slice(head.length);
  for (let p = 1; p < parts.length; p += 1) {
    const chunk = parts[p];
    const last = p === parts.length - 1;
    if (chunk === '') { if (last) return true; continue; }
    if (last) {
      if (rest.length < chunk.length) return false;
      const tail = rest.slice(-chunk.length);
      for (let i = 0; i < chunk.length; i += 1) {
        if (chunk[i] === '?') continue;
        if (chunk[i] !== tail[i]) return false;
      }
      return true;
    }
    let found = false;
    for (let offset = 0; offset + chunk.length <= rest.length; offset += 1) {
      let okay = true;
      for (let i = 0; i < chunk.length; i += 1) {
        if (chunk[i] === '?' || chunk[i] === rest[offset + i]) continue;
        okay = false;
        break;
      }
      if (okay) { rest = rest.slice(offset + chunk.length); found = true; break; }
    }
    if (!found) return false;
  }
  return true;
}

const seeded = (() => {
  let state = 202612010602;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
})();
const pick = (list) => list[Math.floor(seeded() * list.length)];

const patternPool = ['a', 'b', 'web1', '*.example.com', 'web?', '*', 'a.example.com', '?', 'prod-*', '*internal', 'a?b', 'x*y*z'];
const hostPool = ['a', 'b', 'web1', 'web12', 'a.example.com', 'x.example.com', 'prod-1', 'a.b', 'internal', 'axybz'];
for (let trial = 0; trial < 500; trial += 1) {
  const pattern = pick(patternPool);
  const host = pick(hostPool);
  assert.equal(C.patternMatches(pattern, host), refPatternMatches(pattern, host),
    'trial ' + trial + ': ' + pattern + ' against ' + host);
}

// ---- A second resolver: same file, different route to the answer.
function refResolve(text, host) {
  const lines = text.split(/\r?\n/);
  const blocks = [{ global: true, patterns: [{ text: '*', negated: false }], directives: [] }];
  let current = blocks[0];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].replace(/(^|\s)#.*$/, '').trim();
    if (!line) continue;
    const m = /^([A-Za-z][A-Za-z0-9]*)\s*[=\s]\s*(.+)$/.exec(line);
    if (!m) continue;
    const keyword = m[1].toLowerCase();
    const value = m[2].trim();
    if (keyword === 'host') {
      const patterns = value.split(/\s+/).map((part) => part[0] === '!'
        ? { text: part.slice(1), negated: true } : { text: part, negated: false });
      current = { global: false, patterns, directives: [] };
      blocks.push(current);
      continue;
    }
    if (keyword === 'match' || keyword === 'include') continue;
    current.directives.push({ keyword, value });
  }
  const chosen = {};
  const identities = [];
  for (const block of blocks) {
    const negatives = block.patterns.filter((p) => p.negated);
    const positives = block.patterns.filter((p) => !p.negated);
    if (negatives.some((p) => refPatternMatches(p.text, host))) continue;
    if (!positives.some((p) => refPatternMatches(p.text, host))) continue;
    for (const directive of block.directives) {
      if (directive.keyword === 'identityfile') {
        if (!identities.includes(directive.value)) identities.push(directive.value);
      } else if (['hostname', 'user', 'port', 'proxyjump'].includes(directive.keyword)) {
        if (chosen[directive.keyword] === undefined) chosen[directive.keyword] = directive.value;
      }
    }
  }
  return { chosen, identities };
}

const directivePool = {
  hostname: ['h1.example', 'h2.example', 'inner.host'],
  user: ['root', 'deploy', 'svc'],
  port: ['22', '2222', '2200'],
  proxyjump: ['bastion', 'jump:22'],
  identityfile: ['~/k1', '~/k2', '~/k1']
};
for (let trial = 0; trial < 300; trial += 1) {
  const lines = [];
  if (seeded() < 0.3) {
    const key = pick(['user', 'port', 'identityfile']);
    lines.push(key[0].toUpperCase() + key.slice(1) + ' ' + pick(directivePool[key]));
  }
  const blockCount = 1 + Math.floor(seeded() * 4);
  for (let b = 0; b < blockCount; b += 1) {
    const patterns = [pick(patternPool)];
    if (seeded() < 0.4) patterns.push('!' + pick(['a', 'b', 'web1']));
    lines.push('Host ' + patterns.join(' '));
    const count = Math.floor(seeded() * 3);
    for (let d = 0; d < count; d += 1) {
      const key = pick(Object.keys(directivePool));
      lines.push('  ' + key[0].toUpperCase() + key.slice(1) + ' ' + pick(directivePool[key]));
    }
  }
  const text = lines.join('\n');
  const host = pick(hostPool);
  const result = C.resolve({ config: text, host });
  const reference = refResolve(text, host);
  assert.equal(result.user, reference.chosen.user === undefined ? null : reference.chosen.user,
    'trial ' + trial + ': user\n' + text + '\n@' + host);
  assert.equal(result.port, reference.chosen.port === undefined ? null : String(+reference.chosen.port),
    'trial ' + trial + ': port\n' + text + '\n@' + host);
  assert.equal(result.proxyjump, reference.chosen.proxyjump === undefined ? null : reference.chosen.proxyjump,
    'trial ' + trial + ': proxyjump\n' + text + '\n@' + host);
  assert.equal(result.identities.join(','), reference.identities.join(','),
    'trial ' + trial + ': identity files\n' + text + '\n@' + host);
  const expectedHostname = reference.chosen.hostname === undefined ? host.toLowerCase() : reference.chosen.hostname.toLowerCase();
  assert.equal(result.hostname, expectedHostname, 'trial ' + trial + ': hostname\n' + text + '\n@' + host);
  assert.equal(result.matchedBlocks.length, result.matchedCount, 'trial ' + trial + ': matched count');
  assert.ok(result.fromFile <= result.settings.length, 'trial ' + trial + ': file rows are a subset');
  assert.equal(result.matchedCount, result.blocks.filter((block) => !block.global && block.matched).length,
    'trial ' + trial + ': matched blocks agree with the block table');
}

// ---- The sample configuration the page opens on.
const sample = C.resolve({ config: SAMPLE, host: 'web1' });
assert.equal(sample.hostname, 'web1.example.com');
assert.equal(sample.user, 'deploy');
assert.equal(sample.port, '2222');
assert.equal(sample.proxyjump, null);
assert.equal(sample.identities.join('|'), '~/.ssh/id_web1|~/.ssh/id_default');
assert.equal(sample.matchedBlocks.join(','), '5,17');
assert.equal(sample.others.length, 1, 'ServerAliveInterval is reported but not resolved');
assert.equal(sample.others[0].keyword, 'ServerAliveInterval');
assert.match(sample.summary, /^2 of 4 Host blocks match web1; 5 of 6 settings come from the file\.$/);

// ---- Catalog record, uniqueness and every recorded case.
const folded = new Set();
for (const tool of catalog.tools.filter((tool) => tool.slug !== slug)) {
  folded.add(tool.slug);
  folded.add(tool.name.toLowerCase());
  for (const alias of tool.aliases || []) folded.add(alias.toLowerCase());
}
assert.ok(!folded.has(entry.slug), 'slug collides');
assert.ok(!folded.has(entry.name.toLowerCase()), 'name collides');
for (const alias of entry.aliases) assert.ok(!folded.has(alias.toLowerCase()), 'alias collides: ' + alias);
assert.equal(entry.category, 'Developer');
assert.equal(entry.subcategory, 'Analysis & validation');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.reviewedAt, null);
assert.equal(entry.listed, true);
assert.equal(entry.sources.length, 2, 'two published sources');
assert.ok(entry.sources.every((source) => /^https:\/\//.test(source.url)), 'sources are https');
assert.ok(entry.sources.some((source) => source.url.includes('ssh_config.5')), 'the ssh_config manual is cited');
assert.ok(entry.method.length > 1500, 'method explains parsing, matching, precedence and limits');
assert.ok(entry.tags.includes('ssh') && entry.tags.includes('host-matching'));
assert.ok(!/https?:\/\//.test(entry.description), 'no links in the description');

const refusal = (spec) => {
  try { C.resolve(spec); } catch (error) { return { message: error.message, field: error.field }; }
  return null;
};

for (const testCase of entry.testCases) {
  const label = testCase.name;
  if (testCase.kind === 'validation') {
    const caught = refusal(testCase.input);
    assert.ok(caught, label + ': expected a refusal');
    assert.equal(caught.message, testCase.expected.expectedError, label + ': wrong message');
    assert.equal(caught.field, testCase.expected.expectedField, label + ': wrong field');
    continue;
  }
  const result = C.resolve(testCase.input);
  const expected = testCase.expected;
  for (const [key, value] of Object.entries(expected)) {
    if (key === 'ignoredCount') assert.equal(result.ignored.length, value, label + ': ignored count');
    else if (key === 'warnCount') assert.equal(result.warnings.length, value, label + ': warning count');
    else if (key === 'settingsCount') assert.equal(result.settings.length, value, label + ': settings count');
    else if (key === 'fromFile') assert.equal(result.fromFile, value, label + ': settings from the file');
    else if (key === 'identities') assert.equal(result.identities.join('|'), value.join('|'), label + ': identity files');
    else if (key === 'matchedBlocks') assert.equal(result.matchedBlocks.join(','), value.join(','), label + ': matched blocks');
    else assert.equal(result[key], value, label + ': ' + key);
  }
}

// ---- Page contract.
assert.match(html, /<html lang="en">/);
assert.match(html, /name="viewport"/);
assert.match(html, /href="\/assets\/style\.css"/);
assert.match(html, /<script src="\/assets\/app\.js"><\/script>/);
assert.match(html, /<div id="site-header"><\/div>/);
assert.match(html, /<h1>SSH Host Rule Resolver<\/h1>/);
assert.equal((html.match(/<h1>/g) || []).length, 1);
assert.ok(!/\beval\s*\(/.test(html), 'eval is not allowed');
assert.ok(!/new\s+Function\s*\(/.test(html), 'new Function is not allowed');
assert.ok(!/\.innerHTML\s*=/.test(html), 'innerHTML is not allowed');
assert.ok(!/XMLHttpRequest|fetch\(|sendBeacon|WebSocket/.test(html), 'no network calls');
assert.ok(!/onclick=|onsubmit=|oninput=/.test(html), 'no inline event handler attributes');
assert.ok(!/<script[^>]+src="https?:/.test(html), 'no remote scripts');
for (const id of ['config', 'host', 'resolve', 'err', 'summary', 'settings', 'blocks', 'others', 'warnings']) {
  assert.ok(html.includes('id="' + id + '"'), 'container ' + id);
}
for (const target of ['config', 'host']) {
  assert.ok(html.includes('for="' + target + '"'), 'label for ' + target);
}
assert.match(html, /role="alert"/);
assert.match(html, /aria-live="polite"/);
assert.match(html, /aria-live="polite" aria-atomic="true"/);
assert.match(html, /maxlength="65536"/, 'the textarea carries the documented limit');
assert.ok(html.includes('value="web1"'), 'the page opens on the example host');
assert.ok(!/<button(?![^>]*\btype=)/.test(html), 'every button declares a type');
assert.ok(!/\bsrc="\/(?!assets\/)/.test(html), 'only shared assets are loaded');
const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'no duplicate ids');

console.log(slug + ': ' + entry.testCases.length + ' catalog cases replayed');
