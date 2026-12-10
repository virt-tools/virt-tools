/* MTA-STS policy builder: catalog replay, an independent assembly reference,
   RFC 8461 limits, refusals and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'mta-sts-policy-builder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* mta-sts-core:start */';
const endMarker = '/* mta-sts-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = MtaStsCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.run(input));
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};

// ---- Exported contract.
assert.equal(C.LIMITS.maxAgeMax, 31557600);
assert.equal(C.LIMITS.idMax, 32);
assert.equal(C.LIMITS.recommendMaxAge, 604800);
assert.deepEqual(plain(C.MODES), ['enforce', 'testing', 'none']);
assert.equal(typeof C.MODE_TEXT.enforce, 'string');
assert.equal(typeof C.MESSAGES.mxWildcard, 'string');
assert.deepEqual(plain(Object.keys(C)).sort(), ['LIMITS', 'MESSAGES', 'MODES', 'MODE_TEXT', 'parseDomain', 'parseMaxAge', 'run']);

const base = { domain: 'example.com', mode: 'enforce', id: '20261130184200Z', maxAge: '604800', mx: 'mail1.example.com\nmail2.example.com' };

// ---- Hand-worked default: two exact MX patterns, one week of caching.
const standard = run(base);
assert.equal(standard.domain, 'example.com');
assert.equal(standard.mode, 'enforce');
assert.equal(standard.maxAge, 604800);
assert.equal(standard.mxCount, 2);
assert.equal(standard.wildcardCount, 0);
assert.equal(standard.lines.length, 5);
assert.equal(standard.body, 'version: STSv1\r\nmode: enforce\r\nmx: mail1.example.com\r\nmx: mail2.example.com\r\nmax_age: 604800');
assert.equal(standard.body.split('\r\n').length, 5, 'CRLF-separated fields');
assert.equal(standard.txtName, '_mta-sts.example.com');
assert.equal(standard.txtValue, 'v=STSv1; id=20261130184200Z');
assert.equal(standard.txtZone, '_mta-sts.example.com. IN TXT "v=STSv1; id=20261130184200Z"');
assert.equal(standard.policyHost, 'mta-sts.example.com');
assert.equal(standard.policyUrl, 'https://mta-sts.example.com/.well-known/mta-sts.txt');
assert.deepEqual(standard.warnings, [], 'a two-host enforce policy with a week of caching warns about nothing');

// ---- Case, a trailing dot and duplicate lines are normalised.
const normalised = run({ domain: 'Example.COM.', mode: 'Enforce', id: base.id, maxAge: '604800', mx: 'Mail.Example.com.\nmail.example.com\n*.Example.NET\n' });
assert.equal(normalised.domain, 'example.com');
assert.equal(normalised.mode, 'enforce');
assert.deepEqual(normalised.mx, ['mail.example.com', '*.example.net']);
assert.equal(normalised.mxCount, 2);
assert.equal(normalised.wildcardCount, 1);
assert.deepEqual(normalised.warnings, [
  'A wildcard covers exactly one label, so *.example.net matches mx1.example.net but not deep.mx1.example.net.',
  'Duplicate MX pattern listed once: mail.example.com.'
]);

// ---- Mode none needs no MX and withdraws the policy.
const withdrawn = run({ domain: 'example.com', mode: 'none', id: '1', maxAge: '604800', mx: '' });
assert.equal(withdrawn.mxCount, 0);
assert.equal(withdrawn.body, 'version: STSv1\r\nmode: none\r\nmax_age: 604800');
assert.deepEqual(withdrawn.warnings, ['Mode none withdraws the policy: senders treat the domain as having no active policy.']);

// ---- Mode testing reports but does not block.
const testing = run({ domain: 'example.com', mode: 'testing', id: '2', maxAge: '604800', mx: 'mail.example.com' });
assert.deepEqual(testing.warnings, [
  'Testing mode reports TLS failures without blocking delivery; switch to enforce once reports stay clean.',
  'Only one exact MX pattern is listed; every host that can answer MX for the domain must match it in enforce mode.'
]);

