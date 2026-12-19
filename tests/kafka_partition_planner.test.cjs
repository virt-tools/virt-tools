/* Regression checks for the Kafka Partition Planner: catalog cases, the partition
   and retention identities, the status rules, the refusals and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'kafka-partition-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* kafka-partition-core:start */');
const end = html.indexOf('/* kafka-partition-core:end */');
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + '/* kafka-partition-core:end */'.length);
assert.ok(!/document\.|window\.|fetch\(|localStorage|XMLHttpRequest/.test(core),
  'the core stays free of DOM, storage and network access');

const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = KafkaPartitionCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Kafka Partition Planner');
assert.equal(record.category, 'IT & Networking', 'category');
assert.equal(record.subcategory, 'Estimation & calculation', 'subcategory');
assert.equal(record.risk, 'low', 'risk');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.legacyCategory, null);
assert.equal(new Set(record.tags).size, record.tags.length, 'duplicate tags');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'duplicate aliases');
assert.ok(record.method.length > 1500, 'method documents the model and its limits');
for (const phrase of ['max(t/p, t/c)', 'topic-partitions', 'replication factor', 'retention window',
  'retained data', 'consumer', 'partitions per broker', 'key lands on', 'decimal GB']) {
  assert.ok(record.method.includes(phrase), 'method names ' + phrase);
}
assert.ok(!/bearer|feedback/i.test(JSON.stringify(record)), 'no feedback identifiers');
assert.equal(record.sources.length, 2);
assert.ok(record.sources.some((source) => source.url === 'https://kafka.apache.org/intro'), 'the Kafka introduction is cited');
assert.ok(record.sources.some((source) => source.url === 'https://www.confluent.io/blog/how-choose-number-topics-partitions-kafka-cluster/'),
  'the partition-count guidance is cited');
assert.ok(record.sources.every((source) => source.title.length > 40 && /^https:\/\//.test(source.url)),
  'every source carries a title and a URL');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'golden').length, 8);
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'boundary').length, 4);
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'validation').length, 13);

// ---- Uniqueness: one record, one page, and nothing else claims Kafka sizing.
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1);
assert.equal(catalog.tools.filter((tool) => tool.name === record.name).length, 1);
const rivals = catalog.tools.filter((tool) => /kafka/i.test(
  [tool.slug, tool.name, tool.description, (tool.tags || []).join(' '), (tool.aliases || []).join(' ')].join(' ')));
assert.deepEqual(rivals.map((tool) => tool.slug), [slug], 'only the new record sizes Kafka topics');

// ---- Catalog totals and the IT & Networking count.
assert.equal(catalog.tools.length, 3089, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, 2827, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'IT & Networking').length, 80, 'IT & Networking count');

const close = (actual, expected, message) => {
  assert.ok(Number.isFinite(actual), `${message}: not a finite number`);
  assert.ok(Math.abs(actual - expected) < 1e-6, `${message}: ${actual} vs ${expected}`);
};
const near = (actual, expected, message) => {
  assert.ok(Number.isFinite(actual), `${message}: not a finite number`);
  assert.ok(Math.abs(actual - expected) < 0.011, `${message}: ${actual} vs ${expected}`);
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
  for (const key of ['producePartitions', 'consumePartitions', 'throughputPartitions', 'partitions',
    'partitionsPerBroker', 'spareConsumers']) {
    assert.equal(result[key], want[key], `${label}: ${key}`);
  }
  for (const key of ['perPartitionRate', 'amplification', 'perBrokerWrite', 'retainedPerPartition',
    'retainedTotal', 'retainedPerBroker', 'diskUse']) {
    close(result[key], want[key], `${label}: ${key}`);
  }
  assert.equal(result.status, want.status, `${label}: status`);
}

// ---- Defaults are the page's own starting point.
const baseline = C.plan({});
assert.equal(baseline.partitions, 2);
assert.equal(baseline.perPartitionRate, 7.5);
assert.equal(baseline.retainedPerBroker, 1296);
assert.equal(baseline.diskUse, 43.2);
assert.equal(baseline.status, 'ok');
assert.equal(baseline.warnings.length, 0, 'the default plan has nothing to warn about');

// ---- The identities hold for every plan the catalog describes.
const plans = record.testCases
  .filter((testCase) => !testCase.expected.error)
  .map((testCase) => ({ label: testCase.name, result: C.plan(testCase.input) }));
