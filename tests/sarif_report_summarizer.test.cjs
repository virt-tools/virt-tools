/* SARIF report summarizer: the JSON reader, the level resolution, the counting
   rules, the exact rejection messages, the page contract and every catalog case. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'sarif-report-summarizer';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* sarif-core:start */';
const endMarker = '/* sarif-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreText = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreText), 'the core stays free of DOM access');
const sandbox = { Math, Number, String, Object, JSON, RegExp, parseInt, module: {} };
vm.createContext(sandbox);
vm.runInContext(coreText + '\nmodule.exports = SarifCore;', sandbox);
const C = sandbox.module.exports;

const failure = (input) => {
  try { C.summarize(input); } catch (error) { return error.message; }
  return null;
};
const near = (actual, expected, label) => {
  assert.equal(typeof actual, 'number', label + ' is not a number');
  assert.ok(Math.abs(actual - expected) <= 1e-9 * Math.max(1, Math.abs(expected)),
    label + ': ' + actual + ' != ' + expected);
};
const match = (actual, expected, label) => {
  if (Array.isArray(expected)) {
    assert.ok(Array.isArray(actual), label + ' is not an array');
    assert.equal(actual.length, expected.length, label + ' length');
    expected.forEach((value, index) => match(actual[index], value, label + '[' + index + ']'));
    return;
  }
  if (expected !== null && typeof expected === 'object') {
    assert.ok(actual !== null && typeof actual === 'object', label + ' is not an object');
    for (const key of Object.keys(expected)) {
      assert.ok(Object.prototype.hasOwnProperty.call(actual, key), label + '.' + key + ' missing');
      match(actual[key], expected[key], label + '.' + key);
    }
    return;
  }
  if (typeof expected === 'number') { near(actual, expected, label); return; }
  assert.equal(actual, expected, label);
};
const log = (runs, extra = {}) => JSON.stringify(Object.assign({ version: '2.1.0', runs }, extra));
const run = (name, results, rules) => ({ tool: { driver: rules ? { name, rules } : { name } }, results });

// ---- Constants and the input guards.
assert.equal(C.MAX_ISSUES, 100);
assert.equal(C.MAX_RUNS, 20);
assert.equal(C.MAX_RESULTS, 100000);
assert.equal(failure(''), 'Paste a SARIF log to summarise.');
assert.equal(failure('   '), 'Paste a SARIF log to summarise.');
assert.equal(failure('x'.repeat(5000001)), 'The log is larger than 5000000 characters; summarise fewer runs.');
assert.equal(failure('{oops'), 'The log is not valid JSON.');
assert.equal(failure('[]'), 'The SARIF log must be a JSON object.');
assert.equal(failure('{"runs":[]}'), 'The SARIF log has no version property.');
assert.equal(failure('{"version":2.1,"runs":[]}'), 'The SARIF log version must be the string "2.1.0".');
assert.equal(failure('{"version":"2.0.0","runs":[]}'), 'The log declares SARIF version "2.0.0"; this tool reads 2.1.0.');
assert.equal(failure('{"version":"2.1.0"}'), 'The SARIF log has no runs array.');
assert.equal(failure('{"version":"2.1.0","runs":[]}'), 'The SARIF log has no runs.');
assert.equal(failure(JSON.stringify({ version: '2.1.0', runs: Array.from({ length: 21 }, () => ({ tool: { driver: { name: 'T' } } })) })),
  'The log has more than 20 runs; summarise fewer runs.');
assert.equal(failure(JSON.stringify({ version: '2.1.0', runs: [{ tool: { driver: { name: 'T', rules: {} } } }] })),
  'Run 1 has a tool.driver.rules property that is not an array.');
assert.equal(failure(JSON.stringify({ version: '2.1.0', runs: [{ tool: { driver: { name: 'T' } }, results: {} }] })),
  'Run 1 has a results property that is not an array.');
assert.equal(failure(JSON.stringify({ version: '2.1.0', runs: [{ tool: { driver: { name: 'T' } }, results: [5] }] })),
  'Result 1 in run 1 is not an object.');
assert.equal(failure(JSON.stringify({ version: '2.1.0', runs: [{ tool: { driver: { name: 'T' } }, results: [{ kind: 'lint', message: { text: 'm' } }] }] })),
  'Result 1 in run 1 has the unknown kind "lint".');
assert.equal(failure(JSON.stringify({ version: '2.1.0', runs: [{ tool: { driver: { name: 'T' } }, results: [{ kind: 'pass', level: 'error' }] }] })),
  'Result 1 in run 1 has kind "pass" and level "error"; SARIF requires level "none".');