// ---- max_age boundaries.
const yearLong = run({ domain: 'example.com', mode: 'none', id: '3', maxAge: '31557600', mx: '' });
assert.equal(yearLong.maxAge, 31557600);
const shortLived = run({ domain: 'example.com', mode: 'enforce', id: '4', maxAge: '604799', mx: 'mail1.example.com\nmail2.example.com' });
assert.deepEqual(shortLived.warnings, ['max_age 604799 is shorter than one week; RFC 8461 expects weeks or more.']);
const instant = run({ domain: 'example.com', mode: 'enforce', id: '5', maxAge: '0', mx: 'mail1.example.com\nmail2.example.com' });
assert.equal(instant.maxAge, 0);
assert.deepEqual(instant.warnings, ['max_age 0 expires the policy at once, so senders keep no cached copy.']);

// ---- An independent assembly reference, swept over generated valid inputs.
let seed = 20261130;
const random = () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296;
};
const pick = (list) => list[Math.floor(random() * list.length)];
const letters = 'abcdefghijklmnopqrstuvwxyz';
function label() {
  const length = 1 + Math.floor(random() * 12);
  let text = pick(letters.split(''));
  for (let index = 1; index < length; index += 1) text += pick((letters + '0123456789-').split(''));
  return text.replace(/-$/, 'x');
}
let swept = 0;
for (let trial = 0; trial < 200; trial += 1) {
  const domain = label() + '.' + pick(['example', 'test', 'invalid']);
  const mode = pick(['enforce', 'testing', 'none']);
  const maxAge = pick(['0', '86400', '604800', '31557600', String(Math.floor(random() * 31557601))]);
  const idLength = 1 + Math.floor(random() * 32);
  let id = '';
  for (let index = 0; index < idLength; index += 1) id += pick((letters.toUpperCase() + letters + '0123456789').split(''));
  const patterns = [];
  const count = 1 + Math.floor(random() * 3);
  for (let index = 0; index < count; index += 1) {
    patterns.push((trial % 3 === 0 && index === 1 ? '*.' : '') + 'mx' + index + '.' + pick(['example', 'test', 'invalid']));
  }
  const input = { domain: domain.toUpperCase() + '.', mode, id, maxAge, mx: patterns.join('\n') + '\n' };
  const result = run(input);

  const expectedLines = ['version: STSv1', 'mode: ' + mode].concat(patterns.map((value) => 'mx: ' + value), ['max_age: ' + Number(maxAge)]);
  assert.equal(result.domain, domain, 'normalised domain ' + trial);
  assert.equal(result.body, expectedLines.join('\r\n'), 'body ' + trial);
  assert.equal(result.txtName, '_mta-sts.' + domain, 'txt name ' + trial);
  assert.equal(result.txtValue, 'v=STSv1; id=' + id, 'txt value ' + trial);
  assert.equal(result.policyUrl, 'https://mta-sts.' + domain + '/.well-known/mta-sts.txt', 'policy url ' + trial);
  assert.equal(result.maxAge, Number(maxAge), 'max_age ' + trial);
  assert.equal(result.mxCount, patterns.length, 'mx count ' + trial);
  assert.equal(result.wildcardCount, patterns.filter((value) => value.slice(0, 2) === '*.').length, 'wildcard count ' + trial);
  assert.equal(result.body.split('\r\n').filter((line) => line.indexOf('mx: ') === 0).length, patterns.length, 'one mx line per pattern ' + trial);
  assert.equal(result.lines.every((line) => /^(version|mode|mx|max_age): \S/.test(line)), true, 'field syntax ' + trial);
  if (maxAge === '0') assert.ok(result.warnings.some((text) => /expires the policy at once/.test(text)), 'zero max_age warning');
  if (Number(maxAge) > 0 && Number(maxAge) < 604800) assert.ok(result.warnings.some((text) => /shorter than one week/.test(text)), 'short max_age warning');
  swept += 1;
}
assert.equal(swept, 200);

// ---- Bounds are inclusive.
assert.equal(run({ domain: 'example.com', mode: 'none', id: 'A'.repeat(32), maxAge: '31557600', mx: '' }).maxAge, 31557600);
assert.equal(run({ domain: 'example.com', mode: 'none', id: 'a', maxAge: '0', mx: '' }).maxAge, 0);
assert.equal(run({ domain: 'a'.repeat(63) + '.example', mode: 'none', id: '9', maxAge: '604800', mx: '' }).domain.length, 71);
assert.equal(C.parseDomain('xn--bcher-kva.example'), 'xn--bcher-kva.example');
assert.equal(C.parseMaxAge(' 604800 '), 604800);

