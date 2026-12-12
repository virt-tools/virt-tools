/* sudoers rule explainer: an independent tag and run-as propagation model as
   the oracle, the parser's own semantics, the catalog replay and the page
   contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'sudoers-rule-explainer';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* sudoers-core:start */';
const endMarker = '/* sudoers-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const A = vm.runInThisContext('(function(){\n' + core + '\nreturn SudoersCore;\n})()',
  { filename: 'sudoers-core.js' });
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

// ---- Independent oracle: tag families and run-as lists carry forward, and the
// opposite tag or a new parentheses replaces the current state. The model below
// keeps only the current state; the page must agree command by command.
const OPPOSITE = {
  PASSWD: 'NOPASSWD', NOPASSWD: 'PASSWD',
  EXEC: 'NOEXEC', NOEXEC: 'EXEC',
  SETENV: 'NOSETENV', NOSETENV: 'SETENV',
  LOG_INPUT: 'NOLOG_INPUT', NOLOG_INPUT: 'LOG_INPUT',
  LOG_OUTPUT: 'NOLOG_OUTPUT', NOLOG_OUTPUT: 'LOG_OUTPUT',
  MAIL: 'NOMAIL', NOMAIL: 'MAIL',
  INTERCEPT: 'NOINTERCEPT', NOINTERCEPT: 'INTERCEPT',
  FOLLOW: 'NOFOLLOW', NOFOLLOW: 'FOLLOW',
};
function model(specs) {
  const state = { tags: [], runas: 'root (runas_default)' };
  return specs.map((spec) => {
    if (spec.runas) state.runas = spec.runas;
    if (spec.tag) {
      const opposite = OPPOSITE[spec.tag];
      state.tags = state.tags.filter((tag) => tag !== opposite);
      if (state.tags.indexOf(spec.tag) === -1) state.tags.push(spec.tag);
    }
    return { tags: state.tags.slice().sort(), runas: state.runas };
  });
}

const tagPlan = [
  { tag: 'NOPASSWD', path: '/bin/a' },
  { path: '/bin/b' },
  { tag: 'SETENV', path: '/bin/c' },
  { tag: 'PASSWD', path: '/bin/d' },
  { path: '/bin/e' },
];
const tagPolicy = 'alice ALL = NOPASSWD: /bin/a, /bin/b, SETENV: /bin/c, PASSWD: /bin/d, /bin/e';
const tagResult = A.explain(tagPolicy);
assert.equal(tagResult.rules.length, 1);
const tagCommands = tagResult.rules[0].sections[0].commands;
assert.equal(tagCommands.length, tagPlan.length, 'every command on the line is read');
const expectedTags = model(tagPlan);
tagCommands.forEach((command, index) => {
  assert.deepEqual(command.tags.slice().sort(), expectedTags[index].tags,
    'tags carry forward at command ' + (index + 1) + ': ' + JSON.stringify(command.tags));
});
const modelNoPasswd = expectedTags.filter((state) => state.tags.indexOf('NOPASSWD') > -1).length;
assert.equal(tagResult.stats.noPasswd, modelNoPasswd,
  'the password count follows the carried tags: ' + modelNoPasswd);

const runasPlan = [
  { runas: 'user operator', path: '/bin/a' },
  { path: '/bin/b' },
  { runas: 'user root with group wheel', path: '/bin/c' },
  { path: '/bin/d' },
  { runas: 'user nobody', path: '/bin/e' },
];
const runasPolicy = 'dgb boulder = (operator) /bin/a, /bin/b, (root:wheel) /bin/c, /bin/d, (nobody) /bin/e';
const runasCommands = A.explain(runasPolicy).rules[0].sections[0].commands;
assert.equal(runasCommands.length, runasPlan.length);
let carriedRunas = 'root (runas_default)';
const expectedRunas = runasPlan.map((plan) => {
  if (plan.runas) carriedRunas = plan.runas;
  return carriedRunas;
});
runasCommands.forEach((command, index) => {
  assert.equal(command.asText, expectedRunas[index],
    'run-as carries forward at command ' + (index + 1) + ': ' + command.asText);
});