assert.equal(failure(JSON.stringify({ version: '2.1.0', runs: [{ tool: { driver: { name: 'T' } }, results: [{ level: 'fatal' }] }] })),
  'Result 1 in run 1 has the unknown level "fatal".');
assert.equal(failure(JSON.stringify({ version: '2.1.0', runs: [{ tool: { driver: { name: 'T' } }, results: [{ suppressions: {} }] }] })),
  'Result 1 in run 1 has a suppressions property that is not an array.');

// ---- Level resolution: explicit, rule default, then warning.
const levels = C.summarize(JSON.stringify({ version: '2.1.0', runs: [run('T', [
  { ruleId: 'a', message: { text: 'a' } },
  { ruleId: 'b', level: 'warning', message: { text: 'b' } },
  { ruleId: 'c', message: { text: 'c' } },
], [
  { id: 'a', defaultConfiguration: { level: 'error' } },
  { id: 'b', defaultConfiguration: { level: 'note' } },
  { id: 'c' },
])] }));
assert.equal(levels.byLevel.error, 1);
assert.equal(levels.byLevel.warning, 2);
assert.equal(levels.byLevel.note, 0);
assert.equal(levels.issues[1].ruleId, 'b');
assert.equal(levels.issues[1].level, 'warning');

// A non-fail kind is always none, including when the level is stated as none.
const noneLevel = C.summarize(JSON.stringify({ version: '2.1.0', runs: [run('T', [
  { ruleId: 'p', kind: 'pass', level: 'none', message: { text: 'p' } },
])] }));
assert.equal(noneLevel.byLevel.none, 1);
assert.equal(noneLevel.issues[0].kind, 'pass');

// ---- Rule lookup: ruleIndex, rule.id, duplicate ids and an out-of-range index.
const byIndex = C.summarize(JSON.stringify({ version: '2.1.0', runs: [run('T', [
  { ruleIndex: 0, message: { text: 'index' } },
  { rule: { id: 'B', index: 1 }, message: { text: 'object' } },
  { ruleIndex: 9, ruleId: 'gone', message: { text: 'missing' } },
], [
  { id: 'A', defaultConfiguration: { level: 'error' } },
  { id: 'B', defaultConfiguration: { level: 'note' } },
  { id: 'A', defaultConfiguration: { level: 'warning' } },
])] }));
assert.equal(byIndex.issues[0].ruleId, 'A');
assert.equal(byIndex.issues[0].level, 'error');
assert.equal(byIndex.issues[1].ruleId, 'gone');
assert.equal(byIndex.issues[1].level, 'warning');
assert.equal(byIndex.issues[2].ruleId, 'B');
assert.equal(byIndex.issues[2].level, 'note');
assert.equal(byIndex.ruleTotal, 3);

// ---- Suppressions are counted apart and excluded from the active groups.
const suppressed = C.summarize(JSON.stringify({ version: '2.1.0', runs: [run('T', [
  { ruleId: 'A', message: { text: 'active' } },
  { ruleId: 'B', message: { text: 'suppressed' }, suppressions: [{ kind: 'external', status: 'accepted' }] },
], [
  { id: 'A', defaultConfiguration: { level: 'error' } },
  { id: 'B', defaultConfiguration: { level: 'error' } },
])] }));
assert.equal(suppressed.total, 2);
assert.equal(suppressed.active, 1);
assert.equal(suppressed.suppressed, 1);
assert.equal(suppressed.byLevel.error, 1);
assert.equal(suppressed.ruleTotal, 1);
assert.equal(suppressed.fileTotal, 1);
assert.equal(suppressed.baseline.unknown, 1);

// ---- baselineState, including a bad value.
const baselines = C.summarize(JSON.stringify({ version: '2.1.0', runs: [run('T', [
  { ruleId: 'R', level: 'warning', message: { text: 'new' }, baselineState: 'new' },
  { ruleId: 'R', level: 'warning', message: { text: 'bad' }, baselineState: 'stale' },
])] }));
assert.equal(baselines.newCount, 1);
assert.equal(baselines.baseline.new, 1);
assert.equal(baselines.baseline.unknown, 1);
assert.deepEqual(Array.from(baselines.warnings), ['1 active result carries an unrecognised baselineState.']);

// ---- Messages: markdown fallback, whitespace collapse and the 200-character cap.
const long = 'word '.repeat(60);
const messages = C.summarize(log([run('T', [
  { ruleId: 'R', level: 'note', message: { markdown: 'a  **b**\n c' } },
  { ruleId: 'R', level: 'note', message: { text: long } },
])]));
assert.equal(messages.issues[0].message, 'a **b** c');
assert.equal(messages.issues[1].message.length, 200);
assert.ok(messages.issues[1].message.endsWith('...'));

