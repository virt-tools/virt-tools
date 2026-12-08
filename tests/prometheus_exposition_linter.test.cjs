/* Prometheus exposition linter: the 0.0.4 text-format grammar, the label and
   family rules, the histogram and summary sample rules, the parser refusals,
   the catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'prometheus-exposition-linter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* prometheus-text-core:start */';
const endMarker = '/* prometheus-text-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = PrometheusTextCore;', sandbox);
const C = sandbox.module.exports;

const run = (text) => JSON.parse(JSON.stringify(C.lint(text)));
const firstError = (text) => {
  const result = run(text);
  const errors = result.issues.filter((issue) => issue.severity === 'error');
  return errors.length ? errors[0].message : null;
};
const failure = (text) => {
  try { C.lint(text); } catch (error) { return error.message; }
  return null;
};

// ---- Surface and the page sample.
assert.deepEqual(Array.from(C.TYPES), ['counter', 'gauge', 'histogram', 'summary', 'untyped']);
assert.equal(C.MAX_CHARS, 200000);
assert.ok(C.DEFAULT_TEXT.endsWith('\n'), 'the sample ends with a line feed');
const defaultResult = run(C.DEFAULT_TEXT);
assert.equal(defaultResult.familyCount, 4);
assert.equal(defaultResult.sampleCount, 9);
assert.equal(defaultResult.errorCount, 0, 'the sample is clean: ' + JSON.stringify(defaultResult.issues));
assert.equal(defaultResult.warningCount, 0, 'the sample raises no warnings');
assert.equal(defaultResult.typeCounts.counter, 1);
assert.equal(defaultResult.typeCounts.gauge, 2);
assert.equal(defaultResult.typeCounts.histogram, 1);
assert.equal(defaultResult.typeCounts.summary, 0);
assert.deepEqual(defaultResult.families.map((family) => [family.name, family.type, family.samples]), [
  ['build_info', 'gauge', 1],
  ['http_request_duration_seconds', 'histogram', 5],
  ['http_requests_total', 'counter', 2],
  ['queue_depth', 'gauge', 1],
]);
assert.equal(defaultResult.headline, '4 metric families');
assert.ok(defaultResult.subline.startsWith('9 samples across 4 metric families'), 'subline counts samples');
assert.equal(defaultResult.ok, true);

// ---- Float and timestamp grammar.
for (const good of ['1', '-1', '1.5', '.5', '1.', '1e3', '1E-3', '+Inf', '-Inf', 'NaN', 'inf', 'nan']) {
  assert.equal(C.isFloat(good), true, 'float accepted: ' + good);
}
for (const bad of ['1,5', '1.2.3', '0x10', '1_000', '', 'e3', '++1', 'Infinity!']) {
  assert.equal(C.isFloat(bad), false, 'float refused: ' + bad);
}

