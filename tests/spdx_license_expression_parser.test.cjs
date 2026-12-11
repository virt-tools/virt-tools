/* SPDX license expressions: the grammar, precedence, canonical spelling,
   warnings, the catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'spdx-license-expression-parser';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* spdx-expression-core:start */';
const endMarker = '/* spdx-expression-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(core),
  'the core stays free of DOM, storage and network access');
const M = vm.runInThisContext('(function(){\n' + core + '\nreturn SpdxExpression;\n})', { filename: 'spdx-expression-core.js' })();
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const evaluate = (expression) => M.evaluate({ expression });

// ---- The embedded list is the SPDX License List snapshot the page claims.
assert.equal(M.listVersion, '3.29.0', 'license list version');
const licenseIds = core.match(/var LICENSE_IDS = "([^"]*)"/)[1].split(' ');
assert.equal(licenseIds.length, 740, 'embedded license IDs');
assert.ok(licenseIds.includes('MIT') && licenseIds.includes('Apache-2.0') && licenseIds.includes('GPL-2.0-only'),
  'common identifiers are embedded');
assert.ok(licenseIds.includes('0BSD') && licenseIds.includes('X11'), 'unusual identifiers are embedded');

// ---- Precedence, written out independently of the page: AND binds tighter
// than OR, so the root of A OR B AND C is OR with an AND on the right, while
// (A OR B) AND C has AND at the root and OR on the left.
const tight = evaluate('MIT OR Apache-2.0 AND GPL-2.0-only');
assert.equal(tight.normalized, 'MIT OR Apache-2.0 AND GPL-2.0-only', 'AND needs no parentheses');
assert.equal(tight.tree.label, 'OR', 'OR is the root');
assert.equal(tight.tree.children[1].label, 'AND', 'AND groups under OR on the right');
assert.equal(tight.counts.licenses, 3, 'three licenses');

const grouped = evaluate('(MIT OR Apache-2.0) AND GPL-2.0-only');
assert.equal(grouped.tree.label, 'AND', 'AND is the root');
assert.equal(grouped.tree.children[0].label, 'OR', 'OR groups under AND on the left');
assert.equal(grouped.normalized, '(MIT OR Apache-2.0) AND GPL-2.0-only', 'the parentheses survive');

const withNode = evaluate('MIT OR Apache-2.0 WITH LLVM-exception');
assert.equal(withNode.tree.label, 'OR', 'OR outranks WITH');
assert.equal(withNode.tree.children[1].label, 'WITH', 'WITH is its own node');
assert.deepEqual(withNode.exceptions, ['LLVM-exception'], 'the exception is recorded');
assert.equal(withNode.normalized, 'MIT OR Apache-2.0 WITH LLVM-exception', 'WITH needs no parentheses');

// ---- Canonical spelling: identifiers match case-insensitively, operators do
// not lowercase.
const mixed = evaluate('mit OR APACHE-2.0');
assert.equal(mixed.normalized, 'MIT OR Apache-2.0', 'identifiers are canonicalized');
assert.deepEqual(mixed.licenses, ['MIT', 'Apache-2.0'], 'canonical list order');
assert.deepEqual(mixed.canonicalized, [
  { from: 'mit', to: 'MIT' },
  { from: 'APACHE-2.0', to: 'Apache-2.0' }
], 'canonical rewrites are reported');
assert.equal(mixed.status, 'valid', 'canonical spelling is not a warning');

// ---- References and the plus suffix.
const ref = evaluate('MIT OR LicenseRef-Proprietary');
assert.deepEqual(ref.refs, ['LicenseRef-Proprietary'], 'license references are collected');
assert.equal(ref.counts.licenses, 1, 'a reference is not a listed license');
assert.equal(ref.normalized, 'MIT OR LicenseRef-Proprietary', 'references print verbatim');

const documentRef = evaluate('DocumentRef-spdx-tool-1.2:LicenseRef-MIT-Style-2 AND MIT');
assert.deepEqual(documentRef.refs, ['DocumentRef-spdx-tool-1.2:LicenseRef-MIT-Style-2'], 'document references');
assert.equal(documentRef.counts.refs, 1, 'reference count');

const plus = evaluate('Apache-2.0+');
assert.equal(plus.normalized, 'Apache-2.0+', 'the plus suffix prints without a space');
assert.equal(plus.counts.licenses, 1, 'plus keeps one license');

// ---- Warnings are not syntax errors.
const unknown = evaluate('MIT OR Foo');
assert.equal(unknown.status, 'warning', 'unknown ID warns');
assert.deepEqual(unknown.unknown, ['Foo'], 'unknown IDs are named');
assert.deepEqual(unknown.warnings.map((warning) => warning.code), ['unknown-license'], 'unknown warning code');
assert.match(unknown.warnings[0].message, /LicenseRef-Foo/, 'the warning suggests a LicenseRef');

