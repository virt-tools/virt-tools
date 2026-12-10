/* iptables rule explainer: an independent rule generator as the oracle, the
   parser's own cases, the catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'iptables-rule-explainer';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* ipt-core:start */';
const endMarker = '/* ipt-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const A = vm.runInThisContext('(function(){\n' + core + '\nreturn IpTablesRuleCore;\n})()',
  { filename: 'ipt-core.js' });
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

// ---- Port and address primitives: the ranges the kernel accepts, and the
// forms it does not.
assert.equal(A.parsePort('22', 'destination port'), '22');
assert.equal(A.parsePort('1024:2048', 'source port'), '1024 to 2048');
assert.equal(A.parsePort('0:65535', 'port'), '0 to 65535');
assert.throws(() => A.parsePort('70000', 'port'), /above 65535/);
assert.throws(() => A.parsePort('10:5', 'port'), /ends before it starts/);
assert.throws(() => A.parsePort('ssh', 'port'), /does not look up service names/);
assert.equal(A.parseAddress('192.0.2.0/24', 'source address'), '192.0.2.0/24');
assert.throws(() => A.parseAddress('10.0.0.256', 'source address'), /octet above 255/);
assert.throws(() => A.parseAddress('192.0.2.0/33', 'source address'), /prefix longer than 32/);
assert.throws(() => A.parseAddress('example.com', 'source address'), /does not resolve host names/);
assert.equal(A.parseProtocol('TCP'), 'tcp');
assert.throws(() => A.parseProtocol('warp'), /not one this page names/);

// ---- Independent oracle: a rule is a table, a chain, a set of matches and one
// target. The generator writes rules from that structure; the parser must give
// back the same structure.
function makeRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
const random = makeRandom(20261202);
const pick = (list) => list[Math.floor(random() * list.length)];
const octet = () => Math.floor(random() * 256);
const randomCidr = () => octet() + '.' + octet() + '.' + octet() + '.' + octet() + '/' + pick([8, 16, 24, 32]);
const randomPort = () => 1 + Math.floor(random() * 65534);

let generated = 0;
let clausesChecked = 0;
for (let round = 0; round < 400; round += 1) {
  const table = pick(['filter', 'nat', 'mangle']);
  let chain;
  let target;
  if (table === 'filter') {
    chain = pick(['INPUT', 'FORWARD', 'OUTPUT']);
    target = pick(['ACCEPT', 'DROP', 'REJECT']);
  } else if (table === 'nat') {
    chain = pick(['PREROUTING', 'POSTROUTING']);
    target = chain === 'PREROUTING' ? 'DNAT' : pick(['MASQUERADE', 'SNAT']);
  } else {
    chain = pick(['PREROUTING', 'POSTROUTING']);
    target = 'ACCEPT';
  }
  const protocol = pick(['tcp', 'udp', 'icmp', 'all']);
  const parts = ['-t', table, '-A', chain];
  let expectedClauses = 0;
  const source = random() < 0.5 ? randomCidr() : null;
  const destination = random() < 0.4 ? randomCidr() : null;
  if (source) { parts.push('-s', source); expectedClauses += 1; }
  if (destination) { parts.push('-d', destination); expectedClauses += 1; }
  parts.push('-p', protocol); expectedClauses += 1;
  const interfaceName = 'eth' + Math.floor(random() * 4);
  if (chain === 'INPUT' || chain === 'FORWARD' || chain === 'PREROUTING') {
    if (random() < 0.5) { parts.push('-i', interfaceName); expectedClauses += 1; }
  } else if (random() < 0.5) { parts.push('-o', interfaceName); expectedClauses += 1; }
  let port = null;
  if ((protocol === 'tcp' || protocol === 'udp') && random() < 0.6) {
    port = randomPort();
    parts.push('--dport', String(port));
    expectedClauses += 1;
  }
  parts.push('-j', target);
  if (target === 'REJECT') parts.push('--reject-with', 'icmp-host-prohibited');
  if (target === 'DNAT') parts.push('--to-destination', '10.0.0.' + (1 + Math.floor(random() * 250)));
  if (target === 'SNAT') parts.push('--to-source', '198.51.100.' + (1 + Math.floor(random() * 250)));

  const rule = parts.join(' ');
  const result = A.analyse(rule);
  assert.equal(result.table, table, 'table round-trips: ' + rule);
  assert.equal(result.chain, chain, 'chain round-trips: ' + rule);
  assert.equal(result.target.name, target, 'target round-trips: ' + rule);
  assert.equal(result.protocol, protocol, 'protocol round-trips: ' + rule);
  assert.equal(result.matches.length, expectedClauses, 'match count: ' + rule);
  if (source) assert.ok(result.matches.some((m) => m.flag === '-s' && m.raw === source), 'source kept: ' + rule);
  if (destination) assert.ok(result.matches.some((m) => m.flag === '-d' && m.raw === destination), 'destination kept: ' + rule);
  if (port !== null) assert.ok(result.matches.some((m) => m.flag === '--dport' && m.raw === String(port)), 'port kept: ' + rule);
  assert.ok(result.verdict.startsWith(target + ' in ' + table + '/' + chain + ' \u2014 '),
    'verdict names the placement: ' + rule);
  clausesChecked += result.matches.length + (result.target.name ? 1 : 0);
  generated += 1;
}