// A result with no location is grouped under (no location).
const nowhere = C.summarize(log([run('T', [{ ruleId: 'R', level: 'note', message: { text: 'm' } }])]));
assert.equal(nowhere.files[0].uri, '(no location)');
assert.equal(nowhere.issues[0].line, 0);

// ---- Severity ordering keeps document order inside a level.
const ordered = C.summarize(log([run('T', [
  { ruleId: 'n1', level: 'note', message: { text: 'n1' } },
  { ruleId: 'e1', level: 'error', message: { text: 'e1' } },
  { ruleId: 'w1', level: 'warning', message: { text: 'w1' } },
  { ruleId: 'e2', level: 'error', message: { text: 'e2' } },
  { ruleId: 'w2', level: 'warning', message: { text: 'w2' } },
])]));
assert.deepEqual(Array.from(ordered.issues.map((item) => item.ruleId)), ['e1', 'e2', 'w1', 'w2', 'n1']);

// ---- The 100-finding cap.
const many = C.summarize(log([run('T', Array.from({ length: 101 }, (_, i) => ({
  ruleId: 'R', level: 'warning', message: { text: 'm' }, locations: [{ physicalLocation: { artifactLocation: { uri: 'f.js' }, region: { startLine: i + 1 } } }],
})))]));
assert.equal(many.issueTotal, 101);
assert.equal(many.issues.length, 100);
assert.deepEqual(Array.from(many.warnings), ['Showing the first 100 of 101 active findings.']);

// ---- The page contract.
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'the page makes no network or storage calls');
assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML/.test(html), 'no raw HTML sinks');
assert.ok(!/<script[^>]+src="https?:/.test(html), 'no third-party scripts');
assert.ok(html.includes('/assets/theme-init.js'), 'the theme is applied before paint');
assert.ok(html.includes('/assets/style.css'), 'the shared stylesheet is used');
assert.ok(html.includes('/assets/app.js'), 'the shared header is loaded');
assert.ok(html.includes('min-height:44px'), 'controls keep a 44 px target');
assert.ok(html.includes('@media (max-width:560px)'), 'the layout reflows for phones');
assert.ok(html.includes('overflow-x:auto'), 'tables scroll on narrow screens');
assert.ok(html.includes('setAttribute("scope", "col")'), 'table headers are scoped');
assert.ok(html.includes('<textarea id="log"'), 'the log is pasted into a textarea');
assert.ok(html.includes('aria-live="polite"'), 'results are announced');
assert.ok(html.includes('role="alert"'), 'errors are announced');
assert.ok(html.includes('Ctrl+Enter'), 'the keyboard shortcut is documented');

// ---- Catalog record and every case in it must agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'SARIF Report Summarizer');
assert.equal(record.category, 'Developer');
assert.equal(record.subcategory, 'Analysis & validation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.equal(record.legacyCategory, null);
assert.equal(record.icon, '🔎');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are unique');
assert.ok(record.tags.includes('sarif'));
assert.ok(record.tags.includes('static-analysis'));
assert.ok(record.aliases.includes('SARIF Log Summarizer'));
assert.ok(record.method.length > 1000, 'the method documents the counting rules and its limits');
for (const phrase of ['suppressions', 'baselineState', '2.1.0', 'no network']) {
  assert.ok(record.method.includes(phrase), 'method states ' + phrase);
}
assert.equal(record.sources.length, 3, 'sources are cited');
assert.ok(record.sources.every((source) => typeof source.title === 'string' && source.title.length > 30));
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url)));
assert.ok(record.sources.some((source) => source.url.includes('oasis-open.org')));
assert.ok(record.sources.some((source) => source.url.includes('github.com')));
assert.ok(record.sources.some((source) => source.url.includes('schemastore.org')));
assert.equal(catalog.tools.filter((tool) => tool.category === 'Developer').length, 73, 'Developer count');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'one record');
assert.equal(catalog.tools.filter((tool) => tool.name === record.name).length, 1, 'one name');
assert.equal(catalog.tools.filter((tool) => (tool.tags || []).includes('sarif')).length, 1, 'one sarif tool');

assert.equal(record.testCases.length, 26, 'catalog case count');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'golden').length, 8);
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'boundary').length, 6);
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'validation').length, 12);
for (const testCase of record.testCases) {
  assert.equal(typeof testCase.input.json, 'string', testCase.name + ' input');
  const expected = testCase.expected;
  if (expected.error) {
    assert.equal(failure(testCase.input.json), expected.error, testCase.name);
    continue;
  }
  match(C.summarize(testCase.input.json), expected, testCase.name);
}

console.log(slug + ': ' + record.testCases.length + ' catalog cases, the JSON reader, the level rules and the page contract pass');