const deprecated = evaluate('GPL-2.0');
assert.equal(deprecated.status, 'warning', 'deprecated ID warns');
assert.deepEqual(deprecated.deprecated, ['GPL-2.0'], 'deprecated IDs are named');
assert.deepEqual(deprecated.warnings.map((warning) => warning.code), ['deprecated-license'], 'deprecated code');

const repeated = evaluate('Foo OR Foo');
assert.equal(repeated.unknown.length, 1, 'repeated unknown IDs are listed once');
assert.equal(repeated.warnings.length, 1, 'repeated warning is deduplicated');
assert.equal(repeated.counts.licenses, 2, 'both occurrences count');

// ---- Redundant grouping disappears; required grouping stays.
assert.equal(evaluate('((MIT))').normalized, 'MIT', 'single redundant pair collapses');
assert.equal(evaluate('(MIT AND Apache-2.0) AND GPL-2.0-only').normalized,
  'MIT AND Apache-2.0 AND GPL-2.0-only', 'associative grouping collapses');
assert.equal(evaluate('MIT AND(Apache-2.0)').normalized, 'MIT AND Apache-2.0',
  'a parenthesis may follow AND without a space');

// ---- Idempotence: the canonical form reparses to itself with the same IDs.
const samples = [
  '(MIT OR Apache-2.0) AND GPL-2.0-only WITH Classpath-exception-2.0',
  'MIT OR Apache-2.0 AND GPL-2.0-only',
  '(MIT OR Apache-2.0) AND GPL-2.0-only',
  'MIT AND (Apache-2.0 OR GPL-2.0-only) AND 0BSD',
  'BSD-3-Clause OR LicenseRef-Custom AND MIT',
  'Apache-2.0+ WITH LLVM-exception'
];
for (const sample of samples) {
  const first = evaluate(sample);
  const second = evaluate(first.normalized);
  assert.equal(second.normalized, first.normalized, 'idempotent: ' + sample);
  assert.equal(second.counts.licenses, first.counts.licenses, 'same license count: ' + sample);
  assert.equal(second.counts.exceptions, first.counts.exceptions, 'same exception count: ' + sample);
  assert.equal((first.normalized.match(/\(/g) || []).length, (first.normalized.match(/\)/g) || []).length,
    'balanced parentheses: ' + sample);
}

// ---- Seeded grammar fuzz: every rendered form reparses and reports the same
// identifiers, and no accepted expression loses an operand.
function makeRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
const random = makeRandom(20261211);
const pool = ['MIT', 'Apache-2.0', 'GPL-2.0-only', '0BSD', 'BSD-3-Clause', 'mit'];
function build(depth) {
  if (depth <= 0 || random() < 0.35) {
    const id = pool[Math.floor(random() * pool.length)];
    const plus = id !== 'mit' && random() < 0.1 ? '+' : '';
    return id + plus;
  }
  const left = build(depth - 1);
  const right = build(depth - 1);
  const operator = random() < 0.5 ? ' AND ' : ' OR ';
  const wrap = random() < 0.5;
  return (wrap ? '(' + left + ') ' : left + ' ') + operator.trim() + ' ' + (wrap ? '(' + right + ')' : right);
}
let fuzzed = 0;
for (let index = 0; index < 250; index += 1) {
  const source = build(3);
  let out;
  try {
    out = evaluate(source);
  } catch (error) {
    assert.fail('seeded expression was refused: ' + source + ' (' + error.message + ')');
  }
  const again = evaluate(out.normalized);
  assert.equal(again.normalized, out.normalized, 'fuzz idempotence: ' + source);
  assert.equal(out.counts.licenses, again.counts.licenses, 'fuzz license count: ' + source);
  assert.equal(out.counts.exceptions, again.counts.exceptions, 'fuzz exception count: ' + source);
  assert.ok(out.counts.licenses >= 1, 'every expression keeps at least one license: ' + source);
  if (/ (AND|OR) /.test(source)) {
    assert.ok(out.counts.licenses >= 2, 'a compound expression keeps its operands: ' + source);
  }
  fuzzed += 1;
}

// ---- Refusals: a blank input, lowercase operators, unbalanced groups, a
// spaced plus and a non-simple WITH operand are rejected with a message.
const refuses = (expression, message) => assert.throws(() => evaluate(expression),
  (error) => error.message === message, 'refuses ' + JSON.stringify(expression));
refuses('   ', 'Enter an SPDX license expression such as MIT OR Apache-2.0.');
refuses('MIT and Apache-2.0',
  'Unexpected "and" at position 5; SPDX operators are case-sensitive, so write AND, OR or WITH in capitals.');
refuses('(MIT OR Apache-2.0', 'Missing ")" for the group opened at position 1.');
refuses('MIT OR Apache-2.0)', 'Unmatched ")" at position 18.');
refuses('MIT +', 'The + suffix must follow the license identifier without a space, as in GPL-2.0+.');
refuses('MIT WITH (Classpath-exception-2.0)', 'Expected an SPDX exception identifier after WITH at position 10.');
refuses('MIT AND', 'Expected a license identifier at the end of the expression.');
refuses('LicenseRef-A+', 'The + suffix applies only to a license identifier, not a license reference.');
refuses('MIT $ Apache-2.0',
  'Unexpected character "$" at position 5; identifiers use letters, digits, ".", "-" and ":".');

