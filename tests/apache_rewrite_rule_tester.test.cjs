/* Regression checks for the Apache RewriteRule tester core, catalog cases and page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'apache-rewrite-rule-tester';
const html = fs.readFileSync(path.join(root, `frontend/tools/${slug}/index.html`), 'utf8');
const start = html.indexOf('/* apache-rewrite-core:start */');
const end = html.indexOf('/* apache-rewrite-core:end */');
assert.ok(start > -1 && end > start, 'apache rewrite core markers missing');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(html.slice(start, end) + '\nmodule.exports = ApacheRewrite;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const matches = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(matches.length, 1, 'catalog slug must exist exactly once');
const entry = matches[0];
assert.equal(entry.category, 'Developer');
assert.equal(entry.subcategory, 'Analysis & validation');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.listed, true);
assert.equal(entry.reviewedAt, null);
assert.ok(Array.isArray(entry.aliases) && entry.aliases.length >= 10, 'aliases present');
assert.ok(Array.isArray(entry.sources) && entry.sources.length >= 3, 'sources present');
assert.ok(typeof entry.method === 'string' && entry.method.length > 800, 'method documented');
assert.ok(entry.testCases.length >= 8, 'catalog cases present');
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((child) => child.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Developer').length, 74, 'Developer count');

const slugs = new Set(catalog.tools.map((tool) => tool.slug));
assert.equal(slugs.size, catalog.tools.length, 'slugs unique');
const names = catalog.tools.map((tool) => tool.name.toLowerCase());
assert.equal(new Set(names).size, names.length, 'names unique');
const aliases = catalog.tools.flatMap((tool) => (tool.slug === slug ? [] : tool.aliases || []))
  .map((alias) => alias.toLowerCase());
for (const alias of entry.aliases) {
  assert.ok(!aliases.includes(alias.toLowerCase()), `alias ${alias} is already used`);
}
assert.ok(!catalog.tools.some((tool) => tool.slug !== slug &&
  /apache|htaccess|mod_rewrite|rewrite rule|rewritecond/i.test([tool.name, ...(tool.aliases || []), ...(tool.tags || [])].join(' '))),
'no other Apache rewrite tool');

const failure = (input) => {
  try {
    C.analyze(input);
  } catch (error) {
    return error.message;
  }
  return null;
};
const request = (overrides) => Object.assign({
  rules: 'RewriteEngine On\nRewriteRule ^x$ /y [L]',
  path: '/x',
  query: '',
  host: 'www.example.com',
  prefix: '/',
  scheme: 'https',
  method: 'GET',
  files: ''
}, overrides);

// --- Parser. ---
const parsed = C.parseRules('RewriteEngine On\nRewriteBase /shop/\nRewriteCond %{HTTPS} off\nRewriteRule ^a$ b.php [L]\nOptions +FollowSymLinks');
assert.equal(parsed.rules.length, 1);
assert.equal(parsed.base, '/shop');
assert.equal(parsed.ignored, 1);
assert.equal(parsed.rules[0].conds.length, 1);
assert.equal(C.parseRules('RewriteEngine On\nRewriteRule ^a$ b').engine, true);
assert.equal(C.parseRules('RewriteRule ^a$ b').engine, false);
assert.equal(C.parseRules('RewriteRule ^a$ b').engineSet, false);
assert.equal(C.parseRules('RewriteEngine On\nRewriteRule ^a$ b\nRewriteCond %{HTTPS} off').orphanConditions, 1);
assert.match(failure(request({ rules: 'RewriteEngine On\nRewriteCond %{HTTPS} off' })), /No RewriteRule lines found/);
assert.equal(failure(request({ rules: 'RewriteEngine On\nRewriteRule ^a$ b' })), null);
assert.match(failure(request({ rules: 'RewriteEngine On\nRewriteRule ^a$ "b [L]' })), /unterminated quote|more than three arguments/);
assert.match(failure(request({ rules: 'RewriteEngine On\nRewriteRule ^a$ b [L' })), /must be written as \[L,QSA\]/);
assert.match(failure(request({ rules: 'RewriteEngine On\nRewriteRule [a- b' })), /pattern that does not compile/);
assert.match(failure(request({ rules: 'RewriteEngine On\nRewriteCond %{HTTPS} off [NV]\nRewriteRule ^a$ b' })), /condition flag/);
assert.match(failure(request({ rules: 'RewriteEngine On\nRewriteBase shop/\nRewriteRule ^a$ b' })), /must start with \//);
assert.match(failure(request({ rules: '  ' })), /Paste at least one/);
assert.equal(failure(request({ rules: 'Options +FollowSymLinks' })), 'No RewriteRule lines found; this page tests RewriteRule rulesets.');
assert.equal(C.matchPathFor('/shop/item/1', '/shop'), 'item/1');
assert.equal(C.matchPathFor('/shop', '/shop'), '');
assert.equal(C.matchPathFor('/shopx', '/shop'), null);
assert.equal(C.matchPathFor('/', '/'), '');
assert.equal(C.normalizePrefix('/shop///'), '/shop');
assert.equal(C.normalizePrefix(''), '/');

// --- Catalog cases. ---
for (const testCase of entry.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, `${testCase.name} error`);
    continue;
  }
  const result = C.analyze(testCase.input);
  for (const key of ['outcome', 'status', 'path', 'query', 'location', 'passCount']) {
    if (key in testCase.expected) {
      assert.equal(result[key], testCase.expected[key], `${testCase.name} ${key}`);
    }
  }
}