// ---- A generator over the item grammar: each item shape must be classified the
// way the manual names it, and the counts must match the input list.
function makeRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
const random = makeRandom(20261210);
const pick = (list) => list[Math.floor(random() * list.length)];
const userShapes = [
  ['alice', 'user alice'],
  ['%wheel', 'group wheel'],
  ['#1000', 'user ID 1000'],
  ['%#27', 'group ID 27'],
  ['+admins', 'netgroup admins'],
  ['ALL', 'all users'],
];
const hostShapes = [
  ['web1', 'host web1'],
  ['10.0.0.0/8', 'address 10.0.0.0/8'],
  ['192.0.2.7', 'address 192.0.2.7'],
  ['192.168.0.0/255.255.255.0', 'address 192.168.0.0/255.255.255.0'],
  ['+buildhosts', 'netgroup buildhosts'],
  ['ALL', 'all hosts'],
];
let generated = 0;
for (let round = 0; round < 150; round += 1) {
  const user = pick(userShapes);
  const host = pick(hostShapes);
  const runas = random() < 0.5 ? '(root)' : '(app)';
  const tag = random() < 0.5 ? 'NOPASSWD: ' : '';
  const command = '/usr/bin/app --flag=' + Math.floor(random() * 9);
  const policy = user[0] + ' ' + host[0] + ' = ' + runas + ' ' + tag + command;
  const result = A.explain(policy);
  const parsed = result.rules[0];
  assert.equal(parsed.users[0].text, user[1], 'user shape: ' + policy);
  assert.equal(parsed.sections[0].hosts[0].text, host[1], 'host shape: ' + policy);
  const cmd = parsed.sections[0].commands[0];
  assert.equal(cmd.asText, 'user ' + runas.slice(1, -1), 'run-as shape: ' + policy);
  assert.equal(cmd.argsText, '--flag=' + command.split('=')[1], 'arguments are kept: ' + policy);
  assert.equal(result.stats.noPasswd, tag ? 1 : 0, 'password count: ' + policy);
  assert.equal(result.stats.commands, 1, 'command count: ' + policy);
  generated += 1;
}

// ---- Semantics the manual states explicitly.
const negatedUsers = A.explain('alice, !bob ALL = /bin/ls').rules[0].users;
assert.equal(negatedUsers[0].negated, false);
assert.equal(negatedUsers[1].negated, true);
assert.ok(A.explain('alice, !bob ALL = /bin/ls').warnings.some((w) => /negated user/.test(w)),
  'a negated user is called out');

const directory = A.explain('alice ALL = /usr/local/bin/').rules[0].sections[0].commands[0];
assert.equal(directory.type, 'directory');
assert.ok(A.explain('alice ALL = /usr/local/bin/').warnings.some((w) => /not its subdirectories/.test(w)));

const noArgs = A.explain('alice ALL = /bin/ls ""').rules[0].sections[0].commands[0];
assert.equal(noArgs.argsMode, 'none');
assert.equal(A.argsSentence(noArgs), 'no arguments');

const digest = A.explain('alice ALL = sha256:abc123, sha512:def456 /bin/ls').rules[0].sections[0].commands[0];
assert.deepEqual(Array.from(digest.digests), ['sha256:abc123', 'sha512:def456']);
assert.ok(A.tagSentence(digest).indexOf('digest sha256') > -1, 'the digest is named in the detail line');

const builtin = A.explain('alice ALL = sudoedit /etc/hosts, list').rules[0].sections[0].commands;
assert.equal(builtin[0].type, 'builtin');
assert.equal(builtin[1].type, 'builtin');

const regexCommand = A.explain('alice ALL = /bin/systemctl ^(restart|status) nginx$').rules[0].sections[0].commands[0];
assert.equal(regexCommand.argsMode, 'regex');
assert.ok(/regular expression/.test(A.argsSentence(regexCommand)));

const commentLine = A.explain('# nothing here\nalice ALL = /bin/ls # trailing').rules[0];
assert.equal(commentLine.line, 2, 'the comment line is not parsed as a rule');

const continued = A.explain('alice ALL = /bin/ls, \\\n  /bin/kill').rules[0];
assert.equal(continued.sections[0].commands.length, 2, 'a continued line stays one rule');

const scopedDefaults = A.explain('Defaults@web1 env_reset, timestamp_timeout=5\nDefaults!CMDS !authenticate').defaults;
assert.equal(scopedDefaults.length, 2, 'two Defaults scopes are read');
assert.equal(scopedDefaults[0].scopeKind, 'host');
assert.equal(scopedDefaults[1].scopeKind, 'command');

for (const [policy, message] of [
  ['alice ALL = (root) ', /not followed by a command/],
  ['User_Alias OPS =', /has no members/],
  ['Sudo_Alias THING = alice', /not one of User_Alias/],
  ['alice ALL = ', /the command list is empty|the tag or option list is not followed by a command/],
  ['just some words', /neither a user specification/],
]) {
  assert.throws(() => A.explain(policy), message);
}