// ---- The explainer's own cases: negation, modules, targets and notes.
const negated = A.analyse('-A INPUT ! -s 192.0.2.0/24 -p tcp --dport 22 -j DROP');
assert.equal(negated.matches[0].negated, true);
assert.equal(negated.matches[0].text, 'any source except 192.0.2.0/24');
assert.equal(negated.verdict,
  'DROP in filter/INPUT \u2014 any source except 192.0.2.0/24, protocol TCP, destination port 22');

const stateRule = A.analyse('-A FORWARD -m state --state ESTABLISHED,RELATED -j ACCEPT');
assert.ok(stateRule.notes.some((note) => /older conntrack matcher/.test(note)), 'the state note is given');

const logRule = A.analyse('-A INPUT -p icmp --icmp-type echo-request -j LOG');
assert.equal(logRule.warnings.length, 1, 'a LOG without a limit clause is flagged');
const limited = A.analyse('-A INPUT -p icmp -m limit --limit 5/minute -j LOG');
assert.equal(limited.warnings.length, 0, 'the limit clause silences the LOG warning');

const wrongInterface = A.analyse('-A OUTPUT -i eth0 -j ACCEPT');
assert.ok(wrongInterface.warnings.some((warning) => /-i matches an input interface/.test(warning)),
  'an input interface on OUTPUT is flagged');
const outputSide = A.analyse('-A INPUT -o eth0 -j ACCEPT');
assert.ok(outputSide.warnings.some((warning) => /-o matches an output interface/.test(warning)),
  'an output interface on INPUT is flagged');

const noTarget = A.analyse('-A INPUT -p udp --dport 53');
assert.equal(noTarget.target.name, null);
assert.ok(noTarget.notes.some((note) => /no -j target/.test(note)), 'a targetless rule is explained');

const insert = A.analyse('-I INPUT 3 -p tcp --dport 22 -j ACCEPT');
assert.equal(insert.position, 3);
assert.ok(insert.notes.some((note) => /position 3/.test(note)), 'the insert position is explained');

const chainJump = A.analyse('-A INPUT -j MYCHAIN');
assert.equal(chainJump.target.name, 'MYCHAIN');
assert.ok(chainJump.notes.some((note) => /user-defined chain/.test(note)), 'a chain jump is explained');

const natAccept = A.analyse('-t nat -A OUTPUT -j ACCEPT');
assert.ok(natAccept.warnings.some((warning) => /does not filter/.test(warning)), 'nat ACCEPT is qualified');

// ---- Refusals: wrong table shape, wrong protocol and malformed values.
assert.throws(() => A.analyse('-t nat -A POSTROUTING -j DNAT --to-destination 10.0.0.5'), /DNAT is only valid/);
assert.throws(() => A.analyse('-A INPUT -p udp -m tcp --dport 53 -j ACCEPT'), /matches protocol udp/);
assert.throws(() => A.analyse('-A INPUT -p udp --dport 25 -j REJECT --reject-with tcp-reset'), /only applies to TCP/);
assert.throws(() => A.analyse('-A INPUT -m multiport --dports 80,443 -j ACCEPT'), /needs a transport protocol/);
assert.throws(() => A.analyse('-A INPUT -p tcp -m multiport --dports 1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16 -j ACCEPT'),
  /at most 15 ports/);
