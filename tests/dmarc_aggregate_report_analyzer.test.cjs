/* Regression checks for the DMARC aggregate report analyzer core.
 * Expectations follow RFC 7489: the report is XML with a <feedback> root and
 * version 1.0, policy_published carries p/sp/pct/adkim/aspf/fo, each record's
 * row/count is weighted, and policy_evaluated/dkim and /spf are the alignment
 * verdicts (only pass or fail), while auth_results may carry the wider RFC 7001
 * result set. A disposition is the recorded action, not the verdict.
 */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const pagePath = path.join(root, 'frontend/tools/dmarc-aggregate-report-analyzer/index.html');
const html = fs.readFileSync(pagePath, 'utf8');
const startMarker = '/* dmarc-core:start */';
const endMarker = '/* dmarc-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'dmarc core markers missing');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(html.slice(start, end + endMarker.length) + '\nmodule.exports = DmarcCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === 'dmarc-aggregate-report-analyzer');
assert.ok(record, 'catalog record present');

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

function project(report) {
  return plain({
    totals: report.totals,
    policy: {
      domain: report.policy.domain,
      p: report.policy.p,
      sp: report.policy.sp,
      spDefaulted: report.policy.spDefaulted,
      pct: report.policy.pct,
      adkim: report.policy.adkim,
      aspf: report.policy.aspf,
      fo: report.policy.fo
    }
  });
}

function textarea(id) {
  const open = html.indexOf('<textarea id="' + id + '"');
  assert.ok(open > 0, 'textarea ' + id + ' missing');
  const body = html.indexOf('>', open) + 1;
  return html.slice(body, html.indexOf('</textarea>', body))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
}