// ---- Catalog record, counts and uniqueness.
assert.equal(record.category, 'System');
assert.equal(record.subcategory, 'Analysis & validation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.icon, '\u{1F510}');
assert.equal(record.sources.length, 2);
assert.ok(record.sources.some((source) => source.url === 'https://www.sudo.ws/docs/man/sudoers.man/'),
  'the sudoers manual is cited');
assert.ok(record.sources.some((source) => source.url === 'https://man7.org/linux/man-pages/man8/sudo.8.html'),
  'the sudo manual is cited');
assert.ok(record.guidance.length > 60 && record.guidance.length < 520, 'guidance stays a banner');
assert.ok(record.method.length > 1400, 'the method explains the grammar and limits');
assert.ok(/run-as/.test(record.method) && /tag/.test(record.method), 'the method describes the grammar');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
for (const alias of ['Sudoers Rule Explainer', 'sudoers rule explainer', 'sudoers checker']) {
  assert.ok(record.aliases.includes(alias), 'alias present: ' + alias);
}
assert.equal(catalog.tools.length, 2906, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2644, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'System').length, 73, 'System count');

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
function command(result, index) {
  const commands = result.rules.reduce((all, rule) => all
    .concat(rule.sections[0].commands.map((cmd) => ({ cmd: cmd, rule: rule }))), []);
  return commands[index] || null;
}
function resolve(result, field) {
  const first = command(result, 0);
  const second = command(result, 1);
  const third = command(result, 2);
  switch (field) {
    case 'ruleCount': return result.rules.length;
    case 'aliasCount': return result.aliases.length;
    case 'defaultsCount': return result.defaults.length;
    case 'includeCount': return result.includes.length;
    case 'commandCount': return result.stats.commands;
    case 'noPasswdCount': return result.stats.noPasswd;
    case 'allCommandsCount': return result.stats.allCommands;
    case 'wildcardCount': return result.stats.wildcards;
    case 'warningCount': return result.warnings.length;
    case 'noteCount': return result.notes.length;
    case 'summary': return result.summary;
    case 'firstUser': return result.rules[0].users[0].text;
    case 'secondUser': return result.rules[0].users[1].text;
    case 'firstHost': return result.rules[0].sections[0].hosts[0].text;
    case 'secondHost': return result.rules[0].sections[1].hosts[0].text;
    case 'firstCommand': return first.cmd.path + (first.cmd.argsText ? ' ' + first.cmd.argsText : '');
    case 'firstArgsMode': return first.cmd.argsMode;
    case 'firstType': return first.cmd.type;
    case 'firstRunas': return first.cmd.asText;
    case 'secondRunas': return second.cmd.asText;
    case 'thirdRunas': return third.cmd.asText;
    case 'firstTags': return first.cmd.tags.join(',');
    case 'secondTags': return second.cmd.tags.join(',');
    case 'thirdTags': return third.cmd.tags.join(',');
    case 'firstDigestCount': return first.cmd.digests.length;
    case 'defaultScopeKind': return result.defaults[0].scopeKind;
    case 'firstParam': return result.defaults[0].params[0].text;
    default: throw new Error('unmapped expected field ' + field);
  }
}
let replayed = 0;
let cases = 0;
for (const testCase of record.testCases) {
  cases += 1;
  if (testCase.kind === 'validation') {
    assert.throws(() => A.explain(testCase.input.policy),
      (error) => error.message === testCase.expectedError, testCase.name);
    replayed += 1;
    continue;
  }
  const result = A.explain(testCase.input.policy);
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
assert.ok(requestedIds.length >= 8, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
assert.ok(html.includes('<label for="policy"'), 'the field is labelled');
assert.ok(html.includes('aria-describedby="policy-hint"'), 'the field explains itself');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main\b/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/@media\(max-width:720px\)/.test(html), 'the layout collapses on narrow screens');
assert.ok(/overflow-wrap:anywhere/.test(html), 'long paths wrap instead of overflowing');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs in the page');
assert.ok(!/<img\b|<iframe\b|@import|<link[^>]+href="(?!\/assets\/style\.css)/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(!/\son[a-z]+="/i.test(html), 'no inline event handlers');

console.log('sudoers rule explainer: ' + generated + ' generated specifications and '
  + tagPlan.length + ' tag plus ' + runasPlan.length + ' run-as states propagated, ' + replayed
  + ' catalog fields across ' + cases + ' cases replayed; page contract passes');