// --- Pass, query and flag semantics. ---
const lThenEnd = C.analyze(request({ rules: 'RewriteEngine On\nRewriteRule ^a$ b [L]\nRewriteRule ^b$ c', path: '/a' }));
assert.equal(lThenEnd.path, '/c');
assert.equal(lThenEnd.passCount, 3);
const endedPass = C.analyze(request({ rules: 'RewriteEngine On\nRewriteRule ^a$ b [END]\nRewriteRule ^b$ c', path: '/a' }));
assert.equal(endedPass.path, '/b');
assert.equal(endedPass.passCount, 1);
const same = C.analyze(request({ rules: 'RewriteEngine On\nRewriteRule ^x$ /x [L]' }));
assert.equal(same.passCount, 1);
const qsa = C.analyze(request({ rules: 'RewriteEngine On\nRewriteRule ^x$ /y?a=1 [QSA,L]', query: 'b=2' }));
assert.equal(qsa.query, 'a=1&b=2');
const qsdOwn = C.analyze(request({ rules: 'RewriteEngine On\nRewriteRule ^x$ /y?a=1 [QSD,L]', query: 'b=2' }));
assert.equal(qsdOwn.query, 'a=1');
const strip = C.analyze(request({ rules: 'RewriteEngine On\nRewriteRule ^(.*)$ /go/$1 [END]', path: '/a/b' }));
assert.equal(strip.path, '/go/a/b');
const catchAllLoop = C.analyze(request({ rules: 'RewriteEngine On\nRewriteRule ^(.*)$ /go/$1 [L]', path: '/a/b' }));
assert.equal(catchAllLoop.outcome, 'error');
assert.equal(catchAllLoop.status, 500);
assert.equal(catchAllLoop.passCount, 10);
const redirect = C.analyze(request({ rules: 'RewriteEngine On\nRewriteRule ^x$ /y [R=308,L]' }));
assert.equal(redirect.status, 308);
assert.equal(redirect.location, 'https://www.example.com/y');
const absolute = C.analyze(request({ rules: 'RewriteEngine On\nRewriteRule ^x$ http://other.example/z?q=1 [L]' }));
assert.equal(absolute.outcome, 'redirect');
assert.equal(absolute.status, 302);
assert.equal(absolute.location, 'http://other.example/z?q=1');
const absoluteKeepsQuery = C.analyze(request({ rules: 'RewriteEngine On\nRewriteRule ^x$ https://other.example/z [L]', query: 'q=1' }));
assert.equal(absoluteKeepsQuery.location, 'https://other.example/z?q=1');
const absoluteQsa = C.analyze(request({ rules: 'RewriteEngine On\nRewriteRule ^x$ https://other.example/z?a=1 [QSA,L]', query: 'b=2' }));
assert.equal(absoluteQsa.location, 'https://other.example/z?a=1&b=2');
const absoluteQsd = C.analyze(request({ rules: 'RewriteEngine On\nRewriteRule ^x$ https://other.example/z [QSD,L]', query: 'q=1' }));
assert.equal(absoluteQsd.location, 'https://other.example/z');
const noFlag = C.analyze(request({ rules: 'RewriteEngine On\nRewriteRule ^x$ /y' }));
assert.equal(noFlag.path, '/y');
assert.equal(noFlag.passCount, 2);
const condFail = C.analyze(request({ rules: 'RewriteEngine On\nRewriteCond %{HTTP_HOST} ^api\\.\nRewriteRule ^x$ /y [L]' }));
assert.equal(condFail.outcome, 'serve');
assert.equal(condFail.path, '/x');
assert.equal(condFail.rows[0].outcome, 'condition failed');
const negated = C.analyze(request({ rules: 'RewriteEngine On\nRewriteCond %{HTTPS} !on\nRewriteRule ^x$ /y [L]', scheme: 'http' }));
assert.equal(negated.path, '/y');
const compare = C.analyze(request({ rules: 'RewriteEngine On\nRewriteCond %{REQUEST_METHOD} =POST\nRewriteRule ^x$ /p [L]', method: 'GET' }));
assert.equal(compare.path, '/x');
assert.equal(compare.rows[0].outcome, 'condition failed');
const directory = C.analyze(request({ rules: 'RewriteEngine On\nRewriteCond %{REQUEST_FILENAME} -d\nRewriteRule ^(.*)$ /index.php [END]', path: '/docs/', files: '/docs/' }));
assert.equal(directory.path, '/index.php');
const outside = C.analyze(request({ rules: 'RewriteEngine On\nRewriteRule ^x$ /y', path: '/other/x', prefix: '/shop' }));
assert.equal(outside.outcome, 'serve');
assert.equal(outside.path, '/other/x');
assert.match(outside.notes.join(' '), /is outside \/shop/);
const engineOff = C.analyze(request({ rules: 'RewriteRule ^x$ /y [L]' }));
assert.equal(engineOff.path, '/x');
assert.equal(engineOff.passCount, 0);
assert.match(engineOff.verdict.title, /engine is off/);