// ---- Refusals stay specific.
assert.equal(failure(Object.assign({}, base, { domain: '' })), 'Enter the policy domain, such as example.com.');
assert.equal(failure(Object.assign({}, base, { domain: 'https://example.com' })),
  'Enter a bare domain, without a scheme, path, port, @, brackets or spaces, not "https://example.com".');
assert.equal(failure(Object.assign({}, base, { domain: 'example.com/path' })),
  'Enter a bare domain, without a scheme, path, port, @, brackets or spaces, not "example.com/path".');
assert.equal(failure(Object.assign({}, base, { domain: 'bücher.example' })),
  'Enter the Punycode A-label for an internationalized domain, such as xn--bcher-kva.example, not "bücher.example".');
assert.equal(failure(Object.assign({}, base, { domain: 'localhost' })),
  'The policy domain needs at least two labels, such as example.com, not "localhost".');
assert.equal(failure(Object.assign({}, base, { domain: 'mail_server.example.com' })),
  'Domain label "mail_server" must be 1 to 63 letters, digits or hyphens and cannot start or end with a hyphen.');
assert.equal(failure(Object.assign({}, base, { domain: '-bad.example.com' })),
  'Domain label "-bad" must be 1 to 63 letters, digits or hyphens and cannot start or end with a hyphen.');
assert.equal(failure(Object.assign({}, base, { mode: 'strict' })), 'Choose enforce, testing or none.');
assert.equal(failure(Object.assign({}, base, { id: '' })), 'Enter a policy id; it must change whenever the policy changes.');
assert.equal(failure(Object.assign({}, base, { id: 'a-b' })), 'The policy id must be 1 to 32 letters or digits, not "a-b".');
assert.equal(failure(Object.assign({}, base, { id: 'a'.repeat(33) })),
  'The policy id must be 1 to 32 letters or digits, not "' + 'a'.repeat(33) + '".');
assert.equal(failure(Object.assign({}, base, { maxAge: '' })), 'Enter max_age in seconds, such as 604800.');
assert.equal(failure(Object.assign({}, base, { maxAge: '1e5' })), 'max_age must be a whole number of seconds, not "1e5".');
assert.equal(failure(Object.assign({}, base, { maxAge: '-1' })), 'max_age must be a whole number of seconds, not "-1".');
assert.equal(failure(Object.assign({}, base, { maxAge: '31557601' })), 'max_age must be between 0 and 31557600 seconds.');
assert.equal(failure(Object.assign({}, base, { mx: '' })), 'List at least one MX host, one per line, or choose mode none.');
assert.equal(failure(Object.assign({}, base, { mx: '   \n\n' })), 'List at least one MX host, one per line, or choose mode none.');
assert.equal(failure(Object.assign({}, base, { mx: 'mail.*.example.com' })),
  'A wildcard may only be the whole leftmost label, written *.example.net, not "mail.*.example.com".');
assert.equal(failure(Object.assign({}, base, { mx: '*.*.example.com' })),
  'A wildcard may only be the whole leftmost label, written *.example.net, not "*.*.example.com".');
assert.equal(failure(Object.assign({}, base, { mx: 'mail.example.com:25' })),
  'MX pattern "mail.example.com:25" is not a hostname or a *.hostname wildcard.');
assert.equal(failure(Object.assign({}, base, { mx: 'mail host.example.com' })),
  'MX pattern "mail host.example.com" is not a hostname or a *.hostname wildcard.');
assert.equal(failure(Object.assign({}, base, { mx: 'mailhost' })),
  'MX pattern "mailhost" needs at least two labels, such as mail.example.com.');
assert.equal(failure(Object.assign({}, base, { mx: 'b\u00fccher.example' })),
  'MX pattern "b\u00fccher.example" must be written as ASCII; use Punycode for an internationalized name.');