// ---- Family typing and sample kinds.
const counter = run('# HELP c doc\n# TYPE c counter\nc 1\nc{a="b"} 2\n');
assert.equal(counter.families[0].type, 'counter');
assert.equal(counter.families[0].help, 'doc');
assert.equal(counter.families[0].samples, 2);
const histogram = run('# TYPE h histogram\nh_bucket{le="0.5"} 1\nh_bucket{le="+Inf"} 2\nh_sum 0.5\nh_count 2\n');
assert.equal(histogram.errorCount, 0, 'a full histogram is accepted');
assert.equal(histogram.sampleCount, 4);
const summary = run('# TYPE s summary\ns{quantile="0.5"} 1\ns_sum 1\ns_count 1\n');
assert.equal(summary.errorCount, 0, 'a summary is accepted');
assert.equal(summary.sampleCount, 3);
const summarySumWithQuantile = run('# TYPE s summary\ns{quantile="0.5"} 1\ns_sum{quantile="0.5"} 1\ns_count 1\n');
assert.equal(summarySumWithQuantile.errorCount, 0);
assert.ok(summarySumWithQuantile.issues.some((issue) => /only applies to samples under the summary's base name/.test(issue.message)),
  'a quantile on the sum is flagged');
const untyped = run('thing 1\n');
assert.equal(untyped.families[0].type, 'untyped');
assert.equal(untyped.errorCount, 0);
const baseHistogram = run('# TYPE h histogram\nh 1\nh_count 1\n');
assert.equal(baseHistogram.errorCount, 0);
assert.ok(baseHistogram.issues.some((issue) => /not part of that output/.test(issue.message)),
  'a base-name histogram sample is flagged');
const reserved = run('m{__name__="other"} 1\n');
assert.equal(firstError('m{__name__="other"} 1\n'),
  'The label name "__name__" is reserved: the metric name is written before the label set instead.');
const reservedPrefix = run('m{__internal="x"} 1\n');
assert.equal(reservedPrefix.errorCount, 0, 'other __ labels are not fatal');
assert.ok(reservedPrefix.issues.some((issue) => /reserves/.test(issue.message)), 'the __ prefix is flagged');

// ---- Ordering, duplicates and empty families.
const typeAfter = run('m 1\n# TYPE m counter\n');
assert.equal(typeAfter.errorCount, 1);
assert.equal(typeAfter.families[0].type, 'untyped', 'the sample keeps the type it was given first');
const twice = run('m{a="b"} 1\nm{a="b"} 2\n');
assert.equal(twice.errorCount, 0);
assert.equal(twice.warningCount, 1);
assert.ok(/Duplicate series/.test(twice.issues[0].message));
const differentLabels = run('m{a="b"} 1\nm{a="c"} 2\n');
assert.equal(differentLabels.warningCount, 0, 'different label values are different series');
const emptyFamily = run('# TYPE m gauge\n');
assert.equal(emptyFamily.familyCount, 1);
assert.equal(emptyFamily.sampleCount, 0);
assert.equal(emptyFamily.warningCount, 1);
assert.ok(/no sample follows/.test(emptyFamily.issues[0].message));

// ---- Boundaries.
const noFeed = run('m 1');
assert.equal(noFeed.warningCount, 1);
assert.ok(/does not end with a line feed/.test(noFeed.issues[0].message));
const crlf = run('m 1\r\n');
assert.equal(crlf.warningCount, 1);
assert.ok(/carriage-return/.test(crlf.issues[0].message));
const bom = run('\uFEFFm 1\n');
assert.equal(bom.warningCount, 1);
assert.ok(/byte-order mark/.test(bom.issues[0].message));
const bigStamp = run('m 1 170000000000000000\n');
assert.equal(bigStamp.warningCount, 1);
const commentOnly = run('# nothing here\n\n');
assert.equal(commentOnly.familyCount, 0);
assert.equal(commentOnly.sampleCount, 0);
assert.equal(commentOnly.errorCount, 0);
assert.equal(commentOnly.warningCount, 0);
assert.equal(failure(''), 'Paste a Prometheus text payload, for example # TYPE up gauge followed by up 1.');
assert.equal(failure('   \n\t\n'), 'Paste a Prometheus text payload, for example # TYPE up gauge followed by up 1.');
assert.ok(/up to 200,000 characters/.test(failure('m 1\n'.repeat(50001))), 'oversized payloads are refused');
assert.equal(failure(42), 'Paste a Prometheus text payload as plain text.');

// The 200-issue cap stops the list rather than the parse.
const noisy = run('m 1\n'.repeat(50) + 'bad line here\n'.repeat(400));
assert.ok(noisy.issues.length <= 200, 'the issue list is bounded');

// ---- The catalog record and its cases agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Prometheus Exposition Linter');
assert.equal(record.category, 'IT & Networking');
assert.equal(record.subcategory, 'Analysis & validation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.ok(record.method.includes('0.0.4'), 'method names the text format version');
assert.ok(record.method.includes('TYPE line must come before'), 'method names the ordering rule');
assert.ok(record.method.includes('browser'), 'method documents local execution');
assert.ok(record.description.length > 80, 'description is descriptive');
assert.equal(record.sources.length, 4, 'four sources are cited');
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url)), 'sources carry fetched URLs');
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(record.testCases.length, 30, 'catalog case count');
assert.equal(kinds('golden'), 10, 'ten golden cases');
assert.equal(kinds('boundary'), 5, 'five boundary cases');
assert.equal(kinds('validation'), 15, 'fifteen validation cases');

let checked = 0;
for (const testCase of record.testCases) {
  const text = testCase.input.text;
  if (testCase.kind === 'validation') {
    assert.ok(testCase.expectedError, testCase.name + ' has an expected error');
    assert.equal(firstError(text), testCase.expectedError, testCase.name);
    checked += 1;
    continue;
  }
  const actual = run(text);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    assert.equal(actual[key], expected, testCase.name + ' ' + key);
    checked += 1;
  }
}

// The new record's slug, name and aliases must not collide with any other record.
const keyOwners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!keyOwners.has(folded)) keyOwners.set(folded, new Set());
    keyOwners.get(folded).add(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases)) {
  assert.deepEqual(Array.from(keyOwners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
for (const tag of ['it', 'networking', 'prometheus', 'metrics', 'linter']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
assert.equal(catalog.tools.length, 2822, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2561, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'IT & Networking').length, 70, 'IT & Networking count');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 4, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label for="payload">/.test(html), 'the payload field has a label');
assert.ok(/<textarea id="payload"/.test(html), 'the payload is pasted into a textarea');
assert.ok(/rows="8"/.test(html), 'the textarea starts at eight rows');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/white-space:pre/.test(html), 'the pasted payload keeps its columns');
assert.equal((html.match(/<textarea/g) || []).length, 1, 'one textarea');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('prometheus exposition linter: ' + record.testCases.length + ' catalog cases, ' + checked
  + ' replayed fields, the text-format grammar and the page contract pass');