// ---- Catalog metadata.
assert.equal(record.name, 'SPDX License Expression Parser', 'name');
assert.equal(record.category, 'Developer', 'Developer category');
assert.equal(record.subcategory, 'Analysis & validation', 'analysis subcategory');
assert.equal(record.risk, 'low', 'risk is low: text parsing with no consequential output');
assert.equal(record.maturity, 'draft', 'maturity is draft like the other new pages');
assert.equal(record.reviewedAt, null, 'not yet reviewed');
assert.equal(record.listed, true, 'listed');
assert.equal(record.icon, '\u{1F4DC}', 'scroll icon');
assert.match(record.description, /SPDX license expression/, 'description names the input');
assert.match(record.description, /canonical spelling/, 'description names the output');
assert.equal(record.sources.length, 3, 'three sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'source has an https URL');
  assert.ok(source.title.length > 80, 'source title is specific');
}
assert.ok(record.sources.some((source) => source.url === 'https://spdx.github.io/spdx-spec/v2.3.1/SPDX-license-expressions/'),
  'the SPDX expression annex is cited');
assert.ok(record.sources.some((source) => source.url === 'https://spdx.org/licenses/licenses.json'),
  'the license list snapshot is cited');
assert.ok(record.sources.some((source) => source.url === 'https://spdx.org/licenses/exceptions.json'),
  'the exception list snapshot is cited');
assert.ok(record.method.includes('MIT OR (Apache-2.0 AND GPL-2.0-only)'), 'method states the precedence example');
assert.ok(/case-insensitively/.test(record.method), 'method states identifier case folding');
assert.ok(/740 license IDs/.test(record.method) && /86 exception IDs/.test(record.method), 'method states the snapshot size');
assert.ok(/recursive-descent parser/.test(record.method), 'method states the parser');
assert.ok(/not legal advice|does not analyze license compatibility/.test(record.method), 'method states the limits');
assert.ok(record.method.length > 1200, 'the method explains the grammar and limits');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
for (const alias of ['SPDX License Expression Validator', 'License Expression Parser']) {
  assert.ok(record.aliases.includes(alias), 'alias present: ' + alias);
}
assert.equal(catalog.tools.length, 2894, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2633, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Developer').length, 73, 'Developer count');

// ---- Slug, name and aliases are unique across every record.
const owners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!owners.has(folded)) owners.set(folded, new Set());
    owners.get(folded).add(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases || [])) {
  assert.deepEqual(Array.from(owners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}

// ---- Replay every catalog test case.
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(kinds('golden'), 5, 'five golden cases');
assert.equal(kinds('boundary'), 5, 'five boundary cases');
assert.equal(kinds('validation'), 7, 'seven validation cases');
let replayed = 0;
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    let thrown = null;
    try {
      evaluate(testCase.input.expression);
    } catch (error) {
      thrown = error.message;
    }
    assert.equal(thrown, testCase.expectedError, testCase.name + ' refusal message');
    replayed += 1;
    continue;
  }
  const result = evaluate(testCase.input.expression);
  const expected = testCase.expected;
  for (const key of ['status', 'normalized']) {
    assert.equal(result[key], expected[key], testCase.name + ' ' + key);
  }
  for (const key of ['licenses', 'exceptions', 'refs', 'unknown', 'deprecated']) {
    assert.deepEqual(result[key], expected[key], testCase.name + ' ' + key);
  }
  assert.deepEqual(result.counts, expected.counts, testCase.name + ' counts');
  assert.deepEqual(result.warnings.map((warning) => warning.code), expected.warningCodes, testCase.name + ' warnings');
  if (expected.canonicalized) {
    assert.deepEqual(result.canonicalized, expected.canonicalized, testCase.name + ' canonicalized');
  }
  replayed += 1;
}

// ---- Page contract: shared assets, labelled control, live status, no
// storage, network or dynamic evaluation.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 8, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label for="expression">/.test(html), 'the expression control has a label');
assert.ok(/aria-live="polite"/.test(html), 'the verdict is announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/aria-describedby="expression-hint"/.test(html), 'the hint is associated');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height: 104px/.test(html), 'the expression box is a comfortable target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/@media \(max-width: 460px\)/.test(html), 'the layout collapses on narrow screens');
assert.ok(/overflow-wrap: anywhere/.test(html), 'long values wrap');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import|<link[^>]+href="(?!\/assets\/style\.css)/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(!/\son[a-z]+="/i.test(html), 'no inline event handlers');

console.log('spdx license expression parser: ' + fuzzed + ' seeded expressions, precedence, canonical spelling, '
  + 'warnings, refusals and ' + replayed + ' catalog cases replayed, page contract passes');
