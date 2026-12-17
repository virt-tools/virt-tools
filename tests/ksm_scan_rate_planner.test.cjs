/* Regression checks for the KSM Scan Rate Planner: catalog cases, an independent
   fraction-based model over the same inputs, the inverse sizing rule, the advisories
   and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'ksm-scan-rate-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* ksm-core:start */');
const end = html.indexOf('/* ksm-core:end */');
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + '/* ksm-core:end */'.length);
assert.ok(!/document\.|window\.|fetch\(|localStorage|XMLHttpRequest/.test(core),
  'the core stays free of DOM, storage and network access');

const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = KsmScanCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'KSM Scan Rate Planner');
assert.equal(record.category, 'System', 'category');
assert.equal(record.subcategory, 'Planning', 'subcategory');
assert.equal(record.risk, 'low', 'risk');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.legacyCategory, null);
assert.equal(new Set(record.tags).size, record.tags.length, 'duplicate tags');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'duplicate aliases');
assert.ok(record.method.length > 1500, 'method documents the model and its limits');
for (const phrase of ['Kernel Samepage Merging', 'MADV_MERGEABLE', 'advisor_max_pages_to_scan',
  '30,000', 'pages_sharing', 'ceiling', 'not modelled']) {
  assert.ok(record.method.includes(phrase), 'method names ' + phrase);
}
assert.ok(!/bearer|feedback/i.test(JSON.stringify(record)), 'no feedback identifiers');
assert.equal(record.sources.length, 2);
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url)), 'https sources');
assert.ok(record.sources.some((source) => /Kernel Samepage Merging/.test(source.title)), 'KSM doc cited');
assert.ok(record.sources.some((source) => /madvise\(2\)/.test(source.title)), 'madvise cited');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'golden').length, 13);
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'validation').length, 13);

// ---- Uniqueness: one record, one page, and nothing else claims the same capability.
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1);
assert.equal(catalog.tools.filter((tool) => tool.name === record.name).length, 1);
const rivals = catalog.tools.filter((tool) => /pages_to_scan|sleep_millisecs|samepage|ksm/i.test(
  [tool.slug, tool.name, tool.description, tool.method || '', (tool.tags || []).join(' '),
    (tool.aliases || []).join(' ')].join(' ')));
assert.deepEqual(rivals.map((tool) => tool.slug), [slug], 'only the new record names the KSM tunables');

// ---- Catalog totals and the System count.
assert.equal(catalog.tools.length, 3032, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, 2770, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'System').length, 79, 'System count');

const close = (actual, expected, message) => {
  assert.ok(Number.isFinite(actual), `${message}: not a finite number`);
  assert.ok(Math.abs(actual - expected) < 1e-6, `${message}: ${actual} vs ${expected}`);
};
const near = (actual, expected, message) => {
  assert.ok(Math.abs(actual - expected) < 0.02, `${message}: ${actual} vs ${expected}`);
};

for (const testCase of record.testCases) {
  const label = testCase.name;
  if (testCase.expected.error) {
    assert.throws(
      () => C.plan(testCase.input),
      (error) => {
        assert.equal(error.message, testCase.expected.error, `${label}: wrong refusal`);
        return true;
      },
      `${label}: expected a refusal`
    );
    continue;
  }
  const result = C.plan(testCase.input);
  const want = testCase.expected;
  assert.equal(result.candidatePages, want.candidatePages, `${label}: candidate pages`);
  close(result.cyclesPerMinute, want.cyclesPerMinute, `${label}: cycles per minute`);
  close(result.ratePagesPerSecond, want.ratePagesPerSecond, `${label}: scan rate`);
  close(result.rateMibPerSecond, want.rateMibPerSecond, `${label}: scan data rate`);
  assert.equal(result.singleCycle, want.singleCycle, `${label}: single cycle`);
  if (want.passSeconds === null) {
    assert.equal(result.passSeconds, null, `${label}: pass time must be null`);
  } else {
    close(result.passSeconds, want.passSeconds, `${label}: pass time`);
  }
  assert.equal(result.requiredPages, want.requiredPages, `${label}: required pages_to_scan`);
  assert.equal(result.meetsTarget, want.meetsTarget, `${label}: target`);
  assert.equal(result.status, want.status, `${label}: status`);
  assert.equal(result.statusLabel, C.LABELS[want.status], `${label}: status label`);
  if (want.savedPages === null) {
    assert.equal(result.savedPages, null, `${label}: no saving without an assumption`);
    assert.equal(result.savedMib, null, `${label}: no saved size without an assumption`);
  } else {
    assert.equal(result.savedPages, want.savedPages, `${label}: saved pages`);
    close(result.savedMib, want.savedMib, `${label}: saved MiB`);
  }
  assert.ok(result.candidatePages * result.pageBytes === result.mergeableMib * 1048576,
    `${label}: candidate pages cover the mergeable region`);
}