// --- Independent model over generated single-rule rulesets. ---
let seed = 20261212;
const next = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const pick = (list) => list[Math.floor(next() * list.length)];
const patterns = ['^a$', '^b$', '^a/(.*)$', '^page\\.html$', '^x', '^(.*)$', '^item/([a-z0-9-]+)$'];
const prefixes = ['/', '/shop'];
const substitutions = ['/target', '/target/$1', 'target.php', '-', '/go?k=v', '/abs?k=v'];
const flagSets = [[], ['L'], ['END'], ['NC', 'L'], ['R=301', 'L'], ['QSA', 'L'], ['QSD', 'L'], ['F', 'L'], ['G', 'L']];
const paths = ['/', '/a', '/b', '/a/1/x', '/page.html', '/x1', '/item/red-mug', '/other', '/docs/'];
const queries = ['', 'q=1'];

for (let index = 0; index < 400; index += 1) {
  const prefix = pick(prefixes);
  const pattern = pick(patterns);
  const substitution = pick(substitutions);
  const flags = pick(flagSets);
  const path = pick(paths);
  const query = pick(queries);
  const ruleText = `RewriteRule ${pattern} ${substitution}${flags.length ? ' [' + flags.join(',') + ']' : ''}`;
  if (pattern === '^(.*)$') continue;
  const input = request({
    rules: 'RewriteEngine On\n' + ruleText,
    path: prefix === '/' ? path : prefix + (path === '/' ? '' : path),
    query,
    prefix
  });
  const target = input.path;
  const stripped = prefix === '/' ? (target === '/' ? '' : target.slice(1))
    : (target === prefix ? '' : target.slice(prefix.length + 1));
  const re = new RegExp(pattern, flags.includes('NC') ? 'i' : '');
  const match = re.exec(stripped);
  let expected;
  if (!match) {
    expected = { outcome: 'serve', status: 200, path: target, query };
  } else {
    const captures = Array.from(match);
    let raw = substitution;
    if (raw.includes('%')) throw new Error('unexpected variable in sweep');
    raw = raw.replace(/\$([0-9])/g, (whole, digit) => captures[Number(digit)] == null ? '' : captures[Number(digit)]);
    const isAbsolute = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw);
    let ownQuery = null;
    if (!isAbsolute && raw.includes('?')) {
      ownQuery = raw.slice(raw.indexOf('?') + 1);
      raw = raw.slice(0, raw.indexOf('?'));
    }
    let nextPath = target;
    if (raw === '-') nextPath = target;
    else if (raw.charAt(0) === '/') nextPath = raw;
    else nextPath = (prefix === '/' ? '' : prefix) + '/' + raw;
    let nextQuery = query;
    if (isAbsolute) {
      nextQuery = query;
    } else if (ownQuery !== null) {
      nextQuery = flags.includes('QSA') && query ? ownQuery + '&' + query : ownQuery;
    } else if (flags.includes('QSD')) {
      nextQuery = '';
    }
    if (flags.includes('F')) expected = { outcome: 'forbidden', status: 403 };
    else if (flags.includes('G')) expected = { outcome: 'gone', status: 410 };
    else if (flags.some((flag) => flag === 'R' || flag.startsWith('R=')) || isAbsolute) {
      const redirectFlag = flags.find((flag) => flag === 'R' || flag.startsWith('R='));
      const code = redirectFlag && redirectFlag.includes('=') ? Number(redirectFlag.split('=')[1]) : (redirectFlag ? 302 : 302);
      const location = isAbsolute ? raw + (ownQuery !== null ? '?' + ownQuery : '') + (nextQuery ? '?' + nextQuery : '')
        : input.scheme + '://' + input.host + nextPath + (nextQuery ? '?' + nextQuery : '');
      expected = { outcome: 'redirect', status: code, location };
    } else {
      expected = { outcome: 'serve', status: 200, path: nextPath, query: nextQuery };
    }
  }
  const result = C.analyze(input);
  assert.equal(result.outcome, expected.outcome, `generated ${index}: outcome for ${ruleText} on ${target}?${query}`);
  assert.equal(result.status, expected.status, `generated ${index}: status for ${ruleText} on ${target}`);
  if (expected.path != null) assert.equal(result.path, expected.path, `generated ${index}: path for ${ruleText} on ${target}`);
  if (expected.query != null) assert.equal(result.query, expected.query, `generated ${index}: query for ${ruleText} on ${target}`);
  if (expected.location != null) assert.equal(result.location, expected.location, `generated ${index}: location for ${ruleText} on ${target}`);
  assert.ok(result.rows.length >= 1, `generated ${index}: trace row`);
}

// --- Page contract. ---
assert.match(html, /<h1>Apache RewriteRule Tester<\/h1>/);
assert.match(html, /id="result-out"/);
assert.match(html, /role="status" aria-live="polite"/);
assert.match(html, /type="submit"/);
assert.match(html, /<label for="rules">/);
assert.match(html, /<label for="path">/);
assert.match(html, /<label for="prefix">/);
assert.ok(!/onclick=|oninput=|onchange=/.test(html), 'no inline event handlers');
assert.ok(!/src="https?:/.test(html), 'no remote scripts');

console.log(`apache-rewrite-rule-tester: ${entry.testCases.length} catalog cases and 400 generated rules passed`);