// ---- Catalog replay.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');
assert.equal(record.name, 'MTA-STS Policy Builder');
assert.equal(record.category, 'Security');
assert.equal(record.subcategory, 'Generation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.sources.length, 1, 'one primary reference');
assert.equal(record.sources[0].url, 'https://www.rfc-editor.org/rfc/rfc8461.html');
assert.equal(record.testCases.filter((entry) => entry.kind === 'golden').length, 6);
assert.equal(record.testCases.filter((entry) => entry.kind === 'boundary').length, 5);
assert.equal(record.testCases.filter((entry) => entry.kind === 'validation').length, 13);

for (const testCase of record.testCases) {
  const input = Object.assign({}, testCase.input);
  if (testCase.expectedError) {
    assert.equal(failure(input), testCase.expectedError, 'refusal: ' + testCase.name);
    continue;
  }
  const result = run(input);
  for (const key of Object.keys(testCase.expected)) {
    assert.deepEqual(result[key], testCase.expected[key], testCase.name + ' ' + key);
  }
}

// ---- The catalog is the single place a slug, name or alias may live.
const names = new Map();
for (const tool of catalog.tools) {
  for (const value of [tool.name, ...(tool.aliases || [])]) {
    const key = value.toLowerCase();
    if (!names.has(key)) names.set(key, new Set());
    names.get(key).add(tool.slug);
  }
}
for (const value of [record.name, ...record.aliases]) {
  const owners = names.get(value.toLowerCase());
  assert.equal(owners.size, 1, 'name or alias belongs to one tool: ' + value);
  assert.ok(owners.has(slug), 'name or alias belongs to this tool: ' + value);
}
for (const tag of ['mta-sts', 'starttls', 'smtp-tls-policy']) {
  assert.ok(record.tags.includes(tag), 'the record carries ' + tag);
  const owners = catalog.tools.filter((tool) => tool.slug !== slug && (tool.tags || []).includes(tag));
  assert.equal(owners.length, 0, tag + ' is unique to this tool');
}

// ---- Catalog totals and the category this tool joins.
assert.equal(catalog.tools.length, 2873, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2612, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Security').length, 72, 'Security count');

// ---- Page contract.
assert.ok(/<h1>MTA-STS Policy Builder<\/h1>/.test(html), 'heading');
assert.ok(/<form id="sts-form" novalidate>/.test(html), 'form');
for (const id of ['domain', 'mode', 'max-age', 'policy-id', 'mx', 'err', 'run', 'status', 'out',
  'headline', 'summary', 'warnings', 'policy-out', 'txt-out', 'url-out', 'renew-id', 'method']) {
  assert.ok(html.includes('id="' + id + '"'), 'element id: ' + id);
}
for (const label of ['Policy domain', 'Mode', 'max_age (seconds)', 'Policy id', 'Allowed MX hosts']) {
  assert.ok(html.includes('>' + label + '</label>'), 'label: ' + label);
}
for (const option of ['enforce', 'testing', 'none']) {
  assert.ok(html.includes('>' + option + '</option>'), 'option: ' + option);
}
assert.ok(/<option value="enforce" selected>enforce<\/option>/.test(html), 'the mode defaults to enforce');
assert.ok(/<input id="max-age"[^>]*value="604800"/.test(html), 'max_age defaults to one week');
assert.ok(/<button type="submit" id="run">Build the policy<\/button>/.test(html), 'submit button');
assert.ok(/<button type="button" id="renew-id" class="secondary">/.test(html), 'the id can be renewed without submitting');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/aria-describedby="mx-hint"/.test(html), 'the MX field is described');
assert.ok(/\[hidden\]\{display:none !important\}/.test(html), 'hidden panels stay hidden');
assert.ok(/RFC 8461/.test(html), 'the method note cites the standard');
assert.ok(/CRLF/.test(html), 'the method note states the line ending');
assert.ok(/31557600/.test(html), 'the method note states the max_age ceiling');
assert.ok(/text\/plain/.test(html), 'the method note states the media type');
assert.ok(/not followed/.test(html), 'the method note states that redirects are not followed');
assert.ok(/Punycode/.test(html), 'the method note states the IDN form');
assert.ok(!/<script[^>]+src="https?:/.test(html), 'no off-site scripts');
assert.ok(!/<(?:img|iframe|link)[^>]+(?:src|href)="https?:/.test(html), 'no off-site resources');
assert.ok(!/\b(?:fetch|XMLHttpRequest|sendBeacon)\s*\(/.test(html), 'no network calls');
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'no inline event handlers');
assert.equal((html.match(/<script>/g) || []).length, 1, 'a single inline script block');
assert.equal((html.match(/<script[^>]*src=/g) || []).length, 2, 'the theme and shell scripts only');