// ---- Defaults are the page's own starting point and need no saving assumption.
const baseline = C.plan({});
assert.equal(baseline.mergeableMib, 8192);
assert.equal(baseline.pageKb, 4);
assert.equal(baseline.pagesToScan, 100);
assert.equal(baseline.sleepMs, 20);
assert.equal(baseline.targetSeconds, 200);
assert.equal(baseline.savingPercent, null);
assert.equal(baseline.candidatePages, 2097152, '8 GiB of 4 KiB pages');
close(baseline.passSeconds, 419.43, 'baseline pass');
assert.equal(baseline.requiredPages, 210, 'baseline required pages');
assert.equal(baseline.status, 'misses', 'the demonstration defaults are slower than a 200 s pass');

// ---- The inverse is the smallest pages_to_scan that meets the target.
const meet = C.plan({ mergeableMib: '8192', pageKb: '4', sleepMs: '20', targetSeconds: '200', pagesToScan: '210' });
assert.ok(meet.passSeconds <= 200, 'the required value meets the target');
assert.equal(meet.status, 'meets');
const miss = C.plan({ mergeableMib: '8192', pageKb: '4', sleepMs: '20', targetSeconds: '200', pagesToScan: '209' });
assert.ok(miss.passSeconds > 200, 'one page less misses the target');
assert.equal(miss.status, 'misses');

// ---- Doubling pages_to_scan doubles the rate and halves the pass; doubling the sleep halves the rate.
const doubled = C.plan({ pagesToScan: '200' });
close(doubled.ratePagesPerSecond, 10000, 'doubled rate');
near(doubled.passSeconds, baseline.passSeconds / 2, 'halved pass');
const sleepy = C.plan({ sleepMs: '40' });
close(sleepy.ratePagesPerSecond, 2500, 'halved rate for a 40 ms sleep');
near(sleepy.passSeconds, baseline.passSeconds * 2, 'doubled pass for a 40 ms sleep');

// ---- Page size only changes how many pages the same region holds.
const wide = C.plan({ pageKb: '16' });
assert.equal(wide.candidatePages, 8192 * 64, 'a 16 KiB page holds 64 times fewer pages than 4 KiB in 8 GiB');
assert.equal(wide.candidatePages * wide.pageBytes, baseline.candidatePages * baseline.pageBytes);

// ---- One cycle once the whole set fits, and the equality boundary belongs to one cycle.
const single = C.plan({ mergeableMib: '64', pagesToScan: '16384' });
assert.equal(single.singleCycle, true, 'equal to one cycle');
assert.equal(single.passSeconds, null);
assert.equal(single.status, 'single');
assert.ok(single.warnings.some((text) => /fits inside one scan cycle/.test(text)), 'the one-cycle note is shown');
const justOver = C.plan({ mergeableMib: '64', pagesToScan: '16383' });
assert.equal(justOver.singleCycle, false, 'one page short is not one cycle');

// ---- Advisories.
const overCap = C.plan({ mergeableMib: '1048576', targetSeconds: '60' });
assert.ok(overCap.requiredPages > C.ADVISOR_MAX_PAGES, 'the 1 TiB plan needs more than the advisor cap');
assert.ok(overCap.warnings.some((text) => /advisor_max_pages_to_scan/.test(text) && /30,000/.test(text)),
  'the advisor cap is named');
assert.ok(baseline.warnings.every((text) => !/advisor_max_pages_to_scan/.test(text)), 'no cap warning at 8 GiB');
const fast = C.plan({ sleepMs: '5' });
assert.ok(fast.warnings.some((text) => /processing power/.test(text)), 'a sub-default sleep warns about CPU');
assert.ok(baseline.warnings.every((text) => !/processing power/.test(text)), 'the 20 ms default does not warn');
const saved = C.plan({ savingPercent: '0' });
assert.equal(saved.savedPages, 0, 'zero percent is a real answer, not a missing one');
assert.ok(saved.warnings.some((text) => /assumption/.test(text)), 'the saving is labelled an assumption');

// ---- Numeric inputs and the human page-size spellings are accepted.
const numeric = C.plan({ mergeableMib: 8192, pageKb: 4, pagesToScan: 100, sleepMs: 20, targetSeconds: 200 });
assert.equal(numeric.candidatePages, baseline.candidatePages);
assert.equal(C.plan({ pageKb: '4 KiB' }).pageKb, 4);
assert.equal(C.plan({ pageKb: '16 KiB' }).pageKb, 16);
assert.equal(C.plan({ pageKb: '64 KiB' }).pageKb, 64);

// ---- Page contract: one h1, labelled controls, a live result and no remote assets.
assert.equal((html.match(/<h1>/g) || []).length, 1, 'one h1');
for (const id of ['mergeable', 'page', 'scan', 'sleep', 'target', 'saving']) {
  assert.ok(html.includes(`id="${id}"`), `input ${id} exists`);
  assert.ok(new RegExp(`<label for="${id}">`).test(html), `label for ${id}`);
}
assert.ok(/id="summary"[^>]*aria-live="polite"/.test(html), 'the summary is announced');
assert.ok(/id="error" role="alert"/.test(html), 'the error is an alert');
assert.ok(html.includes('min-height:44px'), 'controls keep a 44 px touch target');
assert.ok(!/https?:\/\//.test(html.replace(/<meta name="description"[^>]*>/, '')), 'no remote assets in the page');
assert.ok(html.includes('<script src="/assets/app.js"></script>'), 'the shared shell loads');
assert.ok(!/onclick=/.test(html), 'no inline event handlers');