assert.throws(() => A.analyse('-A INPUT -m comment --comment "' + 'x'.repeat(257) + '" -j ACCEPT'), /at most 256/);
assert.throws(() => A.analyse('-A INPUT -j LOG --log-prefix "' + 'y'.repeat(30) + '"'), /at most 29/);
assert.throws(() => A.analyse('-A INPUT -p tcp -j REJECT --reject-with nowhere'), /not a REJECT reason/);
assert.throws(() => A.analyse('-A INPUT -p tcp --syn --frobnicate -j ACCEPT'), /Unrecognised option/);
assert.throws(() => A.analyse('-R INPUT 1 -j DROP'), /does not read the -R command/);
assert.throws(() => A.analyse('*filter'), /table dump/);

// ---- Catalog record, counts and uniqueness.
assert.equal(record.category, 'IT & Networking');
assert.equal(record.subcategory, 'Analysis & validation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.icon, '\u{1F9F1}');
assert.equal(record.sources.length, 2);
assert.ok(record.sources.some((source) => source.url === 'https://man7.org/linux/man-pages/man8/iptables.8.html'),
  'the iptables manual is cited');
assert.ok(record.sources.some((source) => source.url === 'https://man7.org/linux/man-pages/man8/iptables-extensions.8.html'),
  'the extensions manual is cited');
assert.ok(record.guidance.length > 60 && record.guidance.length < 500, 'guidance stays a banner');
assert.ok(record.method.length > 900, 'the method explains the grammar and limits');
assert.ok(/token/.test(record.method) && /multiport/.test(record.method), 'the method describes the grammar');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
for (const alias of ['IPTables Rule Explainer', 'iptables rule explainer', 'iptables rule checker']) {
  assert.ok(record.aliases.includes(alias), 'alias present: ' + alias);
}
assert.equal(catalog.tools.length, 2871, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2610, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'IT & Networking').length, 72, 'IT & Networking count');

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

// ---- Replay every catalog test case through the same core.
function resolve(result, field) {
  switch (field) {
    case 'table': return result.table;
    case 'chain': return result.chain;
    case 'action': return result.action;
    case 'position': return result.position;
    case 'targetName': return result.target.name;
    case 'protocol': return result.protocol;
    case 'matchCount': return result.matches.length;
    case 'verdict': return result.verdict;
    case 'warningCount': return result.warnings.length;
    case 'noteCount': return result.notes.length;
    default: throw new Error('unmapped expected field ' + field);
  }
}
let replayed = 0;
let cases = 0;
for (const testCase of record.testCases) {
  cases += 1;
  if (testCase.kind === 'validation') {
    assert.throws(() => A.analyse(testCase.input.rule),
      (error) => error.message === testCase.expectedError, testCase.name);
    replayed += 1;
    continue;
  }
  const result = A.analyse(testCase.input.rule);
  for (const [field, expected] of Object.entries(testCase.expected)) {
    assert.deepEqual(resolve(result, field), expected, testCase.name + ' / ' + field);
    replayed += 1;
  }
}
assert.ok(cases >= 20, 'the catalog carries twenty cases');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\(["']([^"']+)["']\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 6, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
assert.ok(html.includes('<label for="rule"'), 'the field is labelled');
assert.ok(html.includes('aria-describedby="rule-hint"'), 'the field explains itself');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main\b/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/@media\(max-width:720px\)/.test(html), 'the layout collapses on narrow screens');
assert.ok(/overflow-x:auto/.test(html), 'wide tables scroll instead of overflowing');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import|<link[^>]+href="(?!\/assets\/style\.css)/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(!/\son[a-z]+="/i.test(html), 'no inline event handlers');

console.log('iptables rule explainer: ' + generated + ' generated rules and ' + clausesChecked
  + ' clauses round-tripped, ' + replayed + ' catalog fields across ' + cases
  + ' cases replayed; page contract passes');