for (const { label, result } of plans) {
  const ratio = (a, b) => Math.ceil(Number((a / b).toFixed(9)));
  assert.equal(result.producePartitions, ratio(result.targetRate, result.partitionProduce), `${label}: produce ratio`);
  assert.equal(result.consumePartitions, ratio(result.targetRate, result.partitionConsume), `${label}: consume ratio`);
  assert.equal(result.throughputPartitions, Math.max(result.producePartitions, result.consumePartitions),
    `${label}: throughput partitions`);
  assert.equal(result.partitions, Math.max(result.throughputPartitions, result.consumers), `${label}: planned`);
  assert.equal(result.partitionsPerBroker, Math.ceil(Number((result.partitions / result.brokers).toFixed(9))),
    `${label}: partitions per broker`);
  assert.equal(result.spareConsumers, result.partitions - result.consumers, `${label}: spare consumers`);
  near(result.perPartitionRate, result.targetRate / result.partitions, `${label}: per-partition rate`);
  near(result.amplification, result.targetRate * result.replication, `${label}: amplification`);
  near(result.perBrokerWrite, result.amplification / result.brokers, `${label}: per-broker write`);
  const perPartition = result.targetRate / result.partitions;
  near(result.retainedPerPartition, perPartition * 3.6 * result.retentionHours, `${label}: retained per partition`);
  near(result.retainedTotal, perPartition * 3.6 * result.retentionHours * result.partitions * result.replication,
    `${label}: retained total`);
  near(result.retainedPerBroker, perPartition * 3.6 * result.retentionHours * result.partitions * result.replication / result.brokers,
    `${label}: retained per broker`);
  assert.ok(Math.abs(result.diskUse - result.retainedPerBroker / result.diskPerBroker * 100) < 0.06,
    `${label}: disk use`);
  if (result.status === 'over') {
    assert.ok(result.retainedPerBroker > result.diskPerBroker || result.perBrokerWrite > result.brokerWriteCeiling,
      `${label}: over names a real budget`);
  }
}

// ---- Status rules.
assert.equal(C.plan({ replication: 1 }).status, 'review', 'a single copy is a review');
assert.equal(C.plan({ replication: 1, diskPerBroker: 8000 }).warnings.some((text) => /single copy/.test(text)),
  true, 'the single copy is flagged');
assert.equal(C.plan({ targetRate: 60, brokers: 1, brokerWriteCeiling: 100 }).status, 'over',
  'one broker cannot take three copies of 60 MB/s');
assert.equal(C.plan({ targetRate: 50, retentionHours: 168, diskPerBroker: 2000 }).status, 'over',
  'a week of retention outgrows the disk');
assert.equal(C.plan({ diskPerBroker: 1500 }).status, 'review', 'four fifths of the disk is a review');
assert.equal(C.plan({ consumers: 6 }).status, 'review', 'more partitions than throughput needs is a review');
assert.equal(C.plan({ consumers: 100000 }).status, 'review', 'the per-broker partition guidance is a review');
assert.equal(C.plan({ consumers: 2 }).status, 'ok', 'the default split of two partitions is fine');

// ---- Warnings name the number behind them.
assert.ok(C.plan({ consumers: 6 }).warnings.some((text) => /Throughput alone needs 2 partitions/.test(text)),
  'the over-partitioning warning spells out the throughput need');
assert.ok(C.plan({ targetRate: 50, retentionHours: 168, diskPerBroker: 2000 }).warnings
  .some((text) => /30,240 GB per broker but only 2,000 GB is available/.test(text)),
  'the disk overshoot is spelled out');
assert.ok(C.plan({ diskPerBroker: 1500 }).warnings.some((text) => /fill 86.4% of each broker/.test(text)),
  'the disk percentage is named');
assert.ok(C.plan({ targetRate: 60, brokers: 1, brokerWriteCeiling: 100 }).warnings
  .some((text) => /180 MB\/s of writes/.test(text)),
  'the per-broker write is named');
assert.ok(C.plan({ consumers: 100000 }).warnings.some((text) => /two to four thousand partitions per broker/.test(text)),
  'the published partition limit is named');
assert.ok(!C.plan({}).warnings.some((text) => /retention window needs/.test(text)),
  'a plan that fits warns about nothing');

// ---- Numeric inputs are accepted exactly like strings.
const numeric = C.plan({ targetRate: 25, partitionProduce: 5, partitionConsume: 10, consumers: 5,
  replication: 3, retentionHours: 12, brokers: 5, brokerWriteCeiling: 100, diskPerBroker: 4000 });
assert.equal(numeric.partitions, 5);
assert.equal(numeric.perPartitionRate, 5);
assert.equal(numeric.amplification, 75);
assert.equal(numeric.perBrokerWrite, 15);
assert.equal(numeric.retainedPerPartition, 216);
assert.equal(numeric.status, 'ok');
assert.equal(C.plan({ targetRate: '0.5', partitionProduce: '0.5' }).producePartitions, 1, 'a string ratio survives the parse');

// ---- Page contract: one h1, labelled controls, a live result and no remote assets.
assert.equal((html.match(/<h1>/g) || []).length, 1, 'one h1');
for (const id of ['targetRate', 'partitionProduce', 'partitionConsume', 'consumers', 'replication',
  'retentionHours', 'brokers', 'brokerWriteCeiling', 'diskPerBroker']) {
  assert.ok(html.includes(`id="${id}"`), `input ${id} exists`);
  assert.ok(new RegExp(`<label for="${id}">`).test(html), `label for ${id}`);
}
assert.ok(/id="summary"[^>]*aria-live="polite"/.test(html), 'the summary is announced');
assert.ok(/id="error" role="alert"/.test(html), 'the error is an alert');
assert.ok(html.includes('min-height:44px'), 'controls keep a 44 px touch target');
assert.ok(!/https?:\/\//.test(html), 'no remote assets or links in the page');
assert.ok(html.includes('<script src="/assets/app.js"></script>'), 'the shared shell loads');
assert.ok(!/onclick=/.test(html), 'no inline event handlers');
assert.equal((html.match(/<div class="tool-header">/g) || []).length, 1, 'one tool header');
assert.ok(!/class="back"/.test(html), 'the shell injects the breadcrumb, so the page adds no back link');