/* ---- 1. Replay every catalog case through the same core. ---- */
let replayed = 0;
for (const testCase of record.testCases) {
  if (testCase.expectedError) {
    assert.throws(() => C.analyze(testCase.input),
      new RegExp(testCase.expectedError.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
      'expected error: ' + testCase.name);
  } else {
    const report = C.analyze(testCase.input);
    assert.deepEqual(project(report), testCase.expected, testCase.name);
    for (const warning of testCase.warningsContain || []) {
      assert.ok(report.warnings.some((item) => item.includes(warning)),
        'warning for ' + testCase.name + ': ' + warning);
    }
    for (const warning of testCase.warningsExclude || []) {
      assert.ok(!report.warnings.some((item) => item.includes(warning)),
        'unexpected warning for ' + testCase.name + ': ' + warning);
    }
  }
  replayed += 1;
}
assert.equal(replayed, record.testCases.length);

/* ---- 2. The page's own sample reads as the fields say. ---- */
const sample = C.analyze(textarea('xml'));
assert.equal(sample.totals.messages, 150, 'sample messages');
assert.equal(sample.totals.records, 4, 'sample records');
assert.equal(sample.totals.none, 125, 'sample none');
assert.equal(sample.totals.quarantine, 18, 'sample quarantine');
assert.equal(sample.totals.reject, 7, 'sample reject');
assert.equal(sample.totals.dmarcPass, 120, 'sample aligned passes');
assert.equal(sample.totals.failed, 30, 'sample failures');
assert.equal(sample.totals.overrides, 5, 'sample forwarded messages');
assert.equal(sample.policy.p, 'quarantine');
assert.equal(sample.policy.sp, 'reject');
assert.equal(sample.policy.aspf, 's');
assert.equal(sample.metadata.beginText, '2026-11-30 00:00:00 UTC');
assert.equal(sample.metadata.endText, '2026-12-01 00:00:00 UTC');
assert.equal(sample.metadata.hours, 24);
assert.equal(sample.warnings.length, 0, 'sample is structurally clean');
assert.deepEqual(plain(sample.records.map((item) => item.sourceIp)),
  ['192.0.2.10', '198.51.100.23', '2001:db8::25', '203.0.113.7'], 'sample sorted by count');
assert.deepEqual(plain(sample.records[3].reasons), [{ type: 'forwarded', comment: 'relayed by an alumni alias' }]);
assert.equal(sample.records[3].dkimAuth[0].result, 'fail');
assert.equal(sample.records[3].spfAuth[0].result, 'softfail');
assert.equal(sample.totals.none + sample.totals.quarantine + sample.totals.reject + sample.totals.other,
  sample.totals.messages, 'dispositions cover every message');
assert.equal(sample.totals.dmarcPass + sample.totals.failed, sample.totals.messages,
  'pass plus failure covers every message');

/* ---- 3. Repeated analysis is deterministic and leaves the input alone. ---- */
const first = JSON.stringify(plain(C.analyze(textarea('xml'))));
const second = JSON.stringify(plain(C.analyze(textarea('xml'))));
assert.equal(first, second, 'deterministic output');

/* ---- 4. The parser refuses what the format does not allow. ---- */
assert.throws(() => C.analyze('   '), /Paste a DMARC aggregate report/);
assert.throws(() => C.analyze('<feedback/>'), /no <version>/);
assert.throws(() => C.analyze('junk<feedback></feedback>'), /text outside the root element/);
assert.throws(() => C.analyze('<feedback></feedback><feedback></feedback>'), /more than one root element/);
assert.throws(() => C.analyze('<feedback><version>1.0</version><oops></feedback>'), /while <oops> is open/);
assert.throws(() => C.analyze('<feedback><version>1.0</version></feedback><'), /unterminated tag/);
assert.throws(() => C.analyze('<feedback><version>1.0</version><![CDATA[oops</feedback>'), /unterminated CDATA/);
assert.throws(() => C.analyze('<feedback><version>1.0</version>&lt</feedback>'), /unterminated entity reference/);
assert.throws(() => C.analyze('<feedback><version>1.0</version>&#x110000;</feedback>'), /out-of-range character reference/);
assert.throws(() => C.analyze('<feedback><version>1.0</version></feedback><!-- x'), /unterminated comment/);
assert.throws(() => C.analyze('<?xml version="1.0"?>'), /unterminated processing instruction|no root element/);
assert.throws(() => C.analyze('<feedback a="1" a="2"></feedback>'), /repeats the attribute/);
assert.throws(() => C.analyze('<feedback a=1></feedback>'), /malformed attribute/);

/* ---- 5. Limits are enforced rather than silently truncated. ---- */
assert.throws(() => C.analyze('x'.repeat(1000001)), /exceeds 1,000,000 characters/);

const noisy = [];
for (let index = 0; index < 60; index += 1) {
  noisy.push('<record><row><source_ip>bad' + index + '</source_ip><count>1</count>' +
    '<policy_evaluated><disposition>none</disposition><dkim>fail</dkim><spf>fail</spf></policy_evaluated></row>' +
    '<identifiers><header_from>x.example</header_from></identifiers></record>');
}
const noisyReport = C.analyze('<?xml version="1.0"?><feedback><version>1.0</version>' +
  '<report_metadata><org_name>R</org_name><report_id>i</report_id>' +
  '<date_range><begin>0</begin><end>3600</end></date_range></report_metadata>' +
  '<policy_published><domain>example.com</domain><p>none</p><pct>100</pct></policy_published>' +
  noisy.join('') + '</feedback>');
assert.equal(noisyReport.warnings.length, 41, 'notes capped at 40 plus the omission line');
assert.equal(noisyReport.warnings[40], 'Further notes are omitted.');
assert.equal(noisyReport.totals.records, 60, 'every record still counted');

/* ---- 6. Address and date helpers. ---- */
for (const good of ['192.0.2.1', '10.0.0.255', '2001:db8::1', '::1', '::', '1:2:3:4:5:6:7:8', '::ffff:192.0.2.1', 'fe80::1']) {
  assert.ok(C.isIp(good), 'valid address accepted: ' + good);
}
for (const bad of ['', '192.0.2.256', '192.0.2', '1:2:3', 'gggg::1', '1::2::3', ':1:2:3:4:5:6:7', '1:2:3:4:5:6:7:8:9']) {
  assert.ok(!C.isIp(bad), 'invalid address refused: ' + bad);
}
assert.equal(C.formatUtc(0), '1970-01-01 00:00:00 UTC');
assert.equal(C.formatUtc(1795996800), '2026-11-30 00:00:00 UTC');
assert.equal(C.formatUtc(NaN), '');

/* ---- 7. Catalog metadata and page contract. ---- */
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2641, 'public tools');
assert.equal(catalog.tools.length, 2903, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Security').length, 73, 'Security count');
assert.equal(record.category, 'Security');
assert.equal(record.subcategory, 'Analysis & validation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.ok(record.description.length > 80);
assert.ok(record.method.includes('policy_evaluated'), 'method documents the alignment fields');
assert.ok(record.method.includes('p=none'), 'method explains that a disposition is not a verdict');
assert.equal(record.sources.length, 1);
assert.equal(record.sources[0].url, 'https://www.rfc-editor.org/rfc/rfc7489.txt');
assert.ok(record.aliases.length >= 4);
assert.ok(record.tags.includes('dmarc'));
assert.ok(record.testCases.length >= 25, 'catalog carries the case set');

const aliasKeys = new Set();
for (const tool of catalog.tools) {
  if (tool.slug === record.slug) continue;
  for (const alias of tool.aliases || []) aliasKeys.add(alias.toLowerCase());
}
for (const alias of record.aliases) {
  assert.ok(!aliasKeys.has(alias.toLowerCase()), 'alias does not exist elsewhere: ' + alias);
}
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases unique within the record');

assert.ok(html.includes('<label for="xml">'), 'labelled textarea');
assert.ok(html.includes('aria-describedby="xml-hint"'), 'hint is associated');
assert.ok(html.includes('aria-live="polite"'), 'status is announced');
assert.ok(html.includes('role="region"'), 'scroll wrapper is a region');
assert.ok(html.includes('<meta name="description"'), 'description meta present');
assert.ok(!/fetch\s*\(|XMLHttpRequest|navigator\.sendBeacon|import\s*\(/.test(html), 'no network calls');
assert.ok(!/https?:\/\/(?!dmarc\.org\/dmarc-xml)/.test(html), 'no external resource URL in the page');
assert.ok(!/eval\s*\(|new Function\s*\(/.test(html), 'no dynamic code evaluation');
assert.ok(html.includes('One report at a time'), 'single-report limit is stated');

console.log('dmarc aggregate report analyzer: ' + replayed + ' catalog cases and page checks pass');
